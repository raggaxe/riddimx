import { Store } from './store'
import { library, type Entry } from './library'
import { desktop, type DownloadState, type SunnifyJob } from './engine/ytremote'
import { toast } from './toasts'

export interface Download extends DownloadState {
  entryId?: string // its library entry, once done
  at: number
  ended?: number
  title?: string // what its site calls it (Spotify, YouTube)
  cover?: string
  // A playlist / album on the server:
  tracks?: number // how many it has, 0 = not known yet
  got?: string[] // files that arrived (kept by the server, not in the saved history)
  fresh?: number // how many arrived
  had?: number // how many were there already
  missing?: string[] // titles that could not be found
  reading?: SunnifyJob['reading']
}

interface DownloadsState {
  list: Download[] // newest first: what is under way, and the history
  folder: string | null
  server: string // the DJ's MeTube server for YouTube links, '' when none
  sunnify: string // the DJ's Sunnify server for Spotify links, '' when none
  serversKnown: boolean // the two addresses have been read
  away: boolean // the Sunnify server did not answer the last time
}

const LS_HISTORY = 'vx_downloads'
const KEEP = 200
/** How often the server's jobs are looked at: while one runs, and with the Download tab open. */
const LOOK_MS = 3000
const LOOK_IDLE_MS = 20_000

/** A track of the DJ's own server on its way to a deck: not a download to keep a record of. */
export const fromServer = (d: Download) => d.url.includes('/api/riddimx/file/')
/** Tracks of a list that are settled, one way or another. */
export const doneOf = (d: Download) => (d.fresh ?? 0) + (d.had ?? 0) + (d.missing?.length ?? 0)
/** 0..1 */
export const shareOf = (d: Download): number => {
  const [n, of] = d.onServer ? [doneOf(d), d.tracks] : [d.received ?? 0, d.total]
  return of ? Math.min(1, n / of) : 0
}
const isSpotify = (url: string) => /^https?:\/\/([\w-]+\.)?spotify\.com\//i.test(url)
export const titleOf = (d: Download): string => (d.onServer || !d.path ? d.title : '') || d.name || (isSpotify(d.url) ? 'Spotify ' + (d.onServer ? 'list' : 'track') : d.url)

