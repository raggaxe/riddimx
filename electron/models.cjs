/**
 * The AI models that separate stems (AI Stems, Settings → Extensions). They are not in the app: they are
 * downloaded when the DJ installs the extension, each kept only if its SHA-256 is the expected one.
 * A download that stops (no network, app closed) goes on from where it was.
 *
 * Packaged app: in the app's data folder, served to the page at /models/ (main.cjs, serveDist).
 * From source: in public/models, where the dev server finds them; those are never deleted from here.
 */
const { app, net } = require('electron')
const crypto = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')

// A new version of a model goes in a new release (models-2…): apps already installed keep using theirs.
const RELEASE = 'https://github.com/raggaxe/riddimx/releases/download/models-1/'
const MODELS = [
  {
    file: 'htdemucs.onnx', // vocals, drums, bass, other (src/engine/ai/demucs.ts)
    url: RELEASE + 'htdemucs.onnx',
    size: 174264717,
    sha256: '04c2b1a149788d048f710a6140446a72f7b4bab3171bc42189176a64ed609c78',
  },
  {
    file: 'UVR_MDXNET_KARA_2.onnx', // lead and backing (src/engine/ai/karaoke.ts), from the project that made it
    url: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR_MDXNET_KARA_2.onnx',
    size: 52786726,
    sha256: 'bf32e15105a09c0f7dddd2b67346146334d6f3ecb399ed7638eba2ab07cbf5f4',
  },
]
const TOTAL = MODELS.reduce((sum, m) => sum + m.size, 0)
const TRUSTED = /^https:\/\/(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)\//
/** With nothing arriving for this long, the download gives up (what came is kept). */
const STALL_MS = 30_000

const modelsDir = () => (app.isPackaged ? path.join(app.getPath('userData'), 'models') : path.join(__dirname, '..', 'public', 'models'))

/** The file a /models/ address stands for, or null: only the models above. */
const modelFile = (name) => (MODELS.some((m) => m.file === name) ? path.join(modelsDir(), name) : null)

const sizeOf = (file) => {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

/** From source any file will do: a model exported again on this computer is not the same byte for byte. */
const here = (m) => {
  const size = sizeOf(path.join(modelsDir(), m.file))
  return app.isPackaged ? size === m.size : size > 0
}

async function download(model, signal, arrived) {
  const file = path.join(modelsDir(), model.file)
  const part = file + '.part'
  if (sizeOf(part) > model.size) await fs.promises.rm(part, { force: true })
  const hash = crypto.createHash('sha256')
  let got = 0
  // What an earlier try left counts, and goes through the check too.
  if (sizeOf(part)) {
    for await (const chunk of fs.createReadStream(part)) {
      hash.update(chunk)
      got += chunk.length
    }
  }
  arrived(got)
  if (got < model.size) {
    const stalled = new AbortController()
    let timer = setTimeout(() => stalled.abort(), STALL_MS)
    let out = null
    try {
      const res = await net.fetch(model.url, {
        headers: { 'User-Agent': 'RiddimX', ...(got ? { Range: `bytes=${got}-` } : {}) },
        signal: AbortSignal.any([signal, stalled.signal]),
      })
      if (!res.ok || !res.body) throw new Error('The download was refused (' + res.status + ').')
      if (res.url && !TRUSTED.test(res.url)) throw new Error('The download was sent somewhere else.')
      if (got && res.status !== 206) {
        // The whole file came instead of the rest: start over.
        await fs.promises.rm(part, { force: true })
        return await download(model, signal, arrived)
      }
      out = fs.createWriteStream(part, { flags: 'a' })
      const failed = new Promise((_, reject) => out.once('error', reject))
      failed.catch(() => undefined)
      for await (const chunk of res.body) {
        clearTimeout(timer)
        timer = setTimeout(() => stalled.abort(), STALL_MS)
        const buf = Buffer.from(chunk)
        hash.update(buf)
        got += buf.length
        if (got > model.size) break
        if (!out.write(buf)) await Promise.race([once(out, 'drain'), failed])
        arrived(got)
      }
      out.end()
      await Promise.race([once(out, 'finish'), failed])
    } catch (e) {
      out?.destroy()
      if (signal.aborted) throw new Error('cancelled')
      if (stalled.signal.aborted) throw new Error('The download stopped. Check the connection.')
      if (e?.code === 'ENOSPC') throw new Error('The disk is full.')
      if (/^net::|fetch failed|terminated|aborted/i.test(String(e?.message))) throw new Error('No connection to the download.')
      throw e
    } finally {
      clearTimeout(timer)
    }
    if (got < model.size) throw new Error('The download was cut short. Try again: it goes on from there.')
  }
  if (got !== model.size || hash.digest('hex') !== model.sha256) {
    await fs.promises.rm(part, { force: true })
    throw new Error('The downloaded file is not the expected one.')
  }
  await fs.promises.rename(part, file)
}

function createModels() {
  let job = null // { done, abort }
  let removing = Promise.resolve() // installed again right after: only once the old files are gone

  const state = async () => {
    await removing
    return { ready: MODELS.every(here), size: TOTAL }
  }

  async function run(signal, progress) {
    await removing
    await fs.promises.mkdir(modelsDir(), { recursive: true })
    const missing = MODELS.filter((m) => !here(m))
    const left = missing.reduce((sum, m) => sum + m.size - sizeOf(path.join(modelsDir(), m.file + '.part')), 0)
    const disk = await fs.promises.statfs(modelsDir()).catch(() => null)
    if (disk && disk.bavail * disk.bsize < left + 100e6) throw new Error(`Not enough space on the disk: it needs ${Math.ceil(left / 1e6)} MB.`)
    let before = TOTAL - missing.reduce((sum, m) => sum + m.size, 0)
    let shown = -1
    for (const model of missing) {
      await download(model, signal, (got) => {
        const p = Math.floor(((before + got) / TOTAL) * 100)
        if (p !== shown) progress((shown = p) / 100)
      })
      before += model.size
    }
  }

  return {
    state,
    /** Downloads what is missing. Resolves to { ok } or { error }; asked twice, it is one download. */
    install(progress) {
      if (!job) {
        const abort = new AbortController()
        const mine = { abort, done: null }
        mine.done = run(abort.signal, progress)
          .then(
            () => ({ ok: true }),
            (e) => ({ ok: false, error: String(e?.message || e) }),
          )
          .finally(() => job === mine && (job = null))
        job = mine
      }
      return job.done
    },
    /** Stops a download under way and gives the disk space back. */
    remove() {
      const current = job
      job = null
      current?.abort.abort()
      const before = removing
      removing = (async () => {
        await before
        await current?.done
        if (!app.isPackaged) return
        for (const m of MODELS) for (const end of ['', '.part']) await fs.promises.rm(path.join(modelsDir(), m.file + end), { force: true })
      })().catch((e) => console.error('models', e))
      return removing
    },
  }
}

module.exports = { createModels, modelFile }
