import { face, guest, level, mine, reading, takePatches, unwrap, type Path, type Rule } from './face'
import { Store } from './store'
import { loadGuard, type LoadAnswer } from './loadguard'
import { library as ownLibrary, type Entry } from './library'
import * as deckE from './engine/deck'
import * as mixerE from './engine/mixer'
import * as samplerE from './engine/sampler'
import * as dubE from './engine/dubbox'
import * as outE from './engine/outboard'
import * as isoE from './engine/isolator'
import * as plugE from './engine/plugin'
import * as aiE from './engine/dubai'
import * as fireE from './engine/aifire'
import * as autoE from './engine/autodub'
import * as movesE from './engine/moves'
import * as dropE from './engine/dropkey'
import * as dubSetE from './engine/dub'
import * as rewE from './engine/rewind'
import { myDrops, type SavedDrop } from './engine/mydrops'
import { STEMS } from './engine/stems'

/**
 * The faces of the app's core: decks, mixer, sampler, Dub Box, effects and library. The screens and the
 * controllers import these, never the engine's own (see face.ts). The JAM's are in deskJam.ts, because it
 * only loads when it is installed.
 */

type Deck = deckE.Deck
type DeckName = 'A' | 'B'

guest.ctx = mixerE.mixer.ctx

const to =
  (...path: Path) =>
  (_: unknown, v: unknown): [Path, unknown][] => [[path, v]]
/** `update(change)`: every field of the change. */
const fields =
  (...path: Path) =>
  (_: unknown, change: object): [Path, unknown][] =>
    Object.entries(change).map(([k, v]) => [[...path, k], v])
const flip =
  (key: string) =>
  (s: Record<string, unknown>): [Path, unknown][] => [[[key], !s[key]]]

// ───────────────────────── decks ─────────────────────────

/** The host's waveforms, as they arrive (too heavy to go with the state). */
export const waves: Record<DeckName, { peaks: Float32Array | null; cover: string | null; detail: { data: Float32Array; rate: number; top: number } | null }> = {
  A: { peaks: null, cover: null, detail: null },
  B: { peaks: null, cover: null, detail: null },
}

/** The host's playheads, run here between its messages so they move smoothly. */
const heads: Record<DeckName, { pos: number; at: number; speed: number }> = { A: { pos: 0, at: 0, speed: 0 }, B: { pos: 0, at: 0, speed: 0 } }
function headAt(d: DeckName): number {
  const h = heads[d]
  let pos = h.pos + ((performance.now() - h.at) / 1000) * h.speed
  const { loop, duration } = (d === 'A' ? deckA : deckB).get()
  if (loop && h.speed > 0 && h.pos <= loop.out && pos >= loop.out) pos = loop.in + ((pos - loop.in) % (loop.out - loop.in))
  return Math.max(0, duration ? Math.min(pos, duration) : pos)
}
/** Where a deck of the host's is, and how fast it is going. */
export function takeHead(d: DeckName, told: number, speed: number): void {
  const guess = headAt(d)
  // A little off is the network's jitter: eased. More than that is a jump: followed at once.
  const pos = speed && Math.abs(told - guess) < 0.12 ? guess + (told - guess) * 0.2 : told
  heads[d] = { pos, at: performance.now(), speed }
}

