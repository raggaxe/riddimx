import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store'
import { clock } from '../engine/clock'
import { BARS, QUANTS, ROLL_SPAN, TRACKS, instrument, type Note, type TrackId } from '../engine/instrument'
import { readSmf, writeSmf, type SmfFile } from '../engine/smf'

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const isBlack = (p: number) => [1, 3, 6, 8, 10].includes(p % 12)
const QUANT_LABEL: Record<number, string> = { 0: 'OFF', 0.25: '1/16', 0.5: '1/8' }

/**
 * Piano roll of the active track, on a canvas: `span` rows from the track's base note (24 on the JAM
 * page, 48 on the bottom panel), the whole loop across. Keys on the left play (and record with REC). Click an empty spot: a note of one grid
 * step, drag to make it longer. Drag a note to move it, drag its right edge to resize, click it to
 * delete it. The playhead and the keys held are redrawn every frame.
 */
export function PianoRoll({ span = ROLL_SPAN, keysW = 18 }: { span?: number; keysW?: number }) {
  const KEYS_W = keysW
  /** Up to `span` rows, as many whole octaves as fit at 7px or more a row (never under 24). */
  const rowsFor = (h: number) => Math.max(ROLL_SPAN, Math.min(span, Math.floor(h / 7 / 12) * 12))
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ i: number; mode: 'move' | 'len'; x0: number; y0: number; from: Note; moved: boolean; added: boolean } | null>(null)

  const geometry = () => {
    const el = canvas.current!
    const w = el.clientWidth
    const h = el.clientHeight
    const s = instrument.get()
    const t = s.tracks[s.active]
    const spec = TRACKS.find((x) => x.id === s.active)!
    const ROWS = rowsFor(h)
    const base = spec.base + t.oct * 12 - 12 * Math.floor((ROWS - ROLL_SPAN) / 24)
    const loop = t.bars * 4
    const rowH = h / ROWS
    const gridW = w - KEYS_W
    return {
      w, h, s, t, base, loop, rowH, gridW, ROWS,
      x: (beat: number) => KEYS_W + (beat / loop) * gridW,
      y: (pitch: number) => (base + ROWS - 1 - pitch) * rowH,
      beatAt: (px: number) => ((px - KEYS_W) / gridW) * loop,
      pitchAt: (py: number) => base + ROWS - 1 - Math.floor(py / rowH),
    }
  }

  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const el = canvas.current
      if (!el || !el.clientWidth) return
      const dpr = window.devicePixelRatio || 1
      if (el.width !== Math.round(el.clientWidth * dpr) || el.height !== Math.round(el.clientHeight * dpr)) {
        el.width = Math.round(el.clientWidth * dpr)
        el.height = Math.round(el.clientHeight * dpr)
      }
      const c = el.getContext('2d')!
      c.setTransform(dpr, 0, 0, dpr, 0, 0)
      const g = geometry()
      const ROWS = g.ROWS
      c.clearRect(0, 0, g.w, g.h)
      // Rows: black keys a shade darker, a line under every C.
      for (let r = 0; r < ROWS; r++) {
        const pitch = g.base + ROWS - 1 - r
        c.fillStyle = isBlack(pitch) ? '#15130f' : '#1c1a15'
        c.fillRect(KEYS_W, r * g.rowH, g.gridW, g.rowH)
        if (pitch % 12 === 0) {
          c.fillStyle = '#2c2822'
          c.fillRect(KEYS_W, (r + 1) * g.rowH - 1, g.gridW, 1)
        }
      }
      // Beats and bars; sixteenths too when there is room.
      const sixteenth = g.gridW / (g.loop * 4)
      for (let i = 0; i <= g.loop * 4; i++) {
        const bar = i % 16 === 0
        const beat = i % 4 === 0
        if (!bar && !beat && sixteenth < 7) continue
        c.fillStyle = bar ? '#4a443a' : beat ? '#2e2a24' : '#221f1a'
        c.fillRect(Math.round(g.x(i / 4)), 0, 1, g.h)
      }
      // Notes.
      g.t.notes.forEach((n) => {
        if (n.pitch < g.base || n.pitch >= g.base + ROWS) return
        const x = g.x(n.beat)
        const w = Math.max(3, Math.min(g.x(n.beat + n.length), g.x(g.loop)) - x - 1)
        c.fillStyle = `rgba(230, 224, 212, ${0.45 + 0.55 * n.vel})`
        c.fillRect(x + 0.5, g.y(n.pitch) + 1, w, Math.max(2, g.rowH - 2))
      })
      // Notes off the visible rows: a mark at the edge they are past.
      const above = g.t.notes.some((n) => n.pitch >= g.base + ROWS)
      const below = g.t.notes.some((n) => n.pitch < g.base)
      c.fillStyle = '#f7d35f'
      if (above) c.fillRect(g.w - 8, 1, 6, 2)
      if (below) c.fillRect(g.w - 8, g.h - 3, 6, 2)
      // Keys: white and black, held ones in gold, C named.
      const held = new Set(g.s.held)
      for (let r = 0; r < ROWS; r++) {
        const pitch = g.base + ROWS - 1 - r
        c.fillStyle = held.has(pitch) ? '#f7d35f' : isBlack(pitch) ? '#3a352d' : '#cfc8ba'
        c.fillRect(0, r * g.rowH + 0.5, KEYS_W - 2, g.rowH - 1)
        if (pitch % 12 === 0 && g.rowH >= 6) {
          c.fillStyle = '#1a1814'
          c.font = `600 ${KEYS_W > 20 ? 9 : 7}px ui-monospace, Menlo, monospace`
          c.textBaseline = 'middle'
          c.fillText(KEYS_W > 20 ? 'C' + (pitch / 12 - 1) : String(pitch / 12 - 1), 2, r * g.rowH + g.rowH / 2 + 0.5)
        }
      }
      // Playhead.
      const pos = instrument.position()
      if (pos !== null) {
        c.fillStyle = '#f7d35f'
        c.fillRect(Math.round(g.x(pos)), 0, 1, g.h)
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [span, keysW])

  const hit = (g: ReturnType<typeof geometry>, px: number, py: number) => {
    const notes = g.t.notes
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i]
      const x0 = g.x(n.beat)
      const x1 = Math.max(x0 + 3, g.x(Math.min(n.beat + n.length, g.loop)))
      const y0 = g.y(n.pitch)
      if (px >= x0 && px <= x1 && py >= y0 && py < y0 + g.rowH) return { i, edge: x1 - px < 5 && x1 - x0 > 8 }
    }
    return null
  }

  const keyHeld = useRef<number | null>(null)
  /** Pointer in the canvas's own pixels: the app may be zoomed, and the rect is in screen pixels. */
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const el = canvas.current!
    const r = el.getBoundingClientRect()
    return { px: ((e.clientX - r.left) * el.clientWidth) / r.width, py: ((e.clientY - r.top) * el.clientHeight) / r.height }
  }
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { px, py } = point(e)
    const g = geometry()
    const pitch = g.pitchAt(py)
    canvas.current!.setPointerCapture(e.pointerId)
    if (px < KEYS_W) {
      if (e.button !== 0) return
      keyHeld.current = pitch
      instrument.noteOn(pitch - g.t.oct * 12)
      return
    }
    const step = g.s.quant || 0.25
    const found = hit(g, px, py)
    if (found) {
      if (e.button === 2) return instrument.removeNote(found.i)
      drag.current = { i: found.i, mode: found.edge ? 'len' : 'move', x0: px, y0: py, from: g.t.notes[found.i], moved: false, added: false }
      return
    }
    if (e.button !== 0) return
    const beat = Math.floor(g.beatAt(px) / step) * step
    const note: Note = { beat, length: step, pitch, vel: 0.85 }
    const i = instrument.addNote(note)
    drag.current = { i, mode: 'len', x0: px, y0: py, from: note, moved: false, added: true }
  }
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    if (!d) return
    const { px, py } = point(e)
    if (!d.moved && Math.abs(px - d.x0) < 3 && Math.abs(py - d.y0) < 3) return
    d.moved = true
    const g = geometry()
    const step = g.s.quant || 0.25
    const db = Math.round(((px - d.x0) / g.gridW) * g.loop / step) * step
    if (d.mode === 'len') instrument.updateNote(d.i, { length: Math.max(step, d.from.length + db) })
    else instrument.updateNote(d.i, { beat: Math.max(0, d.from.beat + db), pitch: d.from.pitch + Math.round((d.y0 - py) / g.rowH) })
  }
  const up = () => {
    if (keyHeld.current !== null) {
      instrument.noteOff(keyHeld.current - instrument.get().tracks[instrument.get().active].oct * 12)
      keyHeld.current = null
    }
    const d = drag.current
    drag.current = null
    if (d && !d.moved && !d.added) instrument.removeNote(d.i)
  }

  return (
    <div className={'jam-roll' + (span > ROLL_SPAN ? ' big' : '')}>
      <canvas
        ref={canvas}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Piano roll"
        title="Keys: play. Empty spot: add a note (drag to lengthen). Note: drag to move, drag its right edge to resize, click to delete"
      />
    </div>
  )
}

