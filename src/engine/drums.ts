import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { clock } from './clock'
import { eachStep, scheduler } from './scheduler'
import { jam } from './jam'
import { CLOSED_HAT, KITS, OPEN_HAT, VOICE_COUNT, renderKit } from './drumkit'

/**
 * JAM drum machine: 8 voices × 16, 32 or 64 sixteenth-note steps, four patterns (A–D).
 *
 *   step: 0 off · 1 on · 2 accent (louder)
 *   voice ─► velocity ─► row (level, mute) ─► out ─► the DRUMS strip (level, CUE, AUX, A / B / M)
 *
 * Steps are counted on the JAM clock from its beat 0, so bar 1 of a pattern falls on a bar of the clock
 * (and, with SYNC A/B, on a bar of the deck). A pattern picked while playing waits for the end of the
 * one playing. Swing delays every second sixteenth. The open hat is cut by the closed hat.
 */
export const PATTERNS = ['A', 'B', 'C', 'D'] as const
export type PatternId = (typeof PATTERNS)[number]
export const LENGTHS = [16, 32, 64] as const
const MAX_STEPS = 64
const STEP_BEATS = 0.25 // a sixteenth
const ACCENT = 1
const NORMAL = 0.72
const LS = 'vx_jam_drums'

export interface Pattern {
  length: (typeof LENGTHS)[number]
  steps: number[][] // [voice][step] 0 | 1 | 2, always MAX_STEPS long
}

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
  return { length: 16, steps }
}

function cleanPattern(p: Partial<Pattern> | undefined): Pattern {
  const length = LENGTHS.includes(p?.length as 16) ? (p!.length as Pattern['length']) : 16
  const steps = emptySteps()
  p?.steps?.forEach((row, v) => row?.forEach((x, i) => v < VOICE_COUNT && i < MAX_STEPS && (steps[v][i] = x === 2 ? 2 : x ? 1 : 0)))
  return { length, steps }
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
  private buffers = new Map<string, AudioBuffer[]>()
  private openHat: { src: AudioBufferSourceNode; gain: GainNode } | null = null
  private voices = new Set<AudioBufferSourceNode>()
  private clip: { copy: Pattern | null } = { copy: null }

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
    })
    const ctx = mixer.ctx
    this.out = ctx.createGain()
    this.out.connect(jam.strip.drums.input)
    this.rows = Array.from({ length: VOICE_COUNT }, () => {
      const g = ctx.createGain()
      g.connect(this.out)
      return g
    })
    this.applyRows()
    void this.loadKit(this.state.kit)
    scheduler.add((from, to, timeOf) => this.schedule(from, to, timeOf))
  }

  // ───────────────────────── sound ─────────────────────────

  private async loadKit(id: string): Promise<void> {
    if (!this.buffers.has(id)) {
      const def = KITS.find((k) => k.id === id) ?? KITS[0]
      this.buffers.set(id, await renderKit(def, mixer.ctx.sampleRate))
    }
    this.set({ ready: true })
  }

  /** Plays one voice at an AudioContext time. */
  hit(voice: number, when: number, velocity: number): void {
    const kit = this.buffers.get(this.state.kit)
    if (!kit) return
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
    src.buffer = kit[voice]
    const gain = ctx.createGain()
    gain.gain.value = velocity
    src.connect(gain).connect(this.rows[voice])
    src.start(when)
    this.voices.add(src)
    src.onended = () => {
      gain.disconnect()
      this.voices.delete(src)
    }
    if (voice === OPEN_HAT) this.openHat = { src, gain }
  }

  private schedule(from: number, to: number, timeOf: (b: number) => number): void {
    const now = mixer.ctx.currentTime
    eachStep(from, to, STEP_BEATS, timeOf, (i, when) => {
      let s = this.state
      let p = s.patterns[s.current]
      // A queued pattern takes over on the first step of the pattern playing.
      if (s.queued && i % p.length === 0) {
        this.set({ current: s.queued, queued: null })
        s = this.state
        p = s.patterns[s.current]
      }
      const pos = i % p.length
      const stepTime = (timeOf((i + 1) * STEP_BEATS) - when)
      const swung = i % 2 === 1 ? when + (s.swing - 0.5) * 2 * stepTime : when
      if (swung < now) return
      for (let v = 0; v < VOICE_COUNT; v++) {
        const x = p.steps[v][pos]
        if (x && !s.mute[v]) this.hit(v, swung, x === 2 ? ACCENT : NORMAL)
      }
    })
  }

  private applyRows(): void {
    const now = mixer.ctx.currentTime
    this.rows.forEach((g, v) => g.gain.setTargetAtTime(this.state.mute[v] ? 0 : this.state.level[v], now, 0.005))
  }

  // ───────────────────────── editing ─────────────────────────

  /** Click on a step: off ─► on ─► accent ─► off. */
  cycleStep(voice: number, step: number): void {
    const s = this.state
    const p = s.patterns[s.current]
    const steps = p.steps.map((row) => row.slice())
    steps[voice][step] = (steps[voice][step] + 1) % 3
    this.setPattern(s.current, { ...p, steps })
  }

  setStep(voice: number, step: number, value: 0 | 1 | 2): void {
    const s = this.state
    const p = s.patterns[s.current]
    if (p.steps[voice][step] === value) return
    const steps = p.steps.map((row) => row.slice())
    steps[voice][step] = value
    this.setPattern(s.current, { ...p, steps })
  }

  setLength(length: Pattern['length']): void {
    const s = this.state
    const p = s.patterns[s.current]
    // A longer pattern starts as copies of the bars already there.
    const steps = p.steps.map((row) => row.map((x, i) => (i < p.length ? x : length > p.length ? row[i % p.length] : x)))
    this.setPattern(s.current, { length, steps })
    if (s.page * 16 >= length) this.set({ page: 0 })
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

  copy(): void {
    const p = this.state.patterns[this.state.current]
    this.clip.copy = { length: p.length, steps: p.steps.map((r) => r.slice()) }
  }

  get hasCopy(): boolean {
    return this.clip.copy !== null
  }

  paste(): void {
    if (this.clip.copy) this.setPattern(this.state.current, { length: this.clip.copy.length, steps: this.clip.copy.steps.map((r) => r.slice()) })
  }

  clear(): void {
    this.setPattern(this.state.current, { length: this.state.patterns[this.state.current].length, steps: emptySteps() })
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

  nextKit(): void {
    const i = KITS.findIndex((k) => k.id === this.state.kit)
    const kit = KITS[(i + 1) % KITS.length].id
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
    const { patterns, current, kit, swing, mute, level } = this.state
    return { patterns, current, kit, swing, mute, level }
  }

  /** A LIVE SESSION opened: everything replaced, cleaned like a saved state. */
  restore(s: Partial<ReturnType<Drums['snapshot']>>): void {
    const patterns = Object.fromEntries(PATTERNS.map((id) => [id, cleanPattern(s.patterns?.[id])])) as Record<PatternId, Pattern>
    const kit = KITS.some((k) => k.id === s.kit) ? s.kit! : KITS[0].id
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
    })
    this.applyRows()
    void this.loadKit(kit)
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
  }

  private setPattern(id: PatternId, p: Pattern): void {
    this.set({ patterns: { ...this.state.patterns, [id]: p } })
    this.persist()
  }

  private persist(): void {
    const { patterns, current, kit, swing, mute, level } = this.state
    try {
      localStorage.setItem(LS, JSON.stringify({ patterns, current, kit, swing, mute, level }))
    } catch {
      /* not remembered */
    }
  }
}

export const drums = new Drums()
