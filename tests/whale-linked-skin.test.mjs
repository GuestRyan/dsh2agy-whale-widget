import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

import { readPilotDispatchStatus, createWhaleHost } from '../lib/whale-host.mjs'
import { buildAdaptedWhaleWidgetBody, buildGlobalOverlayClientScript, computeOverlayBuildSig } from '../lib/whale-client-adapter.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEAD_PID = 2147483647
const IMG_URL = '/dsh-whale/image.png?v=2'
const CAT_URL = '/dsh-whale/role-image.png?id=cat_ride_jiang'

function makePilotDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-pilot-status-'))
  fs.mkdirSync(path.join(dir, 'runs'), { recursive: true })
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
function writeJson(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value), 'utf8') }
function writeRun(dir, id, state, extra = {}) { const file = path.join(dir, 'runs', id + '.json'); writeJson(file, { run_id: id, state, ...extra }); return file }

test('有活跃 DSH 运行时切换猫骑江：active-runs 的 pid 已退出且 runtime 存活，多子代理与旧 mtime 均保留', (t) => {
  const dir = makePilotDir(t)
  writeJson(path.join(dir, 'runtime.json'), { pid: process.pid, host: '127.0.0.1', port: 12345 })
  writeJson(path.join(dir, 'active-runs.json'), { version: 1, activeCount: 2, activeRunIds: ['run-running', 'run-waiting'], updatedAtMs: Date.now(), pid: DEAD_PID })
  const old = new Date('2020-01-01T00:00:00Z')
  const running = writeRun(dir, 'run-running', 'running', { started_at: old.toISOString() })
  fs.utimesSync(running, old, old)
  writeRun(dir, 'run-waiting', 'waiting')
  writeRun(dir, 'run-done', 'completed')
  fs.writeFileSync(path.join(dir, 'runs', 'broken.json'), '{not json', 'utf8')
  const status = readPilotDispatchStatus({ pilotHome: dir })
  assert.equal(status.ok, true)
  assert.equal(status.active, true)
  assert.equal(status.activeCount, 2)
  assert.deepEqual([...status.activeRunIds].sort(), ['run-running', 'run-waiting'])
  assert.equal(status.overrideRoleId, 'cat_ride_jiang')
  assert.equal(status.overrideUrl, CAT_URL)
})

test('仅存在 runs/*.json 或 runtime 损坏时仍识别活跃任务；无快照的新鲜索引可短暂占位', (t) => {
  const dir = makePilotDir(t)
  assert.equal(readPilotDispatchStatus({ pilotHome: dir }).active, false)
  writeRun(dir, 'run-only-snapshot', 'queued')
  let status = readPilotDispatchStatus({ pilotHome: dir })
  assert.equal(status.active, true)
  assert.equal(status.activeCount, 1)
  assert.deepEqual(status.activeRunIds, ['run-only-snapshot'])
  assert.equal(status.overrideRoleId, 'cat_ride_jiang')
  fs.writeFileSync(path.join(dir, 'runtime.json'), '{broken', 'utf8')
  status = readPilotDispatchStatus({ pilotHome: dir })
  assert.equal(status.active, true, '损坏的 runtime 不应掩盖有效运行快照')
  fs.rmSync(path.join(dir, 'runs'), { recursive: true, force: true })
  writeJson(path.join(dir, 'active-runs.json'), { version: 1, activeCount: 1, activeRunIds: ['fresh-index-only'], updatedAtMs: Date.now(), pid: DEAD_PID })
  status = readPilotDispatchStatus({ pilotHome: dir })
  assert.equal(status.active, true)
  assert.deepEqual(status.activeRunIds, ['fresh-index-only'])
  writeJson(path.join(dir, 'active-runs.json'), { version: 1, activeCount: 1, activeRunIds: ['stale-index-only'], updatedAtMs: 1, pid: DEAD_PID })
  status = readPilotDispatchStatus({ pilotHome: dir })
  assert.equal(status.active, false, '过期且无运行快照的索引不能长期锁住临时皮肤')
  assert.equal(status.overrideRoleId, null)
})

test('任务结束后恢复 overrideRoleId=null，即使 active-runs 仍保留短命子进程 pid 与旧索引', (t) => {
  const dir = makePilotDir(t)
  writeJson(path.join(dir, 'runtime.json'), { pid: process.pid })
  writeRun(dir, 'run-finish', 'running')
  writeJson(path.join(dir, 'active-runs.json'), { version: 1, activeCount: 1, activeRunIds: ['run-finish'], updatedAtMs: Date.now(), pid: DEAD_PID })
  let status = readPilotDispatchStatus({ pilotHome: dir })
  assert.equal(status.active, true)
  assert.equal(status.overrideRoleId, 'cat_ride_jiang')
  writeRun(dir, 'run-finish', 'completed', { endedAt: new Date().toISOString() })
  status = readPilotDispatchStatus({ pilotHome: dir })
  assert.equal(status.active, false)
  assert.equal(status.activeCount, 0)
  assert.deepEqual(status.activeRunIds, [])
  assert.equal(status.overrideRoleId, null)
  assert.equal(status.overrideUrl, null)
  writeRun(dir, 'run-finish', 'failed')
  assert.equal(readPilotDispatchStatus({ pilotHome: dir }).overrideRoleId, null)
})

