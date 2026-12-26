import { useEffect, useState } from 'react'
import { toWav } from '../engine/wavfile'
import { SOUND_PADS, dubBox } from '../engine/dubbox'
import { sampler } from '../engine/sampler'
import { useStore } from '../store'
import { Pop, under, type At } from './DubPage'

const ASK_MS = 4000

/**
 * TO DUB PAD: the sound of this sampler pad (as it is cut, at its level) onto one of the sixteen pads of
 * the DUB page, the same ones the Dub Box sends to. Replacing a sound takes a second press, as there.
 */
export function PadToDub({ index, name }: { index: number; name: string }) {
  const slots = useStore(dubBox).slots
  const [at, setAt] = useState<At | null>(null)
  const [ask, setAsk] = useState<number | null>(null)
  useEffect(() => {
    if (ask === null) return
    const t = window.setTimeout(() => setAsk(null), ASK_MS)
    return () => window.clearTimeout(t)
  }, [ask])
  const close = () => {
    setAt(null)
    setAsk(null)
  }

  const send = (to: number) => {
    if (slots[to]?.name === name) return
    if (slots[to] && ask !== to) return setAsk(to)
    setAsk(null)
    const sound = sampler.render(index)
    if (sound) void dubBox.setSlotFile(to, new File([toWav(sound)], name + '.wav', { type: 'audio/wav' }))
  }
  const hint = (to: number) => {
    const there = slots[to]?.name
    const pad = 'DUB pad ' + (to + 1)
    if (there === name) return name + ' is already on ' + pad
    return there ? pad + ' has ' + there + '. Click twice: replace it with ' + name : pad + ' is empty. Click: put ' + name + ' there'
  }

  return (
    <>
      <button
        className="sed-key sp-todub"
        aria-haspopup="menu"
        aria-expanded={!!at}
        // Kept from the list's "click outside", so a second press on the key closes it.
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => (at ? close() : setAt(under(e)))}
        title="Put this sound on one of the 16 pads of the DUB page"
      >
        TO DUB PAD
      </button>
      {at && (
        <Pop at={at} label={'Send ' + name + ' to a DUB pad'} onClose={close}>
          <h5 role="status">{ask === null ? 'Send ' + name + ' to DUB pad' : 'Replace ' + (slots[ask]?.name ?? '') + '? Click ' + (ask + 1) + ' again'}</h5>
          <div className="sp-todub-grid">
            {Array.from({ length: SOUND_PADS }, (_, i) => (
              <button
                key={i}
                role="menuitem"
                className={(slots[i]?.name === name ? 'on' : '') + (slots[i] ? '' : ' vacant') + (ask === i ? ' asking' : '')}
                onClick={() => send(i)}
                title={hint(i)}
              >
                <b>{i + 1}</b>
                <span>{slots[i]?.name ?? 'empty'}</span>
              </button>
            ))}
          </div>
        </Pop>
      )}
    </>
  )
}
