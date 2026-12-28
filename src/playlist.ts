import { Store } from './store'
import { library, type Entry } from './library'
import { downloads } from './downloads'
import { decks, type Deck } from './engine/deck'
import { mixer } from './engine/mixer'
import { guest } from './face'
import { toast } from './toasts'

/**
 * Playlist: plays a list by itself, one track after the other. The two decks take turns: while one plays,
 * the next track waits ready on the other, and the crossfader goes over when the first one ends.
 * The DJ can step in at any moment: a track loaded by hand on either deck ends it, and the music goes on.
 */

export interface Item {
  id: number
  entry: string // library entry
  title: string // as it was when added, for when it is no longer in the library
  artist: string
}
export interface Playlist {
  id: string
  name: string
  items: Item[]
}
/** Seconds the two tracks overlap; 0 = one starts when the other ends. */
export type Fade = 0 | 4 | 8 | 12
export const FADES: Fade[] = [0, 4, 8, 12]

interface Saved {
  lists: Playlist[]
  open: string // the one on the page
  shuffle: boolean
  repeat: boolean
  fade: Fade
}
interface PlaylistState extends Saved {
  on: boolean // it has the decks
  paused: boolean
  playing: string | null // id of the list being played
  now: number | null // item heard
  next: number | null // item coming
  deck: 'A' | 'B' | null // where the one heard is
  waiting: boolean // asked for the next one, still loading
  bad: Record<number, string> // items that could not be played this time
}

const LS = 'vx_playlists'
const TICK_MS = 100
/** A skip does not wait for the whole crossfade. */
const SKIP_FADE = 2
/** Quieter than this, of the loudest moment, is the silence around a track. */
const SILENCE = 0.02
/** A track that has not come up by then is passed over (one coming from the server gets longer). */
const LATE_MS = 60_000
const LATE_SERVER_MS = 300_000

function saved(): Saved {
  const none: Saved = { lists: [], open: '', shuffle: false, repeat: false, fade: 4 }
  try {
    const s = JSON.parse(localStorage.getItem(LS) ?? '') as Partial<Saved>
    if (!Array.isArray(s.lists)) return none
    return { lists: s.lists, open: s.open ?? '', shuffle: !!s.shuffle, repeat: !!s.repeat, fade: FADES.includes(s.fade!) ? s.fade! : 4 }
  } catch {
    return none
  }
}

const side = (d: Deck): 0 | 1 => (d === decks[0] ? 0 : 1)
const other = (d: Deck): Deck => decks[1 - side(d)]
const OFF = { on: false, paused: false, playing: null, now: null, next: null, deck: null, waiting: false }

/** Where the music of the track on a deck begins and ends, without the silence around it. */
function edges(d: Deck): [number, number] {
  const { peaks, duration, kind } = d.get()
  if (kind !== 'local' || !peaks?.length) return [0, duration]
  const first = peaks.findIndex((p) => p > SILENCE)
  let last = peaks.length - 1
  while (last > first && peaks[last] <= SILENCE) last--
  if (first < 0) return [0, duration]
  const step = duration / peaks.length
  return [first > 1 ? (first - 1) * step : 0, Math.min(duration, (last + 2) * step)]
}
/** Seconds of music left, as heard. */
const left = (d: Deck): number => (edges(d)[1] - d.getPosition()) / (d.get().rate || 1)

/** A track of the list on its deck. `item` null: what was already playing when the list began. */
interface Slot {
  deck: Deck
  item: number | null
  entry: string
  at: number
  before?: string // what the deck had when this one was asked for
}

class PlaylistPlayer extends Store<PlaylistState> {
  private timer = 0
  private cur: Slot | null = null
  private up: Slot | null = null
  private want: number | null = null // asked for by hand
  private go = false // over to the next one as soon as it is ready
  private goingBack = false
  private fading: { start: number; sec: number; from: number; last: number; hand: boolean } | null = null
  private near = Infinity // seconds that were left on the last look
  private index = 0 // place of the current one, for when it is taken off the list
  private past: number[] = []
  private heard = new Set<number>() // shuffle: not again until all have played
  private settle = 0 // a deck just stopped may take a moment to say so

  constructor() {
    super({ ...saved(), ...OFF, bad: {} })
  }

  // ───────────────────────── the lists ─────────────────────────

  private keep(patch: Partial<Saved>): void {
    this.set(patch)
    const { lists, open, shuffle, repeat, fade } = this.state
    try {
      localStorage.setItem(LS, JSON.stringify({ lists, open, shuffle, repeat, fade } satisfies Saved))
    } catch {
      toast.warn('Playlist not saved', 'There is no room left to keep it for the next time.', { key: 'playlist-full' })
    }
  }

