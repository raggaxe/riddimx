import { Store } from './store'
import { mixer } from './engine/mixer'
import { decks, knob, type Deck } from './engine/deck'
import { loadGuard } from './loadguard'
import { STEMS } from './engine/stems'
import { PADS, PLAY_MODES, sampler } from './engine/sampler'
import { dubBox } from './engine/dubbox'
import { MOVES, moves, type Move } from './engine/moves'
import { browseLoad, browseStep } from './browse'
import { padModes, riddimOn, riddimPad } from './padmode'
import { sirenKeys } from './engine/sirenkeys'
import { DIVISIONS, liveDeck, outboard } from './engine/outboard'
import { autoDub } from './engine/autodub'
import { isolator } from './engine/isolator'
import { mic, VOICE_PRESETS } from './engine/mic'
import { ui } from './ui'
import { panic } from './panic'
import { instrument } from './engine/instrument'

/**
 * button: fires on press · hold: 1 on press, 0 on release · fader: 0..1 ·
 * center: -1..1 (centre detent) · jog: relative ticks
 */
export type ActionType = 'button' | 'hold' | 'fader' | 'center' | 'jog'

export interface Action {
  id: string
  label: string
  group: string
  type: ActionType
  run(value: number): void
  /** A fader's current value (0..1), so a game controller's stick can nudge it from where it is. */
  get?(): number
}

/** The pitch range chosen on screen for a deck (8, 16 or 50 %). */
function pitchRange(name: string): number {
  try {
    const r = Number(localStorage.getItem('vx_pitch_range_' + name))
    return [8, 16, 50].includes(r) ? r : 8
  } catch {
    return 8
  }
}

function deckActions(deck: Deck, other: Deck): Action[] {
  const p = 'deck' + deck.name + '.'
  const group = 'Deck ' + deck.name
  const a = (id: string, label: string, type: ActionType, run: (v: number) => void): Action => ({
    id: p + id,
    label,
    group,
    type,
    run,
  })
  return [
    a('play', 'Play / Pause', 'button', () => deck.toggle()),
    a('cue', 'Cue', 'button', () => deck.cue()),
    a('sync', 'Sync', 'button', () => deck.sync(other)),
    a('pfl', 'Headphone cue (PFL)', 'button', () => deck.togglePfl()),
    a('tap', 'TAP (track tempo)', 'button', () => deck.tap()),
    a('markBar', 'Mark the one of the bar here', 'button', () => deck.markBar()),
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => a('hotcue' + (i + 1), 'Hot cue ' + (i + 1), 'button', () => deck.hotcue(i))),
    ...[1, 2, 4, 8].map((b) => a('loop' + b, 'Loop ' + b, 'button', () => deck.toggleLoop(b))),
    a('volume', 'Volume', 'fader', (v) => deck.setVolume(v)),
    // Same range as the deck's ±8 / 16 / 50 button; down is faster, like on screen.
    a('pitch', 'Pitch (fader, deck range)', 'center', (v) => deck.setRate(1 + (v * pitchRange(deck.name)) / 100)),
    a('pitchUp', 'Pitch + (button)', 'button', () => deck.stepRate(1)),
    a('pitchDown', 'Pitch − (button)', 'button', () => deck.stepRate(-1)),
    a('pitchReset', 'Pitch a zero', 'button', () => deck.setRate(1)),
    a('bendUp', 'Pitch bend + (hold)', 'hold', (v) => deck.setBend(v ? 1.04 : 1)),
    a('bendDown', 'Pitch bend − (hold)', 'hold', (v) => deck.setBend(v ? 0.96 : 1)),
    a('high', 'EQ high', 'center', (v) => deck.setEq('high', v)),
    a('mid', 'EQ mid', 'center', (v) => deck.setEq('mid', v)),
    a('low', 'EQ low', 'center', (v) => deck.setEq('low', v)),
    a('filter', 'Filter', 'center', (v) => deck.setFilter(v)),
    a('gain', 'Gain', 'center', (v) => deck.setGain(v)),
    a('keylock', 'Key lock', 'button', () => deck.toggleKeyLock()),
    a('loopIn', 'Manual loop: in', 'button', () => deck.loopIn()),
    a('loopOut', 'Manual loop: out / exit', 'button', () => deck.loopOut()),
    a('loopHalf', 'Loop ½', 'button', () => deck.loopScale(0.5)),
    a('loopDouble', 'Loop ×2', 'button', () => deck.loopScale(2)),
    a('dub', 'Dub', 'hold', (v) => deck.dubPress(v > 0)),
    a('rewind', 'Rewind (pull up)', 'button', () => deck.rewind()),
    a('fxOn', 'Effect on / off', 'button', () => deck.toggleFx()),
    a('fxAmount', 'Effect amount', 'fader', (v) => deck.setFxAmount(v)),
    ...STEMS.map((st) => a('stem.' + st, 'Stem ' + st, 'button', () => deck.toggleStem(st))),
    ...STEMS.map((st) => a('stemSolo.' + st, 'Stem ' + st + ' only', 'button', () => deck.soloStem(st))),
    a('jog', 'Jog wheel', 'jog', (v) => deck.jog(v)),
    a('vinyl', 'VINYL: jog vinyl mode (on / off)', 'button', () => {
      vinyl[deck.name as 'A' | 'B'] = !vinyl[deck.name as 'A' | 'B']
      midi.queueLeds()
    }),
    // Top of the platter: scratches in vinyl mode, nudges otherwise. The ring always nudges ("jog").
    // The top sends about three times more ticks per turn than the screen's platter: scaled so a turn is a turn.
    a('jogTop', 'Jog: top of the platter', 'jog', (v) => (vinyl[deck.name as 'A' | 'B'] ? deck.scratch(v * 0.32) : deck.jog(v * 0.32))),
    a('jogTouch', 'Jog: hand on the platter (vinyl)', 'hold', (v) => vinyl[deck.name as 'A' | 'B'] && deck.jogTouch(v > 0)),
    a('shift', 'SHIFT (hold)', 'hold', () => undefined), // read by the MIDI handler, not an action of its own
    // Pads that follow the deck's pad mode (CUE / LOOP / STEMS), and their second function.
    ...[0, 1, 2, 3].map((i) => a('pad' + (i + 1), 'Pad ' + (i + 1) + ' (follows the mode)', 'button', () => pad(deck, i, false))),
    ...[0, 1, 2, 3].map((i) => a('padAlt' + (i + 1), 'Pad ' + (i + 1) + ' 2nd function', 'button', () => pad(deck, i, true))),
    a('padModeNext', 'Pad mode: next', 'button', () => padModes.step(deck.name as 'A' | 'B', 1)),
    a('padModePrev', 'Pad mode: previous', 'button', () => padModes.step(deck.name as 'A' | 'B', -1)),
    a('padModeCue', 'Pad mode: CUE', 'button', () => padModes.setMode(deck.name as 'A' | 'B', 'cue')),
    a('padModeLoop', 'Pad mode: LOOP', 'button', () => padModes.setMode(deck.name as 'A' | 'B', 'loop')),
    a('padModeStems', 'Pad mode: STEMS', 'button', () => padModes.setMode(deck.name as 'A' | 'B', 'stems')),
    a('padModeRiddim', 'Pad mode: RIDDIM', 'button', () => padModes.setMode(deck.name as 'A' | 'B', 'riddim')),
  ]
}

/**
 * A pad, by the deck's pad mode. CUE: hot cue (2nd: delete it). LOOP: 4 beats, 8 beats, in, out
 * (2nd: ½, ×2, 1 beat, 16 beats). STEMS: voice, instruments, bass, kick, hat, backing vocals on / off (2nd: hear only that part).
 * RIDDIM: version, acapella, drum & bass, all (2nd: same).
 */
function pad(deck: Deck, i: number, alt: boolean): void {
  const mode = padModes.get()[deck.name as 'A' | 'B']
  if (mode === 'cue') return alt ? deck.clearHotcue(i) : deck.hotcue(i)
  if (mode === 'loop') {
    if (alt) return [() => deck.loopScale(0.5), () => deck.loopScale(2), () => deck.toggleLoop(1), () => deck.toggleLoop(16)][i]()
    return [() => deck.toggleLoop(4), () => deck.toggleLoop(8), () => deck.loopIn(), () => deck.loopOut()][i]()
  }
  if (mode === 'riddim') return riddimPad(deck, i)
  const stem = STEMS[i]
  if (alt) deck.soloStem(stem)
  else deck.toggleStem(stem)
}

/** The rack's tape echo, spring and weight. */
/** Where a band was before a trigger started pulling it, so letting go puts it back. */
const pulled: Partial<Record<'low' | 'mid' | 'top', number>> = {}
function pullBand(band: 'low' | 'mid' | 'top', v: number): void {
  if (v > 0.02) {
    pulled[band] ??= isolator.get()[band]
    isolator.update({ [band]: pulled[band]! * (1 - v) })
  } else if (pulled[band] !== undefined) {
    isolator.update({ [band]: pulled[band] })
    delete pulled[band]
  }
}
let weightBase: number | null = null
function pushWeight(v: number): void {
  if (v > 0.02) {
    weightBase ??= outboard.get().weight
    outboard.update({ weight: weightBase + v * (1 - weightBase) })
  } else if (weightBase !== null) {
    outboard.update({ weight: weightBase })
    weightBase = null
  }
}
function stepDivision(dir: 1 | -1): void {
  const i = DIVISIONS.findIndex((d) => d.id === outboard.get().division)
  const next = DIVISIONS[Math.max(0, Math.min(DIVISIONS.length - 1, i + dir))]
  outboard.update({ division: next.id, timeMode: 'sync' })
}

