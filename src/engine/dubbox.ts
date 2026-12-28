import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { gate, needPhones, onPhonesLost, type CueMode } from './cue'
import { toast } from '../toasts'
import { decks } from './deck'
import { padName, sampler } from './sampler'
import { toWav } from './wavfile'
import { discard, loopCeiling, decayBars, decaySeconds, letGoFeedback, type DecayBars } from './echoloop'
import { sfx, sfxLabel } from './soundsystem'
import { Nap, jump } from './nap'

/**
 * Dub Box: a third input on the mixer, played live over the music like a sound system's siren box.
 *
 *   voice (siren · noise · spring) ─► tone ─┐
 *   sampler pads (when routed here) ────────┴► channel filter ─┬─► mix ─► level ─► master
 *                                                               └► echo send ─► low cut ─► delay ⟲ (darker each repeat)
 *                                                                                   └► echo return ─► mix
 *                                                                                                  └► spring ─► mix
 *   mix ─► headphones (when its pre-listen button is on)
 *
 * The same few controls mean slightly different things per voice, so one set of knobs plays all three:
 *   pitch: siren note / noise filter / spring tone · sweep: one bend on each press ·
 *   wobble (LFO): moves the pitch (siren) or the filter (noise, spring).
 */

export type Voice = 'siren' | 'noise' | 'spring' | 'sample'
export type LfoShape = 'sine' | 'triangle' | 'square' | 'sawtooth' | 'random'
export type NoiseColor = 'white' | 'pink' | 'brown'

export interface Patch {
  voice: Voice
  wave: OscillatorType // siren
  color: NoiseColor // noise, spring
  pitch: number // Hz
  resonance: number // dB, noise / spring filter
  tone: number // Hz, low-pass on the voice
  lfoShape: LfoShape
  lfoRate: number // Hz
  lfoDepth: number // semitones
  sweep: number // semitones, bend on each press
  sweepTime: number // seconds
  attack: number // seconds
  release: number // seconds
  echo: number // 0..1 send into the channel echo
  echoBeats: number // echo time in beats of the playing deck
  feedback: number // 0..0.95
  echoTone: number // Hz, each repeat is darkened here
  spring: number // 0..1 spring reverb on the channel
  sample: string | null // sample voice: 'sfx:<id>' (comes with the app), 'file:<uuid>' (the DJ's own) or 'pad:<n>' (a Sampler pad's)
  sampleName: string
  loop: boolean // sample: repeats while FIRE is held (off = plays once, to its end)
  reverse: boolean
  start: number // 0..0.95: where in the sample it starts
  echoTime?: number // seconds: a fixed echo time (a SURPRISE take keeps the one it was made with, whatever the deck BPM)
  seed?: number // fixes the random parts (S&H wobble, stretch of noise), so the same patch sounds the same every press
}

export const PATCH_LIMITS = {
  pitch: [40, 4000],
  resonance: [0, 24],
  tone: [300, 12000],
  lfoRate: [0.05, 20],
  lfoDepth: [0, 24],
  sweep: [-48, 48],
  sweepTime: [0.03, 4],
  attack: [0.002, 2],
  release: [0.02, 4],
  echo: [0, 1],
  feedback: [0, 0.95],
  echoTone: [600, 10000],
  spring: [0, 1],
  start: [0, 0.95],
} as const

/** Drag type of a Dub Box preset chip being dragged onto a quick button (the data is its name). */
export const DUB_PRESET_DRAG = 'application/x-vx-dubpreset'

export const ECHO_BEATS = [0.25, 0.5, 0.75, 1, 1.5, 2]

const base: Patch = {
  voice: 'siren',
  wave: 'square',
  color: 'white',
  pitch: 440,
  resonance: 0,
  tone: 3500,
  lfoShape: 'triangle',
  lfoRate: 1.6,
  lfoDepth: 7,
  sweep: 0,
  sweepTime: 0.4,
  attack: 0.01,
  release: 0.4,
  echo: 0.5,
  echoBeats: 0.75,
  feedback: 0.6,
  echoTone: 2500,
  spring: 0.2,
  sample: null,
  sampleName: '',
  loop: false,
  reverse: false,
  start: 0,
}

/** Factory sounds were renamed when the interface went English: saved choices keep working. */
const OLD_NAMES: Record<string, string> = {
  'Sirene clássica': 'Classic siren',
  Alarme: 'Alarm',
  Polícia: 'Police',
  Trovão: 'Thunder',
  Vento: 'Wind',
  'Tom pew': 'Pew tom',
  Mola: 'Spring',
}
const renamed = (name: string): string => OLD_NAMES[name] ?? name

export const FACTORY: { name: string; patch: Patch }[] = [
  { name: 'Classic siren', patch: base },
  {
    name: 'Alarm',
    patch: { ...base, pitch: 700, lfoShape: 'square', lfoRate: 4, lfoDepth: 5, tone: 4000, echo: 0.35, echoBeats: 0.5 },
  },
  {
    name: 'Laser',
    patch: {
      ...base,
      wave: 'sawtooth',
      pitch: 1800,
      lfoDepth: 0,
      sweep: -36,
      sweepTime: 0.35,
      release: 0.15,
      echo: 0.6,
      echoBeats: 0.5,
      feedback: 0.7,
      tone: 6000,
    },
  },
  {
    name: 'Police',
    patch: { ...base, wave: 'triangle', pitch: 620, lfoShape: 'sine', lfoRate: 0.35, lfoDepth: 12, tone: 4000, echo: 0.3 },
  },
  {
    name: 'Zip',
    patch: { ...base, pitch: 220, lfoShape: 'sawtooth', lfoRate: 6, lfoDepth: 12, echo: 0.55, feedback: 0.65 },
  },
  {
    name: 'Thunder',
    patch: {
      ...base,
      voice: 'noise',
      color: 'brown',
      pitch: 140,
      resonance: 2,
      tone: 2000,
      lfoShape: 'random',
      lfoRate: 8,
      lfoDepth: 10,
      sweep: -12,
      sweepTime: 2,
      attack: 0.05,
      release: 2.5,
      echo: 0.2,
      spring: 0.5,
    },
  },
  {
    name: 'Whoosh',
    patch: {
      ...base,
      voice: 'noise',
      color: 'white',
      pitch: 200,
      resonance: 8,
      tone: 9000,
      lfoDepth: 0,
      sweep: 48,
      sweepTime: 1.4,
      attack: 0.2,
      release: 0.6,
      echo: 0.45,
      echoBeats: 1,
    },
  },
  {
    name: 'Wind',
    patch: {
      ...base,
      voice: 'noise',
      color: 'pink',
      pitch: 800,
      resonance: 10,
      tone: 6000,
      lfoShape: 'sine',
      lfoRate: 0.3,
      lfoDepth: 18,
      attack: 0.6,
      release: 1.5,
      echo: 0.1,
      spring: 0.3,
    },
  },
  {
    // The classic dub "pew": a synth drum whose pitch falls fast, thrown into the echo.
    name: 'Pew tom',
    patch: {
      ...base,
      wave: 'sine',
      pitch: 620,
      lfoDepth: 0,
      sweep: -30,
      sweepTime: 0.25,
      attack: 0.002,
      release: 0.35,
      echo: 0.6,
      echoBeats: 0.75,
      feedback: 0.65,
      tone: 5000,
    },
  },
  {
    // A gunshot cue: a sharp noise burst with a falling filter, into the spring and echo.
    name: 'Lickshot',
    patch: {
      ...base,
      voice: 'noise',
      color: 'white',
      pitch: 1500,
      resonance: 4,
      tone: 9000,
      lfoDepth: 0,
      sweep: -36,
      sweepTime: 0.18,
      attack: 0.001,
      release: 0.22,
      echo: 0.55,
      echoBeats: 0.5,
      spring: 0.3,
    },
  },
  {
    name: 'Spring',
    patch: {
      ...base,
      voice: 'spring',
      color: 'white',
      pitch: 3000,
      resonance: 3,
      tone: 8000,
      lfoDepth: 0,
      release: 3,
      echo: 0.3,
      echoBeats: 1,
      spring: 0,
    },
  },
]

export interface DubBoxState {
  patch: Patch
  preset: string | null // name of the preset the patch came from (null once edited)
  user: { name: string; patch: Patch }[] // presets saved by the DJ
  level: number // channel fader 0..1
  filter: number // -1..1 like the deck filter
  pfl: boolean // CUE on: the box is in the headphones
  cueMode: CueMode // with CUE on: off the floor ('only'), or on the floor as well ('main')
  mode: 'hold' | 'latch' // FIRE works while held, or one press on / one press off
  padMode: 'hold' | 'latch' // the 4 pads: sound while held, or one press on / one press off
  followKey: boolean // siren snaps to the key of the playing deck
  decay: DecayBars // bars the echo rings on after FIRE, a pad or THROW is let go
  slots: ({ name: string; patch: Patch } | null)[] // the SOUNDS pads, each a whole sound; the first four are the quick pads
  slotPlaying: number | null
  ringing: number[] // pads whose one-shot (a sample, a spring hit) is still sounding: lit until it ends
  fire2: { name: string; patch: Patch } // the second FIRE key: its own sound, whatever FIRE has
  fire2Playing: boolean // it has a voice of its own: it sounds over FIRE and the pads
  basePreset: string | null // last preset chosen, for the Repor button
  surprise: Patch | null // the last SURPRISE sound, kept as a temporary preset so FIRE can come back to it
  sampler: boolean // the sampler pads play through this channel (its filter, echo and spring)
  playing: boolean
  throwing: boolean
  /**
   * The sound being edited in the Dub Box tab. It is a copy of its own: tweaking it, or playing it with
   * PLAY, never changes what FIRE plays. SEND puts it on FIRE or a pad.
   */
  edit: EditSound
  /** How the drop of the DROP key sounds: the same controls as FIRE (pitch, wobble, echo, spring). */
  dropFx: Patch
  dropPlaying: boolean
}

