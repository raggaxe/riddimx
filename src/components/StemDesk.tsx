import { useEffect, useRef, useState } from 'react'
import { AUX_FX, linkTop, plugin, type AuxFx } from '../engine/plugin'
import { decks, type Deck } from '../engine/deck'
import { STEMS, type Stem } from '../engine/stems'
import { clamp, useStore } from '../store'
import { useEngineValue } from '../useEngineValue'
import { Knob } from './Knob'
import { RIDDIM_PADS, riddimOn, riddimPad } from '../padmode'

const pct = (v: number) => Math.round(v * 100) + '%'
const LS_FXALL = 'vx_desk_fxall'
const STEM_NAME: Record<Stem, string> = { vocal: 'VOCAL', instr: 'INSTR', bass: 'BASS', kick: 'KICK', hat: 'HATS' }

const CAP = 26 // height of the fader cap, as in .desk-cap
/** A point of the fader's travel, measured to the middle of the cap. */
const capAt = (value: number) => `calc(${value * 100}% - ${value * CAP}px + ${CAP / 2}px)`
/** The printed scale. A stem fader is a plain gain from silence to full, so its top is 0 dB. */
const DB_MARKS = ['0', '−3', '−6', '−12', '−18', '−∞'].map((label) => ({
  label,
  at: label === '−∞' ? 0 : Math.pow(10, Number(label.replace('−', '-')) / 20),
}))

const headphones = (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2.8 10V8a5.2 5.2 0 0110.4 0v2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="2" y="9" width="3.4" height="5" rx="1.4" fill="currentColor" />
    <rect x="10.6" y="9" width="3.4" height="5" rx="1.4" fill="currentColor" />
  </svg>
)

/** FX ALL faders are sends, so their scale is how much is sent. */
const SEND_MARKS = [1, 0.75, 0.5, 0.25, 0].map((at) => ({ label: String(at * 100), at }))

/** Vertical channel fader: drag, arrows for fine steps, double-click back to `reset`. */
export function Fader({ value, onChange, label, reset = 1, marks = DB_MARKS }: { value: number; onChange: (v: number) => void; label: string; reset?: number; marks?: typeof DB_MARKS }) {
  const track = useRef<HTMLDivElement>(null)
  const move = (clientY: number) => {
    const r = track.current!.getBoundingClientRect()
    onChange(clamp(1 - (clientY - r.top) / r.height, 0, 1))
  }
  return (
    <div
      ref={track}
      className="desk-fader"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      title={label + ' ' + pct(value) + (reset === 1 ? '. Double-click: back to full' : '. Double-click: closed')}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        move(e.clientY)
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && move(e.clientY)}
      onDoubleClick={() => onChange(reset)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') onChange(clamp(value + 0.025, 0, 1))
        if (e.key === 'ArrowDown') onChange(clamp(value - 0.025, 0, 1))
      }}
    >
      {marks.map((m) => (
        <i key={m.label} className="desk-tick" style={{ bottom: capAt(m.at) }} aria-hidden="true" />
      ))}
      <i className="desk-slot" aria-hidden="true" />
      <b className="desk-cap" style={{ bottom: `calc(${value * 100}% - ${value * CAP}px)` }} aria-hidden="true" />
    </div>
  )
}

/** One send knob. It shows what the audio engine has on that send now, so the AI's moves turn it. */
function Send({ i, deck, stem }: { i: number; deck: 'A' | 'B'; stem: Stem }) {
  useStore(plugin)
  const value = useEngineValue(() => plugin.sendNow(i, deck, stem))
  return <Knob label={String(i + 1)} value={value} min={0} max={1} reset={0} format={pct} onChange={(v) => plugin.setSend(i, deck, stem, v)} />
}

/** FX ALL: one fader for the sends of this channel's group. It follows the knobs, and the AI's moves. */
function FxFader({ deck, stem }: { deck: 'A' | 'B'; stem: Stem }) {
  const link = useStore(plugin).link[deck][stem]
  const value = useEngineValue(() => linkTop(link, (i) => plugin.sendNow(i, deck, stem)))
  return <Fader value={value} reset={0} marks={SEND_MARKS} label={'Deck ' + deck + ' ' + STEM_NAME[stem] + ' FX ALL send'} onChange={(v) => plugin.setFader(deck, stem, v)} />
}

