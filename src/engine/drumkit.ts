/**
 * Factory drum kits, made by synthesis when the app starts (no sample files): each voice is rendered
 * once into an AudioBuffer by an OfflineAudioContext, then played like a sample. Two kits share the
 * same recipes with different settings: ROOTS 808 (round and warm) and STEPPERS (deeper, tighter).
 */
export const VOICES = ['KICK', 'SNARE', 'RIM', 'CL HAT', 'OP HAT', 'CLAP', 'PERC', 'SHAKER'] as const
export const VOICE_COUNT = VOICES.length
/** Row of the open hat and of the closed hat: the closed one cuts the open one (choke). */
export const OPEN_HAT = 4
export const CLOSED_HAT = 3

export interface KitDef {
  id: string
  label: string
  kick: { from: number; to: number; decay: number; drive: number }
  snare: { tone: number; noise: number; decay: number }
  hat: number // decay of the closed hat (s)
  openHat: number
  perc: number // pitch of the perc (Hz)
}

export const KITS: KitDef[] = [
  { id: 'roots', label: 'ROOTS 808', kick: { from: 140, to: 46, decay: 0.55, drive: 0.15 }, snare: { tone: 185, noise: 0.7, decay: 0.2 }, hat: 0.045, openHat: 0.32, perc: 330 },
  { id: 'steppers', label: 'STEPPERS', kick: { from: 120, to: 40, decay: 0.75, drive: 0.35 }, snare: { tone: 210, noise: 0.85, decay: 0.15 }, hat: 0.035, openHat: 0.24, perc: 260 },
]

type Render = (ctx: OfflineAudioContext, kit: KitDef) => void

function noise(ctx: BaseAudioContext, seconds: number, seed = 7): AudioBufferSourceNode {
  const length = Math.ceil(seconds * ctx.sampleRate)
  const buf = ctx.createBuffer(1, length, ctx.sampleRate)
  const d = buf.getChannelData(0)
  let a = seed >>> 0
  for (let i = 0; i < length; i++) {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    d[i] = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1
  }
  const src = ctx.createBufferSource()
  src.buffer = buf
  return src
}

function env(ctx: BaseAudioContext, peak: number, attack: number, decay: number, at = 0): GainNode {
  const g = ctx.createGain()
  g.gain.setValueAtTime(0, at)
  g.gain.linearRampToValueAtTime(peak, at + attack)
  g.gain.setTargetAtTime(0, at + attack, decay / 4)
  return g
}

function filter(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  return f
}

/** The 808 metal: six square waves at odd ratios, the classic hat source. */
function metal(ctx: BaseAudioContext, seconds: number): GainNode {
  const sum = ctx.createGain()
  sum.gain.value = 0.18
  for (const f of [205.3, 304.4, 369.6, 522.7, 540, 800]) {
    const o = ctx.createOscillator()
    o.type = 'square'
    o.frequency.value = f * 1.7
    o.connect(sum)
    o.start(0)
    o.stop(seconds)
  }
  return sum
}

