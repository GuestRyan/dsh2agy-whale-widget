# dsh2agy-xiaojiang（小江挂件 `v1.1.0`）

面向 Google Antigravity 的零第三方依赖桌面悬浮挂件。挂件支持**独立运行**（无原生面板也可完整运行与配置）和**原生面板托管**双模式，所有资源与路由统一归于 `/xiaojiang/*`。

署名：`GuestRyan`

## 核心功能

1. **双环额度状态条与今日词元监控**：每 30 秒刷新 5 小时剩余额度、本周剩余额度与今日词元总量（支持「词元」与「`K/M/B toks`」切换）。底部状态条与设置页顶栏均采用同心双环 SVG（外环 5 小时 / 内环本周），内嵌离线 Google Sans Flex 字体与 `tabular-nums`，5 小时额度加粗显示（`800`），百分比按阈值变色（`>75%` 绿、`50–75%` 蓝、`25–50%` 黄、`5–25%` 红、`0–5%` 红色缓慢闪烁），词元保持白色 `#ffffff`。
2. **点击强刷、刷新提示与冷却控制**：点击角色本体或底部状态条可调用 Antigravity 官方 `RetrieveUserQuotaSummary(forceRefresh: true)` 强刷额度，刷新期间状态条呈现线性模糊闪烁提示；默认 `15s` 冷却（支持 `0–300s` 配置）。
3. **八帧表情联动、回弹物理与发夹档位信号条**：内置 14 张 RGBA WebP 皮肤（`q=92` + 无损透明通道，总计 `< 1.5 MB`），其中 `默认` 皮肤支持 `idle`/`think`/`eat`/`wait`/`chin`/`grin`/`sad`/`xd` 八帧表情联动（由原生 `transcript.jsonl` 实时驱动：Plan 规划期显示 `think`、Work 执行期显示 `eat`、待确认显示 `wait`、后台子代理活跃显示 `chin`、任务完成后持续保持 `grin`、运行报错显示 `sad`、轻戳闪现 `xd`），`yo` 皮肤支持五帧联动。挂件支持 `0.22s cubic-bezier(.34,1.56,.64,1)` 按压回弹（不受系统减弱动画影响）、透明区域穿透与滚轮穿透；Gemini 元素 BB 发夹（`H`/`He`/`C`/`Ne`/`Ar`）新增基于 `GetUserStatus` `modelEffortTiers` 的思考档位信号条，并在 Orchestrator 模式下以金色文字标识。
4. **猫骑江联动皮肤**：通过 `dsh2agy-native-panels` 暴露的 `/api/events/onPilotDispatch` 事件总线接收派单状态（未安装原生面板时安静保持 `default` 皮肤）。
5. **统一 `00–04` 双段 MP3 音效库与气泡自定义**：内置 5 组按压/抬起双段 MP3 音效（`00 默认`、`01 卡林巴`、`02 卵石`、`03 轻扣`、`04 马林巴`，共 10 个音频），保留自定义 WAV/MP3/OGG 上传、裁剪、建组、置顶与删除。内置气泡图为空，保留完整常驻思考泡泡、泡泡框与内容编辑器及自定义配图管理。
6. **精简右键菜单与双栏实时同步设置页**：右键菜单精简为 7 项高频操作与「更多设置（打开面板）」；挂件菜单、弹窗与托管设置页均自动跟随 Antigravity 明暗主题。设置页 `dist/xiaojiang-app.html` 采用双栏布局与实时双向同步（通过 `/xiaojiang/state-wait.json` 与后台服务推送即时生效），遵循 `TCB_Style_S1` 规范并控制在 `50 KB` 以内。

## 数据目录

插件运行数据默认保存于 `%USERPROFILE%\.gemini\antigravity\plugin_data\dsh2agy-xiaojiang`（可通过 `AGY_XIAOJIANG_DATA_DIR` 覆盖）。

## 目录结构

```text
plugin.json                   插件清单（v1.1.0）
native-panel.json             原生面板注册清单（id: xiaojiang）
mcp_config.json               MCP stdio 配置
assets/skins/                 14 张 RGBA WebP 皮肤与 roles.json
assets/media/                 00–04 内置双段 MP3 音效（10 个音频）
assets/fonts/                 离线 Google Sans Flex 可变字体
assets/xiaojiang-widget-core.js  完整悬浮挂件核心脚本
lib/                          额度、今日词元、事件消费、宿主路由、悬浮端与 CDP 宿主
dist/mcp-server.mjs           MCP 服务（3 个工具 + ui://xiaojiang/app.html 资源）
dist/native-rpc-bridge.mjs    本机回环共享 JSON-RPC 桥
dist/xiaojiang-app.html       双栏实时同步设置页（TCB_Style_S1）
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
- `xiaojiang_http_bridge`：仅供设置页通过 MCP 桥接 `/xiaojiang/*` 路由（仅允许本机 `/xiaojiang/*` 路径）。

## 许可证

本项目采用 **MIT + NO CLAUDE License (MITNC-1.0)**（SPDX: `LicenseRef-MITNC-1.0`），完整条款见 [LICENSE](LICENSE)。
