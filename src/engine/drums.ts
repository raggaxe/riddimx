import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { song } from './song'
import { clock, type LandFill } from './clock'
import { eachStep, scheduler } from './scheduler'
import { Shaper } from './shaper'
import { jam } from './jam'
import { CLOSED_HAT, KITS, OPEN_HAT, VOICE_COUNT, findKit, renderKit } from './drumkit'
import { toWav } from './wavfile'
import { padName, sampler } from './sampler'
import { loadSound, storeSound } from './audiostore'
import { findStyle } from './grooves'
import { buildUp, stylePatterns } from './builds'
import { soundsOf } from './stylesounds'
import { FILL_COUNT, fill, fillVel, less, more, vary } from './groovetools'
import { complement, type DrumRead } from './drumread'

/**
 * JAM drum machine: 8 voices × 16, 32 or 64 sixteenth-note steps, four patterns (A–D).
 *
 *   step: 0 off · 1 on · 2 accent (louder)
 *   voice ─► velocity ─► row (level, mute) ─► out ─► the DRUMS strip (level, CUE, AUX, A / B / M)
 *
 * Steps are counted on the JAM clock from its beat 0, so bar 1 of a pattern falls on a bar of the clock
 * (and, with SYNC A/B, on a bar of the deck). A pattern picked while playing waits for the end of the
 * one playing. Swing delays every second sixteenth. The open hat is cut by the closed hat.
 *
 * Any voice can take a sound of your own (a file, or a Sampler pad) in place of the kit's: kept as WAV in
 * the JAM's IndexedDB under its hash, named in the state, and carried by sessions and `.riddimx` files.
 */
export const PATTERNS = ['A', 'B', 'C', 'D'] as const
export type PatternId = (typeof PATTERNS)[number]
export const LENGTHS = [16, 32, 64] as const
const MAX_STEPS = 64
const STEP_BEATS = 0.25 // a sixteenth
const ACCENT = 1
const NORMAL = 0.65
const LS = 'vx_jam_drums'
/** A voice of your own longer than this is cut (drum hits, not songs). */
export const VOICE_MAX_S = 10
const NAME_MAX = 24
const UNDO_MAX = 20

/**
 * EDIT SOUND: how one voice is shaped as it plays (on the kit's sound or one of your own).
 *   tune   semitones, -12…+12 (the sound gets shorter going up)
 *   decay  how much of the sound rings, 0.1…1 (1 = all of it)
 *   tone   the FILTER: -1 low-pass … 0 off … 1 high-pass (as the deck's)
 *   drive  0…1 saturation
 *   punch  0…1 the pitch starts higher and drops into the note (the click of a kick)
 *   low, mid, high  EQ as the deck's (250 Hz shelf, 1 kHz bell, 4 kHz shelf): -1 cut … 0 … 1 boost
 *   pan    -1 left … 1 right
 *   reverse  the sound played backwards
 */
export interface VoiceShape {
  tune: number
  decay: number
  tone: number
  drive: number
  punch: number
  low: number
  mid: number
  high: number
  pan: number
  reverse: boolean
}
export const FLAT_SHAPE: VoiceShape = { tune: 0, decay: 1, tone: 0, drive: 0, punch: 0, low: 0, mid: 0, high: 0, pan: 0, reverse: false }
const cleanShape = (x: unknown): VoiceShape => {
  const v = (x ?? {}) as Partial<VoiceShape>
  const n = (k: Exclude<keyof VoiceShape, 'reverse'>, lo: number, hi: number) => clamp(Number.isFinite(Number(v[k])) ? Number(v[k]) : FLAT_SHAPE[k], lo, hi)
  return {
    tune: n('tune', -12, 12),
    decay: n('decay', 0.1, 1),
    tone: n('tone', -1, 1),
    drive: n('drive', 0, 1),
    punch: n('punch', 0, 1),
    low: n('low', -1, 1),
    mid: n('mid', -1, 1),
    high: n('high', -1, 1),
    pan: n('pan', -1, 1),
    reverse: v.reverse === true,
  }
}

/** A sound backwards (kept, so each hit does not reverse it again). */
const reversed = new WeakMap<AudioBuffer, AudioBuffer>()
function backwards(b: AudioBuffer): AudioBuffer {
  let r = reversed.get(b)
  if (!r) {
    r = new AudioBuffer({ length: b.length, numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate })
    for (let c = 0; c < b.numberOfChannels; c++) r.copyToChannel(b.getChannelData(c).slice().reverse(), c)
    reversed.set(b, r)
  }
  return r
}
const cleanShapes = (x: unknown): VoiceShape[] => Array.from({ length: VOICE_COUNT }, (_, i) => cleanShape(Array.isArray(x) ? x[i] : null))

/** A sound of your own on one voice. */
export interface VoiceSound {
  name: string
  hash: string
}

export interface Pattern {
  length: (typeof LENGTHS)[number]
  steps: number[][] // [voice][step] 0 | 1 | 2, always MAX_STEPS long
  /** [voice][step] how hard the hit is (0.05…1), or 0: as the step says (on or accent). */
  vel: number[][]
}

