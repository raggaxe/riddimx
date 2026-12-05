import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { gate, needPhones, onPhonesLost, type CueMode } from './cue'
import { toast } from '../toasts'
import { DEFAULT_PADS, sfx, sfxLabel } from './soundsystem'

/**
 * Eight sample pads (jingles, effects, drops). Each pad holds a sound-system effect that comes with
 * the app or an audio file of the user's, and plays it into the master mix, levelled to the others and
 * trimmed by its own gain. Pads are kept in the
 * browser's IndexedDB, so they are still there next time.
 */
export const PADS = 8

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
  duration: number
  gain: number // dB, -PAD_GAIN..PAD_GAIN
  peaks: number[] // the shape of the sound, 0..1
}

/** What the pad is called on screen. */
export const padName = (p: Pad): string | null => (p.name === null ? null : (p.label ?? p.name))

type Look = Pick<Pad, 'label' | 'color'>

const EMPTY: Pad = { label: null, color: null, name: null, playing: false, looping: false, duration: 0, gain: 0, peaks: [] }

/** The factor that levels a sound, and its drawing. */
function measure(buffer: AudioBuffer): { level: number; peaks: number[] } {
  const peaks = Array<number>(WAVE_BINS).fill(0)
  let top = 0
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c)
    for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i])
      const bin = Math.floor((i / d.length) * WAVE_BINS)
      if (v > peaks[bin]) peaks[bin] = v
      if (v > top) top = v
    }
  }
  return { level: top > 0 ? Math.min(LEVEL_MAX, LEVEL_PEAK / top) : 1, peaks: peaks.map((v) => (top > 0 ? v / top : 0)) }
}

export interface SamplerState {
  pads: Pad[]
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
  return Array.from({ length: PADS }, (_, i) => clamp(Number(Array.isArray(list) ? list[i] : 0) || 0, -PAD_GAIN, PAD_GAIN))
}
const savedVolume = (): number => read(LS_VOLUME, (v) => clamp(Number(v), 0, 1), 0.8)

