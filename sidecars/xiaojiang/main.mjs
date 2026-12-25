import http from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createWhaleHost, PLUGIN_VERSION } from '../../lib/whale-host.mjs'
import { startGlobalWhaleOverlay } from '../../lib/global-window-host.mjs'

let host = null
let overlay = null
let server = null

function authorized(req, url, token) {
  const q = url.searchParams.get('token') || ''
  const h = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  const candidate = q || h
  if (!candidate || candidate.length !== token.length) return false
  return timingSafeEqual(Buffer.from(candidate, 'utf8'), Buffer.from(token, 'utf8'))
}

async function main() {
  const token = randomBytes(24).toString('base64url')
  host = await createWhaleHost()

  server = http.createServer(async (req, res) => {
    try {
      const origin = String(req.headers.origin || '')
      if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin)
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS')
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization')
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }
      const parsed = new URL(req.url || '/', 'http://127.0.0.1')
      if (!authorized(req, parsed, token)) {
        res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"Unauthorized"}')
        return
      }
      if (parsed.pathname === '/healthz') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: true, version: PLUGIN_VERSION, overlay: overlay?.getStatus?.() || null }))
        return
      }
      if (!parsed.pathname.startsWith('/xiaojiang/') && !parsed.pathname.startsWith('/dsh-whale/') && !parsed.pathname.startsWith('/agy-whale/')) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"Not found"}')
        return
      }
      const chunks = []
      for await (const ch of req) chunks.push(ch)
      const payload = await host.invokeWhaleRoute({
        method: req.method || 'GET',
        url: parsed.pathname + parsed.search,
        body: Buffer.concat(chunks),
      })
      if (!payload.isBinary && payload.bodyText) payload.bodyText = host.redactSecrets(payload.bodyText)
      res.writeHead(payload.status || 200, payload.headers || { 'content-type': 'application/json; charset=utf-8' })
      if (payload.isBinary) res.end(Buffer.from(payload.bodyBase64 || '', 'base64'))
      else res.end(payload.bodyText || '')
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(host?.redactSecrets?.(String(err?.message || err)) || String(err?.message || err))
    }
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  overlay = startGlobalWhaleOverlay({ host, version: PLUGIN_VERSION, role: 'sidecar' })
}

async function shutdown() {
  try { await overlay?.dispose?.({ keepInPage: false }) } catch {}
  try { server?.close?.() } catch {}
  try { host?.dispose?.() } catch {}
  process.exit(0)
}

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, shutdown)

main().catch((err) => {
  console.error('[xiaojiang-sidecar] fatal:', err?.message || err)
  process.exit(1)
})
