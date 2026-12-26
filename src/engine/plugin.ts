import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { settings } from '../settings'
import { decks, trackLeft } from './deck'
import { STEMS, type Stem } from './stems'
import { airLevel, liveDeck } from './outboard'
import { ECHO_OVER, RUNAWAY_OVER, guardEcho } from './echoguard'
import { decaySeconds, discard, flatFilter, loopCeiling, narrowBand, ringOut } from './echoloop'
import { Nap, jump, unplug } from './nap'

/**
 * Plugin tab: two AUX buses. Each stem of each deck (vocal, instruments, bass, kick, hats) can be sent
 * into either one, after the deck's fader; each AUX runs one effect and returns into the master.
 * So a reverb can sit on the vocal only, or a flanger on the hats only, while the rest stays dry.
 */
export type AuxFx = 'reverb' | 'flanger' | 'delay' | 'phaser' | 'dubecho' | 'spring' | 'sweep' | 'plate' | 'none'

/** Echo times on the beat, in beats: 1/8, dotted 1/8 (the dub one), 1/4, dotted 1/4, 1/2, 3/4 of a bar. */
const DUB_BEATS = [0.5, 0.75, 1, 1.5, 2, 3]
const DUB_BEAT_NAMES = ['1/8', '1/8.', '1/4', '1/4.', '1/2', '3/4']
const DELAY_BEATS = [0.5, 1, 1.5, 2, 3, 4]
const DELAY_BEAT_NAMES = ['1/8', '1/4', '3/8', '1/2', '3/4', '1 bar']
const pick = (v: number, n: number) => Math.min(n - 1, Math.floor(v * n))

export const AUX_FX: { id: AuxFx; label: string; a: string; b: string; hint: string; fmtA?: (v: number) => string }[] = [
  {
    id: 'dubecho',
    label: 'Dub echo',
    a: 'TIME',
    b: 'FDBK',
    hint: "Tape echo the dub way: repeats that get darker and warmer, a little wow; past 3 o'clock it sings by itself, at a steady level (it rings out when both decks stop)",
    fmtA: (v) => DUB_BEAT_NAMES[pick(v, 6)],
  },
  { id: 'spring', label: 'Spring', a: 'DECAY', b: 'TONE', hint: 'Spring reverb: the boing of the tank, how long it rings and how bright' },
  { id: 'sweep', label: 'Sweep', a: 'RATE', b: 'RES', hint: 'A resonant filter that opens and closes by itself: how fast, how sharp' },
  { id: 'plate', label: 'Plate', a: 'SIZE', b: 'TONE', hint: 'Dense bright plate: snares and voices, short or long' },
  { id: 'reverb', label: 'Reverb', a: 'SIZE', b: 'TONE', hint: 'A room around the sound: size of the space, how bright it is' },
  {
    id: 'delay',
    label: 'Delay',
    a: 'TIME',
    b: 'FDBK',
    hint: 'Clean echo on the beat (1/8 to 1 bar) and how long it repeats',
    fmtA: (v) => DELAY_BEAT_NAMES[pick(v, 6)],
  },
  { id: 'flanger', label: 'Flanger', a: 'RATE', b: 'DEPTH', hint: 'The jet sweep: how fast and how deep' },
  { id: 'phaser', label: 'Phaser', a: 'RATE', b: 'DEPTH', hint: 'A swirling notch sweep: how fast and how deep' },
  { id: 'none', label: 'Empty slot', a: '—', b: '—', hint: 'No effect: this AUX is free (its sends go nowhere)' },
]

/** The tempo on air, as seconds per beat (half a second when unknown). */
function beatSeconds(): number {
  const live = liveDeck()?.get()
  return live?.bpm ? 60 / (live.bpm * (live.rate || 1)) : 0.5
}

export interface AuxState {
  /** Off at once: what was ringing in the effect is thrown away. Only the DJ (or PANIC) changes this; scenes keep it. */
  bypass?: boolean
  fx: AuxFx
  a: number // 0..1, the effect's first knob
  b: number // 0..1, its second knob
  ret: number // 0..1, return level into the master
}

/**
 * FX ALL: the AUX one channel's fader works together. `shape` is each send as a part of the loudest in
 * the group: moving the fader keeps those parts, so the balance set on the knobs comes back with it.
 */
export interface FxLink {
  on: boolean[]
  shape: number[]
}

