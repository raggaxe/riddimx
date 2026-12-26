import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface RowMenuItem {
  label: string
  run: () => void
  disabled?: boolean
  danger?: boolean
  /** Asked on a second press before it runs (what is about to be lost). */
  confirm?: string
  hint?: string
  icon?: React.ReactNode
}

/**
 * The ⋮ menu of a row in a sound list. It floats over the page (a scrolling list never clips it),
 * opens beside the key that asked for it, and closes on a press outside or Esc.
 */
export function RowMenu({ anchor, items, onClose }: { anchor: DOMRect; items: RowMenuItem[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [asking, setAsking] = useState<number | null>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const m = box.current!.getBoundingClientRect()
    const left = Math.max(8, Math.min(anchor.right - m.width, window.innerWidth - m.width - 8))
    const below = anchor.bottom + 4
    const top = below + m.height > window.innerHeight - 8 ? Math.max(8, anchor.top - m.height - 4) : below
    setAt({ left, top })
  }, [anchor, asking])

  useEffect(() => {
    box.current?.querySelector('button')?.focus()
  }, [])

  useEffect(() => {
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && onClose()
    // Captured, so Esc closes the menu without also stopping the pads behind it.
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

  const iconed = items.some((x) => x.icon)
  return createPortal(
    <div ref={box} className={'rowmenu' + (items.length > 18 ? ' long' : '')} role="menu" style={at ?? { left: -999, top: -999 }}>
      {items.map((item, i) => (
        <button
          key={item.label}
          role="menuitem"
          className={(item.danger ? 'danger' : '') + (asking === i ? ' asking' : '')}
          disabled={item.disabled}
          title={item.hint}
          onClick={() => {
            if (item.confirm && asking !== i) return setAsking(i)
            onClose()
            item.run()
          }}
        >
          {item.icon ?? (iconed && <i className="rowmenu-gap" aria-hidden="true" />)}
          {asking === i ? item.confirm : item.label}
        </button>
      ))}
    </div>,
    document.body,
  )
}
