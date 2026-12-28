import type { ExtensionCode } from '../extensions'
import { downloads } from '../downloads'
import { DownloadPanel } from '../components/DownloadPanel'

/** The Download tab. What fetches the files (downloads.ts) is the core's: the server's music comes that way too. */
export const code: ExtensionCode = {
  pages: { download: DownloadPanel },
  busy: () => (downloads.get().list.some((d) => d.status === 'downloading' && !d.onServer) ? 'Something is still downloading. Wait for it, or cancel it.' : null),
}
