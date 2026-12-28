/**
 * Lines up timed lyrics with the singing of this very file. Two ways, both pure (no audio nodes here):
 *  - by the voice: when somebody sings, from the vocal stem, against when the lyrics say somebody sings;
 *  - by the words: what the transcription heard, matched with the words of the lyrics.
 * Measured on 23 songs with word-timed lyrics: moved 4 to 9 s away, every line came back (typically 0.1 s off).
 */

export interface Sung {
  time: number
  end?: number
  text: string
  words?: { time: number; text: string }[]
}

export interface Fit {
  /** Seconds the lyrics move by. */
  shift: number
  /** How much this place stands out from any other, 0..1. */
  sure: number
}

const FRAME = 0.02 // seconds

/** How much voice there is every 20 ms, 0..1, from the vocal stem (one channel). */
export function voiceCurve(pcm: Float32Array, rate: number): Float32Array {
  const hop = Math.round(rate * FRAME)
  const n = Math.floor(pcm.length / hop)
  const db = new Float32Array(n)
  for (let f = 0; f < n; f++) {
    let sum = 0
    for (let i = f * hop; i < (f + 1) * hop; i++) sum += pcm[i] * pcm[i]
    db[f] = 10 * Math.log10(sum / hop + 1e-9)
  }
  // Between silence and loud singing of this track. The floor is never less than 35 dB down: a stem is
  // silent between the lines, and its hiss is not a voice.
  const sorted = Float32Array.from(db).sort()
  const hi = sorted[Math.floor(n * 0.95)]
  const lo = hi - 35
  return db.map((v) => Math.min(1, Math.max(0, (v - lo) / (hi - lo - 8))))
}

/** Where each line is sung, in frames. With no end given: about as long as its words take. */
function spans(lines: Sung[]): [number, number][] {
  return lines.map((l, i) => {
    const next = lines[i + 1]?.time ?? Infinity
    const end = Math.min(next, l.end ?? l.time + 0.6 + l.text.length * 0.065)
    return [l.time / FRAME, Math.max(end, l.time + 0.3) / FRAME]
  })
}

/** Singing where there are lines and none where there are not, plus voices that come in where lines and words start. */
class Match {
  private sum: Float64Array
  private n: number
  private all: number
  constructor(voice: Float32Array) {
    this.n = voice.length
    this.sum = new Float64Array(this.n + 1)
    for (let i = 0; i < this.n; i++) this.sum[i + 1] = this.sum[i] + voice[i]
    this.all = this.sum[this.n] / this.n
  }
  private area(a: number, b: number): number {
    const { sum, n } = this
    return sum[Math.max(0, Math.min(n, Math.round(b)))] - sum[Math.max(0, Math.min(n, Math.round(a)))]
  }
  private rise(at: number, w: number): number {
    return (this.area(at, at + w) - this.area(at - w, at)) / w
  }
  /** Every move within ±`reach` seconds tried on the whole song. */
  one(lines: Sung[], reach: number): Fit & { score: number } {
    const at = spans(lines)
    const long = at.reduce((t, [a, b]) => t + b - a, 0)
    const words = lines.flatMap((l) => l.words?.map((w) => w.time / FRAME) ?? [])
    const R = Math.round(reach / FRAME)
    const got = new Float64Array(2 * R + 1)
    let top = 0
    let mean = 0
    for (let i = 0; i < got.length; i++) {
      const k = i - R
      let sung = 0
      let rise = 0
      let tick = 0
      for (const [a, b] of at) {
        sung += this.area(a + k, b + k)
        rise += this.rise(a + k, 12)
      }
      for (const a of words) tick += this.rise(a + k, 6)
      got[i] = sung / long - this.all + (0.6 * rise) / at.length + (words.length ? (1.2 * tick) / words.length : 0)
      mean += got[i] / got.length
      if (got[i] > got[top]) top = i
    }
    // The best of the other places, away from this one.
    let other = -Infinity
    for (let i = 0; i < got.length; i++) if (Math.abs(i - top) > 0.7 / FRAME) other = Math.max(other, got[i])
    return { shift: (top - R) * FRAME, score: got[top], sure: got[top] > mean ? Math.max(0, (got[top] - other) / (got[top] - mean)) : 0 }
  }
  /** How well one line sits, moved by `by` seconds. */
  line([a, b]: [number, number], by: number): number {
    const d = by / FRAME
    return this.area(a + d, b + d) / (b - a) + 0.6 * this.rise(a + d, 12)
  }
}

/** The one move, within ±`reach` seconds, that puts the lyrics on the singing. */
export function fitVoice(voice: Float32Array, lines: Sung[], reach = 30): (Fit & { score: number }) | null {
  return lines.length < 4 ? null : new Match(voice).one(lines, reach)
}

/** Sure enough to move the lyrics without asking. */
export const SURE = 0.2

export interface Placed {
  /** Where each line starts: `time * scale + by`. */
  moves: { scale: number; by: number }[]
  sure: number
  score: number
  how: 'whole' | 'speed' | 'cut'
}

/**
 * The lyrics on the singing of this file. Mostly they move as one; those of a recording a touch faster or
 * slower are stretched, and those of an edit with a part more or less move in two pieces.
 */
