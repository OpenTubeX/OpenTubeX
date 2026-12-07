import { registerPluginOnce } from '../helpers/capacitorPlugins'

const ytDlpNative = process.env.IS_CAPACITOR ? registerPluginOnce('YtDlp') : null

/** @type {[string, any][]} */
const buffered = []
/** @type {Record<string, (data: any) => void> | null} */
let handlers = null
let listening = false

/**
 * Listens for native download events from startup on, as the native side does
 * not keep them, and holds them until the deferred download module attaches.
 */
export function bufferYtDlpDownloadEvents() {
  if (!ytDlpNative || listening) return
  listening = true
  for (const event of ['downloadStatus', 'downloadsRemoved']) {
    ytDlpNative.addListener(event, data => {
      if (handlers) handlers[event](data)
      else buffered.push([event, data])
    }).catch(error => console.error(`Could not listen for ${event}`, error))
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
  for (const [event, data] of buffered.splice(0)) handlers[event](data)
}
