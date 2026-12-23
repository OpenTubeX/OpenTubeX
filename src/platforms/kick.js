// @ts-check
import { getKickChannelUrl, isKickSlug, KICK_STREAM_ID_PATTERN, parseKickChannelSlug } from '../kickUrls.js'
import { count, dateTimestamp, emptyPage, httpsUrl, text } from './normalize.js'
import { platformFetch, readPlatformResponse } from './request.js'
import { getPlatformMetadata } from './routes.js'

/**
 * Kick's official API needs an account, so this module uses the APIs of its
 * website. The one on `kick.com` names channels by their slug, and the one on
 * `web.kick.com` by a number. Only the first finds channels, so slugs are the
 * channel IDs here.
 *
 * @typedef {import('./types.js').Platform} Platform
 * @typedef {import('./types.js').PlatformChannel} PlatformChannel
 * @typedef {import('./types.js').PlatformChannelTab} PlatformChannelTab
 * @typedef {import('./types.js').PlatformFetch} PlatformFetch
 * @typedef {import('./types.js').PlatformItem} PlatformItem
 * @typedef {import('./types.js').PlatformPage} PlatformPage
 * @typedef {{ signal?: AbortSignal, perWindow?: number }} RequestOptions requests in the background have a `perWindow`, and wait until fewer started in the last window
 */

const PLATFORM = 'kick'
const CHANNELS_URL = 'https://kick.com/api/v2/channels'
const WEB_CHANNELS_URL = 'https://web.kick.com/api/v1/channels'
const VIDEO_ID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const CLIP_ID_PATTERN = /^clip_[\w-]{1,60}$/
/** The channel's number, which its later pages need too, and Kick's cursor */
const CLIPS_CONTINUATION_PATTERN = /^(\d{1,20}):([\w=+/-]{1,500})$/
/** Kick rejects shorter searches */
const MIN_SEARCH_LENGTH = 3

/**
 * Kick answers some clients only about 100 requests of an address per minute,
 * and refuses the rest until the minute is over. It answers Chromium more, but
 * the mobile apps load natively. So requests in the background are spread out,
 * and wait for the next minute once Kick refuses one. The pages the user opens
 * don't wait. On desktop, the feed and the live checks run in different
 * processes, which don't see each other's requests, so each has its own share.
 */
const RATE_WINDOW_MS = 10_000
const FEED_REQUESTS_PER_WINDOW = 35
const LIVE_CHECK_REQUESTS_PER_WINDOW = 12
const RATE_LIMIT_PAUSE_MS = 60_000
const LIVE_CHECK_CONCURRENCY = 4
/** When the requests of the last window started, the oldest first */
let requestTimes = /** @type {number[]} */ ([])
let pausedUntil = 0
/** Whether Kick also rejected a request that waited, so that others don't wait for nothing */
let keepsRejecting = false

/**
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

/**
 * Waits until a request in the background may start.
 * @param {RequestOptions} options
 */
async function takeTurn({ signal, perWindow }) {
  for (;;) {
    signal?.throwIfAborted()
    const now = Date.now()
    requestTimes = requestTimes.filter(time => now - time < RATE_WINDOW_MS)
    const wait = perWindow === undefined
      ? 0
      : Math.max(
          keepsRejecting ? 0 : pausedUntil - now,
          requestTimes.length >= perWindow ? requestTimes[requestTimes.length - perWindow] + RATE_WINDOW_MS - now : 0
        )
    if (wait <= 0) {
      requestTimes.push(now)
      return
    }
    await delay(wait, signal)
  }
}

/**
 * Loads JSON from Kick, in the background again once when it took too many requests before.
 * @param {PlatformFetch} fetch
 * @param {string} url
 * @param {RequestOptions} [options]
 * @returns {Promise<any>} null when Kick doesn't know what was asked for
 */
async function request(fetch, url, options = {}) {
  for (let repeated = false; ; repeated = true) {
    await takeTurn(options)
    const response = await platformFetch(fetch, url, { headers: { Accept: 'application/json' } }, options.signal)
    if (response.status !== 429) {
      keepsRejecting = false
      return readPlatformResponse(response, 'Kick')
    }
    if (repeated) keepsRejecting = true
    pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS
    if (keepsRejecting || options.perWindow === undefined) return readPlatformResponse(response, 'Kick')
    await response.body?.cancel()
  }
}

