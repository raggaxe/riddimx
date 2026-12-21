import { useId, useRef, type ReactNode } from 'react'
import { Icon, type IconName } from '../components/icons'

/*
 * RiddimX base components. Every value comes from src/ui/tokens.css; the styles are in src/ui/ui.css
 * under .ui-* so they never collide with the page rules in styles.css. New screens build from these;
 * old screens move over one at a time.
 */

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export type KeySize = 's' | 'm' | 'l'

interface KeyProps {
  children?: ReactNode
  /** Second line under the label (a value, a hint). */
  sub?: ReactNode
  icon?: IconName
  size?: KeySize
  /** Function on or option picked: dark key with accent ring and ink. */
  on?: boolean
  /** Red, for FIRE and live-danger keys only. */
  fire?: boolean
  /** Deck colour for keys that belong to one deck. */
  deck?: 'a' | 'b'
  /** Grow to fill the row. */
  wide?: boolean
  disabled?: boolean
  title?: string
  onClick?: () => void
  'aria-label'?: string
}

/** The one key. Rounded 6px, press scales to 0.96, hover only on real pointers. */
export function Key({ children, sub, icon, size = 'm', on, fire, deck, wide, disabled, title, onClick, ...aria }: KeyProps) {
  return (
    <button
      type="button"
      className={cx('ui-key', `ui-key-${size}`, on && 'on', fire && 'fire', deck && `deck-${deck}`, wide && 'wide', !children && icon && 'icon-only')}
      aria-pressed={on === undefined ? undefined : on}
      disabled={disabled}
      title={title ?? (typeof children === 'string' ? children : undefined)}
      onClick={onClick}
      {...aria}
    >
      {icon && <Icon name={icon} size={size === 's' ? 11 : 13} />}
      {(children || sub) && (
        <span className="ui-key-text">
          {children && <span className="ui-key-label">{children}</span>}
          {sub && <small>{sub}</small>}
        </span>
      )}
    </button>
  )
}

export interface TabItem<T extends string> {
  id: T
  label: string
  icon?: IconName
  /** Small count or state after the label. */
  badge?: ReactNode
  disabled?: boolean
}

interface TabsProps<T extends string> {
  items: TabItem<T>[]
  value: T
  onChange(id: T): void
  label: string
}

/** Arrow keys move between tabs (roving focus), as a tablist should. */
function useRoving<T extends string>(items: TabItem<T>[], value: T, onChange: (id: T) => void) {
  const ref = useRef<HTMLDivElement>(null)
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const live = items.filter((t) => !t.disabled)
    const i = live.findIndex((t) => t.id === value)
    const next = live[(i + step + live.length) % live.length]
    onChange(next.id)
    ref.current?.querySelector<HTMLButtonElement>(`[data-id="${next.id}"]`)?.focus()
  }
  return { ref, onKeyDown }
}

function TabRow<T extends string>({ items, value, onChange, label, kind }: TabsProps<T> & { kind: 'nav' | 'sub' }) {
  const { ref, onKeyDown } = useRoving(items, value, onChange)
  return (
    <div className={`ui-${kind}tabs`} role="tablist" aria-label={label} ref={ref} onKeyDown={onKeyDown}>
      {items.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          data-id={t.id}
          aria-selected={t.id === value}
          tabIndex={t.id === value ? 0 : -1}
          disabled={t.disabled}
          title={t.label}
          className={cx(t.id === value && 'now')}
          onClick={() => onChange(t.id)}
        >
          {t.icon && <Icon name={t.icon} size={kind === 'nav' ? 13 : 11} />}
          <span className="ui-tab-label">{t.label}</span>
          {t.badge !== undefined && <i className="ui-badge">{t.badge}</i>}
        </button>
      ))}
    </div>
  )
}

/** Page navigation: where you are. The only solid-accent control in the app. */
export function NavTabs<T extends string>(p: TabsProps<T>) {
  return <TabRow {...p} kind="nav" />
}

/** Views inside a page or panel: the on-state look, never solid. */
export function SubTabs<T extends string>(p: TabsProps<T>) {
  return <TabRow {...p} kind="sub" />
}

