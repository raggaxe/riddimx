import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { clock } from '../engine/clock'
import { PATTERNS } from '../engine/drums'
import { session } from '../engine/session'
import { MAX_BARS, SONG_INST, song, type SongInst } from '../engine/song'
import { EnginePanel } from './EnginePanel'
import { Icon, Tag } from './icons'

const INST_LABEL: Record<SongInst, string> = { bass: 'BASS', organ: 'KEYS', lead: 'LEAD' }
const MIN_W = 4
const MAX_W = 96
/** Bars left empty after the song, so its end and the drag handle never sit on the edge. */
const TAIL = 2

/**
 * SESSION (JAM tab below): the song on one timeline across the whole tab, every bar the same width. A ruler on
 * top (press it to go there), the drum pattern of each part, then BASS, KEYS and LEAD as lanes, full where they
 * play. FIT shows the whole song; ⌘ + wheel zooms. The sessions saved open from SESSIONS ▾.
 */
export function SongPage() {
  const g = useStore(song)
  const bpm = useStore(clock).bpm
  const playing = useStore(clock).playing
  const [pick, setPick] = useState<number | null>(null)
  const [fit, setFit] = useState(true)
  const [barW, setBarW] = useState(24)
  const [boxW, setBoxW] = useState(0)
  const [sessions, setSessions] = useState<HTMLElement | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const drag = useRef<{ index: number; x: number; bars: number } | null>(null)
  const sel = pick !== null && pick < g.parts.length ? pick : null
  const p = sel !== null ? g.parts[sel] : null
  const starts = song.starts()
  const total = song.totalBars
  const secs = Math.round((total * 4 * 60) / (bpm || 120))
  const w = fit ? Math.max(MIN_W, Math.min(MAX_W, (boxW - 8) / Math.max(1, total + TAIL))) : barW

  // The width there is, for FIT.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth))
    ro.observe(el)
    setBoxW(el.clientWidth)
    return () => ro.disconnect()
  }, [g.parts.length > 0])

  // ⌘ / ⌥ + wheel: zoom around the pointer (the wheel alone scrolls across).
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (!e.metaKey && !e.altKey && !e.ctrlKey) return
      e.preventDefault()
      const x = e.clientX - el.getBoundingClientRect().left + el.scrollLeft
      const at = x / w
      const next = Math.max(MIN_W, Math.min(MAX_W, w * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))
      setFit(false)
      setBarW(next)
      requestAnimationFrame(() => (el.scrollLeft = at * next - (e.clientX - el.getBoundingClientRect().left)))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [w, g.parts.length > 0])

  // The playhead, moved every frame without re-rendering React.
  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      if (!head.current) return
      const at = song.where()
      const beats = at ?? song.cue * 4
      head.current.style.transform = `translateX(${(beats / 4) * w}px)`
      head.current.classList.toggle('live', at !== null)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [w])

  const zoom = (by: number) => {
    setFit(false)
    setBarW(Math.max(MIN_W, Math.min(MAX_W, w * by)))
  }
  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    song.seek(x / w)
  }
  // The right edge of a part: dragged, its bars follow the pointer.
  const grab = (index: number) => (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { index, x: e.clientX, bars: g.parts[index].bars }
    setPick(index)
  }
  const pull = (e: React.PointerEvent<HTMLSpanElement>) => {
    const d = drag.current
    if (!d) return
    const bars = Math.max(1, Math.min(MAX_BARS, Math.round(d.bars + (e.clientX - d.x) / w)))
    if (bars !== g.parts[d.index].bars) song.update(d.index, { bars })
  }
  const drop = () => (drag.current = null)

  // Ruler marks: every bar when there is room, else every 2, 4, 8… so the numbers never touch.
  const step = [1, 2, 4, 8, 16, 32, 64].find((n) => n * w >= 30) ?? 64
  const length = total + TAIL
  const span = length * w

  return (
    <div className="sg">
      <div className="je-tb sg-tb">
        <div className="je-grp" role="group" aria-label="Song">
          <button className={'jam-key' + (g.on ? ' on' : '')} aria-pressed={g.on} disabled={!g.parts.length || g.rec} onClick={() => song.setOn(!g.on)} title={g.parts.length ? 'PLAY SONG: the drums and the instruments follow the parts, from the playhead. Off: they loop as always' : 'Add a part first'}>
            <Tag icon="list">PLAY SONG</Tag>
          </button>
          <button className={'jam-key' + (g.loop ? ' on' : '')} aria-pressed={g.loop} onClick={() => song.setLoop(!g.loop)} title={g.loop ? 'LOOP: after the last part, back to the first' : 'No loop: the JAM stops when the last part ends'}>
            <Tag icon="loop">LOOP</Tag>
          </button>
          <button className={'jam-key sg-rec' + (g.rec ? ' on' : '')} aria-pressed={g.rec} onClick={() => song.setRec(!g.rec)} title="REC TAKE: play live (pick A–D, mute and unmute the instruments) and every bar is written as parts. Replaces the parts there are">
            <Tag icon="rec">{g.rec ? 'STOP TAKE' : 'REC TAKE'}</Tag>
          </button>
        </div>
        <span className="je-sep" />
        <div className="je-grp" role="group" aria-label="Add a part">
          <span className="jam-cap">ADD</span>
          {PATTERNS.map((id) => (
            <button key={id} className="jam-key je-sq" disabled={g.rec} onClick={() => (song.add(id, sel ?? undefined), setPick(sel !== null ? sel + 1 : g.parts.length))} title={`A part of pattern ${id}, 8 bars${sel !== null ? ', after the one picked' : ', at the end'}`}>
              {id}
            </button>
          ))}
        </div>
        <span className="je-sep" />
        <div className="je-grp" role="group" aria-label="Part picked">
          <button className="jam-key je-sq" disabled={!p || sel === 0} onClick={() => sel !== null && (song.move(sel, -1), setPick(sel - 1))} title="Move the part earlier" aria-label="Move earlier">
            ‹
          </button>
          <button className="jam-key je-sq" disabled={!p || sel === g.parts.length - 1} onClick={() => sel !== null && (song.move(sel, 1), setPick(sel + 1))} title="Move the part later" aria-label="Move later">
            ›
          </button>
          {PATTERNS.map((id) => (
            <button key={id} className={'jam-key je-sq sg-to' + (p?.pattern === id ? ' on' : '')} disabled={!p} onClick={() => sel !== null && song.update(sel, { pattern: id })} title={`The part picked plays pattern ${id}`} aria-pressed={p?.pattern === id}>
              {id}
            </button>
          ))}
          <button className="jam-key je-sq" disabled={!p} onClick={() => sel !== null && (song.duplicate(sel), setPick(sel + 1))} title="DUPLICATE: the same part again, right after" aria-label="Duplicate">
            <Icon name="duplicate" size={13} />
          </button>
          <button className="jam-key je-sq" disabled={!p} onClick={() => sel !== null && (song.remove(sel), setPick(null))} title="Delete the part" aria-label="Delete">
            <Icon name="trash" size={13} />
          </button>
        </div>
        <span className="je-sep" />
        <div className="je-grp" role="group" aria-label="Zoom">
          <button className="jam-key je-sq" disabled={!total || w <= MIN_W} onClick={() => zoom(1 / 1.4)} title="Zoom out (⌘ + wheel)" aria-label="Zoom out">
            −
          </button>
          <button className={'jam-key' + (fit ? ' on' : '')} aria-pressed={fit} disabled={!total} onClick={() => setFit(true)} title="FIT: the whole song across the tab">
            FIT
          </button>
          <button className="jam-key je-sq" disabled={!total || w >= MAX_W} onClick={() => zoom(1.4)} title="Zoom in (⌘ + wheel)" aria-label="Zoom in">
            +
          </button>
        </div>
        <span className="sg-gap" />
        {total > 0 && (
          <span className="sg-total" title="Length of the song at the JAM tempo">
            {total} BARS · {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}
          </span>
        )}
        <button className="jam-key" disabled={!g.parts.length || g.rec} onClick={() => (song.clear(), setPick(null))} title="Clear every part">
          <Tag icon="close">CLEAR</Tag>
        </button>
        <button className={'jam-key' + (sessions ? ' on' : '')} aria-expanded={!!sessions} onClick={(e) => setSessions(sessions ? null : e.currentTarget)} title="The sessions saved: SAVE, OPEN, EXPORT, IMPORT">
          <Tag icon="folder">SESSIONS ▾</Tag>
        </button>
      </div>
      {g.parts.length ? (
        <div className="sg-lanes">
          <div className="sg-heads" aria-hidden="true">
            <span />
            <span>DRUMS</span>
            {SONG_INST.map((k) => (
              <span key={k}>{INST_LABEL[k]}</span>
            ))}
          </div>
          <div className="sg-scroll" ref={scroller}>
            <div className="sg-track" style={{ width: span, '--bw': w + 'px' } as React.CSSProperties}>
              <div className="sg-ruler" onPointerDown={seek} title="Press to go there (playing: from the next bar; stopped: PLAY starts there)">
                {Array.from({ length: Math.ceil(length / step) }, (_, k) => (
                  <span key={k} style={{ left: k * step * w }}>
                    {k * step + 1}
                  </span>
                ))}
              </div>
              <div className="sg-row sg-drums">
                {g.parts.map((part, i) => (
                  <div key={part.id} className={'sg-part' + (sel === i ? ' sel' : '') + (g.now === i && playing && (g.on || g.rec) ? ' now' : '')} style={{ left: starts[i] * w, width: part.bars * w }}>
                    <button className="sg-pat" onClick={() => setPick(sel === i ? null : i)} title={`Part ${i + 1}: pattern ${part.pattern}, ${part.bars} bar${part.bars > 1 ? 's' : ''} (bars ${starts[i] + 1}–${starts[i] + part.bars}). Press to pick it; drag its right edge for more or fewer bars`} aria-pressed={sel === i}>
                      <b>{part.pattern}</b>
                      {part.bars * w >= 34 && <small>{part.bars}</small>}
                    </button>
                    {!g.rec && <span className="sg-edge" onPointerDown={grab(i)} onPointerMove={pull} onPointerUp={drop} onPointerCancel={drop} aria-hidden="true" />}
                  </div>
                ))}
              </div>
              {SONG_INST.map((k) => (
                <div key={k} className="sg-row">
                  {g.parts.map((part, i) => {
                    const on = part.plays[k]
                    const prev = i > 0 && g.parts[i - 1].plays[k]
                    const next = i < g.parts.length - 1 && g.parts[i + 1].plays[k]
                    return (
                      <button
                        key={part.id}
                        className={'sg-cell' + (on ? ' in' : '') + (on && prev ? ' joinl' : '') + (on && next ? ' joinr' : '')}
                        style={{ left: starts[i] * w, width: part.bars * w }}
                        aria-pressed={on}
                        onClick={() => song.toggle(i, k)}
                        title={`${INST_LABEL[k]} ${on ? 'plays' : 'is out'} in part ${i + 1}: press to ${on ? 'take it out' : 'bring it in'}`}
                        aria-label={`${INST_LABEL[k]} in part ${i + 1}`}
                      />
                    )
                  })}
                </div>
              ))}
              {Array.from({ length: Math.ceil(length / 4) }, (_, k) => (
                <i key={k} className="sg-grid" style={{ left: k * 4 * w }} aria-hidden="true" />
              ))}
              <div className="sg-head" ref={head} aria-hidden="true" />
            </div>
          </div>
        </div>
      ) : (
        <div className="sg-empty">
          {g.rec ? 'Recording the take: play the drums, pick A–D and mute or unmute the instruments. Every bar is written here.' : 'No parts yet. ADD A–D to lay out the song, or REC TAKE and play it live.'}
        </div>
      )}
      {sessions && (
        <EnginePanel anchor={sessions} title="SESSIONS" onClose={() => setSessions(null)} width={420} id="jam_sessions">
          <div className="jam sg-ses">
            <SessionPage />
          </div>
        </EnginePanel>
      )}
    </div>
  )
}

