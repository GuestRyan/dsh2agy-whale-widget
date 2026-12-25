import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  fetchAntigravityQuota,
  saveRendererQuotaSnapshot,
  readOverlaySettings,
  writeOverlaySettings,
  normalizeClickRefreshCooldownSec,
} from './antigravity-quota.mjs'
import { getTodayTokenUsage, formatTokenCount } from './antigravity-tokens.mjs'
import { ANTIGRAVITY_MODEL_PRICING, buildApiModelsPayload } from './antigravity-pricing.mjs'
import { buildEmbeddedWhaleWidgetScript } from './whale-client-adapter.mjs'
import {
  readAutoResumeState,
  writeAutoResumeState,
  scanQuotaStoppedTranscripts,
  mergeScannedTasksIntoState,
  evaluateWeeklyReset,
  registerObservedTask,
  canResumeTask,
  markDispatchLease,
  acknowledgeAutoResume,
  buildAutoResumeSummary,
} from './quota-auto-resume.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const PLUGIN_VERSION = '0.5.4.3'
const VERSION_LABEL = 'V0.5.4.3'

const DEFAULT_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh2agy-whale-widget')
const VALID_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

const PRESET_GROUPS = {
  duck: { id: 'duck', name: '小黄鸭', press: 'ya1', release: 'ya2', preset: true },
  fx1: { id: 'fx1', name: '音效1', press: 'd1', release: 'd2', preset: true },
}

const PRESET_FRAGMENTS = {
  ya1: { id: 'ya1', name: '小黄鸭·按下', preset: true, mime: 'audio/mpeg', media: 'Ya1.mp3' },
  ya2: { id: 'ya2', name: '小黄鸭·松开', preset: true, mime: 'audio/mpeg', media: 'Ya2.mp3' },
  d1: { id: 'd1', name: '音效1·按下', preset: true, mime: 'audio/mpeg', media: 'D1.mp3' },
  d2: { id: 'd2', name: '音效1·松开', preset: true, mime: 'audio/mpeg', media: 'D2.mp3' },
}

const SOUND_SETS = {
  duck: { press: 'Ya1.mp3', release: 'Ya2.mp3' },
  fx1: { press: 'D1.mp3', release: 'D2.mp3' },
}

const DEFAULT_BUBBLE_IMGS = [
  { id: 'bimg_money1', name: '攒钱', format: 'gif', media: 'bubble-money1.gif' },
  { id: 'bimg_petpet', name: '摸头', format: 'gif', media: 'bubble-petpet.gif' },
]

const PILOT_TERMINAL_STATES = new Set(['completed', 'failed', 'cancelled', 'aborted', 'error', 'stopped', 'ended'])
const PILOT_ACTIVE_STATES = new Set(['queued', 'running', 'started', 'dispatched', 'streaming', 'switching', 'in_progress', 'waiting', 'pending'])
const PILOT_HINT_FRESH_MS = 2 * 60 * 1000 // 仅限制缺少 runs 快照时的索引提示；活跃快照不按时间淘汰
const CONVERSATION_ID_RE = /^[A-Za-z0-9_-]{6,80}$/
const ACTIVE_MODEL_TAIL_BYTES = 65536
const activeModelCache = new Map()

export function readConversationActiveModel({ cid, appDataDir } = {}) {
  const safeCid = String(cid == null ? '' : cid).trim()
  if (!CONVERSATION_ID_RE.test(safeCid)) {
    return { ok: true, found: false, model: '', planModel: '', workModel: '', phase: '', mtimeMs: 0 }
  }
  const baseDir = appDataDir && String(appDataDir).trim()
    ? path.resolve(String(appDataDir).trim())
    : (process.env.ANTIGRAVITY_APP_DATA_DIR && String(process.env.ANTIGRAVITY_APP_DATA_DIR).trim()
      ? path.resolve(String(process.env.ANTIGRAVITY_APP_DATA_DIR).trim())
      : path.join(os.homedir(), '.gemini', 'antigravity'))
  const logPath = path.join(baseDir, 'brain', safeCid, '.system_generated', 'logs', 'transcript.jsonl')
  let stat
  try {
    stat = fs.statSync(logPath)
  } catch {
    return { ok: true, found: false, cid: safeCid, model: '', planModel: '', workModel: '', phase: '', mtimeMs: 0 }
  }
  const cached = activeModelCache.get(logPath)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.payload
  }

  let text = ''
  let fd = null
  try {
    const readLen = Math.min(stat.size, ACTIVE_MODEL_TAIL_BYTES)
    const startOffset = Math.max(0, stat.size - readLen)
    fd = fs.openSync(logPath, 'r')
    const buf = Buffer.allocUnsafe(readLen)
    const bytesRead = fs.readSync(fd, buf, 0, readLen, startOffset)
    text = buf.subarray(0, bytesRead).toString('utf8')
    if (startOffset > 0) {
      const nl = text.indexOf('\n')
      text = nl >= 0 ? text.slice(nl + 1) : ''
    }
  } catch {
    return { ok: true, found: false, cid: safeCid, model: '', planModel: '', workModel: '', phase: '', mtimeMs: stat.mtimeMs }
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch {}
    }
  }

  const lines = text.split(/\r?\n/)
  const entries = []
  let lastUserIdx = -1
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let rec
    try { rec = JSON.parse(trimmed) } catch { continue }
    if (!rec || typeof rec !== 'object') continue
    if (rec.type === 'USER_INPUT') lastUserIdx = entries.length
    entries.push(rec)
  }

  const slice = lastUserIdx >= 0 ? entries.slice(lastUserIdx + 1) : entries
  const seq = []
  let latestModel = ''
  for (const rec of slice) {
    const m = String(rec.model || rec.metadata?.model || '').trim()
    if (!m) continue
    latestModel = m
    if (!seq.length || seq[seq.length - 1] !== m) seq.push(m)
  }

  let planModel = ''
  let workModel = ''
  let phase = ''
  if (seq.length === 1) {
    planModel = seq[0]
    phase = 'plan'
  } else if (seq.length >= 2) {
    planModel = seq[0]
    for (let i = seq.length - 1; i >= 1; i--) {
      if (seq[i] !== planModel) { workModel = seq[i]; break }
    }
    phase = workModel && latestModel === workModel ? 'work' : 'plan'
  }

  const payload = {
    ok: true,
    found: true,
    cid: safeCid,
    model: latestModel,
    planModel,
    workModel,
    phase,
    mtimeMs: stat.mtimeMs,
  }
  activeModelCache.set(logPath, { mtimeMs: stat.mtimeMs, size: stat.size, payload })
  if (activeModelCache.size > 32) {
    const oldest = activeModelCache.keys().next().value
    if (oldest) activeModelCache.delete(oldest)
  }
  return payload
}

function isPidAlive(pid) {
  const num = Number(pid)
  if (!Number.isInteger(num) || num <= 0) return false
  try {
    process.kill(num, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

export function resolvePilotHomeDir(overrideDir) {
  if (overrideDir && String(overrideDir).trim()) return path.resolve(String(overrideDir).trim())
  const envDir = String(process.env.AGY_DSH_PILOT_HOME || '').trim()
  return envDir ? path.resolve(envDir) : path.join(os.homedir(), '.agy-dsh-pilot')
}

const DEFAULT_GEMLATCH_RUNS_FILE = path.join('D:', 'Code', 'tools', 'GemLatch', 'bridge', 'runs.json')

function readGemLatchExcludedRunIds(gemlatchRunsFile) {
  const excluded = new Set()
  const target = gemlatchRunsFile !== undefined
    ? String(gemlatchRunsFile || '').trim()
    : String(process.env.GEMLATCH_BRIDGE_RUNS_FILE || DEFAULT_GEMLATCH_RUNS_FILE).trim()
  if (!target) return excluded
  try {
    if (!fs.existsSync(target)) return excluded
    const doc = JSON.parse(fs.readFileSync(target, 'utf8'))
    if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
      for (const [key, val] of Object.entries(doc)) {
        const id = String(val?.run_id || key || '').trim()
        if (id) excluded.add(id)
      }
    }
  } catch {}
  return excluded
}

function isGeminiDispatchedRun(runId, doc, excludedRunIds) {
  if (runId && excludedRunIds && excludedRunIds.has(runId)) return true
  if (!doc || typeof doc !== 'object') return false
  const src = String(doc.source || doc.origin || doc.dispatcher || '').trim().toLowerCase()
  if (src === 'gemini' || src === 'gemlatch') return true
  const title = String(doc.title || '').trim()
  if (title.startsWith('Gemini委派-')) return true
  return false
}

export function readPilotDispatchStatus({ selectedRole = 'default', catSkinAvailable = true, linkedSkinAutoSwitch = true, pilotHome = resolvePilotHomeDir(), gemlatchRunsFile } = {}) {
  const allowLinkedSwitch = linkedSkinAutoSwitch !== false
  const empty = {
    ok: true,
    active: false,
    activeCount: 0,
    activeRunIds: [],
    selectedRole,
    linkedSkinAutoSwitch: allowLinkedSwitch,
    overrideRoleId: null,
    overrideUrl: null,
    updatedAtMs: Date.now(),
  }

  let runtime = null
  try {
    const runtimePath = path.join(pilotHome, 'runtime.json')
    if (fs.existsSync(runtimePath)) runtime = JSON.parse(fs.readFileSync(runtimePath, 'utf8'))
  } catch {}
  const runtimePid = Number(runtime?.pid)
  const runtimePidKnown = Number.isInteger(runtimePid) && runtimePid > 0
  const runtimeAlive = runtimePidKnown ? isPidAlive(runtimePid) : false
  // 只有确认 DSH 主进程已经退出，才把遗留的运行快照视为孤儿；runtime.json 缺失时仍以 runs 为准。
  if (runtimePidKnown && !runtimeAlive) return empty

  const excludedRunIds = readGemLatchExcludedRunIds(gemlatchRunsFile)
  const runsDir = path.join(pilotHome, 'runs')
  const readRunSnapshot = (runId) => {
    try {
      const p = path.join(runsDir, `${runId}.json`)
      if (!fs.existsSync(p)) return { exists: false, state: '', doc: null }
      const doc = JSON.parse(fs.readFileSync(p, 'utf8'))
      return { exists: true, state: String(doc?.state || '').trim().toLowerCase(), doc }
    } catch {
      return { exists: false, state: '', doc: null }
    }
  }

  const activeIds = new Set()
  // runs/*.json 是 runner 为每个任务写入的快照。不能按 mtime 淘汰：长时间运行的合法任务可以数小时不更新快照；
  // 也不能因 runtime 缺失、active-runs.pid 指向已退出的短命 mcp-server 子进程而跳过扫描。
  // 仅计入 agy 派发的任务，排除 GemLatch / Gemini 桥接派发的任务。
  if (fs.existsSync(runsDir)) {
    let names = []
    try { names = fs.readdirSync(runsDir) } catch {}
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const doc = JSON.parse(fs.readFileSync(path.join(runsDir, name), 'utf8'))
        const st = String(doc?.state || '').trim().toLowerCase()
        if (!PILOT_ACTIVE_STATES.has(st)) continue
        const rid = String(doc?.run_id || doc?.id || name.slice(0, -5)).trim()
        if (!rid || isGeminiDispatchedRun(rid, doc, excludedRunIds)) continue
        activeIds.add(rid)
      } catch { /* 单个快照损坏不能阻断其余任务扫描 */ }
    }
  }

  // active-runs.json 是索引提示；其中的 pid 可能是写索引的短命 mcp-server，不能作为有效性门槛。
  let activeCountHint = 0
  try {
    const activeRunsPath = path.join(pilotHome, 'active-runs.json')
    if (fs.existsSync(activeRunsPath)) {
      const stat = fs.statSync(activeRunsPath)
      const doc = JSON.parse(fs.readFileSync(activeRunsPath, 'utf8'))
      const updatedAtMs = Number(doc?.updatedAtMs)
      const updatedAt = Number.isFinite(updatedAtMs) && updatedAtMs > 0 ? updatedAtMs : stat.mtimeMs
      // 仅用于列表里尚无对应快照的瞬时占位，避免陈旧的空列表/缺失快照长期锁住皮肤。
      const hintFresh = Date.now() - updatedAt <= PILOT_HINT_FRESH_MS
      const list = Array.isArray(doc?.activeRunIds) ? doc.activeRunIds : []
      for (const rawId of list) {
        const id = String(rawId || '').trim()
        if (!id || activeIds.has(id) || excludedRunIds.has(id)) continue
        const snap = readRunSnapshot(id)
        if (snap.exists) {
          if (PILOT_ACTIVE_STATES.has(snap.state) && !isGeminiDispatchedRun(id, snap.doc, excludedRunIds)) activeIds.add(id)
          continue
        }
        if (hintFresh) activeIds.add(id)
      }
      if (activeIds.size === 0 && Number(doc?.activeCount) > 0 && list.length === 0 && hintFresh) {
        activeCountHint = Math.floor(Number(doc.activeCount))
      }
    }
  } catch {}

  const activeCount = activeIds.size > 0 ? activeIds.size : activeCountHint
  const active = activeCount > 0
  const overrideRoleId = active && allowLinkedSwitch && selectedRole === 'default' && catSkinAvailable ? 'cat_ride_jiang' : null
  return {
    ok: true,
    active,
    activeCount,
    activeRunIds: [...activeIds],
    selectedRole,
    linkedSkinAutoSwitch: allowLinkedSwitch,
    overrideRoleId,
    overrideUrl: overrideRoleId ? '/dsh-whale/role-image.png?id=cat_ride_jiang' : null,
    updatedAtMs: Date.now(),
  }
}