const RECIPES: Record<(typeof VOICES)[number], { seconds: number; render: Render }> = {
  KICK: {
    seconds: 1.2,
    render: (ctx, kit) => {
      const o = ctx.createOscillator()
      o.frequency.setValueAtTime(kit.kick.from, 0)
      o.frequency.exponentialRampToValueAtTime(kit.kick.to, 0.09)
      const shaper = ctx.createWaveShaper()
      const c = new Float32Array(1024)
      const k = 1 + kit.kick.drive * 8
      for (let i = 0; i < c.length; i++) c[i] = Math.tanh(k * ((i / 1023) * 2 - 1)) / Math.tanh(k)
      shaper.curve = c
      o.connect(env(ctx, 0.95, 0.002, kit.kick.decay)).connect(shaper).connect(ctx.destination)
      o.start(0)
      const click = noise(ctx, 0.01, 3)
      click.connect(filter(ctx, 'highpass', 2000)).connect(env(ctx, 0.25, 0.0005, 0.006)).connect(ctx.destination)
      click.start(0)
    },
  },
  SNARE: {
    seconds: 0.6,
    render: (ctx, kit) => {
      for (const [f, a] of [
        [kit.snare.tone, 0.5],
        [kit.snare.tone * 1.87, 0.25],
      ]) {
        const o = ctx.createOscillator()
        o.type = 'triangle'
        o.frequency.value = f
        o.connect(env(ctx, a, 0.001, 0.08)).connect(ctx.destination)
        o.start(0)
      }
      const n = noise(ctx, 0.6, 11)
      n.connect(filter(ctx, 'bandpass', 1900, 0.6)).connect(env(ctx, kit.snare.noise, 0.001, kit.snare.decay)).connect(ctx.destination)
      n.start(0)
    },
  },
  RIM: {
    seconds: 0.2,
    render: (ctx) => {
      const o = ctx.createOscillator()
      o.type = 'square'
      o.frequency.value = 1700
      o.connect(filter(ctx, 'bandpass', 1700, 4)).connect(env(ctx, 0.9, 0.0005, 0.03)).connect(ctx.destination)
      o.start(0)
      const b = ctx.createOscillator()
      b.frequency.value = 420
      b.connect(env(ctx, 0.5, 0.0005, 0.05)).connect(ctx.destination)
      b.start(0)
    },
  },
  'CL HAT': {
    seconds: 0.25,
    render: (ctx, kit) => {
      metal(ctx, 0.25).connect(filter(ctx, 'highpass', 7000)).connect(env(ctx, 1, 0.0005, kit.hat)).connect(ctx.destination)
    },
  },
  'OP HAT': {
    seconds: 0.9,
    render: (ctx, kit) => {
      metal(ctx, 0.9).connect(filter(ctx, 'highpass', 6500)).connect(env(ctx, 0.9, 0.001, kit.openHat)).connect(ctx.destination)
    },
  },
  CLAP: {
    seconds: 0.6,
    render: (ctx) => {
      const n = noise(ctx, 0.6, 23)
      const bp = filter(ctx, 'bandpass', 1150, 1.2)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0, 0)
      // Three quick slaps, then the room.
      for (const t of [0, 0.011, 0.023]) {
        g.gain.setValueAtTime(0.9, t)
        g.gain.setTargetAtTime(0.1, t + 0.001, 0.003)
      }
      g.gain.setValueAtTime(0.7, 0.034)
      g.gain.setTargetAtTime(0, 0.035, 0.06)
      n.connect(bp).connect(g).connect(ctx.destination)
      n.start(0)
    },
  },
  PERC: {
    seconds: 0.5,
    render: (ctx, kit) => {
      const o = ctx.createOscillator()
      o.frequency.setValueAtTime(kit.perc * 1.15, 0)
      o.frequency.exponentialRampToValueAtTime(kit.perc, 0.03)
      o.connect(env(ctx, 0.8, 0.001, 0.22)).connect(ctx.destination)
      o.start(0)
    },
  },
  SHAKER: {
    seconds: 0.2,
    render: (ctx) => {
      const n = noise(ctx, 0.2, 37)
      n.connect(filter(ctx, 'highpass', 5000)).connect(env(ctx, 0.5, 0.018, 0.07)).connect(ctx.destination)
      n.start(0)
    },
  },
}

/** Renders every voice of a kit (in parallel, off the audio thread). */
export async function renderKit(kit: KitDef, sampleRate: number): Promise<AudioBuffer[]> {
  return Promise.all(
    VOICES.map((v) => {
      const { seconds, render } = RECIPES[v]
      const ctx = new OfflineAudioContext(1, Math.ceil(seconds * sampleRate), sampleRate)
      render(ctx, kit)
      return ctx.startRendering()
    }),
  )
}