export interface PluginState {
  /** link[deck][stem] */
  link: Record<'A' | 'B', Record<Stem, FxLink>>
  aux: AuxState[]
  /** send[aux][deck][stem], 0..1 */
  send: Record<'A' | 'B', Record<Stem, number>>[]
  /** The dub scene on now (lit), or null. Pressing it again takes it off. */
  scene: DubSceneId | null
  /** The desk as it was before the scene went on: what taking the scene off goes back to. */
  sceneBase: { aux: AuxState[]; send: PluginState['send'] } | null
}

export type DubSceneId = 'tubby' | 'skank' | 'space' | 'dry'

/**
 * Ready-made dub setups for the two AUX: the effects and the sends (the same on both decks).
 * DRY keeps the effects and closes every send.
 */
export const DUB_SCENES: {
  id: DubSceneId
  label: string
  hint: string
  aux?: Partial<AuxState>[]
  send: Partial<Record<Stem, number>>[]
}[] = [
  {
    id: 'tubby',
    label: 'TUBBY',
    hint: 'The classic: dotted-1/8 tape echo on the voice, spring on the hats and a touch of the skank',
    aux: [
      { fx: 'dubecho', a: 0.2, b: 0.55, ret: 0.8 },
      { fx: 'spring', a: 0.45, b: 0.45, ret: 0.7 },
    ],
    send: [{ vocal: 0.55, backing: 0.55 }, { hat: 0.5, instr: 0.2 }],
  },
  {
    id: 'skank',
    label: 'SKANK ECHO',
    hint: 'Quarter-note echo on the instruments (the off-beat chops), a small plate on the voice',
    aux: [
      { fx: 'dubecho', a: 0.4, b: 0.45, ret: 0.75 },
      { fx: 'plate', a: 0.25, b: 0.6, ret: 0.6 },
    ],
    send: [{ instr: 0.65 }, { vocal: 0.3, backing: 0.3 }],
  },
  {
    id: 'space',
    label: 'SPACE',
    hint: 'Wide and floating: long plate on voice and instruments, a slow filter sweep on the hats',
    aux: [
      { fx: 'plate', a: 0.75, b: 0.55, ret: 0.7 },
      { fx: 'sweep', a: 0.3, b: 0.6, ret: 0.65 },
    ],
    send: [{ vocal: 0.45, backing: 0.45, instr: 0.3 }, { hat: 0.7 }],
  },
  { id: 'dry', label: 'DRY', hint: 'Every send closed; the effects stay as they are', send: [{}, {}] },
]

const LS = 'vx_plugin'
const zero = (): Record<Stem, number> => Object.fromEntries(STEMS.map((s) => [s, 0])) as Record<Stem, number>

const noLink = (): FxLink => ({ on: DEFAULT_AUX.map(() => false), shape: DEFAULT_AUX.map(() => 1) })

function restoreLink(saved: PluginState['link'] | undefined): PluginState['link'] {
  const deck = (d: 'A' | 'B') =>
    Object.fromEntries(
      STEMS.map((st) => {
        const x = saved?.[d]?.[st]
        const clean = noLink()
        return [st, { on: clean.on.map((_, i) => !!x?.on?.[i]), shape: clean.shape.map((v, i) => clamp(x?.shape?.[i] ?? v, 0, 1)) }]
      }),
    ) as Record<Stem, FxLink>
  return { A: deck('A'), B: deck('B') }
}

/** The loudest send of a channel's group (what its FX ALL fader shows); 0 with nothing in the group. */
export const linkTop = (link: FxLink, send: (i: number) => number): number => link.on.reduce((top, on, i) => (on ? Math.max(top, send(i)) : top), 0)

/**
 * The AUX a channel's FX ALL fader works: those picked on its numbers. With none picked yet, every AUX
 * the channel already sends to, else `fallback` (the one shown between the decks), so a fader never
 * moves without doing anything.
 */
export function faderGroup(link: FxLink, send: (i: number) => number, fallback: number): boolean[] {
  if (link.on.some(Boolean)) return link.on
  const fed = link.on.map((_, i) => send(i) > 0)
  return fed.some(Boolean) ? fed : link.on.map((_, i) => i === fallback)
}

/** The parts read again from the sends as they are; with the whole group at zero they stay as given. */
function shaped(link: FxLink, send: (i: number) => number, whenSilent: number[]): FxLink {
  const top = linkTop(link, send)
  return { on: link.on, shape: top > 0 ? link.shape.map((v, i) => (link.on[i] ? send(i) / top : v)) : whenSilent }
}

