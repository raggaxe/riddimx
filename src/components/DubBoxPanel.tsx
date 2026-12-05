import { useEffect, useRef, useState } from 'react'
import { ColumnHead, lineIcon } from './ColumnHead'
import { CuePlus } from './CueKeys'
import { AiFireKey, AiFireSay, FireButton } from './CentrePages'
import { FEATURES } from '../ui'
import { DubSoundMenu } from './DubSoundMenu'
import { phonesIcon } from './MixerDesk'
import { Meter } from './Meter'
import { RowMenu, type RowMenuItem } from './RowMenu'
import { DecayKeys } from './DecayKeys'
import { Fader } from './StemDesk'
import {
  DUB_PRESET_DRAG,
  ECHO_BEATS,
  FACTORY,
  PATCH_LIMITS,
  SURPRISE_PRESET,
  dubBox,
  type LfoShape,
  type NoiseColor,
  type Patch,
  type Voice,
  QUICK_PADS,
} from '../engine/dubbox'
import { mixer } from '../engine/mixer'
import { outboard } from '../engine/outboard'
import { SFX } from '../engine/soundsystem'
import { clamp, useStore } from '../store'
import { Knob } from './Knob'
import { useToastError } from './Toaster'

type Numeric = keyof typeof PATCH_LIMITS

const hz = (v: number): string => (v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz')
const pct = (v: number): string => Math.round(v * 100) + '%'
const sec = (v: number): string => (v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s')
const semis = (v: number): string => (v > 0 ? '+' : '') + Math.round(v) + ' st'
const fromA = (v: number): string => semis(12 * Math.log2(v / 440))
const dbText = (v: number): string => (v < 0.001 ? '−∞ dB' : (20 * Math.log10(v)).toFixed(1).replace('-', '−') + ' dB')
const filterText = (v: number): string => (Math.abs(v) < 0.04 ? 'OFF' : v < 0 ? 'LP ' + Math.round(-v * 100) + '%' : 'HP ' + Math.round(v * 100) + '%')

const LOG: Numeric[] = ['pitch', 'tone', 'lfoRate', 'echoTone', 'sweepTime', 'attack', 'release']
const LS_PAGE = 'vx_dbx_page'

type Page = 'sound' | 'shape' | 'echo' | 'channel'
const PAGES: { id: Page; label: string }[] = [
  { id: 'sound', label: 'Sound' },
  { id: 'shape', label: 'Shape' },
  { id: 'echo', label: 'Echo & spring' },
  { id: 'channel', label: 'Channel' },
]

/**
 * One control as a knob, with its value always written under it. Frequencies and times turn on a
 * logarithmic scale so the low end is usable; double-click puts it back to the factory sound's value.
 */
function Slider({ k, label, show, hint }: { k: Numeric; label: string; show: (v: number) => string; hint?: string }) {
  const value = useStore(dubBox).patch[k]
  const [lo, hi] = PATCH_LIMITS[k]
  const log = LOG.includes(k)
  const toPos = (v: number) => (log ? Math.log(v / lo) / Math.log(hi / lo) : (v - lo) / (hi - lo))
  const fromPos = (t: number) => (log ? lo * Math.pow(hi / lo, t) : lo + t * (hi - lo))
  return (
    <div className="dbn-knob" title={hint}>
      <Knob
        label={label.toUpperCase()}
        value={toPos(value)}
        min={0}
        max={1}
        reset={toPos(FACTORY[0].patch[k] as number)}
        format={(t) => show(fromPos(t))}
        onChange={(t) => dubBox.updatePatch({ [k]: fromPos(t) })}
      />
      <output>{show(value)}</output>
    </div>
  )
}

function Pick<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange(v: T): void
}) {
  return (
    <label className="pick">
      <span>{label}</span>
      <select value={String(value)} onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)}>
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/** An on / off switch with what it does written beside it. */
function Switch({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <button className="dbn-switch" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}>
      <span>
        <b>{label}</b>
        {note && <small>{note}</small>}
      </span>
      <i aria-hidden="true" />
    </button>
  )
}

