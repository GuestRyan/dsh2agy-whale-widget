---
name: xiaojiang
description: 管理 Antigravity 桌面悬浮小江挂件（dsh2agy-xiaojiang）：查看 5 小时/本周额度与今日词元、打开轻量设置页、调整点击刷新冷却、皮肤、Gemini 元素发夹、00–06 内置与自定义音效及气泡自定义。
---

# 小江挂件使用指南

- `xiaojiang_balance_status`：查询实时 5 小时/本周额度、今日词元（支持 `词元` / `toks`）与挂件挂载状态。
- `xiaojiang_open_widget`：打开 `TCB_Style_S1` 轻量设置页并获取完整配置快照。
- 挂件数据目录默认位于 `~/.gemini/antigravity/plugin_data/dsh2agy-xiaojiang`。
- 内置音效库包含 `00–06`（`00 默认`、`01 轻戳`、`02 派单`、`03 完成`、`04 预警`、`05 提示`、`06 干饭`），并支持自定义音频上传裁剪与建组。
- 联动皮肤「猫骑江」通过 `dsh2agy-native-panels` 事件总线 `onPilotDispatch` 接收状态。
- 版本遵循 TCB 规则，Agent 仅可自动递增 `patch` 位；变更后运行 `npm run check && npm test`。
