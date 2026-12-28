import { sampler } from '../desk'
import { useCallback, useState } from 'react'
import { PAD_COLORS, PAD_NAME_MAX, PLAY_MODES, padName, type Pad } from '../engine/sampler'
import { useStore } from '../store'
import { PadGain } from './PadGain'
import { PadToDub } from './PadToDub'
import { putOnPad } from './SoundLibrary'
import { SoundEditor } from './SoundEditor'
import { Tag } from './icons'

/** The PAD EDITOR of the Sampler tab: the selected pad's name, colour, sound, cut and level. */
export function PadEditor({ index, pad, onPick }: { index: number; pad: Pad; onPick: () => void }) {
  const mode = useStore(sampler).mode
  const [renaming, setRenaming] = useState(false)
  const [over, setOver] = useState(false)
  const position = useCallback(() => sampler.position(index), [index])
  const name = padName(pad)
  return (
    <section
      className={'sp-editor' + (over ? ' over' : '')}
      aria-label="Pad editor"
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        putOnPad(index, e.dataTransfer)
      }}
    >
      <header className="sp-head sed-title">
        <b>PAD EDITOR</b>
        {renaming && name ? (
          <input
            autoFocus
            defaultValue={name}
            maxLength={PAD_NAME_MAX}
            placeholder={pad.name ?? ''}
            aria-label={'Name of pad ' + (index + 1)}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.stopPropagation()
                e.currentTarget.value = name
                e.currentTarget.blur()
              }
            }}
            onBlur={(e) => {
              sampler.setName(index, e.currentTarget.value)
              setRenaming(false)
            }}
          />
        ) : (
          <>
            <em title={name ?? undefined}>
              PAD {index + 1}
              {name ? ' · ' + name : ''}
            </em>
            {name && (
              <button className="sed-key sed-rename" onClick={() => setRenaming(true)} aria-label={'Rename pad ' + (index + 1)} title="Rename the pad (left empty: the sound's own name)">
                ✎
              </button>
            )}
            {name && <PadToDub key={index + name} index={index} name={name} />}
          </>
        )}
      </header>
      <SoundEditor
        buffer={name ? sampler.buffer(index) : null}
        start={pad.start}
        end={pad.end}
        onTrim={(from, to) => sampler.setTrim(index, from, to)}
        position={position}
        gain={<PadGain index={index} value={pad.gain} className="sed-field" />}
        playing={pad.playing}
        onPlay={() => sampler.toggle(index)}
        playTitle={'Play the pad as it is cut' + (mode === 'loop' ? ' (' + PLAY_MODES.find((m) => m.id === mode)!.label + ')' : '') + ', where the Sampler goes: on CUE without +M, only in the headphones'}
        normalize={pad.normalize}
        onNormalize={(on) => sampler.setNormalize(index, on)}
        extra={
          name ? (
            <div className="sed-colorrow">
              <span>PAD COLOR</span>
              <div className="sed-colors" role="group" aria-label="Pad colour">
                {PAD_COLORS.map((c) => (
                  <button
                    key={c.id}
                    className={pad.color === c.id ? 'on' : ''}
                    aria-pressed={pad.color === c.id}
                    aria-label={c.label}
                    title={c.label + (pad.color === c.id ? ' (click again: no colour)' : '')}
                    style={{ background: c.value }}
                    onClick={() => sampler.setColor(index, pad.color === c.id ? null : c.id)}
                  />
                ))}
              </div>
            </div>
          ) : undefined
        }
        waiting={
          <>
            <span>Pad {index + 1} is empty. Drag a sound here, or</span>
            <button className="sed-key" onClick={onPick}>
              <Tag icon="file">FILE</Tag>
            </button>
          </>
        }
      >
        <button className="sed-key" disabled={!name} onClick={() => sampler.clear(index)} title="Remove the sound from the pad (the file stays where it is)">
          <Tag icon="trash">CLEAR</Tag>
        </button>
      </SoundEditor>
    </section>
  )
}
