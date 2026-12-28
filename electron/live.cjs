/**
 * GO LIVE: a link anyone can open to hear the master mix, and an invite for a guest co-DJ.
 *
 * This server only carries the calls' set-up messages (WebRTC signalling) and the listener page
 * (listen.html); the sound itself goes straight from the app to each listener as a WebRTC call.
 * On GO LIVE the app asks the home router to open the server's port (UPnP / NAT-PMP, portmap.cjs)
 * and builds the link from the line's public address: no account, no outside relay. When the router
 * cannot (double NAT, carrier NAT, UPnP off), the app says why and what to forward by hand.
 * The set is on air at once; the internet link comes a little later (`link`: opening, ready, failed), and
 * only after it answered from the internet. A tunnel that dies mid-set is opened again, with a new address.
 * Plain http is enough: a page only receiving a WebRTC call needs no secure context.
 *
 * Two secrets, both new on every GO LIVE: `k` lets a page listen, `g` lets one guest app in to
 * control a deck. Without the right one, every request gets a 403.
 *
 * No dependency: the WebSocket protocol (RFC 6455) is handled here, text frames only.
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { addresses, localName } = require('./remote.cjs')
const { openPort } = require('./portmap.cjs')
const { openTunnel, probe } = require('./tunnel.cjs')

const PORT = 7380
const MAX_LISTENERS = 40 // hard ceiling; the app turns newcomers away sooner when the upload is full (live.ts)
const MAX_GUESTS = 1
const MAX_FRAME = 64 * 1024 // a call description with all its network candidates is a few KB
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const PAGE = path.join(__dirname, 'listen.html')

function same(a, b) {
  const x = Buffer.from(String(a ?? ''))
  const y = Buffer.from(String(b ?? ''))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

/** One WebSocket frame from the server (never masked). */
function frame(text, opcode = 1) {
  const body = Buffer.from(text)
  const n = body.length
  let head
  if (n < 126) head = Buffer.from([0x80 | opcode, n])
  else if (n <= 0xffff) {
    head = Buffer.alloc(4)
    head[0] = 0x80 | opcode
    head[1] = 126
    head.writeUInt16BE(n, 2)
  } else {
    head = Buffer.alloc(10)
    head[0] = 0x80 | opcode
    head[1] = 127
    head.writeBigUInt64BE(BigInt(n), 2)
  }
  return Buffer.concat([head, body])
}

/**
 * @param {{ onSignal(ev: { t: 'join' | 'leave' | 'msg' | 'link', id?: number, role?: 'listen' | 'guest', msg?: object }): void, tunnel?: typeof openTunnel, router?: typeof openPort }} opts
 */
