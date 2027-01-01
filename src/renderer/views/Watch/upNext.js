import { withoutWatchedDiscoveryVideos } from '../../helpers/history'
import { isVideoHiddenByPreferences, getSubscribedChannelMatcher, isFromSubscribedChannel } from '../../helpers/subscriptionFilters'
import { hasTooFewViews } from '../../helpers/minimum-views'
import { getSavedVideoIds } from '../../helpers/playlist-video-counts'
import { watchRouteForVideo } from '../../helpers/downloadPlayback'
import { requestQueuedPlayback } from '../../helpers/queuedPlayback'
import {
  playlistSessionKey,
  queuedRoutePath as getQueuedRoutePath,
  routePlaylistSessionKey,
} from '../../helpers/playlistSession'
import { showToast } from '../../helpers/utils'
import { prefetchLocalVideoStreams } from '../../helpers/api/local'
import { getCachedPreferredVideoTitle, getPreferredVideoTitle } from '../../helpers/original-text'
import { arePreloadsPausedByNetwork } from '../../helpers/player/networkQualityLimit'
import { tabMediaCoordinator } from '../../tabs/TabMediaCoordinator'
import { isPlayerRoutePath } from '../../tabs/playerDockDestination'
import { isExternalMediaHistoryId, savedVideoRoute } from '../../helpers/externalMediaHistory'

// The streams of the video that autoplays next load this long before the current one ends
const NEXT_VIDEO_STREAMS_PRELOAD_SECONDS = 30
// Pages that only add hidden videos load the next one, up to this many
const MAX_HIDDEN_PAGES = 3

