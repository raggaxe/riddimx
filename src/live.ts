import { Store } from './store'
import { desktop } from './engine/ytremote'
import { decks } from './engine/deck'
import { mixer } from './engine/mixer'
import { midi } from './midi'
import { toast, toasts } from './toasts'
import { snapshot } from './remote'
import type { Entry } from './library'
import type { LoadAnswer } from './loadguard'
import { answer, flushCalls, guest, setGuest, takePatches, takeReadings, takeState, type Patch } from './face'
import { forgetShapes, shelf, takeHead, takeShape, waves, type HostLibrary } from './desk'
import { FileInbox, guestCall, guestMessage, IN_LINE, MAX_FILE, MirrorFeed, Parts, PIECE, sendBig, unpack, type May } from './guest'
import { MUSIC_PUBLISH, endRelaySet, keepRelaySet, openRelaySet, relayConfig, relayGuestToken, rememberSet, rememberedSet, type RelayConfig, type RelaySet } from './relay'
import type { Room } from 'livekit-client'

const enc = new TextEncoder()
const dec = new TextDecoder()

/**
 * GO LIVE and guest co-DJ, over WebRTC.
 *
 * Host: the finished master (mixer.masterOut, after the compressor and limiter) goes to each listener
 * as its own WebRTC call, Opus stereo. The app's server (electron/live.cjs) only passes the calls'
 * set-up messages, and ngrok or a Cloudflare tunnel gives it a public address. Each call goes straight from this Mac to
 * the listener: no media server, ~130 kbps of upload per listener, under a second of delay.
 *
 * Guest: another RiddimX joins with the invite link. It gets the same master as a call, plus a data
 * channel that carries what it does (guest.ts guestCall), kept to what the host lets it touch, and a second one for tracks of its own. The host's engine plays everything;
 * the guest's app shows it on its own screens and steers it, with its controllers too (face.ts).
 *
 * YouTube and Spotify decks are never broadcast (their terms forbid restreaming): while one of them
 * is audible in the master, the listeners get silence and a note, and the DJ sees why.
 */

const ICE: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }]
const BITRATE = 160000
/** The rate every listener drops to while the upload is struggling. */
const LOW_BITRATE = 96000

export interface LiveLinks {
  listen: string
  guest: string
}
export interface LiveInfo {
  on: boolean
  port: number
  public: LiveLinks
  lan: LiveLinks
  lanIp: LiveLinks
  local: LiveLinks
  reach: 'off' | 'checking' | 'open' | 'double' | 'cgnat' | 'unknown' | 'closed'
  link: 'off' | 'opening' | 'ready' | 'failed' // the internet link
  tested: boolean // it answered from the internet (false on an open link: this network could not test it)
  nat: string
  method: string // 'UPnP' | 'NAT-PMP' | 'ngrok' | 'Cloudflare' | ''
  tunnel?: string // the ngrok / Cloudflare address, when GO LIVE opened one
  tunnelError?: string
  streams?: number // listeners on plan B (the plain audio stream)
  router: string
  localIp: string
  reachError: string
  listeners: number
  guests: number
  error?: string
}
export interface LiveSignal {
  t: 'join' | 'leave' | 'msg' | 'stream' | 'link' // 'link': the internet link opened, failed or changed
  id: number
  role?: 'listen' | 'guest'
  msg?: Record<string, unknown>
  open?: boolean // 'stream': a plan B listener asked for the stream (true) or left it (false)
}

export interface LiveState {
  available: boolean // the desktop app serves the link
  busy: boolean
  on: boolean
  info: LiveInfo | null
  listeners: number // calls connected now
  held: string | null // why the broadcast is silent now (a YouTube / Spotify deck), or null
  congested: boolean // the upload is full: lower rate for everyone, newcomers turned away
  turnedAway: number // listeners refused because of it, this set
  guest: { id: number; connected: boolean } | null
  guestDeck: May // what the guest may touch
  error: string | null
  /** 'direct': from this Mac (home network reachable); 'relay': through the DJ's own server. */
  via: 'direct' | 'relay'
  relay: { listen: string; guest: string } | null
  relayState: 'off' | 'connecting' | 'on' | 'error' | 'none' // 'none': no server set up
  relayError: string
  // ── this app as a guest in someone else's set ──
  joined: 'off' | 'connecting' | 'on' | 'error'
  joinError: string | null
  hostDeck: May // what the host lets us touch
  mirror: boolean // the host's whole app is on this screen (0.10 or newer; an older host is only heard)
  sending: { title: string; done: number } | null // a file of ours on its way to the host, 0..1
}

/** No host: nothing of the last one stays on the screen. */
const NO_HOST = { hostDeck: 'B' as May, mirror: false, sending: null }

/** All the network candidates are in, or `ms` has passed. */
function gathered(pc: RTCPeerConnection, ms: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const t = window.setTimeout(resolve, ms)
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        window.clearTimeout(t)
        resolve()
      }
    })
  })
}

/** Ask the far end's Opus for stereo at a music bit rate (WebRTC defaults to mono, voice-sized). */
function musicOpus(sdp: string): string {
  const pt = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1]
  if (!pt) return sdp
  const line = new RegExp('a=fmtp:' + pt + ' ([^\\r\\n]*)')
  const extra = 'stereo=1;sprop-stereo=1;maxaveragebitrate=' + BITRATE + ';useinbandfec=1'
  if (line.test(sdp)) {
    return sdp.replace(line, (_m, params: string) => {
      const kept = params
        .split(';')
        .filter((p) => p && !/^(stereo|sprop-stereo|maxaveragebitrate|useinbandfec)=/.test(p.trim()))
      return 'a=fmtp:' + pt + ' ' + [...kept, extra].join(';')
    })
  }
  return sdp.replace(new RegExp('(a=rtpmap:' + pt + ' opus/48000[^\\r\\n]*\\r?\\n)', 'i'), '$1a=fmtp:' + pt + ' ' + extra + '\r\n')
}

