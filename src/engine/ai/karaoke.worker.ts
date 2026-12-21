/// <reference lib="webworker" />
/**
 * Runs the lead / backing split (karaoke.ts) off the page's thread: on the Mac's GPU (WebGPU) when it can,
 * else on the processor (WebAssembly). One job at a time; the worker closes when its job is done.
 * In:  { left, right }  (the VOCAL stem, float32 at 44.1 kHz)
 * Out: { progress } · { lead: [l, r], backing: [l, r] } · { error }
 */
import * as ort from 'onnxruntime-web/webgpu'
import { splitVocals, KARAOKE_URL } from './karaoke'
import ortMjs from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'

ort.env.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm }
ort.env.wasm.numThreads = Math.max(1, Math.min(8, (self.navigator.hardwareConcurrency || 4) - 1))

async function open(): Promise<ort.InferenceSession> {
  const errors: string[] = []
  for (const ep of ['webgpu', 'wasm']) {
    if (ep === 'webgpu' && !('gpu' in self.navigator)) continue
    try {
      return await ort.InferenceSession.create(KARAOKE_URL, { executionProviders: [ep], graphOptimizationLevel: 'all' })
    } catch (e) {
      errors.push(ep + ': ' + String((e as Error)?.message ?? e))
    }
  }
  throw new Error(errors.join(' | ') || 'no engine')
}

self.onmessage = async (e: MessageEvent<{ left: Float32Array; right: Float32Array }>) => {
  try {
    const s = await open()
    const run = async (input: Float32Array) => (await s.run({ input: new ort.Tensor('float32', input, [1, 4, 2048, 256]) })).output.data as Float32Array
    const { lead, backing } = await splitVocals(e.data.left, e.data.right, run, (progress) => self.postMessage({ progress }))
    self.postMessage({ lead, backing }, [lead[0].buffer, lead[1].buffer, backing[0].buffer, backing[1].buffer] as ArrayBuffer[])
  } catch (err) {
    self.postMessage({ error: String((err as Error)?.message ?? err) })
  }
}
