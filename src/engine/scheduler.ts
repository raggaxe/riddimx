import { mixer } from './mixer'
import { clock } from './clock'

/**
 * Look-ahead scheduler for the JAM clock. Every 25 ms it hands each job the stretch of the timeline
 * that will sound in the next ~120 ms; the job schedules its sounds with `start(when)` on the audio
 * clock. The window is kept in AudioContext seconds, so no moment is handed out twice: when the clock
 * jumps (a deck was seeked), the next window simply maps to the new beats.
 *
 * The timer is only the courier, never the timing: a late tick still schedules each sound at its exact
 * time, as long as it is late by less than the look-ahead. The app window never sleeps it
 * (backgroundThrottling is off in the desktop app).
 */
export type Job = (fromBeat: number, toBeat: number, timeOf: (beat: number) => number) => void

const TICK_MS = 25
const LOOKAHEAD = 0.12
/** A window that starts this far in the past is cut to now (the tab was stalled): late sounds are dropped, not crammed in. */
const STALE = 0.05

class Scheduler {
  private jobs = new Set<Job>()
  private until: number | null = null // AudioContext time scheduled up to
  private timer = 0
  /** Lateness of the worst tick so far, in seconds (for the drift test). */
  worstLate = 0

  constructor() {
    clock.subscribe(() => {
      if (!clock.get().playing) this.until = null
    })
    this.timer = window.setInterval(() => this.tick(), TICK_MS)
  }

  add(job: Job): () => void {
    this.jobs.add(job)
    return () => this.jobs.delete(job)
  }

  private tick(): void {
    clock.arrive(mixer.ctx.currentTime + LOOKAHEAD)
    if (!clock.get().playing || !this.jobs.size) {
      if (!clock.get().playing) this.until = null
      return
    }
    clock.follow()
    const now = mixer.ctx.currentTime
    let from = Math.max(this.until ?? now, clock.startAt)
    if (from < now - STALE) {
      this.worstLate = Math.max(this.worstLate, now - from)
      from = now
    }
    const to = now + LOOKAHEAD
    if (to <= from) return
    // The JAM lands on a deck inside this window: the old line up to there, the deck's from there on.
    const land = clock.landsBefore(to)
    if (land) {
      const at = Math.max(from, land.time)
      if (land.time > from) this.hand(clock.beatAt(from), land.beat - 1e-6)
      clock.touchDown(at)
      from = at
    }
    this.hand(clock.beatAt(from), clock.beatAt(to))
    this.until = to
  }

  private hand(fromBeat: number, toBeat: number): void {
    const timeOf = (b: number) => clock.timeOf(b)
    for (const job of this.jobs) {
      try {
        job(fromBeat, toBeat, timeOf)
      } catch (e) {
        console.error('JAM job failed', e)
      }
    }
  }

  dispose(): void {
    window.clearInterval(this.timer)
  }
}

export const scheduler = new Scheduler()

/** Each whole step (of `size` beats) whose start is in [from, to): calls back with its index and time. */
export function eachStep(from: number, to: number, size: number, timeOf: (b: number) => number, fn: (step: number, when: number) => void): void {
  for (let i = Math.ceil(from / size - 1e-9); i * size < to; i++) fn(i, timeOf(i * size))
}
