import { Fragment, useEffect, useRef, useState } from 'react'
import { AUX_FX, faderGroup, linkTop, plugin, type AuxFx } from '../engine/plugin'
import { decks, type Deck } from '../engine/deck'
import { STEMS, type Stem } from '../engine/stems'
import { clamp, useStore } from '../store'
import { useEngineValue } from '../useEngineValue'
import { Knob } from './Knob'
import { RIDDIM_PADS, riddimOn, riddimPad } from '../padmode'

const pct = (v: number) => Math.round(v * 100) + '%'
const LS_FXALL = 'vx_desk_fxall' // which decks show FX ALL: '', 'A', 'B' or 'AB'
const LS_EDIT = 'vx_desk_edit' // the AUX shown in the effect column
type DeckName = 'A' | 'B'
type Pages = Record<DeckName, boolean>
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
      title={label + ' ' + pct(value) + '. Double-click: ' + (reset === 1 ? 'back to full' : reset === 0 ? 'closed' : 'back to ' + pct(reset))}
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

/**
 * One send knob. It shows what the audio engine has on that send now, so the AI's moves turn it. On the
 * FX ALL page its number is also the key that puts that AUX on the channel's fader.
 */
function Send({ i, deck, stem, picking }: { i: number; deck: DeckName; stem: Stem; picking: boolean }) {
  const p = useStore(plugin)
  const value = useEngineValue(() => plugin.sendNow(i, deck, stem))
  const on = p.link[deck][stem].on[i]
  const effect = AUX_FX.find((f) => f.id === p.aux[i].fx)!.label
  const key = picking ? (
    <button
      className={'desk-grp' + (on ? ' on' : '')}
      aria-pressed={on}
      aria-label={'Deck ' + deck + ' ' + STEM_NAME[stem] + ' AUX ' + (i + 1) + ' on the FX ALL fader'}
      onClick={() => plugin.toggleLink(i, deck, stem)}
      title={(on ? 'Take AUX ' : 'Put AUX ') + (i + 1) + ' (' + effect + ')' + (on ? ' off this fader' : ' on this fader') + '. The sound does not change'}
    >
      {i + 1}
    </button>
  ) : undefined
  return <Knob label={String(i + 1)} tag={key} value={value} min={0} max={1} reset={0} format={pct} onChange={(v) => plugin.setSend(i, deck, stem, v)} />
}

/** FX ALL: one fader for the sends of this channel's group. It follows the knobs, and the AI's moves. */
function FxFader({ deck, stem, fallback }: { deck: DeckName; stem: Stem; fallback: number }) {
  const p = useStore(plugin)
  const link = p.link[deck][stem]
  const group = { ...link, on: faderGroup(link, (i) => p.send[i][deck][stem], fallback) }
  const value = useEngineValue(() => linkTop(group, (i) => plugin.sendNow(i, deck, stem)))
  const names = group.on.flatMap((on, i) => (on ? ['AUX ' + (i + 1)] : [])).join(' + ')
  return (
    <Fader
      value={value}
      reset={0}
      marks={SEND_MARKS}
      label={'Deck ' + deck + ' ' + STEM_NAME[stem] + ' send to ' + names + ' (1–4 under the knobs choose)'}
      onChange={(v) => plugin.setFader(deck, stem, v, fallback)}
    />
  )
}

/** Sends on fader: the AUX key pressed in the returns column puts every channel's send into it on the faders. */
function SendFader({ deck, stem, i }: { deck: DeckName; stem: Stem; i: number }) {
  useStore(plugin)
  const value = useEngineValue(() => plugin.sendNow(i, deck, stem))
  return <Fader value={value} reset={0} marks={SEND_MARKS} label={'Deck ' + deck + ' ' + STEM_NAME[stem] + ' send to AUX ' + (i + 1)} onChange={(v) => plugin.setSend(i, deck, stem, v)} />
}

