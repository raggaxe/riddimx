/**
 * Phone as a controller, over the local Wi-Fi.
 *
 * A small web server on this Mac serves the controller page (remote.html) to a phone on the same network,
 * and a WebSocket carries the phone's pads, knobs and faders to the app (and the decks' state back).
 * Only a phone that opened the page with the pairing code (in the QR code) gets in: the code is a random
 * secret kept in the app's data folder, so the phone's bookmark keeps working; "Trocar código" makes a new one.
 *
 * The phone on another network (4G, a Wi-Fi that keeps its devices apart): ANYWHERE in Settings › Phone opens
 * a tunnel (Cloudflare, else ngrok) to this server (tunnel.cjs), only when the DJ asks for it and until Phone is turned off.
 *
 * No dependency: the WebSocket protocol (RFC 6455) is handled here, text frames only.
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const os = require('node:os')
const path = require('node:path')
const { openTunnel } = require('./tunnel.cjs')

const PORT = 7373
/** The same page over HTTPS: a phone's browser only lets a secure page use its microphone. */
const SECURE_PORT = 7374
const MAX_CLIENTS = 4
const MAX_FRAME = 32 * 1024 // the phone microphone's call description is a few KB
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const PAGE = path.join(__dirname, 'remote.html')

/** IPv4 addresses of this Mac on the local network, Wi-Fi / Ethernet first. */
function addresses() {
  const out = []
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue
      // Wi-Fi and Ethernet (en0, or "Wi-Fi" on Windows) before bridges, VPNs and virtual machines.
      const rank = /^(bridge|utun|vmnet|vboxnet|docker|vethernet|virtualbox|vmware|tailscale|zerotier|hamachi|radmin)/i.test(name) ? 2 : /^(en\d|wi-?fi|ethernet)/i.test(name) ? 0 : 1
      out.push({ address: a.address, rank })
    }
  }
  return out.sort((x, y) => x.rank - y.rank).map((a) => a.address)
}

/**
 * This Mac's Bonjour name on the local network ("Mac-mini-de-Rafael.local"). Unlike the IP address,
 * which the router may change, it stays the same, so a phone's saved link keeps working.
 */
function localName() {
  const host = String(os.hostname() || '')
    .replace(/\.local\.?$/i, '')
    .replace(/[^A-Za-z0-9-]/g, '-')
    .replace(/^-+|-+$/g, '')
  return host ? host + '.local' : null
}

/**
 * A self-signed certificate for the HTTPS page, made once (selfSigned, below) and kept in the
 * app's data folder. A phone shows a warning the first time (the certificate is this computer's own);
 * after that the page can use the phone's microphone. Null when it cannot be made.
 */
function certificate(dataDir) {
  const dir = path.join(dataDir, 'remote-tls')
  const key = path.join(dir, 'key.pem')
  const cert = path.join(dir, 'cert.pem')
  try {
    if (fs.existsSync(key) && fs.existsSync(cert)) return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const made = selfSigned('RiddimX', [localName(), 'localhost'].filter(Boolean), ['127.0.0.1', ...addresses()])
    fs.writeFileSync(key, made.key, { mode: 0o600 })
    fs.writeFileSync(cert, made.cert)
    fs.chmodSync(key, 0o600)
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) }
  } catch {
    return null
  }
}

// ───────── a self-signed certificate, made here (no openssl needed: Windows has none) ─────────

/** One DER element: tag, length, body. */
function der(tag, ...parts) {
  const body = Buffer.concat(parts)
  const n = body.length
  const len = n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff])
  return Buffer.concat([Buffer.from([tag]), len, body])
}
const seq = (...p) => der(0x30, ...p)
function oid(text) {
  const [a, b, ...rest] = text.split('.').map(Number)
  const bytes = [a * 40 + b]
  for (const v of rest) {
    const chunk = [v & 0x7f]
    for (let x = v >> 7; x > 0; x >>= 7) chunk.unshift((x & 0x7f) | 0x80)
    bytes.push(...chunk)
  }
  return der(0x06, Buffer.from(bytes))
}
function utcTime(d) {
  const p = (n) => String(n).padStart(2, '0')
  const text = p(d.getUTCFullYear() % 100) + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z'
  return der(0x17, Buffer.from(text, 'ascii'))
}
const pem = (label, buf) => '-----BEGIN ' + label + '-----\n' + buf.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END ' + label + '-----\n'

