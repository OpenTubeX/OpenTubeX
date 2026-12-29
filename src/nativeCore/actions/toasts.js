// @ts-check
import * as shared from '../../renderer/helpers/utils'

/**
 * @typedef {object} Toast
 * @property {string} message
 * @property {string[]} [icon]
 * @property {string | null} [image]
 * @property {number} [time] in milliseconds
 * @property {() => void} [action] runs when the user taps the toast
 * @property {{ label: string, icon?: string[], primary?: boolean, action: () => void }[]} [buttons]
 */

export const ERROR_TOAST_ICON = shared.ERROR_TOAST_ICON

/** The interface shows it above everything. @param {Toast} toast */
export function showToast(toast) {
  shared.showToast(/** @type {any} */ (toast))
}

/** @param {string} message */
export function showError(message) {
  showToast({ message, icon: ERROR_TOAST_ICON })
}

/** @param {string} text @param {{ messageOnSuccess?: string, sensitive?: boolean }} [options] */
export async function copyToClipboard(text, options = {}) {
  await shared.copyToClipboard(text, /** @type {any} */ (options))
}
