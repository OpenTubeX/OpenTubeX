import store from '../store/index'
import { toRaw } from 'vue'

import { getPlatformChannelKey } from '../../platforms/routes'
import { isOnAiSlopList } from './aiSlopList'
import { isExternalMediaHidden, isExternalMediaWatched } from './externalMediaHistory'
import { isRssUpcomingPremiereCandidate } from './premiere'
import { getLocalPublicationDay, limitVideosByGroup } from './subscription-channels'
import {
  getSubscriptionVideoSortTimestamp,
  getUpcomingPremiereTimestamp,
  updateUpcomingPremiereState
} from './subscription-entries'

/**
 * @param {{
 *  isRSS?: boolean,
 *  isUpcoming?: boolean,
 *  viewCount?: number | string | null,
 * }} video
 */
export function isRssUpcomingPremiere(video) {
  if (!video?.isRSS) {
    return false
  }

  if (video.isUpcoming === true) {
    return true
  }

  if (video.isUpcoming === false) {
    return false
  }

  // Fallback for cached RSS entries before enrichment.
  return isRssUpcomingPremiereCandidate(video.viewCount)
}

/**
 * @param {object} video
 * @param {number} [now]
 */
export function isUpcomingPremiere(video, now = Date.now()) {
  const premiereTimestamp = getUpcomingPremiereTimestamp(video)

  if (premiereTimestamp != null) {
    return premiereTimestamp > now
  }

  return isRssUpcomingPremiere(video)
}

/**
 * @param {object} video
 * @param {{
 *  hideLiveStreams?: boolean,
 *  hideUpcomingPremieres?: boolean,
 *  hideChannelsBasedOnText?: boolean,
 *  hiddenChannelNames?: Set<string>,
 *  hiddenVideoIds?: Set<string>,
 *  aiSlopChannels?: Set<string>,
 *  forbiddenTitles?: string[],
 *  membersOnlyChannelIds?: Set<string> | null,
 *  now?: number,
 * }} preferences `now` lets a feed filter its entries with one clock reading
 */
export function isVideoHiddenByPreferences(video, {
  hideLiveStreams = false,
  hideUpcomingPremieres = false,
  hideChannelsBasedOnText = true,
  hiddenChannelNames = undefined,
  hiddenVideoIds = undefined,
  aiSlopChannels = undefined,
  forbiddenTitles = undefined,
  membersOnlyChannelIds = null,
  now = undefined
} = {}) {
  if (hideLiveStreams && (video.liveNow || video.isUpcoming)) {
    return true
  }

  if (
    hideUpcomingPremieres &&
    isUpcomingPremiere(video, now)
  ) {
    return true
  }

  if (hiddenVideoIds?.size > 0 && hiddenVideoIds.has(video.videoId)) {
    return true
  }

  if (
    hiddenChannelNames?.size > 0 && (
      hiddenChannelNames.has(video.authorId) ||
      hiddenChannelNames.has(video.author) ||
      video.collaborators?.some(({ id }) => hiddenChannelNames.has(id))
    )
  ) {
    return true
  }

  if (aiSlopChannels?.size > 0 && isOnAiSlopList(aiSlopChannels, video)) {
    return true
  }

  if (
    membersOnlyChannelIds != null &&
    video.isMembersOnly === true &&
    !membersOnlyChannelIds.has(video.authorId) &&
    !membersOnlyChannelIds.has(video.collaborators?.[0]?.id)
  ) {
    return true
  }

  if (!forbiddenTitles?.length) return false

  const lowerCaseTitle = video.title?.toLowerCase()
  const lowerCaseAuthor = hideChannelsBasedOnText ? video.author?.toLowerCase() : undefined

  for (let i = 0; i < forbiddenTitles.length; i++) {
    const text = forbiddenTitles[i]
    if (lowerCaseTitle?.includes(text) || (hideChannelsBasedOnText && lowerCaseAuthor?.includes(text))) {
      return true
    }
  }
  return false
}

