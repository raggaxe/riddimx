import { Store } from './store'
import type { Deck } from './engine/deck'
import { parseYouTubeId } from './engine/youtube'
import { parseSpotifyTrack } from './engine/spotify'
import { bpmStore } from './engine/bpm'
import { desktop, type ServerTrack } from './engine/ytremote'
import { knownVerdict, probeYouTube } from './engine/ytprobe'
import { loadGuard, type LoadAnswer } from './loadguard'
import { settings } from './settings'
import { toast } from './toasts'
import { tagsFromName, tagsOf } from './engine/tags'
import { covers } from './covers'
import { FEATURES } from './ui'
import { mixer } from './engine/mixer'
import { measureBpm } from './engine/analysisworker'
import { detectKey } from './engine/key'
import { groupRiddims, riddimPrint, type RiddimPrint } from './engine/riddim'
import { Cancelled, fileId, setUrgent, stemsModel, stemsFor, warmStems } from './engine/ai/stems'
import { MODEL } from './engine/ai/demucs'
import { KARAOKE_RATE, KARAOKE_TAG } from './engine/ai/karaoke'
import { canSplitVox, hasVox, splitVox } from './engine/ai/vocalsplit'
import { aiModels, canSeparate } from './engine/ai/models'

export interface Entry {
  id: string
  kind: 'local' | 'youtube' | 'spotify'
  title: string
  artist: string
  file?: File // local only, once opened in this session
  path?: string // local, desktop app: where the file is on disk, so it can be opened again next time
  ref?: string // YouTube video id / Spotify track id
  linked?: string // Spotify: id of the DJ's own file of this track, which goes on the deck instead
  noAutoLink?: boolean // the DJ unlinked it: the music folder leaves it alone
  list?: string // the list (folder) it was filed under, if any
  bpm?: number // local files: measured when added
  key?: string // local files: measured when added
  duration?: number // seconds (links: once played on a deck)
  riddim?: RiddimPrint | null // local files: what its instrumental sounds like (null = measured, no tempo)
  riddimSolo?: boolean // the DJ said it is not part of the riddim it was grouped in
  size?: number // local files: bytes, to tell the same file added twice
  album?: string // local files: from the tags
  albumArtist?: string // local files: the album's own artist, when the tags give one
  tagged?: boolean | number // local files: tags read (TAGS = title, artist, album and cover picture)
  stems?: string // local files, desktop app: the model that separated its AI stems, or 'error' (until then it plays its original sound)
  vox?: string // its AI vocal split into LEAD and BACKING: the model that did it, or 'error'
  srv?: string // on the DJ's own server: its id there (serverlib.ts). With no path it is only there, and comes over when it is loaded
  at?: number // when it was added to the library, or to the server (ms)
}

/** Versions of the same instrumental, found by listening (see engine/riddim.ts). */
export interface Riddim {
  key: string // stable id: the id of its oldest member
  name: string
  members: string[] // entry ids, in library order
}

interface LibraryState {
  entries: Entry[]
  lists: string[]
  error: string | null
  checking: boolean // a pasted link is being checked before it is added
  analyzing: string | null // id of the file being measured now
  onDeck: Record<string, string> // deck name → id of the entry last loaded there
  played: string[] // ids played on a deck (on air) this set, in order
  playedAt: Record<string, number> // id → when it started playing (ms)
  riddims: Riddim[]
  riddimView: string | null // riddim shown in the library (key), null = the normal lists
  separating: string | null // id of the file whose stems are being separated now
  sepProgress: number // 0..1, of that file
  progress: Record<string, number> // id → 0..1 of every separation under way (one overtaken by a deck waits)
  voxProgress: Record<string, number> // id → 0..1 of its voice being split into LEAD and BACKING by the queue
  stemsWaiting: string[] // ids of files not checked yet or with no stems yet, in order
  stemsUpgrade: string[] // ids of files playing with stems by an older model, to separate again when nothing waits
  voxWaiting: string[] // ids of files with stems whose vocal is not split into LEAD and BACKING yet
  missing: string[] // ids of files no longer where they were on disk (moved, renamed or deleted)
  serverOn: boolean // the DJ's server answers: what is only there can be loaded
}

/** Drag type of a library row being dragged onto a deck (the data is the entry id). */
export const ENTRY_DRAG = 'application/x-vx-entry'

/** What reading a file's tags gets now (3: title, artist, album, cover and size); older reads are done again once. */
const TAGS = 3

const LS_PLAYED = 'vx_played'
/** Played marks last through a restart in the same night; after this long without playing, a new set starts clean. */
const SET_GAP = 6 * 3600_000

function loadPlayed(): { played: string[]; playedAt: Record<string, number> } {
  try {
    const saved = JSON.parse(localStorage.getItem(LS_PLAYED) || 'null') as { played: string[]; playedAt: Record<string, number> } | null
    if (!saved?.played?.length) return { played: [], playedAt: {} }
    const last = Math.max(...Object.values(saved.playedAt ?? {}), 0)
    return Date.now() - last < SET_GAP ? { played: saved.played, playedAt: saved.playedAt ?? {} } : { played: [], playedAt: {} }
  } catch {
    return { played: [], playedAt: {} }
  }
}

function savePlayed(played: string[], playedAt: Record<string, number>): void {
  try {
    localStorage.setItem(LS_PLAYED, JSON.stringify({ played, playedAt }))
  } catch {
    /* kept for this run only */
  }
}

const LS_KEY = 'vx_links'
const LS_LISTS = 'vx_lists'
const LS_RIDDIM_NAMES = 'vx_riddim_names'
const LS_HIDDEN = 'vx_srv_hidden'
const LS_SRV_LISTS = 'vx_srv_lists' // playlists of the server already made into lists here

function savedSet(key: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(key) || '[]')
  } catch {
    return []
  }
}

/** Riddim grouping is set aside for now: no listening in the background, nothing shown. */
export const RIDDIMS_ON = false

/** Names the DJ gave to riddims, by the id of one of their versions. */
function riddimNames(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(LS_RIDDIM_NAMES) || '{}')
  } catch {
    return {}
  }
}

function loadLists(): string[] {
  try {
    return JSON.parse(localStorage.getItem(LS_LISTS) || '[]')
  } catch {
    return []
  }
}
const AUDIO_EXT = /\.(mp3|wav|flac|m4a|aac|ogg|oga|opus|aiff?|webm)$/i

function loadLinks(): Entry[] {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '[]')
  } catch {
    return []
  }
}

