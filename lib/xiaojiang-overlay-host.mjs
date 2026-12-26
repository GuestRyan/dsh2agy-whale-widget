import { timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readOverlaySettings } from './antigravity-quota.mjs'
import { buildGlobalOverlayClientScript, computeOverlayBuildSig } from './xiaojiang-overlay-client.mjs'

const DEFAULT_CACHE_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh2agy-xiaojiang')
const LEADER_TTL_MS = 10000

function resolveCacheDir(host) {
  if (host?.dataDir) return path.resolve(String(host.dataDir))
  const envDir = String(process.env.AGY_XIAOJIANG_DATA_DIR || '').trim()
  return envDir ? path.resolve(envDir) : DEFAULT_CACHE_DIR
}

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
  if (u.startsWith('devtools://') || u.startsWith('data:') || u.startsWith('plugin://')) return false
  return true
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let seq = 0
    const pending = new Map()
    const listeners = new Set()

    const failAll = (err) => {
      for (const p of pending.values()) p.reject(err)
      pending.clear()
    }

    ws.addEventListener('message', (ev) => {
      let msg
      try { msg = JSON.parse(String(ev.data)) } catch { return }
      if (msg.id !== undefined) {
        const entry = pending.get(msg.id)
        if (!entry) return
        pending.delete(msg.id)
        if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'))
        else entry.resolve(msg.result || {})
      } else if (msg.method) {
        for (const fn of listeners) {
          try { fn(msg) } catch {}
        }
      }
    })

    ws.addEventListener('error', (ev) => {
      const err = new Error(ev?.message || 'CDP WebSocket error')
      failAll(err)
      reject(err)
    })

    ws.addEventListener('close', () => {
      failAll(new Error('CDP WebSocket closed'))
    })

    ws.addEventListener('open', () => {
      resolve({
        socket: ws,
        send(method, params = {}) {
          if (ws.readyState !== WebSocket.OPEN) {
            return Promise.reject(new Error('CDP socket not open'))
          }
          const id = ++seq
          return new Promise((res, rej) => {
            pending.set(id, { resolve: res, reject: rej })
            try {
              ws.send(JSON.stringify({ id, method, params }))
            } catch (err) {
              pending.delete(id)
              rej(err)
            }
          })
        },
        onEvent(fn) {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      })
    })
  })
}

