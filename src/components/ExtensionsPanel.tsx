import { useState } from 'react'
import { EXTENSIONS, available, extensions, type Extension } from '../extensions'
import { useStore } from '../store'
import { ui } from '../ui'
import { Key } from '../ui/kit'
import { Icon, Tag, type IconName } from './icons'

/** What others will be able to add, once each has a format. None can be installed yet. */
const KINDS: { id: string; icon: IconName; name: string; hint: string; needs: string }[] = [
  { id: 'fx', icon: 'echo', name: 'Effects', hint: 'New AUX effects for STEMS and Dub FX', needs: 'Needs the plug-in format' },
  { id: 'sounds', icon: 'pads', name: 'Sound packs', hint: 'Dub sirens, drops and samples for the pads', needs: 'Needs the pack format' },
  { id: 'skins', icon: 'layers', name: 'Skins', hint: 'Looks made by others, 3D and layouts', needs: 'Needs the skin format' },
  { id: 'controllers', icon: 'midi', name: 'Controllers', hint: 'Mappings for MIDI controllers', needs: 'Needs the mapping format' },
]

const SECTORS = [...new Set(EXTENSIONS.map((e) => e.sector))]

/** Where an extension shows itself. JAM is a Pro page: opening it from Simple switches to Pro. */
function open(ext: Extension): void {
  ui.openSettings(null)
  const [page] = ext.pages
  if (page === 'jam') ui.setCentre(page)
  else if (page) ui.open(page)
}

function Card({ ext }: { ext: Extension }) {
  const { status: all, progress, problem } = useStore(extensions)
  const status = all[ext.id]
  const on = status === 'on'
  const part = progress[ext.id]
  const can = available(ext)
  const [why, setWhy] = useState<string | null>(null) // what keeps it from being removed now
  return (
    <div className={'sx-card still' + (on ? ' on' : '')}>
      <span className="sx-ico" aria-hidden="true">
        <Icon name={ext.icon} size={16} />
      </span>
      <span className="sx-name">
        {ext.name}
        {on && <Tag icon="check">INSTALLED</Tag>}
      </span>
      <small>{ext.about}</small>
      <small>{ext.adds}</small>
      <span className="sx-kind">BY {ext.supplier.toUpperCase()}</span>
      {(status === 'error' || (on && why)) && (
        <small className="sx-err" role="alert">
          {status === 'error' ? problem[ext.id] : why}
        </small>
      )}
      <span className="sx-keys">
        {on ? (
          <>
            {ext.pages.length > 0 && (
              <Key size="s" onClick={() => open(ext)} aria-label={'Open ' + ext.name}>
                OPEN
              </Key>
            )}
            <Key size="s" onClick={() => setWhy(extensions.remove(ext.id))} aria-label={'Remove ' + ext.name} title={ext.removal ?? 'Takes it off the app. Its settings stay for when it comes back'}>
              REMOVE
            </Key>
          </>
        ) : (
          <>
            <Key size="s" disabled={status === 'loading' || !can} onClick={() => void extensions.install(ext.id)} aria-label={'Install ' + ext.name}>
              {!can
                ? 'DESKTOP APP ONLY'
                : status === 'loading'
                  ? part === undefined
                    ? 'INSTALLING…'
                    : 'DOWNLOADING ' + Math.round(part * 100) + '%'
                  : status === 'error'
                    ? 'TRY AGAIN'
                    : 'INSTALL' + (ext.mb ? ` · ${ext.mb} MB` : '')}
            </Key>
            {(status === 'error' || part !== undefined) && (
              <Key size="s" onClick={() => extensions.remove(ext.id)} aria-label={'Cancel ' + ext.name} title="Gives up, and deletes what was downloaded">
                CANCEL
              </Key>
            )}
          </>
        )}
      </span>
    </div>
  )
}

/** Settings → EXTENSIONS: parts of the app to add or take off, by sector, each with who makes it. */
export function ExtensionsPanel() {
  return (
    <div className="sx">
      <p className="sx-lead">Add only what you use: what is not installed does not load. One removed frees its memory the next time the app opens.</p>
      {SECTORS.map((sector) => (
        <section key={sector} aria-label={sector}>
          <h4 className="sx-sector">{sector.toUpperCase()}</h4>
          <div className="sx-grid">
            {EXTENSIONS.filter((e) => e.sector === sector).map((e) => (
              <Card key={e.id} ext={e} />
            ))}
          </div>
        </section>
      ))}
      <section aria-label="From others">
        <h4 className="sx-sector">FROM OTHERS, LATER</h4>
        <div className="sx-grid">
          {KINDS.map((k) => (
            <div key={k.id} className="sx-card off" aria-disabled="true">
              <span className="sx-ico" aria-hidden="true">
                <Icon name={k.icon} size={16} />
              </span>
              <span className="sx-name">{k.name}</span>
              <small>{k.hint}</small>
              <span className="sx-kind">{k.needs.toUpperCase()}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
