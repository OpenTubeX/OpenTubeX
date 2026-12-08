import store from '../store/index'
import { getSyncTabRoute } from '../helpers/sync-sessions'
import { getExternalMediaPlatformIcon, getExternalMediaUrl } from './tabPageIcon'
import { getCapacitorTabAvatar } from './capacitorTabAvatars.js'
import { getKnownTabAvatarUrl } from './openedTabAvatars.js'
import { youtubeImageUrlToInvidious } from '../helpers/api/invidious-image-url'
import { getVideoThumbnailUrl } from '../helpers/utils'

export { getTabPageIcon } from './tabPageIcon'

export function getSyncedTabPreview(tab) {
  try {
    const url = new URL(getSyncTabRoute(tab.url), window.location.origin)
    return { ...tab, route: { path: url.pathname, fullPath: `${url.pathname}${url.search}${url.hash}` } }
  } catch {
    return tab
  }
}

/**
 * Resolve the fallback preview image for a tab when no screenshot has been
 * captured yet. Channel and video tabs use cached creator pictures; other
 * external-media sites use the site's conventional favicon.
 * @param {{ route?: { path?: string, fullPath?: string, query?: { url?: string } }, url?: string }} tab
 * @returns {string | null}
 */
export function getTabPreviewFallbackUrl(tab) {
  return getTabAvatarUrl(tab)
}

/**
 * Electron falls back to the video thumbnail when a tab has no screenshot.
 * Screenshots already show the page's grayscale filter, thumbnails don't.
 * @param {string | null | undefined} url
 */
export function isPageCapture(url) {
  return typeof url === 'string' && url.startsWith('data:')
}

function normalizeSubscriptionImage(url) {
  return store.getters.getBackendPreference === 'invidious'
    ? youtubeImageUrlToInvidious(url, store.getters.getCurrentInvidiousInstanceUrl)
    : url
}

export function getTabAvatarUrl(tab) {
  if (tab?.avatarUrl) return tab.avatarUrl
  if (process.env.IS_CAPACITOR) {
    const cached = getCapacitorTabAvatar(tab)
    if (cached) return cached
  }

  const knownAvatar = getKnownTabAvatarUrl(store.getters, tab, normalizeSubscriptionImage)
  if (knownAvatar) return knownAvatar

  const path = tab?.route?.path ?? ''
  if (/^\/external-media(?:\/|$)/.test(path) && !getExternalMediaPlatformIcon(tab)) {
    const mediaUrl = getExternalMediaUrl(tab)
    if (mediaUrl) return new URL('/favicon.ico', mediaUrl).href
  }

  return null
}

/**
 * The thumbnail of a video tab, from the user's backend and thumbnail preference,
 * for when it has no screenshot.
 * @param {{ route?: { path?: string } }} tab
 * @returns {string | null}
 */
export function getTabVideoThumbnailUrl(tab) {
  const videoId = tab?.route?.path?.match(/^\/watch\/([^/]+)/)?.[1]
  return videoId
    ? getVideoThumbnailUrl(
        videoId,
        store.getters.getBackendPreference,
        store.getters.getCurrentInvidiousInstanceUrl,
        store.getters.getThumbnailPreference
      )
    : null
}
