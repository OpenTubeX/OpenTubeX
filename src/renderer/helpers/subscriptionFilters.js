import store from '../store/index'
import { isOnAiSlopList } from './aiSlopList'
import { isRssUpcomingPremiereCandidate } from './premiere'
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
 * Filtering and sort based on user preferences
 * @param {any[]} videos
 */
export function updateVideoListAfterProcessing(videos, now = Date.now()) {
  let videoList = videos.map(video => updateUpcomingPremiereState(video, now))

  if (store.getters.getHideLiveStreams) {
    videoList = videoList.filter(item => {
      return (!item.liveNow && !item.isUpcoming)
    })
  }

  if (store.getters.getHideUpcomingPremieres) {
    videoList = videoList.filter(item => !isUpcomingPremiere(item, now))
  }

  const showScheduledLiveStreamsFirst = store.getters.getShowScheduledLiveStreamsFirst

  const keyed = videoList.map(video => ({
    video,
    ts: getSubscriptionVideoSortTimestamp(video, showScheduledLiveStreamsFirst, now),
  }))
  keyed.sort((a, b) => b.ts - a.ts)

  return keyed.map(item => item.video)
}