function saved(): Partial<PluginState> {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

const DEFAULT_AUX: AuxState[] = [
  { fx: 'reverb', a: 0.5, b: 0.5, ret: 0.7 },
  { fx: 'flanger', a: 0.3, b: 0.6, ret: 0.7 },
  { fx: 'dubecho', a: 0.2, b: 0.5, ret: 0.7 },
  { fx: 'delay', a: 0.3, b: 0.4, ret: 0.7 },
]

/** What is inside one AUX right now: made for one effect, thrown away whole (with everything ringing in it). */
interface Unit {
  fx: AuxFx
  input: GainNode
  output: GainNode
  nodes: AudioNode[]
  lfo: OscillatorNode | null
  set: (s: AuxState) => void
  nap: Nap
  snap?: () => void // the echo's time set at once: waking up, there is no sound in it to bend
  narrow?: boolean // a runaway dub echo that has filtered itself down
}

/** Whether any deck is playing: an echo that can run away only does so while there is music. */
const playing = (): boolean => decks.some((d) => d.get().playing)

/**
 * One AUX: in ─► effect ─► return ─► effects ceiling ─► master. The effect is built when it is needed
 * and thrown away when its type changes or on bypass.
 */
class Aux {
  readonly input: GainNode
  readonly ret: GainNode
  private unit: Unit | null = null
  private last: AuxState | null = null

  constructor(
    private ctx: AudioContext,
    /** Whether any send into this AUX is open. */
    private fed: () => boolean,
  ) {
    this.input = ctx.createGain()
    this.ret = ctx.createGain()
    // Echoes and delays are held near the music; the other effects go straight through.
    guardEcho(ctx, this.ret, mixer.fxReturn, {
      music: airLevel,
      scale: () => mixer.fxReturn.gain.value,
      over: () => (this.unit?.fx === 'dubecho' || this.unit?.fx === 'delay' ? (this.unit.narrow ? RUNAWAY_OVER : ECHO_OVER) : null),
    })
    // A silent way out that is always there: the sends keep being computed while the AUX is empty or
    // bypassed, so the desk can show what the AI is doing to them.
    const mute = ctx.createGain()
    mute.gain.value = 0
    this.input.connect(mute).connect(mixer.fxReturn)
  }

  /** A send is opening: the effect runs from this moment. */
  wake(): void {
    this.unit?.nap.wake()
  }

  /** What follows the tempo and the decks: a sleeping effect catches up when it wakes. */
  follow(s: AuxState): void {
    this.last = s
    if (this.unit && !this.unit.nap.asleep) this.unit.set(s)
  }

  apply(s: AuxState): void {
    this.last = s
    // Bypass (and an empty slot): nothing inside. Cut at once, delay lines, loops and tails included.
    if (s.bypass || s.fx === 'none') return this.drop()
    if (this.unit?.fx !== s.fx) {
      this.drop()
      this.unit = this.build(s.fx)
    }
    this.unit.nap.wake()
    this.unit.set(s)
    this.ret.gain.setTargetAtTime(s.ret, this.ctx.currentTime, 0.02)
  }

  private drop(): void {
    const u = this.unit
    if (!u) return
    this.unit = null
    u.nap.end()
    if (!u.nap.asleep) unplug([this.input, u.input])
    discard(this.ctx, [u.output], [u.input, ...u.nodes], u.lfo ? [u.lfo] : [])
  }

  private build(fx: AuxFx): Unit {
    const ctx = this.ctx
    const input = ctx.createGain()
    const output = ctx.createGain()
    const to = (p: AudioParam, v: number) => p.setTargetAtTime(v, ctx.currentTime, 0.03)
    const nap = new Nap(ctx, {
      feeds: [[this.input, input]],
      outs: [[output, this.ret]],
      busy: this.fed,
      drain: 7, // the longest tail (5 s) and echo time (4 s)
      probe: output,
      onWake: () => {
        unit.snap?.()
        if (this.last) unit.set(this.last)
      },
    })
    const unit: Unit = { fx, input, output, nap, nodes: [], lfo: null, set: () => undefined }
    if (fx === 'reverb') {
      const conv = ctx.createConvolver()
      const tone = ctx.createBiquadFilter()
      tone.type = 'lowpass'
      input.connect(conv).connect(tone).connect(output)
      unit.nodes = [conv, tone]
      let size = -1
      unit.set = (s) => {
        const want = Math.round((0.6 + s.a * 4.4) * 10) / 10 // 0.6..5 s tail
        if (want !== size) {
          size = want
          conv.buffer = impulse(ctx, want)
        }
        to(tone.frequency, 1500 * Math.pow(12000 / 1500, s.b))
      }
    } else if (fx === 'flanger' || fx === 'phaser') {
      const lfo = ctx.createOscillator()
      const depth = ctx.createGain()
      lfo.connect(depth)
      lfo.start()
      unit.lfo = lfo
      if (fx === 'flanger') {
        const delay = ctx.createDelay(0.03)
        delay.delayTime.value = 0.004
        const fb = ctx.createGain()
        fb.gain.value = 0.5
        depth.connect(delay.delayTime)
        // Wet only: just the moving delay comes back. The deck's own dry sound on the master meets it
        // there, and the two together make the sweeping comb (no doubled dry stem).
        input.connect(delay).connect(output)
        delay.connect(fb).connect(delay)
        unit.nodes = [delay, fb, depth]
        unit.set = (s) => {
          to(lfo.frequency, 0.05 * Math.pow(4 / 0.05, s.a))
          to(depth.gain, 0.0005 + s.b * 0.0035)
        }
      } else {
        const stages = [0, 1, 2, 3, 4, 5].map(() => {
          const f = ctx.createBiquadFilter()
          f.type = 'allpass'
          f.frequency.value = 800
          f.Q.value = 0.7
          depth.connect(f.frequency)
          return f
        })
        let node: AudioNode = input
        for (const f of stages) node = node.connect(f)
        node.connect(output) // wet only: the notches appear against the dry sound already on the master
        unit.nodes = [...stages, depth]
        unit.set = (s) => {
          to(lfo.frequency, 0.05 * Math.pow(3 / 0.05, s.a))
          to(depth.gain, 100 + s.b * 700)
        }
      }
    } else if (fx === 'dubecho') {
      // input ─► delay ─► return; the repeats go round through a band (no mud, no fizz), the feedback
      // and a tape-like ceiling; a slow wobble on the time is the tape's wow. The filters never lift
      // and the ceiling is unity for quiet repeats, so the loop's gain is exactly what FDBK says.
      const delay = ctx.createDelay(4)
      const hp = flatFilter(ctx, 'highpass', 280)
      const lp = flatFilter(ctx, 'lowpass', 2600)
      const fb = ctx.createGain()
      fb.gain.value = 0
      const tape = loopCeiling(ctx, 0.6)
      const lfo = ctx.createOscillator()
      const wow = ctx.createGain()
      lfo.frequency.value = 0.55
      wow.gain.value = 0.0012
      lfo.connect(wow).connect(delay.delayTime)
      lfo.start()
      unit.lfo = lfo
      input.connect(delay).connect(output)
      delay.connect(hp).connect(lp).connect(fb).connect(tape).connect(delay)
      unit.nodes = [delay, hp, lp, fb, tape, wow]
      const time = (a: number) => Math.min(3.9, beatSeconds() * DUB_BEATS[pick(a, 6)])
      delay.delayTime.value = Math.min(3.9, beatSeconds() * DUB_BEATS[1])
      unit.snap = () => this.last && jump(delay.delayTime, time(this.last.a), ctx)
      let since: number | null = null // since when it has been feeding on itself
      unit.set = (s) => {
        to(delay.delayTime, time(s.a))
        // Unity at about 3 o'clock; at the top each pass gives 1.2, which the ceiling holds steady.
        const feedback = ringOut(s.b * 1.2, playing())
        const now = ctx.currentTime
        if (feedback < 1) since = null
        else since ??= now
        // After two bars of singing it filters itself down to a middle band.
        unit.narrow = since !== null && now - since >= decaySeconds(2, beatSeconds())
        const band = unit.narrow ? narrowBand(280, 2600) : { highpass: 280, lowpass: 2600, makeup: 1 }
        const glide = unit.narrow ? beatSeconds() * 2.4 : 0.1
        hp.frequency.setTargetAtTime(band.highpass, now, glide)
        lp.frequency.setTargetAtTime(band.lowpass, now, glide)
        fb.gain.setTargetAtTime(feedback * band.makeup, now, unit.narrow ? glide : 0.03)
      }
    } else if (fx === 'spring' || fx === 'plate') {
      const pre = ctx.createDelay(0.1)
      pre.delayTime.value = fx === 'plate' ? 0.018 : 0.004
      const conv = ctx.createConvolver()
      const tone = ctx.createBiquadFilter()
      tone.type = 'lowpass'
      const low = ctx.createBiquadFilter()
      low.type = 'highpass'
      low.frequency.value = fx === 'spring' ? 220 : 160 // reverb on the bass is mud
      input.connect(low).connect(pre).connect(conv).connect(tone).connect(output)
      unit.nodes = [pre, conv, tone, low]
      let size = -1
      unit.set = (s) => {
        const want = Math.round((fx === 'spring' ? 1 + s.a * 3 : 0.7 + s.a * 2.6) * 10) / 10
        if (want !== size) {
          size = want
          conv.buffer = fx === 'spring' ? springImpulse(ctx, want) : plateImpulse(ctx, want)
        }
        to(tone.frequency, 1800 * Math.pow(14000 / 1800, s.b))
      }
    } else if (fx === 'sweep') {
      // A resonant low-pass whose cutoff rides an LFO, in cents (so it sweeps evenly by ear).
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 900
      const lfo = ctx.createOscillator()
      const depth = ctx.createGain()
      depth.gain.value = 2600 // ± a little over two octaves
      lfo.type = 'triangle'
      lfo.connect(depth).connect(lp.detune)
      lfo.start()
      unit.lfo = lfo
      input.connect(lp).connect(output)
      unit.nodes = [lp, depth]
      unit.set = (s) => {
        to(lfo.frequency, 0.04 * Math.pow(2 / 0.04, s.a))
        to(lp.Q, 0.7 + s.b * 16)
      }
    } else {
      const delay = ctx.createDelay(4)
      const dark = flatFilter(ctx, 'lowpass', 4000)
      const fb = ctx.createGain()
      fb.gain.value = 0
      const tape = loopCeiling(ctx, 0.9)
      input.connect(delay).connect(output)
      delay.connect(dark).connect(fb).connect(tape).connect(delay)
      unit.nodes = [delay, dark, fb, tape]
      const time = (a: number) => Math.min(3.9, beatSeconds() * DELAY_BEATS[pick(a, 6)])
      delay.delayTime.value = Math.min(3.9, beatSeconds() * DELAY_BEATS[1])
      unit.snap = () => this.last && jump(delay.delayTime, time(this.last.a), ctx)
      unit.set = (s) => {
        // TIME: 1/8, 1/4, 3/8, 1/2, 3/4, 1 bar of the music on air (half a second a beat when unknown).
        to(delay.delayTime, time(s.a))
        to(fb.gain, ringOut(s.b * 0.85, playing()))
      }
    }
    return unit
  }
}

/**
 * A spring tank: the hit comes back again and again (each trip along the spring, ~33 ms), each time
 * smeared into a falling chirp (the spring's dispersion: highs arrive first), with a metallic ring.
 */
function springImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const rate = ctx.sampleRate
  const n = Math.round(rate * seconds)
  const buf = ctx.createBuffer(2, n, rate)
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c)
    const trip = (0.031 + c * 0.004) * rate // the two springs differ a little: stereo
    for (let k = 0; k * trip < n; k++) {
      const start = Math.round(k * trip)
      const amp = Math.pow(0.72, k) * (k % 2 ? -1 : 1)
      const len = Math.min(n - start, Math.round(0.028 * rate))
      let phase = 0
      for (let i = 0; i < len; i++) {
        const t = i / len
        phase += (2 * Math.PI * (3200 * Math.pow(180 / 3200, t))) / rate // chirp down
        d[start + i] += amp * Math.sin(phase) * (1 - t) * 0.6
      }
    }
    // The tank's ring and hiss under it, fading with the tail.
    for (let i = 0; i < n; i++) {
      const env = Math.pow(1 - i / n, 2.6)
      d[i] += (Math.random() * 2 - 1) * 0.12 * env + Math.sin((2 * Math.PI * 1850 * i) / rate) * 0.05 * env
    }
  }
  return buf
}

