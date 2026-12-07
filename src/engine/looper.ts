import { Store } from '../store'
import { mixer } from './mixer'
import { clock, BEATS_PER_BAR } from './clock'
import { jam } from './jam'
import { audioIn } from './audioin'
import { sampler, PADS } from './sampler'
import { toWav } from './drops'

/**
 * AUDIO IN looper. The sound lives in an AudioWorklet with its memory taken once, up front (64 s
 * stereo, plus as much again for UNDO), so nothing is allocated while it records.
 *
 *   AUDIO IN (before or after the inserts) ─► looper ─► the AUDIO IN strip (with MONITOR off too)
 *
 * REC, OVR and PLAY start on the next bar of the JAM clock; REC takes exactly LEN bars and then plays.
 * Every sample is written where it was played against, not where it arrived: the round trip measured
 * by CALIBRATE is taken off. OVR adds on top until pressed again (it ends on a bar); UNDO takes the last
 * OVR back (after a REC, it empties the loop). The loop has a fixed length in samples, so it stays on the clock while the
 * BPM it was made at stays.
 */
export const LOOP_BARS = [1, 2, 4, 8, 16] as const
export type LoopBars = (typeof LOOP_BARS)[number]
export type LooperMode = 'empty' | 'armed' | 'rec' | 'play' | 'overdub' | 'stopped'
export const MAX_SECONDS = 64
export const PEAKS = 256

export interface LooperState {
  mode: LooperMode
  /** What happens when the bar comes (armed). */
  next: 'rec' | 'overdub' | 'play' | null
  bars: LoopBars
  /** Capture before the inserts (dry, default) or after them. */
  post: boolean
  canUndo: boolean
  /** Loop length in seconds (0: none). */
  length: number
  peaks: number[]
  level: number // 0..1.25
  /** Pad the last SAVE went to. */
  saved: number | null
  /** Goes up whenever the recorded sound changes (for the session autosave). */
  take: number
  error: string | null
}

const LS = 'vx_jam_looper'

