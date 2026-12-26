---
name: xiaojiang
description: 管理 Antigravity 桌面悬浮小江挂件（dsh2agy-xiaojiang v1.1.0）：查看 5 小时/本周双环额度与今日词元、打开双栏实时同步设置页、调整点击刷新冷却、14 张 WebP 皮肤与 8 帧表情联动、带档位信号条的 Gemini 元素发夹、00–04 双段 MP3 音效及气泡自定义。
---

# 小江挂件使用指南

- `xiaojiang_balance_status`：查询实时 5 小时/本周额度、今日词元（支持 `词元` / `toks`）与挂件挂载状态。
- `xiaojiang_open_widget`：打开 `TCB_Style_S1` 双栏实时同步设置页（`< 50 KB`，通过 `/xiaojiang/state-wait.json` 与后台服务推送即时更新）并获取完整配置快照。
- 挂件数据目录默认位于 `~/.gemini/antigravity/plugin_data/dsh2agy-xiaojiang`。
- 内置皮肤共 14 张 RGBA WebP（`默认` 8 帧表情联动含 `think`/`chin`/`sad` 与完成后持续 `grin`，`yo` 5 帧，`猫骑江` 1 帧）；内置音效库为 `00–04` 5 组双段 MP3（`00 默认`、`01 卡林巴`、`02 卵石`、`03 轻扣`、`04 马林巴`），并支持自定义音频上传裁剪与建组。
- 右键菜单精简为 7 项高频操作与「更多设置（打开面板）」；Gemini 元素发夹附带思考档位信号条（Orchestrator 金色标识）。
- 联动皮肤「猫骑江」通过 `dsh2agy-native-panels` 事件总线 `onPilotDispatch` 接收状态。
- 版本遵循 TCB 规则，Agent 仅可自动递增 `patch` 位；变更后运行 `npm run check && npm test`。
