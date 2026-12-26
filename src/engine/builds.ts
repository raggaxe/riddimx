import { barSteps, styleBars, type Style } from './grooves'
import { weight } from './groovetools'

/**
 * The song of a style in four patterns, played like a drummer would: how hard each hit is, small changes from
 * bar to bar, and in D a build of four bars that climbs to the next part. By rule: the same style, the same result.
 *
 *   A  2 bars: the groove, and its answer        B  2 bars: the groove moving
 *   C  2 bars: the full one, with a short fill   D  4 bars: the build
 *
 * BUILD (the pattern tools) makes one from any pattern, over 1, 2 or 4 bars. How it climbs belongs to the genre:
 *   roll      the snare doubles its pace (quarters, eighths, sixteenths) and the kick drops out before the end
 *   toms      the groove holds, fills answer it and the last bar runs down the toms
 *   drumline  the block stops together on the 3-3-2, then every drum rolls (Brasil, Africa, Latin)
 *   hats      the hats get faster and faster, then the snare takes over
 */
export type BuildKind = 'roll' | 'toms' | 'drumline' | 'hats'

export interface Played {
  length: 16 | 32 | 64
  /** [voice][step]: 0 off, 1 on, 2 accent; and how hard, 0…1. */
  steps: number[][]
  vel: number[][]
}

const VOICES = 8
const KICK = 0,
  SNARE = 1,
  RIM = 2,
  HH = 3,
  OH = 4,
  CLAP = 5,
  PERC = 6,
  SH = 7

const grid = (n: number) => Array.from({ length: VOICES }, () => Array<number>(n).fill(0))
const round = (x: number) => Math.round(Math.min(1, Math.max(0.05, x)) * 100) / 100
/** A steady little unevenness, −1…1. */
const wobble = (v: number, i: number) => ((Math.imul(v * 31 + i * 17 + 7, 2654435761) >>> 0) / 4294967296) * 2 - 1

/** How hard a hit is, by the drum and where it falls: the backbeat leads, the hats breathe, ghosts whisper. */
function touch(voice: number, i: number, x: number): number {
  const w = weight(i)
  let level: number
  if (x === 2) level = voice === HH || voice === SH || voice === OH ? 0.9 : 1
  else if (voice === KICK) level = w === 3 ? 0.88 : 0.78
  else if (voice === SNARE || voice === RIM) level = w === 1 ? 0.42 : w === 2 ? 0.6 : 0.74
  else if (voice === HH || voice === SH) level = w === 3 ? 0.74 : w === 2 ? 0.6 : 0.42
  else level = w === 1 ? 0.56 : 0.7
  return round(level + wobble(voice, i) * 0.04)
}

function lay(bars: number[][][]): Played {
  const n = bars.length * 16
  const steps = grid(n)
  bars.forEach((bar, b) => bar.forEach((row, v) => row.forEach((x, i) => (steps[v][b * 16 + i] = x))))
  return { length: n as Played['length'], steps, vel: steps.map((row, v) => row.map((x, i) => (x ? touch(v, i, x) : 0))) }
}

const put = (p: Played, voice: number, i: number, vel: number) => {
  if (i < 0 || i >= p.length) return
  p.steps[voice][i] = vel >= 0.86 ? 2 : 1
  p.vel[voice][i] = round(vel)
}
const wipe = (p: Played, voices: number[], from: number, to: number) => {
  for (const v of voices) for (let i = from; i < to; i++) p.steps[v][i] = p.vel[v][i] = 0
}

/** Runs over the last beats of a bar, one letter a sixteenth: S snare, K kick, R rim, P perc, C clap, B kick + clap, A kick + snare. */
const RUNS: Record<'half' | 'bar', string[]> = {
  half: ['S.SSP.PK', 'SSPPSSPK', 'S..SP.PA', 'KSSPKPPA', 'R.RSSPPA', 'SPKSPKSA', 'S.PSS.PA', 'PPSSKKSA'],
  bar: ['S.SSS.SSP.PPKKSA', 'SSKSSKPPKPPKSSSA', 'S..SS..PP..PK.SA', 'KSSKPPKSSKPPSSSA', 'R.RRS.SSP.PPSPSA'],
}
const DRUMS: Record<string, number[]> = { S: [SNARE], K: [KICK], R: [RIM], P: [PERC], C: [CLAP], A: [KICK, SNARE], B: [KICK, CLAP] }

function run(p: Played, line: string, from: number, low: number): void {
  wipe(p, [KICK, SNARE, RIM, HH, OH, CLAP, PERC], from, from + line.length)
  ;[...line].forEach((c, k) => {
    for (const v of DRUMS[c] ?? []) put(p, v, from + k, Math.min(1, low + (1 - low) * (k / (line.length - 1)) + (k % 4 === 0 ? 0.1 : 0)))
  })
}

/** The 3-3-2 of the whole block, twice in a bar. */
const TRESILLO = [0, 3, 6, 8, 11, 14]