class Library extends Store<LibraryState> {
  constructor() {
    super({
      entries: loadLinks(),
      lists: loadLists(),
      error: null,
      checking: false,
      analyzing: null,
      onDeck: {},
      ...loadPlayed(),
      riddims: [],
      riddimView: null,
      separating: null,
      sepProgress: 0,
      progress: {},
      voxProgress: {},
      stemsWaiting: [],
      stemsUpgrade: [],
      voxWaiting: [],
      missing: [],
      serverOn: false,
    })
    this.regroup()
    // Files moved away from where they were: shown as missing until the DJ relinks them. Checked again
    // whenever the app comes back to the front (the DJ may have just moved a folder back).
    void this.checkMissing()
    window.addEventListener('focus', () => void this.checkMissing())
    // The same file on disk listed twice (from before duplicates were checked): the first one stays.
    queueMicrotask(() => {
      const seen = new Set<string>()
      for (const e of [...this.state.entries]) {
        if (e.kind !== 'local' || !e.path) continue
        if (seen.has(e.path)) this.dropCopyByPath(e.id)
        else seen.add(e.path)
      }
    })
    // Already known as blocked: out at once; the others are checked a little after start-up.
    queueMicrotask(() => this.dropBlocked(this.state.entries.filter((e) => e.kind === 'youtube' && e.ref && knownVerdict(e.ref) === 'blocked')))
    window.setTimeout(() => void this.sweepYouTube(), 6000)
    window.setTimeout(() => void this.tagOld(), 4000)
    // The AI models came (AI Stems, at start or installed now) or went away.
    aiModels.subscribe(() => (canSeparate() ? this.separateAll() : this.set({ stemsWaiting: [], stemsUpgrade: [], voxWaiting: [] })))
    // Find the BPM of every saved clip up front, so it is known before the clip reaches a deck.
    for (const e of this.state.entries) this.lookup(e)
    // Files saved without their measurements (added before this existed) are measured in the background.
    // Also files measured before riddims existed, so they find their versions.
    this.measure(
      this.state.entries
        .filter((e) => e.kind === 'local' && !this.remote(e) && (e.duration === undefined || (RIDDIMS_ON && e.duration > 40 && e.riddim === undefined)))
        .map((e) => e.id),
    )
  }

  private queue: string[] = []
  private measuring = false

  /** BPM, key and length of local files, one at a time, without holding up the app. */
  private measure(ids: string[]): void {
    this.queue.push(...ids)
    if (!this.measuring) void this.drain()
  }

  /** The track on this deck started playing: it counts as played (once; the first time is kept). */
  markPlayed(deckName: string): void {
    const id = this.state.onDeck[deckName]
    if (!id || this.state.played.includes(id) || !this.byId(id)) return
    this.set({ played: [...this.state.played, id], playedAt: { ...this.state.playedAt, [id]: Date.now() } })
    savePlayed(this.state.played, this.state.playedAt)
  }

  /** A new set: nothing counts as played any more. */
  clearPlayed(): void {
    this.set({ played: [], playedAt: {} })
    savePlayed([], {})
  }

  /** File name without its extension: what a local entry is called until its tags are read. */
  private static fileTitle(e: Entry): string {
    const name = e.file?.name ?? e.path?.split(/[\\/]/).pop() ?? ''
    return name.replace(/\.[^.]+$/, '')
  }

  /** Title, artist and album from the file's tags, else from an "Artist - Title" name. Never over a name the DJ gave. */
  private applyTags(entry: Entry, bytes: ArrayBuffer): void {
    const current = this.byId(entry.id)
    if (!current) return
    const fromFile = tagsOf(bytes)
    const fromName = tagsFromName(Library.fileTitle(current))
    const untouched = !current.title || current.title === Library.fileTitle(current)
    const title = untouched ? fromFile.title || (fromFile.artist ? undefined : fromName.title) : undefined
    const artist = current.artist ? undefined : fromFile.artist || fromName.artist
    this.patchEntry(entry.id, {
      size: bytes.byteLength,
      tagged: TAGS,
      ...(title ? { title } : {}),
      ...(artist ? { artist } : {}),
      ...(fromFile.album && !current.album ? { album: fromFile.album } : {}),
      ...(fromFile.albumArtist && !current.albumArtist ? { albumArtist: fromFile.albumArtist } : {}),
    })
    if (this.dropCopy(entry.id)) return
    void covers.take(entry.id, bytes)
  }

  /** Files added before tags were read: each one read once, in the background, a little after start-up. */
  private async tagOld(): Promise<void> {
    const todo = this.state.entries.filter((e) => e.kind === 'local' && e.tagged !== TAGS && (e.file || e.path))
    for (const e of todo) {
      if (this.measuring) await new Promise((r) => setTimeout(r, 2000))
      try {
        const bytes = e.file ? await e.file.arrayBuffer() : e.path && desktop ? (await desktop.readAudio(e.path))?.slice().buffer : null
        if (bytes) this.applyTags(e, bytes)
        else this.patchEntry(e.id, { tagged: TAGS })
      } catch {
        this.patchEntry(e.id, { tagged: TAGS })
      }
      await new Promise((r) => setTimeout(r, 50))
    }
  }

  private async drain(): Promise<void> {
    this.measuring = true
    while (this.queue.length) {
      const id = this.queue.shift()!
      const entry = this.byId(id)
      if (!entry || entry.kind !== 'local') continue
      this.set({ analyzing: id })
      try {
        const bytes = await this.bytesOf(entry)
        if (bytes) {
          if (entry.tagged !== TAGS) this.applyTags(entry, bytes) // before decoding: that empties the bytes
          const buffer = await mixer.ctx.decodeAudioData(bytes)
          // Each result goes on the row as soon as it is known; the length last (it marks the file as measured).
          const bpm = entry.bpm ?? (await measureBpm(buffer))
          if (bpm) this.patchEntry(id, { bpm })
          const key = entry.key ?? (await detectKey(buffer))
          if (key) this.patchEntry(id, { key })
          const riddim = RIDDIMS_ON ? await riddimPrint(buffer, bpm ?? null) : entry.riddim
          this.patchEntry(id, { duration: buffer.duration, riddim })
          this.regroup()
        }
      } catch {
        this.patchEntry(id, { duration: 0 }) // unreadable: do not try again every start
      }
      await new Promise((r) => setTimeout(r, 40))
    }
    this.set({ analyzing: null })
    this.measuring = false
  }

  /** The file's bytes: from this session's file, or from where it is on disk. */
  private async bytesOf(entry: Entry): Promise<ArrayBuffer | null> {
    if (entry.file) return entry.file.arrayBuffer()
    if (entry.path && desktop) return ((await desktop.readAudio(entry.path))?.slice().buffer as ArrayBuffer | undefined) ?? null
    return null
  }

  // ───────────────────────── AI stems ─────────────────────────

  /** Whether the file is still waiting for its AI stems (with AI Stems only; links never wait). */
  waitingStems(entry: Entry): boolean {
    return entry.kind === 'local' && !this.remote(entry) && this.reachable(entry) && canSeparate() && !entry.stems
  }

