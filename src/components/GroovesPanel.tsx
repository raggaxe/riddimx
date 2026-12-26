import { useEffect, useRef, useState } from 'react'
import { EnginePanel } from './EnginePanel'
import { GENRES } from '../engine/grooves'
import { drums, type PatternId } from '../engine/drums'
import { clock } from '../engine/clock'
import { TRACKS, instrument, type TrackId } from '../engine/instrument'
import { useStore } from '../store'
import { toast } from '../toasts'
import { Icon, Tag } from './icons'
import { InstIcon } from './InstIcon'
import { applyStyle, soundNames } from './jamStyle'
import { soundsOf } from '../engine/stylesounds'

/**
 * GROOVES: the menu of styles by genre. Into one pattern (from the right-click menu of A B C D) it puts the
 * style's groove; into all four (the GROOVES key) a little song: A the groove, B moving, C full, D the build.
 * SOUNDS brings what the genre plays: its drum kit and its bass, keys and lead sounds. LINES writes their
 * parts; it starts off when there are notes of your own to lose. ▶ plays four bars in the headphones only.
 * Every apply can be undone from its message.
 */
export function GroovesPanel({ anchor, target, onClose }: { anchor: HTMLElement | null; target: PatternId | 'all'; onClose: () => void }) {
  const [genre, setGenre] = useState(() => (GENRES.find((x) => x.styles.some((s) => s.id === drums.get().groove)) ?? GENRES[0]).id)
  const all = target === 'all'
  const [tempo, setTempo] = useState(all)
  const [sounds, setSounds] = useState(all)
  const [own] = useState(() => instrument.hasOwnNotes)
  const [lines, setLines] = useState(all && !own)
  const [hearing, setHearing] = useState<string | null>(null)
  const timer = useRef(0)
  const asked = useRef(0)
  const following = useStore(clock).source !== 'INT'
  const g = GENRES.find((x) => x.id === genre) ?? GENRES[0]
  const tracks = TRACKS.map((t) => t.id)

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
    const seconds = await instrument.previewLine(id, lines ? tracks : [], sounds, sounds)
    if (turn !== asked.current) return
    if (seconds === null) return setHearing(null)
    timer.current = window.setTimeout(() => setHearing(null), seconds * 1000)
  }
  const use = (id: string, name: string) => {
    quiet()
    const undo = applyStyle(id, { drums: target, tempo, kit: sounds, sounds, lines, tracks })
    toast.info('GROOVE', `${name} ${all ? 'in A–D' : 'in pattern ' + target}${lines ? ', with bass, keys and lead' : ''}`, { actions: [{ label: 'UNDO', run: undo }] })
    onClose()
  }
  const close = () => {
    quiet()
    onClose()
  }

  return (
    <EnginePanel
      anchor={anchor}
      title="GROOVES"
      tag={<span className="engine-tag">{all ? 'INTO A–D: A groove · B moving · C full · D build' : `INTO PATTERN ${target}: the groove`}</span>}
      onClose={close}
      width={740}
      id="jam_grooves"
    >
      <div className="grv">
        <nav className="grv-genres" aria-label="Genres">
          {GENRES.map((x) => (
            <button key={x.id} className={'grv-key' + (x.id === genre ? ' on' : '')} aria-pressed={x.id === genre} onClick={() => setGenre(x.id)}>
              {x.name}
              <small>{x.styles.length}</small>
            </button>
          ))}
        </nav>
        <ul className="grv-styles" aria-label={g.name + ' styles'}>
          {g.styles.map((s) => (
            <li key={s.id} className="grv-style">
              <button
                className={'grv-key grv-hear' + (hearing === s.id ? ' on' : '')}
                aria-pressed={hearing === s.id}
                onClick={() => void hear(s.id)}
                title="Four bars in the headphones only (CUE)"
                aria-label={'Hear ' + s.name + ' in the headphones'}
              >
                <Icon name={hearing === s.id ? 'stop' : 'play'} />
              </button>
              <div className="grv-what">
                <b>{s.name}</b>
                <small title={s.hint}>{s.hint}</small>
                {sounds && <SoundLine id={s.id} />}
              </div>
              <span className="grv-meta">
                {s.bpm} BPM{s.swing > 0.5 && ` · SW ${Math.round(s.swing * 100)}%`}
              </span>
              <button className="grv-key grv-use" onClick={() => use(s.id, s.name)} title={all ? 'Fill patterns A to D with this style' : `Put this style in pattern ${target}`}>
                <Tag icon="check">USE</Tag>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <footer className="grv-foot">
        <button
          className={'grv-key' + (tempo ? ' on' : '')}
          aria-pressed={tempo}
          onClick={() => setTempo(!tempo)}
          title={following ? 'Take the style’s swing (the tempo follows the deck in SYNC)' : 'Take the style’s tempo and swing too'}
        >
          {following ? 'SWING' : 'TEMPO · SWING'}
        </button>
        <button className={'grv-key' + (sounds ? ' on' : '')} aria-pressed={sounds} onClick={() => (quiet(), setSounds(!sounds))} title="Take what the genre plays: its drum kit and its bass, keys and lead sounds">
          <Tag icon="drum">SOUNDS</Tag>
        </button>
        <button className={'grv-key' + (lines ? ' on' : '')} aria-pressed={lines} onClick={() => (quiet(), setLines(!lines))} title="Also write the bass line, keys and lead of the style, in the key of the JAM">
          LINES
        </button>
        <small>{lines && own ? 'LINES replaces your own notes. UNDO brings them back.' : following ? 'The JAM follows the deck: the tempo stays.' : 'All off: only the steps change.'}</small>
      </footer>
    </EnginePanel>
  )
}

/** The sounds a style brings: its kit, then bass, keys and lead. */
export function SoundLine({ id, only }: { id: string; only?: TrackId[] }) {
  const { kit, tracks } = soundNames(id)
  return (
    <span className="grv-plays">
      {!only && (
        <span title={'Drum kit: ' + kit}>
          <Icon name="drum" size={10} />
          {kit}
        </span>
      )}
      {TRACKS.filter((t) => !only || only.includes(t.id)).map((t) => (
        <span key={t.id} title={`${t.label}: ${tracks[t.id]}`}>
          <InstIcon sound={soundsOf(id)[t.id]} size={11} />
          {tracks[t.id]}
        </span>
      ))}
    </span>
  )
}
