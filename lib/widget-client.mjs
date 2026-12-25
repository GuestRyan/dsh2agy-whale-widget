import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))
const FONT_PATH = path.resolve(MODULE_DIR, '..', 'assets', 'fonts', 'google-sans-flex-latin-wght-normal.woff2')

let cachedFontFaceCss = null
export function loadGoogleSansFlexFontFace() {
  if (cachedFontFaceCss !== null) return cachedFontFaceCss
  try {
    const buf = fs.readFileSync(FONT_PATH)
    const b64 = buf.toString('base64')
    cachedFontFaceCss = `@font-face{font-family:"Google Sans Flex";font-style:normal;font-display:swap;font-weight:1 1000;src:url("data:font/woff2;base64,${b64}") format("woff2-variations");}`
  } catch {
    cachedFontFaceCss = ''
  }
  return cachedFontFaceCss
}

export const GEMINI_ELEMENTS = Object.freeze([
  { key: 'hydrogen', symbol: 'H', number: '1', name: 'Hydrogen', c1: '#38bdf8', c2: '#0284c7', fg: '#ffffff', stroke: '#0f172a' },
  { key: 'helium', symbol: 'He', number: '2', name: 'Helium', c1: '#fde68a', c2: '#f59e0b', fg: '#1e293b', stroke: '#1e293b' },
  { key: 'carbon', symbol: 'C', number: '6', name: 'Carbon', c1: '#94a3b8', c2: '#334155', fg: '#f8fafc', stroke: '#020617' },
  { key: 'neon', symbol: 'Ne', number: '10', name: 'Neon', c1: '#fb7185', c2: '#e11d48', fg: '#ffffff', stroke: '#4c0519' },
  { key: 'argon', symbol: 'Ar', number: '18', name: 'Argon', c1: '#c084fc', c2: '#7c3aed', fg: '#ffffff', stroke: '#2e1065' },
])

export function resolveGeminiElement(rawModel) {
  const raw = String(rawModel == null ? '' : rawModel).trim()
  if (!raw) return null
  if (/\b(?:claude|sonnet|opus|haiku|gpt|openai|o1|o3|deepseek|qwen|llama|grok)\b/i.test(raw)) return null
  const lower = raw.toLowerCase()
  for (const el of GEMINI_ELEMENTS) {
    if (lower.includes(el.key)) return el
  }
  return null
}

