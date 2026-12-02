/**
 * "My sounds": folders of the DJ's own jingles and effects, used straight from where they are on this
 * computer (never copied into the app or published with it). Folders are only ever chosen in the
 * system's dialog; the page gets back the audio files found in them.
 */
const fs = require('node:fs')
const path = require('node:path')

const AUDIO = /\.(mp3|wav|flac|m4a|aac|ogg|oga|opus|aiff?)$/i
const MAX_FILES = 3000
const MAX_DEPTH = 3
const MAX_BYTES = 40 * 1024 * 1024 // jingles and effects, not whole tracks

function setupSounds({ dialog, ipcMain, win }) {
  const ours = (event) => event.sender === win.webContents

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
    return result
  })
}

module.exports = { setupSounds }
