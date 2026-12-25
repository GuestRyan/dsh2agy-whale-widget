import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEmbeddedWidgetScript, buildGlobalOverlayClientScript, computeOverlayBuildSig } from '../lib/widget-client.mjs'

test('widget-client 生成合法可执行脚本、包含离线字体/5h加粗/主题跟随/事件监听并清理旧挂件', () => {
  const sig = computeOverlayBuildSig({ version: '1.0.0' })
  assert.match(sig, /^[0-9a-f]{16}$/)
  const script = buildGlobalOverlayClientScript({
    version: '1.0.0',
    initialRoleId: 'default',
    apiOrigin: 'http://127.0.0.1:43210',
    apiToken: 'tok-test',
  })
  assert.doesNotThrow(() => new Function(script))
  assert.ok(script.includes('Google Sans Flex'))
  assert.ok(script.includes('data:font/woff2;base64,'))
  assert.match(script, /\.xj-v5h\{[^}]*font-weight:800/)
  assert.ok(script.includes('data-xj-theme'))
  assert.ok(script.includes('dsnp:event'))
  assert.ok(script.includes('onPilotDispatch'))
  assert.ok(script.includes('__dshWhaleOverlay'))
  assert.ok(script.includes('__xiaojiangBodyNodes'))
  assert.ok(script.includes('data-dsnp-ignore-outside'))
  assert.equal(script.includes('autoResume'), false)
  assert.equal(script.includes('pricing'), false)
  assert.equal(script.includes('transition:all'), false)
  assert.equal(script.includes('scale(0)'), false)
  assert.equal(script.includes('ease-in'), false)

  const embedded = buildEmbeddedWidgetScript({ version: '1.0.0' })
  assert.doesNotThrow(() => new Function(embedded))
})
