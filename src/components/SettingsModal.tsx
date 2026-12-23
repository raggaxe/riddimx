import { useEffect, useRef } from 'react'
import { midi } from '../midi'
import { useStore } from '../store'
import { FEATURES, ui, type SettingsPage } from '../ui'
import { AiPanel } from './AiPanel'
import { AudioPanel } from './AudioPanel'
import { DubPanel } from './DubPanel'
import { LoadPanel } from './LoadPanel'
import { RewindPanel } from './RewindPanel'
import { SpotifyAccount } from './SpotifyPanel'
import { MidiPanel } from './MidiPanel'
import { SettingsPanel } from './SettingsPanel'
import { PhonePanel } from './PhonePanel'
import { remote } from '../remote'
import { Tag, type IconName } from './icons'
import { UiKit } from '../ui/UiKit'
import { SkinsPanel } from './SkinsPanel'
import { ExtensionsPanel } from './ExtensionsPanel'

const ALL_PAGES: { id: SettingsPage; icon: IconName; label: string; hint: string }[] = [
  { id: 'geral', icon: 'gear', label: 'General', hint: 'Size, colours, jog and track' },
  { id: 'skins', icon: 'layers', label: 'Skins', hint: 'Dark, white and more looks' },
  { id: 'ext', icon: 'plus', label: 'Extensions', hint: 'Effects, sounds, skins and controllers' },
  { id: 'decks', icon: 'disc', label: 'Decks', hint: 'Loading, SYNC, DUB and ◀◀ Rewind' },
  { id: 'audio', icon: 'speaker', label: 'Audio', hint: 'Master output, headphones, mic input' },
  { id: 'midi', icon: 'midi', label: 'Controls', hint: 'MIDI controller, gamepad and keyboard' },
  { id: 'celular', icon: 'phone', label: 'Phone', hint: 'The phone becomes a wireless controller' },
  { id: 'contas', icon: 'person', label: 'Accounts', hint: 'Spotify' },
  { id: 'ia', icon: 'spark', label: 'AI', hint: 'AI stems' },
  // Dev builds only: the design system reference and audit.
  ...(import.meta.env.DEV ? [{ id: 'kit' as const, icon: 'grid' as const, label: 'UI KIT', hint: 'Components, skins, worst data, scan' }] : []),
]
// Accounts only holds Spotify: away while Spotify is.
const PAGES = ALL_PAGES.filter((p) => p.id !== 'contas' || FEATURES.spotify)

/**
 * Ajustes: a window in front of the app, with its pages on the left. Closes with ×, Esc or a click
 * outside it. While it is open the keyboard shortcuts of the decks rest (except when learning one).
 */
export function SettingsModal() {
  const page = useStore(ui).settings
  const m = useStore(midi)
  const phone = useStore(remote)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!page) return
    const onKey = (e: KeyboardEvent) => {
      // Esc while learning a control only cancels the learning (the MIDI panel handles it).
      if (e.key === 'Escape' && !midi.get().learning) ui.openSettings(null)
    }
    window.addEventListener('keydown', onKey)
    box.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [page])

  if (!page) return null
  const close = () => {
    if (midi.get().learning) midi.learn(null)
    ui.openSettings(null)
  }

  return (
    <div className="sm-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sm" role="dialog" aria-modal="true" aria-label="Settings" tabIndex={-1} ref={box}>
        <nav className="sm-side" aria-label="Settings pages">
          <h2>Settings</h2>
          {PAGES.map((p) => (
            <button
              key={p.id}
              className={'sm-tab' + (page === p.id ? ' now' : '')}
              aria-current={page === p.id ? 'page' : undefined}
              onClick={() => ui.openSettings(p.id)}
            >
              <b>
                <Tag icon={p.icon} size={14}>{p.label}</Tag>
                {p.id === 'midi' && <i className={'dot' + (m.inputs.length ? ' on' : '')} />}
                {p.id === 'celular' && phone.on && <i className={'dot' + (phone.clients ? ' on' : '')} />}
              </b>
              <small>{p.hint}</small>
            </button>
          ))}
        </nav>
        <section className="sm-main">
          <header className="sm-head">
            <h3>{PAGES.find((p) => p.id === page)?.label.toUpperCase()}</h3>
            <button className="sm-close" onClick={close} aria-label="Close" title="Close (Esc)">
              <svg viewBox="0 0 12 12" aria-hidden="true">
                <path d="M2 2l8 8M10 2l-8 8" />
              </svg>
            </button>
          </header>
          <div className="sm-body">
            {page === 'geral' && <SettingsPanel />}
            {page === 'skins' && <SkinsPanel />}
            {page === 'ext' && <ExtensionsPanel />}
            {page === 'audio' && <AudioPanel />}
            {page === 'midi' && <MidiPanel />}
            {page === 'decks' && (
              <div className="sm-decks">
                <LoadPanel />
                <DubPanel />
                <RewindPanel />
              </div>
            )}
            {page === 'celular' && <PhonePanel />}
            {page === 'contas' && FEATURES.spotify && <SpotifyAccount />}
            {page === 'ia' && <AiPanel />}
            {page === 'kit' && import.meta.env.DEV && <UiKit />}
          </div>
        </section>
      </div>
    </div>
  )
}
