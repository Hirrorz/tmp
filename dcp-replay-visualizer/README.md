# Dynamic CP 五策略同步回放可视化工具

纯前端静态页面，读取真实实验数据（trace JSONL + 5 份 replay JSONL），同步回放：

- fixed CP1 / fixed CP2 / fixed CP4 / fixed CP8 / DCP
- 5 个策略竖向堆叠，共享顶部逻辑时间轴
- 每个策略有自己的进度条、P 实例（队列 + 本轮拉取/分组）、每 DP rank/CP lane 计算数据
- 支持展开/折叠、关键模式、全局播放/暂停/步进/拖动、请求跨策略对照

## 打开方式

直接双击打开 `index.html` 即可（数据已预置在 `data_v2.js`，不需要后端或联网）。

如果浏览器限制 `file://`，也可以在当前目录启动静态服务器：

```bash
python3 -m http.server 8765
# 浏览器打开 http://127.0.0.1:8765/index.html
```

## 默认数据

默认加载 `20261225-dcp-concurrent` 的 v2 并发实验：

- trace：`../traces/concurrent_mixed_v2.jsonl`
- runs：`../runs_v2/run_conc_v2_w8_{fixed1,fixed2,fixed4,fixed8,dcp}.jsonl`

要重新生成 `data_v2.js`：

```bash
python3 build_data_bundle.py \
  --trace ../traces/concurrent_mixed_v2.jsonl \
  --runs-dir ../runs_v2 \
  --output data_v2.js
```

## 载入自己的数据

点击右上角「载入本地 JSONL」或直接把文件拖到页面上，需要选择 6 个文件：

- 1 份 trace JSONL：`request_id / arrival_ms / token_ids`（或 `id / length / arrival_ms`）
- 5 份 replay JSONL：包含 `init / plan / receipt / drain / summary` 事件；
  - 策略从文件名（`fixed1/2/4/8`、`dcp`）或 `summary.policy/widths` 自动识别；
  - 页面会校验 5 份 run 的 `summary.digest` 是否一致。

## 页面功能

### 顶部共享控制条
- 播放/暂停、速度 0.5x/1x/2x/4x、重置、上一步/下一步 epoch；
- 全局逻辑时间 `t`（取 `dispatch_ns / ready_ns / done_ns - origin_ns`，单位秒）；
- 拖动全局时间滑块，5 个策略在同一时刻更新；
- 共享时间轴：每条策略一行，圆点为 epoch 开始，切换宽度的点更大且带橙色光晕；点击圆点跳到该 epoch。

### 每个策略对象
- 策略头：当前宽度、epoch、阶段、队列计数、活跃 DP 数、切换次数；
- 自己的进度条：epoch 进度 + 请求完成进度；上方有宽度切换刻度，可点击跳转；
- 请求队列：本轮拉取/计算中、等待中、未到达、已完成四个区；每个请求显示
  `request_id`、长度、`arrival_ms`、状态、服务 epoch/CP/group、TTFT 等；
- P 实例 Plan：`previous → width`、`plan.groups`、每组请求、空组 placeholder；
- 每 DP 数据：按宽度显示 CP 组和 rank 0–7；每 rank 显示
  `executed_cp / width / rows / total_q / mirror_rows / context_index / gathers`、
  `receipt.tokens`（仅 leader/lane0 有输出 token，follower 明确标为分片计算）；
- 事件日志：可展开当前 epoch 的 plan 和 per-rank receipt 原始字段；
- 展开/折叠：单策略折叠、单区折叠、顶部「全部展开/全部折叠/关键模式」。

### 跨策略请求对照
点击任意请求卡片后，底部抽屉会同时列出该请求在 5 个策略中的状态、服务 epoch/宽度/group/leader rank、输出 token/TTFT；再次点击或关闭可取消。

## 快捷键

- `Space`：播放/暂停
- `←` / `→`：上一个/下一个 epoch
- 鼠标点击：请求卡片固定/取消；时间轴圆点跳转；进度条刻度跳转

## 数据口径说明

- 不是重新跑 NPU；所有状态由已有 JSONL 事件推导；
- 全局时间是回放逻辑时间（各 run 的 `origin_ns` 对齐），不是重新测量；
- 未到达/等待/本轮/已完成由 `arrival_ms <= t`、`plan.groups`、`drain.done_ns` 推导；
- `receipt.tokens` 只在 leader/lane0 有输出 token，其余 CP lane 展示计算元数据；
- 页面不修改任何原始实验文件。
