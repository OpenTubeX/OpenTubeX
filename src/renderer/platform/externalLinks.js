import { Browser } from '@capacitor/browser'

/**
 * Opens links outside the app.
 * @typedef {object} ExternalLinksPlatform
 * @property {(url: string, options?: { background?: boolean }) => Promise<void>} open opens the
 *   link in the default browser, or in a new tab of the web build's browser. `background` keeps
 *   the app in front of the browser where the platform can (desktop middle-click).
 */

/** @type {ExternalLinksPlatform} */
const browser = {
  async open(url) {
    window.open(url, '_blank', 'noreferrer')
  },
}

/** @type {ExternalLinksPlatform} */
const electron = {
  async open(url, { background = false } = {}) {
    if (background) {
      await window.ftElectron.openExternalLinkInBackground(url)
      return
    }
    // The main process opens the new window's URL in the default browser.
    window.open(url, '_blank', 'noreferrer')
  },
}

/** @type {ExternalLinksPlatform} */
const capacitor = {
  async open(url) {
    await Browser.open({ url })
  },
}

export const externalLinks = process.env.IS_CAPACITOR ? capacitor : process.env.IS_ELECTRON ? electron : browser
