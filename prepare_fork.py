"""Generate a patch for the user's existing Q_B fork. Read-only in the worktree.
Run at the DeepInfer repository root: python /path/prepare_fork.py > /tmp/099.patch
"""
import ast
from pathlib import Path
import re
import subprocess
import sys
import tempfile

root = Path.cwd()
pack = Path(__file__).resolve().parent
base = Path("deepinfer/model_executor")
attn = base/"models/v4_modules/attn.py"
linear = base/"layers/linear.py"
decoder = base/"models/decoder_layer.py"
ub = base/"parallel_utils/userbuffer.py"
new = base/"parallel_utils/attention_scratch.py"

def require(ok, reason):
    if not ok:
        raise SystemExit(f"未生成补丁。{reason}。请参考 README 中的手动合并说明。")

def once(seq, what):
    require(len(seq) == 1, f"{what} 必须唯一")
    return seq[0]

def class_node(tree,name):
    return once([t for t in tree.body if isinstance(t,ast.ClassDef) and t.name==name],name)

def method(cls,name):
    return once([t for t in cls.body if isinstance(t,ast.FunctionDef) and t.name==name],name)

def has_arg(fn,name):
    return any(a.arg==name for a in fn.args.args+fn.args.kwonlyargs)

def blocks():
    return re.split(r'(?=^diff --git )',(pack/"upstream.patch").read_text(),flags=re.M)[1:]

def main():
    require(all((root/name).is_file() for name in [attn,linear,ub,decoder]),"请在 DeepInfer 仓库根目录执行")
    require(not (root/new).exists(),"已经存在 attention_scratch.py")
    ln=class_node(ast.parse((root/linear).read_text()),"ReplicatedLinear")
    require(has_arg(method(ln,"forward"),"out"),"当前 linear.py 没有 out 参数，未修改的官方仓库请直接使用 upstream.patch")
    source=(root/attn).read_text()
    cls=class_node(ast.parse(source),"V4Attention")
    qb=method(cls,"_project_q_b")
    require(not has_arg(qb,"qb_out"),"当前分支已有 qb_out")
    lookup=once([x for x in ast.walk(qb) if isinstance(x,ast.Call) and
                 ast.unparse(x.func)=="userbuffer.get_qb_workspace"],"旧版 get_qb_workspace 调用")
    caller=once([x for x in ast.walk(method(cls,"forward")) if isinstance(x,ast.Call) and
                 ast.unparse(x.func)=="self._project_q_b"],"_project_q_b 调用")
    require(not any(k.arg in ("qb_out",None) for k in caller.keywords),"调用点已有同名参数或 **kwargs")
    require(qb.args.kwarg is None and qb.args.vararg is None and not qb.decorator_list,"无法识别 _project_q_b 参数列表")
    require(source.count("get_qb_workspace(")==1 and "_project_q_b(" in source,"旧工作区存在多个使用点或调用格式不同")

    # Reuse the old branch's shape checks and out handling. The old allocator
    # may not be used concurrently with the scope, even on a scratch miss.
    lines=source.splitlines(keepends=True)
    def pos(line,col):
        return sum(map(len,lines[:line-1]))+len(lines[line-1].encode()[:col].decode())
    replacements=[(pos(lookup.lineno,lookup.col_offset),pos(lookup.end_lineno,lookup.end_col_offset),"qb_out")]
    begin=pos(qb.lineno,qb.col_offset)
    end=pos(qb.body[0].lineno,qb.body[0].col_offset)
    close=source.rfind(")",begin,end)
    if qb.returns is not None:
        close=source.rfind(")",begin,pos(qb.returns.lineno,qb.returns.col_offset))
    require(close>begin and "#" not in source[begin:close],"请手动增加 qb_out 形参")
    prefix="" if qb.args.kwonlyargs else "*, "
    gap="" if source[begin:close].rstrip().endswith(",") else ", "
    if source[begin:close].endswith("\n    ") and not gap:
        arg="    "+prefix+"qb_out: torch.Tensor | None = None,\n    "
    else:
        arg=gap+prefix+"qb_out: torch.Tensor | None = None"
    replacements.append((close,close,arg))
    cend=pos(caller.end_lineno,caller.end_col_offset)-1
    require(source[cend]==")","无法识别 _project_q_b 调用结尾")
    gap="" if source[:cend].rstrip().endswith(",") else ", "
    call_tail=source[:cend].split("\n")[-1]
    arg=("    qb_out=qb_out,\n"+call_tail) if not call_tail.strip() and not gap else gap+"qb_out=qb_out"
    replacements.append((cend,cend,arg))
    for a,b,t in sorted(replacements,reverse=True):
        source=source[:a]+t+source[b:]
    compile(source,str(attn),"exec")

    # Generate a unified diff on a temporary copy. Apply the original patch
    # except its linear.py changes and two Q_B hunks already handled above.
    chunks=[]
    for part in blocks():
        path=part.splitlines()[0].split()[2][2:]
        if path==str(linear):
            continue
        if path==str(attn):
            hunks=re.split("(?=^@@ -)",part,flags=re.M)
            part=hunks[0]+"".join(h for h in hunks[1:] if
                "-        q_b = self.q_b_proj(" not in h and "-                q_b, index_q_b = self._project_q_b(" not in h)
        chunks.append(part)
    with tempfile.TemporaryDirectory() as tmp:
        tmp=Path(tmp)
        def git(*cmd,stdin=None):
            return subprocess.run(["git",*cmd],cwd=tmp,check=True,input=stdin,stdout=subprocess.PIPE).stdout
        git("init","-q")
        for f in [attn,decoder,ub]:
            (tmp/f).parent.mkdir(parents=True,exist_ok=True)
            (tmp/f).write_bytes((root/f).read_bytes())
        git("add",".")
        (tmp/attn).write_text(source)
        try:
            git("apply","-",stdin="".join(chunks).encode())
        except subprocess.CalledProcessError:
            raise SystemExit("上游补丁上下文不匹配。当前仓库未改动，请参考 README 手动合并。")
        git("add","-N",str(new))
        for f in [attn,decoder,ub,new]:
            compile((tmp/f).read_text(),str(f),"exec")
        result=git("diff","--no-ext-diff")
        require(b"qb_out=qb_out" in result and b"scratch.take(" in result and b"get_qb_workspace(" not in
                (tmp/attn).read_bytes(),"补丁检查未通过")
        sys.stdout.buffer.write(result)
        print("已生成差异，原仓库未写入。请先查看差异并运行 git apply --check。",file=sys.stderr)

if __name__=="__main__":
    main()
