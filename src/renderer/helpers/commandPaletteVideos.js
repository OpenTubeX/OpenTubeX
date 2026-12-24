import { ALIAS_WEIGHT, GROUP_WEIGHT, MAX_VIDEO_MATCHES, SEARCH_ONLY_PENALTY, compareMatches, createSharedTextScorer, insertMatch, normalizeCommandText, queryTokens, scoreQuery } from './commandPalette.js'
import { runCooperatively, runSynchronously } from './cooperativeTask.js'
import { downloadFileTitle, isDownloadPlaybackSupported, isExternalMediaDownload, playsDownloadFile } from './downloadPlayback.js'
import { getExternalMediaHistoryId, isExternalMediaHistoryId } from './externalMediaHistory.js'
import { fuzzyTextScore, textCharacterMask } from './textSearch.js'

/**
 * The searchable videos of the local library. Keep source entries separate so
 * playlist and download playback retain their context even when the same
 * video is also in history.
 * @param {object} context
 * @returns {LocalVideoIndex}
 */
export function createLibraryVideoIndex(context) {
  return createLocalVideoIndex(() => iterateLibraryVideos(context), context.createShownTitleLookup)
}

/**
 * The saved videos of the subscribed channels, see src/channelIndex.js
 * @param {object} context
 * @param {object[]} videos
 * @returns {LocalVideoIndex}
 */
export function createSubscriptionVideoIndex(context, videos) {
  return createLocalVideoIndex(() => iterateSubscriptionVideos(context, videos), context.createShownTitleLookup)
}

/**
 * @typedef {object} LocalVideoSection videos that share their source, group and action
 * @property {string} source
 * @property {string} group
 * @property {string[]} icon
 * @property {(video: object) => unknown} run
 * @property {boolean} [fileTitles] whether the titles name files, which cards don't replace
 */

/**
 * @typedef {object} LocalVideoIndex
 * @property {() => Generator<[object, LocalVideoSection, string]>} iterate
 * @property {(() => ((video: object) => string | null) | null)} [createShownTitleLookup] see `original-text.js`
 * @property {Generator<[object, LocalVideoSection, string]> | null} pending what the index has yet to read
 * @property {boolean} complete whether it read every video
 * @property {string | null} locale
 * @property {object[]} videos
 * @property {LocalVideoSection[]} sections
 * @property {string[]} keys identify each entry across scans, as its position doesn't
 * @property {string[]} labels normalized titles, as cards show them
 * @property {number[]} labelMasks the `textCharacterMask` of each label
 * @property {Map<number, { title: string, ownLabel: string }>} shownTitles the entries that cards show under
 *   another title, with it and their normalized own one
 * @property {string[]} authors normalized channel names
 * @property {string[]} identifiers normalized video IDs
 * @property {Map<string, string>} normalizedAuthors channels repeat across videos, so they share their normalized names
 * @property {Map<LocalVideoSection, { source: string, group: string }>} normalizedSections
 */

/**
 * Searches read the library into an index as they go, so typing reads and
 * normalizes each title only once, and opening the palette reads nothing.
 * @param {() => Generator<[object, LocalVideoSection, string]>} iterate
 * @param {LocalVideoIndex['createShownTitleLookup']} createShownTitleLookup
 * @returns {LocalVideoIndex}
 */
function createLocalVideoIndex(iterate, createShownTitleLookup) {
  const index = { iterate, createShownTitleLookup, locale: null }
  resetLocalVideoIndex(index)
  return /** @type {LocalVideoIndex} */ (index)
}

/**
 * The best matching videos of each index, as palette commands, in the order
 * `filterCommandPaletteCommands` ranks them.
 * @param {LocalVideoIndex[]} indexes
 * @param {string} query
 * @param {string} locale
 * @returns {object[]}
 */
export function searchLocalVideos(indexes, query, locale) {
  return runSynchronously(searchSteps(indexes, query, locale))
}

