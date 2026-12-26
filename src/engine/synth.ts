import { renderString, type StringKind } from './strings'

/**
 * The sounds of the JAM instruments, all made here (no samples): oscillators through a filter for the
 * electric ones, worked-out strings (strings.ts) for the acoustic ones. Each track has its own set:
 *
 *   BASS   sub, finger, pick, upright, slap, synth, acid, 808, keyboard (piseiro), organ (house), reese
 *   KEYS   organ (the reggae bubble), rock organ, piano, electric piano, clav, strings, accordion, keyboard
 *          (piseiro), brass, stab, pad, nylon guitar, marimba
 *   LEAD   saw, square, melodica, flute, horns, guitar, bell, sanfona, keyboard (piseiro), trumpet, cavaco,
 *          whistle, pluck, steel pan, distorted guitar
 *
 * Every source's detune also takes the track's pitch bend and vibrato, so the wheels of a MIDI keyboard
 * move the notes already sounding.
 */
export type SoundId =
  | 'sub' | 'finger' | 'pick' | 'upright' | 'slap' | 'synth' | 'acid' | '808' | 'key-bass' | 'organ-bass' | 'reese'
  | 'organ' | 'rock-organ' | 'piano' | 'epiano' | 'clav' | 'strings' | 'accordion' | 'keyboard' | 'brass' | 'stab' | 'pad' | 'nylon' | 'marimba'
  | 'saw' | 'square' | 'melodica' | 'flute' | 'horns' | 'guitar' | 'bell'
  | 'sanfona' | 'piseiro' | 'trumpet' | 'cavaco' | 'whistle' | 'pluck' | 'steelpan' | 'distorted'

export interface Voice {
  /** Starts the release at `when` (AudioContext time); the voice ends by itself after it. */
  release(when: number): void
  /** Silent at once (PANIC, voice stolen). */
  kill(): void
  readonly started: number
  onended: (() => void) | null
}

interface Env {
  attack: number
  decay: number
  sustain: number
  release: number
}

interface Layer {
  /** A plain wave, or the levels of its harmonics 1, 2, 3… */
  wave: OscillatorType | number[]
  /** Times the note's pitch. */
  ratio?: number
  cents?: number
  gain?: number
}

interface Patch {
  id: SoundId
  label: string
  hint: string
  /** How loud, so the sounds of a track sit at about the same level. */
  gain: number
  env: Env
  layers?: Layer[]
  /** Low-pass: where it opens to and settles, times the note's pitch plus a fixed part (Hz), by how hard the note is. */
  lp?: { open: [number, number]; rest: [number, number]; attack: number; decay: number; q: number }
  /** FM: a sine on the pitch of the first layer. */
  fm?: { ratio: number; index: number; decay: number }
  /** Air in the sound (flute, melodica), 0…1. */
  breath?: number
  /** Vibrato of the player's own (cents), coming in after the note starts. */
  vibrato?: number
  string?: StringKind
  /** Starts this many semitones off and falls into the note in `time` seconds (808, a scooped lead). */
  drop?: { semis: number; time: number }
  /** 0…1 saturation. */
  drive?: number
  /** What the body or the bell of the instrument brings out: [Hz, dB, Q]. */
  peaks?: [number, number, number][]
  /** The strike before the note: level, colour (Hz), decay (s). */
  strike?: [number, number, number]
}

/** Drawbars 16' 8' 5⅓' 4' 2⅔' 2' as harmonics 1 2 3 4 6 8 of the 16' pitch. */
const BUBBLE = [0.8, 1, 0.55, 0.35, 0, 0.18, 0, 0.12]
const FULL_ORGAN = [0.9, 1, 0.9, 0.7, 0, 0.5, 0, 0.6, 0, 0.35, 0, 0.35, 0, 0, 0, 0.4]
const REED = [1, 0.55, 0.75, 0.3, 0.5, 0.2, 0.3, 0.12, 0.16, 0.06, 0.08]

