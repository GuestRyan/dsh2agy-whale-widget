import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { estimateUsageCostUsd, matchAntigravityModel } from './antigravity-pricing.mjs'

const CACHE_TTL_MS = 15000
const MAX_FILE_AGE_MS = 48 * 3600 * 1000
const cacheByDir = new Map()

function resolveAppDataDir(appDataDir) {
  if (appDataDir && String(appDataDir).trim()) {
    return path.resolve(String(appDataDir).trim())
  }
  const envDir = String(process.env.ANTIGRAVITY_APP_DATA_DIR || '').trim()
  if (envDir) return path.resolve(envDir)
  return path.join(os.homedir(), '.gemini', 'antigravity')
}

function toLocalDay(input) {
  const dt = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(dt.getTime())) return ''
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function localDayOffset(offsetDays, baseDate = new Date()) {
  const dt = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + offsetDays)
  return toLocalDay(dt)
}

/**
 * Format a token count with compact units.
 * 'zh' (default): 词元 / 千词元 / 百万词元 / 十亿词元
 * 'en': toks / Ktoks / Mtoks / Btoks
 */
export function formatTokenCount(n, unit = 'zh') {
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

function createEmptyDayBucket(date) {
  return {
    date,
    tokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    turns: 0,
    estimatedCostUsd: 0,
    byModel: new Map(),
  }
}

function addModelUsage(modelMap, rawModel, stats) {
  const matched = matchAntigravityModel(rawModel)
  const key = matched?.id || String(rawModel || 'unknown').trim() || 'unknown'
  const displayName = matched?.displayName || String(rawModel || '未知模型').trim() || '未知模型'
  let cur = modelMap.get(key)
  if (!cur) {
    cur = {
      model: key,
      displayName,
      tokens: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      turns: 0,
      estimatedCostUsd: 0,
    }
    modelMap.set(key, cur)
  }
  cur.tokens += stats.tokens
  cur.inputTokens += stats.inputTokens
  cur.cacheReadTokens += stats.cacheReadTokens
  cur.cacheWriteTokens += stats.cacheWriteTokens
  cur.outputTokens += stats.outputTokens
  cur.turns += 1
  cur.estimatedCostUsd += stats.estimatedCostUsd
}

function serializeModelMap(modelMap, unit) {
  const out = {}
  for (const [k, v] of modelMap.entries()) {
    out[k] = {
      model: v.model,
      displayName: v.displayName,
      tokens: v.tokens,
      formatted: formatTokenCount(v.tokens, unit),
      formattedZh: formatTokenCount(v.tokens, 'zh'),
      formattedEn: formatTokenCount(v.tokens, 'en'),
      inputTokens: v.inputTokens,
      cacheReadTokens: v.cacheReadTokens,
      cacheWriteTokens: v.cacheWriteTokens,
      outputTokens: v.outputTokens,
      turns: v.turns,
      estimatedCostUsd: Number(v.estimatedCostUsd.toFixed(6)),
    }
  }
  return out
}

function scanTranscriptFiles(brainDir, nowMs) {
  const files = []
  let entries = []
  try {
    entries = fs.readdirSync(brainDir, { withFileTypes: true })
  } catch {
    return files
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const transcriptPath = path.join(brainDir, entry.name, '.system_generated', 'logs', 'transcript.jsonl')
    try {
      const st = fs.statSync(transcriptPath)
      if (!st.isFile()) continue
      if (nowMs - st.mtimeMs > MAX_FILE_AGE_MS) continue
      files.push(transcriptPath)
    } catch {}
  }
  return files
}

function collectRawUsage(resolvedDir, nowMs) {
  const now = new Date(nowMs)
  const today = toLocalDay(now)
  const dayKeys = Array.from({ length: 7 }, (_, i) => localDayOffset(-i, now))
  const dayBuckets = new Map(dayKeys.map((d) => [d, createEmptyDayBucket(d)]))
  const models7Days = new Map()

  const brainDir = path.join(resolvedDir, 'brain')
  const files = scanTranscriptFiles(brainDir, nowMs)

  for (const filePath of files) {
    let content = ''
    try {
      content = fs.readFileSync(filePath, 'utf8')
    } catch {
      continue
    }
    if (!content) continue
    const lines = content.split(/\r?\n/)
    for (const line of lines) {
      if (!line || !line.includes('PLANNER_RESPONSE')) continue
      let entry
      try {
        entry = JSON.parse(line)
      } catch {
        continue
      }
      if (!entry || entry.type !== 'PLANNER_RESPONSE' || !entry.created_at) continue
      const day = toLocalDay(entry.created_at)
      const bucket = dayBuckets.get(day)
      if (!bucket) continue

      const inputTokens = Math.max(0, Math.round(Number(entry.input_tokens ?? entry.usage?.input_tokens) || 0))
      const cacheReadTokens = Math.max(0, Math.round(Number(entry.cache_read_tokens ?? entry.usage?.cache_read_tokens) || 0))
      const cacheWriteTokens = Math.max(
        0,
        Math.round(
          Number(
            entry.cache_creation_tokens ??
            entry.cache_write_tokens ??
            entry.cache_creation_input_tokens ??
            entry.usage?.cache_creation_input_tokens ??
            entry.usage?.cache_write_tokens
          ) || 0
        )
      )
      const outputTokens = Math.max(0, Math.round(Number(entry.output_tokens ?? entry.usage?.output_tokens) || 0))
      const turnTotal = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens

      const rawModel = String(entry.metadata?.model || entry.model || '').trim()
      const tsMs = Date.parse(entry.created_at)
      const costUsd = estimateUsageCostUsd({
        model: rawModel,
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        timestampMs: Number.isFinite(tsMs) ? tsMs : nowMs,
      }) ?? 0

      bucket.inputTokens += inputTokens
      bucket.cacheReadTokens += cacheReadTokens
      bucket.cacheWriteTokens += cacheWriteTokens
      bucket.outputTokens += outputTokens
      bucket.tokens += turnTotal
      bucket.turns += 1
      bucket.estimatedCostUsd += costUsd

      const turnStats = {
        tokens: turnTotal,
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        estimatedCostUsd: costUsd,
      }
      addModelUsage(bucket.byModel, rawModel, turnStats)
      addModelUsage(models7Days, rawModel, turnStats)
    }
  }

  return {
    today,
    dayKeys,
    dayBuckets,
    models7Days,
  }
}

/**
 * Scan recent Antigravity brain transcript logs and summarize today + past 7 days token usage.
 * Raw counts are cached per appDataDir so unit ('zh' | 'en') formats dynamically on read.
 */
export function getTodayTokenUsage({ appDataDir, force = false, unit = 'zh' } = {}) {
  const resolvedDir = resolveAppDataDir(appDataDir)
  const resolvedUnit = unit === 'en' ? 'en' : 'zh'
  const nowMs = Date.now()
  const cached = cacheByDir.get(resolvedDir)

  let raw
  if (!force && cached && nowMs - cached.at < CACHE_TTL_MS) {
    raw = cached.raw
  } else {
    raw = collectRawUsage(resolvedDir, nowMs)
    cacheByDir.set(resolvedDir, { at: nowMs, raw })
  }

  const todayBucket = raw.dayBuckets.get(raw.today) || createEmptyDayBucket(raw.today)
  const recentDays = raw.dayKeys.map((d) => {
    const b = raw.dayBuckets.get(d) || createEmptyDayBucket(d)
    return {
      date: b.date,
      tokens: b.tokens,
      formatted: formatTokenCount(b.tokens, resolvedUnit),
      formattedZh: formatTokenCount(b.tokens, 'zh'),
      formattedEn: formatTokenCount(b.tokens, 'en'),
      inputTokens: b.inputTokens,
      cacheReadTokens: b.cacheReadTokens,
      cacheWriteTokens: b.cacheWriteTokens,
      outputTokens: b.outputTokens,
      turns: b.turns,
      estimatedCostUsd: Number(b.estimatedCostUsd.toFixed(6)),
    }
  })

  return {
    date: raw.today,
    unit: resolvedUnit,
    todayTokens: todayBucket.tokens,
    todayFormatted: formatTokenCount(todayBucket.tokens, resolvedUnit),
    todayFormattedZh: formatTokenCount(todayBucket.tokens, 'zh'),
    todayFormattedEn: formatTokenCount(todayBucket.tokens, 'en'),
    inputTokens: todayBucket.inputTokens,
    cacheReadTokens: todayBucket.cacheReadTokens,
    cacheWriteTokens: todayBucket.cacheWriteTokens,
    outputTokens: todayBucket.outputTokens,
    turns: todayBucket.turns,
    todayEstimatedCostUsd: Number(todayBucket.estimatedCostUsd.toFixed(6)),
    byModel: serializeModelMap(todayBucket.byModel, resolvedUnit),
    byModel7Days: serializeModelMap(raw.models7Days, resolvedUnit),
    recentDays,
  }
}
