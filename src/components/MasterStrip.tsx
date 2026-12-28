import { useEffect, useRef, type ReactNode } from 'react'
import { mixer, isolator } from '../desk'
import { useStore } from '../store'
import { ui } from '../ui'
import { Knob } from './Knob'
import { compGr, limGr } from './MasterPanel'
import { LUFS_TARGET, masterLoudness } from '../engine/loudness'
import { Tag } from './icons'

/**
 * The master section of the mixer, the way a sound system desk has it: VU needles on top, the
 * isolator (bass / mid / top with KILL) beside the fader, then the sound system column — PESO (sub),
 * DROP, and the COMP / LIM switches with their reduction lights. Settings that are set once and
 * left alone (band splits, PESO frequency, compressor preset, limiter ceiling) open with a right click.
 */

/** dB of an isolator band level (0..1.5), −∞ when off. */
const bandDb = (v: number) => (v < 0.02 ? '−∞' : (20 * Math.log10(v) > 0 ? '+' : '') + (20 * Math.log10(v)).toFixed(1) + ' dB')

/**
 * One titled area of the master: its name on top, the controls under it, and "⋯" (or a right click)
 * for the settings that are set once and left alone.
 */
export function MixSection({
  title,
  note,
  className = '',
  more,
  moreLabel,
  children,
}: {
  title: string
  /** A few smaller words after the title. */
  note?: string
  className?: string
  more?: (e: React.MouseEvent) => void
  moreLabel?: string
  children: ReactNode
}) {
  return (
    <section className={'mx-sec ' + className} aria-label={note ? title + ', ' + note : title}>
      <header className="mx-sec-head">
        <span>
          {title}
          {note && <small> – {note}</small>}
        </span>
        {more && (
          <button className="mx-sec-more" aria-label={moreLabel} title={moreLabel} onClick={more}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <circle cx="3" cy="8" r="1.6" fill="currentColor" />
              <circle cx="8" cy="8" r="1.6" fill="currentColor" />
              <circle cx="13" cy="8" r="1.6" fill="currentColor" />
            </svg>
          </button>
        )}
      </header>
      <div className="mx-sec-body">{children}</div>
    </section>
  )
}

/**
 * The isolator as part of the master channel strip, like a deck's EQ: HIGH, MID and LOW of the whole
 * mix in one column beside the master fader, each with its own KILL. Where the bands split is set in
 * the Master tab.
 */
export function MasterIsoColumn() {
  const i = useStore(isolator)
  const bands = [
    { key: 'top', label: 'HIGH', kill: i.killTop },
    { key: 'mid', label: 'MID', kill: i.killMid },
    { key: 'low', label: 'LOW', kill: i.killLow },
  ] as const
  return (
    <div className="mx-isocol" role="group" aria-label="Master isolator">
      {bands.map((b) => (
        <div key={b.key} className={'mx-isoband' + (b.kill ? ' killed' : '')}>
          <Knob
            label={b.label}
            value={i[b.key]}
            min={0}
            max={1.5}
            reset={1}
            format={bandDb}
            onChange={(v) => isolator.update({ [b.key]: v })}
          />
          <button
            className={'mx-kill' + (b.kill ? ' on' : '')}
            aria-pressed={b.kill}
            onClick={() => isolator.kill(b.key, !b.kill)}
            title={'KILL: cuts the ' + b.label.toLowerCase() + ' of the whole mix (press again to bring it back)'}
          >
            <Tag icon="kill">KILL</Tag>
          </button>
        </div>
      ))}
    </div>
  )
}

/**
 * The master's little display: live loudness (short-term LUFS, against the AUTO LUFS target) and how
 * many dB COMP and LIMIT are taking off right now. Updated ten times a second, without re-rendering.
 */
