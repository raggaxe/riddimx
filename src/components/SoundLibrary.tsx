import { useEffect, useState } from 'react'
import { myDrops } from '../engine/mydrops'
import { sampler } from '../engine/sampler'
import { SFX, sfx } from '../engine/soundsystem'
import { MY_SOUND_DRAG, folderName, mySounds } from '../mySounds'
import { useStore } from '../store'
import { RowMenu, type RowMenuItem } from './RowMenu'
import { Tag } from './icons'

const SFX_DRAG = 'application/x-vx-sfx'
export const DROP_DRAG = 'application/x-vx-drop'
const LS_BANK = 'vx_sampler_bank'
const MOST = 400 // rows drawn at once; the search finds the rest
type Bank = 'fx' | 'mine'

/** 2.4 → "2.4s", 75 → "1:15" */
export const secs = (t: number) =>
  t < 60 ? t.toFixed(t < 10 ? 1 : 0) + 's' : Math.floor(t / 60) + ':' + String(Math.round(t % 60)).padStart(2, '0')

async function dropToPad(index: number, id: string): Promise<void> {
  const name = myDrops.get().list.find((d) => d.id === id)?.name
  const wav = name ? await myDrops.wav(id) : null
  if (wav) await sampler.load(index, new File([wav.slice()], name + '.wav', { type: 'audio/wav' }), false)
}

/** A sound let go over a pad: an effect, a drop, one of My sounds, or a file from the Finder. */
export function putOnPad(index: number, data: DataTransfer): void {
  const effect = data.getData(SFX_DRAG)
  const drop = data.getData(DROP_DRAG)
  const own = data.getData(MY_SOUND_DRAG)
  if (effect) void sampler.assign(index, effect)
  else if (drop) void dropToPad(index, drop)
  else if (own) void mySounds.toPad(index, own)
  else if (data.files[0]) void sampler.load(index, data.files[0])
}

interface Row {
  key: string
  name: string
  tag?: string
  where: string // said in the row's tooltip
  time: number | null
  pads: number[] // the pads that hold it, 1..8
  drag: [type: string, data: string]
  listen(): void
  put(index: number): void
  rename?(name: string): void
  remove?: RowMenuItem // Delete File / Delete drop
  reveal?(): void
}

const play = (
  <svg viewBox="0 0 10 10" aria-hidden="true">
    <path d="M2 1.2 8.6 5 2 8.8Z" fill="currentColor" />
  </svg>
)

/**
 * The sounds to put on the pads, as one list with a search: the app's effects, or the DJ's own (the
 * drops made in Drops, and the files of the folders picked here).
 */
