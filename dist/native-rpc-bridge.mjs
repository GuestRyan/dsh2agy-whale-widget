// Loopback, bearer-authenticated JSON-RPC bridge for a resident stdio MCP server.
// This file is intentionally self-contained and has no dependencies outside Node core.
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'

export const MAX_RPC_BODY_BYTES = 4 * 1024 * 1024
export const BRIDGE_SCHEMA_VERSION = 1

export function defaultBridgeFile(plugin, env = process.env) {
  if (env.AGY_NATIVE_BRIDGE_FILE) return env.AGY_NATIVE_BRIDGE_FILE
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', plugin, 'native-bridge.json')
}

export function shouldStartNativeRpcBridge(env = process.env, argv = process.argv.slice(2)) {
  if (argv.includes('--cli')) return false
  if (env.AGY_NATIVE_BRIDGE === '0') return false
  if (env.AGY_NATIVE_PANELS_STDIO_CHILD === '1') return false
  return true
}

function writeDescriptorFile(file, descriptor) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = file + '.' + process.pid + '.' + Date.now() + '.' + randomBytes(4).toString('hex') + '.tmp'
  try {
    fs.writeFileSync(temporary, JSON.stringify(descriptor, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(temporary, file)
  } catch (err) {
    try { fs.unlinkSync(temporary) } catch { /* ignore cleanup failure */ }
    throw err
  }
}

function removeOwnDescriptor(file, pid) {
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return false
  }
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || parsed.pid !== pid) return false
    fs.unlinkSync(file)
    return true
  } catch {
    return false
  }
}

function isAuthorized(req, token) {
  const actual = req.headers?.authorization
  if (typeof actual !== 'string') return false
  const expected = 'Bearer ' + token
  const left = Buffer.from(actual, 'utf8')
  const right = Buffer.from(expected, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function sendJsonText(res, status, json, closeConnection = false) {
  if (res.writableEnded || res.destroyed) return
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(json, 'utf8')),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }
  if (closeConnection) headers.Connection = 'close'
  res.writeHead(status, headers)
  res.end(json)
}

function sendJson(res, status, value, closeConnection = false) {
  sendJsonText(res, status, JSON.stringify(value), closeConnection)
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let settled = false
    const cleanup = () => {
      req.removeListener('data', onData)
      req.removeListener('end', onEnd)
      req.removeListener('error', onError)
      req.removeListener('aborted', onAborted)
    }
    const fail = (code, message) => {
      if (settled) return
      settled = true
      cleanup()
      req.resume()
      const err = new Error(message)
      err.code = code
      reject(err)
    }
    function onData(chunk) {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.length
      if (total > maxBytes) {
        fail('BODY_TOO_LARGE', 'Payload too large')
        return
      }
      chunks.push(buf)
    }
    function onEnd() {
      if (settled) return
      settled = true
      cleanup()
      resolve(Buffer.concat(chunks, total))
    }
    function onError(err) {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }
    function onAborted() {
      fail('REQUEST_ABORTED', 'Request aborted')
    }
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
  })
}

