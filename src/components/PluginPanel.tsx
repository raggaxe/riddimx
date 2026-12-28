import { plugin, dubAi } from '../desk'
import { DUB_SCENES } from '../engine/plugin'
import { DUB_PADS } from '../engine/dubai'
import { useStore } from '../store'
import { StemDesk } from './StemDesk'
import { Tag, namedIcon, type IconName } from './icons'

const SCENE_ICON: Record<string, IconName> = { tubby: 'person', skank: 'keys', skankecho: 'keys', auto: 'spark', dry: 'drop', throw: 'throw', swell: 'shape' }

const scenesIcon = (
  <svg viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2 1v10M6 1v10M10 1v10" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.5" />
    <path d="M.6 7.5h2.8M4.6 3.5h2.8M8.6 6h2.8" fill="none" stroke="currentColor" strokeWidth="2" />
  </svg>
)
const aiIcon = (
  <svg viewBox="0 0 12 12" aria-hidden="true">
    <path d="M5 1l1.2 3.3 3.3 1.2-3.3 1.2L5 10 3.8 6.7.5 5.5l3.3-1.2zM9.4 7.6l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z" fill="currentColor" />
  </svg>
)

/** Right column: ready-made dub scenes, and the AI pads that ride the sends live. */
function DubColumn() {
  const p = useStore(plugin)
  const ai = useStore(dubAi)
  const any = Object.values(ai.on).some(Boolean)
  const said = ai.doing ?? ai.note ?? (any ? (ai.deck ? 'listening to deck ' + ai.deck : 'waiting for a deck to play') : 'off')
  return (
    <section className="plg2-dub" aria-label="Dub scenes and AI dub">
      <header className="plg2-head">
        <b>DUB</b>
        {/* What the AI is doing right now; the ON / OFF state has its own lamp. */}
        <span className={'plg2-sub' + (ai.doing ? ' doing' : '')} role="status" title={said === 'off' ? undefined : said}>
          {said === 'off' ? '' : said}
        </span>
        <span className={'plg2-state' + (any ? ' on' : '')} aria-label={'AI dub is ' + (any ? 'on' : 'off')}>
          <i aria-hidden="true" />
          {any ? 'ON' : 'OFF'}
        </span>
      </header>
      <div className="plg2-group">
        <small>
          {scenesIcon}
          SCENES
        </small>
        <div className="plg2-grid">
          {DUB_SCENES.map((sc) => (
            <button
              key={sc.id}
              className={'plg2-key' + (p.scene === sc.id ? ' on' : '')}
              aria-pressed={p.scene === sc.id}
              title={
                p.scene === sc.id
                  ? sc.label + ' is on. Press again to take it off: everything goes back to how it was before'
                  : sc.hint + '. Press again to take it off'
              }
              onClick={() => plugin.applyScene(sc.id)}
            >
              <Tag opt icon={namedIcon(sc.label, SCENE_ICON[sc.id])}>{sc.label}</Tag>
            </button>
          ))}
        </div>
      </div>
      <div className="plg2-group">
        <small>
          {aiIcon}
          AI DUB
        </small>
        <div className="plg2-grid pads">
          {DUB_PADS.map((pad) => (
            <button
              key={pad.id}
              className={'plg2-key pad' + (ai.on[pad.id] ? ' on' : '') + (pad.id === 'auto' ? ' wide' : '')}
              aria-pressed={ai.on[pad.id]}
              title={pad.hint}
              onClick={() => dubAi.toggle(pad.id)}
            >
              <Tag opt icon={namedIcon(pad.label, SCENE_ICON[pad.id])}>{pad.label}</Tag>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

/**
 * FX tab (bottom; was "Plugin"): the stem desk (each stem of each deck a channel with sends into four
 * swappable AUX effects, see StemDesk), with the dub scenes and AI dub pads beside it for now.
 */
export function PluginPanel() {
  return (
    <StemDesk>
      <DubColumn />
    </StemDesk>
  )
}
