import { useEffect, useRef, useState, type ReactNode } from 'react'
import { mixer } from '../engine/mixer'
import { COMP_PRESETS, LIMITS } from '../engine/dynamics'
import { deckA, deckB } from '../engine/deck'
import { LUFS_TARGET, masterLoudness } from '../engine/loudness'
import { useStore } from '../store'
import { ui } from '../ui'
import { Knob } from './Knob'
import { DB_MARKS, Meter, Scale } from './Meter'
import { Fader } from './StemDesk'
import { isolator } from '../engine/isolator'
import { outboard } from '../engine/outboard'
import { Tag, namedIcon } from './icons'

/** Value ↔ 0..1 on a log scale, for times and ratios (fine control where it matters). */
const toLog = (v: number, lo: number, hi: number) => Math.log(v / lo) / Math.log(hi / lo)
const fromLog = (t: number, lo: number, hi: number) => lo * Math.pow(hi / lo, t)
const ms = (s: number) => (s < 0.01 ? (s * 1000).toFixed(1) : Math.round(s * 1000)) + ' ms'
const dB = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB'
const pct = (v: number) => Math.round(v * 100) + '%'
const hzText = (hz: number) => (hz >= 1000 ? (hz / 1000).toFixed(1) + ' kHz' : Math.round(hz) + ' Hz')
/** dB of an isolator band level (0..1.5), −∞ when off. */
const bandDb = (v: number) => (v < 0.02 ? '−∞' : (20 * Math.log10(v) > 0 ? '+' : '') + (20 * Math.log10(v)).toFixed(1) + ' dB')
/** The master fader's gain in dB. */
const faderDb = (v: number) => (v < 0.001 ? '−∞ dB' : (20 * Math.log10(v)).toFixed(1).replace('-', '−') + ' dB')

