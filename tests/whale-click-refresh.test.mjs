import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_CLICK_REFRESH_COOLDOWN_SEC,
  normalizeClickRefreshCooldownSec,
  readOverlaySettings,
  writeOverlaySettings,
  fetchAntigravityQuota,
} from '../lib/antigravity-quota.mjs'
import {
  buildAdaptedWhaleWidgetBody,
  buildGlobalOverlayClientScript,
} from '../lib/whale-client-adapter.mjs'
import { createWhaleHost } from '../lib/whale-host.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HTML_PATH = path.join(ROOT, 'dist', 'whale-app.html')

function makeQuotaResponse(fraction = 0.72) {
  return {
    response: {
      groups: [
        {
          displayName: 'Gemini Models',
          buckets: [
            {
              bucketId: 'gemini-5h',
              window: '5h',
              remainingFraction: fraction,
              resetTime: new Date(Date.now() + 3600_000).toISOString(),
            },
            {
              bucketId: 'gemini-weekly',
              window: 'weekly',
              remainingFraction: 0.55,
              resetTime: new Date(Date.now() + 86400_000).toISOString(),
            },
          ],
        },
      ],
    },
  }
}

test('点击刷新冷却配置：默认值 15s、边界裁剪与持久化读写', () => {
  assert.equal(DEFAULT_CLICK_REFRESH_COOLDOWN_SEC, 15)
  assert.equal(normalizeClickRefreshCooldownSec(undefined), 15)
  assert.equal(normalizeClickRefreshCooldownSec(null), 15)
  assert.equal(normalizeClickRefreshCooldownSec(''), 15)
  assert.equal(normalizeClickRefreshCooldownSec(true), 15)
  assert.equal(normalizeClickRefreshCooldownSec('abc'), 15)
  assert.equal(normalizeClickRefreshCooldownSec(0), 0)
  assert.equal(normalizeClickRefreshCooldownSec(-10), 0)
  assert.equal(normalizeClickRefreshCooldownSec(15.4), 15)
  assert.equal(normalizeClickRefreshCooldownSec(999), 300)
  assert.equal(normalizeClickRefreshCooldownSec('42'), 42)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-cd-settings-'))
  try {
    assert.equal(readOverlaySettings({ dataDir: dir }).clickRefreshCooldownSec, 15)
    assert.equal(writeOverlaySettings({ clickRefreshCooldownSec: 0 }, { dataDir: dir }).clickRefreshCooldownSec, 0)
    assert.equal(readOverlaySettings({ dataDir: dir }).clickRefreshCooldownSec, 0)
    assert.equal(writeOverlaySettings({ clickRefreshCooldownSec: 500 }, { dataDir: dir }).clickRefreshCooldownSec, 300)
    assert.equal(readOverlaySettings({ dataDir: dir }).clickRefreshCooldownSec, 300)
    assert.equal(writeOverlaySettings({ modelHairpin: false }, { dataDir: dir }).clickRefreshCooldownSec, 300)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('fetchAntigravityQuota 区分 forceRefresh 请求体', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-ls-force-'))
  const oldAddr = process.env.ANTIGRAVITY_LS_ADDRESS
  const oldCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN
  process.env.ANTIGRAVITY_LS_ADDRESS = '127.0.0.1:59999'
  process.env.ANTIGRAVITY_CSRF_TOKEN = 'test-csrf-placeholder'
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body || '{}')) })
    if (String(url).includes('RetrieveUserQuotaSummary')) {
      return { ok: true, async json() { return makeQuotaResponse(0.88) } }
    }
    return { ok: true, async json() { return { userStatus: { planStatus: { planInfo: { planName: 'Pro' } } } } } }
  }
  try {
    const q1 = await fetchAntigravityQuota({ force: true, forceRefresh: false, dataDir: dir, fetchImpl: fakeFetch })
    assert.equal(q1.ok, true)
    const summary1 = calls.find((c) => c.url.includes('RetrieveUserQuotaSummary'))
    assert.deepEqual(summary1?.body, {})

    calls.length = 0
    const q2 = await fetchAntigravityQuota({ force: true, forceRefresh: true, dataDir: dir, fetchImpl: fakeFetch })
    assert.equal(q2.ok, true)
    const summary2 = calls.find((c) => c.url.includes('RetrieveUserQuotaSummary'))
    assert.deepEqual(summary2?.body, { forceRefresh: true })
  } finally {
    if (oldAddr === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS
    else process.env.ANTIGRAVITY_LS_ADDRESS = oldAddr
    if (oldCsrf === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN
    else process.env.ANTIGRAVITY_CSRF_TOKEN = oldCsrf
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Host /dsh-whale/balance.json 支持点击强刷、冷却降级、rendererSynced 去重与 agy-config 实时调整', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-host-click-'))
  const oldAddr = process.env.ANTIGRAVITY_LS_ADDRESS
  const oldCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN
  process.env.ANTIGRAVITY_LS_ADDRESS = '127.0.0.1:59998'
  process.env.ANTIGRAVITY_CSRF_TOKEN = 'test-csrf-placeholder'
  const lsCalls = []
  const quotaFetchImpl = async (url, init) => {
    const u = String(url)
    if (u.includes('RetrieveUserQuotaSummary')) {
      lsCalls.push(JSON.parse(String(init?.body || '{}')))
      return { ok: true, async json() { return makeQuotaResponse(0.64) } }
    }
    return { ok: true, async json() { return { userStatus: { planStatus: { planInfo: { planName: 'Pro' } } } } } }
  }
  const host = await createWhaleHost({ dataDir: dir, appDataDir: path.join(dir, 'app'), pilotHome: path.join(dir, 'pilot'), quotaFetchImpl })
  try {
    // 1. 首次点击触发官方 LS forceRefresh: true
    const r1 = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/balance.json?refresh=1&trigger=click&forceRefresh=1' })).bodyText)
    assert.equal(r1.ok, true)
    assert.equal(r1.clickRefreshCooldownSec, 15)
    assert.equal(r1.clickRefresh.triggered, true)
    assert.equal(r1.clickRefresh.cooledDown, false)
    assert.equal(r1.clickRefresh.via, 'ls')
    assert.equal(lsCalls.length, 1)
    assert.deepEqual(lsCalls[0], { forceRefresh: true })

    // 2. 冷却内再次点击降级为缓存，不再调用 LS
    const r2 = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/balance.json?refresh=1&trigger=click&forceRefresh=1' })).bodyText)
    assert.equal(r2.clickRefresh.triggered, false)
    assert.equal(r2.clickRefresh.cooledDown, true)
    assert.equal(r2.clickRefresh.via, 'cache')
    assert.ok(r2.clickRefresh.remainingMs > 0)
    assert.equal(lsCalls.length, 1)

    // 3. 通过 agy-config 将冷却改为 0 秒后，点击立即再次强刷
    const cfgRes = JSON.parse((await host.invokeWhaleRoute({
      method: 'PUT',
      url: '/dsh-whale/agy-config.json',
      body: JSON.stringify({ clickRefreshCooldownSec: 0 }),
    })).bodyText)
    assert.equal(cfgRes.settings.clickRefreshCooldownSec, 0)

    const r3 = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/balance.json?refresh=1&trigger=click&forceRefresh=1' })).bodyText)
    assert.equal(r3.clickRefreshCooldownSec, 0)
    assert.equal(r3.clickRefresh.triggered, true)
    assert.equal(lsCalls.length, 2)
    assert.deepEqual(lsCalls[1], { forceRefresh: true })

    // 4. rendererSynced=1 时直接读取快照，不重复打 LS
    await host.invokeWhaleRoute({
      method: 'PUT',
      url: '/dsh-whale/agy-config.json',
      body: JSON.stringify({ clickRefreshCooldownSec: 15 }),
    })
    const r4 = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/balance.json?refresh=1&trigger=click&forceRefresh=1&rendererSynced=1' })).bodyText)
    assert.equal(r4.clickRefresh.triggered, true)
    assert.equal(r4.clickRefresh.via, 'renderer')
    assert.equal(lsCalls.length, 2)

    // rendererSynced=1 同样刷新冷却计时
    const r5 = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/balance.json?refresh=1&trigger=click&forceRefresh=1' })).bodyText)
    assert.equal(r5.clickRefresh.cooledDown, true)
    assert.equal(lsCalls.length, 2)
  } finally {
    host.dispose()
    if (oldAddr === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS
    else process.env.ANTIGRAVITY_LS_ADDRESS = oldAddr
    if (oldCsrf === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN
    else process.env.ANTIGRAVITY_CSRF_TOKEN = oldCsrf
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('适配脚本与 dist/whale-app.html：语法有效、走 cloudCodeService、双点击入口受冷却控制且体积合规', async () => {
  const body = buildAdaptedWhaleWidgetBody()
  new vm.Script(body, { filename: 'adapted-whale-body.js' })
  assert.ok(body.includes('dshwTriggerClickQuotaRefresh()'))
  assert.ok(body.includes('window.__dshWhaleSetClickCooldown'))
  assert.ok(body.includes('window.__dshWhaleClickRefreshStatus'))
  assert.ok(body.includes('点击刷新冷却'))

  const overlay = buildGlobalOverlayClientScript({ version: '0.5.4.3', initialRoleId: 'default', bridgeToken: 'tok-test-1234567890' })
  new vm.Script(overlay, { filename: 'global-overlay.js' })
  assert.ok(overlay.includes('v.core.cloudCodeService.retrieveUserQuotaSummary'))
  assert.ok(overlay.includes('svc.retrieveUserQuotaSummary(forceRefresh)'))
  assert.ok(overlay.includes('rendererSynced=1'))

  // 在隔离沙箱中验证 dshwTriggerClickQuotaRefresh 的冷却与重入保护
  const start = body.indexOf('var dshwLastClickQuotaRefreshAt = 0')
  const end = body.indexOf('var rowCooldown = menuRow()')
  assert.ok(start > 0 && end > start)
  const snippet = body.slice(start, end)
  const fetched = []
  let now = 100000
  const sandbox = {
    BALANCE_URL: '/dsh-whale/balance.json',
    state: { clickRefreshCooldownSec: 15, balance: 50, currency: '%' },
    Date: { now: () => now },
    fetch: (url) => {
      fetched.push(url)
      return Promise.resolve({ json: () => Promise.resolve({ ok: true, totalBalance: 80, clickRefreshCooldownSec: 15 }) })
    },
    dshwUpdateAgyPill() {},
    render() {},
  }
  const ctx = vm.createContext(sandbox)
  vm.runInContext(snippet, ctx)
  assert.equal(sandbox.dshwTriggerClickQuotaRefresh(), true)
  assert.equal(fetched.length, 1)
  assert.ok(fetched[0].includes('trigger=click&forceRefresh=1'))
  await new Promise((r) => setImmediate(r))
  // 冷却期内拒绝
  now += 5000
  assert.equal(sandbox.dshwTriggerClickQuotaRefresh(), false)
  assert.equal(fetched.length, 1)
  // 冷却期满允许
  now += 11000
  assert.equal(sandbox.dshwTriggerClickQuotaRefresh(), true)
  assert.equal(fetched.length, 2)

  // 校验 dist/whale-app.html 体积与内联脚本语法
  const htmlBytes = fs.readFileSync(HTML_PATH)
  assert.ok(htmlBytes.length < 900 * 1024, `whale-app.html 超出 900 KiB: ${htmlBytes.length}`)
  const html = htmlBytes.toString('utf8')
  assert.ok(html.includes('id="agy-click-cooldown-input"'))
  assert.ok(html.includes('clickRefreshCooldownSec'))
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)]
  assert.ok(scripts.length >= 1)
  for (const [idx, m] of scripts.entries()) {
    new vm.Script(m[1], { filename: `whale-app-inline-${idx}.js` })
  }
})