  /** The track can be reached: links always; files when open in this session or still where they were on disk. */
  reachable(entry: Entry): boolean {
    return entry.kind !== 'local' || !!entry.file || (!!entry.path && !this.isMissing(entry)) || (this.remote(entry) && this.state.serverOn)
  }

  /** A track that is on the DJ's server and not (or no longer) on this computer. */
  remote(entry: Entry): boolean {
    return !!entry.srv && !entry.file && (!entry.path || this.state.missing.includes(entry.id))
  }

  /** A file the library knows by its place on disk, and it is not there any more. */
  isMissing(entry: Entry): boolean {
    return entry.kind === 'local' && !entry.file && !entry.srv && this.state.missing.includes(entry.id)
  }

  /** Looks on disk for every file known by its place: the ones no longer there are marked missing. */
  async checkMissing(): Promise<void> {
    if (!desktop?.filesExist) return
    const local = this.state.entries.filter((e) => e.kind === 'local' && e.path && !e.file)
    const there = await desktop.filesExist(local.map((e) => e.path!)).catch(() => null)
    if (!there) return
    const missing = local.filter((_, i) => !there[i]).map((e) => e.id)
    if (missing.join() !== this.state.missing.join()) this.set({ missing })
  }

  /**
   * Relink: the DJ picks the folder the missing files moved to (subfolders too). Each missing file is
   * found there by its file name; when several have that name, the one of the same size. Stems, BPM and
   * key are kept: they belong to the file's content, not to its place.
   */
  async relink(): Promise<void> {
    if (!desktop?.relinkPick) return
    await this.checkMissing()
    const before = this.state.missing.length
    if (!before) {
      toast.info('No missing tracks', 'Every file is where the library expects it.')
      return
    }
    const picked = await desktop.relinkPick()
    if (!picked) return
    const nameOf = (p: string) => p.split(/[\\/]/).pop()!.toLowerCase()
    const byName = new Map<string, { path: string; size: number }[]>()
    for (const f of picked.files) byName.set(nameOf(f.path), [...(byName.get(nameOf(f.path)) ?? []), f])
    const taken = new Set(this.state.entries.filter((e) => e.path && !this.isMissing(e)).map((e) => e.path!))
    const moved: string[] = []
    const entries = this.state.entries.map((e) => {
      if (!e.path || !this.isMissing(e)) return e
      let found = (byName.get(nameOf(e.path)) ?? []).filter((f) => !taken.has(f.path))
      const same = found.filter((f) => f.size === e.size)
      if (same.length) found = same
      if (found.length !== 1) return e // not there, or several with that name and none of the same size
      taken.add(found[0].path)
      moved.push(e.id)
      return { ...e, path: found[0].path }
    })
    if (moved.length) this.commit(entries, null)
    await this.checkMissing()
    const left = this.state.missing.length
    if (!moved.length) toast.warn('No missing track found there', 'None of their files is in "' + picked.folder + '" or its folders.')
    else toast.info('Relinked ' + moved.length + ' of ' + before + ' missing tracks', left ? left + ' still missing: their files are not in that folder.' : undefined)
    // While missing they could not be read: what failed meanwhile is done now.
    const back = this.state.entries.filter((e) => moved.includes(e.id))
    this.separate(back.filter((e) => !e.stems || e.stems === 'error').map((e) => e.id))
    this.upgrade(back.filter((e) => e.stems && e.stems !== 'error' && e.stems !== MODEL).map((e) => e.id))
    this.measure(back.filter((e) => e.duration === undefined).map((e) => e.id))
  }

  /**
   * Every file gets its AI stems in the background as soon as it is in the library; it plays its original
   * sound meanwhile. Files with stems by an older model use those while they are separated again,
   * after the new ones; failed ones are tried again.
   */
  private separateAll(): void {
    const files = this.state.entries.filter((e) => e.kind === 'local' && (e.path || e.file))
    const local = files.filter((e) => e.stems !== MODEL)
    this.separate(local.filter((e) => !e.stems || e.stems === 'error').map((e) => e.id))
    this.upgrade(local.filter((e) => e.stems && e.stems !== 'error').map((e) => e.id))
    // Every file with stems gets LEAD and BACKING too (failed ones are tried again); the others once
    // their stems are done.
    this.splitVoices(files.filter((e) => e.stems && e.stems !== 'error' && e.vox !== KARAOKE_TAG).map((e) => e.id))
  }

  /** Also without the models: a file new here may have stems stored, or made by the DJ's server. */
  private separate(ids: string[]): void {
    if (!desktop?.stemsSave) return
    const fresh = ids.filter((id) => !this.state.stemsWaiting.includes(id) && id !== this.state.separating)
    if (!fresh.length) return
    this.set({ stemsWaiting: [...this.state.stemsWaiting, ...fresh] })
    warmStems()
    if (!this.splitting) void this.splitAll()
  }

  private upgrade(ids: string[]): void {
    if (!canSeparate()) return
    const fresh = ids.filter((id) => !this.state.stemsUpgrade.includes(id) && id !== this.state.separating)
    if (!fresh.length) return
    this.set({ stemsUpgrade: [...this.state.stemsUpgrade, ...fresh] })
    if (!this.splitting) void this.splitAll()
  }

  /** Files whose voice is split into LEAD and BACKING after their stems: in the same queue, after the files with no stems. */
  private splitVoices(ids: string[]): void {
    if (!canSplitVox()) return
    const fresh = ids.filter((id) => !this.state.voxWaiting.includes(id))
    if (!fresh.length) return
    this.set({ voxWaiting: [...this.state.voxWaiting, ...fresh] })
    if (!this.splitting) void this.splitAll()
  }

  /** One file's LEAD and BACKING (split from its stored VOCAL stem and stored, or already there). */
  private async splitVoice(id: string): Promise<void> {
    const entry = this.byId(id)
    if (!entry || entry.kind !== 'local' || !entry.stems || entry.stems === 'error' || entry.vox === KARAOKE_TAG || this.isMissing(entry)) return
    let result = 'error'
    try {
      const bytes = await this.bytesOf(entry)
      if (!bytes) return
      const sha = await fileId(bytes)
      if (!(await hasVox(sha))) {
        const files = await desktop?.stemsCached(sha)
        if (!files) return // its stems are not stored (any more): split again with them
        // Decoded at the model's own rate (the stored stems are 44.1 kHz): no resampling on the way in.
        const vocals = await new OfflineAudioContext(2, 1, KARAOKE_RATE).decodeAudioData(files.vocals.slice().buffer)
        await splitVox(sha, vocals, (p) => this.progressed(id, p, 'voxProgress'))
      }
      if (await hasVox(sha)) result = KARAOKE_TAG
    } catch (e) {
      if (e instanceof Cancelled) return
      console.warn('Vocal split failed', entry.title, e)
    } finally {
      this.progressed(id, null, 'voxProgress')
    }
    if (this.byId(id)) this.patchEntry(id, { vox: result })
  }

