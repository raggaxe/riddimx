import type { ReactNode } from 'react'

/**
 * Every key, tab and menu of the app takes its icon from here: one line set on a 16 grid, in the colour
 * of the text beside it. `Icon` alone is for keys that need no word (undo, trash, play); `Tag` is the
 * icon with its short word. A key with the icon alone always has a title and an aria-label.
 */
const ICONS = {
  rec: <circle cx="8" cy="8" r="4.5" fill="currentColor" stroke="none" />,
  stop: <rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor" stroke="none" />,
  play: <path d="M5 3.5v9l7.5-4.5z" fill="currentColor" stroke="none" />,
  metronome: <path d="M5.6 2.5h4.8l2.1 11h-9zM8 10.5 11.2 4M4.4 10.5h7.2" />,
  fill: <path d="M3 12.5v-2M6.3 12.5V8.2M9.6 12.5V5.8M13 12.5v-9" />,
  tap: <path d="M8 6.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zM3.8 11.4A5.9 5.9 0 0 1 3.8 4.6M12.2 4.6a5.9 5.9 0 0 1 0 6.8" />,
  duplicate: (
    <>
      <rect x="1.8" y="5.2" width="5" height="5.6" rx="1.1" />
      <rect x="9.2" y="5.2" width="5" height="5.6" rx="1.1" strokeDasharray="2 1.6" />
    </>
  ),
  trash: <path d="M3 4.5h10M6.3 4.5V3h3.4v1.5M4.4 4.5l.6 8.5h6l.6-8.5M6.9 7v3.8M9.1 7v3.8" />,
  arrx: <path d="M2 8h12M4.6 5.4 2 8l2.6 2.6M11.4 5.4 14 8l-2.6 2.6" />,
  arry: <path d="M8 2v12M5.4 4.6 8 2l2.6 2.6M5.4 11.4 8 14l2.6-2.6" />,
  copy: <path d="M7 5.5h5A1.5 1.5 0 0 1 13.5 7v5a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 12V7A1.5 1.5 0 0 1 7 5.5zM3 10.5a1.5 1.5 0 0 1-.5-1.2V4A1.5 1.5 0 0 1 4 2.5h5.3c.6 0 1 .3 1.2.7" />,
  paste: <path d="M5 3.5h6A1.5 1.5 0 0 1 12.5 5v7.5A1.5 1.5 0 0 1 11 14H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5zM6 3.5V2.3h4v1.2" />,
  undo: <path d="M5.5 3 2.8 5.8l2.7 2.8M3 5.8h6.5a3.6 3.6 0 0 1 0 7.2H7" />,
  expand: <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />,
  draw: <path d="M11 2.5 13.5 5 5.5 13H3v-2.5zM9.5 4 12 6.5" />,
  select: <path d="M2.5 5V2.5H5M7 2.5h2M11 2.5h2.5V5M13.5 7v2M13.5 11v2.5H11M9 13.5H7M5 13.5H2.5V11M2.5 9V7" />,
  // pages
  faders: <path d="M3.5 2.5v11M8 2.5v11M12.5 2.5v11M2 10h3M6.5 5h3M11 8.500h3" />,
  siren: (
    <>
      <path d="M4.2 12V8a3.8 3.8 0 0 1 7.6 0v4M2.5 13.500h11" />
      <path d="M8 1.200v1M2.6 3.200l.8.8M13.4 3.200l-.8.8" />
    </>
  ),
  keys: <path d="M2 3.500h12v9H2zM6 3.500v5M10 3.500v5M6 8.500v4M10 8.500v4" />,
  karaoke: (
    <>
      <circle cx="10.6" cy="5.4" r="3.1" />
      <path d="M8.3 7.5L3 13.2M8.6 3.2l4.2 4.2M2.2 3.5h2.6M2.2 6.5h2" />
    </>
  ),
  mic: (
    <>
      <rect x="5.8" y="1.5" width="4.4" height="7.8" rx="2.2" />
      <path d="M3.5 7.500a4.5 4.5 0 0 0 9 0M8 12v2.5" />
    </>
  ),
  library: (
    <>
      <path d="M2.5 3v10M5.5 3v10" />
      <path d="m8.3 3.5 2.3-.7 3 9.5-2.3.7z" />
    </>
  ),
  pads: (
    <>
      <rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1.2" />
      <rect x="9" y="2.2" width="4.8" height="4.8" rx="1.2" />
      <rect x="2.2" y="9" width="4.8" height="4.8" rx="1.2" />
      <rect x="9" y="9" width="4.8" height="4.8" rx="1.2" />
    </>
  ),
  echo: <path d="M3 2.500v11M6.5 4.200v7.600M10 5.800v4.400M13.2 7.200v1.6" />,
  voice: (
    <>
      <path d="M3.5 3h9A1.5 1.5 0 0 1 14 4.500v5a1.5 1.5 0 0 1-1.5 1.500H8l-3 2.700V11H3.500A1.5 1.5 0 0 1 2 9.500v-5A1.5 1.5 0 0 1 3.5 3z" />
      <path d="M5.5 6.200v1.600M8 5.200v3.600M10.5 6.200v1.6" />
    </>
  ),
  layers: <path d="m8 2 6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3" />,
  gauge: (
    <>
      <path d="M2.8 12a6 6 0 1 1 10.4 0M8 9.2 10.6 5.8" />
      <circle cx="8" cy="9.2" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  download: <path d="M8 2.500v7.200M5 7l3 3 3-3M3 13.200h10" />,
  upload: <path d="M8 10V2.800M5 5.500l3-3 3 3M3 13.200h10" />,
  drum: (
    <>
      <path d="M2.5 6v4.800c0 1.2 2.5 2.2 5.5 2.200s5.5-1 5.5-2.200V6" />
      <ellipse cx="8" cy="6" rx="5.5" ry="2.2" />
      <path d="M10 4.500l3.5-3" />
    </>
  ),
  jack: <path d="M2 8h3.500M5.5 5.500h5v5h-5zM10.5 6.800h2.200L14.2 8l-1.5 1.200h-2.200M7.5 5.500v5" />,
  save: <path d="M3.5 2.500h7.300l2.7 2.700v7.300a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5 2.500v3.500h5V2.500M5 13.500V9.500h6v4" />,
  // transitions
  one: <path d="M2.5 2.500v11M13.5 8H5.500M8.2 5.2 5.4 8l2.8 2.8" />,
  echoOut: <path d="M2.5 2.500v11M5.5 4.500v7M8.2 6.200v3.600M10.5 8h3.500M12.3 6.2 14 8l-1.7 1.8" />,
  swap: <path d="M2.5 5.500h10M10 3l2.5 2.500L10 8M13.5 10.500h-10M6 8l-2.5 2.500L6 13" />,
  sweep: <path d="M1.8 5h5.200c1.2 0 1.4-2 2.6-2s1.6 4 2.2 6.5.9 3.5 2.4 3.5" />,
  tape: (
    <>
      <rect x="1.8" y="3.5" width="12.4" height="9" rx="1.2" />
      <circle cx="5.4" cy="8" r="1.5" />
      <circle cx="10.6" cy="8" r="1.5" />
      <path d="M5.4 9.500h5.2" />
    </>
  ),
  dropIn: <path d="M8 1.800v7.400M5 6.400l3 3 3-3M2.5 9.500v4h11v-4" />,
  // keys
  next: <path d="M3.5 3.5v9L10 8zM11 3.5h2v9h-2z" fill="currentColor" stroke="none" />,
  prev: <path d="M12.5 3.5v9L6 8zM3 3.5h2v9H3z" fill="currentColor" stroke="none" />,
  pause: <path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor" stroke="none" />,
  panic: (
    <>
      <path d="M8 2.3 14.3 13H1.700zM8 6.500v3" />
      <circle cx="8" cy="11.1" r="0.8" fill="currentColor" stroke="none" />
    </>
  ),
  simple: (
    <>
      <rect x="2.5" y="3" width="11" height="10" rx="1.2" />
      <path d="M2.5 9h11" />
    </>
  ),
  pro: (
    <>
      <rect x="2.5" y="3" width="11" height="10" rx="1.2" />
      <path d="M2.5 9h11M6.2 3v6M9.8 3v6M8 9v4" />
    </>
  ),
  sync: <path d="M13 6.500A5.3 5.3 0 0 0 3.6 5M3 2.500V5.300h2.800M3 9.500A5.3 5.3 0 0 0 12.4 11M13 13.500v-2.800h-2.8" />,
  phones: (
    <>
      <path d="M2.8 10V8a5.2 5.2 0 0 1 10.4 0v2" />
      <rect x="2" y="9" width="3.2" height="4.8" rx="1.3" />
      <rect x="10.8" y="9" width="3.2" height="4.8" rx="1.3" />
    </>
  ),
  hold: <path d="M6 9V3.800a1.2 1.2 0 0 1 2.4 0v3.700l3.4.8c.9.2 1.4 1 1.2 1.900l-.6 3.300H7.200L4 10.200c-.6-.9.5-2 1.4-1.400z" />,
  latch: (
    <>
      <rect x="3.2" y="7" width="9.6" height="6.5" rx="1.2" />
      <path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" />
    </>
  ),
  loop: <path d="M3 7.500V7a3 3 0 0 1 3-3h6.500M10.5 2l2 2-2 2M13 8.500V9a3 3 0 0 1-3 3H3.500M5.5 14l-2-2 2-2" />,
  throw: <path d="M2 12.500c1-5 4-8 9-8M8.5 2l2.8 2.500L8.8 7.300M7.5 12.500h.1M10.5 12.500h.1M13.5 12.500h.1" />,
  reset: <path d="M3.2 6A5.4 5.4 0 1 1 2.7 9.300M3 2.500V6h3.5" />,
  cut: (
    <>
      <circle cx="4" cy="4.5" r="1.8" />
      <circle cx="4" cy="11.5" r="1.8" />
      <path d="M5.5 5.5 13.5 12M5.5 10.5 13.5 4" />
    </>
  ),
  keep: (
    <>
      <circle cx="5" cy="11.8" r="1.8" />
      <circle cx="11.6" cy="10.4" r="1.8" />
      <path d="M6.8 11.800V4l6.6-1.500v7.9" />
    </>
  ),
  tail: <path d="M2 13V3c1.5 5.5 5 9 12 10z" />,
  fast: <path d="M2.5 13V4h5.500v9M11 13h3" />,
  kill: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M4.2 4.200l7.6 7.6" />
    </>
  ),
  loud: <path d="M2.5 6v4h2.700L8.5 13V3L5.2 6zM11 6a3 3 0 0 1 0 4M12.8 4a5.6 5.6 0 0 1 0 8" />,
  bypass: <path d="M2 10.500h2.200c0-5.3 7.6-5.3 7.6 0H14M2 13.500h12" />,
  power: <path d="M8 2v5.500M4.8 4.200a5.2 5.2 0 1 0 6.4 0" />,
  plus: <path d="M8 3v10M3 8h10" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  check: <path d="M3 8.500l3.3 3.300L13 4.8" />,
  spark: <path d="M8 1.500l1.5 4.3 4.3 1.5-4.3 1.500L8 13.1 6.5 8.8 2.2 7.300l4.3-1.500zM12.8 11.200l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="currentColor" stroke="none" />,
  dice: (
    <>
      <rect x="2" y="2" width="12" height="12" rx="3" />
      <path d="M5.5 5.5h.01M10.5 10.5h.01M8 8h.01M10.5 5.5h.01M5.5 10.5h.01" strokeWidth="2.2" />
    </>
  ),
  folder: <path d="M2 12.500V4h4.200l1.6 1.800H14v6.700z" />,
  file: <path d="M4 2h5.200L12.5 5.300V14H4zM9 2v3.500h3.5" />,
  open: <path d="M2 12.500V4h4.200l1.6 1.800h4.700V8M2 12.5 4.2 8H14.500l-2.2 4.500z" />,
  history: <path d="M3.2 6A5.4 5.4 0 1 1 2.7 9.300M3 2.500V6h3.500M8.2 5.500V8.500l2.2 1.3" />,
  template: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" strokeDasharray="2.2 1.8" />
      <path d="M8 6v4M6 8h4" />
    </>
  ),
  gear: <path d="M2.5 4.500h6M12 4.500h1.500M2.5 11.500H4M7.5 11.500h6M8.5 3v3h3.500V3zM4 10v3h3.500v-3z" />,
  lock: (
    <>
      <rect x="3.2" y="7" width="9.6" height="6.5" rx="1.2" />
      <path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2M8 9.500v1.5" />
    </>
  ),
  list: <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1" />,
  person: (
    <>
      <circle cx="8" cy="5.2" r="2.7" />
      <path d="M2.8 13.500c.6-3 2.6-4.3 5.2-4.300s4.6 1.3 5.2 4.3" />
    </>
  ),
  disc: (
    <>
      <circle cx="8" cy="8" r="5.8" />
      <circle cx="8" cy="8" r="1.6" />
    </>
  ),
  target: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="8" r="1.8" fill="currentColor" stroke="none" />
    </>
  ),
  key: (
    <>
      <circle cx="5" cy="10.5" r="2.8" />
      <path d="M7 8.500l6-6M10.5 5l2 2" />
    </>
  ),
  clock: (
    <>
      <circle cx="8" cy="8" r="5.7" />
      <path d="M8 4.800V8l2.3 1.5" />
    </>
  ),
  eye: (
    <>
      <path d="M1.5 8C3.2 5 5.4 3.6 8 3.600S12.8 5 14.5 8c-1.7 3-3.9 4.4-6.5 4.400S3.2 11 1.5 8z" />
      <circle cx="8" cy="8" r="1.8" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.3" />
      <path d="M10.2 10.200l3.5 3.5" />
    </>
  ),
  link: <path d="M6.8 9.200a2.6 2.6 0 0 0 3.7 0l2.4-2.400a2.6 2.6 0 0 0-3.7-3.700l-.9.9M9.2 6.800a2.6 2.6 0 0 0-3.7 0L3.1 9.200a2.6 2.6 0 0 0 3.7 3.700l.9-.9" />,
  pin: <path d="M8 14.500s-4.5-4.6-4.5-8a4.5 4.5 0 0 1 9 0c0 3.4-4.5 8-4.5 8zM8 8.200a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.400z" />,
  phone: (
    <>
      <rect x="4.5" y="1.8" width="7" height="12.4" rx="1.5" />
      <path d="M7.2 12h1.6" />
    </>
  ),
  midi: (
    <>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M4.8 8h.1M5.7 10.300h.1M8 11.300h.1M10.3 10.300h.1M11.2 8h.1" />
    </>
  ),
  wifi: <path d="M2 6.500a8.6 8.6 0 0 1 12 0M4.2 8.900a5.5 5.5 0 0 1 7.6 0M6.3 11.200a2.5 2.5 0 0 1 3.4 0M8 13.300h.1" />,
  globe: (
    <>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M2.2 8h11.600M8 2.200c3.4 3.5 3.4 8.1 0 11.600M8 2.200c-3.4 3.5-3.4 8.1 0 11.6" />
    </>
  ),
  live: (
    <>
      <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
      <path d="M4.8 11.200a4.5 4.5 0 0 1 0-6.400M11.2 4.800a4.5 4.5 0 0 1 0 6.400M2.8 13.200a7.4 7.4 0 0 1 0-10.400M13.2 2.800a7.4 7.4 0 0 1 0 10.4" />
    </>
  ),
  back: <path d="M13.5 8h-11M6 4.5 2.5 8 6 11.5" />,
  eject: <path d="M8 3l4.5 6h-9zM3.5 12.500h9" />,
  // sound
  wave: <path d="M2 6.500v3M5 4v8M8 2v12M11 5v6M14 6.500v3" />,
  riddim: <path d="M1.5 8h2l1.5-4 2 8 2-10 2 9 1.5-3h2" />,
  shape: <path d="M1.8 13 5 3l2.5 4.500H11L14.2 13" />,
  channel: (
    <>
      <path d="M8 2v12" />
      <rect x="5" y="6" width="6" height="3.4" rx="1.2" />
    </>
  ),
  normalize: <path d="M2 2.500h12M2 13.500h12M5 6.500v3M8 4.800v6.400M11 6.500v3" />,
  whole: <path d="M2.5 3v10M13.5 3v10M5 8h6M6.5 6.5 5 8l1.5 1.500M9.5 6.5 11 8 9.5 9.5" />,
  type: <path d="M3 4.500V3h10v1.500M8 3v10M6 13h4" />,
  grid: <path d="M2.5 2.500h11v11h-11zM2.5 6.200h11M2.5 9.800h11M6.2 2.500v11M9.8 2.500v11" />,
  magnet: <path d="M3 2.500h3V8a2 2 0 0 0 4 0V2.500h3V8A5 5 0 0 1 3 8zM3 5h3M10 5h3" />,
  shuffle: <path d="M2 4.500h2.500l6 7H14M2 11.500h2.500l1.7-2M8.8 6.500l1.7-2H14M12 2.500l2 2-2 2M12 9.500l2 2-2 2" />,
  bars: <path d="M2.5 3v10M13.5 3v10M6.2 5v6M9.8 5v6" />,
  line: (
    <>
      <path d="M1.8 11.500h3M5.8 8h3M9.8 4.500h4.4" />
      <path d="M1.8 11.500h3M5.8 8h3M9.8 4.500h4.4" strokeWidth="2.4" />
    </>
  ),
  comp: <path d="M8 1.800v4M6 4l2 2 2-2M8 14.200v-4M6 12l2-2 2 2M2.5 8h11" />,
  limit: <path d="M2 3h12M3.5 13V6.500M6.5 13V5M9.5 13V5M12.5 13V8" />,
  soft: <path d="M1.8 11.500C4 11.5 4.5 5 8 5s4 6.5 6.2 6.5" />,
  glue: <path d="M6.5 4.500H5a3.5 3.5 0 0 0 0 7h1.500M9.5 4.500H11a3.5 3.5 0 0 1 0 7H9.500M5.5 8h5" />,
  speaker: (
    <>
      <rect x="3.5" y="1.8" width="9" height="12.4" rx="1.2" />
      <circle cx="8" cy="9.6" r="2.6" />
      <circle cx="8" cy="4.6" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  radio: (
    <>
      <rect x="2" y="5.5" width="12" height="8" rx="1.2" />
      <circle cx="5.8" cy="9.5" r="2" />
      <path d="M4 5.5 11.5 2M10.2 8.500h1.800M10.2 10.800h1.8" />
    </>
  ),
  megaphone: <path d="M2.5 6.500v3h2.200L12 13V3L4.7 6.500zM5 9.500l.8 3.800h2l-.8-2.800M14 6.800v2.4" />,
  giant: <path d="M2 13V9.500M5 13V7M8 13V4.500M11 13V2.500M14 13V1.5" />,
  bolt: <path d="M9 1.5 3.5 9H8l-1 5.500L12.5 7H8z" />,
  bell: <path d="M3 11.500c1.3-1 1.3-2.3 1.3-4C4.3 5 5.8 3.2 8 3.200s3.7 1.8 3.7 4.300c0 1.7 0 3 1.3 4zM6.6 13.500h2.800M8 1.800v1.4" />,
  shield: <path d="M8 1.8 13 3.500v4c0 3.2-2 5.4-5 6.7-3-1.3-5-3.5-5-6.700v-4z" />,
  laser: <path d="M2 14 7 9M10 6l4-4M10 10.500l2.5 1M9.5 2.500l.5 3M5.5 5.500l3 2" />,
  zip: <path d="M2 12 6 4l2.5 6L14 2.500M10.8 2.500H14v3.2" />,
  wind: <path d="M2 6h7.500a2 2 0 1 0-1.9-2.600M2 9h10a2 2 0 1 1-1.9 2.600M2 12h4.5" />,
  burst: <path d="M8 1.800v3M8 11.200v3M1.8 8h3M11.2 8h3M3.6 3.600l2.1 2.100M10.3 10.300l2.1 2.100M12.4 3.600l-2.1 2.100M5.7 10.300l-2.1 2.1" />,
  spring: <path d="M1.5 8h1.300l1.2-3.500L6 11.500l2-7 2 7 2-7L13.2 8h1.3" />,
  noise: <path d="M3 4h.1M7 3h.1M11.5 4.500h.1M5 7h.1M9.5 7h.1M13.5 8h.1M2.5 10h.1M7 10.500h.1M11 11h.1M4.5 13h.1M9 13.500h.1" />,
  space: (
    <>
      <circle cx="8" cy="8" r="3.4" />
      <path d="M4.8 9.600c-2 1.3-3 2.5-2.6 3 .7.9 4.3-.9 7.5-3.500s5-5.2 4.2-6.100c-.4-.5-1.9 0-3.8 1.1" />
    </>
  ),
  drop: <path d="M8 2c2.5 3.2 4 5.3 4 7.400a4 4 0 0 1-8 0C4 7.3 5.5 5.2 8 2z" />,
  short: <path d="M3 13V3M6.5 13V8.500M10 13v-1" />,
  flanger: <path d="M1.5 6c1.6-4 3.8-4 5 0s3.4 4 5 0M4.5 10c1.6-4 3.8-4 5 0s3.4 4 5 0" />,
  filter: <path d="M2 4.500h6c3 0 3 7.5 6 7.5" />,
  // drum voices and stems
  kick: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  snare: <path d="M2.5 5h11v6h-11zM2.5 7h11M2.5 9h11M5 11l-1 2.500M11 11l1 2.5" />,
  rim: (
    <>
      <ellipse cx="7" cy="10" rx="5" ry="3" />
      <path d="M6 9.5 14 3" />
    </>
  ),
  clhat: <path d="M1.8 6.500c3-1.8 9.4-1.8 12.4 0M1.8 8.500c3 1.8 9.4 1.8 12.4 0M8 3v11.5" />,
  ophat: <path d="M1.8 5c3-1.8 9.4-1.8 12.4 0zM1.8 9.800c3 1.8 9.4 1.8 12.4 0zM8 1.800v12.7" />,
  clap: <path d="M4 12.5 2.5 8.8 6.5 4M6.5 13.500c3 .8 5-.5 5.8-2.500l1.2-4.5-5.5 2M6.5 4l1.5 4.500M9.5 2v1.800M12.5 3l-1 1.5" />,
  perc: (
    <>
      <ellipse cx="5" cy="5" rx="3.2" ry="1.4" />
      <ellipse cx="11.8" cy="6" rx="2.4" ry="1.2" />
      <path d="M1.8 5l.8 8h4.800l.8-8M9.4 6l.6 7h3.600l.6-7" />
    </>
  ),
  shaker: (
    <>
      <path d="M8.5 7.5 3.5 12.500M2.5 11.500l2 2" />
      <ellipse cx="10.6" cy="5.4" rx="3.6" ry="2.8" transform="rotate(-45 10.6 5.4)" />
    </>
  ),
  bass: <path d="M1.5 8c1.7-6 4.8-6 6.5 0s4.8 6 6.5 0" />,
}

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 12 }: { name: IconName; size?: number }) {
  return (
    <svg className={'dm-ic dm-ic-' + name} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  )
}

