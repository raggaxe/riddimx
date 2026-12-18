import { decks, type Deck } from './deck'
import { GENRES, barSteps, type Style } from './grooves'
import { detectBeatAnchor, detectDownbeat } from './analyze'

/**
 * FROM DECK: reads the drums of the track on a deck, on its beat grid, into DRUMS steps.
 *
 *   audio   the deck's drums stem (Demucs) when separated, else the whole mix (worse: bass and
 *           guitar leak into the bands)
 *   bars    1, 2 or 4, from the head of the bar playing now (or under the playhead, stopped)
 *   bands   low (<100 Hz) KICK · middle (1.5–3 kHz) SNARE or RIM · high (>7 kHz) CL HAT or OP HAT
 *   onsets  per band, the rise of the loudness envelope (square root of the RMS) near each sixteenth of the grid; strong enough
 *           (against the strongest of the band, `sens`) = a hit, very strong = an accent
 *   which   a middle hit that dies fast is a RIM, else a SNARE; a high hit that rings is an OP HAT
 *
 * COPY uses the steps as read; COMPLEMENT plays only what the track leaves out (PERC and SHAKER in its
 * holes, never on its kick); MATCH finds the styles of the GROOVES menu closest to what was read.
 */

const KICK = 0,
  SNARE = 1,
  RIM = 2,
  HH = 3,
  OH = 4,
  CLAP = 5,
  PERC = 6,
  SH = 7
const RATE = 22050
const HOP = 256 // ≈ 11.6 ms frames
const MAX_STEPS = 64

export type ReadBars = 1 | 2 | 4
export const READ_BARS: ReadBars[] = [1, 2, 4]
export const SENS_DEFAULT = 0.35
/**
 * The bands, the onset curve and the thresholds, tuned on all GROOVES styles played by both DRUMS kits
 * (and with a bass line, for the whole-mix reading); results in docs/PLANO-GROOVES.md §4b.
 */
export const TUNE = {
  low: [['highpass', 30], ['lowpass', 100], ['lowpass', 100]] as [BiquadFilterType, number][],
  mid: [['highpass', 1500], ['highpass', 1500], ['lowpass', 3000], ['lowpass', 3000]] as [BiquadFilterType, number][],
  high: [['highpass', 7000], ['highpass', 7000]] as [BiquadFilterType, number][],
  /** Loudness curve before the rise is taken: 0 = log, else the power (0.5 = square root). */
  curve: 0.5,
  /** Per band (low, middle, high): SENS times this is the strength a hit needs. */
  need: [1, 1.6, 1],
  /** The same, reading the whole mix (no drums stem): the bass guitar sits in the kick's band. */
  needMix: [1.6, 1.6, 1],
  /** A middle hit with less than `rim` of its level left after `rimMs` is a RIM (short), else a SNARE. */
  rim: 0.1,
  rimMs: 50,
  /** The heard tempo must beat the grid's by this much before READ doubts the grid. */
  gridDoubt: 1.7,
  /** gridShift: how far off the grid (in beats) the music may fall before it says so: half a sixteenth. */
  phaseDoubt: 0.125,
}

export interface DrumRead {
  /** [voice][64]: 0 off · 1 hit · 2 accent, over `length` steps. */
  steps: number[][]
  length: 16 | 32 | 64
  /** Read from the separated drums (true) or the whole mix (false). */
  fromStems: boolean
  /** Hits found per band, for the panel to say what it heard. */
  found: { kick: number; snare: number; hats: number }
  /** Per band (low, middle, high) and step: the onset strength against the band's strongest, 0..1. */
  levels: number[][]
}

/** Why a deck cannot be read now, or null when it can. */
export function cannotRead(deckId: 'A' | 'B'): string | null {
  const deck = deckById(deckId)
  const s = deck.get()
  if (s.kind !== 'local' || !deck.clipSource('full')) return `Deck ${deckId} has no file loaded (YouTube and Spotify give no audio to read)`
  if (!s.bpm || s.anchor === null) return `Deck ${deckId} has no beat grid yet: wait for the BPM, or TAP it`
  return null
}

export const deckById = (id: 'A' | 'B'): Deck => (id === 'A' ? decks[0] : decks[1])

