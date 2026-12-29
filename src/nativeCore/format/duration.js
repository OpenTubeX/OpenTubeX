// @ts-check
import store from '../../renderer/store/index'
import { getSecondsAtStartingSpeed } from '../../renderer/helpers/startingSpeed.js'
import { formatDurationAsTimestamp } from './text.js'

/** Stands for the icon of a length at the playback speed, see ShownDuration.kt. */
const SPEED_ICON = '\uFFFC'

/** @typedef {{ lengthSeconds: number, author?: string | null, authorId?: string | null, isMusic?: boolean }} TimedVideo */

/**
 * How long a video takes from where the user opens it.
 * @param {TimedVideo} video
 * @param {{ tabId?: string, playlist?: () => any }} [opening] the tab, by default the one on screen, and the user playlist
 */
export function secondsAtSpeed(video, { tabId, playlist } = {}) {
  const { getters } = store
  // Lists would depend on the tab on screen otherwise, and format their entries again whenever that changes.
  if (!getters.getShowDurationsAtPlaybackSpeed) return video.lengthSeconds
  return getSecondsAtStartingSpeed(video, tabId ?? getters.getPresentedTabId, playlist)
}

/**
 * The text for a length, and for one at the playback speed also the `regular` one,
 * which shows instead while a mouse or the focus of keys is on it.
 * @param {number} lengthSeconds
 * @param {number} atSpeed
 */
export function durationTexts(lengthSeconds, atSpeed) {
  const regular = formatDurationAsTimestamp(lengthSeconds)
  const text = atSpeed === lengthSeconds ? regular : formatDurationAsTimestamp(atSpeed)
  return text === regular ? { text, regular: undefined } : { text: `${SPEED_ICON}\u00A0${text}`, regular }
}

/** @param {TimedVideo} video @param {Parameters<typeof secondsAtSpeed>[1]} [opening] */
export function videoDuration(video, opening) {
  return durationTexts(video.lengthSeconds, secondsAtSpeed(video, opening))
}