/** The sound of the DROP key goes through the Dub Box as a sample with this key. */
const DROP_SAMPLE = 'drop:key'

/** A drop plays as it was made: no echo, no spring, no wobble, until the DJ asks for them. */
export const DROP_FX: Patch = { ...base, voice: 'sample', pitch: 440, lfoDepth: 0, lfoRate: 4, echo: 0, spring: 0, tone: 12000, sweep: 0, attack: 0.002, release: 0.3, loop: false, reverse: false, start: 0 }

export interface EditSound {
  patch: Patch
  preset: string | null // the bank sound it is (null once tweaked)
  basePreset: string | null // the bank sound it started from, for RESET
}

/** A pad of the bank is lit while it sounds: held or latched, or a one-shot still playing out. */
export const padLit = (d: DubBoxState, index: number): boolean => d.slotPlaying === index || d.ringing.includes(index)

/** Sounds on the SOUNDS pads of the DUB page. */
export const SOUND_PADS = 16
/** The first of them are the quick pads: on the mixer, in the Dub Box tab, on the phone and the controller. */
export const QUICK_PADS = 4

/** What the pads hold until the DJ puts other sounds on them; the last ones start empty. */
const PAD_SOUNDS = ['Classic siren', 'Laser', 'Whoosh', 'Spring', 'Alarm', 'Police', 'Zip', 'Thunder', 'Wind', 'Pew tom', 'Lickshot']

const factoryPads = (): DubBoxState['slots'] =>
  Array.from({ length: SOUND_PADS }, (_, i) => {
    const found = FACTORY.find((f) => f.name === PAD_SOUNDS[i])
    return found ? { name: found.name, patch: found.patch } : null
  })

const LS = 'vx_dubbox'
const LS_FOLLOW = 'vx_dubbox_follow' // the Sampler pads filled before the bank followed them have been brought up
/** The sample of a pad of the bank that is the Sampler pad with the same number. */
const padKey = (index: number): string => 'pad:' + index
/** Name of the temporary preset holding the last SURPRISE sound (one at a time, kept until the next one). */
export const SURPRISE_PRESET = 'Last surprise'

function restore(): DubBoxState {
  const fresh: DubBoxState = {
    patch: base,
    preset: FACTORY[0].name,
    user: [],
    level: 0.8,
    filter: 0,
    pfl: false,
    cueMode: 'only',
    mode: 'hold',
    padMode: 'hold',
    followKey: false,
    decay: 2,
    sampler: false,
    slots: factoryPads(),
    slotPlaying: null,
    ringing: [],
    fire2: { name: 'Spring', patch: FACTORY.find((f) => f.name === 'Spring')!.patch },
    fire2Playing: false,
    basePreset: FACTORY[0].name,
    surprise: null,
    playing: false,
    throwing: false,
    edit: { patch: base, preset: FACTORY[0].name, basePreset: FACTORY[0].name },
    dropFx: DROP_FX,
    dropPlaying: false,
  }
  try {
    const saved = JSON.parse(localStorage.getItem(LS) || '{}')
    const slots = Array.isArray(saved.slots)
      ? // Saved when there were only the quick pads: the others come with their own sounds.
        fresh.slots.map((own, i) => {
          if (i >= saved.slots.length) return own
          const x: { name: string; patch: Patch } | null = saved.slots[i]
          return x && { name: renamed(x.name), patch: { ...base, ...x.patch } }
        })
      : fresh.slots
    if (typeof saved.preset === 'string') saved.preset = renamed(saved.preset)
    if (typeof saved.basePreset === 'string') saved.basePreset = renamed(saved.basePreset)
    const patch = { ...base, ...saved.patch }
    return {
      ...fresh,
      ...saved,
      slots,
      decay: decayBars(saved.decay),
      fire2: saved.fire2?.patch ? { name: renamed(String(saved.fire2.name)), patch: { ...base, ...saved.fire2.patch } } : fresh.fire2,
      // Before the pads had their own HOLD / LATCH they followed FIRE's.
      padMode: saved.padMode === 'latch' || saved.padMode === 'hold' ? saved.padMode : saved.mode === 'latch' ? 'latch' : 'hold',
      patch,
      // The Builder starts on the sound FIRE has; from then on it is a copy of its own.
      edit: { patch, preset: 'preset' in saved ? saved.preset : fresh.preset, basePreset: 'basePreset' in saved ? saved.basePreset : fresh.basePreset },
      surprise: saved.surprise ? { ...base, ...saved.surprise } : null,
      playing: false,
      throwing: false,
      // CUE always starts off, so nothing is off the floor without the DJ knowing.
      pfl: false,
      cueMode: saved.cueMode === 'main' ? 'main' : 'only',
      slotPlaying: null,
      fire2Playing: false,
      dropFx: { ...DROP_FX, ...saved.dropFx, voice: 'sample', loop: false, reverse: false, start: 0 },
      dropPlaying: false,
    }
  } catch {
    return fresh
  }
}

/** Small seeded random generator (mulberry32): the same seed gives the same numbers, in -1..1 via r() * 2 - 1. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** The random source for one press of a patch: fixed when the patch has a seed, free otherwise. */
const rngOf = (p: Patch, salt: number): (() => number) => (p.seed === undefined ? Math.random : seeded(p.seed + salt))

/** Noise of each colour: 4 s, looped (the same noise every time the app starts). */
function noiseBuffer(ctx: BaseAudioContext, color: NoiseColor): AudioBuffer {
  const length = ctx.sampleRate * 4
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const d = buffer.getChannelData(0)
  let b0 = 0,
    b1 = 0,
    b2 = 0,
    b3 = 0,
    b4 = 0,
    b5 = 0,
    b6 = 0,
    last = 0
  const rnd = seeded(color === 'white' ? 11 : color === 'pink' ? 23 : 37)
  for (let i = 0; i < length; i++) {
    const w = rnd() * 2 - 1
    if (color === 'white') d[i] = w * 0.5
    else if (color === 'pink') {
      // Paul Kellet's filter
      b0 = 0.99886 * b0 + w * 0.0555179
      b1 = 0.99332 * b1 + w * 0.0750759
      b2 = 0.969 * b2 + w * 0.153852
      b3 = 0.8665 * b3 + w * 0.3104856
      b4 = 0.55 * b4 + w * 0.5329522
      b5 = -0.7616 * b5 - w * 0.016898
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11
      b6 = w * 0.115926
    } else {
      last = (last + 0.02 * w) / 1.02
      d[i] = last * 3.5
    }
  }
  return buffer
}

/**
 * Spring tank: each bounce along the spring is a quick falling chirp (high notes arrive first),
 * repeating and fading, over a soft metallic hiss.
 */
function springImpulse(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate
  const length = Math.floor(rate * 3)
  const buffer = ctx.createBuffer(2, length, rate)
  for (let c = 0; c < 2; c++) {
    const d = buffer.getChannelData(c)
    const gap = 0.055 + c * 0.007
    for (let k = 0; k * gap < 2.8; k++) {
      const start = Math.floor((k * gap + 0.01) * rate)
      const amp = Math.pow(0.78, k)
      const len = Math.floor(0.045 * rate)
      let phase = 0
      for (let i = 0; i < len && start + i < length; i++) {
        const t = i / len
        const f = 4200 * Math.pow(300 / 4200, t)
        phase += (2 * Math.PI * f) / rate
        d[start + i] += Math.sin(phase) * amp * (1 - t) * 0.5
      }
    }
    const rnd = seeded(53)
    for (let i = 0; i < length; i++) d[i] += (rnd() * 2 - 1) * 0.06 * Math.pow(1 - i / length, 4)
  }
  return buffer
}

/** Pitch class of a key name like "A#m" or "Eb" (C = 0), or null. */
function keyRoot(key: string | null): number | null {
  const m = key ? /^([A-G])(#|b)?/.exec(key) : null
  if (!m) return null
  const steps: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
  return (steps[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12
}

const DB = 'vx-dubbox'

function idb<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('samples')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const request = run(open.result.transaction('samples', mode).objectStore('samples'))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }
  })
}

/**
 * Cuts the silence at both ends of a sample (keeping 5 ms), so it speaks the moment FIRE is pressed,
 * forwards or backwards.
 */
function trimmed(ctx: BaseAudioContext, buffer: AudioBuffer): AudioBuffer {
  const loud = (i: number): boolean => {
    for (let c = 0; c < buffer.numberOfChannels; c++) if (Math.abs(buffer.getChannelData(c)[i]) > 0.003) return true
    return false
  }
  let first = 0
  let last = buffer.length - 1
  while (first < last && !loud(first)) first++
  while (last > first && !loud(last)) last--
  const pad = Math.floor(buffer.sampleRate * 0.005)
  first = Math.max(0, first - pad)
  last = Math.min(buffer.length - 1, last + pad)
  if (first === 0 && last === buffer.length - 1) return buffer
  const out = ctx.createBuffer(buffer.numberOfChannels, last - first + 1, buffer.sampleRate)
  for (let c = 0; c < buffer.numberOfChannels; c++) out.getChannelData(c).set(buffer.getChannelData(c).subarray(first, last + 1))
  return out
}