/** A build over `bars` bars on top of one bar of groove. `seed` picks among its ways of ending. */
export function buildUp(groove: number[][], bars: 1 | 2 | 4, kind: BuildKind, seed: number): Played {
  const p = lay(Array.from({ length: bars }, () => groove))
  const n = p.length
  const last = n - 16
  const pick = Math.abs(Math.floor(seed))
  /** 0…1 along the build. */
  const up = (i: number) => i / (n - 1)
  // The drum that answers the groove: the one the pattern already uses.
  const backbeat = groove[SNARE].some(Boolean) ? SNARE : groove[RIM].some(Boolean) ? RIM : SNARE

  if (kind === 'roll' || kind === 'hats') {
    const lead = kind === 'hats' ? HH : SNARE
    wipe(p, [HH, OH, PERC, RIM], last, n)
    if (kind === 'roll') wipe(p, [SNARE], 0, n)
    for (let i = 0; i < n; i++) {
      const left = n - i // steps to the end
      const every = left > 48 ? 4 : left > 32 ? 4 : left > 16 ? 2 : left > 8 && bars === 1 ? 2 : 1
      if (i % every === 0) put(p, lead, i, 0.3 + 0.62 * up(i) + (i % 4 === 0 ? 0.1 : 0))
      if (i % 2 === 0) put(p, SH, i, 0.25 + 0.4 * up(i))
      if (left <= 32 && left > 8 && i % 4 === 0) put(p, CLAP, i, 0.45 + 0.5 * up(i))
    }
    // The floor goes: no kick over the last two beats (four in a long build).
    wipe(p, [KICK], bars === 4 ? last : n - 8, n)
    if (kind === 'hats') {
      wipe(p, [HH], n - 8, n)
      for (let k = 0; k < 8; k++) put(p, SNARE, n - 8 + k, 0.35 + 0.08 * k)
    }
    // The end: a breath, or a last hit before the drop.
    if (pick % 3 === 0) wipe(p, [SNARE, HH, SH, CLAP], n - 2, n)
    else if (pick % 3 === 1) {
      wipe(p, [SNARE, HH, SH, CLAP], n - 4, n)
      ;[n - 4, n - 1].forEach((i) => [KICK, SNARE, CLAP].forEach((v) => put(p, v, i, 1)))
    } else [KICK, CLAP].forEach((v) => put(p, v, n - 1, 1))
    if (bars > 1) put(p, OH, last, 0.9)
  } else if (kind === 'toms') {
    for (let b = 0; b < bars - 1; b++) {
      const end = (b + 1) * 16
      // Each bar answers a little more than the one before.
      const answer = ['.P', '..PP', 'SSPP'][Math.min(2, b + (bars === 2 ? 1 : 0))]
      const from = end - answer.length
      if (answer === 'SSPP') wipe(p, [HH, OH], from, end)
      ;[...answer].forEach((c, k) => DRUMS[c]?.forEach((v) => put(p, v, from + k, 0.5 + 0.1 * k + 0.08 * b)))
    }
    if (bars === 1) run(p, RUNS.half[pick % RUNS.half.length], n - 8, 0.55)
    else run(p, RUNS.bar[pick % RUNS.bar.length], last, 0.45)
    if (bars === 4) for (let i = 32; i < 48; i += 4) put(p, OH, i + 2, 0.55 + 0.02 * (i - 32))
  } else {
    const calls = bars === 4 ? [1] : []
    for (const b of calls) {
      // The question: the block stops on the 3-3-2, the hats and the shaker carry on.
      const at = b * 16 + 8
      wipe(p, [KICK, SNARE, RIM, CLAP, PERC], at, at + 8)
      for (const k of [0, 3, 6]) [KICK, SNARE, PERC].forEach((v) => put(p, v, at + k, 0.8))
    }
    if (bars > 1) {
      // The bar before the last fills up: the small drums play every sixteenth, getting louder.
      const at = last - 16
      for (let k = 0; k < 16; k++) if (!p.steps[RIM][at + k]) put(p, RIM, at + k, 0.25 + 0.03 * k)
    }
    // The last bar: all together on the 3-3-2, then everybody rolls into the one.
    const stops = bars === 1 ? [] : TRESILLO.filter((k) => k < 8)
    const from = bars === 1 ? n - 8 : last
    wipe(p, [KICK, SNARE, RIM, HH, OH, CLAP, PERC], from, n)
    for (const k of stops) [KICK, backbeat, PERC, CLAP].forEach((v) => put(p, v, last + k, 0.95))
    const rolls = [
      [SNARE, RIM],
      [PERC, SNARE],
      [RIM, PERC],
    ][pick % 3]
    for (let k = 0; k < 8; k++) {
      put(p, rolls[0], n - 8 + k, 0.4 + 0.07 * k)
      if (k % 2 === 0 || k > 4) put(p, rolls[1], n - 8 + k, 0.35 + 0.07 * k)
    }
    ;[KICK, SNARE].forEach((v) => put(p, v, n - 2, 1))
    if (pick % 2) wipe(p, [SNARE, RIM, PERC, SH], n - 1, n)
  }
  return p
}

/** The four patterns USE writes for a style. */
export function stylePatterns(style: Style, kind: BuildKind): [Played, Played, Played, Played] {
  const [base, moving, full] = styleBars(style)
  const a = lay([base, base])
  // The answer: a ghost before the last beat and a pickup into the next bar.
  const ghost = base[SNARE].some(Boolean) ? SNARE : base[RIM].some(Boolean) ? RIM : PERC
  const free = (i: number) => !a.steps[KICK][i] && !a.steps[SNARE][i] && !a.steps[RIM][i] && !a.steps[CLAP][i]
  if (free(27)) put(a, ghost, 27, 0.34)
  if (free(31)) put(a, ghost, 31, 0.44)
  const b = lay([base, moving])
  const c = lay([full, full])
  const end = RUNS.half[(style.id.length * 5) % RUNS.half.length].slice(4)
  run(c, end, 28, 0.6)
  // Written by hand where the style has its own fill: it closes the build.
  const d = buildUp(full, 4, kind, style.id.length)
  if (style.fill) {
    const own = lay([barSteps(style.fill)])
    own.steps.forEach((row, v) => row.forEach((x, i) => ((d.steps[v][48 + i] = x), (d.vel[v][48 + i] = own.vel[v][i]))))
  }
  return [a, b, c, d]
}
