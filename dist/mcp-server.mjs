import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createWhaleHost } from '../lib/whale-host.mjs'
import { startGlobalWhaleOverlay } from '../lib/global-window-host.mjs'
import { createWidgetSnapshotCoordinator } from '../lib/widget-snapshot-coordinator.mjs'
import { startNativeRpcBridge } from './native-rpc-bridge.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const DEFAULT_APP_HTML = path.join(PLUGIN_ROOT, 'dist', 'whale-app.html')
const APP_URI = 'ui://whale/app.html'
const PROTOCOL_DEFAULT = '2025-03-26'
const PLUGIN_VERSION = '0.3.4.3'
const VERSION_LABEL = 'V0.3.4.3'
const OPEN_WIDGET_TTL_MS = 10000

// Never write non-frame text to stdout; route all console logging to stderr.
const rawStdoutWrite = process.stdout.write.bind(process.stdout)
console.log = (...args) => console.error(...args)
console.info = (...args) => console.error(...args)
console.debug = (...args) => console.error(...args)
console.warn = (...args) => console.error(...args)

let hostPromise = null
let overlayController = null
function getHost() {
  if (!hostPromise) {
    hostPromise = createWhaleHost()
      .then((h) => {
        if (process.env.WHALE_NO_OVERLAY !== '1' && !overlayController) {
          overlayController = startGlobalWhaleOverlay({
            host: h,
            version: PLUGIN_VERSION,
            role: 'mcp',
          })
        }
        return h
      })
      .catch((err) => {
        hostPromise = null
        throw err
      })
  }
  return hostPromise
}

function sanitizeValue(host, val) {
  if (typeof val === 'string') return host.redactSecrets(host.maskPath(val))
  if (Array.isArray(val)) return val.map((item) => sanitizeValue(host, item))
  if (val && typeof val === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(val)) {
      if (k === 'accountTag') continue
      out[k] = sanitizeValue(host, v)
    }
    return out
  }
  return val
}

