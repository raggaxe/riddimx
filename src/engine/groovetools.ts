/**
 * The DRUMS helpers that change the pattern on screen by rule (offline, the same seed gives the same
 * result): VARY, FILL, MORE and LESS.
 *
 *   anchors  the kick and the snare / rim / clap on the beats, and every accent on them: never touched
 *   weight   of a step in its beat: beat 3 · eighth off-beat 2 · sixteenth 1
 *
 * VARY moves the hats, ghost notes, PERC and SHAKER around the anchors. FILL rewrites only the last beat
 * (or two) of the pattern. MORE / LESS add or take notes, the light steps first.
 * Every function works on a copy of `steps` ([voice][step], 0 off · 1 on · 2 accent) over `length` steps.
 */

const KICK = 0,
  SNARE = 1,
  RIM = 2,
  HH = 3,
  OH = 4,
  CLAP = 5,
  PERC = 6,
  SH = 7

/** Voices VARY / MORE / LESS may change, besides ghost notes on snare and rim. */
const FREE = [HH, OH, PERC, SH]

/** mulberry32: a small seeded random source in 0..1. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const copy = (s: number[][]) => s.map((r) => r.slice())
export const weight = (i: number) => (i % 4 === 0 ? 3 : i % 2 === 0 ? 2 : 1)

/** A hit that holds the groove up: kick, snare, rim or clap on a beat, or any accent of theirs. */
export function isAnchor(s: number[][], v: number, i: number): boolean {
  if (!s[v][i]) return false
  if (v === KICK || v === SNARE || v === RIM || v === CLAP) return i % 4 === 0 || s[v][i] === 2
  return false
}

/** A note VARY, MORE and LESS may move or take: the free voices, and ghost notes on snare / rim. */
function movable(s: number[][], v: number, i: number): boolean {
  if (!s[v][i]) return false
  if (FREE.includes(v)) return true
  return (v === SNARE || v === RIM) && !isAnchor(s, v, i)
}

/** The voice that plays ghost notes in this pattern: the rim if it already plays, else the snare. */
const ghostVoice = (s: number[][], length: number) => (s[RIM].slice(0, length).some(Boolean) ? RIM : SNARE)

const busy = (s: number[][], i: number) => s[KICK][i] || s[SNARE][i] || s[RIM][i] || s[CLAP][i]

/**
 * VARY: another take on the same groove. Anchors stay; in each bar a few of the moving notes shift to a
 * neighbour step, drop, or appear (a ghost note, a sixteenth on the hat, the open hat near the bar end).
 */
export function vary(steps: number[][], length: number, seed: number): number[][] {
  const s = copy(steps)
  const r = rng(seed)
  for (let bar = 0; bar < length; bar += 16) {
    const moves = 2 + Math.floor(r() * 3) // 2–4 changes a bar
    let done = 0
    for (let tries = 0; done < moves && tries < 40; tries++) {
      const i = bar + Math.floor(r() * 16)
      const pick = r()
      if (pick < 0.35) {
        // shift a moving note one step, onto a free step of the same voice
        const v = [...FREE, SNARE, RIM].find((x) => movable(s, x, i))
        if (v === undefined) continue
        const j = bar + ((i - bar + (r() < 0.5 ? -1 : 1) + 16) % 16)
        if (s[v][j] || ((v === SNARE || v === RIM) && (weight(j) === 3 || busy(s, j))) || (v === PERC && busy(s, j))) continue
        s[v][j] = s[v][i]
        s[v][i] = 0
      } else if (pick < 0.55) {
        // a ghost note on a sixteenth with nothing else of the backbeat on it
        if (weight(i) !== 1 || busy(s, i)) continue
        s[ghostVoice(s, length)][i] = 1
      } else if (pick < 0.7) {
        // the hat: a sixteenth pickup before a beat, or one of its off-beats taken out
        const j = bar + (Math.floor(r() * 4) * 4 + 3)
        if (s[HH][j]) s[HH][j] = 0
        else if (s[HH].slice(bar, bar + 16).some(Boolean)) s[HH][j] = 1
        else continue
      } else if (pick < 0.82) {
        // the open hat moves to (or from) the last off-beat of the bar
        const j = bar + 14
        if (s[OH][j]) s[OH][j] = 0
        else {
          s[OH][j] = 1
          s[HH][j] = 0
        }
      } else {
        // a moving note drops, or PERC / SHAKER answers on an off-beat
        const v = [PERC, SH, HH].find((x) => movable(s, x, i))
        if (v !== undefined && weight(i) < 3) s[v][i] = 0
        else if (weight(i) === 2 && !s[PERC][i]) s[PERC][i] = 1
        else continue
      }
      done++
    }
  }
  return s
}

