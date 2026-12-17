import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { decks, type Deck } from './deck'

/**
 * JAM clock: one musical timeline for everything the JAM page plays (drums, instruments, looper).
 *
 * The timeline is a straight line on the audio clock: beat(t) = anchorBeat + (t - anchorTime) · bpm / 60,
 * where t is AudioContext time. Events are scheduled on it with `start(when)`, so their timing comes from
 * the sound card, never from a UI timer.
 *
 *   INT  the line is ours: PLAY starts it, the BPM key moves it (re-anchored, so nothing jumps).
 *   A, B the line follows that deck's beat grid: beat 0 is the one of a bar of the track (barAt, or the
 *        grid anchor), so JAM bars fall on the deck's bars. Small differences are pulled in gently;
 *        a seek, a hot cue or a new grid makes it jump (epoch + 1) and the scheduler goes on from there.
 *        While the deck is stopped or has no grid, the clock keeps going at the last tempo (freewheel).
 */
export type ClockSource = 'A' | 'B' | 'INT'

export interface ClockState {
  source: ClockSource
  bpm: number // tempo as heard (a deck's BPM × its pitch, when following one)
  playing: boolean
  /** Following A/B but the deck gives no beat now (stopped, no grid): running on at the last tempo. */
  freewheel: boolean
  /** Raised every time the timeline jumps instead of being pulled in (seek, cue, new grid, source change). */
  epoch: number
}

export const BEATS_PER_BAR = 4
const MIN_BPM = 40
const MAX_BPM = 220
/** Differences smaller than this (in beats) are pulled in; larger ones are a jump. */
const JUMP = 0.08
/** Part of a small difference corrected on each follow step (about 25 ms apart). */
const PULL = 0.25
const LS = 'vx_jam_clock'

function saved(): Partial<Pick<ClockState, 'source' | 'bpm'>> {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

class Clock extends Store<ClockState> {
  private anchorTime = 0
  private anchorBeat = 0

  constructor() {
    const s = saved()
    super({
      source: s.source === 'A' || s.source === 'B' ? s.source : 'INT',
      bpm: clamp(s.bpm ?? 75, MIN_BPM, MAX_BPM),
      playing: false,
      freewheel: false,
      epoch: 0,
    })
  }

  private get ctx(): AudioContext {
    return mixer.ctx
  }

  /** Musical position (beats, from the one of bar 0) at an AudioContext time. */
  beatAt(t: number): number {
    return this.anchorBeat + ((t - this.anchorTime) * this.state.bpm) / 60
  }

  /** AudioContext time at which a beat falls. */
  timeOf(beat: number): number {
    return this.anchorTime + ((beat - this.anchorBeat) * 60) / this.state.bpm
  }

  /** Where the clock is now, for the display: bar (from 1), beat in the bar (from 1). */
  position(): { bar: number; beat: number } {
    const b = Math.max(0, this.beatAt(this.ctx.currentTime))
    return { bar: Math.floor(b / BEATS_PER_BAR) + 1, beat: (Math.floor(b) % BEATS_PER_BAR) + 1 }
  }

  play(): void {
    if (this.state.playing) return
    mixer.resume()
    const start = this.ctx.currentTime + 0.05
    const grid = this.deckBeat(start)
    if (grid) this.reanchor(start, grid.beat, grid.bpm, false)
    else this.reanchor(start, 0, this.state.bpm, false)
    this.set({ playing: true, epoch: this.state.epoch + 1 })
  }

  stop(): void {
    if (this.state.playing) this.set({ playing: false })
  }

  setBpm(bpm: number): void {
    const next = clamp(Math.round(bpm * 10) / 10, MIN_BPM, MAX_BPM)
    // Same beat now, new slope from here: nothing jumps.
    const now = this.ctx.currentTime
    this.anchorBeat = this.beatAt(now)
    this.anchorTime = now
    this.set({ bpm: next })
    this.persist()
  }

  private taps: number[] = []

  /**
   * TAP tempo: press in time. The tempo is the average gap of the last taps (a pause of two seconds
   * starts again), and it is the clock's own (SYNC goes to INT, since a deck would pull it back).
   */
  tap(): void {
    const now = performance.now()
    if (this.taps.length && now - this.taps[this.taps.length - 1] > 2000) this.taps = []
    this.taps.push(now)
    if (this.taps.length > 8) this.taps.shift()
    if (this.taps.length < 2) return
    const gap = (this.taps[this.taps.length - 1] - this.taps[0]) / (this.taps.length - 1)
    if (this.state.source !== 'INT') this.setSource('INT')
    this.setBpm(60000 / gap)
  }

  setSource(source: ClockSource): void {
    this.set({ source, freewheel: false })
    this.persist()
    if (this.state.playing) this.follow(true)
  }

  /**
   * Lines the clock up with its deck. The scheduler calls it before each look-ahead window; `force`
   * jumps straight onto the deck's beat (a new source).
   */
  follow(force = false): void {
    const { source, playing } = this.state
    if (source === 'INT' || !playing) return
    const now = this.ctx.currentTime
    const grid = this.deckBeat(now)
    if (!grid) {
      if (!this.state.freewheel) this.set({ freewheel: true })
      return
    }
    const mine = this.beatAt(now)
    const diff = grid.beat - mine
    if (force || this.state.freewheel || Math.abs(diff) > JUMP) {
      this.reanchor(now, grid.beat, grid.bpm, true)
      this.set({ freewheel: false })
      return
    }
    // Small difference: correct part of it, and take the deck's tempo.
    this.reanchor(now, mine + diff * PULL, grid.bpm, false)
  }

  /** The followed deck's position in beats (from the one of a bar) and tempo at a time; null if it gives none. */
  private deckBeat(t: number): { beat: number; bpm: number } | null {
    const { source } = this.state
    if (source === 'INT') return null
    const deck: Deck = decks[source === 'A' ? 0 : 1]
    const s = deck.get()
    if (!s.playing || !s.bpm || s.anchor === null) return null
    const rate = s.rate || 1
    const one = s.barAt ?? s.anchor
    const pos = deck.heardPosition() + (t - this.ctx.currentTime) * rate
    return { beat: ((pos - one) * s.bpm) / 60, bpm: s.bpm * rate }
  }

  private reanchor(time: number, beat: number, bpm: number, jump: boolean): void {
    this.anchorTime = time
    this.anchorBeat = beat
    const rounded = Math.round(bpm * 100) / 100
    const patch: Partial<ClockState> = {}
    if (rounded !== this.state.bpm) patch.bpm = rounded
    if (jump) patch.epoch = this.state.epoch + 1
    if (Object.keys(patch).length) this.set(patch)
  }

  private persist(): void {
    try {
      localStorage.setItem(LS, JSON.stringify({ source: this.state.source, bpm: this.state.source === 'INT' ? this.state.bpm : saved().bpm ?? this.state.bpm }))
    } catch {
      /* not remembered */
    }
  }
}

export const clock = new Clock()
