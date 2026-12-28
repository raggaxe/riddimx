import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Deck } from '../engine/deck'
import { doneOf, downloads, fromServer, shareOf, titleOf, type Download } from '../downloads'
import { serverLib } from '../serverlib'
import { Key, Segment } from '../ui/kit'
import { deckA, deckB, library } from '../desk'
import { showList } from '../browse'
import { ui } from '../ui'
import { useStore } from '../store'
import { ServerField } from './ServerField'
import { Icon, Tag, type IconName } from './icons'

/** Where a link comes from: its icon and short name, from the address alone. */
type Source = 'server' | 'dropbox' | 'drive' | 'youtube' | 'spotify' | 'link'
const SOURCE: Record<Source, { icon: IconName; name: string }> = {
  server: { icon: 'globe', name: 'My server' },
  dropbox: { icon: 'open', name: 'Dropbox' },
  drive: { icon: 'folder', name: 'Google Drive' },
  youtube: { icon: 'play', name: 'YouTube' },
  spotify: { icon: 'radio', name: 'Spotify' },
  link: { icon: 'link', name: 'Link' },
}
function sourceOf(url: string): Source {
  if (url.includes('/api/riddimx/file/')) return 'server'
  if (/dropbox(usercontent)?\.com/i.test(url)) return 'dropbox'
  if (/drive\.google\.com|docs\.google\.com/i.test(url)) return 'drive'
  if (/youtube\.com|youtu\.be/i.test(url)) return 'youtube'
  if (/spotify\.com/i.test(url)) return 'spotify'
  return 'link'
}
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const mb = (n?: number) => (n ? (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB' : '')
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const bare = (file: string) => file.replace(/\.\w{2,5}$/, '').replace(/ \[\w{22}\]$/, '')
function dayOf(t: number): string {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86_400_000)
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Time left, from how fast it has gone since it was first seen here. '' until that says something. */
const pace = new Map<number, { t: number; n: number }>()
function left(d: Download): string {
  const [n, of] = d.onServer ? [doneOf(d), d.tracks ?? 0] : [d.received ?? 0, d.total ?? 0]
  if (!n || !of || d.reading) return ''
  const from = pace.get(d.id)
  if (!from) {
    pace.set(d.id, { t: Date.now(), n })
    return ''
  }
  const sec = (Date.now() - from.t) / 1000
  if (n - from.n < (d.onServer ? 3 : 1) || sec < (d.onServer ? 15 : 2)) return ''
  const more = ((of - n) * sec) / (n - from.n)
  return more < 60 ? 'under a minute left' : 'about ' + (more < 5400 ? Math.round(more / 60) + ' min' : (more / 3600).toFixed(1) + ' h') + ' left'
}

const linksIn = (text: string) => [...new Set(text.match(/https?:\/\/\S+/g) ?? [])]

type Show = 'all' | 'lists' | 'tracks' | 'problems'
const problem = (d: Download) => d.status === 'error' || !!d.missing?.length
const SHOWS: { id: Show; label: string; has: (d: Download) => boolean }[] = [
  { id: 'all', label: 'All', has: () => true },
  { id: 'lists', label: 'Lists', has: (d) => !!d.onServer },
  { id: 'tracks', label: 'Tracks', has: (d) => !d.onServer },
  { id: 'problems', label: 'Not found', has: problem },
]

/** Download tab: paste links; what is under way on top, each one on its own, and everything that came before under it. */
export function DownloadPanel() {
  const { list, folder, server, sunnify, away } = useStore(downloads)
  useStore(serverLib)
  const now = list.filter((d) => d.status === 'downloading')
  const past = list.filter((d) => d.status !== 'downloading' && !(fromServer(d) && d.status !== 'error'))
  const [url, setUrl] = useState('')
  const [setup, setSetup] = useState(false)
  const [show, setShow] = useState<Show>('all')
  const [sure, setSure] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // The link field lives on the tab row, like the library's search.
  useEffect(() => setSlot(document.getElementById('tab-tools')), [])
  useEffect(() => downloads.watch(), [])
  useEffect(() => {
    if (!sure) return
    const t = window.setTimeout(() => setSure(false), 3000)
    return () => window.clearTimeout(t)
  }, [sure])
  // Links pasted anywhere on this page go straight in.
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const links = linksIn(e.clipboardData?.getData('text') ?? '')
      const field = e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable]')
      if (!links.length || (field && !(field.id === 'dl-link' && links.length > 1))) return
      e.preventDefault()
      links.forEach((l) => void downloads.start(l))
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [])

  const go = async () => {
    if (await downloads.start(url)) setUrl('')
  }
  const toggle = (d: Download) => setOpen(open === d.id ? null : d.id)
  const shows = SHOWS.filter((s) => s.id === 'all' || past.some(s.has))
  const seen = past.filter((shows.find((s) => s.id === show) ?? SHOWS[0]).has)

  const bar = (
    <div className="lib-bar dl-bar">
      <form
        className="lib-search dl-url"
        onSubmit={(e) => {
          e.preventDefault()
          void go()
        }}
      >
        <Icon name="link" size={13} />
        <input
          id="dl-link"
          type="url"
          value={url}
          placeholder="Paste one link or several: Dropbox, Drive, YouTube, Spotify or a .mp3 / .wav / .flac"
          aria-label="Link to an audio file"
          spellCheck={false}
          disabled={!downloads.available}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setUrl('')}
        />
      </form>
      <button className="btn" onClick={() => void go()} disabled={!url.trim() || !downloads.available}>
        <Tag icon="download">Download</Tag>
      </button>
      {downloads.available && (
        <button className="btn" onClick={() => downloads.reveal()} title={folder ?? undefined}>
          <Tag icon="folder">Folder</Tag>
        </button>
      )}
      {downloads.available && (
        <button
          className={'btn' + (server || sunnify ? ' on' : '')}
          onClick={() => setSetup(!setup)}
          aria-expanded={setup}
          title="YouTube and Spotify links through your own MeTube / Sunnify servers"
        >
          <Tag icon="globe">Server</Tag>
        </button>
      )}
    </div>
  )

  return (
    <div className="dl">
      {slot ? createPortal(bar, slot) : bar}
      {setup && downloads.available && <ServerBox onClose={() => setSetup(false)} />}
      {!downloads.available ? (
        <p className="empty">Downloading files needs the RiddimX desktop app.</p>
      ) : !now.length && !past.length ? (
        <Empty server={!!server} sunnify={!!sunnify} onServer={() => setSetup(true)} />
      ) : (
        <div className="dlq">
          {now.length > 0 && (
            <section aria-label="Downloading now">
              <ul>
                {now.map((d) => (
                  <Now key={d.id} d={d} away={away} open={open === d.id} toggle={() => toggle(d)} />
                ))}
              </ul>
            </section>
          )}
          {past.length > 0 && (
            <section aria-label="History">
              <header>
                <h4>History</h4>
                {shows.length > 1 && <Segment<Show> items={shows} value={shows.some((s) => s.id === show) ? show : 'all'} onChange={setShow} label="Show" />}
                <Key size="s" icon="trash" title="Empties this list. The files stay" onClick={() => (sure ? (downloads.clear(), setSure(false)) : setSure(true))}>
                  {sure ? 'SURE?' : 'CLEAR'}
                </Key>
              </header>
              <ul>
                {seen.map((d, i) => (
                  <Past key={d.id} d={d} day={i === 0 || dayOf(seen[i - 1].at) !== dayOf(d.at) ? dayOf(d.at) : ''} open={open === d.id} toggle={() => toggle(d)} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  )
}


/** Before the first download: what can be pasted, and where it goes. */
function Empty({ server, sunnify, onServer }: { server: boolean; sunnify: boolean; onServer: () => void }) {
  const cards: { src: Source; what: string; state: string; off?: boolean }[] = [
    { src: 'link', what: 'MP3, WAV, FLAC, AIFF, M4A, OGG or OPUS: label promos, your own server', state: 'READY' },
    { src: 'dropbox', what: 'The share link of one file', state: 'READY' },
    { src: 'drive', what: 'The share link of one file', state: 'READY' },
    { src: 'youtube', what: server ? 'The audio comes here; your MeTube server keeps the video' : 'Only through your own MeTube server', state: server ? 'VIA SERVER' : 'SET UP', off: !server },
    { src: 'spotify', what: sunnify ? 'A track comes here; playlists and albums go to your server, and show in your library' : 'Only through your own Sunnify server', state: sunnify ? 'VIA SERVER' : 'SET UP', off: !sunnify },
  ]
  return (
    <div className="dl-empty">
      <ol className="dl-steps" aria-label="How it works">
        <li>
          <b>1</b> Paste a link above
        </li>
        <li>
          <b>2</b> DOWNLOAD
        </li>
        <li>
          <b>3</b> Saved in your Music folder, in the library, ready on A or B
        </li>
      </ol>
      <ul className="dl-cards" aria-label="Links it takes">
        {cards.map((c) => (
          <li key={c.src} className={'dl-card' + (c.off ? ' off' : '')}>
            <span className="dl-card-ic">
              <Icon name={SOURCE[c.src].icon} size={16} />
            </span>
            <span className="dl-card-txt">
              <b>{c.src === 'link' ? 'Direct link' : SOURCE[c.src].name}</b>
              <small>{c.what}</small>
            </span>
            {c.off ? (
              <button className="dl-key" onClick={onServer} title="YouTube links through your own MeTube server">
                {c.state}
              </button>
            ) : (
              <em className="dl-chip">{c.state}</em>
            )}
          </li>
        ))}
      </ul>
      <p className="dl-not">Not WeTransfer pages: they open a web page, not the file.</p>
    </div>
  )
}

/** Its cover from Spotify or YouTube, or the sign of where the link is from. */
function Cover({ d }: { d: Download }) {
  const [bad, setBad] = useState(false)
  const src = SOURCE[sourceOf(d.url)]
  return (
    <span className="dlq-cover" title={src.name}>
      {d.cover && !bad ? <img src={d.cover} alt="" loading="lazy" onError={() => setBad(true)} /> : <Icon name={src.icon} size={16} />}
    </span>
  )
}

const siteOf = (d: Download) => (sourceOf(d.url) === 'link' ? hostOf(d.url) : SOURCE[sourceOf(d.url)].name)

/** One thing under way: how much of it there is, how far it has come and what is happening right now. */
function Now({ d, away, open, toggle }: { d: Download; away: boolean; open: boolean; toggle: () => void }) {
  const title = titleOf(d)
  const share = shareOf(d)
  const lost = d.missing?.length ?? 0
  const last = d.got?.[d.got.length - 1]
  const step = d.onServer
    ? d.reading
      ? 'Reading the list, ' + d.reading.at + ' of ' + d.reading.of
      : last
        ? 'Just in: ' + bare(last)
        : 'Your server is starting on it…'
    : d.stage === 'server'
      ? 'Your server is getting it…'
      : d.received
        ? 'Coming to this computer'
        : 'Starting…'
  const of = d.tracks || 1
  return (
    <li className={'dlq-now' + (open ? ' open' : '')}>
      <div className="dlq-line">
        <Cover d={d} />
        <span className="dlq-name">
          <b title={title}>{title}</b>
          <small>{[siteOf(d), 'since ' + clock(d.at)].join(' · ')}</small>
        </span>
        <span className="dlq-mid">
          <span className="dlq-step">
            {away && d.onServer ? <small className="err">Your server does not answer. Trying again…</small> : <small role="status">{step}</small>}
            <small>{left(d)}</small>
          </span>
          <span
            className={'dlq-bar' + (share || d.onServer ? '' : ' wait')}
            role="progressbar"
            aria-label={title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
          >
            {d.onServer ? (
              <>
                <i className="had" style={{ width: ((d.had ?? 0) / of) * 100 + '%' }} title={d.had + ' already there'} />
                <i style={{ width: ((d.fresh ?? 0) / of) * 100 + '%' }} title={d.fresh + ' new'} />
                <i className="lost" style={{ width: (lost / of) * 100 + '%' }} title={lost + ' not found'} />
              </>
            ) : (
              <i style={{ width: share * 100 + '%' }} />
            )}
          </span>
        </span>
        <span className="dlq-count">
          <b>{share || d.onServer ? Math.round(share * 100) + '%' : ''}</b>
          <small>{d.onServer ? (d.tracks ? doneOf(d) + ' of ' + d.tracks : '') : d.stage === 'server' ? '' : d.total ? mb(d.received) + ' of ' + mb(d.total) : mb(d.received)}</small>
        </span>
        <span className="dlq-act">
          {d.onServer && <More d={d} open={open} toggle={toggle} />}
          <Key
            size="s"
            icon="close"
            onClick={() => downloads.cancel(d.id)}
            aria-label={(d.onServer ? 'Stop following ' : 'Cancel ') + title}
            title={d.onServer ? 'Stop following it here (your server carries on)' : 'Cancel'}
          />
        </span>
      </div>
      {open && <Inside d={d} />}
    </li>
  )
}

/** One thing that ended: what came of it, and what to do with it. */
function Past({ d, day, open, toggle }: { d: Download; day: string; open: boolean; toggle: () => void }) {
  const title = titleOf(d)
  const lost = d.missing?.length ?? 0
  const failed = d.status === 'error' || d.status === 'cancelled'
  return (
    <>
      {day && <li className="dlq-day">{day}</li>}
      <li className={'dlq-past ' + d.status + (open ? ' open' : '')}>
        <div className="dlq-line">
          <Cover d={d} />
          <span className="dlq-name">
            <b title={title}>{title}</b>
            <small>{[siteOf(d), clock(d.at), d.onServer ? '' : mb(d.total)].filter(Boolean).join(' · ')}</small>
          </span>
          <span className="dlq-sum">
            {d.status === 'error' ? (
              <small className="err" title={d.error}>
                {d.error}
              </small>
            ) : d.status === 'cancelled' ? (
              <em>CANCELLED</em>
            ) : d.onServer ? (
              <>
                {!!d.fresh && <em className="new">{d.fresh} NEW</em>}
                {!!d.had && <em>{d.had} ALREADY THERE</em>}
                {lost > 0 && <em className="lost">{lost} NOT FOUND</em>}
              </>
            ) : (
              <em className="new">IN THE LIBRARY</em>
            )}
          </span>
          <span className="dlq-act">
            {d.entryId && <Load id={d.entryId} title={title} />}
            {d.path && <Key size="s" icon="folder" onClick={() => downloads.reveal(d.path)} aria-label={'Show ' + title + ' in its folder'} title="Show in folder" />}
            {(failed || lost > 0) && (
              <Key size="s" icon="reset" onClick={() => void downloads.again(d)} title={lost && !failed ? 'Looks again for the ones not found; the others are not fetched twice' : 'Try this link again'}>
                TRY AGAIN
              </Key>
            )}
            {d.onServer && <More d={d} open={open} toggle={toggle} />}
            <Key size="s" icon="close" onClick={() => downloads.remove(d.id)} aria-label={'Take ' + title + ' off the history'} title="Take off the history (the files stay)" />
          </span>
        </div>
        {open && <Inside d={d} />}
      </li>
    </>
  )
}

function More({ d, open, toggle }: { d: Download; open: boolean; toggle: () => void }) {
  return (
    <Key size="s" icon="list" on={open} disabled={!d.got?.length && !d.missing?.length} onClick={toggle} title={'What came and what did not: ' + titleOf(d)}>
      TRACKS
    </Key>
  )
}

function Load({ id, title }: { id: string; title: string }) {
  const entry = library.byId(id)
  if (!entry) return null
  const on = (deck: Deck) => () => library.load(entry, deck)
  return (
    <>
      <Key size="s" deck="a" onClick={on(deckA)} aria-label={'Load on deck A: ' + title} title="Load on deck A">
        A
      </Key>
      <Key size="s" deck="b" onClick={on(deckB)} aria-label={'Load on deck B: ' + title} title="Load on deck B">
        B
      </Key>
    </>
  )
}

/** The tracks of one list: the ones that came, newest first, ready for a deck; and the ones that were not found. */
function Inside({ d }: { d: Download }) {
  const { entries, lists } = useStore(library)
  const { tracks } = useStore(serverLib)
  const got = d.got ?? []
  const lost = d.missing ?? []
  const found = useMemo(() => serverLib.find(got), [got.length, tracks])
  const byServer = useMemo(() => new Map(entries.flatMap((e) => (e.srv ? [[e.srv, e.id] as const] : []))), [entries])
  const [copied, setCopied] = useState(false)
  return (
    <div className="dlq-in">
      {got.length > 0 && (
        <section>
          <header>
            <h4>Arrived</h4>
            {found.list && lists.includes(found.list) && (
              <Key
                size="s"
                icon="library"
                onClick={() => {
                  showList(found.list)
                  ui.open('library')
                }}
                title={'Opens "' + found.list + '" in the library'}
              >
                OPEN LIST
              </Key>
            )}
          </header>
          <ul>
            {[...got].reverse().map((name) => {
              const id = byServer.get(found.ids.get(name) ?? '')
              return (
                <li key={name}>
                  <span title={bare(name)}>{bare(name)}</span>
                  {id && <Load id={id} title={bare(name)} />}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {lost.length > 0 && (
        <section>
          <header>
            <h4>Not found</h4>
            <Key
              size="s"
              icon={copied ? 'check' : 'copy'}
              onClick={() => void navigator.clipboard.writeText(lost.join('\n')).then(() => setCopied(true))}
              title="Copies these names, to look for them elsewhere"
            >
              {copied ? 'COPIED' : 'COPY NAMES'}
            </Key>
          </header>
          <ul>
            {lost.map((name) => (
              <li key={name}>
                <span title={name}>{name}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** The DJ's own servers: YouTube links go to MeTube, Spotify links to Sunnify; the audio comes back here. */
function ServerBox({ onClose }: { onClose: () => void }) {
  const { server, sunnify } = useStore(downloads)
  return (
    <div className="dl-server">
      <ServerField
        label="MeTube server for YouTube links"
        id="dl-server-metube"
        placeholder="http://192.168.1.10:8083"
        saved={server}
        save={(v) => downloads.setServer(v)}
        onClose={onClose}
      />
      <ServerField
        label="Sunnify server for Spotify links"
        id="dl-server-sunnify"
        placeholder="http://192.168.1.10:8097"
        saved={sunnify}
        save={(v) => downloads.setSunnify(v)}
        onClose={onClose}
      />
      <p id="dl-server-help">
        Only servers of your own, that only you can reach (your home network, or Tailscale when away). The addresses stay on this Mac.
      </p>
    </div>
  )
}
