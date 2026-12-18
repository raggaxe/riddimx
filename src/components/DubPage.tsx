import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { dropKey, holds } from '../engine/dropkey'
import { DUB_PRESET_DRAG, dubBox, FACTORY, PATCH_LIMITS, SOUND_PADS, SURPRISE_PRESET } from '../engine/dubbox'
import { dropToEdit, myDrops } from '../engine/mydrops'
import { outboard } from '../engine/outboard'
import { DROP_PAD, PAD_GAIN, PAD_PAGE, padLength, padName, sampler } from '../engine/sampler'
import { useStore } from '../store'
import { ui } from '../ui'
import { AiFireKey, AiFireSay, FireButton } from './CentrePages'
import { CuePair } from './CueKeys'
import { DecayKeys } from './DecayKeys'
import { DubChoice, DubDecay, DubKnobs, DubPresets, DubReset } from './DubControls'
import { DubSoundMenu } from './DubSoundMenu'
import { Knob } from './Knob'
import { padHold } from './padHold'
import { DROP_DRAG, putOnPad } from './SoundLibrary'
import { Tag, namedIcon, type IconName } from './icons'

const pct = (v: number): string => Math.round(v * 100) + '%'
const hz = (v: number): string => (v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz')
const toLog = (v: number, lo: number, hi: number): number => Math.log(v / lo) / Math.log(hi / lo)
const fromLog = (t: number, lo: number, hi: number): number => lo * Math.pow(hi / lo, t)
const filterText = (v: number): string => (Math.abs(v) < 0.04 ? 'OFF' : v < 0 ? 'LP ' + Math.round(-v * 100) + '%' : 'HP ' + Math.round(v * 100) + '%')
const dbText = (db: number): string => (db > 0 ? '+' : '') + db.toFixed(1).replace('-', '−') + ' dB'

type SettingsTab = 'fire' | 'drop' | 'dub'
type Bank = 'sounds' | 'sampler'
const TABS: { id: SettingsTab; icon: IconName; label: string; hint: string }[] = [
  { id: 'fire', icon: 'siren', label: 'FIRE', hint: 'The sound of the FIRE key' },
  { id: 'drop', icon: 'voice', label: 'DROP', hint: 'The DROP key' },
  { id: 'dub', icon: 'echo', label: 'DUB', hint: 'The echo of the decks’ DUB key' },
]

interface View {
  tab: SettingsTab
  bank: Bank
  page: number
}

const LS_VIEW = 'vx_dubpage'

function savedView(): View {
  try {
    const v = JSON.parse(localStorage.getItem(LS_VIEW) || '{}')
    return { tab: TABS.some((t) => t.id === v.tab) ? v.tab : 'dub', bank: v.bank === 'sampler' ? 'sampler' : 'sounds', page: v.page === 1 ? 1 : 0 }
  } catch {
    return { tab: 'dub', bank: 'sounds', page: 0 }
  }
}

const dice = (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="2" width="12" height="12" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5.5 5.5h.01M10.5 10.5h.01M8 8h.01M10.5 5.5h.01M5.5 10.5h.01" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
)
const wave = (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 6.5v3M5 4v8M8 2v12M11 5v6M14 6.5v3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
)

// ───────────────────────── a list that opens where it was asked for ─────────────────────────

interface At {
  x: number
  y: number
}

/** Where a right click (or a click on a name) opens its list: under the thing clicked. */
const under = (e: MouseEvent<HTMLElement>): At => {
  const r = e.currentTarget.getBoundingClientRect()
  return { x: r.left, y: r.bottom + 6 }
}

function Pop({ at, label, onClose, children }: { at: At; label: string; onClose(): void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(at.y)
  useEffect(() => {
    const away = (e: Event) => !box.current?.contains(e.target as Node) && onClose()
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [onClose])
  // Low in the window: moved up until it is all there.
  useEffect(() => {
    const h = box.current?.offsetHeight ?? 0
    setTop(Math.max(8, Math.min(at.y, window.innerHeight - h - 8)))
  }, [at])
  const style: CSSProperties = { position: 'fixed', top, left: Math.max(8, Math.min(window.innerWidth - 308, at.x)), bottom: 'auto', maxHeight: window.innerHeight - 16 }
  return (
    <div ref={box} className="dbx-pop fire-pop" role="menu" aria-label={label} style={style}>
      {children}
    </div>
  )
}

// ───────────────────────── the two fast keys ─────────────────────────

/** Under a fast key: its sound, with the arrows that step to the next one. */
function Arrows({ of, step, disabled, children }: { of: string; step(dir: 1 | -1): void; disabled?: boolean; children: ReactNode }) {
  return (
    <div className="dx-pick">
      <button className="dx-key" disabled={disabled} onClick={() => step(-1)} aria-label={'Previous ' + of + ' sound'} title="Previous sound">
        ‹
      </button>
      {children}
      <button className="dx-key" disabled={disabled} onClick={() => step(1)} aria-label={'Next ' + of + ' sound'} title="Next sound">
        ›
      </button>
    </div>
  )
}

/** Beside a fast key: the dice, and the key that opens its settings below. */
function Side({ of, roll, rollTitle, rollOff, editing, edit }: { of: string; roll(): void; rollTitle: string; rollOff?: boolean; editing: boolean; edit?: () => void }) {
  return (
    <div className="dx-side">
      <button className="dx-key" disabled={rollOff} onClick={roll} aria-label={rollTitle} title={rollTitle}>
        {dice}
      </button>
      {edit && (
        <button className={'dx-key' + (editing ? ' on' : '')} aria-pressed={editing} onClick={edit} aria-label={'Settings of ' + of} title={'Settings of the ' + of + ' key, below'}>
          {wave}
        </button>
      )}
    </div>
  )
}

function FireKeyBlock({ editing, edit }: { editing: boolean; edit?: () => void }) {
  return (
    <div className="dx-block">
      <FireButton target={1} label="FIRE" editing={editing} />
      <Arrows of="FIRE" step={(dir) => dubBox.stepPreset(dir)}>
        <DubSoundMenu target={1} />
      </Arrows>
      <Side of="FIRE" roll={() => dubBox.surprise()} rollTitle="SURPRISE: a random take on this sound" editing={editing} edit={edit} />
    </div>
  )
}

/**
 * DROP: plays the drop on it (from the Drops tab, or picked here); with none, it takes the bass out for
 * one bar. Right click, or a click on the name, lists the bank; a drop dragged from the bank goes on it.
 */
function DropKeyBlock({ editing, edit }: { editing: boolean; edit?: () => void }) {
  const slot = useStore(sampler).drop
  const { waiting } = useStore(dropKey)
  const { dropping } = useStore(outboard)
  const playing = useStore(dubBox).dropPlaying
  const { list } = useStore(myDrops)
  const [at, setAt] = useState<At | null>(null)
  const [over, setOver] = useState(false)
  const name = padName(slot)
  const open = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    setAt(under(e))
  }
  return (
    <div
      className="dx-block"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DROP_DRAG)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const dragged = list.find((d) => d.id === e.dataTransfer.getData(DROP_DRAG))
        if (!dragged) return
        e.preventDefault()
        dropKey.load(dragged)
      }}
    >
      <button
        className={'dx-key dx-big dx-drop' + (playing || (!name && dropping) ? ' on' : '') + (waiting ? ' waiting' : '') + (editing ? ' editing' : '') + (over ? ' over' : '')}
        onClick={() => dropKey.press()}
        onContextMenu={open}
        title={
          name
            ? 'DROP: plays ' + name + ' (press again to stop). It sounds through the Sampler. Right-click to pick another drop'
            : 'DROP: the bass out for one bar, back in on the one. Right-click to put a drop on this key'
        }
      >
        <b>
          <Tag icon="voice" size={16}>DROP</Tag>
        </b>
        <small>{waiting ? 'on the bar…' : (name ?? 'bass cut')}</small>
      </button>
      <Arrows of="DROP" disabled={!list.length} step={(dir) => dropKey.step(dir)}>
        <button className="dx-name" aria-haspopup="menu" aria-expanded={!!at} onClick={open} title="Pick the drop of the DROP key">
          {name ?? 'no drop'}
        </button>
      </Arrows>
      <Side of="DROP" roll={() => dropKey.random()} rollTitle="A random drop of the bank on the DROP key" rollOff={!list.length} editing={editing} edit={edit} />
      {at && (
        <Pop at={at} label="Drop of the DROP key" onClose={() => setAt(null)}>
          <h5>Drops</h5>
          {list.length ? (
            <div className="dbx-pop-grid">
              {list.map((d) => (
                <button
                  key={d.id}
                  role="menuitemradio"
                  aria-checked={holds(slot, d)}
                  className={holds(slot, d) ? 'on' : ''}
                  onClick={() => {
                    dropKey.load(d)
                    setAt(null)
                  }}
                >
                  <Tag icon="voice">{d.name}</Tag>
                </button>
              ))}
            </div>
          ) : (
            <p className="dx-none">No drops yet. Make one in the Drops tab.</p>
          )}
          <div className="dbx-pop-foot">
            <button role="menuitem" onClick={() => (ui.open('voice'), setAt(null))}>
              <Tag icon="voice">Drops tab</Tag>
            </button>
            {name && (
              <button
                role="menuitem"
                onClick={() => {
                  dropKey.cancel()
                  sampler.clear(DROP_PAD)
                  setAt(null)
                }}
                title="The key goes back to the bass cut. The drop stays in the bank"
              >
                <Tag icon="close">Take it off</Tag>
              </button>
            )}
          </div>
        </Pop>
      )}
    </div>
  )
}

