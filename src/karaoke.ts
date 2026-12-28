import { Store } from './store'
import { parseTitle } from './engine/lookup'
import { lyrics, to16kMono } from './engine/lyrics'
import { desktop } from './engine/ytremote'
import { SURE, type Heard, type Placed } from './engine/lyricfit'
import type { FitJob } from './engine/lyricfit.worker'
import type { Deck, DeckState } from './engine/deck'

/**
 * Lyrics for the Karaoke extension. They come from LRCLIB, a public catalogue (only the song's artist and
 * title are sent), some of them timed word by word; or are transcribed on this Mac by whisper.cpp when its
 * model is installed. What was found, picked and timed is remembered per track.
 */

export interface Line {
  time: number // seconds into the song; NaN while nobody has timed it
  end?: number
  text: string
  words?: { time: number; text: string }[]
}

export type Timing = 'words' | 'lines' | 'text'

/** One version of the lyrics in the catalogue. */
export interface Version {
  id: number
  title: string
  artist: string
  album: string
  duration: number
  timing: Timing
  lines: Line[]
}

export interface Song {
  lines: Line[]
  timing: Timing
  source: 'catalogue' | 'mac'
  /** Which version of the catalogue. */
  version?: number
  /** How much longer (+) or shorter (−) that version is than the track, in seconds. */
  longer?: number
  /** The DJ timed the lines by hand. */
  byHand?: boolean
  /** Seconds the lines are moved by, by hand. */
  offset: number
  /** This version was picked by the DJ: no other takes its place. */
  chosen?: boolean
  /** AI SYNC: how the lines were put on the voice (`by`: typical move, 0 when they were in time already). False: turned off. */
  auto?: { how: Placed['how']; by: number } | false
  /** The lines as they came, while AI SYNC is on. */
  raw?: Line[]
}

/** 'none': looked for and not found. 'offline': the catalogue did not answer. */
export type Found = Song | 'looking' | 'none' | 'offline'

export type Click = 'jump' | 'loop' | 'sync'
export type Size = 's' | 'm' | 'l'

interface KaraokeState {
  open: boolean
  /** The deck shown; 'air' follows the one the crowd hears. */
  deck: 'A' | 'B' | 'air'
  click: Click
  size: Size
  songs: Record<string, Found>
  /** Track being transcribed, and how far (0..1). One at a time. */
  listening: { key: string; part: number } | null
  /** AI SYNC at work: on the voice, or on the words (0..1). One at a time. */
  syncing: { key: string; words: number | null } | null
  /** Tracks the AI could not place for sure. */
  unsure: Record<string, boolean>
  /** Why a transcription gave nothing. */
  problem: Record<string, string>
}

type Track = Pick<DeckState, 'kind' | 'ref' | 'title' | 'artist' | 'duration'>

/** The same file, whichever deck it is on. */
export const trackKey = (s: Track): string => s.ref ?? ['file', s.artist, s.title, Math.round(s.duration)].join('|')

// ───────────── reading the catalogue ─────────────

/** "[01:02.34] text" rows. */
export function readLrc(lrc: string): Line[] {
  const out: Line[] = []
  for (const row of lrc.split('\n')) {
    const m = row.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/)
    if (!m) continue
    const time = Number(m[1]) * 60 + Number(m[2])
    const text = m[3].trim()
    // An empty row says where the line before it ends.
    if (text) out.push({ time, text })
    else if (out.length && out[out.length - 1].end === undefined) out[out.length - 1].end = time
  }
  return out
}

/** A YAML scalar on one row: plain, 'single' or "double" quoted. */
function scalar(raw: string): string {
  const s = raw.trim()
  if (s.startsWith("'")) return s.slice(1, -1).replace(/''/g, "'")
  if (s.startsWith('"')) {
    try {
      return JSON.parse(s)
    } catch {
      return s.slice(1, -1)
    }
  }
  return s
}

