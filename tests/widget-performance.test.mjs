import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

import { buildAdaptedWhaleWidgetBody } from '../lib/whale-client-adapter.mjs'
import { createWhaleHost } from '../lib/whale-host.mjs'
import { createWidgetSnapshotCoordinator } from '../lib/widget-snapshot-coordinator.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HTML_PATH = path.join(ROOT, 'dist', 'whale-app.html')
const MCP_PATH = path.join(ROOT, 'dist', 'mcp-server.mjs')
const CAT_URL = '/dsh-whale/role-image.png?id=cat_ride_jiang'
const ROLES = [
  { id: 'default', name: '默认', url: '/dsh-whale/image.png' },
  { id: 'whale_classic', name: '小鲸鱼', url: '/dsh-whale/role-image.png?id=whale_classic' },
  { id: 'cat_ride_jiang', name: '猫骑江', url: '/dsh-whale/role-image.png?id=cat_ride_jiang' },
]

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function flushTasks() {
  await Promise.resolve()
  await new Promise((resolve) => setImmediate(resolve))
}

async function settleTasks(rounds = 6) { for (let i = 0; i < rounds; i += 1) await flushTasks() }

function inlineScripts(html) {
  return [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map((m) => m[1]).filter((s) => s.trim())
}

test('产物只含轻量加载器且体积低于 900 KiB；宿主 widget-core 路由返回等价脚本、正确 MIME 并复用缓存', async (t) => {
  const html = fs.readFileSync(HTML_PATH, 'utf8')
  assert.ok(Buffer.byteLength(html, 'utf8') <= 900 * 1024)
  const scripts = inlineScripts(html)
  assert.equal(scripts.length, 2)
  scripts.forEach((source, i) => assert.doesNotThrow(() => new vm.Script(source, { filename: 'perf-inline-' + i + '.js' })))
  const loader = scripts.find((s) => s.includes('__dshBootWhaleWidget'))
  assert.ok(loader && loader.length < 4000, '加载器应保持轻量')
  assert.ok(!loader.includes('dshwApplyPilotOverride'))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-core-route-'))
  const host = await createWhaleHost({ dataDir: path.join(dir, 'data'), pilotHome: path.join(dir, 'pilot'), appDataDir: path.join(dir, 'app') })
  t.after(() => { host.dispose(); fs.rmSync(dir, { recursive: true, force: true }) })
  const first = await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/widget-core.js' })
  const second = await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/widget-core.js' })
  assert.equal(first.status, 200)
  assert.equal(first.headers['content-type'], 'application/javascript; charset=utf-8')
  assert.equal(first.bodyText, 'window.__DSHW_MOUNT_ANYWHERE__ = true;\n' + buildAdaptedWhaleWidgetBody())
  for (const marker of ['dshwApplyPilotOverride', 'dshwResolveSpriteUrl', 'dshwSetSprite', '__dshWhaleSyncPilot', '__dshWhaleDisablePilotOverride', '__dshWhaleReloadRoles', '/dsh-whale/pilot-status.json', '猫骑江（临时）']) {
    assert.ok(first.bodyText.includes(marker), '按需核心缺少 ' + marker)
  }
  assert.doesNotThrow(() => new vm.Script(first.bodyText, { filename: 'whale-widget-core.js' }))
  assert.equal(second.bodyText, first.bodyText)
  const post = await host.invokeWhaleRoute({ method: 'POST', url: '/dsh-whale/widget-core.js', body: '{}' })
  assert.notEqual(post.status, 200, '按需脚本仅允许只读 GET')
})

function createLoaderSandbox({ enabled, rootInitially = false } = {}) {
  const html = fs.readFileSync(HTML_PATH, 'utf8')
  const loader = inlineScripts(html).find((s) => s.includes('__dshBootWhaleWidget'))
  const stats = { fetches: [], appends: 0, removed: 0, sync: 0 }
  let root = rootInitially ? {} : null
  let responseGate = null
  const head = {
    appendChild(node) {
      stats.appends += 1
      if (node.textContent) { root = {}; node.parentNode = head }
      return node
    },
    removeChild(node) { stats.removed += 1; node.parentNode = null; return node },
  }
  const document = {
    querySelector(sel) { return sel === '.dshwv-root' ? root : null },
    createElement(tag) { assert.equal(tag, 'script'); return { dataset: {}, textContent: '', parentNode: null } },
    getElementById() { return null },
    head,
  }
  const ctx = {
    document, console: { warn() {} }, Promise,
    fetch(url, options) { stats.fetches.push({ url, options }); return responseGate.promise },
    __dshGlobalOverlayEnabled: enabled,
    __dshWhaleSyncPilot: async () => { stats.sync += 1 },
  }
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(loader, ctx, { filename: 'whale-app-loader.js' })
  return {
    ctx, stats, getRoot: () => root,
    armResponse(ok, text) { responseGate = deferred(); return (value) => responseGate.resolve({ ok, text: async () => text }) },
  }
}

test('dist 按需加载器仅在隐藏全局悬浮且无挂件时加载一次，并发调用共享同一请求，完成后不再重复执行', async () => {
  const disabled = createLoaderSandbox({ enabled: undefined })
  assert.equal(await disabled.ctx.__dshBootWhaleWidget(), false)
  assert.equal(disabled.stats.fetches.length, 0, '未确认 globalOverlay=false 时不能加载')
  disabled.ctx.__dshGlobalOverlayEnabled = true
  assert.equal(await disabled.ctx.__dshBootWhaleWidget(), false)
  assert.equal(disabled.stats.fetches.length, 0)
  const alreadyMounted = createLoaderSandbox({ enabled: false, rootInitially: true })
  assert.equal(await alreadyMounted.ctx.__dshBootWhaleWidget(), false)
  assert.equal(alreadyMounted.stats.fetches.length, 0, '已有挂件时不得再注入第二份核心')
  const runtime = createLoaderSandbox({ enabled: false })
  const resolveResponse = runtime.armResponse(true, 'window.__fakeWhaleCoreLoaded = true;')
  const first = runtime.ctx.__dshBootWhaleWidget()
  const second = runtime.ctx.__dshBootWhaleWidget()
  assert.equal(first, second, '加载中的并发调用必须复用同一 Promise')
  assert.equal(runtime.stats.fetches.length, 1)
  assert.equal(runtime.stats.fetches[0].url, '/dsh-whale/widget-core.js')
  assert.equal(runtime.stats.fetches[0].options.cache, 'no-store')
  resolveResponse()
  assert.equal(await first, true)
  assert.equal(runtime.stats.appends, 1)
  assert.equal(runtime.stats.removed, 1, '注入执行后应移除临时 script 节点')
  assert.equal(runtime.stats.sync, 1, '核心就绪后应同步一次派单状态')
  assert.equal(runtime.ctx.__dshwWidgetCoreLoading, null)
  assert.equal(await runtime.ctx.__dshBootWhaleWidget(), false)
  assert.equal(runtime.stats.fetches.length, 1, '已挂载后不再请求核心')
})

test('dist 按需加载失败会释放重入锁并允许重试，不留下第二个挂件实例', async () => {
  const runtime = createLoaderSandbox({ enabled: false })
  const resolveEmpty = runtime.armResponse(true, '')
  const firstAttempt = runtime.ctx.__dshBootWhaleWidget()
  resolveEmpty()
  assert.equal(await firstAttempt, false)
  assert.equal(runtime.stats.appends, 0)
  assert.equal(runtime.ctx.__dshwWidgetCoreLoading, null)
  const resolveRetry = runtime.armResponse(true, 'window.__retriedCore = true;')
  const retryAttempt = runtime.ctx.__dshBootWhaleWidget()
  resolveRetry()
  assert.equal(await retryAttempt, true)
  assert.equal(runtime.stats.appends, 1)
  assert.equal(runtime.stats.fetches.length, 2)
})

test('快照协调器：冷启动共享在途构建、TTL 热命中、过期先返旧并后台刷新、强制刷新作废旧响应', async () => {
  let clock = 1000
  const calls = []
  const builds = []
  const errors = []
  const coord = createWidgetSnapshotCoordinator({
    build(args) { calls.push(args.refresh); const d = deferred(); builds.push(d); return d.promise },
    now: () => clock, ttlMs: 10000, onBackgroundError: (err) => errors.push(err),
  })
  const p1 = coord.handle({})
  const p2 = coord.handle({})
  const p3 = coord.handle({})
  await flushTasks()
  assert.equal(calls.length, 1)
  assert.equal(p1, p2)
  assert.equal(p2, p3)
  builds[0].resolve({ version: 1 })
  assert.deepEqual(await p1, { version: 1 })
  clock = 5000
  assert.deepEqual(await coord.handle({}), { version: 1 })
  assert.equal(calls.length, 1, 'TTL 内直接命中快照')
  clock = 12000
  assert.deepEqual(await coord.handle({}), { version: 1 }, '过期时先立即返回旧快照')
  await settleTasks()
  assert.deepEqual(calls, [false, false], '过期后只启动一个后台刷新')
  clock = 12050
  assert.deepEqual(await coord.handle({}), { version: 1 }, '后台刷新期间继续返回旧快照，不再叠加请求')
  await flushTasks()
  assert.equal(calls.length, 2)
  builds[1].resolve({ version: 2 })
  await settleTasks()
  assert.deepEqual(await coord.handle({}), { version: 2 })
  assert.equal(calls.length, 2)
  clock = 23000
  assert.deepEqual(await coord.handle({}), { version: 2 })
  await settleTasks()
  const forced = coord.handle({ refresh: true })
  await settleTasks()
  assert.deepEqual(calls, [false, false, false, true], 'refresh:true 必须作废旧缓存并强制重新构建')
  builds[3].resolve({ version: 4 })
  assert.deepEqual(await forced, { version: 4 })
  builds[2].resolve({ version: 3 })
  await settleTasks()
  assert.deepEqual(await coord.handle({}), { version: 4 }, '被强制刷新作废的旧在途响应不能回写')
  assert.equal(calls.length, 4)
  assert.equal(errors.length, 0)
})

test('快照协调器：过期后台刷新失败保留旧快照并回报错误，恢复后仍可更新', async () => {
  let clock = 0
  let mode = 'ok'
  const errors = []
  const coord = createWidgetSnapshotCoordinator({
    now: () => clock, ttlMs: 100,
    build: async () => { if (mode === 'fail') throw new Error('temporary upstream failure'); return { at: clock } },
    onBackgroundError: (err) => errors.push(err),
  })
  assert.deepEqual(await coord.handle({}), { at: 0 })
  clock = 200; mode = 'fail'
  assert.deepEqual(await coord.handle({}), { at: 0 })
  await settleTasks()
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /temporary upstream failure/)
  assert.deepEqual(await coord.handle({}), { at: 0 }, '后台失败时保留可用的旧快照')
  await settleTasks()
  assert.equal(errors.length, 2, '上次刷新失败后允许下次访问重试')
  mode = 'ok'
  assert.deepEqual(await coord.handle({}), { at: 0 }, '下一次读取先返回旧缓存并启动后台刷新')
  await settleTasks()
  assert.deepEqual(await coord.handle({}), { at: 200 }, '后台刷新恢复后应替换旧快照')
})