/** An accordion reed: strong odd harmonics, a long bright tail. */
const ACCORDION = [1, 0.7, 0.85, 0.5, 0.6, 0.35, 0.45, 0.22, 0.3, 0.15, 0.2, 0.1, 0.13, 0.07, 0.09, 0.05]

const STRING_ENV: Env = { attack: 0.001, decay: 1, sustain: 1, release: 0.08 }

export const PATCHES: Record<'bass' | 'organ' | 'lead', Patch[]> = {
  bass: [
    {
      id: 'sub', label: 'SUB', hint: 'Round and deep, for the sound system', gain: 0.6,
      env: { attack: 0.006, decay: 0.35, sustain: 0.75, release: 0.07 },
      layers: [{ wave: 'sine' }, { wave: 'triangle', gain: 0.25 }],
      lp: { open: [6, 300], rest: [3, 0], attack: 0, decay: 0.24, q: 0.8 },
    },
    { id: 'finger', label: 'FINGER', hint: 'Electric bass played with the fingers', gain: 0.85, env: STRING_ENV, string: 'finger' },
    { id: 'pick', label: 'PICK', hint: 'Electric bass with a pick: more attack', gain: 0.8, env: STRING_ENV, string: 'pick' },
    { id: 'upright', label: 'UPRIGHT', hint: 'Acoustic double bass: woody and short', gain: 0.95, env: STRING_ENV, string: 'upright' },
    {
      id: 'synth', label: 'SYNTH', hint: 'Fat analogue bass', gain: 0.36,
      env: { attack: 0.004, decay: 0.4, sustain: 0.7, release: 0.09 },
      layers: [{ wave: 'sawtooth', cents: -6 }, { wave: 'sawtooth', cents: 6, gain: 0.8 }, { wave: 'square', ratio: 0.5, gain: 0.5 }],
      lp: { open: [10, 700], rest: [3, 60], attack: 0.004, decay: 0.45, q: 4 },
    },
    {
      id: 'acid', label: 'ACID', hint: 'Squelchy, with the filter singing', gain: 0.38,
      env: { attack: 0.003, decay: 0.5, sustain: 0.6, release: 0.05 },
      layers: [{ wave: 'sawtooth' }],
      lp: { open: [18, 1600], rest: [3, 120], attack: 0.003, decay: 0.3, q: 15 },
    },
    { id: 'slap', label: 'SLAP', hint: 'Funk bass, thumb and pop', gain: 0.8, env: STRING_ENV, string: 'slap', peaks: [[500, -5, 0.9], [3200, 5, 1]] },
    {
      id: '808', label: '808', hint: 'The long trap sub, falling into the note, with grit to be heard on small speakers', gain: 0.5,
      env: { attack: 0.003, decay: 2.4, sustain: 0.35, release: 0.12 },
      layers: [{ wave: 'sine' }],
      drop: { semis: 14, time: 0.05 }, drive: 0.35,
    },
    {
      id: 'key-bass', label: 'KEY BASS', hint: 'The piseiro bass: the left hand of the arranger keyboard, short and round with a click', gain: 0.5,
      env: { attack: 0.002, decay: 0.45, sustain: 0.45, release: 0.05 },
      layers: [{ wave: 'triangle' }, { wave: 'square', gain: 0.28 }, { wave: 'sine', ratio: 2, gain: 0.2 }],
      lp: { open: [14, 900], rest: [4, 120], attack: 0, decay: 0.16, q: 1.6 },
      strike: [0.12, 1800, 0.012], drive: 0.15,
    },
    {
      id: 'organ-bass', label: 'ORGAN BASS', hint: 'The hollow 90s house bass', gain: 0.5,
      env: { attack: 0.002, decay: 0.3, sustain: 0.4, release: 0.05 },
      layers: [{ wave: 'sine' }, { wave: 'sine', ratio: 2, gain: 0.6 }, { wave: 'sine', ratio: 3, gain: 0.25 }],
      fm: { ratio: 2, index: 0.9, decay: 0.12 },
      strike: [0.1, 1400, 0.01],
    },
    {
      id: 'reese', label: 'REESE', hint: 'Detuned saws that growl under jungle and drum & bass', gain: 0.32,
      env: { attack: 0.01, decay: 0.4, sustain: 0.9, release: 0.09 },
      layers: [{ wave: 'sawtooth', cents: -17 }, { wave: 'sawtooth', cents: 15 }, { wave: 'sine', gain: 0.9 }],
      lp: { open: [5, 420], rest: [4, 260], attack: 0.05, decay: 0.6, q: 1.4 }, drive: 0.25,
    },
  ],
  organ: [
    {
      id: 'organ', label: 'ORGAN', hint: 'The reggae bubble: short, round drawbars', gain: 0.32,
      env: { attack: 0.004, decay: 0.1, sustain: 1, release: 0.035 },
      layers: [{ wave: BUBBLE, ratio: 0.5 }],
    },
    {
      id: 'rock-organ', label: 'ROCK ORGAN', hint: 'All drawbars out, with a slow spin', gain: 0.24,
      env: { attack: 0.004, decay: 0.1, sustain: 1, release: 0.05 },
      layers: [{ wave: FULL_ORGAN, ratio: 0.5, cents: -4 }, { wave: FULL_ORGAN, ratio: 0.5, cents: 5, gain: 0.6 }],
      vibrato: 7,
    },
    { id: 'piano', label: 'PIANO', hint: 'Acoustic piano', gain: 0.5, env: { attack: 0.001, decay: 1, sustain: 1, release: 0.14 }, string: 'piano' },
    {
      id: 'epiano', label: 'E-PIANO', hint: 'Electric piano: soft bells, bites when hit hard', gain: 0.36,
      env: { attack: 0.002, decay: 2.4, sustain: 0.12, release: 0.16 },
      layers: [{ wave: 'sine' }, { wave: 'sine', ratio: 2, gain: 0.12 }],
      fm: { ratio: 1, index: 1.6, decay: 0.5 },
    },
    {
      id: 'clav', label: 'CLAV', hint: 'Funky and percussive', gain: 0.34,
      env: { attack: 0.001, decay: 0.7, sustain: 0, release: 0.04 },
      layers: [{ wave: [1, 0.2, 0.8, 0.7, 0.2, 0.7, 0.6, 0.2, 0.5, 0.45, 0.15, 0.4, 0.3, 0.1, 0.25] }],
      lp: { open: [10, 2600], rest: [3, 500], attack: 0.001, decay: 0.3, q: 2 },
    },
    {
      id: 'strings', label: 'STRINGS', hint: 'A slow string section, for long chords', gain: 0.17,
      env: { attack: 0.16, decay: 0.5, sustain: 0.9, release: 0.35 },
      layers: [{ wave: 'sawtooth', cents: -9 }, { wave: 'sawtooth', cents: 1 }, { wave: 'sawtooth', cents: 10 }],
      lp: { open: [3, 1500], rest: [3, 1100], attack: 0.25, decay: 1, q: 0.6 },
    },
    {
      id: 'accordion', label: 'ACCORDION', hint: 'The sanfona of the forró: three reeds beating against each other', gain: 0.18,
      env: { attack: 0.014, decay: 0.12, sustain: 0.88, release: 0.045 },
      layers: [{ wave: ACCORDION }, { wave: ACCORDION, cents: 13, gain: 0.8 }, { wave: ACCORDION, cents: -12, gain: 0.7 }],
      lp: { open: [8, 3600], rest: [6, 2800], attack: 0.03, decay: 0.3, q: 0.6 },
      peaks: [[850, 4, 1.2], [2400, 4, 1.4]], breath: 0.03,
    },
    {
      id: 'keyboard', label: 'PISEIRO', hint: 'The chords of the piseiro keyboard: brass and accordion in one, short and bright', gain: 0.22,
      env: { attack: 0.005, decay: 0.22, sustain: 0.6, release: 0.045 },
      layers: [{ wave: 'sawtooth', cents: -8 }, { wave: 'square', cents: 7, gain: 0.45 }, { wave: ACCORDION, ratio: 2, gain: 0.3 }],
      lp: { open: [9, 3800], rest: [5, 1700], attack: 0.006, decay: 0.16, q: 1.2 }, peaks: [[1700, 4, 1.1]],
    },
    {
      id: 'brass', label: 'BRASS', hint: 'Synth brass for hits and fanfares', gain: 0.2,
      env: { attack: 0.018, decay: 0.3, sustain: 0.75, release: 0.08 },
      layers: [{ wave: 'sawtooth', cents: -10 }, { wave: 'sawtooth', cents: 9 }],
      lp: { open: [9, 2600], rest: [4, 900], attack: 0.045, decay: 0.3, q: 1.4 }, peaks: [[1300, 3, 1]],
    },
    {
      id: 'stab', label: 'STAB', hint: 'The rave and house chord hit', gain: 0.21,
      env: { attack: 0.002, decay: 0.42, sustain: 0.08, release: 0.09 },
      layers: [{ wave: 'sawtooth', cents: -12 }, { wave: 'sawtooth', cents: 12 }, { wave: 'square', ratio: 0.5, gain: 0.4 }],
      lp: { open: [12, 3400], rest: [3, 380], attack: 0, decay: 0.22, q: 3 },
    },
    {
      id: 'pad', label: 'PAD', hint: 'Wide and slow, a cloud behind everything', gain: 0.2,
      env: { attack: 0.3, decay: 0.8, sustain: 0.85, release: 0.6 },
      layers: [{ wave: 'triangle', cents: -11 }, { wave: 'sawtooth', cents: 9, gain: 0.35 }, { wave: 'sine', ratio: 2, cents: 5, gain: 0.3 }],
      lp: { open: [3, 1300], rest: [3, 800], attack: 0.5, decay: 1.5, q: 0.8 },
    },
    { id: 'nylon', label: 'NYLON', hint: 'The violão: nylon strings and fingers', gain: 0.55, env: { ...STRING_ENV, release: 0.12 }, string: 'nylon' },
    {
      id: 'marimba', label: 'MARIMBA', hint: 'Wooden bars, short and warm', gain: 0.32,
      env: { attack: 0.001, decay: 0.75, sustain: 0, release: 0.12 },
      layers: [{ wave: 'sine' }, { wave: 'sine', ratio: 3.93, gain: 0.16 }],
      strike: [0.25, 1500, 0.012],
    },
  ],
  lead: [
    {
      id: 'saw', label: 'SAW', hint: 'Two saws, opening on every note', gain: 0.28,
      env: { attack: 0.01, decay: 0.3, sustain: 0.6, release: 0.18 },
      layers: [{ wave: 'sawtooth', cents: -7 }, { wave: 'sawtooth', cents: 7 }],
      lp: { open: [0, 4100], rest: [0, 1400], attack: 0.03, decay: 0.45, q: 2 },
    },
    {
      id: 'square', label: 'SQUARE', hint: 'Hollow, like an old game or a steppers lead', gain: 0.26,
      env: { attack: 0.005, decay: 0.3, sustain: 0.75, release: 0.1 },
      layers: [{ wave: 'square' }],
      lp: { open: [8, 1500], rest: [6, 600], attack: 0.005, decay: 0.4, q: 1 },
    },
    {
      id: 'melodica', label: 'MELODICA', hint: 'Blown reeds, far east style', gain: 0.3,
      env: { attack: 0.035, decay: 0.2, sustain: 0.9, release: 0.07 },
      layers: [{ wave: REED, cents: -3 }, { wave: REED, cents: 4, gain: 0.5 }],
      lp: { open: [4, 2200], rest: [4, 1700], attack: 0.05, decay: 0.3, q: 0.7 },
      breath: 0.05, vibrato: 9,
    },
    {
      id: 'flute', label: 'FLUTE', hint: 'Soft, with air', gain: 0.42,
      env: { attack: 0.05, decay: 0.2, sustain: 0.9, release: 0.1 },
      layers: [{ wave: [1, 0.28, 0.1, 0.04] }],
      breath: 0.16, vibrato: 11,
    },
    {
      id: 'horns', label: 'HORNS', hint: 'A brass section: short stabs or long notes', gain: 0.26,
      env: { attack: 0.025, decay: 0.25, sustain: 0.8, release: 0.08 },
      layers: [{ wave: 'sawtooth', cents: -8 }, { wave: 'sawtooth', cents: 5 }, { wave: 'sawtooth', ratio: 0.5, gain: 0.5 }],
      lp: { open: [6, 1400], rest: [4, 500], attack: 0.06, decay: 0.35, q: 0.9 },
      vibrato: 4,
    },
    { id: 'guitar', label: 'GUITAR', hint: 'Plucked strings, for skanks and licks', gain: 0.85, env: { ...STRING_ENV, release: 0.06 }, string: 'guitar' },
    {
      id: 'bell', label: 'BELL', hint: 'Bright and ringing', gain: 0.3,
      env: { attack: 0.001, decay: 2.2, sustain: 0, release: 0.5 },
      layers: [{ wave: 'sine' }],
      fm: { ratio: 3.5, index: 2.4, decay: 0.9 },
    },
    {
      id: 'sanfona', label: 'SANFONA', hint: 'The accordion as a solo voice, bellows and all', gain: 0.24,
      env: { attack: 0.018, decay: 0.15, sustain: 0.9, release: 0.05 },
      layers: [{ wave: ACCORDION }, { wave: ACCORDION, cents: 14, gain: 0.85 }, { wave: ACCORDION, ratio: 2, cents: -9, gain: 0.35 }],
      lp: { open: [7, 4200], rest: [6, 3400], attack: 0.03, decay: 0.3, q: 0.6 },
      peaks: [[900, 4, 1.2], [2600, 5, 1.4]], breath: 0.04, vibrato: 7,
    },
    {
      id: 'piseiro', label: 'PISEIRO', hint: 'The lead of the pisadinha: a bright keyboard that cries on the long notes', gain: 0.22,
      env: { attack: 0.004, decay: 0.2, sustain: 0.8, release: 0.06 },
      layers: [{ wave: 'sawtooth', cents: -4 }, { wave: 'square', cents: 5, gain: 0.5 }, { wave: 'sawtooth', ratio: 2, cents: 3, gain: 0.28 }],
      lp: { open: [8, 5200], rest: [6, 3000], attack: 0.004, decay: 0.2, q: 1.4 },
      peaks: [[1800, 5, 1.2]], vibrato: 22, drop: { semis: -1, time: 0.035 },
    },
    {
      id: 'trumpet', label: 'TRUMPET', hint: 'One trumpet out front', gain: 0.36,
      env: { attack: 0.02, decay: 0.16, sustain: 0.85, release: 0.06 },
      layers: [{ wave: [0.7, 1, 0.95, 0.8, 0.65, 0.5, 0.38, 0.28, 0.2, 0.14, 0.1] }],
      lp: { open: [7, 2600], rest: [5, 1500], attack: 0.035, decay: 0.25, q: 0.8 },
      peaks: [[1200, 4, 1.3], [2500, 3, 1.5]], breath: 0.03, vibrato: 12, drop: { semis: -0.7, time: 0.03 },
    },
    { id: 'cavaco', label: 'CAVACO', hint: 'The cavaquinho: small, steel and quick', gain: 0.95, env: { ...STRING_ENV, release: 0.05 }, string: 'cavaco' },
    {
      id: 'whistle', label: 'WHISTLE', hint: 'A whistled hook, sliding into the note', gain: 0.34,
      env: { attack: 0.03, decay: 0.2, sustain: 0.9, release: 0.09 },
      layers: [{ wave: 'sine', ratio: 2 }, { wave: 'sine', ratio: 4, gain: 0.05 }],
      breath: 0.1, vibrato: 16, drop: { semis: -1.5, time: 0.05 },
    },
    {
      id: 'pluck', label: 'PLUCK', hint: 'A short synth pluck, for arpeggios', gain: 0.34,
      env: { attack: 0.002, decay: 0.5, sustain: 0.05, release: 0.14 },
      layers: [{ wave: 'sawtooth', cents: -6 }, { wave: 'square', cents: 6, gain: 0.5 }],
      lp: { open: [12, 3000], rest: [2, 300], attack: 0, decay: 0.2, q: 2.5 },
    },
    {
      id: 'steelpan', label: 'STEEL PAN', hint: 'Caribbean pan, sweet and round', gain: 0.3,
      env: { attack: 0.002, decay: 1.1, sustain: 0, release: 0.2 },
      layers: [{ wave: 'sine' }, { wave: 'sine', ratio: 2.01, gain: 0.5 }, { wave: 'sine', ratio: 3.02, gain: 0.18 }],
      fm: { ratio: 2, index: 0.8, decay: 0.12 }, strike: [0.12, 2600, 0.01],
    },
    {
      id: 'distorted', label: 'DISTORTED', hint: 'An electric guitar into a loud amp', gain: 0.3,
      env: { ...STRING_ENV, release: 0.07 }, string: 'guitar',
      drive: 1, peaks: [[900, 4, 0.9], [5200, -14, 0.7]], vibrato: 8,
    },
  ],
}