// ───────────────────────── the pads ─────────────────────────

/** One of the SOUNDS pads: plays its Dub Box sound. An empty one takes the FIRE sound. */
function SoundPad({ index }: { index: number }) {
  const d = useStore(dubBox)
  const slot = d.slots[index] ?? null
  const [at, setAt] = useState<At | null>(null)
  const [over, setOver] = useState(false)
  const put = (name: string) => {
    if (name === SURPRISE_PRESET) {
      if (d.surprise) dubBox.assignSlot(index, { name, patch: d.surprise })
    } else dubBox.assignSlotPreset(index, name)
  }
  const choose = (run: () => void) => {
    run()
    setAt(null)
  }
  const letGo = (e: PointerEvent) => e.button === 0 && dubBox.fireSlot(index, false)
  const sounds = [...FACTORY.map((x) => x.name), ...(d.surprise ? [SURPRISE_PRESET] : []), ...d.user.map((x) => x.name)]
  return (
    <>
      <button
        className={'dx-key dx-pad' + (slot ? '' : ' vacant') + (d.slotPlaying === index ? ' on' : '') + (over ? ' over' : '')}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.ctrlKey) return
          e.currentTarget.setPointerCapture(e.pointerId)
          dubBox.fireSlot(index, true)
        }}
        onPointerUp={letGo}
        onPointerCancel={() => dubBox.fireSlot(index, false)}
        onContextMenu={(e) => {
          e.preventDefault()
          setAt(under(e))
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DUB_PRESET_DRAG)) return
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false)
          const dragged = e.dataTransfer.getData(DUB_PRESET_DRAG)
          if (!dragged) return
          e.preventDefault()
          put(dragged)
        }}
        title={(slot ? 'Pad ' + (index + 1) + ': plays ' + slot.name : 'Pad ' + (index + 1) + ' empty: click to put the FIRE sound here') + '. Right-click to pick its sound'}
      >
        <b>
          {index + 1}
        </b>
        <small>{slot?.name ?? '+ FIRE'}</small>
      </button>
      {at && (
        <Pop at={at} label={'Sound of pad ' + (index + 1)} onClose={() => setAt(null)}>
          <h5>Sound of pad {index + 1}</h5>
          <div className="dbx-pop-grid">
            {sounds.map((name) => (
              <button key={name} role="menuitemradio" aria-checked={slot?.name === name} className={slot?.name === name ? 'on' : ''} onClick={() => choose(() => put(name))}>
                <Tag opt icon={namedIcon(name, 'wave')}>{name}</Tag>
              </button>
            ))}
          </div>
          <div className="dbx-pop-foot">
            <button role="menuitem" onClick={() => choose(() => dubBox.assignSlot(index))} title="Keeps on this pad the sound FIRE has now, knobs included">
              <Tag icon="copy">Copy FIRE</Tag>
            </button>
            {slot && (
              <button role="menuitem" onClick={() => choose(() => dubBox.clearSlot(index))}>
                <Tag icon="trash">Empty pad</Tag>
              </button>
            )}
          </div>
        </Pop>
      )}
    </>
  )
}

