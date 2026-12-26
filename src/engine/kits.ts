/**
 * The kits by genre, each voice written as a few layers of synthesis (no sample files): drum skins, metal,
 * wood, bells and noise, driven together, with a short room when the kit has one. A row plays the drum its
 * genre has there: in FORRÓ the KICK is the zabumba and the hats are the triangle, in SAMBA the PERC is the
 * tamborim. `rows` says which. Rendered by drumkit.ts to the peak in `level`, so the kits sit together.
 */
export type RowName = 'KICK' | 'SNARE' | 'RIM' | 'CL HAT' | 'OP HAT' | 'CLAP' | 'PERC' | 'SHAKER'

interface Timed {
  /** Level · decay (s, to about 2%) · attack (s) · start (s). */
  g: number
  d: number
  a?: number
  at?: number
}
/** A pitched layer, falling from `f` to `to` in `sweep` seconds. fm: ratio, index, decay (s). */
export interface Osc extends Timed {
  t: 'osc'
  wave?: OscillatorType
  f: number
  to?: number
  sweep?: number
  fm?: [number, number, number]
}
/** Filtered noise; the filter may move from `f` to `to` over the decay. */
export interface Noise extends Timed {
  t: 'noise'
  type: BiquadFilterType
  f: number
  to?: number
  q?: number
}
/** Six squares at odd ratios (cymbals), `x` times the 808 ones, above `hp`. */
export interface Metal extends Timed {
  t: 'metal'
  x: number
  hp: number
}
/** A struck body: sines at [ratio, level, decay]. */
export interface Ring {
  t: 'ring'
  f: number
  g: number
  at?: number
  m: [number, number, number][]
}
export type Layer = Osc | Noise | Metal | Ring

export interface VoiceDef {
  /** Length (s) and peak level. */
  s: number
  level: number
  layers: Layer[]
  /** 0…1 saturation. */
  drive?: number
  /** Low-pass over the whole voice (Hz): dust. */
  lp?: number
  /** How much of the kit's room it takes. */
  room?: number
}

export interface LayerKit {
  id: string
  label: string
  /** The drums its rows are, where they are not what the row says. */
  rows?: Partial<Record<RowName, string>>
  /** The room: length (s) and how bright (Hz). */
  room?: [number, number]
  voices: Record<RowName, VoiceDef>
}

// ───────────────────────── layers in short ─────────────────────────

const osc = (f: number, to: number, sweep: number, d: number, g: number, more: Partial<Osc> = {}): Osc => ({ t: 'osc', f, to, sweep, d, g, ...more })
const nz = (type: BiquadFilterType, f: number, q: number, d: number, g: number, more: Partial<Noise> = {}): Noise => ({ t: 'noise', type, f, q, d, g, ...more })
const metal = (x: number, hp: number, d: number, g: number, more: Partial<Metal> = {}): Metal => ({ t: 'metal', x, hp, d, g, ...more })
const ring = (f: number, g: number, m: [number, number, number][], at = 0): Ring => ({ t: 'ring', f, g, m, at })
const v = (s: number, level: number, layers: Layer[], more: Partial<VoiceDef> = {}): VoiceDef => ({ s, level, layers, ...more })

/** The click of a beater or a stick. */
const tick = (f: number, g: number, d = 0.008): Noise => nz('highpass', f, 0.7, d, g, { a: 0.0004 })

// ───────────────────────── drums used by more than one kit ─────────────────────────