/** An RSA key and an X.509 v3 certificate for these host names and IPv4 addresses, valid ten years. */
function selfSigned(cn, dnsNames, ips) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const sha256Rsa = seq(oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]))
  const name = seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn, 'utf8')))))
  const serial = crypto.randomBytes(16)
  serial[0] &= 0x7f // a positive number
  const now = Date.now()
  const alt = [
    ...dnsNames.map((n) => der(0x82, Buffer.from(n, 'ascii'))),
    ...ips.filter((ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip)).map((ip) => der(0x87, Buffer.from(ip.split('.').map(Number)))),
  ]
  const extensions = der(
    0xa3,
    seq(
      seq(oid('2.5.29.17'), der(0x04, seq(...alt))), // subjectAltName
      seq(oid('2.5.29.19'), der(0x04, seq())), // basicConstraints: not a CA
    ),
  )
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), // version 3
    der(0x02, serial),
    sha256Rsa,
    name,
    seq(utcTime(new Date(now - 86400000)), utcTime(new Date(now + 3650 * 86400000))),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensions,
  )
  const signature = crypto.sign('sha256', tbs, privateKey)
  const cert = seq(tbs, sha256Rsa, der(0x03, Buffer.from([0]), signature))
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: pem('CERTIFICATE', cert) }
}

