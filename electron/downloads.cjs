/**
 * Downloads an audio file from a direct link (a promo from a label, Dropbox, Google Drive, a plain
 * .mp3 / .wav / .flac URL) into Music/RiddimX Downloads, so it can go straight into the library.
 * Only http(s), only audio: a web page or anything else is refused and nothing is kept.
 *
 * Optional: a MeTube server (github.com/alexta69/metube) of the DJ's own. When one is set, a YouTube
 * link is handed to it as an audio-only job, and the finished file is then fetched from it like any
 * direct link. Off until the DJ sets it; the address stays on this Mac only.
 */
const fs = require('node:fs')
const path = require('node:path')

const AUDIO = /\.(mp3|wav|flac|m4a|aac|ogg|oga|opus|aiff?)$/i
const MAX_BYTES = 1024 * 1024 * 1024 // 1 GB
const TYPES = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/aiff': '.aiff',
  'audio/x-aiff': '.aiff',
}

class Refused extends Error {}

/** The video id of a YouTube link (watch, youtu.be, shorts, music), else ''. */
function youTubeId(raw) {
  let url
  try {
    url = new URL(String(raw).trim())
  } catch {
    return ''
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '')
  let id = ''
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0]
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v') || (url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/) || [])[1] || ''
  }
  return /^[\w-]{11}$/.test(id) ? id : ''
}

/** 'track' | 'playlist' | 'album' | 'artist' | 'other' for a Spotify link, '' when not one. */
function spotifyKind(raw) {
  let url
  try {
    url = new URL(String(raw).trim())
  } catch {
    return ''
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
  const host = url.hostname.replace(/^www\./, '')
  if (host !== 'open.spotify.com' && host !== 'spotify.com' && !host.endsWith('.spotify.com')) return ''
  const kind = url.pathname
    .split('/')
    .filter(Boolean)
    .find((s) => s === 'track' || s === 'playlist' || s === 'album' || s === 'artist')
  return kind || 'other'
}

/** "http://host:8083" → "http://host:8083/"; anything that is not an http(s) address → ''. */
function serverBase(raw) {
  try {
    const u = new URL(String(raw || '').trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    u.search = ''
    u.hash = ''
    if (!u.pathname.endsWith('/')) u.pathname += '/'
    return u.toString()
  } catch {
    return ''
  }
}

const METUBE_FOLDER = 'RiddimX'
const METUBE_WAIT_MS = 20 * 60 * 1000
const SUNNIFY_WAIT_MS = 30 * 60 * 1000

/**
 * Asks the MeTube server at `base` for the audio of a YouTube video and waits until it is ready.
 * Returns the address of the finished file on that server. With `video`, the server is then also
 * asked to keep the video itself.
 */
async function viaMeTube({ net, base, link, id, signal, progress, video = false }) {
  const json = async (res) => {
    try {
      return await res.json()
    } catch {
      return null
    }
  }
  let res
  try {
    res = await net.fetch(base + 'add', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: link, download_type: 'audio', format: 'm4a', quality: '192', folder: METUBE_FOLDER }),
    })
  } catch (e) {
    if (signal.aborted) throw e
    throw new Refused("Can't reach your MeTube server at " + base + '. Check the address, and that Tailscale is on when you are away from home.')
  }
  const added = await json(res)
  if (!res.ok || added?.status !== 'ok') {
    throw new Refused('Your MeTube server refused the link' + (added?.msg ? ': ' + added.msg : ' (' + res.status + ').'))
  }
  const ours = (e) => e && e.id === id && e.download_type === 'audio' && (e.folder || '') === METUBE_FOLDER
  // A failure from an earlier try of the same video stays in the history: only a newer one counts.
  const since = (Date.now() - 10_000) * 1e6 // MeTube's timestamps are in nanoseconds
  const until = Date.now() + METUBE_WAIT_MS
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 1500))
    if (signal.aborted) throw new Error('cancelled')
    const h = await json(await net.fetch(base + 'history', { signal }))
    if (!h) continue
    const done = (h.done || []).find(ours)
    const busy = (h.queue || []).find(ours) || (h.pending || []).find(ours)
    if (busy) {
      progress(busy.title || '', Number(busy.percent) || 0)
      continue
    }
    if (!done) continue
    if (done.status !== 'finished' || !done.filename) {
      if (Number(done.timestamp) < since) continue
      throw new Refused('Your MeTube server could not get it' + (done.msg || done.error ? ': ' + (done.msg || done.error) : '.'))
    }
    const file = [METUBE_FOLDER, ...String(done.filename).split('/')].map(encodeURIComponent).join('/')
    // The video too, kept on the server (H.264 MP4, for the TV / media server), not on this Mac.
    // Only now: MeTube refuses a second job for a link that is still in its queue.
    if (video) {
      net
        .fetch(base + 'add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: link, download_type: 'video', codec: 'h264', format: 'mp4', quality: '1080' }),
        })
        .catch(() => undefined)
    }
    return base + 'audio_download/' + file
  }
  throw new Refused('Your MeTube server is taking too long (over 20 minutes). It may still finish there.')
}