const deckRule = (d: DeckName): Rule<Deck> => ({
  deck: d,
  heavy: ['peaks', 'cover'],
  calls: [
    'cue', 'cueAt', 'cueDown', 'cueUp', 'clearHotcue', 'dub', 'dubPress', 'eject', 'hotcue', 'jog', 'jogTouch', 'scratch', 'loopIn', 'loopOff', 'loopOut', 'loopRange', 'loopScale',
    'markBar', 'play', 'pause', 'toggle', 'resetBpm', 'resizeLoop', 'rewind', 'scaleBpm', 'seek', 'setBend', 'setEq', 'setFilter', 'setFx', 'setFxAmount',
    'setGain', 'setGrid', 'setRate', 'setStemVol', 'setStems', 'setTranspose', 'setVolume', 'setVoxShift', 'shiftGrid', 'soloStem', 'splitNow', 'stepRate',
    'sync', 'tap', 'toggleFx', 'toggleKeyLock', 'toggleLoop', 'toggleStem',
  ],
  sum: ['jog', 'scratch'],
  // The player and the notices belong to this window.
  local: ['attachHost', 'magnet'],
  reads: {
    atCue: [[]], isHeld: [[]], playQueued: [[]], previewing: [[]], canPitch: [[]], canKeyLock: [[]], canFx: [[]], canStems: [[]],
    keyShift: [[]], shifting: [[]], heardKey: [[]], matchDb: [[]], nextBeat: [[]], nextBar: [[]],
    stemLevel: STEMS.map((s) => [s]),
  },
  nodes: (t) => ({ meterTap: t.meterTap }),
  gives: { clipSource: null },
  as: {
    getPosition: () => headAt(d),
    heardPosition: () => headAt(d),
    detail: () => waves[d].detail,
    clipSource: () => null, // the host's audio is not here
  },
  hint: {
    setVolume: to('volume'),
    setGain: to('gain'),
    setFilter: to('filter'),
    setFxAmount: to('fxAmount'),
    setRate: to('rate'),
    setTranspose: to('transpose'),
    setVoxShift: to('voxShift'),
    setEq: (_, band, v) => [[[band], v]],
    setStemVol: (_, stem, v) => [[['stemVol', stem], v]],
    toggleStem: (s, stem) => [[['stems', stem], !s.stems[stem]]],
    toggleFx: flip('fxOn'),
    toggleKeyLock: flip('keyLock'),
    toggle: (s) => (s.kind === 'none' ? [] : [[['playing'], !s.playing]]),
  },
})
export const deckA = face<Deck>('deckA', deckE.deckA, deckRule('A'))
export const deckB = face<Deck>('deckB', deckE.deckB, deckRule('B'))
export const decks = [deckA, deckB] as const

// ───────────────────────── mixer ─────────────────────────

/** Crossfader and master sound are the set's. Devices, headphones, the level here and recording are each app's own. */
export const mixer = face('mixer', mixerE.mixer, {
  keys: ['crossfader', 'xfCurve', 'dynamics', 'fading', 'loudMatch'],
  calls: ['autoFade', 'setCrossfader', 'setCrossfaderCurve', 'setDynamics', 'setLoudMatch'],
  pure: ['sideGain'],
  local: true,
  as: {
    get masterOut() {
      return guest.master ?? level('mixer.masterOut')
    },
    dynamics: {
      get autoMakeup() {
        return Number(reading('mixer.autoMakeup()') ?? 0)
      },
      get compReduction() {
        return Number(reading('mixer.compReduction()') ?? 0)
      },
      get limReduction() {
        return Number(reading('mixer.limReduction()') ?? 0)
      },
    },
    toggleRecording: () => guest.refused('Recording stays with the host'),
  },
  hint: { setCrossfader: to('crossfader'), setCrossfaderCurve: to('xfCurve'), setLoudMatch: to('loudMatch'), setDynamics: fields('dynamics') },
} satisfies Rule)

// ───────────────────────── pads and sounds ─────────────────────────

/**
 * The host's sounds are not here, only what they look like: a very low rate copy, asked for when a screen
 * first draws one, so its waveform, length and cut are the real ones.
 */
const shapes = new Map<string, AudioBuffer | null>()
function shape(store: string, key: string, version = ''): AudioBuffer | null {
  const id = [store, key, version].join('|')
  const have = shapes.get(id)
  if (have === undefined) {
    shapes.set(id, null)
    guest.send({ t: 'shape', s: store, k: key, id })
  }
  return have ?? null
}
export function takeShape(id: string, rate: number, bytes: Int8Array): void {
  if (!bytes.length) return void shapes.delete(id) // not loaded there yet: asked again with the next look
  const buffer = new AudioBuffer({ length: bytes.length, sampleRate: rate })
  buffer.copyToChannel(Float32Array.from(bytes, (v) => v / 127), 0)
  shapes.set(id, buffer)
  const [store, key] = id.split('|')
  // The pad's editor looks again.
  if (store === 'sampler') takePatches([['sampler', Number(key) === samplerE.DROP_PAD ? ['drop'] : ['pads', Number(key)], { ...(Number(key) === samplerE.DROP_PAD ? sampler.get().drop : sampler.get().pads[Number(key)]) }]])
}
export const forgetShapes = () => shapes.clear()

