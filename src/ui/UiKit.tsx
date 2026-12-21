import { useMemo, useState } from 'react'
import { Knob } from '../components/Knob'
import { count, Fader, Field, Key, Meter, NavTabs, Panel, Section, Segment, SubTabs, TrackRow, type TabItem, type TrackRowData } from './kit'

/*
 * UI KIT (dev builds only, Settings → UI KIT): every base component in every state and skin, the
 * worst realistic data for the library row, and a live scan of the running app for values off the
 * scales. It is the reference for new screens and the regression test when a component changes.
 */

type Skin = 'classic' | 'roots' | 'dubplate'
type Data = 'demo' | 'worst' | 'empty' | 'one' | 'huge'
type View = 'parts' | 'data' | 'scan'

const SKINS: TabItem<Skin>[] = [
  { id: 'classic', label: 'Classic' },
  { id: 'roots', label: 'Roots' },
  { id: 'dubplate', label: 'Dubplate' },
]
const VIEWS: TabItem<View>[] = [
  { id: 'parts', label: 'Parts', icon: 'gear' },
  { id: 'data', label: 'Worst data', icon: 'list' },
  { id: 'scan', label: 'Scan app', icon: 'spark' },
]

const DEMO: TrackRowData[] = [
  { title: 'Satta Massagana', artist: 'The Abyssinians', bpm: 74, key: '9A', length: 214, stems: 'ready' },
  { title: 'King Tubby Meets Rockers Uptown', artist: 'Augustus Pablo', bpm: 72, key: '4A', length: 172, stems: 'ready' },
  { title: 'Kunta Kinte Dub', artist: 'The Revolutionaries', bpm: 76, key: '8A', length: 198, stems: 'working', progress: 0.42 },
]

// Real naming shapes from reggae libraries: versions, featurings, remaster tags, non-Latin tags, rips
// with no artist, BPM off by a decimal, an hour-long mix. Spread over the first rows.
const WORST: TrackRowData[] = [
  {
    title: 'Natural Mystic (Dub Version) [Remastered 2001 Deluxe Edition — Extended 12" Discomix]',
    artist: 'Bob Marley & The Wailers',
    bpm: 77.95,
    key: '10A',
    length: 512,
    stems: 'working',
    progress: 0.07,
  },
  { title: 'U', artist: 'Lee "Scratch" Perry & The Upsetters feat. Max Romeo, Junior Murvin and The Heptones', bpm: 199.98, key: '12B', length: 3753, stems: 'ready' },
  { title: 'ys-rip_SOUNDCLASH_2019-11-23_Kingston_FINAL_final2.wav', bpm: null, key: null, length: null, stems: 'error' },
  { title: 'リー・ペリー — ブラック・アーク ダブ', artist: 'ペリー', bpm: 70, key: '1A', length: 245, stems: 'none' },
  { title: '🔥🔥 Dubplate Special 🇯🇲', artist: 'Sound System', bpm: 140, key: '6B', length: 61, stems: 'ready' },
  { title: '', artist: 'Unknown Artist', bpm: 0, key: '', length: 0 },
]

const DATASETS: TabItem<Data>[] = [
  { id: 'demo', label: 'Demo' },
  { id: 'worst', label: 'Worst case' },
  { id: 'empty', label: 'Empty' },
  { id: 'one', label: 'One' },
  { id: 'huge', label: '1,284 rows' },
]

function rows(d: Data): TrackRowData[] {
  if (d === 'demo') return DEMO
  if (d === 'worst') return WORST
  if (d === 'empty') return []
  if (d === 'one') return DEMO.slice(0, 1)
  return Array.from({ length: 1284 }, (_, i) => ({ ...WORST[i % WORST.length], ...DEMO[i % DEMO.length], title: `${DEMO[i % DEMO.length].title} ${i + 1}` }))
}

const FS_SCALE = new Set([9, 10, 11, 13, 16, 20])
const R_SCALE = (r: string) => r === '0px' || r === '6px' || r.endsWith('%') || parseFloat(r) >= 99

interface Finding {
  rule: string
  where: string
  value: string
  n: number
}