/**
 * Kick writes some dates like `2026-01-31 12:00:00`, in UTC.
 * @param {unknown} value
 */
function timestamp(value) {
  return dateTimestamp(typeof value === 'string' ? value.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/, '$1T$2Z') : value)
}

/**
 * @param {unknown} value the number of a channel or stream
 * @returns {string | null}
 */
function numericId(value) {
  return Number.isSafeInteger(value) && Number(value) > 0 ? String(value) : null
}

/**
 * @param {any} data a channel, whose fields searches name differently
 * @returns {PlatformChannel | null}
 */
function parseChannel(data) {
  const slug = data?.slug
  if (!isKickSlug(slug)) return null
  const user = data.user
  const avatar = httpsUrl(user?.profile_pic) || httpsUrl(user?.profilePic)
  const banner = httpsUrl(data.banner_image?.url)
  const description = text(user?.bio)
  const followerCount = /^\d+$/.test(String(data.followers_count)) ? count(Number(data.followers_count)) : undefined
  return {
    platform: PLATFORM,
    id: slug,
    name: text(user?.username) || slug,
    url: getKickChannelUrl(slug),
    ...(avatar ? { avatar } : {}),
    ...(banner ? { banner } : {}),
    ...(description ? { description } : {}),
    ...(followerCount === undefined ? {} : { followerCount })
  }
}

/**
 * What items have in common.
 * @param {{ id: string, name: string }} channel
 * @param {{ id: string, url: string, title: unknown, thumbnail: unknown, published: unknown, viewCount: unknown, category: any }} item
 * @returns {PlatformItem}
 */
function toItem(channel, { id, url, title, thumbnail, published, viewCount, category }) {
  const views = count(viewCount)
  const categoryName = text(category?.name)
  return {
    platform: PLATFORM,
    id,
    url,
    title: text(title) || channel.name,
    author: channel.name,
    channelId: channel.id,
    thumbnail: httpsUrl(thumbnail),
    published: timestamp(published),
    ...(views === undefined ? {} : { viewCount: views }),
    ...(categoryName ? { category: categoryName } : {})
  }
}

/**
 * @param {any} stream
 * @param {{ id: string, name: string }} channel
 * @param {{ thumbnail: unknown, archiveId?: string }} details
 * @returns {PlatformItem | null}
 */
function parseLiveStream(stream, channel, { thumbnail, archiveId }) {
  const id = numericId(stream?.id)
  if (id === null || !KICK_STREAM_ID_PATTERN.test(id) || stream.is_live === false) return null
  return {
    ...toItem(channel, {
      id,
      url: getKickChannelUrl(channel.id),
      title: stream.session_title,
      thumbnail,
      published: stream.start_time ?? stream.created_at,
      viewCount: stream.viewer_count ?? stream.viewers,
      category: stream.category ?? stream.categories?.[0]
    }),
    isLive: true,
    ...(archiveId ? { archiveId } : {})
  }
}

/**
 * @param {any} video
 * @param {PlatformChannel} channel
 * @returns {PlatformItem[]} empty for videos that need a subscription, and for the one that records the live stream
 */
function parseVideo(video, channel) {
  if (!VIDEO_ID_PATTERN.test(video?.id) || video.is_live === true || (video.status ?? 'public') !== 'public') return []
  const duration = count(video.duration)
  return [{
    ...toItem(channel, {
      id: video.id,
      url: `${getKickChannelUrl(channel.id)}/videos/${video.id}`,
      title: video.title,
      thumbnail: video.thumbnail?.src,
      published: video.start_time,
      viewCount: video.viewer_count,
      category: video.category
    }),
    ...(duration ? { duration } : {})
  }]
}

/**
 * @param {any} clip
 * @param {PlatformChannel} channel
 * @returns {PlatformItem[]}
 */
function parseClip(clip, channel) {
  if (!CLIP_ID_PATTERN.test(clip?.id)) return []
  const duration = count(clip.duration)
  return [{
    ...toItem(channel, {
      id: clip.id,
      url: `${getKickChannelUrl(channel.id)}/clips/${clip.id}`,
      title: clip.title,
      thumbnail: clip.thumbnail_url,
      published: clip.created_at,
      viewCount: clip.views_count,
      category: clip.category
    }),
    ...(duration ? { duration } : {})
  }]
}

/**
 * @param {PlatformItem[]} items
 * @param {string | null} [continuation]
 * @returns {PlatformPage}
 */