/** Pick one of a few values (ONE MIX / EACH STEM). */
export function Segment<T extends string>({ items, value, onChange, label }: TabsProps<T>) {
  return (
    <div className="ui-seg" role="radiogroup" aria-label={label}>
      {items.map((t) => (
        <button
          key={t.id}
          type="button"
          role="radio"
          aria-checked={t.id === value}
          disabled={t.disabled}
          title={t.label}
          className={cx(t.id === value && 'on')}
          onClick={() => onChange(t.id)}
        >
          {t.icon && <Icon name={t.icon} size={11} />}
          <span className="ui-tab-label">{t.label}</span>
        </button>
      ))}
    </div>
  )
}

/** A group of controls with a caps title. Square, no frame (frames only in the mixer centre). */
export function Section({ title, tools, children }: { title: string; tools?: ReactNode; children: ReactNode }) {
  return (
    <section className="ui-section">
      <header>
        <h4 title={title}>{title}</h4>
        {tools && <div className="ui-section-tools">{tools}</div>}
      </header>
      <div className="ui-section-body">{children}</div>
    </section>
  )
}

/** Framed panel, for the mixer centre only. */
export function Panel({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="ui-panel">
      {title && <div className="ui-panel-title">{title}</div>}
      {children}
    </div>
  )
}

/** Label + input. The label is always visible (no placeholder-only fields). */
export function Field({ label, value, onChange, placeholder, maxLength, hint }: { label: string; value: string; onChange(v: string): void; placeholder?: string; maxLength?: number; hint?: string }) {
  const id = useId()
  return (
    <label className="ui-field" htmlFor={id}>
      <span className="ui-field-label">{label}</span>
      <input id={id} value={value} placeholder={placeholder} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      {hint && <small>{hint}</small>}
    </label>
  )
}

/** Vertical level, 0..1. Clip lights the edge red. */
export function Meter({ level, clip }: { level: number; clip?: boolean }) {
  const l = Math.max(0, Math.min(1, level))
  return (
    <div className={cx('ui-meter', clip && 'clip')} role="meter" aria-valuemin={0} aria-valuemax={1} aria-valuenow={l}>
      <div className="ui-meter-cover" style={{ transform: `scaleY(${1 - l})` }} />
    </div>
  )
}

/** Vertical fader, 0..1, double-click resets. Built on a native range so keys and screen readers work. */
export function Fader({ label, value, onChange, reset = 0.75 }: { label: string; value: number; onChange(v: number): void; reset?: number }) {
  return (
    <label className="ui-fader">
      <input
        type="range"
        min={0}
        max={1}
        step={0.001}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(reset)}
      />
      <span className="ui-fader-label">{label}</span>
    </label>
  )
}

export interface TrackRowData {
  title: string
  artist?: string
  bpm?: number | null
  key?: string | null
  /** Seconds. */
  length?: number | null
  stems?: 'none' | 'working' | 'ready' | 'error'
  progress?: number
}

const clock = (s: number) => {
  const t = Math.round(s)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const ss = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** One library row. Title wraps to two lines at most, artist truncates, numbers never truncate. */
export function TrackRow({ t, on, onClick }: { t: TrackRowData; on?: boolean; onClick?: () => void }) {
  // 77.95 shows 78, 74.5 shows 74.5: one decimal only when it says something.
  const b = t.bpm && Number.isFinite(t.bpm) ? Math.round(t.bpm * 10) / 10 : null
  const bpm = b ? (b % 1 ? b.toFixed(1) : String(b)) : null
  return (
    <button type="button" className={cx('ui-track', on && 'on')} onClick={onClick} title={t.artist ? `${t.artist} — ${t.title}` : t.title}>
      <span className="ui-track-main">
        <b>{t.title || 'Untitled'}</b>
        {t.artist && <small>{t.artist}</small>}
      </span>
      <span className="ui-track-num">{bpm ?? '—'}</span>
      <span className="ui-track-num">{t.key || '—'}</span>
      <span className="ui-track-num">{t.length ? clock(t.length) : '—'}</span>
      <span className={cx('ui-track-ai', t.stems)}>
        {t.stems === 'working' ? `${Math.round((t.progress ?? 0) * 100)}%` : t.stems === 'ready' ? 'STEMS' : t.stems === 'error' ? 'ERROR' : ''}
      </span>
    </button>
  )
}

/** "1 track", "2 tracks", "1,284 tracks". */
export const count = (n: number, one: string, many = one + 's') =>
  `${new Intl.NumberFormat('en-US').format(n)} ${new Intl.PluralRules('en-US').select(n) === 'one' ? one : many}`
