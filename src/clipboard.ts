import { toast } from './toasts'

/** Copies text. True when it is on the clipboard; when it is not, the DJ is told, so nobody pastes an old link. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    toast.warn("Couldn't copy", 'Nothing was copied. Click the RiddimX window and try again.', { key: 'copy' })
    return false
  }
}
