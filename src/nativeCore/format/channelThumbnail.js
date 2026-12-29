// @ts-check
import store from '../../renderer/store/index'
import { invidiousImageUrlToInvidious, youtubeImageUrlToInvidious } from '../../renderer/helpers/api/invidious-image-url'

const SIZE = 176
const INVIDIOUS_PATH = /^.+ggpht\/(.+)/
// Not in a query, where a number means something else.
const URL_SIZE = /^([^?]+=\w)\d+(.+)/
/** Saves refreshed avatars together, as each save updates everything that shows subscriptions. */
const SAVE_DELAY_MS = 2000
const REQUEST_INTERVAL_MS = 500

/**
 * The saved avatar of a subscribed channel as the current backend serves it.
 * Imported subscriptions can hold anything.
 * @param {unknown} saved
 * @returns {string | null}
 */
export function channelThumbnail(saved) {
  if (typeof saved !== 'string' || saved === '') return null
  const url = saved.startsWith('//') ? `https:${saved}` : saved
  if (!URL.canParse(url)) return null
  const { hostname } = new URL(url)
  const { getBackendPreference: backend, getCurrentInvidiousInstanceUrl: instance } = store.getters
  const isYouTube = hostname === 'yt3.ggpht.com' || hostname === 'yt3.googleusercontent.com'
  const served = isYouTube
    ? backend === 'invidious' ? youtubeImageUrlToInvidious(url, instance) : url
    : backend === 'local' ? url.replace(INVIDIOUS_PATH, 'https://yt3.ggpht.com/$1') : invidiousImageUrlToInvidious(url, instance)
  return served && served.replace(URL_SIZE, `$1${SIZE}$2`)
}

/** Channels whose avatar failed to load in this session. @type {Set<string>} */
const refreshed = new Set()
/** @type {any[]} */
let updates = []
/** @type {ReturnType<typeof setTimeout> | null} */
let saveTimer = null
/** @type {Promise<unknown>} */
let queue = Promise.resolve()

/** @param {string} channelId */
async function refresh(channelId) {
  let thumbnail
  let handle
  if (store.getters.getBackendPreference === 'local') {
    // The API clients load with their first use, as the app starts without them.
    const { getLocalChannel, parseLocalChannelHeader } = await import('../../renderer/helpers/api/local')
    const response = /** @type {any} */ (await getLocalChannel(channelId))
    if (response.alert) return
    const header = parseLocalChannelHeader(response)
    thumbnail = header.thumbnailUrl
    handle = header.handle
  } else {
    const { invidiousGetChannelInfo } = await import('../../renderer/helpers/api/invidious')
    thumbnail = /** @type {any} */ (await invidiousGetChannelInfo(channelId)).authorThumbnails[0]?.url
  }
  if (!thumbnail) return
  // The name is left out, so that a stale one cannot replace a newer saved one.
  updates.push({ channelId, channelThumbnailUrl: channelThumbnail(thumbnail), channelHandle: handle })
  saveTimer ??= setTimeout(() => {
    saveTimer = null
    store.dispatch('batchUpdateSubscriptionDetails', updates)
    updates = []
  }, SAVE_DELAY_MS)
}

/** Loads the avatar of a subscribed channel again, after its saved address failed. @param {string} channelId */
export function refreshChannelThumbnail(channelId) {
  if (refreshed.has(channelId)) return
  refreshed.add(channelId)
  queue = queue.then(async () => {
    await refresh(channelId).catch(error => console.error('Failed to refresh the channel thumbnail', channelId, error))
    await new Promise(resolve => setTimeout(resolve, REQUEST_INTERVAL_MS))
  })
}
