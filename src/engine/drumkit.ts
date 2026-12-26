import { GENRE_KITS, type Layer, type LayerKit, type VoiceDef } from './kits'

/**
 * Factory drum kits, made by synthesis when the app starts (no sample files): each voice is rendered
 * once into an AudioBuffer by an OfflineAudioContext, then played like a sample. The kits share the
 * same recipes with different settings: ROOTS 808 (round and warm), STEPPERS (deeper, tight and dry),
 * DIGITAL (the hard, bright 80s dancehall machine) and ROCKERS (rootsy, closer to a played kit).
 * Every setting past the first five of a kit is optional and falls back to the ROOTS value.
 * The kits of the other genres (kits.ts) are written voice by voice, in layers.
 */
export const VOICES = ['KICK', 'SNARE', 'RIM', 'CL HAT', 'OP HAT', 'CLAP', 'PERC', 'SHAKER'] as const
export const VOICE_COUNT = VOICES.length
/** Row of the open hat and of the closed hat: the closed one cuts the open one (choke). */
export const OPEN_HAT = 4
export const CLOSED_HAT = 3

export interface KitDef {
  id: string
  label: string
  /** from/to: the pitch sweep (Hz) · decay (s) · drive: how hard it is clipped · wave, sweep time and click are optional. */
  kick: { from: number; to: number; decay: number; drive: number; wave?: OscillatorType; sweep?: number; click?: number }
  /** tone: pitch of the body (Hz) · noise: level of the rattle · decay: of the rattle (s) · bp: its colour (Hz) · body: level of the tone. */
  snare: { tone: number; noise: number; decay: number; bp?: number; body?: number; bodyDecay?: number }
  hat: number // decay of the closed hat (s)
  openHat: number
  perc: number // pitch of the perc (Hz)
  hats?: { hp?: number; metal?: number; noise?: number } // high-pass (Hz), pitch of the metal (× the 808 one), how much of it is plain noise
  rim?: { freq: number; body: number }
  clap?: { bp: number; gap: number; room: number } // colour (Hz), time between the slaps (s), decay of the room (s)
  percKind?: 'tone' | 'conga' | 'tom'
  shaker?: { hp: number; attack: number; decay: number }
}

/** The four sound system kits, on the shared recipes. */
const ROOTS_KITS: KitDef[] = [
  { id: 'roots', label: 'ROOTS 808', kick: { from: 140, to: 46, decay: 0.55, drive: 0.15 }, snare: { tone: 185, noise: 0.7, decay: 0.2 }, hat: 0.045, openHat: 0.32, perc: 330 },
  // Deeper and drier: a long sub, a tight high snare, small bright hats, a short clap.
  {
    id: 'steppers',
    label: 'STEPPERS',
    kick: { from: 120, to: 38, decay: 0.85, drive: 0.35, sweep: 0.07, click: 0.12 },
    snare: { tone: 215, noise: 0.85, decay: 0.13, bp: 2300, body: 0.7, bodyDecay: 0.06 },
    hat: 0.03,
    openHat: 0.2,
    perc: 260,
    hats: { hp: 8000 },
    rim: { freq: 1900, body: 380 },
    clap: { bp: 1400, gap: 0.008, room: 0.035 },
    percKind: 'tom',
    shaker: { hp: 6000, attack: 0.012, decay: 0.05 },
  },
  // The 80s digital riddim machine: a punchy short kick with a hard click, a cracking snare, tiny bright hats.
  {
    id: 'digital',
    label: 'DIGITAL',
    kick: { from: 220, to: 58, decay: 0.3, drive: 0.4, sweep: 0.035, click: 0.35, wave: 'triangle' },
    snare: { tone: 250, noise: 1, decay: 0.11, bp: 2800, body: 0.4, bodyDecay: 0.04 },
    hat: 0.022,
    openHat: 0.16,
    perc: 190,
    hats: { hp: 9500, metal: 2.2 },
    rim: { freq: 2300, body: 520 },
    clap: { bp: 1700, gap: 0.014, room: 0.05 },
    percKind: 'tom',
    shaker: { hp: 7000, attack: 0.006, decay: 0.045 },
  },
  // Rootsy and played: a round woody kick, a fat snare with a long rattle, soft hats made of noise, conga-like perc.
  {
    id: 'rockers',
    label: 'ROCKERS',
    kick: { from: 105, to: 62, decay: 0.4, drive: 0.05, sweep: 0.12, click: 0.08, wave: 'triangle' },
    snare: { tone: 165, noise: 0.55, decay: 0.3, bp: 1500, body: 1.2, bodyDecay: 0.12 },
    hat: 0.06,
    openHat: 0.42,
    perc: 300,
    hats: { hp: 5500, noise: 0.85 },
    rim: { freq: 1150, body: 300 },
    clap: { bp: 950, gap: 0.018, room: 0.09 },
    percKind: 'conga',
    shaker: { hp: 4200, attack: 0.03, decay: 0.1 },
  },
]

