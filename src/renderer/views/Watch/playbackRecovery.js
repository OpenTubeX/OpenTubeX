// @ts-check

// timeupdate fires about four times a second, so a natural tick stays well
// under a second even at the fastest playback rate, while the smallest seek
// shortcut jumps 5s. Anything above this is a seek and must not count as played
// content, otherwise seeking around a broken stream would keep handing it fresh
// recovery attempts.
export const MAX_PLAYBACK_TICK_SECONDS = 2
// A SABR session can go stale more than once during a long video, so the
// refetch budget is per incident rather than per video: it refills once the
// refreshed stream has played this many seconds, and only bounds reload loops
// where the refreshed stream fails again before it ever settles.
export const MAX_SABR_RELOADS = 3
// Natural playback after which a reloaded or retried stream counts as healthy
// and may spend its budget again.
export const RELOAD_SETTLE_SECONDS = 30
// Natural playback after which a recovered stream no longer needs its notice.
export const NOTICE_SETTLE_SECONDS = 10
// The refill above deliberately has no time limit, so a video that breaks every
// time it has played just past the settle threshold could otherwise reload for
// ever. This is the hard stop for a whole video: once it is spent the format
// fallback runs and the video settles on something that plays.
export const MAX_RELOADS_PER_VIDEO = 8

/**
 * A bounded number of recovery attempts. With `settleSeconds`, a stream that
 * plays that long after its last attempt has proven itself, and the attempts
 * refill. Without it, only `reset()` refills them, such as for the next video.
 * @param {{ maxAttempts: number, settleSeconds?: number }} options
 */
export function createRecoveryBudget({ maxAttempts, settleSeconds = Infinity }) {
  let attempts = 0
  let playedSeconds = 0

  const reset = () => {
    attempts = 0
    playedSeconds = 0
  }

  return {
    get attempts() { return attempts },
    /** Natural playback since the last attempt */
    get playedSeconds() { return playedSeconds },
    get available() { return attempts < maxAttempts },
    /** @returns {boolean} whether an attempt was left, which this call spends */
    tryConsume() {
      if (attempts >= maxAttempts) return false
      attempts++
      playedSeconds = 0
      return true
    },
    /**
     * Counts natural playback towards settling a spent budget.
     * @param {number} seconds
     * @returns {boolean} whether the budget settled and refilled
     */
    onPlaybackTick(seconds) {
      if (attempts === 0) return false
      playedSeconds += seconds
      if (playedSeconds < settleSeconds) return false
      reset()
      return true
    },
    reset,
  }
}

/** @typedef {ReturnType<typeof createRecoveryBudget>} RecoveryBudget */

/**
 * The recovery budgets of the Watch page's player, which bound how often each
 * way of recovering from a stream failure may run for the current video.
 */
