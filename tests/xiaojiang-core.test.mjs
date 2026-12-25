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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('11 张内置皮肤均为 WebP、音效库统一 00–06 且旧冗余文件已移除', () => {
  const skinDir = path.join(ROOT, 'assets', 'skins')
  const files = fs.readdirSync(skinDir).sort()
  const webps = files.filter((f) => f.endsWith('.webp'))
  const pngs = files.filter((f) => f.endsWith('.png'))
  assert.equal(webps.length, 11)
  assert.equal(pngs.length, 0)
  const totalBytes = webps.reduce((sum, f) => sum + fs.statSync(path.join(skinDir, f)).size, 0)
  assert.ok(totalBytes < 1.5 * 1024 * 1024, `WebP total too large: ${totalBytes}`)

  const mediaFiles = fs.readdirSync(path.join(ROOT, 'assets', 'media')).sort()
  assert.deepEqual(mediaFiles, [
    '00_default_press.mp3',
    '00_default_release.mp3',
    '01_poke_pop.wav',
    '02_dispatch_swoosh.wav',
    '03_task_done_chime.wav',
    '04_quota_warn_soft.wav',
    '05_error_bonk.wav',
    '06_eat_crunch.wav',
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

test('xiaojiang-host 提供 /xiaojiang/* 路由、00–06 音效库、事件总线与安全校验', async () => {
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

    // Built-in 00–06 audio library: 7 preset groups & 8 preset fragments
    const audio = JSON.parse((await host.invokeRoute({ method: 'GET', url: '/xiaojiang/audio.json' })).bodyText)
    assert.deepEqual(audio.groups.map((g) => g.name), ['00 默认', '01 轻戳', '02 派单', '03 完成', '04 预警', '05 提示', '06 干饭'])
    assert.equal(audio.fragments.length, 8)
    for (const frag of audio.fragments) {
      const r = await host.invokeRoute({ method: 'GET', url: `/xiaojiang/audio-fragment?id=${encodeURIComponent(frag.id)}` })
      assert.equal(r.status, 200, `fragment ${frag.id} should return 200`)
      assert.equal(r.isBinary, true)
      assert.ok(r.bodyBase64.length > 100)
    }

    // Slot routing: '01' press plays wav, release is silent 204; unknown set falls back to '00'
    const press01 = await host.invokeRoute({ method: 'GET', url: '/xiaojiang/sound/press.mp3?set=01' })
    assert.equal(press01.status, 200)
    assert.equal(press01.headers['content-type'], 'audio/wav')
    const rel01 = await host.invokeRoute({ method: 'GET', url: '/xiaojiang/sound/release.mp3?set=01' })
    assert.equal(rel01.status, 204)
    const fallbackPress = await host.invokeRoute({ method: 'GET', url: '/xiaojiang/sound/press.mp3?set=fx1' })
    assert.equal(fallbackPress.status, 200)
    assert.equal(fallbackPress.headers['content-type'], 'audio/mpeg')

    // WebP role frame serving
    const frame1 = await host.invokeRoute({ method: 'GET', url: '/xiaojiang/role-image.webp?id=default&frame=eat' })
    assert.equal(frame1.status, 200)
    assert.equal(frame1.headers['content-type'], 'image/webp')

    // Security regression: reject traversal IDs & raw non-data-URL uploads & deleting preset audio
    assert.equal((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/role-delete.json', body: JSON.stringify({ id: '../../evil' }) })).status, 400)
    assert.equal((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/audio.json', body: JSON.stringify({ action: 'delete-fragment', id: '../../evil' }) })).status, 400)
    assert.equal((await host.invokeRoute({ method: 'POST', url: '/xiaojiang/audio.json', body: JSON.stringify({ action: 'delete-fragment', id: '01' }) })).status, 400)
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

    // Bridge auth must fail-closed on missing/empty token (no `req.token &&` bypass)
    const ovHostSrc = fs.readFileSync(path.join(ROOT, 'lib', 'xiaojiang-overlay-host.mjs'), 'utf8')
    assert.ok(ovHostSrc.includes('timingSafeEqual'))
    assert.equal(ovHostSrc.includes('if (req.token && req.token !== bridgeToken)'), false)
  } finally {
    server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('仓库源码零 DSH/whale/DeepSeek/小鲸鱼/音效1 残留（豁免插件包名与旧窗口DOM清理语句）', () => {
  const legacyRe = /dsh-whale|agy-whale|dshwv|dshw|DSHW_|whale|Whale|小鲸鱼|DeepSeek|deepseek|cordis|Codex|小黄鸭|音效1|ya1|ya2/
  const textExts = new Set(['.js', '.mjs', '.json', '.html', '.md'])
  const hits = []
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === 'node_modules') continue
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
