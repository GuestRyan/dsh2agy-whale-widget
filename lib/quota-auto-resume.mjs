import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DEFAULT_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh2agy-whale-widget')
const STATE_FILE_NAME = 'auto-resume-state.json'

export const DEFAULT_AUTO_RESUME_PROMPT = '继续'
export const AUTO_RESUME_COOLDOWN_MS = 300_000
export const MAX_RESUMES_PER_RESET = 5
export const MAX_AUTO_RESUME_HISTORY = 20
export const TRANSCRIPT_SCAN_MAX_AGE_MS = 7 * 24 * 3600 * 1000
const RESET_WINDOW_SPAN_MS = 7 * 24 * 3600 * 1000
const DISPATCH_LEASE_MS = 30_000
const QUOTA_REACHED_RE = /individual\s+quota\s+reached/i

export function resolveAutoResumeDataDir(dataDir) {
  if (dataDir && String(dataDir).trim()) return path.resolve(String(dataDir).trim())
  const envDir = String(process.env.AGY_WHALE_DATA_DIR || '').trim()
  return envDir ? path.resolve(envDir) : DEFAULT_DATA_DIR
}

export function resolveAppDataDir(appDataDir) {
  if (appDataDir && String(appDataDir).trim()) return path.resolve(String(appDataDir).trim())
  const envDir = String(process.env.ANTIGRAVITY_APP_DATA_DIR || '').trim()
  return envDir ? path.resolve(envDir) : path.join(os.homedir(), '.gemini', 'antigravity')
}

function emptyGroupState() {
  return {
    lastRemainingPct: null,
    lastResetTimeMs: null,
    hadDepletedWeekly: false,
    lastResetEventId: null,
    lastResetAtMs: null,
  }
}

export function createDefaultAutoResumeState() {
  return {
    version: 1,
    groups: {
      gemini: emptyGroupState(),
      thirdParty: emptyGroupState(),
    },
    tasks: [],
    resumedKeys: {},
    cooldownByCid: {},
    resetTriggerCounts: {},
    inflightDispatches: {},
    history: [],
    lastScanAtMs: 0,
    lastEvaluationAtMs: 0,
    updatedAtMs: 0,
  }
}

function normalizeGroupState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const lastPct = s.lastRemainingPct !== null && s.lastRemainingPct !== undefined && Number.isFinite(Number(s.lastRemainingPct))
    ? Number(s.lastRemainingPct)
    : null
  const lastReset = s.lastResetTimeMs !== null && s.lastResetTimeMs !== undefined && Number.isFinite(Number(s.lastResetTimeMs))
    ? Number(s.lastResetTimeMs)
    : null
  const lastResetAt = s.lastResetAtMs !== null && s.lastResetAtMs !== undefined && Number.isFinite(Number(s.lastResetAtMs))
    ? Number(s.lastResetAtMs)
    : null
  return {
    lastRemainingPct: lastPct,
    lastResetTimeMs: lastReset,
    hadDepletedWeekly: Boolean(s.hadDepletedWeekly),
    lastResetEventId: typeof s.lastResetEventId === 'string' && s.lastResetEventId.trim() ? s.lastResetEventId.trim() : null,
    lastResetAtMs: lastResetAt,
  }
}

