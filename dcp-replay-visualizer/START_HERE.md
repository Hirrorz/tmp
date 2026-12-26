# DCP Replay Visualizer — GPT handoff

本目录是 Dynamic CP 五策略同步回放可视化器的当前版本，供 GPT 重做视觉与交互时直接读取。

## 给 GPT 的入口

- **视觉重做提示词（请整份转交）**：`HANDOFF_PROMPT_ZH.md`
- GitHub 目录：https://github.com/Hirrorz/tmp/tree/main/dcp-replay-visualizer
- 当前版本打包：`dcp_replay_visualizer_20261226.zip`

## 文件说明

| 文件 | 作用 |
|---|---|
| `index.html` | 页面骨架、顶部控制条、5 策略容器 |
| `styles.css` | 当前视觉样式（待重做） |
| `app.js` | 交互逻辑：播放/步进、卡片、队列、DP cells、pin drawer、上传 |
| `model.js` | 事件解析与回放状态机：`buildBundle` / `stateAt` |
| `data_v2.js` | 默认 v2 并发实验数据（由 `build_data_bundle.py` 生成） |
| `build_data_bundle.py` | 从 trace + 5 份 run JSONL 生成 `data_v2.js` |
| `README.md` | 原有使用说明 |

## 默认数据摘要

- 实验：`20261225-dcp-concurrent` v2
- 129 请求 / 561,600 tokens / 约 14.57s
- 5 策略：`fixed_cp1`、`fixed_cp2`、`fixed_cp4`、`fixed_cp8`、`dcp`
- epoch 数：17 / 17 / 22 / 42 / 39

## 约束

纯静态 HTML/CSS/JS，无后端、无 CDN，直接打开 `index.html`；保持回放数据语义和所有现有交互功能。
