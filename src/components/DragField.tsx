import { useRef, useState, type PointerEvent } from 'react'

/** Pixels of drag for one step. */
const STEP_PX = 4

/**
 * A number in one small field: drag it up for more and down for less, or click and type the value.
 * Arrows nudge it by a step; Enter keeps what was typed, Esc forgets it.
 */
export function DragField({
  value,
  min,
  max,
  step,
  format,
  parse,
  onChange,
  label,
  title,
  className = '',
  onRelease = false,
}: {
  value: number
  min: number
  max: number
  step: number
  format: (v: number) => string
  parse: (typed: string) => number | null
  onChange: (v: number) => void
  label: string
  title: string
  className?: string
  onRelease?: boolean // a drag is only taken when let go (for changes too heavy to follow the finger)
}) {
  const [draft, setDraft] = useState<string | null>(null) // what is being typed; null: not typing
  const drag = useRef<{ y: number; from: number; to: number; moved: boolean } | null>(null)
  const [held, setHeld] = useState<number | null>(null) // the value under the finger, kept on release
  const forget = useRef(false)

  const fit = (v: number) => Math.max(min, Math.min(max, Math.round(v / step) * step))

  const down = (e: PointerEvent<HTMLInputElement>) => {
    if (e.button !== 0 || draft !== null) return // already typing: the mouse selects text
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { y: e.clientY, from: value, to: value, moved: false }
  }
  const move = (e: PointerEvent<HTMLInputElement>) => {
    const d = drag.current
    if (!d) return
    const up = d.y - e.clientY
    if (!d.moved && Math.abs(up) < 3) return
    d.moved = true
    const next = fit(d.from + Math.round(up / STEP_PX) * step)
    if (next === d.to) return
    d.to = next
    if (onRelease) setHeld(next)
    else onChange(next)
  }
  const up = (e: PointerEvent<HTMLInputElement>) => {
    const d = drag.current
    drag.current = null
    setHeld(null)
    if (!d) return
    if (d.moved) {
      if (onRelease) onChange(d.to)
    } else {
      e.currentTarget.focus()
      e.currentTarget.select()
    }
  }

  return (
    <input
      className={className + (draft !== null ? ' typing' : '')}
      type="text"
      inputMode="decimal"
      spellCheck={false}
      role="spinbutton"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      title={title}
      value={draft ?? format(held ?? value)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        drag.current = null
        setHeld(null)
      }}
      onFocus={() => setDraft(format(value))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => {
        if (!forget.current && e.target.value !== format(value)) {
          const typed = parse(e.target.value)
          if (typed !== null) onChange(Math.max(min, Math.min(max, typed)))
        }
        forget.current = false
        setDraft(null)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') {
          e.stopPropagation() // forgets the typing, without also stopping the pads
          forget.current = true
          e.currentTarget.blur()
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const next = fit(value + (e.key === 'ArrowUp' ? step : -step))
          onChange(next)
          setDraft(format(next))
        }
      }}
    />
  )
}

/** A number as it was typed, with a comma or a typographic minus; null when it is not one. */
export function typedNumber(typed: string): number | null {
  const clean = typed.replace(/db/i, '').replace('−', '-').replace(',', '.').trim()
  const n = Number(clean)
  return clean && Number.isFinite(n) ? n : null
}
