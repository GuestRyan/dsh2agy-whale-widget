import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_CLICK_REFRESH_COOLDOWN_SEC,
  fetchAntigravityQuota,
  normalizeClickRefreshCooldownSec,
  readOverlaySettings,
  resolveXiaojiangDataDir,
  saveRendererQuotaSnapshot,
  writeOverlaySettings,
} from './quota.mjs'
import { formatTokenCount, getTodayTokenUsage } from './tokens.mjs'
import { readConversationActiveModel } from './active-model.mjs'
import { readPilotDispatchFromPanelBus } from './pilot-events.mjs'
import { buildEmbeddedWidgetScript } from './widget-client.mjs'

export const PLUGIN_VERSION = '1.0.0'
export const VERSION_LABEL = `V${PLUGIN_VERSION}`
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))
export const PLUGIN_ROOT = path.resolve(MODULE_DIR, '..')

const VALID_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const EXPRESSION_FRAMES = new Set(['idle', 'eat', 'wait', 'xd', 'grin'])
const REMOVED_AUDIO_IDS = new Set(['ya1', 'ya2', 'd1', 'd2', 'duck', 'fx1'])
const REMOVED_BUBBLE_IMG_IDS = new Set(['bimg_money1', 'bimg_petpet'])
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024

const MIME_BY_EXT = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

function writeJsonAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, filePath)
  } catch (err) {
    try { fs.unlinkSync(tmp) } catch {}
    throw err
  }
}

function sanitizeRoleId(id) {
  const s = String(id || '').trim()
  if (!s || s === 'whale_classic' || !VALID_ID_RE.test(s)) return 'default'
  return s
}

function sanitizeSoundSet(id) {
  const s = String(id || '').trim()
  if (!s || s === 'duck' || s === 'fx1') return 'default'
  return VALID_ID_RE.test(s) ? s : 'default'
}

function defaultSizeConfig() {
  return {
    scale: 1,
    sound: true,
    vol: 0.9,
    soundSet: 'default',
    bubbleOn: true,
    pressOn: true,
    menuBtnHide: false,
  }
}

function defaultBubbleConfig() {
  return {
    v: 1,
    title: 'Gemini 5h / 周额度',
    note: '',
    imgId: '',
  }
}