  private splitting = false
  private checked = new Set<string>() // waiting files already looked at and found without stems

  /**
   * The background queue, one file at a time (each takes the whole GPU). First the files with no stems
   * at all: one whose stored stems are by an older model uses those and goes to the upgrade queue,
   * separated again only when nothing else waits. Tracks on the decks overtake this queue (urge).
   */
  private async splitAll(): Promise<void> {
    this.splitting = true
    while (this.state.stemsWaiting.length || this.state.stemsUpgrade.length || this.state.voxWaiting.length) {
      // LEAD and BACKING come after the files with no stems, before the ones made again by a newer model.
      if (!this.state.stemsWaiting.length && this.state.voxWaiting.length) {
        const [next, ...others] = this.state.voxWaiting
        this.set({ voxWaiting: others })
        await this.splitVoice(next)
        continue
      }
      const upgrading = !this.state.stemsWaiting.length
      const [id, ...rest] = upgrading ? this.state.stemsUpgrade : this.state.stemsWaiting
      this.set(upgrading ? { stemsUpgrade: rest } : { stemsWaiting: rest })
      const entry = this.byId(id)
      // A missing file waits for Relink, which puts it back in the queue.
      if (!entry || entry.kind !== 'local' || entry.stems === MODEL || this.isMissing(entry)) continue
      let result = entry.stems && entry.stems !== 'error' ? entry.stems : 'error'
      try {
        const bytes = await this.bytesOf(entry)
        if (bytes) {
          const sha = await fileId(bytes)
          const stored = await stemsModel(sha)
          if (stored === MODEL) result = MODEL
          else if (!stored && !upgrading && !this.checked.has(id) && !this.asked.has(id) && rest.length) {
            // Nothing stored: separated after every other waiting file has been looked at (that takes
            // seconds, and frees the ones whose stems are already there).
            this.checked.add(id)
            this.set({ stemsWaiting: [...this.state.stemsWaiting, id] })
            continue
          } else if (stored && !upgrading) {
            // Good enough to play with now; separated again later.
            result = stored
            this.upgrade([id])
          } else {
            const done = await this.split(id, sha, bytes, true)
            if (done === 'dropped') {
              this.checked.delete(id) // no models: it is queued again when they come
              continue
            }
            if (done === 'done') result = MODEL
          }
        }
      } catch (e) {
        console.warn('AI stems failed', entry.title, e)
      }
      this.checked.delete(id)
      if (!this.byId(id)) continue // removed meanwhile
      // New stems replace the stored ones, LEAD and BACKING with them: made again from the new VOCAL.
      const fresh = result !== entry.stems
      this.patchEntry(id, fresh ? { stems: result, vox: undefined } : { stems: result })
      if (result !== 'error' && (fresh || this.byId(id)?.vox !== KARAOKE_TAG)) this.splitVoices([id])
    }
    this.splitting = false
  }

  /** One file's stems (separated and stored, or already there), with the progress on its row. */
  private async split(id: string, sha: string, bytes: ArrayBuffer, queued: boolean): Promise<'done' | 'error' | 'dropped'> {
    try {
      const files = await stemsFor(sha, () => mixer.ctx.decodeAudioData(bytes), (p) => this.progressed(id, p), queued)
      return files ? 'done' : 'error'
    } catch (e) {
      if (e instanceof Cancelled) return 'dropped'
      console.warn('AI stems failed', this.byId(id)?.title, e)
      return 'error'
    } finally {
      this.progressed(id, null)
    }
  }

  /** A separation's progress on its row: the stems ('progress') or LEAD and BACKING ('voxProgress'). */
  private progressed(id: string, p: number | null, map: 'progress' | 'voxProgress' = 'progress'): void {
    const progress = { ...this.state[map] }
    if (p !== null) {
      progress[id] = p
      this.set({ [map]: progress, separating: id, sepProgress: p })
      return
    }
    if (!(id in progress)) return
    delete progress[id]
    const rest = { ...(map === 'progress' ? this.state.voxProgress : this.state.progress), ...progress }
    const other = this.state.separating === id ? (Object.keys(rest)[0] ?? null) : this.state.separating
    this.set({ [map]: progress, separating: other, sepProgress: other ? rest[other] : 0 })
  }

  /** Next in the library's own queue (it went on a deck). */
  private asked = new Set<string>() // never put off by the first pass over the queue

  private hurry(id: string): void {
    this.asked.add(id)
    const rest = this.state.stemsWaiting.filter((x) => x !== id)
    if (rest.length !== this.state.stemsWaiting.length) this.set({ stemsWaiting: [id, ...rest] })
  }

  private onDecks: { deck: string; sha: string }[] = [] // in the order they were loaded

  private urgentFor(deck: string, sha: string | null): void {
    this.onDecks = this.onDecks.filter((d) => d.deck !== deck)
    if (sha) this.onDecks.push({ deck, sha })
    setUrgent([...new Set(this.onDecks.map((d) => d.sha))])
  }

  /** A track has just gone on a deck: its tempo, key and stems go ahead of everything waiting. */
  private async urge(entry: Entry, deck: string): Promise<void> {
    this.urgentFor(deck, null) // what was on this deck is no longer in a hurry
    if (entry.kind !== 'local') return
    const at = this.queue.indexOf(entry.id)
    if (at > 0) this.queue.unshift(...this.queue.splice(at, 1))
    if (!desktop?.stemsSave) return
    this.hurry(entry.id)
    try {
      const bytes = await this.bytesOf(entry)
      if (!bytes || this.state.onDeck[deck] !== entry.id) return
      const sha = await fileId(bytes)
      if (this.state.onDeck[deck] !== entry.id) return
      this.urgentFor(deck, sha)
      const now = this.byId(entry.id)
      if (!now || (now.stems && now.stems !== 'error')) return // it has stems to play with
      const stored = await stemsModel(sha)
      let result = stored
      if (!result) {
        const done = await this.split(entry.id, sha, bytes, false)
        if (done === 'dropped') return
        result = done === 'done' ? MODEL : 'error'
      }
      if (!this.byId(entry.id)) return
      this.set({ stemsWaiting: this.state.stemsWaiting.filter((x) => x !== entry.id) })
      this.patchEntry(entry.id, { stems: result })
      if (stored && stored !== MODEL) this.upgrade([entry.id])
      if (result !== 'error') this.splitVoices([entry.id])
    } catch (e) {
      console.warn('AI stems failed', entry.title, e) // stays in the queue
    }
  }

  // ───────────────────────── riddims ─────────────────────────

