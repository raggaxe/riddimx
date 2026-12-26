import { Store } from '../store'
import { mixer } from './mixer'
import { clock, BEATS_PER_BAR } from './clock'
import { jam } from './jam'
import { audioIn } from './audioin'
import { sampler, PADS } from './sampler'
import { toWav } from './wavfile'

/**
 * AUDIO IN looper: four loops (A B C D) on top of each other, each in its own AudioWorklet, made the first
 * time it is used.
 *
 *   AUDIO IN (before or after the effects) ─► A B C D ─► the AUDIO IN strip (with MONITOR off too)
 *
 * REC, OVR and PLAY start on the next bar of the JAM clock; REC takes exactly LENGTH bars and then plays.
 * Pressed again while it waits for the bar, a key is called off, and the loop that was there is still there.
 * Every sample is written where it was played against, not where it arrived: the round trip measured
 * by CALIBRATE is taken off. OVR adds on top until pressed again (it ends on a bar); UNDO takes the last
 * OVR back (after a REC, it empties the loop).
 *
 * The loops go with the JAM: STOP stops them, PLAY brings back the ones that were playing, and when the
 * clock jumps (a deck comes in on the one) they start again on the new bar. A loop keeps the length in samples
 * it was made with, so it stays on the clock only at the BPM it was made at (`bpm`).
 *
 * The memory of a take (its sound, and as much again for UNDO) is made here and handed over, so nothing is
 * allocated on the audio thread.
 */
export const LOOP_BARS = [1, 2, 4, 8, 16] as const
export type LoopBars = (typeof LOOP_BARS)[number]
export type LooperMode = 'empty' | 'armed' | 'rec' | 'play' | 'overdub' | 'stopped'
export const LOOPS = ['A', 'B', 'C', 'D'] as const
export const MAX_SECONDS = 64
export const PEAKS = 256

export interface LoopSlot {
  mode: LooperMode
  /** What happens when the bar comes (armed). `end`: the overdub ends. */
  next: 'rec' | 'overdub' | 'play' | 'end' | null
  canUndo: boolean
  /** Loop length in seconds (0: none), and the bars and tempo it was made with. */
  length: number
  bars: LoopBars
  bpm: number
  peaks: number[]
  level: number // 0..1.25
  /** Pad the last SAVE went to. */
  saved: number | null
  /** Goes up whenever the recorded sound changes (for the session autosave). */
  take: number
}

export interface LooperState {
  slots: LoopSlot[]
  /** The loop the keys work on. */
  active: number
  /** Bars the next REC takes. */
  bars: LoopBars
  /** Capture before the effects (dry, default) or after them. */
  post: boolean
  error: string | null
}

export type Sound = { left: Float32Array; right: Float32Array }

const LS = 'vx_jam_looper'
const NO_PEAKS: number[] = Array(PEAKS).fill(0)
const emptySlot = (take = 0): LoopSlot => ({ mode: 'empty', next: null, canUndo: false, length: 0, bars: 4, bpm: 0, peaks: NO_PEAKS, level: 1, saved: null, take })
const isBars = (b: unknown): b is LoopBars => LOOP_BARS.includes(b as LoopBars)
const cleanLevel = (v: unknown) => (Number.isFinite(v) ? Math.max(0, Math.min(1.25, v as number)) : 1)

