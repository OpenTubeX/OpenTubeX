import store from '../store/index'
import { getTabAvatarUrl } from '../tabs/tabPreview'
import { cacheTabAvatar } from './tabAvatar'
import { createSlots } from './concurrent-map'
import {
  getLocalChannel,
  getLocalVideoChannels,
  parseLocalChannelHeader
} from './api/local'
import {
  invidiousGetChannelInfo,
  invidiousGetVideoInformation,
  youtubeImageUrlToInvidious
} from './api/invidious'
import { showInvidiousFallbackToast } from './utils'
import { preferredApiSignal } from './api/fallback'

// Overlapping calls share the limit
const avatarSlots = createSlots(4)

function normalizeAvatarUrl(url) {
  return typeof url === 'string' && url.startsWith('//') ? `https:${url}` : url
}

async function resolveLocalAvatarUrl(path, signal) {
  const channelId = path.match(/^\/channel\/([^/]+)/)?.[1]
  if (channelId) {
    const channel = await getLocalChannel(channelId, signal)
    return normalizeAvatarUrl(parseLocalChannelHeader(channel, true).thumbnailUrl)
  }

  const videoId = path.match(/^\/watch\/([^/]+)/)?.[1]
  if (videoId) {
    const channels = await getLocalVideoChannels(videoId, undefined, signal)
    return normalizeAvatarUrl(channels.find(channel => channel.thumbnail)?.thumbnail)
  }

  return null
}

async function resolveInvidiousAvatarUrl(path, signal) {
  const channelId = path.match(/^\/channel\/([^/]+)/)?.[1]
  if (channelId) {
    const channel = await invidiousGetChannelInfo(channelId, signal)
    const thumbnail = channel.authorThumbnails?.at(-1)?.url
    return thumbnail ? youtubeImageUrlToInvidious(thumbnail) : null
  }

  const videoId = path.match(/^\/watch\/([^/]+)/)?.[1]
  if (videoId) {
    const video = await invidiousGetVideoInformation(videoId, signal)
    const thumbnail = video.authorThumbnails?.at(-1)?.url
    return thumbnail ? youtubeImageUrlToInvidious(thumbnail) : null
  }

  return null
}

async function cacheAvatar(tab, routePath, useLocalApi, signal = undefined) {
  const avatarUrl = useLocalApi
    ? await resolveLocalAvatarUrl(routePath, signal)
    : await resolveInvidiousAvatarUrl(routePath, signal)
  return avatarUrl ? await cacheTabAvatar(tab.id, routePath, avatarUrl) : false
}

async function loadTabAvatar(tab) {
  const routePath = tab.route?.path
  if (typeof routePath !== 'string') return false

  const useLocalApi = store.getters.getBackendPreference === 'local'
  let cached = false
  try {
    // A request that falls back to the other API fails at once when its server is unreachable
    cached = await cacheAvatar(tab, routePath, useLocalApi, preferredApiSignal({
      backend: store.getters.getBackendPreference,
      fallback: store.getters.getBackendFallback,
    }))
  } catch (error) {
    if (!store.getters.getBackendFallback) throw error
  }

  // Main rejects the avatar of a tab that navigated away, which is no backend failure
  if (
    !cached &&
    store.getters.getBackendFallback &&
    store.getters.getShowTabIcons &&
    store.getters.getTabById(tab.id)?.route?.path === routePath
  ) {
    if (!useLocalApi) showInvidiousFallbackToast(store.getters.getBackendPreference)
    cached = await cacheAvatar(tab, routePath, !useLocalApi)
  }
  return cached
}

/**
 * Cache avatars for icon-less channel and watch tabs without activating them.
 * @param {Array<object>} tabs
 * @returns {Promise<{loaded: number, failed: number}>}
 */
export async function loadMissingTabAvatars(tabs) {
  const results = await Promise.allSettled(
    getMissingTabAvatarTabs(tabs).map(tab => avatarSlots.run(() => loadTabAvatar(tab)))
  )

  return results.reduce((counts, result) => {
    if (result.status === 'fulfilled' && result.value) {
      counts.loaded++
    } else {
      counts.failed++
      if (result.status === 'rejected') {
        console.error('Failed to load a missing tab icon:', result.reason)
      }
    }
    return counts
  }, { loaded: 0, failed: 0 })
}

export function getMissingTabAvatarTabs(tabs) {
  return tabs.filter(tab => {
    return getTabAvatarUrl(tab) == null && /^\/(?:channel|watch)\//.test(tab.route?.path ?? '')
  })
}