/** Walks the app under the settings window and groups what is off the scales by selector. */
function scanApp(): Finding[] {
  const out = new Map<string, Finding>()
  const add = (rule: string, el: Element, value: string) => {
    const where = el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '')
    const k = rule + where + value
    const f = out.get(k)
    if (f) f.n++
    else out.set(k, { rule, where, value, n: 1 })
  }
  for (const el of document.querySelectorAll('.app *')) {
    if (el.closest('.ui-kit')) continue
    const cs = getComputedStyle(el)
    if (cs.display === 'none') continue
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
    const fs = parseFloat(cs.fontSize)
    if (hasText && fs < 9) add('Label under 9px', el, cs.fontSize)
    else if (hasText && !FS_SCALE.has(fs)) add('Font off scale', el, cs.fontSize)
    if (el instanceof HTMLButtonElement && !R_SCALE(cs.borderTopLeftRadius)) add('Key radius off scale', el, cs.borderTopLeftRadius)
  }
  return [...out.values()].sort((a, b) => (a.rule === b.rule ? b.n - a.n : a.rule.localeCompare(b.rule)))
}

export function UiKit() {
  const [skin, setSkin] = useState<Skin>('classic')
  const [view, setView] = useState<View>('parts')
  const [data, setData] = useState<Data>('worst')
  const [nav, setNav] = useState('mixer')
  const [sub, setSub] = useState('eq')
  const [seg, setSeg] = useState('mix')
  const [on, setOn] = useState<Record<string, boolean>>({ sync: true, fire: false })
  const [fader, setFader] = useState(0.75)
  const [knob, setKnob] = useState(0)
  const [name, setName] = useState('Aleksandra Wiśniewska-Kowalczyk Hi-Fi Sound System')
  const [picked, setPicked] = useState(0)
  const [scan, setScan] = useState<Finding[] | null>(null)
  const list = useMemo(() => rows(data), [data])
  const toggle = (k: string) => setOn((o) => ({ ...o, [k]: !o[k] }))

  return (
    <div className="ui-kit" data-skin={skin}>
      <header className="ui-kit-head">
        <SubTabs<View> label="UI KIT views" items={VIEWS} value={view} onChange={setView} />
        <Segment<Skin> label="Skin" items={SKINS} value={skin} onChange={setSkin} />
      </header>

      {view === 'parts' && (
        <div className="ui-kit-grid">
          <Section title="Colours">
            {['bg', 'well', 'surface', 'surface-2', 'line', 'dim', 'text', 'nav', 'on-bg', 'on-ink', 'deck-a', 'deck-b', 'fire', 'ok'].map((c) => (
              <span key={c} className="ui-kit-swatch">
                <i style={{ background: `var(--ui-${c})` }} />
                {c}
              </span>
            ))}
          </Section>
          <Section title="Type · 9 10 11 13 16 20">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <span key={n} className="ui-kit-type" style={{ fontSize: `var(--fs-${n})` }}>
                Riddim
              </span>
            ))}
          </Section>

          <Section title="Keys · size">
            <Key size="s">Cue</Key>
            <Key>Sync</Key>
            <Key size="l">Load</Key>
            <Key size="l" sub="+3 dB">Gain</Key>
            <Key icon="gear" aria-label="Settings" />
            <Key icon="spark">Stems</Key>
          </Section>
          <Section title="Families · on">
            <span data-fam="mix" className="ui-kit-fam">
              <Key on>Mix</Key>
            </span>
            <span data-fam="fx" className="ui-kit-fam">
              <Key on>FX</Key>
            </span>
            <span data-fam="dub" className="ui-kit-fam">
              <Key on>Dub</Key>
            </span>
          </Section>
          <Section title="Keys · state">
            <Key on={on.sync} onClick={() => toggle('sync')}>
              Sync
            </Key>
            <Key on={false}>Off</Key>
            <Key fire on={on.fire} onClick={() => toggle('fire')}>
              Fire
            </Key>
            <Key deck="a" on>
              Deck A
            </Key>
            <Key deck="b">Deck B</Key>
            <Key disabled>Disabled</Key>
          </Section>

          <Section title="Nav tabs · where you are">
            <NavTabs
              label="Centre"
              value={nav}
              onChange={setNav}
              items={[
                { id: 'mixer', label: 'Mixer', icon: 'speaker' },
                { id: 'dub', label: 'Dub', icon: 'disc' },
                { id: 'fx', label: 'FX', icon: 'spark' },
                { id: 'mic', label: 'Mic', icon: 'phone', badge: 2 },
              ]}
            />
          </Section>
          <Section title="Sub tabs · views in a page">
            <SubTabs
              label="Mixer views"
              value={sub}
              onChange={setSub}
              items={[
                { id: 'eq', label: 'EQ' },
                { id: 'stems', label: 'Stems' },
                { id: 'sends', label: 'Sends' },
                { id: 'off', label: 'Locked', disabled: true },
              ]}
            />
          </Section>
          <Section title="Segment · pick one">
            <Segment
              label="Export"
              value={seg}
              onChange={setSeg}
              items={[
                { id: 'mix', label: 'One mix' },
                { id: 'each', label: 'Each stem' },
              ]}
            />
          </Section>
          <Section title="Field">
            <Field label="Sound name" value={name} onChange={setName} maxLength={60} hint={`${name.length}/60`} />
          </Section>

          <Section title="Fader · meter · knob">
            <Fader label="Vol" value={fader} onChange={setFader} />
            <Meter level={fader} clip={fader > 0.95} />
            <Meter level={fader * 0.8} />
            <Knob label="Hi" value={knob} onChange={setKnob} format={(v) => `${v > 0 ? '+' : ''}${(v * 12).toFixed(1)} dB`} />
          </Section>
          <Panel title="Panel · mixer centre only">
            <Section title="Section in a panel" tools={<Key size="s">Reset</Key>}>
              <Key wide>Wide key</Key>
              <Key wide on>
                Wide on
              </Key>
            </Section>
          </Panel>
        </div>
      )}

      {view === 'data' && (
        <div className="ui-kit-data">
          <header>
            <Segment<Data> label="Dataset" items={DATASETS} value={data} onChange={setData} />
            <span className="ui-kit-count">{count(list.length, 'track')}</span>
          </header>
          <div className="ui-kit-widths">
            {[560, 320].map((w) => (
              <div key={w} className="ui-kit-list" style={{ width: w }}>
                <div className="ui-kit-list-head">
                  <span>{w}px</span>
                  <span>BPM</span>
                  <span>Key</span>
                  <span>Time</span>
                  <span>AI</span>
                </div>
                <div className="ui-kit-list-body">
                  {list.length === 0 && <p className="ui-kit-empty">No tracks. Drop files here or add a music folder.</p>}
                  {/* 1,284 rows: the list is not virtualized yet, so only the first 200 render here. */}
                  {list.slice(0, 200).map((t, i) => (
                    <TrackRow key={i} t={t} on={i === picked} onClick={() => setPicked(i)} />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="ui-kit-row">
            <Key>{'Record'}</Key>
            <Key>{'Aufnahme starten'}</Key>
            <Key>{'Começar a gravação agora'}</Key>
            <SubTabs
              label="Long tabs"
              value="a"
              onChange={() => {}}
              items={[
                { id: 'a', label: 'Library', badge: 1284 },
                { id: 'b', label: 'Bibliothèque musicale' },
                { id: 'c', label: 'ライブラリ' },
              ]}
            />
          </div>
        </div>
      )}

      {view === 'scan' && (
        <div className="ui-kit-scan">
          <header>
            <Key on={!!scan} icon="spark" onClick={() => setScan(scanApp())}>
              Scan the app
            </Key>
            {scan && <span className="ui-kit-count">{count(scan.reduce((s, f) => s + f.n, 0), 'finding')} on the screen behind this window</span>}
          </header>
          {scan && scan.length === 0 && <p className="ui-kit-empty">Nothing off the scales.</p>}
          {scan && scan.length > 0 && (
            <table className="ui-kit-table">
              <thead>
                <tr>
                  <th>Rule</th>
                  <th>Element</th>
                  <th>Value</th>
                  <th>Count</th>
                </tr>
              </thead>
              <tbody>
                {scan.slice(0, 120).map((f, i) => (
                  <tr key={i}>
                    <td>{f.rule}</td>
                    <td>{f.where}</td>
                    <td>{f.value}</td>
                    <td>{f.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
