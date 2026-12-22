import { useStore } from '../store'
import { clock } from '../engine/clock'
import { metronome } from '../engine/metronome'
import { mixer } from '../engine/mixer'
import { jam, type JamModule } from '../engine/jam'
import { drums } from '../engine/drums'
import { DragField } from './DragField'
import { SOURCES } from './jamSources'
import { Icon } from './icons'

/** The controls every JAM page has on top: REC · STOP · PLAY · BPM with SYNC · SWING · FILL · CLICK · TAP, then what is the page's own. */
export function JamTop({ children }: { children?: React.ReactNode }) {
  const c = useStore(clock)
  const met = useStore(metronome)
  const rec = useStore(jam).rec
  const { swing } = useStore(drums)
  const free = c.playing && c.freewheel
  const hp = useStore(mixer).hpDevice !== ''
  return (
    <div className="dm-top">
      <div className="dm-group">
        <button className={'jam-key dm-t jam-rec' + (rec ? ' on' : '')} aria-pressed={rec} onClick={() => jam.setRec(!rec)} title="REC: what you play by hand while the clock runs is written down: pads into the pattern (on the nearest sixteenth), keys into the loop">
          <span className="jam-ico" aria-hidden="true">
            <Icon name="rec" size={11} />
          </span>
          REC
        </button>
        <button className="jam-key dm-t" onClick={() => clock.stop()} title="Stop the JAM clock">
          <Icon name="stop" size={11} />
          STOP
        </button>
        <button
          className={'jam-key dm-t dm-play' + (c.playing ? ' on' : '') + (c.waiting || c.landing ? ' queued' : '')}
          aria-pressed={c.playing}
          onClick={() => clock.play()}
          title={c.waiting ? `Coming in on the next one of deck ${c.waiting} (press again to cancel)` : 'Start the JAM: with a deck playing it comes in on the next one of its bars, at its tempo'}
        >
          <Icon name="play" size={11} />
          PLAY
        </button>
      </div>
      <div className="dm-group">
        <div className="dm-well dm-tempo">
          <div className="dm-bpm-line">
            <DragField
              className="dm-bpm"
              value={c.bpm}
              min={40}
              max={220}
              step={0.1}
              format={(v) => v.toFixed(1)}
              parse={(t) => (Number.isFinite(Number(t)) ? Number(t) : null)}
              onChange={(v) => clock.setBpm(v)}
              label="JAM BPM"
              title={c.source !== 'INT' ? 'Tempo of the deck it follows (switch SYNC to INT to set your own)' : 'Drag up or down, or click and type'}
            />
            <span className={'jam-cap' + (free ? ' dm-free' : '')} title={free ? 'The deck gives no beat now (stopped or no grid): running on at the last tempo' : undefined}>
              {free ? 'FREE' : 'BPM'}
            </span>
          </div>
          <div className="dm-sync" role="radiogroup" aria-label="SYNC">
            <span className="jam-cap">SYNC</span>
            {SOURCES.map((s) => (
              <button key={s.id} role="radio" aria-checked={c.source === s.id} className={'jam-key dm-src dm-src-' + s.id.toLowerCase() + (c.source === s.id ? ' on' : '')} onClick={() => clock.setSource(s.id)} title={s.hint}>
                {s.id}
              </button>
            ))}
          </div>
        </div>
        <label className="dm-well dm-swing">
          <span className="jam-cap">SWING</span>
          <DragField
            className="dm-swingv"
            value={Math.round(swing * 100)}
            min={50}
            max={75}
            step={1}
            format={(v) => v + '%'}
            parse={(t) => {
              const n = Number(t.replace('%', ''))
              return Number.isFinite(n) ? n : null
            }}
            onChange={(v) => drums.setSwing(v / 100)}
            label="Swing"
            title="Swing, for the drums and the instruments: 50% straight, more pushes every second sixteenth later"
          />
        </label>
        <button
          className={'jam-key dm-t dm-autofill' + (c.autoFill ? ' on' : '') + (c.landing ? ' queued' : '')}
          aria-pressed={c.autoFill}
          onClick={() => clock.setAutoFill(!c.autoFill)}
          title="AUTO FILL: with the JAM running, PLAY on a deck makes the drums play a fill, and the track comes in on the one, in sync"
        >
          <Icon name="fill" size={14} />
          FILL
        </button>
        <div className="dm-beatkeys">
          <button className={'jam-key dm-t dm-click lit-plain' + (met.on ? ' on' : '')} aria-pressed={met.on} aria-label="Click" onClick={() => metronome.toggle()} title={'CLICK: a tick on every beat while the JAM clock runs, ' + (hp ? 'in the headphones only' : 'on the speakers (no headphones set up)')}>
            <Icon name="metronome" size={14} />
          </button>
          <button className="jam-key dm-t dm-tapkey" aria-label="Tap" onClick={() => clock.tap()} title="TAP: press in time to set the tempo (SYNC goes to INT)">
            <Icon name="tap" size={14} />
          </button>
        </div>
      </div>
      {children}
    </div>
  )
}

