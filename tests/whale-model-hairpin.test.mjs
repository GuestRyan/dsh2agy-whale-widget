import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { buildAdaptedWhaleWidgetBody } from '../lib/whale-client-adapter.mjs'
import { readOverlaySettings, writeOverlaySettings } from '../lib/antigravity-quota.mjs'
import { createWhaleHost, readConversationActiveModel } from '../lib/whale-host.mjs'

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

function createHairpinRuntime(options = {}) {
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
  let stopVisible = false
  let pathname = '/c/152a796c-709c-4035-9c4c-0c27ecbe852e'
  let nowMs = 10000
  const fetchCalls = []
  const modelBtn = {
    offsetWidth: 120,
    offsetHeight: 28,
    closest: (sel) => (String(sel).includes('agent-input-box') ? {} : null),
    get textContent() { return activeModelText },
    getAttribute(k) { return k === 'aria-label' ? activeModelText : null },
  }
  const stopBtn = {
    offsetWidth: 28,
    offsetHeight: 28,
    closest: () => null,
  }
  const win = {
    __dshwDisposeHooks: [],
    location: { get pathname() { return pathname } },
  }
  const doc = {
    body: makeMockEl('body'),
    createElement: (tag) => makeMockEl(tag),
    querySelector: (sel) => (sel === '[data-testid="model-selector-trigger"]' ? (activeModelText ? modelBtn : null) : null),
    querySelectorAll: (sel) => {
      if (sel === '[data-testid="model-selector-trigger"]') return activeModelText ? [modelBtn] : []
      if (String(sel).includes('stop')) return stopVisible ? [stopBtn] : []
      return []
    },
  }
  class MockObserver {
    constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this) }
    observe() {}
    disconnect() { this.disconnected = true }
  }
  const fetchImpl = options.fetchImpl || (async (url) => {
    fetchCalls.push(url)
    return { ok: true, json: async () => ({ ok: true, found: false }) }
  })
  const sandbox = {
    window: win,
    location: win.location,
    document: doc,
    body: bodyEl,
    currentRole: { id: 'default', name: '默认', url: '/dsh-whale/image.png' },
    dshwPilotCatActive: false,
    dshwExpression: { base: 'idle' },
    state: { modelHairpin: true },
    MutationObserver: MockObserver,
    Date: { now: () => nowMs },
    fetch: (url, opts) => { fetchCalls.push(url); return fetchImpl(url, opts) },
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
    fetchCalls,
    setDomModel(text) { activeModelText = String(text || '') },
    setWorking(on) { stopVisible = Boolean(on); sandbox.dshwExpression.base = on ? 'eat' : 'idle' },
    setPath(p) { pathname = String(p || '/') },
    advance(ms) { nowMs += ms },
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
  assert.equal(r.sandbox.dshwHairpinEl.style.left, '24%')
  assert.equal(r.sandbox.dshwHairpinEl.style.top, '22%')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-role'), 'default')

  // default + 临时猫骑江联动
  r.sandbox.dshwPilotCatActive = true
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.style.left, '37%')
  assert.equal(r.sandbox.dshwHairpinEl.style.top, '20%')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-role'), 'cat_ride_jiang')

  // yo
  r.sandbox.dshwPilotCatActive = false
  r.sandbox.currentRole = { id: 'yo', name: 'yo', url: '/dsh-whale/role-image.png?id=yo' }
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.style.left, '27%')
  assert.equal(r.sandbox.dshwHairpinEl.style.top, '26%')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-role'), 'yo')

  // 自定义皮肤回落 _fallback
  r.sandbox.currentRole = { id: 'custom_skin', name: '自定义', url: '/dsh-whale/role-image.png?id=custom_skin' }
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.style.left, '27%')
  assert.equal(r.sandbox.dshwHairpinEl.style.top, '23%')

  // 尺寸与字号清晰度核验 + CSS 防倒字与禁用规则核验
  assert.ok(r.body.includes('.dshwv-hairpin{position:absolute;width:44%;min-width:48px;aspect-ratio:96/44;'))
  assert.ok(r.body.includes('font-size="22"'))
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

