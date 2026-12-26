// Chromium's FFmpeg decoders name the packet they rejected, such as a corrupt
// audio frame in a Twitch VOD: "PIPELINE_ERROR_DECODE: Failed to send audio
// packet for decoding: {timestamp=19502931 duration=23220 size=464 ...}"
const REJECTED_PACKET = /Failed to send (?:audio|video) packet for decoding: \{timestamp=(-?\d+) duration=(\d+)/
const MEDIA_ERR_DECODE = 3

/** Past the rejected packet, so that rounding of the start position can't select it again */
const SKIP_MARGIN_SECONDS = 0.01
/** Rejected packets within this distance of the previous restart belong to the same damage */
const DAMAGE_RANGE_SECONDS = 10
/**
 * Earlier failures, such as after seeking back, are other damage. The playback
 * position can be slightly before where it restarted.
 */
const DAMAGE_BEFORE_RESTART_SECONDS = 1
/**
 * Restarts within one damage before the error is reported. A video decoder
 * starts at the keyframe before the position, so the same packet can fail
 * again. The later restarts move 1, 2, 4 and 8 seconds further.
 */
const MAX_RESTARTS = 5

/**
 * @typedef {object} UndecodablePacketSkip
 * @property {number} position where playback restarts
 * @property {number} restarts restarts within this damage
 */

/**
 * Whether the decoder rejected a packet, which decoding it again can't fix.
 * @param {{ code: number, message: string } | null} error the media element's error
 * @returns {boolean}
 */
export function isRejectedPacketError(error) {
  return error?.code === MEDIA_ERR_DECODE && REJECTED_PACKET.test(error.message)
}

/**
 * Chooses where to restart playback after the decoder rejected a packet,
 * which the media element can't recover from by itself.
 * @param {{ code: number, message: string } | null} error the media element's error
 * @param {number} position the playback position when the error occurred
 * @param {UndecodablePacketSkip | null} previous the previous restart of this source
 * @returns {UndecodablePacketSkip | null} null when the error isn't a rejected packet or restarts didn't get past it
 */
export function getUndecodablePacketSkip(error, position, previous) {
  if (error?.code !== MEDIA_ERR_DECODE) return null
  const match = REJECTED_PACKET.exec(error.message)
  if (match === null) return null

  const packetEnd = (Number(match[1]) + Number(match[2])) / 1_000_000
  // The decoders work slightly ahead of the playback position. Don't follow
  // a timestamp from another timeline far away from it.
  const failedAt = Math.abs(packetEnd - position) < DAMAGE_RANGE_SECONDS ? Math.max(position, packetEnd) : position

  if (previous === null || failedAt < previous.position - DAMAGE_BEFORE_RESTART_SECONDS ||
    failedAt >= previous.position + DAMAGE_RANGE_SECONDS) {
    return { position: failedAt + SKIP_MARGIN_SECONDS, restarts: 1 }
  }
  if (previous.restarts >= MAX_RESTARTS) return null
  return {
    position: Math.max(failedAt + SKIP_MARGIN_SECONDS, previous.position + 2 ** (previous.restarts - 1)),
    restarts: previous.restarts + 1
  }
}
