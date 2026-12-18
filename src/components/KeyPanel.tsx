import { useRef, useState } from 'react'
import type { Deck } from '../engine/deck'
import { useStore } from '../store'
import { camelot, harmonic, transpose } from '../engine/key'
import { EnginePanel } from './EnginePanel'
import { Tag } from './icons'

const st = (n: number) => (n === 0 ? '0 st' : `${n > 0 ? '+' : ''}${n} st`)
const SEMIS = Array.from({ length: 13 }, (_, i) => i - 6)

/** The 24 keys by Camelot code ("8A" → "Am"). */
const BY_CODE: Record<string, string> = Object.fromEntries(
  Array.from({ length: 12 }, (_, i) => transpose('C', i)!).flatMap((k) => [
    [camelot(k)!, k],
    [camelot(k + 'm')!, k + 'm'],
  ]),
)

/** Semitones from `from` up or down to `to` (same mode), the short way: -5..6. Null if not reachable. */
function semisBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null
  for (let d = -5; d <= 6; d++) if (transpose(from, d) === to) return d
  return null
}

/** `code` in the mode of `key`: the same number on the wheel (relative major / minor share their notes). */
function sameMode(key: string, code: string): string {
  return BY_CODE[parseInt(code) + (key.endsWith('m') ? 'A' : 'B')]
}

type Target = 'track' | 'vox'

/** How well a key sits against the other deck's, by the Camelot wheel: the classic DJ moves. */
interface Move {
  rank: 'best' | 'good'
  label: string
  hint: string
}
function mixMoves(otherCode: string | null): Map<string, Move> {
  const out = new Map<string, Move>()
  if (!otherCode) return out
  const n = parseInt(otherCode),
    l = otherCode.slice(-1),
    flip = l === 'A' ? 'B' : 'A'
  const at = (k: number) => ((((n + k - 1) % 12) + 12) % 12) + 1
  const put = (code: string, rank: Move['rank'], label: string, hint: string) => !out.has(code) && out.set(code, { rank, label, hint })
  put(n + l, 'best', 'SAME KEY', 'The same key: always mixes')
  put(at(1) + l, 'best', '+1 UP', 'One step clockwise: lifts the energy a little')
  put(at(-1) + l, 'best', '−1 DOWN', 'One step back: calms it a little')
  put(n + flip, 'best', 'RELATIVE', 'Relative major / minor: the same notes, another mood')
  put(at(2) + l, 'good', '+2 BOOST', 'Two steps clockwise: an energy boost')
  put(at(7) + l, 'good', '+1 ST LIFT', 'A semitone up: the classic key change')
  put((l === 'A' ? at(1) : at(-1)) + flip, 'good', 'DIAGONAL', 'Diagonal on the wheel: works for a short blend')
  return out
}

/** −6 … +6 in thirteen cells: click one, or drag along. */
function Ruler({ value, onChange, disabled, label }: { value: number; onChange: (v: number) => void; disabled: boolean; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const at = (x: number) => {
    const r = box.current!.getBoundingClientRect()
    return SEMIS[Math.max(0, Math.min(12, Math.floor(((x - r.left) / r.width) * 13)))]
  }
  return (
    <div
      ref={box}
      className={'kyp-ruler' + (disabled ? ' off' : '')}
      role="slider"
      aria-label={label}
      aria-valuemin={-6}
      aria-valuemax={6}
      aria-valuenow={value}
      aria-valuetext={st(value)}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (disabled) return
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') (e.preventDefault(), onChange(Math.max(-6, value - 1)))
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') (e.preventDefault(), onChange(Math.min(6, value + 1)))
        if (e.key === '0' || e.key === 'Backspace') onChange(0)
      }}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const v = at(e.clientX)
        if (v !== value) onChange(v)
      }}
      onPointerMove={(e) => {
        if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return
        const v = at(e.clientX)
        if (v !== value) onChange(v)
      }}
      onDoubleClick={() => !disabled && onChange(0)}
    >
      {SEMIS.map((n) => {
        const lit = value !== 0 && (value > 0 ? n > 0 && n <= value : n < 0 && n >= value)
        return (
          <span key={n} className={'kyp-cell' + (n === 0 ? ' zero' : '') + (lit ? ' lit' : '') + (n === value ? ' at' : '')}>
            {n === 0 ? '0' : n % 2 === 0 ? (n > 0 ? '+' + n : n) : ''}
          </span>
        )
      })}
    </div>
  )
}

