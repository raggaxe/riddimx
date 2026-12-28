/* eslint-disable @typescript-eslint/no-explicit-any */
import { settings } from '../settings'
import { matchDb } from './loudness'
import { Store, clamp } from '../store'
import { mixer } from './mixer'
import { measureGrid, measureTrack } from './analysisworker'
import { toBuffer } from './slices'
import { loadYT } from './youtube'
import { CAPTURE_LATENCY, RemotePlayer, desktop } from './ytremote'
import { tapEnvelope } from './envelope'
import { LiveGrid } from './live'
import { ClipWave, SCAN_SPEED } from './clipwave'
import { FxUnit, type FxType } from './fx'
import { LiveChroma, detectKey, keyStore, transpose } from './key'
import { KEYLOCK_LATENCY, clearPitch, createPitchShifter, setPitch } from './keylock'
import { Nap, type Link } from './nap'
import { coverOf } from './cover'
import { findCover } from './lookup'
import { Tape } from './tape'
import { dubSettings } from './dub'
import { rewindSettings } from './rewind'
import { LYRICS_ON, lyrics } from './lyrics'
import { sampler } from './sampler'
import { spotify, type SpotifyOwner } from './spotify'
import { bpmStore } from './bpm'
import { Cancelled, stemsFor } from './ai/stems'
import { ALL_STEMS, AUX_COUNT, DSP_STEMS, FULL_LEVELS, STEMS, createStems, setStems, type Stem, type StemLevels, type StemState } from './stems'
import { cachedVox, canSplitVox, splitVox, type VoxPart } from './ai/vocalsplit'

export type AiPart = 'vocals' | 'drums' | 'bass' | 'other'
/** What a cut for a drop is taken from: the whole track or one AI stem. */
export type ClipPart = 'full' | AiPart | VoxPart
/** The AI stems a deck plays: the four of the model, and LEAD + BACKING once the voice is split too. */
type DeckStems = Record<AiPart, AudioBuffer> & Partial<Record<VoxPart, AudioBuffer>>
const AI_PARTS: AiPart[] = ['vocals', 'drums', 'bass', 'other']
/** Seconds the original sound and the stems cross over when the stems arrive under a playing track. */
const STEM_SWAP = 0.08

export type SourceKind = 'none' | 'local' | 'youtube' | 'spotify'
export type EqBand = 'low' | 'mid' | 'high'
export type MetaCallback = (title: string, artist: string) => void

export interface DeckState {
  kind: SourceKind
  title: string
  artist: string
  duration: number
  playing: boolean
  loading: boolean
  error: string | null
  rate: number // 1 = original tempo
  volume: number // 0..1
  low: number // -1..1
  mid: number
  high: number
  filter: number // -1 low-pass … 0 off … 1 high-pass
  bpm: number | null // at original tempo
  ref: string | null // streaming track key ("youtube:<id>"), used to remember its BPM
  anchor: number | null // beat grid: position (s) of one beat; null = grid unknown
  barAt: number | null // position (s) of the one of a bar (on the grid); null = not known, bars counted from the anchor
  syncOn: boolean // following the other deck's tempo and beat phase
  syncHeld: boolean // SYNC let go because the followed deck changed track: the tempo stays where it was
  blocked: boolean // YouTube refuses to play this video outside youtube.com
  cue: number
  hotcues: (number | null)[]
  loop: { in: number; out: number; beats: number } | null
  peaks: Float32Array | null
  stems: StemState // false = that part of the music is muted
  stemVol: StemLevels // each part's own volume, 0..1 (the pad above mutes it, this sets how loud)
  processed: boolean // desktop app: YouTube sound runs through this deck's EQ, filter and stems
  pfl: boolean // pre-listen: this deck is sent to the headphones, whatever its fader says
  stemCue: Stem | null // one stem alone in the headphones (the desk's S key), never on the master
  gain: number // channel trim, -1..1 (= -12..+12 dB)
  lufs: number | null // integrated loudness of the loaded file (null: not measured, links)
  fx: FxType
  fxOn: boolean
  fxAmount: number // 0..1
  key: string | null // musical key, e.g. "A#m"
  keyLock: boolean // files: tempo changes keep the original pitch (YouTube always does)
  transpose: number // files: KEY SHIFT, semitones up or down without changing the tempo (-6..6)
  voxShift: number // files with AI stems: semitones of the vocal stem against the rest of the track (-6..6)
  loopIn: number | null // manual loop: start marked, waiting for the end
  cover: string | null // picture embedded in the file
  dubbing: boolean
  aiStems: 'off' | 'working' | 'ready' | 'error' // files, desktop app: stems separated by the Demucs model
  vox: 'off' | 'working' | 'ready' | 'error' // the AI vocal split into LEAD (the VOCAL pad) and BACKING
  voxProgress: number // 0..1 while the vocal is being split
  aiProgress: number // 0..1 while the separation runs
}

/** A tempo ratio kept near 1 by halving or doubling it: beats still fall together. */
function foldRate(rate: number): number {
  while (rate > 1.42) rate /= 2
  while (rate < 0.71) rate *= 2
  return rate
}

/** Told when a track leaves a deck for another: the echo and the AUX sends of that deck clean up after it. */
export const trackLeft = new Set<(deck: 'A' | 'B') => void>()
/** Set by midi.ts: a knob of a connected controller works this action, so the app does not move it by itself. */
export const knob = { held: (_action: string): boolean => false }

const YT_UNSTARTED = -1
const YT_ENDED = 0
const YT_PLAYING = 1
const YT_PAUSED = 2
const YT_CUED = 5

/**
 * One deck with three interchangeable sources:
 *  - local file: full Web Audio chain (EQ, filter, tempo, waveform, sample-accurate loops)
 *  - YouTube: official IFrame player (transport, volume, tempo; no access to raw audio)
 *  - Spotify: Web Playback SDK (transport and volume only)
 */
export class Deck extends Store<DeckState> implements SpotifyOwner {
  private readonly input: GainNode
  private stemsNode: AudioWorkletNode | null = null
  private pflSend: GainNode // post-effect, pre-fader tap to the headphone bus
  private fxUnit: FxUnit
  private throwCut!: GainNode
  private srcBus: GainNode // file playback enters here; routed straight on, or through the pitch shifter
  private pitchNode: AudioWorkletNode | null = null
  private voxNode: AudioWorkletNode | null = null // VOX: the vocal stem's own pitch shifter
  private voxNode2: AudioWorkletNode | null = null // VOX for BACKING, so both voices move together
  private voxLag: DelayNode[] = [] // the other AI stems wait as long as the vocal shifter delays the voice
  // The stem taps (AUX sends, stem headphones, meters, DUB AI) leave before the deck's pitch shifter, so
  // they get one of their own: all stems side by side in one node, shifted like the deck's sound.
  private tapShifter: AudioWorkletNode | null = null
  private tapShiftIn: ChannelMergerNode | null = null
  private tapDirect = {} as Record<Stem, GainNode>
  private tapShifted = {} as Record<Stem, GainNode>
  private liveKey: LiveChroma | null = null // notes of the YouTube clip as it plays
  private keyKnown = false // key came from memory: do not re-guess it
  private rewinding = false
  private tape: Tape // last seconds heard, for the rewind
  private live: LiveGrid | null = null // desktop app: BPM / beat grid measured from the YouTube sound
  private liveRate = 0 // envelope samples per second of that sound
  private wave: ClipWave // desktop app: waveform of the YouTube clip
  private ticks = 0
  private localDetail: Float32Array | null = null // fine waveform of the loaded file
  private scanGrid: LiveGrid | null = null // BPM / beat grid from the look-ahead scan, before the clip plays
  private scanAnchors: number[] = [] // beats found by the scan along the clip, in clip order
  private readonly eq: Record<EqBand, BiquadFilterNode>
  private readonly filterNode: BiquadFilterNode
  private readonly vol: GainNode
  private readonly xfade: GainNode

  private token = 0
  private metaCb: MetaCallback | null = null
  private bend = 1
  private taps: number[] = []
  private tapPositions: number[] = []
  private syncMaster: Deck | null = null
  private ytApplied = 1 // rate last sent to the YouTube player while sync drives it
  private ytSwitchedAt = 0
  private bpmTrusted = false // remembered, tapped or corrected by the user: analysis results leave it alone

  // local
  private buffer: AudioBuffer | null = null
  private src: AudioBufferSourceNode | null = null
  private extra: AudioBufferSourceNode[] = [] // the other AI stems, started together with src
  private stemBuffers: DeckStems | null = null
  private aiIn!: Record<AiPart | 'backing', GainNode> // where each AI stem source plugs in (LEAD in vocals)
  private aiOut!: Record<Stem, GainNode> // one level per stem pad
  // Each stem alone, as heard (pads applied), for the Plugin tab's AUX sends: from the AI stems when the
  // track has them, else from the filter splitter. Sends go through auxPost, which follows the fader.
  private tapAi!: Record<Stem, GainNode>
  private tapDsp!: Record<Stem, GainNode>
  /** Send level of each stem into each AUX (0..1): the Plugin tab sets them. */
  readonly auxSend: Record<Stem, GainNode>[] = []
  /** What this deck sends into each AUX, after its channel fader and the crossfader. */
  readonly auxPost: GainNode[] = []
  /**
   * JAM sources routed to this deck come in here: after the stem split, so they go through the deck's
   * EQ, filter, DUB/FX, THROW, fader, crossfader and headphone key, like the track (never through stems).
   */
  readonly liveIn: GainNode
  /** JAM AUX sends routed to this deck: they follow its fader and the crossfader, like its own sends. */
  readonly liveAux: GainNode[] = []
  private stemCueSend!: Record<Stem, GainNode>
  private stemMeter!: Record<Stem, AnalyserNode>
  private meterBuf = new Float32Array(1024)
  private tapNap!: Nap
  private tapsHeardAt = -Infinity
  /** Who else needs the stem taps now (the AUX sends): while nobody does, they sleep. */
  readonly tapUsers = new Set<() => boolean>()

  /** The stem taps are about to be used: they run from this moment. */
  openTaps(): void {
    this.tapNap.wake()
  }

  /** Reading a stem's level keeps the taps running. */
  private hearTaps(): void {
    this.tapsHeardAt = performance.now()
    if (this.tapNap.asleep) this.tapNap.wake()
  }

  /** An analyser on one stem as heard (pads applied, before the fader): what the AI dub pads listen to. */
  tapStem(stem: Stem, node: AudioNode): () => void {
    this.tapNap.add('outs', [this.stemTap[stem], node])
    return () => this.hearTaps()
  }

  /** How loud a stem is right now (0..1, about), for the desk's meters. */
  stemLevel(stem: Stem): number {
    const m = this.stemMeter?.[stem]
    if (!m) return 0
    this.hearTaps()
    m.getFloatTimeDomainData(this.meterBuf)
    let sum = 0
    for (let i = 0; i < this.meterBuf.length; i++) sum += this.meterBuf[i] * this.meterBuf[i]
    const rms = Math.sqrt(sum / this.meterBuf.length)
    // -48 dB … 0 dB on the meter
    return rms <= 0 ? 0 : Math.max(0, Math.min(1, 1 + (20 * Math.log10(rms)) / 48))
  }

  /** The desk's S key: that stem alone in the headphones (again: off). The public never hears it. */
  cueStem(stem: Stem | null): void {
    const next = stem && this.state.stemCue !== stem ? stem : null
    this.set({ stemCue: next })
    if (next) this.openTaps()
    for (const st of STEMS) this.stemCueSend[st].gain.setTargetAtTime(st === next ? 1 : 0, mixer.ctx.currentTime, 0.01)
  }

  private stemTap!: Record<Stem, GainNode>
  private fileId: string | null = null
  private anchorTime = 0
  private anchorOffset = 0

  // youtube
  private ytHost: HTMLElement | null = null
  private yt: any = null
  private ytReady = false
  private ytState = YT_UNSTARTED
  private ytWanted = ''
  private ytPending: number | null = null

  // spotify
  private spUri = ''
  private spStarted = false
  private spPos = 0
  private spPosAt = 0

