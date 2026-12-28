import { useState } from 'react'
import { EnginePanel } from './EnginePanel'
import { useStore } from '../store'
import { decks } from '../desk'
import { drums } from '../deskJam'
import type { PatternId } from '../engine/drums'
import { GridDoubt, READ_BARS, SENS_DEFAULT, cannotRead, match, readDeck, type Match, type ReadBars } from '../engine/drumread'
import { toast } from '../toasts'
import { Tag } from './icons'

type Mode = 'copy' | 'complement' | 'match'
const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: 'copy', label: 'COPY', hint: 'The drums of the track become the pattern' },
  { id: 'complement', label: 'ADD', hint: 'Only what the track leaves room for: PERC and SHAKER in its holes, never on its kick' },
  { id: 'match', label: 'MATCH', hint: 'The styles of the GROOVES menu closest to the track' },
]

/** SENS and READ, with the ways out when the deck's grid does not fit its music. */
export function ReadRow({
  deck,
  sens,
  onSens,
  off,
  busy,
  doubt,
  onRead,
}: {
  deck: 'A' | 'B'
  sens: number
  onSens: (v: number) => void
  off: boolean
  busy: boolean
  doubt: GridDoubt | null
  onRead: (force?: boolean, tempo?: number, shift?: number) => void
}) {
  return (
    <div className="fdk-row">
      <label className="fdk-cap" htmlFor="fdk-sens">
        SENS
      </label>
      <input
        id="fdk-sens"
        className="fdk-sens"
        type="range"
        min={0}
        max={100}
        value={Math.round(((0.6 - sens) / 0.45) * 100)}
        onChange={(e) => onSens(0.6 - (Number(e.target.value) / 100) * 0.45)}
        title="Higher: quieter hits count too. Lower: only the clear ones"
      />
      <button className="grv-key fdk-read" disabled={off || busy} onClick={() => onRead(!!doubt)}>
        <Tag icon="eye">{busy ? 'READING…' : doubt ? 'READ ANYWAY' : 'READ'}</Tag>
      </button>
      {doubt && !doubt.shift && (
        <button
          className="grv-key fdk-read"
          disabled={busy}
          onClick={() => onRead(true, doubt.heard)}
          title={`Deck ${deck} takes ${Math.round(doubt.heard * 10) / 10} BPM and a new beat grid (remembered for this track), then reads`}
        >
          SET {Math.round(doubt.heard * 10) / 10} BPM · READ
        </button>
      )}
      {doubt && !!doubt.shift && (
        <button
          className="grv-key fdk-read"
          disabled={busy}
          onClick={() => onRead(true, undefined, doubt.shift)}
          title={`The beat grid of deck ${deck} moves ${Math.round(Math.abs(doubt.shift) * 1000)} ms onto the beat here (same BPM; SYNC follows it too), then reads`}
        >
          MOVE GRID · READ
        </button>
      )}
    </div>
  )
}

/**
 * FROM DECK: reads the drums of the track on deck A or B (1, 2 or 4 bars from the one playing) into one
 * pattern. SENS sets how quiet a hit can be and still count. Each READ can be undone.
 */