function parseDataUrlOrBase64(raw, allowedMimes) {
  const text = String(raw || '').trim()
  if (!text) return null
  const m = /^data:([A-Za-z0-9/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(text)
  if (!m) return null
  const mime = m[1].toLowerCase()
  if (!allowedMimes.has(mime)) return null
  const b64 = m[2].replace(/\s+/g, '')
  const buf = Buffer.from(b64, 'base64')
  if (!buf.length || buf.length > MAX_UPLOAD_BYTES) return null
  return { mime, bytes: buf }
}

function resolveSafeMediaFile(baseDir, id, ext, allowedExts) {
  const safeId = String(id || '').trim()
  if (!VALID_ID_RE.test(safeId) || !allowedExts.includes(ext)) return null
  const root = path.resolve(baseDir)
  const resolved = path.resolve(root, `${safeId}.${ext}`)
  if (!resolved.startsWith(root + path.sep)) return null
  return resolved
}

function copyFileSafe(src, dst) {
  try {
    if (!fs.existsSync(src) || fs.existsSync(dst)) return false
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.copyFileSync(src, dst)
    return true
  } catch {
    return false
  }
}

export function migrateFromLegacyWhaleDataDir(dataDir, legacyDir) {
  const sentinelPath = path.join(dataDir, '.legacy-migrated.json')
  const targetPrefs = path.join(dataDir, 'prefs.json')
  if (fs.existsSync(sentinelPath) || fs.existsSync(targetPrefs)) return false
  const srcDir = legacyDir || path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh2agy-whale-widget')
  if (!fs.existsSync(srcDir) || path.resolve(srcDir) === path.resolve(dataDir)) return false

  fs.mkdirSync(dataDir, { recursive: true })
  const oldOv = readJsonSafe(path.join(srcDir, 'overlay-settings.json'), null)
  if (oldOv) {
    writeOverlaySettings({
      globalOverlay: oldOv.globalOverlay !== false,
      showBadge: oldOv.showBadge !== false,
      linkedSkinAutoSwitch: oldOv.linkedSkinAutoSwitch !== false,
      modelHairpin: oldOv.modelHairpin !== false,
      clickRefreshCooldownSec: normalizeClickRefreshCooldownSec(oldOv.clickRefreshCooldownSec),
    }, { dataDir })
  }

  const oldSize = readJsonSafe(path.join(srcDir, 'size.json'), null)
  if (oldSize) {
    writeJsonAtomic(path.join(dataDir, 'size.json'), {
      scale: Number.isFinite(Number(oldSize.scale)) ? Math.max(0.5, Math.min(2.2, Number(oldSize.scale))) : 1,
      sound: oldSize.sound !== false,
      vol: Number.isFinite(Number(oldSize.vol)) ? Math.max(0, Math.min(1, Number(oldSize.vol))) : 0.9,
      soundSet: sanitizeSoundSet(oldSize.soundSet),
      bubbleOn: oldSize.bubbleOn !== false,
      pressOn: oldSize.pressOn !== false,
      menuBtnHide: oldSize.menuBtnHide === true,
    })
  }

  // Migrate user-uploaded custom audio (skip removed presets)
  const oldAudioIdx = readJsonSafe(path.join(srcDir, 'audio', 'audio.json'), null)
  if (oldAudioIdx && Array.isArray(oldAudioIdx.fragments)) {
    const kept = []
    for (const frag of oldAudioIdx.fragments) {
      if (!frag || !VALID_ID_RE.test(String(frag.id || '')) || REMOVED_AUDIO_IDS.has(frag.id)) continue
      const ext = ['mp3', 'ogg', 'wav'].find((e) => fs.existsSync(path.join(srcDir, 'audio', `${frag.id}.${e}`)))
      if (!ext) continue
      copyFileSafe(path.join(srcDir, 'audio', `${frag.id}.${ext}`), path.join(dataDir, 'audio', `${frag.id}.${ext}`))
      kept.push({ id: frag.id, name: String(frag.name || frag.id).slice(0, 32), ext, createdAt: Number(frag.createdAt) || Date.now() })
    }
    if (kept.length) {
      writeJsonAtomic(path.join(dataDir, 'audio', 'audio.json'), { version: 1, fragments: kept })
    }
  }

  // Migrate user-uploaded custom bubble images (skip removed built-ins)
  const oldImgIdx = readJsonSafe(path.join(srcDir, 'bubble-imgs', 'bubble-imgs.json'), null)
  if (oldImgIdx && Array.isArray(oldImgIdx.images)) {
    const kept = []
    for (const im of oldImgIdx.images) {
      if (!im || !VALID_ID_RE.test(String(im.id || '')) || REMOVED_BUBBLE_IMG_IDS.has(im.id)) continue
      const ext = ['webp', 'png', 'gif'].find((e) => fs.existsSync(path.join(srcDir, 'bubble-imgs', `${im.id}.${e}`)))
      if (!ext) continue
      copyFileSafe(path.join(srcDir, 'bubble-imgs', `${im.id}.${ext}`), path.join(dataDir, 'bubble-imgs', `${im.id}.${ext}`))
      kept.push({ id: im.id, name: String(im.name || im.id).slice(0, 32), format: ext, createdAt: Number(im.createdAt) || Date.now() })
    }
    if (kept.length) {
      writeJsonAtomic(path.join(dataDir, 'bubble-imgs', 'bubble-imgs.json'), { version: 1, images: kept })
    }
  }

  // Write prefs.json and completion sentinel last so partial failures retry cleanly.
  const oldPrefs = readJsonSafe(path.join(srcDir, 'prefs.json'), null)
  if (oldPrefs) {
    writeJsonAtomic(targetPrefs, {
      selectedRole: sanitizeRoleId(oldPrefs.selectedRole),
      tokenUnit: oldPrefs.tokenUnit === 'en' ? 'en' : 'zh',
    })
  } else {
    writeJsonAtomic(targetPrefs, { selectedRole: 'default', tokenUnit: 'zh' })
  }
  writeJsonAtomic(sentinelPath, { version: 1, migratedAtMs: Date.now() })
  return true
}

function jsonReply(payload, status = 200) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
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
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    isBinary: false,
    bodyText: String(text),
    bodyBase64: '',
  }
}

