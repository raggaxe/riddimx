import { DUB_SCENES, plugin } from '../engine/plugin'
import { DUB_PADS, dubAi } from '../engine/dubai'
import { useStore } from '../store'
import { StemDesk } from './StemDesk'

/** Right column: ready-made dub scenes, and the AI pads that ride the sends live. */
function DubColumn() {
  const p = useStore(plugin)
  const ai = useStore(dubAi)
  const any = Object.values(ai.on).some(Boolean)
  const said = ai.doing ?? ai.note ?? (any ? (ai.deck ? 'listening to deck ' + ai.deck : 'waiting for a deck to play') : 'off')
  return (
    <section className="plg2-dub" aria-label="Dub scenes and AI dub">
      <header className="plg2-head">
        <b>
          <i className={any ? 'on' : ''} aria-hidden="true" />
          DUB
        </b>
        <span className={'plg2-sub' + (ai.doing ? ' doing' : '')} role="status">
          {said}
        </span>
      </header>
      <div>
        <small>SCENES</small>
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
              {sc.label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <small>AI DUB</small>
        <div className="plg2-grid pads">
          {DUB_PADS.map((pad) => (
            <button
              key={pad.id}
              className={'plg2-key pad' + (ai.on[pad.id] ? ' on' : '') + (pad.id === 'auto' ? ' wide' : '')}
              aria-pressed={ai.on[pad.id]}
              title={pad.hint}
              onClick={() => dubAi.toggle(pad.id)}
            >
              {pad.label}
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
