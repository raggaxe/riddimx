/**
 * Lead and backing vocals: the AI VOCAL stem split again by UVR's MDX-Net karaoke model (UVR_MDXNET_KARA_2),
 * run as ONNX, with everything around the model done here the way UVR does it (lib_v5 MDX, no overlap):
 *  · 44.1 kHz stereo, cut into chunks of 261120 samples that keep 2560 at each end as context;
 *  · each chunk's spectrogram (STFT 5120 / hop 1024, periodic Hann, centred with reflection) is fed to the
 *    model as [1, 4, 2048, 256] (left re, left im, right re, right im, the first 2048 bins);
 *  · the three lowest bins are cleared, as UVR does;
 *  · the model gives the part that is not the lead singer ("Instrumental" in UVR's terms: on a VOCAL stem,
 *    the backing vocals), which is turned back to sound and scaled by 1.065; the lead is what is left.
 * No DOM and no ONNX import: the caller passes `run`, so this works in a Web Worker and in Node tests.
 */

export const KARAOKE_RATE = 44100
export const KARAOKE_MODEL = 'UVR_MDXNET_KARA_2'
export const KARAOKE_URL = '/models/' + KARAOKE_MODEL + '.onnx'
/** What a stored LEAD and BACKING was made by: the model and the way round it (2: resampled with a filter, low bins cleared). Must match VOX_MODEL in electron/main.cjs. */
export const KARAOKE_TAG = KARAOKE_MODEL + '/2'

const NFFT = 5120
const HOP = 1024
const DIM_F = 2048
const DIM_T = 256
const BINS = NFFT / 2 + 1 // 2561
const CHUNK = HOP * (DIM_T - 1) // 261120
const TRIM = NFFT / 2 // 2560
const GEN = CHUNK - 2 * TRIM // 256000
const COMPENSATE = 1.065

/** The ONNX model: [1, 4, 2048, 256] in, the same out. */
export type RunKaraoke = (input: Float32Array) => Promise<Float32Array>

// ───────────── FFT of 5120 = 5 × 1024 (radix 2 inside, one radix-5 step outside) ─────────────

const N2 = 1024
const rev = (() => {
  const r = new Uint16Array(N2)
  for (let i = 0; i < N2; i++) {
    let x = 0
    for (let b = 0; b < 10; b++) x |= ((i >> b) & 1) << (9 - b)
    r[i] = x
  }
  return r
})()
const cos2 = Float64Array.from({ length: N2 / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / N2))
const sin2 = Float64Array.from({ length: N2 / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / N2))
const cosN = Float64Array.from({ length: NFFT }, (_, i) => Math.cos((-2 * Math.PI * i) / NFFT))
const sinN = Float64Array.from({ length: NFFT }, (_, i) => Math.sin((-2 * Math.PI * i) / NFFT))