test('初始化时序防回归：var 惰性保留且延后初始化，确保启动后立即渲染 Orchestrator 模型发夹', () => {
  const body = buildAdaptedWhaleWidgetBody()
  assert.ok(body.includes('var dshwHairpinEl = dshwHairpinEl || null'), 'dshwHairpinEl 必须惰性保留防止被提升覆盖')
  assert.ok(body.includes('var dshwHairpinLayer = dshwHairpinLayer || null'), 'dshwHairpinLayer 必须惰性保留')
  assert.ok(body.includes('setTimeout(function () { try { dshwHairpinInit() } catch (err) {} }, 0)'), 'dshwHairpinInit 必须延后至常量初始化之后')
  assert.ok(body.includes('function dshwEnsureHairpinDom()'), '应提供 DOM 惰性找回/创建函数')

  // 模拟真实脚本顺序：先调用 setTimeout(dshwHairpinInit, 0)，再执行引擎区块赋值，最后执行定时回调
  const start = body.indexOf('// ===== DSHW_HAIRPIN_ENGINE BEGIN =====')
  const end = body.indexOf('// ===== DSHW_HAIRPIN_ENGINE END =====')
  const engineCode = body.slice(start, end)
  const deferred = []
  const modelBtn = { offsetWidth: 120, offsetHeight: 28, textContent: 'Orchestrator Gemini Neon 高', closest: () => ({}), getAttribute: () => '' }
  const bodyEl = makeMockEl('div')
  const sandbox = {
    window: { __dshwDisposeHooks: [], location: { pathname: '/c/abc123456' } },
    document: {
      body: makeMockEl('body'),
      createElement: (tag) => makeMockEl(tag),
      querySelector: () => modelBtn,
      querySelectorAll: (sel) => (sel === '[data-testid="model-selector-trigger"]' ? [modelBtn] : []),
    },
    body: bodyEl,
    currentRole: { id: 'default', name: '默认', url: '/dsh-whale/image.png' },
    dshwPilotCatActive: false,
    state: { modelHairpin: true },
    setTimeout: (fn, ms) => { deferred.push({ fn, ms }); return deferred.length },
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
  }
  const ctx = vm.createContext(sandbox)
  vm.runInContext(engineCode + '\nsetTimeout(function () { dshwHairpinInit() }, 0)', ctx)
  assert.equal(deferred[0].ms, 0)
  deferred[0].fn()
  assert.ok(sandbox.dshwHairpinEl, '延后初始化后发夹 DOM 引用不得为 null')
  assert.equal(sandbox.dshwHairpinEl.getAttribute('data-element'), 'neon')
  assert.equal(sandbox.dshwHairpinEl.getAttribute('data-phase'), 'plan')
  assert.equal(sandbox.dshwHairpinEl.classList.contains('is-visible'), true)
})

test('readConversationActiveModel 与 /dsh-whale/active-model.json 准确区分规划期与执行期并拒绝路径穿越', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-active-model-'))
  const cid = 'conv-12345678-abcd'
  const logDir = path.join(dir, 'brain', cid, '.system_generated', 'logs')
  fs.mkdirSync(logDir, { recursive: true })
  const logFile = path.join(logDir, 'transcript.jsonl')
  const writeLines = (arr) => fs.writeFileSync(logFile, arr.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')

  try {
    // 1. 路径穿越与缺失会话
    assert.equal(readConversationActiveModel({ cid: '../etc/passwd', appDataDir: dir }).found, false)
    assert.equal(readConversationActiveModel({ cid: 'missing-cid-999', appDataDir: dir }).found, false)

    // 2. 规划期（仅 Plan 模型）
    writeLines([
      { type: 'USER_INPUT' },
      { type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high' },
    ])
    const planOnly = readConversationActiveModel({ cid, appDataDir: dir })
    assert.equal(planOnly.found, true)
    assert.equal(planOnly.model, 'gemini-4-neon-high')
    assert.equal(planOnly.planModel, 'gemini-4-neon-high')
    assert.equal(planOnly.workModel, '')
    assert.equal(planOnly.phase, 'plan')

    // 3. 执行期（Plan -> Work）
    writeLines([
      { type: 'USER_INPUT' },
      { type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high' },
      { type: 'GENERIC' },
      { type: 'PLANNER_RESPONSE', model: 'gemini-helium-xhigh' },
    ])
    const working = readConversationActiveModel({ cid, appDataDir: dir })
    assert.equal(working.model, 'gemini-helium-xhigh')
    assert.equal(working.planModel, 'gemini-4-neon-high')
    assert.equal(working.workModel, 'gemini-helium-xhigh')
    assert.equal(working.phase, 'work')

    // 4. 评审切回规划期（Plan -> Work -> Plan）
    writeLines([
      { type: 'USER_INPUT' },
      { type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high' },
      { type: 'PLANNER_RESPONSE', model: 'gemini-helium-xhigh' },
      { type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high' },
    ])
    const backPlan = readConversationActiveModel({ cid, appDataDir: dir })
    assert.equal(backPlan.model, 'gemini-4-neon-high')
    assert.equal(backPlan.planModel, 'gemini-4-neon-high')
    assert.equal(backPlan.workModel, 'gemini-helium-xhigh')
    assert.equal(backPlan.phase, 'plan')

    // 5. HTTP 路由实测
    const host = await createWhaleHost({ dataDir: dir, pilotHome: path.join(dir, 'pilot'), appDataDir: dir })
    try {
      const resp = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: `/dsh-whale/active-model.json?cid=${cid}` })).bodyText)
      assert.equal(resp.ok, true)
      assert.equal(resp.found, true)
      assert.equal(resp.model, 'gemini-4-neon-high')
      assert.equal(resp.phase, 'plan')
      const badResp = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/active-model.json?cid=..%2Fsecret' })).bodyText)
      assert.equal(badResp.found, false)
    } finally {
      host.dispose()
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('客户端 Orchestrator 动态切换：空闲戴 Plan，工作期拉取 Work 自动换夹，结束恢复 Plan，非 Gemini 隐藏', async () => {
  let apiPayload = { ok: true, found: true, cid: '152a796c-709c-4035-9c4c-0c27ecbe852e', model: 'gemini-helium-xhigh', planModel: 'gemini-4-neon-high', workModel: 'gemini-helium-xhigh', phase: 'work' }
  const r = createHairpinRuntime({
    fetchImpl: async () => ({ ok: true, json: async () => apiPayload }),
  })
  const flush = () => new Promise((resolve) => setImmediate(resolve))

  // 非工作期选中 Orchestrator Gemini Neon 高 -> 立即戴 Ne (plan) 且不轮询日志接口
  r.setWorking(false)
  r.setDomModel('Orchestrator Gemini Neon 高')
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-element'), 'neon')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-phase'), 'plan')
  assert.equal(r.fetchCalls.length, 0)

  // 进入工作期 -> 拉取 active-model.json 自动切换为 He (work)
  r.advance(2000)
  r.setWorking(true)
  r.run('dshwSyncHairpin()')
  await flush()
  await flush()
  assert.ok(r.fetchCalls.length >= 1, '工作期 Orchestrator 应查询 active-model.json')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-element'), 'helium')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-phase'), 'work')

  // 回到非工作期 -> 立刻恢复选择器 Plan 模型 Ne (plan)
  r.setWorking(false)
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-element'), 'neon')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-phase'), 'plan')

  // 非工作期切换 Claude Opus 5.5 -> 立刻隐藏发夹
  r.setDomModel('Claude Opus 5.5')
  r.run('dshwSyncHairpin()')
  assert.equal(r.sandbox.dshwHairpinEl.getAttribute('data-element'), '')
  assert.equal(r.sandbox.dshwHairpinEl.classList.contains('is-visible'), false)
})

