/**
 * One effect slot per deck, placed after the EQ / filter and before the channel fader.
 * All four effects are wired in parallel with the dry signal; only the selected one gets any level.
 */
import { dubSettings, type DubSettings } from './dub'
import { ECHO_OVER, guardEcho, musicLevel } from './echoguard'
import { Nap } from './nap'
import { discard, loopCeiling, decaySeconds, letGoFeedback } from './echoloop'

export const FX = ['echo', 'reverb', 'flanger', 'wah'] as const
export type FxType = (typeof FX)[number]

/** Decaying noise: a simple, dense room tail. */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds)
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3)
  }
  return buffer
}

/** Everything in the slot that can hold sound; PANIC throws one away and makes a new one. */
interface Inside {
  tap: GainNode
  outputs: GainNode[]
  nodes: AudioNode[]
  oscillators: OscillatorNode[]
  echoDelay: DelayNode
  dubSend: GainNode
  dubThin: BiquadFilterNode
  dubDelay: DelayNode
  dubFeedback: GainNode
  dubDark: BiquadFilterNode
  dubReturn: GainNode
  dubSpring: GainNode
  dubWobble: GainNode
  naps: { reverb: Nap; flanger: Nap; wah: Nap; dub: Nap }
}

export class FxUnit {
  readonly input: GainNode
  readonly output: GainNode
  private dry: GainNode
  private wet: Record<FxType, GainNode>
  private dryKill: GainNode
  private dubHeld = false
  private inside: Inside
  private type: FxType = 'echo' // the effect chosen: always running, so it comes in with the music already in it
  private dubBus: GainNode // the DUB echo and its spring, before their guard

  constructor(private ctx: BaseAudioContext) {
    const gain = (value: number): GainNode => {
      const node = ctx.createGain()
      node.gain.value = value
      return node
    }
    this.input = gain(1)
    this.output = gain(1)
    this.dry = gain(1)
    this.dryKill = gain(1) // the dub throw can drop the dry music out while held
    this.input.connect(this.dry)
    this.dry.connect(this.dryKill)
    this.dryKill.connect(this.output)
    this.wet = { echo: gain(0), reverb: gain(0), flanger: gain(0), wah: gain(0) }
    for (const node of Object.values(this.wet)) node.connect(this.output)
    this.dubBus = gain(1)
    guardEcho(ctx, this.dubBus, this.output, { music: musicLevel(ctx, this.input), over: () => ECHO_OVER })
    this.inside = this.build()
    this.applyDub(dubSettings.get())
    dubSettings.subscribe(() => this.applyDub(dubSettings.get()))
  }