/** FX ALL: which AUX this channel's fader works, laid out like its four knobs. */
function Group({ deck, stem }: { deck: 'A' | 'B'; stem: Stem }) {
  const p = useStore(plugin)
  const link = p.link[deck][stem]
  return (
    <div className="desk-group" role="group" aria-label={'Deck ' + deck + ' ' + STEM_NAME[stem] + ' FX ALL group'}>
      {p.aux.map((aux, i) => (
        <button
          key={i}
          className={'aux' + (i + 1) + (link.on[i] ? ' on' : '')}
          aria-pressed={link.on[i]}
          onClick={() => plugin.toggleLink(i, deck, stem)}
          title={(link.on[i] ? 'Take AUX ' : 'Put AUX ') + (i + 1) + ' (' + AUX_FX.find((f) => f.id === aux.fx)!.label + ')' + (link.on[i] ? ' off this fader' : ' on this fader') + '. The sound does not change'}
        >
          {i + 1}
        </button>
      ))}
    </div>
  )
}

/** One stem of one deck: its sends into the four AUX, its level (or FX ALL send), the ON/OFF name plate and cue or group. */
function Strip({ deck, stem, meter, fxAll }: { deck: Deck; stem: Stem; meter: (el: HTMLElement | null) => void; fxAll: boolean }) {
  const s = useStore(deck)
  const p = useStore(plugin)
  const d = deck.name as 'A' | 'B'
  const can = deck.canStems
  const muted = !s.stems[stem]
  const cued = s.stemCue === stem
  return (
    <div className={'desk-strip' + (can ? '' : ' off') + (muted ? ' muted' : '') + (fxAll && !p.link[d][stem].on.some(Boolean) ? ' nogroup' : '')} role="group" aria-label={'Deck ' + d + ' ' + STEM_NAME[stem]}>
      <div className="desk-sends" role="group" aria-label={STEM_NAME[stem] + ' sends'}>
        {p.aux.map((aux, i) => (
          <div key={i} className={'desk-send aux' + (i + 1) + (aux.fx === 'none' ? ' empty' : '')}>
            <Send i={i} deck={d} stem={stem} />
          </div>
        ))}
      </div>
      <div className="desk-level">
        {fxAll ? <FxFader deck={d} stem={stem} /> : <Fader value={s.stemVol[stem]} label={'Deck ' + d + ' ' + STEM_NAME[stem] + ' level'} onChange={(v) => deck.setStemVol(stem, v)} />}
        <span className="desk-meter" aria-hidden="true">
          <i ref={meter} />
        </span>
      </div>
      {/* The name plate is the channel's switch: lit = playing, dark = muted. */}
      <button
        className={'desk-plate' + (can && !muted ? ' lit' : '')}
        aria-pressed={!muted}
        aria-label={'Deck ' + d + ' ' + STEM_NAME[stem] + ' channel on'}
        disabled={!can}
        onClick={() => deck.toggleStem(stem)}
        title={muted ? STEM_NAME[stem] + ' is off: click to bring it back' : STEM_NAME[stem] + ' is on: click to mute it (same as the deck pad)'}
      >
        {STEM_NAME[stem]}
      </button>
      {fxAll ? (
        <Group deck={d} stem={stem} />
      ) : (
      <button
        className={'desk-cue' + (cued ? ' lit' : '')}
        aria-pressed={cued}
        aria-label={'Deck ' + d + ' ' + STEM_NAME[stem] + ' headphone cue'}
        disabled={!can}
        onClick={() => deck.cueStem(stem)}
        title={'Listen to ' + STEM_NAME[stem] + ' alone in the headphones (the public does not hear it)'}
      >
        {headphones}
        CUE
      </button>
      )}
    </div>
  )
}

