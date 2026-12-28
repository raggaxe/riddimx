import { useState } from 'react'
import { EnginePanel } from './EnginePanel'
import { ReadRow } from './FromDeckPanel'
import { useStore } from '../store'
import { decks } from '../desk'
import { instrument } from '../deskJam'
import { GridDoubt, SENS_DEFAULT, cannotRead } from '../engine/drumread'
import { TRACKS, type Bars, type TrackId } from '../engine/instrument'
import { NOTE_BARS, NOTE_PARTS, PART_FOR, readDeckNotes, type NotePart } from '../engine/noteread'
import { toast } from '../toasts'

const WHAT: Record<TrackId, string> = {
  bass: 'The bass line, note by note',
  organ: 'The chords, on the rhythm the stem plays',
  lead: 'The melody, note by note',
}

/**
 * FROM DECK for BASS, KEYS and LEAD: reads one stem of the track on deck A or B (from the bar playing) and
 * writes it as notes of that track, played by the sound picked there. Each READ can be undone.
 */
export function NotesFromDeckPanel({ anchor, target, onClose }: { anchor: HTMLElement | null; target: TrackId; onClose: () => void }) {
  const a = useStore(decks[0])
  const b = useStore(decks[1])
  const [deck, setDeck] = useState<'A' | 'B'>(b.playing && !a.playing ? 'B' : 'A')
  const [into, setInto] = useState<TrackId>(target)
  const [part, setPart] = useState<NotePart>(PART_FOR[target])
  const [bars, setBars] = useState<Bars>(4)
  const [sens, setSens] = useState(SENS_DEFAULT)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [doubt, setDoubt] = useState<GridDoubt | null>(null)
  const st = deck === 'A' ? a : b
  const why = cannotRead(deck)
  const stems = st.aiStems === 'ready'
  const from = stems ? part : 'full'
  const label = TRACKS.find((t) => t.id === into)!.label
  const forget = () => {
    setDoubt(null)
    setSaid(null)
  }

  const read = async (force = false, tempo?: number, shift?: number) => {
    setBusy(true)
    forget()
    try {
      const r = await readDeckNotes(deck, into, from, bars, sens, force, tempo, shift)
      if (!r.notes.length) setSaid('No clear notes here: turn SENS up, or pick another stem or another place in the track')
      else {
        instrument.applyRead(into, r.notes, bars, decks[deck === 'A' ? 0 : 1].heardKey)
        setSaid(
          `${r.notes.length} notes in ${bars} bar${bars > 1 ? 's' : ''}` +
            (r.chords.length ? ' · ' + r.chords.join(' ') : '') +
            (r.fromStem ? '' : ' · read from the whole mix') +
            (Math.abs(r.cents) >= 20 ? ` · the record sounds ${Math.abs(r.cents)} cents ${r.cents > 0 ? 'above' : 'below'} the JAM's tuning` : ''),
        )
        toast.info('FROM DECK', `Deck ${deck} in ${label}`, { actions: [{ label: 'UNDO', run: () => instrument.undo(into) }] })
      }
    } catch (e) {
      setSaid(e instanceof Error ? e.message : 'Could not read the deck')
      setDoubt(e instanceof GridDoubt ? e : null)
    }
    setBusy(false)
  }

  return (
    <EnginePanel anchor={anchor} title="FROM DECK" tag={<span className="engine-tag">INTO {label}</span>} onClose={onClose} width={520} id="jam_notes_from_deck">
      <div className="fdk">
        <div className="fdk-row">
          <span className="fdk-cap">DECK</span>
          {(['A', 'B'] as const).map((d) => (
            <button key={d} className={'grv-key fdk-deck fdk-' + d.toLowerCase() + (deck === d ? ' on' : '')} aria-pressed={deck === d} onClick={() => (setDeck(d), forget())}>
              {d}
            </button>
          ))}
          <span className="fdk-cap">BARS</span>
          {NOTE_BARS.map((n) => (
            <button key={n} className={'grv-key fdk-num' + (bars === n ? ' on' : '')} aria-pressed={bars === n} onClick={() => setBars(n)} title={`Read ${n} bar${n > 1 ? 's' : ''} from the one playing`}>
              {n}
            </button>
          ))}
        </div>
        <div className="fdk-row">
          <span className="fdk-cap">INTO</span>
          {TRACKS.map((t) => (
            <button key={t.id} className={'grv-key' + (into === t.id ? ' on' : '')} aria-pressed={into === t.id} onClick={() => (setInto(t.id), setPart(PART_FOR[t.id]), forget())} title={WHAT[t.id]}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="fdk-row">
          <span className="fdk-cap">STEM</span>
          {NOTE_PARTS.map((p) => (
            <button key={p.id} className={'grv-key' + (from === p.id ? ' on' : '')} aria-pressed={from === p.id} disabled={!stems && p.id !== 'full'} onClick={() => (setPart(p.id), forget())} title={stems || p.id === 'full' ? p.hint : p.hint + '. Not separated yet on this deck'}>
              {p.label}
            </button>
          ))}
        </div>
        <ReadRow deck={deck} sens={sens} onSens={setSens} off={!!why} busy={busy} doubt={doubt} onRead={(...x) => void read(...x)} />
        <p className="fdk-note">
          {why ??
            `${st.title || 'Track'} · ${Math.round(st.bpm! * 10) / 10} BPM · ${WHAT[into].toLowerCase()}${stems ? '' : ' · whole mix (separate the stems for a cleaner read)'}${st.playing ? ' · from the bar playing' : ' · from the playhead'}`}
        </p>
        {said && <p className={'fdk-said' + (doubt ? ' warn' : '')}>{said}</p>}
      </div>
    </EnginePanel>
  )
}
