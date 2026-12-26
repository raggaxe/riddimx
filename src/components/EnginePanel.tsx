import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * A settings widget that opens from the key that called it (an ENGINE key, a deck's gear) and takes no
 * room while closed. Drag it by its title bar anywhere in the window (its place is remembered, per
 * panel); double-click the bar to put it back beside its key. It stays open while the rest of the app
 * is played, and closes with × or Esc.
 */
export function EnginePanel({
  anchor,
  title,
  tag,
  onClose,
  width = 560,
  id,
  children,
}: {
  anchor: HTMLElement | null
  title: string
  tag?: ReactNode
  onClose: () => void
  width?: number
  /** Where its dragged place is remembered (defaults to the title). */
  id?: string
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const key = 'vx_widget_' + (id ?? title).toLowerCase().replace(/\s+/g, '_')
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const [moved, setMoved] = useState<{ left: number; top: number } | null>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(key) || 'null')
      return v && Number.isFinite(v.left) && Number.isFinite(v.top) ? v : null
    } catch {
      return null
    }
  })
  const drag = useRef<{ dx: number; dy: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  /**
   * The panel lives inside the app, which is a size container (and, in a browser, zoomed by the global
   * scale): it is positioned in the app's own coordinates, so screen
   * points (pointer, the key's rectangle) are turned into those first.
   */
  const host = () => (document.querySelector('.app') as HTMLElement | null) ?? document.body
  const scale = () => Number(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale')) || 1
  const toLocal = (x: number, y: number) => {
    const h = host()
    const r = h.getBoundingClientRect()
    const z = scale()
    return { left: (x - r.left) / z, top: (y - r.top) / z }
  }
  /** Keeps a place (app coordinates) inside the visible part of the app; the title bar stays reachable. */
  const clampTo = (left: number, top: number) => {
    const h = host()
    const el = box.current
    const w = el?.offsetWidth ?? width
    const ht = el?.offsetHeight ?? 200
    const viewW = h.clientWidth
    const viewH = h.clientHeight
    return {
      left: Math.max(8, Math.min(viewW - w - 8, left)),
      top: Math.max(8, Math.min(viewH - Math.min(ht, 60) - 8, top)),
    }
  }

  useLayoutEffect(() => {
    const place = () => {
      const el = box.current
      if (!el) return
      if (moved) {
        return setAt(clampTo(moved.left, moved.top))
      }
      if (!anchor) return
      const a = anchor.getBoundingClientRect()
      const z = scale()
      const tl = toLocal(a.left, a.top)
      const aw = a.width / z
      const ah = a.height / z
      const w = el.offsetWidth
      const ht = el.offsetHeight
      const h = host()
      const below = tl.top + ah + 6
      const fitsBelow = below + ht <= h.clientHeight - 8
      // Its key may be half out of view (a page that scrolls): the panel is whole all the same.
      setAt(clampTo(tl.left + aw / 2 - w / 2, fitsBelow ? below : Math.min(tl.top - ht - 6, h.clientHeight - ht - 8)))
    }
    place()
    window.addEventListener('resize', place)
    // A panel that grows after it opens (content still loading) is placed again, so it stays on screen.
    const grow = new ResizeObserver(place)
    if (box.current) grow.observe(box.current)
    return () => {
      window.removeEventListener('resize', place)
      grow.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, moved])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  const remember = (v: { left: number; top: number } | null) => {
    setMoved(v)
    try {
      if (v) localStorage.setItem(key, JSON.stringify(v))
      else localStorage.removeItem(key)
    } catch {
      /* not remembered */
    }
  }

  return createPortal(
    <div
      ref={box}
      className={'engine-panel' + (dragging ? ' dragging' : '')}
      role="dialog"
      aria-label={title}
      style={{ width, left: at?.left ?? -9999, top: at?.top ?? -9999, visibility: at ? 'visible' : 'hidden' }}
    >
      <header
        className="engine-head"
        title="Drag to move · double-click to put it back by its key"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return
          const p = toLocal(e.clientX, e.clientY)
          drag.current = { dx: p.left - (at?.left ?? 0), dy: p.top - (at?.top ?? 0) }
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragging(true)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          const p = toLocal(e.clientX, e.clientY)
          setAt(clampTo(p.left - drag.current.dx, p.top - drag.current.dy))
        }}
        onPointerUp={() => {
          if (!drag.current) return
          drag.current = null
          setDragging(false)
          if (at) remember(at)
        }}
        onPointerCancel={() => {
          drag.current = null
          setDragging(false)
        }}
        onDoubleClick={(e) => {
          if (!(e.target as HTMLElement).closest('button')) remember(null)
        }}
      >
        <span className="engine-grip" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <b>{title}</b>
        {tag}
        <button className="engine-x" onClick={onClose} aria-label="Close" title="Close (Esc)">
          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <div className="engine-body">{children}</div>
    </div>,
    document.querySelector('.app') ?? document.body,
  )
}

/** The small gear that opens an engine's settings (never fires the effect itself). */
export function GearIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path
        d="M8 5.2a2.8 2.8 0 100 5.6 2.8 2.8 0 000-5.6zm6.3 3.6l-1.4.3a5 5 0 01-.5 1.2l.8 1.2-1.3 1.3-1.2-.8a5 5 0 01-1.2.5l-.3 1.4H7.4l-.3-1.4a5 5 0 01-1.2-.5l-1.2.8-1.3-1.3.8-1.2a5 5 0 01-.5-1.2l-1.4-.3V7.2l1.4-.3a5 5 0 01.5-1.2l-.8-1.2 1.3-1.3 1.2.8a5 5 0 011.2-.5l.3-1.4h1.8l.3 1.4a5 5 0 011.2.5l1.2-.8 1.3 1.3-.8 1.2a5 5 0 01.5 1.2l1.4.3z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  )
}
