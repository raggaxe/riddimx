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
 *
 * Coming in on the one. PLAY with a deck on air waits for the next one of its bars (`waiting`) and starts
 * there, on bar 1 of the patterns. The other way round, a deck started over a running JAM: the JAM's bar
 * ends on a drum fill (AUTO FILL) and bar 1 falls on the one of the track (`land`). A file is held until
 * the fill is over, so its one is on time to the sample; a stream starts at once, and the JAM jumps onto
 * its grid and fills up to its next one.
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
  /** PLAY pressed: coming in on the next one of this deck. */
  waiting: 'A' | 'B' | null
  /** A deck started over the running JAM: a drum fill, then both together on the one. */
  autoFill: boolean
  /** The deck the JAM is about to land on. */
  landing: 'A' | 'B' | null
}

/** The drum fill before a landing: the last `span` sixteenths before `beat`. */
export interface LandFill {
  beat: number
  span: 4 | 8
  seed: number
}

interface Landing {
  deck: 0 | 1
  beat: number // where bar 1 comes in, on the timeline as it is until then
  /** A file whose start is ours: 'wait' until it is launched, then 'go'. Null: the deck plays already. */
  hold: 'wait' | 'go' | null
  fill: LandFill | null
}

const NAMES = ['A', 'B'] as const
/** A multiple of every pattern and loop length (beats). */
const LONG = 64
/** A stream may give its beat grid only a moment after it starts: how long the JAM waits for it (seconds). */
const GRID_WAIT = 4

export const BEATS_PER_BAR = 4
const MIN_BPM = 40
const MAX_BPM = 220
/** Differences smaller than this (in beats) are pulled in; larger ones are a jump. */
const JUMP = 0.08
/** Part of a small difference corrected on each follow step (about 25 ms apart). */
const PULL = 0.25
const LS = 'vx_jam_clock'

