import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { jam } from './jam'
import { desktop } from './ytremote'
import { INSERTS, defaults, makeInsert, type Insert, type InsertKind } from './inserts'

/**
 * JAM · AUDIO IN: a guitar, bass or keyboard through the sound interface.
 *
 *   interface ─► input 1 / 2 / 1+2 ─► GAIN ─► Ø ─► 4 effects (or past them: BYP) ─► MONITOR ─► the AUDIO IN strip
 *
 * Nothing on the way cleans the sound (no echo cancelling, noise suppression or auto gain). MONITOR off:
 * the player hears the interface's own direct monitor and the app sends nothing out (the looper, later,
 * still records). CALIBRATE plays a ping out of the master and times it back through a cable from the
 * output into the input: that round trip is what the looper will take off its recordings.
 */
export type InputPick = 'L' | 'R' | 'ST'
export const SLOT_COUNT = 4

export interface Slot {
  kind: InsertKind | null
  bypass: boolean
  params: Record<string, number>
}

export interface AudioInState {
  on: boolean
  device: string // '' = system default
  input: InputPick
  gain: number // dB
  invert: boolean
  /** BYP: past the four effects at once. */
  bypass: boolean
  monitor: boolean
  slots: Slot[]
  /** Round trip out ─► in, measured (ms), or null. */
  latency: number | null
  calibrating: boolean
  error: string | null
}

const LS = 'vx_jam_audioin'
const emptySlot = (): Slot => ({ kind: null, bypass: false, params: {} })

function cleanSlot(s: Partial<Slot> | undefined): Slot {
  const kind = INSERTS.some((i) => i.kind === s?.kind) ? (s!.kind as InsertKind) : null
  if (!kind) return emptySlot()
  const params = defaults(kind)
  for (const p of INSERTS.find((i) => i.kind === kind)!.params) if (Number.isFinite(s?.params?.[p.id])) params[p.id] = clamp(s!.params![p.id], p.min, p.max)
  return { kind, bypass: s?.bypass === true, params }
}

/** The board as it comes: one of each, in the order a pedalboard has them. Only the EQ is in (and flat), the rest wait in BYP. */
const starter = (): Slot[] => (['eq', 'comp', 'drive', 'spring'] as const).map((kind) => ({ kind, bypass: kind !== 'eq', params: defaults(kind) }))

/** HPF and LPF used to be the input's own: now they are an EQ, on the first free place. `hpf`, `lpf`: what was kept. */
function board(s: { slots?: Partial<Slot>[]; hpf?: number; lpf?: number }): Slot[] {
  const slots = Array.from({ length: SLOT_COUNT }, (_, i) => cleanSlot(s.slots?.[i]))
  const hpf = clamp(Number(s.hpf ?? 20), 20, 500)
  const lpf = clamp(Number(s.lpf ?? 20000), 1000, 20000)
  const free = slots.findIndex((x) => !x.kind)
  if (free >= 0 && (hpf > 20 || lpf < 20000)) slots[free] = { kind: 'eq', bypass: false, params: { ...defaults('eq'), hpf, lpf } }
  return slots
}

