import { useEffect, useRef, useState } from 'react'
import { mixer } from '../engine/mixer'
import { isolator } from '../engine/isolator'
import { deckA, deckB, type Deck } from '../engine/deck'
import { LUFS_TARGET, masterLoudness } from '../engine/loudness'
import { useStore } from '../store'
import { Knob } from './Knob'
import { DB_MARKS, FADER_MARKS, Meter, Scale } from './Meter'
import { EnginePanel, GearIcon } from './EnginePanel'
import { MasterPanel } from './MasterPanel'
import logo from '../assets/riddimx-x.svg'

/**
 * The MIXER page as one standard DJ mixer: DECK A · MASTER · DECK B as three framed channels, then
 * PHONES · crossfader · timing, then the transitions. Every control is the same one the app already
 * had (decks, isolator, dynamics, loudness): only the layout is new.
 */
const eqDb = (v: number): string => (v <= -0.99 ? 'KILL' : (v >= 0 ? '+' : '') + (v < 0 ? v * 30 : v * 8).toFixed(1) + ' dB')
const gainDb = (v: number): string => (v >= 0 ? '+' : '') + (v * 12).toFixed(1) + ' dB'
const filterText = (v: number): string =>
  Math.abs(v) < 0.04 ? 'OFF' : v < 0 ? 'LP ' + Math.round(-v * 100) + '%' : 'HP ' + Math.round(v * 100) + '%'
const pct = (v: number): string => Math.round(v * 100) + '%'
const bandDb = (v: number) => (v < 0.02 ? '−∞' : (20 * Math.log10(v) > 0 ? '+' : '') + (20 * Math.log10(v)).toFixed(1) + ' dB')

export const phonesIcon = (
  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
    <path
      d="M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H5a1 1 0 0 1-1-1v-5Zm16 0h-3v6h2a1 1 0 0 0 1-1v-5Z"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </svg>
)

/** A knob with its name beside it (the knob's own readout still shows while it turns). */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="md-krow">
      {children}
      <span className="md-klabel">{label}</span>
    </div>
  )
}

/** One deck's channel: GAIN, the three EQ bands and FILTER beside its meter and fader. */
export function DeckChannel({ deck }: { deck: Deck }) {
  const s = useStore(deck)
  const side = deck.name.toLowerCase()
  const bypassed = (s.kind === 'youtube' && !s.processed) || s.kind === 'spotify'
  return (
    <section className={'md-panel md-deck ' + side} aria-label={'Channel ' + deck.name}>
      <header className="md-head">
        <span className="md-badge">{deck.name}</span>
        <b>DECK {deck.name}</b>
        <button
          className={'md-pfl' + (s.pfl ? ' on' : '')}
          aria-pressed={s.pfl}
          aria-label={'Pre-listen deck ' + deck.name + ' in the headphones'}
          title="Pre-listen: hear this deck in the headphones"
          onClick={() => deck.togglePfl()}
        >
          {phonesIcon}
        </button>
      </header>
      <div className="md-chbody">
        <div className={'md-knobs' + (bypassed ? ' bypassed' : '')} title={bypassed ? 'Not available for YouTube/Spotify outside the desktop app' : undefined}>
          <Row label="GAIN">
            <Knob label="GAIN" value={s.gain} format={gainDb} onChange={(v) => deck.setGain(v)} />
          </Row>
          <Row label="HIGH">
            <Knob label="HIGH" value={s.high} format={eqDb} onChange={(v) => deck.setEq('high', v)} />
          </Row>
          <Row label="MID">
            <Knob label="MID" value={s.mid} format={eqDb} onChange={(v) => deck.setEq('mid', v)} />
          </Row>
          <Row label="LOW">
            <Knob label="LOW" value={s.low} format={eqDb} onChange={(v) => deck.setEq('low', v)} />
          </Row>
          <Row label="FILTER">
            <Knob label="FILTER" value={s.filter} format={filterText} onChange={(v) => deck.setFilter(v)} />
          </Row>
        </div>
        <div className="md-fader">
          <Meter node={deck.meterTap} label={'Deck level ' + deck.name} />
          <Scale marks={FADER_MARKS} bare />
          <input
            className="vfader"
            type="range"
            min={0}
            max={1}
            step={0.005}
            value={s.volume}
            aria-label={'Volume deck ' + deck.name}
            onChange={(e) => deck.setVolume(Number(e.target.value))}
            onDoubleClick={() => deck.setVolume(0.8)}
          />
          <Scale marks={FADER_MARKS} className="right" bare />
        </div>
      </div>
    </section>
  )
}