/** The same thing on Spotify whatever way its link was shared ("?si=…"). */
const sameAs = (url: string) => (isSpotify(url) ? url.replace(/[?#].*$/, '') : url)

function saved(): { list: Download[]; gone: string[] } {
  try {
    const s = JSON.parse(localStorage.getItem(LS_HISTORY) ?? '')
    // The ids of this session count up from 1: the ones from before go below 0.
    return { list: (s.list as Download[]).map((d, i) => ({ ...d, id: -1 - i })), gone: s.gone ?? [] }
  } catch {
    return { list: [], gone: [] }
  }
}

/** Audio files from direct links, downloaded by the desktop app and put in the library when done. */
class Downloads extends Store<DownloadsState> {
  readonly available = !!desktop?.dlStart
  /** Jobs of the server taken off the list. */
  private gone: string[]
  private lastId: number
  private timer = 0
  private open = 0
  private looking = false

  constructor() {
    const { list, gone } = saved()
    super({ list, folder: null, server: '', sunnify: '', serversKnown: false, away: false })
    this.gone = gone
    this.lastId = -list.length
    if (!this.available) return
    desktop!.onDownload!((d) => this.onState(d))
    void desktop!.dlFolder?.().then((folder) => this.set({ folder }))
    void desktop!.dlServer?.().then((server) => this.set({ server: server ?? '' }))
    void desktop!.dlSunnify?.().then((sunnify) => {
      this.set({ sunnify: sunnify ?? '', serversKnown: true })
      void this.look() // a list sent before the app was closed carries on there
    })
  }

  /** Sets (or, with '', turns off) the MeTube server; the error to show when it does not answer. */
  async setServer(url: string): Promise<string | null> {
    const r = await desktop?.dlSetServer?.(url)
    if (!r) return 'Needs the RiddimX desktop app.'
    if (!r.ok) return r.error ?? "Couldn't use that server."
    this.set({ server: r.server ?? '' })
    return null
  }

  /** Sets (or, with '', turns off) the Sunnify server; the error to show when it does not answer. */
  async setSunnify(url: string): Promise<string | null> {
    const r = await desktop?.dlSetSunnify?.(url)
    if (!r) return 'Needs the RiddimX desktop app.'
    if (!r.ok) return r.error ?? "Couldn't use that server."
    this.set({ sunnify: r.server ?? '' })
    void this.look()
    return null
  }

  /** What a link's file is, known before it arrives (tracks of the DJ's server): goes on its library entry. */
  private about = new Map<string, Partial<Entry>>()

  /** Starts a download; false when the link was refused before it began. */
  async start(url: string, about?: Partial<Entry>): Promise<boolean> {
    const link = url.trim()
    if (!link || !desktop?.dlStart) return false
    if (this.state.list.some((d) => sameAs(d.url) === sameAs(link) && d.status === 'downloading')) return false
    if (about) this.about.set(link, about)
    const id = await desktop.dlStart(link)
    if (id === null) return false
    // Its first news may already be here (a link refused at once): that one stays.
    if (!this.state.list.some((d) => d.id === id)) {
      this.set({ list: [{ id, url: link, status: 'downloading', name: about?.title, at: Date.now() }, ...this.state.list] })
    }
    if (!about) void this.lookUp(link)
    return true
  }

  /** The same link again. A list carries on: what is there already is not fetched twice. */
  async again(d: Download): Promise<void> {
    if ((await this.start(d.url)) && !d.fresh && !d.had) this.remove(d.id)
  }

  /** A list on the server is only let go of here: the server carries on. */
  cancel(id: number): void {
    const d = this.state.list.find((x) => x.id === id)
    if (d?.job) this.remove(id)
    else void desktop?.dlCancel?.(id)
  }

  /** Takes finished, failed and cancelled ones off the list (the files stay). */
  clear(): void {
    this.drop((d) => d.status !== 'downloading')
  }

  remove(id: number): void {
    this.drop((d) => d.id === id)
  }

  private drop(which: (d: Download) => boolean): void {
    this.gone = [...this.state.list.filter(which).flatMap((d) => d.job ?? []), ...this.gone].slice(0, KEEP)
    this.change(this.state.list.filter((d) => !which(d)))
  }

  reveal(path?: string): void {
    void desktop?.dlReveal?.(path ?? '')
  }

  /** The Download tab is open: the server is looked at more often. Returns what to do when it closes. */
  watch(): () => void {
    this.open++
    void this.look()
    return () => void this.open--
  }

  private change(list: Download[]): void {
    this.set({ list })
    // Lists under way are kept too: the server goes on with them while the app is closed.
    const keep = list.filter((d) => (d.status !== 'downloading' || d.job) && !fromServer(d)).slice(0, KEEP)
    try {
      localStorage.setItem(LS_HISTORY, JSON.stringify({ list: keep.map(({ got, reading, ...d }) => d), gone: this.gone }))
    } catch {
      // storage full: the history of this session is still on screen
    }
  }

  /** Each list on the server, from its own job there; lists sent from another computer show too. */
  private async look(): Promise<void> {
    if (this.looking || !desktop?.dlJobs || !this.state.sunnify) return
    this.looking = true
    window.clearTimeout(this.timer)
    const from = this.state.sunnify
    const jobs = await desktop.dlJobs().catch(() => null)
    this.looking = false
    if (from !== this.state.sunnify) return void this.look()
    if (jobs) this.merge(jobs)
    if (this.state.away !== !jobs) this.set({ away: !jobs })
    const busy = this.state.list.some((d) => d.job && d.status === 'downloading')
    if (busy || this.open) this.timer = window.setTimeout(() => void this.look(), busy ? LOOK_MS : LOOK_IDLE_MS)
  }

  private merge(jobs: SunnifyJob[]): void {
    const byJob = new Map(jobs.map((j) => [j.id, j]))
    const list = this.state.list.map((d) => {
      const j = d.job && byJob.get(d.job)
      if (!j) return d.job && d.status === 'downloading' && Date.now() - d.at > 15_000 ? { ...d, status: 'error' as const, error: 'The server no longer knows this download.', ended: Date.now() } : d
      byJob.delete(j.id)
      const next = { ...d, ...ofJob(j) }
      if (d.status === 'downloading' && next.status !== 'downloading') {
        next.ended = Date.now()
        this.tell(next)
      }
      return next
    })
    for (const j of byJob.values()) {
      if (this.gone.includes(j.id) || !isSpotify(j.url) || /\/track\//.test(j.url)) continue
      list.push({ id: --this.lastId, url: j.url, job: j.id, onServer: true, at: j.at, ...ofJob(j) })
    }
    list.sort((a, b) => b.at - a.at)
    if (JSON.stringify(list) !== JSON.stringify(this.state.list)) this.change(list)
    for (const d of list) if (d.onServer && !d.title) void this.lookUp(d.url)
  }

  private asked = new Set<string>()
  /** The name and cover a Spotify or YouTube link has there, from the site itself. */
  private async lookUp(url: string): Promise<void> {
    const site = isSpotify(url) ? 'https://open.spotify.com/oembed?url=' : /youtu\.?be/i.test(url) ? 'https://www.youtube.com/oembed?format=json&url=' : ''
    if (!site || this.asked.has(url)) return
    this.asked.add(url)
    try {
      const a = await (await fetch(site + encodeURIComponent(sameAs(url)))).json()
      this.change(this.state.list.map((d) => (d.url === url ? { ...d, title: a.title, cover: a.thumbnail_url } : d)))
    } catch {
      // no name: the file's own will do
    }
  }

  private tell(d: Download): void {
    const key = 'dl-' + d.id
    if (d.status === 'error') return void toast.error("Couldn't download", d.error, { key })
    if (this.open) return // it is on screen
    if (!d.onServer) return void toast.info('Downloaded', (d.name ?? 'The file') + ' is in the library.', { key })
    const lost = d.missing?.length
    toast.info('Ready on your server', titleOf(d) + ': ' + (d.fresh ?? 0) + ' new' + (lost ? ', ' + lost + ' not found' : '') + '.', { key })
  }

  private onState(d: DownloadState): void {
    const old = this.state.list.find((x) => x.id === d.id)
    const item: Download = { ...old, ...d, at: old?.at ?? Date.now() }
    if (d.status !== 'downloading' && !item.ended) item.ended = Date.now()
    const about = this.about.get(d.url)
    if (d.status === 'done' && d.path && !old?.entryId) {
      item.entryId = library.addPath(d.path, about).id
      this.about.delete(d.url)
      if (!about) this.tell(item)
    }
    if (d.status === 'error' && old?.status !== 'error') this.tell(item)
    // The server's jobs may have been read before this one's number came.
    const rest = this.state.list.filter((x) => !d.job || x.job !== d.job || x.id === d.id)
    const list = old ? rest.map((x) => (x.id === d.id ? item : x)) : [item, ...rest]
    if (d.status === 'downloading' && !d.job) this.set({ list })
    else this.change(list)
    if (d.job) void this.look()
  }
}

const ofJob = (j: SunnifyJob): Pick<Download, 'status' | 'error' | 'tracks' | 'got' | 'fresh' | 'had' | 'missing' | 'reading'> => ({
  status: j.state === 'running' ? 'downloading' : j.state,
  error: j.error,
  tracks: j.total,
  got: j.got,
  fresh: j.got.length,
  had: j.had,
  missing: j.missing,
  reading: j.reading,
})

export const downloads = new Downloads()