/** A block of the grid: voices r0…r1, steps c0…c1 (all inside). */
export interface DrumRect {
  r0: number
  c0: number
  r1: number
  c1: number
}
/** What COPY keeps of a block. */
export interface DrumBlock {
  steps: number[][]
  vel: number[][]
}

/** How hard the hit on a step plays, or 0 where there is none. */
/** The drum machine's three levels, as MIDI numbers: SOFT 0–60, MED 61–85, HARD 86–127. `value` is what a key writes. */
export const LEVELS = [
  { id: 'soft', label: 'SOFT', range: '0–60', value: 45 / 127 },
  { id: 'medium', label: 'MED', range: '61–85', value: NORMAL },
  { id: 'hard', label: 'HARD', range: '86–127', value: ACCENT },
] as const
export const levelOf = (vel: number): 0 | 1 | 2 => {
  const m = Math.round(vel * 127)
  return m <= 60 ? 0 : m <= 85 ? 1 : 2
}

export const velocityOf = (p: Pattern, voice: number, step: number): number => {
  const x = p.steps[voice][step]
  return x ? p.vel[voice][step] || (x === 2 ? ACCENT : NORMAL) : 0
}

/** Rows filled up to MAX_STEPS. */
const whole = (rows: number[][]) => rows.map((r) => [...r, ...Array<number>(MAX_STEPS - r.length).fill(0)])
const copyRows = (rows: number[][]) => rows.map((r) => r.slice())
/** The velocities that still belong to their steps after a change to `p`: the steps left as they were. */
const keepVel = (p: Pattern, steps: number[][]): number[][] => steps.map((row, v) => row.map((x, i) => (x === p.steps[v][i] ? p.vel[v][i] : 0)))

export interface DrumsState {
  patterns: Record<PatternId, Pattern>
  current: PatternId
  /** Picked while playing: becomes current at the end of the pattern playing. */
  queued: PatternId | null
  kit: string
  swing: number // 0.5 straight … 0.75
  mute: boolean[]
  level: number[] // per voice 0..1.25
  /** Which 16 steps the grid shows (32 and 64 step patterns). */
  page: number
  ready: boolean // kit rendered
  /** Per voice: a sound of your own, or null for the kit's. */
  custom: (VoiceSound | null)[]
  /** A sound that could not be loaded (bad file, or missing on this computer). */
  soundError: string | null
  /** Per voice: EDIT SOUND. */
  shape: VoiceShape[]
  /** The style last put in from the GROOVES menu: the one LINES offers for the instruments. */
  groove: string | null
}

/** The pattern tools. The BUILDs turn the pattern into 1, 2 or 4 bars that climb. */
export type DrumTool = 'vary' | 'fill4' | 'fill8' | 'build1' | 'build2' | 'build4' | 'more' | 'less'

const cleanCustom = (c: unknown): (VoiceSound | null)[] =>
  Array.from({ length: VOICE_COUNT }, (_, i) => {
    const v = Array.isArray(c) ? (c[i] as Partial<VoiceSound> | null) : null
    return v && typeof v.hash === 'string' && v.hash ? { hash: v.hash, name: String(v.name ?? 'Sound').slice(0, NAME_MAX) } : null
  })

/** A piece of a buffer, as its own buffer. */
function cut(b: AudioBuffer, from: number, to: number): AudioBuffer {
  const a = Math.max(0, Math.floor(from * b.sampleRate))
  const z = Math.min(b.length, Math.ceil(to * b.sampleRate), a + Math.ceil(VOICE_MAX_S * b.sampleRate))
  const out = new AudioBuffer({ length: Math.max(1, z - a), numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate })
  for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(b.getChannelData(c).subarray(a, z), c)
  return out
}

const emptySteps = (): number[][] => Array.from({ length: VOICE_COUNT }, () => Array(MAX_STEPS).fill(0))

/** A one drop to start from: kick and rim on 3, hats on the eighths. */
function starter(): Pattern {
  const steps = emptySteps()
  steps[0][8] = 2
  steps[2][8] = 1
  for (let i = 0; i < 16; i += 2) steps[3][i] = 1
  steps[4][14] = 1
  steps[7][4] = 1
  steps[7][12] = 1
  return { length: 16, steps, vel: emptySteps() }
}

function cleanPattern(p: Partial<Pattern> | undefined): Pattern {
  const length = LENGTHS.includes(p?.length as 16) ? (p!.length as Pattern['length']) : 16
  const steps = emptySteps()
  p?.steps?.forEach((row, v) => row?.forEach((x, i) => v < VOICE_COUNT && i < MAX_STEPS && (steps[v][i] = x === 2 ? 2 : x ? 1 : 0)))
  // Patterns saved before there were velocities have none: every hit plays as its step says.
  const vel = emptySteps()
  p?.vel?.forEach((row, v) => row?.forEach((x, i) => v < VOICE_COUNT && i < MAX_STEPS && steps[v][i] && Number(x) > 0 && (vel[v][i] = clamp(Number(x), 0.05, 1))))
  return { length, steps, vel }
}

