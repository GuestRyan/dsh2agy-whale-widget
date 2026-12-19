import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

import { createWhaleHost } from '../lib/whale-host.mjs'
import { buildAdaptedWhaleWidgetBody } from '../lib/whale-client-adapter.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SKIN_DIR = path.join(ROOT, 'assets', 'skins')
const readSkinB64 = (name) => fs.readFileSync(path.join(SKIN_DIR, name)).toString('base64')
const IMG_URL = '/dsh-whale/image.png?v=2'
const CAT_URL = '/dsh-whale/role-image.png?id=cat_ride_jiang'

function fixtureEl(text = '', extra = {}) {
  return { hidden: false, textContent: String(text), getClientRects: () => [{}], ...extra }
}

function createExpressionRuntime() {
  const body = buildAdaptedWhaleWidgetBody()
  const start = body.indexOf('// ===== DSHW_EXPRESSION_ENGINE BEGIN =====')
  const end = body.indexOf('\nfunction dshwSyncRoleButtonLabel(', start)
  assert.ok(start > 0 && end > start, '应从适配结果定位五帧引擎')
  const code = body.slice(start, end)
  const state = { now: 1000000, timers: [], imgWrites: [], hitChecks: [], waits: [], eats: [], buttons: [] }
  const img = { _value: IMG_URL, get src() { return this._value }, set src(v) { this._value = String(v); state.imgWrites.push(String(v)) } }
  const sandbox = {
    IMG_URL, initRoleUrl: IMG_URL, img,
    currentRole: { id: 'default', name: '默认', url: IMG_URL },
    dshwPilotCatActive: false,
    dshwLogicalSpriteUrl: IMG_URL,
    DSHW_CAT_RIDE_URL: CAT_URL,
    setupHitTest(url) { state.hitChecks.push(url) },
    setRoleBtnText() {},
    URL,
    Date: { now: () => state.now },
    setTimeout(fn, ms) { const t = { type: 'timeout', fn, ms, cleared: false }; state.timers.push(t); return t },
    clearTimeout(t) { if (t && typeof t === 'object') t.cleared = true },
    setInterval(fn, ms) { const t = { type: 'interval', fn, ms, cleared: false }; state.timers.push(t); return t },
    clearInterval(t) { if (t && typeof t === 'object') t.cleared = true },
    document: {
      createElement(tag) {
        if (tag !== 'a') return {}
        return { pathname: '', search: '', set href(value) { const u = new URL(String(value), 'http://127.0.0.1:1867'); this.pathname = u.pathname; this.search = u.search } }
      },
      querySelectorAll(sel) {
        const s = String(sel)
        if (s === 'button') return state.buttons
        if (/permission|approve|ask-question|inline-permission-card|inline-card|subagent-approve/i.test(s)) return state.waits
        if (/cancel|stop/i.test(s)) return state.eats
        return []
      },
    },
  }
  sandbox.window = sandbox
  vm.createContext(sandbox)
  vm.runInContext(code + '\ndshwExpressionInit()', sandbox, { filename: 'whale-expressions.js' })
  const run = (expr) => vm.runInContext(expr, sandbox)
  const sync = () => run('window.__dshWhaleExpressionSync()')
  const tap = () => run('window.__dshWhaleExpressionTap()')
  const snapshot = () => run('window.__dshWhaleExpressionState')
  const lastImg = () => state.imgWrites.at(-1)
  const fireLastTimeout = () => {
    const t = [...state.timers].reverse().find((x) => x.type === 'timeout' && !x.cleared)
    assert.ok(t, '应有待触发的短时覆盖定时器')
    t.cleared = true
    t.fn()
  }
  const dispose = () => { for (const fn of [...(sandbox.__dshwDisposeHooks || [])]) fn() }
  return { body, sandbox, state, run, sync, tap, snapshot, lastImg, fireLastTimeout, dispose }
}

