import { mic, VOICE_PRESETS, VOICE_TIMES, type VoiceTime } from '../engine/mic'
import { mixer } from '../engine/mixer'
import { useStore } from '../store'
import { ui } from '../ui'
import { Knob } from './Knob'
import { Meter } from './Meter'
import { Tag, type IconName } from './icons'

const PRESET_ICON: Record<string, IconName> = { clean: 'drop', dub: 'echo', radio: 'radio', mega: 'megaphone' }
const PRESET_SHORT: Record<string, string> = { mega: 'MEGA' }

const pct = (v: number) => Math.round(v * 100) + '%'

function MicGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="9" y="2.5" width="6" height="12" rx="3" fill="currentColor" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3.5M8.5 21.5h7" />
    </svg>
  )
}

/**
 * The MC's voice, in full (the MIC page of the mixer): on air with level, duck and signal; ready-made
 * voices; its own tape echo with a THROW; and one column with the voice's effects.
 */
export function VoicePanel() {
  const m = useStore(mic)
  const io = useStore(mixer)
  const preset = mic.preset
  const hold = {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      mic.throwVoice(true)
    },
    onPointerUp: () => mic.throwVoice(false),
    onPointerCancel: () => mic.throwVoice(false),
  }
  const gone = !!io.inputDevice && !io.inputs.some((d) => d.id === io.inputDevice)
  return (
    <div className="mic-desk">
      <section className="mic-main" aria-label="Mic">
        <header className="mic-head">
          <span className="mic-badge">
            <MicGlyph />
          </span>
          <div className="mic-title">
            <b>MIC</b>
            <small className={m.error ? 'err' : ''}>{m.error ? 'No access' : m.talk ? 'On air' : 'Closed'}</small>
          </div>
          <select
            className="mic-input"
            value={m.source === 'phone' ? 'phone' : io.inputDevice}
            disabled={m.source === 'phone'}
            aria-label="Mic input"
            title="Where the mic comes in: the interface's (XLR / jack) or the Mac's mic"
            onChange={(e) => {
              mixer.setInputDevice(e.target.value)
              void mic.reopen()
            }}
          >
            {m.source === 'phone' && <option value="phone">Phone mic (Wi-Fi)</option>}
            <option value="">System default</option>
            {gone && <option value={io.inputDevice}>Saved input (not connected)</option>}
            {io.inputs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
          <button
            className="mic-more"
            onClick={() => ui.openSettings('audio')}
            title="Mic input and its settings (Settings › Audio)"
            aria-label="Mic input settings"
          >
            ⋯
          </button>
        </header>

        <div className="mic-live">
          <button
            className={'mic-talk' + (m.talk ? ' on' : '') + (m.speaking ? ' speaking' : '') + (m.error ? ' err' : '')}
            aria-pressed={m.talk}
            onClick={() => {
              if (m.error && /Privacidade|Privacy/.test(m.error)) mic.openSettings()
              mic.setTalk(!m.talk)
            }}
            title={m.error ?? (m.talk ? 'Close the mic' : 'Open the mic to the floor')}
          >
            <i aria-hidden="true" />
            <MicGlyph />
            <b>{m.talk ? 'ON AIR' : m.error ? 'NO MIC' : 'TALK'}</b>
          </button>
          <div className="mic-live-side">
            <div className="mic-live-knobs">
              <Knob label="LEVEL" value={m.level} min={0} max={1.5} reset={1} format={pct} onChange={(v) => mic.update({ level: v })} />
              <Knob
                label="DUCK"
                value={m.duck}
                min={0}
                max={1}
                reset={0.5}
                format={(v) => (v < 0.02 ? 'never' : '−' + Math.round(-20 * Math.log10(1 - v * 0.75)) + ' dB')}
                onChange={(v) => mic.update({ duck: v })}
              />
            </div>
            <div className="mic-signal" title="The signal coming from the mic (moves once the mic is open)">
              <Meter node={mic.signal} label="Mic signal" across />
            </div>
          </div>
        </div>

        <div className="mic-block">
          <h4>MIC PRESETS</h4>
          <div className="mic-presets">
            {VOICE_PRESETS.map((p) => (
              <button
                key={p.id}
                className={'mic-key' + (preset === p.id ? ' on' : '')}
                aria-pressed={preset === p.id}
                onClick={() => mic.usePreset(p.id)}
              >
                <Tag icon={PRESET_ICON[p.id]}>{PRESET_SHORT[p.id] ?? p.label}</Tag>
              </button>
            ))}
          </div>
        </div>

        <div className="mic-block">
          <h4>MIC ECHO</h4>
          <div className="mic-echo">
            <button
              className={'mic-key mic-throw' + (m.throwing ? ' on' : '')}
              {...hold}
              title="Hold: the voice goes fully into the echo (opens the mic). Let go and the repeats carry on"
            >
              <Tag icon="throw">THROW</Tag>
            </button>
            <select
              className="mic-time"
              value={m.time}
              aria-label="Mic echo time"
              title="Mic echo time: same as the tape echo, or a beat division for the mic only"
              onChange={(e) => mic.update({ time: e.target.value as VoiceTime })}
            >
              {VOICE_TIMES.map((t) => (
                <option key={t} value={t}>
                  {t === 'rack' ? 'Same as Tape Echo' : t}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <section className="mic-fx" aria-label="Mic effects">
        <Knob label="SEND" value={m.echo} min={0} max={1} reset={0.4} format={pct} onChange={(v) => mic.update({ echo: v })} />
        <Knob label="FEEDBACK" value={m.repeats} min={0} max={0.95} reset={0.5} format={pct} onChange={(v) => mic.update({ repeats: v })} />
        <Knob
          label="TONE"
          value={m.tone}
          min={0}
          max={1}
          reset={0.5}
          format={(v) => (v < 0.35 ? 'dark' : v > 0.7 ? 'bright' : 'tape')}
          onChange={(v) => mic.update({ tone: v })}
        />
        <Knob
          label="FILTER"
          value={m.filter}
          min={-1}
          max={1}
          reset={0}
          format={(v) =>
            Math.abs(v) < 0.02 ? 'open' : v < 0 ? 'dark ' + Math.round(-v * 100) + '%' : 'radio ' + Math.round(v * 100) + '%'
          }
          onChange={(v) => mic.update({ filter: v })}
        />
        <Knob
          label="DRIVE"
          value={m.drive}
          min={0}
          max={1}
          reset={0}
          format={(v) => (v < 0.02 ? 'clean' : v > 0.7 ? 'megaphone' : pct(v))}
          onChange={(v) => mic.update({ drive: v })}
        />
        <Knob label="SPRING" value={m.spring} min={0} max={1} reset={0.25} format={pct} onChange={(v) => mic.update({ spring: v })} />
        <Knob label="EFFECTS" value={m.fx} min={0} max={1.5} reset={1} format={pct} onChange={(v) => mic.update({ fx: v })} />
      </section>
    </div>
  )
}
