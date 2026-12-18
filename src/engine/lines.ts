import type { Note, TrackId } from './instrument'
import { GENRES } from './grooves'

/**
 * LINES: a bass line, an organ comp and a lead melody for every style of the GROOVES menu. Written rules,
 * no model and no network: each style brings its bass figures, the way its organ comps, the rhythm of its
 * lead and the chords it moves on; a take number picks and varies them, so the same take always gives the
 * same line and the next one gives another.
 *
 * The three parts of a song share `prog`, the chord of each bar as a degree of the key (1 = the tonic
 * chord), so they agree whatever style each of them comes from.
 *
 * A bar is 16 steps, spaces ignored: `.` rest, `-` hold the note before. Bass steps are notes of the
 * chord: 1 root, 2–7 degrees, 8 the octave, `v` the fifth below, `b` the seventh below. Organ steps:
 * `X` strong chord, `x` light chord, `l` its two low notes (the left hand of the bubble). Lead steps: `x`.
 */
export type Mode = 'minor' | 'major'

/** How a track's line was made: enough to make it again in another key, or to make the next take. */
export interface LineRecipe {
  style: string
  take: number
  prog: number[]
  /** Changed by hand since: a new key moves its notes instead of making the line again. */
  edited?: boolean
}

interface Feel {
  /** Chords of the bars, by degree, for minor and for major keys. Lengths 1, 2 or 4. */
  minor: number[][]
  major: number[][]
  /** Bass figures: a bar and its answer. */
  bass: [string, string][]
  organ: string[]
  /** Organ chords with their seventh. */
  seventh?: boolean
  lead: string[]
}

// Chord movements shared by families of styles.
const VAMP = { minor: [[1, 7], [1, 1, 4, 1], [1, 4], [1, 1, 7, 7]], major: [[1, 4], [1, 1, 4, 5], [1, 2], [1, 5, 4, 1]] }
const DUB = { minor: [[1], [1, 1, 7, 1], [1, 4]], major: [[1], [1, 4], [1, 1, 2, 1]] }
const SONG = { minor: [[1, 6, 3, 7], [1, 4, 7, 3], [1, 7, 6, 7]], major: [[1, 5, 6, 4], [1, 6, 4, 5], [1, 4, 1, 5]] }
const TURN = { minor: [[1, 4, 5, 1], [1, 6, 4, 5], [1, 4]], major: [[1, 6, 2, 5], [1, 2, 5, 1], [1, 4, 5, 4]] }
const RIFF = { minor: [[1], [1, 1, 4, 4], [1, 7]], major: [[1], [1, 4], [1, 1, 4, 5]] }

// Organ: the Jamaican comps, then the rest.
const BUBBLE = ['..l. X.l. ..l. X.l.', '..l. x.l. ..l. X.ll', '..ll X.l. ..ll X.l.']
const SKANK = ['.... X... .... X...', '.... X.x. .... X...', '.... X-.. .... X-..']
const OFFBEAT = ['..X. ..X. ..X. ..X.', '..X. ..X. ..X. ..Xx', '..x. ..X. ..x. ..X.']
const PAD = ['X--- ---- ---- ----', 'X--- ---- x--- ----', 'X--- --.. ..x- ----']
const STABS = ['X..x ..x. .... ....', 'X..x ..x. X..x ..x.', '...x ..X. ...x ..X.']

// Lead rhythms: how busy the phrases are.
const SPACE = ['x--- ..x- x--- ----', '.... x-x- ..x- ----', 'x-.. .... ..x- x---']
const SING = ['x-x- x--- x-x- ----', '..x- x-x- x--- ....', 'x--- x-x- x--x ----']
const DRIVE = ['x.x. xx.x x.x. x---', 'x..x ..x. x..x x---', 'xx.x .x.x x.x. x---']
const SYNC = ['x..x ..x. ..x. x---', '..x. x..x ..x. x-..', 'x--x --x- ..xx x---']