/**
 * Searches in small batches, allowing typing and rendering between them.
 * @param {LocalVideoIndex[]} indexes
 * @param {string} query
 * @param {string} locale
 * @param {() => boolean} [isCancelled]
 * @returns {Promise<object[] | null>} null when cancelled
 */
export function searchLocalVideosAsync(indexes, query, locale, isCancelled) {
  return runCooperatively(searchSteps(indexes, query, locale), isCancelled)
}

// Checking the time after every video would cost more than scoring it
const VIDEOS_PER_STEP = 32

function * searchSteps(indexes, query, locale) {
  const normalizedQuery = normalizeCommandText(query, locale)
  if (normalizedQuery === '') return []

  const tokens = queryTokens(normalizedQuery)
  const shared = createSharedTextScorer(locale)
  const normalize = text => normalizeCommandText(text, locale)
  /** @type {{ index: number, score: number, part: number, position: number }[]} */
  const matches = []
  for (let part = 0; part < indexes.length; part++) {
    const index = indexes[part]
    const best = []
    if (index.locale !== locale) {
      resetLocalVideoIndex(index)
      index.locale = locale
    }
    const shownTitle = index.createShownTitleLookup?.() ?? null
    let position = 0
    // Mirrors the fields of `localVideoCommand` that `scoreCommand` compares
    const bestFieldScore = token => {
      let score = fuzzyTextScore(token, index.labels[position], index.labelMasks[position])
      if (score <= ALIAS_WEIGHT) return score
      const section = index.normalizedSections.get(index.sections[position])
      score = Math.min(
        score,
        shared.score(token, section.source) + ALIAS_WEIGHT,
        shared.score(token, index.authors[position]) + ALIAS_WEIGHT,
        fuzzyTextScore(token, index.identifiers[position]) + ALIAS_WEIGHT
      )
      const shown = index.shownTitles.get(position)
      if (shown) score = Math.min(score, fuzzyTextScore(token, shown.ownLabel) + ALIAS_WEIGHT)
      return score <= GROUP_WEIGHT ? score : Math.min(score, shared.score(token, section.group) + GROUP_WEIGHT)
    }
    for (; ; position++) {
      if (position % VIDEOS_PER_STEP === 0) yield
      if (position === index.videos.length && (index.complete || !readLocalVideo(index, normalize))) break
      if (shownTitle !== null) updateShownTitle(index, position, shownTitle, normalize)
      const score = scoreQuery(normalizedQuery, tokens, bestFieldScore)
      if (Number.isFinite(score)) {
        // Earlier indexes and videos win ties, as in the order they were listed
        insertMatch(best, { score: score + SEARCH_ONLY_PENALTY, index: part * 2 ** 32 + position, part, position }, MAX_VIDEO_MATCHES)
      }
    }
    matches.push(...best)
  }
  return matches.sort(compareMatches).map(({ part, position }) => (
    localVideoCommand(indexes[part], position, `videos.local.${part}.${position}`)
  ))
}

/**
 * Reads the next video into the index.
 * @param {LocalVideoIndex} index
 * @param {(text: string) => string} normalize
 * @returns {boolean} false once every video is read
 */
function readLocalVideo(index, normalize) {
  index.pending ??= index.iterate()
  let next
  try {
    next = index.pending.next()
  } catch (error) {
    // A later search starts again instead of searching a partial index
    resetLocalVideoIndex(index)
    throw error
  }
  if (next.done) {
    index.complete = true
    return false
  }
  const [video, section, key] = next.value
  index.videos.push(video)
  index.sections.push(section)
  index.keys.push(key)
  const label = normalize(videoLabel(video))
  index.labels.push(label)
  index.labelMasks.push(textCharacterMask(label))
  const author = videoAuthor(video)
  let normalizedAuthor = index.normalizedAuthors.get(author)
  if (normalizedAuthor === undefined) {
    normalizedAuthor = normalize(author)
    index.normalizedAuthors.set(author, normalizedAuthor)
  }
  index.authors.push(normalizedAuthor)
  index.identifiers.push(normalize(video.videoId))
  if (!index.normalizedSections.has(section)) {
    index.normalizedSections.set(section, { source: normalize(section.source), group: normalize(section.group) })
  }
  return true
}