export type Kit = KitDef | LayerKit
export const KITS: Kit[] = [...ROOTS_KITS, ...GENRE_KITS]
export const findKit = (id: string): Kit => KITS.find((k) => k.id === id) ?? KITS[0]
/** The drum a row plays in a kit ("ZABUMBA" on KICK), or null when it is what the row says. */
export function rowDrum(id: string, voice: number): string | null {
  const kit = findKit(id)
  return ('rows' in kit && kit.rows?.[VOICES[voice]]) || null
}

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
function metal(ctx: BaseAudioContext, seconds: number, mult = 1.7, plain = 0): GainNode {
  const sum = ctx.createGain()
  sum.gain.value = 0.18
  const metalMix = ctx.createGain()
  metalMix.gain.value = 1 - plain * 0.7
  metalMix.connect(sum)
  if (plain > 0) {
    // Part of the hat is plain noise: less metal, more like a played hat.
    const n = noise(ctx, seconds, 53)
    const g = ctx.createGain()
    g.gain.value = 0.9 * plain
    n.connect(g).connect(sum)
    n.start(0)
  }
  for (const f of [205.3, 304.4, 369.6, 522.7, 540, 800]) {
    const o = ctx.createOscillator()
    o.type = 'square'
    o.frequency.value = f * mult
    o.connect(metalMix)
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
      o.type = kit.kick.wave ?? 'sine'
      o.frequency.setValueAtTime(kit.kick.from, 0)
      o.frequency.exponentialRampToValueAtTime(kit.kick.to, kit.kick.sweep ?? 0.09)
      const shaper = ctx.createWaveShaper()
      const c = new Float32Array(1024)
      const k = 1 + kit.kick.drive * 8
      for (let i = 0; i < c.length; i++) c[i] = Math.tanh(k * ((i / 1023) * 2 - 1)) / Math.tanh(k)
      shaper.curve = c
      o.connect(env(ctx, 0.95, 0.002, kit.kick.decay)).connect(shaper).connect(ctx.destination)
      o.start(0)
      const click = noise(ctx, 0.01, 3)
      click.connect(filter(ctx, 'highpass', 2000)).connect(env(ctx, kit.kick.click ?? 0.25, 0.0005, 0.006)).connect(ctx.destination)
      click.start(0)
    },
  },
  SNARE: {
    seconds: 0.6,
    render: (ctx, kit) => {
      const body = kit.snare.body ?? 1
      for (const [f, a] of [
        [kit.snare.tone, 0.5 * body],
        [kit.snare.tone * 1.87, 0.25 * body],
      ]) {
        const o = ctx.createOscillator()
        o.type = 'triangle'
        o.frequency.value = f
        o.connect(env(ctx, a, 0.001, kit.snare.bodyDecay ?? 0.08)).connect(ctx.destination)
        o.start(0)
      }
      const n = noise(ctx, 0.6, 11)
      n.connect(filter(ctx, 'bandpass', kit.snare.bp ?? 1900, 0.6)).connect(env(ctx, kit.snare.noise, 0.001, kit.snare.decay)).connect(ctx.destination)
      n.start(0)
    },
  },
  RIM: {
    seconds: 0.2,
    render: (ctx, kit) => {
      const top = kit.rim?.freq ?? 1700
      const o = ctx.createOscillator()
      o.type = 'square'
      o.frequency.value = top
      o.connect(filter(ctx, 'bandpass', top, 4)).connect(env(ctx, 0.9, 0.0005, 0.03)).connect(ctx.destination)
      o.start(0)
      const b = ctx.createOscillator()
      b.frequency.value = kit.rim?.body ?? 420
      b.connect(env(ctx, 0.5, 0.0005, 0.05)).connect(ctx.destination)
      b.start(0)
    },
  },
  'CL HAT': {
    seconds: 0.25,
    render: (ctx, kit) => {
      metal(ctx, 0.25, 1.7 * (kit.hats?.metal ?? 1), kit.hats?.noise ?? 0).connect(filter(ctx, 'highpass', kit.hats?.hp ?? 7000)).connect(env(ctx, 1, 0.0005, kit.hat)).connect(ctx.destination)
    },
  },
  'OP HAT': {
    seconds: 0.9,
    render: (ctx, kit) => {
      metal(ctx, 0.9, 1.7 * (kit.hats?.metal ?? 1), kit.hats?.noise ?? 0).connect(filter(ctx, 'highpass', (kit.hats?.hp ?? 7000) - 500)).connect(env(ctx, 0.9, 0.001, kit.openHat)).connect(ctx.destination)
    },
  },
  CLAP: {
    seconds: 0.6,
    render: (ctx, kit) => {
      const n = noise(ctx, 0.6, 23)
      const bp = filter(ctx, 'bandpass', kit.clap?.bp ?? 1150, 1.2)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0, 0)
      // Three quick slaps, then the room.
      const gap = kit.clap?.gap ?? 0.011
      for (const t of [0, gap, gap * 2]) {
        g.gain.setValueAtTime(0.9, t)
        g.gain.setTargetAtTime(0.1, t + 0.001, 0.003)
      }
      g.gain.setValueAtTime(0.7, gap * 3)
      g.gain.setTargetAtTime(0, gap * 3 + 0.001, kit.clap?.room ?? 0.06)
      n.connect(bp).connect(g).connect(ctx.destination)
      n.start(0)
    },
  },
  PERC: {
    seconds: 0.5,
    render: (ctx, kit) => {
      const kind = kit.percKind ?? 'tone'
      const o = ctx.createOscillator()
      if (kind === 'tom') o.type = 'triangle'
      o.frequency.setValueAtTime(kit.perc * (kind === 'tom' ? 1.6 : kind === 'conga' ? 1.35 : 1.15), 0)
      o.frequency.exponentialRampToValueAtTime(kit.perc, kind === 'tom' ? 0.09 : kind === 'conga' ? 0.04 : 0.03)
      o.connect(env(ctx, 0.8, 0.001, kind === 'tom' ? 0.34 : kind === 'conga' ? 0.28 : 0.22)).connect(ctx.destination)
      o.start(0)
      if (kind === 'conga') {
        // The slap of the hand, and the skin's second ring.
        const ring = ctx.createOscillator()
        ring.frequency.value = kit.perc * 1.5
        ring.connect(env(ctx, 0.22, 0.001, 0.09)).connect(ctx.destination)
        ring.start(0)
        const slap = noise(ctx, 0.03, 61)
        slap.connect(filter(ctx, 'bandpass', 2400, 1.5)).connect(env(ctx, 0.35, 0.0005, 0.012)).connect(ctx.destination)
        slap.start(0)
      }
    },
  },
  SHAKER: {
    seconds: 0.3,
    render: (ctx, kit) => {
      const n = noise(ctx, 0.2, 37)
      n.connect(filter(ctx, 'highpass', kit.shaker?.hp ?? 5000)).connect(env(ctx, 0.5, kit.shaker?.attack ?? 0.018, kit.shaker?.decay ?? 0.07)).connect(ctx.destination)
      n.start(0)
    },
  },
}