/** One stem of one deck: its sends into the four AUX, its level (or FX ALL send), the ON/OFF name plate and cue. */
function Strip({ deck, stem, meter, fxAll, fallback, onFader }: { deck: Deck; stem: Stem; meter: (el: HTMLElement | null) => void; fxAll: boolean; fallback: number; onFader: number | null }) {
  const s = useStore(deck)
  const p = useStore(plugin)
  const d = deck.name as DeckName
  const can = deck.canStems
  const muted = !s.stems[stem]
  const cued = s.stemCue === stem
  return (
    <div className={'desk-strip' + (can ? '' : ' off') + (muted ? ' muted' : '')} role="group" aria-label={'Deck ' + d + ' ' + STEM_NAME[stem]}>
      <div className="desk-sends" role="group" aria-label={STEM_NAME[stem] + ' sends'}>
        {p.aux.map((aux, i) => (
          <div key={i} className={'desk-send aux' + (i + 1) + (aux.fx === 'none' ? ' empty' : '') + (onFader !== null && onFader !== i ? ' aside' : '')}>
            <Send i={i} deck={d} stem={stem} picking={fxAll && onFader === null} />
          </div>
        ))}
      </div>
      <div className="desk-level">
        {onFader !== null ? (
          <SendFader deck={d} stem={stem} i={onFader} />
        ) : fxAll ? (
          <FxFader deck={d} stem={stem} fallback={fallback} />
        ) : (
          <Fader value={s.stemVol[stem]} label={'Deck ' + d + ' ' + STEM_NAME[stem] + ' level'} onChange={(v) => deck.setStemVol(stem, v)} />
        )}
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
    </div>
  )
}

/** Five strips of one deck, with their meters running while they are on screen, and its VOLUME / FX ALL page. */
function DeckStrips({ deck, fxAll, onPage, name, fallback, onFader }: { deck: Deck; fxAll: boolean; onPage: (on: boolean) => void; name?: React.ReactNode; fallback: number; onFader: number | null }) {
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
    <section className={'desk-deck ' + d.toLowerCase() + (onFader !== null ? ' sof sof' + (onFader + 1) : fxAll ? ' fxall' : '')} aria-label={'Deck ' + d + ' stems'}>
      <header className="desk-deckhead" title={deck.canStems ? s.title || undefined : 'Stems work on files (and YouTube in the desktop app)'}>
        {name ?? <em>DECK {d}</em>}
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
        {/* VOL | FX ALL beside the scale they change. The same sends on another surface: nothing in the sound moves. */}
        <span className="desk-page" role="radiogroup" aria-label={'What the faders of deck ' + d + ' do'}>
          <button role="radio" aria-checked={onFader === null && !fxAll} className={'desk-key' + (onFader === null && !fxAll ? ' on' : '')} onClick={() => onPage(false)} title="VOLUME: the faders set the level of each stem">
            VOL
          </button>
          <button role="radio" aria-checked={onFader === null && fxAll} className={'desk-key' + (onFader === null && fxAll ? ' on' : '')} onClick={() => onPage(true)} title="FX ALL: the faders send each stem into the AUX picked under its knobs, all together">
            FX
            <br />
            ALL
          </button>
        </span>
        <div className="desk-scale" aria-hidden="true">
          <span>
            {(onFader !== null || fxAll ? SEND_MARKS : DB_MARKS).map((m) => (
              <i key={m.label} style={{ bottom: capAt(m.at) }}>
                {m.label}
              </i>
            ))}
          </span>
        </div>
        {STEMS.map((st) => (
          <Strip key={st} deck={deck} stem={st} fxAll={fxAll} fallback={fallback} onFader={onFader} meter={(el) => (bars.current[st] = el)} />
        ))}
      </div>
    </section>
  )
}

