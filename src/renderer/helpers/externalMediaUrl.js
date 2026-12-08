import { findPlatformChannel, getPlatformChannelRoute } from '../../platforms/index.js'
export { isExternalMediaUrl, isYouTubeMediaUrl, shouldOpenExternalMediaUrl } from './externalMediaUrlChecks.js'

/**
 * The in-app page of a URL from another site: the channel page for channels of
 * the platforms the user uses, which yt-dlp would play as their live stream or
 * first upload, and yt-dlp playback for everything else.
 * @param {string} url
 * @param {string[]} disabledPlatforms the platforms the user doesn't use
 */
export function getExternalUrlRoute(url, disabledPlatforms) {
  const channel = findPlatformChannel(url)
  return channel && !disabledPlatforms.includes(channel.platform)
    ? getPlatformChannelRoute(channel.platform, channel.id)
    : { path: '/external-media', query: { url } }
}