export function resolveDataDir(overrideDir) {
  if (overrideDir && String(overrideDir).trim()) return path.resolve(String(overrideDir).trim())
  const envDir = String(process.env.AGY_WHALE_DATA_DIR || '').trim()
  return envDir ? path.resolve(envDir) : DEFAULT_DATA_DIR
}

export function maskPath(input, dataDir = resolveDataDir()) {
  let s = String(input == null ? '' : input)
  try {
    if (dataDir) {
      s = s.split(dataDir).join('%AGY_WHALE_DATA_DIR%')
      s = s.split(String(dataDir).replace(/\\/g, '/')).join('%AGY_WHALE_DATA_DIR%')
    }
    const home = os.homedir()
    if (home) {
      s = s.split(home).join('%USERPROFILE%')
      s = s.split(home.replace(/\\/g, '/')).join('%USERPROFILE%')
    }
    s = s.replace(/[A-Za-z]:\\Users\\[^\\/]+/g, '%USERPROFILE%')
    s = s.replace(/\/(Users|home)\/[^\/]+/g, '%USERPROFILE%')
  } catch {}
  return s
}

function resolveMediaFile(relName) {
  const candidates = [
    path.join(PLUGIN_ROOT, 'assets', 'media', relName),
  ]
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p
    } catch {}
  }
  return ''
}

function resolveDefaultSkinFile() {
  const candidates = [
    path.join(PLUGIN_ROOT, 'assets', 'skins', 'default.png'),
  ]
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p
    } catch {}
  }
  return ''
}

const WHALE_EXPRESSION_FRAMES = new Set(['idle', 'eat', 'wait', 'xd', 'grin'])

function resolveExpressionFrame(raw) {
  const frame = String(raw == null ? '' : raw).trim().toLowerCase()
  return WHALE_EXPRESSION_FRAMES.has(frame) ? frame : ''
}

function resolveRoleDefaultSkinFile(roleId, dataDir) {
  const id = String(roleId || '').trim()
  if (!id || id === 'default') return resolveDefaultSkinFile()
  if (!VALID_ID_RE.test(id)) return ''
  const candidates = [
    path.join(dataDir || '', 'roles', `${id}.png`),
    path.join(dataDir || '', 'roles', `${id}.gif`),
    path.join(PLUGIN_ROOT, 'assets', 'skins', `${id}.png`),
    path.join(PLUGIN_ROOT, 'assets', 'skins', `${id}.gif`),
  ]
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p
    } catch {}
  }
  return ''
}

function resolveFrameSkinFile(frame, dataDir, roleId = 'default') {
  const safe = resolveExpressionFrame(frame)
  let id = String(roleId || '').trim()
  if (!id || id === 'default') id = 'default'
  else if (!VALID_ID_RE.test(id)) return ''
  if (!safe || safe === 'idle') return resolveRoleDefaultSkinFile(id, dataDir)
  const relName = `${id}_${safe}.png`
  const candidates = [
    path.join(dataDir || '', 'roles', relName),
    path.join(PLUGIN_ROOT, 'assets', 'skins', relName),
  ]
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p
    } catch {}
  }
  return resolveRoleDefaultSkinFile(id, dataDir)
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, filePath)
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function sha256File(filePath) {
  try {
    if (!fs.existsSync(filePath)) return ''
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase()
  } catch {
    return ''
  }
}

function ensureBundledSkins(dataDir) {
  const skinsDir = path.join(PLUGIN_ROOT, 'assets', 'skins')
  const bundledIndexPath = path.join(skinsDir, 'roles.json')
  if (!fs.existsSync(bundledIndexPath)) return

  const targetDir = path.join(dataDir, 'roles')
  try {
    fs.mkdirSync(targetDir, { recursive: true })
  } catch {
    return
  }

  const bundled = readJsonSafe(bundledIndexPath, null)
  const bundledRoles = Array.isArray(bundled?.roles) ? bundled.roles : []
  if (!bundledRoles.length) return

  for (const role of bundledRoles) {
    if (!role || !role.id || role.id === 'default') continue
    if (!VALID_ID_RE.test(role.id)) continue
    const ext = role.format === 'gif' ? 'gif' : 'png'
    const fileName = `${role.id}.${ext}`
    const srcImg = path.join(skinsDir, fileName)
    const dstImg = path.join(targetDir, fileName)
    try {
      if (fs.existsSync(srcImg) && !fs.existsSync(dstImg)) {
        fs.copyFileSync(srcImg, dstImg)
      }
    } catch {}
  }

  const targetIndexPath = path.join(targetDir, 'roles.json')
  const existing = readJsonSafe(targetIndexPath, null)
  const cur = existing && Array.isArray(existing.roles) ? existing : { version: 1, roles: [] }

  let changed = !fs.existsSync(targetIndexPath)

  // Migrate old default role name '小鲸鱼' -> '默认'
  for (const r of cur.roles) {
    if (r && r.id === 'default' && (!r.name || r.name === '小鲸鱼')) {
      r.name = '默认'
      changed = true
    }
  }

  // Ensure bundled roles (default, cat_ride_jiang, yo, etc.) exist in target roles.json
  for (const role of bundledRoles) {
    if (!role || !role.id) continue
    if (!cur.roles.some((r) => r && r.id === role.id)) {
      cur.roles.push({ ...role })
      changed = true
    }
  }

  // Remove deprecated bundled skin 'whale_classic' for copyright hygiene
  const removedIds = ['whale_classic']
  let removedDeprecated = false
  for (const depId of removedIds) {
    for (const ext of ['png', 'gif']) {
      const depPath = path.join(targetDir, `${depId}.${ext}`)
      if (fs.existsSync(depPath)) {
        try {
          fs.unlinkSync(depPath)
          removedDeprecated = true
        } catch {}
      }
    }
    const beforeDepLen = cur.roles.length
    cur.roles = cur.roles.filter((r) => r && r.id !== depId)
    if (cur.roles.length !== beforeDepLen) {
      changed = true
      removedDeprecated = true
    }
  }

  // Remove legacy duplicate role_mvy4qtqb_bchpn3 once default.png is jwc
  const legacyId = 'role_mvy4qtqb_bchpn3'
  const bundledDefaultHash = sha256File(path.join(skinsDir, 'default.png'))
  const legacyImgPath = path.join(targetDir, `${legacyId}.png`)
  const legacyHash = sha256File(legacyImgPath)
  const shouldRemoveLegacy = !legacyHash || (bundledDefaultHash && legacyHash === bundledDefaultHash)
  let removedLegacy = false

  if (shouldRemoveLegacy) {
    if (legacyHash && fs.existsSync(legacyImgPath)) {
      try {
        fs.unlinkSync(legacyImgPath)
      } catch {}
    }
    const beforeLen = cur.roles.length
    cur.roles = cur.roles.filter((r) => r && r.id !== legacyId)
    if (cur.roles.length !== beforeLen) {
      changed = true
      removedLegacy = true
    } else if (legacyHash) {
      removedLegacy = true
    }
  }

  if (changed) {
    try {
      writeJsonAtomic(targetIndexPath, { version: 1, roles: cur.roles })
    } catch {}
  }

  if (removedLegacy || removedDeprecated) {
    const prefsPath = path.join(dataDir, 'prefs.json')
    const prefs = readJsonSafe(prefsPath, null)
    if (prefs && (prefs.selectedRole === legacyId || removedIds.includes(prefs.selectedRole))) {
      try {
        writeJsonAtomic(prefsPath, { ...prefs, selectedRole: 'default' })
      } catch {}
    }
  }
}

function normalizePathname(rawPathname) {
  const s = String(rawPathname || '')
  if (s.startsWith('/agy-whale/')) {
    return `/dsh-whale/${s.slice('/agy-whale/'.length)}`
  }
  return s
}

