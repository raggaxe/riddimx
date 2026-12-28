import { decks } from './engine/deck'
import { mixer } from './engine/mixer'
import { sampler } from './engine/sampler'
import { dubBox } from './engine/dubbox'
import { bpmStore } from './engine/bpm'
import { library, type Entry } from './library'
import { faces, readKey, type Patch, type Path } from './face'
import { midi } from './midi'
import { controlMessage } from './remote'
import { toast } from './toasts'

/**
 * The guest DJ, on the host's side: what a guest may touch, what it is sent so its app can mirror this one,
 * and the tracks it sends over. The transport (the calls) is in live.ts.
 */

/** What the host lets the guest steer: one deck, or everything but the host's own things (headphones, voice, recording, outputs). */
export type May = 'A' | 'B' | 'ALL'
type Msg = Record<string, unknown>
type DeckName = 'A' | 'B'

/** The host's own things stay the host's: headphones, voice, recording, master level, PANIC, its screen. */
const NEVER = /^(rack\.(talk|voice|mic)|sampler\.cue$|dubbox\.(cue|pfl)|deck[AB]\.pfl$)/i
const SHARED = /^(deck[AB]\.|moves\.|sampler\.|dubbox\.|rack\.|mixer\.(crossfader|fadeA|fadeB|beatmatch)$)/
/** Panel controls a guest never moves: the headphone keys and everything about the master, the phones and the mic. */
const PANEL = /^(box|dub|echo|ss|iso|smp)\.(?!cue)/

/** True for an action that belongs to the set, not to one computer: a guest's own controller sends these over. */
const travels = (id: string): boolean => SHARED.test(id) && !NEVER.test(id)

export const deckOf = (may: May, d: unknown): DeckName | null => ((d === 'A' || d === 'B') && (may === 'ALL' || may === d) ? d : null)

/** One message from the guest. Anything it may not touch is ignored. */
export function guestMessage(msg: Msg, reply: (text: string) => void, may: May): void {
  if (msg.t === 'link' && typeof msg.url === 'string') {
    const entry = /^https:\/\/(www\.)?youtube\.com\/watch\?v=[\w-]{6,20}$/.test(msg.url) ? library.addLink(msg.url) : null
    guestLoad(entry ?? undefined, msg.d, msg.sure, may)
    return
  }
  if (msg.t === 'load' && msg.v === 2) return guestLoad(library.byId(String(msg.id)), msg.d, msg.sure, may)
  if (msg.t === 'a' && !travels(String(msg.id))) return
  if (msg.t === 'p' && !PANEL.test(String(msg.k))) return
  controlMessage(msg, reply, 'Guest', may === 'ALL' ? undefined : may)
}

// ───────────────────────── the mirror ─────────────────────────

/** A plain list or object: what a change is looked for inside of. */
const inside = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && (Array.isArray(v) ? v.some((x) => typeof x === 'object' && x !== null) || v.length <= 16 : Object.getPrototypeOf(v) === Object.prototype)

/** What changed from `was` to `now`, as deep as it can be told (engine states are never changed in place). */
function changes(store: string, was: unknown, now: unknown, path: Path, out: Patch[]): void {
  if (Object.is(was, now)) return
  if (path.length < 5 && inside(was) && inside(now) && Array.isArray(was) === Array.isArray(now)) {
    const keys = Object.keys(now)
    if (keys.length === Object.keys(was).length && keys.every((k) => k in was)) {
      const list = Array.isArray(now)
      for (const k of keys) changes(store, was[k], now[k], [...path, list ? Number(k) : k], out)
      return
    }
  }
  if (JSON.stringify(was) !== JSON.stringify(now)) out.push([store, path, now ?? null])
}

const round = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)
const LIB_EVERY = 5000

/**
 * The host's app, told to one guest: every store whole once, then only what changes, the moment it does.
 * What only the engine knows (playheads, levels) is measured 25 times a second and sent when it moved.
 */
export class MirrorFeed {
  private last = new Map<string, Record<string, unknown>>()
  private dirty = new Set<string>()
  private off: (() => void)[] = []
  private soon = false
  private timer = 0
  private told: Record<string, unknown> = {}
  private ears = new Map<string, AnalyserNode>()
  private buf = new Float32Array(2048)
  private heads: Record<DeckName, { pos: number; at: number }> = { A: { pos: 0, at: 0 }, B: { pos: 0, at: 0 } }
  private waves: Record<DeckName, { peaks: unknown; fine: unknown; cover: unknown; at: number }> = {
    A: { peaks: null, fine: null, cover: null, at: 0 },
    B: { peaks: null, fine: null, cover: null, at: 0 },
  }
  private lib: { entries: unknown; lists: unknown; onDeck: unknown; played: unknown; at: number } = { entries: null, lists: null, onDeck: null, played: null, at: 0 }

