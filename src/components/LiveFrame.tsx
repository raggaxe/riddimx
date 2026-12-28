import { useEffect, useRef, useState } from 'react'
import { mixer } from '../desk'
import { live } from '../live'
import { useStore } from '../store'

type Air = 'host' | 'both' | 'guest'
const SAYS: Record<Air, [string, string]> = {
  host: ['ON AIR', 'Your set is going out'],
  both: ['GUEST IN', 'Someone is playing with you'],
  guest: ["YOU'RE IN", 'This app now plays the host’s set'],
}
const SAY_MS = 2400
const FALL = 0.94

/** Kept out of the component: the whole app starts afresh on joining, and must not announce it twice. */
let said: Air | null = null

/**
 * On air, the whole app wears a frame: red for who hosts the set, green for the guest. Its glow follows the
 * music of the set, and coming in is said once, large, over the bottom panel (never over decks or mixer).
 */
export function LiveFrame() {
  const s = useStore(live)
  const air: Air | null = s.joined === 'on' && s.mirror ? 'guest' : s.on ? (s.guest?.connected ? 'both' : 'host') : null
  const [saying, setSaying] = useState<Air | null>(null)
  const glow = useRef<HTMLElement>(null)

  useEffect(() => {
    // A guest who leaves is not "going on air" again.
    const news = air !== null && air !== said && !(said === 'both' && air === 'host')
    said = air
    setSaying(news ? air : null)
    if (!news) return
    const t = window.setTimeout(() => setSaying(null), SAY_MS)
    return () => window.clearTimeout(t)
  }, [air])

  const on = air !== null
  useEffect(() => {
    if (!on || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const from = mixer.masterOut // the same node on the way out
    const ear = mixer.ctx.createAnalyser()
    ear.fftSize = 1024
    from.connect(ear)
    const buf = new Float32Array(1024)
    let level = 0
    let shown = -1
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      ear.getFloatTimeDomainData(buf)
      let peak = 0
      for (const v of buf) if (Math.abs(v) > peak) peak = Math.abs(v)
      level = Math.max(Math.min(1, peak), level * FALL)
      const now = Math.round((0.3 + 0.7 * level * level) * 50) / 50
      if (now !== shown && glow.current) glow.current.style.opacity = String((shown = now))
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      from.disconnect(ear)
    }
  }, [on])

  if (!air) return null
  return (
    <div className={'air ' + (air === 'guest' ? 'air-guest' : 'air-host') + (s.held ? ' held' : '')}>
      <i className="air-glow" ref={glow} aria-hidden="true" />
      <i className="air-line" aria-hidden="true" />
      <div role="status">
        {saying && (
          <p className="air-say">
            <strong>{SAYS[saying][0]}</strong>
            <span>{SAYS[saying][1]}</span>
          </p>
        )}
      </div>
    </div>
  )
}
