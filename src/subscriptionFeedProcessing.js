import { Mixins, Utils, YT } from 'youtubei.js'
import { createInvidiousFeedParsers } from './renderer/helpers/api/invidious-feed-parsers.js'
import { createLocalFeedParsers } from './renderer/helpers/api/local-feed-parsers.js'
import { withYouTubeTextLanguage } from './renderer/helpers/youtube-text.js'
import { parseSubscriptionRss } from './renderer/helpers/api/feed-rss.js'
import { getEmptyLiveContinuation } from './subscriptionBackgroundRequests.js'

/**
 * Parses subscription feed responses off the UI thread (in the Electron utility
 * process or a Web Worker on Capacitor).
 * @param {object} input
 * @param {string} [input.language] the YouTube `hl` code that the response's text is in
 */
export function processSubscriptionFeed({ language = 'en', ...input }) {
  // Parsing is synchronous, so the language can't leak into other feeds
  return withYouTubeTextLanguage(language, () => parseSubscriptionFeed(input))
}

function parseSubscriptionFeed({
  format,
  data: serializedData,
  text,
  payload,
  feedType,
  channelId,
  channelName,
  instanceUrl = '',
  proxyImages = true,
  timestamp,
  hideMembersOnly = true,
  preferOriginalChannelNames = false
}) {
  if (format === 'rss') return parseSubscriptionRss(text, channelId)
  if (format === 'backgroundPayload') {
    if (payload?.backgroundFormat === 'rss') {
      return { entries: parseSubscriptionRss(payload.text, channelId).videos }
    }
    if (payload?.backgroundFormat?.startsWith('local')) {
      const parsers = createLocalFeedParsers(
        isMembersOnly => isMembersOnly && hideMembersOnly,
        () => preferOriginalChannelNames
      )
      return {
        entries: withYouTubeTextLanguage(payload.language ?? 'en', () =>
          parsers.normalizeLocalSubscriptionFeed(feedType, payload, channelId, timestamp))
      }
    }
    const parsers = createInvidiousFeedParsers(() => instanceUrl, () => proxyImages)
    return {
      entries: parsers.normalizeInvidiousSubscriptionFeed(feedType, payload, channelId)
    }
  }
  const data = typeof serializedData === 'string' ? JSON.parse(serializedData) : serializedData
  const parsers = createLocalFeedParsers(isMembersOnly => isMembersOnly && hideMembersOnly, () => preferOriginalChannelNames)
  if (format === 'localContinuation') {
    return {
      videos: parsers.parseLocalChannelVideos(new Mixins.Feed(null, { data }).videos, channelId, channelName),
      continuation: getEmptyLiveContinuation(data),
    }
  }
  if (format === 'localPlaylist') {
    try {
      const playlist = new YT.Playlist(null, { success: true, status_code: 200, data })
      return {
        videos: parsers.parseLocalPlaylistVideos(playlist.items, channelId),
      }
    } catch (error) {
      if (error?.info?.type === 'Alert' && error.info.alert_type === 'ERROR') {
        return { alert: { message: error.message, type: 'Alert', alert_type: 'ERROR' } }
      }
      throw error
    }
  }
  try {
    const channel = new YT.Channel(null, { data })
    if (feedType === 'collaborations') return { videos: parsers.parseLocalChannelCollaborations(channel.videos, channelId) }
    const suffix = { videos: '/videos', live: '/streams', posts: '/posts' }[feedType]
    const selected = channel.current_tab?.endpoint.metadata.url?.endsWith(suffix)
    if (feedType === 'posts') return { posts: selected ? parsers.parseLocalCommunityPosts(channel) : [] }
    const { id = channelId, name, thumbnailUrl, handle } = parsers.parseLocalChannelHeader(channel, true)
    return {
      channelId: id,
      name,
      thumbnailUrl,
      handle,
      videos: selected ? parsers.parseLocalChannelVideos(channel.videos, id, name) : [],
      needsUploadsPlaylist: feedType === 'videos' && !selected && !!channel.metadata.music_artist_name,
      continuation: feedType === 'live' && selected ? getEmptyLiveContinuation(data) : null,
    }
  } catch (error) {
    // Keeps YouTube's reason, such as a termination for violating its guidelines
    if (error instanceof Utils.ChannelError) return { alert: error.message }
    throw error
  }
}
