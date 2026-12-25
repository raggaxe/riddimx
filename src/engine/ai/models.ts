import { Store } from '../../store'
import { desktop } from '../ytremote'

/**
 * Whether the models that separate stems are here (the AI Stems extension puts them there). Without them the
 * stems made before, and the ones the DJ's server made, play as always: only new ones cannot be made.
 */
class AiModels extends Store<{ ready: boolean }> {
  turn(ready: boolean): void {
    if (ready !== this.state.ready) this.set({ ready })
  }
}

export const aiModels = new AiModels({ ready: false })

/** Whether a track can be separated now, in this app. */
export const canSeparate = (): boolean => !!desktop?.stemsSave && aiModels.get().ready

/** Work given up before it was done (nobody wants it now, or the models went away): not a failure. */
export class Cancelled extends Error {
  constructor() {
    super('cancelled')
    this.name = 'Cancelled'
  }
}
