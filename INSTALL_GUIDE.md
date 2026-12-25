# 小江挂件（`dsh2agy-whale-widget` V0.5.4.3）安装与自检指南

> **正式插件 ID**：`dsh2agy-whale-widget`（MCP Server 名称为 `dsh2agy-whale-widget_whale`，Sidecar ID 为 `dsh2agy-whale-widget/whale`）。请勿修改插件目录名与 `plugin.json` 中的 `name` 字段。

本文档用于指导用户或 **Antigravity Agent** 在本地环境安装、校验并启用本插件。插件为 **100% 独立自包含包**（`V0.5.4.3`，基于 `MeteorNOX/DeepSeek-Balance-Whale-Widget` `0.4.3` 适配重构，后两位版本号（`4.3`）与原版仓库（`0.4.3`）保持同步），**零外部 npm 依赖，也完全独立于 `agy-powertools` 与任何外部桌面客户端**，仅需系统或 Antigravity 自带的 Node.js（v20 或 v22+）。

---

## 一、压缩包内容清单（`dsh2agy-whale-widget-V0.5.4.3.zip`）

解压 `dsh2agy-whale-widget-V0.5.4.3.zip` 后，根目录结构如下：

- `INSTALL_GUIDE.md`：压缩包根目录安装与自检指南（插件目录内亦保留一份相同副本）。
- `dsh2agy-whale-widget/`：完整自包含插件目录：
  - `plugin.json` / `mcp_config.json`：插件元数据（`0.5.4.3`）与 MCP 启动配置（`dist/mcp-server.mjs`）。
  - `LICENSE` / `NOTICE.md` / `PROVENANCE.md`：MIT 许可（保留 `MeteorNOX` 与 `GuestRyan`）、上游归属与素材授权说明（含公开分发前 `default.png` 原 `jwc` 皮肤及衍生图标 `icon.png` 版权提示）。
  - `sidecars/whale/`：常驻 Sidecar（`sidecar.json` + `main.mjs`，`has_web_ui: false`），负责后台全局窗口悬浮挂载与周重置自动续跑状态控制；左侧边栏设置面板统一由 `dsh2agy-native-panels` 托管并按 `TCB_Style_S1` 规范渲染。
  - `dist/`：`mcp-server.mjs` 与单文件自包含 MCP App `whale-app.html`。
  - `lib/`：
    - `antigravity-quota.mjs`：直连 Antigravity Language Server RPC 与渲染层快照读取 5小时 / 本周额度。
    - `antigravity-tokens.mjs`：直接读取 Antigravity 原生 `transcript.jsonl`，统计今日及近 7 天词元消耗与模型明细，支持 `词元`（默认）与 `K/M/B toks` 切换。
    - `antigravity-pricing.mjs`：内置 Antigravity 6 款模型（Gemini 4 Carbon / Argon / Neon / Hydrogen 与 Claude Opus 5.5 / Sonnet 5.5）按词元定价表与费用估算。
    - `quota-auto-resume.mjs`：周额度重置状态机与近 7 天 `transcript.jsonl` 停止任务扫描、去重与冷却防抖护栏（状态持久化至 `auto-resume-state.json`）。
    - `global-window-host.mjs`：通过 `DevToolsActivePort` 将挂件自动挂载到 Antigravity 主窗口与各工作区窗口，并在周重置时主动通知已连接页面。
    - `whale-client-adapter.mjs`：前端气泡文案、底部三色纯数值栏、单位切换、周重置续跑页面检测与自动续跑执行脚本。
    - `whale-host.mjs`：独立本地路由宿主，所有状态持久化至 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget`。
  - `rules/AGENTS.md` & `skills/whale-widget/SKILL.md`：Agent 行为规则与技能手册。
  - `assets/`：
    - `assets/icon.png`：插件图标。
    - `assets/whale-widget-core.js`：前端核心挂件脚本。
    - `assets/skins/`：预置皮肤 `default.png`（默认即原 `jwc` 角色）、`yo.png`（`yo` 候选皮肤）、`cat_ride_jiang.png`（猫骑江）与 `roles.json`；`默认` 与 `yo` 各附五帧差分图 `<角色ID>_<帧>.png`（待机为主图，另含 `eat` / `wait` / `xd` / `grin`）。已移除 `whale_classic.png`（小鲸鱼）。
    - `assets/media/`：内置音效（仅保留 `小黄鸭` `Ya1/Ya2.mp3` 与 `音效1` `D1/D2.mp3`）与动图（`.gif`）。

---

## 二、标准安装步骤

### Step 1：确认环境与目录

- 确认 `node -v` >= v20（推荐 v22+）。
- 目标插件目录：
  - **Windows**：`%USERPROFILE%\.gemini\config\plugins\dsh2agy-whale-widget`
  - **macOS / Linux**：`~/.gemini/config/plugins/dsh2agy-whale-widget`
- 插件独立数据目录（首次运行自动创建，支持 `AGY_WHALE_DATA_DIR` 覆盖）：
  - **Windows**：`%USERPROFILE%\.gemini\antigravity\plugin_data\dsh2agy-whale-widget`
  - **macOS / Linux**：`~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget`

### Step 2：获取并放置插件目录

#### 方式 A：从 GitHub 直接克隆（推荐）

**Windows PowerShell**：
```powershell
$dst = Join-Path $env:USERPROFILE ".gemini\config\plugins\dsh2agy-whale-widget"
git clone https://github.com/GuestRyan/dsh2agy-whale-widget.git $dst
```

**macOS / Linux Bash**：
```bash
git clone https://github.com/GuestRyan/dsh2agy-whale-widget.git "$HOME/.gemini/config/plugins/dsh2agy-whale-widget"
```

#### 方式 B：从离线压缩包复制

将压缩包内的 `dsh2agy-whale-widget/` 完整复制到目标插件目录（已有旧版时可先备份再覆盖；不会破坏 `plugin_data/dsh2agy-whale-widget/` 下的用户历史设置）：

**Windows PowerShell 示例**（假设已解压到 `<UNPACK_DIR>`）：
```powershell
$dst = Join-Path $env:USERPROFILE ".gemini\config\plugins\dsh2agy-whale-widget"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force "<UNPACK_DIR>\dsh2agy-whale-widget\*" $dst
```

**macOS / Linux Bash 示例**：
```bash
dst="$HOME/.gemini/config/plugins/dsh2agy-whale-widget"
mkdir -p "$dst"
cp -R "<UNPACK_DIR>/dsh2agy-whale-widget/." "$dst/"
```

### Step 3：内置皮肤、五帧联动与持久化机制

- 首次启动时，`ensureBundledSkins()` 会非破坏性地将 `assets/skins/roles.json` 中除 `default` 外的内置角色主图（**`yo`** 的 `yo.png`、**`猫骑江`** 的 `cat_ride_jiang.png`）复制到数据目录 `roles/`，并把内置角色补齐到数据目录的 `roles.json` 索引，同时自动清理历史遗留的 `whale_classic` 文件与索引（若当前选中为 `whale_classic` 则回退 `default`）；**`默认`**（原 `jwc` 角色）主图直接读取内置 `assets/skins/default.png`。
- **`默认` 与 `yo` 支持五帧表情联动**：待机 `idle`（主图）、AI 思考或生成中 `eat`（吃大米）、审查确认或提问等待 `wait`（鼓嘴 `><`）、戳一下 `xd`（Q 弹 `><`）、对话完成或三连戳 `grin`（呲牙笑）。宿主通过 `/dsh-whale/image.png?frame=<帧>` 与 `/dsh-whale/role-image.png?id=<角色ID>&frame=<帧>` 提供差分图：非待机帧优先读取数据目录 `roles/<角色ID>_<帧>.png`，其次读取内置 `assets/skins/<角色ID>_<帧>.png`；缺图或帧名非法时无感回退到该角色默认主图，不产生 404。`猫骑江` 等无差分皮肤保持原样。
- 切换皮肤后自动调用 `/dsh-whale/role-select.json` 写入 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget/prefs.json`（`{ "selectedRole": "..." }`），重启 Antigravity 或新建工作区窗口后自动恢复所选皮肤。

