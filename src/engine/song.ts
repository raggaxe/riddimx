import { Store, clamp } from '../store'
import { clock } from './clock'
import { mixer } from './mixer'
import type { PatternId } from './drums'

/**
 * SONG: the JAM laid out as parts on a timeline. Each part plays one drum pattern (A–D) for a number of bars,
 * with BASS, KEYS and LEAD in or out, e.g. A 16 · A 8 · C 4 · A 8 · B 8 · C 4. With PLAY SONG on, the drum
 * machine and the instruments follow it from the bar the JAM started on; off, they loop as always.
 *
 * REC TAKE writes the parts while you play live: each bar remembers the pattern playing and which instruments
 * were in, and bars that are the same in a row become one part.
 */
export const SONG_INST = ['bass', 'organ', 'lead'] as const
export type SongInst = (typeof SONG_INST)[number]

export interface Part {
  id: number
  pattern: PatternId
  bars: number
  /** Which instruments play in this part. */
  plays: Record<SongInst, boolean>
}

export interface SongState {
  parts: Part[]
  /** The drums and instruments follow the parts (else they loop as before). */
  on: boolean
  /** At the end, back to the first part (else the JAM stops there). */
  loop: boolean
  /** Writing the parts from what is played live. */
  rec: boolean
  /** The part playing now (index), or null. */
  now: number | null
}

/** The drum patterns (kept here too: drums.ts reads the song while it loads). */
const PATTERNS: readonly PatternId[] = ['A', 'B', 'C', 'D']
export const MAX_BARS = 64
const LS = 'vx_song'
let nextId = 1
const allIn = (): Record<SongInst, boolean> => ({ bass: true, organ: true, lead: true })

function cleanPart(p: Partial<Part> | undefined): Part | null {
  if (!p || !PATTERNS.includes(p.pattern as PatternId)) return null
  return {
    id: nextId++,
    pattern: p.pattern as PatternId,
    bars: clamp(Math.round(Number(p.bars) || 1), 1, MAX_BARS),
    plays: Object.fromEntries(SONG_INST.map((k) => [k, p.plays?.[k] !== false])) as Record<SongInst, boolean>,
  }
}