  /** Puts the versions of each instrumental together again (after a file is measured or changed). */
  private regroup(): void {
    if (!RIDDIMS_ON) return
    const prints: Record<string, RiddimPrint> = {}
    for (const e of this.state.entries) if (e.kind === 'local' && e.riddim && !e.riddimSolo) prints[e.id] = e.riddim
    const order = new Map(this.state.entries.map((e, i) => [e.id, i]))
    const names = riddimNames()
    const riddims = groupRiddims(prints).map((members) => {
      members.sort((a, b) => order.get(a)! - order.get(b)!)
      const key = members[0]
      const named = members.map((id) => names[id]).find(Boolean)
      const shortest = members.map((id) => this.byId(id)!.title).sort((a, b) => a.length - b.length)[0]
      return { key, name: named ?? 'Riddim of ' + shortest, members }
    })
    this.set({ riddims })
  }

  /** The riddim a track is in, if any. */
  riddimOf(id: string): Riddim | null {
    return this.state.riddims.find((r) => r.members.includes(id)) ?? null
  }

  /** Shows a riddim's versions in the library (null: back to the normal lists). */
  showRiddim(key: string | null): void {
    this.set({ riddimView: key })
  }

  renameRiddim(key: string, name: string): void {
    const r = this.state.riddims.find((x) => x.key === key)
    if (!r || !name.trim()) return
    const names = riddimNames()
    for (const id of r.members) delete names[id]
    names[r.key] = name.trim()
    try {
      localStorage.setItem(LS_RIDDIM_NAMES, JSON.stringify(names))
    } catch {
      /* not remembered */
    }
    this.regroup()
  }

  /** "Not this riddim": the track leaves its group (and will not be grouped again). */
  leaveRiddim(id: string): void {
    this.patchEntry(id, { riddimSolo: true })
    this.regroup()
  }

  private patchEntry(id: string, change: Partial<Entry>): void {
    this.commit(
      this.state.entries.map((e) => (e.id === id ? { ...e, ...change } : e)),
      this.state.error,
    )
  }

  private commit(entries: Entry[], error: string | null = null): void {
    this.set({ entries, error })
    // Local files are kept only when their place on disk is known (desktop app).
    const links = entries.filter((e) => e.kind !== 'local' || e.path || e.srv).map(({ file: _file, ...rest }) => rest)
    localStorage.setItem(LS_KEY, JSON.stringify(links))
  }

  /**
   * Adds audio files; one already in the library (same place on disk, or the same file copied
   * elsewhere: same name and size) is not added again, its entry is returned instead.
   */
  addFiles(files: Iterable<File>): Entry[] {
    const added: Entry[] = []
    const result: Entry[] = []
    const skipped: string[] = []
    for (const file of files) {
      if (!file.type.startsWith('audio/') && !AUDIO_EXT.test(file.name)) continue
      const path = desktop?.pathOf(file) ?? undefined
      const known = this.sameFile(path, file.name, file.size, added)
      if (known) {
        // Same file again: it keeps its entry (and gets the file back if it had lost it).
        if (!known.file && this.byId(known.id)) this.patchEntry(known.id, { file, ...(path && !known.path ? { path } : {}) })
        result.push(this.byId(known.id) ?? known)
        skipped.push(known.title)
        continue
      }
      const entry: Entry = { id: crypto.randomUUID(), kind: 'local', title: file.name.replace(/\.[^.]+$/, ''), artist: '', file, path, size: file.size, at: Date.now() }
      added.push(entry)
      result.push(entry)
    }
    if (added.length) {
      this.commit([...this.state.entries, ...added])
      this.measure(added.map((e) => e.id))
      this.separate(added.map((e) => e.id))
    }
    if (skipped.length) {
      toast.info(
        skipped.length === 1 ? 'Already in the library' : skipped.length + ' already in the library',
        skipped.length === 1 ? '"' + skipped[0] + '" is there once: not added again.' : 'Those files are there once: not added again.',
        { key: 'dup-add' },
      )
    }
    return result
  }

  /** The library's entry for this file, if it is already there: same path, or same file name and size. */
  private sameFile(path: string | undefined, name: string, size: number | undefined, extra: Entry[] = []): Entry | undefined {
    const fileName = name.split(/[\\/]/).pop()!.toLowerCase()
    return [...this.state.entries, ...extra].find(
      (e) =>
        e.kind === 'local' &&
        ((path && e.path === path) ||
          (size !== undefined && e.size === size && (e.file?.name ?? e.path?.split(/[\\/]/).pop() ?? '').toLowerCase() === fileName)),
    )
  }

  /**
   * Copies that got in before this check: once a file's size is known, a later copy of an earlier entry
   * leaves the library (the earlier one keeps its list, played mark and stems), with one message.
   */
  private dropCopy(id: string): boolean {
    const e = this.byId(id)
    if (!e || e.kind !== 'local' || e.size === undefined) return false
    const nameOf = (x: Entry) => (x.file?.name ?? x.path?.split(/[\\/]/).pop() ?? '').toLowerCase()
    const other = this.state.entries.find(
      (x) => x.id !== id && x.kind === 'local' && ((!!x.path && x.path === e.path) || (x.size === e.size && nameOf(x) === nameOf(e))),
    )
    if (!other) return false
    const [keep, drop] = this.state.entries.indexOf(other) < this.state.entries.indexOf(e) ? [other, e] : [e, other]
    if (Object.values(this.state.onDeck).includes(drop.id)) return false // on a deck now: sorted out next time
    this.patchEntry(keep.id, { list: keep.list ?? drop.list, srv: keep.srv ?? drop.srv })
    this.patchEntry(drop.id, { srv: undefined }) // a copy, not a track the DJ took out
    this.remove(drop.id)
    this.copies.push(drop.title)
    window.clearTimeout(this.copiesTimer)
    this.copiesTimer = window.setTimeout(() => {
      const n = this.copies.length
      toast.info(n === 1 ? 'Duplicate removed' : n + ' duplicates removed', (n === 1 ? '"' + this.copies[0] + '" was' : 'Those tracks were') + ' in the library twice: one copy is kept.', {
        key: 'dup-clean',
      })
      this.copies = []
    }, 1500)
    return drop.id === id
  }
  private dropCopyByPath(id: string): void {
    const e = this.byId(id)
    const first = e && this.state.entries.find((x) => x.kind === 'local' && x.path === e.path)
    if (!e || !first || first.id === id) return
    if (e.list && !first.list) this.patchEntry(first.id, { list: e.list })
    this.remove(id)
    this.copies.push(e.title)
    window.clearTimeout(this.copiesTimer)
    this.copiesTimer = window.setTimeout(() => {
      const n = this.copies.length
      toast.info(n === 1 ? 'Duplicate removed' : n + ' duplicates removed', 'One copy of each is kept.', { key: 'dup-clean' })
      this.copies = []
    }, 1500)
  }
  private copies: string[] = []
  private copiesTimer = 0

