/**
 * What each job on the DJ's Sunnify server has done, read from the log the server keeps for that job alone.
 * Two playlists downloading at once are told apart this way: counting the files that arrived since a job began
 * (what server/library does) gives both of them each other's tracks.
 */

const RESTARTED = 'O servidor reiniciou'

function readJob(t) {
  const got = []
  const missing = new Set()
  let listed = 0
  let had = Array.isArray(t.ja_tinha) ? t.ja_tinha.length : 0
  let reading = null
  let over = false
  for (const raw of Array.isArray(t.log) ? t.log : []) {
    const l = String(raw)
    let m
    if (l.startsWith('✓ ')) got.push(l.slice(2).trim())
    else if ((m = l.match(/^! (['"])(.*)\1 not found/)) || (m = l.match(/^failed: ()(.*)$/))) missing.add(m[2])
    else if ((m = l.match(/^! Fetching track metadata \((\d+) of (\d+)\)/))) {
      reading = { at: +m[1], of: +m[2] }
      listed = Math.max(listed, +m[2])
    } else if ((m = l.match(/^! Resuming: skipping (\d+)/))) had = Math.max(had, +m[1])
    else if ((m = l.match(/^lista: (\d+) faixas/))) {
      listed = Math.max(listed, +m[1])
      const before = l.match(/; (\d+) já baixadas antes, (\d+) já existiam/)
      if (before) had = Math.max(had, +before[1] + +before[2])
    } else if (l.startsWith('done: ')) over = true
  }
  const sum = got.length + missing.size + had
  const ended = t.status === 'Concluído' || t.status === 'Erro'
  const note = String(t.output || '')
  // The server calls a list with one track not found an error: here it is one only when nothing came of it.
  const cut = t.status === 'Erro' && note.startsWith(RESTARTED)
  const state = !ended ? 'running' : t.status === 'Erro' && (cut || (!got.length && !had && !over)) ? 'error' : 'done'
  return {
    id: String(t.id),
    url: String(t.url || ''),
    state,
    at: Date.parse(t.created) || 0,
    total: ended && !cut ? sum : Math.max(listed, sum),
    got,
    missing: [...missing],
    had,
    reading: !ended && !got.length && !missing.size ? reading : null,
    error: state !== 'error' ? '' : cut ? 'The server restarted half way. TRY AGAIN carries on from where it was.' : note.trim().split('\n').pop().slice(0, 300) || 'It could not be downloaded.',
  }
}

module.exports = { readJob }
