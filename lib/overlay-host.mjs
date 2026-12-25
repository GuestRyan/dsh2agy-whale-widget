import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readOverlaySettings, resolveXiaojiangDataDir } from './quota.mjs'
import { buildGlobalOverlayClientScript, computeOverlayBuildSig } from './widget-client.mjs'

const LEADER_TTL_MS = 10_000

function isPidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

function resolveDevToolsPortFile() {
  const override = String(process.env.ANTIGRAVITY_CDP_PORT_FILE || process.env.AGY_BROWSER_ACTIVE_PORT_FILE || '').trim()
  if (override) return override
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(appData, 'Antigravity', 'DevToolsActivePort')
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort')
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(xdg, 'Antigravity', 'DevToolsActivePort')
}

function isHubPageTarget(t) {
  if (!t || t.type !== 'page' || !t.webSocketDebuggerUrl) return false
  const u = String(t.url || '')
  if (!/^https?:\/\/(?:127\.0\.0\.1|localhost):\d+\//.test(u)) return false
  return !u.startsWith('devtools://') && !u.startsWith('data:') && !u.startsWith('plugin://')
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let seq = 0
    const pending = new Map()
    const failAll = (err) => {
      for (const p of pending.values()) p.reject(err)
      pending.clear()
    }
    ws.addEventListener('message', (ev) => {
      let msg
      try { msg = JSON.parse(String(ev.data)) } catch { return }
      if (msg.id === undefined) return
      const entry = pending.get(msg.id)
      if (!entry) return
      pending.delete(msg.id)
      if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'))
      else entry.resolve(msg.result || {})
    })
    ws.addEventListener('error', (ev) => {
      const err = new Error(ev?.message || 'CDP WebSocket error')
      failAll(err)
      reject(err)
    })
    ws.addEventListener('close', () => failAll(new Error('CDP WebSocket closed')))
    ws.addEventListener('open', () => {
      resolve({
        socket: ws,
        send(method, params = {}) {
          if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP socket not open'))
          const id = ++seq
          return new Promise((res, rej) => {
            pending.set(id, { resolve: res, reject: rej })
            try { ws.send(JSON.stringify({ id, method, params })) } catch (err) {
              pending.delete(id)
              rej(err)
            }
          })
        },
      })
    })
  })
}

