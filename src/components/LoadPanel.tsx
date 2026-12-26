import { useStore } from '../store'
import { settings, type LoadPlaying, type Settings, type SyncNewTrack } from '../settings'
import { Segment } from '../ui/kit'

const PLAYING: { id: LoadPlaying; label: string; hint: string }[] = [
  { id: 'ask', label: 'ASK', hint: 'Asks before the track that is playing is cut' },
  { id: 'block', label: 'BLOCK', hint: 'A deck that is playing takes no new track: stop it first' },
  { id: 'allow', label: 'ALLOW', hint: 'The new track goes on at once, with no question' },
]

const SYNC_NEW: { id: SyncNewTrack; label: string; hint: string }[] = [
  { id: 'ask', label: 'ASK', hint: 'Asks before the load: keep the tempo of the deck on air, or change it' },
  { id: 'keep', label: 'KEEP BPM', hint: 'The deck on air keeps its tempo and SYNC goes off' },
  { id: 'follow', label: 'FOLLOW', hint: 'The deck on air changes to the tempo of the new track, with no question' },
]

type Clean = 'cleanStems' | 'cleanFx' | 'cleanSends' | 'cleanEq' | 'cleanGain' | 'cleanTempo'
const CLEAN: { key: Clean; label: string; hint: string }[] = [
  { key: 'cleanStems', label: 'Stems', hint: 'All parts on, at full level, none alone in the headphones' },
  { key: 'cleanFx', label: 'FX', hint: 'The deck effect off and its echo send closed' },
  { key: 'cleanSends', label: 'AUX sends', hint: 'The sends of the STEMS desk for this deck, closed' },
  { key: 'cleanEq', label: 'EQ and filter', hint: 'Back to the middle' },
  { key: 'cleanGain', label: 'Gain', hint: 'Back to 0 dB (AUTO LEVEL still matches the loudness)' },
  { key: 'cleanTempo', label: 'Tempo and key', hint: 'Pitch at 0%, KEY SHIFT and VOX at 0' },
]

/** Settings → Decks: what a load may do to the music on air, and what a new track takes from the one before it. */
export function LoadPanel() {
  const s = useStore(settings)
  const all = CLEAN.every((c) => s[c.key])
  const none = CLEAN.every((c) => !s[c.key])
  const setAll = (on: boolean) => settings.update(Object.fromEntries(CLEAN.map((c) => [c.key, on])) as Partial<Settings>)

  return (
    <div className="ap2 st">
      <section className="mx-sec ap2-unit" aria-label="Load on a playing deck">
        <header className="ap2-head">
          <b>Load on a playing deck</b>
          <span>a new track over the one the crowd hears</span>
        </header>
        <div className="ap2-body">
          <Segment<LoadPlaying> label="Load on a playing deck" items={PLAYING} value={s.loadPlaying} onChange={(loadPlaying) => settings.update({ loadPlaying })} />
          <span className="ap2-info">{PLAYING.find((x) => x.id === s.loadPlaying)?.hint}</span>
        </div>
      </section>

      <section className="mx-sec ap2-unit" aria-label="Load with SYNC on">
        <header className="ap2-head">
          <b>Load with SYNC on</b>
          <span>the deck on air follows this one</span>
        </header>
        <div className="ap2-body">
          <Segment<SyncNewTrack> label="Load with SYNC on" items={SYNC_NEW} value={s.syncNewTrack} onChange={(syncNewTrack) => settings.update({ syncNewTrack })} />
          <span className="ap2-info">{SYNC_NEW.find((x) => x.id === s.syncNewTrack)?.hint}</span>
        </div>
      </section>

      <section className="mx-sec ap2-unit" aria-label="A new track starts clean">
        <header className="ap2-head">
          <b>A new track starts clean</b>
          <span>not ticked: stays as it was</span>
        </header>
        <div className="st-list">
          {CLEAN.map((c) => (
            <label key={c.key} className="st-check">
              <input type="checkbox" checked={s[c.key]} onChange={(e) => settings.update({ [c.key]: e.target.checked })} />
              <span>{c.label}</span>
              <small>{c.hint}</small>
            </label>
          ))}
        </div>
        <div className="ap2-body">
          <button className="ap2-btn" onClick={() => setAll(true)} disabled={all}>
            ALL CLEAN
          </button>
          <button className="ap2-btn" onClick={() => setAll(false)} disabled={none}>
            KEEP ALL
          </button>
          <span className="ap2-info lg-note">Volume, crossfader, headphones and key lock never move. EQ, filter and gain knobs of a connected controller stay where the knob is.</span>
        </div>
      </section>
    </div>
  )
}
