import store from '../store/index'
import { findPlatformChannel } from '../../platforms/index.js'
import { parsePlatformChannelKey } from '../../platforms/routes.js'
import { waitForRequest } from './api/requestWait.js'
import { externalMediaPlaylistEntry, getExternalMediaHistoryId } from './externalMediaHistory'
import { ytDlp } from './ytDlp'

/** @param {unknown} value */
export function webUrl(value) {
  const url = URL.parse(/** @type {string} */ (value))
  return url?.protocol === 'https:' || url?.protocol === 'http:' ? url.href : ''
}

/** @param {unknown} value yt-dlp's `YYYYMMDD` date */
export function ytDlpDate(value) {
  if (typeof value !== 'string' || !/^\d{8}$/.test(value)) return null
  const time = Date.parse(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}T00:00:00Z`)
  return Number.isFinite(time) ? time : null
}

/**
 * The playlist entry of media from another site shared with the app, like the
 * one its page saves: from its feed or an earlier visit, or else what
 * yt-dlp finds. The app may not be visible, so nothing asks the user.
 * @param {string} url
 * @param {AbortSignal} signal
 * @param {{ feedPages?: boolean }} [options] whether a feed item's page counts
 * like its media file, as for the item's links in the app, which play it like
 * its card. Shares only take media files, as yt-dlp tells whether a page has
 * playable media that isn't live.
 * @returns {Promise<object | null>} null for live streams, which play from their channel's address
 * @throws {Error} when yt-dlp can't read the media
 */
export async function loadSharedMediaEntry(url, signal, { feedPages = false } = {}) {
  const videoId = getExternalMediaHistoryId(url)
  if (videoId === null) return null

  // Loaded only for such media, as the feeds are large
  const { findRssFeedItem, loadRssFeedCache } = await import('./rssFeeds')
  await loadRssFeedCache().catch(error => console.error('Failed to read the cached feeds', error))
  // Live streams play from their channel's address, which no entry takes.
  const feedItem = findRssFeedItem(url, !feedPages || findPlatformChannel(url) !== null)
  if (feedItem) {
    const { item, feed } = feedItem
    return externalMediaPlaylistEntry({
      url,
      title: item.title,
      author: feed?.title || item.author,
      thumbnail: webUrl(item.thumbnail),
      published: item.published,
      duration: item.duration,
    })
  }

  await store.dispatch('ensureHistoryEntries', [videoId]).catch(error => console.error('Failed to read the watch history', error))
  const record = store.getters.getHistoryCacheById[videoId]
  // Records of positions saved before the history had them take the address as their title.
  if (record?.title && record.title !== videoId && !record.isLive) {
    const creator = parsePlatformChannelKey(record.authorId)
    return externalMediaPlaylistEntry({
      url,
      title: record.title,
      author: record.author,
      platform: creator?.platform ?? null,
      channelId: creator?.id ?? null,
      thumbnail: webUrl(record.thumbnail),
      published: record.published,
      duration: record.lengthSeconds,
      viewCount: record.viewCount,
    })
  }

  // Reading the media can't be canceled, but nothing waits for it then
  const info = await waitForRequest(ytDlp.ytDlpGetPlaybackInfo(url, false, false), signal)
  if (info === null) throw new Error('yt-dlp is not available')
  if ('error' in info) throw new Error(info.error)
  const channel = findPlatformChannel(webUrl(info.channel ? info.channelUrl : info.uploaderUrl))
  const timestamp = info.externalMetadata?.timestamp
  return externalMediaPlaylistEntry({
    url,
    title: info.title,
    author: info.channel || info.uploader || '',
    platform: channel?.platform ?? null,
    channelId: channel?.id ?? null,
    thumbnail: webUrl(info.thumbnail),
    published: Number.isFinite(timestamp) ? timestamp * 1000 : ytDlpDate(info.uploadDate),
    duration: info.duration ?? 0,
    viewCount: info.viewCount ?? undefined,
    isLive: info.isLive === true || info.liveStatus === 'is_live' || info.liveStatus === 'is_upcoming',
  })
}
