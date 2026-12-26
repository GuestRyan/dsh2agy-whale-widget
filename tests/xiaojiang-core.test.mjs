import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { createXiaojiangHost, readConversationActiveModel } from '../lib/xiaojiang-host.mjs'
import { normalizeClickRefreshCooldownSec, normalizeQuotaPayload } from '../lib/antigravity-quota.mjs'
import { formatTokenCount, getTodayTokenUsage } from '../lib/antigravity-tokens.mjs'
import { createSnapshotCoordinator } from '../lib/snapshot-coordinator.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('14 张内置皮肤均为 WebP、音效库统一 00–04 双段 MP3 且旧冗余文件已移除', () => {
  const skinDir = path.join(ROOT, 'assets', 'skins')
  const files = fs.readdirSync(skinDir).sort()
  const webps = files.filter((f) => f.endsWith('.webp'))
  const pngs = files.filter((f) => f.endsWith('.png'))
  assert.equal(webps.length, 14)
  assert.equal(pngs.length, 0)
  for (const f of ['default_think.webp', 'default_chin.webp', 'default_sad.webp']) {
    assert.ok(webps.includes(f), `missing new default frame: ${f}`)
  }
  const totalBytes = webps.reduce((sum, f) => sum + fs.statSync(path.join(skinDir, f)).size, 0)
  assert.ok(totalBytes < 1.5 * 1024 * 1024, `WebP total too large: ${totalBytes}`)

  const mediaFiles = fs.readdirSync(path.join(ROOT, 'assets', 'media')).sort()
  assert.deepEqual(mediaFiles, [
    '00_default_press.mp3',
    '00_default_release.mp3',
    '01_kalimba_press.mp3',
    '01_kalimba_release.mp3',
    '02_pebble_press.mp3',
    '02_pebble_release.mp3',
    '03_snap_press.mp3',
    '03_snap_release.mp3',
    '04_marimba_press.mp3',
    '04_marimba_release.mp3',
  ])
  assert.equal(fs.existsSync(path.join(ROOT, 'assets', 'media', 'sfx_custom')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'assets', 'whale-widget-core.js')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'whale-host.mjs')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'whale-client-adapter.mjs')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'global-window-host.mjs')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'quota-auto-resume.mjs')), false)
  assert.equal(fs.existsSync(path.join(ROOT, 'lib', 'antigravity-pricing.mjs')), false)
  const license = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8')
  assert.ok(license.includes('MIT + NO CLAUDE License (MITNC-1.0)'))
  assert.ok(license.includes('LicenseRef-MITNC-1.0'))
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.license, 'LicenseRef-MITNC-1.0')
})

