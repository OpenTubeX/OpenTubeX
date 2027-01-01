import { markRaw } from 'vue'

import { sampleRecommendationPlayback } from '../../../recommendation-learning'
import {
  WATCH_PROGRESS_AUTOSAVE_INTERVAL_MS,
  hasReachedWatchedThreshold,
  isHistoryEntryWatched,
} from '../../helpers/history'
import { normalizeRemoveWatchedVideosThreshold } from '../../helpers/playlist-preferences-sync'
import { getYouTubeChannelKey, isSignedInToYouTube } from '../../helpers/youtube-account-state'
import { addToYouTubeWatchHistory } from '../../helpers/api/youtube-account'
import { getDescriptionText } from '../../helpers/descriptionLinks'
import { trackAppExitWrite } from '../../helpers/appExit.js'
import { getDataScope } from '../../../datastores/handlers/dataScope.js'
import { isListedInPlaylist, removeVideoFromPlaylists } from '../../helpers/playlistVideos'

/** Keeps the watch history, the saved progress and the watch statistics up to date while a video plays. */
export const watchHistoryComputed = {
  /** Whether playback saves the video's history; the end of a section doesn't mean the video was watched. */
  savesHistory: function () {
    return this.rememberHistory && !this.playsSectionDownload
  },
  /**
   * The loaded video's channels and whether it is members-only, once the
   * feeds it would appear in are loaded
   */
  subscriptionSeenVideo: function () {
    // A members-only upload that becomes public is new again, so the mark
    // waits until the metadata tells whether the video is members-only.
    const isMembersOnly = this.restrictedPlaybackError === 'members' || this.isMembersOnlyVideo
    if (this.isLoading || isMembersOnly === null || this.channelId === '' || this.isIncognitoTab ||
      !this.$store.getters.getSubscriptionCacheReady) return null
    return {
      videoId: this.videoId,
      channelIds: [this.channelId, ...this.channelCollaborators.map(collaborator => collaborator.id)],
      isMembersOnly
    }
  },
  historyRetentionEnabled: function () {
    const days = Number(this.$store.getters.getHistoryRetentionDays)
    return Number.isInteger(days) && days > 0
  },
  enableVideoMetadataCache: function () {
    return process.env.IS_ELECTRON && this.$store.getters.getEnableVideoMetadataCache && !this.isIncognitoTab
  },
  watchStatsResetAt: function () {
    return this.$store.getters.getWatchStatsResetAt
  },
  watchedPercentageThreshold: function () {
    return this.$store.getters.getWatchedPercentageThreshold
  },
}