  /** The guest's app has all of it on its screens: the heavy things may follow. */
  shown = false

  /** `ctl` has the controls (first in line); `bulk` what is heavy: waveforms, covers, the library. */
  constructor(
    private ctl: RTCDataChannel,
    private bulk: (o: object) => void,
  ) {
    for (const [name, f] of faces) {
      const s = this.pick(name)
      this.last.set(name, s)
      this.say({ t: 'state', s: name, v: s })
      this.off.push(
        f.target.subscribe(() => {
          this.dirty.add(name)
          if (this.soon) return
          this.soon = true
          window.setTimeout(() => this.flush(), 8)
        }),
      )
      for (const [k, node] of Object.entries(f.rule.nodes?.(f.target) ?? {})) {
        const ear = mixer.ctx.createAnalyser()
        ear.fftSize = 2048
        node.connect(ear)
        this.ears.set(name + '.' + k, ear)
        this.off.push(() => node.disconnect(ear))
      }
    }
    this.measure()
    this.say({ t: 'ready' })
    this.timer = window.setInterval(() => this.measure(), 40)
  }

  close(): void {
    window.clearInterval(this.timer)
    this.off.forEach((f) => f())
    this.off = []
  }

  private say(o: object): void {
    if (this.ctl.readyState === 'open') this.ctl.send(JSON.stringify(o))
  }

  private pick(name: string): Record<string, unknown> {
    const { target, rule } = faces.get(name)!
    const s = target.get() as Record<string, unknown>
    if (rule.keys) return Object.fromEntries(rule.keys.map((k) => [k, s[k]]))
    if (!rule.heavy && !rule.own) return s
    const out = { ...s }
    for (const k of rule.heavy ?? []) out[k] = null
    for (const k of rule.own ?? []) delete out[k]
    return out
  }

  /** What changed goes now (unless the line is still busy with the last ones: then with the next). */
  flush(): void {
    this.soon = false
    if (this.ctl.readyState !== 'open' || this.ctl.bufferedAmount > 200000) return
    const out: Patch[] = []
    for (const name of this.dirty) {
      const now = this.pick(name)
      changes(name, this.last.get(name), now, [], out)
      this.last.set(name, now)
    }
    this.dirty.clear()
    if (out.length) this.say({ t: 'x', p: out })
  }

  private measure(): void {
    if (this.ctl.readyState !== 'open' || this.ctl.bufferedAmount > 100000) return
    if (this.dirty.size) this.flush()
    const out: Record<string, unknown> = {}
    const tell = (key: string, v: unknown) => {
      v = round(v)
      const text = typeof v === 'object' && v !== null ? JSON.stringify(v) : v
      if (this.told[key] === text) return
      this.told[key] = text
      out[key] = v
    }
    for (const [name, { target, rule }] of faces)
      for (const [k, asks] of Object.entries(rule.reads ?? {}))
        for (const args of asks) tell(readKey(name, k, args), typeof target[k] === 'function' ? target[k](...args) : target[k])
    for (const k of ['autoMakeup', 'compReduction', 'limReduction'] as const) tell('mixer.' + k + '()', Math.round(mixer.dynamics[k] * 10) / 10)
    for (const [key, ear] of this.ears) {
      ear.getFloatTimeDomainData(this.buf)
      let peak = 0
      for (const v of this.buf) if (Math.abs(v) > peak) peak = Math.abs(v)
      tell('~' + key, peak < 0.002 ? 0 : Math.round(peak * 200) / 200)
    }
    const h: Record<string, [number, number]> = {}
    for (const deck of decks) {
      const d = deck.name as DeckName
      const pos = deck.getPosition()
      const at = performance.now()
      const was = this.heads[d]
      if (pos !== was.pos) {
        // How fast it really goes: a hand on the record, a rewind and a bend are all in it.
        const speed = (pos - was.pos) / ((at - was.at) / 1000)
        const { playing, rate } = deck.get()
        h[d] = [Math.round(pos * 1000) / 1000, Math.abs(speed) < 6 ? Math.round(speed * 100) / 100 : playing ? rate : 0]
      } else if (this.told['head' + d] !== 0) h[d] = [Math.round(pos * 1000) / 1000, 0]
      this.told['head' + d] = h[d]?.[1] ?? 0
      this.heads[d] = { pos, at }
    }
    if (Object.keys(out).length || h.A || h.B) this.say({ t: 'r', ...(Object.keys(out).length ? { r: out } : {}), ...h })
    if (!this.shown) return
    this.wave(0)
    this.wave(1)
    this.library()
  }

