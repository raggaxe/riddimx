import { Store } from '../store'
import { mixer } from './mixer'
import { clock, type ClockSource } from './clock'
import { jam } from './jam'
import { drums } from './drums'
import { song } from './song'
import { FLAT_INST, instrument } from './instrument'
import { audioIn } from './audioin'
import { looper, LOOPS } from './looper'
import { toWav } from './wavfile'
import { readZip, writeZip } from './zip'
import { loadSound, run, storeSound } from './audiostore'

/**
 * LIVE SESSION: the whole JAM in one versioned JSON (clock, strips and routes, drum patterns and kit,
 * instrument loops, input and pedalboard, looper settings) plus the sounds of its loops, kept in IndexedDB
 * by its hash so the same loop is stored once. Not a DAW project: no timeline, no multitrack.
 *
 * - "Last session" is written 2 s after things stop changing (at most every 10 s while they keep on).
 * - If the app went away without closing (a crash), the JAM offers to reopen it.
 * - A session can be a template; two come with the app.
 * - EXPORT makes a `.riddimx` file (a zip with session.json and loop.wav, loop-b.wav…) to take to another computer.
 */
export const SESSION_VERSION = 1
const LAST = 'last'
const RUNNING = 'vx_jam_running'

export interface LoopRef {
  hash: string
  frames: number
}

export interface SessionData {
  version: number
  app: 'RiddimX JAM'
  id: string
  name: string
  saved: string // ISO date
  template: boolean
  clock: { source: ClockSource; bpm: number }
  jam: ReturnType<typeof jam.snapshot>
  drums: ReturnType<typeof drums.snapshot>
  /** The parts on the timeline (not in the sessions of older versions). */
  song?: ReturnType<typeof song.snapshot>
  instrument: ReturnType<typeof instrument.snapshot>
  audioIn: ReturnType<typeof audioIn.snapshot>
  looper: ReturnType<typeof looper.snapshot>
  /** Loop A. */
  loop: LoopRef | null
  /** Loops B C D (not in the sessions of older versions). */
  loops?: (LoopRef | null)[]
}

/** The four loops of a session, A to D. */
const loopsOf = (d: Pick<SessionData, 'loop' | 'loops'>): (LoopRef | null)[] => LOOPS.map((_, i) => (i ? d.loops?.[i - 1] : d.loop) ?? null)
const loopFile = (i: number) => (i ? `loop-${LOOPS[i].toLowerCase()}.wav` : 'loop.wav')

export interface SessionMeta {
  id: string
  name: string
  saved: string
  template: boolean
  factory: boolean
  hasLoop: boolean
}

export interface SessionState {
  list: SessionMeta[]
  /** The app went away without closing: "Last session" can be reopened. */
  recover: boolean
  lastSaved: string | null
  busy: boolean
  error: string | null
  /** Id of the session open now (saving again goes over it). */
  current: string | null
}

// ───────────────────────── storage ─────────────────────────

/** The loop as WAV bytes, stored under its hash (once). */
async function storeWav(wav: Uint8Array<ArrayBuffer>, frames: number): Promise<LoopRef> {
  return { hash: await storeSound(wav), frames }
}

async function loadWav(ref: LoopRef): Promise<ArrayBuffer | null> {
  return loadSound(ref.hash)
}

async function decode(wav: ArrayBuffer): Promise<{ left: Float32Array; right: Float32Array }> {
  const b = await mixer.ctx.decodeAudioData(wav.slice(0))
  const left = b.getChannelData(0).slice()
  const right = (b.numberOfChannels > 1 ? b.getChannelData(1) : b.getChannelData(0)).slice()
  return { left, right }
}

// ───────────────────────── factory templates ─────────────────────────

const grid = (rows: Record<number, number[]>, accents: number[] = []): number[][] =>
  Array.from({ length: 8 }, (_, v) => Array.from({ length: 64 }, (_, i) => (i < 16 && rows[v]?.includes(i) ? (accents.includes(v * 100 + i) ? 2 : 1) : 0)))
const note = (beat: number, length: number, pitch: number) => ({ beat, length, pitch, vel: 0.85 })
const empty = { notes: [], bars: 1 as const, mute: false, level: 1, oct: 0, line: null, shape: FLAT_INST }

