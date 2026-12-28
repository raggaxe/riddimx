import type { Store } from './store'

/**
 * Faces: what the screens and the controllers talk to, in place of the engine itself.
 *
 * Normally a face passes everything straight to the engine. While this app is a guest in someone's set
 * it shows the HOST's engine instead: reading gives the host's state, and calling a method runs it in
 * the host's app. The screens cannot tell the difference, so the guest has the whole app, not a copy of
 * it. This app's own engine is never touched by any of it.
 *
 * desk.ts and deskJam.ts make the faces, each with its rule; guest.ts is the host's side; live.ts carries
 * the messages between the two.
 */

export type Path = (string | number)[]
/** One change of a store: where, and the new value. */
export type Patch = [store: string, path: Path, value: unknown]
type State = Record<string, unknown>
type Fn = (...args: any[]) => unknown

export interface Rule<T = any> {
  /** What a guest may run in the host's app. Anything not named anywhere in the rule stays with the host. */
  calls?: string[]
  /** The same, for methods that answer later (a promise). */
  later?: string[]
  /** What a call says back at once here, for the ones whose answer is used. */
  gives?: Record<string, unknown>
  /** Runs in this app's own engine, guest or not (true: whatever the rule does not name). */
  local?: string[] | true
  /** Worked out here from the host's state. */
  pure?: string[]
  /** Values only the engine knows, measured in the host's app: the argument lists to ask it with ([[]] for none, or a getter). */
  reads?: Record<string, unknown[][]>
  /** Those of them that run on by themselves between two messages (a playhead). */
  run?: string[]
  /** Sound the screens only measure (level meters). */
  nodes?: (target: T) => Record<string, AudioNode>
  /** Only these fields are the host's; the rest stays this app's. */
  keys?: string[]
  /** These fields stay this app's. */
  own?: string[]
  /** Fields too heavy to go with the rest: sent on their own (guest.ts). */
  heavy?: string[]
  /** What a call will change, so the control under the hand moves at once and does not wait for the host. */
  hint?: Record<string, (state: any, ...args: any[]) => [Path, unknown][]>
  /** Steps that add up (a jog): one message a frame with their sum. */
  sum?: string[]
  /** Its own way of doing it as a guest. */
  as?: Record<string, unknown>
  /** The deck it is, when the host gives only one. */
  deck?: 'A' | 'B'
}

interface Face {
  target: any
  rule: Rule
  /** The host's state as told, and as shown (with our own moves still on their way). */
  base: State | null
  view: State | null
  over: Map<string, { path: Path; value: unknown; until: number }>
  timer: number
  listeners: Set<() => void>
}
export const faces = new Map<string, Face>()
const real = new WeakMap<object, object>()
const nameOf = new WeakMap<object, string>()

/** The engine behind a face (anything else comes back as it is). */
export const unwrap = <T>(x: T): T => ((typeof x === 'object' && x !== null && real.get(x)) || x) as T

/** How long a control keeps what the hand gave it before the host's word counts again. */
const HOLD = 450

export const guest = {
  on: false,
  may: 'ALL' as 'A' | 'B' | 'ALL',
  /** Set by live.ts. */
  send: (_message: object): void => undefined,
  /** The same, with files among the arguments. */
  sendFiles: (_message: object, _files: File[]): void => undefined,
  refused: (_what: string): void => undefined,
  /** The host's master as it is heard here, for the meters. */
  master: null as AudioNode | null,
  ctx: null as AudioContext | null,
}
export const mine = (d: 'A' | 'B'): boolean => guest.may === 'ALL' || guest.may === d

// ───────────────────────── readings and levels ─────────────────────────

const readings = new Map<string, { v: unknown; at: number; speed: number }>()
export const readKey = (store: string, name: string, args: readonly unknown[]): string => store + '.' + name + '(' + args.join() + ')'

export function reading(key: string, runs = false): unknown {
  const r = readings.get(key)
  if (!r) return null
  if (!runs || typeof r.v !== 'number') return r.v
  return r.v + r.speed * Math.min(0.25, (performance.now() - r.at) / 1000)
}

export function takeReadings(now: Record<string, unknown>): void {
  const at = performance.now()
  for (const [key, v] of Object.entries(now)) {
    if (key.startsWith('~')) {
      const node = levels.get(key.slice(1))
      if (node) node.offset.value = Number(v) || 0
      continue
    }
    const was = readings.get(key)
    let speed = 0
    if (typeof v === 'number' && typeof was?.v === 'number') {
      const passed = (at - was.at) / 1000
      speed = passed > 0 && passed < 0.4 && v >= was.v ? (v - was.v) / passed : v < was.v ? was.speed : 0
    }
    readings.set(key, { v, at, speed })
  }
}