const WORKLET = `
const CHUNK = 65536
const EDGE = 0.02 // how fast playing opens and closes (about 1 ms), so it never clicks
class VxLooper extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = null
    this.undo = null
    this.len = 0
    this.start = 0          // frame of loop position 0
    this.playing = false
    this.playFrom = 0       // playback starts at this frame
    this.launch = -1        // the loop starts again from its top at this frame
    this.wait = null        // a REC waiting for its bar: { at, len, lat, buf, undo }
    this.rec = null         // { from, to, add } frames in input time
    this.lat = 0
    this.snap = null        // { at, left } undo copy in progress
    this.restore = null     // { at, left }
    this.peaks = new Float32Array(${PEAKS})
    this.gain = 1
    this.target = 1
    this.amp = 0
    this.tick = 0
    this.port.onmessage = (e) => this.cmd(e.data)
  }
  cmd(m) {
    if (m.type === 'rec') {
      this.wait = m
    } else if (m.type === 'when') {
      // The bar moved (the clock jumped) before what waits for it.
      if (this.wait) this.wait.at = m.at
      else if (this.rec && this.rec.add && this.rec.from > currentFrame) this.rec.from = m.at + this.lat
      if (this.launch >= 0) this.launch = m.at
    } else if (m.type === 'overdub') {
      if (!this.len) return
      this.lat = m.lat
      this.rec = { from: m.at + m.lat, to: Infinity, add: true }
      this.snap = { at: this.pos(m.at), left: this.len }
    } else if (m.type === 'end') {
      if (this.rec) this.rec.to = m.at + this.lat
    } else if (m.type === 'play') {
      this.launch = m.at
    } else if (m.type === 'cancel') {
      // Called off before its bar: what was playing goes on.
      this.wait = null
      this.launch = -1
      if (this.rec && this.rec.add && this.rec.from > currentFrame) this.rec = null
    } else if (m.type === 'stop') {
      this.playing = false
      this.launch = -1
      this.wait = null
      this.rec = null
    } else if (m.type === 'undo') {
      this.rec = null
      this.restore = { at: 0, left: this.len }
    } else if (m.type === 'clear') {
      this.rec = null
      this.wait = null
      this.launch = -1
      this.playing = false
      this.snap = this.restore = this.recomputePeaks = null
      this.len = 0
      this.buf = this.undo = null
      this.peaks.fill(0)
    } else if (m.type === 'level') {
      this.target = m.value
    } else if (m.type === 'export') {
      this.exportJob = { at: 0, out: m.out }
    } else if (m.type === 'load') {
      // A saved loop coming back: its memory as it is, then its shape is measured.
      this.rec = this.wait = this.snap = this.restore = null
      this.launch = -1
      this.playing = false
      this.buf = m.buf
      this.undo = m.undo
      this.len = m.buf[0].length
      this.recomputePeaks = { at: 0 }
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
      if (end >= this.len) { this.recomputePeaks = null; this.port.postMessage({ type: 'peaks', peaks: this.peaks.slice() }) }
    }
    if (this.exportJob) {
      const j = this.exportJob
      const size = this.len ? Math.min(this.len, j.out[0].length) : 0
      const end = Math.min(size, j.at + CHUNK)
      for (let c = 0; c < 2 && size; c++) j.out[c].set(this.buf[c].subarray(j.at, end), j.at)
      j.at = end
      if (end >= size) { this.port.postMessage({ type: 'export', left: j.out[0], right: j.out[1] }, [j.out[0].buffer, j.out[1].buffer]); this.exportJob = null }
    }
    for (let i = 0; i < n; i++) {
      const f = f0 + i
      if (this.wait && f >= this.wait.at) {
        // The bar of a REC: the new take takes the loop's place.
        const w = this.wait
        this.wait = null
        this.launch = -1
        this.snap = this.restore = this.recomputePeaks = null
        this.buf = w.buf
        this.undo = w.undo
        this.len = w.len
        this.start = w.at
        this.lat = w.lat
        this.playing = true
        this.playFrom = w.at + w.len
        this.amp = 0
        this.rec = { from: w.at + w.lat, to: w.at + w.lat + w.len, add: false }
        this.peaks.fill(0)
        this.port.postMessage({ type: 'began' })
      }
      if (this.launch >= 0 && f >= this.launch) {
        this.start = this.launch
        this.playFrom = this.launch
        this.launch = -1
        this.playing = this.len > 0
        this.port.postMessage({ type: 'began' })
      }
      this.gain += (this.target - this.gain) * 0.002
      const open = this.playing && f >= this.playFrom
      this.amp += ((open ? 1 : 0) - this.amp) * EDGE
      if (this.len && this.amp > 0.0005) {
        const p = this.pos(f)
        out[0][i] = this.buf[0][p] * this.gain * this.amp
        out[1][i] = this.buf[1][p] * this.gain * this.amp
      } else {
        out[0][i] = 0
        out[1][i] = 0
      }
      const r = this.rec
      if (r && r.add && !r.began && f >= r.from) {
        r.began = true
        this.port.postMessage({ type: 'began' })
      }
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
        this.port.postMessage({ type: 'done' })
        this.port.postMessage({ type: 'peaks', peaks: this.peaks.slice() })
      }
    }
    // While recording, the shape is sent ~10 times a second.
    if (this.rec && ++this.tick % 37 === 0) this.port.postMessage({ type: 'peaks', peaks: this.peaks.slice() })
    return true
  }
}
registerProcessor('vx-looper', VxLooper)
`

