import type { ExtensionCode } from '../extensions'
import { live } from '../live'
import { toast, toasts } from '../toasts'
import { LiveBar } from '../components/LiveBar'
import { LiveFrame } from '../components/LiveFrame'

let unwatch: (() => void) | null = null

/** GO LIVE: the master to a link anyone can open, a guest who plays along, and JOIN to be the guest in another set. */
export const code: ExtensionCode = {
  pages: {},
  parts: { topbar: LiveBar, overlay: LiveFrame },
  start() {
    let before = live.get().joinError
    unwatch = live.subscribe(() => {
      const now = live.get().joinError
      if (now === before) return
      before = now
      if (now) toast.error('Join session', now, { key: 'live-join' })
      else toasts.dismissKey('live-join')
    })
  },
  stop() {
    live.stop()
    live.leave()
    unwatch?.()
    unwatch = null
    toasts.dismissKey('live-join')
  },
  busy() {
    const s = live.get()
    if (s.on || s.busy) return 'You are live. STOP the set first.'
    if (s.joined === 'on' || s.joined === 'connecting') return "You are a guest in someone's set. LEAVE it first."
    return null
  },
}
