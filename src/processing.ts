import { library, type Entry } from './library'
import { desktop } from './engine/ytremote'
import { decks } from './engine/deck'
import { KARAOKE_TAG } from './engine/ai/karaoke'
import { canSplitVox } from './engine/ai/vocalsplit'

export type JobState = 'queued' | 'processing' | 'done' | 'error'

export interface TrackProcessing {
  bpm: JobState
  key: JobState
  stems: JobState
  stemsProgress?: number // 0..1, while the stems are being separated
  vox: JobState // the AI VOCAL split into LEAD and BACKING (after the stems)
  voxProgress?: number // 0..1, while it is being split
  error?: string
}

/**
 * Where a track is in the background work (BPM, key, AI stems). null: it does not apply (links, and
 * files the app can no longer reach).
 */
export function processingOf(entry: Entry): TrackProcessing | null {
  if (entry.kind !== 'local' || library.remote(entry) || !library.reachable(entry)) return null
  if (library.unreadable(entry)) {
    return { bpm: 'error', key: 'error', stems: 'error', vox: 'error', error: 'The file is damaged or not an audio format the app reads.' }
  }
  const { analyzing, progress, voxProgress, stemsWaiting, voxWaiting, onDeck } = library.get()
  // Every separation under way has its own progress: the queue's, and the ones the decks put ahead of it.
  const part: number | undefined = progress[entry.id]
  const measured = (value: number | string | undefined): JobState =>
    value || entry.duration !== undefined ? 'done' : analyzing === entry.id ? 'processing' : 'queued'
  const stems: JobState =
    part !== undefined
      ? 'processing'
      : stemsWaiting.includes(entry.id)
        ? 'queued'
        : entry.stems === 'error'
          ? 'error'
          : entry.stems || !desktop?.stemsSave // in the browser nothing separates: nothing to wait for
            ? 'done'
            : 'queued'
  // LEAD and BACKING: split by the library's queue, or by a deck the track was loaded on (it does not wait).
  const deck = decks.find((d) => onDeck[d.name] === entry.id)?.get()
  const voxPart: number | undefined = voxProgress[entry.id] ?? (deck?.vox === 'working' ? deck.voxProgress : undefined)
  const vox: JobState =
    !canSplitVox() || entry.stems === 'error' || stems === 'error'
      ? 'done' // nothing to split here (the stems' own failure is what shows)
      : voxPart !== undefined
        ? 'processing'
        : entry.vox === KARAOKE_TAG || deck?.vox === 'ready'
          ? 'done'
          : entry.vox === 'error' || deck?.vox === 'error'
            ? 'error'
            : stems !== 'done' || voxWaiting.includes(entry.id) || !entry.vox
              ? 'queued'
              : 'done'
  return {
    bpm: measured(entry.bpm),
    key: measured(entry.key),
    stems,
    stemsProgress: part,
    vox,
    voxProgress: voxPart,
    error:
      stems === 'error'
        ? 'Stem separation failed. It is tried again the next time the app starts.'
        : vox === 'error'
          ? 'Backing vocals failed. The voice plays whole on VOCAL.'
          : undefined,
  }
}