function reversed(ctx: BaseAudioContext, buffer: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate)
  for (let c = 0; c < buffer.numberOfChannels; c++) out.getChannelData(c).set(buffer.getChannelData(c).slice().reverse())
  return out
}

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]
const between = (lo: number, hi: number): number => lo + Math.random() * (hi - lo)
const logBetween = (lo: number, hi: number): number => lo * Math.pow(hi / lo, Math.random())

interface Sounding {
  kind: Voice
  patch: Patch
  stop(at: number): void
  kill?(at: number): void // a one-shot that can be cut short (the drop of the DROP key)
  target: AudioParam // what pitch / sweep / wobble move (oscillator or filter detune)
  frequency: AudioParam // base pitch of that target
  osc?: OscillatorNode
  lfo: OscillatorNode | ConstantSourceNode
  lfoGain: GainNode
  tone: BiquadFilterNode
  filter?: BiquadFilterNode
  end: number // when it has fully died away (Infinity while held)
}

class DubBox extends Store<DubBoxState> {
  /** Anything plugged into the Dub Box (the sampler, when routed here) goes in here. */
  readonly input: GainNode
  readonly meterTap: GainNode
  private ctx: AudioContext
  private chFilter: BiquadFilterNode
  private echoSend: GainNode
  private delay!: DelayNode
  private feedbackGain!: GainNode
  private echoDark!: BiquadFilterNode
  private springGain: GainNode
  private level: GainNode
  private pflSend: GainNode
  private springIr: AudioBuffer
  private noises = new Map<NoiseColor, AudioBuffer>()
  private voice: Sounding | null = null
  private second: Sounding | null = null // FIRE 2's voice
  private lead: Patch | null = null // set while the box's one echo is FIRE 2's way (the last key pressed), tail included
  private samples = new Map<string, AudioBuffer>()
  private reversedCache = new Map<string, AudioBuffer>()
  private toMaster: GainNode
  /** Every voice goes in through here; PANIC throws it away, so a sound ringing out stops at once. */
  private voiceBus: GainNode
  private mix: GainNode
  private boxOut: GainNode // the sound and its spring together: to the fader and to the headphones
  private nap: Nap // the whole box, while nothing sounds in it
  private lowCut: BiquadFilterNode
  private loop!: { out: GainNode; spring: GainNode; nodes: AudioNode[]; feed: () => void }
  private epoch = 0 // counts PANICs: a sound still being decoded when one came must not fire

  constructor() {
    super(restore())
    const ctx = mixer.ctx
    this.ctx = ctx
    const gain = (v: number): GainNode => {
      const g = ctx.createGain()
      g.gain.value = v
      return g
    }
    this.springIr = springImpulse(ctx)
    this.input = gain(1)
    this.chFilter = ctx.createBiquadFilter()
    this.chFilter.type = 'allpass'
    const mix = (this.mix = gain(1))
    this.level = gain(this.state.level)
    this.meterTap = this.level
    this.voiceBus = gain(1)
    this.voiceBus.connect(this.input)
    this.input.connect(this.chFilter)
    this.chFilter.connect(mix)

    this.echoSend = gain(0)
    this.lowCut = ctx.createBiquadFilter()
    this.lowCut.type = 'highpass'
    this.lowCut.frequency.value = 150
    this.chFilter.connect(this.echoSend)
    this.echoSend.connect(this.lowCut)

    this.springGain = gain(0)
    this.boxOut = gain(1)
    this.boxOut.connect(this.level)
    this.buildEcho()
    this.loop.feed()
    this.toMaster = gain(1)
    this.level.connect(this.toMaster)
    this.toMaster.connect(mixer.fxReturn)

    this.pflSend = gain(0)
    this.boxOut.connect(this.pflSend) // with the spring, which comes in after the mix
    this.pflSend.connect(mixer.cueBus)
    this.nap = new Nap(ctx, {
      outs: [
        [mix, this.boxOut],
        [this.springGain, this.boxOut],
      ],
      busy: () => !!this.voice || !!this.second || this.state.throwing || this.state.sampler || this.oneShotEnd > ctx.currentTime,
      drain: 10, // the longest echo time and the spring after it
      probe: mix,
      onWake: () => jump(this.delay.delayTime, this.echoSeconds(this.lead ?? this.voice?.patch ?? this.state.patch), ctx),
    })
    onPhonesLost(() => {
      if (this.state.pfl && this.state.cueMode === 'only') {
        toast.warn('Headphones disconnected', 'The Dub Box was on CUE without +M, so it stays off the floor. Turn its CUE off to send it.', { key: 'cue-dubbox' })
      }
    })

    this.applyChannel()
    this.applyPatch()
    if (this.state.sampler) sampler.route(this.input)
    // Decode every sample in use up front, so the first press already plays.
    for (const ref of [this.state.patch, ...this.state.user.map((u) => u.patch), ...this.state.slots.map((x) => x?.patch), this.state.fire2.patch]) {
      if (ref?.sample) void this.ensureSample(ref.sample)
    }
    // A pad of the bank takes the sound the DJ puts on the Sampler pad with the same number.
    sampler.onSound.add((index) => this.followPad(index))
    sampler.subscribe(() => this.followNames())
    void sampler.restored.then((chosen) => this.followOnce(chosen))
    // Keep the echo on the beat of whatever is playing.
    window.setInterval(() => this.retime(), 500)
  }

  // ───────────────────────── the Sampler's pads on the bank ─────────────────────────

  private padMade = new Map<number, { from: AudioBuffer; cut: string }>()

  /** The sound of a Sampler pad as that pad plays it: made again only after it changed. */
  private padSample(index: number): boolean {
    const from = sampler.buffer(index)
    if (!from) return this.samples.delete(padKey(index)) && false
    const { start, end, gain, normalize } = sampler.slot(index)
    const cut = [start, end, gain, normalize].join()
    const made = this.padMade.get(index)
    if (made?.from !== from || made.cut !== cut) {
      this.samples.set(padKey(index), sampler.render(index)!)
      this.padMade.set(index, { from, cut })
    }
    return true
  }

  /** A sound put on a Sampler pad comes up on the bank; taken off, it leaves the bank too. */
  private followPad(index: number): void {
    if (index >= SOUND_PADS) return
    const name = padName(sampler.slot(index))
    if (name && this.padSample(index)) this.assignSlot(index, { name, patch: { ...base, ...DubBox.withSample(base, padKey(index), name) } })
    else if (this.state.slots[index]?.patch.sample === padKey(index)) this.clearSlot(index)
  }

  /** A Sampler pad renamed: the pad of the bank that follows it is renamed with it. */
  private followNames(): void {
    let changed = false
    const slots = this.state.slots.map((slot, i) => {
      if (slot?.patch.sample !== padKey(i)) return slot
      const name = padName(sampler.slot(i))
      if (!name || name === slot.name) return slot
      changed = true
      return { name, patch: { ...slot.patch, sampleName: name } }
    })
    if (!changed) return
    this.set({ slots })
    this.save()
  }

  /** Once: sounds the DJ had already put on Sampler pads come up too, onto pads of the bank still as they came. */
  private followOnce(chosen: number[]): void {
    if (localStorage.getItem(LS_FOLLOW)) return
    const own = factoryPads()
    for (const i of chosen) {
      const slot = this.state.slots[i]
      if (i < SOUND_PADS && (!slot || slot.name === own[i]?.name)) this.followPad(i)
    }
    localStorage.setItem(LS_FOLLOW, '1')
  }

  /** The echo and the spring of the channel: made at start, and again by PANIC (the old ones thrown away). */
  private buildEcho(): void {
    const ctx = this.ctx
    this.delay = ctx.createDelay(6)
    this.feedbackGain = ctx.createGain()
    this.feedbackGain.gain.value = 0
    this.echoDark = ctx.createBiquadFilter()
    this.echoDark.type = 'lowpass'
    this.echoDark.Q.value = -3 // no resonant bump: the loop must never gain
    const tape = loopCeiling(ctx, 0.9) // long repeats of a loud siren never pile up past this
    const out = ctx.createGain()
    const spring = ctx.createConvolver()
    spring.buffer = this.springIr
    const springOut = ctx.createGain()
    const delay = this.delay
    this.delay.connect(this.echoDark).connect(this.feedbackGain).connect(tape).connect(this.delay)
    this.echoDark.connect(out).connect(this.mix)
    spring.connect(springOut).connect(this.springGain)
    const feed = () => {
      this.lowCut.connect(delay)
      this.mix.connect(spring)
    }
    this.loop = { out, spring: springOut, nodes: [delay, this.echoDark, this.feedbackGain, tape, spring], feed }
  }

  // ───────────────────────── the echo's end ─────────────────────────

  private tail: number | null = null // the feedback while the echo of what was let go is ending
  private tailTimer = 0
  private oneShotEnd = 0 // when the one-shots (spring, samples) have all played out
  private echoPatch: Patch | null = null // whose echo the box has now

