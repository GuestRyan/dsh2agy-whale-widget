import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MCP = path.join(ROOT, 'dist', 'mcp-server.mjs')
const APP_HTML = path.join(ROOT, 'dist', 'whale-app.html')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function httpJson(url, { method = 'GET', token, body } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const payload = body === undefined ? null : JSON.stringify(body)
    const headers = {}
    if (token !== undefined) headers.Authorization = 'Bearer ' + token
    if (payload !== null) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = String(Buffer.byteLength(payload))
    }
    const req = http.request({ hostname: target.hostname, port: target.port, path: target.pathname + target.search, method, headers }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try { json = JSON.parse(text) } catch { /* non-JSON response */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json })
      })
    })
    req.on('error', reject)
    req.setTimeout(20000, () => req.destroy(new Error('HTTP timeout: ' + url)))
    if (payload !== null) req.write(payload)
    req.end()
  })
}

async function waitFor(predicate, timeoutMs = 8000, intervalMs = 20) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await sleep(intervalMs)
  }
  throw new Error('Condition not met within ' + timeoutMs + 'ms')
}

function spawnWhale(args, env) {
  const child = spawn(process.execPath, [MCP, ...args], { cwd: ROOT, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  child.capturedStdout = ''
  child.capturedStderr = ''
  child.stdout.on('data', (chunk) => { child.capturedStdout += chunk.toString('utf8') })
  child.stderr.on('data', (chunk) => { child.capturedStderr += chunk.toString('utf8') })
  return child
}

function waitForExit(child, timeoutMs = 5000) {
  if (child.exitCode !== null) return Promise.resolve({ code: child.exitCode, signal: child.signalCode })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.removeListener('exit', onExit)
      reject(new Error('Child did not exit in ' + timeoutMs + 'ms; stderr=' + child.capturedStderr))
    }, timeoutMs)
    function onExit(code, signal) { clearTimeout(timer); resolve({ code, signal }) }
    child.once('exit', onExit)
  })
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return
  const exited = waitForExit(child, 4000).catch(() => null)
  try { child.stdin.end() } catch { /* already closed */ }
  if (await exited) return
  if (child.exitCode === null) child.kill('SIGKILL')
  await waitForExit(child, 3000).catch(() => null)
}

function cleanEnv(dir, extra = {}) {
  const env = {
    ...process.env,
    WHALE_NO_OVERLAY: '1',
    AGY_WHALE_DATA_DIR: path.join(dir, 'data'),
    AGY_DSH_PILOT_HOME: path.join(dir, 'pilot'),
    ANTIGRAVITY_APP_DATA_DIR: path.join(dir, 'app'),
    ...extra,
  }
  delete env.ANTIGRAVITY_LS_ADDRESS
  delete env.ANTIGRAVITY_CSRF_TOKEN
  delete env.WHALE_APP_HTML
  return env
}

