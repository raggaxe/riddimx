import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { ui } from '../ui'
import { SoundChoices, type FireKey } from './DubSoundMenu'
import { EchoUnit } from './Rack'
import { VoicePanel } from './VoicePanel'
import { DUB_PRESET_DRAG, dubBox, FACTORY } from '../engine/dubbox'
import { aiFire } from '../engine/aifire'
import { Tag } from './icons'

/** What kind of sound a Dub Box preset is, for the colour of its pad. */
function soundKind(name: string): string {
  const p = FACTORY.find((x) => x.name === name)?.patch
  if (!p) return 'mine'
  if (p.voice === 'siren') return 'siren'
  if (p.voice === 'spring') return 'spring'
  if (p.voice === 'noise') return 'noise'
  return 'fx'
}

/** A button that plays while held (pointer captured, so sliding off does not leave it stuck). */
function Hold({
  className,
  on,
  label,
  title,
  press,
  menu,
}: {
  className: string
  on: boolean
  label: React.ReactNode
  title: string
  press(down: boolean): void
  menu?(e: React.MouseEvent<HTMLButtonElement>): void // right click: opens a list instead of playing
}) {
  return (
    <button
      className={className + (on ? ' on' : '')}
      title={title}
      onPointerDown={(e) => {
        if (menu && (e.button !== 0 || e.ctrlKey)) return
        e.currentTarget.setPointerCapture(e.pointerId)
        press(true)
      }}
      onPointerUp={(e) => (!menu || e.button === 0) && press(false)}
      onPointerCancel={() => press(false)}
      onContextMenu={menu}
    >
      {label}
    </button>
  )
}

/** What AI FIRE is about to do, laid over the top of the big keys (no room taken). */
export function AiFireSay() {
  const a = useStore(aiFire)
  if (!a.say) return null
  return (
    <span className={'cp-aisay' + (a.firing ? ' firing' : '')} role="status">
      {a.say}
    </span>
  )
}

/** AI FIRE: arms one Dub Box shot for the next good moment of the deck on air (see engine/aifire). */
/**
 * One of the two FIRE keys, each with the name of its sound. Left click plays it, right click picks its
 * sound; a sound dragged from the Dub Box list goes on it too.
 */
export function FireButton({ target, label = 'FIRE ' + target, editing }: { target: FireKey; label?: string; editing?: boolean }) {
  const d = useStore(dubBox)
  const [at, setAt] = useState<{ top: number; left: number } | null>(null)
  const [over, setOver] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!at) return
    const away = (e: PointerEvent) => !list.current?.contains(e.target as Node) && setAt(null)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAt(null)
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [at])
  const second = target === 2
  const name = second ? d.fire2.name : (d.preset ?? ((d.patch.voice === 'sample' && d.patch.sampleName) || 'Edited'))
  return (
    <div
      className="dp-firecell"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DUB_PRESET_DRAG)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const dragged = e.dataTransfer.getData(DUB_PRESET_DRAG)
        if (!dragged) return
        if (second) dubBox.setFire2(dragged)
        else dubBox.usePreset(dragged)
      }}
    >
      <Hold
        className={'dp-key ' + (second ? 'dp-fire2' : 'dp-fire') + (over ? ' over' : '') + (editing ? ' editing' : '')}
        on={second ? d.fire2Playing : d.playing}
        label={
          <>
            <b>
              <Tag icon="siren" size={16}>{label}</Tag>
            </b>
            <small>{name}</small>
          </>
        }
        title={label + ': plays ' + name + (d.mode === 'hold' ? ' while pressed' : ', tap on, tap off') + '. Right-click to pick another sound'}
        press={(down) => (second ? dubBox.fireSecond(down) : dubBox.fire(down))}
        menu={(e) => {
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ top: r.bottom + 6, left: Math.max(8, Math.min(window.innerWidth - 308, r.left)) })
        }}
      />
      {at && (
        <div
          ref={list}
          className="dbx-pop fire-pop"
          role="menu"
          aria-label={'FIRE ' + target + ' sound'}
          style={{ position: 'fixed', top: at.top, left: at.left, bottom: 'auto', maxHeight: window.innerHeight - at.top - 8 }}
        >
          <SoundChoices target={target} done={() => setAt(null)} />
        </div>
      )}
    </div>
  )
}

const spark = (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 1.5l1.5 4.3 4.3 1.5-4.3 1.5L8 13.1 6.5 8.8 2.2 7.3l4.3-1.5zM12.8 11.2l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="currentColor" />
  </svg>
)

/** AI FIRE key; `icon`: the spark alone (the Dub Box tab), with the count while armed. */
export function AiFireKey({ icon }: { icon?: boolean } = {}) {
  const a = useStore(aiFire)
  const on = a.armed || a.firing
  return (
    <button
      className={'cp-b cp-aifire' + (icon ? ' icon' : '') + (on ? ' on' : '')}
      aria-label="AI FIRE"
      aria-pressed={on}
      onClick={() => aiFire.toggle()}
      title={
        on
          ? (a.say ? a.say + '. ' : '') + 'Press again to cancel: the FIRE sound and its echo stay as they were'
          : 'AI FIRE: listens to the deck on air and fires a Dub Box sound at the next good moment (phrase end, vocal gap, break). Once; press again to cancel'
      }
    >
      {icon ? spark : <Tag icon="spark">AI</Tag>}
      {a.armed && a.left !== null ? <b className="cp-count">{a.left}</b> : null}
    </button>
  )
}

/** TAPE page: the tape echo on the master. */
export function TapePage() {
  return <EffectsPage part="tape" />
}

/** The tape echo, on its own page. */
function EffectsPage({ part }: { part: 'tape' }) {
  return (
    <div className={'cp cp-fx cp-part-' + part}>
      <section className="cp-sec cp-tape" aria-label="Tape echo">
        <div className="cp-row cp-ghead">
          <span className="cp-grp">TAPE ECHO</span>
          <span className="cp-note">on the master</span>
          <span style={{ flex: 1 }} />
          <button className="cp-b cp-more" onClick={() => ui.open('echo')} title="Every tape echo setting (Dub FX tab)" aria-label="All tape echo settings">
            ⋯
          </button>
        </div>
        <EchoUnit />
      </section>
    </div>
  )
}

/** MIC page: the MC's mic in the centre of the mixer. */
export function MicPage() {
  return (
    <div className="cp cp-mic">
      <VoicePanel />
    </div>
  )
}