function saved(): Partial<Pick<ClockState, 'source' | 'bpm' | 'autoFill'>> {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

class Clock extends Store<ClockState> {
  private anchorTime = 0
  private anchorBeat = 0
  /** Beat of the followed deck that is beat 0 here (always the one of a bar). */
  private origin = 0
  private land: Landing | null = null
  /** A deck that has just started and gives no grid yet. */
  private fresh: { deck: 0 | 1; until: number } | null = null
  /** AudioContext time of the first beat after PLAY: nothing sounds before it. */
  startAt = 0
  private seed = 0
  private letting = false // a held file let go without the JAM: not a deck to land on

  constructor() {
    const s = saved()
    super({
      source: s.source === 'A' || s.source === 'B' ? s.source : 'INT',
      bpm: clamp(s.bpm ?? 75, MIN_BPM, MAX_BPM),
      playing: false,
      freewheel: false,
      epoch: 0,
      waiting: null,
      autoFill: s.autoFill !== false,
      landing: null,
    })
    decks.forEach((d, k) => {
      const i = k as 0 | 1
      d.onPress = () => this.holdDeck(i)
      let was = d.get().playing
      d.subscribe(() => {
        const is = d.get().playing
        if (is && !was) this.deckStarted(i)
        was = is
      })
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

  /** PLAY: on the next one of the deck on air (again while waiting: cancel), at once when there is none. */
  play(): void {
    if (this.state.playing) return
    if (this.state.waiting) {
      this.set({ waiting: null })
      return
    }
    mixer.resume()
    const i = this.onAir()
    if (i !== null) {
      this.set({ source: NAMES[i], waiting: NAMES[i], freewheel: false })
      this.persist()
      return
    }
    this.startAt = this.ctx.currentTime + 0.05
    this.reanchor(this.startAt, 0, this.state.bpm, false)
    this.set({ playing: true, epoch: this.state.epoch + 1 })
  }

  stop(): void {
    this.fresh = null
    this.startAt = 0
    if (this.state.playing || this.state.waiting) this.set({ playing: false, waiting: null })
    this.drop()
  }

  setAutoFill(autoFill: boolean): void {
    if (!autoFill && this.land?.fill) this.land.fill = null
    this.set({ autoFill })
    this.persist()
  }

  /** The fill the drums play now, or null. */
  get fill(): LandFill | null {
    return this.land?.fill ?? null
  }

  /** Beats left until PLAY comes in (for the display), or null. */
  beatsToEntry(): number | null {
    const { waiting } = this.state
    if (!waiting) return null
    const grid = this.gridOf(waiting === 'A' ? 0 : 1, this.ctx.currentTime)
    return grid && Math.ceil(grid.beat / BEATS_PER_BAR) * BEATS_PER_BAR - grid.beat
  }

  private level(i: 0 | 1): number {
    return decks[i].get().volume * mixer.sideGain(i)
  }

  /** The deck PLAY comes in with: the one SYNC follows, else the louder one on air. It needs a beat grid. */
  private onAir(): 0 | 1 | null {
    const now = this.ctx.currentTime
    const { source } = this.state
    const followed = source === 'INT' ? null : source === 'A' ? 0 : 1
    if (followed !== null && this.gridOf(followed, now)) return followed
    const [a, b] = ([0, 1] as const).map((i) => (this.gridOf(i, now) ? this.level(i) : 0))
    if (a < 0.02 && b < 0.02) return null
    return a >= b ? 0 : 1
  }

  /** The JAM goes along with a deck that starts now: the one it follows, or (AUTO FILL) the only one, on air. */
  private goesWith(i: 0 | 1): boolean {
    const s = this.state
    if (!s.playing || decks[i ? 0 : 1].get().playing) return false
    return s.source === NAMES[i] || (s.autoFill && this.level(i) >= 0.02)
  }

  private makeFill(beat: number, left: number): LandFill | null {
    return this.state.autoFill ? { beat, span: left >= 2 ? 8 : 4, seed: this.seed++ } : null
  }

  private setLand(land: Landing): void {
    this.fresh = null
    this.land = land
    this.set({ landing: NAMES[land.deck] })
  }

  /** No landing any more; a file still held for it starts now. */
  private drop(): void {
    const land = this.land
    if (!land) return
    this.land = null
    this.set({ landing: null })
    const deck = decks[land.deck]
    if (land.hold !== 'wait' || !deck.isHeld) return
    this.letting = true
    deck.play()
    this.letting = false
  }

  /** PLAY pressed on a deck: true when the file waits for the end of the JAM's bar. */
  private holdDeck(i: 0 | 1): boolean {
    if (!this.state.autoFill || (this.land && this.land.deck !== i) || !this.goesWith(i)) return false
    const lead = decks[i].toOne()
    if (lead === null) return false
    this.holdFrom(i, lead)
    return true
  }

  /** The first bar end with room for a fill and for what the track plays before its one. */
  private holdFrom(i: 0 | 1, lead: number): void {
    const now = this.ctx.currentTime
    const b = this.beatAt(now)
    const beats = Math.max(1, ((lead + 0.15) * this.state.bpm) / 60)
    const beat = Math.ceil((b + beats) / BEATS_PER_BAR) * BEATS_PER_BAR
    this.setLand({ deck: i, beat, hold: 'wait', fill: this.makeFill(beat, beat - b) })
  }

  private deckStarted(i: 0 | 1): void {
    const land = this.land
    if (land && (land.deck !== i || land.hold === 'go')) return // ours, or another one is coming in
    if (this.letting || decks[i].previewing || !this.goesWith(i)) return
    this.land = null
    this.fresh = { deck: i, until: this.ctx.currentTime + GRID_WAIT }
    this.meet()
  }

  /** A deck that plays already: onto its grid now, and bar 1 on its next one. */
  private meet(): void {
    const fresh = this.fresh
    if (!fresh) return
    const now = this.ctx.currentTime
    const grid = this.gridOf(fresh.deck, now)
    if (!grid) {
      if (now > fresh.until || !decks[fresh.deck].get().playing) {
        this.fresh = null
        if (this.state.landing) this.set({ landing: null })
      }
      return
    }
    const one = Math.ceil((grid.beat + (this.state.autoFill ? 1 : 0.25)) / BEATS_PER_BAR) * BEATS_PER_BAR
    this.origin = one - LONG
    this.set({ source: NAMES[fresh.deck], freewheel: false })
    this.persist()
    this.reanchor(now, grid.beat - this.origin, grid.bpm, true)
    this.setLand({ deck: fresh.deck, beat: LONG, hold: null, fill: this.makeFill(LONG, one - grid.beat) })
  }

  /**
   * Called by the scheduler before each window, which ends at `to`: PLAY waiting for the one, a file held
   * for the landing, a deck that has just started.
   */
  arrive(to: number): void {
    const now = this.ctx.currentTime
    const { waiting } = this.state
    if (waiting) {
      const i = waiting === 'A' ? 0 : 1
      const grid = this.gridOf(i, now)
      if (!grid) {
        this.set({ waiting: null })
        return
      }
      const one = Math.ceil((grid.beat + (0.01 * grid.bpm) / 60) / BEATS_PER_BAR) * BEATS_PER_BAR
      const at = now + ((one - grid.beat) * 60) / grid.bpm
      if (at >= to) return
      this.origin = one
      this.startAt = at
      this.reanchor(at, 0, grid.bpm, false)
      this.set({ playing: true, waiting: null, epoch: this.state.epoch + 1 })
      return
    }
    if (!this.state.playing) return
    this.meet()
    const land = this.land
    if (!land) return
    const deck = decks[land.deck]
    if (land.hold === 'wait') {
      const lead = deck.isHeld ? deck.toOne() : null
      if (lead === null) return this.drop() // PLAY taken back, or another track
      const at = this.timeOf(land.beat) - lead
      if (at < now) this.holdFrom(land.deck, lead) // moved meanwhile: no time left before this one
      else if (at < to) {
        land.hold = 'go'
        deck.launch(at)
      }
    } else if (!deck.get().playing) this.drop()
  }

  /** When bar 1 comes in, if that is before `to`. */
  landsBefore(to: number): { beat: number; time: number } | null {
    const land = this.land
    if (!land || land.hold === 'wait') return null
    const time = this.timeOf(land.beat)
    return time < to ? { beat: land.beat, time } : null
  }

  /** The line from `time` on is the deck's: beat 0 on its one. */
  touchDown(time: number): void {
    const land = this.land
    if (!land) return
    this.land = null
    const grid = this.gridOf(land.deck, time)
    this.origin = grid ? Math.round(grid.beat / BEATS_PER_BAR) * BEATS_PER_BAR : 0
    this.reanchor(time, 0, grid?.bpm ?? this.state.bpm, true)
    this.set({ source: NAMES[land.deck], landing: null, freewheel: false })
    this.persist()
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
    this.fresh = null
    this.drop()
    this.origin = 0
    this.set({ source, freewheel: false, waiting: null })
    this.persist()
    if (this.state.playing) this.follow(true)
  }

  /**
   * Lines the clock up with its deck. The scheduler calls it before each look-ahead window; `force`
   * jumps straight onto the deck's beat (a new source).
   */
  follow(force = false): void {
    const { source, playing } = this.state
    if (source === 'INT' || !playing || this.land?.hold) return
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
    const grid = this.gridOf(source === 'A' ? 0 : 1, t)
    if (!grid) return null
    // The track went back before our beat 0 (a seek, a hot cue): same place in every pattern, further on.
    if (grid.beat - this.origin < -BEATS_PER_BAR) this.origin -= Math.ceil((this.origin - grid.beat) / LONG) * LONG
    return { beat: grid.beat - this.origin, bpm: grid.bpm }
  }

  /** A deck's beat, counted from the first one of the track, and its tempo. */
  private gridOf(i: 0 | 1, t: number): { beat: number; bpm: number } | null {
    const deck: Deck = decks[i]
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
      localStorage.setItem(LS, JSON.stringify({ source: this.state.source, bpm: this.state.source === 'INT' ? this.state.bpm : saved().bpm ?? this.state.bpm, autoFill: this.state.autoFill }))
    } catch {
      /* not remembered */
    }
  }
}

export const clock = new Clock()