/** A level of the host's as a sound nobody hears: a meter reads it like any other. */
const levels = new Map<string, ConstantSourceNode>()
const pairs = new Map<string, AudioNode>()
export function level(key: string): AudioNode {
  let both = pairs.get(key)
  if (!both) {
    const ctx = guest.ctx!
    const node = new ConstantSourceNode(ctx, { offset: 0 })
    both = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
    node.connect(both, 0, 0)
    node.connect(both, 0, 1)
    node.start()
    levels.set(key, node)
    pairs.set(key, both)
  }
  return both
}

// ───────────────────────── the host's state ─────────────────────────

function put(at: any, [key, ...rest]: Path, value: unknown, create = false): any {
  if (key === undefined) return value
  if (at === null || typeof at !== 'object' || (!create && !Object.hasOwn(at, key))) return at // not there: the two apps differ
  const copy = Array.isArray(at) ? [...at] : { ...at }
  copy[key] = rest.length ? put(at[key], rest, value, create) : value
  return copy
}

function show(f: Face): void {
  const now = performance.now()
  let next = f.base
  let soonest = Infinity
  for (const [key, o] of f.over) {
    if (o.until <= now) f.over.delete(key)
    else {
      next = put(next, o.path, o.value)
      soonest = Math.min(soonest, o.until)
    }
  }
  window.clearTimeout(f.timer)
  if (soonest < Infinity) f.timer = window.setTimeout(() => show(f), soonest - now + 5)
  const own = f.target.get() as State
  if (next && f.rule.keys) next = { ...own, ...Object.fromEntries(f.rule.keys.map((k) => [k, next![k]])) }
  if (next && f.rule.own) next = { ...next, ...Object.fromEntries(f.rule.own.map((k) => [k, own[k]])) }
  f.view = next
  if (guest.on) f.listeners.forEach((fn) => fn())
}

/** States of stores this app has not loaded yet (a JAM opened later). */
const early = new Map<string, State>()

export function takeState(store: string, state: State): void {
  const f = faces.get(store)
  if (!f) return void early.set(store, state)
  f.base = state
  show(f)
}

export function takePatches(patches: Patch[]): void {
  const moved = new Set<Face>()
  for (const [store, path, value] of patches) {
    const f = faces.get(store)
    if (!f?.base) {
      const e = early.get(store)
      if (e) early.set(store, put(e, path, value, true))
      continue
    }
    f.base = put(f.base, path, value, true)
    moved.add(f)
  }
  moved.forEach(show)
}

/** The host's set is on this screen from now on, or no longer. */
export function setGuest(on: boolean): void {
  if (!on) {
    readings.clear()
    early.clear()
    waiting.forEach((w) => w(undefined))
    waiting.clear()
    levels.forEach((n) => (n.offset.value = 0))
    for (const f of faces.values()) {
      window.clearTimeout(f.timer)
      f.base = f.view = null
      f.over.clear()
    }
  }
  guest.on = on
  for (const f of faces.values()) f.listeners.forEach((fn) => fn())
}

// ───────────────────────── calls ─────────────────────────

let turn = 0
const waiting = new Map<number, (v: unknown) => void>()
export function answer(n: number, v: unknown): void {
  waiting.get(n)?.(v)
  waiting.delete(n)
}

const line = new Map<string, { s: string; m: string; a: unknown[] }>()
let frame = 0
/** Everything still waiting for the frame goes now, so the order the hand gave is kept. */
export function flushCalls(): void {
  cancelAnimationFrame(frame)
  frame = 0
  for (const c of line.values()) guest.send({ t: 'c', ...c })
  line.clear()
}

