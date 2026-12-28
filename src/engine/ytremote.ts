/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Desktop app only. A YouTube player living in its own muted <webview> (public/ytdeck.html),
 * exposed with the same methods the deck uses on a normal YT.Player, plus the page's audio as a
 * MediaStream so the deck can run it through EQ, filter and stems.
 */

type StemPart = 'vocals' | 'drums' | 'bass' | 'other'
export type StemFiles = Record<StemPart, Uint8Array>

/** The desktop app's updater (electron/updater.cjs). */
export interface UpdateState {
  status: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error' | 'dev'
  current: string // this app's version
  version?: string // the new one
  notes?: string
  url?: string
  progress?: number
  error?: string
  checkedAt?: number
}

/** The phone controller's server (electron/remote.cjs). */
export interface RemoteInfo {
  on: boolean
  port: number
  clients: number
  urls: string[] // one per address of this Mac on the network (Wi-Fi first), then its name
  link?: 'off' | 'opening' | 'ready' | 'failed' // ANYWHERE: the link through a tunnel
  linkUrl?: string
  linkTested?: boolean // false: connected, but this network could not open it to test it
  linkError?: string
  error?: string
}

/** One download from a direct link (electron/downloads.cjs). */
export interface DownloadState {
  id: number
  url: string
  status: 'downloading' | 'done' | 'error' | 'cancelled'
  stage?: 'server' // still being fetched by the DJ's MeTube / Sunnify server (received / total = percent)
  name?: string
  received?: number
  total?: number
  path?: string
  error?: string
  onServer?: boolean // a Spotify playlist / album: it goes to the Sunnify server, nothing comes to this Mac
  job?: string // onServer: its job there
}

/** A job of the DJ's Sunnify server, from its own log (electron/sunnifyjobs.cjs). */
export interface SunnifyJob {
  id: string
  url: string
  state: 'running' | 'done' | 'error'
  at: number // when it began (ms), by the server's clock
  total: number // tracks in the list; 0 = not known yet
  got: string[] // files that arrived, in order
  missing: string[] // titles it could not find
  had: number // tracks the server already had
  reading: { at: number; of: number } | null // still reading the list
  error: string
}

/** The music on the DJ's own server (server/library/riddimx_library.py). */
export interface ServerTrack {
  id: string // SHA-1 of the file
  title: string
  artist: string
  dur: number // seconds, 0 = unknown
  size: number
  added: number // seconds since 1970
  name: string // file name
  bpm?: number | null // measured by the server (server/library/prep.ts)
  key?: string | null
  ready?: boolean // its stems are made: they come over with it
}
export interface ServerJob {
  id: string
  url: string
  state: 'running' | 'done' | 'error'
  list: string | null
  new: number
  had: number
}
export interface ServerLibrary {
  tracks: ServerTrack[]
  lists: { name: string; ids: string[] }[]
  jobs: ServerJob[]
  prepares?: boolean // it makes BPM, key and stems by itself (server/library/prep.ts)
}

/** The watched music folder (electron/musicfolder.cjs). */
export interface MusicScan {
  folder: string | null
  files: string[]
}

