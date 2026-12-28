/**
 * RiddimX desktop shell.
 *
 * Why it exists: in a normal browser tab the app cannot read the sound of a YouTube player, so
 * YouTube decks get no EQ, filter or stems. Here each YouTube deck lives in its own muted
 * <webview>, and the shell hands that page's audio to the app without any "share audio" prompt.
 */
const { app, BrowserWindow, components, dialog, ipcMain, net, session, shell, systemPreferences, webContents } = require('electron')
const crypto = require('node:crypto')
const { once } = require('node:events')
const { spawn, execFile } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { setupUpdater } = require('./updater.cjs')
const { createRemote } = require('./remote.cjs')
const { createLive } = require('./live.cjs')
const { setupMusicFolder } = require('./musicfolder.cjs')
const { setupDownloads } = require('./downloads.cjs')
const { setupSounds } = require('./sounds.cjs')
const { createModels, modelFile } = require('./models.cjs')

// VX_ORIGIN (from source only) points a test run at another dev server, so it never touches the DJ's app on 5173.
const ORIGIN = (!app.isPackaged && process.env.VX_ORIGIN) || 'http://127.0.0.1:5173'
const DECK_PAGE = ORIGIN + '/ytdeck.html'

// Deck pages are driven remotely (no click happens inside them), so they must be allowed to start playback.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
// The built-in AI (stems, lyrics) runs its WebAssembly engine on every core: that needs SharedArrayBuffer.
app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer')

// Present ourselves as the plain Chrome this shell is built on (no "Electron/x virtualx/x" tokens).
// The app was called VirtualX: the packaged app keeps reading and writing its data where it always did
// (library, stems, lyrics), so renaming it to RiddimX loses nothing.
// VX_USER_DATA points a test run at a throw-away folder instead.
if (app.isPackaged) app.setPath('userData', process.env.VX_USER_DATA || path.join(app.getPath('appData'), 'VirtualX'))
else if (process.env.VX_USER_DATA) app.setPath('userData', process.env.VX_USER_DATA)
app.userAgentFallback = app.userAgentFallback.replace(/\s(Electron|virtualx)\/\S+/gi, '')

// A DJ app must keep exact timing while its window is covered or in the background.
for (const flag of ['disable-renderer-backgrounding', 'disable-background-timer-throttling', 'disable-backgrounding-occluded-windows']) {
  app.commandLine.appendSwitch(flag)
}

let vite = null
let pendingCapture = null // webContents whose audio the next getDisplayMedia() call receives

const reachable = () =>
  new Promise((resolve) => {
    const req = http.get(ORIGIN, (res) => {
      res.resume()
      resolve(true)
    })
    req.on('error', () => resolve(false))
    req.setTimeout(1000, () => {
      req.destroy()
      resolve(false)
    })
  })

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm', // the built-in AI engine (WebAssembly needs this exact type)
  '.onnx': 'application/octet-stream',
  '.m4a': 'audio/mp4',
}

/**
 * Packaged app: serve the built files ourselves, on the same local address the dev server uses
 * (YouTube's player and the Spotify login both need a real http origin, and saved data stays put).
 */
function serveDist() {
  const root = path.join(__dirname, '..', 'dist')
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, ORIGIN).pathname)
    const file = path.normalize(path.join(root, pathname === '/' ? 'index.html' : pathname))
    if (!file.startsWith(root + path.sep)) {
      res.writeHead(403).end()
      return
    }
    if (pathname.startsWith('/models/')) {
      // The AI models are not in the app: they are where the AI Stems extension downloaded them.
      const model = modelFile(pathname.slice('/models/'.length))
      const from = model && fs.createReadStream(model)
      if (!from) return void res.writeHead(404).end('Not found')
      from.once('error', () => (res.headersSent ? res.destroy() : res.writeHead(404).end('Not found')))
      from.once('open', () => {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(model).size, 'Cache-Control': 'no-cache' })
        from.pipe(res)
      })
      res.once('close', () => from.destroy())
      return
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404).end('Not found')
        return
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' })
      res.end(data)
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(5173, '127.0.0.1', resolve)
  })
}

async function ensureServer() {
  if (app.isPackaged) {
    // If the address is taken (a dev server is running), that one is used instead.
    await serveDist().catch(() => undefined)
    return
  }
  if (await reachable()) return
  const bin = path.join(__dirname, '..', 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite')
  // On the port of ORIGIN, so a VX_ORIGIN run starts its own dev server there.
  vite = spawn(bin, ['--port', new URL(ORIGIN).port], { cwd: path.join(__dirname, '..'), stdio: 'ignore' })
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (await reachable()) return
  }
  throw new Error('Dev server did not start')
}

if (!app.requestSingleInstanceLock()) app.quit()
// ───────────── AI stems: separated inside the app (src/engine/ai), stored here per track ─────────────

