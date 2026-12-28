/**
 * GO LIVE's public link, with nothing to forward on the router and through double NAT / CGNAT:
 *
 * 1. ngrok, when this Mac has the agent installed and signed in (`ngrok config add-authtoken …` once):
 *    https://<name>.ngrok-free.app. The free plan allows one agent at a time: if one is already
 *    running and points at our port, its address is used instead.
 * 2. Otherwise a Cloudflare quick tunnel (cloudflared, free, no account): https://<words>.trycloudflare.com.
 *    The app does not ship cloudflared: on the first GO LIVE that needs it, it downloads the official
 *    build of one pinned version from Cloudflare's GitHub releases, checks its SHA-256 and keeps it in
 *    the app's data folder. A cloudflared already installed (Homebrew) is used as it is.
 *
 * Some networks give out an address and then block the tunnel itself (it goes out through port 7844), so a
 * Cloudflare link counts only once cloudflared says it is connected; over QUIC first, then plain TCP (http2).
 * Then its address is opened from here (`look`). A network that cannot open it, though the tunnel is connected
 * (its DNS or a filter refuses these addresses), proves nothing about the listeners' networks: the link is
 * given, marked as not tested.
 *
 * Only the calls' set-up and the listener page go through the tunnel; the sound goes straight from
 * this Mac to each listener (WebRTC).
 */
const { spawn, execFile } = require('node:child_process')
const crypto = require('node:crypto')
const dns = require('node:dns')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const os = require('node:os')
const path = require('node:path')

const PLACES = ['/opt/homebrew/bin/ngrok', '/usr/local/bin/ngrok', '/usr/bin/ngrok']

function findNgrok() {
  for (const p of PLACES) if (fs.existsSync(p)) return p
  for (const dir of String(process.env.PATH || '').split(':')) {
    if (dir && fs.existsSync(dir + '/ngrok')) return dir + '/ngrok'
  }
  return ''
}

/** A tunnel an ngrok agent already running on this Mac has open to that port, if any. */
function existing(port) {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:4040/api/tunnels', { timeout: 1500 }, (res) => {
      let body = ''
      res.on('data', (d) => (body += d))
      res.on('end', () => {
        try {
          const t = (JSON.parse(body).tunnels || []).find(
            (x) => String(x.public_url || '').startsWith('https://') && new RegExp(':' + port + '/?$').test(String(x.config?.addr || '')),
          )
          resolve(t ? t.public_url : '')
        } catch {
          resolve('')
        }
      })
    })
    req.on('error', () => resolve(''))
    req.on('timeout', () => (req.destroy(), resolve('')))
  })
}

/**
 * A brand-new address takes a few seconds to reach every DNS server, and one that is asked too early
 * answers "not found" for a minute or more, to everyone behind it. So nobody is given the link, and this
 * computer's own DNS is not asked, until two public ones have known it for a moment (`spread`).
 */
const PUBLIC_DNS = [
  ['1.1.1.1', 'https://1.1.1.1/dns-query'],
  ['8.8.8.8', 'https://8.8.8.8/resolve'],
].map(([ip, web]) => {
  const plain = new dns.Resolver({ timeout: 2000, tries: 1 })
  plain.setServers([ip])
  return { plain, web }
})

/** The same question over https, which a provider or a router cannot answer in the server's place. Null: no answer. */
function askWeb(web, host) {
  return new Promise((resolve) => {
    const req = https.get(web + '?type=A&name=' + encodeURIComponent(host), { headers: { Accept: 'application/dns-json' } }, (res) => {
      let body = ''
      res.on('data', (d) => (body = (body + d).slice(0, 20000)))
      res.on('error', () => finish(null))
      res.on('end', () => {
        try {
          const a = JSON.parse(body)
          finish(a.Status === 0 || a.Status === 3 ? (a.Answer || []).filter((x) => x.type === 1).map((x) => x.data) : null)
        } catch {
          finish(null)
        }
      })
    })
    const timer = setTimeout(() => finish(null), 2500)
    const finish = (ips) => {
      clearTimeout(timer)
      req.destroy()
      resolve(ips)
    }
    req.on('error', () => finish(null))
  })
}

/** Its addresses, [] when that server does not know the name yet, null when the server cannot be reached. */
const ask = async (r, host) =>
  (await askWeb(r.web, host)) ??
  (await new Promise((resolve) => r.plain.resolve4(host, (e, ips) => resolve(!e ? ips : e.code === 'ENOTFOUND' || e.code === 'ENODATA' ? [] : null))))