/** A key that shows what is picked and opens the list of choices. */
function DeskPick<T extends string | number>({ label, title, className, value, options, onPick }: { label: string; title?: string; className?: string; value: T; options: { id: T; label: string; hint?: string }[]; onPick: (id: T) => void }) {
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
  const now = options.find((o) => o.id === value)!
  return (
    <div className={'plg2-pick desk-pick' + (className ? ' ' + className : '')} ref={box}>
      <button className={'plg2-pick-now' + (open ? ' open' : '')} aria-haspopup="listbox" aria-expanded={open} aria-label={label + ': ' + now.label} title={title ?? now.hint} onClick={() => setOpen(!open)}>
        {now.label}
        <svg viewBox="0 0 10 6" width="8" height="5" aria-hidden="true">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
      {open && (
        <div className="plg2-pick-list" role="listbox" aria-label={label}>
          {options.map((o) => (
            <button
              key={o.id}
              role="option"
              aria-selected={o.id === value}
              className={o.id === value ? 'on' : ''}
              title={o.hint}
              onClick={() => {
                onPick(o.id)
                setOpen(false)
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The effects as the narrow column names them. */
const FX_SHORT = AUX_FX.map((f) => (f.id === 'none' ? { ...f, label: 'Empty' } : f))

/** One knob of the effect column, with its name and what it is set to under it. */
function FxKnob({ label, value, format, onChange }: { label: string; value: number; format: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <div className="desk-fxknob">
      <Knob label={label} value={value} min={0} max={1} reset={0.5} format={format} onChange={onChange} />
      <span aria-hidden="true">
        <b>{label}</b>
        <small>{format(value)}</small>
      </span>
    </div>
  )
}

/**
 * Between the two decks: the effect of one AUX under the hand (its feedback, its time), without leaving
 * the faders. Pick the AUX here or with EDIT on its return.
 */
function AuxEdit({ i, onPick }: { i: number; onPick: (i: number) => void }) {
  const p = useStore(plugin)
  const aux = p.aux[i]
  const fx = AUX_FX.find((f) => f.id === aux.fx)!
  const empty = aux.fx === 'none'
  const sending = (['A', 'B'] as const).some((d) => STEMS.some((st) => p.send[i][d][st] > 0))
  return (
    <section className={'desk-fx aux' + (i + 1) + (aux.bypass && !empty ? ' bypassed' : '')} aria-label={'AUX ' + (i + 1) + ' effect settings'}>
      <DeskPick label="AUX shown" title="Which AUX these knobs work" className="which" value={i} options={p.aux.map((a, k) => ({ id: k, label: 'AUX ' + (k + 1), hint: AUX_FX.find((f) => f.id === a.fx)!.label }))} onPick={onPick} />
      <DeskPick label={'AUX ' + (i + 1) + ' effect'} className="effect" value={aux.fx} options={FX_SHORT} onPick={(id: AuxFx) => plugin.updateAux(i, { fx: id })} />
      <div className="desk-fxknobs">
        {empty ? (
          <p>Pick an effect</p>
        ) : (
          <>
            <FxKnob label={fx.a} value={aux.a} format={fx.fmtA ?? pct} onChange={(v) => plugin.updateAux(i, { a: v })} />
            <FxKnob label={fx.b} value={aux.b} format={pct} onChange={(v) => plugin.updateAux(i, { b: v })} />
          </>
        )}
      </div>
      <button className="desk-key" disabled={!sending} onClick={() => plugin.clearSends(i)} title={'Every send into AUX ' + (i + 1) + ' back to zero'}>
        CLEAR
        <br />
        SENDS
      </button>
    </section>
  )
}

/**
 * One AUX return: its key (the effect's name; pressed, the faders send into it), return level, EDIT
 * (shows it between the decks) and BYP.
 */
function AuxReturn({ i, editing, onEdit, onFader, onKey }: { i: number; editing: boolean; onEdit: () => void; onFader: boolean; onKey: () => void }) {
  const p = useStore(plugin)
  const aux = p.aux[i]
  const fx = AUX_FX.find((f) => f.id === aux.fx)!
  const empty = aux.fx === 'none'
  // Something going in right now, by the knobs or by a move of the AI.
  const fed = useEngineValue(() => ((['A', 'B'] as const).some((d) => STEMS.some((st) => plugin.sendNow(i, d, st) > 0.02)) ? 1 : 0)) === 1
  return (
    <div className={'desk-ret aux' + (i + 1) + (empty ? ' empty' : '') + (aux.bypass ? ' bypassed' : '') + (fed && !empty && !aux.bypass ? ' live' : '')}>
      <div className="desk-ret-top">
        <button
          className={'desk-auxkey' + (onFader ? ' on' : '')}
          aria-pressed={onFader}
          aria-label={'AUX ' + (i + 1) + ' (' + fx.label + ') on the faders'}
          onClick={onKey}
          title={onFader ? 'Press again: the faders go back to what they were' : 'AUX ' + (i + 1) + ' (' + fx.hint + ') on the faders of both decks: each fader is that stem’s send into it'}
        >
          <b>AUX {i + 1}</b>
          <small>{fx.label}</small>
          <i aria-hidden="true" />
        </button>
        {/* The ring shows the real return level, from zero; double-click still goes back to 70%. */}
        <Knob label="RETURN" value={aux.ret} min={0} max={1} reset={0.7} origin={0} format={pct} onChange={(v) => plugin.updateAux(i, { ret: v })} />
        <button className={'desk-key edit' + (editing ? ' on' : '')} aria-pressed={editing} onClick={onEdit} title={'Show AUX ' + (i + 1) + ' (' + fx.label + ') in the effect column between the decks'}>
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
    </div>
  )
}

/** Right side: the four AUX returns. */
function AuxReturns({ edit, onEdit, onFader, onKey }: { edit: number; onEdit: (i: number) => void; onFader: number | null; onKey: (i: number) => void }) {
  const p = useStore(plugin)
  return (
    <section className="desk-aux" aria-label="AUX returns">
      <header className="desk-head">
        <b>AUX RETURNS</b>
      </header>
      {p.aux.map((_, i) => (
        <AuxReturn key={i} i={i} editing={edit === i} onEdit={() => onEdit(i)} onFader={onFader === i} onKey={() => onKey(i)} />
      ))}
    </section>
  )
}

function savedPages(): Pages {
  try {
    const v = localStorage.getItem(LS_FXALL) ?? ''
    // '1' is how the one FX ALL page of both decks was kept.
    return { A: v === '1' || v.includes('A'), B: v === '1' || v.includes('B') }
  } catch {
    return { A: false, B: false }
  }
}

function savedEdit(): number | null {
  try {
    const v = localStorage.getItem(LS_EDIT)
    return v !== null && ['0', '1', '2', '3'].includes(v) ? Number(v) : null
  } catch {
    return null
  }
}

/**
 * The desk (FX tab): each stem of each deck is a channel strip with sends into four AUX, a fader, a
 * meter, an ON/OFF name plate and a headphone cue. Each deck has two pages for its faders, VOLUME and
 * FX ALL, like the layers of a digital desk, and an AUX key on the right puts the sends into that AUX on
 * all of them. Between the decks, the effect of one AUX under the hand; the four returns on the right. Both decks side by side when they fit; on a narrow window, DECK A /
 * DECK B picks one (it follows the deck on air until one is picked).
 */
export function StemDesk({ children }: { children?: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const [both, setBoth] = useState(true)
  const [picked, setPicked] = useState<DeckName | null>(null)
  const [pages, setPages] = useState(savedPages)
  // Sends on fader, as on a digital desk: the AUX whose key is down. A layer over the pages, not kept.
  const [onFader, setOnFader] = useState<number | null>(null)
  const page = (d: DeckName, on: boolean) => {
    setOnFader(null)
    const next = { ...pages, [d]: on }
    setPages(next)
    try {
      localStorage.setItem(LS_FXALL, (['A', 'B'] as const).filter((k) => next[k]).join(''))
    } catch {
      /* not remembered */
    }
  }
  const aux = useStore(plugin).aux
  const [chosen, setChosen] = useState(savedEdit)
  // Until one is chosen, the column shows the first echo: its feedback is what the hand looks for.
  const edit = chosen ?? Math.max(0, aux.findIndex((x) => x.fx === 'dubecho' || x.fx === 'delay'))
  const choose = (i: number) => {
    setChosen(i)
    try {
      localStorage.setItem(LS_EDIT, String(i))
    } catch {
      /* not remembered */
    }
  }
  const auxKey = (i: number) => {
    setOnFader(onFader === i ? null : i)
    if (onFader !== i) choose(i)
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
  const onAir: DeckName = b.playing && !a.playing ? 'B' : 'A'
  const one = picked ?? onAir
  const shown = both ? decks : decks.filter((d) => d.name === one)
  const column = <AuxEdit key="fx" i={edit} onPick={choose} />
  // One deck at a time: its name in the header becomes the two tabs.
  const tabs = (
    <span className="desk-decks" role="tablist" aria-label="Deck shown">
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
    </span>
  )
  return (
    <div className={'desk' + (both ? ' both' : ' one')} ref={root}>
      <div className="desk-mixer">
        <div className="desk-decksrow">
          {shown.map((deck, n) => (
            <Fragment key={deck.name}>
              {both && n === 1 && column}
              <DeckStrips deck={deck} fallback={edit} onFader={onFader} fxAll={pages[deck.name as DeckName]} onPage={(on) => page(deck.name as DeckName, on)} name={both ? undefined : tabs} />
            </Fragment>
          ))}
          {!both && column}
        </div>
      </div>
      <AuxReturns edit={edit} onEdit={choose} onFader={onFader} onKey={auxKey} />
      {children}
    </div>
  )
}
