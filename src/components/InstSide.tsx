import { instrument } from '../deskJam'
import { useState } from 'react'
import { useStore } from '../store'
import { TRACKS } from '../engine/instrument'
import { findStyle } from '../engine/grooves'
import { patch } from '../engine/synth'
import { midi } from '../midi'
import { InstIcon } from './InstIcon'
import type { useInstSound } from './InstSound'
import { JamKey } from './JamKey'
import { LinesPanel } from './LinesPanel'
import { Meter } from './Meter'
import { RowMenu, type RowMenuItem } from './RowMenu'
import { Icon, Tag } from './icons'

/**
 * The instruments beside the piano roll (JAM tab): BASS, KEYS and LEAD with their meter and mute (press one
 * to hear it and edit it), the octave played, the KEY of the three, the MIDI keyboard, and LINES.
 */
export function InstSide({ sound }: { sound: ReturnType<typeof useInstSound> }) {
  const s = useStore(instrument)
  const devices = useStore(midi).inputs
  const [menu, setMenu] = useState<{ anchor: DOMRect; items: RowMenuItem[] } | null>(null)
  const [lines, setLines] = useState<HTMLElement | null>(null)
  const t = s.tracks[s.active]
  const spec = TRACKS.find((x) => x.id === s.active)!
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
    <div className="is">
      <div className="is-tracks" role="radiogroup" aria-label="Instrument edited">
        {TRACKS.map((tr) => {
          const { line, mute, notes, sound: plays } = s.tracks[tr.id]
          const name = patch(plays).label
          const on = s.active === tr.id
          return (
            <div key={tr.id} className={'is-line' + (mute ? ' muted' : '')}>
              <Meter node={instrument.out(tr.id)} label={tr.label + ' level'} across />
              <button
                role="radio"
                aria-checked={on}
                className={'jam-key is-name' + (on ? ' on' : '')}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  instrument.setActive(tr.id)
                  instrument.hit(tr.id)
                }}
                onClick={(e) => e.detail === 0 && instrument.setActive(tr.id)}
                onContextMenu={(e) => sound.openMenu(e, tr.id)}
                title={`${tr.label}: ${name} · ${line ? `${findStyle(line.style)?.name} line${line.edited ? ', edited' : ''}` : notes.length ? 'a line of your own' : 'no notes yet'}. Press to hear it and edit it. Right-click: change or edit the sound`}
              >
                <InstIcon sound={plays} size={14} />
                <span>
                  <b>{tr.label}</b>
                  <small>{name}</small>
                </span>
              </button>
              <button className={'jam-key is-mute' + (mute ? ' on' : '')} onClick={() => instrument.toggleMute(tr.id)} title={`Mute ${tr.label}`} aria-label={`Mute ${tr.label}`} aria-pressed={mute}>
                M
              </button>
            </div>
          )
        })}
      </div>
      <div className="is-row" role="group" aria-label="Octave">
        <span className="jam-cap">OCT</span>
        <button className="jam-key is-sq" onClick={() => instrument.setOct(t.oct - 1)} disabled={t.oct <= -3} title="Play an octave lower" aria-label="Octave down">
          −
        </button>
        <b className="is-oct" title={`Octave played on ${spec.label}`}>
          {t.oct > 0 ? '+' + t.oct : t.oct}
        </b>
        <button className="jam-key is-sq" onClick={() => instrument.setOct(t.oct + 1)} disabled={t.oct >= 3} title="Play an octave higher" aria-label="Octave up">
          +
        </button>
      </div>
      <div className="is-row is-key">
        <JamKey />
      </div>
      <select className="jam-inst-dev is-dev" value={s.device ?? ''} onChange={(e) => instrument.setDevice(e.target.value || null)} title="MIDI IN: the keyboard that plays the instruments (its keys stop triggering mapped actions)" aria-label="MIDI keyboard for the instruments">
        <option value="">MIDI: off</option>
        {[...new Set([...devices, ...(s.device ? [s.device] : [])])].map((d) => (
          <option key={d} value={d}>
            {d}
            {devices.includes(d) ? '' : ' (not plugged in)'}
          </option>
        ))}
      </select>
      <div className="is-row">
        <button className="jam-key is-lines" onClick={openLines} title="LINES: every drum style writes its own bass, keys and lead. FROM DECK: the bass, chords or melody of the track playing, as notes">
          <Tag icon="line">LINES</Tag>
        </button>
        <button className="jam-key is-sq" aria-label="New line" onClick={() => instrument.varyLine()} title={`NEW LINE: another ${spec.label} line, in its style (or the style of your drums) and on the chords of the others`}>
          <Icon name="dice" size={14} />
        </button>
      </div>
      {menu && <RowMenu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} />}
      {lines && <LinesPanel anchor={lines} onClose={() => setLines(null)} />}
    </div>
  )
}
