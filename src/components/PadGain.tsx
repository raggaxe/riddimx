import { sampler } from '../desk'
import { PAD_GAIN } from '../engine/sampler'
import { DragField, typedNumber } from './DragField'

/** -2.5 → "−2.5 dB", 0 → "0 dB" */
const text = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v * 10) / 10) + ' dB'

/** A pad's gain, in half a dB steps, in one small field. */
export function PadGain({ index, value, className = 'pad-gain' }: { index: number; value: number; className?: string }) {
  return (
    <DragField
      className={className}
      value={value}
      min={-PAD_GAIN}
      max={PAD_GAIN}
      step={0.5}
      format={text}
      parse={typedNumber}
      onChange={(db) => sampler.setGain(index, db)}
      label={'Pad ' + (index + 1) + ' gain'}
      title={"This pad's own gain. Drag up or down, or click and type (−" + PAD_GAIN + ' to +' + PAD_GAIN + ' dB)'}
    />
  )
}