export function normalizeAutoResumeState(raw) {
  const base = createDefaultAutoResumeState()
  if (!raw || typeof raw !== 'object') return base
  const groups = raw.groups && typeof raw.groups === 'object' ? raw.groups : {}
  base.groups.gemini = normalizeGroupState(groups.gemini)
  base.groups.thirdParty = normalizeGroupState(groups.thirdParty)

  if (Array.isArray(raw.tasks)) {
    base.tasks = raw.tasks
      .filter((t) => t && typeof t === 'object' && typeof t.taskKey === 'string' && t.taskKey.trim())
      .slice(0, 100)
      .map((t) => ({
        taskKey: String(t.taskKey).trim(),
        cid: typeof t.cid === 'string' && t.cid.trim() ? t.cid.trim() : null,
        group: t.group === 'thirdParty' ? 'thirdParty' : 'gemini',
        source: t.source === 'cdp' || t.source === 'manual' ? t.source : 'transcript',
        stoppedAtMs: Number.isFinite(Number(t.stoppedAtMs)) ? Number(t.stoppedAtMs) : 0,
        detectedAtMs: Number.isFinite(Number(t.detectedAtMs)) ? Number(t.detectedAtMs) : 0,
        status: t.status === 'resumed' || t.status === 'skipped' ? t.status : 'pending',
        lastResetEventId: typeof t.lastResetEventId === 'string' && t.lastResetEventId.trim() ? t.lastResetEventId.trim() : null,
        resumedAtMs: Number.isFinite(Number(t.resumedAtMs)) ? Number(t.resumedAtMs) : null,
        reason: 'individual quota reached',
      }))
  }

  if (raw.resumedKeys && typeof raw.resumedKeys === 'object') {
    for (const [k, v] of Object.entries(raw.resumedKeys)) {
      if (k && Number.isFinite(Number(v))) base.resumedKeys[k] = Number(v)
    }
  }
  if (raw.cooldownByCid && typeof raw.cooldownByCid === 'object') {
    for (const [k, v] of Object.entries(raw.cooldownByCid)) {
      if (k && Number.isFinite(Number(v))) base.cooldownByCid[k] = Number(v)
    }
  }
  if (raw.resetTriggerCounts && typeof raw.resetTriggerCounts === 'object') {
    for (const [k, v] of Object.entries(raw.resetTriggerCounts)) {
      if (k && Number.isFinite(Number(v)) && Number(v) >= 0) {
        base.resetTriggerCounts[k] = Math.floor(Number(v))
      }
    }
  }
  if (raw.inflightDispatches && typeof raw.inflightDispatches === 'object') {
    for (const [k, v] of Object.entries(raw.inflightDispatches)) {
      if (k && Number.isFinite(Number(v))) base.inflightDispatches[k] = Number(v)
    }
  }
  if (Array.isArray(raw.history)) {
    base.history = raw.history
      .filter((h) => h && typeof h === 'object')
      .slice(0, MAX_AUTO_RESUME_HISTORY)
      .map((h) => ({
        atMs: Number.isFinite(Number(h.atMs)) ? Number(h.atMs) : 0,
        at: typeof h.at === 'string' ? h.at : '',
        taskKey: typeof h.taskKey === 'string' ? h.taskKey : '',
        cid: typeof h.cid === 'string' && h.cid ? h.cid : null,
        group: h.group === 'thirdParty' ? 'thirdParty' : 'gemini',
        resetEventId: typeof h.resetEventId === 'string' ? h.resetEventId : null,
        strategy: typeof h.strategy === 'string' ? h.strategy : 'unknown',
        ok: Boolean(h.ok),
        message: String(h.message || '').slice(0, 160),
      }))
  }

  base.lastScanAtMs = Number.isFinite(Number(raw.lastScanAtMs)) ? Number(raw.lastScanAtMs) : 0
  base.lastEvaluationAtMs = Number.isFinite(Number(raw.lastEvaluationAtMs)) ? Number(raw.lastEvaluationAtMs) : 0
  base.updatedAtMs = Number.isFinite(Number(raw.updatedAtMs)) ? Number(raw.updatedAtMs) : 0
  return base
}

export function readAutoResumeState({ dataDir } = {}) {
  const statePath = path.join(resolveAutoResumeDataDir(dataDir), STATE_FILE_NAME)
  try {
    if (!fs.existsSync(statePath)) return createDefaultAutoResumeState()
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'))
    return normalizeAutoResumeState(parsed)
  } catch {
    return createDefaultAutoResumeState()
  }
}

