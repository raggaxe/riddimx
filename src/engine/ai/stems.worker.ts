/// <reference lib="webworker" />
/**
 * Runs the stem separator off the page's thread: the ONNX model on the Mac's GPU (WebGPU, over
 * Metal) when it can, else on the processor (WebAssembly). Same result either way.
 * One model, loaded once, used by one track at a time, segment by segment: a track on a deck goes
 * ahead of the library's queue at the next segment, and the one it overtook carries on afterwards.
 * In:  { type: 'job', id, track, left, right }  (float32 at 44.1 kHz; track = the file's id)
 *      { type: 'urgent', tracks }  (tracks on the decks, most urgent first)
 *      { type: 'cancel', id }   (only a job that has not started)
 *      { type: 'warm' }         (load the model now, a job is on its way)
 * Out: { id, engine } · { id, started } · { id, progress } · { id, wavs } · { id, error }
 */
import * as ort from 'onnxruntime-web/webgpu'
import { separate, SAMPLE_RATE, SOURCES, MODEL_URL } from './demucs'
import { onGpu } from './gpu'
import { wav16 } from './wav'
import ortMjs from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'

// The engine's WebAssembly files, served by the app itself (dev server and packaged build alike).
ort.env.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm }
ort.env.wasm.numThreads = Math.max(1, Math.min(8, (self.navigator.hardwareConcurrency || 4) - 1))

let session: Promise<{ s: ort.InferenceSession; engine: string }> | null = null

function open(): Promise<{ s: ort.InferenceSession; engine: string }> {
  session ??= (async () => {
    const tries: [string, ort.InferenceSession.SessionOptions][] = [
      ['GPU', { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' }],
      ['CPU', { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }],
    ]
    const errors: string[] = []
    for (const [engine, options] of tries) {
      if (engine === 'GPU' && !('gpu' in self.navigator)) continue
      try {
        return { s: await ort.InferenceSession.create(MODEL_URL, options), engine }
      } catch (e) {
        errors.push(engine + ': ' + String((e as Error)?.stack ?? e))
      }
    }
    throw new Error(errors.join(' | ') || 'no engine')
  })()
  // A failed load is not remembered: the next job tries again.
  session.catch(() => (session = null))
  return session
}

// ───────────── who uses the model next ─────────────

interface Job {
  id: string
  track: string
  seq: number // order of arrival
  started: boolean
  cancelled: boolean
}

const jobs = new Map<string, Job>()
let urgent: string[] = []
let seq = 0
let busy = false
let waiting: (() => void)[] = []

function changed(): void {
  const wake = waiting
  waiting = []
  for (const go of wake) go()
}

/** Tracks on the decks first (in the order given), then the others as they arrived. */
const rank = (j: Job): number => {
  const u = urgent.indexOf(j.track)
  return u >= 0 ? u - urgent.length : j.seq
}

const next = (): Job | undefined => [...jobs.values()].sort((a, b) => rank(a) - rank(b))[0]

/** Waits until the model is free and this job is the one that should have it. */
async function turn(job: Job): Promise<void> {
  while (true) {
    if (job.cancelled) throw new Error('cancelled')
    if (!busy && next() === job) return
    await new Promise<void>((go) => waiting.push(go))
  }
}

async function work(job: Job, left: Float32Array, right: Float32Array): Promise<void> {
  const { id } = job
  try {
    // Nothing is set aside in memory for a job before its first turn.
    await turn(job)
    job.started = true
    self.postMessage({ id, started: true })
    const { s, engine } = await open()
    self.postMessage({ id, engine })
    const run = async (mix: Float32Array, mag: Float32Array) => {
      await turn(job)
      busy = true
      try {
        const pass = () =>
          s.run({
            mix: new ort.Tensor('float32', mix, [1, 2, mix.length / 2]),
            mag: new ort.Tensor('float32', mag, [1, 4, 2048, mag.length / (4 * 2048)]),
          })
        const out = await (engine === 'GPU' ? onGpu(pass) : pass())
        return { spec: out.spec.data as Float32Array, wave: out.wave.data as Float32Array }
      } finally {
        busy = false
        changed()
      }
    }
    const stems = await separate(left, right, run, (progress) => self.postMessage({ id, progress }))
    // As the files they are stored in, made here: the page only has to pass them on.
    const wavs = Object.fromEntries(SOURCES.map((name) => [name, wav16(stems[name], SAMPLE_RATE)]))
    self.postMessage({ id, wavs }, Object.values(wavs))
  } catch (err) {
    self.postMessage({ id, error: String((err as Error)?.message ?? err) })
  } finally {
    jobs.delete(id)
    changed()
  }
}

type Message =
  | { type: 'job'; id: string; track: string; left: Float32Array; right: Float32Array }
  | { type: 'urgent'; tracks: string[] }
  | { type: 'cancel'; id: string }
  | { type: 'warm' }

self.onmessage = (e: MessageEvent<Message>) => {
  const m = e.data
  if (m.type === 'job') {
    const job: Job = { id: m.id, track: m.track, seq: ++seq, started: false, cancelled: false }
    jobs.set(m.id, job)
    changed()
    void work(job, m.left, m.right)
  } else if (m.type === 'urgent') {
    urgent = m.tracks
    changed()
  } else if (m.type === 'cancel') {
    const job = jobs.get(m.id)
    if (job && !job.started) {
      job.cancelled = true
      jobs.delete(m.id)
      changed()
    }
  } else {
    void open().catch(() => undefined)
  }
}