test('DSH 主进程确认退出后的遗留 running 快照视为孤儿，自动撤销临时皮肤', (t) => {
  const dir = makePilotDir(t)
  writeJson(path.join(dir, 'runtime.json'), { pid: DEAD_PID })
  writeRun(dir, 'orphan-run', 'running')
  writeJson(path.join(dir, 'active-runs.json'), { activeCount: 1, activeRunIds: ['orphan-run'], updatedAtMs: Date.now(), pid: DEAD_PID })
  const status = readPilotDispatchStatus({ pilotHome: dir })
  assert.equal(status.active, false)
  assert.equal(status.overrideRoleId, null)
})

test('联动开关关闭、非默认持久皮肤或猫骑江图片缺失时不触发临时覆盖', (t) => {
  const dir = makePilotDir(t)
  writeRun(dir, 'run-gates', 'running')
  const off = readPilotDispatchStatus({ pilotHome: dir, linkedSkinAutoSwitch: false })
  assert.equal(off.active, true)
  assert.equal(off.overrideRoleId, null)
  assert.equal(off.overrideUrl, null)
  assert.equal(off.linkedSkinAutoSwitch, false)
  const custom = readPilotDispatchStatus({ pilotHome: dir, selectedRole: 'whale_classic' })
  assert.equal(custom.active, true)
  assert.equal(custom.overrideRoleId, null)
  assert.equal(custom.selectedRole, 'whale_classic')
  const missing = readPilotDispatchStatus({ pilotHome: dir, catSkinAvailable: false })
  assert.equal(missing.active, true)
  assert.equal(missing.overrideRoleId, null)
})

test('GemLatch/Gemini 派发的任务不触发猫骑江，仅 agy 派发任务切换', (t) => {
  const dir = makePilotDir(t)
  const gemRunsFile = path.join(dir, 'gemlatch-runs.json')
  writeJson(gemRunsFile, {
    'prun-gem-1': { run_id: 'prun-gem-1', title: '回调联调测试', state: 'dispatched' },
  })
  // 1) runs.json 中登记的 GemLatch 任务：不触发
  writeRun(dir, 'prun-gem-1', 'running')
  // 2) 默认标题为 Gemini委派-* 的任务：不触发
  writeJson(path.join(dir, 'runs', 'prun-gem-title.json'), { run_id: 'prun-gem-title', state: 'running', title: 'Gemini委派-20261219-221827' })
  // 3) 显式标记 source 为 gemlatch/gemini 的任务：不触发
  writeJson(path.join(dir, 'runs', 'prun-gem-src.json'), { run_id: 'prun-gem-src', state: 'running', source: 'gemlatch' })
  // active-runs.json 提示同样排除 GemLatch 任务
  writeJson(path.join(dir, 'active-runs.json'), {
    activeCount: 3,
    activeRunIds: ['prun-gem-1', 'prun-gem-title', 'prun-gem-src'],
    updatedAtMs: Date.now(),
  })
  const onlyGem = readPilotDispatchStatus({ pilotHome: dir, gemlatchRunsFile: gemRunsFile })
  assert.equal(onlyGem.active, false)
  assert.equal(onlyGem.activeCount, 0)
  assert.equal(onlyGem.overrideRoleId, null)

  // 一旦存在 agy 派发的任务，立即切换为猫骑江，且计数仅包含 agy 任务
  writeRun(dir, 'prun-agy-1', 'running')
  const withAgy = readPilotDispatchStatus({ pilotHome: dir, gemlatchRunsFile: gemRunsFile })
  assert.equal(withAgy.active, true)
  assert.equal(withAgy.activeCount, 1)
  assert.deepEqual(withAgy.activeRunIds, ['prun-agy-1'])
  assert.equal(withAgy.overrideRoleId, 'cat_ride_jiang')
})

const ROLES = [
  { id: 'default', name: '默认', url: IMG_URL },
  { id: 'whale_classic', name: '小鲸鱼', url: '/dsh-whale/role-image.png?id=whale_classic' },
  { id: 'cat_ride_jiang', name: '猫骑江', url: CAT_URL },
]

