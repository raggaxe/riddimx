import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { clock } from './clock'
import { scheduler } from './scheduler'
import { jam } from './jam'
import { playVoice, type SoundId, type Voice } from './synth'

/**
 * JAM instruments: three tracks (BASS, ORGAN, LEAD), each a loop of 1–16 bars of notes kept in beats,
 * so a new BPM moves nothing. The track picked on screen is the one the MIDI keyboard (and the keys
 * beside the piano roll) play; with REC on and the clock running, what is played is written into its
 * loop on top of what is there (overdub), on the nearest grid step when QUANT is on.
 *
 *   voice ─► track (level, mute) ─► bus ─► the INSTRUMENT strip (level, CUE, AUX, A / B / M)
 *
 * No stuck notes: every live note is remembered; the sustain pedal only holds note-offs; switching
 * track, losing the MIDI device or PANIC lets go of everything.
 */
export type TrackId = 'bass' | 'organ' | 'lead'
export const TRACKS: { id: TrackId; label: string; sound: SoundId; mono: boolean; base: number }[] = [
  { id: 'bass', label: 'BASS', sound: 'bass', mono: true, base: 28 }, // E1
  { id: 'organ', label: 'ORGAN', sound: 'organ', mono: false, base: 48 }, // C3
  { id: 'lead', label: 'LEAD', sound: 'lead', mono: false, base: 60 }, // C4
]
export const BARS = [1, 2, 4, 8, 16] as const
export type Bars = (typeof BARS)[number]
/** Grid for recording and for notes drawn on the roll, in beats (0 = free). */
/** Free, 1/32, 1/16, 1/8 and 1/4 (in beats): the grid notes are drawn on and playing snaps to. */
export const QUANTS = [0, 0.125, 0.25, 0.5, 1] as const
export type Quant = (typeof QUANTS)[number]
/** Rows the compact roll shows from the track's base note. */
export const ROLL_SPAN = 24

export interface Note {
  beat: number // from the start of the loop
  length: number // beats
  pitch: number // MIDI note
  vel: number // 0..1
}

export interface TrackState {
  notes: Note[]
  bars: Bars
  mute: boolean
  level: number // 0..1.25
  /** Octave shift of what is played on it (and of the rows the roll shows): −3..+3. */
  oct: number
}

export interface InstrumentState {
  tracks: Record<TrackId, TrackState>
  active: TrackId
  quant: Quant
  /** How far a played note goes toward the grid, 0..1 (the AMOUNT %): 1 = onto it, 0.5 = half-way, 0 = as played. */
  quantAmt: number
  /** Name of the MIDI device that plays the instruments (its notes no longer trigger mapped actions). */
  device: string | null
  /** Notes held now on the active track (for the keys beside the roll). */
  held: number[]
}

const LS = 'vx_jam_inst'
const MAX_VOICES = 32
const MIN_LENGTH = 1 / 16
const BEND_CENTS = 200
const MOD_CENTS = 30
const UNDO_MAX = 50

const fresh = (): TrackState => ({ notes: [], bars: 1, mute: false, level: 1, oct: 0 })

/** Something to start from on the bass: a one-bar line in E minor. */
function starter(): TrackState {
  const n = (beat: number, length: number, pitch: number): Note => ({ beat, length, pitch, vel: 0.85 })
  return { ...fresh(), bars: 2, notes: [n(0, 0.75, 40), n(1, 0.5, 40), n(1.5, 0.5, 43), n(2.5, 1, 45), n(4, 0.75, 40), n(5, 0.5, 47), n(5.5, 0.5, 45), n(6.5, 1, 43)] }
}

function cleanTrack(t: Partial<TrackState> | undefined, base: TrackState): TrackState {
  if (!t) return base
  const bars = BARS.includes(t.bars as Bars) ? (t.bars as Bars) : 1
  const notes = (Array.isArray(t.notes) ? t.notes : [])
    .filter((n) => n && Number.isFinite(n.beat) && Number.isFinite(n.length) && Number.isFinite(n.pitch))
    .map((n) => ({ beat: Math.max(0, n.beat), length: clamp(n.length, MIN_LENGTH, 64), pitch: clamp(Math.round(n.pitch), 0, 127), vel: clamp(Number(n.vel) || 0.8, 0.05, 1) }))
  return { notes, bars, mute: t.mute === true, level: clamp(Number(t.level ?? 1), 0, 1.25), oct: clamp(Math.round(Number(t.oct) || 0), -3, 3) }
}

