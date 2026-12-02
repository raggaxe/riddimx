import { DropsPanel } from './DropsPanel'

/**
 * Voice tab: drops and jingles made with a voice (the Mac, your mic or a track), put on the sampler
 * pads. The live microphone itself is on the MIC page of the centre, and MIC on the top bar.
 */
export function VoiceTab() {
  return (
    <div className="sp voice-tab drops-only">
      <DropsPanel />
    </div>
  )
}