/** A hand or stick on a skin: the head's own modes, the pitch settling, and the slap. */
const skin = (f: number, d: number, slap: number, slapAt = 2200): Layer[] => [
  osc(f * 1.35, f, 0.035, d, 0.8),
  ring(f, 0.3, [[1.59, 0.8, d * 0.45], [2.14, 0.5, d * 0.3], [2.65, 0.3, d * 0.2]]),
  nz('bandpass', slapAt, 1.2, 0.022, slap, { a: 0.0004 }),
]
const bell = (f: number, d: number): Layer[] => [ring(f, 0.7, [[1, 1, d], [1.51, 0.55, d * 0.7], [2.67, 0.35, d * 0.4], [4.1, 0.2, d * 0.2]]), tick(4000, 0.25, 0.005)]
const cowbell = (d: number): Layer[] => [
  { t: 'osc', wave: 'square', f: 562, g: 0.3, d },
  { t: 'osc', wave: 'square', f: 845, g: 0.3, d: d * 0.8 },
  tick(3000, 0.2, 0.005),
]
const triangle = (d: number): Layer[] => [ring(1480, 0.5, [[1, 0.25, d], [2.76, 0.8, d], [3.9, 0.55, d * 0.8], [5.4, 0.6, d * 0.6], [7.1, 0.35, d * 0.45]]), tick(8000, 0.3, 0.005)]
/** Beads and seeds: `grain` seconds of rise make it a push, not a hit. */
const seeds = (hp: number, grain: number, d: number): Layer[] => [nz('highpass', hp, 0.7, d, 0.7, { a: grain }), nz('bandpass', hp * 1.4, 2, d * 0.7, 0.35, { a: grain * 0.7 })]
const jingles = (d: number): Layer[] => [ring(5200, 0.35, [[1, 1, d], [1.23, 0.8, d * 0.9], [1.48, 0.7, d * 0.7], [1.83, 0.5, d * 0.5]]), nz('highpass', 7000, 0.7, d * 0.6, 0.35, { a: 0.002 })]
const claps = (bp: number, gap: number, tail: number): Layer[] => [
  ...[0, 1, 2].map((i) => nz('bandpass', bp * (1 + i * 0.07), 1.3, 0.014, 0.8, { at: i * gap, a: 0.0005 })),
  nz('bandpass', bp, 0.9, tail, 0.75, { at: gap * 3, a: 0.0005 }),
  nz('highpass', 4500, 0.7, tail * 0.5, 0.15, { at: gap * 3, a: 0.0005 }),
]
const stick = (f: number, body: number): Layer[] => [ring(f, 0.7, [[1, 1, 0.05], [1.62, 0.5, 0.035], [2.4, 0.4, 0.02]]), osc(body, body, 0.01, 0.05, 0.4), tick(3500, 0.4, 0.004)]
/** Snare: shell (two modes), wires, crack. */
const snare = (f: number, wires: number, colour: number, tail: number, body = 0.55): Layer[] => [
  osc(f * 1.25, f, 0.02, 0.16, body),
  osc(f * 2.1, f * 1.78, 0.02, 0.09, body * 0.55),
  nz('bandpass', colour, 0.5, tail, wires),
  nz('highpass', 5200, 0.6, tail * 0.7, wires * 0.45),
  tick(2500, 0.55, 0.007),
]
const hat = (x: number, hp: number, d: number, air = 0.4): Layer[] => [metal(x, hp, d, 0.8), nz('highpass', hp * 1.05, 0.7, d * 0.8, air)]
const tom = (f: number, d: number): Layer[] => [osc(f * 1.6, f, 0.07, d, 0.85), osc(f * 2.4, f * 1.55, 0.05, d * 0.45, 0.22), nz('bandpass', 1600, 1, 0.03, 0.25)]
const kick = (from: number, to: number, sweep: number, d: number, click: number, more: Layer[] = []): Layer[] => [osc(from, to, sweep, d, 0.95), tick(2600, click), ...more]
/** A 909: a fast fall into the note, the click under it. */
const nine = (to: number, d: number, click: number): Layer[] => [osc(to * 5.2, to, 0.045, d, 0.95), osc(to * 14, to * 3, 0.012, 0.025, click), tick(3000, click * 0.6)]

const quiet = 0.42 // hats, shakers
const mid = 0.62 // rim, perc

