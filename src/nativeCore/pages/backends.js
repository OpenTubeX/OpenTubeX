// @ts-check
// Requests of whole pages, which tell the user when an API fails and the other one answers.
import store from '../../renderer/store/index'
import { usesInvidiousApi } from '../../apiBackends'
import { invidiousFallbackSignal, requestLocalWithFallback } from '../../renderer/helpers/api/fallback'
import { YatteeUnsupportedError } from '../../renderer/helpers/api/yattee'
import { getInvidiousApiErrorMessage, showApiErrorToast, showInvidiousFallbackToast } from '../../renderer/helpers/utils'
import { showToast } from '../actions/toasts.js'
import { t } from '../format/text.js'

/** @typedef {'local' | 'invidious'} Api */

/** @param {unknown} error */
export const isUnsupported = error => error instanceof YatteeUnsupportedError

export const unsupportedMessage = () => t('Yattee Server.Unsupported page', { fallbackSetting: t('Settings.General Settings.Fallback to Non-Preferred Backend on Failure') })

/** @param {unknown} error @param {Api} api */
export function showBackendError(error, api) {
  console.error(error)
  if (isUnsupported(error)) return
  showApiErrorToast(api === 'local' ? t('Local API Error (Click to copy)') : getInvidiousApiErrorMessage(store.getters.getBackendPreference), /** @type {any} */ (error))
}

/**
 * @template T
 * @param {Record<Api, (signal?: AbortSignal) => Promise<T>>} requests
 * @param {AbortSignal} signal ends the page, after which nothing falls back or shows
 * @returns {Promise<{ api: Api, result: T }>}
 */
export async function loadFromBackends(requests, signal) {
  const { getBackendPreference: backend, getBackendFallback: fallback } = store.getters
  const run = async (/** @type {Api} */ api) => ({
    api,
    result: api === 'local'
      ? await requestLocalWithFallback({ backend, fallback }, signal, requests.local)
      : await requests.invidious(invidiousFallbackSignal({ backend, fallback }, signal)),
  })
  /** @type {Api} */
  const preferred = process.env.SUPPORTS_LOCAL_API && backend === 'local' ? 'local' : 'invidious'
  try {
    return await run(preferred)
  } catch (error) {
    if (signal.aborted) throw error
    showBackendError(error, preferred)
    if (!fallback || (preferred === 'invidious' && !(process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backend)))) throw error
    if (preferred === 'local') showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
    else showInvidiousFallbackToast(backend)
    const other = preferred === 'local' ? 'invidious' : 'local'
    try {
      return await run(other)
    } catch (otherError) {
      if (!signal.aborted) showBackendError(otherError, other)
      throw otherError
    }
  }
}