interface DesktopBridge {
  musicScan?(): Promise<MusicScan | null>
  musicPick?(): Promise<MusicScan | null>
  musicForget?(): Promise<MusicScan | null>
  filesExist?(paths: string[]): Promise<boolean[] | null>
  relinkPick?(): Promise<{ folder: string; files: { path: string; size: number }[] } | null>
  soundsPick?(): Promise<string[]>
  soundsScan?(folders: string[]): Promise<{ folder: string; missing: boolean; files: string[] }[]>
  soundsRename?(file: string, name: string): Promise<{ path?: string; error?: 'exists' | 'name' | 'failed' }>
  soundsTrash?(file: string): Promise<boolean>
  soundsReveal?(file: string): Promise<void>
  dlStart?(url: string): Promise<number | null>
  dlCancel?(id: number): Promise<void>
  dlReveal?(file: string): Promise<void>
  dlFolder?(): Promise<string | null>
  dlServer?(): Promise<string | null> // the MeTube server's address, '' when none
  dlSetServer?(url: string): Promise<{ ok: boolean; server?: string; error?: string } | null>
  stemsFetch?(id: string): Promise<boolean> // the stems the DJ's server made of this file, stored here; false when it has none
  dlLibrary?(): Promise<{ data?: ServerLibrary; error?: 'old' | 'away' } | null>
  dlJobs?(): Promise<SunnifyJob[] | null>
  dlSunnify?(): Promise<string | null> // the Sunnify (Spotify) server's address, '' when none
  dlSetSunnify?(url: string): Promise<{ ok: boolean; server?: string; error?: string } | null>
  onDownload?(callback: (state: DownloadState) => void): () => void
  capture(webContentsId: number): Promise<boolean>
  pathOf(file: File): string | null
  readAudio(filePath: string): Promise<Uint8Array | null>
  stemsAvailable(): Promise<boolean>
  modelsState?(): Promise<{ ready: boolean; size: number } | null> // the AI models are downloaded
  modelsInstall?(): Promise<{ ok: boolean; error?: string } | null>
  modelsRemove?(): Promise<void> // also stops the download
  onModelsProgress?(callback: (progress: number) => void): () => void
  stemsHas?(id: string): Promise<string | null> // the model that made the stored stems
  setZoom?(factor: number): Promise<void> // size of the whole interface
  updateState?(): Promise<UpdateState | null>
  updateCheck?(): Promise<void>
  updateDownload?(): Promise<void>
  spotifyAuth?(url: string, redirect: string): Promise<{ code?: string; error?: string }>
  updateInstall?(): Promise<void>
  onUpdate?(callback: (state: UpdateState) => void): () => void
  remoteStart?(): Promise<RemoteInfo>
  remoteStop?(): Promise<RemoteInfo>
  remoteInfo?(): Promise<RemoteInfo>
  remoteRenew?(): Promise<RemoteInfo>
  liveStart?(): Promise<import('../live').LiveInfo>
  liveStop?(): Promise<import('../live').LiveInfo>
  liveRetry?(): Promise<import('../live').LiveInfo | null>
  liveInfo?(): Promise<import('../live').LiveInfo | null>
  liveSend?(id: number, text: string): void
  liveChunk?(id: number, bytes: Uint8Array): void
  liveKick?(id: number): void
  liveReset?(): Promise<import('../live').LiveInfo | null>
  onLive?(callback: (ev: import('../live').LiveSignal) => void): () => void
  remoteAnywhere?(on: boolean): Promise<RemoteInfo | null>
  onRemoteLink?(callback: (info: RemoteInfo) => void): () => void
  remoteState?(text: string): void
  remoteReply?(client: number, text: string): void
  onRemote?(callback: (msg: Record<string, unknown>, client: number) => void): () => void
  onRemoteClients?(callback: (n: number) => void): () => void
  onZoomKey?(callback: (step: number) => void): () => void // ⌘+ (1) / ⌘− (−1) / ⌘0 (0)
  stemsCached(id: string): Promise<StemFiles | null>
  /** One piece of a WAV file on its way to be stored (`first` starts the file). See storePcm. */
  pcmPart(id: string, name: string, bytes: Uint8Array, first: boolean): Promise<boolean | null>
  stemsSave(id: string): Promise<StemFiles | null> // the four sent with pcmPart
  onStemsProgress(callback: (id: string, progress: number) => void): () => void
  voxHas?(id: string): Promise<string | null> // the model that made the stored LEAD and BACKING
  voxCached?(id: string): Promise<{ lead: Uint8Array; backing: Uint8Array } | null>
  voxSave?(id: string): Promise<boolean | null> // the two sent with pcmPart
  exportFolder?(): Promise<string | null>
  exportWrite?(dir: string, name: string, pcm: Float32Array, rate: number, bits: 16 | 24): Promise<string | null>
  exportReveal?(file: string): Promise<void>
  lyricsAvailable?(): Promise<boolean>
  micAccess?(): Promise<'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown'>
  micSettings?(): Promise<void>
  lyricsModel?(): Promise<{ bin: boolean; ready: boolean; sizeMb: number }>
  lyricsInstall?(): Promise<boolean>
  onLyricsInstallProgress?(callback: (progress: number) => void): () => void
  lyricsCached?(id: string, lang: string): Promise<{ time: number; text: string }[] | null>
  transcribe?(id: string, pcm: Float32Array, lang: string): Promise<{ time: number; end?: number; text: string }[] | null>
  onLyricsProgress?(callback: (id: string, progress: number) => void): () => void
  voices?(): Promise<{ name: string; lang: string }[]>
  speak?(text: string, voice: string, rate: number): Promise<Uint8Array | null>
}
export const desktop: DesktopBridge | undefined = (window as any).vxDesktop

/** Bytes handed to the desktop app at a time: each piece holds the page's thread for a millisecond or two. */
const PCM_PIECE = 1 << 20

/** Sends WAV files over to be stored for a track, in pieces (whole ones froze the picture while they were copied). */
export async function storePcm(id: string, files: Record<string, ArrayBuffer>): Promise<void> {
  for (const [name, file] of Object.entries(files)) {
    for (let at = 0; at < file.byteLength; at += PCM_PIECE) {
      const piece = new Uint8Array(file, at, Math.min(PCM_PIECE, file.byteLength - at))
      if (!(await desktop?.pcmPart(id, name, piece.slice(), at === 0))) throw new Error('not stored')
    }
  }
}

