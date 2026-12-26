/**
 * The acoustic JAM sounds, worked out once per note and kept: a plucked string (a burst of noise going round
 * a delay one period long, losing a little each time) and a piano (two strings of partials, each dying at its
 * own pace, with the knock of the hammer). Nothing is sampled, so there is nothing to download.
 */
export type StringKind = 'finger' | 'upright' | 'pick' | 'slap' | 'guitar' | 'nylon' | 'cavaco' | 'piano'

interface Pluck {
  /** How bright the pluck is (Hz), where along the string it lands, how long it rings (s). */
  bright: number
  at: number
  ring: number
  /** 0…1: how fast the highs die. */
  damp: number
  /** The wooden thump of the body: level and pitch (Hz). */
  body?: [number, number]
}
const PLUCKS: Record<Exclude<StringKind, 'piano'>, Pluck> = {
  finger: { bright: 1500, at: 0.24, ring: 4, damp: 0.55 },
  upright: { bright: 800, at: 0.36, ring: 1.6, damp: 0.72, body: [0.35, 95] },
  pick: { bright: 5200, at: 0.12, ring: 4.5, damp: 0.35 },
  slap: { bright: 9000, at: 0.07, ring: 3, damp: 0.3, body: [0.3, 110] },
  nylon: { bright: 2600, at: 0.28, ring: 2.2, damp: 0.45, body: [0.22, 130] },
  cavaco: { bright: 8000, at: 0.14, ring: 1.1, damp: 0.24, body: [0.18, 320] },
  guitar: { bright: 6000, at: 0.18, ring: 2.6, damp: 0.3, body: [0.12, 190] },
}

/** The same noise every time, so a note always sounds the same. */
function noiseFrom(seed: number) {
  let s = seed | 0
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff
    return s / 0x3fffffff - 1
  }
}

function pluck(p: Pluck, f: number, rate: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.ceil(rate * Math.min(3.5, p.ring)))
  const period = rate / f
  const noise = noiseFrom(Math.round(f * 100))
  // The pluck: a period of noise, darkened, with the gap its place on the string leaves.
  const n = Math.ceil(period)
  const burst = new Float32Array(n)
  const k = 1 - Math.exp((-2 * Math.PI * p.bright) / rate)
  let a = 0
  let b = 0
  for (let i = -n; i < n; i++) {
    a += k * (noise() - a)
    b += k * (a - b)
    if (i >= 0) burst[i] = b
  }
  const comb = Math.max(1, Math.round(period * p.at))
  const mean = burst.reduce((x, y) => x + y, 0) / n
  // The damping filter delays too: the line is that much shorter, or the note would be flat.
  const delay = period - p.damp / (1 - p.damp)
  const whole = Math.floor(delay)
  const part = delay - whole
  const loss = Math.pow(10, -3 / (f * p.ring))
  let lp = 0
  for (let i = 0; i < out.length; i++) {
    const x = (i < n ? burst[i] - mean : 0) - (i >= comb && i - comb < n ? burst[i - comb] - mean : 0)
    const d = i > whole ? out[i - whole] * (1 - part) + out[i - whole - 1] * part : 0
    lp = d * (1 - p.damp) + lp * p.damp
    out[i] = x + lp * loss
  }
  return out
}

function piano(f: number, rate: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.ceil(rate * 3.5))
  const note = 69 + 12 * Math.log2(f / 440)
  const stiff = 0.00035 * Math.pow(2, (note - 48) / 12)
  const ring = 5 * Math.pow(2, -(note - 48) / 22)
  for (let h = 1; h <= 18; h++) {
    const fh = h * f * Math.sqrt(1 + stiff * h * h)
    if (fh > Math.min(9000, rate * 0.45)) break
    // The hammer lands an eighth along the string; the higher partials are weaker and shorter.
    const amp = (Math.abs(Math.sin((h * Math.PI) / 8)) + 0.08) / Math.pow(h, 1.15 + (note - 48) / 60)
    const tau = ring / (1 + 0.28 * (h - 1)) / 3
    for (const [cents, level, slow] of [
      [-0.7, 0.62, 1],
      [0.8, 0.38, 2.2],
    ]) {
      const w = (2 * Math.PI * fh * Math.pow(2, cents / 1200)) / rate
      const r = Math.exp(-1 / (tau * slow * rate))
      // a decaying sine, two multiplies a sample
      const c1 = 2 * r * Math.cos(w)
      const c2 = -r * r
      let y1 = 0
      let y2 = -Math.sin(w) / r
      const end = Math.min(out.length, Math.ceil(tau * slow * 7 * rate))
      for (let i = 0; i < end; i++) {
        out[i] += amp * level * y1
        const y = c1 * y1 + c2 * y2
        y2 = y1
        y1 = y
      }
    }
  }
  const noise = noiseFrom(7)
  let knock = 0
  for (let i = 0; i < rate * 0.05; i++) {
    knock += 0.12 * (noise() - knock)
    out[i] += knock * 0.5 * Math.exp(-i / (rate * 0.008))
  }
  return out
}

/** One string sound at a pitch: peak at 0.9, no click at either end. */
export function renderString(kind: StringKind, f: number, rate: number): Float32Array<ArrayBuffer> {
  const out = kind === 'piano' ? piano(f, rate) : pluck(PLUCKS[kind], f, rate)
  let peak = 0
  for (const x of out) peak = Math.max(peak, Math.abs(x))
  const g = 0.9 / (peak || 1)
  for (let i = 0; i < out.length; i++) out[i] *= g
  if (kind !== 'piano') {
    const body = PLUCKS[kind].body
    if (body) for (let i = 0; i < rate * 0.12; i++) out[i] += body[0] * Math.sin((2 * Math.PI * body[1] * i) / rate) * Math.exp(-i / (rate * 0.025))
  }
  const up = Math.round(rate * 0.001)
  for (let i = 0; i < up; i++) out[i] *= i / up
  const down = Math.round(rate * 0.2)
  for (let i = 0; i < down; i++) out[out.length - 1 - i] *= i / down
  return out
}