export function startGlobalXiaojiangOverlay({ host, version = '1.1.0', role = 'sidecar', onStatus } = {}) {
  const cacheDir = resolveCacheDir(host)
  const leaderFile = path.join(cacheDir, 'overlay-leader.json')
  const clients = new Map()
  let stopped = false
  let polling = false
  let devToolsPort = null
  let lastError = ''
  let isLeader = false
  const activePortFile = resolveDevToolsPortFile()
  const bridgeToken = `${role}-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

  function getOverlayScript() {
    const initialRoleId = host?.getSelectedRole?.() || 'default'
    return buildGlobalOverlayClientScript({ version, initialRoleId, bridgeToken })
  }

  function writeLeaderState() {
    if (!isLeader) return
    try {
      const next = {
        pid: process.pid,
        role,
        version,
        updatedAtMs: Date.now(),
        devToolsPort,
        connectedCount: clients.size,
        connectedWindows: Array.from(clients.values()).map((c) => ({
          id: c.id,
          title: c.title,
          origin: c.origin,
        })),
        error: lastError || null,
      }
      const tmp = `${leaderFile}.${process.pid}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(next), 'utf8')
      fs.renameSync(tmp, leaderFile)
    } catch {}
  }

  function tryClaimLeader() {
    const now = Date.now()
    try {
      fs.mkdirSync(cacheDir, { recursive: true })
      if (fs.existsSync(leaderFile)) {
        const cur = JSON.parse(fs.readFileSync(leaderFile, 'utf8'))
        const alive = cur && cur.pid !== process.pid && isPidAlive(cur.pid) && (now - Number(cur.updatedAtMs || 0) < LEADER_TTL_MS)
        if (alive && !(role === 'sidecar' && cur.role !== 'sidecar')) {
          isLeader = false
          return false
        }
      }
      isLeader = true
      writeLeaderState()
      return true
    } catch {
      isLeader = role === 'sidecar'
      if (isLeader) writeLeaderState()
      return isLeader
    }
  }

  function releaseLeader() {
    if (!isLeader) return
    try {
      if (fs.existsSync(leaderFile)) {
        const cur = JSON.parse(fs.readFileSync(leaderFile, 'utf8'))
        if (cur?.pid === process.pid) fs.unlinkSync(leaderFile)
      }
    } catch {}
    isLeader = false
  }

  async function detachAllClients({ disposeInPage = true } = {}) {
    for (const [id, c] of clients) {
      try {
        if (c.scriptId) {
          await c.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: c.scriptId }).catch(() => {})
        }
        if (disposeInPage) {
          await c.cdp.send('Runtime.evaluate', { expression: 'globalThis.__xiaojiangOverlay?.dispose?.()' }).catch(() => {})
        }
      } catch {}
      try { c.cdp.socket.close() } catch {}
      clients.delete(id)
    }
  }

  async function attachTarget(target) {
    const origin = new URL(target.url).origin
    const cdp = await connectCdp(target.webSocketDebuggerUrl)
    const contexts = new Set()
    const clientState = {
      id: target.id,
      origin,
      endpoint: target.webSocketDebuggerUrl,
      title: String(target.title || ''),
      cdp,
      scriptId: '',
    }
    clients.set(target.id, clientState)

    cdp.socket.addEventListener('close', () => {
      if (clients.get(target.id) === clientState) clients.delete(target.id)
    })

    const frameTree = await cdp.send('Page.getFrameTree').catch(() => null)
    const mainFrameId = frameTree?.frameTree?.frame?.id || ''

    cdp.onEvent(async (ev) => {
      if (ev.method === 'Runtime.executionContextCreated') {
        const ctx = ev.params?.context
        if (ctx && ctx.origin === origin && ctx.auxData?.isDefault && (!mainFrameId || ctx.auxData.frameId === mainFrameId)) {
          contexts.add(ctx.id)
        }
        return
      }
      if (ev.method === 'Runtime.executionContextDestroyed') {
        contexts.delete(ev.params?.executionContextId)
        return
      }
      if (ev.method === 'Runtime.executionContextsCleared') {
        contexts.clear()
        return
      }
      if (ev.method !== 'Runtime.bindingCalled' || ev.params?.name !== '__xiaojiangHostBridge') return

      let req
      try {
        if (String(ev.params.payload || '').length > 524288) return
        req = JSON.parse(ev.params.payload)
      } catch {
        return
      }
      if (!req || !Number.isInteger(req.id)) return
      if (typeof req.token !== 'string' || !bridgeToken || req.token.length !== bridgeToken.length) return
      if (!timingSafeEqual(Buffer.from(req.token, 'utf8'), Buffer.from(bridgeToken, 'utf8'))) return

      let reply
      try {
        if (req.kind === 'http') {
          const url = String(req.url || '')
          if (!url.startsWith('/xiaojiang/')) {
            throw new Error('Route outside /xiaojiang/')
          }
          reply = await host.invokeRoute({
            method: req.method || 'GET',
            url,
            body: req.body || '',
            source: 'overlay-bridge',
          })
          if (!reply.isBinary && reply.bodyText) {
            reply.bodyText = host.redactSecrets(reply.bodyText)
          }
        } else {
          throw new Error(`Unsupported bridge kind: ${String(req.kind || '')}`)
        }
      } catch (err) {
        reply = { bridgeError: host.redactSecrets(String(err?.message || err)) }
      }

      try {
        await cdp.send('Runtime.evaluate', {
          expression: `globalThis.__xiaojiangBridgeRecv?.(${JSON.stringify(req.id)},${JSON.stringify(reply)},${JSON.stringify(bridgeToken)})`,
          contextId: ev.params.executionContextId,
        })
      } catch {}
    })

    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    await cdp.send('Runtime.addBinding', { name: '__xiaojiangHostBridge' })

    const probe = await cdp.send('Runtime.evaluate', {
      expression: `Boolean(/Antigravity\\//.test(navigator.userAgent || '') || globalThis.electronNative || document.getElementById('root'))`,
      returnByValue: true,
    })
    if (probe?.result?.value === false) {
      cdp.socket.close()
      clients.delete(target.id)
      return
    }

    const source = getOverlayScript()
    const added = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source })
    clientState.scriptId = added?.identifier || ''
    const evalRes = await cdp.send('Runtime.evaluate', { expression: source, returnByValue: true })
    if (evalRes?.exceptionDetails) {
      throw new Error(evalRes.exceptionDetails.text || 'Overlay inject failed')
    }
    lastError = ''
    try { onStatus?.(getStatus()) } catch {}
  }

  async function poll() {
    if (stopped || polling) return
    polling = true
    try {
      if (!tryClaimLeader()) {
        if (clients.size > 0) await detachAllClients({ disposeInPage: false })
        return
      }

      const settings = readOverlaySettings({ dataDir: cacheDir })
      if (settings.globalOverlay === false) {
        if (clients.size > 0) await detachAllClients({ disposeInPage: true })
        return
      }

      if (!fs.existsSync(activePortFile)) {
        lastError = 'DevToolsActivePort 未找到'
        devToolsPort = null
        return
      }
      const rawPort = fs.readFileSync(activePortFile, 'utf8').split(/\r?\n/)[0]
      const port = Number(rawPort)
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        lastError = 'DevTools 调试端口无效'
        devToolsPort = null
        return
      }
      devToolsPort = port

      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(4000) })
      if (!res.ok) throw new Error(`CDP HTTP ${res.status}`)
      const targets = await res.json()
      if (!Array.isArray(targets)) return

      const hubs = targets.filter(isHubPageTarget)
      const activeIds = new Set(hubs.map((t) => t.id))

      for (const [id, c] of clients) {
        if (!activeIds.has(id)) {
          try { c.cdp.socket.close() } catch {}
          clients.delete(id)
        }
      }

      for (const target of hubs) {
        let clientState = clients.get(target.id)
        try {
          const origin = new URL(target.url).origin
          if (clientState && (clientState.origin !== origin || clientState.endpoint !== target.webSocketDebuggerUrl)) {
            try { clientState.cdp.socket.close() } catch {}
            clients.delete(target.id)
            clientState = null
          }
          if (!clientState) {
            await attachTarget(target)
          } else {
            const currentSig = computeOverlayBuildSig({ version })
            const chk = await clientState.cdp.send('Runtime.evaluate', {
              expression: `document.readyState !== 'loading' && Boolean(document.body) && (!globalThis.__xiaojiangOverlay || globalThis.__xiaojiangOverlay.version !== ${JSON.stringify(version)} || globalThis.__xiaojiangOverlay.sig !== ${JSON.stringify(currentSig)} || globalThis.__xiaojiangOverlay.bridgeToken !== ${JSON.stringify(bridgeToken)} || !globalThis.__xiaojiangOverlay.healthy)`,
              returnByValue: true,
            })
            if (chk?.result?.value === true) {
              await clientState.cdp.send('Runtime.evaluate', { expression: getOverlayScript(), returnByValue: true })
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
      if (isLeader) writeLeaderState()
      polling = false
    }
  }

  function getStatus() {
    const settings = readOverlaySettings({ dataDir: cacheDir })
    if (!isLeader) {
      try {
        if (fs.existsSync(leaderFile)) {
          const cur = JSON.parse(fs.readFileSync(leaderFile, 'utf8'))
          const alive = cur && isPidAlive(cur.pid) && (Date.now() - Number(cur.updatedAtMs || 0) < LEADER_TTL_MS * 2)
          if (alive) {
            return {
              role: cur.role || 'sidecar',
              isLeader: false,
              leaderPid: cur.pid,
              enabled: settings.globalOverlay !== false,
              devToolsPort: cur.devToolsPort ?? devToolsPort,
              connectedWindows: Array.isArray(cur.connectedWindows) ? cur.connectedWindows : [],
              connectedCount: Number(cur.connectedCount) || 0,
              error: cur.error || null,
            }
          }
        }
      } catch {}
    }
    return {
      role,
      isLeader,
      enabled: settings.globalOverlay !== false,
      devToolsPort,
      connectedWindows: Array.from(clients.values()).map((c) => ({
        id: c.id,
        title: c.title,
        origin: c.origin,
      })),
      connectedCount: clients.size,
      error: lastError || null,
    }
  }

  async function pushConfigResync(snapshot) {
    if (stopped || !isLeader || clients.size === 0) return
    const expr = snapshot
      ? `globalThis.__xiaojiangApplySnapshot?.(${JSON.stringify(snapshot)})`
      : 'globalThis.__xiaojiangResyncAll?.(true)'
    await Promise.all(Array.from(clients.values()).map((c) => (
      c.cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true }).catch(() => {})
    )))
  }

  async function pushEditorCommand(kind) {
    if (stopped || !isLeader || clients.size === 0) return
    const first = clients.values().next().value
    if (!first) return
    await first.cdp.send('Runtime.evaluate', { expression: `globalThis.__xiaojiangOpenEditor?.(${JSON.stringify(kind)})`, returnByValue: true }).catch(() => {})
  }

  host.setOverlayHooks({
    getStatus,
    async onConfigChange(nextSettings) {
      if (nextSettings?.globalOverlay === false) {
        await detachAllClients({ disposeInPage: true }).catch(() => {})
      } else {
        await poll().catch(() => {})
      }
    },
    async onStateChange(evt) {
      if (!evt) return
      if (evt.type === 'ui-command' && evt.payload?.kind) {
        await pushEditorCommand(evt.payload.kind)
        return
      }
      await pushConfigResync(evt.snapshot || null)
    },
  })

  const timer = setInterval(() => {
    poll().catch(() => {})
  }, 4000)
  if (timer.unref) timer.unref()
  const initialPoll = poll().catch(() => {})

  return {
    ready: initialPoll,
    poll,
    getStatus,
    async dispose({ keepInPage = false } = {}) {
      stopped = true
      clearInterval(timer)
      await detachAllClients({ disposeInPage: !keepInPage })
      releaseLeader()
    },
  }
}
