import type { SoundId } from '../engine/synth'

/** One line icon per instrument sound, on a 16 grid. */
const keys = (
  <>
    <rect x="2" y="3.5" width="12" height="9" rx="1.2" />
    <path d="M6 8.5v4M10 8.5v4" />
    <path d="M5 3.5h2v5H5zM9 3.5h2v5H9z" fill="currentColor" stroke="none" />
  </>
)
const electric = (
  <>
    <path d="M7.3 7.2C6 6.4 4.6 7 4.3 8.400c-1.6.2-2.3 1.5-2 2.9.3 1.6 2 2.6 3.6 2.2 1.2-.3 1.7-1 1.9-2 1.3-.2 2-1.5 1.2-2.900z" />
    <path d="M8.2 7.8 13 3M11.8 1.800l2.4 2.4" />
  </>
)
const accordion = (
  <>
    <path d="M2 3.5h3v9H2zM11 3.5h3v9h-3z" />
    <path d="M5 4.5l1.5 1L8 4.5l1.5 1 1.500-1M5 11.5l1.5-1 1.500 1 1.500-1 1.500 1M6.500 5.500v5M8 4.500v7M9.500 5.500v5" />
  </>
)
/** The arranger keyboard: its screen over the keys. */
const arranger = (
  <>
    <rect x="1.5" y="3" width="13" height="10" rx="1.2" />
    <path d="M1.500 8h13M5 8v5M8 8v5M11 8v5M4 5.500h3.500M10 5.500h0M12 5.500h0" />
  </>
)
const trumpet = (
  <>
    <path d="M1.500 8h8.300c1.700 0 3-1.200 4.400-3v6c-1.400-1.800-2.700-3-4.400-3" />
    <path d="M5 5.500V11M7 5.500V11M5 11h2" />
  </>
)
const small = (
  <>
    <circle cx="5" cy="11" r="2.800" />
    <circle cx="5" cy="11" r=".7" />
    <path d="M7 9l5.500-5.500M11.300 2.300l2.400 2.400" />
  </>
)
const ICONS: Record<SoundId, React.ReactNode> = {
  slap: (
    <>
      {electric}
      <path d="M11.500 10l2.500 2.500M14 9.500v3h-3" />
    </>
  ),
  '808': <path d="M1.500 8c.8-7 2-7 2.800 0s1.800 5 2.500 0 1.600-3.500 2.300 0 1.500 2 2.200 0 1.500-.8 3.200 0" />,
  'key-bass': arranger,
  'organ-bass': <path d="M2 13V7M5 13V3M8 13V6M11 13V9M14 13v-2" />,
  reese: <path d="M1.500 10 5 4.500V10l3.500-5.500V10L12 4.500V10M4 13l3.500-5.500V13L11 7.500V13l3.500-5.500" />,
  accordion,
  keyboard: arranger,
  brass: trumpet,
  stab: <path d="M3 13V3l4 10M7 13V5l3.500 8M10.500 13V8l3 5M1.500 13h13" />,
  pad: <path d="M1.500 11c2-5 4.500-5 6.500-2s4.500 2 6.500-3M1.500 13.500c2-3 4.500-3 6.500-1.500s4.500 1 6.500-2" />,
  nylon: small,
  marimba: <path d="M2 4v8M5 4.500v7M8 5v6M11 5.500v5M14 6v4M1.500 6.500l13 1.200" />,
  sanfona: accordion,
  piseiro: arranger,
  trumpet,
  cavaco: small,
  whistle: (
    <>
      <circle cx="5.500" cy="9.500" r="3.500" />
      <path d="M5.500 6h9v3H9M9.500 6v1.500" />
    </>
  ),
  pluck: <path d="M1.500 12.500h2V3c1 6 2.500 9 5 9.300s4 .2 6 .2" />,
  steelpan: (
    <>
      <ellipse cx="8" cy="6" rx="6.300" ry="3" />
      <path d="M1.700 6v3.500c0 1.700 2.800 3 6.300 3s6.300-1.300 6.300-3V6M6 6h0M9.500 5.300h0M9 7.300h0" />
    </>
  ),
  distorted: (
    <>
      {electric}
      <path d="M11 9.500 9.800 12h2.600l-1.200 2.500" />
    </>
  ),
  sub: <path d="M1.5 8c1.7-6 4.8-6 6.5 0s4.8 6 6.5 0" />,
  finger: electric,
  pick: (
    <>
      <path d="M3 4.200c3-1.6 7-1.6 10 0-.4 3.6-2.3 7-5 9.3-2.7-2.3-4.6-5.7-5-9.300z" />
      <path d="M8 6v3" />
    </>
  ),
  upright: (
    <>
      <path d="M8 5.500c-1.8 0-2.6 1-2.4 2.2.1.8-.9 1.3-1.2 2.600C4 12 5.5 13.2 8 13.200s4-1.2 3.6-2.900c-.3-1.3-1.3-1.8-1.2-2.6.2-1.2-.6-2.2-2.4-2.200z" />
      <path d="M8 1.200v9M6.6 2.400h2.800M8 13.200v1.6" />
    </>
  ),
  synth: <path d="M1.5 11 6 4.500V11l4.5-6.500V11L15 4.5" />,
  acid: <path d="M1.5 11.500h3.200c2 0 2.2-8 3.6-8s1.2 9.5 2.7 9.5 1.3-3.5 3.5-3.5" />,
  organ: (
    <>
      <path d="M3.5 2.500v11M8 2.500v11M12.5 2.500v11" />
      <path d="M2 8h3v2.500H2zM6.5 10.5h3V13h-3zM11 4.500h3V7h-3z" fill="currentColor" stroke="none" />
    </>
  ),
  'rock-organ': (
    <>
      <rect x="2.5" y="2" width="11" height="12" rx="1.2" />
      <circle cx="8" cy="8" r="3.3" />
      <path d="M8 4.700v6.6" />
    </>
  ),
  piano: keys,
  epiano: (
    <>
      <path d="M1.5 5h13v4h-13zM3.5 9v5M12.5 9v5" />
      <path d="M5 5v2.200M8 5v2.200M11 5v2.200M5 2.500h6" />
    </>
  ),
  clav: <path d="M2 5.500h12v5H2zM5 5.500v3M8 5.500v3M11 5.500v3M2 13h12" />,
  strings: (
    <>
      <path d="M2.5 13.5 13.5 2.500M5 14 14 5" />
      <path d="M3 4c1.5-1.5 3-1.5 4 0M3 7c.8-.8 1.5-.8 2 0" />
    </>
  ),
  saw: <path d="M1.5 11.5 8 4.500v7l6.5-7v7" />,
  square: <path d="M1.5 11.500v-7h4.400v7h4.300v-7h4.300v7" />,
  melodica: (
    <>
      <rect x="4.5" y="5" width="10" height="6.5" rx="1.2" />
      <path d="M1.5 6.500h3M7.8 8v3.500M11.2 8v3.5" />
    </>
  ),
  flute: (
    <>
      <path d="M2 11.8 12.6 2.600l1.5 1.700L3.5 13.500z" />
      <path d="M6.6 9.400h0M8.8 7.500h0M11 5.600h0" strokeWidth="1.8" />
    </>
  ),
  horns: (
    <>
      <path d="M1.5 7.500h8.300c1.7 0 3-1.2 4.4-3v8c-1.4-1.8-2.7-3-4.4-3H6" />
      <path d="M4.5 7.500v3.300c0 .8.5 1.2 1.2 1.200h2.600c.7 0 1.2-.4 1.2-1.200M5.5 5v2.500M7.5 5v2.5" />
    </>
  ),
  guitar: (
    <>
      <circle cx="5.4" cy="10.6" r="3.7" />
      <circle cx="5.4" cy="10.6" r="1" />
      <path d="M8 8 13 3M11.8 1.800l2.4 2.4" />
    </>
  ),
  bell: <path d="M3 11.500c1.3-1 1.3-2.3 1.3-4C4.3 5 5.8 3.2 8 3.200s3.7 1.8 3.7 4.300c0 1.7 0 3 1.3 4zM6.6 13.500h2.800M8 1.800v1.4" />,
}

export function InstIcon({ sound, size = 16 }: { sound: SoundId; size?: number }) {
  return (
    <svg className="inst-ic" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[sound]}
    </svg>
  )
}
