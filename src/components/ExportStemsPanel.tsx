import { useEffect, useRef, useState } from 'react'
import { EnginePanel } from './EnginePanel'
import { Knob } from './Knob'
import { Tag } from './icons'
import { pct } from './voiceFormats'
import { canSplit, openClipEntry, splitClipStems, type ClipTrack } from '../engine/cliptrack'
import type { AiPart } from '../engine/deck'
import { cachedVox, canSplitVox, splitVox, type VoxPart } from '../engine/ai/vocalsplit'
import { aiModels, Cancelled } from '../engine/ai/models'
import { mixer } from '../engine/mixer'
import { desktop } from '../engine/ytremote'
import type { Entry } from '../library'
import { useStore } from '../store'
import { toast } from '../toasts'

type Ch = AiPart | VoxPart
const LABEL: Record<Ch, string> = { vocals: 'VOCAL', lead: 'LEAD', backing: 'BACKING', drums: 'DRUMS', bass: 'BASS', other: 'INSTR' }
const HINT: Record<Ch, string> = {
  vocals: 'Every voice',
  lead: 'The lead singer',
  backing: 'Backing vocals and harmonies',
  drums: 'Drums',
  bass: 'Bass',
  other: 'Instruments: guitar, keys, horns…',
}
const REST: Ch[] = ['drums', 'bass', 'other']

/** Every file is WAV, 24 bit: the stems keep all their detail, and every DJ program and DAW reads it. */
const BITS = 24

interface Part {
  on: boolean
  level: number
}

/** Interleaved stereo float32 of the parts given, each at its level (mono goes to both sides). */
function render(parts: [AudioBuffer, number][]): Float32Array {
  const len = Math.min(...parts.map(([b]) => b.length))
  const out = new Float32Array(len * 2)
  for (const [b, level] of parts) {
    const l = b.getChannelData(0)
    const r = b.numberOfChannels > 1 ? b.getChannelData(1) : l
    for (let i = 0; i < len; i++) {
      out[i * 2] += l[i] * level
      out[i * 2 + 1] += r[i] * level
    }
  }
  return out
}

const clock = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')

/** Keeps a file from clipping: brought down under full scale when the stems added up go over it. */
function safe(pcm: Float32Array): boolean {
  let peak = 0
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]))
  if (peak <= 0.99) return false
  const g = 0.99 / peak
  for (let i = 0; i < pcm.length; i++) pcm[i] *= g
  return true
}

/**
 * EXPORT STEMS of a library track: which of its AI stems go out (MUTE leaves one out), each at its level,
 * as one mixed file or a file per stem, WAV 24 bit, into a folder picked on the Mac. The voice can go as one
 * VOCAL or split into LEAD and BACKING (the karaoke model, once per track, kept with its stems).
 */
