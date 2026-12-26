import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { clock } from './clock'
import { scheduler } from './scheduler'
import { song, SONG_INST, type SongInst } from './song'
import { jam } from './jam'
import { PATCHES, patch, playVoice, warm, type NoteShape, type SoundId, type Voice } from './synth'
import { Shaper, type Colour } from './shaper'
import { decks } from './deck'
import { drums } from './drums'
import { findStyle } from './grooves'
import { keyOfNotes, parseKey } from './key'
import { soundsOf } from './stylesounds'
import { changeMode, LINE_BARS, makeLine, progression, type LineRecipe, type Mode } from './lines'

/**
 * JAM instruments: three tracks (BASS, KEYS, LEAD), each a loop of 1–16 bars of notes kept in beats,
 * so a new BPM moves nothing. The track picked on screen is the one the MIDI keyboard (and the keys
 * beside the piano roll) play; with REC on and the clock running, what is played is written into its
 * loop on top of what is there (overdub), on the nearest grid step when QUANT is on.
 *
 *   voice ─► EDIT SOUND (EQ, filter, drive, pan) ─► track (level, mute) ─► its own JAM strip (BASS, KEYS or LEAD: level, CUE, AUX, A / B / M)
 *
 * KEY: the key the three loops are written in. Another key moves all of them together, each kept in its
 * own register; AUTO takes the key of the deck on air (as heard: pitch and KEY SHIFT included) and, while
 * the clock runs, changes on the one of a bar.
 *
 * No stuck notes: every live note is remembered; the sustain pedal only holds note-offs; switching
 * track, losing the MIDI device or PANIC lets go of everything.
 */
export type TrackId = 'bass' | 'organ' | 'lead'
export const TRACKS: { id: TrackId; label: string; mono: boolean; base: number }[] = [
  { id: 'bass', label: 'BASS', mono: true, base: 28 }, // E1
  { id: 'organ', label: 'KEYS', mono: false, base: 48 }, // C3
  { id: 'lead', label: 'LEAD', mono: false, base: 60 }, // C4
]
export const BARS = [1, 2, 4, 8, 16] as const
export type Bars = (typeof BARS)[number]
/** Grid for recording and for notes drawn on the roll, in beats (0 = free). */
/** Free, 1/32, 1/16, 1/8 and 1/4 (in beats): the grid notes are drawn on and playing snaps to. */
export const QUANTS = [0, 0.125, 0.25, 0.5, 1] as const
export type Quant = (typeof QUANTS)[number]
/** Rows a roll shows before any zoom: two octaves. */
export const ROLL_SPAN = 24

export interface Note {
  beat: number // from the start of the loop
  length: number // beats
  pitch: number // MIDI note
  vel: number // 0..1
}

/** EDIT SOUND of a track: how its sound is shaped as it plays. */
export interface InstShape extends Colour, NoteShape {
  /** Semitones, -12…+12. */
  tune: number
}
export const FLAT_INST: InstShape = { tune: 0, attack: 0, decay: 1, release: 0, tone: 0, drive: 0, low: 0, mid: 0, high: 0, pan: 0 }
function cleanShape(x: unknown): InstShape {
  const v = (x ?? {}) as Partial<InstShape>
  const n = (k: keyof InstShape, lo: number, hi: number) => clamp(typeof v[k] === 'number' && Number.isFinite(v[k]) ? v[k] : FLAT_INST[k], lo, hi)
  return {
    tune: Math.round(n('tune', -12, 12)),
    attack: n('attack', 0, 1),
    decay: n('decay', 0.1, 1),
    release: n('release', 0, 1),
    tone: n('tone', -1, 1),
    drive: n('drive', 0, 1),
    low: n('low', -1, 1),
    mid: n('mid', -1, 1),
    high: n('high', -1, 1),
    pan: n('pan', -1, 1),
  }
}

export interface TrackState {
  notes: Note[]
  bars: Bars
  mute: boolean
  level: number // 0..1.25
  /** Octave shift of what is played on it (and of the rows the roll shows): −3..+3. */
  oct: number
  /** The line the LINES menu wrote here; null for notes of your own. */
  line: LineRecipe | null
  /** Which of the track's sounds plays it (PATCHES). */
  sound: SoundId
  shape: InstShape
}

