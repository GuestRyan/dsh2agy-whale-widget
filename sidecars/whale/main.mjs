import http from 'node:http'
import { createWhaleHost } from '../../lib/whale-host.mjs'
import { startGlobalWhaleOverlay } from '../../lib/global-window-host.mjs'

const PKG_VERSION = '0.2.4.2'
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
<title>小江挂件全局状态 V0.2.4.2</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
    font-size: 13px; line-height: 1.55;
    background: var(--vscode-editor-background, #0f172a);
    color: var(--vscode-editor-foreground, #e2e8f0);
  }
  .card {
    border: 1px solid rgba(148,163,184,.25);
    border-radius: 12px; padding: 14px 16px; margin-bottom: 12px;
    background: rgba(148,163,184,.08);
  }
  .title { font-size: 15px; font-weight: 700; margin-bottom: 10px; display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
  .metric { padding: 10px 12px; border-radius: 10px; background: rgba(15,23,42,.35); border: 1px solid rgba(148,163,184,.18); }
  .k { font-size: 11px; opacity: .75; }
  .v { font-size: 20px; font-weight: 800; margin-top: 2px; }
  .sub { font-size: 11px; opacity: .8; margin-top: 2px; }
  .row { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-top: 10px; flex-wrap:wrap; }
  button {
    cursor: pointer; border-radius: 8px; padding: 6px 12px; font-size: 12px; font-weight: 600;
    border: 1px solid rgba(96,165,250,.45); background: rgba(37,99,235,.85); color: #fff;
  }
  button.sec { background: transparent; color: inherit; border-color: rgba(148,163,184,.35); }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid rgba(148,163,184,.18); white-space: nowrap; }
  th { font-size: 11px; opacity: .75; font-weight: 600; }
  .num { font-variant-numeric: tabular-nums; }
  .note { font-size: 11px; opacity: .72; margin-top: 8px; }
</style>
</head>
<body>
  <div class="card">
    <div class="title">
      <span>小江挂件 <small style="opacity:.7;font-weight:500">V0.2.4.2</small></span>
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
  const [balRes, cfgRes, rolesRes, modelsRes, arRes] = await Promise.all([
    fetch(apiUrl('/dsh-whale/balance.json' + qs), { cache: 'no-store' }).then(r => r.json()),
    fetch(apiUrl('/dsh-whale/agy-config.json'), { cache: 'no-store' }).then(r => r.json()),
    fetch(apiUrl('/dsh-whale/roles.json'), { cache: 'no-store' }).then(r => r.json()).catch(() => null),
    fetch(apiUrl('/dsh-whale/api-models.json' + qs), { cache: 'no-store' }).then(r => r.json()).catch(() => null),
    fetch(apiUrl('/dsh-whale/auto-resume.json' + (force ? '?refresh=1' : '')), { cache: 'no-store' }).then(r => r.json()).catch(() => null),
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

  const selId = rolesRes?.selectedRole || 'default';
  const roleItem = Array.isArray(rolesRes?.roles) ? rolesRes.roles.find(r => r.id === selId) : null;
  document.getElementById('skin-val').textContent = roleItem ? roleItem.name : (selId === 'default' ? '默认' : selId);

  const ov = cfgRes?.overlay;
  const en = cfgRes?.settings?.globalOverlay !== false;
  window.__globalEn = en;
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
