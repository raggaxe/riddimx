import { deckA, deckB } from '../desk'
import type { Deck } from '../engine/deck'
import { useStore } from '../store'
import { DubChoice, DubDecay, DubKnobs, DubPresets, DubReset } from './DubControls'
import { EchoUnit } from './Rack'
import { Tag } from './icons'

/** DUB of one deck, here as on the deck itself: its echo, played while its settings are in front of you. */
function DubKey({ deck }: { deck: Deck }) {
  const s = useStore(deck)
  return (
    <button
      className={'dfx-deck ' + deck.name.toLowerCase() + (s.dubbing ? ' on' : '')}
      disabled={!deck.canFx}
      aria-pressed={s.dubbing}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        deck.dubPress(true)
      }}
      onPointerUp={(e) => e.button === 0 && deck.dubPress(false)}
      onPointerCancel={() => s.dubbing && deck.dubPress(false)}
      title={deck.canFx ? 'DUB: throws deck ' + deck.name + ' into the DUB echo' : 'Effects work on files, and on YouTube clips in the desktop app'}
    >
      <Tag icon="echo">DUB {deck.name}</Tag>
    </button>
  )
}

const BEHAVIOUR = [
  ['TRIGGER', 'mode'],
  ['MUSIC', 'dry'],
  ['RELEASE', 'release'],
] as const

/**
 * Dub FX tab: the two echoes of a dub, each with all its controls. On top THROW, the tape echo on the
 * master; under it DUB, the echo of the DUB key of both decks.
 */
export function DubFxPanel() {
  return (
    <div className="dubfx">
      <section className="dfx-band dfx-throw" aria-label="THROW: the tape echo">
        <div className="echo-panel">
          <EchoUnit />
        </div>
      </section>
      <section className="dfx-band dfx-dub" aria-label="DUB: the echo of the decks' DUB key">
        <div className="dfx-sec dfx-decks">
          <h3>DUB</h3>
          <DubKey deck={deckA} />
          <DubKey deck={deckB} />
        </div>
        <div className="dfx-sec dfx-echo">
          <h3>
            DUB ECHO <em>the DUB key of deck A and B</em>
          </h3>
          <DubPresets />
          <div className="dfx-knobs">
            <DubKnobs />
          </div>
        </div>
        <div className="dfx-sec dfx-behave">
          <header>
            <h3>BEHAVIOUR</h3>
            <DubReset />
          </header>
          {BEHAVIOUR.map(([label, of]) => (
            <div className="dfx-row" key={of}>
              <span>{label}</span>
              <DubChoice of={of} />
            </div>
          ))}
          <div className="dfx-row">
            <span>DECAY</span>
            <DubDecay />
          </div>
        </div>
      </section>
    </div>
  )
}