const PADS = Array.from({ length: samplerE.PADS }, (_, i) => i)
export const sampler = face('sampler', samplerE.sampler, {
  own: ['cue', 'cueMode'],
  calls: ['clear', 'press', 'release', 'setColor', 'setGain', 'setMode', 'setName', 'setNormalize', 'setTrim', 'setVolume', 'stopAll', 'toggle'],
  later: ['assign', 'load'],
  // Browsing sounds is heard in this app's own headphones.
  local: ['mayBrowse', 'preview', 'previewBuffer', 'setCueMode', 'stopPreview', 'toggleCue', 'onStopAll', 'onSound'],
  reads: { position: [...PADS, samplerE.DROP_PAD].map((i) => [i]) },
  run: ['position'],
  nodes: (t) => ({ output: t.output }),
  as: {
    buffer: (i: number) => {
      const p = i === samplerE.DROP_PAD ? sampler.get().drop : sampler.get().pads[i]
      return p?.name ? shape('sampler', String(i), p.name + p.duration) : null
    },
    render: () => null,
  },
  hint: { setVolume: to('volume'), setMode: to('mode'), setGain: (_, i, v) => [[i === samplerE.DROP_PAD ? ['drop', 'gain'] : ['pads', i, 'gain'], v]] },
})

export const dubBox = face('dubBox', dubE.dubBox, {
  own: ['pfl', 'cueMode'],
  calls: [
    'assignSlot', 'assignSlotPreset', 'clearSlot', 'deletePreset', 'editFire', 'editNew', 'editPreset', 'fire', 'fireSecond', 'fireSlot', 'playEdit',
    'renamePreset', 'resetDropFx', 'resetEdit', 'resetToPreset', 'saveEdit', 'saveEditCopy', 'sendToFire', 'sendToPad', 'setDecay', 'setFilter', 'setFollowKey',
    'setLevel', 'setMode', 'setPadMode', 'setSampler', 'stepPreset', 'surprise', 'throw', 'updateDropFx', 'updateEdit', 'updatePatch', 'usePreset', 'useSurprise',
    'trigger', 'release',
  ],
  later: ['loadEditFile', 'loadSampleFile', 'setSlotFile', 'setSlotPad', 'setSlotSfx', 'useEditSfx', 'useSfx'],
  reads: { editName: [[]] },
  nodes: (t) => ({ meterTap: t.meterTap }),
  as: {
    sampleAudio: (key: string | null) => (key ? shape('dubBox', key) : null),
    togglePfl: () => guest.refused('Headphones only hear your own app') },
  gives: { saveEditCopy: '' },
  hint: {
    setLevel: to('level'),
    setFilter: to('filter'),
    setMode: to('mode'),
    setPadMode: to('padMode'),
    updatePatch: fields('patch'),
    updateDropFx: fields('dropFx'),
    updateEdit: fields('edit', 'patch'),
  },
})

export const dropKey = face('dropKey', dropE.dropKey, {
  calls: ['cancel', 'press', 'reset', 'setBassCut', 'setOnBar'],
  as: {
    // The bank is this app's own: the drop itself goes over.
    load: (drop: SavedDrop) => void sendDrop(drop),
    step: (dir: 1 | -1) => {
      const { list } = myDrops.get()
      const at = list.findIndex((d) => dropE.holds(sampler.get().drop, d))
      if (list.length) void sendDrop(list[at < 0 ? (dir > 0 ? 0 : list.length - 1) : (at + dir + list.length) % list.length])
    },
    random: () => {
      const others = myDrops.get().list.filter((d) => !dropE.holds(sampler.get().drop, d))
      if (others.length) void sendDrop(others[Math.floor(Math.random() * others.length)])
    },
  },
})
async function sendDrop(drop: SavedDrop): Promise<void> {
  const wav = await myDrops.wav(drop.id)
  if (wav) await sampler.load(samplerE.DROP_PAD, new File([wav.slice()], drop.name + '.wav', { type: 'audio/wav' }), false)
}