export interface InstrumentState {
  /** The key the loops are in ("Em", "A"). */
  key: string
  /** AUTO: the key follows the deck on air. */
  autoKey: boolean
  /** The deck on air and the key heard from it (null: not known), or null when no deck plays. */
  deckKey: { deck: 'A' | 'B'; key: string | null } | null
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

const DEFAULT_KEY = 'Em'
/** Where each track's A sits: the tonic of any key falls in the octave above it, so going round the keys never drifts. */
const LOW_A: Record<TrackId, number> = { bass: 33, organ: 45, lead: 57 }
const tonicNote = (id: TrackId, tonic: number) => LOW_A[id] + ((tonic - 9 + 12) % 12)

const fresh = (id: TrackId): TrackState => ({ notes: [], bars: 1, mute: false, level: 1, oct: 0, line: null, sound: PATCHES[id][0].id, shape: FLAT_INST })

function cleanLine(l: Partial<LineRecipe> | null | undefined): LineRecipe | null {
  if (!l || typeof l.style !== 'string' || !findStyle(l.style) || !Array.isArray(l.prog)) return null
  const prog = l.prog.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
  if (![1, 2, 4].includes(prog.length)) return null
  return { style: l.style, take: Math.max(0, Math.floor(Number(l.take) || 0)), prog, ...(l.v === 2 && { v: 2 as const }), edited: l.edited === true }
}

/** The key said by what was saved, else the one its notes are in. */
function savedKey(key: unknown, tracks: Record<TrackId, TrackState>): string {
  if (typeof key === 'string' && parseKey(key)) return key
  return keyOfNotes(Object.values(tracks).flatMap((t) => t.notes)) ?? DEFAULT_KEY
}

/** Something to start from on the bass: a one-bar line in E minor. */
function starter(): TrackState {
  const n = (beat: number, length: number, pitch: number): Note => ({ beat, length, pitch, vel: 0.85 })
  return { ...fresh('bass'), bars: 2, notes: [n(0, 0.75, 40), n(1, 0.5, 40), n(1.5, 0.5, 43), n(2.5, 1, 45), n(4, 0.75, 40), n(5, 0.5, 47), n(5.5, 0.5, 45), n(6.5, 1, 43)] }
}

function cleanTrack(id: TrackId, t: Partial<TrackState> | undefined): TrackState {
  if (!t) return fresh(id)
  const bars = BARS.includes(t.bars as Bars) ? (t.bars as Bars) : 1
  const notes = (Array.isArray(t.notes) ? t.notes : [])
    .filter((n) => n && Number.isFinite(n.beat) && Number.isFinite(n.length) && Number.isFinite(n.pitch))
    .map((n) => ({ beat: Math.max(0, n.beat), length: clamp(n.length, MIN_LENGTH, 64), pitch: clamp(Math.round(n.pitch), 0, 127), vel: clamp(Number(n.vel) || 0.8, 0.05, 1) }))
  return { notes, bars, mute: t.mute === true, level: clamp(Number(t.level ?? 1), 0, 1.25), oct: clamp(Math.round(Number(t.oct) || 0), -3, 3), line: cleanLine(t.line), sound: PATCHES[id].some((p) => p.id === t.sound) ? t.sound! : PATCHES[id][0].id, shape: cleanShape(t.shape) }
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
  shaper: Shaper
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

/** SWING on a note: one that starts on a second sixteenth plays later, as the drums do; the rest stay. In beats. */
function swingOf(beat: number, swing: number): number {
  const step = beat * 4
  const near = Math.round(step)
  return near % 2 === 1 && Math.abs(step - near) < 0.004 ? (swing - 0.5) * 0.5 : 0
}

class Instrument extends Store<InstrumentState> {
  private nodes: Record<TrackId, TrackNodes>
  private live = new Map<number, Live>() // key: the note as played (after the octave shift)
  private sustained = new Set<number>()
  private sustain = false
  private voices = new Set<Voice>()
  /** What each change to a track's loop replaced, the last on top (UNDO, up to UNDO_MAX). */
  private history: Record<TrackId, (Pick<TrackState, 'notes' | 'bars' | 'line'> & Partial<Pick<TrackState, 'sound' | 'shape'>>)[]> = { bass: [], organ: [], lead: [] }
  /** A note just recorded is already sounding live: its first pass is not played again. */
  private skip = new WeakMap<Note, number>()
  readonly sink: MidiSink = { device: null, message: null, allOff: null }

  constructor() {
    const s = saved()
    const tracks = Object.fromEntries(TRACKS.map(({ id }) => [id, s.tracks?.[id] ? cleanTrack(id, s.tracks[id]) : id === 'bass' ? starter() : fresh(id)])) as Record<TrackId, TrackState>
    super({
      key: savedKey(s.key, tracks),
      autoKey: s.autoKey === true,
      deckKey: null,
      tracks,
      active: TRACKS.some((t) => t.id === s.active) ? (s.active as TrackId) : 'bass',
      quant: QUANTS.includes(s.quant as Quant) ? (s.quant as Quant) : 0.25,
      quantAmt: typeof s.quantAmt === 'number' && Number.isFinite(s.quantAmt) ? clamp(s.quantAmt, 0, 1) : 1,
      device: typeof s.device === 'string' ? s.device : null,
      held: [],
    })
    const ctx = mixer.ctx
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 5.6
    lfo.start()
    this.nodes = Object.fromEntries(
      TRACKS.map(({ id }) => {
        const out = ctx.createGain()
        out.connect(jam.strip[id].input)
        const detune = ctx.createGain()
        const bend = ctx.createConstantSource()
        bend.offset.value = 0
        bend.connect(detune)
        bend.start()
        const mod = ctx.createGain()
        mod.gain.value = 0
        lfo.connect(mod).connect(detune)
        return [id, { shaper: new Shaper(ctx, out), out, bend, mod, detune }]
      }),
    ) as Record<TrackId, TrackNodes>
    this.applyTracks()
    this.applySounds()
    this.sink.device = this.state.device
    this.sink.message = (type, ch, d1, d2, stamp) => this.midi(type, d1, d2, stamp)
    this.sink.allOff = () => this.allOff()
    scheduler.add((from, to, timeOf) => this.schedule(from, to, timeOf))
    // REC TAKE: an instrument is in when it is not muted and has notes.
    song.live = () => Object.fromEntries(SONG_INST.map((k) => [k, !this.state.tracks[k].mute && this.state.tracks[k].notes.length > 0])) as Record<SongInst, boolean>
    for (const s of [decks[0], decks[1], mixer, clock]) s.subscribe(() => this.watchDecks())
    this.watchDecks()
  }

  // ───────────────────────── key ─────────────────────────

  /** A key asked for by AUTO while the clock runs: taken on the next one of a bar. */
  private pendingKey: string | null = null

  /** The deck to play along with: the one SYNC follows, else the louder one on air. */
  private deckOnAir(): 0 | 1 | null {
    const level = ([0, 1] as const).map((i) => (decks[i].get().playing ? decks[i].get().volume * mixer.sideGain(i) : 0))
    const { source } = clock.get()
    const followed = source === 'A' ? 0 : source === 'B' ? 1 : null
    if (followed !== null && decks[followed].get().playing) return followed
    if (level[0] < 0.02 && level[1] < 0.02) return null
    // In the middle of a mix it stays with the deck it had until the other is clearly louder.
    const had = this.state.deckKey?.deck
    const tilt = had === 'A' ? 1.25 : had === 'B' ? 0.8 : 1
    return level[0] * tilt >= level[1] ? 0 : 1
  }

  private watchDecks(): void {
    const i = this.deckOnAir()
    const now: InstrumentState['deckKey'] = i === null ? null : { deck: i ? 'B' : 'A', key: decks[i].heardKey }
    const was = this.state.deckKey
    if (now?.deck !== was?.deck || now?.key !== was?.key) this.set({ deckKey: now })
    this.follow()
  }

  private follow(): void {
    const key = this.state.autoKey ? (this.state.deckKey?.key ?? null) : null
    this.pendingKey = key && key !== this.state.key && parseKey(key) ? key : null
    if (this.pendingKey && !clock.get().playing) this.moveTo(this.pendingKey)
  }

  setAutoKey(autoKey: boolean): void {
    this.set({ autoKey })
    this.follow()
    this.persist()
  }

  /** A key picked by hand: every loop moves to it now. AUTO goes off, or it would take it back. */
  setKey(key: string): void {
    this.set({ autoKey: false })
    this.moveTo(key)
    this.persist()
  }

  /** The key read from the notes themselves (played by hand, or from a .mid file); nothing moves. */
  readKey(): string | null {
    const key = keyOfNotes(TRACKS.flatMap(({ id }) => this.state.tracks[id].notes))
    if (key) {
      this.set({ key })
      this.follow()
      this.persist()
    }
    return key
  }

  private get mode(): Mode {
    return parseKey(this.state.key)!.mode
  }

  private moveTo(key: string): void {
    this.pendingKey = null
    const from = parseKey(this.state.key)
    const to = parseKey(key)
    if (!from || !to || key === this.state.key) return
    const move = (id: TrackId, notes: Note[]): Note[] =>
      notes.map((n) => {
        const semis = n.pitch - tonicNote(id, from.tonic)
        const moved = { ...n, pitch: clamp(tonicNote(id, to.tonic) + (from.mode === to.mode ? semis : changeMode(semis, from.mode, to.mode)), 0, 127) }
        const skip = this.skip.get(n)
        if (skip !== undefined) this.skip.set(moved, skip)
        return moved
      })
    const tracks = { ...this.state.tracks }
    for (const { id } of TRACKS) {
      const t = tracks[id]
      // Between minor and major the chords change too: a line nobody touched is made again.
      const again = t.line && !t.line.edited && from.mode !== to.mode
      tracks[id] = { ...t, notes: again ? this.written(id, t.line!, key) : move(id, t.notes) }
      // UNDO goes back to the notes before, not to the key before.
      this.history[id] = this.history[id].map((h) => ({ ...h, notes: move(id, h.notes) }))
    }
    this.set({ key, tracks })
    this.persist()
  }

  // ───────────────────────── LINES ─────────────────────────

  /** A recipe as notes of a track, in a key. */
  private written(id: TrackId, line: LineRecipe, key: string): Note[] {
    const { tonic, mode } = parseKey(key)!
    return makeLine(id, line, mode).map((n) => ({ ...n, pitch: clamp(tonicNote(id, tonic) + n.pitch, 0, 127) }))
  }

  /**
   * What USE would write: the style's next take on those tracks, on the chords the other tracks play. Beside a
   * bass or organ of your own, whose chords are not known, it stays on the tonic chord.
   */
  nextLine(style: string, ids: TrackId[]): LineRecipe {
    const { tracks } = this.state
    const mine = ids.map((id) => tracks[id].line).filter((l) => l?.style === style)
    const take = mine.length ? Math.max(...mine.map((l) => l!.take)) + 1 : 0
    const others = TRACKS.filter((t) => !ids.includes(t.id) && tracks[t.id].notes.length)
    const led = others.map((t) => tracks[t.id].line).find((l) => l)
    const prog = led?.prog ?? (others.some((t) => t.id !== 'lead') ? [1] : progression(style, this.mode, take))
    return { style, take, prog, v: 2 }
  }

  /** A style into some tracks: its notes (`lines`), its sounds (each as it comes, EDIT SOUND flat), or both. One UNDO step a track. */
  applyStyle(style: string, ids: TrackId[], { lines, sounds }: { lines: boolean; sounds: boolean }): void {
    if (!findStyle(style) || (!lines && !sounds)) return
    const line = this.nextLine(style, ids)
    const tracks = { ...this.state.tracks }
    const play = soundsOf(style)
    for (const id of ids) {
      this.checkpoint(id, sounds)
      if (lines) tracks[id] = { ...tracks[id], notes: this.written(id, line, this.state.key), bars: LINE_BARS, oct: 0, line }
      if (sounds) tracks[id] = { ...tracks[id], sound: play[id], shape: FLAT_INST }
    }
    if (ids.includes(this.state.active)) this.allOff()
    this.set({ tracks })
    if (sounds) this.applySounds()
    this.persist()
  }

  /**
   * FROM DECK: notes read from a track, as they are, in place of the loop. The JAM goes to the key they are in
   * (the other loops move with it), so a later change of key moves them right.
   */
  applyRead(id: TrackId, notes: Note[], bars: Bars, key: string | null): void {
    if (key && parseKey(key)) this.moveTo(key)
    this.checkpoint(id)
    this.allOff()
    this.set({ active: id, tracks: { ...this.state.tracks, [id]: { ...this.state.tracks[id], notes, bars, oct: 0, line: null } } })
    this.persist()
  }

  /** NEW LINE: another take on one track, in its own style, else in the style of the drums. */
  varyLine(id: TrackId = this.state.active): string {
    const style = this.state.tracks[id].line?.style ?? drums.get().groove ?? 'one-drop'
    this.applyStyle(style, [id], { lines: true, sounds: false })
    return style
  }

  private previews = new Set<Voice>()
  private previewOut: GainNode | null = null
  private previewShapers: Shaper[] = []

  /** Notes of your own on a track: played, drawn, read from a deck, or a line you changed. */
  get hasOwnNotes(): boolean {
    const first = starter().notes
    return TRACKS.some(({ id }) => {
      const { notes, line } = this.state.tracks[id]
      if (!notes.length || (line && !line.edited)) return false
      // the bass line a new JAM starts with does not count
      return id !== 'bass' || notes.length !== first.length || notes.some((n, i) => n.beat !== first[i].beat || n.length !== first[i].length)
    })
  }

  /** The line USE would write, four bars of it with the style's drums, in the headphones only (CUE). Returns how long it lasts (s), or null. */
  async previewLine(style: string, ids: TrackId[], sounds: boolean, ownKit = true): Promise<number | null> {
    this.stopPreview()
    const spec = findStyle(style)
    if (!spec) return null
    const line = this.nextLine(style, ids)
    const drumming = await drums.previewGroove(style, ownKit)
    if (!drumming) return null
    const t0 = drumming.at
    const ctx = mixer.ctx
    const out = (this.previewOut = ctx.createGain())
    out.gain.value = 0.5 // under the drums of the preview, which play at full level
    out.connect(mixer.cueBus)
    const still = ctx.createGain() // no bend, no vibrato
    const beat = 60 / spec.bpm
    for (const id of ids) {
      const { sound, shape } = sounds ? { sound: soundsOf(style)[id], shape: FLAT_INST } : this.state.tracks[id]
      const shaper = new Shaper(ctx, out)
      shaper.set(shape)
      this.previewShapers.push(shaper)
      for (const n of this.written(id, line, this.state.key)) {
        const when = t0 + (n.beat + swingOf(n.beat, spec.swing)) * beat
        const voice = playVoice(sound, { ctx, out: shaper.input, detune: still, note: n.pitch + shape.tune, velocity: n.vel, when, shape })
        voice.release(when + n.length * beat)
        this.previews.add(voice)
        voice.onended = () => this.previews.delete(voice)
      }
    }
    return t0 - ctx.currentTime + LINE_BARS * 4 * beat
  }

  stopPreview(): void {
    drums.stopPreview()
    for (const v of this.previews) v.kill()
    this.previews.clear()
    for (const s of this.previewShapers) s.disconnect()
    this.previewShapers = []
    this.previewOut?.disconnect()
    this.previewOut = null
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
    jam.strip[id].wake()
    const { sound, shape } = this.state.tracks[id]
    const voice = playVoice(sound, { ctx: mixer.ctx, out: n.shaper.input, detune: n.detune, note: note + shape.tune, velocity, when, shape })
    this.voices.add(voice)
    voice.onended = () => this.voices.delete(voice)
    return voice
  }

  /** The level of a track after its mute, for its meter. */
  out(id: TrackId): AudioNode {
    return this.nodes[id].out
  }

  /** A short note of a track, heard and not written: a press on a note of the roll. */
  hear(id: TrackId, note: number, velocity = 0.85): void {
    const now = mixer.ctx.currentTime
    this.start(id, clamp(note, 0, 127), velocity, now).release(now + 0.3)
  }

  /** What a track sounds like, in the key: the tonic on BASS and LEAD, its chord on KEYS. */
  hit(id: TrackId): void {
    const { tonic, mode } = parseKey(this.state.key)!
    const now = mixer.ctx.currentTime
    const note = tonicNote(id, tonic)
    for (const iv of id === 'organ' ? [0, mode === 'minor' ? 3 : 4, 7] : [0]) this.start(id, note + iv, 0.85, now).release(now + 0.55)
  }

  // ───────────────────────── sounds ─────────────────────────

  setSound(id: TrackId, sound: SoundId): void {
    this.setTrack(id, { sound })
    this.applySounds()
  }

  /** EDIT SOUND: heard on the next note (EQ, filter, drive and pan at once). */
  setShape(id: TrackId, change: Partial<InstShape>): void {
    this.setTrack(id, { shape: cleanShape({ ...this.state.tracks[id].shape, ...change }) })
    this.applySounds()
  }

  /** RESET: the sound picked as it came, at full level. */
  resetShape(id: TrackId): void {
    this.setTrack(id, { shape: FLAT_INST, level: 1 })
    this.applySounds()
  }

  private warmed = new Set<SoundId>()

  private applySounds(): void {
    for (const { id } of TRACKS) {
      const { sound, shape } = this.state.tracks[id]
      this.nodes[id].shaper.set(shape)
      if (patch(sound).string && !this.warmed.has(sound)) {
        this.warmed.add(sound)
        warm(sound, LOW_A[id] - 8, LOW_A[id] + 30, mixer.ctx.sampleRate)
      }
    }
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
    if (this.pendingKey && Math.ceil(from / 4 - 1e-9) * 4 < to) this.moveTo(this.pendingKey)
    const { swing } = drums.get()
    for (const { id } of TRACKS) {
      const t = this.state.tracks[id]
      if (t.mute || !t.notes.length) continue
      const loop = t.bars * 4
      for (const n of t.notes) {
        if (n.beat >= loop) continue
        for (let m = Math.ceil((from - n.beat) / loop - 1e-9); n.beat + m * loop < to; m++) {
          const start = n.beat + m * loop
          // SONG: out in the part playing there.
          if (song.silent(id, start)) continue
          const skipAt = this.skip.get(n)
          if (skipAt !== undefined) {
            this.skip.delete(n)
            if (Math.abs(skipAt - start) < 1e-6) continue
          }
          const late = swingOf(n.beat, swing)
          const when = timeOf(start + late)
          if (when < now) continue
          const voice = this.start(id, n.pitch, n.vel, when)
          voice.release(timeOf(start + late + Math.min(n.length, loop)))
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
    this.setTrack(id, { notes: kept, bars, oct, line: null })
  }

  clear(): void {
    if (!this.state.tracks[this.state.active].notes.length) return
    this.checkpoint()
    this.setTrack(this.state.active, { notes: [], line: null })
  }

  /** Before a change by hand: what UNDO goes back to. */
  checkpoint(id: TrackId = this.state.active, sounds = false): void {
    const { notes, bars, line, sound, shape } = this.state.tracks[id]
    const h = this.history[id]
    h.push({ notes, bars, line, ...(sounds && { sound, shape }) })
    if (h.length > UNDO_MAX) h.shift()
  }

  get canUndo(): boolean {
    return this.history[this.state.active].length > 0
  }

  undo(id: TrackId = this.state.active): void {
    const back = this.history[id].pop()
    if (!back) return
    this.setTrack(id, back)
    if (back.sound) this.applySounds()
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
    const { tracks, active, quant, key, autoKey } = this.state
    return { tracks, active, quant, key, autoKey }
  }

  restore(s: Partial<ReturnType<Instrument['snapshot']>>): void {
    this.allOff()
    this.history = { bass: [], organ: [], lead: [] }
    const tracks = Object.fromEntries(TRACKS.map(({ id }) => [id, cleanTrack(id, s.tracks?.[id])])) as Record<TrackId, TrackState>
    this.set({
      key: savedKey(s.key, tracks),
      autoKey: s.autoKey === true,
      tracks,
      active: TRACKS.some((t) => t.id === s.active) ? (s.active as TrackId) : 'bass',
      quant: QUANTS.includes(s.quant as Quant) ? (s.quant as Quant) : 0.25,
    })
    this.applyTracks()
    this.applySounds()
    this.follow()
    this.persist()
  }

  /** PANIC: every voice silent now; the loops stay. */
  panic(): void {
    this.allOff()
    this.stopPreview()
    for (const v of this.voices) v.kill()
    this.voices.clear()
  }

  private setTrack(id: TrackId, change: Partial<TrackState>): void {
    const { line } = this.state.tracks[id]
    if (change.notes && !('line' in change) && line && !line.edited) change = { ...change, line: { ...line, edited: true } }
    this.set({ tracks: { ...this.state.tracks, [id]: { ...this.state.tracks[id], ...change } } })
    if ('mute' in change || 'level' in change) this.applyTracks()
    this.persist()
  }

  private persist(): void {
    const { tracks, active, quant, quantAmt, device, key, autoKey } = this.state
    try {
      localStorage.setItem(LS, JSON.stringify({ tracks, active, quant, quantAmt, device, key, autoKey }))
    } catch {
      /* not remembered */
    }
  }
}

export const instrument = new Instrument()