### Step 4：语法与独立运行校验

**Windows PowerShell**：
```powershell
$p = "$env:USERPROFILE\.gemini\config\plugins\dsh2agy-whale-widget"
@(
  "lib/antigravity-quota.mjs",
  "lib/antigravity-tokens.mjs",
  "lib/antigravity-pricing.mjs",
  "lib/quota-auto-resume.mjs",
  "lib/whale-host.mjs",
  "lib/whale-client-adapter.mjs",
  "lib/global-window-host.mjs",
  "dist/mcp-server.mjs",
  "sidecars/whale/main.mjs",
  "assets/whale-widget-core.js"
) | ForEach-Object {
  node --check (Join-Path $p $_)
  if ($LASTEXITCODE -ne 0) { throw "Syntax check failed: $_" }
}
"SYNTAX_OK"
```

**macOS / Linux**：
```bash
p="$HOME/.gemini/config/plugins/dsh2agy-whale-widget"
for f in lib/antigravity-quota.mjs lib/antigravity-tokens.mjs lib/antigravity-pricing.mjs lib/quota-auto-resume.mjs lib/whale-host.mjs lib/whale-client-adapter.mjs lib/global-window-host.mjs dist/mcp-server.mjs sidecars/whale/main.mjs assets/whale-widget-core.js; do
  node --check "$p/$f" || exit 1
done
echo "SYNTAX_OK"
```

