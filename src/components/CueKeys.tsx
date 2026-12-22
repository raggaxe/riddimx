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

const phones = (
  <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
    <path d="M3 12V8a5 5 0 0110 0v4M3 10h2v4H3zM11 10h2v4h-2z" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
)

/**
 * CUE with its +M: the one pair every screen uses (DUB page, Dub Box, Sampler). CUE says its mode by
 * colour (white: headphones only; red with +M). Without `onMode`, CUE alone: the small version.
 */
export function CuePair({
  on,
  mode,
  onToggle,
  onMode,
  title,
  disabled,
  className,
}: {
  on: boolean
  mode: CueMode
  onToggle: () => void
  onMode?: (mode: CueMode) => void
  title: string
  disabled?: boolean
  className?: string
}) {
  return (
    <span className={'cue-pair cue-std' + (className ? ' ' + className : '')}>
      <button className={'cue-key lit-plain' + (mode === 'main' && onMode ? ' plus' : '') + (on ? ' on' : '')} aria-pressed={on} disabled={disabled} onClick={onToggle} title={title}>
        {phones}
        CUE
      </button>
      {onMode && <CuePlus cue={on} mode={mode} onMode={onMode} />}
    </span>
  )
}
