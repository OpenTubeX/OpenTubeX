// @ts-check

/**
 * The local index of channel pages: each channel's details, the items of its
 * tabs, and the contents of its playlists. Channel pages, opened playlists and
 * subscription refreshes write it; channel pages read it offline and to sort
 * and search, and the command palette searches it across subscriptions.
 *
 * Documents, keyed so that each kind can be found by `channelId`:
 * - `c:<channel ID>`: the channel's details, see `ChannelIndexChannel`
 * - `i:<tab>:<channel ID>:<item ID>`: an item of a tab, see `ChannelIndexItem`
 * - `p:<playlist ID>`: a playlist's videos, see `ChannelIndexPlaylist`
 */

export const CHANNEL_INDEX_TABS = ['videos', 'shorts', 'live', 'releases', 'podcasts', 'courses', 'shows', 'playlists', 'community']
/** The tabs whose items are videos */
export const CHANNEL_INDEX_VIDEO_TABS = ['videos', 'shorts', 'live']
/** Videos of a channel found only in its playlists, see `findUnlistedVideos` */
export const UNLISTED_VIDEOS = 'unlisted'

// Limits for writes from windows, which the main process checks
const MAX_ITEMS_PER_WRITE = 20_000
const ID_PATTERN = /^[\w-]{1,128}$/

/**
 * @typedef {'top' | 'bottom' | null} RankAnchor where a newest-first list
 * sits in the tab: from its newest item, from its oldest, or in an order
 * other than by date, such as by popularity
 *
 * @typedef {object} ChannelIndexItem
 * @property {string} _id
 * @property {'item'} kind
 * @property {string} channelId
 * @property {string} tab
 * @property {string} itemId
 * @property {string} title
 * @property {number | null} published when the item was published, as far as known
 * @property {number | null} rank higher for newer items of the tab, null when unknown
 * @property {number} savedAt
 * @property {Record<string, any>} item the item as lists show it
 *
 * @typedef {object} ChannelIndexPlaylist
 * @property {string} _id
 * @property {'playlist'} kind
 * @property {string} playlistId
 * @property {string | null} channelId
 * @property {boolean} complete whether `videos` holds every video
 * @property {number | null} listedCount the number of videos that lists of playlists showed for it,
 *   which tells the background indexer when it changed
 * @property {number} savedAt
 * @property {{ videoId: string, title: string, authorId: string | null, isMembersOnly: boolean, isShort: boolean, item: Record<string, any> }[]} videos
 */

/** @param {unknown} id */
export function isChannelIndexId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id)
}

/** @param {string} channelId */
export function channelDocumentId(channelId) {
  return `c:${channelId}`
}

/**
 * @param {string} tab
 * @param {string} channelId
 * @param {string} itemId
 */
export function itemDocumentId(tab, channelId, itemId) {
  return `i:${tab}:${channelId}:${itemId}`
}

/** @param {string} playlistId */
export function playlistDocumentId(playlistId) {
  return `p:${playlistId}`
}

/**
 * The ID of a video, playlist or post as lists show them
 * @param {Record<string, any> | null | undefined} item
 * @returns {string | null}
 */
export function channelIndexItemId(item) {
  const id = item?.videoId ?? item?.playlistId ?? item?.postId
  return isChannelIndexId(id) ? id : null
}

const HTML_ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }

/**
 * One pass, so an escaped entity such as `&amp;lt;` stays `&lt;`
 * @param {string} html
 */
