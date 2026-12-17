import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { drums, LENGTHS, VOICE_MAX_S, type PatternId } from '../engine/drums'
import { KITS, VOICES } from '../engine/drumkit'
import { padName, sampler } from '../engine/sampler'
import { toast } from '../toasts'
import { RowMenu, type RowMenuItem } from './RowMenu'
import { GroovesPanel } from './GroovesPanel'
import { FromDeckPanel } from './FromDeckPanel'
import { VoiceSoundPanel } from './VoiceSoundPanel'

/** What the DRUMS page in the centre and the drum editor in the JAM tab both use. */

/** Line icons on a 16 grid. */
const ICONS = {
  rec: <circle cx="8" cy="8" r="4.5" fill="currentColor" stroke="none" />,
  stop: <rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor" stroke="none" />,
  play: <path d="M5 3.5v9l7.5-4.5z" fill="currentColor" stroke="none" />,
  metronome: <path d="M5.6 2.5h4.8l2.1 11h-9zM8 10.5 11.2 4M4.4 10.5h7.2" />,
  tap: <path d="M8 6.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zM3.8 11.4A5.9 5.9 0 0 1 3.8 4.6M12.2 4.6a5.9 5.9 0 0 1 0 6.8" />,
  duplicate: (
    <>
      <rect x="1.8" y="5.2" width="5" height="5.6" rx="1.1" />
      <rect x="9.2" y="5.2" width="5" height="5.6" rx="1.1" strokeDasharray="2 1.6" />
    </>
  ),
  trash: <path d="M3 4.5h10M6.3 4.5V3h3.4v1.5M4.4 4.5l.6 8.5h6l.6-8.5M6.9 7v3.8M9.1 7v3.8" />,
  arrx: <path d="M2 8h12M4.6 5.4 2 8l2.6 2.6M11.4 5.4 14 8l-2.6 2.6" />,
  arry: <path d="M8 2v12M5.4 4.6 8 2l2.6 2.6M5.4 11.4 8 14l2.6-2.6" />,
  copy: <path d="M7 5.5h5A1.5 1.5 0 0 1 13.5 7v5a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 12V7A1.5 1.5 0 0 1 7 5.5zM3 10.5a1.5 1.5 0 0 1-.5-1.2V4A1.5 1.5 0 0 1 4 2.5h5.3c.6 0 1 .3 1.2.7" />,
  paste: <path d="M5 3.5h6A1.5 1.5 0 0 1 12.5 5v7.5A1.5 1.5 0 0 1 11 14H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5zM6 3.5V2.3h4v1.2" />,
  undo: <path d="M5.5 3 2.8 5.8l2.7 2.8M3 5.8h6.5a3.6 3.6 0 0 1 0 7.2H7" />,
  draw: <path d="M11 2.5 13.5 5 5.5 13H3v-2.5zM9.5 4 12 6.5" />,
  select: <path d="M2.5 5V2.5H5M7 2.5h2M11 2.5h2.5V5M13.5 7v2M13.5 11v2.5H11M9 13.5H7M5 13.5H2.5V11M2.5 9V7" />,
}

export function Icon({ name, size = 12 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg className={'dm-ic dm-ic-' + name} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  )
}