/** LOOP 1–16 · QUANT · OCT − + · CLEAR of the active track (JAM page and bottom panel). */
export function LoopTools({ children }: { children?: React.ReactNode }) {
  const s = useStore(instrument)
  const t = s.tracks[s.active]
  const spec = TRACKS.find((x) => x.id === s.active)!
  const name = (p: number) => NOTE_NAMES[p % 12] + (Math.floor(p / 12) - 1)
  return (
    <div className="jam-dr-tools">
      <span className="jam-cap">LOOP</span>
      <div className="cp-seg" role="radiogroup" aria-label="Loop length in bars">
        {BARS.map((b) => (
          <button key={b} role="radio" aria-checked={t.bars === b} className={t.bars === b ? 'on' : ''} onClick={() => instrument.setBars(b)} title={`${b} bar${b > 1 ? 's' : ''}`}>
            {b}
          </button>
        ))}
      </div>
      <span className="jam-cap">QUANT</span>
      <div className="cp-seg" role="radiogroup" aria-label="Quantize">
        {QUANTS.map((q) => (
          <button key={q} role="radio" aria-checked={s.quant === q} className={s.quant === q ? 'on' : ''} onClick={() => instrument.setQuant(q)} title={q ? `Recorded and drawn notes snap to ${QUANT_LABEL[q]}` : 'Free: notes stay where they were played'}>
            {QUANT_LABEL[q]}
          </button>
        ))}
      </div>
      <span className="jam-cap">OCT</span>
      <button className="jam-key jam-inst-oct" onClick={() => instrument.setOct(t.oct - 1)} disabled={t.oct <= -3} aria-label="Octave down">
        −
      </button>
      <span className="jam-inst-octv" title={`Lowest row: ${name(spec.base + t.oct * 12)}`}>
        {t.oct > 0 ? '+' + t.oct : t.oct}
      </span>
      <button className="jam-key jam-inst-oct" onClick={() => instrument.setOct(t.oct + 1)} disabled={t.oct >= 3} aria-label="Octave up">
        +
      </button>
      <button className="jam-key jam-inst-clear" onClick={() => instrument.clear()} title={`Clear every note of ${spec.label}`}>
        CLEAR
      </button>
    </div>
  )
}

