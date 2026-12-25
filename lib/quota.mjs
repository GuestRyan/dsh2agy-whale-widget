import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEFAULT_CLICK_REFRESH_COOLDOWN_SEC = 15
const LS_TIMEOUT_MS = 4500
const MEMORY_CACHE_TTL_MS = 15_000
const DISK_CACHE_MAX_AGE_MS = 30 * 60 * 1000

const memoryCacheByDir = new Map()
const inflightByDir = new Map()

export function resolveXiaojiangDataDir(dataDir) {
  if (dataDir && String(dataDir).trim()) return path.resolve(String(dataDir).trim())
  const envDir = String(process.env.AGY_XIAOJIANG_DATA_DIR || '').trim()
  if (envDir) return path.resolve(envDir)
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh2agy-xiaojiang')
}

export function normalizeClickRefreshCooldownSec(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return DEFAULT_CLICK_REFRESH_COOLDOWN_SEC
  }
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULT_CLICK_REFRESH_COOLDOWN_SEC
  return Math.max(0, Math.min(300, Math.round(n)))
}

function clampFraction(val) {
  const n = Number(val)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(1, n))
}

function toPct(frac, decimals = 1) {
  if (frac === null || frac === undefined) return null
  return Number(Math.max(0, Math.min(100, frac * 100)).toFixed(decimals))
}

function parseResetTimeMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw.trim())
    return Number.isFinite(ms) ? ms : null
  }
  if (raw && typeof raw === 'object' && raw.seconds != null) {
    const sec = Number(raw.seconds)
    const nanos = Number(raw.nanos) || 0
    if (Number.isFinite(sec)) return sec * 1000 + Math.floor(nanos / 1e6)
  }
  return null
}

