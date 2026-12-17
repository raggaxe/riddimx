import type { ClockSource } from '../engine/clock'

/** What the JAM clock can follow: the SYNC keys of the transport and of DRUMS. */
export const SOURCES: { id: ClockSource; hint: string }[] = [
  { id: 'A', hint: 'SYNC to deck A: its tempo, and bar 1 of the JAM on the one of its bars' },
  { id: 'B', hint: 'SYNC to deck B: its tempo, and bar 1 of the JAM on the one of its bars' },
  { id: 'INT', hint: 'No SYNC: own tempo, set the BPM here' },
]