/** The loudness envelope of one band (log-compressed RMS per frame) and its rise (onset novelty). */
function envelope(x: Float32Array): { env: Float32Array; rise: Float32Array } {
  const n = Math.floor(x.length / HOP)
  const env = new Float32Array(n)
  for (let f = 0; f < n; f++) {
    let e = 0
    const a = f * HOP
    for (let i = a; i < a + HOP; i++) e += x[i] * x[i]
    env[f] = Math.sqrt(e / HOP)
  }
  const rise = new Float32Array(n)
  for (let f = 1; f < n; f++) {
    const k = (x: number) => (TUNE.curve ? Math.pow(x, TUNE.curve) : Math.log1p(100 * x))
    const c = k(env[f])
    const p = k(env[f - 1])
    const q = f > 1 ? k(env[f - 2]) : p
    rise[f] = Math.max(0, c - p) + 0.5 * Math.max(0, p - q) // a rise over one or two frames
  }
  return { env, rise }
}

/** The three bands of a piece of audio, mono at RATE: [low, middle, high]. */
async function bands(src: AudioBuffer, from: number, seconds: number): Promise<Float32Array[]> {
  const length = Math.ceil(seconds * RATE)
  const ctx = new OfflineAudioContext({ numberOfChannels: 3, length, sampleRate: RATE })
  ctx.destination.channelCount = 3
  ctx.destination.channelCountMode = 'explicit'
  ctx.destination.channelInterpretation = 'discrete'
  const node = new AudioBufferSourceNode(ctx, { buffer: src })
  const mono = new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
  node.connect(mono)
  const merge = new ChannelMergerNode(ctx, { numberOfInputs: 3 })
  const chain = (filters: [BiquadFilterType, number][], to: number) => {
    let at: AudioNode = mono
    for (const [type, frequency] of filters) {
      const f = new BiquadFilterNode(ctx, { type, frequency, Q: Math.SQRT1_2 })
      at.connect(f)
      at = f
    }
    at.connect(merge, 0, to)
  }
  chain(TUNE.low, 0)
  chain(TUNE.mid, 1)
  chain(TUNE.high, 2)
  merge.connect(ctx.destination)
  node.start(0, Math.max(0, from), seconds)
  const out = await ctx.startRendering()
  return [0, 1, 2].map((c) => out.getChannelData(c))
}

/**
 * The grid of a deck does not fit its music: a wrong tempo (`heard`, the tempo it seems to have
 * instead), or, with `shift`, the right tempo but its beats off the music here (seconds the music is
 * late on the grid; negative: early). Live recordings drift, so a grid can fit at the start and not later.
 */
export class GridDoubt extends Error {
  constructor(
    readonly deckBpm: number,
    readonly heard: number,
    readonly shift = 0,
  ) {
    const ms = Math.round(Math.abs(shift) * 1000)
    super(
      shift
        ? `Here the beat falls ${ms} ms ${shift > 0 ? 'after' : 'before'} the grid of the deck (the tempo drifts in this track): move the grid here, or read anyway`
        : `The grid says ${Math.round(deckBpm * 10) / 10} BPM but the music sounds like ${Math.round(heard * 10) / 10} BPM: fix the BPM on the deck (TAP), or read anyway`,
    )
  }
}

/** Channel 0 of `secs` seconds of a buffer from `from`, as the beat finder reads it. */
function excerpt(src: AudioBuffer, from: number, secs: number): AudioBuffer {
  const a = Math.floor(from * src.sampleRate)
  const n = Math.min(src.length - a, Math.floor(secs * src.sampleRate))
  const out = new AudioBuffer({ length: n, numberOfChannels: 1, sampleRate: src.sampleRate })
  out.copyToChannel(src.getChannelData(0).slice(a, a + n), 0)
  return out
}

/**
 * Where the beats fall around `at` against a deck's grid (`bpm`, a beat at `anchor`): the same beat
 * finder that made the grid, run again on two stretches of the music near the playhead. Seconds the
 * music is late on the grid (negative: early), when both stretches say it is off by more than
 * TUNE.phaseDoubt of a beat (and less than 0.4), the same way; null when the grid fits, or the two do not agree.
 * Calibrated on the 45 GROOVES styles (100 s each, humanized ±8 ms): no false alarm in 135 checks of a
 * right grid; a grid 0.2% off is caught about a minute from where it was set, 0.5% off sooner.
 */
