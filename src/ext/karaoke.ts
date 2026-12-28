import type { ExtensionCode } from '../extensions'
import { karaoke } from '../karaoke'
import { KaraokeKey, KaraokeStage } from '../components/KaraokeStage'

/** KARAOKE: the lyrics of the track on a deck, over the app or on the full screen. */
export const code: ExtensionCode = {
  pages: {},
  parts: { topbar: KaraokeKey, overlay: KaraokeStage },
  stop: () => karaoke.close(),
}
