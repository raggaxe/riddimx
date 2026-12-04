import { DECAY_BARS, type DecayBars } from '../engine/echoloop'

/** DECAY: how many bars an echo is still heard after its button is let go. There is no endless setting. */
export function DecayKeys({
  value,
  onChange,
  className = 'cp-seg',
  keyClass,
  disabled,
  title,
}: {
  value: DecayBars
  onChange: (decay: DecayBars) => void
  className?: string
  keyClass?: string
  disabled?: boolean
  title: string
}) {
  return (
    <div className={className + ' decay-keys'} role="radiogroup" aria-label="Echo decay" title={title}>
      {DECAY_BARS.map((n) => (
        <button
          key={n}
          role="radio"
          aria-checked={value === n}
          className={[keyClass, value === n && 'on'].filter(Boolean).join(' ')}
          disabled={disabled}
          onClick={() => onChange(n)}
        >
          {n} BARS
        </button>
      ))}
    </div>
  )
}
