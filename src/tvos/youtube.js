// @ts-check
// The YouTube part of the Apple TV app's core API: the shared local API in
// src/renderer/helpers/api/local.js, with its results in the shapes of
// tvos/OpenTubeX/Core/Models.swift.

import { toRaw } from 'vue'
import {
  getLocalAppleTvVideoInfo,
  getLocalChannelVideos,
  getLocalPlaylist,
  getLocalPlaylistChannelName,
  getLocalPlaylistContinuation,
  getLocalSearchContinuation,
  getLocalSearchResults,
  getLocalSearchSuggestions,
  getPlayabilitySubreason,
  parseLocalPlaylistPage,
  parseLocalWatchNextVideo,
} from '../renderer/helpers/api/local'
import {
  isChannelHiddenByPreferences,
  isPlaylistHiddenByPreferences,
  isVideoHiddenByPreferences,
} from '../renderer/helpers/subscriptionFilters'
import { formatViewCount, getChannelPlaylistId, getRelativeTimeFromDate, getVideoThumbnailUrl } from '../renderer/helpers/utils'
import store from '../renderer/store/index'
import { toTimedAutomaticCaptionUrl } from '../youtubeSubtitle'
import i18n from '../renderer/i18n/index'

/**
 * Continuations hold youtubei.js objects or a saved playlist's videos, which
 * stay in the core. The app gets a token for each.
 * @type {Map<string, { kind: string, data: any, offset?: number }>}
 */
const continuations = new Map()
let nextContinuation = 1
const MAX_CONTINUATIONS = 50

/**
 * @param {string} kind
 * @param {any} data
 * @param {number} [offset]
 */
export function rememberContinuation(kind, data, offset) {
  /** @type {string | null} */
  const none = null
  if (!data) return none
  const token = `${kind}:${nextContinuation++}`
  continuations.set(token, { kind, data, offset })
  // Lists the app left behind keep no responses alive.
  for (const oldest of continuations.keys()) {
    if (continuations.size <= MAX_CONTINUATIONS) break
    continuations.delete(oldest)
  }
  return token
}

/**
 * Loads the next page of a list. The token stays valid until the page loaded,
 * so the app can try again after a failure.
 * @template T
 * @param {string} token
 * @param {string} kind
 * @param {(continuation: { data: any, offset?: number }) => Promise<T>} load
 */
export async function continueList(token, kind, load) {
  const continuation = continuations.get(token)
  if (!continuation || continuation.kind !== kind) throw new Error('This list can no longer be continued')
  const page = await load(continuation)
  continuations.delete(token)
  return page
}

/** @param {string} videoId */
export function thumbnailOf(videoId) {
  return getVideoThumbnailUrl(videoId, 'local', '', store.getters.getThumbnailPreference ?? '')
}

/** @param {string | undefined} url */
function httpsUrl(url) {
  if (typeof url !== 'string' || url === '') return undefined
  return url.startsWith('//') ? `https:${url}` : url
}

/**
 * @param {any} value
 * @returns {number | undefined}
 */
function numberOrUndefined(value) {
  const number = typeof value === 'string' && value !== '' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined
}

/**
 * The block lists, which this app applies by leaving items out. It can't blur
 * them, so it leaves them out in that mode too, like the notifications. It has
 * no labels either, so it leaves AI slop channels out even when they should
 * only be labeled.
 */
export function blockLists() {
  const { getters, state } = store
  return {
    hiddenChannelNames: getters.getActiveChannelsHiddenNames,
    hiddenVideoIds: getters.getActiveVideosHiddenIds,
    aiSlopChannels: state.aiSlopList.aiSlopBlockedChannels,
    forbiddenTitles: getters.getActiveForbiddenTitles,
  }
}

/** The settings that hide live streams and premieres in lists */
export function hiddenVideoKinds() {
  return {
    hideLiveStreams: store.getters.getHideLiveStreams,
    hideUpcomingPremieres: store.getters.getHideUpcomingPremieres,
    now: Date.now(),
  }
}

/**
 * Like on the watch page, positions stay hidden while saving them is off.
 * @param {string} id a video ID
 * @returns {number | undefined}
 */
function savedProgress(id) {
  return store.getters.getWatchedProgressSavingMode === 'never'
    ? undefined
    : numberOrUndefined(toRaw(store.getters.getHistoryCacheById)?.[id]?.watchProgress)
}

/**
 * A video of a list, with the profile's progress from its history.
 * @param {any} video a parsed list video
 */
export function toVideo(video) {
  const id = video.videoId ?? video.id
  const viewCount = numberOrUndefined(video.viewCount)
  const published = numberOrUndefined(video.published)
  return {
    type: 'video',
    id,
    title: video.title ?? '',
    author: video.author ?? video.channelName,
    authorId: video.authorId ?? video.channelId,
    lengthSeconds: numberOrUndefined(video.lengthSeconds),
    viewCount,
    published,
    // Formatted like the lists of the other apps, in the interface language.
    viewCountText: viewCount === undefined
      ? undefined
      : i18n.global.t('Global.Counts.View Count', { count: formatViewCount(viewCount, store.getters.getShortenViewCounts) }, viewCount),
    publishedText: published !== undefined
      ? getRelativeTimeFromDate(published, false, true)
      : typeof video.publishedText === 'string' ? video.publishedText : undefined,
    liveNow: video.liveNow === true,
    thumbnail: thumbnailOf(id),
    watchProgress: savedProgress(id),
  }
}