const savedLooks = (): Look[] => {
  const list = read<unknown>(LS_LOOKS, JSON.parse, [])
  return Array.from({ length: PADS }, (_, i) => {
    const x = (Array.isArray(list) ? list[i] : null) as Partial<Look> | null
    return {
      label: typeof x?.label === 'string' && x.label ? x.label.slice(0, PAD_NAME_MAX) : null,
      color: PAD_COLORS.find((c) => c.id === x?.color)?.id ?? null,
    }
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
  private buffers: (AudioBuffer | null)[] = Array(PADS).fill(null)
  private voices: ({ source: AudioBufferSourceNode; gain: GainNode } | null)[] = Array(PADS).fill(null)
  private levels: number[] = Array(PADS).fill(1)

  constructor() {
    const gains = savedGains()
    const looks = savedLooks()
    super({ pads: Array.from({ length: PADS }, (_, i) => ({ ...EMPTY, ...looks[i], gain: gains[i] })), mode: savedMode(), volume: savedVolume(), cue: false, cueMode: savedCueMode() })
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
    void this.restore()
  }

  private patch(index: number, change: Partial<SamplerState['pads'][number]>): void {
    this.set({ pads: this.state.pads.map((p, i) => (i === index ? { ...p, ...change } : p)) })
  }

  private async restore(): Promise<void> {
    for (let i = 0; i < PADS; i++) {
      try {
        type Saved = { name: string; data?: ArrayBuffer; sfx?: string; cleared?: boolean }
        const saved = await dbRun<Saved | undefined>('readonly', (s) => s.get(i))
        if (saved?.cleared) continue
        // A pad nobody has touched holds its default sound-system effect.
        const bundled = saved ? saved.sfx : DEFAULT_PADS[i]
        if (bundled) {
          this.hold(i, await sfx(bundled), sfxLabel(bundled))
          continue
        }
        if (!saved?.data) continue
        this.hold(i, await mixer.ctx.decodeAudioData(saved.data.slice(0)), saved.name)
      } catch {
        /* a pad that cannot be restored simply stays empty */
      }
    }
  }

  /** A sound now on a pad: levelled and drawn. */
  private hold(index: number, buffer: AudioBuffer, name: string): void {
    const { level, peaks } = measure(buffer)
    this.buffers[index] = buffer
    this.levels[index] = level
    this.patch(index, { name, duration: buffer.duration, peaks })
  }

  /** Put one of the app's sound-system effects on a pad. */
  async assign(index: number, id: string): Promise<boolean> {
    try {
      const buffer = await sfx(id)
      this.stop(index)
      this.setGain(index, 0)
      this.setLook(index, { label: null, color: null })
      this.hold(index, buffer, sfxLabel(id))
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

  /** Put an audio file on a pad. */
  async load(index: number, file: File): Promise<boolean> {
    try {
      const data = await file.arrayBuffer()
      const buffer = await mixer.ctx.decodeAudioData(data.slice(0))
      this.stop(index)
      this.setGain(index, 0)
      this.setLook(index, { label: null, color: null })
      const name = file.name.replace(/\.[^.]+$/, '')
      this.hold(index, buffer, name)
      await dbRun('readwrite', (s) => s.put({ name, data }, index)).catch(() => undefined)
      return true
    } catch {
      return false
    }
  }

  clear(index: number): void {
    this.stop(index)
    this.buffers[index] = null
    this.levels[index] = 1
    this.setGain(index, 0)
    this.setLook(index, { label: null, color: null })
    this.patch(index, { name: null, duration: 0, peaks: [] })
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
    return this.levels[index] * Math.pow(10, this.state.pads[index].gain / 20)
  }

  /** A pad's trim, in dB. Heard at once on a pad that is sounding. */
  setGain(index: number, db: number): void {
    this.patch(index, { gain: clamp(db, -PAD_GAIN, PAD_GAIN) })
    this.voices[index]?.gain.gain.setTargetAtTime(this.padLevel(index), mixer.ctx.currentTime, 0.01)
    keep(LS_GAINS, JSON.stringify(this.state.pads.map((p) => p.gain)))
  }

  private setLook(index: number, change: Partial<Look>): void {
    this.patch(index, change)
    keep(LS_LOOKS, JSON.stringify(this.state.pads.map((p) => ({ label: p.label, color: p.color }))))
  }

  /** The DJ's name for a pad; empty (or the sound's own) goes back to the sound's name. */
  setName(index: number, name: string): void {
    const label = name.slice(0, PAD_NAME_MAX)
    this.setLook(index, { label: label.trim() && label !== this.state.pads[index].name ? label : null })
  }

  setColor(index: number, color: PadColor | null): void {
    this.setLook(index, { color })
  }

  /** Pad pressed. What it does is the playback mode's. */
  press(index: number): void {
    const { mode } = this.state
    if (this.voices[index]) {
      this.stop(index)
      if (mode !== 'touch') return
    }
    this.start(index, mode === 'loop')
  }

  /** Pad let go: only TOUCH cares. */
  release(index: number): void {
    if (this.state.mode === 'touch') this.stop(index)
  }

  private start(index: number, loop: boolean): void {
    const buffer = this.buffers[index]
    if (!buffer) return
    mixer.resume()
    const source = mixer.ctx.createBufferSource()
    source.buffer = buffer
    source.loop = loop
    const gain = mixer.ctx.createGain()
    gain.gain.value = this.padLevel(index)
    source.connect(gain).connect(this.input)
    source.onended = () => {
      gain.disconnect()
      if (this.voices[index]?.source === source) {
        this.voices[index] = null
        this.patch(index, { playing: false, looping: false })
      }
    }
    this.voices[index] = { source, gain }
    source.start()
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

  /** Silence every pad at once. */
  stopAll(): void {
    this.stopPreview()
    this.shouts.forEach((s) => s.stop())
    this.shouts.clear()
    for (let i = 0; i < PADS; i++) this.stop(i)
  }

  setVolume(v: number): void {
    this.set({ volume: clamp(v, 0, 1) })
    keep(LS_VOLUME, String(this.state.volume))
    for (const g of [this.out, this.shoutOut]) g.gain.setTargetAtTime(this.state.volume, mixer.ctx.currentTime, 0.01)
  }
}

export const sampler = new Sampler()
