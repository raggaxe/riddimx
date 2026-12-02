/// <reference lib="webworker" />
/**
 * Tempo of a library file, found off the page's thread so that measuring a whole import never
 * stalls the interface. In: { id, samples, sampleRate } (first channel) · Out: { id, bpm }
 */
import { detectBpm } from './analyze'

self.onmessage = (e: MessageEvent<{ id: number; samples: Float32Array; sampleRate: number }>) => {
  const { id, samples, sampleRate } = e.data
  let bpm: number | null = null
  try {
    // detectBpm reads the first channel only.
    bpm = detectBpm({ sampleRate, getChannelData: () => samples } as unknown as AudioBuffer)
  } catch {
    /* no tempo for this one */
  }
  self.postMessage({ id, bpm })
}
