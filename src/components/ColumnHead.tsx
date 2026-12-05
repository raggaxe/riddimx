/** A thin 24×24 glyph, as the marks and keys of the Dub Box and Drops draw them. */
export const lineIcon = (d: string, fill = false) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

/** The head of a column: its mark in a yellow disc, its name and what it is for; its keys go after. */
export function ColumnHead({
  className,
  mark,
  title,
  note,
  children,
}: {
  className: string
  mark: React.ReactNode
  title: string
  note: string
  children?: React.ReactNode
}) {
  return (
    <header className={className}>
      <i className="col-mark">{mark}</i>
      <div className="col-title">
        <b>{title}</b>
        <small>{note}</small>
      </div>
      {children}
    </header>
  )
}
