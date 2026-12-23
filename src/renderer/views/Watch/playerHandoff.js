/** Hands the state of a player to the one that replaces it, such as after a reload. */
export const playerHandoffMethods = {
  /** The player that replaces the current one starts where it is, also without saved progress */
  keepPlaybackPositionForNextPlayer: function () {
    const timestamp = this.getTimestamp()
    if (timestamp > 0) {
      this.oneTimeTimestamp = timestamp
    }
  },

  /**
   * Keeps the state of the outgoing player, such as its captions, speed and
   * loops, for the player that replaces it after a reload or engine switch.
   * @param {object} [payload] the player's `getPlayerHandoffState()`
   */
  setPlayerHandoffState(payload) {
    const wasPlaying = payload?.wasPlaying === true
    this.resumePlaybackAfterSabrReload = wasPlaying
    this.suppressAutoplayAfterSabrReload = !wasPlaying
    const playbackRate = Number(payload?.playbackRate)
    const restoredPlaybackRate = Number.isFinite(playbackRate) && playbackRate > 0.07
      ? playbackRate
      : this.currentPlaybackRate
    this.playerHandoffState = {
      captionIndex: Number.isInteger(payload?.captionIndex) ? payload.captionIndex : null,
      captionTimingOffset: Number.isFinite(payload?.captionTimingOffset) ? payload.captionTimingOffset : 0,
      localCaptions: Array.isArray(payload?.localCaptions) ? payload.localCaptions : [],
      playbackRate: restoredPlaybackRate,
      videoQuality: this.normalizeVideoQuality(payload?.videoQuality) ||
        this.normalizeVideoQuality(this.currentVideoQuality) || null,
      networkQualityLimitOverridden: payload?.networkQualityLimitOverridden === true,
      limitedConnection: Number.isInteger(payload?.limitedConnection) ? payload.limitedConnection : null,
      loopEnabled: payload?.loopEnabled === true,
      abRepeat: {
        start: Number.isFinite(payload?.abRepeat?.start) ? payload.abRepeat.start : null,
        end: Number.isFinite(payload?.abRepeat?.end) ? payload.abRepeat.end : null,
        enabled: payload?.abRepeat?.enabled === true
      },
      repeatStats: payload?.repeatStats ?? null
    }
  },

  /** Reloads the current video where it is playing, also without saved progress */
  async reloadViewAtPlaybackPosition() {
    this.preserveTitleOnNextReload = true
    const timestamp = this.getTimestamp()
    if (timestamp > 0) {
      // Reload at the middle should restart at current timestamp
      const reloadLocation = {
        path: this.tabRoute.path,
        query: { ...this.tabRoute.query, oneTimeTimestamp: timestamp },
      }

      if (this.tabRouter.resolve(reloadLocation).fullPath !== this.tabRoute.fullPath) {
        // The route watcher owns this reload. Calling reloadView here as well
        // races two metadata requests and two player teardowns.
        await this.tabRouter.replace(reloadLocation)
        return
      }
    }
    await this.reloadView({ preserveTitle: true })
  },

  /** No player replaces the current one, so a later reload must not restore its state from now */
  forgetPlayerHandoffState() {
    this.resumePlaybackAfterSabrReload = false
    this.suppressAutoplayAfterSabrReload = false
    this.playerHandoffState = null
  },

  onResumePlaybackAfterSabrReloadDone() {
    this.resumePlaybackAfterSabrReload = false
    this.suppressAutoplayAfterSabrReload = false
  },
}
