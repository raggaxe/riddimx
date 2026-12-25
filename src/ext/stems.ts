import type { ExtensionCode } from '../extensions'
import { decks } from '../engine/deck'
import { aiModels } from '../engine/ai/models'
import { stopStems } from '../engine/ai/stems'
import { stopVox } from '../engine/ai/vocalsplit'
import { desktop } from '../engine/ytremote'

/**
 * AI Stems: the models that separate a track, downloaded when it is installed. What uses them (the library's
 * queue, the decks, the clip cutter) is the core's and asks aiModels whether they are here.
 */
export const code: ExtensionCode = {
  pages: {},
  async install(progress) {
    if ((await desktop?.modelsState?.())?.ready) return
    const off = desktop?.onModelsProgress?.(progress)
    try {
      const done = await desktop?.modelsInstall?.()
      if (!done?.ok) throw new Error(done?.error || 'The desktop app is needed.')
    } finally {
      off?.()
    }
  },
  start() {
    aiModels.turn(true) // the library puts its tracks in the queue
    for (const deck of decks) deck.splitNow()
  },
  async stop() {
    aiModels.turn(false)
    stopStems()
    stopVox()
    await desktop?.modelsRemove?.()
  },
}
