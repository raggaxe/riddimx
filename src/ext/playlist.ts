import { hooks, type ExtensionCode } from '../extensions'
import { playlist } from '../playlist'
import { PlaylistLive, PlaylistPanel } from '../components/PlaylistPanel'
import type { Entry } from '../library'

const menu = (entry: Entry) => ({
  label: 'ADD TO ' + (playlist.shown?.name.toUpperCase() ?? 'A PLAYLIST'),
  hint: 'At the end of the list open in the Playlist tab',
  run: () => playlist.add([entry]),
})

/** PLAYLIST: a list that plays by itself, one track after the other, on the two decks. */
export const code: ExtensionCode = {
  pages: { playlist: PlaylistPanel },
  badges: { playlist: PlaylistLive },
  start: () => void hooks.trackMenu.add(menu),
  stop: () => {
    hooks.trackMenu.delete(menu)
    playlist.stop()
  },
  busy: () => (playlist.get().on ? 'A playlist is playing. STOP it first.' : null),
}