/** The deck a held THROW (of the deck playing) went to, so the release lets go of the same one. */
let thrown: 'A' | 'B' | null = null

function rackActions(): Action[] {
  const a = (id: string, label: string, type: ActionType, run: (v: number) => void, get?: () => number): Action => ({
    id: 'rack.' + id,
    label,
    group: 'Rack',
    type,
    run,
    get,
  })
  return [
    a('throwA', 'Tape echo: THROW A (to the next bar, or held)', 'hold', (v) => outboard.throwPress('A', v > 0)),
    a('throwB', 'Tape echo: THROW B (to the next bar, or held)', 'hold', (v) => outboard.throwPress('B', v > 0)),
    a(
      'echoFeedback',
      'Tape echo: FEEDBACK',
      'fader',
      (v) => outboard.update({ feedback: v * 1.1 }),
      () => outboard.get().feedback / 1.1,
    ),
    a(
      'echoTone',
      'Tape echo: TONE',
      'fader',
      (v) => outboard.update({ tone: v }),
      () => outboard.get().tone,
    ),
    a(
      'echoWobble',
      'Tape echo: TAPE',
      'fader',
      (v) => outboard.update({ wobble: v }),
      () => outboard.get().wobble,
    ),
    a(
      'spring',
      'Tape echo: SPRING',
      'fader',
      (v) => outboard.update({ spring: v }),
      () => outboard.get().spring,
    ),
    a(
      'echoLevel',
      'Tape echo: LEVEL',
      'fader',
      (v) => outboard.update({ echoLevel: v }),
      () => outboard.get().echoLevel,
    ),
    a('crash', 'Tape echo: HIT (spring)', 'button', () => outboard.crash()),
    a('springOn', 'Tape echo: SPRING on / off', 'button', () => outboard.update({ springOn: !outboard.get().springOn })),
    a(
      'weight',
      'WEIGHT (sub-bass)',
      'fader',
      (v) => outboard.update({ weight: v }),
      () => outboard.get().weight,
    ),
    a('drop', 'DROP', 'button', () => outboard.drop()),
    a('autodub', 'AUTO DUB: on / off', 'button', () => autoDub.toggle()),
    a('tap', 'Tape echo: TAP (time by hand)', 'button', () => outboard.tap()),
    a('echoTime', 'Tape echo: TIME (by hand)', 'fader', (v) => outboard.setManualTime(0.05 + v * 1.15)),
    a('sendA', 'Tape echo: SEND A', 'fader', (v) => outboard.setSend('A', v)),
    a('sendB', 'Tape echo: SEND B', 'fader', (v) => outboard.setSend('B', v)),
    // Isolator (whole master)
    a('isoLow', 'Isolator: LOW', 'fader', (v) => isolator.update({ low: v * 1.5 })),
    a('isoMid', 'Isolator: MID', 'fader', (v) => isolator.update({ mid: v * 1.5 })),
    a('isoTop', 'Isolator: HIGH', 'fader', (v) => isolator.update({ top: v * 1.5 })),
    a('killLow', 'Isolator: KILL low', 'button', () => isolator.kill('low', !isolator.get().killLow)),
    a('killMid', 'Isolator: KILL mid', 'button', () => isolator.kill('mid', !isolator.get().killMid)),
    a('killTop', 'Isolator: KILL high', 'button', () => isolator.kill('top', !isolator.get().killTop)),
    a('killLowHold', 'Isolator: KILL low while held', 'hold', (v) => isolator.kill('low', v > 0)),
    a('killMidHold', 'Isolator: KILL mid while held', 'hold', (v) => isolator.kill('mid', v > 0)),
    a('killTopHold', 'Isolator: KILL high while held', 'hold', (v) => isolator.kill('top', v > 0)),
    // The deck the crowd hears now, whichever it is: thrown into the echo, or swept with its filter.
    a('throwLive', 'Tape echo: THROW the deck on air (to the next bar, or held)', 'hold', (v) => {
      if (v > 0) thrown = (liveDeck()?.name as 'A' | 'B' | undefined) ?? null
      if (thrown) outboard.throwPress(thrown, v > 0)
      if (v === 0) thrown = null
    }),
    a('liveFilter', 'Filter of the deck on air', 'center', (v) => liveDeck()?.setFilter(v)),
    a('liveRewind', 'Rewind (pull up) of the deck on air', 'button', () => liveDeck()?.rewind()),
    a('liveDub', 'DUB of the deck on air (hold)', 'hold', (v) => liveDeck()?.dubPress(v > 0)),
    a('echoTail', 'Tape echo: cut the tail (the repeats die)', 'button', () => outboard.damp(1.5)),
    a('echoSync', 'Tape echo: time follows the music again', 'button', () => outboard.update({ timeMode: 'sync' })),
    a('divPrev', 'Tape echo: shorter division', 'button', () => stepDivision(-1)),
    a('divNext', 'Tape echo: longer division', 'button', () => stepDivision(1)),
    // Analog triggers: the deeper the pull, the more of the band goes; let go and it is back as it was.
    a('isoLowPull', 'Isolator: take out lows (trigger, analogue)', 'fader', (v) => pullBand('low', v)),
    a('isoMidPull', 'Isolator: take out mids (trigger, analogue)', 'fader', (v) => pullBand('mid', v)),
    a('isoTopPull', 'Isolator: take out highs (trigger, analogue)', 'fader', (v) => pullBand('top', v)),
    a('weightPush', 'WEIGHT: push the sub (trigger, analogue)', 'fader', (v) => pushWeight(v)),
    // Microphone
    a('talk', 'Mic: TALK (on / off)', 'button', () => mic.setTalk(!mic.get().talk)),
    a('talkHold', 'Mic: TALK while held', 'hold', (v) => mic.setTalk(v > 0)),
    a('padShift', 'Gamepad: SHIFT (hold, 2nd function of the other buttons)', 'hold', () => undefined),
    a(
      'micLevel',
      'Mic: LEVEL',
      'fader',
      (v) => mic.update({ level: v * 1.5 }),
      () => mic.get().level / 1.5,
    ),
    a('voiceThrow', 'Mic: THROW into the mic echo (hold, opens the mic)', 'hold', (v) => mic.throwVoice(v > 0)),
    a(
      'voiceEcho',
      'Mic: echo (send)',
      'fader',
      (v) => mic.update({ echo: v }),
      () => mic.get().echo,
    ),
    a(
      'voiceRepeats',
      'Mic: echo (feedback)',
      'fader',
      (v) => mic.update({ repeats: v * 0.95 }),
      () => mic.get().repeats / 0.95,
    ),
    a(
      'voiceTone',
      'Mic: echo (tone)',
      'fader',
      (v) => mic.update({ tone: v }),
      () => mic.get().tone,
    ),
    a(
      'voiceSpring',
      'Mic: spring',
      'fader',
      (v) => mic.update({ spring: v }),
      () => mic.get().spring,
    ),
    a('voiceFilter', 'Mic: filter (dark ↔ radio)', 'center', (v) => mic.update({ filter: v })),
    a(
      'voiceDrive',
      'Mic: drive (megaphone)',
      'fader',
      (v) => mic.update({ drive: v }),
      () => mic.get().drive,
    ),
    a(
      'voiceFx',
      'Mic: effects level',
      'fader',
      (v) => mic.update({ fx: v * 1.5 }),
      () => mic.get().fx / 1.5,
    ),
    a('voiceNext', 'Mic: next preset', 'button', () => {
      const i = VOICE_PRESETS.findIndex((p) => p.id === mic.preset)
      mic.usePreset(VOICE_PRESETS[(i + 1) % VOICE_PRESETS.length].id)
    }),
  ]
}

