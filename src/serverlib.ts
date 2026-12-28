import { Store } from './store'
import { library, type Entry } from './library'
import { downloads } from './downloads'
import { desktop, type ServerJob, type ServerTrack } from './engine/ytremote'
import type { Deck } from './engine/deck'
import { toast } from './toasts'
import type { LoadAnswer } from './loadguard'

/**
 * The DJ's own server. Its music is in the library with the rest (library.mergeServer); this keeps the two
 * in step, brings a track to this computer when it is played, and says how the server is doing.
 */

/** Shorter than this is a sample or an effect, not a track. */
const SAMPLE_SEC = 40
/** The same, when the server could not read a length (bytes). */
const SAMPLE_BYTES = 1_500_000
/** Tracks brought over at the same time. */
const AT_ONCE = 3
/** How often the server is looked at: always, and while a playlist is arriving there. */
const LOOK_MS = 3 * 60_000
const LOOK_BUSY_MS = 10_000

interface ServerState {
  status: 'idle' | 'loading' | 'ready' | 'old' | 'away'
  tracks: number
  samples: number // short sounds there, left out of the library
  ready: number // tracks with their stems made
  prepares: boolean // the server makes stems by itself
  jobs: ServerJob[]
  waiting: string[] // server ids asked for, not started yet
}
const NONE: ServerState = { status: 'idle', tracks: 0, samples: 0, ready: 0, prepares: false, jobs: [], waiting: [] }

class ServerLib extends Store<ServerState> {
  readonly available = !!desktop?.dlLibrary
  private timer = 0
  private looked = 0
  private byId = new Map<string, ServerTrack>()
  private lists: { name: string; ids: string[] }[] = []
  /** The deck a track asked for goes on when it arrives. */
  private wanted = new Map<string, { deck: Deck; before?: string; playing: boolean; answer?: LoadAnswer }>()
  private address: string | null = null // null: not known yet

  constructor() {
    super(NONE)
    if (!this.available) return
    library.fetchTo = (entry, deck, answer) => this.load(entry, deck, answer)
    downloads.subscribe(() => {
      const { sunnify, serversKnown } = downloads.get()
      if (serversKnown && sunnify !== this.address) {
        const other = this.address !== null
        this.address = sunnify
        this.byId.clear()
        this.set(NONE)
        library.setServerOn(false)
        if (other || !sunnify) library.dropServer()
        if (sunnify) void this.refresh()
      }
      this.arrivals()
    })
    window.addEventListener('focus', () => Date.now() - this.looked > 30_000 && void this.refresh())
  }

  async refresh(): Promise<void> {
    window.clearTimeout(this.timer)
    const from = this.address
    if (!from || !desktop?.dlLibrary) return
    this.looked = Date.now()
    if (this.state.status === 'idle') this.set({ status: 'loading' })
    const r = await desktop.dlLibrary().catch(() => null)
    if (from !== this.address) return
    window.clearTimeout(this.timer)
    const busy = r?.data?.jobs?.some((j) => j.state === 'running')
    this.timer = window.setTimeout(() => void this.refresh(), busy ? LOOK_BUSY_MS : LOOK_MS)
    if (!r?.data) {
      library.setServerOn(false)
      this.set({ status: r?.error === 'old' ? 'old' : 'away' })
      return
    }
    const { tracks, lists, jobs, prepares } = r.data
    const music = tracks.filter((t) => (t.dur > 0 ? t.dur >= SAMPLE_SEC : t.size >= SAMPLE_BYTES))
    this.byId = new Map(music.map((t) => [t.id, t]))
    this.lists = lists
    library.setServerOn(true)
    library.mergeServer(music, lists)
    this.set({
      status: 'ready',
      tracks: music.length,
      samples: tracks.length - music.length,
      ready: music.filter((t) => t.ready).length,
      prepares: !!prepares,
      jobs: jobs ?? [],
    })
  }