const when = (iso: string) => {
  const d = new Date(iso)
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

const download = (name: string, bytes: Uint8Array<ArrayBuffer>) => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

/** SESSION: save the whole JAM by name (or as a template), open, export and import `.riddimx`. */

function SessionPage() {
  const s = useStore(session)
  const [name, setName] = useState('')
  const [template, setTemplate] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const exportOne = async (id: string) => {
    const f = await session.exportFile(id)
    if (f) download(f.name, f.bytes)
  }
  const current = s.list.find((m) => m.id === s.current)
  return (
    <div className="jam-ses">
      <div className="jam-ses-row">
        <input
          className="jam-ses-name"
          value={name}
          placeholder={current?.name ?? 'Session name'}
          maxLength={48}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void session.save(name || current?.name || '', template).then((id) => id && setName(''))}
          aria-label="Session name"
        />
        <button className={'jam-key' + (template ? ' on' : '')} onClick={() => setTemplate(!template)} title="Save it as a template: a starting point to open again and again" aria-pressed={template}>
          <Tag icon="template">TEMPLATE</Tag>
        </button>
        <button className="jam-key" disabled={s.busy} onClick={() => void session.save(name || current?.name || '', template).then((id) => id && setName(''))} title="Save the whole JAM: clock, strips, drums, instruments, input, effects and the loops">
          <Tag icon="save">SAVE</Tag>
        </button>
        <button className="jam-key" disabled={s.busy} onClick={() => void exportOne('now')} title="Export the JAM as it is now as a .riddimx file (to take to another computer)">
          <Tag icon="upload">EXPORT</Tag>
        </button>
        <button className="jam-key" disabled={s.busy} onClick={() => picker.current?.click()} title="Import a .riddimx file">
          <Tag icon="download">IMPORT</Tag>
        </button>
        <input ref={picker} type="file" accept=".riddimx,application/zip" hidden onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void session.importFile(f)
          }} />
      </div>
      {s.recover && (
        <div className="jam-ses-recover" role="alert">
          <span>RiddimX closed without saving the JAM. Its last state was kept{s.lastSaved ? ` (${when(s.lastSaved)})` : ''}.</span>
          <button className="jam-key" onClick={() => void session.open('last')}>
            <Tag icon="open">REOPEN</Tag>
          </button>
          <button className="jam-key" onClick={() => session.dismissRecover()}>
            <Tag icon="close">DISMISS</Tag>
          </button>
        </div>
      )}
      {s.error && (
        <div className="jam-ses-recover" role="alert" onClick={() => session.dismissError()}>
          <span>{s.error}</span>
        </div>
      )}
      <div className="jam-ses-list" role="list">
        {s.list.map((m) => (
          <div key={m.id} className={'jam-ses-item' + (m.id === s.current ? ' current' : '')} role="listitem">
            <span className="jam-ses-title">
              {m.name}
              {m.template && <span className="jam-ses-tag">{m.factory ? 'FACTORY' : 'TEMPLATE'}</span>}
              {m.hasLoop && <span className="jam-ses-tag">LOOP</span>}
            </span>
            <span className="jam-ses-date">{m.factory ? '' : when(m.saved)}</span>
            <button className="jam-key" disabled={s.busy} onClick={() => void session.open(m.id)} title={m.template ? 'Start from this template' : 'Open: the JAM becomes this session'}>
              <Tag icon="open">OPEN</Tag>
            </button>
            <button className="jam-key jam-ses-icon" disabled={s.busy} onClick={() => void exportOne(m.id)} title="Export as .riddimx" aria-label={`Export ${m.name}`}>
              <Icon name="upload" />
            </button>
            <button className="jam-key jam-ses-icon" disabled={m.factory} onClick={() => void session.remove(m.id)} title="Delete this session" aria-label={`Delete ${m.name}`}>
              <Icon name="trash" />
            </button>
          </div>
        ))}
      </div>
      <div className="jam-ses-foot">
        <span className="jam-cap">{s.lastSaved ? `AUTOSAVED ${when(s.lastSaved)}` : 'AUTOSAVE ON'}</span>
        <button className="jam-key" disabled={!s.lastSaved || s.busy} onClick={() => void session.open('last')} title="Open the JAM as it was last autosaved">
          <Tag icon="history">LAST</Tag>
        </button>
      </div>
    </div>
  )
}
