import { computeDetail, computePeaks, detectBeatAnchor, detectBpm, detectDownbeat } from './analyze'
import { integratedLufs } from './loudness'
import { copyChannels } from './slices'
import type { Job } from './analysis.worker'

export interface Grid {
  bpm: number | null
  anchor: number | null
  barAt: number | null
}

/** What a deck needs before it can play a track. */
export interface TrackLook extends Grid {
  detail: Float32Array
  peaks: Float32Array
}

/** What can come a moment later. */
export interface TrackRest {
  lufs: number | null
  /** The channels backwards, for scratching; null when only the page's thread could have made them. */
  reversed: Float32Array[] | null
}

type Reply = { id: number; part: 'done' | 'rest' } & Partial<TrackLook> & Partial<TrackRest>

let jobs = 0

/** One worker, started at the first job. A job it cannot do resolves null, and is done on the page's thread. */
class Line {
  private worker: Worker | null = null
  private open = new Map<number, { done(r: Reply | null): void; rest(r: Reply | null): void }>()

  private crash = (): void => {
    this.worker?.terminate()
    this.worker = null
    const lost = [...this.open.values()]
    this.open.clear()
    for (const j of lost) {
      j.done(null)
      j.rest(null)
    }
  }

  ask(kind: Job['kind'], channels: Float32Array<ArrayBuffer>[], sampleRate: number): { done: Promise<Reply | null>; rest: Promise<Reply | null> } {
    const id = ++jobs
    let done!: (r: Reply | null) => void
    let rest!: (r: Reply | null) => void
    const out = { done: new Promise<Reply | null>((r) => (done = r)), rest: new Promise<Reply | null>((r) => (rest = r)) }
    this.open.set(id, { done, rest })
    try {
      if (!this.worker) {
        this.worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' })
        this.worker.onerror = this.crash
        this.worker.onmessage = (e: MessageEvent<Reply>) => {
          const job = this.open.get(e.data.id)
          if (!job) return
          if (e.data.part === 'done') job.done(e.data)
          else job.rest(e.data)
          if (kindOf.get(e.data.id) !== 'track' || e.data.part === 'rest') {
            this.open.delete(e.data.id)
            kindOf.delete(e.data.id)
          }
        }
      }
      kindOf.set(id, kind)
      this.worker.postMessage({ id, kind, channels, sampleRate } satisfies Job, channels.map((c) => c.buffer))
    } catch {
      this.crash()
    }
    return out
  }
}

const kindOf = new Map<number, Job['kind']>()

// The decks have a worker of their own: a long import never makes a track wait to load.
const decks = new Line()
const library = new Line()

/** detectBpm in a worker; on the page's thread only if the worker cannot run. */
export async function measureBpm(buffer: AudioBuffer): Promise<number | null> {
  const [first] = await copyChannels(buffer) // detectBpm reads the first channel only
  const r = await library.ask('bpm', [first], buffer.sampleRate).done
  return r ? (r.bpm ?? null) : detectBpm(buffer)
}

function gridHere(buffer: AudioBuffer): Grid {
  const bpm = detectBpm(buffer)
  const anchor = bpm ? detectBeatAnchor(buffer, bpm) : null
  return { bpm, anchor, barAt: bpm && anchor !== null ? detectDownbeat(buffer, bpm, anchor) : null }
}

/** Tempo, beat and the one of a bar of a deck's track. */
export async function measureGrid(buffer: AudioBuffer): Promise<Grid> {
  const r = await decks.ask('grid', await copyChannels(buffer), buffer.sampleRate).done
  return r ? { bpm: r.bpm ?? null, anchor: r.anchor ?? null, barAt: r.barAt ?? null } : gridHere(buffer)
}

/** Everything a deck shows and uses of a track it loads: `look` first, `rest` a moment later. */
export async function measureTrack(buffer: AudioBuffer): Promise<{ look: TrackLook; rest: Promise<TrackRest> }> {
  const job = decks.ask('track', await copyChannels(buffer), buffer.sampleRate)
  const r = await job.done
  const look = r
    ? { bpm: r.bpm ?? null, anchor: r.anchor ?? null, barAt: r.barAt ?? null, detail: r.detail!, peaks: r.peaks! }
    : { ...gridHere(buffer), detail: computeDetail(buffer), peaks: computePeaks(buffer) }
  const rest = job.rest.then((x) => (x ? { lufs: x.lufs ?? null, reversed: x.reversed ?? null } : { lufs: integratedLufs(buffer), reversed: null }))
  return { look, rest }
}
