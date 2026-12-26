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
import { readPilotDispatchFromPanelBus } from './pilot-events.mjs'
import { buildEmbeddedXiaojiangScript } from './xiaojiang-overlay-client.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
export const PLUGIN_VERSION = '1.1.0'
export const VERSION_LABEL = 'V1.1.0'

const DEFAULT_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh2agy-xiaojiang')
const VALID_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const BUNDLED_SKIN_IDS = new Set(['default', 'yo', 'cat_ride_jiang'])
const REMOVED_BUBBLE_IMG_IDS = new Set(['bimg_money1', 'bimg_petpet'])

const PRESET_GROUPS = {
  '00': { id: '00', name: '00 默认', press: '00_press', release: '00_release', preset: true },
  '01': { id: '01', name: '01 卡林巴', press: '01_press', release: '01_release', preset: true },
  '02': { id: '02', name: '02 卵石', press: '02_press', release: '02_release', preset: true },
  '03': { id: '03', name: '03 轻扣', press: '03_press', release: '03_release', preset: true },
  '04': { id: '04', name: '04 马林巴', press: '04_press', release: '04_release', preset: true },
}

const PRESET_ORDER = ['00', '01', '02', '03', '04']

const PRESET_FRAGMENTS = {
  '00_press': { id: '00_press', name: '00 默认·按下', preset: true, mime: 'audio/mpeg', media: '00_default_press.mp3' },
  '00_release': { id: '00_release', name: '00 默认·松开', preset: true, mime: 'audio/mpeg', media: '00_default_release.mp3' },
  '01_press': { id: '01_press', name: '01 卡林巴·按下', preset: true, mime: 'audio/mpeg', media: '01_kalimba_press.mp3' },
  '01_release': { id: '01_release', name: '01 卡林巴·松开', preset: true, mime: 'audio/mpeg', media: '01_kalimba_release.mp3' },
  '02_press': { id: '02_press', name: '02 卵石·按下', preset: true, mime: 'audio/mpeg', media: '02_pebble_press.mp3' },
  '02_release': { id: '02_release', name: '02 卵石·松开', preset: true, mime: 'audio/mpeg', media: '02_pebble_release.mp3' },
  '03_press': { id: '03_press', name: '03 轻扣·按下', preset: true, mime: 'audio/mpeg', media: '03_snap_press.mp3' },
  '03_release': { id: '03_release', name: '03 轻扣·松开', preset: true, mime: 'audio/mpeg', media: '03_snap_release.mp3' },
  '04_press': { id: '04_press', name: '04 马林巴·按下', preset: true, mime: 'audio/mpeg', media: '04_marimba_press.mp3' },
  '04_release': { id: '04_release', name: '04 马林巴·松开', preset: true, mime: 'audio/mpeg', media: '04_marimba_release.mp3' },
}

const MIME_BY_EXT = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
}

function mimeForFile(filePath, fallback = 'application/octet-stream') {
  return MIME_BY_EXT[path.extname(String(filePath || '')).toLowerCase()] || fallback
}

export function resolveSafeMediaFile(baseDir, id, ext, allowedExts) {
  const safeId = String(id || '').trim()
  if (!VALID_ID_RE.test(safeId) || !allowedExts.includes(ext)) return null
  const root = path.resolve(baseDir)
  const resolved = path.resolve(root, `${safeId}.${ext}`)
  if (!resolved.startsWith(root + path.sep)) return null
  return resolved
}

function normalizeSoundSetId(raw, customGroups = []) {
  const s = String(raw || '').trim()
  if (!s) return '00'
  if (Object.prototype.hasOwnProperty.call(PRESET_GROUPS, s)) return s
  if (Array.isArray(customGroups) && customGroups.some((g) => g && g.id === s)) return s
  return '00'
}

function normalizeEventSel(raw, customFragments = [], customGroups = []) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (s.startsWith('preset:')) {
    const m = /^preset:(\d{2}):(press|release)$/.exec(s)
    if (m && Object.prototype.hasOwnProperty.call(PRESET_GROUPS, m[1])) return s
    return 'preset:00:press'
  }
  if (s.startsWith('frag:')) {
    const id = s.slice(5)
    if (Object.prototype.hasOwnProperty.call(PRESET_FRAGMENTS, id)) return s
    if (Array.isArray(customFragments) && customFragments.some((f) => f && f.id === id)) return s
    return 'preset:00:press'
  }
  if (s.startsWith('grp:')) {
    const id = s.slice(4)
    if (Object.prototype.hasOwnProperty.call(PRESET_GROUPS, id)) return s
    if (Array.isArray(customGroups) && customGroups.some((g) => g && g.id === id)) return s
    return 'preset:00:press'
  }
  return 'preset:00:press'
}