function dubBoxActions(): Action[] {
  const a = (id: string, label: string, type: ActionType, run: (v: number) => void, get?: () => number): Action => ({
    id: 'dubbox.' + id,
    label,
    group: 'Dub Box',
    type,
    run,
    get,
  })
  const log = (v: number, lo: number, hi: number): number => lo * Math.pow(hi / lo, v)
  const unlog = (x: number, lo: number, hi: number): number => Math.log(x / lo) / Math.log(hi / lo)
  const patch = () => dubBox.get().patch
  return [
    a('fire', 'FIRE', 'hold', (v) => dubBox.fire(v > 0)),
    a('throw', 'Throw into the echo (hold)', 'hold', (v) => dubBox.throw(v > 0)),
    a('level', 'Channel volume', 'fader', (v) => dubBox.setLevel(v)),
    a('filter', 'Filter', 'center', (v) => dubBox.setFilter(v)),
    a(
      'pitch',
      'Pitch',
      'fader',
      (v) => dubBox.updatePatch({ pitch: log(v, 60, 3000) }),
      () => unlog(patch().pitch, 60, 3000),
    ),
    a(
      'lfoRate',
      'LFO rate',
      'fader',
      (v) => dubBox.updatePatch({ lfoRate: log(v, 0.1, 20) }),
      () => unlog(patch().lfoRate, 0.1, 20),
    ),
    a(
      'lfoDepth',
      'LFO depth',
      'fader',
      (v) => dubBox.updatePatch({ lfoDepth: v * 24 }),
      () => patch().lfoDepth / 24,
    ),
    a(
      'echo',
      'Echo (send)',
      'fader',
      (v) => dubBox.updatePatch({ echo: v }),
      () => patch().echo,
    ),
    a(
      'feedback',
      'Echo (feedback)',
      'fader',
      (v) => dubBox.updatePatch({ feedback: v * 0.95 }),
      () => patch().feedback / 0.95,
    ),
    a('pfl', 'Headphone cue (PFL)', 'button', () => dubBox.togglePfl()),
    ...[0, 1, 2, 3].map((i) => a('slot' + (i + 1), 'Quick pad ' + (i + 1), 'hold', (v) => dubBox.fireSlot(i, v > 0))),
    // The sound the keyboard (and FIRE) plays: one of the 4 quick buttons, without firing it.
    ...[0, 1, 2, 3].map((i) =>
      a('pick' + (i + 1), 'Pick the sound of quick pad ' + (i + 1), 'button', () => {
        const slot = dubBox.get().slots[i]
        if (!slot) return
        dubBox.usePreset(slot.name)
        if (dubBox.get().preset !== slot.name) dubBox.updatePatch({ ...slot.patch })
      }),
    ),
    a('surprise', 'Surprise', 'button', () => dubBox.surprise()),
    a('next', 'Next preset', 'button', () => dubBox.stepPreset(1)),
    a('prev', 'Previous preset', 'button', () => dubBox.stepPreset(-1)),
  ]
}

/** 8 beats of the deck that is playing, else 4 seconds (same rule as the A / B buttons of the mixer). */
function eightBeats(): number {
  const playing = decks.map((d) => d.get()).find((d) => d.playing && d.bpm)
  return playing?.bpm ? Math.min(12, Math.max(2, (8 * 60) / (playing.bpm * playing.rate))) : 4
}

/** The deck waiting to come in follows the one the crowd hears (tempo and beat), like SYNC pressed on it. */
function beatmatch(): void {
  const live = liveDeck()
  if (!live) return
  const incoming = decks.find((d) => d !== live)!
  if (!incoming.get().syncOn) incoming.sync(live)
}

export const actions: Action[] = [
  { id: 'mixer.crossfader', label: 'Crossfader', group: 'Mixer', type: 'fader', run: (v) => mixer.setCrossfader(v) },
  { id: 'mixer.fadeA', label: 'Move to A (8 beats)', group: 'Mixer', type: 'button', run: () => mixer.autoFade(0, eightBeats()) },
  { id: 'mixer.fadeB', label: 'Move to B (8 beats)', group: 'Mixer', type: 'button', run: () => mixer.autoFade(1, eightBeats()) },
  {
    id: 'mixer.cueMaster',
    label: 'Master in the headphones (on / off)',
    group: 'Mixer',
    type: 'button',
    run: () => mixer.setCueMix(mixer.get().cueMix > 0.5 ? 0 : 1),
  },
  { id: 'mixer.beatmatch', label: 'Beatmatch: sync the incoming deck', group: 'Mixer', type: 'button', run: () => beatmatch() },
  { id: 'mixer.master', label: 'Master', group: 'Mixer', type: 'fader', run: (v) => mixer.setMaster(v) },
  { id: 'mixer.hpVolume', label: 'Volume headphone', group: 'Mixer', type: 'fader', run: (v) => mixer.setHeadphoneVolume(v) },
  { id: 'mixer.rec', label: 'Record / stop', group: 'Mixer', type: 'button', run: () => mixer.toggleRecording() },
  { id: 'mixer.cueMix', label: 'Cue / master mix', group: 'Mixer', type: 'fader', run: (v) => mixer.setCueMix(v) },
  { id: 'master.panic', label: 'PANIC: reset the audio engine', group: 'Mixer', type: 'button', run: () => void panic.run() },
  { id: 'browser.open', label: 'Open the library', group: 'Browser', type: 'button', run: () => ui.open('library') },
  { id: 'browser.scroll', label: 'Turn (moves the selection)', group: 'Browser', type: 'jog', run: (v) => browseStep(Math.sign(v)) },
  { id: 'browser.down', label: 'Selection down', group: 'Browser', type: 'button', run: () => browseStep(1) },
  { id: 'browser.up', label: 'Selection up', group: 'Browser', type: 'button', run: () => browseStep(-1) },
  { id: 'browser.pageDown', label: 'Down 10', group: 'Browser', type: 'button', run: () => browseStep(10) },
  { id: 'browser.pageUp', label: 'Up 10', group: 'Browser', type: 'button', run: () => browseStep(-10) },
  { id: 'browser.loadA', label: 'Load on deck A', group: 'Browser', type: 'button', run: () => browseLoad('A') },
  { id: 'browser.loadB', label: 'Load on deck B', group: 'Browser', type: 'button', run: () => browseLoad('B') },
  { id: 'browser.loadFree', label: 'Load on the free deck', group: 'Browser', type: 'button', run: () => browseLoad('free') },
  ...dubBoxActions(),
  ...rackActions(),
  ...(Object.keys(MOVES) as Move[]).map((m): Action => ({
    id: 'moves.' + m,
    label: MOVES[m].label,
    group: 'Transitions',
    type: 'button',
    run: () => moves.run(m),
  })),
  ...deckActions(decks[0], decks[1]),
  ...deckActions(decks[1], decks[0]),
  ...Array.from({ length: PADS }, (_, i): Action => ({
    id: 'sampler.pad' + (i + 1),
    label: 'Sample ' + (i + 1),
    group: 'Sampler',
    // 'hold': TOUCH also needs the button's release.
    type: 'hold',
    run: (v) => (v > 0 ? sampler.press(i) : sampler.release(i)),
  })),
  { id: 'sampler.stop', label: 'Sampler: STOP', group: 'Sampler', type: 'button', run: () => sampler.stopAll() },
  { id: 'sampler.cue', label: 'Sampler: CUE', group: 'Sampler', type: 'button', run: () => sampler.toggleCue() },
  {
    id: 'sampler.mode',
    label: 'Sampler: LATCH / TOUCH / LOOP',
    group: 'Sampler',
    type: 'button',
    run: () => sampler.setMode(PLAY_MODES[(PLAY_MODES.findIndex((m) => m.id === sampler.get().mode) + 1) % PLAY_MODES.length].id),
  },
]
const actionById = new Map(actions.map((a) => [a.id, a]))

/**
 * One control of the phone controller (src/remote.ts): the action by its id, with a value in the action's own
 * range (button / hold: pressed > 0; fader 0..1; center -1..1; jog: ticks). Unknown ids do nothing.
 */
export function runAction(id: string, value: number): Action | null {
  const action = actionById.get(id)
  if (!action || !Number.isFinite(value)) return null
  switch (action.type) {
    case 'button':
      if (value > 0) action.run(1)
      break
    case 'hold':
      action.run(value > 0 ? 1 : 0)
      break
    case 'fader':
      action.run(Math.min(1, Math.max(0, value)))
      break
    case 'center':
      action.run(Math.min(1, Math.max(-1, value)))
      break
    case 'jog':
      action.run(Math.min(200, Math.max(-200, value)))
      break
  }
  return action
}

/**
 * Factory mapping for Hercules DJControl Inpulse 200/300 (codes taken from the Mixxx mappings).
 * Deck A = MIDI channel 2, deck B = channel 3, pads on channels 7/8, crossfader on channel 1.
 * The Inpulse 200 has no mid EQ knob; that entry is simply never triggered there.
 */
function herculesInpulse(): Record<string, string> {
  const map: Record<string, string> = { 'c:0:0': 'mixer.crossfader' }
  const sides: [string, number, number][] = [
    ['deckA.', 1, 6],
    ['deckB.', 2, 7],
  ]
  for (const [p, ch, pads] of sides) {
    map[`n:${ch}:7`] = p + 'play'
    map[`n:${ch}:6`] = p + 'cue'
    map[`n:${ch}:5`] = p + 'sync'
    map[`n:${ch}:12`] = p + 'pfl'
    map[`c:${ch}:0`] = p + 'volume'
    map[`c:${ch}:1`] = p + 'filter'
    map[`c:${ch}:2`] = p + 'low'
    map[`c:${ch}:3`] = p + 'mid'
    map[`c:${ch}:4`] = p + 'high'
    map[`c:${ch}:8`] = p + 'pitch' // coarse byte of the 14-bit fader
    map[`c:${ch}:9`] = p + 'jog' // outer ring
    map[`c:${ch}:10`] = p + 'jog' // touch surface
    for (let i = 0; i < 4; i++) {
      map[`n:${pads}:${i}`] = p + 'hotcue' + (i + 1)
      map[`n:${pads}:${16 + i}`] = p + 'loop' + [1, 2, 4, 8][i]
    }
  }
  return map
}