// ───────────────────────── kits written in layers (kits.ts) ─────────────────────────

const curves = new Map<number, Float32Array<ArrayBuffer>>()
function driven(ctx: BaseAudioContext, amount: number): WaveShaperNode {
  let c = curves.get(amount)
  if (!c) {
    const k = 1 + amount * 7
    c = new Float32Array(1025)
    for (let i = 0; i < c.length; i++) c[i] = Math.tanh(k * (i / 512 - 1)) / Math.tanh(k)
    curves.set(amount, c)
  }
  const s = ctx.createWaveShaper()
  s.curve = c
  s.oversample = '4x'
  return s
}

function layer(ctx: OfflineAudioContext, l: Layer, out: AudioNode, seed: number): void {
  const at = l.at ?? 0
  if (l.t === 'ring') {
    const sum = ctx.createGain()
    sum.gain.value = l.g
    sum.connect(out)
    for (const [ratio, level, decay] of l.m) {
      const o = ctx.createOscillator()
      o.frequency.value = l.f * ratio
      o.connect(env(ctx, level, 0.0006, decay, at)).connect(sum)
      o.start(at)
    }
    return
  }
  const e = env(ctx, l.g, l.a ?? 0.001, l.d, at)
  e.connect(out)
  if (l.t === 'osc') {
    const o = ctx.createOscillator()
    o.type = l.wave ?? 'sine'
    o.frequency.setValueAtTime(l.f, at)
    if (l.to && l.sweep) o.frequency.exponentialRampToValueAtTime(l.to, at + l.sweep)
    if (l.fm) {
      const [ratio, index, decay] = l.fm
      const m = ctx.createOscillator()
      m.frequency.value = l.f * ratio
      m.connect(env(ctx, index * l.f, 0.0005, decay, at)).connect(o.frequency)
      m.start(at)
    }
    o.connect(e)
    o.start(at)
  } else if (l.t === 'noise') {
    const n = noise(ctx, ctx.length / ctx.sampleRate, seed)
    const f = filter(ctx, l.type, l.f, l.q)
    if (l.to) f.frequency.exponentialRampToValueAtTime(l.to, at + l.d)
    n.connect(f).connect(e)
    n.start(0)
  } else metal(ctx, ctx.length / ctx.sampleRate, 1.7 * l.x).connect(filter(ctx, 'highpass', l.hp)).connect(e)
}