export function writeAutoResumeState(state, { dataDir } = {}) {
  const dir = resolveAutoResumeDataDir(dataDir)
  const statePath = path.join(dir, STATE_FILE_NAME)
  const normalized = normalizeAutoResumeState(state)
  normalized.updatedAtMs = Date.now()
  try {
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${statePath}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2), 'utf8')
    fs.renameSync(tmp, statePath)
  } catch {}
  return normalized
}

function inferGroupFromModelOrText(model, text) {
  const m = String(model || '').trim()
  const t = String(text || '').trim()
  if (/claude|gpt|3p|anthropic|openai/i.test(m)) return 'thirdParty'
  if (/gemini/i.test(m)) return 'gemini'
  if (/claude|gpt|anthropic|openai|third[\s-]*party/i.test(t)) return 'thirdParty'
  return 'gemini'
}

function extractEntryText(entry) {
  if (!entry || typeof entry !== 'object') return ''
  const parts = []
  if (typeof entry.content === 'string') parts.push(entry.content)
  if (typeof entry.message === 'string') parts.push(entry.message)
  if (typeof entry.error === 'string') {
    parts.push(entry.error)
  } else if (entry.error && typeof entry.error === 'object') {
    if (typeof entry.error.userErrorMessage === 'string') parts.push(entry.error.userErrorMessage)
    if (typeof entry.error.message === 'string') parts.push(entry.error.message)
    if (typeof entry.error.details === 'string') parts.push(entry.error.details)
    if (!parts.length) {
      try { parts.push(JSON.stringify(entry.error)) } catch {}
    }
  }
  return parts.join('\n')
}

export function scanQuotaStoppedTranscripts(appDataDir, nowMs = Date.now()) {
  const resolvedAppDir = resolveAppDataDir(appDataDir)
  const brainDir = path.join(resolvedAppDir, 'brain')
  let entries = []
  try {
    entries = fs.readdirSync(brainDir, { withFileTypes: true })
  } catch {
    return []
  }

  const tasks = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const cid = String(entry.name || '').trim()
    if (!cid) continue
    const transcriptPath = path.join(brainDir, cid, '.system_generated', 'logs', 'transcript.jsonl')
    let st
    try {
      st = fs.statSync(transcriptPath)
      if (!st.isFile()) continue
      if (nowMs - st.mtimeMs > TRANSCRIPT_SCAN_MAX_AGE_MS) continue
    } catch {
      continue
    }

    let content = ''
    try {
      content = fs.readFileSync(transcriptPath, 'utf8')
    } catch {
      continue
    }
    if (!content) continue

    const lines = content.split(/\r?\n/)
    let lastValid = null
    let lastModel = ''
    let lastTurnIdx = -1
    let lastValidIdx = -1

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i]?.trim()
      if (!rawLine) continue
      let rec
      try {
        rec = JSON.parse(rawLine)
      } catch {
        continue
      }
      if (!rec || typeof rec !== 'object' || !rec.type) continue
      lastValid = rec
      lastValidIdx = i
      if (rec.type === 'PLANNER_RESPONSE') {
        const m = String(rec.metadata?.model || rec.model || '').trim()
        if (m) lastModel = m
        lastTurnIdx = i
      } else if (rec.type === 'USER_INPUT') {
        lastTurnIdx = i
      }
    }

    if (!lastValid) continue
    if (lastValid.type !== 'ERROR_MESSAGE' && lastValid.type !== 'SYSTEM_MESSAGE') continue
    if (lastTurnIdx > lastValidIdx) continue

    const text = extractEntryText(lastValid)
    if (!QUOTA_REACHED_RE.test(text)) continue

    const parsedTs = lastValid.created_at ? Date.parse(lastValid.created_at) : NaN
    const stoppedAtMs = Number.isFinite(parsedTs) ? parsedTs : Math.round(st.mtimeMs)
    const group = inferGroupFromModelOrText(lastModel, text)

    tasks.push({
      taskKey: `cid:${cid}`,
      cid,
      group,
      source: 'transcript',
      stoppedAtMs,
      detectedAtMs: nowMs,
      status: 'pending',
      lastResetEventId: null,
      resumedAtMs: null,
      reason: 'individual quota reached',
    })
  }

  tasks.sort((a, b) => (b.stoppedAtMs || 0) - (a.stoppedAtMs || 0))
  return tasks
}