function createRoleRuntime(body) {
  const runtime = { imgWrites: [], hitChecks: [], labels: [], selected: [], timers: [], closeCalls: 0, renderCalls: 0 }
  const img = { _value: IMG_URL, get src() { return this._value }, set src(v) { this._value = String(v); runtime.imgWrites.push(String(v)) } }
  const rawStorage = new Map([['dshw-role', 'default']])
  const sandbox = {
    IMG_URL, initRoleUrl: IMG_URL, img,
    currentRole: { id: 'default', name: '默认', url: IMG_URL },
    setupHitTest(url) { runtime.hitChecks.push(url) },
    setRoleBtnText(text) { runtime.labels.push(text) },
    selectRole(id) { runtime.selected.push(id) },
    closeRolePanel() { runtime.closeCalls += 1 },
    renderRolePanel() { runtime.renderCalls += 1 },
    localStorage: { getItem(k) { return rawStorage.has(k) ? rawStorage.get(k) : null }, setItem(k, v) { rawStorage.set(k, String(v)) } },
    document: { createElement(tag) { if (tag !== 'a') return {}; return { pathname: '', search: '', set href(value) { const u = new URL(String(value), 'http://127.0.0.1:1867'); this.pathname = u.pathname; this.search = u.search } } } },
    URL,
    setTimeout(fn, ms) { runtime.timers.push({ type: 'timeout', fn, ms }); return runtime.timers.length },
    setInterval(fn, ms) { runtime.timers.push({ type: 'interval', fn, ms }); return runtime.timers.length },
    clearTimeout() {}, clearInterval() {},
  }
  sandbox.window = sandbox
  vm.createContext(sandbox)
  const start = body.indexOf('var DSHW_CAT_RIDE_URL')
  const end = body.indexOf('\nfunction roleUrl(', start)
  assert.ok(start > 0 && end > start, '应从真实适配结果定位角色切换函数')
  vm.runInContext(body.slice(start, end), sandbox, { filename: 'adapted-role-runtime.js' })
  const loadStart = body.indexOf('function loadRoles()')
  const loadEnd = body.indexOf('\nfunction setRoleBtnText', loadStart)
  assert.ok(loadStart > 0 && loadEnd > loadStart)
  sandbox.ROLE_URL = '/dsh-whale/roles.json'
  sandbox.roleList = []
  vm.runInContext(body.slice(loadStart, loadEnd), sandbox, { filename: 'adapted-load-roles.js' })
  const exposeStart = body.indexOf('try {\n  window.__dshWhaleRoot = root')
  const exposeEnd = body.indexOf('\nfunction dshwReattachRoot()', exposeStart)
  assert.ok(exposeStart > 0 && exposeEnd > exposeStart)
  sandbox.root = { isConnected: true }
  sandbox.dshwBodyNodes = []
  sandbox.refresh = () => {}
  sandbox.busy = false
  sandbox.state = { linkedSkinAutoSwitch: true, pilotDispatch: null }
  sandbox.fetch = async () => { throw new Error('unexpected fetch') }
  vm.runInContext(body.slice(exposeStart, exposeEnd), sandbox, { filename: 'adapted-sync-runtime.js' })
  return { ctx: sandbox, runtime, rawStorage }
}

test('适配后的角色运行时以幂等对账切到猫骑江、容忍异步漂移并恢复默认；非默认不覆盖', () => {
  const body = buildAdaptedWhaleWidgetBody()
  const { ctx, runtime } = createRoleRuntime(body)
  assert.equal(vm.runInContext('dshwLogicalSpriteUrl', ctx), IMG_URL)
  vm.runInContext('dshwApplyPilotOverride(true)', ctx)
  assert.equal(ctx.img.src, CAT_URL)
  assert.equal(ctx.dshwLogicalSpriteUrl, CAT_URL)
  assert.equal(runtime.labels.at(-1), '猫骑江（临时）')
  assert.equal(runtime.hitChecks.at(-1), CAT_URL)
  assert.equal(ctx.currentRole.id, 'default', '临时猫骑江不能写坏持久角色')
  const writes = runtime.imgWrites.length
  const checks = runtime.hitChecks.length
  vm.runInContext('dshwApplyPilotOverride(true)', ctx)
  assert.equal(runtime.imgWrites.length, writes, '已正确显示时重复同步不应重写图片或重置命中图')
  assert.equal(runtime.hitChecks.length, checks)
  // 模拟 refresh/loadRoles 或异步图片任务把 src 改回默认；相同 active 值也必须能自愈。
  ctx.img._value = IMG_URL
  vm.runInContext('dshwApplyPilotOverride(true)', ctx)
  assert.equal(ctx.img.src, CAT_URL, '同值同步必须纠正被覆盖的图片')
  assert.equal(runtime.labels.at(-1), '猫骑江（临时）')
  // 全局注入层允许读取到 data/blob 或绝对 URL；不能因此误判并清掉逻辑上的猫骑江。
  ctx.img._value = 'data:image/png;base64,AAAA'
  let count = runtime.imgWrites.length
  vm.runInContext('dshwApplyPilotOverride(true)', ctx)
  assert.equal(runtime.imgWrites.length, count)
  ctx.img._value = 'http://127.0.0.1:1867' + CAT_URL
  vm.runInContext('dshwApplyPilotOverride(true)', ctx)
  assert.equal(runtime.imgWrites.length, count, '绝对 URL 与相对路径归一后相同')
  vm.runInContext('dshwApplyPilotOverride(false)', ctx)
  assert.equal(ctx.img.src, IMG_URL)
  assert.equal(ctx.dshwLogicalSpriteUrl, IMG_URL)
  assert.equal(runtime.labels.at(-1), '默认')
  assert.equal(runtime.hitChecks.at(-1), IMG_URL)
  vm.runInContext("applyRole('whale_classic', '小鲸鱼', '/dsh-whale/role-image.png?id=whale_classic', true)", ctx)
  count = runtime.imgWrites.length
  vm.runInContext('dshwApplyPilotOverride(true)', ctx)
  assert.equal(ctx.currentRole.id, 'whale_classic')
  assert.equal(ctx.img.src, ROLES[1].url)
  assert.equal(runtime.imgWrites.length, count, '非默认皮肤不能被联动覆盖')
  assert.ok(!runtime.labels.at(-1).includes('临时'))
  vm.runInContext('dshwApplyPilotOverride(false)', ctx)
  assert.equal(ctx.img.src, ROLES[1].url)
})