const pause = (ms) => new Promise((r) => setTimeout(r, ms))

/** Waits until the name is known everywhere asked, three times in a row. False when it never was, or the set is over. */
async function spread(host, over, ms = 25000) {
  const until = Date.now() + ms
  let good = 0
  let mute = 0
  await pause(3000)
  while (!over() && Date.now() < until) {
    const got = await Promise.all(PUBLIC_DNS.map((r) => ask(r, host)))
    const heard = got.filter((x) => x)
    // This network lets no other DNS server through: nothing to go by but time.
    if (!heard.length && ++mute >= 3) return pause(6000).then(() => !over())
    // One server may never learn it (a filter on this network): after a while the other one is enough.
    const enough = until - Date.now() < ms / 2 ? heard.some((x) => x.length) : heard.length > 0 && heard.every((x) => x.length)
    good = enough ? good + 1 : 0
    if (good >= 3) return true
    await pause(1000)
  }
  return false
}

async function lookup(host, opts, done) {
  let ips = null
  for (const r of PUBLIC_DNS) if ((ips = await ask(r, host))?.length) break
  if (!ips) return dns.lookup(host, opts, done) // no public DNS from here: this computer's own
  if (!ips.length) return done(Object.assign(new Error('not found: ' + host), { code: 'ENOTFOUND' }))
  if (opts.all) done(null, ips.map((address) => ({ address, family: 4 })))
  else done(null, ips[0], 4)
}

/**
 * One request to <url>/up: 'yes' when our own server answers it (it knows the word), 'down' when the
 * tunnel's own servers say there is nothing behind the address (5xx), 'unseen' when no answer of theirs came.
 */
function answers(url, word, ms = 5000) {
  return new Promise((resolve) => {
    const get = url.startsWith('https:') ? https.get : http.get
    const req = get(url + '/up', { lookup, headers: { 'User-Agent': 'RiddimX', 'ngrok-skip-browser-warning': '1' } }, (res) => {
      let body = ''
      res.on('data', (d) => (body = (body + d).slice(0, 200)))
      res.on('end', () => finish(res.statusCode === 200 && body === word ? 'yes' : res.statusCode >= 500 ? 'down' : 'unseen'))
      res.on('error', () => finish('unseen'))
    })
    const timer = setTimeout(() => finish('unseen'), ms)
    const finish = (got) => {
      clearTimeout(timer)
      req.destroy()
      resolve(got)
    }
    req.on('error', () => finish('unseen'))
  })
}

/** Asks until the address answers, for `ms` at most, or until the set is over. The last answer. */
async function look(url, word, ms, over = () => false) {
  const until = Date.now() + ms
  let got = 'unseen'
  while (!over()) {
    got = await answers(url, word)
    if (got === 'yes' || Date.now() > until) break
    await pause(1000)
  }
  return got
}
const probe = async (url, word, ms, over) => (await look(url, word, ms, over)) === 'yes'

/**
 * Opens a tunnel to the port: ngrok when it is there and signed in, else Cloudflare. Resolves with
 * { url, error, stop, kind, ended, tested } ('ngrok' | 'Cloudflare'); url is '' when neither worked (error says
 * why). `ended` resolves when the tunnel's program stops by itself. `word`: what our server says at /up.
 * `ngrokLast`: Cloudflare first, for the phone: ngrok's free plan has one tunnel, which GO LIVE may need.
 */
async function openTunnel(port, word, over = () => false, { ngrokLast = false } = {}) {
  const why = []
  const tries = [
    ['Cloudflare', () => openCloudflare(port), 12000],
    ['Cloudflare', () => openCloudflare(port, ['--protocol', 'http2']), 12000],
  ]
  tries.splice(ngrokLast ? tries.length : 0, 0, ['ngrok', () => openNgrok(port), 10000])
  let noCloudflare = false
  for (const [kind, open, ms] of tries) {
    if (over()) break
    if (noCloudflare && kind === 'Cloudflare') continue
    const t = await open()
    const blocked = t.url && t.up ? await t.up(over) : ''
    if (t.url && !blocked && !over()) {
      const known = await spread(new URL(t.url).hostname, over)
      const got = known ? await look(t.url, word, ms, over) : 'unseen'
      if (!over() && (got === 'yes' || (got === 'unseen' && t.up))) return { ...t, kind, tested: got === 'yes' }
    }
    t.stop()
    if (t.error !== 'ngrok is not installed') why.push(blocked || (t.url ? kind + ' gave a link, but it did not open from the internet' : t.error))
    // Not downloaded, or no address given: another protocol changes nothing.
    if (kind === 'Cloudflare' && !t.url) noCloudflare = true
  }
  return { url: '', error: [...new Set(why)].join('; '), stop: () => undefined, kind: '' }
}