function call(store: string, f: Face, m: string, args: unknown[]): unknown {
  const { rule } = f
  if (rule.deck ? !mine(rule.deck) : guest.may !== 'ALL') {
    guest.refused(rule.deck ? 'The host is on deck ' + rule.deck : 'The host gave you deck ' + guest.may + ' only')
    return rule.later?.includes(m) ? Promise.resolve(undefined) : rule.gives?.[m]
  }
  const files: File[] = []
  const a = args.map((x) => {
    if (x instanceof File) return { $f: files.push(x) - 1 }
    const name = typeof x === 'object' && x !== null ? nameOf.get(unwrap(x)) : undefined
    return name ? { $: name } : x
  })
  const hint = rule.hint?.[m]
  if (hint && f.view) {
    for (const [path, value] of hint(f.view, ...args)) f.over.set(path.join('/'), { path, value, until: performance.now() + HOLD })
    show(f)
  }
  if (rule.sum?.includes(m) || (hint && /^(set|update)/.test(m))) {
    // A hand on a control: the latest value once a frame.
    const last = a.at(-1)
    const fields = last && typeof last === 'object' ? Object.keys(last).join() : ''
    const key = [store, m, ...a.slice(0, -1), fields].join('/')
    const had = line.get(key)
    if (rule.sum?.includes(m)) a[0] = Number(a[0]) + Number(had?.a[0] ?? 0)
    line.set(key, { s: store, m, a })
    frame ||= requestAnimationFrame(flushCalls)
    return rule.gives?.[m]
  }
  flushCalls()
  const later = rule.later?.includes(m)
  const n = later ? ++turn : undefined
  const message = { t: 'c', s: store, m, a, n }
  if (files.length) guest.sendFiles(message, files)
  else guest.send(message)
  if (!later) return rule.gives?.[m]
  return new Promise((done) => {
    waiting.set(n!, done)
    window.setTimeout(() => answer(n!, undefined), files.length ? 120000 : 20000)
  })
}

// ───────────────────────── the face ─────────────────────────

export function face<T extends Store<any>>(name: string, target: T, rule: Rule<T>): T {
  const f: Face = { target, rule, base: early.get(name) ?? null, view: null, over: new Map(), timer: 0, listeners: new Set() }
  early.delete(name)
  faces.set(name, f)
  nameOf.set(target, name)
  if (rule.keys || rule.own) target.subscribe(() => guest.on && show(f))

  // What the screens hold on to: the same function every time it is asked for.
  const here = new Map<PropertyKey, { from: Fn; fn: Fn }>()
  const there = new Map<string, unknown>()
  const get = () => (guest.on && f.view) || target.get()
  const subscribe = (fn: () => void) => {
    const off = target.subscribe(() => !guest.on && fn())
    f.listeners.add(fn)
    return () => {
      off()
      f.listeners.delete(fn)
    }
  }
  /** The engine's own methods over the host's state. */
  const ghost = Object.create(target, { state: { get } })

  const own = (k: PropertyKey): unknown => {
    const v = Reflect.get(target, k, target)
    if (typeof v !== 'function') return v
    let h = here.get(k)
    if (h?.from !== (v as unknown as Fn)) here.set(k, (h = { from: v as unknown as Fn, fn: (...args) => (v as unknown as Fn).apply(target, args.map(unwrap)) }))
    return h!.fn
  }

  const hosts = (k: string): unknown => {
    const has = there.get(k)
    if (has !== undefined) return has
    const keep = <V>(v: V): V => {
      there.set(k, v)
      return v
    }
    if (rule.as && k in rule.as) return rule.as[k]
    if (rule.local !== true && rule.local?.includes(k)) return own(k)
    const isFn = !(k in Object.prototype) && typeof descriptor(target, k)?.value === 'function'
    if (rule.reads && k in rule.reads) {
      const runs = !!rule.run?.includes(k)
      return isFn ? keep((...args: unknown[]) => reading(readKey(name, k, args), runs)) : reading(readKey(name, k, []), runs)
    }
    if (rule.nodes && !isFn && k in rule.nodes(target)) return level(name + '.' + k)
    if (rule.calls?.includes(k) || rule.later?.includes(k)) return keep((...args: unknown[]) => call(name, f, k, args))
    if (rule.pure?.includes(k)) return isFn ? keep((...args: unknown[]) => ghost[k](...args)) : ghost[k]
    if (!isFn || rule.local === true) return own(k)
    return keep(() => {
      guest.refused('That one stays with the host')
      return rule.gives?.[k]
    })
  }

  const proxy = new Proxy(target, {
    get(_, k) {
      if (k === 'get') return get
      if (k === 'subscribe') return subscribe
      if (!guest.on || typeof k !== 'string') return own(k)
      if (f.view) return hosts(k)
      // The host's app does not have this part (an extension it did not install).
      return rule.calls?.includes(k) || rule.later?.includes(k) ? () => guest.refused("The host's app does not have this part") : own(k)
    },
    set: (_, k, v) => Reflect.set(target, k, v, target),
  })
  real.set(proxy, target)
  if (f.base) show(f)
  return proxy
}

function descriptor(o: object, k: string): PropertyDescriptor | undefined {
  for (let p: object | null = o; p; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, k)
    if (d) return d
  }
}
