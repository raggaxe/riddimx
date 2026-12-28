import { useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { decks, library, shelf } from '../desk'
import { ENTRY_DRAG, type Entry } from '../library'
import { FADES, playlist, type Fade, type Item } from '../playlist'
import { useStore } from '../store'
import { useEngineValue } from '../useEngineValue'
import { Key, Segment } from '../ui/kit'
import { Icon } from './icons'

/** Drag type of a playlist row being moved (the data is the item id). */
const ITEM_DRAG = 'application/x-vx-item'
/** Rows of the library drawn at once; the search finds the others. */
const SHOWN = 200

const clock = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
const long = (s: number) => (s < 3600 ? Math.round(s / 60) + ' min' : Math.floor(s / 3600) + ' h ' + String(Math.round((s % 3600) / 60)).padStart(2, '0'))
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

/** On the tab: which track of how many. */
export function PlaylistLive() {
  const { on, now, playing, lists } = useStore(playlist)
  const items = lists.find((l) => l.id === playing)?.items
  const at = items?.findIndex((i) => i.id === now) ?? -1
  return on && items && at >= 0 ? <i className="ui-badge">{at + 1 + '/' + items.length}</i> : null
}

/** How far the track heard has come; a click goes there. */
function Progress({ deck: name }: { deck: 'A' | 'B' }) {
  const deck = decks[name === 'A' ? 0 : 1]
  const { duration } = useStore(deck)
  const at = useEngineValue(() => (duration ? deck.getPosition() / duration : 0))
  const sec = useEngineValue(() => Math.floor(deck.getPosition()))
  return (
    <>
      <button
        className="flat apl-bar"
        aria-label="Place in the track"
        title="Click to go there"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          deck.seek(((e.clientX - r.left) / r.width) * duration)
        }}
      >
        <i style={{ transform: 'scaleX(' + Math.min(1, at) + ')' }} />
      </button>
      <span className="apl-time">{'−' + clock(Math.max(0, duration - sec))}</span>
    </>
  )
}

/** On the tab row: what plays, and the keys of a music player. */
function Transport() {
  const s = useStore(playlist)
  const list = playlist.shown
  const running = s.lists.find((l) => l.id === s.playing)
  const now = running?.items.find((i) => i.id === s.now)
  const next = running?.items.find((i) => i.id === s.next)
  const sounding = s.on && !s.paused
  return (
    <div className="lib-bar apl-transport">
      <Key size="s" icon="prev" disabled={!s.on || s.now === null} onClick={() => playlist.prev()} title="Back to the top of this track; again, the one before" aria-label="Previous track" />
      <Key
        size="s"
        icon={sounding ? 'pause' : 'play'}
        on={sounding}
        disabled={!s.on && !list?.items.length}
        onClick={() => (s.on ? playlist.toggle() : playlist.start(list!.id))}
        title={s.on ? (s.paused ? 'Carries on' : 'Pauses the music') : list?.items.length ? 'Plays "' + list.name + '" by itself, one track after the other' : 'Add tracks to the list first'}
      >
        {sounding ? 'PAUSE' : 'PLAY'}
      </Key>
      <Key size="s" icon="next" disabled={!s.on || s.next === null} onClick={() => playlist.next()} title={next ? 'Next: ' + next.title : 'Next track'} aria-label="Next track" />
      {s.on && (
        <>
          <span className="apl-now" role="status" title={now ? now.title + ' · ' + now.artist : undefined}>
            <b>{s.waiting ? 'Loading ' + (next?.title ?? '') + '…' : (now?.title ?? 'What was playing')}</b>
          </span>
          {s.deck && !s.waiting && <Progress deck={s.deck} />}
          <Key size="s" icon="eject" onClick={() => playlist.stop()} title="Ends the playlist. This track plays on, and the decks are yours">
            STOP
          </Key>
        </>
      )}
    </div>
  )
}

/** Playlist tab: the library on the left, the list on the right. */
export function PlaylistPanel() {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useEffect(() => setSlot(document.getElementById('tab-tools')), [])
  const guest = useStore(shelf).on
  if (guest) return <p className="empty">The playlist plays on your own decks. Leave the set to use it.</p>
  return (
    <div className="apl">
      {slot && createPortal(<Transport />, slot)}
      <Source />
      <List />
    </div>
  )
}