  /** Something fired: the echo gets all its feedback back. */
  private holdEcho(): void {
    window.clearTimeout(this.tailTimer)
    this.tail = null
  }

  /** Nothing held any more: once the one-shots have played, the echo ends within DECAY. */
  private letEchoEnd(): void {
    const { playing, slotPlaying, fire2Playing, throwing } = this.state
    if (playing || slotPlaying !== null || fire2Playing || throwing) return
    this.holdEcho()
    const wait = Math.max(0, this.oneShotEnd - this.ctx.currentTime)
    this.tailTimer = window.setTimeout(() => this.endEcho(), wait * 1000)
  }

  private endEcho(): void {
    const p = this.echoPatch ?? this.state.patch
    const s = this.tempoDeck()
    const seconds = decaySeconds(this.state.decay, s?.bpm ? 60 / (s.bpm * s.rate) : null)
    const time = p.echoTime ?? this.echoSeconds(p)
    this.tail = letGoFeedback(p.feedback, time, seconds)
    this.feedbackGain.gain.setTargetAtTime(this.tail, this.ctx.currentTime, 0.1)
    // Past DECAY there is nothing left to hear: the patch has its feedback again (always under 100%).
    this.tailTimer = window.setTimeout(
      () => {
        this.tail = null
        this.feedbackGain.gain.setTargetAtTime((this.echoPatch ?? this.state.patch).feedback, this.ctx.currentTime, 0.3)
      },
      (seconds + 1) * 1000,
    )
  }

  // ───────────────────────── playing ─────────────────────────

  /** FIRE pressed (true) or released (false), following the hold / latch mode. */
  fire(down: boolean): void {
    if (this.state.mode === 'latch') {
      if (down) this.state.playing ? this.release() : this.trigger(this.state.patch)
    } else if (down) this.trigger(this.state.patch)
    else if (this.state.slotPlaying === null) this.release()
  }

  /** One of the 4 quick buttons. An empty one takes the current sound. */
  fireSlot(index: number, down: boolean): void {
    const slot = this.state.slots[index]
    if (!slot) {
      if (down) this.assignSlot(index)
      return
    }
    // Cut or levelled again on the Sampler since the last press: heard as it is now.
    if (down && slot.patch.sample === padKey(index)) this.padSample(index)
    if (this.state.padMode === 'latch') {
      if (down) this.state.slotPlaying === index ? this.release() : this.trigger(slot.patch, index)
    } else if (down) this.trigger(slot.patch, index)
    else if (this.state.slotPlaying === index) this.release()
  }

  /** FIRE 2: its own sound and its own voice, with FIRE's hold / latch. It never cuts FIRE or a pad. */
  fireSecond(down: boolean): void {
    if (this.state.mode === 'latch') {
      if (down) this.state.fire2Playing ? this.releaseSecond() : this.triggerSecond()
    } else if (down) this.triggerSecond()
    else this.releaseSecond()
  }

  trigger(p: Patch = this.state.patch, slot: number | null = null): void {
    mixer.resume()
    this.stopMain()
    this.lead = null
    this.holdEcho()
    this.applyEcho(p)
    const sound = this.sound(p, () => this.trigger(p, slot))
    if (!sound) return
    this.voice = sound
    const sustained = DubBox.sustained(p)
    this.set({ playing: sustained && slot === null, slotPlaying: sustained ? slot : null })
    if (sustained) return
    if (slot !== null && slot >= 0) this.ring(slot, sound.end)
    this.playedOnce(sound)
  }

  private ringTimers = new Map<number, number>()

  /** A one-shot on a pad lights it until it has played. */
  private ring(index: number, end: number): void {
    window.clearTimeout(this.ringTimers.get(index))
    this.ringTimers.set(index, window.setTimeout(() => this.unring(index), Math.max(0, end - this.ctx.currentTime) * 1000))
    if (!this.state.ringing.includes(index)) this.set({ ringing: [...this.state.ringing, index] })
  }

  private unring(index: number): void {
    window.clearTimeout(this.ringTimers.get(index))
    this.ringTimers.delete(index)
    if (this.state.ringing.includes(index)) this.set({ ringing: this.state.ringing.filter((i) => i !== index) })
  }

  /** A one-shot has no release of its own: the echo starts to end when it has played. */
  private playedOnce(sound: Sounding): void {
    this.oneShotEnd = Math.max(this.oneShotEnd, sound.end)
    this.letEchoEnd()
  }

  private triggerSecond(): void {
    mixer.resume()
    this.stopSecond()
    const p = this.state.fire2.patch
    this.lead = p
    this.holdEcho()
    this.applyEcho(p)
    const sound = this.sound(p, () => this.triggerSecond())
    if (!sound) return
    this.second = sound
    this.set({ fire2Playing: DubBox.sustained(p) })
    if (!DubBox.sustained(p)) this.playedOnce(sound)
  }

  /** The voice a patch makes now. A sample not decoded yet (first use) is played as soon as it is ready. */
  private sound(p: Patch, again: () => void): Sounding | null {
    if (p.voice === 'siren') return this.siren(p)
    if (p.voice === 'noise') return this.noise(p)
    if (p.voice === 'spring') return this.springHit(p)
    const sound = this.sampleVoice(p)
    if (!sound) {
      const epoch = this.epoch
      void this.ensureSample(p.sample).then((ok) => ok && epoch === this.epoch && again())
    }
    return sound
  }

  /** The spring and one-shot samples play out on their own; the rest sound while held. */
  private static sustained(p: Patch): boolean {
    return p.voice === 'siren' || p.voice === 'noise' || (p.voice === 'sample' && p.loop)
  }

  /** Lets go of FIRE (or the pad sounding). FIRE 2, if still sounding, has the echo to itself again. */
  release(): void {
    this.stopMain()
    if (this.state.fire2Playing && this.second) {
      this.lead = this.second.patch
      this.applyEcho(this.lead)
    }
    this.letEchoEnd()
  }

  private releaseSecond(): void {
    this.stopSecond()
    if ((this.state.playing || this.state.slotPlaying !== null) && this.voice) {
      this.lead = null
      this.applyEcho(this.voice.patch)
    }
    this.letEchoEnd()
  }

  private stopMain(): void {
    const v = this.voice
    this.voice = null
    if (v) v.stop(this.ctx.currentTime)
    if (this.state.playing || this.state.slotPlaying !== null) this.set({ playing: false, slotPlaying: null })
  }

  private stopSecond(): void {
    const v = this.second
    this.second = null
    if (v) v.stop(this.ctx.currentTime)
    if (this.state.fire2Playing) this.set({ fire2Playing: false })
  }

  /**
   * AI FIRE: plays a sound that is not the patch on the FIRE key (sustained ones for `hold` seconds), and
   * afterwards puts the echo back the way the FIRE patch has it, once its tail has gone. Returns a stop.
   */
  aiShot(p: Patch, hold: number): () => void {
    window.clearTimeout(this.aiTimer)
    this.trigger(p)
    const mine = this.voice
    const restore = () => {
      if ((this.voice && this.voice !== mine) || this.state.fire2Playing) return // the DJ fired something since: theirs now
      this.applyEcho(this.state.patch)
    }
    const stop = () => {
      window.clearTimeout(this.aiTimer)
      if (this.voice === mine) this.release()
      this.aiTimer = window.setTimeout(restore, 2500)
    }
    this.aiTimer = window.setTimeout(stop, Math.max(0.05, hold) * 1000)
    return stop
  }
  private aiTimer = 0

  /** PANIC: the sound cut (not faded out), THROW let go, the echo and the spring emptied. */
  panic(): void {
    this.epoch++
    this.nap.wake()
    window.clearTimeout(this.aiTimer)
    this.stopSecond()
    this.lead = null
    this.stopMain()
    if (this.state.throwing) this.throw(false)
    this.holdEcho()
    this.oneShotEnd = 0
    ;[...this.ringTimers.keys()].forEach((i) => this.unring(i))
    const voices = this.voiceBus
    this.voiceBus = this.ctx.createGain()
    this.voiceBus.connect(this.input)
    discard(this.ctx, [voices], [])
    const old = this.loop
    this.lowCut.disconnect()
    this.mix.disconnect()
    this.nap.replug()
    old.out.disconnect() // at once: while fading it would still be feeding the new spring
    discard(this.ctx, [old.out, old.spring], old.nodes)
    this.buildEcho()
    this.applyEcho(this.state.patch)
    this.delay.delayTime.value = this.echoSeconds(this.state.patch)
    // The new echo and spring open a moment later, once the old sound has faded and the channel's filters
    // have settled: otherwise a high feedback keeps repeating that last fragment after PANIC.
    const epoch = this.epoch
    const loop = this.loop
    window.setTimeout(() => epoch === this.epoch && loop.feed(), 80)
  }

  /** Throw: everything goes into the echo while held. */
  throw(held: boolean): void {
    this.nap.wake()
    this.set({ throwing: held })
    this.echoSend.gain.setTargetAtTime(held ? 1 : this.state.patch.echo, this.ctx.currentTime, 0.01)
    if (!held) return this.letEchoEnd()
    this.holdEcho()
    this.applyEcho(this.echoPatch ?? this.state.patch)
  }

