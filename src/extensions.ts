import type { ComponentType } from 'react'
import { Store } from './store'
import { toast } from './toasts'
import type { MidiSink } from './engine/instrument'
import type { IconName } from './components/icons'
import type { RowMenuItem } from './components/RowMenu'
import type { Entry } from './library'

/**
 * Extensions: parts of the app a DJ adds or takes off. The code of one that is not installed is never
 * loaded, so it costs nothing. Their code comes inside the app; what is heavy (the AI models) is downloaded
 * when one is installed.
 *
 * To make one: an entry in EXTENSIONS, and a module in src/ext/ that exports `code: ExtensionCode`. The core
 * must not import what only an extension uses: it reaches it through `extensions.page()` and the hooks below.
 */
export type ExtensionId = 'jam' | 'stems' | 'drops' | 'live' | 'downloads' | 'karaoke' | 'playlist'
/** Places in the app an extension can fill: a tab at the bottom or a page in the centre. */
export type ExtensionPage = 'download' | 'roll' | 'jam' | 'voice' | 'playlist'

/** Places always on screen: beside MIC in the top bar, and over the app. */
export type ExtensionPart = 'topbar' | 'overlay'

export interface ExtensionCode {
  pages: Partial<Record<ExtensionPage, ComponentType>>
  parts?: Partial<Record<ExtensionPart, ComponentType>>
  /** Beside the name of a tab it fills: that it is at work, how far it is. */
  badges?: Partial<Record<ExtensionPage, ComponentType>>
  /** What it needs on this computer, downloaded if it is not here. Runs before start, every time. */
  install?: (progress: (p: number) => void) => Promise<void>
  /** Installed (at every start, and when it comes back in the same session). */
  start?: () => void
  /** Removed (or its install given up): silent, nothing of it in the way of the sound, its downloads deleted. */
  stop?: () => void | Promise<void>
  /** Why it cannot be removed right now, or null. */
  busy?: () => string | null
}

export interface Extension {
  id: ExtensionId
  name: string
  supplier: string
  sector: 'Performance' | 'Broadcast' | 'Sources'
  icon: IconName
  about: string
  adds: string
  pages: ExtensionPage[]
  /** What it downloads, in MB. */
  mb?: number
  /** Said on REMOVE. */
  removal?: string
  /** Never was a part of the app: nobody gets it without asking. */
  fresh?: boolean
  /** Works in the desktop app only, not in the browser. */
  desktop?: boolean
  load: () => Promise<{ code: ExtensionCode }>
}

export const EXTENSIONS: Extension[] = [
  {
    id: 'jam',
    name: 'JAM',
    supplier: 'RiddimX',
    sector: 'Performance',
    icon: 'keys',
    about: 'Drums, bass, organ, lead and a looper, played live next to the decks and in time with them.',
    adds: 'JAM page in the centre · Jam tab',
    pages: ['jam', 'roll'],
    load: () => import('./ext/jam'),
  },
  {
    id: 'stems',
    name: 'AI Stems',
    supplier: 'RiddimX',
    sector: 'Performance',
    icon: 'spark',
    about: 'Splits every track into vocals, backing, drums, bass and instruments, on this computer.',
    adds: 'Real stems on the pads, in Drops and in Export',
    pages: [],
    mb: 217,
    removal: 'Deletes the AI models. Tracks already split keep their stems',
    desktop: true,
    load: () => import('./ext/stems'),
  },
  {
    id: 'drops',
    name: 'Drops',
    supplier: 'RiddimX',
    sector: 'Performance',
    icon: 'voice',
    about: "Makes jingles with a voice: the Mac's, yours on the mic, or a phrase cut from a track.",
    adds: 'Drops tab',
    pages: ['voice'],
    removal: 'Takes the Drops tab off. Drops already made stay on the pads and the DROP key',
    load: () => import('./ext/drops'),
  },
  {
    id: 'karaoke',
    name: 'Karaoke',
    supplier: 'RiddimX',
    sector: 'Performance',
    icon: 'karaoke',
    about: 'The lyrics of the track on a deck, big and in time. Click a line to jump, loop or sync it, and take the voice out.',
    adds: 'KARAOKE in the top bar',
    pages: [],
    fresh: true,
    removal: 'Takes KARAOKE off the top bar. Lyrics found and their timing stay for when it comes back',
    load: () => import('./ext/karaoke'),
  },
  {
    id: 'playlist',
    name: 'Playlist',
    supplier: 'RiddimX',
    sector: 'Performance',
    icon: 'list',
    about: 'Make a list and let it play by itself, one track after the other, with a crossfade between them.',
    adds: 'Playlist tab',
    pages: ['playlist'],
    fresh: true,
    removal: 'Takes the Playlist tab off. Your playlists stay for when it comes back',
    load: () => import('./ext/playlist'),
  },
  {
    id: 'live',
    name: 'Go Live',
    supplier: 'RiddimX',
    sector: 'Broadcast',
    icon: 'live',
    about: 'Sends your mix to a link anyone opens in the browser, and lets a guest DJ steer one deck.',
    adds: 'LIVE and JOIN in the top bar',
    pages: [],
    desktop: true,
    load: () => import('./ext/live'),
  },
  {
    id: 'downloads',
    name: 'Downloads',
    supplier: 'RiddimX',
    sector: 'Sources',
    icon: 'download',
    about: 'Paste a link (Dropbox, Drive, an audio file, or your own servers) and the track goes into the library.',
    adds: 'Download tab',
    pages: ['download'],
    load: () => import('./ext/downloads'),
  },
]