export function gridShift(src: AudioBuffer, at: number, bpm: number, anchor: number): number | null {
  const beat = 60 / bpm
  const secs = 25
  if (src.duration < secs + 5) return null
  const wrap = (x: number) => {
    const y = (((x % beat) + beat) % beat)
    return y > beat / 2 ? y - beat : y
  }
  const [a, b] = [at - 20, at - 5].map((t) => {
    const from = Math.max(0, Math.min(src.duration - secs, t))
    return wrap(from + detectBeatAnchor(excerpt(src, from, secs), bpm) - anchor)
  })
  const off = beat * TUNE.phaseDoubt
  // near half a beat it may be the off-beat that the finder took for the beat: not said
  const far = beat * 0.4
  if ([a, b].some((x) => Math.abs(x) < off || Math.abs(x) > far) || Math.sign(a) !== Math.sign(b) || Math.abs(a - b) > beat / 4) return null
  return (a + b) / 2
}

/**
 * The tempo the music around `at` seems to have (autocorrelation of its onsets over ~20 s, 60–180 BPM),
 * with how strongly it beats the deck's own `bpm` (and its double and half). Null when it agrees.
 */
export async function heardTempo(src: AudioBuffer, at: number, bpm: number): Promise<number | null> {
  const rate = 11025
  const secs = Math.min(20, src.duration)
  const from = Math.max(0, Math.min(src.duration - secs, at - secs / 2))
  const ctx = new OfflineAudioContext(1, Math.ceil(secs * rate), rate)
  const node = new AudioBufferSourceNode(ctx, { buffer: src })
  node.connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 150 })).connect(ctx.destination)
  node.start(0, from, secs)
  const x = (await ctx.startRendering()).getChannelData(0)
  const hop = 64
  const n = Math.floor(x.length / hop)
  const nov = new Float32Array(n)
  let prev = 0
  for (let f = 0; f < n; f++) {
    let e = 0
    for (let i = f * hop; i < f * hop + hop; i++) e += x[i] * x[i]
    const c = Math.log1p(1000 * Math.sqrt(e / hop))
    nov[f] = f ? Math.max(0, c - prev) : 0
    prev = c
  }
  const fps = rate / hop
  const score = (b: number) => {
    const lag = (60 / b) * fps
    let sum = 0,
      count = 0
    for (let f = 0; f + lag + 1 < n; f++) {
      const l = Math.floor(f + lag),
        w = f + lag - l
      sum += nov[f] * (nov[l] * (1 - w) + nov[l + 1] * w)
      count++
    }
    return count ? sum / count : 0
  }
  let best = 0,
    bestBpm = bpm
  for (let b = 60; b <= 180; b += 0.5) {
    const v = score(b)
    if (v > best) (best = v), (bestBpm = b)
  }
  // finer, around the best
  for (let b = bestBpm - 0.5; b <= bestBpm + 0.5; b += 0.05) {
    const v = score(b)
    if (v > best) (best = v), (bestBpm = Math.round(b * 100) / 100)
  }
  const mine = Math.max(...[bpm, bpm * 2, bpm / 2].filter((b) => b >= 50 && b <= 200).map(score))
  const near = [1, 2, 0.5].some((k) => Math.abs(bestBpm / (bpm * k) - 1) < 0.03)
  lastTempoMargin = mine ? best / mine : Infinity
  return !near && best > TUNE.gridDoubt * mine ? bestBpm : null
}
/** For tuning: how much the heard tempo beat the deck's on the last check. */
export let lastTempoMargin = 0

/**
 * Before a reading: throws a GridDoubt when the deck's grid does not fit its music (unless `force`). With
 * `tempo`, the deck first takes that tempo and a beat grid found for it (the BPM it remembers for the
 * track, too); with `shift`, its grid moves by that much.
 */
