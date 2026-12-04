import type { KeyboardEvent, PointerEvent } from 'react'
import { sampler } from '../engine/sampler'

const activates = (e: KeyboardEvent) => e.key === 'Enter' || e.key === ' '

/** What makes a button a sampler pad: pressed and let go, by mouse, finger or keyboard (TOUCH needs both). */
export function padHold(index: number) {
  const release = () => sampler.release(index)
  return {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      sampler.press(index)
    },
    onPointerUp: release,
    onPointerCancel: release,
    onKeyDown: (e: KeyboardEvent) => {
      if (!activates(e)) return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) sampler.press(index)
    },
    onKeyUp: (e: KeyboardEvent) => {
      if (!activates(e)) return
      e.preventDefault()
      e.stopPropagation()
      release()
    },
  }
}