export type ExtensionStatus = 'off' | 'loading' | 'on' | 'error'

/** What the core calls without knowing who answers. */
export const hooks: {
  /** PANIC: everything an extension plays is cut. */
  panic: Set<() => void>
  /** A MIDI keyboard given to instruments: its notes go there and trigger nothing else. */
  sink: MidiSink | null
  /** More for the menu of a track in the library. */
  trackMenu: Set<(entry: Entry) => RowMenuItem>
} = { panic: new Set(), sink: null, trackMenu: new Set() }

const LS = 'vx_extensions'
const ALL = EXTENSIONS.map((e) => e.id)
/** What was a part of the app before it became an extension. */
const OLD = EXTENSIONS.filter((e) => !e.fresh).map((e) => e.id)

/** Whether it can work in this copy of the app. */
export const available = (e: Extension): boolean => !e.desktop || 'vxDesktop' in window

/** `seen`: the extensions this DJ's app already knew about, installed or not. */
interface Saved {
  on: ExtensionId[]
  seen: ExtensionId[]
}

function restore(): Saved {
  try {
    const text = localStorage.getItem(LS)
    // Used before there were extensions: what was in the app stays in it. A new install starts light.
    // (Read before anything else of the app writes: main.tsx imports this file first.)
    if (!text) return Object.keys(localStorage).some((k) => k.startsWith('vx_')) ? { on: OLD, seen: ALL } : { on: [], seen: ALL }
    const saved = JSON.parse(text)
    // The first version of the list held only the installed ones, of these two.
    const { on, seen }: Saved = Array.isArray(saved) ? { on: saved, seen: ['jam', 'downloads'] } : saved
    // One not seen before was part of the app until now: it stays (a fresh one never was).
    return { on: ALL.filter((id) => on.includes(id) || (OLD.includes(id) && !seen.includes(id))), seen: ALL }
  } catch {
    return { on: OLD, seen: ALL }
  }
}

interface ExtensionsState {
  status: Record<ExtensionId, ExtensionStatus>
  progress: Partial<Record<ExtensionId, number>> // 0..1, while it downloads
  problem: Partial<Record<ExtensionId, string>> // why it is not on
}

class Extensions extends Store<ExtensionsState> {
  private code = new Map<ExtensionId, ExtensionCode>()
  private turn = new Map<ExtensionId, number>() // the last install or remove: an older one no longer counts

  constructor() {
    const { on } = restore()
    super({
      status: Object.fromEntries(EXTENSIONS.map((e) => [e.id, on.includes(e.id) && available(e) ? 'loading' : 'off'])) as Record<ExtensionId, ExtensionStatus>,
      progress: {},
      problem: {},
    })
    this.save(on)
  }

