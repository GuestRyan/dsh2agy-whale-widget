# 小江挂件 (`dsh2agy-whale-widget` V0.2.4.2)

面向 **Google Antigravity** 的完全独立桌面悬浮「小江挂件」插件，每 30 秒自动刷新并实时监控模型配额、周额度重置自动续跑、本地会话词元（Token）消耗与按词元定价费用估算。

- **版本号**：`V0.2.4.2`（`0.2.4.2`，基于上游 [`MeteorNOX/DeepSeek-Balance-Whale-Widget`](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget) `0.4.2` 适配重构，后两位版本号（`4.2`）与原版仓库（`0.4.2`）保持同步；源码遵循 MIT 协议，原作者 `MeteorNOX` 与适配者 `GuestRyan` 版权信息完整保留，详见 [LICENSE](LICENSE)、[NOTICE.md](NOTICE.md) 与 [PROVENANCE.md](PROVENANCE.md)）。
- **与 `agy-powertools` 的关系**：**零依赖、完全独立**。本插件的额度读取直连 Antigravity Language Server RPC 与本地渲染层状态快照，词元统计直接读取 Antigravity 原生 `transcript.jsonl`，`agy-powertools` 不参与任何运行链路，也不依赖任何外部桌面客户端或第三方运行时。

## 一键安装（直接复制发给 Antigravity）

将下方整段提示词直接发送给你的 Antigravity Agent，即可全自动完成拉取、安装、自检并提示启用：

```text
请帮我从 GitHub 仓库 https://github.com/GuestRyan/dsh2agy-whale-widget.git 安装「小江挂件」插件（dsh2agy-whale-widget V0.2.4.2）：
1. 根据当前操作系统确定插件目录（Windows：%USERPROFILE%\.gemini\config\plugins\dsh2agy-whale-widget；macOS / Linux：~/.gemini/config/plugins/dsh2agy-whale-widget）。
2. 将仓库内容拉取或更新到上述目录（若目录已存在，先备份或保留原有配置，严禁删除个人数据目录 ~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget）。
3. 阅读仓库内的 INSTALL_GUIDE.md，确认本地 Node.js >= v20，并对所有 .mjs / .js 核心脚本执行 node --check 语法校验。
4. 检查 ~/.gemini/config/config.json，确保未将 dsh2agy-whale-widget 设为 disabled（enabled !== false）。
5. 完成安装与校验后汇报结果，并提醒我重启 Antigravity 使全局悬浮挂件、Sidecar 与 MCP 控制面板生效。
```

## 核心特性

1. **全窗口全局悬浮小江挂件与底部三色纯数值栏（每 30 秒自动刷新）**
   - 通过内置常驻 Sidecar（`sidecars/whale/`，侧栏展示名为 `小江挂件`）与 `DevToolsActivePort` 自动挂载到 Antigravity 主窗口与各工作区窗口右下角，每 30 秒自动刷新一次额度与词元消耗，支持拖拽、气泡弹窗、音效与菜单设置。
     - 第 1 行：`5小时 [百分比]`
     - 第 2 行：`本周 [百分比]`
     - 第 3 行：`今日 [x千/百万/十亿词元（默认）| K/M/B toks（可选，例如 15.4Ktoks / 9.51Mtoks）]`
   - 支持在挂件菜单及控制面板工具栏一键切换显示单位（默认简体中文 `词元` / 可选英文 `K/M/B toks`），设置自动持久化。
   - 底部状态栏位于角色图标正下方（不遮挡角色），仅展示 3 个纯数值且**词元默认白色 `#ffffff`**，**百分比文字随剩余额度动态变色**：`>75%` 绿色、`50–75%` 蓝色、`25–50%` 黄色、`5–25%` 红色、`0–5%` 红色并缓慢闪烁。
   - 内置音效仅保留 **`小黄鸭`**（`Ya1.mp3` / `Ya2.mp3`）与 **`音效1`**（`D1.mp3` / `D2.mp3`）。
2. **Antigravity 6 款模型按词元（Token）定价表**
   - 依据标准公开 API 定价（单位：USD / 百万词元，输出价格包含思考词元），自动按每轮对话记录的模型估算今日消费：

