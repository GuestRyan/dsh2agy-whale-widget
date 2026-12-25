import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEmbeddedWhaleWidgetScript, buildGlobalOverlayClientScript, computeOverlayBuildSig } from '../lib/whale-client-adapter.mjs'

test('完整挂件引擎保留菜单/泡泡/发夹锚点/5帧表情/穿透/回弹/单默认音效与事件监听', () => {
  const sig = computeOverlayBuildSig({ version: '1.0.0' })
  assert.match(sig, /^[0-9a-f]{16}$/)

  const script = buildGlobalOverlayClientScript({
    version: '1.0.0',
    initialRoleId: 'default',
    bridgeToken: 'tok-test',
  })
  assert.doesNotThrow(() => new Function(script))

  // Restored full menu & editors
  assert.ok(script.includes("menuLabel('大小')"))
  assert.ok(script.includes('音效/提示泡泡设置'))
  assert.ok(script.includes('按压泡泡设置'))
  assert.ok(script.includes('避让滚动条'))
  assert.ok(script.includes('吸附与翻转'))
  assert.ok(script.includes('资源管理'))
  assert.ok(script.includes('隐藏菜单按钮'))

  // Classic thinking bubble SVG & press-rebound physics
  assert.ok(script.includes('.dshwv-pop'))
  assert.ok(script.includes('scaleY(0.88) scaleX(1.05)'))
  assert.ok(script.includes('cubic-bezier(.34,1.56,.64,1)'))
  assert.ok(script.includes('RELEASE_LEAD_MS'))
  assert.ok(script.includes('clip-path'))

  // Exact original hairpin anchors, 96x44 BB SVG, center positioning
  assert.ok(script.includes('cat_ride_jiang: { left: 37, top: 20, rotate: -14, scale: 0.96 }'))
  assert.ok(script.includes('translate(-50%,-50%) rotate('))
  assert.ok(script.includes('viewBox="0 0 96 44"'))

  // 5-frame automatic expression detection
  assert.ok(script.includes('function dshwExpressionDetect()'))
  assert.ok(script.includes("return 'wait'"))
  assert.ok(script.includes("return 'eat'"))

  // Approved updates: offline Google Sans Flex, 5h bold 800, theme sync, single 默认 preset, dsnp:event, cleanup old .xj-root
  assert.ok(script.includes('Google Sans Flex'))
  assert.ok(script.includes('data:font/woff2;base64,'))
  assert.ok(script.includes('font-weight:800'))
  assert.ok(script.includes('data-dshw-theme'))
  assert.ok(script.includes('dsnp:event'))
  assert.ok(script.includes('onPilotDispatch'))
  assert.ok(script.includes('__xiaojiangBodyNodes'))
  assert.ok(script.includes('__xiaojiangOverlay'))
  assert.ok(script.includes("audioGroupBtnLabel.textContent = '默认'"))
  const codeLines = script.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
  assert.equal(codeLines.includes('小黄鸭·按下'), false)
  assert.equal(codeLines.includes('音效1·按下'), false)
  assert.equal(codeLines.includes('autoResumeOnWeeklyReset'), false)

  const embedded = buildEmbeddedWhaleWidgetScript()
  assert.doesNotThrow(() => new Function(embedded))
})
