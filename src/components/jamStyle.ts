import { drums, instrument } from '../deskJam'
import type { PatternId } from '../engine/drums'
import { findKit } from '../engine/drumkit'
import { findStyle } from '../engine/grooves'
import { TRACKS, type TrackId } from '../engine/instrument'
import { soundsOf } from '../engine/stylesounds'
import { PATCHES } from '../engine/synth'

/** What of a style goes into the JAM: the GROOVES and the LINES panels write through here. */
export interface StyleParts {
  /** Which drum pattern takes its steps; null: the drums keep theirs. */
  drums: PatternId | 'all' | null
  /** Its tempo and swing. */
  tempo: boolean
  /** Its drum kit, and the sounds of `tracks`. */
  kit: boolean
  sounds: boolean
  /** Its bass line, keys and lead on `tracks`. */
  lines: boolean
  tracks: TrackId[]
}

/** Puts a style into the JAM; returns what takes all of it back. */
export function applyStyle(id: string, p: StyleParts): () => void {
  const drummed = p.drums !== null && drums.applyGroove(id, p.drums, { tempo: p.tempo, kit: p.kit })
  const played = p.lines || p.sounds
  if (played) instrument.applyStyle(id, p.tracks, { lines: p.lines, sounds: p.sounds })
  return () => {
    if (drummed) drums.undoGroove()
    if (played) p.tracks.forEach((t) => instrument.undo(t))
  }
}

/** The sounds a style brings, in words: "PISEIRO", then "KEY BASS", "PISEIRO", "PISEIRO" (kit, bass, keys, lead). */
export function soundNames(id: string): { kit: string; tracks: Record<TrackId, string> } {
  const play = soundsOf(id)
  return {
    kit: findKit(findStyle(id)?.kit ?? '').label,
    tracks: Object.fromEntries(TRACKS.map((t) => [t.id, PATCHES[t.id].find((x) => x.id === play[t.id])!.label])) as Record<TrackId, string>,
  }
}
