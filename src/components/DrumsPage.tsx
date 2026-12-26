import { useRef, useState } from 'react'
import { useStore } from '../store'
import { clock } from '../engine/clock'
import { jam } from '../engine/jam'
import { TRACKS, instrument } from '../engine/instrument'
import { ui } from '../ui'
import { drums, levelOf, PATTERNS, velocityOf, type PatternId } from '../engine/drums'
import { KITS, VOICES, rowDrum } from '../engine/drumkit'
import { Meter } from './Meter'
import { JamTop, SideFader } from './JamTop'
import { VOICE_SHORT, useDrumMenus, usePlayhead } from './drumShared'
import { jamEdit } from './jamEdit'
import { Icon, Tag } from './icons'

/** Patterns A–D and the kit: what DRUMS adds to the top row. */
function PatternKeys({ onPatternMenu, onKitMenu }: { onPatternMenu: (e: React.MouseEvent<HTMLButtonElement>, id: PatternId) => void; onKitMenu: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  const c = useStore(clock)
  const d = useStore(drums)
  const filled = (id: PatternId) => d.patterns[id].steps.some((row) => row.slice(0, d.patterns[id].length).some((x) => x))
  return (
    <>
        <div className="dm-group" role="radiogroup" aria-label="Pattern">
          {PATTERNS.map((id) => (
            <button
              key={id}
              role="radio"
              aria-checked={d.current === id}
              className={'jam-key dm-pat' + (d.current === id ? ' on' : '') + (d.queued === id ? ' queued' : '') + (filled(id) ? '' : ' blank')}
              onClick={() => drums.pick(id)}
              onContextMenu={(e) => onPatternMenu(e, id)}
              title={(c.playing ? `Pattern ${id}: starts when the one playing ends (press again to cancel)` : `Pattern ${id}`) + (filled(id) ? '' : ' (empty)') + '. Right-click: groove, from deck, vary, fill, more, less, copy, paste, clear'}
            >
              {id}
            </button>
          ))}
        </div>
        <button className="jam-key dm-well dm-kit" onClick={onKitMenu} title="Drum kit">
          <span className="jam-cap">
            <Tag icon="drum">KIT</Tag>
          </span>
          <span className="dm-kitv">{d.ready ? KITS.find((k) => k.id === d.kit)?.label : '…'}</span>
        </button>
    </>
  )
}

const STEP_HINT = 'Click: write MED, or remove a step that is on. Drag: fill the row. Hold: MED, HARD, SOFT in turn. Right-click: off'
/** A held press moves to the next level every so many ms. */
const HOLD_MS = 420

/** DRUMS: 8 voices × 16 steps (one bar of a 1, 2 or 4 bar pattern), patterns A–D, kit and swing. */
export function DrumsPage() {
  const d = useStore(drums)
  const rec = useStore(jam).rec
  const playing = useStore(clock).playing
  const picked = useStore(jamEdit).voice
  const [aux, setAux] = useState<number | null>(null)
  const menus = useDrumMenus()
  const root = useRef<HTMLDivElement>(null)
  /**
   * A press on a step of a row. On an empty step it writes MED at once; on one that is on it waits. Held, it
   * moves to the next level every HOLD_MS (MED, HARD, SOFT, MED...); a quick click on a step that is on removes it;
   * dragging along the row writes the level of the first step on every step it crosses. One UNDO step in all.
   */
  const press = useRef<{ voice: number; first: number; last: number; level: 0 | 1 | 2; wasOn: boolean; mode: 'wait' | 'cycled' | 'paint'; timer: number } | null>(null)
  const stop = () => {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
    drums.endGesture()
  }
  /** The column under the pointer, if it is on a step of this row. */
  const stepOf = (e: { clientX: number; clientY: number; currentTarget: HTMLElement }) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.dm-step')
    if (!el || !e.currentTarget.contains(el)) return null
    return Number(el.dataset.col)
  }
  const cycle = () => {
    const pr = press.current
    if (!pr) return
    pr.timer = window.setTimeout(() => {
      if (!press.current || press.current.mode === 'paint') return
      const next = ((press.current.level + 1) % 3) as 0 | 1 | 2
      press.current.level = next
      press.current.mode = 'cycled'
      drums.setHitLevel([{ voice: pr.voice, step: pr.first }], next)
      cycle()
    }, HOLD_MS)
  }
  const down = (e: React.PointerEvent<HTMLDivElement>, v: number) => {
    if (e.button !== 0) return
    const col = stepOf(e)
    if (col === null) return
    stop()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* not an active pointer */
    }
    const step = from + col
    const x = p.steps[v][step]
    drums.beginGesture()
    const wasOn = x > 0
    const level = wasOn ? levelOf(velocityOf(p, v, step)) : 1
    if (!wasOn) drums.setHitLevel([{ voice: v, step }], 1)
    press.current = { voice: v, first: step, last: step, level, wasOn, mode: 'wait', timer: 0 }
    cycle()
  }
  const drag = (e: React.PointerEvent<HTMLDivElement>, v: number) => {
    const pr = press.current
    if (!pr || pr.voice !== v || !(e.buttons & 1)) return
    const col = stepOf(e)
    if (col === null) return
    const step = from + col
    if (step === pr.last) return
    window.clearTimeout(pr.timer)
    pr.mode = 'paint'
    const cells: { voice: number; step: number }[] = []
    for (let s = Math.min(pr.last, step); s <= Math.max(pr.last, step); s++) cells.push({ voice: v, step: s })
    drums.setHitLevel(cells, pr.level)
    pr.last = step
  }
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    const pr = press.current
    if (!pr || e.button !== 0) return
    // a quick click on a step that was on takes it off
    if (pr.mode === 'wait' && pr.wasOn) drums.setStep(pr.voice, pr.first, 0)
    stop()
  }

  const p = d.patterns[d.current]
  const pages = p.length / 16
  const from = d.page * 16
  usePlayhead(root, from, 16)
  const soundOf = picked ?? 0

  return (
    <div className="dm" ref={root}>
      <JamTop>
        <PatternKeys onPatternMenu={menus.openPatternMenu} onKitMenu={menus.openKits} />
      </JamTop>
      <div className="dm-mid">
        <div className="dm-grid">
          <div className="dm-line dm-nums" aria-hidden="true">
            <span className="dm-head" />
            <div className="dm-steps">
              {Array.from({ length: 16 }, (_, c) => (
                <span key={c} data-col={c} className="dm-num">
                  {c + 1}
                </span>
              ))}
            </div>
          </div>
          {VOICES.map((name, v) => (
            <div key={name} className={'dm-line' + (d.mute[v] ? ' muted' : '')}>
              <Meter node={drums.row(v)} label={name + ' level'} across />
              <button
                className={'jam-key dm-name' + (picked === v ? ' on' : '') + (d.custom[v] ? ' own' : '')}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  drums.pad(v, rec)
                  jamEdit.setVoice(v)
                  setAux(null)
                }}
                onContextMenu={(e) => menus.openVoiceMenu(e, v)}
                title={(d.custom[v] ? `${name}: ${d.custom[v]!.name} (your sound)` : name + (rowDrum(d.kit, v) ? ' · ' + rowDrum(d.kit, v) : '')) + (rec && playing ? '. Hit: written into the pattern (REC)' : '. Hit to hear it and set its level') + '. Right-click: edit or change the sound'}
              >
                <span>{d.custom[v] ? d.custom[v]!.name : VOICE_SHORT[v]}</span>
              </button>
              <button className={'jam-key jam-dr-mute dm-mute' + (d.mute[v] ? ' on' : '')} onClick={() => drums.toggleMute(v)} title={`Mute ${name}`} aria-label={`Mute ${name}`} aria-pressed={d.mute[v]}>
                M
              </button>
              <div className="dm-steps" onPointerDown={(e) => down(e, v)} onPointerMove={(e) => drag(e, v)} onPointerUp={up} onPointerCancel={stop}>
                {Array.from({ length: 16 }, (_, c) => {
                  const x = p.steps[v][from + c]
                  return (
                    <button
                      key={c}
                      data-col={c}
                      className={'dm-step' + (x ? ' l' + levelOf(velocityOf(p, v, from + c)) : '') + (Math.floor(c / 4) % 2 ? ' odd' : '')}
                      onClick={(e) => e.detail === 0 && drums.cycleStep(v, from + c)}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        drums.setStep(v, from + c, 0)
                      }}
                      title={STEP_HINT}
                      aria-label={`${name} step ${from + c + 1}${x === 2 ? ' accent' : x ? ' on' : ''}`}
                    />
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        <SideFader
          id="drums"
          label="DRUMS"
          one={picked === null ? null : { name: VOICES[picked], level: d.level[picked], set: (v) => drums.setLevel(picked, v) }}
          aux={aux}
          onAll={() => {
            jamEdit.setVoice(null)
            setAux(null)
          }}
          onAux={setAux}
        />
      </div>
      <div className={'dm-bot' + (pages > 2 ? ' many' : '')}>
        <button className="jam-key dm-len" onClick={menus.openLength} title="Length of this pattern">
          <Tag icon="bars">{pages === 1 ? '1 BAR' : `${pages} BARS`}</Tag>
        </button>
        {pages > 1 && (
          <div className="dm-bars" role="radiogroup" aria-label="Bar shown">
            {Array.from({ length: pages }, (_, i) => (
              <button key={i} role="radio" aria-checked={d.page === i} data-bar={i} className={'jam-key dm-bar' + (d.page === i ? ' on' : '')} onClick={() => drums.setPage(i)} title={`Show bar ${i + 1} (the dot: the bar playing)`}>
                {i + 1}
              </button>
            ))}
          </div>
        )}
        <InstTabs />
        <span className="dm-gap" />
        <button className="jam-key dm-i" onClick={() => menus.copy(d.current)} title="Copy this pattern" aria-label="Copy">
          <Icon name="copy" size={13} />
        </button>
        <button className="jam-key dm-i" disabled={!menus.hasCopy} onClick={() => drums.paste()} title="Paste the copied pattern over this one" aria-label="Paste">
          <Icon name="paste" size={13} />
        </button>
        <button className="jam-key dm-i" disabled={!drums.canUndoGroove} onClick={() => drums.undoGroove()} title={drums.undoWhat ? `UNDO ${drums.undoWhat}` : 'UNDO'} aria-label="Undo">
          <Icon name="undo" size={13} />
        </button>
        <button className="jam-key dm-i" aria-label="Clear" disabled={!menus.filled(d.current)} onClick={() => drums.clear()} title="Clear every step of this pattern (UNDO brings it back)">
          <Icon name="trash" size={13} />
        </button>
        <span className="dm-gap" />
        <button className="jam-key dm-grooves" onClick={menus.openGrooves} title="Styles by genre, FROM DECK, VARY, FILL, BUILD, MORE and LESS">
          <Tag icon="grid">GROOVES</Tag>
        </button>
        <button className="jam-key dm-edit" onClick={(e) => menus.editSound(e.currentTarget, soundOf)} title={`Edit the sound of ${VOICES[soundOf]}: tune, decay, EQ, filter, drive, pan`}>
          <Tag icon="gear">SOUND</Tag>
        </button>
      </div>
      {menus.overlays}
    </div>
  )
}

/**
 * The instruments, as tabs of the drum machine: each opens the JAM tab below on its piano roll (and its
 * channel's fader). The one open there is raised.
 */
function InstTabs() {
  const tab = useStore(ui).tab
  const below = useStore(jamEdit)
  const drumsBelow = below.drums || below.song
  const active = useStore(instrument).active
  return (
    <div className="dm-inst" role="group" aria-label="Instruments: open in the JAM tab below">
      {TRACKS.map((t) => {
        const open = tab === 'roll' && !drumsBelow && active === t.id
        return (
          <button
            key={t.id}
            className={'jam-key' + (open ? ' on' : '')}
            aria-pressed={open}
            onClick={() => {
              instrument.setActive(t.id)
              jamEdit.showDrums(false)
              ui.open('roll')
            }}
            title={`${t.label}: its piano roll in the JAM tab below`}
          >
            {t.label}
          </button>
        )
      })}
    </div>
  )
}
