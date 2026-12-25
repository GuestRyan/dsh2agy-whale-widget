import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { createWhaleHost, migrateFromLegacyWhaleDataDir, readConversationActiveModel } from '../lib/whale-host.mjs'
import { normalizeClickRefreshCooldownSec, normalizeQuotaPayload } from '../lib/antigravity-quota.mjs'
import { formatTokenCount, getTodayTokenUsage } from '../lib/antigravity-tokens.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('11 张内置皮肤均为 WebP 且旧 PNG/上游预设/记账/自动续跑文件已移除', () => {
  const skinDir = path.join(ROOT, 'assets', 'skins')
  const files = fs.readdirSync(skinDir).sort()
  const webps = files.filter((f) => f.endsWith('.webp'))
  const pngs = files.filter((f) => f.endsWith('.png'))
  assert.equal(webps.length, 11)
  assert.equal(pngs.length, 0)
  const totalBytes = webps.reduce((sum, f) => sum + fs.statSync(path.join(skinDir, f)).size, 0)
  assert.ok(totalBytes < 1.5 * 1024 * 1024, `WebP total too large: ${totalBytes}`)

  assert.ok(fs.existsSync(path.join(ROOT, 'assets', 'media', 'default-press.mp3')))
  assert.ok(fs.existsSync(path.join(ROOT, 'assets', 'media', 'default-release.mp3')))
  assert.equal(fs.existsSync(path.join(ROOT, 'assets', 'media', 'Ya1.mp3')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'assets', 'media', 'rua.gif')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'quota-auto-resume.mjs')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'antigravity-pricing.mjs')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'host.mjs')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'widget-client.mjs')), false)
})

