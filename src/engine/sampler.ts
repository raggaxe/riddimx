import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { gate, needPhones, onPhonesLost, type CueMode } from './cue'
import { toast } from '../toasts'
import { DEFAULT_PADS, sfx, sfxLabel } from './soundsystem'

/**
 * Sixteen sample pads (jingles, effects, drops), shown eight at a time, and the DROP key: one more slot
 * for the drop played from the mixer. Each holds a sound-system effect that comes with the app or an
 * audio file of the user's, and plays it into the master mix, levelled to the others (NORMALIZE),
 * trimmed by its own gain and, if cut, only between its start and its end (the sound itself is never
 * changed). They are kept in the browser's IndexedDB, so they are still there next time.
 */
export const PADS = 16
/** Pads on one page: of the Sampler tab, and of the number keys that fire them. */
export const PAD_PAGE = 8
/** The DROP key's slot, after the pads. It plays once and stops on a second press, whatever the mode. */
export const DROP_PAD = PADS
const SLOTS = PADS + 1

/** How a pad plays: pressed to start and again to stop, only while held, or round and round. */
export type PlayMode = 'latch' | 'touch' | 'loop'
export const PLAY_MODES: { id: PlayMode; label: string; hint: string }[] = [
  { id: 'latch', label: 'LATCH', hint: 'Press: plays once. Press again: stops' },
  { id: 'touch', label: 'TOUCH', hint: 'Plays only while the pad is held' },
  { id: 'loop', label: 'LOOP', hint: 'Press: repeats until the pad is pressed again, or STOP' },
]
/** A pad's own trim, in dB either way, on top of the levelling. */
export const PAD_GAIN = 6
/** Every sample is brought to the same peak (-1 dB, as drops are made); a very quiet one rises 12 dB at most. */
const LEVEL_PEAK = 0.89
const LEVEL_MAX = 4
const WAVE_BINS = 56
/** The shortest a cut pad can be, and the fade that keeps a cut edge from clicking (seconds). */
const MIN_LENGTH = 0.05
const EDGE = 0.004

/** Colours a pad can be given: red, green and blue, and the warm ones of the sound system. */
export const PAD_COLORS = [
  { id: 'red', label: 'Red', value: '#d4493f' },
  { id: 'green', label: 'Green', value: '#4f9d57' },
  { id: 'blue', label: 'Blue', value: '#4a86d8' },
  { id: 'gold', label: 'Gold', value: '#e5ae26' },
  { id: 'amber', label: 'Valve amber', value: '#dc7527' },
] as const
export type PadColor = (typeof PAD_COLORS)[number]['id']
export const PAD_NAME_MAX = 24

export interface Pad {
  label: string | null // the DJ's own name for the pad; `name` stays the sound's
  color: PadColor | null
  name: string | null
  playing: boolean
  looping: boolean
  duration: number // of the whole sound
  start: number // seconds into the sound where the pad begins
  end: number // and where it stops
  gain: number // dB, -PAD_GAIN..PAD_GAIN
  normalize: boolean // what the pad plays is brought to the level of the others
  peaks: number[] // the shape of what the pad plays, 0..1
}

/** What the pad is called on screen. */
export const padName = (p: Pad): string | null => (p.name === null ? null : (p.label ?? p.name))

/** How long the pad plays for. */
export const padLength = (p: Pad): number => p.end - p.start

type Look = Pick<Pad, 'label' | 'color'>
/** A pad's cut as it is remembered: [start, end] in seconds. */
type Trim = [start: number, end: number]

/** A slot that is sounding: its nodes, and when it began over which stretch (for the playhead). */
interface Voice {
  source: AudioBufferSourceNode
  gain: GainNode
  since: number // context time
  from: number
  to: number
}

const EMPTY: Pad = { label: null, color: null, name: null, playing: false, looping: false, duration: 0, start: 0, end: 0, gain: 0, normalize: true, peaks: [] }

