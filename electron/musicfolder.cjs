/**
 * The DJ's music folder, watched so that files bought for a Spotify track are linked to it.
 * The folder is only ever chosen in the system's own dialog and remembered here: the page never
 * hands over a path.
 */
const fs = require('node:fs')
const path = require('node:path')

const AUDIO = /\.(mp3|wav|flac|m4a|aac|ogg|oga|opus|aiff?)$/i
const MAX_FILES = 20000
const MAX_DEPTH = 6

function setupMusicFolder({ app, dialog, ipcMain, win }) {
  const store = () => path.join(app.getPath('userData'), 'music-folder.json')
  const saved = () => {
    try {
      return JSON.parse(fs.readFileSync(store(), 'utf8')).folder || null
    } catch {
      return null
    }
  }

  async function list(dir, depth, files) {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (files.length >= MAX_FILES || e.name.startsWith('.')) continue
      const full = path.join(dir, e.name)
      if (e.isDirectory() && depth < MAX_DEPTH) await list(full, depth + 1, files)
      else if (e.isFile() && AUDIO.test(e.name)) {
        // A file written in the last seconds may still be downloading: next time.
        const stat = await fs.promises.stat(full).catch(() => null)
        if (stat && stat.size > 0 && Date.now() - stat.mtimeMs > 5000) files.push(full)
      }
    }
    return files
  }

  const scan = async () => {
    const folder = saved()
    return { folder, files: folder ? await list(folder, 0, []) : [] }
  }
  const ours = (event) => event.sender === win.webContents

  ipcMain.handle('vx:music-scan', (event) => (ours(event) ? scan() : null))
  ipcMain.handle('vx:music-pick', async (event) => {
    if (!ours(event)) return null
    const answer = await dialog.showOpenDialog(win, { title: 'Choose your music folder', properties: ['openDirectory'] })
    if (!answer.canceled && answer.filePaths[0]) fs.writeFileSync(store(), JSON.stringify({ folder: answer.filePaths[0] }))
    return scan()
  })
  // Library files whose place on disk is known: which of them are still there. Only absolute paths to
  // audio files are looked at, and only whether they exist.
  ipcMain.handle('vx:files-exist', async (event, paths) => {
    if (!ours(event) || !Array.isArray(paths)) return null
    return Promise.all(
      paths.slice(0, MAX_FILES).map((p) =>
        typeof p === 'string' && path.isAbsolute(p) && AUDIO.test(p)
          ? fs.promises.access(p, fs.constants.R_OK).then(
              () => true,
              () => false,
            )
          : false,
      ),
    )
  })

  // Relink: the DJ points at the folder the missing tracks moved to (system dialog). Its audio files,
  // with their sizes, so the page can find each missing track by name.
  ipcMain.handle('vx:relink-pick', async (event) => {
    if (!ours(event)) return null
    const answer = await dialog.showOpenDialog(win, {
      title: 'Find your missing tracks',
      message: 'Choose the folder your tracks moved to',
      buttonLabel: 'Relink',
      properties: ['openDirectory'],
    })
    if (answer.canceled || !answer.filePaths[0]) return null
    const folder = answer.filePaths[0]
    const files = []
    for (const file of await list(folder, 0, [])) {
      const stat = await fs.promises.stat(file).catch(() => null)
      if (stat) files.push({ path: file, size: stat.size })
    }
    return { folder, files }
  })

  ipcMain.handle('vx:music-forget', (event) => {
    if (!ours(event)) return null
    fs.rmSync(store(), { force: true })
    return scan()
  })
}

module.exports = { setupMusicFolder }