  /** The server's tracks with these file names, by name; and the list most of them are in. */
  find(names: string[]): { ids: Map<string, string>; list: string | null } {
    const want = new Set(names)
    const ids = new Map<string, string>()
    for (const t of this.byId.values()) if (want.has(t.name)) ids.set(t.name, t.id)
    const mine = new Set(ids.values())
    let list: string | null = null
    let most = 0
    for (const l of this.lists) {
      const n = l.ids.reduce((s, id) => s + (mine.has(id) ? 1 : 0), 0)
      if (n > most) [list, most] = [l.name, n]
    }
    return { ids, list }
  }

  private url(id: string): string {
    return this.address + 'api/riddimx/file/' + id
  }

  /** On a deck as soon as it has come over. The last one asked for a deck is the one that goes on it. */
  private load(entry: Entry, deck: Deck, answer?: LoadAnswer): void {
    const id = entry.srv!
    for (const [k, w] of this.wanted) if (w.deck === deck) this.wanted.delete(k)
    this.wanted.set(id, { deck, before: library.get().onDeck[deck.name], playing: deck.get().playing, answer })
    if (this.progress(id) !== null) return
    this.set({ waiting: [id, ...this.state.waiting.filter((x) => x !== id)] })
    this.pump(true)
  }

  /** Brings tracks to this computer, to play with no server. */
  bring(entries: Entry[]): void {
    const todo = entries.filter((e) => library.remote(e) && !this.state.waiting.includes(e.srv!) && this.progress(e.srv!) === null)
    this.set({ waiting: [...this.state.waiting, ...todo.map((e) => e.srv!)] })
    this.pump()
  }

  sizeOf(entries: Entry[]): number {
    return entries.reduce((s, e) => s + (e.size ?? 0), 0)
  }

  /** Nothing more is asked for; the ones on their way finish. */
  stop(): void {
    this.set({ waiting: [] })
  }

  /** 0..1 of every track on its way here, by its server id. */
  coming(): Map<string, number> {
    const out = new Map<string, number>()
    const at = this.url('')
    for (const d of downloads.get().list) {
      if (d.status === 'downloading' && d.url.startsWith(at)) out.set(d.url.slice(at.length), d.total ? (d.received ?? 0) / d.total : 0)
    }
    return out
  }
  private progress(id: string): number | null {
    return this.coming().get(id) ?? null
  }

  /** Starts the next ones; one for a deck goes first and does not wait for a free place. */
  private pump(now = false): void {
    let busy = this.coming().size
    while (this.state.waiting.length && (now || busy < AT_ONCE)) {
      now = false
      const [id, ...waiting] = this.state.waiting
      this.set({ waiting })
      if (!this.byId.has(id) || this.progress(id) !== null) continue
      busy++
      void downloads.start(this.url(id), { srv: id, title: this.byId.get(id)!.title })
    }
  }

  private seen = new Set<number>()
  private failed = 0 // in a row
  /** Tracks that came over (or failed) since the last look. */
  private arrivals(): void {
    if (!this.address) return
    const at = this.url('')
    let ended = false
    for (const d of downloads.get().list) {
      if (d.status === 'downloading' || this.seen.has(d.id) || !d.url.startsWith(at)) continue
      this.seen.add(d.id)
      ended = true
      if (d.status === 'done') this.failed = 0
      else if (++this.failed >= 3) this.stop() // the server went away: no point in asking for the rest
      const id = d.url.slice(at.length)
      const want = this.wanted.get(id)
      this.wanted.delete(id)
      const entry = d.entryId ? library.byId(d.entryId) : undefined
      if (!entry || !want) continue
      const { deck } = want
      // Not over a track that went on that deck, or began to play, in the meantime.
      if (library.get().onDeck[deck.name] !== want.before || (deck.get().playing && !want.playing)) {
        toast.info('On this computer now', '"' + entry.title + '" arrived; deck ' + deck.name + ' is in use.', { key: 'srv-late' })
      } else library.load(entry, deck, want.answer)
    }
    if (ended) queueMicrotask(() => this.pump())
  }
}

export const serverLib = new ServerLib()
