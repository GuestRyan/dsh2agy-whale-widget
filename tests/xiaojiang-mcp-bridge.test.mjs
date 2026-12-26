import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('dist/xiaojiang-app.html 体积 < 50 KB、符合 TCB_Style_S1、设置默认展开且与挂件严格同步', () => {
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'xiaojiang-app.html'), 'utf8')
  const bytes = Buffer.byteLength(html, 'utf8')
  assert.ok(bytes < 50000, `xiaojiang-app.html should be <50000 bytes, got ${bytes}`)
  assert.ok(html.includes('小江挂件 v1.1.0'))
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)
  assert.ok(style)
  assert.doesNotMatch(style[1], /transition\s*:\s*all\b/i)
  assert.doesNotMatch(style[1], /scale\(\s*0\s*\)/i)
  assert.doesNotMatch(style[1], /ease-in\b/i)
  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html)
  assert.ok(scriptMatch)
  assert.doesNotThrow(() => new Function(scriptMatch[1]))
  assert.ok(html.includes('html[data-theme="light"]'))
  assert.ok(html.includes('ui/initialize'))
  assert.ok(html.includes('xiaojiang_http_bridge'))
  // Removed redundant controls & guide
  assert.equal(html.includes('id="agy-menu-btn"'), false)
  assert.equal(html.includes('id="agy-settings-close"'), false)
  assert.equal(html.includes('id="agy-unit-btn"'), false)
  assert.equal(html.includes('id="agy-global-btn"'), false)
  assert.equal(html.includes('__xiaojiangBootWidget'), false)
  assert.equal(html.includes('class="agy-guide"'), false)
  assert.ok(html.includes('id="agy-global-switch"'))
  assert.ok(html.includes('挂件开关'))
  assert.equal(html.includes('id="agy-settings-panel" class="agy-settings-panel" hidden'), false)
  // Full right-click menu parity controls & synced quota pill colors & per-frame showcase
  for (const id of [
    'agy-sound-btn', 'agy-press-btn', 'agy-soundset-select', 'agy-vol-input',
    'agy-bubble-btn', 'agy-turncost-btn', 'agy-scrollgap-btn', 'agy-scrollgap-px',
    'agy-menuhide-btn', 'agy-unit-panel-btn', 'agy-linked-skin-btn',
    'agy-hairpin-btn', 'agy-click-cooldown-input', 'agy-scale-input', 'agy-frame-grid',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `missing panel control: ${id}`)
  }
  for (const cls of ['agy-pct-green', 'agy-pct-blue', 'agy-pct-yellow', 'agy-pct-red', 'agy-pct-crit', 'agy-v5h', 'agy-vwk', 'agy-vtok']) {
    assert.ok(html.includes(cls), `missing synced quota pill class: ${cls}`)
  }
  for (const frame of ['idle', 'think', 'eat', 'wait', 'chin', 'grin', 'sad', 'xd', 'cat_ride_jiang']) {
    assert.ok(html.includes(`key: '${frame}'`), `missing frame showcase spec: ${frame}`)
  }
  assert.ok(html.includes('startStateWaitLoop'))
  assert.ok(html.includes('state-wait.json'))
  assert.equal(html.includes('setInterval(syncSettingsFast'), false)
  // No toast spam when applying settings, and animation showcase cards are non-interactive
  assert.equal(html.includes("toast('已保存大小"), false)
  assert.equal(html.includes("toast('已切换皮肤"), false)
  assert.equal(html.includes("toast('已切换音效组"), false)
  assert.equal(html.includes('card.onclick'), false)
  assert.equal(html.includes('.agy-frame-card:hover'), false)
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
    assert.equal(r1.result.serverInfo.version, '1.1.0')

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
    assert.equal(r4.result.structuredContent.version, '1.1.0')
    assert.equal(r4.result.structuredContent.pilotStatus.via, 'standalone')

    send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'xiaojiang_balance_status', arguments: {} } })
    const r5 = await waitId(5)
    assert.equal(r5.result.structuredContent.ok, true)

    send({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'xiaojiang_http_bridge',
        arguments: { method: 'PUT', url: '/xiaojiang/size.json', body: JSON.stringify({ scale: 1.25, soundSet: '02' }) },
      },
    })
    const r6 = await waitId(6)
    assert.equal(r6.result.structuredContent.status, 200)
    const putBody = JSON.parse(r6.result.structuredContent.bodyText)
    assert.equal(putBody.scale, 1.25)
    assert.equal(putBody.soundSet, '02')

    send({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'xiaojiang_http_bridge', arguments: { method: 'GET', url: '/xiaojiang/size.json' } },
    })
    const r7 = await waitId(7)
    const getBody = JSON.parse(r7.result.structuredContent.bodyText)
    assert.equal(getBody.scale, 1.25)
    assert.equal(getBody.soundSet, '02')

    // SSRF guard: external URLs and protocol-relative URLs must never be forwarded
    const mcpSrc = fs.readFileSync(path.join(ROOT, 'dist', 'mcp-server.mjs'), 'utf8')
    assert.ok(mcpSrc.includes('resolveSafeSidecarUrl'))
    assert.ok(mcpSrc.includes('AbortSignal.timeout'))
    send({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'xiaojiang_http_bridge', arguments: { method: 'GET', url: 'https://evil.example/steal' } },
    })
    const r8 = await waitId(8)
    assert.equal(r8.result.structuredContent.status, 404)
  } finally {
    child.stdin.end()
    child.kill()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