/**
 * The Camelot wheel: the track's key (ring), the key heard (deck colour), the voice (gold) and the other
 * deck (its colour, small); keys that mix with the other deck are lit. A click moves the track or the
 * voice to that number.
 */
function Wheel({
  track,
  heard,
  voice,
  other,
  otherSide,
  side,
  onPick,
  disabled,
  moves,
}: {
  track: string | null
  heard: string | null
  voice: string | null
  other: string | null
  otherSide: 'a' | 'b'
  side: 'a' | 'b'
  onPick: (code: string) => void
  disabled: boolean
  moves: Map<string, Move>
}) {
  const R = 98,
    MID = 67,
    IN = 36,
    C = 100,
    GAP = 1.6 // space between the cells, in wheel units
  const pt = (r: number, a: number) => [C + r * Math.sin(a), C - r * Math.cos(a)]
  const sector = (r0: number, r1: number, n: number) => {
    // the same gap all along both edges: the angle it takes shrinks as the radius grows
    const ra = r0 + GAP,
      rb = r1 - GAP
    const edge = (r: number) => GAP / r
    const a = ((n - 12) * Math.PI) / 6,
      h = Math.PI / 12
    const [x0, y0] = pt(rb, a - h + edge(rb)),
      [x1, y1] = pt(rb, a + h - edge(rb)),
      [x2, y2] = pt(ra, a + h - edge(ra)),
      [x3, y3] = pt(ra, a - h + edge(ra))
    return `M${x0} ${y0}A${rb} ${rb} 0 0 1 ${x1} ${y1}L${x2} ${y2}A${ra} ${ra} 0 0 0 ${x3} ${y3}Z`
  }
  const codes = { track: camelot(track), heard: camelot(heard), voice: camelot(voice), other: camelot(other) }
  return (
    <svg className={'kyp-wheel' + (disabled ? ' off' : '')} viewBox="0 0 200 200" role="group" aria-label="Camelot wheel">
      {Array.from({ length: 12 }, (_, i) => i + 1).flatMap((n) =>
        (['B', 'A'] as const).map((l) => {
          const code = n + l
          const key = BY_CODE[code]
          const [r0, r1] = l === 'B' ? [MID, R] : [IN, MID]
          const [tx, ty] = pt((r0 + r1) / 2, ((n - 12) * Math.PI) / 6)
          const cls = [
            'kyp-sec',
            code === codes.heard ? 'heard ' + side : '',
            code === codes.track ? 'track' : '',
            code === codes.voice && codes.voice !== codes.heard ? 'voice' : '',
            moves.get(code)?.rank === 'best' ? 'best ' + otherSide : moves.has(code) ? 'good' : '',
          ].join(' ')
          return (
            <g
              key={code}
              className={cls}
              onClick={() => !disabled && onPick(code)}
              role="button"
              aria-label={`${code} · ${key}`}
            >
              <title>{`${code} · ${key}${code === codes.track ? ' (track)' : ''}${moves.has(code) ? ` · ${moves.get(code)!.label}: ${moves.get(code)!.hint}` : ''}`}</title>
              <path d={sector(r0, r1, n)} />
              <text x={tx} y={ty - 3}>
                {code}
              </text>
              <text className="kyp-name" x={tx} y={ty + 8}>
                {key}
              </text>
            </g>
          )
        }),
      )}
      {codes.other &&
        (() => {
          const n = parseInt(codes.other),
            l = codes.other.slice(-1)
          const [x, y] = pt(l === 'B' ? R + 0.5 : IN - 0.5, ((n - 12) * Math.PI) / 6)
          return <circle className={'kyp-other ' + otherSide} cx={x} cy={y} r={4} />
        })()}
      <text className="kyp-hub" x={C} y={C - 2}>
        {codes.heard ?? '—'}
      </text>
      <text className="kyp-hub small" x={C} y={C + 10}>
        {heard ?? 'no key'}
      </text>
    </svg>
  )
}

/**
 * KEY of one deck: key lock (the pitch fader keeps the key), KEY SHIFT (the key up or down without
 * changing the tempo) and VOX (the vocal stem alone in another key). The wheel shows where the deck
 * sits against the other one, and a click takes it there.
 */