const FEELS: Record<string, Feel> = {
  // ── Jamaica
  'one-drop': { ...VAMP, bass: [['1-.. 1-3- 5--- ....', '1-.. 1-v- b--- ....'], ['.... 1-1- 3-1- v---', '.... 1-1- b-v- 1---'], ['1--. 5-.. 1-3- 5-3-', '1--. 5-.. 4-3- 1---']], organ: BUBBLE, lead: SPACE },
  rockers: { ...VAMP, bass: [['1-1- ..3- 5-5- 3-1-', '1-1- ..3- 4-3- 1---'], ['1-.1 ..1. 3-.3 ..5.', '1-.1 ..1. b-.b ..v.'], ['1--- 5-3- 1--- v-b-', '1--- 5-3- 4--- 3-1-']], organ: BUBBLE, lead: SING },
  steppers: { ...DUB, bass: [['1-.1 ..3- 4-.. 5---', '1-.1 ..3- 1-.. b---'], ['1-1- 1-.. 3-3- 4-..', '1-1- 1-.. b-b- v-..'], ['1--. 1--. 8-5- 3---', '1--. 1--. 5-3- 1---']], organ: SKANK, lead: SPACE },
  'rub-a-dub': { ...VAMP, bass: [['1-.1 .1.. 3-.5 ..3.', '1-.1 .1.. 4-.3 ..1.'], ['1-1. 5-5. 8-5. 3-1.', '1-1. 5-5. 4-3. 1---'], ['1... 1-3- 5... 5-3-', '1... 1-3- 4... 3-1-']], organ: BUBBLE, lead: SING },
  dub: { ...DUB, bass: [['1--- ..1- 3--- ....', '1--- ..1- v--- ....'], ['1-.. .... 5-3- 1---', '1-.. .... b-v- 1---'], ['.... 1-3- 5--- ....', '.... 1-b- v--- ....']], organ: SKANK, lead: SPACE },
  lovers: { ...SONG, bass: [['1--- 3-5- 8--- 5-3-', '1--- 3-5- 6--- 5-..'], ['1-.. 5-8- 5-.. 3-..', '1-.. 5-8- 5-3- 2-..'], ['1--. ..3- 5--. ..6-', '1--. ..3- 5--. 3-..']], organ: BUBBLE, seventh: true, lead: SING },
  ska: { ...TURN, bass: [['1-.. 3-.. 5-.. 6-..', '8-.. 6-.. 5-.. 3-..'], ['1-.. 1-.. 3-.. 5-..', '8-.. 5-.. 3-.. 2-..'], ['1-3- 5-3- 1-3- 5-6-', '8-6- 5-3- 5-3- 2-..']], organ: OFFBEAT, lead: DRIVE },
  rocksteady: { ...SONG, bass: [['1--. 1-3- 5--. ....', '1--. 1-3- 6-5- 3-..'], ['1-.. ..5- 8-5- 3-..', '1-.. ..5- 4-3- 1-..'], ['1-1- 3-.. 5-5- 3-..', '1-1- 3-.. 4-4- 5-..']], organ: SKANK, lead: SING },
  nyabinghi: { ...DUB, bass: [['1--- .... 1--- ....', '1--- .... v--- b---'], ['1--- 5--- 1--- ....', '1--- 5--- 4--- 3---'], ['1-.. ..1- 3--- 1---', '1-.. ..1- b--- v---']], organ: PAD, lead: SPACE },
  // ── Dancehall and sound system
  'dancehall-90s': { ...RIFF, bass: [['1..1 ..1. 3... 1...', '1..1 ..1. b... v...'], ['1--. ..1. ..3. 5...', '1--. ..1. ..4. 3...'], ['1... 1..1 ..1. 5-3-', '1... 1..1 ..1. b-1-']], organ: STABS, lead: SYNC },
  'dancehall-modern': { ...SONG, bass: [['1--- ..1- ..1- ....', '1--- ..1- ..5- ....'], ['1-.. ..3. ..5. 1-..', '1-.. ..3. ..4. 3-..'], ['1--- --.1 --1- --..', '1--- --.5 --3- --..']], organ: PAD, lead: SYNC },
  bashment: { ...RIFF, bass: [['1..1 ..1. 1..1 ..1.', '1..1 ..1. 3..3 ..b.'], ['1--1 --1- 3--3 --1-', '1--1 --1- b--b --v-'], ['1... ..5. 1... ..3.', '1... ..5. 4... ..3.']], organ: STABS, lead: SYNC },
  'uk-steppers': { ...DUB, bass: [['1--- 1--- 3-1- b---', '1--- 1--- v-b- 1---'], ['1-1- ..1- 1-1- ..3-', '1-1- ..1- b-b- ..v-'], ['1--1 --1- 5--- 3---', '1--1 --1- 4--- 3---']], organ: SKANK, lead: SPACE },
  'digital-dub': { ...RIFF, bass: [['1.1. 3.1. 5.5. 3.1.', '1.1. 3.1. b.b. v.b.'], ['1..1 1.3. 4..4 4.3.', '1..1 1.3. 5..4 3.1.'], ['1-1. .1.1 3-3. 5.3.', '1-1. .1.1 b-b. 1...']], organ: SKANK, lead: SYNC },
  'dubwise-half': { ...DUB, bass: [['1--- ---- ..1- 3---', '1--- ---- ..b- v---'], ['1--- --.. 8--- 5---', '1--- --.. 3--- 1---'], ['1-.1 --.. .... 5-3-', '1-.1 --.. .... b-1-']], organ: SKANK, lead: SPACE },
  // ── Brasil
  samba: { ...TURN, bass: [['1--1 v--v 1--1 v--v', '1--1 v--v 1--1 5-3-'], ['1--5 5--1 1--5 5--3', '1--5 5--1 1--5 5--2'], ['1--. 1--5 5--. 5--1', '1--. 1--5 5--. 3--2']], organ: SYNC, seventh: true, lead: SYNC },
  'samba-reggae': { ...SONG, bass: [['1-.. ..5- 1-.. ..3-', '1-.. ..5- 4-.. 3---'], ['1--1 ..1. 5--5 ..3.', '1--1 ..1. 5--5 ..8.'], ['1--- ..1- 3-5- ....', '1--- ..1- 5-3- ....']], organ: OFFBEAT, lead: SYNC },
  bossa: { ...TURN, bass: [['1--- --5- 5--- --1-', '1--- --5- 5--- --3-'], ['1--- --v- v--- --1-', '1--- --v- v--- --b-'], ['1--- --5- 8--- --5-', '1--- --5- 3--- --2-']], organ: ['x..x ..x. ..x. .x..', 'x--. ..x- ..x- ....', '..x. .x.. x..x ..x.'], seventh: true, lead: SING },
  baiao: { ...RIFF, bass: [['1--1 ---- 1--1 ----', '1--1 ---- 5--3 ----'], ['1--5 --.. 1--5 --..', '1--5 --.. 4--3 --..'], ['1--1 ..3. 5--5 ..3.', '1--1 ..3. 4--4 ..1.']], organ: ['..x. ..x. ..x. ..x.', 'X..x .... X..x ....', '..x. .x.. ..x. .x..'], lead: DRIVE },
  xote: { ...TURN, bass: [['1--- ..5- 1--- ..5-', '1--- ..5- 3--- ..2-'], ['1-.. ..1- 5-.. ..5-', '1-.. ..1- 5-.. ..3-'], ['1--. 3-5- 8--. 5-..', '1--. 3-5- 4--. 2-..']], organ: SKANK, lead: SING },
  ijexa: { ...SONG, bass: [['1--- ..1- --5- ....', '1--- ..1- --3- ....'], ['1-.1 ..3- ..5- ....', '1-.1 ..3- ..4- 3-..'], ['1--- ..5- ..8- 5-..', '1--- ..5- ..3- 1-..']], organ: ['..x. ..x. .x.. x...', '..x. .x.. ..x. .x..', '..x. ..x. ..x. ..x.'], seventh: true, lead: SYNC },
  'funk-carioca': { ...RIFF, bass: [['1..1 ..1. 1..1 ..1.', '1..1 ..1. 3..3 ..1.'], ['1--- ..1. ...1 ..1.', '1--- ..1. ...b ..b.'], ['1..8 ..1. 1..8 ..5.', '1..8 ..1. 3..5 ..3.']], organ: STABS, lead: DRIVE },
  maracatu: { ...RIFF, bass: [['1--1 ..1- ..5- 1---', '1--1 ..1- ..4- 3---'], ['1... ..5. ..8. 5...', '1... ..5. ..3. 1...'], ['1--1 --1- 5--- ....', '1--1 --1- b--- ....']], organ: OFFBEAT, lead: SYNC },
  // ── Hip hop
  'boom-bap': { ...RIFF, bass: [['1--- ...1 .13- ....', '1--- ...1 .1b- v---'], ['1-.. ..1. 5-.3 ..1.', '1-.. ..1. 4-.3 ..1.'], ['1--. ...8 .85- 3---', '1--. ...8 .83- 1---']], organ: PAD, seventh: true, lead: SPACE },
  trap: { ...SONG, bass: [['1--- ---- --1- ---1', '1--- ---- --1- --5-'], ['1--- --.. ..1- -.1-', '1--- --.. ..3- -.1-'], ['1--- ---- 8--- 1---', '1--- ---- 5--- 3---']], organ: PAD, lead: DRIVE },
  lofi: { ...TURN, bass: [['1--- ..5- --3- ....', '1--- ..5- --2- ....'], ['1--- ...1 --5- 8---', '1--- ...1 --5- 3---'], ['1-.. 3-5- ..5- ....', '1-.. 3-5- ..6- 5---']], organ: PAD, seventh: true, lead: SPACE },
  // ── Rock and pop
  rock: { ...SONG, bass: [['1.1. 1.1. 1.1. 1.1.', '1.1. 1.1. 1.1. 3.2.'], ['1--- 1-1- 1--- 5-3-', '1--- 1-1- 1--- 5-5-'], ['1-.. 1-1- ..1- 5-..', '1-.. 1-1- ..4- 3-..']], organ: PAD, lead: SING },
  'half-time': { ...RIFF, bass: [['1--- ---- ..1- 3---', '1--- ---- ..b- v---'], ['1--- --1- b--- 1---', '1--- --1- 3--- 4---'], ['1-1- .... ..1- 5-3-', '1-1- .... ..1- 4-3-']], organ: PAD, lead: SPACE },
  shuffle: { ...TURN, bass: [['1--1 3--3 5--5 6--5', '8--8 6--5 5--3 3--1'], ['1--1 1--1 3--3 5--5', '1--1 1--1 6--5 3--2'], ['1--- 5--5 6--- 5--3', '1--- 5--5 8--- 5--3']], organ: ['...x ...x ...x ...x', 'X--- .... X..x ....', '...x ...X ...x ...X'], lead: ['x..x x..x x--- ....', '...x x--x x--- ....', 'x--x ...x x..x x---'] },
  punk: { ...SONG, bass: [['1.1. 1.1. 1.1. 1.1.', '1.1. 1.1. 5.5. 5.5.'], ['1.1. 1.1. 3.3. 3.3.', '1.1. 1.1. 4.4. 5.5.'], ['1.1. 1.1. 1.1. 8.8.', '1.1. 1.1. 1.1. 3.2.']], organ: ['X.x. X.x. X.x. X.x.', 'X--- ---- X--- ----', '..X. ..X. ..X. ..X.'], lead: DRIVE },
  pop: { ...SONG, bass: [['1--- --1- 1--- 5---', '1--- --1- 1--- 3---'], ['1.1. 1.1. 1.1. 1.1.', '1.1. 1.1. 1.1. 5.3.'], ['1--- ..1- 3--- 5---', '1--- ..1- 5--- 2---']], organ: PAD, lead: SING },
  ballad: { ...SONG, bass: [['1--- ---- ..1- 5---', '1--- ---- ..5- 3---'], ['1--- 5--- 8--- 5---', '1--- 5--- 3--- 2---'], ['1--- ---- 5--- ----', '1--- ---- 5--- 3---']], organ: PAD, lead: SPACE },
  // ── Funk and soul
  funk16: { ...RIFF, bass: [['1..1 ..8. .55. 7.8.', '1..1 ..8. .5.4 .3.1'], ['1... 8.1. .13. 4.5.', '1... 8.1. .17. 5.3.'], ['1.1. .... .13. .5.8', '1.1. .... .1b. .b.1']], organ: ['...x .x.. ...x .x..', '.x.x .... .x.x ..x.', '..x. .x.x .... .x..'], seventh: true, lead: SYNC },
  motown: { ...SONG, bass: [['1-.1 ..3- 5-.5 6-5-', '1-.1 ..3- 5-.3 2-..'], ['1-1. .5.8 ..5. 3.5.', '1-1. .5.8 ..6. 5.3.'], ['1--1 3-5- 1--1 5-3-', '1--1 3-5- 6--5 3-2-']], organ: ['.... X... .... X...', '..x. x... ..x. x...', 'X... x.x. .... x...'], lead: SING },
  disco: { ...SONG, bass: [['1.8. 1.8. 1.8. 1.8.', '1.8. 1.8. 5.8. 5.3.'], ['1-.1 ..8. 1-.1 ..5.', '1-.1 ..8. 3-.4 ..5.'], ['1.1. 8.1. 5.5. 8.5.', '1.1. 8.1. 3.3. 4.5.']], organ: ['..X. ..X. ..X. ..X.', 'X..x ..x. ..x. ....', '..x. X... ..x. X...'], seventh: true, lead: SYNC },
  // ── Africa
  afrobeat: { ...RIFF, bass: [['1.1. ..3. 4.3. 1...', '1.1. ..3. 4.5. 4.3.'], ['1..1 .1.. b.1. ....', '1..1 .1.. 3.1. b...'], ['..1. 1.3. ..4. 3.1.', '..1. 1.3. ..b. v.b.']], organ: ['..x. x..x ..x. x...', 'x..x ..x. ..x. x...', '.x.x ..x. .x.x ....'], seventh: true, lead: SYNC },
  afrobeats: { ...SONG, bass: [['1--- ..1- ..1- ....', '1--- ..1- ..5- 3-..'], ['1-.1 ..1- ..3- 5-..', '1-.1 ..1- ..4- 3-..'], ['1--1 --1- --5- ....', '1--1 --1- --3- ....']], organ: ['...x ..x. ...x ..x.', 'X--- --x- ---- ----', '..x. .x.. ..x. .x..'], lead: SYNC },
  highlife: { ...TURN, bass: [['1-.. 3-5- ..5- 3-..', '1-.. 3-5- ..6- 5-..'], ['1-1. .3.5 ..8. 5...', '1-1. .3.5 ..4. 3...'], ['1--5 --8- 5--- 3---', '1--5 --8- 6--- 5---']], organ: OFFBEAT, lead: DRIVE },
  // ── Electronic
  house: { ...SONG, bass: [['..1. ..1. ..1. ..1.', '..1. ..1. ..3. ..5.'], ['1..1 ..1. .1.. 1.3.', '1..1 ..1. .1.. b.1.'], ['..1- .1.. ..1- 5-..', '..1- .1.. ..1- 3-..']], organ: STABS, seventh: true, lead: SYNC },
  techno: { ...DUB, bass: [['..11 ..11 ..11 ..11', '..11 ..11 ..11 ..13'], ['.1.1 .1.1 .1.1 .1.1', '.1.1 .1.1 .1.1 .b.1'], ['..1. ..1. ..1. ..1.', '..1. ..1. ..1. ..8.']], organ: ['...x ..x. .... ....', '..x. .... ..x. ....', '...x .... ...x ..x.'], lead: ['x... .... ..x. ....', '..x. ..x. .... x...', 'x..x .... x..x ....'] },
  jungle: { ...DUB, bass: [['1--- ---- ..1- 3---', '1--- ---- 5--- 3---'], ['1--- --1- ---- b---', '1--- --1- ---- v---'], ['1-.. 1--- .... 8-5-', '1-.. 1--- .... 3-1-']], organ: PAD, seventh: true, lead: SPACE },
  dnb: { ...RIFF, bass: [['1--- ---- ..1- --3-', '1--- ---- ..1- --b-'], ['1--1 --.. ..1- ....', '1--1 --.. ..5- 3---'], ['1--- --.. 1-1- ..b-', '1--- --.. 3-3- ..1-']], organ: PAD, seventh: true, lead: SPACE },
  // ── Latin
  reggaeton: { ...SONG, bass: [['1--1 --1- 1--1 --1-', '1--1 --1- 5--5 --3-'], ['1--- ..1. 1--- ..1.', '1--- ..1. 5--- ..3.'], ['1..1 ..1. 5..5 ..1.', '1..1 ..1. 3..3 ..5.']], organ: ['...x ..x. ...x ..x.', 'X--- ---- ---- ----', '..x. ..x. ..x. ..x.'], lead: SYNC },
  cumbia: { ...TURN, bass: [['1--- 3-5- 1--- 3-5-', '1--- 3-5- 8--- 5-3-'], ['1--- 5-5- 1--- 5-5-', '1--- 5-5- 3--- 5-5-'], ['1-.. 5-8- 5-.. 5-3-', '1-.. 5-8- 5-.. 3-2-']], organ: OFFBEAT, lead: SING },
  salsa: { ...TURN, bass: [['...1 --5- ---8 --5-', '---1 --5- ---3 --5-'], ['1--- --5- --8- ----', '---- --5- --8- ----'], ['1--5 --8- ---5 --8-', '---5 --8- ---3 --2-']], organ: ['x..x .x.x ..x. x.x.', '..x. x.x. x.x. x.x.', 'x.x. .x.x .x.x .x.x'], lead: SYNC },
}