/**
 * The catalogue's own format, the one with a time for each word:
 *   lines: / - text: … / start_ms: … / end_ms: … / words: / - text: … / start_ms: …
 * Only those rows are read. Null when it is not what we know (the plain timed rows are used then).
 */
export function readWords(file: string): Line[] | null {
  const rows = file.split('\n')
  const from = rows.indexOf('lines:')
  if (from < 0) return null
  const lines: Line[] = []
  for (const row of rows.slice(from + 1)) {
    if (row && !/^(- | )/.test(row)) break // the next section
    const m = row.match(/^( *)(- )?(text|start_ms|end_ms): ?(.*)$/)
    if (!m) continue
    const inWord = m[1].length + (m[2]?.length ?? 0) >= 4
    const line = lines[lines.length - 1]
    if (m[3] === 'text' && m[2]) {
      if (inWord) (line.words ??= []).push({ time: NaN, text: scalar(m[4]) })
      else lines.push({ time: NaN, text: scalar(m[4]).trim() })
    } else if (line && m[3] !== 'text') {
      const sec = Number(m[4]) / 1000
      if (inWord) {
        if (m[3] === 'start_ms') line.words![line.words!.length - 1].time = sec
      } else if (m[3] === 'start_ms') line.time = sec
      else line.end = sec
    }
  }
  const good = lines.filter((l) => l.text && Number.isFinite(l.time))
  if (!good.some((l) => l.words)) return null
  // Words that do not add up to the line are left out: the line still lights as a whole.
  for (const l of good) if (l.words && (l.words.some((w) => !Number.isFinite(w.time)) || l.words.map((w) => w.text).join('').trim() !== l.text)) delete l.words
  return good.sort((a, b) => a.time - b.time)
}

interface Row {
  id: number
  trackName?: string
  artistName?: string
  albumName?: string
  duration?: number
  plainLyrics?: string | null
  syncedLyrics?: string | null
  hasWordSync?: boolean
  lyricsfile?: string | null
}

function version(r: Row): Version | null {
  const base = { id: r.id, title: r.trackName ?? '', artist: r.artistName ?? '', album: r.albumName ?? '', duration: r.duration ?? 0 }
  const words = r.hasWordSync && r.lyricsfile ? readWords(r.lyricsfile) : null
  if (words?.length) return { ...base, timing: 'words', lines: words }
  const lines = r.syncedLyrics ? readLrc(r.syncedLyrics) : []
  if (lines.length) return { ...base, timing: 'lines', lines }
  const text = (r.plainLyrics ?? '').split('\n').flatMap((t) => (t.trim() ? [{ time: NaN, text: t.trim() }] : []))
  return text.length ? { ...base, timing: 'text', lines: text } : null
}

const API = 'https://lrclib.net/api/search?'

/** Versions of a song, the best for a track of this length first. Throws when the catalogue does not answer. */
export async function search(title: string, artist: string, duration: number): Promise<Version[]> {
  const ask = async (query: Record<string, string>): Promise<Row[]> => {
    const res = await fetch(API + new URLSearchParams(query), { signal: AbortSignal.timeout(12000) })
    if (!res.ok) throw new Error('The catalogue answered ' + res.status)
    return res.json()
  }
  let rows = await ask(artist ? { track_name: title, artist_name: artist } : { track_name: title })
  if (!rows.length && artist) rows = await ask({ q: title + ' ' + artist })
  // A version as long as the track is the same recording, so its times fit; then word by word over line by line.
  const cost = (v: Version) => Math.max(0, Math.abs(v.duration - duration) - 2) + { words: 0, lines: 1, text: 60 }[v.timing]
  return rows.flatMap((r) => version(r) ?? []).sort((a, b) => cost(a) - cost(b))
}

/** Close enough in length to be used without asking. */
const FITS = 20

// ───────────── remembered on this computer (not in localStorage: the library needs that room) ─────────────