| 模型 ID | 模型名称 | 输入 | 缓存读取 | 5分钟缓存写入 | 输出（含思考） | 备注 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `gemini-4-carbon` | Gemini 4 Carbon | $2.00 | $0.10 | - | $10.00 | 优惠至 2026-12-01，之后 $4.00 / $0.20 / $20.00 |
| `gemini-4-argon` | Gemini 4 Argon | $2.00 | $0.10 | - | $10.00 | 优惠至 2026-12-01，之后 $4.00 / $0.20 / $20.00 |
| `gemini-4-neon` | Gemini 4 Neon | $3.00 | $0.15 | - | $15.00 | 标准定价 |
| `gemini-4-hydrogen` | Gemini 4 Hydrogen | $1.50 | $0.075 | - | $7.50 | 标准定价 |
| `claude-opus-5-5` | Claude Opus 5.5 | $4.00 | $0.20 | $5.00 | $20.00 | 合作模型 |
| `claude-sonnet-5-5` | Claude Sonnet 5.5 | $2.00 | $0.10 | $2.50 | $10.00 | 合作模型 |

3. **双皮肤预置与持久化切换**
   - 默认皮肤为 **`默认`**（原 `jwc` 角色，`assets/skins/default.png`），内置次选皮肤为 **`小鲸鱼`**（原经典小鲸鱼，`assets/skins/whale_classic.png`）。
   - 皮肤选择实时持久化至 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget/prefs.json`，重启 Antigravity 或新建工作区窗口后自动恢复。
4. **周额度重置自动续跑（`individual quota reached`）**
   - 自动跟踪 `gemini.weekly` 与 `thirdParty.weekly` 重置状态，并只读扫描近 7 天 `transcript.jsonl` 中因 `individual quota reached` 停止的对话。
   - 检测到周额度重置且页面空闲时，优先点击错误区域原生继续/重试按钮，兜底在输入框填入提示词（默认 `'继续'`）发送，带同事件去重、5 分钟冷却与单次重置最多 5 任务护栏；支持在挂件 ☰ 菜单、Sidecar 面板与 MCP 控制面板随时开关或手动触发检测。
5. **纯独立数据目录与 MCP 控制面板**
   - 全部状态数据（`prefs.json`、`roles/`、`size.json`、`bubble.json`、`overlay-settings.json`、`auto-resume-state.json`）均保存在 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget`（支持 `AGY_WHALE_DATA_DIR` 覆盖）。
   - 提供 `whale_open_widget`、`whale_balance_status`、`whale_usage_ledger` 三个 MCP 工具及单文件控制面板 `dist/whale-app.html`。

## 目录结构

- [plugin.json](plugin.json) / [mcp_config.json](mcp_config.json)：插件清单（`0.2.4.2`）与 MCP Server 启动配置
- [INSTALL_GUIDE.md](INSTALL_GUIDE.md)：面向用户与 Agent 的完整安装及自检指南
- [LICENSE](LICENSE) / [NOTICE.md](NOTICE.md) / [PROVENANCE.md](PROVENANCE.md)：MIT 协议、上游归属与素材授权范围说明
- `assets/skins/`：预置双皮肤包（`default.png` 默认、`whale_classic.png` 小鲸鱼、`roles.json`）
- `assets/media/`：内置运行时音效（`小黄鸭` 与 `音效1`）及动图素材（`.gif`）
- `assets/whale-widget-core.js`：前端核心渲染脚本（MIT）
- `dist/`：`mcp-server.mjs` 与自包含 MCP App `whale-app.html`
- `lib/`：`antigravity-quota.mjs`、`antigravity-tokens.mjs`、`antigravity-pricing.mjs`、`quota-auto-resume.mjs`、`global-window-host.mjs`、`whale-client-adapter.mjs`、`whale-host.mjs`
- `sidecars/whale/`：Antigravity 常驻 Sidecar 与辅助栏状态页
- `rules/AGENTS.md` & `skills/whale-widget/SKILL.md`：Agent 规则与技能手册

## 安装

- **方式一（推荐）**：直接复制上方「一键安装」提示词发送给 Antigravity。
- **方式二（手动）**：将本仓库克隆或解压到 `~/.gemini/config/plugins/dsh2agy-whale-widget`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\dsh2agy-whale-widget`），随后重启 Antigravity；完整校验与排查步骤见 [INSTALL_GUIDE.md](INSTALL_GUIDE.md)。
