import type { CueMode } from '../engine/cue'

/**
 * +M, the small key beside a source's CUE (Sampler, Dub Box). Off, CUE takes the sound off the floor
 * into the headphones; lit, the floor (master) keeps hearing it too. It can be set with CUE off.
 */
export function CuePlus({ cue, mode, onMode }: { cue: boolean; mode: CueMode; onMode: (mode: CueMode) => void }) {
  const plus = mode === 'main'
  return (
    <button
      className={'cue-plus' + (plus ? ' on' : '') + (cue ? '' : ' idle')}
      aria-pressed={plus}
      aria-label="CUE plus master"
      onClick={() => onMode(plus ? 'only' : 'main')}
      title={plus ? '+M lit: with CUE on, headphones and the floor. Press for headphones only' : '+M dark: with CUE on, headphones only. Press to keep it on the floor too'}
    >
      +M
    </button>
  )
}
