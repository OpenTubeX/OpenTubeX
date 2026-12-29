import store from '../../store/index'
import { findExternalMediaDownload } from '../downloadPlayback'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../restricted-playback'
import { isRssFeedMediaUrl } from '../rssFeeds'
import { supportsYtDlp } from '../ytDlpCapabilities'
import { usesYtDlpCookiesFor } from '../../../ytDlpCookieUses'
import { arePreloadsPausedByNetwork } from './networkQualityLimit'
import { preloadExternalYtDlpPlaybackInfo } from './ytDlpPlayback'
import { buildYtDlpPlaybackCacheKey, preloadYtDlpPlaybackSources, selectRssPreloadUrls } from './ytDlpPlaybackPreload'

/**
 * Whether upcoming RSS episodes preload now
 */
function canPreloadRssEpisodes() {
  const getters = store.getters
  // iOS keeps no metadata of media from other sites, see cacheExternalPlaybackInfo
  return supportsYtDlp && !process.env.IS_IOS && getters.getEnableRssFeeds && getters.getRssPreloadCount > 0 &&
    !arePreloadsPausedByNetwork(getters)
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
  if (!canPreloadRssEpisodes()) return []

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
 * @param {{ persist: boolean, isUpcoming: (url: string) => boolean }} options `persist` keeps the
 *   metadata for later app sessions, and `isUpcoming` tells whether an episode still plays next
 */
export function preloadRssEpisodes(urls, { persist, isUpcoming }) {
  const getters = store.getters
  // Downloaded episodes play from their files
  const downloads = getters.getEnableDownloads ? getters.getYtDlpDownloads : {}
  const pendingUrls = urls.filter(url => findExternalMediaDownload(downloads, url) === null)
  if (pendingUrls.length === 0) return

  preloadYtDlpPlaybackSources(pendingUrls, {
    concurrency: getters.getYtDlpPreloadConcurrency,
    loadSource: url => {
      // Episodes still waiting when preloading stops, such as while the network is metered, or that
      // left the queue meanwhile, don't contact their hosts. They preload again once they can.
      // Extractions that already run finish.
      const canPreload = () => canPreloadRssEpisodes() && isUpcoming(url)
      if (!canPreload()) return null
      // Like opening the episode, so it finds the metadata, with the settings of when its turn comes
      const useAuthentication = usesYtDlpCookiesFor(getters.getYtDlpCookieUses, 'playback') && hasConfiguredRestrictedPlaybackAuthentication(getters)
      return preloadExternalYtDlpPlaybackInfo(url, useAuthentication, { cacheKey: buildYtDlpPlaybackCacheKey(getters), persist, mediaFile: true }, canPreload)
    },
  }).catch(error => {
    console.warn('Could not preload upcoming RSS episodes', error)
  })
}