function saved(): Partial<DrumsState> {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

class Drums extends Store<DrumsState> {
  private out: GainNode
  private rows: GainNode[]
  private shapers: Shaper[]
  private buffers = new Map<string, AudioBuffer[]>()
  private openHat: { src: AudioBufferSourceNode; gain: GainNode } | null = null
  private voices = new Set<AudioBufferSourceNode>()
  private clip: { copy: Pattern | null; block: DrumBlock | null } = { copy: null, block: null }
  /**
   * What each change to the patterns replaced, the last on top (UNDO goes back one at a time, up to
   * UNDO_MAX). `edit`: a change by hand (step, length, paste, clear), undone without leaving what is on
   * screen. A GROOVE that took the style's tempo or kit also keeps what it replaced.
   */
  private undos: { patterns: Record<PatternId, Pattern>; current: PatternId; tempo?: { swing: number; bpm: number }; kit?: string; what: string; edit?: boolean; groove?: string | null }[] = []
  /**
   * Per pattern, the take VARY / FILL started from and what it last produced: pressing again while the
   * pattern is still that result makes another take from the same start (no drift), not a take of a take.
   */
  private takes: Partial<Record<PatternId, { from: Pattern; made: number[][]; tool: DrumTool; n: number }>> = {}
  private seed = Math.floor(Math.random() * 1e6)
  /** The sounds of a GROOVE preview playing in the headphones. */
  private previewing = new Set<AudioBufferSourceNode>()
  /** The decoded sounds of your own, per voice (null: the kit's, or still loading). */
  private own: (AudioBuffer | null)[] = Array(VOICE_COUNT).fill(null)

  constructor() {
    const s = saved()
    const patterns = Object.fromEntries(PATTERNS.map((id) => [id, s.patterns?.[id] ? cleanPattern(s.patterns[id]) : id === 'A' ? starter() : cleanPattern(undefined)])) as Record<PatternId, Pattern>
    super({
      patterns,
      current: PATTERNS.includes(s.current as PatternId) ? (s.current as PatternId) : 'A',
      queued: null,
      kit: KITS.some((k) => k.id === s.kit) ? s.kit! : KITS[0].id,
      swing: clamp(Number(s.swing) || 0.5, 0.5, 0.75),
      mute: Array.from({ length: VOICE_COUNT }, (_, i) => s.mute?.[i] === true),
      level: Array.from({ length: VOICE_COUNT }, (_, i) => clamp(s.level?.[i] ?? 1, 0, 1.25)),
      page: 0,
      ready: false,
      custom: cleanCustom(s.custom),
      soundError: null,
      shape: cleanShapes(s.shape),
      groove: typeof s.groove === 'string' && findStyle(s.groove) ? s.groove : null,
    })
    const ctx = mixer.ctx
    this.out = ctx.createGain()
    this.out.connect(jam.strip.drums.input)
    this.rows = Array.from({ length: VOICE_COUNT }, () => {
      const g = ctx.createGain()
      g.connect(this.out)
      return g
    })
    // per voice: its hits ─► EQ low / mid / high ─► filter ─► drive ─► pan ─► row (level, mute)
    this.shapers = this.rows.map((row) => new Shaper(ctx, row))
    this.applyRows()
    this.applyShapes()
    void this.loadKit(this.state.kit)
    void this.loadOwn()
    scheduler.add((from, to, timeOf) => this.schedule(from, to, timeOf))
  }

  // ───────────────────────── sound ─────────────────────────

  private async loadKit(id: string): Promise<void> {
    if (!this.buffers.has(id)) {
      const def = findKit(id)
      this.buffers.set(id, await renderKit(def, mixer.ctx.sampleRate))
    }
    // A preview may render another kit: ready tells about the kit in use.
    this.set({ ready: this.buffers.has(this.state.kit) })
  }

  /** Decodes the sounds of your own named in the state; one missing goes back to the kit's. */
  private async loadOwn(): Promise<void> {
    const custom = this.state.custom
    const missing: string[] = []
    await Promise.all(
      custom.map(async (c, v) => {
        this.own[v] = null
        if (!c) return
        try {
          const wav = await loadSound(c.hash)
          if (!wav) throw new Error('missing')
          if (this.state.custom[v]?.hash === c.hash) this.own[v] = await mixer.ctx.decodeAudioData(wav)
        } catch {
          missing.push(c.name)
        }
      }),
    )
    if (missing.length) {
      this.set({
        custom: this.state.custom.map((c) => (c && missing.includes(c.name) ? null : c)),
        soundError: `Not found on this computer, back to the kit sound: ${missing.join(', ')}`,
      })
      this.persist()
    }
  }

  /** Puts a sound on one voice: stored (as WAV, at most VOICE_MAX_S), then played in place of the kit's. */
  private async setOwn(voice: number, buffer: AudioBuffer, name: string): Promise<void> {
    const b = cut(buffer, 0, buffer.duration)
    const hash = await storeSound(toWav(b))
    this.own[voice] = b
    const custom = this.state.custom.slice()
    custom[voice] = { hash, name: name.slice(0, NAME_MAX) || 'Sound' }
    this.set({ custom, soundError: null })
    this.persist()
  }

  /** A file from the computer on one voice (WAV, MP3, AIFF…). */
  async voiceFromFile(voice: number, file: File): Promise<void> {
    try {
      const b = await mixer.ctx.decodeAudioData(await file.arrayBuffer())
      await this.setOwn(voice, b, file.name.replace(/\.[^.]+$/, ''))
    } catch {
      this.set({ soundError: `${file.name}: not a sound file this app can read` })
    }
  }

  /** The sound of a Sampler pad (its trimmed part) on one voice. */
  async voiceFromPad(voice: number, pad: number): Promise<void> {
    const b = sampler.buffer(pad)
    const slot = sampler.slot(pad)
    if (!b) return
    await this.setOwn(voice, cut(b, slot.start, slot.end), padName(slot) ?? `PAD ${pad + 1}`)
  }

  /** Back to the kit's sound on one voice. */
  resetVoice(voice: number): void {
    this.own[voice] = null
    const custom = this.state.custom.slice()
    custom[voice] = null
    this.set({ custom })
    this.persist()
  }

  /** One voice after its level and mute: what its meter listens to. */
  row(voice: number): AudioNode {
    return this.rows[voice]
  }

  // ───────────────────────── GROOVES ─────────────────────────

  /**
   * A style from the GROOVES menu into one pattern (its groove, two bars), or into all four (A the groove,
   * B moving, C full, D the build). `tempo` also takes the style's swing, and its BPM when the clock runs on
   * its own (INT; with SYNC the deck keeps the tempo); `kit`, its drum kit. UNDO puts back what was there.
   */
  applyGroove(styleId: string, target: PatternId | 'all', { tempo, kit }: { tempo: boolean; kit: boolean }): boolean {
    const style = findStyle(styleId)
    if (!style) return false
    const s = this.state
    this.pushUndo({ patterns: s.patterns, current: s.current, tempo: tempo ? { swing: s.swing, bpm: clock.get().bpm } : undefined, kit: kit ? s.kit : undefined, what: 'GROOVE', groove: s.groove })
    const made = stylePatterns(style, soundsOf(styleId).build).map(({ length, steps, vel }): Pattern => ({ length, steps: whole(steps), vel: whole(vel) }))
    const patterns = { ...s.patterns }
    if (target === 'all') PATTERNS.forEach((id, i) => (patterns[id] = made[i]))
    else patterns[target] = made[0]
    const change: Partial<DrumsState> = { patterns, queued: null, page: 0, groove: styleId }
    if (target === 'all') change.current = 'A'
    if (tempo) {
      change.swing = style.swing
      if (clock.get().source === 'INT') clock.setBpm(style.bpm)
    }
    this.set(change)
    if (kit) this.setKit(style.kit)
    this.persist()
    return true
  }

  get canUndoGroove(): boolean {
    return this.undos.length > 0
  }

  /** What UNDO would take back ('GROOVE', 'VARY A', …), or null. */
  get undoWhat(): string | null {
    return this.undos[this.undos.length - 1]?.what ?? null
  }

  /**
   * VARY, FILL (last beat, or last two), BUILD (the pattern's first bar climbing over 1, 2 or 4 bars), MORE or
   * LESS on one pattern. VARY, FILL and BUILD pressed again on their own result give another take of where they
   * started. False when there is nothing to do (MORE on a full pattern, LESS with only the anchors left).
   */
  tool(id: PatternId, kind: DrumTool): boolean {
    const p = this.state.patterns[id]
    const same = (a: number[][], b: number[][]) => a.every((row, v) => row.every((x, i) => x === b[v][i]))
    let next: Pattern
    if (kind === 'more' || kind === 'less') {
      const steps = kind === 'more' ? more(p.steps, p.length, this.seed++) : less(p.steps, p.length)
      if (!steps) return false
      next = { length: p.length, steps, vel: keepVel(p, steps) }
    } else {
      const t = this.takes[id]
      const again = t && t.tool === kind && same(t.made, p.steps)
      const from = again ? t.from : p
      const n = again ? t.n + 1 : 0
      if (kind === 'vary') {
        let steps = vary(from.steps, from.length, this.seed + n * 7919)
        // a take that came out the same as the one on screen: try the next seed
        if (same(steps, p.steps)) steps = vary(from.steps, from.length, this.seed + (n + 1) * 7919)
        next = { length: from.length, steps, vel: keepVel(from, steps) }
      } else if (kind === 'fill4' || kind === 'fill8') {
        const span = kind === 'fill8' ? 8 : 4
        const steps = fill(from.steps, from.length, span, (this.seed + n) % FILL_COUNT[span])
        const climb = fillVel(steps, from.length, span)
        next = { length: from.length, steps, vel: keepVel(from, steps).map((row, v) => row.map((x, i) => climb[v][i] || x)) }
      } else {
        const bars = Number(kind.slice(5)) as 1 | 2 | 4
        const made = buildUp(from.steps.map((row) => row.slice(0, 16)), bars, soundsOf(this.state.groove ?? '').build, this.seed + n)
        next = { length: made.length, steps: whole(made.steps), vel: whole(made.vel) }
      }
      this.takes[id] = { from, made: next.steps, tool: kind, n }
    }
    const s = this.state
    const label = { vary: 'VARY', fill4: 'FILL', fill8: 'FILL', build1: 'BUILD', build2: 'BUILD', build4: 'BUILD', more: 'MORE', less: 'LESS' }[kind]
    this.pushUndo({ patterns: s.patterns, current: s.current, what: `${label} ${id}` })
    if (id === s.current && next.length !== p.length) this.set({ page: 0 })
    this.setPattern(id, next)
    return true
  }

  /**
   * FROM DECK into one pattern: the drums read from a deck as they are (COPY), or only what the track
   * leaves room for (COMPLEMENT). The pattern takes the read's length (1, 2 or 4 bars). UNDO puts it back.
   */
  applyRead(id: PatternId, read: DrumRead, mode: 'copy' | 'complement', deck: 'A' | 'B'): void {
    const s = this.state
    this.pushUndo({ patterns: s.patterns, current: s.current, what: `FROM DECK ${deck}` })
    const steps = mode === 'copy' ? read.steps.map((r) => r.slice()) : complement(read)
    this.setPattern(id, { length: read.length, steps, vel: emptySteps() })
  }

  /** While a press on the step grid goes on, everything it writes is one UNDO step (taken at the first change). */
  private gesture: { pushed: boolean } | null = null
  beginGesture(): void {
    this.gesture = { pushed: false }
  }
  endGesture(): void {
    this.gesture = null
  }

  private pushEdit(what: string): void {
    if (this.gesture) {
      if (this.gesture.pushed) return
      this.gesture.pushed = true
    }
    this.pushUndo({ patterns: this.state.patterns, current: this.state.current, what, edit: true })
  }

  private pushUndo(u: (typeof this.undos)[number]): void {
    this.undos.push(u)
    if (this.undos.length > UNDO_MAX) this.undos.shift()
  }

  undoGroove(): void {
    const b = this.undos.pop()
    if (!b) return
    if (b.edit) {
      const current = this.state.current
      this.set({ patterns: b.patterns, page: this.state.page * 16 < b.patterns[current].length ? this.state.page : 0 })
    } else this.set({ patterns: b.patterns, current: b.current, queued: null, page: 0 })
    if (b.groove !== undefined) this.set({ groove: b.groove })
    if (b.tempo) {
      this.set({ swing: b.tempo.swing })
      if (clock.get().source === 'INT') clock.setBpm(b.tempo.bpm)
    }
    if (b.kit) this.setKit(b.kit)
    this.persist()
  }

  /**
   * Four bars of a style in the headphones only (CUE), at its own tempo: the groove twice, the full bar and a
   * one-bar build. `ownKit`: on its own kit, else on the one in use. The JAM is not touched.
   * Returns when they start and how long they last, or null if they do not.
   */
  async previewGroove(styleId: string, ownKit = true): Promise<{ at: number; seconds: number } | null> {
    this.stopPreview()
    const style = findStyle(styleId)
    if (!style) return null
    const asked = ++this.previewAsk
    const kitId = ownKit ? style.kit : this.state.kit
    await this.loadKit(kitId)
    const kit = this.buffers.get(kitId)
    if (!kit || asked !== this.previewAsk) return null
    const ctx = mixer.ctx
    const step = 60 / style.bpm / 4
    const t0 = ctx.currentTime + 0.08
    const { build } = soundsOf(styleId)
    const [a, , c] = stylePatterns(style, build)
    const end = buildUp(c.steps.map((row) => row.slice(0, 16)), 1, build, style.id.length)
    for (let n = 0; n < 64; n++) {
      const [p, i] = n < 32 ? [a, n] : n < 48 ? [c, n - 32] : [end, n - 48]
      const when = t0 + n * step + (n % 2 ? (style.swing - 0.5) * 2 * step : 0)
      p.steps.forEach((row, v) => {
        if (!row[i]) return
        const src = ctx.createBufferSource()
        src.buffer = this.own[v] ?? kit[v]
        const g = ctx.createGain()
        g.gain.value = p.vel[v][i]
        src.connect(g).connect(mixer.cueBus)
        src.start(when)
        this.previewing.add(src)
        src.onended = () => {
          g.disconnect()
          this.previewing.delete(src)
        }
      })
    }
    return { at: t0, seconds: 64 * step }
  }

  /** Raised by each preview asked for or stopped, so one still loading its kit does not start late. */
  private previewAsk = 0

  stopPreview(): void {
    this.previewAsk++
    const now = mixer.ctx.currentTime
    for (const src of this.previewing) {
      try {
        src.stop(now)
      } catch {
        /* already stopped */
      }
    }
    this.previewing.clear()
  }

  dismissSoundError(): void {
    this.set({ soundError: null })
  }

  /** The kit of the last hit. */
  private sounding: AudioBuffer[] | null = null

  /** Plays one voice at an AudioContext time. */
  hit(voice: number, when: number, velocity: number): void {
    // A kit just picked is still being made: the one before plays on until it is there.
    const kit = this.buffers.get(this.state.kit) ?? this.sounding
    if (!kit) return
    this.sounding = kit
    jam.strip.drums.wake()
    const ctx = mixer.ctx
    if (voice === CLOSED_HAT && this.openHat) {
      // Choke: the closed hat closes the open one.
      const { src, gain } = this.openHat
      gain.gain.setTargetAtTime(0, when, 0.004)
      try {
        src.stop(when + 0.04)
      } catch {
        /* already stopped */
      }
      this.openHat = null
    }
    const src = ctx.createBufferSource()
    const sh = this.state.shape[voice]
    const sound = this.own[voice] ?? kit[voice]
    src.buffer = sh.reverse ? backwards(sound) : sound
    const rate = Math.pow(2, sh.tune / 12)
    if (sh.punch > 0) {
      src.playbackRate.setValueAtTime(rate * (1 + sh.punch * 1.5), when)
      src.playbackRate.exponentialRampToValueAtTime(rate, when + 0.012 + sh.punch * 0.03)
    } else src.playbackRate.value = rate
    const gain = ctx.createGain()
    gain.gain.value = velocity
    src.connect(gain).connect(this.shapers[voice].input)
    src.start(when)
    if (sh.decay < 1) {
      // shorter: the sound fades out after part of its length
      const length = src.buffer.duration / rate
      const hold = when + length * sh.decay * 0.25
      gain.gain.setValueAtTime(velocity, hold)
      gain.gain.setTargetAtTime(0, hold, Math.max(0.004, length * sh.decay * 0.18))
      src.stop(hold + length * sh.decay)
    }
    this.voices.add(src)
    src.onended = () => {
      gain.disconnect()
      this.voices.delete(src)
    }
    if (voice === OPEN_HAT) this.openHat = { src, gain }
  }

  private landFill: { of: LandFill; steps: number[][]; vel: number[][] } | null = null

  /** The bar that brings a deck in (AUTO FILL): the pattern's last bar with a fill at its end. Never written down. */
  private fillBar(p: Pattern): { of: LandFill; steps: number[][]; vel: number[][] } | null {
    const f = clock.fill
    if (!f || !p.steps.some((row) => row.slice(0, p.length).some(Boolean))) return (this.landFill = null)
    if (this.landFill?.of !== f) {
      const first = f.beat / STEP_BEATS - 16
      const bar = p.steps.map((row) => Array.from({ length: 16 }, (_, k) => row[(((first + k) % p.length) + p.length) % p.length]))
      const steps = fill(bar, 16, f.span, f.seed)
      this.landFill = { of: f, steps, vel: fillVel(steps, 16, f.span) }
    }
    return this.landFill
  }

  private schedule(from: number, to: number, timeOf: (b: number) => number): void {
    const now = mixer.ctx.currentTime
    eachStep(from, to, STEP_BEATS, timeOf, (i, when) => {
      let s = this.state
      let p = s.patterns[s.current]
      let pos = i % p.length
      if (song.active) {
        // SONG: the part playing says the pattern, counted from the start of the part; after the end, silence.
        const at = song.at(i * STEP_BEATS)
        if (!at) return
        if (at.part.pattern !== s.current) {
          this.set({ current: at.part.pattern, queued: null, page: 0 })
          s = this.state
        }
        p = s.patterns[s.current]
        pos = Math.floor(at.into / STEP_BEATS + 1e-9) % p.length
      } else {
        // A queued pattern takes over on the first step of the pattern playing.
        if (s.queued && i % p.length === 0) {
          this.set({ current: s.queued, queued: null })
          s = this.state
          p = s.patterns[s.current]
          pos = 0
        }
        // REC TAKE: every bar remembers the pattern playing.
        if (i % 16 === 0) song.capture(i * STEP_BEATS, s.current)
      }
      const stepTime = (timeOf((i + 1) * STEP_BEATS) - when)
      const swung = i % 2 === 1 ? when + (s.swing - 0.5) * 2 * stepTime : when
      if (swung < now) return
      const land = this.fillBar(p)
      const k = land ? i - land.of.beat / STEP_BEATS + 16 : -1
      if (land && k >= 16 - land.of.span && k < 16) {
        for (let v = 0; v < VOICE_COUNT; v++) {
          const x = land.steps[v][k]
          if (x && !s.mute[v]) this.hit(v, swung, land.vel[v][k] || (x === 2 ? ACCENT : NORMAL))
        }
        return
      }
      for (let v = 0; v < VOICE_COUNT; v++) {
        if (p.steps[v][pos] && !s.mute[v]) this.hit(v, swung, velocityOf(p, v, pos))
      }
    })
  }

  /** EDIT SOUND of one voice: the change is heard on the next hit (tone and drive at once). */
  setShape(voice: number, patch: Partial<VoiceShape>): void {
    const shape = this.state.shape.slice()
    shape[voice] = cleanShape({ ...shape[voice], ...patch })
    this.set({ shape })
    this.applyShapes()
    this.persist()
  }

  /** EDIT SOUND · RESET: the voice as the kit (or your sound) is, at full level. */
  resetShape(voice: number): void {
    const level = this.state.level.slice()
    level[voice] = 1
    this.set({ level })
    this.applyRows()
    this.setShape(voice, FLAT_SHAPE)
  }

  /** A voice's level, 0…1.25. */
  setLevel(voice: number, v: number): void {
    const level = this.state.level.slice()
    level[voice] = clamp(v, 0, 1.25)
    this.set({ level })
    this.applyRows()
    this.persist()
  }

  private applyShapes(): void {
    this.state.shape.forEach((sh, v) => this.shapers[v].set(sh))
  }

  private applyRows(): void {
    const now = mixer.ctx.currentTime
    this.rows.forEach((g, v) => g.gain.setTargetAtTime(this.state.mute[v] ? 0 : this.state.level[v], now, 0.005))
  }

  // ───────────────────────── editing ─────────────────────────

  /** Click on a step: off ─► on ─► accent ─► off. */
  cycleStep(voice: number, step: number): void {
    const p = this.state.patterns[this.state.current]
    this.setStep(voice, step, ((p.steps[voice][step] + 1) % 3) as 0 | 1 | 2)
  }

  setStep(voice: number, step: number, value: 0 | 1 | 2): void {
    const s = this.state
    const p = s.patterns[s.current]
    if (p.steps[voice][step] === value) return
    this.pushEdit('STEP')
    const steps = copyRows(p.steps)
    const vel = copyRows(p.vel)
    steps[voice][step] = value
    vel[voice][step] = 0
    this.setPattern(s.current, { ...p, steps, vel })
  }

  setLength(length: Pattern['length']): void {
    const s = this.state
    const p = s.patterns[s.current]
    if (p.length === length) return
    this.pushEdit('LENGTH')
    // A shorter pattern only hides its last bars. A longer one brings them back as they were; a bar with
    // nothing in it starts as a copy of the ones already there.
    const steps = copyRows(p.steps)
    const vel = copyRows(p.vel)
    for (let from = p.length; from < length; from += 16) {
      if (steps.some((row) => row.slice(from, from + 16).some((x) => x))) continue
      steps.forEach((row, v) => {
        for (let i = from; i < from + 16; i++) {
          row[i] = row[i % p.length]
          vel[v][i] = vel[v][i % p.length]
        }
      })
    }
    this.setPattern(s.current, { length, steps, vel })
    if (s.page * 16 >= length) this.set({ page: 0 })
  }

  // ── a block of the grid (the JAM editor) ──

  /** The block COPY last took, or null. */
  get block(): DrumBlock | null {
    return this.clip.block
  }

  private readBlock(r: DrumRect): DrumBlock {
    const p = this.state.patterns[this.state.current]
    const take = (rows: number[][]) => rows.slice(r.r0, r.r1 + 1).map((row) => row.slice(r.c0, r.c1 + 1))
    return { steps: take(p.steps), vel: take(p.vel) }
  }

  /** A block laid with its top left corner on (voice, step), cut at the edges. Returns what was written. */
  private writeBlock(block: DrumBlock, voice: number, step: number, what: string): DrumRect | null {
    const s = this.state
    const p = s.patterns[s.current]
    const rows = Math.min(block.steps.length, VOICE_COUNT - voice)
    const cols = Math.min(block.steps[0]?.length ?? 0, p.length - step)
    if (rows <= 0 || cols <= 0) return null
    this.pushEdit(what)
    const steps = copyRows(p.steps)
    const vel = copyRows(p.vel)
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        steps[voice + r][step + c] = block.steps[r][c]
        vel[voice + r][step + c] = block.vel[r][c]
      }
    this.setPattern(s.current, { ...p, steps, vel })
    return { r0: voice, c0: step, r1: voice + rows - 1, c1: step + cols - 1 }
  }

  copyBlock(r: DrumRect): void {
    this.clip.block = this.readBlock(r)
    this.set({})
  }

  pasteBlock(voice: number, step: number): DrumRect | null {
    return this.clip.block ? this.writeBlock(this.clip.block, voice, step, 'PASTE') : null
  }

  /** The block again, right after itself. */
  duplicateBlock(r: DrumRect): DrumRect | null {
    return this.writeBlock(this.readBlock(r), r.r0, r.c1 + 1, 'DUPLICATE')
  }

  clearBlock(r: DrumRect): void {
    const none = this.readBlock(r).steps.map((row) => row.map(() => 0))
    if (!this.readBlock(r).steps.some((row) => row.some((x) => x))) return
    this.writeBlock({ steps: none, vel: none }, r.r0, r.c0, 'DELETE')
  }

  /** Some steps written (or changed) at a level: SOFT, MED or HARD. One UNDO step. */
  setHitLevel(cells: { voice: number; step: number }[], level: 0 | 1 | 2): void {
    const s = this.state
    const p = s.patterns[s.current]
    if (!cells.length) return
    const steps = copyRows(p.steps)
    const vel = copyRows(p.vel)
    let changed = false
    for (const c of cells) {
      const v = LEVELS[level].value
      if (steps[c.voice][c.step] === (level === 2 ? 2 : 1) && vel[c.voice][c.step] === v) continue
      steps[c.voice][c.step] = level === 2 ? 2 : 1
      vel[c.voice][c.step] = v
      changed = true
    }
    if (!changed) return
    this.pushEdit('LEVEL')
    this.setPattern(s.current, { ...p, steps, vel })
  }

  /** Before a drag on the velocity lane: one UNDO takes the whole gesture back. */
  beginVelocity(): void {
    this.pushEdit('VELOCITY')
  }

  /** How hard some hits play (no UNDO step of its own: see beginVelocity). */
  setVelocity(changes: { voice: number; step: number; vel: number }[]): void {
    const s = this.state
    const p = s.patterns[s.current]
    const vel = copyRows(p.vel)
    for (const c of changes) if (p.steps[c.voice][c.step]) vel[c.voice][c.step] = clamp(c.vel, 0.05, 1)
    this.setPattern(s.current, { ...p, vel })
  }

  setPage(page: number): void {
    this.set({ page: clamp(page, 0, MAX_STEPS / 16 - 1) })
  }

  /** Pick a pattern: at once when stopped, at the end of the one playing otherwise (again: cancel). */
  pick(id: PatternId): void {
    const s = this.state
    if (!clock.get().playing || id === s.current) this.set({ current: id, queued: null, page: 0 })
    else this.set({ queued: s.queued === id ? null : id })
    this.persist()
  }

  /** COPY / PASTE / CLEAR act on the pattern on screen, or on the one named (right-click menu on A B C D). */
  copy(id: PatternId = this.state.current): void {
    const p = this.state.patterns[id]
    this.clip.copy = { length: p.length, steps: copyRows(p.steps), vel: copyRows(p.vel) }
  }

  get hasCopy(): boolean {
    return this.clip.copy !== null
  }

  paste(id: PatternId = this.state.current): void {
    if (!this.clip.copy) return
    this.pushEdit(`PASTE INTO ${id}`)
    this.setPattern(id, { length: this.clip.copy.length, steps: copyRows(this.clip.copy.steps), vel: copyRows(this.clip.copy.vel) })
  }

  clear(id: PatternId = this.state.current): void {
    this.pushEdit(`CLEAR ${id}`)
    this.setPattern(id, { length: this.state.patterns[id].length, steps: emptySteps(), vel: emptySteps() })
  }

  toggleMute(voice: number): void {
    const mute = this.state.mute.slice()
    mute[voice] = !mute[voice]
    this.set({ mute })
    this.applyRows()
    this.persist()
  }

  setSwing(swing: number): void {
    this.set({ swing: clamp(swing, 0.5, 0.75) })
    this.persist()
  }

  setKit(kit: string): void {
    if (kit === this.state.kit || !KITS.some((k) => k.id === kit)) return
    this.set({ kit, ready: this.buffers.has(kit) })
    void this.loadKit(kit)
    this.persist()
  }

  /**
   * A pad hit by hand: plays now and, while REC is on and the clock runs, writes the step nearest to
   * when it was heard (quantized to the sixteenth).
   */
  pad(voice: number, record: boolean): void {
    const ctx = mixer.ctx
    this.hit(voice, ctx.currentTime, NORMAL)
    if (!record || !clock.get().playing) return
    const p = this.state.patterns[this.state.current]
    const heard = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)
    const step = Math.round(clock.beatAt(heard) / STEP_BEATS)
    const pos = ((step % p.length) + p.length) % p.length
    if (!p.steps[voice][pos]) this.setStep(voice, pos, 1)
  }

  /** The step the clock is on now (for the playhead), or null when stopped. */
  playing(): number | null {
    if (!clock.get().playing) return null
    const ctx = mixer.ctx
    const heard = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)
    const p = this.state.patterns[this.state.current]
    const i = Math.floor(clock.beatAt(heard) / STEP_BEATS)
    return ((i % p.length) + p.length) % p.length
  }

  /** What a LIVE SESSION keeps of the drums. */
  snapshot() {
    const { patterns, current, kit, swing, mute, level, custom, shape, groove } = this.state
    return { patterns, current, kit, swing, mute, level, custom, shape, groove }
  }

  /** A LIVE SESSION opened: everything replaced, cleaned like a saved state. */
  restore(s: Partial<ReturnType<Drums['snapshot']>>): void {
    const patterns = Object.fromEntries(PATTERNS.map((id) => [id, cleanPattern(s.patterns?.[id])])) as Record<PatternId, Pattern>
    const kit = KITS.some((k) => k.id === s.kit) ? s.kit! : KITS[0].id
    this.undos = []
    this.set({
      patterns,
      current: PATTERNS.includes(s.current as PatternId) ? (s.current as PatternId) : 'A',
      queued: null,
      kit,
      swing: clamp(Number(s.swing) || 0.5, 0.5, 0.75),
      mute: Array.from({ length: VOICE_COUNT }, (_, i) => s.mute?.[i] === true),
      level: Array.from({ length: VOICE_COUNT }, (_, i) => clamp(s.level?.[i] ?? 1, 0, 1.25)),
      page: 0,
      ready: this.buffers.has(kit),
      custom: cleanCustom(s.custom),
      soundError: null,
      shape: cleanShapes(s.shape),
      groove: typeof s.groove === 'string' && findStyle(s.groove) ? s.groove : null,
    })
    this.applyRows()
    this.applyShapes()
    void this.loadKit(kit)
    void this.loadOwn()
    this.persist()
  }

  /** PANIC: every voice stops now; the patterns stay. */
  panic(): void {
    const now = mixer.ctx.currentTime
    for (const src of this.voices) {
      try {
        src.stop(now)
      } catch {
        /* not started yet or already stopped */
      }
    }
    this.voices.clear()
    this.openHat = null
    this.stopPreview()
  }

  private setPattern(id: PatternId, p: Pattern): void {
    this.set({ patterns: { ...this.state.patterns, [id]: p } })
    this.persist()
  }

  private persist(): void {
    const { patterns, current, kit, swing, mute, level, custom, shape, groove } = this.state
    try {
      localStorage.setItem(LS, JSON.stringify({ patterns, current, kit, swing, mute, level, custom, shape, groove }))
    } catch {
      /* not remembered */
    }
  }
}

export const drums = new Drums()
