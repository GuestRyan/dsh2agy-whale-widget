# 小江挂件规则 (`dsh2agy-whale-widget` V0.5.4.3)

- 本插件（侧栏与插件展示名：`小江挂件`）与 `agy-powertools` **零依赖、完全独立**：额度直连 Antigravity Language Server RPC 与渲染层快照（默认每 30 秒自动刷新），词元统计直接读取 Antigravity 原生 `transcript.jsonl`，`agy-powertools` 不参与运行链路。
- 当用户询问 5小时额度、本周额度、周重置自动续跑状态、今日或近 7 天词元消耗，以及 Antigravity 模型按词元（Token）定价或消费估算时，优先调用 `whale_balance_status` 或 `whale_usage_ledger`。
- 当用户希望打开控制面板、切换全局悬浮显示、开关 `周重置续跑`、开关 `Gemini 模型发夹`、切换 `词元` / `toks` 单位、切换皮肤（`默认`、`yo` 与 `猫骑江`）或修改气泡与音效设置时，调用 `whale_open_widget`。当角色为 `默认` 且 `agy-dsh-pilot` 有活跃 DSH 派发任务时，挂件会自动临时切换为 `猫骑江` 皮肤，任务结束后自动恢复 `默认`。旧版 `whale_classic`（小鲸鱼）皮肤已彻底移除。
- 挂件显示严格遵守以下布局与文案规范：
  - 气泡内容：`5小时 [百分比]` / `本周 [百分比]` / `今日 [x千/百万/十亿词元（默认）| K/M/B toks（可选）]`。
  - 底部状态栏（位于角色下方）：仅显示 5小时、本周、今日词元三个纯数值，无文字标签；百分比文字按阈值动态变色（`>75%` 绿、`50-75%` 蓝、`25-50%` 黄、`5-25%` 红、`0-5%` 红色缓慢闪烁），词元默认白色 `#ffffff`。
  - 内置音效仅保留 `小黄鸭` 与 `音效1`。
- 所有持久化状态均保存在 `~/.gemini/antigravity/plugin_data/dsh2agy-whale-widget`（皮肤选择持久化于 `prefs.json`），严禁读取、打印或回显任何敏感 Token、CSRF 凭据或环境变量密钥，亦严禁手动破坏性修改该目录下的配置文件。