type Pick = Record<number, TrackId | ''>

/** The import list: every track × channel of the file, each sent to an instrument or left out. */
function ImportList({ file, name, onDone }: { file: SmfFile; name: string; onDone: () => void }) {
  // A first guess: parts named like an instrument go to it; otherwise bass for the lowest part.
  const guess = (): Pick => {
    const pick: Pick = {}
    const taken = new Set<TrackId>()
    file.parts.forEach((p, i) => {
      const n = p.name.toLowerCase()
      const id: TrackId | undefined = /bass/.test(n) ? 'bass' : /organ|skank|keys|piano|chord/.test(n) ? 'organ' : /lead|melod|horn|sax|trump/.test(n) ? 'lead' : undefined
      if (id && !taken.has(id) && p.channel !== 9) {
        pick[i] = id
        taken.add(id)
      } else pick[i] = ''
    })
    return pick
  }
  const [pick, setPick] = useState<Pick>(guess)
  const [tempo, setTempo] = useState(false)
  const chosen = Object.values(pick).filter(Boolean).length
  const apply = () => {
    for (const { id } of TRACKS) {
      const parts = file.parts.filter((_, i) => pick[i] === id)
      if (parts.length) instrument.setNotes(id, parts.flatMap((p) => p.notes).sort((a, b) => a.beat - b.beat))
    }
    if (tempo && file.bpm) {
      clock.setSource('INT')
      clock.setBpm(file.bpm)
    }
    onDone()
  }
  const send = (i: number, id: TrackId | '') => {
    // One part per instrument: picking it again elsewhere moves it.
    const next: Pick = { ...pick }
    if (id) for (const k of Object.keys(next)) if (next[+k] === id) next[+k] = ''
    next[i] = id
    setPick(next)
  }
  return (
    <div className="roll-import" role="dialog" aria-label={'Import ' + name}>
      <div className="roll-import-head">
        <span className="roll-import-title">{name}</span>
        <span className="roll-import-sub">Pick which part plays on which instrument. Its loop takes the notes from the start, up to 16 bars.</span>
      </div>
      <div className="roll-import-list">
        {file.parts.map((p, i) => (
          <div key={i} className="roll-import-row">
            <span className="roll-import-name">{p.name}</span>
            <span className="roll-import-meta">
              CH {p.channel + 1}
              {p.channel === 9 ? ' · DRUMS' : ''} · {p.notes.length} notes · {Math.ceil(p.notes.reduce((m, n) => Math.max(m, n.beat + n.length), 0) / 4)} bars
            </span>
            <div className="cp-seg" role="radiogroup" aria-label={`${p.name} goes to`}>
              {[{ id: '' as const, label: '—' }, ...TRACKS].map((t) => (
                <button key={t.id} role="radio" aria-checked={pick[i] === t.id} className={pick[i] === t.id ? 'on' : ''} onClick={() => send(i, t.id)}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        ))}
        {!file.parts.length && <span className="roll-import-sub">No notes in this file.</span>}
      </div>
      <div className="roll-import-foot">
        {file.bpm && (
          <button className={'jam-key' + (tempo ? ' on' : '')} onClick={() => setTempo(!tempo)} title="Set the JAM clock to the file's tempo (SYNC goes to INT)">
            FILE TEMPO {file.bpm} BPM
          </button>
        )}
        <span className="roll-import-sub">The notes of the instruments picked are replaced.</span>
        <button className="jam-key" onClick={onDone}>
          CANCEL
        </button>
        <button className="jam-key roll-import-go" disabled={!chosen} onClick={apply}>
          IMPORT
        </button>
      </div>
    </div>
  )
}

/** The bottom panel's PIANO ROLL tab: the active track's roll, large, with the loop tools and .mid import / export. */
export function RollPanel() {
  const s = useStore(instrument)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useEffect(() => setSlot(document.getElementById('tab-tools')), [])
  const picker = useRef<HTMLInputElement>(null)
  const [loaded, setLoaded] = useState<{ file: SmfFile; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const open = async (f: File | undefined) => {
    if (!f) return
    try {
      setError(null)
      setLoaded({ file: readSmf(new Uint8Array(await f.arrayBuffer())), name: f.name.replace(/\.midi?$/i, '') })
    } catch (e) {
      setError(`${f.name}: ${(e as Error).message}`)
    }
  }

  const exportMid = () => {
    const parts = TRACKS.map((t, i) => {
      const tr = s.tracks[t.id]
      const loop = tr.bars * 4
      return { name: t.label, channel: i, notes: tr.notes.filter((n) => n.beat < loop).map((n) => ({ ...n, length: Math.min(n.length, loop - n.beat) })) }
    }).filter((p) => p.notes.length)
    const bytes = writeSmf(clock.get().bpm, parts)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }))
    const d = new Date()
    link.download = `RiddimX JAM ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.mid`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }

  const empty = TRACKS.every((t) => !s.tracks[t.id].notes.length)
  return (
    <div className="roll-panel">
      {slot &&
        createPortal(
          <div className="roll-tools">
            <div className="cp-seg" role="radiogroup" aria-label="Instrument">
              {TRACKS.map((t) => (
                <button key={t.id} role="radio" aria-checked={s.active === t.id} className={s.active === t.id ? 'on' : ''} onClick={() => instrument.setActive(t.id)}>
                  {t.label}
                </button>
              ))}
            </div>
            <button className="jam-key" onClick={() => picker.current?.click()} title="Open a .mid file and pick its parts for BASS, ORGAN and LEAD">
              IMPORT .MID
            </button>
            <button className="jam-key" disabled={empty} onClick={exportMid} title="Save the three loops as a .mid file (one track each, at the JAM tempo)">
              EXPORT .MID
            </button>
            <input ref={picker} type="file" accept=".mid,.midi,audio/midi" hidden onChange={(e) => void open(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
          </div>,
          slot,
        )}
      <div className="jam roll-big">
        <PianoRoll span={48} keysW={30} />
        <LoopTools />
      </div>
      {error && (
        <div className="roll-error" role="alert">
          {error}
          <button className="jam-key" onClick={() => setError(null)}>
            OK
          </button>
        </div>
      )}
      {loaded && <ImportList file={loaded.file} name={loaded.name} onDone={() => setLoaded(null)} />}
    </div>
  )
}
