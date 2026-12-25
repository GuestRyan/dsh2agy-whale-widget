# 小江挂件规则 (`dsh2agy-xiaojiang` `1.0.0`)

- 本插件可脱离 `dsh2agy-native-panels` 独立运行：额度直连 Antigravity Language Server RPC 与渲染层快照（点击强刷默认 `15s` 冷却，`0–300s` 可配置），词元统计读取原生 `transcript.jsonl` 当日记录，不包含 7 天账本、定价估算或自动续跑。
- 查询 5 小时额度、本周额度或今日词元时调用 `xiaojiang_balance_status`；打开设置页或修改挂件开关时调用 `xiaojiang_open_widget`。
- 联动皮肤「猫骑江」仅通过 `dsh2agy-native-panels` 的 `/api/events/onPilotDispatch` 事件总线触发（无原生面板时默认保持持久皮肤）。
- 内置音效库统一编号 `00–06`（`00 默认`、`01 轻戳`、`02 派单`、`03 完成`、`04 预警`、`05 提示`、`06 干饭`），支持用户自定义上传裁剪音效与自定义气泡文案/图片；内置皮肤使用 11 张 RGBA WebP。
- 严格遵循 TCB 版本规则：Agent 只能自行递增最后一位 `patch`，`minor` 与 `major` 变更必须经用户批准。
- 严禁读取、打印或回显任何 CSRF 凭据、会话令牌或环境变量密钥。
