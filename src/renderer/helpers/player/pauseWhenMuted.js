// Only the player that a mute paused resumes, and any playback in between
// forgets it, so raising the volume never starts a player in another tab.
/** @type {HTMLMediaElement | null} */
let mutePausedMedia = null

/**
 * Pauses playback while the player or the device is muted, and resumes it
 * once neither is muted anymore, unless playback started again in between.
 * @param {{ isEnabled: () => boolean, getMedia: () => HTMLMediaElement | null | undefined }} options
 */
export function createPauseWhenMutedController({ isEnabled, getMedia }) {
  let playerMuted = false
  let deviceMuted = false

  /** @param {() => void} change */
  function apply(change) {
    const wasMuted = playerMuted || deviceMuted
    change()
    const muted = playerMuted || deviceMuted
    const media = getMedia()
    if (!media || muted === wasMuted) return

    if (muted) {
      if (isEnabled() && !media.paused && !media.ended) {
        media.pause()
        mutePausedMedia = media
      }
    } else if (mutePausedMedia === media) {
      mutePausedMedia = null
      if (isEnabled() && media.paused) {
        media.play().catch(error => console.error('Could not resume playback after unmuting', error))
      }
    }
  }

  return {
    /** @param {boolean} muted Whether the player is muted or at volume 0 */
    setPlayerMuted(muted) {
      apply(() => { playerMuted = muted })
    },
    /**
     * @param {boolean} muted Whether the device's media volume is 0
     * @param {boolean} [initial] Whether this is the first reading, which only records the state
     */
    setDeviceMuted(muted, initial = false) {
      if (initial) {
        deviceMuted = muted
      } else {
        apply(() => { deviceMuted = muted })
      }
    },
    /** Call when playback starts, so a later unmute leaves other playback alone. */
    handlePlay() {
      mutePausedMedia = null
    },
    dispose() {
      if (mutePausedMedia === getMedia()) mutePausedMedia = null
    },
  }
}
