import { useEffect, useRef, useState } from 'react'
import { EnginePanel, GearIcon } from './EnginePanel'
import { useStore } from '../store'
import { ui } from '../ui'
import { Knob } from './Knob'
import { CuePlus } from './CueKeys'
import { DecayKeys } from './DecayKeys'
import { DubSoundMenu, SoundChoices, type FireKey } from './DubSoundMenu'
import { SoundPads } from './MixerView'
import { phonesIcon } from './MixerDesk'
import { EchoUnit } from './Rack'
import { VoicePanel } from './VoicePanel'
import { deckA, deckB, type Deck } from '../engine/deck'
import { DUB_PRESET_DRAG, dubBox, FACTORY, PATCH_LIMITS, SURPRISE_PRESET } from '../engine/dubbox'
import { aiFire } from '../engine/aifire'
import { outboard } from '../engine/outboard'
import { DUB_BEATS, DUB_LIMITS, DUB_PRESETS, dubSettings } from '../engine/dub'
import { FX, type FxType } from '../engine/fx'
import { AUX_FX, plugin } from '../engine/plugin'
import { STEMS, type Stem } from '../engine/stems'

const pct = (v: number): string => Math.round(v * 100) + '%'
const hz = (v: number): string => (v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz')
const toLog = (v: number, lo: number, hi: number): number => Math.log(v / lo) / Math.log(hi / lo)
const fromLog = (t: number, lo: number, hi: number): number => lo * Math.pow(hi / lo, t)
const filterText = (v: number): string =>
  Math.abs(v) < 0.04 ? 'OFF' : v < 0 ? 'LP ' + Math.round(-v * 100) + '%' : 'HP ' + Math.round(v * 100) + '%'

const FX_LABEL: Record<FxType, string> = { echo: 'ECHO', reverb: 'REVERB', flanger: 'FLANGE', wah: 'WAH' }

/** What kind of sound a Dub Box preset is, for the colour of its pad. */
function soundKind(name: string): string {
  const p = FACTORY.find((x) => x.name === name)?.patch
  if (!p) return 'mine'
  if (p.voice === 'siren') return 'siren'
  if (p.voice === 'spring') return 'spring'
  if (p.voice === 'noise') return 'noise'
  return 'fx'
}

/** A button that plays while held (pointer captured, so sliding off does not leave it stuck). */
function Hold({
  className,
  on,
  label,
  title,
  press,
  menu,
}: {
  className: string
  on: boolean
  label: React.ReactNode
  title: string
  press(down: boolean): void
  menu?(e: React.MouseEvent<HTMLButtonElement>): void // right click: opens a list instead of playing
}) {
  return (
    <button
      className={className + (on ? ' on' : '')}
      title={title}
      onPointerDown={(e) => {
        if (menu && (e.button !== 0 || e.ctrlKey)) return
        e.currentTarget.setPointerCapture(e.pointerId)
        press(true)
      }}
      onPointerUp={(e) => (!menu || e.button === 0) && press(false)}
      onPointerCancel={() => press(false)}
      onContextMenu={menu}
    >
      {label}
    </button>
  )
}

/**
 * DUB page: the Dub Box played live. The sound and its knobs on top, the sounds as coloured pads
 * (quick pads 1–4, then the factory sounds), and FIRE, FIRE 2, DROP and SURPRISE as the big buttons.
 */
/** What AI FIRE is about to do, laid over the top of the big keys (no room taken). */
export function AiFireSay() {
  const a = useStore(aiFire)
  if (!a.say) return null
  return (
    <span className={'cp-aisay' + (a.firing ? ' firing' : '')} role="status">
      {a.say}
    </span>
  )
}

/** AI FIRE: arms one Dub Box shot for the next good moment of the deck on air (see engine/aifire). */
/** CUE for the Dub Box: hear FIRE and the pads in the headphones (the headphone icon, like the decks' PFL). */
function DubCue() {
  const d = useStore(dubBox)
  return (
    <span className="cue-pair">
    <button
      className={'cp-b cp-sq cp-cue cue-key' + (d.cueMode === 'main' ? ' plus' : '') + (d.pfl ? ' on' : '')}
      aria-pressed={d.pfl}
      aria-label="Pre-listen the Dub Box in the headphones"
      onClick={() => dubBox.togglePfl()}
      title={'CUE: hear the Dub Box (FIRE and pads) in the headphones' + (d.cueMode === 'only' ? ', off the floor' : ', and on the floor')}
    >
      {phonesIcon}
    </button>
    <CuePlus cue={d.pfl} mode={d.cueMode} onMode={(m) => dubBox.setCueMode(m)} />
    </span>
  )
}

/**
 * One of the two FIRE keys, each with the name of its sound. Left click plays it, right click picks its
 * sound; a sound dragged from the Dub Box list goes on it too.
 */
export function FireButton({ target }: { target: FireKey }) {
  const d = useStore(dubBox)
  const [at, setAt] = useState<{ top: number; left: number } | null>(null)
  const [over, setOver] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!at) return
    const away = (e: PointerEvent) => !list.current?.contains(e.target as Node) && setAt(null)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAt(null)
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [at])
  const second = target === 2
  const name = second ? d.fire2.name : (d.preset ?? ((d.patch.voice === 'sample' && d.patch.sampleName) || 'Edited'))
  return (
    <div
      className="dp-firecell"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DUB_PRESET_DRAG)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const dragged = e.dataTransfer.getData(DUB_PRESET_DRAG)
        if (!dragged) return
        if (second) dubBox.setFire2(dragged)
        else dubBox.usePreset(dragged)
      }}
    >
      <Hold
        className={'dp-key ' + (second ? 'dp-fire2' : 'dp-fire') + (over ? ' over' : '')}
        on={second ? d.fire2Playing : d.playing}
        label={
          <>
            <b>FIRE {target}</b>
            <small>{name}</small>
          </>
        }
        title={'FIRE ' + target + ': plays ' + name + (d.mode === 'hold' ? ' while pressed' : ', tap on, tap off') + '. Right-click to pick another sound'}
        press={(down) => (second ? dubBox.fireSecond(down) : dubBox.fire(down))}
        menu={(e) => {
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ top: r.bottom + 6, left: Math.max(8, Math.min(window.innerWidth - 308, r.left)) })
        }}
      />
      {at && (
        <div
          ref={list}
          className="dbx-pop fire-pop"
          role="menu"
          aria-label={'FIRE ' + target + ' sound'}
          style={{ position: 'fixed', top: at.top, left: at.left, bottom: 'auto', maxHeight: window.innerHeight - at.top - 8 }}
        >
          <SoundChoices target={target} done={() => setAt(null)} />
        </div>
      )}
    </div>
  )
}

