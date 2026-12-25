import { extensions } from './extensions' // first: it looks at what is saved before the rest writes anything
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { spotify } from './engine/spotify'
import './gamepad'
import './styles.css'
import './ui/tokens.css'
import './ui/ui.css'
import './ui/keys.css'

void spotify.handleRedirect()
extensions.start()
createRoot(document.getElementById('root')!).render(<App />)