let ready: Promise<void> | null = null

function saved(): { bars?: LoopBars; post?: boolean } {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

/** What the state does not show of a loop. */
interface Track {
  node: AudioWorkletNode | null
  /** Frame of the bar an armed key waits for, and what happens when the worklet says it has come. */
  at: number
  then: (() => void) | null
  /** Mode to go back to when the armed key is called off. */
  back: LooperMode
  /** What UNDO takes back. */
  last: 'rec' | 'overdub' | null
  /** Frame of the loop's top, for the playhead. */
  start: number
  /** The clock's epoch a take was recorded in. */
  epoch: number
  /** Playing when the JAM stopped: PLAY brings it back. */
  resume: boolean
  exports: ((s: Sound) => void)[]
}

class Looper extends Store<LooperState> {
  private tracks: Track[]
  private out: GainNode
  private epoch = clock.get().epoch
  private running = clock.get().playing

  constructor() {
    const s = saved()
    super({
      slots: LOOPS.map(() => emptySlot()),
      active: 0,
      bars: isBars(s.bars) ? s.bars : 4,
      post: s.post === true,
      error: null,
    })
    this.tracks = LOOPS.map(() => ({ node: null, at: 0, then: null, back: 'empty', last: null, start: 0, epoch: 0, resume: false, exports: [] }))
    this.out = mixer.ctx.createGain()
    this.out.connect(jam.strip.audioin.input)
    // A loop on the clock or about to be: the strip is on before it sounds.
    const sounding = () => this.state.slots.some((s) => s.next !== null || (s.mode !== 'empty' && s.mode !== 'stopped'))
    jam.strip.audioin.users.add(sounding)
    this.subscribe(() => sounding() && jam.strip.audioin.wake())
    clock.subscribe(() => this.clockMoved())
  }

  private slot(i: number): LoopSlot {
    return this.state.slots[i]
  }

  private patch(i: number, change: Partial<LoopSlot>): void {
    this.set({ slots: this.state.slots.map((s, k) => (k === i ? { ...s, ...change } : s)) })
  }

  /** A loop's worklet, made the first time it is used. */
  private async ensure(i: number): Promise<AudioWorkletNode> {
    const t = this.tracks[i]
    if (t.node) return t.node
    const ctx = mixer.ctx
    if (!ready) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
      ready = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
    }
    await ready
    if (t.node) return t.node
    const node = new AudioWorkletNode(ctx, 'vx-looper', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' })
    node.port.onmessage = (e) => this.message(i, e.data)
    node.connect(this.out)
    node.port.postMessage({ type: 'level', value: this.slot(i).level })
    t.node = node
    this.tap.connect(node)
    return node
  }

  /** Where REC listens. */
  private get tap(): AudioNode {
    return this.state.post ? audioIn.preMonitor : audioIn.signal
  }

  private message(i: number, m: { type: string; peaks?: Float32Array; left?: Float32Array; right?: Float32Array }): void {
    const s = this.slot(i)
    if (m.type === 'began') {
      const { then } = this.tracks[i]
      this.tracks[i].then = null
      then?.()
    } else if (m.type === 'peaks') {
      if (!s.length) return // cleared meanwhile
      const max = Math.max(0.05, ...m.peaks!)
      this.patch(i, { peaks: Array.from(m.peaks!, (v) => v / max) })
    } else if (m.type === 'done') {
      if (!s.length) return
      const t = this.tracks[i]
      const waits = s.mode === 'armed' && s.next !== 'end' // another key is armed already
      if (waits) t.back = 'play'
      this.patch(i, waits ? { take: s.take + 1 } : { mode: 'play', next: null, take: s.take + 1 })
      // The clock jumped during the take: onto the bars it has now.
      if (t.epoch !== clock.get().epoch) this.relaunch(i)
    } else if (m.type === 'export') this.tracks[i].exports.shift()?.({ left: m.left!, right: m.right! })
  }

  // ───────────────────────── on the clock ─────────────────────────

  /** Frame of the next bar of the JAM clock, at least `lead` seconds away. */
  private nextBar(lead = 0.05): number {
    const ctx = mixer.ctx
    const beat = clock.beatAt(ctx.currentTime + lead)
    const bar = Math.max(0, Math.ceil(beat / BEATS_PER_BAR - 1e-9)) * BEATS_PER_BAR
    return Math.round(clock.timeOf(bar) * ctx.sampleRate)
  }

  private latencyFrames(): number {
    return Math.round(((audioIn.get().latency ?? 0) / 1000) * mixer.ctx.sampleRate)
  }

  /** Shows what waits for the bar, and does `then` when it comes. */
  private arm(i: number, next: LoopSlot['next'], frame: number, then: () => void): void {
    const t = this.tracks[i]
    const s = this.slot(i)
    if (s.mode !== 'armed') t.back = s.mode
    t.at = frame
    t.then = then
    this.patch(i, { mode: 'armed', next })
    this.set({ error: null })
  }

  /** The same key again before its bar: called off. */
  private callOff(i: number): void {
    const t = this.tracks[i]
    t.then = null
    t.node?.port.postMessage({ type: 'cancel' })
    this.patch(i, { mode: t.back, next: null })
  }

  private clockMoved(): void {
    const { playing, epoch } = clock.get()
    const was = this.running
    const jumped = epoch !== this.epoch
    this.running = playing
    this.epoch = epoch
    if (was && !playing) return this.tracks.forEach((_, i) => this.halt(i, true))
    if (!playing || !jumped) return
    this.tracks.forEach((t, i) => {
      const s = this.slot(i)
      if (!was) {
        if (t.resume && s.length) this.relaunch(i)
        t.resume = false
      } else if (s.mode === 'play') this.relaunch(i)
      else if (s.mode === 'armed' && s.next !== 'end' && t.node) {
        // What waits for a bar waits for the new one; a loop playing under it starts again there too.
        t.at = this.nextBar(0.005)
        if (t.back === 'play' && s.next === 'overdub') t.node.port.postMessage({ type: 'play', at: t.at })
        t.node.port.postMessage({ type: 'when', at: t.at })
        if (s.next !== 'rec') t.start = t.at
      }
    })
  }

  /** From the top of the loop on the next bar. What was playing goes on until there. */
  private relaunch(i: number): void {
    const t = this.tracks[i]
    const frame = this.nextBar(0.005)
    t.node?.port.postMessage({ type: 'play', at: frame })
    t.start = frame
    if (this.slot(i).mode !== 'play') this.patch(i, { mode: 'play', next: null })
  }

  /** Quiet now. A half-made take is thrown away; `keep`: PLAY of the JAM brings the loop back. */
  private halt(i: number, keep: boolean): void {
    const t = this.tracks[i]
    const s = this.slot(i)
    if (s.mode === 'empty' || s.mode === 'stopped') return
    if (s.mode === 'rec' || (s.mode === 'armed' && t.back === 'rec')) return this.clear(i)
    if (s.mode === 'armed' && s.next === 'rec' && !s.length) return this.callOff(i)
    const sounding = s.mode !== 'armed' || t.back !== 'stopped' || s.next === 'play'
    t.then = null
    t.node?.port.postMessage({ type: 'stop' })
    t.resume = keep && sounding
    this.patch(i, { mode: 'stopped', next: null, take: s.mode === 'overdub' || s.next === 'end' ? s.take + 1 : s.take })
  }

  /** It is never opened from here: a microphone by the speakers would feed back. */
  private needInput(): boolean {
    if (audioIn.get().on) return true
    this.set({ error: 'Turn INPUT on first.' })
    return false
  }

  private needClock(): boolean {
    if (clock.get().playing) return true
    this.set({ error: 'Press PLAY on the JAM first: loops start on its bars.' })
    return false
  }

  // ───────────────────────── the keys ─────────────────────────

  select(i: number): void {
    this.set({ active: i })
  }

  /** REC: a new loop of LENGTH bars from the next bar, in place of the one there. */
  async rec(i = this.state.active): Promise<void> {
    const s = this.slot(i)
    if (s.mode === 'armed' && s.next === 'rec') return this.callOff(i)
    if (!this.needInput() || !this.needClock()) return
    const { bars } = this.state
    const { bpm } = clock.get()
    const ctx = mixer.ctx
    const len = Math.round(((bars * BEATS_PER_BAR * 60) / bpm) * ctx.sampleRate)
    if (len > MAX_SECONDS * ctx.sampleRate) {
      this.set({ error: `${bars} bars at ${bpm.toFixed(0)} BPM is longer than ${MAX_SECONDS} s: pick fewer bars.` })
      return
    }
    const node = await this.ensure(i)
    if (!clock.get().playing) return
    const mem = () => [new Float32Array(len), new Float32Array(len)]
    const buf = mem()
    const undo = mem()
    const frame = this.nextBar()
    node.port.postMessage({ type: 'rec', at: frame, len, lat: this.latencyFrames(), buf, undo }, [...buf, ...undo].map((x) => x.buffer))
    this.arm(i, 'rec', frame, () => {
      const t = this.tracks[i]
      t.last = 'rec'
      t.start = t.at
      t.epoch = clock.get().epoch
      this.patch(i, { mode: 'rec', next: null, canUndo: true, length: len / ctx.sampleRate, bars, bpm, peaks: NO_PEAKS, saved: null })
    })
  }

  /** OVR: adds on top from the next bar; pressed again, it ends on the next bar. */
  async overdub(i = this.state.active): Promise<void> {
    const s = this.slot(i)
    if (s.mode === 'armed' && s.next === 'overdub') return this.callOff(i)
    if (!s.length || s.mode === 'rec' || (s.mode === 'armed' && s.next === 'end')) return
    const t = this.tracks[i]
    if (s.mode === 'overdub') {
      const frame = this.nextBar()
      t.node!.port.postMessage({ type: 'end', at: frame })
      return this.arm(i, 'end', frame, () => undefined) // the worklet says when it is done
    }
    if (!this.needInput() || !this.needClock()) return
    const node = await this.ensure(i)
    if (!clock.get().playing) return
    if (s.mode === 'armed') this.callOff(i)
    const frame = this.nextBar()
    if (this.slot(i).mode === 'stopped') {
      node.port.postMessage({ type: 'play', at: frame })
      t.start = frame
    }
    node.port.postMessage({ type: 'overdub', at: frame, lat: this.latencyFrames() })
    this.arm(i, 'overdub', frame, () => {
      t.last = 'overdub'
      t.epoch = clock.get().epoch
      this.patch(i, { mode: 'overdub', next: null, canUndo: true, saved: null })
    })
  }

  /** PLAY: from the top of the loop on the next bar. Playing: stops now. */
  async togglePlay(i = this.state.active): Promise<void> {
    const s = this.slot(i)
    if (!s.length) return
    if (s.mode === 'armed' && s.next === 'play') return this.callOff(i)
    if (s.mode !== 'stopped') return this.halt(i, false)
    if (!this.needClock()) return
    const node = await this.ensure(i)
    const frame = this.nextBar()
    node.port.postMessage({ type: 'play', at: frame })
    this.tracks[i].start = frame
    this.arm(i, 'play', frame, () => this.patch(i, { mode: 'play', next: null }))
  }

  undo(i = this.state.active): void {
    const t = this.tracks[i]
    const s = this.slot(i)
    if (!t.node || !s.canUndo) return
    if (s.mode === 'armed') this.callOff(i)
    if (t.last === 'rec') return this.clear(i)
    t.node.port.postMessage({ type: 'undo' })
    this.patch(i, { canUndo: false, mode: this.slot(i).mode === 'stopped' ? 'stopped' : 'play', next: null, take: s.take + 1 })
  }

  clear(i = this.state.active): void {
    const t = this.tracks[i]
    t.then = null
    t.last = null
    t.resume = false
    t.node?.port.postMessage({ type: 'clear' })
    this.patch(i, { ...emptySlot(this.slot(i).take + 1), level: this.slot(i).level })
  }

  dismissError(): void {
    this.set({ error: null })
  }

  setBars(bars: LoopBars): void {
    this.set({ bars })
    this.persist()
  }

  setPost(post: boolean): void {
    if (post === this.state.post) return
    const from = this.tap
    this.set({ post })
    for (const { node } of this.tracks) {
      if (!node) continue
      from.disconnect(node)
      this.tap.connect(node)
    }
    this.persist()
  }

  setLevel(i: number, level: number): void {
    this.patch(i, { level })
    this.tracks[i].node?.port.postMessage({ type: 'level', value: level })
  }

  /** Where a loop is, 0..1 (for the playhead; the recording head during REC), or null. */
  position(i: number): number | null {
    const s = this.slot(i)
    const t = this.tracks[i]
    if (!s.length || s.mode === 'stopped' || (s.mode === 'armed' && (t.back === 'stopped' || t.back === 'empty'))) return null
    const p = (mixer.ctx.currentTime - (s.mode === 'rec' ? 0 : mixer.ctx.outputLatency || 0) - t.start / mixer.ctx.sampleRate) / s.length
    return p - Math.floor(p)
  }

  // ───────────────────────── kept and saved ─────────────────────────

  /** A loop's sound (a copy), or null when there is none. */
  async audio(i: number): Promise<Sound | null> {
    const { node, exports } = this.tracks[i]
    const s = this.slot(i)
    if (!node || !s.length || s.mode === 'rec') return null
    const size = Math.round(s.length * mixer.ctx.sampleRate)
    const out = [new Float32Array(size), new Float32Array(size)]
    return new Promise((resolve) => {
      exports.push(resolve)
      node.port.postMessage({ type: 'export', out }, out.map((x) => x.buffer))
    })
  }

  /** What a LIVE SESSION keeps besides the sounds. */
  snapshot(): { bars: LoopBars; post: boolean; level: number; loops?: { bars: LoopBars; bpm: number; level: number }[] } {
    const { bars, post, slots } = this.state
    return { bars, post, level: slots[0].level, loops: slots.map((s) => ({ bars: s.bars, bpm: s.bpm, level: s.level })) }
  }

  /** A LIVE SESSION opened: settings, and its loops (stopped: PLAY starts them on a bar) or none. */
  async restore(s: Partial<ReturnType<Looper['snapshot']>>, sounds: (Sound | null)[]): Promise<void> {
    const bars = isBars(s.bars) ? s.bars : 4
    this.setBars(bars)
    this.setPost(s.post === true)
    this.set({ active: 0, error: null })
    for (let i = 0; i < LOOPS.length; i++) {
      if (this.slot(i).mode !== 'empty') this.clear(i)
      const kept = s.loops?.[i]
      this.setLevel(i, cleanLevel(kept?.level ?? (i === 0 ? s.level : 1)))
      const sound = sounds[i]
      if (!sound?.left.length) continue
      const node = await this.ensure(i)
      const size = Math.min(sound.left.length, MAX_SECONDS * mixer.ctx.sampleRate)
      const buf = [sound.left.slice(0, size), sound.right.slice(0, size)]
      const undo = [new Float32Array(size), new Float32Array(size)]
      node.port.postMessage({ type: 'load', buf, undo }, [...buf, ...undo].map((x) => x.buffer))
      const length = size / mixer.ctx.sampleRate
      const made = isBars(kept?.bars) ? kept!.bars : bars
      this.patch(i, { mode: 'stopped', length, bars: made, bpm: kept?.bpm || (made * BEATS_PER_BAR * 60) / length })
    }
  }

  /** SAVE: a loop as a WAV on the first free pad of the Sampler. */
  async saveToSampler(i = this.state.active): Promise<number | null> {
    const s = this.slot(i)
    const pad = sampler.get().pads.slice(0, PADS).findIndex((p) => p?.name === null)
    if (pad < 0) {
      this.set({ error: 'Every Sampler pad is taken: clear one first.' })
      return null
    }
    const data = await this.audio(i)
    if (!data) return null
    const ctx = mixer.ctx
    const buffer = ctx.createBuffer(2, data.left.length, ctx.sampleRate)
    buffer.copyToChannel(data.left as Float32Array<ArrayBuffer>, 0)
    buffer.copyToChannel(data.right as Float32Array<ArrayBuffer>, 1)
    const name = `JAM loop ${LOOPS[i]} ${s.bars} bar${s.bars > 1 ? 's' : ''} ${s.bpm.toFixed(0)} BPM`
    const ok = await sampler.load(pad, new File([toWav(buffer)], name + '.wav', { type: 'audio/wav' }), false)
    if (ok) this.patch(i, { saved: pad })
    else this.set({ error: 'The Sampler could not take the loop.' })
    return ok ? pad : null
  }

  /** PANIC: every loop goes quiet (they stay; PLAY brings them back). */
  panic(): void {
    this.tracks.forEach((t, i) => {
      this.halt(i, false)
      t.resume = false
    })
  }

  private persist(): void {
    const { bars, post } = this.state
    try {
      localStorage.setItem(LS, JSON.stringify({ bars, post }))
    } catch {
      /* not remembered */
    }
  }
}

export const looper = new Looper()
