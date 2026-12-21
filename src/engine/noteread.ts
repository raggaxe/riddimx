import { cannotRead, deckById, settleGrid, SENS_DEFAULT } from './drumread'
import { clock } from './clock'
import { mixer } from './mixer'
import { parseKey } from './key'
import type { Bars, Note, TrackId } from './instrument'

/**
 * FROM DECK for the instruments: reads the notes of one stem of the track on a deck, on its beat grid.
 *
 *   BASS   one note at a time (YIN pitch detection on the low end)
 *   LEAD   the voice one note at a time (YIN); from the music or the whole mix, the note that stands out most
 *   KEYS   one chord per half bar (major or minor, the triad that explains the spectrum best), played where
 *          the stem is heard to hit: the rhythm of the skank or the organ, with its chords
 *
 * Each sixteenth of the grid gets a pitch (or none), a level and whether something is struck there; the same
 * note held over several steps becomes one note. The pitch is as heard now: pitch fader and KEY SHIFT
 * included. A record tuned off A = 440 is measured, and read by its own tuning.
 */
export type NotePart = 'bass' | 'vocals' | 'other' | 'full'
export const NOTE_PARTS: { id: NotePart; label: string; hint: string }[] = [
  { id: 'bass', label: 'BASS', hint: 'The bass stem' },
  { id: 'other', label: 'MUSIC', hint: 'The music stem: keys, guitar, horns' },
  { id: 'vocals', label: 'VOCAL', hint: 'The vocal stem: the melody that is sung' },
  { id: 'full', label: 'FULL MIX', hint: 'The whole track: works without stems, less clean' },
]
export const PART_FOR: Record<TrackId, NotePart> = { bass: 'bass', organ: 'other', lead: 'vocals' }
export const NOTE_BARS = [1, 2, 4, 8] as const

export interface NoteRead {
  notes: Note[]
  bars: Bars
  /** The stem asked for was there (false: read from the whole mix). */
  fromStem: boolean
  /** The chords read, half a bar each, without repeats (KEYS). */
  chords: string[]
  /** How far the record is from A = 440, in cents. */
  cents: number
}

const RATE = 11025
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** Lets the JAM and the screen go on during a long reading: at most a few ms of work at a time. */
function breather(): () => Promise<void> | null {
  let since = performance.now()
  return () => {
    if (performance.now() - since < 8) return null
    return new Promise((r) =>
      setTimeout(() => {
        since = performance.now()
        r()
      }, 0),
    )
  }
}

async function mono(src: AudioBuffer, from: number, seconds: number, filters: [BiquadFilterType, number][]): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE)
  let at: AudioNode = new AudioBufferSourceNode(ctx, { buffer: src })
  const node = at as AudioBufferSourceNode
  for (const [type, frequency] of filters) at = at.connect(new BiquadFilterNode(ctx, { type, frequency, Q: Math.SQRT1_2 }))
  at.connect(ctx.destination)
  node.start(0, Math.max(0, from), seconds)
  return (await ctx.startRendering()).getChannelData(0)
}

/** Loudness (RMS) every `hop` samples, each over `size` samples from there. */
function levels(x: Float32Array, hop: number, size: number): Float32Array {
  const out = new Float32Array(Math.max(0, Math.floor((x.length - size) / hop)))
  for (let f = 0; f < out.length; f++) {
    let e = 0
    for (let i = f * hop; i < f * hop + size; i++) e += x[i] * x[i]
    out[f] = Math.sqrt(e / size)
  }
  return out
}

interface Track {
  /** Pitch per frame (MIDI, with decimals); NaN where there is no clear note. */
  pitch: Float32Array
  hop: number
  /** Samples from the start of a frame to the middle of what it heard. */
  middle: number
}

