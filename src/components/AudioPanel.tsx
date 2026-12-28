import { mixer } from '../desk'
import { useEffect } from 'react'
import { MAX_OUT_DELAY, type ExtraOutput } from '../engine/mixer'
import { mic } from '../engine/mic'
import { useStore } from '../store'
import { Knob } from './Knob'
import { Tag } from './icons'
import { Segment } from '../ui/kit'

const STATUS: Record<Exclude<ExtraOutput['status'], 'on'>, string> = {
  same: 'Already in use as master or headphone',
  gone: 'Not connected: comes back by itself',
  failed: "Couldn't open it: click REFRESH",
}
const ms = (v: number) => Math.round(v) + ' ms'

/** The audio interface: where the sound goes (master, headphone) and where the microphone comes in. */
export function AudioPanel() {
  const m = useStore(mixer)
  useEffect(() => {
    void mixer.rescan()
  }, [])

  const ctx = mixer.ctx
  const latency = Math.round(((ctx.baseLatency || 0) + ((ctx as AudioContext & { outputLatency?: number }).outputLatency || 0)) * 1000)
  const hpOn = m.hpDevice !== ''
  const main = m.masterDevice || m.defaultDevice
  const free = m.devices.filter((d) => d.id !== main && d.id !== m.hpDevice && !m.extras.some((e) => e.id === d.id))

  const pct = (v: number) => Math.round(v * 100) + '%'

  return (
    <div className="ap2">
      <section className="mx-sec ap2-unit" aria-label="Output master">
        <header className="ap2-head">
          <b>Output master</b>
          <span>speakers · what the floor hears</span>
          {m.splitAvailable && <i className="ap2-tag">4 channels</i>}
        </header>
        <div className="ap2-body">
          <select
            value={m.masterDevice}
            aria-label="Master output"
            title="4-channel interface or controller: pick it here and “Channels 3-4” for the headphones"
            onChange={(e) => void mixer.setMasterDevice(e.target.value)}
          >
            <option value="">System default</option>
            {m.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
          <button className="ap2-btn" onClick={() => mixer.testTone('master')} title="Three beeps on the master">
            <Tag icon="loud">TEST</Tag>
          </button>
          {m.extras.length > 0 && (
            <div className="ap2-knobs">
              <Knob label="DELAY" value={m.masterDelay} min={0} max={MAX_OUT_DELAY} reset={0} format={ms} onChange={(v) => mixer.setMasterDelay(v)} />
            </div>
          )}
        </div>
        {m.missing.map((name) => (
          <div className="ap2-body" key={name}>
            <span className="ap2-out">
              <b title={name}>{name}</b>
              <i>{STATUS.gone}</i>
            </span>
            <button className="ap2-btn" onClick={() => mixer.forgetMissing(name)} aria-label={'Forget ' + name} title="Stop waiting for this output">
              FORGET
            </button>
          </div>
        ))}
        {m.extras.map((e) => (
          <div className="ap2-body" key={e.id} role="group" aria-label={'Extra speaker ' + e.label}>
            <span className="ap2-out">
              <b title={e.label}>{e.label || 'Speaker'}</b>
              {e.status !== 'on' && <i>{STATUS[e.status]}</i>}
            </span>
            <button className="ap2-btn" disabled={e.status !== 'on'} onClick={() => mixer.testExtra(e.id)} title="Three beeps on this speaker only">
              <Tag icon="loud">TEST</Tag>
            </button>
            <div className={'ap2-knobs' + (e.status === 'on' ? '' : ' bypassed')}>
              <Knob label="DELAY" value={e.delay} min={0} max={MAX_OUT_DELAY} reset={0} format={ms} onChange={(delay) => mixer.setExtra(e.id, { delay })} />
              <Knob label="VOLUME" value={e.volume} min={0} max={1} reset={1} origin={0} format={pct} onChange={(volume) => mixer.setExtra(e.id, { volume })} />
            </div>
            <button className="ap2-btn" onClick={() => void mixer.removeExtra(e.id)} aria-label={'Remove ' + e.label}>
              REMOVE
            </button>
          </div>
        ))}
        {free.length > 0 && (
          <div className="ap2-body">
            <select value="" aria-label="Add a speaker to the master" title="The same master on one more output, as many as you want" onChange={(e) => void mixer.addExtra(e.target.value)}>
              <option value="">+ Add speaker</option>
              {free.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>

      <section className={'mx-sec ap2-unit' + (hpOn ? '' : ' off')} aria-label="Headphone">
        <header className="ap2-head">
          <b>Headphone</b>
          <span>cue · only you hear it</span>
          {m.hpWide && <i className="ap2-tag">4 channels</i>}
        </header>
        <div className="ap2-body">
          <select
            value={m.hpDevice}
            aria-label="Headphone output"
            title="Master on one output and headphones on another (e.g. Bluetooth speakers and the controller's headphone jack, or the Mac's)"
            onChange={(e) => void mixer.setHeadphoneDevice(e.target.value)}
          >
            <option value="">Off</option>
            {m.splitAvailable && <option value="split">Channels 3-4 of the master interface</option>}
            {m.devices
              .filter((d) => d.id !== m.masterDevice)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
          </select>
          {m.hpWide && m.hpDevice !== 'split' && (
            <Segment
              label="Headphone outputs"
              items={[
                { id: '12', label: 'OUT 1-2' },
                { id: '34', label: 'OUT 3-4' },
              ]}
              value={m.hpChannels}
              onChange={(c) => void mixer.setHeadphoneChannels(c)}
            />
          )}
          <button className="ap2-btn" disabled={!hpOn} onClick={() => mixer.testTone('phones')} title="Three beeps in the headphones">
            <Tag icon="loud">TEST</Tag>
          </button>
          <div className={'ap2-knobs' + (hpOn ? '' : ' bypassed')}>
            <Knob label="VOLUME" value={m.hpVolume} min={0} max={1} reset={0.8} format={pct} onChange={(v) => mixer.setHeadphoneVolume(v)} />
            <Knob
              label="CUE·MIX"
              value={m.cueMix}
              min={0}
              max={1}
              reset={0}
              format={(v) => (v < 0.03 ? 'CUE' : v > 0.97 ? 'MASTER' : pct(1 - v) + ' cue')}
              onChange={(v) => mixer.setCueMix(v)}
            />
          </div>
        </div>
      </section>

      <section className="mx-sec ap2-unit" aria-label="Microphone input">
        <header className="ap2-head">
          <b>Input mic</b>
          <span>mic and drop recording</span>
        </header>
        <div className="ap2-body">
          <select
            value={m.inputDevice}
            aria-label="Microphone input"
            title="Where the mic comes in: the interface's (XLR / jack) or the Mac's mic"
            onChange={(e) => {
              mixer.setInputDevice(e.target.value)
              void mic.reopen()
            }}
          >
            <option value="">System default</option>
            {m.inputs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="mx-sec ap2-unit ap2-sys" aria-label="Audio system">
        <header className="ap2-head">
          <b>System</b>
        </header>
        <div className="ap2-body">
          <span className="ap2-info">
            {Math.round(ctx.sampleRate / 100) / 10} kHz{latency > 0 && ' · latency ≈ ' + latency + ' ms'} · {m.devices.length}{' '}
            {m.devices.length === 1 ? 'output' : 'outputs'} · {m.inputs.length} {m.inputs.length === 1 ? 'input' : 'inputs'}
          </span>
          <button
            className="ap2-btn"
            onClick={() => void mixer.rescan()}
            title="Look for the interface again (after plugging it in)"
          >
            <Tag icon="sync">REFRESH</Tag>
          </button>
          <button
            className="ap2-btn"
            onClick={() => {
              if (window.confirm('Reset the audio settings? Outputs, headphones, mic, crossfader curve and compressor go back to the defaults (your library and pads stay).'))
                void mixer.resetAudio()
            }}
            title="No sound after an update? Forget every audio setting and start clean on the system default"
          >
            <Tag icon="reset">RESET</Tag>
          </button>
        </div>
      </section>

      {/* Output errors are shown as toasts. */}
      <p className="ap2-hint">
        <b>Audio interface:</b> plug it into USB, click REFRESH, pick the interface as Master output and press TEST. 4-channel interface (or a controller with a headphone out): pick “Channels 3-4” for the headphones. Master on other speakers (Bluetooth, the Mac's): pick the controller as Headphone, on OUT 3-4. More speakers: add them under Output master; if they echo, press the master's TEST and turn up DELAY on the one that sounds first. No interface: master on the speakers and headphones on the Mac's headphone jack. Each channel's headphone button in the mixer sends that deck to the cue, even with the fader down.
      </p>
    </div>
  )
}