function defaultSizeConfig() {
  return {
    scale: 1,
    sound: true,
    vol: 0.9,
    soundSet: 'duck',
    usageMode: 'antigravity',
    bubbleOn: true,
    pressOn: true,
    turnCostOn: false,
    turnCostCloseMs: 5000,
    scrollGapOn: false,
    scrollGapPx: 17,
    menuBtnHide: false,
  }
}

function defaultBubbleConfig() {
  return {
    v: 1,
    items: [
      {
        kind: 'custom',
        modules: [
          { type: 'text', text: 'Gemini 5h / 周额度', size: 8, bold: true, rgb: '', ul: false, italic: false, color: '' },
          { type: 'balance', size: 18, rgb: 'indigo', color: '', tpl: '{balance}', bgRgb: '', bg: '', fontFamily: '', bold: true },
          { type: 'today', size: 4, color: '#9fb0d9', tpl: '今日已用 {today}' },
        ],
      },
    ],
    lib: [],
    tapAdvance: false,
  }
}

function waitDefaultLines(kind) {
  const isApproval = kind === 'approval'
  return [
    { type: 'session', size: 10, bold: true, tpl: '[ {session} ]', len: 5, rgb: 'champagne', color: '' },
    { type: 'text', text: isApproval ? '正在等待授权' : '正在等待回答', size: 7, bold: true, bgRgb: '', bg: '', rgb: 'indigo', color: '' },
  ]
}

function defaultUsageSettings() {
  return {
    taskEnd: { on: true, sel: 'preset:duck:press' },
    subagent: { mute: true },
    wait: { charClose: false },
    events: {
      press: { vol: 1 },
      turnCost: { vol: 1, volSet: false, bubbleOn: true },
      question: { on: true, soundOn: false, sel: 'preset:duck:press', vol: 1, autoClose: true, ttlSec: 180, bubbleOn: true, lines: waitDefaultLines('question') },
      approval: { on: true, soundOn: false, sel: 'preset:fx1:press', vol: 1, autoClose: true, ttlSec: 180, bubbleOn: true, lines: waitDefaultLines('approval') },
    },
    alert: {
      on: false,
      below: 10,
      msg: 'Gemini 额度提示: 当前剩余 {below}%',
      lines: [
        { type: 'text', text: 'Gemini 额度偏低', size: 6, bold: true },
        { type: 'text', text: '剩余 {below}%', size: 6, bold: true, rgb: 'rouge', color: '' },
      ],
      autoClose: true,
      ttlSec: 6,
    },
    budget: {
      on: false,
      amount: 1000000,
      msg: '今日已用 Token 已达提示值 {amount}',
      lines: [
        { type: 'text', text: '今日 Token 已达', size: 6, bold: true },
        { type: 'text', text: '{amount}', size: 7, bold: true, rgb: 'rouge', color: '' },
      ],
      autoClose: true,
      ttlSec: 6,
    },
    turnCost: {
      lines: [
        { type: 'text', text: '今日 Token 消耗:', size: 8, bold: true },
        { type: 'today', size: 4, tpl: '今日已用 {today}', bold: true, rgb: 'indigo', color: '' },
      ],
    },
    models: {},
  }
}

const FRAME_SVG_TAGS = ['path', 'ellipse', 'circle', 'rect', 'polygon', 'polyline', 'g']
const FRAME_SVG_ATTRS = [
  'd', 'points', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height',
  'fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linejoin',
  'stroke-linecap', 'transform', 'opacity', 'fill-opacity', 'stroke-opacity',
]

function frameColorOk(v, def) {
  const s = String(v == null ? '' : v).trim()
  if (/^#[0-9a-fA-F]{3}$/.test(s) || /^#[0-9a-fA-F]{6}$/.test(s)) return s
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/.test(s)) return s
  if (s === 'transparent' || s === 'none') return s
  return def
}

function frameNumIn(v, def, min, max) {
  const n = Number(v)
  let x = Number.isFinite(n) ? n : def
  if (typeof min === 'number' && x < min) x = min
  if (typeof max === 'number' && x > max) x = max
  return Math.round(x * 1000) / 1000
}

