import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { deckA, deckB, type Deck } from '../engine/deck'
import { downloads, type Download } from '../downloads'
import { library } from '../library'
import { useStore } from '../store'
import { Icon, Tag, type IconName } from './icons'

/** Where a link comes from: its icon and short name, from the address alone. */
type Source = 'dropbox' | 'drive' | 'youtube' | 'link'
const SOURCE: Record<Source, { icon: IconName; name: string }> = {
  dropbox: { icon: 'open', name: 'Dropbox' },
  drive: { icon: 'folder', name: 'Google Drive' },
  youtube: { icon: 'play', name: 'YouTube' },
  link: { icon: 'link', name: 'Link' },
}
function sourceOf(url: string): Source {
  if (/dropbox(usercontent)?\.com/i.test(url)) return 'dropbox'
  if (/drive\.google\.com|docs\.google\.com/i.test(url)) return 'drive'
  if (/youtube\.com|youtu\.be/i.test(url)) return 'youtube'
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

/** Download tab: paste a direct link to an audio file; it downloads and goes into the library. */
export function DownloadPanel() {
  const { list, folder, server } = useStore(downloads)
  const busy = list.filter((d) => d.status === 'downloading').length
  const done = list.filter((d) => d.status === 'done').length
  const failed = list.filter((d) => d.status === 'error').length
  const [url, setUrl] = useState('')
  const [setup, setSetup] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // The link field lives on the tab row, like the library's search.
  useEffect(() => setSlot(document.getElementById('tab-tools')), [])

  const go = async () => {
    if (await downloads.start(url)) setUrl('')
  }

  const bar = (
    <div className="lib-bar dl-bar">
      <form
        className="lib-search dl-url"
        onSubmit={(e) => {
          e.preventDefault()
          void go()
        }}
      >
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
          <path d="M8 2v8M4.5 6.5L8 10l3.5-3.5M3 13h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <input
          type="url"
          value={url}
          placeholder="Paste a link: Dropbox, Drive, YouTube or a .mp3 / .wav / .flac"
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
        <button className={'btn' + (server ? ' on' : '')} onClick={() => setSetup(!setup)} aria-expanded={setup} title="YouTube links through your own MeTube server">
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
      ) : list.length === 0 ? (
        <Empty server={!!server} onServer={() => setSetup(true)} />
      ) : (
        <div className="dl-list">
          <header className="dl-head">
            <span className="dl-sum">
              {busy > 0 && <b className="now">{busy} downloading</b>}
              {done > 0 && <b>{done} in the library</b>}
              {failed > 0 && <b className="err">{failed} failed</b>}
            </span>
            {list.some((d) => d.status !== 'downloading') && (
              <button className="dl-key" onClick={() => downloads.clear()} title="Take finished, failed and cancelled downloads off the list (the files stay)">
                <Tag icon="trash">CLEAR</Tag>
              </button>
            )}
          </header>
          <ul className="dl-rows">
            {list.map((d) => (
              <Row key={d.id} d={d} />
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** Before the first download: what can be pasted, and where it goes. */
function Empty({ server, onServer }: { server: boolean; onServer: () => void }) {
  const cards: { src: Source; what: string; state: string; off?: boolean }[] = [
    { src: 'link', what: 'MP3, WAV, FLAC, AIFF, M4A, OGG or OPUS: label promos, your own server', state: 'READY' },
    { src: 'dropbox', what: 'The share link of one file', state: 'READY' },
    { src: 'drive', what: 'The share link of one file', state: 'READY' },
    { src: 'youtube', what: server ? 'The audio comes here; your MeTube server keeps the video' : 'Only through your own MeTube server', state: server ? 'VIA SERVER' : 'SET UP', off: !server },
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
      <p className="dl-not">Not Spotify or WeTransfer pages: they open a web page, not the file.</p>
    </div>
  )
}

function Row({ d }: { d: Download }) {
  const entry = d.entryId ? library.byId(d.entryId) : undefined
  const load = (deck: Deck) => entry && library.load(entry, deck)
  const share = d.total ? Math.min(1, (d.received ?? 0) / d.total) : 0
  const title = d.name || d.url
  const src = sourceOf(d.url)
  const pct = Math.round(share * 100)
  return (
    <li className={'dl-row ' + d.status}>
      <span className="dl-src" title={SOURCE[src].name}>
        <Icon name={SOURCE[src].icon} size={14} />
      </span>
      <span className="dl-name" title={d.url}>
        <b>{title}</b>
        <small>{hostOf(d.url)}</small>
      </span>
      <span className="dl-state">
        {d.status === 'downloading' && d.stage === 'server' ? (
          <small role="status">{share ? 'On your server · ' + pct + '%' : 'Your server is getting it…'}</small>
        ) : d.status === 'downloading' ? (
          d.total ? (
            <span className="dl-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <span className="dl-track">
                <i style={{ transform: 'scaleX(' + share + ')' }} />
              </span>
              <small>{pct}%</small>
            </span>
          ) : (
            <small>{d.received ? 'Downloading…' : 'Starting…'}</small>
          )
        ) : d.status === 'done' ? (
          <em className="dl-chip ok">
            <Icon name="check" size={10} /> IN THE LIBRARY
          </em>
        ) : d.status === 'cancelled' ? (
          <em className="dl-chip">CANCELLED</em>
        ) : (
          <small className="err" title={d.error}>
            {d.error}
          </small>
        )}
      </span>
      <span className="dl-size">{mb(d.status === 'done' ? d.total : d.received)}</span>
      <span className="dl-act">
        {d.status === 'downloading' && (
          <button className="dl-key icon" onClick={() => downloads.cancel(d.id)} aria-label={'Cancel ' + title} title="Cancel">
            <Icon name="close" />
          </button>
        )}
        {d.status === 'done' && entry && (
          <>
            <button className="dl-key deck a" onClick={() => load(deckA)} aria-label={'Load on deck A: ' + title} title="Load on deck A">
              A
            </button>
            <button className="dl-key deck b" onClick={() => load(deckB)} aria-label={'Load on deck B: ' + title} title="Load on deck B">
              B
            </button>
          </>
        )}
        {d.status === 'done' && (
          <button className="dl-key icon" onClick={() => downloads.reveal(d.path)} aria-label={'Show ' + title + ' in its folder'} title="Show in folder">
            <Icon name="folder" />
          </button>
        )}
        {(d.status === 'error' || d.status === 'cancelled') && (
          <>
            <button className="dl-key" onClick={() => void downloads.start(d.url)} title="Try this link again">
              <Tag icon="reset">RETRY</Tag>
            </button>
            <button className="dl-key icon" onClick={() => downloads.remove(d.id)} aria-label={'Remove ' + title + ' from the list'} title="Remove from the list">
              <Icon name="close" />
            </button>
          </>
        )}
      </span>
    </li>
  )
}

/** The DJ's own MeTube server: YouTube links go to it, and the audio comes back here. */
function ServerBox({ onClose }: { onClose: () => void }) {
  const { server } = useStore(downloads)
  const [value, setValue] = useState(server)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (next: string) => {
    setBusy(true)
    setError(null)
    const err = await downloads.setServer(next)
    setBusy(false)
    if (err) setError(err)
    else onClose()
  }

  return (
    <form
      className="dl-server"
      onSubmit={(e) => {
        e.preventDefault()
        void save(value)
      }}
    >
      <label htmlFor="dl-server-url">MeTube server for YouTube links</label>
      <div className="dl-server-row">
        <input
          id="dl-server-url"
          type="url"
          value={value}
          placeholder="http://192.168.1.10:8083"
          spellCheck={false}
          autoComplete="off"
          aria-describedby="dl-server-help"
          aria-invalid={!!error}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
        />
        <button className="btn" type="submit" disabled={busy || !value.trim()}>
          {busy ? 'Checking…' : 'Save'}
        </button>
        {server && (
          <button className="btn" type="button" disabled={busy} onClick={() => void save('')}>
            Turn off
          </button>
        )}
      </div>
      {error ? (
        <p className="err" id="dl-server-help" role="alert">
          {error}
        </p>
      ) : (
        <p id="dl-server-help">
          Only a server of your own, that only you can reach (your home network, or Tailscale when away). The address stays on this Mac.
        </p>
      )}
    </form>
  )
}
