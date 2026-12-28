const { contextBridge, ipcRenderer, webUtils } = require('electron')

// What the page can ask the desktop shell for: the sound of one of its own YouTube deck pages
// (identified by that <webview>'s id), and AI stems of a local file.
contextBridge.exposeInMainWorld('vxDesktop', {
  capture: (webContentsId) => ipcRenderer.invoke('vx:capture', webContentsId),
  // Library: where a dropped / picked audio file lives, and reading it back in a later session.
  pathOf: (file) => {
    try {
      return webUtils.getPathForFile(file) || null
    } catch {
      return null
    }
  },
  readAudio: (filePath) => ipcRenderer.invoke('vx:read-audio', filePath),
  // The DJ's music folder: its audio files, choosing it, and forgetting it.
  musicScan: () => ipcRenderer.invoke('vx:music-scan'),
  musicPick: () => ipcRenderer.invoke('vx:music-pick'),
  musicForget: () => ipcRenderer.invoke('vx:music-forget'),
  // Library files that moved: which are still on disk, and the folder they moved to (picked by the DJ).
  filesExist: (paths) => ipcRenderer.invoke('vx:files-exist', paths),
  relinkPick: () => ipcRenderer.invoke('vx:relink-pick'),
  // Audio files from a direct link (Dropbox, Google Drive, a plain .mp3 / .wav URL) into Music/RiddimX Downloads.
  // My sounds: the DJ's own folders of jingles and effects, used where they are.
  soundsPick: () => ipcRenderer.invoke('vx:sounds-pick'),
  soundsScan: (folders) => ipcRenderer.invoke('vx:sounds-scan', folders),
  soundsRename: (file, name) => ipcRenderer.invoke('vx:sounds-rename', file, name),
  soundsTrash: (file) => ipcRenderer.invoke('vx:sounds-trash', file),
  soundsReveal: (file) => ipcRenderer.invoke('vx:sounds-reveal', file),
  dlStart: (url) => ipcRenderer.invoke('vx:dl-start', url),
  dlCancel: (id) => ipcRenderer.invoke('vx:dl-cancel', id),
  dlReveal: (file) => ipcRenderer.invoke('vx:dl-reveal', file),
  dlFolder: () => ipcRenderer.invoke('vx:dl-folder'),
  dlServer: () => ipcRenderer.invoke('vx:dl-server'),
  dlSetServer: (url) => ipcRenderer.invoke('vx:dl-set-server', url),
  stemsFetch: (id) => ipcRenderer.invoke('vx:stems-fetch', id),
  dlLibrary: () => ipcRenderer.invoke('vx:dl-library'),
  dlJobs: () => ipcRenderer.invoke('vx:dl-jobs'),
  dlSunnify: () => ipcRenderer.invoke('vx:dl-sunnify'),
  dlSetSunnify: (url) => ipcRenderer.invoke('vx:dl-set-sunnify', url),
  onDownload: (callback) => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('vx:dl', listener)
    return () => ipcRenderer.removeListener('vx:dl', listener)
  },
  // AI stems of a local file: id = SHA-1 of the file, pcm = interleaved stereo float32.
  stemsAvailable: () => ipcRenderer.invoke('vx:stems-available'),
  // The models that make them (AI Stems, Settings → Extensions): here or not, download, delete.
  modelsState: () => ipcRenderer.invoke('vx:models-state'),
  modelsInstall: () => ipcRenderer.invoke('vx:models-install'),
  modelsRemove: () => ipcRenderer.invoke('vx:models-remove'),
  onModelsProgress: (callback) => {
    const listener = (_event, progress) => callback(progress)
    ipcRenderer.on('vx:models-progress', listener)
    return () => ipcRenderer.removeListener('vx:models-progress', listener)
  },
  stemsHas: (id) => ipcRenderer.invoke('vx:stems-has', id),
  // Size of the interface, and the ⌘+ / ⌘− / ⌘0 keys (the page decides, so its setting stays in step).
  setZoom: (factor) => ipcRenderer.invoke('vx:set-zoom', factor),
  // App updates (GitHub releases): state, look now, and restart into the downloaded version.
  updateState: () => ipcRenderer.invoke('vx:update-state'),
  updateCheck: () => ipcRenderer.invoke('vx:update-check'),
  updateInstall: () => ipcRenderer.invoke('vx:update-install'),
  updateDownload: () => ipcRenderer.invoke('vx:update-download'),
  // Spotify login in its own window: { code } or { error }.
  spotifyAuth: (url, redirect) => ipcRenderer.invoke('vx:spotify-auth', url, redirect),
  onUpdate: (callback) => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('vx:update', listener)
    return () => ipcRenderer.removeListener('vx:update', listener)
  },
  // Phone as a controller over the Wi-Fi: turn the server on / off, its address, and the phone's messages.
  remoteStart: () => ipcRenderer.invoke('vx:remote-start'),
  remoteStop: () => ipcRenderer.invoke('vx:remote-stop'),
  remoteInfo: () => ipcRenderer.invoke('vx:remote-info'),
  remoteRenew: () => ipcRenderer.invoke('vx:remote-renew'),
  remoteAnywhere: (on) => ipcRenderer.invoke('vx:remote-anywhere', on),
  onRemoteLink: (callback) => {
    const listener = (_event, info) => callback(info)
    ipcRenderer.on('vx:remote-link', listener)
    return () => ipcRenderer.removeListener('vx:remote-link', listener)
  },
  liveStart: () => ipcRenderer.invoke('vx:live-start'),
  liveStop: () => ipcRenderer.invoke('vx:live-stop'),
  liveRetry: () => ipcRenderer.invoke('vx:live-retry'),
  liveInfo: () => ipcRenderer.invoke('vx:live-info'),
  liveSend: (id, text) => ipcRenderer.send('vx:live-send', id, text),
  liveKick: (id) => ipcRenderer.send('vx:live-kick', id),
  liveChunk: (id, bytes) => ipcRenderer.send('vx:live-chunk', id, bytes),
  liveReset: () => ipcRenderer.invoke('vx:live-reset'),
  onLive: (callback) => {
    const listener = (_e, ev) => callback(ev)
    ipcRenderer.on('vx:live', listener)
    return () => ipcRenderer.removeListener('vx:live', listener)
  },
  remoteState: (text) => ipcRenderer.send('vx:remote-state', text),
  remoteReply: (client, text) => ipcRenderer.send('vx:remote-reply', client, text),
  onRemote: (callback) => {
    const listener = (_event, msg, client) => callback(msg, client)
    ipcRenderer.on('vx:remote', listener)
    return () => ipcRenderer.removeListener('vx:remote', listener)
  },
  onRemoteClients: (callback) => {
    const listener = (_event, n) => callback(n)
    ipcRenderer.on('vx:remote-clients', listener)
    return () => ipcRenderer.removeListener('vx:remote-clients', listener)
  },
  onZoomKey: (callback) => {
    const listener = (_event, step) => callback(step)
    ipcRenderer.on('vx:zoom-key', listener)
    return () => ipcRenderer.removeListener('vx:zoom-key', listener)
  },
  stemsCached: (id) => ipcRenderer.invoke('vx:stems-cached', id),
  // The stems' WAV files go over in pieces (pcmPart), then stemsSave / voxSave stores what was sent.
  pcmPart: (id, name, bytes, first) => ipcRenderer.invoke('vx:pcm-part', id, name, bytes, first),
  stemsSave: (id) => ipcRenderer.invoke('vx:stems-save', id),
  // LEAD and BACKING of a track (its VOCAL stem split again): stored beside its stems.
  voxHas: (id) => ipcRenderer.invoke('vx:vox-has', id),
  voxCached: (id) => ipcRenderer.invoke('vx:vox-cached', id),
  voxSave: (id) => ipcRenderer.invoke('vx:vox-save', id),
  // EXPORT STEMS: pick a folder, write WAV files into it (pcm = interleaved stereo float32), show one in Finder.
  exportFolder: () => ipcRenderer.invoke('vx:export-folder'),
  exportWrite: (dir, name, pcm, rate, bits) => ipcRenderer.invoke('vx:export-write', dir, name, pcm, rate, bits),
  exportReveal: (file) => ipcRenderer.invoke('vx:export-reveal', file),
  // Lyrics transcribed on this Mac (whisper.cpp, when installed): pcm = mono float32 at 16 kHz.
  lyricsAvailable: () => ipcRenderer.invoke('vx:lyrics-available'),
  // The lyrics model: whether it is installed, and downloading it (about 550 MB) when the DJ asks.
  micAccess: () => ipcRenderer.invoke('vx:mic-access'),
  micSettings: () => ipcRenderer.invoke('vx:mic-settings'),
  lyricsModel: () => ipcRenderer.invoke('vx:lyrics-model'),
  lyricsInstall: () => ipcRenderer.invoke('vx:lyrics-install'),
  onLyricsInstallProgress: (callback) => {
    const listener = (_event, progress) => callback(progress)
    ipcRenderer.on('vx:lyrics-install-progress', listener)
    return () => ipcRenderer.removeListener('vx:lyrics-install-progress', listener)
  },
  lyricsCached: (id, lang) => ipcRenderer.invoke('vx:lyrics-cached', id, lang),
  transcribe: (id, pcm, lang) => ipcRenderer.invoke('vx:transcribe', id, pcm, lang),
  onLyricsProgress: (callback) => {
    const listener = (_event, id, progress) => callback(id, progress)
    ipcRenderer.on('vx:lyrics-progress', listener)
    return () => ipcRenderer.removeListener('vx:lyrics-progress', listener)
  },
  // Drops: the Mac's voices, and a line of text spoken by one of them (WAV bytes).
  voices: () => ipcRenderer.invoke('vx:voices'),
  speak: (text, voice, rate) => ipcRenderer.invoke('vx:speak', text, voice, rate),
  onStemsProgress: (callback) => {
    const listener = (_event, id, progress) => callback(id, progress)
    ipcRenderer.on('vx:stems-progress', listener)
    return () => ipcRenderer.removeListener('vx:stems-progress', listener)
  },
})