  /** A deck's waveform and cover, when another one is up (a link's grows as it plays: every 3 s at most). */
  private wave(i: 0 | 1): void {
    const deck = decks[i]
    const d = deck.name as DeckName
    const s = deck.get()
    const fine = deck.detail()
    const had = this.waves[d]
    if (had.cover !== s.cover) {
      had.cover = s.cover
      void picture(s.cover).then((cover) => had.cover === s.cover && this.bulk({ t: 'cover', d, cover }))
    }
    const now = performance.now()
    if (had.peaks === s.peaks && had.fine === (fine?.data ?? null)) return
    if (s.peaks && s.kind !== 'local' && now - had.at < 3000) return
    Object.assign(had, { peaks: s.peaks, fine: fine?.data ?? null, at: now })
    const step = fine ? Math.max(1, Math.ceil(fine.data.length / 60000)) : 1
    this.bulk({
      t: 'wave',
      d,
      over: s.peaks ? pack(s.peaks, 1, 1) : '',
      fine: fine ? pack(fine.data, step, fine.top || 1) : '',
      rate: fine ? fine.rate / step : 0,
    })
  }

  /** What a sound of this app looks like, for the guest's editors (desk.ts shape). */
  shape(m: Msg): void {
    const key = String(m.k)
    const b = m.s === 'sampler' ? sampler.buffer(Number(key)) : m.s === 'dubBox' ? dubBox.sampleAudio(key) : null
    const RATE = 3000 // the lowest an AudioBuffer can have
    let text = ''
    if (b) {
      const d = b.getChannelData(0)
      const step = b.sampleRate / RATE
      const n = Math.min(RATE * 120, Math.floor(d.length / step))
      for (let i = 0; i < n; i++) {
        let top = 0
        for (let k = Math.floor(i * step); k < (i + 1) * step; k++) if (Math.abs(d[k]) > Math.abs(top)) top = d[k]
        text += String.fromCharCode(Math.max(-127, Math.min(127, Math.round(top * 127))) & 255)
      }
    }
    this.bulk({ t: 'shape', id: m.id, rate: RATE, x: btoa(text) })
  }

  /** The library: titles and numbers, never where the files are. */
  private library(): void {
    const s = library.get()
    const now = performance.now()
    const quick: Record<string, unknown> = {}
    if (this.lib.onDeck !== s.onDeck) quick.onDeck = this.lib.onDeck = s.onDeck
    if (this.lib.played !== s.played) {
      quick.played = this.lib.played = s.played
      quick.playedAt = s.playedAt
    }
    if (this.lib.lists !== s.lists) quick.lists = this.lib.lists = s.lists
    if (this.lib.entries !== s.entries && now - this.lib.at > LIB_EVERY) {
      this.lib.entries = s.entries
      this.lib.at = now
      const bpms = bpmStore.get().bpms
      quick.entries = s.entries
        .filter((e) => library.playable(e))
        .map(({ id, kind, title, artist, ref, list, bpm, key, duration, album, albumArtist, at }) => ({
          id, kind, title, artist, ref, list, bpm: bpm ?? (ref ? bpms[kind + ':' + ref] : undefined), key, duration, album, albumArtist, at,
        }))
    }
    if (Object.keys(quick).length) this.bulk({ t: 'library', v: quick })
  }
}

/** A cover the guest can show: a picture of this app's own memory is read and made small. */
async function picture(cover: string | null): Promise<string | null> {
  if (!cover || !/^(blob|data):/.test(cover)) return cover
  try {
    const bmp = await createImageBitmap(await (await fetch(cover)).blob())
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 160
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, 160, 160)
    return canvas.toDataURL('image/jpeg', 0.8)
  } catch {
    return null
  }
}

/** Levels 0..1 as bytes in base64, `step` of them in one (the loudest). */
function pack(a: Float32Array, step: number, top: number): string {
  let s = ''
  for (let i = 0; i < a.length; i += step) {
    let max = 0
    for (let k = i; k < i + step && k < a.length; k++) if (a[k] > max) max = a[k]
    s += String.fromCharCode(Math.max(0, Math.min(255, Math.round((max / top) * 255))))
  }
  return btoa(s)
}
export function unpack(text: string): Float32Array {
  const s = atob(text)
  const out = new Float32Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) / 255
  return out
}

// ───────────────────────── what the guest does ─────────────────────────

/**
 * One call of the guest's app on this engine. Only what the face's rule names, on what the host gave it;
 * anything else is dropped. `files`: the ones that came with it.
 */
