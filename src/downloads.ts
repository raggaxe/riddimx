import { Store } from './store'
import { library, type Entry } from './library'
import { desktop, type DownloadState } from './engine/ytremote'
import { toast } from './toasts'

export interface Download extends DownloadState {
  entryId?: string // its library entry, once done
  at: number
}

interface DownloadsState {
  list: Download[] // newest first
  folder: string | null
  server: string // the DJ's MeTube server for YouTube links, '' when none
  sunnify: string // the DJ's Sunnify server for Spotify links, '' when none
  serversKnown: boolean // the two addresses have been read
}

/** Audio files from direct links, downloaded by the desktop app and put in the library when done. */
class Downloads extends Store<DownloadsState> {
  readonly available = !!desktop?.dlStart

  constructor() {
    super({ list: [], folder: null, server: '', sunnify: '', serversKnown: false })
    if (!this.available) return
    desktop!.onDownload!((d) => this.onState(d))
    void desktop!.dlFolder?.().then((folder) => this.set({ folder }))
    void desktop!.dlServer?.().then((server) => this.set({ server: server ?? '' }))
    void desktop!.dlSunnify?.().then((sunnify) => this.set({ sunnify: sunnify ?? '', serversKnown: true }))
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
    return null
  }

  /** What a link's file is, known before it arrives (tracks of the DJ's server): goes on its library entry. */
  private about = new Map<string, Partial<Entry>>()

  /** Starts a download; false when the link was refused before it began. */
  async start(url: string, about?: Partial<Entry>): Promise<boolean> {
    const link = url.trim()
    if (!link || !desktop?.dlStart) return false
    if (this.state.list.some((d) => d.url === link && d.status === 'downloading')) return false
    if (about) this.about.set(link, about)
    const id = await desktop.dlStart(link)
    if (id === null) return false
    // Its first news may already be here (a link refused at once): that one stays.
    if (!this.state.list.some((d) => d.id === id)) {
      this.set({ list: [{ id, url: link, status: 'downloading', name: about?.title, at: Date.now() }, ...this.state.list] })
    }
    return true
  }

  cancel(id: number): void {
    void desktop?.dlCancel?.(id)
  }

  /** Takes finished, failed and cancelled ones off the list (the files stay). */
  clear(): void {
    this.set({ list: this.state.list.filter((d) => d.status === 'downloading') })
  }

  remove(id: number): void {
    this.set({ list: this.state.list.filter((d) => d.id !== id) })
  }

  reveal(path?: string): void {
    void desktop?.dlReveal?.(path ?? '')
  }

  private onState(d: DownloadState): void {
    const old = this.state.list.find((x) => x.id === d.id)
    const item: Download = { ...old, ...d, at: old?.at ?? Date.now() }
    if (d.status === 'done' && d.path && !old?.entryId) {
      const about = this.about.get(d.url)
      item.entryId = library.addPath(d.path, about).id
      this.about.delete(d.url)
      if (!about) toast.info('Downloaded', (d.name ?? 'The file') + ' is in the library.', { key: 'dl-' + d.id })
    }
    if (d.status === 'done' && d.onServer && old?.status !== 'done') {
      toast.info(d.list ? 'Ready on your server' : 'Sent to your server', (d.list ?? 'The list') + ': its tracks are in your library.', { key: 'dl-' + d.id })
    }
    if (d.status === 'error' && old?.status !== 'error') {
      toast.error("Couldn't download", d.error, { key: 'dl-' + d.id })
    }
    this.set({ list: old ? this.state.list.map((x) => (x.id === d.id ? item : x)) : [item, ...this.state.list] })
  }
}

export const downloads = new Downloads()