### Step 5：启用与重启生效

1. 检查 `~/.gemini/config/config.json`，确认未将 `plugins["dsh2agy-whale-widget"].enabled` 设为 `false`。
2. **重启 Antigravity**：使常驻 Sidecar（`sidecars/whale/sidecar.json`）、MCP Server 与全局窗口悬浮挂件同时加载生效。

---

## 三、安装后功能与界面验收指引

1. **底部动态变色纯数值栏、30 秒自动刷新与气泡默认文案**：
   - 挂件自动附着于 Antigravity 窗口右下角，侧栏与控制面板均展示为 **`小江挂件`**，额度与词元统计默认 **每 30 秒** 自动刷新一次；底部状态栏位于角色图标正下方（不遮挡角色），**仅显示 3 个纯数值，无任何文字标签**：
     - 5小时 / 本周剩余百分比：文字颜色随数值动态变化（`>75%` 绿、`50–75%` 蓝、`25–50%` 黄、`5–25%` 红、`0–5%` 红色缓慢闪烁）
     - 今日消耗词元：**默认白色 `#ffffff`**（默认显示如 `9.51百万词元`，切换后为大写 `9.51Mtoks`）
   - 打开气泡后，椭圆框内清晰显示 3 行且不溢出：
     - `5小时 [百分比]`
     - `本周 [百分比]`
     - `今日 [x千/百万/十亿词元（默认）| K/M/B toks（可选）]`
2. **版本号、单位切换、周重置续跑、音效与双皮肤持久化**：
   - 菜单面板右上角版本显示为 **`V0.5.4.3`**。
   - 在挂件菜单或控制面板工具栏可切换 `词元（默认）` 与 `K/M/B toks`，以及开启/关闭 `周重置续跑`（默认开启，支持在控制面板与 Sidecar 状态页点击「立即检测」）。
   - 内置音效精简为 `小黄鸭` 与 `音效1`。
   - 可在 **`默认`**、**`yo`** 与 **`猫骑江`** 皮肤间切换并持久化至 `prefs.json`；选择 `默认` 或 `yo` 时挂件随对话状态切换五帧表情，缺图时回退主图；仅 Gemini 元素模型下会在全皮肤头顶佩戴对应符号 BB 发夹。
3. **MCP 工具与定价表检查**：
   - 调用 `whale_balance_status`：返回脱敏后的 5小时 / 本周额度、今日及近 7 天词元用量、估算费用与当前皮肤。
   - 调用 `whale_usage_ledger`：只读返回近 7 天每日词元消耗汇总与分模型明细。
   - 调用 `whale_open_widget`：打开控制面板，查看 6 款 Antigravity 模型按词元定价表、切换单位或全局悬浮开关。

---

## 四、安全与隐私红线

- **严禁读取、打印或回显**任何本地访问 Token、CSRF Token、环境变量密钥或凭据原文。
- 输出路径保持脱敏（`~`、`%USERPROFILE%` 或 `<AppData>`），不修改其他已安装插件或用户原始会话日志文件。

---

## 五、常见问题排查

| 现象 | 排查方式 |
| :--- | :--- |
| 重启后窗口右下角没有悬浮小江挂件 | 检查 Antigravity 调试端口文件是否存在（Windows: `%APPDATA%\Antigravity\DevToolsActivePort`，macOS: `~/Library/Application Support/Antigravity/DevToolsActivePort`）；检查 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget/overlay-settings.json` 中 `globalOverlay` 是否为 `true`。 |
| 皮肤列表异常或切换未持久保存 | 检查 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget/roles/roles.json` 及 `prefs.json` 读写权限；必要时重启 Sidecar。 |
| 切换 Antigravity 工作区窗口后挂件未立即出现 | `global-window-host.mjs` 会定期轮询 `DevToolsActivePort` `/json/list`，等待数秒即可自动挂载到新窗口。 |