function createLive({ onSignal, tunnel: open = openTunnel, router = openPort }) {
  let server = null
  let port = 0
  let mapping = null // the router's port mapping (portmap.cjs openPort result)
  let reach = 'off' // 'checking' while asking the router, then its answer
  let listenCode = ''
  let guestCode = ''
  const clients = new Map() // id → { socket, role, alive }
  let nextId = 1
  let pinger = null
  let link = 'off' // the internet link: 'opening', 'ready' or 'failed'
  let tested = false // the link answered from the internet (a router's own link may not be testable from inside)
  let set = 0 // goes up on every start and stop: an answer that comes for an older set is dropped
  const word = crypto.randomBytes(12).toString('hex') // what /up answers, so the test knows it is this app
  let tunnel = null // ngrok or Cloudflare (tunnel.cjs openTunnel result): when it opens, the link goes through it
  // Plan B for listeners whose network blocks the WebRTC call: the same master as a plain audio
  // stream (WebM/Opus), served over http, so it passes any tunnel. The app records one file per
  // listener from the moment it asks, so each starts with a clean header.
  const streams = new Map() // id → response

  const count = (role) => [...clients.values()].filter((c) => c.role === role).length

  const info = () => {
    const lan = addresses()[0]
    const q = (base) => ({
      listen: base ? base + '/?k=' + listenCode : '',
      guest: base ? base + '/?g=' + guestCode : '',
    })
    return {
      on: !!server,
      port,
      public: q(tunnel?.url ? tunnel.url : mapping?.publicIp ? 'http://' + mapping.publicIp + ':' + (mapping.port || port) : ''),
      lan: q(server && lan ? 'http://' + (localName() || lan) + ':' + port : ''),
      lanIp: q(server && lan ? 'http://' + lan + ':' + port : ''),
      local: q(server ? 'http://127.0.0.1:' + port : ''),
      // How the internet reaches this server: 'open' (port opened, router holds the public address),
      // 'double' / 'cgnat' / 'unknown' (opened here, but something in front may block), 'closed' (router said no).
      reach: link === 'opening' ? 'checking' : tunnel?.url ? 'open' : reach,
      link,
      tested,
      tunnel: tunnel?.url ?? '',
      tunnelError: tunnel?.error ?? '',
      nat: mapping?.nat ?? '',
      method: tunnel?.url ? tunnel.kind : mapping?.method ?? '',
      router: mapping?.router ?? '',
      localIp: mapping?.local ?? addresses()[0] ?? '',
      reachError: mapping?.error ?? '',
      listeners: count('listen'),
      streams: streams.size,
      guests: count('guest'),
    }
  }

  function drop(id) {
    const c = clients.get(id)
    if (!c) return
    clients.delete(id)
    c.socket.destroy()
    onSignal({ t: 'leave', id, role: c.role })
  }

  function accept(req, socket) {
    const url = new URL(req.url || '/', 'http://x')
    const key = req.headers['sec-websocket-key']
    const role = same(url.searchParams.get('k'), listenCode) ? 'listen' : same(url.searchParams.get('g'), guestCode) ? 'guest' : null
    const full = role === 'listen' ? count('listen') >= MAX_LISTENERS : role === 'guest' && count('guest') >= MAX_GUESTS
    if (url.pathname !== '/ws' || !role || !key || full) {
      socket.end(full ? 'HTTP/1.1 503 Service Unavailable\r\n\r\n' : 'HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }
    const acceptKey = crypto.createHash('sha1').update(key + GUID).digest('base64')
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acceptKey + '\r\n\r\n')
    socket.setNoDelay(true)
    const id = nextId++
    clients.set(id, { socket, role, alive: true })
    onSignal({ t: 'join', id, role })

    let buf = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 2) {
        const op = buf[0] & 0x0f
        const masked = buf[1] & 0x80
        let len = buf[1] & 0x7f
        let at = 2
        if (len === 126) {
          if (buf.length < 4) return
          len = buf.readUInt16BE(2)
          at = 4
        } else if (len === 127) return drop(id)
        if (!masked || len > MAX_FRAME) return drop(id)
        if (buf.length < at + 4 + len) return
        const mask = buf.subarray(at, at + 4)
        const data = Buffer.from(buf.subarray(at + 4, at + 4 + len))
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3]
        buf = buf.subarray(at + 4 + len)
        const c = clients.get(id)
        if (!c) return
        c.alive = true
        if (op === 0x8) return drop(id)
        if (op === 0x9) socket.write(frame(data.toString(), 0xa))
        if (op !== 0x1) continue
        let msg
        try {
          msg = JSON.parse(data.toString('utf8'))
        } catch {
          continue
        }
        if (msg && typeof msg === 'object') onSignal({ t: 'msg', id, role, msg })
      }
    })
    socket.on('close', () => drop(id))
    socket.on('error', () => drop(id))
  }

  /** The listener page, for a link with the listen code; nothing else. */
  function serve(req, res) {
    const url = new URL(req.url || '/', 'http://x')
    if (url.pathname === '/stream') return stream(url, res)
    if (url.pathname === '/up') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
      return res.end(word)
    }
    const ok = url.pathname === '/' && (same(url.searchParams.get('k'), listenCode) || same(url.searchParams.get('g'), guestCode))
    if (!ok) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('RiddimX: this live link is not on air (the DJ stopped, or the link is from an older set).')
    }
    fs.readFile(PAGE, (err, html) => {
      if (err) {
        res.writeHead(500)
        return res.end()
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      })
      res.end(html)
    })
  }

  /** Plan B: the master as one endless audio file, for a listener with the listen code. */
  function stream(url, res) {
    if (!same(url.searchParams.get('k'), listenCode) || streams.size >= MAX_LISTENERS) {
      res.writeHead(403)
      return res.end()
    }
    res.writeHead(200, {
      'Content-Type': 'audio/webm',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.flushHeaders()
    const id = nextId++
    streams.set(id, res)
    onSignal({ t: 'stream', id, open: true })
    res.on('close', () => {
      streams.delete(id)
      onSignal({ t: 'stream', id, open: false })
    })
  }

  /** A piece of one listener's recording. */
  function push(id, chunk) {
    const res = streams.get(id)
    if (!res) return
    if (res.writableLength > 1 << 20) res.destroy() // too far behind: its page opens the stream again
    else res.write(chunk)
  }

  /** Ask the router to open the port; the link's public address comes with the answer. */
  async function openRouter(mine) {
    if (mapping?.ok) return // a retry: the port is still open
    reach = 'checking'
    const m = await router(port).catch((e) => ({ ok: false, nat: 'unknown', error: String(e.message || e), publicIp: '', stop: async () => undefined }))
    if (set !== mine) {
      await m.stop()
      return
    }
    mapping = m
    reach = !m.ok ? 'closed' : m.nat === 'public' ? 'open' : m.nat
  }

  /** The internet link: the router and the tunnel (ngrok, else Cloudflare) together; the tunnel's wins. */
  async function openLink() {
    const mine = set
    const over = () => set !== mine
    link = 'opening'
    tested = false
    tunnel = null
    onSignal({ t: 'link' })
    const [t] = await Promise.all([open(port, word, over).catch((e) => ({ url: '', error: String(e.message || e), stop: () => undefined, kind: '' })), openRouter(mine)])
    if (over()) return t.stop()
    tunnel = t
    tested = !!t.url && t.tested !== false
    if (!t.url && reach === 'open') {
      tested = await probe('http://' + mapping.publicIp + ':' + (mapping.port || port), word, 0, over)
      if (over()) return
    }
    link = t.url || reach === 'open' ? 'ready' : 'failed'
    onSignal({ t: 'link' })
    // Its program stopped in the middle of the set: the address is dead, so another one is opened.
    void t.ended?.then(() => {
      if (!over() && tunnel === t && t.url) void openLink()
    })
  }

  function start() {
    if (server) return Promise.resolve(info())
    listenCode = crypto.randomBytes(9).toString('hex')
    guestCode = crypto.randomBytes(9).toString('hex')
    return new Promise((resolve) => {
      const s = http.createServer(serve)
      s.on('upgrade', accept)
      const listen = (p) => {
        s.once('error', (e) => {
          if (e.code === 'EADDRINUSE' && p === PORT) return listen(0)
          resolve({ ...info(), error: String(e.message || e) })
        })
        s.listen(p, '0.0.0.0', () => {
          server = s
          set++
          port = s.address().port
          pinger = setInterval(() => {
            for (const [id, c] of clients) {
              if (!c.alive) drop(id)
              else {
                c.alive = false
                c.socket.write(frame('', 0x9))
              }
            }
          }, 10000)
          void openLink()
          resolve(info())
        })
      }
      listen(PORT)
    })
  }

  function stop() {
    clearInterval(pinger)
    set++
    for (const id of [...clients.keys()]) drop(id)
    const m = mapping
    mapping = null
    tunnel?.stop()
    tunnel = null
    for (const res of streams.values()) res.end()
    streams.clear()
    reach = 'off'
    link = 'off'
    tested = false
    void m?.stop() // close the router's port again
    server?.close()
    server?.closeAllConnections?.()
    server = null
    port = 0
    listenCode = ''
    guestCode = ''
    return info()
  }

  return {
    start,
    stop,
    info,
    /** TRY AGAIN, after the internet link failed. */
    retry() {
      if (server && link === 'failed') void openLink()
      return info()
    },
    send(id, text) {
      const c = clients.get(id)
      if (c && Buffer.byteLength(text) <= MAX_FRAME) c.socket.write(frame(text))
    },
    kick: drop,
    push,
    /** The app's window started again (PANIC restart): every page reconnects and gets a new call. */
    dropAll() {
      for (const id of [...clients.keys()]) drop(id)
      return info()
    },
  }
}

module.exports = { createLive }
