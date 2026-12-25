import { useEffect, useMemo, useRef, useState } from 'react'
import { holds } from '../engine/dropkey'
import { dropToEdit, myDrops, type DropRecipe } from '../engine/mydrops'
import { MicTake, STYLES, SUGGESTIONS, canSpeak, render, speak, voices, type DropOptions, type Voice } from '../engine/drops'
import { mixer } from '../engine/mixer'
import { toWav } from '../engine/wavfile'
import { DROP_PAD, sampler } from '../engine/sampler'
import { SFX } from '../engine/soundsystem'
import { useStore } from '../store'
import { Knob } from './Knob'
import { ClipPicker, cut } from './ClipPicker'
import { ColumnHead, lineIcon } from './ColumnHead'
import { Fader } from './StemDesk'
import { useToastError } from './Toaster'
import { RowMenu } from './RowMenu'
import { DragField, typedNumber } from './DragField'
import { SoundEditor } from './SoundEditor'
import { DropSend, type DropTarget } from './DropSend'
import { DROP_DRAG } from './SoundLibrary'
import { Tag, type IconName } from './icons'

const STYLE_ICON: Record<string, IconName> = { mc: 'mic', dub: 'echo', gigante: 'giant', megafone: 'megaphone', radio: 'radio', limpo: 'drop' }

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

/** The drop at its level (the channel fader) and, with NORMALIZE, its peak back just under full (-1 dB). */
function leveled(buffer: AudioBuffer, level: number, normalize: boolean): AudioBuffer {
  let factor = level
  if (normalize) {
    let peak = 0
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const d = buffer.getChannelData(c)
      for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]))
    }
    if (peak > 0) factor *= Math.min(4, 0.89 / peak)
  }
  if (Math.abs(factor - 1) < 0.005) return buffer
  const out = new AudioBuffer({
    length: buffer.length,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  })
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c).slice()
    for (let i = 0; i < d.length; i++) d[i] *= factor
    out.copyToChannel(d, c)
  }
  return out
}

const play = <path d="M5 3v10l8-5z" fill="currentColor" />
const stop = <path d="M4 4h8v8H4z" fill="currentColor" />
const dbText = (v: number) => (v < 0.001 ? '−∞ dB' : (20 * Math.log10(v)).toFixed(1).replace('-', '−') + ' dB')
/** The GAIN field's floor: below it the drop is silent. */
const QUIETEST = -48
const toDb = (level: number) => (level < 0.001 ? QUIETEST : Math.max(QUIETEST, 20 * Math.log10(level)))
const fromDb = (db: number) => (db <= QUIETEST ? 0 : Math.min(1, Math.pow(10, db / 20)))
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
  wav: lineIcon('M3 12h1M7 9v6M11 5v14M15 9v6M19 11v2'),
}

/**
 * Drops, in three columns: on the left the DROP BUILDER (CREATE: where the voice comes from) or, for the
 * drop chosen in the bank, the DROP EDITOR (EDIT: the same editor the Sampler has); in the middle the
 * DROP BANK, where every drop made here is kept as it is made, with SEND TO the DROP key or a pad; and
 * on the right the VOICE EFFECTS with the drop's level.
 */