test('loadRoles 的异步响应与余额刷新不会覆盖进行中的临时皮肤，结束后恢复服务端持久选择', async () => {
  const body = buildAdaptedWhaleWidgetBody()
  const { ctx, runtime } = createRoleRuntime(body)
  let serverRole = 'default'
  ctx.fetch = async (url) => {
    if (url !== '/dsh-whale/roles.json') return { ok: true, json: async () => ({ ok: true }) }
    return { ok: true, json: async () => ({ ok: true, selectedRole: serverRole, roles: ROLES }) }
  }
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  vm.runInContext('dshwApplyPilotOverride(true)', ctx)
  vm.runInContext('loadRoles()', ctx); await flush()
  assert.equal(ctx.currentRole.id, 'default')
  assert.equal(ctx.img.src, CAT_URL, 'loadRoles 返回 default 时必须仍解析为临时猫骑江')
  assert.equal(runtime.labels.at(-1), '猫骑江（临时）')
  assert.equal(ctx.localStorage.getItem('dshw-role'), 'default', '持久选择仍是 default')
  assert.equal(runtime.selected.length, 0, '恢复展示不能误调用 selectRole 持久化猫骑江')
  vm.runInContext('dshwApplyPilotOverride(false)', ctx)
  vm.runInContext('loadRoles()', ctx); await flush()
  assert.equal(ctx.currentRole.id, 'default')
  assert.equal(ctx.img.src, IMG_URL)
  assert.equal(runtime.labels.at(-1), '默认')
  serverRole = 'whale_classic'
  vm.runInContext('loadRoles()', ctx); await flush()
  assert.equal(ctx.currentRole.id, 'whale_classic')
  assert.equal(ctx.img.src, ROLES[1].url)
})

test('挂载后的适配核心自动安排首屏 80ms 对账与每 2s 轮询，不依赖手动点击皮肤菜单', async () => {
  const body = buildAdaptedWhaleWidgetBody()
  const { ctx, runtime } = createRoleRuntime(body)
  const timeout = runtime.timers.find((t) => t.type === 'timeout')
  const interval = runtime.timers.find((t) => t.type === 'interval')
  assert.ok(timeout && interval, '挂载时必须安排初始对账和周期轮询')
  assert.equal(timeout.ms, 80)
  assert.equal(interval.ms, 2000)
  const respond = (data) => ({ ok: true, json: async () => data })
  const active = { ok: true, active: true, activeCount: 1, selectedRole: 'default', linkedSkinAutoSwitch: true, overrideRoleId: 'cat_ride_jiang', overrideUrl: CAT_URL }
  const idle = { ...active, active: false, activeCount: 0, overrideRoleId: null, overrideUrl: null }
  ctx.fetch = async (url) => { assert.equal(url, '/dsh-whale/pilot-status.json'); return respond(ctx.state.pilotDispatch && ctx.state.pilotDispatch.active ? idle : active) }
  timeout.fn()
  const flush = async () => { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)) }
  await flush()
  assert.equal(ctx.img.src, CAT_URL, '首次自动对账应直接切到猫骑江')
  assert.equal(runtime.labels.at(-1), '猫骑江（临时）')
  interval.fn()
  await flush()
  assert.equal(ctx.img.src, IMG_URL, '周期轮询收到任务结束后应自动恢复默认')
  assert.equal(runtime.labels.at(-1), '默认')
})