function saved(): Partial<AudioInState> & { hpf?: number; lpf?: number; v?: number } {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

/** Finds the first sample over a threshold after a given frame and reports its frame number. */
const PING_WORKLET = `
class VxPing extends AudioWorkletProcessor {
  constructor() {
    super()
    this.from = -1
    this.port.onmessage = (e) => { this.from = e.data.from; this.thresh = e.data.thresh }
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (this.from >= 0 && ch && currentFrame + ch.length > this.from) {
      for (let i = 0; i < ch.length; i++) {
        if (currentFrame + i < this.from) continue
        if (Math.abs(ch[i]) > this.thresh) {
          this.port.postMessage({ frame: currentFrame + i })
          this.from = -1
          break
        }
      }
    }
    return true
  }
}
registerProcessor('vx-ping', VxPing)
`
let pingReady: Promise<void> | null = null

interface SlotNodes {
  input: GainNode
  output: GainNode
  dry: GainNode
  wet: GainNode
  fx: Insert | null
}

class AudioIn extends Store<AudioInState> {
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private splitter: ChannelSplitterNode
  private merger: ChannelMergerNode
  private gainNode: GainNode
  private polarity: GainNode
  /** The two ways on from the input: through the effects, and past them. */
  private through: GainNode
  private past: GainNode
  private slotNodes: SlotNodes[]
  private monitorGain: GainNode
  /** Before the effects: what the input meter shows (and the looper's "pre"). */
  readonly signal: GainNode
  /** After the effects, before MONITOR (the looper's "post"). */
  readonly preMonitor: GainNode

  constructor() {
    const s = saved()
    super({
      on: false,
      device: typeof s.device === 'string' ? s.device : '',
      input: s.input === 'R' || s.input === 'ST' ? s.input : 'L',
      gain: clamp(Number(s.gain ?? 0), -12, 36),
      invert: s.invert === true,
      bypass: s.bypass === true,
      monitor: s.monitor !== false,
      slots: s.v !== 2 && !s.slots?.some((x) => x?.kind) && !(s.hpf! > 20) && !(s.lpf! < 20000) ? starter() : board(s),
      latency: Number.isFinite(s.latency) ? (s.latency as number) : null,
      calibrating: false,
      error: null,
    })
    const ctx = mixer.ctx
    this.splitter = ctx.createChannelSplitter(2)
    this.merger = ctx.createChannelMerger(2)
    this.gainNode = ctx.createGain()
    this.polarity = ctx.createGain()
    this.through = ctx.createGain()
    this.past = ctx.createGain()
    this.signal = ctx.createGain()
    this.monitorGain = ctx.createGain()
    this.preMonitor = ctx.createGain()
    this.merger.connect(this.gainNode).connect(this.polarity).connect(this.signal)
    this.slotNodes = Array.from({ length: SLOT_COUNT }, () => {
      const n = { input: ctx.createGain(), output: ctx.createGain(), dry: ctx.createGain(), wet: ctx.createGain(), fx: null }
      n.input.connect(n.dry).connect(n.output)
      n.wet.connect(n.output)
      return n
    })
    let last: AudioNode = this.signal
    for (const n of this.slotNodes) {
      last.connect(n.input)
      last = n.output
    }
    last.connect(this.through).connect(this.preMonitor)
    this.signal.connect(this.past).connect(this.preMonitor)
    this.preMonitor.connect(this.monitorGain).connect(jam.strip.audioin.input)
    jam.strip.audioin.users.add(() => this.state.on)
    this.routeInput()
    this.apply()
    this.state.slots.forEach((_, i) => this.buildSlot(i))
  }

  // ───────────────────────── the input ─────────────────────────

  async open(): Promise<boolean> {
    if (this.stream) return true
    try {
      mixer.resume()
      const access = (await desktop?.micAccess?.()) ?? 'granted'
      if (access === 'denied' || access === 'restricted') {
        this.set({ error: 'The Mac won\'t let RiddimX hear the input. Allow it in Privacy › Microphone.' })
        return false
      }
      const id = this.state.device
      const known = id && mixer.get().inputs.some((d) => d.id === id)
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { ...(known ? { deviceId: { exact: id } } : {}), channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      })
      this.stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        this.close()
        this.set({ error: 'The input disconnected. Plug it in again and press INPUT.' })
      })
      this.source = mixer.ctx.createMediaStreamSource(this.stream)
      jam.strip.audioin.wake()
      this.source.connect(this.splitter)
      this.set({ on: true, error: null })
      void mixer.refreshDevices() // labels show once access is given
      return true
    } catch (e) {
      const name = (e as DOMException)?.name
      this.set({ on: false, error: name === 'NotFoundError' ? 'No input found on that device.' : 'No access to the input. Allow it in Privacy › Microphone.' })
      return false
    }
  }

  close(): void {
    this.source?.disconnect()
    this.source = null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.set({ on: false })
  }

  toggle(): void {
    if (this.state.on) this.close()
    else void this.open()
  }

  /** Another device: reopened at once if the input was on. */
  setDevice(device: string): void {
    this.set({ device })
    this.persist()
    if (this.state.on) {
      this.close()
      void this.open()
    }
  }

  setInput(input: InputPick): void {
    this.set({ input })
    this.routeInput()
    this.persist()
  }

  /** 1: left into both sides · 2: right into both · 1+2: stereo as it comes. */
  private routeInput(): void {
    this.splitter.disconnect()
    const i = this.state.input
    if (i === 'ST') {
      this.splitter.connect(this.merger, 0, 0)
      this.splitter.connect(this.merger, 1, 1)
    } else {
      const from = i === 'L' ? 0 : 1
      this.splitter.connect(this.merger, from, 0)
      this.splitter.connect(this.merger, from, 1)
    }
  }

  update(change: Partial<Pick<AudioInState, 'gain' | 'invert' | 'bypass' | 'monitor'>>): void {
    this.set(change)
    this.apply()
    this.persist()
  }

  private apply(): void {
    const s = this.state
    const now = mixer.ctx.currentTime
    this.gainNode.gain.setTargetAtTime(Math.pow(10, s.gain / 20), now, 0.01)
    this.polarity.gain.setTargetAtTime(s.invert ? -1 : 1, now, 0.005)
    this.through.gain.setTargetAtTime(s.bypass ? 0 : 1, now, 0.008)
    this.past.gain.setTargetAtTime(s.bypass ? 1 : 0, now, 0.008)
    this.monitorGain.gain.setTargetAtTime(s.monitor ? 1 : 0, now, 0.01)
  }

  // ───────────────────────── inserts ─────────────────────────

  private buildSlot(i: number): void {
    const n = this.slotNodes[i]
    const slot = this.state.slots[i]
    if (n.fx) {
      n.input.disconnect(n.fx.input)
      n.fx.dispose()
      n.fx = null
    }
    if (slot.kind) {
      n.fx = makeInsert(mixer.ctx, slot.kind, slot.params)
      n.input.connect(n.fx.input)
      n.fx.output.connect(n.wet)
    }
    this.applySlot(i)
  }

  private applySlot(i: number): void {
    const n = this.slotNodes[i]
    const slot = this.state.slots[i]
    const live = !!slot.kind && !slot.bypass
    const now = mixer.ctx.currentTime
    n.dry.gain.setTargetAtTime(live ? 0 : 1, now, 0.008)
    n.wet.gain.setTargetAtTime(live ? 1 : 0, now, 0.008)
  }

  private setSlot(i: number, slot: Slot): void {
    const slots = this.state.slots.slice()
    slots[i] = slot
    this.set({ slots })
    this.persist()
  }

  setKind(i: number, kind: InsertKind | null): void {
    this.setSlot(i, kind ? { kind, bypass: false, params: defaults(kind) } : emptySlot())
    this.buildSlot(i)
  }

  toggleBypass(i: number): void {
    const s = this.state.slots[i]
    this.setSlot(i, { ...s, bypass: !s.bypass })
    this.applySlot(i)
  }

  setParam(i: number, id: string, value: number): void {
    const s = this.state.slots[i]
    const params = { ...s.params, [id]: value }
    this.setSlot(i, { ...s, params })
    this.slotNodes[i].fx?.set(params)
  }

  // ───────────────────────── latency ─────────────────────────

  /**
   * Times `count` pings from `out` back to `listen`, in ms (median), or null if none came back.
   * Exposed for the self-test; CALIBRATE uses the speakers and the input.
   */
  async measure(out: AudioNode, listen: AudioNode, count = 3): Promise<number | null> {
    const ctx = mixer.ctx
    if (!pingReady) {
      const url = URL.createObjectURL(new Blob([PING_WORKLET], { type: 'application/javascript' }))
      pingReady = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
    }
    await pingReady
    const node = new AudioWorkletNode(ctx, 'vx-ping', { numberOfInputs: 1, numberOfOutputs: 1 })
    const sink = ctx.createGain()
    sink.gain.value = 0
    listen.connect(node)
    node.connect(sink).connect(ctx.destination)
    const click = ctx.createBuffer(1, 48, ctx.sampleRate)
    click.getChannelData(0).fill(0.8)
    const times: number[] = []
    try {
      for (let k = 0; k < count; k++) {
        const when = ctx.currentTime + 0.12
        const heard = new Promise<number | null>((resolve) => {
          const timer = window.setTimeout(() => resolve(null), 900)
          node.port.onmessage = (e) => {
            window.clearTimeout(timer)
            resolve(e.data.frame / ctx.sampleRate)
          }
        })
        node.port.postMessage({ from: Math.round(when * ctx.sampleRate), thresh: 0.1 })
        const src = ctx.createBufferSource()
        src.buffer = click
        src.connect(out)
        src.start(when)
        const at = await heard
        src.disconnect()
        if (at !== null) times.push((at - when) * 1000)
        await new Promise((r) => setTimeout(r, 250)) // let the room and the cable go quiet
      }
    } finally {
      listen.disconnect(node)
      node.disconnect()
      node.port.onmessage = null
    }
    if (!times.length) return null
    times.sort((a, b) => a - b)
    return Math.round(times[Math.floor(times.length / 2)] * 10) / 10
  }

  /** CALIBRATE: a cable from the master output into this input, MONITOR off. */
  async calibrate(): Promise<void> {
    if (this.state.calibrating) return
    if (!(await this.open())) return
    const monitor = this.state.monitor
    this.set({ calibrating: true, error: null })
    this.monitorGain.gain.setTargetAtTime(0, mixer.ctx.currentTime, 0.005) // never feed the ping back
    try {
      const ms = await this.measure(mixer.ctx.destination, this.gainNode)
      if (ms === null) this.set({ error: 'No ping came back. Connect a cable from the master output to this input, and raise GAIN.' })
      else {
        this.set({ latency: ms })
        this.persist()
      }
    } finally {
      this.set({ calibrating: false })
      this.update({ monitor })
    }
  }

  /** What a LIVE SESSION keeps of the input and its pedalboard. */
  snapshot() {
    const { device, input, gain, invert, bypass, monitor, slots } = this.state
    return { device, input, gain, invert, bypass, monitor, slots }
  }

  /** The device only if this computer has it; the measured latency stays this computer's. */
  restore(s: Partial<ReturnType<AudioIn['snapshot']>> & { hpf?: number; lpf?: number }): void {
    if (typeof s.device === 'string' && (s.device === '' || mixer.get().inputs.some((d) => d.id === s.device)) && s.device !== this.state.device) this.setDevice(s.device)
    this.set({
      input: s.input === 'R' || s.input === 'ST' ? s.input : 'L',
      gain: clamp(Number(s.gain ?? 0), -12, 36),
      invert: s.invert === true,
      bypass: s.bypass === true,
      monitor: s.monitor !== false,
      slots: board(s),
    })
    this.routeInput()
    this.apply()
    this.state.slots.forEach((_, i) => this.buildSlot(i))
    this.persist()
  }

  /** PANIC: tails of the echo and reverb cut (the slots are rebuilt); the input stays open. */
  panic(): void {
    this.state.slots.forEach((_, i) => this.buildSlot(i))
  }

  private persist(): void {
    const { device, input, gain, invert, bypass, monitor, slots, latency } = this.state
    try {
      localStorage.setItem(LS, JSON.stringify({ v: 2, device, input, gain, invert, bypass, monitor, slots, latency }))
    } catch {
      /* not remembered */
    }
  }
}

export const audioIn = new AudioIn()