/** How much a stage is pulling the level down right now: a bar growing from the left, 0 to -12 dB. */
export function Reduction({ read, label }: { read: () => number; label: string }) {
  const bar = useRef<HTMLElement>(null)
  const text = useRef<HTMLElement>(null)
  useEffect(() => {
    let raf = 0
    let shown = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const r = Math.min(0, read())
      shown = r < shown ? r : shown * 0.85 + r * 0.15
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, -shown / 12)})`
      if (text.current) text.current.textContent = (shown > -0.05 ? '0.0' : shown.toFixed(1)) + ' dB'
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [read])
  return (
    <div className="mf-gr" role="img" aria-label={label}>
      <span>GR</span>
      <div className="mf-gr-track">
        <i ref={bar} />
      </div>
      <b ref={text}>0.0 dB</b>
    </div>
  )
}

/** The make-up gain auto mode is using, read a few times a second while it runs. */
function useAutoGain(on: boolean): number {
  const [gain, setGain] = useState(mixer.dynamics.autoMakeup)
  useEffect(() => {
    if (!on) return
    const t = window.setInterval(() => setGain(Math.round(mixer.dynamics.autoMakeup * 10) / 10), 250)
    return () => window.clearInterval(t)
  }, [on])
  return gain
}

export const compGr = () => mixer.dynamics.compReduction
export const limGr = () => mixer.dynamics.limReduction

/** Live loudness of the master, against the AUTO LUFS target (updated ten times a second). */
export function LufsReadout() {
  const value = useRef<HTMLElement>(null)
  useEffect(() => {
    const meter = masterLoudness(mixer.ctx, mixer.masterOut)
    const stop = meter.watch()
    const t = window.setInterval(() => {
      const v = meter.value
      if (value.current) {
        value.current.textContent = v === null ? '—' : v.toFixed(1)
        value.current.classList.toggle('far', v !== null && Math.abs(v - LUFS_TARGET) > 3)
      }
    }, 100)
    return () => {
      window.clearInterval(t)
      stop()
    }
  }, [])
  return (
    <div className="md-lufs" title="Live loudness of the master (last 3 s)">
      <small>LUFS</small>
      <b ref={value}>—</b>
      <em>TARGET {LUFS_TARGET.toFixed(1)}</em>
    </div>
  )
}

const ICONS: Record<'levels' | 'sliders' | 'speaker' | 'phones', ReactNode> = {
  levels: <path d="M3 10v4M7.5 6v12M12 9v6M16.5 4v16M21 10v4" />,
  sliders: <path d="M6 3v10M6 19v2M12 3v3M12 12v9M18 3v8M18 17v4M3.5 16h5M9.5 9h5M15.5 14h5" />,
  speaker: <path d="M4 9v6h4l5 4V5L8 9H4Zm12.5-.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />,
  phones: <path d="M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H5a1 1 0 0 1-1-1v-5Zm16 0h-3v6h2a1 1 0 0 0 1-1v-5Z" />,
}

function Head({ icon, title, sub }: { icon: keyof typeof ICONS; title: string; sub: string }) {
  return (
    <header className="mr-head">
      <span className="mr-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {ICONS[icon]}
        </svg>
      </span>
      <div>
        <b>{title}</b>
        <small>{sub}</small>
      </div>
    </header>
  )
}

/** An on/off key of a stage, with its light. */
function Power({ on, label, title, onClick, light }: { on: boolean; label: string; title: string; onClick: () => void; light?: ReactNode }) {
  return (
    <button className={'mr-key mr-power' + (on ? ' on' : '')} aria-pressed={on} onClick={onClick} title={title}>
      {light ?? <i className="mr-light" aria-hidden="true" />}
      {label}
    </button>
  )
}

/** Loudness match: every file track at the same loudness (LUFS), whatever level it was mastered at. */
function LoudnessUnit() {
  const on = useStore(mixer).loudMatch
  const a = useStore(deckA)
  const b = useStore(deckB)
  const row = (name: 'A' | 'B', s: typeof a, match: number) => {
    const measured = s.kind !== 'none' && s.lufs !== null
    return (
      <div key={name} className={'mr-deck ' + name.toLowerCase()}>
        <b>{name}</b>
        {measured ? (
          <>
            <span>{s.lufs!.toFixed(1)} LUFS</span>
            <em>{on ? '→ ' + dB(match) : 'as it is'}</em>
          </>
        ) : (
          <span className="mr-none">{s.kind === 'none' ? 'no track' : s.kind === 'local' ? 'measuring…' : 'not measurable (stream)'}</span>
        )}
      </div>
    )
  }
  return (
    <section className="mr-unit mr-loud" aria-label="Loudness match">
      <Head icon="levels" title="LOUDNESS MATCH" sub="Auto level between the decks" />
      <div className="mr-line">
        <Power
          on={on}
          label="AUTO LUFS"
          onClick={() => mixer.setLoudMatch(!on)}
          title={'Every track is measured (LUFS) as it loads and brought to ' + LUFS_TARGET + ' LUFS on its deck, so the next tune is never louder or quieter than the last. GAIN still trims on top.'}
        />
        <span className="mr-note">Target {LUFS_TARGET.toFixed(1)} LUFS</span>
      </div>
      <div className="mr-decks">
        {row('A', a, deckA.matchDb)}
        {row('B', b, deckB.matchDb)}
      </div>
    </section>
  )
}

/**
 * The isolator of the whole mix (the same one as beside the master fader), where it splits its bands,
 * and WEIGHT, the sub-bass lift of the sound system. `bands` off: only the set-and-forget settings
 * (the pop-up over the mixer, where the bands are already in view).
 */
function IsolatorUnit({ bands }: { bands: boolean }) {
  const i = useStore(isolator)
  const o = useStore(outboard)
  const list = [
    { key: 'top', label: 'HIGH', kill: i.killTop },
    { key: 'mid', label: 'MID', kill: i.killMid },
    { key: 'low', label: 'LOW', kill: i.killLow },
  ] as const
  return (
    <section className="mr-unit mr-iso" aria-label="Isolator and weight">
      <Head icon="levels" title="ISOLATOR" sub="Bands and weight" />
      {bands && (
        <div className="mr-bands">
          {list.map((b) => (
            <div key={b.key} className={'mr-band' + (b.kill ? ' killed' : '')}>
              <Knob label={b.label} value={i[b.key]} min={0} max={1.5} reset={1} format={bandDb} onChange={(v) => isolator.update({ [b.key]: v })} />
              <button
                className={'md-kill mr-kill' + (b.kill ? ' on' : '')}
                aria-pressed={b.kill}
                onClick={() => isolator.kill(b.key, !b.kill)}
                title={'KILL: cuts the ' + b.label.toLowerCase() + ' of the whole mix (press again to bring it back)'}
              >
                <Tag icon="kill">KILL</Tag>
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="mr-knobs mr-tone">
        <Knob label="CUT ↓" value={i.lowHz} min={60} max={400} reset={200} format={hzText} onChange={(v) => isolator.update({ lowHz: v })} />
        <Knob label="CUT ↑" value={i.highHz} min={1500} max={8000} reset={3000} format={hzText} onChange={(v) => isolator.update({ highHz: v })} />
        <Knob
          label="WEIGHT"
          value={o.weight}
          min={0}
          max={1}
          reset={0.3}
          format={(v) => '+' + (v * 9).toFixed(1) + ' dB'}
          onChange={(v) => outboard.update({ weight: v })}
        />
        <Knob label="FREQ" value={o.weightHz} min={40} max={120} reset={60} format={(v) => Math.round(v) + ' Hz'} onChange={(v) => outboard.update({ weightHz: v })} />
      </div>
    </section>
  )
}

function CompressorUnit() {
  const d = useStore(mixer).dynamics
  const set = mixer.setDynamics.bind(mixer)
  const [aLo, aHi] = LIMITS.attack
  const [rLo, rHi] = LIMITS.release
  const [qLo, qHi] = LIMITS.ratio
  const autoGain = useAutoGain(d.comp && d.autoGain)
  return (
    <section className="mr-unit mr-comp" aria-label="Master compressor">
      <Head icon="sliders" title="COMPRESSOR" sub="Dynamics, glue and punch" />
      <div className="mr-line mr-presets">
        <Power
          on={d.comp}
          label="COMP"
          onClick={() => set({ comp: !d.comp })}
          title="Compressor: a fuller, steadier mix. Aim for 2 to 6 dB of gain reduction"
        />
        <div className="mr-presetgroup" role="group" aria-label="Compressor presets">
          {COMP_PRESETS.map((p) => (
            <button
              key={p.name}
              className={'mr-key' + (d.preset === p.name ? ' on' : '')}
              aria-pressed={d.preset === p.name}
              title={p.hint}
              onClick={() => set({ ...p.set, preset: p.name, comp: true })}
            >
              <Tag opt icon={namedIcon(p.name)}>{p.name === 'Sound system' ? 'SYSTEM' : p.name.toUpperCase()}</Tag>
            </button>
          ))}
        </div>
      </div>
      <div className="mr-knobs">
        <Knob
          label="THRESHOLD"
          value={d.threshold}
          min={LIMITS.threshold[0]}
          max={LIMITS.threshold[1]}
          reset={-18}
          format={dB}
          onChange={(v) => set({ threshold: v })}
        />
        <Knob
          label="RATIO"
          value={toLog(d.ratio, qLo, qHi)}
          min={0}
          max={1}
          reset={toLog(2, qLo, qHi)}
          format={(t) => fromLog(t, qLo, qHi).toFixed(1) + ':1'}
          onChange={(t) => set({ ratio: fromLog(t, qLo, qHi) })}
        />
        <Knob
          label="ATTACK"
          value={toLog(d.attack, aLo, aHi)}
          min={0}
          max={1}
          reset={toLog(0.03, aLo, aHi)}
          format={(t) => ms(fromLog(t, aLo, aHi))}
          onChange={(t) => set({ attack: fromLog(t, aLo, aHi) })}
        />
        <Knob
          label="RELEASE"
          value={toLog(d.release, rLo, rHi)}
          min={0}
          max={1}
          reset={toLog(0.25, rLo, rHi)}
          format={(t) => ms(fromLog(t, rLo, rHi))}
          onChange={(t) => set({ release: fromLog(t, rLo, rHi) })}
        />
        <div className="mr-gain">
          <Knob
            label="GAIN"
            value={d.autoGain ? autoGain : d.makeup}
            min={LIMITS.makeup[0]}
            max={LIMITS.makeup[1]}
            reset={2}
            format={dB}
            onChange={(v) => set({ makeup: v, autoGain: false })}
          />
          <button
            className={'mr-key mr-auto' + (d.autoGain ? ' on' : '')}
            aria-pressed={d.autoGain}
            aria-label="Auto gain"
            onClick={() => set({ autoGain: !d.autoGain, makeup: d.autoGain ? Math.round(autoGain * 10) / 10 : d.makeup })}
            title="Auto gain: the compressed mix stays as loud as it came in, so switching presets (Soft → Radio) never jumps in volume. Turning GAIN by hand switches it off"
          >
            <Tag icon="spark">AUTO</Tag>
          </button>
        </div>
      </div>
      <div className="mr-foot">
        <span className="mr-note">
          {d.threshold.toFixed(0)} dB · {d.ratio.toFixed(1)}:1 · {dB(d.autoGain ? autoGain : d.makeup)}
          {d.autoGain ? ' auto' : ''}
          {d.comp ? '' : ' · off: the sound passes untouched'}
        </span>
        <Reduction read={compGr} label="Compressor gain reduction" />
      </div>
    </section>
  )
}

function LimiterUnit() {
  const d = useStore(mixer).dynamics
  const set = mixer.setDynamics.bind(mixer)
  const [lrLo, lrHi] = LIMITS.limRelease
  return (
    <section className="mr-unit mr-lim" aria-label="Master limiter">
      <Head icon="levels" title="LIMITER" sub="Final ceiling" />
      <div className="mr-line">
        <Power
          on={d.lim}
          label="LIMITER"
          onClick={() => set({ lim: !d.lim })}
          title="Limiter: nothing goes over the ceiling. If it keeps reducing more than 3 dB, turn the master down"
        />
      </div>
      <div className="mr-knobs">
        <Knob
          label="CEILING"
          value={d.ceiling}
          min={LIMITS.ceiling[0]}
          max={LIMITS.ceiling[1]}
          reset={-1}
          format={dB}
          onChange={(v) => set({ ceiling: v })}
        />
        <Knob
          label="RELEASE"
          value={toLog(d.limRelease, lrLo, lrHi)}
          min={0}
          max={1}
          reset={toLog(0.08, lrLo, lrHi)}
          format={(t) => ms(fromLog(t, lrLo, lrHi))}
          onChange={(t) => set({ limRelease: fromLog(t, lrLo, lrHi) })}
        />
      </div>
      <div className="mr-foot">
        <span className="mr-note">{d.lim ? 'Ceiling ' + dB(d.ceiling) : 'Off: peaks may distort'}</span>
        <Reduction read={limGr} label="Limiter gain reduction" />
      </div>
    </section>
  )
}

/** The master fader with its meter and the live loudness: the same level as the fader of the mixer. */
function OutputUnit() {
  const master = useStore(mixer).master
  return (
    <section className="mr-unit mr-out" aria-label="Master output">
      <Head icon="speaker" title="MASTER OUTPUT" sub="Level and metering" />
      <div className="mr-outbody">
        <div className="mr-meter">
          <div aria-hidden="true">
            <span>L</span>
            <span>R</span>
          </div>
          <Meter node={mixer.masterOut} label="Master level (left and right)" stereo />
        </div>
        <Scale marks={DB_MARKS} className="db" />
        <div className="mr-fader">
          <Fader value={master} onChange={(v) => mixer.setMaster(v)} label="Master" reset={0.8} />
          <output>{faderDb(master)}</output>
        </div>
        <LufsReadout />
      </div>
    </section>
  )
}

/** The headphones: their volume and the cue / master mix. Nothing here touches the master. */
function MonitorUnit() {
  const m = useStore(mixer)
  return (
    <section className="mr-unit mr-phones" aria-label="Headphones and cue">
      <Head icon="phones" title="HEADPHONES / CUE" sub="Monitor and preview: it does not affect the master" />
      <div className={'mr-phoneknobs' + (m.hpDevice ? '' : ' bypassed')}>
        <Knob label="VOL" value={m.hpVolume} min={0} max={1} reset={0.8} format={pct} onChange={(v) => mixer.setHeadphoneVolume(v)} />
        <Knob
          label="MIX"
          value={m.cueMix}
          min={0}
          max={1}
          reset={0}
          format={(v) => (v < 0.03 ? 'CUE' : v > 0.97 ? 'MASTER' : pct(1 - v) + ' cue')}
          onChange={(v) => mixer.setCueMix(v)}
        />
      </div>
      {!m.hpDevice && (
        <button className="mr-key mr-pick" onClick={() => ui.openSettings('audio')} title="Settings › Audio">
          <Tag icon="phones">PHONES OUT</Tag>
        </button>
      )}
    </section>
  )
}

/**
 * The master as a rack, left to right the way the sound goes: loudness match on the decks, isolator
 * and weight, compressor, limiter, the output; under them the headphones, which are a side road.
 * `compact` is the pop-up over the mixer: no output or headphones there, the mixer already shows them.
 */
export function MasterPanel({ compact = false }: { compact?: boolean }) {
  return (
    <div className={'mr' + (compact ? ' compact' : '')}>
      <div className="mr-rack">
        <LoudnessUnit />
        <IsolatorUnit bands={!compact} />
        <CompressorUnit />
        <LimiterUnit />
        {!compact && <OutputUnit />}
      </div>
      {!compact && <MonitorUnit />}
    </div>
  )
}
