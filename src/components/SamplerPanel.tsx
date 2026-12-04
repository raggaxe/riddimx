import { useEffect, useRef, useState } from 'react'
import { PAD_GAIN, PLAY_MODES, sampler } from '../engine/sampler'
import { SFX } from '../engine/soundsystem'
import { useStore } from '../store'
import { ui } from '../ui'
import { MY_SOUND_DRAG, folderName, mySounds } from '../mySounds'
import { CueModeKeys } from './CueModeKeys'
import { Fader } from './StemDesk'
import { padHold } from './padHold'

type View = 'pads' | 'drops'
// Drops (jingles made with a voice) moved to the Voice tab, beside the live mic.
const VIEWS: { id: View; label: string; hint: string }[] = [{ id: 'pads', label: 'Pads', hint: 'Eight pads of jingles and effects' }]
const LS_VIEW = 'vx_sampler_view'
const LS_BANK = 'vx_sampler_bank'
type Bank = 'fx' | 'mine'

/** 2.4 → "2.4s", 75 → "1:15" */
const secs = (t: number) =>
  t < 60 ? t.toFixed(t < 10 ? 1 : 0) + 's' : Math.floor(t / 60) + ':' + String(Math.round(t % 60)).padStart(2, '0')

/** -2.5 → "−2.5 dB", 0 → "0 dB" */
const db = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + ' dB'

/** The shape of a pad's sound, mirrored round its middle. */
function Wave({ peaks }: { peaks: number[] }) {
  const d = peaks.map((v, i) => 'M' + (i + 0.5) + ' ' + (10 - Math.max(0.4, v * 9.5)) + 'V' + (10 + Math.max(0.4, v * 9.5))).join('')
  return (
    <svg className="sample-wave" viewBox={'0 0 ' + peaks.length + ' 20'} preserveAspectRatio="none" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

/** Typing in a field must not fire pads. */
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))

