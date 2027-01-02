// @ts-check
// Stands in for src/renderer/helpers/player/seekHistory.js. The native player
// keeps the seek histories, so it also forgets them.
import { emit } from '../transport.js'

/** @param {Iterable<string>} videoIds */
export function forgetSeekHistories(videoIds) {
  const ids = [...videoIds]
  if (ids.length > 0) emit('seekHistory.forget', { videoIds: ids })
}

/** The app knows its tabs. */
export function forgetClosedIncognitoSeekHistories() {}

export function clearSeekHistories() {
  emit('seekHistory.clear')
}
