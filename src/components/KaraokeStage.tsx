import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { deckA, deckB, liveDeck, mixer } from '../desk'
import type { Deck, DeckState } from '../engine/deck'
import { LYRICS_LANGS, lyrics, type LyricsLang } from '../engine/lyrics'
import { mic } from '../engine/mic'
import { asked, karaoke, search, trackKey, type Click, type Line, type Size, type Song, type Version } from '../karaoke'
import { loadGuard } from '../loadguard'
import { useStore } from '../store'
import { ui } from '../ui'
import { Field, Key, Segment } from '../ui/kit'
import { Tag } from './icons'

/** Top bar: opens and closes the stage. */
export function KaraokeKey() {
  const { open } = useStore(karaoke)
  return (
    <button className="tb-mic kk-open" aria-haspopup="dialog" aria-expanded={open} aria-label="Karaoke" title="KARAOKE: the lyrics of the track, big and in time" onClick={() => karaoke.toggle()}>
      <Tag icon="karaoke">
        <span className="kk-open-name">KARAOKE</span>
      </Tag>
    </button>
  )
}

export function KaraokeStage() {
  return useStore(karaoke).open ? <Stage /> : null
}

const clock = (s: number) => Math.floor(Math.max(0, s) / 60) + ':' + String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')
const signed = (n: number, digits = 0) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(digits)

// ───────────────────────── the lines ─────────────────────────

/** What scrolls: a line to sing, or a stretch with no singing long enough to count down. */
type Item = { start: number; end: number } & ({ line: number; text: string; words?: Line['words'] } | { line: null })
const GAP = 5

function itemsOf(song: Song): Item[] {
  const out: Item[] = []
  let quiet = 0 // since when nobody sings
  song.lines.forEach((l, i) => {
    const next = song.lines[i + 1]?.time ?? Infinity
    // With no end given: about as long as the words take to sing.
    const end = Math.min(next, l.end ?? l.time + 1.5 + l.text.length * 0.09)
    if (l.time - quiet > GAP) out.push({ start: quiet, end: l.time, line: null })
    out.push({ start: l.time, end, line: i, text: l.text, words: l.words })
    quiet = end
  })
  return out
}

/** The stretch a line loops: whole bars from the beat it comes in on, so the groove holds; the line itself with no tempo. */
function barsOf(s: DeckState, start: number, end: number): [number, number] {
  if (!s.bpm || s.anchor === null) return [start, end]
  const beat = 60 / s.bpm
  const from = Math.max(0, s.anchor + Math.floor((start - s.anchor) / beat + 0.1) * beat)
  const beats = Math.max(4, Math.ceil(((end - from) / beat - 0.25) / 4) * 4)
  return [from, from + beats * beat]
}

const CLICKS: { id: Click; label: string; hint: string }[] = [
  { id: 'jump', label: 'JUMP', hint: 'The track goes to this line' },
  { id: 'loop', label: 'LOOP', hint: 'Loops this line in whole bars. Again: the loop lets go' },
  { id: 'sync', label: 'SYNC', hint: 'This line is being sung now: all the lyrics move with it' },
]