test('快照协调器：写操作严格串行、写前立即失效、写期间读取等待、失败后队列继续', async () => {
  const order = []
  let builds = 0
  let gate = null
  const coord = createWidgetSnapshotCoordinator({
    build: async () => { builds += 1; return { generation: builds } },
  })
  assert.deepEqual(await coord.handle({}), { generation: 1 })
  assert.equal(builds, 1)
  const firstGate = deferred()
  const first = coord.runMutation(async () => { order.push('start-1'); await firstGate.promise; order.push('end-1'); return 'written-1' })
  const second = coord.runMutation(async () => { order.push('start-2'); return 'written-2' })
  const pendingRead = coord.handle({})
  const pendingRead2 = coord.handle({})
  await flushTasks()
  assert.deepEqual(order, ['start-1'], '第二个写必须等待第一个写完成')
  assert.equal(builds, 1, '写操作在途时不能回填旧读取结果')
  firstGate.resolve()
  assert.equal(await first, 'written-1')
  assert.equal(await second, 'written-2')
  assert.deepEqual(order, ['start-1', 'end-1', 'start-2'])
  assert.equal(await pendingRead, await pendingRead2)
  assert.equal(builds, 2, '写入完成后只构建一次新快照')
  const failedGate = deferred()
  const failed = coord.runMutation(async () => { order.push('start-fail'); await failedGate.promise; order.push('end-fail'); throw new Error('disk busy') })
  const afterFailure = coord.runMutation(async () => { order.push('start-after'); return 'recovered' })
  failedGate.resolve()
  await assert.rejects(failed, /disk busy/)
  assert.equal(await afterFailure, 'recovered')
  assert.deepEqual(order.slice(-3), ['start-fail', 'end-fail', 'start-after'])
  assert.deepEqual(await coord.handle({}), { generation: 3 }, '失败写也会使旧快照失效并由后续读取重建')
})

