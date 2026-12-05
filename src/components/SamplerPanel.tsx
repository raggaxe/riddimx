import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { PAD_COLORS, PAD_PAGE, PLAY_MODES, anyPlaying, padLength, padName, sampler } from '../engine/sampler'
import { useStore } from '../store'
import { ui } from '../ui'
import { CuePlus } from './CueKeys'
import { Fader } from './StemDesk'
import { SoundLibrary, putOnPad, secs } from './SoundLibrary'
import { padHold } from './padHold'
import { Meter } from './Meter'
import { PadEditor } from './PadEditor'
import { PadGain } from './PadGain'

type View = 'pads' | 'drops'
// Drops (jingles made with a voice) moved to the Voice tab, beside the live mic.
const VIEWS: { id: View; label: string; hint: string }[] = [{ id: 'pads', label: 'Pads', hint: 'Sixteen pads of jingles and effects' }]
const LS_VIEW = 'vx_sampler_view'

const volumeDb = (v: number) => (v < 0.001 ? '−∞ dB' : (20 * Math.log10(v)).toFixed(1).replace('-', '−') + ' dB')

/** The shape of a pad's sound, mirrored round its middle. */
function Wave({ peaks }: { peaks: number[] }) {
  const d = peaks.map((v, i) => 'M' + (i + 0.5) + ' ' + (10 - Math.max(0.4, v * 9.5)) + 'V' + (10 + Math.max(0.4, v * 9.5))).join('')
  return (
    <svg className="sample-wave" viewBox={'0 0 ' + peaks.length + ' 20'} preserveAspectRatio="none" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

/** A pad's colour as the style sheet takes it: its stripe, and the ink of its number and wave. */
const padPaint = (id: string) => ({ '--pad': PAD_COLORS.find((c) => c.id === id)!.value })

/** Typing in a field must not fire pads. */
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))

/**
 * Sixteen pads for jingles and effects, eight on screen (1–8 | 9–16): click an empty pad (or drop a file
 * on it) to load, click to play. The pad last clicked is open in the PAD EDITOR beside them. Drops
 * (jingles made with a voice) are made in the Drops tab and land here.
 */
