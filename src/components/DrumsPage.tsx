import { useRef, useState } from 'react'
import { useStore } from '../store'
import { clock } from '../engine/clock'
import { metronome } from '../engine/metronome'
import { mixer } from '../engine/mixer'
import { jam } from '../engine/jam'
import { drums, levelOf, PATTERNS, velocityOf, type PatternId } from '../engine/drums'
import { KITS, VOICES } from '../engine/drumkit'
import { DragField } from './DragField'
import { Meter } from './Meter'
import { SOURCES } from './jamSources'
import { Icon, useDrumMenus, usePlayhead } from './drumShared'
import { jamEdit } from './jamEdit'

/** REC · STOP · PLAY · BPM with SYNC · SWING · CLICK · patterns A–D · kit. */
function TopRow({ onPatternMenu, onKitMenu }: { onPatternMenu: (e: React.MouseEvent<HTMLButtonElement>, id: PatternId) => void; onKitMenu: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  const c = useStore(clock)
  const met = useStore(metronome)
  const rec = useStore(jam).rec
  const d = useStore(drums)
  const free = c.playing && c.freewheel
  const hp = useStore(mixer).hpDevice !== ''
  const filled = (id: PatternId) => d.patterns[id].steps.some((row) => row.slice(0, d.patterns[id].length).some((x) => x))
  return (
    <div className="dm-top">
      <div className="dm-group">
        <button className={'jam-key dm-t jam-rec' + (rec ? ' on' : '')} aria-pressed={rec} onClick={() => jam.setRec(!rec)} title="REC: pads hit by hand while the clock runs are written into the pattern (on the nearest sixteenth)">
          <span className="jam-ico" aria-hidden="true">
            <Icon name="rec" size={11} />
          </span>
          REC
        </button>
        <button className="jam-key dm-t" onClick={() => clock.stop()} title="Stop the JAM clock">
          <Icon name="stop" size={11} />
          STOP
        </button>
        <button className={'jam-key dm-t dm-play' + (c.playing ? ' on' : '')} aria-pressed={c.playing} onClick={() => clock.play()} title="Start the JAM clock">
          <Icon name="play" size={11} />
          PLAY
        </button>
      </div>
      <div className="dm-group">
        <div className="dm-well dm-tempo">
          <div className="dm-bpm-line">
            <DragField
              className="dm-bpm"
              value={c.bpm}
              min={40}
              max={220}
              step={0.1}
              format={(v) => v.toFixed(1)}
              parse={(t) => (Number.isFinite(Number(t)) ? Number(t) : null)}
              onChange={(v) => clock.setBpm(v)}
              label="JAM BPM"
              title={c.source !== 'INT' ? 'Tempo of the deck it follows (switch SYNC to INT to set your own)' : 'Drag up or down, or click and type'}
            />
            <span className={'jam-cap' + (free ? ' dm-free' : '')} title={free ? 'The deck gives no beat now (stopped or no grid): running on at the last tempo' : undefined}>
              {free ? 'FREE' : 'BPM'}
            </span>
          </div>
          <div className="dm-sync" role="radiogroup" aria-label="SYNC">
            <span className="jam-cap">SYNC</span>
            {SOURCES.map((s) => (
              <button key={s.id} role="radio" aria-checked={c.source === s.id} className={'jam-key dm-src dm-src-' + s.id.toLowerCase() + (c.source === s.id ? ' on' : '')} onClick={() => clock.setSource(s.id)} title={s.hint}>
                {s.id}
              </button>
            ))}
          </div>
        </div>
        <label className="dm-well dm-swing">
          <span className="jam-cap">SWING</span>
          <DragField
            className="dm-swingv"
            value={Math.round(d.swing * 100)}
            min={50}
            max={75}
            step={1}
            format={(v) => v + '%'}
            parse={(t) => {
              const n = Number(t.replace('%', ''))
              return Number.isFinite(n) ? n : null
            }}
            onChange={(v) => drums.setSwing(v / 100)}
            label="Swing"
            title="Swing: 50% straight, more pushes every second sixteenth later"
          />
        </label>
        <button className={'jam-key dm-t dm-click' + (met.on ? ' on' : '')} aria-pressed={met.on} onClick={() => metronome.toggle()} title={'CLICK: a tick on every beat while the JAM clock runs, ' + (hp ? 'in the headphones only' : 'on the speakers (no headphones set up)')}>
          <Icon name="metronome" size={14} />
          CLICK
        </button>
        <button className="jam-key dm-t dm-tapkey" onClick={() => clock.tap()} title="TAP: press in time to set the tempo (SYNC goes to INT)">
          <Icon name="tap" size={14} />
          TAP
        </button>
      </div>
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
        <span className="jam-cap">KIT</span>
        <span className="dm-kitv">{d.ready ? KITS.find((k) => k.id === d.kit)?.label : '…'}</span>
      </button>
    </div>
  )
}

/**
 * The one fader beside the grid: the whole kit (DRUMS), or the voice picked by its name. An AUX key turns
 * it into that send of the DRUMS strip, in the bus's colour (the sends are the kit's, not a voice's).
 */
function SideFader({ voice, aux, onKit, onAux }: { voice: number | null; aux: number | null; onKit: () => void; onAux: (i: number | null) => void }) {
  const strip = useStore(jam).strips.drums
  const level = useStore(drums).level
  const sending = aux !== null
  const one = !sending && voice !== null
  const value = sending ? strip.aux[aux] : one ? level[voice] : strip.level
  const max = sending ? 1 : 1.25
  const set = (v: number) => (sending ? jam.update('drums', { aux: strip.aux.map((a, i) => (i === aux ? v : a)) }) : one ? drums.setLevel(voice, v) : jam.update('drums', { level: v }))
  const who = one ? VOICES[voice] : 'DRUMS'
  const what = sending ? 'AUX ' + (aux + 1) : 'LEVEL'
  const off = !strip.on && !one
  return (
    <div className={'dm-side' + (sending ? ' sending' : '')} style={sending ? ({ '--c': `var(--aux${aux + 1})` } as React.CSSProperties) : undefined}>
      <button
        className="dm-who"
        onClick={() => (off ? jam.update('drums', { on: true }) : onKit())}
        disabled={!off && !one && !sending}
        title={off ? 'DRUMS is off (JAM · MIX): press to turn it on' : one || sending ? 'Back to the whole kit’s level' : 'The whole kit'}
      >
        <b>
          {who}
          {one && <i aria-hidden="true">×</i>}
        </b>
        <span>{off ? 'OFF' : what}</span>
      </button>
      <input
        className="vfader dm-fader"
        type="range"
        min={0}
        max={max}
        step={0.005}
        value={value}
        style={{ '--v': (value / max) * 100 + '%' } as React.CSSProperties}
        aria-label={who + ' ' + what}
        onChange={(e) => set(Number(e.target.value))}
        onDoubleClick={() => set(sending ? 0 : one ? 1 : 0.8)}
      />
      <span className="dm-val">{Math.round(value * 100)}%</span>
      <span className="jam-cap">AUX</span>
      <div className="dm-aux">
        {strip.aux.map((a, i) => (
          <button
            key={i}
            className={'jam-key dm-ax' + (aux === i ? ' open' : '')}
            style={{ '--c': `var(--aux${i + 1})`, '--v': a * 100 + '%' } as React.CSSProperties}
            aria-pressed={aux === i}
            onClick={() => onAux(aux === i ? null : i)}
            title={`DRUMS to AUX ${i + 1}: ${Math.round(a * 100)}%. Press to set it on the fader, again to go back`}
          >
            {i + 1}
            <span aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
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
      <TopRow onPatternMenu={menus.openPatternMenu} onKitMenu={menus.openKits} />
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
                title={(d.custom[v] ? `${name}: ${d.custom[v]!.name} (your sound)` : name) + (rec && playing ? '. Hit: written into the pattern (REC)' : '. Hit to hear it and set its level') + '. Right-click: edit or change the sound'}
              >
                <span>{d.custom[v] ? d.custom[v]!.name : name}</span>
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
          voice={picked}
          aux={aux}
          onKit={() => {
            jamEdit.setVoice(null)
            setAux(null)
          }}
          onAux={setAux}
        />
      </div>
      <div className={'dm-bot' + (pages > 2 ? ' many' : '')}>
        <button className="jam-key dm-len" onClick={menus.openLength} title="Length of this pattern">
          {pages === 1 ? '1 BAR' : `${pages} BARS`} ▾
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
        <button className="jam-key" disabled={!menus.filled(d.current)} onClick={() => drums.clear()} title="Clear every step of this pattern (UNDO brings it back)">
          CLEAR
        </button>
        <span className="dm-gap" />
        <button className="jam-key dm-grooves" onClick={menus.openGrooves} title="Styles by genre, FROM DECK, VARY, FILL, MORE and LESS">
          GROOVES ▾
        </button>
        <button className="jam-key dm-edit" onClick={(e) => menus.editSound(e.currentTarget, soundOf)} title={`Edit the sound of ${VOICES[soundOf]}: tune, decay, EQ, filter, drive, pan`}>
          EDIT SOUND
        </button>
      </div>
      {menus.overlays}
    </div>
  )
}