/** The step and the bar under the playhead, marked every frame without re-rendering React: of `count` steps from `from`. */
export function usePlayhead(root: React.RefObject<HTMLElement | null>, from: number, count: number) {
  useEffect(() => {
    let raf = 0
    let lastCol = -2
    let lastBar = -2
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const el = root.current
      if (!el) return
      const step = drums.playing()
      const col = step === null ? -1 : step - from
      const bar = step === null ? -1 : Math.floor(step / 16)
      if (col !== lastCol) {
        el.querySelectorAll('.ph').forEach((c) => c.classList.remove('ph'))
        if (col >= 0 && col < count) el.querySelectorAll(`[data-col="${col}"]`).forEach((c) => c.classList.add('ph'))
        lastCol = col
      }
      if (bar !== lastBar) {
        el.querySelectorAll('[data-bar]').forEach((b) => b.classList.toggle('live', Number((b as HTMLElement).dataset.bar) === bar))
        lastBar = bar
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [root, from, count])
}

/** The kit, length, pattern, voice and GROOVES menus, with the panels they open. */
export function useDrumMenus() {
  const d = useStore(drums)
  const pads = useStore(sampler).pads
  const [hasCopy, setHasCopy] = useState(drums.hasCopy)
  const [menu, setMenu] = useState<{ anchor: DOMRect; items: RowMenuItem[] } | null>(null)
  const [grooves, setGrooves] = useState<{ anchor: HTMLElement; target: PatternId | 'all' } | null>(null)
  const [editVoice, setEditVoice] = useState<{ anchor: HTMLElement; voice: number } | null>(null)
  const [fromDeck, setFromDeck] = useState<{ anchor: HTMLElement; target: PatternId } | null>(null)
  const voiceFile = useRef<HTMLInputElement>(null)
  const voiceFor = useRef(0)
  useEffect(() => {
    if (!d.soundError) return
    toast.warn('DRUMS', d.soundError)
    drums.dismissSoundError()
  }, [d.soundError])

  const p = d.patterns[d.current]
  const filled = (id: PatternId) => d.patterns[id].steps.some((row) => row.slice(0, d.patterns[id].length).some((x) => x))
  const copy = (id: PatternId) => {
    drums.copy(id)
    setHasCopy(true)
  }

  /** VARY, FILL, MORE and LESS on one pattern. */
  const tool = {
    vary: (id: PatternId) => void drums.tool(id, 'vary'),
    fill: (id: PatternId, beats: 1 | 2) => void drums.tool(id, beats === 2 ? 'fill8' : 'fill4'),
    more: (id: PatternId) => void (drums.tool(id, 'more') || toast.info('MORE', `Pattern ${id} has no room left`)),
    less: (id: PatternId) => void (drums.tool(id, 'less') || toast.info('LESS', `Only kick and snare on the beats are left in ${id}`)),
  }
  const toolItems = (id: PatternId): RowMenuItem[] => [
    { label: `VARY ${id}`, run: () => tool.vary(id), disabled: !filled(id), hint: 'Another take of the same groove: kick and snare on the beats stay. Again: another take' },
    { label: `FILL ${id} · 1 BEAT`, run: () => tool.fill(id, 1), disabled: !filled(id), hint: 'A fill on the last beat of the pattern. Again: another fill' },
    { label: `FILL ${id} · 2 BEATS`, run: () => tool.fill(id, 2), disabled: !filled(id), hint: 'A longer fill on the last two beats. Again: another fill' },
    { label: `MORE ${id}`, run: () => tool.more(id), disabled: !filled(id), hint: 'Two more notes a bar: hats, shaker, perc, ghost notes' },
    { label: `LESS ${id}`, run: () => tool.less(id), disabled: !filled(id), hint: 'Two fewer notes a bar, the light ones first. Kick and snare on the beats stay' },
  ]

  const at = (el: HTMLElement, items: RowMenuItem[]) => setMenu({ anchor: el.getBoundingClientRect(), items })
  const openPatternMenu = (e: React.MouseEvent<HTMLElement>, id: PatternId) => {
    e.preventDefault()
    const el = e.currentTarget
    at(el, [
      { label: 'GROOVE…', run: () => setGrooves({ anchor: el, target: id }), hint: `Fill pattern ${id} with a style from the GROOVES menu` },
      { label: 'FROM DECK…', run: () => setFromDeck({ anchor: el, target: id }), hint: `Read the drums of the track on deck A or B into pattern ${id}` },
      ...toolItems(id),
      { label: drums.undoWhat ? `UNDO ${drums.undoWhat}` : 'UNDO', run: () => drums.undoGroove(), disabled: !drums.canUndoGroove, hint: 'Back to the patterns before the last change' },
      { label: `COPY ${id}`, run: () => copy(id), disabled: !filled(id), hint: `Copy pattern ${id}` },
      { label: `PASTE INTO ${id}`, run: () => drums.paste(id), disabled: !hasCopy, hint: `Paste the copied pattern over ${id}` },
      { label: `CLEAR ${id}`, run: () => drums.clear(id), disabled: !filled(id), danger: true, confirm: `CLEAR ${id}? PRESS AGAIN`, hint: `Clear every step of pattern ${id}` },
    ])
  }
  const openGrooveStyles = (el: HTMLElement, target: PatternId | 'all' = 'all') => setGrooves({ anchor: el, target })
  const openFromDeck = (el: HTMLElement) => setFromDeck({ anchor: el, target: d.current })
  /** The GROOVES key of the centre page: styles, from a deck and the tools. */
  const openGrooves = (e: React.MouseEvent<HTMLElement>) => {
    const el = e.currentTarget
    at(el, [
      { label: 'STYLES · A–D…', run: () => openGrooveStyles(el), hint: 'Fill A–D with a style by genre (A base, B variation, C fuller, D fill)' },
      { label: `FROM DECK INTO ${d.current}…`, run: () => openFromDeck(el), hint: `Read the drums of the track on deck A or B into pattern ${d.current}` },
      ...toolItems(d.current),
    ])
  }
  const openFill = (e: React.MouseEvent<HTMLElement>) => at(e.currentTarget, toolItems(d.current).slice(1, 3))
  const openMore = (e: React.MouseEvent<HTMLElement>) =>
    at(e.currentTarget, [...toolItems(d.current).slice(3), { label: `CLEAR ${d.current}`, run: () => drums.clear(d.current), disabled: !filled(d.current), danger: true, confirm: `CLEAR ${d.current}? PRESS AGAIN`, hint: `Clear every step of pattern ${d.current}` }])

  const editSound = (el: HTMLElement, voice: number) => setEditVoice({ anchor: el, voice })
  const loadFile = (v: number) => {
    voiceFor.current = v
    voiceFile.current?.click()
  }
  const padItems = (v: number): RowMenuItem[] =>
    pads
      .map((pad, i) => ({ pad, i }))
      .filter(({ pad }) => pad.name !== null)
      .map(({ pad, i }) => ({ label: `FROM PAD ${i + 1} · ${padName(pad)}`, run: () => void drums.voiceFromPad(v, i), hint: `The sound of Sampler pad ${i + 1} on ${VOICES[v]}` }))
  const factory = (v: number): RowMenuItem => ({ label: 'FACTORY SOUND', run: () => drums.resetVoice(v), disabled: !d.custom[v], hint: `Back to the kit's ${VOICES[v]}` })
  const openVoiceMenu = (e: React.MouseEvent<HTMLElement>, v: number) => {
    e.preventDefault()
    const el = e.currentTarget
    at(el, [
      { label: 'EDIT SOUND…', run: () => editSound(el, v), hint: `Level, tune, decay, EQ, filter, drive, pan and reverse of ${VOICES[v]}` },
      { label: 'LOAD FILE…', run: () => loadFile(v), hint: `A WAV, MP3 or AIFF from the computer on ${VOICES[v]} (at most ${VOICE_MAX_S} s)` },
      ...padItems(v),
      factory(v),
    ])
  }
  const openPads = (e: React.MouseEvent<HTMLElement>, v: number) => {
    const items = padItems(v)
    at(e.currentTarget, [...(items.length ? items : [{ label: 'NO SOUND ON A SAMPLER PAD', run: () => {}, disabled: true }]), factory(v)])
  }

  const openLength = (e: React.MouseEvent<HTMLElement>) =>
    at(
      e.currentTarget,
      LENGTHS.map((n) => ({
        label: (n === 16 ? '1 BAR' : `${n / 16} BARS`) + (p.length === n ? ' ✓' : ''),
        run: () => drums.setLength(n),
        hint: n < p.length ? 'The bars left out are kept: a longer pattern brings them back' : 'An empty bar starts as a copy of the ones already there',
      })),
    )
  const openKits = (e: React.MouseEvent<HTMLElement>) =>
    at(
      e.currentTarget,
      KITS.map((k) => ({ label: k.label + (d.kit === k.id ? ' ✓' : ''), run: () => drums.setKit(k.id) })),
    )

  const overlays = (
    <>
      <input
        ref={voiceFile}
        type="file"
        accept="audio/*,.wav,.mp3,.aif,.aiff,.flac,.m4a,.ogg"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void drums.voiceFromFile(voiceFor.current, f)
          e.target.value = ''
        }}
      />
      {menu && <RowMenu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} />}
      {editVoice && <VoiceSoundPanel key={editVoice.voice} anchor={editVoice.anchor} voice={editVoice.voice} onClose={() => setEditVoice(null)} />}
      {fromDeck && <FromDeckPanel key={fromDeck.target} anchor={fromDeck.anchor} target={fromDeck.target} onClose={() => setFromDeck(null)} />}
      {grooves && <GroovesPanel key={grooves.target} anchor={grooves.anchor} target={grooves.target} onClose={() => setGrooves(null)} />}
    </>
  )

  return { filled, copy, hasCopy, tool, openPatternMenu, openGrooves, openGrooveStyles, openFromDeck, openFill, openMore, openVoiceMenu, openPads, openLength, openKits, editSound, loadFile, overlays }
}
