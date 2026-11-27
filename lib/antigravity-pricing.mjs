const GOOGLE_PRICING_SOURCE = 'https://aistudio.google.com/docs/pricing'
const PARTNER_PRICING_SOURCE = 'https://cloud.google.com/model-garden/partner-models/pricing'
const VERIFIED_AT = '2026-11-27'

/**
 * Official Antigravity model pricing (USD per 1M tokens).
 * Output rates include thinking tokens.
 */
export const ANTIGRAVITY_MODEL_PRICING = [
  {
    id: 'gemini-4-carbon',
    model: 'gemini-4-carbon',
    displayName: 'Gemini 4 Carbon',
    provider: 'google',
    input: 2.0,
    cacheRead: 0.1,
    output: 10.0,
    outputIncludesThinking: true,
    effectiveUntil: '2026-12-01',
    nextPricing: {
      input: 4.0,
      cacheRead: 0.2,
      output: 20.0,
    },
    source: GOOGLE_PRICING_SOURCE,
    verifiedAt: VERIFIED_AT,
  },
  {
    id: 'gemini-4-argon',
    model: 'gemini-4-argon',
    displayName: 'Gemini 4 Argon',
    provider: 'google',
    input: 2.0,
    cacheRead: 0.1,
    output: 10.0,
    outputIncludesThinking: true,
    effectiveUntil: '2026-12-01',
    nextPricing: {
      input: 4.0,
      cacheRead: 0.2,
      output: 20.0,
    },
    source: GOOGLE_PRICING_SOURCE,
    verifiedAt: VERIFIED_AT,
  },
  {
    id: 'gemini-4-neon',
    model: 'gemini-4-neon',
    displayName: 'Gemini 4 Neon',
    provider: 'google',
    input: 3.0,
    cacheRead: 0.15,
    output: 15.0,
    outputIncludesThinking: true,
    source: GOOGLE_PRICING_SOURCE,
    verifiedAt: VERIFIED_AT,
  },
  {
    id: 'gemini-4-hydrogen',
    model: 'gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen',
    provider: 'google',
    input: 1.5,
    cacheRead: 0.075,
    output: 7.5,
    outputIncludesThinking: true,
    source: GOOGLE_PRICING_SOURCE,
    verifiedAt: VERIFIED_AT,
  },
  {
    id: 'claude-opus-5-5',
    model: 'claude-opus-5-5',
    displayName: 'Claude Opus 5.5',
    provider: 'partner',
    input: 4.0,
    cacheRead: 0.2,
    cacheWrite: 5.0,
    cacheWriteTtl: '5m',
    output: 20.0,
    outputIncludesThinking: true,
    source: PARTNER_PRICING_SOURCE,
    verifiedAt: VERIFIED_AT,
  },
  {
    id: 'claude-sonnet-5-5',
    model: 'claude-sonnet-5-5',
    displayName: 'Claude Sonnet 5.5',
    provider: 'partner',
    input: 2.0,
    cacheRead: 0.1,
    cacheWrite: 2.5,
    cacheWriteTtl: '5m',
    output: 10.0,
    outputIncludesThinking: true,
    source: PARTNER_PRICING_SOURCE,
    verifiedAt: VERIFIED_AT,
  },
]

function normalizeModelKey(rawModel) {
  return String(rawModel || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .trim()
    .replace(/[_\s]+/g, '-')
    .replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/g, '$1-$2')
}

function isoDateForTimestamp(timestampMs) {
  const dt = timestampMs ? new Date(timestampMs) : new Date()
  if (Number.isNaN(dt.getTime())) return new Date().toISOString().slice(0, 10)
  return dt.toISOString().slice(0, 10)
}

/**
 * Match a raw transcript/API model identifier to an official Antigravity pricing entry.
 */
export function matchAntigravityModel(rawModel) {
  const key = normalizeModelKey(rawModel)
  if (!key) return null

  for (const entry of ANTIGRAVITY_MODEL_PRICING) {
    if (key === entry.id || key.startsWith(`${entry.id}-`)) {
      return entry
    }
  }

  if (key.includes('carbon')) return ANTIGRAVITY_MODEL_PRICING.find((m) => m.id === 'gemini-4-carbon') || null
  if (key.includes('argon')) return ANTIGRAVITY_MODEL_PRICING.find((m) => m.id === 'gemini-4-argon') || null
  if (key.includes('neon')) return ANTIGRAVITY_MODEL_PRICING.find((m) => m.id === 'gemini-4-neon') || null
  if (key.includes('hydrogen')) return ANTIGRAVITY_MODEL_PRICING.find((m) => m.id === 'gemini-4-hydrogen') || null

  const claudeMatch = key.match(/claude-(opus|sonnet)-(\d+)-(\d+)/)
  if (claudeMatch) {
    const candidate = `claude-${claudeMatch[1]}-${claudeMatch[2]}-${claudeMatch[3]}`
    return ANTIGRAVITY_MODEL_PRICING.find((m) => m.id === candidate) || null
  }

  return null
}

/**
 * Resolve effective USD per 1M token rates for a pricing entry on a given YYYY-MM-DD date.
 */
