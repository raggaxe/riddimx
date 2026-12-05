import { useRef, useState, type PointerEvent } from 'react'
import { PAD_GAIN, sampler } from '../engine/sampler'

/** -2.5 → "−2.5 dB", 0 → "0 dB" */
const text = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + ' dB'
/** Pixels of drag for half a dB. */
const STEP_PX = 4

/**
 * A pad's gain, in one small field: drag it up for louder and down for softer, or click and type the
 * value. Arrows nudge it by half a dB; Enter keeps what was typed, Esc forgets it.
 */
export function PadGain({ index, value }: { index: number; value: number }) {
  const [draft, setDraft] = useState<string | null>(null) // what is being typed; null: not typing
  const drag = useRef<{ y: number; from: number; moved: boolean } | null>(null)
  const forget = useRef(false)

  const set = (db: number) => sampler.setGain(index, Math.round(db * 10) / 10)

  const keep = (typed: string) => {
    const clean = typed.replace(/db/i, '').replace('−', '-').replace(',', '.').trim()
    const n = Number(clean)
    if (clean && Number.isFinite(n)) set(n)
  }

  const down = (e: PointerEvent<HTMLInputElement>) => {
    if (e.button !== 0 || draft !== null) return // already typing: the mouse selects text
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { y: e.clientY, from: value, moved: false }
  }
  const move = (e: PointerEvent<HTMLInputElement>) => {
    const d = drag.current
    if (!d) return
    const up = d.y - e.clientY
    if (!d.moved && Math.abs(up) < 3) return
    d.moved = true
    set(d.from + Math.round(up / STEP_PX) / 2)
  }
  const up = (e: PointerEvent<HTMLInputElement>) => {
    const d = drag.current
    drag.current = null
    if (d && !d.moved) {
      e.currentTarget.focus()
      e.currentTarget.select()
    }
  }

  return (
    <input
      className={'pad-gain' + (draft !== null ? ' typing' : '')}
      type="text"
      inputMode="decimal"
      spellCheck={false}
      role="spinbutton"
      aria-label={'Pad ' + (index + 1) + ' gain'}
      aria-valuemin={-PAD_GAIN}
      aria-valuemax={PAD_GAIN}
      aria-valuenow={value}
      title={"This pad's own gain. Drag up or down, or click and type (−" + PAD_GAIN + ' to +' + PAD_GAIN + ' dB)'}
      value={draft ?? text(value)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (drag.current = null)}
      onFocus={() => setDraft(text(value))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => {
        if (!forget.current && e.target.value !== text(value)) keep(e.target.value)
        forget.current = false
        setDraft(null)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') {
          forget.current = true
          e.currentTarget.blur()
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const next = Math.max(-PAD_GAIN, Math.min(PAD_GAIN, value + (e.key === 'ArrowUp' ? 0.5 : -0.5)))
          set(next)
          setDraft(text(Math.round(next * 10) / 10))
        }
      }}
    />
  )
}