function factory(id: string, name: string, bpm: number, kit: string, steps: number[][], bass: ReturnType<typeof note>[], organ: ReturnType<typeof note>[], key: string): SessionData {
  return {
    version: SESSION_VERSION,
    app: 'RiddimX JAM',
    id,
    name,
    saved: '2026-12-07T00:00:00.000Z',
    template: true,
    clock: { source: 'INT', bpm },
    jam: jam.snapshot(),
    drums: {
      patterns: {
        A: { length: 16, steps, vel: grid({}) },
        B: { length: 16, steps: grid({}), vel: grid({}) },
        C: { length: 16, steps: grid({}), vel: grid({}) },
        D: { length: 16, steps: grid({}), vel: grid({}) },
      },
      current: 'A',
      kit,
      swing: 0.54,
      custom: Array(8).fill(null),
      shape: [],
      groove: null,
      mute: Array(8).fill(false),
      level: Array(8).fill(1),
    },
    instrument: {
      tracks: { bass: { ...empty, sound: 'sub', bars: 2, notes: bass }, organ: { ...empty, sound: 'organ', bars: 1, notes: organ }, lead: { ...empty, sound: 'saw' } },
      active: 'bass',
      quant: 0.25,
      key,
      autoKey: false,
    },
    audioIn: audioIn.snapshot(),
    looper: { bars: 4, post: false, level: 1 },
    loop: null,
  }
}

/** Organ skank: a short chord on every 2 and 4. */
const skank = (root: number) => [2, 3].flatMap((b) => [0, 3, 7].map((iv) => note(b === 2 ? 1 : 3, 0.3, root + iv)))

function factories(): SessionData[] {
  return [
    factory(
      'factory-roots',
      'ROOTS 72 · one drop',
      72,
      'roots',
      grid({ 0: [8], 2: [8], 3: [0, 2, 4, 6, 8, 10, 12, 14], 4: [14], 7: [4, 12] }, [8]),
      [note(0, 0.75, 40), note(1, 0.5, 40), note(1.5, 0.5, 43), note(2.5, 1, 45), note(4, 0.75, 40), note(5, 0.5, 47), note(5.5, 0.5, 45), note(6.5, 1, 43)],
      skank(52),
      'Em',
    ),
    factory(
      'factory-steppers',
      'STEPPERS 76 · four on the floor',
      76,
      'steppers',
      grid({ 0: [0, 4, 8, 12], 2: [8], 3: [2, 6, 10, 14], 4: [6, 14], 7: [1, 3, 5, 7, 9, 11, 13, 15] }, [0, 8]),
      [note(0, 0.5, 38), note(0.75, 0.25, 38), note(1.5, 0.5, 41), note(2, 0.5, 43), note(3, 0.75, 45), note(4, 0.5, 38), note(4.75, 0.25, 38), note(5.5, 0.5, 41), note(6, 1.5, 36)],
      skank(50),
      'Dm',
    ),
  ]
}

// ───────────────────────── the store ─────────────────────────

const meta = (d: SessionData, isFactory = false): SessionMeta => ({ id: d.id, name: d.name, saved: d.saved, template: d.template, factory: isFactory, hasLoop: loopsOf(d).some(Boolean) })

function clean(d: Partial<SessionData>): SessionData {
  if (d.app !== 'RiddimX JAM' || typeof d.version !== 'number') throw new Error('Not a RiddimX JAM session')
  if (d.version > SESSION_VERSION) throw new Error('This session comes from a newer RiddimX: update the app to open it')
  return d as SessionData
}

class Session extends Store<SessionState> {
  private timer = 0
  private firstChange = 0
  private lastJson = ''
  /** The take of each loop last written, and where it went. */
  private lastTake: number[] = []
  private lastLoop: (LoopRef | null)[] = []

  constructor() {
    let crashed = false
    try {
      crashed = localStorage.getItem(RUNNING) === '1'
      localStorage.setItem(RUNNING, '1')
    } catch {
      /* no storage */
    }
    super({ list: [], recover: false, lastSaved: null, busy: false, error: null, current: null })
    window.addEventListener('beforeunload', () => {
      try {
        localStorage.removeItem(RUNNING)
      } catch {
        /* nothing */
      }
    })
    void this.refresh().then(async () => {
      const last = await this.read(LAST).catch(() => null)
      if (last) {
        this.lastLoop = loopsOf(last)
        this.lastTake = looper.get().slots.map((s) => s.take)
        this.set({ lastSaved: last.saved, recover: crashed })
      }
    })
    const change = () => this.changed()
    for (const s of [clock, jam, drums, song, instrument, audioIn, looper]) s.subscribe(change)
  }

