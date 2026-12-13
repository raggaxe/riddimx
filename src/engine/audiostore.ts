/**
 * The JAM's IndexedDB: saved sessions, and sounds (the looper's loop, drum voices of your own) kept as WAV
 * bytes under their SHA-256, so the same sound is stored once however many sessions use it.
 */
const DB = 'vx-jam-sessions'

let dbOpen: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> {
  if (!dbOpen)
    dbOpen = new Promise((resolve, reject) => {
      const open = indexedDB.open(DB, 1)
      open.onupgradeneeded = () => {
        open.result.createObjectStore('sessions')
        open.result.createObjectStore('audio')
      }
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
  return dbOpen
}

export async function run<T>(store: 'sessions' | 'audio', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const base = await db()
  return new Promise((resolve, reject) => {
    const req = fn(base.transaction(store, mode).objectStore(store))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** WAV bytes stored under their hash (once); returns the hash. */
export async function storeSound(wav: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = await sha256(wav)
  const have = await run('audio', 'readonly', (s) => s.count(hash))
  if (!have) await run('audio', 'readwrite', (s) => s.put(wav.buffer, hash))
  return hash
}

export async function loadSound(hash: string): Promise<ArrayBuffer | null> {
  return ((await run('audio', 'readonly', (s) => s.get(hash))) as ArrayBuffer | undefined) ?? null
}
