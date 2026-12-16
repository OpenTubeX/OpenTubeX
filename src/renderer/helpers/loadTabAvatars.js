import store from '../store/index'
import { getTabAvatarUrl } from '../tabs/tabPreview'
import { cacheTabAvatar } from './tabAvatar'
import { mapConcurrently } from './concurrent-map'
import {
  getLocalChannel,
  getLocalVideoInfo,
  parseLocalChannelHeader
} from './api/local'
import {
  invidiousGetChannelInfo,
  invidiousGetVideoInformation,
  youtubeImageUrlToInvidious
} from './api/invidious'
import { getLocalVideoAvatarUrl } from './video-collaborators'
import { showInvidiousFallbackToast } from './utils'
import { invidiousFallbackSignal } from './api/fallback'

const TAB_AVATAR_LOAD_CONCURRENCY = 4
let activeAvatarLoads = 0
const avatarLoadWaiters = []

async function loadQueuedTabAvatar(tab) {
  if (activeAvatarLoads >= TAB_AVATAR_LOAD_CONCURRENCY) {
    await new Promise(resolve => avatarLoadWaiters.push(resolve))
  } else {
    activeAvatarLoads++
  }

  try {
    return await loadTabAvatar(tab)
  } finally {
    // Hand the occupied slot directly to a waiter, keeping overlapping calls
    // within the same limit through metadata, image download, and caching.
    const next = avatarLoadWaiters.shift()
    if (next) next()
    else activeAvatarLoads--
  }
}

function normalizeAvatarUrl(url) {
  return typeof url === 'string' && url.startsWith('//') ? `https:${url}` : url
}

async function resolveLocalAvatarUrl(path) {
  const channelId = path.match(/^\/channel\/([^/]+)/)?.[1]
  if (channelId) {
    const channel = await getLocalChannel(channelId)
    return normalizeAvatarUrl(parseLocalChannelHeader(channel, true).thumbnailUrl)
  }

  const videoId = path.match(/^\/watch\/([^/]+)/)?.[1]
  if (videoId) {
    const video = await getLocalVideoInfo(videoId)
    return normalizeAvatarUrl(getLocalVideoAvatarUrl(video.info))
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

async function cacheAvatar(tab, routePath, useLocalApi, invidiousSignal = undefined) {
  const avatarUrl = useLocalApi
    ? await resolveLocalAvatarUrl(routePath)
    : await resolveInvidiousAvatarUrl(routePath, invidiousSignal)
  return avatarUrl ? await cacheTabAvatar(tab.id, routePath, avatarUrl) : false
}

async function loadTabAvatar(tab) {
  const routePath = tab.route?.path
  if (typeof routePath !== 'string') return false

  const useLocalApi = store.getters.getBackendPreference === 'local'
  let cached = false
  try {
    // An Invidious request that falls back to the local API fails at once when the server is unreachable
    cached = await cacheAvatar(tab, routePath, useLocalApi, invidiousFallbackSignal({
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
  const missingTabs = getMissingTabAvatarTabs(tabs)
  const results = await mapConcurrently(
    missingTabs,
    TAB_AVATAR_LOAD_CONCURRENCY,
    async tab => {
      try {
        return { status: 'fulfilled', value: await loadQueuedTabAvatar(tab) }
      } catch (reason) {
        return { status: 'rejected', reason }
      }
    }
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