export function AiFireKey() {
  const a = useStore(aiFire)
  const on = a.armed || a.firing
  return (
    <button
      className={'cp-b cp-aifire' + (on ? ' on' : '')}
      aria-pressed={on}
      onClick={() => aiFire.toggle()}
      title={
        on
          ? (a.say ? a.say + '. ' : '') + 'Press again to cancel: the FIRE sound and its echo stay as they were'
          : 'AI FIRE: listens to the deck on air and fires a Dub Box sound at the next good moment (phrase end, vocal gap, break). Once; press again to cancel'
      }
    >
      AI FIRE{a.armed && a.left !== null ? <b className="cp-count">{a.left}</b> : null}
    </button>
  )
}

export function DubPage() {
  const d = useStore(dubBox)
  const o = useStore(outboard)
  const pro = useStore(ui).mode === 'pro'
  const [sounds, setSounds] = useState(false)
  const [engine, setEngine] = useState(false)
  const engineKey = useRef<HTMLButtonElement>(null)
  const [padPage, setPadPage] = useState(0)
  const p = d.patch
  const [pLo, pHi] = PATCH_LIMITS.pitch
  const [rLo, rHi] = PATCH_LIMITS.lfoRate

  return (
    <div className="cp cp-dubv2">
      <div className="dp-top">
        {/* DUB PERFORMANCE: the four keys played live, AI FIRE under them. */}
        <section className="dp-panel dp-perf" aria-label="Dub performance">
          <header className="dp-head">
            <b>DUB PERFORMANCE</b>
          </header>
          <div className="dp-keys">
            <AiFireSay />
            <FireButton target={1} />
            <FireButton target={2} />
            <button className={'dp-key dp-drop' + (o.dropping ? ' on' : '')} onClick={() => outboard.drop()} title="DROP: the bass out for one bar, back in on the one">
              DROP
            </button>
            <button
              className={'dp-key dp-surprise' + (d.preset === SURPRISE_PRESET ? ' lit' : '')}
              onClick={() => dubBox.surprise()}
              title="SURPRISE: a random take on this sound. FIRE 1 keeps playing it (Last surprise in the menu)"
            >
              SURPRISE
            </button>
          </div>
          <div className="dp-perfoot">
            <AiFireKey />
            <button className="cp-b cp-sq dp-more" onClick={() => ui.open('dubbox')} title="Every Dub Box setting (Dub Box tab)" aria-label="All Dub Box settings">
              ⋯
            </button>
          </div>
        </section>

        {/* DUB ENGINE: the knobs of the FIRE 1 sound, then the sound of each FIRE key (‹ menu ›). */}
        <section className="dp-panel dp-engine" aria-label="Dub engine">
          <header className="dp-head">
            <b>DUB ENGINE</b>
            <button
              ref={engineKey}
              className={'cp-b cp-sq dp-gear' + (engine ? ' on' : '')}
              aria-expanded={engine}
              aria-label="DUB engine: the decks' DUB echo settings"
              title="ENGINE: the decks' DUB echo — presets, time, feedback, tone, low cut, spring, level and how the DUB key behaves"
              onClick={() => setEngine(!engine)}
            >
              <GearIcon />
            </button>
            <span className="dp-fill" />
            {pro && <small className="dp-knobsof">KNOBS: FIRE 1</small>}
          </header>
          {pro && (
            <div className="dp-knobs">
              <Knob
                label="PITCH"
                value={toLog(p.pitch, pLo, pHi)}
                min={0}
                max={1}
                reset={toLog(440, pLo, pHi)}
                format={(v) => hz(fromLog(v, pLo, pHi))}
                onChange={(v) => dubBox.updatePatch({ pitch: fromLog(v, pLo, pHi) })}
              />
              <Knob
                label="LFO"
                value={toLog(p.lfoRate, rLo, rHi)}
                min={0}
                max={1}
                reset={toLog(1.6, rLo, rHi)}
                format={(v) => fromLog(v, rLo, rHi).toFixed(1) + ' Hz'}
                onChange={(v) => dubBox.updatePatch({ lfoRate: fromLog(v, rLo, rHi) })}
              />
              <Knob label="ECHO" value={p.echo} min={0} max={1} reset={0.5} format={pct} onChange={(v) => dubBox.updatePatch({ echo: v })} />
              <Knob label="FILTER" value={d.filter} format={filterText} onChange={(v) => dubBox.setFilter(v)} />
              <Knob label="LEVEL" value={d.level} min={0} max={1} reset={0.8} format={pct} onChange={(v) => dubBox.setLevel(v)} />
            </div>
          )}
          <div className="dp-sounds">
            {([1, 2] as const).map((n) => (
              <div className="dp-soundrow" key={n}>
                <b>FIRE {n}</b>
                <button className="cp-b cp-sq" onClick={() => (n === 1 ? dubBox.stepPreset(-1) : dubBox.stepFire2(-1))} aria-label={'Previous FIRE ' + n + ' sound'} title="Previous sound">
                  ‹
                </button>
                <div className="cp-menu dp-menu">
                  <DubSoundMenu target={n} />
                </div>
                <button className="cp-b cp-sq" onClick={() => (n === 1 ? dubBox.stepPreset(1) : dubBox.stepFire2(1))} aria-label={'Next FIRE ' + n + ' sound'} title="Next sound">
                  ›
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
      {engine && (
        <EnginePanel
          anchor={engineKey.current}
          title="DUB ENGINE"
          tag={<span className="engine-tag">the DUB key of deck A and B</span>}
          onClose={() => setEngine(false)}
          width={520}
        >
          <DubEngine />
        </EnginePanel>
      )}

      {/* DUB PADS: each pad plays its own sound the moment it is pressed, apart from FIRE. */}
      <section className="dp-panel dp-pads" aria-label="Dub pads">
        <header className="dp-head">
          <b>DUB PADS</b>
          <div className="cp-seg" role="radiogroup" aria-label="Pads play">
            <button role="radio" aria-checked={!sounds} className={!sounds ? 'on' : ''} onClick={() => setSounds(false)} title="Pads play the Dub Box sounds">
              SOUNDS
            </button>
            <button role="radio" aria-checked={sounds} className={sounds ? 'on' : ''} onClick={() => setSounds(true)} title="Pads play the sampler">
              SAMPLER
            </button>
          </div>
          {!sounds && (
            <div className="cp-seg" role="radiogroup" aria-label="Pads play while" title="The pads: HOLD sounds while pressed, LATCH stays on until pressed again">
              <button role="radio" aria-checked={d.padMode === 'hold'} className={d.padMode === 'hold' ? 'on' : ''} onClick={() => dubBox.setPadMode('hold')}>
                HOLD
              </button>
              <button role="radio" aria-checked={d.padMode === 'latch'} className={d.padMode === 'latch' ? 'on' : ''} onClick={() => dubBox.setPadMode('latch')}>
                LATCH
              </button>
            </div>
          )}
          <span className="dp-fill" />
          <DubCue />
        </header>
        {sounds ? (
          <div className="cp-sampler dp-sampler">
            <SoundPads page={padPage} setPage={setPadPage} />
          </div>
        ) : (
          <div className="dp-padgrid">
            {[0, 1, 2, 3].map((i) => {
              const slot = d.slots[i] ?? null
              return (
                <button
                  key={'s' + i}
                  className={'cp-sound dp-pad' + (slot ? '' : ' empty') + (d.slotPlaying === i ? ' on' : '')}
                  disabled={!slot}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId)
                    dubBox.fireSlot(i, true)
                  }}
                  onPointerUp={() => dubBox.fireSlot(i, false)}
                  onPointerCancel={() => dubBox.fireSlot(i, false)}
                  title={slot ? 'Pad ' + (i + 1) + ': plays ' + slot.name : 'Pad ' + (i + 1) + ': empty (save a sound in the Dub Box tab)'}
                >
                  <small>PAD {i + 1}</small>
                  <span>{slot?.name ?? 'empty'}</span>
                </button>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}

/** One deck's own effect: the effect, on / off, how much, and THROW into the tape echo. */
function DeckFx({ deck }: { deck: Deck }) {
  const s = useStore(deck)
  const o = useStore(outboard)
  const name = deck.name as 'A' | 'B'
  return (
    <section className={'cp-sec cp-deckfx ' + name.toLowerCase()} aria-label={'Deck ' + name + ' effect'}>
      <div className="cp-row">
        <span className="cp-tag">{name}</span>
        <span className="cp-lab" style={{ flex: 1 }}>
          Deck effect
        </span>
        <button
          className={'cp-b' + (s.fxOn ? ' on' : '')}
          aria-pressed={s.fxOn}
          disabled={!deck.canFx}
          onClick={() => deck.toggleFx()}
          title={deck.canFx ? 'Effect on / off' : 'Effects work on files, and on YouTube clips in the desktop app'}
        >
          {s.fxOn ? 'ON' : 'OFF'}
        </button>
      </div>
      <div className="cp-fxpick" role="radiogroup" aria-label={'Deck ' + name + ' effect type'}>
        {FX.map((fx) => (
          <button
            key={fx}
            role="radio"
            aria-checked={s.fx === fx}
            className={s.fx === fx ? 'on' : ''}
            disabled={!deck.canFx}
            onClick={() => deck.setFx(fx)}
            title={fx === 'flanger' ? 'Flanger' : undefined}
          >
            {FX_LABEL[fx]}
          </button>
        ))}
      </div>
      <div className="cp-row">
        <Knob label="AMOUNT" value={s.fxAmount} min={0} max={1} reset={0.5} format={pct} onChange={(v) => deck.setFxAmount(v)} />
        <span style={{ flex: 1 }} />
        <Hold
          className="cp-b cp-throw"
          on={o.throwing[name]}
          label="THROW"
          title={
            o.throwMode === 'bar'
              ? 'THROW into the tape echo: the music drops out, its last beat rings, it comes back on the next bar'
              : 'THROW into the tape echo while held'
          }
          press={(down) => outboard.throwPress(name, down)}
        />
      </div>
    </section>
  )
}

/** FX page: each deck's effect and THROW and, in Pro, the two AUX effects fed by the stems. */
export function FxPage() {
  return <EffectsPage part="fx" />
}

/** DECK DUB page: the echo of the decks' DUB button. */
export function EchoPage() {
  return <EffectsPage part="echo" />
}

/** TAPE page: the tape echo on the master. */
export function TapePage() {
  return <EffectsPage part="tape" />
}

/** DUB ENGINE (opened from the DUB page): the decks' DUB echo — presets, knobs and behaviour. */
export function DubEngine() {
  return <EffectsPage part="echo" />
}

/** The effects, split over three pages so none of them has to scroll. */
function EffectsPage({ part }: { part: 'fx' | 'echo' | 'tape' }) {
  const dub = useStore(dubSettings)
  const pro = useStore(ui).mode === 'pro'
  return (
    <div className={'cp cp-fx cp-part-' + part}>
      {part === 'fx' && (
        <div className="cp-two">
          <DeckFx deck={deckA} />
          <DeckFx deck={deckB} />
        </div>
      )}
      {part === 'fx' && pro && <AuxBands />}
      {part === 'echo' && (
        <section className="cp-sec cp-echo" aria-label="Deck DUB button">
          {/* The echo itself: how it sounds (presets and knobs), shared by both decks' DUB keys. */}
          <div className="cp-row cp-ghead">
            <span className="cp-grp">DUB ECHO</span>
            <span className="cp-both" title="One echo, shared by the DUB key of both decks">
              <i className="a">A</i>
              <i className="b">B</i>
            </span>
            <span style={{ flex: 1 }} />
            <button
              className="cp-b"
              onClick={() => dubSettings.update({ ...DUB_PRESETS[0].settings })}
              title="Back to the Classic DUB"
            >
              RESET
            </button>
            <button className="cp-b cp-more" onClick={() => ui.openSettings('decks')} title="Every DUB setting (Settings › Decks)" aria-label="All DUB settings">
              ⋯
            </button>
          </div>
          <div className="cp-fxpick cp-presets" role="radiogroup" aria-label="DUB presets">
            {DUB_PRESETS.map((pr) => {
              const on = (Object.keys(pr.settings) as (keyof typeof pr.settings)[]).every((k) => dub[k] === pr.settings[k])
              return (
                <button
                  key={pr.name}
                  role="radio"
                  aria-checked={on}
                  className={on ? 'on' : ''}
                  onClick={() => dubSettings.update({ ...pr.settings })}
                >
                  {pr.name}
                </button>
              )
            })}
          </div>
          <div className="cp-knobs">
            <Knob
              label="TIME"
              value={Math.max(
                0,
                DUB_BEATS.findIndex((b) => b.value === dub.beats),
              )}
              min={0}
              max={DUB_BEATS.length - 1}
              reset={2}
              format={(v) => DUB_BEATS[Math.round(v)].label.replace(' beats', '').replace(' beat', '')}
              onChange={(v) => dubSettings.update({ beats: DUB_BEATS[Math.round(v)].value })}
            />
            <Knob
              label="FDBK"
              value={dub.feedback}
              min={DUB_LIMITS.feedback[0]}
              max={DUB_LIMITS.feedback[1]}
              reset={0.72}
              format={pct}
              onChange={(v) => dubSettings.update({ feedback: v })}
            />
            <Knob
              label="TONE"
              value={dub.tone}
              min={DUB_LIMITS.tone[0]}
              max={DUB_LIMITS.tone[1]}
              reset={3000}
              format={(v) => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : Math.round(v) + '')}
              onChange={(v) => dubSettings.update({ tone: v })}
            />
            <Knob
              label="LOW CUT"
              value={dub.lowCut}
              min={DUB_LIMITS.lowCut[0]}
              max={DUB_LIMITS.lowCut[1]}
              reset={380}
              format={(v) => Math.round(v) + ' Hz'}
              onChange={(v) => dubSettings.update({ lowCut: v })}
            />
            <Knob
              label="SPRING"
              value={dub.space}
              min={0}
              max={1}
              reset={0}
              format={pct}
              onChange={(v) => dubSettings.update({ space: v })}
            />
            <Knob
              label="LEVEL"
              value={dub.level}
              min={DUB_LIMITS.level[0]}
              max={DUB_LIMITS.level[1]}
              reset={1}
              format={pct}
              onChange={(v) => dubSettings.update({ level: v })}
            />
          </div>
          {/* The DUB key on each deck: how it is held, what the music does meanwhile and after. */}
          <div className="cp-row cp-ghead cp-gsep">
            <span className="cp-grp">BEHAVIOUR</span>
            <span className="cp-note">trigger · dry signal · release · decay</span>
          </div>
          <div className="cp-row cp-keyrows" style={{ flexWrap: 'wrap' }}>
            <div className="cp-seg" role="radiogroup" aria-label="Trigger mode" title="Trigger mode: HOLD echoes while the DUB key is held, LATCH stays on until pressed again">
              <button
                role="radio"
                aria-checked={dub.mode === 'hold'}
                className={dub.mode === 'hold' ? 'on' : ''}
                onClick={() => dubSettings.update({ mode: 'hold' })}
              >
                HOLD
              </button>
              <button
                role="radio"
                aria-checked={dub.mode === 'latch'}
                className={dub.mode === 'latch' ? 'on' : ''}
                onClick={() => dubSettings.update({ mode: 'latch' })}
              >
                LATCH
              </button>
            </div>
            <div className="cp-seg" role="radiogroup" aria-label="Dry signal" title="Dry signal: the music KEEPs playing under the echo, or CUTs out">
              <button
                role="radio"
                aria-checked={dub.dry === 'keep'}
                className={dub.dry === 'keep' ? 'on' : ''}
                onClick={() => dubSettings.update({ dry: 'keep' })}
              >
                KEEP
              </button>
              <button
                role="radio"
                aria-checked={dub.dry === 'cut'}
                className={dub.dry === 'cut' ? 'on' : ''}
                onClick={() => dubSettings.update({ dry: 'cut' })}
              >
                CUT
              </button>
            </div>
            <div className="cp-seg" role="radiogroup" aria-label="Release" title="Release: the echo rings out with its NATURAL TAIL for the DECAY bars, or FAST CUT">
              <button
                role="radio"
                aria-checked={dub.release === 'ring'}
                className={dub.release === 'ring' ? 'on' : ''}
                onClick={() => dubSettings.update({ release: 'ring' })}
              >
                NATURAL TAIL
              </button>
              <button
                role="radio"
                aria-checked={dub.release === 'fade'}
                className={dub.release === 'fade' ? 'on' : ''}
                onClick={() => dubSettings.update({ release: 'fade' })}
              >
                FAST CUT
              </button>
            </div>
            <div className="cp-decay">
              <span>DECAY</span>
              <DecayKeys
                of="dub"
                value={dub.decay}
                disabled={dub.release === 'fade'}
                onChange={(decay) => dubSettings.update({ decay })}
                title={dub.release === 'fade' ? 'DECAY works with NATURAL TAIL' : 'DECAY: after the DUB key is let go, the echo ends within these bars (2× doubles them)'}
              />
            </div>
          </div>
        </section>
      )}
      {part === 'tape' && (
        <section className="cp-sec cp-tape" aria-label="Tape echo">
          <div className="cp-row cp-ghead">
            <span className="cp-grp">TAPE ECHO</span>
            <span className="cp-note">on the master</span>
            <span style={{ flex: 1 }} />
            <button className="cp-b cp-more" onClick={() => ui.open('echo')} title="Every tape echo setting (Tape echo tab)" aria-label="All tape echo settings">
              ⋯
            </button>
          </div>
          <EchoUnit />
        </section>
      )}
    </div>
  )
}

const STEM_SHORT: Record<Stem, string> = { vocal: 'VOC', instr: 'INST', bass: 'BASS', kick: 'KICK', hat: 'HATS' }

/**
 * The two AUX effects of the FX page. Each band: the effect and CLEAR on top, then one row of knobs —
 * the effect's two settings, its return LEVEL, and how much of each stem of deck A and deck B is sent
 * into it (after the deck's fader).
 */
function AuxBands() {
  const p = useStore(plugin)
  return (
    <>
      {p.aux.slice(0, 2).map((aux, i) => {
        const fx = AUX_FX.find((f) => f.id === aux.fx)!
        const sending = (['A', 'B'] as const).some((d) => STEMS.some((st) => p.send[i][d][st] > 0))
        return (
          <section key={i} className={'cp-sec cp-auxband' + (sending ? ' on' : '')} aria-label={'AUX ' + (i + 1)}>
            <div className="cp-row">
              <span className="cp-tag">AUX {i + 1}</span>
              <div className="cp-seg" role="radiogroup" aria-label={'AUX ' + (i + 1) + ' effect'}>
                {AUX_FX.map((f) => (
                  <button
                    key={f.id}
                    role="radio"
                    aria-checked={aux.fx === f.id}
                    className={aux.fx === f.id ? 'on' : ''}
                    title={f.hint}
                    onClick={() => plugin.updateAux(i, { fx: f.id })}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <span style={{ flex: 1 }} />
              <button
                className="cp-b"
                disabled={!sending}
                onClick={() => plugin.clearSends(i)}
                title="Every send of this AUX back to zero"
              >
                CLEAR
              </button>
            </div>
            <div className="cp-auxknobs">
              <div className="cp-auxgroup">
                <Knob
                  label={fx.a}
                  value={aux.a}
                  min={0}
                  max={1}
                  reset={0.5}
                  format={pct}
                  onChange={(v) => plugin.updateAux(i, { a: v })}
                />
                <Knob
                  label={fx.b}
                  value={aux.b}
                  min={0}
                  max={1}
                  reset={0.5}
                  format={pct}
                  onChange={(v) => plugin.updateAux(i, { b: v })}
                />
                <Knob
                  label="LEVEL"
                  value={aux.ret}
                  min={0}
                  max={1}
                  reset={0.7}
                  format={pct}
                  onChange={(v) => plugin.updateAux(i, { ret: v })}
                />
              </div>
              {(['A', 'B'] as const).map((d) => (
                <div
                  key={d}
                  className={'cp-auxgroup sends ' + d.toLowerCase()}
                  title={'Stems of deck ' + d + ' sent into AUX ' + (i + 1)}
                >
                  <em>{d}</em>
                  {STEMS.map((st) => (
                    <Knob
                      key={st}
                      label={STEM_SHORT[st]}
                      value={p.send[i][d][st]}
                      min={0}
                      max={1}
                      reset={0}
                      format={pct}
                      onChange={(v) => plugin.setSend(i, d, st, v)}
                    />
                  ))}
                </div>
              ))}
            </div>
          </section>
        )
      })}
    </>
  )
}

/**
 * One side of the FX page (deck A on the left of the master, deck B on the right): the deck's own
 * effect and THROW, then — in Pro — how much of each of its stems goes into AUX 1 and AUX 2. The AUX
 * effects themselves are shared by both decks: their "⋯" opens the FX tab below, where they are set.
 */
export function FxSide({ deck }: { deck: Deck }) {
  const p = useStore(plugin)
  const pro = useStore(ui).mode === 'pro'
  const d = deck.name as 'A' | 'B'
  return (
    <div className={'cp cp-fxside ' + d.toLowerCase()}>
      <DeckFx deck={deck} />
      {pro &&
        p.aux.slice(0, 2).map((aux, i) => {
          const fx = AUX_FX.find((f) => f.id === aux.fx)!
          return (
            <section key={i} className="cp-sec cp-sendrow" aria-label={'Deck ' + d + ' stems into AUX ' + (i + 1)}>
              <div className="cp-row">
                <span className="cp-lab">
                  AUX {i + 1} · {fx.label}
                </span>
                <span style={{ flex: 1 }} />
                <button
                  className="mx-sec-more"
                  onClick={() => ui.open('plugin')}
                  aria-label={'AUX ' + (i + 1) + ' effect and settings (Stem mixer tab, below)'}
                  title={'AUX ' + (i + 1) + ': effect, its settings and LEVEL (Stem mixer tab, below)'}
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    <circle cx="3" cy="8" r="1.6" fill="currentColor" />
                    <circle cx="8" cy="8" r="1.6" fill="currentColor" />
                    <circle cx="13" cy="8" r="1.6" fill="currentColor" />
                  </svg>
                </button>
              </div>
              <div className="cp-sendknobs">
                {STEMS.map((st) => (
                  <Knob
                    key={st}
                    label={STEM_SHORT[st]}
                    value={p.send[i][d][st]}
                    min={0}
                    max={1}
                    reset={0}
                    format={pct}
                    onChange={(v) => plugin.setSend(i, d, st, v)}
                  />
                ))}
              </div>
            </section>
          )
        })}
    </div>
  )
}

/**
 * The shared AUX effects, in the middle of the FX page: each AUX's effect, its two settings and its
 * return LEVEL. They are one set for both decks, so they sit once, between A and B.
 */
export function AuxStrip() {
  const p = useStore(plugin)
  return (
    <div className="cp cp-auxstrip">
      {p.aux.slice(0, 2).map((aux, i) => {
        const fx = AUX_FX.find((f) => f.id === aux.fx)!
        return (
          <section key={i} className="cp-sec cp-auxcol" aria-label={'AUX ' + (i + 1)}>
            <div className="cp-seg" role="radiogroup" aria-label={'AUX ' + (i + 1) + ' effect'} title={'AUX ' + (i + 1)}>
              {AUX_FX.map((f) => (
                <button
                  key={f.id}
                  role="radio"
                  aria-checked={aux.fx === f.id}
                  className={aux.fx === f.id ? 'on' : ''}
                  title={f.hint}
                  onClick={() => plugin.updateAux(i, { fx: f.id })}
                >
                  {f.label.slice(0, 3)}
                </button>
              ))}
            </div>
            <div className="cp-auxknobs2">
              <Knob
                label={fx.a}
                value={aux.a}
                min={0}
                max={1}
                reset={0.5}
                format={pct}
                onChange={(v) => plugin.updateAux(i, { a: v })}
              />
              <Knob
                label={fx.b}
                value={aux.b}
                min={0}
                max={1}
                reset={0.5}
                format={pct}
                onChange={(v) => plugin.updateAux(i, { b: v })}
              />
              <Knob
                label="LEVEL"
                value={aux.ret}
                min={0}
                max={1}
                reset={0.7}
                format={pct}
                onChange={(v) => plugin.updateAux(i, { ret: v })}
              />
            </div>
            <button
              className="cp-b"
              disabled={!p.send[i]}
              onClick={() => plugin.clearSends(i)}
              title="Every send of this AUX back to zero"
            >
              CLEAR
            </button>
          </section>
        )
      })}
    </div>
  )
}

/** MIC page: the MC's mic in the centre of the mixer. */
export function MicPage() {
  return (
    <div className="cp cp-mic">
      <VoicePanel />
    </div>
  )
}