test('whale resident stdio MCP shares live coordinator/host over bearer-authenticated loopback /rpc while stdio keeps its zero-copy resource path', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-native-bridge-'))
  const descriptorFile = path.join(dir, 'state', 'native-bridge.json')
  const env = cleanEnv(dir, { AGY_NATIVE_BRIDGE_FILE: descriptorFile, AGY_NATIVE_BRIDGE: '1', AGY_NATIVE_PANELS_STDIO_CHILD: '0' })
  const child = spawnWhale([], env)
  t.after(async () => { await stopChild(child); fs.rmSync(dir, { recursive: true, force: true }) })

  await waitFor(() => fs.existsSync(descriptorFile), 8000)
  const descriptor = JSON.parse(fs.readFileSync(descriptorFile, 'utf8'))
  assert.deepEqual(Object.keys(descriptor).sort(), ['pid', 'plugin', 'ppid', 'schemaVersion', 'startedAt', 'token', 'url'].sort())
  assert.equal(descriptor.schemaVersion, 1)
  assert.equal(descriptor.plugin, 'dsh2agy-whale-widget')
  assert.equal(descriptor.pid, child.pid)
  assert.equal(descriptor.ppid, process.pid)
  assert.match(descriptor.token, /^[0-9a-f]{64}$/)
  assert.match(descriptor.url, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.ok(Number.isInteger(descriptor.startedAt) && descriptor.startedAt > 0)
  assert.notEqual(new URL(descriptor.url).port, '0')

  for (const pathname of ['/health', '/rpc']) {
    const noToken = await httpJson(descriptor.url + pathname, pathname === '/rpc' ? { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'ping' } } : {})
    assert.equal(noToken.status, 401); assert.deepEqual(noToken.json, { error: 'Unauthorized' })
    const wrong = await httpJson(descriptor.url + pathname, { ...(pathname === '/rpc' ? { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'ping' } } : {}), token: 'f'.repeat(64) })
    assert.equal(wrong.status, 401); assert.deepEqual(wrong.json, { error: 'Unauthorized' })
    const queryOnly = await httpJson(descriptor.url + pathname + '?token=' + descriptor.token, pathname === '/rpc' ? { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'ping' } } : {})
    assert.equal(queryOnly.status, 401); assert.deepEqual(queryOnly.json, { error: 'Unauthorized' })
  }
  const unknown = await httpJson(descriptor.url + '/not-a-route', { token: descriptor.token })
  assert.equal(unknown.status, 404)

  const health = await httpJson(descriptor.url + '/health', { token: descriptor.token })
  assert.equal(health.status, 200)
  assert.equal(health.json.ok, true)
  assert.equal(health.json.pid, child.pid)
  assert.equal(health.json.plugin, 'dsh2agy-whale-widget')
  assert.equal(health.json.startedAt, descriptor.startedAt)
  assert.equal(health.text.includes(descriptor.token), false)

  const rpc = async (id, method, params = {}) => {
    const response = await httpJson(descriptor.url + '/rpc', { method: 'POST', token: descriptor.token, body: { jsonrpc: '2.0', id, method, params } })
    assert.equal(response.status, 200, response.text.slice(0, 300))
    assert.equal(response.json.jsonrpc, '2.0')
    assert.equal(response.json.id, id)
    return response.json
  }
  const initialize = await rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'bridge-test', version: '1' } })
  assert.equal(initialize.result.serverInfo.name, 'dsh2agy-whale-widget')
  const tools = await rpc(2, 'tools/list')
  const names = tools.result.tools.map((tool) => tool.name)
  for (const expected of ['whale_open_widget', 'whale_http_bridge']) assert.ok(names.includes(expected), expected + ' missing from ' + names.join(','))

  const stdioReply = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No stdio resources/read reply; stderr=' + child.capturedStderr)), 10000)
    const onData = () => {
      const lines = child.capturedStdout.split('\n').filter(Boolean)
      for (const line of lines) {
        try { const msg = JSON.parse(line); if (msg.id === 'stdio-read') { clearTimeout(timer); child.stdout.removeListener('data', onData); resolve(msg) } } catch { /* partial NDJSON line */ }
      }
    }
    child.stdout.on('data', onData)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 'stdio-read', method: 'resources/read', params: { uri: 'ui://whale/app.html' } }) + '\n')
  })
  const stdioResource = await stdioReply
  const rawHtml = fs.readFileSync(APP_HTML, 'utf8')
  assert.equal(stdioResource.result.contents[0].text, rawHtml)

  const resource = await rpc(3, 'resources/read', { uri: 'ui://whale/app.html' })
  assert.equal(resource.result.contents[0].uri, 'ui://whale/app.html')
  assert.equal(resource.result.contents[0].mimeType, 'text/html;profile=mcp-app')
  assert.equal(resource.result.contents[0].text, rawHtml)
  const opened = await rpc(4, 'tools/call', { name: 'whale_open_widget', arguments: {} })
  assert.notEqual(opened.result.isError, true, JSON.stringify(opened.result).slice(0, 300))
  assert.equal(opened.result.structuredContent?.version ?? opened.result.version, '0.5.4.3')

  const exitPromise = waitForExit(child, 8000)
  child.stdin.end()
  const exit = await exitPromise
  assert.equal(exit.code, 0, 'stderr=' + child.capturedStderr)
  await waitFor(() => !fs.existsSync(descriptorFile), 2000)
})

test('whale bridge is gated off for --cli, AGY_NATIVE_BRIDGE=0, and AGY_NATIVE_PANELS_STDIO_CHILD=1', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-native-bridge-gate-'))
  const children = []
  t.after(async () => { for (const child of children) await stopChild(child); fs.rmSync(dir, { recursive: true, force: true }) })
  const cases = [
    { name: 'cli', args: ['--cli'], extra: { AGY_NATIVE_BRIDGE: '1', AGY_NATIVE_PANELS_STDIO_CHILD: '0' } },
    { name: 'disabled', args: [], extra: { AGY_NATIVE_BRIDGE: '0', AGY_NATIVE_PANELS_STDIO_CHILD: '0' } },
    { name: 'stdio-child', args: [], extra: { AGY_NATIVE_BRIDGE: '1', AGY_NATIVE_PANELS_STDIO_CHILD: '1' } },
  ]
  for (const entry of cases) {
    const descriptorFile = path.join(dir, entry.name, 'native-bridge.json')
    const env = cleanEnv(dir, { ...entry.extra, AGY_NATIVE_BRIDGE_FILE: descriptorFile })
    const child = spawnWhale(entry.args, env)
    children.push(child)
    if (child.exitCode === null) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) + '\n')
      await waitFor(() => child.capturedStdout.includes('"id":1') || child.exitCode !== null, 7000)
    }
    await sleep(150)
    assert.equal(fs.existsSync(descriptorFile), false, entry.name + ' must not create native-bridge.json')
    await stopChild(child)
    assert.equal(fs.existsSync(descriptorFile), false, entry.name + ' must leave no descriptor after exit')
  }
})