/** The loudest 50 ms of a sound (RMS). */
function loudest(d: Float32Array, rate: number): number {
  const w = Math.round(rate * 0.05)
  let sum = 0
  let most = 0
  for (let i = 0; i < d.length; i++) {
    sum += d[i] * d[i]
    if (i >= w) sum -= d[i - w] * d[i - w]
    if (sum > most) most = sum
  }
  return Math.sqrt(most / w)
}
/** How loud each voice may get (RMS): a saturated drum is louder than a clean one of the same peak. */
const LOUDEST = [0.6, 0.27, 0.19, 0.055, 0.12, 0.23, 0.3, 0.09]

async function renderVoice(def: VoiceDef, room: [number, number] | undefined, seed: number, rate: number): Promise<AudioBuffer> {
  const wet = room ? (def.room ?? 0) : 0
  const seconds = def.s + (wet ? room![0] : 0)
  const ctx = new OfflineAudioContext(1, Math.ceil(seconds * rate), rate)
  const mix = ctx.createGain()
  def.layers.forEach((l, i) => layer(ctx, l, mix, seed * 101 + i * 17 + 3))
  let last: AudioNode = mix
  if (def.drive) last = last.connect(driven(ctx, def.drive))
  if (def.lp) last = last.connect(filter(ctx, 'lowpass', def.lp))
  last.connect(ctx.destination)
  if (wet) {
    // A small room: noise dying away, its lows left out so the kick stays firm.
    const [length, bright] = room!
    const ir = ctx.createBuffer(1, Math.ceil(length * rate), rate)
    const d = ir.getChannelData(0)
    const n = noise(ctx, length, 91).buffer!.getChannelData(0)
    const first = Math.round(rate * 0.004)
    for (let i = first; i < d.length; i++) d[i] = n[i] * Math.exp((-5 * i) / d.length)
    const conv = ctx.createConvolver()
    conv.buffer = ir
    const g = ctx.createGain()
    g.gain.value = wet * 1.6
    last.connect(filter(ctx, 'highpass', 180)).connect(conv).connect(filter(ctx, 'lowpass', bright)).connect(g).connect(ctx.destination)
  }
  const out = await ctx.startRendering()
  // To its level, without a click at the end.
  const d = out.getChannelData(0)
  let peak = 0
  for (const x of d) peak = Math.max(peak, Math.abs(x))
  const gain = Math.min(def.level / (peak || 1), LOUDEST[seed - 1] / (loudest(d, rate) || 1))
  const fade = Math.round(d.length * 0.12)
  for (let i = 0; i < d.length; i++) d[i] *= gain * Math.min(1, (d.length - 1 - i) / fade)
  return out
}

/** Renders every voice of a kit (in parallel, off the audio thread). */
export async function renderKit(kit: Kit, sampleRate: number): Promise<AudioBuffer[]> {
  if ('voices' in kit) return Promise.all(VOICES.map((v, i) => renderVoice(kit.voices[v], kit.room, i + 1, sampleRate)))
  return Promise.all(
    VOICES.map((v) => {
      const { seconds, render } = RECIPES[v]
      const ctx = new OfflineAudioContext(1, Math.ceil(seconds * sampleRate), sampleRate)
      render(ctx, kit)
      return ctx.startRendering()
    }),
  )
}