/**
 * Hands a single Spotify track to the Sunnify server and waits for it; returns the address of the
 * finished file on that server (fetched like any direct link). Playlists / albums go to sunnifyFire.
 */
async function viaSunnify({ net, base, link, signal, progress }) {
  const json = async (res) => {
    try {
      return await res.json()
    } catch {
      return null
    }
  }
  let res
  try {
    res = await net.fetch(base + 'api/download', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: link }),
    })
  } catch (e) {
    if (signal.aborted) throw e
    throw new Refused("Can't reach your Sunnify server at " + base + '. Check the address, and that Tailscale is on when you are away from home.')
  }
  const started = await json(res)
  if (!res.ok || !started?.id) {
    throw new Refused('Your Sunnify server refused the link' + (started?.error ? ': ' + started.error : ' (' + res.status + ').'))
  }
  const id = started.id
  const until = Date.now() + SUNNIFY_WAIT_MS
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 2000))
    if (signal.aborted) throw new Error('cancelled')
    const list = await json(await net.fetch(base + 'api/tasks', { signal }))
    if (!Array.isArray(list)) continue
    const t = list.find((x) => x && x.id === id)
    if (!t) continue
    if (t.status === 'Concluído') {
      if (!t.file) throw new Refused('Sunnify finished but there was no single track to bring over.')
      return base + 'api/file/' + encodeURIComponent(id)
    }
    if (t.status === 'Erro') {
      const why = String(t.output || '')
        .split('\n')
        .filter(Boolean)
        .pop()
      throw new Refused('Your Sunnify server could not get it' + (why ? ': ' + why : '.'))
    }
    progress(t.url || '')
  }
  throw new Refused('Your Sunnify server is taking too long. It may still finish there.')
}

/** Sends a Spotify playlist / album to the Sunnify server; it downloads there and stays there. Returns its job's id. */
async function sunnifyFire({ net, base, link, signal }) {
  let res
  try {
    res = await net.fetch(base + 'api/download', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: link }),
    })
  } catch (e) {
    if (signal.aborted) throw e
    throw new Refused("Can't reach your Sunnify server at " + base + '.')
  }
  let started = null
  try {
    started = await res.json()
  } catch {
    started = null
  }
  if (!res.ok || !started?.id) {
    throw new Refused('Your Sunnify server refused the link' + (started?.error ? ': ' + started.error : ' (' + res.status + ').'))
  }
  return started.id
}

/**
 * Follows a playlist job on the server until it ends: how many tracks arrived and in which list. Null when
 * the server does not have the library part (server/library), or `signal` stops the watching; the server
 * carries on by itself.
 */
async function watchSunnify({ net, base, id, signal, progress }) {
  let misses = 0
  while (!signal.aborted) {
    try {
      const res = await net.fetch(base + 'api/riddimx/tasks', { signal })
      if (res.status === 404) return null
      const job = (await res.json()).find((j) => j.id === id)
      if (!job) return null
      misses = 0
      if (job.state !== 'running') return job
      progress(job)
    } catch {
      if (++misses > 20) return null // out of reach for a minute
    }
    await new Promise((r) => setTimeout(r, 3000))
  }
  return null
}

