import { face, guest, level, type Path } from './face'
import { clock as clockE } from './engine/clock'
import { drums as drumsE } from './engine/drums'
import { TRACKS, instrument as instE, type MidiSink } from './engine/instrument'
import { JAM_MODULES, jam as jamE } from './engine/jam'
import { looper as looperE } from './engine/looper'
import { song as songE } from './engine/song'
import { audioIn as audioInE } from './engine/audioin'
import { metronome as metronomeE } from './engine/metronome'
import { session as sessionE } from './engine/session'

/** The faces of the JAM (see face.ts and desk.ts). On their own because the JAM only loads when it is installed. */

const fields =
  (...path: Path) =>
  (_: unknown, change: object): [Path, unknown][] =>
    Object.entries(change).map(([k, v]) => [[...path, k], v])
const count = (n: number) => Array.from({ length: n }, (_, i) => i)

export const clock = face('clock', clockE, {
  calls: ['play', 'setAutoFill', 'setBpm', 'setSource', 'stop', 'tap'],
  reads: { position: [[]], beatsToEntry: [[]], fill: [[]] },
  hint: { setBpm: (_, v) => [[['bpm'], v]] },
})

const VOICES = drumsE.get().level.length
export const drums = face('drums', drumsE, {
  calls: [
    'applyRead', 'applyGroove', 'beginGesture', 'beginVelocity', 'clear', 'clearBlock', 'copy', 'copyBlock', 'cycleStep', 'dismissSoundError', 'duplicateBlock', 'endGesture', 'pad',
    'panic', 'paste', 'pasteBlock', 'pick', 'resetShape', 'resetVoice', 'setHitLevel', 'setKit', 'setLength', 'setLevel', 'setPage', 'setShape', 'setStep', 'setSwing',
    'setVelocity', 'toggleMute', 'tool', 'undoGroove',
  ],
  later: ['voiceFromFile', 'voiceFromPad'],
  gives: { applyGroove: true, tool: true },
  reads: { playing: [[]], block: [[]], hasCopy: [[]], canUndoGroove: [[]], undoWhat: [[]] },
  nodes: (t) => Object.fromEntries(count(VOICES).map((v) => ['row.' + v, t.row(v)])),
  as: { row: (v: number) => level('drums.row.' + v) },
  hint: {
    setLevel: (_, voice, v) => [[['level', voice], v]],
    setShape: (_, voice, change) => fields('shape', voice)(_, change),
    setSwing: (_, v) => [[['swing'], v]],
    setPage: (_, v) => [[['page'], v]],
    toggleMute: (s, voice) => [[['mute', voice], !s.mute[voice]]],
  },
})

export const instrument = face('instrument', instE, {
  own: ['device'],
  calls: [
    'addNote', 'applyRead', 'applyStyle', 'checkpoint', 'clear', 'hear', 'hit', 'noteOff', 'noteOn', 'panic', 'readKey', 'replaceNotes', 'resetShape', 'setActive', 'setAutoKey',
    'setBars', 'setKey', 'setLevel', 'setMod', 'setNotes', 'setOct', 'setQuant', 'setQuantAmt', 'setShape', 'setSound', 'setSustain', 'stopPreview', 'toggleMute', 'undo', 'varyLine',
  ],
  later: ['previewLine'],
  gives: { readKey: null, varyLine: '' },
  local: ['setDevice'],
  reads: { position: [[]], hasOwnNotes: [[]], canUndo: [[]] },
  run: ['position'],
  nodes: (t) => Object.fromEntries(TRACKS.map(({ id }) => ['out.' + id, t.out(id)])),
  as: {
    out: (id: string) => level('instrument.out.' + id),
  },
  hint: {
    setLevel: (_, id, v) => [[['tracks', id, 'level'], v]],
    setShape: (_, id, change) => fields('tracks', id, 'shape')(_, change),
    setNotes: (_, id, notes) => [[['tracks', id, 'notes'], notes]],
    setActive: (_, id) => [[['active'], id]],
    setQuantAmt: (_, v) => [[['quantAmt'], v]],
    toggleMute: (s, id) => [[['tracks', id, 'mute'], !s.tracks[id].mute]],
  },
})

/** Where a MIDI keyboard's notes go: this app's instruments, or the host's while we are its guest. */
export const sink: MidiSink = {
  get device() {
    return instE.sink.device
  },
  message: (type, ch, d1, d2, stamp) => {
    if (!guest.on) return instE.sink.message?.(type, ch, d1, d2, stamp)
    if (type === 0x90 && d2 > 0) instrument.noteOn(d1, d2 / 127)
    else if (type === 0x80 || type === 0x90) instrument.noteOff(d1)
    else if (type === 0xb0 && d1 === 64) instrument.setSustain(d2 >= 64)
    else if (type === 0xb0 && d1 === 1) instrument.setMod(d2 / 127)
  },
  allOff: () => (guest.on ? instrument.panic() : instE.sink.allOff?.()),
}

export const jam = face('jam', jamE, {
  calls: ['panic', 'setPage', 'setRec', 'update'],
  local: ['routeVoice'],
  nodes: (t) => Object.fromEntries(JAM_MODULES.map(({ id }) => ['strip.' + id, t.strip[id].post])),
  as: {
    get strip() {
      return Object.fromEntries(JAM_MODULES.map(({ id }) => [id, { post: level('jam.strip.' + id) }]))
    },
  },
  hint: { update: (_, id, change) => fields('strips', id)(_, change) },
})

const LOOPERS = count(looperE.get().slots.length)
export const looper = face('looper', looperE, {
  calls: ['clear', 'dismissError', 'panic', 'select', 'setBars', 'setLevel', 'setPost', 'undo'],
  later: ['overdub', 'rec', 'saveToSampler', 'togglePlay'],
  reads: { position: LOOPERS.map((i) => [i]) },
  run: ['position'],
  hint: { setLevel: (_, i, v) => [[['slots', i, 'level'], v]] },
})

export const song = face('song', songE, {
  calls: ['add', 'clear', 'duplicate', 'move', 'remove', 'seek', 'setLoop', 'setOn', 'setRec', 'toggle', 'update'],
  pure: ['starts', 'totalBars'],
  reads: { where: [[]], cue: [[]] },
  run: ['where'],
})

/** The instrument plugged into the host's computer: its sound can be shaped from here, its wiring cannot. */
export const audioIn = face('audioIn', audioInE, {
  calls: ['panic', 'setKind', 'setParam', 'toggleBypass', 'update'],
  nodes: (t) => ({ signal: t.signal }),
  hint: { update: fields() },
})
export const metronome = face('metronome', metronomeE, { calls: ['toggle', 'setLevel', 'update'], hint: { update: fields(), setLevel: (_, v) => [[['level'], v]] } })
export const session = face('session', sessionE, { as: { save: async () => refuse(), open: async () => refuse(), importFile: async () => refuse(), exportFile: async () => refuse() } })

function refuse(): null {
  guest.refused('Sessions are saved and opened on the host’s app')
  return null
}