const Lines = memo(function Lines({ deck, id, song, click, size, loop, tapped }: { deck: Deck; id: string; song: Song; click: Click; size: Size; loop: DeckState['loop']; tapped: number | null }) {
  const timed = song.timing !== 'text'
  const items = useMemo<Item[]>(() => (timed ? itemsOf(song) : song.lines.map((l, i) => ({ start: NaN, end: NaN, line: i, text: l.text }))), [song.lines, timed])
  const [now, setNow] = useState(-1)
  const [free, setFree] = useState(false) // scrolled by hand: the view waits before it follows again
  const box = useRef<HTMLDivElement>(null)
  const back = useRef(0)
  const at = timed ? now : (tapped ?? -1)

  // The playhead runs the page by itself: React only hears of a new line.
  useEffect(() => {
    if (!timed) return
    let frame = 0
    let shown = -2
    let fills: { el: HTMLElement; from: number; to: number; p: number }[] = []
    let count: HTMLElement | null = null
    const run = () => {
      frame = requestAnimationFrame(run)
      const pos = deck.heardPosition() - song.offset
      let i = shown
      if (i < 0 || pos < items[i].start || pos >= (items[i + 1]?.start ?? Infinity)) {
        i = -1
        while (i + 1 < items.length && items[i + 1].start <= pos) i++
      }
      if (i !== shown) {
        for (const f of fills) f.el.style.removeProperty('--p')
        shown = i
        setNow(i)
        const item = items[i]
        const row = box.current?.children[0]?.children[i] as HTMLElement | undefined
        count = row?.querySelector('b') ?? null
        fills = !item || !row
          ? []
          : item.line === null
            ? [{ el: row, from: item.start, to: item.end, p: -1 }]
            : [...row.querySelectorAll<HTMLElement>('i')].map((el, w) => ({ el, from: item.words![w].time, to: item.words![w + 1]?.time ?? item.end, p: -1 }))
      }
      for (const f of fills) {
        const p = Math.round(Math.max(0, Math.min(1, (pos - f.from) / Math.max(0.05, f.to - f.from))) * 200) / 200
        if (p !== f.p) f.el.style.setProperty('--p', String((f.p = p)))
      }
      if (count) {
        const left = String(Math.max(1, Math.ceil((items[shown].end - pos) / (deck.get().rate || 1))))
        if (count.textContent !== left) count.textContent = left
      }
    }
    run()
    return () => cancelAnimationFrame(frame)
  }, [deck, items, song.offset, timed])

  // The line being sung stays a little above the middle.
  const first = useRef(true)
  useLayoutEffect(() => {
    const view = box.current
    const row = view?.children[0]?.children[Math.max(0, at)] as HTMLElement | undefined
    if (!view || !row || free) return
    const calm = first.current || matchMedia('(prefers-reduced-motion: reduce)').matches
    first.current = false
    view.scrollTo({ top: row.offsetTop + row.offsetHeight / 2 - view.clientHeight * 0.42, behavior: calm ? 'auto' : 'smooth' })
  }, [at, free, size, items])

  useEffect(() => () => window.clearTimeout(back.current), [])
  const byHand = () => {
    if (at < 0) return
    setFree(true)
    window.clearTimeout(back.current)
    back.current = window.setTimeout(() => setFree(false), 6000)
  }

  const press = (item: Item) => {
    if (item.line === null) return
    const start = item.start + song.offset
    if (click === 'sync') {
      karaoke.syncTo(id, item.line, deck.heardPosition())
      karaoke.setClick('jump') // once is enough: the next click must not move the lyrics
    } else if (click === 'loop') {
      const running = deck.get().loop
      const [from, to] = barsOf(deck.get(), start, item.end + song.offset)
      if (running && Math.abs(running.in - from) < 0.05) deck.loopOff()
      else deck.loopRange(from, to)
    } else deck.seek(start - 0.05)
    setFree(false)
  }
  const looped = (item: Item) => !!loop && item.line !== null && item.start + song.offset >= loop.in - 0.2 && item.start + song.offset < loop.out - 0.2

  return (
    <>
      <div className={'kk-lines kk-' + size + (timed ? '' : ' plain') + ' click-' + click} ref={box} onWheel={byHand} onTouchMove={byHand}>
        <div className="kk-roll">
          {items.map((item, i) =>
            item.line === null ? (
              <div key={i} className={'kk-gap' + (i === at ? ' now' : '')} aria-hidden="true">
                <span />
                <span />
                <span />
                <b />
              </div>
            ) : (
              <button
                key={i}
                type="button"
                className={'kk-line flat' + (i === at ? ' now' : i < at ? ' past' : '') + (item.words ? ' words' : '') + (looped(item) ? ' looped' : '')}
                aria-current={i === at || undefined}
                disabled={!timed}
                title={timed ? CLICKS.find((c) => c.id === click)!.hint : undefined}
                onClick={() => press(item)}
              >
                {item.words ? item.words.map((w, n) => <i key={n}>{w.text}</i>) : item.text}
              </button>
            ),
          )}
        </div>
      </div>
      {free && (
        <div className="kk-back">
          <Key icon="target" onClick={() => setFree(false)} title="Back to the line being sung">
            NOW
          </Key>
        </div>
      )}
    </>
  )
})