const AUDIO_FILE = /\.(mp3|wav|flac|m4a|aac|ogg|oga|opus|aiff?|webm)$/i
const STEM_NAMES = ['vocals', 'drums', 'bass', 'other']
// The model the app separates with (src/engine/ai/demucs.ts MODEL). Stems made by another one are done again.
const STEM_MODEL = 'htdemucs'
const stemsDir = (id) => path.join(app.getPath('userData'), 'stems', id)
/** Where the pieces of a track's new WAV files are put together (vx:pcm-part) until they are stored. */
const sentDir = (id) => stemsDir(id) + '.in'

/**
 * The model that made this track's stored stems, or null when there are none. Stems by an older model
 * are kept and used until the app has separated the track again with the current one (STEM_MODEL).
 */
function stemsModel(dir) {
  if (!fs.existsSync(dir)) return null
  // The 6-stem model tried for a while: its "other" lacks the guitar and piano, not worth keeping.
  if (fs.existsSync(path.join(dir, 'guitar.m4a'))) {
    fs.rmSync(dir, { recursive: true, force: true })
    return null
  }
  if (!STEM_NAMES.every((name) => fs.existsSync(path.join(dir, name + '.m4a')))) return null
  try {
    return fs.readFileSync(path.join(dir, 'model.txt'), 'utf8').trim() || 'htdemucs'
  } catch {
    return 'htdemucs' // saved before the marker existed
  }
}

function readStems(dir) {
  if (!stemsModel(dir)) return null
  // AAC on a Mac; plain WAV where there is no afconvert (Windows).
  const file = (name) => ['.m4a', '.wav'].map((ext) => path.join(dir, name + ext)).find((f) => fs.existsSync(f))
  const files = STEM_NAMES.map(file)
  if (files.some((f) => !f)) return null
  return Object.fromEntries(STEM_NAMES.map((name, i) => [name, fs.readFileSync(files[i])]))
}

function run(cmd, args, onLine, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: { ...process.env, ...env } })
    let tail = ''
    child.stdout.on('data', (chunk) =>
      String(chunk)
        .split('\n')
        .forEach((line) => line && onLine && onLine(line)),
    )
    child.stderr.on('data', (chunk) => (tail = (tail + chunk).slice(-2000)))
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(tail.trim().split('\n').pop() || 'exit ' + code))))
  })
}

/** A 16-bit PCM WAV file from interleaved stereo float32. */
/** A PCM WAV file (16 or 24 bit) from interleaved stereo float32: EXPORT STEMS in the library. */
function wavPcm(pcm, rate, bits) {
  const bytes = bits === 24 ? 3 : 2
  const n = pcm.length
  const out = Buffer.alloc(44 + n * bytes)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + n * bytes, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(2, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 2 * bytes, 28)
  out.writeUInt16LE(2 * bytes, 32)
  out.writeUInt16LE(bits, 34)
  out.write('data', 36)
  out.writeUInt32LE(n * bytes, 40)
  const top = bits === 24 ? 8388607 : 32767
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.max(-1, Math.min(1, pcm[i])) * top)
    if (bytes === 3) out.writeIntLE(v, 44 + i * 3, 3)
    else out.writeInt16LE(v, 44 + i * 2)
  }
  return out
}

/**
 * Stores the 4 stems the app separated (the WAV files sent with vx:pcm-part) as AAC files for this track,
 * so the next time it loads they are there at once. afconvert comes with every Mac; elsewhere they stay WAV.
 */
