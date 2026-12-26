import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DEFAULT_CACHE_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh2agy-xiaojiang')

function resolveCacheDir(dataDir) {
  if (dataDir && String(dataDir).trim()) return path.resolve(String(dataDir).trim())
  const envDir = String(process.env.AGY_XIAOJIANG_DATA_DIR || '').trim()
  return envDir ? path.resolve(envDir) : DEFAULT_CACHE_DIR
}

const LS_TIMEOUT_MS = 4500
const MEMORY_CACHE_TTL_MS = 15000
const DISK_CACHE_MAX_AGE_MS = 30 * 60 * 1000
export const DEFAULT_CLICK_REFRESH_COOLDOWN_SEC = 15

let memoryCache = { at: 0, data: null }
let inflightFetch = null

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
  const pct = Math.max(0, Math.min(100, frac * 100))
  return Number(pct.toFixed(decimals))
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
  if (bucket.remaining?.case === 'remainingFraction') {
    return clampFraction(bucket.remaining.value)
  }
  return clampFraction(bucket.remainingFraction)
}

function normalizeBucket(bucket, now = Date.now()) {
  const frac = pickRemainingFraction(bucket)
  const resetMs = parseResetTimeMs(bucket?.resetTimeMs ?? bucket?.resetTime)
  const win = bucket?.window === 'weekly' || /weekly/i.test(String(bucket?.bucketId || '')) ? 'weekly' : '5h'
  const remainingPct = toPct(frac, 1)
  const remainingIntPct = toPct(frac, 0)
  const usedPct = remainingPct !== null ? Number((100 - remainingPct).toFixed(1)) : null
  const countdown = resetMs ? formatCountdown(resetMs, now) : (frac !== null && frac >= 1 ? '已满额' : '未知')
  return {
    bucketId: String(bucket?.bucketId || ''),
    displayName: String(bucket?.displayName || ''),
    window: win,
    remainingFraction: frac,
    remainingPct,
    remainingIntPct,
    usedPct,
    resetTime: resetMs ? new Date(resetMs).toISOString() : (typeof bucket?.resetTime === 'string' ? bucket.resetTime : null),
    resetTimeMs: resetMs,
    countdown,
    description: String(bucket?.description || ''),
  }
}

function quotaTone(minFrac) {
  if (minFrac === null || minFrac === undefined) return 'unknown'
  if (minFrac <= 0.1) return 'critical'
  if (minFrac <= 0.25) return 'warning'
  return 'ok'
}

const EFFORT_TIER_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const GEMINI_ELEMENT_KEYS = ['hydrogen', 'helium', 'carbon', 'neon', 'argon']

function parseModelEffortToken(raw) {
  const s = String(raw || '').toLowerCase()
  if (!s) return ''
  if (/(?:^|[^a-z0-9])(minimal|min)(?:$|[^a-z0-9])|极低|最低/.test(s)) return 'minimal'
  if (/(?:^|[^a-z0-9])(xhigh|x-high|extra[\s_-]*high)(?:$|[^a-z0-9])|极高|超高/.test(s)) return 'xhigh'
  if (/(?:^|[^a-z0-9])(max|ultra)(?:$|[^a-z0-9])|最高/.test(s)) return 'max'
  if (/(?:^|[^a-z0-9])(high)(?:$|[^a-z0-9])|高/.test(s)) return 'high'
  if (/(?:^|[^a-z0-9])(medium|med)(?:$|[^a-z0-9])|中/.test(s)) return 'medium'
  if (/(?:^|[^a-z0-9])(low)(?:$|[^a-z0-9])|低/.test(s)) return 'low'
  return ''
}

