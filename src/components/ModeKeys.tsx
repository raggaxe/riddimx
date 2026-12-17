import { useStore } from '../store'
import { Icon } from './drumShared'
import { LEVELS } from '../engine/drums'
import { jamEdit } from './jamEdit'

/** DRAW · SELECT, the tool in hand in both JAM editors. */
export function ModeKeys() {
  const { tool } = useStore(jamEdit)
  return (
    <>
      <div className="je-seg" role="radiogroup" aria-label="Tool">
        <button role="radio" aria-checked={tool === 'draw'} className={'jam-key' + (tool === 'draw' ? ' on' : '')} onClick={() => jamEdit.setTool('draw')} title="DRAW: a click writes">
          <Icon name="draw" />
          DRAW
        </button>
        <button role="radio" aria-checked={tool === 'select'} className={'jam-key' + (tool === 'select' ? ' on' : '')} onClick={() => jamEdit.setTool('select')} title="SELECT: drag to mark a region, then copy, paste, duplicate or delete it">
          <Icon name="select" />
          SELECT
        </button>
      </div>
      <span className="je-sep" />
    </>
  )
}

/** SOFT · MED · HARD of the drum machine: what a click writes, and the level of the marked hits. Keys 1 2 3 do the same. */
export function LevelKeys({ active, onPick }: { active: number; onPick: (level: 0 | 1 | 2) => void }) {
  return (
    <div className="vel-keys" role="radiogroup" aria-label="Drum level">
      {LEVELS.map((b, i) => (
        <button
          key={b.id}
          role="radio"
          aria-checked={active === i}
          className={'jam-key vel-key' + (active === i ? ' on' : '')}
          onClick={() => onPick(i as 0 | 1 | 2)}
          title={`${b.label} (MIDI ${b.range}, key ${i + 1}): a click writes at this level; with hits marked, they change to it`}
        >
          <i className={'l' + i} />
        </button>
      ))}
    </div>
  )
}
