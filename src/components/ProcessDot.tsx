import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { JobState, TrackProcessing } from '../processing'

const WORD: Record<JobState, string> = { queued: 'In queue', processing: 'Processing', done: 'Ready', error: 'Failed' }

/** The one state the circle shows: a failure first, then work running, then work waiting. */
export function overallState(s: TrackProcessing): JobState {
  const all = [s.bpm, s.key, s.stems, s.vox]
  return (['error', 'processing', 'queued'] as const).find((state) => all.includes(state)) ?? 'done'
}

interface Spot {
  host: Element
  left: number
  top: number
  right: boolean // opens to the right of the circle
}

/**
 * The small circle that says where a track is in the background work: green = ready, spinning yellow =
 * processing, hollow grey = in the queue, red = failed. The detail (BPM, key, stems, backing vocals) is on hover only.
 */
export function ProcessDot({ status }: { status: TrackProcessing }) {
  const [spot, setSpot] = useState<Spot | null>(null)
  const state = overallState(status)
  const rows: [string, JobState, string][] = (
    [
      ['BPM', status.bpm],
      ['Key', status.key],
      ['Stems', status.stems],
      ['Backing', status.vox],
    ] as const
  ).map(([name, job]) => {
    const progress = job !== 'processing' ? undefined : name === 'Stems' ? status.stemsProgress : name === 'Backing' ? status.voxProgress : undefined
    return [name, job, WORD[job] + (progress === undefined ? '' : ' ' + Math.round(progress * 100) + '%')]
  })

  // The tip lives in the app itself, so a scrolling list never clips it. In a browser the app is zoomed
  // as a whole: screen points are turned into the app's own coordinates.
  const show = (el: HTMLElement) => {
    const host = document.querySelector('.app') ?? document.body
    const scale = Number(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale')) || 1
    const at = el.getBoundingClientRect()
    const base = host.getBoundingClientRect()
    const height = host.clientHeight
    const right = (at.left - base.left) / scale < 250 // the tip's widest, and a margin
    setSpot({
      host,
      right,
      left: ((right ? at.right : at.left) - base.left) / scale + (right ? 8 : -8),
      top: Math.max(60, Math.min(height - 60, (at.top + at.height / 2 - base.top) / scale)),
    })
  }

  return (
    <span
      className="proc"
      role="img"
      aria-label={rows.map(([name, , text]) => name + ': ' + text).join(', ')}
      onMouseEnter={(e) => show(e.currentTarget)}
      onMouseLeave={() => setSpot(null)}
    >
      <i className={'proc-dot ' + state} />
      {spot &&
        createPortal(
          <div className={'proc-tip' + (spot.right ? ' right' : '')} role="tooltip" style={{ left: spot.left, top: spot.top }}>
            {rows.map(([name, job, text]) => (
              <p key={name}>
                <i className={'proc-dot ' + job} />
                <b>{name}</b>
                <span>{text}</span>
              </p>
            ))}
            {status.error && <small>{status.error}</small>}
          </div>,
          spot.host,
        )}
    </span>
  )
}