async function saveStems(id) {
  // Made in a folder of its own and swapped in at the end: stems already there stay usable until then.
  const final = stemsDir(id)
  const dir = final + '.new'
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  try {
    // The four at once: the encoder is one processor core each, so the track is stored that much sooner.
    const encoded = await Promise.allSettled(
      STEM_NAMES.map(async (name) => {
        const wav = path.join(dir, name + '.wav')
        await fs.promises.rename(path.join(sentDir(id), name + '.wav'), wav)
        if (process.platform !== 'darwin') return // no afconvert here: the WAV is kept as it is
        await run('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '256000', wav, path.join(dir, name + '.part')])
        await fs.promises.rename(path.join(dir, name + '.part'), path.join(dir, name + '.m4a'))
        await fs.promises.rm(wav)
      }),
    )
    const failed = encoded.find((r) => r.status === 'rejected')
    if (failed) throw failed.reason
    fs.writeFileSync(path.join(dir, 'model.txt'), STEM_MODEL)
    fs.rmSync(final, { recursive: true, force: true })
    fs.renameSync(dir, final)
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw e
  } finally {
    fs.rmSync(sentDir(id), { recursive: true, force: true })
  }
  return readStems(final)
}

// LEAD and BACKING: the VOCAL stem split by the karaoke model (src/engine/ai/karaoke.ts), kept beside the
// other stems of the track. New stems (saveStems) replace the folder, and these go with the old VOCAL.
const VOX_NAMES = ['lead', 'backing']
const VOX_MODEL = 'UVR_MDXNET_KARA_2/2' // KARAOKE_TAG in src/engine/ai/karaoke.ts: older splits are made again

function readVox(dir) {
  try {
    if (fs.readFileSync(path.join(dir, 'vox.txt'), 'utf8').trim() !== VOX_MODEL) return null
  } catch {
    return null
  }
  const file = (name) => ['.m4a', '.wav'].map((ext) => path.join(dir, name + ext)).find((f) => fs.existsSync(f))
  const files = VOX_NAMES.map(file)
  if (files.some((f) => !f)) return null
  return Object.fromEntries(VOX_NAMES.map((name, i) => [name, fs.readFileSync(files[i])]))
}

async function saveVox(id) {
  const dir = stemsDir(id)
  if (!stemsModel(dir)) {
    fs.rmSync(sentDir(id), { recursive: true, force: true })
    return null // the stems themselves are not there (any more)
  }
  fs.rmSync(path.join(dir, 'vox.txt'), { force: true })
  await Promise.all(
    VOX_NAMES.map(async (name) => {
      const wav = path.join(dir, name + '.wav')
      await fs.promises.rename(path.join(sentDir(id), name + '.wav'), wav)
      if (process.platform !== 'darwin') return
      await run('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '256000', wav, path.join(dir, name + '.part')])
      await fs.promises.rename(path.join(dir, name + '.part'), path.join(dir, name + '.m4a'))
      await fs.promises.rm(wav)
    }),
  )
  fs.writeFileSync(path.join(dir, 'vox.txt'), VOX_MODEL)
  fs.rmSync(sentDir(id), { recursive: true, force: true })
  return true
}

app.on('second-instance', () => {
  const [win] = BrowserWindow.getAllWindows()
  if (win) {
    if (win.isMinimized()) win.restore()
    win.focus()
  }
})

app.whenReady().then(async () => {
  await ensureServer()
  // Widevine (Spotify's protected audio), from the castlabs build of Electron: ready before any page loads.
  // Offline or failed install: the app still opens, only Spotify won't play.
  if (components) await components.whenReady().catch((e) => console.error('Widevine:', e))
  const ses = session.defaultSession

  // Our own pages may use MIDI, capture and the whole screen, and copy (not read) the clipboard; nothing else may ask for anything.
  const ours = (url) => typeof url === 'string' && url.startsWith(ORIGIN + '/')
  const allowed = new Set(['midi', 'midiSysex', 'media', 'display-capture', 'speaker-selection', 'clipboard-sanitized-write', 'fullscreen'])
  // Spotify's player lives in its own frame and needs one thing only: protected playback.
  const drm = (permission, url) =>
    permission === 'mediaKeySystem' && (url === ORIGIN || ours(url) || String(url).startsWith('https://sdk.scdn.co'))
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = details.requestingUrl || wc.getURL()
    callback(drm(permission, url) || (ours(url) && allowed.has(permission)))
  })
  ses.setPermissionCheckHandler(
    (_wc, permission, origin) => drm(permission, origin) || ((origin === ORIGIN || ours(origin)) && allowed.has(permission)),
  )

  ses.setDisplayMediaRequestHandler((request, callback) => {
    const target = pendingCapture
    pendingCapture = null
    if (!target || target.isDestroyed() || !ours(request.frame?.url)) return callback({})
    callback({ video: target.mainFrame, audio: target.mainFrame })
  })

  // The lion in the Dock, also when running from source (the packaged app gets it from icon.icns).
  if (process.platform === 'darwin' && app.dock) app.dock.setIcon(path.join(__dirname, 'icon.png'))

  const win = new BrowserWindow({
    icon: path.join(__dirname, 'icon.png'),
    width: 1440,
    height: 900,
    // Narrower than 960 (75 % of the 1280 layout, see fitZoom) controls get cut off.
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0f1115',
    title: 'RiddimX',
    autoHideMenuBar: true, // Windows: no File / Edit menu bar over the decks (Alt shows it)
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      backgroundThrottling: false,
    },
  })

  // A pinch on the trackpad reaches the page as a wheel with ⌘/Ctrl (the piano roll zooms with it), not as page zoom.
  win.webContents.setVisualZoomLevelLimits(1, 1)

  // ⌘+ / ⌘− / ⌘0: the page's Settings own the interface size (instead of the menu's zoom).
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(input.meta || input.control) || input.alt) return
    const step = input.key === '=' || input.key === '+' ? 1 : input.key === '-' ? -1 : input.key === '0' ? 0 : null
    if (step === null) return
    event.preventDefault()
    win.webContents.send('vx:zoom-key', step)
  })

  // A <webview> may only ever be one of our deck pages, with no extra privileges.
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    delete prefs.preload
    prefs.nodeIntegration = false
    prefs.contextIsolation = true
    prefs.backgroundThrottling = false
    if (!String(params.src).startsWith(DECK_PAGE)) event.preventDefault()
  })
  app.on('web-contents-created', (_e, wc) => {
    // Links ("Procurar outra versão", YouTube logo…) open in the real browser, never inside the app.
    wc.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url)
      return { action: 'deny' }
    })
    if (wc.getType() === 'webview') {
      wc.setAudioMuted(true) // its sound is heard through the deck, not directly
      wc.on('will-navigate', (event, url) => {
        if (!url.startsWith(DECK_PAGE)) event.preventDefault()
      })
    }
  })

  ipcMain.handle('vx:capture', async (event, id) => {
    if (event.sender !== win.webContents) return false
    const target = webContents.fromId(id)
    if (!target || target.getType() !== 'webview' || !target.getURL().startsWith(DECK_PAGE)) return false
    target.setAudioMuted(true)
    pendingCapture = target
    // Run the page's capture call as a user gesture, so it never depends on a recent click.
    await win.webContents.executeJavaScript('window.__vxGrab && window.__vxGrab()', true)
    return true
  })

  // Library files from earlier sessions. Only absolute paths to audio files are read.
  ipcMain.handle('vx:read-audio', async (event, filePath) => {
    if (event.sender !== win.webContents || typeof filePath !== 'string') return null
    if (!path.isAbsolute(filePath) || !AUDIO_FILE.test(filePath)) return null
    try {
      return await fs.promises.readFile(filePath)
    } catch {
      return null // moved, renamed or deleted
    }
  })
  ipcMain.handle('vx:stems-available', () => true)
  // AI Stems (Settings → Extensions): the models, downloaded when the DJ installs it.
  const models = createModels()
  ipcMain.handle('vx:models-state', (event) => (event.sender === win.webContents ? models.state() : null))
  ipcMain.handle('vx:models-install', (event) =>
    event.sender === win.webContents ? models.install((p) => !win.isDestroyed() && win.webContents.send('vx:models-progress', p)) : null,
  )
  ipcMain.handle('vx:models-remove', (event) => (event.sender === win.webContents ? models.remove() : null))
  setupMusicFolder({ app, dialog, ipcMain, win })
  const servers = setupDownloads({ app, ipcMain, net, shell, win })
  setupSounds({ dialog, ipcMain, shell, win })
  // New versions from GitHub: checked, downloaded and installed when the DJ restarts (see updater.cjs).
  const updater = setupUpdater(win)
  ipcMain.handle('vx:update-state', (event) => (event.sender === win.webContents ? updater.state() : null))
  ipcMain.handle('vx:update-check', (event) => event.sender === win.webContents && updater.check(true))
  ipcMain.handle('vx:update-install', (event) => event.sender === win.webContents && updater.installNow())
  ipcMain.handle('vx:update-download', (event) => event.sender === win.webContents && updater.fetch())

  // Spotify login in its own window: a wrong Client ID or redirect shows Spotify's error there (and the
  // app says what it was), never in place of the app. Resolves with the ?code= / ?error= it came back with.
  let spotifyAuth = null
  ipcMain.handle('vx:spotify-auth', async (event, url, redirect) => {
    if (event.sender !== win.webContents) return { error: 'refused' }
    if (typeof url !== 'string' || !url.startsWith('https://accounts.spotify.com/authorize?')) return { error: 'refused' }
    if (typeof redirect !== 'string' || !redirect.startsWith(ORIGIN + '/')) return { error: 'refused' }
    if (spotifyAuth && !spotifyAuth.isDestroyed()) spotifyAuth.close()
    const auth = new BrowserWindow({
      parent: win,
      width: 520,
      height: 760,
      title: 'Connect Spotify',
      backgroundColor: '#121212',
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    })
    spotifyAuth = auth
    return await new Promise((resolve) => {
      let done = false
      const finish = (result) => {
        if (done) return
        done = true
        if (!auth.isDestroyed()) auth.close()
        resolve(result)
      }
      const back = (e, target) => {
        if (!String(target).startsWith(redirect)) return
        e.preventDefault()
        const q = new URL(target).searchParams
        finish(q.get('code') ? { code: q.get('code') } : { error: q.get('error') || 'refused' })
      }
      auth.webContents.on('will-redirect', back)
      auth.webContents.on('will-navigate', back)
      // Spotify answers a bad Client ID / redirect with a plain error page instead of redirecting back.
      auth.webContents.on('did-finish-load', async () => {
        try {
          const text = await auth.webContents.executeJavaScript('document.body ? document.body.innerText.slice(0, 400) : ""')
          if (/INVALID_CLIENT/i.test(text)) finish({ error: /redirect/i.test(text) ? 'invalid_redirect' : 'invalid_client' })
        } catch {
          /* page went away */
        }
      })
      auth.webContents.on('did-fail-load', (_e, code, desc, failedUrl, isMain) => {
        if (isMain && code !== -3) finish({ error: 'network: ' + desc })
      })
      auth.on('closed', () => finish({ error: 'closed' }))
      auth.loadURL(url).catch(() => undefined)
    })
  })
  updater.start()
  // Phone as a controller (Ajustes › Celular): a server on the local Wi-Fi, off until the DJ turns it on.
  const remote = createRemote({
    dataDir: app.getPath('userData'),
    onMessage: (msg, client) => !win.isDestroyed() && win.webContents.send('vx:remote', msg, client),
    onClients: (n) => !win.isDestroyed() && win.webContents.send('vx:remote-clients', n),
    onLink: () => !win.isDestroyed() && win.webContents.send('vx:remote-link', remote.info()),
  })
  const mine = (event) => event.sender === win.webContents
  ipcMain.handle('vx:remote-start', (event) => (mine(event) ? remote.start() : null))
  ipcMain.handle('vx:remote-stop', (event) => (mine(event) ? remote.stop() : null))
  ipcMain.handle('vx:remote-info', (event) => (mine(event) ? remote.info() : null))
  ipcMain.handle('vx:remote-renew', (event) => (mine(event) ? remote.renew() : null))
  ipcMain.handle('vx:remote-anywhere', (event, on) => (mine(event) ? remote.anywhere(on === true) : null))
  ipcMain.on('vx:remote-state', (event, text) => mine(event) && typeof text === 'string' && remote.broadcast(text))
  ipcMain.on('vx:remote-reply', (event, client, text) => mine(event) && typeof text === 'string' && remote.send(client, text))
  app.on('will-quit', () => remote.stop())

  // GO LIVE (top bar): the listen link and the guest invite. Off until the DJ turns it on.
  const live = createLive({ onSignal: (ev) => !win.isDestroyed() && win.webContents.send('vx:live', ev) })
  ipcMain.handle('vx:live-start', (event) => (mine(event) ? live.start() : null))
  ipcMain.handle('vx:live-stop', (event) => (mine(event) ? live.stop() : null))
  ipcMain.handle('vx:live-retry', (event) => (mine(event) ? live.retry() : null))
  ipcMain.handle('vx:live-info', (event) => (mine(event) ? live.info() : null))
  ipcMain.on('vx:live-send', (event, id, text) => mine(event) && typeof text === 'string' && live.send(id, text))
  ipcMain.on('vx:live-kick', (event, id) => mine(event) && live.kick(id))
  ipcMain.on('vx:live-chunk', (event, id, bytes) => mine(event) && bytes instanceof Uint8Array && live.push(id, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)))
  ipcMain.handle('vx:live-reset', (event) => (mine(event) ? live.dropAll() : null))
  app.on('will-quit', () => live.stop())

  // One scale for the whole interface, like a DJ skin: the layout is drawn for a 1440×900 window and a
  // bigger window enlarges it as one piece (never below 1, so a laptop keeps text at 10 px and up).
  // The DJ's own Size setting (Settings) multiplies it.
  let userZoom = 1
  const fitZoom = () => {
    if (win.isDestroyed()) return
    const [w, h] = win.getContentSize()
    // Same rule as fitScale in src/ui.ts: enlarge with big windows; under 1280 px wide or 780 px high
    // shrink as one piece (to 75 %, then the page scrolls) so nothing gets squeezed out of shape.
    const up = Math.min(w / 1440, h / 900)
    const fit = up >= 1 ? up : Math.max(0.75, Math.min(1, w / 1280, h / 780))
    const factor = fit * userZoom
    if (Math.abs(win.webContents.getZoomFactor() - factor) > 0.001) win.webContents.setZoomFactor(factor)
  }
  win.on('resize', fitZoom)
  win.webContents.on('did-finish-load', fitZoom)
  ipcMain.handle('vx:set-zoom', (event, factor) => {
    if (event.sender !== win.webContents || typeof factor !== 'number' || !(factor >= 0.5 && factor <= 2)) return
    userZoom = factor
    fitZoom()
  })
  ipcMain.handle('vx:stems-has', (event, id) =>
    event.sender === win.webContents && /^[0-9a-f]{40}$/.test(id) ? stemsModel(stemsDir(id)) : null,
  )
  ipcMain.handle('vx:stems-cached', (event, id) => {
    if (event.sender !== win.webContents || !/^[0-9a-f]{40}$/.test(id)) return null
    return readStems(stemsDir(id))
  })
  // One piece of a stem's WAV file; `first` starts the file anew.
  ipcMain.handle('vx:pcm-part', async (event, id, name, bytes, first) => {
    if (event.sender !== win.webContents || !/^[0-9a-f]{40}$/.test(id)) return null
    if (![...STEM_NAMES, ...VOX_NAMES].includes(name) || !(bytes instanceof Uint8Array)) return null
    const file = path.join(sentDir(id), name + '.wav')
    if (first) await fs.promises.mkdir(sentDir(id), { recursive: true })
    await fs.promises.writeFile(file, bytes, { flag: first ? 'w' : 'a' })
    return true
  })
  const sent = (id, names) => names.every((name) => fs.existsSync(path.join(sentDir(id), name + '.wav')))
  // Made already by the DJ's own server: brought over and stored as if made here.
  ipcMain.handle('vx:stems-fetch', async (event, id) => {
    if (event.sender !== win.webContents || !/^[0-9a-f]{40}$/.test(id)) return false
    const final = stemsDir(id)
    const dir = final + '.srv'
    fs.rmSync(dir, { recursive: true, force: true })
    try {
      if (!(await servers.readyStems(id, dir, { names: STEM_NAMES, model: STEM_MODEL }, { names: VOX_NAMES, model: VOX_MODEL }))) return false
      fs.rmSync(final, { recursive: true, force: true })
      fs.renameSync(dir, final)
      return true
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
  ipcMain.handle('vx:stems-save', (event, id) => {
    if (event.sender !== win.webContents || !/^[0-9a-f]{40}$/.test(id) || !sent(id, STEM_NAMES)) return null
    return saveStems(id)
  })

  ipcMain.handle('vx:vox-has', (event, id) => {
    if (event.sender !== win.webContents || !/^[0-9a-f]{40}$/.test(id)) return null
    const dir = stemsDir(id)
    try {
      if (fs.readFileSync(path.join(dir, 'vox.txt'), 'utf8').trim() !== VOX_MODEL) return null
    } catch {
      return null
    }
    const there = (name) => ['.m4a', '.wav'].some((ext) => fs.existsSync(path.join(dir, name + ext)))
    return VOX_NAMES.every(there) ? VOX_MODEL : null
  })
  ipcMain.handle('vx:vox-cached', (event, id) => {
    if (event.sender !== win.webContents || !/^[0-9a-f]{40}$/.test(id)) return null
    return readVox(stemsDir(id))
  })
  ipcMain.handle('vx:vox-save', (event, id) => {
    if (event.sender !== win.webContents || !/^[0-9a-f]{40}$/.test(id) || !sent(id, VOX_NAMES)) return null
    return saveVox(id)
  })
  // EXPORT STEMS: the DJ picks a folder, then each file is written there (only into the folder picked).
  let exportDir = null
  ipcMain.handle('vx:export-folder', async (event) => {
    if (event.sender !== win.webContents) return null
    const r = await dialog.showOpenDialog(win, { title: 'Export stems to', buttonLabel: 'Export here', properties: ['openDirectory', 'createDirectory'] })
    exportDir = r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
    return exportDir
  })
  ipcMain.handle('vx:export-write', async (event, dir, name, pcm, rate, bits) => {
    if (event.sender !== win.webContents || !exportDir || dir !== exportDir || !(pcm instanceof Float32Array)) return null
    const base = String(name).replace(/[\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'stems'
    let file = path.join(exportDir, base + '.wav')
    for (let i = 2; fs.existsSync(file); i++) file = path.join(exportDir, `${base} (${i}).wav`)
    await fs.promises.writeFile(file, wavPcm(pcm, Number(rate) || 44100, bits === 24 ? 24 : 16))
    return file
  })
  ipcMain.handle('vx:export-reveal', (event, file) => {
    if (event.sender !== win.webContents || !exportDir || typeof file !== 'string' || path.dirname(file) !== exportDir) return
    shell.showItemInFolder(file)
  })

  // Lyrics: timed lines transcribed on this Mac by whisper.cpp, cached per track and language.
  ipcMain.handle('vx:lyrics-available', () => !!whisperBin() && fs.existsSync(WHISPER_MODEL))
  // The lyrics model: is it here, and installing it on request (the renderer asks the DJ first).
  // The microphone: macOS only lets the app hear it once the user said yes, and Chromium does not ask by itself.
  ipcMain.handle('vx:mic-access', async () => {
    if (process.platform !== 'darwin') return 'granted'
    const status = systemPreferences.getMediaAccessStatus('microphone')
    if (status !== 'not-determined') return status
    return (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied'
  })
  ipcMain.handle('vx:mic-settings', () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'))

  ipcMain.handle('vx:lyrics-model', () => ({
    bin: !!whisperBin(),
    ready: fs.existsSync(WHISPER_MODEL),
    sizeMb: Math.round(MODEL_SIZE / 1048576),
  }))
  ipcMain.handle('vx:lyrics-install', (event) => {
    if (event.sender !== win.webContents) return false
    return installModel((p) => !win.isDestroyed() && win.webContents.send('vx:lyrics-install-progress', p))
  })
  ipcMain.handle('vx:lyrics-cached', async (event, id, lang) => {
    if (event.sender !== win.webContents || !/^[0-9a-f]{40}$/.test(id) || !/^[a-z]{2,4}$/.test(lang)) return null
    try {
      return JSON.parse(await fs.promises.readFile(lyricsFile(id, lang), 'utf8'))
    } catch {
      return null
    }
  })
  ipcMain.handle('vx:transcribe', (event, id, pcm, lang) => {
    if (event.sender !== win.webContents || !/^[0-9a-f]{40}$/.test(id) || !(pcm instanceof Float32Array)) return null
    if (!/^[a-z]{2,4}$/.test(lang) || !whisperBin() || !fs.existsSync(WHISPER_MODEL)) return null
    const job = lyricsQueue.then(() =>
      transcribe(id, pcm, lang, (p) => !win.isDestroyed() && win.webContents.send('vx:lyrics-progress', id, p)),
    )
    lyricsQueue = job.catch(() => undefined) // one at a time: each one uses the whole GPU
    return job
  })

  // Drops: text spoken by one of the Mac's own voices (no download), returned as WAV bytes.
  ipcMain.handle('vx:voices', async (event) => {
    if (event.sender !== win.webContents || process.platform !== 'darwin') return []
    return listVoices()
  })
  ipcMain.handle('vx:speak', async (event, text, voice, rate) => {
    if (event.sender !== win.webContents || process.platform !== 'darwin') return null
    if (typeof text !== 'string' || !text.trim() || text.length > 400) return null
    const voices = await listVoices()
    if (!voices.some((v) => v.name === voice)) return null
    const dir = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'vx-drop-'))
    const input = path.join(dir, 'text.txt')
    const output = path.join(dir, 'drop.wav')
    try {
      await fs.promises.writeFile(input, text.trim(), 'utf8')
      const words = Math.round(Math.min(360, Math.max(90, Number(rate) || 180)))
      // Text goes in through a file, so nothing in it can be read as an option of `say`.
      await run('/usr/bin/say', [
        '-v',
        voice,
        '-r',
        String(words),
        '-f',
        input,
        '-o',
        output,
        '--file-format=WAVE',
        '--data-format=LEI16@44100',
      ])
      return await fs.promises.readFile(output)
    } catch {
      return null
    } finally {
      fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  await win.loadURL(ORIGIN)
})

// ───────────────────────── lyrics (whisper.cpp) ─────────────────────────

// The model lives in the app's data folder (VX_USER_DATA: a test folder instead).
const MODELS_DIR = process.env.VX_USER_DATA
  ? path.join(process.env.VX_USER_DATA, 'models')
  : path.join(app.getPath('appData'), 'VirtualX', 'models')
const WHISPER_MODEL = path.join(MODELS_DIR, 'ggml-large-v3-turbo-q5_0.bin')
// Downloaded once, when the DJ presses "Instalar letras"; checked byte for byte before use.
const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin'
const MODEL_SIZE = 574041195
const MODEL_SHA256 = '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'
// whisper.cpp ships with the app (built for this Mac's processor, GPU via Metal); Homebrew's as a fallback.
const whisperBin = () =>
  [
    app.isPackaged ? path.join(process.resourcesPath, 'whisper-cli') : path.join(__dirname, 'bin', process.arch, 'whisper-cli'),
    '/opt/homebrew/bin/whisper-cli',
    '/usr/local/bin/whisper-cli',
  ].find((p) => fs.existsSync(p)) || null

let installing = null
/** Downloads the lyrics model (about 550 MB) with progress; only kept if its SHA-256 is the expected one. */
function installModel(progress) {
  if (fs.existsSync(WHISPER_MODEL)) return Promise.resolve(true)
  installing ??= (async () => {
    await fs.promises.mkdir(MODELS_DIR, { recursive: true })
    const part = WHISPER_MODEL + '.part'
    const res = await net.fetch(MODEL_URL)
    if (!res.ok || !res.body) throw new Error('download falhou (' + res.status + ')')
    const total = Number(res.headers.get('content-length')) || MODEL_SIZE
    const hash = crypto.createHash('sha256')
    const out = fs.createWriteStream(part)
    let got = 0
    let shown = 0
    try {
      for await (const chunk of res.body) {
        const buf = Buffer.from(chunk)
        hash.update(buf)
        got += buf.length
        if (!out.write(buf)) await once(out, 'drain')
        if (got - shown > 2e6) {
          shown = got
          progress(got / total)
        }
      }
      out.end()
      await once(out, 'finish')
      if (got !== MODEL_SIZE || hash.digest('hex') !== MODEL_SHA256) throw new Error('the downloaded file does not match')
      await fs.promises.rename(part, WHISPER_MODEL)
    } catch (e) {
      out.destroy()
      await fs.promises.rm(part, { force: true })
      throw e
    }
    progress(1)
    return true
  })().finally(() => (installing = null))
  return installing
}
const lyricsFile = (id, lang) => path.join(app.getPath('userData'), 'lyrics', id + '-' + lang + '.json')
let lyricsQueue = Promise.resolve()

/** Mono float32 at 16 kHz as a 16-bit WAV file, what whisper.cpp reads. */
function wav16k(pcm) {
  const out = Buffer.alloc(44 + pcm.length * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + pcm.length * 2, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(16000, 24)
  out.writeUInt32LE(32000, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(pcm.length * 2, 40)
  for (let i = 0; i < pcm.length; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + i * 2)
  return out
}

// Whisper "hears" these in silence or music: subtitle credits, thanks, music tags.
const JUNK = /legenda|transcri[çc][ãa]o|subt[ií]tulo|amara\.org|obrigad|tchau|thank(s| you)|^\W*m[uú]sic[ao]?\W*$|♪|^\W*$/i

/**
 * Keeps only lines that were really sung: drops the stock phrases above, and a line that keeps coming
 * back with very unsure words (whisper repeating itself over an instrumental).
 */
function cleanLines(segments) {
  const rows = segments.map((s) => {
    const p = (s.tokens || []).filter((t) => !String(t.text).startsWith('[_')).map((t) => t.p)
    return { time: s.offsets.from / 1000, end: s.offsets.to / 1000, text: String(s.text).trim(), low: p.length ? Math.min(...p) : 0 }
  })
  const count = {}
  rows.forEach((r) => (count[r.text.toLowerCase()] = (count[r.text.toLowerCase()] || 0) + 1))
  const kept = rows.filter((r) => !JUNK.test(r.text) && !(count[r.text.toLowerCase()] >= 3 && r.low < 0.15))
  return kept.length >= 3 ? kept.map(({ time, end, text }) => ({ time, end, text })) : [] // two stray lines = instrumental
}

async function transcribe(id, pcm, lang, progress) {
  const file = lyricsFile(id, lang)
  try {
    return JSON.parse(await fs.promises.readFile(file, 'utf8'))
  } catch {
    /* not done yet */
  }
  const dir = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'vx-lyrics-'))
  try {
    const input = path.join(dir, 'voice.wav')
    await fs.promises.writeFile(input, wav16k(pcm))
    const base = path.join(dir, 'out')
    await new Promise((resolve, reject) => {
      const args = [
        '-m',
        WHISPER_MODEL,
        '-f',
        input,
        '-l',
        lang,
        '-ojf',
        '-of',
        base,
        '-ml',
        '60',
        '-sow',
        '-sns',
        '-mc',
        '0',
        '-pp',
        '-np',
      ]
      const child = spawn(whisperBin(), args)
      let tail = ''
      child.stderr.on('data', (chunk) => {
        tail = (tail + chunk).slice(-4000)
        const m = String(chunk).match(/progress\s*=\s*(\d+)%/g)
        if (m) progress(Number(m.pop().match(/(\d+)/)[1]) / 100)
      })
      child.on('error', reject)
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(tail.trim().split('\n').pop() || 'exit ' + code))))
    })
    const json = JSON.parse(await fs.promises.readFile(base + '.json', 'utf8'))
    const lines = cleanLines(json.transcription || [])
    await fs.promises.mkdir(path.dirname(file), { recursive: true })
    await fs.promises.writeFile(file, JSON.stringify(lines))
    return lines
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

// Novelty voices that sing or make noises: no use for a spoken drop.
const NOVELTY = /^(Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox)$/
let voiceList = null
async function listVoices() {
  if (voiceList) return voiceList
  // Whole output at once: the line-by-line reader of run() can split a line between two chunks.
  const out = await new Promise((resolve) => execFile('/usr/bin/say', ['-v', '?'], (error, stdout) => resolve(error ? '' : String(stdout))))
  voiceList = out
    .split('\n')
    .map((line) => line.match(/^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#/))
    .filter(Boolean)
    .map((m) => ({ name: m[1].trim(), lang: m[2] }))
    .filter((v) => /^(pt|en|es|fr|it)_/.test(v.lang) && !NOVELTY.test(v.name))
  return voiceList
}

app.on('window-all-closed', () => app.quit())
app.on('quit', () => vite?.kill())
