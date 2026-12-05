import { Store } from './store'
import { desktop } from './engine/ytremote'
import { mixer } from './engine/mixer'
import { sampler } from './engine/sampler'
import { toast } from './toasts'

/**
 * My sounds: the DJ's own folders of jingles, drops and effects, listed beside the app's effects in
 * the Sampler. They are used from where they are on this computer: never copied into the app nor
 * published with it (packs and voice clips usually may not be passed on).
 */
export interface MySound {
  path: string
  name: string // tidied up for the list
  folder: string
}

interface MySoundsState {
  folders: string[]
  missing: string[] // folders that are not there now (an unplugged drive, a renamed folder)
  sounds: MySound[]
  scanning: boolean
  durations: Record<string, number> // by path, known once a sound has been listened to or loaded
}

const LS = 'vx_my_sound_folders'

function saved(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** "Police Siren #8 Yelp!  (NYC -  Near_ - Short)- MP3 [CK AuDiO].mp3" → "Police Siren #8 Yelp! (NYC - Near - Short)" */
export function tidyName(file: string): string {
  return (
    file
      .split(/[\\/]/)
      .pop()!
      .replace(/\.[^.]+$/, '')
      .replace(/[[{(]\s*ck\s*audio\s*[\]})]/gi, '')
      .replace(/\b(mp3|wav|aiff?|fl9)\b(\s*vol\s*\d+)?/gi, '')
      .replace(/\(\d+\)\s*$/, '')
      .replace(/\[\d+\]/g, '')
      .replace(/[_]+/g, ' ')
      .replace(/\s*-\s*(?=$|\))/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s-]+|[\s-]+$/g, '')
      .trim() || file
  )
}

export const folderName = (folder: string): string => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder

class MySounds extends Store<MySoundsState> {
  readonly available = !!desktop?.soundsScan

  constructor() {
    super({ folders: saved(), missing: [], sounds: [], scanning: false, durations: {} })
    if (this.available && this.state.folders.length) queueMicrotask(() => void this.scan())
  }

  private save(folders: string[]): void {
    try {
      localStorage.setItem(LS, JSON.stringify(folders))
    } catch {
      /* kept for this run */
    }
    this.set({ folders })
  }

  async scan(): Promise<void> {
    if (!desktop?.soundsScan || this.state.scanning) return
    this.set({ scanning: true })
    try {
      const found = await desktop.soundsScan(this.state.folders)
      const seen = new Set<string>()
      const sounds: MySound[] = []
      for (const f of found) {
        for (const path of f.files) {
          if (seen.has(path)) continue
          seen.add(path)
          sounds.push({ path, name: tidyName(path), folder: f.folder })
        }
      }
      sounds.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
      this.set({ sounds, missing: found.filter((f) => f.missing).map((f) => f.folder) })
    } finally {
      this.set({ scanning: false })
    }
  }

  /** Folders picked in the system's dialog (several at once is fine). */
  async addFolders(): Promise<void> {
    if (!desktop?.soundsPick) return
    const picked = await desktop.soundsPick()
    const fresh = picked.filter((f) => !this.state.folders.includes(f))
    if (!fresh.length) return
    this.save([...this.state.folders, ...fresh])
    await this.scan()
  }

  removeFolder(folder: string): void {
    this.save(this.state.folders.filter((f) => f !== folder))
    this.set({ sounds: this.state.sounds.filter((s) => s.folder !== folder), missing: this.state.missing.filter((f) => f !== folder) })
  }

  /** The sound as a file (to put on a pad). */
  async file(sound: MySound): Promise<File | null> {
    const bytes = await desktop?.readAudio(sound.path)
    if (!bytes) {
      toast.error("Couldn't open the sound", '"' + sound.name + '" is not where it was. Was it moved or deleted?', { key: 'my-sound' })
      return null
    }
    const ext = sound.path.match(/\.[^.]+$/)?.[0] ?? ''
    return new File([bytes.slice()], sound.name + ext, { type: '' })
  }

  private previews = new Map<string, AudioBuffer>()

  /** Listen to it (in the headphones, like the app's effects). */
  async preview(sound: MySound): Promise<void> {
    if (!sampler.mayBrowse()) return
    let buffer = this.previews.get(sound.path)
    if (!buffer) {
      const file = await this.file(sound)
      if (!file) return
      try {
        buffer = await mixer.ctx.decodeAudioData(await file.arrayBuffer())
      } catch {
        toast.error("Couldn't play the sound", '"' + sound.name + '" is damaged or not an audio format the app reads.', { key: 'my-sound' })
        return
      }
      if (this.previews.size > 40) this.previews.delete(this.previews.keys().next().value!)
      this.previews.set(sound.path, buffer)
      this.note(sound.path, buffer.duration)
    }
    sampler.stopPreview()
    sampler.previewBuffer(buffer)
  }

  /** Puts it on a pad. */
  async toPad(index: number, path: string): Promise<void> {
    const sound = this.state.sounds.find((s) => s.path === path)
    if (!sound) return
    const file = await this.file(sound)
    if (!file) return
    if (await sampler.load(index, file)) this.note(path, sampler.get().pads[index].duration)
    else toast.error("Couldn't load the sound", '"' + sound.name + '" is damaged or not an audio format the app reads.', { key: 'my-sound' })
  }

  private note(path: string, seconds: number): void {
    this.set({ durations: { ...this.state.durations, [path]: seconds } })
  }

  /** The file gets a new name in its own folder. Pads that already hold the sound keep their copy. */
  async rename(sound: MySound, name: string): Promise<void> {
    const answer = await desktop?.soundsRename?.(sound.path, name)
    const path = answer?.path
    if (!path) {
      toast.error(
        "Couldn't rename the sound",
        answer?.error === 'exists' ? 'There is already a file with that name in the folder.' : '"' + sound.name + '" was left as it was.',
        { key: 'my-sound' },
      )
      return
    }
    this.previews.delete(sound.path)
    const sounds = this.state.sounds.map((s) => (s.path === sound.path ? { ...s, path, name: tidyName(path) } : s))
    sounds.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
    const seconds = this.state.durations[sound.path]
    this.set({ sounds, durations: seconds ? { ...this.state.durations, [path]: seconds } : this.state.durations })
  }

  /** Moves the file to the Trash. Pads that already hold the sound keep their copy. */
  async trash(sound: MySound): Promise<void> {
    if (!(await desktop?.soundsTrash?.(sound.path))) {
      toast.error("Couldn't delete the file", '"' + sound.name + '" could not be moved to the Trash.', { key: 'my-sound' })
      return
    }
    this.previews.delete(sound.path)
    this.set({ sounds: this.state.sounds.filter((s) => s.path !== sound.path) })
    toast.info('Moved to the Trash', '"' + sound.name + '" can be brought back from there.', { key: 'my-sound' })
  }

  reveal(sound: MySound): void {
    void desktop?.soundsReveal?.(sound.path)
  }
}

export const mySounds = new MySounds()

/** Drag type of a sound from My sounds (the data is its path). */
export const MY_SOUND_DRAG = 'application/x-vx-mysound'
