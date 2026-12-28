import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { remote } from '../remote'
import { qrPath } from '../qr'
import { phoneRelay } from '../phoneRelay'
import { relayConfig, relayEditable } from '../relay'
import { Tag } from './icons'

/** Ajustes › Celular: the phone as a wireless controller (same Wi-Fi), paired by scanning a QR code. */
export function PhonePanel() {
  const r = useStore(remote)
  const pr = useStore(phoneRelay)
  const [which, setWhich] = useState(0)
  const [anywhere, setAnywhere] = useState(r.link !== undefined && r.link !== 'off')
  const server = !!relayConfig().url // this app has a RiddimX server: the phone goes through it, else through a tunnel
  const url = r.urls[Math.min(which, r.urls.length - 1)] ?? ''
  const qr = useMemo(() => (url ? qrPath(url) : null), [url])
  const isName = (u: string | undefined) => !!u && /^http:\/\/[^/]+\.local:/.test(u)
  const byName = isName(url)
  const nextByName = isName(r.urls[(which + 1) % Math.max(1, r.urls.length)])

  if (!r.available)
    return (
      <div className="ap2 st">
        <section className="mx-sec ap2-unit">
          <header className="ap2-head">
            <b>Phone as a controller</b>
          </header>
          <p className="ph-note">Mac app only: it's the one that talks to the phone over Wi-Fi.</p>
        </section>
      </div>
    )

  return (
    <div className="ap2 st">
      <section className="mx-sec ap2-unit" aria-label="Phone as a controller">
        <header className="ap2-head">
          <b>Phone as a controller</b>
          <span>pads, knobs, faders and jog on the phone, wireless</span>
        </header>
        <div className="ap2-body">
          <button className={'ap2-btn' + (r.on ? '' : ' st-go')} onClick={() => void remote.turn(!r.on)} disabled={r.busy}>
            <Tag icon="power">{r.on ? 'TURN OFF' : 'TURN ON'}</Tag>
          </button>
          <span className="ap2-info">
            {r.error
              ? 'Couldn\'t turn on: ' + r.error
              : !r.on
                ? 'Off: nothing is open on the network'
                : r.clients + pr.phones
                  ? r.clients + pr.phones === 1
                    ? 'On · 1 phone connected'
                    : 'On · ' + (r.clients + pr.phones) + ' phones connected'
                  : 'On · waiting for the phone…'}
          </span>
        </div>
      </section>

      {r.on && (
        <section className="mx-sec ap2-unit" aria-label="Connect the phone">
          <header className="ap2-head">
            <b>Connect</b>
            <span>{!anywhere ? 'phone and computer on the same Wi-Fi' : server ? '4G or any network, through the RiddimX server' : '4G or any network, through a tunnel'}</span>
            <span className="ph-where" role="radiogroup" aria-label="Where the phone is">
              <button role="radio" aria-checked={!anywhere} className={!anywhere ? 'on' : ''} onClick={() => setAnywhere(false)}>
                <Tag icon="wifi">WI-FI</Tag>
              </button>
              <button role="radio" aria-checked={anywhere} className={anywhere ? 'on' : ''} onClick={() => {
                  setAnywhere(true)
                  if (!server && r.link !== 'ready') void remote.anywhere(true)
                }}>
                <Tag icon="globe">ANYWHERE{(server ? pr.state === 'connecting' : r.link === 'opening') ? ' …' : ''}</Tag>
              </button>
            </span>
          </header>
          {anywhere ? (
            server ? <AnywhereBody /> : <TunnelBody />
          ) : url ? (
            <div className="ph-pair">
              {qr && (
                <svg className="ph-qr" viewBox={'0 0 ' + qr.n + ' ' + qr.n} role="img" aria-label="QR code of the address">
                  <rect width={qr.n} height={qr.n} fill="#fff" />
                  <path d={qr.d} fill="#000" />
                </svg>
              )}
              <ol className="ph-steps">
                <li>Open the phone's camera and point it at the QR code.</li>
                <li>Tap the link: the controller opens in the browser.</li>
                <li>
                  If the browser asks about <b>nearby devices</b> or the <b>local network</b>, tap Allow: that's how it reaches the Mac. If you denied it before, open the link in Chrome.
                </li>
                <li>
                  To make it an app: <b>Share › Add to Home Screen</b> (iPhone) or <b>⋮ › Add to Home screen</b>{' '}
                  (Android).
                </li>
                <li>Keep the phone from auto-locking while you play.</li>
                <li>
                  Nothing opens? The phone may be on 4G or a guest Wi-Fi, or the network keeps devices apart: use <b>ANYWHERE</b>, above.
                </li>
                {byName && (
                  <li>
                    This link uses the Mac's name, so it keeps working when the router gives the Mac a new address. If
                    the phone can't open it, tap <b>BY NUMBER</b> and scan again.
                  </li>
                )}
              </ol>
              <div className="ph-url">
                <code>{url}</code>
                {r.urls.length > 1 && (
                  <button
                    className="ap2-btn"
                    onClick={() => setWhich((which + 1) % r.urls.length)}
                    title={byName ? "The Mac's number on this network (changes if the router gives it a new one)" : "The Mac's name (stays the same)"}
                  >
                    <Tag icon="link">{byName ? 'BY NUMBER' : nextByName ? 'BY NAME' : 'OTHER ADDRESS'}</Tag>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <p className="ph-note">This computer isn't on any network. Connect to Wi-Fi.</p>
          )}
        </section>
      )}

      <section className="mx-sec ap2-unit" aria-label="Security">
        <header className="ap2-head">
          <b>Security</b>
        </header>
        <p className="ph-note">
          Only someone with the code inside the QR code gets in, on the Wi-Fi or from anywhere. If someone has the link and shouldn't, change the code: connected phones drop out and need to scan the QR again. The first time, macOS may ask whether RiddimX can accept connections: answer Allow.
        </p>
        <div className="ap2-body">
          <button className="ap2-btn" onClick={() => void remote.renew()} disabled={r.busy}>
            <Tag icon="dice">NEW CODE</Tag>
          </button>
        </div>
      </section>
    </div>
  )
}

/** The same controller from 4G or another network, through a tunnel (no account, nothing to set up). */
function TunnelBody() {
  const r = useStore(remote)
  const qr = useMemo(() => (r.linkUrl ? qrPath(r.linkUrl) : null), [r.linkUrl])
  if (r.link === 'ready' && qr)
    return (
      <div className="ph-pair">
        <svg className="ph-qr" viewBox={'0 0 ' + qr.n + ' ' + qr.n} role="img" aria-label="QR code of the address from anywhere">
          <rect width={qr.n} height={qr.n} fill="#fff" />
          <path d={qr.d} fill="#000" />
        </svg>
        <ol className="ph-steps">
          {r.linkTested === false && <li>The link is connected, but this network could not open it to test it. Use the phone on 4G, not on this Wi-Fi.</li>}
          <li>Point the phone's camera at the QR code and tap the link. It works on 4G and on any Wi-Fi.</li>
          {/ngrok/.test(r.linkUrl ?? '') && (
            <li>
              The first time, a page from ngrok shows up: tap <b>Visit Site</b>.
            </li>
          )}
          <li>Each tap takes a little longer than on the Wi-Fi link: fine for pads and faders.</li>
          <li>The computer needs internet. If it drops, use <b>WI-FI</b>. The phone as a MIC still needs the same Wi-Fi.</li>
          <li>This link is new every time: scan again after you close it or turn Phone off.</li>
          <li>Whoever has the link controls your app: don't share it. CLOSE LINK ends it.</li>
        </ol>
        <div className="ph-url">
          <code>{r.linkUrl}</code>
          <button className="ap2-btn" onClick={() => void remote.anywhere(false)} title="Phones on this link are disconnected. The Wi-Fi link stays">
            <Tag icon="close">CLOSE LINK</Tag>
          </button>
        </div>
      </div>
    )
  return (
    <div className="ap2-body">
      <span className="ap2-info">
        {r.link === 'opening'
          ? 'Opening the link and testing it… (the first time it can take a minute)'
          : r.link === 'failed'
            ? "The link didn't open: " + (r.linkError || 'no answer') + (/pause/.test(r.linkError ?? '') ? '.' : '. An antivirus, a firewall or this network may be blocking it.')
            : 'Closed'}
      </span>
      {r.link !== 'opening' && (
        <button className="ap2-btn" onClick={() => void remote.anywhere(true)}>
          <Tag icon={r.link === 'failed' ? 'reset' : 'globe'}>{r.link === 'failed' ? 'TRY AGAIN' : 'OPEN LINK'}</Tag>
        </button>
      )}
    </div>
  )
}

/** The same controller from 4G or another network, through the RiddimX server. */
function AnywhereBody() {
  const pr = useStore(phoneRelay)
  const qr = useMemo(() => (pr.url ? qrPath(pr.url) : null), [pr.url])
  return (
    <>
      {pr.state === 'on' && pr.url ? (
        <div className="ph-pair">
          {qr && (
            <svg className="ph-qr" viewBox={'0 0 ' + qr.n + ' ' + qr.n} role="img" aria-label="QR code of the address from anywhere">
              <rect width={qr.n} height={qr.n} fill="#fff" />
              <path d={qr.d} fill="#000" />
            </svg>
          )}
          <ol className="ph-steps">
            <li>Scan this one when the phone is not on the Mac's Wi-Fi (or always: it works on both).</li>
            <li>Each tap takes a little longer than on the Wi-Fi (it goes through the server), fine for pads and faders.</li>
            <li>USE THIS PHONE AS MIC works from here too, with no extra step.</li>
          </ol>
          <div className="ph-url">
            <code>{pr.url}</code>
          </div>
        </div>
      ) : (
        <div className="ap2-body">
          <span className="ap2-info">
            {pr.state === 'connecting'
              ? 'Connecting to the server…'
              : pr.state === 'none'
                ? relayEditable
                  ? 'This app has no RiddimX server yet (set it in the LIVE panel, with the Go Live extension: LIVE, then click LIVE again).'
                  : 'Not available in this version: use the Wi-Fi link.'
                : pr.state === 'error'
                  ? "Couldn't reach the server: " + pr.error
                  : 'Off'}
          </span>
          {(pr.state === 'error' || pr.state === 'none') && (
            <button className="ap2-btn" onClick={() => phoneRelay.retry()}>
              <Tag icon="sync">TRY AGAIN</Tag>
            </button>
          )}
        </div>
      )}
    </>
  )
}