/** A plate: dense and bright from the first instant, smooth, darker as it fades. */
function plateImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const n = Math.round(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, n, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c)
    let low = 0
    for (let i = 0; i < n; i++) {
      const t = i / n
      low += (Math.random() * 2 - 1 - low) * (0.9 - 0.55 * t)
      d[i] = low * Math.exp(-5 * t)
    }
  }
  return buf
}

/** A plate-like tail: decaying noise, a little darker as it fades. */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const n = Math.round(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, n, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c)
    let low = 0
    for (let i = 0; i < n; i++) {
      const t = i / n
      low += (Math.random() * 2 - 1 - low) * (0.6 - 0.45 * t)
      d[i] = low * Math.pow(1 - t, 2.2)
    }
  }
  return buf
}

class Plugin extends Store<PluginState> {
  private units: Aux[]

  /** Where a send into AUX i goes in (JAM sources routed to the master send here). */
  auxInput(i: number): AudioNode {
    return this.units[i].input
  }

  /** Who else sends into AUX i now (the JAM modules). */
  readonly auxUsers = new Set<(i: number) => boolean>()

  /** A send into AUX i is opening from outside the desk. */
  wakeAux(i: number): void {
    this.units[i].wake()
  }

  /** Whether a deck has any send into AUX i open: by its knob, or by a move of the AI's. */
  private fed(i: number, deck: 'A' | 'B'): boolean {
    const now = mixer.ctx.currentTime
    return STEMS.some((st) => this.state.send[i][deck][st] > 0 || (this.rides.get(rideKey(i, deck, st)) ?? 0) > now)
  }

