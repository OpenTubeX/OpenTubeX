// @ts-check
import { twitchGqlData } from './twitchGql.js'
import { count, dateTimestamp, httpsUrl, sortNewestFirst } from './platforms/normalize.js'
import {
  getTwitchChannelUrl,
  isTwitchLogin,
  TWITCH_CATEGORY_PATTERN,
  TWITCH_ID_PATTERN,
  TWITCH_STREAM_ID_PATTERN
} from './twitchUrls.js'

/** Channels per request. Twitch answers more, but its clip service starts failing. */
const BATCH_SIZE = 20
const VIDEOS_PER_CHANNEL = 10
const CLIPS_PER_CHANNEL = 5

const CLIP_SLUG_PATTERN = /^[\w-]{1,100}$/

export const STREAM_FIELDS = 'stream { id title createdAt viewersCount previewImageURL(width: 640, height: 360) game { displayName slug } archiveVideo { id } }'
const CHANNEL_FIELDS = 'id login displayName profileImageURL(width: 300)'
/**
 * When a video is deleted, its preview strip, the parts muted for copyrighted
 * music, and its chapters, which start where the stream changed its category
 */
export const VIDEO_DETAIL_FIELDS = 'deletedAt animatedPreviewURL muteInfo { mutedSegmentConnection { nodes { offset duration } } } ' +
  'moments(momentRequestType: VIDEO_CHAPTER_MARKERS) { edges { node { description positionMilliseconds details { ... on GameChangeMomentDetails { game { displayName boxArtURL(width: 54, height: 72) } } } } } }'
const VIDEO_FIELDS = `videos(first: ${VIDEOS_PER_CHANNEL}, sort: TIME) { edges { node { id title publishedAt lengthSeconds viewCount previewThumbnailURL(width: 640, height: 360) game { displayName } ${VIDEO_DETAIL_FIELDS} } } }`
const CLIP_FIELDS = `clips(first: ${CLIPS_PER_CHANNEL}, criteria: { period: LAST_WEEK, sort: VIEWS_DESC }) { edges { node { slug title createdAt durationSeconds viewCount thumbnailURL(width: 480, height: 272) game { displayName } } } }`

/**
 * @typedef {{ id: string, login: string, name: string, avatar?: string }} TwitchChannel
 * @typedef {import('./platforms/types.js').PlatformItem} TwitchFeedItem
 * `archiveId` is the video that records a live stream
 * @typedef {{ live: TwitchFeedItem[], videos: TwitchFeedItem[], clips: TwitchFeedItem[] }} TwitchFeed
 * @typedef {(url: string, options: RequestInit) => Promise<Response>} Fetcher
 */

/**
 * Where the notification about a live stream leads. The stream is part of the
 * target, so that dismissing the notification about one broadcast doesn't
 * dismiss the ones about later broadcasts of the channel.
 * @param {unknown} login
 * @param {unknown} streamId
 * @returns {{ kind: 'live', path: string, query: { url: string, stream: string } } | null}
 */
export function getTwitchLiveNotificationTarget(login, streamId) {
  if (!isTwitchLogin(login) || typeof streamId !== 'string' || !TWITCH_STREAM_ID_PATTERN.test(streamId)) return null
  return { kind: 'live', path: '/external-media', query: { url: getTwitchChannelUrl(login.toLowerCase()), stream: streamId } }
}

/**
 * The game or topic of an item, and the slug of its page where Twitch sends it
 * @param {any} game
 * @returns {{ category?: string, categoryId?: string }}
 */
function category(game) {
  if (typeof game?.displayName !== 'string' || !game.displayName) return {}
  return {
    category: game.displayName,
    ...(typeof game.slug === 'string' && TWITCH_CATEGORY_PATTERN.test(game.slug) ? { categoryId: game.slug } : {})
  }
}

/**
 * The title, start, viewers and category of a channel's live stream, which
 * change while it runs, apart from the start
 * @param {Fetcher} fetcher
 * @param {string} login
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ title?: string, startedAt?: number, viewerCount?: number, category?: string, categoryId?: string } | null>}
 *   null while the channel is offline. `startedAt` is in ms since the epoch.
 */
