import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { toast } from '../toasts'
import { audioIn, SLOT_COUNT, type InputPick } from '../engine/audioin'
import { clock } from '../engine/clock'
import { INSERTS, type InsertKind, type ParamDef } from '../engine/inserts'
import { jam } from '../engine/jam'
import { looper, LOOP_BARS, LOOPS, type LoopSlot } from '../engine/looper'
import { mixer } from '../engine/mixer'
import { Icon, Tag } from './icons'
import { EnginePanel } from './EnginePanel'
import { Knob } from './Knob'
import { Meter } from './Meter'

/**
 * JAM · AUDIO IN: the input on the left, the four effects and the levels on top, the four loops under them.
 * What is set once (device, polarity, latency, the rest of an effect's settings) is one press away: SETUP, the
 * name of an effect, ⋯ of the looper.
 */

const PICKS: { id: InputPick; label: string; hint: string }[] = [
  { id: 'L', label: '1', hint: 'Input 1 (left), on both sides' },
  { id: 'R', label: '2', hint: 'Input 2 (right), on both sides' },
  { id: 'ST', label: '1+2', hint: 'Inputs 1 and 2 as stereo' },
]

const FX_ICONS: Record<InsertKind, React.ReactNode> = {
  eq: <path d="M1.5 10c2.6 0 3-5.5 5.5-5.5S10.5 11.5 13 11.5s2.8-1.5 5.5-1.5" />,
  comp: <path d="M1.5 12.5 8 5.5c.8-.8 1.6-1 2.5-1h8" />,
  drive: <path d="M1.5 12.5h2.5c2 0 1.5-9 3.5-9h2c2 0 1.5 9 3.5 9h2c1.5 0 1.5-4.5 3.5-4.5" />,
  chorus: <path d="M1.5 6.5c2.8-4 5.7-4 8.5 0s5.7 4 8.5 0M1.5 10.5c2.8-4 5.7-4 8.5 0s5.7 4 8.5 0" />,
  delay: <path d="M3 2.5v11M7.5 4.5v7M12 6v4M16.5 7v2" />,
  spring: <path d="M2 8h1.5M6 4.5v7M9 2v12M12 4.5v7M15 6.5v3M18 7.5v1" />,
}
const FxIcon = ({ kind }: { kind: InsertKind }) => (
  <svg viewBox="0 0 20 16" width="20" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {FX_ICONS[kind]}
  </svg>
)

const hz = (v: number) => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : Math.round(v) + ' Hz')
const dB = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB'

/** A setting as it is read: filters at their end are out of the way. */
function readOf(p: ParamDef, v: number): string {
  if ((p.id === 'hpf' && v <= p.min) || (p.id === 'lpf' && v >= p.max)) return 'OFF'
  if (p.unit === 'Hz') return p.max < 100 ? v.toFixed(1) + ' Hz' : hz(v)
  if (p.unit === ':1') return (p.step < 1 ? v.toFixed(1) : v) + ':1'
  if (p.unit === 'dB') return dB(v)
  if (p.unit === 's') return v.toFixed(1) + ' s'
  return Math.round(v) + p.unit
}

/** One setting of an effect as a knob; frequencies turn by ratio. */
function FxKnob({ i, p, short }: { i: number; p: ParamDef; short?: boolean }) {
  const value = useStore(audioIn).slots[i].params[p.id] ?? p.value
  const to = (v: number) => (p.log ? Math.log(v) : v)
  const from = (v: number) => Math.min(p.max, Math.max(p.min, Math.round((p.log ? Math.exp(v) : v) / p.step) * p.step))
  return (
    <Knob
      label={p.label}
      tag={short ? p.short : undefined}
      value={to(value)}
      min={to(p.min)}
      max={to(p.max)}
      reset={to(p.value)}
      origin={p.id === 'lpf' || p.id === 'thresh' ? to(p.max) : p.id === 'mid' ? 0 : to(p.min)}
      format={(v) => readOf(p, from(v))}
      onChange={(v) => audioIn.setParam(i, p.id, from(v))}
    />
  )
}