const DB = 'vx-karaoke'
let db: Promise<IDBDatabase> | null = null
const open = () =>
  (db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('songs')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
const recall = async (key: string): Promise<Song | undefined> => done((await open()).transaction('songs').objectStore('songs').get(key)).catch(() => undefined)
const remember = async (key: string, song: Song): Promise<unknown> => done((await open()).transaction('songs', 'readwrite').objectStore('songs').put(song, key))

// ───────────── what is on the stage ─────────────

const LS = 'vx_karaoke'
type Kept = Pick<KaraokeState, 'deck' | 'size'>

function kept(): Kept {
  const usual: Kept = { deck: 'air', size: 'm' }
  try {
    const s = JSON.parse(localStorage.getItem(LS) || '{}') as Partial<Kept>
    return { deck: s.deck === 'A' || s.deck === 'B' ? s.deck : usual.deck, size: s.size === 's' || s.size === 'l' ? s.size : usual.size }
  } catch {
    return usual
  }
}

const songOf = (track: Track, v: Version): Song => ({ lines: v.lines, timing: v.timing, source: 'catalogue', version: v.id, longer: Math.round(v.duration - track.duration), offset: 0 })

/** What to ask the catalogue for. "Song - 2002 Remaster" is the song, not an artist called Song. */
export function asked(track: Pick<Track, 'title' | 'artist'>): { title: string; artist: string } {
  const plain = track.title.replace(/\s+[-–—]\s+[^-–—]*\b(remaster(ed)?|version|vers[aã]o|mix|remix|edit|mono|stereo|live|ao vivo)\b[^-–—]*$/i, '')
  const p = parseTitle(plain, track.artist)
  return { title: p.track, artist: p.artist }
}

function fit(job: FitJob): Promise<(Placed | null)[]> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./engine/lyricfit.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e) => (w.terminate(), resolve(e.data))
    w.onerror = (e) => (w.terminate(), reject(new Error(e.message)))
    w.postMessage(job)
  })
}

/** The lines where the voice sings them. */
function place(lines: Line[], { moves }: Placed): Line[] {
  return lines.map((l, i) => {
    const at = (t: number) => Math.max(0, t * moves[i].scale + moves[i].by)
    return { time: at(l.time), end: l.end === undefined ? undefined : at(l.end), text: l.text, words: l.words?.map((w) => ({ time: at(w.time), text: w.text })) }
  })
}

class Karaoke extends Store<KaraokeState> {
  /** What the catalogue had for a track, this session. */
  private versions = new Map<string, Version[]>()
  private tried = new Set<string>()
  private queue: Promise<void> = Promise.resolve()

  constructor() {
    super({ open: false, click: 'jump', songs: {}, listening: null, syncing: null, unsure: {}, problem: {}, ...kept() })
  }

  toggle(): void {
    this.set({ open: !this.state.open })
  }
  close(): void {
    this.set({ open: false })
  }
  setClick(click: Click): void {
    this.set({ click })
  }
  setDeck(deck: KaraokeState['deck']): void {
    this.set({ deck })
    this.keep()
  }
  setSize(size: Size): void {
    this.set({ size })
    this.keep()
  }
  private keep(): void {
    try {
      localStorage.setItem(LS, JSON.stringify({ deck: this.state.deck, size: this.state.size } satisfies Kept))
    } catch {
      /* not remembered */
    }
  }

  private put(key: string, found: Found): void {
    this.set({ songs: { ...this.state.songs, [key]: found } })
  }
  private save(key: string, song: Song): void {
    this.put(key, song)
    remember(key, song).catch((e) => console.warn('karaoke: not remembered', e))
  }
  private song(key: string): Song | null {
    const s = this.state.songs[key]
    return typeof s === 'object' ? s : null
  }

