import { isVerticalTabBarPosition } from '../../constants/tabBarPosition'
import { normalizeScrollbarThumbWidth } from '../../constants/scrollbar'
import { initializeNetworkRecovery, getConnectionState } from '../../helpers/networkRecovery'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import { getViewportHeight } from '../../helpers/viewport'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { isHistoryEntryWatched } from '../../helpers/history'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptionFilters'
import { getShortThumbnailUrl, isUnloadedBackgroundTabClick, openInternalPath } from '../../helpers/utils'
import { getLocalShortLinkedVideo, getLocalVideoInfo, prefetchLocalVideoStreams } from '../../helpers/api/local'
import { invidiousGetVideoInformation } from '../../helpers/api/invidious'
import { arePreloadsPausedByNetwork } from '../../helpers/player/networkQualityLimit'
import { usesInvidiousApi } from '../../../apiBackends'
import { localFallbackSignal } from '../../helpers/api/fallback'
import {
  buildSubscriptionShortsFeed,
  getChannelShortsNavigationContext,
  getShortsPlaybackWindow,
  getVideoAspectRatio,
  isYouTubeShort,
} from '../../helpers/player/shorts'

/** Shorts on the Watch page: the feed they are swiped through, their preloading and their size. */
export const shortsComputed = {
  shortsPhonePanelsEnabled() {
    return this.phoneLayout && this.portraitLayout && this.customShortsPlayerActive
  },
  customShortsPlayerActive: function () {
    return this.useCustomShortsPlayerForCurrentVideo &&
      this.isShort &&
      this.activeFormat !== 'audio'
  },
  isStandaloneShort: function () {
    return this.isShort && !this.watchingPlaylist
  },
  shortsPlayerWidth: function () {
    // Page chrome above and below the player. A horizontal tab bar adds its
    // tabs (32px at the top, 34px at the bottom) and the scrollbar track it
    // always keeps room for.
    let chromeHeight = 156
    if (this.isElectron) {
      const position = this.$store.getters.getShownTabBarPosition
      // Matches --scrollbar-track-width
      const scrollbarTrackWidth = normalizeScrollbarThumbWidth(this.$store.getters.getScrollbarThumbWidth) + 4
      chromeHeight = position == null || isVerticalTabBarPosition(position)
        ? 124
        : 124 + (position === 'bottom' ? 34 : 32) + scrollbarTrackWidth
    }
    const playerHeight = Math.max(0, this.shortsViewportHeight - chromeHeight)
    return Math.min(600, playerHeight * (this.videoAspectRatio ?? 9 / 16))
  },
  shortsPlayerHeight: function () {
    return this.shortsPlayerWidth / (this.videoAspectRatio ?? 9 / 16)
  },
  subscriptionShortsFeedActive: function () {
    return this.customShortsPlayerActive
  },
  subscriptionShortsFeed: function () {
    if (!this.subscriptionShortsFeedActive) {
      return []
    }

    let feed
    if (
      this.tabRoute.query.shortSource === 'channel' &&
      this.tabRoute.query.shortChannelId
    ) {
      feed = getChannelShortsNavigationContext(
        this.tabRoute.query.shortChannelId
      )
    } else {
      const maxPerChannel = this.$store.getters.getOnlyShowLatestFromChannel
        ? this.$store.getters.getOnlyShowLatestFromChannelNumber
        : null

      feed = buildSubscriptionShortsFeed({
        cache: this.$store.getters.getShortsCache,
        subscriptions: this.$store.getters.getActiveProfile.subscriptions,
        isHidden: video => isVideoHiddenByPreferences(video, {
          hideLiveStreams: this.$store.getters.getHideLiveStreams,
          hideUpcomingPremieres: this.$store.getters.getHideUpcomingPremieres,
          forbiddenTitles: this.forbiddenTitles,
        }),
        isWatched: video => isHistoryEntryWatched(
          this.$store.getters.getHistoryCacheById[video.videoId]
        ),
        hideWatched: this.$store.getters.getHideWatchedSubs,
        restrictedPlaybackConfigured: hasConfiguredRestrictedPlaybackAuthentication(this.$store.getters),
        maxPerChannel,
        currentVideoId: this.videoId,
      })
    }

    if (
      this.videoId &&
      !feed.some(video => video.videoId === this.videoId)
    ) {
      feed.unshift({
        videoId: this.videoId,
        title: this.videoTitle,
        author: this.channelName,
        authorId: this.channelId,
        published: this.videoPublished,
        isShort: true,
      })
    }

    return feed
  },
  subscriptionShortsFeedIndex: function () {
    return this.subscriptionShortsFeed.findIndex(video => video.videoId === this.videoId)
  },
  shortsPlaybackWindow: function () {
    return getShortsPlaybackWindow(this.subscriptionShortsFeed, this.videoId)
  },
  shortsPreloadKey: function () {
    return JSON.stringify([
      this.customShortsPlayerActive,
      this.videoId,
      this.shortsPlaybackWindow,
      this.backendPreference,
      this.apiServerUrl,
      this.videoPlaybackEngine,
      this.playbackEngineFallbackTarget,
      this.ytDlpPlaybackCacheKey,
      this.alwaysUseYtDlpPlaybackCookies,
      this.$store.getters.getBuiltInStreams,
      // Nearby Shorts preload once the network is no longer metered
      arePreloadsPausedByNetwork(this.$store.getters),
    ])
  },
  /**
   * Whether the next Short in the feed plays once this one ends, instead of
   * looping or stopping. Panels stay on their Short, so it waits while one is open.
   */
  autoplaysNextShort: function () {
    return this.$store.getters.getAutoplayNextShort &&
      this.hasNextSubscriptionShort &&
      !this.shortsNavigationPanelOpen &&
      // Phone sheets other than comments are not part of the navigation guard.
      !(this.shortsPhonePanelsEnabled && this.mobilePanel)
  },
  hasPreviousSubscriptionShort: function () {
    return this.subscriptionShortsFeedIndex > 0
  },
  hasNextSubscriptionShort: function () {
    return this.subscriptionShortsFeedIndex >= 0 &&
      this.subscriptionShortsFeedIndex < this.subscriptionShortsFeed.length - 1
  },
  nextSubscriptionShort: function () {
    return this.hasNextSubscriptionShort
      ? this.subscriptionShortsFeed[this.subscriptionShortsFeedIndex + 1]
      : null
  },
  currentSubscriptionShort: function () {
    return this.subscriptionShortsFeedIndex >= 0
      ? this.subscriptionShortsFeed[this.subscriptionShortsFeedIndex]
      : null
  },
  nextSubscriptionShortThumbnail: function () {
    if (!this.nextSubscriptionShort) {
      return ''
    }

    return getShortThumbnailUrl(
      this.nextSubscriptionShort,
      this.backendPreference,
      this.currentInvidiousInstanceUrl,
      this.thumbnailPreference,
      this.$store.getters.getUseDataSaverThumbnails
    ) ?? ''
  },
  shortsCommentsPanelOpen: function () {
    return this.shortsCommentsOpen && !this.fullscreenDocks.comments.open && !this.shortsPhonePanelsEnabled
  },
  shortsCommentsText: function () {
    return this.shortsCommentsOpen
      ? this.$t('Comments.Hide Comments')
      : this.$t('Comments.Show Comments')
  },
  shortsAuxPanelOpen: function () {
    return this.customShortsPlayerActive && !this.shortsPhonePanelsEnabled && (
      this.shortsMetadataOpen ||
      this.showTranscript ||
      this.showSidebarSponsorBlock
    )
  },
  shortsNavigationPanelOpen: function () {
    return this.customShortsPlayerActive && (
      this.shortsCommentsOpen ||
      this.shortsAuxPanelOpen ||
      Object.values(this.fullscreenDocks).some(dock => dock.open)
    )
  },
  shortsActionSkeletonCount: function () {
    return [
      !this.hideComments,
      true,
      this.useSponsorBlock,
      !this.hideSharingActions,
      this.showPlaylists,
      this.isQuickBookmarkEnabled,
    ].filter(Boolean).length
  },
}

