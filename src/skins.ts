/**
 * Skins: the whole look of the app, picked in Settings → SKINS. Each one hangs on
 * <html data-theme="…">. Kinds:
 *  · colour: the same layout in other colours (CSS only);
 *  · 3d: depth and material on the controls (CSS, later a renderer of its own);
 *  · layout: controls moved around, as other hardware lays them out (a component set of its own).
 * A skin that is not ready shows in the list with what it still needs, and cannot be picked.
 * Skins take their own names: they may follow a kind of gear, never copy another product's look or brand.
 */
export type SkinKind = 'colour' | '3d' | 'layout'

export interface Skin {
  id: string
  name: string
  kind: SkinKind
  hint: string
  ready: boolean
  beta?: boolean
  needs?: string // what is missing, for one that is not ready
  swatch: [string, string, string] // background, surface, accent: the card's preview
}

export const SKINS: Skin[] = [
  { id: 'dark', name: 'Dark', kind: 'colour', hint: 'The sound-system look: warm black, gold on what is on', ready: true, swatch: ['#0e0d0a', '#2c281f', '#f2c230'] },
  {
    id: 'light',
    name: 'White',
    kind: 'colour',
    hint: 'White caps in dark sockets, coloured pads, the same colours by function',
    ready: true,
    beta: true,
    swatch: ['#f1ede4', '#d9d2c3', '#b8860b'],
  },
  {
    id: 'console3d',
    name: 'Console 3D',
    kind: '3d',
    hint: 'Raised keys, metal knobs and light that follows the mouse',
    ready: false,
    needs: 'Needs the 3D renderer',
    swatch: ['#1a1814', '#4a443a', '#e9e2d3'],
  },
  {
    id: 'club',
    name: 'Club layout',
    kind: 'layout',
    hint: 'Waveforms on top, decks wide, the mixer narrow, as on club gear',
    ready: false,
    needs: 'Needs a layout set',
    swatch: ['#050505', '#1f1f1f', '#4fd1c5'],
  },
]

export const skinOf = (id: string): Skin | undefined => SKINS.find((s) => s.id === id)

export const KIND_LABEL: Record<SkinKind, string> = { colour: 'COLOUR', '3d': '3D', layout: 'LAYOUT' }