/** YIN: the pitch of one voice, frame by frame. */
async function yin(x: Float32Array, low: number, high: number, size: number, clear: number): Promise<Track> {
  const hop = 128
  const most = Math.ceil(RATE / low)
  const least = Math.max(2, Math.floor(RATE / high))
  const n = Math.max(0, Math.floor((x.length - size - most - 1) / hop))
  const pitch = new Float32Array(n).fill(NaN)
  const d = new Float32Array(most + 2)
  const rest = breather()
  for (let f = 0; f < n; f++) {
    const a = f * hop
    let sum = 0
    for (let lag = 1; lag <= most + 1; lag++) {
      let e = 0
      for (let i = a; i < a + size; i++) {
        const v = x[i] - x[i + lag]
        e += v * v
      }
      sum += e
      d[lag] = sum > 0 ? (e * lag) / sum : 1
    }
    let lag = -1
    for (let l = least; l <= most; l++)
      if (d[l] < clear) {
        while (l < most && d[l + 1] < d[l]) l++
        lag = l
        break
      }
    if (lag > 1) {
      const [p, c, q] = [d[lag - 1], d[lag], d[lag + 1]]
      const bend = p - 2 * c + q
      const fine = lag + (bend > 0 ? (p - q) / (2 * bend) : 0)
      pitch[f] = 69 + 12 * Math.log2(RATE / fine / 440)
    }
    const wait = rest()
    if (wait) await wait
  }
  return { pitch, hop, middle: (size + most / 2) / 2 }
}