export const GENRE_KITS: LayerKit[] = [
  // ───────── Brasil
  {
    // The keyboard of the piseiro: dry electronic kick, a bright snare that jumps out, hats like a clock.
    id: 'piseiro',
    label: 'PISEIRO',
    rows: { RIM: 'TIMBALE', PERC: 'ELECTRIC TOM', SHAKER: 'GANZÁ' },
    room: [0.22, 7000],
    voices: {
      KICK: v(0.5, 0.95, [...kick(230, 56, 0.045, 0.32, 0.5), osc(420, 130, 0.015, 0.04, 0.4)], { drive: 0.35 }),
      SNARE: v(0.5, 0.86, [...snare(238, 0.75, 3300, 0.17, 0.5), osc(480, 330, 0.02, 0.06, 0.3)], { drive: 0.25, room: 0.22 }),
      RIM: v(0.4, mid, [ring(520, 0.7, [[1, 1, 0.2], [1.62, 0.6, 0.14], [2.31, 0.5, 0.1], [3.2, 0.3, 0.06]]), tick(3500, 0.6)], { room: 0.16 }),
      'CL HAT': v(0.12, quiet, hat(2, 8800, 0.035, 0.6)),
      'OP HAT': v(0.4, quiet, hat(2, 8000, 0.2, 0.6)),
      CLAP: v(0.45, 0.7, claps(1650, 0.009, 0.1), { room: 0.2 }),
      PERC: v(0.5, 0.75, [osc(520, 165, 0.12, 0.26, 0.85, { wave: 'triangle' }), tick(2500, 0.35)], { drive: 0.2, room: 0.12 }),
      SHAKER: v(0.16, quiet, seeds(6800, 0.01, 0.06)),
    },
  },
  {
    // Trio pé de serra: the zabumba with its two sides, the triangle, the ganzá.
    id: 'forro',
    label: 'FORRÓ',
    rows: { KICK: 'ZABUMBA', RIM: 'BACALHAU', 'CL HAT': 'TRIANGLE (HELD)', 'OP HAT': 'TRIANGLE (OPEN)', PERC: 'AGOGÔ', SHAKER: 'GANZÁ' },
    room: [0.35, 4500],
    voices: {
      KICK: v(0.8, 0.95, [osc(118, 66, 0.05, 0.5, 0.95), ring(66, 0.35, [[1.59, 0.9, 0.2], [2.3, 0.5, 0.12]]), nz('bandpass', 700, 0.8, 0.03, 0.35), tick(1800, 0.12)], { drive: 0.12, room: 0.12 }),
      SNARE: v(0.5, 0.78, snare(205, 0.65, 2300, 0.18, 0.5), { room: 0.18 }),
      RIM: v(0.3, 0.66, [osc(390, 310, 0.02, 0.07, 0.5), nz('bandpass', 1900, 0.9, 0.05, 0.8, { a: 0.0005 }), tick(4200, 0.5, 0.012)], { room: 0.16 }),
      'CL HAT': v(0.14, quiet, triangle(0.07)),
      'OP HAT': v(1, quiet, triangle(0.75)),
      CLAP: v(0.5, 0.66, claps(1100, 0.014, 0.12), { room: 0.2 }),
      PERC: v(0.6, 0.5, bell(830, 0.35), { room: 0.12 }),
      SHAKER: v(0.2, quiet, seeds(5200, 0.022, 0.08)),
    },
  },
  {
    id: 'samba',
    label: 'SAMBA',
    rows: { KICK: 'SURDO', SNARE: 'CAIXA', RIM: 'REPIQUE', 'CL HAT': 'PANDEIRO', 'OP HAT': 'PANDEIRO (SHAKE)', CLAP: 'PALMAS', PERC: 'TAMBORIM', SHAKER: 'GANZÁ' },
    room: [0.5, 5000],
    voices: {
      KICK: v(1.1, 0.95, [osc(98, 62, 0.06, 0.85, 0.95), ring(62, 0.35, [[1.59, 0.8, 0.3], [2.14, 0.5, 0.18]]), nz('lowpass', 900, 0.7, 0.03, 0.5)], { room: 0.14 }),
      SNARE: v(0.4, 0.7, snare(270, 0.8, 3000, 0.13, 0.4), { room: 0.18 }),
      RIM: v(0.4, mid, [...skin(330, 0.16, 0.7, 2800), tick(3500, 0.4)], { room: 0.18 }),
      'CL HAT': v(0.16, quiet, [...jingles(0.07), osc(320, 260, 0.02, 0.05, 0.25)]),
      'OP HAT': v(0.45, quiet, jingles(0.28)),
      CLAP: v(0.5, 0.64, claps(1050, 0.016, 0.1), { room: 0.25 }),
      PERC: v(0.22, 0.6, [osc(820, 690, 0.012, 0.075, 0.7), ring(690, 0.4, [[1.59, 0.8, 0.05], [2.3, 0.5, 0.03]]), tick(3000, 0.7, 0.01)], { room: 0.16 }),
      SHAKER: v(0.2, quiet, seeds(6000, 0.018, 0.07)),
    },
  },
  {
    // The blocks of Salvador: surdos that shake the street, repique and timbal on top.
    id: 'bahia',
    label: 'BAHIA',
    rows: { KICK: 'SURDO DE FUNDO', SNARE: 'CAIXA', RIM: 'REPIQUE', CLAP: 'PALMAS', PERC: 'TIMBAL', SHAKER: 'GANZÁ' },
    room: [0.7, 4500],
    voices: {
      KICK: v(1.2, 0.95, [osc(92, 52, 0.07, 0.9, 0.95), ring(52, 0.4, [[1.59, 0.9, 0.35], [2.14, 0.5, 0.2]]), nz('lowpass', 800, 0.7, 0.04, 0.6)], { drive: 0.15, room: 0.2 }),
      SNARE: v(0.5, 0.72, snare(250, 0.8, 2700, 0.15, 0.45), { room: 0.25 }),
      RIM: v(0.5, 0.66, [...skin(395, 0.18, 0.9, 3200), tick(4000, 0.4)], { room: 0.25 }),
      'CL HAT': v(0.14, quiet, hat(1.5, 7000, 0.045, 0.9)),
      'OP HAT': v(0.5, quiet, hat(1.5, 6300, 0.26, 0.9)),
      CLAP: v(0.6, 0.66, claps(1000, 0.018, 0.12), { room: 0.3 }),
      PERC: v(0.5, 0.7, skin(235, 0.24, 0.9, 1900), { room: 0.22 }),
      SHAKER: v(0.2, quiet, seeds(5200, 0.02, 0.08)),
    },
  },
  {
    id: 'maracatu',
    label: 'MARACATU',
    rows: { KICK: 'ALFAIA', SNARE: 'CAIXA', RIM: 'ALFAIA (RIM)', PERC: 'GONGUÊ', SHAKER: 'ABÊ' },
    room: [0.6, 4200],
    voices: {
      KICK: v(1, 0.95, [osc(125, 74, 0.05, 0.6, 0.95), ring(74, 0.45, [[1.59, 0.9, 0.3], [2.14, 0.6, 0.18], [2.65, 0.4, 0.1]]), nz('bandpass', 900, 0.8, 0.035, 0.6)], { drive: 0.12, room: 0.2 }),
      SNARE: v(0.4, 0.62, snare(290, 0.85, 3200, 0.1, 0.35), { room: 0.2 }),
      RIM: v(0.3, mid, stick(980, 310), { room: 0.2 }),
      'CL HAT': v(0.14, quiet, hat(1.4, 6500, 0.05, 0.9)),
      'OP HAT': v(0.5, quiet, hat(1.4, 6000, 0.28, 0.9)),
      CLAP: v(0.6, 0.66, claps(1000, 0.018, 0.12), { room: 0.3 }),
      PERC: v(0.7, 0.5, bell(470, 0.38), { room: 0.2 }),
      SHAKER: v(0.25, quiet, seeds(4300, 0.028, 0.1)),
    },
  },
  {
    // Baile: everything into the red, the tamborzão's atabaque on PERC.
    id: 'baile',
    label: 'BAILE FUNK',
    rows: { PERC: 'ATABAQUE', RIM: 'BEATBOX' },
    room: [0.18, 6000],
    voices: {
      KICK: v(0.7, 0.95, [osc(260, 48, 0.06, 0.5, 0.95), osc(700, 160, 0.02, 0.035, 0.5), tick(2500, 0.4)], { drive: 0.8 }),
      SNARE: v(0.35, 0.86, [...snare(215, 0.9, 2600, 0.13, 0.6)], { drive: 0.6, room: 0.14 }),
      RIM: v(0.25, 0.68, [osc(900, 260, 0.03, 0.06, 0.7, { wave: 'square' }), nz('bandpass', 2400, 1, 0.06, 0.7)], { drive: 0.4 }),
      'CL HAT': v(0.1, quiet, hat(2.1, 8500, 0.03, 0.7)),
      'OP HAT': v(0.35, quiet, hat(2.1, 7800, 0.17, 0.7)),
      CLAP: v(0.4, 0.8, claps(1400, 0.01, 0.09), { drive: 0.5, room: 0.16 }),
      PERC: v(0.45, 0.78, skin(205, 0.22, 1, 1700), { drive: 0.45, room: 0.12 }),
      SHAKER: v(0.16, quiet, seeds(6500, 0.01, 0.05)),
    },
  },
  // ───────── Jamaica
  {
    id: 'dancehall',
    label: 'DANCEHALL',
    rows: { PERC: 'SYNTH TOM' },
    room: [0.16, 7500],
    voices: {
      KICK: v(0.7, 0.95, [...kick(210, 47, 0.05, 0.48, 0.45), osc(520, 140, 0.015, 0.03, 0.4)], { drive: 0.45 }),
      SNARE: v(0.35, 0.84, [...snare(285, 0.7, 3600, 0.11, 0.6), osc(610, 420, 0.015, 0.05, 0.35)], { drive: 0.3, room: 0.14 }),
      RIM: v(0.2, mid, stick(2050, 520), { room: 0.1 }),
      'CL HAT': v(0.1, quiet, hat(2.2, 9200, 0.026, 0.5)),
      'OP HAT': v(0.35, quiet, hat(2.2, 8400, 0.17, 0.5)),
      CLAP: v(0.4, 0.78, claps(1750, 0.008, 0.08), { drive: 0.2, room: 0.16 }),
      PERC: v(0.5, 0.72, [osc(640, 150, 0.16, 0.24, 0.85), osc(960, 220, 0.1, 0.1, 0.25)], { drive: 0.2, room: 0.1 }),
      SHAKER: v(0.14, quiet, seeds(7200, 0.008, 0.05)),
    },
  },
  {
    id: 'nyabinghi',
    label: 'NYABINGHI',
    rows: { KICK: 'BASS DRUM', RIM: 'FUNDE', PERC: 'AKETE', SHAKER: 'SHEKERE' },
    room: [0.8, 3200],
    voices: {
      KICK: v(1.3, 0.95, [osc(84, 49, 0.08, 1, 0.95), ring(49, 0.45, [[1.59, 0.9, 0.4], [2.14, 0.5, 0.25]]), nz('lowpass', 600, 0.7, 0.05, 0.7)], { room: 0.25 }),
      SNARE: v(0.6, 0.7, snare(175, 0.5, 1700, 0.2, 0.7), { room: 0.25 }),
      RIM: v(0.5, 0.66, skin(172, 0.24, 0.35, 1100), { room: 0.2 }),
      'CL HAT': v(0.16, quiet, seeds(5000, 0.004, 0.06)),
      'OP HAT': v(0.5, quiet, jingles(0.3)),
      CLAP: v(0.6, 0.62, claps(900, 0.02, 0.12), { room: 0.3 }),
      PERC: v(0.45, 0.72, skin(318, 0.2, 0.8, 2100), { room: 0.22 }),
      SHAKER: v(0.3, quiet, seeds(3800, 0.03, 0.12), { room: 0.1 }),
    },
  },
  // ───────── Hip hop
  {
    id: 'trap',
    label: 'TRAP 808',
    rows: { KICK: '808', PERC: 'COWBELL' },
    room: [0.25, 8000],
    voices: {
      KICK: v(1, 0.95, [osc(190, 43, 0.06, 0.75, 0.95), tick(2200, 0.35)], { drive: 0.55 }),
      SNARE: v(0.45, 0.84, [...snare(205, 0.9, 3000, 0.16, 0.5)], { drive: 0.25, room: 0.18 }),
      RIM: v(0.15, mid, stick(1700, 460)),
      'CL HAT': v(0.09, quiet, hat(1.9, 9000, 0.026, 0.35)),
      'OP HAT': v(0.5, quiet, hat(1.9, 8000, 0.26, 0.35)),
      CLAP: v(0.55, 0.84, [...claps(1350, 0.011, 0.14), osc(240, 190, 0.02, 0.08, 0.3)], { drive: 0.2, room: 0.24 }),
      PERC: v(0.5, 0.45, cowbell(0.3), { room: 0.1 }),
      SHAKER: v(0.14, quiet, seeds(8000, 0.006, 0.045)),
    },
  },
  {
    // Off a dusty record: the top rolled off, a snare with the room of the old take.
    id: 'boombap',
    label: 'BOOM BAP',
    rows: { PERC: 'CONGA' },
    room: [0.3, 3800],
    voices: {
      KICK: v(0.5, 0.95, [osc(150, 58, 0.05, 0.32, 0.95, { wave: 'triangle' }), nz('lowpass', 1800, 0.7, 0.025, 0.7)], { drive: 0.5, lp: 5200, room: 0.06 }),
      SNARE: v(0.5, 0.88, snare(190, 0.85, 1900, 0.2, 0.7), { drive: 0.5, lp: 8200, room: 0.25 }),
      RIM: v(0.25, mid, stick(1350, 380), { lp: 7000, room: 0.15 }),
      'CL HAT': v(0.14, quiet, hat(1.35, 5600, 0.05, 1), { lp: 9500 }),
      'OP HAT': v(0.6, quiet, hat(1.35, 5000, 0.32, 1), { lp: 9500 }),
      CLAP: v(0.45, 0.76, claps(1100, 0.013, 0.1), { drive: 0.3, lp: 7500, room: 0.2 }),
      PERC: v(0.45, 0.66, skin(245, 0.22, 0.7), { lp: 6500, room: 0.15 }),
      SHAKER: v(0.2, quiet, seeds(4500, 0.02, 0.07), { lp: 9000 }),
    },
  },
  {
    // The same record through a tape left in the sun.
    id: 'lofi',
    label: 'LO-FI',
    rows: { SNARE: 'BRUSHED SNARE', PERC: 'WOOD' },
    room: [0.4, 2600],
    voices: {
      KICK: v(0.5, 0.92, [osc(112, 54, 0.06, 0.34, 0.95), nz('lowpass', 700, 0.7, 0.03, 0.5)], { drive: 0.35, lp: 2200 }),
      SNARE: v(0.5, 0.74, [...snare(172, 0.6, 1500, 0.18, 0.6), nz('bandpass', 2400, 0.6, 0.2, 0.3, { a: 0.012 })], { drive: 0.3, lp: 4600, room: 0.28 }),
      RIM: v(0.25, 0.58, stick(1100, 330), { lp: 4500, room: 0.2 }),
      'CL HAT': v(0.16, 0.34, [nz('highpass', 4800, 0.7, 0.055, 0.8), metal(1.3, 5000, 0.04, 0.4)], { lp: 6800 }),
      'OP HAT': v(0.5, 0.34, [nz('highpass', 4300, 0.7, 0.26, 0.8), metal(1.3, 4600, 0.2, 0.4)], { lp: 6800 }),
      CLAP: v(0.45, 0.62, claps(950, 0.015, 0.1), { lp: 4600, room: 0.25 }),
      PERC: v(0.25, 0.56, [ring(610, 0.8, [[1, 1, 0.08], [2.57, 0.4, 0.04]]), tick(2000, 0.2)], { lp: 4500, room: 0.2 }),
      SHAKER: v(0.22, 0.34, seeds(4200, 0.028, 0.08), { lp: 7000 }),
    },
  },
  // ───────── Played kits
  {
    id: 'rock',
    label: 'ROCK',
    rows: { PERC: 'FLOOR TOM', RIM: 'SIDE STICK' },
    room: [0.75, 5200],
    voices: {
      KICK: v(0.6, 0.95, [osc(135, 56, 0.04, 0.34, 0.95), nz('bandpass', 3400, 0.9, 0.014, 0.9, { a: 0.0004 }), nz('lowpass', 500, 0.7, 0.05, 0.5)], { drive: 0.3, room: 0.14 }),
      SNARE: v(0.9, 0.92, snare(196, 0.8, 2100, 0.26, 0.8), { drive: 0.3, room: 0.4 }),
      RIM: v(0.35, mid, stick(1250, 360), { room: 0.25 }),
      'CL HAT': v(0.18, quiet, hat(1.25, 6000, 0.065, 1.1), { room: 0.06 }),
      'OP HAT': v(0.9, 0.5, hat(1.25, 5200, 0.55, 1.1), { room: 0.1 }),
      CLAP: v(0.7, 0.7, claps(1050, 0.017, 0.12), { room: 0.35 }),
      PERC: v(0.9, 0.86, tom(92, 0.55), { drive: 0.15, room: 0.3 }),
      SHAKER: v(0.2, quiet, seeds(5000, 0.02, 0.08)),
    },
  },
  {
    id: 'studio',
    label: 'STUDIO',
    rows: { PERC: 'RACK TOM', RIM: 'SIDE STICK' },
    room: [0.4, 4200],
    voices: {
      KICK: v(0.5, 0.92, [osc(108, 60, 0.05, 0.3, 0.95), nz('bandpass', 2200, 0.8, 0.014, 0.4), nz('lowpass', 450, 0.7, 0.05, 0.4)], { drive: 0.1, room: 0.08 }),
      SNARE: v(0.6, 0.8, snare(182, 0.65, 1900, 0.22, 0.7), { room: 0.24 }),
      RIM: v(0.3, 0.6, stick(1180, 340), { room: 0.22 }),
      'CL HAT': v(0.16, 0.38, hat(1.2, 6200, 0.055, 1.2)),
      'OP HAT': v(0.8, 0.42, hat(1.2, 5400, 0.42, 1.2)),
      CLAP: v(0.5, 0.62, claps(1000, 0.016, 0.1), { room: 0.25 }),
      PERC: v(0.7, 0.76, tom(138, 0.42), { room: 0.2 }),
      SHAKER: v(0.2, 0.36, seeds(5000, 0.022, 0.08)),
    },
  },
  {
    // A dead 70s room: short, close, tambourine on PERC.
    id: 'soul',
    label: 'SOUL',
    rows: { PERC: 'TAMBOURINE', RIM: 'SIDE STICK', SHAKER: 'CABASA' },
    room: [0.14, 4200],
    voices: {
      KICK: v(0.35, 0.95, [osc(128, 64, 0.035, 0.2, 0.95), nz('bandpass', 2400, 0.8, 0.012, 0.5), nz('lowpass', 600, 0.7, 0.03, 0.5)], { drive: 0.25, room: 0.1 }),
      SNARE: v(0.35, 0.86, snare(228, 0.7, 2400, 0.13, 0.75), { drive: 0.2, room: 0.22 }),
      RIM: v(0.2, 0.6, stick(1400, 400), { room: 0.16 }),
      'CL HAT': v(0.12, 0.38, hat(1.3, 6800, 0.04, 1.1)),
      'OP HAT': v(0.45, 0.42, hat(1.3, 6000, 0.24, 1.1)),
      CLAP: v(0.4, 0.7, claps(1150, 0.014, 0.08), { room: 0.22 }),
      PERC: v(0.4, 0.46, jingles(0.2), { room: 0.12 }),
      SHAKER: v(0.16, quiet, seeds(5600, 0.012, 0.06)),
    },
  },
  {
    id: 'pop',
    label: 'POP',
    rows: { PERC: 'SNAP' },
    room: [0.3, 8500],
    voices: {
      KICK: v(0.5, 0.95, [...nine(52, 0.34, 0.3), nz('lowpass', 500, 0.7, 0.03, 0.3)], { drive: 0.25 }),
      SNARE: v(0.5, 0.82, snare(212, 0.8, 2800, 0.18, 0.55), { drive: 0.15, room: 0.22 }),
      RIM: v(0.2, 0.6, stick(1800, 470), { room: 0.14 }),
      'CL HAT': v(0.1, quiet, hat(1.8, 8600, 0.032, 0.7)),
      'OP HAT': v(0.45, quiet, hat(1.8, 7800, 0.24, 0.7)),
      CLAP: v(0.5, 0.82, claps(1500, 0.01, 0.11), { room: 0.26 }),
      PERC: v(0.25, 0.6, [ring(1900, 0.7, [[1, 1, 0.035], [1.5, 0.5, 0.025]]), nz('bandpass', 2600, 1.5, 0.03, 0.6, { at: 0.004 })], { room: 0.3 }),
      SHAKER: v(0.16, quiet, seeds(7200, 0.012, 0.055)),
    },
  },
  // ───────── Electronic
  {
    id: 'house',
    label: 'HOUSE 909',
    rows: { PERC: 'CONGA' },
    room: [0.28, 7500],
    voices: {
      KICK: v(0.6, 0.95, nine(49, 0.42, 0.35), { drive: 0.4 }),
      SNARE: v(0.4, 0.8, snare(200, 0.85, 3000, 0.15, 0.6), { drive: 0.15, room: 0.12 }),
      RIM: v(0.15, 0.6, stick(1720, 480), { room: 0.12 }),
      'CL HAT': v(0.12, 0.44, hat(2.4, 8200, 0.045, 0.8)),
      'OP HAT': v(0.6, 0.5, hat(2.4, 7400, 0.34, 0.8)),
      CLAP: v(0.5, 0.84, claps(1250, 0.01, 0.14), { room: 0.22 }),
      PERC: v(0.4, 0.62, skin(262, 0.2, 0.6), { room: 0.18 }),
      SHAKER: v(0.16, quiet, seeds(6800, 0.014, 0.06)),
    },
  },
  {
    // Warehouse: the kick drags its rumble, everything else is metal.
    id: 'techno',
    label: 'TECHNO',
    rows: { PERC: 'FM BLIP', RIM: 'RIM' },
    room: [0.9, 2400],
    voices: {
      KICK: v(0.8, 0.95, [...nine(46, 0.36, 0.45), osc(46, 44, 0.3, 0.4, 0.3, { at: 0.12, a: 0.05 })], { drive: 0.75, room: 0.1 }),
      SNARE: v(0.4, 0.78, snare(220, 0.95, 3400, 0.12, 0.4), { drive: 0.5, room: 0.16 }),
      RIM: v(0.25, 0.62, stick(1500, 420), { drive: 0.5, room: 0.24 }),
      'CL HAT': v(0.1, 0.46, hat(2.9, 9000, 0.032, 0.5), { drive: 0.3 }),
      'OP HAT': v(0.45, 0.5, hat(2.9, 8000, 0.22, 0.5), { drive: 0.3 }),
      CLAP: v(0.6, 0.76, claps(1500, 0.009, 0.1), { drive: 0.4, room: 0.3 }),
      PERC: v(0.4, 0.6, [osc(310, 290, 0.05, 0.14, 0.8, { fm: [2.71, 3, 0.08] })], { drive: 0.3, room: 0.3 }),
      SHAKER: v(0.12, quiet, seeds(8000, 0.008, 0.045)),
    },
  },
  {
    // A break sped up: high, crunchy, all of it through the same tape.
    id: 'breaks',
    label: 'BREAKS',
    rows: { PERC: 'BONGO' },
    room: [0.2, 5000],
    voices: {
      KICK: v(0.35, 0.95, [osc(185, 68, 0.03, 0.2, 0.95), nz('bandpass', 2800, 0.8, 0.014, 0.6)], { drive: 0.6, room: 0.12 }),
      SNARE: v(0.35, 0.92, snare(262, 0.85, 2700, 0.14, 0.8), { drive: 0.6, room: 0.24 }),
      RIM: v(0.2, 0.62, stick(1650, 460), { drive: 0.3, room: 0.18 }),
      'CL HAT': v(0.12, quiet, hat(1.6, 6600, 0.045, 1.2), { drive: 0.4 }),
      'OP HAT': v(0.6, 0.48, hat(1.6, 5800, 0.34, 1.2), { drive: 0.4 }),
      CLAP: v(0.35, 0.74, claps(1500, 0.01, 0.07), { drive: 0.4, room: 0.18 }),
      PERC: v(0.3, 0.64, skin(390, 0.13, 0.7, 2600), { drive: 0.3, room: 0.16 }),
      SHAKER: v(0.16, quiet, seeds(5600, 0.012, 0.06), { drive: 0.2 }),
    },
  },
  // ───────── Africa
  {
    id: 'afro',
    label: 'AFRO',
    rows: { PERC: 'BELL', SHAKER: 'SHEKERE', RIM: 'CLAVES' },
    room: [0.4, 4500],
    voices: {
      KICK: v(0.5, 0.92, [osc(122, 62, 0.045, 0.3, 0.95), nz('bandpass', 2000, 0.8, 0.014, 0.4), nz('lowpass', 500, 0.7, 0.04, 0.4)], { drive: 0.15, room: 0.12 }),
      SNARE: v(0.4, 0.74, snare(222, 0.6, 2200, 0.14, 0.7), { room: 0.2 }),
      RIM: v(0.2, 0.6, [ring(1150, 0.8, [[1, 1, 0.07], [2.75, 0.3, 0.03]]), tick(3000, 0.2, 0.004)], { room: 0.2 }),
      'CL HAT': v(0.14, 0.38, hat(1.25, 6400, 0.045, 1.1)),
      'OP HAT': v(0.5, 0.42, hat(1.25, 5600, 0.28, 1.1)),
      CLAP: v(0.5, 0.64, claps(1050, 0.016, 0.1), { room: 0.25 }),
      PERC: v(0.6, 0.48, bell(690, 0.26), { room: 0.16 }),
      SHAKER: v(0.26, 0.44, seeds(4200, 0.022, 0.1), { room: 0.08 }),
    },
  },
  {
    id: 'afropop',
    label: 'AFROBEATS',
    rows: { PERC: 'LOG DRUM', RIM: 'WOOD RIM', SHAKER: 'SHEKERE' },
    room: [0.28, 6500],
    voices: {
      KICK: v(0.5, 0.92, [...kick(165, 50, 0.05, 0.36, 0.3)], { drive: 0.25 }),
      SNARE: v(0.4, 0.74, snare(236, 0.6, 2900, 0.12, 0.6), { room: 0.18 }),
      RIM: v(0.22, 0.68, [...stick(1480, 520), ring(760, 0.4, [[1, 1, 0.06]])], { room: 0.2 }),
      'CL HAT': v(0.1, 0.38, hat(1.8, 8200, 0.03, 0.8)),
      'OP HAT': v(0.4, quiet, hat(1.8, 7400, 0.2, 0.8)),
      CLAP: v(0.45, 0.72, claps(1450, 0.011, 0.09), { room: 0.24 }),
      PERC: v(0.6, 0.85, [osc(172, 92, 0.05, 0.36, 0.95), osc(344, 184, 0.04, 0.1, 0.35, { wave: 'triangle' }), tick(1500, 0.25)], { drive: 0.5 }),
      SHAKER: v(0.2, 0.44, seeds(5600, 0.018, 0.075)),
    },
  },
  // ───────── Latin
  {
    id: 'dembow',
    label: 'DEMBOW',
    rows: { PERC: 'TIMBAL', RIM: 'TIMBALE RIM' },
    room: [0.18, 7000],
    voices: {
      KICK: v(0.5, 0.95, [...kick(175, 50, 0.045, 0.38, 0.4)], { drive: 0.45 }),
      SNARE: v(0.35, 0.86, [osc(420, 330, 0.02, 0.09, 0.6), osc(700, 560, 0.015, 0.05, 0.3), nz('bandpass', 3000, 0.7, 0.1, 0.8), tick(4000, 0.4)], { drive: 0.35, room: 0.16 }),
      RIM: v(0.2, 0.62, stick(2200, 640), { room: 0.12 }),
      'CL HAT': v(0.1, quiet, hat(2, 8800, 0.028, 0.6)),
      'OP HAT': v(0.35, quiet, hat(2, 8000, 0.18, 0.6)),
      CLAP: v(0.35, 0.76, claps(1600, 0.009, 0.07), { room: 0.16 }),
      PERC: v(0.4, 0.7, skin(285, 0.18, 0.9, 2400), { drive: 0.2, room: 0.14 }),
      SHAKER: v(0.15, quiet, seeds(7000, 0.01, 0.05)),
    },
  },
  {
    id: 'latin',
    label: 'SALSA',
    rows: { KICK: 'BOMBO', SNARE: 'TIMBALE', RIM: 'CLAVE', 'CL HAT': 'CÁSCARA', 'OP HAT': 'CAMPANA', PERC: 'CONGA', SHAKER: 'MARACAS' },
    room: [0.35, 5500],
    voices: {
      KICK: v(0.6, 0.9, [osc(130, 72, 0.045, 0.36, 0.95), nz('bandpass', 1200, 0.8, 0.02, 0.4)], { room: 0.14 }),
      SNARE: v(0.5, 0.78, [ring(410, 0.8, [[1, 1, 0.22], [1.59, 0.7, 0.16], [2.3, 0.6, 0.12], [3.4, 0.4, 0.08]]), tick(3000, 0.7, 0.012)], { room: 0.2 }),
      RIM: v(0.25, 0.66, [ring(2350, 0.8, [[1, 1, 0.09], [2.7, 0.2, 0.03]]), tick(5000, 0.2, 0.003)], { room: 0.22 }),
      'CL HAT': v(0.12, 0.42, [ring(1750, 0.6, [[1, 1, 0.045], [1.7, 0.7, 0.035], [2.6, 0.5, 0.025]]), tick(5000, 0.5, 0.006)], { room: 0.12 }),
      'OP HAT': v(0.5, 0.42, [ring(610, 0.7, [[1, 1, 0.26], [1.48, 0.8, 0.22], [2.72, 0.5, 0.12], [3.9, 0.3, 0.07]]), tick(3500, 0.4)], { room: 0.14 }),
      CLAP: v(0.45, 0.64, claps(1100, 0.015, 0.09), { room: 0.22 }),
      PERC: v(0.5, 0.74, skin(222, 0.26, 0.6, 1800), { room: 0.18 }),
      SHAKER: v(0.14, quiet, seeds(6600, 0.006, 0.045)),
    },
  },
  {
    id: 'cumbia',
    label: 'CUMBIA',
    rows: { KICK: 'TAMBORA', RIM: 'WOOD BLOCK', PERC: 'CONGA', SHAKER: 'GUACHARACA', 'OP HAT': 'CAMPANA' },
    room: [0.3, 5000],
    voices: {
      KICK: v(0.7, 0.93, [osc(118, 64, 0.05, 0.45, 0.95), nz('bandpass', 900, 0.8, 0.025, 0.4)], { drive: 0.12, room: 0.12 }),
      SNARE: v(0.4, 0.74, snare(245, 0.6, 2500, 0.13, 0.6), { room: 0.18 }),
      RIM: v(0.2, 0.62, [ring(920, 0.8, [[1, 1, 0.07], [2.4, 0.4, 0.04]]), tick(3000, 0.3)], { room: 0.18 }),
      'CL HAT': v(0.12, quiet, hat(1.4, 7000, 0.04, 0.9)),
      'OP HAT': v(0.45, 0.42, [ring(720, 0.7, [[1, 1, 0.24], [1.5, 0.8, 0.2], [2.7, 0.5, 0.1]]), tick(3500, 0.4)], { room: 0.12 }),
      CLAP: v(0.45, 0.64, claps(1100, 0.015, 0.09), { room: 0.2 }),
      PERC: v(0.45, 0.72, skin(248, 0.22, 0.8, 2100), { room: 0.16 }),
      // The fork over the gourd: a row of small strokes.
      SHAKER: v(0.2, 0.44, [0, 1, 2, 3, 4, 5].map((i) => nz('bandpass', 4200 + i * 260, 1.4, 0.012, 0.45 + i * 0.09, { at: i * 0.011, a: 0.001 }))),
    },
  },
]
