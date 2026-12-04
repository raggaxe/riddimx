/**
 * "My sounds": folders of the DJ's own jingles and effects, used straight from where they are on this
 * computer (never copied into the app or published with it). Folders are only ever chosen in the
 * system's dialog; the page gets back the audio files found in them. Renaming, moving to the Trash
 * and showing in the Finder work only on files the last scan listed.
 */
const fs = require('node:fs')
const path = require('node:path')

const AUDIO = /\.(mp3|wav|flac|m4a|aac|ogg|oga|opus|aiff?)$/i
const MAX_FILES = 3000
const MAX_DEPTH = 3
const MAX_BYTES = 40 * 1024 * 1024 // jingles and effects, not whole tracks

function setupSounds({ dialog, ipcMain, shell, win }) {
  const ours = (event) => event.sender === win.webContents
  let listed = new Set()
  const known = (event, file) => ours(event) && typeof file === 'string' && listed.has(file)

  async function list(dir, depth, out) {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (out.length >= MAX_FILES || e.name.startsWith('.')) continue
      const full = path.join(dir, e.name)
      if (e.isDirectory() && depth < MAX_DEPTH) await list(full, depth + 1, out)
      else if (e.isFile() && AUDIO.test(e.name)) {
        const stat = await fs.promises.stat(full).catch(() => null)
        if (stat && stat.size > 0 && stat.size <= MAX_BYTES) out.push(full)
      }
    }
    return out
  }

  ipcMain.handle('vx:sounds-pick', async (event) => {
    if (!ours(event)) return []
    const answer = await dialog.showOpenDialog(win, {
      title: 'Choose folders with your sounds',
      properties: ['openDirectory', 'multiSelections'],
    })
    return answer.canceled ? [] : answer.filePaths
  })
  ipcMain.handle('vx:sounds-scan', async (event, folders) => {
    if (!ours(event) || !Array.isArray(folders)) return []
    const result = []
    for (const folder of folders.slice(0, 50)) {
      if (typeof folder !== 'string' || !path.isAbsolute(folder)) continue
      const stat = await fs.promises.stat(folder).catch(() => null)
      result.push({ folder, missing: !stat?.isDirectory(), files: stat?.isDirectory() ? await list(folder, 0, []) : [] })
    }
    listed = new Set(result.flatMap((r) => r.files))
    return result
  })
  // A new name for a sound: the file stays in its folder and keeps its extension.
  ipcMain.handle('vx:sounds-rename', async (event, file, name) => {
    if (!known(event, file) || typeof name !== 'string') return { error: 'failed' }
    // eslint-disable-next-line no-control-regex
    const clean = name.replace(/[/\\:\u0000-\u001f]/g, ' ').replace(/\s{2,}/g, ' ').replace(/^[.\s]+|\s+$/g, '').slice(0, 120)
    if (!clean) return { error: 'name' }
    const target = path.join(path.dirname(file), clean + path.extname(file))
    if (target === file) return { path: file }
    // The Mac's disk ignores case: "horn" to "Horn" is the same file, not another one in the way.
    if (target.toLowerCase() !== file.toLowerCase() && fs.existsSync(target)) return { error: 'exists' }
    try {
      await fs.promises.rename(file, target)
    } catch {
      return { error: 'failed' }
    }
    listed.delete(file)
    listed.add(target)
    return { path: target }
  })
  // "Delete File": to the Trash, so it can be brought back.
  ipcMain.handle('vx:sounds-trash', async (event, file) => {
    if (!known(event, file)) return false
    try {
      await shell.trashItem(file)
    } catch {
      return false
    }
    listed.delete(file)
    return true
  })
  ipcMain.handle('vx:sounds-reveal', (event, file) => {
    if (known(event, file)) shell.showItemInFolder(file)
  })
}

module.exports = { setupSounds }