/** Five strips of one deck, with their meters running while they are on screen. */
function DeckStrips({ deck, fxAll }: { deck: Deck; fxAll: boolean }) {
  const s = useStore(deck)
  const bars = useRef<Partial<Record<Stem, HTMLElement | null>>>({})
  useEffect(() => {
    let raf = 0
    const tick = () => {
      for (const st of STEMS) {
        const el = bars.current[st]
        if (el) el.style.transform = `scaleY(${deck.get().playing ? deck.stemLevel(st) : 0})`
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [deck])
  const d = deck.name
  return (
    <section className={'desk-deck ' + d.toLowerCase()} aria-label={'Deck ' + d + ' stems'}>
      <header className="desk-deckhead" title={deck.canStems ? s.title || undefined : 'Stems work on files (and YouTube in the desktop app)'}>
        <em>DECK {d}</em>
        {/* The stem presets (same as the deck's RIDDIM pads): the song taken apart in one press. */}
        <span className="desk-presets" role="group" aria-label={'Deck ' + d + ' stem presets'}>
          {RIDDIM_PADS.map((r, i) => (
            <button
              key={r.label}
              className={'desk-key' + (i < 3 && riddimOn(s.stems, i) ? ' on' : '')}
              aria-pressed={i < 3 ? riddimOn(s.stems, i) : undefined}
              disabled={!deck.canStems}
              title={r.hint + (i < 3 ? '. Press again: the whole track comes back' : '')}
              onClick={() => riddimPad(deck, i)}
            >
              {r.label}
            </button>
          ))}
        </span>
      </header>
      <div className="desk-strips">
        <div className="desk-scale" aria-hidden="true">
          <span>
            {(fxAll ? SEND_MARKS : DB_MARKS).map((m) => (
              <i key={m.label} style={{ bottom: capAt(m.at) }}>
                {m.label}
              </i>
            ))}
          </span>
        </div>
        {STEMS.map((st) => (
          <Strip key={st} deck={deck} stem={st} fxAll={fxAll} meter={(el) => (bars.current[st] = el)} />
        ))}
      </div>
    </section>
  )
}

/** The effect of one AUX: a key that shows it and opens the list of all of them. */
function FxPicker({ i, fx }: { i: number; fx: AuxFx }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const now = AUX_FX.find((f) => f.id === fx)!
  return (
    <div className="plg2-pick desk-pick" ref={box}>
      <button className={'plg2-pick-now' + (open ? ' open' : '')} aria-haspopup="listbox" aria-expanded={open} title={now.hint} onClick={() => setOpen(!open)}>
        {now.label}
        <svg viewBox="0 0 10 6" width="8" height="5" aria-hidden="true">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
      {open && (
        <div className="plg2-pick-list" role="listbox" aria-label={'AUX ' + (i + 1) + ' effect'}>
          {AUX_FX.map((f) => (
            <button
              key={f.id}
              role="option"
              aria-selected={f.id === fx}
              className={f.id === fx ? 'on' : ''}
              title={f.hint}
              onClick={() => {
                plugin.updateAux(i, { fx: f.id })
                setOpen(false)
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** One AUX return: its effect (swap it any time), return level, BYP, EDIT for its knobs. */
function AuxReturn({ i, editing, onEdit }: { i: number; editing: boolean; onEdit: () => void }) {
  const p = useStore(plugin)
  const aux = p.aux[i]
  const fx = AUX_FX.find((f) => f.id === aux.fx)!
  const empty = aux.fx === 'none'
  const sending = (['A', 'B'] as const).some((d) => STEMS.some((st) => p.send[i][d][st] > 0))
  // Something going in right now, by the knobs or by a move of the AI.
  const fed = useEngineValue(() => ((['A', 'B'] as const).some((d) => STEMS.some((st) => plugin.sendNow(i, d, st) > 0.02)) ? 1 : 0)) === 1
  return (
    <div className={'desk-ret aux' + (i + 1) + (empty ? ' empty' : '') + (aux.bypass ? ' bypassed' : '') + (fed && !empty && !aux.bypass ? ' live' : '')}>
      <div className="desk-ret-top">
        <span className="desk-ret-name">
          <i aria-hidden="true" />
          AUX {i + 1}
        </span>
        <FxPicker i={i} fx={aux.fx} />
        {/* The ring shows the real return level, from zero; double-click still goes back to 70%. */}
        <Knob label="RETURN" value={aux.ret} min={0} max={1} reset={0.7} origin={0} format={pct} onChange={(v) => plugin.updateAux(i, { ret: v })} />
        <button
          className={'desk-key edit' + (editing ? ' on' : '')}
          aria-expanded={editing}
          disabled={empty}
          onClick={onEdit}
          title={empty ? 'Pick an effect first' : fx.label + ' settings'}
        >
          EDIT
        </button>
        <button
          className={'desk-key byp' + (!empty && aux.bypass ? ' on' : '')}
          aria-pressed={!!aux.bypass}
          disabled={empty}
          onClick={() => plugin.updateAux(i, { bypass: !aux.bypass })}
          title={
            aux.bypass
              ? 'Bypassed: the effect is off and what was ringing in it is gone. Click to bring it back'
              : 'Bypass: cuts the effect at once, repeats and tail included'
          }
        >
          BYP
        </button>
      </div>
      {editing && !empty && (
        <div className="desk-ret-edit" role="group" aria-label={fx.label + ' settings'}>
          <Knob label={fx.a} value={aux.a} min={0} max={1} reset={0.5} format={fx.fmtA ?? pct} onChange={(v) => plugin.updateAux(i, { a: v })} />
          <Knob label={fx.b} value={aux.b} min={0} max={1} reset={0.5} format={pct} onChange={(v) => plugin.updateAux(i, { b: v })} />
          <button className="desk-key" disabled={!sending} onClick={() => plugin.clearSends(i)} title={'Every send into AUX ' + (i + 1) + ' back to zero'}>
            CLEAR SENDS
          </button>
        </div>
      )}
    </div>
  )
}

/** Right side: the four AUX returns. */
function AuxReturns() {
  const p = useStore(plugin)
  const [edit, setEdit] = useState<number | null>(null)
  return (
    <section className="desk-aux" aria-label="AUX returns">
      <header className="desk-head">
        <b>AUX RETURNS</b>
      </header>
      {p.aux.map((_, i) => (
        <AuxReturn key={i} i={i} editing={edit === i} onEdit={() => setEdit(edit === i ? null : i)} />
      ))}
    </section>
  )
}

/**
 * The desk (FX tab): each stem of each deck is a channel strip with sends into four AUX, a fader, a
 * meter, an ON/OFF name plate and a headphone cue; the AUX returns sit on the right, each with an effect that can be
 * swapped. Both decks side by side when they fit; on a narrow window, DECK A / DECK B picks one (it
 * follows the deck on air until one is picked).
 */
export function StemDesk({ children }: { children?: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const [both, setBoth] = useState(true)
  const [picked, setPicked] = useState<'A' | 'B' | null>(null)
  const [fxAll, setFxAll] = useState(() => {
    try {
      return localStorage.getItem(LS_FXALL) === '1'
    } catch {
      return false
    }
  })
  const page = (on: boolean) => {
    setFxAll(on)
    try {
      localStorage.setItem(LS_FXALL, on ? '1' : '0')
    } catch {
      /* not remembered */
    }
  }
  const a = useStore(decks[0])
  const b = useStore(decks[1])
  useEffect(() => {
    const el = root.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setBoth(e.contentRect.width >= 1180))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const onAir: 'A' | 'B' = b.playing && !a.playing ? 'B' : 'A'
  const one = picked ?? onAir
  const shown = both ? decks : decks.filter((d) => d.name === one)
  return (
    <div className={'desk' + (both ? ' both' : ' one') + (fxAll ? ' fxall' : '')} ref={root}>
      <div className="desk-mixer">
        <header className="desk-head">
          <b>STEM MIXER</b>
          {/* The same sends on another surface: switching changes nothing in the sound. */}
          <div className="seg desk-page" role="radiogroup" aria-label="What the faders do">
            <button role="radio" aria-checked={!fxAll} className={fxAll ? '' : 'on'} onClick={() => page(false)} title="The faders set the level of each stem">
              MIXER
            </button>
            <button role="radio" aria-checked={fxAll} className={fxAll ? 'on' : ''} onClick={() => page(true)} title="The faders send each stem into its group of AUX, all together">
              FX ALL
            </button>
          </div>
          {!both && (
            <div className="desk-decks" role="tablist" aria-label="Deck shown">
              {(['A', 'B'] as const).map((d) => (
                <button
                  key={d}
                  role="tab"
                  aria-selected={one === d}
                  className={d.toLowerCase() + (one === d ? ' on' : '')}
                  onClick={() => setPicked(d)}
                  title={'Deck ' + d + "'s stems" + (picked === null ? ' (now following the deck on air)' : '')}
                >
                  DECK {d}
                </button>
              ))}
            </div>
          )}
          <span className="desk-legend">{fxAll ? 'pick the AUX under each channel · fader = send to that group' : 'sends 1–4 · level · lit name = channel ON · CUE = headphones only'}</span>
        </header>
        <div className="desk-decksrow">
          {shown.map((deck) => (
            <DeckStrips key={deck.name} deck={deck} fxAll={fxAll} />
          ))}
        </div>
      </div>
      <AuxReturns />
      {children}
    </div>
  )
}
