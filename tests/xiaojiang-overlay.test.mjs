import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEmbeddedXiaojiangScript, buildGlobalOverlayClientScript, computeOverlayBuildSig } from '../lib/xiaojiang-overlay-client.mjs'

test('完整挂件引擎保留菜单/泡泡/发夹锚点/5帧表情/穿透/回弹/00-04音效库、双向同步与精简关于面板', () => {
  const sig = computeOverlayBuildSig({ version: '1.1.0' })
  assert.match(sig, /^[0-9a-f]{16}$/)

  const script = buildGlobalOverlayClientScript({
    version: '1.1.0',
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

  // Exact original hairpin anchors, 96x44 BB SVG, center positioning, inner element + outer effort signal bars
  assert.ok(script.includes('cat_ride_jiang: { left: 37, top: 20, rotate: -14, scale: 0.96 }'))
  assert.ok(script.includes('translate(-50%,-50%) rotate('))
  assert.ok(script.includes('viewBox="0 0 96 44"'))
  assert.ok(script.includes('xj-hairpin-signal'))
  assert.ok(script.includes('.xj-root.xj-left .xj-hairpin-text,.xj-root.xj-left .xj-hairpin-signal'))
  assert.ok(script.includes("isOrchestrator ? '#ffd700' : el.fg"))
  assert.ok(script.includes('min-width:max-content'))
  assert.ok(script.includes('更多设置（打开面板）'))
  assert.equal(script.includes('menuBox.appendChild(row9)'), false)
  assert.equal(script.includes('menuBox.appendChild(rowSnap)'), false)
  assert.equal(script.includes('menuBox.appendChild(rowLinkedSkin)'), false)
  assert.equal(script.includes('menuBox.appendChild(rowHairpin)'), false)
  assert.equal(script.includes('menuBox.appendChild(rowCooldown)'), false)
  assert.equal(script.includes('menuBox.appendChild(rowRes)'), false)
  assert.ok(script.includes('function xjResolveThinkingEffort('))
  assert.ok(script.includes('modelEffortTiers'))

  // 5-frame automatic expression detection (transcript + strict permission DOM, no broad .inline-card)
  assert.ok(script.includes('function xjExpressionDetect()'))
  assert.ok(script.includes('xjTranscriptActivity'))
  assert.equal(script.includes("'.inline-card'"), false)
  assert.ok(script.includes("return 'wait'"))
  assert.ok(script.includes("return 'eat'"))
  assert.ok(script.includes("return 'think'"))
  assert.ok(script.includes("return 'chin'"))
  assert.ok(script.includes("return 'sad'"))
  assert.ok(script.includes('persistentGrin'))

  // Unified 00-04 audio library, Google Sans Flex, 5h bold 800, theme sync, dsnp:event
  assert.ok(script.includes('Google Sans Flex'))
  assert.ok(script.includes('data:font/woff2;base64,'))
  assert.ok(script.includes('font-weight:800'))
  assert.ok(script.includes('xjAgyRefreshFlash'))
  assert.ok(script.includes('ease-in-out infinite'))
  assert.ok(script.includes('filter:blur(3px)'))
  assert.ok(script.includes('xj-agy-refreshing'))
  assert.ok(script.includes('xjFlashAgyPill'))
  assert.ok(script.includes('xjEndAgyPillRefresh'))
  assert.ok(script.includes('__xiaojiangResyncAll'))
  assert.ok(script.includes('var soundSetChanged = d.soundSet !== soundSet'))
  assert.ok(script.includes('xjExpression.persistentGrin = false'))
  assert.ok(script.includes('data-xj-theme'))
  assert.ok(script.includes('dsnp:event'))
  assert.ok(script.includes('onPilotDispatch'))
  assert.ok(script.includes('__xiaojiangBodyNodes'))
  assert.ok(script.includes('__xiaojiangOverlay'))
  assert.ok(script.includes("audioGroupBtnLabel.textContent = '00 默认'"))
  assert.ok(script.includes("'preset:00:press'"))
  for (const idx of ['01_press', '01_release', '02_press', '02_release', '03_press', '03_release', '04_press', '04_release']) {
    assert.ok(script.includes(`'frag:${idx}'`), `missing frag:${idx}`)
  }

  for (const removed of ['aboutDiagText', 'aboutSelfCheck', 'aboutRefreshUptimeRow', '宿主含开发机路径', '复制以上全部信息', '点任意一行复制该行']) {
    assert.equal(script.includes(removed), false, `unexpected removed diagnostic trace: ${removed}`)
  }
  for (const legacyComment of ['第三方分析报告', '本项目栽过', '用户实测', '离线自检']) {
    assert.equal(script.includes(legacyComment), false, `unexpected legacy comment: ${legacyComment}`)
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