const SCALE: Record<Mode, number[]> = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11] }
const PENTA: Record<Mode, number[]> = { minor: [0, 3, 5, 7, 10], major: [0, 2, 4, 7, 9] }
/** Degrees whose chord is diminished in that mode: the neighbour that plays the same part. */
const SOUND: Record<Mode, Record<number, number>> = { minor: { 2: 7 }, major: { 7: 5 } }

export const LINE_BARS = 4

const mod = (n: number, m: number) => ((n % m) + m) % m
const clean = (bar: string) => bar.replace(/\s+/g, '')

/** A small seeded random source: the same seed always gives the same line. */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const hash = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261)

/** The triad (and seventh) on a degree, in semitones from the tonic, all inside the key. */
function chord(degree: number, mode: Mode): { root: number; third: number; fifth: number; seventh: number } {
  const d = (SOUND[mode][degree] ?? degree) - 1
  const at = (i: number) => SCALE[mode][i % 7] + 12 * Math.floor(i / 7)
  return { root: at(d), third: at(d + 2), fifth: at(d + 4), seventh: at(d + 6) }
}

/** The note of the key nearest to a pitch (the lower one on a tie). */
function inKey(semis: number, mode: Mode): number {
  for (const off of [0, -1, 1]) if (SCALE[mode].includes(mod(semis + off, 12))) return semis + off
  return semis
}

