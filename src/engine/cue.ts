import { mixer } from './mixer'
import { toast } from '../toasts'

/**
 * CUE on a sound source (Dub Box, Sampler): it goes to the headphones and off the floor ('only'), or,
 * with the +M key lit, to the headphones as well as the floor ('main').
 */
export type CueMode = 'only' | 'main'

/**
 * Opens or closes a CUE path in 15 ms. A straight ramp lands exactly on its value even on a path that
 * had nothing flowing meanwhile; an exponential approach there could let a blip through afterwards.
 */
export function gate(g: GainNode, open: boolean): void {
  const now = g.context.currentTime
  g.gain.cancelScheduledValues(now)
  g.gain.setValueAtTime(g.gain.value, now)
  g.gain.linearRampToValueAtTime(open ? 1 : 0, now + 0.015)
}

export const hasPhones = (): boolean => !!mixer.get().hpDevice

/** Headphones set up and connected? If not, says what is missing. Nothing is heard in their place. */
export function needPhones(): boolean {
  if (hasPhones()) return true
  const gone = mixer.get().missing.length > 0
  toast.warn(
    gone ? 'Headphones disconnected' : 'No headphones set up',
    gone ? 'Plug them back in to listen. Nothing was sent to the floor.' : 'Pick the headphone output in Settings › Audio to listen with CUE.',
    { key: 'cue-phones' },
  )
  return false
}

/** Calls `lost` each time the headphones go away. */
export function onPhonesLost(lost: () => void): void {
  let had = hasPhones()
  mixer.subscribe(() => {
    const has = hasPhones()
    if (had && !has) lost()
    had = has
  })
}