/** Fill shapes over 4 steps (the last beat): [voice, step 0–3, value]. */
const FILLS_4: [number, number, number][][] = [
  [[SNARE, 0, 1], [SNARE, 1, 1], [SNARE, 2, 1], [SNARE, 3, 2]],
  [[SNARE, 0, 2], [RIM, 1, 1], [SNARE, 2, 1], [SNARE, 3, 2]],
  [[KICK, 0, 1], [SNARE, 1, 1], [KICK, 2, 1], [SNARE, 3, 2]],
  [[RIM, 0, 1], [RIM, 1, 1], [PERC, 2, 1], [SNARE, 3, 2]],
  [[SNARE, 0, 1], [PERC, 1, 1], [SNARE, 2, 1], [PERC, 3, 2]],
  [[SNARE, 0, 2], [SNARE, 2, 1], [SNARE, 3, 1]],
  [[SNARE, 0, 1], [SNARE, 1, 1], [PERC, 2, 1], [KICK, 3, 2], [CLAP, 3, 2]],
  [[PERC, 0, 1], [PERC, 1, 1], [KICK, 2, 1], [SNARE, 3, 2]],
  [[KICK, 0, 2], [CLAP, 0, 2], [KICK, 3, 2], [SNARE, 3, 2]],
  [[SNARE, 0, 1], [KICK, 1, 1], [KICK, 2, 1], [SNARE, 3, 2]],
]
/** Over 8 steps (the last two beats): a run on the eighths that tightens into sixteenths. */
const FILLS_8: [number, number, number][][] = [
  [[SNARE, 0, 1], [SNARE, 2, 1], [SNARE, 4, 1], [SNARE, 5, 1], [SNARE, 6, 1], [SNARE, 7, 2]],
  [[KICK, 0, 1], [SNARE, 2, 1], [KICK, 4, 1], [SNARE, 5, 1], [RIM, 6, 1], [SNARE, 7, 2]],
  [[RIM, 0, 1], [RIM, 2, 1], [SNARE, 4, 1], [SNARE, 5, 1], [SNARE, 6, 2], [SNARE, 7, 2]],
  [[SNARE, 0, 1], [SNARE, 1, 1], [PERC, 2, 1], [PERC, 3, 1], [SNARE, 4, 1], [SNARE, 5, 1], [PERC, 6, 1], [KICK, 7, 2]],
  [[SNARE, 0, 2], [KICK, 1, 1], [SNARE, 3, 2], [KICK, 4, 1], [SNARE, 6, 2], [PERC, 7, 1]],
  [[SNARE, 0, 1], [PERC, 1, 1], [KICK, 2, 1], [SNARE, 3, 1], [PERC, 4, 1], [KICK, 5, 1], [SNARE, 6, 1], [CLAP, 7, 2], [KICK, 7, 2]],
  [[KICK, 0, 2], [SNARE, 0, 2], [KICK, 3, 2], [SNARE, 3, 2], [KICK, 6, 2], [SNARE, 6, 2]],
]
/** How many fills there are over one beat and over two. */
export const FILL_COUNT = { 4: FILLS_4.length, 8: FILLS_8.length } as const

/**
 * FILL: a fill over the last 4 steps (`span` 4) or 8 steps (`span` 8) of the pattern; the steps before
 * stay as they are. In the fill the hats make room and the old snare / rim / perc give way to the shape.
 */