/** One of the sampler's pads. */
function SamplerPad({ index }: { index: number }) {
  const s = useStore(sampler)
  const pad = s.pads[index]
  const [over, setOver] = useState(false)
  // Bumped on every new play, so the drain bar starts again when the pad is retriggered.
  const [plays, setPlays] = useState(0)
  useEffect(() => {
    if (pad.playing) setPlays((n) => n + 1)
  }, [pad.playing])
  return (
    <button
      className={'dx-key dx-pad' + (pad.name ? '' : ' vacant') + (pad.playing ? ' on' : '') + (over ? ' over' : '')}
      {...(pad.name ? padHold(index) : { onClick: () => ui.open('sampler') })}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setOver(false)
        putOnPad(index, e.dataTransfer)
      }}
      title={pad.name ? 'Pad ' + (index + 1) + ': ' + padName(pad) : 'Pad ' + (index + 1) + ' empty: pick a sound in the Sampler tab'}
    >
      {pad.playing && <i key={plays} className={'dx-bar' + (pad.looping ? ' loop' : '')} style={{ animationDuration: padLength(pad) + 's' }} />}
      <b>{index + 1}</b>
      <small>{padName(pad) ?? '+ sound'}</small>
    </button>
  )
}

/** Eight pads on screen out of sixteen, Dub Box sounds or sampler, with the CUE of the Dub Box under them. */
/** CUE | +M of the Dub Box (FIRE and its pads): the same pair as on the Dub Box and Sampler tabs. */
function CueOfBox({ className }: { className?: string }) {
  const d = useStore(dubBox)
  return (
    <CuePair
      className={className}
      on={d.pfl}
      mode={d.cueMode}
      onToggle={() => dubBox.togglePfl()}
      onMode={(m) => dubBox.setCueMode(m)}
      title={'CUE: hear the Dub Box (FIRE and pads) in the headphones' + (d.cueMode === 'only' ? ', off the floor' : ', and on the floor')}
    />
  )
}