test('宿主 /dsh-whale/image.png?frame= 白名单路由：内置帧图直出、用户数据优先、非法帧与缺帧回退主图', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-frame-route-'))
  const rolesDir = path.join(dir, 'roles')
  fs.mkdirSync(rolesDir, { recursive: true })
  const host = await createWhaleHost({ dataDir: dir, pilotHome: path.join(dir, 'pilot'), appDataDir: path.join(dir, 'app') })
  try {
    const get = async (url) => host.invokeWhaleRoute({ method: 'GET', url })
    for (const name of ['default.png', 'default_eat.png', 'default_wait.png', 'default_xd.png', 'default_grin.png']) {
      assert.ok(fs.existsSync(path.join(SKIN_DIR, name)), '应内置帧图 ' + name)
    }
    const base = await get('/dsh-whale/image.png')
    const idle = await get('/dsh-whale/image.png?frame=idle')
    assert.equal(base.status, 200); assert.equal(base.isBinary, true)
    assert.equal(base.headers['cache-control'], 'no-store')
    assert.equal(base.bodyBase64, readSkinB64('default.png'), '无参数返回内置 default.png')
    assert.equal(idle.bodyBase64, base.bodyBase64, 'idle 与无参数应一致')
    assert.equal(idle.headers['cache-control'], 'no-store')
    for (const [q, frame] of [['eat', 'eat'], ['wait', 'wait'], ['xd', 'xd'], ['grin', 'grin'], ['EAT', 'eat'], ['%20eat%20', 'eat'], ['%20grin%20', 'grin']]) {
      const r = await get('/dsh-whale/image.png?frame=' + q)
      assert.equal(r.status, 200, q)
      assert.equal(r.headers['cache-control'], 'no-store', q)
      assert.equal(r.bodyBase64, readSkinB64('default_' + frame + '.png'), '白名单帧直出内置帧图: ' + q)
      assert.notEqual(r.bodyBase64, base.bodyBase64, '帧图与主图不同: ' + q)
    }
    for (const q of ['bogus', '__proto__', 'default.png', 'eat.png', 'constructor', 'eat%27%20OR%201', 'grin%2F..']) {
      const r = await get('/dsh-whale/image.png?frame=' + q)
      assert.equal(r.status, 200, q)
      assert.equal(r.bodyBase64, base.bodyBase64, '非法帧名应回退 default 主图: ' + q)
    }
    const custom = Buffer.from('fake-frame-png-eat')
    fs.writeFileSync(path.join(rolesDir, 'default_eat.png'), custom)
    const eat = await get('/dsh-whale/image.png?frame=eat')
    assert.equal(Buffer.from(eat.bodyBase64, 'base64').toString(), custom.toString(), '用户数据目录帧图优先于内置')
    const wait = await get('/dsh-whale/image.png?frame=wait')
    assert.equal(wait.bodyBase64, readSkinB64('default_wait.png'), '其余帧仍直出各自内置帧图')
    fs.rmSync(path.join(rolesDir, 'default_eat.png'))
    const fallback = await get('/dsh-whale/image.png?frame=eat')
    assert.equal(fallback.bodyBase64, readSkinB64('default_eat.png'), '删除用户帧图后回退内置帧图')
    // 无差分帧图的角色：缺帧回退到各自主图，不串到 default 帧图
    for (const id of ['whale_classic', 'cat_ride_jiang']) {
      for (const q of ['eat', 'grin', 'idle']) {
        const r = await get('/dsh-whale/role-image.png?id=' + id + '&frame=' + q)
        assert.equal(r.status, 200, id + ' ' + q)
        assert.equal(r.bodyBase64, readSkinB64(id + '.png'), id + ' 缺帧回退自身主图: ' + q)
      }
    }
  } finally { host.dispose(); fs.rmSync(dir, { recursive: true, force: true }) }
})

