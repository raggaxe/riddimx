import { library, type Entry } from './library'
import { desktop } from './engine/ytremote'

export type JobState = 'queued' | 'processing' | 'done' | 'error'

export interface TrackProcessing {
  bpm: JobState
  key: JobState
  stems: JobState
  stemsProgress?: number // 0..1, while the stems are being separated
  error?: string
}

/**
 * Where a track is in the background work (BPM, key, AI stems). null: it does not apply (links, and
 * files the app can no longer reach).
 * Provisional: worked out from what the library already keeps; the engine side replaces the body.
 */
export function processingOf(entry: Entry): TrackProcessing | null {
  if (entry.kind !== 'local' || !library.reachable(entry)) return null
  if (library.unreadable(entry)) {
    return { bpm: 'error', key: 'error', stems: 'error', error: 'The file is damaged or not an audio format the app reads.' }
  }
  const { analyzing, separating, sepProgress, stemsWaiting } = library.get()
  const measured = (value: number | string | undefined): JobState =>
    value || entry.duration !== undefined ? 'done' : analyzing === entry.id ? 'processing' : 'queued'
  const stems: JobState =
    separating === entry.id
      ? 'processing'
      : stemsWaiting.includes(entry.id)
        ? 'queued'
        : entry.stems === 'error'
          ? 'error'
          : entry.stems || !desktop?.stemsSave // in the browser nothing separates: nothing to wait for
            ? 'done'
            : 'queued'
  return {
    bpm: measured(entry.bpm),
    key: measured(entry.key),
    stems,
    stemsProgress: separating === entry.id ? sepProgress : undefined,
    error: stems === 'error' ? 'Stem separation failed. It is tried again the next time the app starts.' : undefined,
  }
}