class MockElement {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.attributes = new Map(); this.listeners = new Map(); this.dataset = {}; this.textContent = ''; this.title = ''; this.disabled = false; this._html = ''; this.style = {} }
  get childElementCount() { return this.children.length }
  get innerHTML() { return this._html }
  set innerHTML(value) { this._html = String(value); if (this._html === '') this.children = [] }
  appendChild(child) { this.children.push(child); return child }
  setAttribute(name, value) { this.attributes.set(name, String(value)); this[name] = String(value) }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null }
  hasAttribute(name) { return this.attributes.has(name) }
  removeAttribute(name) { this.attributes.delete(name) }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn) }
}

const SNAPSHOT = {
  ok: true, version: '0.5.4.3', versionLabel: 'V0.5.4.3', mode: 'antigravity',
  tokenUnit: 'en', todayTokensFormatted: '1.25Mtoks', todayEstimatedCostUsd: 0.1234,
  antigravityQuota: { ok: true, gemini: { h5: { remainingPct: 72.5 }, weekly: { remainingPct: 60 } } },
  globalOverlay: { connectedCount: 2 },
  overlaySettings: { globalOverlay: false, linkedSkinAutoSwitch: true, autoResumeOnWeeklyReset: false },
  autoResume: { pendingCount: 3, eligibleCount: 1, history: [{ ok: false, message: '等待窗口' }] },
  roles: ROLES, selectedRole: 'default',
  pilotDispatch: { ok: true, active: true, activeCount: 2, selectedRole: 'default', linkedSkinAutoSwitch: true, overrideRoleId: 'cat_ride_jiang', overrideUrl: CAT_URL },
  models: [{ id: 'm1', displayName: 'Model <One>', pricing: { input: 1.25, cacheRead: 0.125, cacheWrite: 2.5, output: 5 }, todayUsage: { formatted: '1.25Mtoks', estimatedCostUsd: 0.1234 } }],
}