function makeResetEventId(groupKey, newResetTimeMs, nowMs, prevId) {
  const base = `wk_${groupKey}_${newResetTimeMs || nowMs}_${nowMs.toString(36)}`
  if (base !== prevId) return base
  return `${base}_${Math.random().toString(36).slice(2, 6)}`
}

export function evaluateWeeklyReset(quota, rawState, nowMs = Date.now()) {
  const state = normalizeAutoResumeState(rawState)
  const events = []

  if (!quota || !quota.ok) {
    state.lastEvaluationAtMs = nowMs
    return { state, resetTriggered: false, events }
  }

  for (const groupKey of ['gemini', 'thirdParty']) {
    const bucket = groupKey === 'gemini' ? quota.gemini?.weekly : quota.thirdParty?.weekly
    if (!bucket || bucket.remainingPct === null || bucket.remainingPct === undefined) continue
    const newRemainingPct = Number(bucket.remainingPct)
    if (!Number.isFinite(newRemainingPct)) continue

    const rawResetMs = bucket.resetTimeMs
    const newResetTimeMs = rawResetMs !== null && rawResetMs !== undefined && Number.isFinite(Number(rawResetMs))
      ? Number(rawResetMs)
      : null

    const prev = state.groups[groupKey]
    const prevRemainingPct = prev.lastRemainingPct !== null && Number.isFinite(Number(prev.lastRemainingPct))
      ? Number(prev.lastRemainingPct)
      : null
    const prevResetTimeMs = prev.lastResetTimeMs !== null && Number.isFinite(Number(prev.lastResetTimeMs))
      ? Number(prev.lastResetTimeMs)
      : 0
    const hadDepletedWeekly = Boolean(prev.hadDepletedWeekly)

    const condA = prevResetTimeMs > 0
      && ((newResetTimeMs !== null && newResetTimeMs > prevResetTimeMs + 60_000) || nowMs >= prevResetTimeMs)
      && newRemainingPct >= 50
      && prevRemainingPct !== null
      && newRemainingPct > prevRemainingPct

    const condB = ((prevRemainingPct !== null && prevRemainingPct <= 15) || hadDepletedWeekly === true)
      && newRemainingPct >= 80

    let currentWindowStartMs = null
    if (newResetTimeMs !== null && newResetTimeMs > nowMs) {
      currentWindowStartMs = newResetTimeMs - RESET_WINDOW_SPAN_MS
    } else if (prevResetTimeMs > 0 && nowMs >= prevResetTimeMs) {
      currentWindowStartMs = prevResetTimeMs
    }

    const hasPendingStoppedBeforeWindow = newRemainingPct >= 80
      && currentWindowStartMs !== null
      && state.tasks.some((t) => (
        t
        && t.status === 'pending'
        && (t.group || 'gemini') === groupKey
        && Number.isFinite(Number(t.stoppedAtMs))
        && Number(t.stoppedAtMs) < currentWindowStartMs
      ))

    const alreadyIssuedForWindow = Boolean(
      prev.lastResetEventId
      && (
        (prev.lastResetAtMs !== null && currentWindowStartMs !== null && prev.lastResetAtMs >= currentWindowStartMs)
        || (newResetTimeMs !== null && prevResetTimeMs > 0 && Math.abs(newResetTimeMs - prevResetTimeMs) <= 60_000)
      )
    )

    const condC = !condA && !condB && hasPendingStoppedBeforeWindow && !alreadyIssuedForWindow

    if (condA || condB || condC) {
      const resetEventId = makeResetEventId(groupKey, newResetTimeMs, nowMs, prev.lastResetEventId)
      const reason = condA ? 'reset_time_advanced' : (condB ? 'depleted_rebounded' : 'startup_recovery')
      prev.lastResetEventId = resetEventId
      prev.lastResetAtMs = nowMs
      prev.hadDepletedWeekly = newRemainingPct <= 15
      events.push({
        group: groupKey,
        resetEventId,
        reason,
        prevRemainingPct,
        newRemainingPct,
        prevResetTimeMs: prevResetTimeMs || null,
        newResetTimeMs,
      })
    } else if (newRemainingPct <= 15) {
      prev.hadDepletedWeekly = true
    }

    prev.lastRemainingPct = newRemainingPct
    if (newResetTimeMs !== null) {
      prev.lastResetTimeMs = newResetTimeMs
    }
  }

  state.lastEvaluationAtMs = nowMs
  return { state, resetTriggered: events.length > 0, events }
}

