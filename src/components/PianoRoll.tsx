import { useEffect, useRef, useState } from 'react'
import { clamp, useStore } from '../store'
import { clock } from '../engine/clock'
import { BARS, QUANTS, ROLL_SPAN, TRACKS, instrument, type Note, type TrackId } from '../engine/instrument'
import type { SmfFile } from '../engine/smf'
import { jamEdit, MAX_ZOOM_Y } from './jamEdit'

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const isBlack = (p: number) => [1, 3, 6, 8, 10].includes(p % 12)
export const QUANT_LABEL: Record<number, string> = { 0: 'OFF', 0.125: '1/32', 0.25: '1/16', 0.5: '1/8', 1: '1/4' }
export const QUANT_TIP = (q: number) => (q ? `Quantize: notes you play (keys, MIDI controller) snap to the nearest ${QUANT_LABEL[q]}` : 'Quantize off: played notes stay exactly where you played them')

/** The grid the roll shows and snaps drawing to: GRID, else QUANT, else 1/16. */
const gridOf = (quant: number): number => jamEdit.get().grid || quant || 0.25

/** ⌘C ⌘V ⌘D ⌘Z ⌘A, Delete and Esc on a roll. True when the key was used. */
export function rollKeys(e: React.KeyboardEvent): boolean {
  const cmd = e.metaKey || e.ctrlKey
  const k = e.key.toLowerCase()
  if (cmd && !e.altKey && !e.shiftKey && k === 'c') jamEdit.copy()
  else if (cmd && !e.altKey && !e.shiftKey && k === 'v') jamEdit.paste()
  else if (cmd && !e.altKey && !e.shiftKey && k === 'd') jamEdit.duplicate()
  else if (cmd && !e.altKey && !e.shiftKey && k === 'z') jamEdit.undo()
  else if (cmd && !e.altKey && !e.shiftKey && k === 'a') jamEdit.selectAll()
  else if (!cmd && (e.key === 'Delete' || e.key === 'Backspace')) jamEdit.remove()
  else if (!cmd && e.key === 'Escape' && jamEdit.marked().length) jamEdit.mark([])
  else return false
  e.preventDefault()
  e.stopPropagation()
  return true
}

/** How hard a note plays, as colour: light yellow (soft), amber, orange-red (hard). */
const RAMP: [number, [number, number, number]][] = [
  [0.2, [255, 233, 166]],
  [0.6, [255, 184, 58]],
  [1, [255, 90, 54]],
]
const velColor = (vel: number): string => {
  if (vel <= RAMP[0][0]) return `rgb(${RAMP[0][1].join(',')})`
  for (let i = 1; i < RAMP.length; i++) {
    const [t1, c1] = RAMP[i]
    if (vel <= t1) {
      const [t0, c0] = RAMP[i - 1]
      const k = (vel - t0) / (t1 - t0)
      return `rgb(${c0.map((x, j) => Math.round(x + (c1[j] - x) * k)).join(',')})`
    }
  }
  return `rgb(${RAMP[RAMP.length - 1][1].join(',')})`
}

const STEP_MIN = 1 / 16
const EDGE = 8 // px from a note's right end that take its length
const SEL = '#f7d35f'

interface Drag {
  mode: 'move' | 'len' | 'box'
  x0: number
  y0: number
  /** The notes as the drag began, and the ones that follow it. */
  base: Note[]
  sel: Set<Note>
  from: Note | null
  moved: boolean
  /** A note drawn by this very press: its UNDO step is already taken. */
  added: boolean
  /** SHIFT on a box: what was marked before stays. */
  keep: Note[]
}

/**
 * Piano roll of the active track, on a canvas. Keys on the left play (and record with REC). Press an empty
 * spot: a note of one grid step, drag to make it longer. A note: press to mark it (SHIFT adds), drag to
 * move the marked ones, drag its right end to resize them, double-click or right-click to delete.
 *
 * `big` is the JAM editor's roll: SELECT marks a region by dragging and places PASTE, a velocity lane sits
 * under it, and it zooms and scrolls both ways (ZOOM keys, ⌘ or ⌥ with the wheel, two fingers to move).
 */