export const watchHistoryMethods = {
  async updateVideoMetadataCache() {
    if (
      !this.enableVideoMetadataCache ||
      this.isLoading ||
      // The /next data can localize the title and description
      this.watchNextPending ||
      this.videoMetadataIncomplete ||
      !this.hasResolvedVideoTitle ||
      (this.localFilePlayback && !this.channelId) ||
      typeof window.ftElectron?.videoMetadataCache?.update !== 'function'
    ) {
      return
    }

    const loadGeneration = this.videoLoadGeneration
    const videoId = this.videoId
    // The local API's description is HTML, Invidious sends its HTML separately.
    const texts = this.videoMetadataTexts ?? (this.videoDescriptionHtml === ''
      ? { description: getDescriptionText(this.videoDescription ?? ''), descriptionHtml: this.videoDescription ?? '' }
      : { description: this.videoDescription ?? '' })

    try {
      const history = await window.ftElectron.videoMetadataCache.update({
        videoId,
        // The history tracks the creator's edits, so it keeps the original
        // title and description, not YouTube's translation of them.
        title: texts.title || this.videoTitle,
        description: texts.description,
        descriptionHtml: texts.descriptionHtml,
        localizedTitle: texts.localizedTitle,
        localizedDescription: texts.localizedDescriptionHtml === undefined ? undefined : getDescriptionText(texts.localizedDescriptionHtml),
        localizedDescriptionHtml: texts.localizedDescriptionHtml,
        thumbnailUrl: this.thumbnail ?? '',
        observedAt: Date.now()
      })

      if (
        this.isCurrentVideoLoad(loadGeneration, videoId) &&
        this.enableVideoMetadataCache
      ) {
        this.videoMetadataHistory = history
      }
    } catch (error) {
      console.error('Failed to update the video metadata cache', error)
    }
  },

  /**
   * Startup reads the history after the first paint. Reads the video's
   * record before then, as its saved position and details are kept.
   * @param {string} videoId
   */
  loadHistoryEntry(videoId) {
    if (!this.$store.state.history.historyDeferred || !videoId) {
      this.historyEntryPendingId = null
      return
    }
    this.historyEntryPendingId = videoId
    this.$store.dispatch('ensureHistoryEntries', [videoId]).catch(console.error).finally(() => {
      if (this.historyEntryPendingId === videoId) this.historyEntryPendingId = null
    })
  },

  refreshHistoryMetadata: async function (loadGeneration, videoId) {
    // A progress save still in flight would be overwritten with the older stored value,
    // including one that starts while this waits
    let write
    do {
      write = this.latestHistoryWrite
      await write?.catch(() => {})
    } while (write !== this.latestHistoryWrite)
    // The trailer can replace a saved download whose history had started
    if (this.isCurrentVideoLoad(loadGeneration, videoId) && this.historyEntryExists && !this.isPaidTrailer) {
      this.addToHistory(this.historyEntry.watchProgress)
    }
  },

  /**
   * @param {number | (() => number)} watchProgress a function reads it once the entry is read
   * @param {boolean} [isWatched] by default what the entry says, or the watched mark still on its way to it
   */
  writeHistory: function (watchProgress, isWatched = this.watchedMarkPendingVideoIds.has(this.videoId) || isHistoryEntryWatched(this.historyEntry)) {
    if (typeof watchProgress === 'function') watchProgress = watchProgress()
    const now = Date.now()
    // Local playback can start before channel metadata is available.
    const metadata = this.localFilePlayback && (this.downloadedPlaybackWithoutMetadata || !this.channelId) && this.historyEntry
      ? this.historyEntry
      : {
          title: this.videoTitle,
          author: this.channelName,
          authorId: this.channelId,
          published: this.videoPublished > 0 ? this.videoPublished : this.historyEntry?.published,
          description: this.videoDescription,
          viewCount: this.videoViewCount,
        }
    const videoData = {
      ...this.historyEntry,
      ...metadata,
      videoId: this.videoId,
      lengthSeconds: this.videoLengthSeconds,
      watchProgress: watchProgress,
      isWatched,
      timeWatched: now,
      isLive: this.isLive,
      isUpcoming: this.isUpcoming,
      // Lets Home's recommendations leave music out
      ...(this.isMusicVideo ? { isMusic: true } : {}),
      type: 'video',
    }

    this.historyLastTouchedAt = now
    // The playlist this write saves once it succeeds, even when another video
    // starts meanwhile. A failed write keeps it for the next one, as saved on
    // its own it would be replaced by the record.
    const playlist = this.pendingLastViewedPlaylist?.videoId === videoData.videoId
      ? this.pendingLastViewedPlaylist
      : null
    const write = Promise.resolve(this.updateHistory(videoData))
    write.then(saved => {
      if (saved !== false && playlist) this.saveLastViewedPlaylist(playlist)
    }, () => {})
    this.latestHistoryWrite = trackAppExitWrite(write)
    return this.latestHistoryWrite
  },

  // A record built before the playlist reaches the cache would replace it. So
  // `refreshHistoryMetadata` waits for this write too, and the playlist stays
  // pending until then, for `writeHistory` to save it again after its record.
  saveLastViewedPlaylist(playlist) {
    const pending = this.pendingLastViewedPlaylist
    // A replay chose another playlist meanwhile, which it saves itself
    if (pending && pending !== playlist && pending.videoId === playlist.videoId) return
    const write = Promise.resolve(this.updateLastViewedPlaylist(playlist))
    write.then(saved => {
      if (saved !== false && this.pendingLastViewedPlaylist === playlist) this.pendingLastViewedPlaylist = null
    }, () => {})
    this.latestHistoryWrite = trackAppExitWrite(write)
  },

  /** Saves the playlist of a replay after the first play's record and playlist, which can still be saving. */
  persistReplayedPlaylist() {
    const playlist = this.lastViewedPlaylistUpdate()
    if (!playlist) return
    this.pendingLastViewedPlaylist = playlist
    Promise.resolve(this.latestHistoryWrite).then(saved => {
      // After a failed write, the next record saves it.
      if (saved !== false) this.saveLastViewedPlaylist(playlist)
    }, () => {})
  },

  /**
   * Lets the history and watched progress change once the viewer has played
   * the video for a few seconds or chosen a position, so opening it only to
   * read its comments leaves them unchanged.
   * @param {number} [chosenSeconds] where the viewer seeked to
   */
  engageHistory(chosenSeconds) {
    // A paid video's trailer stays out of its history, and a saved download
    // that plays again afterwards engages it then. A section's time and
    // positions aren't the video's either.
    if (this.isPaidTrailer || this.playsSectionDownload) return
    this.historyEngaged = true
    // A seek before the player has loaded still decides the first write
    if (chosenSeconds !== undefined) this.historyChosenSeconds = chosenSeconds
    this.startPlaybackHistory()
  },

  startPlaybackHistory() {
    // A section's playback holds the history back until the whole video plays
    if (this.playbackHistoryStarted || !this.historyEngaged || !this.videoPlayerLoaded || this.playsSectionDownload) { return }
    this.playbackHistoryStarted = true

    if (this.savesHistory) {
      // At a 0% threshold, joining the history already counts as watched, even
      // when the viewer pauses or leaves before the next time update could mark it.
      const marksWatched = this.watchedPercentageThreshold === 0 && !this.isUpcoming && !this.isLive &&
        !isHistoryEntryWatched(this.historyEntry) && !this.isWatchedMarkApplied()
      // With progress saving off, a seek or timestamp link only sets where playback continues.
      // Otherwise, the chosen position also keeps this write from overtaking the progress
      // saved right after it, such as when leaving.
      // The saved progress is read once the entry is, as startup may not have read it yet.
      const chosen = this.watchedProgressSavingEnabled ? this.historyChosenSeconds ?? this.timestamp : null
      // While startup reads the history, the record write waits for it, so the
      // playlist is saved after a record write succeeds instead of before it.
      const writeWaits = this.$store.state.history.historyDeferred
      // This playback's playlist replaces one an earlier playback kept.
      this.pendingLastViewedPlaylist = writeWaits ? this.lastViewedPlaylistUpdate() : null
      const watchProgress = () => chosen ?? this.historyEntry?.watchProgress ?? 0
      if (marksWatched) this.saveWatchedMark(watchProgress)
      else this.addToHistory(watchProgress)

      // Must be called AFTER history entry inserted
      // Otherwise the value is not saved for first time watched videos
      if (!writeWaits) this.handlePlaylistPersisting()
    }

    this.updateLocalPlaylistLastPlayedAtSometimes()

    // Restoring or reloading the tab later resumes from the history instead.
    // Until then, reloading the player keeps starting at the timestamp.
    if (process.env.IS_NATIVE && this.timestamp !== null) {
      this.consumeTimestamp()
    }
  },

  keepHistoryEntryAlive(currentSeconds) {
    const now = Date.now()
    if (
      !this.savesHistory ||
      !this.historyRetentionEnabled ||
      !this.playbackHistoryStarted ||
      this.isUpcoming ||
      // Switching from a saved download to the trailer keeps the started history
      this.isPaidTrailer ||
      this.isLive ||
      this.isPlaybackPaused() ||
      // Retention counts whole days. Each touch also starts a sync, so refresh
      // with the watch statistics sync instead of every minute.
      now - this.historyLastTouchedAt < 10 * 60_000
    ) {
      return
    }

    // The saved progress is read once the entry is, as startup may not have read it yet.
    this.addToHistory(this.watchedProgressSavingEnabled
      ? currentSeconds
      : () => this.historyEntry?.watchProgress ?? 0)
  },

  // Auto mode also keeps the position when the app closes without a pause or page exit
  saveWatchProgressWhilePlaying() {
    const now = Date.now()
    if (
      !this.savesHistory ||
      !this.autosaveWatchedProgress ||
      !this.playbackHistoryStarted ||
      // Until the first write reaches the cache, a save would write a whole record
      !this.historyEntryExists ||
      this.isPlaybackPaused() ||
      now - this.watchProgressAutoSavedAt < WATCH_PROGRESS_AUTOSAVE_INTERVAL_MS
    ) {
      return
    }

    this.watchProgressAutoSavedAt = now
    this._saveWatchProgress(true)
  },

  /** Whether this playback had its watched mark, which the viewer can have removed since. */
  isWatchedMarkApplied() {
    return this.watchedMarkScopes.has(getDataScope())
  },

  /** @param {number | (() => number)} watchProgress see `writeHistory` */
  saveWatchedMark(watchProgress) {
    const videoId = this.videoId
    const scope = getDataScope()
    this.watchedMarkScopes.add(scope)
    this.watchedMarkPendingVideoIds.add(videoId)
    this.addToHistory(watchProgress, true).then(saved => {
      // The next time update tries again
      if (saved === false && this.videoId === videoId) this.watchedMarkScopes.delete(scope)
    }).finally(() => this.watchedMarkPendingVideoIds.delete(videoId))
  },

  markAsWatchedIfFinished(currentSeconds, isFinished = false) {
    this.removeFromPlaylistIfWatched(currentSeconds, isFinished)
    this.markWatchTimeCompleted(currentSeconds, isFinished)

    // A video that ends within the first seconds of playback still counts as played
    if (isFinished && this.historyPlaybackSeconds > 0) this.engageHistory()

    if (
      !this.savesHistory ||
      !this.playbackHistoryStarted ||
      this.isUpcoming ||
      // Switching from a saved download to the trailer keeps the started history
      this.isPaidTrailer ||
      this.isLive ||
      this.isWatchedMarkApplied() ||
      // The cache only reflects the watched state once the datastore write
      // completes; this runs on every time update, so do not queue the same
      // write again while the first one is still in flight.
      this.watchedMarkPendingVideoIds.has(this.videoId)
    ) {
      return
    }

    if (!this.hasWatchedEnough(currentSeconds, isFinished)) return
    if (isHistoryEntryWatched(this.historyEntry)) {
      this.watchedMarkScopes.add(getDataScope())
      return
    }
    this.saveWatchedMark(this.watchedProgressSavingEnabled
      ? currentSeconds
      : () => this.historyEntry?.watchProgress ?? 0)
  },

  /** Whether the video ended or played past the threshold, which seeking while paused doesn't count for */
  hasWatchedEnough(currentSeconds, isFinished, threshold = this.watchedPercentageThreshold) {
    return isFinished ||
      (!this.isPlaybackPaused() && hasReachedWatchedThreshold(currentSeconds, this.videoLengthSeconds, threshold))
  },

  /**
   * Counts the video as completed in the watch statistics once it reaches
   * the watched threshold, even when the history marked it watched before.
   * @param {number} currentSeconds
   * @param {boolean} isFinished
   */
  markWatchTimeCompleted(currentSeconds, isFinished) {
    if (this.isUpcoming || this.isPaidTrailer || this.isLive || this.playsSectionDownload) return
    if (this.hasWatchedEnough(currentSeconds, isFinished)) this.watchTimeTracker.markCompleted()
  },

  /**
   * Removes the playing video from its user playlist, and from those that also
   * remove videos watched elsewhere, once it reaches the playlist's removal
   * threshold, or the watched threshold, even when it was already marked as
   * watched before.
   * @param {number} currentSeconds
   * @param {boolean} isFinished
   */
  removeFromPlaylistIfWatched(currentSeconds, isFinished) {
    if (
      this.isIncognitoTab ||
      // The end of a section isn't the end of the video
      this.playsSectionDownload ||
      this.isUpcoming ||
      this.isPaidTrailer ||
      this.isLive
    ) {
      return
    }

    const hasWatchedEnough = threshold => this.hasWatchedEnough(currentSeconds, isFinished, threshold)
    // Like the history, other playlists wait until the video has played for a
    // few seconds: a glance at it doesn't count, and the outgoing player can
    // still report the previous video's time.
    const hasPlayed = this.historyEngaged || (isFinished && this.historyPlaybackSeconds > 0)
    const removals = this.takeWatchedElsewhereRemovals(this.videoId, this.selectedUserPlaylist?._id, currentSeconds,
      threshold => hasPlayed && hasWatchedEnough(threshold))
    const playingEntry = this.takeWatchedPlaylistEntry(hasWatchedEnough)
    if (playingEntry) removals.unshift(playingEntry)
    if (removals.length > 0) removeVideoFromPlaylists(removals, this.toastThumbnail)
  },

  /**
   * The entry to remove from the playlist that plays, once.
   * @param {(threshold: number | undefined) => boolean} hasWatchedEnough
   */
  takeWatchedPlaylistEntry(hasWatchedEnough) {
    const playlist = this.selectedUserPlaylist
    if (playlist?.removeWatchedVideos !== true || this.isRemovedPlaylistEntry() ||
      !hasWatchedEnough(normalizeRemoveWatchedVideosThreshold(playlist.removeWatchedVideosThreshold) ?? undefined)) return null

    // Without an entry ID, remove the duplicate the playlist panel shows as playing
    const shownItem = this.playlistItemId ? null : this.$refs.watchVideoPlaylist?.getPlayingItem()
    const playlistItem = playlist.videos.find((video) => this.playlistItemId
      ? video.playlistItemId === this.playlistItemId
      : shownItem?.videoId === this.videoId && shownItem.playlistItemId
        ? video.playlistItemId === shownItem.playlistItemId
        : video.videoId === this.videoId)
    if (playlistItem == null) { return null }

    // Without an entry ID, the playlist would take another entry of this video
    // for the playing one once this one is gone, and skip it.
    if (playlistItem.playlistItemId) this.playlistItemId = playlistItem.playlistItemId
    // Set before the write so later time updates do not queue it again, and
    // so reloading this video keeps playing the playlist it was removed from.
    this.watchedPlaylistVideoRemoval = {
      playlistId: playlist._id,
      videoId: this.videoId,
      playlistItemId: this.playlistItemId ?? null,
    }
    return { playlist, video: { videoId: playlistItem.videoId, playlistItemId: playlistItem.playlistItemId } }
  },

  /** Whether the playing playlist entry was removed once watched, unlike a later entry of the same video. */
  isRemovedPlaylistEntry() {
    const removal = this.watchedPlaylistVideoRemoval
    return removal?.playlistId === this.playlistId && removal.videoId === this.videoId &&
      removal.playlistItemId === (this.playlistItemId ?? null)
  },

  /**
   * The system can end a hidden app, or one swiped away in Android's
   * recents, without notice, which would lose the progress since the last save.
   */
  saveBeforeAppHides() {
    this.handleWatchProgressAutoSave()
    this.flushWatchTime()
  },

  /** Quitting the Android app destroys the page without `beforeunload`. */
  async saveBeforeAppExit() {
    this.handleWatchProgressAutoSave()
    // Quitting also waits for the history writes, see trackAppExitWrite.
    await this.flushWatchTime()
  },

  // Like YouTube's apps, once playback starts, not when a video only loads.
  addToYouTubeWatchHistory() {
    // Each channel and sign-in has its own history.
    const key = `${this.videoId}\n${getYouTubeChannelKey(this.$store.getters.getYouTubeAccount)}`
    if (this.youTubeHistoryKey === key || this.localFilePlayback || this.isOffline || this.isIncognitoTab ||
      !isSignedInToYouTube(this.$store.getters) || !this.$store.getters.getYouTubeAccountWatchHistory) {
      return
    }
    this.youTubeHistoryKey = key
    addToYouTubeWatchHistory(this.videoId).catch(error => {
      console.error('Could not add the video to the YouTube watch history', error)
      // Playing again retries.
      if (this.youTubeHistoryKey === key) this.youTubeHistoryKey = null
    })
  },

  trackRecommendationWatch(time) {
    if (!this.rememberHistory || !this.$store.getters.getEnableHomeRecommendations || this.isLoading || !this.$refs.player?.hasLoaded) {
      this.recommendationPlaybackSample = null
      this.recommendationWatchSession = null
      return
    }
    const epoch = this.$store.getters.getRecommendationEpoch
    if (!epoch) {
      if (Date.now() >= this.recommendationLoadRetryAt) {
        this.recommendationLoadRetryAt = Date.now() + 30_000
        this.$store.dispatch('loadRecommendations').catch(error => console.error('Could not load recommendation learning', error))
      }
      return
    }
    this.recommendationLoadRetryAt = 0
    if (this.recommendationWatchSession?.videoId !== this.videoId || this.recommendationWatchSession.epoch !== epoch) {
      this.recommendationWatchSession = { videoId: this.videoId, epoch, sessionId: crypto.randomUUID(), seconds: 0, savedSeconds: 0 }
      this.recommendationPlaybackSample = null
    }
    const { current, seconds } = sampleRecommendationPlayback(this.recommendationPlaybackSample, {
      videoId: this.videoId,
      time,
      now: Date.now(),
      playing: !this.isPlaybackPaused(),
      rate: this.currentPlaybackRate ?? 1,
    })
    this.recommendationPlaybackSample = current
    this.recommendationWatchSession.seconds += seconds
    if (this.recommendationWatchSession.seconds - this.recommendationWatchSession.savedSeconds >= 30) this.flushRecommendationWatch()
  },

  async flushRecommendationWatch() {
    const session = this.recommendationWatchSession
    if (!session || session.videoId !== this.videoId || session.seconds <= session.savedSeconds) return
    session.savedSeconds = session.seconds
    try {
      await this.$store.dispatch('recordRecommendationEvent', {
        ...session,
        type: 'watch',
        video: {
          videoId: this.videoId,
          title: this.videoTitle,
          author: this.channelName,
          authorId: this.channelId,
          description: this.videoDescription,
          lengthSeconds: this.videoLengthSeconds,
          isShort: this.isShort,
          isMusic: this.isMusicVideo,
        },
      })
    } catch (error) {
      console.error('Could not save recommendation learning', error)
    }
  },

  async flushWatchTime() {
    await Promise.all([this.flushRecommendationWatch(), this.watchTimeTracker.flush()])
  },

  /** The playlist to save with this video's history entry, or null when none is saved */
  lastViewedPlaylistUpdate: function () {
    // Only save playlist ID if enabled, and it's not special video types
    if (!(this.savesHistory && this.saveVideoHistoryWithLastViewedPlaylist)) { return null }
    if (this.isUpcoming || this.isPaidTrailer || this.isLive) { return null }
    // Played from the queue, it was last played from the playlist it was queued from.
    // Played on its own, the video keeps the playlist it was last played from.
    // A link to a playlist that no longer has the video clears it.
    const playlist = this.playlistId || this.tabRoute.query?.playlistId ? this : this.queuedFromPlaylist
    if (!playlist) { return null }
    // The video can have left the playlist while it was queued.
    if (playlist !== this && playlist.playlistType === 'user' &&
      !isListedInPlaylist(playlist.playlistId, { videoId: this.videoId, playlistItemId: playlist.playlistItemId })) { return null }

    // Raw, so that the pending one still compares as the same object
    return markRaw({
      videoId: this.videoId,
      lastViewedPlaylistId: playlist.playlistId,
      lastViewedPlaylistType: playlist.playlistType,
      lastViewedPlaylistItemId: playlist.playlistItemId,
    })
  },
}
