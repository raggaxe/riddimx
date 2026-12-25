import { mixer } from './mixer'
import { decks } from './deck'
import { plugin } from './plugin'
import { AUX_COUNT } from './stems'
import { Nap, type Link } from './nap'

/**
 * One JAM module's way out (DRUMS, INSTRUMENT, AUDIO IN, MIC):
 *
 *   input ─► level ─► on ─► post ─┬─► to A ─► deck A (liveIn)     only one of A / B / M is open;
 *                                 ├─► to B ─► deck B (liveIn)     a change crossfades in 20 ms
 *                                 ├─► to M ─► master (or the MIC's own join, after the duck)
 *                                 ├─► AUX 1–4 send ─► to A / B / M ─► deck A / B liveAux (follows that
 *                                 │                                    deck's fader and the crossfader) or the AUX itself
 *   input ─► cue (pre-fader) ─────┘─► headphones
 *
 * Nothing here reads from the master, so no route can feed back.
 */
export type Dest = 'A' | 'B' | 'M'
export const DESTS: Dest[] = ['A', 'B', 'M']

export interface StripSettings {
  on: boolean
  level: number // 0..1.25
  dest: Dest
  cue: boolean
  aux: number[] // 0..1 per AUX
}

const XFADE = 0.02 // seconds: a route change never clicks
const tc = (seconds: number) => seconds / 3 // setTargetAtTime reaches ~95% in 3 time constants

export class LiveStrip {
  /** Sources connect here. */
  readonly input: GainNode
  /** After the level and the on key: what the meter shows and what the routes take. */
  readonly post: GainNode
  private level: GainNode
  private onGain: GainNode
  private cueSend: GainNode
  private routes: Record<Dest, GainNode>
  private auxSend: GainNode[] = []
  private auxRoutes: Record<Dest, GainNode>[] = []
  private nap: Nap
  /** Who may be sending sound in now. Asleep, a strip also spares what is ahead of it. */
  readonly users = new Set<() => boolean>()

  constructor(
    master: AudioNode,
    private settings: StripSettings,
    private onDest?: (dest: Dest) => void,
  ) {
    const ctx = mixer.ctx
    const gain = (v = 0) => {
      const g = ctx.createGain()
      g.gain.value = v
      return g
    }
    this.input = gain(1)
    this.level = gain()
    this.onGain = gain()
    this.post = gain(1)
    this.cueSend = gain()
    this.level.connect(this.onGain).connect(this.post)
    const outs: Link[] = [
      [this.input, this.level],
      [this.input, this.cueSend],
      [this.cueSend, mixer.cueBus],
    ]
    const target = (d: Dest): AudioNode => (d === 'M' ? master : decks[d === 'A' ? 0 : 1].liveIn)
    this.routes = { A: gain(), B: gain(), M: gain() }
    for (const d of DESTS) outs.push([this.post.connect(this.routes[d]), target(d)])
    for (let i = 0; i < AUX_COUNT; i++) {
      const send = gain()
      this.post.connect(send)
      const r = { A: gain(), B: gain(), M: gain() }
      outs.push([send.connect(r.A), decks[0].liveAux[i]], [send.connect(r.B), decks[1].liveAux[i]], [send.connect(r.M), plugin.auxInput(i)])
      this.auxSend.push(send)
      this.auxRoutes.push(r)
    }
    this.nap = new Nap(ctx, { outs, busy: () => [...this.users].some((uses) => uses()), drain: 3, probe: this.input })
    plugin.auxUsers.add((i) => !this.nap.asleep && this.settings.on && this.settings.aux[i] > 0)
    this.apply(true)
  }

  /** Sound is about to come in: the strip runs from this moment. */
  wake(): void {
    this.nap.wake()
    if (this.settings.on) this.settings.aux.forEach((v, i) => v > 0 && plugin.wakeAux(i))
  }

  get(): StripSettings {
    return this.settings
  }

  update(change: Partial<StripSettings>): void {
    const before = this.settings.dest
    this.settings = { ...this.settings, ...change, aux: change.aux ?? this.settings.aux }
    this.wake()
    this.apply(false)
    if (this.settings.dest !== before) this.onDest?.(this.settings.dest)
  }

  /** Silent at once (PANIC): the key and the sends drop, the settings stay. */
  cut(): void {
    const now = mixer.ctx.currentTime
    for (const p of [this.onGain.gain, this.cueSend.gain, ...this.auxSend.map((s) => s.gain)]) {
      p.cancelScheduledValues(now)
      p.setValueAtTime(0, now)
    }
  }

  private apply(first: boolean): void {
    const s = this.settings
    const now = mixer.ctx.currentTime
    const to = (p: AudioParam, v: number, t = 0.01) => (first ? (p.value = v) : p.setTargetAtTime(v, now, tc(t)))
    to(this.level.gain, s.level)
    to(this.onGain.gain, s.on ? 1 : 0)
    to(this.cueSend.gain, s.cue ? 1 : 0)
    for (const d of DESTS) {
      const open = d === s.dest ? 1 : 0
      to(this.routes[d].gain, open, XFADE)
      for (const r of this.auxRoutes) to(r[d].gain, open, XFADE)
    }
    this.auxSend.forEach((send, i) => to(send.gain, s.aux[i] ?? 0))
  }
}