test('pilot-status 轮询仅接受最新响应，旧请求或失败响应不能覆盖状态；关闭联动立即撤销', async () => {
  const body = buildAdaptedWhaleWidgetBody()
  const { ctx, runtime } = createRoleRuntime(body)
  const respond = (data, ok = true) => ({ ok, json: async () => data })
  const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r }); return { promise, resolve: (data, ok = true) => resolve(respond(data, ok)) } }
  const activeStatus = { ok: true, active: true, activeCount: 1, selectedRole: 'default', linkedSkinAutoSwitch: true, overrideRoleId: 'cat_ride_jiang', overrideUrl: CAT_URL }
  const idleStatus = { ok: true, active: false, activeCount: 0, selectedRole: 'default', linkedSkinAutoSwitch: true, overrideRoleId: null, overrideUrl: null }
  const queue = []
  ctx.fetch = (url, options) => { assert.equal(url, '/dsh-whale/pilot-status.json'); assert.equal(options.cache, 'no-store'); assert.equal(queue.length > 0, true); return queue.shift().promise }
  const sync = () => vm.runInContext('window.__dshWhaleSyncPilot()', ctx)
  const first = deferred(), second = deferred()
  queue.push(first, second)
  const oldRequest = sync()
  const newRequest = sync()
  first.resolve(activeStatus)
  await oldRequest
  assert.equal(ctx.img.src, IMG_URL, '先发后到的旧响应必须丢弃')
  assert.equal(runtime.labels.at(-1) || '默认', '默认')
  second.resolve(activeStatus)
  const accepted = await newRequest
  assert.equal(accepted.active, true)
  assert.equal(ctx.img.src, CAT_URL)
  assert.equal(runtime.labels.at(-1), '猫骑江（临时）')
  assert.equal(ctx.state.pilotDispatch.active, true)
  assert.equal(ctx.state.linkedSkinAutoSwitch, true)
  const third = deferred()
  queue.push(third)
  const duringDisable = sync()
  vm.runInContext('window.__dshWhaleDisablePilotOverride()', ctx)
  assert.equal(ctx.img.src, IMG_URL, '关闭联动必须同步立即恢复，不能等下一轮轮询')
  assert.equal(runtime.labels.at(-1), '默认')
  assert.equal(ctx.state.linkedSkinAutoSwitch, false)
  third.resolve(activeStatus)
  await duringDisable
  assert.equal(ctx.img.src, IMG_URL, '关闭联动前发出的旧请求回来后仍应被丢弃')
  queue.push({ promise: Promise.resolve(respond({ ...activeStatus, linkedSkinAutoSwitch: false })) })
  await sync()
  assert.equal(ctx.img.src, IMG_URL, '宿主持久开关关闭时即使任务活跃也不切换')
  queue.push({ promise: Promise.resolve(respond(activeStatus)) })
  await sync()
  assert.equal(ctx.img.src, CAT_URL)
  queue.push({ promise: Promise.resolve(respond({ ok: false }, false)) })
  assert.equal(await sync(), null)
  assert.equal(ctx.img.src, CAT_URL, '请求失败时保留最后一次已确认的显示状态')
  queue.push({ promise: Promise.resolve(respond(idleStatus)) })
  const terminal = await sync()
  assert.equal(terminal.active, false)
  assert.equal(ctx.img.src, IMG_URL, '任务结束的 inactive 状态必须恢复默认图片')
  assert.equal(runtime.labels.at(-1), '默认')
})