function Pads({ bank, page, show, cue }: { bank: Bank; page: number; show(next: Partial<View>): void; cue: boolean }) {
  const d = useStore(dubBox)
  const s = useStore(sampler)
  const sounding = (p: number) => {
    const first = p * PAD_PAGE
    if (bank === 'sampler') return s.pads.slice(first, first + PAD_PAGE).some((x) => x.playing)
    return d.slotPlaying !== null && d.slotPlaying >= first && d.slotPlaying < first + PAD_PAGE
  }
  const first = page * PAD_PAGE
  return (
    <section className="dx-padsec" aria-label="Dub pads">
      <header className="dx-head">
        <div className="dx-seg" role="radiogroup" aria-label="Pads play">
          {(['sounds', 'sampler'] as const).map((b) => (
            <button
              key={b}
              role="radio"
              aria-checked={bank === b}
              className={'dx-key' + (bank === b ? ' on' : '')}
              onClick={() => show({ bank: b })}
              title={b === 'sounds' ? 'Pads play the Dub Box sounds' : 'Pads play the sampler'}
            >
              <Tag icon={b === 'sounds' ? 'siren' : 'pads'}>{b.toUpperCase()}</Tag>
            </button>
          ))}
        </div>
        <span className="dx-fill" />
        <div className="dx-seg" role="radiogroup" aria-label="Pads on screen">
          {Array.from({ length: SOUND_PADS / PAD_PAGE }, (_, p) => (
            <button key={p} role="radio" aria-checked={page === p} className={'dx-key' + (page === p ? ' on' : sounding(p) ? ' sounding' : '')} onClick={() => show({ page: p })}>
              {p * PAD_PAGE + 1}–{(p + 1) * PAD_PAGE}
            </button>
          ))}
        </div>
      </header>
      <div className="dx-grid">
        {Array.from({ length: PAD_PAGE }, (_, k) => (bank === 'sounds' ? <SoundPad key={'d' + (first + k)} index={first + k} /> : <SamplerPad key={'s' + (first + k)} index={first + k} />))}
      </div>
      {cue && <CueOfBox className="dx-cuerow" />}
    </section>
  )
}

// ───────────────────────── SETTINGS: FIRE | DROP | DUB ─────────────────────────

