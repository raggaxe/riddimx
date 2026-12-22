import { Icon, type IconName } from './icons'

/** What an extension can add, as the app opens up to them. None can be installed yet: each says what it needs. */
const KINDS: { id: string; icon: IconName; name: string; hint: string; needs: string }[] = [
  { id: 'fx', icon: 'echo', name: 'Effects', hint: 'New AUX effects for STEMS and Dub FX', needs: 'Needs the plug-in format' },
  { id: 'sounds', icon: 'pads', name: 'Sound packs', hint: 'Dub sirens, drops and samples for the pads', needs: 'Needs the pack format' },
  { id: 'skins', icon: 'layers', name: 'Skins', hint: 'Looks made by others, 3D and layouts', needs: 'Needs the skin format' },
  { id: 'controllers', icon: 'midi', name: 'Controllers', hint: 'Mappings for MIDI controllers', needs: 'Needs the mapping format' },
]

/** Settings → EXTENSIONS: what the app will take from outside, ready for the first ones. */
export function ExtensionsPanel() {
  return (
    <div className="sx">
      <p className="sx-lead">Add-ons from outside the app. Installed ones show here; nothing is installed yet.</p>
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
    </div>
  )
}
