#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createXiaojiangHost, PLUGIN_VERSION } from '../lib/xiaojiang-host.mjs'
import { startGlobalXiaojiangOverlay } from '../lib/xiaojiang-overlay-host.mjs'
import { createSnapshotCoordinator } from '../lib/snapshot-coordinator.mjs'
import { startNativeRpcBridge } from './native-rpc-bridge.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP_HTML_PATH = path.join(HERE, 'xiaojiang-app.html')
const RESOURCE_URI = 'ui://xiaojiang/app.html'
const MIME_TYPE = 'text/html;profile=mcp-app'
const SUPPORTED_PROTOCOLS = ['2026-01-26', '2025-11-21', '2025-06-18', '2025-03-26', '2024-11-05']

let hostPromise = null
let overlayController = null
let htmlCache = { sig: '', text: '' }

function getHost() {
  if (!hostPromise) {
    hostPromise = createXiaojiangHost().then((host) => {
      if (process.env.XIAOJIANG_NO_OVERLAY !== '1' && !overlayController) {
        overlayController = startGlobalXiaojiangOverlay({ host, version: PLUGIN_VERSION, role: 'mcp' })
      }
      return host
    })
  }
  return hostPromise
}

function readAppHtml() {
  const st = fs.statSync(APP_HTML_PATH)
  const sig = `${st.mtimeMs}:${st.size}`
  if (htmlCache.sig === sig && htmlCache.text) return htmlCache.text
  const text = fs.readFileSync(APP_HTML_PATH, 'utf8')
  htmlCache = { sig, text }
  return text
}

const snapshotCoord = createSnapshotCoordinator({
  async build({ refresh = false } = {}) {
    const host = await getHost()
    const [balRes, cfgRes, rolesRes, sizeRes, pilot] = await Promise.all([
      invokeHostOrSidecar(host, { method: 'GET', url: refresh ? '/xiaojiang/balance.json?refresh=1' : '/xiaojiang/balance.json' }),
      invokeHostOrSidecar(host, { method: 'GET', url: '/xiaojiang/agy-config.json' }),
      invokeHostOrSidecar(host, { method: 'GET', url: '/xiaojiang/roles.json' }),
      invokeHostOrSidecar(host, { method: 'GET', url: '/xiaojiang/size.json' }),
      host.getPilotDispatchStatus(),
    ])
    const parse = (r) => { try { return JSON.parse(r.bodyText || '{}') } catch { return {} } }
    const bal = parse(balRes)
    const cfg = parse(cfgRes)
    const roles = parse(rolesRes)
    const size = parse(sizeRes)
    const structuredContent = {
      ok: true,
      version: PLUGIN_VERSION,
      balance: bal,
      settings: cfg.settings || {},
      overlay: cfg.overlay || null,
      roles: roles.roles || [],
      selectedRole: roles.selectedRole || 'default',
      size,
      pilotStatus: pilot,
    }
    return {
      content: [{ type: 'text', text: JSON.stringify({ headline: bal.antigravityQuota?.display?.headline || '待同步', todayTokens: bal.todayTokensFormatted || '0词元', selectedRole: structuredContent.selectedRole }) }],
      structuredContent,
    }
  },
})

const TOOLS = [
  {
    name: 'xiaojiang_open_widget',
    description: '打开小江挂件设置页并返回完整配置快照（额度、今日词元、大小、皮肤与联动状态）。',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: '是否强制刷新额度与今日词元' },
      },
    },
    _meta: {
      ui: { resourceUri: RESOURCE_URI },
    },
  },
  {
    name: 'xiaojiang_balance_status',
    description: '查询当前 Antigravity 5小时与本周剩余额度、今日词元统计与小江挂件状态。',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: '是否强制刷新缓存' },
      },
    },
  },
  {
    name: 'xiaojiang_http_bridge',
    description: '仅供小江挂件设置页内部桥接 /xiaojiang/* 路由。',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        method: { type: 'string' },
        url: { type: 'string' },
        body: { type: 'string' },
      },
    },
  },
]

function isPidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try { process.kill(n, 0); return true } catch (err) { return err?.code === 'EPERM' }
}

function readSidecarEndpoint(dataDir) {
  try {
    const file = path.join(dataDir, 'sidecar-endpoint.json')
    if (!fs.existsSync(file)) return null
    const info = JSON.parse(fs.readFileSync(file, 'utf8'))
    const url = String(info?.url || '').trim().replace(/\/+$/, '')
    const token = String(info?.token || '').trim()
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url) || token.length < 16 || !isPidAlive(info?.pid)) return null
    return { ...info, url, token }
  } catch {
    return null
  }
}

export function resolveSafeSidecarUrl(rawUrl, epUrl) {
  const base = String(epUrl || '').trim().replace(/\/+$/, '')
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) return null
  const rel = String(rawUrl || '/xiaojiang/balance.json').trim()
  if (!rel.startsWith('/xiaojiang/') || rel.startsWith('//')) return null
  try {
    const baseOrigin = new URL(base).origin
    const target = new URL(rel, base)
    if (target.origin !== baseOrigin || !target.pathname.startsWith('/xiaojiang/')) return null
    return target.toString()
  } catch {
    return null
  }
}

async function forwardToSidecar(dataDir, { method, url, body }) {
  const ep = readSidecarEndpoint(dataDir)
  if (!ep) return null
  const targetUrl = resolveSafeSidecarUrl(url, ep.url)
  if (!targetUrl) return null
  const upper = String(method || 'GET').toUpperCase()
  const timeoutMs = targetUrl.includes('/xiaojiang/state-wait.json') ? 15000 : 8000
  const init = {
    method: upper,
    headers: { Authorization: `Bearer ${ep.token}` },
    signal: AbortSignal.timeout(timeoutMs),
  }
  if (upper !== 'GET' && upper !== 'HEAD' && body !== undefined && body !== null && body !== '') {
    init.headers['Content-Type'] = 'application/json'
    init.body = typeof body === 'string' ? body : String(body)
  }
  const resp = await fetch(targetUrl, init)
  const contentType = resp.headers.get('content-type') || 'application/json; charset=utf-8'
  const isBinary = !/^text\/|application\/json|application\/javascript/i.test(contentType)
  const headers = { 'content-type': contentType, 'cache-control': 'no-store' }
  if (resp.status === 204 || resp.status === 304) {
    return { status: resp.status, headers, isBinary: false, bodyText: '', bodyBase64: '' }
  }
  if (isBinary) {
    const ab = await resp.arrayBuffer()
    return { status: resp.status, headers, isBinary: true, bodyText: '', bodyBase64: Buffer.from(ab).toString('base64') }
  }
  const text = await resp.text()
  return { status: resp.status, headers, isBinary: false, bodyText: text, bodyBase64: '' }
}

async function invokeHostOrSidecar(host, { method, url, body }) {
  try {
    const forwarded = await forwardToSidecar(host.dataDir, { method, url, body })
    if (forwarded) return forwarded
  } catch {}
  return host.invokeRoute({ method, url, body })
}

