import { Store } from '../store'
import { mixer } from './mixer'
import type { DropOptions } from './drops'
import { toWav } from './wavfile'

/**
 * My drops: every drop the DJ keeps (typed, spoken into the mic, or cut from a track) is stored in
 * the app as a WAV, so it can be heard, put on a pad or exported again in any later set.
 */
export interface SavedDrop {
  id: string
  name: string
  duration: number // seconds
  created: number // ms since 1970
  editable?: boolean // kept with its voice and settings: it opens on the desk again
}

/** How a drop was made, so it can be opened and changed later (drops made on the desk keep it). */
export interface DropRecipe {
  source: 'mac' | 'mic' | 'track'
  text: string
  options: DropOptions
  trim: [number, number] // 0..1 of the styled drop
  level: number // 0..1
  normalize?: boolean // the cut brought back to full level (drops kept without it: yes)
  plain?: boolean // the sound as it came, no style on it (a drop kept before the desk, then cut)
  raw: ArrayBuffer // the voice before the style, as WAV
}

interface Row extends SavedDrop {
  wav: ArrayBuffer
  recipe?: DropRecipe
}

const DB = 'vx-drops'
const STORE = 'drops'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

class MyDrops extends Store<{ list: SavedDrop[] }> {
  constructor() {
    super({ list: [] })
    void this.refresh()
  }

  private async refresh(): Promise<void> {
    try {
      const rows = await run<Row[]>('readonly', (s) => s.getAll())
      const list = rows.map(({ id, name, duration, created, recipe }) => ({ id, name, duration, created, editable: !!recipe }))
      this.set({ list: list.sort((a, b) => b.created - a.created) })
    } catch {
      /* storage unavailable: the list stays empty */
    }
  }

  /** Keeps this drop. The same sound saved twice in a row is kept once. */
  async save(name: string, buffer: AudioBuffer, recipe?: DropRecipe): Promise<SavedDrop | null> {
    const wav = toWav(buffer)
    const last = this.state.list[0]
    if (!recipe && last && last.name === name && Math.abs(last.duration - buffer.duration) < 0.005) return last
    const row: Row = { id: crypto.randomUUID(), name, duration: buffer.duration, created: Date.now(), wav: wav.buffer, recipe }
    try {
      await run('readwrite', (s) => s.put(row))
    } catch {
      return null
    }
    await this.refresh()
    return row
  }

  /** The drop on the desk changed: its sound and recipe are replaced, its name and place in the list kept. */
  async update(id: string, buffer: AudioBuffer, recipe: DropRecipe): Promise<boolean> {
    try {
      const row = await run<Row | undefined>('readonly', (s) => s.get(id))
      if (!row) return false
      await run('readwrite', (s) => s.put({ ...row, duration: buffer.duration, wav: toWav(buffer).buffer, recipe }))
    } catch {
      return false
    }
    await this.refresh()
    return true
  }

  /** How a drop was made (null for drops kept before the desk). */
  async recipe(id: string): Promise<DropRecipe | null> {
    try {
      const row = await run<Row | undefined>('readonly', (s) => s.get(id))
      return row?.recipe ?? null
    } catch {
      return null
    }
  }

  async rename(id: string, name: string): Promise<void> {
    const clean = name.trim().slice(0, 40)
    if (!clean) return
    try {
      const row = await run<Row | undefined>('readonly', (s) => s.get(id))
      if (!row) return
      await run('readwrite', (s) => s.put({ ...row, name: clean }))
    } catch {
      return
    }
    await this.refresh()
  }

  async remove(id: string): Promise<void> {
    try {
      await run('readwrite', (s) => s.delete(id))
    } catch {
      /* already gone */
    }
    await this.refresh()
  }

  async wav(id: string): Promise<Uint8Array | null> {
    try {
      const row = await run<Row | undefined>('readonly', (s) => s.get(id))
      return row ? new Uint8Array(row.wav) : null
    } catch {
      return null
    }
  }

  async buffer(id: string): Promise<AudioBuffer | null> {
    const wav = await this.wav(id)
    return wav ? mixer.ctx.decodeAudioData(wav.slice().buffer) : null
  }
}

export const myDrops = new MyDrops()

/** A drop asked for from elsewhere (EDIT IN DROPS on the DUB page): the Drops tab opens it and clears this. */
class DropToEdit extends Store<{ id: string | null }> {
  ask(id: string | null): void {
    this.set({ id })
  }
}

export const dropToEdit = new DropToEdit({ id: null })