export function ExportStemsPanel({ anchor, entry, onClose }: { anchor: HTMLElement | null; entry: Entry; onClose: () => void }) {
  const [track, setTrack] = useState<ClipTrack | null>(null)
  const [state, setState] = useState<'loading' | 'nostems' | 'splitting' | 'ready' | 'writing' | 'error'>('loading')
  const [progress, setProgress] = useState(0)
  const [vox, setVox] = useState<Record<VoxPart, AudioBuffer> | null>(null)
  const [voxState, setVoxState] = useState<'idle' | 'working' | 'error'>('idle')
  const [voxProgress, setVoxProgress] = useState(0)
  // VOCAL as one stem, or as LEAD + BACKING.
  const [twoVoices, setTwoVoices] = useState(false)
  const [parts, setParts] = useState<Record<Ch, Part>>({
    vocals: { on: true, level: 1 },
    lead: { on: true, level: 1 },
    backing: { on: true, level: 1 },
    drums: { on: true, level: 1 },
    bass: { on: true, level: 1 },
    other: { on: true, level: 1 },
  })
  const [mode, setMode] = useState<'mix' | 'each'>('mix')
  const name = (entry.artist ? entry.artist + ' - ' : '') + entry.title

  // PREVIEW: the export as it stands, in the headphones (the public does not hear it). Levels and MUTE
  // change it while it plays; the bar under it moves through the track.
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(0)
  const play = useRef<{ srcs: AudioBufferSourceNode[]; gains: Partial<Record<Ch, GainNode>>; at: number; from: number; key: string } | null>(null)

  useStore(aiModels) // splitting comes with AI Stems
  useEffect(() => {
    let live = true
    openClipEntry(entry)
      .then(async (t) => {
        if (!live) return
        if (!t) return setState('error')
        setTrack(t)
        setState(t.stems ? 'ready' : 'nostems')
        // LEAD and BACKING made before: there at once, and the voice shows split.
        const v = t.id && t.stems ? await cachedVox(t.id).catch(() => null) : null
        if (live && v) {
          setVox(v)
          setTwoVoices(true)
        }
      })
      .catch(() => live && setState('error'))
    return () => {
      live = false
    }
  }, [entry])

  const split = async () => {
    if (!track) return
    setState('splitting')
    setProgress(0)
    const stems = await splitClipStems(track, setProgress).catch(() => null)
    if (!stems) return setState('error')
    setTrack({ ...track, stems })
    setState('ready')
  }

  /** LEAD + BACKING: split now when this track has never been split (kept for next time). */
  const voices = async (two: boolean) => {
    setTwoVoices(two)
    if (!two || vox || voxState === 'working' || !track?.stems || !track.id) return
    setVoxState('working')
    setVoxProgress(0)
    try {
      setVox(await splitVox(track.id, track.stems.vocals, setVoxProgress))
      setVoxState('idle')
    } catch (e) {
      setTwoVoices(false)
      if (e instanceof Cancelled) return setVoxState('idle')
      console.warn('Vocal split failed', e)
      setVoxState('error')
      toast.error('Lead / backing', 'Could not split the vocals of this track')
    }
  }

  const channels: Ch[] = [...(twoVoices ? (['lead', 'backing'] as Ch[]) : (['vocals'] as Ch[])), ...REST]
  const bufferOf = (c: Ch): AudioBuffer | null => (c === 'lead' || c === 'backing' ? (vox?.[c] ?? null) : (track?.stems?.[c] ?? null))
  const usable = channels.filter((c) => bufferOf(c))
  const chosen = usable.filter((c) => parts[c].on)
  const waiting = twoVoices && !vox
  const length = track?.stems ? Math.min(...usable.map((c) => bufferOf(c)!.duration)) : 0
  const voicesKey = usable.join(',')

  const stopPreview = () => {
    const p = play.current
    play.current = null
    if (!p) return
    for (const n of p.srcs) {
      n.onended = null
      try {
        n.stop()
      } catch {
        /* never started */
      }
      n.disconnect()
    }
    for (const g of Object.values(p.gains)) g?.disconnect()
  }
  const startPreview = (from: number) => {
    stopPreview()
    if (!usable.length || from >= length - 0.05) return setPlaying(false)
    const ctx = mixer.ctx
    const at = ctx.currentTime + 0.03
    const gains: Partial<Record<Ch, GainNode>> = {}
    const srcs = usable.map((c) => {
      const src = ctx.createBufferSource()
      src.buffer = bufferOf(c)
      const g = ctx.createGain()
      g.gain.value = parts[c].on ? parts[c].level : 0
      src.connect(g).connect(mixer.cueBus)
      src.start(at, from)
      gains[c] = g
      return src
    })
    srcs[0].onended = () => {
      if (play.current?.srcs[0] !== srcs[0]) return
      stopPreview()
      setPlaying(false)
      setPos(0)
    }
    play.current = { srcs, gains, at, from, key: voicesKey }
    setPlaying(true)
  }
  const nowAt = () => {
    const p = play.current
    return p ? Math.min(length, p.from + Math.max(0, mixer.ctx.currentTime - p.at)) : pos
  }

  // Levels and MUTE reach the preview at once; a change of voices (ONE VOCAL / LEAD + BACKING) restarts it there.
  useEffect(() => {
    const p = play.current
    if (!p) return
    if (p.key !== voicesKey) return startPreview(nowAt())
    const t = mixer.ctx.currentTime
    for (const c of usable) p.gains[c]?.gain.setTargetAtTime(parts[c].on ? parts[c].level : 0, t, 0.02)
  })
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = () => {
      setPos(nowAt())
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])
  useEffect(() => () => stopPreview(), [])

  const go = async () => {
    if (!track?.stems || !desktop?.exportFolder || !desktop.exportWrite || !chosen.length || waiting) return
    const dir = await desktop.exportFolder()
    if (!dir) return
    stopPreview()
    setPlaying(false)
    setState('writing')
    const rate = track.stems.vocals.sampleRate
    const files: string[] = []
    let lowered = false
    try {
      if (mode === 'mix') {
        const pcm = render(chosen.map((c) => [bufferOf(c)!, parts[c].level]))
        lowered = safe(pcm)
        const muted = usable.filter((c) => !parts[c].on).map((c) => LABEL[c].toLowerCase())
        const tag = muted.length ? 'no ' + muted.join(' ') : 'full'
        const f = await desktop.exportWrite(dir, `${name} (${tag})`, pcm, rate, BITS)
        if (f) files.push(f)
      } else {
        for (const c of chosen) {
          const pcm = render([[bufferOf(c)!, parts[c].level]])
          lowered = safe(pcm) || lowered
          const f = await desktop.exportWrite(dir, `${name} - ${LABEL[c]}`, pcm, rate, BITS)
          if (f) files.push(f)
        }
      }
    } catch (e) {
      console.warn('Export stems failed', e)
    }
    setState('ready')
    if (!files.length) return toast.error('Export stems', 'Could not write the files in that folder')
    toast.info('Export stems', `${files.length} file${files.length > 1 ? 's' : ''} saved${lowered ? ' (level lowered so it does not clip)' : ''}`)
    void desktop.exportReveal?.(files[0])
  }

  const set = (c: Ch, change: Partial<Part>) => setParts((now) => ({ ...now, [c]: { ...now[c], ...change } }))

  return (
    <EnginePanel anchor={anchor} title="EXPORT STEMS" tag={<span className="engine-tag">{name}</span>} onClose={onClose} width={500} id="lib_export_stems">
      <div className="vsd xs">
        {state === 'loading' && <p className="xs-note">Reading the track…</p>}
        {state === 'error' && <p className="xs-note">This track can't be read here (the file may have moved).</p>}
        {state === 'nostems' && (
          <div className="xs-note">
            <p>No stems yet for this track.</p>
            {canSplit() ? (
              <button className="grv-key" onClick={split}>
                SPLIT NOW
              </button>
            ) : (
              <p>To split it, install AI Stems in Settings → Extensions.</p>
            )}
          </div>
        )}
        {state === 'splitting' && <p className="xs-note">Splitting into stems… {Math.round(progress * 100)}%</p>}
        {(state === 'ready' || state === 'writing') && (
          <>
            <div className="vsd-group">
              <span className="vsd-cap">VOICE</span>
              <div className="xs-opts">
                <div className="xs-seg" role="radiogroup" aria-label="Voice">
                  <button role="radio" aria-checked={!twoVoices} className={'grv-key' + (!twoVoices ? ' on' : '')} onClick={() => voices(false)} title="Every voice in one stem">
                    ONE VOCAL
                  </button>
                  <button
                    role="radio"
                    aria-checked={twoVoices}
                    className={'grv-key' + (twoVoices ? ' on' : '')}
                    disabled={!vox && !canSplitVox()}
                    onClick={() => voices(true)}
                    title={vox || canSplitVox() ? 'The lead singer and the backing vocals apart (split once per track, then kept)' : 'Needs AI Stems (Settings → Extensions)'}
                  >
                    LEAD + BACKING
                  </button>
                </div>
                {voxState === 'working' && <small className="xs-busy">Splitting the vocals… {Math.round(voxProgress * 100)}%</small>}
              </div>
            </div>
            <div className="vsd-group">
              <span className="vsd-cap">STEMS · MUTE WHAT STAYS OUT</span>
              <div className="xs-parts" style={{ gridTemplateColumns: `repeat(${channels.length}, 1fr)` }}>
                {channels.map((c) => {
                  const ready = !!bufferOf(c)
                  return (
                    <div key={c} className={'xs-part' + (parts[c].on && ready ? '' : ' muted')} title={HINT[c]}>
                      <Knob label={LABEL[c]} value={parts[c].level} min={0} max={1.5} reset={1} origin={0} format={pct} onChange={(v) => set(c, { level: v })} />
                      <button
                        className={'grv-key xs-mute' + (parts[c].on ? '' : ' on')}
                        aria-pressed={!parts[c].on}
                        disabled={!ready}
                        onClick={() => set(c, { on: !parts[c].on })}
                        title={parts[c].on ? `Leave ${LABEL[c]} out` : `Put ${LABEL[c]} back`}
                      >
                        MUTE
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
            <div className="vsd-group">
              <span className="vsd-cap">PREVIEW · HEADPHONES</span>
              <div className="xs-preview">
                <button
                  className={'grv-key' + (playing ? ' on' : '')}
                  aria-pressed={playing}
                  disabled={waiting || !usable.length}
                  onClick={() => {
                    if (playing) {
                      setPos(nowAt())
                      stopPreview()
                      setPlaying(false)
                    } else startPreview(pos)
                  }}
                  title="Hear the export as it is set now, in the headphones (the public does not hear it)"
                >
                  <Tag icon={playing ? 'stop' : 'play'}>{playing ? 'STOP' : 'PREVIEW'}</Tag>
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, length)}
                  step={0.1}
                  value={Math.min(pos, length)}
                  disabled={waiting || !usable.length}
                  aria-label="Preview position"
                  onChange={(e) => {
                    const t = Number(e.target.value)
                    setPos(t)
                    if (playing) startPreview(t)
                  }}
                />
                <small>
                  {clock(pos)} / {clock(length)}
                </small>
              </div>
            </div>
            <div className="vsd-group">
              <span className="vsd-cap">FILE · WAV 24 BIT</span>
              <div className="xs-seg" role="radiogroup" aria-label="Files">
                <button role="radio" aria-checked={mode === 'mix'} className={'grv-key' + (mode === 'mix' ? ' on' : '')} onClick={() => setMode('mix')} title="One file: the stems left on, mixed at their levels">
                  ONE MIX
                </button>
                <button role="radio" aria-checked={mode === 'each'} className={'grv-key' + (mode === 'each' ? ' on' : '')} onClick={() => setMode('each')} title="A file for each stem left on, at its level">
                  EACH STEM
                </button>
              </div>
            </div>
            <div className="vsd-foot">
              <small>
                {waiting
                  ? 'Waiting for LEAD and BACKING…'
                  : chosen.length
                    ? `${mode === 'mix' ? '1 file' : chosen.length + ' files'}: ${chosen.map((c) => LABEL[c]).join(' + ')}`
                    : 'Every stem is muted'}
              </small>
              <button className="grv-key xs-go" disabled={!chosen.length || waiting || state === 'writing' || !desktop?.exportFolder} onClick={go} title="Pick a folder and save">
                <Tag icon="download">{state === 'writing' ? 'SAVING…' : 'EXPORT'}</Tag>
              </button>
            </div>
          </>
        )}
      </div>
    </EnginePanel>
  )
}