/** Resolves when the program is no longer running. */
const ended = (child) => new Promise((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once('exit', () => resolve())))

async function openNgrok(port, wait = 8000) {
  const already = await existing(port)
  if (already) return { url: already, error: '', stop: () => undefined }
  const bin = findNgrok()
  if (!bin) return { url: '', error: 'ngrok is not installed', stop: () => undefined }

  const child = spawn(bin, ['http', String(port), '--log', 'stdout', '--log-format', 'json'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const stop = () => {
    if (child.exitCode === null) child.kill()
  }
  process.once('exit', stop)

  return new Promise((resolve) => {
    let done = false
    let buf = ''
    const finish = (url, error) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (!url) stop()
      resolve({ url, error, stop })
    }
    const timer = setTimeout(async () => finish(await existing(port), 'ngrok did not answer in time'), wait)
    child.stdout.on('data', (d) => {
      buf += d
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        let o
        try {
          o = JSON.parse(line)
        } catch {
          continue
        }
        if (typeof o.url === 'string' && o.url.startsWith('https://')) finish(o.url, '')
        else if (o.lvl === 'eror' || o.err) {
          const why = String(o.err || o.msg || '')
          if (/authtoken|ERR_NGROK_4018/i.test(why)) finish('', 'ngrok is not signed in (free: at dashboard.ngrok.com open Your Authtoken and run its command once)')
          // Another agent already holds the free plan's one session: use its tunnel if it is ours.
          else if (/ERR_NGROK_108|limited to 1 simultaneous/i.test(why)) void existing(port).then((u) => finish(u, u ? '' : 'ngrok is already running elsewhere'))
        }
      }
    })
    child.on('error', (e) => finish('', String(e.message || e)))
    child.on('exit', () => finish('', 'ngrok stopped'))
  }).then((t) => ({ ...t, ended: ended(child) }))
}

// ───────────────────────── Cloudflare quick tunnel ─────────────────────────

/** The pinned cloudflared build per platform: file on the release page and its SHA-256. */
const CF_VERSION = '2026.12.0'
const CF_BUILDS = {
  'darwin-arm64': { file: 'cloudflared-darwin-arm64.tgz', sha256: '898c3fbb9660b56c1badc03e9cb978e9c503c206dc9ce611126da681de726d60' },
  'darwin-x64': { file: 'cloudflared-darwin-amd64.tgz', sha256: '09d1bf18ac1659e14d008e4111be2e312b0227173ace39f96219c8e1fa3bf5a7' },
  'win32-x64': { file: 'cloudflared-windows-amd64.exe', sha256: 'd0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba' },
}
const EXE = process.platform === 'win32' ? '.exe' : ''

function binDir() {
  try {
    return path.join(require('electron').app.getPath('userData'), 'bin')
  } catch {
    return path.join(os.tmpdir(), 'riddimx-bin')
  }
}

/** cloudflared installed on this computer, or the one this app downloaded before. */
function findCloudflared() {
  for (const p of ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared']) if (fs.existsSync(p)) return p
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (dir && fs.existsSync(path.join(dir, 'cloudflared' + EXE))) return path.join(dir, 'cloudflared' + EXE)
  }
  const mine = path.join(binDir(), 'cloudflared-' + CF_VERSION + EXE)
  return fs.existsSync(mine) ? mine : ''
}

/** GET with redirects (GitHub sends the file from another host), into memory. */
function download(url, left = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'RiddimX' }, timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && left > 0) {
        res.resume()
        return resolve(download(new URL(res.headers.location, url).toString(), left - 1))
      }
      if (res.statusCode !== 200) {
        res.resume()
        return reject(new Error('download failed (' + res.statusCode + ')'))
      }
      const parts = []
      res.on('data', (d) => parts.push(d))
      res.on('end', () => resolve(Buffer.concat(parts)))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('download timed out')))
    req.on('error', reject)
  })
}