export function FromDeckPanel({ anchor, target, onClose }: { anchor: HTMLElement | null; target: PatternId; onClose: () => void }) {
  const a = useStore(decks[0])
  const b = useStore(decks[1])
  const [deck, setDeck] = useState<'A' | 'B'>(b.playing && !a.playing ? 'B' : 'A')
  const [bars, setBars] = useState<ReadBars>(2)
  const [mode, setMode] = useState<Mode>('copy')
  const [sens, setSens] = useState(SENS_DEFAULT)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [matches, setMatches] = useState<Match[] | null>(null)
  const [doubt, setDoubt] = useState<GridDoubt | null>(null)
  const st = deck === 'A' ? a : b
  const why = cannotRead(deck)
  const stems = st.aiStems === 'ready'

  const read = async (force = false, tempo?: number, shift?: number) => {
    setBusy(true)
    setSaid(null)
    setMatches(null)
    setDoubt(null)
    try {
      const r = await readDeck(deck, bars, sens, force, tempo, shift)
      const what = `${r.found.kick} kick · ${r.found.snare} snare/rim · ${r.found.hats} hat hits in ${bars} bar${bars > 1 ? 's' : ''}`
      if (mode === 'match') {
        setMatches(match(r, tempo ?? st.bpm))
        setSaid(what)
      } else {
        drums.applyRead(target, r, mode, deck)
        setSaid(what + (r.fromStems ? '' : ' · read from the whole mix'))
        toast.info('FROM DECK', `${mode === 'copy' ? 'Drums' : 'A complement'} of deck ${deck} in pattern ${target}`, {
          actions: [{ label: 'UNDO', run: () => drums.undoGroove() }],
        })
      }
    } catch (e) {
      setSaid(e instanceof Error ? e.message : 'Could not read the deck')
      setDoubt(e instanceof GridDoubt ? e : null)
    }
    setBusy(false)
  }

  const use = (m: Match) => {
    if (!drums.applyGroove(m.style.id, target, { tempo: false, kit: false })) return
    toast.info('GROOVE', `${m.style.name} in pattern ${target}`, { actions: [{ label: 'UNDO', run: () => drums.undoGroove() }] })
    onClose()
  }

  return (
    <EnginePanel anchor={anchor} title="FROM DECK" tag={<span className="engine-tag">INTO PATTERN {target}</span>} onClose={onClose} width={520} id="jam_from_deck">
      <div className="fdk">
        <div className="fdk-row">
          <span className="fdk-cap">DECK</span>
          {(['A', 'B'] as const).map((d) => (
            <button key={d} className={'grv-key fdk-deck fdk-' + d.toLowerCase() + (deck === d ? ' on' : '')} aria-pressed={deck === d} onClick={() => (setDeck(d), setDoubt(null), setSaid(null))}>
              {d}
            </button>
          ))}
          <span className="fdk-cap">BARS</span>
          {READ_BARS.map((n) => (
            <button key={n} className={'grv-key fdk-num' + (bars === n ? ' on' : '')} aria-pressed={bars === n} onClick={() => setBars(n)} title={`Read ${n} bar${n > 1 ? 's' : ''} from the one playing`}>
              {n}
            </button>
          ))}
        </div>
        <div className="fdk-row">
          <span className="fdk-cap">MODE</span>
          {MODES.map((m) => (
            <button key={m.id} className={'grv-key' + (mode === m.id ? ' on' : '')} aria-pressed={mode === m.id} onClick={() => setMode(m.id)} title={m.hint}>
              <Tag icon={m.id === 'copy' ? 'copy' : m.id === 'match' ? 'target' : 'plus'}>{m.label}</Tag>
            </button>
          ))}
        </div>
        <ReadRow deck={deck} sens={sens} onSens={setSens} off={!!why} busy={busy} doubt={doubt} onRead={read} />
        <p className="fdk-note">
          {why ??
            `${st.title || 'Track'} · ${Math.round(st.bpm! * 10) / 10} BPM · ${stems ? 'drums stem' : 'whole mix (separate the stems for a cleaner read)'}${st.playing ? ' · from the bar playing' : ' · from the playhead'}`}
        </p>
        {said && <p className={'fdk-said' + (doubt ? ' warn' : '')}>{said}</p>}
        {matches && (
          <ul className="fdk-matches">
            {matches.map((m) => (
              <li key={m.style.id} className="grv-style">
                <span className="fdk-score">{Math.round(m.score * 100)}%</span>
                <div className="grv-what">
                  <b>{m.style.name}</b>
                  <small>
                    {m.genre} · {m.style.bpm} BPM · {m.style.hint}
                  </small>
                </div>
                <span />
                <button className="grv-key grv-use" onClick={() => use(m)} title={`Put ${m.style.name} in pattern ${target}`}>
                  <Tag icon="check">USE</Tag>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </EnginePanel>
  )
}