/** Magnitudes of one Hann-windowed stretch (radix-2 FFT); `size` a power of two. */
function spectrum(x: Float32Array, from: number, size: number): Float32Array {
  const re = new Float32Array(size)
  const im = new Float32Array(size)
  const bits = Math.log2(size)
  for (let i = 0; i < size; i++) {
    let j = 0
    for (let b = 0; b < bits; b++) j |= ((i >> b) & 1) << (bits - 1 - b)
    re[j] = (x[from + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
  }
  for (let half = 1; half < size; half *= 2) {
    for (let k = 0; k < half; k++) {
      const c = Math.cos((-Math.PI * k) / half)
      const s = Math.sin((-Math.PI * k) / half)
      for (let i = k; i < size; i += 2 * half) {
        const j = i + half
        const r = re[j] * c - im[j] * s
        const m = re[j] * s + im[j] * c
        re[j] = re[i] - r
        im[j] = im[i] - m
        re[i] += r
        im[i] += m
      }
    }
  }
  return Float32Array.from({ length: size / 2 }, (_, i) => Math.hypot(re[i], im[i]))
}

/** The clear peaks of a spectrum: MIDI pitch (with decimals) and strength. */
function peaks(mag: Float32Array, size: number, low: number, high: number): { midi: number; v: number }[] {
  const bin = RATE / size
  const a = Math.max(2, Math.floor(low / bin))
  const z = Math.min(mag.length - 2, Math.ceil(high / bin))
  let top = 0
  for (let i = a; i <= z; i++) top = Math.max(top, mag[i])
  const out: { midi: number; v: number }[] = []
  if (top <= 1e-6) return out
  for (let i = a; i <= z; i++) {
    if (mag[i] < top * 0.02 || mag[i] <= mag[i - 1] || mag[i] < mag[i + 1]) continue
    const [p, c, q] = [mag[i - 1], mag[i], mag[i + 1]].map((v) => Math.log(v + 1e-12))
    const at = i + (p - q) / (2 * (p - 2 * c + q) || 1)
    out.push({ midi: 69 + 12 * Math.log2((at * bin) / 440), v: mag[i] })
  }
  return out
}

/** How far the notes sit from whole semitones, as a whole: −0.5..0.5 semitone. */
function tuning(xs: { midi: number; v: number }[]): number {
  let c = 0,
    s = 0,
    all = 0
  for (const { midi, v } of xs) {
    c += v * Math.cos(2 * Math.PI * midi)
    s += v * Math.sin(2 * Math.PI * midi)
    all += v
  }
  // no common tuning (slides, a voice that wanders): taken as 440
  return all && Math.hypot(c, s) > 0.35 * all ? Math.atan2(s, c) / (2 * Math.PI) : 0
}

const median = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1]

interface Step {
  /** What sounds: a MIDI note, or an index into the chords; null for nothing. */
  what: number | null
  level: number
  struck: boolean
  /** How much of the step it sounds, 0..1. */
  part: number
}

/** Steps into notes: a new one where the pitch changes or something is struck, the rest held. */
function join(steps: Step[], pitches: (what: number) => number[]): Note[] {
  const top = Math.max(1e-9, ...steps.map((s) => s.level))
  const notes: Note[] = []
  let open: { from: number; to: number; what: number; level: number } | null = null
  const close = () => {
    if (!open) return
    const { from, to, what, level } = open
    const vel = Math.round((0.5 + 0.45 * Math.sqrt(level / top)) * 100) / 100
    for (const pitch of pitches(what)) notes.push({ beat: from / 4, length: Math.max(0.125, Math.round((to - from) * 2) / 8), pitch, vel })
    open = null
  }
  steps.forEach((s, k) => {
    if (s.what === null) return close()
    if (!open || open.what !== s.what || s.struck) {
      close()
      open = { from: k, to: k, what: s.what, level: s.level }
    }
    open!.to = k + s.part
    open!.level = Math.max(open!.level, s.level)
    if (s.part < 0.75) close()
  })
  close()
  return notes
}

/** Chord tones inside one octave from E3 up: near each other whatever the chord. */
function voicing(root: number, minor: boolean): number[] {
  return [0, minor ? 3 : 4, 7].map((iv) => 52 + ((((root + iv - 4) % 12) + 12) % 12)).sort((a, b) => a - b)
}

/**
 * The reading itself, on any buffer: `bars` bars from `start` at `bpm`, for `track`, moved by `shift`
 * semitones. `key` (of the sound as it is in the buffer) settles what is in doubt.
 */
export async function readNotes(src: AudioBuffer, bpm: number, start: number, bars: Bars, track: TrackId, part: NotePart, sens = SENS_DEFAULT, shift = 0, key: string | null = null): Promise<Omit<NoteRead, 'fromStem'>> {
  const step = 15 / bpm
  const count = bars * 16
  const pre = Math.min(start, 0.1)
  const at = (k: number) => (pre + k * step) * RATE // the sample a step starts on
  const secs = pre + count * step + 0.5
  const one = track === 'bass' || part === 'vocals'
  const filters: [BiquadFilterType, number][] =
    track === 'bass'
      ? [['highpass', 22], ['lowpass', part === 'bass' ? 400 : 180], ['lowpass', part === 'bass' ? 400 : 180]]
      : one
        ? [['highpass', 90], ['lowpass', 1800]]
        : [['highpass', part === 'full' ? 220 : 130], ['highpass', part === 'full' ? 220 : 130]]
  const x = await mono(src, start - pre, secs, filters)

  // ── levels and hits, the same for every kind ──
  const hop = 64
  const size = track === 'bass' ? 512 : 256
  const env = levels(x, hop, size)
  const frame = (sample: number) => Math.max(0, Math.min(env.length - 1, Math.round((sample - size / 2) / hop)))
  const loud = [...env].sort((a, b) => a - b)[Math.floor(env.length * 0.97)] || 0
  const steps: Step[] = Array.from({ length: count }, () => ({ what: null, level: 0, struck: false, part: 0 }))
  if (loud < 1e-4) return { notes: [], bars, chords: [], cents: 0 }
  const gate = loud * sens * 0.5
  // a voice swells while it holds a note: a new one shows only after a real gap
  const dip = track === 'lead' ? 0.5 : 1
  const rises: { v: number; at: number }[] = []
  steps.forEach((s, k) => {
    const a = frame(at(k) + 0.1 * step * RATE)
    const z = Math.max(a + 1, frame(at(k + 1)))
    let on = 0
    for (let f = a; f < z; f++) {
      s.level = Math.max(s.level, env[f])
      if (env[f] > gate) on++
    }
    s.part = on / (z - a)
    // the strongest rise near the start of the step, against the loudest of the reading
    const back = Math.round((track === 'bass' ? 0.06 : 0.035) * (RATE / hop))
    let rise = 0,
      when = 0
    for (let f = Math.max(back, frame(at(k) - 0.35 * step * RATE)); f <= frame(at(k) + 0.45 * step * RATE) + (back >> 1) && f < env.length; f++)
      if (env[f] - env[f - back] > rise && env[f - back] < env[f] * dip) (rise = env[f] - env[f - back]), (when = f)
    rises.push({ v: rise / loud, at: when })
  })
  // a hit belongs to one step: of two neighbours that saw the same rise, the stronger
  const apart = (0.5 * step * RATE) / hop
  const beats = (k: number, other: number, tie: boolean) => !rises[other] || Math.abs(rises[other].at - rises[k].at) > apart || rises[k].v > rises[other].v || (tie && rises[k].v === rises[other].v)
  steps.forEach((s, k) => (s.struck = rises[k].v > sens * 0.6 && beats(k, k - 1, true) && beats(k, k + 1, false)))

  const rest = breather()
  if (one) {
    const t = track === 'bass' ? await yin(x, 27, 300, 512, part === 'bass' ? 0.25 : 0.35) : await yin(x, 85, 1000, 512, 0.25)
    const heard = [...t.pitch].map((midi, f) => ({ midi, v: env[frame(f * t.hop + t.middle)] })).filter((p) => p.midi === p.midi && p.v > gate)
    const off = tuning(heard)
    steps.forEach((s, k) => {
      const a = Math.max(0, Math.ceil((at(k) + 0.15 * step * RATE - t.middle) / t.hop))
      const z = Math.min(t.pitch.length, Math.ceil((at(k + 1) - t.middle) / t.hop))
      const in_: number[] = []
      for (let f = a; f < z; f++) if (t.pitch[f] === t.pitch[f] && env[frame(f * t.hop + t.middle)] > gate) in_.push(t.pitch[f] - off)
      if (in_.length < (z - a) * 0.4 || !in_.length) return
      s.what = Math.round(median(in_))
    })
    // one step an octave (or a fifth over it) away from the same note on both sides: a slip of the detector
    steps.forEach((s, k) => {
      const [p, q] = [steps[k - 1]?.what ?? null, steps[k + 1]?.what ?? null]
      if (s.what !== null && p !== null && p === q && [12, 19].includes(Math.abs(s.what - p)) && !s.struck) s.what = p
    })
    const notes = join(steps, (p) => [p + shift]).filter((n) => n.pitch >= 12 && n.pitch <= 108)
    return { notes: track === 'bass' ? notes : lift(notes), bars, chords: [], cents: Math.round(off * 100) }
  }

  const look = 4096
  const all: { midi: number; v: number }[][] = []
  for (let k = 0; k < count; k += 2) {
    all.push(peaks(spectrum(x, Math.round(at(k + 1) - look / 2), look), look, 120, track === 'lead' ? 3500 : 1600))
    const wait = rest()
    if (wait) await wait
  }
  const off = tuning(all.flat())
  const cents = Math.round(off * 100)

  if (track === 'organ') {
    const home = parseKey(key)
    const scale = home && (home.mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11])
    const chroma = Array.from({ length: bars * 2 }, (_, h) => {
      const c = new Float64Array(12)
      for (const list of all.slice(h * 4, h * 4 + 4)) for (const p of list) c[(((Math.round(p.midi - off) % 12) + 12) % 12)] += p.v
      const len = Math.hypot(...c) || 1
      return c.map((v) => v / len)
    })
    let was = -1
    const chords = chroma.map((c) => {
      let best = -1,
        top = -Infinity
      for (let id = 0; id < 24; id++) {
        const root = id % 12
        const tones = [0, id >= 12 ? 3 : 4, 7].map((iv) => (root + iv) % 12)
        // a full triad beats two strong notes; what it leaves out counts against it
        const [a, b, d] = tones.map((t) => c[t])
        const rest = c.reduce((sum, v) => sum + v, 0) - a - b - d
        let score = a + 0.95 * b + 0.8 * d + 0.5 * Math.min(a, b, d) - 0.35 * rest
        if (scale && home && tones.every((t) => scale.includes((t - home.tonic + 12) % 12))) score += 0.12
        if (id === was) score += 0.08
        if (score > top) (top = score), (best = id)
      }
      return (was = best)
    })
    steps.forEach((s, k) => {
      if (s.level > gate && s.part > 0.3) s.what = chords[k >> 3]
    })
    const played = [...new Set(steps.filter((s) => s.what !== null).map((s) => s.what!))]
    return {
      notes: join(steps, (id) => voicing((id % 12) + shift, id >= 12)),
      bars,
      chords: played.map((id) => NAMES[(((id % 12) + shift) % 12 + 12) % 12] + (id >= 12 ? 'm' : '')),
      cents,
    }
  }

  // LEAD out of a mix: per step, the note with the strongest row of harmonics, rather near the last one.
  const short = 2048
  let last: number | null = null
  for (let k = 0; k < count; k++) {
    const s = steps[k]
    if (s.level < gate || s.part < 0.3) {
      last = null
      continue
    }
    const list = peaks(spectrum(x, Math.round(at(k + 0.5) - short / 2), short), short, 200, 4000)
    const strongest = Math.max(1e-9, ...list.map((p) => p.v))
    const near = (midi: number) => list.reduce((v, p) => (Math.abs(p.midi - off - midi) < 0.5 ? Math.max(v, p.v) : v), 0)
    let best: number | null = null,
      top = 0
    for (let m = 57; m <= 86; m++) {
      const own = near(m)
      if (own < strongest * 0.2) continue
      let v = 0
      for (let h = 1; h <= 5; h++) v += Math.pow(0.75, h - 1) * Math.sqrt(near(m + 12 * Math.log2(h)))
      if (m === last) v *= 1.15
      else if (last !== null && Math.abs(m - last) > 7) v *= 0.85
      if (v > top) (top = v), (best = m)
    }
    s.what = last = best
    const wait = rest()
    if (wait) await wait
  }
  return { notes: lift(join(steps, (p) => [p + shift])), bars, chords: [], cents }
}