  private build(): Inside {
    const ctx = this.ctx
    const nodes: AudioNode[] = []
    const oscillators: OscillatorNode[] = []
    const keep = <T extends AudioNode>(node: T): T => {
      nodes.push(node)
      return node
    }
    const gain = (value: number): GainNode => {
      const node = keep(ctx.createGain())
      node.gain.value = value
      return node
    }
    const lfo = (hz: number, depth: number, target: AudioParam): void => {
      const osc = keep(ctx.createOscillator())
      osc.frequency.value = hz
      const amount = gain(depth)
      osc.connect(amount)
      amount.connect(target)
      osc.start()
      oscillators.push(osc)
    }
    // One way in, and one way out per part: those are faded when the whole thing is thrown away.
    const tap = gain(1)
    this.input.connect(tap)
    const out = (to: AudioNode): GainNode => {
      const node = ctx.createGain()
      node.connect(to)
      return node
    }
    const echoOut = out(this.wet.echo)
    const dubOut = out(this.dubBus)
    const roomOut = out(this.wet.reverb)
    const sweepOut = out(this.wet.flanger)
    const bandOut = out(this.wet.wah)

    // Echo: repeats that fade out, timed to the beat when the BPM is known.
    const echoDelay = keep(ctx.createDelay(2))
    echoDelay.delayTime.value = 0.375
    const echoFeedback = gain(0.45)
    tap.connect(echoDelay)
    echoDelay.connect(echoFeedback)
    echoFeedback.connect(echoDelay)
    echoDelay.connect(echoOut)

    // Dub: while its button is held, the sound (bass cut away) is thrown into a long, heavy echo
    // that keeps ringing after the button is let go. How it sounds is set in dubSettings.
    const dubSend = gain(0)
    const dubThin = keep(ctx.createBiquadFilter())
    dubThin.type = 'highpass'
    const dubDelay = keep(ctx.createDelay(4))
    dubDelay.delayTime.value = 0.45
    const dubFeedback = gain(0.72)
    const dubDark = keep(ctx.createBiquadFilter()) // each repeat a little duller, like tape
    dubDark.type = 'lowpass'
    dubDark.Q.value = -3 // no resonant bump: the loop must never gain, or the echo grows instead of dying
    const tape = keep(loopCeiling(ctx, 0.9)) // a long DUB held on loud music never piles up past this
    const dubReturn = gain(1)
    const dubSpring = gain(0)
    const spring = keep(ctx.createConvolver())
    spring.buffer = impulse(ctx, 1.6)
    dubSend.connect(dubThin)
    dubThin.connect(dubDelay)
    dubDelay.connect(dubDark)
    dubDark.connect(dubFeedback)
    dubFeedback.connect(tape).connect(dubDelay)
    dubDark.connect(dubReturn)
    dubReturn.connect(spring)
    spring.connect(dubSpring)
    // Tape wobble: a slow wave bending the echo time.
    const dubWobble = gain(0)
    const wow = keep(ctx.createOscillator())
    wow.frequency.value = 0.7
    wow.connect(dubWobble)
    dubWobble.connect(dubDelay.delayTime)
    wow.start()
    oscillators.push(wow)

    // Reverb: a room tail.
    const room = keep(ctx.createConvolver())
    room.buffer = impulse(ctx, 2.4)

    // Flanger: a very short delay swept slowly, fed back on itself.
    const sweep = keep(ctx.createDelay(0.02))
    sweep.delayTime.value = 0.004
    lfo(0.3, 0.0025, sweep.delayTime)
    const sweepFeedback = gain(0.55)
    sweep.connect(sweepFeedback)
    sweepFeedback.connect(sweep)

    // Wah: a narrow band moving up and down the mids; it replaces the dry sound as it is turned up.
    const band = keep(ctx.createBiquadFilter())
    band.type = 'bandpass'
    band.frequency.value = 1000
    band.Q.value = 5
    lfo(1.5, 650, band.frequency)

    // Only the effect chosen runs, and the DUB echo while it is thrown or still ringing. The echo is too
    // light to be worth stopping.
    const nap = (type: FxType, from: AudioNode, to: AudioNode, drain: number): Nap =>
      new Nap(ctx, { feeds: [[tap, from]], outs: [[from, to]], busy: () => this.type === type, drain })
    const naps = {
      reverb: nap('reverb', room, roomOut, 3),
      flanger: nap('flanger', sweep, sweepOut, 1),
      wah: nap('wah', band, bandOut, 1),
      dub: new Nap(ctx, {
        feeds: [[tap, dubSend]],
        outs: [
          [dubReturn, dubOut],
          [dubSpring, dubOut],
        ],
        busy: () => this.dubHeld,
        drain: 7, // the longest echo time and the spring after it
        probe: dubOut,
      }),
    }

    const outputs = [echoOut, dubOut, roomOut, sweepOut, bandOut]
    return { tap, outputs, nodes, oscillators, echoDelay, dubSend, dubThin, dubDelay, dubFeedback, dubDark, dubReturn, dubSpring, dubWobble, naps }
  }

