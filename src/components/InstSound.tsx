import { instrument } from '../deskJam'
import { useState } from 'react'
import { EnginePanel } from './EnginePanel'
import { InstIcon } from './InstIcon'
import { Knob } from './Knob'
import { NotesFromDeckPanel } from './NotesFromDeckPanel'
import { RowMenu, type RowMenuItem } from './RowMenu'
import { eqDb, filter, panTo, pct, semis } from './voiceFormats'
import { useStore } from '../store'
import { FLAT_INST, TRACKS, type InstShape, type TrackId } from '../engine/instrument'
import { PATCHES } from '../engine/synth'
import { Tag } from './icons'
import { SoundPresetRow } from './SoundPresets'

const labelOf = (id: TrackId) => TRACKS.find((t) => t.id === id)!.label

/**
 * EDIT SOUND of an instrument, as the one of a drum voice: which of its sounds plays the loop, and how it is
 * shaped. The notes stay; a change is heard on the next note. HIT plays it now.
 */
function InstSoundPanel({ anchor, id, onClose }: { anchor: HTMLElement | null; id: TrackId; onClose: () => void }) {
  const t = useStore(instrument).tracks[id]
  const sh = t.shape
  const name = labelOf(id)
  const set = (change: Partial<InstShape>) => instrument.setShape(id, change)
  const flat = t.level === 1 && (Object.keys(FLAT_INST) as (keyof InstShape)[]).every((k) => sh[k] === FLAT_INST[k])
  return (
    <EnginePanel anchor={anchor} title={'EDIT SOUND · ' + name} tag={<span className="engine-tag">{PATCHES[id].find((p) => p.id === t.sound)!.label}</span>} onClose={onClose} width={470} id="jam_inst_sound">
      <div className="vsd">
        <div className="vsd-group">
          <span className="vsd-cap">INSTRUMENT</span>
          <div className="isd-sounds" role="radiogroup" aria-label={name + ' sound'}>
            {PATCHES[id].map((p) => (
              <button
                key={p.id}
                role="radio"
                aria-checked={t.sound === p.id}
                className={'grv-key isd-sound' + (t.sound === p.id ? ' on' : '')}
                onClick={() => {
                  instrument.setSound(id, p.id)
                  instrument.hit(id)
                }}
                title={p.hint}
              >
                <InstIcon sound={p.id} size={20} />
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="vsd-group">
          <span className="vsd-cap">SOUND</span>
          <div className="vsd-knobs">
            <Knob label="LEVEL" value={t.level} min={0} max={1.25} reset={1} origin={0} format={pct} onChange={(v) => instrument.setLevel(id, v)} />
            <Knob label="TUNE" value={sh.tune} min={-12} max={12} reset={0} format={(v) => semis(Math.round(v))} onChange={(v) => set({ tune: Math.round(v) })} />
            <Knob label="ATTACK" value={sh.attack} min={0} max={1} reset={0} origin={0} format={pct} onChange={(v) => set({ attack: v })} />
            <Knob label="DECAY" value={sh.decay} min={0.1} max={1} reset={1} origin={0.1} format={pct} onChange={(v) => set({ decay: v })} />
            <Knob label="RELEASE" value={sh.release} min={0} max={1} reset={0} origin={0} format={pct} onChange={(v) => set({ release: v })} />
            <Knob label="DRIVE" value={sh.drive} min={0} max={1} reset={0} origin={0} format={pct} onChange={(v) => set({ drive: v })} />
          </div>
        </div>
        <div className="vsd-group">
          <span className="vsd-cap">EQ · FILTER · PAN</span>
          <div className="vsd-knobs isd-five">
            <Knob label="LOW" value={sh.low} min={-1} max={1} reset={0} format={eqDb} onChange={(v) => set({ low: v })} />
            <Knob label="MID" value={sh.mid} min={-1} max={1} reset={0} format={eqDb} onChange={(v) => set({ mid: v })} />
            <Knob label="HIGH" value={sh.high} min={-1} max={1} reset={0} format={eqDb} onChange={(v) => set({ high: v })} />
            <Knob label="FILTER" value={sh.tone} min={-1} max={1} reset={0} format={filter} onChange={(v) => set({ tone: v })} />
            <Knob label="PAN" value={sh.pan} min={-1} max={1} reset={0} format={panTo} onChange={(v) => set({ pan: v })} />
          </div>
        </div>
        <SoundPresetRow target={{ kind: 'inst', track: id }} />
        <div className="vsd-foot">
          <button className="grv-key" onPointerDown={(e) => e.button === 0 && instrument.hit(id)} title={`Hear ${name} as it is now`}>
            <Tag icon="play">HIT</Tag>
          </button>
          <small>Pick an instrument, turn a knob, then HIT. Double-click a knob: back to where it started.</small>
          <button className="grv-key vsd-reset" disabled={flat} onClick={() => instrument.resetShape(id)} title="Every knob back to where it started; the instrument picked stays">
            <Tag icon="reset">RESET</Tag>
          </button>
        </div>
      </div>
    </EnginePanel>
  )
}

/** The right-click menu of an instrument and its EDIT SOUND panel, for the centre page and the JAM editor. */
export function useInstSound() {
  const s = useStore(instrument)
  const [menu, setMenu] = useState<{ anchor: DOMRect; items: RowMenuItem[] } | null>(null)
  const [edit, setEdit] = useState<{ anchor: HTMLElement; id: TrackId } | null>(null)
  const [deckInto, setDeckInto] = useState<{ anchor: HTMLElement; id: TrackId } | null>(null)
  const fromDeck = (anchor: HTMLElement, id: TrackId) => setDeckInto({ anchor, id })
  const editSound = (anchor: HTMLElement, id: TrackId) => setEdit(edit?.id === id ? null : { anchor, id })
  const openMenu = (e: React.MouseEvent<HTMLElement>, id: TrackId) => {
    e.preventDefault()
    const anchor = e.currentTarget
    const t = s.tracks[id]
    setMenu({
      anchor: anchor.getBoundingClientRect(),
      items: [
        { label: 'EDIT SOUND…', run: () => setEdit({ anchor, id }), hint: `Instrument, level, tune, attack, decay, EQ, filter, drive and pan of ${labelOf(id)}` },
        ...PATCHES[id].map((p) => ({
          label: p.label + (t.sound === p.id ? ' ✓' : ''),
          icon: <InstIcon sound={p.id} size={14} />,
          run: () => {
            instrument.setSound(id, p.id)
            instrument.hit(id)
          },
          hint: p.hint,
        })),
        { label: 'FROM DECK…', run: () => fromDeck(anchor, id), hint: `Read a stem of the track on deck A or B into ${labelOf(id)}, as notes` },
        { label: 'NEW LINE', run: () => void instrument.varyLine(id), hint: `Another ${labelOf(id)} line, on the chords of the others` },
      ],
    })
  }
  const overlays = (
    <>
      {menu && <RowMenu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} />}
      {edit && <InstSoundPanel key={edit.id} anchor={edit.anchor} id={edit.id} onClose={() => setEdit(null)} />}
      {deckInto && <NotesFromDeckPanel key={deckInto.id} anchor={deckInto.anchor} target={deckInto.id} onClose={() => setDeckInto(null)} />}
    </>
  )
  return { openMenu, editSound, fromDeck, overlays }
}