const DEFAULT_BUBBLE_IMGS = []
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
    const freshNow = (Date.now() - Number(stat.mtimeMs || 0)) < 120_000
    const activity = freshNow ? cached.rawActivity : 'idle'
    const hasBackgroundWork = Boolean(activity === 'idle' && !cached.payload.hasError && cached.rawPendingBg && freshNow)
    return { ...cached.payload, activity, hasBackgroundWork }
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

  let inPlanMode = false
  for (const rec of entries) {
    const calls = Array.isArray(rec.tool_calls) ? rec.tool_calls : []
    for (const tc of calls) {
      const name = String(tc?.name || '').trim()
      if (name === 'enter_plan_mode') inPlanMode = true
      else if (name === 'exit_plan_mode') inPlanMode = false
    }
  }

  let hasError = false
  let pendingAskQuestion = false
  let pendingBgTasks = 0
  let bgTouched = false
  for (let i = 0; i < slice.length; i++) {
    const rec = slice[i]
    const typ = String(rec.type || '')
    const st = String(rec.status || '').toUpperCase()
    const calls = Array.isArray(rec.tool_calls) ? rec.tool_calls : []
    if (typ === 'ERROR_MESSAGE' || st === 'ERROR' || (rec.error && String(rec.error).trim()) || (rec.error_code && String(rec.error_code).trim())) {
      hasError = true
    } else if (typ === 'PLANNER_RESPONSE' && st === 'DONE') {
      hasError = false
    }
    if (calls.length > 0) {
      for (const tc of calls) {
        const name = String(tc?.name || '').trim()
        if (name === 'ask_question') pendingAskQuestion = true
        if (name === 'invoke_subagent') {
          pendingBgTasks += 1
          bgTouched = true
        } else if (name === 'swarm') {
          const act = String(tc?.arguments?.action || tc?.args?.action || tc?.input?.action || '').toLowerCase()
          if (act === 'add') {
            pendingBgTasks += 1
            bgTouched = true
          } else if (act === 'kill' && pendingBgTasks > 0) {
            pendingBgTasks = Math.max(0, pendingBgTasks - 1)
          }
        } else if (name === 'swarm_wait') {
          pendingBgTasks = 0
        } else if (name === 'manage_subagents') {
          const act = String(tc?.arguments?.Action || tc?.args?.Action || tc?.input?.Action || '').toLowerCase()
          if (act === 'kill_all') pendingBgTasks = 0
          else if (act === 'kill' && pendingBgTasks > 0) pendingBgTasks = Math.max(0, pendingBgTasks - 1)
        } else if (name === 'manage_task') {
          const act = String(tc?.arguments?.Action || tc?.args?.Action || tc?.input?.Action || '').toLowerCase()
          if (act === 'kill' && pendingBgTasks > 0) pendingBgTasks -= 1
        }
      }
    } else if (typ === 'GENERIC' || typ === 'SYSTEM_MESSAGE') {
      if (pendingAskQuestion && st === 'DONE') pendingAskQuestion = false
      const contentStr = String(rec.content || '')
      if (/All your subagents and background tasks have been stopped/i.test(contentStr)) {
        pendingBgTasks = 0
      } else if (bgTouched && pendingBgTasks > 0 && /subagent.*(completed|finished|done)|swarm.*(completed|finished|done)|Task id\s+"[^"]+"\s+finished|sender=[0-9a-f-]{8,}/i.test(contentStr)) {
        pendingBgTasks = Math.max(0, pendingBgTasks - 1)
      }
    }
  }

  const lastUserRec = lastUserIdx >= 0 ? entries[lastUserIdx] : null
  const turnKey = lastUserRec
    ? `${lastUserRec.step_index ?? lastUserIdx}:${String(lastUserRec.created_at || '')}`
    : ''

  let rawActivity = 'idle'
  const lastEntry = entries.length ? entries[entries.length - 1] : null
  if (lastEntry) {
    const st = String(lastEntry.status || '').toUpperCase()
    if (/WAITING|PENDING_APPROVAL|AWAITING_USER/.test(st) || pendingAskQuestion) rawActivity = 'waiting'
    else if (/RUNNING|IN_PROGRESS|STREAMING/.test(st)) rawActivity = 'running'
  }
  const rawPendingBg = pendingBgTasks > 0
  const isFresh = (Date.now() - Number(stat.mtimeMs || 0)) < 120_000
  const activity = isFresh ? rawActivity : 'idle'
  const hasBackgroundWork = Boolean(activity === 'idle' && !hasError && rawPendingBg && isFresh)

  const payload = {
    ok: true,
    found: true,
    cid: safeCid,
    model: latestModel,
    planModel,
    workModel,
    phase,
    activity,
    inPlanMode,
    hasError,
    hasBackgroundWork,
    turnKey,
    mtimeMs: stat.mtimeMs,
  }
  activeModelCache.set(logPath, { mtimeMs: stat.mtimeMs, size: stat.size, rawActivity, rawPendingBg, payload })
  if (activeModelCache.size > 32) {
    const oldest = activeModelCache.keys().next().value
    if (oldest) activeModelCache.delete(oldest)
  }
  return payload
}

export function resolveDataDir(overrideDir) {
  if (overrideDir && String(overrideDir).trim()) return path.resolve(String(overrideDir).trim())
  const envDir = String(process.env.AGY_XIAOJIANG_DATA_DIR || '').trim()
  return envDir ? path.resolve(envDir) : DEFAULT_DATA_DIR
}

export function maskPath(input, dataDir = resolveDataDir()) {
  let s = String(input == null ? '' : input)
  try {
    if (dataDir) {
      s = s.split(dataDir).join('%AGY_XIAOJIANG_DATA_DIR%')
      s = s.split(String(dataDir).replace(/\\/g, '/')).join('%AGY_XIAOJIANG_DATA_DIR%')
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
  const p = path.join(PLUGIN_ROOT, 'assets', 'media', relName)
  try {
    if (fs.existsSync(p)) return p
  } catch {}
  return ''
}

function resolveDefaultSkinFile() {
  const candidates = [
    path.join(PLUGIN_ROOT, 'assets', 'skins', 'default.webp'),
    path.join(PLUGIN_ROOT, 'assets', 'skins', 'default.png'),
  ]
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p
    } catch {}
  }
  return ''
}