  /** Live settings of the echo itself; they also change a throw that is already ringing. */
  private applyDub(cfg: DubSettings): void {
    const now = this.ctx.currentTime
    const x = this.inside
    x.dubThin.frequency.setTargetAtTime(cfg.lowCut, now, 0.03)
    x.dubDark.frequency.setTargetAtTime(cfg.tone, now, 0.03)
    x.dubReturn.gain.setTargetAtTime(cfg.level, now, 0.03)
    x.dubSpring.gain.setTargetAtTime(cfg.space * 1.4, now, 0.03)
    x.dubWobble.gain.setTargetAtTime(cfg.drift * 0.006, now, 0.05)
    if (this.dubHeld) x.dubFeedback.gain.setTargetAtTime(cfg.feedback, now, 0.03)
    else if (cfg.release === 'ring') x.dubFeedback.gain.setTargetAtTime(this.letGo ? this.ringing(cfg) : cfg.feedback, now, 0.03)
  }

  private letGo: { time: number; beat: number | null } | null = null // the throw let go last: its echo is ending
  private thrown: { time: number; beat: number | null } = { time: 0.375, beat: null }

  /** The feedback of the echo let go: it ends within DECAY. */
  private ringing(cfg: DubSettings): number {
    return letGoFeedback(cfg.feedback, this.letGo!.time, decaySeconds(cfg.decay, this.letGo!.beat))
  }

  /** PANIC: the DUB throw let go, and every echo, spring and reverb tail of the deck thrown away. */
  flush(): void {
    const old = this.inside
    this.dubHeld = false
    this.letGo = null
    this.dryKill.gain.setTargetAtTime(1, this.ctx.currentTime, 0.01)
    this.input.disconnect(old.tap)
    Object.values(old.naps).forEach((nap) => nap.end())
    discard(this.ctx, old.outputs, old.nodes, old.oscillators)
    this.inside = this.build()
    this.applyDub(dubSettings.get())
  }

  /** Dub throw: true while the button is held (or latched). `beat` = seconds per beat as heard. */
  dub(held: boolean, beat: number | null): void {
    const cfg = dubSettings.get()
    const now = this.ctx.currentTime
    const x = this.inside
    const was = this.dubHeld
    this.dubHeld = held
    if (held) {
      x.naps.dub.wake()
      const time = Math.min(3.9, Math.max(0.03, (beat && beat > 0.05 ? beat : 0.5) * cfg.beats))
      this.thrown = { time, beat }
      this.letGo = null
      x.dubDelay.delayTime.setTargetAtTime(time, now, 0.01)
      x.dubFeedback.gain.setTargetAtTime(cfg.feedback, now, 0.01)
    } else if (was) {
      this.letGo = this.thrown
      if (cfg.release === 'fade') x.dubFeedback.gain.setTargetAtTime(0.2, now, 0.15)
      else x.dubFeedback.gain.setTargetAtTime(this.ringing(cfg), now, 0.1)
    }
    x.dubSend.gain.setTargetAtTime(held ? 1 : 0, now, 0.01)
    this.dryKill.gain.setTargetAtTime(held && cfg.dry === 'cut' ? 0 : 1, now, held ? 0.008 : 0.03)
  }

  /**
   * @param amount 0..1
   * @param beat seconds per beat as heard, when known (sets the echo time to half a beat)
   */
  apply(type: FxType, on: boolean, amount: number, beat: number | null): void {
    const now = this.ctx.currentTime
    this.type = type
    if (type !== 'echo') this.inside.naps[type].wake()
    const level: Record<FxType, number> = { echo: 0.8, reverb: 1.8, flanger: 1, wah: 2.2 }
    for (const name of FX) {
      this.wet[name].gain.setTargetAtTime(on && name === type ? amount * level[name] : 0, now, 0.02)
    }
    this.dry.gain.setTargetAtTime(on && type === 'wah' ? 1 - amount * 0.6 : 1, now, 0.02)
    if (beat && beat > 0.05) this.inside.echoDelay.delayTime.setTargetAtTime(Math.min(1.9, beat / 2), now, 0.05)
  }
}