export async function fetchTwitchStreamInfo(fetcher, login, signal) {
  if (!isTwitchLogin(login)) return null
  const data = await twitchGqlData({
    fetcher,
    query: 'query($login: String!) { user(login: $login) { stream { title createdAt viewersCount game { displayName slug } } } }',
    variables: { login },
    signal
  })
  const stream = data.user?.stream
  if (!stream) return null
  const title = typeof stream.title === 'string' ? stream.title.trim() : ''
  const startedAt = dateTimestamp(stream.createdAt)
  const viewerCount = count(stream.viewersCount)
  return {
    ...(title ? { title } : {}),
    ...(startedAt === null ? {} : { startedAt }),
    ...(viewerCount === undefined ? {} : { viewerCount }),
    ...category(stream.game)
  }
}

/**
 * @param {any} user
 * @returns {TwitchChannel | null}
 */
export function parseChannel(user) {
  if (typeof user?.id !== 'string' || !TWITCH_ID_PATTERN.test(user.id) || !isTwitchLogin(user.login)) return null
  const avatar = httpsUrl(user.profileImageURL)
  return {
    id: user.id,
    login: user.login.toLowerCase(),
    name: typeof user.displayName === 'string' && user.displayName.trim() ? user.displayName.trim() : user.login,
    ...(avatar ? { avatar } : {})
  }
}

/**
 * @param {any} connection
 * @returns {any[]}
 */
function nodes(connection) {
  return Array.isArray(connection?.edges) ? connection.edges.map(edge => edge?.node).filter(Boolean) : []
}

/**
 * The items of a channel. Its archive of the running broadcast is left out,
 * since the stream itself is listed.
 * @param {any} user
 * @returns {{ channel: TwitchChannel, feed: TwitchFeed } | null}
 */
export function parseTwitchUser(user) {
  const channel = parseChannel(user)
  if (!channel) return null
  const base = { platform: 'twitch', author: channel.name, channelId: channel.id }

  const stream = user.stream
  const runningArchive = typeof stream?.archiveVideo?.id === 'string' && TWITCH_ID_PATTERN.test(stream.archiveVideo.id)
    ? stream.archiveVideo.id
    : undefined
  /** @type {TwitchFeedItem[]} */
  const live = typeof stream?.id === 'string' && TWITCH_STREAM_ID_PATTERN.test(stream.id)
    ? [{
        ...base,
        id: stream.id,
        isLive: true,
        url: getTwitchChannelUrl(channel.login),
        title: typeof stream.title === 'string' && stream.title.trim() ? stream.title.trim() : channel.name,
        thumbnail: httpsUrl(stream.previewImageURL),
        published: dateTimestamp(stream.createdAt),
        ...(count(stream.viewersCount) === undefined ? {} : { viewCount: count(stream.viewersCount) }),
        ...category(stream.game),
        ...(runningArchive ? { archiveId: runningArchive } : {})
      }]
    : []

  const videos = nodes(user.videos).flatMap(video => video.id === runningArchive ? [] : parseTwitchVideo(video, channel))
  const clips = nodes(user.clips).flatMap(clip => parseTwitchClip(clip, channel))
  return { channel, feed: { live, videos, clips } }
}

/**
 * The chapters of a video, only when it has more than one
 * @param {any} video
 * @returns {{ chapters?: import('./platforms/types.js').PlatformChapter[] }}
 */
function chapters(video) {
  const length = count(video.lengthSeconds)
  /** @type {import('./platforms/types.js').PlatformChapter[]} */
  const list = []
  for (const moment of nodes(video.moments)) {
    const milliseconds = count(moment.positionMilliseconds)
    const game = moment.details?.game
    const name = typeof game?.displayName === 'string' && game.displayName.trim() ? game.displayName : moment.description
    if (milliseconds === undefined || typeof name !== 'string' || !name.trim()) continue
    const startSeconds = Math.floor(milliseconds / 1000)
    // Each chapter ends where the next starts, so markers out of order or past the end are left out
    if ((list.length > 0 && startSeconds <= list[list.length - 1].startSeconds) || (length !== undefined && startSeconds >= length)) continue
    const image = httpsUrl(game?.boxArtURL)
    list.push({ title: name.trim(), startSeconds, ...(image ? { image } : {}) })
  }
  return list.length > 1 ? { chapters: list } : {}
}

/**
 * How long the muted parts of a video are together
 * @param {any} video
 * @returns {{ mutedSeconds?: number }}
 */