  constructor() {
    const s = saved()
    // AUX 4 first came out empty: a desk saved then gets the Delay once (an empty slot picked later stays).
    let migrate = false
    try {
      migrate = !localStorage.getItem(LS + '_aux4_delay') && s.aux?.[3]?.fx === 'none'
      localStorage.setItem(LS + '_aux4_delay', '1')
    } catch {
      /* not remembered */
    }
    const aux = DEFAULT_AUX.map((d, i) => {
      const x = migrate && i === 3 ? undefined : s.aux?.[i]
      return {
        fx: AUX_FX.some((f) => f.id === x?.fx) ? (x!.fx as AuxFx) : d.fx,
        a: clamp(x?.a ?? d.a, 0, 1),
        b: clamp(x?.b ?? d.b, 0, 1),
        ret: clamp(x?.ret ?? d.ret, 0, 1),
        bypass: !!x?.bypass,
      }
    })
    const send = DEFAULT_AUX.map((_, i) => ({
      A: { ...zero(), ...(s.send?.[i]?.A ?? {}) },
      B: { ...zero(), ...(s.send?.[i]?.B ?? {}) },
    }))
    const base = s.sceneBase
    const baseOk = !!base && Array.isArray(base.aux) && base.aux.length >= 2 && Array.isArray(base.send) && base.send.length >= 2
    const scene = baseOk && DUB_SCENES.some((x) => x.id === s.scene) ? (s.scene as DubSceneId) : null
    // A desk saved with fewer AUX (before AUX 3 and 4) gets the missing ones as they come.
    const fullBase = scene
      ? {
          aux: aux.map((a, i) => ({ ...a, ...(base!.aux[i] ?? {}) })),
          send: send.map((x, i) => ({ A: { ...x.A, ...(base!.send[i]?.A ?? {}) }, B: { ...x.B, ...(base!.send[i]?.B ?? {}) } })),
        }
      : null
    super({ aux, send, scene, sceneBase: fullBase, link: restoreLink(s.link) })
    this.units = aux.map((_, i) => new Aux(mixer.ctx, () => this.fed(i, 'A') || this.fed(i, 'B') || [...this.auxUsers].some((uses) => uses(i))))
    for (const d of decks) d.tapUsers.add(() => this.units.some((_, i) => this.fed(i, d.name as 'A' | 'B')))
    trackLeft.add((deck) => this.trackLeft(deck))
    decks.forEach((d) => d.auxPost.forEach((post, i) => post.connect(this.units[i].input)))
    decks.forEach((d) => d.liveAux.forEach((post, i) => post.connect(this.units[i].input)))
    this.units.forEach((u, i) => u.apply(aux[i]))
    this.pushSends()
    if (migrate) this.persist() // the Delay on AUX 4 is kept from now on
    // A synced delay follows the tempo of what is on air; a runaway dub echo is watched here too.
    window.setInterval(() => this.applyEchoes(), 500)
    // The last deck stopping (or the first one starting) changes how much the echoes may repeat.
    let was = playing()
    decks.forEach((d) =>
      d.subscribe(() => {
        const now = playing()
        if (now === was) return
        was = now
        this.applyEchoes()
      }),
    )
  }

