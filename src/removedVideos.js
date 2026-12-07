// @ts-check

import { normalizeYouTubeText, parseCompactNumber } from './renderer/helpers/youtube-text.js'

/**
 * The statuses a removed video can have once it was checked. `unverified`
 * videos stayed uncertain after every retry, so they are listed without a
 * notification.
 */
export const REMOVED_VIDEO_STATUSES = /** @type {const} */ (['deleted', 'private', 'unlisted', 'unavailable', 'unverified'])

/**
 * @typedef {typeof REMOVED_VIDEO_STATUSES[number]} RemovedVideoStatus
 * @typedef {Exclude<RemovedVideoStatus, 'unverified'> | 'available' | 'uncertain'} VideoAvailability
 */

/** The subscription feeds that list videos. */
export const REMOVED_VIDEO_FEEDS = new Set(['videos', 'liveStreams', 'shorts'])

const VIDEO_ID = /^[\w-]{11}$/

/** @typedef {{ videoId: string, isCollaboration?: boolean, isMembersOnly?: boolean, [field: string]: unknown }} FeedVideo */

/**
 * @param {any} entry
 * @returns {entry is FeedVideo}
 */
function isOwnVideo(entry) {
  return typeof entry?.videoId === 'string' && VIDEO_ID.test(entry.videoId) && entry.isCollaboration !== true
}

/**
 * The entries of a channel's previous feed that its new feed no longer lists,
 * although they are newer than an entry it still lists. Older entries fall off
 * the end of the feed as the channel uploads, so only this window tells
 * anything. A feed without overlap replaced the list, for example after a
 * source change, and members-only entries can disappear with the setting
 * that shows them, so both give no candidates.
 * @param {unknown[] | undefined} previous newest first
 * @param {unknown[] | undefined} current newest first
 * @returns {FeedVideo[]}
 */
export function findMissingFeedEntries(previous, current) {
  if (!Array.isArray(previous) || !Array.isArray(current)) return []
  const before = previous.filter(isOwnVideo)
  const currentIds = new Set(current.filter(isOwnVideo).map(entry => entry.videoId))
  const lastKept = before.findLastIndex(entry => currentIds.has(entry.videoId))
  return before.slice(0, Math.max(lastKept, 0))
    .filter(entry => !currentIds.has(entry.videoId) && entry.isMembersOnly !== true)
}

// Copyright and other blocks that apply only in some countries
const REGION = /\bin your (?:country|region|location)\b/i
const PRIVATE = /\bprivate\b/i
const DELETED = /\bremoved by the uploader\b|\bvideo (?:has been |was )?deleted\b|\bdoes not exist\b/i
// YouTube's own removals and terminated accounts
const UNAVAILABLE = /\bterminated\b|\bviolat|\bcopyright\b|\bno longer available\b|\bisn't available anymore\b|\bhas been removed\b/i

/**
 * Whether a reason says that the video is blocked in the viewer's country.
 * @param {string} reason
 * @returns {boolean}
 */
export function isRegionRestrictedReason(reason) {
  return REGION.test(reason)
}

/**
 * The texts of a raw `playabilityStatus` that say why YouTube can't play a
 * video, from its reason and either kind of error screen.
 * @param {any} playability
 * @returns {string}
 */
export function getPlayabilityReasonText(playability) {
  const screen = playability?.errorScreen
  const errorReason = screen?.playerErrorMessageRenderer
  const interstitial = screen?.playerInterstitialRenderer?.content?.interstitialViewModel
  return [
    playability?.reason,
    errorReason?.reason?.simpleText,
    ...(errorReason?.reason?.runs?.map(run => run.text) ?? []),
    errorReason?.subreason?.simpleText,
    ...(errorReason?.subreason?.runs?.map(run => run.text) ?? []),
    interstitial?.title?.content,
    interstitial?.description?.content
  ].filter(text => typeof text === 'string').join(' ')
}

/**
 * @param {string} reason
 * @returns {VideoAvailability | null}
 */
function classifyReason(reason) {
  if (REGION.test(reason)) return null
  if (PRIVATE.test(reason)) return 'private'
  if (DELETED.test(reason)) return 'deleted'
  if (UNAVAILABLE.test(reason)) return 'unavailable'
  return null
}

/**
 * Classifies a YouTube player response, which needs an English session for
 * its reasons. Region blocks, age checks, bot checks and members-only videos
 * say nothing about the video being removed.
 * @param {any} response
 * @param {string} videoId
 * @returns {VideoAvailability}
 */
export function classifyPlayerAvailability(response, videoId) {
  const reason = getPlayabilityReasonText(response?.playabilityStatus)
  // Region blocks are errors too, with a bare "Video unavailable" among them.
  if (describesVideo(response, videoId) && !REGION.test(reason)) {
    return response.microformat?.playerMicroformatRenderer?.isUnlisted === true ? 'unlisted' : 'available'
  }
  return classifyReason(reason) ?? 'uncertain'
}

/**
 * Whether a player response describes the video, which YouTube only does for
 * videos that exist and that it shows to the viewer. It still refuses to play
 * many of them, such as to sessions without a PO token ("The page needs to be
 * reloaded") or behind an age check, but sends their details and microformat.
 * @param {any} response
 * @param {string} videoId
 * @returns {boolean}
 */
export function describesVideo(response, videoId) {
  const status = response?.playabilityStatus?.status
  return response?.videoDetails?.videoId === videoId &&
    (status === 'OK' || status === 'LIVE_STREAM_OFFLINE' || !!response.microformat?.playerMicroformatRenderer)
}

/**
 * Classifies an Invidious or Yattee video response. Their errors pass on
 * YouTube's reason, but a bare "Video unavailable" can also mean that the
 * instance is blocked, so it stays uncertain.
 * @param {any} response
 * @param {string} videoId
 * @returns {VideoAvailability}
 */
export function classifyInvidiousAvailability(response, videoId) {
  if (response?.videoId === videoId) return response.isListed === false ? 'unlisted' : 'available'
  const reason = [response?.error, response?.detail].filter(text => typeof text === 'string').join(' ')
  return classifyReason(reason) ?? 'uncertain'
}

/**
 * Whether a channel's total view count fell by more than view-count audits
 * usually take off: 0.1% of the total, and at least 100 views. Audits remove
 * invalid views in small steps, while a removed video takes all of its views
 * with it. This only asks for a check of the channel's known videos; only
 * their own checks tell whether one was removed.
 * @param {unknown} previous
 * @param {unknown} current
 */
export function isMeaningfulViewCountDrop(previous, current) {
  if (!isViewCount(previous) || !isViewCount(current)) return false
  return previous - current >= Math.max(100, previous * 0.001)
}

/**
 * Zero counts, as a channel that removed or hid all of its videos can have
 * @param {unknown} count
 * @returns {count is number}
 */
export function isViewCount(count) {
  return Number.isSafeInteger(count) && /** @type {number} */ (count) >= 0
}

/**
 * A channel's total view count from the text of its About page, such as
 * "1,234,567 views". Rounded counts such as "1.2M views" or, in the language
 * set with `setYouTubeTextLanguage`, "1,2 Mio. Aufrufe" are too coarse to
 * show a drop, so they give null like missing ones.
 * @param {unknown} text
 * @returns {number | null}
 */
export function parseChannelViewCount(text) {
  if (typeof text !== 'string') return null
  // Such as Arabic-Indic digits
  const normalized = normalizeYouTubeText(text)
  if (!/\d/.test(normalized) || parseCompactNumber(normalized) !== null) return null
  const count = Number(normalized.replaceAll(/\D+/g, ''))
  return isViewCount(count) ? count : null
}
