import { useEffect, useMemo, useRef, useState } from 'react'
import { myDrops, type DropRecipe } from '../engine/mydrops'
import { MicTake, STYLES, SUGGESTIONS, canSpeak, render, speak, toWav, voices, type DropOptions, type Voice } from '../engine/drops'
import { mixer } from '../engine/mixer'
import { sampler, padName } from '../engine/sampler'
import { SFX } from '../engine/soundsystem'
import { clamp, useStore } from '../store'
import { Knob } from './Knob'
import { ClipPicker, cut } from './ClipPicker'
import { ColumnHead, lineIcon } from './ColumnHead'
import { Fader } from './StemDesk'
import { useToastError } from './Toaster'
import { padHold } from './padHold'
import { RowMenu } from './RowMenu'

const pct = (v: number) => Math.round(v * 100) + '%'

const LS = 'vx_drops'
type Source = 'mac' | 'mic' | 'track'
interface Saved {
  text: string
  source: Source
  voice: string
  rate: number
  options: DropOptions
}

const DEFAULTS: Saved = {
  text: 'RiddimX sound!',
  source: 'mac',
  voice: '',
  rate: 175,
  options: { style: 'mc', ...STYLES[0].set, sfx: '', sfxAt: 'end' },
}

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(LS) || '{}')
    // Options saved before the knobs existed take their style's values for the new ones.
    const style = STYLES.find((x) => x.id === s.options?.style) ?? STYLES[0]
    return {
      ...DEFAULTS,
      ...s,
      options: { ...DEFAULTS.options, ...style.set, ...(s.options ?? {}) },
    }
  } catch {
    return DEFAULTS
  }
}

/**
 * Apple's novelty voices (Eddy, Flo, Grandma…) exist in every language but sound robotic, and their
 * Portuguese sounds European even when labelled Brazil: they go to their own group at the end.
 */
const ROBOTIC = /^(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/
const natural = (v: Voice) => !ROBOTIC.test(v.name)

/** Voice list groups, Brazilian Portuguese first. */
const GROUPS: [string, (v: Voice) => boolean][] = [
  ['Portuguese (Brazil)', (v) => v.lang === 'pt_BR' && natural(v)],
  ['English', (v) => v.lang.startsWith('en') && natural(v)],
  ['Spanish', (v) => v.lang.startsWith('es') && natural(v)],
  ['French', (v) => v.lang.startsWith('fr') && natural(v)],
  ['Italian', (v) => v.lang.startsWith('it') && natural(v)],
  ['Portuguese (Portugal)', (v) => v.lang === 'pt_PT'],
  ['Robotic', (v) => !natural(v)],
]

/** Best Brazilian voice the Mac has: Luciana, else any pt_BR. */
const brazilian = (v: Voice[]) => v.find((x) => x.name.startsWith('Luciana')) ?? v.find((x) => x.lang === 'pt_BR' && natural(x))

/** The drop at its level (the channel fader). */
function leveled(buffer: AudioBuffer, level: number): AudioBuffer {
  if (level >= 0.999) return buffer
  const out = new AudioBuffer({
    length: buffer.length,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  })
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c).slice()
    for (let i = 0; i < d.length; i++) d[i] *= level
    out.copyToChannel(d, c)
  }
  return out
}

const play = <path d="M5 3v10l8-5z" fill="currentColor" />
const stop = <path d="M4 4h8v8H4z" fill="currentColor" />
const flame = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M12 3c.5 3.5 5.500 5.500 5.500 10.5a5.500 5.500 0 0 1-11 0c0-2.200 1-3.700 2.300-5 .2 1.500 1 2.500 2 2.800C10.300 8.500 10.800 5.500 12 3Z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.800"
      strokeLinejoin="round"
    />
  </svg>
)
const dbText = (v: number) => (v < 0.001 ? '−∞ dB' : (20 * Math.log10(v)).toFixed(1).replace('-', '−') + ' dB')
const headphones = (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2.8 10V8a5.2 5.2 0 0110.4 0v2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="2" y="9" width="3.4" height="5" rx="1.4" fill="currentColor" />
    <rect x="10.6" y="9" width="3.4" height="5" rx="1.4" fill="currentColor" />
  </svg>
)