function FireSettings() {
  const d = useStore(dubBox)
  const p = d.patch
  const [pLo, pHi] = PATCH_LIMITS.pitch
  const [rLo, rHi] = PATCH_LIMITS.lfoRate
  const name = d.preset ?? ((p.voice === 'sample' && p.sampleName) || 'Edited')
  return (
    <>
      <div className="dx-line">
        <span className="dx-lab">SOUND · {name}</span>
        <span className="dx-fill" />
        <AiFireKey />
        <button
          className="dx-key"
          disabled={!d.basePreset}
          onClick={() => {
            dubBox.resetToPreset()
            dubBox.setFilter(0)
          }}
          title={d.basePreset ? 'Back to ' + d.basePreset + ' as it was, filter off' : 'No sound to go back to'}
        >
          <Tag icon="reset">RESET</Tag>
        </button>
        <button className="dx-key dx-more" onClick={() => {
            dubBox.editFire()
            ui.open('dubbox')
          }}
          title="Open this sound in the Dub Box tab, below: every setting of it" aria-label="Open in Dub Box">
          ⋯
        </button>
      </div>
      <div className="dx-knobs">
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
        <Knob label="SPRING" value={p.spring} min={0} max={1} reset={0} format={pct} onChange={(v) => dubBox.updatePatch({ spring: v })} />
        <Knob label="FILTER" value={d.filter} format={filterText} onChange={(v) => dubBox.setFilter(v)} />
        <Knob label="LEVEL" value={d.level} min={0} max={1} reset={0.8} format={pct} onChange={(v) => dubBox.setLevel(v)} />
      </div>
      <div className="dx-line">
        <span className="dx-lab">DECAY</span>
        <DecayKeys
          of="box"
          className="dx-seg"
          keyClass="dx-key"
          value={d.decay}
          onChange={(decay) => dubBox.setDecay(decay)}
          title="DECAY: after FIRE or a pad is let go, the echo ends within these bars (2× doubles them)"
        />
      </div>
    </>
  )
}

function DropSettings() {
  const slot = useStore(sampler).drop
  const { onBar, bassCut } = useStore(dropKey)
  const d = useStore(dubBox)
  const { list } = useStore(myDrops)
  const fx = d.dropFx
  const name = padName(slot)
  const [pLo, pHi] = PATCH_LIMITS.pitch
  const edit = () => {
    const kept = list.find((x) => holds(slot, x))
    if (kept) dropToEdit.ask(kept.id)
    ui.open('voice')
  }
  const off = !name
  return (
    <>
      <div className="dx-line">
        <span className="dx-lab">DROP · {name ?? 'no drop'}</span>
        <span className="dx-fill" />
        <div className="dx-seg" role="radiogroup" aria-label="The drop starts">
          <button role="radio" aria-checked={onBar} className={'dx-key' + (onBar ? ' on' : '')} onClick={() => dropKey.setOnBar(true)} title="The drop starts on the next bar of the deck playing (at once when none is)">
            <Tag icon="bars">BAR</Tag>
          </button>
          <button role="radio" aria-checked={!onBar} className={'dx-key' + (!onBar ? ' on' : '')} onClick={() => dropKey.setOnBar(false)} title="The drop starts as DROP is pressed">
            <Tag icon="bolt">NOW</Tag>
          </button>
        </div>
        <button
          className="dx-key"
          onClick={() => {
            dropKey.reset()
            dubBox.resetDropFx()
            dubBox.setFilter(0)
          }}
          title="Back to how the drop was made: on the bar, no bass cut, no effects, filter off"
        >
          <Tag icon="reset">RESET</Tag>
        </button>
      </div>
      <div className="dx-knobs">
        <Knob
          label="PITCH"
          value={toLog(fx.pitch, pLo, pHi)}
          min={0}
          max={1}
          reset={toLog(440, pLo, pHi)}
          format={(v) => {
            const st = Math.round(12 * Math.log2(fromLog(v, pLo, pHi) / 440))
            return (st > 0 ? '+' : '') + st + ' st'
          }}
          onChange={(v) => dubBox.updateDropFx({ pitch: fromLog(v, pLo, pHi) })}
        />
        <Knob label="LFO" value={fx.lfoDepth} min={0} max={24} reset={0} format={(v) => v.toFixed(1) + ' st'} onChange={(v) => dubBox.updateDropFx({ lfoDepth: v })} />
        <Knob label="ECHO" value={fx.echo} min={0} max={1} reset={0} format={pct} onChange={(v) => dubBox.updateDropFx({ echo: v })} />
        <Knob label="SPRING" value={fx.spring} min={0} max={1} reset={0} format={pct} onChange={(v) => dubBox.updateDropFx({ spring: v })} />
        <Knob label="FILTER" value={d.filter} format={filterText} onChange={(v) => dubBox.setFilter(v)} />
        <Knob label="LEVEL" value={slot.gain} min={-PAD_GAIN} max={PAD_GAIN} reset={0} format={dbText} onChange={(v) => sampler.setGain(DROP_PAD, v)} />
      </div>
      <div className="dx-line">
        <span className="dx-lab">DECAY</span>
        <DecayKeys of="box" className="dx-seg" keyClass="dx-key" value={d.decay} onChange={(decay) => dubBox.setDecay(decay)} title="DECAY: after the drop, FIRE or a pad is let go, the echo ends within these bars (2× doubles them)" />
        <span className="dx-fill" />
        <button className={'dx-key' + (bassCut ? ' on' : '')} aria-pressed={bassCut} disabled={off} onClick={() => dropKey.setBassCut(!bassCut)} title="As the drop plays, the bass also goes out for one bar">
          <Tag icon="cut">BASS CUT</Tag>
        </button>
        <button className="dx-key dx-more" onClick={edit} title={name ? 'Open this drop in the Drops tab' : 'Make a drop in the Drops tab'} aria-label="Edit in Drops">
          ⋯
        </button>
      </div>
    </>
  )
}

