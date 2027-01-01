export const SORT_BY_VALUES = {
  DateAddedNewest: 'date_added_descending',
  DateAddedOldest: 'date_added_ascending',
  PublishedNewest: 'published_descending',
  PublishedOldest: 'published_ascending',
  AuthorAscending: 'author_ascending',
  AuthorDescending: 'author_descending',
  VideoTitleAscending: 'video_title_ascending',
  VideoTitleDescending: 'video_title_descending',
  VideoDurationAscending: 'video_duration_ascending',
  VideoDurationDescending: 'video_duration_descending',
  Custom: 'custom'
}

/** The sort orders YouTube also has, as its `playlistVideoOrder` values. */
export const YOUTUBE_PLAYLIST_ORDERS = Object.freeze({
  [SORT_BY_VALUES.Custom]: 0,
  [SORT_BY_VALUES.DateAddedNewest]: 1,
  [SORT_BY_VALUES.DateAddedOldest]: 2,
  [SORT_BY_VALUES.PublishedNewest]: 4,
  [SORT_BY_VALUES.PublishedOldest]: 5
})

/**
 * YouTube generates a mix (`RD…`) page by page and never ends it, so waiting for
 * its last page loads forever. Its curated playlists (`RDCL…`) do end.
 * @param {string} playlistId
 */
export function isEndlessMix(playlistId) {
  return playlistId.startsWith('RD') && !playlistId.startsWith('RDCL')
}

/** Values written by a newer version are not sort orders this one knows. */
export function isPlaylistSortOrder(value) {
  return Object.values(SORT_BY_VALUES).includes(value)
}

/** @param {string} sortOrder */
export function isDurationSortOrder(sortOrder) {
  return sortOrder === SORT_BY_VALUES.VideoDurationAscending ||
    sortOrder === SORT_BY_VALUES.VideoDurationDescending
}

/**
 * Sort orders available for remote YouTube playlists, which have no date-added
 * metadata and only have publish timestamps on some backends. A channel's
 * uploads list has a single author, so it leaves out sorting by author, and a
 * newest-first one is already sorted by date, so it only adds oldest first.
 * @param {boolean} hasPublishedDates
 * @param {string} [playlistId]
 */
export function getRemotePlaylistSortOrderValues(hasPublishedDates, playlistId = '') {
  let dateSortOrders = hasPublishedDates ? [SORT_BY_VALUES.PublishedNewest, SORT_BY_VALUES.PublishedOldest] : []
  if (isNewestFirstUploadsPlaylist(playlistId)) dateSortOrders = [SORT_BY_VALUES.PublishedOldest]
  return [
    SORT_BY_VALUES.Custom,
    ...dateSortOrders,
    ...(isChannelUploadsPlaylist(playlistId) ? [] : [SORT_BY_VALUES.AuthorAscending, SORT_BY_VALUES.AuthorDescending]),
    SORT_BY_VALUES.VideoTitleAscending,
    SORT_BY_VALUES.VideoTitleDescending,
    SORT_BY_VALUES.VideoDurationAscending,
    SORT_BY_VALUES.VideoDurationDescending,
  ]
}

/**
 * A channel's uploads list (`UU…`) or one of its variants, such as `UULF…` for
 * its videos or `UUPS…` for its popular Shorts, which hold only its own videos.
 * @param {string} playlistId
 */
function isChannelUploadsPlaylist(playlistId) {
  return /^UU(?:[A-Z]{2})?[\w-]{22}$/.test(playlistId)
}

/**
 * A channel's uploads list that YouTube sorts newest first: all uploads, or
 * its videos, live streams or Shorts.
 * @param {string} playlistId
 */
function isNewestFirstUploadsPlaylist(playlistId) {
  return /^UU(?:LF|LV|SH)?[\w-]{22}$/.test(playlistId)
}

/**
 * Sorts the videos of a remote playlist. A newest-first uploads list shows
 * oldest first as its own order reversed, which keeps the order of videos
 * whose relative upload dates, such as "1 year ago", are the same.
 * @param {string} playlistId
 * @param {object[]} playlistItems
 * @param {string} sortOrder
 * @param {string} locale
 * @param {boolean} [reversed]
 */
