import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store'
import { RowMenu, type RowMenuItem } from './RowMenu'
import { clock } from '../engine/clock'
import { jam } from '../engine/jam'
import { BARS, QUANTS, TRACKS, instrument } from '../engine/instrument'
import { patch } from '../engine/synth'
import { readSmf, writeSmf, type SmfFile } from '../engine/smf'
import { ImportList, PianoRoll, QUANT_LABEL, QUANT_TIP, rollKeys } from './PianoRoll'
import { DrumEditor } from './DrumEditor'
import { DragField } from './DragField'
import { ModeKeys } from './ModeKeys'
import { jamEdit, MAX_ZOOM_Y, MIN_ZOOM_Y } from './jamEdit'
import { InstIcon } from './InstIcon'
import { useInstSound } from './InstSound'
import { Icon, Tag } from './icons'
import { JamTop } from './JamTop'

/** The tools over the big roll: DRAW / SELECT, edits, length, zoom, loop, quantize, octave. */
function RollTools() {
  const s = useStore(instrument)
  const edit = useStore(jamEdit)
  const t = s.tracks[s.active]
  const spec = TRACKS.find((x) => x.id === s.active)!
  const marked = t.notes.some((n) => edit.notes.has(n))
  const { zx, zy } = edit.view
  const [menu, setMenu] = useState<{ anchor: DOMRect; items: RowMenuItem[] } | null>(null)
  const gridItems: RowMenuItem[] = [0, 0.125, 0.25, 0.5, 1].map((g) => ({
    label: (g ? QUANT_LABEL[g] : 'AUTO') + (edit.grid === g ? ' ✓' : ''),
    run: () => jamEdit.setGrid(g),
    hint: g ? `Grid lines, and drawn, moved and resized notes snap to ${QUANT_LABEL[g]}` : 'Follow INPUT Q (1/16 when it is off)',
  }))
  const barItems: RowMenuItem[] = BARS.map((b) => ({
    label: `${b} bar${b > 1 ? 's' : ''}` + (t.bars === b ? ' ✓' : ''),
    run: () => instrument.setBars(b),
    hint: `Loop of ${b} bar${b > 1 ? 's' : ''}`,
  }))
  // INPUT Q: what happens to a note as it is played (a setting).
  const inputItems: RowMenuItem[] = [
    ...QUANTS.map((q) => ({
      label: QUANT_LABEL[q] + (s.quant === q ? ' ✓' : ''),
      run: () => instrument.setQuant(q),
      hint: QUANT_TIP(q),
    })),
  ]
  // QUANTIZE: a command on the notes already written (the marked ones, else the whole loop).
  const quantizeItems: RowMenuItem[] = QUANTS.filter((q) => q > 0).map((q) => ({
    label: QUANT_LABEL[q],
    run: () => jamEdit.quantize(q),
    hint: `${marked ? 'The marked notes' : 'Every note of the loop'} go to the nearest ${QUANT_LABEL[q]}, ${Math.round(s.quantAmt * 100)}% of the way (AMOUNT). UNDO brings them back`,
  }))
  const pick = (items: RowMenuItem[]) => (e: React.MouseEvent<HTMLButtonElement>) => setMenu({ anchor: e.currentTarget.getBoundingClientRect(), items })
  return (
    <div className="je-tb">
      <ModeKeys />
      <div className="je-grp" role="group" aria-label="Edit">
        <button className="jam-key je-sq" disabled={!marked} onClick={() => jamEdit.copy()} title="COPY the marked notes (⌘C)" aria-label="Copy">
          <Icon name="copy" size={14} />
        </button>
        <button className="jam-key je-sq" disabled={!edit.clip} onClick={() => jamEdit.paste()} title="PASTE at the line (⌘V): with SELECT, click where it goes. No line: right after the notes copied" aria-label="Paste">
          <Icon name="paste" size={14} />
        </button>
        <button className="jam-key je-sq" disabled={!marked} onClick={() => jamEdit.duplicate()} title="DUPLICATE: the marked notes again, right after them (⌘D)" aria-label="Duplicate">
          <Icon name="duplicate" size={14} />
        </button>
        <button className="jam-key je-sq" disabled={!marked} onClick={() => jamEdit.remove()} title="DELETE the marked notes (Delete)" aria-label="Delete">
          <Icon name="trash" size={14} />
        </button>
        <button className="jam-key je-sq" disabled={!instrument.canUndo} onClick={() => jamEdit.undo()} title="UNDO (⌘Z)" aria-label="Undo">
          <Icon name="undo" size={14} />
        </button>
      </div>
      <button className="jam-key je-quantize" disabled={!t.notes.length} onClick={pick(quantizeItems)} title={`QUANTIZE: ${marked ? 'the marked notes' : 'every note of the loop'} go to the grid you pick, as far as AMOUNT says. Applies once; UNDO brings them back`}>
        <Tag icon="magnet">QUANT</Tag>
      </button>
      <span className="je-sep" />
      <div className="je-grp" role="group" aria-label="Length of the marked notes">
        <span className="jam-cap">LENGTH</span>
        <button className="jam-key je-sq" disabled={!marked} onClick={() => jamEdit.scaleLength(0.5)} title="LENGTH: the marked notes half as long">
          ½
        </button>
        <button className="jam-key je-sq" disabled={!marked} onClick={() => jamEdit.scaleLength(2)} title="LENGTH: the marked notes twice as long">
          ×2
        </button>
      </div>
      <span className="je-sep" />
      <div className="je-grp" role="group" aria-label="Zoom">
        <span className="je-zi" title="Zoom across (⌘ + wheel, or pinch)">
          <Icon name="arrx" size={13} />
        </span>
        <button className="jam-key je-sq" disabled={zx <= 1} onClick={() => jamEdit.zoom('x', 0.5)} title="Zoom out across (⌘ + wheel, or pinch)" aria-label="Zoom out horizontally">
          −
        </button>
        <button className="jam-key je-sq" disabled={zx >= t.bars * 4} onClick={() => jamEdit.zoom('x', 2)} title="Zoom in across (⌘ + wheel, or pinch)" aria-label="Zoom in horizontally">
          +
        </button>
        <span className="je-zi" title="Zoom up and down (⌥ + wheel)">
          <Icon name="arry" size={13} />
        </span>
        <button className="jam-key je-sq" disabled={zy <= MIN_ZOOM_Y} onClick={() => jamEdit.zoom('y', 1 / 1.25)} title="Zoom out up and down (⌥ + wheel)" aria-label="Zoom out vertically">
          −
        </button>
        <button className="jam-key je-sq" disabled={zy >= MAX_ZOOM_Y} onClick={() => jamEdit.zoom('y', 1.25)} title="Zoom in up and down (⌥ + wheel)" aria-label="Zoom in vertically">
          +
        </button>
        <button className="jam-key je-fit" onClick={() => jamEdit.fit()} title="FIT: the whole loop again, on the rows of the notes">
          <Tag icon="whole">FIT</Tag>
        </button>
      </div>
      <span className="je-sep" />
      <div className="je-grp" role="group" aria-label="Time">
        <button className="jam-key je-val" onClick={pick(barItems)} title="BARS: how long the loop is">
          <span className="jam-cap">BARS</span>
          <span className="je-v">{t.bars} ▾</span>
        </button>
        <button className="jam-key je-val" onClick={pick(gridItems)} title="GRID: the lines on the roll, and what drawn, moved and resized notes snap to. AUTO follows INPUT Q">
          <span className="jam-cap">GRID</span>
          <span className="je-v">{edit.grid ? QUANT_LABEL[edit.grid] : 'AUTO'} ▾</span>
        </button>
        <button className={'jam-key je-val' + (s.quant ? ' on' : '')} onClick={pick(inputItems)} title={'INPUT Q: ' + QUANT_TIP(s.quant)}>
          <span className="jam-cap">INPUT Q</span>
          <span className="je-v">{QUANT_LABEL[s.quant]} ▾</span>
        </button>
        <label className="jam-key je-val je-amt" title="AMOUNT: how far notes go to the grid, for what you play (INPUT Q) and for QUANTIZE. 100% lands on it; less keeps part of the feel (drag up or down, or click and type)">
          <span className="jam-cap">AMOUNT</span>
          <DragField
            className="je-amtv"
            value={Math.round(s.quantAmt * 100)}
            min={0}
            max={100}
            step={1}
            format={(v) => v + '%'}
            parse={(t) => {
              const n = Number(t.replace('%', ''))
              return Number.isFinite(n) ? n : null
            }}
            onChange={(v) => instrument.setQuantAmt(v / 100)}
            label="Input quantize amount"
            title="AMOUNT: drag up or down, or click and type"
          />
        </label>
      </div>
      <span className="je-gap" />
      <div className="je-grp" role="group" aria-label="Octave">
        <span className="jam-cap">OCT</span>
        <button className="jam-key je-sq" onClick={() => instrument.setOct(t.oct - 1)} disabled={t.oct <= -3} aria-label="Octave down">
          −
        </button>
        <span className="je-oct" title={`Octave played on ${spec.label}`}>
          {t.oct > 0 ? '+' + t.oct : t.oct}
        </span>
        <button className="jam-key je-sq" onClick={() => instrument.setOct(t.oct + 1)} disabled={t.oct >= 3} aria-label="Octave up">
          +
        </button>
      </div>
      <span className="je-sep" />
      <button className="jam-key je-sq je-clear" aria-label="Clear" disabled={!t.notes.length} onClick={() => instrument.clear()} title={`Clear every note of ${spec.label} (UNDO brings them back)`}>
        <Icon name="trash" size={14} />
      </button>
      {menu && <RowMenu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

/**
 * The bottom panel's JAM tab: DRUMS, BASS, KEYS or LEAD on the tab row, its editor below. It follows the
 * JAM page open in the centre (DRUMS or INSTRUMENT).
 */
export function JamEditor() {
  const s = useStore(instrument)
  const drumsOpen = useStore(jamEdit).drums
  const page = useStore(jam).page
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useEffect(() => setSlot(document.getElementById('tab-tools')), [])
  useEffect(() => {
    if (page === 'drums') jamEdit.showDrums(true)
    else if (page === 'instrument') jamEdit.showDrums(false)
  }, [page])
  const sound = useInstSound()
  const picker = useRef<HTMLInputElement>(null)
  const [loaded, setLoaded] = useState<{ file: SmfFile; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // EXPAND: the editor in a big window over the app, with the JAM transport in it. Esc or the X puts it back.
  const [big, setBig] = useState(false)
  useEffect(() => {
    if (!big) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setBig(false)
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [big])

  const open = async (f: File | undefined) => {
    if (!f) return
    try {
      setError(null)
      setLoaded({ file: readSmf(new Uint8Array(await f.arrayBuffer())), name: f.name.replace(/\.midi?$/i, '') })
    } catch (e) {
      setError(`${f.name}: ${(e as Error).message}`)
    }
  }

  const exportMid = () => {
    const parts = TRACKS.map((t, i) => {
      const tr = s.tracks[t.id]
      const loop = tr.bars * 4
      return { name: t.label, channel: i, notes: tr.notes.filter((n) => n.beat < loop).map((n) => ({ ...n, length: Math.min(n.length, loop - n.beat) })) }
    }).filter((p) => p.notes.length)
    const bytes = writeSmf(clock.get().bpm, parts)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }))
    const d = new Date()
    link.download = `RiddimX JAM ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.mid`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }

  const empty = TRACKS.every((t) => !s.tracks[t.id].notes.length)
  const editor = (
    <div className="jam">
      {drumsOpen ? (
        <DrumEditor />
      ) : (
        <div className="je" tabIndex={-1} onKeyDown={rollKeys}>
          <div className="je-main">
            <RollTools />
            <PianoRoll keysW={46} big />
          </div>
        </div>
      )}
    </div>
  )
  return (
    <div className="je-panel">
      {slot &&
        createPortal(
          <div className="jam je-pick">
            <div className="je-picks" role="radiogroup" aria-label="Editor">
              <button role="radio" aria-checked={drumsOpen} className={'jam-key' + (drumsOpen ? ' on' : '')} onClick={() => jamEdit.showDrums(true)}>
                <Icon name="drum" size={13} />
              DRUMS
              </button>
              {TRACKS.map((t) => {
                const on = !drumsOpen && s.active === t.id
                return (
                  <button
                    key={t.id}
                    role="radio"
                    aria-checked={on}
                    className={'jam-key' + (on ? ' on' : '')}
                    onClick={() => {
                      instrument.setActive(t.id)
                      jamEdit.showDrums(false)
                    }}
                    onContextMenu={(e) => sound.openMenu(e, t.id)}
                    title={`${t.label}: ${patch(s.tracks[t.id].sound).label}. Right-click: change or edit the sound`}
                  >
                    <InstIcon sound={s.tracks[t.id].sound} size={13} />
                    {t.label}
                  </button>
                )
              })}
            </div>
            {!drumsOpen && (
              <div className="je-picks">
                <button className="jam-key" onClick={(e) => sound.editSound(e.currentTarget, s.active)} title="The instrument, tune, attack, decay, EQ, filter, drive and pan of the one picked">
                  <Tag icon="gear">SOUND</Tag>
                </button>
                <button className="jam-key" aria-label="Import .mid" onClick={() => picker.current?.click()} title="Import: open a .mid file and pick its parts for BASS, KEYS and LEAD">
                  <Tag icon="download">.MID</Tag>
                </button>
                <button className="jam-key" disabled={empty} aria-label="Export .mid" onClick={exportMid} title="Export: save the three loops as a .mid file (one track each, at the JAM tempo)">
                  <Tag icon="upload">.MID</Tag>
                </button>
              </div>
            )}
            <div className="je-picks">
              <button className={'jam-key' + (big ? ' on' : '')} aria-pressed={big} onClick={() => setBig(!big)} title={big ? 'Back to the tab (Esc)' : 'EXPAND: the editor in a big window, with REC, PLAY and the tempo'}>
                <Tag icon="expand">{big ? 'BACK' : 'EXPAND'}</Tag>
              </button>
            </div>
            <input ref={picker} type="file" accept=".mid,.midi,audio/midi" hidden onChange={(e) => void open(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
          </div>,
          slot,
        )}
      {big ? (
        <div className="je-away">
          <span>The editor is in the big window.</span>
          <button className="jam-key" onClick={() => setBig(false)}>
            <Tag icon="back">BACK</Tag>
          </button>
        </div>
      ) : (
        editor
      )}
      {big &&
        createPortal(
          <div className="je-float-back" onPointerDown={(e) => e.target === e.currentTarget && setBig(false)}>
            <section className="je-float" role="dialog" aria-modal="true" aria-label={drumsOpen ? 'Drum editor' : 'Piano roll'}>
              <div className="jam je-float-head">
                <div className="dm">
                  <JamTop />
                </div>
                <button className="jam-key je-float-x" aria-label="Close the big window" title="Back to the tab (Esc)" onClick={() => setBig(false)}>
                  <Icon name="close" size={13} />
                </button>
              </div>
              <div className="je-float-body">{editor}</div>
            </section>
          </div>,
          // Inside the app, so the app's styles reach the transport and the roll.
          document.querySelector('.app') ?? document.body,
        )}
      {sound.overlays}
      {error && (
        <div className="roll-error" role="alert">
          {error}
          <button className="jam-key" onClick={() => setError(null)}>
            OK
          </button>
        </div>
      )}
      {loaded && <ImportList file={loaded.file} name={loaded.name} onDone={() => setLoaded(null)} />}
    </div>
  )
}