/** Icons that say an action (play, record, save, delete, fire, the moves). A key with one keeps its icon;
 *  other keys (options, sounds, presets, drum voices) show the word alone, except on tabs and pages. */
const ACTION = new Set<IconName>([
  'rec', 'stop', 'play', 'pause', 'metronome', 'fill', 'tap', 'duplicate', 'trash', 'copy', 'paste', 'undo', 'expand',
  'download', 'upload', 'save', 'panic', 'sync', 'reset', 'bypass', 'power', 'plus', 'close', 'check', 'dice', 'folder',
  'file', 'open', 'history', 'template', 'eject', 'live', 'search', 'link', 'back', 'one', 'echoOut', 'swap', 'sweep',
  'tape', 'dropIn', 'throw', 'kill', 'mic', 'phones', 'siren', 'voice', 'spark',
])

/** A key's icon with its word. `over`: the icon above the word, for tall keys. `opt`: an option, never an action. */
export function Tag({ icon, size, over, opt, children }: { icon?: IconName; size?: number; over?: boolean; opt?: boolean; children: ReactNode }) {
  if (!icon) return <>{children}</>
  return (
    <span className={'ic-tag' + (over ? ' over' : '') + (!opt && ACTION.has(icon) ? ' act' : '')}>
      <Icon name={icon} size={size} />
      <span>{children}</span>
    </span>
  )
}

/** The icon of a dub sound, a preset or an effect, by its name. Sounds the DJ made have none of these names. */
const NAMED: Record<string, IconName> = {
  'classic siren': 'siren', alarm: 'bell', laser: 'laser', police: 'shield', zip: 'zip', thunder: 'bolt', whoosh: 'wind', wind: 'wind',
  'pew tom': 'drum', lickshot: 'burst', spring: 'spring', surprise: 'dice', siren: 'siren', noise: 'noise', sample: 'wave',
  classic: 'echo', 'dry throw': 'throw', space: 'space', 'old tape': 'tape', short: 'short',
  soft: 'soft', glue: 'glue', 'sound system': 'speaker', radio: 'radio',
  reverb: 'space', flanger: 'flanger', echo: 'echo', 'dub echo': 'echo', delay: 'clock', wah: 'filter', none: 'close',
}
export const namedIcon = (name: string | null | undefined, otherwise?: IconName): IconName | undefined => (name ? NAMED[name.toLowerCase()] : undefined) ?? otherwise
