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
    this.playerHandoffState = {
      ...payload,
      loopEnabled: payload?.loopEnabled === true,
      playbackRate: payload?.playbackRate > 0.07 ? payload.playbackRate : this.currentPlaybackRate,
      videoQuality: this.normalizeVideoQuality(payload?.videoQuality) ||
        this.normalizeVideoQuality(this.currentVideoQuality) || null,
    }
  },

  /** The player that replaces the current one continues as this one is now */
  keepPlayerStateForNextPlayer() {
    const player = this.$refs.player
    if (!player) return
    const state = player.getPlayerHandoffState()
    // Without one, such as after an early error, the next player starts like this one did
    if (state) this.setPlayerHandoffState(state)
    this.keepPlaybackPositionForNextPlayer()
  },

  /** Reloads the current video where it is playing, or where it was before an error, also without saved progress */
  async reloadViewAtPlaybackPosition() {
    this.preserveTitleOnNextReload = true
    const timestamp = this.getTimestamp() || this.oneTimeTimestamp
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