/** Where the tracks come from: all of the library or one of its lists. */
function Source() {
  const { entries, lists } = useStore(library)
  const [from, setFrom] = useState('')
  const [query, setQuery] = useState('')
  const words = useDeferredValue(query)
  const rows = useMemo(() => {
    const w = plain(words).split(/\s+/).filter(Boolean)
    return entries.filter((e) => (!from || e.list === from) && (!w.length || w.every((x) => plain(e.title + ' ' + e.artist).includes(x))) && !library.unreadable(e))
  }, [entries, from, words])
  return (
    <section aria-label="Library">
      <header>
        <select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Which tracks">
          <option value="">All tracks</option>
          {lists.map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
        <label className="lib-search">
          <Icon name="search" size={12} />
          <input value={query} placeholder="Search the library" aria-label="Search the library" spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
        </label>
        {rows.length > 0 && (from || words) && (
          <Key size="s" icon="plus" onClick={() => playlist.add(rows)} title={'Adds these ' + rows.length + ' tracks to the playlist'}>
            {'ALL ' + rows.length}
          </Key>
        )}
      </header>
      <ul>
        {rows.slice(0, SHOWN).map((e) => (
          <li
            key={e.id}
            draggable
            onDragStart={(d) => {
              d.dataTransfer.setData(ENTRY_DRAG, e.id)
              d.dataTransfer.effectAllowed = 'copy'
            }}
            onDoubleClick={() => playlist.add([e])}
            title="Drag it to the list, or double-click to add it at the end"
          >
            <Name title={e.title} artist={e.artist} />
            <span className="apl-num">{e.duration ? clock(e.duration) : ''}</span>
            <Key size="s" icon="plus" onClick={() => playlist.add([e])} aria-label={'Add to the playlist: ' + e.title} title="Add to the playlist" />
          </li>
        ))}
        {rows.length > SHOWN && <li className="apl-more">{rows.length - SHOWN + ' more: search to find them'}</li>}
        {!rows.length && <li className="apl-more">{entries.length ? 'Nothing found' : 'The library is empty: add music in the Library tab'}</li>}
      </ul>
    </section>
  )
}

function Name({ title, artist }: { title: string; artist: string }) {
  return (
    <span className="apl-name">
      <b>{title}</b>
      <small>{artist}</small>
    </span>
  )
}

const FADE_ITEMS = FADES.map((f) => ({ id: String(f), label: f ? f + ' s' : 'Cut' }))

/** The playlist itself: its tracks in order, what plays and what comes next. */
function List() {
  const s = useStore(playlist)
  const { entries } = useStore(library)
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries])
  const list = playlist.shown
  const [naming, setNaming] = useState<string | null>(null)
  const [sure, setSure] = useState(false)
  const [over, setOver] = useState<number | null>(null) // a row dropped now goes before this place
  const box = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (!sure) return
    const t = window.setTimeout(() => setSure(false), 3000)
    return () => window.clearTimeout(t)
  }, [sure])
  // The one that plays stays in view.
  useEffect(() => void box.current?.querySelector('.now')?.scrollIntoView({ block: 'nearest' }), [s.now, list?.id])

  const items = list?.items ?? []
  const mine = s.on && s.playing === list?.id
  const total = items.reduce((n, i) => n + (byId.get(i.entry)?.duration ?? 0), 0)
  const drop = (e: DragEvent, at: number) => {
    setOver(null)
    const entry = byId.get(e.dataTransfer.getData(ENTRY_DRAG))
    const item = Number(e.dataTransfer.getData(ITEM_DRAG))
    if (!entry && !item) return
    e.preventDefault()
    e.stopPropagation()
    if (entry) playlist.add([entry], at)
    else playlist.move(list!.id, item, at)
  }
  const aim = (e: DragEvent, at: number) => {
    if (!e.dataTransfer.types.some((t) => t === ENTRY_DRAG || t === ITEM_DRAG)) return
    e.preventDefault()
    e.stopPropagation()
    // The lower half of a row: after it.
    const r = e.currentTarget.getBoundingClientRect()
    const place = at < items.length && e.clientY > r.top + r.height / 2 ? at + 1 : at
    if (place !== over) setOver(place)
  }
  const name = () => {
    if (naming !== null && list) playlist.rename(list.id, naming)
    setNaming(null)
  }

  return (
    <section aria-label="Playlist">
      <header>
        {naming !== null ? (
          <input
            className="apl-naming"
            autoFocus
            value={naming}
            maxLength={60}
            aria-label="Name of the playlist"
            onChange={(e) => setNaming(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={name}
            onKeyDown={(e) => (e.key === 'Enter' ? name() : e.key === 'Escape' && setNaming(null))}
          />
        ) : s.lists.length > 0 ? (
          <select value={list?.id} onChange={(e) => playlist.show(e.target.value)} aria-label="Playlist">
            {s.lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name + (s.playing === l.id ? ' (playing)' : '')}
              </option>
            ))}
          </select>
        ) : null}
        <Key size="s" icon="plus" onClick={() => setNaming(playlist.create().name)} title="Starts a new playlist">
          NEW
        </Key>
        {list && <Key size="s" icon="draw" onClick={() => setNaming(list.name)} title="Rename this playlist" aria-label="Rename this playlist" />}
        {list && (
          <Key size="s" icon="trash" onClick={() => (sure ? (playlist.delete(list.id), setSure(false)) : setSure(true))} title="Deletes this playlist. The tracks stay in the library" aria-label="Delete this playlist">
            {sure ? 'SURE?' : undefined}
          </Key>
        )}
        {items.length > 0 && <small className="apl-sum">{[items.length + (items.length === 1 ? ' track' : ' tracks'), total ? long(total) : ''].filter(Boolean).join(' · ')}</small>}
        <span className="apl-how">
          <Key size="s" icon="shuffle" on={s.shuffle} onClick={() => playlist.update({ shuffle: !s.shuffle })} title="Shuffle: any order, none twice" aria-label="Shuffle" />
          <Key size="s" icon="loop" on={s.repeat} onClick={() => playlist.update({ repeat: !s.repeat })} title="Repeat: starts over when the list ends" aria-label="Repeat" />
          <span className="apl-fade" title="How long one track mixes into the next">
            <small>FADE</small>
            <Segment items={FADE_ITEMS} value={String(s.fade)} onChange={(f) => playlist.update({ fade: Number(f) as Fade })} label="Crossfade" />
          </span>
        </span>
      </header>
      <ul
        ref={box}
        onDragOver={(e) => aim(e, items.length)}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
        onDrop={(e) => drop(e, over ?? items.length)}
      >
        {items.map((item, i) => (
          <Row
            key={item.id}
            item={item}
            entry={byId.get(item.entry)}
            place={i + 1}
            state={mine && s.now === item.id ? 'now' : mine && s.next === item.id ? 'next' : ''}
            deck={mine && s.now === item.id ? s.deck : null}
            line={over === i ? 'before' : over === items.length && i === items.length - 1 ? 'after' : ''}
            aim={(e) => aim(e, i)}
            play={() => playlist.start(list!.id, item.id)}
            remove={() => playlist.remove(list!.id, item.id)}
          />
        ))}
        {!items.length && (
          <li className={'apl-empty' + (over !== null ? ' over' : '')}>
            <b>Drag tracks here</b>
            <small>or press + on the left. Then PLAY, and it goes on by itself.</small>
          </li>
        )}
      </ul>
    </section>
  )
}