export function DropsPanel() {
  const { pads, drop: dropKey } = useStore(sampler)
  const hp = !!useStore(mixer).hpDevice
  const [saved, setSaved] = useState(load)
  const { text, source, voice, rate, options } = saved
  const [list, setList] = useState<Voice[]>([])
  const [raw, setRaw] = useState<AudioBuffer | null>(null) // the voice before the style
  const [drop, setDrop] = useState<AudioBuffer | null>(null) // with the style, before trim and level
  const [trim, setTrimState] = useState<[number, number]>([0, 1])
  const [level, setLevelState] = useState(1)
  const [normalize, setNormalizeState] = useState(true)
  const [plain, setPlain] = useState(false) // a drop kept before the desk: its sound as it is
  const [view, setView] = useState<'create' | 'edit'>('create')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useToastError('drops', 'Drops', error)
  const [playing, setPlaying] = useState(false)
  const [recording, setRecording] = useState(false)
  const [listen, setListen] = useState(true) // play the drop again after each change
  const [current, setCurrent] = useState<string | null>(null) // its entry in My drops
  const take = useRef<MicTake | null>(null)
  const spoken = useRef('') // text|voice|rate of the voice in `raw`
  const clipName = useRef('') // the track a cut came from
  const heardChange = useRef(false)
  const dirty = useRef(false) // changed here since it was opened: keep it in My drops
  const another = useRef(false) // CREATE was pressed over a kept drop: the next voice gets its own entry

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
    setPlain(false)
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
  const setNormalize = (on: boolean) => {
    dirty.current = true
    setNormalizeState(on)
  }
  /** A new voice on the desk (made, recorded or cut): the trim opens up again. */
  const newVoice = (v: AudioBuffer | null) => {
    if (v && another.current) {
      another.current = false
      setCurrent(null)
      setPicked(null)
    }
    dirty.current = true
    setTrimState([0, 1])
    setPlain(false)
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
    if (plain) return setDrop(raw)
    let stale = false
    const timer = window.setTimeout(async () => {
      try {
        const next = await render(raw, options)
        if (stale) return
        setDrop(next)
        if (heardChange.current) {
          heardChange.current = false
          cue(final(next, trim, level, normalize))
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
  }, [raw, options, plain])

  const final = (d: AudioBuffer, t: [number, number], l: number, n: boolean) => leveled(t[0] > 0.001 || t[1] < 0.999 ? cut(d, t[0] * d.duration, t[1] * d.duration) : d, l, n)
  const out = useMemo(() => (drop ? final(drop, trim, level, normalize) : null), [drop, trim, level, normalize])

  const name =
    source === 'mic' ? 'My voice' : source === 'track' ? 'Cut ' + clipName.current.slice(0, 20) : (text.trim() || 'Drop').replace(/[!?.,]+$/, '').slice(0, 24)

  // Every drop made or changed here is kept in My drops (one entry per drop, updated as it changes).
  useEffect(() => {
    if (!out || !raw || !dirty.current) return
    const timer = window.setTimeout(async () => {
      dirty.current = false
      const recipe: DropRecipe = {
        source,
        text,
        options,
        trim,
        level,
        normalize,
        plain,
        raw: toWav(raw).buffer,
      }
      if (current && (await myDrops.update(current, out, recipe))) return
      const row = await myDrops.save(name, out, recipe)
      if (row) setCurrent(row.id)
      else setError("Couldn't keep the drop in the app.")
    }, 700)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [out, normalize])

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
  /**
   * A kept drop in the editor, with its voice and settings, to change it. One kept before the desk has
   * only its sound: it opens as it is, and takes a style if one is picked.
   */
  const open = async (id: string) => {
    setPicked(id)
    const r = await myDrops.recipe(id)
    const v = r ? await mixer.ctx.decodeAudioData(r.raw.slice(0)) : await myDrops.buffer(id)
    if (!v) return setError("Couldn't open that drop.")
    dirty.current = false
    another.current = false
    spoken.current = r?.source === 'mac' ? r.text + '|' + voice + '|' + rate : ''
    const clean = STYLES.find((x) => x.id === 'limpo')!
    update(r ? { source: r.source, text: r.text, options: r.options } : { source: 'track', options: { style: clean.id, ...clean.set, sfx: '', sfxAt: 'end' } })
    setTrimState(r?.trim ?? [0, 1])
    setLevelState(r?.level ?? 1)
    setNormalizeState(r?.normalize ?? true)
    setPlain(r ? !!r.plain : true)
    setDrop(null) // the last one's sound must not be taken for this one's
    setRaw(v)
    setCurrent(id)
    setView('edit')
  }
  const asked = useStore(dropToEdit).id
  useEffect(() => {
    if (!asked) return
    dropToEdit.ask(null)
    void open(asked)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked])
  /** + NEW: an empty desk; the next drop gets its own entry in My drops. */
  const fresh = () => {
    sampler.stopPreview()
    dirty.current = false
    another.current = false
    setRaw(null)
    setDrop(null)
    setTrimState([0, 1])
    setLevelState(1)
    setNormalizeState(true)
    setPlain(false)
    setCurrent(null)
    setPicked(null)
    setView('create')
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
  /** Where this drop is: the DROP key and the pads that hold it. */
  const placesOf = (d: { name: string; duration: number }) => [...(holds(dropKey, d) ? ['DROP'] : []), ...pads.flatMap((p, i) => (holds(p, d) ? [String(i + 1)] : []))]

  /** The sound the bank's keys act on: the drop on the desk, or the kept one when another row is picked. */
  const chosenWav = async (id: string): Promise<Uint8Array<ArrayBuffer> | null> => {
    // The bank's own sound, unless the desk has a change not kept yet: rendering again can differ a little.
    if (id === current && out && dirty.current) return toWav(out)
    const w = await myDrops.wav(id)
    return w ? w.slice() : null
  }
  /** SEND: a copy of the drop goes on a pad or the DROP key, as loud as it was made. */
  const send = async (slot: number, what: DropTarget) => {
    const wav = what.id ? await chosenWav(what.id) : out ? toWav(out) : null
    if (!wav) return
    const ok = await sampler.load(slot, new File([wav], what.name + '.wav', { type: 'audio/wav' }), false)
    if (!ok) setError((slot === DROP_PAD ? 'The DROP key' : 'The pad') + " didn't take the sound.")
  }
  const exportKept = async (id: string, as: string) => {
    const w = await chosenWav(id)
    if (w) exportWav(w, as)
  }
  /** SAVE COPY: the drop on the desk gets a second entry, which the desk goes on changing. */
  const saveCopy = async () => {
    if (!out || !raw) return
    const recipe: DropRecipe = { source, text, options, trim, level, normalize, plain, raw: toWav(raw).buffer }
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
  const plate = mine.find((d) => d.id === current)?.name ?? (out ? name : 'No drop')
  const target: DropTarget | null = chosen ?? (out ? { id: null, name, duration: out.duration } : null)
  const editing = view === 'edit' && !!raw
  const length = drop?.duration ?? 0
  /** The editor's cut, in seconds; the desk keeps it as parts of the whole. */
  const cutAt = (from: number, to: number) => {
    if (!drop) return
    const t: [number, number] = [from / drop.duration, to / drop.duration]
    setTrim(t)
    if (listen) cue(final(drop, t, level, normalize))
  }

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
        {/* ── DROP BUILDER (where the voice comes from) or DROP EDITOR (the chosen drop) ── */}
        <section className="dro-col dro-builder" aria-label={editing ? 'Drop editor' : 'Drop builder'}>
          <ColumnHead className="dro-head" mark={ICONS.builder} title={editing ? 'DROP EDITOR' : 'DROP BUILDER'} note={editing ? plate : 'Create a custom drop (voice or sample)'}>
            <div className="dro-view" role="radiogroup" aria-label="Create a drop or edit it">
              <button
                role="radio"
                aria-checked={!editing}
                className={'dro-key' + (!editing ? ' on' : '')}
                onClick={() => {
                  if (editing) another.current = true
                  setView('create')
                }}
                title="CREATE: type it, record it or cut it from a track. A new drop: the one in the editor stays as it is"
              >
                <Tag icon="plus">CREATE</Tag>
              </button>
              <button
                role="radio"
                aria-checked={editing}
                className={'dro-key' + (editing ? ' on' : '')}
                disabled={!raw}
                onClick={() => {
                  another.current = false
                  setView('edit')
                }}
                title="EDIT: the start, end and level of the drop on the desk"
              >
                <Tag icon="draw">EDIT</Tag>
              </button>
            </div>
          </ColumnHead>
          {editing ? (
            <SoundEditor
              buffer={drop}
              start={trim[0] * length}
              end={trim[1] * length}
              onTrim={cutAt}
              gain={
                <DragField
                  className="sed-field"
                  value={toDb(level)}
                  min={QUIETEST}
                  max={0}
                  step={0.5}
                  format={(db) => dbText(fromDb(db))}
                  parse={typedNumber}
                  onChange={(db) => setLevel(fromDb(db))}
                  label="Drop gain"
                  title="The drop's level. Drag up or down, or click and type, in dB"
                />
              }
              playing={playing}
              onPlay={listenKey}
              playTitle={cueTitle}
              normalize={normalize}
              onNormalize={setNormalize}
              waiting="Making the drop…"
            >
              <button className={'sed-key sed-cue' + (playing ? ' on' : '')} aria-pressed={playing} disabled={!out} onClick={listenKey} title={cueTitle}>
                {headphones}
                CUE
              </button>
              <button className={'sed-key' + (listen ? ' on' : '')} aria-pressed={listen} onClick={() => setListen(!listen)} title="Hear the drop again after every change (in the headphones)">
                <Tag icon="loop">AUTO</Tag>
              </button>
            </SoundEditor>
          ) : (
            <>
          <div className="dro-seg" role="group" aria-label="Where the voice comes from">
            {(
              [
                ['mac', 'TYPE', ICONS.type, 'Type it and a Mac voice says it'],
                ['mic', 'RECORD', ICONS.record, 'Say it on your microphone'],
                ['track', 'TRACK', ICONS.track, 'Cut a phrase from a track (a deck, the library or a file)'],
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
                <Tag icon={recording ? 'stop' : 'rec'}>{recording ? 'STOP' : 'REC'}</Tag>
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
              <Tag icon="loop">AUTO</Tag>
            </button>
          </div>
            </>
          )}
        </section>

        {/* ── DROP BANK: every drop made here, kept as it is made ── */}
        <section className="dro-col dro-bank" aria-label="Drop bank">
          <ColumnHead className="dro-head" mark={ICONS.bank} title="DROP BANK" note="Your saved drops">
            <button className="dro-key dro-folder" onClick={() => picker.current?.click()} title="Folder: bring a sound from a folder into the bank">
              {ICONS.folder}
              Folder
            </button>
            <button className="dro-key" onClick={fresh} title="An empty desk for a new drop (this one stays in the bank)">
              <Tag icon="plus">NEW</Tag>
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
              <li
                key={d.id}
                className={d.id === (picked ?? current) ? 'on' : ''}
                draggable={renaming !== d.id}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DROP_DRAG, d.id)
                  e.dataTransfer.effectAllowed = 'copy'
                }}
              >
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
                      if (d.id !== current || !raw) return void open(d.id)
                      another.current = false
                      setPicked(d.id)
                      setView('edit')
                    }}
                    onDoubleClick={() => setRenaming(d.id)}
                    title="Click: open it in the editor · Double-click: rename · Drag onto a SEND key"

                  >
                    {d.name}
                  </button>
                )}
                <span className="dro-time">{d.duration.toFixed(1)}s</span>
                <span className={'dro-on' + (placesOf(d).length ? ' has' : '')} title={placesOf(d).join(' ') || undefined}>
                  {placesOf(d).join(' ') || '—'}
                </span>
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
                { label: 'Open in the editor', run: () => void open(menuRow.id) },
                { label: 'Rename', run: () => setRenaming(menuRow.id) },
                { label: 'Export WAV', run: () => void exportKept(menuRow.id, menuRow.name) },
                { label: 'Delete drop', danger: true, confirm: 'Delete for good?', hint: 'Pads and the DROP key keep their copy', run: () => remove(menuRow.id) },
              ]}
            />
          )}
          <DropSend target={target} send={(slot, what) => void send(slot, what)} />
          <div className="dro-bankkeys">
            <button className="dro-key" disabled={!out} onClick={() => void saveCopy()} title="Keep the drop on the desk as a second entry (every drop is already saved as you make it)">
              {ICONS.save}
              COPY
            </button>
            <button
              className="dro-key"
              disabled={!chosen && !out}
              onClick={() => (chosen ? void exportKept(chosen.id, chosen.name) : out && exportWav(toWav(out), plate))}
              title="Export as a WAV file"
            >
              {ICONS.wav}
              WAV
            </button>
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
                    <Tag icon={STYLE_ICON[s.id]}>{s.label.length > 8 ? s.label.slice(0, 4).toUpperCase() : s.label.toUpperCase()}</Tag>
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
    </div>
  )
}