/** What plays after this video: the queue, the playlist or a recommendation, with the skip buttons and autoplay. */
export const upNextComputed = {
  unfilteredRecommendedVideos() {
    return withoutWatchedDiscoveryVideos(this.recommendedVideos, this.$store.getters)
  },
  // Up Next's own filters, which autoplay and the end screen follow too.
  shownRecommendedVideos() {
    const getters = this.$store.getters
    const saved = getSavedVideoIds(getters, getters.getHideSavedInUpNext)
    const hideSubscribed = getters.getHideSubscribedInUpNext
    const minimumViews = getters.getRecommendationMinimumViews
    if (!saved && !hideSubscribed && !(minimumViews > 0)) return this.unfilteredRecommendedVideos
    const subscribed = getSubscribedChannelMatcher(getters)
    return this.unfilteredRecommendedVideos.filter(video => !saved?.has(video.videoId) &&
      (isFromSubscribedChannel(video, subscribed) ? !hideSubscribed : !hasTooFewViews(video, minimumViews)))
  },
  // Keeps Up Next and its filter menu on screen when the filters leave nothing to show.
  upNextFiltersHideAll() {
    return !this.isOffline && !this.shownRecommendedVideos.some(this.isListedRecommendation) &&
      this.unfilteredRecommendedVideos.some(this.isListedRecommendation)
  },
  displayedRecommendations() {
    return this.isOffline ? this.offlineDownloadSuggestions : this.shownRecommendedVideos
  },
  canLoadMoreRecommendations() {
    return !this.isOffline && this.loadNextRecommendations !== null
  },
  /** Whether Up Next grows as its end comes into view. Panels after it on the page would move out of reach. */
  autoLoadRecommendations() {
    return this.fullscreenDocks.recommendations.open || this.phonePanelsEnabled ||
      this.pageLayout.isLastShown('recommendations')
  },
  // The TV row has no blurred cards, so it leaves out what autoplay skips.
  tvUpNextRecommendations() {
    if (this.hideRecommendedVideos) return []
    return this.displayedRecommendations.filter(video => !this.isHiddenVideo(video))
  },
  tvUpNextAvailable: function () {
    return this.$store.getters.getWatchQueueLength > 0 ||
      (this.watchingPlaylist && this.upcomingPlaylistVideos.length > 0) ||
      this.tvUpNextRecommendations.length > 0
  },
  /**
   * What the player's autoplay toggle shows and changes. Queued videos play
   * either way, so while the queue has videos, it is what plays after them.
   */
  autoplayToggleEnabled: function () {
    if (this.isStandaloneShort) { return this.autoplaysNextShort }
    if (this.watchingPlaylist || this.returnsToPlaylist) { return this.playlistAutoplayChoice ?? this.autoplayNextPlaylistVideo }
    return this.autoplayNextRecommendedVideo
  },
  /**
   * The session key of the playlist that autoplay continues: the one the queue
   * interrupted, or else the one playing
   * @returns {string | null}
   */
  autoplayPlaylistSessionKey: function () {
    if (this.returnsToPlaylist) return routePlaylistSessionKey(this.playlistAfterQueue.route)
    return this.watchingPlaylist ? playlistSessionKey(this.playlistType, this.playlistId) : null
  },
  /**
   * The Autoplay toggle's choice for that playlist, which the tab keeps, so that
   * the media page, which plays its entries from other sites, and later watch
   * pages follow it too
   * @returns {boolean | undefined}
   */
  playlistAutoplayChoice: function () {
    if (this.returnsToPlaylist && this.playlistAfterQueue.autoplay !== undefined) return this.playlistAfterQueue.autoplay
    return this.$store.getters.getPlaylistAutoplay(this.tabId, this.autoplayPlaylistSessionKey)
  },
  /**
   * The playlist video to continue with once the watch queue, which interrupted
   * the playlist, has played its videos. The tab keeps it, as the queue can play
   * media from other sites on its own page.
   * @type {{ route: object, queuedPath: string, video: object | null, autoplay?: boolean } | null}
   */
  playlistAfterQueue: {
    get: function () {
      return this.$store.getters.getPlaylistAfterQueue(this.tabId)
    },
    set: function (value) {
      this.$store.commit('setPlaylistAfterQueue', { tabId: this.tabId, value })
    }
  },
  /**
   * Whether a queued video plays that interrupted a playlist, which continues after it,
   * even when the queued video opened with a playlist of its own
   */
  returnsToPlaylist: function () {
    return this.playlistAfterQueue !== null
  },
  nextQueuedVideo: function () {
    return this.$store.getters.getNextQueuedVideo
  },
  /** Whether a Short that the queue played makes way for the next queued video instead of looping */
  queueContinuesAfterShort: function () {
    return this.openedFromQueue && this.nextQueuedVideo !== null
  },
  hideEndScreenRecommendations: function () {
    return this.$store.getters.getHideEndScreenRecommendations
  },
  canSkipToNextVideo: function () {
    // The watch queue takes precedence over the playlist and works without one,
    // see `handleSkipToNext`. Outside a playlist, the buttons and media controls
    // only offer the recommended video while autoplay would play it anyway.
    if (this.nextQueuedVideo || this.returnsToPlaylist) return true
    if (this.watchingPlaylist) return this.playlistSkipAvailability.canPlayNext
    return this.autoplaysRecommendedVideos && !this.hideRecommendedVideos && !!this.nextRecommendedVideo
  },
  /**
   * The video the player offers during the end screen or outro: the next queued
   * video, else the playlist's next one, also after the queue interrupted the playlist,
   * see `playUpNextVideo`. Recommendations change too often to announce in advance.
   */
  upNextPromptVideo: function () {
    if (this.isShort) return null
    if (this.nextQueuedVideo) return this.nextQueuedVideo
    if (this.returnsToPlaylist) return this.playlistAfterQueue.video ?? null
    // Also recomputes once the playlist has mounted and reported its videos
    if (!this.watchingPlaylist || !this.playlistSkipAvailability.canPlayNext ||
      this.upcomingPlaylistVideos.length === 0) return null
    // Unlike its upcoming videos, the playlist's next video is null until it can be played,
    // such as while a sorted playlist loads its other pages.
    const playlist = this.$refs.watchVideoPlaylist
    const nextVideo = playlist?.nextVideo
    if (!nextVideo) return null
    // A looping single-video playlist would offer the current entry. Another entry of the
    // same video has its own playlist item ID or YouTube playlist position, even when the
    // route names only the video.
    const playingItem = playlist.getPlayingItem()
    // Once removed, the playing entry is only known by its route.
    const currentEntry = playingItem == null
      ? playlist.isRoutedEntry(nextVideo)
      : playlist.isSameEntry(nextVideo, playingItem)
    if (currentEntry) return null
    // Media from other sites opens its own page, which the prompt checks for.
    return isExternalMediaHistoryId(nextVideo.videoId) ? { ...nextVideo, route: savedVideoRoute(nextVideo.videoId) } : nextVideo
  },
  canSkipToPreviousVideo: function () {
    // see `handleSkipToPrev`
    if (this.watchingPlaylist) return this.playlistSkipAvailability.canPlayPrevious
    return this.autoplaysRecommendedVideos && this.previousTabVideoRoute != null
  },
  // A queued video turns `autoplayEnabled` on even when recommended videos do not autoplay
  autoplaysRecommendedVideos: function () {
    return !this.isStandaloneShort && this.autoplayNextRecommendedVideo
  },
  /**
   * The video this tab showed before the current one, if it came straight from one.
   * Not while the player keeps playing behind a browsing page, whose previous
   * entry is usually the playing video itself.
   */
  previousTabVideoRoute: function () {
    const tab = this.$store.getters.getTabById(this.tabId)
    const current = tab?.history[tab.historyIndex]?.route
    const previous = tab?.history[tab.historyIndex - 1]?.route
    return current && previous && isPlayerRoutePath(current.path) && isPlayerRoutePath(previous.path)
      ? previous
      : null
  },
  endScreenRecommendations: function () {
    if (this.hideRecommendedVideos || this.hideEndScreenRecommendations) return []
    return this.shownRecommendedVideos.filter(video =>
      video.videoId && video.videoId !== this.videoId &&
      !this.isHiddenVideo(video)
    ).slice(0, 6)
  },
  /** Whether Up Next still allows the video an autoplay countdown opens. */
  autoplayCountdownTargetAllowed() {
    const videoId = this.autoplayCountdown?.video?.videoId
    if (videoId == null || this.watchingPlaylist || this.isOffline) return true
    return this.shownRecommendedVideos.some(item => item.videoId === videoId && !this.isHiddenVideo(item))
  },
}