/** The steps of a bar that start a note, with how many steps each lasts. */
function events(bar: string): { step: number; char: string; steps: number }[] {
  const line = clean(bar)
  const out: { step: number; char: string; steps: number }[] = []
  for (let i = 0; i < 16; i++) {
    const c = line[i]
    if (c === '-' && out.length && out[out.length - 1].step + out[out.length - 1].steps === i) out[out.length - 1].steps++
    else if (c && c !== '.' && c !== '-') out.push({ step: i, char: c, steps: 1 })
  }
  return out
}

/** The chords a style moves on, for a take (1, 2 or 4 bars). */
export function progression(style: string, mode: Mode, take: number): number[] {
  const list = (FEELS[style] ?? FEELS['one-drop'])[mode]
  return list[mod(take, list.length)].slice()
}

const chordOf = (prog: number[], bar: number, mode: Mode) => chord(prog[bar % prog.length], mode)

function bass(feel: Feel, r: LineRecipe, mode: Mode, rnd: () => number): Note[] {
  const figure = feel.bass[r.take % feel.bass.length]
  const wild = Math.min(0.5, Math.floor(r.take / feel.bass.length) * 0.2) // later takes move further from the written figure
  const swaps = new Map<string, string>()
  const notes: Note[] = []
  for (let bar = 0; bar < LINE_BARS; bar++) {
    const c = chordOf(r.prog, bar, mode)
    // a chord high in the key is played below the tonic: the line stays in the low octave
    const root = c.root > 5 ? c.root - 12 : c.root
    const pitchOf: Record<string, number> = {
      1: root,
      2: inKey(root + 2, mode),
      3: root + (c.third - c.root),
      4: inKey(root + 5, mode),
      5: root + (c.fifth - c.root),
      6: inKey(root + 9, mode),
      7: inKey(root + 10, mode),
      8: root + 12,
      v: root + (c.fifth - c.root) - 12,
      b: inKey(root - 2, mode),
    }
    const half = bar % 2
    const list = events(figure[half])
    list.forEach((e, i) => {
      let char = e.char
      if (i > 0 && wild) {
        // the same change comes back every time the figure does: it stays a riff
        const key = half + ':' + e.step
        if (!swaps.has(key)) swaps.set(key, rnd() < wild ? ['1', '3', '5', '8', '4', 'v'][Math.floor(rnd() * 6)] : char)
        char = swaps.get(key)!
      }
      let pitch = pitchOf[char] ?? root
      // the last note before another chord leads into it
      const next = chordOf(r.prog, bar + 1, mode)
      if (i === list.length - 1 && e.step >= 10 && next.root !== c.root && i > 0) {
        const to = next.root > 5 ? next.root - 12 : next.root
        pitch = inKey(to + (pitch > to ? 2 : -2), mode)
      }
      if (pitch < -7) pitch += 12 // under that a sound system only moves air
      const strong = e.step % 4 === 0
      notes.push({ beat: bar * 4 + e.step / 4, length: (e.steps / 4) * (e.steps > 1 ? 0.92 : 0.8), pitch, vel: (strong ? 0.9 : 0.78) + (rnd() - 0.5) * 0.06 })
    })
  }
  return notes
}

