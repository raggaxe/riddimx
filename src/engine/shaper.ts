/**
 * The colour part of EDIT SOUND, one chain per drum voice and per JAM instrument:
 *   EQ low / mid / high ─► FILTER ─► DRIVE ─► PAN
 */
export interface Colour {
  /** The FILTER: -1 low-pass … 0 off … 1 high-pass (as the deck's). */
  tone: number
  /** 0…1 saturation. */
  drive: number
  /** EQ as the deck's (250 Hz shelf, 1 kHz bell, 4 kHz shelf): -1 cut … 0 … 1 boost. */
  low: number
  mid: number
  high: number
  /** -1 left … 1 right. */
  pan: number
}

/** Soft saturation, level kept about the same: tanh(k·x) / tanh(k). */
const curves = new Map<number, Float32Array<ArrayBuffer>>()
function driveCurve(drive: number): Float32Array<ArrayBuffer> {
  const key = Math.round(drive * 50)
  let c = curves.get(key)
  if (!c) {
    const k = 1 + key * 0.2
    c = new Float32Array(1025)
    for (let i = 0; i < c.length; i++) c[i] = Math.tanh(k * ((i / 512) - 1)) / Math.tanh(k)
    curves.set(key, c)
  }
  return c
}

export class Shaper {
  readonly input: AudioNode
  private eq: BiquadFilterNode[]
  private tone: BiquadFilterNode
  private drive: WaveShaperNode
  private pan: StereoPannerNode

  constructor(
    private ctx: BaseAudioContext,
    out: AudioNode,
  ) {
    this.eq = (
      [
        ['lowshelf', 250],
        ['peaking', 1000],
        ['highshelf', 4000],
      ] as const
    ).map(([type, frequency]) => new BiquadFilterNode(ctx, { type, frequency, Q: type === 'peaking' ? 0.7 : 1 }))
    this.tone = ctx.createBiquadFilter()
    this.drive = ctx.createWaveShaper()
    this.drive.oversample = '2x'
    this.pan = ctx.createStereoPanner()
    this.eq[0].connect(this.eq[1]).connect(this.eq[2]).connect(this.tone).connect(this.drive).connect(this.pan).connect(out)
    this.input = this.eq[0]
  }

  set(c: Colour): void {
    const now = this.ctx.currentTime
    const { eq, tone, drive, pan } = this
    ;[c.low, c.mid, c.high].forEach((x, b) => eq[b].gain.setTargetAtTime(x < 0 ? x * 30 : x * 8, now, 0.01))
    pan.pan.setTargetAtTime(c.pan, now, 0.01)
    if (c.tone < 0) {
      tone.type = 'lowpass'
      tone.frequency.setTargetAtTime(20000 * Math.pow(0.03, -c.tone), now, 0.01)
    } else {
      tone.type = 'highpass'
      tone.frequency.setTargetAtTime(c.tone > 0 ? 20 * Math.pow(100, c.tone) : 10, now, 0.01)
    }
    tone.Q.value = 0.7
    drive.curve = c.drive > 0 ? driveCurve(c.drive) : null
  }

  disconnect(): void {
    this.pan.disconnect()
  }
}
