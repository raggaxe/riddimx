import { detectBpm } from './analyze'

let worker: Worker | null = null
let jobs = 0

/** detectBpm in a worker of its own; on the page's thread only if the worker cannot run. */
export function measureBpm(buffer: AudioBuffer): Promise<number | null> {
  const id = ++jobs
  try {
    worker ??= new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return Promise.resolve(detectBpm(buffer))
  }
  const w = worker
  const samples = buffer.getChannelData(0).slice()
  return new Promise((resolve) => {
    const listen = (e: MessageEvent<{ id: number; bpm: number | null }>) => {
      if (e.data.id !== id) return
      done()
      resolve(e.data.bpm)
    }
    const crashed = () => {
      done()
      w.terminate()
      if (worker === w) worker = null
      resolve(detectBpm(buffer))
    }
    const done = () => {
      w.removeEventListener('message', listen)
      w.removeEventListener('error', crashed)
    }
    w.addEventListener('message', listen)
    w.addEventListener('error', crashed)
    w.postMessage({ id, samples, sampleRate: buffer.sampleRate }, [samples.buffer])
  })
}