export function startGlobalXiaojiangOverlay({ host, version = '1.0.0', role = 'sidecar', apiOrigin = '', apiToken = '' } = {}) {
  const cacheDir = resolveXiaojiangDataDir(host?.dataDir)
  const leaderFile = path.join(cacheDir, 'overlay-leader.json')
  const buildSig = computeOverlayBuildSig({ version })
  const clients = new Map()
  let stopped = false
  let isLeader = false
  let polling = false
  let devToolsPort = null
  let lastError = null

  function tryAcquireLeader() {
    try {
      fs.mkdirSync(cacheDir, { recursive: true })
      if (fs.existsSync(leaderFile)) {
        const cur = JSON.parse(fs.readFileSync(leaderFile, 'utf8'))
        const fresh = cur && isPidAlive(cur.pid) && (Date.now() - Number(cur.updatedAtMs || 0) < LEADER_TTL_MS * 1.5)
        if (fresh && cur.pid !== process.pid) return false
      }
      writeLeader()
      return true
    } catch {
      return false
    }
  }

  function writeLeader() {
    try {
      fs.mkdirSync(cacheDir, { recursive: true })
      const tmp = `${leaderFile}.${process.pid}.tmp`
      fs.writeFileSync(tmp, JSON.stringify({
        pid: process.pid,
        role,
        version,
        updatedAtMs: Date.now(),
        devToolsPort,
        connectedCount: clients.size,
        connectedWindows: Array.from(clients.values()).map((c) => ({ id: c.id, title: c.title, origin: c.origin })),
        error: lastError,
      }), 'utf8')
      fs.renameSync(tmp, leaderFile)
    } catch {}
  }

  function removeOwnLeader() {
    try {
      if (!fs.existsSync(leaderFile)) return
      const cur = JSON.parse(fs.readFileSync(leaderFile, 'utf8'))
      if (cur && cur.pid === process.pid) fs.unlinkSync(leaderFile)
    } catch {}
  }

  function overlayScript() {
    return buildGlobalOverlayClientScript({
      version,
      initialRoleId: host?.getSelectedRole?.() || 'default',
      apiOrigin,
      apiToken,
    })
  }

  async function detachAll({ disposeInPage = true } = {}) {
    for (const c of clients.values()) {
      if (disposeInPage) {
        try {
          await c.cdp.send('Runtime.evaluate', { expression: 'globalThis.__xiaojiangOverlay?.dispose?.()', returnByValue: true }).catch(() => {})
        } catch {}
      }
      try { c.cdp.socket.close() } catch {}
    }
    clients.clear()
  }

  async function poll() {
    if (stopped || polling) return
    polling = true
    try {
      const settings = readOverlaySettings({ dataDir: cacheDir })
      if (!isLeader) {
        isLeader = tryAcquireLeader()
        if (!isLeader) return
      }
      if (settings.globalOverlay === false) {
        await detachAll({ disposeInPage: true })
        writeLeader()
        return
      }
      const portFile = resolveDevToolsPortFile()
      if (!fs.existsSync(portFile)) {
        lastError = 'DevToolsActivePort not found'
        writeLeader()
        return
      }
      const port = Number(String(fs.readFileSync(portFile, 'utf8')).split(/\r?\n/)[0].trim())
      if (!Number.isInteger(port) || port <= 0) return
      devToolsPort = port
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) })
      if (!res.ok) return
      const list = await res.json()
      const targets = (Array.isArray(list) ? list : []).filter(isHubPageTarget)
      const activeIds = new Set(targets.map((t) => t.id))
      for (const [id, c] of clients.entries()) {
        if (!activeIds.has(id)) {
          try { c.cdp.socket.close() } catch {}
          clients.delete(id)
        }
      }
      for (const target of targets) {
        try {
          let state = clients.get(target.id)
          if (!state || state.cdp.socket.readyState !== WebSocket.OPEN) {
            const cdp = await connectCdp(target.webSocketDebuggerUrl)
            state = { id: target.id, title: target.title || '', origin: new URL(target.url).origin, cdp }
            clients.set(target.id, state)
            await cdp.send('Runtime.evaluate', { expression: overlayScript(), returnByValue: true })
            lastError = null
          } else {
            const chk = await state.cdp.send('Runtime.evaluate', {
              expression: `Boolean(document.body) && (!globalThis.__xiaojiangOverlay || globalThis.__xiaojiangOverlay.sig !== ${JSON.stringify(buildSig)} || !globalThis.__xiaojiangOverlay.healthy)`,
              returnByValue: true,
            })
            if (chk?.result?.value === true) {
              await state.cdp.send('Runtime.evaluate', { expression: overlayScript(), returnByValue: true })
            }
          }
        } catch (err) {
          lastError = String(err?.message || err)
          try { clients.get(target.id)?.cdp.socket.close() } catch {}
          clients.delete(target.id)
        }
      }
    } catch (err) {
      lastError = String(err?.message || err)
    } finally {
      if (isLeader) writeLeader()
      polling = false
    }
  }

  function getStatus() {
    const settings = readOverlaySettings({ dataDir: cacheDir })
    return {
      role,
      isLeader,
      enabled: settings.globalOverlay !== false,
      devToolsPort,
      connectedCount: clients.size,
      connectedWindows: Array.from(clients.values()).map((c) => ({ id: c.id, title: c.title, origin: c.origin })),
      error: lastError,
    }
  }

  host?.setOverlayHooks?.({
    getStatus,
    onConfigChange(nextSettings) {
      if (nextSettings?.globalOverlay === false) detachAll({ disposeInPage: true }).catch(() => {})
      else poll().catch(() => {})
    },
  })

  const timer = setInterval(() => { poll().catch(() => {}) }, 4000)
  if (typeof timer.unref === 'function') timer.unref()
  const ready = poll().catch(() => {})

  return {
    ready,
    poll,
    getStatus,
    async dispose({ keepInPage = false } = {}) {
      stopped = true
      clearInterval(timer)
      await detachAll({ disposeInPage: !keepInPage })
      if (isLeader) removeOwnLeader()
    },
  }
}
