import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { ui } from '../ui'
import { clock } from '../engine/clock'
import { mic } from '../engine/mic'
import { jam, JAM_MODULES, type JamModule, type JamPageId } from '../engine/jam'
import { DESTS } from '../engine/livestrip'
import { Meter } from './Meter'
import { AudioInPage } from './AudioInPage'
import { DrumsPage } from './DrumsPage'
import { JamTop } from './JamTop'
import { instrument } from '../engine/instrument'
import { jamEdit } from './jamEdit'
import { Icon, Tag, type IconName } from './icons'

const SUBPAGES: { id: JamPageId; icon: IconName; label: string; hint: string }[] = [
  { id: 'mix', icon: 'faders', label: 'MIX', hint: 'The four sources: level, on, CUE and where each one goes (deck A, deck B or the master)' },
  { id: 'drums', icon: 'drum', label: 'DRUMS', hint: 'Drum machine: steps, patterns and kits' },
  { id: 'audioin', icon: 'jack', label: 'AUDIO IN', hint: 'A guitar, bass or keyboard through the sound interface, with effects and four loops' },
]

const DEST_HINT = {
  A: 'Into deck A: through its EQ, filter, effects, fader and the crossfader',
  B: 'Into deck B: through its EQ, filter, effects, fader and the crossfader',
  M: 'Straight to the master: the crossfader and deck faders do not touch it',
}

/** Bar and beat of the JAM clock, redrawn every frame without re-rendering React. */
function Position() {
  const box = useRef<HTMLSpanElement>(null)
  const playing = useStore(clock).playing
  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      if (!box.current) return
      const p = clock.position()
      const left = clock.beatsToEntry()
      box.current.textContent = clock.get().playing ? `${p.bar}.${p.beat}` : left !== null ? `−${Math.ceil(left)}` : '—.—'
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <span ref={box} className={'jam-pos' + (playing ? ' on' : '')} aria-label="Bar and beat">
      —.—
    </span>
  )
}

const DEST_COLOUR = { A: 'var(--a)', B: 'var(--b)', M: '#e6e0d4' } as const
const pct = (v: number) => Math.round(v * 100) + '%'

/**
 * One module as a channel, laid out like a STEMS strip: its four AUX keys on top (pressed, the fader is that
 * send, in the AUX colour, as beside the drum grid and the piano roll), the meter and fader, then its name
 * (on/off), CUE, where it goes (A B M) and edit at the bottom.
 */
