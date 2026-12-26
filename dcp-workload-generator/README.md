# DCP Workload · 请求负载生成器

为 Fixed CP1 / 2 / 4 / 8 和 Dynamic CP 生成同一份预填充请求流。支持控制到达时间、输入长度、目标命中率、多轮会话及共享前缀。15 个模板都是合成实验，未按线上日志校准。

**[下载完整工具包](https://github.com/Hirrorz/tmp/raw/refs/heads/main/dcp-workload-generator/DCP-Workload-Generator.zip)**　·　[单文件页面](https://github.com/Hirrorz/tmp/raw/refs/heads/main/dcp-workload-generator/index.html)　·　[24 条请求试跑包](examples/smoke.zip)

![离线负载预览](preview.png)

## 第一次使用

1. 解压工具包，双击 `index.html`。也可以单独保存 HTML 到本地后打开。无需安装软件包或联网。
2. 从“长短混合”开始。默认 seed 42，512 条请求，Gamma 到达，平均目标 12 QPS。最后一条在约 43.10 秒到达。试着只改 CV，观察到达峰值和每秒新增计算量。
3. 展开“输入长度 L”和“缓存命中 H”。可以直接编辑长度分桶、命中率分桶和条件概率矩阵。网页标有 % 的输入框填 75，JSON 中对应 0.75。
4. 点击“下载数据集”得到 ZIP。下拉菜单可单独导出 trace、元数据、CSV、预热前缀或统计。保留配置文件，下次导入可复现同一批请求。
5. 大规模实验建议点击“导出配置”，再运行 Python。网页预览上限为 10 万条，浏览器生成完整 ZIP 时限制为 1600 万个 token（含预热）且配置的单条上限不超过 100 万。超过后仍可导出有效配置。

## Python 流式生成

在本目录执行，依赖 Python 3.9+ 标准库。输出目录应为新路径，防止和之前的实验混合。下列命令分别生成独立实验。

```bash
python3 generate.py --list
python3 generate.py --config examples/smoke.json --out test-24
python3 generate.py --config examples/online.json --out online-60s
python3 generate.py --config workload_config.json --out from-browser
```

例如，要生成 1,000 条输入长度在 512 至 16,384、命中率服从零膨胀 Beta 分布的请求，执行

```bash
python3 generate.py --preset mixed --seed 42 --count 1000 \
  --arrival gamma --qps 12 --cv 1.5 \
  --length-dist loguniform --min-length 512 --max-length 16384 --align 128 \
  --hit-dist zero_beta --block 128 --cache pool --pool-size 16 --zipf 1.2 \
  --out mixed-1000
```

固定 L、命中率和持续时间，或仅采样元数据以估算大规模实验的 token 总量

```bash
python3 generate.py --preset chat --duration 60 --arrival poisson --qps 8 \
  --fixed-length 8192 --hit-rate 0.75 --out fixed-8k
python3 generate.py --preset agent --count 100000 --meta-only --out agent-estimate
```

`--count` 与 `--duration` 任选一个。使用 `--config` 可读完整或局部配置，优先级从低到高为默认值、模板、配置文件、命令行选项。固定长度必须符合 `--align`，任意整数长度可设 `--align 1`。设置 `--token-min` 和 `--token-max` 以匹配词表。完整参数见 `python3 generate.py --help` 和 [presets.json](presets.json)。

## 现成配置和场景

| 可导入的配置 | 负载 |
| --- | --- |
| [smoke.json](examples/smoke.json) | 24 条，4 QPS，两个共享前缀。输入共 35,584 tokens，目标新增 20,480 tokens |
| [online.json](examples/online.json) | 60 秒，六个流量阶段，按长度选择命中分布。固定种子生成 624 条，峰值每秒 38 条，L 不超过 16K |
| [hit_histogram.json](examples/hit_histogram.json) | 泊松到达，独立设置六档命中权重，包括 30% 的冷请求采样权重 |
| [session.json](examples/session.json) | 256 条，多轮追加，轮间间隔至少 1.5 秒，最长 16K |

| 模板 ID | 适用实验 |
| --- | --- |
| `mixed`、`chat`、`session` | 长短混合、日常对话、多轮会话 |
| `agent`、`rag`、`document`、`hot` | 编程代理、检索问答、长文档、热点前缀 |
| `tide`、`batch`、`stress` | 潮汐流量、离线批量、极端长短交替 |
| `same_l` | 固定 32K，目标命中比例循环取 0、50%、75%、87.5%、93.75% |
| `same_q` | 目标新增固定在 2K，历史长度依次为 0、8K、30K、62K、126K |
| `cv` | 只调整 CV，对比相同请求内容下的不同到达聚集程度 |
| `hol` | 约 95% 短请求，5% 极长请求，观察队头阻塞 |
| `oscillation` | 循环输入 CP 阈值附近的长度，检查频繁切换 |

模板中的 K 表示 1024。部分模板最长到 128K。原 v2 实验的 `limits.max_length` 为 16384，执行前请核对部署侧的单序列上限、每轮 token 预算、分块和缓存容量。生成器不擅自截断到某个设备的上限。

## 分布定义

- 到达支持 `constant`、`poisson`、`gamma`、`burst`、`periodic`、`piecewise`、`batch`、`empirical`。Gamma 间隔的形状是 1/CV²，平均间隔为 1/QPS。突发和分段使用循环的分段常数强度，按累计强度采样到达时间。周期波形每周期离散为 128 段。实测样本为升序毫秒数组，不循环。时长窗按左闭右开截取。固定条数时，平均 QPS 的窗口取从零到最后一条所在秒的末端，单秒峰值按整秒桶计算。
- 长度支持固定、均匀、对数均匀、正态、对数正态、截断 Pareto、双峰、直方图、经验样本、循环序列和长短交替。普通连续采样值四舍五入到对齐粒度并限制在有效区间。正态和对数正态越界会堆积在边界。双峰位置相对最小值到最大值的跨度。直方图每行是 `[下限,上限,权重]`，桶内均匀采样可对齐长度。经验分布有放回采样，序列按原顺序循环。
- 目标命中支持固定、均匀、Beta、零膨胀 Beta、双峰、直方图、按 L 条件分布、循环序列、高低交替、固定新增 Q 和上一轮历史。双峰在配置区间的最低和最高 20% 范围内取样。条件矩阵每行的第一列为 L 上限（含），最后一行用 `null` 兜底。其余五列分别为 0%、(0,50%)、[50%,80%)、[80%,95%)、[95%,100%) 的相对权重。各行独立归一化。直方图和矩阵描述抽样权重，有限样本和块对齐后观察到的占比会有差异。
- 随机种子将到达、长度、命中、复用四类抽样分开。固定条数的普通前缀池实验仅改 QPS 或 CV 会保留原始请求内容。会话复用依赖到达间隔，改变时序可能改变会话配对。

## 前缀复用和真实命中

**所有命中指标均为目标值。** 先根据比例生成期望长度，再受最少新增量、会话历史限制，最后向下对齐到完整 KV block。默认保留至少 1 个新增 token。设为 100% 仍可能少一个块。只有允许全命中且长度能对齐时才可设置 `min_new=0` 生成 Q=0，请先确认运行器支持。固定 Q 模式要保证 L−Q 为块大小的整数倍。

| 模式 | 数据行为 | 使用要求 |
| --- | --- | --- |
| `pool` | 按 Zipf 热度选择前缀。相同前缀 ID 的请求共享对应的 token 序列。每个用到的前缀按最大需要长度写入预热文件 | 需要预热时，先执行预热文件，等待其完成并保留 KV，再独立计时执行 trace。确保 DP 路由和缓存可见性一致 |
| `session` | 首轮冷启动。后续请求从已满足时间间隔的会话中抽取并复制父请求前 H 个 token。开启追加时将采样长度加到上轮输入，最长不超过配置上限 | 复用的是上轮输入，不包含真实生成的模型输出。间隔按请求到达时间计算，不能保证上一轮已经完成 |
| `target` | 独立生成各请求 token，仅在元数据中标注期望命中 | 适用于支持显式 KV 准备的执行器。普通运行器不会根据元数据自动命中 |

默认 token ID 区间为 [1000,30000]。共享池内容使用区间下半部分，独立后缀首 token 取上半部分，其余在完整区间内采样。使用前根据模型选择不含特殊 token 的连续范围。这些是压测用的合成 ID，不能用于评估模型语义质量。缓存淘汰、路由、预热、页对齐、意外前缀重合和调度次序均影响实际命中，请单独采集执行器的真实命中长度。

## 输出与回放

| 文件 | 内容 |
| --- | --- |
| `trace.jsonl` | 一行一条请求，字段仅含 `request_id`、`arrival_ms`、`token_ids`，供执行器读取 |
| `prefix_pool.jsonl` | 预热用请求，格式相同，独立于计时 trace。无共享前缀时为空 |
| `trace_meta.jsonl` | 原始输入 L、期望命中、块对齐后的目标 H、Q=L−H、前缀 ID、会话和父请求序号（从 1 开始） |
| `preview.csv` | 同一批请求的表格明细 |
| `workload_config.json` | 完整参数与种子 |
| `workload_stats.json` | 输入和预填充长度分位数、QPS、命中请求比例、目标 H 总量与总输入量之比等 |

`--meta-only` 省略前两个 token 文件。Python 分块写出 token，不保留整批 token 数组。会话来源关系和分位数直方图会占用额外内存。建议先估算规模再生成大文件。

将同一个 `trace.jsonl` 分别交给五种策略的执行器，保持预热方式和初始状态可比。得到五份带有 plan、receipt、drain、summary 等事件的真实 run 后，在 [DCP Replay](../dcp-replay-visualizer/) 中同时载入这五份 run 和原 trace。**生成器 ZIP 中的六个文件用途各异，不能直接当作六份回放文件。** 生成器不模拟 NPU 时延、TTFT 或 CP 调度，也不要求修改现有回放器。

## 维护与测试

`workload.py` 负责采样与 token 片段，`generate.py` 负责 CLI 和流式输出。浏览器源文件在 `web/` 下。修改网页或预设后运行

```bash
python3 build.py
python3 -m unittest discover -s tests -v
```

安装 Node.js 18+ 时，测试会额外对照两端 46 组配置的元数据和统计，并对小规模配置逐 token 检查。只运行 Python 生成器和离线页面无需 Node.js。
