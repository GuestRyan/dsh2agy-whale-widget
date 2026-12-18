import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

import { startFakeCdpServer } from './helpers/fake-cdp-server.mjs'
import { computeOverlayBuildSig } from '../lib/whale-client-adapter.mjs'
import { startGlobalWhaleOverlay } from '../lib/global-window-host.mjs'

const waitFor = async (predicate, message, timeoutMs = 8000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) { if (predicate()) return; await new Promise((resolve) => setTimeout(resolve, 20)) }
  assert.fail(message)
}

test('global-window-host 检测构建签名变化，复用单实例并在需要时重注', async () => {
  const fake = await startFakeCdpServer()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-overlay-host-'))
  const portFile = path.join(tmp, 'DevToolsActivePort')
  const oldPortFile = process.env.ANTIGRAVITY_CDP_PORT_FILE
  let overlay
  try {
    fs.writeFileSync(path.join(tmp, 'overlay-settings.json'), JSON.stringify({ globalOverlay: true, autoResumeOnWeeklyReset: false, linkedSkinAutoSwitch: true }))
    fs.writeFileSync(portFile, String(fake.state.port) + '\n/devtools/browser/fixture')
    process.env.ANTIGRAVITY_CDP_PORT_FILE = portFile
    const hooks = {}
    const host = {
      dataDir: tmp,
      getSelectedRole: () => 'default',
      invokeWhaleRoute: async () => ({ statusCode: 200, headers: { 'content-type': 'application/json' }, bodyText: '{"ok":true}', isBinary: false }),
      redactSecrets: (value) => value,
      setOverlayHooks: (value) => Object.assign(hooks, value),
      evaluateAutoResume: async () => ({ resetTriggered: false, summary: { eligibleCount: 0 } }),
    }
    overlay = startGlobalWhaleOverlay({ host, version: '0.3.4.3', role: 'mcp' })
    await overlay.ready
    await waitFor(() => fake.state.evalRecords.filter((r) => r.kind === 'inject').length === 1, '首次脚本注入未发生')
    const first = fake.state.evalRecords.find((r) => r.kind === 'inject').expression
    const expectedSig = computeOverlayBuildSig({ version: '0.3.4.3' })
    const tokenMatch = /const BRIDGE_TOKEN = "([^"]+)";/.exec(first)
    assert.ok(tokenMatch, '脚本应带有仅由宿主下发的桥接令牌')
    const token = tokenMatch[1]
    assert.match(first, new RegExp('const BUILD_SIG = "' + expectedSig + '";'))
    assert.equal(fake.state.newDocScripts.length, 1)
    assert.equal(fake.state.newDocScripts[0], first, '新文档注入与当前文档注入应为同一份脚本')
    assert.equal(overlay.getStatus().connectedCount, 1)
    const leaderRaw = fs.readFileSync(path.join(tmp, 'overlay-leader.json'), 'utf8')
    assert.ok(!leaderRaw.includes(token), 'leader 状态文件不能包含桥接令牌')
    assert.ok(!JSON.stringify(overlay.getStatus()).includes(token), '状态查询结果不能包含桥接令牌')
    assert.ok(!first.includes('token=' + token), '令牌不能进入任何路由 URL')

    // 校验实际下发的重注判断表达式：版本、签名、令牌与健康任一不一致都应重注。
    await overlay.poll()
    const checkExpr = [...fake.state.evalRecords].reverse().find((r) => r.kind === 'check').expression
    assert.ok(checkExpr.includes('globalThis.__dshWhaleOverlay.sig !== ' + JSON.stringify(expectedSig)), '轮询判断应包含构建签名比较')
    const healthyOverlay = { version: '0.3.4.3', sig: expectedSig, bridgeToken: token, healthy: true }
    const evalCheck = (overlayValue) => vm.runInNewContext(checkExpr, { document: { readyState: 'complete', body: {} }, globalThis: { __dshWhaleOverlay: overlayValue } })
    assert.equal(evalCheck(healthyOverlay), false, '签名一致且健康时不应重复注入')
    assert.equal(evalCheck({ ...healthyOverlay, sig: '0000000000000000' }), true, '签名变化时必须重注')
    assert.equal(evalCheck({ ...healthyOverlay, healthy: false }), true, '实例不健康时必须重注')
    assert.equal(evalCheck({ ...healthyOverlay, bridgeToken: 'stale-token' }), true, '宿主令牌变化时必须重注')

    const countInjects = () => fake.state.evalRecords.filter((r) => r.kind === 'inject').length
    fake.state.checkResult = false
    await overlay.poll()
    assert.equal(countInjects(), 1, '签名一致时轮询不应重复注入')
    fake.state.checkResult = true
    await overlay.poll()
    assert.equal(countInjects(), 2, '签名不一致时应在现有页面重新注入')
    const second = fake.state.evalRecords.filter((r) => r.kind === 'inject')[1].expression
    assert.equal(second, first, '重注应使用当前完整模板与同一宿主令牌')
    assert.equal(fake.state.newDocScripts.length, 1, '重注现有页面不应重复注册新文档脚本')
    assert.ok(first.includes('globalThis.__dshWhaleOverlay?.dispose?.()'), '重注脚本必须先清理旧实例')
    assert.ok(first.indexOf('return { status: \'already-active\' }') < first.indexOf('globalThis.__dshWhaleOverlay?.dispose?.()'), '健康同签名实例应复用')
    assert.ok(first.indexOf('globalThis.__dshWhaleOverlay?.dispose?.()') < first.indexOf('globalThis.__DSHW_MOUNT_ANYWHERE__ = true;'), '必须清理旧实例后再挂载新实例')
  } finally {
    try { await overlay?.dispose() } catch {}
    try { await fake.close() } catch {}
    if (oldPortFile === undefined) delete process.env.ANTIGRAVITY_CDP_PORT_FILE; else process.env.ANTIGRAVITY_CDP_PORT_FILE = oldPortFile
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
