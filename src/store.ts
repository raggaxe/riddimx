import { useSyncExternalStore } from 'react'

/** Minimal observable state container; engine classes extend it so React and MIDI share one source of truth. */
export class Store<T> {
  protected state: T
  private listeners = new Set<() => void>()

  constructor(initial: T) {
    this.state = initial
  }

  get = (): T => this.state

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  protected set(patch: Partial<T>): void {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((fn) => fn())
  }
}

/**
 * React hears of a change at most once a frame, however many there were: a fader on a controller sends
 * hundreds of messages a second, and drawing the interface for each one kept the next ones waiting.
 * What the hand does on the page itself (typing, a click) is drawn at once: a text field needs it.
 * Only the drawing waits. The engine, the lights and everything on `subscribe` follow every change.
 */
const due = new Set<() => void>()
let frame = 0
let late = 0

function drawDue(): void {
  cancelAnimationFrame(frame)
  window.clearTimeout(late)
  frame = late = 0
  const now = [...due]
  due.clear()
  for (const fn of now) fn()
}

const STREAMS = /^(pointer|mouse|touch)move$|^(wheel|scroll)$/

function onPage(): boolean {
  const e = window.event
  if (!e || STREAMS.test(e.type)) return false
  return e instanceof UIEvent || e.type === 'input' || e.type === 'change' || e.type === 'submit'
}

const watchers = new WeakMap<Store<any>, (fn: () => void) => () => void>()

function watch(store: Store<any>): (fn: () => void) => () => void {
  let subscribe = watchers.get(store)
  if (!subscribe) {
    subscribe = (fn) => {
      const off = store.subscribe(() => {
        if (onPage()) {
          due.delete(fn)
          return fn()
        }
        due.add(fn)
        if (frame) return
        frame = requestAnimationFrame(drawDue)
        late = window.setTimeout(drawDue, 100) // no frames while the window is minimised
      })
      return () => {
        off()
        due.delete(fn)
      }
    }
    watchers.set(store, subscribe)
  }
  return subscribe
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(watch(store), store.get)
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