let fetching = null
/** Downloads the pinned cloudflared once, checks it, and keeps it in the app's data folder. */
function fetchCloudflared() {
  if (fetching) return fetching
  fetching = (async () => {
    const build = CF_BUILDS[process.platform + '-' + process.arch]
    if (!build) throw new Error('no Cloudflare tunnel for this computer')
    const body = await download('https://github.com/cloudflare/cloudflared/releases/download/' + CF_VERSION + '/' + build.file)
    if (crypto.createHash('sha256').update(body).digest('hex') !== build.sha256) throw new Error('the Cloudflare download did not check out')
    const dir = binDir()
    await fs.promises.mkdir(dir, { recursive: true })
    const dest = path.join(dir, 'cloudflared-' + CF_VERSION + EXE)
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vx-cf-'))
    try {
      if (build.file.endsWith('.tgz')) {
        const tgz = path.join(tmp, build.file)
        await fs.promises.writeFile(tgz, body)
        await new Promise((ok, fail) => execFile('/usr/bin/tar', ['-xzf', tgz, '-C', tmp], (e) => (e ? fail(e) : ok())))
        await fs.promises.copyFile(path.join(tmp, 'cloudflared'), dest + '.part')
      } else await fs.promises.writeFile(dest + '.part', body)
      await fs.promises.chmod(dest + '.part', 0o755)
      await fs.promises.rename(dest + '.part', dest)
    } finally {
      void fs.promises.rm(tmp, { recursive: true, force: true })
    }
    return dest
  })()
  fetching.catch(() => (fetching = null)) // a failed try can be made again next GO LIVE
  return fetching
}

/** Why cloudflared gave up, in words, from what it printed. */
function whyStopped(log) {
  if (/status 429|Too Many Requests/i.test(log)) return 'Cloudflare wants a pause: too many links were opened from this internet connection. Try again in a few minutes'
  const last = log.split('\n').filter((l) => / ERR |failed|error/i.test(l)).pop()
  return 'the Cloudflare tunnel stopped' + (last ? ' (' + last.replace(/^\S+Z (ERR|INF) /, '').trim().slice(0, 140) + ')' : '')
}

const BLOCKED = 'this network blocks the Cloudflare tunnel (port 7844)'

async function openCloudflare(port, extra = [], wait = 30000) {
  let bin = findCloudflared()
  if (!bin) {
    try {
      bin = await fetchCloudflared()
    } catch (e) {
      fetching = null
      return { url: '', error: 'Cloudflare tunnel: ' + String(e.message || e), stop: () => undefined }
    }
  }
  // With a configuration of the DJ's own in ~/.cloudflared, quick tunnels do not answer: an empty one instead.
  const own = ['config.yml', 'config.yaml'].some((f) => fs.existsSync(path.join(os.homedir(), '.cloudflared', f)))
  const child = spawn(bin, ['tunnel', ...(own ? ['--config', os.devNull] : []), '--no-autoupdate', ...extra, '--url', 'http://127.0.0.1:' + port], { stdio: ['ignore', 'pipe', 'pipe'] })
  const stop = () => {
    if (child.exitCode === null) child.kill()
  }
  process.once('exit', stop)
  let log = ''
  return new Promise((resolve) => {
    let done = false
    const finish = (url, error) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (!url) stop()
      resolve({ url, error, stop })
    }
    const timer = setTimeout(() => finish('', 'the Cloudflare tunnel did not answer in time'), wait)
    // cloudflared writes its log (with the new address) on stderr
    const read = (d) => {
      log = (log + d).slice(-8000)
      const m = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)
      if (m && m[0] !== 'https://api.trycloudflare.com') finish(m[0], '')
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('error', (e) => finish('', String(e.message || e)))
    child.on('close', () => finish('', whyStopped(log))) // 'close': after its last words
  }).then((t) => ({
    ...t,
    ended: ended(child),
    /** '' once cloudflared is connected to Cloudflare; why not, when it is not in time. */
    async up(over = () => false, ms = 12000) {
      const until = Date.now() + ms
      while (!over() && Date.now() < until && child.exitCode === null) {
        if (/Registered tunnel connection/.test(log)) return ''
        await pause(200)
      }
      return BLOCKED
    },
  }))
}

module.exports = { openTunnel, openCloudflare, probe }
