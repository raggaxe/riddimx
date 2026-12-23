/// <reference lib="webworker" />
/**
 * Runs the lead / backing split (karaoke.ts) off the page's thread: on the Mac's GPU (WebGPU) when it can,
 * else on the processor (WebAssembly). One job at a time; the worker closes when its job is done.
 * In:  { left, right }  (the VOCAL stem, float32 at 44.1 kHz)
 * Out: { progress } · { lead: [l, r], backing: [l, r], wavs: { lead, backing } (the files to store) } · { error }
 */
import * as ort from 'onnxruntime-web/webgpu'
import { splitVocals, KARAOKE_RATE, KARAOKE_URL } from './karaoke'
import { onGpu } from './gpu'
import { wav16 } from './wav'
import ortMjs from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'

ort.env.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm }
ort.env.wasm.numThreads = Math.max(1, Math.min(8, (self.navigator.hardwareConcurrency || 4) - 1))

async function open(): Promise<{ s: ort.InferenceSession; gpu: boolean }> {
  const errors: string[] = []
  for (const ep of ['webgpu', 'wasm']) {
    if (ep === 'webgpu' && !('gpu' in self.navigator)) continue
    try {
      const s = await ort.InferenceSession.create(KARAOKE_URL, { executionProviders: [ep], graphOptimizationLevel: 'all' })
      return { s, gpu: ep === 'webgpu' }
    } catch (e) {
      errors.push(ep + ': ' + String((e as Error)?.message ?? e))
    }
  }
  throw new Error(errors.join(' | ') || 'no engine')
}

const interleave = (l: Float32Array, r: Float32Array): Float32Array => {
  const out = new Float32Array(l.length * 2)
  for (let i = 0; i < l.length; i++) {
    out[2 * i] = l[i]
    out[2 * i + 1] = r[i]
  }
  return out
}

self.onmessage = async (e: MessageEvent<{ left: Float32Array; right: Float32Array }>) => {
  try {
    const { s, gpu } = await open()
    const run = async (input: Float32Array) => {
      const pass = () => s.run({ input: new ort.Tensor('float32', input, [1, 4, 2048, 256]) })
      return (await (gpu ? onGpu(pass) : pass())).output.data as Float32Array
    }
    const { lead, backing } = await splitVocals(e.data.left, e.data.right, run, (progress) => self.postMessage({ progress }))
    const wavs = { lead: wav16(interleave(...lead), KARAOKE_RATE), backing: wav16(interleave(...backing), KARAOKE_RATE) }
    self.postMessage({ lead, backing, wavs }, [wavs.lead, wavs.backing, lead[0].buffer, lead[1].buffer, backing[0].buffer, backing[1].buffer] as ArrayBuffer[])
  } catch (err) {
    self.postMessage({ error: String((err as Error)?.message ?? err) })
  }
}