export function fitSong(voice: Float32Array, lines: Sung[]): Placed | null {
  if (lines.length < 4) return null
  const m = new Match(voice)
  const whole = m.one(lines, 30)
  let best: Placed = { moves: lines.map(() => ({ scale: 1, by: whole.shift })), sure: whole.sure, score: whole.score, how: 'whole' }
  if (whole.sure >= 0.3 || lines.length < 12) return best
  const stretched = (scale: number): Sung[] =>
    lines.map((l) => ({ ...l, time: l.time * scale, end: l.end === undefined ? undefined : l.end * scale, words: l.words?.map((w) => ({ ...w, time: w.time * scale })) }))
  for (let s = -12; s <= 12; s++) {
    if (!s) continue
    const scale = 1 + s / 400
    const f = m.one(stretched(scale), 15)
    // Better by a clear margin: a stretch always gains a little by chance.
    if (f.sure >= 0.28 && f.sure > best.sure + 0.05 && f.score > best.score * 1.1) best = { moves: lines.map(() => ({ scale, by: f.shift })), sure: f.sure, score: f.score, how: 'speed' }
  }
  if (best.how === 'speed') return best
  // In two pieces: the first and the last third each say where they belong; then where one gives way to the other.
  const third = Math.max(6, Math.floor(lines.length / 3))
  const head = m.one(lines.slice(0, third), 30)
  const tail = m.one(lines.slice(-third), 30)
  if (Math.min(head.sure, tail.sure) >= 0.15 && Math.abs(head.shift - tail.shift) > 0.5) {
    const at = spans(lines)
    let run = at.reduce((t, x) => t + m.line(x, tail.shift), 0)
    let top = run
    let cut = 0
    at.forEach((x, i) => {
      run += m.line(x, head.shift) - m.line(x, tail.shift)
      if (run > top) {
        top = run
        cut = i + 1
      }
    })
    const flat = at.reduce((t, x) => t + m.line(x, whole.shift), 0)
    if (cut >= 3 && cut <= lines.length - 3 && top > flat * 1.08) best = { moves: lines.map((_, i) => ({ scale: 1, by: i < cut ? head.shift : tail.shift })), sure: Math.min(head.sure, tail.sure) + 0.05, score: top / lines.length, how: 'cut' }
  }
  return best
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** A stretch of what the transcription heard. */
export interface Heard {
  time: number
  end?: number
  text: string
}

/** Every word with about when it is sung: its own time, or its place in the line. */
function wordsOf(rows: Sung[]): { w: string; time: number }[] {
  const at = spans(rows)
  return rows.flatMap((r, i) => {
    if (r.words) return r.words.flatMap((w) => plain(w.text).split(' ').flatMap((p) => (p ? [{ w: p, time: w.time }] : [])))
    const text = plain(r.text)
    const [from, to] = [at[i][0] * FRAME, at[i][1] * FRAME]
    let done = 0
    return text.split(' ').flatMap((p) => {
      const time = from + ((to - from) * done) / Math.max(1, text.length)
      done += p.length + 1
      return p ? [{ w: p, time }] : []
    })
  })
}

/**
 * The lyrics on what was heard: the same words in the same order say how far apart the two are. Good to
 * about half a second (the transcription's times are no better), so the voice has the last word.
 */
export function fitWords(heard: Heard[], lines: Sung[]): (Fit & { matched: number }) | null {
  const a = wordsOf(lines)
  const b = wordsOf(heard)
  if (a.length < 12 || b.length < 12) return null
  // Longest common run of words in order; a match after a match is worth more, so repeated small words
  // do not pull it apart.
  const C = b.length + 1
  const best = new Float32Array((a.length + 1) * C)
  const run = new Uint8Array((a.length + 1) * C)
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j < C; j++) {
      const hit = a[i - 1].w === b[j - 1].w ? best[(i - 1) * C + j - 1] + 1 + run[(i - 1) * C + j - 1] : -1
      const skip = Math.max(best[(i - 1) * C + j], best[i * C + j - 1])
      best[i * C + j] = Math.max(hit, skip)
      run[i * C + j] = hit >= skip ? 1 : 0
    }
  const by: number[] = []
  for (let i = a.length, j = b.length; i && j; ) {
    if (run[i * C + j]) by.push(b[--j].time - a[--i].time)
    else if (best[(i - 1) * C + j] >= best[i * C + j - 1]) i--
    else j--
  }
  if (by.length < 10) return null
  // Where most of them agree (within a second), not the average: a chorus matched to the wrong one is ignored.
  by.sort((x, y) => x - y)
  let from = 0
  let size = 0
  for (let i = 0, j = 0; i < by.length; i++) {
    while (by[i] - by[j] > 1) j++
    if (i - j + 1 > size) {
      size = i - j + 1
      from = j
    }
  }
  return { shift: by[from + (size >> 1)], sure: size / by.length, matched: by.length / a.length }
}

/** With the transcription's help, for a voice that alone fits in more than one place. */
export function fitHeard(voice: Float32Array, lines: Sung[], heard: Heard[]): Placed | null {
  const w = fitWords(heard, lines)
  if (!w || w.matched < 0.35 || w.sure < 0.35) return null
  const near = lines.map((l) => ({ ...l, time: l.time + w.shift, end: l.end === undefined ? undefined : l.end + w.shift, words: l.words?.map((x) => ({ ...x, time: x.time + w.shift })) }))
  const f = new Match(voice).one(near, 0.8)
  return { moves: lines.map(() => ({ scale: 1, by: w.shift + f.shift })), sure: w.sure, score: f.score, how: 'whole' }
}