function buildCoreSource() {
  const fontCss = loadGoogleSansFlexFontFace()
  const elementsJson = JSON.stringify(GEMINI_ELEMENTS)
  return `
(function(BOOT){
  'use strict';
  var VERSION = String(BOOT.version || '1.0.0');
  var SIG = String(BOOT.sig || '');
  var API_ORIGIN = String(BOOT.apiOrigin || '').replace(/\\/+$/, '');
  var API_TOKEN = String(BOOT.apiToken || '');

  // Clean up legacy whale-widget overlay DOM/hooks if still present in page.
  try {
    if (globalThis.__dshWhaleOverlay && typeof globalThis.__dshWhaleOverlay.dispose === 'function') {
      globalThis.__dshWhaleOverlay.dispose();
    }
    delete globalThis.__dshWhaleOverlay;
    delete globalThis.__dshWhaleBodyNodes;
    var oldNodes = document.querySelectorAll('.dshwv-root, .dshwv-menu, style[data-dshwv-style]');
    for (var oi = 0; oi < oldNodes.length; oi += 1) oldNodes[oi].remove();
  } catch (_) {}

  if (globalThis.__xiaojiangOverlay && typeof globalThis.__xiaojiangOverlay.dispose === 'function') {
    try { globalThis.__xiaojiangOverlay.dispose(); } catch (_) {}
  }

  var ELEMENTS = ${elementsJson};
  var ANCHORS = {
    default: { left: 24, top: 22, rotate: -19, scale: 1.0 },
    yo: { left: 27, top: 26, rotate: -15, scale: 0.96 },
    cat_ride_jiang: { left: 30, top: 18, rotate: -14, scale: 1.05 },
    _fallback: { left: 24, top: 22, rotate: -19, scale: 1.0 }
  };
  var NON_GEMINI_RE = /\\b(?:claude|sonnet|opus|haiku|gpt|openai|o1|o3|deepseek|qwen|llama|grok)\\b/i;
  var ORCH_RE = /\\borchestrator\\b/i;
  var CID_RE = /\\/c\\/([A-Za-z0-9_-]{6,80})/;

  var state = {
    disposed: false,
    healthy: true,
    version: VERSION,
    sig: SIG,
    tokenUnit: 'zh',
    selectedRole: String(BOOT.initialRoleId || 'default'),
    overrideRoleId: null,
    linkedSkinAutoSwitch: true,
    modelHairpin: true,
    clickRefreshCooldownSec: 15,
    lastClickRefreshAt: 0,
    scale: 1,
    sound: true,
    vol: 0.9,
    soundSet: 'default',
    bubbleOn: true,
    bubbleTitle: 'Gemini 5h / 周额度',
    bubbleNote: '',
    bubbleImgId: '',
    roles: [],
    audioPresets: [{ id: 'default', name: '默认' }],
    audioCustom: [],
    bubbleImgs: [],
    quota: null,
    todayTokensFormatted: '0词元',
    expr: 'idle',
    tapTimes: [],
    exprTimer: 0,
    workState: 'idle',
    menuOpen: false,
    bubbleOpen: false,
    posX: null,
    posY: null,
    edgeLeft: false,
    sessionCid: '',
    sessionModel: '',
    sessionPhase: '',
    sessionPollAt: 0,
    cachedQuotaSvc: null,
    pressAudioUrl: '',
    releaseAudioUrl: '',
    timers: [],
    cleanup: [],
  };

  try {
    var savedPos = JSON.parse(localStorage.getItem('xj-pos') || 'null');
    if (savedPos && Number.isFinite(savedPos.x) && Number.isFinite(savedPos.y)) {
      state.posX = savedPos.x;
      state.posY = savedPos.y;
    }
  } catch (_) {}

  var CSS = ${JSON.stringify(fontCss)} + '\\n' + [
    '.xj-root{position:fixed;right:22px;bottom:22px;z-index:2147482500;display:flex;flex-direction:column;align-items:center;gap:4px;user-select:none;font-family:"Google Sans Flex","Noto Sans SC",system-ui,-apple-system,sans-serif;font-synthesis:none;touch-action:none;}',
    '.xj-sprite-wrap{position:relative;width:88px;height:88px;display:flex;align-items:flex-end;justify-content:center;cursor:pointer;transform-origin:50% 100%;transition:transform 220ms cubic-bezier(0.34,1.56,0.64,1);will-change:transform;}',
    '.xj-root.is-cat .xj-sprite-wrap{width:96px;height:128px;}',
    '.xj-char{width:100%;height:100%;object-fit:contain;pointer-events:none;filter:drop-shadow(0 6px 14px rgba(0,0,0,0.38));}',
    '.xj-hairpin{position:absolute;width:44px;height:28px;pointer-events:none;transform-origin:center center;transition:opacity 180ms cubic-bezier(0.23,1,0.32,1),transform 180ms cubic-bezier(0.23,1,0.32,1);}',
    '.xj-root.is-left .xj-hairpin svg{transform:scaleX(-1);}',
    '.xj-hairpin.is-hidden{opacity:0;pointer-events:none;}',
    '.xj-gear{position:absolute;top:-2px;right:-4px;width:20px;height:20px;border-radius:9999px;border:1px solid rgba(255,255,255,0.22);background:rgba(19,19,23,0.78);color:#e6edf3;font-size:11px;line-height:18px;padding:0;cursor:pointer;opacity:0;transition:opacity 160ms cubic-bezier(0.23,1,0.32,1),background-color 140ms cubic-bezier(0.23,1,0.32,1);}',
    '.xj-root:hover .xj-gear,.xj-root.is-menu-open .xj-gear{opacity:1;}',
    'html[data-xj-theme="light"] .xj-gear{background:rgba(255,255,255,0.92);color:#0f172a;border-color:rgba(15,23,42,0.16);}',
    '.xj-pill{display:inline-flex;align-items:center;gap:6px;padding:2px 9px;border-radius:9999px;background:rgba(11,15,23,0.82);border:1px solid rgba(255,255,255,0.14);box-shadow:0 4px 14px rgba(0,0,0,0.34);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);font-family:"Google Sans Flex","Noto Sans SC",system-ui,-apple-system,sans-serif;font-variant-numeric:tabular-nums;font-size:11.5px;line-height:16px;white-space:nowrap;cursor:pointer;transition:transform 140ms cubic-bezier(0.23,1,0.32,1),border-color 150ms cubic-bezier(0.23,1,0.32,1);}',
    '.xj-pill:hover{border-color:rgba(96,165,250,0.52);}',
    '.xj-pill:active{transform:scale(0.96);}',
    '.xj-v5h{font-weight:800;}',
    '.xj-vwk{font-weight:450;}',
    '.xj-vtok{font-weight:450;color:#ffffff;}',
    '.xj-q-green{color:#34d399;}',
    '.xj-q-blue{color:#60a5fa;}',
    '.xj-q-yellow{color:#fbbf24;}',
    '.xj-q-red{color:#f87171;}',
    '@keyframes xjBlink{0%,100%{opacity:1}50%{opacity:0.42}}',
    '.xj-q-crit{color:#f87171;animation:xjBlink 1.5s cubic-bezier(0.45,0,0.55,1) infinite;}',
    '.xj-bubble{position:absolute;bottom:100%;right:0;margin-bottom:8px;min-width:168px;max-width:240px;padding:9px 11px;border-radius:12px;background:rgba(19,19,23,0.92);color:#e6edf3;border:1px solid rgba(255,255,255,0.14);box-shadow:0 12px 30px rgba(0,0,0,0.46);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);font-size:11.5px;line-height:1.45;pointer-events:auto;opacity:0;transform:translateY(6px);transition:opacity 180ms cubic-bezier(0.23,1,0.32,1),transform 180ms cubic-bezier(0.23,1,0.32,1);display:none;}',
    '.xj-bubble.is-open{display:block;opacity:1;transform:translateY(0);}',
    'html[data-xj-theme="light"] .xj-bubble{background:rgba(255,255,255,0.95);color:#0f172a;border-color:rgba(15,23,42,0.12);box-shadow:0 12px 28px rgba(15,23,42,0.16);}',
    '.xj-bubble-title{font-weight:700;font-size:11.5px;margin-bottom:2px;}',
    '.xj-bubble-note{margin-top:3px;opacity:0.82;word-break:break-word;}',
    '.xj-bubble-img{display:block;max-width:100%;max-height:96px;border-radius:8px;margin-top:5px;object-fit:contain;}',
    '.xj-menu{position:fixed;z-index:2147482600;width:236px;max-height:70vh;overflow-y:auto;padding:10px;border-radius:12px;background:rgba(19,19,23,0.95);color:#e6edf3;border:1px solid rgba(255,255,255,0.14);box-shadow:0 18px 46px rgba(0,0,0,0.62);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);font-family:"Google Sans Flex","Noto Sans SC",system-ui,-apple-system,sans-serif;font-size:12px;display:none;}',
    '.xj-menu.is-open{display:block;}',
    'html[data-xj-theme="light"] .xj-menu{background:rgba(255,255,255,0.96);color:#0f172a;border-color:rgba(15,23,42,0.12);box-shadow:0 16px 38px rgba(15,23,42,0.18);}',
    '.xj-menu-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,0.08);}',
    'html[data-xj-theme="light"] .xj-menu-row{border-bottom-color:rgba(15,23,42,0.08);}',
    '.xj-menu-row:last-child{border-bottom:0;}',
    '.xj-mbtn{height:24px;padding:0 8px;border-radius:7px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.08);color:inherit;font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap;}',
    'html[data-xj-theme="light"] .xj-mbtn{border-color:rgba(15,23,42,0.16);background:rgba(15,23,42,0.05);}',
    '.xj-mbtn:hover{border-color:rgba(96,165,250,0.55);}',
    '.xj-msel,.xj-minp{height:24px;max-width:118px;padding:0 6px;border-radius:7px;border:1px solid rgba(255,255,255,0.18);background:rgba(11,15,23,0.7);color:inherit;font:inherit;font-size:11.5px;}',
    'html[data-xj-theme="light"] .xj-msel,html[data-xj-theme="light"] .xj-minp{border-color:rgba(15,23,42,0.16);background:#ffffff;}',
    '.xj-cd-wrap{display:flex;align-items:center;gap:4px;}',
    '.xj-cd-inp{width:46px;text-align:center;font-variant-numeric:tabular-nums;}',
    '@media (prefers-reduced-motion:reduce){.xj-hairpin,.xj-gear,.xj-pill,.xj-bubble{transition:none!important;}.xj-q-crit{animation:none!important;}}',
  ].join('');

  var styleEl = document.createElement('style');
  styleEl.setAttribute('data-xj-style', '1');
  styleEl.textContent = CSS;
  (document.head || document.documentElement).appendChild(styleEl);

  function detectTheme() {
    try {
      var html = document.documentElement;
      var body = document.body;
      var dt = html && html.getAttribute ? String(html.getAttribute('data-theme') || '').toLowerCase() : '';
      if (dt === 'light' || dt === 'dark') return dt;
      var cls = ((html && html.className) || '') + ' ' + ((body && body.className) || '');
      if (/(?:^|\\s)(?:light|theme-light|light-theme)(?:\\s|$)/i.test(cls)) return 'light';
      if (/(?:^|\\s)(?:dark|theme-dark|dark-theme)(?:\\s|$)/i.test(cls)) return 'dark';
      var cs = (html && html.style && html.style.colorScheme) ? String(html.style.colorScheme).toLowerCase() : '';
      if (cs.indexOf('light') >= 0) return 'light';
      if (cs.indexOf('dark') >= 0) return 'dark';
    } catch (_) {}
    return 'dark';
  }
  function applyTheme() {
    try { document.documentElement.setAttribute('data-xj-theme', detectTheme()); } catch (_) {}
  }
  applyTheme();
  if (typeof MutationObserver === 'function') {
    var themeMo = new MutationObserver(applyTheme);
    if (document.documentElement) themeMo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    if (document.body) themeMo.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    state.cleanup.push(function () { try { themeMo.disconnect(); } catch (_) {} });
  }

  function apiUrl(p) {
    if (API_ORIGIN) {
      var sep = p.indexOf('?') >= 0 ? '&' : '?';
      return API_ORIGIN + p + (API_TOKEN ? sep + 'token=' + encodeURIComponent(API_TOKEN) : '');
    }
    return p;
  }
  function apiFetch(p, opts) {
    if (typeof BOOT.bridgeFetch === 'function') return BOOT.bridgeFetch(p, opts);
    return fetch(apiUrl(p), Object.assign({ cache: 'no-store' }, opts || {}));
  }
  function apiJson(p, opts) {
    return apiFetch(p, opts).then(function (r) { return r.json(); }).catch(function () { return null; });
  }

  function pctClass(pct) {
    if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return 'xj-q-blue';
    var n = Number(pct);
    if (n > 75) return 'xj-q-green';
    if (n >= 50) return 'xj-q-blue';
    if (n >= 25) return 'xj-q-yellow';
    if (n >= 5) return 'xj-q-red';
    return 'xj-q-crit';
  }

  function activeRoleId() {
    if (state.linkedSkinAutoSwitch && state.selectedRole === 'default' && state.overrideRoleId === 'cat_ride_jiang') {
      return 'cat_ride_jiang';
    }
    return state.selectedRole || 'default';
  }

  function spriteSrcFor(roleId, expr) {
    var frame = (roleId === 'default' || roleId === 'yo') && expr && expr !== 'idle' ? '&frame=' + encodeURIComponent(expr) : '';
    return apiUrl('/xiaojiang/role-image.webp?id=' + encodeURIComponent(roleId) + frame);
  }

  var root = document.createElement('div');
  root.className = 'xj-root';
  root.setAttribute('data-dsnp-ignore-outside', 'true');
  root.innerHTML =
    '<div class="xj-bubble" data-dsnp-ignore-outside="true">' +
      '<div class="xj-bubble-title"></div>' +
      '<div class="xj-bubble-stats"></div>' +
      '<div class="xj-bubble-note"></div>' +
      '<img class="xj-bubble-img" alt="" style="display:none" />' +
    '</div>' +
    '<div class="xj-sprite-wrap">' +
      '<img class="xj-char" alt="小江" draggable="false" />' +
      '<div class="xj-hairpin is-hidden" aria-hidden="true"></div>' +
      '<button type="button" class="xj-gear" title="小江菜单" aria-label="小江菜单">☰</button>' +
    '</div>' +
    '<div class="xj-pill" title="点击刷新额度">' +
      '<span class="xj-v5h xj-q-blue">--%</span>' +
      '<span class="xj-vwk xj-q-blue">--%</span>' +
      '<span class="xj-vtok">0词元</span>' +
    '</div>';

  var menu = document.createElement('div');
  menu.className = 'xj-menu';
  menu.setAttribute('data-dsnp-ignore-outside', 'true');

  if (state.posX !== null && state.posY !== null) {
    root.style.left = Math.max(8, Math.min(window.innerWidth - 110, state.posX)) + 'px';
    root.style.top = Math.max(8, Math.min(window.innerHeight - 130, state.posY)) + 'px';
    root.style.right = 'auto';
    root.style.bottom = 'auto';
  }
  (document.body || document.documentElement).appendChild(root);
  (document.body || document.documentElement).appendChild(menu);
  globalThis.__xiaojiangBodyNodes = [root, menu];

  var spriteWrap = root.querySelector('.xj-sprite-wrap');
  var charImg = root.querySelector('.xj-char');
  var hairpinEl = root.querySelector('.xj-hairpin');
  var gearBtn = root.querySelector('.xj-gear');
  var pillEl = root.querySelector('.xj-pill');
  var v5hEl = root.querySelector('.xj-v5h');
  var vwkEl = root.querySelector('.xj-vwk');
  var vtokEl = root.querySelector('.xj-vtok');
  var bubbleEl = root.querySelector('.xj-bubble');
  var bubbleTitleEl = root.querySelector('.xj-bubble-title');
  var bubbleStatsEl = root.querySelector('.xj-bubble-stats');
  var bubbleNoteEl = root.querySelector('.xj-bubble-note');
  var bubbleImgEl = root.querySelector('.xj-bubble-img');

  function updateEdgeSide() {
    var rect = root.getBoundingClientRect();
    state.edgeLeft = (rect.left + rect.width / 2) < ((window.innerWidth || 1200) / 2);
    root.classList.toggle('is-left', state.edgeLeft);
  }

  var SQUISH = 'scaleY(0.88) scaleX(1.05)';
  var PRESS_VISUAL_TAP_MS = 32;
  var pressVisualStartedAt = 0;
  var pressing = false;
  function spriteTransform(squished) {
    var scale = Math.max(0.5, Math.min(2.2, Number(state.scale) || 1));
    if (scale === 1) return squished ? SQUISH : 'scaleY(1) scaleX(1)';
    var base = 'scale(' + scale.toFixed(2) + ')';
    return squished ? (base + ' ' + SQUISH) : base;
  }

  function renderSprite() {
    var rid = activeRoleId();
    root.classList.toggle('is-cat', rid === 'cat_ride_jiang');
    var effectiveExpr = rid === 'cat_ride_jiang' ? 'idle' : state.expr;
    var nextSrc = spriteSrcFor(rid, effectiveExpr);
    if (charImg.getAttribute('data-xj-src') !== nextSrc) {
      charImg.setAttribute('data-xj-src', nextSrc);
      charImg.src = nextSrc;
    }
    spriteWrap.style.transform = spriteTransform(pressing);
    updateHairpin();
  }

  function renderStats() {
    var q = state.quota;
    var p5 = q && q.gemini && q.gemini.h5 ? q.gemini.h5.remainingPct : null;
    var pw = q && q.gemini && q.gemini.weekly ? q.gemini.weekly.remainingPct : null;
    v5hEl.textContent = p5 !== null && p5 !== undefined ? Number(p5).toFixed(1) + '%' : '--%';
    v5hEl.className = 'xj-v5h ' + pctClass(p5);
    vwkEl.textContent = pw !== null && pw !== undefined ? Number(pw).toFixed(1) + '%' : '--%';
    vwkEl.className = 'xj-vwk ' + pctClass(pw);
    vtokEl.textContent = state.todayTokensFormatted || (state.tokenUnit === 'en' ? '0toks' : '0词元');
    bubbleTitleEl.textContent = state.bubbleTitle || 'Gemini 5h / 周额度';
    bubbleStatsEl.textContent = '5小时 ' + v5hEl.textContent + ' · 本周 ' + vwkEl.textContent + ' · 今日 ' + vtokEl.textContent;
    bubbleNoteEl.textContent = state.bubbleNote || '';
    bubbleNoteEl.style.display = state.bubbleNote ? 'block' : 'none';
    if (state.bubbleImgId) {
      var imgUrl = apiUrl('/xiaojiang/bubble-img?id=' + encodeURIComponent(state.bubbleImgId));
      if (bubbleImgEl.getAttribute('data-src') !== imgUrl) {
        bubbleImgEl.setAttribute('data-src', imgUrl);
        bubbleImgEl.src = imgUrl;
      }
      bubbleImgEl.style.display = 'block';
    } else {
      bubbleImgEl.style.display = 'none';
    }
    bubbleEl.classList.toggle('is-open', Boolean(state.bubbleOn && state.bubbleOpen));
  }

  function resolveElement(raw) {
    var s = String(raw || '').trim();
    if (!s || NON_GEMINI_RE.test(s)) return null;
    var lower = s.toLowerCase();
    for (var i = 0; i < ELEMENTS.length; i += 1) {
      if (lower.indexOf(ELEMENTS[i].key) >= 0) return ELEMENTS[i];
    }
    return null;
  }

  function readSelectorModel() {
    var btns = document.querySelectorAll('button, [role="button"]');
    for (var i = 0; i < btns.length; i += 1) {
      var b = btns[i];
      if (!b || root.contains(b) || menu.contains(b)) continue;
      var txt = String(b.textContent || '').trim();
      if (!txt || txt.length > 64) continue;
      if (/\\bgemini\\b/i.test(txt) || ORCH_RE.test(txt) || resolveElement(txt)) return txt;
    }
    return '';
  }

  function pollActiveModel(cid) {
    if (!cid || Date.now() - state.sessionPollAt < 2500) return;
    state.sessionPollAt = Date.now();
    apiJson('/xiaojiang/active-model.json?cid=' + encodeURIComponent(cid)).then(function (d) {
      if (state.disposed || !d || !d.found) return;
      state.sessionCid = cid;
      state.sessionModel = d.phase === 'work' && d.workModel ? d.workModel : (d.planModel || d.model || '');
      state.sessionPhase = d.phase || '';
      updateHairpin();
    });
  }

  function updateHairpin() {
    if (!state.modelHairpin) { hairpinEl.classList.add('is-hidden'); return; }
    var selModel = readSelectorModel();
    var m = CID_RE.exec(String(window.location && window.location.pathname || ''));
    var cid = m ? m[1] : '';
    var rawModel = selModel;
    if (ORCH_RE.test(selModel) && cid) {
      pollActiveModel(cid);
      if (state.sessionCid === cid && state.sessionModel && resolveElement(state.sessionModel)) {
        rawModel = state.sessionModel;
      }
    }
    var el = resolveElement(rawModel);
    if (!el) { hairpinEl.classList.add('is-hidden'); return; }
    var rid = activeRoleId();
    var a = ANCHORS[rid] || ANCHORS._fallback;
    var leftPct = state.edgeLeft ? (100 - a.left - 34) : a.left;
    hairpinEl.style.left = leftPct + '%';
    hairpinEl.style.top = a.top + '%';
    hairpinEl.style.transform = 'rotate(' + (state.edgeLeft ? -a.rotate : a.rotate) + 'deg) scale(' + a.scale + ')';
    hairpinEl.innerHTML =
      '<svg viewBox="0 0 80 44" width="44" height="24" xmlns="http://www.w3.org/2000/svg">' +
        '<rect x="2" y="4" width="76" height="36" rx="18" fill="' + el.c1 + '" stroke="' + el.stroke + '" stroke-width="2.6"/>' +
        '<rect x="4" y="6" width="72" height="14" rx="7" fill="rgba(255,255,255,0.28)"/>' +
        '<text x="22" y="20" text-anchor="middle" fill="' + el.fg + '" font-size="11" font-weight="800" font-family="Google Sans Flex,system-ui,sans-serif">' + el.number + '</text>' +
        '<text x="52" y="30" text-anchor="middle" fill="' + el.fg + '" font-size="22" font-weight="900" font-family="Google Sans Flex,system-ui,sans-serif">' + el.symbol + '</text>' +
      '</svg>';
    hairpinEl.classList.remove('is-hidden');
  }

  function setExpr(next, ms) {
    if (state.exprTimer) { clearTimeout(state.exprTimer); state.exprTimer = 0; }
    state.expr = next;
    renderSprite();
    if (ms > 0) {
      state.exprTimer = setTimeout(function () {
        state.exprTimer = 0;
        state.expr = state.workState;
        renderSprite();
      }, ms);
    }
  }

  function onTapExpression() {
    var now = Date.now();
    state.tapTimes = state.tapTimes.filter(function (t) { return now - t <= 1500; });
    state.tapTimes.push(now);
    if (state.tapTimes.length >= 3) {
      state.tapTimes = [];
      setExpr('grin', 2500);
    } else {
      setExpr('xd', 1200);
    }
  }

  function playSound(kind) {
    if (!state.sound) return;
    try {
      var a = new Audio(apiUrl('/xiaojiang/sound/' + (kind === 'release' ? 'release' : 'press') + '.mp3'));
      a.volume = Math.max(0, Math.min(1, Number(state.vol) || 0.9));
      a.play().catch(function () {});
    } catch (_) {}
  }

  function findQuotaSvc() {
    if (state.cachedQuotaSvc && typeof state.cachedQuotaSvc.retrieveUserQuotaSummary === 'function') return state.cachedQuotaSvc;
    var els = [
      document.querySelector('[aria-label="Message input"]'),
      document.querySelector('a[href="/customizations"]'),
      document.getElementById('root') && document.getElementById('root').firstElementChild,
      document.body && document.body.firstElementChild,
    ].filter(Boolean);
    for (var i = 0; i < els.length; i += 1) {
      var el = els[i];
      var fk = Object.keys(el).filter(function (k) { return k.indexOf('__reactFiber$') === 0; })[0];
      if (!fk) continue;
      for (var n = el[fk]; n; n = n.return) {
        if (n.tag === 10 && n.memoizedProps && n.memoizedProps.value) {
          var v = n.memoizedProps.value;
          if (v && v.core && v.core.cloudCodeService && typeof v.core.cloudCodeService.retrieveUserQuotaSummary === 'function') {
            state.cachedQuotaSvc = v.core.cloudCodeService;
            return state.cachedQuotaSvc;
          }
          if (v && typeof v.retrieveUserQuotaSummary === 'function') {
            state.cachedQuotaSvc = v;
            return state.cachedQuotaSvc;
          }
        }
      }
    }
    return null;
  }

  async function syncRendererQuota(forceRefresh) {
    try {
      var svc = findQuotaSvc();
      if (!svc) return false;
      var q = await svc.retrieveUserQuotaSummary(Boolean(forceRefresh));
      var groups = q && q.response && q.response.groups;
      if (!Array.isArray(groups) || !groups.length) return false;
      await apiFetch('/xiaojiang/quota-push.json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groups: groups }),
      });
      return true;
    } catch (_) {
      state.cachedQuotaSvc = null;
      return false;
    }
  }

  async function refreshBalance(opts) {
    var forceRefresh = Boolean(opts && opts.forceRefresh);
    var rendererSynced = Boolean(opts && opts.rendererSynced);
    var qs = forceRefresh ? ('?forceRefresh=1' + (rendererSynced ? '&rendererSynced=1' : '')) : '';
    var d = await apiJson('/xiaojiang/balance.json' + qs);
    if (state.disposed || !d || !d.ok) return;
    if (d.antigravityQuota) state.quota = d.antigravityQuota;
    if (d.tokenUnit) state.tokenUnit = d.tokenUnit;
    if (d.todayTokensFormatted) state.todayTokensFormatted = d.todayTokensFormatted;
    if (d.selectedRole) state.selectedRole = d.selectedRole;
    if (Number.isFinite(Number(d.clickRefreshCooldownSec))) state.clickRefreshCooldownSec = Number(d.clickRefreshCooldownSec);
    renderStats();
    renderSprite();
  }

  async function triggerClickQuotaRefresh() {
    var rawCd = Number(state.clickRefreshCooldownSec);
    var cdMs = (Number.isFinite(rawCd) ? Math.max(0, Math.min(300, rawCd)) : 15) * 1000;
    if (cdMs > 0 && Date.now() - state.lastClickRefreshAt < cdMs) return false;
    state.lastClickRefreshAt = Date.now();
    var synced = await syncRendererQuota(true);
    await refreshBalance({ forceRefresh: true, rendererSynced: synced });
    return true;
  }

  function applyPilotStatus(ps) {
    if (!ps || typeof ps !== 'object') return;
    var active = Boolean(ps.active && (Number(ps.activeCount) || 0) > 0);
    state.overrideRoleId = (active && state.linkedSkinAutoSwitch && state.selectedRole === 'default') ? 'cat_ride_jiang' : null;
    renderSprite();
  }

  async function loadAll() {
    var res = await Promise.all([
      apiJson('/xiaojiang/config.json'),
      apiJson('/xiaojiang/roles.json'),
      apiJson('/xiaojiang/size.json'),
      apiJson('/xiaojiang/bubble.json'),
      apiJson('/xiaojiang/bubble-imgs.json'),
      apiJson('/xiaojiang/audio.json'),
      apiJson('/xiaojiang/pilot-status.json'),
      apiJson('/xiaojiang/balance.json'),
    ]);
    if (state.disposed) return;
    if (res[0] && res[0].settings) {
      var s = res[0].settings;
      state.linkedSkinAutoSwitch = s.linkedSkinAutoSwitch !== false;
      state.modelHairpin = s.modelHairpin !== false;
      state.clickRefreshCooldownSec = Number.isFinite(Number(s.clickRefreshCooldownSec)) ? Number(s.clickRefreshCooldownSec) : 15;
      if (s.tokenUnit) state.tokenUnit = s.tokenUnit;
    }
    if (res[1] && res[1].roles) { state.roles = res[1].roles; state.selectedRole = res[1].selectedRole || 'default'; }
    if (res[2]) {
      state.scale = Number(res[2].scale) || 1;
      state.sound = res[2].sound !== false;
      state.vol = Number.isFinite(Number(res[2].vol)) ? Number(res[2].vol) : 0.9;
      state.soundSet = res[2].soundSet || 'default';
      state.bubbleOn = res[2].bubbleOn !== false;
    }
    if (res[3]) {
      state.bubbleTitle = res[3].title || 'Gemini 5h / 周额度';
      state.bubbleNote = res[3].note || '';
      state.bubbleImgId = res[3].imgId || '';
    }
    if (res[4] && Array.isArray(res[4].images)) state.bubbleImgs = res[4].images;
    if (res[5]) {
      state.audioPresets = Array.isArray(res[5].presets) ? res[5].presets : [{ id: 'default', name: '默认' }];
      state.audioCustom = Array.isArray(res[5].custom) ? res[5].custom : [];
    }
    if (res[6]) applyPilotStatus(res[6]);
    if (res[7] && res[7].ok) {
      state.quota = res[7].antigravityQuota || null;
      state.todayTokensFormatted = res[7].todayTokensFormatted || '0词元';
    }
    updateEdgeSide();
    renderSprite();
    renderStats();
    if (state.menuOpen) renderMenu();
  }

  function renderMenu() {
    var skinOpts = state.roles.map(function (r) {
      return '<option value="' + r.id + '"' + (r.id === state.selectedRole ? ' selected' : '') + '>' + r.name + '</option>';
    }).join('');
    var soundOpts = state.audioPresets.concat(state.audioCustom).map(function (a) {
      return '<option value="' + a.id + '"' + (a.id === state.soundSet ? ' selected' : '') + '>' + a.name + '</option>';
    }).join('');
    var rect = root.getBoundingClientRect();
    menu.style.right = Math.max(8, (window.innerWidth - rect.right)) + 'px';
    menu.style.bottom = Math.max(12, (window.innerHeight - rect.top + 8)) + 'px';
    menu.innerHTML =
      '<div class="xj-menu-row"><span>立即刷新额度</span><button class="xj-mbtn" data-act="refresh">刷新</button></div>' +
      '<div class="xj-menu-row"><span>显示单位</span><button class="xj-mbtn" data-act="unit">' + (state.tokenUnit === 'en' ? 'K/M/B toks' : '词元') + '</button></div>' +
      '<div class="xj-menu-row"><span>皮肤</span><select class="xj-msel" data-act="skin">' + skinOpts + '</select></div>' +
      '<div class="xj-menu-row"><span>猫骑江联动</span><button class="xj-mbtn" data-act="link">' + (state.linkedSkinAutoSwitch ? '开' : '关') + '</button></div>' +
      '<div class="xj-menu-row"><span>元素发夹</span><button class="xj-mbtn" data-act="hairpin">' + (state.modelHairpin ? '开' : '关') + '</button></div>' +
      '<div class="xj-menu-row"><span>刷新冷却(秒)</span><div class="xj-cd-wrap"><button class="xj-mbtn" data-act="cd-dec">-</button><input class="xj-minp xj-cd-inp" data-act="cd-inp" type="number" min="0" max="300" value="' + state.clickRefreshCooldownSec + '"><button class="xj-mbtn" data-act="cd-inc">+</button></div></div>' +
      '<div class="xj-menu-row"><span>音效</span><button class="xj-mbtn" data-act="sound">' + (state.sound ? '开' : '关') + '</button></div>' +
      '<div class="xj-menu-row"><span>音效选择</span><select class="xj-msel" data-act="soundSet">' + soundOpts + '</select></div>' +
      '<div class="xj-menu-row"><span>气泡显示</span><button class="xj-mbtn" data-act="bubble">' + (state.bubbleOn ? '开' : '关') + '</button></div>';

    var bindBtn = function (sel, fn) {
      var el = menu.querySelector(sel);
      if (el) el.addEventListener('click', fn);
    };
    bindBtn('[data-act="refresh"]', function () { triggerClickQuotaRefresh(); });
    bindBtn('[data-act="unit"]', async function () {
      var next = state.tokenUnit === 'en' ? 'zh' : 'en';
      await apiFetch('/xiaojiang/config.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tokenUnit: next }) });
      await refreshBalance({});
      renderMenu();
    });
    bindBtn('[data-act="link"]', async function () {
      state.linkedSkinAutoSwitch = !state.linkedSkinAutoSwitch;
      await apiFetch('/xiaojiang/config.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ linkedSkinAutoSwitch: state.linkedSkinAutoSwitch }) });
      applyPilotStatus(await apiJson('/xiaojiang/pilot-status.json'));
      renderMenu();
    });
    bindBtn('[data-act="hairpin"]', async function () {
      state.modelHairpin = !state.modelHairpin;
      await apiFetch('/xiaojiang/config.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modelHairpin: state.modelHairpin }) });
      updateHairpin();
      renderMenu();
    });
    var saveCd = async function (v) {
      var n = Math.max(0, Math.min(300, Math.round(Number(v) || 0)));
      state.clickRefreshCooldownSec = n;
      await apiFetch('/xiaojiang/config.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clickRefreshCooldownSec: n }) });
      renderMenu();
    };
    bindBtn('[data-act="cd-dec"]', function () { saveCd(state.clickRefreshCooldownSec - 5); });
    bindBtn('[data-act="cd-inc"]', function () { saveCd(state.clickRefreshCooldownSec + 5); });
    var cdInp = menu.querySelector('[data-act="cd-inp"]');
    if (cdInp) cdInp.addEventListener('change', function () { saveCd(cdInp.value); });
    bindBtn('[data-act="sound"]', async function () {
      state.sound = !state.sound;
      await apiFetch('/xiaojiang/audio.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sound: state.sound }) });
      renderMenu();
    });
    bindBtn('[data-act="bubble"]', async function () {
      state.bubbleOn = !state.bubbleOn;
      await apiFetch('/xiaojiang/size.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bubbleOn: state.bubbleOn }) });
      renderStats();
      renderMenu();
    });
    var skinSel = menu.querySelector('[data-act="skin"]');
    if (skinSel) skinSel.addEventListener('change', async function () {
      state.selectedRole = skinSel.value;
      await apiFetch('/xiaojiang/role-select.json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: state.selectedRole }) });
      applyPilotStatus(await apiJson('/xiaojiang/pilot-status.json'));
      renderSprite();
    });
    var soundSel = menu.querySelector('[data-act="soundSet"]');
    if (soundSel) soundSel.addEventListener('change', async function () {
      state.soundSet = soundSel.value;
      await apiFetch('/xiaojiang/audio.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ soundSet: state.soundSet }) });
      playSound('press');
    });
  }

  function toggleMenu(open) {
    state.menuOpen = open === undefined ? !state.menuOpen : Boolean(open);
    menu.classList.toggle('is-open', state.menuOpen);
    root.classList.toggle('is-menu-open', state.menuOpen);
    if (state.menuOpen) renderMenu();
  }

  // Drag + press-rebound + click handling
  function pressDownVisual() {
    pressVisualStartedAt = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
    pressing = true;
    spriteWrap.style.transform = spriteTransform(true);
  }
  function pressUpVisual() {
    if (!pressing) return;
    var now = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
    if (now - pressVisualStartedAt < PRESS_VISUAL_TAP_MS) {
      spriteWrap.style.transition = 'none';
      spriteWrap.style.transform = spriteTransform(true);
      void spriteWrap.offsetWidth;
      spriteWrap.style.transition = '';
    }
    pressing = false;
    spriteWrap.style.transform = spriteTransform(false);
  }
  var dragging = false, moved = false, startX = 0, startY = 0, origL = 0, origT = 0;
  spriteWrap.addEventListener('pointerdown', function (ev) {
    if (ev.target === gearBtn || ev.button === 2) return;
    dragging = true; moved = false;
    startX = ev.clientX; startY = ev.clientY;
    var r = root.getBoundingClientRect();
    origL = r.left; origT = r.top;
    pressDownVisual();
    playSound('press');
    try { spriteWrap.setPointerCapture(ev.pointerId); } catch (_) {}
  });
  spriteWrap.addEventListener('pointermove', function (ev) {
    if (!dragging) return;
    var dx = ev.clientX - startX;
    var dy = ev.clientY - startY;
    if (Math.abs(dx) + Math.abs(dy) > 5) moved = true;
    if (!moved) return;
    var l = Math.max(6, Math.min(window.innerWidth - 96, origL + dx));
    var t = Math.max(6, Math.min(window.innerHeight - 120, origT + dy));
    root.style.left = l + 'px'; root.style.top = t + 'px';
    root.style.right = 'auto'; root.style.bottom = 'auto';
    state.posX = l; state.posY = t;
    updateEdgeSide();
    updateHairpin();
  });
  spriteWrap.addEventListener('pointerup', function () {
    if (!dragging) return;
    dragging = false;
    pressUpVisual();
    playSound('release');
    if (moved) {
      try { localStorage.setItem('xj-pos', JSON.stringify({ x: state.posX, y: state.posY })); } catch (_) {}
    } else {
      onTapExpression();
      state.bubbleOpen = !state.bubbleOpen;
      renderStats();
      triggerClickQuotaRefresh();
    }
  });
  var onPointerAbort = function () {
    dragging = false;
    pressUpVisual();
  };
  spriteWrap.addEventListener('pointercancel', onPointerAbort);
  spriteWrap.addEventListener('lostpointercapture', onPointerAbort);
  spriteWrap.addEventListener('contextmenu', function (ev) {
    ev.preventDefault(); ev.stopPropagation();
    toggleMenu();
  });
  gearBtn.addEventListener('click', function (ev) {
    ev.stopPropagation();
    toggleMenu();
  });
  pillEl.addEventListener('click', function (ev) {
    ev.stopPropagation();
    state.bubbleOpen = !state.bubbleOpen;
    renderStats();
    triggerClickQuotaRefresh();
  });
  var onOutside = function (ev) {
    if (!state.menuOpen) return;
    if (root.contains(ev.target) || menu.contains(ev.target)) return;
    toggleMenu(false);
  };
  document.addEventListener('pointerdown', onOutside, true);
  state.cleanup.push(function () { document.removeEventListener('pointerdown', onOutside, true); });

  var onPanelEvent = function (ev) {
    var detail = ev && ev.detail;
    if (detail && detail.hook === 'onPilotDispatch' && detail.payload) {
      applyPilotStatus(detail.payload);
    }
  };
  window.addEventListener('dsnp:event', onPanelEvent);
  state.cleanup.push(function () { window.removeEventListener('dsnp:event', onPanelEvent); });

  // Initial load & periodic refreshes
  loadAll();
  state.timers.push(setInterval(function () { refreshBalance({}); }, 30000));
  state.timers.push(setInterval(function () {
    apiJson('/xiaojiang/pilot-status.json').then(applyPilotStatus);
  }, 4000));
  state.timers.push(setInterval(updateHairpin, 2500));

  function dispose() {
    if (state.disposed) return;
    state.disposed = true;
    state.healthy = false;
    if (state.exprTimer) { clearTimeout(state.exprTimer); state.exprTimer = 0; }
    for (var i = 0; i < state.timers.length; i += 1) clearInterval(state.timers[i]);
    state.timers = [];
    for (var j = 0; j < state.cleanup.length; j += 1) { try { state.cleanup[j](); } catch (_) {} }
    state.cleanup = [];
    if (root.isConnected) root.remove();
    if (menu.isConnected) menu.remove();
    if (styleEl.isConnected) styleEl.remove();
    try { delete globalThis.__xiaojiangBodyNodes; } catch (_) {}
  }

  globalThis.__xiaojiangOverlay = {
    version: VERSION,
    sig: SIG,
    get healthy() { return state.healthy && root.isConnected; },
    dispose: dispose,
    refresh: triggerClickQuotaRefresh,
    applyPilotStatus: applyPilotStatus,
    getState: function () { return { role: activeRoleId(), expr: state.expr, unit: state.tokenUnit, theme: detectTheme(), cooldown: state.clickRefreshCooldownSec }; },
  };
})(BOOT_PAYLOAD);
`
}

let cachedSig = ''
export function computeOverlayBuildSig({ version = '1.0.0' } = {}) {
  if (cachedSig) return cachedSig
  const hash = crypto.createHash('sha256').update(version).update(buildCoreSource()).digest('hex').slice(0, 16)
  cachedSig = hash
  return hash
}

export function buildEmbeddedWidgetScript({ version = '1.0.0' } = {}) {
  const sig = computeOverlayBuildSig({ version })
  const payload = JSON.stringify({ version, sig, initialRoleId: 'default', apiOrigin: '', apiToken: '' })
  return buildCoreSource().replace('BOOT_PAYLOAD', payload)
}

export function buildGlobalOverlayClientScript({ version = '1.0.0', initialRoleId = 'default', apiOrigin = '', apiToken = '' } = {}) {
  const sig = computeOverlayBuildSig({ version })
  const payload = JSON.stringify({ version, sig, initialRoleId, apiOrigin, apiToken })
  return buildCoreSource().replace('BOOT_PAYLOAD', payload)
}