export function KeyPanel({ anchor, deck, other, onClose }: { anchor: HTMLElement | null; deck: Deck; other: Deck; onClose: () => void }) {
  const s = useStore(deck)
  const o = useStore(other)
  const [target, setTarget] = useState<Target>('track')
  const local = s.kind === 'local'
  const stems = local && s.aiStems === 'ready'
  const heard = deck.heardKey
  const voice = stems ? transpose(heard, s.voxShift) : null
  const otherKey = o.kind !== 'none' ? other.heardKey : null
  const fader = deck.keyShift - s.transpose // what the pitch fader adds (0 under key lock)
  const side = deck.name === 'B' ? 'b' : 'a'
  const otherSide = side === 'a' ? 'b' : 'a'
  const changed = s.transpose !== 0 || s.voxShift !== 0
  const aim: Target = target === 'vox' && stems ? 'vox' : 'track'

  const pick = (code: string) => {
    if (!s.key) return
    if (aim === 'vox') {
      const d = semisBetween(heard, sameMode(heard!, code))
      if (d !== null) deck.setVoxShift(d)
    } else {
      const d = semisBetween(s.key, sameMode(s.key, code))
      if (d !== null) deck.setTranspose(Math.max(-6, Math.min(6, ((((d - fader) % 12) + 18) % 12) - 6)))
    }
  }

  // MATCH: the smallest KEY SHIFT that makes the deck mix with the other one (the voice with VOX).
  const match = (() => {
    if (!s.key || !otherKey) return null
    const base = aim === 'vox' ? heard : transpose(s.key, fader)
    let best: number | null = null
    for (let d = -6; d <= 6; d++) if (harmonic(transpose(base, d), otherKey) && (best === null || Math.abs(d) < Math.abs(best))) best = d
    return best
  })()
  const doMatch = () => match !== null && (aim === 'vox' ? deck.setVoxShift(match) : deck.setTranspose(match))
  const matched = !!otherKey && harmonic(aim === 'vox' ? voice : heard, otherKey)

  // Suggestions: the keys the deck (or the voice) can reach that sit well on the other deck, best first.
  const moves = mixMoves(camelot(otherKey))
  const base = aim === 'vox' ? heard : s.key // what the shift counts from
  const letter = base?.endsWith('m') ? 'A' : 'B'
  const tips = base
    ? [...moves]
        .filter(([code]) => code.endsWith(letter))
        .map(([code, m]) => {
          const key = BY_CODE[code]
          const d = semisBetween(base, key) ?? 0
          return { code, key, m, value: aim === 'vox' ? d : ((((d - fader) % 12) + 18) % 12) - 6 }
        })
        .sort((a, b) => (a.m.rank === b.m.rank ? 0 : a.m.rank === 'best' ? -1 : 1) || Math.abs(a.value) - Math.abs(b.value))
    : []
  const nowCode = camelot(aim === 'vox' ? voice : heard)
  const apply = (v: number) => (aim === 'vox' ? deck.setVoxShift(v) : deck.setTranspose(v))

  return (
    <EnginePanel
      anchor={anchor}
      title={'KEY · DECK ' + deck.name}
      tag={<span className="engine-tag">{s.key ? `track ${s.key} · ${camelot(s.key)}` : 'key not known'}</span>}
      onClose={onClose}
      width={600}
      id={'deck_key_' + deck.name}
    >
      <div className="kyp">
        <Wheel track={s.key} heard={heard} voice={voice} other={otherKey} side={side} otherSide={otherSide} onPick={pick} disabled={!local || !s.key} moves={moves} />
        <div className="kyp-side">
          <div className="kyp-now">
            <div className={'kyp-big ' + side}>
              <small>HEARD</small>
              <b>{heard ? `${heard}` : '—'}</b>
              <em>{camelot(heard) ?? ''}</em>
            </div>
            {stems && (
              <div className={'kyp-big vox' + (s.voxShift ? ' on' : '')}>
                <small>VOICE</small>
                <b>{voice ?? '—'}</b>
                <em>{camelot(voice) ?? ''}</em>
              </div>
            )}
            <div className={'kyp-big ' + otherSide + (otherKey ? '' : ' none')}>
              <small>DECK {other.name}</small>
              <b>{otherKey ?? '—'}</b>
              <em>{otherKey ? (matched ? 'MIXES' : camelot(otherKey)) : ''}</em>
            </div>
          </div>

          {otherKey && tips.length > 0 && (
            <div className="kyp-tips">
              <span className="kyp-cap">
                MIX WITH {other.name} · {aim === 'vox' ? 'VOICE' : 'TRACK'}
              </span>
              <div className="kyp-chips">
                {tips.map((t) => (
                  <button
                    key={t.code}
                    className={'kyp-chip ' + t.m.rank + ' ' + otherSide + (nowCode === t.code ? ' on' : '')}
                    aria-pressed={nowCode === t.code}
                    disabled={!local || (aim === 'vox' && !stems)}
                    onClick={() => apply(t.value)}
                    title={`${t.m.hint}. ${aim === 'vox' ? 'VOX' : 'KEY SHIFT'} ${st(t.value)}`}
                  >
                    <b>
                      {t.code} <i>{t.key}</i>
                    </b>
                    <small>
                      {t.m.label} · {st(t.value)}
                    </small>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="kyp-row">
            <span className="kyp-cap">KEY LOCK</span>
            <button
              className={'grv-key kyp-lock' + (s.keyLock && local ? ' on' : '')}
              aria-pressed={s.keyLock && local}
              disabled={!deck.canKeyLock}
              onClick={() => deck.toggleKeyLock()}
              title="On: the pitch fader changes the tempo only. Off: it changes the key too"
            >
              <Tag icon="lock">{s.keyLock && local ? 'ON' : 'OFF'}</Tag>
            </button>
            <small>{s.keyLock || !local ? 'Pitch fader: tempo only' : `Pitch fader: tempo and key${fader ? ` (${st(fader)})` : ''}`}</small>
          </div>

          <div className="kyp-line">
            <div className="kyp-head">
              <span className="kyp-cap">KEY SHIFT</span>
              <span className={'kyp-val' + (s.transpose ? ' on' : '')}>{st(s.transpose)}</span>
            </div>
            <Ruler value={s.transpose} onChange={(v) => deck.setTranspose(v)} disabled={!local} label="KEY SHIFT of the whole track" />
          </div>

          <div className="kyp-line">
            <div className="kyp-head">
              <span className="kyp-cap">VOX</span>
              <span className={'kyp-val' + (s.voxShift ? ' on' : '')}>{stems ? st(s.voxShift) : local ? 'needs AI stems' : 'files only'}</span>
            </div>
            <Ruler value={s.voxShift} onChange={(v) => deck.setVoxShift(v)} disabled={!stems} label="VOX: key of the vocal stem" />
          </div>

          <div className="kyp-foot">
            <span className="kyp-cap">WHEEL</span>
            <div className="cp-seg kyp-target" role="radiogroup" aria-label="What a click on the wheel moves">
              {(['track', 'vox'] as const).map((t) => (
                <button
                  key={t}
                  role="radio"
                  aria-checked={aim === t}
                  className={aim === t ? 'on' : ''}
                  disabled={t === 'vox' && !stems}
                  onClick={() => setTarget(t)}
                  title={t === 'track' ? 'A click on the wheel moves the whole track (KEY SHIFT)' : 'A click on the wheel moves the voice only (VOX)'}
                >
                  <Tag icon={t === 'track' ? 'disc' : 'mic'}>{t === 'track' ? 'TRACK' : 'VOX'}</Tag>
                </button>
              ))}
            </div>
            <button
              className="grv-key"
              disabled={match === null || (aim === 'vox' ? s.voxShift === match : s.transpose === match)}
              onClick={doMatch}
              title={
                otherKey
                  ? match === null
                    ? `No shift up to 6 semitones mixes with deck ${other.name}`
                    : `${aim === 'vox' ? 'VOX' : 'KEY SHIFT'} ${st(match)}: mixes with deck ${other.name} (${otherKey})`
                  : `Load a track with a key on deck ${other.name}`
              }
            >
              <Tag icon="target">MATCH {other.name}</Tag>
            </button>
            <button className="grv-key" disabled={!changed} onClick={() => (deck.setTranspose(0), deck.setVoxShift(0))} title="KEY SHIFT and VOX back to 0">
              <Tag icon="reset">RESET</Tag>
            </button>
          </div>
        </div>
      </div>
    </EnginePanel>
  )
}
