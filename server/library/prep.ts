/**
 * Gets the music of the DJ's server ready before anybody plays it: BPM, key and length, the four stems,
 * and LEAD / BACKING. The very code of the app (src/engine), run by Node on the server's processor, so what
 * it makes is what the app would have made. One track at a time, at the lowest priority; new music is
 * picked up by itself. Build: npm run server:prep. See README.md.
 *
 *   node riddimx-prep.mjs --out <folder> --models <folder> [--api http://127.0.0.1:8097] [--threads 4] [--only <id>]
 *
 * Out: <folder>/<id>/ meta.json · drums, bass, other, vocals .m4a + model.txt · lead, backing .m4a + vox.txt
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import * as ort from 'onnxruntime-node'
import { MODEL, SAMPLE_RATE, SOURCES, separate } from '../../src/engine/ai/demucs'
import { KARAOKE_MODEL, KARAOKE_TAG, splitVocals } from '../../src/engine/ai/karaoke'
import { wav16 } from '../../src/engine/ai/wav'
import { detectBpm } from '../../src/engine/analyze'
import { Chroma } from '../../src/engine/key'

const arg = (name: string, or = ''): string => {
  const i = process.argv.indexOf('--' + name)
  return i > 0 ? process.argv[i + 1] : or
}
const OUT = path.resolve(arg('out', 'ready'))
const MODELS = path.resolve(arg('models', 'models'))
const API = arg('api', 'http://127.0.0.1:8097')
const THREADS = Number(arg('threads', '4'))
const ONLY = arg('only')
/** Raised when BPM or key are measured in another way: every track is measured again. */
const META = 1
const MIN_SEC = 40 // shorter: a sample, not a track (SAMPLE_SEC in src/serverlib.ts)
const MAX_SEC = 15 * 60 // longer: a whole set or album side, too much memory for this machine

interface Track {
  id: string
  title: string
  dur: number
  added: number
}

const say = (...a: unknown[]) => console.log(new Date().toISOString().slice(0, 19), ...a)
const dirOf = (id: string) => path.join(OUT, id)
const read = (id: string, file: string): string => {
  try {
    return fs.readFileSync(path.join(dirOf(id), file), 'utf8').trim()
  } catch {
    return ''
  }
}

/** Runs ffmpeg with `input` on its standard input; what it writes comes back. */
function ffmpeg(args: string[], input?: Uint8Array): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-v', 'error', ...args], { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let err = ''
    p.stdout!.on('data', (d) => out.push(d))
    p.stderr!.on('data', (d) => (err = (err + d).slice(-500)))
    p.on('error', reject)
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err.trim() || 'ffmpeg ' + code))))
    if (input) {
      p.stdin!.on('error', () => undefined)
      p.stdin!.end(input)
    }
  })
}

const floats = (b: Buffer): Float32Array<ArrayBuffer> => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)) as ArrayBuffer)

async function decode(file: string): Promise<[Float32Array, Float32Array]> {
  const pcm = floats(await ffmpeg(['-i', file, '-map', '0:a:0', '-ac', '2', '-ar', String(SAMPLE_RATE), '-f', 'f32le', '-']))
  const n = pcm.length >> 1
  const l = new Float32Array(n)
  const r = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    l[i] = pcm[2 * i]
    r[i] = pcm[2 * i + 1]
  }
  return [l, r]
}