export async function settleGrid(deckId: 'A' | 'B', force = false, tempo?: number, shift?: number): Promise<void> {
  const deck = deckById(deckId)
  const s = deck.get()
  const full = deck.clipSource('full')!
  if (tempo) {
    const anchor = detectBeatAnchor(full, tempo)
    deck.setGrid(tempo, anchor, detectDownbeat(full, tempo, anchor) ?? anchor)
  } else if (shift) deck.shiftGrid(shift)
  else if (!force) {
    const heard = await heardTempo(full, deck.getPosition(), s.bpm!)
    if (heard) throw new GridDoubt(s.bpm!, heard)
    const off = s.anchor !== null ? gridShift(full, deck.getPosition(), s.bpm!, s.anchor) : null
    if (off !== null) throw new GridDoubt(s.bpm!, s.bpm!, off)
  }
}

/** Reads `bars` bars of a deck's drums. Throws with a reason when the deck cannot be read; the rest as `settleGrid`. */
export async function readDeck(deckId: 'A' | 'B', bars: ReadBars, sens = SENS_DEFAULT, force = false, tempo?: number, shift?: number): Promise<DrumRead> {
  const deck = deckById(deckId)
  const why = cannotRead(deckId)
  if (why) throw new Error(why)
  await settleGrid(deckId, force, tempo, shift)
  const s = deck.get()
  const stem = deck.clipSource('drums')
  const fromStems = stem !== null && stem !== deck.clipSource('full')
  return readBuffer(stem ?? deck.clipSource('full')!, s.bpm!, s.barAt ?? s.anchor!, deck.getPosition(), bars, sens, fromStems)
}

/**
 * The reading itself, on any buffer: `bpm` and `one` (the time of a bar's one) give the grid, `at` the
 * time whose bar the reading starts on.
 */
export async function readBuffer(src: AudioBuffer, bpm: number, one: number, at: number, bars: ReadBars, sens = SENS_DEFAULT, fromStems = true): Promise<DrumRead> {
  const beat = 60 / bpm
  const bar = 4 * beat
  // the bar under the playhead, kept inside the track
  let start = one + Math.floor((at - one) / bar) * bar
  while (start < 0) start += bar
  while (start + bars * bar > src.duration && start - bar >= 0) start -= bar
  const step = beat / 4
  const pre = Math.min(start, step) // a little before the first step, so its onset is seen
  const [low, mid, high] = await bands(src, start - pre, pre + bars * bar + step)
  const L = envelope(low),
    M = envelope(mid),
    H = envelope(high)
  const length = (bars * 16) as 16 | 32 | 64
  const frame = (t: number) => Math.round(((t + pre) * RATE) / HOP)

  /** Per step, the strongest rise near it, and the frame where it peaked. */
  const strengths = (e: { rise: Float32Array }) =>
    Array.from({ length }, (_, k) => {
      const a = Math.max(1, frame(k * step - 0.25 * step))
      const z = Math.min(e.rise.length - 1, frame(k * step + 0.4 * step))
      let best = 0,
        at = a
      for (let f = a; f <= z; f++) if (e.rise[f] > best) (best = e.rise[f]), (at = f)
      return { v: best, at }
    })
  const sl = strengths(L),
    sm = strengths(M),
    sh = strengths(H)
  const top = (xs: { v: number }[]) => Math.max(1e-6, ...xs.map((x) => x.v))
  const tops = [top(sl), top(sm), top(sh)]
  const loudest = Math.max(...tops)
  /** How much of a band's level is left `ms` after its hit, against the hit's peak. */
  const ring = (e: { env: Float32Array }, at: number, ms: number) => {
    let peak = 0
    for (let f = at; f < Math.min(e.env.length, at + 3); f++) peak = Math.max(peak, e.env[f])
    const later = e.env[Math.min(e.env.length - 1, at + Math.round((ms / 1000) * (RATE / HOP)))]
    return peak > 0 ? later / peak : 0
  }

  const steps = Array.from({ length: 8 }, () => new Array<number>(MAX_STEPS).fill(0))
  const found = { kick: 0, snare: 0, hats: 0 }
  const mark = (xs: { v: number; at: number }[], band: number, put: (k: number, val: number, at: number) => void) => {
    if (tops[band] < 0.08 * loudest) return // a band with nothing in it (no hats in the track)
    xs.forEach((x, k) => {
      const r = x.v / tops[band]
      if (r >= Math.min(0.95, sens * (fromStems ? TUNE.need : TUNE.needMix)[band])) put(k, r >= 0.8 ? 2 : 1, x.at)
    })
  }
  mark(sl, 0, (k, val) => {
    steps[KICK][k] = val
    found.kick++
  })
  mark(sm, 1, (k, val, at) => {
    steps[ring(M, at, TUNE.rimMs) < TUNE.rim ? RIM : SNARE][k] = val
    found.snare++
  })
  mark(sh, 2, (k, val, at) => {
    steps[ring(H, at, 90) > 0.45 ? OH : HH][k] = val
    found.hats++
  })
  const levels = [sl, sm, sh].map((xs, band) => xs.map((x) => Math.round((x.v / tops[band]) * 100) / 100))
  return { steps, length, fromStems, found, levels }
}

