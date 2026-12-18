/** Readouts of the EDIT SOUND knobs, for the drum voices and the instruments. */
export const pct = (v: number) => `${Math.round(v * 100)}%`
export const semis = (v: number) => (v === 0 ? '0 st' : `${v > 0 ? '+' : ''}${v} st`)
export const filter = (v: number) => (Math.abs(v) < 0.02 ? 'OFF' : v < 0 ? `LPF ${Math.round(-v * 100)}` : `HPF ${Math.round(v * 100)}`)
/** As the deck's EQ: down to -30 dB (near kill), up to +8 dB. */
export const eqDb = (v: number) => (Math.abs(v) < 0.02 ? '0 dB' : `${v > 0 ? '+' : ''}${(v < 0 ? v * 30 : v * 8).toFixed(1)} dB`)
export const panTo = (v: number) => (Math.abs(v) < 0.02 ? 'C' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`)