  private applyEchoes(): void {
    this.state.aux.forEach((a, i) => (a.fx === 'delay' || a.fx === 'dubecho') && this.units[i].follow(a))
  }

  private persist(): void {
    try {
      localStorage.setItem(LS, JSON.stringify(this.state))
    } catch {
      /* not remembered */
    }
  }

  updateAux(i: number, change: Partial<AuxState>): void {
    const aux = this.state.aux.map((a, k) => (k === i ? { ...a, ...change } : a))
    this.set({ aux })
    this.units[i].apply(aux[i])
    this.persist()
  }

  setSend(i: number, deck: 'A' | 'B', stem: Stem, v: number): void {
    const send = this.state.send.map((x, k) => (k === i ? { ...x, [deck]: { ...x[deck], [stem]: clamp(v, 0, 1) } } : x))
    // A knob moved by hand sets the balance the FX ALL fader keeps from here on.
    const link = this.state.link[deck][stem]
    this.set({ send, link: link.on[i] ? this.withLink(deck, stem, shaped(link, (k) => send[k][deck][stem], link.shape.map(() => 1))) : this.state.link })
    // The hand on the knob takes that send: a move the AI had on it (and its way back) is dropped.
    this.pushSend(i, deck, stem)
    this.persist()
  }

  private withLink(deck: 'A' | 'B', stem: Stem, link: FxLink): PluginState['link'] {
    return { ...this.state.link, [deck]: { ...this.state.link[deck], [stem]: link } }
  }