export function SoundLibrary() {
  const pads = useStore(sampler).pads
  const mine = useStore(mySounds)
  const drops = useStore(myDrops).list
  const [bank, setBank] = useState<Bank>(() => {
    try {
      return localStorage.getItem(LS_BANK) === 'mine' ? 'mine' : 'fx'
    } catch {
      return 'fx'
    }
  })
  const [find, setFind] = useState('')
  const [menu, setMenu] = useState<{ anchor: DOMRect; items: RowMenuItem[] } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  // The effects are a few small files: read once, for their lengths.
  const [lengths, setLengths] = useState<Record<string, number>>({})
  useEffect(() => {
    let gone = false
    for (const x of SFX) {
      sfx(x.id)
        .then((b) => !gone && setLengths((l) => ({ ...l, [x.id]: b.duration })))
        .catch(() => undefined)
    }
    return () => {
      gone = true
    }
  }, [])

  const pickBank = (b: Bank) => {
    setBank(b)
    setRenaming(null)
    try {
      localStorage.setItem(LS_BANK, b)
    } catch {
      /* not remembered */
    }
  }

  const holding = (name: string, duration?: number) =>
    pads.flatMap((p, i) => (p.name === name && (duration === undefined || Math.abs(p.duration - duration) < 0.05) ? [i + 1] : []))

  const rows: Row[] =
    bank === 'fx'
      ? SFX.map((x) => ({
          key: 'fx:' + x.id,
          name: x.label,
          where: 'comes with the app',
          time: lengths[x.id] ?? null,
          pads: holding(x.label),
          drag: [SFX_DRAG, x.id],
          listen: () => void sampler.preview(x.id),
          put: (i) => void sampler.assign(i, x.id),
        }))
      : [
          ...drops.map(
            (d): Row => ({
              key: 'drop:' + d.id,
              name: d.name,
              tag: 'DROP',
              where: 'made in Drops',
              time: d.duration,
              pads: holding(d.name, d.duration),
              drag: [DROP_DRAG, d.id],
              listen: () => {
                if (sampler.mayBrowse()) void myDrops.buffer(d.id).then((b) => b && sampler.previewBuffer(b))
              },
              put: (i) => void dropToPad(i, d.id),
              rename: (name) => void myDrops.rename(d.id, name),
              remove: { label: 'Delete drop', danger: true, confirm: 'Delete for good?', run: () => void myDrops.remove(d.id) },
            }),
          ),
          ...mine.sounds.map(
            (x): Row => ({
              key: 'file:' + x.path,
              name: x.name,
              where: folderName(x.folder),
              time: mine.durations[x.path] ?? null,
              pads: holding(x.name),
              drag: [MY_SOUND_DRAG, x.path],
              listen: () => void mySounds.preview(x),
              put: (i) => void mySounds.toPad(i, x.path),
              rename: (name) => void mySounds.rename(x, name),
              remove: { label: 'Delete File', danger: true, confirm: 'Move to the Trash?', run: () => void mySounds.trash(x) },
              reveal: () => mySounds.reveal(x),
            }),
          ),
        ]
  const words = find.toLowerCase().split(/\s+/).filter(Boolean)
  const found = words.length ? rows.filter((r) => words.every((w) => (r.name + ' ' + (r.tag ?? '') + ' ' + r.where).toLowerCase().includes(w))) : rows
  const free = pads.findIndex((p) => !p.name)

  const items = (r: Row): RowMenuItem[] => [
    { label: free < 0 ? 'No free pad' : 'Put on pad ' + (free + 1), disabled: free < 0, run: () => r.put(free) },
    {
      label: 'Rename',
      disabled: !r.rename,
      hint: r.rename ? undefined : "The app's effects keep their names",
      run: () => setRenaming(r.key),
    },
    ...(r.pads.length
      ? r.pads.map((n) => ({ label: 'Remove from Pad ' + n, hint: 'The sound stays in the library', run: () => sampler.clear(n - 1) }))
      : [{ label: 'Remove from Pad', disabled: true, run: () => undefined }]),
    r.remove ?? { label: 'Delete File', disabled: true, hint: "The app's effects can't be deleted", run: () => undefined },
    ...(r.reveal ? [{ label: 'Show in Folder', run: r.reveal }] : []),
  ]

  return (
    <section className="slb" aria-label="Sound library">
      <header className="slb-head">
        <b>SOUND LIBRARY</b>
        <small>{rows.length === 1 ? '1 sound' : rows.length + ' sounds'}</small>
      </header>
      <div className="slb-bar">
        <div className="slb-tabs" role="tablist" aria-label="Sounds to put on the pads">
          <button role="tab" aria-selected={bank === 'fx'} className={'slb-key' + (bank === 'fx' ? ' on' : '')} onClick={() => pickBank('fx')} title="The app's effects">
            <Tag icon="burst">EFFECTS</Tag>
          </button>
          <button
            role="tab"
            aria-selected={bank === 'mine'}
            className={'slb-key' + (bank === 'mine' ? ' on' : '')}
            onClick={() => pickBank('mine')}
            title="Your drops, and the sounds of your folders on this computer"
          >
            <Tag icon="person">MINE</Tag>
          </button>
        </div>
        {bank === 'mine' && mine.folders.length > 0 && (
          <button className="slb-key" onClick={() => void mySounds.scan()} disabled={mine.scanning} title="Look in the folders again">
            <Tag icon="sync">{mine.scanning ? 'LOOKING…' : 'REFRESH'}</Tag>
          </button>
        )}
        <button
          className="slb-key slb-folder"
          disabled={!mySounds.available}
          onClick={() => {
            pickBank('mine')
            void mySounds.addFolders()
          }}
          title={mySounds.available ? 'Add folders with your jingles, drops and effects. The files stay where they are' : 'Your own sound folders need the RiddimX desktop app'}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M1.8 4.2h4l1.4 1.5h7v7H1.8Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
          Folder
        </button>
      </div>
      <input
        className="slb-search"
        type="search"
        value={find}
        placeholder="Search sounds…"
        aria-label="Search sounds"
        onChange={(e) => setFind(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setFind(''))}
      />
      {bank === 'mine' && mine.folders.length > 0 && (
        <div className="slb-folders">
          {mine.folders.map((f) => (
            <span key={f} className={mine.missing.includes(f) ? 'missing' : ''} title={f + (mine.missing.includes(f) ? ' (not found now)' : '')}>
              <em>{folderName(f)}</em>
              <button onClick={() => mySounds.removeFolder(f)} aria-label={'Stop using the folder ' + folderName(f)} title="Stop using this folder (its files stay where they are)">
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="slb-cols" aria-hidden="true">
        <span />
        <span>NAME</span>
        <span>TIME</span>
        <span>PAD</span>
        <span />
      </div>
      <ul className="slb-list">
        {found.slice(0, MOST).map((r) => (
          <li
            key={r.key}
            className={r.pads.length ? 'used' : ''}
            draggable={renaming !== r.key}
            onDragStart={(e) => {
              e.dataTransfer.setData(r.drag[0], r.drag[1])
              e.dataTransfer.effectAllowed = 'copy'
            }}
          >
            <button className="slb-hear" onClick={r.listen} aria-label={'Listen to ' + r.name} title="Listen in the headphones (Sampler on CUE)">
              {play}
            </button>
            {renaming === r.key ? (
              <input
                autoFocus
                defaultValue={r.name}
                maxLength={120}
                aria-label={'New name for ' + r.name}
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    e.currentTarget.value = r.name
                    e.currentTarget.blur()
                  }
                }}
                onBlur={(e) => {
                  const next = e.currentTarget.value.trim()
                  setRenaming(null)
                  if (next && next !== r.name) r.rename?.(next)
                }}
              />
            ) : (
              <button className="slb-name" onClick={r.listen} title={r.name + ' · ' + r.where + '. Click: listen. Drag onto a pad: put it there'}>
                <span>{r.name}</span>
                {r.tag && <i>{r.tag}</i>}
              </button>
            )}
            <span className="slb-time">{r.time === null ? '—' : secs(r.time)}</span>
            <span className="slb-pad">{r.pads.length ? r.pads.map((n) => <b key={n}>{n}</b>) : '—'}</span>
            <button
              className="slb-more"
              aria-label={'More for ' + r.name}
              aria-haspopup="menu"
              onClick={(e) => setMenu({ anchor: e.currentTarget.getBoundingClientRect(), items: items(r) })}
            >
              ⋮
            </button>
          </li>
        ))}
        {!found.length && (
          <li className="slb-empty">
            {words.length
              ? 'Nothing found.'
              : mine.scanning
                ? 'Looking in the folders…'
                : mySounds.available
                  ? 'Your drops show here. Add the folders where you keep your jingles and effects with Folder.'
                  : 'Your drops show here. Folders of your own need the RiddimX desktop app.'}
          </li>
        )}
      </ul>
      <p className="slb-foot">Drag a sound onto a performance pad.</p>
      {menu && <RowMenu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} />}
    </section>
  )
}