  /** Accepts a YouTube or Spotify track link; returns the (new or existing) entry. */
  addLink(url: string): Entry | null {
    const yt = parseYouTubeId(url)
    const sp = yt ? null : parseSpotifyTrack(url)
    if (sp && !FEATURES.spotify) {
      this.set({ error: "Spotify tracks can't be added for now: paste a YouTube link or drop an audio file." })
      return null
    }
    if (!yt && !sp) {
      this.set({ error: FEATURES.spotify ? 'Link not recognised. Use a YouTube video link or a Spotify track link.' : 'Link not recognised. Use a YouTube video link.' })
      return null
    }
    const kind = yt ? 'youtube' : 'spotify'
    const ref = (yt || sp)!
    const existing = this.state.entries.find((e) => e.kind === kind && e.ref === ref)
    if (existing) {
      this.set({ error: null })
      return existing
    }
    const entry: Entry = {
      id: crypto.randomUUID(),
      kind,
      ref,
      title: (yt ? 'YouTube ' : 'Spotify ') + ref,
      artist: '',
    }
    this.commit([...this.state.entries, entry])
    if (yt) void this.fetchTitle(entry)
    return entry
  }

  // ───────────────────────── the DJ's own file of a Spotify track ─────────────────────────

  /** Title, artist and length of a Spotify track, known before it ever reaches a deck. */
  describe(id: string, title: string, artist: string, duration: number): void {
    const entry = this.byId(id)
    if (!entry || entry.kind !== 'spotify' || !/^Spotify [A-Za-z0-9]{22}$/.test(entry.title)) return
    this.patchEntry(id, { title, artist, duration })
    this.lookup({ ...entry, title, artist })
  }

  /** The file linked to a Spotify entry, if it is still in the library and can be reached. */
  localFor(entry: Entry): Entry | undefined {
    const own = entry.kind === 'spotify' && entry.linked ? this.byId(entry.linked) : undefined
    return own && this.reachable(own) ? own : undefined
  }

  /** A file on disk (a download): added once, measured and split like a dropped file. */
  addPath(path: string, from: Partial<Entry> = {}): Entry {
    const known = this.state.entries.find((e) => e.kind === 'local' && e.path === path)
    if (known) return known
    // A track of the server that has come over: the same row, now with its file.
    const row = from.srv && this.state.entries.find((e) => e.srv === from.srv && this.remote(e))
    if (row) {
      this.set({ missing: this.state.missing.filter((id) => id !== row.id) })
      this.patchEntry(row.id, { path })
      this.measure([row.id]) // tags and cover; what the server measured is kept
      this.separate([row.id])
      return this.byId(row.id)!
    }
    const name = path.split(/[\\/]/).pop()!
    const entry: Entry = { id: crypto.randomUUID(), kind: 'local', title: name.replace(/\.[^.]+$/, ''), artist: '', path, at: Date.now(), ...from }
    this.commit([...this.state.entries, entry])
    this.measure([entry.id])
    this.separate([entry.id])
    return entry
  }

  /** Links a file known by its place on disk (the music folder). */
  linkPath(id: string, path: string): void {
    let own = this.state.entries.find((e) => e.kind === 'local' && e.path === path)
    if (!own) {
      const name = path.split(/[\\/]/).pop()!
      own = { id: crypto.randomUUID(), kind: 'local', title: name.replace(/\.[^.]+$/, ''), artist: this.byId(id)?.artist ?? '', path }
      this.commit([...this.state.entries, own])
      this.measure([own.id])
      this.separate([own.id])
    }
    this.patchEntry(id, { linked: own.id, noAutoLink: undefined })
  }

  /** Links a file the DJ picked or dropped. False when it is not an audio file. */
  linkFile(id: string, file: File): boolean {
    const path = desktop?.pathOf(file) ?? undefined
    const own = (path && this.state.entries.find((e) => e.kind === 'local' && e.path === path)) || this.addFiles([file])[0]
    if (!own) return false
    this.patchEntry(id, { linked: own.id, noAutoLink: undefined })
    return true
  }

  /** Back to playing through Spotify; the file stays in the library. */
  unlink(id: string): void {
    this.patchEntry(id, { linked: undefined, noAutoLink: true })
  }

  private lookup(e: Entry): void {
    const named = !/^(YouTube|Spotify) [\w-]+$/.test(e.title)
    if (e.kind === 'youtube' && e.ref && named) bpmStore.lookup('youtube:' + e.ref, e.title, e.artist)
    if (e.kind === 'spotify' && e.ref && named) bpmStore.lookup('spotify:' + e.ref, `${e.artist} - ${e.title}`, e.artist)
  }

  /**
   * Adds a link after checking it can be played here: YouTube's oEmbed answers 401 / 403 when the
   * owner does not allow the video outside youtube.com, and 404 when it is private or gone. Those
   * never enter the library. Offline, the link is added and checked when it loads.
   */
  async addLinkChecked(url: string): Promise<Entry | null> {
    const yt = parseYouTubeId(url)
    if (!yt) return this.addLink(url)
    if (this.state.entries.some((e) => e.kind === 'youtube' && e.ref === yt)) return this.addLink(url)
    this.set({ error: null, checking: true })
    let meta: { title?: string; author_name?: string } | null = null
    try {
      const video = encodeURIComponent('https://www.youtube.com/watch?v=' + yt)
      const res = await fetch('https://www.youtube.com/oembed?format=json&url=' + video)
      if (res.status === 401 || res.status === 403) {
        this.set({ checking: false, error: "Not added: this video's owner doesn't allow it to play outside YouTube." })
        return null
      }
      if (res.status === 404 || res.status === 400) {
        this.set({ checking: false, error: 'Not added: the video is private, removed or the link is wrong.' })
        return null
      }
      if (res.ok) meta = await res.json()
    } catch {
      /* offline: added, checked when it loads */
    }
    // oEmbed does not know every block (labels' music often only plays on youtube.com): try it for real.
    const verdict = await probeYouTube(yt)
    if (verdict === 'blocked') {
      this.set({ checking: false })
      toast.error(
        'Not added to the library',
        (meta?.title ? '"' + meta.title + '": its' : "This video's") + " owner only lets it play on youtube.com, so it can't play in RiddimX.",
        { key: 'yt-blocked' },
      )
      return null
    }
    if (verdict === 'gone') {
      this.set({ checking: false, error: 'Not added: the video is private, removed or the link is wrong.' })
      return null
    }
    this.set({ checking: false })
    const entry = this.addLink(url)
    if (entry && meta?.title) {
      this.rename(entry.id, meta.title, meta.author_name || '')
      this.lookup({ ...entry, title: meta.title, artist: meta.author_name || '' })
    }
    return entry
  }

  /** YouTube's public oEmbed endpoint gives title and channel without loading a player. */
  private async fetchTitle(entry: Entry): Promise<void> {
    try {
      const video = encodeURIComponent('https://www.youtube.com/watch?v=' + entry.ref)
      const res = await fetch('https://www.youtube.com/oembed?format=json&url=' + video)
      if (!res.ok) return
      const json = await res.json()
      if (!json.title) return
      this.rename(entry.id, json.title, json.author_name || '')
      this.lookup({ ...entry, title: json.title, artist: json.author_name || '' })
    } catch {
      /* offline: the title arrives when the clip is loaded on a deck */
    }
  }