const reply = (id: number, o: object) => desktop?.liveSend?.(id, JSON.stringify(o))

class Live extends Store<LiveState> {
  private tap: MediaStreamAudioDestinationNode | null = null
  private gate: GainNode | null = null
  private calls = new Map<number, { pc: RTCPeerConnection; role: 'listen' | 'guest'; dc?: RTCDataChannel; feed?: MirrorFeed; full?: boolean }>()
  private timer = 0
  private lastNow = ''
  /** The last internet link this set had: another one means the DJ must send it again. */
  private sent = ''
  private lastSnap = ''
  /** Deck cover → picture small enough to send to listeners (blob: pictures are shrunk once). */
  private sendable = new Map<string, string | null>()
  /** Plan B: the master recorded as WebM/Opus, one recording per listener whose network blocks the call. */
  private recorders = new Map<number, MediaRecorder>()
  // guest side
  private ws: WebSocket | null = null
  private pc: RTCPeerConnection | null = null
  private dc: RTCDataChannel | null = null
  private out: HTMLAudioElement | null = null
  private volume: (() => void) | null = null
  // the relay (both sides)
  private room: Room | null = null
  private relaySet: { cfg: RelayConfig; set: RelaySet } | null = null
  private guestRoom: Room | null = null
  private heartbeat = 0
  /** The guest's messages to the host, one after the other (order matters for faders; the first waits for the channel). */
  private sendChain: Promise<void> = Promise.resolve()
  dispose: () => void = () => undefined

  constructor() {
    super({
      available: !!desktop?.liveStart,
      busy: false,
      on: false,
      info: null,
      listeners: 0,
      held: null,
      congested: false,
      turnedAway: 0,
      guest: null,
      guestDeck: 'ALL',
      error: null,
      via: 'direct',
      relay: null,
      relayState: 'off',
      relayError: '',
      joined: 'off',
      joinError: null,
      hostDeck: 'B',
      mirror: false,
      sending: null,
    })
    const off = desktop?.onLive?.((ev) => void this.signal(ev))
    // The window started again mid-set (PANIC restart): stay on air. The pages reconnect by themselves.
    void desktop?.liveInfo?.().then(async (info) => {
      if (!info?.on || this.state.on) return
      const fresh = await desktop?.liveReset?.()
      if (fresh?.on) {
        this.goOnAir(fresh)
        this.sent = fresh.link === 'ready' ? fresh.public.listen : ''
        if (fresh.link === 'failed') void this.startRelay()
      }
    })
    this.dispose = () => {
      off?.()
      this.stop()
      this.leave()
    }
  }

  // ───────────────────────── host ─────────────────────────

  async start(): Promise<void> {
    if (!desktop?.liveStart || this.state.busy || this.state.on) return
    if (this.state.joined !== 'off') this.leave()
    this.set({ busy: true, error: null })
    const info = await desktop.liveStart()
    if (!info?.on) {
      this.set({ busy: false, error: info?.error ?? 'Could not start the live server.' })
      return
    }
    this.goOnAir(info)
    void this.linkChanged() // it may have an answer already
  }

  /** The internet link opened, failed or was lost: the bar follows, and the DJ is told what matters. */
  private async linkChanged(): Promise<void> {
    await this.refreshInfo()
    const i = this.state.info
    if (!this.state.on || !i) return
    if (i.link === 'ready') {
      if (this.sent && this.sent !== i.public.listen) toast.warn('The live link changed', 'The old one stopped working. Copy the new link and send it again.', { key: 'live-link' })
      else toasts.dismissKey('live-link')
      this.sent = i.public.listen
      return
    }
    if (i.link !== 'failed') return
    // The internet cannot reach this Mac directly: through the DJ's own server instead.
    await this.startRelay()
    if (this.state.on && !this.state.relay) toast.warn('No internet link', 'You are live on this network only. Click LIVE to see why and try again.', { key: 'live-link' })
  }

  /** TRY AGAIN: opens the internet link once more. The set goes on. */
  retryLink(): void {
    void desktop?.liveRetry?.()
  }