/**
 * The one fader beside the grid or the roll: the whole module, or the voice or track picked by its name. An AUX
 * key turns it into that send of the module's strip, in the bus's colour (the sends are the module's, not a voice's).
 */
export function SideFader({
  id,
  label,
  one,
  aux,
  onAll,
  onAux,
}: {
  id: JamModule
  label: string
  /** The voice or track picked: its own level. */
  one: { name: string; level: number; set: (v: number) => void } | null
  aux: number | null
  onAll: () => void
  onAux: (i: number | null) => void
}) {
  const strip = useStore(jam).strips[id]
  const sending = aux !== null
  const own = sending ? null : one
  const value = sending ? strip.aux[aux] : own ? own.level : strip.level
  const max = sending ? 1 : 1.25
  const set = (v: number) => (sending ? jam.update(id, { aux: strip.aux.map((a, i) => (i === aux ? v : a)) }) : own ? own.set(v) : jam.update(id, { level: v }))
  const who = own ? own.name : label
  const what = sending ? 'AUX ' + (aux + 1) : 'LEVEL'
  const off = !strip.on && !own
  return (
    <div className={'dm-side' + (sending ? ' sending' : '')} style={sending ? ({ '--c': `var(--aux${aux + 1})` } as React.CSSProperties) : undefined}>
      <button
        className="dm-who"
        onClick={() => (off ? jam.update(id, { on: true }) : onAll())}
        disabled={!off && !own && !sending}
        title={off ? `${label} is off (JAM · MIX): press to turn it on` : own || sending ? `Back to the level of all ${label}` : `All ${label}`}
      >
        <b>
          {who}
          {own && <i aria-hidden="true">×</i>}
        </b>
        <span>{off ? 'OFF' : what}</span>
      </button>
      <input
        className="vfader dm-fader"
        type="range"
        min={0}
        max={max}
        step={0.005}
        value={value}
        style={{ '--v': (value / max) * 100 + '%' } as React.CSSProperties}
        aria-label={who + ' ' + what}
        onChange={(e) => set(Number(e.target.value))}
        onDoubleClick={() => set(sending ? 0 : own ? 1 : 0.8)}
      />
      <span className="dm-val">{Math.round(value * 100)}%</span>
      <span className="jam-cap">AUX</span>
      <div className="dm-aux">
        {strip.aux.map((a, i) => (
          <button
            key={i}
            className={'jam-key dm-ax' + (aux === i ? ' open' : '')}
            style={{ '--c': `var(--aux${i + 1})`, '--v': a * 100 + '%' } as React.CSSProperties}
            aria-pressed={aux === i}
            onClick={() => onAux(aux === i ? null : i)}
            title={`${label} to AUX ${i + 1}: ${Math.round(a * 100)}%. Press to set it on the fader, again to go back`}
          >
            {i + 1}
            <span aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  )
}