/**
 * Pioneer DDJ-400 (and DDJ-FLX4, which speaks the same messages), after Pioneer's MIDI message list:
 * deck 1 on MIDI channel 1, deck 2 on 2, the mixer's shared controls (crossfader, filters, browser)
 * on 7, the performance pads on 8 (deck 1) and 10 (deck 2), their SHIFT layer on 9 and 11. SHIFT
 * changes the note a button sends, so second functions are plain notes here. Faders are 14-bit (the
 * coarse CC is enough). Jogs are relative around 64 (65 = one step forward, 63 = one back): marked
 * "enc:…" = "c64" so the handler reads them that way. Lights answer on the same channel and note.
 */
function pioneerDdj400(): Record<string, string> {
  const map: Record<string, string> = {
    'c:6:31': 'mixer.crossfader',
    'c:6:23': 'deckA.filter',
    'c:6:24': 'deckB.filter',
    'c:6:64': 'browser.scroll', // BROWSE turn: 1 = down, 127 = up
    'n:6:65': 'browser.open', // BROWSE press
    'n:6:70': 'browser.loadA',
    'n:6:71': 'browser.loadB',
    'n:4:71': 'rack.throwLive', // BEAT FX ON/OFF: the deck on air into the tape echo
  }
  const sides: [string, number, number, number][] = [
    ['deckA.', 0, 7, 8],
    ['deckB.', 1, 9, 10],
  ]
  for (const [p, ch, pads, shiftPads] of sides) {
    map[`n:${ch}:11`] = p + 'play'
    map[`n:${ch}:71`] = p + 'rewind' // SHIFT + PLAY: pull up!
    map[`n:${ch}:12`] = p + 'cue'
    map[`n:${ch}:72`] = p + 'pitchReset' // SHIFT + CUE
    map[`n:${ch}:88`] = p + 'sync'
    map[`n:${ch}:92`] = p + 'keylock' // SHIFT + BEAT SYNC
    map[`n:${ch}:63`] = p + 'shift'
    map[`n:${ch}:84`] = p + 'pfl' // headphone CUE
    map[`n:${ch}:104`] = p + 'dub' // SHIFT + headphone CUE: dub throw
    map[`n:${ch}:16`] = p + 'loopIn'
    map[`n:${ch}:17`] = p + 'loopOut'
    map[`n:${ch}:77`] = p + 'loop4' // 4 BEAT / EXIT
    map[`n:${ch}:81`] = p + 'loopHalf' // CUE/LOOP CALL ◀
    map[`n:${ch}:83`] = p + 'loopDouble' // CUE/LOOP CALL ▶
    map[`c:${ch}:0`] = p + 'pitch'
    map[`c:${ch}:19`] = p + 'volume'
    map[`c:${ch}:4`] = p + 'gain'
    map[`c:${ch}:7`] = p + 'high'
    map[`c:${ch}:11`] = p + 'mid'
    map[`c:${ch}:15`] = p + 'low'
    map[`c:${ch}:33`] = p + 'jog' // side of the platter: bend
    map[`c:${ch}:34`] = p + 'jogTop' // top of the platter, touched: scratch
    map[`c:${ch}:35`] = p + 'jog' // top of the platter, not touched
    for (const cc of [33, 34, 35]) map[`enc:c:${ch}:${cc}`] = 'c64'
    map[`n:${ch}:54`] = p + 'jogTouch'
    // Pad mode buttons: HOT CUE · BEAT LOOP · BEAT JUMP · SAMPLER, as the app's CUE · LOOP · STEMS · RIDDIM.
    map[`n:${ch}:27`] = p + 'padModeCue'
    map[`n:${ch}:109`] = p + 'padModeLoop'
    map[`n:${ch}:32`] = p + 'padModeStems'
    map[`n:${ch}:34`] = p + 'padModeRiddim'
    // Eight pads in two rows: the top four follow the app's pad mode, the bottom four are the second
    // function. Each DDJ pad mode sends its own notes (0, 32, 48, 96 …): all of them do the same here.
    for (const base of [0, 32, 48, 96]) {
      for (let i = 0; i < 4; i++) {
        map[`n:${pads}:${base + i}`] = p + 'pad' + (i + 1)
        map[`n:${pads}:${base + 4 + i}`] = p + 'padAlt' + (i + 1)
        map[`n:${shiftPads}:${base + i}`] = p + 'padAlt' + (i + 1)
      }
    }
  }
  return map
}

/**
 * Hercules DJControl Inpulse 200 MK2, from the controller's own messages (recorded control by control):
 * mixer on MIDI channel 1, deck A on 2, deck B on 3, pads on 7 / 8. Faders send 14 bits (CC n and n+32);
 * the coarse byte is enough. Two-band EQ (bass, treble) plus filter and gain. Jogs: ring CC 9, top CC 10 (scratch in VINYL mode),
 * relative (1 = forward, 127 = back). Lights answer on the same channel and note (127 on, 0 off).
 */
function herculesInpulse200Mk2(): Record<string, string> {
  const map: Record<string, string> = {
    'c:0:0': 'mixer.crossfader',
    // Browser (recorded): knob turns CC 1 (1 = down, 127 = up); LOAD A / B are note 13 of each deck.
    'c:0:1': 'browser.scroll',
    'n:0:0': 'browser.open', // BROWSER
    'n:0:3': 'browser.loadFree', // ASSIST / PREP: the selected track ready on the free deck
    'n:0:2': 'mixer.cueMaster', // MASTER (headphones hear the master)
    'n:0:1': 'mixer.beatmatch', // BEATMATCH GUIDE
    'n:1:13': 'browser.loadA',
    'n:2:13': 'browser.loadB',
    // MASTER and HEADPHONES knobs (14-bit).
    'c:0:3': 'mixer.master',
    'c:0:4': 'mixer.hpVolume',
  }
  const sides: [string, number, number][] = [
    ['deckA.', 1, 6],
    ['deckB.', 2, 7],
  ]
  for (const [p, ch, pads] of sides) {
    map[`n:${ch}:7`] = p + 'play'
    map[`n:${ch}:6`] = p + 'cue'
    map[`n:${ch}:5`] = p + 'sync'
    map[`n:${ch}:12`] = p + 'pfl'
    map[`c:${ch}:0`] = p + 'volume'
    map[`c:${ch}:1`] = p + 'filter'
    map[`c:${ch}:2`] = p + 'low'
    map[`c:${ch}:4`] = p + 'high'
    map[`c:${ch}:5`] = p + 'gain'
    map[`c:${ch}:8`] = p + 'pitch'
    map[`c:${ch}:9`] = p + 'jog'
    map[`c:${ch}:10`] = p + 'jogTop'
    map[`n:${ch}:8`] = p + 'jogTouch' // touch sensor on top of the platter
    map[`n:${ch}:4`] = p + 'shift'
    map[`n:${ch}:3`] = p + 'vinyl'
    map[`n:${ch}:9`] = p + 'loopIn'
    map[`n:${ch}:10`] = p + 'loopOut'
    // Pads follow the on-screen pad mode; with SHIFT the controller sends them 8 notes higher (2nd function).
    for (let i = 0; i < 4; i++) {
      map[`n:${pads}:${i}`] = p + 'pad' + (i + 1)
      map[`n:${pads}:${i + 8}`] = p + 'padAlt' + (i + 1)
    }
    // Pad mode buttons: HOT CUE (with SHIFT: LOOP) and STEMS (with SHIFT: SAMPLER).
    map[`n:${ch}:15`] = p + 'padModeCue'
    map[`s:n:${ch}:15`] = p + 'padModeLoop'
    map[`n:${ch}:16`] = p + 'padModeStems'
    map[`s:n:${ch}:16`] = p + 'padModeRiddim'
    // SHIFT + …: rewind on PLAY (pull up!), pitch to zero on CUE, key lock on SYNC, dub throw on the headphones button.
    map[`s:n:${ch}:7`] = p + 'rewind'
    map[`s:n:${ch}:6`] = p + 'pitchReset'
    map[`s:n:${ch}:5`] = p + 'keylock'
    map[`s:n:${ch}:12`] = p + 'dub'
  }
  return map
}

/**
 * The computer keyboard, for playing without a controller (physical keys, so it is the same on any
 * layout). Left hand deck A, right hand deck B, the dub moves in the middle; SHIFT gives the second
 * function of a pad. Digits stay free for the sampler tab, arrows and Enter for the library.
 *   A: Q W E R pads · A play · S cue · D sync · F pad mode · Z throw · X dub · C rewind · V headphones
 *   B: U I O P pads · J play · K cue · L sync · Ç pad mode · - throw · . dub · , rewind · M headphones
 *   T / Y pass to A / B · G siren (held) · H spring · B drop · space throw the deck playing · \ talk (held)
 */