function createPanelRuntime() {
  const html = fs.readFileSync(HTML_PATH, 'utf8')
  const ui = inlineScripts(html).find((s) => s.includes('const __sp=document.getElementById("agy-settings-panel")'))
  const aStart = ui.indexOf('var Ro='), bStart = ui.indexOf('const __sp='), cStart = ui.indexOf('wC?.addEventListener', bStart)
  const arStart = ui.indexOf('const __arBtn='), arEnd = ui.indexOf('__arBtn?.addEventListener', arStart)
  assert.ok(aStart >= 0 && bStart > aStart && cStart > bStart && arStart > cStart && arEnd > arStart)
  const ids = new Map()
  for (const id of ['agy-status-pill', 'agy-unit-btn', 'agy-global-btn', 'agy-refresh-btn', 'agy-menu-btn', 'agy-send-btn', 'agy-pricing-total', 'agy-pricing-tbody', 'agy-settings-panel', 'agy-settings-close', 'agy-role-list', 'agy-linked-skin-btn', 'agy-linked-skin-note', 'agy-role-hint', 'agy-autoresume-btn', 'agy-autoresume-check-btn', 'agy-autoresume-status']) ids.set(id, new MockElement())
  const storage = new Map([['dshw-role', 'default']])
  const calls = { fetch: 0, boot: 0, disable: 0, intervals: [], pilotWatch: 0 }
  const localStorage = { getItem: (k) => storage.has(k) ? storage.get(k) : null, setItem: (k, v) => storage.set(k, String(v)) }
  const ctx = {
    console, Promise, URL, setTimeout, clearTimeout, setInterval, clearInterval, HTMLElement: MockElement,
    document: { getElementById: (id) => ids.get(id) || null, createElement: (tag) => new MockElement(tag), querySelector: () => null, dispatchEvent() {} },
    localStorage, fr: {}, xt: {}, zC: () => {}, Gz: () => {}, Wz: () => {},
    fetch: async (url) => { calls.fetch += 1; throw new Error('首屏水合不应再拉取 ' + url) },
    vm: true, Rt: 'zh', __dshGlobalOverlayEnabled: true,
    __dshWhaleDisablePilotOverride: () => { calls.disable += 1 },
    __dshBootWhaleWidget: () => { calls.boot += 1 },
    __startPilotWatch: () => { calls.pilotWatch += 1 },
  }
  ctx.window = ctx
  ctx.window.fetch = ctx.fetch
  ctx.window.localStorage = localStorage
  ctx.window.__DSHW_INITIAL_ROLE_ID__ = 'default'
  ctx.window.setInterval = (fn, ms) => { calls.intervals.push({ fn, ms }); return calls.intervals.length }
  vm.createContext(ctx)
  const run = (code) => vm.runInContext(code, ctx)
  run(ui.slice(aStart, bStart))
  run(ui.slice(bStart, cStart))
  run(ui.slice(arStart, arEnd))
  ctx.__startPilotWatch = () => { calls.pilotWatch += 1 }
  return { ui, ctx, ids, storage, calls, run }
}