function DubSettingsPane() {
  return (
    <>
      <div className="dx-line">
        <DubPresets />
        <span className="dx-fill" />
        <DubReset />
      </div>
      <div className="dx-knobs">
        <DubKnobs />
      </div>
      <div className="dx-line">
        <DubChoice of="mode" />
        <DubChoice of="dry" />
        <DubChoice of="release" />
        <span className="dx-fill" />
        <DubDecay short />
      </div>
    </>
  )
}

/**
 * DUB page, played live: FIRE and DROP as the two fast keys, eight pads beside them (Dub Box sounds or
 * sampler, 1–8 | 9–16) with CUE under the pads, and below them the SETTINGS of FIRE, of DROP or of the
 * decks' DUB echo. Simple mode keeps the keys and the pads.
 */
export function DubPage() {
  const pro = useStore(ui).mode === 'pro'
  const [view, setView] = useState(savedView)
  const show = (next: Partial<View>) => {
    const v = { ...view, ...next }
    setView(v)
    try {
      localStorage.setItem(LS_VIEW, JSON.stringify(v))
    } catch {
      /* not remembered */
    }
  }
  const { tab } = view
  const edit = (id: SettingsTab) => (pro ? () => show({ tab: id }) : undefined)
  return (
    <div className={'cp cp-dubx' + (pro ? '' : ' simple')}>
      <div className="dx-box dx-top">
        <section className="dx-perf" aria-label="Dub performance">
          <header className="dx-head">
            <b>DUB PERFORMANCE</b>
          </header>
          <AiFireSay />
          <FireKeyBlock editing={pro && tab === 'fire'} edit={edit('fire')} />
          <DropKeyBlock editing={pro && tab === 'drop'} edit={edit('drop')} />
        </section>
        <Pads bank={view.bank} page={view.page} show={show} cue={!pro} />
      </div>
      {pro && (
        <section className={'dx-box dx-set ' + tab} aria-label="Settings">
          <div className="dx-tabcol">
            <nav className="dx-tabs" role="tablist" aria-label="Settings of">
              {TABS.map((t) => (
                <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'current' : ''} onClick={() => show({ tab: t.id })} title={t.hint}>
                  <Tag icon={t.icon}>{t.label}</Tag>
                </button>
              ))}
            </nav>
            <CueOfBox />
          </div>
          <div className="dx-content" role="tabpanel">
            {tab === 'fire' ? <FireSettings /> : tab === 'drop' ? <DropSettings /> : <DubSettingsPane />}
          </div>
        </section>
      )}
    </div>
  )
}