test('宿主 /dsh-whale/role-image.png?id=yo&frame= 多角色五帧：内置帧图、用户数据优先、非法帧与缺帧回退 yo 主图', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-yo-route-'))
  const rolesDir = path.join(dir, 'roles')
  fs.mkdirSync(rolesDir, { recursive: true })
  const host = await createWhaleHost({ dataDir: dir, pilotHome: path.join(dir, 'pilot'), appDataDir: path.join(dir, 'app') })
  try {
    const get = async (url) => host.invokeWhaleRoute({ method: 'GET', url })
    for (const f of ['yo.png', 'yo_eat.png', 'yo_wait.png', 'yo_xd.png', 'yo_grin.png']) assert.ok(fs.existsSync(path.join(SKIN_DIR, f)), '应内置 ' + f)
    const getYo = (q) => get('/dsh-whale/role-image.png?id=yo' + q)
    const builtinMain = await getYo('')
    assert.equal(builtinMain.status, 200)
    assert.equal(builtinMain.headers['cache-control'], 'no-store')
    assert.equal(builtinMain.bodyBase64, readSkinB64('yo.png'), '未自定义时 yo 主图取内置')
    const yoMain = Buffer.from('fake-yo-main-png')
    fs.writeFileSync(path.join(rolesDir, 'yo.png'), yoMain)
    const main = await getYo('')
    assert.equal(Buffer.from(main.bodyBase64, 'base64').toString(), yoMain.toString(), 'yo 主图用户数据优先')
    assert.equal((await getYo('&frame=idle')).bodyBase64, main.bodyBase64, 'idle 取 yo 自己的主图')
    // eat/wait/xd/grin 直出内置 yo 帧图（白名单大小写、空白归一化）
    for (const [q, frame] of [['eat', 'eat'], ['wait', 'wait'], ['xd', 'xd'], ['grin', 'grin'], ['EAT', 'eat'], ['%20grin%20', 'grin']]) {
      const r = await getYo('&frame=' + q)
      assert.equal(r.status, 200, q)
      assert.equal(r.headers['cache-control'], 'no-store', q)
      assert.equal(r.bodyBase64, readSkinB64('yo_' + frame + '.png'), 'yo 内置帧图: ' + q)
      assert.notEqual(r.bodyBase64, main.bodyBase64, 'yo 帧图与主图不同: ' + q)
    }
    // 非法帧名回退 yo 自己的主图，不串到 default
    for (const q of ['bogus', '__proto__', 'yo.png', 'constructor', 'eat%27%20OR%201', 'grin%2F..']) {
      const r = await getYo('&frame=' + q)
      assert.equal(r.status, 200, q)
      assert.equal(r.bodyBase64, main.bodyBase64, 'yo 非法帧回退 yo 主图: ' + q)
    }
    // 用户数据目录 yo 帧图优先覆盖内置，且不影响其它帧
    const custom = Buffer.from('fake-yo-grin-png')
    fs.writeFileSync(path.join(rolesDir, 'yo_grin.png'), custom)
    const grin = await getYo('&frame=grin')
    assert.equal(Buffer.from(grin.bodyBase64, 'base64').toString(), custom.toString(), '用户数据目录 yo 帧图优先于内置')
    const xd = await getYo('&frame=xd')
    assert.equal(xd.bodyBase64, readSkinB64('yo_xd.png'), '覆盖 yo_grin 不影响 yo_xd')
    fs.rmSync(path.join(rolesDir, 'yo_grin.png'))
    const fallback = await getYo('&frame=grin')
    assert.equal(fallback.bodyBase64, readSkinB64('yo_grin.png'), '删除用户 yo 帧图后回退内置 yo_grin')
    // default 角色与 yo 互不串图；role-image id=default 同样支持五帧
    const defaultGrin = await get('/dsh-whale/image.png?frame=grin')
    assert.equal(defaultGrin.bodyBase64, readSkinB64('default_grin.png'), 'default grin 不受 yo 覆盖影响')
    const defaultViaRole = await get('/dsh-whale/role-image.png?id=default&frame=eat')
    assert.equal(defaultViaRole.bodyBase64, readSkinB64('default_eat.png'), 'role-image id=default 走 default 帧图')
    // 非法角色 id 仍 404，不落到 default
    const bad = await get('/dsh-whale/role-image.png?id=bad%2Fid&frame=eat')
    assert.equal(bad.status, 404)
  } finally { host.dispose(); fs.rmSync(dir, { recursive: true, force: true }) }
})

test('适配结果包含点击触发、挂载初始化且不破坏 data/blob 幂等对账', () => {
  const { body } = createExpressionRuntime()
  assert.match(body, /try \{ if \(typeof dshwExpressionTap === 'function'\) dshwExpressionTap\(\) \} catch \(err\) \{\}/)
  assert.match(body, /try \{ dshwExpressionInit\(\) \} catch \(err\) \{\}/)
  assert.match(body, /function dshwExpressionTap\(\)/)
});