function textOf(html) {
  return html.replaceAll(/<[^>]*>/g, ' ').replaceAll(/&(?:amp|lt|gt|quot|#39);/g, entity => HTML_ENTITIES[entity])
    .replaceAll(/\s+/g, ' ').trim()
}

/**
 * The text a search looks at: titles, and the text of posts.
 * @param {Record<string, any>} item
 */
export function channelIndexItemTitle(item) {
  if (typeof item.title === 'string') return item.title
  if (typeof item.postText === 'string') return textOf(item.postText)
  return ''
}

/**
 * @param {Record<string, any>} item
 * @returns {number | null}
 */
export function channelIndexItemPublished(item) {
  const value = item.published ?? item.publishedTime ?? item.publishedDate
  const time = value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : value
  return typeof time === 'number' && Number.isFinite(time) && time > 0 ? time : null
}

/**
 * Whether a video is live or upcoming, which must not be marked watched when
 * opened externally. Local API lists name live videos `liveNow`.
 * @param {Record<string, any>} item
 */
export function channelIndexLiveState(item) {
  return {
    isLive: item.isLive === true || item.liveNow === true,
    isUpcoming: item.isUpcoming === true,
    premiereTimestamp: item.premiereTimestamp ?? null,
  }
}

// The smallest gap between ranks that new items get, far above what doubles resolve
const MIN_RANK_GAP = 2 ** -20

/**
 * The ranks of a newest-first list of items. Items already in the tab keep
 * their rank, and new ones get ranks between their neighbors, so that the
 * tab stays in order across partial lists such as feed refreshes and pages.
 * @param {string[]} ids the list's item IDs, newest first
 * @param {Map<string, number | null>} stored the ranks of the tab's stored items
 * @param {RankAnchor} anchor
 * @returns {(number | null)[] | null} null when the stored ranks leave too
 *   little room between them, see `renumberChannelIndexRanks`
 */
export function assignChannelIndexRanks(ids, stored, anchor) {
  /** @type {(number | null)[]} */
  const ranks = ids.map(id => stored.get(id) ?? null)
  if (anchor === null) return ranks

  const storedRanks = [...stored.values()].filter(rank => typeof rank === 'number')
  let highest = -Infinity
  let lowest = Infinity
  for (const rank of storedRanks) {
    if (rank > highest) highest = rank
    if (rank < lowest) lowest = rank
  }
  const known = ranks.flatMap((rank, index) => rank === null ? [] : [index])
  // The next stored rank above or below one, to fit items between them
  const above = rank => storedRanks.reduce((next, other) => other > rank && (next === null || other < next) ? other : next, /** @type {number | null} */ (null))
  const below = rank => storedRanks.reduce((next, other) => other < rank && (next === null || other > next) ? other : next, /** @type {number | null} */ (null))

  if (known.length === 0) {
    if (anchor === 'top') {
      const top = storedRanks.length > 0 ? highest : 0
      return ids.map((_, index) => top + ids.length - index)
    }
    const bottom = storedRanks.length > 0 ? lowest : 0
    return ids.map((_, index) => bottom - 1 - index)
  }

  let smallestGap = Infinity
  const first = known[0]
  const firstRank = /** @type {number} */ (ranks[first])
  if (first > 0) {
    const ceiling = anchor === 'top' ? null : above(firstRank)
    if (ceiling !== null) smallestGap = Math.min(smallestGap, (ceiling - firstRank) / (first + 1))
    for (let index = 0; index < first; index++) {
      ranks[index] = ceiling === null
        ? Math.max(firstRank, highest) + first - index
        : firstRank + (ceiling - firstRank) * (first - index) / (first + 1)
    }
  }

  for (let position = 0; position < known.length - 1; position++) {
    const start = known[position]
    const end = known[position + 1]
    const high = /** @type {number} */ (ranks[start])
    // Items that YouTube moved keep their ranks; the ones between follow the first
    const low = /** @type {number} */ (ranks[end]) < high ? /** @type {number} */ (ranks[end]) : high - 1
    if (end - start > 1) smallestGap = Math.min(smallestGap, (high - low) / (end - start))
    for (let index = start + 1; index < end; index++) {
      ranks[index] = high - (high - low) * (index - start) / (end - start)
    }
  }

  const last = known.at(-1) ?? 0
  const lastRank = /** @type {number} */ (ranks[last])
  const count = ids.length - 1 - last
  if (count > 0) {
    const floor = anchor === 'bottom' ? null : below(lastRank)
    if (floor !== null) smallestGap = Math.min(smallestGap, (lastRank - floor) / (count + 1))
    for (let index = last + 1; index < ids.length; index++) {
      ranks[index] = floor === null
        ? Math.min(lastRank, lowest) - (index - last)
        : lastRank - (lastRank - floor) * (index - last) / (count + 1)
    }
  }
  return smallestGap < MIN_RANK_GAP ? null : ranks
}

/**
 * Spreads the stored ranks of a tab one apart again, in the same order, for
 * when pages placed between the same two items used up the room between them.
 * @param {Map<string, number | null>} stored
 * @returns {Map<string, number | null>}
 */
export function renumberChannelIndexRanks(stored) {
  const ranked = [...stored].filter(([, rank]) => typeof rank === 'number')
    .sort(([, first], [, second]) => /** @type {number} */ (first) - /** @type {number} */ (second))
  const renumbered = new Map(stored)
  ranked.forEach(([id], index) => renumbered.set(id, index))
  return renumbered
}

/**
 * Splits the write of a tab's newest-first list into ones the main process
 * accepts. Each later part starts with the last item of the part before it,
 * which places the part's other items. The parts share a batch ID, and only
 * the last part of a complete list removes stored items: those no part saved.
 * @param {Record<string, any>[]} items newest first
 * @param {RankAnchor} anchor
 * @param {boolean} complete
 * @param {string} batch a new ID, see `isChannelIndexId`
 * @returns {{ items: Record<string, any>[], anchor: RankAnchor, complete: boolean, batch?: string, part?: number }[]}
 */
export function splitChannelIndexTabWrite(items, anchor, complete, batch) {
  if (items.length <= MAX_ITEMS_PER_WRITE) return [{ items, anchor, complete }]
  // A list placed below the stored items is saved from its oldest end
  const fromOldest = anchor === 'bottom'
  const ordered = fromOldest ? items.toReversed() : items
  const parts = []
  for (let start = 0; start === 0 || start + 1 < ordered.length; start += MAX_ITEMS_PER_WRITE - 1) {
    const part = ordered.slice(start, start + MAX_ITEMS_PER_WRITE)
    parts.push({ items: fromOldest ? part.toReversed() : part, anchor, complete: false, batch, part: parts.length })
  }
  parts[parts.length - 1].complete = complete
  return parts
}

/**
 * When the newest of the items that were already published came out, which
 * leaves out upcoming streams and premieres.
 * @param {{ published: number | null, item?: Record<string, any> }[]} docs
 * @param {number} now
 * @returns {number | null}
 */
export function latestChannelIndexUpload(docs, now) {
  /** @type {number | null} */
  let latest = null
  for (const doc of docs) {
    if (doc.published === null || doc.published > now || doc.item?.isUpcoming === true) continue
    if (latest === null || doc.published > latest) latest = doc.published
  }
  return latest
}

/**
 * Orders the items of one tab newest first, by rank, then those without a
 * place in it, such as from lists sorted by popularity, by date.
 * @param {{ rank: number | null, published: number | null }} first
 * @param {{ rank: number | null, published: number | null }} second
 */
export function compareChannelIndexItems(first, second) {
  if (first.rank !== null && second.rank !== null) return second.rank - first.rank
  if (first.rank !== null) return -1
  if (second.rank !== null) return 1
  return compareChannelIndexSearchResults(first, second)
}

/**
 * Orders items of any tabs newest first, by date, then undated ones. Ranks
 * only order items of the same tab and date, as mixing them with dates would
 * not give one order.
 * @param {{ rank: number | null, published: number | null, tab?: string | null, channelId?: string }} first
 * @param {{ rank: number | null, published: number | null, tab?: string | null, channelId?: string }} second
 */
export function compareChannelIndexSearchResults(first, second) {
  if (first.published !== second.published) {
    if (first.published === null) return 1
    if (second.published === null) return -1
    return second.published - first.published
  }
  const firstGroup = `${first.channelId ?? ''}:${first.tab ?? ''}`
  const secondGroup = `${second.channelId ?? ''}:${second.tab ?? ''}`
  if (firstGroup !== secondGroup) return firstGroup < secondGroup ? -1 : 1
  if (first.rank === second.rank) return 0
  if (first.rank === null) return 1
  if (second.rank === null) return -1
  return second.rank - first.rank
}

/**
 * The words and quoted phrases of a search, normalized like the text they match.
 * @param {string} query
 * @param {(text: string) => string} normalize
 * @returns {string[]}
 */
export function channelIndexSearchTerms(query, normalize) {
  const terms = []
  for (const match of query.matchAll(/"([^"]*)"|(\S+)/g)) {
    const term = normalize(match[1] ?? match[2])
    if (term !== '') terms.push(term)
  }
  return terms
}

/**
 * Whether `text` contains every term.
 * @param {string[]} terms see `channelIndexSearchTerms`
 * @param {string} text normalized like the terms
 */
export function matchesChannelIndexSearch(terms, text) {
  return terms.length > 0 && terms.every(term => text.includes(term))
}

/**
 * Whether a channel's saved video tabs hold every video, so that videos only
 * its playlists list are unlisted
 * @param {Record<string, any> | null | undefined} channel its saved details
 */
export function hasCompleteChannelIndexVideos(channel) {
  return Array.isArray(channel?.tabs) &&
    CHANNEL_INDEX_VIDEO_TABS.every(tab => !channel.tabs.includes(tab) || !!channel.complete?.[tab])
}

/**
 * The videos of a channel that its playlists contain but none of its video
 * tabs, which are unlisted when the tabs hold every video.
 * @param {string} channelId
 * @param {ChannelIndexPlaylist[]} playlists
 * @param {Set<string>} listedVideoIds the videos of the channel's video tabs
 * @returns {Record<string, any>[]}
 */
export function findUnlistedVideos(channelId, playlists, listedVideoIds) {
  const found = new Map()
  for (const playlist of playlists) {
    for (const video of playlist.videos) {
      if (video.authorId === channelId && !listedVideoIds.has(video.videoId) && !found.has(video.videoId)) {
        found.set(video.videoId, video.item)
      }
    }
  }
  return [...found.values()]
}

/**
 * A playlist's videos as the index keeps them
 * @param {Record<string, any>[]} videos
 */
export function channelIndexPlaylistVideos(videos) {
  return videos.flatMap(video => {
    if (!isChannelIndexId(video?.videoId)) return []
    return [{
      videoId: video.videoId,
      title: typeof video.title === 'string' ? video.title : '',
      authorId: typeof video.authorId === 'string' ? video.authorId : null,
      isMembersOnly: video.isMembersOnly === true,
      isShort: video.isShort === true,
      item: video,
    }]
  })
}

/**
 * How many videos of a playlist the index holds, and how many are members-only.
 * @param {ChannelIndexPlaylist} playlist
 * @returns {{ playlistId: string, complete: boolean, savedAt: number, listedCount: number | null, total: number, membersOnly: number }}
 */
export function countChannelIndexPlaylist(playlist) {
  return {
    playlistId: playlist.playlistId,
    complete: playlist.complete,
    savedAt: playlist.savedAt,
    listedCount: playlist.listedCount ?? null,
    total: playlist.videos.length,
    membersOnly: playlist.videos.filter(video => video.isMembersOnly).length,
  }
}

/**
 * What a playlist shows of its videos, when the index holds all of them.
 * @param {{ complete: boolean, total: number, membersOnly: number } | undefined} counts see `countChannelIndexPlaylist`
 * @param {boolean} hideMembersOnly
 * @returns {{ videoCount: number, onlyMembersOnly: boolean } | null}
 */
export function channelIndexPlaylistSummary(counts, hideMembersOnly) {
  if (!counts?.complete) return null
  return {
    videoCount: hideMembersOnly ? counts.total - counts.membersOnly : counts.total,
    onlyMembersOnly: counts.membersOnly > 0 && counts.membersOnly === counts.total,
  }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Checks a write that a window sends to the main process.
 * @param {unknown} data
 * @returns {data is { channelId: string, tab: string, items: Record<string, any>[], anchor: RankAnchor, complete: boolean, batch?: string, part?: number }}
 */
export function isChannelIndexTabWrite(data) {
  return isPlainObject(data) &&
    isChannelIndexId(data.channelId) &&
    CHANNEL_INDEX_TABS.includes(data.tab) &&
    Array.isArray(data.items) && data.items.length <= MAX_ITEMS_PER_WRITE && data.items.every(isPlainObject) &&
    (data.anchor === 'top' || data.anchor === 'bottom' || data.anchor === null) &&
    typeof data.complete === 'boolean' &&
    (data.batch === undefined || isChannelIndexId(data.batch)) &&
    (data.part === undefined || (Number.isSafeInteger(data.part) && data.part >= 0))
}

/**
 * @param {unknown} data
 * @returns {data is { playlistId: string, channelId: string | null, videos: Record<string, any>[], complete: boolean, listedCount?: number | null }}
 */
export function isChannelIndexPlaylistWrite(data) {
  return isPlainObject(data) &&
    isChannelIndexId(data.playlistId) &&
    (data.listedCount == null || Number.isFinite(data.listedCount)) &&
    (data.channelId === null || isChannelIndexId(data.channelId)) &&
    Array.isArray(data.videos) && data.videos.length <= MAX_ITEMS_PER_WRITE && data.videos.every(isPlainObject) &&
    typeof data.complete === 'boolean'
}

/**
 * @param {unknown} data
 * @returns {data is { channelId: string } & Record<string, any>}
 */
export function isChannelIndexChannelWrite(data) {
  return isPlainObject(data) && isChannelIndexId(data.channelId)
}

/**
 * @param {unknown} ids
 * @returns {ids is string[]}
 */
export function isChannelIndexIdList(ids) {
  return Array.isArray(ids) && ids.length <= MAX_ITEMS_PER_WRITE && ids.every(isChannelIndexId)
}