  /** Create a list (folder) to file tracks under, e.g. one per event. */
  addList(name: string): void {
    const clean = name.trim()
    if (!clean || this.state.lists.includes(clean)) return
    const lists = [...this.state.lists, clean]
    localStorage.setItem(LS_LISTS, JSON.stringify(lists))
    this.set({ lists })
  }

  /** Delete a list; its tracks stay in the library, unfiled. */
  removeList(name: string): void {
    const lists = this.state.lists.filter((l) => l !== name)
    localStorage.setItem(LS_LISTS, JSON.stringify(lists))
    this.set({ lists })
    this.commit(this.state.entries.map((e) => (e.list === name ? { ...e, list: undefined } : e)))
  }

  /** File a track under a list (or under none). */
  /** Tracks of the server the DJ took out of the library: they do not come back with the next look at it. */
  private hidden = new Set<string>(savedSet(LS_HIDDEN))
  private hide(ids: string[]): void {
    ids.forEach((id) => this.hidden.add(id))
    localStorage.setItem(LS_HIDDEN, JSON.stringify([...this.hidden]))
  }
  get hiddenCount(): number {
    return this.hidden.size
  }
  unhide(): void {
    this.hidden.clear()
    localStorage.removeItem(LS_HIDDEN)
  }

  /**
   * The music on the DJ's server, in the same library as the files here: one row per track, wherever it is.
   * A file that is here too (same content, or same name and size) keeps its row; the others get one with
   * no file, brought over when it is loaded. A playlist there is a list here, until the DJ deletes it.
   */
  mergeServer(tracks: ServerTrack[], lists: { name: string; ids: string[] }[]): void {
    const seen = new Set(savedSet(LS_SRV_LISTS))
    const made = lists.filter((l) => !seen.has(l.name))
    if (made.length) {
      localStorage.setItem(LS_SRV_LISTS, JSON.stringify([...seen, ...made.map((l) => l.name)]))
      made.forEach((l) => this.addList(l.name))
    }
    const listOf = new Map<string, string>()
    for (const l of lists) if (this.state.lists.includes(l.name)) for (const id of l.ids) if (!listOf.has(id)) listOf.set(id, l.name)
    const nameOf = (s: string) => s.split(/[\\/]/).pop()!.toLowerCase().normalize()
    const byId = new Map(tracks.map((t) => [t.id, t]))
    const byFile = new Map(tracks.map((t) => [nameOf(t.name) + '|' + t.size, t]))
    const rows = new Set<string>()
    let changed = false
    const entries: Entry[] = []
    for (const e of this.state.entries) {
      if (e.kind !== 'local') {
        entries.push(e)
        continue
      }
      const file = e.path ?? e.file?.name
      const t = e.srv ? byId.get(e.srv) : file && e.size !== undefined ? byFile.get(nameOf(file) + '|' + e.size) : undefined
      if (!t || rows.has(t.id)) {
        // No longer on the server (or listed twice): its row goes, unless the file is here.
        if (e.srv && this.remote(e) && !Object.values(this.state.onDeck).includes(e.id)) changed = true
        else entries.push(e)
        continue
      }
      rows.add(t.id)
      const next: Entry = {
        ...e,
        srv: t.id,
        bpm: e.bpm ?? t.bpm ?? undefined,
        key: e.key ?? t.key ?? undefined,
        list: e.list ?? (e.srv ? undefined : listOf.get(t.id)),
        at: e.at ?? t.added * 1000,
      }
      const same = next.srv === e.srv && next.bpm === e.bpm && next.key === e.key && next.list === e.list && next.at === e.at
      if (!same) changed = true
      entries.push(same ? e : next)
    }
    for (const t of [...tracks].sort((a, b) => a.added - b.added)) {
      if (rows.has(t.id) || this.hidden.has(t.id)) continue
      changed = true
      entries.push({
        id: 'srv-' + t.id,
        kind: 'local',
        srv: t.id,
        title: t.title,
        artist: t.artist,
        size: t.size,
        duration: t.dur || undefined,
        bpm: t.bpm ?? undefined,
        key: t.key ?? undefined,
        list: listOf.get(t.id),
        at: t.added * 1000,
      })
    }
    if (changed) this.commit(entries, this.state.error)
  }

  /** The server is no longer connected: what was only there leaves the library. */
  dropServer(): void {
    const entries = this.state.entries.filter((e) => !this.remote(e))
    if (entries.length !== this.state.entries.length) this.commit(entries)
  }

  setServerOn(serverOn: boolean): void {
    if (serverOn !== this.state.serverOn) this.set({ serverOn })
  }

  /** Set by serverlib.ts: brings a track that is only on the server and puts it on the deck. */
  fetchTo: ((entry: Entry, deck: Deck, answer?: LoadAnswer) => void) | null = null

  setList(id: string, list: string | undefined): void {
    this.commit(this.state.entries.map((e) => (e.id === id ? { ...e, list } : e)))
  }

  remove(id: string): void {
    const srv = this.byId(id)?.srv
    if (srv) this.hide([srv])
    this.asked.delete(id)
    covers.forget(id)
    this.set({
      stemsWaiting: this.state.stemsWaiting.filter((x) => x !== id),
      stemsUpgrade: this.state.stemsUpgrade.filter((x) => x !== id),
      voxWaiting: this.state.voxWaiting.filter((x) => x !== id),
    })
    queueMicrotask(() => this.regroup()) // a removed version leaves its riddim
    this.commit(this.state.entries.filter((e) => e.id !== id))
  }

  /** YouTube links whose owner only allows youtube.com: out of the library, with one message. */
  dropBlocked(entries: Entry[]): void {
    if (!entries.length) return
    const ids = new Set(entries.map((e) => e.id))
    entries.forEach((e) => this.remove(e.id))
    const named = entries.filter((e) => !/^YouTube [\w-]+$/.test(e.title)).map((e) => '"' + e.title + '"')
    const what = entries.length === 1 ? (named[0] ?? 'A YouTube video') : entries.length + ' YouTube videos' + (named.length ? ' (' + named.slice(0, 3).join(', ') + (named.length > 3 ? '…' : '') + ')' : '')
    toast.error(
      entries.length === 1 ? 'Removed from the library' : entries.length + ' removed from the library',
      what + (entries.length === 1 ? ": its owner only lets it play on youtube.com, so it can't play in RiddimX." : ": their owners only let them play on youtube.com, so they can't play in RiddimX."),
      { key: 'yt-blocked' },
    )
    this.set({ onDeck: Object.fromEntries(Object.entries(this.state.onDeck).filter(([, id]) => !ids.has(id))) })
  }

