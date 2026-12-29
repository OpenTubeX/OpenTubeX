// @ts-check
import i18n from '../../renderer/i18n/index'
import { showToast } from '../../renderer/helpers/utils'

/** @type {(key: string, ...values: any[]) => string} */
export const t = /** @type {any} */ (i18n.global.t)

export function locale() {
  return String(i18n.global.locale.value ?? 'en-US')
}

/**
 * The name the interface looks an icon up by, like the generated settings tree writes it.
 * @param {string[] | null | undefined} icon
 * @returns {string | undefined}
 */
export function iconName(icon) {
  if (!icon) return undefined
  const [pack, name] = icon
  return pack === 'fab' || pack === 'far' ? `${pack}:${name}` : name
}

/** @param {string} message */
export function toastDone(message, icon = 'check') {
  showToast(/** @type {any} */ ({ message, icon: ['fas', icon] }))
}

/** @param {string} message */
export function toastError(message) {
  showToast({ message, icon: ['fas', 'circle-exclamation'] })
}

/** @param {unknown} error */
export function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}
