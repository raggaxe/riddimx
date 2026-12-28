import { Store } from './store'
import { parseTitle } from './engine/lookup'
import { lyrics, to16kMono } from './engine/lyrics'
import { desktop } from './engine/ytremote'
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
  /** Seconds the lines are moved by. */
  offset: number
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

class Karaoke extends Store<KaraokeState> {
  constructor() {
    super({ open: false, click: 'jump', songs: {}, listening: null, problem: {}, ...kept() })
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
    const { track: title, artist } = parseTitle(track.title, track.artist)
    try {
      const [best] = title ? await search(title, artist, track.duration) : []
      if (this.state.songs[key] !== 'looking') return // picked by hand meanwhile
      // With no artist, a title alone finds other songs: only the same length is believed.
      if (!best || Math.abs(best.duration - track.duration) > (artist ? FITS : 2)) return this.put(key, 'none')
      this.pick(track, best)
    } catch {
      if (this.state.songs[key] === 'looking') this.put(key, 'offline')
    }
  }

  pick(track: Track, v: Version): void {
    this.save(trackKey(track), { lines: v.lines, timing: v.timing, source: 'catalogue', version: v.id, longer: Math.round(v.duration - track.duration), offset: 0 })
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
    this.save(key, { ...s, lines: s.lines.map((l, i) => ({ time: Math.max(0, times[i] - 0.15), text: l.text })), timing: 'lines', byHand: true, offset: 0 })
  }
  /** Back to untimed text, to tap it again. */
  clearTimes(key: string): void {
    const s = this.song(key)
    if (s) this.save(key, { ...s, lines: s.lines.map((l) => ({ time: NaN, text: l.text })), timing: 'text', byHand: false, offset: 0 })
  }

  // ───────────── transcribed on this Mac ─────────────

  /** Writes down what is sung on a deck, from its vocal stem when there is one. */
  async listen(deck: Deck): Promise<void> {
    const track = deck.get()
    const key = trackKey(track)
    const voice = deck.clipSource('vocals')
    if (!voice || !desktop?.transcribe || this.state.listening) return
    this.set({ listening: { key, part: 0 }, problem: { ...this.state.problem, [key]: '' } })
    let id = ''
    const stop = desktop.onLyricsProgress?.((job, part) => job === id && this.set({ listening: { key, part } }))
    let problem = ''
    try {
      const pcm = await to16kMono(voice)
      const hash = await crypto.subtle.digest('SHA-1', pcm.buffer as ArrayBuffer)
      id = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
      const lines = await desktop.transcribe(id, pcm, lyrics.get().lang)
      if (lines?.length) this.save(key, { lines, timing: 'lines', source: 'mac', offset: 0 })
      else problem = 'No singing found in this track'
    } catch (e) {
      console.warn('karaoke: transcription failed', e)
      problem = 'The transcription failed'
    } finally {
      stop?.()
      this.set({ listening: null, problem: { ...this.state.problem, [key]: problem } })
    }
  }
}

export const karaoke = new Karaoke()