const WORKLET = `
const CHUNK = 65536
class VxLooper extends AudioWorkletProcessor {
  constructor(o) {
    super()
    const max = o.processorOptions.maxFrames
    this.buf = [new Float32Array(max), new Float32Array(max)]
    this.undo = [new Float32Array(max), new Float32Array(max)]
    this.len = 0
    this.start = 0          // frame of loop position 0
    this.playing = false
    this.playFrom = 0       // playback (re)starts at this frame
    this.rec = null         // { from, to, add } frames in input time
    this.lat = 0
    this.snap = null        // { at, left } undo copy in progress
    this.restore = null     // { at, left }
    this.peaks = new Float32Array(${PEAKS})
    this.gain = 1
    this.target = 1
    this.tick = 0
    this.port.onmessage = (e) => this.cmd(e.data)
  }
  cmd(m) {
    if (m.type === 'rec') {
      // First take: a new loop of m.len frames from m.at.
      this.len = m.len
      this.start = m.at
      this.lat = m.lat
      this.playing = true
      this.playFrom = m.at + m.len
      this.rec = { from: m.at + m.lat, to: m.at + m.lat + m.len, add: false }
      this.peaks.fill(0)
      this.snap = null
    } else if (m.type === 'overdub') {
      this.lat = m.lat
      this.rec = { from: m.at + m.lat, to: Infinity, add: true }
      this.snap = { at: this.pos(m.at), left: this.len }
    } else if (m.type === 'end') {
      if (this.rec) this.rec.to = m.at + this.lat
    } else if (m.type === 'play') {
      this.playing = true
      this.playFrom = m.at
      this.start = m.at   // the loop starts again on that bar
    } else if (m.type === 'stop') {
      this.playing = false
      this.rec = null
    } else if (m.type === 'undo') {
      this.rec = null
      this.restore = { at: 0, left: this.len }
    } else if (m.type === 'clear') {
      this.rec = null
      this.playing = false
      this.len = 0
      this.peaks.fill(0)
      this.port.postMessage({ type: 'peaks', peaks: this.peaks.slice(), len: 0 })
    } else if (m.type === 'level') {
      this.target = m.value
    } else if (m.type === 'export') {
      this.exportJob = { at: 0, out: [new Float32Array(this.len), new Float32Array(this.len)] }
    } else if (m.type === 'load') {
      // A saved loop coming back: copied in, a chunk per block, then its shape is measured.
      this.rec = null
      this.playing = false
      this.snap = null
      this.restore = null
      this.len = Math.min(m.left.length, this.buf[0].length)
      this.loadJob = { at: 0, src: [m.left, m.right] }
    }
  }
  pos(frame) {
    const p = (frame - this.start) % this.len
    return p < 0 ? p + this.len : p
  }
  copyChunk(job, from, to) {
    const n = Math.min(CHUNK, job.left)
    for (let c = 0; c < 2; c++) {
      const end = job.at + n
      if (end <= this.len) to[c].set(from[c].subarray(job.at, end), job.at)
      else {
        to[c].set(from[c].subarray(job.at, this.len), job.at)
        to[c].set(from[c].subarray(0, end - this.len), 0)
      }
    }
    job.at = (job.at + n) % this.len
    job.left -= n
  }
  process(inputs, outputs) {
    const inp = inputs[0]
    const out = outputs[0]
    const n = out[0].length
    const f0 = currentFrame
    // Background jobs, a chunk per block: the UNDO copy runs far ahead of the writing.
    if (this.snap && this.len) {
      this.copyChunk(this.snap, this.buf, this.undo)
      if (this.snap.left <= 0) this.snap = null
    }
    if (this.restore && this.len) {
      this.copyChunk(this.restore, this.undo, this.buf)
      if (this.restore.left <= 0) { this.restore = null; this.recomputePeaks = { at: 0 } }
    }
    if (this.recomputePeaks && this.len) {
      const job = this.recomputePeaks
      const end = Math.min(this.len, job.at + CHUNK)
      if (job.at === 0) this.peaks.fill(0)
      for (let i = job.at; i < end; i++) {
        const b = Math.floor((i / this.len) * ${PEAKS})
        const v = Math.max(Math.abs(this.buf[0][i]), Math.abs(this.buf[1][i]))
        if (v > this.peaks[b]) this.peaks[b] = v
      }
      job.at = end
      if (end >= this.len) { this.recomputePeaks = null; this.port.postMessage({ type: 'peaks', peaks: this.peaks.slice(), len: this.len }) }
    }
    if (this.loadJob) {
      const j = this.loadJob
      const end = Math.min(this.len, j.at + CHUNK)
      for (let c = 0; c < 2; c++) this.buf[c].set(j.src[c].subarray(j.at, end), j.at)
      j.at = end
      if (end >= this.len) { this.loadJob = null; this.recomputePeaks = { at: 0 }; this.port.postMessage({ type: 'loaded' }) }
    }
    if (this.exportJob) {
      const j = this.exportJob
      const end = Math.min(this.len, j.at + CHUNK)
      for (let c = 0; c < 2; c++) j.out[c].set(this.buf[c].subarray(j.at, end), j.at)
      j.at = end
      if (end >= this.len) { this.port.postMessage({ type: 'export', left: j.out[0], right: j.out[1] }, [j.out[0].buffer, j.out[1].buffer]); this.exportJob = null }
    }
    for (let i = 0; i < n; i++) {
      const f = f0 + i
      this.gain += (this.target - this.gain) * 0.002
      if (this.len && this.playing && f >= this.playFrom) {
        const p = this.pos(f)
        out[0][i] = this.buf[0][p] * this.gain
        out[1][i] = this.buf[1][p] * this.gain
      } else {
        out[0][i] = 0
        out[1][i] = 0
      }
      const r = this.rec
      if (r && f >= r.from && f < r.to && inp && inp.length) {
        const p = this.pos(f - this.lat)
        const l = inp[0][i]
        const rr = inp.length > 1 ? inp[1][i] : l
        if (r.add) { this.buf[0][p] += l; this.buf[1][p] += rr } else { this.buf[0][p] = l; this.buf[1][p] = rr }
        const b = Math.floor((p / this.len) * ${PEAKS})
        const v = Math.max(Math.abs(this.buf[0][p]), Math.abs(this.buf[1][p]))
        if (v > this.peaks[b]) this.peaks[b] = v
      }
      if (r && f >= r.to) {
        this.rec = null
        this.port.postMessage({ type: 'done', add: r.add })
        this.port.postMessage({ type: 'peaks', peaks: this.peaks.slice(), len: this.len })
      }
    }
    // While recording, the shape is sent ~10 times a second.
    if (this.rec && ++this.tick % 37 === 0) this.port.postMessage({ type: 'peaks', peaks: this.peaks.slice(), len: this.len })
    return true
  }
}
registerProcessor('vx-looper', VxLooper)
`