/** The sample of the sound, drawn from its own audio; the ivory line is where it starts. */
function SampleWave({ sampleKey, start, onStart }: { sampleKey: string | null; start: number; onStart(v: number): void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [buffer, setBuffer] = useState<AudioBuffer | null>(() => dubBox.sampleAudio(sampleKey))
  // A sound picked for the first time is decoded a moment later.
  useEffect(() => {
    const now = dubBox.sampleAudio(sampleKey)
    setBuffer(now)
    if (now || !sampleKey) return
    let tries = 0
    const t = window.setInterval(() => {
      const b = dubBox.sampleAudio(sampleKey)
      if (b) setBuffer(b)
      if (b || ++tries > 40) window.clearInterval(t)
    }, 150)
    return () => window.clearInterval(t)
  }, [sampleKey])
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const draw = () => {
      const w = (c.width = Math.max(1, c.clientWidth * devicePixelRatio))
      const h = (c.height = Math.max(1, c.clientHeight * devicePixelRatio))
      const g = c.getContext('2d')!
      g.clearRect(0, 0, w, h)
      if (!buffer) return
      const d = buffer.getChannelData(0)
      const step = Math.max(1, Math.floor(d.length / w))
      for (let x = 0; x < w; x++) {
        let peak = 0
        for (let i = x * step; i < (x + 1) * step && i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]))
        const bar = Math.max(1, Math.min(1, peak) * h * 0.9)
        g.fillStyle = x / w >= start ? '#d9d3c7' : '#4a453c'
        g.fillRect(x, (h - bar) / 2, 1, bar)
      }
    }
    draw()
    const seen = new ResizeObserver(draw)
    seen.observe(c)
    return () => seen.disconnect()
  }, [buffer, start])
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    onStart(clamp((e.clientX - r.left) / r.width, 0, PATCH_LIMITS.start[1]))
  }
  return (
    <div
      className="dbn-wave"
      role="slider"
      tabIndex={0}
      aria-label="Sample start"
      aria-valuemin={0}
      aria-valuemax={95}
      aria-valuenow={Math.round(start * 100)}
      title="Where in the sample FIRE starts: drag. Double-click: from the beginning"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        at(e)
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && at(e)}
      onDoubleClick={() => onStart(0)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onStart(clamp(start - 0.01, 0, PATCH_LIMITS.start[1]))
        if (e.key === 'ArrowRight') onStart(clamp(start + 0.01, 0, PATCH_LIMITS.start[1]))
      }}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <i style={{ left: start * 100 + '%' }} aria-hidden="true" />
      <span>
        {buffer ? 'START ' + (start * buffer.duration).toFixed(2) + ' s of ' + buffer.duration.toFixed(2) + ' s' : sampleKey ? 'Loading…' : 'No sound picked'}
      </span>
    </div>
  )
}

/** A button that plays while held (pointer captured, so sliding off does not leave it stuck). */
function HoldButton({
  className,
  on,
  label,
  title,
  press,
}: {
  className: string
  on: boolean
  label: React.ReactNode
  title?: string
  press(down: boolean): void
}) {
  return (
    <button
      className={className + (on ? ' on' : '')}
      title={title}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        press(true)
      }}
      onPointerUp={() => press(false)}
      onPointerCancel={() => press(false)}
    >
      {label}
    </button>
  )
}

const VOICES: { value: Voice; label: string; hint: string }[] = [
  { value: 'siren', label: 'Siren', hint: 'Oscillator with pitch modulation: the classic siren' },
  { value: 'noise', label: 'Noise', hint: 'Filtered noise: whoosh, wind, thunder' },
  { value: 'spring', label: 'Spring', hint: 'A hit on the spring reverb: the dub crash' },
  { value: 'sample', label: 'Sample', hint: 'Your own sound or one of the app sounds, played with pitch, modulation and echo' },
]