const ALL = new Map(Object.values(PATCHES).flat().map((p) => [p.id, p]))
export const patch = (id: SoundId): Patch => ALL.get(id)!

/** What EDIT SOUND does to each note: 0 / 1 / 0 leaves the sound as it is. */
export interface NoteShape {
  /** 0…1: a slower start (up to 0.6 s). */
  attack: number
  /** 0.1…1: how much of the note rings; less is tighter. */
  decay: number
  /** 0…1: a longer end (up to 2 s). */
  release: number
}

const waves = new WeakMap<BaseAudioContext, Map<number[], PeriodicWave>>()
function waveOf(ctx: BaseAudioContext, harmonics: number[]): PeriodicWave {
  let of = waves.get(ctx)
  if (!of) waves.set(ctx, (of = new Map()))
  let w = of.get(harmonics)
  if (!w) {
    w = ctx.createPeriodicWave(new Float32Array(harmonics.length + 1), new Float32Array([0, ...harmonics]))
    of.set(harmonics, w)
  }
  return w
}

/** Strings are worked out every third note; the ones between are played from the nearest. */
const strings = new Map<string, AudioBuffer>()
const rootOf = (note: number) => Math.round(note / 3) * 3
function stringOf(kind: StringKind, root: number, rate: number): AudioBuffer {
  const key = `${kind} ${root} ${rate}`
  let b = strings.get(key)
  if (!b) {
    const data = renderString(kind, hz(root), rate)
    b = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: rate })
    b.copyToChannel(data, 0)
    strings.set(key, b)
  }
  return b
}