let ready: Promise<void> | null = null

function saved(): Partial<LooperState> {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

class Looper extends Store<LooperState> {
  private node: AudioWorkletNode | null = null
  private out: GainNode
  private wired = false
  private exportWait: ((d: { left: Float32Array; right: Float32Array }) => void) | null = null
  private loadWait: (() => void) | null = null
  /** Timer that flips the shown mode when the armed bar comes. */
  private armTimer = 0
  /** What UNDO takes back. */
  private last: 'rec' | 'overdub' | null = null

  constructor() {
    const s = saved()
    super({
      mode: 'empty',
      next: null,
      bars: LOOP_BARS.includes(s.bars as LoopBars) ? (s.bars as LoopBars) : 4,
      post: s.post === true,
      canUndo: false,
      length: 0,
      peaks: Array(PEAKS).fill(0),
      level: Number.isFinite(s.level) ? Math.max(0, Math.min(1.25, s.level as number)) : 1,
      saved: null,
      error: null,
      take: 0,
    })
    this.out = mixer.ctx.createGain()
    this.out.connect(jam.strip.audioin.input)
  }

  /** The worklet is made the first time the looper is used (its memory is big). */
  private async ensure(): Promise<AudioWorkletNode> {
    if (this.node) return this.node
    const ctx = mixer.ctx
    if (!ready) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
      ready = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
    }
    await ready
    if (this.node) return this.node
    const node = new AudioWorkletNode(ctx, 'vx-looper', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      processorOptions: { maxFrames: Math.ceil(MAX_SECONDS * ctx.sampleRate) },
    })
    node.port.onmessage = (e) => this.message(e.data)
    node.connect(this.out)
    node.port.postMessage({ type: 'level', value: this.state.level })
    this.node = node
    this.wire()
    return node
  }

  private wire(): void {
    if (!this.node) return
    const from = this.state.post ? audioIn.preMonitor : audioIn.signal
    const other = this.state.post ? audioIn.signal : audioIn.preMonitor
    if (this.wired) {
      try {
        other.disconnect(this.node)
      } catch {
        /* was not connected */
      }
    }
    from.connect(this.node)
    this.wired = true
  }

  private message(m: { type: string; peaks?: Float32Array; len?: number; add?: boolean; left?: Float32Array; right?: Float32Array }): void {
    if (m.type === 'peaks') {
      const max = Math.max(0.05, ...m.peaks!)
      this.set({ peaks: Array.from(m.peaks!, (v) => v / max), length: (m.len ?? 0) / mixer.ctx.sampleRate })
    } else if (m.type === 'done') {
      this.set({ mode: 'play', next: null, take: this.state.take + 1 })
    } else if (m.type === 'loaded') {
      this.loadWait?.()
      this.loadWait = null
    } else if (m.type === 'export') {
      this.exportWait?.({ left: m.left!, right: m.right! })
      this.exportWait = null
    }
  }

  /** Frame of the next bar of the JAM clock, at least `lead` seconds away. */
  private nextBar(lead = 0.05): { frame: number; time: number } {
    const ctx = mixer.ctx
    const beat = clock.beatAt(ctx.currentTime + lead)
    const bar = Math.ceil(beat / BEATS_PER_BAR - 1e-9) * BEATS_PER_BAR
    const time = clock.timeOf(bar)
    return { frame: Math.round(time * ctx.sampleRate), time }
  }

  private latencyFrames(): number {
    return Math.round(((audioIn.get().latency ?? 0) / 1000) * mixer.ctx.sampleRate)
  }

  /** Shows `mode` when the bar comes. */
  private arm(next: LooperState['next'], at: number, then: LooperMode): void {
    window.clearTimeout(this.armTimer)
    this.set({ mode: 'armed', next, error: null })
    const wait = Math.max(0, (at - mixer.ctx.currentTime) * 1000)
    this.armTimer = window.setTimeout(() => this.set({ mode: then, next: null }), wait)
  }

  private needClock(): boolean {
    if (clock.get().playing) return true
    this.set({ error: 'Start the JAM clock (PLAY) first: the looper starts on its bars.' })
    return false
  }

  /** REC: a new loop of LEN bars from the next bar (the one there is replaced; UNDO brings it back). */
  async rec(): Promise<void> {
    if (!this.needClock()) return
    const node = await this.ensure()
    const ctx = mixer.ctx
    const len = Math.round(((this.state.bars * BEATS_PER_BAR * 60) / clock.get().bpm) * ctx.sampleRate)
    if (len > MAX_SECONDS * ctx.sampleRate) {
      this.set({ error: `${this.state.bars} bars at ${clock.get().bpm.toFixed(0)} BPM is longer than ${MAX_SECONDS} s: pick fewer bars.` })
      return
    }
    const { frame, time } = this.nextBar()
    node.port.postMessage({ type: 'rec', at: frame, len, lat: this.latencyFrames() })
    this.last = 'rec'
    this.set({ canUndo: true, length: len / ctx.sampleRate, peaks: Array(PEAKS).fill(0), saved: null })
    this.arm('rec', time, 'rec')
  }

  /** OVR: adds on top from the next bar; pressed again, it ends on the next bar. */
  async overdub(): Promise<void> {
    const node = await this.ensure()
    if (this.state.mode === 'overdub') {
      const { frame, time } = this.nextBar()
      node.port.postMessage({ type: 'end', at: frame })
      this.arm(null, time, 'play')
      return
    }
    if (!this.state.length || !this.needClock()) return
    const { frame, time } = this.nextBar()
    if (this.state.mode === 'stopped') node.port.postMessage({ type: 'play', at: frame })
    node.port.postMessage({ type: 'overdub', at: frame, lat: this.latencyFrames() })
    this.last = 'overdub'
    this.set({ canUndo: true, saved: null })
    this.arm('overdub', time, 'overdub')
  }

  /** PLAY / STOP: playing starts again from the top of the loop on the next bar. */
  async togglePlay(): Promise<void> {
    if (!this.state.length) return
    const node = await this.ensure()
    if (this.state.mode === 'play' || this.state.mode === 'overdub' || this.state.mode === 'rec') {
      window.clearTimeout(this.armTimer)
      node.port.postMessage({ type: 'stop' })
      this.set({ mode: 'stopped', next: null })
      return
    }
    if (!this.needClock()) return
    const { frame, time } = this.nextBar()
    node.port.postMessage({ type: 'play', at: frame })
    this.arm('play', time, 'play')
  }

  undo(): void {
    if (!this.node || !this.state.canUndo) return
    if (this.last === 'rec') return this.clear()
    window.clearTimeout(this.armTimer)
    this.node.port.postMessage({ type: 'undo' })
    const mode = this.state.mode === 'armed' || this.state.mode === 'rec' || this.state.mode === 'overdub' ? 'play' : this.state.mode
    this.set({ canUndo: false, mode, next: null, take: this.state.take + 1 })
  }

  clear(): void {
    window.clearTimeout(this.armTimer)
    this.last = null
    this.node?.port.postMessage({ type: 'clear' })
    this.set({ mode: 'empty', next: null, canUndo: false, length: 0, peaks: Array(PEAKS).fill(0), saved: null, error: null, take: this.state.take + 1 })
  }

  dismissError(): void {
    this.set({ error: null })
  }

  setBars(bars: LoopBars): void {
    this.set({ bars })
    this.persist()
  }

  setPost(post: boolean): void {
    this.set({ post })
    this.wire()
    this.persist()
  }

  setLevel(level: number): void {
    this.set({ level })
    this.node?.port.postMessage({ type: 'level', value: level })
    this.persist()
  }

  /** Where playback is in the loop, 0..1 (for the playhead), or null. */
  position(): number | null {
    const s = this.state
    if (!s.length || (s.mode !== 'play' && s.mode !== 'overdub')) return null
    // The loop restarts on bars of the clock, so its place follows the clock's beat.
    const beats = s.bars * BEATS_PER_BAR
    const b = clock.beatAt(mixer.ctx.currentTime - (mixer.ctx.outputLatency || 0))
    return (((b % beats) + beats) % beats) / beats
  }

  /** The loop's sound (a copy), or null when there is none. */
  async audio(): Promise<{ left: Float32Array; right: Float32Array } | null> {
    if (!this.node || !this.state.length || this.state.mode === 'rec') return null
    return new Promise((resolve) => {
      this.exportWait = resolve
      this.node!.port.postMessage({ type: 'export' })
    })
  }

  /** What a LIVE SESSION keeps besides the sound. */
  snapshot() {
    const { bars, post, level } = this.state
    return { bars, post, level }
  }

  /** A LIVE SESSION opened: settings, and its loop (stopped: PLAY starts it on a bar) or none. */
  async restore(s: Partial<ReturnType<Looper['snapshot']>>, sound: { left: Float32Array; right: Float32Array } | null): Promise<void> {
    this.setBars(LOOP_BARS.includes(s.bars as LoopBars) ? (s.bars as LoopBars) : 4)
    this.setPost(s.post === true)
    this.setLevel(Number.isFinite(s.level) ? Math.max(0, Math.min(1.25, s.level as number)) : 1)
    if (!sound || !sound.left.length) {
      if (this.state.length) this.clear()
      return
    }
    const node = await this.ensure()
    window.clearTimeout(this.armTimer)
    this.last = null
    const done = new Promise<void>((resolve) => (this.loadWait = resolve))
    node.port.postMessage({ type: 'load', left: sound.left, right: sound.right })
    await done
    const len = Math.min(sound.left.length, Math.ceil(MAX_SECONDS * mixer.ctx.sampleRate))
    this.set({ mode: 'stopped', next: null, canUndo: false, length: len / mixer.ctx.sampleRate, saved: null, error: null })
  }

  /** SAVE: the loop as a WAV on the first free pad of the Sampler. */
  async saveToSampler(): Promise<number | null> {
    if (!this.node || !this.state.length) return null
    const pads = sampler.get().pads
    let pad = -1
    for (let i = 0; i < PADS; i++)
      if (pads[i]?.name === null) {
        pad = i
        break
      }
    if (pad < 0) {
      this.set({ error: 'Every Sampler pad is taken: clear one first.' })
      return null
    }
    const data = await new Promise<{ left: Float32Array; right: Float32Array }>((resolve) => {
      this.exportWait = resolve
      this.node!.port.postMessage({ type: 'export' })
    })
    const ctx = mixer.ctx
    const buffer = ctx.createBuffer(2, data.left.length, ctx.sampleRate)
    buffer.copyToChannel(data.left as Float32Array<ArrayBuffer>, 0)
    buffer.copyToChannel(data.right as Float32Array<ArrayBuffer>, 1)
    const name = `JAM loop ${this.state.bars} bar${this.state.bars > 1 ? 's' : ''} ${clock.get().bpm.toFixed(0)} BPM`
    const ok = await sampler.load(pad, new File([toWav(buffer)], name + '.wav', { type: 'audio/wav' }), false)
    this.set(ok ? { saved: pad, error: null } : { error: 'The Sampler could not take the loop.' })
    return ok ? pad : null
  }

  /** PANIC: the loop goes quiet (it stays; PLAY brings it back). */
  panic(): void {
    if (!this.node) return
    window.clearTimeout(this.armTimer)
    this.node.port.postMessage({ type: 'stop' })
    if (this.state.length) this.set({ mode: 'stopped', next: null })
  }

  private persist(): void {
    const { bars, post, level } = this.state
    try {
      localStorage.setItem(LS, JSON.stringify({ bars, post, level }))
    } catch {
      /* not remembered */
    }
  }
}

export const looper = new Looper()