/** An AnalyserNode's spectrum in dB: Blackman window, 8192 points, scaled by the size. */
function spectrum(x: Float32Array, at: number, db: Float32Array): void {
  const N = 8192
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / N) + 0.08 * Math.cos((4 * Math.PI * i) / N)
    re[i] = (x[at - N + i] ?? 0) * w
  }
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) [re[i], re[j]] = [re[j], re[i]]
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1
    for (let k = 0; k < half; k++) {
      const wr = Math.cos((2 * Math.PI * k) / size)
      const wi = -Math.sin((2 * Math.PI * k) / size)
      for (let a = k; a < N; a += size) {
        const b = a + half
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
  for (let i = 0; i < db.length; i++) db[i] = 20 * Math.log10(Math.hypot(re[i], im[i]) / N)
}

/** detectKey of src/engine/key.ts, with ffmpeg and the spectrum above in the place of Web Audio. */
async function keyOf(file: string, duration: number): Promise<string | null> {
  const rate = 22050
  const from = Math.min(duration * 0.2, 30)
  const seconds = Math.min(60, duration - from)
  if (seconds < 4) return null
  const x = floats(await ffmpeg(['-ss', String(from), '-t', String(seconds), '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-']))
  const chroma = new Chroma()
  const db = new Float32Array(4096)
  for (let t = 0.5; t < seconds; t += 0.25) {
    spectrum(x, Math.floor(t * rate), db)
    chroma.add(db, rate / 8192)
  }
  return chroma.key()
}

async function measure(id: string, file: string, [l, r]: [Float32Array, Float32Array]): Promise<void> {
  const duration = l.length / SAMPLE_RATE
  const buffer = { sampleRate: SAMPLE_RATE, length: l.length, duration, numberOfChannels: 2, getChannelData: (c: number) => (c ? r : l) } as unknown as AudioBuffer
  const meta = { v: META, bpm: detectBpm(buffer), key: await keyOf(file, duration), duration }
  fs.mkdirSync(dirOf(id), { recursive: true })
  fs.writeFileSync(path.join(dirOf(id), 'meta.tmp'), JSON.stringify(meta))
  fs.renameSync(path.join(dirOf(id), 'meta.tmp'), path.join(dirOf(id), 'meta.json'))
}

/** With --only, how far it is, to time a machine. */
const progress = (what: string) => (p: number) => ONLY && say(what, Math.round(p * 100) + '%', Math.round(process.memoryUsage().rss / 1e6) + ' MB')

const sessions = new Map<string, Promise<ort.InferenceSession>>()
function model(name: string): Promise<ort.InferenceSession> {
  let s = sessions.get(name)
  if (!s) {
    s = ort.InferenceSession.create(path.join(MODELS, name + '.onnx'), { executionProviders: ['cpu'], graphOptimizationLevel: 'all', intraOpNumThreads: THREADS, enableCpuMemArena: false, enableMemPattern: false })
    sessions.set(name, s)
  }
  return s
}

/** Written under other names first: a file with its final name is always whole. The marker comes last. */
async function store(id: string, wavs: Record<string, ArrayBuffer>, marker: string, tag: string): Promise<void> {
  const dir = dirOf(id)
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, wav] of Object.entries(wavs)) {
    const part = path.join(dir, name + '.part')
    await ffmpeg(['-y', '-i', '-', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-f', 'mp4', part], new Uint8Array(wav))
    fs.renameSync(part, path.join(dir, name + '.m4a'))
  }
  fs.writeFileSync(path.join(dir, marker), tag)
}

async function stemsOf(id: string, [left, right]: [Float32Array, Float32Array]): Promise<void> {
  const s = await model(MODEL)
  const stems = await separate(
    left,
    right,
    async (mix, mag) => {
      const out = await s.run({
        mix: new ort.Tensor('float32', mix, [1, 2, mix.length / 2]),
        mag: new ort.Tensor('float32', mag, [1, 4, 2048, mag.length / (4 * 2048)]),
      })
      return { spec: out.spec.data as Float32Array, wave: out.wave.data as Float32Array }
    },
    progress('stems'),
  )
  await store(id, Object.fromEntries(SOURCES.map((n) => [n, wav16(stems[n], SAMPLE_RATE)])), 'model.txt', MODEL)
}

/** LEAD and BACKING, from the stored VOCAL (as the app's library does). */
async function voicesOf(id: string): Promise<void> {
  const [left, right] = await decode(path.join(dirOf(id), 'vocals.m4a'))
  const k = await model(KARAOKE_MODEL)
  const run = async (input: Float32Array) => (await k.run({ input: new ort.Tensor('float32', input, [1, 4, 2048, 256]) })).output.data as Float32Array
  const { lead, backing } = await splitVocals(left, right, run, progress('voices'))
  const wav = ([l, r]: [Float32Array, Float32Array]) => {
    const o = new Float32Array(l.length * 2)
    for (let i = 0; i < l.length; i++) {
      o[2 * i] = l[i]
      o[2 * i + 1] = r[i]
    }
    return wav16(o, SAMPLE_RATE)
  }
  await store(id, { lead: wav(lead), backing: wav(backing) }, 'vox.txt', KARAOKE_TAG)
}

const measured = (id: string): boolean => {
  try {
    return JSON.parse(read(id, 'meta.json')).v === META
  } catch {
    return false
  }
}
const failed = new Map<string, number>()

type Job = 'measure' | 'stems' | 'voices'
/** What is left to do, the quickest and most useful first: BPM and key of everything, then stems, then voices. */
const JOBS: [Job, (id: string) => boolean][] = [
  ['measure', (id) => !measured(id)],
  ['stems', (id) => read(id, 'model.txt') !== MODEL],
  ['voices', (id) => read(id, 'vox.txt') !== KARAOKE_TAG],
]

/** The next one: playlists before the rest, newest first. */
async function next(): Promise<{ track: Track; job: Job } | null> {
  const lib = (await (await fetch(API + '/api/riddimx/library')).json()) as { tracks: Track[]; lists: { ids: string[] }[] }
  const listed = new Set(lib.lists.flatMap((l) => l.ids))
  const tracks = lib.tracks
    .filter((t) => (ONLY ? t.id === ONLY : t.dur >= MIN_SEC && t.dur <= MAX_SEC && (failed.get(t.id) ?? 0) < 2))
    .sort((a, b) => Number(listed.has(b.id)) - Number(listed.has(a.id)) || b.added - a.added)
  for (const [job, missing] of JOBS) {
    const track = tracks.find((t) => missing(t.id))
    if (track) return { track, job }
  }
  return null
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT, { recursive: true })
  const work = path.join(OUT, '.track')
  for (;;) {
    const todo = await next().catch((e) => {
      say('library not reached:', e.message)
      return null
    })
    if (!todo) {
      if (ONLY) return
      // Nothing to do: the models' memory goes back to the machine.
      for (const s of sessions.values()) await (await s).release()
      sessions.clear()
      await new Promise((r) => setTimeout(r, 60_000))
      continue
    }
    const { track, job } = todo
    const began = Date.now()
    try {
      if (job === 'voices') await voicesOf(track.id)
      else {
        const res = await fetch(API + '/api/riddimx/file/' + track.id)
        if (!res.ok) throw new Error('file ' + res.status)
        fs.writeFileSync(work, new Uint8Array(await res.arrayBuffer()))
        const pcm = await decode(work)
        if (job === 'measure') await measure(track.id, work, pcm)
        else await stemsOf(track.id, pcm)
      }
      say(job, track.title, Math.round((Date.now() - began) / 1000) + ' s', '(' + Math.round(track.dur) + ' s of music)')
    } catch (e) {
      failed.set(track.id, (failed.get(track.id) ?? 0) + 1)
      say('FAILED', job, track.title, (e as Error).message)
      if (ONLY) process.exit(1)
    }
  }
}

void main()
