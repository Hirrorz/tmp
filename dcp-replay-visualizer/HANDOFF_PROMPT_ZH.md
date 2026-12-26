# 任务：重做 Dynamic CP 五策略同步回放页面的视觉与交互设计

你同时是高级产品设计师 + 前端工程师，请重构一个内部性能回放工具的前端视觉与交互。当前版本功能已经可用，但美术风格太差：偏通用暗色卡片、信息密度高、层级弱、五个策略辨识度不够、进度/队列/每 DP 数据混在一起，缺少高级的数据可视化质感。

## 1. 项目位置与文件

项目已经上传到 GitHub 公开仓库：

- 目录页：https://github.com/Hirrorz/tmp/tree/main/dcp-replay-visualizer
- 文件：
  - `index.html`
  - `styles.css`
  - `app.js`
  - `model.js`
  - `data_v2.js`（默认真实实验数据，不要改动语义）
  - `README.md`
  - `build_data_bundle.py`
  - `dcp_replay_visualizer_20261226.zip`（当前版本打包）

请先读取上面这些文件；如果无法访问 GitHub，请让用户上传 `dcp-replay-visualizer` 目录或 zip。

## 2. 技术形态（必须满足）

- 纯静态前端：HTML + CSS + JS，无后端、无 CDN、无网络请求、无外部字体文件；
- 双击 `index.html` 即可用（`file://` 下可运行）；也可配合本地 `python3 -m http.server`；
- 保留 `data_v2.js` 默认数据加载、以及「载入本地 JSONL」/拖拽 6 个 JSONL（trace + 5 份 run）的能力；
- 可以不保留旧的 DOM 结构/CSS/UI 代码，但必须保留或等价实现 `model.js` 的数据语义：
  * `ReplayModel.buildBundle(raw)`
  * `ReplayModel.stateAt(strategy, trace, t)`
  * 5 个策略对象：`fixed_cp1`、`fixed_cp2`、`fixed_cp4`、`fixed_cp8`、`dcp`
  * 基于事件还原：请求队列、当前 epoch plan、每 rank receipt、跨策略请求 pin 对照。

## 3. 必须保留的功能与数据口径

### 全局共享逻辑时间轴

- 使用回放逻辑时间 `t = (event_ns - origin_ns) / 1e6`（毫秒/秒）；
- 支持播放 / 暂停 / 重置 / 0.5x·1x·2x·4x 速度 / 拖动全局时间滑块 / 上一步下一步 epoch；
- 5 个策略在同一个 `t` 下同步更新；
- 顶部有共享时间轴/时间线，能标记每个策略的 epoch 开始和宽度切换（CP1/2/4/8 之间切换）；点击可跳转。

### 5 个策略对象竖向堆叠

每个对象包含：

1. **策略头部**：策略名、当前宽度、当前 epoch/total、阶段（运行中/已完成/等待下一轮/尚未开始）、队列计数、活跃 DP rank 数、切换次数；
2. **自己的进度条**：epoch 进度 + 请求完成进度；宽度切换刻度可点击跳转；
3. **P 实例面板**：
   - 请求队列分四区：本轮拉取/计算中、等待中、未到达、已完成；
   - 每个请求卡片显示 `request_id`、长度、`arrival_ms`、状态、服务 epoch/CP/group/leader rank、TTFT 等；
   - 等待队列显示顺序和窗口内请求；
   - Plan 区显示 `previous → width`、transition、`plan.groups`、空组 placeholder、请求数、tokens、dispatch/drain 时间；
4. **每 DP rank / CP lane 数据区（P 实例下方）**：
   - 按当前 width 分组：CP1=8 个 DP 组、CP2=4 组×2、CP4=2 组×4、CP8=1 组×8；
   - 每个 rank 显示：真实请求/placeholder/计算中状态、group、lane、leader 标记、`executed_cp`、`width`、`rows`、`total_q`、`mirror_rows`、`context_index`、`gathers`；
   - `receipt.tokens` 仅在 leader/lane0 显示输出 token；follower 明确标为 CP 分片计算、无独立输出 token，不要伪造输出；
5. **事件日志**：可展开当前 epoch 的 plan 和 per-rank receipt 原始字段。

### 交互

