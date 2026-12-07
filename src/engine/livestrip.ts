import { mixer } from './mixer'
import { decks } from './deck'
import { plugin } from './plugin'
import { AUX_COUNT } from './stems'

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
    this.input.connect(this.level).connect(this.onGain).connect(this.post)
    this.input.connect(this.cueSend).connect(mixer.cueBus)
    const target = (d: Dest): AudioNode => (d === 'M' ? master : decks[d === 'A' ? 0 : 1].liveIn)
    this.routes = { A: gain(), B: gain(), M: gain() }
    for (const d of DESTS) this.post.connect(this.routes[d]).connect(target(d))
    for (let i = 0; i < AUX_COUNT; i++) {
      const send = gain()
      this.post.connect(send)
      const r = { A: gain(), B: gain(), M: gain() }
      send.connect(r.A).connect(decks[0].liveAux[i])
      send.connect(r.B).connect(decks[1].liveAux[i])
      send.connect(r.M).connect(plugin.auxInput(i))
      this.auxSend.push(send)
      this.auxRoutes.push(r)
    }
    this.apply(true)
  }

  get(): StripSettings {
    return this.settings
  }

  update(change: Partial<StripSettings>): void {
    const before = this.settings.dest
    this.settings = { ...this.settings, ...change, aux: change.aux ?? this.settings.aux }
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