export function extractModelEffortTiers(modelConfigs) {
  if (!Array.isArray(modelConfigs) || modelConfigs.length === 0) return null
  const map = Object.create(null)
  for (const cfg of modelConfigs) {
    if (!cfg || typeof cfg !== 'object') continue
    const label = String(cfg.label || '')
    const modelId = String(cfg.modelOrAlias?.model || cfg.model || cfg.id || '')
    const combined = `${label} ${modelId}`.toLowerCase()
    if (!combined.trim()) continue
    const elKey = GEMINI_ELEMENT_KEYS.find((k) => combined.includes(k))
    if (!elKey) continue
    const token = parseModelEffortToken(label) || parseModelEffortToken(modelId)
    if (!token) continue
    if (!map[elKey]) map[elKey] = new Set()
    map[elKey].add(token)
  }
  const out = {}
  let count = 0
  for (const k of Object.keys(map)) {
    const sorted = [...map[k]].sort((a, b) => EFFORT_TIER_ORDER.indexOf(a) - EFFORT_TIER_ORDER.indexOf(b))
    if (sorted.length > 0) {
      out[k] = sorted
      count++
    }
  }
  return count > 0 ? out : null
}
export function normalizeQuotaPayload({ groups = [], planStatus = null, userTier = null, modelConfigs = null, source = 'antigravity-ls', fetchedAtMs = Date.now() } = {}) {
  const safeGroups = Array.isArray(groups) ? groups : []
  const geminiGroup = safeGroups.find((g) => /gemini/i.test(String(g?.displayName || '')) || (g?.buckets || []).some((b) => /^gemini-/i.test(String(b?.bucketId || '')))) || safeGroups[0] || null
  const thirdPartyGroup = safeGroups.find((g) => g !== geminiGroup && (/claude|gpt|3p|anthropic|openai/i.test(String(g?.displayName || '')) || (g?.buckets || []).some((b) => /^3p-/i.test(String(b?.bucketId || ''))))) || null

  const gemBuckets = (geminiGroup?.buckets || []).map((b) => normalizeBucket(b, fetchedAtMs))
  const gem5h = gemBuckets.find((b) => b.window === '5h' || /5h/i.test(b.bucketId)) || null
  const gemWeekly = gemBuckets.find((b) => b.window === 'weekly' || /weekly/i.test(b.bucketId)) || null

  const tpBuckets = (thirdPartyGroup?.buckets || []).map((b) => normalizeBucket(b, fetchedAtMs))
  const tp5h = tpBuckets.find((b) => b.window === '5h' || /5h/i.test(b.bucketId)) || null
  const tpWeekly = tpBuckets.find((b) => b.window === 'weekly' || /weekly/i.test(b.bucketId)) || null

  const planInfo = planStatus?.planInfo || {}
  const plan = {
    planName: String(planInfo.planName || ''),
    teamsTier: String(planInfo.teamsTier || ''),
    tierId: String(userTier?.id || ''),
    tierName: String(userTier?.name || planInfo.planName || ''),
    availablePromptCredits: Number.isFinite(Number(planStatus?.availablePromptCredits)) ? Number(planStatus.availablePromptCredits) : null,
    availableFlowCredits: Number.isFinite(Number(planStatus?.availableFlowCredits)) ? Number(planStatus.availableFlowCredits) : null,
    monthlyPromptCredits: Number.isFinite(Number(planInfo.monthlyPromptCredits)) ? Number(planInfo.monthlyPromptCredits) : null,
    monthlyFlowCredits: Number.isFinite(Number(planInfo.monthlyFlowCredits)) ? Number(planInfo.monthlyFlowCredits) : null,
  }

  const h5PctStr = gem5h?.remainingPct != null ? `${gem5h.remainingPct.toFixed(1)}%` : '--'
  const wkPctStr = gemWeekly?.remainingPct != null ? `${gemWeekly.remainingPct.toFixed(1)}%` : '--'
  const h5ShortStr = gem5h?.remainingIntPct != null ? `${gem5h.remainingIntPct}%` : '--'
  const wkShortStr = gemWeekly?.remainingIntPct != null ? `${gemWeekly.remainingIntPct}%` : '--'

  const h5ResetStr = gem5h?.resetTimeMs ? `${gem5h.countdown}后重置` : (gem5h?.countdown || '—')
  const wkResetStr = gemWeekly?.resetTimeMs ? `${gemWeekly.countdown}后重置` : (gemWeekly?.countdown || '—')

  const minFrac = [gem5h?.remainingFraction, gemWeekly?.remainingFraction].filter((x) => x !== null && x !== undefined)
  const tone = quotaTone(minFrac.length ? Math.min(...minFrac) : null)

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
    plan,
    modelEffortTiers: extractModelEffortTiers(modelConfigs),
    display: {
      title: 'Gemini 5h / 周额度',
      headline: `5h ${h5PctStr} · 周 ${wkPctStr}`,
      compactBadge: `5h ${h5ShortStr} · 周 ${wkShortStr}`,
      pillText: `Gemini 5h ${h5PctStr} (${h5ResetStr}) · 周 ${wkPctStr} (${wkResetStr})`,
      resetLine: `5h ${gem5h?.countdown || '—'} · 周 ${gemWeekly?.countdown || '—'} 后重置`,
      planLine: [
        plan.tierName || plan.planName || 'Antigravity',
        plan.availablePromptCredits != null ? `Prompt ${plan.availablePromptCredits}` : '',
      ].filter(Boolean).join(' · '),
    },
  }
}