export function startNativeRpcBridge(options = {}) {
  const plugin = options.plugin
  const dispatch = options.dispatch
  const env = options.env || process.env
  const argv = options.argv || process.argv.slice(2)
  if (typeof plugin !== 'string' || !plugin.trim()) throw new Error('native-rpc-bridge: plugin id is required')
  if (typeof dispatch !== 'function') throw new Error('native-rpc-bridge: dispatch is required')
  if (!shouldStartNativeRpcBridge(env, argv)) return null

  const stdin = options.stdin === undefined ? process.stdin : options.stdin
  const customLog = options.log
  const warn = (message) => {
    try {
      if (typeof customLog === 'function') customLog(message)
      else process.stderr.write(message + '\n')
    } catch { /* logging must never break MCP */ }
  }

  const token = randomBytes(32).toString('hex')
  const startedAt = Date.now()
  const descriptorFile = defaultBridgeFile(plugin, env)
  let closed = false
  let descriptorWritten = false
  let listening = false
  let resolveReady
  const ready = new Promise((resolve) => { resolveReady = resolve })
  let resolveStopped
  const stopped = new Promise((resolve) => { resolveStopped = resolve })

  const server = http.createServer((req, res) => {
    handleHttpRequest(req, res).catch((err) => {
      warn('[native-rpc:' + plugin + '] request error: ' + String(err?.message || err))
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal Server Error' }, true)
      else if (!res.writableEnded) res.destroy()
    })
  })

  async function handleHttpRequest(req, res) {
    let pathname
    try {
      pathname = new URL(typeof req.url === 'string' ? req.url : '/', 'http://127.0.0.1').pathname
    } catch {
      sendJson(res, 404, { error: 'Not Found' })
      return
    }
    const healthRoute = req.method === 'GET' && pathname === '/health'
    const rpcRoute = req.method === 'POST' && pathname === '/rpc'
    if (!healthRoute && !rpcRoute) {
      sendJson(res, 404, { error: 'Not Found' })
      return
    }
    if (!isAuthorized(req, token)) {
      req.resume()
      sendJson(res, 401, { error: 'Unauthorized' }, rpcRoute)
      return
    }
    if (healthRoute) {
      sendJson(res, 200, { ok: true, pid: process.pid, plugin, startedAt })
      return
    }

    let body
    try {
      body = await readRequestBody(req, MAX_RPC_BODY_BYTES)
    } catch (err) {
      if (err?.code === 'BODY_TOO_LARGE') sendJson(res, 413, { error: 'Payload Too Large' }, true)
      else sendJson(res, 400, { error: 'Invalid Request Body' }, true)
      return
    }
    let message
    try {
      message = JSON.parse(body.toString('utf8').replace(/^\uFEFF/, ''))
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON' })
      return
    }
    if (!message || typeof message !== 'object' || Array.isArray(message)
      || message.jsonrpc !== '2.0' || typeof message.method !== 'string'
      || !Object.prototype.hasOwnProperty.call(message, 'id') || message.id === undefined) {
      sendJson(res, 400, { error: 'Invalid JSON-RPC request' })
      return
    }

    let response
    try {
      response = await dispatch(message)
      if (response === null || response === undefined) {
        response = {
          jsonrpc: '2.0',
          id: message.id ?? null,
          error: { code: -32603, message: 'No response generated' },
        }
      }
    } catch (err) {
      response = {
        jsonrpc: '2.0',
        id: message.id ?? null,
        error: {
          code: Number.isInteger(err?.code) ? err.code : -32603,
          message: String(err?.message ?? err),
        },
      }
    }
    let json
    try {
      json = JSON.stringify(response)
    } catch {
      json = JSON.stringify({
        jsonrpc: '2.0',
        id: message.id ?? null,
        error: { code: -32603, message: 'Internal serialization error' },
      })
    }
    sendJsonText(res, 200, json)
  }

  const signalHandlers = new Map()
  const onStdinEnd = () => { cleanup() }
  const onExit = () => { cleanup() }

  function cleanup() {
    if (closed) return false
    closed = true
    try {
      if (stdin && typeof stdin.removeListener === 'function') {
        stdin.removeListener('end', onStdinEnd)
        stdin.removeListener('close', onStdinEnd)
      }
    } catch { /* ignore */ }
    for (const [signal, handler] of signalHandlers) process.removeListener(signal, handler)
    signalHandlers.clear()
    process.removeListener('exit', onExit)
    try {
      if (server.listening) server.close()
      server.closeAllConnections?.()
    } catch { /* ignore */ }
    const removed = descriptorWritten ? removeOwnDescriptor(descriptorFile, process.pid) : false
    resolveStopped(removed)
    return removed
  }

  server.on('error', (err) => {
    if (!listening) {
      warn('[native-rpc:' + plugin + '] failed to listen on 127.0.0.1: ' + String(err?.message || err))
      resolveReady(null)
    } else {
      warn('[native-rpc:' + plugin + '] server error: ' + String(err?.message || err))
    }
  })
  process.on('exit', onExit)
  if (stdin && typeof stdin.once === 'function') {
    stdin.once('end', onStdinEnd)
    stdin.once('close', onStdinEnd)
  }
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const existing = process.listeners(signal).slice()
    const handler = () => {
      cleanup()
      if (existing.length === 0) process.exit(signal === 'SIGINT' ? 130 : 143)
    }
    signalHandlers.set(signal, handler)
    process.on(signal, handler)
  }
  server.unref()

  try {
    server.listen(0, '127.0.0.1', () => {
      if (closed) {
        try { server.close() } catch { /* ignore */ }
        resolveReady(null)
        return
      }
      listening = true
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      const info = {
        schemaVersion: BRIDGE_SCHEMA_VERSION,
        plugin,
        pid: process.pid,
        ppid: process.ppid,
        url: 'http://127.0.0.1:' + port,
        port,
        token,
        startedAt,
        descriptorFile,
      }
      const descriptor = {
        schemaVersion: BRIDGE_SCHEMA_VERSION,
        plugin,
        pid: process.pid,
        ppid: process.ppid,
        url: info.url,
        token,
        startedAt,
      }
      try {
        writeDescriptorFile(descriptorFile, descriptor)
        descriptorWritten = true
      } catch (err) {
        warn('[native-rpc:' + plugin + '] failed to write bridge descriptor: ' + String(err?.message || err))
      }
      resolveReady(info)
    })
  } catch (err) {
    warn('[native-rpc:' + plugin + '] failed to start: ' + String(err?.message || err))
    resolveReady(null)
  }

  return {
    plugin,
    descriptorFile,
    token,
    startedAt,
    ready,
    stopped,
    close: cleanup,
  }
}
