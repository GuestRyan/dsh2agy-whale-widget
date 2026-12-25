import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { fileURLToPath } from 'node:url'

const ADAPTER_DIR = path.dirname(fileURLToPath(import.meta.url))
let cachedGoogleSansFlexCss = null

function loadGoogleSansFlexFontFace() {
  if (cachedGoogleSansFlexCss !== null) return cachedGoogleSansFlexCss
  try {
    const fontPath = path.resolve(ADAPTER_DIR, '..', 'assets', 'fonts', 'google-sans-flex-latin-wght-normal.woff2')
    if (fs.existsSync(fontPath)) {
      const b64 = fs.readFileSync(fontPath).toString('base64')
      cachedGoogleSansFlexCss = `@font-face{font-family:"Google Sans Flex";font-style:normal;font-display:swap;font-weight:1 1000;src:url("data:font/woff2;base64,${b64}") format("woff2-variations");}`
      return cachedGoogleSansFlexCss
    }
  } catch {}
  cachedGoogleSansFlexCss = ''
  return ''
}

const OVERLAY_SIG_PLACEHOLDER = '0000000000000000'
function hashOverlayClientTemplate(template) {
  return crypto.createHash('sha256').update(String(template || ''), 'utf8').digest('hex').slice(0, 16)
}

function resolveSourceWidgetJs() {
  const p = path.resolve(ADAPTER_DIR, '..', 'assets', 'whale-widget-core.js')
  if (fs.existsSync(p)) return p
  throw new Error('Unable to locate assets/whale-widget-core.js')
}

function mustReplace(source, target, replacement, label) {
  const normTarget = String(target).replace(/\r\n/g, '\n')
  const idx = source.indexOf(normTarget)
  if (idx < 0) {
    throw new Error(`[whale-client-adapter] Anchor not found: ${label}`)
  }
  return source.slice(0, idx) + String(replacement).replace(/\r\n/g, '\n') + source.slice(idx + normTarget.length)
}