  private envelope(out: GainNode, peak: number, p: Patch): (at: number) => void {
    const now = this.ctx.currentTime
    out.gain.setValueAtTime(0, now)
    out.gain.linearRampToValueAtTime(peak, now + p.attack)
    return (at) => {
      out.gain.cancelScheduledValues(at)
      out.gain.setValueAtTime(out.gain.value, at)
      out.gain.setTargetAtTime(0, at, p.release / 5)
    }
  }

  private makeLfo(target: AudioParam, p: Patch): { lfo: OscillatorNode | ConstantSourceNode; lfoGain: GainNode } {
    const lfoGain = this.ctx.createGain()
    lfoGain.gain.value = p.lfoDepth * 100
    let lfo: OscillatorNode | ConstantSourceNode
    if (p.lfoShape === 'random') {
      // Sample-and-hold: a new random value on every step, scheduled ahead.
      const steps = this.ctx.createConstantSource()
      const now = this.ctx.currentTime
      const count = Math.min(4000, Math.ceil(120 * p.lfoRate))
      const rnd = rngOf(p, 1)
      for (let i = 0; i < count; i++) steps.offset.setValueAtTime(rnd() * 2 - 1, now + i / p.lfoRate)
      lfo = steps
    } else {
      const osc = this.ctx.createOscillator()
      osc.type = p.lfoShape
      osc.frequency.value = p.lfoRate
      lfo = osc
    }
    lfo.connect(lfoGain)
    lfoGain.connect(target)
    lfo.start()
    return { lfo, lfoGain }
  }

  private sweep(target: AudioParam, p: Patch): void {
    const now = this.ctx.currentTime
    target.setValueAtTime(0, now)
    if (p.sweep !== 0) target.linearRampToValueAtTime(p.sweep * 100, now + p.sweepTime)
  }

  private voiceTone(p: Patch): BiquadFilterNode {
    this.nap.wake()
    const tone = this.ctx.createBiquadFilter()
    tone.type = 'lowpass'
    tone.frequency.value = p.tone
    tone.connect(this.voiceBus)
    return tone
  }

  /** Siren pitch, snapped to the key of the playing deck when asked. */
  private sirenPitch(p: Patch): number {
    // A SURPRISE take (it has a seed) keeps the pitch it was made with.
    if (!this.state.followKey || p.seed !== undefined) return p.pitch
    const playing = decks.filter((d) => d.get().playing && d.get().key)
    const root = keyRoot(playing[0]?.get().key ?? null)
    if (root === null) return p.pitch
    // Nearest note with that pitch class (A4 = 440 Hz = MIDI 69).
    const midi = 69 + 12 * Math.log2(p.pitch / 440)
    const below = Math.floor((midi - root) / 12) * 12 + root
    const best = midi - below < below + 12 - midi ? below : below + 12
    return 440 * Math.pow(2, (best - 69) / 12)
  }

  private siren(p: Patch): Sounding {
    const ctx = this.ctx
    const tone = this.voiceTone(p)
    const env = ctx.createGain()
    env.connect(tone)
    const osc = ctx.createOscillator()
    osc.type = p.wave
    osc.frequency.value = this.sirenPitch(p)
    osc.connect(env)
    this.sweep(osc.detune, p)
    const { lfo, lfoGain } = this.makeLfo(osc.detune, p)
    const fade = this.envelope(env, p.wave === 'sine' || p.wave === 'triangle' ? 0.45 : 0.22, p)
    osc.start()
    return {
      kind: 'siren',
      patch: p,
      target: osc.detune,
      frequency: osc.frequency,
      osc,
      lfo,
      lfoGain,
      tone,
      end: Infinity,
      stop: (at) => {
        fade(at)
        const off = at + p.release + 0.1
        osc.stop(off)
        lfo.stop(off)
        osc.onended = () => tone.disconnect()
      },
    }
  }

  private noiseOf(color: NoiseColor): AudioBuffer {
    let b = this.noises.get(color)
    if (!b) {
      b = noiseBuffer(this.ctx, color)
      this.noises.set(color, b)
    }
    return b
  }

  private noise(p: Patch): Sounding {
    const ctx = this.ctx
    const tone = this.voiceTone(p)
    const env = ctx.createGain()
    env.connect(tone)
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = p.pitch
    filter.Q.value = p.resonance
    filter.connect(env)
    const src = ctx.createBufferSource()
    src.buffer = this.noiseOf(p.color)
    src.loop = true
    src.connect(filter)
    this.sweep(filter.detune, p)
    const { lfo, lfoGain } = this.makeLfo(filter.detune, p)
    const fade = this.envelope(env, 0.8, p)
    src.start(0, rngOf(p, 2)() * 3) // a different stretch each time, unless the patch has a seed
    return {
      kind: 'noise',
      patch: p,
      target: filter.detune,
      frequency: filter.frequency,
      filter,
      lfo,
      lfoGain,
      tone,
      end: Infinity,
      stop: (at) => {
        fade(at)
        const off = at + p.release + 0.1
        src.stop(off)
        lfo.stop(off)
        src.onended = () => tone.disconnect()
      },
    }
  }

  /** Kicking the spring tank: a short burst of noise into its own spring. */
  private springHit(p: Patch): Sounding {
    const ctx = this.ctx
    const tone = this.voiceTone(p)
    const tank = ctx.createConvolver()
    tank.buffer = this.springIr
    const tankOut = ctx.createGain()
    tankOut.gain.value = 1.6
    tank.connect(tankOut)
    tankOut.connect(tone)
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = p.pitch
    filter.Q.value = p.resonance
    filter.connect(tank)
    const burst = ctx.createGain()
    burst.connect(filter)
    const src = ctx.createBufferSource()
    src.buffer = this.noiseOf(p.color)
    src.connect(burst)
    const now = ctx.currentTime
    burst.gain.setValueAtTime(1, now)
    burst.gain.setTargetAtTime(0, now + 0.01, 0.025)
    this.sweep(filter.detune, p)
    const { lfo, lfoGain } = this.makeLfo(filter.detune, p)
    src.start(now, rngOf(p, 3)() * 3)
    src.stop(now + 0.2)
    const ring = now + Math.min(3, p.release) + 0.1
    lfo.stop(ring)
    // The tank rings on after the burst; cut it after the release time.
    tankOut.gain.setValueAtTime(1.6, now + Math.max(0.05, p.release - 0.3))
    tankOut.gain.linearRampToValueAtTime(0, now + p.release)
    window.setTimeout(() => tone.disconnect(), (p.release + 3.2) * 1000)
    return {
      kind: 'spring',
      patch: p,
      target: filter.detune,
      frequency: filter.frequency,
      filter,
      lfo,
      lfoGain,
      tone,
      end: ring,
      stop: () => undefined,
    }
  }

  /** The DJ's own sound (or one that comes with the app), with pitch, wobble, sweep and envelope. */
  private sampleVoice(p: Patch): Sounding | null {
    const key = p.sample
    const buffer = key ? this.samples.get(key) : null
    if (!key || !buffer) return null
    let played = buffer
    if (p.reverse) {
      played = this.reversedCache.get(key) ?? reversed(this.ctx, buffer)
      this.reversedCache.set(key, played)
    }
    const ctx = this.ctx
    const tone = this.voiceTone(p)
    const env = ctx.createGain()
    env.connect(tone)
    const src = ctx.createBufferSource()
    src.buffer = played
    src.playbackRate.value = p.pitch / 440
    const from = p.start * played.duration
    if (p.loop) {
      src.loop = true
      src.loopStart = from
      src.loopEnd = played.duration
    }
    src.connect(env)
    this.sweep(src.detune, p)
    const { lfo, lfoGain } = this.makeLfo(src.detune, p)
    const fade = this.envelope(env, 0.9, p)
    src.start(0, from)
    const end = p.loop ? Infinity : ctx.currentTime + (played.duration - from) / (p.pitch / 440) + 0.1
    src.onended = () => {
      lfo.stop()
      tone.disconnect()
      if (this.voice?.frequency === src.playbackRate) this.voice = null
      if (this.second?.frequency === src.playbackRate) this.second = null
    }
    return {
      kind: 'sample',
      patch: p,
      target: src.detune,
      frequency: src.playbackRate,
      lfo,
      lfoGain,
      tone,
      end,
      stop: (at) => {
        if (!p.loop) return // one shot: plays to its end
        fade(at)
        src.stop(at + p.release + 0.1)
      },
      kill: (at) => {
        env.gain.cancelScheduledValues(at)
        env.gain.setTargetAtTime(0, at, 0.02)
        src.stop(at + 0.15)
      },
    }
  }

  /** Decodes a sample (from the app's sounds or the DJ's saved files) so it can play instantly. */
  private async ensureSample(key: string | null): Promise<boolean> {
    if (!key) return false
    if (key.startsWith('pad:')) return this.padSample(Number(key.slice(4)))
    if (this.samples.has(key)) return true
    try {
      let buffer: AudioBuffer | null = null
      if (key.startsWith('sfx:')) buffer = await sfx(key.slice(4))
      else {
        const saved = await idb<{ data: ArrayBuffer } | undefined>('readonly', (st) => st.get(key))
        if (saved) buffer = await this.ctx.decodeAudioData(saved.data.slice(0))
      }
      if (buffer) this.samples.set(key, trimmed(this.ctx, buffer))
      return !!buffer
    } catch {
      return false
    }
  }