export function getActivePricing(modelEntry, dateStr = isoDateForTimestamp()) {
  if (!modelEntry) return null
  const useNext = Boolean(modelEntry.effectiveUntil && dateStr >= modelEntry.effectiveUntil && modelEntry.nextPricing)
  const rates = useNext ? { ...modelEntry, ...modelEntry.nextPricing } : modelEntry
  return {
    input: Number(rates.input) || 0,
    cacheRead: Number(rates.cacheRead) || 0,
    ...(rates.cacheWrite != null ? { cacheWrite: Number(rates.cacheWrite) || 0, cacheWriteTtl: rates.cacheWriteTtl || '5m' } : {}),
    output: Number(rates.output) || 0,
    usingNextPricing: useNext,
  }
}

/**
 * Estimate usage cost in USD for a turn or aggregate bucket.
 * Returns null if the model is unrecognized.
 */
export function estimateUsageCostUsd({
  model,
  inputTokens = 0,
  cacheReadTokens = 0,
  cacheWriteTokens = 0,
  outputTokens = 0,
  timestampMs,
  date,
} = {}) {
  const entry = matchAntigravityModel(model)
  if (!entry) return null
  const dateStr = date || isoDateForTimestamp(timestampMs)
  const active = getActivePricing(entry, dateStr)
  if (!active) return null

  const inTok = Math.max(0, Number(inputTokens) || 0)
  const readTok = Math.max(0, Number(cacheReadTokens) || 0)
  const writeTok = Math.max(0, Number(cacheWriteTokens) || 0)
  const outTok = Math.max(0, Number(outputTokens) || 0)

  const writeRate = active.cacheWrite != null ? active.cacheWrite : active.input
  const cost = (
    inTok * active.input +
    readTok * active.cacheRead +
    writeTok * writeRate +
    outTok * active.output
  ) / 1e6

  return Number(cost.toFixed(6))
}

function formatCompactTokens(n, unit = 'zh') {
  const mode = unit === 'en' ? 'en' : 'zh'
  const num = Number(n)
  if (!Number.isFinite(num) || num <= 0) return mode === 'en' ? '0toks' : '0词元'
  if (num < 1000) return mode === 'en' ? `${Math.round(num)}toks` : `${Math.round(num)}词元`
  if (num < 1e6) {
    const val = (num / 1e3).toFixed(1).replace(/\.0$/, '')
    return mode === 'en' ? `${val}Ktoks` : `${val}千词元`
  }
  if (num < 1e9) {
    const val = (num / 1e6).toFixed(2).replace(/\.?0+$/, '')
    return mode === 'en' ? `${val}Mtoks` : `${val}百万词元`
  }
  const val = (num / 1e9).toFixed(2).replace(/\.?0+$/, '')
  return mode === 'en' ? `${val}Btoks` : `${val}十亿词元`
}

/**
 * Build the /dsh-whale/api-models.json models payload combining official pricing and today's usage.
 */
export function buildApiModelsPayload({ byModel = {}, tokenUnit = 'zh', date = isoDateForTimestamp() } = {}) {
  const unit = tokenUnit === 'en' ? 'en' : 'zh'
  const models = ANTIGRAVITY_MODEL_PRICING.map((entry) => {
    const active = getActivePricing(entry, date)
    const usage = byModel && byModel[entry.id] ? byModel[entry.id] : {}
    const tokens = Number(usage.tokens) || 0
    return {
      id: entry.id,
      model: entry.id,
      name: entry.displayName,
      displayName: entry.displayName,
      provider: entry.provider,
      partner: entry.provider === 'partner',
      vendor: entry.provider === 'partner' ? 'Anthropic (Google Partner)' : 'Google',
      pricing: {
        input: active.input,
        cacheRead: active.cacheRead,
        ...(active.cacheWrite != null ? { cacheWrite: active.cacheWrite, cacheWriteTtl: active.cacheWriteTtl } : {}),
        output: active.output,
        unit: 'USD/1M tokens',
        outputIncludesThinking: true,
        effectiveUntil: entry.effectiveUntil || null,
        nextPricing: entry.nextPricing || null,
        usingNextPricing: active.usingNextPricing,
      },
      inputPricePer1M: active.input,
      cacheReadPricePer1M: active.cacheRead,
      cacheWritePricePer1M: active.cacheWrite ?? null,
      cacheWriteTtl: entry.cacheWriteTtl || null,
      outputPricePer1M: active.output,
      effectiveUntil: entry.effectiveUntil || null,
      nextPricing: entry.nextPricing || null,
      usingNextPricing: active.usingNextPricing,
      source: entry.source,
      verifiedAt: entry.verifiedAt,
      todayUsage: {
        tokens,
        formatted: formatCompactTokens(tokens, unit),
        formattedZh: formatCompactTokens(tokens, 'zh'),
        formattedEn: formatCompactTokens(tokens, 'en'),
        inputTokens: Number(usage.inputTokens) || 0,
        cacheReadTokens: Number(usage.cacheReadTokens) || 0,
        cacheWriteTokens: Number(usage.cacheWriteTokens) || 0,
        outputTokens: Number(usage.outputTokens) || 0,
        turns: Number(usage.turns) || 0,
        estimatedCostUsd: Number((Number(usage.estimatedCostUsd) || 0).toFixed(6)),
      },
    }
  })

  return {
    models,
    pricingSummary: {
      currency: 'USD',
      perTokens: 1000000,
      outputIncludesThinking: true,
      modelCount: models.length,
    },
  }
}