  constructor(
    readonly side: 0 | 1,
    readonly name: string,
  ) {
    super({
      kind: 'none',
      title: '',
      artist: '',
      duration: 0,
      playing: false,
      loading: false,
      error: null,
      rate: 1,
      volume: 0.8,
      low: 0,
      mid: 0,
      high: 0,
      filter: 0,
      bpm: null,
      ref: null,
      anchor: null,
      barAt: null,
      syncOn: false,
      syncHeld: false,
      blocked: false,
      cue: 0,
      hotcues: Array(8).fill(null),
      loop: null,
      peaks: null,
      stems: { ...ALL_STEMS },
      stemVol: { ...FULL_LEVELS },
      processed: false,
      pfl: false,
      stemCue: null,
      gain: 0,
      lufs: null,
      fx: 'echo',
      fxOn: false,
      fxAmount: 0.5,
      key: null,
      keyLock: false,
      transpose: 0,
      voxShift: 0,
      loopIn: null,
      cover: null,
      dubbing: false,
      aiStems: 'off',
      aiProgress: 0,
      vox: 'off',
      voxProgress: 0,
    })
    this.wave = new ClipWave(name, (chunk, envRate, position, rate) => this.onScanChunk(chunk, envRate, position, rate))
    const ctx = mixer.ctx
    const band = (type: BiquadFilterType, freq: number): BiquadFilterNode => {
      const node = ctx.createBiquadFilter()
      node.type = type
      node.frequency.value = freq
      if (type === 'peaking') node.Q.value = 0.7
      return node
    }
    this.input = ctx.createGain()
    this.eq = { low: band('lowshelf', 250), mid: band('peaking', 1000), high: band('highshelf', 4000) }
    this.filterNode = ctx.createBiquadFilter()
    this.filterNode.type = 'allpass'
    this.vol = ctx.createGain()
    this.vol.gain.value = this.state.volume
    this.xfade = ctx.createGain()
    this.input.connect(this.eq.low)
    this.liveIn = ctx.createGain()
    this.liveIn.connect(this.eq.low)
    for (let aux = 0; aux < AUX_COUNT; aux++) this.liveAux.push(ctx.createGain())
    this.eq.low.connect(this.eq.mid)
    this.eq.mid.connect(this.eq.high)
    this.eq.high.connect(this.filterNode)
    this.srcBus = ctx.createGain()
    this.srcBus.connect(this.input)
    this.buildAiStems(ctx)
    void createPitchShifter(ctx)
      .then((node) => {
        this.pitchNode = node
        node.connect(this.input)
        this.routeSource()
      })
      .catch(() => undefined)
    void Promise.all([createPitchShifter(ctx), createPitchShifter(ctx)])
      .then(([lead, backing]) => {
        this.voxNode = lead
        this.voxNode2 = backing
        lead.connect(this.aiOut.vocal)
        backing.connect(this.aiOut.backing)
        this.routeVox()
      })
      .catch(() => undefined)
    this.fxUnit = new FxUnit(ctx)
    this.filterNode.connect(this.fxUnit.input)
    // The THROW cut sits after the echo sends: the music drops out of the mix, the echo still gets it.
    this.throwCut = ctx.createGain()
    this.fxUnit.output.connect(this.throwCut)
    this.throwCut.connect(this.vol)
    this.tape = new Tape(ctx, this.fxUnit.output)
    this.pflSend = ctx.createGain()
    this.pflSend.gain.value = 0
    this.fxUnit.output.connect(this.pflSend)
    this.pflSend.connect(mixer.cueBus)
    this.vol.connect(this.xfade)
    this.xfade.connect(mixer.masterGain)
    // The stem splitter loads asynchronously; until then the input feeds the EQ directly.
    void createStems(ctx)
      .then((node) => {
        this.stemsNode = node
        this.input.disconnect()
        this.input.connect(node)
        node.connect(this.eq.low, 0)
        DSP_STEMS.forEach((stem, k) => this.tapNap.add('feeds', [node, this.tapDsp[stem], k + 1]))
        this.pushStems()
      })
      .catch(() => undefined)
    mixer.register(this)
    // Loudness match switched on or off on the master: this deck's trim follows.
    mixer.subscribe(() => this.applyTrim())
    bpmStore.onResult((ref, bpm) => this.onAnalysed(ref, bpm))
    this.applyOutput()
    window.setInterval(() => this.tick(), 50)
  }

  // ───────────────────────── loading ─────────────────────────

  private unload(): void {
    this.held = false
    // A PLAY waiting for a new track survives the old one being cleared away (eject cancels it).
    const queued = this.wantPlay
    this.wantPlay = false
    queueMicrotask(() => {
      if (queued && this.state.loading) this.wantPlay = true
    })
    this.token++
    this.metaCb = null
    if (this.state.cover?.startsWith('blob:')) URL.revokeObjectURL(this.state.cover)
    this.wave.close()
    this.stopSource()
    this.buffer = null
    this.reversed = null
    this.stemBuffers = null
    this.fileId = null
    this.localDetail = null
    this.anchorOffset = 0
    if (this.yt && this.ytReady) {
      try {
        this.yt.stopVideo()
      } catch {
        /* player already gone */
      }
    }
    this.ytPending = null
    if (spotify.owner === this) {
      spotify.player?.pause().catch(() => undefined)
      spotify.owner = null
    }
    this.spStarted = false
    this.spPos = 0
    this.bend = 1
    this.taps = []
    this.tapPositions = []
    this.releaseFollowers()
    this.syncMaster = null
    const clean = settings.get()
    if (this.state.kind !== 'none') this.cleanChannel()
    this.bpmTrusted = false
    this.set({
      kind: 'none',
      title: '',
      artist: '',
      duration: 0,
      playing: false,
      loading: false,
      error: null,
      rate: clean.cleanTempo ? 1 : this.state.rate,
      bpm: null,
      key: null,
      transpose: clean.cleanTempo ? 0 : this.state.transpose,
      voxShift: clean.cleanTempo ? 0 : this.state.voxShift,
      loopIn: null,
      cover: null,
      ref: null,
      anchor: null,
      barAt: null,
      syncOn: false,
      syncHeld: false,
      blocked: false,
      cue: 0,
      hotcues: Array(8).fill(null),
      loop: null,
      peaks: null,
      stems: clean.cleanStems ? { ...ALL_STEMS } : this.state.stems,
      stemVol: clean.cleanStems ? { ...FULL_LEVELS } : this.state.stemVol,
      aiStems: 'off',
      aiProgress: 0,
      vox: 'off',
      voxProgress: 0,
      lufs: null,
    })
    this.pushStems()
    this.routeSource()
    this.routeVox()
    this.applyTrim()
  }

  /** What the last track had on this channel goes back to normal, as set in Settings → Decks. */
  private cleanChannel(): void {
    const { cleanStems, cleanFx, cleanEq, cleanGain } = settings.get()
    const mine = (id: string): boolean => !knob.held('deck' + this.name + '.' + id)
    if (cleanStems && this.state.stemCue) this.cueStem(null)
    if (cleanFx && this.state.fxOn) {
      this.set({ fxOn: false })
      this.pushFx()
    }
    if (cleanEq) {
      for (const band of ['low', 'mid', 'high'] as const) if (this.state[band] && mine(band)) this.setEq(band, 0)
      if (this.state.filter && mine('filter')) this.setFilter(0)
    }
    if (cleanGain && this.state.gain && mine('gain')) this.setGain(0)
    trackLeft.forEach((tell) => tell(this.name as 'A' | 'B'))
  }

  private fail(token: number, e: unknown): void {
    if (token !== this.token) return
    this.set({ loading: false, error: e instanceof Error ? e.message : String(e) })
  }

  /** Take the track off the deck. Only while stopped, so a playing track is never cut by accident. */
  eject(): void {
    if (this.state.playing || this.state.kind === 'none') return
    this.followNext = null
    this.unload()
    this.wantPlay = false
  }

  async loadFile(file: File): Promise<void> {
    this.unload()
    const token = this.token
    this.set({ kind: 'local', title: file.name.replace(/\.[^.]+$/, ''), loading: true })
    try {
      const bytes = await file.arrayBuffer()
      const fingerprint = crypto.subtle.digest('SHA-1', bytes) // copies the bytes now: decoding detaches them
      const cover = coverOf(bytes)
      const buffer = await mixer.ctx.decodeAudioData(bytes)
      if (token !== this.token) {
        if (cover) URL.revokeObjectURL(cover)
        return
      }
      this.set({ cover })
      // No picture in the file: the album's cover from the online catalogue, if it knows the track.
      if (!cover) this.findCoverOnline(token)
      void detectKey(buffer).then((key) => {
        if (token === this.token) this.set({ key })
      })
      // Measured in a worker: nothing on screen or on the other deck stops while a track loads.
      const { look, rest } = await measureTrack(buffer)
      if (token !== this.token) return
      this.buffer = buffer
      this.localDetail = look.detail
      this.set({ loading: false, duration: buffer.duration, peaks: look.peaks, bpm: look.bpm, anchor: look.anchor, barAt: look.barAt })
      // Loudness, a moment later so the deck is ready first; the match fades in. With it, the track
      // backwards: made now, so the first scratch back answers at once.
      void rest.then(async ({ lufs, reversed }) => {
        if (token !== this.token) return
        this.set({ lufs })
        this.applyTrim()
        if (!reversed) return
        const back = await toBuffer(reversed, buffer.sampleRate)
        if (token === this.token) this.reversed ??= back
      })
      void this.loadAiStems(token, fingerprint).finally(() => this.autoLyrics(token, fingerprint))
    } catch {
      this.fail(token, new Error('Audio format not supported'))
    }
  }

  /** React hands us the element that will contain this deck's YouTube iframe. */
  attachHost(el: HTMLElement | null): void {
    if (el) this.ytHost = el
  }

