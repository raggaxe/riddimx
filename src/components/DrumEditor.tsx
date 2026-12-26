import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { clamp, useStore } from '../store'
import { clock } from '../engine/clock'
import { jam } from '../engine/jam'
import { drums, levelOf, PATTERNS, velocityOf, type DrumRect } from '../engine/drums'
import { KITS, VOICES, rowDrum } from '../engine/drumkit'
import { toast } from '../toasts'
import { Meter } from './Meter'
import { isFlat, VoiceKnobs } from './VoiceSoundPanel'
import { useDrumMenus, usePlayhead } from './drumShared'
import { jamEdit } from './jamEdit'
import { LevelKeys, ModeKeys } from './ModeKeys'
import { Icon, Tag } from './icons'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

const rectOf = (a: { v: number; c: number }, b: { v: number; c: number }): DrumRect => ({ r0: Math.min(a.v, b.v), c0: Math.min(a.c, b.c), r1: Math.max(a.v, b.v), c1: Math.max(a.c, b.c) })

/** "BAR 1 · 9–16", "STEP 5", "ALL 2 BARS": which steps a block covers. */
function spanName(r: DrumRect, length: number): string {
  if (r.c0 === 0 && r.c1 === length - 1) return length === 16 ? 'THE WHOLE BAR' : `ALL ${length / 16} BARS`
  const bar0 = Math.floor(r.c0 / 16) + 1
  const bar1 = Math.floor(r.c1 / 16) + 1
  const a = (r.c0 % 16) + 1
  const b = (r.c1 % 16) + 1
  if (bar0 !== bar1) return `BAR ${bar0} · ${a} → BAR ${bar1} · ${b}`
  return `BAR ${bar0} · ${a === b ? a : `${a}–${b}`}`
}

/**
 * The drum grid, large (the JAM tab): every bar of the pattern, DRAW to write and SELECT to mark a block
 * or whole channels, COPY / PASTE / DUPLICATE / DELETE, a velocity lane for the voice picked and its sound.
 */
