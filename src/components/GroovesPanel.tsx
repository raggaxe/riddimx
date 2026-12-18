import { useEffect, useState } from 'react'
import { EnginePanel } from './EnginePanel'
import { GENRES } from '../engine/grooves'
import { drums, type PatternId } from '../engine/drums'
import { clock } from '../engine/clock'
import { useStore } from '../store'
import { toast } from '../toasts'
import { Icon, Tag } from './icons'

/**
 * GROOVES: the menu of drum styles by genre. Into one pattern (from the right-click menu of A B C D) it
 * puts the style's base bar; into all four (the GROOVES key) a little song: A base, B variation,
 * C fuller, D fill. ▶ plays two bars in the headphones only. Every apply can be undone from its message.
 */
export function GroovesPanel({ anchor, target, onClose }: { anchor: HTMLElement | null; target: PatternId | 'all'; onClose: () => void }) {
  const [genre, setGenre] = useState(GENRES[0].id)
  const [tempo, setTempo] = useState(target === 'all')
  const [hearing, setHearing] = useState<string | null>(null)
  const following = useStore(clock).source !== 'INT'
  const g = GENRES.find((x) => x.id === genre) ?? GENRES[0]

  useEffect(() => () => drums.stopPreview(), [])

  const close = () => {
    drums.stopPreview()
    onClose()
  }
  const hear = (id: string) => {
    if (hearing === id) {
      drums.stopPreview()
      return setHearing(null)
    }
    setHearing(id)
    void drums.previewGroove(id)
  }
  const use = (id: string, name: string) => {
    drums.stopPreview()
    if (!drums.applyGroove(id, target, tempo)) return
    toast.info('GROOVE', `${name} ${target === 'all' ? 'in A–D' : 'in pattern ' + target}`, {
      actions: [{ label: 'UNDO', run: () => drums.undoGroove() }],
    })
    onClose()
  }

  return (
    <EnginePanel
      anchor={anchor}
      title="GROOVES"
      tag={<span className="engine-tag">{target === 'all' ? 'INTO A–D: A base · B variation · C fuller · D fill' : `INTO PATTERN ${target}: the base bar`}</span>}
      onClose={close}
      width={600}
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
                onClick={() => hear(s.id)}
                title="Two bars in the headphones only (CUE)"
                aria-label={'Hear ' + s.name + ' in the headphones'}
              >
                <Icon name={hearing === s.id ? 'stop' : 'play'} />
              </button>
              <div className="grv-what">
                <b>{s.name}</b>
                <small>{s.hint}</small>
              </div>
              <span className="grv-meta">
                {s.bpm} BPM · SW {Math.round(s.swing * 100)}%
              </span>
              <button className="grv-key grv-use" onClick={() => use(s.id, s.name)} title={target === 'all' ? 'Fill patterns A to D with this style' : `Put this style in pattern ${target}`}>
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
          title={following ? 'Take the style’s swing and kit (the tempo follows the deck in SYNC)' : 'Take the style’s tempo, swing and kit too'}
        >
          {following ? 'SWING · KIT' : 'TEMPO · SWING · KIT'}
        </button>
        <small>{following ? 'The JAM follows the deck: the tempo stays.' : 'Off: only the steps change.'}</small>
      </footer>
    </EnginePanel>
  )
}
