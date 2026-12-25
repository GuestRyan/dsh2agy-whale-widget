import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { createXiaojiangHost, migrateFromLegacyWhaleDataDir } from '../lib/host.mjs'
import { normalizeClickRefreshCooldownSec, normalizeQuotaPayload } from '../lib/quota.mjs'
import { formatTokenCount, getTodayTokenUsage } from '../lib/tokens.mjs'
import { readConversationActiveModel } from '../lib/active-model.mjs'
import { resolveGeminiElement } from '../lib/widget-client.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('11 张内置皮肤均为 WebP 且旧 PNG/上游文件/死文件已移除', () => {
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
  assert.equal(fs.existsSync(path.join(ROOT, 'assets', 'whale-widget-core.js')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'quota-auto-resume.mjs')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'antigravity-pricing.mjs')), false)
})

test('quota 冷却边界、今日词元格式化、元素发夹与 Orchestrator 活动模型', () => {
  assert.equal(normalizeClickRefreshCooldownSec(undefined), 15)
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

  assert.equal(resolveGeminiElement('Gemini 4 Carbon')?.symbol, 'C')
  assert.equal(resolveGeminiElement('Orchestrator (Neon)')?.symbol, 'Ne')
  assert.equal(resolveGeminiElement('Claude Sonnet 4.5'), null)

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

    assert.equal(readConversationActiveModel({ cid: '../escape', appDataDir: tmp }).found, false)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('host 支持默认音效、自定义音效/气泡 CRUD、旧数据迁移及 native-panels 事件总线联动', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xj-host-'))
  const dataDir = path.join(tmp, 'data')
  const legacyDir = path.join(tmp, 'legacy')
  const panelDataDir = path.join(tmp, 'panel-data')
  fs.mkdirSync(legacyDir, { recursive: true })
  fs.mkdirSync(panelDataDir, { recursive: true })

  // Legacy data migration fixture
  fs.writeFileSync(path.join(legacyDir, 'prefs.json'), JSON.stringify({ selectedRole: 'yo', tokenUnit: 'en' }), 'utf8')
  fs.writeFileSync(path.join(legacyDir, 'size.json'), JSON.stringify({ scale: 1.2, soundSet: 'duck', vol: 0.7 }), 'utf8')
  fs.writeFileSync(path.join(legacyDir, 'overlay-settings.json'), JSON.stringify({ clickRefreshCooldownSec: 25, autoResumeOnWeeklyReset: true }), 'utf8')

  // Fake native-panels event bus
  const token = 'e'.repeat(32)
  const server = http.createServer((req, res) => {
    if (req.url === '/api/events/onPilotDispatch' && req.headers.authorization === `Bearer ${token}`) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, event: { hook: 'onPilotDispatch', payload: { active: true, activeCount: 1 } } }))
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
    const host = await createXiaojiangHost({
      dataDir,
      appDataDir: tmp,
      env: { ...process.env, AGY_NATIVE_PANELS_DATA_DIR: panelDataDir },
      migrateLegacy: false,
    })

    // Migration checks
    assert.equal(host.getSelectedRole(), 'yo')
    assert.equal(host.getPrefs().tokenUnit, 'en')
    assert.equal(host.getSizeConfig().soundSet, 'default')
    assert.equal(host.getSizeConfig().scale, 1.2)

    // Switch to default and verify native-panels event bus triggers cat_ride_jiang
    await host.invokeRoute({ method: 'POST', url: '/xiaojiang/role-select.json', body: JSON.stringify({ id: 'default' }) })
    const ps = await host.getPilotDispatchStatus()
    assert.equal(ps.via, 'panel-event-bus')
    assert.equal(ps.active, true)
    assert.equal(ps.overrideRoleId, 'cat_ride_jiang')

    // Built-in audio only has 默认
    const audio = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/audio.json' })).bodyText)
    assert.deepEqual(audio.presets, [{ id: 'default', name: '默认', preset: true }])
    const pressRes = await host.invokeRoute({ method: 'GET', url: '/xiaojiang/sound/press.mp3' })
    assert.equal(pressRes.status, 200)
    assert.equal(pressRes.isBinary, true)

    // Custom audio upload & delete
    const fakeWav = 'data:audio/wav;base64,' + Buffer.from('RIFF0000WAVE').toString('base64')
    const upAud = JSON.parse((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/audio-upload.json', body: JSON.stringify({ name: '测试音', dataUrl: fakeWav }) })).bodyText)
    assert.equal(upAud.custom.length, 1)
    const delAud = JSON.parse((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/audio-delete.json', body: JSON.stringify({ id: upAud.createdId }) })).bodyText)
    assert.equal(delAud.custom.length, 0)

    // Built-in bubble images = empty; custom upload, select, delete
    const bi0 = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/bubble-imgs.json' })).bodyText)
    assert.equal(bi0.builtinCount, 0)
    assert.equal(bi0.images.length, 0)
    const fakePng = 'data:image/png;base64,' + Buffer.from('iVBORw0KGgo=').toString('base64')
    const upImg = JSON.parse((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/bubble-img-upload.json', body: JSON.stringify({ name: '配图1', dataUrl: fakePng }) })).bodyText)
    assert.equal(upImg.images.length, 1)
    await host.invokeRoute({ method: 'PUT', url: '/xiaojiang/bubble.json', body: JSON.stringify({ title: 'T', note: 'N', imgId: upImg.createdId }) })
    const bImg = await host.invokeRoute({ method: 'GET', url: `/xiaojiang/bubble-img?id=${upImg.createdId}` })
    assert.equal(bImg.status, 200)
    await host.invokeRoute({ method: 'POST', url: '/xiaojiang/bubble-img-delete.json', body: JSON.stringify({ id: upImg.createdId }) })
    assert.equal(host.getBubbleConfig().imgId, '')

    // WebP role frame serving
    const frameRes = await host.invokeRoute({ method: 'GET', url: '/xiaojiang/role-image.webp?id=default&frame=eat' })
    assert.equal(frameRes.status, 200)
    assert.equal(frameRes.headers['content-type'], 'image/webp')

    // Security regression: reject path-traversal deletes & raw non-data-URL uploads
    for (const delRoute of ['/xiaojiang/role-delete.json', '/xiaojiang/bubble-img-delete.json', '/xiaojiang/audio-delete.json']) {
      const bad = await host.invokeRoute({ method: 'POST', url: delRoute, body: JSON.stringify({ id: '../../escape' }) })
      assert.equal(bad.status, 400, `${delRoute} must reject traversal id`)
    }
    const rawUpload = await host.invokeRoute({ method: 'POST', url: '/xiaojiang/audio-upload.json', body: JSON.stringify({ name: 'bad', dataUrl: Buffer.from('not-data-url').toString('base64') }) })
    assert.equal(rawUpload.status, 400)
    assert.equal(fs.existsSync(path.join(dataDir, '.legacy-migrated.json')), true)
  } finally {
    server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