function keyboardMap(): Record<string, string> {
  const map: Record<string, string> = {}
  const deck = (name: 'A' | 'B', pads: string[], keys: Record<string, string>) => {
    pads.forEach((k, i) => {
      map['kb:' + k] = `deck${name}.pad${i + 1}`
      map['kb:s:' + k] = `deck${name}.padAlt${i + 1}`
    })
    for (const [k, id] of Object.entries(keys)) map['kb:' + k] = id.includes('.') ? id : `deck${name}.${id}`
  }
  deck('A', ['KeyQ', 'KeyW', 'KeyE', 'KeyR'], {
    KeyA: 'play',
    KeyS: 'cue',
    KeyD: 'sync',
    KeyF: 'padModeNext',
    's:KeyF': 'padModePrev',
    KeyZ: 'rack.throwA',
    KeyX: 'dub',
    KeyC: 'rewind',
    KeyV: 'pfl',
  })
  deck('B', ['KeyU', 'KeyI', 'KeyO', 'KeyP'], {
    KeyJ: 'play',
    KeyK: 'cue',
    KeyL: 'sync',
    Semicolon: 'padModeNext',
    's:Semicolon': 'padModePrev',
    Slash: 'rack.throwB',
    Period: 'dub',
    Comma: 'rewind',
    KeyM: 'pfl',
  })
  Object.assign(map, {
    'kb:KeyT': 'mixer.fadeA',
    'kb:KeyY': 'mixer.fadeB',
    'kb:KeyG': 'dubbox.fire',
    'kb:s:KeyG': 'dubbox.next',
    'kb:KeyH': 'rack.crash',
    'kb:s:KeyH': 'rack.autodub',
    'kb:KeyB': 'rack.drop',
    'kb:Space': 'rack.throwLive',
    'kb:Backslash': 'rack.talkHold',
  })
  return map
}

/** A preset either maps the main controller (plain keys) or one named device ("d:<device>|…" keys) alongside it. */
export const presets: { name: string; match?: RegExp; device?: string; prefix?: string; build(): Record<string, string> }[] = [
  { name: 'Computer keyboard', prefix: 'kb:', build: keyboardMap },
  {
    // A PlayStation pad (DualShock 4 / DualSense) over Bluetooth, read through the Gamepad API: the dub side.
    name: 'PlayStation gamepad: dub',
    prefix: 'gp:',
    build: () => ({
      // ── normal ──
      'gp:b:0': 'dubbox.fire', // ✕ siren while held
      'gp:b:1': 'rack.throwLive', // ○ throw the deck playing into the tape echo
      'gp:b:2': 'rack.crash', // □ HIT: strike the spring
      'gp:b:3': 'rack.drop', // △ drop the bass for a bar
      'gp:b:4': 'rack.padShift', // L1 held: the second layer below
      'gp:b:5': 'rack.talkHold', // R1 held: the MC speaks
      'gp:b:6': 'rack.isoLowPull', // L2 / R2, analog: bass / top pulled out as deep as the trigger
      'gp:b:7': 'rack.isoTopPull',
      'gp:b:8': 'rack.tap', // SHARE: echo time by hand
      'gp:b:9': 'rack.autodub', // OPTIONS: automatic dub on / off
      'gp:b:10': 'dubbox.next', // L3: next sound for ✕ (FIRE)
      'gp:b:11': 'rack.echoTail', // R3: the repeats die away
      'gp:b:12': 'dubbox.slot1', // D-pad: the 4 quick sounds
      'gp:b:15': 'dubbox.slot2',
      'gp:b:13': 'dubbox.slot3',
      'gp:b:14': 'dubbox.slot4',
      'gp:b:16': 'rack.talk', // PS: microphone open / closed
      'gp:b:17': 'rack.liveRewind', // touchpad: pull up!
      'gp:a:0': 'dubbox.filter', // left stick ↔ siren filter (springs back), ↕ siren pitch (nudged, stays)
      'gp:a:1': 'dubbox.pitch',
      'gp:a:2': 'rack.liveFilter', // right stick ↔ filter of the deck playing, ↕ echo repeats (nudged, stays)
      'gp:a:3': 'rack.echoFeedback',
      // ── with L1 (SHIFT) held ──
      'gp:s:b:0': 'dubbox.throw', // ✕ the siren into the echo
      'gp:s:b:1': 'rack.liveDub', // ○ DUB effect of the deck playing
      'gp:s:b:2': 'rack.killMidHold', // □ mids gone while held
      'gp:s:b:3': 'dubbox.pfl', // △ siren in the headphones
      'gp:s:b:5': 'rack.voiceThrow', // R1 the voice into its echo (PS opens / closes the mic)
      'gp:s:b:11': 'rack.voiceNext', // R3 next ready-made voice
      'gp:s:b:6': 'rack.isoMidPull', // L2 mids pulled out
      'gp:s:b:7': 'rack.weightPush', // R2 more sub
      'gp:s:b:8': 'rack.echoSync', // SHARE echo back on the beat
      'gp:s:b:10': 'dubbox.surprise', // L3 a random variation of the sound (on purpose: it changes it)
      'gp:s:b:12': 'dubbox.prev', // ↑ ↓ siren sound before / after
      'gp:s:b:13': 'dubbox.next',
      'gp:s:b:14': 'rack.divPrev', // ← → echo shorter / longer (1/8 … 3/4)
      'gp:s:b:15': 'rack.divNext',
      'gp:s:a:0': 'dubbox.lfoRate', // left stick: siren wobble speed ↔, depth ↕
      'gp:s:a:1': 'dubbox.lfoDepth',
      'gp:s:a:2': 'rack.echoTone', // right stick: echo tone ↔, spring ↕
      'gp:s:a:3': 'rack.spring',
    }),
  },
  {
    // Any key plays the Dub Box siren as notes; the pitch wheel bends it, the modulation wheel wobbles it.
    // Kept to its own mappings, so its channel 1 never moves the Hercules mixer.
    name: 'M-Audio O2: sirene e dub',
    device: 'USB O2',
    build: () => {
      const d = 'd:USB O2|'
      return {
        [d + 'keys']: 'dubbox.keys',
        [d + 'only']: 'device.only',
        // Knobs 1-8 (as recorded) and the slider.
        [d + 'c:0:73']: 'dubbox.lfoRate',
        [d + 'c:0:72']: 'dubbox.echo',
        [d + 'c:0:74']: 'dubbox.filter',
        [d + 'c:0:71']: 'dubbox.level',
        [d + 'c:0:84']: 'rack.echoFeedback',
        [d + 'c:0:5']: 'rack.echoTone',
        [d + 'c:0:93']: 'rack.spring',
        [d + 'c:0:10']: 'rack.weight',
        [d + 'c:0:7']: 'rack.echoLevel',
        // Program buttons 1-8 (they also send a bank select, ignored).
        [d + 'g:0:0']: 'dubbox.pick1',
        [d + 'g:0:1']: 'dubbox.pick2',
        [d + 'g:0:2']: 'dubbox.pick3',
        [d + 'g:0:3']: 'dubbox.pick4',
        [d + 'g:0:4']: 'rack.crash',
        [d + 'g:0:5']: 'rack.drop',
        [d + 'g:0:6']: 'moves.echoOut',
        [d + 'g:0:7']: 'dubbox.surprise',
        [d + 'c:0:0']: 'ignore',
        [d + 'c:0:32']: 'ignore',
      }
    },
  },
  { name: 'Pioneer DDJ-400', match: /DDJ-?400/i, build: pioneerDdj400 },
  { name: 'Pioneer DDJ-FLX4', match: /DDJ-?FLX4/i, build: pioneerDdj400 },
  { name: 'Hercules DJControl Inpulse 200 MK2', match: /Inpulse 200 Mk ?2/i, build: herculesInpulse200Mk2 },
  { name: 'Hercules DJControl Inpulse 200 / 300', build: herculesInpulse },
]

export interface MidiState {
  supported: boolean
  connected: boolean
  inputs: string[]
  mappings: Record<string, string> // midi key → action id
  learning: string | null // action id waiting for a control
  last: string | null
  error: string | null
  gamepad: string | null // name of the game controller in use, if any
}

const LS_MAP = 'vx_midi_map'
const LS_ON = 'vx_midi_on'
const LS_APPLIED = 'vx_midi_applied'

/** Same mapping, same text: keys in a fixed order. */
const sorted = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)))

function loadMappings(): Record<string, string> {
  try {
    const map: Record<string, string> = JSON.parse(localStorage.getItem(LS_MAP) || '{}')
    // The SAMPLER pad mode became RIDDIM: a control mapped to it keeps its place.
    for (const k in map) map[k] = map[k].replace(/\.padModeSampler$/, '.padModeRiddim')
    return map
  } catch {
    return {}
  }
}

/** Version of the built-in controller layout: a new one replaces the old on the next connection. */
const PAD_LAYOUT = '4'
/** Same, for the computer keyboard. */
const KB_LAYOUT = '1'

/** PlayStation names of the Gamepad API's standard buttons and axes. */
const PAD_BUTTONS = ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'SHARE', 'OPTIONS', 'L3', 'R3', '↑', '↓', '←', '→', 'PS', 'touchpad']
const PAD_AXES = ['left stick ↔', 'left stick ↕', 'right stick ↔', 'right stick ↕']