/** The effect of one place and all its settings. */
function FxPanel({ i, anchor, onClose }: { i: number; anchor: HTMLElement | null; onClose: () => void }) {
  const slot = useStore(audioIn).slots[i]
  const def = INSERTS.find((x) => x.kind === slot.kind)
  return (
    <EnginePanel anchor={anchor} title={'EFFECT ' + (i + 1)} tag={<span className="engine-tag">{def?.hint ?? 'Nothing here: the sound goes straight on'}</span>} onClose={onClose} width={400} id="jam_ai_fx">
      <div className="ai-kinds" role="radiogroup" aria-label={'Effect ' + (i + 1)}>
        {INSERTS.map((x) => (
          <button key={x.kind} role="radio" aria-checked={slot.kind === x.kind} className={'grv-key' + (slot.kind === x.kind ? ' on' : '')} onClick={() => slot.kind !== x.kind && audioIn.setKind(i, x.kind)} title={x.hint}>
            <FxIcon kind={x.kind} />
            {x.label}
          </button>
        ))}
        <button role="radio" aria-checked={!slot.kind} className={'grv-key' + (!slot.kind ? ' on' : '')} onClick={() => audioIn.setKind(i, null)} title="No effect in this place">
          NONE
        </button>
      </div>
      {def && (
        <div className="vsd-knobs ai-pknobs">
          {def.params.map((p) => (
            <FxKnob key={def.kind + p.id} i={i} p={p} />
          ))}
        </div>
      )}
    </EnginePanel>
  )
}