/** The loudest sample between two times, and the drawing of that stretch. */
function measure(buffer: AudioBuffer, from = 0, to = buffer.duration): { top: number; peaks: number[] } {
  const peaks = Array<number>(WAVE_BINS).fill(0)
  const a = Math.floor(from * buffer.sampleRate)
  const b = Math.min(buffer.length, Math.ceil(to * buffer.sampleRate))
  let top = 0
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c)
    for (let i = a; i < b; i++) {
      const v = Math.abs(d[i])
      const bin = Math.floor(((i - a) / (b - a)) * WAVE_BINS)
      if (v > peaks[bin]) peaks[bin] = v
      if (v > top) top = v
    }
  }
  return { top, peaks: peaks.map((v) => (top > 0 ? v / top : 0)) }
}

/** The factor that brings a stretch with this peak to the others' level (NORMALIZE). */
const levelFor = (top: number, normalize: boolean): number => (normalize && top > 0 ? Math.min(LEVEL_MAX, LEVEL_PEAK / top) : 1)

/** A cut that fits a sound of this length; none is the whole sound. */
function fitTrim(trim: Trim | null, duration: number): Trim {
  if (!trim) return [0, duration]
  const start = clamp(trim[0], 0, Math.max(0, duration - MIN_LENGTH))
  return [start, clamp(trim[1], Math.min(duration, start + MIN_LENGTH), duration)]
}

/** Anything sounding on the pads or the DROP key. */
export const anyPlaying = (s: SamplerState): boolean => s.drop.playing || s.pads.some((p) => p.playing)

export interface SamplerState {
  pads: Pad[]
  drop: Pad // the DROP key
  mode: PlayMode
  volume: number
  cue: boolean // CUE on: the pads are in the headphones
  cueMode: CueMode // with CUE on: off the floor ('only'), or on the floor as well ('main')
}

const DB = 'vx-sampler'
const STORE = 'pads'
const LS_CUE_MODE = 'vx_sampler_cue_mode'
const LS_MODE = 'vx_sampler_mode'
const LS_GAINS = 'vx_sampler_gains'
const LS_VOLUME = 'vx_sampler_volume'
const LS_LOOKS = 'vx_sampler_looks'
const LS_TRIMS = 'vx_sampler_trims'
const LS_RAW = 'vx_sampler_unlevelled' // the slots with NORMALIZE off

function read<T>(key: string, parse: (v: string) => T, otherwise: T): T {
  try {
    const v = localStorage.getItem(key)
    return v === null ? otherwise : parse(v)
  } catch {
    return otherwise
  }
}

function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* not remembered */
  }
}

const savedMode = (): PlayMode => read(LS_MODE, (v) => (PLAY_MODES.some((m) => m.id === v) ? (v as PlayMode) : 'latch'), 'latch')
const savedGains = (): number[] => {
  const list = read<unknown>(LS_GAINS, JSON.parse, [])
  return Array.from({ length: SLOTS }, (_, i) => clamp(Number(Array.isArray(list) ? list[i] : 0) || 0, -PAD_GAIN, PAD_GAIN))
}
const savedVolume = (): number => read(LS_VOLUME, (v) => clamp(Number(v), 0, 1), 0.8)

const savedLooks = (): Look[] => {
  const list = read<unknown>(LS_LOOKS, JSON.parse, [])
  return Array.from({ length: SLOTS }, (_, i) => {
    const x = (Array.isArray(list) ? list[i] : null) as Partial<Look> | null
    return {
      label: typeof x?.label === 'string' && x.label ? x.label.slice(0, PAD_NAME_MAX) : null,
      color: PAD_COLORS.find((c) => c.id === x?.color)?.id ?? null,
    }
  })
}

const savedNormalize = (): boolean[] => {
  const off = read<unknown>(LS_RAW, JSON.parse, [])
  return Array.from({ length: SLOTS }, (_, i) => !(Array.isArray(off) && off.includes(i)))
}

const savedTrims = (): (Trim | null)[] => {
  const list = read<unknown>(LS_TRIMS, JSON.parse, [])
  return Array.from({ length: SLOTS }, (_, i) => {
    const x: unknown = Array.isArray(list) ? list[i] : null
    return Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]) ? [x[0] as number, x[1] as number] : null
  })
}

const savedCueMode = (): CueMode => read(LS_CUE_MODE, (v) => (v === 'main' ? 'main' : 'only'), 'only')

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
}