export function getSortedRemotePlaylistItems(playlistId, playlistItems, sortOrder, locale, reversed = false) {
  if (sortOrder === SORT_BY_VALUES.PublishedOldest && isNewestFirstUploadsPlaylist(playlistId)) {
    return reversed ? playlistItems.slice() : playlistItems.toReversed()
  }
  return getSortedPlaylistItems(playlistItems, sortOrder, locale, reversed)
}

/**
 * The sort order a user playlist shows: its own, or the setting.
 * @param {{ sortOrder?: unknown } | null | undefined} playlist
 * @param {string} defaultSortOrder the setting
 * @returns {string}
 */
export function getPlaylistSortOrder(playlist, defaultSortOrder) {
  return isPlaylistSortOrder(playlist?.sortOrder) ? /** @type {string} */ (playlist.sortOrder) : defaultSortOrder
}

/**
 * Whether a playlist synced from YouTube shows its videos as saved for this
 * sort order. They are saved in the order YouTube lists them, which follows
 * the playlist's sort order there, also after videos were moved on YouTube.
 * Sorting by the dates here would hide those moves. YouTube sorts Liked
 * videos itself, so that one sorts here.
 * @param {{ youTube?: { playlistId: string } | null } | null | undefined} playlist
 * @param {string} sortOrder
 */
export function isSortedByYouTube(playlist, sortOrder) {
  return !!playlist?.youTube && playlist.youTube.playlistId !== 'LL' && Object.hasOwn(YOUTUBE_PLAYLIST_ORDERS, sortOrder)
}

export function getSortedPlaylistItems(playlistItems, sortOrder, locale, reversed = false) {
  if (sortOrder === SORT_BY_VALUES.Custom) {
    return reversed ? playlistItems.toReversed() : playlistItems
  }

  let collator

  if (
    sortOrder === SORT_BY_VALUES.VideoTitleAscending ||
    sortOrder === SORT_BY_VALUES.VideoTitleDescending ||
    sortOrder === SORT_BY_VALUES.AuthorAscending ||
    sortOrder === SORT_BY_VALUES.AuthorDescending
  ) {
    collator = new Intl.Collator([locale, 'en'])
  }

  return playlistItems.toSorted((a, b) => {
    const first = !reversed ? a : b
    const second = !reversed ? b : a
    return compareTwoPlaylistItems(first, second, sortOrder, collator)
  })
}

export const USER_PLAYLISTS_SORT_BY_OPTIONS = {
  NameAscending: 'name_ascending',
  NameDescending: 'name_descending',

  LatestCreatedFirst: 'latest_created_first',
  EarliestCreatedFirst: 'earliest_created_first',

  LatestUpdatedFirst: 'latest_updated_first',
  EarliestUpdatedFirst: 'earliest_updated_first',

  LatestPlayedFirst: 'latest_played_first',
  EarliestPlayedFirst: 'earliest_played_first',

  Custom: 'custom',
}

/** @param {{ _id?: string, playlistId?: string }} playlist */
export function playlistKey(playlist) {
  return playlist._id ?? playlist.playlistId
}

/**
 * Sorts playlists the way the Playlists page shows them.
 * @param {any[]} playlists
 * @param {string} sortBy a USER_PLAYLISTS_SORT_BY_OPTIONS value
 * @param {string[]} customOrder playlist keys in the custom order
 * @param {Intl.Collator} collator
 * @param {string[]} [pinnedIds] playlist keys shown above the others, each group in the chosen order
 */