async function handleToolCall(name, args = {}) {
  const host = await getHost()
  if (name === 'xiaojiang_open_widget') {
    return snapshotCoord.handle({ refresh: args?.refresh === true })
  }
  if (name === 'xiaojiang_balance_status') {
    const force = args?.refresh === true
    const [quota, tokens, cfg, pilot] = await Promise.all([
      host.getAntigravityQuota({ force }),
      Promise.resolve(host.getTodayTokenUsage({ force })),
      invokeHostOrSidecar(host, { method: 'GET', url: '/xiaojiang/agy-config.json' }),
      host.getPilotDispatchStatus(),
    ])
    const cfgJson = JSON.parse(cfg.bodyText || '{}')
    const structuredContent = {
      ok: true,
      version: PLUGIN_VERSION,
      antigravityQuota: quota,
      todayTokens: tokens.todayTokens,
      todayTokensFormatted: tokens.todayFormatted,
      tokenUnit: tokens.unit,
      selectedRole: host.getSelectedRole(),
      settings: cfgJson.settings || {},
      pilotStatus: pilot,
    }
    return {
      content: [{ type: 'text', text: `${quota?.display?.headline || '待同步'} · 今日 ${tokens.todayFormatted}` }],
      structuredContent,
    }
  }
  if (name === 'xiaojiang_http_bridge') {
    const method = String(args?.method || 'GET').toUpperCase()
    const isMut = method === 'PUT' || method === 'POST' || method === 'DELETE'
    const exec = async () => {
      const payload = await invokeHostOrSidecar(host, { method, url: args?.url || '/xiaojiang/balance.json', body: args?.body || '' })
      if (!payload.isBinary && payload.bodyText) payload.bodyText = host.redactSecrets(payload.bodyText)
      return { content: [{ type: 'text', text: payload.isBinary ? '[binary]' : payload.bodyText }], structuredContent: payload }
    }
    return isMut ? snapshotCoord.runMutation(exec) : exec()
  }
  return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] }
}

async function dispatchRpc(msg) {
  const { id, method, params } = msg
  if (method === 'initialize') {
    const reqProto = params?.protocolVersion
    const protocolVersion = SUPPORTED_PROTOCOLS.includes(reqProto) ? reqProto : SUPPORTED_PROTOCOLS[0]
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: { name: 'dsh2agy-xiaojiang', version: PLUGIN_VERSION },
      },
    }
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } }
  if (method === 'tools/call') {
    const out = await handleToolCall(params?.name, params?.arguments || {})
    return { jsonrpc: '2.0', id, result: out }
  }
  if (method === 'resources/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { resources: [{ uri: RESOURCE_URI, name: '小江挂件设置', mimeType: MIME_TYPE }] },
    }
  }
  if (method === 'resources/read') {
    if (params?.uri !== RESOURCE_URI) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown resource: ${String(params?.uri)}` } }
    }
    return {
      jsonrpc: '2.0',
      id,
      result: { contents: [{ uri: RESOURCE_URI, mimeType: MIME_TYPE, text: readAppHtml() }] },
    }
  }
  if (id === undefined) return null
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
}

async function runCli(argv) {
  const cmd = argv[0]
  const rawArgs = argv[1]
  let args = {}
  if (rawArgs) {
    try { args = JSON.parse(rawArgs) } catch {}
  }
  const out = await handleToolCall(cmd === 'balance' ? 'xiaojiang_balance_status' : cmd, args)
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')
}

async function main() {
  const argv = process.argv.slice(2)
  const cliIdx = argv.indexOf('--cli')
  if (cliIdx >= 0) {
    await runCli(argv.slice(cliIdx + 1))
    return
  }

  const bridge = startNativeRpcBridge({
    plugin: 'dsh2agy-xiaojiang',
    dispatch: (msg) => dispatchRpc(msg),
    log: (line) => process.stderr.write(`${line}\n`),
  })

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg
    try { msg = JSON.parse(trimmed) } catch { return }
    if (!msg || typeof msg !== 'object') return
    if (msg.method === 'notifications/initialized' || msg.id === undefined) return
    Promise.resolve(dispatchRpc(msg))
      .then((res) => { if (res) process.stdout.write(JSON.stringify(res) + '\n') })
      .catch((err) => {
        process.stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id ?? null,
          error: { code: -32603, message: String(err?.message || err) },
        }) + '\n')
      })
  })
  rl.on('close', async () => {
    bridge?.close?.()
    try { await overlayController?.dispose?.({ keepInPage: false }) } catch {}
    process.exit(0)
  })
}

main().catch((err) => {
  process.stderr.write(`[xiaojiang-mcp] fatal: ${err?.message || err}\n`)
  process.exit(1)
})
