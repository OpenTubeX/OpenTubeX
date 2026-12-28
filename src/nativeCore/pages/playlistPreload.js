// @ts-check
// Fetches the yt-dlp streams of a playlist's videos ahead of time.
import { onScopeDispose, ref, watch } from 'vue'
import store from '../../renderer/store/index'
import { buildYtDlpPlaybackCacheKey, preloadYtDlpPlaybackSources } from '../../renderer/helpers/player/ytDlpPlaybackPreload'
import { startProgressBarOperation } from '../../renderer/helpers/progressBar'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../renderer/helpers/restricted-playback'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { usesYtDlpCookiesFor } from '../../ytDlpCookieUses'
import { ERROR_TOAST_ICON, showToast } from '../actions/toasts.js'
import { t } from '../format/text.js'

const MAX_TIMEOUT_MS = 2_147_483_647

/** Large, and most users never play with yt-dlp, so the app starts without it. */
const loadPlayback = () => import('../../renderer/helpers/player/ytDlpPlayback')

/**
 * @param {{ videoIds: () => string[], isComplete: () => boolean, loadAll: () => Promise<boolean>, incognito: boolean }} options
 *   `isComplete` tells whether the videos are all of the playlist's, and `loadAll` loads the rest
 */
export function createPlaylistPreload({ videoIds, isComplete, loadAll, incognito }) {
  const pending = ref(false)
  const complete = ref(false)
  let generation = 0
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let expiry
  /** @type {ReturnType<typeof startProgressBarOperation> | null} */
  let progress = null
  let ended = false
  /** @type {(() => void) | null} */
  let stopListening = null

  const available = () => supportsYtDlp && store.getters.getVideoPlaybackEngine === 'yt-dlp'
  const cacheKey = () => buildYtDlpPlaybackCacheKey(store.getters)
  const useCookies = () => usesYtDlpCookiesFor(store.getters.getYtDlpCookieUses, 'playback') && hasConfiguredRestrictedPlaybackAuthentication(store.getters)

  async function refresh() {
    // A preload can finish after the page has closed.
    if (ended) return
    clearTimeout(expiry)
    const current = ++generation
    const ids = videoIds()
    if (!available() || ids.length === 0 || !isComplete()) {
      complete.value = false
      return
    }
    const { getStoredYtDlpPlaybackSourcesUsableUntil, getYtDlpPlaybackSourcesUsableUntil, onYtDlpPlaybackSourceCacheChange } = await loadPlayback()
    if (current !== generation) return
    stopListening ??= onYtDlpPlaybackSourceCacheChange(() => { refresh() })
    // A running preload changes the cache for every video, so it only checks the disk once it finishes.
    const until = pending.value
      ? getYtDlpPlaybackSourcesUsableUntil(ids, cacheKey(), useCookies())
      : await getStoredYtDlpPlaybackSourcesUsableUntil(ids, cacheKey(), useCookies())
    if (current !== generation) return
    complete.value = until !== null
    if (until !== null) expiry = setTimeout(refresh, Math.min(Math.max(until - Date.now() + 1, 0), MAX_TIMEOUT_MS))
  }

  watch(() => [videoIds().join('\0'), isComplete(), available() && cacheKey(), useCookies()], refresh, { immediate: true })
  onScopeDispose(() => {
    ended = true
    generation++
    clearTimeout(expiry)
    stopListening?.()
    progress?.finish()
  })

  async function start() {
    if (!available() || pending.value || complete.value) return
    pending.value = true
    const operation = startProgressBarOperation(store, { icon: ['fas', 'forward'], message: t('Playlist.Preloading Playlist'), percentage: 0 })
    progress = operation
    try {
      if (!await loadAll()) {
        if (!ended) showToast({ message: t('Playlist.Playlist Preload Pagination Failed'), icon: ERROR_TOAST_ICON })
        return
      }
      const ids = videoIds()
      operation.update({ message: t('Playlist.Playlist Preload Progress', { completed: 0, requested: ids.length }) })
      const { getYtDlpPlaybackSource, reserveYtDlpPlaybackSourceCache } = await loadPlayback()
      reserveYtDlpPlaybackSourceCache(ids.length)
      const key = cacheKey()
      const result = await preloadYtDlpPlaybackSources(ids, {
        concurrency: store.getters.getYtDlpPreloadConcurrency,
        loadSource: (/** @type {string} */ videoId) => getYtDlpPlaybackSource(videoId, key, useCookies(), false, true, false, false, !incognito),
        onProgress: (/** @type {{ completed: number, requested: number }} */ state) => {
          if (ended) return
          operation.update({
            message: t('Playlist.Playlist Preload Progress', state),
            percentage: state.requested === 0 ? 0 : state.completed / state.requested * 100,
          })
        },
      })
      if (ended) return
      showToast({
        message: result.failed === 0 ? t('Playlist.Playlist Preload Complete', { count: result.preloaded }) : t('Playlist.Playlist Preload Partial', result),
        icon: result.failed === 0 ? ['fas', 'check'] : ERROR_TOAST_ICON,
      })
    } finally {
      operation.finish()
      progress = null
      pending.value = false
      refresh()
    }
  }

  return { available, pending, complete, start }
}
