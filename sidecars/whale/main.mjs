import http from 'node:http'
import { createWhaleHost } from '../../lib/whale-host.mjs'
import { startGlobalWhaleOverlay } from '../../lib/global-window-host.mjs'

const PKG_VERSION = '0.5.4.3'
const WEB_PORT_RAW = process.env.SIDECAR_WEB_PORT || process.env.PORT || '0'
const WEB_TOKEN = String(process.env.SIDECAR_WEB_TOKEN || '').trim()

let host = null
let overlay = null
let server = null

function renderSidecarHtml(port, token) {
  const tokJs = JSON.stringify(token)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>小江挂件全局状态 V0.5.4.3</title>
<style>
  :root {
    color-scheme: light dark;
    --pt-bg: var(--background, var(--vscode-editor-background, #111215));
    --pt-fg: var(--foreground, var(--vscode-editor-foreground, #eceef2));
    --pt-card: var(--card, #17191d);
    --pt-secondary: var(--secondary, rgba(255, 255, 255, 0.06));
    --pt-muted: var(--muted-foreground, #94a3b8);
    --pt-border: var(--border, rgba(255, 255, 255, 0.11));
    --pt-primary: var(--primary, #3b82f6);
    --pt-font-sans: var(--font-sans, "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif);
    --pt-font-mono: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 20px 24px;
    font-family: var(--pt-font-sans);
    font-size: 13px; line-height: 1.5;
    background: var(--pt-bg);
    color: var(--pt-fg);
  }
  .card {
    max-width: 960px; margin: 0 auto 14px;
    border: 1px solid var(--pt-border);
    border-radius: 12px; padding: 14px 16px;
    background: var(--pt-card);
  }
  .title { font-size: 14px; font-weight: 600; margin-bottom: 10px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
  .metric {
    padding: 12px 14px; border-radius: 10px;
    background: color-mix(in srgb, var(--pt-secondary) 45%, var(--pt-card));
    border: 1px solid var(--pt-border);
  }
  .k { font-size: 12px; color: var(--pt-muted); }
  .v { font-size: 22px; font-weight: 600; margin-top: 4px; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
  .sub { font-size: 11.5px; color: var(--pt-muted); margin-top: 3px; }
  .row { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-top: 12px; flex-wrap:wrap; }
  button {
    cursor: pointer; border-radius: 8px; min-height: 30px; padding: 0 11px; font: inherit; font-size: 12px; font-weight: 500;
    border: 1px solid color-mix(in srgb, var(--pt-primary) 42%, var(--pt-border));
    background: color-mix(in srgb, var(--pt-primary) 16%, var(--pt-card));
    color: var(--pt-fg);
    transition: background-color 120ms ease, border-color 120ms ease;
  }
  button:hover { background: color-mix(in srgb, var(--pt-primary) 24%, var(--pt-card)); border-color: var(--pt-primary); }
  button.sec { background: var(--pt-card); color: var(--pt-fg); border-color: var(--pt-border); }
  button.sec:hover { background: var(--pt-secondary); border-color: color-mix(in srgb, var(--pt-fg) 20%, var(--pt-border)); }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; margin-top: 6px; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--pt-border); white-space: nowrap; }
  th { font-size: 11.5px; color: var(--pt-muted); font-weight: 500; }
  tr:last-child td { border-bottom: none; }
  .num { font-variant-numeric: tabular-nums; }
  .note { font-size: 11px; color: var(--pt-muted); margin-top: 8px; }
</style>
</head>
<body>
  <div class="card">
    <div class="title">
      <span>小江挂件 <small style="opacity:.7;font-weight:500">V0.5.4.3</small></span>
      <span id="status-badge" style="font-size:11px;opacity:.8">加载中…</span>
    </div>
    <div class="grid">
      <div class="metric">
        <div class="k">Gemini 5小时剩余额度</div>
        <div class="v" id="g5h-val" style="color:#34d399">--</div>
        <div class="sub" id="g5h-reset">--</div>
      </div>
      <div class="metric">
        <div class="k">Gemini 本周额度剩余</div>
        <div class="v" id="gwk-val" style="color:#60a5fa">--</div>
        <div class="sub" id="gwk-reset">--</div>
      </div>
      <div class="metric">
        <div class="k">今日已用词元</div>
        <div class="v" id="today-val" style="color:#fbbf24">0词元</div>
        <div class="sub" id="today-sub">--</div>
      </div>
      <div class="metric">
        <div class="k">全局悬浮 / 当前皮肤</div>
        <div class="v" id="skin-val" style="font-size:15px">默认</div>
        <div class="sub" id="overlay-sub">检查中…</div>
      </div>
    </div>
    <div class="row">
      <div id="overlay-info" style="font-size:12px;opacity:.85">全局窗口挂件状态：检查中…</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="sec" id="unit-btn">单位：词元</button>
        <button class="sec" id="linked-skin-btn">联动皮肤：开</button>
        <button class="sec" id="refresh-btn">立即刷新</button>
        <button id="toggle-btn">切换全局悬浮显示</button>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="title" style="margin-bottom:6px">
      <span>周额度重置自动续跑</span>
      <span id="ar-badge" style="font-size:11px;opacity:.8">检查中…</span>
    </div>
    <div class="row" style="margin-top:4px">
      <div id="ar-info" style="font-size:12px;opacity:.85">待续跑任务：0 个</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="sec" id="ar-check-btn">立即检测</button>
        <button id="ar-toggle-btn">周重置续跑：开启</button>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="title" style="margin-bottom:4px">
      <span>Antigravity 模型按词元定价与今日消耗</span>
      <span id="cost-total" style="font-size:12px;font-weight:600;color:#fbbf24">今日估算参考：$0.0000</span>
    </div>
    <div style="overflow-x:auto">
      <table>
        <thead>
          <tr>
            <th>模型</th>
            <th>输入 ($/百万)</th>
            <th>缓存读取 ($/百万)</th>
            <th>缓存写入 ($/百万)</th>
            <th>输出含思考 ($/百万)</th>
            <th>今日已用</th>
            <th>今日估算</th>
          </tr>
        </thead>
        <tbody id="pricing-body">
          <tr><td colspan="7" style="opacity:.7">正在加载模型定价…</td></tr>
        </tbody>
      </table>
    </div>
    <div class="note">注：输出价格已包含思考词元（Thinking）。Gemini 4 Carbon 与 Argon 当前价格执行至 2026-12-01，之后调整为输入 $4 / 缓存 $0.20 / 输出 $20。</div>
  </div>
<script>
const TOKEN = ${tokJs};
function apiUrl(p) {
  return TOKEN ? p + (p.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(TOKEN) : p;
}
function fmtUsd(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '$0.0000';
  return n >= 0.01 ? '$' + n.toFixed(4) : '$' + n.toFixed(6);
}
function renderModels(modelsRes) {
  const tbody = document.getElementById('pricing-body');
  const models = Array.isArray(modelsRes?.models) ? modelsRes.models : [];
  if (!models.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="opacity:.7">暂无模型定价数据</td></tr>';
    return;
  }
  document.getElementById('cost-total').textContent = '今日估算参考：' + fmtUsd(modelsRes?.todayEstimatedCostUsd || 0);
  tbody.innerHTML = models.map((m) => {
    const p = m.pricing || {};
    const u = m.todayUsage || {};
    const cw = p.cacheWrite != null ? ('$' + p.cacheWrite + ' (5m)') : '—';
    const note = m.effectiveUntil ? ' <small style="opacity:.7">(至 ' + m.effectiveUntil + ')</small>' : '';
    return '<tr>' +
      '<td>' + (m.displayName || m.id) + note + '</td>' +
      '<td class="num">$' + (p.input ?? '--') + '</td>' +
      '<td class="num">$' + (p.cacheRead ?? '--') + '</td>' +
      '<td class="num">' + cw + '</td>' +
      '<td class="num">$' + (p.output ?? '--') + '</td>' +
      '<td class="num">' + (u.formatted || '0词元') + ' (' + (u.turns || 0) + ' 轮)</td>' +
      '<td class="num">' + fmtUsd(u.estimatedCostUsd || 0) + '</td>' +
      '</tr>';
  }).join('');
}
async function loadState(force = false) {
  const qs = force ? '?refresh=1' : '';
  const [balRes, cfgRes, rolesRes, modelsRes, arRes, pilotRes] = await Promise.all([
    fetch(apiUrl('/dsh-whale/balance.json' + qs), { cache: 'no-store' }).then(r => r.json()),
    fetch(apiUrl('/dsh-whale/agy-config.json'), { cache: 'no-store' }).then(r => r.json()),
    fetch(apiUrl('/dsh-whale/roles.json'), { cache: 'no-store' }).then(r => r.json()).catch(() => null),
    fetch(apiUrl('/dsh-whale/api-models.json' + qs), { cache: 'no-store' }).then(r => r.json()).catch(() => null),
    fetch(apiUrl('/dsh-whale/auto-resume.json' + (force ? '?refresh=1' : '')), { cache: 'no-store' }).then(r => r.json()).catch(() => null),
    fetch(apiUrl('/dsh-whale/pilot-status.json'), { cache: 'no-store' }).then(r => r.json()).catch(() => null),
  ]);
  const q = balRes?.antigravityQuota;
  if (q && q.ok) {
    document.getElementById('g5h-val').textContent = q.gemini?.h5?.remainingPct != null ? q.gemini.h5.remainingPct.toFixed(1) + '%' : '--';
    document.getElementById('g5h-reset').textContent = q.gemini?.h5?.countdown ? q.gemini.h5.countdown + '后重置' : '--';
    document.getElementById('gwk-val').textContent = q.gemini?.weekly?.remainingPct != null ? q.gemini.weekly.remainingPct.toFixed(1) + '%' : '--';
    document.getElementById('gwk-reset').textContent = q.gemini?.weekly?.countdown ? q.gemini.weekly.countdown + '后重置' : '--';
    document.getElementById('status-badge').textContent = q.stale ? '缓存' : '实时在线';
  } else {
    document.getElementById('status-badge').textContent = q?.error || '待同步';
  }
  const unit = balRes?.tokenUnit === 'en' ? 'en' : 'zh';
  window.__tokenUnit = unit;
  document.getElementById('unit-btn').textContent = unit === 'en' ? '单位：K/M/B toks' : '单位：词元';
  const fallbackTok = unit === 'en' ? '0toks' : '0词元';
  document.getElementById('today-val').textContent = balRes?.todayTokensFormatted || fallbackTok;
  document.getElementById('today-sub').textContent = '原始计数 ' + Number(balRes?.todayTokens || 0).toLocaleString() + ' / 估算参考 ' + fmtUsd(balRes?.todayEstimatedCostUsd || 0);

  const lk = cfgRes?.settings?.linkedSkinAutoSwitch !== false;
  window.__linkedSkinOn = lk;
  const selId = pilotRes?.selectedRole || rolesRes?.selectedRole || 'default';
  const roleItem = Array.isArray(rolesRes?.roles) ? rolesRes.roles.find(r => r.id === selId) : null;
  const pilotActive = lk && pilotRes?.ok !== false && pilotRes?.active === true && selId === 'default' && pilotRes?.overrideRoleId === 'cat_ride_jiang';
  const skinEl = document.getElementById('skin-val');
  skinEl.textContent = pilotActive ? '猫骑江（临时）' : (roleItem ? roleItem.name : (selId === 'default' ? '默认' : selId));
  skinEl.title = pilotActive ? 'DSH 派单进行中，正在临时使用「猫骑江」；全部任务结束后恢复「默认」持久皮肤' : '';

  const ov = cfgRes?.overlay;
  const en = cfgRes?.settings?.globalOverlay !== false;
  window.__globalEn = en;
  document.getElementById('linked-skin-btn').textContent = lk ? '临时切换联动皮肤：开' : '临时切换联动皮肤：关';
  document.getElementById('toggle-btn').textContent = en ? '隐藏全局悬浮小江挂件' : '开启全局悬浮小江挂件';
  document.getElementById('overlay-sub').textContent = en
    ? (ov?.connectedCount ? '已挂载 ' + ov.connectedCount + ' 个窗口' : '等待窗口挂载')
    : '已暂停';
  document.getElementById('overlay-info').textContent = en
    ? (ov?.connectedCount ? '全局悬浮窗口已挂载 (' + ov.connectedCount + ' 个窗口)' : '全局悬浮开启（' + (ov?.error || '等待 Antigravity 窗口') + '）')
    : '全局悬浮已暂停';

  const arOn = cfgRes?.settings?.autoResumeOnWeeklyReset !== false;
  window.__autoResumeOn = arOn;
  document.getElementById('ar-toggle-btn').textContent = arOn ? '关闭周重置续跑' : '开启周重置续跑';
  const arPending = Number(arRes?.pendingCount || 0);
  const arEligible = Number(arRes?.eligibleCount || 0);
  const lastHist = Array.isArray(arRes?.history) && arRes.history.length ? arRes.history[0] : null;
  document.getElementById('ar-badge').textContent = arOn ? ('已开启 · 提示词「' + (arRes?.prompt || '继续') + '」') : '已关闭';
  document.getElementById('ar-info').textContent = '待续跑任务：' + arPending + ' 个（就绪 ' + arEligible + ' 个）' + (lastHist ? ' · 最近：' + (lastHist.message || (lastHist.ok ? '已续跑' : '未成功')) : '');

  if (modelsRes) renderModels(modelsRes);
}
document.getElementById('refresh-btn').onclick = () => loadState(true);
document.getElementById('ar-check-btn').onclick = async () => {
  await fetch(apiUrl('/dsh-whale/auto-resume/trigger.json'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshQuota: true }),
  });
  await loadState(false);
};
document.getElementById('ar-toggle-btn').onclick = async () => {
  await fetch(apiUrl('/dsh-whale/agy-config.json'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ autoResumeOnWeeklyReset: !window.__autoResumeOn }),
  });
  await loadState(false);
};
document.getElementById('unit-btn').onclick = async () => {
  const next = window.__tokenUnit === 'en' ? 'zh' : 'en';
  await fetch(apiUrl('/dsh-whale/agy-config.json'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tokenUnit: next }),
  });
  await loadState(false);
};
document.getElementById('linked-skin-btn').onclick = async () => {
  await fetch(apiUrl('/dsh-whale/agy-config.json'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ linkedSkinAutoSwitch: !window.__linkedSkinOn }),
  });
  await loadState(false);
};
document.getElementById('toggle-btn').onclick = async () => {
  await fetch(apiUrl('/dsh-whale/agy-config.json'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ globalOverlay: !window.__globalEn }),
  });
  await loadState(false);
};
loadState(false);
setInterval(() => loadState(false), 30000);
</script>
</body>
</html>`
}

async function main() {
  host = await createWhaleHost()
  overlay = startGlobalWhaleOverlay({
    host,
    version: PKG_VERSION,
    role: 'sidecar',
  })

  const requestedPort = Number(WEB_PORT_RAW) || 0
  server = http.createServer(async (req, res) => {
    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1')
      if (WEB_TOKEN) {
        const tok = parsed.searchParams.get('token') || req.headers['x-sidecar-token'] || ''
        if (tok !== WEB_TOKEN) {
          res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }))
          return
        }
      }

      if (parsed.pathname.startsWith('/dsh-whale/') || parsed.pathname.startsWith('/agy-whale/')) {
        const chunks = []
        for await (const ch of req) chunks.push(ch)
        const body = Buffer.concat(chunks)
        const payload = await host.invokeWhaleRoute({
          method: req.method || 'GET',
          url: parsed.pathname + parsed.search,
          body,
        })
        if (!payload.isBinary && payload.bodyText) {
          payload.bodyText = host.redactSecrets(payload.bodyText)
        }
        res.writeHead(payload.status || 200, payload.headers || { 'content-type': 'application/json; charset=utf-8' })
        if (payload.isBinary) {
          res.end(Buffer.from(payload.bodyBase64 || '', 'base64'))
        } else {
          res.end(payload.bodyText || '')
        }
        return
      }

      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(renderSidecarHtml(requestedPort, WEB_TOKEN))
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(host?.redactSecrets?.(String(err?.message || err)) || String(err?.message || err))
    }
  })

  await new Promise((resolve) => server.listen(requestedPort, '127.0.0.1', resolve))
}

async function shutdown() {
  try { await overlay?.dispose?.({ keepInPage: false }) } catch {}
  try { server?.close?.() } catch {}
  try { host?.dispose?.() } catch {}
  process.exit(0)
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, shutdown)
}

main().catch((err) => {
  console.error('[whale-sidecar] fatal:', err?.message || err)
  process.exit(1)
})