/**
 * Lists a video under the title its card shows. Cards load those on their
 * own, so each search looks for ones that arrived since.
 * @param {LocalVideoIndex} index
 * @param {number} position
 * @param {(video: object) => string | null} shownTitle
 * @param {(text: string) => string} normalize
 */
function updateShownTitle(index, position, shownTitle, normalize) {
  if (index.sections[position].fileTitles) return
  const video = index.videos[position]
  const title = shownTitle(video)
  const previous = index.shownTitles.get(position)
  if (!title || title === (previous?.title ?? video.title)) return
  index.shownTitles.set(position, { title, ownLabel: previous?.ownLabel ?? index.labels[position] })
  index.labels[position] = normalize(title)
  index.labelMasks[position] = textCharacterMask(index.labels[position])
}

/** @param {LocalVideoIndex} index */
function resetLocalVideoIndex(index) {
  index.pending = null
  index.complete = false
  index.videos = []
  index.sections = []
  index.keys = []
  index.labels = []
  index.labelMasks = []
  index.shownTitles = new Map()
  index.authors = []
  index.identifiers = []
  index.normalizedAuthors = new Map()
  index.normalizedSections = new Map()
}

/** @param {{ title?: string, videoId: string }} video */
function videoLabel(video) {
  return video.title || video.videoId
}

/** @param {{ author?: string, channelName?: string }} video */
function videoAuthor(video) {
  return video.author || video.channelName || ''
}

/**
 * The palette command of an indexed video
 * @param {LocalVideoIndex} index
 * @param {number} position
 * @param {string} id
 */
function localVideoCommand(index, position, id) {
  const video = index.videos[position]
  const section = index.sections[position]
  const author = videoAuthor(video)
  const shownTitle = index.shownTitles.get(position)?.title
  return {
    id,
    label: shownTitle ?? videoLabel(video),
    group: section.group,
    detail: [section.source, author].filter(Boolean).join(' · '),
    aliases: [section.source, author, video.videoId, ...(shownTitle === undefined ? [] : [videoLabel(video)])],
    icon: section.icon,
    searchOnly: true,
    localVideo: true,
    localVideoKey: index.keys[position],
    run: () => section.run(video),
  }
}

function * iterateLibraryVideos(context) {
  const { history, playlists, downloads, queue, group, sources, playLibraryVideo, playDownloadedVideo, playQueuedVideo, removeQueuedVideo } = context

  const historySection = {
    source: sources.history,
    group,
    icon: ['fas', 'clock-rotate-left'],
    run: video => playLibraryVideo(video, videoRoute(video,
      context.saveVideoHistoryWithLastViewedPlaylist && video.lastViewedPlaylistId
        ? {
            playlistId: video.lastViewedPlaylistId,
            playlistType: video.lastViewedPlaylistType,
            playlistItemId: video.lastViewedPlaylistItemId,
          }
        : {}
    )),
  }
  for (const video of history) {
    if (video?.videoId) yield [video, historySection, `history:${video.videoId}`]
  }
  for (const playlist of playlists) {
    const section = {
      source: `${sources.playlists}: ${playlist.playlistName}`,
      group,
      icon: ['far', 'bookmark'],
      run: video => playLibraryVideo(video, videoRoute(video, {
        playlistId: playlist._id,
        playlistType: 'user',
        ...(video.playlistItemId ? { playlistItemId: video.playlistItemId } : {}),
      })),
    }
    for (const video of playlist.videos) {
      if (video?.videoId) yield [video, section, `playlist:${playlist._id}:${video.playlistItemId ?? video.videoId}`]
    }
  }
  for (const download of Object.values(downloads)) {
    if (!isDownloadPlaybackSupported(download)) continue
    for (const file of download.files ?? []) {
      if (!playsDownloadFile(download, file)) continue
      // Media of other sites is known by its address, like in the history
      const videoId = isExternalMediaDownload(download)
        ? getExternalMediaHistoryId(download.retryPayload.externalUrl)
        : process.env.IS_IOS ? file.videoId || file.path : file.videoId
      if (!videoId) continue
      yield [{ videoId, title: downloadFileTitle(download, file), author: file.author || download.author }, {
        source: sources.downloads,
        group,
        icon: ['fas', 'download'],
        fileTitles: true,
        run: () => playDownloadedVideo(download.id, file),
      }, `download:${download.id}:${file.path ?? videoId}`]
    }
  }
  const queueSection = {
    source: sources.queue,
    group,
    icon: ['fas', 'queue'],
    run: video => {
      removeQueuedVideo(video.queueItemId)
      return playQueuedVideo(video.route ?? videoRoute(video))
    },
  }
  for (const video of queue) {
    if (video?.videoId) yield [video, queueSection, `queue:${video.queueItemId ?? video.videoId}`]
  }
}

