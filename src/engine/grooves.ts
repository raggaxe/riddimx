import { VOICE_COUNT } from './drumkit'

/**
 * GROOVES: a menu of drum patterns by genre and style, written by hand (no AI, works offline). Each style
 * gives a base bar plus its tempo, swing and kit; the four patterns of a song (A base, B variation,
 * C fuller, D fill) are its own when written, else made from the base by fixed rules (same result every
 * time). See docs/PLANO-GROOVES.md.
 *
 * A line is 16 steps (sixteenths), spaces ignored: `.` off, `x` on, `X` accent.
 * Voices: KICK, SNARE, RIM, CL HAT (hh), OP HAT (oh), CLAP, PERC, SHAKER (sh).
 * The voices stand in for the real kit where a genre has other drums: in bossa nova the RIM is the
 * cross-stick, in samba the KICK is the surdo, PERC the tamborim and SHAKER the ganzá.
 */
export type Line = string
export interface Bar {
  kick?: Line
  snare?: Line
  rim?: Line
  hh?: Line
  oh?: Line
  clap?: Line
  perc?: Line
  sh?: Line
}

export interface Style {
  id: string
  name: string
  bpm: number
  swing: number // 0.5 straight … 0.75
  /** Its drum kit (drumkit.ts, kits.ts). */
  kit: string
  hint: string
  base: Bar
  /** Written by hand when the rule would not suit the style. */
  variation?: Bar
  full?: Bar
  fill?: Bar
}

export interface Genre {
  id: string
  name: string
  styles: Style[]
}

const ORDER: (keyof Bar)[] = ['kick', 'snare', 'rim', 'hh', 'oh', 'clap', 'perc', 'sh']