const ICONS = {
  builder: lineIcon('M12 4a3 3 0 013 3v4a3 3 0 01-6 0V7a3 3 0 013-3zM6 11a6 6 0 0012 0M12 17v3M9 20h6'),
  bank: lineIcon('M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4'),
  effects: lineIcon('M6 4v16M12 4v16M18 4v16M3.5 14h5M9.5 8h5M15.5 15h5'),
  type: lineIcon('M5 19l1.200-4.200L15.500 5.500l3 3-9.300 9.300zM13.500 7.500l3 3'),
  record: lineIcon('M12 4a3 3 0 013 3v4a3 3 0 01-6 0V7a3 3 0 013-3zM6 11a6 6 0 0012 0M12 17v3'),
  track: lineIcon('M3 12h1M7 8v8M11 4v16M15 8v8M19 11v2M21 12h0'),
  make: lineIcon('M12 9a3 3 0 100 6 3 3 0 000-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M18.400 5.600l-2.100 2.100M7.700 16.300l-2.100 2.100'),
  folder: lineIcon('M3 7a1 1 0 011-1h5l2 2h9a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1z'),
  save: lineIcon('M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6'),
  pads: lineIcon('M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'),
  wav: lineIcon('M3 12h1M7 9v6M11 5v14M15 9v6M19 11v2'),
}

/** A length as the wave box writes it: 0:04.6. */
const clock = (s: number) => Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0')

/** The drop's waveform, with two handles that trim its start and end (dragged, or double-click: whole). */
function Wave({ buffer, trim, onTrim }: { buffer: AudioBuffer | null; trim: [number, number]; onTrim: (t: [number, number]) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const grab = useRef<0 | 1 | null>(null)
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const w = (c.width = Math.max(1, c.clientWidth * devicePixelRatio))
    const h = (c.height = Math.max(1, c.clientHeight * devicePixelRatio))
    const g = c.getContext('2d')!
    g.clearRect(0, 0, w, h)
    if (!buffer) return
    const d = buffer.getChannelData(0)
    const step = Math.max(1, Math.floor(d.length / w))
    for (let x = 0; x < w; x++) {
      let peak = 0
      for (let i = x * step; i < (x + 1) * step && i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]))
      const bar = Math.max(1, peak * h * 0.92)
      const inside = x / w >= trim[0] && x / w <= trim[1]
      g.fillStyle = inside ? '#55c867' : '#2c4a31'
      g.fillRect(x, (h - bar) / 2, 1, bar)
    }
  }, [buffer, trim])
  const at = (clientX: number) => {
    const r = box.current!.getBoundingClientRect()
    return clamp((clientX - r.left) / r.width, 0, 1)
  }
  const drag = (clientX: number) => {
    const v = at(clientX)
    if (grab.current === 0) onTrim([Math.min(v, trim[1] - 0.03), trim[1]])
    if (grab.current === 1) onTrim([trim[0], Math.max(v, trim[0] + 0.03)])
  }
  return (
    <div
      ref={box}
      className={'drk-wave' + (buffer ? '' : ' empty')}
      onPointerDown={(e) => {
        if (!buffer) return
        const v = at(e.clientX)
        grab.current = Math.abs(v - trim[0]) <= Math.abs(v - trim[1]) ? 0 : 1
        e.currentTarget.setPointerCapture(e.pointerId)
        drag(e.clientX)
      }}
      onPointerMove={(e) => grab.current !== null && e.currentTarget.hasPointerCapture(e.pointerId) && drag(e.clientX)}
      onPointerUp={() => (grab.current = null)}
      onDoubleClick={() => onTrim([0, 1])}
      title={buffer ? 'Drag the handles to trim the start and end. Double-click: the whole drop' : undefined}
    >
      <canvas ref={canvas} aria-hidden="true" />
      {buffer ? (
        <>
          <i className="drk-handle" style={{ left: trim[0] * 100 + '%' }} aria-hidden="true" />
          <i className="drk-handle" style={{ left: trim[1] * 100 + '%' }} aria-hidden="true" />
        </>
      ) : (
        <span>Make a drop: type it, record it or cut it from a track</span>
      )}
    </div>
  )
}

