import { drums, instrument } from '../deskJam'
import { useState } from 'react'
import { Store, useStore } from '../store'
import type { VoiceShape } from '../engine/drums'
import type { InstShape, TrackId } from '../engine/instrument'
import type { SoundId } from '../engine/synth'
import { toast } from '../toasts'
import { Icon, Tag } from './icons'

/** A sound saved from EDIT SOUND: a drum voice's knobs, or an instrument's sound and knobs (bass, keys or lead). */
export type Preset =
  | { kind: 'drum'; name: string; level: number; shape: VoiceShape }
  | { kind: 'inst'; track: TrackId; name: string; level: number; sound: SoundId; shape: InstShape }

const LS = 'vx.jam.sounds'

/** MY SOUNDS: kept on this computer, ready for any voice or the same instrument in another session. */
class SoundPresets extends Store<{ list: Preset[] }> {
  constructor() {
    let list: Preset[] = []
    try {
      const saved = JSON.parse(localStorage.getItem(LS) || '[]')
      if (Array.isArray(saved)) list = saved.filter((p) => p && typeof p.name === 'string' && (p.kind === 'drum' || p.kind === 'inst'))
    } catch {
      /* a broken list starts empty */
    }
    super({ list })
  }

  private keep(list: Preset[]): void {
    this.set({ list })
    try {
      localStorage.setItem(LS, JSON.stringify(list))
    } catch {
      toast.warn('Sounds', 'Could not keep your sounds on this computer')
    }
  }

  /** Saves under a name; the same name (same instrument) is replaced. */
  add(p: Preset): void {
    const same = (q: Preset) => q.kind === p.kind && q.name.toLowerCase() === p.name.toLowerCase() && (q.kind === 'drum' || (p.kind === 'inst' && q.track === p.track))
    this.keep([...this.state.list.filter((q) => !same(q)), p])
  }

  remove(p: Preset): void {
    this.keep(this.state.list.filter((q) => q !== p))
  }
}

export const soundPresets = new SoundPresets()

/**
 * The MY SOUNDS row of EDIT SOUND: SAVE keeps the knobs (and the instrument picked) under a name;
 * a saved sound loads with a click, on this voice or this instrument; × forgets it.
 */
export function SoundPresetRow({ target }: { target: { kind: 'drum'; voice: number } | { kind: 'inst'; track: TrackId } }) {
  const { list } = useStore(soundPresets)
  const [naming, setNaming] = useState<string | null>(null)
  const mine = list.filter((p) => (target.kind === 'drum' ? p.kind === 'drum' : p.kind === 'inst' && p.track === target.track))

  const save = (name: string) => {
    name = name.trim().slice(0, 24)
    if (!name) return setNaming(null)
    if (target.kind === 'drum') {
      const d = drums.get()
      soundPresets.add({ kind: 'drum', name, level: d.level[target.voice], shape: { ...d.shape[target.voice] } })
    } else {
      const t = instrument.get().tracks[target.track]
      soundPresets.add({ kind: 'inst', track: target.track, name, level: t.level, sound: t.sound, shape: { ...t.shape } })
    }
    setNaming(null)
  }

  const load = (p: Preset) => {
    if (p.kind === 'drum' && target.kind === 'drum') {
      drums.setLevel(target.voice, p.level)
      drums.setShape(target.voice, p.shape)
      drums.pad(target.voice, false)
    } else if (p.kind === 'inst' && target.kind === 'inst') {
      instrument.setSound(target.track, p.sound)
      instrument.setLevel(target.track, p.level)
      instrument.setShape(target.track, p.shape)
      instrument.hit(target.track)
    }
  }

  return (
    <div className="vsd-group">
      <span className="vsd-cap">MY SOUNDS</span>
      <div className="sp-row">
        {naming === null ? (
          <button className="grv-key sp-save" onClick={() => setNaming('')} title="Keep these knobs under a name, to load them again here or in another session">
            <Tag icon="save">SAVE</Tag>
          </button>
        ) : (
          <form
            className="sp-name"
            onSubmit={(e) => {
              e.preventDefault()
              save(naming)
            }}
          >
            <input
              autoFocus
              value={naming}
              maxLength={24}
              placeholder="Name"
              aria-label="Name of the sound"
              onChange={(e) => setNaming(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setNaming(null)
                }
              }}
              onBlur={() => !naming.trim() && setNaming(null)}
            />
            <button type="submit" className="grv-key" disabled={!naming.trim()}>
              OK
            </button>
          </form>
        )}
        {mine.length === 0 && naming === null && <small className="sp-none">Nothing saved yet</small>}
        {mine.map((p) => (
          <span key={p.name} className="sp-chip">
            <button className="grv-key" onClick={() => load(p)} title={`Load ${p.name}`}>
              {p.name}
            </button>
            <button className="grv-key sp-x" onClick={() => soundPresets.remove(p)} title={`Forget ${p.name}`} aria-label={`Forget ${p.name}`}>
              <Icon name="close" size={10} />
            </button>
          </span>
        ))}
      </div>
    </div>
  )
}