  /** The lyrics of a track: remembered, or looked for in the catalogue. */
  async find(track: Track, again = false): Promise<void> {
    const key = trackKey(track)
    if (!track.title || !track.duration || (this.state.songs[key] && !again)) return
    this.put(key, 'looking')
    const known = await recall(key).catch(() => undefined)
    if (known) return this.put(key, known)
    const { title, artist } = asked(track)
    try {
      const found = title ? await search(title, artist, track.duration) : []
      const [best] = found
      this.versions.set(key, found)
      if (this.state.songs[key] !== 'looking') return // picked by hand meanwhile
      // With no artist, a title alone finds other songs: only the same length is believed.
      if (!best || Math.abs(best.duration - track.duration) > (artist ? FITS : 2)) return this.put(key, 'none')
      this.save(key, songOf(track, best))
    } catch {
      if (this.state.songs[key] === 'looking') this.put(key, 'offline')
    }
  }

  pick(track: Track, v: Version): void {
    this.save(trackKey(track), { ...songOf(track, v), chosen: true })
  }

  // ───────────── timing ─────────────

  /** Earlier (negative) or later. */
  nudge(key: string, seconds: number): void {
    const s = this.song(key)
    if (s) this.save(key, { ...s, offset: Math.round((s.offset + seconds) * 100) / 100 })
  }
  resetOffset(key: string): void {
    const s = this.song(key)
    if (s) this.save(key, { ...s, offset: 0 })
  }
  /** "This line is being sung now": every line moves with it. The hand comes a little after the ear. */
  syncTo(key: string, line: number, position: number): void {
    const s = this.song(key)
    if (s && Number.isFinite(s.lines[line]?.time)) this.save(key, { ...s, offset: Math.round((position - 0.15 - s.lines[line].time) * 100) / 100 })
  }

  /** Times tapped one by one, for lyrics that came with none. */
  setTimes(key: string, times: number[]): void {
    const s = this.song(key)
    if (!s || times.length !== s.lines.length) return
    this.save(key, { ...s, lines: s.lines.map((l, i) => ({ time: Math.max(0, times[i] - 0.15), text: l.text })), timing: 'lines', byHand: true, offset: 0, auto: undefined, raw: undefined })
  }
  /** Back to untimed text, to tap it again. */
  clearTimes(key: string): void {
    const s = this.song(key)
    if (s) this.save(key, { ...s, lines: s.lines.map((l) => ({ time: NaN, text: l.text })), timing: 'text', byHand: false, offset: 0, auto: undefined, raw: undefined })
  }

  // ───────────── AI SYNC ─────────────

  /**
   * Puts the lyrics on the voice of this very file, from its vocal stem. By itself once per track, when the
   * stems are ready and the DJ has not timed it by hand; `now` is the DJ asking.
   */
  sync(deck: Deck, now = false): void {
    const track = deck.get()
    const key = trackKey(track)
    const song = this.song(key)
    if (!song || song.timing === 'text' || track.aiStems !== 'ready') return
    const once = key + '#' + song.version
    if (!now && (song.auto !== undefined || song.byHand || song.offset || this.tried.has(once))) return
    this.tried.add(once)
    this.queue = this.queue.then(() => this.syncNow(deck, track, key)).catch((e) => console.warn('karaoke: sync failed', e)).finally(() => this.set({ syncing: null }))
  }
  /** The times as they came. */
  unsync(key: string): void {
    const s = this.song(key)
    if (s?.auto) this.save(key, { ...s, lines: s.raw ?? s.lines, raw: undefined, auto: false })
  }