/** Live loudness of the master, against the AUTO LUFS target (updated ten times a second). */
function LufsReadout() {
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

/** The master: isolator (with KILLs), the L / R meters, the master fader, loudness and AUTO LEVEL. */
function MasterChannel() {
  const m = useStore(mixer)
  const i = useStore(isolator)
  const [dyn, setDyn] = useState(false)
  const gear = useRef<HTMLButtonElement>(null)
  const bands = [
    { key: 'top', label: 'HIGH', kill: i.killTop },
    { key: 'mid', label: 'MID', kill: i.killMid },
    { key: 'low', label: 'LOW', kill: i.killLow },
  ] as const
  return (
    <section className="md-panel md-master" aria-label="Master">
      <header className="md-head center">
        <img className="md-logo" src={logo} alt="" aria-hidden="true" />
        <b>MASTER</b>
      </header>
      <div className="md-mbody">
        <div className="md-iso" role="group" aria-label="Isolator">
          <small className="md-cap">ISOLATOR</small>
          {bands.map((b) => (
            <div key={b.key} className={'md-isorow' + (b.kill ? ' killed' : '')}>
              <Knob label={b.label} value={i[b.key]} min={0} max={1.5} reset={1} format={bandDb} onChange={(v) => isolator.update({ [b.key]: v })} />
              <span className="md-klabel">{b.label}</span>
              <button
                className={'md-kill' + (b.kill ? ' on' : '')}
                aria-pressed={b.kill}
                onClick={() => isolator.kill(b.key, !b.kill)}
                title={'KILL: cuts the ' + b.label.toLowerCase() + ' of the whole mix (press again to bring it back)'}
              >
                KILL
              </button>
            </div>
          ))}
        </div>
        <div className="md-lr">
          <div className="md-lrcap" aria-hidden="true">
            <span>L</span>
            <span>R</span>
          </div>
          <Meter node={mixer.masterOut} label="Master level (left and right)" stereo />
        </div>
        <div className="md-fader master">
          <Scale marks={DB_MARKS} className="db" bare />
          <input
            className="vfader master-fader"
            type="range"
            min={0}
            max={1}
            step={0.005}
            value={m.master}
            aria-label="Master"
            onChange={(e) => mixer.setMaster(Number(e.target.value))}
            onDoubleClick={() => mixer.setMaster(0.8)}
          />
          <Scale marks={FADER_MARKS} className="right" bare />
        </div>
      </div>
      <div className="md-lufsbox">
        <LufsReadout />
        <div className="md-autolevel">
          <small className="md-cap">AUTO LEVEL</small>
          <div className="md-autokeys">
            <button
              className={'md-lufskey' + (m.loudMatch ? ' on' : '')}
              aria-pressed={m.loudMatch}
              onClick={() => mixer.setLoudMatch(!m.loudMatch)}
              title="AUTO LUFS: every track brought to the same loudness on its deck; a change while it plays glides over a few seconds"
            >
              LUFS
            </button>
            <button
              ref={gear}
              className={'md-gear' + (dyn ? ' on' : '') + (m.dynamics.comp || m.dynamics.lim ? ' lit' : '')}
              aria-expanded={dyn}
              aria-label="Master dynamics: AUTO COMP, AUTO LIMIT, loudness and isolator settings"
              title={'Master dynamics: COMP ' + (m.dynamics.comp ? 'on' : 'off') + ', LIMIT ' + (m.dynamics.lim ? 'on' : 'off') + ' — click for the settings'}
              onClick={() => setDyn(!dyn)}
            >
              <GearIcon />
            </button>
          </div>
        </div>
      </div>
      {dyn && (
        <EnginePanel anchor={gear.current} title="MASTER DYNAMICS" tag={<span className="engine-tag">AUTO COMP · AUTO LIMIT · loudness · isolator</span>} onClose={() => setDyn(false)} width={940} id="master_dynamics">
          <div className="md-dynpanel">
            <MasterPanel />
          </div>
        </EnginePanel>
      )}
    </section>
  )
}

/** PHONES: headphone volume and the cue / master mix, for the bottom row. */
export function PhonesRow() {
  const m = useStore(mixer)
  return (
    <div
      className={'md-phones' + (m.hpDevice ? '' : ' bypassed')}
      title={m.hpDevice ? 'Headphones: VOL is their volume, MIX goes from the cue to the master' : 'Pick the headphone output in Settings › Audio'}
    >
      <span className="md-phonescap" aria-label="Phones">
        {phonesIcon}
      </span>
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
  )
}

/** The three channels of the MIXER page. */
export function MixerDesk() {
  return (
    <div className="md">
      <DeckChannel deck={deckA} />
      <MasterChannel />
      <DeckChannel deck={deckB} />
    </div>
  )
}
