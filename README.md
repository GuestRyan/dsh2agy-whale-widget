# dsh2agy-xiaojiang（小江挂件 `v1.0.0`）

面向 Google Antigravity 的零第三方依赖桌面悬浮挂件。本版本由旧版 `dsh2agy-whale-widget` 原地彻底重写而来，移除了上游脚本补丁层、记账定价表、自动续跑后台与旧版静态页面，只保留挂件核心体验与可自定义能力，同时支持**不安装原生面板也能独立运行**。

署名：`GuestRyan`

## 核心功能

1. **额度与今日词元监控**：每 30 秒刷新 5 小时剩余额度、本周剩余额度与今日词元总量（支持「词元」与「`K/M/B toks`」切换）。底部三色状态条内嵌离线 Google Sans Flex 字体与 `tabular-nums`，5 小时额度加粗显示（`800`），百分比按阈值变色（`>75%` 绿、`50–75%` 蓝、`25–50%` 黄、`5–25%` 红、`0–5%` 红色缓慢闪烁），词元保持白色 `#ffffff`。
2. **点击强刷与冷却控制**：点击角色本体或底部状态条可调用 Antigravity 官方 `RetrieveUserQuotaSummary(forceRefresh: true)` 强刷额度，默认 `15s` 冷却（支持 `0–300s` 配置）。
3. **五帧互动与 Gemini 元素发夹**：`默认` 与 `yo` 皮肤内置 `idle`/`eat`/`wait`/`xd`/`grin` 五帧 WebP 表情联动（`q=92` + 无损透明通道，总计约 1.0 MB）；支持按当前模型渲染 Gemini 元素 BB 发夹（`H`/`He`/`C`/`Ne`/`Ar`），并区分 Orchestrator 规划期与执行期模型。
4. **猫骑江联动皮肤**：通过 `dsh2agy-native-panels` 暴露的 `/api/events/onPilotDispatch` 事件总线接收派单状态（未安装原生面板时安静保持 `default` 皮肤，不再扫描其他插件内部目录）。
5. **音效与气泡自定义**：内置音效仅保留原 `音效1` 并改名为 `默认`（`default-press.mp3` / `default-release.mp3`），支持上传、切换和删除自定义音效（WAV/MP3/OGG）。内置气泡图为空，支持自定义气泡文案与上传自定义图片。
6. **主题跟随与轻量设置页**：挂件右键菜单、弹窗与托管设置页均自动跟随 Antigravity 明暗主题；设置页 `dist/xiaojiang-app.html` 改为原生轻量 `postMessage` JSON-RPC 2.0 桥接并遵循 `TCB_Style_S1` 规范，体积控制在 `30 KB` 以内。

## 数据与迁移

- 插件运行数据默认保存于 `%USERPROFILE%\.gemini\antigravity\plugin_data\dsh2agy-xiaojiang`（可通过 `AGY_XIAOJIANG_DATA_DIR` 覆盖）。
- 首次启动且目标目录尚无 `prefs.json` 时，会自动从旧版 `plugin_data\dsh2agy-whale-widget` 迁移皮肤选择、词元单位、基础开关、尺寸、自定义音效和自定义气泡图片（自动跳过已移除的旧版内置素材）。

## 目录结构

```text
plugin.json                   插件清单（v1.0.0）
native-panel.json             原生面板注册清单（id: xiaojiang）
mcp_config.json               MCP stdio 配置
assets/skins/                 11 张 RGBA WebP 皮肤与 roles.json
assets/media/                 默认按压/松开音效
assets/fonts/                 离线 Google Sans Flex 可变字体
lib/                          额度、今日词元、活动模型、事件消费、宿主路由、悬浮端与 CDP 宿主
dist/mcp-server.mjs           MCP 服务（3 个工具 + ui://xiaojiang/app.html 资源）
dist/native-rpc-bridge.mjs    本机回环共享 JSON-RPC 桥
dist/xiaojiang-app.html       轻量原生设置页（TCB_Style_S1）
sidecars/xiaojiang/           纯后台悬浮服务（无网页界面）
tests/                        单元与集成测试
```

## 版本与校验

本仓库遵循 TCB 版本规则：常规更新递增 `patch` 位；`minor` 与 `major` 位变更须先获批准。

```powershell
npm run check
npm test
```

## 常用 MCP 工具

- `xiaojiang_open_widget`：打开小江挂件设置页并返回首屏快照。
- `xiaojiang_balance_status`：查询 5 小时/本周额度、今日词元统计与挂件状态。
- `xiaojiang_http_bridge`：仅供设置页通过 MCP 桥接 `/xiaojiang/*` 路由。