  private async syncNow(deck: Deck, track: DeckState, key: string): Promise<void> {
    const song = this.song(key)
    const voice = trackKey(deck.get()) === key ? deck.clipSource('vocals') : null
    if (!song || !voice) return
    this.set({ syncing: { key, words: null }, unsure: { ...this.state.unsure, [key]: false } })
    const lines = song.raw ?? song.lines
    // The version shown first; the others of the catalogue only take its place when they clearly fit better.
    // (The catalogue has the same one many times over.)
    const same = (l: Line[]) => [l.length, Math.round(l[0].time * 5), Math.round(l[l.length - 1].time)].join()
    const seen = new Set([same(lines)])
    const others = (song.chosen || song.source === 'mac' ? [] : (this.versions.get(key) ?? []))
      .filter((v) => v.timing !== 'text' && !seen.has(same(v.lines)) && !!seen.add(same(v.lines)))
      .slice(0, 7)
    const versions = [lines, ...others.map((v) => v.lines)]
    const rate = 8000
    const pcm = await to16kMono(voice, rate)
    const choose = (placed: (Placed | null)[]): number => {
      const sure = placed.map((p) => p?.sure ?? 0)
      if (sure[0] >= 0.3) return 0
      const top = sure.indexOf(Math.max(...sure))
      return sure[top] > sure[0] + 0.1 ? top : 0
    }
    let placed = await fit({ pcm, rate, versions })
    let at = choose(placed)
    // Nothing moves on the voice alone unless it is plain: the words are the second opinion, when the model is here.
    const first = placed[at]
    const stays = first?.how === 'whole' && Math.abs(first.moves[0].by) < 0.25
    if ((first?.sure ?? 0) < (stays ? SURE + 0.05 : 0.45) && song.source !== 'mac' && lyrics.get().model === 'ready') {
      const heard = await this.hear(voice, 'auto', (words) => this.set({ syncing: { key, words } })).catch(() => null)
      if (heard?.length) {
        const by = await fit({ pcm, rate, versions, heard })
        const best = choose(by)
        if (by[best]) {
          placed = by
          at = best
        }
      }
    }
    if (this.song(key) !== song) return // changed by hand meanwhile
    const p = placed[at]
    if (!p || p.sure < SURE) return this.set({ unsure: { ...this.state.unsure, [key]: true } })
    const base: Song = at ? songOf(track, others[at - 1]) : { ...song, lines, raw: undefined, offset: 0 }
    const moved = base.lines.map((l, i) => l.time * p.moves[i].scale + p.moves[i].by - l.time).sort((x, y) => x - y)
    const by = Math.round(moved[moved.length >> 1] * 10) / 10
    // Closer than the voice can tell: the times that came are as good.
    const inTime = p.how === 'whole' && Math.abs(by) < 0.25
    this.save(key, { ...base, lines: inTime ? base.lines : place(base.lines, p), raw: base.lines, auto: { how: p.how, by: inTime ? 0 : by } })
  }

  // ───────────── transcribed on this Mac ─────────────

  private async hear(voice: AudioBuffer, lang: string, progress: (part: number) => void): Promise<Heard[] | null> {
    if (!desktop?.transcribe) return null
    let id = ''
    const stop = desktop.onLyricsProgress?.((job, part) => job === id && progress(part))
    try {
      const pcm = await to16kMono(voice)
      const hash = await crypto.subtle.digest('SHA-1', pcm.buffer as ArrayBuffer)
      id = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
      progress(0)
      return await desktop.transcribe(id, pcm, lang)
    } finally {
      stop?.()
    }
  }

  /** Writes down what is sung on a deck, from its vocal stem when there is one. */
  async listen(deck: Deck): Promise<void> {
    const key = trackKey(deck.get())
    const voice = deck.clipSource('vocals')
    if (!voice || this.state.listening) return
    this.set({ listening: { key, part: 0 }, problem: { ...this.state.problem, [key]: '' } })
    let problem = ''
    try {
      const lines = await this.hear(voice, lyrics.get().lang, (part) => this.set({ listening: { key, part } }))
      if (lines?.length) this.save(key, { lines, timing: 'lines', source: 'mac', offset: 0 })
      else problem = 'No singing found in this track'
    } catch (e) {
      console.warn('karaoke: transcription failed', e)
      problem = 'The transcription failed'
    } finally {
      this.set({ listening: null, problem: { ...this.state.problem, [key]: problem } })
    }
  }
}

export const karaoke = new Karaoke()