  /** Makes an audio file of the DJ's the Dub Box voice, keeping it for next time. */
  async loadSampleFile(file: File): Promise<boolean> {
    const kept = await this.keepFile(file)
    if (kept) this.useSample(kept.key, kept.name)
    return !!kept
  }

  /** The decoded audio of a sample, to draw it (read only; null while it is not loaded yet). */
  sampleAudio(key: string | null): AudioBuffer | null {
    return key ? (this.samples.get(key) ?? null) : null
  }

  /** The same, onto FIRE 2. */
  async loadFire2File(file: File): Promise<boolean> {
    const kept = await this.keepFile(file)
    if (kept) this.sampleOnFire2(kept.key, kept.name)
    return !!kept
  }

  /** An audio file of the DJ's, decoded and kept for next time. */
  private async keepFile(file: File): Promise<{ key: string; name: string } | null> {
    try {
      const data = await file.arrayBuffer()
      const buffer = await this.ctx.decodeAudioData(data.slice(0))
      const key = 'file:' + crypto.randomUUID()
      await idb('readwrite', (st) => st.put({ name: file.name, data }, key))
      this.samples.set(key, trimmed(this.ctx, buffer))
      return { key, name: file.name.replace(/\.[^.]+$/, '') }
    } catch {
      return null
    }
  }

  /** One of the sound-system effects that come with the app, as the Dub Box voice. */
  async useSfx(id: string): Promise<void> {
    const key = 'sfx:' + id
    if (await this.ensureSample(key)) this.useSample(key, sfxLabel(id))
  }

  private useSample(key: string, name: string): void {
    this.release()
    this.updatePatch(DubBox.withSample(this.state.patch, key, name))
  }

  /** One of the app's sound-system effects on FIRE 2. */
  async setFire2Sfx(id: string): Promise<void> {
    const key = 'sfx:' + id
    if (await this.ensureSample(key)) this.sampleOnFire2(key, sfxLabel(id))
  }

  /** One of the app's sound-system effects on a pad of the bank (the DUB page's pads are all Dub Box sounds). */
  async setSlotSfx(index: number, id: string): Promise<void> {
    const key = 'sfx:' + id
    if (!(await this.ensureSample(key))) return
    const name = sfxLabel(id)
    this.assignSlot(index, { name, patch: { ...base, ...DubBox.withSample(base, key, name) } })
  }

  /** An audio file as the sound of a pad of the bank (a Sampler pad sent up to the DUB page). */
  async setSlotFile(index: number, file: File): Promise<boolean> {
    const kept = await this.keepFile(file)
    if (kept) this.assignSlot(index, { name: kept.name, patch: { ...base, ...DubBox.withSample(base, kept.key, kept.name) } })
    return !!kept
  }

  /** The sound of a Sampler pad, as that pad plays it, kept on a slot of its own. */
  async setSlotPad(index: number, pad: number, name: string): Promise<boolean> {
    const sound = sampler.render(pad)
    return !!sound && this.setSlotFile(index, new File([toWav(sound)], name + '.wav', { type: 'audio/wav' }))
  }

  private sampleOnFire2(key: string, name: string): void {
    const p = this.state.fire2.patch
    this.putFire2({ name, patch: { ...p, ...DubBox.withSample(p, key, name) } })
  }

  /** What a patch changes to play a sample. Already on a sample: how it is set up stays, only the sound changes. */
  private static withSample(p: Patch, key: string, name: string): Partial<Patch> {
    if (p.voice === 'sample') return { sample: key, sampleName: name }
    return {
      voice: 'sample',
      sample: key,
      sampleName: name,
      pitch: 440,
      lfoDepth: 0,
      sweep: 0,
      attack: 0.003,
      release: 0.3,
      loop: false,
      reverse: false,
      start: 0,
      tone: 12000,
    }
  }

  // ───────────────────────── the DROP key ─────────────────────────

  private dropTimer = 0

