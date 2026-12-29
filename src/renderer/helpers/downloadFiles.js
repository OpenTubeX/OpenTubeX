import { Capacitor } from '@capacitor/core'

import { ytDlp } from './ytDlp'

/**
 * @typedef {object} OpenDownloadFiles
 * @property {string} url plays the file
 * @property {string | null} chatUrl reads the chat replay saved with it
 * @property {() => void} release ends the access to the files, which only iOS limits
 */

/**
 * Opens a downloaded file, and the chat saved with it, for the page that plays it.
 * @param {{ id: number, chatFile?: string }} download
 * @param {{ path: string }} file
 * @returns {Promise<OpenDownloadFiles | null>} null when iOS can't reach the file anymore
 */
export async function openDownloadFiles(download, file) {
  if (!process.env.IS_CAPACITOR) {
    return {
      url: `downloadmedia://file/${download.id}/media?path=${encodeURIComponent(file.path)}`,
      chatUrl: download.chatFile ? `downloadmedia://chat/${download.id}` : null,
      release: () => {}
    }
  }
  if (process.env.IS_IOS) {
    const opened = await ytDlp.openDownloadFiles(download.id, file.path)
    return opened.url
      ? { url: opened.url, chatUrl: opened.chatUrl ?? null, release: () => { ytDlp.closeDownloadFiles(opened.token) } }
      : null
  }
  return {
    url: Capacitor.convertFileSrc(file.path),
    chatUrl: download.chatFile ? Capacitor.convertFileSrc(download.chatFile) : null,
    release: () => {}
  }
}
