import { Store, clamp } from '../store'
import { MasterDynamics, cleanDynamics, softClip, type Dynamics } from './dynamics'

export interface OutputDevice {
  id: string
  label: string
  /** The system gave its real name (a made-up "Output 2" is never used to find a device again). */
  named?: boolean
}

/** One more speaker playing the finished master, next to the main output. */
export interface ExtraOutput {
  id: string
  label: string
  volume: number // 0..1, on top of the master fader
  delay: number // ms, to line it up with a slower (Bluetooth) speaker
  /** 'same' = it is already the main output or the headphones, so it is not played twice. */
  status: 'on' | 'same' | 'gone' | 'failed'
}

export const MAX_OUT_DELAY = 500 // ms

export interface MixerState {
  crossfader: number // 0 = deck A, 1 = deck B
  xfCurve: 'smooth' | 'cut' | 'thru' // crossfader curve: gradual, each side at full almost at once, or off (both through)
  master: number // 0..1
  cueMix: number // headphones: 0 = only the pre-listened decks … 1 = only the master mix
  hpVolume: number // 0..1
  masterDevice: string // output device id, '' = system default
  defaultDevice: string // the device behind "system default" right now, '' when unknown
  extras: ExtraOutput[] // more speakers with the same master
  masterDelay: number // ms on the main output, used only while there are extra speakers
  /** Where the headphones are: '' = off, 'split' = channels 3-4 of the master device, else a device id. */
  hpDevice: string
  /** On a second device with 4+ outputs (a DJ controller), which pair the headphones use: its phones are usually 3-4. */
  hpChannels: '12' | '34'
  hpWide: boolean // the headphone device (a second one, not 'split') has 4+ outputs
  devices: OutputDevice[]
  inputs: OutputDevice[] // sound inputs (microphones, the interface's inputs)
  inputDevice: string // input used by the microphone, '' = system default
  splitAvailable: boolean // the master device has at least 4 output channels
  /** Names of the chosen outputs that are not connected right now (sound goes to the system default meanwhile). */
  missing: string[]
  audioError: string | null
  recording: boolean
  recordedAt: number // performance.now() when the recording started
  dynamics: Dynamics // compressor and limiter on the master
  fading: 0 | 1 | null // automatic crossfade running towards deck A (0) or B (1)
  loudMatch: boolean // every file track brought to the same loudness (LUFS) on its deck
}

interface MixerChannel {
  applyOutput(): void
}

const LS = 'vx_audio'

/** Missing outputs the DJ was already told about: said once each time one goes, not at every opening. */
const LS_TOLD = 'vx_out_told'
export function missingTold(): string[] {
  try {
    return JSON.parse(localStorage.getItem(LS_TOLD) ?? '[]') as string[]
  } catch {
    return []
  }
}
export function tellMissing(names: string[]): void {
  try {
    localStorage.setItem(LS_TOLD, JSON.stringify(names))
  } catch {
    /* told again next time */
  }
}
type Saved = Pick<MixerState, 'cueMix' | 'hpVolume' | 'masterDevice' | 'hpDevice' | 'hpChannels' | 'inputDevice' | 'xfCurve' | 'dynamics' | 'loudMatch'> & {
  masterLabel?: string
  masterDelay?: number
  extras?: Omit<ExtraOutput, 'status'>[]
  hpLabel?: string
}

/** The output the DJ picked, kept even while it is unplugged (its id can change, its name rarely does). */
interface Wanted {
  id: string // '' = system default / off, 'split' = channels 3-4 (headphones only)
  label: string
}

const cleanDelay = (ms: unknown): number => (Number.isFinite(ms) ? clamp(ms as number, 0, MAX_OUT_DELAY) : 0)

