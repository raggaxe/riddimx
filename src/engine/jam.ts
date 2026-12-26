import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { mic } from './mic'
import { AUX_COUNT } from './stems'
import { LiveStrip, type Dest, type StripSettings } from './livestrip'

/**
 * JAM page: the modules that play live next to the decks (DRUMS, BASS, KEYS, LEAD, AUDIO IN, MIC), each
 * with its own level, on key, CUE, AUX sends and destination A / B / M. The engines behind DRUMS,
 * INSTRUMENT and AUDIO IN come in later steps; their strips already exist, so routing is in place.
 * The MIC module is the MIC page's voice: its level and TALK are the MIC's own, only the route is new.
 */
export type JamModule = 'drums' | 'bass' | 'organ' | 'lead' | 'audioin' | 'mic'
/** The instruments each have a channel of their own (ids are the instrument tracks': KEYS is 'organ'). */
export const INST_MODULES = ['bass', 'organ', 'lead'] as const
export const JAM_MODULES: { id: JamModule; label: string }[] = [
  { id: 'drums', label: 'DRUMS' },
  { id: 'bass', label: 'BASS' },
  { id: 'organ', label: 'KEYS' },
  { id: 'lead', label: 'LEAD' },
  { id: 'audioin', label: 'AUDIO IN' },
  { id: 'mic', label: 'MIC' },
]
/** The JAM pages in the centre. The instruments are played and edited in the JAM tab below. */
export type JamPageId = 'mix' | 'drums' | 'audioin'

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
  bass: fresh('M'),
  organ: fresh('M'),
  lead: fresh('M'),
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
    // Saved before the instruments had a channel each: the one INSTRUMENT strip goes to all three.
    const old = (s.strips as Record<string, Partial<StripSettings>> | undefined)?.instrument
    const strips = Object.fromEntries(
      JAM_MODULES.map(({ id }) => [id, clean(s.strips?.[id] ?? (INST_MODULES.includes(id as never) ? old : undefined), DEFAULTS[id])]),
    ) as Record<JamModule, StripSettings>
    // The MIC's level and TALK stay the MIC page's: its strip only routes.
    strips.mic = { ...strips.mic, on: true, level: 1 }
    const was = s.page as string | undefined
    const page: JamPageId = was === 'drums' || was === 'instrument' ? 'drums' : was === 'audioin' ? was : 'mix'
    super({ page, strips, rec: false })
    const make = (id: JamModule, master: AudioNode, onDest?: (d: Dest) => void) => new LiveStrip(master, strips[id], onDest)
    // The voice leaves its fixed way to the master and goes through its strip; M is still after the duck.
    mic.voiceOut.disconnect()
    this.strip = {
      drums: make('drums', mixer.masterGain),
      bass: make('bass', mixer.masterGain),
      organ: make('organ', mixer.masterGain),
      lead: make('lead', mixer.masterGain),
      audioin: make('audioin', mixer.masterGain),
      mic: make('mic', mic.join, (d) => mic.setToDeck(d !== 'M')),
    }
    mic.voiceOut.connect(this.strip.mic.input)
    this.strip.mic.users.add(() => true) // the voice never waits
    mic.setToDeck(strips.mic.dest !== 'M')
  }

  /** Whether the voice goes where its strip says, or straight to the master (the JAM taken off the app). */
  routeVoice(on: boolean): void {
    const s = this.state.strips.mic
    this.strip.mic.update(on ? s : { ...s, dest: 'M', cue: false, aux: s.aux.map(() => 0) })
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
