import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CACHE_TTL_MS = 15_000
const MAX_FILE_AGE_MS = 36 * 3600 * 1000
const cacheByDir = new Map()

function resolveAppDataDir(appDataDir) {
  if (appDataDir && String(appDataDir).trim()) return path.resolve(String(appDataDir).trim())
  const envDir = String(process.env.ANTIGRAVITY_APP_DATA_DIR || '').trim()
  if (envDir) return path.resolve(envDir)
  return path.join(os.homedir(), '.gemini', 'antigravity')
}

function toLocalDay(input) {
  const dt = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(dt.getTime())) return ''
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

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
    const file = path.join(brainDir, entry.name, '.system_generated', 'logs', 'transcript.jsonl')
    try {
      const st = fs.statSync(file)
      if (!st.isFile() || nowMs - st.mtimeMs > MAX_FILE_AGE_MS) continue
      files.push(file)
    } catch {}
  }
  return files
}

function collectTodayTokens(resolvedDir, nowMs) {
  const today = toLocalDay(nowMs)
  let inputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let outputTokens = 0
  let turns = 0

  const files = scanTranscriptFiles(path.join(resolvedDir, 'brain'), nowMs)
  for (const filePath of files) {
    let content = ''
    try {
      content = fs.readFileSync(filePath, 'utf8')
    } catch {
      continue
    }
    if (!content) continue
    for (const line of content.split(/\r?\n/)) {
      if (!line || !line.includes('PLANNER_RESPONSE')) continue
      let entry
      try { entry = JSON.parse(line) } catch { continue }
      if (!entry || entry.type !== 'PLANNER_RESPONSE' || !entry.created_at) continue
      if (toLocalDay(entry.created_at) !== today) continue
      inputTokens += Math.max(0, Math.round(Number(entry.input_tokens ?? entry.usage?.input_tokens) || 0))
      cacheReadTokens += Math.max(0, Math.round(Number(entry.cache_read_tokens ?? entry.usage?.cache_read_tokens) || 0))
      cacheWriteTokens += Math.max(0, Math.round(Number(
        entry.cache_creation_tokens
        ?? entry.cache_write_tokens
        ?? entry.cache_creation_input_tokens
        ?? entry.usage?.cache_creation_input_tokens
        ?? entry.usage?.cache_write_tokens
      ) || 0))
      outputTokens += Math.max(0, Math.round(Number(entry.output_tokens ?? entry.usage?.output_tokens) || 0))
      turns += 1
    }
  }
  const todayTokens = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens
  return { date: today, todayTokens, inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens, turns }
}

export function getTodayTokenUsage({ appDataDir, force = false, unit = 'zh' } = {}) {
  const resolvedDir = resolveAppDataDir(appDataDir)
  const resolvedUnit = unit === 'en' ? 'en' : 'zh'
  const nowMs = Date.now()
  const cached = cacheByDir.get(resolvedDir)
  let raw
  if (!force && cached && nowMs - cached.at < CACHE_TTL_MS && cached.raw.date === toLocalDay(nowMs)) {
    raw = cached.raw
  } else {
    raw = collectTodayTokens(resolvedDir, nowMs)
    cacheByDir.set(resolvedDir, { at: nowMs, raw })
  }
  return {
    ...raw,
    unit: resolvedUnit,
    todayFormatted: formatTokenCount(raw.todayTokens, resolvedUnit),
    todayFormattedZh: formatTokenCount(raw.todayTokens, 'zh'),
    todayFormattedEn: formatTokenCount(raw.todayTokens, 'en'),
  }
}