function saved(): Partial<InstrumentState> {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

interface Live {
  voice: Voice
  /** Recording: where it started (absolute clock beat, before quantize) and its velocity. */
  rec: { beat: number; vel: number } | null
}

interface TrackNodes {
  out: GainNode
  bend: ConstantSourceNode
  mod: GainNode
  detune: GainNode
}

/** MIDI from the instrument device, handed over by midi.ts (see `instrumentInput` there). */
export interface MidiSink {
  device: string | null
  message: ((type: number, channel: number, d1: number, d2: number, stamp: number) => void) | null
  allOff: (() => void) | null
}

class Instrument extends Store<InstrumentState> {
  private nodes: Record<TrackId, TrackNodes>
  private bus: GainNode
  private live = new Map<number, Live>() // key: the note as played (after the octave shift)
  private sustained = new Set<number>()
  private sustain = false
  private voices = new Set<Voice>()
  /** What each change to a track's loop replaced, the last on top (UNDO, up to UNDO_MAX). */
  private history: Record<TrackId, { notes: Note[]; bars: Bars }[]> = { bass: [], organ: [], lead: [] }
  /** A note just recorded is already sounding live: its first pass is not played again. */
  private skip = new WeakMap<Note, number>()
  readonly sink: MidiSink = { device: null, message: null, allOff: null }

  constructor() {
    const s = saved()
    const tracks = Object.fromEntries(TRACKS.map(({ id }) => [id, s.tracks?.[id] ? cleanTrack(s.tracks[id], fresh()) : id === 'bass' ? starter() : fresh()])) as Record<TrackId, TrackState>
    super({
      tracks,
      active: TRACKS.some((t) => t.id === s.active) ? (s.active as TrackId) : 'bass',
      quant: QUANTS.includes(s.quant as Quant) ? (s.quant as Quant) : 0.25,
      quantAmt: typeof s.quantAmt === 'number' && Number.isFinite(s.quantAmt) ? clamp(s.quantAmt, 0, 1) : 1,
      device: typeof s.device === 'string' ? s.device : null,
      held: [],
    })
    const ctx = mixer.ctx
    this.bus = ctx.createGain()
    this.bus.connect(jam.strip.instrument.input)
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 5.6
    lfo.start()
    this.nodes = Object.fromEntries(
      TRACKS.map(({ id }) => {
        const out = ctx.createGain()
        out.connect(this.bus)
        const detune = ctx.createGain()
        const bend = ctx.createConstantSource()
        bend.offset.value = 0
        bend.connect(detune)
        bend.start()
        const mod = ctx.createGain()
        mod.gain.value = 0
        lfo.connect(mod).connect(detune)
        return [id, { out, bend, mod, detune }]
      }),
    ) as Record<TrackId, TrackNodes>
    this.applyTracks()
    this.sink.device = this.state.device
    this.sink.message = (type, ch, d1, d2, stamp) => this.midi(type, d1, d2, stamp)
    this.sink.allOff = () => this.allOff()
    scheduler.add((from, to, timeOf) => this.schedule(from, to, timeOf))
  }

  // ───────────────────────── playing ─────────────────────────

  private spec(id: TrackId) {
    return TRACKS.find((t) => t.id === id)!
  }

  private start(id: TrackId, note: number, velocity: number, when: number): Voice {
    const n = this.nodes[id]
    if (this.voices.size >= MAX_VOICES) {
      // Steal the oldest.
      let oldest: Voice | null = null
      for (const v of this.voices) if (!oldest || v.started < oldest.started) oldest = v
      oldest?.kill()
      if (oldest) this.voices.delete(oldest)
    }
    const voice = playVoice(this.spec(id).sound, { ctx: mixer.ctx, out: n.out, detune: n.detune, note, velocity, when })
    this.voices.add(voice)
    voice.onended = () => this.voices.delete(voice)
    return voice
  }

  /** The time a player hears now (the beat they play against). */
  private heardBeat(at = mixer.ctx.currentTime): number {
    const ctx = mixer.ctx
    return clock.beatAt(at - (ctx.outputLatency || ctx.baseLatency || 0))
  }

  /** A key pressed (MIDI or on screen): `note` as played, before the track's octave shift. */
  noteOn(key: number, velocity = 0.85, at?: number): void {
    const id = this.state.active
    const t = this.state.tracks[id]
    const note = clamp(key + t.oct * 12, 0, 127)
    this.release(note)
    if (this.spec(id).mono) for (const k of [...this.live.keys()]) this.release(k)
    const now = mixer.ctx.currentTime
    const voice = this.start(id, note, velocity, now)
    const recording = jam.get().rec && clock.get().playing
    this.live.set(note, { voice, rec: recording ? { beat: this.heardBeat(at ?? now), vel: velocity } : null })
    this.sustained.delete(note)
    this.set({ held: [...this.live.keys()] })
  }

  noteOff(key: number, at?: number): void {
    const note = clamp(key + this.state.tracks[this.state.active].oct * 12, 0, 127)
    if (this.sustain && this.live.has(note)) {
      this.sustained.add(note)
      return
    }
    this.release(note, at)
  }

  /** Lets a live note go; writes it into the loop if it was being recorded. */
  private release(note: number, at?: number): void {
    const l = this.live.get(note)
    if (!l) return
    this.live.delete(note)
    l.voice.release(mixer.ctx.currentTime)
    if (l.rec) this.write(note, l.rec.beat, this.heardBeat(at), l.rec.vel)
    this.set({ held: [...this.live.keys()] })
  }

  private write(pitch: number, from: number, to: number, vel: number): void {
    const id = this.state.active
    const t = this.state.tracks[id]
    const loop = t.bars * 4
    const q = this.state.quant
    const amt = this.state.quantAmt
    const start = q ? from + (Math.round(from / q) * q - from) * amt : from
    const length = clamp(q ? to - from + (Math.max(q, Math.round((to - from) / q) * q) - (to - from)) * amt : to - from, MIN_LENGTH, loop)
    const note: Note = { beat: ((start % loop) + loop) % loop, length, pitch, vel }
    // If quantize moved it later than now, its first pass would sound twice: skip that one.
    this.skip.set(note, start)
    this.checkpoint(id)
    this.setTrack(id, { notes: [...t.notes, note] })
  }

  private midi(type: number, d1: number, d2: number, stamp: number): void {
    const at = mixer.ctx.currentTime - Math.max(0, performance.now() - stamp) / 1000
    if (type === 0x90 && d2 > 0) this.noteOn(d1, d2 / 127, at)
    else if (type === 0x80 || type === 0x90) this.noteOff(d1, at)
    else if (type === 0xb0 && d1 === 64) this.setSustain(d2 >= 64)
    else if (type === 0xb0 && d1 === 1) this.setMod(d2 / 127)
    else if (type === 0xb0 && (d1 === 123 || d1 === 120)) this.allOff()
    else if (type === 0xe0) this.setBend((((d2 << 7) | d1) - 8192) / 8192)
  }

  setSustain(on: boolean): void {
    this.sustain = on
    if (!on) {
      for (const n of [...this.sustained]) this.release(n)
      this.sustained.clear()
    }
  }

  /** Pitch wheel of the active track: −1..1 is ±2 semitones. */
  setBend(v: number): void {
    this.nodes[this.state.active].bend.offset.setTargetAtTime(clamp(v, -1, 1) * BEND_CENTS, mixer.ctx.currentTime, 0.005)
  }

  /** Mod wheel of the active track: vibrato depth. */
  setMod(v: number): void {
    this.nodes[this.state.active].mod.gain.setTargetAtTime(clamp(v, 0, 1) * MOD_CENTS, mixer.ctx.currentTime, 0.02)
  }

  /** Every live note let go (written if recording), sustain up, wheels back. */
  allOff(): void {
    this.sustain = false
    this.sustained.clear()
    for (const n of [...this.live.keys()]) this.release(n)
    const now = mixer.ctx.currentTime
    for (const { id } of TRACKS) {
      this.nodes[id].bend.offset.setTargetAtTime(0, now, 0.005)
      this.nodes[id].mod.gain.setTargetAtTime(0, now, 0.005)
    }
  }

  private schedule(from: number, to: number, timeOf: (b: number) => number): void {
    const now = mixer.ctx.currentTime
    for (const { id } of TRACKS) {
      const t = this.state.tracks[id]
      if (t.mute || !t.notes.length) continue
      const loop = t.bars * 4
      for (const n of t.notes) {
        if (n.beat >= loop) continue
        for (let m = Math.ceil((from - n.beat) / loop - 1e-9); n.beat + m * loop < to; m++) {
          const start = n.beat + m * loop
          const skipAt = this.skip.get(n)
          if (skipAt !== undefined) {
            this.skip.delete(n)
            if (Math.abs(skipAt - start) < 1e-6) continue
          }
          const when = timeOf(start)
          if (when < now) continue
          const voice = this.start(id, n.pitch, n.vel, when)
          voice.release(timeOf(start + Math.min(n.length, loop)))
        }
      }
    }
  }

  private applyTracks(): void {
    const now = mixer.ctx.currentTime
    for (const { id } of TRACKS) {
      const t = this.state.tracks[id]
      this.nodes[id].out.gain.setTargetAtTime(t.mute ? 0 : t.level, now, 0.005)
    }
  }

  // ───────────────────────── editing ─────────────────────────

  setActive(active: TrackId): void {
    if (active === this.state.active) return
    this.allOff()
    this.set({ active })
    this.persist()
  }

  setDevice(device: string | null): void {
    this.allOff()
    this.sink.device = device
    this.set({ device })
    this.persist()
  }

  setQuant(quant: Quant): void {
    this.set({ quant })
    this.persist()
  }

  setQuantAmt(quantAmt: number): void {
    this.set({ quantAmt: clamp(Math.round(quantAmt * 100) / 100, 0, 1) })
    this.persist()
  }

  setOct(oct: number): void {
    this.allOff()
    this.setTrack(this.state.active, { oct: clamp(oct, -3, 3) })
  }

  setBars(bars: Bars): void {
    const id = this.state.active
    const t = this.state.tracks[id]
    const was = t.bars * 4
    const loop = bars * 4
    let notes = t.notes.filter((n) => n.beat < was)
    // A longer loop starts as copies of the one there.
    if (bars === t.bars) return
    this.checkpoint(id)
    if (loop > was) for (let k = 1; k * was < loop; k++) notes = notes.concat(t.notes.filter((n) => n.beat < was).map((n) => ({ ...n, beat: n.beat + k * was })))
    else notes = notes.filter((n) => n.beat < loop)
    this.setTrack(id, { bars, notes })
  }

  toggleMute(id: TrackId): void {
    this.setTrack(id, { mute: !this.state.tracks[id].mute })
  }

  setLevel(id: TrackId, level: number): void {
    this.setTrack(id, { level: clamp(level, 0, 1.25) })
  }

  /**
   * A track's loop replaced by notes from a .mid file (beats from the file's start): the loop gets the
   * fewest bars that hold them (up to 16, later notes are left out) and the roll moves to their octave.
   */
  setNotes(id: TrackId, notes: Note[]): void {
    const end = notes.reduce((m, n) => Math.max(m, n.beat + n.length), 4)
    const bars = BARS.find((b) => b * 4 >= end - 1e-6) ?? 16
    const loop = bars * 4
    const kept = notes
      .filter((n) => n.beat < loop)
      .map((n) => ({ beat: n.beat, length: clamp(Math.min(n.length, loop - n.beat), MIN_LENGTH, loop), pitch: clamp(Math.round(n.pitch), 0, 127), vel: clamp(n.vel, 0.05, 1) }))
    const low = kept.reduce((m, n) => Math.min(m, n.pitch), 127)
    const oct = kept.length ? clamp(Math.floor((low - this.spec(id).base) / 12), -3, 3) : this.state.tracks[id].oct
    if (id === this.state.active) this.allOff()
    this.checkpoint(id)
    this.setTrack(id, { notes: kept, bars, oct })
  }

  clear(): void {
    if (!this.state.tracks[this.state.active].notes.length) return
    this.checkpoint()
    this.setTrack(this.state.active, { notes: [] })
  }

  /** Before a change by hand: what UNDO goes back to. */
  checkpoint(id: TrackId = this.state.active): void {
    const { notes, bars } = this.state.tracks[id]
    const h = this.history[id]
    h.push({ notes, bars })
    if (h.length > UNDO_MAX) h.shift()
  }

  get canUndo(): boolean {
    return this.history[this.state.active].length > 0
  }

  undo(): void {
    const id = this.state.active
    const back = this.history[id].pop()
    if (back) this.setTrack(id, back)
  }

  addNote(note: Note): void {
    const t = this.state.tracks[this.state.active]
    this.setTrack(this.state.active, { notes: [...t.notes, note] })
  }

  /**
   * The active track's notes replaced (no UNDO step of its own: see checkpoint). Each is kept inside the
   * loop; one that needs no change stays the same object. Returns them in the order given.
   */
  replaceNotes(notes: Note[]): Note[] {
    const t = this.state.tracks[this.state.active]
    const loop = t.bars * 4
    const clean = notes.map((n) => {
      const beat = clamp(n.beat, 0, loop - MIN_LENGTH)
      const length = clamp(n.length, MIN_LENGTH, loop)
      const pitch = clamp(Math.round(n.pitch), 0, 127)
      const vel = clamp(n.vel, 0.05, 1)
      return beat === n.beat && length === n.length && pitch === n.pitch && vel === n.vel ? n : { beat, length, pitch, vel }
    })
    this.setTrack(this.state.active, { notes: clean })
    return clean
  }

  /** Where the active track's loop is now, in beats (for the roll's playhead), or null when stopped. */
  position(): number | null {
    if (!clock.get().playing) return null
    const loop = this.state.tracks[this.state.active].bars * 4
    const b = this.heardBeat()
    return ((b % loop) + loop) % loop
  }

  /** What a LIVE SESSION keeps (not the MIDI device: that belongs to the computer). */
  snapshot() {
    const { tracks, active, quant } = this.state
    return { tracks, active, quant }
  }

  restore(s: Partial<ReturnType<Instrument['snapshot']>>): void {
    this.allOff()
    this.history = { bass: [], organ: [], lead: [] }
    const tracks = Object.fromEntries(TRACKS.map(({ id }) => [id, cleanTrack(s.tracks?.[id], fresh())])) as Record<TrackId, TrackState>
    this.set({
      tracks,
      active: TRACKS.some((t) => t.id === s.active) ? (s.active as TrackId) : 'bass',
      quant: QUANTS.includes(s.quant as Quant) ? (s.quant as Quant) : 0.25,
    })
    this.applyTracks()
    this.persist()
  }

  /** PANIC: every voice silent now; the loops stay. */
  panic(): void {
    this.allOff()
    for (const v of this.voices) v.kill()
    this.voices.clear()
  }

  private setTrack(id: TrackId, change: Partial<TrackState>): void {
    this.set({ tracks: { ...this.state.tracks, [id]: { ...this.state.tracks[id], ...change } } })
    if ('mute' in change || 'level' in change) this.applyTracks()
    this.persist()
  }

  private persist(): void {
    const { tracks, active, quant, quantAmt, device } = this.state
    try {
      localStorage.setItem(LS, JSON.stringify({ tracks, active, quant, quantAmt, device }))
    } catch {
      /* not remembered */
    }
  }
}

export const instrument = new Instrument()