test('首屏水合：单条 structuredContent 直接渲染胶囊、单位、全局悬浮、联动临时态、续跑状态、皮肤与模型用量，零额外请求', async () => {
  const { ctx, ids, storage, calls, run } = createPanelRuntime()
  ctx.xt.ontoolresult({ structuredContent: SNAPSHOT })
  assert.equal(calls.fetch, 0, 'ontoolresult 后不应用任何路由请求补齐首屏')
  assert.equal(calls.boot, 1, 'globalOverlay=false 时应启动本地内嵌挂件')
  assert.equal(ctx.__dshGlobalOverlayEnabled, false)
  assert.equal(ctx.__hydratedFromToolResult, true)
  assert.equal(ids.get('agy-status-pill').textContent, '5小时 72.5% / 本周 60.0% / 今日 1.25Mtoks')
  assert.equal(ids.get('agy-unit-btn').textContent, '单位：K/M/B toks')
  assert.equal(ids.get('agy-global-btn').textContent, '全局悬浮：关')
  assert.equal(run('Rt'), 'en')
  assert.equal(ids.get('agy-linked-skin-btn').textContent, '已开启')
  assert.equal(ids.get('agy-linked-skin-note').textContent, 'DSH 派单进行中（2 个活跃任务），正在临时使用「猫骑江」；全部结束后恢复「默认」')
  assert.ok(ids.get('agy-role-hint').textContent.includes('当前临时使用「猫骑江」'))
  const roleList = ids.get('agy-role-list')
  const button = (id) => roleList.children[ROLES.findIndex((r) => r.id === id)]
  assert.equal(roleList.children.length, 3)
  assert.equal(button('default').getAttribute('aria-pressed'), 'false')
  assert.equal(button('default').dataset.persisted, 'true')
  assert.equal(button('cat_ride_jiang').getAttribute('aria-pressed'), 'true')
  assert.equal(button('cat_ride_jiang').textContent, '猫骑江（临时）')
  assert.equal(button('cat_ride_jiang').dataset.persisted, 'false')
  assert.equal(storage.get('dshw-role'), 'default', '临时显示不能写成持久皮肤')
  assert.equal(ctx.__DSHW_INITIAL_ROLE_ID__, 'default')
  assert.equal(ids.get('agy-autoresume-btn').textContent, '周重置续跑：关')
  assert.equal(ids.get('agy-autoresume-status').textContent, '已关闭 · 待续跑 3 个（就绪 1 个） · 最近：等待窗口')
  assert.equal(ids.get('agy-pricing-total').textContent, '今日 1.25Mtoks / 估算 $0.12')
  const table = ids.get('agy-pricing-tbody').innerHTML
  for (const text of ['Model &lt;One&gt;', '$1.25', '$0.125', '$2.5', '1.25Mtoks ($0.12)']) assert.ok(table.includes(text), '定价表缺少 ' + text)
  assert.equal(await run('__waitForHydration(80)'), true, '已水合的页面无需等待超时')
  assert.equal(calls.fetch, 0)
})

