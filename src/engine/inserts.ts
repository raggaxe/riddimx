/**
 * Insert effects for AUDIO IN's pedalboard, built from native Web Audio nodes. Each one is an
 * `input ─► … ─► output` box with a few named settings; the slot around it does the bypass. A WASM
 * processor (phase 8) will be one more kind here, with the same shape.
 */
export type InsertKind = 'eq' | 'comp' | 'drive' | 'chorus' | 'delay' | 'spring'

export interface ParamDef {
  id: string
  label: string
  /** The label under a small knob, when the whole one does not fit. */
  short?: string
  min: number
  max: number
  step: number
  unit: string
  value: number // default
  /** Turned by ratio, as frequencies are heard. */
  log?: boolean
}

/** `main`: the two settings with a knob on the page; the panel has them all. */
export const INSERTS: { kind: InsertKind; label: string; hint: string; main: [string, string]; params: ParamDef[] }[] = [
  {
    kind: 'eq',
    label: 'EQ',
    hint: 'Filters: takes out rumble (HPF) and hiss (LPF), and a band in the middle',
    main: ['hpf', 'lpf'],
    params: [
      { id: 'hpf', label: 'HPF', min: 20, max: 1000, step: 1, unit: 'Hz', value: 20, log: true },
      { id: 'lpf', label: 'LPF', min: 500, max: 20000, step: 10, unit: 'Hz', value: 20000, log: true },
      { id: 'mid', label: 'MID', min: -12, max: 12, step: 0.5, unit: 'dB', value: 0 },
    ],
  },
  {
    kind: 'comp',
    label: 'COMP',
    hint: 'Compressor: evens out the level',
    main: ['thresh', 'ratio'],
    params: [
      { id: 'thresh', label: 'THRESH', short: 'THR', min: -50, max: 0, step: 1, unit: 'dB', value: -24 },
      { id: 'ratio', label: 'RATIO', min: 1, max: 20, step: 0.5, unit: ':1', value: 4 },
      { id: 'makeup', label: 'GAIN', min: 0, max: 18, step: 0.5, unit: 'dB', value: 6 },
    ],
  },
  {
    kind: 'drive',
    label: 'DRIVE',
    hint: 'Overdrive: warm to dirty',
    main: ['drive', 'tone'],
    params: [
      { id: 'drive', label: 'DRIVE', min: 0, max: 100, step: 1, unit: '%', value: 35 },
      { id: 'tone', label: 'TONE', min: 800, max: 8000, step: 50, unit: 'Hz', value: 3200 },
      { id: 'level', label: 'LEVEL', min: -24, max: 6, step: 0.5, unit: 'dB', value: -6 },
    ],
  },
  {
    kind: 'chorus',
    label: 'CHORUS',
    hint: 'Chorus: a second voice gently out of tune',
    main: ['mix', 'rate'],
    params: [
      { id: 'rate', label: 'RATE', min: 0.1, max: 6, step: 0.1, unit: 'Hz', value: 0.8 },
      { id: 'depth', label: 'DEPTH', min: 0, max: 100, step: 1, unit: '%', value: 50 },
      { id: 'mix', label: 'MIX', min: 0, max: 100, step: 1, unit: '%', value: 50 },
    ],
  },
  {
    kind: 'delay',
    label: 'DELAY',
    hint: 'Echo: time, repeats and how much of it',
    main: ['mix', 'time'],
    params: [
      { id: 'time', label: 'TIME', min: 20, max: 1500, step: 5, unit: 'ms', value: 375 },
      { id: 'feedback', label: 'REPEAT', min: 0, max: 90, step: 1, unit: '%', value: 40 },
      { id: 'mix', label: 'MIX', min: 0, max: 100, step: 1, unit: '%', value: 30 },
    ],
  },
  {
    kind: 'spring',
    label: 'SPACE',
    hint: 'Spring reverb, the dub kind',
    main: ['mix', 'decay'],
    params: [
      { id: 'decay', label: 'DECAY', min: 0.5, max: 5, step: 0.1, unit: 's', value: 2 },
      { id: 'tone', label: 'TONE', min: 1000, max: 9000, step: 100, unit: 'Hz', value: 4000 },
      { id: 'mix', label: 'MIX', min: 0, max: 100, step: 1, unit: '%', value: 30 },
    ],
  },
]

export const defaults = (kind: InsertKind): Record<string, number> => Object.fromEntries(INSERTS.find((i) => i.kind === kind)!.params.map((p) => [p.id, p.value]))

export interface Insert {
  readonly input: AudioNode
  readonly output: AudioNode
  set(params: Record<string, number>): void
  dispose(): void
}

const db = (v: number) => Math.pow(10, v / 20)

function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = 1 + (amount / 100) * 60
  const c = new Float32Array(2048)
  for (let i = 0; i < c.length; i++) {
    const x = (i / (c.length - 1)) * 2 - 1
    c[i] = Math.tanh(k * x) / Math.tanh(k)
  }
  return c
}

