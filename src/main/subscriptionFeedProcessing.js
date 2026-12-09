import { Mixins, Utils, YT } from 'youtubei.js'
import { createLocalFeedParsers } from '../renderer/helpers/api/local-feed-parsers.js'
import { withYouTubeTextLanguage } from '../renderer/helpers/youtube-text.js'
import { parseSubscriptionRss } from '../renderer/helpers/api/feed-rss.js'
import { getEmptyLiveContinuation } from '../subscriptionBackgroundRequests.js'

/**
 * Parse foreground responses in the same process as hidden-window refreshes.
 * @param {object} input
 * @param {string} [input.language] the YouTube `hl` code that the response's text is in
 */
export function processSubscriptionFeed({ language = 'en', ...input }) {
  // Parsing is synchronous, so the language can't leak into other feeds
  return withYouTubeTextLanguage(language, () => parseSubscriptionFeed(input))
}

function parseSubscriptionFeed({ format, data: serializedData, text, feedType, channelId, channelName, hideMembersOnly = true, preferOriginalChannelNames = false }) {
  if (format === 'rss') return parseSubscriptionRss(text, channelId)
  const data = JSON.parse(serializedData)
  const parsers = createLocalFeedParsers(isMembersOnly => isMembersOnly && hideMembersOnly, () => preferOriginalChannelNames)
  if (format === 'localContinuation') {
    return {
      videos: parsers.parseLocalChannelVideos(new Mixins.Feed(null, { data }).videos, channelId, channelName),
      continuation: getEmptyLiveContinuation(data),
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