// ───────────────────────── the track's time ─────────────────────────

function Time({ deck, duration }: { deck: Deck; duration: number }) {
  const [pos, setPos] = useState(0)
  useEffect(() => {
    const tick = () => setPos(Math.floor(deck.getPosition() * 4) / 4)
    tick()
    const t = window.setInterval(tick, 250)
    return () => window.clearInterval(t)
  }, [deck])
  return (
    <div className="kk-time">
      <span>{clock(pos)}</span>
      <input
        type="range"
        className="kk-range"
        min={0}
        max={duration || 1}
        step={0.5}
        value={pos}
        disabled={!duration}
        aria-label="Position in the track"
        aria-valuetext={clock(pos)}
        style={{ '--at': duration ? pos / duration : 0 } as React.CSSProperties}
        onChange={(e) => {
          deck.seek(Number(e.target.value))
          setPos(Number(e.target.value))
        }}
      />
      <span>−{clock(duration - pos)}</span>
    </div>
  )
}

// ───────────────────────── other lyrics ─────────────────────────

const TIMING = { words: 'WORD BY WORD', lines: 'LINE BY LINE', text: 'NOT TIMED' }

/** Another version from the catalogue, or written down on this Mac. */
function Finder({ deck, s, song, close }: { deck: Deck; s: DeckState; song: Song | null; close: () => void }) {
  const guess = useMemo(() => asked(s), [s.title, s.artist])
  const [title, setTitle] = useState(guess.title)
  const [artist, setArtist] = useState(guess.artist)
  const [list, setList] = useState<Version[] | 'looking' | 'offline' | null>(null)
  const turns = useRef(0)
  const look = async (t: string, a: string) => {
    if (!t.trim()) return
    const turn = ++turns.current
    setList('looking')
    const found = await search(t.trim(), a.trim(), s.duration).catch(() => 'offline' as const)
    if (turn === turns.current) setList(found)
  }
  useEffect(() => {
    setTitle(guess.title)
    setArtist(guess.artist)
    void look(guess.title, guess.artist)
    return () => void turns.current++
  }, [guess])

  return (
    <aside className="kk-find" aria-label="Other lyrics">
      <header>
        <h3>OTHER LYRICS</h3>
        <Key size="s" onClick={close}>
          DONE
        </Key>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void look(title, artist)
        }}
      >
        <Field label="TITLE" value={title} onChange={setTitle} maxLength={120} />
        <Field label="ARTIST" value={artist} onChange={setArtist} maxLength={120} />
        <button type="submit" className="ui-key ui-key-m" disabled={!title.trim()}>
          <Tag icon="search">SEARCH</Tag>
        </button>
      </form>
      <div className="kk-found" aria-live="polite">
        {list === 'looking' && <p>Looking in the catalogue…</p>}
        {list === 'offline' && <p>The catalogue did not answer. Check the internet and search again.</p>}
        {Array.isArray(list) && !list.length && <p>Nothing with this title. Try fewer words, or no artist.</p>}
        {Array.isArray(list) &&
          list.map((v) => {
            const off = Math.round(v.duration - s.duration)
            const on = song?.version === v.id
            return (
              <button key={v.id} type="button" className={'kk-version flat' + (on ? ' on' : '')} aria-pressed={on} onClick={() => karaoke.pick(s, v)}>
                <b>{v.title}</b>
                <small>{[v.artist, v.album].filter(Boolean).join(' · ')}</small>
                <small>
                  {TIMING[v.timing]} · {Math.abs(off) <= 2 ? 'same length' : signed(off) + ' s'}
                </small>
              </button>
            )
          })}
      </div>
      <Listen deck={deck} s={s} />
      <small className="kk-credit">Lyrics from LRCLIB. Only the title and the artist are sent.</small>
    </aside>
  )
}