  /**
   * DROP pressed with a drop on it: it plays through the Dub Box with its own settings (`dropFx`), so it has
   * the echo, spring, pitch and wobble of FIRE. It sounds over FIRE and the pads and never cuts them.
   * `gainDb` is the level the drop was given on its key.
   */
  playDrop(source: AudioBuffer, gainDb: number): void {
    mixer.resume()
    this.stopDrop()
    const amount = Math.pow(10, gainDb / 20)
    const copy = this.ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate)
    for (let c = 0; c < source.numberOfChannels; c++) {
      const from = source.getChannelData(c)
      const to = copy.getChannelData(c)
      for (let i = 0; i < from.length; i++) to[i] = from[i] * amount
    }
    this.samples.set(DROP_SAMPLE, copy)
    this.reversedCache.delete(DROP_SAMPLE)
    const p = this.state.dropFx
    this.stopSecond()
    this.lead = p
    this.holdEcho()
    this.applyEcho(p)
    const sound = this.sampleVoice({ ...p, sample: DROP_SAMPLE })
    if (!sound) return
    this.second = sound
    this.oneShotEnd = Math.max(this.oneShotEnd, sound.end)
    this.set({ dropPlaying: true })
    const wait = Math.max(0, sound.end - this.ctx.currentTime)
    this.dropTimer = window.setTimeout(() => {
      if (this.second === sound) this.second = null
      this.set({ dropPlaying: false })
      this.lead = null
      this.letEchoEnd()
    }, wait * 1000)
  }

  /** DROP pressed again while it plays, or Stop: the drop is cut short (a short fade), its echo rings out. */
  stopDrop(): void {
    window.clearTimeout(this.dropTimer)
    if (!this.state.dropPlaying) return
    this.second?.kill?.(this.ctx.currentTime)
    this.second = null
    this.lead = null
    this.set({ dropPlaying: false })
    this.letEchoEnd()
  }

  /** Changes to how the drop sounds (pitch, echo, spring…). */
  updateDropFx(change: Partial<Patch>): void {
    const dropFx = { ...DubBox.changed(this.state.dropFx, change), voice: 'sample' as const, loop: false, reverse: false, start: 0 }
    this.set({ dropFx })
    if (this.state.dropPlaying) this.applyEcho(dropFx)
    this.save()
  }

  resetDropFx(): void {
    this.updateDropFx({ ...DROP_FX })
  }

  // ───────────────────────── settings ─────────────────────────

  /** Changes to the sound itself; also heard on a voice that is sounding now. */
  updatePatch(change: Partial<Patch>): void {
    const patch = DubBox.changed(this.state.patch, change)
    const voiceChanged = patch.voice !== this.state.patch.voice
    this.set({ patch, preset: null })
    if (voiceChanged) this.release()
    this.applyPatch()
    this.save()
  }

  /** A patch with a change made to it, every number kept inside its limits. */
  private static changed(from: Patch, change: Partial<Patch>): Patch {
    const patch = { ...from, ...change }
    for (const key of Object.keys(PATCH_LIMITS) as (keyof typeof PATCH_LIMITS)[]) {
      patch[key] = clamp(patch[key], PATCH_LIMITS[key][0], PATCH_LIMITS[key][1])
    }
    if (!ECHO_BEATS.includes(patch.echoBeats)) patch.echoBeats = base.echoBeats
    if ('echoBeats' in change) delete patch.echoTime // the DJ picked a length in beats again
    return patch
  }

  // ───────────────────────── the sound being edited (Dub Box tab) ─────────────────────────
  // It is not FIRE's sound: a click in the bank, a knob or a sound type changes only this copy.

  /** The slot PLAY of the Builder sounds on: no pad, so FIRE and the pads leave it alone. */
  static readonly EDIT_SLOT = -1

  /** A bank sound into the Builder. FIRE keeps what it has. */
  editPreset(name: string): void {
    const found = name === SURPRISE_PRESET ? (this.state.surprise ? { name, patch: this.state.surprise } : undefined) : [...FACTORY, ...this.state.user].find((p) => p.name === name)
    if (!found) return
    this.stopEdit()
    this.set({ edit: { patch: { ...base, ...found.patch }, preset: found.name, basePreset: name === SURPRISE_PRESET ? this.state.edit.basePreset : found.name } })
    if (found.patch.sample) void this.ensureSample(found.patch.sample)
  }

  /** FIRE's sound into the Builder, to be shaped. */
  editFire(): void {
    const { patch, preset, basePreset } = this.state
    this.stopEdit()
    this.set({ edit: { patch: { ...patch }, preset, basePreset } })
  }

  /** A new sound of a type, from the plain siren (or nothing yet, for a sample), in the Builder. */
  editNew(voice: Voice): void {
    this.stopEdit()
    this.set({ edit: { patch: { ...FACTORY[0].patch, voice, seed: undefined, echoTime: undefined }, preset: null, basePreset: null } })
  }

  /** Changes to the sound in the Builder; heard at once if PLAY is held. */
  updateEdit(change: Partial<Patch>): void {
    const edit = this.state.edit
    const patch = DubBox.changed(edit.patch, change)
    if (patch.voice !== edit.patch.voice) this.stopEdit()
    this.set({ edit: { ...edit, patch, preset: null } })
    if (this.state.slotPlaying === DubBox.EDIT_SLOT) {
      this.applyEcho(patch)
      this.liveVoice(patch)
    }
  }

  /** PLAY of the Builder: the edited sound, with FIRE's hold / latch. FIRE and the pads are not touched. */
  playEdit(down: boolean): void {
    const playing = this.state.slotPlaying === DubBox.EDIT_SLOT
    if (this.state.mode === 'latch') {
      if (down) playing ? this.release() : this.trigger(this.state.edit.patch, DubBox.EDIT_SLOT)
    } else if (down) this.trigger(this.state.edit.patch, DubBox.EDIT_SLOT)
    else if (playing) this.release()
  }

  private stopEdit(): void {
    if (this.state.slotPlaying === DubBox.EDIT_SLOT) this.release()
  }

  /** The Builder's sound onto FIRE, tweaks and all. */
  sendToFire(): void {
    const { patch, preset, basePreset } = this.state.edit
    this.release()
    this.set({ patch: { ...patch }, preset, basePreset })
    if (patch.sample) void this.ensureSample(patch.sample)
    this.applyPatch()
    this.save()
  }

  /** The name the Builder's sound gets on a pad. */
  editName(): string {
    const { patch, preset, basePreset } = this.state.edit
    return preset ?? (patch.voice === 'sample' && patch.sampleName ? patch.sampleName : (basePreset ?? 'My sound'))
  }

  /** The Builder's sound onto a pad (0..15). */
  sendToPad(index: number): void {
    this.assignSlot(index, { name: this.editName(), patch: this.state.edit.patch })
  }

  /** RESET of the Builder: back to the bank sound it started from. */
  resetEdit(): void {
    const { basePreset } = this.state.edit
    if (basePreset) this.editPreset(basePreset)
  }

  /** MAKE: the Builder's sound as a new sound of the DJ's (FIRE untouched); returns the name it got. */
  saveEditCopy(base: string): string {
    const name = this.freeName(base)
    this.saveEdit(name)
    return name
  }

  /** The Builder's sound saved under a name (over a sound of the DJ's of that name: it keeps its place). */
  saveEdit(name: string): void {
    const clean = name.trim().slice(0, 30)
    if (!clean || clean === SURPRISE_PRESET || FACTORY.some((p) => p.name === clean)) return
    const entry = { name: clean, patch: this.state.edit.patch }
    const had = this.state.user.some((p) => p.name === clean)
    const user = had ? this.state.user.map((p) => (p.name === clean ? entry : p)) : [...this.state.user, entry]
    this.set({ user, edit: { ...this.state.edit, preset: clean, basePreset: clean } })
    this.save()
  }

  /** An audio file of the DJ's as the Builder's sound. */
  async loadEditFile(file: File): Promise<boolean> {
    const kept = await this.keepFile(file)
    if (kept) this.editSample(kept.key, kept.name)
    return !!kept
  }

  /** One of the app's effects as the Builder's sound. */
  async useEditSfx(id: string): Promise<void> {
    const key = 'sfx:' + id
    if (await this.ensureSample(key)) this.editSample(key, sfxLabel(id))
  }

  private editSample(key: string, name: string): void {
    this.stopEdit()
    this.updateEdit(DubBox.withSample(this.state.edit.patch, key, name))
  }

  usePreset(name: string): void {
    if (name === SURPRISE_PRESET) return this.useSurprise()
    const found = [...FACTORY, ...this.state.user].find((p) => p.name === name)
    if (!found) return
    this.release()
    this.set({ patch: { ...base, ...found.patch }, preset: found.name, basePreset: found.name })
    if (found.patch.sample) void this.ensureSample(found.patch.sample)
    this.applyPatch()
    this.save()
  }

  /** Back to the last SURPRISE sound (FIRE plays it again); the preset it came from stays the base. */
  useSurprise(): void {
    const p = this.state.surprise
    if (!p) return
    this.release()
    this.set({ patch: { ...base, ...p }, preset: SURPRISE_PRESET })
    if (p.sample) void this.ensureSample(p.sample)
    this.applyPatch()
    this.save()
  }

  /** Next / previous preset (factory first, then the DJ's own), for the controller. */
  stepPreset(dir: 1 | -1): void {
    const all = [...FACTORY, ...this.state.user]
    // After a tweak (or a surprise) the patch has no preset name: step from the one it came from,
    // not from the start of the list.
    const from = this.state.preset === SURPRISE_PRESET ? this.state.basePreset : this.state.preset ?? this.state.basePreset
    const at = all.findIndex((p) => p.name === from)
    this.usePreset(all[(at + dir + all.length) % all.length].name)
  }

  savePreset(name: string): void {
    const clean = name.trim().slice(0, 30)
    if (!clean || clean === SURPRISE_PRESET || FACTORY.some((p) => p.name === clean)) return
    const had = this.state.user.some((p) => p.name === clean)
    const entry = { name: clean, patch: this.state.patch }
    // A sound saved over keeps its place in the bank.
    const user = had ? this.state.user.map((p) => (p.name === clean ? entry : p)) : [...this.state.user, entry]
    this.set({ user, preset: clean, basePreset: clean })
    this.save()
  }

  /** `wanted`, or `wanted 2`, `wanted 3`… when another sound has it. */
  private freeName(wanted: string, own?: string): string {
    const taken = new Set([SURPRISE_PRESET, ...FACTORY.map((p) => p.name), ...this.state.user.map((p) => p.name).filter((n) => n !== own)])
    const clean = wanted.trim().slice(0, 30)
    if (!taken.has(clean)) return clean
    const stem = clean.replace(/ \d+$/, '').slice(0, 26)
    let n = 2
    while (taken.has(stem + ' ' + n)) n++
    return stem + ' ' + n
  }

  /** SAVE: what FIRE 1 has now, as a new sound of the DJ's; returns the name it got. */
  saveCopy(base: string): string {
    const name = this.freeName(base)
    this.savePreset(name)
    return name
  }

  /** A new name for a sound of the DJ's, followed by FIRE 1, FIRE 2 and the quick pads that have it. */
  renamePreset(from: string, to: string): void {
    if (!to.trim() || to.trim() === from || !this.state.user.some((p) => p.name === from)) return
    const name = this.freeName(to, from)
    const swap = <T extends { name: string }>(x: T): T => (x.name === from ? { ...x, name } : x)
    const { user, slots, fire2, preset, basePreset, edit } = this.state
    this.set({
      user: user.map(swap),
      slots: slots.map((x) => x && swap(x)),
      fire2: swap(fire2),
      preset: preset === from ? name : preset,
      basePreset: basePreset === from ? name : basePreset,
      edit: { ...edit, preset: edit.preset === from ? name : edit.preset, basePreset: edit.basePreset === from ? name : edit.basePreset },
    })
    this.save()
  }

  deletePreset(name: string): void {
    const { edit } = this.state
    this.set({
      user: this.state.user.filter((p) => p.name !== name),
      preset: this.state.preset === name ? null : this.state.preset,
      edit: edit.preset === name ? { ...edit, preset: null } : edit,
    })
    this.save()
  }

  /** Repor: back to the preset last chosen, undoing the tweaks. */
  resetToPreset(): void {
    if (this.state.basePreset) this.usePreset(this.state.basePreset)
  }

  /** Surpresa: a random variation of the current voice, inside ranges that sound musical. */
  surprise(): void {
    const p = this.state.patch
    const echo = {
      echo: between(0.25, 0.7),
      feedback: between(0.35, 0.8),
      echoBeats: pick([0.5, 0.75, 1]),
      echoTone: logBetween(1500, 5000),
      spring: between(0, 0.45),
    }
    const wobble = { lfoShape: pick(['sine', 'triangle', 'sawtooth', 'square', 'random'] as LfoShape[]), lfoRate: logBetween(0.2, 8) }
    const sweep = Math.random() < 0.5 ? 0 : (Math.random() < 0.5 ? -1 : 1) * between(5, 30)
    let change: Partial<Patch>
    if (p.voice === 'siren') {
      change = {
        wave: pick(['square', 'sawtooth', 'triangle'] as OscillatorType[]),
        pitch: logBetween(200, 1400),
        tone: logBetween(2000, 7000),
        lfoDepth: between(2, 14),
        sweep,
        sweepTime: logBetween(0.1, 1),
        ...wobble,
        ...echo,
      }
    } else if (p.voice === 'noise') {
      change = {
        color: pick(['white', 'pink', 'brown'] as NoiseColor[]),
        pitch: logBetween(100, 2500),
        resonance: between(0, 14),
        lfoDepth: between(0, 18),
        sweep: sweep * 1.5,
        sweepTime: logBetween(0.3, 2),
        attack: logBetween(0.01, 0.5),
        release: logBetween(0.3, 2),
        ...wobble,
        ...echo,
      }
    } else if (p.voice === 'spring') {
      change = { pitch: logBetween(800, 6000), resonance: between(0, 8), release: between(1, 3), ...echo }
    } else {
      change = {
        pitch: 440 * Math.pow(2, Math.round(between(-7, 7)) / 12),
        lfoDepth: Math.random() < 0.6 ? 0 : between(0.3, 3),
        reverse: Math.random() < 0.3,
        sweep: Math.random() < 0.7 ? 0 : pick([-12, 12]),
        sweepTime: logBetween(0.2, 1),
        ...wobble,
        ...echo,
      }
    }
    // A seed of its own: every press of FIRE plays exactly this take, wobble and noise included.
    this.updatePatch({ ...change, seed: undefined, echoTime: undefined })
    // Freeze the take the way it sounds now: the pitch after any follow-key snap, and the echo time
    // from the deck tempo of this moment; then a seed of its own for the random parts.
    const made = this.state.patch
    this.updatePatch({
      pitch: made.voice === 'siren' ? this.sirenPitch(made) : made.pitch,
      echoTime: this.echoSeconds(made),
      seed: Math.floor(Math.random() * 2 ** 31),
    })
    // Kept as the temporary preset "Last surprise": FIRE plays it, and the menu brings it back after
    // another preset was picked, until the next SURPRISE replaces it.
    this.set({ surprise: this.state.patch, preset: SURPRISE_PRESET })
    this.save()
  }

  /** Quick button: keep the current sound on it. */
  assignSlot(index: number, from?: { name: string; patch: Patch }): void {
    const slots = [...this.state.slots]
    const name = from?.name ?? this.state.preset ?? (this.state.patch.voice === 'sample' ? this.state.patch.sampleName : 'My sound')
    slots[index] = { name, patch: from?.patch ?? this.state.patch }
    this.set({ slots })
    this.save()
  }

  /** Quick button gets a preset by name (dragged onto it). */
  assignSlotPreset(index: number, name: string): void {
    const found = [...FACTORY, ...this.state.user].find((x) => x.name === renamed(name))
    if (found) this.assignSlot(index, found)
  }

  clearSlot(index: number): void {
    const slots = [...this.state.slots]
    slots[index] = null
    if (this.state.slotPlaying === index) this.release()
    this.unring(index)
    this.set({ slots })
    this.save()
  }

  /** FIRE 2 gets a preset by name (picked or dragged onto it), or, with no name, the sound FIRE has now. */
  setFire2(name?: string): void {
    let fire2: DubBoxState['fire2'] | undefined
    if (name === undefined) {
      const { patch, preset } = this.state
      fire2 = { name: preset ?? (patch.voice === 'sample' && patch.sampleName ? patch.sampleName : 'My sound'), patch }
    } else if (name === SURPRISE_PRESET) {
      fire2 = this.state.surprise ? { name, patch: { ...base, ...this.state.surprise } } : undefined
    } else {
      const found = [...FACTORY, ...this.state.user].find((x) => x.name === renamed(name))
      fire2 = found && { name: found.name, patch: { ...base, ...found.patch } }
    }
    if (fire2) this.putFire2(fire2)
  }

  /** Next / previous preset on FIRE 2 (factory first, then the DJ's own). */
  stepFire2(dir: 1 | -1): void {
    const all = [...FACTORY, ...this.state.user]
    const at = all.findIndex((p) => p.name === this.state.fire2.name)
    this.setFire2(all[at < 0 ? (dir > 0 ? 0 : all.length - 1) : (at + dir + all.length) % all.length].name)
  }

  private putFire2(fire2: DubBoxState['fire2']): void {
    this.releaseSecond()
    if (fire2.patch.sample) void this.ensureSample(fire2.patch.sample)
    this.set({ fire2 })
    this.save()
  }

  setLevel(v: number): void {
    this.set({ level: clamp(v, 0, 1) })
    this.applyChannel()
    this.save()
  }

  setFilter(v: number): void {
    this.set({ filter: clamp(v, -1, 1) })
    this.applyChannel()
    this.save()
  }

  /** CUE on or off. It only comes on with headphones to hear it in. */
  togglePfl(): void {
    if (!this.state.pfl && !needPhones()) return
    this.set({ pfl: !this.state.pfl })
    this.applyCue()
  }

  setCueMode(cueMode: CueMode): void {
    this.set({ cueMode })
    this.applyCue()
    this.save()
  }

  private applyCue(): void {
    const { pfl, cueMode } = this.state
    gate(this.toMaster, !(pfl && cueMode === 'only'))
    gate(this.pflSend, pfl)
  }

  setMode(mode: DubBoxState['mode']): void {
    if (this.state.playing) this.release()
    if (this.state.fire2Playing) this.releaseSecond()
    this.set({ mode })
    this.save()
  }

  /** The pads' own HOLD / LATCH (FIRE keeps its own, in the Dub Box tab). */
  setPadMode(padMode: DubBoxState['padMode']): void {
    if (this.state.slotPlaying !== null) this.release()
    this.set({ padMode })
    this.save()
  }

  setSampler(on: boolean): void {
    this.set({ sampler: on })
    this.nap.wake()
    sampler.route(on ? this.input : null)
    this.save()
  }

  setDecay(decay: DecayBars): void {
    this.set({ decay: decayBars(decay) })
    this.save()
  }

  setFollowKey(followKey: boolean): void {
    this.set({ followKey })
    this.save()
  }

  private applyChannel(): void {
    const now = this.ctx.currentTime
    this.level.gain.setTargetAtTime(this.state.level, now, 0.01)
    // Same feel as the deck filter: left = low-pass, right = high-pass, centre = off.
    const v = this.state.filter
    const f = this.chFilter
    if (Math.abs(v) < 0.04) f.type = 'allpass'
    else if (v < 0) {
      f.type = 'lowpass'
      f.frequency.setTargetAtTime(20000 * Math.pow(150 / 20000, -v), now, 0.02)
    } else {
      f.type = 'highpass'
      f.frequency.setTargetAtTime(20 * Math.pow(8000 / 20, v), now, 0.02)
    }
    f.Q.value = Math.abs(v) < 0.04 ? 1 : 4
  }

  private applyEcho(p: Patch): void {
    this.nap.wake()
    const now = this.ctx.currentTime
    if (!this.state.throwing) this.echoSend.gain.setTargetAtTime(p.echo, now, 0.02)
    this.echoPatch = p
    // A knob moved while the echo is ending does not bring it back.
    this.feedbackGain.gain.setTargetAtTime(this.tail === null ? p.feedback : Math.min(p.feedback, this.tail), now, 0.02)
    this.echoDark.frequency.setTargetAtTime(p.echoTone, now, 0.02)
    this.springGain.gain.setTargetAtTime(p.spring * 1.2, now, 0.02)
    this.retime(p)
  }

  private applyPatch(): void {
    this.lead = null // editing FIRE 1's sound: the echo follows it
    const p = this.state.patch
    this.applyEcho(p)
    // Live changes reach the sound that is playing only when it is FIRE's (not a quick button or the Builder's PLAY).
    if (this.state.slotPlaying !== null) return
    this.liveVoice(p)
  }

  /** A sound that is sounding follows the changes made to its patch. */
  private liveVoice(p: Patch): void {
    const now = this.ctx.currentTime
    const v = this.voice
    if (!v || v.kind !== p.voice) return
    v.tone.frequency.setTargetAtTime(p.tone, now, 0.02)
    v.lfoGain.gain.setTargetAtTime(p.lfoDepth * 100, now, 0.02)
    if (v.lfo instanceof OscillatorNode) v.lfo.frequency.setTargetAtTime(p.lfoRate, now, 0.02)
    if (v.osc) {
      v.osc.type = p.wave
      v.frequency.setTargetAtTime(this.sirenPitch(p), now, 0.02)
    } else if (v.kind === 'sample') v.frequency.setTargetAtTime(p.pitch / 440, now, 0.02)
    else v.frequency.setTargetAtTime(p.pitch, now, 0.02)
    if (v.filter) v.filter.Q.setTargetAtTime(p.resonance, now, 0.02)
  }

  /** The deck whose tempo the box follows: playing, the louder one. */
  private tempoDeck() {
    return decks
      .filter((d) => d.get().playing && d.get().bpm)
      .sort((a, b) => b.get().volume - a.get().volume)[0]
      ?.get()
  }

  /** The echo time a patch gets right now (seconds). */
  private echoSeconds(p: Patch): number {
    const s = this.tempoDeck()
    const beat = s?.bpm ? 60 / (s.bpm * s.rate) : 0.5
    return clamp(beat * p.echoBeats, 0.03, 5.9)
  }

  /** Echo time from the BPM of the deck that is playing (louder one wins), or 120 BPM. */
  private retime(p: Patch = this.lead ?? this.voice?.patch ?? this.state.patch): void {
    if (this.nap.asleep) return // set as it wakes up
    const s = this.tempoDeck()
    const beat = s?.bpm ? 60 / (s.bpm * s.rate) : 0.5
    const time = clamp(p.echoTime ?? beat * p.echoBeats, 0.03, 5.9)
    // A fixed time is set at once, so the take's repeats never bend while a deck's tempo moves.
    if (p.echoTime !== undefined) {
      if (Math.abs(this.delay.delayTime.value - time) > 0.0005) this.delay.delayTime.setValueAtTime(time, this.ctx.currentTime)
      return
    }
    if (Math.abs(this.delay.delayTime.value - time) > time * 0.02) this.delay.delayTime.setTargetAtTime(time, this.ctx.currentTime, 0.03)
  }

  private save(): void {
    const { patch, user, level, filter, mode, padMode, followKey, preset } = this.state
    localStorage.setItem(
      LS,
      JSON.stringify({
        patch,
        user,
        level,
        filter,
        mode,
        cueMode: this.state.cueMode,
        padMode,
        followKey,
        decay: this.state.decay,
        preset,
        surprise: this.state.surprise,
        sampler: this.state.sampler,
        slots: this.state.slots,
        fire2: this.state.fire2,
        basePreset: this.state.basePreset,
        dropFx: this.state.dropFx,
      }),
    )
  }
}

export const dubBox = new DubBox()