test('quota 冷却边界、词元格式化、Orchestrator 活动模型与无定价估算', () => {
  assert.equal(normalizeClickRefreshCooldownSec(undefined), 15)
  assert.equal(normalizeClickRefreshCooldownSec(0), 0)
  assert.equal(normalizeClickRefreshCooldownSec(-5), 0)
  assert.equal(normalizeClickRefreshCooldownSec(999), 300)
  assert.equal(formatTokenCount(0, 'zh'), '0词元')
  assert.equal(formatTokenCount(0, 'en'), '0toks')
  assert.equal(formatTokenCount(999, 'zh'), '999词元')
  assert.equal(formatTokenCount(1500, 'zh'), '1.5千词元')
  assert.equal(formatTokenCount(2500000, 'en'), '2.5Mtoks')
  assert.equal(formatTokenCount(3200000000, 'zh'), '3.2十亿词元')
  assert.equal(formatTokenCount(3200000000, 'en'), '3.2Btoks')

  const emptyQ = normalizeQuotaPayload({ groups: [] })
  assert.equal(emptyQ.ok, false)
  const critQ = normalizeQuotaPayload({
    groups: [{
      displayName: 'Gemini Models',
      buckets: [
        { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.03 },
        { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 1.0 },
      ],
    }],
  })
  assert.equal(critQ.ok, true)
  assert.equal(critQ.gemini.h5.remainingPct, 3)
  assert.equal(critQ.gemini.weekly.remainingPct, 100)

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
    assert.equal(act.activity, 'idle')

    const transcriptFile = path.join(logDir, 'transcript.jsonl')
    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'GENERIC', status: 'RUNNING', created_at: nowIso }) + '\n', 'utf8')
    assert.equal(readConversationActiveModel({ cid, appDataDir: tmp }).activity, 'running')
    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'GENERIC', status: 'WAITING', created_at: nowIso }) + '\n', 'utf8')
    assert.equal(readConversationActiveModel({ cid, appDataDir: tmp }).activity, 'waiting')

    // Upstream enter_plan_mode / exit_plan_mode, ERROR_MESSAGE recovery, and background subagent detection
    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'RUNNING', tool_calls: [{ name: 'enter_plan_mode' }], created_at: nowIso }) + '\n', 'utf8')
    const stPlan = readConversationActiveModel({ cid, appDataDir: tmp })
    assert.equal(stPlan.inPlanMode, true)
    assert.equal(stPlan.activity, 'running')

    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'exit_plan_mode' }, { name: 'invoke_subagent' }], created_at: nowIso }) + '\n', 'utf8')
    const stBg = readConversationActiveModel({ cid, appDataDir: tmp })
    assert.equal(stBg.inPlanMode, false)
    assert.equal(stBg.activity, 'idle')
    assert.equal(stBg.hasBackgroundWork, true)

    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'ERROR_MESSAGE', status: 'ERROR', error: 'rate limit', created_at: nowIso }) + '\n', 'utf8')
    assert.equal(readConversationActiveModel({ cid, appDataDir: tmp }).hasError, true)

    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', created_at: nowIso }) + '\n', 'utf8')
    assert.equal(readConversationActiveModel({ cid, appDataDir: tmp }).hasError, false)

    // swarm non-add actions (status/models) must not trigger hasBackgroundWork; swarm add does, and Task finished clears it
    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'USER_INPUT', created_at: nowIso }) + '\n', 'utf8')
    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'swarm', args: { action: 'status' } }], created_at: nowIso }) + '\n', 'utf8')
    assert.equal(readConversationActiveModel({ cid, appDataDir: tmp }).hasBackgroundWork, false)

    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'swarm', args: { action: 'add' } }], created_at: nowIso }) + '\n', 'utf8')
    assert.equal(readConversationActiveModel({ cid, appDataDir: tmp }).hasBackgroundWork, true)

    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'SYSTEM_MESSAGE', status: 'DONE', content: 'Task id "abc/task-1" finished with result: ok', created_at: nowIso }) + '\n', 'utf8')
    assert.equal(readConversationActiveModel({ cid, appDataDir: tmp }).hasBackgroundWork, false)

    // activeModelCache must NOT freeze stale isFresh when file mtime ages past 120s
    fs.appendFileSync(transcriptFile, JSON.stringify({ type: 'GENERIC', status: 'RUNNING', created_at: nowIso }) + '\n', 'utf8')
    assert.equal(readConversationActiveModel({ cid, appDataDir: tmp }).activity, 'running')
    const oldTime = new Date(Date.now() - 180_000)
    fs.utimesSync(transcriptFile, oldTime, oldTime)
    assert.equal(readConversationActiveModel({ cid, appDataDir: tmp }).activity, 'idle')

    const usage = getTodayTokenUsage({ appDataDir: tmp, force: true, unit: 'zh' })
    assert.equal(usage.todayTokens, 450)
    assert.equal(usage.turns, 7)
    assert.equal(usage.todayEstimatedCostUsd, 0)

    assert.equal(readConversationActiveModel({ cid: '../escape', appDataDir: tmp }).found, false)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('xiaojiang-host 提供 /xiaojiang/* 全路由、00–04 音效库、设置双向持久化、事件总线与安全校验', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xj-host-'))
  const dataDir = path.join(tmp, 'data')
  const panelDataDir = path.join(tmp, 'panel-data')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(panelDataDir, { recursive: true })

  // Legacy soundSet value 'fx1' in existing size.json must fall back cleanly to '00'
  fs.writeFileSync(path.join(dataDir, 'size.json'), JSON.stringify({ scale: 1.15, soundSet: 'fx1', scrollGapOn: true, scrollGapPx: 14, menuBtnHide: false }), 'utf8')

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
    const host = await createXiaojiangHost({
      dataDir,
      appDataDir: tmp,
      env: { ...process.env, AGY_NATIVE_PANELS_DATA_DIR: panelDataDir },
    })

    // Legacy soundSet falls back cleanly to '00' while keeping user's scale & scrollGap
    const sizeRes = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/size.json' })).bodyText)
    assert.equal(sizeRes.scale, 1.15)
    assert.equal(sizeRes.soundSet, '00')
    assert.equal(sizeRes.scrollGapOn, true)
    assert.equal(sizeRes.scrollGapPx, 14)

    // Old /dsh-whale/* and /agy-whale/* prefixes return 404
    assert.equal((await host.invokeRoute({ method: 'GET', url: '/dsh-whale/size.json' })).status, 404)
    assert.equal((await host.invokeRoute({ method: 'GET', url: '/agy-whale/size.json' })).status, 404)

    // Event bus drives cat_ride_jiang with /xiaojiang/ URL
    await host.invokeRoute({ method: 'POST', url: '/xiaojiang/role-select.json', body: JSON.stringify({ id: 'default' }) })
    const ps = await host.getPilotDispatchStatus()
    assert.equal(ps.via, 'panel-event-bus')
    assert.equal(ps.active, true)
    assert.equal(ps.overrideRoleId, 'cat_ride_jiang')
    assert.equal(ps.overrideUrl, '/xiaojiang/role-image.webp?id=cat_ride_jiang')

    // Built-in 00–04 audio library: 5 preset groups & 10 preset press/release MP3 fragments
    const audio = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/audio.json' })).bodyText)
    assert.deepEqual(audio.groups.map((g) => g.name), ['00 默认', '01 卡林巴', '02 卵石', '03 轻扣', '04 马林巴'])
    assert.equal(audio.fragments.length, 10)
    for (const frag of audio.fragments) {
      const r = await host.invokeRoute({ method: 'GET', url: `/xiaojiang/audio-fragment?id=${encodeURIComponent(frag.id)}` })
      assert.equal(r.status, 200, `fragment ${frag.id} should return 200`)
      assert.equal(r.isBinary, true)
      assert.ok(r.bodyBase64.length > 100)
    }

    // Slot routing: all 00-04 presets serve MP3 for both press & release; unknown set falls back to '00'
    for (const sid of ['00', '01', '02', '03', '04']) {
      const pr = await host.invokeRoute({ method: 'GET', url: `/xiaojiang/sound/press.mp3?set=${sid}` })
      assert.equal(pr.status, 200, `press ${sid}`)
      assert.equal(pr.headers['content-type'], 'audio/mpeg')
      assert.ok(pr.bodyBase64.length > 100)
      const rl = await host.invokeRoute({ method: 'GET', url: `/xiaojiang/sound/release.mp3?set=${sid}` })
      assert.equal(rl.status, 200, `release ${sid}`)
      assert.equal(rl.headers['content-type'], 'audio/mpeg')
      assert.ok(rl.bodyBase64.length > 100)
    }
    const fallbackPress = await host.invokeRoute({ method: 'GET', url: '/xiaojiang/sound/press.mp3?set=fx1' })
    assert.equal(fallbackPress.status, 200)
    assert.equal(fallbackPress.headers['content-type'], 'audio/mpeg')

    // All 14 bundled WebP role frames served cleanly (default 8 frames, yo 5 frames, cat_ride_jiang 1 frame)
    for (const frame of ['', 'eat', 'grin', 'wait', 'xd', 'think', 'chin', 'sad']) {
      const qs = frame ? `?id=default&frame=${frame}` : '?id=default'
      const fr = await host.invokeRoute({ method: 'GET', url: `/xiaojiang/role-image.webp${qs}` })
      assert.equal(fr.status, 200, `role default frame=${frame || 'idle'}`)
      assert.equal(fr.headers['content-type'], 'image/webp')
    }
    for (const frame of ['', 'eat', 'grin', 'wait', 'xd']) {
      const qs = frame ? `?id=yo&frame=${frame}` : '?id=yo'
      const fr = await host.invokeRoute({ method: 'GET', url: `/xiaojiang/role-image.webp${qs}` })
      assert.equal(fr.status, 200, `role yo frame=${frame || 'idle'}`)
      assert.equal(fr.headers['content-type'], 'image/webp')
    }
    const catImg = await host.invokeRoute({ method: 'GET', url: '/xiaojiang/role-image.webp?id=cat_ride_jiang' })
    assert.equal(catImg.status, 200)
    assert.equal(catImg.headers['content-type'], 'image/webp')

    // Full size.json & agy-config.json round-trip (strict panel <-> widget sync persistence)
    const putSize = JSON.parse((await host.invokeRoute({
      method: 'PUT',
      url: '/xiaojiang/size.json',
      body: JSON.stringify({
        scale: 1.35,
        sound: false,
        pressOn: false,
        vol: 0.65,
        soundSet: '03',
        bubbleOn: false,
        turnCostOn: true,
        scrollGapOn: true,
        scrollGapPx: 22,
        menuBtnHide: true,
      }),
    })).bodyText)
    assert.equal(putSize.ok, true)
    const getSize = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/size.json' })).bodyText)
    assert.equal(getSize.scale, 1.35)
    assert.equal(getSize.sound, false)
    assert.equal(getSize.pressOn, false)
    assert.equal(getSize.vol, 0.65)
    assert.equal(getSize.soundSet, '03')
    assert.equal(getSize.bubbleOn, false)
    assert.equal(getSize.turnCostOn, true)
    assert.equal(getSize.scrollGapOn, true)
    assert.equal(getSize.scrollGapPx, 22)
    assert.equal(getSize.menuBtnHide, true)

    const putCfg = JSON.parse((await host.invokeRoute({
      method: 'PUT',
      url: '/xiaojiang/agy-config.json',
      body: JSON.stringify({
        globalOverlay: false,
        linkedSkinAutoSwitch: false,
        modelHairpin: false,
        clickRefreshCooldownSec: 45,
        tokenUnit: 'en',
      }),
    })).bodyText)
    assert.equal(putCfg.ok, true)
    assert.equal(putCfg.settings.globalOverlay, false)
    assert.equal(putCfg.settings.linkedSkinAutoSwitch, false)
    assert.equal(putCfg.settings.modelHairpin, false)
    assert.equal(putCfg.settings.clickRefreshCooldownSec, 45)
    assert.equal(putCfg.settings.tokenUnit, 'en')

    // Quota push immediately reflected in balance.json
    const pushRes = JSON.parse((await host.invokeRoute({
      method: 'POST',
      url: '/xiaojiang/agy-quota-push.json',
      body: JSON.stringify({
        groups: [{
          displayName: 'Gemini Models',
          buckets: [
            { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.77 },
            { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.52 },
          ],
        }],
      }),
    })).bodyText)
    assert.equal(pushRes.ok, true)
    const balRes = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/balance.json' })).bodyText)
    assert.equal(balRes.ok, true)
    assert.equal(balRes.antigravityQuota.gemini.h5.remainingPct, 77)
    assert.equal(balRes.antigravityQuota.gemini.weekly.remainingPct, 52)
    assert.equal(balRes.tokenUnit, 'en')

    // Custom audio fragment upload -> group save -> delete lifecycle
    const wavHeader = Buffer.alloc(64, 0)
    wavHeader.write('RIFF', 0)
    wavHeader.write('WAVE', 8)
    const upAudio = JSON.parse((await host.invokeRoute({
      method: 'POST',
      url: '/xiaojiang/audio.json',
      body: JSON.stringify({ action: 'upload-fragment', name: '测试自定义音', audio: `data:audio/wav;base64,${wavHeader.toString('base64')}` }),
    })).bodyText)
    assert.equal(upAudio.ok, true)
    assert.ok(upAudio.id)
    const saveGrp = JSON.parse((await host.invokeRoute({
      method: 'POST',
      url: '/xiaojiang/audio.json',
      body: JSON.stringify({ action: 'save-group', name: '自定义组', press: upAudio.id, release: '' }),
    })).bodyText)
    assert.equal(saveGrp.ok, true)
    const createdGrp = saveGrp.groups.find((g) => g.name === '自定义组')
    assert.ok(createdGrp && createdGrp.id)
    const delGrp = JSON.parse((await host.invokeRoute({
      method: 'POST',
      url: '/xiaojiang/audio.json',
      body: JSON.stringify({ action: 'delete-group', id: createdGrp.id }),
    })).bodyText)
    assert.equal(delGrp.ok, true)
    const delFrag = JSON.parse((await host.invokeRoute({
      method: 'POST',
      url: '/xiaojiang/audio.json',
      body: JSON.stringify({ action: 'delete-fragment', id: upAudio.id }),
    })).bodyText)
    assert.equal(delFrag.ok, true)

    // about.json & update-check.json respond cleanly
    const aboutRes = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/about.json' })).bodyText)
    assert.equal(aboutRes.ok, true)
    assert.equal(aboutRes.versionLabel, 'V1.1.0')
    const updRes = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/update-check.json' })).bodyText)
    assert.equal(updRes.ok, true)

    // Security regression: reject traversal IDs & raw non-data-URL uploads & deleting preset audio
    assert.equal((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/role-delete.json', body: JSON.stringify({ id: '../../evil' }) })).status, 400)
    assert.equal((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/audio.json', body: JSON.stringify({ action: 'delete-fragment', id: '../../evil' }) })).status, 400)
    assert.equal((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/audio.json', body: JSON.stringify({ action: 'delete-fragment', id: '01_press' }) })).status, 400)
    assert.equal((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/audio.json', body: JSON.stringify({ action: 'delete-group', id: '00' }) })).status, 400)
    assert.equal((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/bubble-img-upload.json', body: JSON.stringify({ action: 'delete', id: '../../evil' }) })).status, 400)
    assert.equal((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/bubble-img-upload.json', body: JSON.stringify({ action: 'upload', data: Buffer.from('raw').toString('base64') }) })).status, 400)

    // writeUsageSettings normalizes invalid event selectors immediately on write
    const badUs = JSON.parse((await host.invokeRoute({ method: 'PUT', url: '/xiaojiang/usage-settings.json', body: JSON.stringify({ taskEnd: { sel: 'preset:legacy:press' }, events: { question: { sel: 'frag:missing' } } }) })).bodyText)
    assert.equal(badUs.settings.taskEnd.sel, 'preset:00:press')
    assert.equal(badUs.settings.events.question.sel, 'preset:00:press')
    const rawUsOnDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'usage-settings.json'), 'utf8'))
    assert.equal(rawUsOnDisk.taskEnd.sel, 'preset:00:press')
    assert.equal(rawUsOnDisk.events.question.sel, 'preset:00:press')

    // Single-owner real-time state-wait long-poll & synchronous onStateChange hook
    const events = []
    host.setOverlayHooks({
      onStateChange: async (evt) => { events.push(evt) },
    })
    const initWait = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/state-wait.json?since=0&timeoutMs=200' })).bodyText)
    assert.equal(initWait.ok, true)
    assert.equal(initWait.changed, true)
    const pendingWait = host.invokeRoute({ method: 'GET', url: `/xiaojiang/state-wait.json?since=${initWait.version}&timeoutMs=2000` })
    await host.invokeRoute({ method: 'PUT', url: '/xiaojiang/size.json', body: JSON.stringify({ scale: 1.5, soundSet: '04' }) })
    const woken = JSON.parse((await pendingWait).bodyText)
    assert.equal(woken.ok, true)
    assert.equal(woken.changed, true)
    assert.equal(woken.size.scale, 1.5)
    assert.equal(woken.size.soundSet, '04')
    assert.ok(events.some((e) => e.type === 'size'))
    // buildFullStateSnapshot returns sorted roles with url & pinned fields
    assert.ok(Array.isArray(woken.roles) && woken.roles.length >= 3)
    assert.equal(woken.roles[0].id, 'default')
    assert.equal(woken.roles[0].pinned, true)
    assert.ok(typeof woken.roles[0].url === 'string' && woken.roles[0].url.startsWith('/xiaojiang/'))

    // role-pin & audio mutations also wake state-wait listeners
    const waitPin = host.invokeRoute({ method: 'GET', url: `/xiaojiang/state-wait.json?since=${woken.version}&timeoutMs=2000` })
    await host.invokeRoute({ method: 'POST', url: '/xiaojiang/role-pin.json', body: JSON.stringify({ id: 'yo', pinned: true }) })
    const wokenPin = JSON.parse((await waitPin).bodyText)
    assert.equal(wokenPin.changed, true)
    assert.equal(wokenPin.roles[0].id, 'yo')

    const waitAudio = host.invokeRoute({ method: 'GET', url: `/xiaojiang/state-wait.json?since=${wokenPin.version}&timeoutMs=2000` })
    await host.invokeRoute({ method: 'POST', url: '/xiaojiang/audio.json', body: JSON.stringify({ action: 'save-group', name: '通知组', press: '01_press', release: '01_release' }) })
    const wokenAudio = JSON.parse((await waitAudio).bodyText)
    assert.equal(wokenAudio.changed, true)
    assert.ok(wokenAudio.audioGroups.some((g) => g.name === '通知组'))

    // Bridge auth must fail-closed on missing/empty token (no `req.token &&` bypass) + Single-Owner direct push (no fs.watch)
    const ovHostSrc = fs.readFileSync(path.join(ROOT, 'lib', 'xiaojiang-overlay-host.mjs'), 'utf8')
    assert.ok(ovHostSrc.includes('timingSafeEqual'))
    assert.equal(ovHostSrc.includes('if (req.token && req.token !== bridgeToken)'), false)
    assert.equal(ovHostSrc.includes('fs.watch('), false)
    assert.ok(ovHostSrc.includes('onStateChange'))
    assert.ok(ovHostSrc.includes('__xiaojiangResyncAll'))
  } finally {
    server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('snapshot-coordinator 并发单飞去重、TTL 缓存与写操作串行失效', async () => {
  let clock = 1000
  let buildCalls = 0
  let seq = 0
  const coord = createSnapshotCoordinator({
    ttlMs: 500,
    now: () => clock,
    build: async ({ refresh }) => {
      buildCalls += 1
      await new Promise((r) => setTimeout(r, 15))
      seq += 1
      return { seq, refresh }
    },
  })
  const [a, b] = await Promise.all([coord.handle(), coord.handle()])
  assert.equal(buildCalls, 1)
  assert.equal(a.seq, b.seq)

  const cached = await coord.handle()
  assert.equal(buildCalls, 1)
  assert.equal(cached.seq, a.seq)

  const forced = await coord.handle({ refresh: true })
  assert.equal(buildCalls, 2)
  assert.equal(forced.refresh, true)

  const mutRes = await coord.runMutation(async () => 'mutated')
  assert.equal(mutRes, 'mutated')
  const afterMut = await coord.handle()
  assert.equal(buildCalls, 3)
  assert.ok(afterMut.seq > forced.seq)
})

test('仓库源码零 DSH/whale/DeepSeek/小鲸鱼/音效1 残留（豁免插件包名与旧窗口DOM清理语句）', () => {
  const legacyRe = /dsh-whale|agy-whale|dshwv|dshw|DSHW_|whale|Whale|小鲸鱼|DeepSeek|deepseek|cordis|Codex|小黄鸭|音效1|ya1|ya2/
  const textExts = new Set(['.js', '.mjs', '.json', '.html', '.md'])
  const hits = []
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '.mcp-trash') continue
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) { walk(full); continue }
      if (!textExts.has(path.extname(ent.name))) continue
      const rel = path.relative(ROOT, full).replace(/\\/g, '/')
      if (rel === 'tests/xiaojiang-core.test.mjs' || rel === 'tests/xiaojiang-overlay.test.mjs') continue
      const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (line.includes('data:font/woff2;base64,')) continue
        // Intentional cleanup of previously mounted legacy overlay DOM in existing Antigravity window
        if (rel === 'lib/xiaojiang-overlay-client.mjs' && (line.includes("'__dsh' + 'WhaleOverlay'") || line.includes('dshwv-'))) continue
        if (legacyRe.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`)
      }
    }
  }
  walk(ROOT)
  assert.deepEqual(hits, [], `Unexpected legacy traces:\n${hits.join('\n')}`)
})