/** Device, polarity and latency: what is set once for a sound interface. */
function SetupPanel({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const s = useStore(audioIn)
  const inputs = useStore(mixer).inputs
  useEffect(() => void mixer.refreshDevices(), [])
  return (
    <EnginePanel anchor={anchor} title="AUDIO IN · SETUP" onClose={onClose} width={340} id="jam_ai_setup">
      <div className="ai-set">
        <label>
          <span>DEVICE</span>
          <select value={s.device} onChange={(e) => audioIn.setDevice(e.target.value)} title="Sound interface or input">
            <option value="">System default</option>
            {inputs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <div>
          <span>POLARITY</span>
          <button className={'grv-key' + (s.invert ? ' on' : '')} aria-pressed={s.invert} onClick={() => audioIn.update({ invert: !s.invert })} title="Turns the signal upside down: try it when the input sounds thin beside another source">
            Ø INVERT
          </button>
        </div>
        <div>
          <span>LATENCY</span>
          <button className={'grv-key' + (s.calibrating ? ' on' : '')} disabled={s.calibrating} onClick={() => void audioIn.calibrate()} title="Plays a ping out of the master and times it back">
            {s.calibrating ? 'PING…' : 'CALIBRATE'}
          </button>
          <b>{s.latency !== null ? s.latency + ' ms' : 'Not measured'}</b>
        </div>
        <p>To calibrate, connect a cable from the master output to this input. Loops are then recorded exactly where you played them.</p>
        {s.error && (
          <p className="err" role="alert">
            {s.error}
          </p>
        )}
      </div>
    </EnginePanel>
  )
}

function InputColumn({ onSetup }: { onSetup: (el: HTMLElement) => void }) {
  const s = useStore(audioIn)
  const toggle = () => {
    if (!s.on) jam.update('audioin', { on: true })
    audioIn.toggle()
  }
  return (
    <section className="ai-in" aria-label="Input">
      <button className={'jam-key' + (s.on ? ' on' : '')} aria-pressed={s.on} aria-label="Input" onClick={toggle} title={s.on ? 'Input on. Click: close it' : 'Input off. Click: open the input of the sound interface'}>
        <i className="ai-led" aria-hidden="true" />
        <Tag icon="power">{s.on ? 'ON' : 'OFF'}</Tag>
      </button>
      <div className="ai-row" role="radiogroup" aria-label="Input channel">
        {PICKS.map((p) => (
          <button key={p.id} role="radio" aria-checked={s.input === p.id} className={'jam-key' + (s.input === p.id ? ' on' : '')} onClick={() => audioIn.setInput(p.id)} title={p.hint}>
            {p.label}
          </button>
        ))}
      </div>
      <div className="ai-gain">
        <span className="jam-cap">GAIN</span>
        <Knob label="Input gain" tag={dB(s.gain)} value={s.gain} min={-12} max={36} reset={0} origin={-12} onChange={(v) => audioIn.update({ gain: Math.round(v * 2) / 2 })} />
      </div>
      <div className="ai-row ai-mon">
        <button className={'jam-key lit-plain' + (s.monitor ? ' on' : '')} aria-pressed={s.monitor} aria-label="Monitor" onClick={() => audioIn.update({ monitor: !s.monitor })} title="MONITOR: hear the input through the app. Off: listen on the interface's direct monitor (the loops still play)">
          <Tag icon="phones">MON</Tag>
        </button>
        <button className={'jam-key' + (s.bypass ? ' on' : '')} aria-pressed={s.bypass} onClick={() => audioIn.update({ bypass: !s.bypass })} title="BYPASS: past the four effects at once">
          <Tag icon="bypass">BYP</Tag>
        </button>
      </div>
      <button className="jam-key" onClick={(e) => onSetup(e.currentTarget)} title={'Device, polarity and latency' + (s.latency !== null ? ` (${s.latency} ms)` : ' (not measured)')}>
        <Tag icon="gear">SETUP</Tag>
      </button>
    </section>
  )
}

/** One place of the board: the effect (press its name to change it, or for all its settings), BYP and its two main knobs. */
function FxUnit({ i, onEdit }: { i: number; onEdit: (el: HTMLElement) => void }) {
  const s = useStore(audioIn)
  const slot = s.slots[i]
  const def = INSERTS.find((x) => x.kind === slot.kind)
  return (
    <div className={'ai-unit' + (def && !slot.bypass && !s.bypass ? ' live' : '')}>
      <button className="jam-key ai-name" onClick={(e) => onEdit(e.currentTarget)} title={def ? def.hint + '. Press to change the effect or set the rest of it' : 'Empty: press to pick an effect'}>
        <span>{def?.label ?? 'EMPTY'}</span>
        <i aria-hidden="true">▾</i>
      </button>
      {def && (
        <>
          <div className="ai-unit-mid">
            <FxIcon kind={def.kind} />
            <button className={'jam-key' + (slot.bypass ? ' on' : '')} aria-pressed={slot.bypass} onClick={() => audioIn.toggleBypass(i)} title="BYPASS: the sound goes past this effect" aria-label={'Bypass ' + def.label}>
              BYP
            </button>
          </div>
          <div className="ai-knobs">
            {def.main.map((id) => (
              <FxKnob key={def.kind + id} short i={i} p={def.params.find((p) => p.id === id)!} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

const MARKS = [0, -12, -24, -36, -48]

function Levels() {
  const on = useStore(jam).strips.audioin.on
  return (
    <section className="ai-lv" aria-label="Levels">
      <header>
        <span className="jam-cap">IN</span>
        <button className={'jam-cap' + (on ? '' : ' off')} aria-pressed={on} onClick={() => jam.update('audioin', { on: !on })} title={on ? 'OUT: what goes to the mix, loops included. Press to silence AUDIO IN' : 'AUDIO IN is off: press to let it out'}>
          {on ? 'OUT' : 'OFF'}
        </button>
      </header>
      <div className="ai-lv-body">
        <Meter node={audioIn.signal} label="Input level" />
        <div className="ai-marks" aria-hidden="true">
          {MARKS.map((m) => (
            <span key={m} style={{ top: (-m / 48) * 100 + '%' }}>
              {m}
            </span>
          ))}
        </div>
        <Meter node={jam.strip.audioin.post} label="Output level" />
      </div>
    </section>
  )
}

// A loop that plays lights its pad: the wave is drawn in ink on it.
const WAVE = { rec: '#ff6a5e', play: '#1c1505', still: '#7d7565' }

/** A loop's shape, its bars and where it is, redrawn every frame. */
function LoopWave({ i }: { i: number }) {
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
      const s = looper.get().slots[i]
      if (!s.length) return
      const lit = s.mode === 'play'
      c.fillStyle = lit ? 'rgba(0, 0, 0, 0.2)' : '#2c2822'
      for (let b = 1; b < s.bars; b++) c.fillRect(Math.round((b / s.bars) * w), 0, 1, h)
      const pos = looper.position(i)
      c.fillStyle = s.mode === 'rec' || s.mode === 'overdub' ? WAVE.rec : pos !== null ? WAVE.play : WAVE.still
      const bars = Math.floor(w / 2)
      const per = s.peaks.length / bars
      for (let k = 0; k < bars; k++) {
        let v = 0
        for (let j = Math.floor(k * per); j < (k + 1) * per; j++) v = Math.max(v, s.peaks[j])
        const half = Math.max(0.5, v * (h / 2 - 1))
        c.fillRect(k * 2, h / 2 - half, 1.25, half * 2)
      }
      if (pos !== null) {
        c.fillStyle = lit ? '#fff' : '#f7d35f'
        c.fillRect(Math.round(pos * (w - 1)), 0, 1, h)
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [i])
  return <canvas ref={canvas} aria-hidden="true" />
}

const sounds = (s: LoopSlot) => s.mode === 'play' || s.mode === 'overdub' || s.mode === 'rec'

function LoopPad({ i, onMenu }: { i: number; onMenu: (el: HTMLElement) => void }) {
  const { slots, active } = useStore(looper)
  const bpm = useStore(clock).bpm
  const s = slots[i]
  const name = LOOPS[i]
  const off = s.length > 0 && s.mode !== 'rec' && Math.abs(s.bpm - bpm) > 0.15
  const word = s.mode === 'rec' ? 'REC' : s.mode === 'overdub' ? 'OVR' : s.mode === 'armed' ? 'WAIT' : !s.length ? '' : off ? s.bpm.toFixed(1) : s.bars + (s.bars > 1 ? ' BARS' : ' BAR')
  return (
    <div
      className={'ai-pad key' + (active === i ? ' selected' : '') + (s.mode === 'play' ? ' playing' : '') + (s.mode === 'rec' || s.mode === 'overdub' ? ' taking' : '')}
      onContextMenu={(e) => {
        e.preventDefault()
        looper.select(i)
        onMenu(e.currentTarget)
      }}
    >
      <button className="ai-pick" aria-pressed={active === i} aria-label={'Loop ' + name} onClick={() => looper.select(i)} title={`Loop ${name}${s.length ? `: ${s.bars} bars at ${s.bpm.toFixed(1)} BPM` : ', empty: pick it and press REC'}. Right-click: level, save, clear`} />
      <div className="ai-pad-head">
        <button
          className={'ai-go' + (s.length ? '' : ' flat') + (sounds(s) ? ' live' : '') + (s.mode === 'armed' ? ' armed' : '')}
          disabled={!s.length}
          onClick={() => {
            looper.select(i)
            void looper.togglePlay(i)
          }}
          aria-label={(sounds(s) ? 'Stop loop ' : 'Play loop ') + name}
          title={sounds(s) ? `Stop loop ${name}` : `Play loop ${name} from the next bar`}
        >
          {s.length ? <Icon name={sounds(s) ? 'stop' : 'play'} size={11} /> : <i />}
        </button>
        <b>{name}</b>
        <span className={off && word === s.bpm.toFixed(1) ? 'off' : ''} title={off ? `Made at ${s.bpm.toFixed(1)} BPM: it will not stay with the JAM at ${bpm.toFixed(1)}` : undefined}>
          {word}
        </span>
      </div>
      <LoopWave i={i} />
    </div>
  )
}

/** Level of a loop, SAVE and CLEAR. */
function LoopPanel({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { slots, active } = useStore(looper)
  const s = slots[active]
  const busy = !s.length || s.mode === 'rec'
  return (
    <EnginePanel anchor={anchor} title={'LOOP ' + LOOPS[active]} tag={<span className="engine-tag">{s.length ? `${s.bars} BAR${s.bars > 1 ? 'S' : ''} · ${s.bpm.toFixed(1)} BPM` : 'EMPTY'}</span>} onClose={onClose} width={350} id="jam_ai_loop">
      <div className="ai-loopset">
        <Knob label="LEVEL" value={s.level} min={0} max={1.25} reset={1} origin={0} format={(v) => Math.round(v * 100) + '%'} onChange={(v) => looper.setLevel(active, v)} />
        <button className="grv-key" disabled={busy} onClick={() => void looper.saveToSampler()} title="As a WAV on the first free pad of the Sampler">
          {s.saved !== null ? `ON PAD ${s.saved + 1}` : 'SAVE TO SAMPLER'}
        </button>
        <button className="grv-key" disabled={!s.length} onClick={() => looper.clear()} title="Empty this loop">
          CLEAR
        </button>
      </div>
    </EnginePanel>
  )
}

function LooperDesk({ onMenu }: { onMenu: (el: HTMLElement) => void }) {
  const { slots, active, bars, post } = useStore(looper)
  const s = slots[active]
  const name = LOOPS[active]
  const armed = (n: LoopSlot['next']) => (s.mode === 'armed' && s.next === n ? ' armed' : '')
  return (
    <section className="ai-loop" aria-label="Looper">
      <div className="ai-keys">
        <button className={'jam-key jam-rec ai-rec' + (s.mode === 'rec' ? ' on' : '') + armed('rec')} onClick={() => void looper.rec()} title={`REC loop ${name}: ${bars} bar${bars > 1 ? 's' : ''} from the next bar, then it plays. Again before the bar: call it off`}>
          <span className="jam-ico" aria-hidden="true">
            <Icon name="rec" size={10} />
          </span>
          REC
        </button>
        <button aria-label="Overdub" className={'jam-key ai-ovr' + (s.mode === 'overdub' ? ' on' : '') + armed('overdub') + armed('end')} disabled={!s.length || s.mode === 'rec'} onClick={() => void looper.overdub()} title={`OVERDUB: play on top of loop ${name} from the next bar; press again to end on a bar`}>
          <Icon name="layers" size={14} />
        </button>
        <button className="jam-key ai-sq" disabled={!s.canUndo} onClick={() => looper.undo()} title="UNDO: take the last overdub back (after REC: empty the loop)" aria-label="Undo">
          <Icon name="undo" size={13} />
        </button>
        <button className="jam-key ai-sq" disabled={!s.length} onClick={() => looper.clear()} title={`Clear loop ${name}`} aria-label="Clear">
          <Icon name="trash" size={13} />
        </button>
        <div className="ai-seg" role="radiogroup" aria-label="Loop length in bars">
          {LOOP_BARS.map((b) => (
            <button key={b} role="radio" aria-checked={bars === b} className={'jam-key' + (bars === b ? ' on' : '')} onClick={() => looper.setBars(b)} title={`LENGTH: REC takes ${b} bar${b > 1 ? 's' : ''}`}>
              {b}
            </button>
          ))}
        </div>
        <div className="ai-seg ai-mode" role="radiogroup" aria-label="Record before or after the effects">
          <button role="radio" aria-checked={!post} className={'jam-key' + (post ? '' : ' on')} onClick={() => looper.setPost(false)} title="PRE: loops are recorded dry, before the effects">
            PRE
          </button>
          <button role="radio" aria-checked={post} className={'jam-key' + (post ? ' on' : '')} onClick={() => looper.setPost(true)} title="POST: loops are recorded with the effects">
            POST
          </button>
        </div>
        <button className="jam-key ai-more" onClick={(e) => onMenu(e.currentTarget)} title={`Loop ${name}: level, save to the Sampler, clear`} aria-label={`Loop ${name}: more`}>
          ⋯
        </button>
      </div>
      <div className="ai-pads">
        {LOOPS.map((n, i) => (
          <LoopPad key={n} i={i} onMenu={onMenu} />
        ))}
      </div>
    </section>
  )
}

/** The input's last error already told, so opening the page again does not repeat it. */
let told: string | null = null

type Open = { what: 'setup' | 'loop' | number; anchor: HTMLElement }

export function AudioInPage() {
  const [open, setOpen] = useState<Open | null>(null)
  const inputError = useStore(audioIn).error
  const loopError = useStore(looper).error
  useEffect(() => {
    if (inputError && inputError !== told) toast.warn('AUDIO IN', inputError, { key: 'audioin' })
    told = inputError
  }, [inputError])
  useEffect(() => {
    if (!loopError) return
    toast.warn('LOOPER', loopError, { key: 'looper' })
    looper.dismissError()
  }, [loopError])
  /** The key that opened a panel closes it too. */
  const show = (what: Open['what']) => (anchor: HTMLElement) => setOpen((o) => (o?.what === what ? null : { what, anchor }))
  const close = () => setOpen(null)
  return (
    <div className="ai">
      <InputColumn onSetup={show('setup')} />
      <div className="ai-main">
        <div className="ai-top">
          <section className="ai-fx" aria-label="Input effects">
            {Array.from({ length: SLOT_COUNT }, (_, i) => (
              <FxUnit key={i} i={i} onEdit={show(i)} />
            ))}
          </section>
          <Levels />
        </div>
        <LooperDesk onMenu={show('loop')} />
      </div>
      {open?.what === 'setup' && <SetupPanel anchor={open.anchor} onClose={close} />}
      {open?.what === 'loop' && <LoopPanel anchor={open.anchor} onClose={close} />}
      {typeof open?.what === 'number' && <FxPanel key={open.what} i={open.what} anchor={open.anchor} onClose={close} />}
    </div>
  )
}
