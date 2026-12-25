"""CPU tests for the Python patch. Run from a patched DeepInfer checkout.

Only PyTorch is required. Give --deepgemm the pinned Ascend repo for an extra
C++ host-only verification. CPU stubs cannot test HCCL ordering or NPU kernels.
"""
import sys
import argparse
import ast
import importlib.util
import subprocess
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import torch

D = Path.cwd() / "deepinfer/model_executor"
PACK = Path(__file__).resolve().parent
args, other = argparse.ArgumentParser(), None
args.add_argument("--deepgemm", type=Path)
args = args.parse_args()
spec = importlib.util.spec_from_file_location("scratch", D / "parallel_utils/attention_scratch.py")
ws = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ws)
MiB = 2**20


def mock_owner(key):
    size, x, start, end, local, full = ws._LAYOUTS[key]
    addr = 512 * 19
    def addr_view(offset):
        return types.SimpleNamespace(device=torch.device("cpu"), data_ptr=lambda: addr+offset)
    raw = addr_view(0)
    raw.dtype, raw.ndim, raw.is_contiguous, raw.nbytes = torch.int8, 1, lambda: True, size
    return types.SimpleNamespace(group=types.SimpleNamespace(size=lambda:key[0]), handle=object(),
                                 buffer=raw, num_experts=key[1], num_max_tokens_per_rank=key[2],
                                 num_topk=6, num_shared_experts=1, hidden=5120, intermediate_hidden=2304,
                                 x=addr_view(x), l1_acts=addr_view(start), shared_l2_acts=addr_view(end),
                                 mma_type="fp8xfp4", activation="swiglu")