test('优先级 wait > eat > idle，wait→idle 不误触 grin，eat→idle 触发 grin 并在 3.5 秒恢复', () => {
  const r = createExpressionRuntime()
  assert.deepEqual({ frame: r.snapshot().frame, active: r.snapshot().active }, { frame: 'idle', active: true })
  r.state.waits = [fixtureEl('Proceed')]
  r.state.eats = [fixtureEl('', { 'data-testid': 'stop' })]
  r.sync()
  assert.equal(r.snapshot().frame, 'wait', 'wait 应压过 eat')
  assert.equal(r.lastImg(), IMG_URL + '&frame=wait')
  r.state.waits = []
  r.sync()
  assert.equal(r.snapshot().frame, 'eat', 'wait 消失后回到 eat')
  assert.equal(r.lastImg(), IMG_URL + '&frame=eat')
  r.state.eats = []
  r.sync()
  assert.equal(r.state.timers.filter((t) => t.type === 'timeout' && !t.cleared).at(-1).ms, 3500, 'eat→idle grin 保持 3.5 秒')
  assert.equal(r.snapshot().frame, 'grin', 'eat→idle 触发完成彩蛋')
  assert.equal(r.lastImg(), IMG_URL + '&frame=grin')
  r.fireLastTimeout()
  assert.equal(r.snapshot().frame, 'idle', '3.5 秒后恢复 idle')
  assert.equal(r.lastImg(), IMG_URL)
  // wait→idle 不应触发 grin
  r.state.waits = [fixtureEl('Allow')]
  r.sync()
  assert.equal(r.snapshot().frame, 'wait')
  r.state.waits = []
  r.sync()
  assert.equal(r.snapshot().frame, 'idle', 'wait→idle 不误触 grin')
  assert.equal(r.lastImg(), IMG_URL)
})

test('单戳/双击 xd 1.2 秒恢复，1.5 秒窗口内三连戳 grin 2.5 秒恢复', () => {
  const r = createExpressionRuntime()
  r.tap()
  assert.equal(r.snapshot().frame, 'xd')
  assert.equal(r.lastImg(), IMG_URL + '&frame=xd')
  assert.equal(r.snapshot().tapCount, 1)
  assert.equal(r.state.timers.filter((t) => t.type === 'timeout' && !t.cleared).at(-1).ms, 1200, 'xd 保持 1.2 秒')
  r.fireLastTimeout()
  assert.equal(r.snapshot().frame, 'idle')
  // 1.5 秒窗口外重新计数，双击两次仍是 xd
  r.state.now += 2000; r.tap()
  r.state.now += 200; r.tap()
  assert.equal(r.snapshot().frame, 'xd')
  assert.equal(r.snapshot().tapCount, 2)
  r.fireLastTimeout()
  // 1.5 秒外重新计数，三连戳切 grin
  r.state.now += 2000; r.tap()
  assert.equal(r.snapshot().tapCount, 1)
  r.state.now += 100; r.tap()
  r.state.now += 100; r.tap()
  assert.equal(r.snapshot().frame, 'grin', '第三次戳切 grin')
  assert.equal(r.lastImg(), IMG_URL + '&frame=grin')
  assert.equal(r.state.timers.filter((t) => t.type === 'timeout' && !t.cleared).at(-1).ms, 2500, '三连戳 grin 保持 2.5 秒')
  assert.equal(r.snapshot().tapCount, 0, '三连戳后计数重置')
  r.fireLastTimeout()
  assert.equal(r.snapshot().frame, 'idle', 'grin 2.5 秒后恢复')
})

test('xd/grin 短暂覆盖压过 wait/eat；非默认皮肤与猫骑江不受影响；dispose 清理', () => {
  const r = createExpressionRuntime()
  r.state.waits = [fixtureEl('Proceed')]
  r.sync()
  assert.equal(r.snapshot().frame, 'wait')
  r.tap()
  assert.equal(r.snapshot().frame, 'xd', '点击覆盖压过 wait')
  assert.equal(r.lastImg(), IMG_URL + '&frame=xd')
  r.fireLastTimeout()
  assert.equal(r.snapshot().frame, 'wait')
  // 猫骑江：状态机停摆，图片地址不带 frame
  r.run('dshwPilotCatActive = true')
  r.sync()
  assert.equal(r.snapshot().active, false)
  assert.equal(r.snapshot().frame, 'idle')
  assert.equal(r.run("dshwResolveSpriteUrl('default', IMG_URL)"), CAT_URL)
  // 非默认皮肤：不参与帧联动
  r.run('dshwPilotCatActive = false')
  r.sandbox.currentRole = { id: 'whale_classic', name: '小鲸鱼', url: '/dsh-whale/role-image.png?id=whale_classic' }
  r.sync()
  assert.equal(r.snapshot().active, false)
  assert.equal(r.snapshot().frame, 'idle')
  assert.equal(r.run("dshwResolveSpriteUrl('whale_classic', '/dsh-whale/role-image.png?id=whale_classic')"), '/dsh-whale/role-image.png?id=whale_classic')
  // dispose 清理定时器与测试钩子
  const before = r.state.timers.filter((t) => t.type === 'interval').length
  r.dispose()
  assert.ok(before >= 1)
  assert.ok(r.state.timers.filter((t) => t.type === 'interval').every((t) => t.cleared), '所有 interval 必须被清理')
  assert.equal(r.sandbox.__dshWhaleExpressionState, undefined)
  assert.equal(r.sandbox.__dshWhaleExpressionSync, undefined)
})

