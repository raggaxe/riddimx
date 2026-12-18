import { useState } from 'react'
import { useStore } from '../store'
import { instrument } from '../engine/instrument'
import { camelot, parseKey } from '../engine/key'
import { EnginePanel } from './EnginePanel'
import { toast } from '../toasts'
import { Icon, Tag } from './icons'

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** The 24 keys; picking one moves the three loops to it. */
function KeyPanel({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { key, deckKey, tracks } = useStore(instrument)
  const empty = Object.values(tracks).every((t) => !t.notes.length)
  const read = () => {
    const was = key
    const found = instrument.readKey()
    if (!found) toast.info('KEY', 'Not enough different notes to tell the key')
    else toast.info('KEY', found === was ? `The notes are in ${found}` : `Read from the notes: ${found}. Nothing was moved`)
  }
  return (
    <EnginePanel anchor={anchor} title="KEY" tag={<span className="engine-tag">BASS, KEYS and LEAD move together</span>} onClose={onClose} width={380} id="jam_key">
      <div className="jk">
        {(['', 'm'] as const).map((m) => (
          <div key={m} className="jk-row" role="radiogroup" aria-label={m ? 'Minor keys' : 'Major keys'}>
            <span>{m ? 'MINOR' : 'MAJOR'}</span>
            {NAMES.map((n) => {
              const k = n + m
              return (
                <button key={k} role="radio" aria-checked={key === k} className={'grv-key' + (key === k ? ' on' : '') + (deckKey?.key === k ? ' deck' : '')} onClick={() => instrument.setKey(k)} title={`${k} · ${camelot(k)}${deckKey?.key === k ? ` (deck ${deckKey.deck} now)` : ''}`}>
                  {k}
                  <small>{camelot(k)}</small>
                </button>
              )
            })}
          </div>
        ))}
        <footer className="grv-foot">
          <button className="grv-key" disabled={empty} onClick={read} title="For loops played by hand: finds the key their notes are in. Moves nothing">
            <Tag icon="eye">READ NOTES</Tag>
          </button>
          <small>Played your own line? Read its key first, so it moves right.</small>
        </footer>
      </div>
    </EnginePanel>
  )
}

/** KEY of the loops, with the key of the deck on air under it in grey (press to take it), and AUTO to follow it. */
export function JamKey() {
  const { key, autoKey, deckKey } = useStore(instrument)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const there = deckKey?.key ?? null
  const same = there === key
  const usable = !!there && !same && !!parseKey(there)
  return (
    <div className="dm-group">
      <div className="dm-well jk-well">
        <button className="jk-key" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} title={`The loops are in ${key} (${camelot(key)}). Press to pick another key: the three move together`}>
          <span className="jam-cap">KEY</span>
          <b>{key}</b>
        </button>
        <button
          className={'jk-hint' + (usable ? ' go' : '')}
          disabled={!usable}
          onClick={() => there && instrument.setKey(there)}
          title={!deckKey ? 'Play a deck to see its key here' : !there ? `The key of deck ${deckKey.deck} is not known yet` : same ? `Already in the key of deck ${deckKey.deck}` : `Deck ${deckKey.deck} sounds in ${there} (${camelot(there)}): press to move the loops to it`}
        >
          {!deckKey ? 'NO DECK' : `DECK ${deckKey.deck} ${there ?? '?'}${same ? ' ✓' : ''}`}
        </button>
      </div>
      <button
        className={'jam-key jk-auto' + (autoKey ? ' on' : '')}
        aria-pressed={autoKey}
        onClick={() => instrument.setAutoKey(!autoKey)}
        title="AUTO: the loops follow the key of the deck on air, pitch and KEY SHIFT included. While the JAM plays they change on the one of a bar"
      >
        <Icon name="key" />
        <span>AUTO</span>
      </button>
      {anchor && <KeyPanel anchor={anchor} onClose={() => setAnchor(null)} />}
    </div>
  )
}