test('猫骑江 3:4 正常尺寸 CSS、发夹比例、命中盒、菜单定位与角色类切换', () => {
  const body = buildAdaptedWhaleWidgetBody()
  assert.ok(body.includes('.dshwv-root.dshwv-role-cat .dshwv-img{height:79.27% !important}'))
  assert.ok(body.includes('.dshwv-root.dshwv-role-cat .dshwv-hairpin-layer{height:79.27% !important}'))
  assert.ok(body.includes('.dshwv-root.dshwv-role-cat .dshwv-menu-btn{top:calc(var(--dshw-base) * 0.2073 + 4px) !important}'))
  assert.ok(body.includes('.dshwv-root.dshwv-role-cat .dshwv-pop{top:calc(var(--dshw-base) * -0.14) !important}'))
  assert.ok(body.includes('Math.round(610 * 4 / 3)'))
  assert.ok(body.includes('img.getBoundingClientRect'))
  assert.ok(body.includes("cat_ride_jiang: { left: 37, top: 20, rotate: -14, scale: 0.96 }"))

  const catCssSlice = body.slice(
    body.indexOf('.dshwv-root.dshwv-role-cat .dshwv-img{'),
    body.indexOf('.dshwv-root.dshwv-role-cat .dshwv-pop{') + 90,
  )
  assert.doesNotMatch(catCssSlice, /transition\s*:\s*all\b/i)
  assert.doesNotMatch(catCssSlice, /scale\(\s*0\s*\)/i)
  assert.doesNotMatch(catCssSlice, /ease-in\b/i)

  const fnStart = body.indexOf('function dshwIsCatSprite(url)')
  const fnEnd = body.indexOf('function dshwSetSprite(url, force)')
  assert.ok(fnStart >= 0 && fnEnd > fnStart)
  const rootEl = makeMockEl('div')
  const ctx = vm.createContext({
    root: rootEl,
    dshwLogicalSpriteUrl: '/dsh-whale/image.png',
    dshwEffectiveHairpinRoleId: () => 'default',
  })
  vm.runInContext(body.slice(fnStart, fnEnd), ctx)

  assert.equal(vm.runInContext("dshwSyncSpriteLayout('/dsh-whale/role-image.png?id=cat_ride_jiang')", ctx), true)
  assert.equal(rootEl.classList.contains('dshwv-role-cat'), true)

  assert.equal(vm.runInContext("dshwSyncSpriteLayout('/dsh-whale/role-image.png?id=yo')", ctx), false)
  assert.equal(rootEl.classList.contains('dshwv-role-cat'), false)

  ctx.dshwEffectiveHairpinRoleId = () => 'cat_ride_jiang'
  assert.equal(vm.runInContext("dshwSyncSpriteLayout('/dsh-whale/image.png')", ctx), true)
  assert.equal(rootEl.classList.contains('dshwv-role-cat'), true)

  ctx.dshwEffectiveHairpinRoleId = () => 'default'
  assert.equal(vm.runInContext("dshwSyncSpriteLayout('/dsh-whale/image.png')", ctx), false)
  assert.equal(rootEl.classList.contains('dshwv-role-cat'), false)
})