/**
 * COMPLEMENT: what the track leaves room for. PERC answers on two off-beats a bar and SHAKER takes the
 * off-beat eighths its hats leave free, an open hat at the end of the bar if it has none; nothing ever on
 * a step where the track has its kick, and no kick or snare of its own.
 */
export function complement(read: DrumRead): number[][] {
  const m = read.steps
  const out = Array.from({ length: 8 }, () => new Array<number>(MAX_STEPS).fill(0))
  const backbeat = (i: number) => m[KICK][i] || m[SNARE][i] || m[RIM][i] || m[CLAP][i]
  for (let bar = 0; bar < read.length; bar += 16) {
    let perc = 0
    for (const p of [6, 14, 3, 11, 7, 15]) {
      const i = bar + p
      if (perc < 2 && !backbeat(i)) (out[PERC][i] = 1), perc++
    }
    for (const p of [2, 6, 10, 14]) {
      const i = bar + p
      if (!m[KICK][i] && !m[HH][i] && !m[OH][i]) out[SH][i] = 1
    }
    const end = bar + 14
    if (!m[OH].slice(bar, bar + 16).some(Boolean) && !m[KICK][end]) out[OH][end] = 1
  }
  return out
}

export interface Match {
  style: Style
  genre: string
  /** 0..1: how close the groove (and the tempo) is. */
  score: number
}

/** MATCH: the styles of the GROOVES menu closest to what was read, best first (at most `n`). */
export function match(read: DrumRead, bpm: number | null, n = 3): Match[] {
  // what was read, folded into one bar: a step counts when it was hit in at least half the bars
  const bars = read.length / 16
  const fold = (v: number) => Array.from({ length: 16 }, (_, i) => {
    let hits = 0
    for (let b = 0; b < bars; b++) if (read.steps[v][b * 16 + i]) hits++
    return hits * 2 >= bars
  })
  const groups = (s: (v: number) => boolean[]) => {
    const or = (...vs: number[]) => Array.from({ length: 16 }, (_, i) => vs.some((v) => s(v)[i]))
    return { kick: s(KICK), back: or(SNARE, RIM, CLAP), hats: or(HH, OH, SH) }
  }
  const mine = groups(fold)
  const dice = (a: boolean[], b: boolean[]) => {
    const both = a.filter((x, i) => x && b[i]).length
    const total = a.filter(Boolean).length + b.filter(Boolean).length
    return total ? (2 * both) / total : 1
  }
  const out: Match[] = []
  for (const g of GENRES)
    for (const style of g.styles) {
      const st = barSteps(style.base)
      const theirs = groups((v) => st[v].map(Boolean))
      const groove = 0.45 * dice(mine.kick, theirs.kick) + 0.4 * dice(mine.back, theirs.back) + 0.15 * dice(mine.hats, theirs.hats)
      let tempo = 1
      if (bpm) {
        const off = Math.min(...[1, 0.5, 2].map((k) => Math.abs(Math.log((bpm * k) / style.bpm))))
        tempo = Math.exp(-off * 6)
      }
      out.push({ style, genre: g.name, score: 0.8 * groove + 0.2 * tempo })
    }
  return out.sort((a, b) => b.score - a.score).slice(0, n)
}