export const shortsMethods = {
  /**
   * The TV layout plays Shorts in its full-window player, whose controls the
   * remote reaches and which hide while the video plays.
   */
  shortsPlayerEnabled() {
    return this.$store.getters.getUseCustomShortsPlayer && !this.tvLayout
  },

  getShortsExtractionKey(videoId, backend = this.backendPreference) {
    return JSON.stringify([
      backend,
      usesInvidiousApi(backend) ? this.apiServerUrl : '',
      // Proxying decides whether the stream URLs point at the server or at YouTube
      backend === 'yattee' && this.$store.getters.getYatteeProxyVideos,
      backend === 'local' && process.env.IS_CAPACITOR && this.isYtDlpPlaybackRequested(),
      backend === 'local' && this.$store.getters.getBuiltInStreams,
      videoId,
    ])
  },

  getShortsVideoInformation(videoId, backend = this.backendPreference, reloadPlaybackContext = undefined) {
    const useYtDlp = this.isYtDlpPlaybackRequested()
    const key = this.getShortsExtractionKey(videoId, backend)
    const load = () => {
      if (usesInvidiousApi(backend)) {
        return invidiousGetVideoInformation(videoId).then(result => {
          if (result.error) throw new Error(result.error)
          return result
        })
      }
      return getLocalVideoInfo(videoId, {
        reloadPlaybackContext,
        // Opening a Short, preloaded or not, falls back to Invidious when its load fails
        signal: reloadPlaybackContext ? undefined : localFallbackSignal({ backend: this.backendPreference, fallback: this.backendFallback }),
        playbackMetadata: this.playbackMetadata,
        lateWatchNext: true,
        useYouTubeAccount: videoId === this.youTubeAccountPlaybackVideoId,
        shouldGeneratePoToken: () => !process.env.IS_CAPACITOR || !useYtDlp,
        // Preloaded Shorts don't compete with the one that starts
        afterPlaybackStarts: videoId === this.videoId ? this.getAfterPlaybackStarts() : undefined,
        // Only the Short that starts prefetches its media
        startTime: videoId === this.videoId ? this.getFeedShortStartTime(videoId) : undefined,
      }).then(result => {
        if (!reloadPlaybackContext && (result.watchPageIpBlocked || result.info?.playability_status?.status !== 'OK')) {
          // Recovery and opening a preloaded failure require fresh metadata.
          this.shortsPlaybackCache.delete(key)
        }
        return result
      })
    }
    if (!reloadPlaybackContext) return this.shortsPlaybackCache.get(key, load)

    // A reload waits for YouTube. Until it answers, opening the Short starts its own
    // request, which can fall back, instead of waiting for the reload's.
    this.shortsPlaybackCache.delete(key)
    const { invalidations } = this.shortsPlaybackCache
    return Promise.resolve().then(load).then(result => {
      // Not after the cache dropped entries, such as for an IP block recovery or leaving the
      // Shorts, nor over a newer load of the same Short
      if (!result.watchPageIpBlocked && result.info?.playability_status?.status === 'OK' &&
        this.shortsPlaybackCache.invalidations === invalidations && !this.shortsPlaybackCache.has(key)) {
        this.shortsPlaybackCache.set(key, result)
      }
      return result
    })
  },

  /**
   * Where a Short opened from the feed starts: where the viewer left it,
   * not its history position.
   * @param {string} videoId
   * @returns {number | undefined} undefined outside the feed
   */
  getFeedShortStartTime(videoId) {
    if (!this.tabRoute.query.shortSource) return undefined
    return this.musicMode ? 0 : this.shortsPlaybackCache.getPosition(videoId)
  },

  async preloadShortsPlaybackWindow() {
    const generation = ++this.shortsPreloadGeneration
    const { previous, next } = this.shortsPlaybackWindow
    const visitedPrevious = previous.filter(id => this.shortsPlaybackCache.hasPosition(id))
    const nearby = [...new Set([...next, ...visitedPrevious.reverse()])]
    const videoIds = [...new Set([...previous, this.videoId, ...next])]
    this.shortsPlaybackCache.retain(
      this.customShortsPlayerActive ? videoIds.map(id => this.getShortsExtractionKey(id)) : [],
      this.customShortsPlayerActive ? videoIds : []
    )
    if (!this.customShortsPlayerActive || nearby.length === 0 || arePreloadsPausedByNetwork(this.$store.getters)) return

    await initializeNetworkRecovery().ready
    if (generation !== this.shortsPreloadGeneration || getConnectionState() === 'offline') return

    // Metadata extraction is needed for both playback engines. Two workers
    // keep the next Short close without flooding the local or Invidious API.
    let nextIndex = 0
    const worker = async () => {
      while (nextIndex < nearby.length && generation === this.shortsPreloadGeneration && !arePreloadsPausedByNetwork(this.$store.getters)) {
        const videoId = nearby[nextIndex++]
        try {
          await this.getShortsVideoInformation(videoId)
        } catch (error) {
          console.warn('Could not preload Short %s', videoId, error)
        }
      }
    }
    const metadataPreload = Promise.all([worker(), worker()])

    if (supportsYtDlp && this.videoPlaybackEngine === 'yt-dlp') {
      this.preloadUpcomingYtDlpPlaybackSources(nearby)
    } else if (next.length > 0 && this.backendPreference === 'local' && !this.isYtDlpPlaybackRequested()) {
      // Swiping to the next Short shows its video right away instead of its
      // thumbnail while its first segments load. They load once this Short
      // plays, so they don't delay its start.
      const upcoming = next[0]
      this.getAfterPlaybackStarts()().then(() => {
        if (generation === this.shortsPreloadGeneration && !arePreloadsPausedByNetwork(this.$store.getters)) {
          prefetchLocalVideoStreams(upcoming, { warmConnection: false, startTime: this.getFeedShortStartTime(upcoming) })
        }
      })
    }
    await metadataPreload
  },

  updateShortsViewportHeight() {
    this.shortsNavigation.resetSwipe()
    this.shortsViewportHeight = getViewportHeight()
    requestAnimationFrame(() => this.clampShortsErrorScroll())
    if (this.shortsAuxPanelOpen) {
      this.clampShortsAuxPanelScroll()
    }
  },

  clampShortsErrorScroll() {
    const container = this.$refs.errorContainer
    if (!container) return
    const content = container.querySelector('.errorWrapper')
    // A shorter error can leave the offset past the end of its content.
    clampOverlayScrollTop(container, content)
  },

  updateShortsPlayerState: function (duration, formats) {
    const shortQuery = this.tabRoute.query.short
    const explicit = shortQuery === 'true'
      ? true
      : shortQuery === 'false'
        ? false
        : null
    const sourceAspectRatio = getVideoAspectRatio(formats)
    this.isShort = isYouTubeShort({ explicit, duration, formats })

    this.videoAspectRatio = this.isShort
      ? sourceAspectRatio !== null && sourceAspectRatio <= 1
        ? sourceAspectRatio
        : 9 / 16
      : sourceAspectRatio
  },

  loadLocalShortLinkedVideo: async function (videoId) {
    try {
      const linkedVideo = await getLocalShortLinkedVideo(videoId)

      if (this.videoId === videoId && this.isShort) {
        this.shortsLinkedVideo = linkedVideo
      }
    } catch (error) {
      console.warn('Failed to load linked Shorts video metadata', error)
    }
  },

  updateShortThumbnail: function () {
    if (!this.customShortsPlayerActive) { return }

    this.thumbnail = getShortThumbnailUrl(
      this.currentSubscriptionShort ?? { videoId: this.videoId },
      this.backendPreference,
      this.currentInvidiousInstanceUrl,
      this.thumbnailPreference,
      this.$store.getters.getUseDataSaverThumbnails
    ) ?? this.thumbnail
  },

  /**
   * Keeps the frame a retained Short stopped at, so swiping back to it shows
   * that frame instead of its thumbnail until its player shows it again.
   * @param {string} videoId
   * @param {{ captureShortsFrame: () => Promise<Blob | null> }} player
   */
  saveShortsFrame(videoId, player) {
    // A frame from an earlier visit no longer matches the player
    this.shortsPlaybackCache.deleteFrame(videoId)
    player.captureShortsFrame().then(frame => {
      // The Short may have left the window while the frame was encoded
      if (frame && this.shortsPlaybackCache.hasPosition(videoId)) this.shortsPlaybackCache.saveFrame(videoId, frame)
    }).catch(error => {
      console.warn('Could not capture the frame of a Short', error)
    })
  },

  openSubscriptionShort(target) {
    this.saveShortsPlaybackPosition()

    const shortSource = this.tabRoute.query.shortSource === 'channel'
      ? 'channel'
      : 'subscriptions'
    // The feed takes one history entry, so Back returns to the page that
    // opened it instead of to each Short seen before.
    this.tabRouter.replace({
      path: `/watch/${target.videoId}`,
      query: {
        short: 'true',
        shortSource,
        ...(shortSource === 'channel'
          ? { shortChannelId: this.tabRoute.query.shortChannelId }
          : {}),
        ...(this.musicMode
          ? {}
          : { oneTimeTimestamp: String(this.shortsPlaybackCache.getPosition(target.videoId)) }),
      },
      state: {
        replacesPath: this.tabRoute.path,
        ...(target.title ? { tabTitle: target.title } : {}),
      },
    })
  },

  saveShortsPlaybackPosition() {
    if (!this.customShortsPlayerActive) return
    const player = this.$refs.player
    if (player?.hasPlaybackPosition) {
      // A Short that played to its end starts over when the viewer returns to it.
      this.shortsPlaybackCache.savePosition(this.videoId, player.hasEnded() ? 0 : player.getCurrentTime())
    }
  },

  openShortsChannel: function (event) {
    if (!this.channelId || this.disableChannelLinks) {
      event?.preventDefault()
      return
    }

    this.openShortsInternalPath(event, {
      path: `/channel/${this.channelId}`,
      title: this.channelName,
      avatar: this.channelThumbnail || null
    })
  },

  openShortsLinkedVideo: function (event) {
    if (!this.shortsLinkedVideo?.videoId) {
      return
    }

    this.openShortsInternalPath(event, {
      path: `/watch/${this.shortsLinkedVideo.videoId}`,
      title: this.shortsLinkedVideo.title
    })
  },

  /**
   * Plain left clicks stay on the router-link. Electron needs this for
   * middle-click / Ctrl–Cmd / Shift so those open a tab or window.
   * @param {MouseEvent} event
   * @param {{ path: string, title: string, avatar?: string | null }} destination
   */
  openShortsInternalPath: function (event, { path, title, avatar = null }) {
    if (!process.env.IS_ELECTRON) {
      return
    }

    const isMiddleClick = event?.type === 'auxclick' && event.button === 1
    const isModifiedClick = event?.type === 'click' &&
      (event.ctrlKey || event.metaKey || event.shiftKey)
    if (!isMiddleClick && !isModifiedClick) {
      return
    }

    event.preventDefault()
    openInternalPath({
      path,
      title,
      avatar,
      doCreateNewWindow: event.shiftKey,
      doCreateNewTab: !event.shiftKey,
      makeActive: !isMiddleClick && !this.$store.getters.getOpenNewTabsInBackground,
      lazyLoad: isUnloadedBackgroundTabClick(event),
      morphFrom: event.currentTarget
    })
  },
}
