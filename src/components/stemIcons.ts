import type { Stem } from '../engine/stems'
import type { IconName } from './icons'

/** One icon per stem, on the deck's pads and on the desk. */
export const STEM_ICON: Record<Stem, IconName> = { vocal: 'mic', instr: 'keys', bass: 'bass', kick: 'kick', hat: 'clhat', backing: 'voice' }

/** The RIDDIM pads: instrumental, acapella, drum & bass, all. */
export const RIDDIM_ICON: IconName[] = ['keys', 'mic', 'drum', 'layers']
