import { MODEL, SAMPLE_RATE, SOURCES, type Source } from './demucs'
import { Cancelled, canSeparate } from './models'
import { copyChannels } from '../slices'
import { desktop, storePcm, type StemFiles } from '../ytremote'

/**
 * The built-in stem separator, as the app uses it: one worker holding the model, one job per track,
 * resampled to 44.1 kHz first. The worker runs one segment at a time and gives the tracks on the
 * decks their turn first (setUrgent). The model file comes with the AI Stems
 * extension (models.ts); without it nothing is separated here.
 */

let worker: Worker | null = null
let urgent: string[] = []
let idle = 0
let jobs = 0

/** With nothing to do for this long, the worker is closed and the model's memory given back. */
const IDLE_MS = 3 * 60_000

/** Which engine the last separation ran on ('GPU' or 'CPU'), for the status line. */
export let stemsEngine: string | null = null

interface Task {
  job: Promise<StemFiles | null>
  listeners: Set<(p: number) => void>
  queued: boolean // the library's own queue wants it: never cancelled
  started: boolean // it has had the model at least once
  cancelled: boolean
  key: string // the job's own name in the worker
}

const pending = new Map<string, Task>()

function engine(): Worker {
  window.clearTimeout(idle)
  if (!worker) {
    worker = new Worker(new URL('./stems.worker.ts', import.meta.url), { type: 'module' })
    worker.postMessage({ type: 'urgent', tracks: urgent })
  }
  return worker
}

function rest(): void {
  window.clearTimeout(idle)
  idle = window.setTimeout(() => {
    if (pending.size) return
    worker?.terminate()
    worker = null
  }, IDLE_MS)
}

/** A track is on its way to be separated: the model is loaded meanwhile. */
export function warmStems(): void {
  if (!canSeparate() || worker) return
  engine().postMessage({ type: 'warm' })
  rest()
}

/**
 * The tracks on the decks (file ids), most urgent first: they go ahead of everything else at the next
 * segment. One that was only wanted for a deck and left it before it started is dropped.
 */
export function setUrgent(ids: string[]): void {
  const left = urgent.filter((id) => !ids.includes(id))
  urgent = ids
  worker?.postMessage({ type: 'urgent', tracks: ids })
  for (const id of left) {
    const task = pending.get(id)
    if (!task || task.queued || task.started) continue
    task.cancelled = true
    pending.delete(id)
    worker?.postMessage({ type: 'cancel', id: task.key })
  }
}

const stops = new Set<() => void>() // the jobs in the worker

/** The models are going away: what is being separated is given up, and their memory freed. */
export function stopStems(): void {
  for (const stop of [...stops]) stop()
  window.clearTimeout(idle)
  worker?.terminate()
  worker = null
}

async function to441(buffer: AudioBuffer): Promise<Float32Array<ArrayBuffer>[]> {
  if (buffer.sampleRate === SAMPLE_RATE && buffer.numberOfChannels >= 2) return copyChannels(buffer)
  const length = Math.ceil(buffer.duration * SAMPLE_RATE)
  const ctx = new OfflineAudioContext(2, length, SAMPLE_RATE)
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.connect(ctx.destination)
  src.start()
  const out = await ctx.startRendering()
  return copyChannels(out)
}

/** Separates `buffer` into drums, bass, other and vocals: a 44.1 kHz WAV file each. */
async function separateStems(id: string, buffer: AudioBuffer, task: Task): Promise<Record<Source, ArrayBuffer>> {
  const [left, right] = await to441(buffer)
  if (task.cancelled || !canSeparate()) throw new Cancelled()
  const w = engine()
  return new Promise<Record<Source, ArrayBuffer>>((resolve, reject) => {
    const listen = (e: MessageEvent) => {
      const m = e.data
      if (m.id !== task.key) return
      if (m.started) {
        task.started = true
        task.listeners.forEach((f) => f(0))
      }
      if (m.engine) stemsEngine = m.engine
      if (typeof m.progress === 'number') task.listeners.forEach((f) => f(m.progress))
      if (m.wavs) {
        done()
        resolve(m.wavs)
      }
      if (m.error) {
        done()
        reject(task.cancelled ? new Cancelled() : new Error(m.error))
      }
    }
    const crashed = (e: ErrorEvent) => {
      done()
      w.terminate()
      if (worker === w) worker = null
      reject(new Error(e.message || 'the separator stopped'))
    }
    const done = () => {
      stops.delete(stop)
      w.removeEventListener('message', listen)
      w.removeEventListener('error', crashed)
    }
    const stop = () => {
      done()
      reject(new Cancelled())
    }
    stops.add(stop)
    w.addEventListener('message', listen)
    w.addEventListener('error', crashed)
    w.postMessage({ type: 'job', id: task.key, track: id, left, right }, [left.buffer, right.buffer])
  })
}

/** SHA-1 of a file's bytes: the name its stems are stored under. */
export async function fileId(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The AI stems of one file (desktop app) by the current model: from the store, or separated and stored now
 * (replacing stems by an older model). One job per
 * file however many ask (the library separating it and a deck waiting for it share the same work).
 * `onProgress` is called only while it is being separated. `queued`: asked by the library's queue.
 */
export function stemsFor(id: string, buffer: () => Promise<AudioBuffer>, onProgress?: (p: number) => void, queued = false): Promise<StemFiles | null> {
  const app = desktop
  if (!app?.stemsSave) return Promise.resolve(null)
  let task = pending.get(id)
  if (!task) {
    const made: Task = { job: Promise.resolve(null), listeners: new Set(), queued, started: false, cancelled: false, key: 'job' + ++jobs }
    made.job = (async () => {
      if ((await stemsModel(id)) === MODEL) return app.stemsCached(id)
      // Made already by the DJ's server: LEAD and BACKING come with them.
      if (await app.stemsFetch?.(id).catch(() => false)) return app.stemsCached(id)
      if (!canSeparate()) throw new Cancelled()
      const stems = await separateStems(id, await buffer(), made)
      await storePcm(id, stems)
      return app.stemsSave!(id)
    })()
    task = made
    pending.set(id, made)
    void made.job
      .catch(() => undefined)
      .finally(() => {
        if (pending.get(id) === made) pending.delete(id)
        if (!pending.size) rest()
      })
  }
  if (queued) task.queued = true
  if (onProgress) task.listeners.add(onProgress)
  return task.job
}

/** The model that made a file's stored stems, or null when there are none (cheap: nothing is read). */
export async function stemsModel(id: string): Promise<string | null> {
  if (!desktop?.stemsHas) return (await desktop?.stemsCached(id)) ? MODEL : null
  return desktop.stemsHas(id)
}

export { Cancelled, SOURCES, SAMPLE_RATE }