function same(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

/** One WebSocket frame of text from the server (never masked). */
function frame(text, opcode = 1) {
  const body = Buffer.from(text)
  const n = body.length
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : Buffer.alloc(4)
  if (n >= 126) {
    if (n > 0xffff) throw new Error('frame too big')
    head[0] = 0x80 | opcode
    head[1] = 126
    head.writeUInt16BE(n, 2)
  }
  return Buffer.concat([head, body])
}

/**
 * @param {{ dataDir: string, onMessage(msg: object, client: number): void, onClients(n: number): void, onLink?(): void, tunnel?: typeof openTunnel }} opts
 */
function createRemote({ dataDir, onMessage, onClients, onLink = () => undefined, tunnel: open = openTunnel }) {
  const keyFile = path.join(dataDir, 'remote.json')
  let code = null
  let server = null
  let port = 0
  let secure = null // the HTTPS twin, for the phone's microphone
  let securePort = 0
  const clients = new Map() // id → { socket, alive }
  let nextId = 1
  let pinger = null
  let link = 'off' // the link from anywhere: 'opening', 'ready' or 'failed'
  let tunnel = null
  let turn = 0 // goes up when the link is closed or opened: an answer that comes for an older one is dropped
  const word = crypto.randomBytes(12).toString('hex') // what /up answers, so the test knows it is this app

  function loadCode() {
    try {
      const saved = JSON.parse(fs.readFileSync(keyFile, 'utf8'))
      if (/^[0-9a-f]{20}$/.test(saved.code)) return saved.code
    } catch {
      /* first time */
    }
    return renewCode()
  }

  function renewCode() {
    code = crypto.randomBytes(10).toString('hex')
    try {
      fs.mkdirSync(dataDir, { recursive: true })
      fs.writeFileSync(keyFile, JSON.stringify({ code }), { mode: 0o600 })
    } catch {
      /* kept for this session only */
    }
    return code
  }

  const info = () => {
    const ips = addresses()
    return {
      on: !!server,
      port,
      clients: clients.size,
      // The addresses first (every phone opens them), then the name: it survives a new IP address, but
      // many Android phones, and a PC's name on some networks, are not found by it.
      urls: server && ips.length ? [...ips, localName()].filter(Boolean).map((h) => 'http://' + h + ':' + port + '/?k=' + code) : [],
      securePort,
      link,
      linkUrl: link === 'ready' ? tunnel.url + '/?k=' + code : '',
      linkTested: link === 'ready' && tunnel.tested !== false,
      linkError: link === 'failed' ? tunnel.error : '',
    }
  }

  /** ANYWHERE: the same page and code through a tunnel. One whose program stops is opened again, with a new address. */
  async function openLink() {
    if (!server) return
    tunnel?.stop()
    const mine = ++turn
    const over = () => turn !== mine
    link = 'opening'
    onLink()
    const t = await open(port, word, over, { ngrokLast: true }).catch((e) => ({ url: '', error: String(e.message || e), stop: () => undefined }))
    if (over()) return t.stop()
    tunnel = t
    link = t.url ? 'ready' : 'failed'
    onLink()
    void t.ended?.then(() => {
      if (!over() && t.url) void openLink()
    })
  }

  function closeLink() {
    turn++
    tunnel?.stop()
    tunnel = null
    link = 'off'
  }

  function drop(id) {
    const c = clients.get(id)
    if (!c) return
    clients.delete(id)
    c.socket.destroy()
    onClients(clients.size)
  }

  function accept(req, socket) {
    const url = new URL(req.url || '/', 'http://x')
    const key = req.headers['sec-websocket-key']
    if (url.pathname !== '/ws' || !same(url.searchParams.get('k'), code) || !key || clients.size >= MAX_CLIENTS) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }
    const acceptKey = crypto.createHash('sha1').update(key + GUID).digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acceptKey + '\r\n\r\n',
    )
    socket.setNoDelay(true) // pads and faders: every message at once
    const id = nextId++
    clients.set(id, { socket, alive: true })
    onClients(clients.size)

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
        } else if (len === 127) return drop(id) // far bigger than anything the page sends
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
        if (msg && typeof msg === 'object') onMessage(msg, id)
      }
    })
    socket.on('close', () => drop(id))
    socket.on('error', () => drop(id))
  }

  /** The page, its little info endpoint, and nothing else; every request carries the pairing code. */
  function serve(req, res) {
    const url = new URL(req.url || '/', 'http://x')
    if (url.pathname === '/up') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
      return res.end(word)
    }
    if (!same(url.searchParams.get('k'), code) || (url.pathname !== '/' && url.pathname !== '/info')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('RiddimX: open it from the QR code in Settings › Phone.')
    }
    if (url.pathname === '/info') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify({ securePort }))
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
      })
      res.end(html)
    })
  }

  /** The HTTPS twin of the page (same code, same socket protocol), for the phone's microphone. */
  function startSecure() {
    const tls = certificate(dataDir)
    if (!tls) return Promise.resolve()
    return new Promise((resolve) => {
      const s = https.createServer(tls, serve)
      s.on('upgrade', accept)
      const listen = (p) => {
        s.once('error', (e) => {
          if (e.code === 'EADDRINUSE' && p === SECURE_PORT) return listen(0)
          resolve()
        })
        s.listen(p, '0.0.0.0', () => {
          secure = s
          securePort = s.address().port
          resolve()
        })
      }
      listen(SECURE_PORT)
    })
  }

  function start() {
    if (server) return Promise.resolve(info())
    code ??= loadCode()
    return new Promise((resolve) => {
      const s = http.createServer(serve)
      s.on('upgrade', accept)
      const listen = (p) => {
        s.once('error', (e) => {
          // The usual port is taken: any free one (the QR code carries it).
          if (e.code === 'EADDRINUSE' && p === PORT) return listen(0)
          resolve({ ...info(), error: String(e.message || e) })
        })
        s.listen(p, '0.0.0.0', () => {
          server = s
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
          void startSecure().then(() => resolve(info()))
        })
      }
      listen(PORT)
    })
  }

  function stop() {
    closeLink()
    clearInterval(pinger)
    for (const id of [...clients.keys()]) drop(id)
    for (const srv of [server, secure]) {
      srv?.close()
      srv?.closeAllConnections?.() // browsers keep the page's connection open: let it go too
    }
    server = null
    secure = null
    port = 0
    securePort = 0
    return info()
  }

  return {
    start,
    stop,
    info,
    /** ANYWHERE on (or tried again) and off. */
    anywhere(on) {
      if (!on) closeLink()
      else if (link === 'off' || link === 'failed') void openLink()
      return info()
    },
    /** A new pairing code: phones connected now are disconnected and need the new QR code. */
    async renew() {
      const was = !!server
      const linked = link !== 'off'
      stop()
      renewCode()
      if (!was) return info()
      await start()
      if (linked) void openLink()
      return info()
    },
    /** Text to every phone (the decks' state, a few times a second). */
    broadcast(text) {
      if (!clients.size) return
      const f = frame(text)
      for (const c of clients.values()) c.socket.write(f)
    },
    /** Text to one phone. */
    send(id, text) {
      clients.get(id)?.socket.write(frame(text))
    },
  }
}

module.exports = { selfSigned, createRemote, addresses, localName }