/**
 * Drops, laid out as a desk like the Stem mixer: the DROP channel (where the voice comes from, its
 * waveform with trim, the style as presets, its knobs, a level fader, CUE in the headphones), the
 * sampler PADS beside it like the AUX returns (LOAD puts the drop on one), and MY DROPS on the right:
 * every drop made here is kept there as it is made, and opens on the desk again with a click.
 */
export function DropsPanel() {
  const pads = useStore(sampler).pads
  const hp = !!useStore(mixer).hpDevice
  const [saved, setSaved] = useState(load)
  const { text, source, voice, rate, options } = saved
  const [list, setList] = useState<Voice[]>([])
  const [raw, setRaw] = useState<AudioBuffer | null>(null) // the voice before the style
  const [drop, setDrop] = useState<AudioBuffer | null>(null) // with the style, before trim and level
  const [trim, setTrimState] = useState<[number, number]>([0, 1])
  const [level, setLevelState] = useState(1)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useToastError('drops', 'Drops', error)
  const [playing, setPlaying] = useState(false)
  const [recording, setRecording] = useState(false)
  const [listen, setListen] = useState(true) // play the drop again after each change
  const [current, setCurrent] = useState<string | null>(null) // its entry in My drops
  const [onPad, setOnPad] = useState<number | null>(null)
  const take = useRef<MicTake | null>(null)
  const spoken = useRef('') // text|voice|rate of the voice in `raw`
  const clipName = useRef('') // the track a cut came from
  const heardChange = useRef(false)
  const dirty = useRef(false) // changed here since it was opened: keep it in My drops

  const update = (change: Partial<Saved>) => {
    const next = { ...saved, ...change }
    setSaved(next)
    try {
      localStorage.setItem(LS, JSON.stringify(next))
    } catch {
      /* not remembered */
    }
  }
  const setOptions = (change: Partial<DropOptions>) => {
    heardChange.current = listen
    dirty.current = true
    update({ options: { ...options, ...change } })
  }
  const setTrim = (t: [number, number]) => {
    dirty.current = true
    setTrimState(t)
  }
  const setLevel = (v: number) => {
    dirty.current = true
    setLevelState(v)
  }
  /** A new voice on the desk (made, recorded or cut): the trim opens up again. */
  const newVoice = (v: AudioBuffer | null) => {
    dirty.current = true
    setTrimState([0, 1])
    setRaw(v)
    if (!v) setDrop(null)
  }

  useEffect(() => {
    void voices().then((v) => {
      setList(v)
      // Portuguese means Brazilian here: a missing voice, Portugal's, or a robotic "Brazilian" one
      // (they sound European) becomes the real Brazilian voice.
      const now = v.find((x) => x.name === voice)
      if ((!now || now.lang === 'pt_PT' || (now.lang === 'pt_BR' && !natural(now))) && v.length) {
        const pick = brazilian(v) ?? v.find((x) => x.lang.startsWith('en')) ?? v[0]
        update({ voice: pick.name })
      }
    })
    return () => {
      take.current?.cancel()
      sampler.stopPreview()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The style is applied again on every change, so turning a knob is heard right away.
  useEffect(() => {
    if (!raw) return
    let stale = false
    const timer = window.setTimeout(async () => {
      try {
        const next = await render(raw, options)
        if (stale) return
        setDrop(next)
        if (heardChange.current) {
          heardChange.current = false
          cue(final(next, trim, level))
        }
      } catch {
        if (!stale) setError("Couldn't apply the style.")
      }
    }, 260)
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, options])

  const final = (d: AudioBuffer, t: [number, number], l: number) => leveled(t[0] > 0.001 || t[1] < 0.999 ? cut(d, t[0] * d.duration, t[1] * d.duration) : d, l)
  const out = useMemo(() => (drop ? final(drop, trim, level) : null), [drop, trim, level])

  const name =
    source === 'mic' ? 'My voice' : source === 'track' ? 'Cut ' + clipName.current.slice(0, 20) : (text.trim() || 'Drop').replace(/[!?.,]+$/, '').slice(0, 24)

  // Every drop made or changed here is kept in My drops (one entry per drop, updated as it changes).
  useEffect(() => {
    if (!out || !raw || !dirty.current) return
    setOnPad(null)
    const timer = window.setTimeout(async () => {
      dirty.current = false
      const recipe: DropRecipe = {
        source,
        text,
        options,
        trim,
        level,
        raw: toWav(raw).buffer,
      }
      if (current && (await myDrops.update(current, out, recipe))) return
      const row = await myDrops.save(name, out, recipe)
      if (row) setCurrent(row.id)
      else setError("Couldn't keep the drop in the app.")
    }, 700)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [out])

  /** CUE: listen to it in the headphones. Without headphones nothing plays: it never goes to the mix. */
  const cue = (buffer: AudioBuffer | null = out) => {
    if (!buffer) return
    setPlaying(true)
    sampler.previewBuffer(buffer, () => setPlaying(false))
  }

  /** Speak the text (only when text, voice or speed changed), then play the result. */
  const make = async () => {
    setError(null)
    const key = text + '|' + voice + '|' + rate
    if (raw && spoken.current === key && out) return cue()
    setBusy('Making…')
    try {
      const v = await speak(text, voice, rate)
      spoken.current = key
      heardChange.current = true
      newVoice(v)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const record = async () => {
    setError(null)
    if (recording) {
      setRecording(false)
      try {
        const v = await take.current!.stop()
        spoken.current = ''
        heardChange.current = true
        newVoice(v)
      } catch (e) {
        setError((e as Error).message)
      }
      return
    }
    try {
      sampler.stopPreview()
      take.current = new MicTake()
      await take.current.start()
      setRecording(true)
    } catch {
      setError('No access to the microphone. Allow it in Mac System Settings, under Privacy.')
    }
  }

  const exportWav = (wav: Uint8Array<ArrayBuffer>, as: string) => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }))
    link.download = 'Drop ' + as + '.wav'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }

  // ── My drops ──
  const mine = useStore(myDrops).list
  const [hearing, setHearing] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null) // the row the bank's keys act on
  const [menu, setMenu] = useState<{ id: string; anchor: DOMRect } | null>(null)
  const hear = async (id: string) => {
    if (hearing === id) return sampler.stopPreview()
    const buffer = await myDrops.buffer(id)
    if (!buffer) return
    setHearing(id)
    sampler.previewBuffer(buffer, () => setHearing((h) => (h === id ? null : h)))
  }
  /** A kept drop back on the desk, with its voice and settings, to change it. */
  const open = async (id: string) => {
    const r = await myDrops.recipe(id)
    if (!r) return
    const v = await mixer.ctx.decodeAudioData(r.raw.slice(0))
    dirty.current = false
    spoken.current = r.source === 'mac' ? r.text + '|' + voice + '|' + rate : ''
    update({
      source: r.source === 'track' ? 'track' : r.source,
      text: r.text,
      options: r.options,
    })
    setTrimState(r.trim)
    setLevelState(r.level)
    setRaw(v)
    setCurrent(id)
    setPicked(id)
    setOnPad(null)
  }
  /** + NEW: an empty desk; the next drop gets its own entry in My drops. */
  const fresh = () => {
    sampler.stopPreview()
    dirty.current = false
    setRaw(null)
    setDrop(null)
    setTrimState([0, 1])
    setLevelState(1)
    setCurrent(null)
    setPicked(null)
    setOnPad(null)
  }

  const picker = useRef<HTMLInputElement>(null)
  /** Folder: a sound of the DJ's own goes into the bank as it is (Clean), and opens on the desk. */
  const importFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    try {
      const sound = await mixer.ctx.decodeAudioData(await file.arrayBuffer())
      if (sound.duration > 60) return setError('That sound is longer than a minute. Cut a phrase from it with FROM A TRACK.')
      const clean = STYLES.find((x) => x.id === 'limpo')!
      const recipe: DropRecipe = {
        source: 'track',
        text: '',
        options: { style: clean.id, ...clean.set, sfx: '', sfxAt: 'end' },
        trim: [0, 1],
        level: 1,
        raw: toWav(sound).buffer,
      }
      // Kept as the desk will render it, so the bank's length and the pad's are the same.
      const row = await myDrops.save(file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Drop', await render(sound, recipe.options), recipe)
      if (!row) return setError("Couldn't keep the drop in the app.")
      await open(row.id)
    } catch {
      setError("Couldn't read that audio file.")
    }
  }

  const chosen = mine.find((d) => d.id === (picked ?? current)) ?? null
  /** The pads that hold this drop (loaded from here: same name and length). */
  const padsOf = (d: { name: string; duration: number }) =>
    pads.flatMap((p, i) => (p.name === d.name && Math.abs(p.duration - d.duration) < 0.05 ? [i + 1] : []))

  /** The sound the bank's keys act on: the drop on the desk, or the kept one when another row is picked. */
  const chosenWav = async (id: string): Promise<Uint8Array<ArrayBuffer> | null> => {
    if (id === current && out) return toWav(out)
    const w = await myDrops.wav(id)
    return w ? w.slice() : null
  }
  /** ASSIGN TO PAD: the picked drop goes on that pad; with nothing picked, the one on the desk. */
  const assign = async (index: number) => {
    const wav = chosen ? await chosenWav(chosen.id) : out ? toWav(out) : null
    if (!wav) return
    const ok = await sampler.load(index, new File([wav], (chosen?.name ?? name) + '.wav', { type: 'audio/wav' }))
    if (ok) setOnPad(index)
    else setError("The pad didn't take the sound.")
  }
  const exportKept = async (id: string, as: string) => {
    const w = await chosenWav(id)
    if (w) exportWav(w, as)
  }
  /** SAVE COPY: the drop on the desk gets a second entry, which the desk goes on changing. */
  const saveCopy = async () => {
    if (!out || !raw) return
    const recipe: DropRecipe = { source, text, options, trim, level, raw: toWav(raw).buffer }
    const base = mine.find((d) => d.id === current)?.name ?? name
    const row = await myDrops.save((base.slice(0, 35) + ' copy').trim(), out, recipe)
    if (!row) return setError("Couldn't keep the drop in the app.")
    setCurrent(row.id)
    setPicked(row.id)
  }
  const remove = (id: string) => {
    if (id === current) {
      dirty.current = false
      setCurrent(null)
    }
    if (id === picked) setPicked(null)
    void myDrops.remove(id)
  }

  const style = STYLES.find((x) => x.id === options.style) ?? STYLES[0]
  const groups = GROUPS.map(([label, test]) => [label, list.filter(test)] as const).filter(([, vs]) => vs.length)
  const ready = raw && spoken.current === text + '|' + voice + '|' + rate
  const plate = out ? (mine.find((d) => d.id === current)?.name ?? name) : 'NO DROP'

  const listenKey = () => (playing ? sampler.stopPreview() : cue())
  const cueTitle = hp ? 'Listen in the headphones (the floor does not hear it)' : 'Set up the headphones in Settings › Audio to listen'
  const cueKey = (className: string) => (
    <button className={'dro-key dro-cue ' + className + (playing ? ' on' : '')} aria-pressed={playing} disabled={!out} onClick={listenKey} title={cueTitle}>
      {headphones}
      CUE
    </button>
  )
  const menuRow = menu ? mine.find((d) => d.id === menu.id) : null

  return (
    <div className="dro">
      <div className="dro-cols">
        {/* ── DROP BUILDER: where the voice comes from, and the drop it makes ── */}
        <section className="dro-col dro-builder" aria-label="Drop builder">
          <ColumnHead className="dro-head" mark={ICONS.builder} title="DROP BUILDER" note="Create a custom drop (voice or sample)" />
          <div className="dro-seg" role="group" aria-label="Where the voice comes from">
            {(
              [
                ['mac', 'TYPE', ICONS.type, 'Type it and a Mac voice says it'],
                ['mic', 'RECORD', ICONS.record, 'Say it on your microphone'],
                ['track', 'FROM A TRACK', ICONS.track, 'Cut a phrase from a track (a deck, the library or a file)'],
              ] as const
            ).map(([id, label, mark, hint]) => (
              <button
                key={id}
                className={'dro-key' + (source === id ? ' on' : '')}
                aria-pressed={source === id}
                onClick={() => update({ source: id })}
                title={hint}
              >
                {mark}
                {label}
              </button>
            ))}
          </div>

          <div className={'dro-source ' + source}>
            {source === 'track' ? (
              <div className="dr drk-clip">
                <ClipPicker
                  onClip={(clip, title) => {
                    clipName.current = title
                    spoken.current = ''
                    heardChange.current = !!clip && listen
                    newVoice(clip)
                  }}
                />
              </div>
            ) : source === 'mac' ? (
              <>
                <input
                  className="dro-text"
                  value={text}
                  maxLength={160}
                  aria-label="Drop text"
                  placeholder="Type your drop here…"
                  onChange={(e) => update({ text: e.target.value })}
                  onKeyDown={(e) => e.key === 'Enter' && void make()}
                />
                <div className="dro-ideas" aria-label="Quick phrases">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} className={'dro-chip' + (text === s ? ' on' : '')} onClick={() => update({ text: s })}>
                      {s}
                    </button>
                  ))}
                </div>
                <div className="dro-voice">
                  <label>
                    VOICE
                    <select value={voice} aria-label="Voice" onChange={(e) => update({ voice: e.target.value })} disabled={!canSpeak()}>
                      {!list.length && <option value="">No Mac voices here</option>}
                      {groups.map(([lang, vs]) => (
                        <optgroup key={lang} label={lang}>
                          {vs.map((v) => (
                            <option key={v.name} value={v.name}>
                              {v.name.replace(/\s*\(.*\)$/, '')}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                  <label title="Speech speed">
                    RHYTHM
                    <input type="range" min={110} max={280} step={5} value={rate} onChange={(e) => update({ rate: Number(e.target.value) })} />
                  </label>
                </div>
              </>
            ) : (
              <p className="dro-note">Close to the mic and loud; silence at the start and end is cut. Only your own voice, or one you may use.</p>
            )}
          </div>

          {/* Cutting from a track, the picker has the room until there is a drop to show. */}
          {(source !== 'track' || drop) && (
            <div className="dro-wave" title={out ? plate : undefined}>
              <button className="dro-key dro-wavekey" disabled={!out} onClick={listenKey} aria-label={playing ? 'Stop the drop' : 'Listen to the drop'} title={cueTitle}>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  {playing ? stop : play}
                </svg>
              </button>
              <Wave buffer={drop} trim={trim} onTrim={setTrim} />
              <output>{clock(out ? out.duration : 0)}</output>
            </div>
          )}

          <div className="dro-actions">
            {source === 'mac' && (
              <button
                className={'dro-key dro-make' + (busy ? ' on' : '')}
                disabled={!!busy || !text.trim() || !voice}
                onClick={() => void make()}
                title={canSpeak() ? 'Make the drop from the text and hear it' : 'Mac voices only exist in the desktop app'}
              >
                {ICONS.make}
                {busy ?? 'MAKE'}
              </button>
            )}
            {source === 'mic' && (
              <button className={'dro-key dro-make' + (recording ? ' on' : '')} onClick={() => void record()} aria-pressed={recording}>
                {recording ? '■ STOP' : '● REC'}
              </button>
            )}
            <button className="dro-key dro-play" disabled={!out} onClick={listenKey} title={cueTitle}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                {playing ? stop : play}
              </svg>
              {playing ? 'STOP' : 'PLAY'}
            </button>
            {cueKey('')}
            <button
              className={'dro-key' + (listen ? ' on' : '')}
              aria-pressed={listen}
              onClick={() => setListen(!listen)}
              title="Hear the drop again after every change (in the headphones)"
            >
              AUTO CUE
            </button>
          </div>
        </section>

        {/* ── DROP BANK: every drop made here, kept as it is made ── */}
        <section className="dro-col dro-bank" aria-label="Drop bank">
          <ColumnHead className="dro-head" mark={ICONS.bank} title="DROP BANK" note="Your saved drops">
            <button className="dro-key dro-folder" onClick={() => picker.current?.click()} title="Folder: bring a sound from a folder into the bank">
              {ICONS.folder}
              Folder
            </button>
            <button className="dro-key" onClick={fresh} title="An empty desk for a new drop (this one stays in the bank)">
              + NEW
            </button>
            <input
              ref={picker}
              type="file"
              accept="audio/*"
              hidden
              onChange={(e) => {
                void importFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </ColumnHead>
          <div className="dro-cols-head" aria-hidden="true">
            <span />
            <span>#</span>
            <span>NAME</span>
            <span>TIME</span>
            <span>PAD</span>
            <span />
          </div>
          <ul className="dro-list">
            {!mine.length && <li className="dro-empty">Every drop you make is kept here, ready for any set.</li>}
            {mine.map((d, i) => (
              <li key={d.id} className={d.id === (picked ?? current) ? 'on' : ''}>
                <button className="dro-hear" onClick={() => void hear(d.id)} aria-label={(hearing === d.id ? 'Stop ' : 'Listen to ') + d.name} title={cueTitle}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    {hearing === d.id ? stop : play}
                  </svg>
                </button>
                <span className="dro-num">{i + 1}</span>
                {renaming === d.id ? (
                  <input
                    autoFocus
                    defaultValue={d.name}
                    maxLength={40}
                    aria-label={'New name for ' + d.name}
                    onBlur={(e) => {
                      void myDrops.rename(d.id, e.target.value)
                      setRenaming(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') setRenaming(null)
                    }}
                  />
                ) : (
                  <button
                    className="dro-name"
                    onClick={() => {
                      setPicked(d.id)
                      if (d.editable) void open(d.id)
                    }}
                    onDoubleClick={() => setRenaming(d.id)}
                    title={
                      (d.editable ? 'Click: open it on the desk to change it' : 'Kept before the desk: listen, or put it on a pad') +
                      ' · Double-click: rename'
                    }
                  >
                    {d.name}
                  </button>
                )}
                <span className="dro-time">{d.duration.toFixed(1)}s</span>
                <span className={'dro-on' + (padsOf(d).length ? ' has' : '')}>{padsOf(d).join(' ') || '—'}</span>
                <button
                  className="dro-more"
                  aria-label={'More for ' + d.name}
                  aria-haspopup="menu"
                  onClick={(e) => setMenu({ id: d.id, anchor: e.currentTarget.getBoundingClientRect() })}
                >
                  ⋮
                </button>
              </li>
            ))}
          </ul>
          {menu && menuRow && (
            <RowMenu
              anchor={menu.anchor}
              onClose={() => setMenu(null)}
              items={[
                { label: 'Open on the desk', disabled: !menuRow.editable, run: () => void open(menuRow.id) },
                { label: 'Rename', run: () => setRenaming(menuRow.id) },
                { label: 'Export WAV', run: () => void exportKept(menuRow.id, menuRow.name) },
                { label: 'Delete drop', danger: true, confirm: 'Delete for good?', hint: 'Pads that have it keep their copy', run: () => remove(menuRow.id) },
              ]}
            />
          )}
          <div className="dro-bankkeys">
            <button className="dro-key" disabled={!out} onClick={() => void saveCopy()} title="Keep the drop on the desk as a second entry (every drop is already saved as you make it)">
              {ICONS.save}
              SAVE COPY
            </button>
            <span className="dro-assignwrap">
              {ICONS.pads}
              <select
              className="dro-assign"
              value=""
              disabled={!chosen && !out}
              aria-label="Assign to pad"
              title={'Put ' + (chosen?.name ?? 'the drop on the desk') + ' on a sampler pad'}
              onChange={(e) => e.target.value && void assign(Number(e.target.value))}
            >
              <option value="">ASSIGN TO PAD</option>
              {pads.map((p, i) => (
                <option key={i} value={i}>
                  Pad {i + 1} · {padName(p) ?? 'empty'}
                </option>
              ))}
              </select>
            </span>
            <button
              className="dro-key"
              disabled={!chosen && !out}
              onClick={() => (chosen ? void exportKept(chosen.id, chosen.name) : out && exportWav(toWav(out), plate))}
              title="Export as a WAV file"
            >
              {ICONS.wav}
              EXPORT WAV
            </button>
          </div>
          <div className="dro-pads" role="group" aria-label="Sampler pads">
            <span>PADS</span>
            {pads.map((p, i) => (
              <button
                key={i}
                className={'dro-pad' + (p.playing ? ' playing' : '') + (onPad === i ? ' fresh' : '')}
                disabled={!p.name}
                {...padHold(i)}
                title={p.name ? 'Play pad ' + (i + 1) + ': ' + padName(p) + ' (on the floor)' : 'Pad ' + (i + 1) + ' is empty'}
              >
                {i + 1}
              </button>
            ))}
          </div>
        </section>

        {/* ── VOICE EFFECTS: the style, its knobs, the sound fired with it, and the drop's level ── */}
        <section className="dro-col dro-fx" aria-label="Voice effects">
          <ColumnHead className="dro-head" mark={ICONS.effects} title="VOICE EFFECTS" note="Shape and dub your drop" />
          <div className="dro-fxbody">
            <div className="dro-fxmain">
              <div className="dro-styles" role="group" aria-label="Style">
                {STYLES.map((s) => (
                  <button
                    key={s.id}
                    className={'dro-key' + (options.style === s.id ? ' on' : '')}
                    aria-pressed={options.style === s.id}
                    title={s.hint}
                    onClick={() => setOptions({ style: s.id, ...s.set })}
                  >
                    {s.label.toUpperCase()}
                  </button>
                ))}
              </div>
              {/* Every effect on its own knob; double-click puts it back to the style's value. */}
              <div className="dro-knobs">
                <Knob
                  label="PITCH"
                  origin={0}
                  value={options.pitch}
                  min={-8}
                  max={6}
                  reset={style.set.pitch}
                  format={(v) => (Math.round(v) > 0 ? '+' : '') + Math.round(v) + ' st'}
                  onChange={(v) => setOptions({ pitch: Math.round(v) })}
                />
                <Knob label="ECHO" origin={0} value={options.echo} min={0} max={1} reset={style.set.echo} format={pct} onChange={(v) => setOptions({ echo: v })} />
                <Knob
                  label="TIME"
                  origin={0.08}
                  value={options.echoTime}
                  min={0.08}
                  max={0.75}
                  reset={style.set.echoTime}
                  format={(v) => Math.round(v * 1000) + ' ms'}
                  onChange={(v) => setOptions({ echoTime: v })}
                />
                <Knob label="VERB" origin={0} value={options.reverb} min={0} max={1} reset={style.set.reverb} format={pct} onChange={(v) => setOptions({ reverb: v })} />
                <Knob label="DIRTY" origin={0} value={options.drive} min={0} max={1} reset={style.set.drive} format={pct} onChange={(v) => setOptions({ drive: v })} />
                <Knob
                  label="BASS"
                  origin={0}
                  value={options.bass}
                  min={-1}
                  max={1}
                  reset={style.set.bass}
                  format={(v) => (v > 0 ? '+' : '') + (v * 9).toFixed(1) + ' dB'}
                  onChange={(v) => setOptions({ bass: v })}
                />
              </div>
              <div className="dro-fire">
                <span>FIRE SOUND</span>
                <div>
                  <select value={options.sfx} aria-label="Fire sound with the drop" onChange={(e) => setOptions({ sfx: e.target.value })}>
                    <option value="">None</option>
                    {SFX.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={options.sfxAt}
                    aria-label="When the fire sound comes in"
                    disabled={!options.sfx}
                    onChange={(e) => setOptions({ sfxAt: e.target.value as 'start' | 'end' })}
                  >
                    <option value="start">at the start</option>
                    <option value="end">at the end</option>
                  </select>
                  <div className={'dro-sfxlevel' + (options.sfx ? '' : ' off')} title="How loud the fire sound is under the voice">
                    <Knob
                      label="LEVEL"
                      value={options.sfxLevel ?? 0.8}
                      min={0}
                      max={1}
                      origin={0}
                      reset={0.8}
                      format={pct}
                      onChange={(v) => setOptions({ sfxLevel: v })}
                    />
                  </div>
                </div>
              </div>
            </div>
            <div className="dro-out">
              <div className="dro-fader">
                <Fader value={level} label="Drop level" onChange={setLevel} />
              </div>
              <output>{dbText(level)}</output>
              {cueKey('')}
            </div>
          </div>
        </section>
      </div>
      <footer className="dro-about">
        <span className="dro-flame">{flame}</span>
        <b>ABOUT DROPS</b>
        <p>Short voice phrases, shouts and custom messages to fire during your set.</p>
      </footer>
    </div>
  )
}