// ───────────────────────── effects ─────────────────────────

export const outboard = face('outboard', outE.outboard, {
  calls: ['crash', 'damp', 'drop', 'setManualTime', 'setSend', 'setThrowMode', 'syncTime', 'tap', 'throw', 'throwPress', 'update'],
  reads: { echoTime: [[]] },
  nodes: (t) => ({ meterNode: t.meterNode }),
  hint: { update: fields(), setSend: (_, d, v) => [[['send', d], v]] },
})
export const isolator = face('isolator', isoE.isolator, { calls: ['kill', 'update'], pure: ['active'], hint: { update: fields() } })
export const plugin = face('plugin', plugE.plugin, {
  calls: ['applyScene', 'clearSends', 'setFader', 'setSend', 'toggleLink', 'updateAux'],
  reads: { sendNow: [0, 1, 2, 3].flatMap((i) => (['A', 'B'] as const).flatMap((d) => STEMS.map((s) => [i, d, s]))) },
  hint: { updateAux: (_, i, change) => fields('aux', i)(_, change), setSend: (_, i, d, stem, v) => [[['send', i, d, stem], v]] },
})
export const dubAi = face('dubAi', aiE.dubAi, { calls: ['toggle'] })
export const aiFire = face('aiFire', fireE.aiFire, { calls: ['toggle'] })
export const autoDub = face('autoDub', autoE.autoDub, { calls: ['setLevel', 'toggle'] })
export const moves = face('moves', movesE.moves, { calls: ['run', 'cancel', 'settings'], hint: { settings: fields() } })
export const dubSettings = face('dubSettings', dubSetE.dubSettings, { calls: ['update'], hint: { update: fields() } })
export const rewindSettings = face('rewindSettings', rewE.rewindSettings, { calls: ['update'], hint: { update: fields() } })

/** The deck heard the most now (outboard.ts liveDeck, over the faces). */
export function liveDeck(): Deck | null {
  const heard = decks.map((d, i) => ({ d, level: d.get().playing ? d.get().volume * mixer.sideGain(i as 0 | 1) : 0 })).sort((a, b) => b.level - a.level)
  return heard[0].level > 0 ? heard[0].d : null
}
/** The way a transition would go now (moves.ts route, over the faces). */
export function route(direction: movesE.Direction): { from: Deck; to: Deck } | null {
  if (direction === 'AB') return { from: deckA, to: deckB }
  if (direction === 'BA') return { from: deckB, to: deckA }
  const from = liveDeck()
  return from && { from, to: from === deckA ? deckB : deckA }
}

// ───────────────────────── library ─────────────────────────

export interface HostLibrary {
  entries: Entry[]
  lists: string[]
  onDeck: Record<string, string>
  played: string[]
  playedAt: Record<string, number>
}
const NOTHING: HostLibrary = { entries: [], lists: [], onDeck: {}, played: [], playedAt: {} }

/** As a guest: whose music the library shows, and the host's. Set by live.ts. */
class Shelf extends Store<{ on: boolean; whose: 'host' | 'mine'; host: HostLibrary }> {
  ids = new Set<string>()
  sendTrack: (entry: Entry, deck: DeckName, sure?: LoadAnswer) => void = () => undefined
  loadHost: (entry: Entry, deck: DeckName, sure?: LoadAnswer) => void = () => undefined
  constructor() {
    super({ on: false, whose: 'host', host: NOTHING })
  }
  open(on: boolean): void {
    this.ids.clear()
    this.set({ on, whose: 'host', host: NOTHING })
  }
  show(whose: 'host' | 'mine'): void {
    this.set({ whose })
  }
  take(change: Partial<HostLibrary>): void {
    const host = { ...this.state.host, ...change }
    if (change.entries) this.ids = new Set(host.entries.map((e) => e.id))
    this.set({ host })
  }
}
export const shelf = new Shelf()

