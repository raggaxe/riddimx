import { createRoot } from 'react-dom/client'
import { App } from './App'
import { spotify } from './engine/spotify'
import './gamepad'
import './styles.css'
import './ui/tokens.css'
import './ui/ui.css'
import './ui/keys.css'

void spotify.handleRedirect()
// JAM clock test hook (dev only): window.__jam = { clock, scheduler, metronome }.
if (import.meta.env.DEV) void import('./engine/jamdev')
createRoot(document.getElementById('root')!).render(<App />)
