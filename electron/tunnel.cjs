/**
 * GO LIVE through ngrok: when this Mac has the ngrok agent installed and signed in (`ngrok config
 * add-authtoken …` once), GO LIVE opens a tunnel to the live server by itself and the link becomes
 * https://<name>.ngrok-free.app. Nothing to forward on the router, and it works behind double NAT.
 *
 * The free plan allows one agent at a time: if one is already running (say, started by hand in a
 * terminal) and it points at our port, its address is used instead.
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')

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
 * Opens a tunnel to the port. Resolves with { url, error, stop } within `wait` ms: url is '' when
 * ngrok is missing, not signed in, or slow (error says which).
 */
async function openTunnel(port, wait = 8000) {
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
          if (/authtoken|ERR_NGROK_4018/i.test(why)) finish('', 'ngrok is not signed in')
          // Another agent already holds the free plan's one session: use its tunnel if it is ours.
          else if (/ERR_NGROK_108|limited to 1 simultaneous/i.test(why)) void existing(port).then((u) => finish(u, u ? '' : 'ngrok is already running elsewhere'))
        }
      }
    })
    child.on('error', (e) => finish('', String(e.message || e)))
    child.on('exit', () => finish('', 'ngrok stopped'))
  })
}

module.exports = { openTunnel }