export function SamplerPanel() {
  const s = useStore(sampler)
  const picker = useRef<HTMLInputElement>(null)
  const target = useRef(0)
  const [view, setView] = useState<View>(() => {
    try {
      const saved = localStorage.getItem(LS_VIEW) as View | null
      return VIEWS.some((v) => v.id === saved) ? saved! : 'pads' // an old "drops" view opens the pads
    } catch {
      return 'pads'
    }
  })
  const [over, setOver] = useState<number | null>(null) // pad a sound is being dragged over
  const [page, setPage] = useState(0)
  const pages = Math.ceil(s.pads.length / PAD_PAGE)
  const first = page * PAD_PAGE // the pad in the top left corner
  const [selected, setSelected] = useState(0) // the pad in the editor
  // Bumped on every new play, so the drain bar restarts when a pad is retriggered.
  const [plays, setPlays] = useState<number[]>(() => s.pads.map(() => 0))
  const was = useRef(s.pads.map((p) => p.playing))
  useEffect(() => {
    const started = s.pads.map((p, i) => p.playing && !was.current[i])
    was.current = s.pads.map((p) => p.playing)
    if (started.some(Boolean)) setPlays((n) => n.map((k, i) => (started[i] ? k + 1 : k)))
  }, [s.pads])

  const choose = (i: number) => {
    setSelected(i)
    target.current = i
    picker.current?.click()
  }

  // While the pads are on screen, keys 1 to 8 fire the ones on this page and Esc stops them all.
  useEffect(() => {
    if (view !== 'pads') return
    const down = new Set<number>() // pads held by a number key, for TOUCH
    const letGo = () => {
      down.forEach((i) => sampler.release(i))
      down.clear()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || ui.get().settings) return
      const n = Number(e.key)
      if (n >= 1 && n <= PAD_PAGE) {
        e.preventDefault()
        down.add(first + n - 1)
        sampler.press(first + n - 1)
      } else if (e.key === 'Escape' && anyPlaying(sampler.get())) sampler.stopAll()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      const i = first + Number(e.key) - 1
      if (down.delete(i)) sampler.release(i)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', letGo) // the key's release happens where we cannot hear it
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', letGo)
      letGo()
    }
  }, [view, first])

  const open = (next: View) => {
    setView(next)
    try {
      localStorage.setItem(LS_VIEW, next)
    } catch {
      /* not remembered */
    }
  }

  return (
    <div className="sampler sp">
      <nav className="side-nav" aria-label="Sampler sections" hidden={VIEWS.length < 2}>
        {VIEWS.map((v) => (
          <button
            key={v.id}
            className={'side-item' + (view === v.id ? ' active' : '')}
            aria-pressed={view === v.id}
            title={v.hint}
            onClick={() => open(v.id)}
          >
            {v.label}
          </button>
        ))}
      </nav>
      {view === 'pads' && (
        <div className="sp-pads">
          <div className="sp-main">
          <header className="sp-head">
            <b>PERFORMANCE PADS</b>
            <div className="sp-modekeys sp-pagekeys" role="radiogroup" aria-label="Pads on screen">
              {Array.from({ length: pages }, (_, p) => {
                const range = p * PAD_PAGE + 1 + '–' + (p + 1) * PAD_PAGE
                const sounding = s.pads.slice(p * PAD_PAGE, (p + 1) * PAD_PAGE).some((x) => x.playing)
                return (
                  <button
                    key={p}
                    role="radio"
                    aria-checked={page === p}
                    className={'slb-key' + (page === p ? ' on' : sounding ? ' sounding' : '')}
                    onClick={() => setPage(p)}
                    title={'Show pads ' + range + '. Keys 1 to ' + PAD_PAGE + ' fire the ones on screen'}
                  >
                    {range}
                  </button>
                )
              })}
            </div>
            <small>PLAY MODE</small>
            <div className="sp-modekeys" role="radiogroup" aria-label="Playback mode">
              {PLAY_MODES.map((m) => (
                <button key={m.id} role="radio" aria-checked={s.mode === m.id} className={'slb-key' + (s.mode === m.id ? ' on' : '')} onClick={() => sampler.setMode(m.id)} title={m.hint}>
                  {m.label}
                </button>
              ))}
            </div>
          </header>
          <div className="sampler-pads">
            {s.pads.slice(first, first + PAD_PAGE).map((pad, k) => {
              const i = first + k
              return (
                <div
                  key={i}
                  className={'sample' + (pad.name ? ' loaded' : '') + (pad.playing ? ' playing' : '') + (over === i ? ' over' : '') + (pad.color ? ' tinted' : '') + (selected === i ? ' selected' : '')}
                  style={pad.color ? (padPaint(pad.color) as CSSProperties) : undefined}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (over !== i) setOver(i)
                  }}
                  onDragLeave={() => setOver((o) => (o === i ? null : o))}
                  onDrop={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setOver(null)
                    setSelected(i)
                    putOnPad(i, e.dataTransfer)
                  }}
                >
                  <button
                    className="sample-hit"
                    {...(pad.name ? padHold(i) : { onClick: () => choose(i) })}
                    onPointerDownCapture={(e) => e.button === 0 && setSelected(i)}
                    aria-label={pad.name ? 'Pad ' + (i + 1) + ': ' + padName(pad) : 'Pad ' + (i + 1) + ' empty: pick a file'}
                    title={
                      pad.name
                        ? PLAY_MODES.find((m) => m.id === s.mode)!.hint + ' (key ' + (k + 1) + '). Drop another sound here to swap'
                        : 'Pick an audio file, or drop an effect or a file here'
                    }
                  >
                    {/* How far the sound has gone: drains over exactly its length, again and again on LOOP. */}
                    {pad.playing && <i key={plays[i]} className={'sample-bar' + (pad.looping ? ' loop' : '')} style={{ animationDuration: padLength(pad) + 's' }} />}
                    <b>{i + 1}</b>
                    {pad.name && <em>{secs(padLength(pad))}</em>}
                    <span>{padName(pad) ?? '+ sound'}</span>
                    {pad.name && <Wave peaks={pad.peaks} />}
                  </button>
                  {pad.name && (
                    <div className="sample-foot">
                      <PadGain index={i} value={pad.gain} />
                      <button
                        className={selected === i ? 'on' : ''}
                        aria-label={'Edit pad ' + (i + 1)}
                        aria-pressed={selected === i}
                        title="Open the pad in the editor, without playing it"
                        onClick={() => setSelected(i)}
                      >
                        <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
                          <path d="M3 13l1-3.5L11 2.5 13.5 5 6.5 12 3 13zM9.5 4l2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                        </svg>
                      </button>
                      <button onClick={() => sampler.clear(i)} aria-label={'Remove the sound from pad ' + (i + 1)} title="Remove from the pad (the file stays where it is)">
                        <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
                          <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                        </svg>
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          </div>
          <div className="sp-output">
            <h5>Output</h5>
            <div className="sp-fader">
              <Fader value={s.volume} reset={0.8} label="Sampler volume" onChange={(v) => sampler.setVolume(v)} />
              <Meter node={sampler.output} label="Sampler level (left and right)" stereo />
            </div>
            <output>{volumeDb(s.volume)}</output>
            <span className="cue-pair">
            <button
              className={'btn small sp-cue cue-key' + (s.cueMode === 'main' ? ' plus' : '') + (s.cue ? ' on' : '')}
              aria-pressed={s.cue}
              onClick={() => sampler.toggleCue()}
              title={'CUE: hear the Sampler in the headphones' + (s.cueMode === 'only' ? ', off the floor' : ', and on the floor') + '. Needed to listen while browsing'}
            >
              <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
                <path d="M3 12V8a5 5 0 0110 0v4M3 10h2v4H3zM11 10h2v4h-2z" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
              CUE
            </button>
            <CuePlus cue={s.cue} mode={s.cueMode} onMode={(m) => sampler.setCueMode(m)} />
            </span>
            <button className="btn small sp-stop" disabled={!anyPlaying(s)} onClick={() => sampler.stopAll()} title="Stop all pads (Esc)">
              Stop
            </button>
          </div>
          <PadEditor key={selected} index={selected} pad={s.pads[selected]} onPick={() => choose(selected)} />
          <SoundLibrary />
        </div>
      )}
      <input
        ref={picker}
        type="file"
        accept="audio/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void sampler.load(target.current, file)
          e.target.value = ''
        }}
      />
    </div>
  )
}