  /** Every channel's balance read again, after the sends changed all at once (a scene, CLEAR SENDS). */
  private reshapeAll(send: PluginState['send']): PluginState['link'] {
    const deck = (d: 'A' | 'B') =>
      Object.fromEntries(STEMS.map((st) => [st, shaped(this.state.link[d][st], (i) => send[i][d][st], this.state.link[d][st].shape.map(() => 1))])) as Record<Stem, FxLink>
    return { A: deck('A'), B: deck('B') }
  }

  /** FX ALL: puts an AUX in (or out of) a channel's group. The sound does not change. */
  toggleLink(i: number, deck: 'A' | 'B', stem: Stem): void {
    const was = this.state.link[deck][stem]
    const next: FxLink = { on: was.on.map((v, k) => (k === i ? !v : v)), shape: was.shape.map((v, k) => (k === i ? 1 : v)) }
    this.set({ link: this.withLink(deck, stem, shaped(next, (k) => this.state.send[k][deck][stem], next.shape)) })
    this.persist()
  }

  /** FX ALL: the channel's fader. Moves every send of its group to `v` times its part. */
  setFader(deck: 'A' | 'B', stem: Stem, v: number, fallback = 0): void {
    let link = this.state.link[deck][stem]
    if (!link.on.some(Boolean)) {
      // The first move picks the group, and lights its numbers.
      const now = (i: number) => this.state.send[i][deck][stem]
      link = shaped({ on: faderGroup(link, now, fallback), shape: link.shape.map(() => 1) }, now, link.shape.map(() => 1))
      this.set({ link: this.withLink(deck, stem, link) })
    }
    const value = clamp(v, 0, 1)
    const send = this.state.send.map((x, i) => (link.on[i] ? { ...x, [deck]: { ...x[deck], [stem]: value * link.shape[i] } } : x))
    this.set({ send })
    link.on.forEach((on, i) => on && this.pushSend(i, deck, stem))
    this.persist()
  }

  /**
   * A ready-made dub setup: both AUX effects and every send at once (see DUB_SCENES). It toggles: the lit
   * scene pressed again goes back to the desk exactly as it was before the first scene went on; another
   * scene switches over and keeps that same way back. Knob moves while a scene is on are part of the scene.
   */
  applyScene(id: DubSceneId): void {
    if (this.state.scene === id) return this.sceneOff()
    const scene = DUB_SCENES.find((x) => x.id === id)
    if (!scene) return
    const base = this.state.sceneBase ?? { aux: this.state.aux.map((a) => ({ ...a })), send: structuredClone(this.state.send) }
    const aux = this.keepBypass(scene.aux ? base.aux.map((a, i) => ({ ...a, ...(scene.aux![i] ?? {}) })) : this.state.aux)
    const send = this.state.send.map((_, i) => {
      const both = { ...zero(), ...(scene.send[i] ?? {}) }
      return { A: { ...both }, B: { ...both } }
    })
    this.set({ aux, send, scene: id, sceneBase: base, link: this.reshapeAll(send) })
    aux.forEach((a, i) => this.units[i].apply(a))
    this.pushSends()
    this.persist()
  }