export async function createXiaojiangHost(options = {}) {
  const dataDir = resolveXiaojiangDataDir(options.dataDir)
  const appDataDir = options.appDataDir ? path.resolve(String(options.appDataDir)) : undefined
  const env = options.env || process.env
  const fetchImpl = options.fetchImpl || globalThis.fetch
  fs.mkdirSync(dataDir, { recursive: true })
  if (options.migrateLegacy !== false) {
    migrateFromLegacyWhaleDataDir(dataDir, options.legacyDataDir)
  }

  const skinsDir = path.join(PLUGIN_ROOT, 'assets', 'skins')
  const mediaDir = path.join(PLUGIN_ROOT, 'assets', 'media')
  const rolesDir = path.join(dataDir, 'roles')
  const rolesIndexPath = path.join(rolesDir, 'roles.json')
  const prefsPath = path.join(dataDir, 'prefs.json')
  const sizePath = path.join(dataDir, 'size.json')
  const bubblePath = path.join(dataDir, 'bubble.json')
  const audioDir = path.join(dataDir, 'audio')
  const audioIndexPath = path.join(audioDir, 'audio.json')
  const bubbleImgDir = path.join(dataDir, 'bubble-imgs')
  const bubbleImgIndexPath = path.join(bubbleImgDir, 'bubble-imgs.json')

  let overlayStatusProvider = null
  let overlayConfigChangeHandler = null
  let lastClickForceRefreshAt = 0
  let embeddedCoreCache = ''

  const bundledRoles = (() => {
    const parsed = readJsonSafe(path.join(skinsDir, 'roles.json'), null)
    return Array.isArray(parsed?.roles) ? parsed.roles : [
      { id: 'default', name: '默认', format: 'webp', frames: ['eat', 'grin', 'wait', 'xd'], pinnedAt: 1, createdAt: 0 },
    ]
  })()
  const bundledRoleIds = new Set(bundledRoles.map((r) => r.id))

  function readCustomRoles() {
    const parsed = readJsonSafe(rolesIndexPath, null)
    if (!parsed || !Array.isArray(parsed.roles)) return []
    return parsed.roles.filter((r) => r && r.id && !bundledRoleIds.has(r.id) && r.id !== 'whale_classic' && VALID_ID_RE.test(r.id))
  }

  function listRoles() {
    return bundledRoles.concat(readCustomRoles())
  }

  function readPrefs() {
    const parsed = readJsonSafe(prefsPath, null)
    return {
      selectedRole: sanitizeRoleId(parsed?.selectedRole),
      tokenUnit: parsed?.tokenUnit === 'en' ? 'en' : 'zh',
    }
  }

  function writePrefs(patch = {}) {
    const cur = readPrefs()
    const next = {
      selectedRole: patch.selectedRole !== undefined ? sanitizeRoleId(patch.selectedRole) : cur.selectedRole,
      tokenUnit: patch.tokenUnit === 'en' ? 'en' : (patch.tokenUnit === 'zh' ? 'zh' : cur.tokenUnit),
    }
    writeJsonAtomic(prefsPath, next)
    return next
  }

  function resolveSkinFile(roleId, frame = '') {
    const safeId = VALID_ID_RE.test(String(roleId || '')) ? String(roleId) : 'default'
    const safeFrame = EXPRESSION_FRAMES.has(String(frame || '').toLowerCase()) ? String(frame).toLowerCase() : ''
    if (bundledRoleIds.has(safeId)) {
      if (safeFrame && safeFrame !== 'idle') {
        const framePath = path.join(skinsDir, `${safeId}_${safeFrame}.webp`)
        if (fs.existsSync(framePath)) return { file: framePath, mime: 'image/webp' }
      }
      const basePath = path.join(skinsDir, `${safeId}.webp`)
      if (fs.existsSync(basePath)) return { file: basePath, mime: 'image/webp' }
    }
    for (const ext of ['webp', 'png', 'gif']) {
      const customPath = path.join(rolesDir, `${safeId}.${ext}`)
      if (fs.existsSync(customPath)) return { file: customPath, mime: MIME_BY_EXT[`.${ext}`] }
    }
    const fallback = path.join(skinsDir, 'default.webp')
    return fs.existsSync(fallback) ? { file: fallback, mime: 'image/webp' } : null
  }

  function getSelectedRole() {
    const prefId = readPrefs().selectedRole
    if (!prefId || prefId === 'default') return 'default'
    if (listRoles().some((r) => r.id === prefId)) {
      const hit = resolveSkinFile(prefId)
      if (hit) return prefId
    }
    return 'default'
  }

  function rolesPayload() {
    const selectedRole = getSelectedRole()
    return {
      ok: true,
      selectedRole,
      roles: listRoles().map((r) => ({
        id: r.id,
        name: String(r.name || r.id),
        builtin: bundledRoleIds.has(r.id),
        format: r.format || 'webp',
        frames: Array.isArray(r.frames) ? r.frames : [],
        url: `/xiaojiang/role-image.webp?id=${encodeURIComponent(r.id)}`,
      })),
    }
  }

  function readSizeConfig() {
    const def = defaultSizeConfig()
    const parsed = readJsonSafe(sizePath, null)
    if (!parsed) return def
    return {
      scale: Number.isFinite(Number(parsed.scale)) ? Math.max(0.5, Math.min(2.2, Number(parsed.scale))) : def.scale,
      sound: parsed.sound !== false,
      vol: Number.isFinite(Number(parsed.vol)) ? Math.max(0, Math.min(1, Number(parsed.vol))) : def.vol,
      soundSet: sanitizeSoundSet(parsed.soundSet),
      bubbleOn: parsed.bubbleOn !== false,
      pressOn: parsed.pressOn !== false,
      menuBtnHide: parsed.menuBtnHide === true,
    }
  }

  function writeSizeConfig(patch = {}) {
    const old = readSizeConfig()
    const next = {
      scale: Number.isFinite(Number(patch.scale)) ? Math.max(0.5, Math.min(2.2, Number(patch.scale))) : old.scale,
      sound: typeof patch.sound === 'boolean' ? patch.sound : old.sound,
      vol: Number.isFinite(Number(patch.vol)) ? Math.max(0, Math.min(1, Number(patch.vol))) : old.vol,
      soundSet: patch.soundSet !== undefined ? sanitizeSoundSet(patch.soundSet) : old.soundSet,
      bubbleOn: typeof patch.bubbleOn === 'boolean' ? patch.bubbleOn : old.bubbleOn,
      pressOn: typeof patch.pressOn === 'boolean' ? patch.pressOn : old.pressOn,
      menuBtnHide: typeof patch.menuBtnHide === 'boolean' ? patch.menuBtnHide : old.menuBtnHide,
      updatedAt: new Date().toISOString(),
    }
    writeJsonAtomic(sizePath, next)
    return { ok: true, ...next }
  }

  function readBubbleConfig() {
    const def = defaultBubbleConfig()
    const parsed = readJsonSafe(bubblePath, null)
    if (!parsed) return def
    return {
      v: 1,
      title: typeof parsed.title === 'string' ? parsed.title.slice(0, 60) : def.title,
      note: typeof parsed.note === 'string' ? parsed.note.slice(0, 140) : '',
      imgId: typeof parsed.imgId === 'string' && (!parsed.imgId || (VALID_ID_RE.test(parsed.imgId) && !REMOVED_BUBBLE_IMG_IDS.has(parsed.imgId))) ? parsed.imgId : '',
    }
  }

  function writeBubbleConfig(patch = {}) {
    const old = readBubbleConfig()
    const imgIdRaw = patch.imgId !== undefined ? String(patch.imgId || '').trim() : old.imgId
    const next = {
      v: 1,
      title: patch.title !== undefined ? String(patch.title || '').slice(0, 60) : old.title,
      note: patch.note !== undefined ? String(patch.note || '').slice(0, 140) : old.note,
      imgId: !imgIdRaw || (VALID_ID_RE.test(imgIdRaw) && !REMOVED_BUBBLE_IMG_IDS.has(imgIdRaw)) ? imgIdRaw : old.imgId,
      updatedAt: new Date().toISOString(),
    }
    writeJsonAtomic(bubblePath, next)
    return { ok: true, ...next }
  }

  function readAudioIndex() {
    const parsed = readJsonSafe(audioIndexPath, null)
    const frags = Array.isArray(parsed?.fragments) ? parsed.fragments.filter((f) => f && VALID_ID_RE.test(String(f.id || '')) && !REMOVED_AUDIO_IDS.has(f.id)) : []
    return { version: 1, fragments: frags }
  }

  function audioPayload() {
    const idx = readAudioIndex()
    const sizeCfg = readSizeConfig()
    return {
      ok: true,
      sound: sizeCfg.sound,
      vol: sizeCfg.vol,
      soundSet: sizeCfg.soundSet,
      presets: [{ id: 'default', name: '默认', preset: true }],
      custom: idx.fragments.map((f) => ({ id: f.id, name: String(f.name || f.id), ext: f.ext || 'wav', preset: false, createdAt: f.createdAt || 0 })),
    }
  }

  function loadSoundBytes(kind) {
    const sizeCfg = readSizeConfig()
    const setId = sanitizeSoundSet(sizeCfg.soundSet)
    if (setId !== 'default') {
      const idx = readAudioIndex()
      const hit = idx.fragments.find((f) => f.id === setId)
      if (hit) {
        const ext = ['mp3', 'wav', 'ogg'].includes(hit.ext) ? hit.ext : 'wav'
        const p = resolveSafeMediaFile(audioDir, hit.id, ext, ['mp3', 'wav', 'ogg'])
        if (p && fs.existsSync(p)) return { bytes: fs.readFileSync(p), mime: MIME_BY_EXT[`.${ext}`] || 'audio/wav' }
      }
    }
    const presetFile = path.join(mediaDir, kind === 'release' ? 'default-release.mp3' : 'default-press.mp3')
    if (fs.existsSync(presetFile)) return { bytes: fs.readFileSync(presetFile), mime: 'audio/mpeg' }
    return null
  }

  function readBubbleImgIndex() {
    const parsed = readJsonSafe(bubbleImgIndexPath, null)
    const images = Array.isArray(parsed?.images) ? parsed.images.filter((im) => im && VALID_ID_RE.test(String(im.id || '')) && !REMOVED_BUBBLE_IMG_IDS.has(im.id)) : []
    return { version: 1, images }
  }

  function bubbleImgsPayload() {
    const idx = readBubbleImgIndex()
    return {
      ok: true,
      builtinCount: 0,
      images: idx.images.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map((im) => ({
        id: im.id,
        name: String(im.name || im.id),
        format: im.format || 'png',
        url: `/xiaojiang/bubble-img?id=${encodeURIComponent(im.id)}`,
        createdAt: im.createdAt || 0,
      })),
    }
  }

  async function getPilotDispatchStatus() {
    const selectedRole = getSelectedRole()
    const catSkinAvailable = fs.existsSync(path.join(skinsDir, 'cat_ride_jiang.webp'))
    const overlaySettings = readOverlaySettings({ dataDir })
    return readPilotDispatchFromPanelBus({
      selectedRole,
      catSkinAvailable,
      linkedSkinAutoSwitch: overlaySettings.linkedSkinAutoSwitch !== false,
      env,
      fetchImpl,
    })
  }

  function redactSecrets(text) {
    let out = String(text ?? '')
    for (const [k, v] of Object.entries(env || process.env)) {
      if (/(API_KEY|TOKEN|SECRET|PASSWORD|CSRF)/i.test(k) && typeof v === 'string' && v.length >= 6) {
        if (out.includes(v)) out = out.split(v).join('[REDACTED]')
      }
    }
    return out.replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1[REDACTED]')
      .replace(/(x-codeium-csrf-token["']?\s*[:=]\s*["']?)[A-Za-z0-9._-]{6,}/gi, '$1[REDACTED]')
  }

  async function parseBody(body) {
    if (!body) return {}
    if (typeof body === 'object' && !Buffer.isBuffer(body)) return body
    try { return JSON.parse(String(body)) } catch { return {} }
  }

  async function invokeRoute({ method = 'GET', url = '/xiaojiang/balance.json', body = '' } = {}) {
    const upperMethod = String(method || 'GET').toUpperCase()
    const parsed = new URL(String(url || '/xiaojiang/balance.json'), 'http://127.0.0.1')
    const pathname = parsed.pathname
    if (!pathname.startsWith('/xiaojiang/')) {
      return jsonReply({ ok: false, error: 'Route outside /xiaojiang/' }, 404)
    }

    try {
      if (pathname === '/xiaojiang/balance.json') {
        const forceRefreshParam = parsed.searchParams.get('forceRefresh') === '1'
        const rendererSynced = parsed.searchParams.get('rendererSynced') === '1'
        const force = parsed.searchParams.get('refresh') === '1' || forceRefreshParam
        const ovSettings = readOverlaySettings({ dataDir })
        const cdSec = normalizeClickRefreshCooldownSec(ovSettings.clickRefreshCooldownSec)
        let effectiveForceRefresh = false
        let clickCooldownRemainingMs = 0
        if (forceRefreshParam) {
          const elapsed = Date.now() - lastClickForceRefreshAt
          const cdMs = cdSec * 1000
          if (cdMs === 0 || elapsed >= cdMs) {
            lastClickForceRefreshAt = Date.now()
            effectiveForceRefresh = !rendererSynced
          } else {
            clickCooldownRemainingMs = cdMs - elapsed
          }
        }
        const prefs = readPrefs()
        const [quota, tokens] = await Promise.all([
          fetchAntigravityQuota({ force: force && !forceRefreshParam, forceRefresh: effectiveForceRefresh, dataDir, fetchImpl, env }),
          Promise.resolve(getTodayTokenUsage({ appDataDir, force, unit: prefs.tokenUnit })),
        ])
        return jsonReply({
          ok: true,
          version: PLUGIN_VERSION,
          versionLabel: VERSION_LABEL,
          tokenUnit: prefs.tokenUnit,
          selectedRole: getSelectedRole(),
          antigravityQuota: quota,
          todayTokens: tokens.todayTokens,
          todayTokensFormatted: tokens.todayFormatted,
          todayTokensZh: tokens.todayFormattedZh,
          todayTokensEn: tokens.todayFormattedEn,
          turns: tokens.turns,
          date: tokens.date,
          clickRefreshCooldownSec: cdSec,
          clickCooldownRemainingMs,
        })
      }

      if (upperMethod === 'GET' && pathname === '/xiaojiang/widget-core.js') {
        if (!embeddedCoreCache) embeddedCoreCache = buildEmbeddedWidgetScript({ version: PLUGIN_VERSION })
        return {
          status: 200,
          headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' },
          isBinary: false,
          bodyText: embeddedCoreCache,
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

      if (pathname === '/xiaojiang/quota-push.json' && upperMethod === 'POST') {
        const payload = await parseBody(body)
        return jsonReply({ ok: true, antigravityQuota: saveRendererQuotaSnapshot(payload, { dataDir }) })
      }

      if (pathname === '/xiaojiang/roles.json') {
        return jsonReply(rolesPayload())
      }

      if (pathname === '/xiaojiang/role-select.json' && (upperMethod === 'POST' || upperMethod === 'PUT')) {
        const input = await parseBody(body)
        const id = sanitizeRoleId(input.id || input.roleId)
        if (!listRoles().some((r) => r.id === id)) return jsonReply({ ok: false, error: '未知皮肤' }, 404)
        writePrefs({ selectedRole: id })
        return jsonReply(rolesPayload())
      }

      if (pathname === '/xiaojiang/role-upload.json' && upperMethod === 'POST') {
        const input = await parseBody(body)
        const decoded = parseDataUrlOrBase64(input.dataUrl || input.data, new Set(['image/webp', 'image/png', 'image/gif']))
        if (!decoded) return jsonReply({ ok: false, error: '仅支持 <=4MB 的 WebP/PNG/GIF 图片' }, 400)
        const ext = decoded.mime === 'image/gif' ? 'gif' : (decoded.mime === 'image/png' ? 'png' : 'webp')
        const id = `role_${Date.now().toString(36)}`
        const name = String(input.name || '自定义皮肤').trim().slice(0, 24) || '自定义皮肤'
        fs.mkdirSync(rolesDir, { recursive: true })
        fs.writeFileSync(path.join(rolesDir, `${id}.${ext}`), decoded.bytes)
        const custom = readCustomRoles()
        custom.push({ id, name, format: ext, frames: [], createdAt: Date.now() })
        writeJsonAtomic(rolesIndexPath, { version: 1, roles: custom })
        return jsonReply({ ...rolesPayload(), createdId: id })
      }

      if (pathname === '/xiaojiang/role-delete.json' && (upperMethod === 'POST' || upperMethod === 'DELETE')) {
        const input = await parseBody(body)
        const id = String(input.id || '').trim()
        if (!id || bundledRoleIds.has(id)) return jsonReply({ ok: false, error: '不能删除内置皮肤' }, 400)
        if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: '非法皮肤 ID' }, 400)
        const custom = readCustomRoles().filter((r) => r.id !== id)
        writeJsonAtomic(rolesIndexPath, { version: 1, roles: custom })
        for (const ext of ['webp', 'png', 'gif']) {
          const p = resolveSafeMediaFile(rolesDir, id, ext, ['webp', 'png', 'gif'])
          if (p && fs.existsSync(p)) { try { fs.unlinkSync(p) } catch {} }
        }
        if (readPrefs().selectedRole === id) writePrefs({ selectedRole: 'default' })
        return jsonReply(rolesPayload())
      }

      if (pathname === '/xiaojiang/role-image.webp' || pathname === '/xiaojiang/image.webp') {
        const id = pathname === '/xiaojiang/image.webp' ? 'default' : (parsed.searchParams.get('id') || 'default')
        const frame = parsed.searchParams.get('frame') || ''
        const hit = resolveSkinFile(id, frame)
        if (!hit) return textReply('Image not found', 404)
        return binaryReply(fs.readFileSync(hit.file), hit.mime)
      }

      if (pathname === '/xiaojiang/size.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') return jsonReply(writeSizeConfig(await parseBody(body)))
        return jsonReply({ ok: true, ...readSizeConfig() })
      }

      if (pathname === '/xiaojiang/bubble.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') return jsonReply(writeBubbleConfig(await parseBody(body)))
        return jsonReply({ ok: true, ...readBubbleConfig() })
      }

      if (pathname === '/xiaojiang/bubble-imgs.json') {
        return jsonReply(bubbleImgsPayload())
      }

      if (pathname === '/xiaojiang/bubble-img-upload.json' && upperMethod === 'POST') {
        const input = await parseBody(body)
        const decoded = parseDataUrlOrBase64(input.dataUrl || input.data, new Set(['image/webp', 'image/png', 'image/gif']))
        if (!decoded) return jsonReply({ ok: false, error: '仅支持 <=4MB 的 WebP/PNG/GIF 图片' }, 400)
        const ext = decoded.mime === 'image/gif' ? 'gif' : (decoded.mime === 'image/png' ? 'png' : 'webp')
        const id = `bimg_${Date.now().toString(36)}`
        const name = String(input.name || '自定义图片').trim().slice(0, 24) || '自定义图片'
        fs.mkdirSync(bubbleImgDir, { recursive: true })
        fs.writeFileSync(path.join(bubbleImgDir, `${id}.${ext}`), decoded.bytes)
        const idx = readBubbleImgIndex()
        idx.images.push({ id, name, format: ext, createdAt: Date.now() })
        writeJsonAtomic(bubbleImgIndexPath, idx)
        return jsonReply({ ...bubbleImgsPayload(), createdId: id })
      }

      if (pathname === '/xiaojiang/bubble-img-delete.json' && (upperMethod === 'POST' || upperMethod === 'DELETE')) {
        const input = await parseBody(body)
        const id = String(input.id || '').trim()
        if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: '非法图片 ID' }, 400)
        const idx = readBubbleImgIndex()
        idx.images = idx.images.filter((im) => im.id !== id)
        writeJsonAtomic(bubbleImgIndexPath, idx)
        for (const ext of ['webp', 'png', 'gif']) {
          const p = resolveSafeMediaFile(bubbleImgDir, id, ext, ['webp', 'png', 'gif'])
          if (p && fs.existsSync(p)) { try { fs.unlinkSync(p) } catch {} }
        }
        if (readBubbleConfig().imgId === id) writeBubbleConfig({ imgId: '' })
        return jsonReply(bubbleImgsPayload())
      }

      if (pathname === '/xiaojiang/bubble-img') {
        const id = parsed.searchParams.get('id') || ''
        if (!VALID_ID_RE.test(id) || REMOVED_BUBBLE_IMG_IDS.has(id)) return textReply('Not found', 404)
        for (const ext of ['webp', 'png', 'gif']) {
          const p = path.join(bubbleImgDir, `${id}.${ext}`)
          if (fs.existsSync(p)) return binaryReply(fs.readFileSync(p), MIME_BY_EXT[`.${ext}`])
        }
        return textReply('Not found', 404)
      }

      if (pathname === '/xiaojiang/audio.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') {
          const patch = await parseBody(body)
          writeSizeConfig({
            ...(typeof patch.sound === 'boolean' ? { sound: patch.sound } : {}),
            ...(patch.vol !== undefined ? { vol: patch.vol } : {}),
            ...(patch.soundSet !== undefined ? { soundSet: patch.soundSet } : {}),
          })
        }
        return jsonReply(audioPayload())
      }

      if (pathname === '/xiaojiang/audio-upload.json' && upperMethod === 'POST') {
        const input = await parseBody(body)
        const decoded = parseDataUrlOrBase64(input.dataUrl || input.data, new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/ogg']))
        if (!decoded) return jsonReply({ ok: false, error: '仅支持 <=4MB 的 MP3/WAV/OGG 音频' }, 400)
        const ext = decoded.mime.includes('ogg') ? 'ogg' : (decoded.mime.includes('wav') ? 'wav' : 'mp3')
        const id = `snd_${Date.now().toString(36)}`
        const name = String(input.name || '自定义音效').trim().slice(0, 24) || '自定义音效'
        fs.mkdirSync(audioDir, { recursive: true })
        fs.writeFileSync(path.join(audioDir, `${id}.${ext}`), decoded.bytes)
        const idx = readAudioIndex()
        idx.fragments.push({ id, name, ext, createdAt: Date.now() })
        writeJsonAtomic(audioIndexPath, idx)
        return jsonReply({ ...audioPayload(), createdId: id })
      }

      if (pathname === '/xiaojiang/audio-delete.json' && (upperMethod === 'POST' || upperMethod === 'DELETE')) {
        const input = await parseBody(body)
        const id = String(input.id || '').trim()
        if (!id || id === 'default') return jsonReply({ ok: false, error: '不能删除默认音效' }, 400)
        if (!VALID_ID_RE.test(id)) return jsonReply({ ok: false, error: '非法音效 ID' }, 400)
        const idx = readAudioIndex()
        idx.fragments = idx.fragments.filter((f) => f.id !== id)
        writeJsonAtomic(audioIndexPath, idx)
        for (const ext of ['mp3', 'wav', 'ogg']) {
          const p = resolveSafeMediaFile(audioDir, id, ext, ['mp3', 'wav', 'ogg'])
          if (p && fs.existsSync(p)) { try { fs.unlinkSync(p) } catch {} }
        }
        if (readSizeConfig().soundSet === id) writeSizeConfig({ soundSet: 'default' })
        return jsonReply(audioPayload())
      }

      if (pathname === '/xiaojiang/sound/press.mp3' || pathname === '/xiaojiang/sound/release.mp3') {
        const hit = loadSoundBytes(pathname.endsWith('release.mp3') ? 'release' : 'press')
        if (!hit) return textReply('Sound not found', 404)
        return binaryReply(hit.bytes, hit.mime)
      }

      if (pathname === '/xiaojiang/config.json') {
        if (upperMethod === 'PUT' || upperMethod === 'POST') {
          const patch = await parseBody(body)
          if (patch.tokenUnit === 'zh' || patch.tokenUnit === 'en') writePrefs({ tokenUnit: patch.tokenUnit })
          const nextOv = writeOverlaySettings(patch, { dataDir })
          const settings = { ...nextOv, tokenUnit: readPrefs().tokenUnit }
          try { overlayConfigChangeHandler?.(settings) } catch {}
          return jsonReply({ ok: true, settings, overlay: overlayStatusProvider ? overlayStatusProvider() : null })
        }
        const settings = { ...readOverlaySettings({ dataDir }), tokenUnit: readPrefs().tokenUnit }
        return jsonReply({ ok: true, settings, overlay: overlayStatusProvider ? overlayStatusProvider() : null })
      }

      return jsonReply({ ok: false, error: `Unknown route: ${pathname}` }, 404)
    } catch (err) {
      return jsonReply({ ok: false, error: redactSecrets(String(err?.message || err)) }, 500)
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
    getAntigravityQuota: (opts = {}) => fetchAntigravityQuota({ dataDir, fetchImpl, env, ...opts }),
    getTodayTokenUsage: (opts = {}) => getTodayTokenUsage({ unit: readPrefs().tokenUnit, appDataDir, ...opts }),
    getSizeConfig: readSizeConfig,
    getBubbleConfig: readBubbleConfig,
    getAudioPayload: audioPayload,
    getBubbleImgsPayload: bubbleImgsPayload,
    getRolesPayload: rolesPayload,
    getPilotDispatchStatus,
    formatTokenCount,
    invokeRoute,
    setOverlayHooks({ getStatus, onConfigChange } = {}) {
      overlayStatusProvider = typeof getStatus === 'function' ? getStatus : null
      overlayConfigChangeHandler = typeof onConfigChange === 'function' ? onConfigChange : null
    },
    redactSecrets,
    dispose() {},
  }
}

export const DEFAULT_COOLDOWN_SEC = DEFAULT_CLICK_REFRESH_COOLDOWN_SEC