/** Share links that point at a page about the file, turned into the link of the file itself. */
function direct(raw) {
  let url
  try {
    url = new URL(String(raw).trim())
  } catch {
    throw new Refused('That is not a link. Paste the full address, starting with https://')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Refused('Only http and https links can be downloaded.')
  const host = url.hostname.replace(/^www\./, '')
  if (host === 'dropbox.com' || host.endsWith('.dropbox.com')) {
    url.searchParams.delete('dl')
    url.searchParams.set('dl', '1')
    return url.toString()
  }
  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const id = url.pathname.match(/\/file\/d\/([\w-]+)/)?.[1] || url.searchParams.get('id')
    if (!id) throw new Refused('Use the link of one file on Google Drive (Share › Copy link), not of a folder.')
    return 'https://drive.usercontent.google.com/download?export=download&confirm=t&id=' + encodeURIComponent(id)
  }
  if (host === 'wetransfer.com' || host === 'we.tl' || host.endsWith('.wetransfer.com')) {
    throw new Refused('WeTransfer links open a page, not the file: open it in the browser, download, and drag the file into RiddimX.')
  }
  if (youTubeId(url.toString())) {
    throw new Refused('YouTube links are downloaded only through your MeTube server (Server, above). Or paste them in the library search to play them.')
  }
  if (host.endsWith('spotify.com')) {
    throw new Refused('Spotify links need your own Sunnify server (Server, above). Or paste them in the library search to play them.')
  }
  return url.toString()
}

/** The file's name from the answer's headers, else from the link. */
function nameOf(res, url) {
  const cd = res.headers.get('content-disposition') || ''
  let name = ''
  const star = cd.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/)
  if (star) {
    try {
      name = decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''))
    } catch {
      name = ''
    }
  }
  if (!name) name = (cd.match(/filename\s*=\s*"([^"]+)"/) || cd.match(/filename\s*=\s*([^;]+)/) || [])[1] || ''
  if (!name) {
    try {
      name = decodeURIComponent(new URL(res.url || url).pathname.split('/').pop() || '')
    } catch {
      name = ''
    }
  }
  // No folders, nothing hidden, nothing the file system refuses.
  name = path.basename(name.trim()).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 180)
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (!AUDIO.test(name) && TYPES[type]) name = (name || 'download') + TYPES[type]
  return { name, type }
}

/** "Track.mp3", or "Track (2).mp3" when that one is already there. */
function freePath(dir, name) {
  const ext = path.extname(name)
  const base = name.slice(0, name.length - ext.length)
  for (let i = 1; ; i++) {
    const p = path.join(dir, i === 1 ? name : `${base} (${i})${ext}`)
    if (!fs.existsSync(p) && !fs.existsSync(p + '.part')) return p
  }
}

