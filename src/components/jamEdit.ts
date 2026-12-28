import { instrument } from '../deskJam'
import { Store, clamp } from '../store'
import type { Note } from '../engine/instrument'
import { toast } from '../toasts'

/** What the JAM editors share: the tool in hand, what is marked, and how the roll is zoomed. */
export type Tool = 'draw' | 'select'

/** Zoom (1 = the whole loop across, the normal rows) and scroll (beats from the start, semitones from the default rows). */
export interface RollView {
  zx: number
  zy: number
  sx: number
  sy: number
}

export const FIT: RollView = { zx: 1, zy: 1, sx: 0, sy: 0 }
/** Up and down: 1 is two octaves, 0.5 is four, 2 is one octave (past that the notes are too big to use). */
export const MIN_ZOOM_Y = 0.5
export const MAX_ZOOM_Y = 2
/** The centre's ZOOM steps: small, even ones (about 10-15% each) where the roll is used. */
const ZOOMS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6, 1.8, 2]

interface State {
  /** The bottom JAM tab shows the drum grid (else the roll of the instrument picked). */
  drums: boolean
  /** The bottom JAM tab shows SESSION: the song's parts and the sessions saved (over drums and roll). */
  song: boolean
  tool: Tool
  /** The drum voice picked by its name: the centre's fader, the editor's sound panel and velocity lane. */
  voice: number | null
  /** Notes marked on the roll. */
  notes: ReadonlySet<Note>
  /** Where PASTE drops the copied notes (beats), or null: right after where they came from. */
  cursor: number | null
  /** The copied notes, their beats counted from the first one; `from` and `span` say where they were. */
  clip: { notes: Note[]; from: number; span: number } | null
  view: RollView
  /** Bumped by FIT: the roll finds its home rows again. */
  homeId: number
  /** The grid lines and what drawn, moved and resized notes snap to, in beats; 0: follow QUANT (1/16 when it is off). */
  grid: number
  /** The drum level a click writes (index of LEVELS: SOFT, MED, HARD). */
  level: 0 | 1 | 2
}

/** The loop of the active track, in beats. */
const loopBeats = () => instrument.get().tracks[instrument.get().active].bars * 4
const track = () => instrument.get().tracks[instrument.get().active]

/** How far a repeat lands: the next beat for something that fits in one, else the next bar. */
const repeatAfter = (span: number) => {
  const unit = span <= 1 ? 1 : 4
  return Math.max(unit, Math.ceil(span / unit - 1e-6) * unit)
}

class JamEdit extends Store<State> {
  constructor() {
    super({ drums: true, song: false, tool: 'draw', voice: null, notes: new Set(), cursor: null, clip: null, view: FIT, homeId: 0, grid: 0, level: 1 })
  }

  showDrums(drums: boolean): void {
    this.set({ drums, song: false })
  }

  showSong(): void {
    this.set({ song: true })
  }

  setTool(tool: Tool): void {
    this.set({ tool })
  }

  setVoice(voice: number | null): void {
    this.set({ voice })
  }

  setView(change: Partial<RollView>): void {
    const v = { ...this.state.view, ...change }
    const loop = loopBeats()
    v.zx = clamp(v.zx, 1, loop)
    v.zy = clamp(v.zy, MIN_ZOOM_Y, MAX_ZOOM_Y)
    v.sx = clamp(v.sx, 0, loop - loop / v.zx)
    this.set({ view: v })
  }

  /** The ZOOM keys: in or out about the middle of what is shown. */
  zoom(axis: 'x' | 'y', by: number): void {
    const v = this.state.view
    if (axis === 'y') return this.setView({ zy: v.zy * by })
    const loop = loopBeats()
    const zx = clamp(v.zx * by, 1, loop)
    const sel = this.marked()
    const middle = sel.length
      ? (Math.min(...sel.map((n) => n.beat)) + Math.max(...sel.map((n) => n.beat + n.length))) / 2
      : (this.state.cursor ?? v.sx + loop / v.zx / 2)
    this.setView({ zx, sx: middle - loop / zx / 2 })
  }

  /** The one pair of ZOOM keys of the centre page: the next step, both ways at once (across never under the whole loop). */
  zoomStep(dir: 1 | -1): void {
    const now = this.state.view.zy
    const to = dir > 0 ? ZOOMS.find((z) => z > now + 0.01) : ZOOMS.filter((z) => z < now - 0.01).pop()
    if (to === undefined) return
    this.setView({ zy: to })
    this.zoom('x', Math.max(1, to) / this.state.view.zx)
  }

  setGrid(grid: number): void {
    this.set({ grid })
  }

  fit(): void {
    this.set({ view: FIT, homeId: this.state.homeId + 1 })
  }

  mark(notes: Iterable<Note>): void {
    this.set({ notes: new Set(notes) })
  }

  setCursor(cursor: number | null): void {
    this.set({ cursor })
  }

  /** The marked notes that are still on the active track. */
  marked(): Note[] {
    return track().notes.filter((n) => this.state.notes.has(n))
  }

  selectAll(): void {
    this.mark(track().notes)
  }

