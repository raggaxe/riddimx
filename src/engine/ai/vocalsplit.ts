/**
 * LEAD and BACKING of a track: its AI VOCAL stem split by the karaoke model (karaoke.ts, in a worker),
 * stored by the desktop app beside the other stems, so it is done once per track. A track separated again
 * (new stems) loses them with its old stems, and they are made again from the new VOCAL when asked.
 */
import { mixer } from '../mixer'
import { copyChannels, sliced, toBuffer } from '../slices'
import { desktop, storePcm } from '../ytremote'
import { KARAOKE_RATE, KARAOKE_TAG } from './karaoke'
import { Cancelled, canSeparate } from './models'
import { header } from './wav'

export type VoxPart = 'lead' | 'backing'

/** Whether this app can split vocals now (the desktop app stores the result; the model comes with AI Stems). */
export const canSplitVox = (): boolean => !!desktop?.voxSave && canSeparate()

/** The stored LEAD and BACKING of a track, decoded, or null when they were never made. */
export async function cachedVox(id: string): Promise<Record<VoxPart, AudioBuffer> | null> {
  const files = await desktop?.voxCached?.(id)
  if (!files) return null
  const [lead, backing] = await Promise.all([files.lead, files.backing].map((f) => mixer.ctx.decodeAudioData(f.slice().buffer)))
  return { lead, backing }
}

/**
 * An AudioBuffer at another rate (44.1 kHz for the model, then the stems' own). Through decodeAudioData of a
 * float WAV in a context at that rate, which resamples with a proper filter: a buffer source played at another
 * rate interpolates in a straight line, which dulls the voice and leaves LEAD + BACKING short of VOCAL.
 */
export async function resample(b: AudioBuffer, rate: number): Promise<AudioBuffer> {
  if (b.sampleRate === rate) return b
  const ch = b.numberOfChannels
  const n = b.length
  const file = new ArrayBuffer(44 + n * ch * 4)
  header(new DataView(file), b.sampleRate, ch, 32, 3, n * ch * 4)
  const out = new Float32Array(file, 44)
  const data = Array.from({ length: ch }, (_, c) => b.getChannelData(c))
  await sliced(n, (from, to) => {
    for (let c = 0; c < ch; c++) for (let i = from, x = data[c]; i < to; i++) out[i * ch + c] = x[i]
  })
  return new OfflineAudioContext(ch, 1, rate).decodeAudioData(file)
}

/**
 * Splits a track's VOCAL stem into LEAD and BACKING (about 10-20 s per minute of music), stores them and
 * returns them at the VOCAL stem's rate. `onProgress` gets 0…1.
 */
export function splitVox(id: string, vocals: AudioBuffer, onProgress: (p: number) => void): Promise<Record<VoxPart, AudioBuffer>> {
  // The same track asked twice (the library's queue and a deck): one split, both told how it goes.
  let job = running.get(id)
  if (!job && !canSplitVox()) return Promise.reject(new Cancelled())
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

const stops = new Set<() => void>()

/** The model is going away: the splits under way are given up. */
export function stopVox(): void {
  for (const stop of [...stops]) stop()
}

/** Whether the track's LEAD and BACKING are stored (by the model in use). */
export async function hasVox(id: string): Promise<boolean> {
  return (await desktop?.voxHas?.(id)) === KARAOKE_TAG
}

async function run(id: string, vocals: AudioBuffer, onProgress: (p: number) => void): Promise<Record<VoxPart, AudioBuffer>> {
  const at44 = await resample(vocals, KARAOKE_RATE)
  const [left, second] = await copyChannels(at44)
  const right = second ?? left.slice()
  if (!canSplitVox()) throw new Cancelled()
  let stop = () => {}
  const worker = new Worker(new URL('./karaoke.worker.ts', import.meta.url), { type: 'module' })
  try {
    const out = await new Promise<{ lead: [Float32Array, Float32Array]; backing: [Float32Array, Float32Array]; wavs: Record<VoxPart, ArrayBuffer> }>((resolve, reject) => {
      stop = () => reject(new Cancelled())
      stops.add(stop)
      worker.onmessage = (e) => {
        if ('progress' in e.data) onProgress(e.data.progress)
        else if ('error' in e.data) reject(new Error(e.data.error))
        else resolve(e.data)
      }
      worker.onerror = (e) => reject(new Error(e.message))
      worker.postMessage({ left, right }, [left.buffer, right.buffer])
    })
    // Stored first (as the other stems are), then handed back at the stems' rate.
    await storePcm(id, out.wavs)
      .then(() => desktop?.voxSave?.(id))
      .catch((e) => console.warn('Vocals not stored', e))
    const buf = async (pair: [Float32Array, Float32Array]) => resample(await toBuffer(pair, KARAOKE_RATE), vocals.sampleRate)
    const [lead, backing] = await Promise.all([buf(out.lead), buf(out.backing)])
    return { lead, backing }
  } finally {
    stops.delete(stop)
    worker.terminate()
  }
}