function mutedSeconds(video) {
  const length = count(video.lengthSeconds) ?? Infinity
  const segments = Array.isArray(video.muteInfo?.mutedSegmentConnection?.nodes) ? video.muteInfo.mutedSegmentConnection.nodes : []
  // Overlapping segments count once
  const ranges = segments
    .map(segment => [count(segment?.offset), count(segment?.duration)])
    .filter(([offset, duration]) => offset !== undefined && duration !== undefined && duration > 0)
    .map(([offset, duration]) => [offset, Math.min(offset + duration, length)])
    .sort((a, b) => a[0] - b[0])
  let total = 0
  let end = 0
  for (const [start, stop] of ranges) {
    total += Math.max(stop - Math.max(start, end), 0)
    end = Math.max(end, stop)
  }
  return total > 0 ? { mutedSeconds: total } : {}
}

/**
 * @param {any} video
 * @param {TwitchChannel} channel
 * @returns {TwitchFeedItem[]}
 */
export function parseTwitchVideo(video, channel) {
  if (typeof video?.id !== 'string' || !TWITCH_ID_PATTERN.test(video.id)) return []
  const expires = dateTimestamp(video.deletedAt)
  const previewStrip = httpsUrl(video.animatedPreviewURL)
  return [{
    platform: 'twitch',
    author: channel.name,
    channelId: channel.id,
    id: video.id,
    url: `https://www.twitch.tv/videos/${video.id}`,
    title: typeof video.title === 'string' && video.title.trim() ? video.title.trim() : channel.name,
    thumbnail: httpsUrl(video.previewThumbnailURL),
    published: dateTimestamp(video.publishedAt ?? video.createdAt),
    ...(count(video.lengthSeconds) === undefined ? {} : { duration: count(video.lengthSeconds) }),
    ...(count(video.viewCount) === undefined ? {} : { viewCount: count(video.viewCount) }),
    ...category(video.game),
    ...chapters(video),
    ...mutedSeconds(video),
    ...(expires === null ? {} : { expires }),
    ...(previewStrip ? { previewStrip } : {})
  }]
}

/**
 * @param {any} clip
 * @param {TwitchChannel} channel
 * @returns {TwitchFeedItem[]}
 */
export function parseTwitchClip(clip, channel) {
  if (typeof clip?.slug !== 'string' || !CLIP_SLUG_PATTERN.test(clip.slug)) return []
  return [{
    platform: 'twitch',
    author: channel.name,
    channelId: channel.id,
    id: clip.slug,
    url: `https://www.twitch.tv/${channel.login}/clip/${clip.slug}`,
    title: typeof clip.title === 'string' && clip.title.trim() ? clip.title.trim() : channel.name,
    thumbnail: httpsUrl(clip.thumbnailURL),
    published: dateTimestamp(clip.createdAt),
    ...(count(clip.durationSeconds) === undefined ? {} : { duration: count(clip.durationSeconds) }),
    ...(count(clip.viewCount) === undefined ? {} : { viewCount: count(clip.viewCount) }),
    ...category(clip.game)
  }]
}

/**
 * @param {Fetcher} fetcher
 * @param {string} query
 * @param {string[]} ids at most a batch
 * @param {AbortSignal} [signal]
 * @returns {Promise<any[]>} the users Twitch knows
 */
async function requestTwitchUsers(fetcher, query, ids, signal) {
  const users = (await twitchGqlData({ fetcher, query, variables: { ids }, signal })).users
  // Deleted channels are null entries, but without the list nothing was checked
  if (!Array.isArray(users)) throw new Error('Twitch returned no channels')
  return users.filter(Boolean)
}

/**
 * @param {string[]} ids
 */
function batches(ids) {
  const result = []
  for (let index = 0; index < ids.length; index += BATCH_SIZE) {
    result.push(ids.slice(index, index + BATCH_SIZE))
  }
  return result
}

/**
 * @param {any} connection a list of videos or clips, which Twitch sends as null when it failed
 */
function listFailed(connection) {
  return !Array.isArray(connection?.edges)
}

/**
 * Loads the channels in batches. Channels that Twitch doesn't know anymore,
 * for example because they were deleted, have no result.
 *
 * Twitch now and then fails the videos or clips of a channel and still sends
 * the rest, its clips in particular for about one channel in ten. Those
 * channels load again once, after the others. `failed` lists the channels
 * whose videos fail again, whose items are unknown then, and `failedClips`
 * the other ones whose clips fail again.
 * @param {Fetcher} fetcher
 * @param {string[]} ids
 * @param {{ liveOnly?: boolean, signal?: AbortSignal }} [options] `liveOnly` skips videos and clips
 * @returns {Promise<{ channels: TwitchChannel[], feed: TwitchFeed, failed: string[], failedClips: string[] }>}
 */
