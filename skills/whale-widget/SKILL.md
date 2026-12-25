---
name: whale-widget
description: >-
  Antigravity 小江挂件（dsh2agy-whale-widget V0.5.4.3）指南：零依赖独立运行、全窗口全局悬浮挂件、5小时与本周额度每 30 秒实时监控、周额度重置自动续跑（individual quota reached）、Antigravity 6款模型按词元定价估算、今日与近7天词元统计（词元/toks单位切换）、底部三色纯数值栏、Gemini 模型元素 BB 发夹（H/He/C/Ne/Ar）与默认（原jwc）/yo/猫骑江皮肤持久化。
---

# 小江挂件 (`dsh2agy-whale-widget` V0.5.4.3)

本插件（侧栏与插件展示名：**`小江挂件`**）为面向 **Google Antigravity** 的完全独立桌面增强插件（版本 `V0.5.4.3`，后两位版本号与原版仓库 `0.4.3` 同步，MIT 协议保留原作者 `MeteorNOX` 与适配者 `GuestRyan`）。与 `agy-powertools` **零依赖、完全独立**：额度直连 Antigravity Language Server RPC 与渲染层快照（默认 **每 30 秒** 自动刷新），词元统计直接读取 Antigravity 原生 `transcript.jsonl`，`agy-powertools` 不参与运行链路。所有持久化状态均独立保存在 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget`。

## 界面口径与默认配置

1. **气泡默认文案与单位切换**：
   - 第 1 行：`5小时 [百分比]`
   - 第 2 行：`本周 [百分比]`
   - 第 3 行：`今日 [x千/百万/十亿词元（默认）| K/M/B toks（可选）]`
   - 支持在挂件菜单及控制面板工具栏一键切换 `词元（默认）` 与 `K/M/B toks`。
2. **底部动态变色纯数值栏（不遮挡角色）**：
   - 位于角色图标下方，仅显示三个纯数值、无文字标签：百分比随余量动态变色（`>75%` 绿、`50-75%` 蓝、`25-50%` 黄、`5-25%` 红、`0-5%` 红色缓慢闪烁），词元默认白色 `#ffffff`。
   - 内置音效仅保留 `小黄鸭` 与 `音效1`。
3. **多皮肤持久化（`prefs.json`）与 Gemini 模型发夹**：
   - 默认皮肤为 **`默认`**（原 `jwc` 角色，`assets/skins/default.png`），内置 **`yo`**（`assets/skins/yo.png`）与 **`猫骑江`**（`assets/skins/cat_ride_jiang.png`）；已彻底移除 `whale_classic`（小鲸鱼）皮肤。
   - 切换皮肤后自动持久化至 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget/prefs.json`，跨重启与新开窗口自动保留。
   - 联动 `agy-dsh-pilot`：当当前选择皮肤为 **`默认`** 且已派发任务至 DSH 运行中时，悬浮挂件自动切换为 **`猫骑江`**，全部 DSH 任务结束后自动恢复为 **`默认`**；其他皮肤不受影响。
   - **Gemini 模型元素 BB 发夹**：仅在 Gemini 元素模型（`H` / `He` / `C` / `Ne` / `Ar`）下于全部皮肤头顶佩戴对应配色的二次元亚克力 BB 夹，其他厂商模型自动隐藏；支持在挂件菜单与控制面板开关。
4. **周额度重置自动续跑（`auto-resume-state.json`）**：
   - 分别跟踪 `gemini.weekly` 与 `thirdParty.weekly` 重置窗口，并扫描近 7 天 `transcript.jsonl` 中因 `individual quota reached` 停止的对话。
   - 重置后在页面空闲时优先点击错误区域原生继续/重试按钮，兜底向输入框填入提示词（默认 `'继续'`）发送；具备同事件去重、5 分钟会话冷却与单次重置最多 5 任务限制。
   - 可在挂件 ☰ 菜单、Sidecar 状态页与 MCP 控制面板随时切换开关或点击「立即检测」。

## Antigravity 6 款模型按词元（Token）定价表（USD / 百万词元，输出含思考）

| 模型 | 输入 | 缓存读取 | 5分钟缓存写入 | 输出 | 备注 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Gemini 4 Carbon | $2.00 | $0.10 | - | $10.00 | 至 2026-12-01 后 $4.00 / $0.20 / $20.00 |
| Gemini 4 Argon | $2.00 | $0.10 | - | $10.00 | 至 2026-12-01 后 $4.00 / $0.20 / $20.00 |
| Gemini 4 Neon | $3.00 | $0.15 | - | $15.00 | 标准定价 |
| Gemini 4 Hydrogen | $1.50 | $0.075 | - | $7.50 | 标准定价 |
| Claude Opus 5.5 | $4.00 | $0.20 | $5.00 | $20.00 | 合作模型 |
| Claude Sonnet 5.5 | $2.00 | $0.10 | $2.50 | $10.00 | 合作模型 |

## MCP 工具

- **`whale_open_widget`**：打开交互式控制面板，支持切换 `默认` / `yo` / `猫骑江` 皮肤、开关 `Gemini 模型发夹`、调整 `点击刷新冷却`（默认 `15s`，`0–300s`）、切换 `词元` / `toks` 单位、开关全局悬浮显示与查看 6 款模型定价与消费估算。
- **`whale_balance_status`**：查询脱敏后的 5小时 / 本周额度、今日及近 7 天词元消耗、分模型消费估算与当前皮肤状态。
- **`whale_usage_ledger`**：只读查询最近 7 天 Antigravity 对话每日词元消耗明细（支持按日期与天数过滤）。

## 安全与隐私规范

- 所有输出均严格脱敏，绝不返回或打印任何访问 Token、CSRF Token 或环境变量密钥。
- 本机路径统一脱敏为 `~`、`%USERPROFILE%` 或 `<AppData>`，只读扫描对话日志，不修改原文件。