function saved(): Partial<SongState> {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

class Song extends Store<SongState> {
  /** Clock beat where bar 1 of the song falls (set on the first window after PLAY). */
  private origin: number | null = null
  /** Which instruments are in right now (set by the instruments: not muted and with notes). */
  live: () => Record<SongInst, boolean> = allIn
  private stopTimer = 0

  constructor() {
    const s = saved()
    const parts = (Array.isArray(s.parts) ? s.parts : []).map(cleanPart).filter((p): p is Part => !!p)
    super({ parts, on: s.on === true && parts.length > 0, loop: s.loop !== false, rec: false, now: null })
    clock.subscribe(() => {
      if (clock.get().playing) return
      this.origin = null
      window.clearTimeout(this.stopTimer)
      if (this.state.now !== null || this.state.rec) this.set({ now: null, rec: false })
    })
  }

  get totalBars(): number {
    return this.state.parts.reduce((n, p) => n + p.bars, 0)
  }

  /** The first bar of each part, counted from 0. */
  starts(): number[] {
    let at = 0
    return this.state.parts.map((p) => ((at += p.bars), at - p.bars))
  }

  /** Bar the song starts from at the next PLAY (picked on the ruler while stopped). */
  private startBar = 0

  private anchor(beat: number): number {
    if (this.origin === null) this.origin = Math.floor(beat / 4 + 1e-9) * 4 - Math.min(this.startBar, Math.max(0, this.totalBars - 1)) * 4
    return beat - this.origin
  }

  /** Where the song is now, in beats from its start (wrapped when it loops), or null when it is not playing it. */
  where(): number | null {
    if (this.origin === null || !clock.get().playing || !this.active) return null
    const total = this.totalBars * 4
    const rel = clock.beatAt(mixer.ctx.currentTime) - this.origin
    if (rel < 0 || !total) return null
    return this.state.loop ? rel % total : Math.min(rel, total)
  }

  /** Bar the song starts from when stopped (the playhead's spot), in bars. */
  get cue(): number {
    return this.startBar
  }

  /** The ruler was pressed: playing, the song goes there on the next bar; stopped, PLAY starts there. */
  seek(bar: number): void {
    bar = clamp(Math.floor(bar), 0, Math.max(0, this.totalBars - 1))
    window.clearTimeout(this.stopTimer)
    this.stopTimer = 0
    if (this.origin !== null && clock.get().playing) {
      const next = Math.ceil(clock.beatAt(mixer.ctx.currentTime) / 4 + 1e-9) * 4
      this.origin = next - bar * 4
    } else this.startBar = bar
    this.set({ now: this.state.now })
  }

  /** Bar of the song (from 0) a clock beat falls in, wrapped when it loops; null once it is over. */
  private barAt(beat: number): { bar: number; off: number } | null {
    const total = this.totalBars
    if (!total) return null
    const rel = this.anchor(beat)
    if (rel < 0) return null
    const beats = total * 4
    if (rel >= beats && !this.state.loop) return null
    const r = rel % beats
    return { bar: Math.floor(r / 4 + 1e-9), off: r }
  }

  /** What the drums play at a clock beat while the song is on: the part and the beats into it; null: silence. */
  at(beat: number): { index: number; part: Part; into: number } | null {
    const b = this.barAt(beat)
    if (!b) {
      this.endAt(beat)
      return null
    }
    const starts = this.starts()
    let index = starts.length - 1
    while (index > 0 && starts[index] > b.bar) index--
    if (this.state.now !== index) queueMicrotask(() => this.state.on && this.set({ now: index }))
    return { index, part: this.state.parts[index], into: b.off - starts[index] * 4 }
  }

  /** The song is on and this instrument is out at that beat (or the song is over). */
  silent(inst: SongInst, beat: number): boolean {
    if (!this.active) return false
    const a = this.at(beat)
    return !a || !a.part.plays[inst]
  }

  get active(): boolean {
    return this.state.on && !this.state.rec && this.state.parts.length > 0
  }

  /** Not looping: the JAM stops when the last part ends. */
  private endAt(beat: number): void {
    if (this.state.loop || this.stopTimer || !clock.get().playing || this.origin === null) return
    const end = clock.timeOf(this.origin + this.totalBars * 4)
    const ms = Math.max(0, (end - clock.timeOf(beat)) * 1000)
    this.stopTimer = window.setTimeout(() => {
      this.stopTimer = 0
      clock.stop()
    }, ms)
  }

  /** REC TAKE: called on the first step of every bar with what is playing; the same bar again grows the last part. */
  capture(beat: number, pattern: PatternId): void {
    if (!this.state.rec) return
    const plays = this.live()
    this.anchor(beat)
    const parts = this.state.parts
    const last = parts[parts.length - 1]
    const same = last && last.pattern === pattern && SONG_INST.every((k) => last.plays[k] === plays[k]) && last.bars < MAX_BARS
    const next = same ? parts.map((p) => (p === last ? { ...p, bars: p.bars + 1 } : p)) : [...parts, { id: nextId++, pattern, bars: 1, plays: { ...plays } }]
    queueMicrotask(() => this.set({ parts: next, now: next.length - 1 }))
    this.persistSoon()
  }

  // ───────────────────────── editing ─────────────────────────

  setOn(on: boolean): void {
    this.set({ on: on && this.state.parts.length > 0, rec: false })
    this.persist()
  }

  setLoop(loop: boolean): void {
    window.clearTimeout(this.stopTimer)
    this.stopTimer = 0
    this.set({ loop })
    this.persist()
  }

  /** REC TAKE: a new arrangement from what is played from the next bar on (the song stops following). */
  setRec(rec: boolean): void {
    if (rec) {
      this.origin = null
      this.set({ rec: true, on: false, parts: [], now: null })
    } else this.set({ rec: false, on: this.state.parts.length > 0 })
    this.persist()
  }

  add(pattern: PatternId, after?: number): void {
    const parts = [...this.state.parts]
    const like = after !== undefined ? parts[after] : parts[parts.length - 1]
    const part: Part = { id: nextId++, pattern, bars: 8, plays: like ? { ...like.plays } : allIn() }
    parts.splice(after !== undefined ? after + 1 : parts.length, 0, part)
    this.set({ parts })
    this.persist()
  }

  update(index: number, change: Partial<Omit<Part, 'id'>>): void {
    const parts = this.state.parts.map((p, i) => (i === index ? { ...p, ...change, bars: clamp(Math.round(change.bars ?? p.bars), 1, MAX_BARS) } : p))
    this.set({ parts })
    this.persist()
  }

  toggle(index: number, inst: SongInst): void {
    const p = this.state.parts[index]
    if (p) this.update(index, { plays: { ...p.plays, [inst]: !p.plays[inst] } })
  }

  duplicate(index: number): void {
    const p = this.state.parts[index]
    if (!p) return
    const parts = [...this.state.parts]
    parts.splice(index + 1, 0, { ...p, id: nextId++, plays: { ...p.plays } })
    this.set({ parts })
    this.persist()
  }

  move(index: number, by: -1 | 1): void {
    const to = index + by
    const parts = [...this.state.parts]
    if (to < 0 || to >= parts.length) return
    ;[parts[index], parts[to]] = [parts[to], parts[index]]
    this.set({ parts })
    this.persist()
  }

  remove(index: number): void {
    const parts = this.state.parts.filter((_, i) => i !== index)
    this.set({ parts, on: this.state.on && parts.length > 0 })
    this.persist()
  }

  clear(): void {
    this.set({ parts: [], on: false, now: null })
    this.persist()
  }

  snapshot() {
    return { parts: this.state.parts.map(({ pattern, bars, plays }) => ({ pattern, bars, plays })), on: this.state.on, loop: this.state.loop }
  }

  restore(s: Partial<ReturnType<Song['snapshot']>> | undefined): void {
    const parts = (Array.isArray(s?.parts) ? s.parts : []).map(cleanPart).filter((p): p is Part => !!p)
    this.set({ parts, on: s?.on === true && parts.length > 0, loop: s?.loop !== false, rec: false, now: null })
    this.persist()
  }

  private saveTimer = 0
  private persistSoon(): void {
    window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => this.persist(), 500)
  }

  private persist(): void {
    try {
      localStorage.setItem(LS, JSON.stringify(this.snapshot()))
    } catch {
      /* not remembered */
    }
  }
}

export const song = new Song()