/** Human-readable name for a mapping key such as "n:0:36" or "c:1:7". */
export function describeKey(key: string): string {
  const device = key.match(/^d:([^|]*)\|(.*)$/)
  if (device) return device[1] + ' · ' + describeKey(device[2])
  if (key.startsWith('s:')) return 'SHIFT + ' + describeKey(key.slice(2))
  const kb = key.match(/^kb:(s:)?(.+)$/)
  if (kb) return 'Keyboard · ' + (kb[1] ? 'SHIFT + ' : '') + keyName(kb[2])
  const gp = key.match(/^gp:(s:)?([ba]):(\d+)$/)
  if (gp)
    return (
      'Gamepad · ' +
      (gp[1] ? 'SHIFT + ' : '') +
      (gp[2] === 'b' ? (PAD_BUTTONS[Number(gp[3])] ?? 'button ' + gp[3]) : (PAD_AXES[Number(gp[3])] ?? 'axis ' + gp[3]))
    )
  const [type, ch, num] = key.split(':')
  const channel = 'ch' + (Number(ch) + 1)
  if (type === 'n') return 'Note ' + num + ' ' + channel
  if (type === 'g') return 'Program ' + (Number(num) + 1) + ' ' + channel
  if (type === 'c') return 'CC ' + num + ' ' + channel
  return 'Pitch bend ' + channel
}

/** "KeyQ" → "Q", "Semicolon" → "Ç" (the key in that place on a Portuguese keyboard). */
function keyName(code: string): string {
  const named: Record<string, string> = {
    Space: 'Space',
    Semicolon: 'Ç',
    Quote: 'º',
    Comma: ',',
    Period: '.',
    Slash: '-',
    Backslash: '\\',
    Backquote: '<',
    BracketLeft: '+',
    BracketRight: '´',
    Minus: "'",
    Equal: '«',
    Enter: 'Enter',
    Tab: 'Tab',
    Backspace: '⌫',
    Escape: 'Esc',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
  }
  return named[code] ?? code.replace(/^(Key|Digit|Numpad)/, '')
}

/** Which kind of control a mapping key belongs to: learning one kind keeps the others' mappings. */
const sourceOf = (key: string): string => (key.startsWith('kb:') ? 'kb' : key.startsWith('gp:') ? 'gp' : 'midi')

/** Keys being typed into a field are not shortcuts. */
function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}

/** SHIFT held on each deck of the controller. */
const shiftHeld = { A: false, B: false }
/** VINYL mode of each deck's jog (on by default, as on the controller). */
const vinyl = { A: true, B: true }

/**
 * Whether the light of a button mapped to `id` should be on now. 0.5 = blinking (a loaded deck waiting to play).
 */
function ledFor(id: string): number {
  const deck = decks.find((d) => id.startsWith('deck' + d.name + '.'))
  if (deck) {
    const s = deck.get()
    const what = id.slice(6)
    if (what === 'play') return s.playing ? 1 : s.kind !== 'none' ? 0.5 : 0
    if (what === 'cue') return deck.atCue ? 1 : 0
    if (what === 'sync') return s.syncOn ? 1 : 0
    if (what === 'pfl') return s.pfl ? 1 : 0
    if (what.startsWith('hotcue')) return s.hotcues[Number(what.slice(6)) - 1] != null ? 1 : 0
    if (/^loop\d+$/.test(what)) return s.loop?.beats === Number(what.slice(4)) ? 1 : 0
    if (what === 'keylock') return s.keyLock || s.kind === 'youtube' ? 1 : 0
    if (what === 'fxOn') return s.fxOn ? 1 : 0
    if (what === 'dub') return s.dubbing ? 1 : 0
    if (what.startsWith('stem.')) return s.stems[what.slice(5) as keyof typeof s.stems] ? 1 : 0
    if (what === 'shift') return shiftHeld[deck.name as 'A' | 'B'] ? 1 : 0
    if (what === 'vinyl') return vinyl[deck.name as 'A' | 'B'] ? 1 : 0
    if (what === 'loopIn') return s.loopIn !== null || s.loop ? 1 : 0
    if (what === 'loopOut') return s.loop ? 1 : 0
    if (/^pad\d$/.test(what)) {
      const i = Number(what.slice(3)) - 1
      const mode = padModes.get()[deck.name as 'A' | 'B']
      if (mode === 'cue') return s.hotcues[i] != null ? 1 : 0
      if (mode === 'loop') return i < 2 ? (s.loop?.beats === [4, 8][i] ? 1 : 0) : i === 2 ? (s.loopIn !== null ? 1 : 0) : s.loop ? 1 : 0
      if (mode === 'riddim') return i < 3 && riddimOn(s.stems, i) ? 1 : 0
      return s.stems[STEMS[i]] ? 1 : 0
    }
    if (what === 'padModeCue') return padModes.get()[deck.name as 'A' | 'B'] === 'cue' ? 1 : 0
    if (what === 'padModeLoop') return padModes.get()[deck.name as 'A' | 'B'] === 'loop' ? 1 : 0
    if (what === 'padModeStems') {
      const m = padModes.get()[deck.name as 'A' | 'B']
      return m === 'stems' ? 1 : m === 'riddim' ? 0.5 : 0 // RIDDIM is SHIFT + STEMS: its light blinks
    }
    return 0
  }
  if (id.startsWith('moves.')) return moves.get().running === id.slice(6) ? 1 : 0
  if (id === 'mixer.fadeA') return mixer.get().fading === 0 ? 1 : 0
  if (id === 'mixer.fadeB') return mixer.get().fading === 1 ? 1 : 0
  if (id === 'mixer.rec') return mixer.get().recording ? 1 : 0
  if (id === 'rack.autodub') return autoDub.get().on ? 1 : 0
  if (id === 'rack.killLow') return isolator.get().killLow ? 1 : 0
  if (id === 'rack.killMid') return isolator.get().killMid ? 1 : 0
  if (id === 'rack.killTop') return isolator.get().killTop ? 1 : 0
  if (id === 'rack.talk' || id === 'rack.talkHold') return mic.get().talk ? 1 : 0
  if (id === 'mixer.cueMaster') return mixer.get().cueMix > 0.5 ? 1 : 0
  if (id === 'mixer.beatmatch') return decks.some((d) => d.get().syncOn) ? 1 : 0
  if (id === 'browser.open') return ui.get().tab === 'library' ? 1 : 0
  return 0
}

class Midi extends Store<MidiState> {
  private access: MIDIAccess | null = null
  /** Controllers that take light messages back (the known ones, by name). */
  private outputs: MIDIOutput[] = []
  /** Last value sent to each light, so only changes go out. */
  private lit = new Map<string, number>()
  private blink = false
  private ledQueued = false

  constructor() {
    super({
      supported: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator,
      connected: false,
      inputs: [],
      mappings: loadMappings(),
      learning: null,
      last: null,
      error: null,
      gamepad: null,
    })
    // Desktop app: MIDI is on from the start, so a controller just plugged in works straight away.
    if (this.state.supported && localStorage.getItem(LS_ON) !== '0') void this.connect()
    // Lights: follow the decks, transitions and mixer; a loaded deck that is not playing blinks its PLAY.
    for (const store of [...decks, moves, mixer, ui, padModes, sampler, autoDub, isolator, mic]) store.subscribe(() => this.queueLeds())
    // The computer keyboard: its own mapping (kb: keys), set up the first time and when the built-in one improves.
    window.addEventListener('keydown', (e) => this.onKey(e, true))
    window.addEventListener('keyup', (e) => this.onKey(e, false))
    window.addEventListener('blur', () => this.releaseKeys())
    try {
      if (localStorage.getItem('vx_kb_layout') !== KB_LAYOUT || !Object.keys(this.state.mappings).some((k) => k.startsWith('kb:'))) {
        const mine = Object.entries(this.state.mappings).filter(([k]) => k.startsWith('kb:'))
        const factory = keyboardMap()
        // A keyboard layout changed by hand is left alone.
        if (mine.every(([k, v]) => factory[k] === v)) this.applyPreset('Computer keyboard')
        localStorage.setItem('vx_kb_layout', KB_LAYOUT)
      }
    } catch {
      /* set up again next time */
    }
    // Closing the app leaves the controller dark, not frozen with the last lights on.
    window.addEventListener('beforeunload', () => {
      for (const key of this.lit.keys()) {
        const m = key.match(/^n:(\d+):(\d+)$/)
        if (m) for (const out of this.outputs) out.send([0x90 | Number(m[1]), Number(m[2]), 0])
      }
    })
    window.setInterval(() => {
      this.blink = !this.blink
      this.queueLeds() // also catches CUE lighting when the deck is parked on its cue point
    }, 450)
  }

  async connect(): Promise<void> {
    if (!this.state.supported) return
    try {
      this.access = await navigator.requestMIDIAccess()
      localStorage.setItem(LS_ON, '1')
      this.access.onstatechange = () => this.bind()
      this.bind()
      this.set({ connected: true, error: null })
    } catch {
      this.set({ error: 'MIDI access refused by the browser' })
    }
  }