export function MasterReadout() {
  const lufs = useRef<HTMLElement>(null)
  const delta = useRef<HTMLElement>(null)
  const comp = useRef<HTMLElement>(null)
  const lim = useRef<HTMLElement>(null)
  const compDb = useRef<HTMLElement>(null)
  const limDb = useRef<HTMLElement>(null)
  useEffect(() => {
    const meter = masterLoudness(mixer.ctx, mixer.masterOut)
    const stop = meter.watch()
    let shownC = 0
    let shownL = 0
    const t = window.setInterval(() => {
      const v = meter.value
      if (lufs.current) lufs.current.textContent = v === null ? '—' : v.toFixed(1)
      if (delta.current) {
        const off = v === null ? null : v - LUFS_TARGET
        delta.current.textContent = off === null ? 'target ' + LUFS_TARGET : (off > 0 ? '+' : '') + off.toFixed(1) + ' vs ' + LUFS_TARGET
        delta.current.className = off !== null && Math.abs(off) > 3 ? 'far' : ''
      }
      const c = -Math.min(0, compGr())
      const l = -Math.min(0, limGr())
      shownC = c > shownC ? c : shownC * 0.8 + c * 0.2
      shownL = l > shownL ? l : shownL * 0.8 + l * 0.2
      comp.current?.style.setProperty('transform', `scaleX(${Math.min(1, shownC / 12)})`)
      lim.current?.style.setProperty('transform', `scaleX(${Math.min(1, shownL / 12)})`)
      if (compDb.current) compDb.current.textContent = shownC < 0.05 ? '0.0' : '−' + shownC.toFixed(1)
      if (limDb.current) limDb.current.textContent = shownL < 0.05 ? '0.0' : '−' + shownL.toFixed(1)
    }, 100)
    return () => {
      window.clearInterval(t)
      stop()
    }
  }, [])
  return (
    <div className="mx-readout" role="group" aria-label="Master loudness and gain reduction" title="Live loudness of the master (last 3 s) and how much COMP and LIMIT are taking off">
      <div className="mx-lufs">
        <b ref={lufs}>—</b>
        <small>LUFS</small>
      </div>
      <em ref={delta}>target {LUFS_TARGET}</em>
      <div className="mx-grrow">
        <span>COMP</span>
        <i className="mx-grbar">
          <i ref={comp} />
        </i>
        <b ref={compDb}>0.0</b>
      </div>
      <div className="mx-grrow">
        <span>LIM</span>
        <i className="mx-grbar">
          <i ref={lim} />
        </i>
        <b ref={limDb}>0.0</b>
      </div>
    </div>
  )
}

/** VU angle (degrees) for a level in VU, the needle sweeping -20 … +3 VU over 96°. */
const vuAngle = (vu: number) => -48 + (Math.min(3, Math.max(-20, vu)) + 20) * (96 / 23)

/** Arc of the red zone, from `from` to `to` VU. */
function arcPath(from: number, to: number): string {
  const p = (m: number) => {
    const a = (vuAngle(m) * Math.PI) / 180
    return [40 + 34 * Math.sin(a), 46 - 34 * Math.cos(a)]
  }
  const [x1, y1] = p(from)
  const [x2, y2] = p(to)
  return `M${x1} ${y1}A34 34 0 0 1 ${x2} ${y2}`
}

/** Two needle VU meters, left and right, of the sound leaving the master; the red light is the peak. */
export function VuPair() {
  const needles = useRef<(SVGLineElement | null)[]>([])
  const peak = useRef<HTMLElement>(null)
  useEffect(() => {
    const ctx = mixer.ctx
    const split = ctx.createChannelSplitter(2)
    const master = mixer.masterOut // the same node on the way out, whoever's it is by then
    master.connect(split)
    const an = [0, 1].map((i) => {
      const a = ctx.createAnalyser()
      a.fftSize = 2048
      split.connect(a, i)
      return a
    })
    const buf = new Float32Array(2048)
    const angle = [-48, -48]
    let raf = 0
    let hot = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      an.forEach((a, i) => {
        a.getFloatTimeDomainData(buf)
        let sum = 0
        let top = 0
        for (let k = 0; k < buf.length; k++) {
          sum += buf[k] * buf[k]
          top = Math.max(top, Math.abs(buf[k]))
        }
        if (top > 0.89) hot = performance.now() + 600
        const vu = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-9) + 18 // dB relative to 0 VU
        angle[i] += (vuAngle(vu) - angle[i]) * 0.12 // needle ballistics, about 300 ms
        needles.current[i]?.setAttribute('transform', `rotate(${angle[i]} 40 46)`)
      })
      peak.current?.classList.toggle('on', performance.now() < hot)
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      master.disconnect(split)
      split.disconnect()
    }
  }, [])
  const marks = [-20, -10, -7, -5, -3, -1, 0, 1, 2, 3]
  return (
    <div className="mx-vu" title="Master level, left and right. The red light comes on near the limit">
      {['L', 'R'].map((side, i) => (
        <svg key={side} viewBox="0 0 80 50" className="vu-face" role="img" aria-label={'VU ' + side}>
          <defs>
            {/* A faint warm glow from under the needle, like a dimmed lamp behind the scale. */}
            <radialGradient id={'vu-glow-' + side} cx="50%" cy="100%" r="80%">
              <stop offset="0%" stopColor="#f5a524" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#f5a524" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect x="0" y="0" width="80" height="50" rx="1.5" className="vu-bg" />
          <rect x="1" y="1" width="78" height="48" rx="1" className="vu-glow" fill={'url(#vu-glow-' + side + ')'} />
          {marks.map((m) => {
            const a = (vuAngle(m) * Math.PI) / 180
            const r2 = m === 0 || m === -20 || m === 3 ? 28 : 31
            return (
              <line
                key={m}
                x1={40 + 34 * Math.sin(a)}
                y1={46 - 34 * Math.cos(a)}
                x2={40 + r2 * Math.sin(a)}
                y2={46 - r2 * Math.cos(a)}
                className={m > 0 ? 'vu-red' : 'vu-mark'}
              />
            )
          })}
          <path d={arcPath(0, 3)} className="vu-redarc" />
          <text x="7" y="15" className="vu-txt">
            {side}
          </text>
          <line
            ref={(el) => (needles.current[i] = el)}
            x1="40"
            y1="46"
            x2="40"
            y2="10"
            className="vu-needle"
            transform="rotate(-48 40 46)"
          />
          <circle cx="40" cy="46" r="3" className="vu-hub" />
        </svg>
      ))}
      <i ref={peak} className="vu-peak" aria-hidden="true" />
    </div>
  )
}