function parseJsonSafe(text, fallback = null) {
  try {
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

function formatUsd(val) {
  const n = Number(val)
  if (!Number.isFinite(n) || n <= 0) return '$0.0000'
  return n >= 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(6)}`
}

function summarizeModelPricing(pricingList = []) {
  return pricingList.map((m) => ({
    id: m.id,
    displayName: m.displayName,
    provider: m.provider,
    input: m.input,
    cacheRead: m.cacheRead,
    ...(m.cacheWrite != null ? { cacheWrite: m.cacheWrite, cacheWriteTtl: m.cacheWriteTtl || '5m' } : {}),
    output: m.output,
    effectiveUntil: m.effectiveUntil || null,
    nextPricing: m.nextPricing || null,
  }))
}

async function buildOpenWidget(args = {}) {
  const host = await getHost()
  const refresh = args?.refresh === true
  const [balRes, cfgRes, rolesRes, arRes] = await Promise.all([
    host.invokeWhaleRoute({
      method: 'GET',
      url: refresh ? '/dsh-whale/balance.json?refresh=1' : '/dsh-whale/balance.json',
    }),
    host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/agy-config.json' }),
    host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/roles.json' }),
    host.invokeWhaleRoute({ method: 'GET', url: refresh ? '/dsh-whale/auto-resume.json?refresh=1' : '/dsh-whale/auto-resume.json' }),
  ])

  const bal = sanitizeValue(host, parseJsonSafe(balRes.bodyText, { ok: false }))
  const cfg = sanitizeValue(host, parseJsonSafe(cfgRes.bodyText, { ok: false }))
  const rolesData = sanitizeValue(host, parseJsonSafe(rolesRes.bodyText, { ok: false, roles: [] }))
  const autoResume = sanitizeValue(host, parseJsonSafe(arRes.bodyText, { ok: false }))
  const tokenUnit = host.getPrefs().tokenUnit
  const tokenUsage = sanitizeValue(host, host.getTodayTokenUsage({ force: refresh, unit: tokenUnit }))

  const days7 = Array.isArray(tokenUsage.recentDays) ? tokenUsage.recentDays : []
  const total7Tokens = days7.reduce((acc, d) => acc + (Number(d.tokens) || 0), 0)
  const total7Formatted = host.formatTokenCount(total7Tokens, tokenUnit)
  const total7EstimatedCostUsd = Number(days7.reduce((acc, d) => acc + (Number(d.estimatedCostUsd) || 0), 0).toFixed(6))
  const agQuota = bal?.antigravityQuota || null
  const selectedRole = rolesData?.selectedRole || host.getSelectedRole()
  const roleItem = Array.isArray(rolesData?.roles) ? rolesData.roles.find((r) => r && r.id === selectedRole) : null
  const selectedRoleName = roleItem?.name || (selectedRole === 'default' ? '默认' : selectedRole)
  const pilotDispatch = bal?.pilotDispatch && typeof bal.pilotDispatch === 'object' ? bal.pilotDispatch : null
  const temporaryRoleId = pilotDispatch?.ok !== false && pilotDispatch?.active === true && pilotDispatch?.linkedSkinAutoSwitch !== false && selectedRole === 'default' && pilotDispatch?.overrideRoleId === 'cat_ride_jiang' ? 'cat_ride_jiang' : null
  const temporaryRoleItem = temporaryRoleId && Array.isArray(rolesData?.roles) ? rolesData.roles.find((r) => r && r.id === temporaryRoleId) : null
  const temporaryRoleName = temporaryRoleId ? (temporaryRoleItem?.name || temporaryRoleId) : ''
  const effectiveRoleId = temporaryRoleId || selectedRole
  const effectiveRoleName = temporaryRoleId ? `${temporaryRoleName}（临时）` : selectedRoleName
  const modelPricing = summarizeModelPricing(host.ANTIGRAVITY_MODEL_PRICING)
  const models = host.buildApiModelsPayload({ byModel: tokenUsage.byModel, tokenUnit, date: tokenUsage.date }).models

  const structuredContent = {
    ok: true,
    version: PLUGIN_VERSION,
    versionLabel: VERSION_LABEL,
    mode: 'antigravity',
    tokenUnit,
    antigravityQuota: agQuota,
    globalOverlay: cfg?.overlay || null,
    overlaySettings: cfg?.settings || null,
    autoResume,
    selectedRole,
    selectedRoleName,
    effectiveRoleId,
    effectiveRoleName,
    temporaryRoleActive: Boolean(temporaryRoleId),
    temporaryRoleId,
    pilotDispatch,
    roles: Array.isArray(rolesData?.roles) ? rolesData.roles : [],
    models,
    todayTokens: tokenUsage.todayTokens,
    todayTokensFormatted: tokenUsage.todayFormatted,
    todayTokensZh: tokenUsage.todayFormattedZh,
    todayTokensEn: tokenUsage.todayFormattedEn,
    today: {
      date: tokenUsage.date,
      tokens: tokenUsage.todayTokens,
      formatted: tokenUsage.todayFormatted,
      formattedZh: tokenUsage.todayFormattedZh,
      formattedEn: tokenUsage.todayFormattedEn,
      inputTokens: tokenUsage.inputTokens,
      cacheReadTokens: tokenUsage.cacheReadTokens,
      cacheWriteTokens: tokenUsage.cacheWriteTokens,
      outputTokens: tokenUsage.outputTokens,
      turns: tokenUsage.turns,
      estimatedCostUsd: tokenUsage.todayEstimatedCostUsd,
    },
    todayEstimatedCostUsd: tokenUsage.todayEstimatedCostUsd,
    byModel: tokenUsage.byModel,
    modelPricing,
    total7Tokens,
    total7Formatted,
    total7EstimatedCostUsd,
    days7,
  }

  const g5h = agQuota?.gemini?.h5
  const gwk = agQuota?.gemini?.weekly
  const quotaLine = agQuota?.ok
    ? `5小时 ${g5h?.remainingPct != null ? `${g5h.remainingPct.toFixed(1)}%` : '--'} (${g5h?.countdown || '未知'}) | 本周 ${gwk?.remainingPct != null ? `${gwk.remainingPct.toFixed(1)}%` : '--'} (${gwk?.countdown || '未知'})`
    : `未获取（${agQuota?.error || '等待 Antigravity 额度就绪'}）`
  const ov = cfg?.overlay
  const overlayLine = cfg?.settings?.globalOverlay === false
    ? '已在设置中暂停'
    : (ov?.connectedCount ? `已在 ${ov.connectedCount} 个 Antigravity 窗口全局悬浮` : '全局悬浮待命中（sidecar/CDP）')

  const arLine = autoResume?.enabled === false
    ? '已关闭'
    : `已开启（待续跑 ${Number(autoResume?.pendingCount) || 0} 个，就绪 ${Number(autoResume?.eligibleCount) || 0} 个）`

  const summaryText = [
    `已打开小江挂件额度与词元统计控制面板 (${VERSION_LABEL})。`,
    `- Gemini 5小时 / 本周额度：${quotaLine}`,
    `- 全局窗口挂件：${overlayLine}`,
    `- 周重置自动续跑：${arLine}`,
    `- 临时切换联动皮肤：${cfg?.settings?.linkedSkinAutoSwitch === false ? '已关闭' : '已开启'}`,
    `- 当前皮肤：${effectiveRoleName} (${effectiveRoleId})${temporaryRoleId ? `；DSH 派单进行中，任务全部结束后恢复「${selectedRoleName}」` : ''}`,
    `- 词元单位：${tokenUnit === 'en' ? 'toks (英文缩写)' : '词元 (默认中文)'}`,
    `- 今日已用 (${tokenUsage.date})：${tokenUsage.todayFormatted}（${tokenUsage.todayTokens} 词元，${tokenUsage.turns} 轮，按官方 API 定价估算参考 ${formatUsd(tokenUsage.todayEstimatedCostUsd)}）`,
    `- 近 7 天合计：${total7Formatted}（${total7Tokens} 词元，估算参考 ${formatUsd(total7EstimatedCostUsd)}）`,
    `- 已载入 ${modelPricing.length} 款 Antigravity 模型官方按词元定价。`,
  ].join('\n')

  return {
    content: [{ type: 'text', text: summaryText }],
    structuredContent,
  }
}

async function handleBalanceStatus(args = {}) {
  const host = await getHost()
  const refresh = args?.refresh === true

  const [balRes, sizeRes, cfgRes, rolesRes, arRes] = await Promise.all([
    host.invokeWhaleRoute({
      method: 'GET',
      url: refresh ? '/dsh-whale/balance.json?refresh=1' : '/dsh-whale/balance.json',
    }),
    host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/size.json' }),
    host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/agy-config.json' }),
    host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/roles.json' }),
    host.invokeWhaleRoute({ method: 'GET', url: refresh ? '/dsh-whale/auto-resume.json?refresh=1' : '/dsh-whale/auto-resume.json' }),
  ])

  const bal = sanitizeValue(host, parseJsonSafe(balRes.bodyText, { ok: false }))
  const size = sanitizeValue(host, parseJsonSafe(sizeRes.bodyText, {}))
  const cfg = sanitizeValue(host, parseJsonSafe(cfgRes.bodyText, { ok: false }))
  const rolesData = sanitizeValue(host, parseJsonSafe(rolesRes.bodyText, { ok: false, roles: [] }))
  const autoResume = sanitizeValue(host, parseJsonSafe(arRes.bodyText, { ok: false }))
  const tokenUnit = host.getPrefs().tokenUnit
  const tokenUsage = sanitizeValue(host, host.getTodayTokenUsage({ force: refresh, unit: tokenUnit }))

  const days7 = Array.isArray(tokenUsage.recentDays) ? tokenUsage.recentDays : []
  const total7Tokens = days7.reduce((acc, d) => acc + (Number(d.tokens) || 0), 0)
  const total7Formatted = host.formatTokenCount(total7Tokens, tokenUnit)
  const total7EstimatedCostUsd = Number(days7.reduce((acc, d) => acc + (Number(d.estimatedCostUsd) || 0), 0).toFixed(6))
  const agQuota = bal?.antigravityQuota || null
  const selectedRole = rolesData?.selectedRole || host.getSelectedRole()
  const roleItem = Array.isArray(rolesData?.roles) ? rolesData.roles.find((r) => r && r.id === selectedRole) : null
  const selectedRoleName = roleItem?.name || (selectedRole === 'default' ? '默认' : selectedRole)
  const pilotDispatch = bal?.pilotDispatch && typeof bal.pilotDispatch === 'object' ? bal.pilotDispatch : null
  const temporaryRoleId = pilotDispatch?.ok !== false && pilotDispatch?.active === true && pilotDispatch?.linkedSkinAutoSwitch !== false && selectedRole === 'default' && pilotDispatch?.overrideRoleId === 'cat_ride_jiang' ? 'cat_ride_jiang' : null
  const temporaryRoleItem = temporaryRoleId && Array.isArray(rolesData?.roles) ? rolesData.roles.find((r) => r && r.id === temporaryRoleId) : null
  const temporaryRoleName = temporaryRoleId ? (temporaryRoleItem?.name || temporaryRoleId) : ''
  const effectiveRoleId = temporaryRoleId || selectedRole
  const effectiveRoleName = temporaryRoleId ? `${temporaryRoleName}（临时）` : selectedRoleName
  const modelPricing = summarizeModelPricing(host.ANTIGRAVITY_MODEL_PRICING)

  const structuredContent = {
    ok: true,
    version: PLUGIN_VERSION,
    versionLabel: VERSION_LABEL,
    checkedAt: new Date().toISOString(),
    date: tokenUsage.date,
    tokenUnit,
    antigravityQuota: agQuota,
    globalOverlay: cfg?.overlay || null,
    overlaySettings: cfg?.settings || null,
    autoResume,
    selectedRole,
    selectedRoleName,
    effectiveRoleId,
    effectiveRoleName,
    temporaryRoleActive: Boolean(temporaryRoleId),
    temporaryRoleId,
    pilotDispatch,
    todayEstimatedCostUsd: tokenUsage.todayEstimatedCostUsd,
    byModel: tokenUsage.byModel,
    modelPricing,
    tokenUsage: {
      date: tokenUsage.date,
      tokenUnit,
      todayTokens: tokenUsage.todayTokens,
      todayFormatted: tokenUsage.todayFormatted,
      todayFormattedZh: tokenUsage.todayFormattedZh,
      todayFormattedEn: tokenUsage.todayFormattedEn,
      inputTokens: tokenUsage.inputTokens,
      cacheReadTokens: tokenUsage.cacheReadTokens,
      cacheWriteTokens: tokenUsage.cacheWriteTokens,
      outputTokens: tokenUsage.outputTokens,
      turns: tokenUsage.turns,
      todayEstimatedCostUsd: tokenUsage.todayEstimatedCostUsd,
      byModel: tokenUsage.byModel,
      total7Tokens,
      total7Formatted,
      total7EstimatedCostUsd,
      days7,
    },
    widgetConfig: {
      version: PLUGIN_VERSION,
      versionLabel: VERSION_LABEL,
      scale: size?.scale ?? null,
      soundSet: size?.soundSet ?? null,
    },
  }

  const g5h = agQuota?.gemini?.h5
  const gwk = agQuota?.gemini?.weekly
  const ov = cfg?.overlay
  const modelBreakdownLines = Object.values(tokenUsage.byModel || {}).map(
    (m) => `  - ${m.displayName}: ${m.formatted}（${m.turns} 轮，估算 ${formatUsd(m.estimatedCostUsd)}）`
  )
  const lines = [
    `## Antigravity 小江挂件状态 (${VERSION_LABEL} | ${tokenUsage.date})`,
    agQuota?.ok
      ? `- Gemini 5小时额度：剩余 ${g5h?.remainingPct ?? '--'}%（${g5h?.countdown ? `${g5h.countdown}后重置` : '已满额'}）`
      : `- Gemini 5小时 / 本周额度：未获取 (${agQuota?.error || '等待接口就绪'})`,
    ...(agQuota?.ok ? [
      `- Gemini 本周额度：剩余 ${gwk?.remainingPct ?? '--'}%（${gwk?.countdown ? `${gwk.countdown}后重置` : '已满额'}）`,
    ] : []),
    `- 全局悬浮挂件：${cfg?.settings?.globalOverlay === false ? '已关闭' : (ov?.connectedCount ? `已在 ${ov.connectedCount} 个 Antigravity 窗口显示` : `待命中 (${ov?.error || '等待 CDP 窗口'})`)}`,
    `- 周重置自动续跑：${autoResume?.enabled === false ? '已关闭' : `已开启（待续跑 ${Number(autoResume?.pendingCount) || 0} 个，就绪 ${Number(autoResume?.eligibleCount) || 0} 个）`}`,
    `- 当前皮肤：${effectiveRoleName} (${effectiveRoleId})${temporaryRoleId ? `；DSH 派单进行中，任务全部结束后恢复「${selectedRoleName}」` : ''}`,
    `- 词元单位：${tokenUnit === 'en' ? 'toks' : '词元'}`,
    `- 今日已用：${tokenUsage.todayFormatted}（${tokenUsage.todayTokens} 词元；输入 ${tokenUsage.inputTokens} / 缓存命中 ${tokenUsage.cacheReadTokens} / 输出 ${tokenUsage.outputTokens}，共 ${tokenUsage.turns} 轮，估算参考 ${formatUsd(tokenUsage.todayEstimatedCostUsd)}）`,
    ...modelBreakdownLines,
    `- 近 7 天汇总：${total7Formatted}（${total7Tokens} 词元，估算参考 ${formatUsd(total7EstimatedCostUsd)}）`,
  ]

  return {
    content: [{ type: 'text', text: lines.join('\n') }],
    structuredContent,
  }
}