export function buildAdaptedWhaleWidgetBody() {
  const srcPath = resolveSourceWidgetJs()
  let src = fs.readFileSync(srcPath, 'utf8').replace(/\r\n/g, '\n')

  // 1. Expose clean cleanup hook + allow re-init after global toggle dispose, and skip #root composer gate when __DSHW_MOUNT_ANYWHERE__ is set
  src = mustReplace(
    src,
    `if (window.__dshWhaleWidget) return\nwindow.__dshWhaleWidget = true`,
    `if (window.__dshWhaleWidget || (typeof document !== 'undefined' && document.querySelector && document.querySelector('.dshwv-root'))) return\nwindow.__dshWhaleWidget = true`,
    'top guard',
  )

  src = mustReplace(
    src,
    `    if (dshwIsChatRoot(document.getElementById('root'))) { dshwStartOnce(); return true }`,
    `    if (window.__DSHW_MOUNT_ANYWHERE__ || dshwIsChatRoot(document.getElementById('root'))) { dshwStartOnce(); return true }`,
    'dshwTryStart mount anywhere',
  )

  src = mustReplace(
    src,
    `  if (!dshwIsChatRoot(document.getElementById('root'))) {`,
    `  if (!window.__DSHW_MOUNT_ANYWHERE__ && !dshwIsChatRoot(document.getElementById('root'))) {`,
    'initial mount check',
  )

  // Make sure if we skipped waiting, we actually call dshwStartOnce() immediately cleanly!
  src = mustReplace(
    src,
    `      }
    }, 2000)
  }
} catch (err) {}`,
    `      }
    }, 2000)
  } else {
    dshwStartOnce()
  }
} catch (err) {}`,
    'else startOnce branch',
  )

  // 2. Replace heavy documentElement subtree observer in dshwRootGuard with lightweight document.body childList guard
  src = mustReplace(
    src,
    `    dshwRootGuard.observe(document.documentElement, { childList: true, subtree: true })`,
    `    if (document.body) dshwRootGuard.observe(document.body, { childList: true })
    window.__dshwDisposeHooks = window.__dshwDisposeHooks || []
    window.__dshwDisposeHooks.push(function () { try { dshwRootGuard.disconnect() } catch (e) {} })`,
    'dshwRootGuard lightweight observe',
  )

  // 3. Antigravity Gemini 5h / Weekly Quota + strict bubble containment CSS + 3-value bottom pill
  src = mustReplace(
    src,
    `'.dshwv-hint{font-size:calc(var(--dshw-u) * 56);color:#9fb0d9;letter-spacing:.02em;margin-top:calc(var(--dshw-u) * 9);min-height:calc(var(--dshw-u) * 64);line-height:1.15}',`,
    `'.dshwv-hint{font-size:calc(var(--dshw-u) * 56);color:#9fb0d9;letter-spacing:.02em;margin-top:calc(var(--dshw-u) * 9);min-height:calc(var(--dshw-u) * 64);line-height:1.15}',
  '.dshwv-root{height:calc(var(--dshw-base) + 28px) !important}',
  '.dshwv-body{height:var(--dshw-base) !important}',
  '.dshwv-menu-btn{top:calc(var(--dshw-base) * 0.4055 + 4px) !important}',
  '.dshwv-text,.dshwv-text.dshwv-textsafe{left:var(--dshw-vx,44.25%);top:var(--dshw-vy,36%);width:64% !important;height:56% !important;max-width:66% !important;max-height:58% !important;overflow:hidden !important;box-sizing:border-box !important;padding:calc(var(--dshw-u) * 10) calc(var(--dshw-u) * 16) !important;gap:calc(var(--dshw-u) * 10) !important;white-space:nowrap !important}',
  '.dshwv-period{display:none !important}',
  '.dshwv-text .dshwv-label{font-size:calc(var(--dshw-u) * 74) !important;line-height:1.15 !important;font-weight:800 !important;max-width:100% !important;overflow:hidden !important;text-overflow:ellipsis !important;white-space:nowrap !important;color:#536ba9 !important;letter-spacing:0 !important}',
  '.dshwv-text .dshwv-amount,.dshwv-text .dshwv-amount.dshwv-amount-agy{font-size:calc(var(--dshw-u) * 74) !important;line-height:1.15 !important;font-weight:800 !important;max-width:100% !important;overflow:hidden !important;text-overflow:ellipsis !important;white-space:nowrap !important}',
  '.dshwv-text .dshwv-hint{font-size:calc(var(--dshw-u) * 56) !important;line-height:1.15 !important;font-weight:600 !important;margin-top:0 !important;min-height:0 !important;max-width:100% !important;overflow:hidden !important;text-overflow:ellipsis !important;white-space:nowrap !important}',
  '@keyframes dshwvAgySlowBlink{0%,100%{opacity:1}50%{opacity:0.25}}',
  '.dshwv-agy-pill{position:absolute;right:2px;bottom:0;z-index:3;display:inline-flex;align-items:center;gap:8px;padding:3px 10px;border-radius:999px;font-size:10.5px;font-weight:500;line-height:1.35;max-width:245px;overflow:hidden;white-space:nowrap;pointer-events:auto;cursor:pointer;background:rgba(15,23,42,0.82);color:#f8fafc;border:1px solid rgba(255,255,255,0.14);box-shadow:0 3px 10px rgba(0,0,0,0.28);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);transition:transform .15s ease,opacity .15s ease,background .15s ease;font-family:"Google Sans Flex","Noto Sans SC",system-ui,-apple-system,sans-serif;font-variant-numeric:tabular-nums}',
  '.dshwv-agy-pill:hover{background:rgba(30,41,59,0.94)}',
  '.dshwv-root.dshwv-left .dshwv-agy-pill{transform:scaleX(-1)}',
  '.dshwv-agy-pct-green{color:#34d399}',
  '.dshwv-agy-pct-blue{color:#60a5fa}',
  '.dshwv-agy-pct-yellow{color:#fbbf24}',
  '.dshwv-agy-pct-red{color:#f87171}',
  '.dshwv-agy-pct-crit{color:#f87171;animation:dshwvAgySlowBlink 2.2s ease-in-out infinite}',
  '.dshwv-agy-pct-na{color:#94a3b8}',
  '.dshwv-agy-v5h{flex:0 0 auto;font-weight:800}',
  '.dshwv-agy-vwk{flex:0 0 auto;font-weight:450}',
  '.dshwv-agy-vtok{color:#ffffff;font-weight:450;min-width:0;overflow:hidden;text-overflow:ellipsis}',
  '.dshwv-cd-input{width:44px;padding:2px 4px;border-radius:6px;border:1px solid rgba(32,49,112,.38);background:#fff;color:#203170;font-size:12px;text-align:center}',
  'html[data-dshw-theme="dark"] .dshwv-menu{background:rgba(19,19,23,.95);border-color:rgba(255,255,255,.14);box-shadow:0 10px 28px rgba(0,0,0,.48);color-scheme:dark;color:#e6edf3}',
  'html[data-dshw-theme="dark"] .dshwv-menu-row,html[data-dshw-theme="dark"] .dshwv-ver,html[data-dshw-theme="dark"] .dshwv-volpct{color:#e6edf3}',
  'html[data-dshw-theme="dark"] .dshwv-menu-sep{background:rgba(255,255,255,.12)}',
  'html[data-dshw-theme="dark"] .dshwv-range,html[data-dshw-theme="dark"] .dshwv-check,html[data-dshw-theme="dark"] .dshwv-cropzoom,html[data-dshw-theme="dark"] .dshwv-audiosliderrow input[type=range],html[data-dshw-theme="dark"] .dshwv-snapmodes input{accent-color:#60a5fa}',
  'html[data-dshw-theme="dark"] .dshwv-number,html[data-dshw-theme="dark"] .dshwv-cd-input,html[data-dshw-theme="dark"] .dshwv-audionameinput,html[data-dshw-theme="dark"] .dshwv-audioselect,html[data-dshw-theme="dark"] .dshwv-slotbtn,html[data-dshw-theme="dark"] .dshwv-cropnum,html[data-dshw-theme="dark"] .dshwv-cropname,html[data-dshw-theme="dark"] .dshwv-gifname,html[data-dshw-theme="dark"] .dshwv-snapnum,html[data-dshw-theme="dark"] .dshwv-bubkind,html[data-dshw-theme="dark"] .dshwv-rgbhead,html[data-dshw-theme="dark"] .dshwv-fontinp,html[data-dshw-theme="dark"] .dshwv-feinp,html[data-dshw-theme="dark"] .dshwv-fenum,html[data-dshw-theme="dark"] .dshwv-fetext,html[data-dshw-theme="dark"] .dshwv-fecode,html[data-dshw-theme="dark"] .dshwv-audiosliderrow input[type=number]{background:rgba(255,255,255,.07);border-color:rgba(255,255,255,.16);color:#e6edf3}',
  'html[data-dshw-theme="dark"] .dshwv-sound,html[data-dshw-theme="dark"] .dshwv-rolebtn,html[data-dshw-theme="dark"] .dshwv-audiobtn,html[data-dshw-theme="dark"] .dshwv-audiosmallimport,html[data-dshw-theme="dark"] .dshwv-about-btn,html[data-dshw-theme="dark"] .dshwv-resimp,html[data-dshw-theme="dark"] .dshwv-cropflip,html[data-dshw-theme="dark"] .dshwv-cropbtn-no,html[data-dshw-theme="dark"] .dshwv-snapbtn-no,html[data-dshw-theme="dark"] .dshwv-feslot,html[data-dshw-theme="dark"] .dshwv-fechip{background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.16);color:#e6edf3}',
  'html[data-dshw-theme="dark"] .dshwv-sound:hover,html[data-dshw-theme="dark"] .dshwv-rolebtn:hover,html[data-dshw-theme="dark"] .dshwv-audiobtn:hover,html[data-dshw-theme="dark"] .dshwv-audiosmallimport:hover,html[data-dshw-theme="dark"] .dshwv-about-btn:hover,html[data-dshw-theme="dark"] .dshwv-resimp:hover,html[data-dshw-theme="dark"] .dshwv-cropflip:hover,html[data-dshw-theme="dark"] .dshwv-cropbtn-no:hover,html[data-dshw-theme="dark"] .dshwv-snapbtn-no:hover,html[data-dshw-theme="dark"] .dshwv-feslot:hover{background:rgba(255,255,255,.15)}',
  'html[data-dshw-theme="dark"] .dshwv-roleimport,html[data-dshw-theme="dark"] .dshwv-audioimport,html[data-dshw-theme="dark"] .dshwv-cropbtn-ok,html[data-dshw-theme="dark"] .dshwv-snapbtn-ok,html[data-dshw-theme="dark"] .dshwv-cropflip-on,html[data-dshw-theme="dark"] .dshwv-feslot.dshwv-feslot-on,html[data-dshw-theme="dark"] .dshwv-fechip.dshwv-fechip-on{background:#2f71e3;border-color:#2f71e3;color:#ffffff}',
  'html[data-dshw-theme="dark"] .dshwv-rolelist,html[data-dshw-theme="dark"] .dshwv-audiolist,html[data-dshw-theme="dark"] .dshwv-slotlist,html[data-dshw-theme="dark"] .dshwv-rgbmenu{background:#18181d;border-color:rgba(255,255,255,.14);color-scheme:dark;box-shadow:0 10px 28px rgba(0,0,0,.5)}',
  'html[data-dshw-theme="dark"] .dshwv-roleitem,html[data-dshw-theme="dark"] .dshwv-audioitem,html[data-dshw-theme="dark"] .dshwv-rgbopt,html[data-dshw-theme="dark"] .dshwv-fname{color:#e6edf3}',
  'html[data-dshw-theme="dark"] .dshwv-roleitem:hover,html[data-dshw-theme="dark"] .dshwv-audioitem:hover,html[data-dshw-theme="dark"] .dshwv-rgbopt:hover,html[data-dshw-theme="dark"] .dshwv-frow:hover,html[data-dshw-theme="dark"] .dshwv-resrow:hover{background:rgba(255,255,255,.08)}',
  'html[data-dshw-theme="dark"] .dshwv-roleitem.dshwv-roleitem-cur,html[data-dshw-theme="dark"] .dshwv-audioitem.dshwv-audioitem-cur,html[data-dshw-theme="dark"] .dshwv-rgbopt.dshwv-rgbcur,html[data-dshw-theme="dark"] .dshwv-frow-on{background:rgba(96,165,250,.2)}',
  'html[data-dshw-theme="dark"] .dshwv-rolethumb,html[data-dshw-theme="dark"] .dshwv-audiothumb,html[data-dshw-theme="dark"] .dshwv-resthum,html[data-dshw-theme="dark"] .dshwv-resicon{background:#23232a;border-color:rgba(255,255,255,.12)}',
  'html[data-dshw-theme="dark"] .dshwv-audiomask,html[data-dshw-theme="dark"] .dshwv-cropmask,html[data-dshw-theme="dark"] .dshwv-gifmask,html[data-dshw-theme="dark"] .dshwv-confirmmask,html[data-dshw-theme="dark"] .dshwv-snapmask,html[data-dshw-theme="dark"] .dshwv-bubmask,html[data-dshw-theme="dark"] .dshwv-framemask,html[data-dshw-theme="dark"] .dshwv-usage-mask,html[data-dshw-theme="dark"] .dshwv-resmask{color-scheme:dark;background:rgba(0,0,0,.64)}',
  'html[data-dshw-theme="dark"] .dshwv-audiowin,html[data-dshw-theme="dark"] .dshwv-cropwin,html[data-dshw-theme="dark"] .dshwv-gifwin,html[data-dshw-theme="dark"] .dshwv-confirmwin,html[data-dshw-theme="dark"] .dshwv-snapwin,html[data-dshw-theme="dark"] .dshwv-bubcard,html[data-dshw-theme="dark"] .dshwv-framecard,html[data-dshw-theme="dark"] .dshwv-usage-card,html[data-dshw-theme="dark"] .dshwv-rescard{background:#131317;border:1px solid rgba(255,255,255,.12);color:#e6edf3;box-shadow:0 16px 40px rgba(0,0,0,.55)}',
  'html[data-dshw-theme="dark"] .dshwv-audiotitle,html[data-dshw-theme="dark"] .dshwv-audiorow,html[data-dshw-theme="dark"] .dshwv-audiotime,html[data-dshw-theme="dark"] .dshwv-zoomlabel,html[data-dshw-theme="dark"] .dshwv-croptitle,html[data-dshw-theme="dark"] .dshwv-croplabel,html[data-dshw-theme="dark"] .dshwv-giftitle,html[data-dshw-theme="dark"] .dshwv-confirmtext,html[data-dshw-theme="dark"] .dshwv-snaptitle,html[data-dshw-theme="dark"] .dshwv-snapmodes label,html[data-dshw-theme="dark"] .dshwv-snapfliprow,html[data-dshw-theme="dark"] .dshwv-bubtitle,html[data-dshw-theme="dark"] .dshwv-fetitle,html[data-dshw-theme="dark"] .dshwv-felab,html[data-dshw-theme="dark"] .dshwv-ferow,html[data-dshw-theme="dark"] .dshwv-usage-wintitle,html[data-dshw-theme="dark"] .dshwv-reshead .dshwv-restitle,html[data-dshw-theme="dark"] .dshwv-rescat,html[data-dshw-theme="dark"] .dshwv-resnm,html[data-dshw-theme="dark"] .dshwv-about{color:#e6edf3}',
  'html[data-dshw-theme="dark"] .dshwv-bubrow,html[data-dshw-theme="dark"] .dshwv-bubchip,html[data-dshw-theme="dark"] .dshwv-cropbox,html[data-dshw-theme="dark"] .dshwv-gifpreview,html[data-dshw-theme="dark"] .dshwv-audiocropcanvas,html[data-dshw-theme="dark"] .dshwv-snappreview,html[data-dshw-theme="dark"] .dshwv-festagebox,html[data-dshw-theme="dark"] .dshwv-fcard{background:#1b1b22;border-color:rgba(255,255,255,.16);color:#e6edf3}',
  'html[data-dshw-theme="dark"] .dshwv-fcardname,html[data-dshw-theme="dark"] .dshwv-about-flash{background:#1c1c24;color:#e6edf3;border-color:rgba(255,255,255,.16)}',
  'html[data-dshw-theme="dark"] .dshwv-about-sec,html[data-dshw-theme="dark"] .dshwv-about-hr,html[data-dshw-theme="dark"] .dshwv-bubsec,html[data-dshw-theme="dark"] .dshwv-usage-wintitle{border-color:rgba(255,255,255,.12)}',
  'html[data-dshw-theme="dark"] .dshwv-about-sec:hover,html[data-dshw-theme="dark"] .dshwv-about-copyable:hover,html[data-dshw-theme="dark"] .dshwv-about-actrow:hover,html[data-dshw-theme="dark"] .dshwv-resclose:hover{background:rgba(255,255,255,.08);color:#fff}',
  'html[data-dshw-theme="dark"] .dshwv-about-refresh,html[data-dshw-theme="dark"] .dshwv-about-iconbtn,html[data-dshw-theme="dark"] .dshwv-resclose,html[data-dshw-theme="dark"] .dshwv-ficonbtn{color:#cbd5e1}',
  'html[data-dshw-theme="dark"] .dshwv-about-badge,html[data-dshw-theme="dark"] .dshwv-about-btn-main{background:rgba(255,255,255,.1);color:#e6edf3}',
  'html[data-dshw-theme="dark"] .dshwv-rescat::after{background:rgba(255,255,255,.12)}',
  'html[data-dshw-theme="dark"] .dshwv-resmeta,html[data-dshw-theme="dark"] .dshwv-resempty,html[data-dshw-theme="dark"] .dshwv-bubsec,html[data-dshw-theme="dark"] .dshwv-gifhint,html[data-dshw-theme="dark"] .dshwv-fenote,html[data-dshw-theme="dark"] .dshwv-snapunit,html[data-dshw-theme="dark"] .dshwv-audiopreset{color:#94a3b8}',
  'html[data-dshw-theme="dark"] .dshwv-restag{background:#2f71e3;color:#fff}',
  'html[data-dshw-theme="dark"] .dshwv-restag-built{background:rgba(255,255,255,.16);color:#cbd5e1}',
  'html[data-dshw-theme="dark"] .dshwv-snapoff{background:rgba(19,19,23,.88);color:#94a3b8}',
  'html[data-dshw-theme="dark"] .dshwv-about::-webkit-scrollbar-thumb{background:rgba(255,255,255,.2)}',
  'html[data-dshw-theme="dark"] .dshwv-about::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.34)}',
  '.dshwv-hairpin-layer{position:absolute;right:0;bottom:0;width:59.45%;height:59.45%;pointer-events:none;z-index:2;overflow:visible}',
  '.dshwv-hairpin{position:absolute;width:44%;min-width:48px;aspect-ratio:96/44;pointer-events:none;transform-origin:center;opacity:0;transition:opacity .18s cubic-bezier(.23,1,.32,1),transform .22s cubic-bezier(.23,1,.32,1);filter:drop-shadow(0 2px 3px rgba(15,23,42,.42))}',
  '.dshwv-hairpin.is-visible{opacity:1}',
  '.dshwv-hairpin svg{display:block;width:100%;height:100%;overflow:visible}',
  '.dshwv-root.dshwv-left .dshwv-hairpin-text{transform-box:fill-box;transform-origin:center;transform:scaleX(-1)}',
  '.dshwv-root.dshwv-role-cat .dshwv-img{height:79.27% !important}',
  '.dshwv-root.dshwv-role-cat .dshwv-hairpin-layer{height:79.27% !important}',
  '.dshwv-root.dshwv-role-cat .dshwv-menu-btn{top:calc(var(--dshw-base) * 0.2073 + 4px) !important}',
  '.dshwv-root.dshwv-role-cat .dshwv-pop{top:calc(var(--dshw-base) * -0.14) !important}',
  '@media (prefers-reduced-motion: reduce){.dshwv-hairpin{transition:none}}',`,
    'agy CSS styles',
  )

  // 4. Patch initial role URL, version label prefix ('v' or 'V'), and clean 3-line initial DOM defaults
  src = mustReplace(
    src,
    `  var initRoleId = localStorage.getItem('dshw-role') || ''`,
    `  var initRoleId = window.__DSHW_INITIAL_ROLE_ID__ || localStorage.getItem('dshw-role') || ''`,
    'initRoleId initialRole',
  )

  src = mustReplace(
    src,
    `img.alt = 'DeepSeek 余额'`,
    `img.alt = 'Gemini 5小时 / 本周额度'`,
    'img alt',
  )

  src = mustReplace(
    src,
    `    lastVersionLabel = (s.charAt(0) === 'v' ? s : 'v' + s)`,
    `    lastVersionLabel = ((s.charAt(0) === 'v' || s.charAt(0) === 'V') ? s : 'v' + s)`,
    'setVersionLabel v/V prefix',
  )

  src = mustReplace(
    src,
    `var labelEl = document.createElement('div')
labelEl.className = 'dshwv-label'
labelEl.textContent = 'DeepSeek 余额'
var amountEl = document.createElement('div')
amountEl.className = 'dshwv-amount'
var hintEl = document.createElement('div')
hintEl.className = 'dshwv-hint'`,
    `var labelEl = document.createElement('div')
labelEl.className = 'dshwv-label'
labelEl.textContent = '5小时 --%'
var amountEl = document.createElement('div')
amountEl.className = 'dshwv-amount dshwv-amount-agy'
amountEl.textContent = '本周 --%'
var hintEl = document.createElement('div')
hintEl.className = 'dshwv-hint'
hintEl.textContent = '今日 0词元'`,
    'initial 3-line textBox elements',
  )

  src = mustReplace(
    src,
    `  status: 'loading',`,
    `  antigravityMode: true,
  antigravityQuota: null,
  todayTokens: 0,
  todayTokensFormatted: '0词元',
  tokenUnit: 'zh',
  linkedSkinAutoSwitch: true,
  modelHairpin: true,
  clickRefreshCooldownSec: 15,
  todayEstimatedCostUsd: null,
  status: 'loading',`,
    'state antigravity defaults',
  )

  src = mustReplace(
    src,
    `function restoreBubbleLines() {
  if (bubbleSwapTimer) { clearTimeout(bubbleSwapTimer); bubbleSwapTimer = null }
  if (hintFadeTimer) { clearTimeout(hintFadeTimer); hintFadeTimer = null }
  if (gifFadeTimer) { clearTimeout(gifFadeTimer); gifFadeTimer = null }
  lastHintText = null
  textBox.style.transition = ''
  textBox.style.opacity = ''
  gifEl.style.display = 'none'
  gifEl.style.opacity = ''
  // 必须重置三行文字的 opacity/transition：若上次 setHint 淡出动画被中断
  // （restoreBubbleLines 清了 hintFadeTimer），opacity 会卡在 '0'，
  // 后续 setHint 首次直写分支不碰 opacity → 今日已用整行透明消失。
  labelEl.style.display = ''
  labelEl.className = 'dshwv-label'
  labelEl.textContent = 'DeepSeek 余额'
  labelEl.style.color = ''
  labelEl.style.opacity = ''
  amountEl.style.display = ''
  amountEl.className = 'dshwv-amount'
  amountEl.style.color = ''
  amountEl.style.opacity = ''
  hintEl.style.display = ''
  hintEl.className = 'dshwv-hint'
  hintEl.style.color = ''
  hintEl.style.opacity = ''
  render()
}`,
    `function dshwIsAgyMode() {
  return !!(state.antigravityMode || (state.antigravityQuota && state.antigravityQuota.ok) || state.currency === '%')
}
function dshwAgyDefaultTok() {
  return state.tokenUnit === 'en' ? '0toks' : '0词元'
}
function dshwAgyQuotaNums() {
  var q = state.antigravityQuota
  var h5 = (q && q.gemini && q.gemini.h5 && isFinite(Number(q.gemini.h5.remainingPct)))
    ? Number(q.gemini.h5.remainingPct)
    : (state.balance !== null && state.balance !== undefined && isFinite(Number(state.balance)) && state.currency === '%' ? Number(state.balance) : null)
  var wk = (q && q.gemini && q.gemini.weekly && isFinite(Number(q.gemini.weekly.remainingPct)))
    ? Number(q.gemini.weekly.remainingPct)
    : (state.bonusBalance !== null && state.bonusBalance !== undefined && isFinite(Number(state.bonusBalance)) && state.currency === '%' ? Number(state.bonusBalance) : null)
  var tok = (typeof state.todayTokensFormatted === 'string' && state.todayTokensFormatted.trim()) ? state.todayTokensFormatted.trim() : dshwAgyDefaultTok()
  return { h5: h5, wk: wk, tok: tok }
}
function dshwAgyLines() {
  var nums = dshwAgyQuotaNums()
  var h5Text = nums.h5 !== null ? ('5小时 ' + nums.h5.toFixed(1) + '%') : '5小时 --%'
  var wkText = nums.wk !== null ? ('本周 ' + nums.wk.toFixed(1) + '%') : '本周 --%'
  var hintText = '今日 ' + nums.tok
  return { line1: h5Text, line2: wkText, line3: hintText, nums: nums }
}
function restoreBubbleLines() {
  if (bubbleSwapTimer) { clearTimeout(bubbleSwapTimer); bubbleSwapTimer = null }
  if (hintFadeTimer) { clearTimeout(hintFadeTimer); hintFadeTimer = null }
  if (gifFadeTimer) { clearTimeout(gifFadeTimer); gifFadeTimer = null }
  try { bubbleClearModuleRows() } catch (err) {}
  lastHintText = null
  textBox.style.transition = ''
  textBox.style.opacity = ''
  gifEl.style.display = 'none'
  gifEl.style.opacity = ''
  var agy = dshwAgyLines()
  labelEl.style.display = ''
  labelEl.className = 'dshwv-label'
  labelEl.textContent = dshwIsAgyMode() ? agy.line1 : 'Gemini 5小时 / 本周额度'
  labelEl.style.color = ''
  labelEl.style.opacity = ''
  amountEl.style.display = ''
  amountEl.className = dshwIsAgyMode() ? 'dshwv-amount dshwv-amount-agy' : 'dshwv-amount'
  amountEl.style.color = ''
  amountEl.style.opacity = ''
  hintEl.style.display = ''
  hintEl.className = 'dshwv-hint'
  hintEl.style.color = ''
  hintEl.style.opacity = ''
  render()
}`,
    'restoreBubbleLines + agy helpers',
  )

  src = mustReplace(
    src,
    `function applyBubbleTextFrame(frame) {
  try {
    if (!textBox || !textBox.style) return
    var st = frameTextStyleOf(frame)`,
    `function applyBubbleTextFrame(frame) {
  try {
    if (!textBox || !textBox.style) return
    if (dshwIsAgyMode()) {
      textBox.style.left = ''
      textBox.style.top = ''
      textBox.style.width = ''
      textBox.style.height = ''
      try { textBox.classList.remove('dshwv-textsafe') } catch (err) {}
      return
    }
    var st = frameTextStyleOf(frame)`,
    'applyBubbleTextFrame oval containment',
  )

  src = mustReplace(
    src,
    `root.appendChild(menuBtn)\ndshwBodyAppend(root)`,
    `var agyPillEl = document.createElement('button')
agyPillEl.type = 'button'
agyPillEl.className = 'dshwv-agy-pill'
agyPillEl.title = '5小时额度: --%\\n本周额度: --%\\n今日已用: 0词元\\n估算参考: $0.00'
agyPillEl.innerHTML = '<span class="dshwv-agy-v5h">--%</span><span class="dshwv-agy-vwk">--%</span><span class="dshwv-agy-vtok">0词元</span>'
agyPillEl.addEventListener('click', function (e) {
  e.stopPropagation()
  try {
    if (typeof dshwTriggerClickQuotaRefresh === 'function') dshwTriggerClickQuotaRefresh()
  } catch (err) {}
  try {
    if (bubbleShown) hideBubble()
    else showBubble()
  } catch (err) {}
})
function dshwQuotaPctClass(pct) {
  if (typeof pct !== 'number' || !isFinite(pct)) return 'dshwv-agy-pct-na'
  if (pct > 75) return 'dshwv-agy-pct-green'
  if (pct > 50) return 'dshwv-agy-pct-blue'
  if (pct > 25) return 'dshwv-agy-pct-yellow'
  if (pct > 5) return 'dshwv-agy-pct-red'
  return 'dshwv-agy-pct-crit'
}
function dshwUpdateAgyPill() {
  try {
    var q = state.antigravityQuota
    var v5hEl = agyPillEl.querySelector('.dshwv-agy-v5h')
    var vwkEl = agyPillEl.querySelector('.dshwv-agy-vwk')
    var vtokEl = agyPillEl.querySelector('.dshwv-agy-vtok')
    if (!v5hEl || !vwkEl || !vtokEl) return
    var agy = dshwAgyLines()
    var nums = agy.nums
    var h5Pill = nums.h5 !== null ? (nums.h5.toFixed(1).replace(/\\.0$/, '') + '%') : '--%'
    var wkPill = nums.wk !== null ? (nums.wk.toFixed(1).replace(/\\.0$/, '') + '%') : '--%'
    v5hEl.textContent = h5Pill
    v5hEl.className = 'dshwv-agy-v5h ' + dshwQuotaPctClass(nums.h5)
    vwkEl.textContent = wkPill
    vwkEl.className = 'dshwv-agy-vwk ' + dshwQuotaPctClass(nums.wk)
    vtokEl.textContent = nums.tok
    agyPillEl.setAttribute('data-tone', (q && q.tone) || (nums.h5 !== null ? 'ok' : 'warning'))
    var h5Tip = (q && q.gemini && q.gemini.h5)
      ? (q.gemini.h5.remainingPct + '% (' + q.gemini.h5.countdown + '后重置)')
      : (nums.h5 !== null ? (nums.h5.toFixed(1) + '%') : '--%')
    var wkTip = (q && q.gemini && q.gemini.weekly)
      ? (q.gemini.weekly.remainingPct + '% (' + q.gemini.weekly.countdown + '后重置)')
      : (nums.wk !== null ? (nums.wk.toFixed(1) + '%') : '--%')
    var costVal = (state.todayEstimatedCostUsd !== null && state.todayEstimatedCostUsd !== undefined && isFinite(Number(state.todayEstimatedCostUsd)))
      ? Number(state.todayEstimatedCostUsd)
      : (q && isFinite(Number(q.todayEstimatedCostUsd)) ? Number(q.todayEstimatedCostUsd) : 0)
    var costStr = '$' + costVal.toFixed(costVal > 0 && costVal < 0.01 ? 4 : 2)
    var tip = [
      '5小时额度: ' + h5Tip,
      '本周额度: ' + wkTip,
      '今日已用: ' + nums.tok,
      '估算参考: ' + costStr,
    ].join('\\n')
    agyPillEl.title = tip
  } catch (err) {}
}
root.appendChild(agyPillEl)
root.appendChild(menuBtn)
dshwBodyAppend(root)`,
    'mount agyPillEl',
  )

  // 5. Enforce clean 3-line Antigravity view across bubbleRowsTo, bubbleRenderModules, animateAmount, render, refresh
  src = mustReplace(
    src,
    `function bubbleRowsTo(parentEl, mods) {
  if (!parentEl || !Array.isArray(mods)) return`,
    `function bubbleRowsTo(parentEl, mods) {
  if (parentEl === textBox && dshwIsAgyMode()) {
    restoreBubbleLines()
    return
  }
  if (!parentEl || !Array.isArray(mods)) return`,
    'bubbleRowsTo agy guard',
  )

  src = mustReplace(
    src,
    `function bubbleRenderModules(mods) {
  try {
    // v761（#161 C5）：等待交互泡泡（kind:'wait'）从布场景到渲染都是同步完成的，所以真正的`,
    `function bubbleRenderModules(mods) {
  try {
    if (dshwIsAgyMode()) {
      restoreBubbleLines()
      return
    }
    // v761（#161 C5）：等待交互泡泡（kind:'wait'）从布场景到渲染都是同步完成的，所以真正的`,
    'bubbleRenderModules agy guard',
  )

  src = mustReplace(
    src,
    `function animateAmount(from, to, currency, duration) {`,
    `function animateAmount(from, to, currency, duration) {
  if (dshwIsAgyMode()) {
    shown = to
    var agy = dshwAgyLines()
    labelEl.textContent = agy.line1
    amountEl.className = 'dshwv-amount dshwv-amount-agy'
    amountEl.textContent = agy.line2
    hintEl.textContent = agy.line3
    try { dshwUpdateAgyPill() } catch (err) {}
    return
  }`,
    'animateAmount antigravity',
  )

  src = mustReplace(
    src,
    `function render() {
  // 消耗金额泡泡显示期间，余额渲染不覆盖其内容（金额行/标题行/提示行）
  if (costBubbleActive) return
  var amount, hint`,
    `function render() {
  if (costBubbleActive) return
  if (dshwIsAgyMode()) {
    if (bubbleRandomActive && bubbleRandomLines) {
      applyBubbleLines(bubbleRandomLines)
    } else {
      var agy = dshwAgyLines()
      labelEl.style.display = ''
      labelEl.className = 'dshwv-label'
      labelEl.textContent = agy.line1
      amountEl.style.display = ''
      amountEl.className = 'dshwv-amount dshwv-amount-agy'
      amountEl.textContent = agy.line2
      hintEl.style.display = ''
      hintEl.className = 'dshwv-hint'
      setHint(agy.line3)
    }
    try { dshwUpdateAgyPill() } catch (err) {}
    return
  }
  var amount, hint`,
    'render antigravity 3-line view',
  )

  src = mustReplace(
    src,
    `        var nb = Number(data.totalBalance)
        var nc = String(data.currency || 'CNY')
        var changed = state.balance !== null && (nb !== state.balance || nc !== state.currency)
        var currencyChanged = state.currency !== null && nc !== state.currency
        state.balance = nb
        state.currency = nc
        state.message = ''
        balanceRetryLeft = 2
        state.todayUsage = data.todayUsage !== undefined ? data.todayUsage : null
        state.todayUsageCurrency = data.todayUsageCurrency || data.currency || 'CNY'
        // v781：赠金 / 充值余额（宿主两条路都下发；缺失给 null ⇒ 模块显示 —）
        state.bonusBalance = isFinite(Number(data.bonusBalance)) ? Number(data.bonusBalance) : null
        state.rechargeBalance = isFinite(Number(data.rechargeBalance)) ? Number(data.rechargeBalance) : null
        state.usageLabel = data.usageLabel || '本地估算'
        if (data.stale) state.usageLabel += ' · 余额未刷新'
        state.isPeak = !!data.isPeak
  // v790（用户要求）：菜单底部那行版本小字（宿主下发 versionLabel；老宿主没有就退回 version）
  // v794：宿主现在**成功失败都带** versionLabel ⇒ 余额失败也不会让版号空着
  setVersionLabel(data.versionLabel || data.version)
        state.peakNextChangeAt = isFinite(Number(data.peakNextChangeAt)) ? Number(data.peakNextChangeAt) : null
        state.peakHolidays = Array.isArray(data.peakHolidays) ? data.peakHolidays : null`,
    `        var nb = (data.totalBalance !== null && data.totalBalance !== undefined && isFinite(Number(data.totalBalance))) ? Number(data.totalBalance) : null
        var nc = String(data.currency || '%')
        var changed = state.balance !== null && nb !== null && (nb !== state.balance || nc !== state.currency)
        var currencyChanged = state.currency !== null && nc !== state.currency
        state.antigravityMode = data.mode ? (data.mode === 'antigravity') : true
        state.antigravityQuota = (data.antigravityQuota && data.antigravityQuota.ok) ? data.antigravityQuota : null
        if (data.tokenUnit === 'en' || data.tokenUnit === 'zh') state.tokenUnit = data.tokenUnit
        if (typeof data.linkedSkinAutoSwitch === 'boolean') state.linkedSkinAutoSwitch = data.linkedSkinAutoSwitch
        else if (data.pilotDispatch && typeof data.pilotDispatch.linkedSkinAutoSwitch === 'boolean') state.linkedSkinAutoSwitch = data.pilotDispatch.linkedSkinAutoSwitch
        if (typeof data.modelHairpin === 'boolean') state.modelHairpin = data.modelHairpin
        if (data.clickRefreshCooldownSec !== undefined && typeof dshwNormalizeClickCooldown === 'function') {
          state.clickRefreshCooldownSec = dshwNormalizeClickCooldown(data.clickRefreshCooldownSec)
        }
        state.todayTokens = isFinite(Number(data.todayTokens)) ? Number(data.todayTokens) : 0
        state.todayTokensFormatted = (typeof data.todayTokensFormatted === 'string' && data.todayTokensFormatted.trim()) ? data.todayTokensFormatted.trim() : dshwAgyDefaultTok()
        state.todayEstimatedCostUsd = (data.todayEstimatedCostUsd !== null && data.todayEstimatedCostUsd !== undefined && isFinite(Number(data.todayEstimatedCostUsd))) ? Number(data.todayEstimatedCostUsd) : null
        state.balance = nb
        state.currency = nc
        state.message = ''
        balanceRetryLeft = 2
        state.todayUsage = data.todayUsage !== undefined ? data.todayUsage : null
        state.todayUsageCurrency = data.todayUsageCurrency || data.currency || '%'
        state.bonusBalance = (data.bonusBalance !== null && data.bonusBalance !== undefined && isFinite(Number(data.bonusBalance))) ? Number(data.bonusBalance) : null
        state.rechargeBalance = (data.rechargeBalance !== null && data.rechargeBalance !== undefined && isFinite(Number(data.rechargeBalance))) ? Number(data.rechargeBalance) : null
        state.usageLabel = data.usageLabel || '今日已用'
        state.isPeak = false
        setVersionLabel(data.versionLabel || data.version || 'V0.5.4.3')
        state.peakNextChangeAt = null
        state.peakHolidays = []
        try { if (typeof dshwSyncUnitBtn === 'function') dshwSyncUnitBtn() } catch (err) {}
        try { if (typeof dshwSyncLinkedSkinBtn === 'function') dshwSyncLinkedSkinBtn() } catch (err) {}
        try { if (typeof dshwSyncHairpinBtn === 'function') dshwSyncHairpinBtn() } catch (err) {}
        try { if (typeof dshwSyncClickCooldownUI === 'function') dshwSyncClickCooldownUI() } catch (err) {}
        try { if (typeof dshwSyncHairpin === 'function') dshwSyncHairpin() } catch (err) {}
        // 临时皮肤由带请求序号的 pilot-status 轮询统一协调；余额响应只更新配置，不能用可能过期的 pilotDispatch 覆盖当前状态。`,
    'refresh store antigravityQuota & todayTokensFormatted',
  )

  // 6. Skin Persistence across Restarts (loadRoles + selectRole / applyRole) + default role name '默认'
  src = mustReplace(
    src,
    `roleBtnLabel.textContent = '小鲸鱼'`,
    `roleBtnLabel.textContent = '默认'`,
    'roleBtnLabel default name',
  )

  src = mustReplace(
    src,
    `var currentRole = { id: 'default', name: '小鲸鱼', url: IMG_URL }`,
    `var currentRole = { id: 'default', name: '默认', url: IMG_URL }`,
    'currentRole default name',
  )

  src = mustReplace(
    src,
    `if (currentRole.id === id) applyRole('default', '小鲸鱼', IMG_URL)`,
    `if (currentRole.id === id) applyRole('default', '默认', IMG_URL)`,
    'delRole fallback default name',
  )

  src = mustReplace(
    src,
    `if (currentRole && currentRole.id === id) applyRole('default', '小鲸鱼', IMG_URL)`,
    `if (currentRole && currentRole.id === id) applyRole('default', '默认', IMG_URL)`,
    'resDelRole fallback default name',
  )

  src = mustReplace(
    src,
    `        // 恢复上次选择的角色
        var saved = ''
        try { saved = localStorage.getItem('dshw-role') || '' } catch (err) {}
        var found = null
        for (var i = 0; i < roleList.length; i++) {
          if (roleList[i].id === saved) { found = roleList[i]; break }
        }
        if (found) {
          // 角色仍在：若初始已按此角色渲染（initRoleUrl 一致）则不重复切换，只补全 name/panel
          if (currentRole.id !== found.id) applyRole(found.id, found.name, found.url)
          else renderRolePanel()
        } else if (saved && saved !== 'default') {
          // 保存的角色已被删除：回退默认鲸鱼娘
          applyRole('default', '小鲸鱼', IMG_URL)
        }
        // 若 saved 为空或为 default：保持当前（initRoleUrl 已是 IMG_URL）`,
    `        // 优先使用服务端持久化的 selectedRole（同步回 localStorage）
        var serverRole = (typeof d.selectedRole === 'string' && d.selectedRole.trim()) ? d.selectedRole.trim() : ''
        if (serverRole) {
          try { localStorage.setItem('dshw-role', serverRole) } catch (err) {}
          try { window.__DSHW_INITIAL_ROLE_ID__ = serverRole } catch (err) {}
        }
        var saved = serverRole
        if (!saved) {
          try { saved = window.__DSHW_INITIAL_ROLE_ID__ || localStorage.getItem('dshw-role') || '' } catch (err) {}
        }
        var found = null
        for (var i = 0; i < roleList.length; i++) {
          if (roleList[i].id === saved) { found = roleList[i]; break }
        }
        if (found) {
          var targetUrl = dshwResolveSpriteUrl(found.id, found.url)
          if (currentRole.id !== found.id || !dshwSpriteMatches(targetUrl)) applyRole(found.id, found.name, found.url, true)
          else renderRolePanel()
        } else if (saved === 'default') {
          var defTarget = dshwResolveSpriteUrl('default', IMG_URL)
          if (currentRole.id !== 'default' || !dshwSpriteMatches(defTarget)) applyRole('default', '默认', IMG_URL, true)
          else renderRolePanel()
        } else if (saved) {
          applyRole('default', '默认', IMG_URL, false)
        }`,
    'loadRoles server selectedRole sync',
  )

  // 6b. Token unit toggle row in .dshwv-menu
  src = mustReplace(
    src,
    `rowHide.appendChild(menuHideToggle)
menuBox.appendChild(rowHide)`,
    `rowHide.appendChild(menuHideToggle)
menuBox.appendChild(rowHide)
var rowUnit = menuRow()
var unitToggleBtn = document.createElement('button')
unitToggleBtn.type = 'button'
unitToggleBtn.className = 'dshwv-sound'
unitToggleBtn.style.padding = '3px 8px'
unitToggleBtn.textContent = '词元（默认）'
unitToggleBtn.title = '切换词元单位：词元（默认） / K/M/B toks'
function dshwSyncUnitBtn() {
  try {
    var u = (typeof state !== 'undefined' && state && state.tokenUnit === 'en') ? 'en' : 'zh'
    unitToggleBtn.textContent = u === 'en' ? 'K/M/B toks' : '词元（默认）'
  } catch (err) {}
}
unitToggleBtn.addEventListener('click', function (e) {
  e.stopPropagation()
  var cur = (typeof state !== 'undefined' && state && state.tokenUnit === 'en') ? 'en' : 'zh'
  var next = cur === 'en' ? 'zh' : 'en'
  unitToggleBtn.disabled = true
  fetch('/dsh-whale/agy-config.json', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tokenUnit: next }),
  })
    .then(function (r) { return r.json().catch(function () { return null }) })
    .then(function (d) {
      var applied = (d && d.settings && (d.settings.tokenUnit === 'en' || d.settings.tokenUnit === 'zh')) ? d.settings.tokenUnit : next
      if (typeof state !== 'undefined' && state) state.tokenUnit = applied
      dshwSyncUnitBtn()
      if (!busy) refresh(true)
      else setTimeout(function () { refresh(true) }, 350)
    })
    .catch(function () {})
    .finally(function () { unitToggleBtn.disabled = false })
})
rowUnit.appendChild(menuLabel('词元单位'))
rowUnit.appendChild(unitToggleBtn)
menuBox.appendChild(rowUnit)
var rowLinkedSkin = menuRow()
var linkedSkinToggleBtn = document.createElement('button')
linkedSkinToggleBtn.type = 'button'
linkedSkinToggleBtn.className = 'dshwv-sound'
linkedSkinToggleBtn.style.padding = '3px 8px'
linkedSkinToggleBtn.textContent = '已开启'
linkedSkinToggleBtn.title = '默认皮肤下有 DSH 派单任务时，临时切换为猫骑江皮肤'
function dshwSyncLinkedSkinBtn() {
  try {
    var on = !(typeof state !== 'undefined' && state && state.linkedSkinAutoSwitch === false)
    linkedSkinToggleBtn.textContent = on ? '已开启' : '已关闭'
  } catch (err) {}
}
linkedSkinToggleBtn.addEventListener('click', function (e) {
  e.stopPropagation()
  var cur = !(typeof state !== 'undefined' && state && state.linkedSkinAutoSwitch === false)
  var next = !cur
  linkedSkinToggleBtn.disabled = true
  fetch('/dsh-whale/agy-config.json', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ linkedSkinAutoSwitch: next }),
  })
    .then(function (r) { return r.json().catch(function () { return null }) })
    .then(function (d) {
      var applied = (d && d.settings && typeof d.settings.linkedSkinAutoSwitch === 'boolean') ? d.settings.linkedSkinAutoSwitch : next
      if (typeof state !== 'undefined' && state) state.linkedSkinAutoSwitch = applied
      dshwSyncLinkedSkinBtn()
      if (!applied && typeof dshwApplyPilotOverride === 'function') {
        dshwPilotPollSeq += 1 // 使已发出但尚未返回的旧轮询失效
        dshwApplyPilotOverride(false)
      } else if (typeof window.__dshWhaleSyncPilot === 'function') window.__dshWhaleSyncPilot()
    })
    .catch(function () {})
    .finally(function () { linkedSkinToggleBtn.disabled = false })
})
rowLinkedSkin.appendChild(menuLabel('临时切换联动皮肤'))
rowLinkedSkin.appendChild(linkedSkinToggleBtn)
menuBox.appendChild(rowLinkedSkin)
var rowHairpin = menuRow()
var hairpinToggleBtn = document.createElement('button')
hairpinToggleBtn.type = 'button'
hairpinToggleBtn.className = 'dshwv-sound'
hairpinToggleBtn.style.padding = '3px 8px'
hairpinToggleBtn.textContent = '已开启'
hairpinToggleBtn.title = '仅 Gemini 模型生效，在角色头顶佩戴对应元素符号 BB 发夹'
function dshwSyncHairpinBtn() {
  try {
    var on = !(typeof state !== 'undefined' && state && state.modelHairpin === false)
    hairpinToggleBtn.textContent = on ? '已开启' : '已关闭'
  } catch (err) {}
}
hairpinToggleBtn.addEventListener('click', function (e) {
  e.stopPropagation()
  var cur = !(typeof state !== 'undefined' && state && state.modelHairpin === false)
  var next = !cur
  hairpinToggleBtn.disabled = true
  fetch('/dsh-whale/agy-config.json', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ modelHairpin: next }),
  })
    .then(function (r) { return r.json().catch(function () { return null }) })
    .then(function (d) {
      var applied = (d && d.settings && typeof d.settings.modelHairpin === 'boolean') ? d.settings.modelHairpin : next
      if (typeof state !== 'undefined' && state) state.modelHairpin = applied
      dshwSyncHairpinBtn()
      if (typeof dshwSyncHairpin === 'function') dshwSyncHairpin()
    })
    .catch(function () {})
    .finally(function () { hairpinToggleBtn.disabled = false })
})
rowHairpin.appendChild(menuLabel('Gemini 模型发夹'))
rowHairpin.appendChild(hairpinToggleBtn)
menuBox.appendChild(rowHairpin)
var dshwLastClickQuotaRefreshAt = 0
var dshwClickRefreshInFlight = false
function dshwNormalizeClickCooldown(val) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return 15
  var n = Number(val)
  if (!isFinite(n)) return 15
  return Math.max(0, Math.min(300, Math.round(n)))
}
function dshwApplyBalanceSilent(data) {
  if (!data || typeof data !== 'object') return
  var nb = (data.totalBalance !== null && data.totalBalance !== undefined && isFinite(Number(data.totalBalance))) ? Number(data.totalBalance) : null
  if (nb !== null) state.balance = nb
  if (data.currency) state.currency = String(data.currency)
  if (data.antigravityQuota && data.antigravityQuota.ok) state.antigravityQuota = data.antigravityQuota
  if (data.tokenUnit === 'en' || data.tokenUnit === 'zh') state.tokenUnit = data.tokenUnit
  if (typeof data.linkedSkinAutoSwitch === 'boolean') state.linkedSkinAutoSwitch = data.linkedSkinAutoSwitch
  if (typeof data.modelHairpin === 'boolean') state.modelHairpin = data.modelHairpin
  if (data.clickRefreshCooldownSec !== undefined) state.clickRefreshCooldownSec = dshwNormalizeClickCooldown(data.clickRefreshCooldownSec)
  if (isFinite(Number(data.todayTokens))) state.todayTokens = Number(data.todayTokens)
  if (typeof data.todayTokensFormatted === 'string' && data.todayTokensFormatted.trim()) state.todayTokensFormatted = data.todayTokensFormatted.trim()
  if (data.todayEstimatedCostUsd !== null && data.todayEstimatedCostUsd !== undefined && isFinite(Number(data.todayEstimatedCostUsd))) state.todayEstimatedCostUsd = Number(data.todayEstimatedCostUsd)
  if (data.bonusBalance !== null && data.bonusBalance !== undefined && isFinite(Number(data.bonusBalance))) state.bonusBalance = Number(data.bonusBalance)
  if (data.rechargeBalance !== null && data.rechargeBalance !== undefined && isFinite(Number(data.rechargeBalance))) state.rechargeBalance = Number(data.rechargeBalance)
  try { if (typeof dshwSyncUnitBtn === 'function') dshwSyncUnitBtn() } catch (err) {}
  try { if (typeof dshwSyncLinkedSkinBtn === 'function') dshwSyncLinkedSkinBtn() } catch (err) {}
  try { if (typeof dshwSyncHairpinBtn === 'function') dshwSyncHairpinBtn() } catch (err) {}
  try { if (typeof dshwSyncClickCooldownUI === 'function') dshwSyncClickCooldownUI() } catch (err) {}
  try { if (typeof dshwUpdateAgyPill === 'function') dshwUpdateAgyPill() } catch (err) {}
  try { if (typeof render === 'function') render() } catch (err) {}
}
function dshwTriggerClickQuotaRefresh() {
  try {
    var cdSec = dshwNormalizeClickCooldown(typeof state !== 'undefined' && state ? state.clickRefreshCooldownSec : 15)
    var now = Date.now()
    if (dshwClickRefreshInFlight) return false
    if (cdSec > 0 && dshwLastClickQuotaRefreshAt > 0 && now - dshwLastClickQuotaRefreshAt < cdSec * 1000) return false
    dshwLastClickQuotaRefreshAt = now
    dshwClickRefreshInFlight = true
    var url = BALANCE_URL + (BALANCE_URL.indexOf('?') >= 0 ? '&' : '?') + 'refresh=1&trigger=click&forceRefresh=1'
    fetch(url, { cache: 'no-store' })
      .then(function (r) { return r && r.json ? r.json() : null })
      .then(function (d) { if (d && d.ok) dshwApplyBalanceSilent(d) })
      .catch(function () {})
      .finally(function () { dshwClickRefreshInFlight = false })
    return true
  } catch (err) {
    dshwClickRefreshInFlight = false
    return false
  }
}
var rowCooldown = menuRow()
var cooldownWrap = document.createElement('span')
cooldownWrap.style.cssText = 'display:inline-flex;align-items:center;gap:4px;'
var cooldownMinusBtn = document.createElement('button')
cooldownMinusBtn.type = 'button'
cooldownMinusBtn.className = 'dshwv-sound'
cooldownMinusBtn.style.padding = '2px 6px'
cooldownMinusBtn.textContent = '-'
var cooldownValEl = document.createElement('input')
cooldownValEl.type = 'number'
cooldownValEl.className = 'dshwv-cd-input'
cooldownValEl.min = '0'
cooldownValEl.max = '300'
cooldownValEl.step = '1'
cooldownValEl.value = '15'
cooldownValEl.setAttribute('aria-label', '点击刷新冷却秒数')
var cooldownUnitEl = document.createElement('span')
cooldownUnitEl.textContent = 's'
cooldownUnitEl.style.cssText = 'font-size:11px;opacity:0.75;'
var cooldownPlusBtn = document.createElement('button')
cooldownPlusBtn.type = 'button'
cooldownPlusBtn.className = 'dshwv-sound'
cooldownPlusBtn.style.padding = '2px 6px'
cooldownPlusBtn.textContent = '+'
function dshwSyncClickCooldownUI() {
  try {
    var sec = dshwNormalizeClickCooldown(typeof state !== 'undefined' && state ? state.clickRefreshCooldownSec : 15)
    cooldownValEl.value = String(sec)
  } catch (err) {}
}
function dshwSaveClickCooldown(nextRaw) {
  var next = dshwNormalizeClickCooldown(nextRaw)
  cooldownMinusBtn.disabled = true
  cooldownPlusBtn.disabled = true
  cooldownValEl.disabled = true
  fetch('/dsh-whale/agy-config.json', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clickRefreshCooldownSec: next }),
  })
    .then(function (r) { return r.json().catch(function () { return null }) })
    .then(function (d) {
      var applied = (d && d.settings && d.settings.clickRefreshCooldownSec !== undefined)
        ? dshwNormalizeClickCooldown(d.settings.clickRefreshCooldownSec)
        : next
      if (typeof state !== 'undefined' && state) state.clickRefreshCooldownSec = applied
      dshwSyncClickCooldownUI()
    })
    .catch(function () { dshwSyncClickCooldownUI() })
    .finally(function () {
      cooldownMinusBtn.disabled = false
      cooldownPlusBtn.disabled = false
      cooldownValEl.disabled = false
    })
}
cooldownMinusBtn.addEventListener('click', function (e) {
  e.stopPropagation()
  var cur = dshwNormalizeClickCooldown(typeof state !== 'undefined' && state ? state.clickRefreshCooldownSec : cooldownValEl.value)
  dshwSaveClickCooldown(cur - 5)
})
cooldownPlusBtn.addEventListener('click', function (e) {
  e.stopPropagation()
  var cur = dshwNormalizeClickCooldown(typeof state !== 'undefined' && state ? state.clickRefreshCooldownSec : cooldownValEl.value)
  dshwSaveClickCooldown(cur + 5)
})
cooldownValEl.addEventListener('click', function (e) { e.stopPropagation() })
cooldownValEl.addEventListener('change', function (e) {
  e.stopPropagation()
  dshwSaveClickCooldown(cooldownValEl.value)
})
cooldownWrap.appendChild(cooldownMinusBtn)
cooldownWrap.appendChild(cooldownValEl)
cooldownWrap.appendChild(cooldownUnitEl)
cooldownWrap.appendChild(cooldownPlusBtn)
rowCooldown.appendChild(menuLabel('点击刷新冷却'))
rowCooldown.appendChild(cooldownWrap)
menuBox.appendChild(rowCooldown)`,
    'menu tokenUnit toggle row',
  )

  src = mustReplace(
    src,
    `function applyRole(id, name, url) {
  currentRole = { id: id, name: name, url: url }
  img.src = url
  setRoleBtnText(name)
  try { localStorage.setItem('dshw-role', id) } catch (err) {}
  hitReady = false
  hitFailed = false
  setupHitTest(url)
  closeRolePanel()
  renderRolePanel()
}`,
    `function selectRole(id) {
  try { localStorage.setItem('dshw-role', id) } catch (err) {}
  try { window.__DSHW_INITIAL_ROLE_ID__ = id } catch (err) {}
  try {
    fetch('/dsh-whale/role-select.json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id }),
    }).catch(function () {})
  } catch (err) {}
}
// ===== DSHW_EXPRESSION_ENGINE BEGIN =====
var DSHW_EXPRESSION_FRAMES = ['idle', 'eat', 'wait', 'xd', 'grin']
var DSHW_EXPRESSION_ROLE_IDS = ['default', 'yo']
function dshwExpressionRoleSupported(roleId) {
  return DSHW_EXPRESSION_ROLE_IDS.indexOf(roleId) >= 0
}
var DSHW_EXPRESSION_XD_MS = 1200
var DSHW_EXPRESSION_GRIN_MS = 2500
var DSHW_EXPRESSION_TAP_WINDOW_MS = 1500
var DSHW_EXPRESSION_EAT_TO_IDLE_GRIN_MS = 3500
var dshwExpression = {
  base: 'idle',
  override: '',
  overrideTimer: null,
  taps: [],
  lastBase: 'idle',
}
function dshwExpressionActive() {
  return !!(typeof currentRole !== 'undefined' && currentRole &&
    typeof dshwExpressionRoleSupported === 'function' && dshwExpressionRoleSupported(currentRole.id) &&
    !(currentRole.id === 'default' && typeof dshwPilotCatActive !== 'undefined' && dshwPilotCatActive))
}
function dshwExpressionFrame() {
  if (!dshwExpressionActive()) return 'idle'
  if (dshwExpression.override) return dshwExpression.override
  return dshwExpression.base || 'idle'
}
function dshwExpressionApply(force) {
  if (typeof currentRole === 'undefined' || !currentRole) return false
  if (typeof dshwResolveSpriteUrl !== 'function' || typeof dshwSetSprite !== 'function') return false
  var next = dshwResolveSpriteUrl(currentRole.id, currentRole.url || IMG_URL)
  return dshwSetSprite(next, !!force)
}
function dshwExpressionFlash(frame, ms) {
  dshwExpression.override = frame
  if (dshwExpression.overrideTimer) { try { clearTimeout(dshwExpression.overrideTimer) } catch (err) {} dshwExpression.overrideTimer = null }
  dshwExpression.overrideTimer = setTimeout(function () {
    dshwExpression.overrideTimer = null
    dshwExpression.override = ''
    dshwExpressionApply(false)
  }, ms)
  dshwExpressionApply(false)
}
function dshwExpressionTap() {
  if (!dshwExpressionActive()) return
  var now = Date.now()
  var taps = []
  for (var i = 0; i < dshwExpression.taps.length; i++) {
    if (now - dshwExpression.taps[i] <= DSHW_EXPRESSION_TAP_WINDOW_MS) taps.push(dshwExpression.taps[i])
  }
  taps.push(now)
  dshwExpression.taps = taps
  if (taps.length >= 3) {
    dshwExpression.taps = []
    dshwExpressionFlash('grin', DSHW_EXPRESSION_GRIN_MS)
  } else {
    dshwExpressionFlash('xd', DSHW_EXPRESSION_XD_MS)
  }
}
var DSHW_EXPRESSION_WAIT_SELECTORS = [
  '.inline-permission-card', '.inline-card', '.ask-question', '.subagent-approve',
  '[data-testid*="permission-card"]', '[data-testid*="permission-prompt"]', '[data-testid*="permission-dialog"]', '[data-testid*="permission-request"]',
  '[data-testid*="approve"]', '[data-testid*="ask-question"]',
]
var DSHW_EXPRESSION_EAT_SELECTORS = [
  '[data-testid*="stop"]', '[data-testid*="cancel"]',
  'button[aria-label*="Stop" i]', 'button[aria-label*="停止"]', 'button[aria-label*="取消生成"]',
]
var DSHW_EXPRESSION_CHAT_SCOPE_SELECTOR = '[data-testid="agent-input-box"], [data-testid="chat-panel"], [data-testid="composer"], .chat-panel, .agent-input-box'
function dshwExpressionInWidget(el) {
  if (!el || typeof el.closest !== 'function') return false
  try { return !!el.closest('.dshwv-root') } catch (err) { return false }
}
function dshwExpressionInGenericDialog(el) {
  if (!el || typeof el.closest !== 'function') return false
  try {
    var dlg = el.closest('[role="dialog"]')
    if (!dlg) return false
    return !el.closest(DSHW_EXPRESSION_CHAT_SCOPE_SELECTOR)
  } catch (err) { return false }
}
function dshwExpressionRoots(chatOnly) {
  if (typeof document === 'undefined') return []
  if (typeof document.querySelectorAll === 'function') {
    if (chatOnly) {
      var chatNodes = null
      try { chatNodes = document.querySelectorAll(DSHW_EXPRESSION_CHAT_SCOPE_SELECTOR) } catch (err) { chatNodes = null }
      if (chatNodes && chatNodes.length > 0) return chatNodes
    }
  }
  return [document]
}
function dshwExpressionVisible(el) {
  if (!el) return false
  try {
    if (el.hidden) return false
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') return false
    if (dshwExpressionInWidget(el)) return false
    if ('offsetParent' in el && el.offsetParent === null) {
      if (typeof window !== 'undefined' && window.getComputedStyle) {
        var st0 = window.getComputedStyle(el)
        if (!st0 || st0.position !== 'fixed' || st0.display === 'none' || st0.visibility === 'hidden' || st0.opacity === '0') return false
      } else {
        return false
      }
    }
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false
    if (typeof window !== 'undefined' && window.getComputedStyle) {
      var st = window.getComputedStyle(el)
      if (st && (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0')) return false
    }
  } catch (err) {}
  return true
}
function dshwExpressionMatches(selectors, opts) {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false
  var chatOnly = !!(opts && opts.chatOnly)
  var skipGenericDialog = !!(opts && opts.skipGenericDialog)
  var roots = dshwExpressionRoots(chatOnly)
  for (var r = 0; r < roots.length; r++) {
    var root = roots[r]
    if (!root || typeof root.querySelectorAll !== 'function') continue
    for (var s = 0; s < selectors.length; s++) {
      var found
      try { found = root.querySelectorAll(selectors[s]) } catch (err) { continue }
      for (var i = 0; i < found.length; i++) {
        var el = found[i]
        if (skipGenericDialog && dshwExpressionInGenericDialog(el)) continue
        if (dshwExpressionVisible(el)) return true
      }
    }
  }
  return false
}
function dshwExpressionActionButtonsVisible() {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false
  var roots = dshwExpressionRoots(true)
  var words = /^(proceed|allow|approve|submit|允许|批准|继续|提交|确认)$/i
  for (var r = 0; r < roots.length; r++) {
    var root = roots[r]
    if (!root || typeof root.querySelectorAll !== 'function') continue
    var found
    try { found = root.querySelectorAll('button') } catch (err) { continue }
    for (var i = 0; i < found.length; i++) {
      var btn = found[i]
      if (dshwExpressionInWidget(btn)) continue
      if (!dshwExpressionVisible(btn)) continue
      var txt = String((btn.textContent || btn.innerText || btn.value || '')).trim()
      if (words.test(txt)) return true
    }
  }
  return false
}
function dshwExpressionDetect() {
  if (!dshwExpressionActive()) return 'idle'
  if (dshwExpressionMatches(DSHW_EXPRESSION_WAIT_SELECTORS) || dshwExpressionActionButtonsVisible()) return 'wait'
  if (dshwExpressionMatches(DSHW_EXPRESSION_EAT_SELECTORS, { chatOnly: true, skipGenericDialog: true })) return 'eat'
  return 'idle'
}
function dshwExpressionTick() {
  if (!dshwExpressionActive()) {
    if (dshwExpression.base !== 'idle' || dshwExpression.override || dshwExpression.taps.length) dshwExpressionReset()
    return
  }
  var next = dshwExpressionDetect()
  var prev = dshwExpression.base
  dshwExpression.base = next
  if (prev === 'eat' && next === 'idle' && !dshwExpression.override) {
    dshwExpressionFlash('grin', DSHW_EXPRESSION_EAT_TO_IDLE_GRIN_MS)
  } else {
    dshwExpressionApply(false)
  }
  dshwExpression.lastBase = next
}
function dshwExpressionReset() {
  if (dshwExpression.overrideTimer) { try { clearTimeout(dshwExpression.overrideTimer) } catch (err) {} dshwExpression.overrideTimer = null }
  dshwExpression.override = ''
  dshwExpression.base = 'idle'
  dshwExpression.lastBase = 'idle'
  dshwExpression.taps = []
}
function dshwExpressionState() {
  return {
    active: dshwExpressionActive(),
    base: dshwExpression.base,
    override: dshwExpression.override,
    frame: dshwExpressionFrame(),
    tapCount: dshwExpression.taps.length,
  }
}
function dshwExpressionInit() {
  if (typeof window === 'undefined') return
  try {
    Object.defineProperty(window, '__dshWhaleExpressionState', { configurable: true, get: dshwExpressionState })
    window.__dshWhaleExpressionSync = function () { return dshwExpressionTick() }
    window.__dshWhaleExpressionTap = function () { return dshwExpressionTap() }
    window.__dshWhaleExpressionReset = function () { return dshwExpressionReset() }
    var pendingTick = null
    var scheduleTick = function () {
      if (pendingTick) return
      pendingTick = setTimeout(function () {
        pendingTick = null
        try { dshwExpressionTick() } catch (err) {}
      }, 150)
    }
    var observer = null
    try {
      if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && (document.body || document.documentElement)) {
        observer = new MutationObserver(function () { scheduleTick() })
        observer.observe(document.body || document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-hidden', 'aria-label', 'data-testid'] })
      }
    } catch (err) { observer = null }
    var timer = setInterval(function () { try { dshwExpressionTick() } catch (err) {} }, 1500)
    window.__dshwDisposeHooks = window.__dshwDisposeHooks || []
    window.__dshwDisposeHooks.push(function () {
      try { clearInterval(timer) } catch (err) {}
      if (pendingTick) { try { clearTimeout(pendingTick) } catch (err) {} pendingTick = null }
      if (observer) { try { observer.disconnect() } catch (err) {} observer = null }
      dshwExpressionReset()
      try { delete window.__dshWhaleExpressionState } catch (err) {}
      delete window.__dshWhaleExpressionSync
      delete window.__dshWhaleExpressionTap
      delete window.__dshWhaleExpressionReset
    })
  } catch (err) {}
}
// ===== DSHW_EXPRESSION_ENGINE END =====
// ===== DSHW_HAIRPIN_ENGINE BEGIN =====
var DSHW_GEMINI_ELEMENTS = [
  { key: 'hydrogen', symbol: 'H', number: '1', name: 'Hydrogen', c1: '#38bdf8', c2: '#0284c7', fg: '#ffffff', stroke: '#0f172a' },
  { key: 'helium', symbol: 'He', number: '2', name: 'Helium', c1: '#fde68a', c2: '#f59e0b', fg: '#1e293b', stroke: '#1e293b' },
  { key: 'carbon', symbol: 'C', number: '6', name: 'Carbon', c1: '#334155', c2: '#0f172a', fg: '#fde68a', stroke: '#0f172a' },
  { key: 'neon', symbol: 'Ne', number: '10', name: 'Neon', c1: '#ff6b6b', c2: '#f97316', fg: '#ffffff', stroke: '#1e293b' },
  { key: 'argon', symbol: 'Ar', number: '18', name: 'Argon', c1: '#818cf8', c2: '#4f46e5', fg: '#ffffff', stroke: '#1e293b' },
]
var DSHW_NON_GEMINI_MODEL_RE = /(?:^|[^a-z0-9])(?:claude|opus|sonnet|haiku|gpt|o1|o3|o4|deepseek|qwen|kimi|glm|llama|mistral|workbuddy|hy4|hunyuan)(?:$|[^a-z0-9])/i
var DSHW_ORCHESTRATOR_MODEL_RE = /\\borchestrator\\b/i
var DSHW_CONVERSATION_PATH_RE = /\\/c\\/([A-Za-z0-9_-]{6,80})/
var DSHW_HAIRPIN_ANCHORS = {
  default: { left: 24, top: 22, rotate: -19, scale: 1.0 },
  yo: { left: 27, top: 26, rotate: -15, scale: 0.96 },
  cat_ride_jiang: { left: 37, top: 20, rotate: -14, scale: 0.96 },
  _fallback: { left: 27, top: 23, rotate: -17, scale: 0.96 },
}
var dshwHairpinLayer = dshwHairpinLayer || null
var dshwHairpinEl = dshwHairpinEl || null
var dshwHairpinOverrideModel = typeof dshwHairpinOverrideModel === 'string' ? dshwHairpinOverrideModel : null
var dshwHairpinLastElementKey = dshwHairpinLastElementKey || ''
var dshwHairpinLastRawModel = dshwHairpinLastRawModel || ''
var dshwHairpinLastSelectorModel = dshwHairpinLastSelectorModel || ''
var dshwHairpinLastPhase = dshwHairpinLastPhase || 'idle'
var dshwHairpinLastIsOrch = Boolean(dshwHairpinLastIsOrch)
var dshwHairpinLastIsWorking = Boolean(dshwHairpinLastIsWorking)
var dshwHairpinLastRoleId = dshwHairpinLastRoleId || ''
var dshwHairpinSessionCid = dshwHairpinSessionCid || ''
var dshwHairpinSessionModel = dshwHairpinSessionModel || ''
var dshwHairpinSessionPhase = dshwHairpinSessionPhase || ''
var dshwHairpinPollSeq = dshwHairpinPollSeq || 0
var dshwHairpinLastPollAt = dshwHairpinLastPollAt || 0
var dshwHairpinPrevWorking = Boolean(dshwHairpinPrevWorking)
var dshwHairpinObserver = dshwHairpinObserver || null
var dshwHairpinTimer = dshwHairpinTimer || null
var dshwHairpinThrottleTimer = dshwHairpinThrottleTimer || null
function dshwEnsureHairpinDom() {
  try {
    if (dshwHairpinEl && (typeof dshwHairpinEl.isConnected !== 'boolean' || dshwHairpinEl.isConnected)) return dshwHairpinEl
    var hostBody = typeof body !== 'undefined' ? body : null
    if (hostBody && hostBody.querySelector) {
      var existing = hostBody.querySelector('.dshwv-hairpin')
      if (existing) {
        dshwHairpinEl = existing
        dshwHairpinLayer = existing.parentNode || dshwHairpinLayer
        return dshwHairpinEl
      }
    }
    if (typeof document !== 'undefined' && document.createElement) {
      dshwHairpinLayer = document.createElement('div')
      dshwHairpinLayer.className = 'dshwv-hairpin-layer'
      dshwHairpinEl = document.createElement('div')
      dshwHairpinEl.className = 'dshwv-hairpin'
      if (dshwHairpinEl.setAttribute) dshwHairpinEl.setAttribute('aria-hidden', 'true')
      dshwHairpinLayer.appendChild(dshwHairpinEl)
      if (hostBody && hostBody.appendChild) hostBody.appendChild(dshwHairpinLayer)
    }
  } catch (err) {}
  return dshwHairpinEl
}
function dshwResolveGeminiElement(rawModel) {
  var raw = String(rawModel == null ? '' : rawModel).trim()
  if (!raw) return null
  if (DSHW_NON_GEMINI_MODEL_RE.test(raw)) return null
  var lower = raw.toLowerCase()
  for (var i = 0; i < DSHW_GEMINI_ELEMENTS.length; i++) {
    if (lower.indexOf(DSHW_GEMINI_ELEMENTS[i].key) >= 0) return DSHW_GEMINI_ELEMENTS[i]
  }
  return null
}
function dshwIsOrchestratorModel(rawModel) {
  return DSHW_ORCHESTRATOR_MODEL_RE.test(String(rawModel == null ? '' : rawModel))
}
function dshwReadConversationId() {
  try {
    var loc = (typeof window !== 'undefined' && window.location) ? window.location : (typeof location !== 'undefined' ? location : null)
    var p = loc ? String(loc.pathname || '') : ''
    var m = DSHW_CONVERSATION_PATH_RE.exec(p)
    return m ? m[1] : ''
  } catch (err) {
    return ''
  }
}
function dshwIsConversationWorking() {
  try {
    if (typeof dshwExpression !== 'undefined' && dshwExpression && (dshwExpression.base === 'eat' || dshwExpression.base === 'wait')) {
      return true
    }
  } catch (err) {}
  if (typeof document === 'undefined' || !document.querySelectorAll) return false
  try {
    var nodes = document.querySelectorAll('[data-testid*="stop"], button[aria-label*="Stop" i], button[aria-label*="停止"]')
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i]
      if (!el) continue
      if (typeof el.closest === 'function' && el.closest('.dshwv-root, .dshwv-menu')) continue
      if (typeof el.offsetWidth === 'number' && typeof el.offsetHeight === 'number' && !el.offsetWidth && !el.offsetHeight) continue
      return true
    }
  } catch (err) {}
  return false
}
function dshwEffectiveHairpinRoleId() {
  var id = (typeof currentRole !== 'undefined' && currentRole && currentRole.id) ? String(currentRole.id) : 'default'
  if (id === 'default' && typeof dshwPilotCatActive !== 'undefined' && dshwPilotCatActive) return 'cat_ride_jiang'
  return id
}
function dshwHairpinAnchorFor(roleId) {
  var id = String(roleId || 'default')
  if (Object.prototype.hasOwnProperty.call(DSHW_HAIRPIN_ANCHORS, id) && id !== '_fallback') {
    return DSHW_HAIRPIN_ANCHORS[id]
  }
  return DSHW_HAIRPIN_ANCHORS._fallback
}
function dshwReadTriggerLabel(btn) {
  if (!btn) return ''
  var txt = String(btn.textContent || '').trim()
  if (txt) return txt
  if (btn.getAttribute) {
    var aria = String(btn.getAttribute('aria-label') || '').trim()
    if (aria) return aria
    var title = String(btn.getAttribute('title') || '').trim()
    if (title) return title
  }
  return ''
}
function dshwReadActiveModelFromDom() {
  if (typeof document === 'undefined') return ''
  try {
    var list = document.querySelectorAll ? document.querySelectorAll('[data-testid="model-selector-trigger"]') : null
    if (list && list.length > 0) {
      var best = null
      var bestScore = -1
      for (var i = 0; i < list.length; i++) {
        var el = list[i]
        if (!el) continue
        var vis = (typeof el.offsetWidth === 'number' && typeof el.offsetHeight === 'number') ? Boolean(el.offsetWidth || el.offsetHeight) : true
        var inComposer = false
        try { inComposer = !!(el.closest && el.closest('[data-testid="agent-input-box"], .surface-composer-card, form')) } catch (err) {}
        var score = (vis ? 2 : 0) + (inComposer ? 1 : 0)
        if (score >= bestScore) { bestScore = score; best = el }
      }
      var picked = dshwReadTriggerLabel(best)
      if (picked) return picked
    }
    if (document.querySelector) {
      return dshwReadTriggerLabel(document.querySelector('[data-testid="model-selector-trigger"]'))
    }
    return ''
  } catch (err) {
    return ''
  }
}
function dshwPollSessionActiveModel(cid) {
  if (!cid || typeof fetch !== 'function') return
  var now = Date.now()
  if (dshwHairpinSessionCid === cid && now - dshwHairpinLastPollAt < 1200) return
  dshwHairpinLastPollAt = now
  var seq = ++dshwHairpinPollSeq
  try {
    fetch('/dsh-whale/active-model.json?cid=' + encodeURIComponent(cid), { cache: 'no-store' })
      .then(function (r) { if (!r || r.ok === false) return null; return r.json() })
      .then(function (d) {
        if (seq !== dshwHairpinPollSeq) return
        if (!d || !d.ok || !d.found) return
        dshwHairpinSessionCid = cid
        dshwHairpinSessionModel = String(d.model || '').trim()
        dshwHairpinSessionPhase = String(d.phase || '').trim()
        dshwSyncHairpin()
      })
      .catch(function () {})
  } catch (err) {}
}
function dshwResolveEffectiveModel() {
  var selectorModel = dshwReadActiveModelFromDom()
  var isOrch = dshwIsOrchestratorModel(selectorModel)
  var working = dshwIsConversationWorking()
  var cid = dshwReadConversationId()

  if (dshwHairpinOverrideModel !== null) {
    return {
      rawModel: dshwHairpinOverrideModel,
      selectorModel: selectorModel,
      sessionModel: dshwHairpinSessionModel,
      isOrchestrator: dshwIsOrchestratorModel(dshwHairpinOverrideModel),
      isWorking: working,
      phase: 'override',
    }
  }

  if (cid !== dshwHairpinSessionCid) {
    dshwHairpinSessionCid = cid
    dshwHairpinSessionModel = ''
    dshwHairpinSessionPhase = ''
    dshwHairpinLastPollAt = 0
  }
  if (working && !dshwHairpinPrevWorking) {
    dshwHairpinLastPollAt = 0
  }
  dshwHairpinPrevWorking = working

  if (!working) {
    return {
      rawModel: selectorModel,
      selectorModel: selectorModel,
      sessionModel: dshwHairpinSessionModel,
      isOrchestrator: isOrch,
      isWorking: false,
      phase: isOrch ? 'plan' : 'idle',
    }
  }

  if (isOrch) {
    if (cid) dshwPollSessionActiveModel(cid)
    if (dshwHairpinSessionCid === cid && dshwHairpinSessionModel && dshwResolveGeminiElement(dshwHairpinSessionModel)) {
      var selEl = dshwResolveGeminiElement(selectorModel)
      var sesEl = dshwResolveGeminiElement(dshwHairpinSessionModel)
      var phase = dshwHairpinSessionPhase
      if (!phase) {
        phase = (selEl && sesEl && selEl.key !== sesEl.key) ? 'work' : 'plan'
      }
      return {
        rawModel: dshwHairpinSessionModel,
        selectorModel: selectorModel,
        sessionModel: dshwHairpinSessionModel,
        isOrchestrator: true,
        isWorking: true,
        phase: phase,
      }
    }
    return {
      rawModel: selectorModel,
      selectorModel: selectorModel,
      sessionModel: dshwHairpinSessionModel,
      isOrchestrator: true,
      isWorking: true,
      phase: 'plan',
    }
  }

  return {
    rawModel: selectorModel,
    selectorModel: selectorModel,
    sessionModel: dshwHairpinSessionModel,
    isOrchestrator: false,
    isWorking: true,
    phase: 'work',
  }
}
function dshwRenderHairpinSvg(el) {
  if (!el) return ''
  var gradId = 'dshw-hp-g-' + el.key
  var textStroke = el.fg === '#ffffff' ? ' style="paint-order:stroke" stroke="rgba(15,23,42,0.35)" stroke-width="1.4"' : ''
  return (
    '<svg viewBox="0 0 96 44" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<defs><linearGradient id="' + gradId + '" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0%" stop-color="' + el.c1 + '"/>' +
    '<stop offset="100%" stop-color="' + el.c2 + '"/>' +
    '</linearGradient></defs>' +
    '<rect x="4" y="18" width="88" height="10" rx="5" fill="#94a3b8" opacity="0.76" stroke="#1e293b" stroke-width="1.6"/>' +
    '<path d="M4,18 C4,6 16,3 38,4 L78,7 C89,8 93,14 93,22 C93,30 89,36 78,37 L38,40 C16,41 4,37 4,25 Z" fill="url(#' + gradId + ')" stroke="' + el.stroke + '" stroke-width="2.8" stroke-linejoin="round"/>' +
    '<path d="M16,11.5 C28,9 58,9 77,12.5" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" opacity="0.58" fill="none"/>' +
    '<g class="dshwv-hairpin-text">' +
    '<text x="21" y="18.5" text-anchor="middle" fill="' + el.fg + '" font-size="11" font-weight="800" opacity="0.92" font-family="Google Sans Flex,system-ui,sans-serif">' + el.number + '</text>' +
    '<text x="54" y="29.5" text-anchor="middle" fill="' + el.fg + '" font-size="22" font-weight="900" font-family="Google Sans Flex,system-ui,sans-serif"' + textStroke + '>' + el.symbol + '</text>' +
    '</g></svg>'
  )
}
function dshwSyncHairpinPosition() {
  try {
    var target = dshwEnsureHairpinDom()
    if (!target) return
    var roleId = dshwEffectiveHairpinRoleId()
    var anchor = dshwHairpinAnchorFor(roleId)
    dshwHairpinLastRoleId = roleId
    target.style.left = anchor.left + '%'
    target.style.top = anchor.top + '%'
    target.style.transform = 'translate(-50%,-50%) rotate(' + anchor.rotate + 'deg) scale(' + anchor.scale + ')'
    if (target.setAttribute) target.setAttribute('data-role', roleId)
    if (target.dataset) target.dataset.role = roleId
  } catch (err) {}
}
function dshwSyncHairpin() {
  try {
    var target = dshwEnsureHairpinDom()
    if (!target) return
    var enabled = !(typeof state !== 'undefined' && state && state.modelHairpin === false)
    var resolved = dshwResolveEffectiveModel()
    dshwHairpinLastRawModel = resolved.rawModel
    dshwHairpinLastSelectorModel = resolved.selectorModel
    dshwHairpinLastPhase = resolved.phase
    dshwHairpinLastIsOrch = resolved.isOrchestrator
    dshwHairpinLastIsWorking = resolved.isWorking
    var el = enabled ? dshwResolveGeminiElement(resolved.rawModel) : null
    dshwSyncHairpinPosition()
    if (target.setAttribute) target.setAttribute('data-phase', resolved.phase || 'idle')
    if (target.dataset) target.dataset.phase = resolved.phase || 'idle'
    if (!el) {
      dshwHairpinLastElementKey = ''
      if (target.classList && target.classList.remove) target.classList.remove('is-visible')
      if (target.setAttribute) target.setAttribute('data-element', '')
      if (target.dataset) target.dataset.element = ''
      target.innerHTML = ''
      return
    }
    if (dshwHairpinLastElementKey !== el.key) {
      dshwHairpinLastElementKey = el.key
      target.innerHTML = dshwRenderHairpinSvg(el)
    }
    if (target.setAttribute) target.setAttribute('data-element', el.key)
    if (target.dataset) target.dataset.element = el.key
    if (target.classList && target.classList.add) target.classList.add('is-visible')
  } catch (err) {}
}
function dshwScheduleHairpinSync() {
  if (dshwHairpinThrottleTimer) return
  try {
    dshwHairpinThrottleTimer = setTimeout(function () {
      dshwHairpinThrottleTimer = null
      dshwSyncHairpin()
    }, 120)
  } catch (err) {}
}
function dshwHairpinDispose() {
  try { if (dshwHairpinObserver) { dshwHairpinObserver.disconnect(); dshwHairpinObserver = null } } catch (err) {}
  try { if (dshwHairpinTimer) { clearInterval(dshwHairpinTimer); dshwHairpinTimer = null } } catch (err) {}
  try { if (dshwHairpinThrottleTimer) { clearTimeout(dshwHairpinThrottleTimer); dshwHairpinThrottleTimer = null } } catch (err) {}
}
function dshwHairpinInit() {
  try {
    dshwHairpinDispose()
    dshwEnsureHairpinDom()
    if (typeof dshwSyncSpriteLayout === 'function') dshwSyncSpriteLayout()
    if (typeof dshwSyncHairpinBtn === 'function') dshwSyncHairpinBtn()
    dshwSyncHairpin()
    if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.body) {
      dshwHairpinObserver = new MutationObserver(function () { dshwScheduleHairpinSync() })
      dshwHairpinObserver.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-label', 'data-testid'] })
    }
    dshwHairpinTimer = setInterval(function () { dshwSyncHairpin() }, 1500)
    if (typeof window !== 'undefined') {
      window.__dshwDisposeHooks = window.__dshwDisposeHooks || []
      window.__dshwDisposeHooks.push(dshwHairpinDispose)
    }
  } catch (err) {}
}
// ===== DSHW_HAIRPIN_ENGINE END =====
var DSHW_CAT_RIDE_URL = '/dsh-whale/role-image.png?id=cat_ride_jiang'
var dshwPilotCatActive = false
var dshwPilotPollSeq = 0
var dshwLogicalSpriteUrl = (typeof initRoleUrl === 'string' && initRoleUrl) ? initRoleUrl : IMG_URL
function dshwResolveSpriteUrl(roleId, baseUrl) {
  if (roleId === 'default' && dshwPilotCatActive) return DSHW_CAT_RIDE_URL
  var base = baseUrl || (roleId === 'default' ? IMG_URL : '')
  if (typeof dshwExpressionRoleSupported !== 'function' || !dshwExpressionRoleSupported(roleId) ||
      typeof dshwExpressionFrame !== 'function') return base
  var frame = dshwExpressionFrame()
  if (!frame || frame === 'idle') return base
  var safe = DSHW_EXPRESSION_FRAMES.indexOf(frame) >= 0 ? frame : 'idle'
  if (safe === 'idle') return base
  if (base.indexOf('frame=') >= 0) return base.replace(/frame=[^&]*/, 'frame=' + safe)
  return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'frame=' + safe
}
function dshwNormalizeSpriteUrl(raw) {
  var s = String(raw || '')
  if (!s || s.indexOf('data:') === 0 || s.indexOf('blob:') === 0) return s
  try {
    var a = document.createElement('a')
    a.href = s
    return String(a.pathname || '') + String(a.search || '')
  } catch (err) { return s }
}
function dshwSpriteMatches(url) {
  if (!img) return false
  try {
    var actual = String(img.src || '')
    if (!actual) return false
    if (actual === url) return true
    // 全局注入层把鲸鱼资源代理成 data/blob，读取时仍还原成逻辑地址；原生 img.src 则是绝对 URL。
    if (actual.indexOf('data:') === 0 || actual.indexOf('blob:') === 0) return dshwLogicalSpriteUrl === url
    return dshwNormalizeSpriteUrl(actual) === dshwNormalizeSpriteUrl(url)
  } catch (err) { return false }
}
var dshwLastHitRoleKey = ''
function dshwHitTestRoleKey(url) {
  var norm = dshwNormalizeSpriteUrl(url)
  if (!norm) return ''
  var stripped = norm.replace(/([?&])frame=[^&]*&?/g, '$1').replace(/[?&]$/, '')
  return stripped
}
function dshwIsCatSprite(url) {
  var s = String(url || (typeof dshwLogicalSpriteUrl === 'string' ? dshwLogicalSpriteUrl : '') || '')
  if (s.indexOf('id=cat_ride_jiang') >= 0 || s.indexOf('cat_ride_jiang') >= 0) return true
  if (typeof dshwEffectiveHairpinRoleId === 'function' && dshwEffectiveHairpinRoleId() === 'cat_ride_jiang') return true
  return false
}
function dshwSyncSpriteLayout(url) {
  var isCat = dshwIsCatSprite(url)
  try {
    if (typeof root !== 'undefined' && root && root.classList && typeof root.classList.toggle === 'function') {
      root.classList.toggle('dshwv-role-cat', isCat)
    }
  } catch (err) {}
  return isCat
}
function dshwSetSprite(url, force) {
  var nextUrl = String(url || IMG_URL)
  dshwSyncSpriteLayout(nextUrl)
  if (!force && dshwLogicalSpriteUrl === nextUrl && dshwSpriteMatches(nextUrl)) return false
  dshwLogicalSpriteUrl = nextUrl
  img.src = nextUrl
  var nextRoleKey = dshwHitTestRoleKey(nextUrl)
  if (force || !dshwLastHitRoleKey || nextRoleKey !== dshwLastHitRoleKey) {
    dshwLastHitRoleKey = nextRoleKey
    hitReady = false
    hitFailed = false
    setupHitTest(nextUrl)
  }
  return true
}
function dshwSyncRoleButtonLabel() {
  if (!currentRole) return
  var tempCat = currentRole.id === 'default' && dshwPilotCatActive
  setRoleBtnText(tempCat ? '猫骑江（临时）' : currentRole.name)
}
function dshwApplyPilotOverride(active) {
  // 每次都按当前真实状态对账，不能只在布尔值变化时更新：图片节点、角色异步加载或重试都可能使其偏离。
  dshwPilotCatActive = Boolean(active)
  if (!currentRole || currentRole.id !== 'default') { dshwSyncSpriteLayout(); dshwSyncRoleButtonLabel(); try { if (typeof dshwSyncHairpinPosition === 'function') dshwSyncHairpinPosition() } catch (err) {}; return }
  var nextUrl = dshwResolveSpriteUrl('default', currentRole.url || IMG_URL)
  dshwSyncSpriteLayout(nextUrl)
  dshwSetSprite(nextUrl, false)
  dshwSyncRoleButtonLabel()
  try { if (typeof dshwSyncHairpinPosition === 'function') dshwSyncHairpinPosition() } catch (err) {}
}
function applyRole(id, name, url, skipPersist) {
  currentRole = { id: id, name: name, url: url }
  var spriteUrl = dshwResolveSpriteUrl(id, url)
  dshwSyncSpriteLayout(spriteUrl)
  dshwSetSprite(spriteUrl, true)
  dshwSyncRoleButtonLabel()
  try { if (typeof dshwSyncHairpinPosition === 'function') dshwSyncHairpinPosition() } catch (err) {}
  if (!skipPersist) {
    selectRole(id)
  } else {
    try { localStorage.setItem('dshw-role', id) } catch (err) {}
    try { window.__DSHW_INITIAL_ROLE_ID__ = id } catch (err) {}
  }
  closeRolePanel()
  renderRolePanel()
}`,
    'selectRole + applyRole persistence',
  )

  // 6b. Adjust 3:4 hit-test box and dynamic menu top for cat_ride_jiang full-width sizing
  src = mustReplace(
    src,
    `        var iw = probe.width || 610
        var ih = probe.height || 610
        var scale = Math.min(610 / iw, 610 / ih)
        var dw = iw * scale
        var dh = ih * scale
        var dx = 610 - dw // right bottom
        var dy = 610 - dh`,
    `        var iw = probe.width || 610
        var ih = probe.height || 610
        var boxW = 610
        var boxH = (typeof dshwIsCatSprite === 'function' && dshwIsCatSprite(url)) ? Math.round(610 * 4 / 3) : 610
        var scale = Math.min(boxW / iw, boxH / ih)
        var dw = (iw * scale / boxW) * 610
        var dh = (ih * scale / boxH) * 610
        var dx = 610 - dw // right bottom
        var dy = 610 - dh`,
    'cat_ride_jiang 3:4 hit-test box',
  )

  src = mustReplace(
    src,
    `    var assetTop = r.bottom - r.height * 0.5945`,
    `    var imgRect = (typeof img !== 'undefined' && img && img.getBoundingClientRect) ? img.getBoundingClientRect() : null
    var assetTop = (imgRect && imgRect.height > 0) ? imgRect.top : (r.bottom - r.height * 0.5945)`,
    'dynamic menu assetTop for cat_ride_jiang',
  )

  // 6b. Tap expression on whale click (single/double -> xd, triple -> grin; active only for default skin)
  src = mustReplace(
    src,
    `function whaleClick() {
  try {
    if (!bubbleOn) return`,
    `function whaleClick() {
  try {
    try { if (typeof dshwExpressionTap === 'function') dshwExpressionTap() } catch (err) {}
    try { if (typeof dshwTriggerClickQuotaRefresh === 'function') dshwTriggerClickQuotaRefresh() } catch (err) {}
    if (!bubbleOn) return`,
    'expression tap on whale click',
  )

  // 7. Mark <style> for clean disposal in global window without polluting dshwBodyNodes
  src = mustReplace(
    src,
    `styleEl.setAttribute('data-plugin', 'dsh-whale-widget')`,
    `styleEl.setAttribute('data-plugin', 'dsh-whale-widget')\nstyleEl.setAttribute('data-dshwv-style', '1')\nstyleEl.textContent = ${JSON.stringify(loadGoogleSansFlexFontFace())} + '\\n' + css\nfunction dshwDetectAgyTheme() {\n  try {\n    var b = document.body\n    var de = document.documentElement\n    if (b && b.classList) {\n      if (b.classList.contains('dark') || b.classList.contains('dark-theme') || b.classList.contains('theme-dark')) return 'dark'\n      if (b.classList.contains('light') || b.classList.contains('light-theme') || b.classList.contains('theme-light')) return 'light'\n    }\n    var dt = (de && de.dataset && (de.dataset.theme || de.dataset.colorScheme)) || ''\n    if (dt === 'light' || dt === 'dark') return dt\n    var cs = (de && window.getComputedStyle) ? String(window.getComputedStyle(de).colorScheme || '') : ''\n    if (cs.indexOf('light') >= 0 && cs.indexOf('dark') < 0) return 'light'\n    if (cs.indexOf('dark') >= 0) return 'dark'\n    if (b && window.getComputedStyle) {\n      var bg = String(window.getComputedStyle(b).backgroundColor || '')\n      var m = /rgba?\\(\\s*(\\d+)[,\\s]+(\\d+)[,\\s]+(\\d+)/i.exec(bg)\n      if (m) {\n        var lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255\n        return lum < 0.5 ? 'dark' : 'light'\n      }\n    }\n  } catch (err) {}\n  return 'dark'\n}\nfunction dshwApplyTheme() {\n  try {\n    var t = dshwDetectAgyTheme()\n    if (document.documentElement) document.documentElement.setAttribute('data-dshw-theme', t)\n  } catch (err) {}\n}\ndshwApplyTheme()\ntry {\n  if (typeof MutationObserver === 'function') {\n    var dshwThemeMo = new MutationObserver(function () { dshwApplyTheme() })\n    if (document.documentElement) dshwThemeMo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme', 'data-color-scheme'] })\n    if (document.body) dshwThemeMo.observe(document.body, { attributes: true, attributeFilter: ['class'] })\n    window.__dshwDisposeHooks = window.__dshwDisposeHooks || []\n    window.__dshwDisposeHooks.push(function () { try { dshwThemeMo.disconnect() } catch (e) {} })\n  }\n} catch (err) {}`,
    'track style tag',
  )

  // 8. Expose dshwBodyNodes & cleanup handles inside whale-widget scope
  src = mustReplace(
    src,
    `try { window.__dshWhaleRoot = root } catch (err) {}`,
    `try {
  window.__dshWhaleRoot = root
  window.__dshWhaleBodyNodes = dshwBodyNodes
  window.__xiaojiangBodyNodes = dshwBodyNodes
  window.__dshWhaleRefresh = function (manual) { try { if (!busy) refresh(manual !== false); else setTimeout(function () { refresh(manual !== false) }, 350) } catch (err) {} }
  window.__dshWhaleReloadRoles = function () { try { return loadRoles() } catch (err) {} }
  window.__dshWhaleDisablePilotOverride = function () {
    dshwPilotPollSeq += 1
    if (typeof state !== 'undefined' && state) state.linkedSkinAutoSwitch = false
    dshwApplyPilotOverride(false)
  }
  var dshwOnPanelEvent = function (ev) {
    try {
      var detail = ev && ev.detail
      if (detail && detail.hook === 'onPilotDispatch' && detail.payload) {
        var ps = detail.payload
        var linked = !(typeof state !== 'undefined' && state && state.linkedSkinAutoSwitch === false)
        var isActive = Boolean(ps.active && (Number(ps.activeCount) || 0) > 0)
        dshwApplyPilotOverride(linked && isActive)
      }
    } catch (err) {}
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('dsnp:event', dshwOnPanelEvent)
    window.__dshwDisposeHooks = window.__dshwDisposeHooks || []
    window.__dshwDisposeHooks.push(function () {
      try { window.removeEventListener('dsnp:event', dshwOnPanelEvent) } catch (e) {}
    })
  }
  window.__dshWhaleSyncPilot = function () {
    try {
      var seq = ++dshwPilotPollSeq
      return fetch('/dsh-whale/pilot-status.json', { cache: 'no-store' })
        .then(function (r) { if (!r || r.ok === false) throw new Error('pilot-status request failed'); return r.json() })
        .then(function (d) {
          // 只接受最新请求的响应；较早发出的轮询晚到不能覆盖用户刚切换的皮肤或新状态。
          if (seq !== dshwPilotPollSeq) return
          if (d && d.ok) {
            try { window.__dshWhalePilotState = d } catch (err) {}
            if (typeof state !== 'undefined' && state) {
              if (typeof d.linkedSkinAutoSwitch === 'boolean') state.linkedSkinAutoSwitch = d.linkedSkinAutoSwitch
              state.pilotDispatch = d
            }
            if (typeof dshwSyncLinkedSkinBtn === 'function') dshwSyncLinkedSkinBtn()
            dshwApplyPilotOverride(Boolean(d.linkedSkinAutoSwitch !== false && d.active && d.overrideRoleId === 'cat_ride_jiang'))
          }
          return d
        })
        .catch(function (err) { return null })
    } catch (err) { return Promise.resolve(null) }
  }
  // 挂载后立即对账一次，之后每 2 秒同步 DSH 派发状态；全局注入模式由 wrapper 跟踪并随 dispose 清理定时器。
  setTimeout(function () { try { window.__dshWhaleSyncPilot() } catch (err) {} }, 80)
  setInterval(function () { try { window.__dshWhaleSyncPilot() } catch (err) {} }, 2000)
  try { dshwExpressionInit() } catch (err) {}
  // 延后到整个脚本（含末尾注入的常量表）初始化完成后再启动发夹引擎，避免 var 赋值时序覆盖。
  setTimeout(function () { try { dshwHairpinInit() } catch (err) {} }, 0)
  window.__dshWhaleSetHairpinModel = function (rawModel) {
    dshwHairpinOverrideModel = (rawModel === null || rawModel === undefined) ? null : String(rawModel)
    dshwSyncHairpin()
    return window.__dshWhaleHairpinState()
  }
  window.__dshWhaleSetHairpinEnabled = function (enabled) {
    if (typeof state !== 'undefined' && state) state.modelHairpin = Boolean(enabled)
    if (typeof dshwSyncHairpinBtn === 'function') dshwSyncHairpinBtn()
    dshwSyncHairpin()
    return window.__dshWhaleHairpinState()
  }
  window.__dshWhaleSetClickCooldown = function (sec) {
    var next = dshwNormalizeClickCooldown(sec)
    if (typeof state !== 'undefined' && state) state.clickRefreshCooldownSec = next
    dshwSyncClickCooldownUI()
    return next
  }
  window.__dshWhaleTriggerClickRefresh = function () {
    return dshwTriggerClickQuotaRefresh()
  }
  window.__dshWhaleClickRefreshStatus = function () {
    var cdSec = dshwNormalizeClickCooldown(typeof state !== 'undefined' && state ? state.clickRefreshCooldownSec : 15)
    var rem = cdSec > 0 && dshwLastClickQuotaRefreshAt > 0
      ? Math.max(0, cdSec * 1000 - (Date.now() - dshwLastClickQuotaRefreshAt))
      : 0
    return {
      cooldownSec: cdSec,
      lastAt: dshwLastClickQuotaRefreshAt,
      inFlight: dshwClickRefreshInFlight,
      remainingMs: rem,
    }
  }
  window.__dshWhaleHairpinState = function () {
    var roleId = dshwHairpinLastRoleId || dshwEffectiveHairpinRoleId()
    return {
      enabled: !(typeof state !== 'undefined' && state && state.modelHairpin === false),
      rawModel: dshwHairpinLastRawModel,
      selectorModel: dshwHairpinLastSelectorModel,
      sessionModel: dshwHairpinSessionModel,
      phase: dshwHairpinLastPhase,
      isOrchestrator: dshwHairpinLastIsOrch,
      isWorking: dshwHairpinLastIsWorking,
      element: dshwHairpinLastElementKey || null,
      roleId: roleId,
      anchor: dshwHairpinAnchorFor(roleId),
    }
  }
  window.__dshWhaleToast = function (msg, kind, ms) { try { dshwvToast(msg, kind || 'ok', ms || 4500) } catch (err) {} }
  window.__dshWhaleBubbleNotice = function (line1, line2, line3, ms) {
    try {
      var m1 = String(line1 || '周额度已重置')
      var m2 = String(line2 || '已自动续跑')
      var m3 = String(line3 || '')
      if (typeof bubbleOn !== 'undefined' && bubbleOn && typeof sceneOpen === 'function' && typeof applyBubbleLines === 'function') {
        var lines = [{ s: 'A', t: m1 }, { s: 'B', t: m2 }]
        if (m3) lines.push({ s: 'C', t: m3 })
        sceneOpen('random', function () {
          bubbleRandomActive = true
          bubbleRandomLines = lines
          applyBubbleLines(lines)
        }, typeof ms === 'number' ? ms : 5500)
      } else {
        dshwvToast(m1 + ' · ' + m2 + (m3 ? ' (' + m3 + ')' : ''), 'ok', typeof ms === 'number' ? ms : 4500)
      }
    } catch (err) {}
  }
} catch (err) {}`,
    'expose bodyNodes',
  )

  // 9. Remove built-in ledger button, disable ledger panel, and remove deleted built-in GIF refs
  src = mustReplace(
    src,
    `menuBox.appendChild(usageNavRow)`,
    `usageNavRow.style.display = 'none'\nmenuBox.appendChild(usageNavRow)`,
    'hide usageNavRow by default',
  )
  src = mustReplace(
    src,
    `function toggleUsagePanel() {
  if (usagePanelOpen) { hideUsageSub(); return }
  showUsageSub()
}`,
    `function toggleUsagePanel() { return }`,
    'disable toggleUsagePanel',
  )
  src = mustReplace(
    src,
    `function setUsageNavBtn(inUsage) {
  try {
    usageRecBtn.textContent = inUsage ? '‹ 返回' : '- = 小鲸鱼记账 = -'
    usageRecBtn.title = inUsage ? '返回主菜单' : '查看今日/近7天/全部消费记录'
  } catch (err) {}
}`,
    `function setUsageNavBtn(inUsage) {
  try {
    usageNavRow.style.display = inUsage ? '' : 'none'
    usageRecBtn.textContent = inUsage ? '‹ 返回' : ''
    usageRecBtn.title = inUsage ? '返回主菜单' : ''
  } catch (err) {}
}`,
    'setUsageNavBtn only show back button for about view',
  )
  src = mustReplace(
    src,
    `function showUsageSub() {`,
    `function showUsageSub() { return; } function __unusedShowUsageSub() {`,
    'disable showUsageSub',
  )
  src = mustReplace(
    src,
    `      { type: 'image', imgId: 'bimg_money1', size: 6, imgScale: 0.4 },\n`,
    ``,
    'remove bimg_money1 default ref',
  )
  src = mustReplace(
    src,
    `                                                             "type":  "image",
                                                             "imgId":  "bimg_petpet",
                                                             "size":  6`,
    `                                                             "type":  "text",
                                                             "text":  "",
                                                             "size":  1`,
    'remove bimg_petpet from BUBBLE_DEFAULT_ITEMS',
  )
  src = mustReplace(
    src,
    `              {
                type: "image",
                imgId: "bimg_petpet",
                size: 6
              }`,
    `              {
                type: "text",
                text: "",
                size: 1
              }`,
    'remove bimg_petpet from bubbleDefaultSecondModules',
  )

  // 10. Trim built-in sound presets & event fallbacks to single 默认 (fx1)
  src = mustReplace(
    src,
    `    question: { on: true, soundOn: false, sel: 'frag:ask_a', vol: 1, autoClose: true, ttlSec: 180, bubbleOn: true },
    approval: { on: true, soundOn: false, sel: 'frag:approve_a', vol: 1, autoClose: true, ttlSec: 180, bubbleOn: true },`,
    `    question: { on: true, soundOn: false, sel: 'preset:fx1:press', vol: 1, autoClose: true, ttlSec: 180, bubbleOn: true },
    approval: { on: true, soundOn: false, sel: 'preset:fx1:press', vol: 1, autoClose: true, ttlSec: 180, bubbleOn: true },`,
    'soundEventDefaults fx1 fallback',
  )

  src = mustReplace(
    src,
    `        bufTaskEndSel = 'frag:cost_a' // v859 = 宿主 usageSettingsDefaults().taskEnd.sel
        bufTaskEndKeep = 'frag:cost_a' // v859 = 宿主 usageSettingsDefaults().taskEnd.sel`,
    `        bufTaskEndSel = 'preset:fx1:press' // 默认回退到内置默认音效
        bufTaskEndKeep = 'preset:fx1:press' // 默认回退到内置默认音效`,
    'taskEnd reset fx1 fallback',
  )

  src = mustReplace(
    src,
    `audioGroupBtnLabel.textContent = '小黄鸭'`,
    `audioGroupBtnLabel.textContent = '默认'`,
    'preset label 默认',
  )

  src = mustReplace(
    src,
    `  var pre = [
    ['preset:duck:press', '小黄鸭·按下'], ['preset:duck:release', '小黄鸭·松开'],
    ['preset:fx1:press', '音效1·按下'], ['preset:fx1:release', '音效1·松开'],
  ]`,
    `  var pre = [
    ['preset:fx1:press', '默认·按下'], ['preset:fx1:release', '默认·松开'],
  ]`,
    'preset dropdown 默认 only',
  )

  src = mustReplace(
    src,
    `      var chosen = 'preset:duck:press'`,
    `      var chosen = 'preset:fx1:press'`,
    'default chosen fx1',
  )

  src = mustReplace(
    src,
    `audioEditPressBtn.textContent = '小黄鸭·按下'`,
    `audioEditPressBtn.textContent = '默认·按下'`,
    'audioEditPressBtn 默认',
  )

  src = mustReplace(
    src,
    `audioEditReleaseBtn.textContent = '小黄鸭·松开'`,
    `audioEditReleaseBtn.textContent = '默认·松开'`,
    'audioEditReleaseBtn 默认',
  )

  src = mustReplace(
    src,
    `  return id === 'duck' ? '小黄鸭' : (id === 'fx1' ? '音效1' : id)`,
    `  return (id === 'duck' || id === 'fx1' || id === 'default') ? '默认' : id`,
    'audioGroupName 默认',
  )

  // Keep bottom-anchored spring press-rebound active for direct pointer taps even when OS disables motion.
  src = mustReplace(
    src,
    `'@media (prefers-reduced-motion: reduce){.dshwv-hairpin{transition:none}}',`,
    `'@media (prefers-reduced-motion: reduce){.dshwv-hairpin{transition:none}}',`,
    'verify hairpin reduced-motion rule',
  )

  return src
}