function organ(feel: Feel, r: LineRecipe, mode: Mode, rnd: () => number): Note[] {
  const pattern = feel.organ[r.take % feel.organ.length]
  // later takes sit the hand higher or lower
  const low = [2, -1, 5][Math.floor(r.take / feel.organ.length) % 3]
  const notes: Note[] = []
  for (let bar = 0; bar < LINE_BARS; bar++) {
    const c = chordOf(r.prog, bar, mode)
    const tones = [c.root, c.third, c.fifth, ...(feel.seventh ? [c.seventh] : [])]
    // the inversion that stays inside one octave: chords move with the fewest jumps
    const hand = tones.map((t) => low + mod(t - low, 12)).sort((a, b) => a - b)
    for (const e of events(pattern)) {
      const left = e.char === 'l'
      const vel = (e.char === 'X' ? 0.6 : left ? 0.32 : 0.42) + (rnd() - 0.5) * 0.05
      const length = e.steps > 1 ? (e.steps / 4) * 0.95 : left ? 0.14 : 0.2
      for (const pitch of left ? hand.slice(0, 2) : hand) notes.push({ beat: bar * 4 + e.step / 4, length, pitch, vel })
    }
  }
  return notes
}

/**
 * A four bar melody: a call (bars 1 and 2), the call's first bar again a little changed, and an answer that
 * comes home. It walks the pentatonic of the key; strong beats land on a note of the chord.
 */
