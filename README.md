# DeepInfer 的 MegaMoE 显存复用补丁

适用场景为 DeepSeek-V4.1-Flash、Ascend 950DT、同步 CP1、串行 Eager Prefill。补丁只改 DeepInfer Python 层，沿用原有 DeepGEMM、Attention 和 HCCL。无需编译 NPU 算子。未在 950DT 上验证，默认关闭。

## 先看结论

099 的 EP8、416 个物理专家、每卡注册 32K、TopK 6、共享专家 1 的布局如下。所有区间都是每卡字节偏移，左闭右开，基址为根 SymmBuffer.buffer.data_ptr()。

| DEEPINFER_ATTN_SCRATCH | 开始 | 结束 | MiB | 说明 |
| --- | ---: | ---: | ---: | --- |
| off | — | — | 0 | 默认，普通分配 |
| qb | 1203404800 | 3784810496 | 2461.82 | 沿用原窗口，仅分配 Q_B |
| public | 1028030464 | 3865051136 | 2705.59 | x 至分配末端，尝试三个临时张量 |
| local | 700874752 | 3865051136 | 3017.59 | 从 expert_token_topk_idx 起，保留远端路由元数据，不新增 EP 集合通信 |
| max | 46556160 | 3865051136 | 3641.60 | 从 expert_src_m_end 起，包含远端元数据，进入和退出各一次 EP 屏障 |

建议先测 qb，再测 public、local。分配从尾部向前，按 512 B 对齐。32K Q_B 峰值 2304 MiB，之后 local 还剩 713.59 MiB。日志若显示 public 也能容纳所有请求，则无需扩大边界。max 能比 local 多容纳约 624 MiB，但引入每层两次全卡设备同步加 EP 屏障，进入和退出屏障前后均等待本地设备。仅在确认有大临时张量能消化这段容量、所有 EP rank 步调一致且没有并发请求流时评估。不能把窗口容量当成显存峰值下降量。

8K 注册容量下，EP8/416 的 public、local、max 分别只有 834.78、912.78、1068.79 MiB，均放不下 32K × 36864 × BF16。容量不足不拆分 GEMM，按张量回退 PyTorch 分配。复现 099 需要沿用当地分支的 DEEPINFER_MOE_CHUNK=0 和 32768 的实际注册容量。原版上游没有该自定义开关。不要仅为 Q_B 将原有 8K 注册容量改大。

## 版本和前提

