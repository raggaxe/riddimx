import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { mic } from './mic'
import { AUX_COUNT } from './stems'
import { LiveStrip, type Dest, type StripSettings } from './livestrip'

/**
 * JAM page: the four modules that play live next to the decks (DRUMS, INSTRUMENT, AUDIO IN, MIC), each
 * with its own level, on key, CUE, AUX sends and destination A / B / M. The engines behind DRUMS,
 * INSTRUMENT and AUDIO IN come in later steps; their strips already exist, so routing is in place.
 * The MIC module is the MIC page's voice: its level and TALK are the MIC's own, only the route is new.
 */
export type JamModule = 'drums' | 'instrument' | 'audioin' | 'mic'
export const JAM_MODULES: { id: JamModule; label: string }[] = [
  { id: 'drums', label: 'DRUMS' },
  { id: 'instrument', label: 'INSTRUMENT' },
  { id: 'audioin', label: 'AUDIO IN' },
  { id: 'mic', label: 'MIC' },
]
export type JamPageId = 'mix' | 'drums' | 'instrument' | 'audioin' | 'session'

export interface JamState {
  page: JamPageId
  /** REC: what is played by hand while the clock runs is written into the pattern (DRUMS now, INSTRUMENT later). */
  rec: boolean
  strips: Record<JamModule, StripSettings>
}

const LS = 'vx_jam'
const fresh = (dest: Dest): StripSettings => ({ on: true, level: 0.8, dest, cue: false, aux: Array(AUX_COUNT).fill(0) })
const DEFAULTS: Record<JamModule, StripSettings> = {
  drums: fresh('M'),
  instrument: fresh('M'),
  audioin: fresh('M'),
  mic: { ...fresh('M'), level: 1 },
}

function clean(saved: Partial<StripSettings> | undefined, base: StripSettings): StripSettings {
  const s = { ...base, ...(saved ?? {}) }
  return {
    on: s.on !== false,
    level: clamp(Number(s.level) || 0, 0, 1.25),
    dest: s.dest === 'A' || s.dest === 'B' ? s.dest : 'M',
    cue: s.cue === true,
    aux: Array.from({ length: AUX_COUNT }, (_, i) => clamp(Number(s.aux?.[i]) || 0, 0, 1)),
  }
}

function saved(): Partial<JamState> {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

class Jam extends Store<JamState> {
  readonly strip: Record<JamModule, LiveStrip>

  constructor() {
    const s = saved()
    const strips = Object.fromEntries(
      JAM_MODULES.map(({ id }) => [id, clean(s.strips?.[id], DEFAULTS[id])]),
    ) as Record<JamModule, StripSettings>
    // The MIC's level and TALK stay the MIC page's: its strip only routes.
    strips.mic = { ...strips.mic, on: true, level: 1 }
    const page: JamPageId = s.page === 'drums' || s.page === 'instrument' || s.page === 'audioin' || s.page === 'session' ? s.page : 'mix'
    super({ page, strips, rec: false })
    const make = (id: JamModule, master: AudioNode, onDest?: (d: Dest) => void) => new LiveStrip(master, strips[id], onDest)
    // The voice leaves its fixed way to the master and goes through its strip; M is still after the duck.
    mic.voiceOut.disconnect()
    this.strip = {
      drums: make('drums', mixer.masterGain),
      instrument: make('instrument', mixer.masterGain),
      audioin: make('audioin', mixer.masterGain),
      mic: make('mic', mic.join, (d) => mic.setToDeck(d !== 'M')),
    }
    mic.voiceOut.connect(this.strip.mic.input)
    mic.setToDeck(strips.mic.dest !== 'M')
  }

  setRec(rec: boolean): void {
    this.set({ rec })
  }

  setPage(page: JamPageId): void {
    this.set({ page })
    this.persist()
  }

  update(id: JamModule, change: Partial<StripSettings>): void {
    if (id === 'mic') {
      // Level and on/off of the voice are the MIC's own (level, TALK).
      delete change.level
      delete change.on
    }
    this.strip[id].update(change)
    this.set({ strips: { ...this.state.strips, [id]: this.strip[id].get() } })
    this.persist()
  }

  snapshot() {
    return { strips: this.state.strips }
  }

  /** A LIVE SESSION opened: every strip set as it was (the MIC's level and TALK stay the MIC's). */
  restore(s: Partial<ReturnType<Jam['snapshot']>>): void {
    for (const { id } of JAM_MODULES) this.update(id, clean(s.strips?.[id], DEFAULTS[id]))
  }

  /** PANIC: every module silent at once (CUE and AUX sends too); press its name to bring it back. */
  panic(): void {
    for (const { id } of JAM_MODULES) {
      this.strip[id].cut()
      if (id !== 'mic' && this.state.strips[id].on) this.update(id, { on: false })
    }
    // The voice is cut by the MIC's own panic; its strip comes back open for the next TALK.
    this.strip.mic.update({})
  }

  private persist(): void {
    try {
      localStorage.setItem(LS, JSON.stringify({ page: this.state.page, strips: this.state.strips }))
    } catch {
      /* not remembered */
    }
  }
}

export const jam = new Jam()