const WAVES: { value: OscillatorType; label: string }[] = [
  { value: 'square', label: 'Square' },
  { value: 'sawtooth', label: 'Saw' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'sine', label: 'Sine' },
]

const COLORS: { value: NoiseColor; label: string }[] = [
  { value: 'white', label: 'White (bright)' },
  { value: 'pink', label: 'Pink (balanced)' },
  { value: 'brown', label: 'Brown (deep)' },
]

const SHAPES: { value: LfoShape; label: string }[] = [
  { value: 'triangle', label: 'Up & down' },
  { value: 'sine', label: 'Smooth' },
  { value: 'sawtooth', label: 'Ramp up' },
  { value: 'square', label: 'Steps' },
  { value: 'random', label: 'Random' },
]

const beatLabel = (b: number): string => ({ 0.25: '¼', 0.5: '½', 0.75: '¾', 1.5: '1½' })[b] ?? String(b)

const flame = (
  <span className="dbn-flame" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 3c.5 3.5 5.5 5.5 5.5 10.5a5.5 5.5 0 0 1-11 0c0-2.2 1-3.7 2.3-5 .2 1.5 1 2.5 2 2.8C10.3 8.5 10.8 5.5 12 3Z" />
    </svg>
  </span>
)

const ICONS = {
  builder: lineIcon('M12 11v2M8.5 8.5a5 5 0 000 7M15.5 8.5a5 5 0 010 7M5.5 5.5a9 9 0 000 13M18.5 5.5a9 9 0 010 13'),
  bank: lineIcon('M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4'),
  engine: lineIcon('M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1M15 5v4M9 10v4M17 15v4'),
  make: lineIcon('M12 4v4M12 16v4M4 12h4M16 12h4M6.5 6.5l2.5 2.5M15 15l2.5 2.5M17.5 6.5L15 9M9 15l-2.5 2.5'),
  play: lineIcon('M8 5l11 7-11 7z', true),
  reset: lineIcon('M5 12a7 7 0 107-7H8M10 2L7 5l3 3'),
}

const VOICE_TAG: Record<Voice, string> = { siren: 'SIREN', noise: 'NOISE', spring: 'SPRING', sample: 'SAMPLE' }

/**
 * The Dub Box, in three parts: the BUILDER (the keys played, and the sound being edited, one page of
 * settings at a time), the BANK (every sound, and the four quick pads) and the ENGINE (six main
 * knobs, the channel's level and CUE). Everything is the same Dub Box the mixer's DUB page plays.
 */