/**
 * Eight pads for jingles and effects: click an empty pad (or drop a file on it) to load, click to play.
 * Drops (jingles made with a voice) are made in the Voice tab and land here.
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
  // Right side: the app's effects, or the DJ's own sounds from their folders.
  const mine = useStore(mySounds)
  const [bank, setBank] = useState<Bank>(() => {
    try {
      return localStorage.getItem(LS_BANK) === 'mine' ? 'mine' : 'fx'
    } catch {
      return 'fx'
    }
  })
  const [find, setFind] = useState('')
  const pickBank = (b: Bank) => {
    setBank(b)
    try {
      localStorage.setItem(LS_BANK, b)
    } catch {
      /* not remembered */
    }
  }
  const words = find.toLowerCase().split(/\s+/).filter(Boolean)
  const mineShown = words.length ? mine.sounds.filter((x) => words.every((w) => (x.name + ' ' + folderName(x.folder)).toLowerCase().includes(w))) : mine.sounds
  // Bumped on every new play, so the drain bar restarts when a pad is retriggered.
  const [plays, setPlays] = useState<number[]>(() => s.pads.map(() => 0))
  const was = useRef(s.pads.map((p) => p.playing))
  useEffect(() => {
    const started = s.pads.map((p, i) => p.playing && !was.current[i])
    was.current = s.pads.map((p) => p.playing)
    if (started.some(Boolean)) setPlays((n) => n.map((k, i) => (started[i] ? k + 1 : k)))
  }, [s.pads])

  const choose = (i: number) => {
    target.current = i
    picker.current?.click()
  }

  // While the pads are on screen, keys 1 to 8 fire them and Esc stops them all.
  useEffect(() => {
    if (view !== 'pads') return
    const down = new Set<number>() // number keys held, for TOUCH
    const letGo = () => {
      down.forEach((i) => sampler.release(i))
      down.clear()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || ui.get().settings) return
      const n = Number(e.key)
      if (n >= 1 && n <= s.pads.length) {
        e.preventDefault()
        down.add(n - 1)
        sampler.press(n - 1)
      } else if (e.key === 'Escape' && sampler.get().pads.some((p) => p.playing)) sampler.stopAll()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      const i = Number(e.key) - 1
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
  }, [view, s.pads.length])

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
          <div className="sampler-pads">
            {s.pads.map((pad, i) => (
              <div
                key={i}
                className={'sample' + (pad.name ? ' loaded' : '') + (pad.playing ? ' playing' : '') + (over === i ? ' over' : '')}
                onDragOver={(e) => {
                  e.preventDefault()
                  if (over !== i) setOver(i)
                }}
                onDragLeave={() => setOver((o) => (o === i ? null : o))}
                onDrop={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setOver(null)
                  const id = e.dataTransfer.getData('application/x-vx-sfx')
                  const own = e.dataTransfer.getData(MY_SOUND_DRAG)
                  if (id) void sampler.assign(i, id)
                  else if (own) void mySounds.toPad(i, own)
                  else if (e.dataTransfer.files[0]) void sampler.load(i, e.dataTransfer.files[0])
                }}
              >
                <button
                  className="sample-hit"
                  {...(pad.name ? padHold(i) : { onClick: () => choose(i) })}
                  aria-label={pad.name ? 'Pad ' + (i + 1) + ': ' + pad.name : 'Pad ' + (i + 1) + ' empty: pick a file'}
                  title={
                    pad.name
                      ? PLAY_MODES.find((m) => m.id === s.mode)!.hint + ' (key ' + (i + 1) + '). Drop another sound here to swap'
                      : 'Pick an audio file, or drop an effect or a file here'
                  }
                >
                  {/* How far the sound has gone: drains over exactly its length, again and again on LOOP. */}
                  {pad.playing && <i key={plays[i]} className={'sample-bar' + (pad.looping ? ' loop' : '')} style={{ animationDuration: pad.duration + 's' }} />}
                  <b>{i + 1}</b>
                  {pad.name && <em>{secs(pad.duration)}</em>}
                  <span>{pad.name ?? '+ sound'}</span>
                  {pad.name && <Wave peaks={pad.peaks} />}
                </button>
                {pad.name && (
                  <label className="sample-gain" title="This pad's own gain, on top of the levelling. Double-click: 0 dB">
                    <input
                      type="range"
                      min={-PAD_GAIN}
                      max={PAD_GAIN}
                      step={0.5}
                      value={pad.gain}
                      aria-label={'Pad ' + (i + 1) + ' gain'}
                      onChange={(e) => sampler.setGain(i, Number(e.target.value))}
                      onDoubleClick={() => sampler.setGain(i, 0)}
                    />
                    <output>{db(pad.gain)}</output>
                  </label>
                )}
                {pad.name && (
                  <button className="sample-clear" onClick={() => sampler.clear(i)} aria-label={'Remove the sound from pad ' + (i + 1)} title="Remove from the pad (the file stays where it is)">
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="sp-mode">
            <h5>Playback</h5>
            <div className="seg sp-modekeys" role="radiogroup" aria-label="Playback mode">
              {PLAY_MODES.map((m) => (
                <button key={m.id} role="radio" aria-checked={s.mode === m.id} className={s.mode === m.id ? 'on' : ''} onClick={() => sampler.setMode(m.id)} title={m.hint}>
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <div className="sp-output">
            <h5>Output</h5>
            <div className="sp-fader">
              <Fader value={s.volume} reset={0.8} label="Sampler volume" onChange={(v) => sampler.setVolume(v)} />
            </div>
            <output>{Math.round(s.volume * 100)}</output>
            <button
              className={'btn small sp-cue' + (s.cue ? ' on' : '')}
              aria-pressed={s.cue}
              onClick={() => sampler.toggleCue()}
              title={'CUE: hear the Sampler in the headphones' + (s.cueMode === 'only' ? ', off the floor' : ', and on the floor') + '. Needed to listen while browsing'}
            >
              <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
                <path d="M3 12V8a5 5 0 0110 0v4M3 10h2v4H3zM11 10h2v4h-2z" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
              CUE
            </button>
            <CueModeKeys mode={s.cueMode} onMode={(m) => sampler.setCueMode(m)} />
            <button className="btn small sp-stop" disabled={!s.pads.some((p) => p.playing)} onClick={() => sampler.stopAll()} title="Stop all pads (Esc)">
              Stop
            </button>
          </div>
          <div className="sp-bank">
            <div className="sp-bank-head">
              <div className="sp-banks" role="tablist" aria-label="Sounds to put on the pads">
                <button
                  role="tab"
                  aria-selected={bank === 'fx'}
                  className={bank === 'fx' ? 'on' : ''}
                  onClick={() => pickBank('fx')}
                  title="The app's effects. Click: listen (Sampler on CUE). Drag onto a pad: put it there"
                >
                  Effects
                </button>
                <button
                  role="tab"
                  aria-selected={bank === 'mine'}
                  className={bank === 'mine' ? 'on' : ''}
                  onClick={() => pickBank('mine')}
                  title="Your own sounds, from folders on this computer"
                >
                  My sounds{mine.sounds.length ? ' · ' + mine.sounds.length : ''}
                </button>
              </div>
            </div>
            {bank === 'mine' ? (
              <div className="my-sounds">
                {!mySounds.available ? (
                  <p className="empty">Your own sound folders need the RiddimX desktop app.</p>
                ) : (
                  <>
                    <div className="my-bar">
                      <label className="lib-search my-find">
                        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                          <path d="M7 12A5 5 0 107 2a5 5 0 000 10zM10.5 10.5L14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                        </svg>
                        <input
                          type="search"
                          value={find}
                          placeholder={mine.sounds.length ? 'Find in ' + mine.sounds.length + ' sounds' : 'Find'}
                          aria-label="Find in my sounds"
                          onChange={(e) => setFind(e.target.value)}
                          onKeyDown={(e) => e.key === 'Escape' && setFind('')}
                        />
                      </label>
                      <button className="btn small" onClick={() => void mySounds.addFolders()} title="Add folders with your jingles, drops and effects">
                        + Folder
                      </button>
                      {mine.folders.length > 0 && (
                        <button className="btn small" onClick={() => void mySounds.scan()} disabled={mine.scanning} title="Look in the folders again">
                          {mine.scanning ? 'Looking…' : 'Refresh'}
                        </button>
                      )}
                    </div>
                    {mine.folders.length > 0 && (
                      <div className="my-folders">
                        {mine.folders.map((f) => (
                          <span key={f} className={'my-folder' + (mine.missing.includes(f) ? ' missing' : '')} title={f + (mine.missing.includes(f) ? ' (not found now)' : '')}>
                            {folderName(f)}
                            <button onClick={() => mySounds.removeFolder(f)} aria-label={'Stop using the folder ' + folderName(f)} title="Stop using this folder (its files stay where they are)">
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    {mine.folders.length === 0 ? (
                      <p className="empty">
                        Add the folders where you keep your jingles, drops and effects. They stay where they are on your computer: listen with a click, drag one onto a pad.
                      </p>
                    ) : mineShown.length === 0 ? (
                      <p className="empty">{mine.scanning ? 'Looking in the folders…' : words.length ? 'Nothing found.' : 'No audio files in these folders.'}</p>
                    ) : (
                      <div className="sfx-bank my-list">
                        {mineShown.slice(0, 400).map((x) => {
                          const used = s.pads.findIndex((p) => p.name === x.name)
                          return (
                            <button
                              key={x.path}
                              className={'sfx' + (used >= 0 ? ' used' : '')}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData(MY_SOUND_DRAG, x.path)
                                e.dataTransfer.effectAllowed = 'copy'
                              }}
                              onClick={() => void mySounds.preview(x)}
                              title={(used >= 0 ? 'On pad ' + (used + 1) + '. ' : '') + x.name + ' · ' + folderName(x.folder) + '. Click: listen. Drag onto a pad: put it there'}
                            >
                              {x.name}
                              {used >= 0 && <i>{used + 1}</i>}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
            <div className="sfx-bank">
              {SFX.map((fx) => {
                const used = s.pads.findIndex((p) => p.name === fx.label)
                return (
                  <button
                    key={fx.id}
                    className={'sfx' + (used >= 0 ? ' used' : '')}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-vx-sfx', fx.id)
                      e.dataTransfer.effectAllowed = 'copy'
                    }}
                    onClick={() => void sampler.preview(fx.id)}
                    title={
                      (used >= 0 ? 'On pad ' + (used + 1) + '. ' : '') +
                      'Click: listen in the headphones (Sampler on CUE). Drag onto a pad: put it there'
                    }
                  >
                    {fx.label}
                    {used >= 0 && <i>{used + 1}</i>}
                  </button>
                )
              })}
            </div>
            )}
          </div>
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
