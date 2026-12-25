# dsh2agy-xiaojiang（小江挂件 `v1.0.0`）

面向 Google Antigravity 的零第三方依赖桌面悬浮挂件。挂件支持**独立运行**（无原生面板也可完整运行与配置）和**原生面板托管**双模式，所有资源与路由统一归于 `/xiaojiang/*`。

署名：`GuestRyan`

## 核心功能

1. **额度与今日词元监控**：每 30 秒刷新 5 小时剩余额度、本周剩余额度与今日词元总量（支持「词元」与「`K/M/B toks`」切换）。底部三色状态条内嵌离线 Google Sans Flex 字体与 `tabular-nums`，5 小时额度加粗显示（`800`），百分比按阈值变色（`>75%` 绿、`50–75%` 蓝、`25–50%` 黄、`5–25%` 红、`0–5%` 红色缓慢闪烁），词元保持白色 `#ffffff`。
2. **点击强刷与冷却控制**：点击角色本体或底部状态条可调用 Antigravity 官方 `RetrieveUserQuotaSummary(forceRefresh: true)` 强刷额度，默认 `15s` 冷却（支持 `0–300s` 配置）。
3. **五帧互动、回弹物理与 Gemini 元素发夹**：`默认` 与 `yo` 皮肤内置 `idle`/`eat`/`wait`/`xd`/`grin` 五帧 WebP 表情联动（`q=92` + 无损透明通道，总计约 1.0 MB）；支持 `0.22s cubic-bezier(.34,1.56,.64,1)` 按压回弹（不受系统减弱动画影响）、透明区域穿透与滚轮穿透；支持按当前模型渲染 Gemini 元素 BB 发夹（`H`/`He`/`C`/`Ne`/`Ar`），并区分 Orchestrator 规划期与执行期模型。
4. **猫骑江联动皮肤**：通过 `dsh2agy-native-panels` 暴露的 `/api/events/onPilotDispatch` 事件总线接收派单状态（未安装原生面板时安静保持 `default` 皮肤）。
5. **统一 `00–06` 内置音效库与气泡自定义**：内置 7 组音效与 8 个音频片段（`00 默认`、`01 轻戳`、`02 派单`、`03 完成`、`04 预警`、`05 提示`、`06 干饭`），同时保留自定义 WAV/MP3/OGG 上传、裁剪、建组、置顶与删除。内置气泡图为空，保留完整常驻思考泡泡、泡泡框与内容编辑器及自定义配图管理。
6. **主题跟随与轻量设置页**：挂件右键菜单、弹窗与托管设置页均自动跟随 Antigravity 明暗主题；设置页 `dist/xiaojiang-app.html` 使用原生轻量 `postMessage` JSON-RPC 2.0 桥接并遵循 `TCB_Style_S1` 规范，体积控制在 `50 KB` 以内。

## 数据目录

插件运行数据默认保存于 `%USERPROFILE%\.gemini\antigravity\plugin_data\dsh2agy-xiaojiang`（可通过 `AGY_XIAOJIANG_DATA_DIR` 覆盖）。

## 目录结构

```text
plugin.json                   插件清单（v1.0.0）
native-panel.json             原生面板注册清单（id: xiaojiang）
mcp_config.json               MCP stdio 配置
assets/skins/                 11 张 RGBA WebP 皮肤与 roles.json
assets/media/                 00–06 内置音效文件（8 个音频）
assets/fonts/                 离线 Google Sans Flex 可变字体
assets/xiaojiang-widget-core.js  完整悬浮挂件核心脚本
lib/                          额度、今日词元、事件消费、宿主路由、悬浮端与 CDP 宿主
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

## 许可证

本项目采用 **MIT + NO CLAUDE License (MITNC-1.0)**（SPDX: `LicenseRef-MITNC-1.0`），完整条款见 [LICENSE](LICENSE)。