  /** The scene off: back to the desk from before it (sends and returns glide there, no click). */
  sceneOff(): void {
    const base = this.state.sceneBase
    if (!base) return void (this.state.scene && this.set({ scene: null }))
    const aux = this.keepBypass(base.aux)
    this.set({ aux, send: base.send, scene: null, sceneBase: null, link: this.reshapeAll(base.send) })
    aux.forEach((a, i) => this.units[i].apply(a))
    this.pushSends()
    this.persist()
  }

  /** A scene never lifts (or puts on) a bypass: that is the DJ's, and PANIC's. */
  private keepBypass(aux: AuxState[]): AuxState[] {
    return aux.map((a, i) => ({ ...a, bypass: this.state.aux[i].bypass }))
  }

  /**
   * PANIC: all four AUX on bypass, so their delay lines and tails are thrown away and nothing reaches
   * them until the DJ brings each one back with BYP. The scene comes off; effects and sends stay.
   */
  panic(): void {
    const aux = this.state.aux.map((a) => ({ ...a, bypass: true }))
    this.set({ aux })
    aux.forEach((a, i) => this.units[i].apply(a))
    this.sceneOff()
    this.pushSends()
    this.persist()
  }

  /**
   * A move on one send, on top of what the knob says (the AI dub pads ride the desk with this): from
   * `at` seconds from now, up to `level` in `attack`, held `hold`, back to the knob's value in `release`.
   */
  ride(i: number, deck: 'A' | 'B', stem: Stem, level: number, o: { at?: number; attack?: number; hold: number; release?: number }): void {
    const d = decks.find((x) => x.name === deck)
    if (!d) return
    d.openTaps()
    this.units[i].wake()
    const g = d.auxSend[i][stem].gain
    const start = mixer.ctx.currentTime + Math.max(0, o.at ?? 0)
    const base = this.state.send[i][deck][stem]
    const attack = o.attack ?? 0.01
    const release = o.release ?? 0.2
    g.cancelScheduledValues(start)
    g.setTargetAtTime(Math.max(base, level), start, attack / 3)
    g.setTargetAtTime(base, start + attack + o.hold, release / 3)
    this.rides.set(rideKey(i, deck, stem), start + attack + o.hold + release * 2)
  }

  /** Sends the AI has a move on, and until when (audio clock). */
  private rides = new Map<string, number>()

  /** What a send really is right now, as the audio engine has it: the AI's move while one is on, else the knob. */
  sendNow(i: number, deck: 'A' | 'B', stem: Stem): number {
    const knob = this.state.send[i][deck][stem]
    const key = rideKey(i, deck, stem)
    const until = this.rides.get(key)
    if (until === undefined) return knob
    if (mixer.ctx.currentTime > until) {
      this.rides.delete(key)
      return knob
    }
    return decks.find((d) => d.name === deck)!.auxSend[i][stem].gain.value
  }

  /** Every send back to what its knob says (after the AI pads stop). */
  settle(): void {
    this.pushSends()
  }

  /** A new track on a deck: the sends made for the last one close. */
  private trackLeft(deck: 'A' | 'B'): void {
    if (!settings.get().cleanSends || !this.state.send.some((x) => STEMS.some((st) => x[deck][st] > 0))) return
    const send = this.state.send.map((x) => ({ ...x, [deck]: zero() }))
    this.set({ send, link: this.reshapeAll(send) })
    send.forEach((_, i) => STEMS.forEach((st) => this.pushSend(i, deck, st)))
    this.persist()
  }

  /** Every send of one AUX back to zero. */
  clearSends(i: number): void {
    const send = this.state.send.map((x, k) => (k === i ? { A: zero(), B: zero() } : x))
    this.set({ send, link: this.reshapeAll(send) })
    this.pushSends()
    this.persist()
  }

  private pushSend(i: number, deck: 'A' | 'B', stem: Stem): void {
    const d = decks.find((x) => x.name === deck)
    if (!d) return
    if (this.state.send[i][deck][stem] > 0) {
      d.openTaps()
      this.units[i].wake()
    }
    const now = mixer.ctx.currentTime
    const g = d.auxSend[i][stem].gain
    g.cancelScheduledValues(now)
    g.setTargetAtTime(this.state.send[i][deck][stem], now, 0.02)
    this.rides.delete(rideKey(i, deck, stem))
  }

  private pushSends(): void {
    this.state.send.forEach((_, i) => {
      for (const deck of ['A', 'B'] as const) for (const stem of STEMS) this.pushSend(i, deck, stem)
    })
  }
}

const rideKey = (i: number, deck: 'A' | 'B', stem: Stem): string => i + deck + stem

export const plugin = new Plugin()