function cleanExtras(raw: unknown): ExtraOutput[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((e) => e && typeof e.id === 'string' && e.id)
    .map((e) => ({
      id: e.id,
      label: String(e.label ?? ''),
      volume: Number.isFinite(e.volume) ? clamp(e.volume, 0, 1) : 1,
      delay: cleanDelay(e.delay),
      status: 'gone',
    }))
}

/** What plays an extra speaker: its own AudioContext on that device. */
interface ExtraPlayer {
  ctx: AudioContext
  gain: GainNode
  delay: DelayNode
}

function saved(): Partial<Saved> {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

/**
 * Master bus plus the headphone (pre-listen) bus.
 *
 *   decks ──► masterGain (fader) ──► compressor ─► limiter ──► masterOut ──► speakers, recording, meters
 *   decks (pre-fader, when their headphone button is on) ──► cueBus ─┐
 *   masterOut ───────────────────────────────────────────────────────┴─► cue/master mix ─► headphones
 *
 * Headphones can be a second sound device, or outputs 3-4 of a DJ controller's 4-channel sound card.
 */
class Mixer extends Store<MixerState> {
  readonly ctx: AudioContext
  /** Where everything that plays goes in; also the master fader. */
  readonly masterGain: GainNode
  /** The finished master, after the compressor and limiter: what the speakers, headphones and recording get. */
  readonly masterOut: GainNode
  /** Where effect returns go in (AUX, tape echo, Dub Box): a ceiling that is always on, then the master. */
  readonly fxReturn: GainNode
  readonly dynamics: MasterDynamics
  /** Decks send their pre-fader signal here while their headphone button is on. */
  readonly cueBus: GainNode
  private hpCue: GainNode
  private hpMaster: GainNode
  private hpOut: GainNode
  private stream: MediaStreamAudioDestinationNode
  private hpCtx: AudioContext | null = null // plays the headphone bus on a second device (any of its output pairs)
  private speakers: DelayNode // the master on its way to the main output
  private floor: MediaStreamAudioDestinationNode // the master for the extra speakers
  private players = new Map<string, ExtraPlayer>()
  private extraJob: Promise<void> = Promise.resolve() // extra speakers open and close one change at a time
  private hpTurn = 0 // the latest headphone routing asked for: an older one still opening its device gives up
  private split: AudioNode[] = [] // nodes of the 4-channel routing, when active
  private channels: MixerChannel[] = []
  private recorder: MediaRecorder | null = null
  private wantMaster: Wanted
  private wantHp: Wanted

  constructor() {
    const s = saved()
    super({
      crossfader: 0.5,
      xfCurve: s.xfCurve === 'cut' || s.xfCurve === 'thru' ? s.xfCurve : 'smooth',
      master: 0.8,
      cueMix: s.cueMix ?? 0,
      hpVolume: s.hpVolume ?? 0.8,
      masterDevice: s.masterDevice ?? '',
      defaultDevice: '',
      extras: cleanExtras(s.extras),
      masterDelay: cleanDelay(s.masterDelay),
      hpDevice: s.hpDevice ?? '',
      hpChannels: s.hpChannels === '12' ? '12' : '34',
      hpWide: false,
      devices: [],
      inputs: [],
      inputDevice: s.inputDevice ?? '',
      splitAvailable: false,
      missing: [],
      audioError: null,
      recording: false,
      recordedAt: 0,
      dynamics: cleanDynamics(s.dynamics),
      fading: null,
      loudMatch: s.loudMatch !== false,
    })
    this.wantMaster = { id: s.masterDevice ?? '', label: s.masterLabel ?? '' }
    this.wantHp = { id: s.hpDevice ?? '', label: s.hpLabel ?? '' }
    const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }))
    this.masterGain = ctx.createGain()
    this.masterGain.gain.value = this.state.master
    this.dynamics = new MasterDynamics(ctx)
    this.masterGain.connect(this.dynamics.input)
    this.masterOut = this.dynamics.output
    this.dynamics.apply(this.state.dynamics)
    // Effect peaks are held here whatever the master's compressor and limiter are set to. Straight up
    // to 0.77, so normal returns pass untouched; the curve covers -2..2, hence the half going in.
    this.fxReturn = ctx.createGain()
    this.fxReturn.gain.value = 0.5
    const ceiling = ctx.createWaveShaper()
    ceiling.curve = softClip(0.9)
    this.fxReturn.connect(ceiling).connect(this.masterGain)
    this.cueBus = ctx.createGain()
    this.hpCue = ctx.createGain()
    this.hpMaster = ctx.createGain()
    this.hpOut = ctx.createGain()
    this.stream = ctx.createMediaStreamDestination()
    this.cueBus.connect(this.hpCue)
    this.masterOut.connect(this.hpMaster)
    this.hpCue.connect(this.hpOut)
    this.hpMaster.connect(this.hpOut)
    this.speakers = ctx.createDelay(MAX_OUT_DELAY / 1000)
    this.floor = ctx.createMediaStreamDestination()
    this.masterOut.connect(this.speakers).connect(ctx.destination)
    this.masterOut.connect(this.floor)
    this.applyHeadphoneLevels()
    // Interface plugged in or out: follow it (back to the chosen one as soon as it is there again).
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.rescan())
    void this.applyWanted(true)
  }

  /**
   * Where a chosen output is now: its id, the same device under a new id (matched by name: ids change
   * with app updates and permissions), or null when it is not connected.
   */
  private locate(want: Wanted): string | null {
    if (!want.id || want.id === 'split') return want.id
    if (this.state.devices.some((d) => d.id === want.id)) return want.id
    const same = want.label ? this.state.devices.find((d) => d.named && d.label === want.label) : undefined
    if (same) {
      want.id = same.id
      return same.id
    }
    return null
  }

  /**
   * Routes the sound to the outputs the DJ picked, or to the system default while one is missing,
   * WITHOUT forgetting the choice: it comes back by itself when the interface is plugged in again.
   */
  private async applyWanted(force = false): Promise<void> {
    await this.refreshDevices()
    const master = this.locate(this.wantMaster)
    const hp = this.locate(this.wantHp)
    this.findMissing()
    if (force || (master ?? '') !== this.state.masterDevice) await this.useMaster(master ?? '')
    if (force || (hp ?? '') !== this.state.hpDevice) await this.useHeadphones(hp ?? '')
    await this.syncExtras(force)
    this.persist()
  }

  /** Which chosen outputs are not here. One that is back may be told about again the next time it goes. */
  private findMissing(): void {
    const missing = [this.wantMaster, this.wantHp].filter((w) => this.locate(w) === null).map((w) => w.label || 'the chosen output')
    if (missing.join() !== this.state.missing.join()) this.set({ missing })
    const told = missingTold()
    const still = told.filter((m) => missing.includes(m))
    if (still.length < told.length) tellMissing(still)
  }

  /** A missing output is not coming back (a borrowed speaker): no longer waited for. Without a name, all of them. */
  forgetMissing(name?: string): void {
    const gone = (w: Wanted) => this.locate(w) === null && (!name || name === (w.label || 'the chosen output'))
    if (gone(this.wantMaster)) this.wantMaster = { id: '', label: '' }
    if (gone(this.wantHp)) this.wantHp = { id: '', label: '' }
    this.findMissing()
    this.persist()
  }

  /** Looks for the sound devices again and follows the chosen ones (REFRESH, plugging in or out). */
  rescan(): Promise<void> {
    return this.applyWanted()
  }

  /** Forgets every audio setting (outputs, headphones, mic, curve, compressor) and starts clean on the system default. */
  async resetAudio(): Promise<void> {
    try {
      localStorage.removeItem(LS)
    } catch {
      /* nothing saved */
    }
    this.wantMaster = { id: '', label: '' }
    this.wantHp = { id: '', label: '' }
    this.set({ extras: [], masterDelay: 0, cueMix: 0, hpVolume: 0.8, hpChannels: '34', inputDevice: '', xfCurve: 'smooth', dynamics: cleanDynamics(undefined), loudMatch: true })
    this.dynamics.apply(this.state.dynamics)
    this.applyHeadphoneLevels()
    await this.reopen()
  }

  private label(id: string): string {
    const d = this.state.devices.find((x) => x.id === id)
    return d?.named ? d.label : ''
  }

  private persist(): void {
    const { extras, masterDelay, cueMix, hpVolume, hpChannels, inputDevice, xfCurve, dynamics, loudMatch } = this.state
    try {
      localStorage.setItem(
        LS,
        JSON.stringify({
          cueMix,
          hpVolume,
          masterDevice: this.wantMaster.id,
          masterLabel: this.wantMaster.label,
          masterDelay,
          extras: extras.map(({ id, label, volume, delay }) => ({ id, label, volume, delay })),
          hpDevice: this.wantHp.id,
          hpLabel: this.wantHp.label,
          hpChannels,
          inputDevice,
          xfCurve,
          dynamics,
          loudMatch,
        } satisfies Saved),
      )
    } catch {
      /* not remembered */
    }
  }

  register(channel: MixerChannel): void {
    this.channels.push(channel)
  }

  /** Browsers start the AudioContext suspended until a user gesture. */
  resume(): void {
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    if (this.hpCtx?.state === 'suspended') void this.hpCtx.resume().catch(() => undefined)
    for (const p of this.players.values()) if (p.ctx.state === 'suspended') void p.ctx.resume().catch(() => undefined)
  }

  /** Equal-power crossfader curve, or a cut curve: each side reaches full volume within the first few millimetres. */
  sideGain(side: 0 | 1): number {
    const x = this.state.crossfader
    if (this.state.xfCurve === 'thru') return 1 // crossfader off: both decks go through, the faders decide
    if (this.state.xfCurve === 'cut') return clamp((side === 0 ? 1 - x : x) * 14, 0, 1)
    return side === 0 ? Math.cos((x * Math.PI) / 2) : Math.sin((x * Math.PI) / 2)
  }

  setCrossfaderCurve(xfCurve: 'smooth' | 'cut' | 'thru'): void {
    this.set({ xfCurve })
    this.channels.forEach((c) => c.applyOutput())
    this.persist()
  }

  /** Moved by hand (or MIDI): any automatic fade stops. A hair from the middle snaps to it. */
  setCrossfader(x: number): void {
    this.stopAutoFade()
    this.moveCrossfader(Math.abs(x - 0.5) < 0.015 ? 0.5 : x)
  }

  private moveCrossfader(x: number): void {
    this.set({ crossfader: clamp(x, 0, 1) })
    this.channels.forEach((c) => c.applyOutput())
  }

  private fadeRun = 0

  /**
   * Automatic crossfade to one side over `seconds`, smooth at both ends (ease-in-out).
   * Calling it again for the side it is already heading to stops it where it is.
   */
  autoFade(to: 0 | 1, seconds: number): void {
    if (this.state.fading === to) return this.stopAutoFade()
    this.stopAutoFade()
    const from = this.state.crossfader
    if (Math.abs(from - to) < 0.001) return
    const start = performance.now()
    const ms = Math.max(200, seconds * 1000 * Math.abs(to - from)) // a fade already half done takes half the time
    this.set({ fading: to })
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / ms)
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
      this.moveCrossfader(from + (to - from) * eased)
      if (t < 1) this.fadeRun = requestAnimationFrame(step)
      else this.set({ fading: null })
    }
    this.fadeRun = requestAnimationFrame(step)
  }

  stopAutoFade(): void {
    cancelAnimationFrame(this.fadeRun)
    if (this.state.fading !== null) this.set({ fading: null })
  }

  setMaster(v: number): void {
    this.set({ master: clamp(v, 0, 1) })
    this.masterGain.gain.setTargetAtTime(this.state.master, this.ctx.currentTime, 0.01)
    this.channels.forEach((c) => c.applyOutput())
  }

  /** Puts an outboard unit (input … output) between the master fader and the compressor. */
  insertPreDynamics(input: AudioNode, output: AudioNode): void {
    this.masterGain.disconnect(this.dynamics.input)
    this.masterGain.connect(input)
    output.connect(this.dynamics.input)
  }

  // ───────────────────────── compressor and limiter ─────────────────────────

  /** Loudness match on or off: the decks follow (each one listens to the mixer). */
  setLoudMatch(loudMatch: boolean): void {
    this.set({ loudMatch })
    this.persist()
  }

  /** Change the master dynamics; turning a knob by hand drops the preset name. */
  setDynamics(change: Partial<Dynamics>): void {
    const touched = Object.keys(change).some((k) => ['threshold', 'ratio', 'attack', 'release', 'makeup'].includes(k))
    const next = cleanDynamics({ ...this.state.dynamics, ...(touched && !('preset' in change) ? { preset: null } : {}), ...change })
    this.set({ dynamics: next })
    this.dynamics.apply(next)
    this.persist()
  }

  // ───────────────────────── recording ─────────────────────────

  /** Record the master mix; stopping saves it as an audio file. */
  toggleRecording(): void {
    if (this.recorder) {
      this.recorder.stop()
      return
    }
    const tap = this.ctx.createMediaStreamDestination()
    this.masterOut.connect(tap)
    const type = 'audio/webm;codecs=opus'
    const recorder = new MediaRecorder(tap.stream, { mimeType: type, audioBitsPerSecond: 256000 })
    const parts: Blob[] = []
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data)
    recorder.onstop = () => {
      this.masterOut.disconnect(tap)
      this.recorder = null
      this.set({ recording: false })
      const now = new Date()
      const two = (n: number): string => String(n).padStart(2, '0')
      const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}h${two(now.getMinutes())}`
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob(parts, { type }))
      link.download = `RiddimX ${stamp}.webm`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    }
    recorder.start(1000)
    this.recorder = recorder
    this.set({ recording: true, recordedAt: performance.now() })
  }

  // ───────────────────────── headphones ─────────────────────────

  setCueMix(v: number): void {
    this.set({ cueMix: clamp(v, 0, 1) })
    this.applyHeadphoneLevels()
    this.persist()
  }

  setHeadphoneVolume(v: number): void {
    this.set({ hpVolume: clamp(v, 0, 1) })
    this.applyHeadphoneLevels()
    this.persist()
  }

  private applyHeadphoneLevels(): void {
    const { cueMix, hpVolume } = this.state
    const now = this.ctx.currentTime
    this.hpCue.gain.setTargetAtTime(Math.cos((cueMix * Math.PI) / 2), now, 0.01)
    this.hpMaster.gain.setTargetAtTime(Math.sin((cueMix * Math.PI) / 2), now, 0.01)
    this.hpOut.gain.setTargetAtTime(hpVolume, now, 0.01)
  }

  /** Three short beeps on the speakers or in the headphones, to check where each output really goes. */
  testTone(where: 'master' | 'phones'): void {
    this.beep(this.ctx, where === 'master' ? this.masterGain : this.hpOut, where === 'master' ? 660 : 880)
  }

  /** The same beeps on one extra speaker only. */
  testExtra(id: string): void {
    const p = this.players.get(id)
    if (p) this.beep(p.ctx, p.gain, 660)
  }

  private beep(ctx: AudioContext, to: AudioNode, freq: number): void {
    this.resume()
    const out = ctx.createGain()
    out.gain.value = 0.18
    out.connect(to)
    const start = ctx.currentTime + 0.05
    for (let i = 0; i < 3; i++) {
      const t = start + i * 0.22
      const osc = ctx.createOscillator()
      const env = ctx.createGain()
      osc.frequency.value = freq
      env.gain.setValueAtTime(0, t)
      env.gain.linearRampToValueAtTime(1, t + 0.01)
      env.gain.setTargetAtTime(0, t + 0.1, 0.02)
      osc.connect(env).connect(out)
      osc.start(t)
      osc.stop(t + 0.25)
    }
    window.setTimeout(() => out.disconnect(), 1200)
  }

  /** Lists the sound outputs and inputs of this computer. */
  async refreshDevices(): Promise<void> {
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      const list = (kind: MediaDeviceKind, name: string): OutputDevice[] =>
        all
          .filter((d) => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== 'communications')
          .map((d, i) => ({ id: d.deviceId, label: d.label || name + ' ' + (i + 1), named: !!d.label }))
      const def = all.find((d) => d.kind === 'audiooutput' && d.deviceId === 'default')
      const real = def && all.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications')
      const same = real?.find((d) => d.label && def!.label.endsWith(d.label)) ?? real?.find((d) => d.groupId && d.groupId === def!.groupId)
      this.set({ defaultDevice: same?.deviceId ?? '', devices: list('audiooutput', 'Output'), inputs: list('audioinput', 'Input') })
    } catch {
      this.set({ defaultDevice: '', devices: [], inputs: [] })
    }
  }

  /** Microphone input: '' = system default. Whoever has the microphone open reopens it. */
  setInputDevice(id: string): void {
    this.set({ inputDevice: id })
    this.persist()
  }

  /** What getUserMedia should ask for to use the chosen input (falls back to the default if it is gone). */
  inputConstraint(): { deviceId?: { exact: string } } {
    const id = this.state.inputDevice
    return id && this.state.inputs.some((d) => d.id === id) ? { deviceId: { exact: id } } : {}
  }

  /**
   * PANIC: close and reopen the sound card on the same outputs, the way it was set up (this also
   * picks up a sample rate the interface changed under us), then check the engine is running again.
   */
  async reopen(): Promise<boolean> {
    try {
      await this.ctx.suspend()
      // Let go of the device for a moment so it really is opened again.
      await (this.ctx as any).setSinkId(this.state.masterDevice ? '' : { type: 'none' })
    } catch {
      /* not supported: suspend and resume still restart the stream */
    }
    await this.applyWanted(true)
    this.dynamics.apply(this.state.dynamics)
    try {
      await this.ctx.resume()
    } catch {
      return false
    }
    // Running means the clock moves: give it a moment and look.
    const t0 = this.ctx.currentTime
    await new Promise((r) => setTimeout(r, 400))
    return this.ctx.state === 'running' && this.ctx.currentTime > t0
  }

  /** Speakers, picked by the DJ: '' = whatever the system uses by default. Remembered even while unplugged. */
  async setMasterDevice(id: string): Promise<void> {
    const ok = await this.useMaster(id)
    if (ok) this.wantMaster = { id, label: this.label(id) }
    this.findMissing()
    await this.syncExtras()
    this.persist()
  }

  /** Headphones, picked by the DJ: '' off · 'split' = outputs 3-4 of the master device · otherwise another device. */
  async setHeadphoneDevice(id: string): Promise<void> {
    const ok = await this.useHeadphones(id)
    if (ok) this.wantHp = { id, label: id === 'split' ? '' : this.label(id) }
    this.findMissing()
    await this.syncExtras()
    this.persist()
  }

  /** One more speaker with the same master. */
  async addExtra(id: string): Promise<void> {
    if (!id || this.state.extras.some((e) => e.id === id)) return
    const label = this.state.devices.find((d) => d.id === id)?.label ?? ''
    this.set({ extras: [...this.state.extras, { id, label, volume: 1, delay: 0, status: 'gone' }] })
    this.persist()
    await this.syncExtras()
  }

  async removeExtra(id: string): Promise<void> {
    this.set({ extras: this.state.extras.filter((e) => e.id !== id) })
    this.persist()
    await this.syncExtras()
  }

  setExtra(id: string, change: Partial<Pick<ExtraOutput, 'volume' | 'delay'>>): void {
    this.set({ extras: this.state.extras.map((e) => (e.id === id ? { ...e, ...change } : e)) })
    this.applyExtraLevels()
    this.persist()
  }

  /** Delay of the main output, for when an extra speaker is the slower one. */
  setMasterDelay(ms: number): void {
    this.set({ masterDelay: cleanDelay(ms) })
    this.applyExtraLevels()
    this.persist()
  }

  private applyExtraLevels(): void {
    const { extras, masterDelay } = this.state
    const main = extras.some((e) => e.status === 'on') ? masterDelay / 1000 : 0
    this.speakers.delayTime.setTargetAtTime(main, this.ctx.currentTime, 0.02)
    for (const e of extras) {
      const p = this.players.get(e.id)
      if (!p) continue
      p.gain.gain.setTargetAtTime(e.volume, p.ctx.currentTime, 0.01)
      p.delay.delayTime.setTargetAtTime(e.delay / 1000, p.ctx.currentTime, 0.02)
    }
  }

  /** Opens and closes the extra speakers to match the list and what is plugged in. */
  private syncExtras(force = false): Promise<void> {
    this.extraJob = this.extraJob.then(() => this.openExtras(force)).catch(() => undefined)
    return this.extraJob
  }

  private async openExtras(force: boolean): Promise<void> {
    // Ids can change while the name stays (see locate).
    const { devices } = this.state
    const moved = this.state.extras.map((e) => {
      if (devices.some((d) => d.id === e.id)) return e
      const d = e.label ? devices.find((x) => x.named && x.label === e.label) : undefined
      return d ? { ...e, id: d.id } : e
    })
    this.set({ extras: moved.filter((e, i) => moved.findIndex((x) => x.id === e.id) === i) })
    const main = this.state.masterDevice || this.state.defaultDevice
    const status = new Map<string, ExtraOutput['status']>()
    for (const e of this.state.extras) {
      if (!devices.some((d) => d.id === e.id)) status.set(e.id, 'gone')
      else if (e.id === main || e.id === this.state.hpDevice) status.set(e.id, 'same')
      else status.set(e.id, 'on')
    }
    for (const [id, p] of this.players) {
      if (!force && status.get(id) === 'on') continue
      this.players.delete(id)
      await p.ctx.close().catch(() => undefined)
    }
    for (const e of this.state.extras) {
      if (status.get(e.id) !== 'on' || this.players.has(e.id)) continue
      const ctx = new AudioContext({ latencyHint: 'interactive' })
      try {
        await (ctx as any).setSinkId(e.id)
        const gain = ctx.createGain()
        const delay = ctx.createDelay(MAX_OUT_DELAY / 1000)
        // The knobs may have moved while the device was opening.
        const now = this.state.extras.find((x) => x.id === e.id) ?? e
        gain.gain.value = now.volume
        delay.delayTime.value = now.delay / 1000
        ctx.createMediaStreamSource(this.floor.stream).connect(gain).connect(delay).connect(ctx.destination)
        this.players.set(e.id, { ctx, gain, delay })
        void ctx.resume().catch(() => undefined)
      } catch {
        void ctx.close().catch(() => undefined)
        status.set(e.id, 'failed')
      }
    }
    this.set({ extras: this.state.extras.map((e) => ({ ...e, status: status.get(e.id) ?? e.status })) })
    this.applyExtraLevels()
  }

  /** Which output pair of a 4-channel headphone device (a DJ controller) the headphones use. */
  async setHeadphoneChannels(c: '12' | '34'): Promise<void> {
    this.set({ hpChannels: c })
    this.persist()
    const id = this.state.hpDevice
    if (id && id !== 'split') await this.useHeadphones(id)
  }

  /** Sends the master to that output now (the choice itself is not changed). */
  private async useMaster(id: string): Promise<boolean> {
    let ok = true
    try {
      await (this.ctx as any).setSinkId(id)
      this.set({ masterDevice: id, audioError: null })
    } catch {
      ok = false
      this.set({ audioError: 'Couldn\'t use that output for the master.' })
    }
    const splitAvailable = this.ctx.destination.maxChannelCount >= 4
    this.set({ splitAvailable })
    // The 4-channel routing depends on the master device: rebuild it, or drop it if no longer possible.
    if (this.state.hpDevice === 'split') await this.useHeadphones(splitAvailable ? 'split' : '')
    return ok
  }

  /** Sends the headphone bus to that output now (the choice itself is not changed). */
  private async useHeadphones(id: string): Promise<boolean> {
    const turn = ++this.hpTurn
    const dest = this.ctx.destination
    // Back to the plain stereo routing first.
    this.hpOut.disconnect()
    this.speakers.disconnect()
    this.split.forEach((n) => n.disconnect())
    this.split = []
    if (this.hpCtx) {
      void this.hpCtx.close().catch(() => undefined)
      this.hpCtx = null
    }
    let wide = false
    if (dest.channelCount !== 2) {
      dest.channelCount = 2
      dest.channelInterpretation = 'speakers'
    }
    let error: string | null = null

    if (id === 'split' && dest.maxChannelCount >= 4) {
      dest.channelCount = 4
      dest.channelCountMode = 'explicit'
      dest.channelInterpretation = 'discrete'
      const merger = this.ctx.createChannelMerger(4)
      const fromMaster = this.ctx.createChannelSplitter(2)
      const fromPhones = this.ctx.createChannelSplitter(2)
      this.speakers.connect(fromMaster)
      this.hpOut.connect(fromPhones)
      fromMaster.connect(merger, 0, 0)
      fromMaster.connect(merger, 1, 1)
      fromPhones.connect(merger, 0, 2)
      fromPhones.connect(merger, 1, 3)
      merger.connect(dest)
      this.split = [merger, fromMaster, fromPhones]
    } else {
      this.speakers.connect(dest)
      if (id === 'split') {
        id = ''
        error = 'The master output has no channels 3-4.'
      } else if (id) {
        // A second AudioContext on that device: unlike an <audio> element it can reach outputs 3-4,
        // where a DJ controller (DJControl Inpulse, DDJ…) has its headphone jack.
        const out = new AudioContext({ latencyHint: 'interactive' })
        try {
          await (out as any).setSinkId(id)
          if (turn !== this.hpTurn) {
            void out.close().catch(() => undefined)
            return false
          }
          this.hpOut.connect(this.stream)
          const src = out.createMediaStreamSource(this.stream.stream)
          const dest = out.destination
          wide = dest.maxChannelCount >= 4
          if (wide && this.state.hpChannels === '34') {
            dest.channelCount = 4
            dest.channelCountMode = 'explicit'
            dest.channelInterpretation = 'discrete'
            const lr = out.createChannelSplitter(2)
            const merger = out.createChannelMerger(4)
            src.connect(lr)
            lr.connect(merger, 0, 2)
            lr.connect(merger, 1, 3)
            merger.connect(dest)
          } else {
            src.connect(dest)
          }
          this.hpCtx = out
          void out.resume().catch(() => undefined)
        } catch {
          void out.close().catch(() => undefined)
          if (turn !== this.hpTurn) return false
          this.hpOut.disconnect()
          wide = false
          id = ''
          error = 'Couldn\'t use that output for the headphones.'
        }
      }
    }
    this.set({ hpDevice: id, hpWide: wide, audioError: error })
    return error === null
  }
}

export const mixer = new Mixer()
