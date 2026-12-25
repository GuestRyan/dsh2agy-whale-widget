# 小江挂件 (`dsh2agy-whale-widget` V0.5.4.3)

面向 **Google Antigravity** 的完全独立桌面悬浮「小江挂件」插件，每 30 秒自动刷新并实时监控模型配额、周额度重置自动续跑、本地会话词元（Token）消耗与按词元定价费用估算。

- **版本号**：`V0.5.4.3`（`0.5.4.3`，基于上游 [`MeteorNOX/DeepSeek-Balance-Whale-Widget`](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget) `0.4.3` 适配重构，后两位版本号（`4.3`）与原版仓库（`0.4.3`）保持同步；源码遵循 MIT 协议，原作者 `MeteorNOX` 与适配者 `GuestRyan` 版权信息完整保留，详见 [LICENSE](LICENSE)、[NOTICE.md](NOTICE.md) 与 [PROVENANCE.md](PROVENANCE.md)）。
- **与 `agy-powertools` 的关系**：**零依赖、完全独立**。本插件的额度读取直连 Antigravity Language Server RPC 与本地渲染层状态快照，词元统计直接读取 Antigravity 原生 `transcript.jsonl`，`agy-powertools` 不参与任何运行链路，也不依赖任何外部桌面客户端或第三方运行时。

## 一键安装（直接复制发给 Antigravity）

将下方整段提示词直接发送给你的 Antigravity Agent，即可全自动完成拉取、安装、自检并提示启用：

```text
请帮我从 GitHub 仓库 https://github.com/GuestRyan/dsh2agy-whale-widget.git 安装「小江挂件」插件（dsh2agy-whale-widget V0.5.4.3）：
1. 根据当前操作系统确定插件目录（Windows：%USERPROFILE%\.gemini\config\plugins\dsh2agy-whale-widget；macOS / Linux：~/.gemini/config/plugins/dsh2agy-whale-widget）。
2. 将仓库内容拉取或更新到上述目录（若目录已存在，先备份或保留原有配置，严禁删除个人数据目录 ~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget）。
3. 阅读仓库内的 INSTALL_GUIDE.md，确认本地 Node.js >= v20，并对所有 .mjs / .js 核心脚本执行 node --check 语法校验。
4. 检查 ~/.gemini/config/config.json，确保未将 dsh2agy-whale-widget 设为 disabled（enabled !== false）。
5. 完成安装与校验后汇报结果，并提醒我重启 Antigravity 使全局悬浮挂件、Sidecar 与 MCP 控制面板生效。
```

## 核心特性

1. **全窗口全局悬浮小江挂件与底部三色纯数值栏（每 30 秒自动刷新，点击调用官方接口强刷）**
   - 通过内置常驻 Sidecar（`sidecars/whale/`，后台守护无独立侧边栏视图）与 `DevToolsActivePort` 自动挂载到 Antigravity 主窗口与各工作区窗口右下角，每 30 秒自动刷新一次额度与词元消耗；点击挂件角色或底部状态栏会通过官方 `cloudCodeService.retrieveUserQuotaSummary(true)`（回退直调 Language Server `RetrieveUserQuotaSummary({ forceRefresh: true })`）主动强刷一次额度，默认 `15s` 冷却（`0–300` 秒可在挂件菜单与控制面板修改，持久化于 `overlay-settings.json` 的 `clickRefreshCooldownSec`）。支持拖拽、气泡弹窗、音效与菜单设置。
   - **侧栏托管约束**：未安装 `dsh2agy-native-panels` 时不显示独立侧边栏设置入口（可通过挂件 `☰` 菜单设置或对话调用 `whale_open_widget`）；安装 `dsh2agy-native-panels` 后由宿主统一托管左侧边栏面板并应用 `TCB_Style_S1` 规范与离线 Google Sans Flex 字体。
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

3. **多皮肤预置、联动与持久化切换**
   - 默认皮肤为 **`默认`**（原 `jwc` 角色，`assets/skins/default.png`），内置 **`猫骑江`**（`assets/skins/cat_ride_jiang.png`）与候选皮肤 **`yo`**（`assets/skins/yo.png`）；已彻底移除旧版 `小鲸鱼`（`whale_classic`）皮肤以规避版权风险，启动时会自动清理历史数据目录中的对应残留并回退至 `默认`。
   - **`默认` 与 `yo` 支持五帧表情联动**（参考 antigravity-observer）：待机 `idle`（`default.png` / `yo.png`）、AI 思考或生成中 `eat`（吃大米，`default_eat.png` / `yo_eat.png`）、审查确认或提问等待 `wait`（鼓嘴 `><`，`default_wait.png` / `yo_wait.png`）、戳一下 `xd`（Q 弹 `><`，`default_xd.png` / `yo_xd.png`）、对话完成或三连戳 `grin`（呲牙笑，`default_grin.png` / `yo_grin.png`）。差分帧图可放置于用户数据目录 `roles/<角色ID>_<帧>.png` 或内置 `assets/skins/<角色ID>_<帧>.png`；缺图、非法帧名或尚未提供时无感回退到该角色默认主图，不产生 404 或报错。`猫骑江` 等无差分皮肤保持原样。
   - **Gemini 模型元素 BB 发夹（默认开启）**：实时读取当前 Antigravity 模型选择器，仅在 Gemini 元素模型（`Hydrogen` → `H` / `Helium` → `He` / `Carbon` → `C` / `Neon` → `Ne` / `Argon` → `Ar`，含 `Orchestrator` 变体）下于全部皮肤头顶佩戴对应配色的二次元亚克力 BB 夹（左贴边自动防镜像倒字），Claude / GPT / 第三方模型自动隐藏；可在挂件 `☰` 菜单与控制面板开关。
   - 联动 `agy-dsh-pilot`：当前选择为 **`默认`** 时，一旦有任务派发至 DSH 运行即自动切换为 **`猫骑江`**（优先级最高），任务完成后自动恢复 `默认`；其他皮肤不受影响。
   - 皮肤选择实时持久化至 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget/prefs.json`，重启 Antigravity 或新建工作区窗口后自动恢复。
4. **周额度重置自动续跑（`individual quota reached`）**
   - 自动跟踪 `gemini.weekly` 与 `thirdParty.weekly` 重置状态，并只读扫描近 7 天 `transcript.jsonl` 中因 `individual quota reached` 停止的对话。
   - 检测到周额度重置且页面空闲时，优先点击错误区域原生继续/重试按钮，兜底在输入框填入提示词（默认 `'继续'`）发送，带同事件去重、5 分钟冷却与单次重置最多 5 任务护栏；支持在挂件 ☰ 菜单、Sidecar 面板与 MCP 控制面板随时开关或手动触发检测。
5. **纯独立数据目录与 MCP 控制面板**
   - 全部状态数据（`prefs.json`、`roles/`、`size.json`、`bubble.json`、`overlay-settings.json`、`auto-resume-state.json`）均保存在 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget`（支持 `AGY_WHALE_DATA_DIR` 覆盖）。
   - 提供 `whale_open_widget`、`whale_balance_status`、`whale_usage_ledger` 三个 MCP 工具及单文件控制面板 `dist/whale-app.html`。