  /** Links saved before this check existed: each one tried once, quietly, the blocked ones taken out. */
  private async sweepYouTube(): Promise<void> {
    const todo = this.state.entries.filter((e) => e.kind === 'youtube' && e.ref && !knownVerdict(e.ref))
    const blocked: Entry[] = []
    for (const e of todo) {
      if ((await probeYouTube(e.ref!)) === 'blocked') blocked.push(e)
    }
    const still = blocked.filter((e) => this.byId(e.id) && !Object.values(this.state.onDeck).includes(e.id))
    this.dropBlocked(still)
  }

  private rename(id: string, title: string, artist: string): void {
    this.commit(this.state.entries.map((e) => (e.id === id ? { ...e, title, artist } : e)))
  }

  /** Double click: deck A, or deck B while A is playing. Never cuts a deck that is playing. */
  loadFree(entry: Entry, a: Deck, b: Deck): void {
    const target = !a.get().playing ? a : !b.get().playing ? b : null
    if (target) {
      this.set({ error: null })
      this.load(entry, target)
    } else this.set({ error: 'Both decks are playing: drag the track onto a deck or use the A / B buttons' })
  }

  /** Links: their length is only known once a deck has them; keep it for the library. */
  private recordLength(entry: Entry, deck: Deck): void {
    const started = Date.now()
    const stop = deck.subscribe(() => {
      const s = deck.get()
      const mine = s.ref === entry.kind + ':' + entry.ref
      if (mine && s.duration > 0) {
        stop()
        if (Math.abs((entry.duration ?? 0) - s.duration) > 1) this.patchEntry(entry.id, { duration: s.duration })
      } else if (Date.now() - started > 120000) stop()
    })
  }

  /** A file saved in an earlier session: read it from disk again. */
  private async reopen(entry: Entry, deck: Deck): Promise<void> {
    const bytes = entry.path && desktop ? await desktop.readAudio(entry.path) : null
    if (!bytes) {
      this.set({ error: `Couldn't find "${entry.title}". Was it moved or deleted? Use Relink to find it.` })
      void this.checkMissing()
      return
    }
    const name = entry.path!.split('/').pop()!
    const file = new File([bytes.slice()], name, { type: '' })
    this.set({ entries: this.state.entries.map((e) => (e.id === entry.id ? { ...e, file } : e)), error: null })
    if (this.state.onDeck[deck.name] === entry.id) void deck.loadFile(file) // unless another track went on meanwhile
  }

  /** Local file still waiting for its BPM, key and length to be measured. */
  waitingAnalysis(entry: Entry): boolean {
    return entry.kind === 'local' && !this.remote(entry) && this.reachable(entry) && entry.duration === undefined
  }

  /** Local file the app could not decode: it cannot be played. */
  unreadable(entry: Entry): boolean {
    return entry.kind === 'local' && entry.duration === 0
  }

  /**
   * Can be loaded now: links always; files when open in this session or known on disk. Measuring and
   * stems never hold a track back: it plays its original sound until they are done.
   */
  playable(entry: Entry): boolean {
    return this.reachable(entry) && !this.unreadable(entry)
  }

  byId(id: string): Entry | undefined {
    return this.state.entries.find((e) => e.id === id)
  }

  /** False when the load has to wait for the DJ's yes, or is not allowed: the crowd would hear it. */
  private mayLoad(entry: Entry, deck: Deck): boolean {
    const s = settings.get()
    const { playing, title } = deck.get()
    if (playing && s.loadPlaying === 'block') {
      toast.warn('Deck ' + deck.name + ' is playing', 'Stop it before loading "' + entry.title + '". Settings, Decks changes this.', { key: 'load-block' })
      return false
    }
    const other = s.syncNewTrack === 'ask' ? deck.followerOnAir : null
    const over = playing && s.loadPlaying === 'ask' ? title : null
    if (over === null && !other) return true
    const bpm = entry.kind === 'local' ? entry.bpm : bpmStore.get().bpms[entry.kind + ':' + entry.ref]
    const { bpm: own, rate } = other?.get() ?? { bpm: null, rate: 1 }
    const pitch = s.cleanTempo ? 1 : deck.get().rate
    const follower = other && { deck: other, now: (own ?? 0) * rate, next: bpm ? other.tempoWith(bpm * pitch) : null }
    loadGuard.ask({ entry, deck, over, follower }, (answer) => this.load(this.byId(entry.id) ?? entry, deck, answer))
    return false
  }

  /** `answer`: the DJ has already said yes to what the crowd will hear. */
  load(entry: Entry, deck: Deck, answer?: LoadAnswer): void {
    // A Spotify track the DJ has a file of: the file goes on the deck, with BPM, waveform and stems.
    const own = this.localFor(entry)
    if (own) {
      this.load(own, deck, answer)
      return
    }
    if (entry.kind === 'youtube' && entry.ref && knownVerdict(entry.ref) === 'blocked') {
      this.dropBlocked([entry])
      return
    }
    if (this.isMissing(entry)) {
      const error = `"${entry.title}" is missing: its file is not where it was. Use Relink to find it.`
      this.set({ error })
      if (deck.get().kind === 'none') deck.notice(error)
      return
    }
    if (this.unreadable(entry)) {
      const error = `"${entry.title}" can't be played: the file is damaged or not an audio format the app reads.`
      this.set({ error })
      if (deck.get().kind === 'none') deck.notice(error)
      return
    }
    if (this.remote(entry)) {
      if (this.state.serverOn) {
        if (answer || this.mayLoad(entry, deck)) this.fetchTo?.(entry, deck, answer)
      } else {
        const error = `"${entry.title}" is on your server, which can't be reached now.`
        this.set({ error })
        if (deck.get().kind === 'none') deck.notice(error)
      }
      return
    }
    if (!answer && !this.mayLoad(entry, deck)) return
    this.set({ onDeck: { ...this.state.onDeck, [deck.name]: entry.id } })
    void this.urge(entry, deck.name)
    if (entry.kind !== 'local') this.recordLength(entry, deck)
    deck.prepare(entry.title, answer && deck.followerOnAir && settings.get().syncNewTrack === 'ask' ? answer.follow : undefined) // loading from now on: a PLAY pressed meanwhile waits for this track
    const onMeta = (title: string, artist: string) => this.rename(entry.id, title, artist)
    if (entry.kind === 'local' && !entry.file && entry.path) void this.reopen(entry, deck)
    else if (entry.kind === 'local' && entry.file) void deck.loadFile(entry.file)
    else if (entry.kind === 'youtube' && entry.ref) {
      const named = !/^YouTube [\w-]+$/.test(entry.title)
      void deck.loadYouTube(entry.ref, onMeta, named ? { title: entry.title, artist: entry.artist } : undefined)
    } else if (entry.kind === 'spotify' && entry.ref) void deck.loadSpotify(entry.ref, onMeta)
  }
}

export const library = new Library()