  async refresh(): Promise<void> {
    try {
      const all = (await run('sessions', 'readonly', (s) => s.getAll())) as SessionData[]
      const mine = all.filter((d) => d.id !== LAST).map((d) => meta(d))
      mine.sort((a, b) => (a.template === b.template ? b.saved.localeCompare(a.saved) : a.template ? 1 : -1))
      this.set({ list: [...mine, ...factories().map((d) => meta(d, true))] })
    } catch {
      this.set({ list: factories().map((d) => meta(d, true)), error: 'Sessions cannot be stored here (IndexedDB is not available).' })
    }
  }

  private async read(id: string): Promise<SessionData | null> {
    const f = factories().find((d) => d.id === id)
    if (f) return f
    return ((await run('sessions', 'readonly', (s) => s.get(id))) as SessionData | undefined) ?? null
  }

  /** Everything the JAM has now; the loop's sound is written only when it changed. */
  private async capture(id: string, name: string, template: boolean, forceLoop = false): Promise<SessionData> {
    const loops: (LoopRef | null)[] = []
    for (let i = 0; i < LOOPS.length; i++) {
      const { take, length } = looper.get().slots[i]
      let loop = this.lastLoop[i] ?? null
      if (forceLoop || take !== this.lastTake[i] || (length && !loop)) {
        const sound = length ? await looper.audio(i) : null
        if (sound) {
          const ctx = mixer.ctx
          const b = ctx.createBuffer(2, sound.left.length, ctx.sampleRate)
          b.copyToChannel(sound.left as Float32Array<ArrayBuffer>, 0)
          b.copyToChannel(sound.right as Float32Array<ArrayBuffer>, 1)
          loop = await storeWav(toWav(b), sound.left.length)
        } else loop = length ? loop : null
        this.lastTake[i] = take
        this.lastLoop[i] = loop
      }
      loops.push(loop)
    }
    const c = clock.get()
    return {
      version: SESSION_VERSION,
      app: 'RiddimX JAM',
      id,
      name,
      saved: new Date().toISOString(),
      template,
      clock: { source: c.source, bpm: c.bpm },
      jam: jam.snapshot(),
      drums: drums.snapshot(),
      song: song.snapshot(),
      instrument: instrument.snapshot(),
      audioIn: audioIn.snapshot(),
      looper: looper.snapshot(),
      loop: loops[0],
      loops: loops.slice(1),
    }
  }

  // ───────── autosave ─────────

  private changed(): void {
    const now = Date.now()
    if (!this.timer) this.firstChange = now
    window.clearTimeout(this.timer)
    // 2 s after the last change, but never more than 10 s after the first one.
    const wait = Math.max(0, Math.min(2000, this.firstChange + 10000 - now))
    this.timer = window.setTimeout(() => {
      this.timer = 0
      void this.autosave()
    }, wait)
  }

  private async autosave(): Promise<void> {
    // Recording: the sound is not ready; the next change after it brings the save.
    if (looper.get().slots.some((s) => s.mode === 'rec')) return
    try {
      const d = await this.capture(LAST, 'Last session', false)
      const json = JSON.stringify({ ...d, saved: '' })
      if (json === this.lastJson) return
      this.lastJson = json
      await run('sessions', 'readwrite', (s) => s.put(d, LAST))
      this.set({ lastSaved: d.saved })
    } catch {
      /* tried again on the next change */
    }
  }

  // ───────── save / open ─────────

  /** SAVE: a new session, or over the one open now when it has the same name. */
  async save(name: string, template = false): Promise<string | null> {
    const n = name.trim() || 'JAM ' + new Date().toLocaleString()
    this.set({ busy: true, error: null })
    try {
      const cur = this.state.list.find((m) => m.id === this.state.current)
      const id = cur && !cur.factory && cur.name === n && cur.template === template ? cur.id : 'jam-' + Date.now().toString(36)
      const d = await this.capture(id, n, template, true)
      await run('sessions', 'readwrite', (s) => s.put(d, id))
      this.set({ current: id })
      await this.refresh()
      return id
    } catch (e) {
      this.set({ error: 'Could not save: ' + (e as Error).message })
      return null
    } finally {
      this.set({ busy: false })
    }
  }