export function sortUserPlaylists(playlists, sortBy, customOrder, collator, pinnedIds = []) {
  if (pinnedIds.length > 0) {
    const pinned = new Set(pinnedIds)
    const sorted = sortUserPlaylists(playlists, sortBy, customOrder, collator)
    return [
      ...sorted.filter(playlist => pinned.has(playlistKey(playlist))),
      ...sorted.filter(playlist => !pinned.has(playlistKey(playlist))),
    ]
  }

  if (!Object.values(USER_PLAYLISTS_SORT_BY_OPTIONS).includes(sortBy)) {
    console.error(`Unknown sortBy: ${sortBy}`)
    return playlists
  }

  if (sortBy === USER_PLAYLISTS_SORT_BY_OPTIONS.Custom) {
    const positions = new Map(customOrder.map((id, index) => [id, index]))
    // Playlists missing from the saved order, such as new ones, come first.
    return playlists.toSorted((a, b) => {
      return (positions.get(playlistKey(a)) ?? -1) - (positions.get(playlistKey(b)) ?? -1) || b.createdAt - a.createdAt
    })
  }

  return playlists.toSorted((a, b) => {
    switch (sortBy) {
      case USER_PLAYLISTS_SORT_BY_OPTIONS.NameAscending:
        return collator.compare(a.playlistName, b.playlistName)
      case USER_PLAYLISTS_SORT_BY_OPTIONS.NameDescending:
        return collator.compare(b.playlistName, a.playlistName)
      case USER_PLAYLISTS_SORT_BY_OPTIONS.LatestCreatedFirst:
        if (a.createdAt > b.createdAt) { return -1 }
        if (a.createdAt < b.createdAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      case USER_PLAYLISTS_SORT_BY_OPTIONS.EarliestCreatedFirst:
        if (a.createdAt < b.createdAt) { return -1 }
        if (a.createdAt > b.createdAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      case USER_PLAYLISTS_SORT_BY_OPTIONS.LatestUpdatedFirst:
        if (a.lastUpdatedAt > b.lastUpdatedAt) { return -1 }
        if (a.lastUpdatedAt < b.lastUpdatedAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      case USER_PLAYLISTS_SORT_BY_OPTIONS.EarliestUpdatedFirst:
        if (a.lastUpdatedAt < b.lastUpdatedAt) { return -1 }
        if (a.lastUpdatedAt > b.lastUpdatedAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      case USER_PLAYLISTS_SORT_BY_OPTIONS.LatestPlayedFirst:
        if (a.lastPlayedAt == null && b.lastPlayedAt == null) {
          return collator.compare(a.playlistName, b.playlistName)
        }

        // Never played playlist = move to last
        if (a.lastPlayedAt == null) { return 1 }
        if (b.lastPlayedAt == null) { return -1 }
        if (a.lastPlayedAt > b.lastPlayedAt) { return -1 }
        if (a.lastPlayedAt < b.lastPlayedAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      case USER_PLAYLISTS_SORT_BY_OPTIONS.EarliestPlayedFirst:
        // Never played playlist = first
        if (a.lastPlayedAt == null && b.lastPlayedAt == null) {
          return collator.compare(a.playlistName, b.playlistName)
        }

        // Never played playlist = move to first
        if (a.lastPlayedAt == null) { return -1 }
        if (b.lastPlayedAt == null) { return 1 }
        if (a.lastPlayedAt < b.lastPlayedAt) { return -1 }
        if (a.lastPlayedAt > b.lastPlayedAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      default:
        // should never happen as we detect this before calling toSorted
        return 0
    }
  })
}

/**
 * Whether the playlist has a video to skip to from the current position,
 * so that the player only offers the skip buttons that actually do something.
 * @param {object} options
 * @param {number} options.itemCount amount of videos in the order the playlist is played back in
 * @param {number} options.currentIndex index of the current video, -1 when it isn't part of the playlist
 * @param {boolean} options.loopEnabled loop makes both directions wrap around
 * @param {number} [options.previousVideoSourceIndex] index the previous video is looked up from,
 * which differs from the current index when the current video was deleted from the playlist
 * @returns {{ canPlayNext: boolean, canPlayPrevious: boolean }}
 */
export function getPlaylistSkipAvailability({ itemCount, currentIndex, loopEnabled, previousVideoSourceIndex = currentIndex }) {
  if (itemCount === 0) {
    return { canPlayNext: false, canPlayPrevious: false }
  }

  // A video that isn't part of the playlist plays the first video next and the last one previously
  if (loopEnabled || currentIndex === -1) {
    return { canPlayNext: true, canPlayPrevious: true }
  }

  return {
    canPlayNext: currentIndex < itemCount - 1,
    canPlayPrevious: previousVideoSourceIndex > 0
  }
}

function videoDurationPresent(video) {
  if (typeof video.lengthSeconds !== 'number') { return false }

  return !(isNaN(video.lengthSeconds) || video.lengthSeconds === 0)
}

function videoDurationWithFallback(video) {
  if (videoDurationPresent(video)) { return video.lengthSeconds }

  // Fallback
  return 0
}

/**
 * Returns the playlist items with missing durations filled from matching
 * history entries. Only the items that need a duration are copied; the rest
 * keep their identity. Upcoming and live videos have no duration yet, so they
 * do not count as missing one.
 * @param {object[]} playlistItems
 * @param {Record<string, object>} historyCacheById
 * @returns {{ items: object[], anyVideoMissingDuration: boolean }}
 */
export function fillMissingPlaylistVideoDurations(playlistItems, historyCacheById) {
  let anyVideoMissingDuration = false

  const items = playlistItems.map((video) => {
    if (videoDurationPresent(video)) { return video }

    const videoHistory = historyCacheById[video.videoId]
    const fetchedLengthSeconds = videoHistory == null
      ? 0
      : videoDurationWithFallback(videoHistory)

    if (fetchedLengthSeconds === 0 && !video.isUpcoming && !video.liveNow) {
      anyVideoMissingDuration = true
    }
    return { ...video, lengthSeconds: fetchedLengthSeconds }
  })

  return { items, anyVideoMissingDuration }
}

function publishedWithFallback(video) {
  const published = video.published
  return typeof published === 'number' && !isNaN(published) && published !== 0 ? published : 0
}

function compareTwoPlaylistItems(a, b, sortOrder, collator) {
  switch (sortOrder) {
    case SORT_BY_VALUES.DateAddedNewest:
      return b.timeAdded - a.timeAdded
    case SORT_BY_VALUES.DateAddedOldest:
      return a.timeAdded - b.timeAdded
    case SORT_BY_VALUES.PublishedNewest:
      return publishedWithFallback(b) - publishedWithFallback(a)
    case SORT_BY_VALUES.PublishedOldest:
      return publishedWithFallback(a) - publishedWithFallback(b)
    case SORT_BY_VALUES.VideoTitleAscending:
      return collator.compare(a.title ?? '', b.title ?? '')
    case SORT_BY_VALUES.VideoTitleDescending:
      return collator.compare(b.title ?? '', a.title ?? '')
    case SORT_BY_VALUES.AuthorAscending:
      return collator.compare(a.author ?? '', b.author ?? '')
    case SORT_BY_VALUES.AuthorDescending:
      return collator.compare(b.author ?? '', a.author ?? '')
    case SORT_BY_VALUES.VideoDurationAscending: {
      return videoDurationWithFallback(a) - videoDurationWithFallback(b)
    }
    case SORT_BY_VALUES.VideoDurationDescending: {
      return videoDurationWithFallback(b) - videoDurationWithFallback(a)
    }
    default:
      console.error(`Unknown sortOrder: ${sortOrder}`)
      return 0
  }
}

export const generateRandomUniqueId = crypto.randomUUID
  ? crypto.randomUUID.bind(crypto)
  : () => `id-${Date.now()}-${Math.floor(Math.random() * 10000)}`

/**
 * @param {any} videoData
 * @param {number} [timeAdded] shared by videos that are added together, as
 *   sorting by the date added would otherwise reorder them
 */
export function processToBeAddedPlaylistVideo(videoData, timeAdded = Date.now()) {
  if (videoData.timeAdded == null) {
    videoData.timeAdded = timeAdded
  }

  if (videoData.playlistItemId == null) {
    videoData.playlistItemId = generateRandomUniqueId()
  }

  // For backward compatibility
  if (videoData.type == null) {
    videoData.type = 'video'
  }
}
