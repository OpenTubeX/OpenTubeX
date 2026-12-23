import { registerPluginOnce } from '../helpers/capacitorPlugins'

const ytDlpNative = process.env.IS_CAPACITOR ? registerPluginOnce('YtDlp') : null

/** @type {[string, any][]} */
const buffered = []
/** @type {Record<string, (data: any) => void> | null} */
let handlers = null
let listening = false

/** @param {string} event @param {any} data */
function deliver(event, data) {
  if (handlers) handlers[event](data)
  else buffered.push([event, data])
}

/**
 * Listens for download events from startup on, as neither the native side nor
 * the main process keeps them, and holds them until the deferred download
 * module attaches.
 */
export function bufferYtDlpDownloadEvents() {
  if (listening) return
  if (process.env.IS_ELECTRON) {
    listening = true
    window.ftElectron.handleYtDlpDownloadStatus(download => deliver('downloadStatus', download))
    window.ftElectron.handleYtDlpDownloadsRemoved(ids => deliver('downloadsRemoved', { ids }))
    return
  }
  if (!ytDlpNative) return
  listening = true
  for (const event of ['downloadStatus', 'downloadsRemoved']) {
    ytDlpNative.addListener(event, data => deliver(event, data)).catch(error => console.error(`Could not listen for ${event}`, error))
  }
}

/** @returns {boolean} whether startup listeners are attached */
export function isBufferingYtDlpDownloadEvents() {
  return listening
}

/**
 * Delivers held and later download events to the given handlers.
 * @param {{ downloadStatus: (download: any) => void, downloadsRemoved: (result: { ids: string[] }) => void }} nextHandlers
 */
export function consumeYtDlpDownloadEvents(nextHandlers) {
  handlers = nextHandlers
  // Each held event is handled on its own, as it would have been when it arrived.
  for (const [event, data] of buffered.splice(0)) {
    try {
      handlers[event](data)
    } catch (error) {
      console.error(`Could not handle the held ${event} event`, error)
    }
  }
}