async function handleUsageLedger(args = {}) {
  const host = await getHost()
  const filterDate = args?.date ? String(args.date).trim() : ''
  if (filterDate && !/^\d{4}-\d{2}-\d{2}$/.test(filterDate)) {
    throw new Error('date 参数必须为 YYYY-MM-DD 格式')
  }
  const daysCount = Math.max(1, Math.min(7, Math.floor(Number(args?.days ?? 7) || 7)))
  const tokenUnit = host.getPrefs().tokenUnit
  const tokenUsage = sanitizeValue(host, host.getTodayTokenUsage({ force: true, unit: tokenUnit }))
  const allDays = Array.isArray(tokenUsage.recentDays) ? tokenUsage.recentDays : []

  const selectedDays = filterDate
    ? [allDays.find((d) => d.date === filterDate) || {
        date: filterDate,
        tokens: 0,
        formatted: host.formatTokenCount(0, tokenUnit),
        formattedZh: host.formatTokenCount(0, 'zh'),
        formattedEn: host.formatTokenCount(0, 'en'),
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        turns: 0,
        estimatedCostUsd: 0,
      }]
    : allDays.slice(0, daysCount)

  const totalTokens = selectedDays.reduce((acc, d) => acc + (Number(d.tokens) || 0), 0)
  const totalFormatted = host.formatTokenCount(totalTokens, tokenUnit)
  const totalEstimatedCostUsd = Number(selectedDays.reduce((acc, d) => acc + (Number(d.estimatedCostUsd) || 0), 0).toFixed(6))
  const modelPricing = summarizeModelPricing(host.ANTIGRAVITY_MODEL_PRICING)

  const structuredContent = {
    ok: true,
    version: PLUGIN_VERSION,
    versionLabel: VERSION_LABEL,
    tokenUnit,
    today: tokenUsage.date,
    filterDate: filterDate || null,
    daysRequested: daysCount,
    totalTokens,
    totalFormatted,
    totalEstimatedCostUsd,
    todayEstimatedCostUsd: tokenUsage.todayEstimatedCostUsd,
    byModel: tokenUsage.byModel,
    byModel7Days: tokenUsage.byModel7Days,
    modelPricing,
    days: selectedDays,
  }

  const summaryLines = [
    filterDate
      ? `## Antigravity 词元消耗明细 (${filterDate})`
      : `## Antigravity 近 ${selectedDays.length} 天词元汇总 (截至 ${tokenUsage.date})`,
    `合计：${totalFormatted}（${totalTokens} 词元，按官方定价估算参考 ${formatUsd(totalEstimatedCostUsd)}）。`,
    ...selectedDays.map((r) => `- ${r.date}: ${r.formatted}（${r.tokens} 词元，${r.turns} 轮；输入 ${r.inputTokens} / 缓存 ${r.cacheReadTokens} / 输出 ${r.outputTokens}；估算 ${formatUsd(r.estimatedCostUsd)}）`),
  ]

  return {
    content: [{ type: 'text', text: summaryLines.join('\n') }],
    structuredContent,
  }
}