export function mergeScannedTasksIntoState(state, scannedTasks = [], nowMs = Date.now()) {
  const normalized = normalizeAutoResumeState(state)
  const byKey = new Map()
  for (const t of normalized.tasks) {
    byKey.set(t.taskKey, { ...t })
  }

  const activeScannedKeys = new Set()
  for (const st of scannedTasks) {
    if (!st || !st.taskKey) continue
    activeScannedKeys.add(st.taskKey)
    const existing = byKey.get(st.taskKey)
    if (existing) {
      const isNewStop = Number(st.stoppedAtMs) > Number(existing.stoppedAtMs || 0) + 1000
      if (isNewStop) {
        existing.status = 'pending'
        existing.stoppedAtMs = st.stoppedAtMs
        existing.detectedAtMs = nowMs
        existing.group = st.group || existing.group
      } else if (existing.status !== 'resumed') {
        existing.group = st.group || existing.group
        existing.detectedAtMs = existing.detectedAtMs || nowMs
      }
      if (st.cid) existing.cid = st.cid
    } else {
      byKey.set(st.taskKey, {
        taskKey: st.taskKey,
        cid: st.cid || null,
        group: st.group === 'thirdParty' ? 'thirdParty' : 'gemini',
        source: st.source || 'transcript',
        stoppedAtMs: Number(st.stoppedAtMs) || nowMs,
        detectedAtMs: nowMs,
        status: 'pending',
        lastResetEventId: null,
        resumedAtMs: null,
        reason: 'individual quota reached',
      })
    }
  }

  // Prune stale transcript tasks that are no longer stopped on disk and already resumed or >7d old
  const merged = []
  for (const t of byKey.values()) {
    if (t.source === 'transcript' && !activeScannedKeys.has(t.taskKey)) {
      if (t.status === 'pending' && nowMs - (t.stoppedAtMs || 0) < TRANSCRIPT_SCAN_MAX_AGE_MS) {
        // User likely replied in transcript -> mark resumed/resolved cleanly
        continue
      }
      if (nowMs - (t.detectedAtMs || t.stoppedAtMs || 0) > TRANSCRIPT_SCAN_MAX_AGE_MS) continue
    }
    merged.push(t)
  }

  merged.sort((a, b) => (b.stoppedAtMs || 0) - (a.stoppedAtMs || 0))
  normalized.tasks = merged.slice(0, 100)
  normalized.lastScanAtMs = nowMs
  return normalized
}