/** Works out the strings a sound needs from `low` to `high`, a note at a time, so the first notes are not late. */
export function warm(id: SoundId, low: number, high: number, rate: number): void {
  const kind = patch(id).string
  if (!kind) return
  const next = (root: number) => {
    if (root > rootOf(high)) return
    stringOf(kind, root, rate)
    setTimeout(() => next(root + 3), 10)
  }
  setTimeout(() => next(rootOf(low)), 0)
}

let air: AudioBuffer | null = null
function airOf(rate: number): AudioBuffer {
  if (!air || air.sampleRate !== rate) {
    air = new AudioBuffer({ length: rate * 2, numberOfChannels: 1, sampleRate: rate })
    const d = air.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  }
  return air
}

const curves = new Map<number, Float32Array<ArrayBuffer>>()
function curveOf(drive: number): Float32Array<ArrayBuffer> {
  let c = curves.get(drive)
  if (!c) {
    const k = 1 + drive * 9
    c = new Float32Array(1025)
    for (let i = 0; i < c.length; i++) c[i] = Math.tanh(k * (i / 512 - 1)) / Math.tanh(k)
    curves.set(drive, c)
  }
  return c
}

export const hz = (note: number) => 440 * Math.pow(2, (note - 69) / 12)

export interface VoiceInput {
  ctx: BaseAudioContext
  out: AudioNode
  /** Cents added to every source (pitch bend + vibrato). */
  detune: AudioNode
  note: number
  velocity: number // 0..1
  when: number
  shape?: NoteShape
}