function * iterateSubscriptionVideos(context, videos) {
  const { subscriptionGroup, sources, playLibraryVideo } = context
  const run = video => playLibraryVideo(video, videoRoute(video))
  const listed = { source: '', group: subscriptionGroup, icon: ['fas', 'subscriptions'], run }
  const unlisted = { ...listed, source: sources.unlisted }
  for (const video of videos) {
    if (video?.videoId) yield [video, video.unlisted ? unlisted : listed, `subscription:${video.videoId}`]
  }
}

// Search metadata changes; playback progress and download byte counts do not.
const LOCAL_VIDEO_MUTATIONS = new Set([
  'setHistoryCacheSorted', 'upsertToHistoryCache', 'removeFromHistoryCacheById',
  'removeMultipleFromHistoryCache', 'applyHistorySyncChanges',
  'applyPlaylistMetadataRepairs', 'addPlaylist', 'addPlaylists', 'upsertPlaylistToList',
  'addVideo', 'addVideos', 'removeAllPlaylists', 'removeAllVideos', 'removeVideo',
  'removeVideos', 'removePlaylist', 'removePlaylists', 'setAllPlaylists',
  'upsertYtDlpDownload', 'removeYtDlpDownload', 'addVideoToWatchQueue',
  'addVideosToWatchQueue', 'removeVideoFromWatchQueue', 'moveVideoInWatchQueue',
  'clearWatchQueue',
])

/** Whether a store mutation changes locally searchable video metadata. */
export function isLocalVideoMutation(type) {
  return LOCAL_VIDEO_MUTATIONS.has(type)
}

/** Ignore download progress updates that leave locally searchable files unchanged. */
export function hasDownloadSearchChanged(previous, next) {
  if (!previous) return true
  if (['id', 'videoId', 'title', 'author', 'status', 'mode', 'playlistId', 'playlistKey'].some(key => previous[key] !== next[key])) return true
  if (previous.retryPayload?.externalUrl !== next.retryPayload?.externalUrl) return true
  const previousFiles = previous.files ?? []
  const nextFiles = next.files ?? []
  return previousFiles.length !== nextFiles.length || previousFiles.some((file, index) => (
    ['videoId', 'title', 'author', 'isShort', 'available', 'extension', 'path'].some(key => file[key] !== nextFiles[index][key])
  ))
}

function videoRoute(video, query = {}) {
  // Playlist entries of media from other sites continue with their playlist there too
  if (isExternalMediaHistoryId(video.videoId)) return { path: '/external-media', query: { url: video.videoId, ...query } }
  return {
    path: `/watch/${encodeURIComponent(video.videoId)}`,
    query: {
      ...query,
      ...(typeof video.isShort === 'boolean' ? { short: String(video.isShort) } : {}),
    },
  }
}
