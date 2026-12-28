import { library } from '../desk'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Deck } from '../engine/deck'
import type { Entry } from '../library'
import { useStore } from '../store'

const MAX_ROWS = 60

const SOURCE: Record<Entry['kind'], string> = { local: 'FILE', youtube: 'YT', spotify: 'SPOTIFY' }

/**
 * LOAD beside the eject: a quick list of the library to put a track on this deck with one tap —
 * for a phone or a small window, where dragging from the library is awkward.
 * Search by title or artist; the track on the other deck is marked.
 */
export function DeckLoad({ deck, other }: { deck: Deck; other: Deck }) {
  const lib = useStore(library)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    field.current?.focus()
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  const rows = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const hit = (e: Entry) => {
      const text = (e.title + ' ' + e.artist).toLowerCase()
      return words.every((w) => text.includes(w))
    }
    return lib.entries.filter(hit).slice(0, MAX_ROWS)
  }, [lib.entries, q])

  const here = lib.onDeck[deck.name]
  const there = lib.onDeck[other.name]
  const count = lib.entries.length

  const pick = (e: Entry) => {
    library.load(e, deck)
    setOpen(false)
    setQ('')
  }

  return (
    <div className="dk-load" ref={box}>
      <button
        className={'dk-load-key' + (open ? ' on' : '')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={'Load a track from the library on deck ' + deck.name}
        title={count ? 'Load a track from the library on deck ' + deck.name : 'The library is empty: add music first'}
        disabled={!count}
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path d="M2 3.5h8M2 7h8M2 10.5h5M12.5 8v6M9.5 11l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="dk-load-pop" role="dialog" aria-label={'Load on deck ' + deck.name}>
          <input
            ref={field}
            type="search"
            value={q}
            placeholder={'Search ' + count + (count === 1 ? ' track' : ' tracks')}
            aria-label="Search the library"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && rows[0] && pick(rows[0])}
          />
          <ul className="dk-load-list">
            {rows.map((e) => {
              const ok = library.reachable(e)
              return (
                <li key={e.id}>
                  <button
                    className={'dk-load-row' + (e.id === here ? ' here' : '')}
                    disabled={!ok}
                    title={ok ? 'Load "' + e.title + '" on deck ' + deck.name : 'Missing: its file is not where it was'}
                    onClick={() => pick(e)}
                  >
                    <span className="dk-load-name">
                      <b>{e.title}</b>
                      {e.artist && <small>{e.artist}</small>}
                    </span>
                    {e.id === there && <em className="dk-load-on">ON {other.name}</em>}
                    {e.bpm ? <i>{Math.round(e.bpm)}</i> : <i className="src">{SOURCE[e.kind]}</i>}
                  </button>
                </li>
              )
            })}
            {!rows.length && <li className="dk-load-none">Nothing matches "{q}"</li>}
          </ul>
        </div>
      )}
    </div>
  )
}