export function createPlaybackRecovery() {
  const budgets = {
    // Reloads of the SABR session after a stream failure or SABR's own reload request
    sabrReload: createRecoveryBudget({ maxAttempts: MAX_SABR_RELOADS, settleSeconds: RELOAD_SETTLE_SECONDS }),
    sabrReloadPerVideo: createRecoveryBudget({ maxAttempts: MAX_RELOADS_PER_VIDEO }),
    // One more reload after YouTube withheld media pending attestation; an
    // unattested session only gets media up to the same point in the video
    withheldSabrReload: createRecoveryBudget({ maxAttempts: 1 }),
    // Player reloads of a non-SABR built-in stream with its current streams
    playerReload: createRecoveryBudget({ maxAttempts: 1, settleSeconds: RELOAD_SETTLE_SECONDS }),
    playerReloadPerVideo: createRecoveryBudget({ maxAttempts: MAX_RELOADS_PER_VIDEO }),
    // In-place retries once the stream's server answers again
    networkRetry: createRecoveryBudget({ maxAttempts: 1, settleSeconds: RELOAD_SETTLE_SECONDS }),
    // Reloads with fresh streaming data: the page, or the yt-dlp streams
    streamErrorReload: createRecoveryBudget({ maxAttempts: 1 }),
    androidHttpRetry: createRecoveryBudget({ maxAttempts: 1 }),
    visionOsRefusalRefresh: createRecoveryBudget({ maxAttempts: 1 }),
    engineFallback: createRecoveryBudget({ maxAttempts: 1 }),
    ipBlockRecovery: createRecoveryBudget({ maxAttempts: 1 }),
    // Several recovery paths can apply the same yt-dlp source to one video
    rateLimitNotice: createRecoveryBudget({ maxAttempts: 1 }),
    // Keeps the stream recovery notice until the recovered stream plays on
    notice: createRecoveryBudget({ maxAttempts: 1, settleSeconds: NOTICE_SETTLE_SECONDS }),
  }

  /** @type {number | null} where the SABR stream played at its last time update since a reload */
  let sabrReloadPosition = null
  let playbackProgressed = false

  /** @param {RecoveryBudget[]} pair */
  const tryConsumeBoth = ([incident, perVideo]) => {
    if (!incident.available || !perVideo.available) return false
    incident.tryConsume()
    perVideo.tryConsume()
    return true
  }

  return {
    ...budgets,
    /** Whether the current video has played naturally, so a recovery interrupts playback */
    get playbackProgressed() { return playbackProgressed },

    canReloadSabr() {
      return budgets.sabrReload.available && budgets.sabrReloadPerVideo.available
    },
    /**
     * Spends a SABR reload, counting the reloaded stream's playback from `position`.
     * @param {number} position
     */
    tryConsumeSabrReload(position) {
      if (!tryConsumeBoth([budgets.sabrReload, budgets.sabrReloadPerVideo])) return false
      sabrReloadPosition = position
      return true
    },
    tryConsumePlayerReload() {
      return tryConsumeBoth([budgets.playerReload, budgets.playerReloadPerVideo])
    },
    /** Restarts the notice's settle time for a newly shown notice */
    showNotice() {
      budgets.notice.reset()
      budgets.notice.tryConsume()
    },

    /**
     * Counts the SABR stream's playback since its last reload. Unlike the
     * other budgets, it measures from the reload position, which every time
     * update moves, so a jump larger than a tick does not count either.
     * @param {number} currentSeconds
     * @param {boolean} natural whether the update is natural playback, not a seek or a paused player's
     * @returns {boolean} whether the SABR reload budget settled
     */
    onTimeUpdate(currentSeconds, natural) {
      if (sabrReloadPosition === null) return false
      const elapsed = currentSeconds - sabrReloadPosition
      sabrReloadPosition = currentSeconds
      if (!natural || !(elapsed > 0 && elapsed <= MAX_PLAYBACK_TICK_SECONDS) || !budgets.sabrReload.onPlaybackTick(elapsed)) return false
      sabrReloadPosition = null
      return true
    },

    /**
     * Counts a tick of natural playback, which is neither a seek nor paused.
     * @param {number} seconds
     * @param {{ playerReloadMaySettle: boolean, noticeShown: boolean }} state whether
     *   the reloaded player's own streams play, rather than an outgoing player's,
     *   and whether the notice is still shown
     * @returns {boolean} whether the notice settled
     */
    onNaturalPlayback(seconds, { playerReloadMaySettle, noticeShown }) {
      playbackProgressed = true
      budgets.networkRetry.onPlaybackTick(seconds)
      if (playerReloadMaySettle) budgets.playerReload.onPlaybackTick(seconds)
      return noticeShown && budgets.notice.onPlaybackTick(seconds)
    },

    resetForVideo() {
      for (const budget of Object.values(budgets)) budget.reset()
      sabrReloadPosition = null
      playbackProgressed = false
    },
  }
}

/** @typedef {ReturnType<typeof createPlaybackRecovery>} PlaybackRecovery */