/** A melody in the register of LEAD: whole octaves, all the notes together. */
function lift(notes: Note[]): Note[] {
  if (!notes.length) return notes
  const mid = median(notes.map((n) => n.pitch))
  const up = Math.round((67 - mid) / 12) * 12
  return up > 0 ? notes.map((n) => ({ ...n, pitch: n.pitch + up })) : notes
}

/**
 * Reads `bars` bars of a deck from the bar playing (or under the playhead). Throws as `readDeck` does.
 * While the JAM runs in SYNC with that deck, the loop is turned so that each bar falls on its own bar of the track.
 */
export async function readDeckNotes(
  deckId: 'A' | 'B',
  track: TrackId,
  part: NotePart,
  bars: Bars,
  sens = SENS_DEFAULT,
  force = false,
  tempo?: number,
  move?: number,
): Promise<NoteRead> {
  const why = cannotRead(deckId)
  if (why) throw new Error(why)
  await settleGrid(deckId, force, tempo, move)
  const deck = deckById(deckId)
  const s = deck.get()
  const full = deck.clipSource('full')!
  // A melody from the voice reads the lead singer alone when the voice is split (no harmonies in the way).
  const stem = part === 'full' ? null : deck.clipSource(part === 'vocals' && s.vox === 'ready' ? 'lead' : part)
  const fromStem = stem !== null && stem !== full
  const bar = 240 / s.bpm!
  const one = s.barAt ?? s.anchor!
  let start = one + Math.floor((deck.getPosition() - one) / bar + 0.02) * bar
  while (start < 0) start += bar
  while (start + bars * bar > full.duration && start - bar >= 0) start -= bar
  const read = await readNotes(stem ?? full, s.bpm!, start, bars, track, fromStem ? part : 'full', sens, deck.keyShift, s.key)
  const c = clock.get()
  if (c.playing && c.source === deckId && !c.freewheel && deck.get().playing) {
    const here = clock.beatAt(mixer.ctx.currentTime)
    const turn = Math.round((here - ((deck.heardPosition() - start) * s.bpm!) / 60) / 4) * 4
    const loop = bars * 4
    read.notes = read.notes.map((n) => ({ ...n, beat: (((n.beat + turn) % loop) + loop) % loop }))
  }
  read.notes.sort((a, b) => a.beat - b.beat || a.pitch - b.pitch)
  // the part of the pitch fader that is not a whole semitone is heard too
  const slide = s.keyLock ? 0 : 12 * Math.log2(s.rate || 1)
  return { ...read, cents: Math.round(read.cents + (slide - Math.round(slide)) * 100), fromStem }
}