/** @param {any} item a parsed search result or other list entry */
function toListItem(item) {
  switch (item?.type) {
    case 'video':
      return item.isShort || !(item.videoId ?? item.id) ? null : toVideo(item)
    case 'channel':
      return item.id
        ? { type: 'channel', id: item.id, name: item.name ?? '', thumbnail: httpsUrl(item.thumbnail), handle: item.handle ?? undefined }
        : null
    case 'playlist':
      return item.playlistId
        ? { type: 'playlist', id: item.playlistId, title: item.title ?? '', author: item.channelName, videoCount: numberOrUndefined(item.videoCount), thumbnail: httpsUrl(item.thumbnail) }
        : null
    default:
      return null
  }
}

/** @param {any[]} items */
function toListItems(items) {
  return items.map(toListItem).filter(item => item !== null)
}

/** @param {any[]} results */
function searchItems(results) {
  const lists = blockLists()
  const videoFilters = { ...lists, ...hiddenVideoKinds() }
  return toListItems(results.filter(item => {
    switch (item?.type) {
      case 'video': return !isVideoHiddenByPreferences(item, videoFilters)
      case 'channel': return !isChannelHiddenByPreferences(item, lists)
      case 'playlist': return !isPlaylistHiddenByPreferences(item, lists)
      default: return false
    }
  }))
}

/** @param {{ results: any[], continuationData: any }} response */
async function searchPage(response) {
  let items = searchItems(response.results)
  // The app has nothing to scroll to on an empty page, and would not ask for more.
  for (let pages = 0; items.length === 0 && response.continuationData && pages < 4; pages++) {
    response = await getLocalSearchContinuation(response.continuationData)
    items = searchItems(response.results)
  }
  return { items, continuation: rememberContinuation('search', response.continuationData) }
}

/**
 * @param {{ query: string }} input
 */
export async function search({ query }) {
  return await searchPage(await getLocalSearchResults(query, { type: 'all', time: '', duration: '', features: [], prioritize: 'relevance' }, store.getters.getShowFamilyFriendlyOnly))
}

/**
 * @param {{ continuation: string }} input
 */
export async function searchMore({ continuation }) {
  return await continueList(continuation, 'search', async ({ data }) => searchPage(await getLocalSearchContinuation(data)))
}

/**
 * @param {{ query: string }} input
 */
export async function searchSuggestions({ query }) {
  if (!query.trim()) return []
  return await getLocalSearchSuggestions(query)
}

/**
 * @param {any} playlist a youtubei.js playlist page
 * @param {number} offset
 */
function playlistVideos(playlist, offset) {
  const videos = parseLocalPlaylistPage(playlist.items, offset).map(toVideo)
  return {
    items: videos,
    continuation: playlist.has_continuation ? rememberContinuation('playlist', playlist, offset + playlist.items.length) : null,
  }
}

/**
 * @param {{ id: string }} input
 */
export async function playlist({ id }) {
  const page = await getLocalPlaylist(id)
  const first = /** @type {any} */ (page.items.at(0))
  return {
    playlist: {
      id,
      title: page.info.title ?? '',
      author: getLocalPlaylistChannelName(page.info),
      videoCount: numberOrUndefined(page.info.total_items) ?? numberOrUndefined(String(page.info.total_items ?? '').replaceAll(/\D/g, '')),
      thumbnail: first?.id ? thumbnailOf(first.id) : undefined,
    },
    videos: playlistVideos(page, 0),
  }
}

/**
 * @param {{ continuation: string }} input
 */
export async function playlistMore({ continuation }) {
  return await continueList(continuation, 'playlist', async ({ data, offset = 0 }) => {
    const page = await getLocalPlaylistContinuation(data)
    return page ? playlistVideos(page, offset) : { items: [], continuation: null }
  })
}

/**
 * Like on the channel pages of the other apps, hidden channels and videos still show.
 * @param {any[]} videos
 */
function channelVideos(videos) {
  const filters = { ...hiddenVideoKinds(), forbiddenTitles: blockLists().forbiddenTitles }
  return videos.filter(video => !isVideoHiddenByPreferences(video, filters)).map(toVideo)
}

/**
 * The channel's newest uploads, with more from its uploads playlist.
 * @param {{ id: string }} input
 */
