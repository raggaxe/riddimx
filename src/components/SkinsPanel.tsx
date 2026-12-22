import { useStore } from '../store'
import { settings } from '../settings'
import { KIND_LABEL, SKINS } from '../skins'
import { Tag } from './icons'

/** Settings → SKINS: every look of the app as a card. The ones not ready say what they still need. */
export function SkinsPanel() {
  const s = useStore(settings)
  return (
    <div className="sx">
      <p className="sx-lead">The whole look of the app. Deck A red, deck B blue and the colours by function stay the same in every skin.</p>
      <div className="sx-grid" role="radiogroup" aria-label="Skin">
        {SKINS.map((k) => {
          const on = s.skin === k.id
          return (
            <button
              key={k.id}
              role="radio"
              aria-checked={on}
              disabled={!k.ready}
              className={'sx-card' + (on ? ' on' : '')}
              onClick={() => settings.update({ skin: k.id })}
              title={k.ready ? k.hint : k.needs}
            >
              <span className="sx-swatch" aria-hidden="true" style={{ background: k.swatch[0] }}>
                <i style={{ background: k.swatch[1] }} />
                <i style={{ background: k.swatch[1] }} />
                <b style={{ background: k.swatch[2] }} />
              </span>
              <span className="sx-name">
                {k.name}
                {k.beta && <em>BETA</em>}
                {on && <Tag icon="check">ON</Tag>}
              </span>
              <small>{k.ready ? k.hint : k.needs}</small>
              <span className="sx-kind">{KIND_LABEL[k.kind]}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
