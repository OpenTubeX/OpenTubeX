// @ts-check
import { twitchGqlData } from './twitchGql.js'
import { count, dateTimestamp, httpsUrl, sortNewestFirst } from './platforms/normalize.js'
import {
  getTwitchChannelUrl,
  isTwitchLogin,
  TWITCH_CATEGORY_PATTERN,
  TWITCH_ID_PATTERN,
  TWITCH_LIVE_AUTOPLAY_QUERY,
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
/** Channels per request for the channels they stream together with */
const COLLABORATION_BATCH_SIZE = 100
/**
 * The Stream Together sessions of the channels in the variable `$ids`. Each
 * session lists all of its channels, also the one it's asked for.
 */
const COLLABORATION_FIELD = 'guestStarChannelCollaboration(options: { channelIDs: $ids }) { id session { guests { user { ' +
  'id login displayName profileImageURL(width: 70) stream { viewersCount collaborationViewersCount } } } } }'

/**
 * @typedef {{ collaborators: import('./platforms/types.js').PlatformCollaborator[], collaborationViewerCount?: number }} TwitchCollaboration
 */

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
 * The page of a live stream that plays on its own in a background tab.
 * @param {unknown} login
 * @param {unknown} streamId
 * @returns {{ path: string, query: Record<string, string> } | null}
 */
export function getTwitchLiveAutoplayRoute(login, streamId) {
  const target = getTwitchLiveNotificationTarget(login, streamId)
  return target && { path: target.path, query: { ...target.query, [TWITCH_LIVE_AUTOPLAY_QUERY]: '1' } }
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
 * @typedef {object} TwitchStreamInfo
 * @property {string} [channelId]
 * @property {string} [title]
 * @property {number} [startedAt] in ms since the epoch
 * @property {number} [viewerCount]
 * @property {string} [category]
 * @property {string} [categoryId]
 * @property {import('./platforms/types.js').PlatformCollaborator[]} [collaborators]
 * @property {number} [collaborationViewerCount]
 */

/**
 * The title, start, viewers, category and fellow streamers of a channel's live
 * stream, which change while it runs, apart from the start
 * @param {Fetcher} fetcher
 * @param {string} login
 * @param {AbortSignal} [signal]
 * @param {string | null} [channelId] the channel's ID from an earlier answer, which loads
 *   the channels it streams together with in the same request
 * @returns {Promise<TwitchStreamInfo | null>} null while the channel is offline
 */
export async function fetchTwitchStreamInfo(fetcher, login, signal, channelId = null) {
  if (!isTwitchLogin(login)) return null
  const knownId = typeof channelId === 'string' && TWITCH_ID_PATTERN.test(channelId)
  const data = await twitchGqlData({
    fetcher,
    query: knownId
      ? `query($login: String!, $ids: [ID!]!) { user(login: $login) { id stream { title createdAt viewersCount game { displayName slug } } } ${COLLABORATION_FIELD} }`
      : 'query($login: String!) { user(login: $login) { id stream { title createdAt viewersCount game { displayName slug } } } }',
    variables: knownId ? { login, ids: [channelId] } : { login },
    signal
  })
  const stream = data.user?.stream
  if (!stream) return null
  const id = typeof data.user.id === 'string' && TWITCH_ID_PATTERN.test(data.user.id) ? data.user.id : null
  let collaboration = knownId && id === channelId ? parseTwitchCollaborations(data.guestStarChannelCollaboration).get(id) : undefined
  // The first answer names the channel, whose sessions load then, and so does
  // a login that another channel took over since
  if (id !== null && id !== channelId) {
    try {
      collaboration = (await fetchTwitchCollaborations(fetcher, [id], signal)).get(id)
    } catch (error) {
      // The stream shows without the channels it streams together with
      if (signal?.aborted) throw error
    }
  }
  const title = typeof stream.title === 'string' ? stream.title.trim() : ''
  const startedAt = dateTimestamp(stream.createdAt)
  const viewerCount = count(stream.viewersCount)
  return {
    ...(id === null ? {} : { channelId: id }),
    ...(title ? { title } : {}),
    ...(startedAt === null ? {} : { startedAt }),
    ...(viewerCount === undefined ? {} : { viewerCount }),
    ...category(stream.game),
    ...collaboration
  }
}

/**
 * The channels each channel streams together with, from Twitch's Stream
 * Together sessions. Channels that stream alone have no entry.
 * @param {unknown} sessions Twitch's list of the channels' sessions
 * @returns {Map<string, TwitchCollaboration>} by channel ID
 */
export function parseTwitchCollaborations(sessions) {
  /** @type {Map<string, TwitchCollaboration>} */
  const result = new Map()
  if (!Array.isArray(sessions)) return result
  for (const entry of sessions) {
    const channelId = entry?.id
    const guests = entry?.session?.guests
    if (typeof channelId !== 'string' || !TWITCH_ID_PATTERN.test(channelId) || !Array.isArray(guests)) continue
    /** @type {any} */
    let own = null
    const seen = new Set([channelId])
    /** @type {import('./platforms/types.js').PlatformCollaborator[]} */
    const collaborators = []
    for (const guest of guests) {
      const channel = parseChannel(guest?.user)
      if (!channel) continue
      if (channel.id === channelId) {
        own = guest.user
        continue
      }
      if (seen.has(channel.id)) continue
      seen.add(channel.id)
      // Guests can take part in the stream without their own
      const viewerCount = count(guest.user.stream?.viewersCount)
      collaborators.push({
        id: channel.id,
        name: channel.name,
        url: getTwitchChannelUrl(channel.login),
        ...(channel.avatar ? { avatar: channel.avatar } : {}),
        ...(viewerCount === undefined ? {} : { viewerCount })
      })
    }
    // A session that doesn't list the channel isn't about its stream
    if (own === null || collaborators.length === 0) continue
    // Without Twitch's total, only a sum of every channel's viewers is one.
    // Guests without their own stream have none.
    const counts = [count(own.stream?.viewersCount), ...collaborators.map(collaborator => collaborator.viewerCount)]
    const known = own.stream && guests.every(guest => !guest?.user?.stream || count(guest.user.stream.viewersCount) !== undefined)
    const total = count(own.stream?.collaborationViewersCount) ??
      (known ? counts.reduce((/** @type {number} */ sum, value) => sum + (value ?? 0), 0) : undefined)
    result.set(channelId, { collaborators, ...(total === undefined ? {} : { collaborationViewerCount: total }) })
  }
  return result
}

/**
 * Loads the channels each channel streams together with.
 * @param {Fetcher} fetcher
 * @param {string[]} channelIds
 * @param {AbortSignal} [signal]
 * @returns {Promise<Map<string, TwitchCollaboration>>} by channel ID, for the channels that stream together
 */
export async function fetchTwitchCollaborations(fetcher, channelIds, signal) {
  const ids = [...new Set(channelIds)].filter(id => TWITCH_ID_PATTERN.test(id))
  const pages = await Promise.all(batches(ids, COLLABORATION_BATCH_SIZE).map(async batch => {
    const data = await twitchGqlData({ fetcher, query: `query($ids: [ID!]!) { ${COLLABORATION_FIELD} }`, variables: { ids: batch }, signal })
    if (!Array.isArray(data.guestStarChannelCollaboration)) throw new Error('Twitch returned no Stream Together sessions')
    return parseTwitchCollaborations(data.guestStarChannelCollaboration)
  }))
  return new Map(pages.flatMap(page => [...page]))
}

/**
 * The live streams with the channels they stream together with.
 * @template {TwitchFeedItem} T
 * @param {T[]} items
 * @param {Map<string, TwitchCollaboration>} collaborations by channel ID
 * @returns {T[]}
 */
export function withTwitchCollaborations(items, collaborations) {
  if (collaborations.size === 0) return items
  return items.map(item => {
    const collaboration = item.isLive ? collaborations.get(item.channelId) : undefined
    return collaboration ? { ...item, ...collaboration } : item
  })
}

/**
 * Loads the channels the live streams among the items stream together with.
 * When that fails, the items show without them.
 * @template {TwitchFeedItem} T
 * @param {Fetcher} fetcher
 * @param {T[]} items
 * @param {AbortSignal} [signal]
 * @returns {Promise<T[]>}
 */
export async function addTwitchCollaborations(fetcher, items, signal) {
  const ids = items.flatMap(item => item.isLive ? [item.channelId] : [])
  if (ids.length === 0) return items
  try {
    return withTwitchCollaborations(items, await fetchTwitchCollaborations(fetcher, ids, signal))
  } catch (error) {
    if (signal?.aborted) throw error
    return items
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
 * @returns {Promise<{ users: any[], sessions: unknown }>} the users Twitch knows, and their
 *   Stream Together sessions where the query asks for them
 */
async function requestTwitchUsers(fetcher, query, ids, signal) {
  const data = await twitchGqlData({ fetcher, query, variables: { ids }, signal })
  // Deleted channels are null entries, but without the list nothing was checked
  if (!Array.isArray(data.users)) throw new Error('Twitch returned no channels')
  return { users: data.users.filter(Boolean), sessions: data.guestStarChannelCollaboration }
}

/**
 * @param {string[]} ids
 * @param {number} [size]
 */
function batches(ids, size = BATCH_SIZE) {
  const result = []
  for (let index = 0; index < ids.length; index += size) {
    result.push(ids.slice(index, index + size))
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
 * @param {{ liveOnly?: boolean, collaborations?: boolean, signal?: AbortSignal }} [options] `liveOnly`
 *   skips videos and clips, and `collaborations` adds the channels each live stream streams together with
 * @returns {Promise<{ channels: TwitchChannel[], feed: TwitchFeed, failed: string[], failedClips: string[] }>}
 */
export async function fetchTwitchChannels(fetcher, ids, { liveOnly = false, collaborations = false, signal } = {}) {
  const validIds = [...new Set(ids)].filter(id => TWITCH_ID_PATTERN.test(id))
  const usersField = `users(ids: $ids) { ${CHANNEL_FIELDS} ${STREAM_FIELDS} ${liveOnly ? '' : `${VIDEO_FIELDS} ${CLIP_FIELDS}`} }`
  const query = `query($ids: [ID!]!) { ${usersField} ${collaborations ? COLLABORATION_FIELD : ''} }`
  const responses = await Promise.all(batches(validIds).map(batch => requestTwitchUsers(fetcher, query, batch, signal)))
  let users = responses.flatMap(response => response.users)
  // The streams still show when their sessions failed
  const sessions = new Map(responses.flatMap(response => [...parseTwitchCollaborations(response.sessions)]))
  const incomplete = liveOnly ? [] : users.filter(user => listFailed(user.videos) || listFailed(user.clips))
  /** @type {Map<string, any>} */
  const retried = new Map()
  await Promise.all(batches(incomplete.map(user => user.id)).map(async batch => {
    try {
      for (const user of (await requestTwitchUsers(fetcher, `query($ids: [ID!]!) { ${usersField} }`, batch, signal)).users) retried.set(user.id, user)
    } catch (error) {
      // The lists that failed stay failed
      if (signal?.aborted) throw error
    }
  }))
  // Each list from the response that has it, the videos with the stream whose archive they leave out
  users = users.map(user => {
    const again = incomplete.includes(user) && retried.get(user.id)
    if (!again) return user
    // The sessions belong to the stream of the first response
    if (!listFailed(again.videos) && again.stream?.id !== user.stream?.id) sessions.delete(user.id)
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
      live: withTwitchCollaborations(parsed.flatMap(result => result.feed.live), sessions).sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0)),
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