test('启动路径：connect 后 80ms 内到达 ontoolresult 即跳过全部首屏请求；未水合时六路回退并发而非串行瀑布', async () => {
  const hot = createPanelRuntime()
  const hotCalls = hot.calls
  hot.ctx.xt.connect = async () => { await new Promise((resolve) => setTimeout(resolve, 5)); hot.ctx.xt.ontoolresult({ structuredContent: SNAPSHOT }) }
  hot.ctx.xt.getHostContext = () => ({})
  hot.ctx.xt.getHostCapabilities = () => ({ message: true })
  hot.run(hot.ui.slice(hot.ui.indexOf('async function IC()'), hot.ui.indexOf('const __arBtn=', hot.ui.indexOf('async function IC()'))))
  await hot.run('IC()')
  assert.equal(hotCalls.fetch, 0, '热启动不应再调用 nw/balance/models/roles/pilot/auto-resume 路由')
  assert.equal(hot.ctx.__hydratedFromToolResult, true)
  assert.equal(hotCalls.pilotWatch, 1, '水合后只启动一个派单轮询')
  assert.equal(hotCalls.intervals.length, 1)
  assert.equal(hotCalls.intervals[0].ms, 30000)
  assert.ok(hotCalls.boot >= 1)
  assert.equal(hot.ids.get('agy-status-pill').textContent, '5小时 72.5% / 本周 60.0% / 今日 1.25Mtoks')
  assert.equal(hot.ids.get('agy-autoresume-status').textContent.includes('待续跑 3 个'), true)
  const cold = createPanelRuntime()
  cold.run(hot.ui.slice(hot.ui.indexOf('async function IC()'), hot.ui.indexOf('const __arBtn=', hot.ui.indexOf('async function IC()'))))
  const names = ['nw', '__syncBal', '$_', '__syncRolesOnly', '__syncPilotNow', '__syncAr']
  const gates = {}
  for (const name of names) {
    const gate = deferred(); gates[name] = gate
    cold.ctx[name] = () => { cold.calls.started.push(name); return gate.promise }
    cold.calls.started = cold.calls.started || []
  }
  cold.ctx.__waitForHydration = async () => false
  cold.ctx.xt.connect = async () => {}
  cold.ctx.xt.getHostContext = () => ({})
  cold.ctx.xt.getHostCapabilities = () => ({ message: true })
  cold.ctx.__syncLocalWidgetDisplay = () => { cold.calls.display = (cold.calls.display || 0) + 1 }
  cold.ctx.rw = () => {}
  const start = cold.run('IC()')
  await flushTasks()
  assert.deepEqual([...cold.calls.started].sort(), [...names].sort(), '未水合时六个首屏回退请求应同时发起')
  for (const name of names) gates[name].resolve('ok')
  await start
  assert.equal(cold.calls.pilotWatch, 1)
  assert.equal(cold.calls.intervals.length, 1)
  assert.equal(cold.calls.intervals[0].ms, 30000)
})

class McpClient {
  constructor(env) {
    this.stderr = ''
    this.nextId = 1
    this.pending = new Map()
    this.buffer = ''
    this.child = spawn(process.execPath, [MCP_PATH], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child.stdout.setEncoding('utf8')
    this.child.stderr.setEncoding('utf8')
    this.child.stderr.on('data', (chunk) => { this.stderr = (this.stderr + chunk).slice(-8000) })
    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk
      let idx
      while ((idx = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, idx).trim(); this.buffer = this.buffer.slice(idx + 1)
        if (!line) continue
        let msg; try { msg = JSON.parse(line) } catch { throw new Error('非 JSON 标准输出: ' + line.slice(0, 120)) }
        if (msg.id != null && this.pending.has(msg.id)) { const p = this.pending.get(msg.id); this.pending.delete(msg.id); clearTimeout(p.timer); p.resolve(msg) }
      }
    })
    this.exited = false
    this.exitPromise = once(this.child, 'exit').then(([code, signal]) => {
      this.exited = true
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('MCP 子进程提前退出 code=' + code + ' signal=' + signal + ' stderr=' + this.stderr.slice(-1000))) }
      this.pending.clear()
    })
  }
  send(method, params, timeoutMs = 15000) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('MCP 请求超时 ' + method + ' stderr=' + this.stderr.slice(-1000))) }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }) + '\n')
    })
  }
  sendBatch(requests, timeoutMs = 15000) {
    const entries = requests.map(({ method, params }) => {
      const id = this.nextId++
      const promise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('MCP 批请求超时 ' + method + ' stderr=' + this.stderr.slice(-1000))) }, timeoutMs)
        this.pending.set(id, { resolve, reject, timer })
      })
      return { id, method, params, promise }
    })
    // 同一管道写入，保证慢刷新与紧随其后的轻量请求被同一批读入，再验证调度顺序。
    this.child.stdin.write(entries.map(({ id, method, params }) => JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })).join('\n') + '\n')
    return entries
  }
  async call(name, args) {
    const msg = await this.send('tools/call', { name, arguments: args })
    assert.ok(msg.result, '工具调用返回错误: ' + JSON.stringify(msg).slice(0, 800) + ' stderr=' + this.stderr.slice(-500))
    return msg.result
  }
  async stop() {
    if (!this.exited) { this.child.stdin.end(); await Promise.race([this.exitPromise, new Promise((resolve) => setTimeout(resolve, 2000))]) }
    if (!this.exited) { this.child.kill(); await Promise.race([this.exitPromise, new Promise((resolve) => setTimeout(resolve, 2000))]) }
  }
}

function median(values) { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)] }
function min(values) { return Math.min(...values) }
function roundMs(value) { return Number(value.toFixed(3)) }

