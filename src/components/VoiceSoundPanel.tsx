import { drums } from '../deskJam'
import { EnginePanel } from './EnginePanel'
import { Knob } from './Knob'
import { useStore } from '../store'
import { FLAT_SHAPE } from '../engine/drums'
import { VOICES } from '../engine/drumkit'
import { eqDb, filter, panTo, pct, semis } from './voiceFormats'
import { Tag } from './icons'
import { SoundPresetRow } from './SoundPresets'

/** The knobs of one voice: what EDIT SOUND shows, here and in the JAM editor. */
export function VoiceKnobs({ voice }: { voice: number }) {
  const d = useStore(drums)
  const sh = d.shape[voice]
  const set = (patch: Parameters<typeof drums.setShape>[1]) => drums.setShape(voice, patch)
  return (
    <>
      <div className="vsd-group">
        <span className="vsd-cap">SOUND</span>
        <div className="vsd-knobs">
          <Knob label="LEVEL" value={d.level[voice]} min={0} max={1.25} reset={1} origin={0} format={pct} onChange={(v) => drums.setLevel(voice, v)} />
          <Knob label="TUNE" value={sh.tune} min={-12} max={12} reset={0} format={(v) => semis(Math.round(v))} onChange={(v) => set({ tune: Math.round(v) })} />
          <Knob label="DECAY" value={sh.decay} min={0.1} max={1} reset={1} origin={0.1} format={pct} onChange={(v) => set({ decay: v })} />
          <Knob label="PUNCH" value={sh.punch} min={0} max={1} reset={0} origin={0} format={pct} onChange={(v) => set({ punch: v })} />
          <Knob label="DRIVE" value={sh.drive} min={0} max={1} reset={0} origin={0} format={pct} onChange={(v) => set({ drive: v })} />
          <Knob label="PAN" value={sh.pan} min={-1} max={1} reset={0} format={panTo} onChange={(v) => set({ pan: v })} />
        </div>
      </div>
      <div className="vsd-group">
        <span className="vsd-cap">EQ · FILTER</span>
        <div className="vsd-knobs">
          <Knob label="LOW" value={sh.low} min={-1} max={1} reset={0} format={eqDb} onChange={(v) => set({ low: v })} />
          <Knob label="MID" value={sh.mid} min={-1} max={1} reset={0} format={eqDb} onChange={(v) => set({ mid: v })} />
          <Knob label="HIGH" value={sh.high} min={-1} max={1} reset={0} format={eqDb} onChange={(v) => set({ high: v })} />
          <Knob label="FILTER" value={sh.tone} min={-1} max={1} reset={0} format={filter} onChange={(v) => set({ tone: v })} />
          <button className={'grv-key vsd-rev' + (sh.reverse ? ' on' : '')} aria-pressed={sh.reverse} onClick={() => set({ reverse: !sh.reverse })} title={`${VOICES[voice]} played backwards`}>
            <Tag icon="back">REV</Tag>
          </button>
        </div>
      </div>
    </>
  )
}

/** Whether a voice is as it came (RESET has nothing to do). */
export const isFlat = (voice: number): boolean => {
  const d = drums.get()
  return d.level[voice] === 1 && (Object.keys(FLAT_SHAPE) as (keyof typeof FLAT_SHAPE)[]).every((k) => d.shape[voice][k] === FLAT_SHAPE[k])
}

/**
 * EDIT SOUND: one drum voice shaped as it plays, on the kit's sound or one of your own. Every change is
 * heard on the next hit; HIT plays it now. RESET puts the voice back as it came.
 */
export function VoiceSoundPanel({ anchor, voice, onClose }: { anchor: HTMLElement | null; voice: number; onClose: () => void }) {
  const own = useStore(drums).custom[voice]

  return (
    <EnginePanel
      anchor={anchor}
      title={'EDIT SOUND · ' + VOICES[voice]}
      tag={<span className="engine-tag">{own ? own.name + ' (your sound)' : 'kit sound'}</span>}
      onClose={onClose}
      width={470}
      id="jam_voice_sound"
    >
      <div className="vsd">
        <VoiceKnobs voice={voice} />
        <SoundPresetRow target={{ kind: 'drum', voice }} />
        <div className="vsd-foot">
          <button className="grv-key" onPointerDown={(e) => e.button === 0 && drums.pad(voice, false)} title={`Hear ${VOICES[voice]} as it is now`}>
            <Tag icon="play">HIT</Tag>
          </button>
          <small>Turn a knob, then HIT. Double-click a knob: back to where it started.</small>
          <button className="grv-key vsd-reset" disabled={isFlat(voice)} onClick={() => drums.resetShape(voice)} title={`${VOICES[voice]} back as it came: every knob reset`}>
            <Tag icon="reset">RESET</Tag>
          </button>
        </div>
      </div>
    </EnginePanel>
  )
}
