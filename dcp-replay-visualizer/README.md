# DCP Replay · 五策略同步回放

将同一条请求流在 Fixed CP1、Fixed CP2、Fixed CP4、Fixed CP8 和 Dynamic CP 下的执行过程放在同一条逻辑时间轴上。所有数据均来自已记录的实验事件，浏览器只做本地回放。

## 打开

解压整个目录，双击 `index.html`。保留同级的 CSS 和 JS 文件。也可单独打开随交付提供的 `DCP-Replay.html`，该文件已内嵌样式、脚本和 v2 实验数据。两种方式都不需要安装软件包、启动服务或访问网络。

如果本机策略禁止打开本地脚本，可在解压目录运行以下命令，访问 <http://127.0.0.1:8765/index.html>。

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

## 第一次使用

1. 内置实验打开后停在总时长的三分之一处，约 4.856 秒。五个策略同时运行，前四个显示摘要，DCP 已展开。点击左侧重置图标可从 0 秒开始。载入本地实验后，从 0 秒开始。
2. 在上方时间轴点击 DCP 第三个菱形，跳到约 3.016 秒的 E3。再点这条轨道左侧的 DCP。此轮宽度从 CP1 切到 CP2，8 个 rank 组成 4 组。G0 有 5 个请求，R0 是 leader，R1 计算分片。
3. 点击队列、分组或矩阵里的请求，回放暂停，底部显示该请求的五策略对照。也可按 `/` 搜索 ID，例如 `w06-i5-L6400`。继续播放就能跟踪状态变化。再次点同一请求、关闭按钮或按 `Esc` 可取消固定。
4. 点击策略摘要或面板标题独立折叠。全部展开会打开每个策略的队列、调度计划与 rank 矩阵。事件日志与实验汇总可分别打开。关键模式保留本轮、等待、计划和核心 rank 字段，再按一次恢复此前布局。

[查看 DCP 变化及分组截图](screenshots/dcp-cp2.png) · [查看固定请求对照截图](screenshots/request-compare.png)

## 如何读图

- **共享时间轴**按各 run 的 `origin_ns` 对齐。逻辑时间为 `t_ms = (event_ns - origin_ns) / 1e6`。色块横向范围对应一轮的 dispatch 至 drain，深浅区分已回放与未回放，菱形标记 `previous != width`。悬停显示轮次和精确到微秒的时间读数。点击色块跳到开始时刻，拖动轨道或下方滑块可连续定位。
- **播放控制**支持空格播放或暂停、左右方向键按五个策略合并去重后的 dispatch 时刻步进，以及 0.5×、1×、2×、4× 倍速。0 和终点也可步进到达。切到后台时暂停。播放条会在查看明细时固定在顶部。
- **策略摘要**的分段条按 epoch 等分，当前段内插值。下方各策略的短竖线表示宽度切换，点击任一段可跳转。连续条是已完成请求数占总请求数的比例。活跃 DP 为非空组数乘当前宽度。吞吐量取全程 `summary.input_tokens_per_s`。时间轴右侧总耗时按原模型的 `max_ms` 显示，含最后一轮 drain、最晚 ready 及实验经过时间的最大值。
- **切换次数**按已开始的 plan 中 `previous != width` 累计。实验汇总另列全程 plan 计数和原始 `summary.transitions`。预置 Fixed CP1 的两个值分别为 0 和 1，保留了两种记录。
- **P 实例**按当前轮、等待、未到达、已完成分区。请求进入当前 plan 时离开等待队列，到该轮最后一个 drain 时计入完成。等待次序按到达时间及 trace 顺序，前 `summary.window` 个标为窗口内。长队列仅渲染可见区域及少量相邻行。请求行的 E、CP、G、R 分别是全程记录的服务轮次、宽度、组号、leader rank，TTFT 也取自全程记录。它们可在请求尚未完成时用于对照。
- **调度计划与 rank 矩阵**在轮间和结束后保留最近完成的 epoch。每一列是一个 rank，列头按 `width` 合并。L0 是 leader，其他 lane 仅做分片。空组显示 placeholder，即使底层仍有计算行也不计入活跃 DP。矩阵仅在 leader 到达 `ready_ms` 后展示真实的 `receipt.tokens`。对照抽屉提前展示的输出标为“最终记录”，就绪后改为“已输出”。缺失值显示为短横线。
- **事件日志**展示数据源中保留的 plan、receipt 和 drain 原字段，包括纳秒时间。预置包经过生成器裁剪。载入本地 JSONL 时，日志展示文件中的对应事件。

## 载入实验