export function registerObservedTask(state, { taskKey, cid = null, group = 'gemini', source = 'cdp', nowMs = Date.now() } = {}) {
  const normalized = normalizeAutoResumeState(state)
  const key = String(taskKey || (cid ? `cid:${cid}` : '')).trim()
  if (!key) return normalized

  const existing = normalized.tasks.find((t) => t.taskKey === key)
  if (existing) {
    if (cid && !existing.cid) existing.cid = cid
    if (group === 'thirdParty' || group === 'gemini') existing.group = group
    if (existing.status !== 'pending') {
      // Only reopen if it had resumed earlier than 30s ago and error persists
      if (!existing.resumedAtMs || nowMs - existing.resumedAtMs > 30_000) {
        existing.status = 'pending'
        existing.stoppedAtMs = nowMs
      }
    }
    existing.detectedAtMs = nowMs
  } else {
    normalized.tasks.unshift({
      taskKey: key,
      cid: cid || null,
      group: group === 'thirdParty' ? 'thirdParty' : 'gemini',
      source,
      stoppedAtMs: nowMs,
      detectedAtMs: nowMs,
      status: 'pending',
      lastResetEventId: null,
      resumedAtMs: null,
      reason: 'individual quota reached',
    })
  }
  normalized.tasks = normalized.tasks.slice(0, 100)
  return normalized
}

export function canResumeTask(state, task, groupState, nowMs = Date.now()) {
  if (!task || task.status !== 'pending') return { ok: false, reason: 'not_pending' }
  const resetEventId = groupState?.lastResetEventId
  if (!resetEventId) return { ok: false, reason: 'no_reset_event' }

  const resetAtMs = Number(groupState?.lastResetAtMs) || 0
  if (resetAtMs > 0 && Number(task.stoppedAtMs || 0) > resetAtMs + 60_000) {
    return { ok: false, reason: 'stopped_after_reset' }
  }

  const dedupeKey = `${task.taskKey}::${resetEventId}`
  if (state.resumedKeys && state.resumedKeys[dedupeKey]) {
    return { ok: false, reason: 'already_resumed_for_reset' }
  }

  const count = Number(state.resetTriggerCounts?.[resetEventId] || 0)
  if (count >= MAX_RESUMES_PER_RESET) {
    return { ok: false, reason: 'max_resumes_per_reset_reached' }
  }

  const sessionKey = task.cid || task.taskKey
  const lastCooldownAt = Number(state.cooldownByCid?.[sessionKey] || 0)
  if (lastCooldownAt > 0 && nowMs - lastCooldownAt < AUTO_RESUME_COOLDOWN_MS) {
    return { ok: false, reason: 'session_cooldown_active' }
  }

  const inflightAt = Number(state.inflightDispatches?.[dedupeKey] || 0)
  if (inflightAt > 0 && nowMs - inflightAt < DISPATCH_LEASE_MS) {
    return { ok: false, reason: 'dispatch_in_progress' }
  }

  return { ok: true, resetEventId, dedupeKey, sessionKey }
}

export function markDispatchLease(state, task, resetEventId, nowMs = Date.now()) {
  const normalized = normalizeAutoResumeState(state)
  const dedupeKey = `${task.taskKey}::${resetEventId}`
  normalized.inflightDispatches[dedupeKey] = nowMs
  return normalized
}

export function acknowledgeAutoResume(state, {
  taskKey,
  cid = null,
  group = 'gemini',
  resetEventId,
  ok = true,
  strategy = 'unknown',
  message = '',
  nowMs = Date.now(),
} = {}) {
  const normalized = normalizeAutoResumeState(state)
  const key = String(taskKey || (cid ? `cid:${cid}` : '')).trim()
  const evId = String(resetEventId || '').trim()
  const dedupeKey = key && evId ? `${key}::${evId}` : ''

  if (dedupeKey && normalized.inflightDispatches[dedupeKey]) {
    delete normalized.inflightDispatches[dedupeKey]
  }

  const task = key ? normalized.tasks.find((t) => t.taskKey === key) : null
  const sessionKey = cid || task?.cid || key

  if (ok) {
    if (dedupeKey) normalized.resumedKeys[dedupeKey] = nowMs
    if (sessionKey) normalized.cooldownByCid[sessionKey] = nowMs
    if (evId) {
      normalized.resetTriggerCounts[evId] = (Number(normalized.resetTriggerCounts[evId]) || 0) + 1
    }
    if (task) {
      task.status = 'resumed'
      task.lastResetEventId = evId || task.lastResetEventId
      task.resumedAtMs = nowMs
    }
  } else if (sessionKey) {
    // Still apply cooldown on failed execution to avoid rapid retry storms
    normalized.cooldownByCid[sessionKey] = nowMs
  }

  const entry = {
    atMs: nowMs,
    at: new Date(nowMs).toISOString(),
    taskKey: key || 'unknown',
    cid: cid || task?.cid || null,
    group: group === 'thirdParty' || task?.group === 'thirdParty' ? 'thirdParty' : 'gemini',
    resetEventId: evId || null,
    strategy: String(strategy || 'unknown').slice(0, 32),
    ok: Boolean(ok),
    message: String(message || (ok ? '已自动续跑' : '续跑未成功')).slice(0, 160),
  }
  normalized.history.unshift(entry)
  normalized.history = normalized.history.slice(0, MAX_AUTO_RESUME_HISTORY)
  return normalized
}

