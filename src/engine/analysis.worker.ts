/// <reference lib="webworker" />
/**
 * Everything that is measured on a decoded track, off the page's thread: loading a deck or importing a
 * library never stalls the interface. One job after another.
 * In:  { id, kind: 'bpm' | 'grid' | 'track', channels, sampleRate }
 * Out: { id, part: 'done', … } and, for 'track', a second { id, part: 'rest', lufs, reversed } once the
 *      deck already has what it needs to play.
 */
import { computeDetail, computePeaks, detectBeatAnchor, detectBpm, detectDownbeat } from './analyze'
import { integratedLufs } from './loudness'

export type Job = { id: number; kind: 'bpm' | 'grid' | 'track'; channels: Float32Array<ArrayBuffer>[]; sampleRate: number }

self.onmessage = (e: MessageEvent<Job>) => {
  const { id, kind, channels, sampleRate } = e.data
  // What the measuring functions read of an AudioBuffer (which does not exist in a worker).
  const buffer = {
    sampleRate,
    length: channels[0].length,
    duration: channels[0].length / sampleRate,
    numberOfChannels: channels.length,
    getChannelData: (c: number) => channels[c],
  } as unknown as AudioBuffer
  const quietly = <T>(f: () => T): T | null => {
    try {
      return f()
    } catch {
      return null
    }
  }
  const bpm = quietly(() => detectBpm(buffer))
  if (kind === 'bpm') return self.postMessage({ id, part: 'done', bpm })
  const anchor = bpm ? quietly(() => detectBeatAnchor(buffer, bpm)) : null
  const barAt = bpm && anchor !== null ? quietly(() => detectDownbeat(buffer, bpm, anchor)) : null
  if (kind === 'grid') return self.postMessage({ id, part: 'done', bpm, anchor, barAt })
  const detail = computeDetail(buffer)
  const peaks = computePeaks(buffer)
  self.postMessage({ id, part: 'done', bpm, anchor, barAt, detail, peaks }, [detail.buffer, peaks.buffer] as ArrayBuffer[])
  const lufs = quietly(() => integratedLufs(buffer))
  for (const c of channels) c.reverse()
  self.postMessage(
    { id, part: 'rest', lufs, reversed: channels },
    channels.map((c) => c.buffer),
  )
}