type LibState = ReturnType<typeof ownLibrary.get>
let shown: { own: LibState; shelf: ReturnType<typeof shelf.get>; as: LibState } | null = null
function libraryState(): LibState {
  const own = ownLibrary.get()
  const s = shelf.get()
  if (!s.on) return own
  if (shown?.own === own && shown.shelf === s) return shown.as
  const as: LibState =
    s.whose === 'host'
      ? {
          ...own, ...s.host, error: null, checking: false, analyzing: null, riddims: [], riddimView: null, separating: null,
          progress: {}, voxProgress: {}, stemsWaiting: [], stemsUpgrade: [], voxWaiting: [], missing: [],
        }
      : { ...own, onDeck: {} }
  shown = { own, shelf: s, as }
  return as
}

/** Onto a deck of the host's. Over what the crowd hears, it asks first, here. */
function loadThere(entry: Entry, to: Deck, sure?: LoadAnswer): void {
  const deck = unwrap(to) === deckE.deckA ? deckA : deckB
  const d = deck.name as DeckName
  if (!mine(d)) return guest.refused('The host is on deck ' + d)
  const other = d === 'A' ? deckB : deckA
  const s = deck.get()
  const o = other.get()
  const follower = o.playing && o.syncOn ? { deck: other, now: (o.bpm ?? 0) * o.rate, next: null } : null
  if (!sure && (s.playing || follower)) return loadGuard.ask({ entry, deck, over: s.playing ? s.title : null, follower }, (yes) => loadThere(entry, deck, yes))
  if (shelf.ids.has(entry.id)) shelf.loadHost(entry, d, sure)
  else shelf.sendTrack(entry, d, sure)
}

/** What is asked about a row of the host's: it is there and it plays; the rest is this computer's business. */
const HOST_ROW: Record<string, unknown> = { playable: true, reachable: true, remote: false, isMissing: false, unreadable: false, waitingAnalysis: false, waitingStems: false }
const libHere = new Map<PropertyKey, unknown>()
const libSubscribe = (fn: () => void) => {
  const off = [ownLibrary.subscribe(fn), shelf.subscribe(fn)]
  return () => off.forEach((f) => f())
}
/**
 * The library stays this app's own, with everything it does. As a guest it can also show the host's, and
 * either way LOAD puts the track on the host's deck.
 */
export const library = new Proxy(ownLibrary, {
  get(t, k) {
    if (k === 'get') return libraryState
    if (k === 'subscribe') return libSubscribe
    const v = Reflect.get(t, k, t)
    if (typeof v !== 'function') return v
    let fn = libHere.get(k)
    if (!fn) {
      fn = (...args: unknown[]) => {
        if (shelf.get().on) {
          const [a, b, c] = args as any[]
          if (k === 'load') return loadThere(a, b, c)
          if (k === 'loadFree') {
            const free = [b, c].find((d: Deck) => mine(d.name as DeckName) && !d.get().playing)
            return free ? loadThere(a, free) : guest.refused('Both decks are playing')
          }
          if (k === 'byId' && shelf.get().whose === 'host' && shelf.ids.has(a)) return shelf.get().host.entries.find((e) => e.id === a)
          if (shelf.ids.has(typeof a === 'string' ? a : a?.id)) {
            if (k in HOST_ROW) return HOST_ROW[k as string]
            if (k === 'localFor' || k === 'riddimOf') return undefined
            return guest.refused("The host's library is changed on the host's app")
          }
        }
        return (v as (...a: unknown[]) => unknown).apply(t, args.map(unwrap))
      }
      libHere.set(k, fn)
    }
    return fn
  },
  set: (t, k, v) => Reflect.set(t, k, v, t),
})