/** Forward FFT of 1024 points, in place. */
function fft1024(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < N2; i++) {
    const j = rev[i]
    if (j > i) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  for (let size = 2; size <= N2; size <<= 1) {
    const half = size >> 1
    const step = N2 / size
    for (let start = 0; start < N2; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos2[k * step]
        const wi = sin2[k * step]
        const a = start + k
        const b = a + half
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
}

const subRe = Array.from({ length: 5 }, () => new Float64Array(N2))
const subIm = Array.from({ length: 5 }, () => new Float64Array(N2))

/** Forward FFT of 5120 points (in → out, out may not be in). `inverse`: the inverse, unscaled. */
function fft(inRe: Float64Array, inIm: Float64Array, outRe: Float64Array, outIm: Float64Array, inverse: boolean): void {
  const s = inverse ? -1 : 1
  for (let r = 0; r < 5; r++) {
    const a = subRe[r]
    const b = subIm[r]
    for (let k = 0; k < N2; k++) {
      a[k] = inRe[5 * k + r]
      b[k] = s * inIm[5 * k + r]
    }
    fft1024(a, b)
  }
  for (let k = 0; k < N2; k++) {
    for (let q = 0; q < 5; q++) {
      const n = k + N2 * q
      let xr = 0
      let xi = 0
      for (let r = 0; r < 5; r++) {
        const t = (r * n) % NFFT
        const wr = cosN[t]
        const wi = sinN[t]
        const ar = subRe[r][k]
        const ai = subIm[r][k]
        xr += ar * wr - ai * wi
        xi += ar * wi + ai * wr
      }
      outRe[n] = xr
      outIm[n] = s * xi
    }
  }
}

const WINDOW = Float64Array.from({ length: NFFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT)) // periodic Hann

// ───────────── one chunk through the model ─────────────

const fr = new Float64Array(NFFT)
const fi = new Float64Array(NFFT)
const gr = new Float64Array(NFFT)
const gi = new Float64Array(NFFT)

/** Reflect-pads like torch.stft(center=True). */
function centred(x: Float32Array): Float64Array {
  const out = new Float64Array(x.length + NFFT)
  for (let i = 0; i < out.length; i++) {
    let j = i - TRIM
    if (j < 0) j = -j
    if (j >= x.length) j = 2 * (x.length - 1) - j
    out[i] = x[j]
  }
  return out
}

/** The model's input for one chunk of two channels (each CHUNK long). */
function stft(left: Float32Array, right: Float32Array): Float32Array {
  const input = new Float32Array(4 * DIM_F * DIM_T)
  ;[left, right].forEach((x, ch) => {
    const p = centred(x)
    for (let t = 0; t < DIM_T; t++) {
      const o = t * HOP
      for (let i = 0; i < NFFT; i++) {
        fr[i] = p[o + i] * WINDOW[i]
        fi[i] = 0
      }
      fft(fr, fi, gr, gi, false)
      // UVR clears the three lowest bins before the model (spek[:, :, :3, :] *= 0).
      for (let f = 3; f < DIM_F; f++) {
        input[((ch * 2) * DIM_F + f) * DIM_T + t] = gr[f]
        input[((ch * 2 + 1) * DIM_F + f) * DIM_T + t] = gi[f]
      }
    }
  })
  return input
}

/** The model's output back to sound (torch.istft, center=True), two channels of CHUNK samples. */
function istft(spec: Float32Array): [Float32Array, Float32Array] {
  return [0, 1].map((ch) => {
    const acc = new Float64Array(CHUNK + NFFT)
    const norm = new Float64Array(CHUNK + NFFT)
    for (let t = 0; t < DIM_T; t++) {
      fr.fill(0)
      fi.fill(0)
      for (let f = 0; f < DIM_F; f++) {
        fr[f] = spec[((ch * 2) * DIM_F + f) * DIM_T + t]
        fi[f] = spec[((ch * 2 + 1) * DIM_F + f) * DIM_T + t]
      }
      // Bins 2048…2560 are silent; the upper half mirrors the lower one.
      for (let f = 1; f < BINS - 1; f++) {
        fr[NFFT - f] = fr[f]
        fi[NFFT - f] = -fi[f]
      }
      fi[0] = 0
      fft(fr, fi, gr, gi, true)
      const o = t * HOP
      for (let i = 0; i < NFFT; i++) {
        acc[o + i] += (gr[i] / NFFT) * WINDOW[i]
        norm[o + i] += WINDOW[i] * WINDOW[i]
      }
    }
    const out = new Float32Array(CHUNK)
    for (let i = 0; i < CHUNK; i++) {
      const n = norm[i + TRIM]
      out[i] = n > 1e-11 ? acc[i + TRIM] / n : 0
    }
    return out
  }) as [Float32Array, Float32Array]
}

/**
 * Splits a VOCAL stem (44.1 kHz stereo) into the lead singer and the backing vocals.
 * `onProgress` gets 0…1 as the chunks go through.
 */
export async function splitVocals(
  left: Float32Array,
  right: Float32Array,
  run: RunKaraoke,
  onProgress: (p: number) => void = () => {},
): Promise<{ lead: [Float32Array, Float32Array]; backing: [Float32Array, Float32Array] }> {
  const n = left.length
  const pad = GEN + TRIM - (n % GEN)
  const total = TRIM + n + pad
  const mix = [left, right].map((x) => {
    const m = new Float32Array(total)
    m.set(x, TRIM)
    return m
  })
  const backing: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)]
  const steps = Math.ceil((n + pad) / GEN)
  for (let s = 0, i = 0; i < n + pad; i += GEN, s++) {
    const out = istft(await run(stft(mix[0].subarray(i, i + CHUNK), mix[1].subarray(i, i + CHUNK))))
    for (let ch = 0; ch < 2; ch++) {
      for (let k = 0; k < GEN && i + k < n; k++) backing[ch][i + k] = out[ch][TRIM + k] * COMPENSATE
    }
    onProgress((s + 1) / steps)
  }
  const lead: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)]
  for (let ch = 0; ch < 2; ch++) {
    const src = ch ? right : left
    for (let k = 0; k < n; k++) lead[ch][k] = src[k] - backing[ch][k]
  }
  return { lead, backing }
}
