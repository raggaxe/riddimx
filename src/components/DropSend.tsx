import { sampler } from '../desk'
import { useEffect, useState, type DragEvent } from 'react'
import { holds } from '../engine/dropkey'
import { myDrops } from '../engine/mydrops'
import { DROP_PAD, PADS, padName } from '../engine/sampler'
import { useStore } from '../store'
import { DROP_DRAG } from './SoundLibrary'
import { Tag } from './icons'

/** A drop that can be sent: one of the bank, or the one on the desk not kept yet (no id). */
export interface DropTarget {
  id: string | null
  name: string
  duration: number
}

/** How long a first press waits for the second. */
const ASK_MS = 4000

/**
 * SEND … TO: the DROP key and the sixteen pads, one press each. Gold is where the drop already is, a
 * dashed key is empty. Taking another sound's place, or taking the drop off, asks for a second press.
 * A row of the bank can also be dragged onto a key.
 */
export function DropSend({ target, send }: { target: DropTarget | null; send: (slot: number, drop: DropTarget) => void }) {
  const { pads, drop } = useStore(sampler)
  const [ask, setAsk] = useState<{ slot: number; drop: DropTarget; off: boolean } | null>(null)
  const [over, setOver] = useState<number | null>(null)
  useEffect(() => {
    if (!ask) return
    const timer = window.setTimeout(() => setAsk(null), ASK_MS)
    return () => window.clearTimeout(timer)
  }, [ask])
  // Another drop chosen: the question no longer stands.
  useEffect(() => setAsk(null), [target?.id])

  const at = (slot: number) => (slot === DROP_PAD ? drop : pads[slot])
  const where = (slot: number) => (slot === DROP_PAD ? 'DROP KEY' : 'pad ' + (slot + 1))
  const key = (slot: number) => (slot === DROP_PAD ? 'DROP KEY' : String(slot + 1))

  const press = (slot: number, what: DropTarget | null) => {
    if (!what) return
    const there = at(slot)
    const off = holds(there, what)
    if (there.name && !(ask && ask.slot === slot && ask.drop.id === what.id)) return setAsk({ slot, drop: what, off })
    setAsk(null)
    if (off) sampler.clear(slot)
    else send(slot, what)
  }

  const keyProps = (slot: number) => ({
    // While a slot is being asked about, a second press means the drop that was asked about.
    onClick: () => press(slot, ask?.slot === slot ? ask.drop : target),
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DROP_DRAG)) return
      e.preventDefault()
      setOver(slot)
    },
    onDragLeave: () => setOver((o) => (o === slot ? null : o)),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      setOver(null)
      const dragged = myDrops.get().list.find((d) => d.id === e.dataTransfer.getData(DROP_DRAG))
      if (dragged) press(slot, dragged)
    },
    'aria-disabled': !target && ask?.slot !== slot,
  })
  const look = (slot: number) => {
    const there = at(slot)
    return (!there.name ? ' vacant' : '') + (target && holds(there, target) ? ' on' : '') + (ask?.slot === slot ? ' asking' : '') + (over === slot ? ' over' : '') + (there.playing ? ' playing' : '')
  }
  const hint = (slot: number) => {
    const there = at(slot)
    if (!target) return 'Make or pick a drop to send it'
    if (!there.name) return 'The ' + where(slot) + ' is empty. Click: put the drop there'
    if (holds(there, target)) return 'The drop is on the ' + where(slot) + '. Click twice: take it off'
    return 'The ' + where(slot) + ' has ' + padName(there) + '. Click twice: replace it'
  }

  const question = ask && (ask.off ? 'TAKE IT OFF? CLICK ' + key(ask.slot) + ' AGAIN' : 'REPLACE ' + padName(at(ask.slot))?.toUpperCase() + '? CLICK ' + key(ask.slot) + ' AGAIN')
  const loaded = target && holds(drop, target)

  return (
    <div className="dro-send" role="group" aria-label="Send the drop to the DROP key or a pad">
      <div className="dro-sendtop">
        <span className={'dro-sendname' + (ask ? ' asking' : '')} role="status" title={question ?? target?.name}>
          {question ?? (
            <>
              SEND {target ? <b>{target.name}</b> : 'A DROP'} TO
            </>
          )}
        </span>
        <button className={'dro-key dro-slot dro-dropkey' + look(DROP_PAD)} {...keyProps(DROP_PAD)} title={hint(DROP_PAD) + '. The DROP key of the DUB page plays it'}>
          <b>
        <Tag icon="voice">DROP KEY</Tag>
      </b>
          <small>{loaded ? 'loaded' : (padName(drop) ?? 'empty')}</small>
        </button>
      </div>
      <div className="dro-slots">
        {Array.from({ length: PADS }, (_, i) => (
          <button key={i} className={'dro-key dro-slot' + look(i)} {...keyProps(i)} title={hint(i)} aria-label={'Pad ' + (i + 1)}>
            {i + 1}
          </button>
        ))}
      </div>
    </div>
  )
}
