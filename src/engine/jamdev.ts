import { clock } from './clock'
import { scheduler } from './scheduler'
import { metronome } from './metronome'

// Dev only: lets the clock be driven and measured from the console until the JAM page exists.
;(window as unknown as { __jam: unknown }).__jam = { clock, scheduler, metronome }