function itemPage(items, continuation = null) {
  return { results: items.map(item => ({ kind: 'item', item })), continuation }
}

/**
 * @param {PlatformFetch} fetch
 * @param {string} slug
 * @param {RequestOptions} [options]
 * @returns {Promise<any>} null for unknown channels
 */
function requestChannel(fetch, slug, options) {
  return isKickSlug(slug) ? request(fetch, `${CHANNELS_URL}/${slug}`, options) : Promise.resolve(null)
}

/**
 * The live stream of a channel and its past broadcasts, of which Kick lists
 * the latest 30 at once.
 * @param {PlatformFetch} fetch
 * @param {any} data the channel from Kick
 * @param {PlatformChannel} channel
 * @param {RequestOptions} [options]
 * @returns {Promise<PlatformItem[]>}
 */
async function loadVideos(fetch, data, channel, options) {
  const number = numericId(data.id)
  if (number === null) throw new Error('Kick returned a channel without its number')
  const videos = (await request(fetch, `${WEB_CHANNELS_URL}/${number}/videos`, options))?.data
  if (!Array.isArray(videos)) throw new Error('Kick returned no videos')
  const startedAt = timestamp(data.livestream?.start_time)
  const recording = videos.find(video => startedAt && timestamp(video?.start_time) === startedAt) ?? videos.find(video => video?.is_live === true)
  // A stream that ended since the request for the channel is only its recording by now
  const live = recording?.is_live === false
    ? null
    : parseLiveStream(data.livestream, channel, {
        thumbnail: `${WEB_CHANNELS_URL}/${number}/thumbnail.jpeg?height=720`,
        archiveId: VIDEO_ID_PATTERN.test(recording?.id) ? recording.id : undefined
      })
  return [...(live ? [live] : []), ...videos.flatMap(video => parseVideo(video, channel))]
}

/**
 * The most watched clips of a channel.
 * @param {PlatformFetch} fetch
 * @param {string | null} number the channel's
 * @param {PlatformChannel} channel
 * @param {string | null} cursor
 * @param {RequestOptions} [options]
 * @returns {Promise<PlatformPage>}
 */
async function loadClips(fetch, number, channel, cursor, options) {
  if (number === null) throw new Error('Kick returned a channel without its number')
  const url = new URL(`${WEB_CHANNELS_URL}/${number}/clips?sort=views`)
  if (cursor) url.searchParams.set('cursor', cursor)
  const data = (await request(fetch, url.href, options))?.data
  if (!Array.isArray(data?.clips)) throw new Error('Kick returned no clips')
  const continuation = typeof data.cursor === 'string' ? `${number}:${data.cursor}` : ''
  return itemPage(
    data.clips.flatMap(clip => parseClip(clip, channel)),
    data.clips.length > 0 && CLIPS_CONTINUATION_PATTERN.test(continuation) ? continuation : null
  )
}

/**
 * The first page of a tab.
 * @param {PlatformFetch} fetch
 * @param {any} data the channel from Kick
 * @param {PlatformChannel} channel
 * @param {PlatformChannelTab} tab
 * @param {AbortSignal} [signal]
 * @returns {Promise<PlatformPage>}
 */
async function loadTab(fetch, data, channel, tab, signal) {
  if (tab === 'clips') return loadClips(fetch, numericId(data.id), channel, null, { signal })
  return tab === 'videos' ? itemPage(await loadVideos(fetch, data, channel, { signal })) : emptyPage()
}

/** The videos that record the latest live streams, by the stream's ID */
const archiveIds = new Map()
const MAX_ARCHIVE_IDS = 200

/**
 * The video that records a live stream, which the live checks don't get with
 * the stream. Without it, the video would count as new once the stream ends.
 * @param {PlatformFetch} fetch
 * @param {string} slug
 * @param {string} streamId
 * @param {RequestOptions} options
 * @returns {Promise<string | undefined>}
 */
async function findArchiveId(fetch, slug, streamId, options) {
  if (archiveIds.has(streamId)) return archiveIds.get(streamId)
  try {
    const videos = await request(fetch, `${CHANNELS_URL}/${slug}/videos`, options)
    const id = Array.isArray(videos) ? videos.find(video => numericId(video?.id) === streamId)?.video?.uuid : undefined
    if (!VIDEO_ID_PATTERN.test(id)) return undefined
    archiveIds.set(streamId, id)
    if (archiveIds.size > MAX_ARCHIVE_IDS) archiveIds.delete(archiveIds.keys().next().value)
    return id
  } catch (error) {
    if (options.signal?.aborted) throw error
    return undefined
  }
}

