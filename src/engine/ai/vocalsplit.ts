/**
 * LEAD and BACKING of a track: its AI VOCAL stem split by the karaoke model (karaoke.ts, in a worker),
 * stored by the desktop app beside the other stems, so it is done once per track. A track separated again
 * (new stems) loses them with its old stems, and they are made again from the new VOCAL when asked.
 */
import { mixer } from '../mixer'
import { desktop } from '../ytremote'
import { KARAOKE_MODEL, KARAOKE_RATE } from './karaoke'

export type VoxPart = 'lead' | 'backing'

/** Whether this app can split vocals (the desktop app stores the result). */
export const canSplitVox = (): boolean => !!desktop?.voxSave

/** The stored LEAD and BACKING of a track, decoded, or null when they were never made. */
export async function cachedVox(id: string): Promise<Record<VoxPart, AudioBuffer> | null> {
  const files = await desktop?.voxCached?.(id)
  if (!files) return null
  const [lead, backing] = await Promise.all([files.lead, files.backing].map((f) => mixer.ctx.decodeAudioData(f.slice().buffer)))
  return { lead, backing }
}

/** An AudioBuffer at another rate (the stems' own), through an offline render. */
async function resample(b: AudioBuffer, rate: number): Promise<AudioBuffer> {
  if (b.sampleRate === rate) return b
  const off = new OfflineAudioContext(2, Math.ceil((b.length * rate) / b.sampleRate), rate)
  const src = off.createBufferSource()
  src.buffer = b
  src.connect(off.destination)
  src.start()
  return off.startRendering()
}

const interleave = (l: Float32Array, r: Float32Array): Float32Array => {
  const out = new Float32Array(l.length * 2)
  for (let i = 0; i < l.length; i++) {
    out[2 * i] = l[i]
    out[2 * i + 1] = r[i]
  }
  return out
}

/**
 * Splits a track's VOCAL stem into LEAD and BACKING (about 10-20 s per minute of music), stores them and
 * returns them at the VOCAL stem's rate. `onProgress` gets 0…1.
 */
export function splitVox(id: string, vocals: AudioBuffer, onProgress: (p: number) => void): Promise<Record<VoxPart, AudioBuffer>> {
  // The same track asked twice (the library's queue and a deck): one split, both told how it goes.
  let job = running.get(id)
  if (!job) {
    const listeners = new Set<(p: number) => void>()
    const done = run(id, vocals, (p) => listeners.forEach((l) => l(p))).finally(() => running.delete(id))
    job = { done, listeners }
    running.set(id, job)
  }
  job.listeners.add(onProgress)
  return job.done
}

const running = new Map<string, { done: Promise<Record<VoxPart, AudioBuffer>>; listeners: Set<(p: number) => void> }>()

/** Whether the track's LEAD and BACKING are stored (by the model in use). */
export async function hasVox(id: string): Promise<boolean> {
  return (await desktop?.voxHas?.(id)) === KARAOKE_MODEL
}

async function run(id: string, vocals: AudioBuffer, onProgress: (p: number) => void): Promise<Record<VoxPart, AudioBuffer>> {
  const at44 = await resample(vocals, KARAOKE_RATE)
  const left = at44.getChannelData(0).slice()
  const right = (at44.numberOfChannels > 1 ? at44.getChannelData(1) : at44.getChannelData(0)).slice()
  const worker = new Worker(new URL('./karaoke.worker.ts', import.meta.url), { type: 'module' })
  try {
    const out = await new Promise<{ lead: [Float32Array, Float32Array]; backing: [Float32Array, Float32Array] }>((resolve, reject) => {
      worker.onmessage = (e) => {
        if ('progress' in e.data) onProgress(e.data.progress)
        else if ('error' in e.data) reject(new Error(e.data.error))
        else resolve(e.data)
      }
      worker.onerror = (e) => reject(new Error(e.message))
      worker.postMessage({ left, right }, [left.buffer, right.buffer])
    })
    // Stored first (as the other stems are), then handed back at the stems' rate.
    await desktop?.voxSave?.(id, { lead: interleave(...out.lead), backing: interleave(...out.backing) }, KARAOKE_RATE).catch((e) => console.warn('Vocals not stored', e))
    const buf = (pair: [Float32Array, Float32Array]) => {
      const b = new AudioBuffer({ numberOfChannels: 2, length: pair[0].length, sampleRate: KARAOKE_RATE })
      b.copyToChannel(pair[0] as Float32Array<ArrayBuffer>, 0)
      b.copyToChannel(pair[1] as Float32Array<ArrayBuffer>, 1)
      return resample(b, vocals.sampleRate)
    }
    const [lead, backing] = await Promise.all([buf(out.lead), buf(out.backing)])
    return { lead, backing }
  } finally {
    worker.terminate()
  }
}