class Tests(unittest.TestCase):
    @unittest.skipUnless(args.deepgemm, "pass --deepgemm for header check")
    def test_header_layouts(self):
        root = args.deepgemm.resolve()/"deep_gemm"
        with patch.dict(sys.modules, {"deep_gemm":types.SimpleNamespace(__file__=str(root/"__init__.py"))}):
            ws._compatible.cache_clear()
            self.assertTrue(ws._compatible())
            ws._compatible.cache_clear()
        with tempfile.TemporaryDirectory() as tmp:
            binary = str(Path(tmp)/"probe")
            subprocess.run(["g++","-std=c++20","-I",str(root/"include"),
                            str(PACK/"layout_probe.cpp"),"-o",binary],check=True)
            lines = subprocess.check_output([binary], text=True)
            self.assertEqual(ast.literal_eval("{"+lines+"}"),ws._LAYOUTS)

    def test_all_profiles(self):
        for key, (total, x, l, s, lo, m) in ws._LAYOUTS.items():
            b=mock_owner(key)
            for mode,expected in (("qb",(l,s)),("public",(x,total)),("local",(lo,total)),("max",(m,total))):
                self.assertEqual(ws._bounds((b,),b.group,mode),expected)
            self.assertLess(m,lo)
            self.assertLess(lo,x)
            self.assertLess(x,l)
            self.assertLess(l,s)
            self.assertLess(s,total)
            self.assertEqual(lo-m>=key[1]*key[2]*6*8,True)
        b=mock_owner((8,416,32768))
        for mode,cap in [("qb",2461.8203125),("public",2705.59375),("local",3017.59375),("max",3641.6005859375)]:
            start,end=ws._bounds((b,),b.group,mode)
            self.assertAlmostEqual((end-start)/MiB,cap)
        b=mock_owner((8,416,8192))
        start,end=ws._bounds((b,),b.group,"max")
        self.assertLess(end-start,32768*36864*2)

    def test_unknown_layout_and_alias(self):
        b=mock_owner((8,416,32768))
        alias=types.SimpleNamespace(**vars(b))
        alias.num_experts=160
        alias.x=types.SimpleNamespace(device=b.buffer.device,data_ptr=lambda:b.buffer.data_ptr()+46556160+4096+160*32768*6*12)
        self.assertIsNotNone(ws._bounds((b,alias),b.group,"local"))
        alias.x=b.x
        self.assertIsNone(ws._bounds((b,alias),b.group,"local"))
        b.buffer.nbytes+=512
        self.assertIsNone(ws._bounds((b,),b.group,"max"))
        b.num_experts=420
        self.assertIsNone(ws._bounds((b,),b.group,"public"))

    def test_disjoint_fallback_no_copy(self):
        memory=torch.full((9216,),-13,dtype=torch.int8)
        raw=memory[(-memory.data_ptr())%512:][:8192]
        s=ws.Scratch(raw,1024,8192,"local")
        a=s.take("qb",(32,32),raw.device)
        b=s.take("qa_swa",(16,64),raw.device)
        c=s.take("layer_kv",(16,1,64),raw.device)
        a.fill_(1)
        b.fill_(2)
        c.fill_(3)
        self.assertTrue((a==1).all() and (b==2).all() and (c==3).all())
        self.assertTrue((raw[:1024]==-13).all())
        self.assertEqual(a.data_ptr(),raw.data_ptr()+6144)
        self.assertIsNone(s.take("too_big",(17,32),raw.device))
        self.assertIsNone(s.take("unaligned",(4,17),raw.device))
        self.assertIsNone(s.take("zero",(0,16),raw.device))
        self.assertIsNone(s.take("qb",(1,32),raw.device))
        self.assertIsNone(s.take("wrong_device",(1,32),torch.device("meta")))
        self.assertIsNotNone(s.take("exact",(16,32),raw.device))
        self.assertEqual(s.cursor,1024)
        s.close()
        self.assertIsNone(s.take("again",(1,16),raw.device))
        self.assertIsNone(ws.Scratch(raw,0,8192,"qb").take("qa_swa",(1,32),raw.device))

    def test_barrier_even_on_miss(self):
        group=object()
        with patch.object(ws,"MODE","max"), patch.object(ws,"_compatible",return_value=False), patch.object(ws,"_fence") as sync:
            for prompt,cp,npu in [(False,1,True),(True,2,True),(True,1,False)]:
                with ws.borrow([],group,is_prompt=prompt,cp_size=cp,is_npu=npu) as arena:
                    self.assertIsNone(arena)
            sync.assert_not_called()
            with ws.borrow([],group,is_prompt=True,cp_size=1,is_npu=True) as arena:
                self.assertIsNone(arena)
                self.assertEqual(sync.call_count,1)
            self.assertEqual(sync.call_count,2)

    def test_linear(self):
        """Run the actual patched class with stubbed BF16/FP8 kernels."""
        dg=types.ModuleType("deep_gemm")
        di=types.ModuleType("deepinfer")
        di.PLATFORM=types.SimpleNamespace(fp8_sf_type=torch.int16)
        utils=types.ModuleType("deepinfer.model_executor.utils")
        utils.reconstruct_param=lambda p:p
        def gemm(x,w,d,c):
            result=x@w.T
            if c is not None:
                result=result+c
            d.copy_(result)
        dg.bf16_gemm_nt=gemm
        def fp8(x,w,d,c,**unused):
            self.assertIsNone(c)
            d.copy_(x[0].bfloat16()@w[0].bfloat16().T)
        dg.fp8_fp4_gemm_nt=fp8
        with patch.dict(sys.modules, {"deep_gemm":dg,"deepinfer":di,"deepinfer.model_executor.utils":utils,
                                       "tile_kernels":types.ModuleType("tile_kernels")}):
            spec=importlib.util.spec_from_file_location("tmp_linear",D/"layers/linear.py")
            lin=importlib.util.module_from_spec(spec)
            spec.loader.exec_module(lin)
            with torch.inference_mode():
                w=torch.nn.Parameter(torch.ones((32,32),dtype=torch.bfloat16),requires_grad=False)
                x=torch.ones((4,32),dtype=torch.bfloat16)
                obj=lin.ReplicatedLinear(32,32,weight=w)
                sentinel=torch.full_like(x,127)
                y=obj(x,out=sentinel)
                self.assertEqual(y.data_ptr(),sentinel.data_ptr())
                self.assertTrue((y==32).all())
                self.assertTrue((obj(x,out_acc=sentinel)==64).all())
                self.assertTrue((obj(x)==32).all())
                with self.assertRaises((ValueError,AssertionError)):
                    obj(x,out_acc=sentinel,out=sentinel)
                with self.assertRaises((ValueError,AssertionError)):
                    obj(x,out=sentinel.float())
                with self.assertRaises((ValueError,AssertionError)):
                    obj(x,out=sentinel[:3])
                wt=torch.nn.Parameter(w.to(torch.float8_e4m3fn),requires_grad=False)
                wt.sf=torch.zeros(32,dtype=torch.int16)
                obj=lin.ReplicatedLinear(32,32,weight=wt)
                y=obj((x.to(torch.float8_e4m3fn),wt.sf),out=sentinel)
                self.assertEqual(y.data_ptr(),sentinel.data_ptr())
                self.assertTrue((y==32).all())

    def test_kv_lifetime(self):
        tree=ast.parse((D/"models/v4_modules/attn.py").read_text())
        fn=next(t for t in ast.walk(tree) if isinstance(t,ast.FunctionDef) and t.name=="_prepare_prefill_kv")
        scope={"torch":torch,"CrossLayerRuntime":object,"Scratch":ws.Scratch}
        exec(compile(ast.Module(body=[fn],type_ignores=[]),"kv","exec"),scope)
        runtime=types.SimpleNamespace()
        obj=types.SimpleNamespace(use_shared_kv=True,is_kv_source=True,qk_head_dim=32)
        raw=torch.empty(8192,dtype=torch.int8)
        s=ws.Scratch(raw[(-raw.data_ptr())%512:][:7168],0,7168,"local")
        def prepare():
            return scope["_prepare_prefill_kv"](obj,8,2,raw.device,runtime,scratch=s)
        kv=prepare()
        self.assertFalse(s.names)
        runtime.loaded_prefill_kv=kv
        runtime.loaded_prefill_kv_main_offset=2
        obj.is_kv_source=False
        self.assertIs(prepare(),kv)
        obj.use_shared_kv=False
        self.assertEqual(prepare().data_ptr(),s.raw.data_ptr()+7168-512)

if __name__=="__main__":
    unittest.main(argv=["check_scratch.py"],verbosity=2)
