import type { CueMode } from '../engine/cue'

/** What CUE does to the floor: ONLY takes the sound off it, + MAIN leaves it on. Always in view. */
export function CueModeKeys({ mode, onMode }: { mode: CueMode; onMode: (mode: CueMode) => void }) {
  return (
    <div className="cp-seg seg cue-mode" role="radiogroup" aria-label="CUE mode">
      <button role="radio" aria-checked={mode === 'only'} className={mode === 'only' ? 'on' : ''} onClick={() => onMode('only')} title="With CUE on: headphones only, the floor does not hear it">
        ONLY
      </button>
      <button role="radio" aria-checked={mode === 'main'} className={mode === 'main' ? 'on' : ''} onClick={() => onMode('main')} title="With CUE on: headphones, and the floor keeps hearing it">
        +MAIN
      </button>
    </div>
  )
}