  /** Publish the master to the relay server (the app connects out, so any home network works). */
  async startRelay(): Promise<void> {
    const cfg = relayConfig()
    if (!cfg.url) {
      this.set({ relayState: 'none', relayError: '' })
      return
    }
    if (!this.tap || this.room) return
    this.set({ relayState: 'connecting', relayError: '' })
    let set: RelaySet | null = null
    try {
      // After a reload (PANIC restart) the same set, so the shared links keep working.
      const kept = rememberedSet()
      set = kept && kept.cfg.url === cfg.url && (await keepRelaySet(cfg, kept.set)) ? kept.set : await openRelaySet(cfg)
      rememberSet({ cfg, set })
      const LK = await import('livekit-client')
      const room = new LK.Room({ adaptiveStream: false, dynacast: false })
      this.room = room
      this.relaySet = { cfg, set }
      const recount = () => this.recount()
      room.on(LK.RoomEvent.ParticipantConnected, (p) => {
        recount()
        if (p.identity === 'guest') {
          this.set({ guest: { id: -1, connected: true } })
          this.lastSnap = ''
          this.relaySend({ t: 'role', deck: this.state.guestDeck }, ['guest'])
          midi.say('Guest joined · deck ' + this.state.guestDeck)
        } else this.relaySendText(this.forRelay(this.lastNow || '{"t":"now"}'), [p.identity])
      })
      room.on(LK.RoomEvent.ParticipantDisconnected, (p) => {
        recount()
        if (p.identity === 'guest' && this.state.guest?.id === -1) {
          this.set({ guest: null })
          midi.say('Guest left')
        }
      })
      room.on(LK.RoomEvent.DataReceived, (payload, from) => {
        // Only the guest's token may send data (listeners' cannot: the server's grants), so a packet
        // that arrives before LiveKit has introduced its sender (no `from` yet) is the guest's too.
        if ((from && from.identity !== 'guest') || payload.byteLength > 4000) return
        let m: unknown
        try {
          m = JSON.parse(dec.decode(payload))
        } catch {
          return
        }
        if (m && typeof m === 'object')
          guestMessage(m as Record<string, unknown>, (text) => this.relaySendText(text, ['guest']), this.state.guestDeck)
      })
      room.on(LK.RoomEvent.Disconnected, () => {
        if (this.room !== room) return
        this.room = null
        if (this.state.on) this.set({ relayState: 'error', relayError: 'Lost the server.', via: 'direct' })
      })
      await room.connect(set.ws, set.token)
      // Already in the room (this window reloaded mid-set): the listeners and the guest.
      this.recount()
      if (room.remoteParticipants.has('guest')) {
        this.set({ guest: { id: -1, connected: true } })
        this.relaySend({ t: 'role', deck: this.state.guestDeck }, ['guest'])
      }
      const track = this.tap!.stream.getAudioTracks()[0]
      await room.localParticipant.publishTrack(track, { ...MUSIC_PUBLISH, source: LK.Track.Source.Microphone, audioPreset: { maxBitrate: BITRATE } })
      if (this.room !== room) return // stopped meanwhile
      this.set({ via: 'relay', relay: { listen: set.listen, guest: set.guest }, relayState: 'on' })
      const alive = set
      this.heartbeat = window.setInterval(async () => {
        if (this.room === room && !(await keepRelaySet(cfg, alive))) this.set({ relayState: 'error', relayError: 'The server ended this set.' })
      }, 60000)
      this.lastNow = ''
    } catch (e) {
      console.warn('live: relay', e)
      this.room?.disconnect()
      this.room = null
      if (set) endRelaySet(cfg, set)
      rememberSet(null)
      this.relaySet = null
      this.set({ relayState: 'error', relayError: e instanceof Error ? e.message : String(e) })
    }
  }