/**
 * @param {{ id?: string, name?: string, author?: string, authorId?: string }} channel a parsed
 *   channel, whose keys depend on the backend, see https://docs.invidious.io/api/common_types/#channelobject
 * @param {{ hiddenChannelNames: Set<string>, aiSlopChannels: Set<string>, forbiddenTitles: string[] }} preferences
 */
export function isChannelHiddenByPreferences({ id, name, author, authorId }, { hiddenChannelNames, aiSlopChannels, forbiddenTitles }) {
  const lowerCaseName = name?.toLowerCase()
  return [id, name, author, authorId].some(value => value != null && hiddenChannelNames.has(value)) ||
    isOnAiSlopList(aiSlopChannels, { authorId: id ?? authorId }) ||
    (lowerCaseName != null && forbiddenTitles.some(text => lowerCaseName.includes(text)))
}

/**
 * @param {{ title?: string, channelId?: string, channelName?: string, author?: string, authorId?: string }} playlist a parsed
 *   playlist, whose keys depend on the backend, see https://docs.invidious.io/api/common_types/#playlistobject
 * @param {{ hiddenChannelNames: Set<string>, forbiddenTitles: string[] }} preferences
 */
export function isPlaylistHiddenByPreferences({ title, channelId, channelName, author, authorId }, { hiddenChannelNames, forbiddenTitles }) {
  const texts = [title, channelName].flatMap(text => text == null ? [] : [text.toLowerCase()])
  return forbiddenTitles.some(forbidden => texts.some(text => text.includes(forbidden))) ||
    [channelId, channelName, author, authorId].some(value => value != null && hiddenChannelNames.has(value))
}

/**
 * Whether notifications leave out a video or channel because a block list
 * matches it. They can't blur it, so they leave it out in that mode too, and
 * unlike subscription feeds they also leave out hidden channels.
 * @param {{ videoId?: string | null, title?: string, author?: string, authorId?: string, collaborators?: { id: string }[] }} video
 */
export function isBlockedFromNotifications(video) {
  return isVideoHiddenByPreferences(video, {
    hiddenChannelNames: store.getters.getActiveChannelsHiddenNames,
    hiddenVideoIds: store.getters.getActiveVideosHiddenIds,
    forbiddenTitles: store.getters.getActiveForbiddenTitles,
  })
}

/**
 * Applies the filters of YouTube's subscription feeds to the items of followed
 * channels of other platforms and of RSS feeds: hiding live and upcoming
 * streams, forbidden text, hidden videos, watched items, and all but the newest items of each
 * channel. Like YouTube's, these feeds ignore the hidden channels. A followed
 * channel can have no limit, or one per day, which leaves out its live streams
 * and items without a date.
 * @template {{ title?: string, author?: string, url: string, isLive?: boolean, isUpcoming?: boolean, published?: number | null }} T
 * @param {T[]} items newest first, so the newest items of each channel stay
 * @param {Record<string, any>} getters the store getters
 * @param {(item: T) => string} channelKey identifies the channel of an item
 * @returns {T[]}
 */
export function filterFollowedFeedItems(items, getters, channelKey) {
  const hideLiveStreams = getters.getHideLiveStreams === true
  const forbiddenTitles = getters.getForbiddenTitlesToRemove
  const hiddenVideoIds = getters.getVideosHiddenIdsToRemove
  const hideWatched = getters.getHideWatchedSubs === true
  const limit = getters.getOnlyShowLatestFromChannel ? getters.getOnlyShowLatestFromChannelNumber : null
  /** @type {Map<string, number | null>} */
  const dailyLimits = new Map(getters.getFollowedChannels.flatMap(channel => (
    channel.dailyVideoLimit === undefined ? [] : [[getPlatformChannelKey(channel), channel.dailyVideoLimit]]
  )))
  if (!hideLiveStreams && forbiddenTitles.length === 0 && hiddenVideoIds.size === 0 && !hideWatched && limit === null && dailyLimits.size === 0) return items

  if (hideWatched) getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const historyCache = hideWatched ? toRaw(getters.getHistoryCacheById) : null
  const preferences = { forbiddenTitles }
  const shown = items.filter(item => {
    if (hideLiveStreams && (item.isLive || item.isUpcoming)) return false
    if (forbiddenTitles.length > 0 && isVideoHiddenByPreferences(item, preferences)) return false
    if (isExternalMediaHidden(item, hiddenVideoIds)) return false
    // Every broadcast of a channel shares its address, so live streams are never watched
    return !(hideWatched && !item.isLive && isExternalMediaWatched(item.url, historyCache))
  })
  return limitVideosByGroup(shown, item => {
    const key = channelKey(item)
    const dailyLimit = dailyLimits.get(key)
    if (dailyLimit === undefined) return limit === null ? [] : [{ group: key, limit }]
    return dailyLimit === null || item.isLive || item.published === null
      ? []
      : [{ group: `${key}\0${getLocalPublicationDay(item)}`, limit: dailyLimit }]
  })
}