test('生成签名绑定版本与完整模板，脚本可执行且同签名健康实例复用、失配先清理后重注', () => {
  const sig = computeOverlayBuildSig({ version: '0.5.4.3' })
  assert.match(sig, /^[0-9a-f]{16}$/)
  assert.equal(computeOverlayBuildSig({ version: '0.5.4.3' }), sig)
  assert.notEqual(computeOverlayBuildSig({ version: '0.2.4.3' }), sig, '模板版本变化必须改变签名')
  const scriptA = buildGlobalOverlayClientScript({ version: '0.5.4.3', initialRoleId: 'default', bridgeToken: 'tok-a' })
  const scriptB = buildGlobalOverlayClientScript({ version: '0.5.4.3', initialRoleId: 'whale_classic', bridgeToken: 'tok-b' })
  new vm.Script(scriptA, { filename: 'global-overlay-client.js' })
  new vm.Script(scriptB, { filename: 'global-overlay-client-b.js' })
  assert.match(scriptA, new RegExp('const VERSION = "0\\.5\\.4\\.3";'))
  assert.ok(scriptA.includes('const BUILD_SIG = "' + sig + '";'))
  assert.ok(scriptB.includes('const BUILD_SIG = "' + sig + '";'), '随机令牌与首屏角色不参与签名')
  for (const marker of ['DSHW_CAT_RIDE_URL', 'dshwApplyPilotOverride', 'dshwResolveSpriteUrl', 'dshwSetSprite', 'dshwSpriteMatches', 'dshwSyncRoleButtonLabel', '__dshWhaleSyncPilot', '__dshWhaleDisablePilotOverride', '__dshWhaleReloadRoles', '/dsh-whale/pilot-status.json', '猫骑江（临时）']) {
    assert.ok(scriptA.includes(marker), '全局注入脚本缺少 ' + marker)
  }
  assert.equal(vm.runInNewContext(scriptA, {}).status, 'waiting-body', '无 document 时应正常早退，不能有 VERSION 等未声明引用')
  const healthy = { disposed: 0 }
  healthy.__dshWhaleOverlay = { version: '0.5.4.3', sig, bridgeToken: 'tok-a', healthy: true, dispose() { healthy.disposed += 1 } }
  assert.equal(vm.runInNewContext(scriptA, healthy).status, 'already-active')
  assert.equal(healthy.disposed, 0, '同签名、同令牌且健康时不重建第二个实例')
  for (const stale of [{ sig: '0000000000000000' }, { healthy: false }, { bridgeToken: 'stale' }, { version: '0.2.4.1' }]) {
    let disposed = 0
    const overlay = Object.assign({ version: '0.5.4.3', sig, bridgeToken: 'tok-a', healthy: true, dispose() { disposed += 1 } }, stale)
    const result = vm.runInNewContext(scriptA, { __dshWhaleOverlay: overlay })
    assert.equal(result.status, 'waiting-body')
    assert.equal(disposed, 1, '旧实例应在挂载新实例前被销毁：' + JSON.stringify(stale))
  }
})

test('dist/whale-app.html 内嵌核心与侧栏面板包含完整联动实现，内联脚本无语法错误', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'whale-app.html'), 'utf8')
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map((m) => m[1]).filter((s) => s.trim())
  assert.equal(scripts.length, 2)
  scripts.forEach((source, index) => assert.doesNotThrow(() => new vm.Script(source, { filename: 'whale-app-inline-' + index + '.js' })))
  const core = scripts.find((s) => s.includes('__dshBootWhaleWidget'))
  const ui = scripts.find((s) => s.includes('__pilotApplied'))
  assert.ok(core && ui)
  const adapted = buildAdaptedWhaleWidgetBody()
  assert.ok(Buffer.byteLength(html, 'utf8') <= 900 * 1024, '侧栏产物应保持在 900 KiB 以内')
  assert.ok(!core.includes(adapted), 'dist 只保留轻量按需加载器，不再内嵌完整核心')
  for (const marker of ['window.__dshBootWhaleWidget', '/dsh-whale/widget-core.js', '__dshGlobalOverlayEnabled', '.dshwv-root', '__dshwWidgetCoreLoading', 'dataset.dshwWidgetCore', '__dshWhaleSyncPilot']) {
    assert.ok(core.includes(marker), 'dist 轻量挂件加载器缺少 ' + marker)
  }
  for (const marker of ['__pilotApplied', '__syncPilotNow', '__startPilotWatch', '/dsh-whale/pilot-status.json', 'DSH 派单进行中', '正在临时使用「猫骑江」', '全部结束后恢复「默认」', '当前手动皮肤为', '__hydrateFromToolResult', '__waitForHydration', '__paintAutoResume', '__hydratedFromToolResult']) {
    assert.ok(ui.includes(marker), 'dist 侧栏面板缺少 ' + marker)
  }
  assert.ok(ui.includes('联动仅在「默认」皮肤下生效'))
  assert.ok(ui.includes('window.__dshWhaleDisablePilotOverride'))
  const sidecar = fs.readFileSync(path.join(ROOT, 'sidecars', 'whale', 'main.mjs'), 'utf8')
  assert.ok(sidecar.includes('/dsh-whale/pilot-status.json'))
  assert.ok(sidecar.includes('猫骑江（临时）'))
  // 随栏下发的核心由宿主路由按需返回，与当前适配结果逐字一致且可执行。
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-dist-route-'))
  const host = await createWhaleHost({ dataDir: tempDir, pilotHome: path.join(tempDir, 'pilot'), appDataDir: path.join(tempDir, 'app') })
  try {
    const reply = await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/widget-core.js' })
    assert.equal(reply.status, 200)
    assert.equal(reply.headers['content-type'], 'application/javascript; charset=utf-8')
    assert.equal(reply.bodyText, 'window.__DSHW_MOUNT_ANYWHERE__ = true;\n' + adapted)
    assert.doesNotThrow(() => new vm.Script(reply.bodyText, { filename: 'whale-widget-core.js' }))
  } finally { host.dispose(); fs.rmSync(tempDir, { recursive: true, force: true }) }
})

class MockElement {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.attributes = new Map(); this.listeners = new Map(); this.dataset = {}; this.textContent = ''; this.title = ''; this.disabled = false; this._html = '' }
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