export async function guestCall(msg: Msg, files: File[], reply: (o: object) => void, may: May): Promise<void> {
  const f = faces.get(String(msg.s))
  const m = String(msg.m)
  const later = !!f?.rule.later?.includes(m)
  if (!f || !(later || f.rule.calls?.includes(m)) || !Array.isArray(msg.a) || msg.a.length > 6) return
  if (may !== 'ALL' && f.rule.deck !== may) return
  let value: unknown
  try {
    const args = msg.a.map((x) => {
      if (x === null || typeof x !== 'object') return x ?? undefined
      if ('$f' in x) return files[Number(x.$f)]
      if ('$' in x) return faces.get(String(x.$))?.target
      return x
    })
    value = f.target[m](...args)
    if (later) value = await value
  } catch (e) {
    console.warn('guest: ' + msg.s + '.' + m, e)
  }
  if (later && msg.n !== undefined) reply({ t: 'v', n: msg.n, v: typeof value === 'object' ? null : value })
}

/** LOAD from the guest. It has already said yes to what the crowd will hear. */
export function guestLoad(entry: Entry | undefined, d: unknown, sure: unknown, may: May): void {
  const name = deckOf(may, d)
  if (!entry || !name) return
  const deck = decks[name === 'A' ? 0 : 1]
  const answer = sure && typeof sure === 'object' ? { follow: (sure as Msg).follow === true } : undefined
  if (deck.get().playing && !answer) return
  library.load(entry, deck, answer ?? { follow: false })
  midi.say('Guest · ' + entry.title + ' → deck ' + name)
}

// ───────────────────────── tracks from the guest ─────────────────────────

export const MAX_FILE = 200 * 1024 * 1024
/** The file channel's pieces, and how much may wait in line (little, so the controls never queue behind a track). */
export const PIECE = 16 * 1024
export const IN_LINE = 96 * 1024

/** A message too long for one piece of the channel goes as parts; this puts them back together. */
export function sendBig(send: (text: string) => void, o: object): void {
  const text = JSON.stringify(o)
  if (text.length <= PIECE) return send(text)
  const n = Math.ceil(text.length / PIECE)
  for (let i = 0; i < n; i++) send(JSON.stringify({ t: 'part', last: i === n - 1, x: text.slice(i * PIECE, (i + 1) * PIECE) }))
}
export class Parts {
  private text = ''
  take(m: Msg): Msg | null {
    if (m.t !== 'part') return m
    this.text += String(m.x)
    if (this.text.length > 40e6) this.text = ''
    if (!m.last) return null
    const whole = this.text
    this.text = ''
    return JSON.parse(whole) as Msg
  }
}

/**
 * What a guest sends on the file channel: a header, the pieces, and either the track is in the library until
 * the app closes, or the files go with the call that comes after them (a sound for a pad).
 */
export class FileInbox {
  private file: { name: string; size: number; type: string; d: unknown; sure: unknown; arg: boolean; parts: ArrayBuffer[]; got: number } | null = null
  private args: File[] = []
  constructor(
    private reply: (text: string) => void,
    private may: () => May,
  ) {}

  take(data: unknown): void {
    if (typeof data === 'string') return this.header(data)
    const f = this.file
    if (!f || !(data instanceof ArrayBuffer)) return
    f.parts.push(data)
    f.got += data.byteLength
    if (f.got > f.size) return this.refuse('The track did not arrive whole. Send it again.')
    if (f.got === f.size) this.done(f)
  }

  private header(text: string): void {
    this.file = null
    let m: Msg
    try {
      m = JSON.parse(text)
    } catch {
      return
    }
    if (m.t === 'c') {
      const files = this.args
      this.args = []
      void guestCall(m, files, (o) => this.reply(JSON.stringify(o)), this.may())
      return
    }
    if (m.t !== 'file' || typeof m.name !== 'string' || typeof m.size !== 'number') return
    if (!(m.size > 0 && m.size <= MAX_FILE)) return this.refuse('That track is too big (200 MB at most).')
    const name = (m.name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, 200)
    this.file = { name, size: m.size, type: String(m.type ?? '').startsWith('audio/') ? String(m.type) : '', d: m.d, sure: m.sure, arg: m.arg === true, parts: [], got: 0 }
  }

  private done(f: NonNullable<FileInbox['file']>): void {
    this.file = null
    const file = new File(f.parts, f.name, { type: f.type })
    if (f.arg) {
      this.args = [...this.args.slice(-3), file]
      return
    }
    const [entry] = library.addFiles([file])
    if (!entry) return this.refuse('That is not an audio file the host can play.')
    toast.info('Track from the guest', '"' + entry.title + '" is in your library until you close RiddimX.', { key: 'guest-track' })
    this.reply(JSON.stringify({ t: 'got', title: entry.title }))
    guestLoad(entry, f.d, f.sure, this.may())
  }

  private refuse(error: string): void {
    this.file = null
    this.reply(JSON.stringify({ t: 'load', ok: false, error }))
  }
}