  private bind(): void {
    if (!this.access) return
    const names: string[] = []
    this.access.inputs.forEach((input) => {
      if (input.state !== 'connected') return
      names.push(input.name || 'MIDI device')
      input.onmidimessage = (e) => this.handle(e, input.name || '')
    })
    this.set({ inputs: names })
    // The instrument keyboard unplugged with keys down: nothing keeps sounding.
    if (instrument.sink.device && !names.includes(instrument.sink.device)) instrument.sink.allOff?.()
    const isKnown = (name: string | null) => presets.some((p) => !p.device && p.match?.test(name ?? '')) // lights only on the main controller
    this.outputs = []
    this.access.outputs.forEach((o) => {
      if (o.state === 'connected' && isKnown(o.name)) this.outputs.push(o)
    })
    this.lit.clear() // a controller just plugged in has every light off: send them all again
    this.queueLeds()
    // A known controller gets its own preset by itself, unless the DJ has made the mapping their own:
    // nothing mapped yet, another controller's factory preset, or an older version of this one are replaced.
    // Extra devices (keyboard…) get their own preset once, if they have nothing mapped yet.
    for (const p of presets) {
      if (!p.device || !names.includes(p.device)) continue
      const build = p.build()
      const mine = Object.entries(this.state.mappings).filter(([k]) => k.startsWith('d:' + p.device + '|'))
      // Nothing mapped yet, or an older version of this preset not changed by hand (each of its keys is still in it).
      const untouched = mine.every(([k, v]) => build[k] === v || (k.endsWith('|keys') && v === 'dubbox.keys'))
      if (untouched && mine.length !== Object.keys(build).length) this.applyPreset(p.name)
    }
    const known = presets.find((p) => p.match && !p.device && names.some((n) => p.match!.test(n)))
    if (known) {
      const main = Object.fromEntries(Object.entries(this.state.mappings).filter(([k]) => sourceOf(k) === 'midi' && !k.startsWith('d:')))
      const now = JSON.stringify(sorted(main))
      const fresh = JSON.stringify(sorted(known.build()))
      const factory = !Object.keys(main).length || presets.some((p) => !p.device && JSON.stringify(sorted(p.build())) === now)
      const untouched = localStorage.getItem(LS_APPLIED) === now // last applied preset, not changed since
      if (now !== fresh && (factory || untouched)) this.applyPreset(known.name)
    }
  }

  /** Lights follow the app: refreshed on any change, at most once a frame. */
  queueLeds(): void {
    if (this.ledQueued || !this.outputs.length) return
    this.ledQueued = true
    requestAnimationFrame(() => {
      this.ledQueued = false
      this.sendLeds()
    })
  }

  private sendLeds(): void {
    for (const [key, id] of Object.entries(this.state.mappings)) {
      const m = key.match(/^n:(\d+):(\d+)$/)
      if (!m) continue
      const want = ledFor(id)
      const value = want === 0.5 ? (this.blink ? 1 : 0) : want
      if (this.lit.get(key) === value) continue
      this.lit.set(key, value)
      const message = [0x90 | Number(m[1]), Number(m[2]), value ? 0x7f : 0x00]
      for (const out of this.outputs) {
        try {
          out.send(message)
        } catch {
          /* unplugged meanwhile */
        }
      }
    }
  }

  /** What the last control did, for the status line (the phone controller reports here too). */
  say(last: string | null): void {
    this.set({ last })
  }

  learn(actionId: string | null): void {
    this.set({ learning: this.state.learning === actionId ? null : actionId })
  }

  unmap(actionId: string): void {
    const mappings = Object.fromEntries(Object.entries(this.state.mappings).filter(([, id]) => id !== actionId))
    this.saveMappings(mappings)
  }

  /** Replaces every mapping with a factory preset. */
  applyPreset(name: string): void {
    const preset = presets.find((p) => p.name === name)
    if (!preset) return
    const map = preset.build()
    const prefix = preset.prefix ?? (preset.device ? 'd:' + preset.device + '|' : null)
    // Only this preset's own part is replaced: the other controller keeps its mappings.
    const keep = Object.entries(this.state.mappings).filter(([k]) =>
      prefix ? !k.startsWith(prefix) : k.startsWith('d:') || k.startsWith('gp:') || k.startsWith('kb:'),
    )
    this.saveMappings({ ...Object.fromEntries(keep), ...map })
    // Remembered, so a later version of the preset can replace it as long as nothing was changed by hand.
    if (!prefix) localStorage.setItem(LS_APPLIED, JSON.stringify(sorted(map)))
  }

  keyFor(actionId: string): string | undefined {
    return Object.keys(this.state.mappings).find((k) => this.state.mappings[k] === actionId)
  }

  /** Every control mapped to an action (controller, game controller, keyboard). */
  keysFor(actionId: string): string[] {
    return Object.keys(this.state.mappings).filter((k) => this.state.mappings[k] === actionId)
  }

  // ───────────── computer keyboard ─────────────

  /** Which mapping a key held down went to (plain or SHIFT), so its release goes to the same one. */
  private keyRoute = new Map<string, string>()

  private onKey(e: KeyboardEvent, down: boolean): void {
    const code = e.code
    if (!code || /^(Shift|Control|Alt|Meta|CapsLock)/.test(code)) return
    // A key the control in focus already used (a knob's arrows, the CUE button's space) is not a shortcut too.
    if (down && (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typing(e.target))) return
    const learning = this.state.learning
    // Ajustes open: keys are for it (and for learning), not for playing.
    if (!learning && (ui.get().settings || loadGuard.get().ask)) return
    if (learning && down) {
      e.preventDefault()
      if (code === 'Escape') return this.learn(null)
      const key = 'kb:' + (e.shiftKey ? 's:' : '') + code
      const next = Object.fromEntries(Object.entries(this.state.mappings).filter(([k, id]) => id !== learning || sourceOf(k) !== 'kb'))
      next[key] = learning
      this.saveMappings(next)
      this.set({ learning: null, last: describeKey(key) })
      return
    }
    const mappings = this.state.mappings
    let route = this.keyRoute.get(code)
    if (down && !route) {
      const shifted = 'kb:s:' + code
      route = e.shiftKey && mappings[shifted] ? shifted : 'kb:' + code
      if (!mappings[route]) return // not a shortcut: the key does what it normally does
      this.keyRoute.set(code, route)
    }
    if (!route) return
    if (!down) this.keyRoute.delete(code)
    const action = actionById.get(mappings[route] ?? '')
    if (!action) return
    e.preventDefault() // e.g. space would also press the button in focus or scroll the page
    if (down && e.repeat && action.type !== 'jog') return
    switch (action.type) {
      case 'button':
        if (down) action.run(1)
        break
      case 'jog':
        if (down) action.run(1)
        break
      default:
        action.run(down ? 1 : 0) // hold; a fader or knob on a key: full while held
    }
    if (down && !e.repeat) {
      const sound = /^dubbox\.(next|prev|surprise|pick\d)$/.test(action.id) ? (dubBox.get().preset ?? dubBox.get().patch.sampleName) : ''
      this.set({ last: describeKey(route) + (sound ? ' · ' + sound : '') })
    }
  }

  /** Let go of every held key (the window lost focus while a key was down: its release never comes). */
  private releaseKeys(): void {
    for (const route of this.keyRoute.values()) {
      const action = actionById.get(this.state.mappings[route] ?? '')
      if (action && action.type !== 'button' && action.type !== 'jog') action.run(0)
    }
    this.keyRoute.clear()
  }

  private saveMappings(mappings: Record<string, string>): void {
    // A light whose button loses its function goes off.
    for (const key of this.lit.keys()) {
      const m = key.match(/^n:(\d+):(\d+)$/)
      if (m && !mappings[key]) for (const out of this.outputs) out.send([0x90 | Number(m[1]), Number(m[2]), 0])
    }
    this.lit.clear()
    localStorage.setItem(LS_MAP, JSON.stringify(mappings))
    this.set({ mappings })
    this.queueLeds()
  }

  // ───────────── game controller (Gamepad API, see src/gamepad.ts) ─────────────

  /** A game controller came or went; its dub preset is set up the first time it is seen. */
  setGamepad(name: string | null): void {
    this.set({ gamepad: name })
    if (!name) return
    // The controller's layout is set up the first time, and again when the built-in one improves.
    let seen = ''
    try {
      seen = localStorage.getItem('vx_pad_layout') ?? ''
    } catch {
      /* first time */
    }
    if (seen !== PAD_LAYOUT || !Object.keys(this.state.mappings).some((k) => k.startsWith('gp:'))) {
      this.applyPreset('PlayStation gamepad: dub')
      try {
        localStorage.setItem('vx_pad_layout', PAD_LAYOUT)
      } catch {
        /* applied again next time */
      }
    }
  }

  private padHeld = new Map<string, boolean>()
  /** SHIFT of the game controller held (the control mapped to rack.padShift). */
  private padShift = false
  /** Which mapping a control in use went to (plain or SHIFT), kept until it is let go. */
  private padRoute = new Map<string, string>()
  /** Sticks on faders, deflected now: nudged every frame by padTick. */
  private padStick = new Map<string, number>()
  private padValue = new Map<string, number>()