test('MCP 子进程实测：预热后 whale_open_widget 热命中低于 5ms、大资源读取低于 10ms，强制刷新与 PUT/POST/DELETE 写后立即失效', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-mcp-perf-'))
  const dataDir = path.join(dir, 'data')
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true }); fs.mkdirSync(path.join(dir, 'pilot'), { recursive: true })
  const env = { ...process.env, WHALE_NO_OVERLAY: '1', AGY_NATIVE_BRIDGE: '0', AGY_WHALE_DATA_DIR: dataDir, AGY_DSH_PILOT_HOME: path.join(dir, 'pilot'), ANTIGRAVITY_APP_DATA_DIR: path.join(dir, 'app') }
  delete env.ANTIGRAVITY_LS_ADDRESS; delete env.ANTIGRAVITY_CSRF_TOKEN
  const client = new McpClient(env)
  t.after(async () => { await client.stop(); fs.rmSync(dir, { recursive: true, force: true }) })
  const init = await client.send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'whale-perf-test', version: '1' } })
  assert.equal(init.result.serverInfo.version, '0.5.4.3')
  const baseline = (await client.call('whale_open_widget', {})).structuredContent
  assert.equal(baseline.version, '0.5.4.3')
  assert.ok(Array.isArray(baseline.roles) && baseline.roles.length >= 1)
  assert.ok(Array.isArray(baseline.models) && baseline.models.length > 0)
  assert.equal(typeof baseline.todayTokensFormatted, 'string')
  assert.ok(baseline.today && typeof baseline.today.formatted === 'string')
  assert.ok(baseline.pilotDispatch && typeof baseline.pilotDispatch.active === 'boolean', '首屏包含隔离的派单状态')
  await new Promise((resolve) => setTimeout(resolve, 30))
  const widgetTimes = [], readTimes = [], fetchedTimes = new Set()
  for (let i = 0; i < 12; i += 1) {
    let start = performance.now()
    const widget = (await client.call('whale_open_widget', {})).structuredContent
    widgetTimes.push(performance.now() - start)
    assert.deepEqual(widget, baseline, 'TTL 内的缓存命中应返回同一份结构化快照')
    fetchedTimes.add(widget.antigravityQuota?.fetchedAtMs)
    start = performance.now()
    const read = await client.send('resources/read', { uri: 'ui://whale/app.html' })
    readTimes.push(performance.now() - start)
    const text = read.result.contents[0].text
    assert.equal(text, fs.readFileSync(HTML_PATH, 'utf8'))
  }
  assert.ok(median(widgetTimes) < 5, 'whale_open_widget 缓存命中中位耗时必须 <5ms，实测 ' + roundMs(median(widgetTimes)))
  assert.ok(median(widgetTimes) < 5 && median(readTimes) < 10, 'TTL 工具热命中须 <5ms，约 740KB 完整资源帧端到端须 <10ms；实测 read=' + roundMs(median(readTimes)) + 'ms widget=' + roundMs(median(widgetTimes)) + 'ms')
  assert.equal(fetchedTimes.size, 1, 'TTL 内没有触发重建')
  const refreshStart = performance.now()
  const refreshed = (await client.call('whale_open_widget', { refresh: true })).structuredContent
  const refreshMs = performance.now() - refreshStart
  assert.notEqual(refreshed.antigravityQuota.fetchedAtMs, baseline.antigravityQuota.fetchedAtMs, 'refresh:true 立即失效并重建快照')
  const afterRefresh = await client.call('whale_open_widget', {})
  assert.equal(afterRefresh.structuredContent.antigravityQuota.fetchedAtMs, refreshed.antigravityQuota.fetchedAtMs, '强制刷新后下一次读取直接命中新快照')
  const bridge = async (method, url, body) => (await client.call('whale_http_bridge', { method, url, body: body === undefined ? '' : JSON.stringify(body) })).structuredContent
  const put = await bridge('PUT', '/dsh-whale/agy-config.json', { tokenUnit: 'en', linkedSkinAutoSwitch: false })
  assert.equal(put.status, 200)
  let fresh = (await client.call('whale_open_widget', {})).structuredContent
  assert.equal(fresh.tokenUnit, 'en', 'PUT 后非 refresh 读取必须看到新设置，不能返回旧缓存')
  assert.equal(fresh.overlaySettings.linkedSkinAutoSwitch, false)
  const post = await bridge('POST', '/dsh-whale/agy-config.json', { tokenUnit: 'zh', linkedSkinAutoSwitch: true })
  assert.equal(post.status, 200)
  fresh = (await client.call('whale_open_widget', {})).structuredContent
  assert.equal(fresh.tokenUnit, 'zh', 'POST 后同样立即失效')
  assert.equal(fresh.overlaySettings.linkedSkinAutoSwitch, true)
  // 从数据目录外写改写偏好，再经 bridge 发送 host 未实现的 DELETE；缓存仍须失效并读到新偏好。
  const prefsPath = path.join(dataDir, 'prefs.json')
  const prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8')); prefs.tokenUnit = 'en'; fs.writeFileSync(prefsPath, JSON.stringify(prefs, null, 2))
  const del = await bridge('DELETE', '/dsh-whale/agy-config.json')
  assert.equal(typeof del.status, 'number')
  fresh = (await client.call('whale_open_widget', {})).structuredContent
  assert.equal(fresh.tokenUnit, 'en', 'DELETE 即使处理器不支持也必须使缓存失效，不能返回旧快照')
  assert.match(client.stderr, /^$/s, 'MCP 子进程 stderr 不应出现异常日志')
  t.diagnostic('MCP hot resources/read median=' + roundMs(median(readTimes)) + 'ms min=' + roundMs(min(readTimes)) + 'ms; whale_open_widget median=' + roundMs(median(widgetTimes)) + 'ms min=' + roundMs(min(widgetTimes)) + 'ms; refresh:true=' + roundMs(refreshMs) + 'ms')
})

