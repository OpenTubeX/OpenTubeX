// @ts-check
// What the core knows about the native player. The app reports changes, and
// between reports the position follows the clock, so that the shared code can
// ask for it at any time like it asks a media element.
import { shallowReactive } from 'vue'
import { ErrorCode } from '../stubs/shaka-player.js'

/** The app reports the position several times a second, so a longer silence means that playback stalled. */
const MAX_EXTRAPOLATION_MS = 1500

/**
 * @typedef {object} PlayerReport
 * @property {number} position seconds
 * @property {number | null} duration
 * @property {number} seekStart
 * @property {number | null} seekEnd
 * @property {boolean} paused
 * @property {boolean} buffering
 * @property {boolean} ended
 * @property {boolean} loaded whether the source's tracks are known
 * @property {boolean} hasPosition whether media played or the viewer sought since the source loaded
 * @property {boolean} intended whether playback continues once the player can
 * @property {boolean} repeating by looping or A-B repeat
 * @property {number} rate
 * @property {boolean} muted
 * @property {boolean} pictureInPicture
 * @property {boolean} outsideTab whether it plays in the mini player or in Picture-in-Picture
 * @property {string | null} sabrUrl
 * @property {Record<string, any>} handoff captions, quality, loops and speed for a player that replaces this one
 */

/** @returns {PlayerReport} */
const initialReport = () => ({
  position: 0,
  duration: null,
  seekStart: 0,
  seekEnd: null,
  paused: true,
  buffering: false,
  ended: false,
  loaded: false,
  hasPosition: false,
  intended: false,
  repeating: false,
  rate: 1,
  muted: false,
  pictureInPicture: false,
  outsideTab: false,
  sabrUrl: null,
  handoff: {},
})

export function createPlayerState() {
  const report = shallowReactive(initialReport())
  let reportedAt = performance.now()

  /** Where the player is now. */
  function position() {
    if (report.paused || report.buffering || report.ended || !report.loaded) return report.position
    const elapsed = Math.min(Math.max(0, performance.now() - reportedAt), MAX_EXTRAPOLATION_MS) / 1000
    const reached = report.position + elapsed * report.rate
    return report.duration === null ? reached : Math.min(reached, Math.max(report.position, report.duration))
  }

  return {
    report,
    position,
    /** @param {Partial<PlayerReport>} change */
    update(change) {
      // The clock kept the old values until now
      if (!('position' in change) && ('paused' in change || 'rate' in change || 'buffering' in change)) report.position = position()
      reportedAt = performance.now()
      Object.assign(report, change)
    },
    /**
     * A new source starts without the old one's media.
     * @param {number} startTime
     */
    restart(startTime) {
      reportedAt = performance.now()
      Object.assign(report, { position: startTime, duration: null, seekStart: 0, seekEnd: null, ended: false, loaded: false, hasPosition: false, buffering: false })
    },
  }
}

/** @typedef {ReturnType<typeof createPlayerState>} PlayerState */

/**
 * @typedef {object} NativePlayerError
 * @property {number} code what Shaka Player calls the failure, such as 1001 for an HTTP error
 * @property {string} [url] the request that failed
 * @property {number} [httpStatus] of an HTTP error
 * @property {string} [message]
 */

/**
 * The shared recovery reads the details of a failure from Shaka's `data`.
 * @param {NativePlayerError} error
 */
export function toPlayerError({ code, url, httpStatus, message = '' }) {
  /** @type {unknown[]} */
  let data = [url, null, message]
  if (code === ErrorCode.BAD_HTTP_STATUS) data = [url, httpStatus ?? 0]
  // Named like Chromium's failed requests, which is how the recovery recognizes a lost connection
  if (code === ErrorCode.HTTP_ERROR) data = [url, new TypeError(`Failed to fetch: ${message}`)]
  if (code === ErrorCode.TIMEOUT) data = [url]
  return { code, data, message }
}