const EXPRESSION_FRAMES = new Set(['idle', 'eat', 'wait', 'xd', 'grin', 'think', 'chin', 'sad'])

function resolveExpressionFrame(raw) {
  const frame = String(raw == null ? '' : raw).trim().toLowerCase()
  return EXPRESSION_FRAMES.has(frame) ? frame : ''
}

function resolveRoleDefaultSkinFile(roleId, dataDir) {
  const id = String(roleId || '').trim()
  if (!id || id === 'default') return resolveDefaultSkinFile()
  if (!VALID_ID_RE.test(id)) return ''
  const candidates = [
    path.join(PLUGIN_ROOT, 'assets', 'skins', `${id}.webp`),
    path.join(dataDir || '', 'roles', `${id}.webp`),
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
  const candidates = [
    path.join(PLUGIN_ROOT, 'assets', 'skins', `${id}_${safe}.webp`),
    path.join(dataDir || '', 'roles', `${id}_${safe}.webp`),
    path.join(dataDir || '', 'roles', `${id}_${safe}.png`),
    path.join(PLUGIN_ROOT, 'assets', 'skins', `${id}_${safe}.png`),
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
    const ext = role.format === 'webp' ? 'webp' : (role.format === 'gif' ? 'gif' : 'png')
    const fileName = `${role.id}.${ext}`
    const srcImg = path.join(skinsDir, fileName)
    const dstImg = path.join(targetDir, fileName)
    try {
      if (fs.existsSync(srcImg) && !fs.existsSync(dstImg)) {
        fs.copyFileSync(srcImg, dstImg)
      }
    } catch {}
    if (ext === 'webp') {
      const oldPng = path.join(targetDir, `${role.id}.png`)
      if (fs.existsSync(oldPng)) {
        try { fs.unlinkSync(oldPng) } catch {}
      }
    }
  }
  for (const f of ['default.png', 'default_eat.png', 'default_grin.png', 'default_wait.png', 'default_xd.png', 'yo_eat.png', 'yo_grin.png', 'yo_wait.png', 'yo_xd.png']) {
    const p = path.join(targetDir, f)
    if (fs.existsSync(p)) {
      try { fs.unlinkSync(p) } catch {}
    }
  }

  const targetIndexPath = path.join(targetDir, 'roles.json')
  const existing = readJsonSafe(targetIndexPath, null)
  const cur = existing && Array.isArray(existing.roles) ? existing : { version: 1, roles: [] }

  let changed = !fs.existsSync(targetIndexPath)

  for (const r of cur.roles) {
    if (!r) continue
    if (r.id === 'default' && !r.name) {
      r.name = '默认'
      changed = true
    }
    const br = bundledRoles.find((x) => x && x.id === r.id)
    if (br && r.format !== br.format) {
      r.format = br.format
      changed = true
    }
  }

  for (const role of bundledRoles) {
    if (!role || !role.id) continue
    if (!cur.roles.some((r) => r && r.id === role.id)) {
      cur.roles.push({ ...role })
      changed = true
    }
  }

  if (changed) {
    try {
      writeJsonAtomic(targetIndexPath, { version: 1, roles: cur.roles })
    } catch {}
  }
}

function defaultSizeConfig() {
  return {
    scale: 1,
    sound: true,
    vol: 0.9,
    soundSet: '00',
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
    taskEnd: { on: true, sel: 'preset:00:press' },
    subagent: { mute: true },
    wait: { charClose: false },
    events: {
      press: { vol: 1 },
      turnCost: { vol: 1, volSet: false, bubbleOn: true },
      question: { on: true, soundOn: false, sel: 'preset:00:press', vol: 1, autoClose: true, ttlSec: 180, bubbleOn: true, lines: waitDefaultLines('question') },
      approval: { on: true, soundOn: false, sel: 'preset:00:press', vol: 1, autoClose: true, ttlSec: 180, bubbleOn: true, lines: waitDefaultLines('approval') },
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

let embeddedWidgetScriptCache = ''

export async function createXiaojiangHost(options = {}) {
  const env = options.env || process.env
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const dataDir = resolveDataDir(options.dataDir)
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
  let overlayStateChangeHandler = null
  let stateVersion = 1
  const stateWaiters = new Set()

  function buildFullStateSnapshot() {
    const prefs = readPrefs()
    const settings = { ...readOverlaySettings({ dataDir }), tokenUnit: prefs.tokenUnit }
    const rp = rolesPayload()
    return {
      ok: true,
      version: stateVersion,
      changed: true,
      size: readSizeConfig(),
      settings,
      overlay: overlayStatusProvider ? overlayStatusProvider() : null,
      roles: rp.roles,
      selectedRole: rp.selectedRole,
      audioGroups: audioGroupsPayload(),
    }
  }

  async function notifyStateChange(type, payload = null, { skipOverlayPush = false } = {}) {
    let snap = null
    if (type !== 'ui-command') {
      stateVersion += 1
      snap = buildFullStateSnapshot()
      if (stateWaiters.size > 0) {
        for (const w of Array.from(stateWaiters)) {
          stateWaiters.delete(w)
          try { w.resolve(snap) } catch {}
        }
      }
    }
    if (!skipOverlayPush && overlayStateChangeHandler) {
      try { await overlayStateChangeHandler({ type, payload, version: stateVersion, snapshot: snap }) } catch {}
    }
  }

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
    const exts = fmt === 'gif' ? ['gif', 'webp', 'png'] : ['webp', 'png', 'gif']
    for (const ext of exts) {
      const p = resolveSafeMediaFile(rolesDir, id, ext, ['webp', 'png', 'gif'])
      if (p && fs.existsSync(p)) return p
    }
    return ''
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
    if (!id || id === 'default' || !VALID_ID_RE.test(id)) return 'default'
    const idx = readRolesIndex()
    const role = idx.roles.find((r) => r && r.id === id)
    if (!role) return 'default'
    const imgPath = roleImageFilePath(id, role.format)
    return imgPath ? id : 'default'
  }

  async function getPilotDispatchStatus() {
    const selectedRole = getSelectedRole()
    const catSkinAvailable = Boolean(resolveRoleDefaultSkinFile('cat_ride_jiang', dataDir))
    const overlaySettings = readOverlaySettings({ dataDir })
    return readPilotDispatchFromPanelBus({
      selectedRole,
      catSkinAvailable,
      linkedSkinAutoSwitch: overlaySettings.linkedSkinAutoSwitch !== false,
      env,
      fetchImpl,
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
        url: r.id === 'default' ? '/xiaojiang/image.webp' : `/xiaojiang/role-image.webp?id=${encodeURIComponent(r.id)}`,
        pinned: Boolean(r.pinnedAt && r.pinnedAt > 0),
        pinnedAt: r.pinnedAt || null,
        createdAt: r.createdAt || null,
        format: r.format === 'gif' || r.format === 'apng' || r.format === 'webp' ? r.format : 'png',
      })),
    }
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

  function readSizeConfig() {
    const def = defaultSizeConfig()
    const parsed = readJsonSafe(sizePath, null)
    if (!parsed || typeof parsed !== 'object') return def
    const customGroups = readAudioIndex().groups
    return {
      scale: typeof parsed.scale === 'number' && Number.isFinite(parsed.scale) ? parsed.scale : def.scale,
      sound: parsed.sound !== false,
      vol: typeof parsed.vol === 'number' && Number.isFinite(parsed.vol) ? parsed.vol : def.vol,
      soundSet: normalizeSoundSetId(typeof parsed.soundSet === 'string' && parsed.soundSet ? parsed.soundSet : def.soundSet, customGroups),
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
    const customGroups = readAudioIndex().groups
    const pickB = (v, cur) => (typeof v === 'boolean' ? v : cur)
    const pickN = (v, cur) => (typeof v === 'number' && Number.isFinite(v) ? v : cur)
    const pickS = (v, cur) => (typeof v === 'string' && v ? v : cur)
    const clampScale = (v) => Math.round(Math.max(0.5, Math.min(2.0, v)) * 20) / 20
    const next = {
      scale: clampScale(pickN(patch.scale, old.scale)),
      sound: pickB(patch.sound, old.sound),
      vol: pickN(patch.vol, old.vol),
      soundSet: normalizeSoundSetId(pickS(patch.soundSet, old.soundSet), customGroups),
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
    const idx = readAudioIndex()
    if (saved.taskEnd && typeof saved.taskEnd === 'object') {
      def.taskEnd = { ...def.taskEnd, ...saved.taskEnd }
      def.taskEnd.sel = normalizeEventSel(def.taskEnd.sel, idx.fragments, idx.groups)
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
          if (typeof def.events[k].sel === 'string') {
            def.events[k].sel = normalizeEventSel(def.events[k].sel, idx.fragments, idx.groups)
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
    const audioIdx = readAudioIndex()
    if (cur.taskEnd && typeof cur.taskEnd.sel === 'string') {
      cur.taskEnd.sel = normalizeEventSel(cur.taskEnd.sel, audioIdx.fragments, audioIdx.groups)
    }
    if (cur.events && typeof cur.events === 'object') {
      for (const k of Object.keys(cur.events)) {
        if (cur.events[k] && typeof cur.events[k].sel === 'string') {
          cur.events[k].sel = normalizeEventSel(cur.events[k].sel, audioIdx.fragments, audioIdx.groups)
        }
      }
    }
    writeJsonAtomic(usageSettingsPath, cur)
    return { ok: true, settings: cur }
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
    const presets = PRESET_ORDER.map((id) => ({
      ...PRESET_GROUPS[id],
      pinned: false,
      pinnedAt: null,
      createdAt: 0,
    }))
    return pinned.concat(presets, unpinned)
  }

  function loadAudioFragmentBytes(fragId) {
    const id = String(fragId || '').trim()
    if (!VALID_ID_RE.test(id)) return null
    const preset = PRESET_FRAGMENTS[id]
    if (preset) {
      const p = resolveMediaFile(preset.media)
      if (!p) return null
      try {
        return { bytes: fs.readFileSync(p), mime: preset.mime }
      } catch {
        return null
      }
    }
    for (const ext of ['wav', 'mp3', 'ogg']) {
      const p = resolveSafeMediaFile(audioDir, id, ext, ['wav', 'mp3', 'ogg'])
      if (!p) continue
      try {
        if (fs.existsSync(p)) return { bytes: fs.readFileSync(p), mime: MIME_BY_EXT[`.${ext}`] || 'audio/wav' }
      } catch {}
    }
    return null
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
        url: `/xiaojiang/bubble-img.png?id=${encodeURIComponent(d.id)}`,
        createdAt: null,
        builtin: true,
      }))
    const custom = index.images
      .filter((im) => im && !REMOVED_BUBBLE_IMG_IDS.has(im.id))
      .slice()
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .map((im) => ({
        id: im.id,
        name: String(im.name || im.id),
        format: im.format === 'gif' ? 'gif' : (im.format === 'webp' ? 'webp' : 'png'),
        url: `/xiaojiang/bubble-img.png?id=${encodeURIComponent(im.id)}`,
        createdAt: im.createdAt || null,
      }))
    return { ok: true, images: builtins.concat(custom) }
  }

  function redactSecrets(text) {
    let out = String(text ?? '')
    for (const [k, v] of Object.entries(env || process.env)) {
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

  async function invokeRoute({ method = 'GET', url = '/xiaojiang/balance.json', body = '', source = 'http' } = {}) {
    const skipOverlayPush = source === 'overlay-bridge'
    let parsed
    try {
      parsed = new URL(String(url || ''), 'http://127.0.0.1')
    } catch {
      return jsonReply({ ok: false, error: 'Invalid route URL' }, 400)
    }

    const pathname = parsed.pathname
    if (!pathname.startsWith('/xiaojiang/')) {
      return jsonReply({ ok: false, error: 'Route outside /xiaojiang/' }, 404)
    }

    const upperMethod = String(method || 'GET').toUpperCase()

    try {
      if (pathname === '/xiaojiang/balance.json') {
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
        const h5Pct = agQuota?.ok ? (agQuota.gemini?.h5?.remainingPct ?? null) : null
        const wkPct = agQuota?.ok ? (agQuota.gemini?.weekly?.remainingPct ?? null) : null
        const pilotDispatch = await getPilotDispatchStatus()
        return jsonReply({
          ok: true,
          mode: 'antigravity',
          version: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
          selectedRole: pilotDispatch.selectedRole,
          pilotDispatch,
          tokenUnit,
          linkedSkinAutoSwitch: overlaySettings.linkedSkinAutoSwitch !== false,
          modelHairpin: overlaySettings.modelHairpin !== false,
          clickRefreshCooldownSec,
          ...(clickRefresh ? { clickRefresh } : {}),
          primaryTitle: agQuota?.display?.title || 'Gemini 5小时 / 本周额度',
          totalBalance: h5Pct,
          bonusBalance: wkPct,
          rechargeBalance: h5Pct,
          currency: '%',
          todayTokens: tokenUsage.todayTokens,
          todayTokensFormatted: tokenUsage.todayFormatted,
          todayTokensZh: tokenUsage.todayFormattedZh,
          todayTokensEn: tokenUsage.todayFormattedEn,
          byModel: tokenUsage.byModel,
          todayUsage: tokenUsage.todayTokens,
          todayUsageLabel: '今日已用',
          antigravityQuota: agQuota,
          stale: Boolean(agQuota?.stale),
          isPeak: false,
          peakNextChangeAt: null,
          peakHolidays: [],
        })
      }

      if (upperMethod === 'GET' && pathname === '/xiaojiang/widget-core.js') {
        if (!embeddedWidgetScriptCache) embeddedWidgetScriptCache = buildEmbeddedXiaojiangScript()
        return {
          status: 200,
          headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' },
          isBinary: false,
          bodyText: embeddedWidgetScriptCache,
          bodyBase64: '',
        }
      }

      if (pathname === '/xiaojiang/pilot-status.json') {
        return jsonReply(await getPilotDispatchStatus())
      }

      if (pathname === '/xiaojiang/active-model.json') {
        const cid = parsed.searchParams.get('cid') || ''
        return jsonReply(readConversationActiveModel({ cid, appDataDir }))
      }

      if (pathname === '/xiaojiang/roles.json') {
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
          const declared = input.format === 'gif' ? 'gif' : (input.format === 'apng' ? 'apng' : (input.format === 'webp' ? 'webp' : null))
          const fmt = declared || (m[1] === 'gif' ? 'gif' : (m[1] === 'webp' ? 'webp' : 'png'))
          const id = `role_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
          const ext = fmt === 'gif' ? 'gif' : (fmt === 'webp' ? 'webp' : 'png')
          fs.mkdirSync(rolesDir, { recursive: true })
          const safeRolePath = resolveSafeMediaFile(rolesDir, id, ext, ['webp', 'png', 'gif'])
          if (!safeRolePath) return jsonReply({ ok: false, error: 'invalid role id' }, 400)
          fs.writeFileSync(safeRolePath, buf)
          const index = readRolesIndex()
          index.roles.push({ id, name, format: fmt, pinnedAt: null, createdAt: Date.now() })
          writeRolesIndex(index)
          const rp = rolesPayload()
          await notifyStateChange('roles', rp, { skipOverlayPush })
          return jsonReply(rp)
        }
        return jsonReply(rolesPayload())
      }

      if (pathname === '/xiaojiang/role-select.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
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
        await notifyStateChange('role', { selectedRole: id }, { skipOverlayPush })
        return jsonReply({ ok: true, selectedRole: id })
      }

      if (pathname === '/xiaojiang/role-pin.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const id = String(input.id || '').trim()
        if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: 'invalid role id' }, 400)
        const index = readRolesIndex()
        const role = index.roles.find((r) => r && r.id === id)
        if (!role) return jsonReply({ ok: false, error: 'role not found' }, 404)
        role.pinnedAt = input.pinned === true ? Date.now() : null
        writeRolesIndex(index)
        const rp = rolesPayload()
        await notifyStateChange('roles', rp, { skipOverlayPush })
        return jsonReply(rp)
      }

      if (pathname === '/xiaojiang/role-delete.json' && (upperMethod === 'POST' || upperMethod === 'PUT' || upperMethod === 'DELETE')) {
        const input = await readRequestJson(body)
        const id = String(input.id || '').trim()
        if (id === 'default' || BUNDLED_SKIN_IDS.has(id)) return jsonReply({ ok: false, error: 'cannot delete bundled role' }, 400)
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
        const rp = rolesPayload()
        await notifyStateChange('roles', rp, { skipOverlayPush })
        return jsonReply(rp)
      }

      if (pathname === '/xiaojiang/image.png' || pathname === '/xiaojiang/image.webp') {
        const frame = resolveExpressionFrame(parsed.searchParams.get('frame'))
        const p = resolveFrameSkinFile(frame, dataDir, 'default')
        if (!p) return textReply('image unavailable', 404)
        return binaryReply(fs.readFileSync(p), mimeForFile(p, 'image/webp'))
      }

      if (pathname === '/xiaojiang/role-image.png' || pathname === '/xiaojiang/role-image.webp') {
        const id = String(parsed.searchParams.get('id') || '').trim()
        const frame = parsed.searchParams.get('frame')
        if (id === 'default') {
          const p = resolveFrameSkinFile(frame, dataDir, 'default')
          if (!p) return textReply('role image unavailable', 404)
          return binaryReply(fs.readFileSync(p), mimeForFile(p, 'image/webp'))
        }
        if (!VALID_ID_RE.test(id)) return textReply('role image unavailable', 404)
        const index = readRolesIndex()
        const role = index.roles.find((r) => r && r.id === id)
        const framePath = resolveFrameSkinFile(frame, dataDir, id)
        const imgPath = framePath || roleImageFilePath(id, role?.format)
        if (!imgPath) return textReply('role image unavailable', 404)
        return binaryReply(fs.readFileSync(imgPath), mimeForFile(imgPath, 'image/webp'))
      }

      if (pathname === '/xiaojiang/size.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') {
          const input = await readRequestJson(body)
          if (typeof input.scale !== 'number' || !Number.isFinite(input.scale)) {
            return jsonReply({ ok: false, error: 'missing scale' }, 400)
          }
          const saved = writeSizeConfig(input)
          await notifyStateChange('size', saved, { skipOverlayPush })
          return jsonReply(saved)
        }
        return jsonReply({
          ok: true,
          ...readSizeConfig(),
          version: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
        })
      }

      if (pathname === '/xiaojiang/bubble.json') {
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
          await notifyStateChange('bubble', cfg, { skipOverlayPush })
          return jsonReply({ ok: true, config: cfg })
        }
        return jsonReply({ ok: true, config: readBubbleConfig() })
      }

      if (pathname === '/xiaojiang/audio.json') {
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
            const out = { ok: true, id, fragments: audioFragmentsPayload() }
            await notifyStateChange('audio', out, { skipOverlayPush })
            return jsonReply(out)
          }
          if (action === 'save-group') {
            const id = String(input.id || '')
            const name = String(input.name || '').trim().slice(0, 20) || '未命名音效组'
            const press = String(input.press ?? '')
            const release = String(input.release ?? '')
            const validIds = new Set(audioFragmentsPayload().map((f) => f.id))
            const validPress = press === '' ? '' : (validIds.has(press) ? press : PRESET_GROUPS['00'].press)
            const validRelease = release === '' ? '' : (validIds.has(release) ? release : PRESET_GROUPS['00'].release)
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
            const out = { ok: true, groups: audioGroupsPayload() }
            await notifyStateChange('audio', out, { skipOverlayPush })
            return jsonReply(out)
          }
          if (action === 'delete-group') {
            const id = String(input.id || '').trim()
            if (Object.prototype.hasOwnProperty.call(PRESET_GROUPS, id)) {
              return jsonReply({ ok: false, error: 'cannot delete preset group' }, 400)
            }
            if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: 'invalid group id' }, 400)
            index.groups = index.groups.filter((g) => g.id !== id)
            writeAudioIndex(index)
            const out = { ok: true, groups: audioGroupsPayload() }
            await notifyStateChange('audio', out, { skipOverlayPush })
            return jsonReply(out)
          }
          if (action === 'delete-fragment') {
            const id = String(input.id || '').trim()
            if (Object.prototype.hasOwnProperty.call(PRESET_FRAGMENTS, id)) {
              return jsonReply({ ok: false, error: 'cannot delete preset fragment' }, 400)
            }
            if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: 'invalid fragment id' }, 400)
            index.fragments = index.fragments.filter((f) => f.id !== id)
            writeAudioIndex(index)
            for (const ext of ['wav', 'mp3', 'ogg']) {
              const p = resolveSafeMediaFile(audioDir, id, ext, ['wav', 'mp3', 'ogg'])
              if (p && fs.existsSync(p)) { try { fs.unlinkSync(p) } catch {} }
            }
            const out = { ok: true, fragments: audioFragmentsPayload(), groups: audioGroupsPayload() }
            await notifyStateChange('audio', out, { skipOverlayPush })
            return jsonReply(out)
          }
          if (action === 'pin-group') {
            const id = String(input.id || '')
            const g = index.groups.find((x) => x.id === id)
            if (!g) return jsonReply({ ok: false, error: 'group not found' }, 404)
            g.pinnedAt = input.pinned === true ? Date.now() : null
            writeAudioIndex(index)
            const out = { ok: true, groups: audioGroupsPayload() }
            await notifyStateChange('audio', out, { skipOverlayPush })
            return jsonReply(out)
          }
          return jsonReply({ ok: false, error: 'unknown action' }, 400)
        }
        return jsonReply({
          ok: true,
          groups: audioGroupsPayload(),
          fragments: audioFragmentsPayload(),
        })
      }

      if (pathname === '/xiaojiang/audio-file' || pathname === '/xiaojiang/audio-fragment' || pathname === '/xiaojiang/audio-fragment.wav') {
        const id = String(parsed.searchParams.get('id') || '').trim()
        const loaded = loadAudioFragmentBytes(id)
        if (!loaded) return textReply('audio fragment unavailable', 404)
        return binaryReply(loaded.bytes, loaded.mime)
      }

      if (pathname === '/xiaojiang/sound/press.mp3' || pathname === '/xiaojiang/sound/release.mp3') {
        const slot = pathname.endsWith('release.mp3') ? 'release' : 'press'
        const customGroups = readAudioIndex().groups
        const setName = normalizeSoundSetId(parsed.searchParams.get('set') || '00', customGroups)
        const presetGrp = PRESET_GROUPS[setName]
        if (presetGrp) {
          const fragId = typeof presetGrp[slot] === 'string' ? presetGrp[slot] : ''
          if (fragId === '') {
            return { status: 204, headers: { 'cache-control': 'no-store' }, isBinary: false, bodyText: '', bodyBase64: '' }
          }
          const loaded = loadAudioFragmentBytes(fragId)
          if (!loaded) return textReply('sound unavailable', 404)
          return binaryReply(loaded.bytes, loaded.mime)
        }
        const grp = customGroups.find((g) => g.id === setName)
        if (grp) {
          const fragId = typeof grp[slot] === 'string' ? grp[slot] : ''
          if (fragId === '') {
            return { status: 204, headers: { 'cache-control': 'no-store' }, isBinary: false, bodyText: '', bodyBase64: '' }
          }
          const loaded = loadAudioFragmentBytes(fragId)
          if (loaded) return binaryReply(loaded.bytes, loaded.mime)
        }
        const fallback = loadAudioFragmentBytes(PRESET_GROUPS['00'][slot])
        if (!fallback) return textReply('sound unavailable', 404)
        return binaryReply(fallback.bytes, fallback.mime)
      }

      if (pathname === '/xiaojiang/bubble-imgs.json') {
        return jsonReply(bubbleImgPayload())
      }

      if (pathname === '/xiaojiang/bubble-img-upload.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const action = String(input.action || '')
        const index = readBubbleImgIndex()
        if (action === 'upload') {
          const name = String(input.name || '').trim().slice(0, 40) || ''
          const m = /^data:image\/(png|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(input.data || '').trim())
          if (!m) return jsonReply({ ok: false, error: 'invalid image data' }, 400)
          const format = m[1] === 'gif' ? 'gif' : (m[1] === 'webp' ? 'webp' : 'png')
          const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64')
          if (buf.length < 64 || buf.length > 8 * 1024 * 1024) {
            return jsonReply({ ok: false, error: 'image too large' }, 400)
          }
          const id = `bimg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
          const safePath = resolveSafeMediaFile(bubbleImgDir, id, format, ['webp', 'png', 'gif'])
          if (!safePath) return jsonReply({ ok: false, error: 'invalid image id' }, 400)
          fs.mkdirSync(bubbleImgDir, { recursive: true })
          fs.writeFileSync(safePath, buf)
          index.images.push({ id, name, format, createdAt: Date.now() })
          writeBubbleImgIndex(index)
          return jsonReply(bubbleImgPayload())
        }
        if (action === 'delete') {
          const id = String(input.id || '').trim()
          if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: 'invalid image id' }, 400)
          const img = index.images.find((x) => x.id === id)
          if (!img) return jsonReply({ ok: false, error: 'image not found' }, 404)
          index.images = index.images.filter((x) => x.id !== id)
          writeBubbleImgIndex(index)
          const ext = ['webp', 'png', 'gif'].includes(img.format) ? img.format : 'png'
          const safePath = resolveSafeMediaFile(bubbleImgDir, id, ext, ['webp', 'png', 'gif'])
          if (safePath && fs.existsSync(safePath)) { try { fs.unlinkSync(safePath) } catch {} }
          return jsonReply(bubbleImgPayload())
        }
        return jsonReply({ ok: false, error: 'unknown action' }, 400)
      }

      if (pathname === '/xiaojiang/bubble-img' || pathname === '/xiaojiang/bubble-img.png') {
        const id = String(parsed.searchParams.get('id') || '').trim()
        if (!VALID_ID_RE.test(id) || REMOVED_BUBBLE_IMG_IDS.has(id)) return textReply('bubble image unavailable', 404)
        const index = readBubbleImgIndex()
        const custom = index.images.find((x) => x.id === id)
        if (custom) {
          const ext = ['webp', 'png', 'gif'].includes(custom.format) ? custom.format : 'png'
          const p = resolveSafeMediaFile(bubbleImgDir, id, ext, ['webp', 'png', 'gif'])
          if (p && fs.existsSync(p)) {
            return binaryReply(fs.readFileSync(p), mimeForFile(p, 'image/png'))
          }
        }
        return textReply('bubble image unavailable', 404)
      }

      if (pathname === '/xiaojiang/about.json') {
        const { tokenUnit } = readPrefs()
        const tokenUsage = getTodayTokenUsage({ unit: tokenUnit, appDataDir })
        const quota = await getAntigravityQuota({ force: false }).catch(() => null)
        const trackedFiles = [
          ['偏好设置', prefsPath],
          ['外观/设置', sizePath],
          ['泡泡配置', bubblePath],
          ['音效/提示设置', usageSettingsPath],
          ['角色索引', rolesIndexPath],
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
            turns: tokenUsage.turns,
          },
          quotaStatus: quota ? { ok: Boolean(quota.ok), source: quota.source, stale: Boolean(quota.stale) } : null,
          files: trackedFiles,
        })
      }

      if (pathname === '/xiaojiang/usage-settings.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') {
          const input = await readRequestJson(body)
          const saved = writeUsageSettings(input)
          await notifyStateChange('usage-settings', saved.settings, { skipOverlayPush })
          return jsonReply(saved)
        }
        return jsonReply({ ok: true, settings: readUsageSettings() })
      }

      if (pathname === '/xiaojiang/agy-quota-push.json' && upperMethod === 'POST') {
        const payload = await readRequestJson(body)
        const saved = saveRendererQuotaSnapshot(payload, { dataDir })
        return jsonReply({ ok: true, antigravityQuota: saved })
      }

      if (pathname === '/xiaojiang/prefs.json') {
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
          await notifyStateChange('prefs', next, { skipOverlayPush })
          return jsonReply({ ok: true, ...next })
        }
        return jsonReply({ ok: true, ...readPrefs() })
      }

      if (pathname === '/xiaojiang/agy-config.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') {
          const patch = await readRequestJson(body)
          if (patch.tokenUnit === 'zh' || patch.tokenUnit === 'en') {
            writePrefs({ tokenUnit: patch.tokenUnit })
          }
          const next = writeOverlaySettings(patch, { dataDir })
          const settings = { ...next, tokenUnit: readPrefs().tokenUnit }
          try { await overlayConfigChangeHandler?.(settings) } catch {}
          await notifyStateChange('agy-config', settings, { skipOverlayPush })
          return jsonReply({
            ok: true,
            settings,
            overlay: overlayStatusProvider ? overlayStatusProvider() : null,
          })
        }
        const settings = { ...readOverlaySettings({ dataDir }), tokenUnit: readPrefs().tokenUnit }
        return jsonReply({
          ok: true,
          settings,
          overlay: overlayStatusProvider ? overlayStatusProvider() : null,
        })
      }

      if (pathname === '/xiaojiang/state-wait.json') {
        const since = Number(parsed.searchParams.get('since') || 0)
        const rawTimeout = Number(parsed.searchParams.get('timeoutMs') || 10000)
        const timeoutMs = Number.isFinite(rawTimeout) ? Math.max(50, Math.min(12000, Math.round(rawTimeout))) : 10000
        if (!Number.isFinite(since) || since < stateVersion) {
          return jsonReply(buildFullStateSnapshot())
        }
        const snap = await new Promise((resolve) => {
          const waiter = {
            resolve(val) {
              clearTimeout(timer)
              resolve(val)
            },
          }
          const timer = setTimeout(() => {
            stateWaiters.delete(waiter)
            resolve({ ok: true, version: stateVersion, changed: false })
          }, timeoutMs)
          if (timer.unref) timer.unref()
          stateWaiters.add(waiter)
        })
        return jsonReply(snap)
      }

      if (pathname === '/xiaojiang/ui-command.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await readRequestJson(body)
        const kind = String(input.kind || '').trim()
        const allowed = new Set(['role-import', 'sound', 'bubble', 'snap', 'res'])
        if (!allowed.has(kind)) return jsonReply({ ok: false, error: 'unknown command' }, 400)
        await notifyStateChange('ui-command', { kind })
        return jsonReply({ ok: true, kind })
      }

      if (pathname === '/xiaojiang/update-check.json') {
        return jsonReply({
          ok: true,
          current: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
          latest: PLUGIN_VERSION,
          hasUpdate: false,
          source: 'local',
        })
      }

      return jsonReply({ ok: false, error: `Unknown route: ${pathname}` }, 404)
    } catch (err) {
      return jsonReply({ ok: false, error: redactSecrets(String(err?.message || err)) }, 500)
    }
  }

  function dispose() {
    for (const w of Array.from(stateWaiters)) {
      stateWaiters.delete(w)
      try { w.resolve({ ok: true, version: stateVersion, changed: false }) } catch {}
    }
  }

  return {
    dataDir,
    pluginRoot: PLUGIN_ROOT,
    version: PLUGIN_VERSION,
    versionLabel: VERSION_LABEL,
    getPrefs: readPrefs,
    writePrefs,
    getSelectedRole,
    getPilotDispatchStatus,
    getAntigravityQuota,
    getTodayTokenUsage: (opts = {}) => getTodayTokenUsage({ unit: readPrefs().tokenUnit, appDataDir, ...opts }),
    formatTokenCount,
    invokeRoute,
    setOverlayHooks({ getStatus, onConfigChange, onStateChange } = {}) {
      overlayStatusProvider = typeof getStatus === 'function' ? getStatus : null
      overlayConfigChangeHandler = typeof onConfigChange === 'function' ? onConfigChange : null
      overlayStateChangeHandler = typeof onStateChange === 'function' ? onStateChange : null
    },
    redactSecrets,
    maskPath: (p) => maskPath(p, dataDir),
    dispose,
  }
}