  /** Loads what is installed. Once, when the app starts. */
  start(): void {
    for (const e of EXTENSIONS) if (this.state.status[e.id] !== 'off') void this.bring(e, false)
  }

  /** Whether a page exists in this copy of the app (its code may still be on its way). */
  has(page: ExtensionPage): boolean {
    return EXTENSIONS.some((e) => e.pages.includes(page) && this.state.status[e.id] !== 'off')
  }

  /** The page itself, once loaded. */
  page(page: ExtensionPage): ComponentType | null {
    const ext = EXTENSIONS.find((e) => e.pages.includes(page))
    return (ext && this.state.status[ext.id] === 'on' && this.code.get(ext.id)?.pages[page]) || null
  }

  /** What goes beside the name of its tab. */
  badge(page: ExtensionPage): ComponentType | null {
    const ext = EXTENSIONS.find((e) => e.pages.includes(page))
    return (ext && this.state.status[ext.id] === 'on' && this.code.get(ext.id)?.badges?.[page]) || null
  }

  /** What the installed extensions show in a place that is always on screen. */
  parts(place: ExtensionPart): { id: ExtensionId; Part: ComponentType }[] {
    return EXTENSIONS.flatMap(({ id }) => {
      const Part = this.state.status[id] === 'on' ? this.code.get(id)?.parts?.[place] : undefined
      return Part ? [{ id, Part }] : []
    })
  }

  async install(id: ExtensionId): Promise<void> {
    const status = this.state.status[id]
    const ext = EXTENSIONS.find((e) => e.id === id)!
    if (status === 'on' || status === 'loading' || !available(ext)) return
    const done = this.bring(ext, true)
    this.save()
    await done
  }

  /** Takes it off, or gives up its install; the reason when it cannot go now. Its settings stay for when it comes back. */
  remove(id: ExtensionId): string | null {
    const code = this.code.get(id)
    const status = this.state.status[id]
    if (status === 'off') return null
    const why = (status === 'on' && code?.busy?.()) || null
    if (why) return why
    this.turn.set(id, (this.turn.get(id) ?? 0) + 1)
    this.mark(id, 'off')
    this.save()
    void Promise.resolve(code?.stop?.()).catch((e) => console.error('extension', id, e))
    return null
  }

  private async bring(ext: Extension, asked: boolean): Promise<void> {
    const { id, name, mb } = ext
    const turn = (this.turn.get(id) ?? 0) + 1
    this.turn.set(id, turn)
    const current = () => this.turn.get(id) === turn
    let told = false
    this.mark(id, 'loading')
    try {
      const { code } = await ext.load()
      if (!current()) return
      this.code.set(id, code)
      await code.install?.((p) => {
        if (!current()) return
        // Not asked for just now (it used to be inside the app): the DJ is told what is being downloaded.
        if (!asked && !told) toast.info(name + ' is downloading', `${mb} MB, only once. It no longer comes inside the app.`, { key: 'ext-' + id })
        told = true
        this.set({ progress: { ...this.state.progress, [id]: p } })
      })
      if (!current()) return // taken off meanwhile
      code.start?.()
      this.mark(id, 'on')
    } catch (e) {
      if (!current()) return
      console.error('extension', id, e)
      const problem = e instanceof Error && e.message ? e.message : 'It did not load.'
      this.mark(id, 'error', problem)
      if (!asked) toast.warn(name + ' is not ready', problem + ' Try again in Settings → Extensions.', { key: 'ext-' + id })
    }
  }

  private mark(id: ExtensionId, status: ExtensionStatus, problem?: string): void {
    this.set({
      status: { ...this.state.status, [id]: status },
      progress: { ...this.state.progress, [id]: undefined },
      problem: { ...this.state.problem, [id]: problem },
    })
  }

  private save(on = ALL.filter((id) => this.state.status[id] !== 'off')): void {
    try {
      localStorage.setItem(LS, JSON.stringify({ on, seen: ALL } satisfies Saved))
    } catch {
      /* not remembered */
    }
  }
}

export const extensions = new Extensions()
