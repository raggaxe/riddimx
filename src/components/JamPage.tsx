import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { ui } from '../ui'
import { clock } from '../engine/clock'
import { metronome } from '../engine/metronome'
import { mic } from '../engine/mic'
import { jam, JAM_MODULES, type JamModule, type JamPageId } from '../engine/jam'
import { DESTS } from '../engine/livestrip'
import { TRACKS, instrument } from '../engine/instrument'
import { midi } from '../midi'
import { DragField } from './DragField'
import { Meter } from './Meter'
import { Knob } from './Knob'
import { DrumsPage } from './DrumsPage'
import { SOURCES } from './jamSources'
import { phonesIcon } from './MixerDesk'
import { Icon } from './drumShared'
import { LoopTools, PianoRoll } from './PianoRoll'
import { audioIn, SLOT_COUNT, type InputPick } from '../engine/audioin'
import { INSERTS, type InsertKind } from '../engine/inserts'
import { mixer } from '../engine/mixer'
import { looper, LOOP_BARS } from '../engine/looper'
import { session } from '../engine/session'

const SUBPAGES: { id: JamPageId; label: string; hint: string }[] = [
  { id: 'mix', label: 'MIX', hint: 'The four sources: level, on, CUE and where each one goes (deck A, deck B or the master)' },
  { id: 'drums', label: 'DRUMS', hint: 'Drum machine: steps, patterns and kits' },
  { id: 'instrument', label: 'INSTRUMENT', hint: 'Instruments played from MIDI, with a piano roll' },
  { id: 'audioin', label: 'AUDIO IN', hint: 'A guitar, bass or keyboard through the sound interface, with inserts and a looper' },
  { id: 'session', label: 'SESSION', hint: 'Save, open, export and import the whole JAM' },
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
      box.current.textContent = clock.get().playing ? `${p.bar}.${p.beat}` : '—.—'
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

/** PLAY · STOP · BPM · SYNC A | B | INT · CLICK · bar.beat: on every JAM page but DRUMS, which has its own. */
function Transport() {
  const c = useStore(clock)
  const met = useStore(metronome)
  const j = useStore(jam)
  const hp = useStore(mixer).hpDevice !== ''
  const following = c.source !== 'INT'
  return (
    <div className="jam-transport">
      <button
        className={'jam-key jam-play' + (c.playing ? ' on' : '')}
        onClick={() => (c.playing ? clock.stop() : clock.play())}
        title={c.playing ? 'Stop the JAM clock' : 'Start the JAM clock'}
      >
        <span className="jam-ico" aria-hidden="true">{c.playing ? '■' : '▶'}</span>
        {c.playing ? 'STOP' : 'PLAY'}
      </button>
      <div className="jam-tcell jam-tbpm">
        <DragField
          className="jam-bpm"
          value={c.bpm}
          min={40}
          max={220}
          step={0.1}
          format={(v) => v.toFixed(1)}
          parse={(t) => (Number.isFinite(Number(t)) ? Number(t) : null)}
          onChange={(v) => clock.setBpm(v)}
          label="JAM BPM"
          title={following ? 'Tempo of the deck it follows (switch SYNC to INT to set your own)' : 'Drag up or down, or click and type'}
        />
        <span className="jam-cap">BPM</span>
      </div>
      <div className="jam-tcell jam-tsync">
        <span className="jam-cap" id="jam-sync-cap">
          SYNC
        </span>
        <div className="cp-seg jam-sync" role="radiogroup" aria-labelledby="jam-sync-cap">
          {SOURCES.map((s) => (
            <button key={s.id} role="radio" aria-checked={c.source === s.id} className={'jam-s-' + s.id.toLowerCase() + (c.source === s.id ? ' on' : '')} onClick={() => clock.setSource(s.id)} title={s.hint}>
              {s.id}
            </button>
          ))}
        </div>
      </div>
      <div className="jam-tcell jam-tkeys">
        <button
          className={'jam-key jam-rec' + (j.rec ? ' on' : '')}
          onClick={() => jam.setRec(!j.rec)}
          title="REC: pads hit by hand while the clock runs are written into the pattern (on the nearest sixteenth)"
        >
          <span className="jam-ico" aria-hidden="true">●</span>
          REC
        </button>
        <button
          className={'jam-key jam-click' + (met.on ? ' on' : '')}
          aria-pressed={met.on}
          aria-label="CLICK"
          onClick={() => metronome.toggle()}
          title={'CLICK: a tick on every beat while the JAM clock runs, ' + (hp ? 'in the headphones only' : 'on the speakers (no headphones set up)')}
        >
          <Icon name="metronome" size={16} />
        </button>
        <button className="jam-key jam-tap" onClick={() => clock.tap()} title="TAP: press in time to set the tempo (SYNC goes to INT)">
          TAP
        </button>
      </div>
      <div className="jam-tcell jam-tpos">
        {c.playing && c.freewheel && (
          <span className="jam-free" title="The deck gives no beat now (stopped or no grid): running on at the last tempo">
            FREE
          </span>
        )}
        <Position />
      </div>
    </div>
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
          {label}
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

/** INSTRUMENT: tracks and MIDI input on the left, the piano roll of the picked track, loop tools below. */
function InstrumentPage() {
  const s = useStore(instrument)
  const devices = useStore(midi).inputs
  const bigOpen = useStore(ui).tab === 'roll'
  return (
    <div className="jam-inst">
      <div className="jam-inst-main">
        <div className="jam-inst-side">
          {TRACKS.map((tr) => (
            <div key={tr.id} className={'jam-inst-track' + (s.tracks[tr.id].mute ? ' muted' : '')}>
              <button
                className={'jam-key jam-inst-name' + (s.active === tr.id ? ' on' : '')}
                onClick={() => instrument.setActive(tr.id)}
                title={`Play and edit ${tr.label}`}
                aria-pressed={s.active === tr.id}
              >
                {tr.label}
                {s.tracks[tr.id].notes.length > 0 && <span className="jam-inst-dot" aria-hidden />}
              </button>
              <button
                className={'jam-key jam-dr-mute' + (s.tracks[tr.id].mute ? ' on' : '')}
                onClick={() => instrument.toggleMute(tr.id)}
                title={`Mute ${tr.label}`}
                aria-label={`Mute ${tr.label}`}
                aria-pressed={s.tracks[tr.id].mute}
              >
                M
              </button>
            </div>
          ))}
          <button
            className={'jam-key jam-inst-expand' + (bigOpen ? ' on' : '')}
            onClick={() => ui.open(bigOpen ? 'library' : 'roll')}
            title="The piano roll, large, in the JAM tab below (selection, velocity, zoom, .mid import and export)"
          >
            EXPAND
          </button>
          <span className="jam-cap jam-inst-cap">MIDI IN</span>
          <select
            className="jam-inst-dev"
            value={s.device ?? ''}
            onChange={(e) => instrument.setDevice(e.target.value || null)}
            title="The keyboard that plays the instruments (its keys stop triggering mapped actions)"
            aria-label="MIDI keyboard for the instruments"
          >
            <option value="">None</option>
            {[...new Set([...devices, ...(s.device ? [s.device] : [])])].map((d) => (
              <option key={d} value={d}>
                {d}
                {devices.includes(d) ? '' : ' (not plugged in)'}
              </option>
            ))}
          </select>
        </div>
        <PianoRoll />
      </div>
      <LoopTools />
    </div>
  )
}

const num = (t: string) => {
  const n = Number(t.replace(/[^0-9.+-]/g, ''))
  return Number.isFinite(n) ? n : null
}
const PICKS: { id: InputPick; label: string; hint: string }[] = [
  { id: 'L', label: '1', hint: 'Input 1 (left), on both sides' },
  { id: 'R', label: '2', hint: 'Input 2 (right), on both sides' },
  { id: 'ST', label: '1+2', hint: 'Inputs 1 and 2 as stereo' },
]

/** One pedal of the board: kind, BYP and its three settings. */
function InsertSlot({ i }: { i: number }) {
  const slot = useStore(audioIn).slots[i]
  const def = INSERTS.find((x) => x.kind === slot.kind)
  return (
    <div className={'jam-ai-slot' + (slot.kind && !slot.bypass ? ' live' : '')}>
      <div className="jam-ai-slot-head">
        <select
          className="jam-ai-kind"
          value={slot.kind ?? ''}
          onChange={(e) => audioIn.setKind(i, (e.target.value || null) as InsertKind | null)}
          aria-label={`Insert ${i + 1}`}
          title={def ? def.hint : 'Empty: pick an effect'}
        >
          <option value="">{i + 1} · EMPTY</option>
          {INSERTS.map((x) => (
            <option key={x.kind} value={x.kind}>
              {i + 1} · {x.label}
            </option>
          ))}
        </select>
        <button
          className={'jam-key jam-ai-byp' + (slot.bypass ? ' on' : '')}
          disabled={!slot.kind}
          onClick={() => audioIn.toggleBypass(i)}
          title="Bypass: the sound goes past this effect"
          aria-pressed={slot.bypass}
        >
          BYP
        </button>
      </div>
      {def ? (
        <div className="jam-ai-params">
          {def.params.map((p) => (
            <label key={p.id} className="jam-ai-param">
              <span className="jam-cap">{p.label}</span>
              <DragField
                className="jam-ai-field"
                value={slot.params[p.id] ?? p.value}
                min={p.min}
                max={p.max}
                step={p.step}
                format={(v) => (p.step < 1 ? v.toFixed(1) : String(Math.round(v))) + (p.unit === '%' ? '%' : '')}
                parse={num}
                onChange={(v) => audioIn.setParam(i, p.id, v)}
                label={`${def.label} ${p.label}`}
                title={`${p.label} (${p.unit}). Drag up or down, or click and type`}
              />
            </label>
          ))}
        </div>
      ) : (
        <span className="jam-ai-empty">No effect</span>
      )}
    </div>
  )
}

/** The loop's shape, its bars and where playback is, on a canvas redrawn every frame. */
function LoopWave() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const el = canvas.current
      if (!el || !el.clientWidth) return
      const dpr = window.devicePixelRatio || 1
      const w = el.clientWidth
      const h = el.clientHeight
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr)
        el.height = Math.round(h * dpr)
      }
      const c = el.getContext('2d')!
      c.setTransform(dpr, 0, 0, dpr, 0, 0)
      c.clearRect(0, 0, w, h)
      const s = looper.get()
      c.fillStyle = '#15130f'
      c.fillRect(0, 0, w, h)
      // Bars (and beats when there is room).
      const beats = s.bars * 4
      for (let i = 1; i < beats; i++) {
        const bar = i % 4 === 0
        if (!bar && w / beats < 6) continue
        c.fillStyle = bar ? '#3a352d' : '#221f1a'
        c.fillRect(Math.round((i / beats) * w), 0, 1, h)
      }
      if (s.length) {
        c.fillStyle = s.mode === 'rec' || s.mode === 'overdub' ? '#e6e0d4' : '#8d8574'
        const n = s.peaks.length
        for (let i = 0; i < n; i++) {
          const v = Math.max(0.02, s.peaks[i]) * (h / 2 - 1)
          c.fillRect((i / n) * w, h / 2 - v, Math.max(1, w / n - 0.5), v * 2)
        }
      }
      const pos = looper.position()
      if (pos !== null) {
        c.fillStyle = '#f7d35f'
        c.fillRect(Math.round(pos * w), 0, 1, h)
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={canvas} className="jam-loop-wave" aria-label="Loop" />
}

/** LOOPER: REC · OVR · PLAY · UNDO · CLR, its length in bars, PRE / POST inserts, SAVE to the Sampler. */
function LooperStrip() {
  const s = useStore(looper)
  const armed = (n: string) => (s.mode === 'armed' && s.next === n ? ' armed' : '')
  const playing = s.mode === 'play' || s.mode === 'overdub' || s.mode === 'rec'
  return (
    <div className="jam-looper">
      <div className="jam-loop-row">
        <span className="jam-cap">LOOPER</span>
        <button className={'jam-key' + (s.mode === 'rec' ? ' on' : '') + armed('rec')} onClick={() => void looper.rec()} title="REC: a new loop of the bars picked, from the next bar">
          ● REC
        </button>
        <button className={'jam-key' + (s.mode === 'overdub' ? ' on' : '') + armed('overdub')} disabled={!s.length} onClick={() => void looper.overdub()} title="OVR: play on top of the loop from the next bar; press again to end it on a bar">
          OVR
        </button>
        <button className={'jam-key' + (playing ? ' on' : '') + armed('play')} disabled={!s.length} onClick={() => void looper.togglePlay()} title="Play the loop from the next bar, or stop it">
          {playing ? '■' : '▶'}
        </button>
        <button className="jam-key" disabled={!s.canUndo} onClick={() => looper.undo()} title="UNDO: take the last overdub back (after REC: empty the loop)">
          UNDO
        </button>
        <button className="jam-key" disabled={!s.length} onClick={() => looper.clear()} title="Clear the loop">
          CLR
        </button>
        <div className="cp-seg jam-loop-bars" role="radiogroup" aria-label="Loop length in bars">
          {LOOP_BARS.map((b) => (
            <button key={b} role="radio" aria-checked={s.bars === b} className={s.bars === b ? 'on' : ''} onClick={() => looper.setBars(b)} title={`REC takes ${b} bar${b > 1 ? 's' : ''}`}>
              {b}
            </button>
          ))}
        </div>
        <button className={'jam-key' + (s.post ? ' on' : '')} onClick={() => looper.setPost(!s.post)} title={s.post ? 'Records after the inserts' : 'Records before the inserts (dry)'}>
          {s.post ? 'POST' : 'PRE'}
        </button>
        <button className="jam-key jam-loop-save" disabled={!s.length || s.mode === 'rec'} onClick={() => void looper.saveToSampler()} title="Save the loop on the first free pad of the Sampler">
          {s.saved !== null ? `PAD ${s.saved + 1}` : 'SAVE'}
        </button>
      </div>
      <div className="jam-loop-view">
        <LoopWave />
        {s.error && (
          <span className="jam-loop-err" role="alert" onClick={() => looper.dismissError()}>
            {s.error}
          </span>
        )}
      </div>
    </div>
  )
}

/** AUDIO IN: the input column (device, input, gain, filters, monitor, latency) and the 4-slot pedalboard. */
function AudioInPage() {
  const s = useStore(audioIn)
  const inputs = useStore(mixer).inputs
  useEffect(() => void mixer.refreshDevices(), [])
  return (
    <div className="jam-ai">
      <div className="jam-ai-top">
        <div className="jam-ai-col">
          <div className="jam-ai-row">
            <button className={'jam-key jam-ai-on' + (s.on ? ' on' : '')} onClick={() => audioIn.toggle()} title={s.on ? 'Close the input' : 'Open the input of the sound interface'}>
              INPUT
            </button>
            <select className="jam-ai-dev" value={s.device} onChange={(e) => audioIn.setDevice(e.target.value)} aria-label="Input device" title="Sound interface or input">
              <option value="">System default</option>
              {inputs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div className="jam-ai-row">
            <div className="cp-seg jam-ai-pick" role="radiogroup" aria-label="Input channel">
              {PICKS.map((p) => (
                <button key={p.id} role="radio" aria-checked={s.input === p.id} className={s.input === p.id ? 'on' : ''} onClick={() => audioIn.setInput(p.id)} title={p.hint}>
                  {p.label}
                </button>
              ))}
            </div>
            <button className={'jam-key jam-ai-inv' + (s.invert ? ' on' : '')} onClick={() => audioIn.update({ invert: !s.invert })} title="Polarity: turn the signal upside down" aria-pressed={s.invert}>
              Ø
            </button>
          </div>
          <div className="jam-ai-row">
            <span className="jam-cap">GAIN</span>
            <DragField className="jam-ai-field" value={s.gain} min={-12} max={36} step={0.5} format={(v) => (v > 0 ? '+' : '') + v.toFixed(1)} parse={num} onChange={(v) => audioIn.update({ gain: v })} label="Input gain" title="Input gain in dB" />
            <span className="jam-cap">dB</span>
          </div>
          <Meter node={audioIn.signal} label="Input level" across />
          <div className="jam-ai-row">
            <span className="jam-cap">HPF</span>
            <DragField className="jam-ai-field" value={s.hpf} min={20} max={500} step={5} format={(v) => (v <= 20 ? 'OFF' : String(Math.round(v)))} parse={(t) => (/off/i.test(t) ? 20 : num(t))} onChange={(v) => audioIn.update({ hpf: v })} label="High-pass" title="High-pass filter (Hz): takes out rumble. Lowest is off" />
            <span className="jam-cap">LPF</span>
            <DragField className="jam-ai-field" value={s.lpf} min={1000} max={20000} step={100} format={(v) => (v >= 20000 ? 'OFF' : (v / 1000).toFixed(1) + 'k')} parse={(t) => (/off/i.test(t) ? 20000 : /k/i.test(t) ? (num(t) ?? 20) * 1000 : num(t))} onChange={(v) => audioIn.update({ lpf: v })} label="Low-pass" title="Low-pass filter (Hz): takes out hiss. Highest is off" />
          </div>
          <div className="jam-ai-row">
            <button className={'jam-key' + (s.monitor ? ' on' : '')} onClick={() => audioIn.update({ monitor: !s.monitor })} title="MONITOR: hear the input through the app. Off: listen on the interface's direct monitor">
              MONITOR
            </button>
            <button className={'jam-key' + (s.calibrating ? ' on' : '')} disabled={s.calibrating} onClick={() => void audioIn.calibrate()} title="Measure the latency: connect a cable from the master output to this input first">
              {s.calibrating ? 'PING…' : 'CALIBRATE'}
            </button>
          </div>
          <span className={'jam-ai-note' + (s.error ? ' err' : '')} role={s.error ? 'alert' : undefined}>
            {s.error ?? (s.latency !== null ? `Round trip ${s.latency} ms` : 'Latency not measured')}
          </span>
        </div>
        <div className="jam-ai-board">
          {Array.from({ length: SLOT_COUNT }, (_, i) => (
            <InsertSlot key={i} i={i} />
          ))}
        </div>
      </div>
      <LooperStrip />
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
          TEMPLATE
        </button>
        <button className="jam-key" disabled={s.busy} onClick={() => void session.save(name || current?.name || '', template).then((id) => id && setName(''))} title="Save the whole JAM: clock, strips, drums, instruments, input, pedalboard and the loop">
          SAVE
        </button>
        <button className="jam-key" disabled={s.busy} onClick={() => void exportOne('now')} title="Export the JAM as it is now as a .riddimx file (to take to another computer)">
          EXPORT
        </button>
        <button className="jam-key" disabled={s.busy} onClick={() => picker.current?.click()} title="Import a .riddimx file">
          IMPORT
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
            REOPEN
          </button>
          <button className="jam-key" onClick={() => session.dismissRecover()}>
            DISMISS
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
              OPEN
            </button>
            <button className="jam-key jam-ses-icon" disabled={s.busy} onClick={() => void exportOne(m.id)} title="Export as .riddimx" aria-label={`Export ${m.name}`}>
              ⇩
            </button>
            <button className="jam-key jam-ses-icon" disabled={m.factory} onClick={() => void session.remove(m.id)} title="Delete this session" aria-label={`Delete ${m.name}`}>
              ✕
            </button>
          </div>
        ))}
      </div>
      <div className="jam-ses-foot">
        <span className="jam-cap">{s.lastSaved ? `AUTOSAVED ${when(s.lastSaved)}` : 'AUTOSAVE ON'}</span>
        <button className="jam-key" disabled={!s.lastSaved || s.busy} onClick={() => void session.open('last')} title="Open the JAM as it was last autosaved">
          OPEN LAST
        </button>
      </div>
    </div>
  )
}

/** JAM: play live next to the decks. Subpages are only views: every engine keeps running whichever is open. */
export function JamPage() {
  const page = useStore(jam).page
  return (
    <div className="cp jam">
      <nav className="cp-seg jam-tabs" role="tablist" aria-label="JAM pages">
        {SUBPAGES.map((p) => (
          <button key={p.id} role="tab" aria-selected={page === p.id} className={page === p.id ? 'on' : ''} onClick={() => jam.setPage(p.id)} title={p.hint}>
            {p.label}
          </button>
        ))}
      </nav>
      {page !== 'drums' && <Transport />}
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