export function formatCountdown(resetTimeMs, now = Date.now()) {
  if (!Number.isFinite(resetTimeMs)) return '未知'
  const diff = resetTimeMs - now
  if (diff <= 0) return '即将重置'
  const mins = Math.max(1, Math.round(diff / 60000))
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  if (hours < 24) return remMins > 0 ? `${hours}h${remMins}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0 ? `${days}d${remHours}h` : `${days}d`
}

function pickRemainingFraction(bucket) {
  if (!bucket || typeof bucket !== 'object') return null
  if (bucket.remaining?.case === 'remainingFraction') return clampFraction(bucket.remaining.value)
  return clampFraction(bucket.remainingFraction)
}

function normalizeBucket(bucket, now = Date.now()) {
  const frac = pickRemainingFraction(bucket)
  const resetMs = parseResetTimeMs(bucket?.resetTimeMs ?? bucket?.resetTime)
  const win = bucket?.window === 'weekly' || /weekly/i.test(String(bucket?.bucketId || '')) ? 'weekly' : '5h'
  const remainingPct = toPct(frac, 1)
  return {
    bucketId: String(bucket?.bucketId || ''),
    displayName: String(bucket?.displayName || ''),
    window: win,
    remainingFraction: frac,
    remainingPct,
    remainingIntPct: toPct(frac, 0),
    usedPct: remainingPct !== null ? Number((100 - remainingPct).toFixed(1)) : null,
    resetTime: resetMs ? new Date(resetMs).toISOString() : (typeof bucket?.resetTime === 'string' ? bucket.resetTime : null),
    resetTimeMs: resetMs,
    countdown: resetMs ? formatCountdown(resetMs, now) : (frac !== null && frac >= 1 ? '已满额' : '未知'),
  }
}

export function normalizeQuotaPayload({ groups = [], source = 'antigravity-ls', fetchedAtMs = Date.now() } = {}) {
  const safeGroups = Array.isArray(groups) ? groups : []
  const geminiGroup = safeGroups.find((g) => /gemini/i.test(String(g?.displayName || '')) || (g?.buckets || []).some((b) => /^gemini-/i.test(String(b?.bucketId || '')))) || safeGroups[0] || null
  const thirdPartyGroup = safeGroups.find((g) => g !== geminiGroup && (/claude|gpt|3p|anthropic|openai/i.test(String(g?.displayName || '')) || (g?.buckets || []).some((b) => /^3p-/i.test(String(b?.bucketId || ''))))) || null

  const gemBuckets = (geminiGroup?.buckets || []).map((b) => normalizeBucket(b, fetchedAtMs))
  const gem5h = gemBuckets.find((b) => b.window === '5h' || /5h/i.test(b.bucketId)) || null
  const gemWeekly = gemBuckets.find((b) => b.window === 'weekly' || /weekly/i.test(b.bucketId)) || null
  const tpBuckets = (thirdPartyGroup?.buckets || []).map((b) => normalizeBucket(b, fetchedAtMs))
  const tp5h = tpBuckets.find((b) => b.window === '5h' || /5h/i.test(b.bucketId)) || null
  const tpWeekly = tpBuckets.find((b) => b.window === 'weekly' || /weekly/i.test(b.bucketId)) || null

  const h5Str = gem5h?.remainingPct != null ? `${gem5h.remainingPct.toFixed(1)}%` : '--'
  const wkStr = gemWeekly?.remainingPct != null ? `${gemWeekly.remainingPct.toFixed(1)}%` : '--'
  const minFrac = [gem5h?.remainingFraction, gemWeekly?.remainingFraction].filter((x) => x !== null && x !== undefined)
  const tone = !minFrac.length ? 'unknown' : (Math.min(...minFrac) <= 0.1 ? 'critical' : (Math.min(...minFrac) <= 0.25 ? 'warning' : 'ok'))

  return {
    ok: Boolean(gem5h || gemWeekly),
    source,
    fetchedAtMs,
    fetchedAt: new Date(fetchedAtMs).toISOString(),
    tone,
    gemini: {
      displayName: String(geminiGroup?.displayName || 'Gemini Models'),
      h5: gem5h,
      weekly: gemWeekly,
    },
    thirdParty: {
      displayName: String(thirdPartyGroup?.displayName || 'Claude and GPT models'),
      h5: tp5h,
      weekly: tpWeekly,
    },
    display: {
      headline: `5h ${h5Str} · 周 ${wkStr}`,
      resetLine: `5h ${gem5h?.countdown || '—'} · 周 ${gemWeekly?.countdown || '—'} 后重置`,
    },
  }
}

function readDiskCache(dir) {
  const file = path.join(dir, 'quota-cache.json')
  try {
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || !parsed.ok) return null
    const age = Date.now() - (Number(parsed.fetchedAtMs) || 0)
    if (age > DISK_CACHE_MAX_AGE_MS) return null
    return { ...parsed, stale: age > 90_000 }
  } catch {
    return null
  }
}

function writeDiskCache(dir, normalized) {
  if (!normalized || !normalized.ok) return
  const file = path.join(dir, 'quota-cache.json')
  try {
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2), 'utf8')
    fs.renameSync(tmp, file)
  } catch {}
}

export function saveRendererQuotaSnapshot(payload = {}, { dataDir } = {}) {
  const dir = resolveXiaojiangDataDir(dataDir)
  const groups = Array.isArray(payload?.groups) ? payload.groups : (Array.isArray(payload?.response?.groups) ? payload.response.groups : [])
  const normalized = normalizeQuotaPayload({ groups, source: 'antigravity-renderer', fetchedAtMs: Date.now() })
  if (normalized.ok) {
    memoryCacheByDir.set(dir, { at: normalized.fetchedAtMs, data: normalized })
    writeDiskCache(dir, normalized)
  }
  return normalized
}

async function callLsJson(lsAddress, csrfToken, method, payload = {}, fetchImpl = globalThis.fetch) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), LS_TIMEOUT_MS)
  if (typeof timer.unref === 'function') timer.unref()
  try {
    const res = await fetchImpl(`http://${lsAddress}/exa.language_server_pb.LanguageServerService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': csrfToken,
      },
      body: JSON.stringify(payload && typeof payload === 'object' ? payload : {}),
      signal: ctrl.signal,
    })
    if (!res.ok) throw new Error(`LS ${method} HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchAntigravityQuota({ force = false, forceRefresh = false, dataDir, fetchImpl = globalThis.fetch, env = process.env } = {}) {
  const dir = resolveXiaojiangDataDir(dataDir)
  const now = Date.now()
  const bypass = Boolean(force || forceRefresh)
  const cached = memoryCacheByDir.get(dir)
  if (!bypass && cached && now - cached.at < MEMORY_CACHE_TTL_MS) return cached.data
  if (!bypass && inflightByDir.has(dir)) return inflightByDir.get(dir)

  const run = (async () => {
    const lsAddress = String(env?.ANTIGRAVITY_LS_ADDRESS || process.env.ANTIGRAVITY_LS_ADDRESS || '').trim()
    const csrfToken = String(env?.ANTIGRAVITY_CSRF_TOKEN || process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim()
    if (lsAddress && csrfToken) {
      try {
        const payload = forceRefresh ? { forceRefresh: true } : {}
        const quotaRes = await callLsJson(lsAddress, csrfToken, 'RetrieveUserQuotaSummary', payload, fetchImpl)
        const normalized = normalizeQuotaPayload({
          groups: quotaRes?.response?.groups || [],
          source: 'antigravity-ls',
          fetchedAtMs: Date.now(),
        })
        if (normalized.ok) {
          const prev = memoryCacheByDir.get(dir)
          if (!prev || normalized.fetchedAtMs >= prev.at) {
            memoryCacheByDir.set(dir, { at: normalized.fetchedAtMs, data: normalized })
          }
          writeDiskCache(dir, normalized)
          return normalized
        }
      } catch (err) {
        const fallback = readDiskCache(dir)
        if (fallback) return { ...fallback, stale: true, error: String(err?.message || err) }
        return { ok: false, source: 'antigravity-ls', error: String(err?.message || err), fetchedAtMs: Date.now() }
      }
    }
    const disk = readDiskCache(dir)
    if (disk) {
      memoryCacheByDir.set(dir, { at: disk.fetchedAtMs || Date.now(), data: disk })
      return disk
    }
    return { ok: false, source: 'unavailable', error: '等待 Antigravity 额度接口就绪', fetchedAtMs: Date.now() }
  })()

  inflightByDir.set(dir, run)
  try {
    return await run
  } finally {
    if (inflightByDir.get(dir) === run) inflightByDir.delete(dir)
  }
}

export function readOverlaySettings({ dataDir } = {}) {
  const dir = resolveXiaojiangDataDir(dataDir)
  const file = path.join(dir, 'overlay-settings.json')
  const defaults = {
    globalOverlay: true,
    showBadge: true,
    linkedSkinAutoSwitch: true,
    modelHairpin: true,
    clickRefreshCooldownSec: DEFAULT_CLICK_REFRESH_COOLDOWN_SEC,
  }
  try {
    if (!fs.existsSync(file)) return defaults
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return defaults
    return {
      globalOverlay: parsed.globalOverlay !== false,
      showBadge: parsed.showBadge !== false,
      linkedSkinAutoSwitch: parsed.linkedSkinAutoSwitch !== false,
      modelHairpin: parsed.modelHairpin !== false,
      clickRefreshCooldownSec: normalizeClickRefreshCooldownSec(parsed.clickRefreshCooldownSec),
    }
  } catch {
    return defaults
  }
}

export function writeOverlaySettings(patch = {}, { dataDir } = {}) {
  const dir = resolveXiaojiangDataDir(dataDir)
  const file = path.join(dir, 'overlay-settings.json')
  const cur = readOverlaySettings({ dataDir: dir })
  const next = {
    globalOverlay: typeof patch.globalOverlay === 'boolean' ? patch.globalOverlay : cur.globalOverlay,
    showBadge: typeof patch.showBadge === 'boolean' ? patch.showBadge : cur.showBadge,
    linkedSkinAutoSwitch: typeof patch.linkedSkinAutoSwitch === 'boolean' ? patch.linkedSkinAutoSwitch : cur.linkedSkinAutoSwitch,
    modelHairpin: typeof patch.modelHairpin === 'boolean' ? patch.modelHairpin : cur.modelHairpin,
    clickRefreshCooldownSec: Object.prototype.hasOwnProperty.call(patch, 'clickRefreshCooldownSec') && patch.clickRefreshCooldownSec !== undefined
      ? normalizeClickRefreshCooldownSec(patch.clickRefreshCooldownSec)
      : cur.clickRefreshCooldownSec,
  }
  try {
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, file)
  } catch {}
  return next
}
