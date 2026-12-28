import { dubSettings } from '../desk'
import { DUB_BEATS, DUB_LIMITS, DUB_PRESETS, type DubSettings } from '../engine/dub'
import { decayBars } from '../engine/echoloop'
import { useStore } from '../store'
import { ui } from '../ui'
import { DecayKeys } from './DecayKeys'
import { Knob } from './Knob'
import { Icon, Tag, namedIcon, type IconName } from './icons'

/**
 * The controls of the DUB echo (the DUB key of both decks), the same on the DUB page (SETTINGS › DUB)
 * and in the Dub FX tab at the bottom. Keys are `.dx-key`, groups of them `.dx-seg`.
 */
const pct = (v: number): string => Math.round(v * 100) + '%'

export function DubPresets() {
  const dub = useStore(dubSettings)
  return (
    <div className="dx-presets" role="radiogroup" aria-label="DUB presets">
      {DUB_PRESETS.map((p) => {
        const on = (Object.keys(p.settings) as (keyof typeof p.settings)[]).every((k) => dub[k] === p.settings[k])
        return (
          <button key={p.name} role="radio" title={p.name} aria-checked={on} className={'dx-key' + (on ? ' on' : '')} onClick={() => dubSettings.update({ ...p.settings })}>
            <Tag opt icon={namedIcon(p.name)}>{p.name.replace('Dry throw', 'Dry').replace('Old tape', 'Tape')}</Tag>
          </button>
        )
      })}
    </div>
  )
}

/** RESET and ⋯ (every DUB setting, in Settings). */
export function DubReset() {
  return (
    <>
      <button className="dx-key" onClick={() => dubSettings.update({ ...DUB_PRESETS[0].settings })} title="RESET: back to the Classic DUB" aria-label="Reset">
        <Icon name="reset" />
      </button>
      <button className="dx-key dx-more" onClick={() => ui.openSettings('decks')} title="Every DUB setting (Settings › Decks)" aria-label="All DUB settings">
        ⋯
      </button>
    </>
  )
}

export function DubKnobs() {
  const dub = useStore(dubSettings)
  return (
    <>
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
      <Knob label="FDBK" value={dub.feedback} min={DUB_LIMITS.feedback[0]} max={DUB_LIMITS.feedback[1]} reset={0.72} format={pct} onChange={(v) => dubSettings.update({ feedback: v })} />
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
      <Knob label="SPRING" value={dub.space} min={0} max={1} reset={0} format={pct} onChange={(v) => dubSettings.update({ space: v })} />
      <Knob label="LEVEL" value={dub.level} min={DUB_LIMITS.level[0]} max={DUB_LIMITS.level[1]} reset={1} format={pct} onChange={(v) => dubSettings.update({ level: v })} />
    </>
  )
}

type Pair<K extends 'mode' | 'dry' | 'release'> = { label: string; hint: string; options: [DubSettings[K], string, IconName][] }

/** How the DUB key behaves: how it is held, what the music does meanwhile, and how it ends. */
const CHOICES: { mode: Pair<'mode'>; dry: Pair<'dry'>; release: Pair<'release'> } = {
  mode: {
    label: 'Trigger mode',
    hint: 'Trigger mode: HOLD echoes while the DUB key is held, LATCH stays on until pressed again',
    options: [
      ['hold', 'HOLD', 'hold'],
      ['latch', 'LATCH', 'latch'],
    ],
  },
  dry: {
    label: 'Dry signal',
    hint: 'Dry signal: the music KEEPs playing under the echo, or CUTs out',
    options: [
      ['keep', 'KEEP', 'keep'],
      ['cut', 'CUT', 'cut'],
    ],
  },
  release: {
    label: 'Release',
    hint: 'Release: the echo rings out with its TAIL for the DECAY bars, or is cut FAST',
    options: [
      ['ring', 'TAIL', 'tail'],
      ['fade', 'FAST', 'fast'],
    ],
  },
}

export function DubChoice({ of }: { of: 'mode' | 'dry' | 'release' }) {
  const dub = useStore(dubSettings)
  const c = CHOICES[of]
  return (
    <div className="dx-seg" role="radiogroup" aria-label={c.label} title={c.hint}>
      {c.options.map(([value, label, icon]) => (
        <button key={value} role="radio" aria-checked={dub[of] === value} className={'dx-key' + (dub[of] === value ? ' on' : '')} onClick={() => dubSettings.update({ [of]: value })}>
          <Tag icon={icon}>{label}</Tag>
        </button>
      ))}
    </div>
  )
}

const decayHint = (fade: boolean) => (fade ? 'DECAY works with TAIL' : 'DECAY: after the DUB key is let go, the echo ends within these bars')

/** DECAY of the DUB echo: the keys, or where there is no room for them (`short`), a list. */
export function DubDecay({ short }: { short?: boolean }) {
  const dub = useStore(dubSettings)
  const fade = dub.release === 'fade'
  if (short)
    return (
      <select className="dx-select" value={dub.decay} disabled={fade} aria-label="DUB echo decay" title={decayHint(fade)} onChange={(e) => dubSettings.update({ decay: decayBars(Number(e.target.value)) })}>
        <option value={1}>1 BAR</option>
        <option value={2}>2 BARS</option>
        <option value={4}>4 BARS</option>
      </select>
    )
  return <DecayKeys of="dub" className="dx-seg" keyClass="dx-key" value={dub.decay} disabled={fade} onChange={(decay) => dubSettings.update({ decay })} title={decayHint(fade) + ' (2× doubles them)'} />
}