## 目录结构

- [plugin.json](plugin.json) / [mcp_config.json](mcp_config.json)：插件清单（`0.5.4.3`）与 MCP Server 启动配置
- [INSTALL_GUIDE.md](INSTALL_GUIDE.md)：面向用户与 Agent 的完整安装及自检指南
- [LICENSE](LICENSE) / [NOTICE.md](NOTICE.md) / [PROVENANCE.md](PROVENANCE.md)：MIT 协议、上游归属与素材授权范围说明
- `assets/skins/`：预置皮肤包（`default.png` 默认、`yo.png` 候选皮肤、`cat_ride_jiang.png` 猫骑江、`roles.json`；五帧差分图为各角色 `<角色ID>_<帧>.png`）
- `assets/media/`：内置运行时音效（`小黄鸭` 与 `音效1`）及动图素材（`.gif`）
- `assets/whale-widget-core.js`：前端核心渲染脚本（MIT）
- `dist/`：`mcp-server.mjs` 与轻量自包含 MCP App `whale-app.html`；内嵌挂件核心由 `/dsh-whale/widget-core.js` 按需加载。
- `lib/`：`antigravity-quota.mjs`、`antigravity-tokens.mjs`、`antigravity-pricing.mjs`、`quota-auto-resume.mjs`、`global-window-host.mjs`、`whale-client-adapter.mjs`、`whale-host.mjs`、`widget-snapshot-coordinator.mjs`
- `sidecars/whale/`：Antigravity 常驻 Sidecar 与辅助栏状态页
- `rules/AGENTS.md` & `skills/whale-widget/SKILL.md`：Agent 规则与技能手册

## 安装

- **方式一（推荐）**：直接复制上方「一键安装」提示词发送给 Antigravity。
- **方式二（手动）**：将本仓库克隆或解压到 `~/.gemini/config/plugins/dsh2agy-whale-widget`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\dsh2agy-whale-widget`），随后重启 Antigravity；完整校验与排查步骤见 [INSTALL_GUIDE.md](INSTALL_GUIDE.md)。

## 自动化验证

使用 Node.js 24 运行内置测试，覆盖 DSH 派发状态读取、临时皮肤切换与恢复、宿主脚本签名变化后的重注、侧栏与内嵌挂件的联动状态展示、五帧表情与多角色帧图路由，以及首屏快照和资源加载性能：

```powershell
node --test tests/whale-linked-skin.test.mjs tests/global-window-host.test.mjs tests/widget-performance.test.mjs tests/native-bridge.test.mjs tests/whale-expressions.test.mjs tests/whale-model-hairpin.test.mjs
```

## 性能与按需加载

- 侧栏页面只内嵌轻量加载器。全局悬浮开启或页面已有挂件时，加载器直接返回；只有用户关闭全局悬浮且页面尚无挂件时，才请求一次挂件核心。并发调用共享同一请求，加载失败后释放重入锁，允许再次点击重试。
- MCP 挂件首屏快照缓存 10 秒。缓存有效时直接返回；过期后先返回旧快照，同时只启动一个后台刷新。`refresh: true` 立即作废旧缓存并等待新结果。经验证的写入请求依次执行，写入前和结束后均使缓存失效，后续读取会等待在途写入，旧刷新结果不会写回。写入路由出错时同样使缓存失效，外部修改偏好后不会继续返回旧值。
- 内嵌 HTML 以 UTF-8 缓存在内存中，按路径、修改时间和文件大小重新校验。`resources/read` 复用预编码的 JSON 字节，仅拼接当前请求编号与固定协议字段；其他工具请求独立分派，长时间的强制刷新不会阻塞 ping 或资源读取。
- 性能测试在真实 stdio MCP 子进程上运行。预热后 `whale_open_widget` 的缓存命中目标低于 5ms，约 700KiB 的完整资源帧端到端目标低于 10ms，读取小型替换页面的目标低于 5ms；实际数值由测试诊断输出给出。
- 测试使用临时数据目录，隔离真实插件偏好与 DSH 运行目录。测试内子进程会启动并关闭，测试不会停止或重启正在运行的 DeepSeek Harness。
