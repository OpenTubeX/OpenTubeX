import store from '../../store/index'
import { findExternalMediaDownload } from '../downloadPlayback'
import { isRssFeedMediaUrl } from '../rssFeeds'
import { supportsYtDlp } from '../ytDlpCapabilities'
import { usesYtDlpCookiesFor } from '../../../ytDlpCookieUses'
import { networkMetered } from './networkQualityLimit'
import { preloadExternalYtDlpPlaybackInfo } from './ytDlpPlayback'
import { buildYtDlpPlaybackCacheKey, preloadYtDlpPlaybackSources, selectRssPreloadUrls } from './ytDlpPlaybackPreload'

/**
 * Whether upcoming videos and RSS episodes wait with their preloads until the
 * network is no longer metered. Computed properties that read it preload again
 * once it is.
 */
export function arePreloadsPausedByNetwork() {
  return store.getters.getPausePreloadingOnMeteredNetworks === true && networkMetered.value
}

/**
 * The RSS episodes to preload, which can play next from the watch queue, or
 * else from the playlist that plays.
 * @param {object} options
 * @param {string | null} options.currentUrl the media that plays
 * @param {{ videoId?: string }[] | null} options.playlistVideos the playlist's upcoming entries, null outside a playlist
 * @returns {string[]}
 */
export function selectUpcomingRssEpisodes({ currentUrl, playlistVideos }) {
  // iOS keeps no metadata of media from other sites, see cacheExternalPlaybackInfo
  if (!supportsYtDlp || process.env.IS_IOS || !store.getters.getEnableRssFeeds || arePreloadsPausedByNetwork()) return []

  return selectRssPreloadUrls({
    currentUrl,
    limit: store.getters.getRssPreloadCount,
    queuedVideos: store.getters.getWatchQueue,
    playlistVideos,
    isRssEpisode: isRssFeedMediaUrl,
  })
}

/**
 * Caches yt-dlp's metadata of the episodes, so they open without waiting for it.
 * @param {string[]} urls
 * @param {{ persist: boolean }} options `persist` keeps the metadata for later app sessions
 */
export function preloadRssEpisodes(urls, { persist }) {
  const getters = store.getters
  // Downloaded episodes play from their files
  const downloads = getters.getEnableDownloads ? getters.getYtDlpDownloads : {}
  const pendingUrls = urls.filter(url => findExternalMediaDownload(downloads, url) === null)
  if (pendingUrls.length === 0) return

  preloadYtDlpPlaybackSources(pendingUrls, {
    concurrency: getters.getYtDlpPreloadConcurrency,
    loadSource: url => {
      // The queued episodes wait while the network is metered, and preload again once it isn't
      if (arePreloadsPausedByNetwork()) return null
      // Like opening the episode, so it finds the metadata, with the settings of when its turn comes
      const useAuthentication = usesYtDlpCookiesFor(getters.getYtDlpCookieUses, 'playback')
      return preloadExternalYtDlpPlaybackInfo(url, useAuthentication, { cacheKey: buildYtDlpPlaybackCacheKey(getters), persist, mediaFile: true })
    },
  }).catch(error => {
    console.warn('Could not preload upcoming RSS episodes', error)
  })
}