export const upNextMethods = {
  /**
   * @param {object[]} videos
   * @param {(() => Promise<import('../../helpers/api/local').LocalWatchNextPage>) | null} [loadNext]
   */
  setRecommendedVideos(videos, loadNext = null) {
    this.recommendedVideos = videos.sort(this.sortWatchedVideosLast)
    this.loadNextRecommendations = loadNext
    this.recommendationsLoading = false
    this.recommendationsError = null
  },

  /** Adds the next page to the end of Up Next, so what is already listed and plays next stays in place. */
  async loadMoreRecommendations() {
    if (!this.canLoadMoreRecommendations || this.recommendationsLoading) return
    this.recommendationsLoading = true
    this.recommendationsError = null
    let loadNext = this.loadNextRecommendations
    // Another video or a reload replaced the list
    const isReplaced = () => this.loadNextRecommendations !== loadNext
    try {
      const listed = this.shownRecommendedVideos.filter(this.isListedRecommendation).length
      for (let page = 0; page < MAX_HIDDEN_PAGES && loadNext; page++) {
        const next = await loadNext()
        if (isReplaced()) return
        const seen = new Set(this.recommendedVideos.map(video => video.videoId))
        const added = next.videos.filter(video => !seen.has(video.videoId) && seen.add(video.videoId))
        this.recommendedVideos = [...this.recommendedVideos, ...added.sort(this.sortWatchedVideosLast)]
        this.loadNextRecommendations = loadNext = next.loadNext
        if (this.shownRecommendedVideos.filter(this.isListedRecommendation).length > listed) break
      }
    } catch (error) {
      if (isReplaced()) return
      console.error('Could not load more recommendations', error)
      this.recommendationsError = error?.message || String(error)
    } finally {
      if (!isReplaced()) this.recommendationsLoading = false
    }
  },

  /** The route of a queued video, which a reload at its playback position keeps */
  queuedRoutePath: function (fullPath) {
    return getQueuedRoutePath(fullPath)
  },

  /**
   * Loads the streams of the video that autoplays next shortly before this one
   * ends, so it doesn't wait for them.
   * @param {number} currentSeconds
   */
  preloadNextVideoStreams: function (currentSeconds) {
    if (this.nextVideoStreamsPreloaded || this.isLive || this.customShortsPlayerActive || this.videoLengthSeconds <= 0 ||
      this.videoLengthSeconds - currentSeconds > NEXT_VIDEO_STREAMS_PRELOAD_SECONDS ||
      this.backendPreference !== 'local' || this.activePlaybackEngine !== 'built-in' ||
      // It preloads once the network is no longer metered, if this video still plays then
      arePreloadsPausedByNetwork(this.$store.getters)) return

    const queued = this.nextQueuedVideo
    let nextVideoId = null
    if (queued) {
      // Queued media from other sites plays on its own page
      if (!queued.route || queued.route.path?.startsWith('/watch/')) nextVideoId = queued.videoId
    } else if (this.autoplayEnabled) {
      const nextVideo = this.watchingPlaylist ? this.$refs.watchVideoPlaylist?.nextVideo : this.nextRecommendedVideo
      nextVideoId = nextVideo?.videoId
    }
    // Recommendations that arrive later can still provide the next video. Playlist
    // entries of media from other sites play on their own page.
    if (typeof nextVideoId !== 'string' || nextVideoId === this.videoId || isExternalMediaHistoryId(nextVideoId)) return
    this.nextVideoStreamsPreloaded = true
    // It only plays after the countdown, so its connection would close before then
    prefetchLocalVideoStreams(nextVideoId, { warmConnection: false })
  },

  handlePlayerEnded: function (sleepTimerEnded = false) {
    // A reached limit let this video finish, not a replay or the next video.
    this.wellbeingFinishing = false
    const presented = this.isPlaybackPresented()
    if (presented) this.markAsWatchedIfFinished(this.videoLengthSeconds, true)
    // Playing it again from here can mark and remove it again
    this.watchedMarkScopes.clear()
    this.watchedElsewherePlaylists.clear()
    if (!presented) {
      this.showWellbeingPromptAtEnd()
      this.stopAfterVideoEnded()
      return
    }

    if (sleepTimerEnded) {
      this.showWellbeingPromptAtEnd()
      this.stopAfterVideoEnded()
      this.handleWatchProgressAutoSaveWhenProgressEnabled()
      return
    }

    this.handleVideoEnded()
  },

  handleTerminalOutroStarted: function (currentSeconds) {
    this.markAsWatchedIfFinished(currentSeconds, true)
  },

  /** Nothing plays after the ended video, so the player shows its end screen. */
  stopAfterVideoEnded: function () {
    tabMediaCoordinator.releaseEndedPlayback(this.tabId)
    this.$refs.player?.stopAutoplay()
  },

  /** @returns {boolean} whether another video starts or is still coming */
  continueAfterVideoEnded: function () {
    this.wellbeingFinishing = false
    if (!this.isPlaybackPresented()) {
      this.showWellbeingPromptAtEnd()
      return false
    }
    this.handleWatchProgressAutoSaveWhenProgressEnabled()
    // Standalone YouTube-style Shorts stop for the replay control instead of
    // advancing, unless the next Short in their feed autoplays or the queue
    // that played them goes on. Playlist Shorts still follow the playlist
    // autoplay setting.
    const youTubeStyleStandaloneShort = this.customShortsPlayerActive && this.isStandaloneShort
    const nextShortAutoplays = youTubeStyleStandaloneShort && this.autoplaysNextShort
    // Queued videos were chosen by the user, unlike autoplay, so bedtime and
    // the daily limit wait until the queue has finished. A limit that blocks
    // playback keeps the queue for later.
    if ((!youTubeStyleStandaloneShort || this.queueContinuesAfterShort) && !this.$store.getters.getWellbeingPlaybackBlock(false) && this.playNextQueuedVideo()) {
      return true
    }
    if (this.showWellbeingPromptAtEnd()) {
      return false
    }
    // A bedtime reminder that waited for this video replaces whatever plays next.
    if (this.$store.getters.getWellbeingBedtimeWaiting) {
      this.$store.commit('showWellbeingPrompt', 'bedtime')
      return false
    }
    if (this.$store.getters.getWellbeingStopsAutoplay) {
      return false
    }
    if (this.isStandaloneShort && !nextShortAutoplays) {
      return false
    }
    if (!this.autoplayEnabled) {
      return false
    }

    if (this.blockVideoAutoplay) {
      showToast({
        message: this.t('Autoplay Interruption Timer',
          this.defaultAutoplayInterruptionIntervalHours,
          {
            autoplayInterruptionIntervalHours: this.defaultAutoplayInterruptionIntervalHours
          }),
        time: 3_600_000,
        icon: ['fas', 'clock'],
        important: true,
      })
      this.resetAutoplayInterruptionTimeout()
      return false
    }

    if (nextShortAutoplays) {
      return this.shortsNavigation.navigate(1)
    }

    if (this.returnToPlaylistAfterQueue()) {
      return true
    }

    if (this.watchingPlaylist && this.$refs.watchVideoPlaylist?.isWaitingForNextVideo) {
      this.waitingForPlaylistContinuation = true
      return true
    }

    if (this.watchingPlaylist && this.$refs.watchVideoPlaylist?.shouldStopDueToPlaylistEnd) {
      // Let `watchVideoPlaylist` handle end of playlist, no countdown needed
      const nextVideoId = this.$refs.watchVideoPlaylist.playNextVideo({ autoplay: true })
      if (nextVideoId != null) this.queuedPlaybackVideoId = nextVideoId
      return nextVideoId != null
    }

    const nextVideo = this.watchingPlaylist
      ? this.$refs.watchVideoPlaylist?.nextVideo
      : this.nextRecommendedVideo

    if (!nextVideo?.videoId) {
      return false
    }

    const nextVideoInterval = this.defaultInterval
    // The video can end again during the countdown, as after seeking back.
    // A second countdown would leave the first one's timer running.
    clearTimeout(this.playNextTimeout)
    this.playNextTimeout = setTimeout(() => {
      // Bedtime or the daily limit can begin during the countdown.
      const getters = this.$store.getters
      if (getters.getWellbeingBedtimeWaiting || getters.getWellbeingStopsAutoplay) {
        this.abortAutoplayCountdown(true)
        this.stopAfterVideoEnded()
        if (getters.getWellbeingBedtimeWaiting) this.$store.commit('showWellbeingPrompt', 'bedtime')
        return
      }
      this.playNextVideoNow(false)
    }, nextVideoInterval * 1000)

    if (nextVideoInterval > 0) {
      const autoplayVideo = { ...nextVideo }

      // Media from other sites has no YouTube title
      if (this.$store.getters.getAvoidTranslation === 'entire_app' && !isExternalMediaHistoryId(nextVideo.videoId)) {
        const cachedTitle = getCachedPreferredVideoTitle(nextVideo.videoId, nextVideo.title)
        if (cachedTitle !== null) {
          autoplayVideo.title = cachedTitle
        } else {
          getPreferredVideoTitle(nextVideo.videoId, nextVideo.title, this.videoExtrasController.signal).then((title) => {
            if (title && this.autoplayCountdown?.video?.videoId === nextVideo.videoId) {
              this.autoplayCountdown = {
                ...this.autoplayCountdown,
                video: {
                  ...this.autoplayCountdown.video,
                  title
                }
              }
            }
          })
        }
      }

      // The player counts down to the end itself, so this page and the
      // player's template don't render again every second.
      this.autoplayCountdown = {
        endsAt: Date.now() + (nextVideoInterval * 1000),
        video: autoplayVideo,
        playlist: this.selectedUserPlaylist
      }
    }
    return true
  },

  /**
   * @param {{ videoId: string, isMusic?: boolean }} video
   */
  watchRouteForVideo: function (video) {
    return watchRouteForVideo(this.$store.getters, video)
  },

  playNextVideoNow: function (forcePlayback = true) {
    const player = this.$refs.player
    const nextVideo = this.autoplayCountdown?.video ?? this.nextRecommendedVideo

    this.abortAutoplayCountdown(true)

    if (!forcePlayback && !player?.isPaused()) {
      return
    }

    // Autoplay advances and Play Now start the next video even when Start
    // Videos Automatically keeps manually opened videos paused
    if (this.watchingPlaylist) {
      this.queuedPlaybackVideoId = this.$refs.watchVideoPlaylist?.playNextVideo({ autoplay: true }) ?? null
    } else if (!this.isOffline && nextVideo?.videoId) {
      this.queuedPlaybackVideoId = nextVideo.videoId
      this.tabRouter.push(this.watchRouteForVideo(nextVideo))
      showToast({ message: this.t('Playing Next Video'), icon: ['fas', 'forward-step'] })
    }
  },

  /** Plays the video of the player's Up Next prompt, see `upNextPromptVideo`. */
  playUpNextVideo: function () {
    if (this.playNextQueuedVideo() || this.returnToPlaylistAfterQueue()) return
    if (this.watchingPlaylist) {
      this.queuedPlaybackVideoId = this.$refs.watchVideoPlaylist?.playNextVideo({ autoplay: true }) ?? null
    }
  },

  /**
   * Whether a skip starts the video it opens. Skips keep the current play state,
   * so videos skipped to while one plays or counts down to the next start, even
   * though Start Videos Automatically keeps manually opened videos paused. A video
   * still loading to start, as after another skip, or switching formats while it
   * plays, counts as playing.
   */
  skipKeepsPlaying: function () {
    return this.autoplayCountdown !== null || this.queuedPlaybackVideoId !== null ||
      this.$refs.player?.isPlaybackIntended() === true || !this.isPlaybackPaused()
  },

  /**
   * A video started outside the queue, e.g. from a playlist, would otherwise
   * play again next from the queue, without its playlist.
   */
  dropQueuedCopyOfCurrentVideo: function () {
    if (this.queueCheckedVideoId === this.videoId) return
    this.queueCheckedVideoId = this.videoId
    // Played from the queue, so a following copy was queued to play it again.
    if (this.openedFromQueue) return
    const nextVideo = this.nextQueuedVideo
    if (nextVideo?.videoId === this.videoId) {
      this.$store.commit('removeVideoFromWatchQueue', nextVideo.queueItemId)
    }
  },

  takePlayedQueueVideo: function () {
    const { playedVideo } = this.$store.state.watchQueue
    this.openedFromQueue = playedVideo?.videoId === this.videoId
    this.queuedFromPlaylist = (this.openedFromQueue && playedVideo.fromPlaylist) || null
    // Queue selections open their page right away, so an older one never opened its page.
    this.$store.commit('setPlayedQueueVideo', null)
  },

  /**
   * The open video plays again from the queue, without loading again.
   * @param {{ fromPlaylist?: { playlistId: string, playlistType: string, playlistItemId?: string } }} video
   */
  handleQueuedReplay: function (video) {
    // Its first play keeps a following copy.
    this.openedFromQueue = true
    this.queuedFromPlaylist = video.fromPlaylist ?? null
    if (this.queuedFromPlaylist && this.playbackHistoryStarted) this.persistReplayedPlaylist()
  },

  playNextQueuedVideo: function () {
    const nextVideo = this.nextQueuedVideo
    if (!nextVideo?.videoId) {
      return false
    }

    // The queued video doesn't inherit the permission to finish the current one.
    this.wellbeingFinishing = false
    // The tab shows the queued video's title until its page loads
    const route = nextVideo.route
      ? { ...nextVideo.route, ...(nextVideo.title ? { state: { tabTitle: nextVideo.title } } : {}) }
      : this.watchRouteForVideo(nextVideo)
    const nextFullPath = this.tabRouter.resolve(route).fullPath
    const restartsCurrentVideo = this.queuedRoutePath(nextFullPath) === this.queuedRoutePath(this.tabRoute.fullPath)
    // Restarting a playing video fires no play event to check the limit, and
    // a limit that blocks playback keeps the queue for later.
    if (restartsCurrentVideo && this.blockPlaybackForWellbeing(this.getWellbeingPlaybackSeconds(0))) return true
    this.$store.commit('removeVideoFromWatchQueue', nextVideo.queueItemId)
    if (restartsCurrentVideo) {
      this.handleQueuedReplay(nextVideo)
      this.restartCurrentVideo()
    } else {
      // The playlist continues after the queue, from where the queue interrupted it.
      const queuedPath = this.queuedRoutePath(nextFullPath)
      if (this.playlistAfterQueue) {
        this.playlistAfterQueue = { ...this.playlistAfterQueue, queuedPath }
      } else if (this.watchingPlaylist) {
        const playlist = this.$refs.watchVideoPlaylist
        const playlistRoute = playlist?.getNextVideoRoute() ?? null
        const video = playlist?.nextVideo ?? null
        // The video lets the Up Next card offer the playlist's return. Media
        // from other sites opens its own page, which the card checks for.
        this.playlistAfterQueue = playlistRoute && {
          route: playlistRoute,
          queuedPath,
          video: video && isExternalMediaHistoryId(video.videoId) ? { ...video, route: playlistRoute } : video,
          // What the toggle shows, which a queued video from another playlist must not replace
          autoplay: this.autoplayToggleEnabled,
          autoplayChosen: this.playlistAutoplayChoice !== undefined
        }
      }
      this.queuedPlaybackVideoId = nextVideo.videoId
      this.$store.commit('setPlayedQueueVideo', nextVideo)
      // Other media plays on its own page.
      if (!nextFullPath.startsWith('/watch/')) requestQueuedPlayback(this.tabId, nextFullPath)
      this.tabRouter.push(route)
    }
    showToast({ message: this.t('Playing Next Video'), icon: ['fas', 'forward-step'] })
    return true
  },

  /**
   * @param {boolean} [autoplay] whether to start the video, which manual skips only do
   * while a video plays, see `skipKeepsPlaying`
   * @returns {boolean} whether it went back to the playlist the watch queue interrupted
   */
  returnToPlaylistAfterQueue: function (autoplay = true) {
    if (!this.returnsToPlaylist) return false
    const { route, autoplay: playlistAutoplays, autoplayChosen } = this.playlistAfterQueue
    this.playlistAfterQueue = null
    // The playlist keeps a choice the viewer made for the entries after the return.
    if (autoplayChosen) this.$store.commit('setPlaylistAutoplay', { tabId: this.tabId, key: routePlaylistSessionKey(route), autoplay: playlistAutoplays })
    if (autoplay) {
      // Media from other sites plays on its own page, which starts it.
      if (route.path.startsWith('/watch/')) this.queuedPlaybackVideoId = route.path.slice('/watch/'.length)
      else requestQueuedPlayback(this.tabId, this.tabRouter.resolve(route).fullPath)
    }
    this.tabRouter.push(route)
    showToast({ message: this.t('Playing Next Video'), icon: ['fas', 'forward-step'] })
    return true
  },

  /**
   * Manual skips keep the current play state, as manually opened videos do not start.
   * @param {boolean} [autoplay]
   */
  restartCurrentVideo: function (autoplay = true) {
    this.$refs.player?.setCurrentTime(0)
    // After the seek, as a time update from before it could remove the video right away
    this.watchedElsewherePlaylists.clear()
    if (autoplay) this.$refs.player?.play()
  },

  /**
   * Keeps an autoplay request when the playlist skips past an unavailable video.
   * @param {string} nextVideoId
   */
  handleUnavailablePlaylistVideoSkipped: function (nextVideoId) {
    if (this.queuedPlaybackVideoId === this.videoId) this.queuedPlaybackVideoId = nextVideoId
  },

  /**
   * @param {{ canPlayNext: boolean, canPlayPrevious: boolean }} availability
   */
  handlePlaylistSkipAvailabilityChange: function (availability) {
    this.playlistSkipAvailability = availability
  },

  // Keeps the operating system's media controls in sync with the player's skip
  // buttons, so that both offer the same skips and take the same route to them
  syncMediaSessionSkipHandlers: function () {
    tabMediaCoordinator.setActionHandlers(this.tabId, 'playlist', {
      previoustrack: this.canSkipToPreviousVideo ? this.handleSkipToPrev : null,
      nexttrack: this.canSkipToNextVideo ? this.handleSkipToNext : null
    })
  },

  /** Whether Up Next lists the recommendation, which leaves out what the preferences hide. */
  isListedRecommendation: function (video) {
    const getters = this.$store.getters
    return !isVideoHiddenByPreferences(video, {
      hiddenChannelNames: getters.getChannelsHiddenNamesToRemove,
      hiddenVideoIds: getters.getVideosHiddenIdsToRemove,
      aiSlopChannels: getters.getAiSlopBlockedChannels,
      forbiddenTitles: getters.getForbiddenTitlesToRemove,
      hideChannelsBasedOnText: false,
      membersOnlyChannelIds: getters.getMembersOnlyChannelIdSet,
    })
  },
}