- 点击任意请求卡片，在底部/侧边固定请求详情抽屉，同时展示该请求在 5 个策略中的状态、服务 epoch/宽度/group/leader、输出 token/TTFT；再次点击或关闭取消；
- 顶部「全部展开 / 全部折叠 / 关键模式」；每个策略、每个面板可单独折叠；
- 折叠后仍要保留摘要（策略名、当前 width、epoch、队列计数、活跃 DP 数）；
- 键盘：空格播放/暂停，←/→ 步进 epoch；
- 上传/拖拽 JSONL 时自动识别 5 个策略、校验 `summary.digest` 一致；缺文件/字段错误给出明确错误提示。

## 4. 数据事实（用于理解信息密度，不要硬编码）

默认 v2 并发实验：

- trace：129 请求、561,600 tokens、总时长约 14.57s；
- 5 策略 epoch 数：fixed CP1 17、CP2 17、CP4 22、CP8 42、DCP 39；
- 每个 epoch 有 8 个 rank 的 receipt；大量请求卡片（129×5）与长队列，需要兼顾信息完整与可读性；
- 每策略 summary 含 `elapsed_s`、`input_tokens_per_s`、`ttft_ms` p50/p95、`widths`、`transitions`、`window`、`thresholds`。

JSONL 事件字段：

- trace：`request_id / arrival_ms / token_ids`（或预置数据 `{id,length,arrival_ms}`）；
- init：`limits`；
- plan：`epoch / previous / width / groups / dispatch_ns`；
- receipt：`epoch / width / rank / rows / tokens / ready_ns / origin_ns / executed_cp / lane / total_q / mirror_rows / context_index / gathers`；
- drain：`epoch / rank / done_ns`；
- summary：上述统计字段 + `digest`。

## 5. 设计目标与美术方向（重点）

**不要只换配色/加圆角，必须重做版式、层级、密度和交互反馈。** 目标气质：高端数据/可观测性控制台，信息密度高但一眼能读懂“当前谁在算什么、队列如何变化、5 个策略差在哪里”。

请先给出 2–3 套差异明显的视觉方向（每套包含：概念名、参考气质、主/辅色板、字体层级、布局差异、信息密度的处理方式、优缺点），推荐一套后再落地实现；如果必须一次交付，默认选择信息层级最清晰、最适合长时间读数据的一套。

要求：

- 五个策略有统一家族感但强辨识度；避免通用“黑底+霓虹发光+玻璃拟态”堆叠；
- 建立明确阅读动线：全局时间 → 策略摘要/进度 → P 队列与拉取 → 每 DP 计算数据；
- 请求卡片、队列区、Plan、DP rank 单元格必须是不同视觉层级，不能全是一样的小圆角深色卡；
- 颜色按状态/策略语义稳定使用，注意对比度、色弱可辨；
- 优化数字排版（等宽数字、对齐、单位、主次字号）；
- 长队列用紧凑列表/折叠/滚动/虚拟化，保证不卡顿；
- 微交互：时间推进、队列移动、当前 epoch 高亮、切宽度、pin 请求的动效要克制但精致；
- 响应式桌面优先，窄屏可用；
- 保持离线：字体用系统字体栈，不依赖外部资源。

## 6. 验收标准

1. 5 个策略竖向完整展示，每个含独立进度条、P 实例、每 DP 数据；
2. 拖动全局时间/播放/暂停/单步时 5 个策略同步更新；
3. 任意时刻可看到：每个请求队列状态、本轮 P 拉取与 groups、8 个 DP rank 的 per-rank 数据及 placeholder/真实计算状态；
4. 请求点击固定后，5 个策略中的同一请求状态可对照；
5. 展开/折叠/关键模式/事件日志/本地 JSONL 载入均可用；
6. 默认 `data_v2.js` 加载正常，无 JS 报错、无 `undefined`/`NaN`、无控制台错误；
7. 提供改版后的 `index.html` / `styles.css` / `app.js`（或等价文件）、README 更新、打开方式；如果可行给一张实际页面截图或录屏。

## 7. 不要做的事

- 不要改数据口径、不要伪造事件/占位 token；
- 不要把 5 个策略做成 tab 切换导致无法同时对比；
- 不要引入依赖 CDN/在线字体/后端服务；
- 不要为了美观删掉请求详细字段或 per-rank 字段。
