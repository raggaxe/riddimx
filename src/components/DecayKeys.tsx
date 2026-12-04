import { decayBars, type DecayBars } from '../engine/echoloop'
import { Store, useStore } from '../store'

/** Which echo a DECAY control sets: each keeps its own 2× key, the same wherever that echo is shown. */
export type DecayOf = 'echo' | 'box' | 'dub'

const LS = 'vx_decay_x2'

function saved(): Record<DecayOf, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || '{}')
    return { echo: !!v.echo, box: !!v.box, dub: !!v.dub }
  } catch {
    return { echo: false, box: false, dub: false }
  }
}

class Doubles extends Store<Record<DecayOf, boolean>> {
  put(of: DecayOf, on: boolean): void {
    this.set({ ...this.state, [of]: on })
    try {
      localStorage.setItem(LS, JSON.stringify(this.state))
    } catch {
      /* not remembered */
    }
  }
}

const doubles = new Doubles(saved())

const bars = (n: number): string => n + (n === 1 ? ' BAR' : ' BARS')

/**
 * DECAY: how many bars an echo is still heard after its button is let go. Two keys, 1 BAR and 2 BARS,
 * and 2× which doubles them to 2 BARS and 4 BARS. There is no endless setting.
 */
export function DecayKeys({
  of,
  value,
  onChange,
  className = 'cp-seg',
  keyClass,
  disabled,
  title,
}: {
  of: DecayOf
  value: DecayBars
  onChange: (decay: DecayBars) => void
  className?: string
  keyClass?: string
  disabled?: boolean
  title: string
}) {
  const kept = useStore(doubles)[of]
  // 4 bars is always doubled and 1 never is; 2 can be either, and the 2× key remembers which.
  const twice = value === 4 || (value === 2 && kept)
  const base = twice ? value / 2 : value
  const pick = (n: number, x2: boolean) => {
    doubles.put(of, x2)
    onChange(decayBars(n * (x2 ? 2 : 1)))
  }
  const key = (label: string, on: boolean, press: () => void) => (
    <button key={label} aria-pressed={on} className={[keyClass, on && 'on'].filter(Boolean).join(' ')} disabled={disabled} onClick={press}>
      {label}
    </button>
  )
  return (
    <div className="decay" role="group" aria-label="Echo decay" title={title}>
      <div className={className + ' decay-keys'}>{[1, 2].map((n) => key(bars(n * (twice ? 2 : 1)), base === n, () => pick(n, twice)))}</div>
      <div className={className + ' decay-x2'}>{key('2×', twice, () => pick(base, !twice))}</div>
    </div>
  )
}
