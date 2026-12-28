import { doneOf, downloads, titleOf } from '../downloads'
import { library } from '../desk'
import { serverLib } from '../serverlib'
import { useStore } from '../store'
import { ServerField } from './ServerField'
import { Tag } from './icons'

/** Library → Server: connecting the DJ's own server, and how it is doing. Its music is in the library itself. */
export function ServerPage({ onClose }: { onClose: () => void }) {
  const s = useStore(serverLib)
  const { sunnify, list } = useStore(downloads)
  const { entries } = useStore(library)
  const here = entries.filter((e) => e.srv && !library.remote(e)).length
  const jobs = list.filter((d) => d.onServer && d.status === 'downloading')
  const on = s.status === 'ready'

  return (
    <div className="srv-setup">
      <strong>
        {!sunnify
          ? 'Connect your server'
          : on
            ? 'Your server is connected'
            : s.status === 'old'
              ? 'Your server needs the RiddimX part'
              : s.status === 'away'
                ? "Can't reach your server"
                : 'Looking at your server…'}
      </strong>
      {on ? (
        <dl className="srv-facts">
          <div>
            <dt>Tracks</dt>
            <dd>{s.tracks}</dd>
          </div>
          <div>
            <dt>On this computer too</dt>
            <dd>{here}</dd>
          </div>
          {s.prepares && (
            <div>
              <dt>Stems ready</dt>
              <dd>
                {s.ready} of {s.tracks}
              </dd>
            </div>
          )}
          {jobs.length > 0 && (
            <div>
              <dt>Downloading</dt>
              <dd role="status">{jobs.map((d) => titleOf(d) + (d.tracks ? ' · ' + doneOf(d) + ' of ' + d.tracks : '')).join(', ')}</dd>
            </div>
          )}
        </dl>
      ) : null}
      <p>
        {!sunnify
          ? 'Its music joins this library, on every computer you connect: load a track and it comes over by itself. Use the address at home, or the Tailscale address when you are away.'
          : on
            ? 'Its music is in your library with the rest, marked with a globe until it is on this computer.' + (s.prepares ? ' The server makes BPM, key and stems by itself, newest first.' : '')
            : s.status === 'old'
              ? 'It answers, but it cannot list its music yet. Install server/library (its README has the steps), then try again.'
              : s.status === 'away'
                ? 'No answer at ' + sunnify + '. Check that it is on, and that Tailscale is on when you are away from home. Tracks already on this computer still play.'
                : ''}
      </p>
      <ServerField label="Server address" id="srv-address" placeholder="http://192.168.1.10:8097" saved={sunnify} save={(v) => downloads.setSunnify(v)} onClose={onClose} />
      {sunnify && (
        <div className="srv-keys">
          <button className="btn" onClick={() => void serverLib.refresh()}>
            <Tag icon="reset">Look again</Tag>
          </button>
          {library.hiddenCount > 0 && (
            <button
              className="btn"
              onClick={() => {
                library.unhide()
                void serverLib.refresh()
              }}
              title="Server tracks you removed from the library come back"
            >
              Bring back {library.hiddenCount} removed
            </button>
          )}
        </div>
      )}
    </div>
  )
}