/** Lyrics written down by the AI of this Mac, for what the catalogue does not have. */
function Listen({ deck, s }: { deck: Deck; s: DeckState }) {
  const { listening, problem } = useStore(karaoke)
  const l = useStore(lyrics)
  const key = trackKey(s)
  if (l.model === 'none' || l.model === 'checking') return null // no engine here (browser, Windows)
  const here = !!deck.clipSource()
  const mine = listening?.key === key
  return (
    <section className="kk-listen">
      <h4>FROM THE VOICE</h4>
      {l.model === 'ready' ? (
        <>
          <div>
            <Key disabled={!here || !!listening} title={here ? 'Writes the lyrics down from what is sung' : 'Only for files on this computer'} onClick={() => void karaoke.listen(deck)}>
              {mine ? 'LISTENING ' + Math.round(listening.part * 100) + '%' : 'TRANSCRIBE'}
            </Key>
            <select value={l.lang} aria-label="Language sung" onChange={(e) => lyrics.setLang(e.target.value as LyricsLang)}>
              {LYRICS_LANGS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </div>
          <small>{problem[key] || (here ? (s.aiStems === 'ready' ? 'Read from the vocal stem' : 'Better with AI Stems ready: the voice comes alone') : 'Only for files on this computer')}</small>
        </>
      ) : (
        <>
          <div>
            <Key icon="download" disabled={l.model === 'installing'} onClick={() => void lyrics.installModel()}>
              {l.model === 'installing' ? 'DOWNLOADING ' + Math.round(l.modelProgress * 100) + '%' : 'GET THE AI · ' + l.modelSizeMb + ' MB'}
            </Key>
          </div>
          <small>{l.modelError || 'Writes down lyrics the catalogue does not have, on this Mac. Downloaded once.'}</small>
        </>
      )}
    </section>
  )
}

// ───────────────────────── the stage ─────────────────────────

function Stage() {
  const k = useStore(karaoke)
  const a = useStore(deckA)
  const b = useStore(deckB)
  useStore(mixer) // the crossfader says which one is on air
  const m = useStore(mic)
  const box = useRef<HTMLDivElement>(null)
  const [finding, setFinding] = useState(false)
  const [taps, setTaps] = useState<number[] | null>(null)
  const [full, setFull] = useState(false)
  const [idle, setIdle] = useState(false)

  const heard = useRef<Deck>(a.kind === 'none' && b.kind !== 'none' ? deckB : deckA)
  heard.current = liveDeck() ?? heard.current // stopped: the last one heard stays
  const deck = k.deck === 'air' ? heard.current : k.deck === 'A' ? deckA : deckB
  const s = deck === deckA ? a : b
  const key = trackKey(s)
  const found = k.songs[key]
  const song = typeof found === 'object' ? found : null
  const timed = !!song && song.timing !== 'text'

  // Both decks, so the next track's lyrics are here before it is mixed in.
  useEffect(() => void karaoke.find(deckA.get()), [a.title, a.artist, a.ref, a.duration])
  useEffect(() => void karaoke.find(deckB.get()), [b.title, b.artist, b.ref, b.duration])
  useEffect(() => setTaps(null), [key])
  // The lyrics go onto the voice by themselves, once the lyrics and the stems of a track are both here.
  const songA = k.songs[trackKey(a)]
  const songB = k.songs[trackKey(b)]
  useEffect(() => karaoke.sync(deckA), [songA, a.aiStems])
  useEffect(() => karaoke.sync(deckB), [songB, b.aiStems])

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    return () => before?.focus?.({ preventScroll: true })
  }, [])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || ui.get().settings || loadGuard.get().ask || document.fullscreenElement) return
      if (finding) setFinding(false)
      else karaoke.close()
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [finding])

  // Full screen: with the hand off the mouse, only the lyrics stay.
  useEffect(() => {
    const change = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])
  useEffect(() => {
    if (!full || finding || taps) return setIdle(false)
    let t = 0
    const wake = () => {
      setIdle(false)
      window.clearTimeout(t)
      t = window.setTimeout(() => setIdle(true), 3000)
    }
    wake()
    const el = box.current
    el?.addEventListener('pointermove', wake)
    el?.addEventListener('keydown', wake)
    return () => {
      window.clearTimeout(t)
      el?.removeEventListener('pointermove', wake)
      el?.removeEventListener('keydown', wake)
    }
  }, [full, finding, taps])
  const wholeScreen = () => void (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen())?.catch(() => undefined)

  const tap = () => {
    if (!taps || !song) return
    const next = [...taps, deck.heardPosition()]
    if (next.length < song.lines.length) return setTaps(next)
    karaoke.setTimes(key, next)
    setTaps(null)
  }

  const file = s.kind === 'local'
  const voices = deck.canStems
  const ai = s.aiStems === 'ready'
  const drift = song?.longer && Math.abs(song.longer) > 3 && !song.byHand && !song.offset && !song.auto ? song.longer : 0

  const syncing = k.syncing?.key === key ? k.syncing : null
  const said = syncing
    ? syncing.words === null
      ? 'AI SYNC: listening to the voice…'
      : 'AI SYNC: reading the words ' + Math.round(syncing.words * 100) + '%'
    : song?.auto
      ? 'AI SYNC: ' + (song.auto.how === 'speed' ? 'fitted to this speed' : song.auto.how === 'cut' ? 'fitted in two parts' : song.auto.by ? 'moved ' + signed(song.auto.by, 1) + ' s' : 'in time')
      : timed && k.unsure[key]
        ? 'AI SYNC is not sure of this one: press SYNC and click the line being sung'
        : ''
  const noSync = !timed
    ? 'Needs timed lyrics'
    : !file
      ? 'Needs a file on the deck'
      : s.aiStems === 'working'
        ? 'Waiting for the AI stems, ' + Math.round(s.aiProgress * 100) + '%'
        : !ai
          ? 'Needs AI Stems (Settings → Extensions)'
          : !deck.clipSource()
            ? "Only on the host's app"
            : ''

  return (
    <div className="sm-backdrop kk-backdrop" onPointerDown={(e) => e.target === e.currentTarget && karaoke.close()}>
      <div className={'kk of-' + deck.name.toLowerCase() + (idle ? ' idle' : '')} role="dialog" aria-modal="true" aria-label="Karaoke" tabIndex={-1} ref={box}>
        {s.cover && (
          <div className="kk-bg" aria-hidden="true">
            <img src={s.cover} alt="" />
          </div>
        )}
        <header className="kk-head">
          {s.cover && <img className="kk-cover" src={s.cover} alt="" />}
          <div className="kk-track">
            <h2 title={s.title}>{s.kind === 'none' ? 'Deck ' + deck.name + ' is empty' : s.title}</h2>
            <small>
              {s.artist && <span>{s.artist}</span>}
              {song && <span>{song.byHand ? 'TIMED BY YOU' : TIMING[song.timing]}</span>}
              {said && <span role="status">{said}</span>}
              {timed && !said && drift !== 0 && <span title="Another recording: press SYNC and click the line being sung">Lyrics of a version {Math.abs(drift)} s {drift > 0 ? 'longer' : 'shorter'}: SYNC them</span>}
            </small>
          </div>
          <Segment
            label="Deck shown"
            value={k.deck}
            onChange={(d) => karaoke.setDeck(d)}
            items={[
              { id: 'air', label: 'ON AIR' },
              { id: 'A', label: 'DECK A' },
              { id: 'B', label: 'DECK B' },
            ]}
          />
          <Key icon="search" on={finding} disabled={s.kind === 'none'} title={s.kind === 'none' ? 'Load a track first' : 'Another version of the lyrics'} onClick={() => setFinding(!finding)}>
            LYRICS
          </Key>
          <button className="sm-close" onClick={() => karaoke.close()} aria-label="Close" title="Close (Esc)">
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 2l8 8M10 2l-8 8" />
            </svg>
          </button>
        </header>

        <div className="kk-body">
          <div className="kk-view">
            {song ? (
              <Lines key={key + (song.version ?? song.source)} deck={deck} id={key} song={song} click={k.click} size={k.size} loop={s.loop} tapped={taps ? taps.length : null} />
            ) : (
              <div className="kk-none" role="status">
                {s.kind === 'none' ? (
                  <p>Load a track on deck {deck.name} to see its lyrics.</p>
                ) : found === 'none' ? (
                  <>
                    <p>No lyrics in the catalogue for this track.</p>
                    {!finding && (
                      <Key icon="search" onClick={() => setFinding(true)}>
                        SEARCH BY HAND
                      </Key>
                    )}
                  </>
                ) : found === 'offline' ? (
                  <>
                    <p>The lyrics catalogue did not answer.</p>
                    <Key onClick={() => void karaoke.find(s, true)}>TRY AGAIN</Key>
                  </>
                ) : (
                  <p>Looking for the lyrics…</p>
                )}
              </div>
            )}
            {song && !timed && (
              <div className="kk-tap">
                {taps ? (
                  <>
                    <button type="button" className="ui-key kk-tapkey" onClick={tap}>
                      TAP
                      <small>
                        line {taps.length + 1} of {song.lines.length}
                      </small>
                    </button>
                    <Key disabled={!taps.length} title={taps.length ? 'Takes the last tap back' : 'No tap yet'} onClick={() => setTaps(taps.slice(0, -1))}>
                      UNDO
                    </Key>
                    <Key onClick={() => setTaps(null)}>CANCEL</Key>
                    <span>{s.playing ? 'Tap as each line starts' : 'Press PLAY, then tap as each line starts'}</span>
                  </>
                ) : (
                  <>
                    <Key icon="tap" onClick={() => (deck.seek(0), setTaps([]))} title="From the start of the track, tap as each line is sung. Only once per track">
                      TIME IT BY TAPPING
                    </Key>
                    <span>These lyrics came with no times</span>
                  </>
                )}
              </div>
            )}
          </div>
          {finding && s.kind !== 'none' && <Finder deck={deck} s={s} song={song} close={() => setFinding(false)} />}
        </div>

        <footer className="kk-foot">
          <Time deck={deck} duration={s.duration} />
          <div className="kk-tools">
            <Key icon={s.playing ? 'pause' : 'play'} size="l" deck={deck === deckA ? 'a' : 'b'} on={s.playing} disabled={s.kind === 'none'} aria-label={(s.playing ? 'Pause' : 'Play') + ' deck ' + deck.name} onClick={() => deck.toggle()} />
            <div className="kk-tool">
              <span>CLICK A LINE</span>
              <Segment label="What a click on a line does" value={k.click} onChange={(c) => karaoke.setClick(c)} items={CLICKS.map((c) => ({ id: c.id, label: c.label, disabled: !timed }))} />
            </div>
            <div className="kk-tool kk-voice" title={ai ? 'The voice of the track: off to sing over it, low as a guide' : 'With AI Stems ready the voice goes out clean; until then it is only softened'}>
              <span>{ai || !voices ? 'VOICE' : s.aiStems === 'working' ? 'VOICE · STEMS ' + Math.round(s.aiProgress * 100) + '%' : 'VOICE · SOFTENED ONLY'}</span>
              <div>
                <Key on={voices && s.stems.vocal} disabled={!voices} onClick={() => deck.toggleStem('vocal')} title={voices ? 'Voice in or out' : 'Needs a file on the deck'}>
                  {s.stems.vocal ? 'ON' : 'OFF'}
                </Key>
                <input
                  type="range"
                  className="kk-range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={s.stemVol.vocal}
                  disabled={!voices || !s.stems.vocal}
                  aria-label="Voice level"
                  style={{ '--at': s.stemVol.vocal } as React.CSSProperties}
                  onChange={(e) => deck.setStemVol('vocal', Number(e.target.value))}
                  onDoubleClick={() => deck.setStemVol('vocal', 1)}
                />
              </div>
            </div>
            <div className="kk-tool">
              <span>KEY</span>
              <div>
                <Key disabled={!file} title={file ? 'A semitone down' : 'Only for files'} aria-label="Key down" onClick={() => deck.setTranspose(s.transpose - 1)}>
                  −
                </Key>
                <button className="kk-value flat" disabled={!s.transpose} title="Back to the original key" onClick={() => deck.setTranspose(0)}>
                  {signed(s.transpose) || '0'}
                </button>
                <Key disabled={!file} title={file ? 'A semitone up' : 'Only for files'} aria-label="Key up" onClick={() => deck.setTranspose(s.transpose + 1)}>
                  +
                </Key>
              </div>
            </div>
            <div className="kk-tool">
              <span>LYRICS TIMING</span>
              <div>
                <Key disabled={!timed} title={timed ? 'Lyrics 0.1 s earlier' : 'Needs timed lyrics'} aria-label="Lyrics earlier" onClick={() => karaoke.nudge(key, -0.1)}>
                  −
                </Key>
                <button className="kk-value wide flat" disabled={!song?.offset} title="Back to the original timing" onClick={() => karaoke.resetOffset(key)}>
                  {signed(song?.offset ?? 0, 1)} s
                </button>
                <Key disabled={!timed} title={timed ? 'Lyrics 0.1 s later' : 'Needs timed lyrics'} aria-label="Lyrics later" onClick={() => karaoke.nudge(key, 0.1)}>
                  +
                </Key>
                {!song?.byHand && (
                  <Key
                    icon="spark"
                    on={!!song?.auto}
                    disabled={!!noSync || !!syncing}
                    title={noSync || (song?.auto ? 'Lyrics put on the voice of this track. Click for the times they came with' : 'Listens to the voice and puts the lyrics on it')}
                    onClick={() => (song?.auto ? karaoke.unsync(key) : karaoke.sync(deck, true))}
                  >
                    AI SYNC
                  </Key>
                )}
                {song?.byHand && (
                  <Key title="Throws your taps away, to tap again" onClick={() => karaoke.clearTimes(key)}>
                    TAP AGAIN
                  </Key>
                )}
              </div>
            </div>
            <div className="kk-tool">
              <span>SIZE</span>
              <Segment
                label="Size of the lyrics"
                value={k.size}
                onChange={(z) => karaoke.setSize(z)}
                items={[
                  { id: 's', label: 'S' },
                  { id: 'm', label: 'M' },
                  { id: 'l', label: 'L' },
                ]}
              />
            </div>
            <div className="kk-end">
              <button className={'ui-key ui-key-m tb-mic' + (m.talk ? ' on' : '')} aria-pressed={m.talk} title={m.error ?? 'Opens the microphone to the floor'} onClick={() => mic.setTalk(!m.talk)}>
                <Tag icon="mic">{m.talk ? 'ON AIR' : m.error ? 'NO MIC' : 'MIC'}</Tag>
              </button>
              <Key icon="expand" onClick={wholeScreen} title={full ? 'Back to the window (Esc)' : 'Only the lyrics, on the whole screen'}>
                {full ? 'EXIT' : 'FULL SCREEN'}
              </Key>
            </div>
          </div>
        </footer>
      </div>
    </div>
  )
}
