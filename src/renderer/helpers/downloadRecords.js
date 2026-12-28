import { getConnectionState } from './networkRecovery'
import { supportsYtDlp } from './ytDlpCapabilities'

const MAX_WAIT_MS = 5000

/**
 * Resolves once this window has read the download records or failed to, for a
 * page that has to know whether its media is downloaded. When reading them
 * takes long, it streams instead, unless it is offline.
 * @param {import('vuex').Store<any>} store
 * @param {{ query: Record<string, any> }} route the page's, which can name a download
 * @param {() => boolean} isCurrent whether the page still loads what it waits for
 * @returns {Promise<void>}
 */
export function downloadRecordsLoaded(store, route, isCurrent) {
  const settled = state => state.downloads?.ytDlpDownloadsLoaded || state.downloads?.ytDlpDownloadsLoadFailed
  // Builds without yt-dlp never read any, and iOS pages play only the download that their route names
  if (!supportsYtDlp || settled(store.state) ||
    (route.query.downloadId === undefined && (process.env.IS_IOS || !store.getters.getEnableDownloads))) return Promise.resolve()
  return new Promise(resolve => {
    const done = () => {
      clearInterval(timer)
      stopWatching()
      resolve()
    }
    const timer = setInterval(() => { if (getConnectionState() !== 'offline' || !isCurrent()) done() }, MAX_WAIT_MS)
    const stopWatching = store.watch(settled, isSettled => { if (isSettled) done() })
  })
}