function renderGlobalOverlayClientScript({ version = '1.0.0', initialRoleId = '', bridgeToken = '', buildSig = OVERLAY_SIG_PLACEHOLDER } = {}) {
  const adaptedBody = buildAdaptedWhaleWidgetBody()
  return `(() => {
  const VERSION = ${JSON.stringify(String(version || ''))};
  const BUILD_SIG = ${JSON.stringify(buildSig)};
  const BRIDGE_TOKEN = ${JSON.stringify(String(bridgeToken || ''))};
  if (globalThis.__dshWhaleOverlay?.version === VERSION && globalThis.__dshWhaleOverlay?.sig === BUILD_SIG && globalThis.__dshWhaleOverlay?.bridgeToken === BRIDGE_TOKEN && globalThis.__dshWhaleOverlay?.healthy) {
    return { status: 'already-active' };
  }
  try { globalThis.__dshWhaleOverlay?.dispose?.(); } catch {}
  try {
    if (globalThis.__xiaojiangOverlay && typeof globalThis.__xiaojiangOverlay.dispose === 'function') {
      globalThis.__xiaojiangOverlay.dispose();
    }
    delete globalThis.__xiaojiangOverlay;
    for (const staleEl of globalThis.document?.querySelectorAll?.('.xj-root, .xj-menu, style[data-xj-style]') || []) {
      staleEl.remove();
    }
  } catch {}

  const nativeDoc = globalThis.document;
  if (!nativeDoc?.body) return { status: 'waiting-body' };

  const pendingBridge = new Map();
  let reqSeq = 0;
  const mediaCache = new Map();
  const mediaInFlight = new Map();
  const timers = new Set();
  const observers = new Set();

  function trackSetInterval(fn, ms, ...args) {
    const id = globalThis.setInterval(fn, ms, ...args);
    timers.add({ type: 'interval', id });
    return id;
  }
  function trackClearInterval(id) {
    globalThis.clearInterval(id);
  }
  function trackSetTimeout(fn, ms, ...args) {
    const id = globalThis.setTimeout(fn, ms, ...args);
    timers.add({ type: 'timeout', id });
    return id;
  }
  function trackClearTimeout(id) {
    globalThis.clearTimeout(id);
  }

  function callHostBridge(kind, payload) {
    return new Promise((resolve, reject) => {
      if (typeof globalThis.__dshWhaleHostBridge !== 'function') {
        reject(new Error('__dshWhaleHostBridge unavailable'));
        return;
      }
      const id = ++reqSeq;
      const timer = globalThis.setTimeout(() => {
        pendingBridge.delete(id);
        reject(new Error('Whale host bridge timeout'));
      }, 26000);
      pendingBridge.set(id, { resolve, reject, timer });
      try {
        globalThis.__dshWhaleHostBridge(JSON.stringify({ id, kind, token: BRIDGE_TOKEN, ...payload }));
      } catch (err) {
        globalThis.clearTimeout(timer);
        pendingBridge.delete(id);
        reject(err);
      }
    });
  }

  globalThis.__dshWhaleBridgeRecv = (id, reply, token) => {
    if (BRIDGE_TOKEN && token !== BRIDGE_TOKEN) return;
    const entry = pendingBridge.get(id);
    if (!entry) return;
    globalThis.clearTimeout(entry.timer);
    pendingBridge.delete(id);
    if (reply && reply.bridgeError) entry.reject(new Error(reply.bridgeError));
    else entry.resolve(reply);
  };

  function parseWhaleRel(raw) {
    const s = String(raw || '');
    const idx = s.indexOf('/dsh-whale/');
    if (idx >= 0) return s.slice(idx);
    const xIdx = s.indexOf('/xiaojiang/');
    return xIdx >= 0 ? ('/dsh-whale/' + s.slice(xIdx + '/xiaojiang/'.length)) : null;
  }

  function b64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function resolveWhaleMedia(rawUrl) {
    const rel = parseWhaleRel(rawUrl);
    if (!rel) return null;
    if (mediaCache.has(rel)) return mediaCache.get(rel);
    if (mediaInFlight.has(rel)) return mediaInFlight.get(rel);
    const p = (async () => {
      try {
        const res = await callHostBridge('http', { method: 'GET', url: rel, body: '' });
        if (!res || res.status >= 400 || !res.bodyBase64) return null;
        const ct = (res.headers && res.headers['content-type']) || 'application/octet-stream';
        const mime = String(ct).split(';')[0].trim() || 'application/octet-stream';
        const resolved = res.bodyBase64.length > 1500000
          ? URL.createObjectURL(new Blob([b64ToUint8(res.bodyBase64)], { type: mime }))
          : ('data:' + mime + ';base64,' + res.bodyBase64);
        mediaCache.set(rel, resolved);
        return resolved;
      } catch {
        return null;
      } finally {
        mediaInFlight.delete(rel);
      }
    })();
    mediaInFlight.set(rel, p);
    return p;
  }

  // Push live renderer quota via official cloudCodeService.retrieveUserQuotaSummary(forceRefresh)
  let cachedQuotaSvc = null;
  let cachedQuotaStore = null;
  function findQuotaHandles() {
    if (cachedQuotaSvc && typeof cachedQuotaSvc.retrieveUserQuotaSummary === 'function') {
      return { svc: cachedQuotaSvc, store: cachedQuotaStore };
    }
    const inspectFiber = (rootFiber, maxNodes) => {
      let svc = null;
      let store = null;
      const visited = new Set();
      const stack = rootFiber ? [rootFiber] : [];
      while (stack.length && visited.size < maxNodes) {
        const n = stack.pop();
        if (!n || visited.has(n)) continue;
        visited.add(n);
        if (n.tag === 10 && n.memoizedProps && n.memoizedProps.value !== undefined) {
          const v = n.memoizedProps.value;
          if (v && typeof v === 'object') {
            if (!svc && v.core && v.core.cloudCodeService && typeof v.core.cloudCodeService.retrieveUserQuotaSummary === 'function') {
              svc = v.core.cloudCodeService;
            } else if (!svc && typeof v.retrieveUserQuotaSummary === 'function') {
              svc = v;
            }
            if (!store && v.store && typeof v.store.getState === 'function') store = v.store;
          }
          if (svc && store) break;
        }
        if (n.child) stack.push(n.child);
        if (n.sibling) stack.push(n.sibling);
      }
      return { svc, store };
    };
    const els = [
      nativeDoc.querySelector('[aria-label="Message input"]'),
      nativeDoc.querySelector('a[href="/customizations"]'),
      nativeDoc.getElementById('root')?.firstElementChild,
      nativeDoc.body?.firstElementChild,
    ].filter(Boolean);
    for (const el of els) {
      const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      if (!fk) continue;
      for (let n = el[fk]; n; n = n.return) {
        if (n.tag === 10 && n.memoizedProps?.value !== undefined) {
          const v = n.memoizedProps.value;
          if (v && typeof v === 'object') {
            if (!cachedQuotaSvc && v.core && v.core.cloudCodeService && typeof v.core.cloudCodeService.retrieveUserQuotaSummary === 'function') {
              cachedQuotaSvc = v.core.cloudCodeService;
            } else if (!cachedQuotaSvc && typeof v.retrieveUserQuotaSummary === 'function') {
              cachedQuotaSvc = v;
            }
            if (!cachedQuotaStore && typeof v?.store?.getState === 'function') cachedQuotaStore = v.store;
          }
        }
        if (cachedQuotaSvc && cachedQuotaStore) break;
      }
      if (cachedQuotaSvc && cachedQuotaStore) break;
    }
    if (!cachedQuotaSvc || !cachedQuotaStore) {
      const rootEl = nativeDoc.getElementById('root');
      const rootKey = rootEl && Object.keys(rootEl).find((k) => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'));
      if (rootKey) {
        const found = inspectFiber(rootEl[rootKey], 15000);
        if (!cachedQuotaSvc && found.svc) cachedQuotaSvc = found.svc;
        if (!cachedQuotaStore && found.store) cachedQuotaStore = found.store;
      }
    }
    return { svc: cachedQuotaSvc, store: cachedQuotaStore };
  }
  async function syncRendererQuota(options = {}) {
    const forceRefresh = Boolean(options && options.forceRefresh);
    try {
      const { svc, store } = findQuotaHandles();
      if (!svc) return false;
      const q = await svc.retrieveUserQuotaSummary(forceRefresh);
      const groups = q?.response?.groups;
      if (!Array.isArray(groups) || !groups.length) return false;
      const st = store ? store.getState() : null;
      await callHostBridge('http', {
        method: 'POST',
        url: '/dsh-whale/agy-quota-push.json',
        body: JSON.stringify({
          groups,
          planStatus: st?.userStatus?.planStatus || null,
          userTier: st?.userStatus?.userTier || null,
        }),
      });
      return true;
    } catch {
      cachedQuotaSvc = null;
      return false;
    }
  }

  let lastQuotaPushAt = 0;

  async function scopedFetch(input, init = {}) {
    const rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
    let rel = parseWhaleRel(rawUrl);
    if (!rel) return globalThis.fetch(input, init);

    if (rel.split('?')[0] === '/dsh-whale/balance.json') {
      const now = Date.now();
      const isClickRefresh = rel.includes('trigger=click') || rel.includes('forceRefresh=1');
      if (isClickRefresh) {
        lastQuotaPushAt = now;
        const pushed = await syncRendererQuota({ forceRefresh: true }).catch(() => false);
        if (pushed && !rel.includes('rendererSynced=')) {
          rel = rel + (rel.includes('?') ? '&' : '?') + 'rendererSynced=1';
        }
      } else if (rel.includes('refresh=1') || now - lastQuotaPushAt > 25000) {
        lastQuotaPushAt = now;
        await syncRendererQuota({ forceRefresh: false }).catch(() => {});
      }
    }

    const method = String(init?.method || (input && typeof input === 'object' && input.method) || 'GET').toUpperCase();
    let bodyText = '';
    const rawBody = init?.body;
    if (typeof rawBody === 'string') bodyText = rawBody;
    else if (rawBody instanceof ArrayBuffer) bodyText = new TextDecoder().decode(rawBody);
    else if (ArrayBuffer.isView(rawBody)) bodyText = new TextDecoder().decode(rawBody);

    const payload = await callHostBridge('http', { method, url: rel, body: bodyText });
    const status = Number(payload?.status) || 200;
    const headers = payload?.headers && typeof payload.headers === 'object' ? payload.headers : {};
    if (status === 204 || status === 304) return new Response(null, { status, headers });
    if (payload?.isBinary && typeof payload.bodyBase64 === 'string') {
      const bytes = payload.bodyBase64 ? b64ToUint8(payload.bodyBase64) : new Uint8Array(0);
      return new Response(bytes, { status, headers });
    }
    return new Response(String(payload?.bodyText ?? ''), { status, headers });
  }

  const NativeAudio = globalThis.Audio;
  function wrapImgElement(el) {
    if (!el || el._dshwPatchedImg) return el;
    el._dshwPatchedImg = true;
    const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    if (desc && desc.configurable) {
      Object.defineProperty(el, 'src', {
        configurable: true,
        enumerable: true,
        get() {
          return this._dshwRawSrc ?? desc.get.call(this);
        },
        set(val) {
          const s = String(val ?? '');
          const rel = parseWhaleRel(s);
          if (!rel) {
            this._dshwRawSrc = null;
            desc.set.call(this, s);
            return;
          }
          this._dshwRawSrc = rel;
          const cached = mediaCache.get(rel);
          if (cached) {
            desc.set.call(this, cached);
            return;
          }
          resolveWhaleMedia(rel).then((resolved) => {
            if (this._dshwRawSrc !== rel) return;
            if (resolved) desc.set.call(this, resolved);
            else { try { this.dispatchEvent(new Event('error')); } catch {} }
          });
        },
      });
    }
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = function (name, val) {
      if (String(name || '').toLowerCase() === 'src' && String(val || '').includes('/dsh-whale/')) {
        el.src = val;
        return;
      }
      return origSetAttr(name, val);
    };
    return el;
  }

  function resolveSubtreeAssets(node) {
    if (!node || !(node instanceof Element)) return;
    if (node.tagName.toLowerCase() === 'image') {
      const href = node.getAttribute('href') || node.getAttribute('xlink:href');
      if (href && href.includes('/dsh-whale/')) {
        const rel = parseWhaleRel(href);
        if (rel) {
          resolveWhaleMedia(rel).then((resolved) => {
            if (resolved) node.setAttribute('href', resolved);
          });
        }
      }
    } else if (node instanceof HTMLImageElement) {
      const s = node.getAttribute('src');
      if (s && s.includes('/dsh-whale/')) {
        wrapImgElement(node);
        node.src = s;
      }
    }
    const children = node.querySelectorAll('img, image');
    for (const ch of children) resolveSubtreeAssets(ch);
  }

  function observeWhaleSubtree(node) {
    if (!node || !(node instanceof Element) || node._dshwObserved) return;
    node._dshwObserved = true;
    resolveSubtreeAssets(node);
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes') resolveSubtreeAssets(m.target);
        else {
          for (const n of m.addedNodes) resolveSubtreeAssets(n);
        }
      }
    });
    mo.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href', 'xlink:href'] });
    observers.add(mo);
  }

  function ScopedAudio(src) {
    const a = new NativeAudio();
    const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    if (desc && desc.configurable) {
      Object.defineProperty(a, 'src', {
        configurable: true,
        enumerable: true,
        get() { return this._dshwRawSrc ?? desc.get.call(this); },
        set(val) {
          const s = String(val ?? '');
          const rel = parseWhaleRel(s);
          if (!rel) {
            this._dshwRawSrc = null;
            desc.set.call(this, s);
            return;
          }
          this._dshwRawSrc = rel;
          const cached = mediaCache.get(rel);
          if (cached) { desc.set.call(this, cached); return; }
          resolveWhaleMedia(rel).then((resolved) => {
            if (this._dshwRawSrc === rel && resolved) desc.set.call(this, resolved);
          });
        },
      });
    }
    if (src !== undefined) a.src = src;
    return a;
  }
  ScopedAudio.prototype = NativeAudio.prototype;

  const NativeImage = globalThis.Image;
  function ScopedImage(w, h) {
    const imgEl = arguments.length >= 2 ? new NativeImage(w, h) : (arguments.length === 1 ? new NativeImage(w) : new NativeImage());
    return wrapImgElement(imgEl);
  }
  ScopedImage.prototype = NativeImage.prototype;

  const scopedDocument = new Proxy(nativeDoc, {
    get(target, prop) {
      if (prop === 'createElement') {
        return function (tag, options) {
          const el = target.createElement(tag, options);
          if (typeof tag === 'string' && tag.toLowerCase() === 'img') {
            return wrapImgElement(el);
          }
          if (typeof tag === 'string' && tag.toLowerCase() === 'div') {
            // Delay class check to catch root/popups/menus created by whale
            queueMicrotask(() => {
              if (el.className && typeof el.className === 'string' && el.className.includes('dshwv-')) {
                observeWhaleSubtree(el);
              }
            });
          }
          return el;
        };
      }
      const val = Reflect.get(target, prop, target);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  // Start initial quota push asynchronously before booting widget
  syncRendererQuota().catch(() => {});

  globalThis.__DSHW_MOUNT_ANYWHERE__ = true;
  globalThis.__DSHW_INITIAL_ROLE_ID__ = ${JSON.stringify(String(initialRoleId || ''))};
  (function (fetch, Audio, Image, document, setInterval, clearInterval, setTimeout, clearTimeout) {
    ${adaptedBody}
  })(scopedFetch, ScopedAudio, ScopedImage, scopedDocument, trackSetInterval, trackClearInterval, trackSetTimeout, trackClearTimeout);

  if (globalThis.__dshWhaleRoot) observeWhaleSubtree(globalThis.__dshWhaleRoot);
  if (Array.isArray(globalThis.__dshWhaleBodyNodes)) {
    for (const n of globalThis.__dshWhaleBodyNodes) observeWhaleSubtree(n);
  }

  globalThis.__dshWhaleOverlay = {
    version: VERSION,
    sig: BUILD_SIG,
    bridgeToken: BRIDGE_TOKEN,
    get healthy() {
      return Boolean(globalThis.__dshWhaleRoot && globalThis.__dshWhaleRoot.isConnected);
    },
    refresh() {
      syncRendererQuota().then(() => {
        try { globalThis.__dshWhaleRefresh?.(true); } catch {}
      }).catch(() => {});
    },
    dispose() {
      for (const mo of observers) {
        try { mo.disconnect(); } catch {}
      }
      observers.clear();
      for (const t of timers) {
        try {
          if (t.type === 'interval') globalThis.clearInterval(t.id);
          else globalThis.clearTimeout(t.id);
        } catch {}
      }
      timers.clear();
      if (Array.isArray(globalThis.__dshwDisposeHooks)) {
        for (const fn of globalThis.__dshwDisposeHooks) { try { fn(); } catch {} }
        globalThis.__dshwDisposeHooks = [];
      }
      if (Array.isArray(globalThis.__dshWhaleBodyNodes)) {
        for (const el of globalThis.__dshWhaleBodyNodes) {
          try { if (el && el.parentNode) el.parentNode.removeChild(el); } catch {}
        }
      }
      for (const orphan of nativeDoc.querySelectorAll('.dshwv-root, .dshwv-menu, style[data-dshwv-style]')) {
        try { orphan.remove(); } catch {}
      }
      for (const entry of pendingBridge.values()) {
        globalThis.clearTimeout(entry.timer);
        entry.reject(new Error('Disposed'));
      }
      pendingBridge.clear();
      delete globalThis.__dshWhaleWidget;
      delete globalThis.__dshWhaleInit;
      delete globalThis.__dshWhaleRoot;
      if (globalThis.__xiaojiangBodyNodes === globalThis.__dshWhaleBodyNodes) {
        delete globalThis.__xiaojiangBodyNodes;
      }
      delete globalThis.__dshWhaleBodyNodes;
      delete globalThis.__dshWhaleRefresh;
      delete globalThis.__dshWhaleSetHairpinModel;
      delete globalThis.__dshWhaleSetHairpinEnabled;
      delete globalThis.__dshWhaleHairpinState;
      delete globalThis.__dshWhaleToast;
      delete globalThis.__dshWhaleBubbleNotice;
      delete globalThis.__DSHW_MOUNT_ANYWHERE__;
      delete globalThis.__DSHW_INITIAL_ROLE_ID__;
      delete globalThis.__dshWhaleOverlay;
    },
  };
  return { status: 'mounted', version: VERSION };
})();`;
}

// 签名覆盖完整的外层客户端模板（含桥接、作用域隔离、资源解析、重注清理）与适配后的挂件源码；
// 不把随机 bridgeToken 或首次角色算入，避免每次挂载无意义失效。
export function computeOverlayBuildSig({ version = '1.0.0' } = {}) {
  const template = renderGlobalOverlayClientScript({ version, initialRoleId: '', bridgeToken: '', buildSig: OVERLAY_SIG_PLACEHOLDER })
  return hashOverlayClientTemplate(template)
}

// 内嵌挂件脚本由宿主路由按需返回；保留适配后的完整联动、角色对账和气泡逻辑。
export function buildEmbeddedWhaleWidgetScript() {
  return 'window.__DSHW_MOUNT_ANYWHERE__ = true;\n' + buildAdaptedWhaleWidgetBody()
}

export function buildGlobalOverlayClientScript({ version = '1.0.0', initialRoleId = '', bridgeToken = '' } = {}) {
  const buildSig = computeOverlayBuildSig({ version })
  return renderGlobalOverlayClientScript({ version, initialRoleId, bridgeToken, buildSig })
}