  /**
   * The on-air track's cover for the listen page. Online covers go as their address; a picture taken
   * from the file lives only in this app (blob:), so it is shrunk to a small JPEG and sent inline.
   * The first ticks send no cover while it is being shrunk; the next one carries it.
   */
  private coverToSend(cover: string | null): string {
    if (!cover) return ''
    if (/^https?:/.test(cover)) return cover
    if (this.sendable.has(cover)) return this.sendable.get(cover) ?? ''
    if (this.sendable.size > 40) this.sendable.clear()
    this.sendable.set(cover, null)
    void (async () => {
      try {
        const img = await createImageBitmap(await (await fetch(cover)).blob())
        const scale = Math.min(1, 360 / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
        img.close()
        // The live server drops messages over 64 KB: a picture that still doesn't fit goes smaller.
        let url = canvas.toDataURL('image/jpeg', 0.78)
        if (url.length > 50000) url = canvas.toDataURL('image/jpeg', 0.5)
        this.sendable.set(cover, url.length > 50000 ? null : url)
      } catch {
        /* an odd picture: no cover */
      }
    })()
    return ''
  }

  /** The relay's data messages are kept small: a picture from the file goes only on the direct link. */
  private forRelay(text: string): string {
    return text.length > 14000 ? text.replace(/"cover":"data:[^"]*"/, '"cover":""') : text
  }

  private relaySendText(text: string, to?: string[]): void {
    const room = this.room
    if (!room || room.state !== 'connected') return
    void room.localParticipant.publishData(enc.encode(text), { reliable: true, destinationIdentities: to }).catch(() => undefined)
  }

  private relaySend(o: object, to?: string[]): void {
    this.relaySendText(JSON.stringify(o), to)
  }

  private stopRelay(): void {
    const room = this.room
    if (room) {
      this.relaySendText(JSON.stringify({ t: 'off' })) // listeners and guest hear it's over
      window.setTimeout(() => void room.disconnect(), 300) // let the goodbye go out first
    }
    this.room = null
    window.clearInterval(this.heartbeat)
    if (this.relaySet) endRelaySet(this.relaySet.cfg, this.relaySet.set)
    rememberSet(null)
    this.relaySet = null
  }

  /** The finished master, through a gate that silences what may not be broadcast. */
  private goOnAir(info: LiveInfo): void {
    const ctx = mixer.ctx
    this.gate = ctx.createGain()
    this.tap = ctx.createMediaStreamDestination()
    this.tap.channelCount = 2
    mixer.masterOut.connect(this.gate)
    this.gate.connect(this.tap)
    this.set({ busy: false, on: true, info, error: null, listeners: 0, guest: null, congested: false, turnedAway: 0, via: 'direct', relay: null, relayState: 'off', relayError: '' })
    this.timer = window.setInterval(() => this.tick(), 100)
    this.tick()
  }

  /**
   * Plan B: a listener whose network blocked the call opened the plain stream. It gets its own
   * recording of the master from now on (a clean file from the first byte), in quarter-second pieces.
   */
  private streamTo(id: number, open: boolean): void {
    const old = this.recorders.get(id)
    if (old) {
      this.recorders.delete(id)
      if (old.state !== 'inactive') old.stop()
    }
    if (!open || !this.tap || !desktop?.liveChunk || typeof MediaRecorder === 'undefined') return
    const type = 'audio/webm;codecs=opus'
    if (!MediaRecorder.isTypeSupported(type)) return
    try {
      const rec = new MediaRecorder(this.tap.stream, { mimeType: type, audioBitsPerSecond: 128000 })
      // In order: reading a piece is asynchronous, and the header (first piece) must go out first.
      let queue = Promise.resolve()
      rec.ondataavailable = (e) => {
        if (this.recorders.get(id) !== rec || !e.data.size) return
        const piece = e.data.arrayBuffer()
        queue = queue.then(async () => {
          const bytes = await piece
          if (this.recorders.get(id) === rec) desktop?.liveChunk?.(id, new Uint8Array(bytes))
        })
      }
      rec.start(250)
      this.recorders.set(id, rec)
    } catch {
      /* this one stays silent; its page keeps trying */
    }
  }

  stop(): void {
    if (!this.state.on) return
    for (const id of [...this.recorders.keys()]) this.streamTo(id, false)
    for (const [id, c] of this.calls) {
      if (c.role === 'listen') reply(id, { t: 'off' })
      c.pc.close()
    }
    this.calls.clear()
    this.stopRelay()
    window.clearInterval(this.timer)
    if (this.gate) {
      mixer.masterOut.disconnect(this.gate) // only our link: speakers, headphones, recording keep theirs
      this.gate.disconnect()
    }
    this.gate = null
    this.tap = null
    this.lastNow = ''
    this.lastSnap = ''
    this.sent = ''
    void desktop?.liveStop?.()
    this.set({ on: false, info: null, listeners: 0, guest: null, held: null, via: 'direct', relay: null, relayState: 'off', relayError: '' })
  }

  /** 'best': the link that works from anywhere, or '' when there is none. This network's is asked for by name. */
  shareLink(which: keyof LiveLinks, where: 'best' | 'public' | 'lan' = 'best'): string {
    const i = this.state.info
    if (!i) return ''
    if (this.state.relay && where !== 'lan') return this.state.relay[which]
    if (where === 'public') return i.public[which]
    if (where === 'lan') return i.lanIp[which] || i.local[which]
    return i.reach === 'open' ? i.public[which] : ''
  }

  setGuestDeck(d: May): void {
    this.set({ guestDeck: d })
    if (this.state.guest?.id === -1) return this.relaySend({ t: 'role', deck: d }, ['guest'])
    const g = this.state.guest && this.calls.get(this.state.guest.id)
    if (g?.dc?.readyState === 'open') g.dc.send(JSON.stringify({ t: 'role', deck: d }))
  }

  kickGuest(): void {
    const g = this.state.guest
    if (!g) return
    if (g.id === -1) return this.relaySend({ t: 'kick' }, ['guest']) // its app leaves on this
    desktop?.liveKick?.(g.id)
  }

  private async refreshInfo(): Promise<void> {
    const info = await desktop?.liveInfo?.()
    if (info && this.state.on) this.set({ info })
  }

  private async signal(ev: LiveSignal): Promise<void> {
    if (!this.state.on) return
    if (ev.t === 'link') return this.linkChanged()
    if (ev.t === 'stream') return this.streamTo(ev.id, !!ev.open)
    if (ev.t === 'join') {
      if (ev.role === 'guest' && this.state.guest?.id === -1) {
        desktop?.liveKick?.(ev.id) // one guest: the one on the relay is already in
        return
      }
      if (ev.role === 'guest') this.set({ guest: { id: ev.id, connected: false } })
      void this.refreshInfo()
      return
    }
    if (ev.t === 'leave') {
      this.calls.get(ev.id)?.feed?.close()
      this.calls.get(ev.id)?.pc.close()
      this.calls.delete(ev.id)
      if (this.state.guest?.id === ev.id) {
        this.set({ guest: null })
        midi.say('Guest left')
      }
      this.recount()
      void this.refreshInfo()
      return
    }
    const msg = ev.msg ?? {}
    if (msg.t === 'hello') {
      if (ev.role === 'listen' && this.state.congested && !this.calls.has(ev.id)) {
        // The upload is full: one more would make it stutter for everyone. The page says so.
        reply(ev.id, { t: 'full' })
        this.set({ turnedAway: this.state.turnedAway + 1 })
        return
      }
      return this.call(ev.id, ev.role ?? 'listen')
    }
    if (msg.t === 'answer' && typeof msg.sdp === 'string' && msg.sdp.length < 60000) {
      const c = this.calls.get(ev.id)
      if (!c) return
      try {
        await c.pc.setRemoteDescription({ type: 'answer', sdp: musicOpus(msg.sdp) })
      } catch (e) {
        console.warn('live: bad answer', e)
        desktop?.liveKick?.(ev.id)
      }
    }
  }

  /** A listener or the guest said hello: call it with the master (and, for the guest, the control channel). */
  private async call(id: number, role: 'listen' | 'guest'): Promise<void> {
    if (!this.tap) return
    this.calls.get(id)?.feed?.close()
    this.calls.get(id)?.pc.close()
    const pc = new RTCPeerConnection({ iceServers: ICE })
    const entry: { pc: RTCPeerConnection; role: 'listen' | 'guest'; dc?: RTCDataChannel; feed?: MirrorFeed; full?: boolean } = { pc, role }
    this.calls.set(id, entry)
    const track = this.tap.stream.getAudioTracks()[0]
    const sender = pc.addTrack(track, this.tap.stream)
    if (role === 'guest') {
      const dc = pc.createDataChannel('ctl', { ordered: true, priority: 'high' } as RTCDataChannelInit)
      entry.dc = dc
      dc.onopen = () => {
        this.lastSnap = ''
        dc.send(JSON.stringify({ t: 'role', deck: this.state.guestDeck }))
        if (this.state.guest?.id === id) this.set({ guest: { id, connected: true } })
        midi.say('Guest joined · deck ' + this.state.guestDeck)
      }
      dc.onmessage = (e) => {
        if (typeof e.data !== 'string' || e.data.length > 200000) return
        let m: unknown
        try {
          m = JSON.parse(e.data)
        } catch {
          return
        }
        if (!m || typeof m !== 'object' || dc.readyState !== 'open') return
        const msg = m as Record<string, unknown>
        const back = (text: string) => dc.readyState === 'open' && dc.send(text)
        if (msg.t === 'hello' && msg.v === 2 && !entry.full) {
          // A guest's app with the full desk: it gets only what changes, and a channel of its own for tracks.
          entry.full = true
          back(JSON.stringify({ t: 'role', deck: this.state.guestDeck, v: 2 }))
          const files = pc.createDataChannel('file', { ordered: true, priority: 'low' } as RTCDataChannelInit)
          files.binaryType = 'arraybuffer'
          const inbox = new FileInbox((text) => void back(text), () => this.state.guestDeck)
          files.onmessage = (ev) => inbox.take(ev.data)
          files.onopen = () => {
            entry.feed?.close()
            entry.feed = new MirrorFeed(dc, (o) => files.readyState === 'open' && sendBig((text) => files.send(text), o))
          }
          return
        }
        if (msg.t === 'in') {
          if (entry.feed) entry.feed.shown = true
          return
        }
        if (msg.t === 'shape') return entry.feed?.shape(msg)
        if (msg.t === 'c') return void guestCall(msg, [], (o) => back(JSON.stringify(o)), this.state.guestDeck)
        guestMessage(msg, back, this.state.guestDeck)
      }
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') desktop?.liveKick?.(id)
      this.recount()
    }
    try {
      const p = sender.getParameters()
      if (p.encodings?.[0]) {
        p.encodings[0].maxBitrate = BITRATE
        await sender.setParameters(p)
      }
    } catch {
      /* the default rate then */
    }
    try {
      await pc.setLocalDescription(await pc.createOffer())
      await gathered(pc, 2500)
      if (this.calls.get(id)?.pc !== pc) return
      reply(id, { t: 'offer', sdp: pc.localDescription?.sdp })
      this.lastNow = '' // the newcomer gets what is playing
    } catch (e) {
      console.warn('live: could not call', e)
      desktop?.liveKick?.(id)
    }
  }

  private recount(): void {
    let n = 0
    for (const c of this.calls.values()) if (c.role === 'listen' && c.pc.connectionState === 'connected') n++
    if (this.room) for (const p of this.room.remoteParticipants.values()) if (p.identity.startsWith('l-')) n++
    if (n === this.state.listeners) return
    this.set({ listeners: n })
    for (const [id, c] of this.calls) if (c.role === 'listen') reply(id, { t: 'count', n })
  }

  /** Ten times a second: the gate, what is playing for the listeners, the decks for the guest. */
  private ticks = 0
  private checking = false
  private clean = 0

  /**
   * Is the upload keeping up? Every 2 s, the listeners' own reports (RTCP): lost packets and round
   * trip. When it struggles, everyone drops to a lower rate and newcomers are turned away (the cap
   * follows the real line, not a guess); when it recovers, back to full quality.
   */
  private async checkUpload(): Promise<void> {
    if (this.checking) return
    this.checking = true
    try {
      let bad = 0
      let n = 0
      for (const c of this.calls.values()) {
        if (c.role !== 'listen' || c.pc.connectionState !== 'connected') continue
        n++
        const stats = await c.pc.getStats()
        stats.forEach((r: RTCStats & { fractionLost?: number; roundTripTime?: number }) => {
          if (r.type === 'remote-inbound-rtp' && ((r.fractionLost ?? 0) > 0.05 || (r.roundTripTime ?? 0) > 0.6)) bad++
        })
      }
      // Two struggling listeners (or one, when they are few) is the line, not one listener's Wi-Fi.
      // Back to full quality only after 10 s without trouble (no flapping between the two rates).
      const struggling = n > 0 && bad >= Math.min(2, n)
      this.clean = struggling ? 0 : this.clean + 1
      const congested = struggling || (this.state.congested && this.clean < 5)
      if (congested !== this.state.congested) {
        this.set({ congested })
        for (const c of this.calls.values()) {
          const sender = c.pc.getSenders()[0]
          const p = sender?.getParameters()
          if (!p?.encodings?.[0]) continue
          p.encodings[0].maxBitrate = congested ? LOW_BITRATE : BITRATE
          await sender.setParameters(p).catch(() => undefined)
        }
      }
    } finally {
      this.checking = false
    }
  }

  private tick(): void {
    if (++this.ticks % 20 === 0) void this.checkUpload()
    // YouTube / Spotify audible in the master: the broadcast goes silent until it is not.
    const banned = decks.find((d, i) => {
      const s = d.get()
      return s.playing && (s.kind === 'youtube' || s.kind === 'spotify') && s.volume > 0.01 && mixer.sideGain(i as 0 | 1) > 0.01
    })
    const held = banned ? 'Deck ' + banned.name + ' plays ' + (banned.get().kind === 'youtube' ? 'YouTube' : 'Spotify') + ': not broadcast' : null
    if (held !== this.state.held) {
      this.set({ held })
      this.gate?.gain.setTargetAtTime(held ? 0 : 1, mixer.ctx.currentTime, 0.05)
    }
    // Now playing: the louder deck on air.
    const onAir = decks
      .map((d, i) => ({ s: d.get(), g: mixer.sideGain(i as 0 | 1) }))
      .filter((x) => x.s.playing && x.s.kind === 'local')
      .sort((a, b) => b.s.volume * b.g - a.s.volume * a.g)[0]
    const cover = held ? '' : this.coverToSend(onAir?.s.cover ?? null)
    const now = JSON.stringify(held ? { t: 'now', title: 'Back in a moment', artist: '' } : { t: 'now', title: onAir?.s.title ?? '', artist: onAir?.s.artist ?? '', cover })
    if (now !== this.lastNow) {
      this.lastNow = now
      for (const [id, c] of this.calls) if (c.role === 'listen') desktop?.liveSend?.(id, now)
      this.relaySendText(this.forRelay(now))
    }
    if (this.state.guest?.id === -1) {
      const text = JSON.stringify(snapshot())
      if (text !== this.lastSnap) {
        this.lastSnap = text
        this.relaySendText(text, ['guest'])
      }
    }
    const g = this.state.guest && this.calls.get(this.state.guest.id)
    if (g?.dc?.readyState === 'open' && !g.full) {
      const text = JSON.stringify(snapshot())
      if (text !== this.lastSnap) {
        this.lastSnap = text
        g.dc.send(text)
      }
    }
  }

  // ───────────────────────── guest ─────────────────────────

  /** Join someone's set with their invite link (https://…/?g=…). */
  join(link: string): void {
    if (this.state.on) return
    this.leave()
    let url: URL
    try {
      url = new URL(link.trim())
    } catch {
      this.set({ joined: 'error', joinError: 'That is not a link.' })
      return
    }
    const code = url.searchParams.get('g')
    if (!code || !/^https?:$/.test(url.protocol)) {
      this.set({ joined: 'error', joinError: 'Paste the INVITE link (the listen link only plays the mix).' })
      return
    }
    this.set({ joined: 'connecting', joinError: null, ...NO_HOST })
    void this.joinAny(url, code)
  }

  /** The invite may point at the host's own server (relay) or straight at the host's Mac. */
  private async joinAny(url: URL, code: string): Promise<void> {
    let relay: { ws: string; token: string } | null = null
    try {
      relay = await relayGuestToken(url, code)
    } catch (e) {
      this.set({ joined: 'error', joinError: e instanceof Error ? e.message : 'The set is not on air.' })
      return
    }
    if (this.state.joined !== 'connecting') return // left meanwhile
    if (relay) return this.joinRelay(relay)
    const ws = (this.ws = new WebSocket((url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host + '/ws?g=' + encodeURIComponent(code)))
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello' }))
    ws.onclose = () => {
      if (this.ws !== ws) return
      const was = this.state.joined
      this.leave()
      this.set({ joined: 'error', joinError: was === 'on' ? 'The host ended the session.' : 'Could not reach the host (the set is off, or a guest is already in).' })
    }
    ws.onmessage = (e) => {
      let m: { t?: string; sdp?: string }
      try {
        m = JSON.parse(String(e.data))
      } catch {
        return
      }
      if (m.t === 'offer' && typeof m.sdp === 'string') void this.answer(m.sdp)
    }
  }

  /** Through the host's server: their master as a track, the controls as data messages. */
  private async joinRelay(t: { ws: string; token: string }): Promise<void> {
    const LK = await import('livekit-client')
    const room = new LK.Room({ adaptiveStream: false, dynacast: false })
    this.guestRoom = room
    room.on(LK.RoomEvent.TrackSubscribed, (track, _pub, who) => {
      if (track.kind !== 'audio' || who.identity !== 'host') return
      const r = track.receiver as (RTCRtpReceiver & { jitterBufferTarget?: number; playoutDelayHint?: number }) | undefined
      try {
        if (r) {
          r.jitterBufferTarget = 0
          r.playoutDelayHint = 0
        }
      } catch {
        /* older engine */
      }
      this.playHost(new MediaStream([track.mediaStreamTrack]))
    })
    room.on(LK.RoomEvent.DataReceived, (payload, from) => {
      if (from?.identity !== 'host') return
      let m: Record<string, unknown>
      try {
        m = JSON.parse(dec.decode(payload))
      } catch {
        return
      }
      if (m.t === 'off' || m.t === 'kick') {
        this.leave()
        this.set({ joined: 'error', joinError: m.t === 'off' ? 'The host ended the session.' : 'The host ended your turn.' })
        return
      }
      this.hostMessage(m)
    })
    // The host left the room (stopped, or its app closed): the session is over.
    // The host left the room: a PANIC restart comes back within seconds; anything longer is the end.
    let gone = 0
    room.on(LK.RoomEvent.ParticipantDisconnected, (p) => {
      if (p.identity !== 'host' || this.guestRoom !== room) return
      gone = window.setTimeout(() => {
        if (this.guestRoom !== room || room.remoteParticipants.has('host')) return
        this.leave()
        this.set({ joined: 'error', joinError: 'The host ended the session.' })
      }, 20000)
    })
    room.on(LK.RoomEvent.ParticipantConnected, (p) => {
      if (p.identity === 'host') window.clearTimeout(gone)
    })
    room.on(LK.RoomEvent.Disconnected, () => {
      if (this.guestRoom !== room) return
      const was = this.state.joined
      this.leave()
      this.set({ joined: 'error', joinError: was === 'on' ? 'The host ended the session.' : 'Could not reach the host.' })
    })
    try {
      await room.connect(t.ws, t.token)
      if (this.guestRoom !== room) return
      this.sendChain = Promise.resolve()
      this.send({ t: 'hello' })
      await this.sendChain // the data channel to the host is up once this is through
      if (this.guestRoom !== room) return
      this.set({ joined: 'on' })
    } catch (e) {
      if (this.guestRoom !== room) return
      this.leave()
      this.set({ joined: 'error', joinError: 'Could not reach the host’s server.' })
    }
  }

  /** The host's master, on this app's own master output. */
  private playHost(stream: MediaStream): void {
    const out = (this.out ??= new Audio())
    out.srcObject = stream
    out.volume = mixer.get().master // MASTER here is how loud the set is here
    this.volume ??= mixer.subscribe(() => this.out && (this.out.volume = mixer.get().master))
    guest.master = new MediaStreamAudioSourceNode(mixer.ctx, { mediaStream: stream })
    const sink = mixer.get().masterDevice
    if (sink && sink !== 'split') void (out as HTMLAudioElement & { setSinkId?(id: string): Promise<void> }).setSinkId?.(sink).catch(() => undefined)
    void out.play().catch(() => undefined)
  }

  /** What the host sends the guest: its whole app, piece by piece (guest.ts MirrorFeed). */
  private hostMessage(m: Record<string, unknown>): void {
    const d = m.d === 'A' || m.d === 'B' ? m.d : null
    switch (m.t) {
      case 'x':
        return takePatches(m.p as Patch[])
      case 'r':
        if (m.r) takeReadings(m.r as Record<string, unknown>)
        for (const n of ['A', 'B'] as const) if (Array.isArray(m[n])) takeHead(n, Number(m[n][0]), Number(m[n][1]))
        return
      case 'v':
        return answer(Number(m.n), m.v)
      case 'state':
        return takeState(String(m.s), m.v as Record<string, unknown>)
      case 'ready':
        return this.enter()
      case 'role':
        if (m.deck === 'A' || m.deck === 'B' || m.deck === 'ALL') {
          guest.may = m.deck
          document.documentElement.dataset.guest = m.deck
          this.set({ hostDeck: m.deck })
        }
        return
      case 'wave':
        if (!d) return
        waves[d].detail = m.fine ? { data: unpack(String(m.fine)), rate: Number(m.rate), top: 1 } : null
        return takePatches([['deck' + d, ['peaks'], m.over ? unpack(String(m.over)) : null]] as Patch[])
      case 'shape':
        return takeShape(String(m.id), Number(m.rate), Int8Array.from(atob(String(m.x)), (c) => c.charCodeAt(0)))
      case 'cover':
        return d ? takePatches([['deck' + d, ['cover'], m.cover]]) : undefined
      case 'library':
        return shelf.take(m.v as Partial<HostLibrary>)
      case 'got':
        return void toast.info('Sent to the host', '"' + String(m.title) + '" is in their library.', { key: 'guest-sent' })
      case 'load':
        return void (!m.ok && toast.error('Track not loaded', String(m.error ?? 'Could not load.'), { key: 'guest-load' }))
    }
  }

  /** The host's app is here: every screen and controller of this one works it from now on. */
  private enter(): void {
    // What this app was playing stops: only the set is heard.
    decks.forEach((d) => d.get().playing && d.pause())
    guest.send = (o) => this.send(o)
    guest.sendFiles = (o, files) => void this.sendCall(o, files)
    guest.refused = (what) => void toast.info('Guest', what, { key: 'guest-no' })
    shelf.sendTrack = (entry, d, sure) => void this.sendEntry(entry, d, sure)
    shelf.loadHost = (entry, d, sure) => this.send({ t: 'load', v: 2, d, id: entry.id, sure: sure ?? null })
    shelf.open(true)
    setGuest(true)
    this.set({ mirror: true })
    this.send({ t: 'in' })
  }

  private async answer(sdp: string): Promise<void> {
    this.pc?.close()
    const pc = (this.pc = new RTCPeerConnection({ iceServers: ICE }))
    pc.ontrack = (ev) => {
      // As little buffering as the network allows (the guest plays along with what it hears).
      const r = ev.receiver as RTCRtpReceiver & { jitterBufferTarget?: number; playoutDelayHint?: number }
      try {
        r.jitterBufferTarget = 0
        r.playoutDelayHint = 0
      } catch {
        /* older engine */
      }
      this.playHost(ev.streams[0] ?? new MediaStream([ev.track]))
    }
    pc.ondatachannel = (ev) => {
      if (ev.channel.label === 'file') {
        const files = (this.files = ev.channel)
        const parts = new Parts()
        files.onmessage = (e) => {
          const m = parts.take(JSON.parse(String(e.data)))
          if (m && this.files === files) this.hostMessage(m)
        }
        return
      }
      const dc = (this.dc = ev.channel)
      dc.onopen = () => {
        this.set({ joined: 'on' })
        this.send({ t: 'hello', v: 2 })
        // An older host answers without a version: we hear it, and say why nothing can be touched.
        window.setTimeout(() => {
          if (this.dc === dc && this.state.joined === 'on' && !this.state.mirror) toast.warn('The host has an older RiddimX', 'You hear the set. To play in it from here, the host needs to update.', { key: 'guest-old' })
        }, 5000)
      }
      dc.onmessage = (e) => {
        let m: Record<string, unknown>
        try {
          m = JSON.parse(String(e.data))
        } catch {
          return
        }
        this.hostMessage(m)
      }
      dc.onclose = () => this.dc === dc && this.state.joined === 'on' && this.ws?.close()
    }
    pc.onconnectionstatechange = () => {
      if (this.pc === pc && pc.connectionState === 'failed') {
        this.leave()
        this.set({ joined: 'error', joinError: 'The network between you and the host blocked the call.' })
      }
    }
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp })
      const answer = await pc.createAnswer()
      await pc.setLocalDescription({ type: 'answer', sdp: musicOpus(answer.sdp ?? '') })
      await gathered(pc, 2500)
      this.ws?.send(JSON.stringify({ t: 'answer', sdp: pc.localDescription?.sdp }))
    } catch (e) {
      console.warn('guest: could not answer', e)
      this.leave()
      this.set({ joined: 'error', joinError: 'Could not set up the call.' })
    }
  }

  /** A controller message to the host (same shape as the phone's: { t: 'a', id, v } …). */
  send(o: object): void {
    const room = this.guestRoom
    if (room?.state === 'connected') {
      const data = enc.encode(JSON.stringify(o))
      this.sendChain = this.sendChain.then(() => room.localParticipant.publishData(data, { reliable: true, destinationIdentities: ['host'] })).catch(() => undefined)
      return
    }
    if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(o))
  }

  // ── our own tracks, sent to the host ──
  private files: RTCDataChannel | null = null

  private lined: Promise<void> = Promise.resolve()

  /** A track of our library on the host's deck: the file is sent (a YouTube link goes as a link). */
  private async sendEntry(entry: Entry, d: 'A' | 'B', sure?: LoadAnswer): Promise<void> {
    if (entry.kind === 'youtube' && entry.ref) return this.send({ t: 'link', url: 'https://www.youtube.com/watch?v=' + entry.ref, d, sure: sure ?? null })
    let file = entry.file
    if (!file && entry.kind === 'local' && entry.path) {
      const bytes = await desktop?.readAudio(entry.path)
      if (bytes) file = new File([bytes.slice()], entry.path.split(/[\\/]/).pop()!)
    }
    if (!file) return void toast.warn('Track not sent', 'Only audio files on this computer and YouTube links can go to the host.', { key: 'guest-load' })
    this.sendFile(file, entry.title, { d, sure: sure ?? null })
  }

  /** A call with files among its arguments (a sound for a pad): the files first, then the call, on the same channel. */
  private sendCall(o: object, files: File[]): void {
    for (const f of files) this.sendFile(f, f.name, { arg: true })
    this.lined = this.lined.then(() => this.files?.readyState === 'open' && this.files.send(JSON.stringify(o))) as Promise<void>
  }

  /** One file after the other. */
  private sendFile(file: File, title: string, more: object): void {
    this.lined = this.lined.then(() => this.push(file, title, more))
  }

  private async push(file: File, title: string, more: object): Promise<void> {
    const ch = this.files
    if (ch?.readyState !== 'open') return
    if (file.size > MAX_FILE) return void toast.warn('Track not sent', 'It is too big (200 MB at most).', { key: 'guest-load' })
    this.set({ sending: { title, done: 0 } })
    try {
      const bytes = await file.arrayBuffer()
      ch.bufferedAmountLowThreshold = IN_LINE / 2
      ch.send(JSON.stringify({ t: 'file', name: file.name, size: bytes.byteLength, type: file.type, ...more }))
      let shown = 0
      for (let at = 0; at < bytes.byteLength; at += PIECE) {
        if (ch.bufferedAmount > IN_LINE)
          await new Promise<void>((ok, fail) => {
            ch.onbufferedamountlow = () => ok()
            ch.onclose = () => fail(new Error('closed'))
          })
        if (ch.readyState !== 'open') throw new Error('closed')
        ch.send(bytes.slice(at, at + PIECE))
        const done = Math.min(1, (at + PIECE) / bytes.byteLength)
        if (done - shown >= 0.01 || done === 1) this.set({ sending: { title, done: (shown = done) } })
      }
    } catch {
      if (this.state.joined === 'on') toast.error('Track not sent', '"' + title + '" did not get through. Try again.', { key: 'guest-load' })
    }
    this.set({ sending: null })
  }

  leave(): void {
    if (guest.on) flushCalls()
    if (guest.on) setGuest(false)
    shelf.open(false)
    forgetShapes()
    delete document.documentElement.dataset.guest
    // The screens let go of it as they start afresh: only then is it cut.
    const master = guest.master
    guest.master = null
    window.setTimeout(() => master?.disconnect(), 1000)
    this.volume?.()
    this.volume = null
    this.files = null
    const room = this.guestRoom
    this.guestRoom = null
    void room?.disconnect()
    const ws = this.ws
    this.ws = null
    ws?.close()
    this.dc?.close()
    this.dc = null
    this.pc?.close()
    this.pc = null
    if (this.out) {
      this.out.pause()
      this.out.srcObject = null
    }
    if (this.state.joined !== 'off') this.set({ joined: 'off', joinError: null, ...NO_HOST })
  }

  clearJoinError(): void {
    this.set({ joined: 'off', joinError: null })
  }
}

export const live = new Live()

// Editing this file while the app runs: the old one hangs up, so nothing is sent twice.
import.meta.hot?.dispose(() => live.dispose())