  copy(): void {
    const sel = this.marked()
    if (!sel.length) return
    const from = Math.min(...sel.map((n) => n.beat))
    const span = Math.max(...sel.map((n) => n.beat + n.length)) - from
    this.set({ clip: { notes: sel.map((n) => ({ ...n, beat: n.beat - from })), from, span }, cursor: null })
  }

  cut(): void {
    this.copy()
    this.remove()
  }

  /** Where PASTE would put the copy now. */
  pasteAt(): number | null {
    const c = this.state.clip
    return c ? (this.state.cursor ?? c.from + repeatAfter(c.span)) : null
  }

  /** New notes added at `at`, those past the end of the loop left out; they end up marked. */
  private drop(notes: Note[], at: number, what: string): void {
    const loop = loopBeats()
    const fresh = notes.map((n) => ({ ...n, beat: at + n.beat })).filter((n) => n.beat < loop - 1e-6)
    if (!fresh.length) {
      toast.info(what, 'No room past the end of the loop: make it longer (BARS)')
      return
    }
    instrument.checkpoint()
    // A note already where one lands (same pitch, same start) gives way: it would only play twice.
    const kept = track().notes.filter((o) => !fresh.some((n) => n.pitch === o.pitch && Math.abs(n.beat - o.beat) < 1e-6))
    const all = instrument.replaceNotes([...kept, ...fresh.map((n) => ({ ...n, length: Math.min(n.length, loop - n.beat) }))])
    this.mark(all.slice(-fresh.length))
  }

  paste(): void {
    const at = this.pasteAt()
    if (at === null) return
    this.drop(this.state.clip!.notes, at, 'PASTE')
    this.set({ cursor: null })
  }

  duplicate(): void {
    const sel = this.marked()
    if (!sel.length) return
    const from = Math.min(...sel.map((n) => n.beat))
    const span = Math.max(...sel.map((n) => n.beat + n.length)) - from
    this.drop(
      sel.map((n) => ({ ...n, beat: n.beat - from })),
      from + repeatAfter(span),
      'DUPLICATE',
    )
  }

  remove(notes: Note[] = this.marked()): void {
    if (!notes.length) return
    const gone = new Set(notes)
    instrument.checkpoint()
    instrument.replaceNotes(track().notes.filter((n) => !gone.has(n)))
  }

  /** ½ and ×2: how long the marked notes are. */
  scaleLength(by: number): void {
    const sel = this.marked()
    if (!sel.length) return
    const loop = loopBeats()
    this.change(sel, (n) => ({ ...n, length: clamp(n.length * by, 1 / 16, loop - n.beat) }))
  }

  /**
   * QUANTIZE: the starts of the marked notes (all of them when none is marked) go toward the grid of `step`
   * beats, as far as the AMOUNT says (100% onto it, 50% half-way). A command, not a setting: it is one UNDO
   * step. Returns how many notes it was applied to.
   */
  quantize(step: number): number {
    const sel = this.marked()
    const loop = loopBeats()
    const amt = instrument.get().quantAmt
    const snap = (n: Note): Note => {
      const to = n.beat + (Math.round(n.beat / step) * step - n.beat) * amt
      const beat = ((to >= loop ? to - loop : to) + loop) % loop
      return { ...n, beat, length: Math.min(n.length, loop - beat) }
    }
    if (sel.length) {
      this.change(sel, snap)
      return sel.length
    }
    const all = track().notes
    if (!all.length) return 0
    instrument.checkpoint()
    instrument.replaceNotes(all.map(snap))
    return all.length
  }

  private nudged = 0

  /** The marked notes moved as one, in beats and semitones, as far as the loop and the keyboard go. Moves in a row are one UNDO step. */
  nudge(beats: number, semis: number): void {
    const sel = this.marked()
    if (!sel.length) return
    const db = clamp(beats, -Math.min(...sel.map((n) => n.beat)), loopBeats() - 1 / 16 - Math.max(...sel.map((n) => n.beat)))
    // an octave that does not fit is not half done
    if (sel.some((n) => n.pitch + semis < 0 || n.pitch + semis > 127)) return
    if (!db && !semis) return
    const now = performance.now()
    this.change(sel, (n) => ({ ...n, beat: n.beat + db, pitch: n.pitch + semis }), now - this.nudged > 800)
    this.nudged = now
  }

  /** Louder or softer, the marked notes by as much. */
  scaleVel(by: number): void {
    const sel = this.marked()
    if (sel.length) this.change(sel, (n) => ({ ...n, vel: clamp(n.vel + by, 0.05, 1) }))
  }

  setLevel(level: 0 | 1 | 2): void {
    this.set({ level })
  }

  /** The marked notes changed, as one UNDO step. */
  private change(sel: Note[], fn: (n: Note) => Note, undoable = true): void {
    const set = new Set(sel)
    this.nudged = 0
    if (undoable) instrument.checkpoint()
    const notes = track().notes
    const out = instrument.replaceNotes(notes.map((n) => (set.has(n) ? fn(n) : n)))
    this.mark(out.filter((_, i) => set.has(notes[i])))
  }

  undo(): void {
    instrument.undo()
    this.nudged = 0
    this.mark([])
  }
}

export const jamEdit = new JamEdit()