test('dist 侧栏内嵌兜底按 pilot-status 临时显示猫骑江并恢复，状态文案/持久选项/关闭联动即时准确', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'whale-app.html'), 'utf8')
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map((m) => m[1])
  const ui = scripts.find((s) => s.includes('const __sp=document.getElementById("agy-settings-panel")'))
  const start = ui.indexOf('const __sp=document.getElementById("agy-settings-panel")')
  const end = ui.indexOf('Io?.addEventListener("click"', start)
  assert.ok(start >= 0 && end > start)
  const ids = new Map()
  for (const id of ['agy-settings-panel', 'agy-settings-close', 'agy-role-list', 'agy-linked-skin-btn', 'agy-linked-skin-note', 'agy-role-hint']) ids.set(id, new MockElement())
  const storage = new Map([['dshw-role', 'default']])
  const localStorage = { getItem: (k) => storage.has(k) ? storage.get(k) : null, setItem: (k, v) => storage.set(k, String(v)) }
  let pilotResponse = { ok: true, active: false, activeCount: 0, selectedRole: 'default', linkedSkinAutoSwitch: true, overrideRoleId: null, overrideUrl: null }
  const config = { settings: { globalOverlay: false, linkedSkinAutoSwitch: true, tokenUnit: 'zh' }, overlay: { connectedCount: 1 } }
  const rolesPayload = { ok: true, selectedRole: 'default', roles: ROLES }
  const calls = { disable: 0, sync: 0, reload: 0, refresh: 0, fetch: [], intervals: [] }
  const fetchMock = async (url, options = {}) => {
    calls.fetch.push({ url: String(url), options })
    const route = String(url).split('?')[0]
    if (route === '/dsh-whale/pilot-status.json') return { ok: true, json: async () => JSON.parse(JSON.stringify(pilotResponse)) }
    if (route === '/dsh-whale/roles.json') return { ok: true, json: async () => JSON.parse(JSON.stringify(rolesPayload)) }
    if (route === '/dsh-whale/agy-config.json') {
      if (options.method === 'PUT') Object.assign(config.settings, JSON.parse(options.body))
      return { ok: true, json: async () => JSON.parse(JSON.stringify(config)) }
    }
    if (route === '/dsh-whale/role-select.json') {
      const body = JSON.parse(options.body); rolesPayload.selectedRole = body.id; pilotResponse.selectedRole = body.id; pilotResponse.active = false; pilotResponse.overrideRoleId = null; return { ok: true, json: async () => ({ ok: true }) }
    }
    throw new Error('unexpected route ' + route)
  }
  const ctx = { document: { getElementById: (id) => ids.get(id) || null, createElement: (tag) => new MockElement(tag), querySelector: () => null }, localStorage, fetch: fetchMock, console, HTMLElement: MockElement, wC: new MockElement('button'), Io: new MockElement('button'), Rt: 'zh', _m: () => {}, setInterval, clearInterval, setTimeout, clearTimeout, URL }
  ctx.window = ctx
  ctx.window.fetch = fetchMock
  ctx.window.localStorage = localStorage
  ctx.window.setInterval = (fn, ms) => { calls.intervals.push({ fn, ms }); return calls.intervals.length }
  ctx.window.__DSHW_INITIAL_ROLE_ID__ = 'default'
  ctx.window.__dshWhaleDisablePilotOverride = () => { calls.disable += 1; pilotResponse = { ...pilotResponse, overrideRoleId: null, linkedSkinAutoSwitch: false } }
  ctx.window.__dshWhaleSyncPilot = async () => { calls.sync += 1; return pilotResponse }
  ctx.window.__dshWhaleReloadRoles = async () => { calls.reload += 1; return rolesPayload }
  ctx.window.__dshWhaleRefresh = () => { calls.refresh += 1 }
  ctx.window.__dshBootWhaleWidget = () => { ctx.booted = true }
  vm.createContext(ctx)
  vm.runInContext(ui.slice(start, end), ctx, { filename: 'whale-app-panel-linked-skin.js' })
  const run = (code) => vm.runInContext(code, ctx)
  const roleList = ids.get('agy-role-list'), linkBtn = ids.get('agy-linked-skin-btn'), linkNote = ids.get('agy-linked-skin-note'), hint = ids.get('agy-role-hint')
  const button = (id) => roleList.children[ROLES.findIndex((r) => r.id === id)]
  await run('nw()')
  assert.equal(run('vm'), false, '测试采用隐藏全局悬浮的内嵌模式')
  assert.equal(ctx.booted, true, '没有本地挂件节点时应按需启动唯一内嵌挂件')
  await run('__syncRolesOnly()')
  assert.equal(roleList.children.length, 3)
  assert.equal(button('default').getAttribute('aria-pressed'), 'true')
  assert.equal(button('cat_ride_jiang').textContent, '猫骑江')
  assert.equal(linkBtn.textContent, '已开启')
  assert.ok(linkNote.textContent.includes('任务结束后自动恢复'))
  run('__startPilotWatch(); __startPilotWatch()')
  assert.equal(calls.intervals.length, 1, '重复启动不应叠加轮询定时器')
  // 派单活跃：临时按钮与侧栏文字同步，持久选择仍为默认。
  pilotResponse = { ok: true, active: true, activeCount: 2, selectedRole: 'default', linkedSkinAutoSwitch: true, overrideRoleId: 'cat_ride_jiang', overrideUrl: CAT_URL }
  await run('__syncPilotNow(true)')
  assert.equal(button('default').getAttribute('aria-pressed'), 'false')
  assert.equal(button('default').dataset.persisted, 'true')
  assert.equal(button('cat_ride_jiang').getAttribute('aria-pressed'), 'true')
  assert.equal(button('cat_ride_jiang').textContent, '猫骑江（临时）')
  assert.equal(button('cat_ride_jiang').dataset.persisted, 'false')
  assert.equal(linkNote.textContent, 'DSH 派单进行中（2 个活跃任务），正在临时使用「猫骑江」；全部结束后恢复「默认」')
  assert.ok(hint.textContent.includes('当前临时使用「猫骑江」'))
  assert.equal(storage.get('dshw-role'), 'default')
  assert.equal(rolesPayload.selectedRole, 'default')
  assert.equal(calls.intervals.length, 1)
  assert.equal(calls.intervals[0].ms, 2000)
  // 任务结束：默认恢复，按钮去掉临时标记。
  pilotResponse = { ok: true, active: false, activeCount: 0, selectedRole: 'default', linkedSkinAutoSwitch: true, overrideRoleId: null, overrideUrl: null }
  await run('__syncPilotNow(true)')
  assert.equal(button('default').getAttribute('aria-pressed'), 'true')
  assert.equal(button('cat_ride_jiang').textContent, '猫骑江')
  assert.equal(button('cat_ride_jiang').getAttribute('aria-pressed'), 'false')
  assert.equal(linkBtn.textContent, '已开启')
  assert.ok(linkNote.textContent.includes('任务结束后自动恢复'))
  assert.ok(!hint.textContent.includes('当前临时使用'))
  // 关闭联动：持久设置立即关闭且文案不再宣称生效。
  pilotResponse = { ok: true, active: true, activeCount: 1, selectedRole: 'default', linkedSkinAutoSwitch: true, overrideRoleId: 'cat_ride_jiang', overrideUrl: CAT_URL }
  await run('__syncPilotNow(true)')
  assert.equal(button('cat_ride_jiang').getAttribute('aria-pressed'), 'true')
  pilotResponse = { ...pilotResponse, linkedSkinAutoSwitch: false }
  await ids.get('agy-linked-skin-btn').listeners.get('click')[0]()
  assert.equal(config.settings.linkedSkinAutoSwitch, false)
  assert.equal(linkBtn.textContent, '已关闭')
  assert.equal(linkNote.textContent, '已关闭联动切换，始终保持手动选定皮肤')
  assert.equal(button('default').getAttribute('aria-pressed'), 'true')
  assert.equal(button('cat_ride_jiang').textContent, '猫骑江')
  assert.ok(calls.disable >= 1)
  assert.ok(calls.sync >= 1)
  assert.ok(calls.fetch.some((c) => c.options.method === 'PUT' && c.options.body === JSON.stringify({ linkedSkinAutoSwitch: false })))
  // 重新开启；非默认持久皮肤时只作用于默认皮肤，不显示猫骑江临时态。
  pilotResponse = { ok: true, active: false, activeCount: 0, selectedRole: 'default', linkedSkinAutoSwitch: true, overrideRoleId: null, overrideUrl: null }
  await ids.get('agy-linked-skin-btn').listeners.get('click')[0]()
  assert.equal(config.settings.linkedSkinAutoSwitch, true)
  assert.equal(linkBtn.textContent, '已开启')
  rolesPayload.selectedRole = 'whale_classic'
  pilotResponse = { ok: true, active: true, activeCount: 1, selectedRole: 'whale_classic', linkedSkinAutoSwitch: true, overrideRoleId: null, overrideUrl: null }
  await run('__syncRolesOnly()')
  await run('__syncPilotNow(true)')
  assert.equal(button('whale_classic').getAttribute('aria-pressed'), 'true')
  assert.equal(button('whale_classic').dataset.persisted, 'true')
  assert.equal(button('cat_ride_jiang').textContent, '猫骑江')
  assert.equal(button('cat_ride_jiang').getAttribute('aria-pressed'), 'false')
  assert.equal(linkNote.textContent, '当前手动皮肤为「小鲸鱼」；联动仅在「默认」皮肤下生效')
})