export function DubBoxPanel() {
  const d = useStore(dubBox)
  const dropping = useStore(outboard).dropping
  const hp = useStore(mixer).hpDevice
  const p = d.patch
  const [renaming, setRenaming] = useState<string | null>(null) // the bank row whose name is being typed
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<{ anchor: DOMRect; items: RowMenuItem[] } | null>(null)
  const [page, setPage] = useState<Page>(() => {
    try {
      const saved = localStorage.getItem(LS_PAGE) as Page | null
      return PAGES.some((x) => x.id === saved) ? saved! : 'sound'
    } catch {
      return 'sound'
    }
  })
  const [over, setOver] = useState(false)
  const [failed, setFailed] = useState(false)
  useToastError('dubbox-file', 'Dub Box', failed && "Couldn't read that audio file.")
  const picker = useRef<HTMLInputElement>(null)
  const set = (change: Partial<Patch>) => dubBox.updatePatch(change)
  const open = (next: Page) => {
    setPage(next)
    try {
      localStorage.setItem(LS_PAGE, next)
    } catch {
      /* not remembered */
    }
  }
  const loadFile = async (file: File | undefined) => {
    if (file) setFailed(!(await dubBox.loadSampleFile(file)))
  }
  /** The FIRE 1 sound into the bank as a new one, its name open to be typed. */
  const addSound = (base: string) => {
    setQuery('')
    setRenaming(dubBox.saveCopy(base))
  }
  /** NEW: the plain siren as a new sound of the DJ's, ready to be shaped. */
  const startNew = () => {
    dubBox.updatePatch({ ...FACTORY[0].patch, seed: undefined, echoTime: undefined })
    addSound('New sound')
  }
  const siren = p.voice === 'siren'
  const sample = p.voice === 'sample'
  const target = siren || sample ? 'the pitch' : 'the filter'
  const sfxValue = p.sample?.startsWith('sfx:') ? p.sample.slice(4) : ''
  const [pLo, pHi] = PATCH_LIMITS.pitch

  const bank = [
    ...FACTORY.map((x) => ({ name: x.name, voice: x.patch.voice, kind: 'factory' as const })),
    ...(d.surprise ? [{ name: SURPRISE_PRESET, voice: d.surprise.voice, kind: 'surprise' as const }] : []),
    ...d.user.map((x) => ({ name: x.name, voice: x.patch.voice, kind: 'user' as const })),
  ]
  const found = query.trim() ? bank.filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase())) : bank
  const padsOf = (preset: string) => d.slots.slice(0, QUICK_PADS).flatMap((s, i) => (s?.name === preset ? [i + 1] : []))
  const toPad = (i: number, preset: string) =>
    preset === SURPRISE_PRESET ? d.surprise && dubBox.assignSlot(i, { name: preset, patch: d.surprise }) : dubBox.assignSlotPreset(i, preset)
  /** EDIT: the sound into the Builder, on FIRE 1. Tweaks already being made to it are kept. */
  const edit = (preset: string) => {
    if (d.preset !== null || d.basePreset !== preset) dubBox.usePreset(preset)
    open('sound')
  }
  // The ⋮ of a sound is about the sound itself; keys and pads take it by dragging it onto them.
  const rowItems = (row: (typeof bank)[number]): RowMenuItem[] => {
    const own = row.kind === 'user'
    const kept = "The app's sounds stay as they are. MAKE makes one of your own"
    return [
      { label: 'Rename', disabled: !own, hint: own ? undefined : kept, run: () => setRenaming(row.name) },
      { label: 'Edit', run: () => edit(row.name) },
      ...(own && d.preset === null && d.basePreset === row.name
        ? [{ label: 'Save changes', confirm: 'Replace ' + row.name + '?', run: () => dubBox.savePreset(row.name) }]
        : []),
      { label: 'Delete', disabled: !own, hint: own ? undefined : kept, danger: own, confirm: 'Delete for good?', run: () => dubBox.deletePreset(row.name) },
    ]
  }
  const cueTitle = hp
    ? 'CUE: hear the Dub Box in the headphones' + (d.cueMode === 'only' ? ', off the floor' : ', and on the floor')
    : 'Pick the headphone output in Settings › Audio'

  return (
    <div
      className={'dbn' + (over ? ' over' : '')}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
      }}
      onDrop={(e) => {
        setOver(false)
        if (!e.dataTransfer.files[0]) return
        e.preventDefault()
        e.stopPropagation()
        void loadFile(e.dataTransfer.files[0])
      }}
    >
      <div className="dbn-cols">
        {/* ── DUB BUILDER ── */}
        <section className="dbn-col dbn-builder" aria-label="Dub builder">
          <ColumnHead className="dbn-head" mark={ICONS.builder} title="DUB BUILDER" note="Create, edit and perform dubs" />
          <div className="dbn-fires">
            <AiFireSay />
            <FireButton target={1} />
            <FireButton target={2} />
            <button className={'dbn-key' + (dropping ? ' on' : '')} onClick={() => outboard.drop()} title="DROP: the bass out for one bar, back in on the one">
              DROP
            </button>
            <button
              className={'dbn-key' + (d.preset === SURPRISE_PRESET ? ' on' : '')}
              onClick={() => dubBox.surprise()}
              title="SURPRISE: a random take on this sound. FIRE 1 keeps playing it (Last surprise in the bank)"
            >
              SURPRISE
            </button>
            <div className="dbn-aicell">
              <AiFireKey />
              {FEATURES.dubFx && (
                <HoldButton
                  className="dbn-key dbn-fx"
                  on={d.throwing}
                  label="FX"
                  title="FX: hold to throw everything into the Dub Box echo. Release: only the tail is left"
                  press={(down) => dubBox.throw(down)}
                />
              )}
            </div>
            {/* The second row: each FIRE key's sound under it. */}
            {([1, 2] as const).map((n) => (
              <div key={n} className="dbn-picker">
                <button className="dbn-key" onClick={() => (n === 1 ? dubBox.stepPreset(-1) : dubBox.stepFire2(-1))} aria-label={'Previous FIRE ' + n + ' sound'} title="Previous sound">
                  ‹
                </button>
                <DubSoundMenu target={n} />
                <button className="dbn-key" onClick={() => (n === 1 ? dubBox.stepPreset(1) : dubBox.stepFire2(1))} aria-label={'Next FIRE ' + n + ' sound'} title="Next sound">
                  ›
                </button>
              </div>
            ))}
          </div>
          <div className="dbn-tabs" role="tablist" aria-label="FIRE 1 sound settings">
            {PAGES.map((x) => (
              <button key={x.id} role="tab" aria-selected={page === x.id} className={'dbn-key' + (page === x.id ? ' on' : '')} onClick={() => open(x.id)}>
                {x.label.toUpperCase()}
              </button>
            ))}
          </div>

          <div className={'dbn-editor ' + page} role="tabpanel">
            {page === 'sound' && (
              <>
                <div className="dbn-line">
                  <div className="dbn-seg" role="radiogroup" aria-label="Sound type">
                    {VOICES.map((v) => (
                      <button
                        key={v.value}
                        role="radio"
                        aria-checked={p.voice === v.value}
                        className={'dbn-key' + (p.voice === v.value ? ' on' : '')}
                        title={v.hint}
                        onClick={() => set({ voice: v.value })}
                      >
                        {v.label.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  {sample && (
                    <>
                      <select value={sfxValue} aria-label="App sounds" title={p.sampleName} onChange={(e) => e.target.value && void dubBox.useSfx(e.target.value)}>
                        <option value="">{sfxValue ? '' : p.sampleName || 'App sounds…'}</option>
                        {SFX.filter((x) => x.id !== 'siren').map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                      <Switch label="LOOP" checked={p.loop} onChange={(loop) => set({ loop })} />
                      <Switch label="REVERSE" checked={p.reverse} onChange={(reverse) => set({ reverse })} />
                    </>
                  )}
                </div>
                <div className="dbn-knobs">
                  {sample && <SampleWave sampleKey={p.sample} start={p.start} onStart={(v) => set({ start: v })} />}
                  {siren && <Pick label="WAVE" value={p.wave} options={WAVES} onChange={(wave) => set({ wave })} />}
                  {(p.voice === 'noise' || p.voice === 'spring') && (
                    <Pick label="NOISE" value={p.color} options={COLORS} onChange={(color) => set({ color })} />
                  )}
                  <Pick label="LFO SHAPE" value={p.lfoShape} options={SHAPES} onChange={(lfoShape) => set({ lfoShape })} />
                  <Slider k="lfoDepth" label="LFO depth" show={semis} hint={'How far it moves ' + target + ', in semitones'} />
                </div>
              </>
            )}
            {page === 'shape' && (
              <div className="dbn-knobs">
                {!siren && !sample && <Slider k="resonance" label="Resonance" show={(v) => v.toFixed(1) + ' dB'} hint="Filter whistle" />}
                <Slider k="tone" label="Tone" show={hz} hint="Cuts the highs of the voice" />
                {p.voice !== 'spring' && <Slider k="attack" label="Attack" show={sec} hint="How long it takes to come in" />}
                <Slider k="release" label={p.voice === 'spring' ? 'Length' : 'Release'} show={sec} hint="How long it takes to fade out" />
                <Slider k="sweep" label="Sweep" show={semis} hint={'On each FIRE ' + target + ' rises (+) or falls (−) this much'} />
                <Slider k="sweepTime" label="Sweep time" show={sec} hint="How long the sweep takes" />
              </div>
            )}
            {page === 'echo' && (
              <div className="dbn-knobs">
                <Pick
                  label="ECHO TIME"
                  value={p.echoBeats}
                  options={ECHO_BEATS.map((b) => ({ value: b, label: beatLabel(b) + (b > 1 ? ' beats' : ' beat') }))}
                  onChange={(echoBeats) => set({ echoBeats })}
                />
                <Slider k="feedback" label="Feedback" show={pct} hint="How many repeats" />
                <Slider k="echoTone" label="Echo tone" show={hz} hint="Each repeat gets darker at this frequency" />
                <Slider k="spring" label="Spring" show={pct} hint="Spring reverb on the whole channel" />
                <div className="dbn-decay">
                  <span>DECAY</span>
                  <DecayKeys
                    of="box"
                    className="dbn-seg"
                    keyClass="dbn-key"
                    value={d.decay}
                    onChange={(decay) => dubBox.setDecay(decay)}
                    title="Whole Dub Box: after FIRE, a pad or THROW is let go, the echo ends within these bars (2× doubles them)"
                  />
                </div>
              </div>
            )}
            {page === 'channel' && (
              <div className="dbn-channel">
                <Pick
                  label="FIRE MODE"
                  value={d.mode}
                  options={[
                    { value: 'hold', label: 'Hold (plays while pressed)' },
                    { value: 'latch', label: 'Latch (tap on, tap off)' },
                  ]}
                  onChange={(mode) => dubBox.setMode(mode)}
                />
                <div className="dbn-switches">
                  <Switch label="KEY FOLLOW" note="Siren follows the key of the playing track" checked={d.followKey} onChange={(v) => dubBox.setFollowKey(v)} />
                  <Switch label="SAMPLER ROUTING" note="Sampler pads go through this channel" checked={d.sampler} onChange={(v) => dubBox.setSampler(v)} />
                </div>
              </div>
            )}
          </div>

          <div className="dbn-acts">
            <button
              className="dbn-key"
              onClick={() => addSound(d.preset === SURPRISE_PRESET ? 'Surprise' : (d.preset ?? d.basePreset ?? 'My sound'))}
              title="MAKE: the FIRE 1 sound as it is now becomes a sound of yours in the bank, ready to be named"
            >
              {ICONS.make}
              MAKE
            </button>
            <HoldButton
              className="dbn-key dbn-cream dbn-play"
              on={d.playing}
              label={<>{ICONS.play}PLAY</>}
              title={'PLAY: hear the FIRE 1 sound' + (d.mode === 'hold' ? ' while pressed' : ', tap on, tap off')}
              press={(down) => dubBox.fire(down)}
            />
            <button className={'dbn-key cue-key' + (d.cueMode === 'main' ? ' plus' : '') + (d.pfl ? ' on' : '')} aria-pressed={d.pfl} onClick={() => dubBox.togglePfl()} title={cueTitle}>
              {phonesIcon}
              CUE
            </button>
            <button
              className="dbn-key"
              disabled={d.preset !== null || !d.basePreset}
              onClick={() => dubBox.resetToPreset()}
              title={d.basePreset ? 'RESET: back to ' + d.basePreset : ''}
            >
              {ICONS.reset}
              RESET
            </button>
          </div>
        </section>

        {/* ── DUB BANK ── */}
        <section className="dbn-col dbn-bank" aria-label="Dub bank">
          <ColumnHead className="dbn-head" mark={ICONS.bank} title="DUB BANK" note="Your saved dubs">
            <input className="dbn-search" type="search" value={query} placeholder="Search…" aria-label="Search the sounds" onChange={(e) => setQuery(e.target.value)} />
            <button className="dbn-key dbn-cream" onClick={() => picker.current?.click()} title="Open an audio file from a folder as the FIRE 1 sound (or drop it on this page)">
              FILE…
            </button>
            <button className="dbn-key" onClick={startNew} title="A new sound of yours, starting from the plain siren">
              + NEW
            </button>
            <input ref={picker} type="file" accept="audio/*" hidden onChange={(e) => void loadFile(e.target.files?.[0])} />
          </ColumnHead>
          <ul className="dbn-list">
            {found.map((x) => (
              <li
                key={x.kind + x.name}
                className={(d.preset ?? d.basePreset) === x.name ? 'on' : ''}
                draggable={renaming !== x.name}
                onDragStart={(e) => e.dataTransfer.setData(DUB_PRESET_DRAG, x.name)}
              >
                <span className="dbn-num">{bank.indexOf(x) + 1}</span>
                {renaming === x.name ? (
                  <input
                    className="dbn-rename"
                    autoFocus
                    defaultValue={x.name}
                    maxLength={30}
                    aria-label={'New name for ' + x.name}
                    onFocus={(e) => e.currentTarget.select()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        e.currentTarget.value = x.name
                        e.currentTarget.blur()
                      }
                    }}
                    onBlur={(e) => {
                      setRenaming(null)
                      dubBox.renamePreset(x.name, e.currentTarget.value)
                    }}
                  />
                ) : (
                  <button
                    className="dbn-name"
                    aria-pressed={d.preset === x.name}
                    onClick={() => dubBox.usePreset(x.name)}
                    title="Click: use it on FIRE 1. Drag it onto a FIRE key or a quick pad"
                  >
                    {x.name}
                  </button>
                )}
                <span className="dbn-type">{VOICE_TAG[x.voice]}</span>
                <span className="dbn-on" title="Quick pads that have it">
                  {padsOf(x.name).join(' ') || '–'}
                </span>
                <button
                  className="dbn-more"
                  aria-label={'More for ' + x.name}
                  aria-haspopup="menu"
                  onClick={(e) => setMenu({ anchor: e.currentTarget.getBoundingClientRect(), items: rowItems(x) })}
                >
                  ⋮
                </button>
              </li>
            ))}
            {!found.length && <li className="dbn-empty">Nothing matches.</li>}
          </ul>
          <div className="dbn-quick" role="group" aria-label="Quick pads">
            <div className="dbn-quickhead">
              <span>QUICK PADS</span>
              <div className="dbn-seg" role="radiogroup" aria-label="Pads play while" title="The pads: HOLD sounds while pressed, LATCH stays on until pressed again">
                {(['hold', 'latch'] as const).map((m) => (
                  <button key={m} role="radio" aria-checked={d.padMode === m} className={'dbn-key' + (d.padMode === m ? ' on' : '')} onClick={() => dubBox.setPadMode(m)}>
                    {m.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="dbn-slots">
              {d.slots.slice(0, QUICK_PADS).map((slot, i) => (
                <div
                  key={i}
                  className={'dbn-slot' + (d.slotPlaying === i ? ' playing' : '') + (slot ? '' : ' empty')}
                  onDragOver={(e) => e.dataTransfer.types.includes(DUB_PRESET_DRAG) && e.preventDefault()}
                  onDrop={(e) => {
                    const preset = e.dataTransfer.getData(DUB_PRESET_DRAG)
                    if (preset) void toPad(i, preset)
                  }}
                >
                  <button
                    className="dbn-slotkey"
                    disabled={!slot}
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId)
                      dubBox.fireSlot(i, true)
                    }}
                    onPointerUp={() => dubBox.fireSlot(i, false)}
                    onPointerCancel={() => dubBox.fireSlot(i, false)}
                    title={slot ? 'Pad ' + (i + 1) + ': plays ' + slot.name : 'Pad ' + (i + 1) + ': empty'}
                  >
                    <b>{i + 1}</b>
                    <span>{slot?.name ?? 'empty'}</span>
                  </button>
                  <button
                    className="dbn-more"
                    aria-label={'Quick pad ' + (i + 1) + ' options'}
                    aria-haspopup="menu"
                    onClick={(e) =>
                      setMenu({
                        anchor: e.currentTarget.getBoundingClientRect(),
                        items: [
                          { label: 'Save the FIRE 1 sound here', run: () => dubBox.assignSlot(i) },
                          { label: 'Clear this pad', disabled: !slot, run: () => dubBox.clearSlot(i) },
                        ],
                      })
                    }
                  >
                    ⋮
                  </button>
                </div>
              ))}
            </div>
          </div>
          {menu && <RowMenu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} />}
        </section>

        {/* ── DUB ENGINE ── */}
        <section className="dbn-col dbn-engine" aria-label="Dub engine">
          <ColumnHead className="dbn-head" mark={ICONS.engine} title="DUB ENGINE" note="Shape and process your dub" />
          <div className="dbn-enginebody">
            <div className="dbn-main">
              <div className="dbn-group">
                <small title="PITCH, LFO and ECHO belong to the sound on FIRE 1. FIRE 2 keeps its own as saved">FIRE 1 SOUND</small>
                <div>
                  <Slider
                    k="pitch"
                    label="Pitch"
                    show={sample ? fromA : hz}
                    hint={sample ? 'Sample tuning in semitones (0 = original; also changes speed)' : siren ? undefined : p.voice === 'noise' ? 'Where the noise filter sits' : 'Pitch of the spring hit'}
                  />
                  <Slider k="lfoRate" label="LFO" show={(v) => v.toFixed(v < 1 ? 2 : 1) + ' Hz'} hint={'How many times per second it moves ' + target} />
                  <Slider k="echo" label="Echo" show={pct} hint="How much of the sound goes into the echo. The echo is always on: each FIRE leaves this much tail" />
                </div>
              </div>
              <div className="dbn-group">
                <small title="SPRING, FILTER and LEVEL work on the channel: FIRE 1, FIRE 2 and the pads">CHANNEL · FIRE 1 + 2</small>
                <div>
                  <Slider k="spring" label="Spring" show={pct} hint="Spring reverb on the whole channel. Saved with the FIRE 1 sound" />
                  <div className="dbn-knob">
                    <Knob label="FILTER" value={d.filter} format={filterText} onChange={(v) => dubBox.setFilter(v)} />
                    <output>{filterText(d.filter)}</output>
                  </div>
                  <div className="dbn-knob">
                    <Knob label="LEVEL" value={d.level} min={0} max={1} reset={0.8} format={pct} onChange={(v) => dubBox.setLevel(v)} />
                    <output>{pct(d.level)}</output>
                  </div>
                </div>
              </div>
            </div>
            <div className="dbn-out">
              <div className="dbn-fader">
                <Meter node={dubBox.meterTap} label="Dub Box level" />
                <Fader value={d.level} label="Dub Box output" reset={0.8} onChange={(v) => dubBox.setLevel(v)} />
              </div>
              <output>{dbText(d.level)}</output>
              <span className="cue-pair">
                <button className={'dbn-key dbn-cue cue-key' + (d.cueMode === 'main' ? ' plus' : '') + (d.pfl ? ' on' : '')} aria-pressed={d.pfl} onClick={() => dubBox.togglePfl()} title={cueTitle}>
                  {phonesIcon}
                  CUE
                </button>
                <CuePlus cue={d.pfl} mode={d.cueMode} onMode={(m) => dubBox.setCueMode(m)} />
              </span>
            </div>
          </div>
        </section>
      </div>
      <footer className="dbn-about">
        {flame}
        <b>ABOUT DUB BOX</b>
        <p>Sirens, noises, spring hits and samples to fire over your mix.</p>
      </footer>
    </div>
  )
}
