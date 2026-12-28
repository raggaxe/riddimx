import { deckA, deckB, library, shelf } from '../desk'
import { Segment } from '../ui/kit'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Deck } from '../engine/deck'
import { ENTRY_DRAG, RIDDIMS_ON, type Entry } from '../library'
import { useStore } from '../store'
import { FEATURES } from '../ui'
import { BrowseGrid, GroupHeader, artistsOf, albumKeyOf, inGroup, type BrowseMode, type Group } from './LibraryBrowse'
import { browse, listAsked, takeBrowse } from '../browse'
import { downloads } from '../downloads'
import { hooks } from '../extensions'
import { serverLib } from '../serverlib'
import { ServerPage } from './ServerPage'
import { bpmStore } from '../engine/bpm'
import { camelot, harmonic, keyStore } from '../engine/key'
import { parseYouTubeId } from '../engine/youtube'
import { parseSpotifyTrack } from '../engine/spotify'
import { LYRICS_ON, lyrics } from '../engine/lyrics'
import { processingOf } from '../processing'
import { ProcessDot } from './ProcessDot'
import { RowMenu } from './RowMenu'
import { ExportStemsPanel } from './ExportStemsPanel'
import { Icon, Tag, type IconName } from './icons'

const KIND_LABEL = { local: 'File', youtube: 'YouTube', spotify: 'Spotify' }
const KIND_MARK = { local: 'F', youtube: 'YT', spotify: 'SP' }
// From YouTube: a YouTube link, or a file downloaded from it (MeTube names it "Title [videoId].m4a").
const fromYouTube = (e: Entry): boolean => e.kind === 'youtube' || (e.kind === 'local' && /\[[\w-]{11}\]\.\w+$/.test(e.path ?? ''))

type Smart = 'match' | 'tempo' | 'key' | 'fresh' | 'played' | 'latest'
const SMART: { id: Smart; icon: IconName; label: string; hint: string }[] = [
  {
    id: 'match',
    icon: 'target',
    label: 'Matches',
    hint: 'Tempo and key compatible with the deck on air, not played yet: the best ones to play next',
  },
  { id: 'tempo', icon: 'metronome', label: 'Tempo', hint: 'Tempo within 6% of the deck on air (or half / double)' },
  { id: 'key', icon: 'key', label: 'Key', hint: 'Key that mixes with the deck on air (Camelot wheel)' },
  { id: 'fresh', icon: 'spark', label: 'Fresh', hint: 'Not played yet in this set' },
  { id: 'latest', icon: 'clock', label: 'Latest', hint: 'Newest first: files added here and tracks that arrived on your server' },
  { id: 'played', icon: 'check', label: 'Played', hint: 'Already played on a deck in this set (✓), in the order they played' },
]

type Column = 'title' | 'artist' | 'bpm' | 'key' | 'duration' | 'kind'
interface Sort {
  by: Column | null // null = order added
  desc: boolean
}
const LS_SORT = 'vx_lib_sort'

function savedSort(): Sort {
  try {
    return { by: null, desc: false, ...JSON.parse(localStorage.getItem(LS_SORT) || '{}') }
  } catch {
    return { by: null, desc: false }
  }
}

/** Rows drawn at a time (the ones in view and some around them). */
const ROWS = 70
const SERVER_SAYS = {
  idle: 'Have the music of your own server in this library',
  loading: 'Looking at your server…',
  ready: 'Your server is connected: its music is in the library',
  old: 'Your server needs the RiddimX part',
  away: "Your server can't be reached: only what is on this computer plays",
}
const gigabytes = (b: number) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB')
const clock = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
const hours = (s: number) => (s >= 3600 ? Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min' : Math.round(s / 60) + ' min')

/** A tempo that mixes with the playing deck: within 6 %, or at half / double time. */
function tempoMatch(a: number | null, b: number | null): boolean {
  if (!a || !b) return false
  return [1, 0.5, 2].some((k) => Math.abs((a * k) / b - 1) <= 0.06)
}

/**
 * True while files from outside the app are dragged over the window. Dragover keeps coming while they
 * are over it, so a short silence means they left.
 */
function useFileDrag(): boolean {
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    let own = false // a drag that began in the page (a cover picture) is not an import
    let timer = 0
    const stop = () => {
      window.clearTimeout(timer)
      setDragging(false)
    }
    const over = (e: DragEvent) => {
      if (own || !e.dataTransfer?.types.includes('Files')) return
      setDragging(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(stop, 200)
    }
    const began = () => (own = true)
    const ended = () => (own = false)
    // After the drop has reached whoever takes it (a deck stops it from bubbling up to the window).
    const dropped = () => {
      own = false
      window.setTimeout(stop, 0)
    }
    const events = [
      ['dragstart', began],
      ['dragend', ended],
      ['pointerdown', ended],
      ['dragover', over],
      ['drop', dropped],
    ] as [string, EventListener][]
    events.forEach(([name, fn]) => window.addEventListener(name, fn, true))
    return () => {
      window.clearTimeout(timer)
      events.forEach(([name, fn]) => window.removeEventListener(name, fn, true))
    }
  }, [])
  return dragging
}