  /**
   * One control of the game controller. Buttons: `value` 0..1 (triggers are analog);
   * sticks (`axis`): -1..1, up and right positive.
   */
  fromGamepad(key: string, value: number, axis: boolean): void {
    const strong = Math.abs(value) > 0.6
    // Pressed / released, with a little hysteresis so a trigger at half way does not flicker.
    const was = this.padHeld.get(key) ?? false
    const down = was ? Math.abs(value) > 0.4 : strong
    this.padHeld.set(key, down)
    const mappings = this.state.mappings
    const isShift = mappings[key] === 'rack.padShift'
    const learning = this.state.learning
    if (learning) {
      if (!down || was || (isShift && learning !== 'rack.padShift')) {
        if (isShift) this.padShift = down
        return
      }
      const target = this.padShift ? 'gp:s:' + key.slice(3) : key
      const next = Object.fromEntries(Object.entries(mappings).filter(([k, id]) => id !== learning || sourceOf(k) !== 'gp'))
      next[target] = learning
      this.saveMappings(next)
      this.set({ learning: null, last: describeKey(target) })
      return
    }
    if (isShift) {
      this.padShift = down
      if (down !== was) this.set({ last: down ? 'Gamepad · SHIFT' : null })
      return
    }
    // The layer is chosen when the control starts moving and kept until it is let go,
    // so letting go of SHIFT first never leaves a held effect stuck on.
    const active = Math.abs(value) > 0.02
    let route = this.padRoute.get(key)
    if (!route && active) {
      const shifted = 'gp:s:' + key.slice(3)
      route = this.padShift && mappings[shifted] ? shifted : key
      this.padRoute.set(key, route)
    }
    if (!active) this.padRoute.delete(key)
    route ??= key
    const action = actionById.get(mappings[route] ?? '')
    if (!action) {
      if (down && !was) this.set({ last: describeKey(route) + ' (not mapped)' })
      return
    }
    switch (action.type) {
      case 'button':
        if (down && !was) action.run(1)
        break
      case 'hold':
        if (down !== was) action.run(down ? 1 : 0)
        break
      case 'center':
        // A stick springs back to the middle: the effect goes back to neutral by itself.
        action.run(axis ? value : value * 2 - 1)
        break
      case 'fader':
      case 'jog':
        // A trigger sets the value directly. A stick nudges it (padTick): pushed up / right it rises,
        // let go and it stays where it got to (a stick always springs back, so it cannot be a fader).
        if (!axis && action.type === 'fader') action.run(value)
        else if (value === 0) this.padStick.delete(route)
        else this.padStick.set(route, value)
        break
    }
    if (down && !was) {
      // Changing the sound from the controller: say which one it is now (the panel may be out of sight).
      const sound = /^dubbox\.(next|prev|surprise|pick\d)$/.test(action.id) ? (dubBox.get().preset ?? dubBox.get().patch.sampleName) : ''
      this.set({ last: describeKey(route) + (sound ? ' · ' + sound : action.id === 'dubbox.surprise' ? ' · surprise sound' : '') })
    }
  }

  /** Every frame while a game controller is connected: the sticks held on faders move them. */
  padTick(dt: number): void {
    for (const [route, v] of this.padStick) {
      const action = actionById.get(this.state.mappings[route] ?? '')
      if (!action) continue
      if (action.type === 'jog') {
        action.run(v * dt * 30)
        continue
      }
      const now = action.get?.() ?? this.padValue.get(route) ?? 0.5
      // Full push: bottom to top in about 1.5 s; a light push moves slowly, for fine settings.
      const next = Math.min(1, Math.max(0, now + Math.sign(v) * v * v * dt * 0.7))
      this.padValue.set(route, next)
      action.run(next)
      this.set({ last: describeKey(route) + ' · ' + Math.round(next * 100) + '%' })
    }
  }

  private handle(e: MIDIMessageEvent, device = ''): void {
    const data = e.data
    if (!data || data.length < 2) return
    const status = data[0]
    if (status >= 0xf0) return // clock / sysex
    const type = status & 0xf0
    const channel = status & 0x0f
    const d1 = data[1]
    const d2 = data.length > 2 ? data[2] : 0
    const noteOff = type === 0x80
    if (!noteOff && type !== 0x90 && type !== 0xb0 && type !== 0xe0 && type !== 0xc0) return // aftertouch… ignored

    // Program change (the numbered program buttons of a keyboard) acts as a button press.
    const plain =
      type === 0x90 || noteOff
        ? `n:${channel}:${d1}`
        : type === 0xb0
          ? `c:${channel}:${d1}`
          : type === 0xc0
            ? `g:${channel}:${d1}`
            : `p:${channel}`
    const released = noteOff || (type === 0x90 && d2 === 0)

    // Several controllers: a mapping can belong to one of them ("d:<name>|…"). Such a device can also be
    // kept to its own mappings only, so its channel 1 never collides with another controller's.
    // The device picked on JAM · INSTRUMENT plays the instruments: its notes, sustain and wheels go there
    // and trigger no mapped action (its program buttons still do).
    const sink = instrument.sink
    if (!this.state.learning && sink.device && sink.device === device && type !== 0xc0) {
      sink.message?.(type, channel, d1, d2, e.timeStamp)
      return
    }
    const dev = 'd:' + device + '|'
    const own = (k: string) => this.state.mappings[dev + k]
    if (!this.state.learning) {
      // Keyboard mode: every key plays the Dub Box (siren notes), the wheels bend and wobble it.
      if (own('keys') && (type === 0x90 || noteOff)) {
        if (released) sirenKeys.noteOff(d1)
        else sirenKeys.noteOn(d1)
        this.set({ last: device + ' · tecla ' + d1 })
        return
      }
      if (own('keys') && type === 0xe0) return sirenKeys.pitchWheel((((d2 << 7) | d1) - 8192) / 8192)
      if (own('keys') && type === 0xb0 && d1 === 1 && !own(plain)) return sirenKeys.modWheel(d2 / 127)
    }
    if (own(plain) === 'ignore') return // e.g. the bank-select that comes with a program change
    const isolated = !!own('only')
    const lookup = (k: string) => own(k) ?? (isolated ? undefined : this.state.mappings[k])

    // SHIFT of a deck: only remembered (it changes what the other buttons do), and lit while held.
    const shiftOf = lookup(plain)?.match(/^deck([AB])\.shift$/)
    if (shiftOf) {
      shiftHeld[shiftOf[1] as 'A' | 'B'] = !released
      this.queueLeds()
      if (!this.state.learning) return
    }
    // With SHIFT held, a button's second function (mapped as "s:…") wins over its normal one.
    const shifted = !shiftOf && (shiftHeld.A || shiftHeld.B)
    const base = shifted && (lookup('s:' + plain) || this.state.learning) ? 's:' + plain : plain
    // Learning with more than one controller plugged in: the mapping belongs to the one that was moved.
    const key = this.state.learning ? (this.state.inputs.length > 1 ? dev + base : base) : own(base) ? dev + base : base
    if (noteOff) {
      // Only "hold" actions care about the release of a key.
      const held = actionById.get(lookup(base) ?? '')
      if (held?.type === 'hold') held.run(0)
      return
    }

    const learning = this.state.learning
    if (learning) {
      if (released) return
      const mappings = Object.fromEntries(
        Object.entries(this.state.mappings).filter(([k, id]) => id !== learning || sourceOf(k) !== 'midi'),
      )
      mappings[key] = learning
      this.saveMappings(mappings)
      this.set({ learning: null, last: describeKey(key) })
      return
    }

    // Fine byte of a 14-bit fader (CC n+32) whose coarse byte is mapped: nothing to do, nothing to report.
    if (type === 0xb0 && d1 >= 32 && d1 < 64 && lookup(`c:${channel}:${d1 - 32}`)) return
    const action = actionById.get(lookup(base) ?? '')
    if (!action) {
      if (!released) this.set({ last: describeKey(key) + ' (not mapped)' })
      return
    }
    if (type === 0xc0) {
      if (action.type === 'button' || action.type === 'hold') action.run(1)
      return
    }
    const unit = type === 0xe0 ? ((d2 << 7) | d1) / 16383 : d2 / 127
    switch (action.type) {
      case 'button':
        if (d2 > 0) action.run(1)
        break
      case 'hold':
        action.run(d2 > 0 ? 1 : 0)
        break
      case 'fader':
        action.run(unit)
        break
      case 'center':
        // 7-bit controls have no exact middle: treat 63/64 as the detent.
        action.run(type === 0xb0 && (d2 === 63 || d2 === 64) ? 0 : unit * 2 - 1)
        break
      case 'jog':
        // Relative encoders: 1..63 = forward, 65..127 = backward (two's complement); some
        // (Pioneer) count around 64 instead: 65 = one step forward, 63 = one back.
        if (type !== 0xb0) break
        if (lookup('enc:' + plain) === 'c64') {
          if (d2 !== 64) action.run(d2 - 64)
        } else if (d2 !== 0 && d2 !== 64) action.run(d2 < 64 ? d2 : d2 - 128)
        break
    }
  }
}

export const midi = new Midi()

knob.held = (action) => midi.get().inputs.length > 0 && midi.keysFor(action).some((k) => !k.startsWith('kb:'))