/**
 * Checks which channels are live, with one small request for each, as Kick has
 * none for several channels.
 * @param {PlatformFetch} fetch
 * @param {{ id: string, name: string }[]} channels
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ live: PlatformItem[], failed: string[] }>} `failed` lists the IDs of the channels it couldn't check
 * @throws when it could check none of them
 */
export async function fetchKickLiveStreams(fetch, channels, signal) {
  const options = { signal, perWindow: LIVE_CHECK_REQUESTS_PER_WINDOW }
  const pending = channels.filter(channel => isKickSlug(channel.id))
  const total = pending.length
  /** @type {PlatformItem[]} */
  const live = []
  /** @type {string[]} */
  const failed = []
  /** @type {unknown} */
  let failure
  await Promise.all(Array.from({ length: LIVE_CHECK_CONCURRENCY }, async () => {
    for (let channel = pending.shift(); channel !== undefined; channel = pending.shift()) {
      try {
        const response = await request(fetch, `${CHANNELS_URL}/${channel.id}/livestream`, options)
        // Unknown channels stream nothing, like offline ones
        if (response === null || response.data === null) continue
        const stream = response.data
        const streamId = numericId(stream?.id)
        if (streamId === null) throw new Error('Kick returned neither a stream nor that there is none')
        const archiveId = await findArchiveId(fetch, channel.id, streamId, options)
        const item = parseLiveStream(stream, channel, { thumbnail: stream.thumbnail?.src, archiveId })
        if (item) live.push(item)
      } catch (error) {
        if (signal?.aborted) throw error
        failure = error
        failed.push(channel.id)
      }
    }
  }))
  if (total > 0 && failed.length === total) throw failure
  return { live: live.sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0)), failed }
}

/** @type {Platform} */
const kick = {
  ...getPlatformMetadata(PLATFORM),
  // Kick has no search for videos
  searchTypes: ['channels'],
  parseChannelUrl: parseKickChannelSlug,

  async getChannel(fetch, id, signal) {
    return parseChannel(await requestChannel(fetch, id, { signal }))
  },

  // The channel comes with its live stream, and with the number that its lists need
  async getChannelWithPage(fetch, id, tab, signal) {
    const data = await requestChannel(fetch, id, { signal })
    const channel = parseChannel(data)
    if (!channel) return null
    const page = loadTab(fetch, data, channel, tab, signal)
    // Callers that moved on to another channel drop it, and report its errors otherwise
    page.catch(() => {})
    return { channel, page }
  },

  async getChannelPage(fetch, channel, tab, continuation, signal) {
    if (continuation !== null) {
      const [, number, cursor] = CLIPS_CONTINUATION_PATTERN.exec(continuation) ?? []
      return tab === 'clips' && number ? loadClips(fetch, number, channel, cursor, { signal }) : emptyPage()
    }
    const data = await requestChannel(fetch, channel.id, { signal })
    return data ? loadTab(fetch, data, channel, tab, signal) : emptyPage()
  },

  async getLatestItems(fetch, channel, signal) {
    const options = { signal, perWindow: FEED_REQUESTS_PER_WINDOW }
    const data = await requestChannel(fetch, channel.id, options)
    // Such as a renamed channel, which keeps the items it had
    if (!data) throw new Error('Kick returned no channel')
    return loadVideos(fetch, data, channel, options)
  },

  async search(fetch, query, type, continuation, signal) {
    const terms = query.trim()
    if (type !== 'channels' || continuation !== null || terms.length < MIN_SEARCH_LENGTH) return emptyPage()
    const data = await request(fetch, `https://kick.com/api/search?searched_word=${encodeURIComponent(terms)}`, { signal })
    if (!Array.isArray(data?.channels)) throw new Error('Kick returned no search results')
    return {
      results: data.channels.flatMap((/** @type {any} */ entry) => {
        const channel = entry?.is_banned === true ? null : parseChannel(entry)
        return channel ? [{ kind: /** @type {const} */ ('channel'), channel }] : []
      }),
      // Kick sends its best 20 at once
      continuation: null
    }
  },

  // Kick has no playlists
  getPlaylist: async () => ({ playlist: null, page: emptyPage() })
}

export default kick
