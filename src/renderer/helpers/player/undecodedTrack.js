// @ts-check
// Media elements play files without the track they have no decoder for, and
// don't tell.

/** By then a decoder that works has put something out */
const DECODING_SECONDS = 3

/** @param {any} media a media element, whose counters differ between browsers */
function playsSound(media) {
  if ('mozHasAudio' in media) return media.mozHasAudio
  if ('audioTracks' in media) return media.audioTracks.length > 0
  return media.webkitAudioDecodedByteCount !== 0
}

/**
 * @param {HTMLMediaElement} media
 * @param {{ hasAudio: boolean, hasVideo: boolean }} tracks what the file has
 * @param {number} playedSeconds
 * @returns {'sound' | 'picture' | null} the track of the file that doesn't play
 */
export function findUndecodedTrack(media, { hasAudio, hasVideo }, playedSeconds) {
  if (!(media instanceof HTMLVideoElement) || playedSeconds < DECODING_SECONDS) return null
  if (hasVideo && media.videoWidth === 0) return 'picture'
  return hasAudio && !playsSound(media) ? 'sound' : null
}