export function playVoice(sound: SoundId, v: VoiceInput): Voice {
  const { ctx, when } = v
  const p = patch(sound)
  const { attack: slow, decay: ring, release: tail } = v.shape ?? { attack: 0, decay: 1, release: 0 }
  const attack = p.env.attack + slow * slow * 0.6
  const release = p.env.release + tail * tail * 2
  const f = hz(v.note)
  const amp = ctx.createGain()
  const peak = (0.25 + 0.75 * v.velocity) * p.gain
  const g = amp.gain
  g.setValueAtTime(0, when)
  g.linearRampToValueAtTime(peak, when + attack)
  if (ring < 1) g.setTargetAtTime(0, when + attack, 0.03 + ring * ring * 0.9)
  else if (p.env.sustain < 1) g.setTargetAtTime(peak * p.env.sustain, when + attack, p.env.decay / 3)
  amp.connect(v.out)

  let into: AudioNode = amp
  // Backwards from the output: sound ─► filter ─► drive ─► the body's peaks ─► level.
  for (const [freq, db, q] of p.peaks ?? []) {
    const b = ctx.createBiquadFilter()
    b.type = 'peaking'
    b.frequency.value = freq
    b.Q.value = q
    b.gain.value = db
    b.connect(into)
    into = b
  }
  if (p.drive) {
    const s = ctx.createWaveShaper()
    s.curve = curveOf(p.drive)
    s.oversample = '2x'
    s.connect(into)
    into = s
  }
  const filter = (type: BiquadFilterType, freq: number, q: number) => {
    const b = ctx.createBiquadFilter()
    b.type = type
    b.frequency.value = freq
    b.Q.value = q
    return b
  }
  if (p.lp) {
    const { open, rest, attack: up, decay, q } = p.lp
    const lp = filter('lowpass', 1000, q)
    const at = Math.min(16000, Math.max(120, (open[0] * f + open[1]) * (0.35 + 0.65 * v.velocity)))
    const to = Math.min(16000, Math.max(80, rest[0] * f + rest[1]))
    if (up > 0) {
      lp.frequency.setValueAtTime(Math.min(at, to), when)
      lp.frequency.linearRampToValueAtTime(at, when + up)
    } else lp.frequency.setValueAtTime(at, when)
    lp.frequency.setTargetAtTime(to, when + up, decay / 3)
    lp.connect(into)
    into = lp
  }

  const sources: AudioScheduledSourceNode[] = []
  const bent: AudioParam[] = []
  const bend = (param: AudioParam) => {
    v.detune.connect(param)
    bent.push(param)
  }
  /** The fall into the note, on top of a source's own detune. */
  const falls = (param: AudioParam, cents = 0) => {
    if (!p.drop) return
    param.setValueAtTime(cents + p.drop.semis * 100, when)
    param.setTargetAtTime(cents, when, p.drop.time / 3)
  }
  if (p.string) {
    const root = rootOf(v.note)
    const src = ctx.createBufferSource()
    src.buffer = stringOf(p.string, root, ctx.sampleRate)
    src.playbackRate.value = hz(v.note) / hz(root)
    bend(src.detune)
    // A soft note is a darker one.
    const lp = filter('lowpass', 900 + 11000 * v.velocity * v.velocity, 0.5)
    src.connect(lp).connect(into)
    src.start(when)
    sources.push(src)
  }
  for (const l of p.layers ?? []) {
    const o = ctx.createOscillator()
    if (typeof l.wave === 'string') o.type = l.wave
    else o.setPeriodicWave(waveOf(ctx, l.wave))
    o.frequency.value = f * (l.ratio ?? 1)
    o.detune.value = l.cents ?? 0
    falls(o.detune, l.cents)
    bend(o.detune)
    if (l.gain === undefined) o.connect(into)
    else {
      const level = ctx.createGain()
      level.gain.value = l.gain
      o.connect(level).connect(into)
    }
    o.start(when)
    sources.push(o)
  }
  if (p.fm) {
    const m = ctx.createOscillator()
    m.frequency.value = f * p.fm.ratio
    bend(m.detune)
    const depth = ctx.createGain()
    const most = p.fm.index * f * p.fm.ratio * (0.3 + 0.7 * v.velocity)
    depth.gain.setValueAtTime(most, when)
    depth.gain.setTargetAtTime(most * 0.15, when, p.fm.decay / 3)
    m.connect(depth).connect((sources[0] as OscillatorNode).frequency)
    m.start(when)
    sources.push(m)
  }
  if (p.vibrato) {
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 5.2
    const depth = ctx.createGain()
    depth.gain.setValueAtTime(0, when)
    depth.gain.setTargetAtTime(p.vibrato, when + 0.18, 0.15)
    lfo.connect(depth)
    for (const s of sources) depth.connect((s as OscillatorNode | AudioBufferSourceNode).detune)
    lfo.start(when)
    sources.push(lfo)
  }
  if (p.breath) {
    const n = ctx.createBufferSource()
    n.buffer = airOf(ctx.sampleRate)
    n.loop = true
    const band = filter('bandpass', Math.min(6000, f * 3), 0.8)
    const level = ctx.createGain()
    level.gain.value = p.breath
    n.connect(band).connect(level).connect(amp)
    n.start(when)
    sources.push(n)
  }
  if (p.strike) {
    const [level, colour, decay] = p.strike
    const n = ctx.createBufferSource()
    n.buffer = airOf(ctx.sampleRate)
    const e = ctx.createGain()
    e.gain.setValueAtTime(level * (0.4 + 0.6 * v.velocity), when)
    e.gain.setTargetAtTime(0, when, decay / 3)
    n.connect(filter('bandpass', colour, 0.8)).connect(e).connect(amp)
    n.start(when)
    n.stop(when + decay * 4)
    sources.push(n)
  }

  let ended = false
  const voice: Voice = {
    started: when,
    onended: null,
    release(t: number) {
      if (ended) return
      const at = Math.max(t, when + 0.002)
      g.cancelAndHoldAtTime(at)
      g.setTargetAtTime(0, at, release / 3)
      for (const s of sources) s.stop(at + release * 2.5)
    },
    kill() {
      if (ended) return
      const now = ctx.currentTime
      g.cancelScheduledValues(now)
      g.setValueAtTime(0, now)
      for (const s of sources) {
        try {
          s.stop(now)
        } catch {
          /* already stopped */
        }
      }
    },
  }
  sources[0].onended = () => {
    ended = true
    amp.disconnect()
    for (const s of sources) s.disconnect()
    for (const param of bent) {
      try {
        v.detune.disconnect(param) // the track's bend source would keep the source alive
      } catch {
        /* not connected */
      }
    }
    voice.onended?.()
  }
  return voice
}
