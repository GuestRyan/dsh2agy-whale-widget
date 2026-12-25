# 第三方声明与上游归属说明（NOTICE）

**小江挂件**（`dsh2agy-whale-widget`，`V0.5.4.3`）是一款面向 Google Antigravity 的完全独立插件，基于以下开源项目适配与扩展：

- **上游项目**：[MeteorNOX/DeepSeek-Balance-Whale-Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget)（`dsh-whale-widget` v0.4.3）
- **原作者版权**：`Copyright (c) 2026 MeteorNOX`
- **上游协议**：MIT License（仅适用于源代码部分；图像、动图与音频素材按原样提供且不授予再许可，详见 [`PROVENANCE.md`](PROVENANCE.md)）
- **Antigravity 适配与扩展版权**：`Copyright (c) 2026 GuestRyan`

## 版本号说明

- 上游基线版本：`0.4.3`
- Antigravity 独立发行版本：`0.5.4.3`（`V0.5.4.3`），其中后两位版本号（`4.3`）与原版仓库 DeepSeek-Balance-Whale-Widget（`0.4.3`）保持同步，代码遵循 MIT 协议并完整保留原作者 `MeteorNOX` 与适配者 `GuestRyan` 的版权声明。

## 主要独立重构与适配内容

- 彻底剥离原运行时外部依赖，由自包含 Node.js ESM 本地宿主（`lib/whale-host.mjs`）统一管理配置，状态持久化于 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget`；与 `agy-powertools` 保持**零依赖、完全独立**。
- 额度读取（`lib/antigravity-quota.mjs`）直连 Antigravity Language Server RPC 与渲染层快照（默认每 30 秒自动刷新）；词元统计（`lib/antigravity-tokens.mjs`）直接读取 Antigravity 原生 `transcript.jsonl`，`agy-powertools` 不参与运行链路。
- 内置 Antigravity 6 款模型（Gemini 4 Carbon / Argon / Neon / Hydrogen 与 Claude Opus 5.5 / Sonnet 5.5）按词元（Token）标准定价表与消费估算（`lib/antigravity-pricing.mjs`）。
- 气泡文案精简为 `5小时 [百分比]` / `本周 [百分比]` / `今日 [词元 | K/M/B toks]`，底部状态栏按百分比阈值（>75% 绿、50–75% 蓝、25–50% 黄、5–25% 红、0–5% 红色缓慢闪烁）动态变色且词元默认白色（无文字标签），内置 `小黄鸭` 与 `音效1` 两组音效，默认皮肤设为 `默认`（原 `jwc` 角色），并提供 `yo` 与 `猫骑江` 皮肤；已移除上游 `whale_classic.png`（小鲸鱼）皮肤图像。
- 新增 Gemini 模型元素 BB 发夹（内联 SVG，仅 Gemini `H`/`He`/`C`/`Ne`/`Ar` 模型显示，全皮肤头顶锚点并支持开关持久化）以及周额度重置自动续跑状态机（`lib/quota-auto-resume.mjs`），通过独立去重与冷却机制避免重复触发。