export const GENRES: Genre[] = [
  {
    id: 'reggae',
    name: 'REGGAE',
    styles: [
      {
        id: 'one-drop',
        name: 'One drop',
        bpm: 72,
        swing: 0.56,
        kit: 'rockers',
        hint: 'Nothing on the one: kick and rim together on the three',
        base: {
          kick: '.... .... X... ....',
          rim: '.... .... x... ....',
          hh: 'x.x. x.x. x.x. x.x.',
          oh: '.... .... .... ..x.',
          sh: '.... x... .... x...',
        },
      },
      {
        id: 'rockers',
        name: 'Rockers',
        bpm: 76,
        swing: 0.54,
        kit: 'rockers',
        hint: 'Kick on one and three, rim on three, the hats push forward',
        base: {
          kick: 'X... .... x... ....',
          rim: '.... .... X... ....',
          hh: 'x.xx x.xx x.xx x.xx',
          oh: '..x. ..x. ..x. ..x.',
        },
      },
      {
        id: 'steppers',
        name: 'Steppers',
        bpm: 76,
        swing: 0.5,
        kit: 'steppers',
        hint: 'Kick on every beat, rim on three: the sound system march',
        base: {
          kick: 'X... x... X... x...',
          rim: '.... .... X... ....',
          hh: 'x.x. x.x. x.x. x.x.',
          oh: '..x. ..x. ..x. ..x.',
          sh: 'xxxx xxxx xxxx xxxx',
        },
      },
      {
        id: 'rub-a-dub',
        name: 'Rub-a-dub',
        bpm: 78,
        swing: 0.58,
        kit: 'roots',
        hint: 'Early 80s: busier kick, snare on three with ghosts',
        base: {
          kick: 'X... ..x. x... ..x.',
          snare: '.... .... X... .x..',
          rim: '..x. .... .... ..x.',
          hh: 'xxxx xxxx xxxx xxxx',
          oh: '.... ..x. .... ..x.',
        },
      },
      {
        id: 'dub',
        name: 'Dub',
        bpm: 68,
        swing: 0.56,
        kit: 'roots',
        hint: 'Space: one drop stripped down, room for the echoes',
        base: {
          kick: '.... .... X... ....',
          rim: '.... .... X... ....',
          hh: 'x... x... x... x...',
          oh: '.... .... .... ..x.',
          perc: '.... ...x .... ....',
        },
      },
      {
        id: 'lovers',
        name: 'Lovers rock',
        bpm: 74,
        swing: 0.56,
        kit: 'rockers',
        hint: 'Soft one drop with a shaker, for the slow ones',
        base: {
          kick: '.... .... X... ....',
          rim: '.... .... x... ....',
          hh: 'x.x. x.x. x.x. x.x.',
          sh: 'x.xx x.xx x.xx x.xx',
        },
      },
    ],
  },
  {
    id: 'jamaica',
    name: 'SKA · ROCKSTEADY',
    styles: [
      {
        id: 'ska',
        name: 'Ska',
        bpm: 118,
        swing: 0.5,
        kit: 'studio',
        hint: 'Fast, snare on two and four, open hat on the offbeat',
        base: {
          kick: 'X... .... x... ....',
          snare: '.... X... .... X...',
          hh: 'x... x... x... x...',
          oh: '..x. ..x. ..x. ..x.',
        },
      },
      {
        id: 'rocksteady',
        name: 'Rocksteady',
        bpm: 84,
        swing: 0.56,
        kit: 'studio',
        hint: 'Slower than ska, rim on two and four, the hats lay back',
        base: {
          kick: 'X... .... x... ....',
          rim: '.... x... .... X...',
          hh: '..x. ..x. ..x. ..x.',
          sh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'nyabinghi',
        name: 'Nyabinghi',
        bpm: 70,
        swing: 0.5,
        kit: 'nyabinghi',
        hint: 'Rasta heartbeat: the bass drum on one and three, funde on the beats, akete talks',
        base: {
          kick: 'X... .... X... ....',
          rim: 'x... x... x... x...',
          perc: '.... ..x. .x.. x.x.',
          sh: '..x. ..x. ..x. ..x.',
        },
      },
    ],
  },
  {
    id: 'dancehall',
    name: 'DANCEHALL',
    styles: [
      {
        id: 'dancehall-90s',
        name: '90s riddim',
        bpm: 96,
        swing: 0.52,
        kit: 'digital',
        hint: 'Kick that skips, snare and clap on two and four',
        base: {
          kick: 'X... ...x X... ..x.',
          snare: '.... X... .... X...',
          clap: '.... .... .... x...',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'dancehall-modern',
        name: 'Modern',
        bpm: 100,
        swing: 0.5,
        kit: 'dancehall',
        hint: 'Clap on two and four, the kick bounces between them',
        base: {
          kick: 'X... ..x. ..x. x...',
          hh: 'x.x. x.x. x.x. x.x.',
          clap: '.... X... .... X...',
          perc: '..x. .... ..x. ....',
        },
      },
      {
        id: 'bashment',
        name: 'Bashment',
        bpm: 96,
        swing: 0.5,
        kit: 'dancehall',
        hint: '3-3-2 snare over a steady kick: the dem bow bounce',
        base: {
          kick: 'X... ..X. X... ..X.',
          snare: '...x ..x. ...x ..x.',
          hh: 'x.x. x.x. x.x. x.x.',
          clap: '.... X... .... X...',
        },
      },
    ],
  },
  {
    id: 'dub-ss',
    name: 'SOUND SYSTEM',
    styles: [
      {
        id: 'uk-steppers',
        name: 'UK steppers',
        bpm: 140,
        swing: 0.5,
        kit: 'steppers',
        hint: 'Four on the floor at sound system speed, snare on three',
        base: {
          kick: 'X... X... X... X...',
          snare: '.... .... X... ....',
          hh: '..x. ..x. ..x. ..x.',
          perc: '.... .... .... ..x.',
          sh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'digital-dub',
        name: 'Digital dub',
        bpm: 72,
        swing: 0.5,
        kit: 'digital',
        hint: '80s digital: steppers kick, rim and clap on three, busy hats',
        base: {
          kick: 'X... x... X... x...',
          rim: '.... .... X... ....',
          hh: 'xxxx xxxx xxxx xxxx',
          clap: '.... .... X... ....',
          perc: '...x .... ...x ....',
        },
      },
      {
        id: 'dubwise-half',
        name: 'Dubwise half-time',
        bpm: 140,
        swing: 0.5,
        kit: 'steppers',
        hint: 'Half-time at 140: one kick, snare on three, all space',
        base: {
          kick: 'X... .... .... ....',
          snare: '.... .... X... ....',
          hh: 'x.x. x.x. x.x. x.x.',
          oh: '.... .... .... ..x.',
          perc: '.... ..x. .... ....',
        },
      },
    ],
  },
  {
    id: 'brasil',
    name: 'BRASIL · MPB',
    styles: [
      {
        id: 'samba',
        name: 'Samba',
        bpm: 98,
        swing: 0.54,
        kit: 'samba',
        hint: 'Surdo on the two (KICK), tamborim (PERC), ganzá (SHAKER)',
        base: {
          kick: '.... X... .... X...',
          rim: 'x... .... x... ....',
          perc: 'x.xx .x.x x.xx .x.x',
          sh: 'xxXx xxXx xxXx xxXx',
        },
      },
      {
        id: 'samba-reggae',
        name: 'Samba-reggae',
        bpm: 100,
        swing: 0.5,
        kit: 'bahia',
        hint: 'Bahia: surdos in conversation, repique on the rim',
        base: {
          kick: 'X... ..x. X... ....',
          snare: '.... .... .... x.x.',
          rim: '..x. ..x. ..x. ..x.',
          perc: 'x..x ..x. ..x. x...',
          sh: 'x.xx x.xx x.xx x.xx',
        },
      },
      {
        id: 'bossa',
        name: 'Bossa nova',
        bpm: 130,
        swing: 0.5,
        kit: 'studio',
        hint: 'Kick in the dotted figure, cross-stick (RIM) in the bossa clave',
        base: {
          kick: 'x..x x..x x..x x..x',
          rim: 'x..x ..x. ..x. .x..',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'baiao',
        name: 'Baião',
        bpm: 90,
        swing: 0.5,
        kit: 'forro',
        hint: 'Zabumba (KICK and RIM), triangle on the hats',
        base: {
          kick: 'X..x .... X..x ....',
          rim: '.... x... .... x...',
          hh: 'x.Xx x.Xx x.Xx x.Xx',
        },
      },
      {
        id: 'xote',
        name: 'Xote',
        bpm: 80,
        swing: 0.56,
        kit: 'forro',
        hint: 'Slow forró: kick on one and the and of two, triangle',
        base: {
          kick: 'X... ..x. X... ..x.',
          rim: '.... x... .... x...',
          hh: 'x.xX x.xX x.xX x.xX',
          sh: '..x. ..x. ..x. ..x.',
        },
      },
      {
        id: 'ijexa',
        name: 'Ijexá',
        bpm: 95,
        swing: 0.52,
        kit: 'afro',
        hint: 'Afoxé: agogô (PERC) leads, shekere (SHAKER) under it',
        base: {
          kick: 'X... .... ..x. ....',
          rim: '.... ..x. .... x...',
          perc: 'x.x. .x.x .xx. x...',
          sh: 'xxxx xxxx xxxx xxxx',
        },
      },
      {
        id: 'funk-carioca',
        name: 'Funk carioca',
        bpm: 130,
        swing: 0.5,
        kit: 'baile',
        hint: 'Tamborzão: the kick in the 3-3-2 figure, clap on two and four',
        base: {
          kick: 'X..x ..x. X..x ..x.',
          clap: '.... X... .... X...',
          perc: '..x. ...x ..x. .x..',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'maracatu',
        name: 'Maracatu',
        bpm: 90,
        swing: 0.5,
        kit: 'maracatu',
        hint: 'Baque virado: alfaias (KICK), caixa rolling, gonguê bell (PERC)',
        base: {
          kick: 'X..x ..X. ..x. X...',
          snare: 'x.xx x.xx x.xx x.xx',
          perc: 'x..x ..x. x.x. ..x.',
          sh: '..x. ..x. ..x. ..x.',
        },
      },
    ],
  },
  {
    id: 'piseiro',
    name: 'PISEIRO · FORRÓ',
    styles: [
      {
        id: 'pisadinha',
        name: 'Pisadinha',
        bpm: 84,
        swing: 0.5,
        kit: 'piseiro',
        hint: 'Keyboard and drum machine: the kick steps in 3-3-2, the snare answers off the beat',
        base: {
          kick: 'X..x .... X..x ..x.',
          snare: '.... ..X. .... ..X.',
          rim: '.... x... .... x...',
          hh: 'x.xx x.xx x.xx x.xx',
          sh: '..x. ..x. ..x. ..x.',
        },
        variation: {
          kick: 'X..x .... X..x .xx.',
          snare: '.... ..X. ...x ..X.',
          rim: '.... x..x .... x.x.',
          hh: 'x.xx x.xx x.xx x.x.',
          oh: '.... .... .... ...x',
          perc: '.... .... .... .x.x',
          sh: '..x. ..x. ..x. ..x.',
        },
        full: {
          kick: 'X..x ..x. X..x ..x.',
          snare: '.... X.X. .... X.X.',
          clap: '.... X... .... X...',
          rim: '..x. .... ..x. ...x',
          hh: 'xxxx xxxx xxxx xxxx',
          oh: '..x. .... ..x. ....',
          perc: '.... .... .... ..xx',
          sh: 'x.xx x.xx x.xx x.xx',
        },
      },
      {
        id: 'piseiro',
        name: 'Piseiro',
        bpm: 78,
        swing: 0.5,
        kit: 'piseiro',
        hint: 'Heavier and slower to the floor: kick on the beats, snare on the 3-3-2',
        base: {
          kick: 'X... x... X... x.x.',
          snare: '...X ..x. ...X ..x.',
          hh: 'x.x. x.x. x.x. x.x.',
          oh: '..x. .... ..x. ....',
          perc: '.... .... .... .x..',
          sh: 'xxxx xxxx xxxx xxxx',
        },
      },
      {
        id: 'vaquejada',
        name: 'Forró de vaquejada',
        bpm: 92,
        swing: 0.52,
        kit: 'forro',
        hint: 'The gallop: zabumba (KICK) and bacalhau (RIM), the triangle never stops',
        base: {
          kick: 'X..x ..x. X..x ....',
          snare: '.... .... .... ..x.',
          rim: '..x. x..x ..x. x..x',
          hh: 'x.xx x.xx x.xx x.xx',
          oh: '..X. ..X. ..X. ..X.',
          sh: 'xxxx xxxx xxxx xxxx',
        },
      },
      {
        id: 'arrocha',
        name: 'Arrocha',
        bpm: 72,
        swing: 0.5,
        kit: 'piseiro',
        hint: 'Slow and close: a bolero from the keyboard, the rim whispers',
        base: {
          kick: 'X... ..x. x... ....',
          snare: '.... X... .... X..x',
          rim: '..xx ..x. ..xx ..x.',
          hh: 'x.x. x.x. x.x. x.x.',
          perc: '.... .... .... ..xx',
          sh: 'x.xx x.xx x.xx x.xx',
        },
      },
      {
        id: 'brega-funk',
        name: 'Brega funk',
        bpm: 85,
        swing: 0.5,
        kit: 'baile',
        hint: 'Recife: dry metal snare on the 3-3-2 with a double at the end, kick low and short',
        base: {
          kick: 'X... .... X..x ....',
          snare: '...X ..X. ...X ..Xx',
          rim: '.... .... ..x. ....',
          clap: '.... x... .... x...',
          hh: '..x. ..x. ..x. ..x.',
          perc: 'x... .x.. x... .x..',
        },
      },
    ],
  },
  {
    id: 'hiphop',
    name: 'HIP HOP',
    styles: [
      {
        id: 'boom-bap',
        name: 'Boom bap',
        bpm: 90,
        swing: 0.58,
        kit: 'boombap',
        hint: 'Heavy kick, snare on two and four, swung hats',
        base: {
          kick: 'X... ...x .xX. ....',
          snare: '.... X... .... X...',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'trap',
        name: 'Trap',
        bpm: 140,
        swing: 0.5,
        kit: 'trap',
        hint: 'Half-time: clap on three, fast hats',
        base: {
          kick: 'X... .... ..x. ...x',
          clap: '.... .... X... ....',
          hh: 'xxxx x.x. xxxx x.xx',
        },
        fill: {
          kick: 'X... .... ..x. ....',
          clap: '.... .... X... ....',
          hh: 'xxxx x.x. xxxx xxxx',
          snare: '.... .... .... .xXX',
        },
      },
      {
        id: 'lofi',
        name: 'Lo-fi',
        bpm: 82,
        swing: 0.6,
        kit: 'lofi',
        hint: 'Lazy boom bap: heavy swing, a late kick, soft hats',
        base: {
          kick: 'X... ...x ..X. ....',
          snare: '.... X... .... X...',
          rim: '.... .... .... ..x.',
          hh: 'x.x. x.x. x.x. x.xx',
        },
      },
    ],
  },
  {
    id: 'rock',
    name: 'ROCK',
    styles: [
      {
        id: 'rock',
        name: 'Straight',
        bpm: 110,
        swing: 0.5,
        kit: 'rock',
        hint: 'Kick on one and three, snare on two and four, eighth hats',
        base: {
          kick: 'X... .... X.x. ....',
          snare: '.... X... .... X...',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'half-time',
        name: 'Half-time',
        bpm: 76,
        swing: 0.5,
        kit: 'rock',
        hint: 'Snare only on three: heavy and wide',
        base: {
          kick: 'X... .... ..x. ....',
          snare: '.... .... X... ....',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'shuffle',
        name: 'Shuffle',
        bpm: 100,
        swing: 0.5,
        kit: 'studio',
        hint: 'Triplet feel on the hats',
        base: {
          kick: 'X... .... X... ....',
          snare: '.... X... .... X...',
          hh: 'x..x x..x x..x x..x',
        },
      },
      {
        id: 'punk',
        name: 'Punk',
        bpm: 170,
        swing: 0.5,
        kit: 'rock',
        hint: 'Fast and straight: kick on one and three, snare on two and four',
        base: {
          kick: 'X... ..x. X... ..x.',
          snare: '.... X... .... X...',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
    ],
  },
  {
    id: 'pop',
    name: 'POP',
    styles: [
      {
        id: 'pop',
        name: 'Pop 4/4',
        bpm: 110,
        swing: 0.5,
        kit: 'pop',
        hint: 'Kick, clap on two and four, eighth hats, shaker',
        base: {
          kick: 'X... ..x. X... ....',
          snare: '.... x... .... x...',
          clap: '.... X... .... X...',
          hh: 'x.x. x.x. x.x. x.x.',
          sh: 'xxxx xxxx xxxx xxxx',
        },
      },
      {
        id: 'ballad',
        name: 'Ballad',
        bpm: 72,
        swing: 0.5,
        kit: 'studio',
        hint: 'Slow, rim on two and four',
        base: {
          kick: 'X... .... ..x. ....',
          rim: '.... x... .... x...',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
    ],
  },
  {
    id: 'funk',
    name: 'FUNK · SOUL',
    styles: [
      {
        id: 'funk16',
        name: 'Funk',
        bpm: 100,
        swing: 0.52,
        kit: 'soul',
        hint: 'Sixteenth hats, ghost notes around the backbeat, syncopated kick',
        base: {
          kick: 'X... ..x. ..X. .x..',
          snare: '.... X..x .x.. X...',
          hh: 'xxxx xxxx xxxx xxxx',
          oh: '.... .... .... ..x.',
        },
      },
      {
        id: 'motown',
        name: 'Motown',
        bpm: 112,
        swing: 0.5,
        kit: 'soul',
        hint: 'Snare and tambourine (PERC) together on two and four',
        base: {
          kick: 'X... ..x. X... ..x.',
          snare: '.... X... .... X...',
          hh: 'x.x. x.x. x.x. x.x.',
          perc: '.... x... .... x...',
          sh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'disco',
        name: 'Disco',
        bpm: 118,
        swing: 0.5,
        kit: 'soul',
        hint: 'Four on the floor, open hat on every off-beat',
        base: {
          kick: 'X... X... X... X...',
          snare: '.... X... .... X...',
          hh: 'x... x... x... x...',
          oh: '..x. ..x. ..x. ..x.',
          sh: 'xxxx xxxx xxxx xxxx',
        },
      },
    ],
  },
  {
    id: 'africa',
    name: 'AFRICA',
    styles: [
      {
        id: 'afrobeat',
        name: 'Afrobeat',
        bpm: 110,
        swing: 0.5,
        kit: 'afro',
        hint: 'Fela style: open kick, ghosted snare, bell (PERC) and busy hats',
        base: {
          kick: 'X... ..x. ..x. ....',
          snare: '.... x..x .x.. x..x',
          hh: 'x.xx x.xx x.xx x.xx',
          oh: '..x. .... ..x. ....',
          perc: 'x..x ..x. ..x. x...',
        },
      },
      {
        id: 'afrobeats',
        name: 'Afrobeats',
        bpm: 104,
        swing: 0.5,
        kit: 'afropop',
        hint: 'Afropop: 3-3-2 rim, clap on two and four, shaker',
        base: {
          kick: 'X... ..X. ..X. ....',
          rim: '...x ..x. ...x ..x.',
          clap: '.... X... .... X...',
          perc: '..x. .... ..x. .x..',
          sh: 'x.xx x.xx x.xx x.xx',
        },
      },
      {
        id: 'highlife',
        name: 'Highlife',
        bpm: 120,
        swing: 0.5,
        kit: 'afro',
        hint: 'Bright and bouncy: the bell line (PERC) leads, light snare',
        base: {
          kick: 'X... ..x. X... ..x.',
          snare: '.... x... .... x...',
          hh: 'x.x. x.x. x.x. x.x.',
          perc: 'x.x. .x.x .x.x .x..',
          sh: '..x. ..x. ..x. ..x.',
        },
      },
    ],
  },
  {
    id: 'electronic',
    name: 'ELECTRONIC',
    styles: [
      {
        id: 'house',
        name: 'House',
        bpm: 124,
        swing: 0.5,
        kit: 'house',
        hint: 'Four on the floor, clap on two and four, open hat off-beats',
        base: {
          kick: 'X... X... X... X...',
          oh: '..x. ..x. ..x. ..x.',
          clap: '.... X... .... X...',
          sh: 'xxxx xxxx xxxx xxxx',
        },
      },
      {
        id: 'techno',
        name: 'Techno',
        bpm: 130,
        swing: 0.5,
        kit: 'techno',
        hint: 'Driving kick, off-beat hats, a perc that moves',
        base: {
          kick: 'X... X... X... X...',
          hh: '..x. ..x. ..x. ..x.',
          clap: '.... x... .... x...',
          perc: '...x .... ..x. ....',
          sh: 'x.xx x.xx x.xx x.xx',
        },
      },
      {
        id: 'jungle',
        name: 'Jungle',
        bpm: 170,
        swing: 0.5,
        kit: 'breaks',
        hint: 'Chopped breakbeat feel: broken kick, snare with ghosts',
        base: {
          kick: 'X.X. .... ..XX ....',
          snare: '.... X..x .x.. X..x',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'dnb',
        name: 'Drum & bass',
        bpm: 174,
        swing: 0.5,
        kit: 'breaks',
        hint: 'Two-step: kick on one, snare on two and four, kick late in the bar',
        base: {
          kick: 'X... .... ..X. ....',
          snare: '.... X... .... X...',
          hh: 'x.x. x.x. x.x. x.x.',
          sh: '..x. ..x. ..x. ..x.',
        },
      },
    ],
  },
  {
    id: 'latin',
    name: 'LATIN',
    styles: [
      {
        id: 'reggaeton',
        name: 'Reggaeton',
        bpm: 94,
        swing: 0.5,
        kit: 'dembow',
        hint: 'Dembow: kick on every beat, snare on the 3-3-2',
        base: {
          kick: 'X... X... X... X...',
          snare: '...x ..x. ...x ..x.',
          hh: 'x.x. x.x. x.x. x.x.',
        },
      },
      {
        id: 'cumbia',
        name: 'Cumbia',
        bpm: 92,
        swing: 0.5,
        kit: 'cumbia',
        hint: 'Guacharaca (SHAKER) driving, congas (PERC), bombo on one and three',
        base: {
          kick: 'X... .... X... ....',
          rim: '.... x... .... x...',
          perc: '..x. ..xx ..x. ..xx',
          sh: 'x.xx x.xx x.xx x.xx',
        },
      },
      {
        id: 'salsa',
        name: 'Salsa',
        bpm: 95,
        swing: 0.5,
        kit: 'latin',
        hint: 'Son clave 3-2 on the RIM, conga tumbao, maracas; one bar = the whole clave',
        base: {
          kick: '...x .... ...x ....',
          rim: 'x..x ..x. ..x. x...',
          perc: '.... ..xx .... ..xx',
          sh: 'xxxx xxxx xxxx xxxx',
        },
      },
    ],
  },
]

export const STYLE_COUNT = GENRES.reduce((n, g) => n + g.styles.length, 0)

export function findStyle(id: string): Style | null {
  for (const g of GENRES) for (const s of g.styles) if (s.id === id) return s
  return null
}

/** A bar as steps [voice][16]: 0 off, 1 on, 2 accent. */
export function barSteps(bar: Bar): number[][] {
  return ORDER.map((key) => {
    const line = (bar[key] ?? '').replace(/\s+/g, '')
    return Array.from({ length: 16 }, (_, i) => (line[i] === 'X' ? 2 : line[i] === 'x' ? 1 : 0))
  })
}

const KICK = 0,
  SNARE = 1,
  RIM = 2,
  HH = 3,
  OH = 4,
  CLAP = 5,
  PERC = 6,
  SH = 7

const copy = (s: number[][]) => s.map((r) => r.slice())
const empty = (row: number[]) => row.every((x) => !x)

/** B: the base with a little movement in the light voices (kick and the backbeat stay). */
function variation(base: number[][]): number[][] {
  const s = copy(base)
  if (empty(s[PERC])) [6, 14].forEach((i) => (s[PERC][i] = 1))
  else if (empty(s[SH])) [2, 6, 10, 14].forEach((i) => (s[SH][i] = 1))
  if (!s[OH][14] && !s[HH][14]) s[OH][14] = 1
  if (!s[KICK][15] && !s[KICK][14] && !s[KICK][0]) s[KICK][15] = 1
  return s
}

/** C: fuller, for the chorus: shaker on the eighths, a clap on the strong backbeat, more perc. */
function fuller(base: number[][]): number[][] {
  const s = copy(base)
  for (let i = 0; i < 16; i += 2) if (!s[SH][i]) s[SH][i] = 1
  const back = [SNARE, RIM].flatMap((v) => s[v].map((x, i) => (x === 2 ? i : -1))).filter((i) => i >= 0)
  back.forEach((i) => (s[CLAP][i] = Math.max(s[CLAP][i], 1)))
  ;[3, 11].forEach((i) => !s[PERC][i] && (s[PERC][i] = 1))
  return s
}

/** D: the base with a fill on the last beat: snare up to an accent, the hats make room. */
function fill(base: number[][]): number[][] {
  const s = copy(base)
  for (let i = 12; i < 16; i++) {
    s[HH][i] = 0
    s[OH][i] = 0
    s[SNARE][i] = i < 14 ? 1 : 2
  }
  s[RIM][12] = 0
  s[PERC][13] = 1
  return s
}

/** The four patterns of a style (A base, B variation, C fuller, D fill), 16 steps each, as [voice][16]. */
export function styleBars(style: Style): [number[][], number[][], number[][], number[][]] {
  const base = barSteps(style.base)
  return [
    base,
    style.variation ? barSteps(style.variation) : variation(base),
    style.full ? barSteps(style.full) : fuller(base),
    style.fill ? barSteps(style.fill) : fill(base),
  ]
}

if (ORDER.length !== VOICE_COUNT) throw new Error('grooves: voice order out of step with the drum kit')
