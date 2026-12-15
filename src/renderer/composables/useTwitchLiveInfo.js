import { computed, shallowRef, watch } from 'vue'

import { appFetch } from '../helpers/appFetch'
import { isPlatformEnabled } from '../helpers/platformEnabled'
import { markTwitchLiveNotificationsRead } from '../helpers/notificationHistory'
import { createTwitchWatchTimeReporter } from '../helpers/twitchWatchTime'
import { getPlatformCategoryRoute } from '../../platforms/routes'
import { fetchTwitchStreamInfo } from '../../twitchFollows'
import { parseTwitchChannelLogin } from '../../twitchUrls'

const STREAM_INFO_REFRESH_MS = 60_000

/**
 * @typedef {import('../../twitchFollows').TwitchStreamInfo & { login: string }} TwitchLiveInfo
 */

/**
 * What the media page shows about a live Twitch stream beyond what yt-dlp
 * loaded: its current title, viewers, category, start and the channels it
 * streams together with, which change while it runs. Also reports the
 * watched minutes to the Twitch account.
 * @param {object} options
 * @param {() => string} options.mediaUrl the page of the media
 * @param {() => boolean} options.isLive whether the media is a live stream
 * @param {() => boolean} options.isPresented whether its tab is shown. Background tabs keep the last info.
 * @param {() => string | null} options.watchedLogin the channel of the stream that plays,
 *   while its playback counts as watching for the Twitch account
 */
export function useTwitchLiveInfo({ mediaUrl, isLive, isPresented, watchedLogin }) {
  /** The Twitch channel that streams the live media */
  const login = computed(() => isLive() ? parseTwitchChannelLogin(mediaUrl()) : null)
  /** @type {import('vue').ShallowRef<TwitchLiveInfo | null>} */
  const loaded = shallowRef(null)

  watch([login, isPresented], ([current, presented], _previous, onCleanup) => {
    if (current === null) {
      loaded.value = null
      return
    }
    if (!presented) return
    const controller = new AbortController()
    let timer = null
    const load = async () => {
      try {
        // Once the channel's ID is known, one request also loads the channels it streams with
        const channelId = loaded.value?.login === current ? loaded.value.channelId : null
        const info = await fetchTwitchStreamInfo(appFetch, current, controller.signal, channelId)
        // Without a stream, the last viewers and category are gone too.
        if (!controller.signal.aborted) loaded.value = info ? { login: current, ...info } : null
      } catch (error) {
        if (!controller.signal.aborted) console.warn('Could not load the viewers and category of the Twitch stream', error)
      }
      if (!controller.signal.aborted) timer = setTimeout(load, STREAM_INFO_REFRESH_MS)
    }
    load()
    onCleanup(() => {
      controller.abort()
      clearTimeout(timer)
    })
  }, { immediate: true })

  /** The info of the stream that plays now, not of one that played before */
  const info = computed(() => loaded.value?.login === login.value ? loaded.value : null)

  /** The category of the stream, with its page while the user uses Twitch */
  const category = computed(() => {
    const name = info.value?.category
    if (!name) return null
    const id = info.value.categoryId
    return { name, route: id && isPlatformEnabled('twitch') ? getPlatformCategoryRoute('twitch', id) : null }
  })

  const watchTime = createTwitchWatchTimeReporter(watchedLogin)

  /** Sees the notifications about the stream's channel going live */
  function markNotificationsRead() {
    if (login.value) markTwitchLiveNotificationsRead(login.value)
  }

  return { login, info, category, watchTime, markNotificationsRead }
}
