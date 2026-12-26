import { useEffect, useRef, useState } from 'react'
import { EnginePanel } from './EnginePanel'
import { GENRES } from '../engine/grooves'
import { drums } from '../engine/drums'
import { TRACKS, instrument, type TrackId } from '../engine/instrument'
import { useStore } from '../store'
import { toast } from '../toasts'
import { Icon, Tag } from './icons'
import { SoundLine } from './GroovesPanel'
import { applyStyle } from './jamStyle'

/**
 * LINES: the GROOVES menu for the instruments. Every drum style writes its own bass line, keys and lead,
 * four bars in the key of the JAM. Into one track it keeps to the chords the others play; into all three it
 * brings new ones. USE again on the same style: another take. DRUMS TOO also puts the style in patterns A–D.
 */
export function LinesPanel({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const s = useStore(instrument)
  const groove = useStore(drums).groove
  const now = s.tracks[s.active].line?.style ?? groove
  const [target, setTarget] = useState<TrackId | 'all'>('all')
  const [genre, setGenre] = useState(() => (GENRES.find((g) => g.styles.some((x) => x.id === now)) ?? GENRES[0]).id)
  const [withDrums, setWithDrums] = useState(false)
  const [sounds, setSounds] = useState(true)
  const [hearing, setHearing] = useState<string | null>(null)
  const timer = useRef(0)
  const asked = useRef(0)
  const g = GENRES.find((x) => x.id === genre) ?? GENRES[0]
  const ids = target === 'all' ? TRACKS.map((t) => t.id) : [target]

  const quiet = () => {
    asked.current++
    window.clearTimeout(timer.current)
    instrument.stopPreview()
    setHearing(null)
  }
  useEffect(
    () => () => {
      asked.current++
      window.clearTimeout(timer.current)
      instrument.stopPreview()
    },
    [],
  )
  const hear = async (id: string) => {
    const was = hearing
    quiet()
    if (was === id) return
    setHearing(id)
    const turn = asked.current
    const seconds = await instrument.previewLine(id, ids, sounds, withDrums)
    if (turn !== asked.current) return
    if (seconds === null) return setHearing(null)
    timer.current = window.setTimeout(() => setHearing(null), seconds * 1000)
  }
  const use = (id: string, name: string) => {
    quiet()
    const undo = applyStyle(id, { drums: withDrums ? 'all' : null, tempo: true, kit: true, sounds, lines: true, tracks: ids })
    if (target !== 'all') instrument.setActive(target)
    toast.info('LINES', `${name}: ${target === 'all' ? 'bass, keys and lead' : TRACKS.find((t) => t.id === target)!.label.toLowerCase()}${withDrums ? ', with its drums in A–D' : ''}`, {
      actions: [{ label: 'UNDO', run: undo }],
    })
  }

  return (
    <EnginePanel anchor={anchor} title="LINES" tag={<span className="engine-tag">4 BARS IN {s.key}</span>} onClose={onClose} width={740} id="jam_lines">
      <div className="ln-into" role="radiogroup" aria-label="Write into">
        <span>INTO</span>
        {[{ id: 'all' as const, label: 'ALL' }, ...TRACKS].map((t) => (
          <button
            key={t.id}
            role="radio"
            aria-checked={target === t.id}
            className={'grv-key' + (target === t.id ? ' on' : '')}
            onClick={() => {
              quiet()
              setTarget(t.id)
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="grv ln">
        <nav className="grv-genres" aria-label="Genres">
          {GENRES.map((x) => (
            <button key={x.id} className={'grv-key' + (x.id === genre ? ' on' : '')} aria-pressed={x.id === genre} onClick={() => setGenre(x.id)}>
              {x.name}
              <small>{x.styles.length}</small>
            </button>
          ))}
        </nav>
        <ul className="grv-styles" aria-label={g.name + ' styles'}>
          {g.styles.map((x) => {
            const there = ids.some((t) => s.tracks[t].line?.style === x.id)
            return (
              <li key={x.id} className="grv-style">
                <button
                  className={'grv-key grv-hear' + (hearing === x.id ? ' on' : '')}
                  aria-pressed={hearing === x.id}
                  onClick={() => void hear(x.id)}
                  title="Four bars with the style's drums, in the headphones only (CUE)"
                  aria-label={'Hear ' + x.name + ' in the headphones'}
                >
                  <Icon name={hearing === x.id ? 'stop' : 'play'} />
                </button>
                <div className="grv-what">
                  <b>{x.name}</b>
                  <small>{x.id === groove ? 'The style your drums play now' : x.hint}</small>
                  {sounds && <SoundLine id={x.id} only={ids} />}
                </div>
                <span className="grv-meta">{x.bpm} BPM</span>
                <button className="grv-key grv-use" onClick={() => use(x.id, x.name)} title={there ? 'Write another take of this style' : 'Write this style'}>
                  <Tag icon="check">{there ? 'AGAIN' : 'USE'}</Tag>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      <footer className="grv-foot">
        <button className={'grv-key' + (withDrums ? ' on' : '')} aria-pressed={withDrums} onClick={() => (quiet(), setWithDrums(!withDrums))} title="Also fill drum patterns A–D with the style, with its swing and kit (and its tempo when SYNC is INT)">
          <Tag icon="drum">DRUMS TOO</Tag>
        </button>
        <button className={'grv-key' + (sounds ? ' on' : '')} aria-pressed={sounds} onClick={() => (quiet(), setSounds(!sounds))} title="Also take the sounds the genre plays these lines with">
          SOUNDS
        </button>
        <small>AGAIN writes another take. ▶ plays the take you would get.</small>
      </footer>
    </EnginePanel>
  )
}