function ModuleChannel({ id, label }: { id: JamModule; label: string }) {
  const j = useStore(jam)
  const m = useStore(mic)
  const [aux, setAux] = useState<number | null>(null)
  const s = j.strips[id]
  const isMic = id === 'mic'
  const on = isMic ? m.talk : s.on
  const sending = aux !== null
  const max = sending ? 1 : isMic ? 1.5 : 1.25
  const value = sending ? s.aux[aux] : isMic ? m.level : s.level
  const set = (v: number) =>
    sending ? jam.update(id, { aux: s.aux.map((a, k) => (k === aux ? v : a)) }) : isMic ? mic.update({ level: v }) : jam.update(id, { level: v })
  const edit = () => {
    if (isMic) ui.setCentre('mic')
    else if (id === 'drums' || id === 'audioin') jam.setPage(id)
    else {
      instrument.setActive(id)
      jamEdit.showDrums(false)
      ui.open('roll')
    }
  }
  return (
    <section
      className={'jx-ch' + (on ? ' live' : '') + (sending ? ' sending' : '')}
      style={{ '--dc': DEST_COLOUR[s.dest], ...(sending ? { '--c': `var(--aux${aux + 1})` } : {}) } as React.CSSProperties}
      aria-label={'Channel ' + label}
    >
      <div className="jx-aux" role="group" aria-label={label + ' AUX sends'}>
        {s.aux.map((a, i) => (
          <button
            key={i}
            className={'jam-key dm-ax' + (aux === i ? ' open' : '')}
            style={{ '--c': `var(--aux${i + 1})`, '--v': a * 100 + '%' } as React.CSSProperties}
            aria-pressed={aux === i}
            onClick={() => setAux(aux === i ? null : i)}
            title={`${label} to AUX ${i + 1}: ${pct(a)}. Press: the fader sets it; again: back to the level`}
          >
            {i + 1}
            <span aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="jx-fader">
        <Meter node={jam.strip[id].post} label={label + ' level'} />
        <input
          className="vfader dm-fader"
          type="range"
          min={0}
          max={max}
          step={0.005}
          value={value}
          style={{ '--v': (value / max) * 100 + '%' } as React.CSSProperties}
          aria-label={label + (sending ? ' AUX ' + (aux + 1) : ' level')}
          onChange={(e) => set(Number(e.target.value))}
          onDoubleClick={() => set(sending ? 0 : isMic ? 1 : 0.8)}
        />
      </div>
      <span className="jx-val">{sending ? 'AUX ' + (aux + 1) + ' ' : ''}{pct(value)}</span>
      <button
        className={'jam-key jx-name' + (on ? ' on' : '')}
        aria-pressed={on}
        onClick={() => (isMic ? mic.setTalk(!m.talk) : jam.update(id, { on: !s.on }))}
        title={isMic ? 'TALK: the voice goes out (same as TALK on the MIC page)' : `${label} on or off`}
      >
        <Tag icon={SOURCE_ICON[id]}>{label}</Tag>
      </button>
      <button className={'jam-key jx-cue' + (s.cue ? ' on' : '')} aria-pressed={s.cue} onClick={() => jam.update(id, { cue: !s.cue })} title={`Pre-listen ${label} in the headphones`} aria-label={`CUE ${label}`}>
        <Tag icon="phones">CUE</Tag>
      </button>
      <div className="jx-foot">
        <div className="cp-seg jam-dest" role="radiogroup" aria-label={label + ' goes to'}>
          {DESTS.map((d) => (
            <button
              key={d}
              role="radio"
              aria-checked={s.dest === d}
              className={'jam-d-' + d.toLowerCase() + (s.dest === d ? ' on' : '')}
              onClick={() => jam.update(id, { dest: d })}
              title={DEST_HINT[d] + (isMic && d !== 'M' ? ' (the voice does not duck the music there)' : '')}
            >
              {d}
            </button>
          ))}
        </div>
        <button className="jam-key jx-edit" onClick={edit} title={isMic ? 'Open the MIC page' : id === 'drums' || id === 'audioin' ? `Open ${label}` : `${label}: its piano roll in the JAM tab below`} aria-label={`Edit ${label}`}>
          <Icon name="gear" size={12} />
        </button>
      </div>
    </section>
  )
}

function MixPage() {
  return (
    <div className="jx-desk">
      {JAM_MODULES.map((m) => (
        <ModuleChannel key={m.id} id={m.id} label={m.label} />
      ))}
    </div>
  )
}


const SOURCE_ICON: Record<JamModule, IconName> = { drums: 'drum', bass: 'bass', organ: 'keys', lead: 'line', audioin: 'jack', mic: 'mic' }

/** JAM: play live next to the decks. Subpages are only views: every engine keeps running whichever is open. */
export function JamPage() {
  const page = useStore(jam).page
  return (
    <div className="cp jam">
      <nav className="cp-seg jam-tabs" role="tablist" aria-label="JAM pages">
        {SUBPAGES.map((p) => (
          <button key={p.id} role="tab" aria-selected={page === p.id} className={page === p.id ? 'on' : ''} onClick={() => jam.setPage(p.id)} title={p.hint}>
            <Tag icon={p.icon}>{p.label}</Tag>
          </button>
        ))}
      </nav>
      {page !== 'drums' && (
        <div className="dm jam-head">
          <JamTop>
            <div className="dm-well jam-posw">
              <Position />
              <span className="jam-cap">BAR</span>
            </div>
          </JamTop>
        </div>
      )}
      <div className="jam-body">
        {page === 'mix' && <MixPage />}
        {page === 'drums' && <DrumsPage />}
        {page === 'audioin' && <AudioInPage />}
      </div>
    </div>
  )
}
