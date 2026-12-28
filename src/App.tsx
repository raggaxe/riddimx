import { useEffect } from 'react'
import { mixer, deckA, deckB, library, plugin, dubAi, outboard, dubBox, shelf } from './desk'
import { spotify } from './engine/spotify'
import './midi' // MIDI, gamepad and keyboard shortcuts start with the app
import './remote' // the phone controller's server comes back on if it was left on
import './phoneRelay' // …and its link from anywhere, through the RiddimX server
import { downloads, shareOf } from './downloads'
import { useStore } from './store'
import { DeckView } from './components/DeckView'
import { MixerView } from './components/MixerView'
import { LibraryPanel } from './components/LibraryPanel'
import { PluginPanel } from './components/PluginPanel'
import { MasterPanel } from './components/MasterPanel'
import { DubFxPanel } from './components/DubFxPanel'
import { SettingsModal } from './components/SettingsModal'
import { LoadGuard } from './components/LoadGuard'
import { SpotifyPanel } from './components/SpotifyPanel'
import { extensions } from './extensions'
import { Splitter } from './components/Splitter'
import { DubBoxPanel } from './components/DubBoxPanel'
import { SamplerPanel } from './components/SamplerPanel'
import { TrackView } from './components/TrackView'
import { TopBar } from './components/TopBar'
import { Toaster } from './components/Toaster'
import { startToastWatch } from './toastWatch'
import { startPlayedWatch } from './playedWatch'

import { SIMPLE_TABS, shownTab, ui, type Tab } from './ui'
import { padModes } from './padmode'
import { Tag, type IconName } from './components/icons'

// Errors, warnings and new versions reach the DJ as toasts.
startToastWatch()
// Tracks count as played once they have been on air (the ✓ in the library).
startPlayedWatch()

/** How far everything that is downloading has come, on its tab. */
function DownloadLive() {
  const { list } = useStore(downloads)
  const now = list.filter((d) => d.status === 'downloading')
  if (!now.length) return null
  return <i className="ui-badge">{Math.round((now.reduce((s, d) => s + shareOf(d), 0) / now.length) * 100)}%</i>
}

/** A small light on a bottom tab while something on that page is working (as on the deck's pad tabs). */
function LiveDot({ on }: { on: boolean }) {
  return on ? <i className="dot on live" aria-label="In use" /> : null
}
/** Dub FX: a deck's DUB held or latched, or a THROW in the echo. */
function DubFxLive() {
  const a = useStore(deckA).dubbing
  const b = useStore(deckB).dubbing
  const t = useStore(outboard).throwing
  return <LiveDot on={a || b || t.A || t.B} />
}
/** Stems: an AUX that is not on BYP with something sent into it, a dub scene, or the AI dub. */
function StemsLive() {
  const p = useStore(plugin)
  const ai = useStore(dubAi)
  const sending = p.aux.some(
    (x, i) => x.fx !== 'none' && !x.bypass && x.ret > 0 && (['A', 'B'] as const).some((d) => Object.values(p.send[i][d]).some((v) => v > 0)),
  )
  return <LiveDot on={sending || p.scene !== null || Object.values(ai.on).some(Boolean)} />
}
/** Dub Box: its FX thrown. */
function DubBoxLive() {
  return <LiveDot on={useStore(dubBox).throwing} />
}

/** Another engine behind the screens (a guest in someone's set, or back): they all start afresh on it. */
export function App() {
  return <Desk key={String(useStore(shelf).on)} />
}

function Desk() {
  const { tab, layout, mode } = useStore(ui)
  const simple = mode === 'simple'
  useStore(extensions) // some tabs come with an extension
  const DownloadPanel = extensions.page('download')
  const JamEditor = extensions.page('roll')
  const VoiceTab = extensions.page('voice')
  const PlaylistPanel = extensions.page('playlist')
  const PlaylistLive = extensions.badge('playlist')
  // Simple mode shows the hot cue pads only.
  useEffect(() => {
    if (!simple) return
    padModes.setMode('A', 'cue')
    padModes.setMode('B', 'cue')
  }, [simple])
  const setTab = (t: Tab) => ui.open(t)
  const sp = useStore(spotify)

  // A resized window keeps its proportions: the library keeps its share, the decks what they need.
  useEffect(() => {
    const fit = () => ui.refit()
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  useEffect(() => {
    const resume = () => mixer.resume()
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      if (e.dataTransfer?.files.length) library.addFiles(Array.from(e.dataTransfer.files))
    }
    window.addEventListener('pointerdown', resume)
    window.addEventListener('keydown', resume)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('pointerdown', resume)
      window.removeEventListener('keydown', resume)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [])

  const tabButton = (id: Tab, icon: IconName, label: string, on?: boolean, live?: React.ReactNode) =>
    shownTab(id) && (!simple || SIMPLE_TABS.includes(id)) && (
    <button className={'tab tab-' + id + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>
      <Tag icon={icon}>{label}</Tag>
      {on !== undefined && <i className={'dot' + (on ? ' on' : '')} />}
      {live}
    </button>
  )

  return (
    <div className={'app mode-' + mode} style={{ '--track-h': layout.track + 'px', '--bottom-h': layout.bottom + 'px' } as React.CSSProperties}>
      <TopBar />
      <Toaster />
      <TrackView />
      <Splitter part="track" sign={1} label="Waveform height" />
      <main className="stage">
        <DeckView deck={deckA} other={deckB} />
        <MixerView />
        <DeckView deck={deckB} other={deckA} />
      </main>
      <Splitter part="bottom" sign={-1} label="Library height" />
      <section className="bottom">
        <nav className="tabs">
          {tabButton('library', 'library', 'Library')}
          {tabButton('playlist', 'list', 'Playlist', undefined, PlaylistLive && <PlaylistLive />)}
          {tabButton('sampler', 'pads', 'Sampler')}
          {tabButton('dubbox', 'siren', 'Dub Box', undefined, <DubBoxLive />)}
          {tabButton('echo', 'echo', 'Dub FX', undefined, <DubFxLive />)}
          {tabButton('voice', 'voice', 'Drops')}
          {tabButton('plugin', 'layers', 'Stems', undefined, <StemsLive />)}
          {tabButton('master', 'gauge', 'Master')}
          {tabButton('spotify', 'disc', 'Spotify', sp.loggedIn)}
          {tabButton('download', 'download', 'Download', undefined, <DownloadLive />)}
          {/* The JAM's editors (drum grid and piano roll), in PRO. */}
          {!simple && tabButton('roll', 'keys', 'Jam')}
          {/* The open tab's own tools (search, add files…) sit here, on the tab row, not on a row of their own. */}
          <div className="tab-tools" id="tab-tools" />
        </nav>
        <div className="panel">
          {tab === 'library' && <LibraryPanel />}
          {tab === 'playlist' && PlaylistPanel && <PlaylistPanel />}
          {tab === 'sampler' && <SamplerPanel />}
          {tab === 'dubbox' && <DubBoxPanel />}
          {tab === 'echo' && <DubFxPanel />}
          {tab === 'voice' && VoiceTab && <VoiceTab />}
          {tab === 'plugin' && <PluginPanel />}
          {tab === 'master' && <MasterPanel />}
          {tab === 'spotify' && shownTab('spotify') && <SpotifyPanel />}
          {tab === 'download' && DownloadPanel && <DownloadPanel />}
          {tab === 'roll' && JamEditor && <JamEditor />}
        </div>
      </section>
      <SettingsModal />
      <LoadGuard />
      {extensions.parts('overlay').map(({ id, Part }) => (
        <Part key={id} />
      ))}
    </div>
  )
}
