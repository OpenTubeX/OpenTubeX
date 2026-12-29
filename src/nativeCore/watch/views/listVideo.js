// @ts-check
// A video of Up Next, a playlist or the queue, formatted for a list card.
import { videoDuration } from '../../format/duration.js'
import { progressPercent } from '../../format/text.js'
import { getHistoryProgress } from '../history.js'
import i18n from '../../../renderer/i18n/index'
import { formatViewCount, getRelativeTimeFromDate, getSavedVideoThumbnailUrl } from '../../../renderer/helpers/utils'
import { watchRouteForVideo } from '../../../renderer/helpers/downloadPlayback'
import { isExternalMediaHistoryId, savedVideoRoute } from '../../../renderer/helpers/externalMediaHistory'
import { getDeArrowThumbnail, getDeArrowTitle } from '../../../renderer/helpers/sponsorblock.js'
import store from '../../../renderer/store/index'
import { resolveRoute } from '../router.js'

/** @param {unknown} value */
function toNumber(value) {
  const number = typeof value === 'string' && value !== '' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : null
}

/**
 * @param {any} video
 * @param {{ route?: any, tabId?: string, playlist?: any }} [opening] where it opens, by default on its own page in the
 *   tab on screen, and the user playlist it continues
 */
export function toListVideo(video, { route, tabId, playlist } = {}) {
  const { getters } = store
  const { videoId } = video
  const views = toNumber(video.viewCount)
  const published = toNumber(video.published)
  const seconds = toNumber(video.lengthSeconds)
  const duration = seconds
    ? videoDuration({ lengthSeconds: seconds, author: video.author, authorId: video.authorId, isMusic: video.isMusic }, { tabId, playlist: () => playlist })
    : null
  const progress = getHistoryProgress(videoId)
  const target = route ?? video.route ?? (isExternalMediaHistoryId(videoId) ? savedVideoRoute(videoId) : watchRouteForVideo(getters, video))
  return {
    videoId,
    title: getDeArrowTitle(videoId) ?? video.title ?? '',
    author: video.author ?? '',
    authorId: video.authorId ?? '',
    thumbnail: getDeArrowThumbnail(videoId) || video.thumbnail || getSavedVideoThumbnailUrl(video, getters.getBackendPreference, getters.getCurrentInvidiousInstanceUrl, getters.getThumbnailPreference) || null,
    durationText: duration?.text ?? null,
    regularDurationText: duration?.regular ?? null,
    viewsText: views === null || getters.getHideVideoViews
      ? null
      : i18n.global.t('Global.Counts.View Count', { count: formatViewCount(views, getters.getShortenViewCounts) }, views),
    publishedText: published ? getRelativeTimeFromDate(published, false, true) : video.publishedText ?? null,
    isLive: video.liveNow === true || video.isLive === true,
    isUpcoming: video.isUpcoming === true,
    watched: progress.watched,
    progress: seconds && progress.seconds ? progressPercent(progress.seconds / seconds) / 100 : null,
    route: resolveRoute(target).fullPath,
    // Tells entries of the same video apart
    queueItemId: video.queueItemId ?? null,
    playlistItemId: video.playlistItemId ?? null,
  }
}

/** @typedef {ReturnType<typeof toListVideo>} ListVideo */
