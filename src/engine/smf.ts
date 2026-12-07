/**
 * Standard MIDI Files, read and written without dependencies. Reading takes formats 0 and 1 with a
 * PPQ division (running status, meta and sysex events skipped); each track is split by channel, since
 * a format 0 file has every part in one track. Writing makes format 1: a tempo track, then one track
 * per part. Times are in beats both ways, so the JAM's notes go in and out unchanged.
 */
export interface SmfNote {
  beat: number
  length: number
  pitch: number
  vel: number // 0..1
}

/** One track × channel of a file, as offered on import. */
export interface SmfPart {
  track: number
  channel: number
  name: string
  notes: SmfNote[]
}

export interface SmfFile {
  ppq: number
  bpm: number | null // the first tempo, if the file has one
  parts: SmfPart[]
}

class Reader {
  pos = 0
  constructor(private d: Uint8Array) {}
  get done() {
    return this.pos >= this.d.length
  }
  u8() {
    if (this.pos >= this.d.length) throw new Error('MIDI file ends too early')
    return this.d[this.pos++]
  }
  u16() {
    return (this.u8() << 8) | this.u8()
  }
  u32() {
    return ((this.u8() << 24) >>> 0) + (this.u8() << 16) + (this.u8() << 8) + this.u8()
  }
  vlq() {
    let v = 0
    for (let i = 0; i < 4; i++) {
      const b = this.u8()
      v = (v << 7) | (b & 0x7f)
      if (!(b & 0x80)) return v
    }
    return v
  }
  text(n: number) {
    let s = ''
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8())
    return s
  }
}

export function readSmf(bytes: Uint8Array): SmfFile {
  const r = new Reader(bytes)
  if (r.text(4) !== 'MThd') throw new Error('Not a MIDI file')
  const headLen = r.u32()
  const format = r.u16()
  const count = r.u16()
  const division = r.u16()
  r.pos += headLen - 6
  if (format > 1) throw new Error('MIDI format 2 is not supported')
  if (division & 0x8000) throw new Error('SMPTE timing is not supported')
  const ppq = division || 480
  let bpm: number | null = null
  const parts: SmfPart[] = []
  for (let t = 0; t < count && !r.done; t++) {
    const id = r.text(4)
    const len = r.u32()
    const end = r.pos + len
    if (id !== 'MTrk') {
      r.pos = end
      continue
    }
    let tick = 0
    let status = 0
    let name = ''
    const open = new Map<number, { tick: number; vel: number }[]>() // channel·pitch → started notes
    const byChannel = new Map<number, SmfNote[]>()
    const close = (ch: number, pitch: number) => {
      const started = open.get(ch * 128 + pitch)
      const s = started?.shift()
      if (!s) return
      const list = byChannel.get(ch) ?? []
      list.push({ beat: s.tick / ppq, length: Math.max(1, tick - s.tick) / ppq, pitch, vel: s.vel })
      byChannel.set(ch, list)
    }
    while (r.pos < end) {
      tick += r.vlq()
      let b = r.u8()
      if (b === 0xff) {
        const type = r.u8()
        const n = r.vlq()
        if (type === 0x51 && n === 3 && bpm === null) {
          const us = (r.u8() << 16) | (r.u8() << 8) | r.u8()
          bpm = Math.round((60_000_000 / us) * 100) / 100
        } else if (type === 0x03 && !name) name = r.text(n).trim()
        else r.pos += n
        continue
      }
      if (b === 0xf0 || b === 0xf7) {
        r.pos += r.vlq()
        continue
      }
      let d1: number
      if (b & 0x80) {
        status = b
        d1 = r.u8()
      } else {
        d1 = b // running status
        b = status
      }
      const type = status & 0xf0
      const ch = status & 0x0f
      const two = type !== 0xc0 && type !== 0xd0
      const d2 = two ? r.u8() : 0
      if (type === 0x90 && d2 > 0) {
        const k = ch * 128 + d1
        const list = open.get(k) ?? []
        list.push({ tick, vel: d2 / 127 })
        open.set(k, list)
      } else if (type === 0x80 || type === 0x90) close(ch, d1)
    }
    r.pos = end
    // Notes never closed end with the track.
    for (const k of open.keys()) while (open.get(k)?.length) close(Math.floor(k / 128), k % 128)
    for (const [channel, notes] of [...byChannel.entries()].sort((a, b) => a[0] - b[0])) {
      notes.sort((a, b) => a.beat - b.beat || a.pitch - b.pitch)
      parts.push({ track: t, channel, name: name || `Track ${t + 1}`, notes })
    }
  }
  return { ppq, bpm, parts }
}

// ───────────────────────── writing ─────────────────────────

function vlq(v: number): number[] {
  const out = [v & 0x7f]
  while ((v >>= 7)) out.unshift((v & 0x7f) | 0x80)
  return out
}

function chunk(id: string, body: number[]): number[] {
  const n = body.length
  return [...[...id].map((c) => c.charCodeAt(0)), (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, ...body]
}

function textEvent(type: number, s: string): number[] {
  const bytes = [...new TextEncoder().encode(s)]
  return [0, 0xff, type, ...vlq(bytes.length), ...bytes]
}

export interface SmfOut {
  name: string
  channel: number
  notes: SmfNote[]
}

/** A format 1 file: tempo and 4/4 in the first track, then one track per part. */
export function writeSmf(bpm: number, parts: SmfOut[], ppq = 480): Uint8Array {
  const us = Math.round(60_000_000 / bpm)
  const tempo = [...textEvent(0x03, 'RiddimX JAM'), 0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x58, 4, 4, 2, 24, 8, 0, 0xff, 0x2f, 0]
  const tracks = parts.map((p) => {
    const ev: { tick: number; on: boolean; pitch: number; vel: number }[] = []
    for (const n of p.notes) {
      const on = Math.round(n.beat * ppq)
      ev.push({ tick: on, on: true, pitch: n.pitch, vel: Math.max(1, Math.min(127, Math.round(n.vel * 127))) })
      ev.push({ tick: on + Math.max(1, Math.round(n.length * ppq)), on: false, pitch: n.pitch, vel: 0 })
    }
    // Offs before ons at the same tick, so a repeated note is not cut by its own end.
    ev.sort((a, b) => a.tick - b.tick || Number(a.on) - Number(b.on))
    const body = textEvent(0x03, p.name)
    let last = 0
    for (const e of ev) {
      body.push(...vlq(e.tick - last), (e.on ? 0x90 : 0x80) | p.channel, e.pitch, e.on ? e.vel : 0x40)
      last = e.tick
    }
    body.push(0, 0xff, 0x2f, 0)
    return chunk('MTrk', body)
  })
  const n = tracks.length + 1
  const head = chunk('MThd', [0, 1, (n >> 8) & 255, n & 255, (ppq >> 8) & 255, ppq & 255])
  return new Uint8Array([...head, ...chunk('MTrk', tempo), ...tracks.flat()])
}