/** Light of a dynamics switch: brighter the more it is pressing the sound down. */
function GrLight({ read }: { read: () => number }) {
  const dot = useRef<HTMLElement>(null)
  useEffect(() => {
    let raf = 0
    let shown = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const r = -Math.min(0, read())
      shown = r > shown ? r : shown * 0.9 + r * 0.1
      // How much it presses, 0.25…1: the stylesheet turns it into the light's strength.
      dot.current?.style.setProperty('--gr', String(Math.min(1, 0.25 + shown / 6)))
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [read])
  return <i ref={dot} className="mx-gr" aria-hidden="true" />
}

/**
 * Automatic processing of the master, each switched on its own: AUTO COMP (compressor whose make-up
 * gain follows by itself, so a preset change never jumps the level), AUTO LIMIT (the peaks never pass
 * the ceiling) and AUTO LUFS (every track brought to the same loudness, gliding while it plays).
 * Their settings are in the Master tab ("⋯").
 */
export function AutoSection() {
  const m = useStore(mixer)
  const d = m.dynamics
  const set = mixer.setDynamics.bind(mixer)
  const allOn = d.comp && d.lim && m.loudMatch
  const anyOn = d.comp || d.lim || m.loudMatch
  return (
    <div className="mx-autorow" role="group" aria-label="Automatic processing">
      {/* AUTO itself is a toggle: all three on at once, or all off. */}
      <button
        className={'mx-autocap' + (allOn ? ' on' : anyOn ? ' part' : '')}
        aria-pressed={allOn}
        onClick={() => {
          const on = !anyOn
          set(on ? { comp: true, autoGain: true, lim: true } : { comp: false, lim: false })
          mixer.setLoudMatch(on)
        }}
        title={anyOn ? 'AUTO: switch all three off' : 'AUTO: switch COMP, LIMIT and LUFS on together'}
      >
        AUTO
      </button>
      <button
        className={'mx-dyn-btn' + (d.comp ? ' on' : '')}
        aria-pressed={d.comp}
        onClick={() => set(d.comp ? { comp: false } : { comp: true, autoGain: true })}
        title="AUTO COMP: a fuller, steadier mix; its make-up gain follows by itself, so changing the preset never jumps the volume (the light shows how much it squeezes)"
      >
        {d.comp ? <GrLight read={compGr} /> : <i className="mx-gr off" aria-hidden="true" />}
        COMP
      </button>
      <button
        className={'mx-dyn-btn' + (d.lim ? ' on' : '')}
        aria-pressed={d.lim}
        onClick={() => set({ lim: !d.lim })}
        title="AUTO LIMIT: holds the peaks so the master never goes over its ceiling (the light shows when it holds)"
      >
        {d.lim ? <GrLight read={limGr} /> : <i className="mx-gr off" aria-hidden="true" />}
        LIMIT
      </button>
      <button
        className={'mx-dyn-btn' + (m.loudMatch ? ' on' : '')}
        aria-pressed={m.loudMatch}
        onClick={() => mixer.setLoudMatch(!m.loudMatch)}
        title="AUTO LUFS: every track is measured as it loads and brought to the same loudness on its deck; a change while it plays glides over a few seconds"
      >
        <i className={'mx-gr' + (m.loudMatch ? '' : ' off')} aria-hidden="true" />
        LUFS
      </button>
      <button
        className="mx-sec-more mx-auto-more"
        aria-label="Compressor, limiter, loudness and isolator settings (Master tab, below)"
        title="Compressor, limiter, loudness and isolator settings (Master tab, below)"
        onClick={() => ui.open('master')}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <circle cx="3" cy="8" r="1.6" fill="currentColor" />
          <circle cx="8" cy="8" r="1.6" fill="currentColor" />
          <circle cx="13" cy="8" r="1.6" fill="currentColor" />
        </svg>
      </button>
    </div>
  )
}