function Row({
  item,
  entry,
  place,
  state,
  deck,
  line,
  aim,
  play,
  remove,
}: {
  item: Item
  entry?: Entry
  place: number
  state: string
  deck: 'A' | 'B' | null
  line: string
  aim: (e: DragEvent) => void
  play: () => void
  remove: () => void
}) {
  const wrong = playlist.trouble(item)
  const title = entry?.title ?? item.title
  return (
    <li
      className={[state, wrong && 'wrong', line].filter(Boolean).join(' ')}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(ITEM_DRAG, String(item.id))
        e.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={aim}
      onDoubleClick={() => !wrong && play()}
      aria-current={state === 'now' || undefined}
    >
      <span className={'apl-place' + (deck ? ' of-' + deck.toLowerCase() : '')} title={deck ? 'On deck ' + deck : undefined}>
        {deck ?? place}
      </span>
      <Name title={title} artist={entry?.artist ?? item.artist} />
      {wrong ? <small className="err">{wrong}</small> : state === 'next' ? <em>NEXT</em> : null}
      <span className="apl-num">{entry?.bpm ? Math.round(entry.bpm) : ''}</span>
      <span className="apl-num">{entry?.duration ? clock(entry.duration) : ''}</span>
      <Key size="s" icon="play" disabled={!!wrong || state === 'now'} onClick={play} aria-label={'Play now: ' + title} title={wrong || 'Play it now'} />
      <Key size="s" icon="close" onClick={remove} aria-label={'Take off the playlist: ' + title} title="Take off the playlist" />
    </li>
  )
}
