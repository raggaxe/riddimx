import { Store } from '../store'
import { dubBox } from './dubbox'
import { myDrops, type SavedDrop } from './mydrops'
import { liveDeck, outboard } from './outboard'
import { DROP_PAD, padName, sampler, type Pad } from './sampler'

/**
 * The DROP key of the DUB page: the drop on it (it sounds through the Dub Box, with the controls of FIRE),
 * when it starts (on the next bar of the deck on air, or at once) and whether the bass goes out with it.
 * With no drop on it, DROP is the bass cut on its own.
 */
export interface DropKeyState {
  onBar: boolean
  bassCut: boolean // the bass out for one bar as the drop plays
  waiting: boolean // pressed, and waiting for the bar
}

/** The slot has this drop (loaded from the bank: same name and length). */
export const holds = (slot: Pad, drop: { name: string; duration: number }) => slot.name === drop.name && Math.abs(slot.duration - drop.duration) < 0.05

const LS = 'vx_dropkey'
/** The bass cut is asked just ahead of the bar, so that it starts on it and not on the beat after. */
const AHEAD = 0.08

function saved(): Pick<DropKeyState, 'onBar' | 'bassCut'> {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || '{}')
    return { onBar: v.onBar !== false, bassCut: v.bassCut === true }
  } catch {
    return { onBar: true, bassCut: false }
  }
}

class DropKey extends Store<DropKeyState> {
  private timers: number[] = []
  private wanted: string | null = null // the bank drop on its way to the key
  private loading: Promise<unknown> = Promise.resolve()

  constructor() {
    super({ ...saved(), waiting: false })
    sampler.onStopAll.add(() => {
      this.cancel()
      dubBox.stopDrop()
    })
  }

  /** DROP pressed. Playing, or waiting for the bar: a second press stops it. */
  press(): void {
    const key = sampler.get().drop
    if (!padName(key)) return outboard.drop()
    if (this.state.waiting) return this.cancel()
    if (dubBox.get().dropPlaying) return dubBox.stopDrop()
    const bar = this.state.onBar ? (liveDeck()?.nextBar() ?? null) : null
    if (!bar) {
      this.play()
      if (this.state.bassCut) outboard.drop()
      return
    }
    this.set({ waiting: true })
    if (this.state.bassCut) this.timers.push(window.setTimeout(() => outboard.drop(), Math.max(0, bar.wait - AHEAD) * 1000))
    this.timers.push(
      window.setTimeout(() => {
        this.timers = []
        this.set({ waiting: false })
        this.play()
      }, bar.wait * 1000),
    )
  }

  /** The drop sounds through the Dub Box (the echo, spring and pitch of FIRE); with no audio of it, through the Sampler. */
  private play(): void {
    const buffer = sampler.buffer(DROP_PAD)
    if (buffer) dubBox.playDrop(buffer, sampler.get().drop.gain)
    else sampler.press(DROP_PAD)
  }

  cancel(): void {
    this.timers.forEach((t) => window.clearTimeout(t))
    this.timers = []
    if (this.state.waiting) this.set({ waiting: false })
  }

  setOnBar(onBar: boolean): void {
    this.set({ onBar })
    this.keep()
  }

  setBassCut(bassCut: boolean): void {
    this.set({ bassCut })
    this.keep()
  }

  /** RESET: on the bar, no bass cut, the drop at the level it was made. */
  reset(): void {
    this.set({ onBar: true, bassCut: false })
    this.keep()
    sampler.setGain(DROP_PAD, 0)
  }

  /** The next / previous drop of the bank onto the key. */
  step(dir: 1 | -1): void {
    const { list } = myDrops.get()
    if (!list.length) return
    const at = this.at(list)
    this.load(list[at < 0 ? (dir > 0 ? 0 : list.length - 1) : (at + dir + list.length) % list.length])
  }

  /** The dice: another drop of the bank, any one. */
  random(): void {
    const { list } = myDrops.get()
    const at = this.at(list)
    const others = list.filter((_, i) => i !== at)
    if (others.length) this.load(others[Math.floor(Math.random() * others.length)])
  }

  /** A drop of the bank onto the key. The key keeps its LEVEL. */
  load(drop: SavedDrop): void {
    this.cancel()
    this.wanted = drop.id
    this.loading = this.loading.then(() => this.put(drop)).catch(() => undefined)
  }

  /** Where the drop of the key (or the one on its way there) is in the bank; -1 when it is not in it. */
  private at(list: SavedDrop[]): number {
    const key = sampler.get().drop
    return list.findIndex((d) => (this.wanted ? d.id === this.wanted : holds(key, d)))
  }

  private async put(drop: SavedDrop): Promise<void> {
    // Another was asked for while this one waited its turn.
    if (this.wanted !== drop.id) return
    const wav = await myDrops.wav(drop.id)
    if (wav) {
      const { gain } = sampler.get().drop
      const ok = await sampler.load(DROP_PAD, new File([wav.slice()], drop.name + '.wav', { type: 'audio/wav' }), false)
      if (ok) sampler.setGain(DROP_PAD, gain)
    }
    if (this.wanted === drop.id) this.wanted = null
  }

  private keep(): void {
    try {
      localStorage.setItem(LS, JSON.stringify({ onBar: this.state.onBar, bassCut: this.state.bassCut }))
    } catch {
      /* not remembered */
    }
  }
}

export const dropKey = new DropKey()
