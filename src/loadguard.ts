import { Store } from './store'
import type { Deck } from './engine/deck'
import type { Entry } from './library'

/** What the DJ answered: whether a deck on air that SYNCs to this one follows the new track's tempo. */
export interface LoadAnswer {
  follow: boolean
}

export interface LoadQuestion {
  entry: Entry
  deck: Deck
  /** The track playing on that deck, which would stop. */
  over: string | null
  /** The other deck, on air and in SYNC with this one: the tempo heard now, and with the new track (null: not known yet). */
  follower: { deck: Deck; now: number; next: number | null } | null
  at: number
}

/** Too soon after the question: the same press still bouncing, not an answer. */
const AGAIN_MS = 600

/**
 * A load that would be heard by the crowd waits here for a yes (LoadGuard.tsx shows it): over a track that is
 * playing, or on the deck that the one on air follows. Every way to load goes through library.load, which asks.
 */
class LoadGuard extends Store<{ ask: LoadQuestion | null }> {
  private go: ((answer: LoadAnswer) => void) | null = null

  constructor() {
    super({ ask: null })
  }

  /** Asks. LOAD pressed again on the controller, with the same track and deck, is the yes that changes no tempo. */
  ask(q: Omit<LoadQuestion, 'at'>, go: (answer: LoadAnswer) => void): void {
    const old = this.state.ask
    if (old && old.entry.id === q.entry.id && old.deck === q.deck) {
      if (performance.now() - old.at > AGAIN_MS) this.answer({ follow: false })
      return
    }
    this.go = go
    this.set({ ask: { ...q, at: performance.now() } })
  }

  answer(answer: LoadAnswer | null): void {
    const go = this.go
    this.go = null
    this.set({ ask: null })
    if (answer) go?.(answer)
  }
}

export const loadGuard = new LoadGuard()
