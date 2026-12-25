import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('dist/xiaojiang-app.html 体积 < 50 KB 且符合 TCB_Style_S1 零禁令', () => {
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'xiaojiang-app.html'), 'utf8')
  const bytes = Buffer.byteLength(html, 'utf8')
  assert.ok(bytes < 50 * 1024, `xiaojiang-app.html should be <50KB, got ${bytes}`)
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)
  assert.ok(style)
  assert.doesNotMatch(style[1], /transition\s*:\s*all\b/i)
  assert.doesNotMatch(style[1], /scale\(\s*0\s*\)/i)
  assert.doesNotMatch(style[1], /ease-in\b/i)
  assert.ok(html.includes('html[data-theme="light"]'))
  assert.ok(html.includes('ui/initialize'))
  assert.ok(html.includes('xiaojiang_http_bridge'))
})

test('MCP server 暴露 3 个工具与 ui://xiaojiang/app.html 且无记账工具', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xj-mcp-'))
  const child = spawn(process.execPath, [path.join(ROOT, 'dist', 'mcp-server.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      AGY_NATIVE_BRIDGE: '0',
      XIAOJIANG_NO_OVERLAY: '1',
      AGY_XIAOJIANG_DATA_DIR: tmp,
      ANTIGRAVITY_APP_DATA_DIR: tmp,
      AGY_NATIVE_PANELS_DATA_DIR: path.join(tmp, 'no-panel'),
    },
  })
  try {
    const replies = []
    let buf = ''
    const waitId = (id) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting id=${id}`)), 4000)
      const check = () => {
        const hit = replies.find((r) => r.id === id)
        if (hit) { clearTimeout(timer); resolve(hit) }
        else setTimeout(check, 15)
      }
      check()
    })
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      let idx
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (line) replies.push(JSON.parse(line))
      }
    })
    const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n')
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2026-01-26' } })
    const r1 = await waitId(1)
    assert.equal(r1.result.serverInfo.name, 'dsh2agy-xiaojiang')
    assert.equal(r1.result.serverInfo.version, '1.0.0')

    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    const r2 = await waitId(2)
    assert.deepEqual(r2.result.tools.map((t) => t.name), ['xiaojiang_open_widget', 'xiaojiang_balance_status', 'xiaojiang_http_bridge'])

    send({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'ui://xiaojiang/app.html' } })
    const r3 = await waitId(3)
    assert.equal(r3.result.contents[0].mimeType, 'text/html;profile=mcp-app')
    assert.ok(r3.result.contents[0].text.includes('小江挂件'))

    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'xiaojiang_open_widget', arguments: {} } })
    const r4 = await waitId(4)
    assert.equal(r4.result.structuredContent.ok, true)
    assert.equal(r4.result.structuredContent.version, '1.0.0')
    assert.equal(r4.result.structuredContent.pilotStatus.via, 'standalone')
  } finally {
    child.stdin.end()
    child.kill()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