export async function channel({ id }) {
  // Throws YouTube's reason for a deleted or terminated channel
  const result = await getLocalChannelVideos(id, store.getters.getShowFamilyFriendlyOnly)
  /** @type {any[]} */
  const videos = result.videos
  /** @type {string | null} */
  let continuation = null
  if (videos.length > 0) {
    try {
      const uploads = await getLocalPlaylist(getChannelPlaylistId(id, 'videos', 'newest'))
      // The playlist continues after the videos the channel page showed.
      const page = parseLocalPlaylistPage(uploads.items, 0)
      if (page.length >= videos.length || uploads.has_continuation) {
        continuation = rememberContinuation('uploads', { playlist: uploads, shown: new Set(videos.map(video => video.videoId)) })
      }
    } catch {
      // The channel page's videos are all there is.
    }
  }
  let page = { items: channelVideos(videos), continuation }
  // The app has nothing to scroll to on an empty page, and would not ask for more.
  if (page.items.length === 0 && continuation) page = await channelMore({ continuation })
  return {
    channel: { id, name: result.name ?? '', thumbnail: httpsUrl(result.thumbnailUrl), handle: result.handle ?? undefined },
    videos: page,
  }
}

/**
 * @param {{ continuation: string }} input
 */
export async function channelMore({ continuation }) {
  return await continueList(continuation, 'uploads', async ({ data }) => {
    /** @type {{ playlist: any, shown: Set<string>, started?: boolean }} */
    const state = data
    const shown = new Set(state.shown)
    // The first call returns the rest of the playlist's first page.
    let page = state.started ? await getLocalPlaylistContinuation(state.playlist) : state.playlist
    let videos = []
    // A page of videos the channel page already showed adds nothing for the
    // app to scroll to, which would then not ask for more.
    for (let pages = 0; page; pages++) {
      videos = channelVideos(parseLocalPlaylistPage(page.items, 0)).filter(video => !shown.has(video.id))
      if (videos.length > 0 || !page.has_continuation || pages === 4) break
      page = await getLocalPlaylistContinuation(page)
    }
    if (!page) return { items: [], continuation: null }
    for (const video of videos) shown.add(video.id)
    return {
      items: videos,
      continuation: page.has_continuation ? rememberContinuation('uploads', { playlist: page, shown, started: true }) : null,
    }
  })
}

/**
 * The best captions for each language, with automatic ones last.
 * @param {any[] | undefined} tracks youtubei.js caption tracks
 */
function captionsOf(tracks) {
  return (tracks ?? []).map(track => ({
    // The app converts the SRT of automatic captions to WebVTT (`CaptionedHLS.swift`)
    url: toTimedAutomaticCaptionUrl(`${track.base_url}${track.base_url.includes('fmt=') ? '' : '&fmt=vtt'}`.replace(/([?&])fmt=[^&]*/, '$1fmt=vtt')),
    label: track.name?.text ?? track.language_code,
    languageCode: track.language_code,
    isAutomatic: track.kind === 'asr',
  })).sort((a, b) => Number(a.isAutomatic) - Number(b.isAutomatic))
}

/**
 * What the player needs: YouTube's HLS manifest, which AVPlayer plays in every
 * quality it supports, or a muxed stream, with captions and related videos.
 * @param {{ id: string }} input
 */
export async function playback({ id }) {
  // The other apps play the videos that visionOS refuses, such as ones made
  // for kids, with a PO token, which BotGuard outside a browser can't attest.
  const info = await getLocalAppleTvVideoInfo(id)
  if (!info) throw new Error('This video could not be loaded')
  const status = info.playability_status?.status
  if (status !== 'OK' && status !== 'LIVE_STREAM_OFFLINE') {
    const reason = info.playability_status?.reason || 'This video is unavailable'
    const subreason = getPlayabilitySubreason(info.playability_status)
    throw new Error(subreason ? `${reason}: ${subreason}` : reason)
  }
  const details = info.basic_info
  const streaming = info.streaming_data
  const muxed = streaming?.formats?.find(format => format.has_audio && format.has_video && format.url)
  const related = (info.watch_next_feed ?? []).flatMap(item => {
    try {
      return [parseLocalWatchNextVideo(item)]
    } catch {
      return []
    }
  })
  const relatedFilters = { ...blockLists(), hideChannelsBasedOnText: false }
  const progress = savedProgress(id)
  const lengthSeconds = numberOrUndefined(details.duration)
  return {
    video: toVideo({
      videoId: id,
      title: details.title,
      author: details.author ?? details.channel?.name,
      authorId: details.channel_id ?? details.channel?.id,
      lengthSeconds,
      viewCount: details.view_count,
      liveNow: details.is_live === true,
    }),
    description: details.short_description ?? '',
    hlsUrl: streaming?.hls_manifest_url ?? undefined,
    muxedUrl: muxed?.url ?? undefined,
    captions: captionsOf(info.captions?.caption_tracks),
    related: toListItems(related.filter(video => video && !isVideoHiddenByPreferences(video, relatedFilters)).map(video => ({ type: 'video', ...video }))),
    // Like the other apps, a finished video starts over.
    resumeSeconds: progress && lengthSeconds && progress < lengthSeconds - 10 ? progress : undefined,
    // The setting that plays Up Next's first video at the end
    playNext: store.getters.getPlayNextVideo === true,
  }
}