function readDiskCache(dataDir) {
  const cacheFile = path.join(resolveCacheDir(dataDir), 'quota-cache.json')
  try {
    if (!fs.existsSync(cacheFile)) return null
    const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || !parsed.ok) return null
    const age = Date.now() - (Number(parsed.fetchedAtMs) || 0)
    if (age > DISK_CACHE_MAX_AGE_MS) return null
    return { ...parsed, stale: age > 90000 }
  } catch {
    return null
  }
}

function writeDiskCache(normalized, dataDir) {
  if (!normalized || !normalized.ok) return
  const cacheDir = resolveCacheDir(dataDir)
  const cacheFile = path.join(cacheDir, 'quota-cache.json')
  try {
    fs.mkdirSync(cacheDir, { recursive: true })
    const tmp = `${cacheFile}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2), 'utf8')
    fs.renameSync(tmp, cacheFile)
  } catch {}
}

export function saveRendererQuotaSnapshot(payload = {}, { dataDir } = {}) {
  const normalized = normalizeQuotaPayload({
    groups: payload.groups,
    planStatus: payload.planStatus,
    userTier: payload.userTier,
    source: 'antigravity-renderer',
    fetchedAtMs: Date.now(),
  })
  if (normalized.ok) {
    memoryCache = { at: Date.now(), data: normalized }
    writeDiskCache(normalized, dataDir)
  }
  return normalized
}

async function callLsJson(lsAddress, csrfToken, method, payload = {}, fetchImpl = globalThis.fetch) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), LS_TIMEOUT_MS)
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
    if (!res.ok) {
      throw new Error(`LS ${method} HTTP ${res.status}`)
    }
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchAntigravityQuota({ force = false, forceRefresh = false, dataDir, fetchImpl = globalThis.fetch } = {}) {
  const now = Date.now()
  const bypassCache = Boolean(force || forceRefresh)
  if (!bypassCache && memoryCache.data && now - memoryCache.at < MEMORY_CACHE_TTL_MS) {
    return memoryCache.data
  }
  if (!bypassCache && inflightFetch) return inflightFetch

  const run = (async () => {
    const lsAddress = String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim()
    const csrfToken = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim()
    if (lsAddress && csrfToken) {
      try {
        const quotaPayload = forceRefresh ? { forceRefresh: true } : {}
        const [quotaRes, statusRes] = await Promise.all([
          callLsJson(lsAddress, csrfToken, 'RetrieveUserQuotaSummary', quotaPayload, fetchImpl),
          callLsJson(lsAddress, csrfToken, 'GetUserStatus', {}, fetchImpl).catch(() => null),
        ])
        const normalized = normalizeQuotaPayload({
          groups: quotaRes?.response?.groups || [],
          planStatus: statusRes?.userStatus?.planStatus || null,
          userTier: statusRes?.userStatus?.userTier || null,
          modelConfigs: statusRes?.userStatus?.cascadeModelConfigData?.clientModelConfigs || null,
          source: 'antigravity-ls',
          fetchedAtMs: Date.now(),
        })
        if (normalized.ok) {
          if (normalized.fetchedAtMs >= memoryCache.at) {
            memoryCache = { at: normalized.fetchedAtMs, data: normalized }
          }
          writeDiskCache(normalized, dataDir)
          return normalized
        }
      } catch (err) {
        const diskFallback = readDiskCache(dataDir)
        if (diskFallback) {
          return { ...diskFallback, stale: true, error: String(err?.message || err) }
        }
        return { ok: false, source: 'antigravity-ls', error: String(err?.message || err), fetchedAtMs: Date.now() }
      }
    }

    const disk = readDiskCache(dataDir)
    if (disk) {
      memoryCache = { at: disk.fetchedAtMs || Date.now(), data: disk }
      return disk
    }

    return {
      ok: false,
      source: 'unavailable',
      error: '等待 Antigravity 额度接口就绪（未检测到 LS 环境变量或渲染层快照）',
      fetchedAtMs: Date.now(),
    }
  })()

  inflightFetch = run
  try {
    return await run
  } finally {
    if (inflightFetch === run) inflightFetch = null
  }
}

export function readOverlaySettings({ dataDir } = {}) {
  const settingsFile = path.join(resolveCacheDir(dataDir), 'overlay-settings.json')
  const defaults = {
    globalOverlay: true,
    showBadge: true,
    linkedSkinAutoSwitch: true,
    modelHairpin: true,
    clickRefreshCooldownSec: DEFAULT_CLICK_REFRESH_COOLDOWN_SEC,
  }
  try {
    if (fs.existsSync(settingsFile)) {
      const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
      if (parsed && typeof parsed === 'object') {
        return {
          globalOverlay: parsed.globalOverlay !== false,
          showBadge: parsed.showBadge !== false,
          linkedSkinAutoSwitch: parsed.linkedSkinAutoSwitch !== false,
          modelHairpin: parsed.modelHairpin !== false,
          clickRefreshCooldownSec: normalizeClickRefreshCooldownSec(parsed.clickRefreshCooldownSec),
        }
      }
    }
  } catch {}
  return defaults
}

export function writeOverlaySettings(patch = {}, { dataDir } = {}) {
  const cacheDir = resolveCacheDir(dataDir)
  const settingsFile = path.join(cacheDir, 'overlay-settings.json')
  const cooldownPatch = Object.prototype.hasOwnProperty.call(patch, 'clickRefreshCooldownSec') && patch.clickRefreshCooldownSec !== undefined
    ? { clickRefreshCooldownSec: normalizeClickRefreshCooldownSec(patch.clickRefreshCooldownSec) }
    : {}
  const next = {
    ...readOverlaySettings({ dataDir: cacheDir }),
    ...(typeof patch.globalOverlay === 'boolean' ? { globalOverlay: patch.globalOverlay } : {}),
    ...(typeof patch.showBadge === 'boolean' ? { showBadge: patch.showBadge } : {}),
    ...(typeof patch.linkedSkinAutoSwitch === 'boolean' ? { linkedSkinAutoSwitch: patch.linkedSkinAutoSwitch } : {}),
    ...(typeof patch.modelHairpin === 'boolean' ? { modelHairpin: patch.modelHairpin } : {}),
    ...cooldownPatch,
  }
  try {
    fs.mkdirSync(cacheDir, { recursive: true })
    const tmp = `${settingsFile}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
    fs.renameSync(tmp, settingsFile)
  } catch {}
  return next
}