export function PianoRoll({ span = ROLL_SPAN, keysW = 18, big = false }: { span?: number; keysW?: number; big?: boolean }) {
  const KEYS_W = keysW
  /** Up to `span` rows, as many whole octaves as fit at 7px or more a row (never under 24). */
  const rowsFor = (h: number) => Math.max(ROLL_SPAN, Math.min(span, Math.floor(h / 7 / 12) * 12))
  const canvas = useRef<HTMLCanvasElement>(null)
  const velCanvas = useRef<HTMLCanvasElement>(null)
  const thumbX = useRef<HTMLDivElement>(null)
  const thumbY = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const box = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  /** Where the big roll sits at zoom 1: the middle of the notes, found again on a new track, octave or FIT. */
  const home = useRef({ key: '', center: 0 })

  const geometry = () => {
    const el = canvas.current!
    const w = el.clientWidth
    const h = el.clientHeight
    const s = instrument.get()
    const t = s.tracks[s.active]
    const spec = TRACKS.find((x) => x.id === s.active)!
    const loop = t.bars * 4
    const gridW = w - KEYS_W
    const { view, homeId } = jamEdit.get()
    let rowH: number
    let bottom: number // the pitch at the bottom edge (may be between two rows when zoomed or scrolled)
    let zx = 1
    let sx = 0
    let ROWS: number
    // Both rolls open on the middle of the notes (the lowest rows of the octave when there are none) and share
    // the scroll, found again on a new track, octave or FIT.
    const key = `${s.active} ${t.oct} ${homeId}`
    if (home.current.key !== key) {
      const low = Math.min(...t.notes.map((n) => n.pitch))
      const high = Math.max(...t.notes.map((n) => n.pitch))
      home.current = { key, center: t.notes.length ? Math.round((low + high + 1) / 2) : spec.base + t.oct * 12 + 12 }
    }
    if (big) {
      const R = clamp(Math.floor(h / 9), 14, 36)
      rowH = (h / R) * view.zy
      ROWS = h / rowH
      bottom = clamp(home.current.center + view.sy - ROWS / 2, 0, 128 - ROWS)
      zx = clamp(view.zx, 1, loop)
      sx = clamp(view.sx, 0, loop - loop / zx)
    } else {
      ROWS = rowsFor(h)
      bottom = clamp(home.current.center + view.sy - ROWS / 2, 0, 128 - ROWS)
      rowH = h / ROWS
    }
    const shown = loop / zx
    return {
      w, h, s, t, loop, rowH, gridW, ROWS, bottom, sx, shown,
      x: (beat: number) => KEYS_W + ((beat - sx) / shown) * gridW,
      y: (pitch: number) => h - (pitch - bottom + 1) * rowH,
      beatAt: (px: number) => sx + ((px - KEYS_W) / gridW) * shown,
      pitchAt: (py: number) => Math.floor(bottom + (h - py) / rowH),
    }
  }
  type G = ReturnType<typeof geometry>

  /** A canvas sized to its box at the screen's density, cleared; null while it has no size. */
  const context = (el: HTMLCanvasElement | null) => {
    if (!el || !el.clientWidth) return null
    const dpr = window.devicePixelRatio || 1
    if (el.width !== Math.round(el.clientWidth * dpr) || el.height !== Math.round(el.clientHeight * dpr)) {
      el.width = Math.round(el.clientWidth * dpr)
      el.height = Math.round(el.clientHeight * dpr)
    }
    const c = el.getContext('2d')!
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.clearRect(0, 0, el.clientWidth, el.clientHeight)
    return c
  }

  /** Beats and bars; the grid's own lines too when there is room. */
  const lines = (c: CanvasRenderingContext2D, g: G, height: number) => {
    const unit = gridOf(g.s.quant)
    const per = g.gridW / (g.shown / unit)
    for (let i = Math.floor(g.sx / unit); i <= Math.ceil((g.sx + g.shown) / unit); i++) {
      const at = i * unit
      const bar = at % 4 === 0
      const beat = at % 1 === 0
      if (!bar && !beat && per < 7) continue
      const x = Math.round(g.x(at))
      if (x < KEYS_W) continue
      c.fillStyle = bar ? '#4a443a' : beat ? '#2e2a24' : '#221f1a'
      c.fillRect(x, 0, 1, height)
    }
  }

  const tag = (c: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, width: number) => {
    c.font = '800 9px -apple-system, BlinkMacSystemFont, sans-serif'
    c.textBaseline = 'middle'
    const w = c.measureText(text).width + 12
    const left = clamp(x, KEYS_W + 1, width - w - 1)
    const top = Math.max(1, y)
    c.fillStyle = fill
    c.beginPath()
    c.roundRect(left, top, w, 14, 4)
    c.fill()
    c.fillStyle = '#17150f'
    c.fillText(text, left + 6, top + 7.5)
  }

  const drawRoll = (g: G) => {
    const c = context(canvas.current)
    if (!c) return
    const edit = jamEdit.get()
    const first = Math.floor(g.bottom)
    const last = Math.min(127, Math.ceil(g.bottom + g.ROWS))
    // Rows: black keys a shade darker, a line under every C.
    for (let pitch = first; pitch <= last; pitch++) {
      c.fillStyle = isBlack(pitch) ? '#15130f' : '#1c1a15'
      c.fillRect(KEYS_W, g.y(pitch), g.gridW, g.rowH + 0.5)
      if (pitch % 12 === 0) {
        c.fillStyle = '#2c2822'
        c.fillRect(KEYS_W, g.y(pitch) + g.rowH - 1, g.gridW, 1)
      }
    }
    lines(c, g, g.h)
    c.save()
    c.beginPath()
    c.rect(KEYS_W, 0, g.gridW, g.h)
    c.clip()
    const rect = (n: { beat: number; length: number; pitch: number }) => {
      const x = g.x(n.beat)
      return { x: x + 0.5, y: g.y(n.pitch) + 1, w: Math.max(3, g.x(Math.min(n.beat + n.length, g.loop)) - x - 1), h: Math.max(2, g.rowH - 2) }
    }
    for (const n of g.t.notes) {
      const r = rect(n)
      const on = edit.notes.has(n)
      c.fillStyle = velColor(n.vel)
      c.fillRect(r.x, r.y, r.w, r.h)
      if (on) {
        c.strokeStyle = '#fff'
        c.lineWidth = 2
        c.strokeRect(r.x, r.y, r.w, r.h)
        // the grip of its length
        if (r.w > 12 && r.h >= 5) {
          c.fillStyle = '#3a2f08'
          c.fillRect(r.x + r.w - 6, r.y + 2, 1.5, r.h - 4)
          c.fillRect(r.x + r.w - 3, r.y + 2, 1.5, r.h - 4)
        }
      }
    }
    if (big) {
      // Where PASTE drops the copy.
      const at = edit.cursor
      if (at !== null) {
        c.fillStyle = '#f3ecdc'
        c.fillRect(Math.round(g.x(at)) - 1, 0, 2, g.h)
        if (edit.clip) {
          c.setLineDash([3, 2])
          c.strokeStyle = '#f3ecdc'
          c.fillStyle = 'rgba(247, 211, 95, 0.14)'
          for (const n of edit.clip.notes) {
            const r = rect({ ...n, beat: n.beat + at })
            c.fillRect(r.x, r.y, r.w, r.h)
            c.strokeRect(r.x, r.y, r.w, r.h)
          }
          c.setLineDash([])
        }
      }
      if (box.current) {
        const { x0, y0, x1, y1 } = box.current
        c.fillStyle = 'rgba(247, 211, 95, 0.13)'
        c.strokeStyle = SEL
        c.lineWidth = 1.5
        c.beginPath()
        c.roundRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0), 4)
        c.fill()
        c.stroke()
      }
      const sel = g.t.notes.filter((n) => edit.notes.has(n))
      if (edit.tool === 'select' && sel.length > 1 && sel.some((n) => n.beat < g.sx + g.shown && n.beat + n.length > g.sx)) {
        const from = Math.min(...sel.map((n) => n.beat))
        const top = Math.max(...sel.map((n) => n.pitch))
        tag(c, `${sel.length} NOTES · BAR ${Math.floor(from / 4) + 1}`, g.x(from), g.y(top) - 16, SEL, g.w)
      }
      if (at !== null && edit.clip) {
        const top = Math.max(...edit.clip.notes.map((n) => n.pitch))
        tag(c, `PASTE HERE · BAR ${Math.floor(at / 4) + 1}`, g.x(at) + 4, g.y(top) - 16, '#f3ecdc', g.w)
      }
      for (let bar = Math.floor(g.sx / 4); bar * 4 < g.sx + g.shown; bar++) {
        const x = g.x(bar * 4)
        if (x < KEYS_W) continue
        c.fillStyle = '#8d8574'
        c.font = '700 9px -apple-system, BlinkMacSystemFont, sans-serif'
        c.textBaseline = 'top'
        c.fillText('BAR ' + (bar + 1), x + 4, 2)
      }
    }
    c.restore()
    // Notes off the visible rows: a mark at the edge they are past.
    const above = g.t.notes.some((n) => n.pitch >= g.bottom + g.ROWS - 0.5)
    const below = g.t.notes.some((n) => n.pitch < g.bottom - 0.5)
    c.fillStyle = SEL
    if (above) {
      c.beginPath()
      c.moveTo(g.w - 15, 7)
      c.lineTo(g.w - 10, 1)
      c.lineTo(g.w - 5, 7)
      c.fill()
    }
    if (below) {
      c.beginPath()
      c.moveTo(g.w - 15, g.h - 8)
      c.lineTo(g.w - 10, g.h - 2)
      c.lineTo(g.w - 5, g.h - 8)
      c.fill()
    }
    // Keys: white and black, held ones in gold, C named.
    const held = new Set(g.s.held)
    for (let pitch = first; pitch <= last; pitch++) {
      const y = g.y(pitch)
      c.fillStyle = held.has(pitch) ? SEL : isBlack(pitch) ? '#3a352d' : '#cfc8ba'
      c.fillRect(0, y + 0.5, KEYS_W - 2, g.rowH - 1)
      if (pitch % 12 === 0 && g.rowH >= 6) {
        c.fillStyle = '#1a1814'
        c.font = `600 ${KEYS_W > 20 ? 9 : 7}px ui-monospace, Menlo, monospace`
        c.textBaseline = 'middle'
        c.fillText(KEYS_W > 20 ? 'C' + (pitch / 12 - 1) : String(pitch / 12 - 1), 2, y + g.rowH / 2 + 0.5)
      }
    }
    // Playhead.
    const pos = instrument.position()
    if (pos !== null && g.x(pos) >= KEYS_W) {
      c.fillStyle = SEL
      c.fillRect(Math.round(g.x(pos)), 0, 1, g.h)
    }
  }

  // ── velocity lane ──
  const velDrag = useRef<{ x: number; group: boolean; start: number; base: Note[]; sel: Set<Note>; saved: boolean; readout: { x: number; vel: number } } | null>(null)

  const drawVelocity = (g: G) => {
    const el = velCanvas.current
    const c = context(el)
    if (!c || !el) return
    const H = el.clientHeight
    lines(c, g, H)
    const marked = jamEdit.get().notes
    for (const n of g.t.notes) {
      const x = Math.round(g.x(n.beat)) + 3
      if (x < KEYS_W || x > g.w) continue
      const y = H - 2 - n.vel * (H - 8)
      c.fillStyle = velColor(n.vel)
      c.globalAlpha = marked.has(n) ? 1 : 0.7
      c.fillRect(x - 1, y, 2, H - y)
      c.globalAlpha = 1
      c.beginPath()
      c.arc(x, y, 3.5, 0, Math.PI * 2)
      c.fill()
      if (marked.has(n)) {
        c.strokeStyle = '#fff'
        c.lineWidth = 1.5
        c.stroke()
      }
    }
    c.fillStyle = '#e3dccd'
    c.font = '700 9px -apple-system, BlinkMacSystemFont, sans-serif'
    c.textBaseline = 'middle'
    if (KEYS_W >= 30) c.fillText('VEL', (KEYS_W - 20) / 2, H / 2)
    const r = velDrag.current?.readout
    if (r) tag(c, 'VEL ' + Math.round(r.vel * 127), r.x + 8, 1, SEL, g.w)
  }

  useEffect(() => {
    let raf = 0
    let seen = false
    const draw = () => {
      raf = requestAnimationFrame(draw)
      if (!canvas.current || !canvas.current.clientWidth) return
      let g = geometry()
      {
        const ty = thumbY.current
        if (ty) {
          ty.style.top = ((128 - g.bottom - g.ROWS) / 128) * 100 + '%'
          ty.style.height = (g.ROWS / 128) * 100 + '%'
        }
      }
      if (big) {
        // Zoomed in, the view follows the playhead as it walks out of it.
        const pos = instrument.position()
        const visible = pos !== null && pos >= g.sx && pos < g.sx + g.shown
        if (seen && !visible && pos !== null && !drag.current) {
          jamEdit.setView({ sx: Math.floor(pos / g.shown) * g.shown })
          g = geometry()
        }
        seen = pos !== null && pos >= g.sx && pos < g.sx + g.shown
        const tx = thumbX.current
        if (tx) {
          tx.style.left = (g.sx / g.loop) * 100 + '%'
          tx.style.width = (g.shown / g.loop) * 100 + '%'
        }
      }
      drawRoll(g)
      drawVelocity(g)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [span, keysW, big])

  // Two fingers move the view; a pinch (or ⌘ with the wheel) zooms across on the notes and up and down on the
  // keys; ⌥ with the wheel zooms up and down. Zoom is about the pointer. The small roll only scrolls up and down.
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const g = geometry()
      const r = el.getBoundingClientRect()
      const px = ((e.clientX - r.left) * el.clientWidth) / r.width
      const py = ((e.clientY - r.top) * el.clientHeight) / r.height
      const factor = clamp(Math.exp(-e.deltaY * 0.01), 0.8, 1.25)
      const pinch = e.ctrlKey || e.metaKey
      if (big && pinch && px >= KEYS_W && !e.altKey) {
        const zx = clamp((g.loop / g.shown) * factor, 1, g.loop)
        jamEdit.setView({ zx, sx: g.beatAt(px) - ((px - KEYS_W) / g.gridW) * (g.loop / zx) })
      } else if (big && (pinch || e.altKey)) {
        const { view } = jamEdit.get()
        const zy = clamp(view.zy * factor, 1, MAX_ZOOM_Y)
        const rowH = (g.rowH / view.zy) * zy
        const rows = g.h / rowH
        const pitch = g.bottom + (g.h - py) / g.rowH
        jamEdit.setView({ zy, sy: pitch - (g.h - py) / rowH + rows / 2 - home.current.center })
      } else if (!pinch) {
        const dx = big ? (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) : 0
        const dy = big && e.shiftKey && !e.deltaX ? 0 : e.deltaY
        const bottom = clamp(g.bottom - dy / g.rowH, 0, 128 - g.ROWS)
        jamEdit.setView({ sx: g.sx + (dx / g.gridW) * g.shown, sy: bottom + g.ROWS / 2 - home.current.center })
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [big, keysW])

  /** Dragging a scroll thumb. */
  const scroll = (axis: 'x' | 'y') => (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const r = el.parentElement!.getBoundingClientRect()
    const g = geometry()
    const from = axis === 'x' ? e.clientX : e.clientY
    const start = axis === 'x' ? g.sx : g.bottom
    el.onpointermove = (m) => {
      if (axis === 'x') jamEdit.setView({ sx: start + ((m.clientX - from) / r.width) * g.loop })
      else jamEdit.setView({ sy: clamp(start - ((m.clientY - from) / r.height) * 128, 0, 128 - g.ROWS) + g.ROWS / 2 - home.current.center })
    }
    el.onpointerup = el.onpointercancel = () => {
      el.onpointermove = null
    }
  }

  const hit = (g: G, px: number, py: number) => {
    const notes = g.t.notes
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i]
      const x0 = g.x(n.beat)
      const x1 = Math.max(x0 + 3, g.x(Math.min(n.beat + n.length, g.loop)))
      const y0 = g.y(n.pitch)
      if (px >= x0 && px <= x1 && py >= y0 && py < y0 + g.rowH) return { note: n, edge: x1 - px < Math.min(EDGE, (x1 - x0) / 3) }
    }
    return null
  }

  const keyHeld = useRef<number | null>(null)
  /** Pointer in the canvas's own pixels: the app may be zoomed, and the rect is in screen pixels. */
  const point = (e: { currentTarget: HTMLCanvasElement; clientX: number; clientY: number }) => {
    const el = e.currentTarget
    const r = el.getBoundingClientRect()
    return { px: ((e.clientX - r.left) * el.clientWidth) / r.width, py: ((e.clientY - r.top) * el.clientHeight) / r.height }
  }
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { px, py } = point(e)
    const g = geometry()
    const pitch = g.pitchAt(py)
    e.currentTarget.setPointerCapture(e.pointerId)
    if (px < KEYS_W) {
      if (e.button !== 0) return
      keyHeld.current = pitch
      instrument.noteOn(pitch - g.t.oct * 12)
      return
    }
    const step = gridOf(g.s.quant)
    const found = hit(g, px, py)
    const start = { x0: px, y0: py, base: g.t.notes, moved: false, added: false, keep: [] as Note[] }
    if (found) {
      if (e.button === 2) return jamEdit.remove([found.note])
      const marked = jamEdit.marked()
      if (e.shiftKey) {
        jamEdit.mark(marked.includes(found.note) ? marked.filter((n) => n !== found.note) : [...marked, found.note])
        return
      }
      const sel = marked.includes(found.note) ? marked : [found.note]
      jamEdit.mark(sel)
      drag.current = { ...start, mode: found.edge ? 'len' : 'move', sel: new Set(sel), from: found.note }
      return
    }
    if (e.button !== 0) return
    const at = Math.max(0, Math.floor(g.beatAt(px) / step) * step)
    if (at >= g.loop) return
    if (big && jamEdit.get().tool === 'select') {
      const keep = e.shiftKey ? jamEdit.marked() : []
      jamEdit.mark(keep)
      drag.current = { ...start, mode: 'box', sel: new Set(), from: null, keep }
      return
    }
    const note: Note = { beat: at, length: step, pitch, vel: 0.85 }
    instrument.checkpoint()
    instrument.addNote(note)
    jamEdit.mark([note])
    drag.current = { ...start, mode: 'len', base: instrument.get().tracks[instrument.get().active].notes, sel: new Set([note]), from: note, added: true }
  }
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { px, py } = point(e)
    const d = drag.current
    if (!d) {
      const g = geometry()
      const found = px >= KEYS_W ? hit(g, px, py) : null
      e.currentTarget.style.cursor = found ? (found.edge ? 'ew-resize' : 'grab') : big && jamEdit.get().tool === 'select' ? 'default' : 'crosshair'
      return
    }
    if (!d.moved && Math.abs(px - d.x0) < 3 && Math.abs(py - d.y0) < 3) return
    const g = geometry()
    if (d.mode === 'box') {
      d.moved = true
      box.current = { x0: d.x0, y0: d.y0, x1: px, y1: py }
      const beats = [g.beatAt(Math.min(d.x0, px)), g.beatAt(Math.max(d.x0, px))]
      const pitches = [g.pitchAt(Math.max(d.y0, py)), g.pitchAt(Math.min(d.y0, py))]
      const inside = g.t.notes.filter((n) => n.beat < beats[1] && n.beat + n.length > beats[0] && n.pitch >= pitches[0] && n.pitch <= pitches[1])
      jamEdit.mark([...d.keep, ...inside])
      return
    }
    if (!d.moved && !d.added) instrument.checkpoint()
    d.moved = true
    const step = gridOf(g.s.quant)
    let db = Math.round((((px - d.x0) / g.gridW) * g.shown) / step) * step
    let dp = d.mode === 'move' ? Math.round((d.y0 - py) / g.rowH) : 0
    if (d.mode === 'move') {
      // the marked notes move as one: none leaves the loop or the keyboard
      const sel = [...d.sel]
      db = clamp(db, -Math.min(...sel.map((n) => n.beat)), g.loop - STEP_MIN - Math.max(...sel.map((n) => n.beat)))
      dp = clamp(dp, -Math.min(...sel.map((n) => n.pitch)), 127 - Math.max(...sel.map((n) => n.pitch)))
    }
    const out = instrument.replaceNotes(
      d.base.map((n) => {
        if (!d.sel.has(n)) return n
        return d.mode === 'len' ? { ...n, length: Math.max(Math.min(step, n.length), n.length + db) } : { ...n, beat: n.beat + db, pitch: n.pitch + dp }
      }),
    )
    jamEdit.mark(out.filter((_, i) => d.sel.has(d.base[i])))
  }
  const up = () => {
    if (keyHeld.current !== null) {
      instrument.noteOff(keyHeld.current - instrument.get().tracks[instrument.get().active].oct * 12)
      keyHeld.current = null
    }
    const d = drag.current
    drag.current = null
    box.current = null
    // SELECT, a press that did not drag: PASTE goes there.
    if (d && d.mode === 'box' && !d.moved) {
      const g = geometry()
      const step = gridOf(g.s.quant)
      jamEdit.setCursor(clamp(Math.floor(g.beatAt(d.x0) / step) * step, 0, g.loop - step))
    }
  }
  const twice = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { px, py } = point(e)
    const found = px >= KEYS_W ? hit(geometry(), px, py) : null
    if (found) jamEdit.remove([found.note])
  }

  const velDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return
    const { px, py } = point(e)
    const g = geometry()
    e.currentTarget.setPointerCapture(e.pointerId)
    const marked = jamEdit.marked()
    const near = g.t.notes.filter((n) => Math.abs(g.x(n.beat) + 3 - px) <= 6)
    const on = near.find((n) => marked.includes(n))
    const H = e.currentTarget.clientHeight
    const at = clamp((H - 2 - py) / (H - 8), 0.05, 1)
    velDrag.current = { x: px, group: !!on, start: at, base: g.t.notes, sel: new Set(on ? marked : []), saved: false, readout: { x: px, vel: at } }
    velMove(e)
  }
  const velMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = velDrag.current
    if (!d) return
    const { px, py } = point(e)
    const g = geometry()
    const H = e.currentTarget.clientHeight
    const at = clamp((H - 2 - py) / (H - 8), 0.05, 1)
    const [from, to] = [Math.min(d.x, px) - 6, Math.max(d.x, px) + 6]
    const touched = (n: Note) => {
      const x = g.x(n.beat) + 3
      return x >= from && x <= to
    }
    // On a marked stem the marked ones move together by as much; elsewhere the pointer paints what it passes.
    const change = d.group ? (n: Note) => (d.sel.has(n) ? { ...n, vel: clamp(n.vel + at - d.start, 0.05, 1) } : n) : (n: Note) => (touched(n) ? { ...n, vel: at } : n)
    const source = d.group ? d.base : g.t.notes
    if (!d.group && !source.some(touched)) return void (d.x = px)
    if (!d.saved) {
      instrument.checkpoint()
      d.saved = true
    }
    const marked = new Set(jamEdit.marked())
    const now = g.t.notes
    const out = instrument.replaceNotes(source.map(change))
    jamEdit.mark(out.filter((_, i) => (d.group ? d.sel.has(d.base[i]) : marked.has(now[i]))))
    d.x = px
    d.readout = { x: px, vel: at }
  }
  const velUp = () => {
    velDrag.current = null
  }

  const main = (
    <canvas
      ref={canvas}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={twice}
      onContextMenu={(e) => e.preventDefault()}
      aria-label="Piano roll"
      title="Keys: play. Empty spot: add a note (drag to lengthen). Note: press to mark, drag to move, drag its right end to resize, double-click to delete"
    />
  )
  if (!big) {
    return (
      <div className="jam-roll-wrap">
        <div className={'jam-roll' + (span > ROLL_SPAN ? ' big' : '')} tabIndex={-1} onKeyDown={rollKeys} onPointerDown={(e) => e.currentTarget.focus()}>
          {main}
          <div className="je-bar y ov" title="Scroll up and down (the wheel or two fingers work too)">
            <div ref={thumbY} onPointerDown={scroll('y')} />
          </div>
        </div>
        <canvas ref={velCanvas} className="jam-velroll" onPointerDown={velDown} onPointerMove={velMove} onPointerUp={velUp} onPointerCancel={velUp} aria-label="Velocity" title="Velocity: drag a stem to set how hard a note plays (mark a note first to move it alone); drag across to paint" />
      </div>
    )
  }
  return (
    <div className="je-roll">
      <div className="je-roll-main">
        <div className="jam-roll">{main}</div>
        <div className="je-bar y" style={{ '--keys': KEYS_W + 'px' } as React.CSSProperties}>
          <div ref={thumbY} onPointerDown={scroll('y')} />
        </div>
      </div>
      <div className="je-bar x" style={{ marginLeft: KEYS_W }}>
        <div ref={thumbX} onPointerDown={scroll('x')} />
      </div>
      <canvas ref={velCanvas} className="je-velroll" onPointerDown={velDown} onPointerMove={velMove} onPointerUp={velUp} onPointerCancel={velUp} aria-label="Velocity" title="Drag a stem to set how hard a note plays; a marked one moves all the marked ones. Drag across to paint" />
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
        {QUANTS.filter((q) => q !== 0.125 || s.quant === q).map((q) => (
          <button key={q} role="radio" aria-checked={s.quant === q} className={s.quant === q ? 'on' : ''} onClick={() => instrument.setQuant(q)} title={QUANT_TIP(q)}>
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
export function ImportList({ file, name, onDone }: { file: SmfFile; name: string; onDone: () => void }) {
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
