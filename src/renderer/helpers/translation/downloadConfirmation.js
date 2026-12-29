// @ts-check
import i18n from '../../i18n/index'
import { showToast } from '../utils'

// Long enough to read the size and decide, as translations wait for the answer.
const CONFIRMATION_TIME_MS = 15_000

/**
 * Thrown by translations whose download the user declined, by automatic ones
 * after the user declined it, and by automatic ones that only use stored
 * models, which need no error message.
 */
export class TranslationDownloadNotConfirmedError extends Error {
  /** @param {boolean} [declined] whether the user declined it just now, rather than the translation not asking */
  constructor(declined = false) {
    super('The language model download was not confirmed')
    this.name = 'TranslationDownloadNotConfirmedError'
    this.declined = declined
  }
}

/**
 * Asks in a toast whether to download, which counts as declined once it
 * closes without the user choosing Download.
 * @param {string} message
 * @returns {Promise<boolean>} whether to download
 */
export function confirmTranslationDownload(message) {
  return new Promise((resolve) => {
    let confirmed = false
    showToast({
      message,
      time: CONFIRMATION_TIME_MS,
      icon: ['fas', 'download'],
      buttons: [{ label: i18n.global.t('Cancel'), icon: ['fas', 'xmark'] }, {
        label: i18n.global.t('Downloads.Download'),
        icon: ['fas', 'download'],
        primary: true,
        action: () => { confirmed = true },
      }],
      onClose: () => resolve(confirmed),
    })
  })
}
