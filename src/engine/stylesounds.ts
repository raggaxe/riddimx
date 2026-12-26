import { GENRES } from './grooves'
import type { BuildKind } from './builds'
import type { SoundId } from './synth'

/** What plays a style besides its drum kit: the sounds of BASS, KEYS and LEAD, and how its drums build up. */
export interface StyleSounds {
  bass: SoundId
  organ: SoundId
  lead: SoundId
  build: BuildKind
}

const as = (bass: SoundId, organ: SoundId, lead: SoundId, build: BuildKind): StyleSounds => ({ bass, organ, lead, build })

const SOUNDS: Record<string, StyleSounds> = {
  // Jamaica
  'one-drop': as('finger', 'organ', 'melodica', 'toms'),
  rockers: as('finger', 'organ', 'horns', 'toms'),
  steppers: as('sub', 'organ', 'melodica', 'toms'),
  'rub-a-dub': as('finger', 'organ', 'guitar', 'toms'),
  dub: as('sub', 'organ', 'melodica', 'toms'),
  lovers: as('finger', 'epiano', 'flute', 'toms'),
  ska: as('upright', 'piano', 'trumpet', 'toms'),
  rocksteady: as('upright', 'piano', 'guitar', 'toms'),
  nyabinghi: as('upright', 'organ', 'flute', 'drumline'),
  'dancehall-90s': as('synth', 'stab', 'square', 'roll'),
  'dancehall-modern': as('808', 'pad', 'pluck', 'roll'),
  bashment: as('synth', 'brass', 'steelpan', 'roll'),
  'uk-steppers': as('sub', 'organ', 'square', 'roll'),
  'digital-dub': as('synth', 'clav', 'square', 'toms'),
  'dubwise-half': as('sub', 'organ', 'horns', 'toms'),
  // Brasil
  samba: as('finger', 'nylon', 'cavaco', 'drumline'),
  'samba-reggae': as('finger', 'keyboard', 'horns', 'drumline'),
  bossa: as('upright', 'nylon', 'flute', 'toms'),
  baiao: as('finger', 'accordion', 'sanfona', 'drumline'),
  xote: as('finger', 'accordion', 'sanfona', 'drumline'),
  ijexa: as('finger', 'nylon', 'flute', 'drumline'),
  'funk-carioca': as('808', 'stab', 'whistle', 'roll'),
  maracatu: as('finger', 'accordion', 'horns', 'drumline'),
  // Piseiro and forró
  pisadinha: as('key-bass', 'keyboard', 'piseiro', 'drumline'),
  piseiro: as('key-bass', 'accordion', 'piseiro', 'drumline'),
  vaquejada: as('finger', 'accordion', 'sanfona', 'drumline'),
  arrocha: as('key-bass', 'epiano', 'piseiro', 'toms'),
  'brega-funk': as('808', 'keyboard', 'whistle', 'roll'),
  // Hip hop
  'boom-bap': as('upright', 'epiano', 'flute', 'toms'),
  trap: as('808', 'pad', 'bell', 'hats'),
  lofi: as('upright', 'epiano', 'guitar', 'toms'),
  // Rock and pop
  rock: as('pick', 'rock-organ', 'distorted', 'toms'),
  'half-time': as('pick', 'rock-organ', 'distorted', 'toms'),
  shuffle: as('finger', 'piano', 'guitar', 'toms'),
  punk: as('pick', 'rock-organ', 'distorted', 'toms'),
  pop: as('synth', 'piano', 'pluck', 'roll'),
  ballad: as('finger', 'piano', 'flute', 'toms'),
  // Funk and soul
  funk16: as('slap', 'clav', 'horns', 'toms'),
  motown: as('finger', 'piano', 'horns', 'toms'),
  disco: as('finger', 'strings', 'horns', 'roll'),
  // Africa
  afrobeat: as('finger', 'rock-organ', 'horns', 'toms'),
  afrobeats: as('sub', 'marimba', 'pluck', 'drumline'),
  highlife: as('finger', 'nylon', 'guitar', 'drumline'),
  // Electronic
  house: as('organ-bass', 'stab', 'pluck', 'roll'),
  techno: as('acid', 'stab', 'saw', 'roll'),
  jungle: as('reese', 'pad', 'bell', 'hats'),
  dnb: as('reese', 'pad', 'saw', 'hats'),
  // Latin
  reggaeton: as('808', 'marimba', 'steelpan', 'roll'),
  cumbia: as('finger', 'accordion', 'sanfona', 'drumline'),
  salsa: as('upright', 'piano', 'trumpet', 'drumline'),
}
SOUNDS.ballad.lead = 'flute'
SOUNDS.reggaeton.organ = 'marimba'

export const soundsOf = (style: string): StyleSounds => SOUNDS[style] ?? SOUNDS['one-drop']

for (const g of GENRES) for (const s of g.styles) if (!(s.id in SOUNDS)) throw new Error('stylesounds: no sounds for the style ' + s.id)
