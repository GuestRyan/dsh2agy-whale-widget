import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { buildAdaptedWhaleWidgetBody } from '../lib/whale-client-adapter.mjs'
import { readOverlaySettings, writeOverlaySettings } from '../lib/antigravity-quota.mjs'
import { createWhaleHost } from '../lib/whale-host.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SKIN_DIR = path.join(ROOT, 'assets', 'skins')
const HTML_PATH = path.join(ROOT, 'dist', 'whale-app.html')

function makeMockEl(tag = 'div') {
  const classes = new Set()
  const attrs = new Map()
  const el = {
    tagName: String(tag).toUpperCase(),
    className: '',
    innerHTML: '',
    textContent: '',
    style: {},
    dataset: {},
    children: [],
    parentNode: null,
    classList: {
      add(...names) { for (const n of names) classes.add(n) },
      remove(...names) { for (const n of names) classes.delete(n) },
      contains(name) { return classes.has(name) },
      toggle(name, force) {
        const next = force === undefined ? !classes.has(name) : Boolean(force)
        if (next) classes.add(name); else classes.delete(name)
        return next
      },
    },
    setAttribute(k, v) { attrs.set(k, String(v)) },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
    appendChild(child) {
      if (child) { child.parentNode = el; el.children.push(child) }
      return child
    },
    removeChild(child) {
      el.children = el.children.filter((c) => c !== child)
      if (child) child.parentNode = null
      return child
    },
    addEventListener() {},
  }
  return el
}

function createHairpinRuntime() {
  const body = buildAdaptedWhaleWidgetBody()
  const start = body.indexOf('// ===== DSHW_HAIRPIN_ENGINE BEGIN =====')
  const end = body.indexOf('// ===== DSHW_HAIRPIN_ENGINE END =====')
  assert.ok(start >= 0 && end > start, 'adapted body must contain DSHW_HAIRPIN_ENGINE block')
  const engineCode = body.slice(start, end)

  const timers = []
  let nextTimerId = 1
  const observers = []
  const bodyEl = makeMockEl('div')
  let activeModelText = ''
  const modelBtn = {
    get textContent() { return activeModelText },
    getAttribute(k) { return k === 'aria-label' ? activeModelText : null },
  }
  const win = { __dshwDisposeHooks: [] }
  const doc = {
    body: makeMockEl('body'),
    createElement: (tag) => makeMockEl(tag),
    querySelector: (sel) => (sel === '[data-testid="model-selector-trigger"]' ? (activeModelText ? modelBtn : null) : null),
  }
  class MockObserver {
    constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this) }
    observe() {}
    disconnect() { this.disconnected = true }
  }
  const sandbox = {
    window: win,
    document: doc,
    body: bodyEl,
    currentRole: { id: 'default', name: '默认', url: '/dsh-whale/image.png' },
    dshwPilotCatActive: false,
    state: { modelHairpin: true },
    MutationObserver: MockObserver,
    setTimeout(fn, ms) { const id = nextTimerId++; timers.push({ id, type: 'timeout', fn, ms, cleared: false }); return id },
    clearTimeout(id) { const t = timers.find((x) => x.id === id); if (t) t.cleared = true },
    setInterval(fn, ms) { const id = nextTimerId++; timers.push({ id, type: 'interval', fn, ms, cleared: false }); return id },
    clearInterval(id) { const t = timers.find((x) => x.id === id); if (t) t.cleared = true },
    dshwSyncHairpinBtn() {},
  }
  const ctx = vm.createContext(sandbox)
  vm.runInContext(engineCode, ctx)
  vm.runInContext('dshwHairpinInit()', ctx)
  return {
    body,
    ctx,
    sandbox,
    bodyEl,
    timers,
    observers,
    setDomModel(text) { activeModelText = String(text || '') },
    run: (code) => vm.runInContext(code, ctx),
  }
}

