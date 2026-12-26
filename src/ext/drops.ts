import type { ExtensionCode } from '../extensions'
import { MicTake } from '../engine/drops'
import { VoiceTab } from '../components/VoiceTab'

/**
 * The Drops tab, where drops are made. The bank of drops kept (mydrops.ts), the DROP key and the pads are
 * the core's: drops already made play without it.
 */
export const code: ExtensionCode = {
  pages: { voice: VoiceTab },
  busy: () => (MicTake.live ? 'Your voice is being recorded. Stop it first.' : null),
}