  /** OPEN: every module set as the session has it (a template opens as a new, unsaved session). */
  async open(id: string): Promise<boolean> {
    this.set({ busy: true, error: null })
    try {
      const d = await this.read(id)
      if (!d) throw new Error('not found')
      await this.apply(clean(d))
      this.set({ current: d.template || id === LAST ? null : id, recover: false })
      return true
    } catch (e) {
      this.set({ error: 'Could not open: ' + (e as Error).message })
      return false
    } finally {
      this.set({ busy: false })
    }
  }

  private async apply(d: SessionData): Promise<void> {
    if (d.clock.source !== clock.get().source) clock.setSource(d.clock.source)
    if (d.clock.source === 'INT') clock.setBpm(d.clock.bpm)
    jam.restore(d.jam)
    drums.restore(d.drums)
    song.restore(d.song)
    instrument.restore(d.instrument)
    audioIn.restore(d.audioIn)
    const refs = loopsOf(d)
    const wavs = await Promise.all(refs.map((ref) => (ref ? loadWav(ref) : null)))
    if (refs.some((ref, i) => ref && !wavs[i])) this.set({ error: 'A loop of this session is missing on this computer.' })
    await looper.restore(d.looper, await Promise.all(wavs.map((wav) => (wav ? decode(wav) : null))))
    this.lastTake = looper.get().slots.map((s) => s.take)
    this.lastLoop = refs.map((ref, i) => (wavs[i] ? ref : null))
  }

  async remove(id: string): Promise<void> {
    if (id === LAST || factories().some((d) => d.id === id)) return
    await run('sessions', 'readwrite', (s) => s.delete(id))
    if (this.state.current === id) this.set({ current: null })
    await this.refresh()
  }

  dismissRecover(): void {
    this.set({ recover: false })
  }

  dismissError(): void {
    this.set({ error: null })
  }

  // ───────── .riddimx ─────────

  /** A `.riddimx` file: session.json and, the loops it has. */
  async exportFile(id: string): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> } | null> {
    const d = id === 'now' ? await this.capture('export', 'JAM ' + new Date().toLocaleString(), false, true) : await this.read(id)
    if (!d) return null
    const files: { name: string; data: Uint8Array }[] = [{ name: 'session.json', data: new TextEncoder().encode(JSON.stringify(d, null, 1)) }]
    for (const [i, ref] of loopsOf(d).entries()) {
      const wav = ref && (await loadWav(ref))
      if (wav) files.push({ name: loopFile(i), data: new Uint8Array(wav) })
    }
    // Drum voices of your own, by hash (the same sound on two voices goes in once).
    for (const c of d.drums.custom ?? []) {
      if (!c || files.some((f) => f.name === `drums/${c.hash}.wav`)) continue
      const wav = await loadSound(c.hash)
      if (wav) files.push({ name: `drums/${c.hash}.wav`, data: new Uint8Array(wav) })
    }
    const safe = d.name.replace(/[^\w\s.·-]+/g, '').trim() || 'JAM'
    return { name: safe + '.riddimx', bytes: writeZip(files) }
  }

  /** A `.riddimx` from another computer: stored as a new session (opened with OPEN). */
  async importFile(file: File): Promise<string | null> {
    this.set({ busy: true, error: null })
    try {
      const files = readZip(new Uint8Array(await file.arrayBuffer()))
      const json = files.find((f) => f.name === 'session.json')
      if (!json) throw new Error('no session.json inside')
      const d = clean(JSON.parse(new TextDecoder().decode(json.data)))
      const loops = await Promise.all(
        loopsOf(d).map(async (ref, i) => {
          const wav = ref && files.find((f) => f.name === loopFile(i))
          return wav ? storeWav(new Uint8Array(wav.data) as Uint8Array<ArrayBuffer>, ref.frames) : null
        }),
      )
      d.loop = loops[0]
      d.loops = loops.slice(1)
      if (d.drums.custom)
        d.drums.custom = await Promise.all(
          d.drums.custom.map(async (c) => {
            const f = c && files.find((x) => x.name === `drums/${c.hash}.wav`)
            return c && f ? { ...c, hash: await storeSound(new Uint8Array(f.data) as Uint8Array<ArrayBuffer>) } : null
          }),
        )
      d.id = 'jam-' + Date.now().toString(36)
      await run('sessions', 'readwrite', (s) => s.put(d, d.id))
      await this.refresh()
      return d.id
    } catch (e) {
      this.set({ error: `${file.name}: ${(e as Error).message}` })
      return null
    } finally {
      this.set({ busy: false })
    }
  }
}

export const session = new Session()