/** How much later the captured sound arrives compared with the player's reported position (measured). */
export const CAPTURE_LATENCY = 0.036

const wall = (): number => performance.timeOrigin + performance.now()
const AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }

let queue: Promise<unknown> = Promise.resolve()

/** Audio of one deck page. Captures run one at a time: the shell pairs each request with one page. */
function capture(webContentsId: number): Promise<MediaStream> {
  const run = (): Promise<MediaStream> =>
    new Promise((resolve, reject) => {
      const w = window as any
      const timer = window.setTimeout(() => reject(new Error('capture timeout')), 8000)
      w.__vxGrab = () => {
        delete w.__vxGrab
        navigator.mediaDevices
          .getDisplayMedia({ video: true, audio: AUDIO })
          .then((stream) => {
            stream.getVideoTracks().forEach((t) => t.stop())
            if (!stream.getAudioTracks().length) throw new Error('no audio track')
            resolve(stream)
          })
          .catch(reject)
          .finally(() => window.clearTimeout(timer))
      }
      desktop!.capture(webContentsId).then((ok) => {
        if (!ok) reject(new Error('capture refused'))
      }, reject)
    })
  const result = queue.then(run, run)
  queue = result.catch(() => undefined)
  return result
}

export interface RemoteEvents {
  onReady(): void
  onStateChange(e: { data: number }): void
  onError(e: { data: number }): void
  onPlaybackRateChange(e: { data: number }): void
}

export class RemotePlayer {
  private channel: BroadcastChannel
  private last = { state: -1, time: 0, at: 0, rate: 1, duration: 0, videoId: '', title: '', author: '' }
  private ready = false
  private ignoreBefore = 0 // reports older than this predate our last seek

  constructor(
    host: HTMLElement,
    deck: string,
    private events: RemoteEvents,
    onStream: (stream: MediaStream) => void,
  ) {
    this.channel = new BroadcastChannel('vx-yt-' + deck)
    this.channel.onmessage = (e) => this.onMessage(e.data)
    const view = document.createElement('webview') as any
    view.setAttribute('src', '/ytdeck.html?deck=' + deck)
    view.style.cssText = 'width:100%;height:100%;display:flex'
    view.addEventListener(
      'dom-ready',
      () => {
        view.setAudioMuted(true)
        capture(view.getWebContentsId()).then(onStream, (err) => console.warn('YouTube audio capture failed', err))
        this.send({ cmd: 'hello' })
      },
      { once: true },
    )
    host.appendChild(view)
  }

  private send(message: Record<string, unknown>): void {
    this.channel.postMessage(message)
  }

  private onMessage(m: any): void {
    if (!m || m.cmd) return
    if (m.type === 'error') {
      this.events.onError({ data: m.code })
      return
    }
    if (m.at < this.ignoreBefore) return
    const previous = this.last
    this.last = m
    if (!this.ready) {
      this.ready = true
      this.events.onReady()
    }
    if (m.state !== previous.state) this.events.onStateChange({ data: m.state })
    if (m.rate !== previous.rate) this.events.onPlaybackRateChange({ data: m.rate })
  }

  getCurrentTime(): number {
    const l = this.last
    return l.state === 1 ? l.time + ((wall() - l.at) / 1000) * l.rate : l.time
  }
  getPlayerState(): number {
    return this.last.state
  }
  getPlaybackRate(): number {
    return this.last.rate
  }
  getDuration(): number {
    return this.last.duration
  }
  getVideoData(): { video_id: string; title: string; author: string } {
    return { video_id: this.last.videoId, title: this.last.title, author: this.last.author }
  }
  cueVideoById(id: string): void {
    // Forget the old clip's state: a stopped clip already reads "cued", and the new clip's "cued" must
    // still count as a change, or the deck waits for it forever (stuck loading, PLAY never starts).
    this.ignoreBefore = wall() + 15
    this.last = { ...this.last, state: -1, time: 0, at: wall(), duration: 0, videoId: '', title: '', author: '' }
    this.send({ cmd: 'cue', id })
  }
  stopVideo(): void {
    this.send({ cmd: 'stop' })
  }
  playVideo(): void {
    this.send({ cmd: 'play' })
  }
  pauseVideo(): void {
    this.send({ cmd: 'pause' })
  }
  seekTo(t: number): void {
    this.ignoreBefore = wall() + 15
    this.last = { ...this.last, time: t, at: wall() }
    this.send({ cmd: 'seek', t })
  }
  setPlaybackRate(r: number): void {
    this.send({ cmd: 'rate', r })
  }
  /** The page always plays at full volume; the deck's own gain does the mixing. */
  setVolume(): void {}
}
