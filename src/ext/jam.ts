import { hooks, type ExtensionCode } from '../extensions'
import { audioIn } from '../engine/audioin'
import { clock } from '../engine/clock'
import { drums } from '../engine/drums'
import { instrument } from '../engine/instrument'
import { jam } from '../engine/jam'
import { looper } from '../engine/looper'
import { metronome } from '../engine/metronome'
import { sink } from '../deskJam'
import { JamEditor } from '../components/JamEditor'
import { JamPage } from '../components/JamPage'

// JAM clock test hook (dev only): window.__jam = { clock, scheduler, metronome }.
if (import.meta.env.DEV) void import('../engine/jamdev')

/** PANIC: every module silent, the clock stopped. */
function panic(): void {
  metronome.panic()
  jam.panic()
  clock.stop()
  drums.panic()
  instrument.panic()
  audioIn.panic()
  looper.panic()
}

/** The JAM: drums, instruments, looper and an instrument input, on a clock that follows the decks. */
export const code: ExtensionCode = {
  pages: { jam: JamPage, roll: JamEditor },
  start() {
    hooks.panic.add(panic)
    hooks.sink = sink
    jam.routeVoice(true)
  },
  stop() {
    clock.stop() // it may be waiting for a deck's next one
    instrument.sink.allOff?.()
    hooks.sink = null
    hooks.panic.delete(panic)
    jam.routeVoice(false)
  },
  busy() {
    if (clock.get().playing) return 'The JAM is playing. Stop it first.'
    if (looper.get().slots.some((s) => s.mode !== 'empty' && s.mode !== 'stopped')) return 'A loop is running. Stop it first.'
    if (audioIn.get().on) return 'AUDIO IN is open. Close INPUT first.'
    return null
  },
}
