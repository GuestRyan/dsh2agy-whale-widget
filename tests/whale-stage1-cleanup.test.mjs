import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildAdaptedWhaleWidgetBody } from '../lib/whale-client-adapter.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('阶段一清理：离线 Google Sans Flex、5h 加粗、明暗主题跟随、移除记账/自动续跑/两张内置图', () => {
  const adapted = buildAdaptedWhaleWidgetBody()
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'whale-app.html'), 'utf8')
  const hostSrc = fs.readFileSync(path.join(ROOT, 'lib', 'whale-host.mjs'), 'utf8')
  const overlayHostSrc = fs.readFileSync(path.join(ROOT, 'lib', 'global-window-host.mjs'), 'utf8')
  const quotaSrc = fs.readFileSync(path.join(ROOT, 'lib', 'antigravity-quota.mjs'), 'utf8')

  // 1. 离线字体与 5h 加粗
  assert.ok(fs.existsSync(path.join(ROOT, 'assets', 'fonts', 'google-sans-flex-latin-wght-normal.woff2')))
  assert.match(adapted, /@font-face\{font-family:\\?"Google Sans Flex\\?"/)
  assert.ok(adapted.includes('data:font/woff2;base64,'))
  assert.match(adapted, /\.dshwv-agy-v5h\{[^}]*font-weight:800/)
  assert.match(adapted, /\.dshwv-agy-pill\{[^}]*Google Sans Flex/)

  // 2. 明暗主题跟随 Antigravity
  assert.ok(adapted.includes('dshwDetectAgyTheme'))
  assert.ok(adapted.includes('html[data-dshw-theme="dark"]'))
  assert.ok(adapted.includes('data-dshw-theme'))

  // 3. 移除两张内置图（攒钱、摸头）
  assert.equal(fs.existsSync(path.join(ROOT, 'assets', 'media', 'bubble-money1.gif')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'assets', 'media', 'bubble-petpet.gif')), false)
  assert.ok(hostSrc.includes('const DEFAULT_BUBBLE_IMGS = []'))
  assert.ok(hostSrc.includes("REMOVED_BUBBLE_IMG_IDS = new Set(['bimg_money1', 'bimg_petpet'])"))
  assert.equal(adapted.includes('imgId: "bimg_petpet"'), false)
  assert.equal(adapted.includes("imgId: 'bimg_money1'"), false)

  // 4. 移除小鲸鱼记账 UI 与自动续跑执行器
  assert.ok(adapted.includes('function toggleUsagePanel() { return }'))
  assert.ok(adapted.includes('function showUsageSub() { return; }'))
  assert.equal(html.includes('id="agy-pricing-panel"'), false)
  assert.equal(html.includes('id="agy-autoresume-'), false)
  assert.equal(adapted.includes('rowAutoResume'), false)
  assert.equal(adapted.includes('checkAutoResume'), false)
  assert.equal(overlayHostSrc.includes('checkAutoResume'), false)
  assert.equal(quotaSrc.includes('evaluateAndPersistWeeklyReset'), false)

  // 5. dist/whale-app.html 体积低于 900 KiB
  assert.ok(Buffer.byteLength(html, 'utf8') < 900 * 1024)
})