const plus = (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 2.5v11M2.5 8h11" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
  </svg>
)

const note = (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M6 12.2V3.4l7-1.6v8.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <ellipse cx="4.2" cy="12.3" rx="2.2" ry="1.9" fill="currentColor" />
    <ellipse cx="11.2" cy="10.7" rx="2.2" ry="1.9" fill="currentColor" />
  </svg>
)

const time = (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M8 4.8V8l2.4 1.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export function LibraryPanel() {
  // The search bar lives on the tab row (App's #tab-tools), so the list gets that row's height.
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useEffect(() => setSlot(document.getElementById('tab-tools')), [])
  const { entries, lists, error, analyzing, onDeck, played, playedAt, riddims, riddimView, checking, missing } = useStore(library)
  const source = useStore(shelf) // a guest in someone's set: whose music is on show
  const riddim = riddims.find((r) => r.key === riddimView) ?? null
  const [renaming, setRenaming] = useState<string | null>(null)
  const bpm = useStore(bpmStore)
  const a = useStore(deckA)
  const b = useStore(deckB)
  const [list, setList] = useState<string | null>(listAsked) // null = every track
  const [serverOpen, setServerOpen] = useState(false)
  const server = useStore(serverLib)
  useStore(downloads) // tracks on their way from the server
  const coming = serverLib.coming()
  const waiting = useMemo(() => new Set(server.waiting), [server.waiting])
  const [onlyYouTube, setOnlyYouTube] = useState(false)
  // Right-click on a track: its menu (EXPORT STEMS…), and the export panel it opens.
  const [rowMenu, setRowMenu] = useState<{ at: DOMRect; anchor: HTMLElement; entry: Entry } | null>(null)
  const [exporting, setExporting] = useState<{ anchor: HTMLElement; entry: Entry } | null>(null)
  // Smart lists, worked out from what is playing now: they need nothing set up.
  const [smart, setSmart] = useState<Smart | null>(null)
  // Artists / Albums: cards first; one opened shows its tracks in the normal table.
  const [view, setView] = useState<BrowseMode | null>(null)
  const [group, setGroup] = useState<Group | null>(null)
  const [naming, setNaming] = useState<string | null>(null) // new list being typed
  const lyr = useStore(lyrics)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>(savedSort)
  const [selected, setSelected] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const filesOver = useFileDrag()
  const search = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLTableSectionElement>(null)
  // Rows that were already there when the panel opened never animate; only ones added afterwards do.
  const initial = useRef(new Set(entries.map((e) => e.id)))

  // The field is both search and link box: a YouTube / Spotify link offers to load it, anything else filters.
  const isLink = !!(parseYouTubeId(query.trim()) || parseSpotifyTrack(query.trim()))
  const words = isLink ? [] : query.toLowerCase().split(/\s+/).filter(Boolean)

  // The deck everything is compared against: the one playing (A first), else the one with music.
  const live = a.playing ? a : b.playing ? b : a.kind !== 'none' ? a : b.kind !== 'none' ? b : null
  const liveBpm = live?.bpm ? live.bpm * live.rate : null
  const liveKey = live === a ? deckA.heardKey : live === b ? deckB.heardKey : null // as heard, pitch included

  const tempoOf = (e: Entry): number | null => {
    if (e.kind === 'local') return e.bpm ?? null
    return bpm.bpms[e.kind + ':' + e.ref] ?? null
  }
  const lyricsKey = (e: Entry): string => (e.kind === 'local' ? 'file:' + e.title : e.kind + ':' + e.ref)
  const keyOf = (e: Entry): string | null => (e.kind === 'local' ? (e.key ?? null) : keyStore.get(e.kind + ':' + e.ref))

  const shown = useMemo(() => {
    // A riddim open: its versions, in library order; otherwise the chosen list.
    let rows = riddim
      ? entries.filter((e) => riddim.members.includes(e.id))
      : list === null
        ? entries
        : entries.filter((e) => e.list === list)
    if (onlyYouTube && !riddim) rows = rows.filter(fromYouTube)
    if (group && !riddim) rows = rows.filter((e) => inGroup(e, group))
    // Smart lists (on top of the chosen list): the decks themselves are never offered.
    if (smart) {
      const now = new Set(Object.values(onDeck))
      if (smart === 'played') rows = played.map((id) => rows.find((e) => e.id === id)).filter((e): e is Entry => !!e)
      else if (smart === 'latest') rows = rows.filter((e) => e.at).sort((x, y) => y.at! - x.at!).slice(0, 200)
      else if (smart === 'fresh') rows = rows.filter((e) => !played.includes(e.id))
      else {
        rows = rows.filter((e) => !now.has(e.id))
        if (smart === 'tempo') rows = rows.filter((e) => tempoMatch(tempoOf(e), liveBpm))
        else if (smart === 'key') rows = rows.filter((e) => harmonic(keyOf(e), liveKey))
        else rows = rows.filter((e) => !played.includes(e.id) && tempoMatch(tempoOf(e), liveBpm) && harmonic(keyOf(e), liveKey))
      }
    }
    // A search also looks inside the lyrics found or transcribed so far ("the one that says Jah Rastafari").
    if (words.length)
      rows = rows.filter((e) => {
        if (words.every((w) => (e.title + ' ' + e.artist).toLowerCase().includes(w))) return true
        const sung = LYRICS_ON ? lyrics.textFor(lyricsKey(e)).toLowerCase() : ''
        return !!sung && words.every((w) => sung.includes(w))
      })
    if (!sort.by) return sort.desc ? [...rows].reverse() : rows
    const value = (e: Entry): string | number => {
      switch (sort.by) {
        case 'title':
          return e.title.toLowerCase()
        case 'artist':
          return e.artist.toLowerCase()
        case 'bpm':
          return tempoOf(e) ?? Infinity
        case 'key': {
          const c = camelot(keyOf(e))
          return c ? parseInt(c) * 2 + (c.endsWith('B') ? 1 : 0) : Infinity
        }
        case 'duration':
          return e.duration ?? Infinity
        default:
          return e.kind
      }
    }
    const dir = sort.desc ? -1 : 1
    return [...rows].sort((x, y) => {
      const p = value(x)
      const q = value(y)
      if (p === q) return 0
      if (p === Infinity) return 1 // unknown values always last
      if (q === Infinity) return -1
      return (p < q ? -1 : 1) * dir
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, list, query, sort, bpm, analyzing, lyr.lines, riddim, smart, played, onDeck, liveBpm, liveKey, group, onlyYouTube])

  const youTubeCount = useMemo(() => entries.filter(fromYouTube).length, [entries])
  const artistCount = useMemo(() => new Set(entries.flatMap((e) => artistsOf(e).map((n) => n.toLowerCase()))).size, [entries])
  const albumCount = useMemo(() => new Set(entries.map(albumKeyOf).filter(Boolean)).size, [entries])
  const total = shown.reduce((sum, e) => sum + (e.duration ?? 0), 0)
  // Tracks still waiting for their AI stems, or having them split right now.
  const lib = library.get()
  const splitting = useMemo(
    () =>
      lib.entries.filter((e) => {
        const stems = processingOf(e)?.stems
        return stems === 'queued' || stems === 'processing'
      }).length,
    [lib],
  )
  const inList = useMemo(() => {
    const n = new Map<string, number>()
    for (const e of entries) if (e.list) n.set(e.list, (n.get(e.list) ?? 0) + 1)
    return n
  }, [entries])
  const away = useMemo(() => (list === null ? [] : entries.filter((e) => e.list === list && library.remote(e))), [entries, list, missing])

  // Only the rows in view are drawn: with a thousand tracks, moving a fader must not redraw them all.
  const box = useRef<HTMLDivElement>(null)
  const [first, setFirst] = useState(0)
  const [rowH, setRowH] = useState(20)
  const look = () => {
    const el = box.current
    if (el) setFirst(Math.max(0, Math.floor(el.scrollTop / rowH / 10) * 10 - 10))
  }
  const from = Math.min(first, Math.max(0, shown.length - ROWS))
  const rows = shown.slice(from, from + ROWS)
  useEffect(() => {
    const h = body.current?.querySelector<HTMLElement>('tr:not(.gap)')?.getBoundingClientRect().height
    if (h && Math.abs(h - rowH) > 0.1) setRowH(h)
  })
  useEffect(() => {
    box.current?.scrollTo({ top: 0 })
    setFirst(0)
  }, [list, smart, group, onlyYouTube, query, riddimView])

  const sortBy = (by: Column) => {
    // Click: ascending, again: descending, a third time: back to the order added.
    const next: Sort = sort.by !== by ? { by, desc: false } : !sort.desc ? { by, desc: true } : { by: null, desc: false }
    setSort(next)
    try {
      localStorage.setItem(LS_SORT, JSON.stringify(next))
    } catch {
      /* not remembered */
    }
  }

  /** Adds the pasted link to the library (never onto a deck: the DJ drags it there when wanted). */
  const saveLink = async () => {
    const entry = await library.addLinkChecked(query)
    if (!entry) return
    if (list && !entry.list) library.setList(entry.id, list)
    setSelected(entry.id)
    setQuery('')
  }

  /** Adds picked or dropped files, into the open list if there is one. */
  const addMusic = (files: File[]) => {
    for (const added of library.addFiles(files)) if (list) library.setList(added.id, list)
  }
  const browseFiles = () => picker.current?.click()

  /**
   * The best track to play next, from what is playing: same tempo and a key that mixes count most,
   * then a tempo close to it; tracks already played or on a deck are left out.
   */
  const suggest = (): Entry | null => {
    const now = new Set(Object.values(onDeck))
    let best: Entry | null = null
    let bestScore = -Infinity
    for (const e of entries) {
      if (now.has(e.id) || played.includes(e.id) || !library.playable(e)) continue
      const t = tempoOf(e)
      let score = 0
      if (tempoMatch(t, liveBpm)) score += 2
      if (harmonic(keyOf(e), liveKey)) score += 2
      if (t && liveBpm) score -= Math.min(...[1, 0.5, 2].map((k) => Math.abs((t * k) / liveBpm - 1))) * 5
      if (score > bestScore) {
        bestScore = score
        best = e
      }
    }
    return best
  }

  // Keep the selected row in view as the arrows move it.
  useEffect(() => {
    const el = box.current
    const i = shown.findIndex((e) => e.id === selected)
    if (!el || i < 0 || !body.current) return
    const head = body.current.offsetTop
    const y = head + i * rowH
    if (y - head < el.scrollTop) el.scrollTop = y - head
    else if (y + rowH > el.scrollTop + el.clientHeight) el.scrollTop = y + rowH - el.clientHeight
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])

  const move = (step: number) => {
    if (!shown.length) return
    const at = shown.findIndex((e) => e.id === selected)
    const next = at < 0 ? (step > 0 ? 0 : shown.length - 1) : Math.max(0, Math.min(shown.length - 1, at + step))
    setSelected(shown[next].id)
  }

  // The controller's browser knob and LOAD buttons: same moves as the arrows and Enter / ← / →.
  const pending = useStore(browse).pending
  useEffect(() => {
    if (!pending.length) return
    let at = shown.findIndex((e) => e.id === selected)
    for (const r of takeBrowse()) {
      if (r.step && shown.length) {
        at = at < 0 ? (r.step > 0 ? 0 : shown.length - 1) : Math.max(0, Math.min(shown.length - 1, at + r.step))
      }
      const entry = shown[at]
      if (r.load && entry && library.reachable(entry)) {
        if (r.load === 'free') library.loadFree(entry, deckA, deckB)
        else library.load(entry, r.load === 'A' ? deckA : deckB)
      }
    }
    if (shown[at]) setSelected(shown[at].id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending])

  const onKeys = (e: React.KeyboardEvent) => {
    const entry = shown.find((x) => x.id === selected)
    const ready = entry && library.reachable(entry) // not ready yet: load() says why
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      move(e.key === 'ArrowDown' ? 1 : -1)
    } else if (e.key === 'Enter' && ready) library.loadFree(entry, deckA, deckB)
    else if (e.key === 'ArrowLeft' && ready) library.load(entry, deckA)
    else if (e.key === 'ArrowRight' && ready) library.load(entry, deckB)
    else if ((e.key === 'f' && (e.metaKey || e.ctrlKey)) || e.key === '/') {
      e.preventDefault()
      search.current?.focus()
    } else return
  }

  const arrow = (by: Column) => (sort.by === by ? (sort.desc ? ' ↓' : ' ↑') : '')
  const header = (by: Column, label: string, className = '') => (
    <th className={className} aria-sort={sort.by === by ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button className={'lib-sort' + (sort.by === by ? ' on' : '')} onClick={() => sortBy(by)}>
        {label}
        {arrow(by)}
      </button>
    </th>
  )

  const bar = (
    <div className="lib-bar lib-top">
      <i className="lib-sep" aria-hidden="true" />
      {source.on && (
        <Segment
          label="Whose music"
          value={source.whose}
          onChange={(w) => shelf.show(w)}
          items={[
            { id: 'host', label: 'HOST' },
            { id: 'mine', label: 'MINE' },
          ]}
        />
      )}
      {entries.length > 0 && (
        <button className="btn lib-add" onClick={browseFiles} title="Add audio files from this computer (or drag them onto the window)">
          {plus}
          <span>
            Add<span className="lib-wide"> Music</span>
          </span>
        </button>
      )}
      <label className="lib-search">
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
          {isLink ? (
            <path
              d="M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 014 4l-1 1M9 11.5l-1 1a2.8 2.8 0 01-4-4l1-1"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          ) : (
            <path
              d="M7 12A5 5 0 107 2a5 5 0 000 10zM10.5 10.5L14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          )}
        </svg>
        <input
          ref={search}
          type="search"
          value={query}
          placeholder={FEATURES.spotify ? 'Search or paste a YouTube / Spotify link...' : 'Search or paste a YouTube link...'}
          aria-label="Search the library or paste a link"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && isLink) void saveLink()
            if (e.key === 'Escape') setQuery('')
            if (e.key === 'ArrowDown' && !isLink) {
              e.preventDefault()
              body.current?.closest<HTMLElement>('.lib-tracks')?.focus()
              move(1)
            }
          }}
        />
      </label>
      {isLink && (
        <button className="btn" onClick={() => void saveLink()} disabled={checking} title="Add to the library">
          {checking ? 'Checking…' : '+ Add'}
        </button>
      )}
      <input
        ref={picker}
        type="file"
        accept="audio/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) addMusic(Array.from(e.target.files))
          e.target.value = ''
        }}
      />
      <button
        className="btn lib-suggest"
        disabled={!live || !entries.length}
        onClick={() => {
          const next = suggest()
          if (!next) return
          setSmart(null)
          setSelected(next.id)
          library.loadFree(next, deckA, deckB)
        }}
        title={
          live
            ? 'Loads the best track to play next on the free deck: tempo and key compatible with deck ' +
              (live === a ? 'A' : 'B') +
              ', not played yet'
            : 'Get a track playing first'
        }
      >
        <Tag icon="spark">Suggest</Tag>
      </button>
      <span className="lib-count" title={analyzing ? 'Measuring BPM and key…' : total > 0 ? 'Total duration ' + hours(total) : undefined}>
        <span className="lib-stat">
          {note}
          {shown.length} {shown.length === 1 ? 'track' : 'tracks'}
        </span>
        {total > 0 && (
          <span className="lib-stat lib-wide" aria-label={'Total duration ' + hours(total)}>
            {time}
            {hours(total)}
          </span>
        )}
        {missing.length > 0 && (
          <button
            className="lib-missing"
            onClick={() => void library.relink()}
            title="Files no longer where they were (moved, renamed or deleted). Relink: choose the folder they moved to, and each track is found there by its file name. Stems, BPM and key are kept."
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M6 1.5l4.8 8.5H1.2z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
              <path d="M6 5v2.3M6 8.6v.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
            {missing.length} missing · Relink…
          </button>
        )}
        {(splitting > 0 || analyzing) && (
          <span className="lib-stat busy">
            {splitting > 0 && <span>{splitting} splitting</span>}
            {analyzing && <span>measuring…</span>}
          </span>
        )}
      </span>
    </div>
  )

  return (
    <div
      className="library"
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation() // taken here, so the window does not add them a second time
        addMusic(Array.from(e.dataTransfer.files))
      }}
    >
      {slot ? createPortal(bar, slot) : bar}
      {filesOver && (
        <div className="lib-dropping" aria-hidden="true">
          <strong>Drop to add music</strong>
          <span>{list ? 'Goes into the list "' + list + '"' : 'Or drop on a deck to load it there'}</span>
        </div>
      )}

      <div className="lib-body">
        <nav className="lib-lists" aria-label="Lists" onClickCapture={(e) => !(e.target as HTMLElement).closest('.lib-server') && setServerOpen(false)}>
          <button
            className={'lib-list' + (list === null && !riddim && !view && !onlyYouTube && !serverOpen ? ' active' : '')}
            onClick={() => {
              setList(null)
              setOnlyYouTube(false)
              setView(null)
              setGroup(null)
              library.showRiddim(null)
            }}
          >
            <Tag icon="list">All</Tag> {entries.length > 0 && <i>{entries.length}</i>}
          </button>
          {(['artists', 'albums'] as const).map((m) => (
            <button
              key={m}
              className={'lib-list browse' + (view === m && !riddim ? ' active' : '')}
              aria-pressed={view === m}
              onClick={() => {
                setList(null)
                setOnlyYouTube(false)
                setSmart(null)
                setGroup(null)
                setView(m)
                library.showRiddim(null)
              }}
              title={m === 'artists' ? 'Your tracks by artist' : 'Your tracks by album'}
            >
              <Tag icon={m === 'artists' ? 'person' : 'disc'}>{m === 'artists' ? 'Artists' : 'Albums'}</Tag>
              {(m === 'artists' ? artistCount : albumCount) > 0 && <i>{m === 'artists' ? artistCount : albumCount}</i>}
            </button>
          ))}
          <button
            className={'lib-list browse' + (onlyYouTube && !riddim ? ' active' : '')}
            aria-pressed={onlyYouTube}
            onClick={() => {
              setList(null)
              setView(null)
              setGroup(null)
              setOnlyYouTube(true)
              library.showRiddim(null)
            }}
            title="Only YouTube: links and the files downloaded from YouTube"
          >
            YouTube <i>{youTubeCount}</i>
          </button>
          {serverLib.available && (
            <button className={'lib-list browse lib-server' + (serverOpen ? ' active' : '')} aria-pressed={serverOpen} onClick={() => setServerOpen(!serverOpen)} title={SERVER_SAYS[server.status]}>
              <Tag icon="globe">{server.status === 'idle' ? 'Connect server…' : 'Server'}</Tag>
              {server.status !== 'idle' && <i>{server.status === 'ready' ? 'ON' : server.status === 'loading' ? '…' : 'OFF'}</i>}
            </button>
          )}
          <h6 className="lib-smart-head" title={live ? 'Compared with deck ' + (live === a ? 'A' : 'B') : 'Get a track playing'}>
            Smart{live ? ' · deck ' + (live === a ? 'A' : 'B') : ''}
          </h6>
          {!live && <p className="lib-smart-hint">Play a deck to find matches</p>}
          {SMART.map((m) => (
            <button
              key={m.id}
              className={'lib-list smart' + (smart === m.id ? ' active' : '')}
              aria-pressed={smart === m.id}
              disabled={(m.id === 'match' || m.id === 'tempo' || m.id === 'key') && !live}
              onClick={() => {
                setSmart(smart === m.id ? null : m.id)
                setView(null)
                setGroup(null)
              }}
              title={m.hint}
            >
              <Tag icon={m.icon}>{m.label}</Tag>
              {m.id === 'played' && played.length > 0 && <i>{played.length}</i>}
            </button>
          ))}
          {smart === 'played' && played.length > 0 && (
            <button
              className="btn small lib-played-clear"
              onClick={() => window.confirm('Start a new set? The ✓ marks on the played tracks are cleared.') && library.clearPlayed()}
              title="New set: clear the played marks"
            >
              <Tag icon="trash">Clear played</Tag>
            </button>
          )}
          <h6 className="lib-smart-head">Lists</h6>
          {lists.map((name) => (
            <div
              key={name}
              className={'lib-list' + (list === name && !riddim && !serverOpen ? ' active' : '')}
              onDragOver={(e) => e.dataTransfer.types.includes(ENTRY_DRAG) && e.preventDefault()}
              onDrop={(e) => {
                const id = e.dataTransfer.getData(ENTRY_DRAG)
                if (id) library.setList(id, name)
              }}
              title="Drag tracks here to keep them in this list"
            >
              <button
                onClick={() => {
                  setList(name)
                  setOnlyYouTube(false)
                  setView(null)
                  setGroup(null)
                  library.showRiddim(null)
                }}
              >
                {name} <i>{inList.get(name) ?? 0}</i>
              </button>
              <button
                className="lib-list-del"
                aria-label={'Delete list ' + name}
                title="Delete list (the tracks stay in the library)"
                onClick={() => {
                  if (list === name) setList(null)
                  library.removeList(name)
                }}
              >
                ×
              </button>
            </div>
          ))}
          {naming === null ? (
            <button className="lib-list new" onClick={() => setNaming('')}>
              <Tag icon="plus">List</Tag>
            </button>
          ) : (
            <input
              className="lib-list-name"
              autoFocus
              value={naming}
              placeholder="List name"
              aria-label="Name of the new list"
              onChange={(e) => setNaming(e.target.value)}
              onBlur={() => setNaming(null)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && naming.trim()) {
                  library.addList(naming)
                  setList(naming.trim())
                  setNaming(null)
                }
                if (e.key === 'Escape') setNaming(null)
              }}
            />
          )}
          {/* Riddims: found by listening, nothing to set up. (Set aside for now.) */}
          {RIDDIMS_ON && (
            <>
              <h6 className="lib-riddims-head" title="Versions of the same instrumental, found by the app by listening to your tracks">
                Riddims
              </h6>
              {riddims.length === 0 ? (
                <p className="lib-riddims-hint">
                  {analyzing ? 'Listening to the tracks…' : 'They show up here by themselves when you have several versions of the same instrumental.'}
                </p>
              ) : (
                riddims.map((r) => (
                  <button
                    key={r.key}
                    className={'lib-list riddim' + (riddimView === r.key ? ' active' : '')}
                    onClick={() => {
                      setView(null)
                      setGroup(null)
                      setOnlyYouTube(false)
                      library.showRiddim(r.key)
                    }}
                    title={'See the ' + r.members.length + ' versions of this riddim'}
                  >
                    {r.name} <i>{r.members.length}</i>
                  </button>
                ))
              )}
            </>
          )}
        </nav>

        <div
          className="lib-tracks"
          ref={box}
          onScroll={look}
          tabIndex={0}
          onKeyDown={onKeys}
          aria-label="Tracks. Arrows: pick; Enter: load; ← deck A; → deck B"
        >
          {group && !riddim && <GroupHeader group={group} entries={shown} onBack={() => setGroup(null)} />}
          {riddim && (
            <div className="lib-riddim-bar">
              {renaming === null ? (
                <b onDoubleClick={() => setRenaming(riddim.name)} title="Double-click to rename">
                  {riddim.name}
                </b>
              ) : (
                <input
                  autoFocus
                  value={renaming}
                  aria-label="Riddim name"
                  onChange={(e) => setRenaming(e.target.value)}
                  onBlur={() => {
                    library.renameRiddim(riddim.key, renaming)
                    setRenaming(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                    if (e.key === 'Escape') setRenaming(null)
                  }}
                />
              )}
              <span title="Plays one after the other. If one isn't from this riddim, take it out with ×.">
                {riddim.members.length} versions of the same instrumental: plays them one after another. If one isn't from this riddim, take it out with ×.
              </span>
              <button className="btn small" onClick={() => setRenaming(riddim.name)}>
                <Tag icon="draw">Rename</Tag>
              </button>
              <button className="btn small" onClick={() => library.showRiddim(null)}>
                <Tag icon="back">Back</Tag>
              </button>
            </div>
          )}
          {!serverOpen && !riddim && (away.length > 0 || (server.waiting.length > 0 && list !== null)) && (
            <div className="srv-head">
              <span>
                {away.length} of {inList.get(list!)} only on your server: each one comes over when you load it
              </span>
              <i />
              {server.waiting.length > 0 ? (
                <button className="dl-key" onClick={() => serverLib.stop()} title="The ones on their way finish; the others stay on the server">
                  <Tag icon="close">{'STOP · ' + (server.waiting.length + coming.size) + ' LEFT'}</Tag>
                </button>
              ) : (
                <button
                  className="dl-key"
                  onClick={() =>
                    window.confirm('Bring ' + away.length + ' tracks (' + gigabytes(serverLib.sizeOf(away)) + ') to this computer?\n\nThey then play with no server. Each one also gets its stems: from the server when they are ready there, else made here.') &&
                    serverLib.bring(away)
                  }
                  title="To play this list with no server"
                >
                  <Tag icon="download">{'GET ALL · ' + away.length}</Tag>
                </button>
              )}
            </div>
          )}
          {serverOpen ? (
            <ServerPage onClose={() => setServerOpen(false)} />
          ) : entries.length === 0 ? (
            <div className="lib-start">
              <svg viewBox="0 0 48 48" aria-hidden="true">
                <path d="M24 6v24M14 21l10 10 10-10M7 32v8h34v-8" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <strong>Drop your tracks here</strong>
              <button className="btn lib-add big" onClick={browseFiles}>
                {plus}
                Add Music
              </button>
              <p>MP3, WAV, FLAC, AIFF, M4A or OGG. You can also paste a YouTube link in the search box above.</p>
            </div>
          ) : view && !group && !riddim ? (
            <BrowseGrid
              mode={view}
              entries={entries}
              words={words}
              onOpen={(g) => {
                setGroup(g)
                setQuery('')
              }}
            />
          ) : shown.length === 0 && !group ? (
            <p className="empty">
              {words.length ? 'Nothing found for "' + query.trim() + '".' : smart ? 'No track fits ' + SMART.find((m) => m.id === smart)!.label + ' here now.' : "Empty list. Drag tracks onto the list's name, on the left."}
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th className="c-mark" aria-label="On deck" />
                  {header('title', 'Title', 'c-title')}
                  {header('artist', 'Artist', 'c-artist')}
                  {header('bpm', 'BPM', 'c-num')}
                  {header('key', 'Key', 'c-key')}
                  {header('duration', 'Time', 'c-num')}
                  {list === null && <th className="c-list">List</th>}
                  {header('kind', 'Source', 'c-kind')}
                  <th className="c-act" aria-label="Actions" />
                  <th className="c-proc" aria-label="Processing" />
                </tr>
              </thead>
              <tbody ref={body}>
                {from > 0 && (
                  <tr className="gap" aria-hidden="true">
                    <td style={{ height: from * rowH }} />
                  </tr>
                )}
                {rows.map((entry) => {
                  const stale = !library.reachable(entry)
                  const broken = library.unreadable(entry)
                  const work = processingOf(entry)
                  const ref = entry.kind === 'local' ? null : entry.kind + ':' + entry.ref
                  const measuring = analyzing === entry.id
                  const remote = library.remote(entry)
                  const pct = entry.srv ? coming.get(entry.srv) : undefined
                  const t = tempoOf(entry)
                  let tempo = t ? t.toFixed(1) : measuring ? '…' : '—'
                  if (!t && ref && (bpm.looking.includes(ref) || bpm.current === ref)) tempo = '…'
                  const key = keyOf(entry)
                  const deckOn = (['A', 'B'] as const).filter((n) => onDeck[n] === entry.id && (n === 'A' ? a : b).kind !== 'none')
                  const bpmFit = !deckOn.length && tempoMatch(t, liveBpm)
                  const keyFit = !deckOn.length && harmonic(key, liveKey)
                  return (
                    <tr
                      key={entry.id}
                      className={[
                        initial.current.has(entry.id) ? '' : 'fresh',
                        stale || broken ? 'stale' : '',
                        selected === entry.id ? 'sel' : '',
                        played.includes(entry.id) && !deckOn.length ? 'played' : '',
                      ].join(' ')}
                      draggable={!stale}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(ENTRY_DRAG, entry.id)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                      onClick={() => setSelected(entry.id)}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setSelected(entry.id)
                        const r = new DOMRect(e.clientX, e.clientY, 0, 0)
                        setRowMenu({ at: r, anchor: e.currentTarget, entry })
                      }}
                      onDoubleClick={() => !stale && library.loadFree(entry, deckA, deckB)}
                      title={
                        library.isMissing(entry)
                          ? 'Missing: the file is no longer at ' + entry.path + '. Use Relink (library bar) to find it.'
                          : remote
                          ? stale
                            ? "On your server, which can't be reached now"
                            : 'On your server: comes over when you load it'
                          : stale
                          ? 'File with no known location: add it again'
                          : broken
                            ? "Can't be played: the file is damaged or not an audio format the app reads"
                            : undefined
                      }
                    >
                      <td className="c-mark">
                        {deckOn.map((n) => (
                          <i key={n} className={'on-deck ' + n.toLowerCase()} title={'On deck ' + n}>
                            {n}
                          </i>
                        ))}
                        {!deckOn.length && played.includes(entry.id) && (
                          <i
                            className="played-mark"
                            title={'Played' + (playedAt[entry.id] ? ' at ' + new Date(playedAt[entry.id]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')}
                            aria-label="Played"
                          >
                            <svg viewBox="0 0 12 12" width="9" height="9" aria-hidden="true">
                              <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </i>
                        )}
                      </td>
                      <td
                        className={'c-title' + (!riddim && library.riddimOf(entry.id) ? ' has-riddim' : '')}
                        title={entry.title + (entry.artist ? ' · ' + entry.artist : '')}
                      >
                        {library.isMissing(entry) && <em className="lib-miss-tag">MISSING</em>}
                        {entry.title}
                        {/* Shown here only when the table is too narrow for its own Artist column. */}
                        {entry.artist && <span className="t-artist"> · {entry.artist}</span>}
                        {!riddim && library.riddimOf(entry.id) && (
                          <button
                            className="lib-riddim-chip"
                            onClick={(e) => {
                              e.stopPropagation()
                              library.showRiddim(library.riddimOf(entry.id)!.key)
                            }}
                            title={'Part of "' + library.riddimOf(entry.id)!.name + '": see the other versions'}
                          >
                            riddim · {library.riddimOf(entry.id)!.members.length}
                          </button>
                        )}
                        {riddim && (
                          <button
                            className="lib-riddim-chip out"
                            onClick={(e) => {
                              e.stopPropagation()
                              library.leaveRiddim(entry.id)
                            }}
                            title="Not from this riddim: take it out"
                          >
                            ×
                          </button>
                        )}
                        {words.length > 0 && !words.every((w) => (entry.title + ' ' + entry.artist).toLowerCase().includes(w)) && (
                          <em className="lib-sung" title="Found in the lyrics">
                            in lyrics
                          </em>
                        )}
                      </td>
                      <td className="c-artist">{entry.artist || <span className="none">—</span>}</td>
                      <td
                        className={'c-num' + (bpmFit ? ' fit' : '')}
                        title={bpmFit ? 'Tempo close to the deck on air' : undefined}
                      >
                        {tempo}
                      </td>
                      <td
                        className={'c-key' + (keyFit ? ' fit' : '')}
                        title={keyFit ? 'Key compatible with the deck on air' : (key ?? undefined)}
                      >
                        {key ? camelot(key) : measuring ? '…' : '—'}
                        {key && <small>{key}</small>}
                      </td>
                      <td className="c-num">{entry.duration ? clock(entry.duration) : measuring ? '…' : '—'}</td>
                      {list === null && (
                        <td className="c-list">
                          <select
                            className="lib-move"
                            value={entry.list ?? ''}
                            aria-label={'List of ' + entry.title}
                            onChange={(e) => library.setList(entry.id, e.target.value || undefined)}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <option value="">—</option>
                            {lists.map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </td>
                      )}
                      <td className="c-kind">
                        {pct !== undefined || (remote && waiting.has(entry.srv!)) ? (
                          <em className="kind" role="status">
                            {pct === undefined ? '…' : Math.round(pct * 100) + '%'}
                          </em>
                        ) : remote ? (
                          <em className="kind" title="On your server" aria-label="On your server">
                            <Icon name="globe" size={11} />
                          </em>
                        ) : (
                          <em className={'kind ' + entry.kind} title={KIND_LABEL[entry.kind]}>
                            {KIND_MARK[entry.kind]}
                          </em>
                        )}
                      </td>
                      <td className="c-act">
                        <button
                          className="row-btn a"
                          disabled={stale}
                          onClick={() => library.load(entry, deckA)}
                          aria-label={'Load on deck A: ' + entry.title}
                        >
                          A
                        </button>
                        <button
                          className="row-btn b"
                          disabled={stale}
                          onClick={() => library.load(entry, deckB)}
                          aria-label={'Load on deck B: ' + entry.title}
                        >
                          B
                        </button>
                        <button
                          className="row-btn x"
                          onClick={() => library.remove(entry.id)}
                          aria-label={'Remove from library: ' + entry.title}
                          title="Remove from library"
                        >
                          ×
                        </button>
                      </td>
                      {/* An empty title keeps the row's own tooltip from showing over the circle's. */}
                      <td className="c-proc" title="">
                        {work && <ProcessDot status={work} />}
                      </td>
                    </tr>
                  )
                })}
                {from + rows.length < shown.length && (
                  <tr className="gap" aria-hidden="true">
                    <td style={{ height: (shown.length - from - rows.length) * rowH }} />
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {rowMenu && (
        <RowMenu
          anchor={rowMenu.at}
          items={[
            ...(library.remote(rowMenu.entry) ? [{ label: 'BRING TO THIS COMPUTER', disabled: !library.reachable(rowMenu.entry), hint: 'To play it with no server', run: () => serverLib.bring([rowMenu.entry]) }] : []),
            ...[...hooks.trackMenu].map((item) => item(rowMenu.entry)),
            {
              label: 'EXPORT STEMS…',
              disabled: rowMenu.entry.kind !== 'local' || library.remote(rowMenu.entry),
              hint: library.remote(rowMenu.entry) ? 'Bring it to this computer first' : rowMenu.entry.kind === 'local' ? 'Save this track without the stems you mute, or each stem as its own file (WAV)' : 'Only files have stems (not YouTube or Spotify)',
              run: () => setExporting({ anchor: rowMenu.anchor, entry: rowMenu.entry }),
            },
          ]}
          onClose={() => setRowMenu(null)}
        />
      )}
      {exporting && <ExportStemsPanel key={exporting.entry.id} anchor={exporting.anchor} entry={exporting.entry} onClose={() => setExporting(null)} />}
    </div>
  )
}
