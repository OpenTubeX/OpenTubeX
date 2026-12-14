import { Share } from '@capacitor/share'
import i18n from '../i18n/index'
import { showApiErrorToast } from '../helpers/utils'

/**
 * The system's share sheet for public links.
 * @typedef {object} SharePlatform
 * @property {boolean} isSupported whether this platform has a share sheet
 * @property {(url: string) => Promise<void>} shareLink opens the share sheet,
 *   and shows a toast when that fails
 */

/** @param {(url: string) => Promise<unknown>} share */
function shareLinkWith(share) {
  return async url => {
    try {
      await share(url)
    } catch (error) {
      // The Android plugin rejects when the user dismisses the picker, and
      // browsers reject with an AbortError.
      if (error.message === 'Share canceled' || error.name === 'AbortError') return
      showApiErrorToast(i18n.global.t('Share.Share failed'), error)
    }
  }
}

/** @type {SharePlatform} */
const capacitor = {
  isSupported: true,
  shareLink: shareLinkWith(url => Share.share({ url })),
}

/** @type {SharePlatform} */
const electron = {
  // The main process can share only on macOS and Windows.
  isSupported: process.platform === 'darwin' || process.platform === 'win32',
  shareLink: shareLinkWith(url => window.ftElectron.shareLink(url)),
}

/** @type {SharePlatform} */
const browser = {
  isSupported: typeof navigator !== 'undefined' && typeof navigator.share === 'function',
  shareLink: shareLinkWith(url => navigator.share({ url })),
}

export const share = process.env.IS_CAPACITOR ? capacitor : process.env.IS_ELECTRON ? electron : browser