const MUTATING_BRIDGE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

async function invokeHttpBridge(args = {}) {
  const host = await getHost()
  const method = String(args?.method || 'GET').toUpperCase()
  const url = String(args?.url || '')
  const body = args?.body == null ? '' : String(args.body)
  const res = await host.invokeWhaleRoute({ method, url, body })
  if (!res.isBinary && res.bodyText) {
    res.bodyText = host.redactSecrets(res.bodyText)
  }
  return {
    content: [{ type: 'text', text: JSON.stringify(res) }],
    structuredContent: res,
  }
}

async function handleHttpBridge(args = {}) {
  const method = String(args?.method || 'GET').toUpperCase()
  const url = String(args?.url || '')
  if (!url.startsWith('/dsh-whale/') && !url.startsWith('/agy-whale/')) {
    throw new Error('Bridge URL must start with /dsh-whale/ or /agy-whale/')
  }
  if (!MUTATING_BRIDGE_METHODS.has(method)) return invokeHttpBridge(args)
  return runWidgetMutation(() => invokeHttpBridge(args))
}

const TOOLS = [
  {
    name: 'whale_open_widget',
    title: '小江挂件',
    description: '打开 Antigravity 小江挂件（Gemini 5h/周额度每 30 秒实时监控、今日与近 7 天 Token 统计、皮肤/音效/泡泡配置）。所有参数均可选。',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: {
          type: 'boolean',
          description: '是否强制刷新远端额度与 Token 统计（默认 false）',
        },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '小江挂件' },
          ...(process.env.AGY_RESTORE_GLOBAL_MCP_UI === '1' ? [{ type: 'global', title: '小江挂件' }] : []),
        ],
      },
    },
  },
  {
    name: 'whale_balance_status',
    title: 'Gemini 5h/周额度与小江挂件状态',
    description: '获取脱敏后的 Antigravity Gemini 5h/周额度、全局悬浮挂件状态、当前皮肤以及今日与近 7 天 Antigravity Token 消耗摘要（绝不返回任何密钥）。',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: {
          type: 'boolean',
          description: '是否强制刷新额度与 Token 统计（默认 false）',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'whale_usage_ledger',
    title: '小江挂件 Token 账本查询',
    description: '只读查询最近 7 天 Antigravity 本地会话日志的每日 Token 消耗汇总。',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: '按本地日期过滤（YYYY-MM-DD，可选）',
        },
        days: {
          type: 'integer',
          minimum: 1,
          maximum: 7,
          description: '返回最近 N 天每日汇总（默认 7，最大 7）',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'whale_http_bridge',
    title: 'Whale HTTP Bridge',
    description: 'App-only bridge forwarding /dsh-whale/* and /agy-whale/* requests to the standalone Whale host.',
    inputSchema: {
      type: 'object',
      properties: {
        method: {
          type: 'string',
          enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        },
        url: {
          type: 'string',
        },
        body: {
          type: 'string',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
]

const appHtmlCache = { htmlPath: '', mtimeMs: -1, size: -1, html: '', jsonText: '', jsonBuffer: null, jsonBytes: 0 }
function readAppHtml() {
  const htmlPath = process.env.WHALE_APP_HTML || DEFAULT_APP_HTML
  const stat = fs.statSync(htmlPath)
  if (appHtmlCache.htmlPath === htmlPath && appHtmlCache.mtimeMs === stat.mtimeMs && appHtmlCache.size === stat.size) {
    return appHtmlCache.html
  }
  const html = fs.readFileSync(htmlPath, 'utf8')
  // 大页面只转义一次；每次 resources/read 直接复用已编码的 JSON 字符串，文件变化时同步重建。
  const jsonText = JSON.stringify(html)
  appHtmlCache.htmlPath = htmlPath
  appHtmlCache.mtimeMs = stat.mtimeMs
  appHtmlCache.size = stat.size
  appHtmlCache.html = html
  appHtmlCache.jsonText = jsonText
  appHtmlCache.jsonBuffer = Buffer.from(jsonText, 'utf8')
  appHtmlCache.jsonBytes = appHtmlCache.jsonBuffer.length
  return html
}

function sendWidgetResource(id) {
  if (id === undefined || id === null) return
  readAppHtml()
  const prefix = Buffer.from('{"jsonrpc":"2.0","id":' + JSON.stringify(id) + ',"result":{"contents":[{"uri":"ui://whale/app.html","mimeType":"text/html;profile=mcp-app","text":', 'utf8')
  const suffix = Buffer.from(',"_meta":{"ui":{"prefersBorder":false}}}]}}' + (activeFraming === 'content-length' ? '' : '\n'), 'utf8')
  if (activeFraming === 'content-length') {
    const header = Buffer.from('Content-Length: ' + (prefix.length + appHtmlCache.jsonBytes + suffix.length) + '\r\n\r\n', 'ascii')
    rawStdoutWrite(Buffer.concat([header, prefix, appHtmlCache.jsonBuffer, suffix], header.length + prefix.length + appHtmlCache.jsonBytes + suffix.length))
  } else {
    // 直接发送已编码字节，避免每次读取都重复转义、拼接和 UTF-8 转换。
    rawStdoutWrite(Buffer.concat([prefix, appHtmlCache.jsonBuffer, suffix], prefix.length + appHtmlCache.jsonBytes + suffix.length))
  }
}

let activeFraming = 'ndjson'

function sendMessage(msg) {
  const json = JSON.stringify(msg)
  if (activeFraming === 'content-length') {
    const byteLen = Buffer.byteLength(json, 'utf8')
    rawStdoutWrite(`Content-Length: ${byteLen}\r\n\r\n${json}`, 'utf8')
  } else {
    rawStdoutWrite(`${json}\n`, 'utf8')
  }
}

function sendResult(id, result) {
  if (id === undefined || id === null) return
  sendMessage({ jsonrpc: '2.0', id, result })
}

function sendError(id, code, message) {
  if (id === undefined || id === null) return
  sendMessage({
    jsonrpc: '2.0',
    id,
    error: { code, message: String(message || 'Internal error') },
  })
}

// 小江挂件首屏快照：10 秒内复用同一结果；过期先返回旧值并只启动一个后台刷新。
// 任何写操作先让旧快照和旧刷新失效，等待在途写完成后再构建，防止旧响应覆盖新配置。
const widgetCoordinator = createWidgetSnapshotCoordinator({
  build: (args) => buildOpenWidget(args),
  ttlMs: OPEN_WIDGET_TTL_MS,
  onBackgroundError: (err) => {
    console.error('[whale-mcp] background widget refresh error:', err?.message || err)
  },
})

function handleOpenWidget(args = {}) {
  return widgetCoordinator.handle(args)
}

function runWidgetMutation(task) {
  return widgetCoordinator.runMutation(task)
}
async function handleRequest(req, onResponse) {
  const { id, method, params } = req || {}
  const httpReply = typeof onResponse === 'function' ? onResponse : null
  const replyResult = (rid, result) => {
    if (httpReply) {
      if (rid !== undefined && rid !== null) httpReply({ jsonrpc: '2.0', id: rid, result })
      return
    }
    sendResult(rid, result)
  }
  const replyError = (rid, code, message) => {
    if (httpReply) {
      if (rid !== undefined && rid !== null) httpReply({ jsonrpc: '2.0', id: rid, error: { code, message: String(message || 'Internal error') } })
      return
    }
    sendError(rid, code, message)
  }
  try {
    switch (method) {
      case 'initialize': {
        const clientProto = typeof params?.protocolVersion === 'string' && params.protocolVersion
          ? params.protocolVersion
          : PROTOCOL_DEFAULT
        replyResult(id, {
          protocolVersion: clientProto,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: 'dsh2agy-whale-widget',
            version: PLUGIN_VERSION,
          },
        })
        return
      }
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return
      case 'ping':
        replyResult(id, {})
        return
      case 'resources/list':
        replyResult(id, {
          resources: [
            {
              uri: APP_URI,
              name: '小江挂件',
              description: 'Antigravity Gemini 5h/周额度监控（每 30 秒自动刷新）、今日 Token 统计、皮肤与音效交互面板',
              mimeType: 'text/html;profile=mcp-app',
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        })
        return
      case 'resources/read': {
        const uri = params?.uri
        if (uri !== APP_URI) {
          replyError(id, -32602, `Unknown resource URI: ${String(uri || '')}`)
          return
        }
        readAppHtml()
        if (httpReply) {
          replyResult(id, {
            contents: [{ uri: APP_URI, mimeType: 'text/html;profile=mcp-app', text: appHtmlCache.html, _meta: { ui: { prefersBorder: false } } }],
          })
        } else {
          // Keep the original stdio zero-copy byte fast path untouched.
          sendWidgetResource(id)
        }
        return
      }
      case 'tools/list':
        replyResult(id, { tools: TOOLS })
        return
      case 'tools/call': {
        const name = params?.name
        const args = params?.arguments || {}
        let out
        if (name === 'whale_open_widget') out = await handleOpenWidget(args)
        else if (name === 'whale_balance_status') out = await handleBalanceStatus(args)
        else if (name === 'whale_usage_ledger') out = await handleUsageLedger(args)
        else if (name === 'whale_http_bridge') out = await handleHttpBridge(args)
        else {
          replyError(id, -32602, `Unknown tool: ${String(name || '')}`)
          return
        }
        replyResult(id, out)
        return
      }
      default:
        if (id !== undefined && id !== null) {
          replyError(id, -32601, `Method not found: ${String(method || '')}`)
        }
    }
  } catch (err) {
    const safeMsg = hostPromise
      ? (await hostPromise.catch(() => null))?.redactSecrets?.(String(err?.message || err)) || String(err?.message || err)
      : String(err?.message || err)
    if (method === 'tools/call' && id !== undefined && id !== null) {
      replyResult(id, {
        isError: true,
        content: [{ type: 'text', text: safeMsg }],
      })
      return
    }
    replyError(id, -32603, safeMsg)
  }
}

let rxBuffer = Buffer.alloc(0)
let processing = Promise.resolve()

function enqueueRequest(msg) {
  // 直接启动每个请求；写操作的先后顺序由 runWidgetMutation 的队列保证。
  // processing 仅跟踪所有在途 Promise，使关闭时等待已接收请求完成，不阻塞并发读取。
  const job = handleRequest(msg).catch((err) => {
    console.error('[whale-mcp] unhandled request error:', err?.message || err)
  })
  processing = processing.then(() => job)
}

function drainBuffer() {
  while (rxBuffer.length > 0) {
    let start = 0
    while (start < rxBuffer.length && (rxBuffer[start] === 13 || rxBuffer[start] === 10 || rxBuffer[start] === 32 || rxBuffer[start] === 9)) {
      start++
    }
    if (start > 0) {
      rxBuffer = rxBuffer.subarray(start)
    }
    if (rxBuffer.length === 0) break

    const firstByte = rxBuffer[0]
    if (firstByte === 123 || firstByte === 91) {
      const nlIdx = rxBuffer.indexOf(10)
      if (nlIdx < 0) break
      const lineBuf = rxBuffer.subarray(0, nlIdx)
      rxBuffer = rxBuffer.subarray(nlIdx + 1)
      const line = lineBuf.toString('utf8').trim()
      if (!line) continue
      activeFraming = 'ndjson'
      try {
        const msg = JSON.parse(line)
        enqueueRequest(msg)
      } catch {
        sendError(null, -32700, 'Parse error')
      }
      continue
    }

    let sepIdx = rxBuffer.indexOf('\r\n\r\n')
    let sepLen = 4
    if (sepIdx < 0) {
      sepIdx = rxBuffer.indexOf('\n\n')
      sepLen = 2
    }
    if (sepIdx < 0) break

    const headerStr = rxBuffer.subarray(0, sepIdx).toString('ascii')
    const match = /content-length\s*:\s*(\d+)/i.exec(headerStr)
    if (!match) {
      rxBuffer = rxBuffer.subarray(sepIdx + sepLen)
      sendError(null, -32600, 'Missing Content-Length header')
      continue
    }
    const contentLength = Number(match[1])
    const bodyStart = sepIdx + sepLen
    if (rxBuffer.length < bodyStart + contentLength) break

    const bodyBuf = rxBuffer.subarray(bodyStart, bodyStart + contentLength)
    rxBuffer = rxBuffer.subarray(bodyStart + contentLength)
    activeFraming = 'content-length'
    try {
      const msg = JSON.parse(bodyBuf.toString('utf8'))
      enqueueRequest(msg)
    } catch {
      sendError(null, -32700, 'Parse error')
    }
  }
}

process.stdin.on('data', (chunk) => {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')
  rxBuffer = Buffer.concat([rxBuffer, buf])
  drainBuffer()
})

setImmediate(() => {
  // 提前载入协议 UI 并预热首份挂件快照；工具请求稍后到达时直接复用同一个在途刷新。
  try {
    readAppHtml()
  } catch (err) {
    console.error('[whale-mcp] app html preload error:', err?.message || err)
  }
  void handleOpenWidget({}).catch((err) => {
    console.error('[whale-mcp] widget prewarm error:', err?.message || err)
  })
})

process.stdin.on('end', () => {
  processing.finally(async () => {
    if (overlayController) {
      await overlayController.dispose({ keepInPage: true }).catch(() => {})
    }
    if (hostPromise) {
      const h = await hostPromise.catch(() => null)
      h?.dispose?.()
    }
    process.exit(0)
  })
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    if (overlayController) {
      await overlayController.dispose({ keepInPage: true }).catch(() => {})
    }
    if (hostPromise) {
      const h = await hostPromise.catch(() => null)
      h?.dispose?.()
    }
    process.exit(0)
  })
}

// HTTP /rpc shares this exact process: same handleRequest, host, coordinator, readAppHtml/buildOpenWidget.
// stdio keeps sendWidgetResource's zero-copy byte path; only the resident standard mode starts the bridge.
function dispatchHttpRpc(req) {
  return new Promise((resolve) => {
    let settled = false
    const respond = (message) => {
      if (settled) return
      settled = true
      resolve(message)
    }
    Promise.resolve(handleRequest(req, respond)).then(() => {
      if (!settled) respond({ jsonrpc: '2.0', id: req?.id ?? null, error: { code: -32603, message: 'No response generated' } })
    }).catch((err) => {
      if (!settled) respond({ jsonrpc: '2.0', id: req?.id ?? null, error: { code: Number.isInteger(err?.code) ? err.code : -32603, message: String(err?.message ?? err) } })
    })
  })
}
startNativeRpcBridge({ plugin: 'dsh2agy-whale-widget', dispatch: dispatchHttpRpc })