async function dbRun<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const base = await db()
  return new Promise((resolve, reject) => {
    const request = run(base.transaction(STORE, mode).objectStore(STORE))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/**
 *   pad ─► its gain ─► input ─┬─► out (volume) ─► floor (closed on CUE without +M) ─► master, or the Dub Box
 *                  └─► phones (open on CUE) ─► headphones
 *   shouts ─► shoutOut (volume) ─► the same place, CUE or not: they belong to the performance
 */
class Sampler extends Store<SamplerState> {
  private input: GainNode
  private floor: GainNode
  private phones: GainNode
  private shoutOut: GainNode
  private out: GainNode
  private buffers: (AudioBuffer | null)[] = Array(SLOTS).fill(null)
  private voices: (Voice | null)[] = Array(SLOTS).fill(null)
  private levels: number[] = Array(SLOTS).fill(1)
  private trims = savedTrims() // kept apart from the state: a pad still being restored has its cut too

  /** Told when the DJ puts a sound on a pad or takes it off (not when the pads are restored). */
  readonly onSound = new Set<(index: number) => void>()
  /** Once the pads are back: the ones holding a sound the DJ put there. */
  readonly restored: Promise<number[]>

  constructor() {
    const gains = savedGains()
    const looks = savedLooks()
    const normalize = savedNormalize()
    const slots = Array.from({ length: SLOTS }, (_, i): Pad => ({ ...EMPTY, ...looks[i], gain: gains[i], normalize: normalize[i] }))
    super({ pads: slots.slice(0, PADS), drop: slots[DROP_PAD], mode: savedMode(), volume: savedVolume(), cue: false, cueMode: savedCueMode() })
    const gain = (v: number): GainNode => {
      const g = mixer.ctx.createGain()
      g.gain.value = v
      return g
    }
    this.input = gain(1)
    this.out = gain(this.state.volume)
    this.floor = gain(1)
    this.phones = gain(0)
    this.shoutOut = gain(this.state.volume)
    this.input.connect(this.out).connect(this.floor).connect(mixer.masterGain)
    this.input.connect(this.phones).connect(mixer.cueBus)
    this.shoutOut.connect(mixer.masterGain)
    onPhonesLost(() => {
      this.stopPreview()
      if (this.state.cue && this.state.cueMode === 'only') {
        toast.warn('Headphones disconnected', 'The Sampler was on CUE without +M, so it stays off the floor. Turn its CUE off to send it.', { key: 'cue-sampler' })
      }
    })
    this.restored = this.restore()
  }

  /** A pad, or the DROP key. */
  slot(index: number): Pad {
    return index === DROP_PAD ? this.state.drop : this.state.pads[index]
  }

  /** What the Sampler is putting out, for its meter. */
  get output(): AudioNode {
    return this.out
  }

  /** The sound on a slot, to draw it. */
  buffer(index: number): AudioBuffer | null {
    return this.buffers[index]
  }

  private patch(index: number, change: Partial<Pad>): void {
    if (index === DROP_PAD) this.set({ drop: { ...this.state.drop, ...change } })
    else this.set({ pads: this.state.pads.map((p, i) => (i === index ? { ...p, ...change } : p)) })
  }

  private async restore(): Promise<number[]> {
    const chosen: number[] = []
    for (let i = 0; i < SLOTS; i++) {
      try {
        type Saved = { name: string; data?: ArrayBuffer; sfx?: string; cleared?: boolean }
        const saved = await dbRun<Saved | undefined>('readonly', (s) => s.get(i))
        if (saved?.cleared) continue
        // A pad nobody has touched holds its default sound-system effect.
        const bundled = saved ? saved.sfx : DEFAULT_PADS[i]
        if (bundled) {
          this.hold(i, await sfx(bundled), sfxLabel(bundled))
          if (saved) chosen.push(i)
          continue
        }
        if (!saved?.data) continue
        this.hold(i, await mixer.ctx.decodeAudioData(saved.data.slice(0)), saved.name)
        chosen.push(i)
      } catch {
        /* a pad that cannot be restored simply stays empty */
      }
    }
    return chosen
  }

  /** A sound now on a pad: cut as the pad was left, levelled, and drawn. */
  private hold(index: number, buffer: AudioBuffer, name: string): void {
    const [start, end] = fitTrim(this.trims[index], buffer.duration)
    const { top, peaks } = measure(buffer, start, end)
    this.buffers[index] = buffer
    this.levels[index] = levelFor(top, this.slot(index).normalize)
    this.patch(index, { name, duration: buffer.duration, start, end, peaks })
  }

  private keepTrim(index: number, trim: Trim | null): void {
    this.trims[index] = trim
    keep(LS_TRIMS, JSON.stringify(this.trims))
  }

  /**
   * Where a pad starts and stops, in seconds. The sound is not changed: setTrim(i, 0, Infinity) gives
   * the whole of it back. A pad on LOOP takes the new points at once; one playing once ends as it began.
   */
  setTrim(index: number, from: number, to: number): void {
    const buffer = this.buffers[index]
    if (!buffer) return
    const [start, end] = fitTrim([from, to], buffer.duration)
    this.keepTrim(index, start > 0 || end < buffer.duration ? [start, end] : null)
    const { top, peaks } = measure(buffer, start, end)
    this.levels[index] = levelFor(top, this.slot(index).normalize)
    const voice = this.voices[index]
    if (voice?.source.loop) {
      const at = this.position(index) ?? start
      voice.source.loopStart = start
      voice.source.loopEnd = end
      // Where the playhead is, counted again from the new points.
      voice.from = start
      voice.to = end
      voice.since = mixer.ctx.currentTime - (at > start && at < end ? at - start : 0)
    }
    this.patch(index, { start, end, peaks })
    this.relevel(index)
  }

  /** NORMALIZE: what the pad plays is brought to the others' level, or left as the sound is. */
  setNormalize(index: number, on: boolean): void {
    this.keepNormalize(index, on)
    const buffer = this.buffers[index]
    if (!buffer) return
    const { start, end } = this.slot(index)
    this.levels[index] = levelFor(measure(buffer, start, end).top, on)
    this.relevel(index)
  }

  private keepNormalize(index: number, on: boolean): void {
    this.patch(index, { normalize: on })
    keep(LS_RAW, JSON.stringify(this.slots().flatMap((p, i) => (p.normalize ? [] : [i]))))
  }

  /** The slot's sound as the pad plays it (its cut and its level), to hand to the Dub Box. */
  render(index: number): AudioBuffer | null {
    const buffer = this.buffers[index]
    if (!buffer) return null
    const { start, end } = this.slot(index)
    const from = Math.floor(start * buffer.sampleRate)
    const frames = Math.max(1, Math.min(buffer.length, Math.ceil(end * buffer.sampleRate)) - from)
    const out = mixer.ctx.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate)
    const level = this.padLevel(index)
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const all = buffer.getChannelData(c)
      const d = out.getChannelData(c)
      for (let i = 0; i < frames; i++) d[i] = clamp(all[from + i] * level, -1, 1)
    }
    return out
  }

  /** How far into the sound a sounding pad is, in seconds. */
  position(index: number): number | null {
    const v = this.voices[index]
    if (!v) return null
    const past = Math.max(0, mixer.ctx.currentTime - v.since)
    const length = v.to - v.from
    return v.from + (v.source.loop ? past % length : Math.min(past, length))
  }

  private slots(): Pad[] {
    return [...this.state.pads, this.state.drop]
  }

  /** Put one of the app's sound-system effects on a pad. */
  async assign(index: number, id: string): Promise<boolean> {
    try {
      const buffer = await sfx(id)
      this.stop(index)
      this.reset(index)
      this.hold(index, buffer, sfxLabel(id))
      this.onSound.forEach((told) => told(index))
      await dbRun('readwrite', (s) => s.put({ name: sfxLabel(id), sfx: id }, index)).catch(() => undefined)
      return true
    } catch {
      return false
    }
  }

  /** CUE on or off. It only comes on with headphones to hear it in. */
  toggleCue(): void {
    if (!this.state.cue && !needPhones()) return
    if (this.state.cue) this.stopPreview()
    this.set({ cue: !this.state.cue })
    this.applyCue()
  }

  setCueMode(cueMode: CueMode): void {
    this.set({ cueMode })
    this.applyCue()
    keep(LS_CUE_MODE, cueMode)
  }

  private applyCue(): void {
    const { cue, cueMode } = this.state
    gate(this.floor, !(cue && cueMode === 'only'))
    gate(this.phones, cue)
  }

  /** Listening while browsing sounds: only with the Sampler on CUE and headphones to hear it in. */
  mayBrowse(): boolean {
    if (!needPhones()) return false
    if (this.state.cue) return true
    toast.info('Turn CUE on to listen', 'Sounds are only played while browsing with the Sampler on CUE.', { key: 'cue-browse' })
    return false
  }

  /** Listen to one of the app's effects before using it. */
  async preview(id: string): Promise<void> {
    if (!this.mayBrowse()) return
    const buffer = await sfx(id).catch(() => null)
    if (buffer) this.previewBuffer(buffer)
  }

  private previewing: AudioBufferSourceNode | null = null

  /**
   * Listen to a sound that is not on a pad (a drop, a file being browsed): in the headphones, never in
   * the mix. Calling again stops the last one first. False (and nothing heard) without headphones.
   */
  previewBuffer(buffer: AudioBuffer, onEnd?: () => void): boolean {
    this.stopPreview()
    if (!needPhones()) {
      onEnd?.()
      return false
    }
    mixer.resume()
    const source = mixer.ctx.createBufferSource()
    source.buffer = buffer
    source.connect(mixer.cueBus)
    source.onended = () => {
      if (this.previewing === source) this.previewing = null
      onEnd?.()
    }
    this.previewing = source
    source.start()
    return true
  }

  stopPreview(): void {
    const s = this.previewing
    this.previewing = null
    if (s) {
      s.onended?.(new Event('ended'))
      s.onended = null
      s.stop()
    }
  }

  /** Put an audio file on a pad. `normalize` off keeps it as loud as it is (a drop comes with its level). */
  async load(index: number, file: File, normalize = true): Promise<boolean> {
    try {
      const data = await file.arrayBuffer()
      const buffer = await mixer.ctx.decodeAudioData(data.slice(0))
      this.stop(index)
      this.reset(index)
      const name = file.name.replace(/\.[^.]+$/, '')
      if (!normalize) this.keepNormalize(index, false)
      this.hold(index, buffer, name)
      this.onSound.forEach((told) => told(index))
      await dbRun('readwrite', (s) => s.put({ name, data }, index)).catch(() => undefined)
      return true
    } catch {
      return false
    }
  }

  /** A slot about to take another sound, or none: its own gain, name, colour and cut go. */
  private reset(index: number): void {
    this.setGain(index, 0)
    this.setLook(index, { label: null, color: null })
    this.keepTrim(index, null)
    this.keepNormalize(index, true)
  }

  clear(index: number): void {
    this.stop(index)
    this.buffers[index] = null
    this.levels[index] = 1
    this.reset(index)
    this.patch(index, { name: null, duration: 0, start: 0, end: 0, peaks: [] })
    this.onSound.forEach((told) => told(index))
    // Remembered as emptied, so a built-in effect does not come back on its own.
    void dbRun('readwrite', (s) => s.put({ cleared: true }, index)).catch(() => undefined)
  }

  /** Where the pads sound: straight into the master, or through another input (the Dub Box). */
  route(node: AudioNode | null): void {
    for (const end of [this.floor, this.shoutOut]) {
      end.disconnect()
      end.connect(node ?? mixer.masterGain)
    }
  }

  setMode(mode: PlayMode): void {
    this.set({ mode })
    keep(LS_MODE, mode)
  }

  /** The factor a pad plays at: its levelling and its own trim. */
  private padLevel(index: number): number {
    return this.levels[index] * Math.pow(10, this.slot(index).gain / 20)
  }

  /** A pad that is sounding takes its level as it is now. */
  private relevel(index: number): void {
    this.voices[index]?.gain.gain.setTargetAtTime(this.padLevel(index), mixer.ctx.currentTime, 0.01)
  }

  /** A pad's trim, in dB. Heard at once on a pad that is sounding. */
  setGain(index: number, db: number): void {
    this.patch(index, { gain: clamp(db, -PAD_GAIN, PAD_GAIN) })
    this.relevel(index)
    keep(LS_GAINS, JSON.stringify(this.slots().map((p) => p.gain)))
  }

  private setLook(index: number, change: Partial<Look>): void {
    this.patch(index, change)
    keep(LS_LOOKS, JSON.stringify(this.slots().map((p) => ({ label: p.label, color: p.color }))))
  }

  /** The DJ's name for a pad; empty (or the sound's own) goes back to the sound's name. */
  setName(index: number, name: string): void {
    const label = name.slice(0, PAD_NAME_MAX)
    this.setLook(index, { label: label.trim() && label !== this.slot(index).name ? label : null })
  }

  setColor(index: number, color: PadColor | null): void {
    this.setLook(index, { color })
  }

  /** Pad pressed. What it does is the playback mode's. */
  press(index: number): void {
    const mode = index === DROP_PAD ? 'latch' : this.state.mode
    if (this.voices[index]) {
      this.stop(index)
      if (mode !== 'touch') return
    }
    this.start(index, mode === 'loop')
  }

  /** Pad let go: only TOUCH cares. */
  release(index: number): void {
    if (this.state.mode === 'touch' && index !== DROP_PAD) this.stop(index)
  }

  /** PLAY and STOP of the editor: a press of the pad, except that TOUCH needs no holding. */
  toggle(index: number): void {
    if (this.voices[index]) this.stop(index)
    else this.start(index, this.state.mode === 'loop' && index !== DROP_PAD)
  }

  private start(index: number, loop: boolean): void {
    const buffer = this.buffers[index]
    if (!buffer) return
    mixer.resume()
    const { start, end, duration } = this.slot(index)
    const source = mixer.ctx.createBufferSource()
    source.buffer = buffer
    source.loop = loop
    if (loop) {
      source.loopStart = start
      source.loopEnd = end
    }
    const gain = mixer.ctx.createGain()
    gain.gain.value = this.padLevel(index)
    gain.connect(this.input)
    const now = mixer.ctx.currentTime
    // A cut pad starts (and, played once, ends) in the middle of the sound: a short fade on its own node.
    let edge: GainNode | null = null
    if (start > 0 || end < duration) {
      edge = mixer.ctx.createGain()
      edge.gain.setValueAtTime(0, now)
      edge.gain.linearRampToValueAtTime(1, now + EDGE)
      if (!loop) {
        edge.gain.setValueAtTime(1, now + Math.max(EDGE, end - start - EDGE))
        edge.gain.linearRampToValueAtTime(0, now + Math.max(EDGE * 2, end - start))
      }
      source.connect(edge).connect(gain)
    } else source.connect(gain)
    source.onended = () => {
      edge?.disconnect()
      gain.disconnect()
      if (this.voices[index]?.source === source) {
        this.voices[index] = null
        this.patch(index, { playing: false, looping: false })
      }
    }
    this.voices[index] = { source, gain, since: now, from: start, to: end }
    if (loop) source.start(now, start)
    else source.start(now, start, end - start)
    this.patch(index, { playing: true, looping: loop })
  }

  /** Play a sound once into the mix, outside the pads (e.g. the rewind's shout). */
  async shout(id: string): Promise<void> {
    const buffer = await sfx(id).catch(() => null)
    if (!buffer) return
    const source = mixer.ctx.createBufferSource()
    source.buffer = buffer
    source.connect(this.shoutOut)
    source.onended = () => this.shouts.delete(source)
    this.shouts.add(source)
    source.start()
  }

  private shouts = new Set<AudioBufferSourceNode>()

  stop(index: number): void {
    const voice = this.voices[index]
    if (!voice) return
    this.voices[index] = null
    // A few milliseconds of fade, so a sound cut in the middle does not click.
    const now = mixer.ctx.currentTime
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now)
    voice.gain.gain.linearRampToValueAtTime(0, now + 0.012)
    voice.source.stop(now + 0.015)
    this.patch(index, { playing: false, looping: false })
  }

  /** Told when every pad is silenced: a sound waiting for its moment must not start after that. */
  readonly onStopAll = new Set<() => void>()

  /** Silence every pad at once. */
  stopAll(): void {
    this.onStopAll.forEach((told) => told())
    this.stopPreview()
    this.shouts.forEach((s) => s.stop())
    this.shouts.clear()
    for (let i = 0; i < SLOTS; i++) this.stop(i)
  }

  setVolume(v: number): void {
    this.set({ volume: clamp(v, 0, 1) })
    keep(LS_VOLUME, String(this.state.volume))
    for (const g of [this.out, this.shoutOut]) g.gain.setTargetAtTime(this.state.volume, mixer.ctx.currentTime, 0.01)
  }
}

export const sampler = new Sampler()