  /** The list on the page. */
  get shown(): Playlist | null {
    return this.state.lists.find((l) => l.id === this.state.open) ?? this.state.lists[0] ?? null
  }
  private list(id: string | null): Playlist | undefined {
    return this.state.lists.find((l) => l.id === id)
  }

  create(name = ''): Playlist {
    const names = new Set(this.state.lists.map((l) => l.name))
    let n = 1
    while (names.has('Playlist ' + n)) n++
    const made: Playlist = { id: crypto.randomUUID(), name: name.trim() || 'Playlist ' + n, items: [] }
    this.keep({ lists: [...this.state.lists, made], open: made.id })
    return made
  }
  show(id: string): void {
    this.keep({ open: id })
  }
  rename(id: string, name: string): void {
    if (name.trim()) this.keep({ lists: this.state.lists.map((l) => (l.id === id ? { ...l, name: name.trim() } : l)) })
  }
  delete(id: string): void {
    if (this.state.playing === id) this.stop()
    const lists = this.state.lists.filter((l) => l.id !== id)
    this.keep({ lists, open: lists[0]?.id ?? '' })
  }

  private edit(id: string, change: (items: Item[]) => Item[]): void {
    this.keep({ lists: this.state.lists.map((l) => (l.id === id ? { ...l, items: change(l.items) } : l)) })
  }
  /** Adds tracks to the list on the page (a first one is made if there is none), at the end or before `at`. */
  add(entries: Entry[], at?: number): void {
    if (!entries.length) return
    const { id } = this.shown ?? this.create()
    let next = Math.max(0, ...this.state.lists.flatMap((l) => l.items.map((i) => i.id)))
    const made = entries.map((e) => ({ id: ++next, entry: e.id, title: e.title, artist: e.artist }))
    this.edit(id, (items) => [...items.slice(0, at ?? items.length), ...made, ...items.slice(at ?? items.length)])
  }
  remove(id: string, item: number): void {
    this.edit(id, (items) => items.filter((i) => i.id !== item))
  }
  /** Moves an item before the one now at `to`. */
  move(id: string, item: number, to: number): void {
    this.edit(id, (items) => {
      const from = items.findIndex((i) => i.id === item)
      if (from < 0) return items
      const rest = items.filter((i) => i.id !== item)
      rest.splice(to > from ? to - 1 : to, 0, items[from])
      return rest
    })
  }
  update(change: Partial<Pick<Saved, 'shuffle' | 'repeat' | 'fade'>>): void {
    if (change.shuffle) this.heard = new Set(this.cur?.item != null ? [this.cur.item] : [])
    // The one waiting was chosen the other way.
    if (change.shuffle !== undefined && !this.go && !this.fading) this.want = null
    this.keep(change)
  }

  // ───────────────────────── the player ─────────────────────────

  /** Plays a list, from its top (any track, with SHUFFLE) or from one item. */
  start(id: string, item?: number): void {
    if (guest.on) return void guest.refused('The playlist plays on your own decks: leave the set first')
    const list = this.list(id)
    if (!list?.items.length) return
    if (this.state.on && this.state.playing === id) {
      if (item !== undefined) this.jump(item)
      else this.resume()
      return
    }
    if (this.state.on) this.stop()
    const busy = decks.filter((d) => d.get().playing)
    if (busy.length === 2) {
      return void toast.warn('Both decks are playing', 'The playlist needs one of them free to come in. Stop one, then PLAY.', { key: 'playlist' })
    }
    // What is on air goes out into the first track.
    this.cur = busy[0] ? { deck: busy[0], item: null, entry: library.get().onDeck[busy[0].name], at: Date.now() } : null
    this.up = null
    this.fading = null
    this.past = []
    this.heard.clear()
    this.index = -1
    this.near = Infinity
    this.want = item ?? null
    this.go = true
    this.set({ ...OFF, on: true, playing: id, waiting: true, bad: {} })
    mixer.resume()
    window.clearInterval(this.timer)
    this.timer = window.setInterval(() => this.tick(), TICK_MS)
    this.tick()
  }

  /** Lets go of the decks. What is playing plays on. */
  stop(why?: string): void {
    if (!this.state.on) return
    this.land()
    window.clearInterval(this.timer)
    this.cur = this.up = this.fading = this.want = null
    this.go = false
    this.set(OFF)
    if (why) toast.info('Playlist stopped', why, { key: 'playlist' })
  }

  /** Stops the sound; the list keeps its place. */
  pause(): void {
    this.land()
    this.cur?.deck.pause()
  }
  resume(): void {
    if (this.cur && !this.cur.deck.get().playing) this.cur.deck.play()
  }
  toggle(): void {
    if (this.state.paused) this.resume()
    else this.pause()
  }