export function DrumEditor() {
  const d = useStore(drums)
  const rec = useStore(jam).rec
  const playing = useStore(clock).playing
  const { tool, voice, level } = useStore(jamEdit)
  const menus = useDrumMenus()
  const root = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [marked, setMarked] = useState<DrumRect | null>(null)
  const anchor = useRef<{ v: number; c: number } | null>(null)
  const [boxes, setBoxes] = useState<{ sel: Box | null; dest: Box | null }>({ sel: null, dest: null })
  const [size, setSize] = useState(0)
  const [readout, setReadout] = useState<number | null>(null)
  const vel = useRef<{ group: boolean; start: number; from: number[][]; col: number; saved: boolean } | null>(null)

  const p = d.patterns[d.current]
  const length = p.length
  usePlayhead(root, 0, length)
  const focus = voice ?? 0
  // The mark is of this pattern's grid: cut to it, and none in DRAW.
  const sel = tool === 'select' && marked && marked.c0 < length ? { ...marked, c1: Math.min(marked.c1, length - 1) } : null
  const block = drums.block
  const oneCell = sel !== null && sel.r0 === sel.r1 && sel.c0 === sel.c1
  // A single step marked with a copy in hand: where PASTE will put it.
  const dest =
    oneCell && block && (block.steps.length > 1 || block.steps[0].length > 1)
      ? { r0: sel.r0, c0: sel.c0, r1: Math.min(VOICES.length - 1, sel.r0 + block.steps.length - 1), c1: Math.min(length - 1, sel.c0 + block.steps[0].length - 1) }
      : null

  useEffect(() => setMarked(null), [d.current])

  useEffect(() => {
    const el = grid.current
    if (!el) return
    const watch = new ResizeObserver(() => setSize((n) => n + 1))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const selKey = sel ? `${sel.r0} ${sel.c0} ${sel.r1} ${sel.c1}` : ''
  const destKey = dest ? `${dest.r0} ${dest.c0} ${dest.r1} ${dest.c1}` : ''
  useLayoutEffect(() => {
    const measure = (r: DrumRect | null): Box | null => {
      const a = r && grid.current?.querySelector<HTMLElement>(`[data-r="${r.r0}"][data-c="${r.c0}"]`)
      const b = r && grid.current?.querySelector<HTMLElement>(`[data-r="${r.r1}"][data-c="${r.c1}"]`)
      return a && b ? { left: a.offsetLeft - 2, top: a.offsetTop - 2, width: b.offsetLeft + b.offsetWidth - a.offsetLeft + 4, height: b.offsetTop + b.offsetHeight - a.offsetTop + 4 } : null
    }
    setBoxes({ sel: measure(sel), dest: measure(dest) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey, destKey, length, size])

  // ── actions on the mark ──
  const copy = () => sel && drums.copyBlock(sel)
  const paste = () => {
    if (!sel) return
    const written = drums.pasteBlock(sel.r0, sel.c0)
    if (written) setMarked(written)
  }
  const duplicate = () => {
    if (!sel) return
    const written = drums.duplicateBlock(sel)
    if (written) setMarked(written)
    else toast.info('DUPLICATE', 'No room after the mark: mark less, or make the pattern longer')
  }
  const remove = () => sel && drums.clearBlock(sel)
  /** The hits inside a mark. */
  const hitsIn = (r: DrumRect) => {
    const cells: { voice: number; step: number }[] = []
    for (let v = r.r0; v <= r.r1; v++) for (let c = r.c0; c <= r.c1; c++) if (p.steps[v][c]) cells.push({ voice: v, step: c })
    return cells
  }
  /** SOFT, MED or HARD: the level a click writes, and the one of the hits marked. */
  const pickLevel = (l: 0 | 1 | 2) => {
    jamEdit.setLevel(l)
    if (sel) drums.setHitLevel(hitsIn(sel), l)
  }
  // The key shows the level of the hits marked when they are all alike; else the one a click writes.
  const marks = sel ? hitsIn(sel).map((h) => levelOf(velocityOf(p, h.voice, h.step))) : []
  const shown = marks.length && marks.every((m) => m === marks[0]) ? marks[0] : level
  const selectAll = () => {
    jamEdit.setTool('select')
    setMarked({ r0: 0, c0: 0, r1: VOICES.length - 1, c1: length - 1 })
  }
  const keys = (e: React.KeyboardEvent) => {
    const cmd = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey
    const k = e.key.toLowerCase()
    if (cmd && k === 'c') copy()
    else if (cmd && k === 'v') paste()
    else if (cmd && k === 'd') duplicate()
    else if (cmd && k === 'z') drums.undoGroove()
    else if (cmd && k === 'a') selectAll()
    else if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === '1' || e.key === '2' || e.key === '3')) pickLevel((Number(e.key) - 1) as 0 | 1 | 2)
    else if (!e.metaKey && !e.ctrlKey && (e.key === 'Delete' || e.key === 'Backspace')) remove()
    else if (e.key === 'Escape' && sel) setMarked(null)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  // ── marking with the pointer ──
  const cellAt = (el: Element | null) => {
    const cell = el?.closest<HTMLElement>('[data-r]')
    return cell && grid.current?.contains(cell) ? { v: Number(cell.dataset.r), c: Number(cell.dataset.c) } : null
  }
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool !== 'select' || e.button !== 0) return
    const at = cellAt(e.target as Element)
    if (!at) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (!e.shiftKey || !anchor.current) anchor.current = at
    jamEdit.setVoice(at.v)
    setMarked(rectOf(anchor.current, at))
  }
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool !== 'select' || !anchor.current || !(e.buttons & 1) || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const at = cellAt(document.elementFromPoint(e.clientX, e.clientY))
    if (at) setMarked(rectOf(anchor.current, at))
  }
  const pickName = (e: React.PointerEvent, v: number) => {
    if (e.button !== 0) return
    drums.pad(v, tool === 'draw' && rec)
    jamEdit.setVoice(v)
    if (tool !== 'select') return
    // the whole channel; SHIFT takes the ones between too
    const from = e.shiftKey && sel ? Math.min(sel.r0, v) : v
    const to = e.shiftKey && sel ? Math.max(sel.r1, v) : v
    anchor.current = { v: from, c: 0 }
    setMarked({ r0: from, c0: 0, r1: to, c1: length - 1 })
  }

  // ── velocity lane ──
  const inSel = (v: number, c: number) => sel !== null && v >= sel.r0 && v <= sel.r1 && c >= sel.c0 && c <= sel.c1
  const velMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = vel.current
    if (!g) return
    const cols = Array.from(e.currentTarget.children) as HTMLElement[]
    const r = e.currentTarget.getBoundingClientRect()
    const at = clamp((r.bottom - e.clientY) / r.height, 0.05, 1)
    let col = cols.findIndex((c) => e.clientX <= c.getBoundingClientRect().right + 1)
    if (col < 0) col = cols.length - 1
    const changes: { voice: number; step: number; vel: number }[] = []
    if (g.group && sel) {
      // on a marked step, the whole mark moves by as much as the pointer did
      for (let v = sel.r0; v <= sel.r1; v++) for (let c = sel.c0; c <= sel.c1; c++) if (g.from[v][c]) changes.push({ voice: v, step: c, vel: g.from[v][c] + at - g.start })
    } else {
      for (let c = Math.min(g.col, col); c <= Math.max(g.col, col); c++) if (p.steps[focus][c]) changes.push({ voice: focus, step: c, vel: at })
    }
    g.col = col
    setReadout(Math.round(clamp(at, 0, 1) * 127))
    if (!changes.length) return
    if (!g.saved) {
      drums.beginVelocity()
      g.saved = true
    }
    drums.setVelocity(changes)
  }
  const velDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const cell = (e.target as Element).closest<HTMLElement>('[data-v]')
    if (!cell) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const col = Number(cell.dataset.v)
    const r = e.currentTarget.getBoundingClientRect()
    const many = sel !== null && (sel.c1 > sel.c0 || sel.r1 > sel.r0)
    vel.current = {
      group: many && inSel(focus, col),
      start: clamp((r.bottom - e.clientY) / r.height, 0.05, 1),
      from: p.steps.map((row, v) => row.map((_, c) => velocityOf(p, v, c))),
      col,
      saved: false,
    }
    velMove(e)
  }
  const velUp = () => {
    vel.current = null
    setReadout(null)
  }

  const bars = length / 16
  const stepClass = (c: number) => (c && c % 16 === 0 ? ' bar' : c && c % 4 === 0 ? ' beat' : '')
  const status = sel
    ? `${sel.r1 > sel.r0 ? `${sel.r1 - sel.r0 + 1} VOICES` : VOICES[sel.r0]} · ${spanName(sel, length)}`
    : tool === 'select'
      ? 'DRAG TO MARK'
      : 'DRAG: HOW HARD'
  const own = d.custom[focus]

  return (
    <div className="je" ref={root} tabIndex={-1} onKeyDown={keys}>
      <div className="je-main">
        <div className="je-tb">
          <ModeKeys />
          <button className="jam-key je-sq" aria-label="Copy" disabled={!sel} onClick={copy} title="Copy the marked steps (⌘C)">
            <Icon name="copy" size={14} />
          </button>
          <button className="jam-key je-sq" aria-label="Paste" disabled={!sel || !block} onClick={paste} title="Paste at the marked step (⌘V): click where it goes first">
            <Icon name="paste" size={14} />
          </button>
          <button className="jam-key je-sq" aria-label="Duplicate" disabled={!sel} onClick={duplicate} title="The marked steps again, right after them (⌘D)">
            <Icon name="duplicate" size={14} />
          </button>
          <button className="jam-key je-sq" aria-label="Delete" disabled={!sel} onClick={remove} title="Clear the marked steps (Delete)">
            <Icon name="trash" size={14} />
          </button>
          <button className="jam-key je-sq" aria-label="Undo" disabled={!drums.canUndoGroove} onClick={() => drums.undoGroove()} title={drums.undoWhat ? `UNDO ${drums.undoWhat} (⌘Z)` : 'UNDO (⌘Z)'}>
            <Icon name="undo" size={14} />
          </button>
          <span className="je-sep" />
          <LevelKeys active={shown} onPick={pickLevel} />
          <span className="je-sep" />
          <div className="je-pats" role="radiogroup" aria-label="Pattern">
            {PATTERNS.map((id) => (
              <button
                key={id}
                role="radio"
                aria-checked={d.current === id}
                className={'jam-key je-sq' + (d.current === id ? ' on' : '') + (d.queued === id ? ' queued' : '') + (menus.filled(id) ? '' : ' blank')}
                onClick={() => drums.pick(id)}
                onContextMenu={(e) => menus.openPatternMenu(e, id)}
                title={`Pattern ${id}${menus.filled(id) ? '' : ' (empty)'}. Right-click: groove, from deck, vary, fill, copy, paste, clear`}
              >
                {id}
              </button>
            ))}
          </div>
          <button className="jam-key" onClick={menus.openLength} title="Length of this pattern">
            <Tag icon="bars">{bars === 1 ? '1 BAR' : `${bars} BARS`}</Tag>
          </button>
          <span className="je-gap" />
          <button className="jam-key" onClick={(e) => menus.openGrooveStyles(e.currentTarget)} title="Fill A–D with a style by genre">
            <Tag icon="grid">GROOVES</Tag>
          </button>
          <button className="jam-key" onClick={(e) => menus.openFromDeck(e.currentTarget)} title={`Read the drums of the track on deck A or B into pattern ${d.current}`}>
            <Tag icon="disc">DECK</Tag>
          </button>
          <button className="jam-key" disabled={!menus.filled(d.current)} onClick={() => menus.tool.vary(d.current)} title="Another take of the same groove. Again: another take">
            <Tag icon="dice">VARY</Tag>
          </button>
          <button className="jam-key" disabled={!menus.filled(d.current)} onClick={menus.openFill} title="A fill on the last beats, or a build of 1, 2 or 4 bars">
            <Tag icon="fill">FILL · BUILD</Tag>
          </button>
          <button className="jam-key je-sq" onClick={menus.openMore} title="MORE, LESS and CLEAR of this pattern" aria-label="More pattern tools">
            ⋯
          </button>
        </div>

        <div className={'je-grid' + (tool === 'select' ? ' selecting' : '')} ref={grid} onPointerDown={down} onPointerMove={move}>
          <div className="je-line je-nums">
            <div className="je-head">
              <button className="jam-key je-kit" onClick={menus.openKits} title="Drum kit">
                <Tag icon="drum">{d.ready ? KITS.find((k) => k.id === d.kit)?.label : '…'}</Tag>
              </button>
            </div>
            <div className="je-steps" aria-hidden="true">
              {Array.from({ length }, (_, c) => (
                <span key={c} data-col={c} className={'je-num' + stepClass(c) + (sel && c >= sel.c0 && c <= sel.c1 ? ' sel' : '')}>
                  {(c % 16) + 1}
                </span>
              ))}
            </div>
          </div>
          {VOICES.map((name, v) => (
            <div key={name} className={'je-line' + (d.mute[v] ? ' muted' : '')}>
              <div className="je-head">
                <Meter node={drums.row(v)} label={name + ' level'} across />
                <button
                  className={'jam-key je-name' + ((sel ? v >= sel.r0 && v <= sel.r1 : voice === v) ? ' on' : '')}
                  onPointerDown={(e) => pickName(e, v)}
                  onContextMenu={(e) => menus.openVoiceMenu(e, v)}
                  title={tool === 'select' ? `${name}: mark its whole channel (SHIFT: and the ones between)` : `${name}${!d.custom[v] && rowDrum(d.kit, v) ? ' · ' + rowDrum(d.kit, v) : ''}: hit it and edit its sound${rec && playing ? ' (REC writes it)' : ''}`}
                >
                  <span>{d.custom[v] ? d.custom[v]!.name : name}</span>
                </button>
                <button className={'jam-key je-mute' + (d.mute[v] ? ' on' : '')} onClick={() => drums.toggleMute(v)} title={`Mute ${name}`} aria-label={`Mute ${name}`} aria-pressed={d.mute[v]}>
                  M
                </button>
              </div>
              <div className="je-steps">
                {Array.from({ length }, (_, c) => {
                  const x = p.steps[v][c]
                  const ghost = dest && v >= dest.r0 && v <= dest.r1 && c >= dest.c0 && c <= dest.c1 ? block!.steps[v - dest.r0][c - dest.c0] : 0
                  return (
                    <button
                      key={c}
                      data-col={c}
                      data-r={v}
                      data-c={c}
                      className={'je-step' + (ghost ? ' ghost' : x ? ' l' + levelOf(velocityOf(p, v, c)) : '') + (Math.floor(c / 4) % 2 ? ' odd' : '') + stepClass(c)}
                      onClick={() => {
                        if (tool !== 'draw') return
                        // a click writes at the level picked; on a step already at it, the click turns it off
                        if (x && levelOf(velocityOf(p, v, c)) === level) drums.setStep(v, c, 0)
                        else drums.setHitLevel([{ voice: v, step: c }], level)
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        drums.setStep(v, c, 0)
                      }}
                      title={tool === 'draw' ? 'Click: write at the level picked (SOFT, MED, HARD), or off if it is already there. Right-click: off' : 'Drag to mark. A click: where PASTE goes'}
                      aria-label={`${name} step ${c + 1}${x === 2 ? ' accent' : x ? ' on' : ''}`}
                    />
                  )
                })}
              </div>
            </div>
          ))}
          {boxes.sel && <div className="je-box" style={boxes.sel} />}
          {boxes.dest && (
            <>
              <div className="je-box dest" style={boxes.dest} />
              <span className="je-tag" style={{ left: boxes.dest.left, top: dest && dest.r1 === VOICES.length - 1 ? boxes.dest.top - 13 : boxes.dest.top + boxes.dest.height - 1 }}>
                PASTE HERE
              </span>
            </>
          )}
        </div>

        <div className="je-vel">
          <div className="je-head je-velhead">
            <b>VELOCITY · {VOICES[focus]}</b>
            <span>{readout !== null ? `VEL ${readout}` : status}</span>
          </div>
          <div className="je-steps" onPointerDown={velDown} onPointerMove={velMove} onPointerUp={velUp} onPointerCancel={velUp}>
            {Array.from({ length }, (_, c) => {
              const x = p.steps[focus][c]
              return (
                <span key={c} data-v={c} data-col={c} className={'je-vb' + (inSel(focus, c) ? ' sel' : '') + stepClass(c)} style={{ '--v': velocityOf(p, focus, c) * 100 + '%' } as React.CSSProperties}>
                  {x > 0 && <i className={'l' + levelOf(velocityOf(p, focus, c))} />}
                </span>
              )
            })}
          </div>
        </div>
      </div>

      <div className="je-sound">
        <h4>
          <span>{own ? own.name : (rowDrum(d.kit, focus) ?? VOICES[focus])}</span>
          <button className="jam-key" onPointerDown={(e) => e.button === 0 && drums.pad(focus, false)} title={`Hear ${VOICES[focus]} as it is now`}>
            <Icon name="play" size={10} />
            HIT
          </button>
        </h4>
        <VoiceKnobs voice={focus} />
        <div className="je-srow">
          <button className="jam-key" onClick={() => menus.loadFile(focus)} title={`A sound file of your own on ${VOICES[focus]}`}>
            <Tag icon="file">FILE</Tag>
          </button>
          <button className="jam-key" onClick={(e) => menus.openPads(e, focus)} title="The sound of a Sampler pad, or back to the kit's">
            <Tag icon="pads">PAD</Tag>
          </button>
          <button className="jam-key" disabled={isFlat(focus)} onClick={() => drums.resetShape(focus)} title={`${VOICES[focus]} back as it came: every knob reset`}>
            <Tag icon="reset">RESET</Tag>
          </button>
        </div>
      </div>
      {menus.overlays}
    </div>
  )
}