function frameSvgSanitize(code) {
  let s = String(code == null ? '' : code).slice(0, 8000)
  if (!s) return ''
  s = s.replace(/<\s*(script|foreignObject|style|iframe|image|use|animate|set)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
  s = s.replace(/<\s*(script|foreignObject|style|iframe|image|use|animate|set)\b[^>]*\/?>/gi, '')
  s = s.replace(/<\s*\/?\s*([A-Za-z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)\/?>/g, (m0, tag, attrs) => {
    const t = String(tag)
    if (!FRAME_SVG_TAGS.includes(t)) return ''
    const closing = /^<\s*\//.test(m0)
    const selfClose = /\/\s*>$/.test(m0)
    let out = '<' + (closing ? '/' : '') + t
    if (!closing) {
      const re = /([A-Za-z][\w:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g
      let m
      while ((m = re.exec(attrs))) {
        const name = String(m[1]).toLowerCase()
        const val = String(m[3] !== undefined ? m[3] : m[4])
        if (!FRAME_SVG_ATTRS.includes(name)) continue
        if (/javascript:|url\s*\(|expression\s*\(/i.test(val)) continue
        if (/[<>]/.test(val)) continue
        out += ` ${name}="${val.replace(/"/g, '&quot;')}"`
      }
    }
    return out + (selfClose && !closing ? '/>' : '>')
  })
  return s.replace(/[^<>]+(?=<|$)/g, '')
}

function frameSanitizeOne(raw, idx) {
  const s = raw && typeof raw === 'object' ? raw : {}
  let id = String(s.id == null ? '' : s.id).trim().slice(0, 64)
  if (!id) id = `frame_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  const slotsIn = s.slots && typeof s.slots === 'object' ? s.slots : {}
  const slot = (kind) => {
    const d = slotsIn[kind] && typeof slotsIn[kind] === 'object' ? slotsIn[kind] : {}
    const paint = d.paint && typeof d.paint === 'object' ? d.paint : {}
    const out = {
      dx: frameNumIn(d.dx, 0, -1026, 1026),
      dy: frameNumIn(d.dy, 0, -700, 700),
      scale: frameNumIn(d.scale, 1, 0.2, 4),
      kind: d.kind === 'image' ? 'image' : 'svg',
      svgPreset: ['classic', 'roundrect', 'zigzag', 'custom'].includes(String(d.svgPreset)) ? String(d.svgPreset) : 'classic',
      svgCode: frameSvgSanitize(d.svgCode),
      imgId: String(d.imgId == null ? '' : d.imgId).slice(0, 64),
      imgScale: frameNumIn(d.imgScale, 1, 0.1, 6),
      imgOpacity: frameNumIn(d.imgOpacity, 1, 0, 1),
      paint: {
        bgOn: paint.bgOn === undefined ? true : paint.bgOn !== false,
        bg: frameColorOk(paint.bg, '#FFFFFF'),
        bgAlpha: frameNumIn(paint.bgAlpha, 1, 0, 1),
        lineOn: paint.lineOn === undefined ? true : paint.lineOn !== false,
        line: frameColorOk(paint.line, '#203170'),
        lineW: frameNumIn(paint.lineW, 18, 0, 120),
        lineAlpha: frameNumIn(paint.lineAlpha, 1, 0, 1),
        dashOn: paint.dashOn === true,
        dash: /^[0-9][0-9.,\s]*$/.test(String(paint.dash == null ? '' : paint.dash).trim()) ? String(paint.dash).trim().slice(0, 40) : '0',
        cap: ['butt', 'square', 'round'].includes(String(paint.cap)) ? String(paint.cap) : 'round',
        join: ['miter', 'bevel', 'round'].includes(String(paint.join)) ? String(paint.join) : 'round',
      },
    }
    if (kind === 'small1' || kind === 'small2') out.on = d.on === undefined ? true : d.on !== false
    return out
  }
  const safe = s.safe && typeof s.safe === 'object' ? s.safe : {}
  const w = frameNumIn(safe.w, 646, 40, 1026)
  const h = frameNumIn(safe.h, 400, 40, 700)
  return {
    id,
    name: String(s.name == null ? '' : s.name).trim().slice(0, 24) || `泡泡框${idx + 1}`,
    builtin: s.builtin === true,
    pinned: Math.round(frameNumIn(s.pinned, 0, 0, 9999)),
    createdAt: Math.round(frameNumIn(s.createdAt, Date.now(), 0, 1e15)),
    textColor: frameColorOk(s.textColor, ''),
    safe: { x: frameNumIn(safe.x, 190, 0, 1026 - w), y: frameNumIn(safe.y, 90, 0, 700 - h), w, h },
    slots: { big: slot('big'), small1: slot('small1'), small2: slot('small2') },
  }
}

function framesSanitize(list, defId) {
  const arr = Array.isArray(list) ? list.slice(0, 50) : []
  const out = []
  for (let i = 0; i < arr.length; i++) {
    const f = frameSanitizeOne(arr[i], i)
    if (f.id === 'frame_classic') continue
    out.push(f)
  }
  let def = String(defId == null ? '' : defId).slice(0, 64)
  if (!out.some((x) => x.id === def)) def = 'frame_classic'
  return { frames: out, defaultFrameId: def }
}

function itemsSanitizeFrames(items) {
  const list = Array.isArray(items) ? items : []
  const cleanOne = (obj) => {
    if (!obj || typeof obj !== 'object') return obj
    if (typeof obj.frameId === 'string') obj.frameId = obj.frameId.slice(0, 64)
    else delete obj.frameId
    const ov = obj.frameOverride
    if (ov && typeof ov === 'object') {
      const keep = {}
      for (const slot of ['big', 'small1', 'small2']) {
        const raw = ov[slot]
        if (!raw || typeof raw !== 'object') continue
        const p = {}
        for (const k of ['bgOn', 'bg', 'bgAlpha', 'lineOn', 'line', 'lineW', 'lineAlpha', 'dashOn', 'dash', 'cap', 'join']) {
          if (Object.prototype.hasOwnProperty.call(raw, k)) p[k] = raw[k]
        }
        const norm = frameSanitizeOne({ slots: { [slot]: { paint: p } } }, 0).slots[slot].paint
        const only = {}
        for (const k of Object.keys(p)) {
          if (Object.prototype.hasOwnProperty.call(norm, k)) only[k] = norm[k]
        }
        keep[slot] = only
      }
      if (Object.keys(keep).length) obj.frameOverride = keep
      else delete obj.frameOverride
    } else {
      delete obj.frameOverride
    }
    return obj
  }
  for (const it of list) {
    if (!it || typeof it !== 'object') continue
    cleanOne(it)
    if (it.kind === 'choice' && Array.isArray(it.options)) {
      for (const o of it.options) {
        if (o) {
          cleanOne(o)
          if (o.item) cleanOne(o.item)
        }
      }
    }
  }
  return list
}

function jsonReply(payload, status = 200) {
  return {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
    isBinary: false,
    bodyText: JSON.stringify(payload),
    bodyBase64: '',
  }
}

function binaryReply(buf, contentType, status = 200) {
  return {
    status,
    headers: {
      'content-type': contentType,
      'cache-control': 'no-store',
      'content-length': String(buf.length),
    },
    isBinary: true,
    bodyText: '',
    bodyBase64: buf.toString('base64'),
  }
}

function textReply(text, status = 404) {
  return {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
    isBinary: false,
    bodyText: String(text),
    bodyBase64: '',
  }
}

/**
 * Create a 100% standalone Antigravity Whale host instance.
 */
let embeddedWidgetScriptCache = ''

export async function createWhaleHost(options = {}) {
  const dataDir = resolveDataDir(options.dataDir || options.dshHome)
  const appDataDir = options.appDataDir ? path.resolve(String(options.appDataDir)) : undefined
  fs.mkdirSync(dataDir, { recursive: true })
  ensureBundledSkins(dataDir)

  const rolesDir = path.join(dataDir, 'roles')
  const rolesIndexPath = path.join(rolesDir, 'roles.json')
  const prefsPath = path.join(dataDir, 'prefs.json')
  const sizePath = path.join(dataDir, 'size.json')
  const bubblePath = path.join(dataDir, 'bubble.json')
  const usageSettingsPath = path.join(dataDir, 'usage-settings.json')
  const audioDir = path.join(dataDir, 'audio')
  const audioIndexPath = path.join(audioDir, 'audio.json')
  const bubbleImgDir = path.join(dataDir, 'bubble-imgs')
  const bubbleImgIndexPath = path.join(bubbleImgDir, 'bubble-imgs.json')

  let overlayStatusProvider = null
  let overlayConfigChangeHandler = null
  let autoResumeTriggerHandler = null

  function defaultRolesIndex() {
    return {
      version: 1,
      roles: [{ id: 'default', name: '默认', pinnedAt: 1, createdAt: 0 }],
    }
  }

  function readRolesIndex() {
    const parsed = readJsonSafe(rolesIndexPath, null)
    if (parsed && Array.isArray(parsed.roles)) {
      if (!parsed.roles.some((r) => r && r.id === 'default')) {
        parsed.roles.unshift(defaultRolesIndex().roles[0])
      }
      return parsed
    }
    return defaultRolesIndex()
  }

  function writeRolesIndex(index) {
    writeJsonAtomic(rolesIndexPath, { version: 1, roles: Array.isArray(index?.roles) ? index.roles : [] })
  }

  function sortRoles(roles) {
    return roles.slice().sort((a, b) => {
      const ap = a.pinnedAt && a.pinnedAt > 0 ? a.pinnedAt : 0
      const bp = b.pinnedAt && b.pinnedAt > 0 ? b.pinnedAt : 0
      if (ap && bp) return bp - ap
      if (ap) return -1
      if (bp) return 1
      return (b.createdAt || 0) - (a.createdAt || 0)
    })
  }

  function roleImageFilePath(id, fmt) {
    if (!VALID_ID_RE.test(id) || id === 'default') return ''
    const ext = fmt === 'gif' ? 'gif' : 'png'
    const p = path.join(rolesDir, `${id}.${ext}`)
    if (fs.existsSync(p)) return p
    const altExt = ext === 'gif' ? 'png' : 'gif'
    const alt = path.join(rolesDir, `${id}.${altExt}`)
    return fs.existsSync(alt) ? alt : ''
  }

  function readPrefs() {
    const parsed = readJsonSafe(prefsPath, null)
    const rawRole = typeof parsed?.selectedRole === 'string' ? parsed.selectedRole.trim() : ''
    const rawUnit = typeof parsed?.tokenUnit === 'string' ? parsed.tokenUnit.trim().toLowerCase() : ''
    return {
      selectedRole: rawRole || 'default',
      tokenUnit: rawUnit === 'en' ? 'en' : 'zh',
    }
  }

  function writePrefs(patch = {}) {
    const cur = readPrefs()
    const nextRole = typeof patch.selectedRole === 'string' && patch.selectedRole.trim()
      ? patch.selectedRole.trim()
      : cur.selectedRole
    const nextUnit = patch.tokenUnit === 'en'
      ? 'en'
      : (patch.tokenUnit === 'zh' ? 'zh' : cur.tokenUnit)
    const next = {
      selectedRole: nextRole,
      tokenUnit: nextUnit,
    }
    writeJsonAtomic(prefsPath, next)
    return next
  }

  function getSelectedRole() {
    const prefs = readPrefs()
    const id = prefs.selectedRole
    if (!id || id === 'default' || id === 'whale_classic' || !VALID_ID_RE.test(id)) return 'default'
    const idx = readRolesIndex()
    const role = idx.roles.find((r) => r && r.id === id)
    if (!role) return 'default'
    const imgPath = roleImageFilePath(id, role.format)
    return imgPath ? id : 'default'
  }

  function getPilotDispatchStatus() {
    const selectedRole = getSelectedRole()
    const catSkinAvailable = Boolean(roleImageFilePath('cat_ride_jiang', 'png'))
    const overlaySettings = readOverlaySettings({ dataDir })
    return readPilotDispatchStatus({
      selectedRole,
      catSkinAvailable,
      linkedSkinAutoSwitch: overlaySettings.linkedSkinAutoSwitch !== false,
      ...(options.pilotHome ? { pilotHome: options.pilotHome } : {}),
    })
  }

  function rolesPayload() {
    const index = readRolesIndex()
    const selectedRole = getSelectedRole()
    return {
      ok: true,
      selectedRole,
      roles: sortRoles(index.roles).map((r) => ({
        id: r.id,
        name: String(r.name || r.id),
        url: r.id === 'default' ? '/dsh-whale/image.png' : `/dsh-whale/role-image.png?id=${encodeURIComponent(r.id)}`,
        pinned: Boolean(r.pinnedAt && r.pinnedAt > 0),
        pinnedAt: r.pinnedAt || null,
        createdAt: r.createdAt || null,
        format: r.format === 'gif' || r.format === 'apng' ? r.format : 'png',
      })),
    }
  }

  function readSizeConfig() {
    const def = defaultSizeConfig()
    const parsed = readJsonSafe(sizePath, null)
    if (!parsed || typeof parsed !== 'object') return def
    return {
      scale: typeof parsed.scale === 'number' && Number.isFinite(parsed.scale) ? parsed.scale : def.scale,
      sound: parsed.sound !== false,
      vol: typeof parsed.vol === 'number' && Number.isFinite(parsed.vol) ? parsed.vol : def.vol,
      soundSet: typeof parsed.soundSet === 'string' && parsed.soundSet ? parsed.soundSet : def.soundSet,
      usageMode: 'antigravity',
      bubbleOn: parsed.bubbleOn !== false,
      pressOn: parsed.pressOn !== false,
      turnCostOn: parsed.turnCostOn === true,
      turnCostCloseMs: typeof parsed.turnCostCloseMs === 'number' ? parsed.turnCostCloseMs : def.turnCostCloseMs,
      scrollGapOn: parsed.scrollGapOn === true,
      scrollGapPx: typeof parsed.scrollGapPx === 'number' ? Math.round(parsed.scrollGapPx) : def.scrollGapPx,
      menuBtnHide: parsed.menuBtnHide === true,
    }
  }

  function writeSizeConfig(patch = {}) {
    const old = readSizeConfig()
    const pickB = (v, cur) => (typeof v === 'boolean' ? v : cur)
    const pickN = (v, cur) => (typeof v === 'number' && Number.isFinite(v) ? v : cur)
    const pickS = (v, cur) => (typeof v === 'string' && v ? v : cur)
    const next = {
      scale: pickN(patch.scale, old.scale),
      sound: pickB(patch.sound, old.sound),
      vol: pickN(patch.vol, old.vol),
      soundSet: pickS(patch.soundSet, old.soundSet),
      usageMode: 'antigravity',
      bubbleOn: pickB(patch.bubbleOn, old.bubbleOn),
      pressOn: pickB(patch.pressOn, old.pressOn),
      turnCostOn: pickB(patch.turnCostOn, old.turnCostOn),
      turnCostCloseMs: Math.max(0, pickN(patch.turnCostCloseMs, old.turnCostCloseMs)),
      scrollGapOn: pickB(patch.scrollGapOn, old.scrollGapOn),
      scrollGapPx: Math.max(0, Math.round(pickN(patch.scrollGapPx, old.scrollGapPx))),
      menuBtnHide: pickB(patch.menuBtnHide, old.menuBtnHide),
      updatedAt: new Date().toISOString(),
    }
    writeJsonAtomic(sizePath, next)
    return { ok: true, ...next }
  }

  function readBubbleConfig() {
    const parsed = readJsonSafe(bubblePath, null)
    if (parsed && parsed.v === 1 && Array.isArray(parsed.items)) return parsed
    return defaultBubbleConfig()
  }

  function readUsageSettings() {
    const def = defaultUsageSettings()
    const saved = readJsonSafe(usageSettingsPath, null)
    if (!saved || typeof saved !== 'object') return def
    const removedPresetRe = /^frag:(cost_a|ask_a|approve_a|exp_orb|end_a)$/
    if (saved.taskEnd && typeof saved.taskEnd === 'object') {
      def.taskEnd = { ...def.taskEnd, ...saved.taskEnd }
      if (typeof def.taskEnd.sel === 'string' && removedPresetRe.test(def.taskEnd.sel)) {
        def.taskEnd.sel = 'preset:duck:press'
      }
    }
    if (saved.subagent && typeof saved.subagent === 'object') def.subagent = { mute: saved.subagent.mute !== false }
    if (saved.wait && typeof saved.wait === 'object') def.wait = { charClose: Boolean(saved.wait.charClose) }
    if (saved.alert && typeof saved.alert === 'object') def.alert = { ...def.alert, ...saved.alert }
    if (saved.budget && typeof saved.budget === 'object') def.budget = { ...def.budget, ...saved.budget }
    if (saved.turnCost && typeof saved.turnCost === 'object') def.turnCost = { ...def.turnCost, ...saved.turnCost }
    if (saved.events && typeof saved.events === 'object') {
      for (const k of Object.keys(def.events)) {
        if (saved.events[k] && typeof saved.events[k] === 'object') {
          def.events[k] = { ...def.events[k], ...saved.events[k] }
          if (typeof def.events[k].sel === 'string' && removedPresetRe.test(def.events[k].sel)) {
            def.events[k].sel = k === 'approval' ? 'preset:fx1:press' : 'preset:duck:press'
          }
        }
      }
      if (def.events.turnCost) {
        delete def.events.turnCost.autoClose
        delete def.events.turnCost.ttlSec
      }
    }
    return def
  }

  function writeUsageSettings(patch = {}) {
    const cur = readUsageSettings()
    const p = patch && typeof patch === 'object' ? patch : {}
    if (p.taskEnd && typeof p.taskEnd === 'object') cur.taskEnd = { ...cur.taskEnd, ...p.taskEnd }
    if (p.subagent && typeof p.subagent === 'object') cur.subagent = { mute: p.subagent.mute !== false }
    if (p.wait && typeof p.wait === 'object') cur.wait = { ...cur.wait, ...p.wait }
    if (p.alert && typeof p.alert === 'object') cur.alert = { ...cur.alert, ...p.alert }
    if (p.budget && typeof p.budget === 'object') cur.budget = { ...cur.budget, ...p.budget }
    if (p.turnCost && typeof p.turnCost === 'object') cur.turnCost = { ...cur.turnCost, ...p.turnCost }
    if (p.events && typeof p.events === 'object') {
      for (const k of Object.keys(p.events)) {
        if (p.events[k] && typeof p.events[k] === 'object') {
          cur.events[k] = { ...(cur.events[k] || {}), ...p.events[k] }
        }
      }
      if (cur.events.turnCost) {
        delete cur.events.turnCost.autoClose
        delete cur.events.turnCost.ttlSec
      }
    }
    if (p.resetEvents === true) {
      const fresh = defaultUsageSettings()
      cur.events = fresh.events
      cur.wait = fresh.wait
      cur.taskEnd = fresh.taskEnd
      cur.subagent = fresh.subagent
    }
    writeJsonAtomic(usageSettingsPath, cur)
    return { ok: true, settings: cur }
  }

  function readAudioIndex() {
    const parsed = readJsonSafe(audioIndexPath, null)
    return {
      version: 1,
      fragments: Array.isArray(parsed?.fragments) ? parsed.fragments : [],
      groups: Array.isArray(parsed?.groups) ? parsed.groups : [],
    }
  }

  function writeAudioIndex(index) {
    fs.mkdirSync(audioDir, { recursive: true })
    writeJsonAtomic(audioIndexPath, index)
  }

  function audioFragmentsPayload() {
    const index = readAudioIndex()
    const presets = Object.keys(PRESET_FRAGMENTS).map((k) => ({
      id: k,
      name: PRESET_FRAGMENTS[k].name,
      preset: true,
    }))
    const custom = index.fragments.map((f) => ({
      id: f.id,
      name: String(f.name || f.id),
      preset: false,
      createdAt: f.createdAt || null,
    }))
    return presets.concat(custom)
  }

  function audioGroupsPayload() {
    const index = readAudioIndex()
    const customs = index.groups.map((g) => ({
      id: g.id,
      name: String(g.name || g.id),
      press: typeof g.press === 'string' ? g.press : null,
      release: typeof g.release === 'string' ? g.release : null,
      preset: false,
      pinned: Boolean(g.pinnedAt && g.pinnedAt > 0),
      pinnedAt: g.pinnedAt || null,
      createdAt: g.createdAt || 0,
    }))
    const pinned = customs.filter((g) => g.pinned).sort((a, b) => b.pinnedAt - a.pinnedAt)
    const unpinned = customs.filter((g) => !g.pinned).sort((a, b) => b.createdAt - a.createdAt)
    const presets = Object.values(PRESET_GROUPS).map((g) => ({
      ...g,
      pinned: false,
      pinnedAt: null,
      createdAt: 0,
    }))
    return pinned.concat(presets, unpinned)
  }

  function loadAudioFragmentBytes(fragId) {
    if (!VALID_ID_RE.test(fragId)) return null
    const preset = PRESET_FRAGMENTS[fragId]
    if (preset) {
      const p = resolveMediaFile(preset.media)
      if (!p) return null
      try {
        return { bytes: fs.readFileSync(p), mime: preset.mime }
      } catch {
        return null
      }
    }
    const p = path.join(audioDir, `${fragId}.wav`)
    try {
      if (!fs.existsSync(p)) return null
      return { bytes: fs.readFileSync(p), mime: 'audio/wav' }
    } catch {
      return null
    }
  }

  function readBubbleImgIndex() {
    const parsed = readJsonSafe(bubbleImgIndexPath, null)
    return {
      version: 1,
      images: Array.isArray(parsed?.images) ? parsed.images : [],
    }
  }

  function writeBubbleImgIndex(index) {
    fs.mkdirSync(bubbleImgDir, { recursive: true })
    writeJsonAtomic(bubbleImgIndexPath, index)
  }

  function bubbleImgPayload() {
    const index = readBubbleImgIndex()
    const seen = new Set(index.images.map((im) => im.id))
    const builtins = DEFAULT_BUBBLE_IMGS
      .filter((d) => !seen.has(d.id))
      .map((d) => ({
        id: d.id,
        name: d.name,
        format: d.format,
        url: `/dsh-whale/bubble-img.png?id=${encodeURIComponent(d.id)}`,
        createdAt: null,
        builtin: true,
      }))
    const custom = index.images
      .slice()
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .map((im) => ({
        id: im.id,
        name: String(im.name || im.id),
        format: im.format === 'gif' ? 'gif' : 'png',
        url: `/dsh-whale/bubble-img.png?id=${encodeURIComponent(im.id)}`,
        createdAt: im.createdAt || null,
      }))
    return { ok: true, images: builtins.concat(custom) }
  }

  function redactSecrets(text) {
    let out = String(text ?? '')
    for (const [k, v] of Object.entries(process.env)) {
      if (/(API_KEY|TOKEN|SECRET|PASSWORD|CSRF)/i.test(k) && typeof v === 'string' && v.length >= 6) {
        if (out.includes(v)) out = out.split(v).join('[REDACTED]')
      }
    }
    out = out.replace(/sk-[A-Za-z0-9_-]{12,}/g, 'sk-[REDACTED]')
    out = out.replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1[REDACTED]')
    out = out.replace(/(x-codeium-csrf-token["']?\s*[:=]\s*["']?)[A-Za-z0-9._-]{6,}/gi, '$1[REDACTED]')
    return out
  }

  async function readRequestJson(body) {
    if (!body) return {}
    if (typeof body === 'object' && !Buffer.isBuffer(body)) return body
    try {
      return JSON.parse(String(body))
    } catch {
      return {}
    }
  }

  let lastClickForceRefreshAt = 0

  async function getAntigravityQuota(opts = {}) {
    return fetchAntigravityQuota({ ...opts, dataDir, ...(options.quotaFetchImpl ? { fetchImpl: options.quotaFetchImpl } : {}) })
  }

  async function evaluateAutoResume({ forceScan = false, forceQuota = false, nowMs = Date.now() } = {}) {
    const settings = readOverlaySettings({ dataDir })
    let state = readAutoResumeState({ dataDir })
    if (forceScan || !state.lastScanAtMs || nowMs - state.lastScanAtMs > 15_000) {
      const scanned = scanQuotaStoppedTranscripts(appDataDir, nowMs)
      state = mergeScannedTasksIntoState(state, scanned, nowMs)
    }
    const quota = await getAntigravityQuota({ force: forceQuota }).catch(() => null)
    const evalRes = evaluateWeeklyReset(quota, state, nowMs)
    const saved = writeAutoResumeState(evalRes.state, { dataDir })
    return {
      resetTriggered: evalRes.resetTriggered,
      events: evalRes.events,
      state: saved,
      summary: buildAutoResumeSummary(saved, settings, nowMs),
    }
  }

  async function invokeWhaleRoute({ method = 'GET', url = '/dsh-whale/balance.json', body = '' } = {}) {
    let parsed
    try {
      parsed = new URL(String(url || ''), 'http://127.0.0.1')
    } catch {
      return jsonReply({ ok: false, error: 'Invalid route URL' }, 400)
    }

    const pathname = normalizePathname(parsed.pathname)
    if (!pathname.startsWith('/dsh-whale/')) {
      return jsonReply({ ok: false, error: 'Route outside /dsh-whale/' }, 404)
    }

    const upperMethod = String(method || 'GET').toUpperCase()

    try {
      if (pathname === '/dsh-whale/balance.json') {
        const trigger = parsed.searchParams.get('trigger') || ''
        const rendererSynced = parsed.searchParams.get('rendererSynced') === '1'
        const reqForceRefresh = parsed.searchParams.get('forceRefresh') === '1' || trigger === 'click'
        const force = parsed.searchParams.get('refresh') === '1' || parsed.searchParams.get('force') === '1' || reqForceRefresh
        const { tokenUnit } = readPrefs()
        const overlaySettings = readOverlaySettings({ dataDir })
        const clickRefreshCooldownSec = normalizeClickRefreshCooldownSec(overlaySettings.clickRefreshCooldownSec)
        let agQuotaForce = force
        let agQuotaForceRefresh = parsed.searchParams.get('forceRefresh') === '1'
        let clickRefresh = null
        if (trigger === 'click') {
          const nowMs = Date.now()
          const cooldownMs = clickRefreshCooldownSec * 1000
          if (rendererSynced) {
            lastClickForceRefreshAt = nowMs
            agQuotaForce = false
            agQuotaForceRefresh = false
            clickRefresh = { triggered: true, cooledDown: false, via: 'renderer', cooldownSec: clickRefreshCooldownSec, remainingMs: 0 }
          } else if (cooldownMs > 0 && lastClickForceRefreshAt > 0 && nowMs - lastClickForceRefreshAt < cooldownMs) {
            const remainingMs = Math.max(0, cooldownMs - (nowMs - lastClickForceRefreshAt))
            agQuotaForce = false
            agQuotaForceRefresh = false
            clickRefresh = { triggered: false, cooledDown: true, via: 'cache', cooldownSec: clickRefreshCooldownSec, remainingMs }
          } else {
            lastClickForceRefreshAt = nowMs
            agQuotaForce = true
            agQuotaForceRefresh = true
            clickRefresh = { triggered: true, cooledDown: false, via: 'ls', cooldownSec: clickRefreshCooldownSec, remainingMs: 0 }
          }
        }
        const [agQuota, tokenUsage] = await Promise.all([
          getAntigravityQuota({ force: agQuotaForce, forceRefresh: agQuotaForceRefresh }),
          Promise.resolve(getTodayTokenUsage({ force: trigger === 'click' ? Boolean(clickRefresh?.triggered) : force, unit: tokenUnit, appDataDir })),
        ])
        const autoResumeState = readAutoResumeState({ dataDir })
        const autoResumeSummary = buildAutoResumeSummary(autoResumeState, overlaySettings)
        const h5Pct = agQuota?.ok ? (agQuota.gemini?.h5?.remainingPct ?? null) : null
        const wkPct = agQuota?.ok ? (agQuota.gemini?.weekly?.remainingPct ?? null) : null
        const pilotDispatch = getPilotDispatchStatus()
        return jsonReply({
          ok: true,
          mode: 'antigravity',
          version: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
          selectedRole: pilotDispatch.selectedRole,
          pilotDispatch,
          tokenUnit,
          autoResumeOnWeeklyReset: overlaySettings.autoResumeOnWeeklyReset,
          linkedSkinAutoSwitch: overlaySettings.linkedSkinAutoSwitch !== false,
          modelHairpin: overlaySettings.modelHairpin !== false,
          clickRefreshCooldownSec,
          ...(clickRefresh ? { clickRefresh } : {}),
          autoResume: {
            enabled: autoResumeSummary.enabled,
            prompt: autoResumeSummary.prompt,
            pendingCount: autoResumeSummary.pendingCount,
            eligibleCount: autoResumeSummary.eligibleCount,
            lastResetEventId: autoResumeSummary.lastResetEventId,
          },
          primaryTitle: agQuota?.display?.title || 'Gemini 5小时 / 本周额度',
          totalBalance: h5Pct,
          bonusBalance: wkPct,
          rechargeBalance: h5Pct,
          currency: '%',
          todayTokens: tokenUsage.todayTokens,
          todayTokensFormatted: tokenUsage.todayFormatted,
          todayTokensZh: tokenUsage.todayFormattedZh,
          todayTokensEn: tokenUsage.todayFormattedEn,
          todayEstimatedCostUsd: tokenUsage.todayEstimatedCostUsd,
          byModel: tokenUsage.byModel,
          modelPricing: ANTIGRAVITY_MODEL_PRICING,
          todayUsage: tokenUsage.todayTokens,
          todayUsageLabel: '今日已用',
          antigravityQuota: agQuota,
          stale: Boolean(agQuota?.stale),
          isPeak: false,
          peakNextChangeAt: null,
          peakHolidays: [],
        })
      }

      // 内嵌挂件核心按需加载；脚本完全由本插件源码生成，进程内缓存。
      if (upperMethod === 'GET' && pathname === '/dsh-whale/widget-core.js') {
        if (!embeddedWidgetScriptCache) embeddedWidgetScriptCache = buildEmbeddedWhaleWidgetScript()
        return {
          status: 200,
          headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' },
          isBinary: false,
          bodyText: embeddedWidgetScriptCache,
          bodyBase64: '',
        }
      }

      if (pathname === '/dsh-whale/pilot-status.json') {
        return jsonReply(getPilotDispatchStatus())
      }

      if (pathname === '/dsh-whale/active-model.json') {
        const cid = parsed.searchParams.get('cid') || ''
        return jsonReply(readConversationActiveModel({ cid, appDataDir }))
      }

      if (pathname === '/dsh-whale/roles.json') {
        if (upperMethod === 'POST' || upperMethod === 'PUT') {
          const input = await readRequestJson(body)
          const name = String(input.name || '').trim().slice(0, 20) || '新角色'
          const image = String(input.image || '')
          const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(image)
          if (!m) return jsonReply({ ok: false, error: 'invalid image data' }, 400)
          const buf = Buffer.from(m[2], 'base64')
          if (buf.length < 8 || buf.length > 20 * 1024 * 1024) {
            return jsonReply({ ok: false, error: 'image too large' }, 400)
          }
          const declared = input.format === 'gif' ? 'gif' : (input.format === 'apng' ? 'apng' : null)
          const fmt = declared || (m[1] === 'gif' ? 'gif' : 'png')
          const id = `role_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
          const ext = fmt === 'gif' ? 'gif' : 'png'
          fs.mkdirSync(rolesDir, { recursive: true })
          fs.writeFileSync(path.join(rolesDir, `${id}.${ext}`), buf)
          const index = readRolesIndex()
          index.roles.push({ id, name, format: fmt, pinnedAt: null, createdAt: Date.now() })
          writeRolesIndex(index)
          return jsonReply(rolesPayload())
        }
        return jsonReply(rolesPayload())
      }

      if (pathname === '/dsh-whale/role-select.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const id = String(input.id ?? input.roleId ?? '').trim()
        if (!id || (id !== 'default' && !VALID_ID_RE.test(id))) {
          return jsonReply({ ok: false, error: 'invalid role id' }, 400)
        }
        if (id !== 'default') {
          const index = readRolesIndex()
          const role = index.roles.find((r) => r && r.id === id)
          if (!role || !roleImageFilePath(id, role.format)) {
            return jsonReply({ ok: false, error: 'role not found' }, 404)
          }
        }
        writePrefs({ selectedRole: id })
        return jsonReply({ ok: true, selectedRole: id })
      }

      if (pathname === '/dsh-whale/role-pin.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const id = String(input.id || '').trim()
        const index = readRolesIndex()
        const role = index.roles.find((r) => r && r.id === id)
        if (!role) return jsonReply({ ok: false, error: 'role not found' }, 404)
        role.pinnedAt = input.pinned === true ? Date.now() : null
        writeRolesIndex(index)
        return jsonReply(rolesPayload())
      }

      if (pathname === '/dsh-whale/role-delete.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const id = String(input.id || '').trim()
        if (id === 'default') return jsonReply({ ok: false, error: 'cannot delete default role' }, 400)
        if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: 'invalid role id' }, 400)
        const index = readRolesIndex()
        const role = index.roles.find((r) => r && r.id === id)
        if (!role) return jsonReply({ ok: false, error: 'role not found' }, 404)
        const imgPath = roleImageFilePath(id, role.format)
        index.roles = index.roles.filter((r) => r && r.id !== id)
        writeRolesIndex(index)
        if (imgPath) {
          try { fs.unlinkSync(imgPath) } catch {}
        }
        if (readPrefs().selectedRole === id) {
          writePrefs({ selectedRole: 'default' })
        }
        return jsonReply(rolesPayload())
      }

      if (pathname === '/dsh-whale/image.png') {
        const frame = resolveExpressionFrame(parsed.searchParams.get('frame'))
        const p = resolveFrameSkinFile(frame, dataDir, 'default')
        if (!p) return textReply('whale image unavailable', 404)
        return binaryReply(fs.readFileSync(p), 'image/png')
      }

      if (pathname === '/dsh-whale/rua.gif') {
        const p = resolveMediaFile('rua.gif')
        if (!p) return textReply('rua gif unavailable', 404)
        return binaryReply(fs.readFileSync(p), 'image/gif')
      }

      if (pathname === '/dsh-whale/role-image.png') {
        const id = String(parsed.searchParams.get('id') || '').trim()
        const frame = parsed.searchParams.get('frame')
        if (id === 'default') {
          const p = resolveFrameSkinFile(frame, dataDir, 'default')
          if (!p) return textReply('role image unavailable', 404)
          return binaryReply(fs.readFileSync(p), 'image/png')
        }
        if (!VALID_ID_RE.test(id)) return textReply('role image unavailable', 404)
        const index = readRolesIndex()
        const role = index.roles.find((r) => r && r.id === id)
        const framePath = resolveFrameSkinFile(frame, dataDir, id)
        const imgPath = framePath || roleImageFilePath(id, role?.format)
        if (!imgPath) return textReply('role image unavailable', 404)
        const mime = (role?.format === 'gif' || imgPath.endsWith('.gif')) ? 'image/gif' : 'image/png'
        return binaryReply(fs.readFileSync(imgPath), mime)
      }

      if (pathname === '/dsh-whale/size.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') {
          const input = await readRequestJson(body)
          if (typeof input.scale !== 'number' || !Number.isFinite(input.scale)) {
            return jsonReply({ ok: false, error: 'missing scale' }, 400)
          }
          return jsonReply(writeSizeConfig(input))
        }
        return jsonReply({
          ok: true,
          ...readSizeConfig(),
          version: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
        })
      }

      if (pathname === '/dsh-whale/bubble.json') {
        if (upperMethod === 'POST' || upperMethod === 'PUT') {
          const input = await readRequestJson(body)
          if (!input || typeof input !== 'object' || !Array.isArray(input.items) || !Array.isArray(input.lib)) {
            return jsonReply({ ok: false, error: 'invalid bubble config' }, 400)
          }
          const cfg = {
            v: 1,
            items: itemsSanitizeFrames(input.items),
            lib: input.lib,
            tapAdvance: input.tapAdvance === true,
          }
          if (Array.isArray(input.frames)) {
            const fr = framesSanitize(input.frames, input.defaultFrameId)
            cfg.frames = fr.frames
            cfg.defaultFrameId = fr.defaultFrameId
          }
          writeJsonAtomic(bubblePath, cfg)
          return jsonReply({ ok: true, config: cfg })
        }
        return jsonReply({ ok: true, config: readBubbleConfig() })
      }

      if (pathname === '/dsh-whale/audio.json') {
        if (upperMethod === 'POST' || upperMethod === 'PUT') {
          const input = await readRequestJson(body)
          const action = String(input.action || '')
          const index = readAudioIndex()
          if (action === 'upload-fragment') {
            const name = String(input.name || '').trim().slice(0, 40) || '未命名音频'
            const m = /^data:audio\/wav;base64,([A-Za-z0-9+/=]+)$/.exec(String(input.audio || ''))
            if (!m) return jsonReply({ ok: false, error: 'invalid wav data' }, 400)
            const buf = Buffer.from(m[1], 'base64')
            if (buf.length < 44 || buf.length > 8 * 1024 * 1024) {
              return jsonReply({ ok: false, error: 'audio too large' }, 400)
            }
            const id = `audio_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
            fs.mkdirSync(audioDir, { recursive: true })
            fs.writeFileSync(path.join(audioDir, `${id}.wav`), buf)
            index.fragments.push({ id, name, createdAt: Date.now() })
            writeAudioIndex(index)
            return jsonReply({ ok: true, id, fragments: audioFragmentsPayload() })
          }
          if (action === 'save-group') {
            const id = String(input.id || '')
            const name = String(input.name || '').trim().slice(0, 20) || '未命名音效组'
            const press = String(input.press ?? '')
            const release = String(input.release ?? '')
            const validIds = new Set(audioFragmentsPayload().map((f) => f.id))
            const validPress = press === '' ? '' : (validIds.has(press) ? press : PRESET_GROUPS.duck.press)
            const validRelease = release === '' ? '' : (validIds.has(release) ? release : PRESET_GROUPS.duck.release)
            const existing = id ? index.groups.find((g) => g.id === id) : null
            if (existing) {
              existing.name = name
              existing.press = validPress
              existing.release = validRelease
            } else {
              const gid = `group_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
              index.groups.push({ id: gid, name, press: validPress, release: validRelease, pinnedAt: null, createdAt: Date.now() })
            }
            writeAudioIndex(index)
            return jsonReply({ ok: true, groups: audioGroupsPayload() })
          }
          if (action === 'delete-group') {
            const id = String(input.id || '')
            if (PRESET_GROUPS[id]) return jsonReply({ ok: false, error: 'cannot delete preset group' }, 400)
            index.groups = index.groups.filter((g) => g.id !== id)
            writeAudioIndex(index)
            return jsonReply({ ok: true, groups: audioGroupsPayload() })
          }
          if (action === 'delete-fragment') {
            const id = String(input.id || '')
            if (PRESET_FRAGMENTS[id]) return jsonReply({ ok: false, error: 'cannot delete preset fragment' }, 400)
            if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: 'invalid fragment id' }, 400)
            index.fragments = index.fragments.filter((f) => f.id !== id)
            writeAudioIndex(index)
            try { fs.unlinkSync(path.join(audioDir, `${id}.wav`)) } catch {}
            return jsonReply({ ok: true, fragments: audioFragmentsPayload(), groups: audioGroupsPayload() })
          }
          if (action === 'pin-group') {
            const id = String(input.id || '')
            const g = index.groups.find((x) => x.id === id)
            if (!g) return jsonReply({ ok: false, error: 'group not found' }, 404)
            g.pinnedAt = input.pinned === true ? Date.now() : null
            writeAudioIndex(index)
            return jsonReply({ ok: true, groups: audioGroupsPayload() })
          }
          return jsonReply({ ok: false, error: 'unknown action' }, 400)
        }
        return jsonReply({
          ok: true,
          groups: audioGroupsPayload(),
          fragments: audioFragmentsPayload(),
        })
      }

      if (pathname === '/dsh-whale/audio-file' || pathname === '/dsh-whale/audio-fragment' || pathname === '/dsh-whale/audio-fragment.wav') {
        const id = String(parsed.searchParams.get('id') || '').trim()
        const loaded = loadAudioFragmentBytes(id)
        if (!loaded) return textReply('audio fragment unavailable', 404)
        return binaryReply(loaded.bytes, loaded.mime)
      }

      if (pathname === '/dsh-whale/sound/press.mp3' || pathname === '/dsh-whale/sound/release.mp3') {
        const slot = pathname.endsWith('release.mp3') ? 'release' : 'press'
        const setName = String(parsed.searchParams.get('set') || 'duck').trim() || 'duck'
        if (SOUND_SETS[setName]) {
          const p = resolveMediaFile(SOUND_SETS[setName][slot])
          if (!p) return textReply('sound unavailable', 404)
          return binaryReply(fs.readFileSync(p), 'audio/mpeg')
        }
        const index = readAudioIndex()
        const grp = index.groups.find((g) => g.id === setName)
        if (grp) {
          const fragId = typeof grp[slot] === 'string' ? grp[slot] : ''
          if (fragId === '') {
            return { status: 204, headers: { 'cache-control': 'no-store' }, isBinary: false, bodyText: '', bodyBase64: '' }
          }
          const loaded = loadAudioFragmentBytes(fragId)
          if (loaded) return binaryReply(loaded.bytes, loaded.mime)
        }
        const fallback = resolveMediaFile(SOUND_SETS.duck[slot])
        if (!fallback) return textReply('sound unavailable', 404)
        return binaryReply(fs.readFileSync(fallback), 'audio/mpeg')
      }

      if (pathname === '/dsh-whale/bubble-imgs.json') {
        return jsonReply(bubbleImgPayload())
      }

      if (pathname === '/dsh-whale/bubble-img-upload.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const action = String(input.action || '')
        const index = readBubbleImgIndex()
        if (action === 'upload') {
          const name = String(input.name || '').trim().slice(0, 40) || ''
          const m = /^data:image\/(png|gif);base64,([A-Za-z0-9+/=]+)$/.exec(String(input.data || ''))
          if (!m) return jsonReply({ ok: false, error: 'invalid image data' }, 400)
          const format = m[1] === 'gif' ? 'gif' : 'png'
          const buf = Buffer.from(m[2], 'base64')
          if (buf.length < 64 || buf.length > 8 * 1024 * 1024) {
            return jsonReply({ ok: false, error: 'image too large' }, 400)
          }
          const id = `bimg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
          fs.mkdirSync(bubbleImgDir, { recursive: true })
          fs.writeFileSync(path.join(bubbleImgDir, `${id}.${format}`), buf)
          index.images.push({ id, name, format, createdAt: Date.now() })
          writeBubbleImgIndex(index)
          return jsonReply(bubbleImgPayload())
        }
        if (action === 'delete') {
          const id = String(input.id || '')
          if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: 'invalid image id' }, 400)
          const img = index.images.find((x) => x.id === id)
          if (!img) return jsonReply({ ok: false, error: 'image not found' }, 404)
          index.images = index.images.filter((x) => x.id !== id)
          writeBubbleImgIndex(index)
          const ext = img.format === 'gif' ? 'gif' : 'png'
          try { fs.unlinkSync(path.join(bubbleImgDir, `${id}.${ext}`)) } catch {}
          return jsonReply(bubbleImgPayload())
        }
        return jsonReply({ ok: false, error: 'unknown action' }, 400)
      }

      if (pathname === '/dsh-whale/bubble-img' || pathname === '/dsh-whale/bubble-img.png') {
        const id = String(parsed.searchParams.get('id') || '').trim()
        if (!VALID_ID_RE.test(id)) return textReply('bubble image unavailable', 404)
        const index = readBubbleImgIndex()
        const custom = index.images.find((x) => x.id === id)
        if (custom) {
          const ext = custom.format === 'gif' ? 'gif' : 'png'
          const p = path.join(bubbleImgDir, `${id}.${ext}`)
          if (fs.existsSync(p)) {
            return binaryReply(fs.readFileSync(p), ext === 'gif' ? 'image/gif' : 'image/png')
          }
        }
        const builtin = DEFAULT_BUBBLE_IMGS.find((d) => d.id === id)
        if (builtin) {
          const p = resolveMediaFile(builtin.media)
          if (p) return binaryReply(fs.readFileSync(p), builtin.format === 'gif' ? 'image/gif' : 'image/png')
        }
        return textReply('bubble image unavailable', 404)
      }

      if (pathname === '/dsh-whale/about.json') {
        const { tokenUnit } = readPrefs()
        const tokenUsage = getTodayTokenUsage({ unit: tokenUnit })
        const quota = await getAntigravityQuota({ force: false }).catch(() => null)
        const trackedFiles = [
          ['偏好设置', prefsPath],
          ['外观/设置', sizePath],
          ['泡泡配置', bubblePath],
          ['用量设置', usageSettingsPath],
          ['角色索引', rolesIndexPath],
          ['周重置续跑状态', path.join(dataDir, 'auto-resume-state.json')],
        ].map(([label, p]) => {
          const exists = fs.existsSync(p)
          let bytes = null
          let mtime = null
          if (exists) {
            try {
              const st = fs.statSync(p)
              bytes = st.size
              mtime = st.mtimeMs
            } catch {}
          }
          return { label, found: exists, path: maskPath(p, dataDir), bytes, mtime }
        })
        return jsonReply({
          ok: true,
          version: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
          mode: 'antigravity',
          tokenUnit,
          dataDir: maskPath(dataDir, dataDir),
          pluginRoot: maskPath(PLUGIN_ROOT, dataDir),
          selectedRole: getSelectedRole(),
          tokenUsage: {
            date: tokenUsage.date,
            todayTokens: tokenUsage.todayTokens,
            todayFormatted: tokenUsage.todayFormatted,
            todayFormattedZh: tokenUsage.todayFormattedZh,
            todayFormattedEn: tokenUsage.todayFormattedEn,
            todayEstimatedCostUsd: tokenUsage.todayEstimatedCostUsd,
            turns: tokenUsage.turns,
          },
          quotaStatus: quota ? { ok: Boolean(quota.ok), source: quota.source, stale: Boolean(quota.stale) } : null,
          files: trackedFiles,
        })
      }

      if (pathname === '/dsh-whale/wait.json') {
        return jsonReply({ ok: true, pending: null, sessionName: '' })
      }

      if (pathname === '/dsh-whale/last-turn.json') {
        return jsonReply({ ok: true, seq: 0, turn: null, amount: null, tokens: null, ts: null })
      }

      if (pathname === '/dsh-whale/api-models.json') {
        const force = parsed.searchParams.get('refresh') === '1' || parsed.searchParams.get('force') === '1'
        const { tokenUnit } = readPrefs()
        const [agQuota, tokenUsage] = await Promise.all([
          getAntigravityQuota({ force: false }).catch(() => null),
          Promise.resolve(getTodayTokenUsage({ force, unit: tokenUnit })),
        ])
        const { models, pricingSummary } = buildApiModelsPayload({
          byModel: tokenUsage.byModel,
          tokenUnit,
          date: tokenUsage.date,
        })
        return jsonReply({
          ok: true,
          version: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
          date: tokenUsage.date,
          tokenUnit,
          todayTokens: tokenUsage.todayTokens,
          todayTokensFormatted: tokenUsage.todayFormatted,
          todayTokensZh: tokenUsage.todayFormattedZh,
          todayTokensEn: tokenUsage.todayFormattedEn,
          todayEstimatedCostUsd: tokenUsage.todayEstimatedCostUsd,
          byModel: tokenUsage.byModel,
          pricingSummary,
          modelPricing: ANTIGRAVITY_MODEL_PRICING,
          models,
          ...(agQuota && agQuota.ok ? { antigravityQuota: agQuota } : {}),
        })
      }

      if (pathname === '/dsh-whale/usage-records.json') {
        const force = parsed.searchParams.get('refresh') === '1' || parsed.searchParams.get('force') === '1'
        const { tokenUnit } = readPrefs()
        const usage = getTodayTokenUsage({ force, unit: tokenUnit })
        const total7Tokens = usage.recentDays.reduce((acc, d) => acc + (d.tokens || 0), 0)
        const total7EstimatedCostUsd = Number(
          usage.recentDays.reduce((acc, d) => acc + (Number(d.estimatedCostUsd) || 0), 0).toFixed(6)
        )
        return jsonReply({
          ok: true,
          version: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
          tokenUnit,
          date: usage.date,
          todayTokens: usage.todayTokens,
          todayTokensFormatted: usage.todayFormatted,
          todayTokensZh: usage.todayFormattedZh,
          todayTokensEn: usage.todayFormattedEn,
          todayEstimatedCostUsd: usage.todayEstimatedCostUsd,
          byModel: usage.byModel,
          byModel7Days: usage.byModel7Days,
          modelPricing: ANTIGRAVITY_MODEL_PRICING,
          today: {
            date: usage.date,
            tokens: usage.todayTokens,
            formatted: usage.todayFormatted,
            formattedZh: usage.todayFormattedZh,
            formattedEn: usage.todayFormattedEn,
            inputTokens: usage.inputTokens,
            cacheReadTokens: usage.cacheReadTokens,
            cacheWriteTokens: usage.cacheWriteTokens,
            outputTokens: usage.outputTokens,
            turns: usage.turns,
            estimatedCostUsd: usage.todayEstimatedCostUsd,
          },
          days7: usage.recentDays,
          total7Tokens,
          total7Formatted: formatTokenCount(total7Tokens, tokenUnit),
          total7EstimatedCostUsd,
          settings: readUsageSettings(),
        })
      }

      if (pathname === '/dsh-whale/usage-settings.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') {
          const input = await readRequestJson(body)
          return jsonReply(writeUsageSettings(input))
        }
        return jsonReply({ ok: true, settings: readUsageSettings() })
      }

      if (pathname === '/dsh-whale/agy-quota-push.json' && upperMethod === 'POST') {
        const payload = await readRequestJson(body)
        const saved = saveRendererQuotaSnapshot(payload, { dataDir })
        return jsonReply({ ok: true, antigravityQuota: saved })
      }

      if (pathname === '/dsh-whale/prefs.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') {
          const patch = await readRequestJson(body)
          const next = writePrefs({
            ...(typeof patch.selectedRole === 'string' && VALID_ID_RE.test(patch.selectedRole.trim())
              ? { selectedRole: patch.selectedRole.trim() }
              : {}),
            ...(patch.tokenUnit === 'zh' || patch.tokenUnit === 'en'
              ? { tokenUnit: patch.tokenUnit }
              : {}),
          })
          return jsonReply({ ok: true, ...next })
        }
        return jsonReply({ ok: true, ...readPrefs() })
      }

      if (pathname === '/dsh-whale/agy-config.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') {
          const patch = await readRequestJson(body)
          if (patch.tokenUnit === 'zh' || patch.tokenUnit === 'en') {
            writePrefs({ tokenUnit: patch.tokenUnit })
          }
          const next = writeOverlaySettings(patch, { dataDir })
          const settings = { ...next, tokenUnit: readPrefs().tokenUnit }
          try { overlayConfigChangeHandler?.(settings) } catch {}
          const arSummary = buildAutoResumeSummary(readAutoResumeState({ dataDir }), settings)
          return jsonReply({
            ok: true,
            settings,
            autoResume: arSummary,
            overlay: overlayStatusProvider ? overlayStatusProvider() : null,
          })
        }
        const settings = { ...readOverlaySettings({ dataDir }), tokenUnit: readPrefs().tokenUnit }
        const arSummary = buildAutoResumeSummary(readAutoResumeState({ dataDir }), settings)
        return jsonReply({
          ok: true,
          settings,
          autoResume: arSummary,
          overlay: overlayStatusProvider ? overlayStatusProvider() : null,
        })
      }

      if (pathname === '/dsh-whale/auto-resume.json') {
        const forceScan = parsed.searchParams.get('scan') === '1' || parsed.searchParams.get('refresh') === '1'
        const forceQuota = parsed.searchParams.get('refresh') === '1'
        const evalRes = await evaluateAutoResume({ forceScan, forceQuota })
        return jsonReply(evalRes.summary)
      }

      if (pathname === '/dsh-whale/auto-resume/report.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const nowMs = Number.isFinite(Number(input.nowMs)) ? Number(input.nowMs) : Date.now()
        const settings = readOverlaySettings({ dataDir })
        const rawCid = typeof input.cid === 'string' && input.cid.trim() ? input.cid.trim() : null
        const rawTaskKey = typeof input.taskKey === 'string' && input.taskKey.trim() ? input.taskKey.trim() : ''
        const resolvedTaskKey = rawTaskKey || (rawCid ? `cid:${rawCid}` : 'page:active')
        const detectedGroup = input.detectedGroup === 'thirdParty' ? 'thirdParty' : 'gemini'
        const hasQuotaError = input.hasQuotaError === true
        const isIdle = input.isIdle !== false
        const verifiedAfterSwitch = input.verifiedAfterSwitch === true

        let state = readAutoResumeState({ dataDir })
        if (!state.lastScanAtMs || nowMs - state.lastScanAtMs > 15_000) {
          const scanned = scanQuotaStoppedTranscripts(appDataDir, nowMs)
          state = mergeScannedTasksIntoState(state, scanned, nowMs)
        }
        if (hasQuotaError) {
          state = registerObservedTask(state, {
            taskKey: resolvedTaskKey,
            cid: rawCid,
            group: detectedGroup,
            source: 'cdp',
            nowMs,
          })
        }
        const quota = await getAntigravityQuota({ force: false }).catch(() => null)
        const evalRes = evaluateWeeklyReset(quota, state, nowMs)
        state = evalRes.state

        if (settings.autoResumeOnWeeklyReset === false) {
          const saved = writeAutoResumeState(state, { dataDir })
          return jsonReply({
            ok: true,
            shouldResume: false,
            reason: 'disabled',
            summary: buildAutoResumeSummary(saved, settings, nowMs),
          })
        }

        if (!isIdle) {
          const saved = writeAutoResumeState(state, { dataDir })
          return jsonReply({
            ok: true,
            shouldResume: false,
            reason: 'page_busy',
            summary: buildAutoResumeSummary(saved, settings, nowMs),
          })
        }

        if (hasQuotaError || (verifiedAfterSwitch && rawCid)) {
          const task = state.tasks.find((t) => t.taskKey === resolvedTaskKey || (rawCid && t.cid === rawCid))
          if (task) {
            const g = task.group === 'thirdParty' ? 'thirdParty' : 'gemini'
            const check = canResumeTask(state, task, state.groups[g], nowMs)
            if (check.ok) {
              state = markDispatchLease(state, task, check.resetEventId, nowMs)
              const saved = writeAutoResumeState(state, { dataDir })
              return jsonReply({
                ok: true,
                shouldResume: true,
                action: 'resume_current',
                taskKey: task.taskKey,
                cid: task.cid || rawCid,
                group: g,
                resetEventId: check.resetEventId,
                prompt: settings.autoResumePrompt,
                summary: buildAutoResumeSummary(saved, settings, nowMs),
              })
            }
            const saved = writeAutoResumeState(state, { dataDir })
            return jsonReply({
              ok: true,
              shouldResume: false,
              reason: check.reason,
              summary: buildAutoResumeSummary(saved, settings, nowMs),
            })
          }
        }

        const saved = writeAutoResumeState(state, { dataDir })
        const summary = buildAutoResumeSummary(saved, settings, nowMs)
        const candidate = !hasQuotaError && isIdle
          ? (summary.eligibleTasks || []).find((t) => t && t.cid) || null
          : null
        return jsonReply({
          ok: true,
          shouldResume: false,
          reason: candidate ? 'candidate_available' : 'no_eligible_task',
          ...(candidate ? { candidateCid: candidate.cid, candidateTask: candidate, prompt: settings.autoResumePrompt } : {}),
          summary,
        })
      }

      if (pathname === '/dsh-whale/auto-resume/ack.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const nowMs = Number.isFinite(Number(input.nowMs)) ? Number(input.nowMs) : Date.now()
        const settings = readOverlaySettings({ dataDir })
        const state = readAutoResumeState({ dataDir })
        const nextState = acknowledgeAutoResume(state, {
          taskKey: typeof input.taskKey === 'string' ? input.taskKey : '',
          cid: typeof input.cid === 'string' && input.cid.trim() ? input.cid.trim() : null,
          group: input.group === 'thirdParty' ? 'thirdParty' : 'gemini',
          resetEventId: typeof input.resetEventId === 'string' ? input.resetEventId : '',
          ok: input.ok !== false,
          strategy: typeof input.strategy === 'string' ? input.strategy : 'unknown',
          message: typeof input.message === 'string' ? redactSecrets(maskPath(input.message)) : '',
          nowMs,
        })
        const saved = writeAutoResumeState(nextState, { dataDir })
        return jsonReply({
          ok: true,
          summary: buildAutoResumeSummary(saved, settings, nowMs),
        })
      }

      if (pathname === '/dsh-whale/auto-resume/trigger.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const evalRes = await evaluateAutoResume({
          forceScan: true,
          forceQuota: input.refreshQuota !== false,
        })
        if (input.notifyOverlay !== false) {
          try { autoResumeTriggerHandler?.(evalRes) } catch {}
        }
        return jsonReply({
          ok: true,
          resetTriggered: evalRes.resetTriggered,
          events: evalRes.events,
          ...evalRes.summary,
        })
      }

      if (pathname === '/dsh-whale/update-check.json') {
        return jsonReply({
          ok: true,
          current: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
          latest: PLUGIN_VERSION,
          hasUpdate: false,
          source: 'local',
        })
      }

      if (pathname === '/dsh-whale/balance-adjustments.json') {
        return jsonReply({
          ok: true,
          days: [],
          today: getTodayTokenUsage().date,
          fresh: true,
          error: null,
        })
      }

      return jsonReply({ ok: false, error: `Unknown route: ${pathname}` }, 404)
    } catch (err) {
      return jsonReply({ ok: false, error: redactSecrets(String(err?.message || err)) }, 500)
    }
  }

  function dispose() {}

  return {
    dataDir,
    pluginRoot: PLUGIN_ROOT,
    version: PLUGIN_VERSION,
    versionLabel: VERSION_LABEL,
    getPrefs: readPrefs,
    writePrefs,
    getSelectedRole,
    getAntigravityQuota,
    evaluateAutoResume,
    getTodayTokenUsage: (opts = {}) => getTodayTokenUsage({ unit: readPrefs().tokenUnit, appDataDir, ...opts }),
    formatTokenCount,
    ANTIGRAVITY_MODEL_PRICING,
    buildApiModelsPayload,
    invokeWhaleRoute,
    setOverlayHooks({ getStatus, onConfigChange, onAutoResumeTrigger } = {}) {
      overlayStatusProvider = typeof getStatus === 'function' ? getStatus : null
      overlayConfigChangeHandler = typeof onConfigChange === 'function' ? onConfigChange : null
      autoResumeTriggerHandler = typeof onAutoResumeTrigger === 'function' ? onAutoResumeTrigger : null
    },
    redactSecrets,
    maskPath: (p) => maskPath(p, dataDir),
    dispose,
  }
}