export function fill(steps: number[][], length: number, span: 4 | 8, seed: number): number[][] {
  const s = copy(steps)
  const shapes = span === 8 ? FILLS_8 : FILLS_4
  const shape = shapes[Math.abs(seed) % shapes.length]
  const from = length - span
  for (let i = from; i < length; i++) {
    for (const v of [SNARE, RIM, HH, OH, CLAP, PERC]) s[v][i] = 0
    if (i % 4 !== 0) s[KICK][i] = 0
  }
  for (const [v, at, val] of shape) s[v][from + at] = Math.max(s[v][from + at], val)
  return s
}

/** How hard the hits of a fill are: it climbs to its last one. */
export function fillVel(steps: number[][], length: number, span: 4 | 8): number[][] {
  const from = length - span
  return steps.map((row, v) => row.map((x, i) => (x && i >= from && i < length && v !== SH ? (x === 2 ? 1 : Math.round((0.5 + (0.35 * (i - from)) / (span - 1)) * 100) / 100) : 0)))
}

/** Candidate notes MORE may add, heaviest first: [voice, step] on free steps that fit the groove. */
function additions(s: number[][], length: number): [number, number][] {
  const out: { v: number; i: number; w: number }[] = []
  const has = (v: number) => s[v].slice(0, length).some(Boolean)
  const ghost = ghostVoice(s, length)
  for (let i = 0; i < length; i++) {
    const w = weight(i)
    // hats: the off-beat eighths first, then the sixteenths, only if the hat already plays
    if (has(HH) && !s[HH][i] && !s[OH][i]) out.push({ v: HH, i, w: w === 2 ? 5 : w === 1 ? 2 : 4 })
    if (!s[SH][i] && w < 3) out.push({ v: SH, i, w: has(SH) ? 3.5 : 1.5 })
    if (!s[PERC][i] && w === 2 && !busy(s, i)) out.push({ v: PERC, i, w: 2.5 })
    if (!s[ghost][i] && w === 1 && !busy(s, i)) out.push({ v: ghost, i, w: 1 })
  }
  return out.sort((a, b) => b.w - a.w || a.i - b.i).map(({ v, i }) => [v, i])
}

/**
 * MORE: two more notes a bar, where they weigh most (hat off-beats, then shaker, perc and ghost notes).
 * `seed` breaks ties so pressing again does not always add the same steps. Null when nothing is left to add.
 */
export function more(steps: number[][], length: number, seed: number): number[][] | null {
  const s = copy(steps)
  const r = rng(seed)
  const add = additions(s, length)
  if (!add.length) return null
  const want = 2 * (length / 16)
  // the best candidates, a little shuffled among those of the same weight band
  const pool = add.slice(0, Math.max(want * 3, 6)).sort(() => r() - 0.5)
  const heavy = add.slice(0, want)
  let n = 0
  for (const [v, i] of [...heavy.filter(() => r() < 0.6), ...pool]) {
    if (n >= want) break
    if (s[v][i]) continue
    s[v][i] = 1
    n++
  }
  return n ? s : null
}

/**
 * LESS: two fewer notes a bar, the light ones first (sixteenths, ghost notes, then perc, shaker and hat
 * off-beats). Anchors never go. Null when only anchors are left.
 */
export function less(steps: number[][], length: number): number[][] | null {
  const s = copy(steps)
  const order = [SH, PERC, SNARE, RIM, OH, HH]
  const cand: { v: number; i: number; w: number }[] = []
  for (let i = 0; i < length; i++)
    for (const v of order)
      if (movable(s, v, i)) cand.push({ v, i, w: weight(i) * 10 + (s[v][i] === 2 ? 5 : 0) + order.indexOf(v) })
  if (!cand.length) return null
  cand.sort((a, b) => a.w - b.w || b.i - a.i)
  const want = 2 * (length / 16)
  cand.slice(0, want).forEach(({ v, i }) => (s[v][i] = 0))
  return s
}

/** The hits of every anchor, as "voice:step" keys: what VARY, MORE and LESS must leave exactly as it was. */
export function anchors(steps: number[][], length: number): string[] {
  const out: string[] = []
  for (let v = 0; v < steps.length; v++) for (let i = 0; i < length; i++) if (isAnchor(steps, v, i)) out.push(`${v}:${i}:${steps[v][i]}`)
  return out
}
