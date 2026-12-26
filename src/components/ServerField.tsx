import { useEffect, useState } from 'react'

/** One server address field (MeTube or Sunnify): check on save, turn off with the empty value. */
export function ServerField({
  label,
  id,
  placeholder,
  saved,
  save,
  onClose,
}: {
  label: string
  id: string
  placeholder: string
  saved: string
  save: (url: string) => Promise<string | null>
  onClose: () => void
}) {
  const [value, setValue] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  useEffect(() => {
    setValue(saved)
  }, [saved])

  const run = async (next: string) => {
    setBusy(true)
    setError(null)
    setOk(false)
    const err = await save(next)
    setBusy(false)
    if (err) setError(err)
    else setOk(true)
  }

  return (
    <form
      className="dl-server-field"
      onSubmit={(e) => {
        e.preventDefault()
        void run(value)
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="dl-server-row">
        <input
          id={id}
          type="url"
          value={value}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          aria-describedby="dl-server-help"
          aria-invalid={!!error}
          onChange={(e) => {
            setValue(e.target.value)
            setOk(false)
          }}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
        />
        <button className="btn" type="submit" disabled={busy || !value.trim()}>
          {busy ? 'Checking…' : ok ? 'Saved' : 'Save'}
        </button>
        {saved && (
          <button className="btn" type="button" disabled={busy} onClick={() => void run('')}>
            Turn off
          </button>
        )}
      </div>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
