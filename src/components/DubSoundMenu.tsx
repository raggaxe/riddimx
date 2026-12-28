import { dubBox } from '../desk'
import { useEffect, useRef, useState } from 'react'
import { FACTORY, SURPRISE_PRESET } from '../engine/dubbox'
import { SFX } from '../engine/soundsystem'
import { useStore } from '../store'
import { Tag, namedIcon } from './icons'

export type FireKey = 1 | 2

/**
 * Everything a FIRE key can play: presets, the DJ's own, the app's sound-system effects or a file.
 * FIRE 1 can also take a surprise; FIRE 2 can take a copy of what FIRE 1 has.
 */
export function SoundChoices({ target, done }: { target: FireKey; done(): void }) {
  const d = useStore(dubBox)
  const picker = useRef<HTMLInputElement>(null)
  const second = target === 2
  const choose = (run: () => void) => {
    run()
    done()
  }
  const isPreset = (name: string) => (second ? d.fire2.name === name : d.preset === name)
  const pickPreset = (name: string) => choose(() => (second ? dubBox.setFire2(name) : dubBox.usePreset(name)))
  const item = (name: string) => (
    <button key={name} role="menuitemradio" aria-checked={isPreset(name)} className={isPreset(name) ? 'on' : ''} onClick={() => pickPreset(name)}>
      <Tag opt icon={namedIcon(name, 'wave')}>{name}</Tag>
    </button>
  )
  return (
    <>
      <h5>Presets</h5>
      <div className="dbx-pop-grid">{FACTORY.map((x) => item(x.name))}</div>
      {(d.user.length > 0 || d.surprise) && <h5>Yours</h5>}
      <div className="dbx-pop-grid">
        {d.surprise && (
          <button
            role="menuitemradio"
            aria-checked={isPreset(SURPRISE_PRESET)}
            className={'dbx-surprise' + (isPreset(SURPRISE_PRESET) ? ' on' : '')}
            onClick={() => choose(() => (second ? dubBox.setFire2(SURPRISE_PRESET) : dubBox.useSurprise()))}
            title="The sound the last SURPRISE made. Save it under a name in the Dub Box tab to keep it for good"
          >
            <Tag icon="dice">{SURPRISE_PRESET}</Tag>
          </button>
        )}
        {d.user.map((x) => item(x.name))}
      </div>
      <h5>Sounds</h5>
      <div className="dbx-pop-grid">
        {SFX.filter((x) => x.id !== 'siren').map((x) => {
          const patch = second ? d.fire2.patch : d.patch
          const on = patch.sample === 'sfx:' + x.id && (second ? d.fire2.name === x.label : d.preset === null)
          return (
            <button
              key={x.id}
              role="menuitemradio"
              aria-checked={on}
              className={on ? 'on' : ''}
              onClick={() => choose(() => void (second ? dubBox.setFire2Sfx(x.id) : dubBox.useSfx(x.id)))}
            >
              <Tag icon="wave">{x.label}</Tag>
            </button>
          )
        })}
      </div>
      <div className="dbx-pop-foot">
        <button role="menuitem" onClick={() => picker.current?.click()}>
          <Tag icon="file">Your file…</Tag>
        </button>
        {second ? (
          <button role="menuitem" onClick={() => choose(() => dubBox.setFire2())} title="Keeps on FIRE 2 the sound FIRE 1 has now, knobs included">
            <Tag icon="copy">Copy FIRE 1</Tag>
          </button>
        ) : (
          <button role="menuitem" onClick={() => choose(() => dubBox.surprise())}>
            <Tag icon="dice">Surprise</Tag>
          </button>
        )}
      </div>
      <input
        ref={picker}
        type="file"
        accept="audio/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void (second ? dubBox.loadFire2File(file) : dubBox.loadSampleFile(file))
          done()
        }}
      />
    </>
  )
}

/** Choose what a FIRE key plays without leaving the page. */
export function DubSoundMenu({ target = 1 }: { target?: FireKey }) {
  const d = useStore(dubBox)
  const [open, setOpen] = useState(false)
  // The rack slides sideways (it clips what leaves it): the menu is placed on the page, under the button.
  const [at, setAt] = useState<{ top?: number; bottom?: number; left: number } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const current = target === 2 ? d.fire2.name : (d.preset ?? ((d.patch.voice === 'sample' && d.patch.sampleName) || 'Edited'))

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', key)
    }
  }, [open])

  return (
    <div className="dbx-menu" ref={root}>
      <button
        className="dbx-pick"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={'FIRE ' + target + ' sound: ' + current}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          // Low on the screen (the Dub Box tab) it opens upwards.
          const up = r.bottom > window.innerHeight * 0.6
          setAt({ ...(up ? { bottom: window.innerHeight - r.top + 8 } : { top: r.bottom + 8 }), left: r.left + r.width / 2 })
          setOpen(!open)
        }}
        title={target === 2 ? 'Pick the FIRE 2 sound' : 'Pick the FIRE sound'}
      >
        <span>{current}</span>
        <svg viewBox="0 0 10 6" width="8" height="5" aria-hidden="true">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div
          className="dbx-pop"
          role="menu"
          style={
            at
              ? { position: 'fixed', top: at.top ?? 'auto', bottom: at.bottom ?? 'auto', left: Math.max(250, Math.min(window.innerWidth - 250, at.left)) }
              : undefined
          }
        >
          <SoundChoices target={target} done={() => setOpen(false)} />
        </div>
      )}
    </div>
  )
}