test('quota 冷却边界、词元格式化、Orchestrator 活动模型与无定价估算', () => {
  assert.equal(normalizeClickRefreshCooldownSec(undefined), 15)
  assert.equal(normalizeClickRefreshCooldownSec(0), 0)
  assert.equal(normalizeClickRefreshCooldownSec(-5), 0)
  assert.equal(normalizeClickRefreshCooldownSec(999), 300)
  assert.equal(formatTokenCount(1500, 'zh'), '1.5千词元')
  assert.equal(formatTokenCount(2500000, 'en'), '2.5Mtoks')

  const q = normalizeQuotaPayload({
    groups: [{
      displayName: 'Gemini Models',
      buckets: [
        { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.82 },
        { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.45 },
      ],
    }],
  })
  assert.equal(q.ok, true)
  assert.equal(q.gemini.h5.remainingPct, 82)
  assert.equal(q.gemini.weekly.remainingPct, 45)

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xj-model-'))
  try {
    const cid = 'conv-123456'
    const logDir = path.join(tmp, 'brain', cid, '.system_generated', 'logs')
    fs.mkdirSync(logDir, { recursive: true })
    const nowIso = new Date().toISOString()
    fs.writeFileSync(path.join(logDir, 'transcript.jsonl'), [
      JSON.stringify({ type: 'USER_INPUT', created_at: nowIso }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: nowIso, model: 'gemini-neon', input_tokens: 100, output_tokens: 50 }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: nowIso, model: 'gemini-carbon', input_tokens: 200, output_tokens: 100 }),
    ].join('\n') + '\n', 'utf8')
    const act = readConversationActiveModel({ cid, appDataDir: tmp })
    assert.equal(act.found, true)
    assert.equal(act.planModel, 'gemini-neon')
    assert.equal(act.workModel, 'gemini-carbon')
    assert.equal(act.phase, 'work')

    const usage = getTodayTokenUsage({ appDataDir: tmp, force: true, unit: 'zh' })
    assert.equal(usage.todayTokens, 450)
    assert.equal(usage.turns, 2)
    assert.equal(usage.todayEstimatedCostUsd, 0)

    assert.equal(readConversationActiveModel({ cid: '../escape', appDataDir: tmp }).found, false)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('whale-host 保留完整挂件路由、双前缀兼容、WebP/单默认音效、旧 bubble.json 补迁、事件总线与安全校验', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xj-host-'))
  const dataDir = path.join(tmp, 'data')
  const legacyDir = path.join(tmp, 'legacy')
  const panelDataDir = path.join(tmp, 'panel-data')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(legacyDir, { recursive: true })
  fs.mkdirSync(panelDataDir, { recursive: true })

  // Simulate stripped 3-field bubble.json stub written by minimal rewrite, plus rich legacy bubble.json
  fs.writeFileSync(path.join(dataDir, 'bubble.json'), JSON.stringify({ title: 'stub', note: '', imgId: '' }), 'utf8')
  fs.writeFileSync(path.join(legacyDir, 'bubble.json'), JSON.stringify({
    v: 1,
    tapAdvance: true,
    lib: [{ id: 'custom-1', name: '旧样式' }],
    items: [
      {
        kind: 'custom',
        modules: [
          { type: 'text', text: '旧标题', size: 8 },
          { type: 'image', imgId: 'bimg_money1', size: 6 },
        ],
      },
    ],
  }), 'utf8')
  fs.writeFileSync(path.join(legacyDir, 'prefs.json'), JSON.stringify({ selectedRole: 'yo', tokenUnit: 'en' }), 'utf8')
  fs.writeFileSync(path.join(legacyDir, 'size.json'), JSON.stringify({ scale: 1.15, soundSet: 'duck', scrollGapOn: true, scrollGapPx: 14, menuBtnHide: false }), 'utf8')
  fs.writeFileSync(path.join(legacyDir, 'overlay-settings.json'), JSON.stringify({ clickRefreshCooldownSec: 25, autoResumeOnWeeklyReset: true }), 'utf8')

  // Fake native-panels event bus
  const token = 'e'.repeat(32)
  const server = http.createServer((req, res) => {
    if (req.url === '/api/events/onPilotDispatch' && req.headers.authorization === `Bearer ${token}`) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, event: { hook: 'onPilotDispatch', payload: { active: true, activeCount: 1 }, updatedAtMs: Date.now() } }))
      return
    }
    res.writeHead(401)
    res.end()
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  fs.writeFileSync(path.join(panelDataDir, 'event-bridge.json'), JSON.stringify({ url: `http://127.0.0.1:${port}`, token }), 'utf8')

  try {
    assert.equal(migrateFromLegacyWhaleDataDir(dataDir, legacyDir), true)
    assert.equal(fs.existsSync(path.join(dataDir, '.legacy-migrated-full.json')), true)
    assert.equal(fs.existsSync(path.join(dataDir, 'bubble.json.stub.bak')), true)

    const host = await createWhaleHost({
      dataDir,
      appDataDir: tmp,
      env: { ...process.env, AGY_NATIVE_PANELS_DATA_DIR: panelDataDir },
      migrateLegacy: false,
    })

    // Full bubble.json restored & bimg_money1 stripped
    const bubbleRes = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/bubble.json' })).bodyText)
    assert.equal(bubbleRes.config.v, 1)
    assert.equal(bubbleRes.config.tapAdvance, true)
    assert.equal(bubbleRes.config.items[0].modules.some((m) => m.imgId === 'bimg_money1'), false)
    assert.equal(bubbleRes.config.items[0].modules[0].text, '旧标题')

    // Full size.json restored & legacy 'duck' mapped to 'fx1' (默认)
    const sizeRes = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/xiaojiang/size.json' })).bodyText)
    assert.equal(sizeRes.scale, 1.15)
    assert.equal(sizeRes.soundSet, 'fx1')
    assert.equal(sizeRes.scrollGapOn, true)
    assert.equal(sizeRes.scrollGapPx, 14)

    // Switch to default and verify event bus drives cat_ride_jiang
    await host.invokeWhaleRoute({ method: 'POST', url: '/dsh-whale/role-select.json', body: JSON.stringify({ id: 'default' }) })
    const ps = await host.getPilotDispatchStatus()
    assert.equal(ps.via, 'panel-event-bus')
    assert.equal(ps.active, true)
    assert.equal(ps.overrideRoleId, 'cat_ride_jiang')

    // Only single 默认 preset audio group & 2 preset fragments
    const audio = JSON.parse((await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/audio.json' })).bodyText)
    assert.equal(audio.groups.length, 1)
    assert.equal(audio.groups[0].name, '默认')
    assert.equal(audio.fragments.length, 2)
    assert.equal(audio.fragments[0].name, '默认·按下')
    const soundRes = await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/sound/press.mp3?set=duck' })
    assert.equal(soundRes.status, 200)
    assert.equal(soundRes.isBinary, true)

    // WebP role frame serving via both prefixes
    const frame1 = await host.invokeWhaleRoute({ method: 'GET', url: '/dsh-whale/role-image.png?id=default&frame=eat' })
    assert.equal(frame1.status, 200)
    assert.equal(frame1.headers['content-type'], 'image/webp')
    const frame2 = await host.invokeWhaleRoute({ method: 'GET', url: '/xiaojiang/role-image.webp?id=cat_ride_jiang' })
    assert.equal(frame2.status, 200)
    assert.equal(frame2.headers['content-type'], 'image/webp')

    // Approved removed routes return 404
    for (const removed of ['/dsh-whale/rua.gif', '/dsh-whale/usage-records.json', '/dsh-whale/api-models.json', '/dsh-whale/auto-resume.json', '/dsh-whale/wait.json', '/dsh-whale/last-turn.json', '/dsh-whale/balance-adjustments.json']) {
      const r = await host.invokeWhaleRoute({ method: 'GET', url: removed })
      assert.equal(r.status, 404, `${removed} should be removed`)
    }

    // Security regression: reject traversal IDs & raw non-data-URL uploads
    assert.equal((await host.invokeWhaleRoute({ method: 'POST', url: '/dsh-whale/role-delete.json', body: JSON.stringify({ id: '../../evil' }) })).status, 400)
    assert.equal((await host.invokeWhaleRoute({ method: 'POST', url: '/dsh-whale/audio.json', body: JSON.stringify({ action: 'delete-fragment', id: '../../evil' }) })).status, 400)
    assert.equal((await host.invokeWhaleRoute({ method: 'POST', url: '/dsh-whale/bubble-img-upload.json', body: JSON.stringify({ action: 'delete', id: '../../evil' }) })).status, 400)
    assert.equal((await host.invokeWhaleRoute({ method: 'POST', url: '/dsh-whale/bubble-img-upload.json', body: JSON.stringify({ action: 'upload', data: Buffer.from('raw').toString('base64') }) })).status, 400)
  } finally {
    server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
