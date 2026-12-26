import { findPlatformChannel } from '../../platforms/index.js'
import { getPlatformChannelRoute } from '../../platforms/routes.js'
import { takeTimestamp } from './share.js'
export { isExternalMediaUrl, isYouTubeMediaUrl, shouldOpenExternalMediaUrl } from './externalMediaUrlChecks.js'

/**
 * The in-app page of a URL from another site: the channel page for channels of
 * the platforms the user uses, which yt-dlp would play as their live stream or
 * first upload, and yt-dlp playback for everything else. Media starts at the
 * moment the link names in the way its site does, and the history and
 * playlists keep the link without it, like those of YouTube videos.
 * @param {string} url
 * @param {string[]} disabledPlatforms the platforms the user doesn't use
 */
export function getExternalUrlRoute(url, disabledPlatforms) {
  const channel = findPlatformChannel(url)
  if (channel && !disabledPlatforms.includes(channel.platform)) return getPlatformChannelRoute(channel.platform, channel.id)
  const timestamp = takeTimestamp(url)
  return {
    path: '/external-media',
    query: timestamp ? { url: timestamp.url, timestamp: String(timestamp.seconds) } : { url }
  }
}