- DeepInfer 基线为 [cdd32f0](https://github.com/deepseek-ai/DeepInfer/tree/cdd32f0ce5827ccdb817745d961d27c5353ec61e)。
- DeepGEMM-Ascend 参考版本为 [fd5d22d](https://github.com/deepseek-ai/DeepGEMM-Ascend/tree/fd5d22d85e17d6b47bab5587a53cde4a7c3c7cf7)。请确认机器上加载的扩展和随包头文件来自同一版本。补丁对头文件和 Python 包文件做指纹检查，不能仅凭头文件证明已加载二进制与之匹配。
- 支持的基准布局为 EP8 或 EP16、主干 384/392/400/416 物理专家中能被 EP 整除的组合、8192/16384/32768 注册容量、H=5120、I=2304、K=6、一个共享专家。表来自原版 Workspace。运行时检查 total、x、l1、shared_l2 及共享同一 handle 的其他布局。版本、布局、设备或梯度模式不匹配会禁用借用。按需增加新规格时，先针对对应源码核查访存和跨 rank 协议，再用独立探针生成数据，避免直接套用偏移。
- 限同一进程一个顺序执行的模型、同一时刻一个在途前向。要求 Attention 及消费者在有序流上执行，所有辅助流在归还前已汇入主流。不可用于并发微批、多个模型共用底层存储、图捕获、CP>1 或 P/D 交错。补丁对 CP>1 和 Decode 自动绕过。调用方负责关闭不支持的并发和图捕获。
- max 仅用于同一 EP 组所有 rank 的每层进入与退出路径一致的同步 Prefill。模式须一致，不能存在部分 rank 跳过该层或同时 Decode。局部回退也会参与两次屏障。若调度器不能保证所有 rank 经过同一顺序，不要开启 max。

## 已经改过 Q_B 的 099 仓库

解压后，将目录位置赋给 PKG，在自己的 DeepInfer 仓库根目录执行。先在独立测试分支保存现有修改。prepare_fork.py 只在临时目录生成差异，不会写当前仓库，检查通过后 git apply 才会改变工作树。

```bash
PKG=/tmp/DeepInfer-SymmBuffer
python "$PKG/prepare_fork.py" > /tmp/099-scratch.patch &&
git apply --check /tmp/099-scratch.patch &&
git apply --stat /tmp/099-scratch.patch
```

检查生成的差异。确认旧 get_qb_workspace 取址已被新参数替代，旧版 out 实现允许为 None，且 out_acc 没有传入旧值。然后执行以下命令。

```bash
git apply /tmp/099-scratch.patch
python "$PKG/check_scratch.py"
```

脚本假设 V4Attention._project_q_b 内有且仅有一次 userbuffer.get_qb_workspace(...)，并且 forward 中只调用一次 self._project_q_b。它保留已有 linear.py 与本地 MoE 分块逻辑。旧 userbuffer 辅助函数即使保留，也不能与新分配器同时使用。未识别的分支请按下面的手动合并说明操作。切勿将两个补丁叠加。

## 未改过的上游版本

```bash
PKG=/tmp/DeepInfer-SymmBuffer
git apply --check "$PKG/upstream.patch" && git apply "$PKG/upstream.patch"
python "$PKG/check_scratch.py"
```

如有与部署相同的 DeepGEMM-Ascend 源码，可选运行下列 CPU 校验。只会在临时目录用 g++ 编译独立的布局查询程序，仅读取头文件，既不写回仓库也不重编 NPU 扩展。

```bash
python "$PKG/check_scratch.py" --deepgemm /path/to/DeepGEMM-Ascend
```

## 手动合并要点

1. 参照 upstream.patch 新增 parallel_utils/attention_scratch.py，给 userbuffer.py 的管理器增加 prefill_scratch()。所有偏移从同一根 buffer 计算，保留 owner。不要使用 x 的 storage 大小推导根分配长度。
2. 在 models/decoder_layer.py 的主干 DeepseekDecoderLayer.forward 中，只包裹 self.self_attn(...)。退出作用域后再执行 ffn_norm_forward()。后者会通过 fused_norm_cast_kwargs 提前写 x 和 x_sf。在 self.mlp() 入口释放已太晚。此改动不涉及 DFlash 的 forward_drafts。
3. 在 v4_modules/attn.py 的 V4Attention.forward 增加可选 scratch。Q_B 按 q_b_proj.output_size 预留，随后分配 q_a_kv_swa_proj 的输出。保留现有 _project_q_b 的其他参数，增加可选 qb_out，将唯一旧 userbuffer.get_qb_workspace(...) 表达式替换为 qb_out。不得在新分配失败后重新向旧分配器借同一区间。
4. 仅在 not self.use_shared_kv 时允许 _prepare_prefill_kv 借 layer_kv。跨层 loaded_prefill_kv、pre_rope_kv、TopK、残差、持久 KV、Attention 返回给 FFN 的输出都保留原路径。未接管 MQA 输出。
5. 既有 ReplicatedLinear.forward 和 apply_weight_* 如果已经支持 out 就保留现有实现。out 仅用作 D，普通 Q_B 计算不传 out_acc。基线补丁中两者不能同时提供。可运行 check_scratch.py 检查带旧值的目标缓冲区。
6. 如需扩展更多工作区，在同一层内调用 scratch.take("唯一名称", shape, device)。目前只提供连续 BF16、至少两维、行宽 32 B 对齐的视图。返回 None 时走原路径。先确认消费者不跨当前 attention 作用域，没有独立异步流继续使用，不对活跃区间做二次分配。

## 验证顺序

在相同 099 脚本、请求、路由和 KV block 预算下逐组启动。环境变量在导入模块时读取，切换模式需重启所有 worker。

```bash
export DEEPINFER_ATTN_SCRATCH=local
export DEEPINFER_ATTN_SCRATCH_LOG=1
# 启动你们原来的 099 单节点流水
```

先以 off 建立基线，再运行 qb、public、local。日志中的 capacity only 表示候选窗口，used 是从窗口末端实际划走的字节数，包含对齐间隙，tensors 显示命中对象。相同日志去重。出现 disabled 时核对版本、布局和 torch.inference_mode。只有 local 回退且 max 能容纳额外临时张量时，再单独评估 max。任何版本无条件清零整块 buffer 都会破坏控制状态。

- 建议逐层对比 Attention 输出、MoE 输出、最终 logits 和路由计数，使用相同权重和固定输入。确定性配置先比较逐位一致，存在非确定性时先测基线重复运行误差。
- 覆盖 8K/32K、容量边界、缓存命中、混合长短请求、部分空 rank、慢 rank、连续多层、单步 Prefill 后切换 Decode 和 DFlash。长时间循环确认没有超时、错误路由或旧值残留。
- 分别记录 peak_torch_allocated_bytes、设备显存、KV blocks、workspace 命中、TTFT 和 P50/P99。max 的同步成本按全前向计入。只增加可用窗口而未增加命中时，不应预期峰值进一步下降。
- 如需关闭，所有 worker 统一设置 DEEPINFER_ATTN_SCRATCH=off 后重启。要恢复改动前的旧版 Q_B 路径，先在没有其他同处修改时使用 git apply -R --check 和 git apply -R 反向应用实际使用的那一份补丁。

## 已完成的离线验证

官方源码快照和模拟的 Q_B 分支均通过补丁应用、语法检查及 7 项 CPU 测试。测试覆盖 21 组原版 C++ 布局、别名保护、容量和对齐、分配互斥、屏障调用次数、跨层 KV 保护，以及使用桩函数的 BF16/FP8 GEMM 输出语义。测试没有执行真实 NPU Kernel、HCCL、完整模型或用户的私有分支。
