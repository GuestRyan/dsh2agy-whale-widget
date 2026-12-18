import crypto from 'node:crypto'
import http from 'node:http'

// 仅用于测试的最小 CDP WebSocket 对端：记录宿主下发的求值表达式，不执行页面脚本。
function encodeServerFrame(payload, opcode = 1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8')
  let header
  if (data.length < 126) { header = Buffer.alloc(2); header[1] = data.length }
  else if (data.length < 65536) { header = Buffer.alloc(4); header[1] = 126; header.writeUInt16BE(data.length, 2) }
  else { header = Buffer.alloc(10); header[1] = 127; header.writeBigUInt64BE(BigInt(data.length), 2) }
  header[0] = 0x80 | opcode
  return Buffer.concat([header, data])
}

export async function startFakeCdpServer() {
  const state = { checkResult: false, evalRecords: [], newDocScripts: [], removedScripts: [], sockets: new Set(), targetUrl: '', port: 0 }
  const server = http.createServer((req, res) => {
    if (req.url === '/json/list') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify([{ id: 'hub-1', type: 'page', title: 'Antigravity', url: state.targetUrl, webSocketDebuggerUrl: `ws://127.0.0.1:${state.port}/devtools/page/1` }]))
      return
    }
    res.writeHead(404); res.end('not found')
  })
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key']
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n')
    state.sockets.add(socket)
    socket.on('close', () => state.sockets.delete(socket))
    socket.on('error', () => state.sockets.delete(socket))
    let pending = Buffer.alloc(0)
    const send = (obj) => { if (!socket.destroyed) socket.write(encodeServerFrame(JSON.stringify(obj))) }
    const handleMessage = (raw) => {
      let msg; try { msg = JSON.parse(raw) } catch { return }
      if (!Number.isInteger(msg.id) || !msg.method) return { send: () => {} };
      const reply = (result = {}) => send({ id: msg.id, result })
      if (msg.method === 'Page.getFrameTree') return reply({ frameTree: { frame: { id: 'main-frame' } } })
      if (msg.method === 'Runtime.enable' || msg.method === 'Page.enable' || msg.method === 'Runtime.addBinding') return reply({})
      if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') { state.newDocScripts.push(String(msg.params?.source || '')); return reply({ identifier: `script-${state.newDocScripts.length}` }) }
      if (msg.method === 'Page.removeScriptToEvaluateOnNewDocument') { state.removedScripts.push(msg.params?.identifier || ''); return reply({}) }
      if (msg.method === 'Runtime.evaluate') {
        const expression = String(msg.params?.expression || '')
        if (expression.includes('navigator.userAgent') && expression.startsWith('Boolean(')) {
          state.evalRecords.push({ kind: 'probe', expression }); return reply({ result: { type: 'boolean', value: true } })
        }
        if (expression.startsWith("document.readyState !== 'loading'")) {
          state.evalRecords.push({ kind: 'check', expression }); return reply({ result: { type: 'boolean', value: state.checkResult } })
        }
        if (expression.length > 10000) { state.evalRecords.push({ kind: 'inject', expression }); return reply({ result: { type: 'object', value: { status: 'fixture-mount' } } }) }
        state.evalRecords.push({ kind: 'other', expression }); return reply({ result: { type: 'undefined' } })
      }
      return reply({})
    }
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk])
      while (pending.length >= 2) {
        const opcode = pending[0] & 0x0f
        const masked = Boolean(pending[1] & 0x80)
        let len = pending[1] & 0x7f, off = 2
        if (len === 126) { if (pending.length < 4) return; len = pending.readUInt16BE(2); off = 4 }
        else if (len === 127) { if (pending.length < 10) return; len = Number(pending.readBigUInt64BE(2)); off = 10 }
        const maskLen = masked ? 4 : 0
        if (pending.length < off + maskLen + len) return
        const mask = masked ? pending.subarray(off, off + 4) : null
        const payload = Buffer.from(pending.subarray(off + maskLen, off + maskLen + len))
        if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]
        pending = pending.subarray(off + maskLen + len)
        if (opcode === 8) { try { socket.write(encodeServerFrame(payload, 8)) } catch {} socket.end(); return }
        if (opcode === 9) { socket.write(encodeServerFrame(payload, 10)); continue }
        if (opcode === 1) handleMessage(payload.toString('utf8'))
      }
    })
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  state.port = server.address().port
  state.targetUrl = `http://127.0.0.1:${state.port}/antigravity`
  return {
    state,
    async close() {
      for (const s of state.sockets) { try { s.destroy() } catch {} }
      state.sockets.clear()
      await new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