  next(): void {
    if (!this.state.on) return
    this.land()
    this.go = true
    this.tick()
  }
  /** Back to the top of this track; pressed near its top, to the one before. */
  prev(): void {
    if (!this.state.on) return
    this.land()
    const list = this.list(this.state.playing)
    if (!this.cur || !list) return
    const [top] = edges(this.cur.deck)
    const last = this.past.pop() ?? list.items[list.items.findIndex((i) => i.id === this.cur!.item) - 1]?.id
    if (last === undefined || this.cur.deck.getPosition() > top + 5) {
      if (last !== undefined) this.past.push(last)
      return this.cur.deck.seek(top)
    }
    this.goingBack = true
    this.jump(last)
  }
  jump(item: number): void {
    this.land()
    if (this.cur?.item === item) {
      this.cur.deck.seek(edges(this.cur.deck)[0])
      return this.resume()
    }
    const { [item]: _again, ...bad } = this.state.bad
    this.set({ bad })
    this.want = item
    this.go = true
    this.tick()
  }

  private tick(): void {
    const list = this.list(this.state.playing)
    if (!list || guest.on) return this.stop()
    if (this.fading) return this.fadeStep()
    const { cur } = this
    if (cur && !this.holds(cur)) return this.stop('Deck ' + cur.deck.name + ' has another track now. The decks are yours.')
    const playing = !!cur?.deck.get().playing
    const over = !!cur && !playing && this.near < 1
    if (playing) this.near = left(cur.deck)

    this.plan(list, over)
    if (!this.state.on) return
    const { up } = this
    if (!up) {
      if (!cur || over) this.stop(this.state.now === null ? 'None of its tracks could be played.' : 'It came to its end.')
      else {
        this.go = false
        this.tell()
      }
      return
    }
    if (this.ready(up)) {
      if (up.deck.get().playing) {
        // The DJ brought it in by hand (PLAY, or a transition key): it is the one heard once the other stops.
        if (!playing) this.arrive()
      } else if (this.go || !cur || over) this.handOver(playing ? Math.min(this.state.fade, SKIP_FADE) : 0)
      else if (playing && !cur.deck.get().loop && this.near <= Math.max(this.state.fade, TICK_MS / 1000)) this.handOver(this.state.fade)
    } else {
      const why = this.failure(up)
      if (why) {
        this.set({ bad: { ...this.state.bad, [up.item!]: why } })
        if (this.want === up.item) this.want = null
        this.up = null
      }
    }
    this.tell()
  }

  private tell(): void {
    const { cur, up } = this
    const now = {
      paused: !!cur && !cur.deck.get().playing && !this.go && this.near >= 1 && this.near < Infinity, // (Infinity: about to begin)
      now: cur?.item ?? null,
      next: up?.item ?? null,
      deck: cur ? (cur.deck.name as 'A' | 'B') : null,
      waiting: !!up && !this.fading && !this.ready(up) && (this.go || !cur || this.near < 1),
    }
    if (Object.entries(now).some(([k, v]) => this.state[k as keyof typeof now] !== v)) this.set(now)
  }

  // ───────────────────────── what comes next ─────────────────────────

  private entryOf(item: Item): Entry | undefined {
    const e = library.byId(item.entry)
    return e && (library.localFor(e) ?? e)
  }
  /** Why an item cannot be played, as far as the library knows. */
  trouble(item: Item): string {
    const e = this.entryOf(item)
    if (!e) return 'No longer in the library'
    if (library.unreadable(e)) return 'The file cannot be read'
    if (!library.reachable(e)) return e.srv ? 'Your server does not answer' : 'The file is not where it was'
    return this.state.bad[item.id] ?? ''
  }

  private pick(list: Playlist): Item | null {
    const good = (i: Item) => !this.trouble(i)
    const { items } = list
    if (this.want !== null) {
      const asked = items.find((i) => i.id === this.want)
      if (asked && good(asked)) return asked
      this.want = null
    }
    const here = this.cur?.item ?? null
    if (this.state.shuffle) {
      // The one already waiting stays.
      const waiting = this.up && items.find((i) => i.id === this.up!.item)
      if (waiting && good(waiting) && waiting.id !== here) return waiting
      let from = items.filter((i) => good(i) && i.id !== here && !this.heard.has(i.id))
      if (!from.length && this.state.repeat) {
        this.heard.clear()
        from = items.filter((i) => good(i) && i.id !== here)
        if (!from.length) from = items.filter(good)
      }
      return from[Math.floor(Math.random() * from.length)] ?? null
    }
    const at = items.findIndex((i) => i.id === here)
    // Taken off the list while it plays: the one that took its place is next.
    if (at >= 0) this.index = at
    const after = at >= 0 || this.index < 0 ? this.index + 1 : this.index
    return [...items.slice(after), ...(this.state.repeat ? items.slice(0, after) : [])].find(good) ?? null
  }

