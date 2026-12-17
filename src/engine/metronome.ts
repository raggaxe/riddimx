import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { BEATS_PER_BAR } from './clock'
import { eachStep, scheduler } from './scheduler'

/**
 * Click on every beat of the JAM clock (higher on the one of the bar). First user of the scheduler and
 * the way to hear that the clock sits on the deck's grid. Plays to the headphones only by default, so
 * the dance never hears it; MASTER sends it to the speakers too. With no headphone output set up there
 * is nowhere private to play it, so it goes to the speakers (the DJ asked for a click and would hear nothing).
 */
export interface MetronomeState {
  on: boolean
  level: number // 0..1
  toMaster: boolean
}

class Metronome extends Store<MetronomeState> {
  private out: GainNode
  private phones: GainNode
  private master: GainNode
  /** Times (AudioContext) of the clicks scheduled so far, for the drift test. */
  readonly log: { beat: number; when: number }[] = []

  constructor() {
    super({ on: false, level: 0.6, toMaster: false })
    const ctx = mixer.ctx
    this.out = ctx.createGain()
    this.phones = ctx.createGain()
    this.master = ctx.createGain()
    this.out.connect(this.phones).connect(mixer.cueBus)
    this.out.connect(this.master).connect(mixer.masterGain)
    this.apply()
    mixer.subscribe(() => this.apply()) // headphones set up or taken away: the route follows
    scheduler.add((from, to, timeOf) => {
      if (!this.state.on) return
      eachStep(from, to, 1, timeOf, (beat, when) => this.click(beat, when))
    })
  }

  update(patch: Partial<MetronomeState>): void {
    this.set(patch)
    this.apply()
  }

  toggle(): void {
    this.update({ on: !this.state.on })
  }

  setLevel(v: number): void {
    this.update({ level: clamp(v, 0, 1) })
  }

  /** Off at once, clicks already scheduled included. */
  panic(): void {
    const now = mixer.ctx.currentTime
    this.out.gain.cancelScheduledValues(now)
    this.out.gain.setValueAtTime(0, now)
    this.set({ on: false })
  }

  private apply(): void {
    const now = mixer.ctx.currentTime
    this.out.gain.setTargetAtTime(this.state.on ? this.state.level * 0.5 : 0, now, 0.01)
    this.phones.gain.setTargetAtTime(1, now, 0.01)
    this.master.gain.setTargetAtTime(this.state.toMaster || !mixer.get().hpDevice ? 1 : 0, now, 0.01)
  }

  private click(beat: number, when: number): void {
    const ctx = mixer.ctx
    if (when < ctx.currentTime) return
    const one = ((beat % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR === 0
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.frequency.value = one ? 1760 : 1175
    env.gain.setValueAtTime(0, when)
    env.gain.linearRampToValueAtTime(one ? 1 : 0.6, when + 0.002)
    env.gain.setTargetAtTime(0, when + 0.01, 0.012)
    osc.connect(env).connect(this.out)
    osc.start(when)
    osc.stop(when + 0.08)
    osc.onended = () => env.disconnect()
    this.log.push({ beat, when })
    if (this.log.length > 4096) this.log.splice(0, 2048)
  }
}

export const metronome = new Metronome()

