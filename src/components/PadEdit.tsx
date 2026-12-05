import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PAD_COLORS, PAD_NAME_MAX, padName, sampler, type Pad } from '../engine/sampler'

/**
 * The pencil of a sampler pad: its name and its colour. It floats beside the key that asked for it,
 * saves as it is changed, and closes on Enter, Esc or a press outside.
 */
export function PadEdit({ index, pad, anchor, onClose }: { index: number; pad: Pad; anchor: DOMRect; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(() => padName(pad) ?? '')
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const m = box.current!.getBoundingClientRect()
    const left = Math.max(8, Math.min(anchor.right - m.width, window.innerWidth - m.width - 8))
    const below = anchor.bottom + 4
    const top = below + m.height > window.innerHeight - 8 ? Math.max(8, anchor.top - m.height - 4) : below
    setAt({ left, top })
  }, [anchor])

  const placed = at !== null
  useEffect(() => {
    if (placed) box.current?.querySelector('input')?.select()
  }, [placed])

  useEffect(() => {
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && onClose()
    // Captured, so Esc closes this without also stopping the pads behind it.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  return createPortal(
    <div ref={box} className="padedit" role="dialog" aria-label={'Edit pad ' + (index + 1)} style={at ?? { left: -999, top: -999 }}>
      <label>
        <span>PAD {index + 1} NAME</span>
        <input
          value={text}
          maxLength={PAD_NAME_MAX}
          placeholder={pad.name ?? ''}
          onChange={(e) => {
            setText(e.target.value)
            sampler.setName(index, e.target.value)
          }}
          onKeyDown={(e) => e.key === 'Enter' && onClose()}
        />
      </label>
      <div className="padedit-colors" role="radiogroup" aria-label="Pad colour">
        {[{ id: null, label: 'No colour', value: '' }, ...PAD_COLORS].map((c) => (
          <button
            key={c.label}
            role="radio"
            aria-checked={pad.color === c.id}
            aria-label={c.label}
            title={c.label}
            className={(c.id ? '' : 'none') + (pad.color === c.id ? ' on' : '')}
            style={c.value ? { background: c.value } : undefined}
            onClick={() => sampler.setColor(index, c.id)}
          />
        ))}
      </div>
    </div>,
    document.body,
  )
}