/** A spring-ish impulse: noise decaying, with a little metallic ripple in it. */
function springIR(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.ceil(seconds * ctx.sampleRate)
  const buf = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch)
    let seed = 1234 + ch * 77
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const t = i / ctx.sampleRate
      const ripple = 1 + 0.35 * Math.sin(2 * Math.PI * 7.5 * t)
      d[i] = ((seed / 4294967296) * 2 - 1) * Math.exp((-6.9 * t) / seconds) * ripple
    }
  }
  return buf
}

export function makeInsert(ctx: BaseAudioContext, kind: InsertKind, params: Record<string, number>): Insert {
  const gain = (v = 1) => {
    const g = ctx.createGain()
    g.gain.value = v
    return g
  }
  const input = gain()
  const output = gain()
  const nodes: AudioNode[] = [input, output]
  const sources: AudioScheduledSourceNode[] = []
  const t = () => ctx.currentTime
  let set: (p: Record<string, number>) => void

  if (kind === 'eq') {
    const filter = (type: BiquadFilterType, q: number) => {
      const f = ctx.createBiquadFilter()
      f.type = type
      f.Q.value = q
      return f
    }
    const hp = filter('highpass', 0.7)
    const mid = filter('peaking', 0.8)
    mid.frequency.value = 800
    const lp = filter('lowpass', 0.7)
    input.connect(hp).connect(mid).connect(lp).connect(output)
    nodes.push(hp, mid, lp)
    set = (p) => {
      hp.frequency.setTargetAtTime(p.hpf <= 20 ? 5 : p.hpf, t(), 0.01)
      lp.frequency.setTargetAtTime(p.lpf >= 20000 ? ctx.sampleRate / 2 - 100 : p.lpf, t(), 0.01)
      mid.gain.setTargetAtTime(p.mid, t(), 0.01)
    }
  } else if (kind === 'comp') {
    const comp = ctx.createDynamicsCompressor()
    comp.attack.value = 0.005
    comp.release.value = 0.12
    comp.knee.value = 6
    const makeup = gain()
    input.connect(comp).connect(makeup).connect(output)
    nodes.push(comp, makeup)
    set = (p) => {
      comp.threshold.setTargetAtTime(p.thresh, t(), 0.01)
      comp.ratio.setTargetAtTime(p.ratio, t(), 0.01)
      makeup.gain.setTargetAtTime(db(p.makeup), t(), 0.01)
    }
  } else if (kind === 'drive') {
    const pre = ctx.createBiquadFilter()
    pre.type = 'highpass'
    pre.frequency.value = 60
    const shaper = ctx.createWaveShaper()
    shaper.oversample = '4x'
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'
    const level = gain()
    input.connect(pre).connect(shaper).connect(tone).connect(level).connect(output)
    nodes.push(pre, shaper, tone, level)
    let last = -1
    set = (p) => {
      if (p.drive !== last) shaper.curve = driveCurve((last = p.drive))
      tone.frequency.setTargetAtTime(p.tone, t(), 0.01)
      level.gain.setTargetAtTime(db(p.level), t(), 0.01)
    }
  } else if (kind === 'chorus' || kind === 'delay') {
    const dry = gain()
    const wet = gain()
    const delay = ctx.createDelay(2)
    input.connect(dry).connect(output)
    input.connect(delay)
    delay.connect(wet).connect(output)
    nodes.push(dry, wet, delay)
    if (kind === 'chorus') {
      const lfo = ctx.createOscillator()
      const depth = gain(0)
      delay.delayTime.value = 0.012
      lfo.connect(depth).connect(delay.delayTime)
      lfo.start()
      sources.push(lfo)
      nodes.push(lfo, depth)
      set = (p) => {
        lfo.frequency.setTargetAtTime(p.rate, t(), 0.02)
        depth.gain.setTargetAtTime((p.depth / 100) * 0.006, t(), 0.02)
        wet.gain.setTargetAtTime(p.mix / 100, t(), 0.01)
        dry.gain.setTargetAtTime(1 - (p.mix / 100) * 0.5, t(), 0.01)
      }
    } else {
      const fb = gain(0)
      const damp = ctx.createBiquadFilter()
      damp.type = 'lowpass'
      damp.frequency.value = 3500
      delay.connect(damp).connect(fb).connect(delay)
      nodes.push(fb, damp)
      set = (p) => {
        delay.delayTime.setTargetAtTime(p.time / 1000, t(), 0.03)
        fb.gain.setTargetAtTime(Math.min(0.9, p.feedback / 100), t(), 0.01)
        wet.gain.setTargetAtTime(p.mix / 100, t(), 0.01)
      }
    }
  } else {
    const dry = gain()
    const wet = gain()
    const conv = ctx.createConvolver()
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'
    input.connect(dry).connect(output)
    input.connect(conv).connect(tone).connect(wet).connect(output)
    nodes.push(dry, wet, conv, tone)
    let last = -1
    set = (p) => {
      if (p.decay !== last) conv.buffer = springIR(ctx, (last = p.decay))
      tone.frequency.setTargetAtTime(p.tone, t(), 0.01)
      wet.gain.setTargetAtTime((p.mix / 100) * 0.8, t(), 0.01)
    }
  }
  set(params)
  return {
    input,
    output,
    set,
    dispose() {
      for (const s of sources) s.stop()
      for (const n of nodes) n.disconnect()
    },
  }
}