test('版权清理：仓库不包含 whale_classic.png，roles.json 不含 whale_classic，老数据目录启动自动清理并回退 default', async () => {
  assert.equal(fs.existsSync(path.join(SKIN_DIR, 'whale_classic.png')), false, 'assets/skins/whale_classic.png 必须已删除')
  const bundledRoles = JSON.parse(fs.readFileSync(path.join(SKIN_DIR, 'roles.json'), 'utf8'))
  assert.equal(bundledRoles.roles.some((r) => r && r.id === 'whale_classic'), false, '内置 roles.json 不得包含 whale_classic')
  assert.deepEqual(bundledRoles.roles.map((r) => r.id), ['default', 'cat_ride_jiang', 'yo'])

  const html = fs.readFileSync(HTML_PATH, 'utf8')
  assert.equal(html.includes('whale_classic'), false, 'whale-app.html 不得残留 whale_classic')
  assert.ok(html.includes('id="agy-hairpin-btn"'), 'whale-app.html 应包含 Gemini 模型发夹开关')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-cleanup-'))
  const rolesDir = path.join(dir, 'roles')
  fs.mkdirSync(rolesDir, { recursive: true })
  fs.writeFileSync(path.join(rolesDir, 'whale_classic.png'), Buffer.from('legacy-whale-png'))
  fs.writeFileSync(path.join(rolesDir, 'roles.json'), JSON.stringify({
    version: 1,
    roles: [
      { id: 'default', name: '默认', pinnedAt: 1, createdAt: 0 },
      { id: 'whale_classic', name: '小鲸鱼', format: 'png', pinnedAt: null, createdAt: 1 },
      { id: 'yo', name: 'yo', format: 'png', pinnedAt: null, createdAt: 2 },
    ],
  }))
  fs.writeFileSync(path.join(dir, 'prefs.json'), JSON.stringify({ selectedRole: 'whale_classic', tokenUnit: 'zh' }))

  const host = await createWhaleHost({ dataDir: dir, pilotHome: path.join(dir, 'pilot'), appDataDir: path.join(dir, 'app') })
  try {
    assert.equal(fs.existsSync(path.join(rolesDir, 'whale_classic.png')), false, '启动时必须删除历史 roles/whale_classic.png')
    const cleanedRoles = JSON.parse(fs.readFileSync(path.join(rolesDir, 'roles.json'), 'utf8'))
    assert.equal(cleanedRoles.roles.some((r) => r && r.id === 'whale_classic'), false, '启动时必须从 roles.json 移除 whale_classic')
    const cleanedPrefs = JSON.parse(fs.readFileSync(path.join(dir, 'prefs.json'), 'utf8'))
    assert.equal(cleanedPrefs.selectedRole, 'default', '若历史选中为 whale_classic 必须回退 default')

    const rolesResp = await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/roles.json' })
    const parsedRoles = JSON.parse(rolesResp.bodyText)
    assert.equal(parsedRoles.selectedRole, 'default')
    assert.equal(parsedRoles.roles.some((r) => r && r.id === 'whale_classic'), false)
  } finally {
    host.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Gemini 元素解析：5 种元素及 Orchestrator 变体准确识别，非 Gemini 模型返回 null 并隐藏发夹', () => {
  const r = createHairpinRuntime()
  const positive = [
    ['Gemini Hydrogen (High)', 'hydrogen', 'H', '1'],
    ['gemini-4-hydrogen', 'hydrogen', 'H', '1'],
    ['Gemini Hydrogen (Orchestrator)', 'hydrogen', 'H', '1'],
    ['Helium', 'helium', 'He', '2'],
    ['Gemini Helium (Medium)', 'helium', 'He', '2'],
    ['Gemini Carbon (High)', 'carbon', 'C', '6'],
    ['Orchestrator (Carbon)', 'carbon', 'C', '6'],
    ['Gemini Neon (High)', 'neon', 'Ne', '10'],
    ['gemini-4-neon', 'neon', 'Ne', '10'],
    ['Orchestrator (Neon)', 'neon', 'Ne', '10'],
    ['Gemini 4 Argon', 'argon', 'Ar', '18'],
    ['Orchestrator (Argon)', 'argon', 'Ar', '18'],
  ]
  for (const [label, key, symbol, num] of positive) {
    const el = r.run(`dshwResolveGeminiElement(${JSON.stringify(label)})`)
    assert.ok(el, '应识别 ' + label)
    assert.equal(el.key, key, label)
    assert.equal(el.symbol, symbol, label)
    assert.equal(el.number, num, label)
    const svg = r.run(`dshwRenderHairpinSvg(dshwResolveGeminiElement(${JSON.stringify(label)}))`)
    assert.ok(svg.includes(`>${symbol}</text>`), label + ' SVG 应含符号')
    assert.ok(svg.includes(`>${num}</text>`), label + ' SVG 应含原子序数')
    assert.ok(svg.includes(`id="dshw-hp-g-${key}"`), label + ' 渐变 ID 应唯一')
  }

  const negative = [
    'Claude Opus 5.5',
    'Claude Sonnet 5.5',
    'GPT-5',
    'o3-mini',
    'deepseek-v4.1-flash',
    'workbuddy/hy4.1-flash',
    'qwen3-coder',
    'Gemini 4 Pro',
    '',
    '   ',
  ]
  for (const label of negative) {
    assert.equal(r.run(`dshwResolveGeminiElement(${JSON.stringify(label)})`), null, '不应识别非 Gemini 模型: ' + label)
  }

  // DOM 实时读取 + 非 Gemini 隐藏 + dispose 清理
  r.setDomModel('Gemini Neon (High)')
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-element'), 'neon')
  assert.equal(r.sandbox.dshwHairpinEl.classList.contains('is-visible'), true)

  r.setDomModel('Claude Opus 5.5')
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-element'), '')
  assert.equal(r.sandbox.dshwHairpinEl.classList.contains('is-visible'), false)
  assert.equal(r.sandbox.dshwHairpinEl.innerHTML, '')

  // 关闭开关立即隐藏
  r.setDomModel('Helium')
  r.sandbox.state.modelHairpin = false
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.classList.contains('is-visible'), false)

  // 重新开启恢复显示
  r.sandbox.state.modelHairpin = true
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-element'), 'helium')
  assert.equal(r.sandbox.dshwHairpinEl.classList.contains('is-visible'), true)

  // dispose 清理 observer 与 interval
  r.run('dshwHairpinDispose()')
  assert.ok(r.observers.every((o) => o.disconnected))
  assert.ok(r.timers.filter((t) => t.type === 'interval').every((t) => t.cleared))
})

