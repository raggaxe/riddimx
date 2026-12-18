import { useState } from 'react'
import { useStore } from '../store'
import { ui } from '../ui'
import { BARS, QUANTS, TRACKS, instrument } from '../engine/instrument'
import { findStyle } from '../engine/grooves'
import { patch } from '../engine/synth'
import { midi } from '../midi'
import { InstIcon } from './InstIcon'
import { useInstSound } from './InstSound'
import { jamEdit, MAX_ZOOM_Y, MIN_ZOOM_Y } from './jamEdit'
import { JamKey } from './JamKey'
import { JamTop, SideFader } from './JamTop'
import { LinesPanel } from './LinesPanel'
import { Meter } from './Meter'
import { PianoRoll, noteItems, QUANT_LABEL, QUANT_TIP } from './PianoRoll'
import { RowMenu, type RowMenuItem } from './RowMenu'
import { Icon, Tag } from './icons'

/** INSTRUMENT, laid out as DRUMS: the same top row (with the KEY), tracks, piano roll and fader, edit keys and LINES below. */
export function InstrumentPage() {
  const s = useStore(instrument)
  const devices = useStore(midi).inputs
  const bigOpen = useStore(ui).tab === 'roll'
  const [picked, setPicked] = useState(false)
  const [aux, setAux] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ anchor: DOMRect; items: RowMenuItem[] } | null>(null)
  const [lines, setLines] = useState<HTMLElement | null>(null)
  const edit = useStore(jamEdit)
  const { zy } = edit.view
  const sound = useInstSound()
  const t = s.tracks[s.active]
  const spec = TRACKS.find((x) => x.id === s.active)!
  const marked = t.notes.filter((n) => edit.notes.has(n)).length
  const pick = (items: RowMenuItem[]) => (e: React.MouseEvent<HTMLButtonElement>) => setMenu({ anchor: e.currentTarget.getBoundingClientRect(), items })
  const barItems = BARS.map((b) => ({ label: `${b} BAR${b > 1 ? 'S' : ''}` + (t.bars === b ? ' ✓' : ''), run: () => instrument.setBars(b), hint: `Loop of ${b} bar${b > 1 ? 's' : ''}` }))
  const quantItems = QUANTS.map((q) => ({ label: QUANT_LABEL[q] + (s.quant === q ? ' ✓' : ''), run: () => instrument.setQuant(q), hint: QUANT_TIP(q) }))
  const openLines = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = e.currentTarget
    setMenu({
      anchor: el.getBoundingClientRect(),
      items: [
        { label: 'STYLES…', run: () => setLines(el), hint: 'Every drum style writes its own bass, keys and lead' },
        { label: `FROM DECK INTO ${spec.label}…`, run: () => sound.fromDeck(el, s.active), hint: `Read a stem of the track on deck A or B into ${spec.label}, as notes` },
      ],
    })
  }
  return (
    <div className="dm ip">
      <JamTop>
        <JamKey />
      </JamTop>
      <div className="dm-mid">
        <div className="ip-side">
          {TRACKS.map((tr) => {
            const { line, mute, notes, sound: plays } = s.tracks[tr.id]
            const name = patch(plays).label
            return (
              <div key={tr.id} className={'dm-line ip-line' + (mute ? ' muted' : '')}>
                <Meter node={instrument.out(tr.id)} label={tr.label + ' level'} across />
                <button
                  className={'jam-key dm-name ip-name' + (s.active === tr.id ? ' on' : '')}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    instrument.setActive(tr.id)
                    instrument.hit(tr.id)
                    setPicked(true)
                    setAux(null)
                  }}
                  onClick={(e) => e.detail === 0 && instrument.setActive(tr.id)}
                  onContextMenu={(e) => sound.openMenu(e, tr.id)}
                  title={`${tr.label}: ${name} · ${line ? `${findStyle(line.style)?.name} line${line.edited ? ', edited' : ''}` : notes.length ? 'a line of your own' : 'no notes yet'}. Press to hear it, play and edit it, and set its level. Right-click: change or edit the sound`}
                  aria-pressed={s.active === tr.id}
                >
                  <InstIcon sound={plays} size={18} />
                  <span>
                    <b>{tr.label}</b>
                    <small>{name}</small>
                  </span>
                </button>
                <button className={'jam-key jam-dr-mute dm-mute' + (mute ? ' on' : '')} onClick={() => instrument.toggleMute(tr.id)} title={`Mute ${tr.label}`} aria-label={`Mute ${tr.label}`} aria-pressed={mute}>
                  M
                </button>
              </div>
            )
          })}
          <div className="ip-oct" role="group" aria-label="Octave">
            <span className="jam-cap">OCT</span>
            <button className="jam-key dm-i" onClick={() => instrument.setOct(t.oct - 1)} disabled={t.oct <= -3} title="Play an octave lower" aria-label="Octave down">
              −
            </button>
            <b title={`Octave played on ${spec.label}`}>{t.oct > 0 ? '+' + t.oct : t.oct}</b>
            <button className="jam-key dm-i" onClick={() => instrument.setOct(t.oct + 1)} disabled={t.oct >= 3} title="Play an octave higher" aria-label="Octave up">
              +
            </button>
          </div>
          <select className="jam-inst-dev" value={s.device ?? ''} onChange={(e) => instrument.setDevice(e.target.value || null)} title="MIDI IN: the keyboard that plays the instruments (its keys stop triggering mapped actions)" aria-label="MIDI keyboard for the instruments">
            <option value="">MIDI IN: none</option>
            {[...new Set([...devices, ...(s.device ? [s.device] : [])])].map((d) => (
              <option key={d} value={d}>
                {d}
                {devices.includes(d) ? '' : ' (not plugged in)'}
              </option>
            ))}
          </select>
        </div>
        <PianoRoll />
        <SideFader
          id="instrument"
          label="INSTR"
          one={picked ? { name: spec.label, level: t.level, set: (v) => instrument.setLevel(s.active, v) } : null}
          aux={aux}
          onAll={() => {
            setPicked(false)
            setAux(null)
          }}
          onAux={setAux}
        />
      </div>
      <div className="dm-bot">
        <button className="jam-key dm-len" onClick={pick(barItems)} title={`Length of the ${spec.label} loop`}>
          <Tag icon="bars">{t.bars} BAR{t.bars > 1 ? 'S' : ''}</Tag>
        </button>
        <button className={'jam-key dm-len' + (s.quant ? ' on' : '')} onClick={pick(quantItems)} title={'INPUT Q: ' + QUANT_TIP(s.quant)}>
          <Tag icon="magnet">{QUANT_LABEL[s.quant]}</Tag>
        </button>
        <div className="ip-zoom" role="group" aria-label="Zoom">
          <button className="jam-key dm-i" disabled={zy <= MIN_ZOOM_Y} onClick={() => jamEdit.zoomStep(-1)} title="Zoom out: more octaves, the whole loop (⌘ or ⌥ with the wheel, or pinch)" aria-label="Zoom out">
            −
          </button>
          <button className="jam-key ip-pct" onClick={() => jamEdit.fit()} title="Back to two octaves and the whole loop">
            {Math.round(zy * 100)}%
          </button>
          <button className="jam-key dm-i" disabled={zy >= MAX_ZOOM_Y} onClick={() => jamEdit.zoomStep(1)} title="Zoom in: larger keys and notes (⌘ or ⌥ with the wheel, or pinch)" aria-label="Zoom in">
            +
          </button>
        </div>
        <span className="dm-gap" />
        <button className="jam-key dm-i" disabled={!instrument.canUndo} onClick={() => jamEdit.undo()} title={`UNDO the last change to ${spec.label}`} aria-label="Undo">
          <Icon name="undo" size={13} />
        </button>
        {marked ? (
          // Notes marked on the roll: what is done with them, in place of the loop's own keys. The press leaves the focus on the roll, for its shortcuts.
          <div className="ip-marked" role="group" aria-label="Marked notes" onMouseDown={(e) => e.preventDefault()}>
            <b title="Esc, or a click on an empty spot, lets go of them">
              {marked} NOTE{marked > 1 ? 'S' : ''}
            </b>
            <button className="jam-key dm-i" onClick={() => jamEdit.copy()} title="COPY (⌘C)" aria-label="Copy">
              <Icon name="copy" size={13} />
            </button>
            <button className="jam-key dm-i" disabled={!edit.clip} onClick={() => jamEdit.paste()} title="PASTE right after the notes copied (⌘V). Right-click on the grid: paste there" aria-label="Paste">
              <Icon name="paste" size={13} />
            </button>
            <button className="jam-key dm-i" onClick={() => jamEdit.duplicate()} title="DUPLICATE: the same notes again, right after them (⌘D)" aria-label="Duplicate">
              <Icon name="duplicate" size={13} />
            </button>
            <button className="jam-key dm-i" onClick={() => jamEdit.remove()} title="DELETE (Delete key). UNDO brings them back" aria-label="Delete">
              <Icon name="trash" size={13} />
            </button>
            <button className="jam-key dm-grooves" onClick={(e) => setMenu({ anchor: e.currentTarget.getBoundingClientRect(), items: noteItems() })} title="Octave, length, velocity, quantize and the rest">
              <Tag icon="gear">MORE</Tag>
            </button>
          </div>
        ) : (
          <>
            <button className="jam-key dm-i" aria-label="Clear" disabled={!t.notes.length} onClick={() => instrument.clear()} title={`Clear every note of ${spec.label} (UNDO brings them back)`}>
              <Icon name="trash" size={13} />
            </button>
            <span className="dm-gap" />
            <button className="jam-key dm-grooves" onClick={openLines} title="LINES: every drum style writes its own bass, keys and lead. FROM DECK: the bass, chords or melody of the track playing, as notes">
              <Tag icon="line">LINES</Tag>
            </button>
            <button className="jam-key dm-i" aria-label="New line" onClick={() => instrument.varyLine()} title={`NEW LINE: another ${spec.label} line, in its style (or the style of your drums) and on the chords of the others`}>
              <Icon name="dice" size={14} />
            </button>
            <button className="jam-key dm-edit" onClick={(e) => sound.editSound(e.currentTarget, s.active)} title={`Edit the sound of ${spec.label}: instrument, tune, attack, decay, EQ, filter, drive, pan`}>
              <Tag icon="gear">SOUND</Tag>
            </button>
          </>
        )}
        <button className={'jam-key dm-i' + (bigOpen ? ' on' : '')} onClick={() => ui.open(bigOpen ? 'library' : 'roll')} title="The piano roll, large, in the JAM tab below (selection, velocity, zoom, .mid import and export)" aria-label="Expand the piano roll">
          <Icon name="expand" size={13} />
        </button>
      </div>
      {menu && <RowMenu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} />}
      {sound.overlays}
      {lines && <LinesPanel anchor={lines} onClose={() => setLines(null)} />}
    </div>
  )
}