test('yo 角色启用五帧联动并拼接到 role-image.png?id=yo，cat_ride_jiang 仅对 default 生效', () => {
  const r = createExpressionRuntime()
  const yoUrl = '/dsh-whale/role-image.png?id=yo'
  r.sandbox.currentRole = { id: 'yo', name: 'yo', url: yoUrl }
  r.sandbox.dshwLogicalSpriteUrl = yoUrl
  r.sync()
  assert.equal(r.snapshot().active, true, 'yo 应参与五帧')
  assert.equal(r.snapshot().frame, 'idle')
  r.state.eats = [fixtureEl('', { 'data-testid': 'stop' })]
  r.sync()
  assert.equal(r.snapshot().frame, 'eat')
  assert.equal(r.lastImg(), yoUrl + '&frame=eat', 'yo 帧应拼在自身 role-image URL 上')
  // cat 临时覆盖仅作用 default，不应影响 yo
  r.run('dshwPilotCatActive = true')
  r.sync()
  assert.equal(r.snapshot().active, true, 'yo 不受猫骑江覆盖影响')
  assert.equal(r.lastImg(), yoUrl + '&frame=eat')
  assert.equal(r.run("dshwResolveSpriteUrl('yo', '" + yoUrl + "')"), yoUrl + '&frame=eat')
  assert.equal(r.run("dshwResolveSpriteUrl('default', IMG_URL)"), CAT_URL)
  // whale_classic 仍不参与
  r.run('dshwPilotCatActive = false')
  r.sandbox.currentRole = { id: 'whale_classic', name: '小鲸鱼', url: '/dsh-whale/role-image.png?id=whale_classic' }
  r.sync()
  assert.equal(r.snapshot().active, false)
  assert.equal(r.run("dshwResolveSpriteUrl('whale_classic', '/dsh-whale/role-image.png?id=whale_classic')"), '/dsh-whale/role-image.png?id=whale_classic')
})

test('Review 修复回归：class 前缀选择器、中文按钮、排除挂件自身、同角色切帧不重建命中图、loadRoles 用 dshwSpriteMatches', () => {
  const r = createExpressionRuntime()
  assert.match(r.body, /'\.inline-permission-card',\s*'\.inline-card',\s*'\.ask-question',\s*'\.subagent-approve'/)
  assert.match(r.body, /!dshwSpriteMatches\(targetUrl\)/)
  assert.match(r.body, /!dshwSpriteMatches\(defTarget\)/)
  assert.match(r.body, /MutationObserver/)

  // 中文按钮触发 wait；挂件自身按钮忽略
  r.state.buttons = [fixtureEl('确认', { closest: (sel) => (sel === '.dshwv-root' ? {} : null) })]
  r.sync()
  assert.equal(r.snapshot().frame, 'idle', '挂件自身 .dshwv-root 按钮不应触发 wait')

  r.state.buttons = [fixtureEl('允许')]
  r.sync()
  assert.equal(r.snapshot().frame, 'wait', '中文按钮「允许」应触发 wait')

  // 同角色切帧不重复调用 setupHitTest；切换到猫骑江会重建
  r.state.buttons = []
  r.state.hitChecks.length = 0
  r.tap()
  assert.equal(r.snapshot().frame, 'xd')
  const hitCountAfterFirst = r.state.hitChecks.length
  r.state.eats = [fixtureEl('', { 'data-testid': 'stop' })]
  r.fireLastTimeout()
  r.sync()
  assert.equal(r.snapshot().frame, 'eat')
  assert.equal(r.state.hitChecks.length, hitCountAfterFirst, '同角色切帧不应重建命中图')

  r.run('dshwPilotCatActive = true; dshwSetSprite(dshwResolveSpriteUrl("default", IMG_URL), false)')
  assert.equal(r.state.hitChecks.length, hitCountAfterFirst + 1, '切到猫骑江应重建命中图')
  assert.equal(r.state.hitChecks.at(-1), CAT_URL)

  // Turbo 权限模式按钮不应触发 wait
  assert.doesNotMatch(r.body, /'\[data-testid\*="permission"\]'/)
  assert.match(r.body, /'\[data-testid\*="permission-card"\]'/)
})