test('全皮肤锚点、猫骑江联动切锚点、左贴边防倒字 CSS 与动效硬约束', () => {
  const r = createHairpinRuntime()
  r.setDomModel('Carbon')

  // default
  r.sandbox.currentRole = { id: 'default', name: '默认', url: '/dsh-whale/image.png' }
  r.sandbox.dshwPilotCatActive = false
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.style.left, '25%')
  assert.equal(r.sandbox.dshwHairpinEl.style.top, '25%')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-role'), 'default')

  // default + 临时猫骑江联动
  r.sandbox.dshwPilotCatActive = true
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.style.left, '52.8%')
  assert.equal(r.sandbox.dshwHairpinEl.style.top, '22%')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-role'), 'cat_ride_jiang')

  // yo
  r.sandbox.dshwPilotCatActive = false
  r.sandbox.currentRole = { id: 'yo', name: 'yo', url: '/dsh-whale/role-image.png?id=yo' }
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.style.left, '27%')
  assert.equal(r.sandbox.dshwHairpinEl.style.top, '29%')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-role'), 'yo')

  // 自定义皮肤回落 _fallback
  r.sandbox.currentRole = { id: 'custom_skin', name: '自定义', url: '/dsh-whale/role-image.png?id=custom_skin' }
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.style.left, '28%')
  assert.equal(r.sandbox.dshwHairpinEl.style.top, '26%')

  // CSS 防倒字与禁用规则核验
  assert.ok(r.body.includes('.dshwv-root.dshwv-left .dshwv-hairpin-text{transform-box:fill-box;transform-origin:center;transform:scaleX(-1)}'))
  assert.ok(r.body.includes('@media (prefers-reduced-motion: reduce){.dshwv-hairpin{transition:none}}'))
  const hpCssSlice = r.body.slice(r.body.indexOf('.dshwv-hairpin-layer{'), r.body.indexOf('@media (prefers-reduced-motion: reduce){.dshwv-hairpin{transition:none}}') + 80)
  assert.doesNotMatch(hpCssSlice, /transition\s*:\s*all\b/i)
  assert.doesNotMatch(hpCssSlice, /scale\(\s*0\s*\)/i)
  assert.doesNotMatch(hpCssSlice, /ease-in\b/i)
})

test('modelHairpin 开关持久化读写与 HTTP 路由透传', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-hairpin-cfg-'))
  try {
    assert.equal(readOverlaySettings({ dataDir: dir }).modelHairpin, true)
    writeOverlaySettings({ modelHairpin: false }, { dataDir: dir })
    assert.equal(readOverlaySettings({ dataDir: dir }).modelHairpin, false)

    const host = await createWhaleHost({ dataDir: dir, pilotHome: path.join(dir, 'pilot'), appDataDir: path.join(dir, 'app') })
    try {
      const getCfg = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/agy-config.json' })).bodyText)
      assert.equal(getCfg.settings.modelHairpin, false)

      const putCfg = JSON.parse((await host.invokeWhaleRoute({
        method: 'PUT',
        url: '/dsh-whale/agy-config.json',
        body: JSON.stringify({ modelHairpin: true }),
      })).bodyText)
      assert.equal(putCfg.settings.modelHairpin, true)

      const bal = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/balance.json' })).bodyText)
      assert.equal(bal.modelHairpin, true)
    } finally {
      host.dispose()
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