点击右上角“载入本地 JSONL”，或将 6 个 UTF-8 文件同时拖入页面。每个非空行应是一个 JSON 对象，文件顺序不限。页面不上传文件，不改写原始数据。点击顶部数据源名称可检查摘要或恢复预置数据。

| 文件或事件 | 输入内容 |
| --- | --- |
| 1 份 trace | 每行给出唯一的 `request_id`、`arrival_ms` 和 `token_ids` 数组，或直接提供 `id`、`arrival_ms`、`length` |
| 5 份 run | 每份对应一个策略，文件名可含 `fixed1`、`fixed2`、`fixed4`、`fixed8`、`dcp`，也可按 policy、widths 与计划识别 |
| init | 必须有 `limits` 对象 |
| plan | `epoch / previous / width / groups / dispatch_ns`。宽度为 1、2、4、8，每轮有 8 / width 个分组数组，空组写成 `[]`。该回放按每个请求在每个策略中只服务一轮处理 |
| receipt | 每轮 8 个 rank 各一条。含 `epoch / rank / width / lane / executed_cp / rows / total_q / mirror_rows / context_index / gathers / tokens / ready_ns / origin_ns`。无输出时 tokens 为 `[]`，有输出时元素包含 `request_id / token_id / ttft_ms`，可含 `finish_reason` |
| drain | 含 `epoch / rank / done_ns`，同轮取最大 done_ns |
| summary | 每份 run 一条，要求五个非空 `digest` 相同。汇总读数来自 `elapsed_s / input_tokens_per_s / ttft_ms / window / thresholds / transitions` 等字段 |

导入前校验文件数、字段、策略、组和 rank 的对应关系以及五份 run 的 digest。校验失败保留上一次有效数据，提示中可查看具体文件、行或事件。digest 校验只用于比较五份 run 的摘要，不从精简 trace 反推原始 token。

## 维护与验证

- `model.js` 和 `data_v2.js` 保留交接包原文件。默认实验为 `20261225-dcp-concurrent / concurrent_mixed_v2`，129 个请求、561,600 个输入 token。展示内容从数据动态计算。
- `app.js` 处理同步时间、策略视图、虚拟列表和固定请求。事件间只插值时间和进度。到达、dispatch、ready、drain 等边界通过原始 `ReplayModel.stateAt` 更新状态。
- `import.js` 负责本地文件校验，`styles.css` 使用系统字体和响应式布局。页面没有 CDN、遥测或第三方运行时。
- 在目录中运行 `node test_replay.cjs` 可用 Node.js 18+ 验证数据往返、事件边界、队列与 rank 不变量及错误处理。此步骤与 Python 工具均为可选开发操作。
- 若有原始 trace 和五份 run，可使用原生成器重建数据。生成器按 `run_conc_v2_w8_{fixed1,fixed2,fixed4,fixed8,dcp}.jsonl` 查找日志。交付包只含原项目提供的预置数据，不含原始 token 数组。

```bash
python3 build_data_bundle.py --trace ../traces/concurrent_mixed_v2.jsonl --runs-dir ../runs_v2 --output data_v2.js
```

修改源码或数据后，在项目目录运行下列命令重新生成单文件版。

```bash
python3 build_standalone.py --output DCP-Replay.html
```

## 设计选择

| 方案 | 视觉和字体层级 | 信息布局与取舍 |
| --- | --- | --- |
| 精密时间谱（采用） | 性能分析器。浅灰白画布、墨蓝文字、蓝色控制，蓝、青、紫、玫红、橙区分策略。桌面标题 18 px，当前时间 23 px，常规数据 12–14 px | 按实际耗时对齐五条轨道，策略摘要的同名指标对齐。长队列局部滚动，按需展开 rank 矩阵。易于持续观察，完整排查多轮需要滚动 |
| 调度工作台 | 运维终端。石墨灰、冰蓝、琥珀。标题 16 px，读数 20 px，表格 12 px | 左栏固定播放与请求对照，右栏放置折叠明细。便于跟踪单条请求，横向时间分辨率受侧栏影响 |
| 实验对照表 | 工程报表。暖白、深绿、砖红。标题 20 px，读数 18 px，表格 12 px | 策略作为表格行，固定列对应各指标。比较数值快，播放时不易看清切换时刻 |

## 交付验证范围

在 Chromium 下通过本地文件打开多文件入口和单文件版，各自对照原始模型检查 279 个采样时刻，覆盖 137 轮的开始和结束。另测了播放、暂停、各档速度、步进、时间轴拖动、固定请求、面板折叠、搜索、事件日志、文件选择和拖放。导入测试将内置数据按一份精简 trace 和五份 run 转回 JSONL，另测缺文件、字段错误及摘要不一致。完整原始实验日志未随交接包提供。