function setupDownloads({ app, ipcMain, net, shell, win }) {
  const folder = () => path.join(app.getPath('music'), 'RiddimX Downloads')
  const running = new Map() // id → AbortController
  let next = 1
  const ours = (event) => event.sender === win.webContents
  const tell = (state) => {
    if (!win.isDestroyed()) win.webContents.send('vx:dl', state)
  }
  // The DJ's own servers, kept in the app's own folder (never in the shared settings).
  const serverFile = path.join(app.getPath('userData'), 'download-server.json')
  let server = '' // MeTube, for YouTube
  let sunnify = '' // Sunnify, for Spotify
  try {
    const saved = JSON.parse(fs.readFileSync(serverFile, 'utf8'))
    server = serverBase(saved.metube)
    sunnify = serverBase(saved.sunnify)
  } catch {
    server = ''
    sunnify = ''
  }
  const saveServers = async () => {
    await fs.promises.mkdir(path.dirname(serverFile), { recursive: true })
    await fs.promises.writeFile(serverFile, JSON.stringify({ metube: server, sunnify }))
  }

  async function run(id, link, abort) {
    const base = { id, url: link }
    let part = ''
    let out = null
    try {
      let url
      const yt = youTubeId(link)
      const spotify = spotifyKind(link)
      if (yt && server) {
        tell({ ...base, status: 'downloading', stage: 'server', name: '', received: 0, total: 0 })
        url = await viaMeTube({
          net,
          base: server,
          link: link.trim(),
          id: yt,
          signal: abort.signal,
          progress: (title, percent) => tell({ ...base, status: 'downloading', stage: 'server', name: title, received: percent, total: 100 }),
          video: true, // the video stays on the server (its YouTube folder), only the audio comes here
        })
      } else if (spotify && sunnify) {
        tell({ ...base, status: 'downloading', stage: 'server', name: '', received: 0, total: 0 })
        if (spotify === 'track') {
          url = await viaSunnify({
            net,
            base: sunnify,
            link: link.trim(),
            signal: abort.signal,
            progress: (title) => tell({ ...base, status: 'downloading', stage: 'server', name: title, received: 0, total: 0 }),
          })
        } else {
          // A playlist / album / artist: it downloads on the server and stays there (too many files for one row).
          const job = await sunnifyFire({ net, base: sunnify, link: link.trim(), signal: abort.signal })
          const row = { ...base, name: '', received: 0, total: 0, onServer: true }
          tell({ ...row, status: 'downloading', stage: 'server' })
          const end = await watchSunnify({
            net,
            base: sunnify,
            id: job,
            signal: abort.signal,
            progress: (j) => tell({ ...row, status: 'downloading', stage: 'server', name: j.list || '', list: j.list, fresh: j.new, had: j.had }),
          })
          // Some tracks of a list may fail and the others still arrive: that is not a failed download.
          if (end?.state === 'error' && !end.new && !end.had) throw new Refused('Your Sunnify server could not get it' + (end.note ? ': ' + end.note : '.'))
          tell({ ...row, status: 'done', name: end?.list || '', list: end?.list, fresh: end?.new, had: end?.had, partial: end?.state === 'error' })
          return
        }
      } else {
        url = direct(link)
      }
      tell({ ...base, status: 'downloading', name: '', received: 0, total: 0 })
      const res = await net.fetch(url, { signal: abort.signal, redirect: 'follow' })
      if (!res.ok) throw new Refused(res.status === 404 ? 'Nothing at that link (404). It may have expired.' : 'The server answered ' + res.status + '.')
      const { name, type } = nameOf(res, url)
      if (type.startsWith('text/html')) {
        throw new Refused('That link opens a web page, not an audio file. Use the download link of the file itself.')
      }
      if (!name || !AUDIO.test(name)) {
        throw new Refused('Not an audio file (' + (type || 'unknown type') + '). MP3, WAV, FLAC, AIFF, M4A, OGG and OPUS can be downloaded.')
      }
      const total = Number(res.headers.get('content-length')) || 0
      if (total > MAX_BYTES) throw new Refused('Too big: over 1 GB.')
      await fs.promises.mkdir(folder(), { recursive: true })
      const final = freePath(folder(), name)
      part = final + '.part'
      out = fs.createWriteStream(part)
      const reader = res.body.getReader()
      let received = 0
      let shown = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.length
        if (received > MAX_BYTES) throw new Refused('Too big: over 1 GB.')
        if (!out.write(value)) await new Promise((r) => out.once('drain', r))
        if (Date.now() - shown > 150) {
          shown = Date.now()
          tell({ ...base, status: 'downloading', name: path.basename(final), received, total })
        }
      }
      await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())))
      out = null
      if (!received) throw new Refused('The file is empty.')
      await fs.promises.rename(part, final)
      part = ''
      tell({ ...base, status: 'done', name: path.basename(final), received, total: received, path: final })
    } catch (e) {
      out?.destroy()
      if (part) await fs.promises.rm(part, { force: true }).catch(() => undefined)
      const cancelled = abort.signal.aborted
      tell({
        ...base,
        status: cancelled ? 'cancelled' : 'error',
        error: cancelled ? '' : e instanceof Refused ? e.message : "Couldn't download: " + (e?.message || e),
      })
    } finally {
      running.delete(id)
    }
  }

  ipcMain.handle('vx:dl-start', (event, link) => {
    if (!ours(event) || typeof link !== 'string' || link.length > 4000) return null
    const id = next++
    const abort = new AbortController()
    running.set(id, abort)
    void run(id, link, abort)
    return id
  })
  ipcMain.handle('vx:dl-cancel', (event, id) => {
    if (ours(event)) running.get(id)?.abort()
  })
  // Shows a downloaded file in Finder / Explorer: only files in the downloads folder.
  ipcMain.handle('vx:dl-reveal', (event, file) => {
    if (!ours(event) || typeof file !== 'string') return
    const p = path.resolve(file)
    if (p.startsWith(folder() + path.sep) && fs.existsSync(p)) shell.showItemInFolder(p)
    else if (!file) void shell.openPath(folder())
  })
  ipcMain.handle('vx:dl-folder', (event) => (ours(event) ? folder() : null))
  // The MeTube server: its address, or '' when none. Setting '' turns it off.
  ipcMain.handle('vx:dl-server', (event) => (ours(event) ? server : null))
  ipcMain.handle('vx:dl-set-server', async (event, raw) => {
    if (!ours(event) || typeof raw !== 'string' || raw.length > 500) return null
    const addr = raw.trim() ? serverBase(raw) : ''
    if (raw.trim() && !addr) return { ok: false, error: 'Use the full address, like http://192.168.1.10:8083' }
    if (addr) {
      try {
        const res = await net.fetch(addr + 'history', { signal: AbortSignal.timeout(6000) })
        const h = await res.json()
        if (!res.ok || !Array.isArray(h?.done)) throw new Error('not MeTube')
      } catch {
        return { ok: false, error: 'No MeTube server answers at ' + addr + '. Check the address, and Tailscale when away from home.' }
      }
    }
    server = addr
    await saveServers()
    return { ok: true, server }
  })
  // The music on that server, for the library's MY SERVER page (server/library). 'old': it needs that part.
  ipcMain.handle('vx:dl-library', async (event) => {
    if (!ours(event) || !sunnify) return null
    try {
      const res = await net.fetch(sunnify + 'api/riddimx/library', { signal: AbortSignal.timeout(20000) })
      if (res.status === 404) return { error: 'old' }
      const data = await res.json()
      if (!res.ok || !Array.isArray(data?.tracks) || !Array.isArray(data?.lists)) return { error: 'old' }
      return { data }
    } catch {
      return { error: 'away' }
    }
  })
  // The Sunnify server (Spotify): its address, or '' when none. Setting '' turns it off.
  ipcMain.handle('vx:dl-sunnify', (event) => (ours(event) ? sunnify : null))
  ipcMain.handle('vx:dl-set-sunnify', async (event, raw) => {
    if (!ours(event) || typeof raw !== 'string' || raw.length > 500) return null
    const addr = raw.trim() ? serverBase(raw) : ''
    if (raw.trim() && !addr) return { ok: false, error: 'Use the full address, like http://192.168.1.10:8097' }
    if (addr) {
      try {
        const res = await net.fetch(addr + 'api/tasks', { signal: AbortSignal.timeout(6000) })
        const list = await res.json()
        if (!res.ok || !Array.isArray(list)) throw new Error('not Sunnify')
      } catch {
        return { ok: false, error: 'No Sunnify server answers at ' + addr + '. Check the address, and Tailscale when away from home.' }
      }
    }
    sunnify = addr
    await saveServers()
    return { ok: true, server: sunnify }
  })

  /**
   * The stems the DJ's server has already made of a file (server/library/prep.ts), written into `dir`.
   * `stems` / `vox`: the names wanted and the models they must come from. LEAD and BACKING are extra:
   * without them the stems still count. False when the server has none.
   */
  async function readyStems(id, dir, stems, vox) {
    if (!sunnify) return false
    const at = sunnify + 'api/riddimx/ready/' + id
    try {
      const res = await net.fetch(at, { signal: AbortSignal.timeout(4000) })
      if (!res.ok) return false
      const made = await res.json()
      if (made.model !== stems.model) return false
      const get = async (name) => {
        const r = await net.fetch(at + '/' + name, { signal: AbortSignal.timeout(120000) })
        const bytes = r.ok ? Buffer.from(await r.arrayBuffer()) : null
        if (!bytes || bytes.length !== Number(r.headers.get('content-length'))) throw new Error('stem ' + name)
        await fs.promises.writeFile(path.join(dir, name + '.m4a'), bytes)
      }
      await fs.promises.mkdir(dir, { recursive: true })
      await Promise.all(stems.names.map(get))
      await fs.promises.writeFile(path.join(dir, 'model.txt'), stems.model)
      if (made.vox === vox.model) {
        await Promise.all(vox.names.map(get))
          .then(() => fs.promises.writeFile(path.join(dir, 'vox.txt'), vox.model))
          .catch(() => undefined)
      }
      return true
    } catch {
      return false
    }
  }
  return { readyStems }
}

module.exports = { setupDownloads, youTubeId, spotifyKind, serverBase, viaMeTube, viaSunnify }