/**
 * The channels the active profile subscribes to, to leave their videos out of
 * recommendations. Some YouTube tiles name the channel without its ID, so the
 * names match those too.
 * @param {object} getters the store getters
 * @returns {{ ids: Set<string>, names: Set<string> }}
 */
export function getSubscribedChannelMatcher(getters) {
  const subscriptions = getters.getActiveProfile?.subscriptions ?? []
  return {
    ids: getters.getActiveSubscribedChannelIdSet,
    names: new Set(subscriptions.map(channel => channel?.name).filter(Boolean)),
  }
}

/**
 * Whether a recommended video comes from, or was made together with, a subscribed channel.
 * @param {{ authorId?: string, author?: string, collaborators?: { id: string }[] }} video
 * @param {{ ids: Set<string>, names: Set<string> }} subscribed from `getSubscribedChannelMatcher`
 */
export function isFromSubscribedChannel(video, { ids, names }) {
  if (video.authorId ? ids.has(video.authorId) : video.author != null && names.has(video.author)) {
    return true
  }
  return video.collaborators?.some(({ id }) => ids.has(id)) === true
}

/**
 * Filtering and sort based on user preferences
 * @param {any[]} videos
 */
export function updateVideoListAfterProcessing(videos, now = Date.now()) {
  const hideLiveStreams = store.getters.getHideLiveStreams
  const hideUpcomingPremieres = store.getters.getHideUpcomingPremieres
  const showScheduledLiveStreamsFirst = store.getters.getShowScheduledLiveStreamsFirst

  const filtered = []
  let hasCustomSortTimestamp = false
  for (let i = 0; i < videos.length; i++) {
    const raw = videos[i]
    const video = (raw.premiereDate != null || raw.premiereTimestamp != null)
      ? updateUpcomingPremiereState(raw, now)
      : raw
    if (hideLiveStreams && (video.liveNow || video.isUpcoming)) continue
    if (hideUpcomingPremieres && isUpcomingPremiere(video, now)) continue
    if (
      !showScheduledLiveStreamsFirst &&
      !hasCustomSortTimestamp &&
      video.subscriptionFeedPublished != null &&
      (video.isUpcoming === true || video.premiere === true || video.premiereDate != null || video.premiereTimestamp != null)
    ) {
      hasCustomSortTimestamp = true
    }
    filtered.push(video)
  }

  const len = filtered.length
  if (len <= 1) return filtered

  if (!hasCustomSortTimestamp) {
    filtered.sort((a, b) => b.published - a.published)
    return filtered
  }

  const timestamps = new Float64Array(len)
  const indices = new Array(len)
  for (let i = 0; i < len; i++) {
    timestamps[i] = getSubscriptionVideoSortTimestamp(filtered[i], showScheduledLiveStreamsFirst, now)
    indices[i] = i
  }
  indices.sort((a, b) => timestamps[b] - timestamps[a])

  const sorted = new Array(len)
  for (let i = 0; i < len; i++) {
    sorted[i] = filtered[indices[i]]
  }
  return sorted
}
