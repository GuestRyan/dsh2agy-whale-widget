import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CONVERSATION_ID_RE = /^[A-Za-z0-9_-]{6,80}$/
const TAIL_BYTES = 65536
const cache = new Map()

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
  const cached = cache.get(logPath)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.payload

  let text = ''
  let fd = null
  try {
    const readLen = Math.min(stat.size, TAIL_BYTES)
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

  const entries = []
  let lastUserIdx = -1
  for (const line of text.split(/\r?\n/)) {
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
  const payload = { ok: true, found: true, cid: safeCid, model: latestModel, planModel, workModel, phase, mtimeMs: stat.mtimeMs }
  cache.set(logPath, { mtimeMs: stat.mtimeMs, size: stat.size, payload })
  if (cache.size > 32) {
    const oldest = cache.keys().next().value
    if (oldest) cache.delete(oldest)
  }
  return payload
}
