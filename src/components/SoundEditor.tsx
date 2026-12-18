import { useEffect, useRef, useState, type ReactNode } from 'react'
import { clamp } from '../store'
import { DragField, typedNumber } from './DragField'
import { Tag } from './icons'

/** The shortest a cut sound can be, in seconds (the sampler's own limit). */
const MIN_LENGTH = 0.05

/** 65.4 → "1:05.40" */
export const stamp = (s: number) => {
  const cs = Math.round(Math.max(0, s) * 100)
  return Math.floor(cs / 6000) + ':' + ((cs % 6000) / 100).toFixed(2).padStart(5, '0')
}

/** "1:05.4" or "65.4" → seconds */
function typedTime(typed: string): number | null {
  const [a, b] = typed.trim().split(':')
  if (b === undefined) return typedNumber(a)
  const minutes = typedNumber(a)
  const seconds = typedNumber(b)
  return minutes === null || seconds === null ? null : minutes * 60 + seconds
}

type Trim = [start: number, end: number]

/** The waveform of a sound, with a handle at the start and one at the end of what plays. */
function EditWave({
  buffer,
  start,
  end,
  onTrim,
  position,
}: {
  buffer: AudioBuffer
  start: number
  end: number
  onTrim: (start: number, end: number) => void
  position?: () => number | null
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLElement>(null)
  const grab = useRef<0 | 1 | null>(null)
  const [draft, setDraft] = useState<Trim | null>(null) // while a handle is held: kept on release
  const [size, setSize] = useState(0) // bumps when the box changes, to draw again
  const length = buffer.duration
  const [a, b] = draft ?? [start, end]

  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setSize(Math.round(e.contentRect.width * 1000 + e.contentRect.height)))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    const c = canvas.current!
    const w = (c.width = Math.max(1, Math.round(c.clientWidth * devicePixelRatio)))
    const h = (c.height = Math.max(1, Math.round(c.clientHeight * devicePixelRatio)))
    const g = c.getContext('2d')!
    g.clearRect(0, 0, w, h)
    const d = buffer.getChannelData(0)
    const step = d.length / w
    const heights = new Float32Array(w)
    let top = 0
    for (let x = 0; x < w; x++) {
      for (let i = Math.floor(x * step); i < (x + 1) * step && i < d.length; i++) heights[x] = Math.max(heights[x], Math.abs(d[i]))
      top = Math.max(top, heights[x])
    }
    for (let x = 0; x < w; x++) {
      const bar = Math.max(1, (top > 0 ? heights[x] / top : 0) * h * 0.94)
      const t = (x / w) * length
      g.fillStyle = t >= a && t <= b ? '#4fc26a' : '#3d3a31'
      g.fillRect(x, (h - bar) / 2, 1, bar)
    }
  }, [buffer, a, b, length, size])

  // The playhead, moved without drawing the wave again.
  useEffect(() => {
    if (!position) return
    let raf = 0
    const follow = () => {
      raf = requestAnimationFrame(follow)
      const at = position()
      const line = head.current
      if (!line) return
      line.hidden = at === null
      if (at !== null) line.style.left = (at / length) * 100 + '%'
    }
    follow()
    return () => cancelAnimationFrame(raf)
  }, [position, length])

  const at = (clientX: number) => {
    const r = box.current!.getBoundingClientRect()
    return clamp((clientX - r.left) / r.width, 0, 1) * length
  }
  const dragged = (clientX: number, from: Trim): Trim => {
    const t = at(clientX)
    return grab.current === 0 ? [clamp(t, 0, Math.max(0, from[1] - MIN_LENGTH)), from[1]] : [from[0], clamp(t, Math.min(length, from[0] + MIN_LENGTH), length)]
  }
  const left = (a / length) * 100
  const right = (b / length) * 100

  return (
    <div
      ref={box}
      className="sed-wave"
      title="Drag the handles to set where the sound starts and ends. Double-click: the whole sound"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const t = at(e.clientX)
        grab.current = Math.abs(t - a) <= Math.abs(t - b) ? 0 : 1
        e.currentTarget.setPointerCapture(e.pointerId)
        setDraft(dragged(e.clientX, [a, b]))
      }}
      onPointerMove={(e) => grab.current !== null && e.currentTarget.hasPointerCapture(e.pointerId) && setDraft(dragged(e.clientX, [a, b]))}
      onPointerUp={(e) => {
        if (grab.current === null) return
        const [from, to] = dragged(e.clientX, [a, b])
        grab.current = null
        setDraft(null)
        onTrim(from, to)
      }}
      onPointerCancel={() => {
        grab.current = null
        setDraft(null)
      }}
      onDoubleClick={() => onTrim(0, length)}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <div className={'sed-area' + (right - left < 22 ? ' narrow' : '')} style={{ left: left + '%', width: right - left + '%' }} aria-hidden="true">
        <i className="sed-tag">{stamp(a)}</i>
        <i className="sed-tag end">{stamp(b)}</i>
      </div>
      {position && <i ref={head} className="sed-head" hidden aria-hidden="true" />}
    </div>
  )
}

