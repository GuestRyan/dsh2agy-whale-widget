import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEmbeddedXiaojiangScript, buildGlobalOverlayClientScript, computeOverlayBuildSig } from '../lib/xiaojiang-overlay-client.mjs'

test('完整挂件引擎保留菜单/泡泡/发夹锚点/5帧表情/穿透/回弹/00-06音效库与事件监听', () => {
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
  assert.ok(script.includes('.xj-pop'))
  assert.ok(script.includes('scaleY(0.88) scaleX(1.05)'))
  assert.ok(script.includes('cubic-bezier(.34,1.56,.64,1)'))
  assert.ok(script.includes('RELEASE_LEAD_MS'))
  assert.ok(script.includes('clip-path'))

  // Exact original hairpin anchors, 96x44 BB SVG, center positioning
  assert.ok(script.includes('cat_ride_jiang: { left: 37, top: 20, rotate: -14, scale: 0.96 }'))
  assert.ok(script.includes('translate(-50%,-50%) rotate('))
  assert.ok(script.includes('viewBox="0 0 96 44"'))

  // 5-frame automatic expression detection
  assert.ok(script.includes('function xjExpressionDetect()'))
  assert.ok(script.includes("return 'wait'"))
  assert.ok(script.includes("return 'eat'"))

  // Unified 00-06 audio library, Google Sans Flex, 5h bold 800, theme sync, dsnp:event
  assert.ok(script.includes('Google Sans Flex'))
  assert.ok(script.includes('data:font/woff2;base64,'))
  assert.ok(script.includes('font-weight:800'))
  assert.ok(script.includes('xjAgyRefreshFlash'))
  assert.ok(script.includes('0.56s linear'))
  assert.ok(script.includes('filter:blur(3px)'))
  assert.ok(script.includes('xj-agy-refreshing'))
  assert.ok(script.includes('xjFlashAgyPill'))
  assert.ok(script.includes('data-xj-theme'))
  assert.ok(script.includes('dsnp:event'))
  assert.ok(script.includes('onPilotDispatch'))
  assert.ok(script.includes('__xiaojiangBodyNodes'))
  assert.ok(script.includes('__xiaojiangOverlay'))
  assert.ok(script.includes("audioGroupBtnLabel.textContent = '00 默认'"))
  assert.ok(script.includes("'preset:00:press'"))
  for (const idx of ['01', '02', '03', '04', '05', '06']) {
    assert.ok(script.includes(`'frag:${idx}'`), `missing frag:${idx}`)
  }

  // Zero legacy traces in non-font, non-cleanup code lines
  const codeLines = script.split('\n').filter((l) => {
    const t = l.trim()
    if (t.startsWith('//')) return false
    if (l.includes('data:font/woff2;base64,')) return false
    if (l.includes("'__dsh' + 'WhaleOverlay'") || l.includes('dshwv-')) return false
    return true
  }).join('\n')
  for (const forbidden of ['小黄鸭', '音效1', '小鲸鱼', 'DeepSeek', 'dsh-whale', 'dshwv', 'autoResumeOnWeeklyReset']) {
    assert.equal(codeLines.includes(forbidden), false, `unexpected trace: ${forbidden}`)
  }

  const embedded = buildEmbeddedXiaojiangScript()
  assert.doesNotThrow(() => new Function(embedded))
})