function lead(feel: Feel, r: LineRecipe, mode: Mode, rnd: () => number): Note[] {
  const scale = PENTA[mode]
  const at = (i: number) => scale[mod(i, scale.length)] + 12 * Math.floor(i / scale.length)
  const call = feel.lead[r.take % feel.lead.length]
  const other = feel.lead[(r.take + 1) % feel.lead.length]
  const steps = [-1, 1, 1, -1, 2, -2, 0]
  const first: number[] = [] // the moves of bar 1, for its return in bar 3
  const notes: Note[] = []
  let i = Math.floor(rnd() * 5)
  for (let bar = 0; bar < LINE_BARS; bar++) {
    const c = chordOf(r.prog, bar, mode)
    const tones = [c.root, c.third, c.fifth].map((t) => mod(t, 12))
    const list = events(bar % 2 ? other : call)
    list.forEach((e, n) => {
      if (bar === 2 && first[n] !== undefined && rnd() < 0.85) i = first[n]
      else i += steps[Math.floor(rnd() * steps.length)]
      if (i > 7) i -= 2
      if (i < -2) i += 2
      const last = bar === LINE_BARS - 1 && n === list.length - 1
      if (last) i = i > 3 ? 5 : 0
      if (bar === 0) first[n] = i
      let pitch = at(i)
      // a strong or a long note belongs to the chord
      if (!last && (e.step % 8 === 0 || e.steps >= 4) && !tones.includes(mod(pitch, 12))) {
        const near = [1, -1, 2, -2, 3, -3].map((o) => pitch + o).find((p) => tones.includes(mod(p, 12)))
        if (near !== undefined) pitch = near
      }
      notes.push({ beat: bar * 4 + e.step / 4, length: (e.steps / 4) * (e.steps > 1 ? 0.94 : 0.8), pitch, vel: (e.step % 4 === 0 ? 0.72 : 0.6) + (rnd() - 0.5) * 0.08 })
    })
  }
  return notes
}

/** A line of LINE_BARS bars, its pitches in semitones from the tonic of the track's register. */
export function makeLine(track: TrackId, recipe: LineRecipe, mode: Mode): Note[] {
  const feel = FEELS[recipe.style] ?? FEELS['one-drop']
  const rnd = random(hash(recipe.style + track) + recipe.take * 7919)
  return (track === 'bass' ? bass : track === 'organ' ? organ : lead)(feel, recipe, mode, rnd)
}

/** A loop's note moved between minor and major: the third, the sixth and the seventh change, the rest stays. */
export function changeMode(semis: number, from: Mode, to: Mode): number {
  const i = SCALE[from].indexOf(mod(semis, 12))
  return i < 0 ? semis : semis + SCALE[to][i] - SCALE[from][i]
}

for (const g of GENRES) for (const s of g.styles) if (!(s.id in FEELS)) throw new Error('lines: no lines for the style ' + s.id)
