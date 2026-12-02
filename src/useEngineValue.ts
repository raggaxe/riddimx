import { useSyncExternalStore } from 'react'

/** One animation-frame loop for every control that follows the audio engine; it runs only while one is on screen. */
const watchers = new Set<() => void>()
let frame = 0

function tick(): void {
  watchers.forEach((check) => check())
  frame = watchers.size ? requestAnimationFrame(tick) : 0
}

function watch(check: () => void): () => void {
  watchers.add(check)
  if (!frame) frame = requestAnimationFrame(tick)
  return () => {
    watchers.delete(check)
  }
}

/**
 * A value read from the audio engine, once a frame: for controls that automation moves on the audio
 * thread (nothing there tells React). The control is drawn again only when the value changes by 0.5%.
 */
export function useEngineValue(read: () => number): number {
  return useSyncExternalStore(watch, () => Math.round(read() * 200) / 200)
}