test('MCP 调度并发与资源缓存：刷新在途不阻塞 resources/read，HTML 文件 mtime/size 变化后自动重读', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-mcp-mtime-'))
  const htmlFile = path.join(dir, 'app.html')
  fs.writeFileSync(htmlFile, '<!doctype html><p>whale-mtime-v1</p>')
  const env = { ...process.env, WHALE_NO_OVERLAY: '1', AGY_NATIVE_BRIDGE: '0', WHALE_APP_HTML: htmlFile, AGY_WHALE_DATA_DIR: path.join(dir, 'data'), AGY_DSH_PILOT_HOME: path.join(dir, 'pilot'), ANTIGRAVITY_APP_DATA_DIR: path.join(dir, 'app') }
  delete env.ANTIGRAVITY_LS_ADDRESS; delete env.ANTIGRAVITY_CSRF_TOKEN
  const client = new McpClient(env)
  t.after(async () => { await client.stop(); fs.rmSync(dir, { recursive: true, force: true }) })
  await client.send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'whale-mtime-test', version: '1' } })
  const r1 = await client.send('resources/read', { uri: 'ui://whale/app.html' })
  assert.match(r1.result.contents[0].text, /whale-mtime-v1/)
  fs.writeFileSync(htmlFile, '<!doctype html><p>whale-mtime-v2-longer</p>')
  fs.utimesSync(htmlFile, new Date(), new Date(Date.now() + 2000))
  const r2 = await client.send('resources/read', { uri: 'ui://whale/app.html' })
  assert.match(r2.result.contents[0].text, /whale-mtime-v2-longer/, '文件变化后不能返回陈旧的内嵌 HTML')
  const times = []
  for (let i = 0; i < 8; i += 1) { const start = performance.now(); const r = await client.send('resources/read', { uri: 'ui://whale/app.html' }); times.push(performance.now() - start); assert.match(r.result.contents[0].text, /whale-mtime-v2-longer/) }
  assert.ok(median(times) < 5)
  // 大刷新先入队；紧随其后的轻量 ping 与 resources/read 必须能独立返回，不能被刷新串行阻塞。
  const [refreshReq, pingReq, readReq] = client.sendBatch([
    { method: 'tools/call', params: { name: 'whale_open_widget', arguments: { refresh: true } } },
    { method: 'ping' },
    { method: 'resources/read', params: { uri: 'ui://whale/app.html' } },
  ])
  const order = []
  const refreshMsg = refreshReq.promise.then((m) => { order.push('refresh'); return m })
  const pingMsg = pingReq.promise.then((m) => { order.push('ping'); return m })
  const readMsg = readReq.promise.then((m) => { order.push('read'); return m })
  const [refreshed, pinged, read] = await Promise.all([refreshMsg, pingMsg, readMsg])
  assert.ok(refreshed.result.structuredContent.ok)
  assert.deepEqual(pinged.result, {})
  assert.match(read.result.contents[0].text, /whale-mtime-v2-longer/)
  assert.ok(order.indexOf('ping') < order.indexOf('refresh'), 'ping 不应排在慢刷新之后，实际顺序=' + order.join(','))
  assert.ok(order.indexOf('read') < order.indexOf('refresh'), 'resources/read 不应排在慢刷新之后，实际顺序=' + order.join(','))
  t.diagnostic('resource mtime fallback median=' + roundMs(median(times)) + 'ms; concurrent order=' + order.join(' < '))
})
