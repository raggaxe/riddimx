import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { ui } from '../ui'
import { clock } from '../engine/clock'
import { mic } from '../engine/mic'
import { jam, JAM_MODULES, type JamModule, type JamPageId } from '../engine/jam'
import { DESTS } from '../engine/livestrip'
import { FADER_MARKS, Meter, Scale } from './Meter'
import { Knob } from './Knob'
import { AudioInPage } from './AudioInPage'
import { DrumsPage } from './DrumsPage'
import { InstrumentPage } from './InstrumentPage'
import { JamTop } from './JamTop'
import { phonesIcon } from './MixerDesk'
import { session } from '../engine/session'
import { Icon, Tag, type IconName } from './icons'

const SUBPAGES: { id: JamPageId; icon: IconName; label: string; hint: string }[] = [
  { id: 'mix', icon: 'faders', label: 'MIX', hint: 'The four sources: level, on, CUE and where each one goes (deck A, deck B or the master)' },
  { id: 'drums', icon: 'drum', label: 'DRUMS', hint: 'Drum machine: steps, patterns and kits' },
  { id: 'instrument', icon: 'keys', label: 'INSTR', hint: 'Instruments played from MIDI, with a piano roll' },
  { id: 'audioin', icon: 'jack', label: 'AUDIO IN', hint: 'A guitar, bass or keyboard through the sound interface, with effects and four loops' },
  { id: 'session', icon: 'folder', label: 'SESSION', hint: 'Save, open, export and import the whole JAM' },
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
 * One module as a MIXER channel: name (on/off) and CUE on top; the four AUX sends as knobs beside the
 * LED meter and the fader; where it goes (A B M) and edit below. The header takes the colour of the
 * destination, like the decks on the MIXER page.
 */
function ModuleChannel({ id, label }: { id: JamModule; label: string }) {
  const j = useStore(jam)
  const m = useStore(mic)
  const s = j.strips[id]
  const isMic = id === 'mic'
  const on = isMic ? m.talk : s.on
  const level = isMic ? m.level : s.level
  const edit = () => (isMic ? ui.setCentre('mic') : jam.setPage(id as JamPageId))
  const setAux = (i: number, v: number) => jam.update(id, { aux: s.aux.map((a, k) => (k === i ? v : a)) })
  return (
    <section
      className={'md-panel md-deck jm-ch' + (on ? ' live' : '')}
      style={{ '--dc': DEST_COLOUR[s.dest] } as React.CSSProperties}
      aria-label={'Channel ' + label}
    >
      <header className="md-head">
        <button
          className={'jam-key jm-name' + (on ? ' on' : '')}
          aria-pressed={on}
          onClick={() => (isMic ? mic.setTalk(!m.talk) : jam.update(id, { on: !s.on }))}
          title={isMic ? 'TALK: the voice goes out (same as TALK on the MIC page)' : `${label} on or off`}
        >
          <Tag icon={SOURCE_ICON[id]}>{id === 'instrument' ? 'INSTR' : label}</Tag>
        </button>
        <button
          className={'md-pfl' + (s.cue ? ' on' : '')}
          aria-pressed={s.cue}
          onClick={() => jam.update(id, { cue: !s.cue })}
          title={`Pre-listen ${label} in the headphones`}
          aria-label={`CUE ${label}`}
        >
          {phonesIcon}
        </button>
      </header>
      <div className="md-chbody">
        <div className="md-knobs">
          {s.aux.map((a, i) => (
            <div key={i} className="md-krow">
              <Knob label={'AUX ' + (i + 1)} value={a} min={0} max={1} reset={0} format={pct} onChange={(v) => setAux(i, v)} />
              <span className="md-klabel">AUX{i + 1}</span>
            </div>
          ))}
        </div>
        <div className="md-fader">
          <Meter node={jam.strip[id].post} label={label + ' level'} />
          <Scale marks={FADER_MARKS} bare />
          <input
            className="vfader"
            type="range"
            min={0}
            max={isMic ? 1.5 : 1.25}
            step={0.005}
            value={level}
            aria-label={label + ' level'}
            onChange={(e) => (isMic ? mic.update({ level: Number(e.target.value) }) : jam.update(id, { level: Number(e.target.value) }))}
            onDoubleClick={() => (isMic ? mic.update({ level: 1 }) : jam.update(id, { level: 0.8 }))}
          />
          <Scale marks={FADER_MARKS} className="right" bare />
        </div>
      </div>
      <footer className="jm-foot">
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
        <button className="jam-key jam-edit" onClick={edit} title={isMic ? 'Open the MIC page' : `Open ${label}`} aria-label={`Edit ${label}`}>
          ⚙
        </button>
      </footer>
    </section>
  )
}

function MixPage() {
  return (
    <div className="md jm-desk">
      {JAM_MODULES.map((m) => (
        <ModuleChannel key={m.id} id={m.id} label={m.label} />
      ))}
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

const SOURCE_ICON: Record<JamModule, IconName> = { drums: 'drum', instrument: 'keys', audioin: 'jack', mic: 'mic' }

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
      {page !== 'drums' && page !== 'instrument' && (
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
        {page === 'instrument' && <InstrumentPage />}
        {page === 'audioin' && <AudioInPage />}
        {page === 'session' && <SessionPage />}
      </div>
    </div>
  )
}