export function getEligibleTasks(state, settings = {}, nowMs = Date.now()) {
  if (settings.autoResumeOnWeeklyReset === false) return []
  const eligible = []
  for (const task of state.tasks || []) {
    const g = task.group === 'thirdParty' ? 'thirdParty' : 'gemini'
    const groupState = state.groups?.[g]
    const check = canResumeTask(state, task, groupState, nowMs)
    if (check.ok) {
      eligible.push({
        taskKey: task.taskKey,
        cid: task.cid || null,
        group: g,
        source: task.source,
        stoppedAtMs: task.stoppedAtMs,
        resetEventId: check.resetEventId,
      })
    }
  }
  return eligible
}

export function buildAutoResumeSummary(state, settings = {}, nowMs = Date.now()) {
  const s = normalizeAutoResumeState(state)
  const enabled = settings.autoResumeOnWeeklyReset !== false
  const prompt = typeof settings.autoResumePrompt === 'string' && settings.autoResumePrompt.trim()
    ? settings.autoResumePrompt.trim()
    : DEFAULT_AUTO_RESUME_PROMPT
  const pendingTasks = (s.tasks || []).filter((t) => t.status === 'pending')
  const eligibleTasks = getEligibleTasks(s, { autoResumeOnWeeklyReset: enabled }, nowMs)
  return {
    ok: true,
    enabled,
    prompt,
    groups: {
      gemini: { ...s.groups.gemini },
      thirdParty: { ...s.groups.thirdParty },
    },
    pendingTasks: pendingTasks.map((t) => ({
      taskKey: t.taskKey,
      cid: t.cid,
      group: t.group,
      source: t.source,
      stoppedAtMs: t.stoppedAtMs,
      detectedAtMs: t.detectedAtMs,
      reason: t.reason,
    })),
    pendingCount: pendingTasks.length,
    eligibleTasks,
    eligibleCount: eligibleTasks.length,
    lastResetEventId: s.groups.gemini.lastResetEventId || s.groups.thirdParty.lastResetEventId || null,
    lastEvaluationAtMs: s.lastEvaluationAtMs || 0,
    lastScanAtMs: s.lastScanAtMs || 0,
    history: (s.history || []).slice(0, MAX_AUTO_RESUME_HISTORY),
  }
}

export function evaluateAndPersistWeeklyReset(quota, { dataDir, appDataDir, forceScan = false, nowMs = Date.now() } = {}) {
  let state = readAutoResumeState({ dataDir })
  if (forceScan || !state.lastScanAtMs || nowMs - state.lastScanAtMs > 15_000) {
    const scanned = scanQuotaStoppedTranscripts(appDataDir, nowMs)
    state = mergeScannedTasksIntoState(state, scanned, nowMs)
  }
  const evalRes = evaluateWeeklyReset(quota, state, nowMs)
  const saved = writeAutoResumeState(evalRes.state, { dataDir })
  return {
    state: saved,
    resetTriggered: evalRes.resetTriggered,
    events: evalRes.events,
  }
}