export async function fetchTwitchChannels(fetcher, ids, { liveOnly = false, signal } = {}) {
  const validIds = [...new Set(ids)].filter(id => TWITCH_ID_PATTERN.test(id))
  const query = `query($ids: [ID!]) { users(ids: $ids) { ${CHANNEL_FIELDS} ${STREAM_FIELDS} ${liveOnly ? '' : `${VIDEO_FIELDS} ${CLIP_FIELDS}`} } }`
  let users = (await Promise.all(batches(validIds).map(batch => requestTwitchUsers(fetcher, query, batch, signal)))).flat()
  const incomplete = liveOnly ? [] : users.filter(user => listFailed(user.videos) || listFailed(user.clips))
  /** @type {Map<string, any>} */
  const retried = new Map()
  await Promise.all(batches(incomplete.map(user => user.id)).map(async batch => {
    try {
      for (const user of await requestTwitchUsers(fetcher, query, batch, signal)) retried.set(user.id, user)
    } catch (error) {
      // The lists that failed stay failed
      if (signal?.aborted) throw error
    }
  }))
  // Each list from the response that has it, the videos with the stream whose archive they leave out
  users = users.map(user => {
    const again = incomplete.includes(user) && retried.get(user.id)
    if (!again) return user
    return {
      ...again,
      ...(listFailed(again.videos) ? { stream: user.stream, videos: user.videos } : {}),
      clips: listFailed(again.clips) ? user.clips : again.clips
    }
  })

  const parsed = users.flatMap(user => {
    const result = parseTwitchUser(user)
    return result ? [{ ...result, user }] : []
  })
  const failed = liveOnly ? [] : parsed.filter(({ user }) => listFailed(user.videos))
  return {
    channels: parsed.map(result => result.channel),
    feed: {
      live: parsed.flatMap(result => result.feed.live).sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0)),
      videos: sortNewestFirst(parsed.flatMap(result => result.feed.videos)),
      clips: sortNewestFirst(parsed.flatMap(result => result.feed.clips))
    },
    failed: failed.map(({ channel }) => channel.id),
    failedClips: liveOnly
      ? []
      : parsed.filter(result => !failed.includes(result) && listFailed(result.user.clips)).map(({ channel }) => channel.id)
  }
}

/** Stream IDs kept per channel, so that a stream is announced once */
const KNOWN_STREAMS_PER_CHANNEL = 20

/**
 * Records the live streams of the followed channels and returns the ones that
 * started since the last check. The first check of a channel only records its
 * stream, so following a channel that is live announces nothing.
 * @param {Record<string, string[]>} known stream IDs by channel ID, updated in place
 * @param {string[]} channelIds the followed channels that were checked
 * @param {TwitchFeedItem[]} live their live streams
 * @returns {TwitchFeedItem[]}
 */
export function takeNewTwitchStreams(known, channelIds, live) {
  const followed = new Set(channelIds)
  for (const channelId of Object.keys(known)) {
    if (!followed.has(channelId)) delete known[channelId]
  }
  const fresh = []
  for (const channelId of followed) {
    const streams = live.filter(stream => stream.channelId === channelId)
    const previous = Array.isArray(known[channelId]) ? known[channelId] : null
    if (previous) fresh.push(...streams.filter(stream => !previous.includes(stream.id)))
    // Streams that drop out of a response for a moment aren't announced again
    known[channelId] = [...new Set([...streams.map(stream => stream.id), ...previous ?? []])].slice(0, KNOWN_STREAMS_PER_CHANNEL)
  }
  return fresh
}

/**
 * Identifies a Twitch notification on Android, which keeps the channel with the stream.
 * @param {string} login
 * @param {string} streamId
 */
export function getTwitchNotificationId(login, streamId) {
  return `${login}/${streamId}`
}

/**
 * @param {unknown} id
 */
export function parseTwitchNotificationId(id) {
  const parts = typeof id === 'string' ? id.split('/') : []
  return parts.length === 2 ? getTwitchLiveNotificationTarget(parts[0], parts[1]) : null
}
