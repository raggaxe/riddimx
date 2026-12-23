import { useEffect, useRef } from 'react'
import { loadGuard } from '../loadguard'
import { midi } from '../midi'
import { useStore } from '../store'
import { ui } from '../ui'
import { Key } from '../ui/kit'

/** "Load anyway?": in front of the app before a load the crowd would hear. Esc, CANCEL or a click outside: nothing changes. */
export function LoadGuard() {
  const { ask } = useStore(loadGuard)
  const { inputs } = useStore(midi)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!ask) return
    const back = document.activeElement as HTMLElement | null
    // CANCEL has the focus: an Enter or a space already on its way changes nothing.
    box.current?.querySelector<HTMLElement>('.lg-cancel button')?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      loadGuard.answer(null)
    }
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      back?.focus?.({ preventScroll: true })
    }
  }, [ask])

  if (!ask) return null
  const { deck, entry, over, follower } = ask
  const now = follower?.now.toFixed(1)
  const next = follower?.next?.toFixed(1)
  const cancel = () => loadGuard.answer(null)

  return (
    <div className="sm-backdrop" onPointerDown={(e) => e.target === e.currentTarget && cancel()}>
      <div className="lg" role="alertdialog" aria-modal="true" aria-labelledby="lg-title" aria-describedby="lg-why" ref={box}>
        <h2 id="lg-title">{over !== null ? 'Deck ' + deck.name + ' is playing' : 'Deck ' + follower!.deck.name + ' is on air, in SYNC with deck ' + deck.name}</h2>
        <div id="lg-why">
          <p>
            Load <b>{entry.title}</b> on deck {deck.name}?
          </p>
          {over !== null && (
            <p>
              <b>{over}</b> stops at once.
            </p>
          )}
          {follower && (
            <p>
              {over !== null && 'Deck ' + follower.deck.name + ' is on air, in SYNC with it. '}
              Deck {follower.deck.name} can stay at <b>{now} BPM</b> with SYNC off, or change to {next ? <b>{next} BPM</b> : 'the tempo of the new track'} while it plays.
            </p>
          )}
        </div>
        <div className="lg-keys">
          <Key size="l" onClick={() => loadGuard.answer({ follow: false })}>
            {follower ? 'LOAD, KEEP ' + now : 'LOAD ANYWAY'}
          </Key>
          {follower && (
            <Key size="l" onClick={() => loadGuard.answer({ follow: true })}>
              {'LOAD, CHANGE TO ' + (next ?? 'NEW BPM')}
            </Key>
          )}
          <span className="lg-cancel">
            <Key size="l" onClick={cancel}>
              CANCEL
            </Key>
          </span>
        </div>
        <footer>
          <span>{inputs.length > 0 && 'On the controller: LOAD again to load' + (follower ? ' and keep the tempo' : '')}</span>
          <button
            className="flat"
            onClick={() => {
              cancel()
              ui.openSettings('decks')
            }}
          >
            Settings for this warning
          </button>
        </footer>
      </div>
    </div>
  )
}