  /** The next track waits on the free deck, and follows every change made to the list. */
  private plan(list: Playlist, over: boolean): void {
    const { cur, up } = this
    const item = this.pick(list)
    if (up && up.item === item?.id) {
      // Someone put another track there after ours, or while ours was on its way.
      const on = library.get().onDeck[up.deck.name]
      if (on !== up.entry && on !== up.before) this.stop('Deck ' + up.deck.name + ' has another track now. The decks are yours.')
      return
    }
    // On its way in by hand: too late to change it.
    if (up && up.deck.get().playing && this.ready(up)) return
    if (!item) {
      this.up = null
      return
    }
    const deck = cur ? other(cur.deck) : (up?.deck ?? decks[0])
    if (deck.get().playing) {
      if (Date.now() > this.settle && !over) this.stop('Deck ' + deck.name + ' is in use. The decks are yours.')
      return
    }
    const e = this.entryOf(item)!
    this.up = { deck, item: item.id, entry: e.id, at: Date.now(), before: library.get().onDeck[deck.name] }
    library.load(e, deck, { follow: false })
  }

  private holds(s: Slot): boolean {
    return library.get().onDeck[s.deck.name] === s.entry && s.deck.get().kind !== 'none'
  }
  private ready(s: Slot): boolean {
    const d = s.deck.get()
    return this.holds(s) && !d.loading && d.duration > 0
  }
  private failure(s: Slot): string {
    const e = library.byId(s.entry)
    const d = s.deck.get()
    if (!e) return 'No longer in the library'
    if (library.isMissing(e)) return 'The file is not where it was'
    if (library.get().onDeck[s.deck.name] === s.entry && !d.loading && d.error) return d.error
    const lost = e.srv && downloads.get().list.find((x) => x.at >= s.at && x.url.endsWith('/' + e.srv) && x.status !== 'downloading')
    if (lost && lost.status !== 'done') return 'It did not come from your server'
    return Date.now() - s.at > (e.srv ? LATE_SERVER_MS : LATE_MS) ? 'It took too long to load' : ''
  }

  // ───────────────────────── from one deck to the other ─────────────────────────

  private handOver(sec: number): void {
    const { cur, up } = this
    if (!up) return
    const to = up.deck
    if (mixer.get().xfCurve === 'thru') mixer.setCrossfaderCurve('smooth')
    if (to.get().volume < 0.05) to.setVolume(0.8)
    const [top] = edges(to)
    if (to.getPosition() < top) to.seek(top)
    to.play()
    this.go = false
    const start = mixer.get().crossfader
    this.fading = { start: performance.now(), sec: cur?.deck.get().playing ? Math.max(0, Math.min(sec, this.near, cur.deck.get().duration / 3)) : 0, from: start, last: start, hand: false }
    this.fadeStep()
  }

  /** Timed, not drawn: it goes on with the window hidden. */
  private fadeStep(): void {
    const f = this.fading
    const { up } = this
    if (!f || !up) return
    window.clearTimeout(this.stepTimer)
    const t = f.sec ? Math.min(1, (performance.now() - f.start) / (f.sec * 1000)) : 1
    // The DJ took the crossfader: it is theirs from here.
    if (Math.abs(mixer.get().crossfader - f.last) > 0.02) f.hand = true
    if (!f.hand) {
      mixer.setCrossfader(f.from + (side(up.deck) - f.from) * t)
      f.last = mixer.get().crossfader
    }
    if (t >= 1) return this.arrive()
    this.stepTimer = window.setTimeout(() => this.fadeStep(), 25)
    this.tell()
  }
  private stepTimer = 0

  /** A crossfade under way ends now. */
  private land(): void {
    if (!this.fading) return
    this.fading.sec = 0
    this.fadeStep()
  }

  /** The next one is the one heard now; the deck it leaves is free for the one after. */
  private arrive(): void {
    const { cur, up } = this
    if (!up) return
    if (cur?.deck.get().playing) cur.deck.pause()
    // Mixed by hand and the crossfader left on the other side: it would play unheard.
    if (mixer.sideGain(side(up.deck)) < 0.5) mixer.setCrossfader(side(up.deck))
    if (cur?.item != null && !this.goingBack) this.past.push(cur.item)
    if (up.item !== null) this.heard.add(up.item)
    this.goingBack = false
    this.want = null
    this.go = false
    this.fading = null
    this.near = Infinity
    this.settle = Date.now() + 3000
    this.cur = up
    this.up = null
    this.tell()
  }
}

export const playlist = new PlaylistPlayer()