/**
 * The sound editor of the Sampler and of Drops: the waveform with what plays marked on it, START, END,
 * LENGTH and GAIN, and PLAY, NORMALIZE and WHOLE SOUND. Cutting never changes the sound itself.
 */
export function SoundEditor({
  buffer,
  start,
  end,
  onTrim,
  position,
  gain,
  playing,
  onPlay,
  playTitle,
  normalize,
  onNormalize,
  waiting,
  extra,
  children,
}: {
  buffer: AudioBuffer | null
  start: number
  end: number
  onTrim: (start: number, end: number) => void
  position?: () => number | null
  gain: ReactNode // the GAIN field
  playing: boolean
  onPlay: () => void
  playTitle: string
  normalize: boolean
  onNormalize: (on: boolean) => void
  waiting: ReactNode // said where the waveform goes, while there is no sound
  extra?: ReactNode // a row between START … GAIN and the keys
  children?: ReactNode // keys at the end of the row
}) {
  const length = buffer?.duration ?? 0
  const whole = !buffer || (start <= 0 && end >= length)
  const time = (which: 0 | 1) => (
    <DragField
      onRelease
      className="sed-field"
      value={which === 0 ? start : end}
      min={which === 0 ? 0 : Math.min(length, start + MIN_LENGTH)}
      max={which === 0 ? Math.max(0, end - MIN_LENGTH) : length}
      step={0.01}
      format={stamp}
      parse={typedTime}
      onChange={(v) => (which === 0 ? onTrim(v, end) : onTrim(start, v))}
      label={which === 0 ? 'Start' : 'End'}
      title={(which === 0 ? 'Where the sound starts' : 'Where the sound ends') + '. Drag up or down, or click and type'}
    />
  )
  return (
    <div className="sed">
      {buffer ? <EditWave buffer={buffer} start={start} end={end} onTrim={onTrim} position={position} /> : <div className="sed-wave vacant">{waiting}</div>}
      <div className="sed-nums">
        <label>
          <span>START</span>
          {buffer ? time(0) : <output>—</output>}
        </label>
        <label>
          <span>END</span>
          {buffer ? time(1) : <output>—</output>}
        </label>
        <label>
          <span>LENGTH</span>
          <output>{buffer ? stamp(end - start) : '—'}</output>
        </label>
        <label>
          <span>GAIN</span>
          {buffer ? gain : <output>—</output>}
        </label>
      </div>
      {extra}
      <div className="sed-acts">
        <button className="sed-key sed-play" disabled={!buffer} onClick={onPlay} title={playTitle}>
          <Tag icon={playing ? 'stop' : 'play'}>{playing ? 'STOP' : 'PLAY'}</Tag>
        </button>
        <button
          aria-label="Normalize"
          className={'sed-key' + (normalize ? ' on' : '')}
          aria-pressed={normalize}
          disabled={!buffer}
          onClick={() => onNormalize(!normalize)}
          title="NORMALIZE: what plays is brought to the level of the other sounds. Off: as loud as the sound itself"
        >
          <Tag icon="normalize">NORM</Tag>
        </button>
        <button className="sed-key" disabled={whole} onClick={() => onTrim(0, length)} title="WHOLE SOUND: the start and end go back to the ends of the sound">
          <Tag icon="whole">WHOLE</Tag>
        </button>
        <span className="sed-fill" />
        {children}
      </div>
    </div>
  )
}