  async loadYouTube(videoId: string, onMeta?: MetaCallback, known?: { title: string; artist: string }): Promise<void> {
    this.unload()
    const token = this.token
    this.metaCb = onMeta ?? null
    this.set({
      kind: 'youtube',
      title: known?.title || 'YouTube ' + videoId,
      artist: known?.artist || '',
      loading: true,
      cover: 'https://i.ytimg.com/vi/' + encodeURIComponent(videoId) + '/hqdefault.jpg', // the clip's thumbnail
    })
    this.recall('youtube:' + videoId)
    if (desktop) {
      this.wave.open('youtube:' + videoId, videoId)
      this.set({ peaks: this.wave.peaks() })
    }
    if (known?.title) this.lookupBpm()
    try {
      const YT = desktop ? null : await loadYT()
      if (token !== this.token) return
      this.ytWanted = videoId
      if (this.yt) {
        if (this.ytReady) this.yt.cueVideoById(videoId)
        return // not ready yet: onReady cues ytWanted
      }
      if (!this.ytHost) throw new Error('YouTube player unavailable')
      const el = document.createElement('div')
      this.ytHost.appendChild(el)
      const events = {
        onReady: () => this.onYtReady(),
        onStateChange: (e: any) => this.onYtState(e.data),
        onError: (e: any) => this.onYtError(e.data),
        // YouTube snaps tempo to 0.05 steps: show the rate it actually applied.
        onPlaybackRateChange: (e: any) => {
          if (this.state.kind === 'youtube' && !this.state.syncOn && !this.state.syncHeld && this.bend === 1 && e.data !== this.state.rate) {
            this.set({ rate: e.data })
          }
        },
      }
      if (desktop) {
        // Desktop app: the player sits in its own muted page and its sound comes back as a stream.
        this.yt = new RemotePlayer(el, this.name, events, (stream) => {
          const source = mixer.ctx.createMediaStreamSource(stream)
          source.connect(this.input)
          this.liveKey = new LiveChroma(mixer.ctx, source)
          this.set({ processed: true })
          void tapEnvelope(mixer.ctx, stream, (chunk) => this.onLiveChunk(chunk)).then((tap) => {
            this.liveRate = tap.rate
            this.live = new LiveGrid(tap.rate)
          })
        })
      } else {
        this.yt = new YT.Player(el, {
          width: '100%',
          height: '100%',
          videoId,
          playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, origin: location.origin },
          events,
        })
      }
    } catch (e) {
      this.fail(token, e)
    }
  }

  async loadSpotify(trackId: string, onMeta?: MetaCallback): Promise<void> {
    this.unload()
    const token = this.token
    this.metaCb = onMeta ?? null
    this.set({ kind: 'spotify', title: 'Spotify', loading: true })
    this.recall('spotify:' + trackId)
    try {
      await spotify.getToken()
      await spotify.ensurePlayer()
      const track = await spotify.api('GET', '/tracks/' + trackId)
      if (token !== this.token) return
      const title: string = track.name
      const artist: string = (track.artists || []).map((a: any) => a.name).join(', ')
      this.spUri = 'spotify:track:' + trackId
      const art = (track.album?.images ?? []).find((i: any) => i?.url)?.url ?? null // biggest first
      this.set({ loading: false, title, artist, duration: track.duration_ms / 1000, cover: art })
      this.metaCb?.(title, artist)
      if (this.state.ref && !this.state.bpm) bpmStore.lookup(this.state.ref, `${artist} - ${title}`, artist)
    } catch (e) {
      this.fail(token, e)
    }
  }

  /** Looks the track up by its title and artist (a moment later, once the library has named it). */
  private findCoverOnline(token: number): void {
    window.setTimeout(() => {
      if (token !== this.token || this.state.cover) return
      void findCover(this.state.title, this.state.artist).then((url) => {
        if (url && token === this.token && !this.state.cover) this.set({ cover: url })
      })
    }, 600)
  }

  // ───────────────────────── youtube events ─────────────────────────

  private onYtReady(): void {
    this.ytReady = true
    if (this.state.kind !== 'youtube') {
      this.yt.stopVideo()
      return
    }
    if (this.yt.getVideoData?.()?.video_id !== this.ytWanted) this.yt.cueVideoById(this.ytWanted)
    this.applyOutput()
    this.ytMeta()
    this.set({ loading: false })
  }

  private onYtState(state: number): void {
    this.ytState = state
    if (this.state.kind !== 'youtube') return
    if (state === YT_PLAYING) {
      this.pushRate()
      this.applyOutput()
      this.ytMeta()
      this.set({ playing: true, loading: false })
    } else if (state === YT_PAUSED || state === YT_ENDED) {
      this.set({ playing: false })
    } else if (state === YT_CUED) {
      this.ytMeta()
      this.set({ playing: false, loading: false })
    }
  }

  private onYtError(code: number): void {
    if (this.state.kind !== 'youtube') return
    const blocked = code === 101 || code === 150
    this.set({
      loading: false,
      playing: false,
      blocked,
      error: blocked ? 'The owner of this video blocked playback outside youtube.com.' : 'YouTube error (' + code + ')',
    })
  }

  private ytMeta(): void {
    const duration: number = this.yt.getDuration?.() || 0
    const data = this.yt.getVideoData?.() || {}
    const patch: Partial<DeckState> = {}
    if (duration && duration !== this.state.duration) {
      patch.duration = duration
      if (this.state.kind === 'youtube') this.wave.setDuration(duration)
    }
    if (data.title && data.title !== this.state.title) {
      patch.title = data.title
      patch.artist = data.author || ''
      this.metaCb?.(data.title, data.author || '')
    }
    if (Object.keys(patch).length) this.set(patch)
    if (patch.title) this.lookupBpm()
  }

  // ───────────────────────── spotify events ─────────────────────────

  onSpotifyState(s: any): void {
    if (!s || this.state.kind !== 'spotify') return
    this.spPos = s.position / 1000
    this.spPosAt = performance.now()
    this.set({ playing: !s.paused })
  }

  /** Another deck (or logout) took the single Spotify stream. */
  spotifyReleased(): void {
    this.spPos = this.getPosition()
    this.spStarted = false
    this.set({ playing: false })
  }

  // ───────────────────────── transport ─────────────────────────

  getPosition(): number {
    const s = this.state
    switch (s.kind) {
      case 'local': {
        if (this.scratchState) return this.scratchHand()
        if (!this.src) return this.anchorOffset
        let pos = this.anchorOffset + (mixer.ctx.currentTime - this.anchorTime) * s.rate * this.bend
        if (s.loop && pos >= s.loop.out) pos = s.loop.in + ((pos - s.loop.in) % (s.loop.out - s.loop.in))
        return Math.min(pos, s.duration)
      }
      case 'youtube':
        if (this.ytPending !== null) return this.ytPending
        if (!this.ytReady) return 0
        // Through the desktop capture the sound is heard slightly after the player's own clock.
        return Math.max(
          0,
          (this.yt.getCurrentTime?.() || 0) - (this.state.processed && this.state.playing ? CAPTURE_LATENCY * this.state.rate : 0),
        )
      case 'spotify': {
        if (!this.spStarted || !s.playing) return this.spPos
        return Math.min(this.spPos + (performance.now() - this.spPosAt) / 1000, s.duration)
      }
      default:
        return 0
    }
  }

  private gates: GainNode[] = [] // one after each source, for the hand-over from the original sound to the stems
  private leaving: AudioBufferSourceNode[] = [] // the original sound, fading out under the stems

  /**
   * `swapAt`: the sources come in then, faded up over what is already sounding (see takeStems).
   * `at`: a start held for the JAM, on that moment exactly (see launch).
   */
  private startSource(offset: number, swapAt?: number, at = 0): void {
    if (!this.buffer) return
    const ctx = mixer.ctx
    const loop = this.state.loop
    const make = (buffer: AudioBuffer, to: AudioNode): AudioBufferSourceNode => {
      const n = ctx.createBufferSource()
      n.buffer = buffer
      n.playbackRate.value = this.state.rate * this.bend
      if (loop) {
        n.loop = true
        n.loopStart = loop.in
        n.loopEnd = loop.out
      }
      const gate = ctx.createGain()
      if (swapAt !== undefined) {
        gate.gain.value = 0
        gate.gain.setValueAtTime(0, swapAt)
        gate.gain.linearRampToValueAtTime(1, swapAt + STEM_SWAP)
      }
      n.connect(gate).connect(to)
      this.gates.push(gate)
      return n
    }
    this.gates = []
    const stems = this.stemBuffers
    // With the voice split, the VOCAL pad plays the lead singer and BACKING the rest of the voices.
    const node = stems ? make(stems.lead ?? stems.vocals, this.aiIn.vocals) : make(this.buffer, this.srcBus)
    this.extra = stems ? AI_PARTS.slice(1).map((part) => make(stems[part], this.aiIn[part])) : []
    if (stems?.lead && stems.backing) this.extra.push(make(stems.backing, this.aiIn.backing))
    // A start a few ms ahead is kept exactly, so the position stays true to the sample (the hand-over to
    // the stems counts on it); several sources also share it, which keeps them locked.
    const when = swapAt ?? Math.max(at, ctx.currentTime + (stems ? 0.01 : 0.006))
    node.onended = () => {
      if (this.src !== node) return
      this.src = null
      this.anchorOffset = 0
      this.set({ playing: false })
    }
    node.start(when, offset)
    for (const n of this.extra) n.start(when, offset)
    this.src = node
    this.anchorTime = when
    this.anchorOffset = offset
  }

  private stopSource(): void {
    for (const n of this.leaving) n.stop()
    this.leaving = []
    const node = this.src
    if (!node) return
    this.src = null
    node.onended = null
    try {
      node.stop()
    } catch {
      /* never started */
    }
    node.disconnect()
    for (const n of this.extra) {
      try {
        n.stop()
      } catch {
        /* never started */
      }
      n.disconnect()
    }
    this.extra = []
    for (const g of this.gates) g.disconnect()
    this.gates = []
  }

  /**
   * The stems of the loaded file are ready. Under a playing track they take over from the original
   * sound on the same sample position, the two crossing over: no gap, no jump, no change of level.
   */
  private takeStems(token: number, buffers: DeckStems): void {
    if (token !== this.token) return
    // Stems already playing (the voice split arrives): only the sources change, the AUX taps stay on them.
    const already = this.stemBuffers !== null
    // A hand on the record or a rewind is playing the original: the stems wait for it to finish. The same
    // for a start on the one that is set but not sounding yet (launch).
    if (this.scratchState || this.rewinding || (this.src && this.anchorTime > mixer.ctx.currentTime)) {
      window.setTimeout(() => this.takeStems(token, buffers), 150)
      return
    }
    this.stemBuffers = buffers
    const ctx = mixer.ctx
    const now = ctx.currentTime
    const at = now + 0.05
    let pos = this.getPosition() + 0.05 * this.state.rate * this.bend
    const loop = this.state.loop
    if (loop && pos >= loop.out) pos = loop.in + ((pos - loop.in) % (loop.out - loop.in))
    if (!this.src || pos > this.state.duration - 0.25) {
      this.set({ aiStems: 'ready', aiProgress: 1 })
      this.pushStems()
      if (!already) void this.loadVox(token)
      return
    }
    const old = this.sources
    for (const g of this.gates) {
      g.gain.setValueAtTime(1, at)
      g.gain.linearRampToValueAtTime(0, at + STEM_SWAP)
    }
    for (const n of old) {
      n.onended = () => n.disconnect()
      n.stop(at + STEM_SWAP)
    }
    this.src = null
    this.extra = []
    // The pads' levels sit on the stems before they sound; the AUX taps cross over with them.
    for (const stem of STEMS) {
      const level = this.state.stems[stem] ? this.state.stemVol[stem] : 0
      this.aiOut[stem].gain.cancelScheduledValues(now)
      this.aiOut[stem].gain.setValueAtTime(level, now)
      if (already) continue
      for (const [tap, from, to] of [[this.tapAi[stem], 0, 1], [this.tapDsp[stem], 1, 0]] as const) {
        tap.gain.cancelScheduledValues(now)
        tap.gain.setValueAtTime(from, at)
        tap.gain.linearRampToValueAtTime(to, at + STEM_SWAP)
      }
    }
    this.startSource(pos, at)
    this.leaving = old
    this.set({ aiStems: 'ready', aiProgress: 1 })
    if (!already) void this.loadVox(token)
    // The filter-based splitter lets everything through once the original has left.
    window.setTimeout(
      () => {
        if (token !== this.token) return
        this.leaving = []
        this.pushStems()
      },
      (at - now + STEM_SWAP) * 1000 + 30,
    )
  }

  private get sources(): AudioBufferSourceNode[] {
    return this.src ? [this.src, ...this.extra] : []
  }

  /**
   * The loaded file's audio, for cutting a piece out of it (the drop maker): one AI stem (vocals,
   * drums, bass, other) once they are ready, or the whole track. Null for streams or an empty deck.
   */
  clipSource(part: ClipPart = 'full'): AudioBuffer | null {
    if (this.state.kind !== 'local' || !this.buffer) return null
    if (part === 'full' || !this.stemBuffers) return this.buffer
    return this.stemBuffers[part] ?? null
  }

  /** This deck's sound after its fader and the crossfader: what the rack's echo throws take. */
  get sendTap(): AudioNode {
    return this.xfade
  }

  /**
   * The next beat of this track: real seconds until it, and one beat's length in real seconds.
   * Null while the tempo or the beat grid is unknown, or the deck is stopped.
   */
  nextBeat(): { wait: number; beat: number } | null {
    const s = this.state
    if (!s.bpm || s.anchor === null || !s.playing) return null
    const beat = 60 / s.bpm // in track seconds
    const since = (this.getPosition() - s.anchor) / beat
    const wait = ((Math.ceil(since) - since) * beat) / (s.rate || 1)
    return { wait: wait < 0.02 ? wait + beat / (s.rate || 1) : wait, beat: beat / (s.rate || 1) }
  }

  /** Seconds (as heard) to the head of the next bar, and one beat's length; null with no grid or stopped. */
  nextBar(): { wait: number; beat: number } | null {
    const s = this.state
    if (!s.bpm || s.anchor === null || !s.playing) return null
    const beat = 60 / s.bpm
    const bar = 4 * beat
    const one = s.barAt ?? s.anchor
    const since = (this.getPosition() - one) / bar
    const rate = s.rate || 1
    const wait = ((Math.ceil(since) - since) * bar) / rate
    return { wait: wait < 0.05 ? wait + bar / rate : wait, beat: beat / rate }
  }

  /** THROW to the bar: the music out of the mix (the echo sends still get it), or back in. */
  throwMute(out: boolean, at = mixer.ctx.currentTime): void {
    const g = this.throwCut.gain
    g.cancelScheduledValues(at)
    g.setTargetAtTime(out ? 0 : 1, at, out ? 0.004 : 0.003)
  }

  /** Freeze the current position as the new time anchor (before any tempo/loop change). */
  private reanchor(): void {
    if (!this.src) return
    this.anchorOffset = this.getPosition()
    this.anchorTime = mixer.ctx.currentTime
  }

  /** PLAY pressed while a track is still loading: it starts by itself as soon as it is ready. */
  private wantPlay = false

  /** A PLAY is waiting: for the track to finish loading, or for the JAM to bring it in on the one. */
  get playQueued(): boolean {
    return this.wantPlay || this.held
  }

  /** The JAM clock's say on a PLAY pressed by the DJ: true = it holds the start and calls `launch` itself. */
  onPress: (() => boolean) | null = null
  private held = false

  /** PLAY is held for the JAM's next one. */
  get isHeld(): boolean {
    return this.held
  }

  /** CUE held: a listen, not the track coming in. */
  get previewing(): boolean {
    return !!this.cueHold?.previewing
  }

  private letGo(): void {
    if (!this.held) return
    this.held = false
    this.set({})
  }

  /** PLAY as pressed by the DJ: now, or on the one with the JAM when it is running (AUTO FILL). */
  private press(): void {
    const s = this.state
    if (!s.loading && !s.playing && s.kind !== 'none' && this.onPress?.()) {
      mixer.resume()
      this.held = true
      this.set({})
    } else this.play()
  }

  /**
   * Seconds between starting the stopped file here and hearing the next one of a bar; null if it cannot
   * be told to the sample (no grid, or a stream). A position just past the one counts as on it.
   */
  toOne(): number | null {
    const s = this.state
    if (s.kind !== 'local' || !this.buffer || !s.bpm || s.anchor === null) return null
    const bar = 240 / s.bpm
    const since = (this.getPosition() - (s.barAt ?? s.anchor)) / bar
    return ((Math.ceil(since - 0.03) - since) * bar) / (s.rate || 1) + this.shiftLag
  }

  /** The held PLAY starts at `when` (AudioContext time). */
  launch(when: number): void {
    this.held = false
    if (this.state.kind !== 'local' || this.src || !this.buffer) return
    this.startSource(this.anchorOffset, undefined, when)
    this.set({ playing: true })
  }

  /**
   * A new track is on its way (the library is fetching it): the deck shows it is loading from this
   * moment, so a PLAY pressed now waits for the new track instead of starting the old one.
   */
  /** `follow`: what the DJ answered about a deck on air in SYNC with this one (undefined: as in the settings). */
  prepare(title: string, follow?: boolean): void {
    this.followNext = follow ?? null
    if (this.state.playing) return
    this.wantPlay = false
    this.set({ loading: true, title, artist: '', error: null })
  }

  protected set(patch: Partial<DeckState>): void {
    const wasLoading = this.state.loading
    super.set(patch)
    if (patch.error) this.wantPlay = false
    if (wasLoading && !this.state.loading && this.wantPlay) {
      this.wantPlay = false
      queueMicrotask(() => this.press())
    }
  }

  play(): void {
    this.held = false
    const s = this.state
    if (s.loading) {
      this.wantPlay = true
      this.set({}) // let the screen and the phone show the waiting PLAY
      return
    }
    if (s.kind === 'none') return
    mixer.resume()
    if (s.kind === 'youtube' && !s.playing) this.useScanAnchor() // grid for where playback starts
    if (s.kind === 'local') {
      if (this.src || !this.buffer) return
      this.startSource(this.anchorOffset)
      this.set({ playing: true })
      this.syncJump()
    } else if (s.kind === 'youtube') {
      if (!this.ytReady) return
      if (this.ytPending !== null) {
        this.yt.seekTo(this.ytPending, true)
        this.ytPending = null
      }
      this.yt.playVideo()
    } else {
      void this.playSpotify()
    }
  }

  private async playSpotify(): Promise<void> {
    try {
      if (this.spStarted && spotify.owner === this) {
        await spotify.player.resume()
        return
      }
      if (spotify.owner && spotify.owner !== this) spotify.owner.spotifyReleased()
      spotify.owner = this
      await spotify.ensurePlayer() // the player may have gone (sleep, network): back first
      await spotify.player.activateElement?.()
      const body = { uris: [this.spUri], position_ms: Math.round(this.spPos * 1000) }
      try {
        await spotify.api('PUT', '/me/player/play?device_id=' + spotify.deviceId, body)
      } catch (e) {
        // A player that has just started is not always known to Spotify yet ("Device not found"):
        // make it the active device, then play again.
        if (!/not found|404|no active device/i.test((e as Error).message)) throw e
        await spotify.api('PUT', '/me/player', { device_ids: [spotify.deviceId], play: false })
        await new Promise((r) => window.setTimeout(r, 600))
        await spotify.api('PUT', '/me/player/play?device_id=' + spotify.deviceId, body)
      }
      this.spStarted = true
      this.spPosAt = performance.now()
      this.applyOutput()
    } catch (e) {
      const m = (e as Error).message
      this.set({
        playing: false,
        error: /premium/i.test(m) ? 'Spotify only plays on the decks with a Premium account.' : "Spotify didn't start the track: " + m,
      })
    }
  }

  pause(): void {
    this.letGo()
    if (this.scratchState) this.scratchEnd() // let go of the record first, then stop it
    const s = this.state
    if (s.kind === 'local') {
      if (!this.src) return
      const pos = Math.max(0, this.getPosition()) // a start still a moment ahead reads before the top
      this.stopSource()
      this.anchorOffset = pos
      this.set({ playing: false })
    } else if (s.kind === 'youtube') {
      if (this.ytReady) this.yt.pauseVideo()
    } else if (s.kind === 'spotify') {
      if (this.spStarted && spotify.owner === this) spotify.player.pause().catch(() => undefined)
    }
  }

  toggle(): void {
    // Pressed again while the PLAY is still waiting for the track: never mind.
    if (this.state.loading && this.wantPlay) {
      this.wantPlay = false
      this.set({})
      return
    }
    if (this.state.playing || this.held) this.pause()
    else this.press()
  }

  seek(time: number, keepLoop = false): void {
    const s = this.state
    if (s.kind === 'none') return
    const t = s.duration > 0 ? clamp(time, 0, Math.max(0, s.duration - 0.05)) : Math.max(0, time)
    if (s.loop && !keepLoop && (t < s.loop.in || t >= s.loop.out)) this.set({ loop: null })
    if (s.kind === 'local') {
      if (this.src) {
        this.stopSource()
        this.startSource(t)
      } else {
        this.anchorOffset = t
      }
    } else if (s.kind === 'youtube') {
      // Seeking a cued (never started) video would start playback, so defer it.
      if (!this.ytReady || this.ytState === YT_CUED || this.ytState === YT_UNSTARTED) this.ytPending = t
      else this.yt.seekTo(t, true)
    } else {
      this.spPos = t
      this.spPosAt = performance.now()
      if (this.spStarted && spotify.owner === this) spotify.player.seek(Math.round(t * 1000)).catch(() => undefined)
    }
  }

  /** CUE: while playing, jump back to the cue point and stop; while stopped, set the cue point here. */
  cue(): void {
    const s = this.state
    if (s.kind === 'none') return
    if (s.playing) {
      this.pause()
      this.seek(s.cue)
    } else {
      const cue = this.getPosition()
      this.set({ cue })
      // DJs cue on a beat: for a track with no grid yet, that is our best beat reference.
      if (s.anchor === null && s.ref) this.setAnchor(cue)
    }
  }

  /**
   * Cue point picked on the waveform. Stopped: the track moves there too, ready to play from it.
   * Playing: only the cue point moves (CUE then jumps back to it). The head of a bar pulls a little.
   */
  cueAt(t: number): void {
    const s = this.state
    if (s.kind === 'none') return
    const cue = this.magnet(Math.max(0, Math.min(s.duration || t, t)))
    this.set({ cue })
    if (!s.playing) this.seek(cue)
    if (s.anchor === null && s.ref) this.setAnchor(cue)
  }

  private cueHold: { timer: number; previewing: boolean } | null = null

  /**
   * CUE pressed on screen. Playing: back to the cue and stop. Stopped: the cue moves here and, held
   * a moment, the track plays from it until let go (cue preview, as on a CDJ).
   */
  cueDown(): void {
    this.letGo()
    const s = this.state
    if (s.kind === 'none') return
    if (s.playing) {
      this.cue()
      return
    }
    this.cue()
    const hold = { timer: 0, previewing: false }
    hold.timer = window.setTimeout(() => {
      hold.previewing = true
      this.play()
    }, 180)
    this.cueHold = hold
  }

  /** CUE let go: a preview stops and returns to the cue point. */
  cueUp(): void {
    const hold = this.cueHold
    if (!hold) return
    this.cueHold = null
    window.clearTimeout(hold.timer)
    if (hold.previewing) {
      this.pause()
      this.seek(this.state.cue)
    }
  }

  /** Stopped exactly on the cue point (the CUE button lights). */
  get atCue(): boolean {
    const s = this.state
    return s.kind !== 'none' && !s.playing && Math.abs(this.getPosition() - s.cue) < 0.05
  }

  hotcue(index: number): void {
    const s = this.state
    if (s.kind === 'none') return
    const at = s.hotcues[index]
    if (at === null || at === undefined) {
      const hotcues = s.hotcues.slice()
      hotcues[index] = this.getPosition()
      this.set({ hotcues })
    } else {
      this.seek(at)
    }
  }

  clearHotcue(index: number): void {
    const hotcues = this.state.hotcues.slice()
    hotcues[index] = null
    this.set({ hotcues })
  }

  toggleLoop(beats: number): void {
    const s = this.state
    if (s.kind === 'none') return
    if (s.loop) {
      const same = s.loop.beats === beats
      this.exitLoop()
      if (same) return
    }
    if (!s.bpm) {
      this.set({ error: 'No BPM: tap the tempo with TAP' })
      return
    }
    const start = this.getPosition()
    this.setLoop(start, start + (beats * 60) / s.bpm, beats)
  }

  private exitLoop(): void {
    this.reanchor() // position is wrapped while the loop is still set
    for (const n of this.sources) n.loop = false
    this.set({ loop: null, loopIn: null })
  }

  private setLoop(start: number, end: number, beats: number): void {
    if (end > this.state.duration || end - start < 0.02) return
    this.reanchor()
    for (const n of this.sources) {
      n.loopStart = start
      n.loopEnd = end
      n.loop = true
    }
    this.set({ loop: { in: start, out: end, beats }, loopIn: null, error: null })
  }

  /** Loops a stretch of the track (a line of the lyrics) and goes to its start when the music is outside it. */
  loopRange(start: number, end: number): void {
    const s = this.state
    if (s.kind === 'none') return
    const beats = s.bpm ? Math.round((((end - start) * s.bpm) / 60) * 100) / 100 : 0
    this.setLoop(start, end, beats)
    const at = this.getPosition()
    if (this.state.loop?.in === start && (at < start || at >= end)) this.seek(start)
  }

  /** Lets go of the running loop. */
  loopOff(): void {
    if (this.state.loop) this.exitLoop()
  }

  /** Manual loop, first press: mark where it begins. */
  loopIn(): void {
    if (this.state.kind === 'none') return
    if (this.state.loop) this.exitLoop()
    this.set({ loopIn: this.getPosition() })
  }

  /** Manual loop, second press: close it here and start looping. Pressed during a loop: leave it. */
  loopOut(): void {
    const s = this.state
    if (s.loop) {
      this.exitLoop()
      return
    }
    if (s.loopIn === null) return
    const out = this.getPosition()
    const beats = s.bpm ? Math.round((((out - s.loopIn) * s.bpm) / 60) * 100) / 100 : 0
    this.setLoop(s.loopIn, out, beats)
  }

  /** A message on the deck (e.g. the library saying a track is not ready); cleared by the next load. */
  notice(error: string): void {
    this.set({ error })
  }

  /** Sets the running loop to this many beats, keeping where it begins (no loop running: nothing). */
  resizeLoop(beats: number): void {
    const s = this.state
    if (!s.loop || !s.bpm) return
    this.setLoop(s.loop.in, s.loop.in + (beats * 60) / s.bpm, beats)
  }

  /** Halve or double the running loop, keeping where it begins. */
  loopScale(factor: number): void {
    const loop = this.state.loop
    if (!loop) return
    this.setLoop(loop.in, loop.in + (loop.out - loop.in) * factor, Math.round(loop.beats * factor * 100) / 100)
  }

  // ───────────────────────── reggae moves ─────────────────────────

  /** Dub throw: held, the music is fed into a long echo; let go, the echo rings out on its own. */
  dub(held: boolean): void {
    const s = this.state
    this.set({ dubbing: held && this.canFx })
    this.fxUnit.dub(held && this.canFx, s.bpm ? 60 / (s.bpm * s.rate) : null)
  }

  /** PANIC: DUB let go, the FX slot off, a THROW cut undone, and every tail of the deck thrown away. */
  panic(): void {
    this.letGo()
    if (this.state.dubbing) this.dub(false)
    this.throwMute(false)
    this.set({ dubbing: false, fxOn: false })
    this.fxUnit.flush()
    this.pushFx()
  }

  /** The DUB button itself: works while held, or toggles on each press, as set in dubSettings. */
  dubPress(down: boolean): void {
    if (dubSettings.get().mode === 'latch') {
      if (down) this.dub(!this.state.dubbing)
    } else this.dub(down)
  }

  /**
   * Pull up: the music the crowd just heard runs backwards, faster and faster, and drops out,
   * like a record pulled back by hand. How it sounds and what happens after are set in rewindSettings.
   */
  rewind(): void {
    const s = this.state
    if (s.kind === 'none' || this.rewinding) return
    const cfg = rewindSettings.get()
    this.rewinding = true
    if (s.syncOn) this.syncOff()
    const wasPlaying = s.playing
    const heard = wasPlaying ? this.tape.last(cfg.tape) : Promise.resolve([new Float32Array(0)])
    if (cfg.shout) void sampler.shout(cfg.shout)
    this.pause()
    const stoppedAt = this.getPosition()
    void heard.then(([left, right]) => {
      const ctx = mixer.ctx
      const length = left.length
      const now = ctx.currentTime
      const end = now + cfg.duration
      if (length > ctx.sampleRate * 0.2) {
        const back = ctx.createBuffer(2, length, ctx.sampleRate)
        const l = back.getChannelData(0)
        const r = back.getChannelData(1)
        for (let i = 0; i < length; i++) {
          l[i] = left[length - 1 - i]
          r[i] = (right ?? left)[length - 1 - i]
        }
        const spin = ctx.createBufferSource()
        spin.buffer = back
        spin.playbackRate.setValueAtTime(cfg.startSpeed, now)
        spin.playbackRate.exponentialRampToValueAtTime(cfg.endSpeed, now + cfg.duration * 0.85)
        const tone = ctx.createBiquadFilter()
        tone.type = 'lowpass'
        tone.frequency.setValueAtTime(20000, now)
        tone.frequency.exponentialRampToValueAtTime(20000 * Math.pow(500 / 20000, cfg.muffle), end)
        const fade = ctx.createGain()
        fade.gain.setValueAtTime(1, now)
        fade.gain.setValueAtTime(1, now + cfg.duration * cfg.fadeAt)
        fade.gain.linearRampToValueAtTime(0, end)
        spin.connect(tone)
        tone.connect(fade)
        fade.connect(this.vol) // through the channel fader and crossfader, like the music itself
        spin.start(now)
        spin.stop(end + 0.05)
      }
      if (cfg.after === 'stay') this.seek(stoppedAt, false)
      else this.seek(this.state.cue, false)
      if (cfg.after === 'drop' && wasPlaying) {
        // The track comes back in from the cue the moment the rewind ends.
        window.setTimeout(() => {
          this.rewinding = false
          if (this.state.kind !== 'none' && !this.state.playing) this.play()
        }, cfg.duration * 1000)
      } else this.rewinding = false
    })
  }

  // ───────────────────────── tempo ─────────────────────────

  get canPitch(): boolean {
    return this.state.kind === 'local' || this.state.kind === 'youtube'
  }

  private pushRate(): void {
    const rate = this.state.rate * this.bend
    for (const n of this.sources) n.playbackRate.value = rate
    // Key lock: the file plays faster/slower, the shifter brings the pitch back. KEY SHIFT moves it on top.
    const ratio = (this.state.keyLock ? 1 / rate : 1) * 2 ** (this.state.transpose / 12)
    if (this.pitchNode) setPitch(this.pitchNode, ratio)
    if (this.tapShifter) setPitch(this.tapShifter, ratio)
    // While sync is on, syncStep() drives the YouTube rate itself (it alternates between 5% steps).
    if (this.state.kind === 'youtube' && this.ytReady && !this.state.syncOn && !this.state.syncHeld) this.yt.setPlaybackRate(rate)
  }

  /** Manual tempo change (pitch fader, MIDI): takes the deck out of sync. */
  setRate(rate: number): void {
    if (!this.canPitch) return
    if (this.state.syncOn) this.syncOff()
    this.reanchor()
    this.set({ rate: clamp(rate, 0.5, 2), syncHeld: false })
    this.pushRate()
  }

  /** Pitch +/− buttons: one step up or down (0.5%; YouTube only accepts 5% steps). */
  stepRate(direction: 1 | -1): void {
    const step = this.state.kind === 'youtube' ? 0.05 : 0.005
    this.setRate(Math.round((this.state.rate + direction * step) / step) * step)
  }

  /** Temporary speed offset (jog wheel / nudge buttons) on top of the pitch fader. */
  setBend(bend: number): void {
    if (!this.canPitch || bend === this.bend) return
    this.reanchor()
    this.bend = bend
    this.pushRate()
  }

  // ───────────────────────── jog ─────────────────────────
  //
  // The platter is read as a hand speed, smoothed and updated every frame, not as one jump per message:
  //  · playing: nudge — the tempo leans with the hand's speed and settles back to normal when it lets go;
  //  · stopped: the track glides under the hand;
  //  · vinyl (top of the platter, files): scratch — the music runs at the hand's speed, backwards too,
  //    and a hand resting on the platter holds the record still.

  /** One tick = 30 ms of music (a full turn of the on-screen platter = 1.8 s). */
  private static readonly TICK = 0.03
  private jogTicks = 0
  private jogVel = 0 // smoothed hand speed, seconds of music per second
  private jogLastInput = 0
  private jogRaf = 0
  private jogLastFrame = 0
  private jogKind: 'nudge' | 'seek' | 'scratch' = 'nudge'
  private scratchState: {
    pos: number // where the hand has put the record
    heard: number // where the sound is (follows the hand a few ms behind)
    dir: 1 | -1
    node: AudioBufferSourceNode | null
    wasPlaying: boolean
    touch: boolean // held by a touch sensor (ends on release), else ends when the hand stops moving
  } | null = null
  private reversed: AudioBuffer | null = null

  /**
   * A stopped deck moved by hand sticks a little to the head of each bar (the one), so the DJ can
   * cue on it easily; moving on a bit more pulls it off again. Playing decks are never pulled.
   */
  magnet(t: number): number {
    const s = this.state
    if (!settings.get().snapBars || !s.bpm || s.anchor === null) return t
    const beat = 60 / s.bpm
    const bar = 4 * beat
    const one = s.barAt ?? s.anchor
    const head = one + Math.round((t - one) / bar) * bar
    return head >= 0 && Math.abs(t - head) < Math.min(0.09, beat * 0.2) ? head : t
  }

  /** Where the hand has the record: exactly under it while playing; stopped, pulled to a bar head nearby. */
  private scratchHand(): number {
    const st = this.scratchState!
    return st.wasPlaying && this.state.playing ? st.pos : this.magnet(st.pos)
  }

  private seekRaw: number | null = null // stopped deck under the ring: where the hand is, before the magnet

  /** Relative jog movement: nudges the tempo while playing, glides through the track while stopped. */
  jog(ticks: number): void {
    if (this.state.kind === 'none') return
    if (this.scratchState) return this.scratch(ticks)
    this.jogKind = this.state.playing ? 'nudge' : 'seek'
    this.jogInput(ticks)
  }

  /**
   * Vinyl mode, top of the platter (files): the record goes exactly where the hand takes it, playing
   * or stopped (to find a point by ear). Streaming tracks: the same as jog().
   */
  scratch(ticks: number): void {
    const s = this.state
    if (s.kind !== 'local' || !this.buffer) return this.jog(ticks)
    if (!this.scratchState) this.scratchBegin(false)
    this.jogKind = 'scratch'
    this.scratchState!.pos = clamp(this.scratchState!.pos + ticks * Deck.TICK, 0, s.duration - 0.01)
    this.jogInput(ticks)
  }

  /** Touch sensor on the platter (vinyl mode): a hand on the record holds it; lifting it lets it go. */
  jogTouch(down: boolean): void {
    if (down) {
      if (this.state.kind === 'local' && this.buffer) {
        if (this.scratchState) this.scratchState.touch = true
        else this.scratchBegin(true)
        this.jogKind = 'scratch'
        this.jogInput(0)
      }
    } else if (this.scratchState) {
      this.scratchState.touch = false
      this.scratchEnd()
    }
  }

  private jogInput(ticks: number): void {
    const now = performance.now()
    this.jogTicks += ticks
    this.jogLastInput = now
    if (!this.jogRaf) {
      this.jogLastFrame = now - 8
      this.jogRaf = requestAnimationFrame(this.jogFrame)
    }
    // A file follows the hand as each message comes in, not at the next frame: up to 16 ms sooner to the ear.
    // (A streaming player is told once a frame, as many calls as it can take.)
    if (this.state.kind === 'local' && now - this.jogLastFrame >= Deck.JOG_STEP) this.jogMove(now)
  }

  /** Shortest time between two moves of the jog (ms): messages closer than this go together. */
  private static readonly JOG_STEP = 3

  private jogFrame = (): void => {
    if (this.jogMove(performance.now())) {
      this.jogRaf = 0
      this.jogVel = 0
      return
    }
    this.jogRaf = requestAnimationFrame(this.jogFrame)
  }

  /** Takes the movement since the last call to the sound; true once the hand has gone and all is settled. */
  private jogMove(now: number): boolean {
    const dt = Math.max(0.001, (now - this.jogLastFrame) / 1000)
    this.jogLastFrame = now
    const moved = this.jogTicks * Deck.TICK // seconds of music the hand moved this frame
    this.jogTicks = 0
    const idle = now - this.jogLastInput
    // Hand speed: follows new movement within ~50 ms (whatever the frame rate) and fades out once the hand stops.
    if (moved) this.jogVel += (moved / dt - this.jogVel) * (1 - Math.exp(-dt / 0.05))
    else this.jogVel *= Math.exp(-dt / 0.07)

    let done = false
    if (this.jogKind === 'nudge') {
      if (!this.state.playing) done = true
      else {
        // The tempo follows the hand's speed at once (like VirtualDJ's pitch bend) and comes back when it stops.
        const target = 1 + clamp(this.jogVel * 0.15, -0.35, 0.35)
        const lean = this.bend + (target - this.bend) * (1 - Math.exp(-dt / 0.04))
        this.setBend(Math.abs(lean - 1) < 0.0005 ? 1 : lean)
        done = idle > 250 && Math.abs(this.jogVel) < 0.01 && Math.abs(this.bend - 1) < 0.002
        if (done) this.setBend(1)
      }
    } else if (this.jogKind === 'seek') {
      if (moved) {
        this.seekRaw = clamp((this.seekRaw ?? this.getPosition()) + moved, 0, this.state.duration)
        this.seek(this.magnet(this.seekRaw), true)
      }
      done = idle > 120
      if (done) this.seekRaw = null
    } else {
      done = this.scratchFrame(dt, idle)
    }
    return done
  }

  /** A reversed copy of the track, so scratching backwards plays the sound backwards. */
  private reverseBuffer(): AudioBuffer {
    if (this.reversed && this.reversed.length === this.buffer!.length) return this.reversed
    const b = this.buffer!
    const r = new AudioBuffer({ length: b.length, numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate })
    for (let c = 0; c < b.numberOfChannels; c++) r.copyToChannel(b.getChannelData(c).slice().reverse(), c)
    this.reversed = r
    return r
  }

  private scratchBegin(touch: boolean): void {
    const pos = this.getPosition()
    const wasPlaying = this.state.playing
    this.stopSource()
    this.scratchState = { pos, heard: pos, dir: 1, node: null, wasPlaying, touch }
    this.scratchNode(1, 0)
  }

  /** (Re)starts the scratch voice in a direction, at the current hand position, at a given speed. */
  private scratchNode(dir: 1 | -1, speed: number): void {
    const st = this.scratchState!
    st.node?.stop()
    st.node?.disconnect()
    const ctx = mixer.ctx
    const n = ctx.createBufferSource()
    n.buffer = dir === 1 ? this.buffer! : this.reverseBuffer()
    n.playbackRate.value = speed
    n.connect(this.srcBus)
    const offset = dir === 1 ? st.heard : this.buffer!.duration - st.heard
    n.start(ctx.currentTime, clamp(offset, 0, this.buffer!.duration - 0.01))
    st.node = n
    st.dir = dir
  }

  /** One frame of scratching; returns true when the scratch is over. */
  private scratchFrame(dt: number, idle: number): boolean {
    const st = this.scratchState
    if (!st) return true
    // The sound chases the hand: it covers the gap in ~25 ms, so it is locked to the platter, not to a
    // smoothed speed. A hand at rest stops the sound dead.
    const gap = this.scratchHand() - st.heard
    let v = Math.abs(gap) < 0.0005 ? 0 : clamp(gap / 0.025, -8, 8)
    if (Math.abs(v * dt) > Math.abs(gap)) v = gap / dt
    st.heard = clamp(st.heard + v * dt, 0, this.state.duration - 0.01)
    const dir: 1 | -1 = v > 0.01 ? 1 : v < -0.01 ? -1 : st.dir
    if (dir !== st.dir) this.scratchNode(dir, Math.abs(v))
    else st.node?.playbackRate.setTargetAtTime(Math.abs(v) < 0.01 ? 0 : Math.abs(v), mixer.ctx.currentTime, 0.005)
    // Without a touch sensor the scratch ends when the hand has stopped for a moment.
    if (!st.touch && idle > 180 && Math.abs(gap) < 0.002) {
      this.scratchEnd()
      return true
    }
    return false
  }

  /** The record is let go: it plays on from where the hand left it. */
  private scratchEnd(): void {
    const st = this.scratchState
    if (!st) return
    this.scratchState = null
    st.node?.stop()
    st.node?.disconnect()
    const stopped = !(st.wasPlaying && this.state.playing)
    const pos = stopped ? this.magnet(st.pos) : st.pos
    this.anchorOffset = pos
    if (!stopped) this.startSource(pos)
    else this.seek(pos, true)
  }

  // ───────────────────────── sync ─────────────────────────

  /** SYNC toggle: follow the other deck's tempo and, when both have a beat grid, its beat phase. */
  sync(other: Deck): void {
    if (this.state.syncOn) {
      this.syncOff()
      return
    }
    if (!this.state.bpm || !other.get().bpm) {
      this.set({ error: 'SYNC needs BPM on both decks (use TAP)' })
      return
    }
    if (!this.canPitch) {
      this.set({ error: 'Spotify doesn\'t allow changing the tempo' })
      return
    }
    if (other.get().syncOn) other.syncOff() // two decks cannot follow each other
    // The other deck follows this one's tempo from here on: nothing left to decide there.
    if (other.get().syncHeld) other.set({ syncHeld: false })
    this.syncMaster = other
    this.set({ syncOn: true, syncHeld: false, error: null })
    this.syncStep()
    this.syncJump()
  }

  private followNext: boolean | null = null

  /** The deck on air that follows this one with SYNC: a new track here would change its tempo. */
  get followerOnAir(): Deck | null {
    return decks.find((d) => d !== this && d.syncMaster === this && d.state.playing) ?? null
  }

  /** The tempo this deck would play at, following a track of `bpm` at its original tempo. */
  tempoWith(bpm: number): number | null {
    return this.state.bpm && this.state.bpm * foldRate(bpm / this.state.bpm)
  }

  private syncOff(): void {
    this.syncMaster = null
    this.set({ syncOn: false })
    this.setBend(1)
    this.pushRate()
  }

  /**
   * This track is leaving the deck. A deck on air that SYNCs to it would take the next track's tempo
   * in the middle of the set, so (unless the DJ chose FOLLOW) it lets go and stays where it is.
   */
  private releaseFollowers(): void {
    const follow = this.followNext ?? settings.get().syncNewTrack === 'follow'
    this.followNext = null
    if (follow) return
    for (const d of decks) {
      if (d === this || d.syncMaster !== this || !d.state.playing) continue
      d.set({ syncHeld: true })
      d.syncOff()
    }
  }

  /** YouTube only plays in 5% steps: hop between the two around a held tempo so it stays right on average. */
  private holdStep(): void {
    const rate = this.state.rate
    const lo = Math.floor(rate / 0.05 + 1e-6) * 0.05
    const up = (performance.now() % 2000) / 2000 < (rate - lo) / 0.05
    const step = Math.round((up ? lo + 0.05 : lo) * 100) / 100
    if (step === this.ytApplied) return
    this.yt.setPlaybackRate(step)
    this.ytApplied = step
  }

  /** Rate that makes this deck's tempo equal the master's (allowing half/double time). */
  private syncTargetRate(master: Deck): number | null {
    const mine = this.state.bpm
    const m = master.get()
    if (!mine || !m.bpm) return null
    return foldRate((m.bpm * m.rate) / mine)
  }

  /**
   * How far (seconds of real time) this deck's beats are behind the master's; negative = ahead.
   * null when either grid is unknown or a deck is stopped.
   */
  private phaseError(master: Deck, targetRate: number): number | null {
    const s = this.state
    const m = master.get()
    if (!s.playing || !m.playing || !s.bpm || !m.bpm || s.anchor === null || m.anchor === null) return null
    const frac = (x: number) => x - Math.floor(x)
    let mine = frac((this.heardPosition() - s.anchor) / (60 / s.bpm))
    let theirs = frac((master.heardPosition() - m.anchor) / (60 / m.bpm))
    const myPeriod = 60 / s.bpm / targetRate
    const theirPeriod = 60 / m.bpm / m.rate
    // Half/double time: compare on the faster deck's beat.
    let period = theirPeriod
    if (myPeriod > theirPeriod * 1.5) mine = frac(mine * 2)
    else if (theirPeriod > myPeriod * 1.5) {
      theirs = frac(theirs * 2)
      period = myPeriod
    }
    let d = theirs - mine
    d -= Math.round(d)
    return d * period
  }

  /** Files can seek sample-accurately: jump straight onto the master's beat. */
  private syncJump(): void {
    const master = this.syncMaster
    if (!master || !this.state.syncOn || this.state.kind !== 'local') return
    const target = this.syncTargetRate(master)
    const err = target && this.phaseError(master, target)
    if (err) this.seek(this.getPosition() + err * target, true)
  }

  /** Runs every tick while sync is on: hold the master's tempo and pull the beats together. */
  private syncStep(): void {
    const master = this.syncMaster
    if (!master) return
    const target = this.syncTargetRate(master)
    if (target === null) return
    if (Math.abs(target - this.state.rate) > 0.0005) {
      this.reanchor()
      this.set({ rate: target })
      this.pushRate()
    }
    const err = this.phaseError(master, target)
    if (this.state.kind === 'local') {
      // Proportional correction: a 20 ms gap closes in well under a second, inaudibly.
      this.setBend(err === null || Math.abs(err) < 0.003 ? 1 : 1 + clamp(err * 1.5, -0.08, 0.08))
    } else if (this.state.kind === 'youtube' && this.ytReady) {
      // YouTube only accepts 5% speed steps (pitch is preserved), so the exact tempo is reached
      // on average by hopping between the step above and the step below, steered by the beat gap.
      const desired = target * (1 + (err === null ? 0 : clamp(err * 1.2, -0.15, 0.15)))
      const lo = Math.floor(desired / 0.05 + 1e-6) * 0.05
      let step: number
      if (err === null || Math.abs(err) < 0.008) step = Math.round(target / 0.05) * 0.05
      else step = err > 0 ? lo + 0.05 : lo
      step = Math.round(clamp(step, 0.5, 2) * 100) / 100
      const now = performance.now()
      if (step !== this.ytApplied && now - this.ytSwitchedAt > 150) {
        this.yt.setPlaybackRate(step)
        this.ytApplied = step
        this.ytSwitchedAt = now
      }
    }
  }

  // ───────────────────────── beat grid ─────────────────────────

  private setAnchor(anchor: number | null): void {
    this.set({ anchor })
    if (this.state.ref) bpmStore.rememberAnchor(this.state.ref, anchor)
  }

  /**
   * TAP on the beat while the track plays. Sets the beat grid (where the beats fall), and also
   * the BPM when none is known or the taps clearly disagree with it.
   */
  tap(): void {
    const now = performance.now()
    if (this.taps.length && now - this.taps[this.taps.length - 1] > 2000) {
      this.taps = []
      this.tapPositions = []
    }
    this.taps.push(now)
    this.tapPositions.push(this.getPosition())
    if (this.taps.length > 8) {
      this.taps.shift()
      this.tapPositions.shift()
    }
    if (this.taps.length < 3) return
    const interval = (now - this.taps[0]) / (this.taps.length - 1)
    const tapped = 60000 / interval / this.state.rate
    const known = this.state.bpm
    const agrees = known !== null && [1, 2, 0.5].some((f) => Math.abs(tapped * f - known) / known < 0.06)
    const bpm = agrees ? known : Math.round(tapped * 10) / 10
    if (!agrees) this.commitBpm(bpm)
    if (!this.state.playing) return
    // Circular mean of the tapped positions within one beat = where the beat sits.
    const beat = 60 / bpm
    let x = 0
    let y = 0
    for (const p of this.tapPositions) {
      const angle = (2 * Math.PI * p) / beat
      x += Math.cos(angle)
      y += Math.sin(angle)
    }
    const phase = Math.atan2(y, x) / (2 * Math.PI)
    this.setAnchor((phase < 0 ? phase + 1 : phase) * beat)
  }

  /**
   * Shift+TAP: the beat nearest to the playhead is the one of a bar. With no grid yet, the grid
   * starts there too.
   */
  markBar(): void {
    const s = this.state
    if (s.kind === 'none' || !s.bpm) return
    const pos = this.getPosition()
    if (s.anchor === null) {
      this.setAnchor(pos)
      this.set({ barAt: pos })
      return
    }
    const beat = 60 / s.bpm
    this.set({ barAt: s.anchor + Math.round((pos - s.anchor) / beat) * beat })
  }

  /** A BPM the user vouches for (tap, ½, ×2): keep it and remember it for this track. */
  private commitBpm(bpm: number): void {
    this.bpmTrusted = true
    if (this.state.ref) bpmStore.remember(this.state.ref, bpm)
    this.set({ bpm, error: null })
  }

  /** Desktop app: a slice of the YouTube sound just heard. Feeds the automatic BPM / beat grid. */
  private onLiveChunk(chunk: Float32Array): void {
    const live = this.live
    const s = this.state
    if (!live) return
    if (s.kind === 'youtube' && s.playing) {
      this.wave.add(chunk, this.liveRate, this.getPosition(), s.rate)
      if (!this.keyKnown) this.liveKey?.sample()
    }
    // Only steady playback is analysed (while SYNC is on the speed hops between steps).
    if (s.kind !== 'youtube' || !s.playing || s.syncOn || s.syncHeld || this.bend !== 1) {
      live.reset()
      return
    }
    const result = live.feed(chunk, this.getPosition(), s.rate, s.bpm)
    if (!result) return
    if (result.bpm !== undefined) this.commitBpm(result.bpm)
    if (result.anchor !== undefined) {
      this.set({ anchor: result.anchor })
      if (s.ref) bpmStore.rememberAnchor(s.ref, result.anchor)
    }
  }

  /**
   * Desktop app: sound from the silent look-ahead scan of the clip (played at double speed).
   * Gives the clip a BPM and beat grid before it is played; once the deck plays, its own sound
   * (onLiveChunk) takes over, because that grid is measured right where the playhead is.
   */
  private onScanChunk(chunk: Float32Array, envRate: number, position: number, rate: number): void {
    const s = this.state
    if (s.kind !== 'youtube') return
    // Analysed in clip time: at double speed each second of clip arrives as half the samples.
    this.scanGrid ??= new LiveGrid(envRate / SCAN_SPEED, 3)
    const result = this.scanGrid.feed(chunk, position - CAPTURE_LATENCY * rate, rate / SCAN_SPEED, s.bpm)
    if (!result) return
    if (result.bpm !== undefined && (!s.playing || s.bpm === null)) {
      this.scanAnchors = [] // measured with another tempo
      this.commitBpm(result.bpm)
    }
    if (result.anchor !== undefined) {
      this.scanAnchors.push(result.anchor)
      if (!s.playing || s.anchor === null) this.useScanAnchor()
    }
  }

  /** While the clip is not playing, its grid is the scanned beat nearest to the playhead. */
  private useScanAnchor(): void {
    if (!this.scanAnchors.length) return
    const position = this.getPosition()
    let best = this.scanAnchors[0]
    for (const a of this.scanAnchors) if (Math.abs(a - position) < Math.abs(best - position)) best = a
    if (best === this.state.anchor) return
    this.set({ anchor: best })
    if (this.state.ref) bpmStore.rememberAnchor(this.state.ref, best)
  }

  /** Streaming track loaded: use the remembered BPM if there is one. */
  private recall(ref: string): void {
    const bpm = bpmStore.bpm(ref)
    this.bpmTrusted = bpm !== null
    this.live?.clear()
    this.scanGrid?.clear()
    this.scanAnchors = []
    this.liveKey?.chroma.clear()
    const key = keyStore.get(ref)
    this.keyKnown = key !== null
    this.set({ ref, bpm, anchor: bpmStore.anchor(ref), key })
  }

  /** Title known: look the song's BPM up online (no-op when already known). */
  private lookupBpm(force = false): void {
    const { ref, title, artist, bpm } = this.state
    if (ref && !bpm && title) bpmStore.lookup(ref, title, artist, force)
  }

  /** BPM found for a track (online lookup or analyzer window); arrives whatever this deck is doing. */
  private onAnalysed(ref: string, bpm: number): void {
    if (ref !== this.state.ref || this.bpmTrusted) return
    this.set({ bpm, error: null })
  }

  /** Forget the BPM and analyse again (file: re-scan; streaming: new online lookup). */
  resetBpm(): void {
    this.bpmTrusted = false
    this.taps = []
    const ref = this.state.ref
    if (ref) bpmStore.remember(ref, null)
    this.set({ bpm: null, anchor: null, barAt: null, error: null })
    const buffer = this.buffer
    if (buffer)
      void measureGrid(buffer).then((grid) => {
        // Tapped or typed meanwhile: that one counts.
        if (this.buffer === buffer && !this.bpmTrusted && !this.taps.length) this.set(grid)
      })
    if (ref) bpmStore.rememberAnchor(ref, null)
    this.live?.clear()
    this.scanGrid?.clear()
    this.scanAnchors = []
    this.lookupBpm(true)
  }

  scaleBpm(factor: number): void {
    if (this.state.bpm) this.commitBpm(Math.round(this.state.bpm * factor * 10) / 10)
  }

  /** A whole beat grid the user vouches for (JAM · FROM DECK's tempo check): BPM, a beat, the one of a bar. */
  setGrid(bpm: number, anchor: number, barAt: number): void {
    this.commitBpm(Math.round(bpm * 10) / 10)
    this.setAnchor(anchor)
    this.set({ barAt })
  }

  /** Moves the beat grid by `sec` seconds, bar heads too, keeping the tempo (JAM · FROM DECK: the grid onto the beat here). */
  shiftGrid(sec: number): void {
    const s = this.state
    if (s.anchor === null || !s.bpm) return
    const bar = (4 * 60) / s.bpm
    this.setAnchor(s.anchor + sec)
    if (s.barAt !== null) this.set({ barAt: (((s.barAt + sec) % bar) + bar) % bar })
  }

  // ───────────────────────── mixer channel ─────────────────────────

  setVolume(v: number): void {
    this.set({ volume: clamp(v, 0, 1) })
    this.vol.gain.setTargetAtTime(this.state.volume, mixer.ctx.currentTime, 0.01)
    this.applyOutput()
  }

  setEq(band: EqBand, v: number): void {
    const value = clamp(v, -1, 1)
    this.set({ [band]: value } as Partial<DeckState>)
    // Cut down to -30 dB (near kill), boost up to +8 dB.
    this.eq[band].gain.setTargetAtTime(value < 0 ? value * 30 : value * 8, mixer.ctx.currentTime, 0.01)
  }

  /** Headphone button: hear this deck in the headphones before (or without) bringing it into the mix. */
  togglePfl(): void {
    const pfl = !this.state.pfl
    this.set({ pfl })
    this.pflSend.gain.setTargetAtTime(pfl ? 1 : 0, mixer.ctx.currentTime, 0.01)
  }

  /** Fine waveform for the scrolling view: `rate` peaks per second; `top` is the level drawn at full height. */
  detail(): { data: Float32Array; rate: number; top: number } | null {
    if (this.state.kind === 'local') return this.localDetail && { data: this.localDetail, rate: 100, top: 1 }
    if (this.state.kind === 'youtube') return this.wave.detail()
    return null
  }

  /** The deck's sound after EQ and effects, before its fader: what a level meter should read. */
  get meterTap(): AudioNode {
    return this.fxUnit.output
  }

  // ───────────────────────── key ─────────────────────────

  get canKeyLock(): boolean {
    return this.state.kind === 'local'
  }

  /** How far the key heard is from the track's, in whole semitones: the pitch fader (unless key lock holds it) plus KEY SHIFT. 0 on streams. */
  get keyShift(): number {
    const s = this.state
    if (s.kind !== 'local') return 0
    return (s.keyLock ? 0 : Math.round(12 * Math.log2(s.rate))) + s.transpose
  }

  /** KEY SHIFT on a file: the key moves `semis` semitones (-6..6), the tempo stays. */
  setTranspose(semis: number): void {
    if (this.state.kind !== 'local') return
    this.set({ transpose: Math.max(-6, Math.min(6, Math.round(semis))) })
    this.routeSource()
    this.pushRate()
  }

  /** VOX: the vocal stem alone moves `semis` semitones (-6..6) against the rest; needs the AI stems. */
  setVoxShift(semis: number): void {
    this.set({ voxShift: Math.max(-6, Math.min(6, Math.round(semis))) })
    this.routeVox()
  }

  private routeVox(): void {
    if (!this.voxNode) return
    const on = this.state.voxShift !== 0
    this.aiIn.vocals.disconnect()
    this.aiIn.vocals.connect(on ? this.voxNode : this.aiOut.vocal)
    setPitch(this.voxNode, 2 ** (this.state.voxShift / 12))
    if (this.voxNode2) {
      this.aiIn.backing.disconnect()
      this.aiIn.backing.connect(on ? this.voxNode2 : this.aiOut.backing)
      setPitch(this.voxNode2, 2 ** (this.state.voxShift / 12))
    }
    const now = mixer.ctx.currentTime
    for (const lag of this.voxLag) lag.delayTime.setTargetAtTime(on ? KEYLOCK_LATENCY : 0, now, 0.02)
  }

  /** The pitch shifter is in the way of the file's sound (key lock or KEY SHIFT). */
  private get shifting(): boolean {
    return this.state.keyLock || this.state.transpose !== 0
  }

  /** The key the crowd hears right now. */
  get heardKey(): string | null {
    return transpose(this.state.key, this.keyShift)
  }

  /** Key lock on a file: changing the tempo no longer changes the pitch. */
  toggleKeyLock(): void {
    this.set({ keyLock: !this.state.keyLock })
    this.routeSource()
    this.pushRate()
  }

  private routeSource(): void {
    this.srcBus.disconnect()
    const shifted = this.shifting && !!this.pitchNode
    this.srcBus.connect(shifted ? this.pitchNode! : this.input)
    // the stem taps follow: same pitch and same delay as what the deck plays
    const viaShifter = shifted && !!this.tapShifter
    const now = mixer.ctx.currentTime
    for (const stem of STEMS) {
      this.tapDirect[stem]?.gain.setTargetAtTime(viaShifter ? 0 : 1, now, 0.01)
      this.tapShifted[stem]?.gain.setTargetAtTime(viaShifter ? 1 : 0, now, 0.01)
    }
  }

  /** Position of what is being heard right now (the key lock delays the sound slightly). */
  heardPosition(): number {
    const s = this.state
    return this.getPosition() - (s.kind === 'local' && s.playing ? this.shiftLag * s.rate : 0)
  }

  /** Seconds the pitch shifters in the way delay a file's sound. */
  private get shiftLag(): number {
    return ((this.shifting && this.pitchNode ? 1 : 0) + (this.state.voxShift && this.voxNode && this.stemBuffers ? 1 : 0)) * KEYLOCK_LATENCY
  }

  /** YouTube clips: take the key from the look-ahead scan or from the clip's own playback, whichever heard more. */
  private updateClipKey(): void {
    const s = this.state
    if (s.kind !== 'youtube' || !s.ref || this.keyKnown) return
    const scan = this.wave.scanKey()
    const live = { key: this.liveKey?.chroma.key() ?? null, frames: this.liveKey?.chroma.frames ?? 0 }
    const best = scan.frames >= live.frames ? scan : live
    if (best.frames < 100 || !best.key || best.key === s.key) return
    this.set({ key: best.key })
    keyStore.set(s.ref, best.key)
  }

  /** Channel gain (trim): evens out quiet and loud tracks before the EQ. -1..1 = -12..+12 dB. */
  setGain(v: number): void {
    const gain = clamp(v, -1, 1)
    this.set({ gain })
    this.applyTrim()
  }

  /** dB the loudness match is adding to this deck now (0 when off or not measured). */
  get matchDb(): number {
    return mixer.get().loudMatch ? matchDb(this.state.lufs) : 0
  }

  private trimShown = NaN
  /** The trim stage: the DJ's GAIN plus the loudness match. */
  private matchShown = NaN
  private applyTrim(): void {
    const match = this.matchDb
    const db = this.state.gain * 12 + match
    if (db === this.trimShown) return
    // AUTO LUFS moving the level of a track that is playing (switched on, or measured late) glides over
    // a few seconds, never a jump; the DJ's own GAIN knob still answers at once.
    const glide = match !== this.matchShown && this.state.playing && Number.isFinite(this.matchShown)
    this.trimShown = db
    this.matchShown = match
    this.input.gain.setTargetAtTime(Math.pow(10, db / 20), mixer.ctx.currentTime, glide ? 1.2 : 0.05)
  }

  // ───────────────────────── effects ─────────────────────────

  /** Effects need the sound inside the app: files, and YouTube clips in the desktop app. */
  get canFx(): boolean {
    return this.canStems
  }

  setFx(fx: FxType): void {
    this.set({ fx })
    this.pushFx()
  }

  toggleFx(): void {
    if (!this.canFx) return
    this.set({ fxOn: !this.state.fxOn })
    this.pushFx()
  }

  setFxAmount(v: number): void {
    this.set({ fxAmount: clamp(v, 0, 1) })
    this.pushFx()
  }

  private pushFx(): void {
    const s = this.state
    const beat = s.bpm ? 60 / (s.bpm * s.rate) : null
    this.fxUnit.apply(s.fx, s.fxOn && this.canFx, s.fxAmount, beat)
  }

  get canStems(): boolean {
    return this.state.kind === 'local' || (this.state.kind === 'youtube' && this.state.processed)
  }

  /** Mute / unmute one part of the music (vocal, instruments, bass, kick, hi-hat). */
  toggleStem(stem: Stem): void {
    if (!this.canStems) return
    this.set({ stems: { ...this.state.stems, [stem]: !this.state.stems[stem] } })
    this.pushStems()
  }

  /** Solo: only this stem plays; calling it again on the soloed stem brings everything back. */
  /** Sets every part at once (the automatic dub changes several on the same beat). */
  setStems(stems: Partial<StemState>): void {
    if (!this.canStems) return
    this.set({ stems: { ...this.state.stems, ...stems } })
    this.pushStems()
  }

  soloStem(stem: Stem): void {
    if (!this.canStems) return
    const st = this.state.stems
    const alreadySolo = st[stem] && Object.values(st).filter(Boolean).length === 1
    const stems = { ...ALL_STEMS }
    if (!alreadySolo) for (const k of Object.keys(stems) as Stem[]) stems[k] = k === stem
    this.set({ stems })
    this.pushStems()
  }

  /** One part's own volume (0..1), under its mute pad; the AUX sends hear it too. */
  setStemVol(stem: Stem, v: number): void {
    if (!this.canStems) return
    this.set({ stemVol: { ...this.state.stemVol, [stem]: Math.max(0, Math.min(1, v)) } })
    this.pushStems()
  }

  private pushStems(): void {
    const ai = this.stemBuffers !== null
    const { stems: on, stemVol: vol } = this.state
    const level = Object.fromEntries(STEMS.map((st) => [st, on[st] ? vol[st] : 0])) as StemLevels
    // With AI stems the pads drive their own levels and the filter-based splitter passes everything.
    if (this.stemsNode) setStems(this.stemsNode, ai ? FULL_LEVELS : level)
    const now = mixer.ctx.currentTime
    for (const stem of STEMS) this.aiOut[stem].gain.setTargetAtTime(ai ? level[stem] : 1, now, 0.008)
    // AUX taps: the AI stems when there are some (the splitter only sees their sum then), else the splitter.
    for (const stem of STEMS) {
      this.tapAi[stem].gain.setTargetAtTime(ai ? 1 : 0, now, 0.01)
      this.tapDsp[stem].gain.setTargetAtTime(ai ? 0 : 1, now, 0.01)
    }
  }

  // ───────────────────────── AI stems (desktop app, files) ─────────────────────────

  /**
   * Pads for AI stems: vocals, other (INS) and bass go straight to their pad; the drum stem is split
   * at 150 Hz into KICK (below) and HAT (the rest of the kit) with a Linkwitz-Riley crossover,
   * so with both on the drums are whole again.
   */
  private buildAiStems(ctx: AudioContext): void {
    const gain = (): GainNode => ctx.createGain()
    const filter = (type: BiquadFilterType): BiquadFilterNode => {
      const f = ctx.createBiquadFilter()
      f.type = type
      f.frequency.value = 150
      f.Q.value = Math.SQRT1_2
      return f
    }
    this.aiIn = { vocals: gain(), drums: gain(), bass: gain(), other: gain(), backing: gain() }
    this.aiOut = { vocal: gain(), instr: gain(), bass: gain(), kick: gain(), hat: gain(), backing: gain() }
    this.aiIn.vocals.connect(this.aiOut.vocal)
    this.aiIn.backing.connect(this.aiOut.backing)
    // The rest waits as long as the VOX shifter delays the voice, so they stay together (0 while VOX is off).
    const lag = (): DelayNode => new DelayNode(ctx, { maxDelayTime: 0.1, delayTime: 0 })
    const [lagO, lagB, lagD] = [lag(), lag(), lag()]
    this.voxLag = [lagO, lagB, lagD]
    this.aiIn.other.connect(lagO).connect(this.aiOut.instr)
    this.aiIn.bass.connect(lagB).connect(this.aiOut.bass)
    const [lo1, lo2, hi1, hi2] = [filter('lowpass'), filter('lowpass'), filter('highpass'), filter('highpass')]
    this.aiIn.drums.connect(lagD)
    lagD.connect(lo1).connect(lo2).connect(this.aiOut.kick)
    lagD.connect(hi1).connect(hi2).connect(this.aiOut.hat)
    for (const out of Object.values(this.aiOut)) out.connect(this.srcBus)
    // AUX taps and sends. They only run while something takes from them (see tapNap below).
    const feeds: Link[] = []
    const outs: Link[] = []
    const tap = {} as Record<Stem, GainNode>
    this.tapAi = {} as Record<Stem, GainNode>
    this.tapDsp = {} as Record<Stem, GainNode>
    // Each AI stem reaches its tap straight, or through the tap shifter when the deck's sound is shifted.
    const merge = new ChannelMergerNode(ctx, { numberOfInputs: STEMS.length * 2 })
    this.tapShiftIn = merge
    const back = new ChannelSplitterNode(ctx, { numberOfOutputs: STEMS.length * 2 })
    STEMS.forEach((stem, k) => {
      this.tapDirect[stem] = gain()
      this.tapShifted[stem] = gain()
      this.tapShifted[stem].gain.value = 0
      const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 })
      feeds.push([this.aiOut[stem], split])
      split.connect(merge, 0, 2 * k)
      split.connect(merge, 1, 2 * k + 1)
      const join = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
      back.connect(join, 2 * k, 0)
      back.connect(join, 2 * k + 1, 1)
      join.connect(this.tapShifted[stem])
    })
    void createPitchShifter(ctx, STEMS.length * 2)
      .then((node) => {
        this.tapShifter = node
        merge.connect(node).connect(back)
        this.routeSource()
        this.pushRate()
      })
      .catch(() => undefined)
    for (const stem of STEMS) {
      tap[stem] = gain()
      this.tapAi[stem] = gain()
      this.tapDsp[stem] = gain()
      feeds.push([this.aiOut[stem], this.tapDirect[stem]])
      this.tapDirect[stem].connect(this.tapAi[stem])
      this.tapShifted[stem].connect(this.tapAi[stem])
      this.tapAi[stem].connect(tap[stem])
      this.tapDsp[stem].connect(tap[stem])
      this.tapAi[stem].gain.value = 0
    }
    this.stemTap = tap
    // One stem alone to the headphones (pre-fader, like the deck's own headphone key), and a meter per stem.
    this.stemCueSend = {} as Record<Stem, GainNode>
    this.stemMeter = {} as Record<Stem, AnalyserNode>
    for (const stem of STEMS) {
      const cue = gain()
      cue.gain.value = 0
      outs.push([tap[stem], cue])
      cue.connect(mixer.cueBus)
      this.stemCueSend[stem] = cue
      const meter = mixer.ctx.createAnalyser()
      meter.fftSize = 1024
      meter.smoothingTimeConstant = 0
      outs.push([tap[stem], meter])
      this.stemMeter[stem] = meter
    }
    for (let aux = 0; aux < AUX_COUNT; aux++) {
      const post = gain()
      const sends = {} as Record<Stem, GainNode>
      for (const stem of STEMS) {
        sends[stem] = gain()
        sends[stem].gain.value = 0
        tap[stem].connect(sends[stem])
        outs.push([sends[stem], post])
      }
      this.auxSend.push(sends)
      this.auxPost.push(post)
    }
    this.tapNap = new Nap(ctx, {
      feeds,
      outs,
      busy: () => this.state.stemCue !== null || performance.now() - this.tapsHeardAt < 2000 || [...this.tapUsers].some((uses) => uses()),
      drain: 0.5,
      // The shifter must not start again with the end of what it was playing.
      onSleep: () => this.tapShifter && clearPitch(this.tapShifter),
    })
  }

  /**
   * Lyrics for a file the online catalogue does not know: transcribed on this Mac, from the vocal stem
   * when there is one (much clearer than the whole mix).
   */
  private async autoLyrics(token: number, fingerprint: Promise<ArrayBuffer>): Promise<void> {
    if (!LYRICS_ON || token !== this.token || !this.buffer) return
    const id = [...new Uint8Array(await fingerprint)].map((b) => b.toString(16).padStart(2, '0')).join('')
    if (token !== this.token) return
    const s = this.state
    const key = 'file:' + s.title
    const voice = this.stemBuffers?.vocals ?? this.buffer
    const clean = this.stemBuffers !== null
    // Found online or transcribed, the lines are then lined up with this file's own singing.
    await lyrics.fromAudio(key, s.title, s.artist, s.duration, id, voice, this.name)
    await lyrics.linesReady(key, s.title, s.artist, s.duration)
    if (token === this.token) await lyrics.align(key, voice, clean)
  }

  /** Loads the AI stems of this file: from the cache at once, or separated now (about half a minute). */
  private async loadAiStems(token: number, fingerprint: Promise<ArrayBuffer>): Promise<void> {
    if (!desktop?.stemsSave || !this.buffer) return
    const digest = await fingerprint
    const id = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    if (token !== this.token) return
    this.fileId = id
    const buffer = this.buffer
    let files
    try {
      // From the store, or separated inside the app (built-in model) and stored per track by the desktop shell.
      // Stems by an older model are used as they are (the library separates the track again in the background).
      files = await desktop.stemsCached(id)
      if (!files && token === this.token) {
        this.set({ aiStems: 'working', aiProgress: 0 })
        files = await stemsFor(
          id,
          async () => buffer,
          (p) => token === this.token && this.set({ aiProgress: p * 0.97 }),
        )
      }
    } catch (e) {
      const dropped = e instanceof Cancelled // no AI Stems here: the pads work with filters
      if (!dropped) console.warn('AI stems failed', e)
      if (token === this.token) this.set({ aiStems: dropped ? 'off' : 'error' })
      return
    }
    if (!files || token !== this.token) return
    const parts = await Promise.all(AI_PARTS.map((part) => mixer.ctx.decodeAudioData(files[part].slice().buffer)))
    if (token !== this.token) return
    this.takeStems(token, Object.fromEntries(AI_PARTS.map((part, i) => [part, parts[i]])) as DeckStems)
  }

  /** AI Stems was just installed: the file on this deck gets its stems too. */
  splitNow(): void {
    const { aiStems, vox } = this.state
    const id = this.fileId
    if (!id || !this.buffer) return
    if (aiStems === 'off' || aiStems === 'error') {
      const sha = Uint8Array.from(id.match(/../g)!, (x) => parseInt(x, 16))
      void this.loadAiStems(this.token, Promise.resolve(sha.buffer))
    } else if (aiStems === 'ready' && (vox === 'off' || vox === 'error')) void this.loadVox(this.token)
  }

  /**
   * LEAD and BACKING of the loaded file, once its stems play: from the store at once, or the VOCAL stem
   * split now by the karaoke model (about 10 s a minute). They then take over from VOCAL with no gap.
   */
  private async loadVox(token: number): Promise<void> {
    const id = this.fileId
    const vocals = this.stemBuffers?.vocals
    if (!id || !vocals || token !== this.token || !desktop?.voxCached) return
    try {
      let vox = await cachedVox(id)
      if (!vox && !canSplitVox()) return
      if (!vox && token === this.token) {
        this.set({ vox: 'working', voxProgress: 0 })
        vox = await splitVox(id, vocals, (p) => token === this.token && this.set({ voxProgress: p }))
      }
      if (!vox || token !== this.token || !this.stemBuffers) return
      // BACKING was idle until now: it starts as VOCAL is (a muted voice stays muted), at its level.
      const { stems, stemVol } = this.state
      this.set({ vox: 'ready', voxProgress: 1, stems: { ...stems, backing: stems.vocal }, stemVol: { ...stemVol, backing: stemVol.vocal } })
      this.takeStems(token, { ...this.stemBuffers, ...vox })
    } catch (e) {
      const dropped = e instanceof Cancelled
      if (!dropped) console.warn('Vocal split failed', e)
      if (token === this.token) this.set({ vox: dropped ? 'off' : 'error' })
    }
  }

  setFilter(v: number): void {
    const value = clamp(v, -1, 1)
    this.set({ filter: value })
    const node = this.filterNode
    const now = mixer.ctx.currentTime
    if (Math.abs(value) < 0.04) {
      node.type = 'allpass'
    } else if (value < 0) {
      node.type = 'lowpass'
      node.frequency.setTargetAtTime(20000 * Math.pow(120 / 20000, -value), now, 0.01)
    } else {
      node.type = 'highpass'
      node.frequency.setTargetAtTime(20 * Math.pow(6000 / 20, value), now, 0.01)
    }
  }

  /** Push channel fader × crossfader (× master for external players) to whatever is producing sound. */
  applyOutput(): void {
    const side = mixer.sideGain(this.side)
    this.xfade.gain.setTargetAtTime(side, mixer.ctx.currentTime, 0.01)
    // AUX sends are post-fader: a deck pulled down sends nothing to the effects.
    for (const post of [...this.auxPost, ...this.liveAux]) post.gain.setTargetAtTime(this.state.volume * side, mixer.ctx.currentTime, 0.01)
    const external = this.state.volume * side * mixer.get().master
    if (this.state.kind === 'youtube' && this.ytReady) {
      // Processed YouTube audio is mixed by the deck's own gains (and the master bus), like a file.
      this.yt.setVolume(this.state.processed ? 100 : Math.round(external * 100))
    }
    if (this.state.kind === 'spotify' && spotify.owner === this) {
      spotify.player?.setVolume(external).catch(() => undefined)
    }
  }

  private tick(): void {
    const s = this.state
    if (s.kind === 'youtube' && this.ytReady && !s.duration) this.ytMeta()
    if (s.syncOn) this.syncStep()
    else if (s.syncHeld && s.kind === 'youtube' && this.ytReady) this.holdStep()
    if (this.ticks % 40 === 20) this.updateClipKey()
    if (this.ticks % 10 === 9 && s.fxOn) this.pushFx() // keeps the echo on the beat when the tempo moves
    // Clip waveform grows while it is scanned / played: redraw twice a second.
    if (++this.ticks % 10 === 0 && s.kind === 'youtube' && this.wave.dirty) {
      this.wave.dirty = false
      this.set({ peaks: this.wave.peaks() })
    }
    // External players cannot loop natively: emulate by seeking back.
    if (s.loop && s.playing && s.kind !== 'local' && this.getPosition() >= s.loop.out) this.seek(s.loop.in, true)
  }
}

export const deckA = new Deck(0, 'A')
export const deckB = new Deck(1, 'B')
export const decks = [deckA, deckB] as const
