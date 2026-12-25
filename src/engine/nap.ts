/**
 * Parts of the audio engine that are not in use sleep: unplugged from the graph, they cost nothing.
 *
 * Web Audio only computes what reaches an output, so sleeping is taking out the connections around a part,
 * and waking up is putting them back. Waking is done in the same turn as whatever needs the part (a THROW, a
 * send opened, a pad fired), so it is there from the first sample. A part goes to sleep only once
 * nothing uses it and it has been silent for longer than anything inside it can hold (echo, tail).
 *
 * Settings changed on a sleeping part reach it as it wakes up, all at once: what must not glide then
 * (an echo's time) is set again in `onWake`.
 */
export type Link = [from: AudioNode, to: AudioNode, output?: number, input?: number]

export interface NapOptions {
  /** What brings sound in: unplugged as soon as the part is not in use, so its tail can run out. */
  feeds?: Link[]
  /** What takes its sound out: unplugged once the tail is gone. */
  outs: Link[]
  /** Whether something needs it now. */
  busy: () => boolean
  /** Seconds it stays on with nothing going in: longer than it can hold sound. */
  drain: number
  /** Heard while it drains: any sound here starts the count again. */
  probe?: AudioNode
  onWake?: () => void
  onSleep?: () => void
}

const TICK = 300 // ms
const IDLE = 1 // seconds out of use before anything is unplugged (a gain closing has long finished)
const SILENT = 1e-5 // -100 dBFS
const WINDOW = 32768 // samples: more than a tick, so nothing slips between two looks

const plug = ([from, to, output = 0, input = 0]: Link): void => void from.connect(to, output, input)
export const unplug = ([from, to, output = 0, input = 0]: Link): void => {
  try {
    from.disconnect(to, output, input)
  } catch {
    /* already thrown away (PANIC) */
  }
}

/** A value set at once, whatever was gliding or still to come. */
export const jump = (p: AudioParam, value: number, ctx: BaseAudioContext): void => {
  p.cancelScheduledValues(0)
  p.setValueAtTime(value, ctx.currentTime)
}

/** Left and right on their own: summed, the sides of a stereo sound would cancel to silence. */
class Ear {
  private split: ChannelSplitterNode
  private sides: AnalyserNode[]
  private static buf = new Float32Array(WINDOW)

  constructor(ctx: BaseAudioContext) {
    this.split = ctx.createChannelSplitter(2)
    this.sides = [0, 1].map((side) => {
      const a = ctx.createAnalyser()
      a.fftSize = WINDOW
      this.split.connect(a, side)
      return a
    })
  }

  get node(): AudioNode {
    return this.split
  }

  silent(): boolean {
    return this.sides.every((a) => {
      a.getFloatTimeDomainData(Ear.buf)
      return Ear.buf.every((v) => v < SILENT && v > -SILENT)
    })
  }
}

const naps = new Set<Nap>()

export class Nap {
  private state: 'on' | 'draining' | 'asleep' = 'on'
  private since: number // when it was last in use, or last heard
  private feeds: Link[]
  private outs: Link[]
  private ear: Ear | null = null

  /** Makes the connections itself: `feeds` and `outs` must not be plugged yet. */
  constructor(
    private ctx: BaseAudioContext,
    private options: NapOptions,
  ) {
    this.feeds = options.feeds ?? []
    this.outs = [...options.outs]
    if (options.probe) {
      this.ear = new Ear(ctx)
      this.outs.push([options.probe, this.ear.node])
    }
    this.feeds.forEach(plug)
    this.outs.forEach(plug)
    this.since = ctx.currentTime
    naps.add(this)
    if (naps.size === 1) window.setInterval(() => naps.forEach((nap) => nap.look()), TICK)
  }

  get asleep(): boolean {
    return this.state === 'asleep'
  }

  /** In use from now on: whatever was unplugged is back before the next sample is computed. */
  wake(): void {
    this.since = this.ctx.currentTime
    if (this.state === 'on') return
    const slept = this.state === 'asleep'
    this.state = 'on'
    if (slept) this.outs.forEach(plug)
    this.feeds.forEach(plug)
    if (slept) this.options.onWake?.()
  }

  /** Its ways out were unplugged by hand (PANIC empties a part that way): put back. */
  replug(): void {
    if (this.state !== 'asleep') this.outs.forEach(plug)
  }

  /** One more way in or out, for a node that only exists later. */
  add(where: 'feeds' | 'outs', link: Link): void {
    this[where].push(link)
    if (where === 'feeds' ? this.state === 'on' : this.state !== 'asleep') plug(link)
  }

  /** The part was thrown away: nothing left to look after. */
  end(): void {
    naps.delete(this)
    if (this.ear && this.options.probe) unplug([this.options.probe, this.ear.node])
  }

  private look(): void {
    if (this.state === 'asleep') return
    if (this.options.busy()) return this.wake()
    const now = this.ctx.currentTime
    if (this.state === 'on') {
      if (now - this.since < IDLE) return
      this.feeds.forEach(unplug)
      this.state = 'draining'
      this.since = now
    }
    if (this.ear && !this.ear.silent()) this.since = now
    if (now - this.since < this.options.drain) return
    this.state = 'asleep'
    this.outs.forEach(unplug)
    this.options.onSleep?.()
  }
}
