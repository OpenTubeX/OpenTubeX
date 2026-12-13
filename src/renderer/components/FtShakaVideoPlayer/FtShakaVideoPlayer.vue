<template>
  <div
    class="ftVideoPlayerHost"
    :class="{
      ambientWideLayout: theatrePossible && !useTheatreMode,
      theatreUnavailable: !theatrePossible,
      shortsPlayer,
      downloadedPlayer: downloaded
    }"
  >
    <Teleport to="body">
      <Transition
        name="lights-off"
        appear
      >
        <LightsOffOverlay
          v-if="lightsOffVisible"
          :player="container"
        />
      </Transition>
    </Teleport>
    <canvas
      v-show="ambientModeVisible"
      ref="ambientLayoutCanvas"
      class="ambientLayoutCanvas"
      aria-hidden="true"
    />
    <canvas
      v-show="ambientModeVisible"
      ref="ambientCanvas"
      class="ambientCanvas"
      aria-hidden="true"
    />
    <!-- Keep the ambient surface outside the element measured by the scroll mini player. -->
    <div
      ref="scrollMiniAnchor"
      class="scrollMiniAnchor"
      aria-hidden="true"
    />
    <div
      v-if="fullWindowEnabled"
      class="fullWindowPlaceholder"
      :style="{ height: `${fullWindowPlaceholderHeight}px` }"
      aria-hidden="true"
    />
    <div
      v-if="scrollMiniPlayerActive || scrollMiniPlayerDragStyle || (mobileMiniBar && scrollMiniPlayerAnimating)"
      ref="scrollMiniPlaceholder"
      class="scrollMiniPlaceholder"
      :style="{ height: `${scrollMiniPlaceholderHeight}px` }"
      aria-hidden="true"
    />
    <!-- eslint-disable vue/html-indent -->
    <Teleport
      to="#cross-tab-mini-player-layer"
      :disabled="!scrollMiniPlayerDragStyle && !scrollMiniPlayerDetached && !(mobileMiniBar && (scrollMiniPlayerActive || scrollMiniPlayerAnimating))"
    >
    <!-- Keep controls visibility out of :class: Vue would erase Shaka's
         no-cursor class when the controls time out.
         Keep the inactivity delay available while paused: pointer activity can
         schedule the timer before a click resumes playback. Paused interface
         visibility uses its own reveal timer. -->
    <div
      ref="container"
      :data-playing-interface-hide-delay="playingInterfaceHideDelay"
      class="ftVideoPlayer shaka-video-container"
      data-title-tooltips-above
      :data-tab-id="tabId"
      :data-action-dock-visible="actionDockVisible"
      :data-player-controls-shown="playerControlsShown"
      :data-shaka-controls-shown="shakaControlsShown"
      :data-seek-only-controls="seekOnlyControls || undefined"
      :data-submenu-opened="isSubMenuOpened"
      :inert="scrollMiniPlayerDismissed"
      :aria-hidden="scrollMiniPlayerDismissed ? 'true' : undefined"
      :class="{
        downloadedPlayer: downloaded,
        autoQualityUnavailable: !autoQualitySupported,
        classicPlayerControls: !useFrostedGlassPlayerUi,
        fullWindow: fullWindowEnabled || androidFullscreenHostActive,
        tvUpNextShown: showTvUpNext && $slots['tv-up-next'] !== undefined,
        shortsPlayer,
        shortsPaused: shortsPaused && hasLoaded,
        sixteenByNine: (audioPlayerMode || (!shortsPlayer && !videoLayoutReady)) &&
          !fullWindowEnabled && !scrollMiniPlayerActive,
        musicAudioPlayer: audioPlayerMode,
        scrollMiniPlayer: scrollMiniPlayerActive,
        scrollPinnedPlayer,
        mobileMiniBar: mobileMiniBar && (scrollMiniPlayerActive || scrollMiniPlayerAnimating),
        mobileMiniBarSingleRow,
        scrollMiniPlayerStashed,
        scrollMiniPlayerStashedRight: scrollMiniPlayerStashedSide === 'right',
        scrollMiniPlayerAnimating,
        scrollMiniPlayerDismissed,
        fullscreenMetadataOpen: showFullscreenMetadata,
        fullscreenTranscriptOpen: showFullscreenTranscript,
        fullscreenSponsorBlockOpen: showFullscreenSponsorBlock,
        fullscreenCommentsOpen: showFullscreenComments,
        fullscreenLiveChatOpen: showFullscreenLiveChat,
        fullscreenPlaylistOpen: showFullscreenPlaylist,
        fullscreenQueueOpen: showFullscreenQueue,
        fullscreenRecommendationsOpen: showFullscreenRecommendations,
        chaptersOverlayOpen: showChaptersOverlay && chapters.length > 0,
        endedScreenVisible,
        fullscreenDockLayoutOpen,
        portraitFullscreenDocks,
        fullscreenAmbientBarsVisible,
        fullscreenDockResizing,
        fullscreenDockReordering,
        fullscreenDockWidthResizing,
        mobileFullscreenSwipeEnabled: enableMobileFullscreenSwipe,
        mobileFullscreenSwiping,
        mobileFullscreenSwipeSettling,
        touchControlsLocked,
        videoHidden,
        presentationModeChanging,
        videoZoomPannable: videoZoomPanReady,
        videoZoomPanning,
        videoZoomPinching,
        videoZoomTouchEnabled: videoZoomPossible,
        vrMode: useVrMode,
        playerPaused: playerPaused && hasLoaded,
        liveEdge: atLiveEdge,
        bufferingSpinnerShown,
        autoplayPending: autoplayLoading,
        endedScreenShown: showEndedScreen && endedRecommendations.length > 0,
        pausedInterfaceRevealed,
        hidePlayerControlsWhenPaused: !showPlayerControlsWhenPaused,
        hideVideoTitleWhenPaused: !showVideoTitleWhenPaused,
        hideFullscreenVideoTitle,
        hideFullscreenActionsWhenPaused: !showFullscreenActionsWhenPaused,
        captionsUseAppFont
      }"
      :style="[
        captionPlayerVariables,
        fullscreenDockWidthStyle,
        { '--inline-player-aspect-ratio': audioPlayerMode ? 16 / 9 : (annotationVideoAspectRatio ?? 16 / 9) },
        scrollMiniPlayerActive ? scrollMiniPlayerStyle : undefined,
        scrollMiniPlayerDragStyle,
        { '--mobile-fullscreen-actions-block-size': `${fullscreenActionsBlockSize}px` },
        {
          '--sponsorblock-notice-inline-size': `${sponsorBlockNoticeSize.inline}px`,
          '--sponsorblock-notice-block-size': `${sponsorBlockNoticeSize.block}px`
        },
        shortsPlayer ? { '--shorts-aspect-ratio': shortsAspectRatio } : undefined
      ]"
      @mouseenter="handleScrollMiniPlayerEnter"
      @mousemove.capture="handlePlayerMouseMove"
      @mouseleave="handlePlayerMouseLeave"
      @pointerenter="handleVideoZoomPointerEnter"
      @pointerleave="handleVideoZoomPointerLeave"
      @pointerdown.capture="handleVideoZoomPointerDown"
      @touchmove.capture="handleMobilePlayerTouchMove"
      @touchend.capture="handlePlayerTouchEnd"
      @focusin="handlePlayerFocusIn"
      @focusout="handlePlayerFocusOut"
      @contextmenu="positionShortsContextMenu"
      @contextmenu.capture="handlePlayerContextMenu"
      @dblclick.capture="handlePlayerControlDoubleClick"
    >
      <!-- Ambient glow surface for fullscreen, where the host-level canvases are not rendered. -->
      <canvas
        v-show="ambientModeVisible"
        ref="ambientFullscreenCanvas"
        class="ambientFullscreenCanvas"
        aria-hidden="true"
      />
      <!-- eslint-disable-next-line vuejs-accessibility/media-has-caption -->
      <video
        ref="video"
        class="player"
        :class="{ audioOnly: audioOnlyMedia, musicAudioTrack, mirrored: mirrorVideo, quarterTurned: videoRotation % 180 !== 0 }"
        :style="videoZoomStyle"
        preload="auto"
        crossorigin="anonymous"
        playsinline
        :autoplay="autoplayVideos || (!suppressInitialAutoplay && shortsPlayer && isActiveTab) ? true : null"
        :loop="shortsPlayer && loopShorts && !autoplayEnabled"
        @play="handlePlay"
        @playing="handlePlaying"
        @waiting="handleWaiting"
        @pause="handlePause"
        @ended="handleEnded"
        @seeking="handleSeeking"
        @seeked="handleSeeked"
        @loadeddata="handleMediaFrameLoaded(true)"
        @emptied="handleMediaFrameLoaded(false)"
        @canplay="handleCanPlay"
        @resize="handleVideoResize"
        @transitionend="settleVideoRotation"
        @volumechange="updateVolume"
        @timeupdate="handleTimeupdate"
        @ratechange="handleRateChange"
        @loadedmetadata="handleAbRepeatDurationChange(); updateMobileMiniBarProgress()"
        @durationchange="handleAbRepeatDurationChange(); updateMobileMiniBarProgress()"
        @enterpictureinpicture="handleEnterPictureInPicture"
        @leavepictureinpicture="handleLeavePictureInPicture"
      />
      <!--
        Keep the decoded poster and its resolution fallback through playback.
        It also fills the inline player during PiP; the native poster attribute
        can't, as Chromium may stretch it across the PiP surface (#362). The
        poster covers Chromium's PiP message, so show our own instead. The
        image is decorative, so only that message reaches assistive technology.
      -->
      <div
        v-if="thumbnail"
        v-show="audioPlayerMode
          ? mobileMiniBar && (scrollMiniPlayerActive || scrollMiniPlayerDragStyle || scrollMiniPlayerAnimating)
          : showPoster || pictureInPictureActive || showCountdownOverlay || showEndedScreen"
        class="countdownPoster"
        :class="{ endedPoster: !audioPlayerMode && showEndedScreen }"
      >
        <FtRetryImage
          :src="thumbnail"
          alt=""
        />
        <div
          v-if="pictureInPictureActive && !audioPlayerMode"
          class="pictureInPictureMessage"
        >
          <FtIcon
            :icon="['fas', 'picture-in-picture']"
            class="pictureInPictureIcon"
            aria-hidden="true"
          />
          <span class="pictureInPictureText">
            {{ $t('Video.Player.Playing in Picture-in-Picture') }}
          </span>
        </div>
      </div>
      <template v-if="showEndedScreen">
        <div
          v-if="endedRecommendations.length > 0"
          ref="endedScreenElement"
          class="endedScreen"
          :style="endedScreenInsets && {
            '--ended-screen-top': `${endedScreenInsets.top}px`,
            '--ended-screen-bottom': `${endedScreenInsets.bottom}px`
          }"
        >
          <div
            class="endedScreenLayout shaka-no-propagation"
            @click.stop
            @dblclick.stop
            @pointerdown.stop
          >
            <!-- Phones only: there the replay button replaces the center buttons. -->
            <div class="endedScreenHeader">
              <span
                class="endedScreenHeading"
                aria-hidden="true"
              >
                {{ $t('Up Next') }}
              </span>
              <button
                type="button"
                class="endedReplayButton"
                @click="replayEndedVideo"
              >
                <ft-icon
                  :icon="['fas', 'replay']"
                  aria-hidden="true"
                />
                {{ replayLabel }}
              </button>
            </div>
            <nav
              class="endedRecommendations"
              :aria-label="$t('Up Next')"
            >
              <router-link
                v-for="recommendation in endedRecommendations"
                :key="recommendation.videoId"
                class="endedRecommendation"
                :to="{ path: `/watch/${recommendation.videoId}`, query: recommendation.isMusic === true ? { musicVideo: 'true' } : undefined }"
                :title="recommendation.title"
                :data-tab-title="recommendation.title"
                :aria-label="recommendation.title"
                @click="handleDocumentClick"
              >
                <span
                  class="endedRecommendationThumbnail"
                  @pointerenter="hoverPlayback.start($event, recommendation)"
                  @pointerleave="hoverPlayback.stop"
                >
                  <FtRetryImage
                    :class="{ blur: blurThumbnails }"
                    :src="recommendation.thumbnail"
                    alt=""
                  />
                  <span
                    v-if="recommendation.duration"
                    class="endedRecommendationDuration"
                  >
                    {{ recommendation.duration }}
                  </span>
                </span>
                <span
                  class="endedRecommendationTitle"
                  dir="auto"
                >
                  <span class="endedRecommendationTitleText">{{ recommendation.title }}</span>
                </span>
                <span
                  v-if="recommendation.author"
                  class="endedRecommendationAuthor"
                  dir="auto"
                >
                  {{ recommendation.author }}
                </span>
              </router-link>
            </nav>
          </div>
        </div>
      </template>
      <div
        v-if="audioPlayerMode"
        class="musicAudioSurface"
        aria-hidden="true"
      >
        <FtRetryImage
          v-if="thumbnail"
          class="musicAudioBackdrop"
          :src="thumbnail"
          alt=""
          @load="showMusicImage"
          @error="hideBrokenMusicImage"
        />
        <div class="musicAudioShade" />
        <canvas
          v-show="musicVisualizerEnabled && !scrollMiniPlayerActive"
          ref="musicVisualizerCanvas"
          class="musicVisualizerCanvas"
        />
        <div class="musicAudioContent">
          <FtRetryImage
            v-if="thumbnail"
            class="musicAudioArtwork"
            :src="thumbnail"
            alt=""
            @load="showMusicImage"
            @error="hideBrokenMusicImage"
          />
          <div
            v-if="title || artist || channelThumbnail"
            class="musicAudioMetadata"
          >
            <div
              v-if="title"
              class="musicAudioTitle"
            >
              {{ title }}
            </div>
            <div
              v-if="artist || channelThumbnail"
              class="musicAudioCreator"
            >
              <FtRetryImage
                v-if="channelThumbnail"
                :fallback-icon="['fas', 'circle-user']"
                class="musicAudioAvatar"
                :src="channelThumbnail"
                alt=""
                @load="showMusicImage"
                @error="hideBrokenMusicImage"
              />
              <span
                v-if="artist"
                class="musicAudioArtist"
                dir="auto"
              >{{ artist }}</span>
            </div>
          </div>
        </div>
      </div>
      <div
        v-if="voiceOverTranslationState === 'loading'"
        class="voiceOverTranslationProgress shaka-no-propagation"
        role="status"
        aria-live="polite"
      >
        <FtLoader
          class="voiceOverTranslationProgressSpinner"
          inline
          size="16px"
          :tab-loading-indicator="false"
        />
        {{ $t('Video.Player.Voice-over Translation.Progress') }}
      </div>
      <!-- The wait offers Retry now, so it replaces an older recovery notice until playback resumes -->
      <div
        v-if="showConnectionWaitMessage"
        class="streamRecoveryNotice shaka-no-propagation"
        role="status"
        @click.stop
        @dblclick.stop
      >
        <ft-icon
          class="streamRecoveryNoticeIcon"
          :icon="['fas', 'wifi']"
          aria-hidden="true"
        />
        <span class="streamRecoveryNoticeMessage">{{ $t('Video.Waiting For Connection') }}</span>
        <button
          type="button"
          class="streamRecoveryNoticeButton"
          :aria-disabled="retryingConnection"
          :aria-busy="retryingConnection"
          @click="retryConnection"
        >
          <ft-icon
            :icon="['fas', 'arrows-rotate']"
            :spin="retryingConnection"
            aria-hidden="true"
          />
          {{ $t('Video.Retry Now') }}
        </button>
      </div>
      <div
        v-else-if="streamRecoveryNotice !== null"
        class="streamRecoveryNotice shaka-no-propagation"
        role="alert"
        @click.stop
        @dblclick.stop
      >
        <ft-icon
          class="streamRecoveryNoticeIcon streamRecoveryNoticeErrorIcon"
          :icon="['fas', 'circle-exclamation']"
        />
        <span
          class="streamRecoveryNoticeMessage"
          :title="streamRecoveryNotice"
        >{{ streamRecoveryNotice }}</span>
        <button
          type="button"
          class="streamRecoveryNoticeButton"
          @click="copyStreamRecoveryNotice"
        >
          <ft-icon :icon="['fas', 'copy']" />
          {{ $t('Copy') }}
        </button>
        <button
          type="button"
          class="streamRecoveryNoticeButton"
          @click="dismissStreamRecoveryNotice"
        >
          <ft-icon :icon="['fas', 'xmark']" />
          {{ $t('Dismiss') }}
        </button>
      </div>
      <FtPaidPromotionBadge
        v-if="showPaidPromotion"
        class="paidPromotionOverlay shaka-no-propagation"
      />
      <div
        v-if="shortsPlayer"
        class="shortsTopControls shaka-no-propagation shaka-show-controls-on-mouse-over"
        @dblclick.stop.prevent
      >
        <div class="shortsTopControlsGroup">
          <button
            type="button"
            class="shortsTopControl"
            :aria-label="shortsPaused
              ? $t('Video.Player.Scroll Mini Player.Play')
              : $t('Video.Player.Scroll Mini Player.Pause')"
            @click.stop="toggleShortsPlayback"
          >
            <svg
              v-if="playbackEnded"
              class="shortsReplayIcon"
              viewBox="0 -960 960 960"
              aria-hidden="true"
            >
              <path :d="replayIcon" />
            </svg>
            <ft-icon
              v-else
              :icon="['fas', shortsPaused ? 'play' : 'pause']"
            />
          </button>
          <div class="shortsVolumeControl">
            <button
              type="button"
              class="shortsTopControl"
              :aria-label="$t('KeyboardShortcutPrompt.Mute')"
              @click.stop="toggleShortsMuted"
            >
              <ft-icon :icon="['fas', shortsMuted ? 'volume-xmark' : 'volume-high']" />
            </button>
            <!-- The volume updates without rendering the player again. -->
            <LiveRegion>
              <div
                class="shaka-range-container shortsVolumeSlider"
                :style="{ '--shorts-volume': `${scrollMiniVolumePercent}%` }"
              >
                <input
                  type="range"
                  class="shaka-range-element"
                  min="0"
                  max="100"
                  step="any"
                  :value="scrollMiniVolumePercent"
                  :aria-label="$t('Settings.Channel Settings.Volume')"
                  @input.stop="updateScrollMiniVolume"
                  @click.stop
                >
              </div>
            </LiveRegion>
          </div>
        </div>
        <div class="shortsTopControlsGroup">
          <button
            v-if="shortsCaptionsAvailable"
            type="button"
            class="shortsTopControl shortsCaptionsControl"
            :class="{ active: shortsCaptionsEnabled }"
            :aria-label="$t('KeyboardShortcutPrompt.Captions')"
            :aria-pressed="String(shortsCaptionsEnabled)"
            @click.stop="toggleShortsCaptions"
          >
            <svg
              class="shortsCaptionsControlIcon"
              viewBox="0 -960 960 960"
              aria-hidden="true"
            >
              <path :d="shortsCaptionsEnabled ? closedCaptionsFilledIcon : closedCaptionsOutlinedIcon" />
            </svg>
            <span
              class="shortsCaptionsControlSlash"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="shortsTopControl"
            :aria-label="$t('Video.More Options')"
            @click.stop="openShortsOverflowMenu($event)"
          >
            <ft-icon :icon="['fas', 'ellipsis-vertical']" />
          </button>
          <button
            v-if="showShortsFullscreenButton"
            type="button"
            class="shortsTopControl"
            :aria-label="$t('KeyboardShortcutPrompt.Fullscreen')"
            :aria-pressed="String(isFullscreen)"
            @click.stop="toggleShortsFullscreen"
          >
            <ft-icon :icon="['fas', isFullscreen ? 'compress' : 'expand']" />
          </button>
        </div>
      </div>
      <div
        v-if="shortsPlayer"
        class="shortsFullscreenMetadata shaka-no-propagation"
        @click.stop
        @dblclick.stop
      >
        <div class="shortsFullscreenMetadataSide">
          <slot name="shorts-fullscreen-metadata" />
        </div>
        <div
          class="shortsFullscreenVideoSpace"
          aria-hidden="true"
        />
      </div>
      <Transition
        name="fade"
        @enter="finishTransition"
        @leave="finishTransition"
      >
        <div
          v-if="autoplayCountdown"
          v-overlay-scrollbars
          class="autoplayCountdownOverlay shaka-no-propagation"
          role="dialog"
          :aria-label="$t('Up Next')"
          @click.stop
          @dblclick.stop
          @pointerdown.stop
        >
          <div
            class="autoplayCountdownCard"
            :class="{
              compact: compactAutoplayLayout,
              tiny: tinyAutoplayLayout
            }"
          >
            <p
              class="autoplayCountdownHeading"
              aria-live="polite"
            >
              <LiveText :text="() => $t('Video.Player.Up next in {seconds}', { seconds: autoplayCountdownSeconds })" />
            </p>
            <div class="autoplayThumbnailWrapper">
              <FtRetryImage
                class="autoplayThumbnail"
                :src="autoplayThumbnail"
                alt=""
              />
              <span
                v-if="autoplayDuration"
                class="autoplayDuration"
              >
                {{ autoplayDuration }}
              </span>
            </div>
            <div
              class="autoplayTitle"
              dir="auto"
            >
              {{ autoplayNextVideo?.title }}
            </div>
            <div
              v-if="autoplayNextVideo?.author"
              class="autoplayAuthor"
              dir="auto"
            >
              {{ autoplayNextVideo.author }}
            </div>
            <div class="autoplayActions">
              <button
                type="button"
                class="autoplayButton autoplayCancel"
                @click="cancelAutoplayCountdown"
              >
                <ft-icon :icon="['fas', 'xmark']" />
                {{ $t('Cancel') }}
              </button>
              <button
                type="button"
                class="autoplayButton autoplayPlayNow"
                @click="playAutoplayVideoNow"
              >
                <ft-icon :icon="['fas', 'play']" />
                {{ $t('Video.Player.Play now') }}
              </button>
            </div>
          </div>
        </div>
      </Transition>
      <!-- The TV layout shows what plays next below the controls. -->
      <div
        v-if="showTvUpNext && $slots['tv-up-next']"
        class="tvUpNext shaka-no-propagation"
        :class="{ tvUpNextVisible: playerControlsShown || tvUpNextFocused || tvOverlayRequested }"
        @click.stop
        @dblclick.stop
        @focusin="tvUpNextFocused = true"
        @focusout="handleTvUpNextFocusOut"
      >
        <slot name="tv-up-next" />
      </div>
      <div
        v-if="visibleFullscreenActions.length > 0"
        ref="fullscreenActionsElement"
        v-overlay-scrollbars
        class="fullscreenActions shaka-no-propagation shaka-show-controls-on-mouse-over"
        @click.stop
        @dblclick.stop
        @pointerdown.stop
        @focusin="actionDockFocused = true"
        @focusout="actionDockFocused = $event.currentTarget.contains($event.relatedTarget)"
      >
        <div
          ref="fullscreenActionsContent"
          class="fullscreenActionsContent"
        >
          <template
            v-for="action in visibleFullscreenActions"
            :key="action"
          >
            <button
              v-if="action === 'queue'"
              type="button"
              class="fullscreenAction fullscreenQueueToggle"
              :class="{ open: showFullscreenQueue }"
              :aria-label="$t('Video.Queue')"
              :title="$t('Video.Queue')"
              :aria-expanded="String(showFullscreenQueue)"
              @click="setFullscreenQueue(!showFullscreenQueue)"
            >
              <FtIcon :icon="['fas', 'queue']" />
            </button>
            <button
              v-else-if="action === 'recommendations'"
              type="button"
              class="fullscreenAction fullscreenRecommendationsToggle"
              :class="{ open: showFullscreenRecommendations }"
              :aria-label="$t('Settings.Fullscreen Actions.Recommended Videos')"
              :title="$t('Settings.Fullscreen Actions.Recommended Videos')"
              :aria-expanded="String(showFullscreenRecommendations)"
              @click="setFullscreenRecommendations(!showFullscreenRecommendations)"
            >
              <FtIcon :icon="['fas', 'circle-play']" />
            </button>
            <button
              v-else-if="action === 'download'"
              type="button"
              class="fullscreenAction fullscreenDownloadAction"
              :aria-label="$t('Downloads.Download')"
              :title="$t('Downloads.Download')"
              @click="openDownload"
            >
              <FtIcon :icon="['fas', 'download']" />
            </button>
            <button
              v-else-if="action === 'playlist'"
              type="button"
              class="fullscreenAction fullscreenPlaylistToggle"
              :class="{ open: showFullscreenPlaylist }"
              :aria-label="$t('Playlist.Playlist')"
              :title="$t('Playlist.Playlist')"
              :aria-expanded="String(showFullscreenPlaylist)"
              @click="shortsPhonePanels ? requestShortsPhonePanel('playlist') : setFullscreenPlaylist(!showFullscreenPlaylist)"
            >
              <FtIcon :icon="['fas', 'list']" />
            </button>
            <button
              v-else-if="action === 'liveChat'"
              type="button"
              class="fullscreenAction fullscreenLiveChatToggle"
              :class="{ open: showFullscreenLiveChat }"
              :aria-label="$t('Video.Live Chat')"
              :title="$t('Video.Live Chat')"
              :aria-expanded="String(showFullscreenLiveChat)"
              @click="shortsPhonePanels ? requestShortsPhonePanel('chat') : setFullscreenLiveChat(!showFullscreenLiveChat)"
            >
              <FtIcon :icon="['fas', 'message']" />
            </button>
            <button
              v-else-if="action === 'comments'"
              type="button"
              class="fullscreenAction fullscreenCommentsToggle"
              :class="{ open: showFullscreenComments }"
              :aria-label="$t('Comments.Comments')"
              :title="$t('Comments.Comments')"
              :aria-expanded="String(showFullscreenComments)"
              @click="shortsPhonePanels ? requestShortsPhonePanel('comments') : setFullscreenComments(!showFullscreenComments)"
            >
              <FtIcon :icon="['fas', 'comment']" />
            </button>
            <button
              v-else-if="action === 'sponsorBlock'"
              type="button"
              class="fullscreenAction fullscreenSponsorBlockToggle"
              :class="{ open: showFullscreenSponsorBlock }"
              :aria-label="showFullscreenSponsorBlock
                ? $t('Video.Player.SponsorBlock.CloseInfoPanel')
                : $t('Video.Player.SponsorBlock.OpenInfoPanel')"
              :title="showFullscreenSponsorBlock
                ? $t('Video.Player.SponsorBlock.CloseInfoPanel')
                : $t('Video.Player.SponsorBlock.OpenInfoPanel')"
              :aria-expanded="String(showFullscreenSponsorBlock)"
              @click="toggleFullscreenSponsorBlock"
            >
              <FtIcon :icon="['fas', 'shield-halved']" />
            </button>
            <button
              v-else-if="action === 'transcript'"
              type="button"
              class="fullscreenAction fullscreenTranscriptToggle"
              :class="{ open: showFullscreenTranscript }"
              :aria-label="showFullscreenTranscript
                ? $t('Video.Transcript.Hide')
                : $t('Video.Transcript.Show')"
              :title="showFullscreenTranscript
                ? $t('Video.Transcript.Hide')
                : $t('Video.Transcript.Show')"
              :aria-expanded="String(showFullscreenTranscript)"
              @click="toggleFullscreenTranscript"
            >
              <FtIcon :icon="['fas', 'file-lines']" />
            </button>
            <FtShareButton
              v-else-if="action === 'share'"
              :id="videoId"
              :external-url="externalUrl"
              class="fullscreenShareAction"
              :playlist-id="playlistId"
              :get-timestamp="getShareTimestamp"
              dropdown-position-y="top"
            />
            <FtIconButton
              v-else-if="action === 'addToPlaylist'"
              class="fullscreenPlaylistAction"
              :class="{ open: isInAnyPlaylist }"
              :title="$t('User Playlists.Add to Playlist')"
              :icon="isInAnyPlaylist ? ['fac', 'playlist-check'] : ['fac', 'playlist-add']"
              force-dropdown
              dropdown-modal-on-mobile
              mobile-sheet
              dropdown-position-x="left"
              dropdown-position-y="top"
            >
              <FtAddToPlaylistDropdown
                :video-data="playlistVideoData"
                :below-player="false"
              />
            </FtIconButton>
            <button
              v-else-if="action === 'quickBookmark'"
              type="button"
              class="fullscreenAction fullscreenQuickBookmarkAction"
              :class="{ open: quickBookmarked }"
              :aria-label="quickBookmarkTitle"
              :title="quickBookmarkTitle"
              @click="toggleQuickBookmark"
            >
              <FtIcon :icon="quickBookmarkIcon" />
            </button>
          </template>
        </div>
      </div>
      <!--
      VR playback is only possible for VR videos with "EQUIRECTANGULAR" projection and VR180 videos
      This intentionally doesn't use the "useVrMode" computed prop,
      as that changes depending on the active format,
      but as we initialize the shaka-player UI once per watch page,
      the canvas has to exist even in audio-only mode, because the user may switch to DASH later.
    -->
      <canvas
        v-if="vrProjection === 'EQUIRECTANGULAR' || vrProjection === 'VR180'"
        ref="vrCanvas"
        class="vrCanvas"
      />
      <FtVideoAnnotations
        v-if="!hideAnnotations"
        v-model:hidden="annotationsHidden"
        :active="isActiveTab"
        :annotations="shownAnnotations"
        :video-aspect-ratio="annotationVideoAspectRatio"
        :video-fit="annotationVideoFit"
      />
      <div
        v-if="secondaryCaptionText"
        class="secondaryCaptions"
        :class="{ secondaryCaptionsAtTop: secondaryCaptionPosition.atTop }"
        :style="[secondaryCaptionsBox, { textAlign: secondaryCaptionPosition.align, alignItems: secondaryCaptionPosition.alignItems }, captionStyle.text]"
        translate="no"
      >
        <span :style="{ backgroundColor: captionStyle.background }">{{ secondaryCaptionText }}</span>
      </div>
      <!-- Scrolling the docks by touch must not reveal the player controls either. -->
      <FtMobileSheet
        class="fullscreenDockSheet fullscreenDockTheme"
        :enabled="portraitFullscreenDocks"
        :open="fullscreenDockOpen"
        :title="fullscreenDockTitle"
        :header-selector="fullscreenDockHeaderSelector"
        fullscreen
        @mousemove="handleFullscreenDockMouseMove"
        @touchmove.passive.stop
        @close="closePortraitFullscreenDock"
      >
        <button
          v-if="fullscreenDockOpen && !portraitFullscreenDocks"
          type="button"
          class="fullscreenDockWidthHandle shaka-no-propagation"
          :aria-label="$t('Video.Player.Resize dock width', 'Resize dock width')"
          :title="$t('Video.Player.Resize dock width', 'Resize dock width')"
          @pointerdown="handleFullscreenDockWidthPointerDown"
          @keydown="handleFullscreenDockWidthKeydown"
          @dblclick.stop.prevent="resetFullscreenDockWidth"
        />
        <Transition
          name="chapter-slide"
          @enter="finishTransition"
          @leave="finishTransition"
        >
          <aside
            v-if="showChaptersOverlay && (isFullscreen || fullWindowEnabled) && chapters.length > 0"
            ref="chapterOverlay"
            class="chapterOverlay fullscreenDockTheme shaka-no-propagation"
            :class="{ fullscreenDockReorderable: fullscreenDockCanReorder('chapters') }"
            :style="fullscreenDockStyle('chapters')"
            :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
            tabindex="-1"
            :aria-label="$t('Chapters.Chapters')"
            @click.stop="handleDocumentClick"
            @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'chapters')"
            @dblclick.stop
            @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'chapters')"
            @pointerdown.stop
            @wheel.stop
            @keydown.esc.stop="closeOnEscape($event, closeChaptersOverlay)"
          >
            <button
              v-if="fullscreenDockCanResize('chapters')"
              type="button"
              class="fullscreenDockResizeHandle"
              :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
              :title="$t('Video.Player.Resize dock', 'Resize dock')"
              @pointerdown="handleFullscreenDockResizePointerDown($event, 'chapters')"
              @keydown="handleFullscreenDockResizeKeydown($event, 'chapters')"
              @dblclick.stop.prevent="resetFullscreenDockHeights"
            />
            <header class="chapterOverlayHeader">
              <h2 class="chapterOverlayTitle">
                <svg
                  class="chapterOverlayTitleIcon"
                  viewBox="0 -960 960 960"
                  aria-hidden="true"
                >
                  <path d="m400-200-182 91q-20 10-39-1.5T160-145v-495q0-33 23.5-56.5T240-720h320q33 0 56.5 23.5T640-640v495q0 23-19 34.5t-39 1.5l-182-91Zm360-40q-17 0-28.5-11.5T720-280v-520H320q-17 0-28.5-11.5T280-840q0-17 11.5-28.5T320-880h400q33 0 56.5 23.5T800-800v520q0 17-11.5 28.5T760-240Z" />
                </svg>
                {{ chaptersKind === 'keyMoments' ? $t('Chapters.Key Moments') : $t('Chapters.Chapters') }}
              </h2>
              <button
                type="button"
                class="chapterOverlayClose"
                :aria-label="$t('Chapters.Close Chapters')"
                :title="$t('Chapters.Close Chapters')"
                @click="closeChaptersOverlay"
              >
                <FtIcon :icon="['fas', 'xmark']" />
              </button>
            </header>
            <p
              v-if="chaptersKind === 'autoChapters'"
              class="chapterOverlayNote"
            >
              <FtIcon
                :icon="['fas', 'circle-info']"
                aria-hidden="true"
              />
              {{ $t('Chapters.Auto-generated') }}
            </p>
            <WatchVideoChapters
              :chapters="chapters"
              :chapter-thumbnails="chapterThumbnails"
              :current-chapter-index="currentChapterIndex"
              :fallback-thumbnail="thumbnail"
              :looped-chapter-index="loopedChapterIndex"
              @copy-timestamp="copyChapterTimestamp"
              @loop-chapter="toggleChapterLoop"
              @timestamp-event="selectOverlayChapter"
            />
          </aside>
        </Transition>
        <aside
          ref="fullscreenMetadataOverlay"
          class="fullscreenMetadataOverlay fullscreenDockTheme shaka-no-propagation"
          :class="{
            open: showFullscreenMetadata,
            fullscreenDockReorderable: fullscreenDockCanReorder('metadata')
          }"
          :style="fullscreenDockStyle('metadata')"
          tabindex="-1"
          :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
          :aria-label="$t('Video.Metadata', 'Video information')"
          :aria-hidden="String(!showFullscreenMetadata)"
          :inert="!showFullscreenMetadata"
          @click.stop="handleDocumentClick"
          @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'metadata')"
          @dblclick.stop
          @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'metadata')"
          @pointerdown.stop
          @wheel.stop
          @keydown.esc.stop="closeOnEscape($event, closeFullscreenMetadata)"
        >
          <button
            v-if="fullscreenDockCanResize('metadata')"
            type="button"
            class="fullscreenDockResizeHandle"
            :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
            :title="$t('Video.Player.Resize dock', 'Resize dock')"
            @pointerdown="handleFullscreenDockResizePointerDown($event, 'metadata')"
            @keydown="handleFullscreenDockResizeKeydown($event, 'metadata')"
            @dblclick.stop.prevent="resetFullscreenDockHeights"
          />
          <header class="fullscreenMetadataHeader">
            <h2 class="fullscreenDockHeading">
              <FtIcon
                class="fullscreenDockHeadingIcon"
                :icon="['fas', 'circle-info']"
              />
              {{ $t('Video.Metadata', 'Video information') }}
            </h2>
            <button
              type="button"
              class="fullscreenMetadataClose"
              :aria-label="$t('Video.Close Metadata', 'Close video information')"
              :title="$t('Video.Close Metadata', 'Close video information')"
              @click="closeFullscreenMetadata"
            >
              <FtIcon :icon="['fas', 'xmark']" />
            </button>
          </header>
          <div
            ref="fullscreenMetadataTarget"
            v-overlay-scrollbars
            class="fullscreenMetadataTarget"
          />
        </aside>
        <aside
          ref="fullscreenTranscriptOverlay"
          class="fullscreenTranscriptOverlay fullscreenDockTheme shaka-no-propagation"
          :class="{
            open: showFullscreenTranscript,
            fullscreenDockReorderable: fullscreenDockCanReorder('transcript')
          }"
          :style="fullscreenDockStyle('transcript')"
          tabindex="-1"
          :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
          :aria-label="$t('Video.Transcript.Title')"
          :aria-hidden="String(!showFullscreenTranscript)"
          :inert="!showFullscreenTranscript"
          @click.stop="handleDocumentClick"
          @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'transcript')"
          @dblclick.stop
          @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'transcript')"
          @pointerdown.stop
          @wheel.stop
          @keydown.esc.stop="closeOnEscape($event, closeFullscreenTranscript)"
        >
          <button
            v-if="fullscreenDockCanResize('transcript')"
            type="button"
            class="fullscreenDockResizeHandle"
            :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
            :title="$t('Video.Player.Resize dock', 'Resize dock')"
            @pointerdown="handleFullscreenDockResizePointerDown($event, 'transcript')"
            @keydown="handleFullscreenDockResizeKeydown($event, 'transcript')"
            @dblclick.stop.prevent="resetFullscreenDockHeights"
          />
          <div
            ref="fullscreenTranscriptTarget"
            class="fullscreenTranscriptTarget"
          />
        </aside>
        <aside
          ref="fullscreenSponsorBlockOverlay"
          class="fullscreenSponsorBlockOverlay fullscreenDockTheme shaka-no-propagation"
          :class="{
            open: showFullscreenSponsorBlock,
            fullscreenDockReorderable: fullscreenDockCanReorder('sponsorBlock')
          }"
          :style="fullscreenDockStyle('sponsorBlock')"
          tabindex="-1"
          :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
          :aria-label="$t('Settings.SponsorBlock Settings.SponsorBlock Settings')"
          :aria-hidden="String(!showFullscreenSponsorBlock)"
          :inert="!showFullscreenSponsorBlock"
          @click.stop="handleDocumentClick"
          @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'sponsorBlock')"
          @dblclick.stop
          @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'sponsorBlock')"
          @pointerdown.stop
          @wheel.stop
          @keydown.esc.stop="closeOnEscape($event, closeFullscreenSponsorBlock)"
        >
          <button
            v-if="fullscreenDockCanResize('sponsorBlock')"
            type="button"
            class="fullscreenDockResizeHandle"
            :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
            :title="$t('Video.Player.Resize dock', 'Resize dock')"
            @pointerdown="handleFullscreenDockResizePointerDown($event, 'sponsorBlock')"
            @keydown="handleFullscreenDockResizeKeydown($event, 'sponsorBlock')"
            @dblclick.stop.prevent="resetFullscreenDockHeights"
          />
          <div
            ref="fullscreenSponsorBlockTarget"
            class="fullscreenSponsorBlockTarget"
          />
        </aside>
        <aside
          ref="fullscreenLiveChatOverlay"
          class="fullscreenLiveChatOverlay fullscreenDockTheme shaka-no-propagation"
          :class="{
            open: showFullscreenLiveChat,
            fullscreenDockReorderable: fullscreenDockCanReorder('liveChat')
          }"
          :style="fullscreenDockStyle('liveChat')"
          tabindex="-1"
          :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
          :aria-label="$t('Video.Live Chat')"
          :aria-hidden="String(!showFullscreenLiveChat)"
          :inert="!showFullscreenLiveChat"
          @click.stop="handleDocumentClick"
          @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'liveChat')"
          @dblclick.stop
          @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'liveChat')"
          @pointerdown.stop
          @wheel.stop
          @keydown.esc.stop="closeOnEscape($event, closeFullscreenLiveChat)"
        >
          <button
            v-if="fullscreenDockCanResize('liveChat')"
            type="button"
            class="fullscreenDockResizeHandle"
            :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
            :title="$t('Video.Player.Resize dock', 'Resize dock')"
            @pointerdown="handleFullscreenDockResizePointerDown($event, 'liveChat')"
            @keydown="handleFullscreenDockResizeKeydown($event, 'liveChat')"
            @dblclick.stop.prevent="resetFullscreenDockHeights"
          />
          <div
            ref="fullscreenLiveChatTarget"
            class="fullscreenLiveChatTarget"
          />
        </aside>
        <aside
          ref="fullscreenCommentsOverlay"
          class="fullscreenCommentsOverlay fullscreenDockTheme shaka-no-propagation"
          :class="{
            open: showFullscreenComments,
            fullscreenDockReorderable: fullscreenDockCanReorder('comments')
          }"
          :style="fullscreenDockStyle('comments')"
          tabindex="-1"
          :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
          :aria-label="$t('Comments.Comments')"
          :aria-hidden="String(!showFullscreenComments)"
          :inert="!showFullscreenComments"
          @click.stop="handleDocumentClick"
          @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'comments')"
          @dblclick.stop
          @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'comments')"
          @pointerdown.stop
          @wheel.stop
          @keydown.esc.stop="closeOnEscape($event, closeFullscreenComments)"
        >
          <button
            v-if="fullscreenDockCanResize('comments')"
            type="button"
            class="fullscreenDockResizeHandle"
            :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
            :title="$t('Video.Player.Resize dock', 'Resize dock')"
            @pointerdown="handleFullscreenDockResizePointerDown($event, 'comments')"
            @keydown="handleFullscreenDockResizeKeydown($event, 'comments')"
            @dblclick.stop.prevent="resetFullscreenDockHeights"
          />
        </aside>
        <aside
          ref="fullscreenPlaylistOverlay"
          class="fullscreenPlaylistOverlay fullscreenDockTheme shaka-no-propagation"
          :class="{
            open: showFullscreenPlaylist,
            fullscreenDockReorderable: fullscreenDockCanReorder('playlist')
          }"
          :style="fullscreenDockStyle('playlist')"
          tabindex="-1"
          :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
          :aria-label="$t('Playlist.Playlist')"
          :aria-hidden="String(!showFullscreenPlaylist)"
          :inert="!showFullscreenPlaylist"
          @click.stop="handleDocumentClick"
          @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'playlist')"
          @dblclick.stop
          @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'playlist')"
          @pointerdown.stop
          @wheel.stop
          @keydown.esc.stop="closeOnEscape($event, closeFullscreenPlaylist)"
        >
          <button
            v-if="fullscreenDockCanResize('playlist')"
            type="button"
            class="fullscreenDockResizeHandle"
            :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
            :title="$t('Video.Player.Resize dock', 'Resize dock')"
            @pointerdown="handleFullscreenDockResizePointerDown($event, 'playlist')"
            @keydown="handleFullscreenDockResizeKeydown($event, 'playlist')"
            @dblclick.stop.prevent="resetFullscreenDockHeights"
          />
          <div
            ref="fullscreenPlaylistTarget"
            class="fullscreenPlaylistTarget"
          />
        </aside>
        <aside
          ref="fullscreenQueueOverlay"
          class="fullscreenQueueOverlay fullscreenDockTheme shaka-no-propagation"
          :class="{
            open: showFullscreenQueue,
            fullscreenDockReorderable: fullscreenDockCanReorder('queue')
          }"
          :style="fullscreenDockStyle('queue')"
          tabindex="-1"
          :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
          :aria-label="$t('Video.Queue')"
          :aria-hidden="String(!showFullscreenQueue)"
          :inert="!showFullscreenQueue"
          @click.stop="handleDocumentClick"
          @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'queue')"
          @dblclick.stop
          @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'queue')"
          @pointerdown.stop
          @wheel.stop
          @keydown.esc.stop="closeOnEscape($event, closeFullscreenQueue)"
        >
          <button
            v-if="fullscreenDockCanResize('queue')"
            type="button"
            class="fullscreenDockResizeHandle"
            :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
            :title="$t('Video.Player.Resize dock', 'Resize dock')"
            @pointerdown="handleFullscreenDockResizePointerDown($event, 'queue')"
            @keydown="handleFullscreenDockResizeKeydown($event, 'queue')"
            @dblclick.stop.prevent="resetFullscreenDockHeights"
          />
          <div
            ref="fullscreenQueueTarget"
            class="fullscreenQueueTarget"
          />
        </aside>
        <aside
          ref="fullscreenRecommendationsOverlay"
          class="fullscreenRecommendationsOverlay fullscreenDockTheme shaka-no-propagation"
          :class="{
            open: showFullscreenRecommendations,
            fullscreenDockReorderable: fullscreenDockCanReorder('recommendations')
          }"
          :style="fullscreenDockStyle('recommendations')"
          tabindex="-1"
          :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
          :aria-label="$t('Settings.Fullscreen Actions.Recommended Videos')"
          :aria-hidden="String(!showFullscreenRecommendations)"
          :inert="!showFullscreenRecommendations"
          @click.stop="handleDocumentClick"
          @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'recommendations')"
          @dblclick.stop
          @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'recommendations')"
          @pointerdown.stop
          @wheel.stop
          @keydown.esc.stop="closeOnEscape($event, closeFullscreenRecommendations)"
        >
          <button
            v-if="fullscreenDockCanResize('recommendations')"
            type="button"
            class="fullscreenDockResizeHandle"
            :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
            :title="$t('Video.Player.Resize dock', 'Resize dock')"
            @pointerdown="handleFullscreenDockResizePointerDown($event, 'recommendations')"
            @keydown="handleFullscreenDockResizeKeydown($event, 'recommendations')"
            @dblclick.stop.prevent="resetFullscreenDockHeights"
          />
          <div
            ref="fullscreenRecommendationsTarget"
            class="fullscreenRecommendationsTarget"
          />
        </aside>
      </FtMobileSheet>
      <!-- Stats update with playback, without rendering the player again. -->
      <LiveRegion>
        <div
          v-if="showStats"
          class="stats"
        >
          <span>{{ $t('Video.Player.Stats.Video ID', { videoId }) }}</span>
          <br>
          <span>{{ $t('Video.Player.Stats.Media Formats', { formats: format }) }}</span>
          <br>
          <span>{{ $t('Video.Player.Stats.Bitrate', { bitrate: stats.bitrate }) }}</span>
          <br>
          <span>{{ $t('Video.Player.Stats.Volume', { volumePercentage: stats.volume }) }}</span>
          <br>
          <template
            v-if="format !== 'legacy'"
          >
            <span>{{ $t('Video.Player.Stats.Bandwidth', { bandwidth: stats.bandwidth }) }}</span>
            <br>
          </template>
          <span>{{ $t('Video.Player.Stats.Buffered', { bufferedPercentage: stats.buffered }) }}</span>
          <br>
          <span
            v-if="format === 'audio'"
          >{{ $t('Video.Player.Stats.CodecAudio', stats.codecs) }}</span>
          <span
            v-else-if="stats.codecs.audioItag && stats.codecs.videoItag"
          >{{ $t('Video.Player.Stats.CodecsVideoAudio', stats.codecs) }}</span>
          <span
            v-else
          >{{ $t('Video.Player.Stats.CodecsVideoAudioNoItags', stats.codecs) }}</span>
          <br>
          <span>{{ $t('Video.Player.Stats.Player Dimensions', playerDimensions) }}</span>
          <br>
          <template
            v-if="format !== 'audio'"
          >
            <span>{{ $t('Video.Player.Stats.Resolution', stats.resolution) }}</span>
            <br>
            <span>{{ $t('Video.Player.Stats.Dropped Frames / Total Frames', stats.frames) }}</span>
          </template>
        </div>
      </LiveRegion>
      <!-- A pinch sets the opacity and videoFillZoomSnapReady as it moves (useVideoZoom.js). -->
      <div
        v-if="videoZoomPinching"
        class="videoFillZoomEdges"
        style="opacity: 0;"
        aria-hidden="true"
      >
        <span class="videoFillZoomEdge videoFillZoomEdgeTop" />
        <span class="videoFillZoomEdge videoFillZoomEdgeRight" />
        <span class="videoFillZoomEdge videoFillZoomEdgeBottom" />
        <span class="videoFillZoomEdge videoFillZoomEdgeLeft" />
      </div>
      <!-- Drags, pinches and wheel steps update the OSD without rendering the player again. -->
      <LiveRegion>
        <Transition
          name="valueChangePopup"
          @enter="finishTransition"
          @leave="finishTransition"
        >
          <div
            v-if="!mobileSeekPreviewActive && (videoZoomPinching || showTemporaryPlaybackRateIndicator || showValueChangePopup)"
            class="valueChangePopup"
            :class="{
              'invert-content-order': valueChangeOsd.invertContentOrder,
              hasValueChangeLevel: valueChangeOsd.level !== null
            }"
          >
            <span
              v-if="valueChangeOsd.icons.length > 0"
              :key="valueChangeIconsKey"
              class="valueChangeIcons"
            >
              <template
                v-for="icon in valueChangeOsd.icons"
                :key="typeof icon === 'string' ? icon : icon.path"
              >
                <svg
                  v-if="typeof icon === 'object'"
                  class="valueChangeCustomIcon"
                  :viewBox="icon.viewBox"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path :d="icon.path" />
                </svg>
                <ft-icon
                  v-else
                  :icon="['fas', icon]"
                />
              </template>
            </span>
            <span
              v-if="valueChangeOsd.level !== null"
              class="valueChangeLevel"
              :style="{ '--value-change-level': valueChangeOsd.level }"
              aria-hidden="true"
            >
              <span class="valueChangeLevelActive" />
              <span class="valueChangeLevelTrack" />
            </span>
            <span class="valueChangeText">{{ valueChangeOsd.text }}</span>
          </div>
        </Transition>
      </LiveRegion>
      <div
        v-if="showOfflineMessage"
        class="offlineWrapper"
      >
        <ft-icon
          class="offlineIcon"
          :icon="['fas', 'wifi-slash']"
          aria-hidden="true"
        />
        <p class="offlineMessage">
          <span class="offlineMessageTitle">
            {{ $t('Video.Player.You appear to be offline') }}
          </span>
          <span class="offlineMessageSubtitle">
            {{ $t('Video.Player.Playback will resume automatically when your connection comes back') }}
          </span>
        </p>
      </div>
      <Transition
        name="fade"
        @enter="finishTransition"
        @leave="finishTransition"
      >
        <div
          v-if="showCountdownOverlay"
          ref="countdownOverlay"
          class="countdownOverlay"
          role="status"
          aria-live="polite"
        >
          <div class="countdownProgress">
            <svg
              class="countdownRing"
              viewBox="0 0 92 92"
              aria-hidden="true"
            >
              <circle
                class="countdownRingTrack"
                cx="46"
                cy="46"
                :r="38"
                fill="none"
              />
              <circle
                class="countdownRingProgress"
                cx="46"
                cy="46"
                :r="38"
                fill="none"
                :stroke-dasharray="countdownRingCircumference"
              />
            </svg>
            <!-- The overlay's label announces whole seconds instead. -->
            <span
              class="countdownTime"
              aria-hidden="true"
            >
              <LiveText :text="() => countdownTimeLabel" />
            </span>
          </div>
        </div>
      </Transition>
      <div
        v-if="upNextPromptVisible || (sponsorBlockShowSkippedToast && (promptSponsorBlockSegments.length > 0 || skippedSponsorBlockSegments.length > 0))"
        ref="sponsorBlockNoticesElement"
        class="skippedSegmentsWrapper shaka-no-propagation"
        @pointerdown.stop
        @touchstart.stop
        @touchmove.stop
        @touchend.stop
        @mousemove.stop
        @focusin.stop
        @click.stop
      >
        <template v-if="sponsorBlockShowSkippedToast">
          <div
            v-for="{ uuid, translatedCategory, color } in promptSponsorBlockSegments"
            :key="uuid"
            class="skippedSegment"
          >
            <div class="skippedSegmentHeader">
              <div class="skippedSegmentTitle">
                <ft-icon
                  class="skippedSegmentShield"
                  :icon="['fas', 'shield-halved']"
                  :style="{ color }"
                />
                <span class="skippedSegmentText">
                  {{ getSponsorBlockPromptLabel(translatedCategory, uuid) }}
                </span>
              </div>
              <div class="skippedSegmentHeaderActions">
                <span class="skippedSegmentTimer">
                  <LiveText :text="() => getSponsorBlockPromptTimeLabel(uuid)" />
                </span>
                <button
                  class="closeSkippedSegmentButton"
                  :title="$t('Close')"
                  @click.stop.prevent="dismissPromptSponsorBlockSegment(uuid)"
                >
                  <ft-icon :icon="['fas', 'xmark']" />
                </button>
              </div>
            </div>
            <div class="skippedSegmentActions">
              <button
                class="unskipButton"
                :title="getSponsorBlockPromptActionLabel(uuid)"
                @click.stop.prevent="skipPromptSponsorBlockSegment(uuid)"
              >
                <ft-icon
                  :icon="getSponsorBlockActionIcon('prompt', uuid)"
                  aria-hidden="true"
                />
                {{ getSponsorBlockPromptActionLabel(uuid) }}
              </button>
            </div>
          </div>
          <div
            v-for="{ uuid, translatedCategory, colors, unskipped, isHighlight } in skippedSponsorBlockSegments"
            :key="uuid"
            class="skippedSegment"
            :class="{ editing: sponsorBlockToastEditingUuid === uuid }"
            @click.stop
            @mouseenter="pauseSponsorBlockToastCountdown(uuid)"
            @mouseleave="resumeSponsorBlockToastCountdown(uuid)"
            @focusin="pauseSponsorBlockToastCountdown(uuid)"
            @focusout="resumeSponsorBlockToastCountdown(uuid)"
          >
            <div class="skippedSegmentHeader">
              <div class="skippedSegmentTitle">
                <span class="skippedSegmentShields">
                  <ft-icon
                    v-for="(color, index) in colors"
                    :key="index"
                    class="skippedSegmentShield"
                    :icon="['fas', 'shield-halved']"
                    :style="{ color }"
                  />
                </span>
                <span class="skippedSegmentText">
                  {{ getSponsorBlockToastLabel(uuid, translatedCategory, isHighlight) }}
                </span>
              </div>
              <div class="skippedSegmentHeaderActions">
                <span class="skippedSegmentTimer">
                  <ft-icon
                    v-if="isSponsorBlockToastCountdownPaused(uuid)"
                    :icon="['fas', 'pause']"
                  />
                  <LiveText
                    v-else
                    :text="() => getSponsorBlockToastTimeLabel(uuid)"
                  />
                </span>
                <button
                  v-if="sponsorBlockEnableSubmission"
                  class="editSkippedSegmentButton"
                  :title="$t('Edit')"
                  :aria-expanded="sponsorBlockToastEditingUuid === uuid"
                  :disabled="sponsorBlockVotePending !== null"
                  @click.stop.prevent="toggleSponsorBlockToastEditing(uuid)"
                >
                  <ft-icon :icon="['fas', 'pencil']" />
                </button>
                <button
                  class="closeSkippedSegmentButton"
                  :title="$t('Close')"
                  @click.stop.prevent="removeSponsorBlockToast(uuid)"
                >
                  <ft-icon :icon="['fas', 'xmark']" />
                </button>
              </div>
            </div>
            <div
              v-if="sponsorBlockToastEditingSegment?.uuid === uuid"
              v-overlay-scrollbars
              class="sponsorBlockToastEditor"
            >
              <SponsorBlockSegmentEditor
                :segment="sponsorBlockToastEditingSegment"
                :pending="sponsorBlockVotePending !== null"
                center-wrapped-cancel
                @category-vote="changeSponsorBlockInfoSegmentCategory"
                @copy-and-downvote="copyAndDownvoteSponsorBlockInfoSegment"
                @resize="clampSponsorBlockToastEditorScroll"
              />
            </div>
            <div
              v-else
              class="skippedSegmentActions"
            >
              <button
                v-if="unskipped"
                class="unskipButton"
                :title="getSponsorBlockToastActionLabel(true, uuid)"
                @click.stop.prevent="redoSkipSponsorBlockSegment(uuid)"
              >
                <ft-icon
                  :icon="getSponsorBlockActionIcon('unskipped', uuid)"
                  aria-hidden="true"
                />
                {{ getSponsorBlockToastActionLabel(true, uuid) }}
              </button>
              <button
                v-else
                class="unskipButton"
                :title="getSponsorBlockToastActionLabel(false, uuid)"
                @click.stop.prevent="unskipSponsorBlockSegment(uuid)"
              >
                <ft-icon
                  :icon="getSponsorBlockActionIcon('skipped', uuid)"
                  aria-hidden="true"
                />
                {{ getSponsorBlockToastActionLabel(false, uuid) }}
              </button>
            </div>
          </div>
        </template>
        <div
          v-if="upNextPromptVisible"
          class="skippedSegment upNextPrompt"
          role="group"
          :aria-label="$t('Up Next')"
        >
          <div class="skippedSegmentHeader">
            <div class="skippedSegmentTitle">
              <ft-icon
                class="skippedSegmentShield"
                :icon="['fas', 'forward-step']"
                aria-hidden="true"
              />
              <span class="skippedSegmentText">
                {{ $t('Up Next') }}
              </span>
            </div>
            <div class="skippedSegmentHeaderActions">
              <button
                class="closeSkippedSegmentButton"
                :title="$t('Close')"
                @click.stop.prevent="dismissUpNextPrompt"
              >
                <ft-icon :icon="['fas', 'xmark']" />
              </button>
            </div>
          </div>
          <div
            class="upNextPromptTitle"
            dir="auto"
          >
            {{ upNextPromptTitle }}
          </div>
          <div class="skippedSegmentActions">
            <!-- Hiding the card first keeps a second click from skipping another queued video. -->
            <button
              class="unskipButton"
              @click.stop.prevent="dismissUpNextPrompt(); $emit('up-next-play')"
            >
              <ft-icon
                :icon="['fas', 'play']"
                aria-hidden="true"
              />
              {{ $t('Video.Player.Play now') }}
            </button>
          </div>
        </div>
      </div>
      <div
        v-if="sponsorBlockSubmissionMenuOpen"
        class="sponsorBlockSubmissionWrapper"
      >
        <div class="sponsorBlockSubmissionMenu">
          <div class="sponsorBlockSubmissionHeader">
            <div class="sponsorBlockSubmissionTitle">
              <ft-icon
                class="sponsorBlockSubmissionShield"
                :icon="['fas', 'shield-halved']"
              />
              <span>{{ $t('Video.Player.SponsorBlock.SubmitSegment') }}</span>
            </div>
            <button
              class="sponsorBlockSubmissionClose"
              :title="$t('Close')"
              @click="closeSponsorBlockSubmissionMenu"
            >
              <ft-icon :icon="['fas', 'xmark']" />
            </button>
          </div>
          <p
            v-if="sponsorBlockSubmissionError !== ''"
            class="sponsorBlockSubmissionError"
          >
            {{ sponsorBlockSubmissionError }}
          </p>
          <div
            v-overlay-scrollbars
            class="sponsorBlockSubmissionSegments"
          >
            <div
              v-for="segment in sponsorBlockDraftSegments"
              :key="segment.id"
              class="sponsorBlockDraftSegment"
            >
              <div
                class="sponsorBlockDraftTimes"
                :class="{
                  editing: isSponsorBlockDraftEditing(segment.id),
                  viewing: !isSponsorBlockDraftEditing(segment.id)
                }"
              >
                <span
                  v-if="isSponsorBlockFullVideoSegment(segment)"
                  class="sponsorBlockDraftTimeText"
                >
                  {{ $t('Video.Player.SponsorBlock.FullVideo') }}
                </span>
                <template v-else-if="isSponsorBlockDraftEditing(segment.id)">
                  <button
                    class="sponsorBlockDraftTimeAction"
                    @click="setSponsorBlockDraftTime(segment.id, 'startTime', 0)"
                  >
                    {{ $t('Video.Player.SponsorBlock.StartAction') }}
                  </button>
                  <button
                    class="sponsorBlockDraftTimeAction"
                    @click="setSponsorBlockDraftTime(segment.id, 'startTime', video?.currentTime ?? 0)"
                  >
                    {{ $t('Video.Player.SponsorBlock.NowAction') }}
                  </button>
                  <!-- eslint-disable @intlify/vue-i18n/no-raw-text -- Timestamp examples are language independent. -->
                  <input
                    class="sponsorBlockDraftTimeInput"
                    placeholder="0:00.000"
                    :value="sponsorBlockDraftEditValues[segment.id]?.startTime ?? ''"
                    :aria-label="$t('Video.Player.SponsorBlock.StartTimeLabel')"
                    @input="updateSponsorBlockDraftEditField(segment.id, 'startTime', $event.target.value)"
                  >
                  <!-- eslint-enable @intlify/vue-i18n/no-raw-text -->
                </template>
                <span
                  v-else
                  class="sponsorBlockDraftTimeText"
                >
                  {{ sponsorBlockDraftEditValues[segment.id]?.startTime ?? '' }}
                </span>
                <span
                  v-if="!isSponsorBlockPointSegment(segment) && !isSponsorBlockFullVideoSegment(segment)"
                  class="sponsorBlockDraftTimeDivider"
                >{{ $t('Video.Player.SponsorBlock.TimeDivider') }}</span>
                <template v-if="isSponsorBlockDraftEditing(segment.id) && !isSponsorBlockPointSegment(segment) && !isSponsorBlockFullVideoSegment(segment)">
                  <!-- eslint-disable @intlify/vue-i18n/no-raw-text -- Timestamp examples are language independent. -->
                  <input
                    class="sponsorBlockDraftTimeInput"
                    placeholder="0:30.000"
                    :value="sponsorBlockDraftEditValues[segment.id]?.endTime ?? ''"
                    :aria-label="$t('Video.Player.SponsorBlock.EndTimeLabel')"
                    @input="updateSponsorBlockDraftEditField(segment.id, 'endTime', $event.target.value)"
                  >
                  <!-- eslint-enable @intlify/vue-i18n/no-raw-text -->
                  <button
                    class="sponsorBlockDraftTimeAction"
                    @click="setSponsorBlockDraftTime(segment.id, 'endTime', video?.currentTime ?? 0)"
                  >
                    {{ $t('Video.Player.SponsorBlock.NowAction') }}
                  </button>
                  <button
                    class="sponsorBlockDraftTimeAction"
                    @click="setSponsorBlockDraftTime(segment.id, 'endTime', getSponsorBlockSubmissionVideoDuration())"
                  >
                    {{ $t('Video.Player.SponsorBlock.EndAction') }}
                  </button>
                </template>
                <span
                  v-else-if="!isSponsorBlockPointSegment(segment) && !isSponsorBlockFullVideoSegment(segment)"
                  class="sponsorBlockDraftTimeText"
                >
                  {{ sponsorBlockDraftEditValues[segment.id]?.endTime ?? '' }}
                </span>
              </div>
              <FtSelect
                class="sponsorBlockDraftCategory"
                variant="outlined"
                :placeholder="$t('Video.Player.SponsorBlock.CategoryLabel')"
                :value="sponsorBlockDraftEditValues[segment.id]?.category ?? segment.category"
                :select-names="sponsorBlockSubmissionCategoryNames"
                :select-values="sponsorBlockSubmissionCategories"
                :icon="['fas', 'list']"
                :show-icon="false"
                @change="updateSponsorBlockDraftCategory(segment.id, $event)"
              />
              <FtSelect
                v-if="!isSponsorBlockPointSegment(segment)"
                class="sponsorBlockDraftCategory"
                variant="outlined"
                :placeholder="$t('Video.Player.SponsorBlock.ActionTypeLabel')"
                :value="sponsorBlockDraftEditValues[segment.id]?.actionType ?? segment.actionType"
                :select-names="getSponsorBlockActionTypeSelectNames(sponsorBlockDraftEditValues[segment.id]?.category ?? segment.category)"
                :select-values="getSponsorBlockActionTypeSelectValues(sponsorBlockDraftEditValues[segment.id]?.category ?? segment.category)"
                :icon="['fas', 'forward']"
                :show-icon="false"
                @change="updateSponsorBlockDraftActionType(segment.id, $event)"
              />
              <div class="sponsorBlockDraftActions">
                <button
                  class="sponsorBlockDraftActionButton"
                  @click="deleteSponsorBlockDraft(segment.id)"
                >
                  <ft-icon
                    :icon="['fas', 'trash']"
                    aria-hidden="true"
                  />
                  {{ $t('Delete') }}
                </button>
                <button
                  v-if="!isSponsorBlockFullVideoSegment(segment)"
                  class="sponsorBlockDraftActionButton"
                  :disabled="segment.endTime == null && !isSponsorBlockPointSegment(segment)"
                  @click="previewSponsorBlockDraft(segment.id, 'preview')"
                >
                  <ft-icon
                    :icon="['fas', 'play']"
                    aria-hidden="true"
                  />
                  {{ $t('Video.Player.SponsorBlock.PreviewSegment') }}
                </button>
                <button
                  v-if="!isSponsorBlockFullVideoSegment(segment)"
                  class="sponsorBlockDraftActionButton"
                  @click="previewSponsorBlockDraft(segment.id, 'inspect')"
                >
                  <ft-icon
                    :icon="['fas', 'magnifying-glass']"
                    aria-hidden="true"
                  />
                  {{ $t('Video.Player.SponsorBlock.InspectSegment') }}
                </button>
                <button
                  v-if="!isSponsorBlockPointSegment(segment) && !isSponsorBlockFullVideoSegment(segment)"
                  class="sponsorBlockDraftActionButton"
                  :disabled="segment.endTime == null"
                  @click="previewSponsorBlockDraft(segment.id, 'end')"
                >
                  <ft-icon
                    :icon="['fas', 'forward-step']"
                    aria-hidden="true"
                  />
                  {{ $t('Video.Player.SponsorBlock.EndActionLabel') }}
                </button>
                <button
                  class="sponsorBlockDraftActionButton"
                  @click="toggleSponsorBlockDraftEditing(segment.id)"
                >
                  <ft-icon
                    :icon="['fas', isSponsorBlockDraftEditing(segment.id) ? 'check' : 'pencil']"
                    aria-hidden="true"
                  />
                  {{
                    isSponsorBlockDraftEditing(segment.id)
                      ? $t('Video.Player.SponsorBlock.SaveSegment')
                      : $t('Edit')
                  }}
                </button>
              </div>
            </div>
          </div>
          <div class="sponsorBlockSubmissionFooter">
            <button
              class="sponsorBlockSubmissionGuidelines"
              @click="openSponsorBlockGuidelines"
            >
              <ft-icon
                :icon="['fas', 'book-open']"
                aria-hidden="true"
              />
              {{ $t('Video.Player.SponsorBlock.Guidelines') }}
            </button>
            <button
              class="sponsorBlockSubmissionButton"
              :disabled="sponsorBlockSubmissionPending"
              @click="submitSponsorBlockDrafts"
            >
              <ft-icon
                :icon="['fas', 'share-nodes']"
                aria-hidden="true"
              />
              {{ $t('Video.Player.SponsorBlock.SubmitSegments') }}
            </button>
          </div>
        </div>
      </div>
      <Teleport
        to="#cross-tab-mini-player-layer"
        :disabled="!scrollMiniPlayerDragStyle && !scrollMiniPlayerAnimating"
      >
        <div
          v-if="mobileMiniBar && !scrollMiniPlayerDismissed &&
            (scrollMiniPlayerActive || scrollMiniPlayerDragStyle || scrollMiniPlayerAnimating)"
          ref="mobileMiniBarOverlay"
          class="mobileMiniBarOverlay"
          data-focus-group
          :class="{
            mobileMiniBarMorphOverlay: scrollMiniPlayerDragStyle || scrollMiniPlayerAnimating,
            mobileMiniBarDismissible: mobileMiniBarCanDismiss,
            mobileMiniBarSingleRow,
            mobileMiniBarUntitled: !phoneMiniPlayerControls.includes('title'),
            mobileMiniBarRestoring: scrollMiniPlayerDragStyle
              ? scrollMiniPlayerActive
              : scrollMiniPlayerAnimating && !scrollMiniPlayerActive
          }"
          :style="[mobileMiniBarOverlayStyle, { '--mobile-mini-buttons': phoneMiniPlayerButtons.length }]"
        >
          <div
            class="mobileMiniBarProgress"
          >
            <!-- renderMiniPlayerProgress writes the progress, so playback does not re-render the player -->
            <div
              ref="mobileMiniBarProgressFill"
              aria-hidden="true"
            />
            <input
              v-if="scrollMiniPlayerActive"
              ref="mobileMiniBarSeekInput"
              class="mobileMiniBarSeek"
              :class="{ mobileMiniBarSeeking }"
              type="range"
              min="0"
              max="100"
              step="0.1"
              :disabled="mobileMiniBarSeekDisabled"
              :aria-label="mobileMiniBarSeekLabel"
              @input="handleMobileMiniBarSeekInput"
              @pointerdown.stop="startMobileMiniBarSeek"
              @pointerup="mobileMiniBarSeeking = false"
              @pointercancel="mobileMiniBarSeeking = false"
              @lostpointercapture="mobileMiniBarSeeking = false"
              @blur="mobileMiniBarSeeking = false"
              @keydown="stopKeyExceptRemoteNavigation"
              @click.stop
            >
          </div>
          <button
            v-if="scrollMiniPlayerActive"
            type="button"
            class="mobileMiniBarReturn"
            :disabled="mobileMiniBarControlsDisabled"
            :aria-label="scrollMiniPlayerDetached
              ? $t('Video.Player.Scroll Mini Player.Return to Video Tab')
              : $t('Video.Player.Scroll Mini Player.Back to Top')"
            @click.stop.prevent="scrollMiniScrollToTop"
          />
          <div
            v-if="phoneMiniPlayerControls.includes('title')"
            class="mobileMiniBarDetails"
          >
            <span
              class="mobileMiniBarTitle"
              dir="auto"
            >{{ title }}</span>
            <span class="mobileMiniBarUploader">
              <span dir="auto">{{ channelName }}</span>
            </span>
          </div>
          <button
            v-if="mobileMiniBarCanDismiss"
            type="button"
            class="mobileMiniBarDismiss"
            :disabled="mobileMiniBarControlsDisabled"
            :aria-label="$t('Video.Player.Scroll Mini Player.Hide')"
            @click.stop.prevent="dismissMobileMiniPlayer"
          >
            <ft-icon
              :icon="['fas', 'xmark']"
              aria-hidden="true"
            />
          </button>
          <div
            class="mobileMiniBarPlayback"
            @pointerdown.stop
            @keydown="stopKeyExceptRemoteNavigation"
          >
            <template
              v-for="control in phoneMiniPlayerButtons"
              :key="control"
            >
              <button
                v-if="control === 'playPause'"
                type="button"
                class="mobileMiniBarPlayPause"
                :disabled="mobileMiniBarControlsDisabled"
                :aria-label="playbackEnded ? replayLabel : scrollMiniIsPaused ? $t('Video.Player.Scroll Mini Player.Play') : $t('Video.Player.Scroll Mini Player.Pause')"
                @click.stop.prevent="scrollMiniTogglePlayPause"
              >
                <ft-icon
                  :icon="['fas', playbackEnded ? 'replay' : scrollMiniIsPaused ? 'play' : 'pause']"
                  aria-hidden="true"
                />
              </button>
              <button
                v-else
                type="button"
                :class="`mobileMiniBar-${control}`"
                :disabled="MINI_PLAYER_SEEK_BUTTONS.has(control) ? mobileMiniBarSeekDisabled : mobileMiniBarControlsDisabled"
                :aria-label="getMiniPlayerButtonLabel(control)"
                @click.stop.prevent="runMiniPlayerButton(control)"
              >
                <ft-icon
                  :icon="MINI_PLAYER_BUTTONS[control].icon"
                  aria-hidden="true"
                />
              </button>
            </template>
          </div>
        </div>
      </Teleport>
      <!-- Tracks where mouse double-clicks start; the controls inside handle the keyboard. -->
      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
      <div
        v-if="scrollMiniPlayerActive"
        class="scrollMiniPlayerControls"
        data-focus-group
        @click.capture="trackScrollMiniClick"
        @dblclick="handleScrollMiniDoubleClick"
      >
        <button
          type="button"
          class="scrollMiniPointerLayer"
          :aria-label="scrollMiniPlayerStashed ? $t('Video.Player.Scroll Mini Player.Back to Top') : undefined"
          :tabindex="scrollMiniPlayerStashed ? 0 : -1"
          @pointerdown.stop.prevent="revealScrollMiniPlayerControls"
          @click.stop.prevent="revealScrollMiniPlayerControls"
          @keydown.enter.space.stop.prevent="revealScrollMiniPlayerControls"
          @pointermove="handleScrollMiniControlsPointerMove"
          @wheel.passive="suppressScrollMiniPlayPausePointerReveal"
        />
        <button
          v-if="!scrollMiniPlayerStashed"
          type="button"
          :tabindex="scrollMiniPlayerDetached ? 0 : -1"
          class="scrollMiniScrollTop"
          :class="{ 'scrollMiniScrollTop-detached': scrollMiniPlayerDetached, isHidden: !scrollMiniPlayPauseVisible }"
          :title="scrollMiniPlayerDetached
            ? $t('Video.Player.Scroll Mini Player.Return to Video Tab')
            : $t('Video.Player.Scroll Mini Player.Back to Top')"
          @click.stop.prevent="scrollMiniScrollToTop"
          @mouseenter="handleScrollMiniPlayPauseMouseEnter"
          @focusin="handleScrollMiniPlayPauseMouseEnter"
          @mousedown.stop.prevent
        >
          <ft-icon
            :icon="scrollMiniPlayerDetached
              ? ['fac', 'back-to-tab']
              : ['fas', 'angle-up']"
          />
        </button>
        <button
          v-if="scrollMiniPlayerDetached && !scrollMiniPlayerStashed"
          type="button"
          class="scrollMiniDismiss"
          :class="{ isHidden: !scrollMiniPlayPauseVisible }"
          :title="$t('Video.Player.Scroll Mini Player.Hide')"
          :aria-label="$t('Video.Player.Scroll Mini Player.Hide')"
          @click.stop.prevent="dismissCrossTabMiniPlayer"
          @mouseenter="handleScrollMiniPlayPauseMouseEnter"
          @focusin="handleScrollMiniPlayPauseMouseEnter"
          @mousedown.stop.prevent
        >
          <ft-icon :icon="['fas', 'xmark']" />
        </button>
        <span
          v-if="!scrollMiniPlayerStashed && floatingMiniPlayerControls.includes('title')"
          class="scrollMiniTitle"
          :class="{ isHidden: !scrollMiniPlayPauseVisible }"
          dir="auto"
        >{{ title }}</span>
        <div
          v-if="!scrollMiniPlayerStashed"
          class="scrollMiniButtonRow"
        >
          <!-- Play/pause stays centered, with the buttons before and after it beside it. -->
          <div
            v-for="group in floatingMiniPlayerButtonGroups"
            :key="group.id"
            class="scrollMiniButtons"
            :class="`scrollMiniButtons-${group.id}`"
          >
            <div
              v-if="group.id === 'start' && floatingMiniPlayerControls.includes('volume')"
              class="scrollMiniVolumeSlot"
            >
              <!-- The volume updates without rendering the player again. -->
              <LiveRegion>
                <div
                  class="scrollMiniVolume"
                  :class="{ isExpanded: scrollMiniVolumeExpanded, isHidden: !scrollMiniPlayPauseVisible }"
                  @mouseenter="handleScrollMiniVolumeMouseEnter"
                  @mouseleave="handleScrollMiniVolumeMouseLeave"
                  @focusin="handleScrollMiniVolumeMouseEnter"
                  @focusout="handleScrollMiniVolumeMouseLeave"
                >
                  <button
                    type="button"
                    :tabindex="scrollMiniPlayerDetached ? 0 : -1"
                    class="scrollMiniVolumeIcon"
                    :title="$t('KeyboardShortcutPrompt.Mute')"
                    :aria-label="$t('KeyboardShortcutPrompt.Mute')"
                    :aria-pressed="scrollMiniVolume === 0 ? 'true' : 'false'"
                    @click.stop.prevent="isScrollMiniVideoDoubleClick($event) || toggleScrollMiniMuted()"
                    @pointerdown.stop
                    @mousedown.stop.prevent
                  >
                    <ft-icon
                      :icon="scrollMiniVolumeIcon"
                      aria-hidden="true"
                    />
                  </button>
                  <div
                    :ref="setScrollMiniVolumeTrack"
                    class="shaka-range-container scrollMiniVolumeTrack"
                  >
                    <input
                      type="range"
                      :tabindex="scrollMiniPlayerDetached ? 0 : -1"
                      class="shaka-range-element scrollMiniVolumeBar"
                      min="0"
                      max="100"
                      step="any"
                      :value="scrollMiniVolumePercent"
                      :aria-label="$t('Settings.Channel Settings.Volume')"
                      @input.stop="updateScrollMiniVolume"
                      @pointerdown.stop="handleScrollMiniVolumePointerDown"
                    >
                  </div>
                </div>
              </LiveRegion>
            </div>
            <template
              v-for="control in group.controls"
              :key="control"
            >
              <button
                v-if="control === 'playPause'"
                type="button"
                :tabindex="scrollMiniPlayerDetached ? 0 : -1"
                class="scrollMiniPlayPause"
                :class="{ isHidden: !scrollMiniPlayPauseVisible, isPaused: scrollMiniIsPaused || playbackEnded }"
                :title="playbackEnded ? replayLabel : scrollMiniIsPaused ? $t('Video.Player.Scroll Mini Player.Play') : $t('Video.Player.Scroll Mini Player.Pause')"
                @click.stop.prevent="scrollMiniTogglePlayPause"
                @mouseenter="handleScrollMiniPlayPauseMouseEnter"
                @focusin="handleScrollMiniPlayPauseMouseEnter"
                @pointerdown.stop
                @mousedown.stop.prevent
              >
                <ft-icon
                  :icon="['fas', playbackEnded ? 'replay' : scrollMiniIsPaused ? 'play' : 'pause']"
                  aria-hidden="true"
                />
              </button>
              <button
                v-else
                type="button"
                :tabindex="scrollMiniPlayerDetached ? 0 : -1"
                class="scrollMiniSkip"
                :class="[`scrollMiniSkip-${control}`, { isHidden: !scrollMiniPlayPauseVisible }]"
                :disabled="MINI_PLAYER_SEEK_BUTTONS.has(control) && mobileMiniBarSeekDisabled"
                :title="getMiniPlayerButtonLabel(control)"
                :aria-label="getMiniPlayerButtonLabel(control)"
                @click.stop.prevent="isScrollMiniVideoDoubleClick($event) || runMiniPlayerButton(control)"
                @mouseenter="handleScrollMiniPlayPauseMouseEnter"
                @focusin="handleScrollMiniPlayPauseMouseEnter"
                @pointerdown.stop
                @mousedown.stop.prevent
              >
                <ft-icon
                  :icon="MINI_PLAYER_BUTTONS[control].icon"
                  aria-hidden="true"
                />
              </button>
            </template>
          </div>
        </div>
        <div
          v-if="!scrollMiniPlayerStashed && !mobileMiniBar"
          class="scrollMiniProgress"
        >
          <div
            ref="scrollMiniProgressFill"
            class="scrollMiniProgressFill"
            aria-hidden="true"
          />
          <input
            ref="scrollMiniSeekInput"
            class="scrollMiniSeek"
            :class="{ scrollMiniSeeking: mobileMiniBarSeeking }"
            type="range"
            min="0"
            max="100"
            step="0.1"
            :tabindex="scrollMiniPlayerDetached ? 0 : -1"
            :disabled="mobileMiniBarSeekDisabled"
            :aria-label="mobileMiniBarSeekLabel"
            @input="handleMobileMiniBarSeekInput"
            @pointerdown.stop="startMobileMiniBarSeek"
            @pointerup="mobileMiniBarSeeking = false"
            @pointercancel="mobileMiniBarSeeking = false"
            @lostpointercapture="mobileMiniBarSeeking = false"
            @blur="mobileMiniBarSeeking = false"
            @keydown.left.right.up.down.home.end.page-up.page-down.stop
            @click.stop
          >
        </div>
        <div
          v-if="!scrollMiniPlayerStashed"
          class="scrollMiniDragHandle"
          :class="{
            isHidden: !scrollMiniPlayPauseVisible,
            'scrollMiniDragHandle-onLightBg': scrollMiniDragHandleOnLightBg
          }"
          :title="$t('Video.Player.Scroll Mini Player.Drag Handle')"
          @pointerdown.stop="handleScrollMiniDragPointerDown"
          @mousedown.stop.prevent
        />
        <div
          v-if="!scrollMiniPlayerStashed"
          class="scrollMiniResizeHandle"
          :class="[
            `scrollMiniResizeHandle-${scrollMiniResizeCorner}`,
            {
              isHidden: !scrollMiniPlayPauseVisible,
              'scrollMiniResizeHandle-onLightBg': scrollMiniResizeHandleOnLightBg
            }
          ]"
          @pointerdown.stop="handleScrollMiniResizePointerDown"
          @mousedown.stop.prevent
        />
      </div>
      <!-- The lock handles its presses before any element sees them. -->
      <button
        v-if="touchControlsLocked"
        ref="touchControlsUnlockButton"
        type="button"
        class="touchControlsUnlockButton"
        :class="{ shown: touchControlsUnlockButtonShown, holding: touchControlsUnlockHolding }"
        :style="{ '--unlock-hold-duration': `${HOLD_TO_UNLOCK_MS}ms` }"
      >
        <FtIcon
          :icon="['fas', 'lock']"
          aria-hidden="true"
        />
        {{ $t('Video.Player.Lock Controls.Hold to Unlock') }}
      </button>
    </div>
    </Teleport>
    <!-- eslint-enable vue/html-indent -->
    <section
      v-if="repeatStats.active && !shortsPlayer && !hideRepeatStats && !fullWindowEnabled && !isFullscreen &&
        !scrollMiniPlayerDetached"
      class="repeatStats"
      :class="{ scrollMiniHidden: scrollMiniPlayerActive }"
      :aria-label="$t('Video.Player.Repeat Stats.Repeat Stats')"
    >
      <span class="repeatStatsMode">
        <ft-icon
          :icon="['fas', 'retweet']"
          aria-hidden="true"
        />
        {{ repeatStatsRange ? $t('Video.Player.A-B Repeat.A-B Repeat') : $t('Video.Player.Repeat Stats.Looping') }}
        <bdi v-if="repeatStatsRange">{{ repeatStatsRange }}</bdi>
      </span>
      <dl class="repeatStatsValues">
        <div>
          <dt>{{ $t('Video.Player.Repeat Stats.Repeats', {}, repeatStats.repeats) }}</dt>
          <dd class="repeatStatsCount">
            {{ repeatStats.repeats.toLocaleString($i18n.locale) }}
          </dd>
        </div>
        <div>
          <dt>{{ $t('Video.Player.Repeat Stats.Time Spent') }}</dt>
          <dd class="repeatStatsTime">
            <RepeatStatsTime />
          </dd>
        </div>
      </dl>
    </section>
    <FtTimestampNotePrompt
      v-if="timestampNote !== null"
      :seconds="timestampNote.seconds"
      :busy="savingTimestampNote"
      @save="saveTimestampNote"
      @close="closeTimestampNote"
    />
  </div>
</template>

<script setup>
import { getMiniPlayerButtons, MINI_PLAYER_BUTTON_DEFINITIONS } from '../../helpers/miniPlayerControls'
import { isComposingKey } from '../../helpers/imeComposition'
import { setupPhoneOptionsMenu } from '../../helpers/player/phoneOptionsMenu'
import { CONTROL_BAR_MENUS, setupSubmenuScrolling } from '../../helpers/player/submenuScrolling'
import { setupMenuTransitions } from '../../helpers/player/menuTransitions'
import { mirrorControlStates } from '../../helpers/player/controlStateAttributes'
import { isEnteringIosPictureInPicture } from '../../helpers/player/iosAutoPictureInPicture'
import { keepControlsShown } from '../../helpers/player/keepControlsShown'
import { setupCaptionCueLayout } from '../../helpers/player/captionCueLayout'
import { chooseAndroidDirectory } from '../../helpers/androidStorage'
import { isAppHidden, getAndroidAppActive, waitForAndroidAppState } from '../../helpers/appVisibility.js'
import { normalizeHoldPlaybackRateMultiplier } from '../../helpers/holdPlaybackRate.js'
import { playbackScreenWake } from '../../helpers/playbackScreenWake'
import { createRepeatStatsTracker } from '../../helpers/player/repeatStats'
import { getChapterNavigationTarget } from '../../helpers/player/chapterNavigation'
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onBeforeUpdate, onDeactivated, onMounted, onUnmounted, onUpdated, reactive, ref, shallowRef, toRef, useId, useTemplateRef, watch } from 'vue'
import FtPaidPromotionBadge from '../FtPaidPromotionBadge/FtPaidPromotionBadge.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import { useThumbnailPlayback } from '../../composables/useThumbnailPlayback'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import SponsorBlockSegmentEditor from '../WatchVideoSponsorBlock/SponsorBlockSegmentEditor.vue'
import shaka from 'shaka-player'
import { getCodecPrefixes, getVideoCodecPreferences, preferredVideoDecodingAttributes } from '../../helpers/player/videoCodecPreference'
import { AutoQualityAbrManager, supportsSmoothCodecSwitching } from '../../helpers/player/AutoQualityAbrManager'
import { chooseStartVariant, loadBandwidthEstimate, saveBandwidthEstimate } from '../../helpers/player/startQuality'
import { getDashDecodingConfigs, installDecodingInfoCache, prewarmDecodingInfo } from '../../helpers/player/decodingInfoCache'
import { voidWebmProjection } from '../../helpers/player/webmProjection'
import { renameYouTubeFmp4HlsSegments } from '../../helpers/player/youtubeHlsSegments'
import { registerPluginOnce } from '../../helpers/capacitorPlugins'
import { bindAndroidMediaErrors } from '../../helpers/player/androidMediaErrors'
import { getUndecodablePacketSkip, isRejectedPacketError } from '../../helpers/player/undecodablePackets'
import { androidRotationFullscreenHandoffs, bindAndroidFullscreen } from '../../helpers/player/androidFullscreen'
import { bindIosFullscreen } from '../../helpers/player/iosFullscreen'
import { bindMacFullscreen } from '../../helpers/player/macFullscreen'
import { bindIosNativeCaptions } from '../../helpers/player/iosNativeCaptions'
import { bindNativeCaptionTiming } from '../../helpers/player/nativeCaptionTiming'
import { createIOSMediaTransport, getIOSMediaElementUrl } from '../../helpers/player/iosMediaTransport'
import { createCachedMediaTransport } from '../../helpers/player/mediaPrefixCache'
import { registerIOSMedia } from '../../helpers/ytDlp'
import { retainIosMediaSources } from '../../helpers/player/dlnaCast'
import { retryWaitingRequests, withoutNetworkRecovery } from '../../helpers/networkRecovery'
import { holdForPlaybackStartup } from '../../helpers/playbackStartup'
import { useI18n } from 'vue-i18n'
import { createPopularityPath, isMostReplayed } from '../../helpers/player/videoPopularity'

import store from '../../store/index'
import { usesInvidiousInstance } from '../../../apiBackends'
import { getAvailableFullscreenActions } from '../../helpers/fullscreenActions'
import { DEFAULT_CONTROL_BAR_BUTTONS, getControlBarButtonDefinitions, getRemovedControlBarButtons } from '../../helpers/controlBarButtons'
import { getSubtitleRequestUrl } from '../../helpers/player/subtitleCookies'
import { enableTwitchTsVideoGap } from '../../helpers/player/twitchTsVideoGap'
import LightsOffOverlay from './LightsOffOverlay.vue'
import LiveRegion from './opentubex/LiveRegion'
import LiveText from './opentubex/LiveText'
import { BooleanSettingButton } from './player-components/BooleanSettingButton'
import { KeyboardShortcuts, PlayerIcons, ZOOM_IN_ICON_VIEWBOX } from '../../../constants'
import { useTabContext, useTabLifecycle } from '../../tabs/TabContext'
import { tabMediaCoordinator } from '../../tabs/TabMediaCoordinator'
import { AmbientModeButton } from './player-components/AmbientModeButton'
import {
  AbRepeatControl,
  setAbRepeatContext,
} from './player-components/AbRepeatControl'
import { AudioTrackSelection } from './player-components/AudioTrackSelection'
import {
  CAPTION_BACKGROUND_OPACITY_SLIDER,
  CAPTION_FONT_SIZE_SLIDER,
  CaptionStyleSlider,
} from './player-components/CaptionStyleSlider'
import { CaptionSelection } from './player-components/CaptionSelection'
import { CaptionStyleResetButton } from './player-components/CaptionStyleResetButton'
import { CaptionToggleButton, CLOSED_CAPTIONS_OUTLINED } from './player-components/CaptionToggleButton'
import { ChapterOverlayButton } from './player-components/ChapterOverlayButton'
import { CopyVideoUrlButton, setCopyVideoUrlContext } from './player-components/CopyVideoUrlButton'
import { FullWindowButton } from './player-components/FullWindowButton'
import { AndroidPictureInPictureButton } from './player-components/AndroidPictureInPictureButton'
import { PictureInPictureButton } from './player-components/PictureInPictureButton'
import { LegacyQualitySelection } from './player-components/LegacyQualitySelection'
import { QualitySelection } from './player-components/QualitySelection'
import { LoopButton, setLoopButtonContext } from './player-components/LoopButton'
import { MusicVisualizerButton } from './player-components/MusicVisualizerButton'
import { QuickPlaybackRateBar, setQuickPlaybackRateBarContext } from './player-components/QuickPlaybackRateBar'
import './player-components/SeekPreviewBar'
import { ScreenshotButton } from './player-components/ScreenshotButton'
import { TimestampNoteButton } from './player-components/TimestampNoteButton'
import { TimestampMarkerButton } from './player-components/TimestampMarkerButton'
import { SkipSilenceButton } from './player-components/SkipSilenceButton'
import { LevelSelection } from './player-components/LevelSelection'
import { ROTATION_LABELS, VideoRotationSelection } from './player-components/VideoRotationSelection'
import { VoiceOverTranslationButton } from './player-components/VoiceOverTranslationButton'
import { supportsVoiceOverTranslation } from '../../helpers/voiceOverTranslation'
import { createImagePreloader } from '../../helpers/videoThumbnail.js'
import { SleepTimer } from './player-components/SleepTimer'
import { SeekHistoryMenu } from './player-components/SeekHistoryMenu'
import { VideoInfoButton } from './player-components/VideoInfoButton'
import { LockControlsButton } from './player-components/LockControlsButton'
import { SponsorBlockCancelButton } from './player-components/SponsorBlockCancelButton'
import { SponsorBlockClearButton } from './player-components/SponsorBlockClearButton'
import { SponsorBlockEndButton } from './player-components/SponsorBlockEndButton'
import { SponsorBlockHighlightButton } from './player-components/SponsorBlockHighlightButton'
import { SponsorBlockOpenMenuButton } from './player-components/SponsorBlockOpenMenuButton'
import { SponsorBlockStartButton } from './player-components/SponsorBlockStartButton'
import { StatsButton } from './player-components/StatsButton'
import { TheatreModeButton } from './player-components/TheatreModeButton'
import { AutoplayToggle } from './player-components/AutoplayToggle'
import { SkipButton } from './player-components/SkipButton'
import { FtPlaybackAdjustedTime } from './player-components/FtPlaybackAdjustedTime'
import {
  deduplicateAudioTracks,
  findMostSimilarAudioBandwidth,
  getSponsorBlockSegments,
  hlsProxiedUrlReplacer,
  logShakaError,
  manifestPreprocessorTXml,
  PLAYER_LOCALE_MAPPINGS,
  SHAKA_CONTROL_KEYS_TO_SHORTCUTS,
  translateSponsorBlockCategory
} from '../../helpers/player/utils'
import { getPreferredCaption } from '../../../captionLanguages'
import { createLocalCaption, LOCAL_CAPTION_FILE_TYPES, normalizeLocalCaptionText } from '../../helpers/player/localCaptions'
import {
  addKeyboardShortcutToActionTitle,
  formatDurationAsTimestamp,
  getVideoThumbnailUrl,
  pickFileWithPicker,
  showToast,
  writeFileWithPicker,
  throttle,
  removeFromArrayIfExists,
  copyToClipboard,
  openInternalPath,
} from '../../helpers/utils'
import { createTimestampNote, findNearbyTimestampNote, getTimestampNoteGroupKey, normalizeTimestampNotes } from '../../helpers/timestampNotes'
import { isHexColor } from '../../helpers/colors'
import { applyAnimationSpeed, finishTransition, getAnimationSpeedMultiplier } from '../../helpers/animationSpeed'
import {
  addOverlayScrollbars,
  clampOverlayScrollTop,
  removeOverlayScrollbars,
  updateOverlayScrollbars,
} from '../../helpers/overlayScrollbars'
import { getFullscreenAspectRatio, isLandscapeLocked, lockCurrentOrientation, setFullscreenOrientation, setLandscapeOrientation, shouldRotateFullscreenToLandscape } from '../../helpers/capacitorUi'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'
import { isRendered as isElementRendered } from '../../helpers/rendered'
import { GAMEPAD_ACTION_EVENT, stopKeyExceptRemoteNavigation } from '../../helpers/gamepadNavigation'
import {
  enterAndroidPictureInPicture,
  observeAndroidDisplayRotation,
  observeAndroidDeviceRotation,
  coverAndroidFullscreenEntry,
  prepareAndroidFullscreenRotation,
  uncoverAndroidFullscreenEntry,
  getAndroidDisplayOrientation,
  setAndroidNavigationBarVisible,
  setAndroidStatusBarVisible,
  setAndroidTransientSystemBars,
  shouldShowAndroidStatusBar,
} from '../../helpers/androidUi'
import { appendTimestamp, getInvidiousVideoUrl, getYoutubeVideoShareUrl } from '../../helpers/share'
import { MANIFEST_TYPE_SABR } from '../../helpers/player/SabrManifestParser'
import { preferOriginalHlsAudio } from '../../helpers/player/hlsAudioTracks'
import { ignoreLoneHlsVideoDefaults } from '../../helpers/player/hlsVideoRenditions'
import { getDefaultAudioVariants } from '../../helpers/player/defaultAudioTrack'
import { getCachedPreferredVideoTitle, getPreferredVideoTitle, getReadableLanguagesFromSettings } from '../../helpers/original-text'
import { MUSIC_MEDIA_TYPE } from '../../helpers/player/musicMediaType'
import { resolveSegmentPrefetchLimit } from '../../helpers/player/segmentPrefetch'
import { getBufferingConfig } from '../../helpers/player/buffering'
import { getAutoQualityFallback, streamsSupportAutoQuality } from '../../helpers/player/autoQuality'
import { getMeteredAutoQualityMaxPixels, getMeteredConnection, limitQualityOnMeteredNetwork, networkMetered } from '../../helpers/player/meteredNetworkQuality'
import { setupSabrScheme } from '../../helpers/player/SabrSchemePlugin'
import { prepareGoogleVideoRequest } from '../../helpers/player/playbackRequestPolicy'
import {
  avoidUnreachableGoogleVideoHost,
  markGoogleVideoHostUnreachable,
  setGoogleVideoConnectionTimeout
} from '../../helpers/player/googleVideoFallback'
import { getRememberedPlayerVolume, setRememberedPlayerVolume } from '../../helpers/player/volume-storage'
import { createPauseWhenMutedController } from '../../helpers/player/pauseWhenMuted'
import { getDeviceMediaVolume, watchDeviceMediaVolumeMuted } from '../../helpers/androidMediaSession'
import { parseChannelPreferences, removeChannelPreference } from '../../helpers/channel-preferences'
import { findLegacyFormatForQuality } from '../../helpers/player/legacyFormats'
import { waitForYtDlpFormatAvailability } from '../../helpers/player/ytDlpFormatAvailability'
import { getDashQualityFromDimensions } from '../../helpers/player/videoQuality'
import { DEFAULT_VIDEO_ZOOM, formatVideoZoom, VIDEO_ZOOM_LEVELS, VIDEO_ZOOM_STEP } from '../../helpers/player/videoZoom'
import { getVideoRotationFit, turnVideoRotation } from '../../helpers/player/videoRotation'
import { DEFAULT_VOLUME_BOOST, sanitizeVolumeBoost, VOLUME_BOOST_LEVELS, VOLUME_BOOST_STEP } from '../../helpers/player/volumeBoost'
import { getActiveAudioLoudnessDb, getLoudnessNormalizationGain } from '../../helpers/player/loudnessNormalization'
import { shouldStartPaidPromotionTimer } from '../../helpers/player/paidPromotion'
import { updateSponsorBlockSeekBarState } from '../../helpers/player/sponsorBlockSeekBar'
import { formatAbRepeatTimestamp } from '../../helpers/player/abRepeat'
import {
  SEEK_HISTORY_MIN_JUMP_SECONDS,
  getSeekHistory,
  recordSeekHistoryJump,
  setSeekHistory,
  stepSeekHistoryBack,
  stepSeekHistoryForward,
} from '../../helpers/player/seekHistory'
import { matchesKeyboardShortcut } from '../../helpers/keyboardShortcuts'
import {
  CAPTION_FONT_FAMILIES,
  DEFAULT_CAPTION_SETTINGS,
  getCaptionPlayerVariables,
  getCaptionStyle,
  getSecondaryCaptionPosition,
  parseCaptionSettings,
} from '../../helpers/player/caption-settings'
import { AB_REPEAT_VALUE_CHANGE_ICON, useAbRepeat } from './opentubex/useAbRepeat'
import { useAdaptiveControlPanelLayout } from './opentubex/useAdaptiveControlPanelLayout'
import { useAmbientMode } from './opentubex/useAmbientMode'
import { createDockedPanelMemory, DOCKED_PANEL_CLOSE_ORDER, DOCKED_PANEL_RESTORE_ORDER } from './opentubex/dockedPanels'
import { NORMAL_PLAYBACK_RATE, normalizePlaybackRate, usePlaybackRate } from './opentubex/usePlaybackRate'
import { PLAYBACK_RATE_SLIDER_MIN, PLAYBACK_RATE_SLIDER_STEP, getPlaybackRatePresets } from '../../helpers/player/playbackRates'
import { useAutoPictureInPicture } from './opentubex/useAutoPictureInPicture'
import { FULLSCREEN_DOCK_HEADER_SELECTOR, useFullscreenDocks } from './opentubex/useFullscreenDocks'
import { createMobilePlayerAdjustments, SYSTEM_BRIGHTNESS } from '../../helpers/mobilePlayerAdjustments'
import {
  isCapacitorMobilePlayer,
  useMobileFullscreenGestures,
} from './opentubex/useMobileFullscreenGestures'
import { HOLD_TO_UNLOCK_MS, useTouchControlsLock } from './opentubex/useTouchControlsLock'
import { useMusicVisualizer } from './opentubex/useMusicVisualizer'
import { useScrollMiniPlayer } from './opentubex/useScrollMiniPlayer'
import { useSecondaryCaptions } from './opentubex/useSecondaryCaptions'
import { useTwitchLiveAds } from './opentubex/useTwitchLiveAds'
import { useTwitchLiveRewind } from './opentubex/useTwitchLiveRewind'
import { useSilenceSkipping } from './opentubex/useSilenceSkipping'
import { useSleepTimer } from './opentubex/useSleepTimer'
import {
  SPONSORBLOCK_CATEGORIES,
  SPONSORBLOCK_INFO_ACTION_TYPES,
  SPONSORBLOCK_INFO_CATEGORIES,
  SPONSORBLOCK_PLAYBACK_ACTION_TYPES,
  SPONSORBLOCK_SEGMENT_START_TOLERANCE_SECONDS,
  isBeforeSponsorBlockSegmentEnd,
  useSponsorBlockPlayback,
} from './opentubex/useSponsorBlockPlayback'
import { useUpNextPrompt } from './opentubex/useUpNextPrompt'
import { usePlayerAudioOutput } from './opentubex/usePlayerAudioOutput'
import { useVideoZoom } from './opentubex/useVideoZoom'
import { useVoiceOverTranslation } from './opentubex/useVoiceOverTranslation'
import FtVideoAnnotations from '../FtVideoAnnotations/FtVideoAnnotations.vue'
import FtShareButton from '../FtShareButton/FtShareButton.vue'
import FtTimestampNotePrompt from '../FtTimestampNotePrompt/FtTimestampNotePrompt.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtAddToPlaylistDropdown from '../FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'
import WatchVideoChapters from '../WatchVideoChapters/WatchVideoChapters.vue'
import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'
import { useRootClass } from '../../helpers/rootClasses'
import { getViewportWidth } from '../../helpers/viewport'
import { holdPageGesture } from '../../helpers/pageGestures'
import { encodeJxl } from '../../helpers/jxl-encoder'

const props = defineProps({
  format: {
    type: String,
    required: true
  },
  manifestSrc: {
    type: String,
    default: null
  },
  manifestMimeType: {
    type: String,
    required: true
  },
  twitchSubOnlyVod: {
    type: Boolean,
    default: false
  },
  /**
   * The recording of an ongoing Twitch broadcast, which seeking behind the live playlist switches to
   * @type {import('vue').PropType<{ manifestSrc: string, startedAt: number } | null>}
   */
  twitchLiveRecording: {
    type: Object,
    default: null
  },
  /** The channel of a Twitch livestream, whose ad-free playlists replace ad breaks */
  twitchLiveLogin: {
    type: String,
    default: null
  },
  /** The playlist with ads that plays if the ad-free `manifestSrc` of a Twitch livestream fails to load */
  twitchLiveFallbackSrc: {
    type: String,
    default: null
  },
  /**
   * Which engine provided the streams, as yt-dlp's manifests need a few
   * accommodations that must not change the behaviour for the built-in one.
   * @type {import('vue').PropType<'built-in' | 'yt-dlp'>}
   */
  playbackEngine: {
    type: String,
    default: 'built-in'
  },
  sabrData: {
    type: Object,
    default: null
  },
  legacyFormats: {
    type: Array,
    default: () => ([])
  },
  /** Whether the legacy formats only have audio, such as a podcast episode's MP3 file */
  audioOnly: {
    type: Boolean,
    default: false
  },
  playbackSourceKey: {
    type: Number,
    default: 0
  },
  offline: {
    type: Boolean,
    default: false
  },
  localFilePlayback: {
    type: Boolean,
    default: false
  },
  // The video has a local download, so it keeps its colors when grayscale spares downloads.
  downloaded: {
    type: Boolean,
    default: false
  },
  startTime: {
    type: Number,
    default: null
  },
  captions: {
    type: Array,
    default: () => ([])
  },
  captionTranslations: {
    type: Array,
    default: () => ([])
  },
  chapters: {
    type: Array,
    default: () => ([])
  },
  popularityMarkers: {
    type: Array,
    default: () => ([])
  },
  currentChapterIndex: {
    type: Number,
    default: 0
  },
  chaptersKind: {
    type: String,
    default: 'chapters'
  },
  chaptersSrc: {
    type: String,
    default: ''
  },
  storyboardSrc: {
    type: String,
    default: ''
  },
  annotations: {
    type: Array,
    default: () => []
  },
  endScreenRecommendations: {
    type: Array,
    default: () => []
  },
  hideAnnotations: {
    type: Boolean,
    default: false
  },
  videoId: {
    type: String,
    default: ''
  },
  externalUrl: {
    type: String,
    default: ''
  },
  playlistId: {
    type: String,
    default: ''
  },
  title: {
    type: String,
    default: ''
  },
  channelName: {
    type: String,
    default: ''
  },
  channelThumbnail: {
    type: String,
    default: ''
  },
  artist: {
    type: String,
    default: ''
  },
  musicMediaType: {
    type: String,
    default: MUSIC_MEDIA_TYPE.UNKNOWN,
    validator: value => Object.values(MUSIC_MEDIA_TYPE).includes(value)
  },
  thumbnail: {
    type: String,
    default: ''
  },
  shortsPlayer: {
    type: Boolean,
    default: false
  },
  shortsPhonePanels: {
    type: Boolean,
    default: false
  },
  shortsMetadataOpen: {
    type: Boolean,
    default: false
  },
  shortsAspectRatio: {
    type: Number,
    default: null
  },
  videoAspectRatio: {
    type: Number,
    default: null
  },
  theatrePossible: {
    type: Boolean,
    default: false
  },
  useTheatreMode: {
    type: Boolean,
    default: false
  },
  autoplayPossible: {
    type: Boolean,
    default: false
  },
  autoplayEnabled: {
    type: Boolean,
    default: false
  },
  autoplayRequested: {
    type: Boolean,
    default: false
  },
  autoplayCountdown: {
    type: Object,
    default: null
  },
  // The next video of the playlist or queue, offered while the end screen or the outro plays
  upNextVideo: {
    type: Object,
    default: null
  },
  // `{ currentTime, duration }` of media that ends on another timeline than the video's,
  // such as a video looping over a longer soundtrack. Pass an object whose
  // properties read reactive state, so that playback doesn't replace the prop.
  upNextTimeline: {
    type: Object,
    default: null
  },
  autoOpenChapters: {
    type: Boolean,
    default: false
  },
  sidebarChaptersOpen: {
    type: Boolean,
    default: false
  },
  watchingPlaylist: {
    type: Boolean,
    default: false
  },
  canSkipNext: {
    type: Boolean,
    default: false
  },
  canSkipPrevious: {
    type: Boolean,
    default: false
  },
  vrProjection: {
    type: String,
    default: null
  },
  loudnessDb: {
    type: Number,
    default: null
  },
  /** Overrides `loudnessDb` for the audio formats it lists, keyed by Shaka's `originalAudioId` */
  audioFormatLoudnessDb: {
    type: Object,
    default: () => ({})
  },
  startInFullscreen: {
    type: Boolean,
    default: false
  },
  startInFullwindow: {
    type: Boolean,
    default: false
  },
  startInPip: {
    type: Boolean,
    default: false
  },
  // The inline height of the mini player this player replaces, or 0.
  miniPlayerStartHeight: {
    type: Number,
    default: 0
  },
  autoPictureInPictureState: {
    type: Object,
    default: null
  },
  /** @type {import('vue').PropType<import('./opentubex/dockedPanels').DockedPanel[]>} */
  startWithDockedPanels: {
    type: Array,
    default: () => []
  },
  queueAvailable: { type: Boolean, default: false },
  recommendationsAvailable: { type: Boolean, default: false },
  downloadAvailable: { type: Boolean, default: false },
  channelId: {
    type: String,
    default: ''
  },
  playlistVideoData: {
    type: Object,
    default: null
  },
  published: {
    type: Number,
    default: 0
  },
  isLive: {
    type: Boolean,
    default: false
  },
  isLiveDvrEnabled: {
    type: Boolean,
    default: null
  },
  isUpcoming: {
    type: Boolean,
    default: false
  },
  transcriptOpen: {
    type: Boolean,
    default: false
  },
  // Whether the page can show a transcript of the captions, which it reads
  // only in some caption formats.
  transcriptAvailable: {
    type: Boolean,
    default: true
  },
  sponsorBlockInfoOpen: {
    type: Boolean,
    default: false
  },
  videoIsMusic: {
    type: Boolean,
    default: false
  },
  currentPlaybackRate: {
    type: Number,
    default: 1
  },
  currentVideoQuality: {
    type: String,
    default: null
  },
  delayLoadUntilUnix: {
    type: Number,
    default: 0
  },
  sponsorBlockAutoSkipDisabled: {
    type: Boolean,
    default: false
  },
  // A whitelisted channel also gets no skip prompts.
  sponsorBlockChannelWhitelisted: {
    type: Boolean,
    default: false
  },
  commentsAvailable: {
    type: Boolean,
    default: false
  },
  liveChatAvailable: {
    type: Boolean,
    default: false
  },
  quickBookmarkEnabled: {
    type: Boolean,
    default: false
  },
  quickBookmarked: {
    type: Boolean,
    default: false
  },
  quickBookmarkTitle: {
    type: String,
    default: ''
  },
  quickBookmarkIcon: {
    type: [Array, Object],
    default: () => ['far', 'bookmark']
  },
  paidPromotion: {
    type: Boolean,
    default: false
  },
  paidPromotionDurationMs: {
    type: Number,
    default: 10000
  },
  resumePlaybackAfterSabrReload: {
    type: Boolean,
    default: false
  },
  suppressAutoplayAfterSabrReload: {
    type: Boolean,
    default: false
  },
  sabrReloadState: {
    type: Object,
    default: null
  },
  streamRecoveryNotice: {
    type: String,
    default: null
  },
  /** The stream failed and waits for its server to answer again */
  waitingForConnection: {
    type: Boolean,
    default: false
  },
  pauseForStreamRecovery: {
    type: Boolean,
    default: false
  },
})

const emit = defineEmits([
  'error',
  'tv-back',
  'loaded',
  'ended',
  'play',
  'playing',
  'pause',
  'waiting',
  'timeupdate',
  'terminal-outro-started',
  'toggle-autoplay',
  'autoplay-cancel',
  'autoplay-play-now',
  'up-next-play',
  'toggle-theatre-mode',
  'playback-rate-updated',
  'playback-rate-user-set',
  'save-channel-playback-speed',
  'video-quality-updated',
  'video-quality-user-set',
  'legacy-format-selected',
  'subtitles-state-updated',
  'subtitles-state-user-set',
  'volume-updated',
  'volume-user-set',
  'skip-to-next',
  'skip-to-prev',
  'player-reload-requested',
  'sabr-attestation-failed',
  'resume-playback-after-sabr-reload-done',
  'stream-recovery-notice-dismiss',
  'dock-panel-change',
  'open-download',
  'toggle-transcript',
  'toggle-quick-bookmark',
  'chapters-overlay-change',
  'chapter-thumbnails-change',
  'looped-chapter-change',
  'sponsorblock-info-change',
  'toggle-shorts-metadata',
  'open-phone-panel',
  'seeking',
  'seeked',
  'viewer-seek',
])

/** @typedef {import('../../helpers/sponsorblock').SponsorBlockCategory} SponsorBlockCategory */
/** @typedef {string | { path: string, viewBox: string }} ValueChangeIcon */

/** Seeks closer together than this, such as repeated arrow key presses, form one jump. */
const SEEK_HISTORY_JUMP_WINDOW_MS = 1000
const SABR_BACKOFF_PREVIEW_REFRESH_DELAY_MS = 150
const FULL_WINDOW_ANIMATION_DURATION_MS = 400

// The UTF-8 characters "h", "t", "t", and "p".
const HTTP_IN_HEX = 0x68747470

const USE_OVERFLOW_MENU_WIDTH_THRESHOLD = 634
// Match the line-height and vertical padding of .ft-chapter-preview
const CHAPTER_PREVIEW_LINE_HEIGHT = 17
const CHAPTER_PREVIEW_PADDING_BLOCK = 12
const TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE = 'keyboard'
const TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE = 'pointer'
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const PLAY_MORPH_PATH = 'M8 6 11.5 8.1 11.5 15.9 8 18ZM11.5 8.1 18 12 18 12 11.5 15.9Z'

const RequestType = shaka.net.NetworkingEngine.RequestType
const AdvancedRequestType = shaka.net.NetworkingEngine.AdvancedRequestType

const TrackLabelFormat = shaka.ui.Overlay.TrackLabelFormat
const { Severity: ErrorSeverity, Category: ErrorCategory, Code: ErrorCode } = shaka.util.Error

/**
 * The text displayer configuration of the saved caption settings.
 * @param {import('../../helpers/player/caption-settings').CaptionSettings} settings
 * @returns {Partial<shaka.extern.TextDisplayerConfiguration>}
 */
function getCaptionTextDisplayerConfig(settings) {
  return {
    fontFamily: CAPTION_FONT_FAMILIES[settings.fontFamily],
    fontColor: settings.fontColor,
    fontOpacity: settings.fontOpacity ?? Number.NaN,
    fontScaleFactor: settings.fontScaleFactor,
    backgroundColor: settings.backgroundColor,
    backgroundOpacity: settings.backgroundOpacity ?? Number.NaN,
    characterEdgeStyle: shaka.config.CharacterEdgeStyle[settings.characterEdgeStyle],
    positionArea: shaka.config.PositionArea[settings.positionArea],
  }
}

/**
 * The caption settings that the captions menu configured.
 * @param {shaka.extern.TextDisplayerConfiguration} config
 * @returns {import('../../helpers/player/caption-settings').CaptionSettings}
 */
function getCaptionSettingsFromTextDisplayer(config) {
  /** @param {Record<string, unknown>} values */
  const nameOf = (values, value) => Object.keys(values).find(name => values[name] === value)
  return parseCaptionSettings({
    // Font families that aren't Shaka's come from cues, which the menu doesn't offer
    fontFamily: nameOf(CAPTION_FONT_FAMILIES, config.fontFamily),
    fontColor: config.fontColor,
    fontOpacity: Number.isNaN(config.fontOpacity) ? null : config.fontOpacity,
    fontScaleFactor: config.fontScaleFactor,
    backgroundColor: config.backgroundColor,
    backgroundOpacity: Number.isNaN(config.backgroundOpacity) ? null : config.backgroundOpacity,
    characterEdgeStyle: nameOf(shaka.config.CharacterEdgeStyle, config.characterEdgeStyle),
    positionArea: nameOf(shaka.config.PositionArea, config.positionArea),
  })
}

const { locale, t } = useI18n()
const hardwareKeyboardAttached = inject('hardwareKeyboardAttached', ref(!process.env.IS_CAPACITOR))
// Panels over the video stop clicks so the player ignores them, which also
// hides them from the document link handler. Run that handler there instead.
const handleDocumentClick = inject('handleDocumentClick')
const { tabId, isTabPresented } = useTabContext()
const shortsNavigationSuspended = ref(false)
let suspendedShortsError = null
let suspendedShortsSabrReload = null
const playerIsPresented = computed(() => !shortsNavigationSuspended.value && (isTabPresented?.value ?? true))
const mediaTabId = tabId ?? 'web'
// A tab can hold a retained mini player next to another player.
const mediaSessionSource = `player-${useId()}`
const lightsOff = computed(() => store.getters.getTabLightsOff(mediaTabId))
const showHideVideoToggle = computed(() => store.getters.getShowHideVideoToggle)
const hideVideo = computed(() => store.getters.getTabHideVideo(mediaTabId))
// VR players draw the video on a canvas of their own and offer no toggle.
const videoHidden = computed(() => showHideVideoToggle.value && hideVideo.value && !useVrMode.value)
const musicMode = computed(() => store.getters.getTabMusicMode(mediaTabId))
const showMusicModeToggle = computed(() => store.getters.getShowMusicModeToggle)
const showLightsOffToggle = computed(() => store.getters.getShowLightsOffToggle)
// Mono audio needs Web Audio processing, which the player does not use on iOS.
const showMonoAudioToggle = computed(() => !process.env.IS_IOS && store.getters.getShowMonoAudioToggle)
const lightsOffVisible = computed(() => showLightsOffToggle.value && lightsOff.value &&
  (isTabPresented?.value ?? true))
// Shorts request autoplay, so do not render their paused-only controls
// while the media element is still preparing its first `play` event.
const shortsPaused = ref(false)
const playbackEnded = ref(false)
/** @type {number | null} */
let endSeekTarget = null
const autoplayCanceled = ref(false)
const shortsMuted = ref(false)
const shortsCaptionsAvailable = ref(false)
const shortsCaptionsEnabled = ref(false)
const showEndedScreen = computed(() => playbackEnded.value &&
  (!props.autoplayEnabled || autoplayCanceled.value) &&
  !props.autoplayCountdown && !props.shortsPlayer && !audioPlayerMode.value)
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)
const originalEndedTitles = ref({})
const preferOriginalRecommendationTitles = computed(() => store.getters.getAvoidTranslation === 'entire_app')
watch(
  [showEndedScreen, () => props.endScreenRecommendations, preferOriginalRecommendationTitles],
  ([visible, recommendations, preferOriginal], _previous, onCleanup) => {
    originalEndedTitles.value = {}
    if (!visible || !preferOriginal) return

    let active = true
    onCleanup(() => { active = false })
    for (const { videoId, title: translatedTitle } of recommendations) {
      const cachedTitle = getCachedPreferredVideoTitle(videoId, translatedTitle)
      if (cachedTitle !== null) {
        originalEndedTitles.value[videoId] = cachedTitle
      } else {
        getPreferredVideoTitle(videoId, translatedTitle).then(title => {
          if (active && title) originalEndedTitles.value[videoId] = title
        })
      }
    }
  }
)
const hoverPlayback = useThumbnailPlayback()
const endedRecommendations = computed(() => props.endScreenRecommendations.map(video => ({
  ...video,
  title: preferOriginalRecommendationTitles.value
    ? originalEndedTitles.value[video.videoId] ?? video.title
    : video.title,
  thumbnail: getRecommendationThumbnail(video.videoId),
  duration: formatRecommendationDuration(video.lengthSeconds)
})))
const endedScreenVisible = computed(() => showEndedScreen.value && endedRecommendations.value.length > 0)
const showPoster = ref(true)
const showPaidPromotion = ref(false)
let paidPromotionTimer = null

function resetPaidPromotion() {
  clearTimeout(paidPromotionTimer)
  paidPromotionTimer = null
  showPaidPromotion.value = props.paidPromotion && !props.shortsPlayer
}

function startPaidPromotionTimer() {
  if (!showPaidPromotion.value || paidPromotionTimer !== null) {
    return
  }

  paidPromotionTimer = setTimeout(() => {
    showPaidPromotion.value = false
    paidPromotionTimer = null
  }, props.paidPromotionDurationMs)
}

const autoplayNextVideo = computed(() => props.autoplayCountdown?.video ?? null)

// The whole seconds until the countdown's video plays. Only the countdown's
// heading reads it, which renders on its own (LiveText).
const autoplayCountdownSeconds = ref(0)
/** @type {number | null} */
let autoplayCountdownTimer = null
watch(() => props.autoplayCountdown?.endsAt, (endsAt) => {
  clearInterval(autoplayCountdownTimer)
  autoplayCountdownTimer = null
  if (endsAt == null) return
  const tick = () => {
    autoplayCountdownSeconds.value = Math.max(1, Math.ceil((endsAt - Date.now()) / 1000))
  }
  tick()
  autoplayCountdownTimer = setInterval(tick, 250)
}, { immediate: true })
onBeforeUnmount(() => clearInterval(autoplayCountdownTimer))
const autoplayThumbnail = computed(() => getRecommendationThumbnail(autoplayNextVideo.value?.videoId))

function getRecommendationThumbnail(videoId) {
  if (!videoId) {
    return thumbnailPlaceholder
  }

  return getVideoThumbnailUrl(
    videoId,
    store.getters.getBackendPreference,
    store.getters.getCurrentInvidiousInstanceUrl,
    store.getters.getThumbnailPreference
  ) ?? thumbnailPlaceholder
}
const autoplayDuration = computed(() => formatRecommendationDuration(autoplayNextVideo.value?.lengthSeconds))

function formatRecommendationDuration(value) {
  const lengthSeconds = Number(value)
  return Number.isFinite(lengthSeconds) && lengthSeconds > 0
    ? formatDurationAsTimestamp(lengthSeconds)
    : ''
}

function cancelAutoplayCountdown() {
  autoplayCanceled.value = true
  emit('autoplay-cancel')
}

// Watch reports when autoplay has nothing to start, for example offline.
function stopAutoplay() {
  autoplayCanceled.value = true
}

function playAutoplayVideoNow() {
  emit('autoplay-play-now')
}

/** @type {shaka.Player|null} */
let player = null

/** The video streams that automatic quality chooses from, see AutoQualityAbrManager */
let autoQualityVideoIds = new Set()

/** @type {shaka.ui.Overlay|null} */
let ui = null
const seekBarTooltipLabels = new WeakMap()
const hidePopularityGraph = computed(() => store.getters.getHidePopularityGraph)
let iosFullscreenCleanup = null
let androidFullscreenCleanup = null
let macFullscreenCleanup = null
let androidFullscreenEntering = false
let androidFullscreenEntryCovered = false
let iosCaptionsCleanup = null
let captionCueLayoutCleanup = null
let nativeCaptionTiming = null
/** @type {shaka.extern.TextDisplayer | null} */
let captionTextDisplayer = null
let screenWakeBinding = null

// Set when a UI reconfigure is requested while the player is not loaded, so
// it can be flushed once loading finishes (see configureUI).
let pendingUiReconfigure = false
// Serialized uiConfig last passed to ui.configure. Every configure rebuilds
// all controls, so unchanged configurations are not applied again.
let appliedUiConfigKey = ''

// Whether this instance registered its custom control factories into the
// shared global registry, so teardown removes this player's registrations
// exactly once (see cleanUpCustomPlayerControls).
let registeredCustomControls = false

const events = new EventTarget()

const container = useTemplateRef('container')

// Vue replaces the container's classes when playback or layout changes.
// Preserve Shaka's idle cursor state after its mouse timer has already fired.
let cursorHiddenBeforeUpdate = false
onBeforeUpdate(() => {
  cursorHiddenBeforeUpdate = container.value?.classList.contains('no-cursor') ?? false
})
onUpdated(() => {
  if (cursorHiddenBeforeUpdate) container.value?.classList.toggle('no-cursor', true)
})
const mobileMiniBarOverlay = useTemplateRef('mobileMiniBarOverlay')

const video = useTemplateRef('video')

/**
 * Plays without an unhandled rejection when a pause or a new source
 * interrupts the request, such as when pressing play and pause quickly.
 * @param {HTMLMediaElement | null | undefined} element
 */
function playMedia(element) {
  element?.play().catch(error => {
    if (error?.name !== 'AbortError') console.warn('Could not play the video', error)
  })
}

function replayEndedVideo() {
  playMedia(video.value)
}

const sleepTimer = useSleepTimer({
  getVideoId: () => props.videoId || props.externalUrl,
  getCurrentTime: () => video.value?.currentTime ?? 0,
  getPlaybackRate: () => video.value?.playbackRate ?? 1,
  isPaused: () => video.value?.paused ?? true,
  isSeeking: () => video.value?.seeking ?? false,
  onExpired: () => showToast({ message: t('Video.Player.Sleep Timer.Timer ended'), icon: ['fas', 'clock'], important: true }),
  pausePlayback: () => {
    pauseWhenMuted.cancelResume()
    video.value?.pause()
  },
  seekTo: seconds => { if (video.value) setCurrentTime(seconds) },
  tabId,
})

/** @type {import('vue').ComputedRef<boolean>} */
const pauseWhenMutedEnabled = computed(() => store.getters.getPauseWhenMuted)
const pauseWhenMuted = createPauseWhenMutedController({
  isEnabled: () => pauseWhenMutedEnabled.value,
  getMedia: () => video.value,
  isPlaybackIntended,
  pause,
  play,
})
let stopWatchingDeviceVolume = null
watch(pauseWhenMutedEnabled, (enabled) => {
  stopWatchingDeviceVolume?.()
  stopWatchingDeviceVolume = enabled ? watchDeviceMediaVolumeMuted(pauseWhenMuted.setDeviceMuted) : null
}, { immediate: true })
onBeforeUnmount(() => {
  stopWatchingDeviceVolume?.()
  pauseWhenMuted.cancelResume()
})

const vrCanvas = useTemplateRef('vrCanvas')

const chapterOverlay = useTemplateRef('chapterOverlay')
const showChaptersOverlay = ref(false)
// Reactive mirror of the native fullscreen state, so the template can
// decide where the chapters render (in-player panel vs the watch sidebar).
const isFullscreen = ref(false)
const pictureInPictureActive = ref(false)
const mobileAdjustmentsVisible = ref(!isAppHidden())
const androidFullscreenHostActive = ref(false)
let androidFullscreenHost = null
const playerPaused = ref(true)
const pausedInterfaceRevealed = ref(false)
const shakaControlsShown = ref(false)
const isSubMenuOpened = ref(false)
const actionDockFocused = ref(false)
const tvUpNextFocused = ref(false)
// Back shows the controls and the row of what plays next until the video is used again.
const tvOverlayRequested = ref(false)

/**
 * A menu that holding the center opens on an item moves the focus out of the
 * player, and returns it to the item, which must still show then.
 * @param {FocusEvent} event
 */
function handleTvUpNextFocusOut(event) {
  const next = event.relatedTarget
  tvUpNextFocused.value = !(next instanceof Node && container.value?.contains(next)) ||
  /** @type {HTMLElement} */ (event.currentTarget).contains(next)
}
const fullscreenActionsElement = useTemplateRef('fullscreenActionsElement')
const fullscreenActionsContent = useTemplateRef('fullscreenActionsContent')
const fullscreenActionsBlockSize = ref(50)
const sponsorBlockNoticesElement = useTemplateRef('sponsorBlockNoticesElement')
const sponsorBlockNoticeSize = ref({ inline: 0, block: 0 })
watch(sponsorBlockNoticesElement, (element, _previous, onCleanup) => {
  if (!element) {
    sponsorBlockNoticeSize.value = { inline: 0, block: 0 }
    return
  }
  const observer = new ResizeObserver(entries => {
    const size = entries[0].borderBoxSize[0]
    sponsorBlockNoticeSize.value = { inline: size.inlineSize, block: size.blockSize }
  })
  observer.observe(element)
  onCleanup(() => observer.disconnect())
})
watch(fullscreenActionsElement, (element, _previous, onCleanup) => {
  if (!element) return
  const observer = new ResizeObserver(entries => {
    fullscreenActionsBlockSize.value = entries[0].borderBoxSize[0].blockSize
  })
  observer.observe(element)
  onCleanup(() => observer.disconnect())
})
watch(fullscreenActionsContent, (content, _previous, onCleanup) => {
  const scroller = fullscreenActionsElement.value
  if (!content || !scroller) return
  const observer = new ResizeObserver(() => clampOverlayScrollTop(scroller, content))
  observer.observe(content)
  observer.observe(scroller)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
const endedScreenElement = useTemplateRef('endedScreenElement')
/** @type {import('vue').Ref<{ top: number, bottom: number } | null>} */
const endedScreenInsets = ref(null)
// Shaka recreates the controls on every configure, including fullscreen changes.
const controlsRebuilds = ref(0)
// Phone controls are large and sit over the end screen, so keep the cards
// between the fullscreen title and the bottom controls and action dock.
watch([endedScreenElement, fullscreenActionsElement, controlsRebuilds], ([element, actions], _previous, onCleanup) => {
  endedScreenInsets.value = null
  const controls = container.value?.querySelector('.shaka-controls-container')
  if (!element || !controls || !isCapacitorMobilePlayer()) return

  const title = controls.querySelector(':scope > .playerFullscreenTitleOverlay')
  const bottomControls = controls.querySelector(':scope > .shaka-bottom-controls')
  const isRendered = target => target?.getClientRects().length > 0
  // Offsets ignore the transforms of fullscreen and mini player transitions.
  // The controls container and the action dock share the end screen's box.
  const observer = new ResizeObserver(() => {
    const height = element.clientHeight
    const bottomEdges = [bottomControls, actions].filter(isRendered).map(obstacle => obstacle.offsetTop)
    endedScreenInsets.value = {
      top: isRendered(title) ? title.offsetTop + title.offsetHeight : 0,
      bottom: height - Math.min(height, ...bottomEdges)
    }
  })
  for (const target of [element, title, bottomControls, actions]) {
    if (target) observer.observe(target)
  }
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
/** @type {number|null} */
let pausedInterfaceRevealTimeout = null

const showPlayerControlsWhenPaused = computed(() => store.getters.getShowPlayerControlsWhenPaused)
const useFrostedGlassPlayerUi = computed(() => store.getters.getUseFrostedGlassPlayerUi)
const showVideoTitleWhenPaused = computed(() => store.getters.getShowVideoTitleWhenPaused)
const hideFullscreenVideoTitle = computed(() => store.getters.getHideFullscreenVideoTitle)
const showFullscreenActionsWhenPaused = computed(() => store.getters.getShowFullscreenActionsWhenPaused)
const playingInterfaceHideDelay = computed(() => store.getters.getPlayingInterfaceHideDelay)
const pausedInterfaceHideDelay = computed(() => store.getters.getPausedInterfaceHideDelay)
const playerControlsShown = computed(() => (
  shakaControlsShown.value &&
  (
    !playerPaused.value ||
    showPlayerControlsWhenPaused.value ||
    pausedInterfaceRevealed.value ||
    (!isFullscreen.value && !fullWindowEnabled.value)
  )
))
const actionDockVisible = computed(() => (
  visibleFullscreenActions.value.length > 0 &&
  !isSubMenuOpened.value &&
  (
    actionDockFocused.value || (
      (shakaControlsShown.value || props.shortsPlayer) &&
      (!playerPaused.value || showFullscreenActionsWhenPaused.value || pausedInterfaceRevealed.value)
    )
  )
))
function clearPausedInterfaceReveal() {
  if (pausedInterfaceRevealTimeout !== null) {
    clearTimeout(pausedInterfaceRevealTimeout)
    pausedInterfaceRevealTimeout = null
  }

  pausedInterfaceRevealed.value = false
}

function revealPausedInterface() {
  if (!playerPaused.value || (!isFullscreen.value && !fullWindowEnabled.value)) {
    return
  }

  pausedInterfaceRevealed.value = true

  if (pausedInterfaceRevealTimeout !== null) {
    clearTimeout(pausedInterfaceRevealTimeout)
  }

  pausedInterfaceRevealTimeout = window.setTimeout(() => {
    pausedInterfaceRevealTimeout = null
    // A control with a visible focus keeps the interface until the focus
    // leaves, see releaseControlsKeptForNavigation().
    if (controlsKeptForNavigation) return
    pausedInterfaceRevealed.value = false
  }, pausedInterfaceHideDelay.value * 1000)
}

onUnmounted(clearPausedInterfaceReveal)

// While switching presentation mode (fullscreen/full window) the side
// panel transitions would run on top of the container resize and produce
// odd combined motion, so they are suppressed for the switch duration.
const presentationModeChanging = ref(false)
/** @type {number|null} */
let presentationModeChangingTimeout = null
/** @type {HTMLElement|null} */
let fullscreenTitleOverlay = null

function suppressPanelTransitions(duration) {
  presentationModeChanging.value = true

  if (presentationModeChangingTimeout !== null) {
    clearTimeout(presentationModeChangingTimeout)
  }

  presentationModeChangingTimeout = window.setTimeout(() => {
    presentationModeChangingTimeout = null
    presentationModeChanging.value = false
  }, duration)
}
const fullscreenMetadataOverlay = useTemplateRef('fullscreenMetadataOverlay')
const fullscreenMetadataTarget = useTemplateRef('fullscreenMetadataTarget')
const showFullscreenMetadata = ref(false)
const fullscreenTranscriptOverlay = useTemplateRef('fullscreenTranscriptOverlay')
const fullscreenTranscriptTarget = useTemplateRef('fullscreenTranscriptTarget')
const showFullscreenTranscript = ref(false)
const fullscreenSponsorBlockOverlay = useTemplateRef('fullscreenSponsorBlockOverlay')
const fullscreenSponsorBlockTarget = useTemplateRef('fullscreenSponsorBlockTarget')
const showFullscreenSponsorBlock = ref(false)
const fullscreenCommentsOverlay = useTemplateRef('fullscreenCommentsOverlay')
const showFullscreenComments = ref(false)
const fullscreenLiveChatOverlay = useTemplateRef('fullscreenLiveChatOverlay')
const fullscreenLiveChatTarget = useTemplateRef('fullscreenLiveChatTarget')
const showFullscreenLiveChat = ref(false)
const fullscreenPlaylistOverlay = useTemplateRef('fullscreenPlaylistOverlay')
const fullscreenPlaylistTarget = useTemplateRef('fullscreenPlaylistTarget')
const showFullscreenPlaylist = ref(false)
const fullscreenQueueOverlay = useTemplateRef('fullscreenQueueOverlay')
const fullscreenQueueTarget = useTemplateRef('fullscreenQueueTarget')
const showFullscreenQueue = ref(false)
const fullscreenRecommendationsOverlay = useTemplateRef('fullscreenRecommendationsOverlay')
const fullscreenRecommendationsTarget = useTemplateRef('fullscreenRecommendationsTarget')
const showFullscreenRecommendations = ref(false)
const fullscreenDockOpen = computed(() => {
  return showFullscreenMetadata.value || showFullscreenTranscript.value ||
    showFullscreenSponsorBlock.value || showFullscreenComments.value ||
    showFullscreenLiveChat.value || showFullscreenPlaylist.value ||
    showFullscreenQueue.value || showFullscreenRecommendations.value ||
    (showChaptersOverlay.value && props.chapters.length > 0)
})
const {
  expandCollapsedFullscreenDock,
  fullscreenDockCanReorder,
  fullscreenDockCanResize,
  fullscreenDockLayoutOpen,
  fullscreenDockOrder,
  fullscreenDockReordering,
  fullscreenDockResizing,
  fullscreenDockStyle,
  fullscreenDockWidthResizing,
  fullscreenDockWidthStyle,
  handleFullscreenDockHeaderDoubleClick,
  handleFullscreenDockReorderPointerDown,
  handleFullscreenDockResizeKeydown,
  handleFullscreenDockResizePointerDown,
  handleFullscreenDockWidthKeydown,
  handleFullscreenDockWidthPointerDown,
  resetFullscreenDockHeights,
  resetFullscreenDockWidth,
} = useFullscreenDocks({
  container,
  video,
  actionDock: fullscreenActionsElement,
  fullscreenDockOpen,
  isFullscreenDockOpen,
  isFullscreen,
  isFullWindow: () => fullWindowEnabled.value,
  isMirrored: () => mirrorVideo.value,
  isPortraitLayout: () => portraitFullscreenDocks.value,
  presentationModeChanging,
})
const chapterThumbnails = ref([])
const currentChapterTitle = computed(() => {
  return props.chapters[props.currentChapterIndex]?.title ?? t('Chapters.Chapters')
})
const chaptersAvailable = computed(() => props.chapters.length > 0)

/**
 * Seeks to the start of the next, previous, or current chapter.
 * @param {'next' | 'previous' | 'restart'} action
 * @returns {number | null} the index of the chapter it seeked to
 */
function navigateChapters(action) {
  if (!canSeek() || props.chapters.length === 0) return null
  const index = getChapterNavigationTarget(props.chapters, video.value.currentTime, action)
  if (index === null) return null
  setCurrentTime(props.chapters[index].startSeconds, true)
  return index
}

// Two-finger taps belong to chapter navigation even without chapters, so
// they never reach Shaka's per-touch tap handling and seek instead.
function mobileChapterTapsEnabled() {
  return isCapacitorMobilePlayer() && store.getters.getEnableMobileChapterTaps
}
// Chapter thumbnails download storyboard sheets, so they are only loaded
// once a chapter list has been opened for the current video.
let chapterThumbnailsWanted = false
const shareablePlaylistId = computed(() => {
  return props.playlistId && store.getters.getPlaylist(props.playlistId) == null
    ? props.playlistId
    : ''
})
const showFullscreenShareAction = computed(() => !store.getters.getHideSharingActions)
const showFullscreenPlaylistAction = computed(() => !store.getters.getHidePlaylists)
const visibleFullscreenActions = computed(() => getAvailableFullscreenActions(store.getters.getFullscreenActions, {
  queue: props.queueAvailable,
  download: props.downloadAvailable,
  recommendations: props.recommendationsAvailable,
  playlist: props.watchingPlaylist,
  liveChat: props.liveChatAvailable,
  comments: props.commentsAvailable,
  sponsorBlock: useSponsorBlock.value && !props.isUpcoming,
  transcript: props.transcriptAvailable && props.captions.length > 0 && !isLive.value && !props.isUpcoming,
  share: showFullscreenShareAction.value,
  addToPlaylist: showFullscreenPlaylistAction.value && props.playlistVideoData != null,
  quickBookmark: props.quickBookmarkEnabled,
}))
const isInAnyPlaylist = computed(() => store.getters.getPlaylistVideoCounts.has(props.videoId))

function isFullscreenDockOpen(dock) {
  switch (dock) {
    case 'metadata': return showFullscreenMetadata.value
    case 'transcript': return showFullscreenTranscript.value
    case 'sponsorBlock': return showFullscreenSponsorBlock.value
    case 'comments': return showFullscreenComments.value
    case 'liveChat': return showFullscreenLiveChat.value
    case 'queue': return showFullscreenQueue.value
    case 'recommendations': return showFullscreenRecommendations.value
    case 'playlist': return showFullscreenPlaylist.value
    case 'chapters': return showChaptersOverlay.value && props.chapters.length > 0
    default: return false
  }
}

function getShareTimestamp() {
  const currentTime = Math.floor(video.value?.currentTime ?? 0)
  return Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0
}

function openDownload() {
  if (props.downloadAvailable) emit('open-download')
}

function toggleQuickBookmark() {
  emit('toggle-quick-bookmark')
}

const hasLoaded = ref(false)
const hasPlaybackPosition = ref(false)
/** The position the last time the media element had media */
let lastMediaPosition = 0

/**
 * Shaka's MediaSource recovery replaces the media, which moves the element to
 * 0 until Shaka restores the position once the new media has metadata.
 * @param {HTMLMediaElement} mediaElement
 */
function hasLostMediaPosition(mediaElement) {
  return hasPlaybackPosition.value && mediaElement.readyState === HTMLMediaElement.HAVE_NOTHING &&
    mediaElement.currentTime === 0 && lastMediaPosition > 0
}

/**
 * Where the latest source started loading, `undefined` before the first load.
 * @type {number|null|undefined}
 */
let sourceStartTime
/** @type {number|null} */
let pendingMetadataSeek = null
let seekBarMouseDown = false
let resumeAutoplayAfterSeek = false
let initialAutoplayCanceled = false

/**
 * Autoplay starts once the browser has enough data, not when Shaka stops
 * buffering, and startup seeks (saved progress, SponsorBlock) restart that wait.
 * @param {HTMLVideoElement} mediaElement
 */
function isAwaitingAutoplay(mediaElement) {
  return mediaElement.paused && mediaElement.autoplay && mediaElement.played.length === 0 &&
    !initialAutoplayCanceled && mediaElement.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA
}

/**
 * A video still waiting for autoplay counts as playing.
 * @param {HTMLVideoElement} mediaElement
 */
function isPausedByUser(mediaElement) {
  return mediaElement.paused && !isAwaitingAutoplay(mediaElement)
}

// Shows the spinner instead of the play button until autoplay starts, so a
// video that is about to play never looks paused while it loads.
const autoplayPending = ref(false)
function updateAutoplayPending() {
  autoplayPending.value = !!video.value && isAwaitingAutoplay(video.value)
}
// Every change to the inputs above comes with one of these events or an
// autoplay attribute change, as canceling autoplay before it starts fires no pause.
const AUTOPLAY_PENDING_EVENTS = ['loadstart', 'emptied', 'loadedmetadata', 'loadeddata', 'canplay',
  'canplaythrough', 'play', 'pause', 'seeking', 'seeked', 'waiting']
/** @type {MutationObserver|undefined} */
let autoplayAttributeObserver
onMounted(() => {
  const mediaElement = video.value
  for (const type of AUTOPLAY_PENDING_EVENTS) mediaElement.addEventListener(type, updateAutoplayPending)
  autoplayAttributeObserver = new MutationObserver(updateAutoplayPending)
  autoplayAttributeObserver.observe(mediaElement, { attributeFilter: ['autoplay'] })
  updateAutoplayPending()
})
onBeforeUnmount(() => autoplayAttributeObserver?.disconnect())

// When the viewer paused playback, consumed by the next play.
/** @type {number|null} */
let rewindOnResumePausedAt = null
// Pausing to save a screenshot or write a note resumes where it paused.
let actionPausePending = false
const videoLayoutReady = ref(false)
// Only the active annotations reach the template, so timeupdate re-renders the
// player only when an annotation appears or disappears.
const NO_ANNOTATIONS = Object.freeze([])
let annotationCurrentTime = 0
const activeAnnotations = shallowRef(NO_ANNOTATIONS)
const annotationsHidden = ref(false)

function updateActiveAnnotations() {
  const time = annotationCurrentTime
  const next = props.annotations.filter(annotation => time >= annotation.startTime && time <= annotation.endTime)
  const current = activeAnnotations.value
  if (next.length === current.length && next.every((annotation, index) => annotation === current[index])) return
  activeAnnotations.value = next.length === 0 ? NO_ANNOTATIONS : next
}

watch(() => props.annotations, updateActiveAnnotations, { immediate: true })
// End cards are placed on the video picture, which the end screen and
// audio-only playback cover. The overlay stays mounted to keep the viewer's
// Hide choice.
const shownAnnotations = computed(() =>
  showEndedScreen.value || audioPlayerMode.value ? NO_ANNOTATIONS : activeAnnotations.value)
const annotationVideoAspectRatio = ref(null)

// End cards and the ended screen mount their images when they appear, so load
// them shortly before instead of showing placeholders first.
const END_SCREEN_PRELOAD_SECONDS = 15
const endScreenImages = createImagePreloader(() => store.getters.getUseDataSaverThumbnails)
watch([() => props.videoId, () => props.externalUrl], endScreenImages.clear)
onBeforeUnmount(endScreenImages.clear)

/** @param {number} time */
function preloadEndScreenImages(time) {
  if (audioPlayerMode.value) return
  if (!props.hideAnnotations && !annotationsHidden.value) {
    for (const annotation of props.annotations) {
      if (time >= annotation.startTime - END_SCREEN_PRELOAD_SECONDS && time <= annotation.endTime) {
        endScreenImages.preload(annotation.thumbnail)
      }
    }
  }
  // With autoplay, the ended screen only shows after canceling the countdown,
  // so its images load when the countdown starts.
  const duration = video.value?.duration
  if (!props.autoplayEnabled && Number.isFinite(duration) && time >= duration - END_SCREEN_PRELOAD_SECONDS) {
    preloadEndedRecommendations()
  }
}

function preloadEndedRecommendations() {
  if (props.shortsPlayer || audioPlayerMode.value) return
  for (const recommendation of endedRecommendations.value) endScreenImages.preload(recommendation.thumbnail)
}
watch(playbackEnded, ended => { if (ended) preloadEndedRecommendations() })

const hasMultipleAudioTracks = ref(false)
const isLive = ref(props.isLive)

const useVoiceOverTranslationSetting = computed(() => {
  return store.getters.getUseVoiceOverTranslation
})
const voiceOverTranslationLanguage = computed(() => {
  const language = store.getters.getVoiceOverTranslationLanguage
  return ['ru', 'en', 'kk'].includes(language) ? language : 'en'
})
const voiceOverTranslationVolume = computed(() => {
  const volume = Number(store.getters.getVoiceOverTranslationVolume) / 100
  return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
})
const voiceOverTranslationOriginalVolume = computed(() => {
  const volume = Number(store.getters.getVoiceOverTranslationOriginalVolume) / 100
  return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.1
})
const voiceOverTranslationAvailable = computed(() => {
  return !props.offline && supportsVoiceOverTranslation &&
    useVoiceOverTranslationSetting.value &&
    props.videoId !== '' &&
    !isLive.value
})
const voiceOverTranslationAutoPrepare = computed(() => {
  return voiceOverTranslationAvailable.value &&
    store.getters.getVoiceOverTranslationPrepareInBackground
})
const playerAudioOutput = usePlayerAudioOutput(video)
const voiceOverTranslation = useVoiceOverTranslation({
  video,
  videoId: computed(() => props.videoId),
  responseLanguage: voiceOverTranslationLanguage,
  autoPrepare: voiceOverTranslationAutoPrepare,
  originalVolume: voiceOverTranslationOriginalVolume,
  voiceVolume: voiceOverTranslationVolume,
  setOutputGain: value => playerAudioOutput.setGain('voiceOver', value),
  onError: error => {
    const message = error instanceof RangeError
      ? t('Video.Player.Voice-over Translation.Duration Error')
      : t('Video.Player.Voice-over Translation.Error')
    console.error('Voice-over translation failed', error)
    showToast({ message, icon: ['fas', 'circle-exclamation'] })
  }
})

const preferredCaptionLocale = computed(() => {
  return store.getters.getPreferredCaptionLocale || locale.value
})
let lastSelectedCaptionTrack = null

function getCaptionToEnable() {
  return getPreferredCaption(
    props.captions,
    preferredCaptionLocale.value,
    store.getters.getEnableCaptionTranslations
  )
}

const captionSources = new WeakMap()

/**
 * Subtitle files the user loaded for this video, added again whenever the player reloads it.
 * @type {import('vue').ShallowRef<{ url: string, label: string, language: string, mimeType: string }[]>}
 */
const localCaptions = shallowRef(props.sabrReloadState?.localCaptions ?? [])

function findMatchingTextTrack(textTracks, caption) {
  if (!caption) {
    return null
  }

  const originalTextId = caption.originalTextId ?? caption.id

  return textTracks.find(track => originalTextId != null && track.originalTextId === originalTextId) ??
    textTracks.find(track => track.language === caption.language && track.label === caption.label) ??
    null
}

function getTextTrackToEnable(textTracks) {
  return findMatchingTextTrack(textTracks, lastSelectedCaptionTrack) ??
    findMatchingTextTrack(textTracks, getCaptionToEnable()) ??
    textTracks[0]
}

const onlyUseOverFlowMenu = ref(false)

const activeLegacyFormat = shallowRef(null)

const fullWindowEnabled = ref(false)
// Slots aren't reactive, so the template checks for the row's content itself.
const showTvUpNext = computed(() => store.getters.getTvLayout && fullWindowEnabled.value && !props.shortsPlayer &&
  !fullscreenDockOpen.value)
const portraitLayout = usePhoneLayout('(orientation: portrait)')
const portraitFullscreenDocks = computed(() => portraitLayout.value && (isFullscreen.value || fullWindowEnabled.value))
const fullscreenDockTitles = computed(() => ({
  metadata: t('Video.Metadata'),
  transcript: t('Video.Transcript.Title'),
  sponsorBlock: t('Settings.SponsorBlock Settings.SponsorBlock Settings'),
  liveChat: t('Video.Live Chat'),
  comments: t('Comments.Comments'),
  queue: t('Video.Queue'),
  playlist: t('Playlist.Playlist'),
  recommendations: t('Settings.Fullscreen Actions.Recommended Videos'),
  chapters: t('Chapters.Chapters'),
}))
const activePortraitDock = ref(null)
const fullscreenDockTitle = computed(() => activePortraitDock.value
  ? fullscreenDockTitles.value[activePortraitDock.value]
  : '')
const fullscreenDockClosers = {
  metadata: closeFullscreenMetadata,
  transcript: closeFullscreenTranscript,
  sponsorBlock: closeFullscreenSponsorBlock,
  liveChat: closeFullscreenLiveChat,
  comments: closeFullscreenComments,
  queue: closeFullscreenQueue,
  playlist: closeFullscreenPlaylist,
  recommendations: closeFullscreenRecommendations,
  chapters: closeChaptersOverlay,
}
function closePortraitFullscreenDock() {
  if (activePortraitDock.value) fullscreenDockClosers[activePortraitDock.value]()
}
watch(() => [portraitFullscreenDocks.value, ...fullscreenDockOrder.filter(isFullscreenDockOpen)], ([portrait, ...open], previous = []) => {
  if (!portrait) return
  const newlyOpened = open.find(dock => !previous.slice(1).includes(dock))
  activePortraitDock.value = newlyOpened ?? (open.includes(activePortraitDock.value) ? activePortraitDock.value : open[0]) ?? null
  for (const dock of open) {
    if (dock !== activePortraitDock.value) fullscreenDockClosers[dock]()
  }
})
watch(activePortraitDock, async dock => {
  if (!dock) return
  await nextTick()
  if (portraitFullscreenDocks.value && activePortraitDock.value === dock) {
    const overlay = dock === 'chapters'
      ? chapterOverlay.value
      : container.value?.querySelector('.fullscreenDockSheet > .open')
    overlay?.focus({ preventScroll: true })
  }
})
const annotationVideoFit = computed(() => {
  return props.shortsPlayer && !isFullscreen.value && !fullWindowEnabled.value
    ? 'cover'
    : 'contain'
})
const fullWindowPlaceholderHeight = ref(0)
/** @type {Animation|null} */
let fullWindowAnimation = null
// The setFullWindow listener is only attached once the shaka UI is built. An
// early isActiveTab tick can run applyPendingPresentationModes before then, so
// gate the full-window request on the listener being ready to avoid consuming
// (and dropping) the startup flag while nothing is listening for the event.
let fullWindowListenerReady = false
let startInFullwindow = props.startInFullwindow
let startInFullscreen = props.startInFullscreen
let startInPip = props.startInPip
// The next video restores the Picture-in-Picture window of the previous
// one, also while its Watch page is hidden.
const pictureInPictureStartPending = ref(startInPip)
const dockedPanelMemory = createDockedPanelMemory(props.startWithDockedPanels)
let exitFullscreenCleanup = null
let syncingChapterOverlayButton = false

/**
 * The subtitles state that was saved for this video's channel, if there is one.
 * @returns {boolean | null}
 */
function getSavedChannelSubtitlesState() {
  if (!store.getters.getEnableChannelSettings || props.channelId === '') {
    return null
  }

  const value = parseChannelPreferences(
    store.getters.getChannelSubtitlesStates,
    'channelSubtitlesStates'
  )[props.channelId]

  return typeof value === 'boolean' ? value : null
}

/** @type {number|null} */
let restoreCaptionIndex = props.sabrReloadState?.captionIndex ?? null
// An auto-translation picked in the menu, which isn't in props.captions and has to be added again
let restoreCaptionTranslation = null

// The channel's subtitles state is more specific than the global default, so it wins
const enableSubtitlesInitially = getSavedChannelSubtitlesState() ?? store.getters.getEnableSubtitlesByDefault

// Caption tracks are added in parallel, so Shaka's track order can differ from props.captions.
// Remember the caption itself to find its track once they are loaded.
let initialCaption = null
// Downloads can mount before their metadata brings the captions
let mountedWithoutCaptions = props.captions.length === 0

if (restoreCaptionIndex === null && enableSubtitlesInitially && props.captions.length > 0) {
  initialCaption = getCaptionToEnable()
  restoreCaptionIndex = initialCaption ? props.captions.indexOf(initialCaption) : 0
}

const showStats = ref(false)
const stats = reactive({
  resolution: {
    width: 0,
    height: 0,
    frameRate: 0
  },
  bitrate: '0',
  volume: '100',
  bandwidth: '0',
  buffered: '0',
  frames: {
    totalFrames: 0,
    droppedFrames: 0
  },
  codecs: {
    audioItag: '',
    audioCodec: '',
    videoItag: '',
    videoCodec: ''
  }
})

const playerDimensions = computed(() => ({
  width: playerWidth.value,
  height: playerHeight.value
}))

// #region settings

const isCrossTabMiniPlayerPresented = ref(false)
// This player replaces one that played in the mini player, for example
// the next video, so it may play while its Watch page is hidden until it
// docks there too.
const miniPlayerStartPending = ref(props.miniPlayerStartHeight > 0)
let miniPlayerHandoffHeight = props.miniPlayerStartHeight
// A mini player or Picture-in-Picture window keeps showing this player
// while its Watch page is hidden.
const presentedOutsideTab = computed(() => isCrossTabMiniPlayerPresented.value ||
  pictureInPictureActive.value || miniPlayerStartPending.value || pictureInPictureStartPending.value)
const playerVisible = computed(() => playerIsPresented.value || presentedOutsideTab.value)
// Shown Shaka controls refresh several times a second and measure their
// layout each time, and a paused player never hides them. Disable them in
// hidden tabs, where every open watch tab would otherwise keep doing that.
watch(playerVisible, visible => {
  ui?.setEnabled(visible)
  if (!visible) return
  // Disabled controls ignore buffering changes, so refresh their spinner.
  player?.dispatchEvent(new shaka.util.FakeEvent('buffering', { buffering: player.isBuffering() }))
  // Range inputs built or blurred while the controls were disabled stay
  // disabled until Shaka announces the controls. It only does that when they
  // appear, which paused controls that stayed shown never do.
  const controls = ui?.getControls()
  if (controls?.isOpaque()) controls.dispatchEvent(new shaka.util.FakeEvent('showingui'))
})

const {
  getAutoPictureInPictureState,
  initializeActiveTab,
  isActiveTab,
  notifyPictureInPictureState,
  restorePictureInPicture,
  setupAutoPictureInPicture,
  teardownAutoPictureInPicture,
  updateAutoPip,
} = useAutoPictureInPicture({
  getUi: () => ui,
  props,
  video,
  tabId,
  isTabPresented: playerIsPresented,
  isCrossTabMiniPlayerPresented,
  isPictureInPictureRestorePending: () => startInPip,
  initialState: props.autoPictureInPictureState,
})
// The user returned to the Watch page before this player mounted.
if (isActiveTab.value) {
  miniPlayerStartPending.value = false
  pictureInPictureStartPending.value = false
}

function isPlayerFullscreenOrFullWindow() {
  return isNativeFullscreenActive() || fullWindowEnabled.value || androidFullscreenHostActive.value
}

const touchControlsUnlockButton = useTemplateRef('touchControlsUnlockButton')
const {
  touchControlsLocked,
  unlockButtonShown: touchControlsUnlockButtonShown,
  unlockHolding: touchControlsUnlockHolding,
  lockTouchControls,
  unlockTouchControls,
} = useTouchControlsLock({
  isAvailable: () => isActiveTab.value && (isFullscreen.value || fullWindowEnabled.value || androidFullscreenHostActive.value),
  getUnlockButton: () => touchControlsUnlockButton.value,
  onLock() {
    cancelMobileFullscreenGesture()
    ui?.getControls().hideUI()
    syncAndroidStatusBarVisibility()
    // Rotating the phone would otherwise rotate the video or end full screen.
    lockCurrentOrientation(() => touchControlsLocked.value).catch(() => {})
  },
  onUnlock(restoreInterface) {
    // The lock is already off here, so the fullscreen orientation request applies.
    if (androidRotationFullscreen) setLandscapeOrientation(androidRotationOrientationLocked).catch(() => {})
    else if (isNativeFullscreenActive()) requestFullscreenOrientation(true)
    else setLandscapeOrientation(false).catch(() => {})
    if (!restoreInterface) return
    showOverlayControls()
    syncAndroidStatusBarVisibility()
  },
})
// Runs before the rotation fullscreen handoff, so the next player inherits
// the orientation policy instead of this lock.
onBeforeUnmount(() => unlockTouchControls(false))

// Capture the replacement player's initial state. The parent clears its
// pending SABR state after this player loads, but that must not add autoplay
// to the same media element afterward.
// A replacement player created by stream-failure recovery waits paused
// until the user has read the recovery notice.
const suppressInitialAutoplay = props.suppressAutoplayAfterSabrReload || props.pauseForStreamRecovery
// Queue requests can arrive for a replacement player or an in-place source
// switch. Keep autoplay armed until playback starts, even if Watch has
// already consumed the loaded request.
const autoplayRequested = ref(props.autoplayRequested)
watch(() => props.autoplayRequested, requested => {
  if (requested) autoplayRequested.value = true
})

/** @type {import('vue').ComputedRef<boolean>} */
const autoplayVideos = computed(() => {
  return (autoplayRequested.value || (!suppressInitialAutoplay && store.getters.getAutoplayVideos)) &&
    (isActiveTab.value || presentedOutsideTab.value)
})

/** @type {import('vue').ComputedRef<boolean>} */
const loopShorts = computed(() => {
  return store.getters.getLoopShorts
})

watch(isActiveTab, (active) => {
  if (active) {
    miniPlayerStartPending.value = false
    pictureInPictureStartPending.value = false
    nextTick(() => {
      applyPendingPresentationModes()
      remeasureControlPanelWidth()
      syncAndroidStatusBarVisibility()
    })
  } else {
    cancelControlPanelLayout()
    handleTemporaryPlaybackRateFocusLoss()
    syncAndroidStatusBarVisibility()
  }
})

// Keep the theatre mode button's icon/label in sync when theatre mode is
// toggled programmatically (e.g. a side panel opening forces the default
// theatre mode), not just when the user clicks the button itself.
watch(() => props.useTheatreMode, (value) => {
  events.dispatchEvent(new CustomEvent('syncTheatreMode', { detail: value }))
})

/** @type {import('vue').ComputedRef<boolean>} */
const displayVideoPlayButton = computed(() => {
  return store.getters.getDisplayVideoPlayButton
})

const ambientMode = computed(() => {
  return store.getters.getAmbientMode
})

const musicAudioTrack = computed(() => {
  return props.musicMediaType === MUSIC_MEDIA_TYPE.AUDIO_TRACK
})

/** Audio manifests and legacy formats without video have no picture to show, capture or pop out */
const audioOnlyMedia = computed(() => props.format === 'audio' || (props.format === 'legacy' && props.audioOnly))

const audioPlayerMode = computed(() => {
  return audioOnlyMedia.value || musicAudioTrack.value
})

const musicVisualizer = computed(() => {
  return store.getters.getMusicVisualizer
})

const musicVisualizerEnabled = computed(() => {
  return audioPlayerMode.value && musicVisualizer.value
})

function hideBrokenMusicImage(event) {
  if (event.currentTarget instanceof HTMLImageElement) {
    event.currentTarget.hidden = true
  }
}

function showMusicImage(event) {
  if (event.currentTarget instanceof HTMLImageElement) {
    event.currentTarget.hidden = false
  }
}

const skipSilence = computed(() => {
  // WebKit media-source audio produces zero analysis samples on iOS.
  return !process.env.IS_IOS && store.getters.getTabSkipSilence(mediaTabId)
})

const showSkipSilenceButton = computed(() => {
  return !process.env.IS_IOS && store.getters.getShowSkipSilenceButton
})

const silenceSkipping = useSilenceSkipping({
  setCurrentTime,
  enabled: skipSilence,
  isLive,
  video,
})

/** @type {shaka.extern.RequestFilter} */
function silenceSkippingRequestFilter(type, _request, context) {
  if (type === RequestType.SEGMENT) {
    silenceSkipping.handleSegmentRequest(context)
  }
}

/** @type {shaka.extern.ResponseFilter} */
function silenceSkippingResponseFilter(type, response, context) {
  if (type === RequestType.SEGMENT) {
    silenceSkipping.handleSegmentResponse(response, context)
  }
}

/** @type {shaka.extern.ResponseFilter} */
function webmProjectionResponseFilter(type, response) {
  if (type === RequestType.SEGMENT && response.data) voidWebmProjection(response.data)
}

/** @type {shaka.extern.ResponseFilter} */
function youtubeHlsSegmentResponseFilter(type, response, context) {
  if (type !== RequestType.MANIFEST || context?.type !== AdvancedRequestType.MEDIA_PLAYLIST) return
  const renamed = renameYouTubeFmp4HlsSegments(new TextDecoder().decode(response.data))
  if (renamed !== null) response.data = new TextEncoder().encode(renamed).buffer
}

/** @type {shaka.extern.ResponseFilter} */
function twitchLiveAdResponseFilter(type, response, context) {
  if (type === RequestType.MANIFEST && context?.type === AdvancedRequestType.MEDIA_PLAYLIST) {
    twitchLiveAds.handleMediaPlaylistResponse(response)
  }
}

/** @type {shaka.extern.ResponseFilter} */
function twitchSubOnlyVodResponseFilter(type, response, context) {
  if (type !== RequestType.MANIFEST || context?.type !== AdvancedRequestType.MEDIA_PLAYLIST) return
  const manifest = new TextDecoder().decode(response.data)
  const patched = manifest.replaceAll('-unmuted', '-muted')
  if (patched !== manifest) response.data = new TextEncoder().encode(patched).buffer
}

const captionSettings = computed(() => parseCaptionSettings(store.getters.getDefaultCaptionSettings))
const captionStyle = computed(() => getCaptionStyle(captionSettings.value))
const captionsUseAppFont = computed(() => captionSettings.value.fontFamily === 'DEFAULT')
const secondaryCaptionPosition = computed(() => getSecondaryCaptionPosition(captionSettings.value.positionArea))
// Timing belongs to the current video, rather than the saved appearance settings.
let captionTimingOffset = props.sabrReloadState?.captionTimingOffset ?? 0

const twitchLiveRewind = useTwitchLiveRewind({
  getControls: () => ui?.getControls() ?? null,
  getPlayer: () => player,
  props,
  video,
})

const twitchLiveAds = useTwitchLiveAds({
  getLogin: () => props.twitchLiveLogin,
  startsReplaced: props.twitchLiveFallbackSrc !== null,
  isLiveSource: () => twitchLiveRewind.mode.value === 'live',
  replaceLiveSource: twitchLiveRewind.replaceLiveSource,
  restoreLiveSource: twitchLiveRewind.restoreLiveSource,
  reportLoadError: error => handleError(error, 'loading another Twitch live playlist'),
})

const {
  getSecondaryCaption,
  isShownAsMainCaption,
  restoreSecondaryCaption,
  secondaryCaptionsBox,
  secondaryCaptionText,
  selectSecondaryCaption,
  updateSecondaryCaptionText,
} = useSecondaryCaptions({
  container,
  getCaptionTimingOffset: () => captionTimingOffset,
  getPlayer: () => player,
  props,
  video,
})

function updateCaptionTiming(offset) {
  if (!Number.isFinite(offset)) return
  captionTimingOffset = offset
  applyCaptionTiming()
  updateSecondaryCaptionText()
  events.dispatchEvent(new Event('captionTimingChanged'))
}

function usesNativeCaptionTracks() {
  return player?.getLoadMode() === shaka.Player.LoadMode.SRC_EQUALS
}

function applyCaptionTiming() {
  player?.configure('textDisplayer.subtitleDelay', usesNativeCaptionTracks() ? 0 : captionTimingOffset)
  nativeCaptionTiming?.update()
}

watch([() => props.videoId, () => props.externalUrl], () => updateCaptionTiming(0))

/**
 * Saves the style picked in the captions menu, which configures the player.
 * @param {shaka.Player} captionPlayer
 */
function saveCaptionSettings(captionPlayer) {
  const settings = getCaptionSettingsFromTextDisplayer(captionPlayer.getConfiguration().textDisplayer)
  if (Object.entries(settings).some(([setting, value]) => !Object.is(captionSettings.value[setting], value))) {
    store.dispatch('updateDefaultCaptionSettings', JSON.stringify(settings))
  }
}

function resetCaptionSettings() {
  store.dispatch('updateDefaultCaptionSettings', JSON.stringify(DEFAULT_CAPTION_SETTINGS))
}

// The settings can also change in the settings, or on another device
watch(captionSettings, settings => {
  player?.configure({ textDisplayer: getCaptionTextDisplayerConfig(settings) })
})

/** @param {boolean} value */
function updateAmbientMode(value) {
  store.dispatch('updateAmbientMode', value)
}

/** @param {boolean} value */
function updateMusicVisualizer(value) {
  store.dispatch('updateMusicVisualizer', value)
}

/** @param {boolean} value */
function updateSkipSilence(value) {
  return store.dispatch('updateTabSkipSilence', {
    tabId: mediaTabId,
    value
  })
}

/** @type {import('vue').ComputedRef<number>} */
const defaultSkipInterval = computed(() => {
  return store.getters.getDefaultSkipInterval
})
const seekIntervalMultiplyByPlaybackRate = computed(() => {
  return store.getters.getSeekIntervalMultiplyByPlaybackRate
})
/** @type {import('vue').ComputedRef<number>} */
const rewindOnResume = computed(() => {
  return store.getters.getRewindOnResume
})
/** @type {import('vue').ComputedRef<number>} */
const rewindOnResumeMinimumPause = computed(() => {
  return store.getters.getRewindOnResumeMinimumPause
})
const showPlaybackRateAdjustedTimestamp = computed(() => {
  return store.getters.getShowPlaybackRateAdjustedTimestamp
})

watch(defaultSkipInterval, (newValue) => {
  configurePlayerControls(() => ui.configure({
    tapSeekDistance: newValue
  }))
})

watch(showPlaybackRateAdjustedTimestamp, () => {
  events.dispatchEvent(new CustomEvent('timeDisplaySettingsChanged'))
})

/**
 * The numeric quality that the user prefers, before the metered network limit lowers it.
 * Auto is handled separately by `preferAutoQuality`, so that the quality selection
 * code paths, which all work with resolutions, keep a usable value to fall back to.
 * @type {import('vue').ComputedRef<number>}
 */
const unlimitedVideoQuality = computed(() => {
  // A channel specific auto falls back like the default quality does
  if (props.currentVideoQuality === 'auto') {
    return parseInt(getAutoQualityFallback())
  }

  const value = Number.parseInt(props.currentVideoQuality)
  if (!Number.isNaN(value)) {
    return value
  }

  const defaultQuality = store.getters.getDefaultQuality
  return parseInt(defaultQuality === 'auto' ? getAutoQualityFallback() : defaultQuality)
})

/**
 * Whether the user picked a quality in the player since the network became metered.
 * The metered network limit leaves their choice alone until the network changes.
 * A reload keeps it, unless the network became metered again in the meantime.
 */
const meteredQualityLimitOverridden = ref(props.sabrReloadState?.meteredQualityLimitOverridden === true &&
  props.sabrReloadState.meteredConnection === getMeteredConnection())

/** @type {import('vue').ComputedRef<number>} */
const preferredVideoQuality = computed(() => {
  if (meteredQualityLimitOverridden.value) {
    return unlimitedVideoQuality.value
  }

  return parseInt(limitQualityOnMeteredNetwork(`${unlimitedVideoQuality.value}`, store.getters.getMeteredNetworkQualityLimit))
})

const NETWORK_CHANGE_SAFE_MARGIN_SECONDS = 5

// Apply the limit for metered networks when the network or the limit changes during playback,
// for example when leaving Wi-Fi for mobile data, and lift it again when returning
watch([networkMetered, () => store.getters.getMeteredNetworkQualityLimit], ([metered], [wasMetered]) => {
  if (metered && !wasMetered) {
    meteredQualityLimitOverridden.value = false
  }

  if (!player) {
    return
  }

  player.configure('abr.restrictions.maxPixels', getMeteredAutoQualityMaxPixels(store.getters.getMeteredNetworkQualityLimit))

  if (props.format !== 'dash' || !hasLoaded.value || player.getConfiguration().abr.enabled) {
    return
  }

  const activeVariant = player.getVariantTracks().find(track => track.active)
  const activeQuality = Number(getActiveVariantQuality())
  setDashQuality(
    preferredVideoQuality.value,
    typeof activeVariant?.audioBandwidth === 'number' ? activeVariant.audioBandwidth : undefined,
    activeVariant?.label || undefined,
    {
      keepActiveQuality: true,
      language: activeVariant?.language,
      // A lower quality plays what is already buffered first, as it no longer costs data.
      // A higher one replaces the buffer, which can last minutes at a low quality, but keeps
      // a few seconds of it so playback doesn't stall.
      clearBufferSafeMargin: preferredVideoQuality.value > activeQuality ? NETWORK_CHANGE_SAFE_MARGIN_SECONDS : null
    }
  )
})

/** @type {import('vue').ComputedRef<boolean>} */
const preferAutoQuality = computed(() => {
  if (!autoQualitySupported.value) {
    return false
  }

  if (props.currentVideoQuality === 'auto') {
    return true
  }

  // Only fall back to the setting when no quality was passed in,
  // e.g. before the watch page has resolved a channel specific one
  return Number.isNaN(Number.parseInt(props.currentVideoQuality)) &&
    store.getters.getDefaultQuality === 'auto'
})

/** @type {import('vue').ComputedRef<boolean>} */
const enterFullscreenOnDisplayRotate = computed(() => {
  return store.getters.getEnterFullscreenOnDisplayRotate
})

const rotateFullscreenToLandscape = computed(() => {
  return store.getters.getRotateFullscreenToLandscape
})

const fullscreenRotationIgnoresSystemLock = computed(() => store.getters.getFullscreenRotationIgnoresSystemLock)

/** @type {import('vue').ComputedRef<boolean>} */
const keepStatusBarHiddenInFullscreen = computed(() => store.getters.getKeepStatusBarHiddenInFullscreen)

const fullscreenAspectRatio = computed(() => {
  if (audioOnlyMedia.value) return null
  return getFullscreenAspectRatio(props.videoAspectRatio, props.shortsPlayer)
})

const enableMobileFullscreenSwipe = computed(() => {
  return store.getters.getEnableMobileFullscreenSwipe
})

const fullscreenOnRotationEnabled = computed(() => {
  // iOS can emit an orientation change while moving to Home. Shaka exits
  // PiP before entering fullscreen, so only allow rotation while inline.
  return (!process.env.IS_CAPACITOR || process.env.IS_IOS) && enterFullscreenOnDisplayRotate.value &&
    (!process.env.IS_IOS || (mobileAdjustmentsVisible.value && !pictureInPictureActive.value))
})

// iOS handles rotation in bindIosFullscreen, which keeps it in the full window.
const shakaFullscreenOnRotationEnabled = computed(() => !process.env.IS_IOS && fullscreenOnRotationEnabled.value)

watch(shakaFullscreenOnRotationEnabled, (newValue) => {
  configurePlayerControls(() => ui.configure({ enableFullscreenOnRotation: newValue }))
}, { flush: 'sync' })

watch([rotateFullscreenToLandscape, fullscreenAspectRatio], () => {
  if (!isNativeFullscreenActive()) return
  requestFullscreenOrientation(true)
})

/** @type {import('vue').ComputedRef<number>} */
const defaultPlaybackRate = computed(() => {
  return store.getters.getDefaultPlayback
})

/** @type {import('vue').ComputedRef<number>} */
const defaultVolume = computed(() => {
  return store.getters.getDefaultVolume
})

/** @type {import('vue').ComputedRef<boolean>} */
const rememberVolume = computed(() => {
  return store.getters.getRememberVolume
})

/** @type {import('vue').ComputedRef<boolean>} */
const enableChannelSettings = computed(() => {
  return store.getters.getEnableChannelSettings
})

/**
 * The volume that was saved for this video's channel, if there is one.
 * @type {import('vue').ComputedRef<number | null>}
 */
const savedChannelVolume = computed(() => {
  if (!enableChannelSettings.value || props.channelId === '') {
    return null
  }

  const value = parseChannelPreferences(store.getters.getChannelVolumes, 'channelVolumes')[props.channelId]

  return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : null
})

/**
 * The volume applyInitialVolume set. Browsers fire volumechange
 * asynchronously, so its events arrive after it returns and must not be
 * saved as the user's choice, which would replace the remembered volume
 * with the channel volume.
 * @type {{ volume: number, muted: boolean } | null}
 */
let initialVolumeState = null

watch(defaultPlaybackRate, (newValue) => {
  if (video.value) {
    video.value.defaultPlaybackRate = getDefaultPlaybackRateForVideo(newValue)
  }
})

const maxVideoPlaybackRate = computed(() => {
  return parseInt(store.getters.getMaxVideoPlaybackRate)
})

/** @type {import('vue').ComputedRef<string>} */
const channelPlaybackSpeeds = computed(() => {
  return store.getters.getChannelPlaybackSpeeds
})

/** @type {import('vue').ComputedRef<boolean>} */
const autoUpdateChannelPlaybackSpeeds = computed(() => {
  return store.getters.getAutoUpdateChannelPlaybackSpeeds
})

/** @type {import('vue').ComputedRef<boolean>} */
const useQuickPlaybackSpeedBar = computed(() => {
  return store.getters.getUseQuickPlaybackSpeedBar
})

/** @type {import('vue').ComputedRef<Array<{speed: number, name: string}>>} */
const quickPlaybackSpeedBarOptions = computed(() => {
  try {
    const parsedOptions = JSON.parse(store.getters.getQuickPlaybackSpeedBarOptions || '[]')

    if (!Array.isArray(parsedOptions)) {
      return [{ speed: 1, name: '' }]
    }

    const options = parsedOptions
      .map((option) => ({
        speed: Number.parseFloat(option?.speed),
        name: typeof option?.name === 'string' ? option.name : '',
      }))
      .filter((option) => Number.isFinite(option.speed) && option.speed > 0)

    return options.length > 0 ? options : [{ speed: 1, name: '' }]
  } catch (error) {
    console.error('Failed to parse quick playback speed bar options:', error)
    return [{ speed: 1, name: '' }]
  }
})

/** @type {import('vue').ComputedRef<number | null>} */
const savedChannelPlaybackRate = computed(() => {
  if (!enableChannelSettings.value || props.channelId === '') {
    return null
  }

  try {
    const channelSpeeds = JSON.parse(channelPlaybackSpeeds.value || '{}')
    const value = channelSpeeds[props.channelId]

    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }

    if (typeof value === 'string') {
      const parsedValue = Number.parseFloat(value)
      return Number.isFinite(parsedValue) ? parsedValue : null
    }
  } catch (error) {
    console.error('Failed to parse channel playback speeds for quick playback speed bar:', error)
  }

  return null
})

/** @type {import('vue').ComputedRef<boolean>} */
const canManuallySaveChannelPlaybackRate = computed(() => {
  return enableChannelSettings.value && !autoUpdateChannelPlaybackSpeeds.value && props.channelId !== ''
})

const videoPlaybackRateInterval = computed(() => {
  return parseFloat(store.getters.getVideoPlaybackRateInterval)
})

watch(maxVideoPlaybackRate, (maximum) => {
  configurePlayerControls(() => ui.configure({
    playbackRateSliderMax: maximum,
    playbackRates: getPlaybackRatePresets(maximum),
  }))
})

/** @type {import('vue').ComputedRef<boolean>} */
const enableScreenshot = computed(() => {
  return store.getters.getEnableScreenshot
})

/** @type {import('vue').ComputedRef<boolean>} */
const enableTimestampNotes = computed(() => store.getters.getEnableTimestampNotes)

const usePlayerMenuGrid = computed(() => {
  return store.getters.getUsePlayerMenuGrid
})

/** @type {import('vue').ComputedRef<string>} */
const screenshotMode = computed(() => {
  const mode = store.getters.getScreenshotMode
  return !process.env.IS_ELECTRON && !process.env.IS_CAPACITOR && mode === 'default_folder' ? 'prompt_folder' : mode
})

/** @type {import('vue').ComputedRef<string>} */
const screenshotFormat = computed(() => {
  return store.getters.getScreenshotFormat
})

/** @type {import('vue').ComputedRef<number>} */
const screenshotQuality = computed(() => {
  return store.getters.getScreenshotQuality
})

/** @type {import('vue').ComputedRef<boolean>} */
const videoVolumeMouseScroll = computed(() => {
  return !process.env.IS_CAPACITOR && store.getters.getVideoVolumeMouseScroll
})

/**
 * Imported or synced settings aren't range-checked, so keep the step within the slider's range.
 * @type {import('vue').ComputedRef<number>}
 */
const videoVolumeInterval = computed(() => {
  const interval = store.getters.getVideoVolumeInterval
  return Number.isFinite(interval) ? Math.min(25, Math.max(1, interval)) : 5
})

/** @type {import('vue').ComputedRef<boolean>} */
const videoPlaybackRateMouseScroll = computed(() => {
  return store.getters.getVideoPlaybackRateMouseScroll
})

/** The Hold to Speed Up multiplier, or 0 when holding is off. */
const holdPlaybackRateMultiplier = computed(() => {
  return normalizeHoldPlaybackRateMultiplier(store.getters.getHoldPlaybackRateMultiplier)
})

watch(holdPlaybackRateMultiplier, (multiplier) => {
  if (!multiplier) {
    handleTemporaryPlaybackRateFocusLoss()
  }
})

/** @type {import('vue').ComputedRef<boolean>} */
const videoSkipMouseScroll = computed(() => {
  return store.getters.getVideoSkipMouseScroll
})

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorBlock = computed(() => {
  return (!props.offline || sponsorBlockInfoSegments.value.length > 0) && !props.externalUrl && store.getters.getUseSponsorBlock
})

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockShowSkippedToast = computed(() => {
  return store.getters.getSponsorBlockShowSkippedToast
})

const sponsorSkips = computed(() => {
  // save some work when sponsorblock is disabled
  if (!useSponsorBlock.value) {
    return {
      autoSkip: new Set(),
      seekBar: [],
      promptSkip: new Set(),
      categoryData: {}
    }
  }

  /** @type {SponsorBlockCategory[]} */
  /** @type {Set<SponsorBlockCategory>} */
  const autoSkip = new Set()

  /** @type {SponsorBlockCategory[]} */
  const seekBar = []

  /** @type {Set<SponsorBlockCategory>} */
  const promptSkip = new Set()

  /**
   * @type {{
   *   [key in SponsorBlockCategory]: {
   *     color: string,
   *     skip: 'autoSkip' | 'promptToSkip' | 'showInSeekBar' | 'doNothing'
   *   }
    }} */
  const categoryData = {}

  SPONSORBLOCK_CATEGORIES.forEach(x => {
    let sponsorVal = {}
    switch (x) {
      case 'sponsor':
        sponsorVal = store.getters.getSponsorBlockSponsor
        break
      case 'selfpromo':
        sponsorVal = store.getters.getSponsorBlockSelfPromo
        break
      case 'interaction':
        sponsorVal = store.getters.getSponsorBlockInteraction
        break
      case 'intro':
        sponsorVal = store.getters.getSponsorBlockIntro
        break
      case 'outro':
        sponsorVal = store.getters.getSponsorBlockOutro
        break
      case 'preview':
        sponsorVal = store.getters.getSponsorBlockRecap
        break
      case 'hook':
        sponsorVal = store.getters.getSponsorBlockHook
        break
      case 'music_offtopic':
        sponsorVal = store.getters.getSponsorBlockMusicOffTopic
        break
      case 'filler':
        sponsorVal = store.getters.getSponsorBlockFiller
        break
      case 'poi_highlight':
        sponsorVal = store.getters.getSponsorBlockHighlight
        break
    }

    const skip = x === 'poi_highlight' && sponsorVal.skip === 'autoSkip'
      ? 'promptToSkip'
      : sponsorVal.skip

    if (skip !== 'doNothing') {
      seekBar.push(x)
    }

    if (skip === 'autoSkip') {
      autoSkip.add(x)
    }

    if (skip === 'promptToSkip') {
      promptSkip.add(x)
    }

    categoryData[x] = {
      ...sponsorVal,
      skip
    }
  })
  return { autoSkip, seekBar, promptSkip, categoryData }
})

// #endregion settings

// #region SponsorBlock

/**
 * @type {{
 *   uuid: string
 *   category: SponsorBlockCategory
 *   actionType?: 'skip' | 'mute' | 'full' | 'poi'
 *   startTime: number,
 *   endTime: number
 * }[]}
 */
let sponsorBlockSegments = []
let sponsorBlockLoadedVideoId = null
let sponsorBlockRequestGeneration = 0
let sponsorBlockAverageVideoDuration = 0

/**
 * Yes a map would be much more suitable for this (unlike objects they retain the order that items were inserted),
 * but Vue 2 doesn't support reactivity on Maps, so we have to use an array instead
 * @type {import('vue').Ref<{uuid: string, translatedCategory: string, colors: string[], timeoutId: ReturnType<typeof setTimeout>|0, hideAt: number|null, hideRemainingMs: number, unskipped: boolean, countdownPaused: boolean, isHighlight: boolean, isMute: boolean, unskipTime: number|null}[]>}
 */
const skippedSponsorBlockSegments = ref([])
const {
  sponsorBlockSubmission,
  cancelSponsorBlockSkipSchedule,
  changeSponsorBlockInfoSegmentCategory,
  clampSponsorBlockToastEditorScroll,
  clearSponsorBlockMuteSegments,
  clearSponsorBlockNotFoundRefetchTimeout,
  closeSponsorBlockInfo,
  copyAndDownvoteSponsorBlockInfoSegment,
  dismissPromptSponsorBlockSegment,
  emitSponsorBlockInfoState,
  emitTerminalSponsorBlockOutroStarted,
  formatSponsorBlockToastCategories,
  getSponsorBlockHighlightState,
  getSponsorBlockPromptActionLabel,
  getSponsorBlockPromptLabel,
  getSponsorBlockPromptTimeLabel,
  getSponsorBlockSeekBarTooltipLabel,
  getSponsorBlockToastActionLabel,
  getSponsorBlockActionIcon,
  getSponsorBlockToastColors,
  getSponsorBlockToastLabel,
  getSponsorBlockToastTimeLabel,
  hasSponsorBlockMusicOfftopicSegment,
  isSponsorBlockToastCountdownPaused,
  pauseSponsorBlockHighlightLabelCountdown,
  pauseSponsorBlockToastCountdown,
  promptSponsorBlockSegments,
  redoSkipSponsorBlockSegment,
  refreshSponsorBlockContributionStats,
  refreshSponsorBlockInfo,
  removePromptSponsorBlockToast,
  removeSponsorBlockToast,
  resetSponsorBlockHighlightLabel,
  resetSponsorBlockPlaybackState,
  resumeSponsorBlockToastCountdown,
  scheduleSponsorBlockNotFoundRefetch,
  scheduleSponsorBlockSkip,
  skipPromptSponsorBlockSegment,
  skipSponsorBlockInfoSegment,
  skipToSponsorBlockHighlight,
  sponsorBlockContributionStatsLoaded,
  sponsorBlockContributionStatsLoading,
  sponsorBlockCurrentTime,
  sponsorBlockDismissedPromptSegments,
  sponsorBlockDoNotSkipSegments,
  sponsorBlockEnableSubmission,
  sponsorBlockInfoLoading,
  sponsorBlockInfoOpen,
  sponsorBlockInfoSegments,
  sponsorBlockMuteController,
  sponsorBlockToastEditingSegment,
  sponsorBlockToastEditingUuid,
  sponsorBlockVotePending,
  startSponsorBlockHighlightLabelCountdown,
  stopSponsorBlockToastTimer,
  syncPromptSponsorBlockSegments,
  syncSponsorBlockMuteSegments,
  syncSponsorBlockPlaybackState,
  toggleActiveSponsorBlockSkipState,
  toggleSponsorBlockInfo,
  toggleSponsorBlockToastEditing,
  unskipSponsorBlockSegment,
  updateSponsorBlockHighlightState,
  upsertSkippedSponsorBlockToast,
  voteOnSponsorBlockInfoSegment,
} = useSponsorBlockPlayback({
  canSeek,
  cancelFullscreenSponsorBlockRestore: () => {
    dockedPanelMemory.set('sponsorBlock', false)
  },
  container,
  emit,
  events,
  getPlayer: () => player,
  getRequestGeneration: () => sponsorBlockRequestGeneration,
  getSegments: () => sponsorBlockSegments,
  getUi: () => ui,
  hardwareKeyboardAttached,
  isLive,
  locale,
  props,
  refreshSponsorBlockMarkers,
  resetAccumulatedSeek: () => {
    accumulatedSeekSeconds = 0
  },
  setAverageVideoDuration: (duration) => {
    sponsorBlockAverageVideoDuration = duration
  },
  setCurrentTime,
  setSegments: (segments) => {
    sponsorBlockSegments = segments
  },
  setupSponsorBlock,
  showOverlayControls,
  skipSponsorBlockSegments,
  skippedSponsorBlockSegments,
  sponsorBlockShowSkippedToast,
  sponsorSkips,
  t,
  useSponsorBlock,
  video,
})
const {
  cancelCurrentSponsorBlockDraft,
  clearSponsorBlockDrafts,
  closeSponsorBlockSubmissionMenu,
  deleteSponsorBlockDraft,
  endSponsorBlockDraft,
  getSponsorBlockSubmissionVideoDuration,
  handleSponsorBlockPreviewSkip,
  isSponsorBlockDraftEditing,
  isSponsorBlockFullVideoSegment,
  isSponsorBlockPointSegment,
  loadSponsorBlockDrafts,
  openSponsorBlockGuidelines,
  openSponsorBlockSubmissionMenu,
  previewSponsorBlockDraft,
  setSponsorBlockDraftTime,
  sponsorBlockCompleteDraftSegments,
  sponsorBlockDraftEditValues,
  sponsorBlockDraftSegments,
  sponsorBlockDraftSegmentsByVideoId,
  sponsorBlockSubmissionCategories,
  sponsorBlockSubmissionCategoryNames,
  getSponsorBlockActionTypeSelectNames,
  getSponsorBlockActionTypeSelectValues,
  sponsorBlockSubmissionError,
  sponsorBlockSubmissionMenuOpen,
  sponsorBlockSubmissionPending,
  sponsorBlockSubmissionVisibleButtons,
  startSponsorBlockDraft,
  submitSponsorBlockDrafts,
  toggleSponsorBlockDraftEditing,
  updateSponsorBlockDraftActionType,
  updateSponsorBlockDraftCategory,
  updateSponsorBlockDraftEditField,
  updateSponsorBlockSubmissionState,
} = sponsorBlockSubmission
const {
  dismissUpNextPrompt,
  upNextPromptTitle,
  upNextPromptVisible,
} = useUpNextPrompt({
  currentTime: computed(() => props.upNextTimeline?.currentTime ?? sponsorBlockCurrentTime.value),
  getDuration: () => props.upNextTimeline ? props.upNextTimeline.duration : getSponsorBlockSubmissionVideoDuration(),
  getSegments: () => sponsorBlockSegments,
  // The TV layout shows what plays next below the controls instead.
  hidden: computed(() => !hasLoaded.value || playbackEnded.value || !!props.autoplayCountdown ||
    props.shortsPlayer || isLive.value || store.getters.getTvLayout),
  props,
})
const currentChapterEndSeconds = computed(() => {
  if (isLive.value) return null
  const currentTime = sponsorBlockCurrentTime.value
  const chapter = props.chapters.find(({ startSeconds, endSeconds }) =>
    startSeconds <= currentTime && currentTime < endSeconds)
  return Number.isFinite(chapter?.endSeconds) ? chapter.endSeconds : null
})

async function setupSponsorBlock() {
  const videoId = props.videoId
  const generation = ++sponsorBlockRequestGeneration
  const isCurrentRequest = () => generation === sponsorBlockRequestGeneration && videoId === props.videoId
  sponsorBlockLoadedVideoId = null
  let segments
  let averageDuration = 0
  let refetchWhenNotFound = false

  sponsorBlockSegments = []
  sponsorBlockAverageVideoDuration = 0
  resetSponsorBlockPlaybackState()

  sponsorBlockInfoLoading.value = true
  emitSponsorBlockInfoState()
  try {
    ({ segments, averageDuration } = await getSponsorBlockSegments(
      videoId,
      SPONSORBLOCK_INFO_CATEGORIES,
      SPONSORBLOCK_INFO_ACTION_TYPES
    ))
    if (!isCurrentRequest()) return
    sponsorBlockLoadedVideoId = videoId
    refetchWhenNotFound = segments.length === 0
  } catch (e) {
    if (!isCurrentRequest()) return
    console.error(e)
    segments = []
  } finally {
    if (isCurrentRequest()) {
      sponsorBlockInfoLoading.value = false
      emitSponsorBlockInfoState()
    }
  }

  // check if the component is already getting destroyed
  // which is possible because this function runs asynchronously
  if (!ui || !player) {
    return
  }

  clearSponsorBlockMarkers()

  if (segments.length > 0) {
    sponsorBlockInfoSegments.value = segments
    sponsorBlockSegments = segments.filter(segment => {
      return SPONSORBLOCK_PLAYBACK_ACTION_TYPES.includes(segment.actionType) && sponsorSkips.value.seekBar.includes(segment.category)
    })
    sponsorBlockAverageVideoDuration = averageDuration
    hasSponsorBlockMusicOfftopicSegment.value = segments.some(segment => segment.category === 'music_offtopic')
  } else if (refetchWhenNotFound) {
    scheduleSponsorBlockNotFoundRefetch()
  }

  emitSponsorBlockInfoState()

  refreshSponsorBlockMarkers()
  syncSponsorBlockPlaybackState()
}

/**
 * @param {number} currentTime
 */
function releaseLeftUnskippedSponsorBlockSegments(currentTime) {
  // Re-enable auto-skip for unskipped segments that playback has left and drop their toast.
  // This runs while auto-skip is off too, as the toast would otherwise stay at 0s.
  for (const [uuid, range] of sponsorBlockDoNotSkipSegments) {
    const segment = sponsorBlockSegments.find(seg => seg.uuid === uuid)
    if (segment && !isSponsorBlockPointSegment(segment) &&
      (currentTime < range.startTime - SPONSORBLOCK_SEGMENT_START_TOLERANCE_SECONDS || !isBeforeSponsorBlockSegmentEnd(currentTime, range.endTime))) {
      sponsorBlockDoNotSkipSegments.delete(uuid)
      removeSponsorBlockToast(uuid)
    }
  }
}

/**
 * @param {number} currentTime
 */
function skipSponsorBlockSegments(currentTime) {
  releaseLeftUnskippedSponsorBlockSegments(currentTime)

  const { autoSkip } = sponsorSkips.value

  if (autoSkip.size === 0) {
    return
  }

  const video_ = video.value

  let newTime = 0
  const skippedSegments = []

  const autoSkipSegments = sponsorBlockSegments.filter(segment =>
    segment.actionType === 'skip' &&
    !isSponsorBlockPointSegment(segment) &&
    !sponsorBlockDoNotSkipSegments.has(segment.uuid) &&
    autoSkip.has(segment.category)
  )

  autoSkipSegments.forEach(segment => {
    if (isBeforeSponsorBlockSegmentEnd(currentTime, segment.endTime) &&
      (segment.startTime <= currentTime ||
        // if we already have a segment to skip, check if there are any that are less than 150ms later,
        // so that we can skip them all in one go (especially useful on slow connections)
        (newTime > 0 && (segment.startTime < newTime || segment.startTime - newTime <= 0.150) && segment.endTime > newTime))) {
      newTime = segment.endTime
      skippedSegments.push(segment)
    }
  })

  if (newTime === 0 || video_.ended) {
    return
  }

  // segments contained in the skipped range are jumped over too, so they belong to the same toast
  autoSkipSegments.forEach(segment => {
    if (!skippedSegments.includes(segment) && segment.startTime < newTime && isBeforeSponsorBlockSegmentEnd(currentTime, segment.endTime)) {
      skippedSegments.push(segment)
    }
  })

  const videoEnd = player.seekRange().end

  if (Math.abs(videoEnd - currentTime) < 1 || video_.ended) {
    return
  }

  if (newTime > videoEnd || Math.abs(videoEnd - newTime) < 1) {
    newTime = videoEnd
  }

  accumulatedSeekSeconds = 0
  video_.currentTime = newTime
  sponsorBlockCurrentTime.value = newTime

  if (sponsorBlockShowSkippedToast.value) {
    skippedSegments.forEach(({ uuid }) => {
      removePromptSponsorBlockToast(uuid)
      sponsorBlockDismissedPromptSegments.add(uuid)
    })

    // overlapping or adjacent segments are skipped in one jump, so show a single toast for all of them
    upsertSkippedSponsorBlockToast({
      uuid: skippedSegments[0].uuid,
      groupUuids: skippedSegments.map(({ uuid }) => uuid),
      translatedCategory: formatSponsorBlockToastCategories(skippedSegments),
      colors: getSponsorBlockToastColors(skippedSegments)
    })
  }
}

/**
 * Stops a rewind at the end of the last auto-skipped segment that playback already passed,
 * so resuming shortly after a skip doesn't play into the segment and skip it again.
 * @param {number} targetTime
 * @param {number} currentTime
 */
function clampRewindToSponsorBlockSkips(targetTime, currentTime) {
  if (!useSponsorBlock.value || props.sponsorBlockAutoSkipDisabled) return targetTime

  const { autoSkip } = sponsorSkips.value
  let clampedTime = targetTime
  for (const segment of sponsorBlockSegments) {
    if (segment.actionType === 'skip' &&
      !isSponsorBlockPointSegment(segment) &&
      !sponsorBlockDoNotSkipSegments.has(segment.uuid) &&
      autoSkip.has(segment.category) &&
      segment.endTime > clampedTime &&
      !isBeforeSponsorBlockSegmentEnd(currentTime, segment.endTime)) {
      clampedTime = segment.endTime
    }
  }
  // A live window that moved past the paused position puts the target ahead, which stays.
  return Math.max(targetTime, Math.min(clampedTime, currentTime))
}

// #endregion SponsorBlock

// #region player config

/**
 * Whether playback is at the live edge, where Shaka shows "Live" in the time
 * display and cancels speeds above normal, so speed controls are hidden there.
 */
const atLiveEdge = ref(false)

/**
 * The live edge that non-YouTube streams are measured against, which advances
 * with the clock, and whether playback counted as live at the last update.
 * @type {{ edge: number, at: number } | null}
 */
let smoothedLiveEdge = null
let liveEdgeLatched = false
/** Whether the current source's live edge moves in segment-sized steps, and since when it moved smoothly. */
let liveEdgeSteps = false
/** @type {number | null} */
let liveEdgeSmoothSince = null
/**
 * The current source's timeline, looked up once because `getManifest()` logs
 * a warning on every call. Native HLS playback has none.
 * @type {shaka.media.PresentationTimeline | null | undefined}
 */
let liveTimeline

/**
 * The seconds behind the live edge that the time display shows, or 0 while
 * playback counts as live. The shaka-player patch calls this for the time
 * display, so it and the speed controls agree.
 * @param {number} seekRangeEnd
 * @param {number} displayTime
 */
function getSecondsBehindLive(seekRangeEnd, displayTime) {
  const controls = ui?.getControls()
  const player = controls?.getPlayer()
  // YouTube keeps Shaka's own rule: live from less than a second behind the edge
  if (!props.externalUrl || !player) return Math.floor(seekRangeEnd - displayTime)

  // HLS playlists list whole segments, so once a stream falls behind the clock,
  // such as after an upload hiccup, Shaka holds the edge at the newest segment
  // and moves it in segment-sized steps while playback moves smoothly. Against
  // that edge, the distance behind swings by a whole segment, and the time
  // flickered between two values (2 seconds on Twitch). Measure against an edge
  // that advances with the clock instead, between Shaka's edge and one segment
  // past it. It follows Shaka's edge again within one segment.
  if (liveTimeline === undefined) liveTimeline = player.getManifest()?.presentationTimeline ?? null
  const segmentDuration = liveTimeline?.getMaxSegmentDuration() || 1
  const now = performance.now() / 1000
  // Shaka only updates the time while the controls are shown, so a stale edge starts over
  const fresh = !!smoothedLiveEdge && now - smoothedLiveEdge.at < segmentDuration
  const projected = fresh ? smoothedLiveEdge.edge + now - smoothedLiveEdge.at : seekRangeEnd
  const edge = Math.min(Math.max(projected, seekRangeEnd), seekRangeEnd + segmentDuration)
  smoothedLiveEdge = { edge, at: now }
  const behindLive = edge - displayTime

  // The edge steps while Shaka holds it, and moves smoothly again once a late
  // playlist catches up
  const heldFor = edge - seekRangeEnd
  if (heldFor > segmentDuration / 2) {
    liveEdgeSteps = true
  }
  if (!fresh || heldFor > 0.1) {
    liveEdgeSmoothSince = null
  } else if (now - (liveEdgeSmoothSince ??= now) > 2 * segmentDuration) {
    liveEdgeSteps = false
  }

  // Like Shaka, count playback as live until it falls a second behind the edge,
  // and once live, until it falls another second behind. While the edge steps,
  // playback that seeks to Shaka's edge falls up to a segment behind the
  // smoothed one until Shaka's edge moves, so that is still live too. Paused
  // playback only falls further behind, so it doesn't become live again just
  // because the edge turned out to step.
  const segmentAllowance = liveEdgeSteps && (liveEdgeLatched || !controls.getVideo().paused) ? segmentDuration : 0
  const liveThreshold = segmentAllowance + (liveEdgeLatched ? 2 : 1)
  liveEdgeLatched = !controls.isSeeking() && behindLive < liveThreshold
  return liveEdgeLatched ? 0 : Math.floor(behindLive)
}

/** Follows the time display, which shows "Live" while playback is less than a second behind by `getSecondsBehindLive`. */
function updateAtLiveEdge() {
  const controls = ui?.getControls()
  const player = controls?.getPlayer()
  if (!player) {
    atLiveEdge.value = false
    return
  }
  const { start, end } = player.seekRange()
  const reachedLiveEdge = !Number.isFinite(end - start) ||
    (player.isDynamic() && !controls.isSeeking() && getSecondsBehindLive(end, controls.getDisplayTime()) < 1)
  // The speed menu stays open after its button hides, so close it when playback catches up.
  // Shaka shows one settings menu at a time, so this leaves no other menu closed.
  if (reachedLiveEdge && !atLiveEdge.value && container.value?.querySelector('.shaka-playback-rates:not(.shaka-hidden)')) {
    controls.hideSettingsMenus()
  }
  atLiveEdge.value = reachedLiveEdge
}

/** After a seek or a new source, playback counts as live again only from closer to the edge. */
function resetAtLiveEdge() {
  liveEdgeLatched = false
}

/** A new source has its own timeline and live edge. */
function resetLiveEdgeSource() {
  resetAtLiveEdge()
  smoothedLiveEdge = null
  liveEdgeSteps = false
  liveEdgeSmoothSince = null
  liveTimeline = undefined
}

const seekingIsPossible = computed(() => {
  if (props.isLive && props.isLiveDvrEnabled === false) {
    return false
  }

  if (props.isLive && props.twitchLiveRecording) {
    return true
  }

  // Only SABR delivers the rewind window of the built-in engine's live streams
  if (props.isLive && props.playbackEngine === 'built-in') {
    return props.manifestMimeType === 'application/sabr+json'
  }

  if (props.manifestMimeType !== 'application/x-mpegurl' || !props.isLive) {
    return true
  }

  const match = props.manifestSrc.match(/\/(?:manifest|playlist)_duration\/(\d+)\//)

  if (match != null) {
    // Check how many seconds we are allowed to seek, 30 is too short, 3600 is an hour which is great
    return parseInt(match[1] || '0') > 30
  }

  // yt-dlp's manifest URLs don't state the seekable duration, but they do state
  // whether the stream has a DVR window, which is what makes it rewindable
  return props.playbackEngine === 'yt-dlp' && props.manifestSrc.includes('/playlist_type/DVR/')
})

// Native media controls offer seeking only while the player can seek, and
// markers only while timestamp notes are on.
watch(() => [seekingIsPossible.value, enableTimestampNotes.value && !isLive.value], () => {
  if (ui && !shortsNavigationSuspended.value) registerMediaSessionHandlers()
})

/** @type {import('vue').ComputedRef<boolean>} */
const isSabrPlayback = computed(() => {
  return !!process.env.SUPPORTS_LOCAL_API &&
    props.format !== 'legacy' &&
    props.manifestMimeType === MANIFEST_TYPE_SABR
})

/** @type {import('vue').ComputedRef<boolean>} */
const autoQualitySupported = computed(() => {
  return streamsSupportAutoQuality(props.format, isSabrPlayback.value)
})

/**
 * How many segments per stream shaka-player downloads in parallel ahead of the playhead.
 * @type {import('vue').ComputedRef<number>}
 */
const segmentPrefetchLimit = computed(() => {
  return resolveSegmentPrefetchLimit(store.getters.getSegmentPrefetchLimit, isSabrPlayback.value)
})

watch(segmentPrefetchLimit, (newValue) => {
  player?.configure('streaming.segmentPrefetchLimit', newValue)
})

/** Whether the current source is a single file that the browser buffers itself (src=) */
const progressivePlayback = ref(false)

// A paused video in a hidden tab, such as one opened in the background,
// only buffers its start, so it doesn't slow down the video the user watches.
const bufferingHidden = computed(() => !playerVisible.value && playerPaused.value)

/** @type {import('vue').ComputedRef<ReturnType<typeof getBufferingConfig>>} */
const bufferingConfig = computed(() => getBufferingConfig({
  bufferAhead: store.getters.getBufferAhead,
  bufferBehind: store.getters.getBufferBehind,
  bufferBeforePlaying: store.getters.getBufferBeforePlaying,
}, progressivePlayback.value, bufferingHidden.value))

watch(bufferingConfig, (newValue) => {
  player?.configure({ streaming: newValue })
})

installDecodingInfoCache()

/** @type {AutoQualityAbrManager | null} */
let abrManager = null

/**
 * Starts automatic quality at what the last videos measured on this kind of
 * connection, instead of the browser's coarse guess.
 * @returns {Partial<shaka.extern.AbrConfiguration>}
 */
function getBandwidthEstimateConfig() {
  const estimate = loadBandwidthEstimate()
  return estimate === null ? {} : { defaultBandwidthEstimate: estimate, useNetworkInformation: false }
}

// The estimate needs a few segments before it says more than its default
const BANDWIDTH_ESTIMATE_MIN_SEGMENTS = 4
const BANDWIDTH_ESTIMATE_SAVE_INTERVAL_MS = 15_000
let bandwidthEstimateSegments = 0
let bandwidthEstimateSavedAt = 0

function saveMeasuredBandwidth() {
  if (++bandwidthEstimateSegments < BANDWIDTH_ESTIMATE_MIN_SEGMENTS ||
    Date.now() - bandwidthEstimateSavedAt < BANDWIDTH_ESTIMATE_SAVE_INTERVAL_MS ||
    props.localFilePlayback || isSabrPlayback.value) return
  bandwidthEstimateSavedAt = Date.now()
  saveBandwidthEstimate(abrManager?.getBandwidthEstimate() ?? NaN)
}

/**
 * @param {'dash'|'audio'|'legacy'} format
 * @param {boolean} useAutoQuality
 * @returns {shaka.extern.PlayerConfiguration}
 */
function getPlayerConfig(format, useAutoQuality = false) {
  // Prefer hardware decoding, then predicted smoothness. Equal weights can
  // otherwise let a software-decoded codec win on bandwidth.
  const decodingAttributes = format === 'dash' ? preferredVideoDecodingAttributes : []
  const preferredCodecs = getCodecPrefixes(store.getters.getPreferredVideoCodec)

  return {
    streaming: {
      ...bufferingConfig.value,
      segmentPrefetchLimit: segmentPrefetchLimit.value,
      // Keep every codec selectable, automatic quality chooses them itself
      dontChooseCodecs: supportsSmoothCodecSwitching(),
      // Otherwise shaka-player downloads whole src= files (e.g. downloaded MP3s) through its
      // networking engine to read their ID3 tags, which fails for downloadmedia:// URLs
      processSrcEqualMetadata: false
    },
    manifest: {
      disableVideo: format === 'audio',

      // makes captions work for live streams and doesn't seem to have any negative affect on VOD videos
      segmentRelativeVttTiming: true,
      dash: {
        manifestPreprocessorTXml: (mpd) => {
          manifestPreprocessorTXml(mpd)
          // Shaka checks codec support for each pairing of these tracks before it loads any media
          prewarmDecodingInfo(getDashDecodingConfigs(mpd))
        }
      },
      // shaka-player 5.2 stopped defaulting to sequence mode. Without it, HLS segments that
      // restart their timestamps after a discontinuity get appended at the wrong position
      hls: {
        sequenceMode: true
      },
    },
    abrFactory: () => {
      abrManager = new AutoQualityAbrManager(preferredCodecs, decodingAttributes, (videoIds) => {
        autoQualityVideoIds = videoIds
      }, variants => props.format === 'dash' && !preferAutoQuality.value
        ? chooseStartVariant(variants, preferredVideoQuality.value)
        : null, (retriedVariants) => {
        // When the stream that just failed is offered again, Shaka keeps it
        // selected without requesting its segments again
        const activeId = player?.getVariantTracks().find(track => track.active)?.id
        if (retriedVariants.some(variant => variant.id === activeId)) player.retryStreaming()
      })
      return abrManager
    },
    // Used when Shaka still chooses the codecs, see supportsSmoothCodecSwitching
    preferredDecodingAttributes: decodingAttributes,
    abr: {
      enabled: useAutoQuality,
      ...getBandwidthEstimateConfig(),

      // These only affect the "auto" quality, users can still manually select whatever quality they want.
      restrictToElementSize: true,
      restrictions: {
        maxPixels: getMeteredAutoQualityMaxPixels(store.getters.getMeteredNetworkQualityLimit)
      }
    },

    // Prefer the main audio before codec/channel preferences. If there is
    // no main role, Shaka falls back to the manifest's primary track.
    preferredAudio: [{ role: 'main' }],

    // Shaka automatically shows a matching preferred text track on load.
    // Only give it a preference when captions should be enabled or restored.
    preferredText: restoreCaptionIndex === null
      ? []
      : [{
          language: getCaptionToEnable()?.language ?? preferredCaptionLocale.value,
          role: '',
          format: '',
          forced: false,
        }],

    textDisplayer: {
      ...getCaptionTextDisplayerConfig(captionSettings.value),
      subtitleDelay: usesNativeCaptionTracks() ? 0 : captionTimingOffset,
    },

    preferredVideo: getVideoCodecPreferences(store.getters.getPreferredVideoCodec)
  }
}

// #endregion player config

// #region UI config

const useVrMode = computed(() => {
  return props.format === 'dash' && (props.vrProjection === 'EQUIRECTANGULAR' || props.vrProjection === 'VR180')
})

const videoElementWidth = ref(0)
const videoElementHeight = ref(0)
/** Height of the video element in CSS pixels, used to scale the captions with the player. */
const videoElementLayoutHeight = ref(0)
const videoElementLayoutWidth = ref(0)
const videoIntrinsicSize = ref({ width: 0, height: 0 })

// Mirroring and rotation only apply to the media they were chosen for. External media has no video ID.
const mediaKey = computed(() => props.videoId || props.externalUrl)

// VR renders the video to its own canvas, so there is no image to mirror.
const mirrorVideoPossible = computed(() => store.getters.getShowMirrorVideoToggle && !audioOnlyMedia.value && !useVrMode.value)
const mirrorVideo = computed(() => mirrorVideoPossible.value && store.getters.getTabMirrorVideo(mediaTabId, mediaKey.value))

// Like zoom, rotation leaves out the shorts player, whose inline layout covers its box with the video.
const rotateVideoPossible = computed(() => {
  return store.getters.getShowRotateVideoMenu && !audioOnlyMedia.value && !useVrMode.value && !props.shortsPlayer
})
const videoRotation = computed(() => rotateVideoPossible.value ? store.getters.getTabVideoRotation(mediaTabId, mediaKey.value) : 0)

/** @param {number} value */
function setVideoRotation(value) {
  store.commit('setTabVideoRotation', { tabId: mediaTabId, videoId: mediaKey.value, value })
}
const videoRotationFit = computed(() => getVideoRotationFit(
  videoRotation.value,
  { width: videoElementLayoutWidth.value, height: videoElementLayoutHeight.value },
  videoIntrinsicSize.value,
))

// Like skip silence, this needs Web Audio processing, which the player does
// not use on iOS.
const volumeBoostPossible = computed(() => !process.env.IS_IOS && store.getters.getShowVolumeBoostToggle)
const volumeBoost = computed(() => {
  return volumeBoostPossible.value ? sanitizeVolumeBoost(store.getters.getTabVolumeBoost(mediaTabId)) : DEFAULT_VOLUME_BOOST
})

/**
 * @param {number} value
 */
function updateVolumeBoost(value) {
  store.commit('setTabVolumeBoost', { tabId: mediaTabId, value: sanitizeVolumeBoost(value) })
}

watch(volumeBoost, value => playerAudioOutput.setGain('boost', value))

// Downmixing to mono shares volume boost's Web Audio graph, so it is not available on iOS either.
const monoAudio = computed(() => showMonoAudioToggle.value && store.getters.getTabMonoAudio(mediaTabId))
watch(monoAudio, value => playerAudioOutput.setMono(value))

/** @type {import('vue').Ref<string | null>} */
const activeAudioId = ref(null)

function updateActiveAudioId() {
  activeAudioId.value = player?.getVariantTracks().find(track => track.active)?.originalAudioId ?? null
}

const loudnessGain = computed(() => !process.env.IS_IOS && store.getters.getNormalizeLoudness
  ? getLoudnessNormalizationGain(
      (activeAudioId.value !== null ? getActiveAudioLoudnessDb(props.audioFormatLoudnessDb, activeAudioId.value) : undefined) ?? props.loudnessDb
    )
  : 1)
watch(loudnessGain, value => playerAudioOutput.setGain('loudness', value))

const {
  cancelVideoZoomPan,
  changeVideoZoom,
  endVideoZoomPan,
  endVideoZoomPinchPointer,
  handleVideoZoomFullscreenChange,
  handleVideoZoomModifierKey,
  handleVideoZoomPointerEnter,
  handleVideoZoomPointerLeave,
  moveVideoZoomPan,
  moveVideoZoomPinch,
  settleVideoRotation,
  startVideoZoomGesture,
  suppressVideoZoomClick,
  updateVideoZoom,
  videoZoom,
  videoZoomPanReady,
  videoZoomPanning,
  videoZoomPinchText,
  videoZoomPinching,
  videoZoomPossible,
  videoZoomStyle,
} = useVideoZoom({
  container,
  deferPinch: () => isMobileTwoFingerTapCandidate(),
  isNativeFullscreenActive: () => isNativeFullscreenActive(),
  mediaTabId,
  onPinchStart: () => {
    cancelMobileFullscreenGesture()
    invalidateMobileTwoFingerTap()
  },
  mirrored: mirrorVideo,
  props,
  rotation: videoRotation,
  rotationFit: videoRotationFit,
  showValueChange,
  useVrMode,
  video,
})

// #region pointer gestures

// Teleporting the player releases Chromium's pointer capture. Keep the
// active stream on window so a fast swipe can finish outside the player.
const playerPointerIds = new Set()
let vrClickPointerId = null
let vrClickStart = { x: 0, y: 0 }
let vrClickDragged = false
function trackPlayerPointer(event) {
  playerPointerIds.add(event.pointerId)
  window.addEventListener('pointermove', handlePlayerPointerMove, true)
  window.addEventListener('pointerup', handlePlayerPointerEnd, true)
  window.addEventListener('pointercancel', handlePlayerPointerEnd, true)
}
function handlePlayerPointerMove(event) {
  if (playerPointerIds.has(event.pointerId)) trackMobileTwoFingerTap(event)
  if (event.pointerId === vrClickPointerId &&
    Math.hypot(event.clientX - vrClickStart.x, event.clientY - vrClickStart.y) > 8) {
    vrClickDragged = true
  }
  if (playerPointerIds.has(event.pointerId)) handleVideoZoomPointerMove(event)
}
function handlePlayerPointerEnd(event) {
  if (!playerPointerIds.has(event.pointerId)) return
  trackMobileTwoFingerTap(event)
  playerPointerIds.delete(event.pointerId)
  if (event.type === 'pointercancel' && event.pointerId === vrClickPointerId) {
    vrClickPointerId = null
    vrClickDragged = false
  }
  if (!playerPointerIds.size) clearPlayerPointers()
  if (event.type === 'pointercancel') handleVideoZoomPointerCancel(event)
  else handleVideoZoomPointerUp(event)
}
function clearPlayerPointers() {
  playerPointerIds.clear()
  window.removeEventListener('pointermove', handlePlayerPointerMove, true)
  window.removeEventListener('pointerup', handlePlayerPointerEnd, true)
  window.removeEventListener('pointercancel', handlePlayerPointerEnd, true)
}
onBeforeUnmount(clearPlayerPointers)

/** @param {PointerEvent} event */
function handleVideoZoomPointerDown(event) {
  trackPlayerPointer(event)
  trackMobileTwoFingerTap(event)
  if (useVrMode.value && event.button === 0 && event.isPrimary && isPlayerSurfaceTarget(event.target)) {
    vrClickPointerId = event.pointerId
    vrClickStart = { x: event.clientX, y: event.clientY }
    vrClickDragged = false
  }
  if (event.pointerType === 'touch' && !event.isPrimary && temporaryPlaybackRatePointerId !== null) {
    temporaryPlaybackRatePointerCancelled = true
    finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
  }
  startMobileFullscreenGesture(event)
  startVideoZoomGesture(event)
}

/** @param {PointerEvent} event */
function handleVideoZoomPointerMove(event) {
  if (event.pointerType === 'touch' && event.pointerId === temporaryPlaybackRatePointerId &&
    Math.hypot(event.clientX - temporaryPlaybackRatePointerStart.x, event.clientY - temporaryPlaybackRatePointerStart.y) > 12) {
    temporaryPlaybackRatePointerCancelled = true
    finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
  }
  if (moveVideoZoomPinch(event)) return
  if (moveMobileFullscreenGesture(event)) return
  moveVideoZoomPan(event)
}

/** @param {PointerEvent} event */
function handleVideoZoomPointerUp(event) {
  if (endVideoZoomPinchPointer(event)) return
  if (finishMobileFullscreenGesture(event)) return

  if (!endVideoZoomPan(event)) {
    return
  }

  event.preventDefault()
  event.stopPropagation()
}

/** @param {PointerEvent} event */
function handleVideoZoomPointerCancel(event) {
  if (endVideoZoomPinchPointer(event, true)) return
  cancelMobileFullscreenGesture(event)
  cancelVideoZoomPan(event)
}

/** @param {MouseEvent} event */
function handleVideoZoomClickCapture(event) {
  if (handleMobilePlayerSurfaceClick(event)) {
    return
  }

  suppressVideoZoomClick(event)
}

// #endregion pointer gestures

// #region A-B repeat

const disableAbRepeat = computed(() => store.getters.getDisableAbRepeat)
const {
  abRepeatAvailable,
  abRepeatDuration,
  abRepeatEnabled,
  abRepeatEnd,
  abRepeatStart,
  abRepeatValidation,
  abRepeatValidationMessage,
  checkAbRepeatBoundary,
  clearAbRepeat,
  clearAbRepeatBoundarySchedule,
  handleAbRepeatSeeking,
  hasValidAbRepeatRange,
  refreshAbRepeatMarkers,
  resetAbRepeat,
  scheduleAbRepeatBoundary,
  setAbRepeatRange,
  setCurrentAbRepeatBoundary,
  toggleAbRepeat,
  updateAbRepeatDuration,
} = useAbRepeat({
  addMarkers,
  container,
  disableAbRepeat,
  getPlayer: () => player,
  isLive,
  onRepeat: () => repeatStatsTracker?.repeat(),
  resetSeekAccumulation: () => { accumulatedSeekSeconds = 0 },
  showValueChange,
  t,
  video,
})
const repeatStats = reactive({ active: false, repeats: 0, seconds: 0 })
const hideRepeatStats = computed(() => store.getters.getHideRepeatStats)
// Renders the time on its own, so its once-per-second update does not re-render the player.
const RepeatStatsTime = { render: () => formatDurationAsTimestamp(repeatStats.seconds) }
const repeatStatsRange = computed(() => abRepeatEnabled.value
  ? `${formatAbRepeatTimestamp(abRepeatStart.value)} – ${formatAbRepeatTimestamp(abRepeatEnd.value)}`
  : '')
let repeatStatsTracker = null
let repeatStatsLoopObserver = null

function syncRepeatStatsMode() {
  const mode = isLive.value
    ? null
    : abRepeatEnabled.value && abRepeatAvailable.value
      ? `ab:${abRepeatStart.value}:${abRepeatEnd.value}`
      : video.value?.loop ? 'video' : null
  repeatStatsTracker?.setMode(mode)
}

watch([abRepeatStart, abRepeatEnd, abRepeatEnabled, isLive], syncRepeatStatsMode)
onMounted(() => {
  if (typeof props.sabrReloadState?.loopEnabled === 'boolean') {
    video.value.loop = props.sabrReloadState.loopEnabled
  }
  const restoredAbRepeat = props.sabrReloadState?.abRepeat
  abRepeatStart.value = Number.isFinite(restoredAbRepeat?.start) ? restoredAbRepeat.start : null
  abRepeatEnd.value = Number.isFinite(restoredAbRepeat?.end) ? restoredAbRepeat.end : null
  abRepeatEnabled.value = restoredAbRepeat?.enabled === true
  repeatStatsTracker = createRepeatStatsTracker(video.value, stats => Object.assign(repeatStats, stats))
  repeatStatsTracker.restore(props.sabrReloadState?.repeatStats)
  repeatStatsLoopObserver = new MutationObserver(syncRepeatStatsMode)
  repeatStatsLoopObserver.observe(video.value, { attributes: true, attributeFilter: ['loop'] })
  syncRepeatStatsMode()
})
onBeforeUnmount(() => {
  repeatStatsTracker?.destroy()
  repeatStatsLoopObserver?.disconnect()
})

function handleAbRepeatDurationChange() {
  updateAbRepeatDuration()
  refreshTimestampNoteMarkers()
  updateVideoElementGeometry()
  syncMediaSessionPosition()
}

/**
 * @param {number} index
 * @returns {{ start: number, end: number } | null}
 */
function getChapterLoopRange(index) {
  const chapter = props.chapters[index]
  // Without the media duration, the end can't be clamped to it.
  if (!chapter || !Number.isFinite(abRepeatDuration.value)) return null

  const nextStart = props.chapters[index + 1]?.startSeconds
  let end = chapter.endSeconds > chapter.startSeconds ? chapter.endSeconds : (nextStart ?? abRepeatDuration.value)
  // The listed video length can exceed the media duration by a fraction of a second.
  end = Math.min(end, abRepeatDuration.value)
  return end > chapter.startSeconds ? { start: chapter.startSeconds, end } : null
}

/** The chapter that A-B repeat currently loops, -1 for none, or null when chapters can't be looped. */
const loopedChapterIndex = computed(() => {
  if (disableAbRepeat.value || isLive.value || props.chapters.length === 0) return null
  if (!abRepeatEnabled.value || !abRepeatAvailable.value) return -1

  return props.chapters.findIndex((_chapter, index) => {
    const range = getChapterLoopRange(index)
    return range?.start === abRepeatStart.value && range.end === abRepeatEnd.value
  })
})

watch(loopedChapterIndex, index => emit('looped-chapter-change', index), { immediate: true })
onBeforeUnmount(() => emit('looped-chapter-change', null))

/** @param {number} index */
function toggleChapterLoop(index) {
  if (loopedChapterIndex.value === index) {
    clearAbRepeat()
    showValueChange(t('Chapters.Chapter Loop Stopped'), AB_REPEAT_VALUE_CHANGE_ICON)
    return
  }

  const range = getChapterLoopRange(index)
  if (loopedChapterIndex.value === null || !range) return

  // Jump before applying the range, which would otherwise move playback there
  // as an automatic repeat that seek history skips.
  const currentTime = video.value?.currentTime
  if (!(currentTime >= range.start && currentTime < range.end)) {
    setCurrentTime(range.start, true)
  }
  if (!setAbRepeatRange(range.start, range.end)) return
  showValueChange(t('Chapters.Looping Chapter', { chapter: props.chapters[index].title }), AB_REPEAT_VALUE_CHANGE_ICON)
}

// #endregion A-B repeat

// #region seek history

const seekHistoryEnabled = computed(() => store.getters.getEnableSeekHistory)
const seekHistoryAvailable = computed(() => seekHistoryEnabled.value && seekingIsPossible.value && !isLive.value && !props.shortsPlayer)
const seekHistoryKey = computed(() => props.videoId || props.externalUrl)
// Players showing the same video share its history.
const seekHistory = computed(() => getSeekHistory(seekHistoryKey.value))
const seekHistoryChapters = computed(() => props.chapters)

/**
 * The jump in progress, so that dragging the seek bar or pressing an arrow
 * key repeatedly leaves the starting position only once.
 * @type {{ from: number, recorded: boolean, lastAt: number } | null}
 */
let seekHistoryJump = null

watch([seekHistoryKey, seekHistoryEnabled], () => {
  seekHistoryJump = null
})

/** @param {import('../../helpers/player/seekHistory').SeekHistory} history */
function updateSeekHistory(history) {
  if (seekHistoryKey.value) setSeekHistory(seekHistoryKey.value, history)
}

/** @param {number} target */
function noteSeekHistoryJump(target) {
  const videoElement = video.value
  if (!seekHistoryAvailable.value || !videoElement || !Number.isFinite(target)) return

  const now = performance.now()
  // Holding a seek bar still while dragging continues the same jump.
  if (seekHistoryJump === null ||
    (now - seekHistoryJump.lastAt > SEEK_HISTORY_JUMP_WINDOW_MS && !ui?.getControls().isSeeking() && !mobileMiniBarSeeking.value)) {
    seekHistoryJump = { from: videoElement.currentTime, recorded: false, lastAt: now }
  }
  seekHistoryJump.lastAt = now

  if (!seekHistoryJump.recorded && Math.abs(target - seekHistoryJump.from) >= SEEK_HISTORY_MIN_JUMP_SECONDS) {
    seekHistoryJump.recorded = true
    updateSeekHistory(recordSeekHistoryJump(seekHistory.value, seekHistoryJump.from))
  }
}

/** @param {'back' | 'forward'} direction */
function stepSeekHistory(direction) {
  const back = direction === 'back'
  const icon = back ? 'arrow-rotate-left' : 'redo'
  const step = back
    ? stepSeekHistoryBack(seekHistory.value, video.value.currentTime)
    : stepSeekHistoryForward(seekHistory.value, video.value.currentTime)

  if (!step) {
    showValueChange(
      back ? t('Video.Player.Seek History.Nothing to undo') : t('Video.Player.Seek History.Nothing to redo'),
      icon,
      { invertContentOrder: !back }
    )
    return
  }

  updateSeekHistory(step.history)
  seekHistoryJump = null
  setCurrentTime(step.target)
  // Unlike its other seeks, undoing or redoing is not recorded again, but the viewer chose it
  emit('viewer-seek', step.target)
  showValueChange(formatDurationAsTimestamp(step.target), icon, { invertContentOrder: !back })
}

/** @param {CustomEvent<number>} event */
function selectSeekHistoryEntry(event) {
  if (!canSeek()) return
  // Returning to an entry is a jump of its own, so it can be undone.
  seekHistoryJump = null
  setCurrentTime(event.detail, true)
}

// #endregion seek history

const showInvidiousShareOptions = computed(() => {
  return usesInvidiousInstance(store.getters.getBackendPreference, store.getters.getBackendFallback)
})

const contextMenuElements = computed(() => {
  const elements = [
    'ft_loop',
    'ft_copy_youtube_video_url'
  ]

  if (props.externalUrl) return [...elements, 'ft_stats']

  elements.push('ft_copy_youtube_video_url_at_current_time')

  if (showInvidiousShareOptions.value) {
    elements.push(
      'ft_copy_invidious_video_url',
      'ft_copy_invidious_video_url_at_current_time'
    )
  }

  elements.push('ft_stats')

  return elements
})

function getBigButtons(showPlayButton, mobile) {
  if (!mobile && !showPlayButton) return []
  // The skip buttons hide themselves while there is nothing to skip to.
  return ['ft_skip_previous', 'play_pause', 'ft_skip_next']
}

const uiConfig = computed(() => {
  // DVR playback supports speed changes after seeking behind the live edge.
  // The seeking check confirms a DVR window for HLS, but assumes DASH is seekable.
  const liveDvrIsConfirmed = props.isLive && seekingIsPossible.value &&
    (props.isLiveDvrEnabled === true || props.manifestMimeType === 'application/x-mpegurl')
  const showPlaybackRateControls = (!isLive.value && !props.isLive) || liveDvrIsConfirmed
  const mobile = isCapacitorMobilePlayer()
  // Shorts keep their own top controls, which rely on the default buttons.
  const controlBarButtons = props.shortsPlayer ? DEFAULT_CONTROL_BAR_BUTTONS : store.getters.getControlBarButtons
  const controlPanelElements = [
    ...(!mobile ? ['ft_skip_previous', 'play_pause', 'ft_skip_next', 'mute', 'volume'] : []),
    'time_and_duration',
    'ft_playback_adjusted_time',
    // Chapters often arrive after the controls are built, so the button
    // hides itself while there are none instead of forcing a rebuild.
    // On the control bar, the button sits next to the time.
    ...((!onlyUseOverFlowMenu.value || mobile) && !props.shortsPlayer && controlBarButtons.includes('chapters') ? ['ft_chapters'] : []),
    'ft_sponsorblock_highlight',
    'spacer'
  ]

  /** @type {shaka.extern.UIConfiguration} */
  const uiConfig = {
    addSeekBar: seekingIsPossible.value,
    controlPanelElements: controlPanelElements,
    bigButtons: getBigButtons(displayVideoPlayButton.value, mobile),
    // Shaka's mobile defaults turn the spinner off for their buffering play
    // button, which our center play button replaces.
    showBufferingSpinner: true,
    // Mobile audio artwork uses the same tap-to-toggle controls as video.
    showUIAlwaysOnAudioOnly: !mobile,
    topControlPanelElements: [],
    overflowMenuButtons: [],
    contextMenuElements: contextMenuElements.value,
    customContextMenu: !mobile,
    // Shorts have interactive controls over nearly the entire video
    // surface. Do not let Shaka interpret rapid control clicks as a
    // request to enter fullscreen.
    doubleClickForFullscreen: !props.shortsPlayer && !mobile,

    // only set this to label when we actually have labels, so that the warning doesn't show up
    // about it being set to labels, but that the audio tracks don't have labels
    trackLabelFormat: hasMultipleAudioTracks.value ? TrackLabelFormat.LABEL : TrackLabelFormat.LANGUAGE_ROLE,
    // Only set it to label if we added the captions ourselves,
    // some live streams come with subtitles in the DASH manifest, but without labels
    textTrackLabelFormat: props.captions.length > 0 || localCaptions.value.length > 0
      ? TrackLabelFormat.LABEL
      : TrackLabelFormat.LANGUAGE,
    displayInVrMode: useVrMode.value,
    // VR180 streams show a half sphere, with the eyes side by side in each frame
    defaultVrProjectionMode: props.vrProjection === 'VR180' ? 'halfequirectangular' : 'equirectangular',
    vrSideBySide: props.vrProjection === 'VR180',
  }

  const pictureInPictureElement = process.env.IS_CAPACITOR && !process.env.IS_IOS
    ? 'ft_android_picture_in_picture'
    : 'ft_picture_in_picture'
  const qualityElement = props.format === 'legacy' ? 'ft_legacy_quality' : 'quality'
  const controlBarElements = {
    quality: qualityElement,
    audioTracks: 'ft_audio_tracks',
    playbackRate: 'playback_rate',
    loop: 'ft_loop',
    screenshot: 'ft_screenshot',
    timestampNote: 'ft_timestamp_note',
    timestampMarker: 'ft_timestamp_marker',
    autoplay: 'ft_autoplay_toggle',
    hideVideo: 'ft_hide_video',
    captions: 'ft_caption_toggle',
    menu: 'overflow_menu',
    pictureInPicture: pictureInPictureElement,
    theatreMode: 'ft_theatre_mode',
    fullWindow: 'ft_full_window',
    fullscreen: 'fullscreen',
  }
  const hiddenMenuControls = new Set(store.getters.getHiddenPlayerMenuControls)
  const menuElements = {
    ...controlBarElements,
    // The caption toggle on the control bar keeps the caption menu.
    captions: 'captions',
    sleepTimer: 'ft_sleep_timer',
    seekHistory: 'ft_seek_history',
    chapters: 'ft_chapters',
    skipSilence: 'ft_skip_silence',
    voiceOverTranslation: 'ft_voice_over_translation',
    musicVisualizer: 'ft_music_visualizer',
    musicMode: 'ft_music_mode',
    ambientMode: 'ft_ambient_mode',
    lightsOff: 'ft_lights_off',
    videoZoom: 'ft_video_zoom',
    mirrorVideo: 'ft_mirror_video',
    rotateVideo: 'ft_rotate_video',
    volumeBoost: 'ft_volume_boost',
    monoAudio: 'ft_mono_audio',
    abRepeat: 'ft_ab_repeat',
    lockControls: 'ft_lock_controls',
  }
  // Without the full screen title, which opens the video information, the
  // menu offers it instead. It only shows in full screen and full window.
  const showVideoInfoMenuItem = props.shortsPlayer || (store.getters.getHideFullscreenVideoTitle && !props.externalUrl)
  /** @param {(id: string) => boolean} include */
  const menuControls = include => store.getters.getPlayerMenuControls
    .filter(id => !hiddenMenuControls.has(id) && include(id))
    .map(id => menuElements[id])

  // Shorts always use their custom top controls and hide Shaka's standard
  // control panel. Keep every applicable action in the overflow menu even
  // when full-window mode makes the player wide enough for the desktop
  // control layout.
  if (onlyUseOverFlowMenu.value || props.shortsPlayer) {
    // The overflow menu holds the other buttons.
    const compactButtons = ['timestampMarker', 'captions', 'menu', 'fullscreen', ...(mobile && !props.shortsPlayer ? ['pictureInPicture'] : [])]
    // The compact controls of phones keep the chapters next to the time,
    // so the menu leaves them out. A narrow phone control bar hides its
    // picture in picture and caption buttons (`useAdaptiveControlPanelLayout`),
    // so the menu keeps those, as it keeps the marker button.
    const chaptersNextToTime = mobile && !props.shortsPlayer && controlBarButtons.includes('chapters')
    uiConfig.overflowMenuButtons = [
      ...(showVideoInfoMenuItem ? ['ft_video_info'] : []),
      ...menuControls(id => id !== 'theatreMode' && !(id === 'chapters' && chaptersNextToTime) &&
        !(id === 'autoplay' && props.shortsPlayer) &&
        !(id === 'fullWindow' && process.env.IS_CAPACITOR)),
      'recenter_vr',
      'toggle_stereoscopic',
    ]

    uiConfig.controlPanelElements.push(
      ...((props.shortsPlayer || mobile) && useQuickPlaybackSpeedBar.value && showPlaybackRateControls
        ? ['ft_quick_playback_rate_bar']
        : []),
      ...controlBarButtons.filter(id => compactButtons.includes(id)).map(id => controlBarElements[id])
    )
  } else {
    uiConfig.controlPanelElements.push(
      ...(useQuickPlaybackSpeedBar.value && showPlaybackRateControls ? ['ft_quick_playback_rate_bar'] : []),
      'ft_sponsorblock_open_menu',
      'ft_sponsorblock_clear',
      'ft_sponsorblock_start',
      'ft_sponsorblock_cancel',
      'ft_sponsorblock_end',
      ...controlBarButtons.filter(id => id !== 'chapters').map(id => controlBarElements[id])
    )

    // Buttons removed from the control bar join the overflow menu. The
    // caption menu stays with the caption toggle.
    const controlBarIds = new Set(getControlBarButtonDefinitions(false).map(({ id }) => id))
    const removedButtons = new Set(getRemovedControlBarButtons(controlBarButtons))
    uiConfig.overflowMenuButtons.push(
      ...(showVideoInfoMenuItem ? ['ft_video_info'] : []),
      ...menuControls(id => id === 'captions' || !controlBarIds.has(id) || removedButtons.has(id)),
      'recenter_vr',
      'toggle_stereoscopic',
    )
  }

  if (!showPlaybackRateControls) {
    removeFromArrayIfExists(uiConfig.controlPanelElements, 'playback_rate')
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'playback_rate')
  }

  if (!enableScreenshot.value || audioOnlyMedia.value) {
    removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_screenshot')
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_screenshot')
  }

  // A live stream has no stable time to link to
  if (!enableTimestampNotes.value || isLive.value) {
    for (const element of ['ft_timestamp_note', 'ft_timestamp_marker']) {
      removeFromArrayIfExists(uiConfig.controlPanelElements, element)
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, element)
    }
  }

  if (props.externalUrl) {
    for (const element of [
      'ft_sponsorblock_highlight',
      'ft_sponsorblock_open_menu',
      'ft_sponsorblock_clear',
      'ft_sponsorblock_start',
      'ft_sponsorblock_cancel',
      'ft_sponsorblock_end'
    ]) {
      removeFromArrayIfExists(uiConfig.controlPanelElements, element)
    }
  }

  // Keep the control mounted when a panel can make theatre mode available.
  if (!props.liveChatAvailable && !props.theatrePossible && props.chapters.length === 0 && (props.externalUrl || !useSponsorBlock.value)) {
    removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_theatre_mode')
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_theatre_mode')
  }

  if (!props.autoplayPossible) {
    removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_autoplay_toggle')
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_autoplay_toggle')
  }

  if (audioOnlyMedia.value) {
    removeFromArrayIfExists(uiConfig.controlPanelElements, pictureInPictureElement)
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, pictureInPictureElement)
  }

  if (audioOnlyMedia.value || useVrMode.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_ambient_mode')
  }

  if (!showHideVideoToggle.value || useVrMode.value) {
    removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_hide_video')
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_hide_video')
  }

  if (!audioPlayerMode.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_music_visualizer')
  }

  if (!videoZoomPossible.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_video_zoom')
  }

  if (!volumeBoostPossible.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_volume_boost')
  }

  if (!showMonoAudioToggle.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_mono_audio')
  }

  if (!showLightsOffToggle.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_lights_off')
  }

  if (!mirrorVideoPossible.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_mirror_video')
  }

  if (!rotateVideoPossible.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_rotate_video')
  }

  // Shorts swipe between videos instead of entering full screen.
  if (!process.env.IS_CAPACITOR || process.env.IS_IOS || props.shortsPlayer) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_lock_controls')
  }

  if (!showMusicModeToggle.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_music_mode')
  }

  if (!showSkipSilenceButton.value || isLive.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_skip_silence')
  }

  if (!voiceOverTranslationAvailable.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_voice_over_translation')
  }

  if (isLive.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'loop')
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_loop')
    removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_loop')
  }

  if (isLive.value || disableAbRepeat.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_ab_repeat')
  }

  if (!seekHistoryAvailable.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_seek_history')
  }

  if (!useVrMode.value) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'recenter_vr')
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'toggle_stereoscopic')
  }

  return uiConfig
})

/**
 * For the first call we want to set initial values for options that may change later,
 * as well as setting the options that we won't change again.
 *
 * For all subsequent calls we only want to reconfigure the options that have changed.
 * e.g. due to the active format changing or the user changing settings
 * @param {boolean} firstTime
 */
function configureUI(firstTime = false) {
  configurePlayerControls(() => applyUIConfiguration(firstTime))
}

/** @param {() => void} configure */
function configurePlayerControls(configure) {
  // DASH and audio start loading before this player registers its controls.
  // A rebuild in that gap would use another player's factories, whose
  // controls need context this player has not set yet. The first
  // configureUI(true) applies the current configuration once they exist.
  if (!ui || !player || !registeredCustomControls) return
  // Custom controls call Vue render(), which can flush another player's
  // watchers during Shaka's rebuild. Keep registry restoration and the
  // entire rebuild together so every control belongs to the right player.
  if (configuringCustomPlayerControls) {
    nextTick(() => {
      configurePlayerControls(configure)
    })
    return
  }
  configuringCustomPlayerControls = true
  try {
    reRegisterOwnElements()
    configure()
  } finally {
    configuringCustomPlayerControls = false
  }
}

function applyUIConfiguration(firstTime) {
  // Shaka rebuilds every control element on configure, and several of them
  // dereference the attached player immediately (e.g. the playback rate
  // selection reads player.getPlaybackRate()). While the player is detached
  // or mid-(re)load — the async mount gap, a format switch, or a SABR reload
  // (LOAD_INTERRUPTED) — that rebuild throws synchronously. Because these
  // reconfigures run inside Vue reactive effects, the exception reaches the
  // tab's error boundary and takes the whole tab down. Defer any non-initial
  // reconfigure until the player is loaded again, then flush it once.
  if (!firstTime && (!player || !hasLoaded.value)) {
    pendingUiReconfigure = true
    return
  }

  // This rebuild applies any reconfigure deferred while unloaded.
  pendingUiReconfigure = false
  appliedUiConfigKey = JSON.stringify(uiConfig.value)

  const reopenPhoneOptions = !firstTime && !!container.value?.querySelector('.phonePlayerOptions[open]')

  if (firstTime) {
    /** @type {shaka.extern.UIConfiguration} */
    const firstTimeConfig = {
      customContextMenu: true,
      contextMenuElements: contextMenuElements.value,
      enableTooltips: true,
      seekBarColors: {
        // shaka-player's chapter markers only show up part of the time for the DASH and audio formats
        // the issue is clearly on the FreeTube side as shaka-player's demo page works fine and they show up all the time for the legacy formats.
        // As I have spent way too much time debugging it and still cannot make sense of it, we'll stick with FreeTube's own chapter markers for now.
        chapters: 'transparent',
        played: 'var(--seekbar-played-color, var(--primary-color))'
      },
      showAudioCodec: false,
      // Paused media needs a visible way to resume on both desktop and touch devices.
      showUIOnPaused: true,
      // YouTube offers the same resolutions in several codecs, which shaka-player lists
      // separately, so show the codec for both playback engines.
      showVideoCodec: true,
      volumeBarColors: {
        level: 'var(--primary-color)'
      },
      mediaSession: {
        // The WatchVideoInfo component handles that
        handleMetadata: false,
        // Need to override the default list so it doesn't override the next and previous video handlers in the WatchVideoPlaylist component.
        supportedActions: [
          'pause',
          'play',
          'seekbackward',
          'seekforward',
          'seekto'
        ]
      },

      // these have their own watchers
      enableFullscreenOnRotation: shakaFullscreenOnRotationEnabled.value,
      fullScreenElement: androidFullscreenHost ?? container.value,
      // Android rotation is owned by the native orientation preference.
      // A second WebView lock races it and ignores portrait-only fullscreen.
      forceLandscapeOnFullscreen: !(process.env.IS_CAPACITOR && !process.env.IS_IOS),
      playbackRateSliderMax: maxVideoPlaybackRate.value,
      // The slider is finer than the interval, which the - and + buttons use.
      playbackRateSliderMin: PLAYBACK_RATE_SLIDER_MIN,
      playbackRateSliderStep: PLAYBACK_RATE_SLIDER_STEP,
      playbackRates: getPlaybackRatePresets(maxVideoPlaybackRate.value),
      tapSeekDistance: defaultSkipInterval.value,

      // we have our own ones (shaka-player's ones are quite limited)
      enableKeyboardPlaybackControls: false,

      // TODO: enable this when electron gets document PiP support
      // https://github.com/electron/electron/issues/39633
      documentPictureInPicture: {
        enabled: false
      }
    }

    if (document.pictureInPictureEnabled) {
      firstTimeConfig.mediaSession.supportedActions.push('enterpictureinpicture')
    }

    // Combine the config objects so we only need to do one configure call
    // as shaka-player recreates the UI when you call configure
    Object.assign(firstTimeConfig, uiConfig.value)

    ui.configure(firstTimeConfig)
  } else {
    ui.configure(uiConfig.value)
  }

  if (reopenPhoneOptions) {
    requestAnimationFrame(() => {
      const controlsContainer = ui?.getControls().getControlsContainer()
      const menu = controlsContainer?.querySelector('.shaka-overflow-menu')
      if (menu?.classList.contains('shaka-hidden')) {
        ui.getControls().showUI()
        controlsContainer.querySelector('.shaka-overflow-menu-button')?.click()
      }
    })
  }

  // Shaka recreates its media-session handlers on configure. Re-apply the
  // logical-tab owner handlers so an inactive player cannot take them over.
  registerMediaSessionHandlers()

  // Shaka recreates the controls on configure, but its quality badge is not populated
  // until the next player or submenu event.
  if (hasLoaded.value) {
    ui.getControls().dispatchEvent(new shaka.util.FakeEvent('submenuclose'))
  }

  syncPlayPauseControlIcons()
  syncMuteControlIcons(video.value.muted || video.value.volume === 0)
  syncPipToggleState(document.pictureInPictureElement === video.value)
}

function closeChaptersOverlay() {
  showChaptersOverlay.value = false
  events.dispatchEvent(new CustomEvent('setChaptersOverlay', {
    detail: false
  }))
}

function syncChapterOverlayButton() {
  syncingChapterOverlayButton = true
  events.dispatchEvent(new CustomEvent('setChaptersOverlay', {
    detail: isNativeFullscreenActive() || fullWindowEnabled.value
      ? showChaptersOverlay.value
      : props.sidebarChaptersOpen
  }))
  syncingChapterOverlayButton = false
}

/**
 * @param {number} startSeconds
 */
function selectOverlayChapter(startSeconds) {
  setCurrentTime(startSeconds, true)
}

/**
 * @param {number} startSeconds
 */
function copyChapterTimestamp(startSeconds) {
  const videoUrl = appendTimestamp(props.externalUrl || getYoutubeVideoShareUrl(props.videoId), Math.floor(startSeconds))

  copyToClipboard(videoUrl, {
    messageOnSuccess: t('Share.Timestamp Link Copied')
  })
}

/**
 * @param {WheelEvent} event
 */
function handleControlsContainerWheel(event) {
  const target = event.target
  if (!(target instanceof Element)) return

  if (target.classList.contains('shaka-controls-container') || target.closest(
    '.playerTouchSurface, .shaka-scrim-container, .shaka-fast-forward-container, .shaka-rewind-container, .shaka-play-button-container, .shaka-play-button, .shaka-spacer'
  )) {
    if (event.ctrlKey || event.metaKey) {
      if (videoPlaybackRateMouseScroll.value) {
        mouseScrollPlaybackRateHandler(event)
      }
    } else {
      if (videoVolumeMouseScroll.value) {
        mouseScrollVolumeHandler(event)
      } else if (videoSkipMouseScroll.value) {
        mouseScrollSkipHandler(event)
      }
    }
  }
}

/**
 * @param {MouseEvent} event
 */
function handleControlsContainerClick(event) {
  if (event.ctrlKey || event.metaKey) {
    // stop shaka-player's click handler firing
    event.stopPropagation()

    setPlaybackRate(getDefaultPlaybackRateForVideo())

    showValueChange(`${getDefaultPlaybackRateForVideo()}x`, 'gauge')
  }
}

let fullscreenTitleClickPending = false

/**
 * Remember that a potential double-click began on the title because opening
 * its metadata dock can move the title before the second click lands.
 * @param {MouseEvent} event
 */
function rememberFullscreenTitleClick(event) {
  if (event.detail === 1) {
    fullscreenTitleClickPending = true
  }
}

/**
 * Keep a double-click that began on the fullscreen title from reaching
 * Shaka's fullscreen toggle after the metadata layout moves its target.
 * @param {MouseEvent} event
 */
function handleControlsContainerDoubleClick(event) {
  if (!fullscreenTitleClickPending) {
    return
  }

  fullscreenTitleClickPending = false
  event.preventDefault()
  event.stopImmediatePropagation()
}

/**
 * Shaka handles fullscreen double-clicks on the controls container itself.
 * Stop gestures that began on an actual control before that handler can
 * observe them; bubble-phase `.stop` handlers run too late for this case.
 * @param {MouseEvent} event
 */
function handlePlayerControlDoubleClick(event) {
  if (!(event.target instanceof Element)) {
    return
  }

  if (event.target.closest(`${FULLSCREEN_DOCK_HEADER_SELECTOR}, .fullscreenDockResizeHandle, .fullscreenDockWidthHandle`)) {
    return
  }

  const interactiveTarget = event.target.closest(
    '.playerFullscreenTitleOverlay, .fullscreenActions, .fullscreenMetadataOverlay, ' +
    '.fullscreenTranscriptOverlay, .fullscreenSponsorBlockOverlay, .fullscreenLiveChatOverlay, ' +
    '.fullscreenCommentsOverlay, .fullscreenPlaylistOverlay, .fullscreenQueueOverlay, .fullscreenRecommendationsOverlay, .chapterOverlay, .shortsTopControls, ' +
    '.shaka-controls-button-panel, .shaka-settings-menu, .shaka-context-menu'
  )
  if (!interactiveTarget && isCapacitorMobilePlayer()) {
    // Keep side double-tap seeking, but replace center double-tap
    // fullscreen with the vertical phone gesture.
    if (getMobileTapDirection(event.clientX) !== 0) {
      return
    }
  } else if (!interactiveTarget) {
    return
  }

  event.preventDefault()
  event.stopImmediatePropagation()
}

/**
 * Clear a previous title click when a new click gesture starts elsewhere.
 * @param {MouseEvent} event
 */
function handleFullscreenTitleMouseDown(event) {
  if (event.detail === 1 && event.target !== fullscreenTitleOverlay) {
    fullscreenTitleClickPending = false
  }
}

/**
 * Only start click-and-hold playback from the non-interactive player surface.
 * @param {EventTarget | null} target
 * @returns {boolean}
 */
function isPlayerSurfaceTarget(target) {
  if (target === video.value) return true
  if (!(target instanceof Element)) return false

  // Play and replay buttons own their clicks, including Android end screens.
  if (target.closest('.shaka-play-button')) return false

  // Seek feedback remains hit-testable while transparent, including its
  // text and SVG paths. Those descendants belong to the player surface.
  return target.closest('.shaka-fast-forward-container, .shaka-rewind-container') !== null || [
    'playerTouchSurface',
    'shaka-scrim-container',
    'shaka-play-button-container',
    'shaka-controls-container',
  ].some(className => target.classList.contains(className))
}

const mobileAdjustments = createMobilePlayerAdjustments({
  // iOS sets the device brightness, which has no override to hand back.
  systemBrightness: !process.env.IS_IOS,
  // Swipes adjust the speed like the slider.
  getPlaybackRateOptions: () => ({ maximum: maxVideoPlaybackRate.value, step: PLAYBACK_RATE_SLIDER_STEP }),
  async read(action) {
    if (action === 'speed') {
      cancelTemporaryPlaybackRateHolds()
      return getCurrentPlaybackRate()
    }
    if (action === 'brightness') {
      const { ScreenBrightness } = await import('@capacitor-community/screen-brightness')
      return (await ScreenBrightness.getBrightness()).brightness
    }
    return await getDeviceMediaVolume()
  },
  async write(action, value) {
    if (action === 'speed') {
      applyPlaybackRate(value, false)
    } else if (action === 'brightness') {
      const { ScreenBrightness } = await import('@capacitor-community/screen-brightness')
      await ScreenBrightness.setBrightness({ brightness: value })
    } else {
      const { Volume } = await import('@capawesome/capacitor-volume')
      await Volume.setVolume({ volume: value })
    }
  },
  onChange(action, value) {
    // applyPlaybackRate already shows the multiplier OSD. Like it, the
    // brightness and volume OSDs show only their icon and value.
    if (action === 'speed') return
    if (value === SYSTEM_BRIGHTNESS) {
      showValueChange(t('Global.Auto'), 'sun', { revealControls: false })
      return
    }
    showValueChange(`${Math.round(value * 100)}%`, action === 'brightness' ? 'sun' : 'volume-high', { revealControls: false, level: value })
  },
  onError(error) {
    console.error('Mobile player adjustment failed', error)
    showToast({ message: t('Settings.Player Settings.Swipe Gestures.Unavailable'), icon: ['fas', 'circle-exclamation'] })
  },
})

// A held seek key or a run of double taps seeks once it ends, instead of
// skipping through the video meanwhile, and previews its target on the seek bar.
/** @type {import('vue').ShallowRef<{ time: number, live: boolean } | null>} */
const pendingSeek = shallowRef(null)
/**
 * The key whose release ends a held seek.
 * @type {string | null}
 */
let heldSeekKey = null
// While a gesture or a held key seeks, the controls show only the seek bar,
// and keep doing so afterwards until they show again or the video pauses. Hiding
// keeps the state, so that the other controls do not fade in while they fade out.
const seekOnlyControls = ref(false)

const {
  cancelMobileFullscreenGesture,
  consumeMobileTitleClickSuppression,
  dismissMobileMiniPlayer,
  finishMobileFullscreenGesture,
  getMobileTapDirection,
  handleMobilePlayerSurfaceClick,
  handleMobilePlayerTouchEnd,
  handleMobilePlayerTouchMove,
  handleStoppedPlayerTouchEnd,
  invalidateMobileTwoFingerTap,
  isMobileTwoFingerTapCandidate,
  mobileFullscreenSwipeSettling,
  mobileFullscreenSwiping,
  mobileMiniPlayerDismissSettling,
  mobileSeekPreview,
  mobileSeekPreviewActive,
  moveMobileFullscreenGesture,
  releaseMobileFullscreenSwipe,
  startMobileFullscreenGesture,
  trackMobileTwoFingerTap,
} = useMobileFullscreenGestures({
  getContainer: () => container.value,
  getControls: () => ui?.getControls(),
  getSeekState: () => {
    if (!video.value || !canSeek()) return null
    const { start, end } = player.seekRange()
    const time = pendingSeek.value?.time ?? video.value.currentTime
    return Number.isFinite(start) && Number.isFinite(end) && Number.isFinite(time) && end > start
      ? { time, start, end }
      : null
  },
  seekToTime: time => {
    if (!video.value || !canSeek()) return
    // WebView can mark VOD ended within its last frame, even before duration.
    const target = !player.isDynamic() && time === video.value.duration
      ? Math.max(0, time - 0.1)
      : time
    pendingSeek.value = null
    seekBySeconds(target - video.value.currentTime, true, false, false)
  },
  commitPendingSeek,
  showAllControls,
  isFullscreenActive: () => isNativeFullscreenActive() || androidRotationFullscreen,
  isFullscreenMetadataShown: () => showFullscreenMetadata.value,
  isFullscreenSwipeEnabled: () => enableMobileFullscreenSwipe.value,
  isSeekSwipeEnabled: () => store.getters.getEnableMobileFullscreenSeek,
  isPlaybackEnded: () => video.value?.ended === true,
  isPlayerSurfaceTarget,
  isScrollMiniPlayerActive: () => scrollMiniPlayerActive.value,
  isShortsPlayer: () => props.shortsPlayer,
  seekOnDoubleTap: seconds => {
    if (!canSeek()) return 0
    const multiplier = seekIntervalMultiplyByPlaybackRate.value ? getCurrentPlaybackRate() : 1
    const distance = seconds * multiplier
    seekBySeconds(distance, true, false, false, true)
    return distance
  },
  isTwoFingerTapEnabled: mobileChapterTapsEnabled,
  onTwoFingerDoubleTap: direction => {
    const index = navigateChapters(direction > 0 ? 'next' : 'restart')
    if (index === null) return false
    showValueChange(props.chapters[index].title, direction > 0 ? 'forward-step' : 'backward-step', { revealControls: false })
    return true
  },
  getSwipeAction: side => process.env.IS_CAPACITOR
    ? store.getters[side === 'left' ? 'getMobileLeftSwipeAction' : 'getMobileRightSwipeAction']
    : 'disabled',
  getAnimationSpeedMultiplier: () => getAnimationSpeedMultiplier(store.getters.getAnimationSpeed),
  holdPageGesture,
  adjustments: mobileAdjustments,
  miniPlayerDrag: {
    canDismiss: () => mobileMiniBarCanDismiss.value && !mobileMiniBarControlsDisabled.value,
    canSkip: direction => (direction > 0 ? props.canSkipNext : props.canSkipPrevious) && !mobileMiniBarControlsDisabled.value,
    skip: direction => emit(direction > 0 ? 'skip-to-next' : 'skip-to-prev'),
    dismiss: () => dismissCrossTabMiniPlayer(),
    dismissDuration: () => isReducedMotionEnabled() ? 0 : 140 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed),
    begin: (restoring, startTime) => beginScrollMiniPlayerDrag(restoring, startTime),
    move: (x, y) => moveScrollMiniPlayerDrag(x, y),
    distance: () => getScrollMiniPlayerDragDistance(),
    finish: commit => finishScrollMiniPlayerDrag(commit),
    restore: () => restoreScrollMiniPlayerFromTap(),
    cancel: () => cancelScrollMiniPlayerDrag(),
  },
  setFullscreenMetadata,
  setShowUiOnPaused,
  showOverlayControls,
  togglePlayerFullScreen: () => {
    finishAndroidFullscreenExit(true)
    if (androidRotationFullscreen) {
      exitAndroidRotationFullscreen()
      return
    }
    return ui?.getControls().toggleFullScreen()
  },
})

const seekPreviewTime = computed(() => mobileSeekPreview.value?.time ?? pendingSeek.value?.time ?? null)

watch([
  seekPreviewTime,
  // Only the swipe shows a thumbnail. The other seeks show their offset instead.
  () => mobileSeekPreview.value !== null && store.getters.getShowMobileSeekPreview,
], ([time, showPreview]) => {
  if (time !== null) {
    seekOnlyControls.value = true
  } else if (video.value?.paused) {
    // Paused controls stay shown, so bring back the play button right away.
    seekOnlyControls.value = false
  }
  ui?.getControls().dispatchEvent(new shaka.util.FakeEvent('seekpreviewchange', { time, showPreview }))
})

watch([shakaControlsShown, playerPaused], ([shown, paused], [wasShown]) => {
  // Controls that show again, or stay shown while paused, show all of them.
  if (((shown && !wasShown) || paused) && seekPreviewTime.value === null) seekOnlyControls.value = false
})

/**
 * Shows the other controls again after a seek, when the viewer asks for them.
 */
function showAllControls() {
  if (seekPreviewTime.value === null) seekOnlyControls.value = false
}

function resetMobileAdjustments(preserveGesture = false) {
  if (!preserveGesture) cancelMobileFullscreenGesture()
  mobileAdjustments.reset()
}

/** @type {number | null} */
let temporaryPlaybackRatePointerId = null
let temporaryPlaybackRatePointerStart = { x: 0, y: 0 }
let temporaryPlaybackRatePointerCancelled = false
let suppressTemporaryPlaybackRateClick = false

/**
 * @param {PointerEvent} event
 */
function handleTemporaryPlaybackRatePointerDown(event) {
  if (
    !['mouse', 'touch'].includes(event.pointerType) ||
    event.button !== 0 ||
    !event.isPrimary ||
    event.ctrlKey ||
    event.metaKey ||
    useVrMode.value ||
    !holdPlaybackRateMultiplier.value ||
    temporaryPlaybackRatePointerId !== null ||
    !isPlayerSurfaceTarget(event.target)
  ) {
    return
  }

  temporaryPlaybackRatePointerId = event.pointerId
  temporaryPlaybackRatePointerStart = { x: event.clientX, y: event.clientY }
  temporaryPlaybackRatePointerCancelled = false
  suppressTemporaryPlaybackRateClick = false
  startTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
}

/**
 * @param {PointerEvent} event
 */
function handleTemporaryPlaybackRatePointerUp(event) {
  if (event.pointerId !== temporaryPlaybackRatePointerId) {
    return
  }

  const wasActive = isTemporaryPlaybackRateSourceActive(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
  finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)

  temporaryPlaybackRatePointerId = null
  suppressTemporaryPlaybackRateClick = wasActive || temporaryPlaybackRatePointerCancelled
  temporaryPlaybackRatePointerCancelled = false

  if (suppressTemporaryPlaybackRateClick) {
    setTimeout(() => {
      suppressTemporaryPlaybackRateClick = false
    }, event.pointerType === 'touch' ? 350 : 0)
  }
}

/** @param {TouchEvent} event */
function handlePlayerTouchEnd(event) {
  // Fullscreen gestures send a synthetic container touchend to restart
  // Shaka's idle timer. Only suppress the real post-hold touch event.
  if (suppressTemporaryPlaybackRateClick && event.isTrusted) {
    event.preventDefault()
    event.stopImmediatePropagation()
    // A drag that canceled the hold showed the controls
    handleStoppedPlayerTouchEnd()
    return
  }
  handleMobilePlayerTouchEnd(event)

  // Center buttons stay tappable while they start fading out (see
  // FtShakaVideoPlayer.css), and Shorts keep the seek bar with its note
  // markers visible. Shaka treats a touch that ends while its controls are
  // hidden as a tap that only reveals them and cancels the button's click.
  if (
    !event.defaultPrevented &&
    isCapacitorMobilePlayer() &&
    event.target instanceof Element &&
    event.target.closest('.shaka-big-buttons-container > button, .timestampNoteMarker') &&
    !ui?.getControls()?.isOpaque()
  ) {
    event.stopPropagation()
  }
}

/** @param {MouseEvent} event */
function handlePlayerContextMenu(event) {
  if (isCapacitorMobilePlayer() && isPlayerSurfaceTarget(event.target)) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
}

/**
 * @param {PointerEvent} event
 */
function handleTemporaryPlaybackRatePointerLeave(event) {
  if (event.pointerId !== temporaryPlaybackRatePointerId) {
    return
  }

  temporaryPlaybackRatePointerCancelled = true
  finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
}

/**
 * @param {PointerEvent} event
 */
function handleTemporaryPlaybackRatePointerCancel(event) {
  if (event.pointerId !== temporaryPlaybackRatePointerId) {
    return
  }

  finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
  temporaryPlaybackRatePointerId = null
  temporaryPlaybackRatePointerCancelled = false
}

/**
 * @param {MouseEvent} event
 */
function handleTemporaryPlaybackRateClick(event) {
  if (!suppressTemporaryPlaybackRateClick) {
    return
  }

  suppressTemporaryPlaybackRateClick = false
  event.preventDefault()
  event.stopImmediatePropagation()
}

/** @param {MouseEvent} event */
function handleVrSurfaceClick(event) {
  if (!useVrMode.value || !isPlayerSurfaceTarget(event.target)) return

  const dragged = vrClickDragged
  vrClickPointerId = null
  vrClickDragged = false
  if (dragged) return

  // Shaka skips its usual surface play/pause handler while VR is active.
  if (video.value.paused) {
    playMedia(video.value)
  } else {
    video.value.pause()
  }
}

/**
 * @param {HTMLElement} seekBarContainer
 */
function getChapterPreview(seekBarContainer) {
  if (!container.value) return null

  let chapterPreview = container.value.querySelector('.ft-chapter-preview')

  if (!chapterPreview) {
    chapterPreview = document.createElement('div')
    chapterPreview.className = 'ft-chapter-preview'
    chapterPreview.dir = 'auto'
  }

  if (chapterPreview.parentElement !== seekBarContainer) {
    seekBarContainer.appendChild(chapterPreview)
  }

  return chapterPreview
}

/**
 * @param {MouseEvent} event
 */
function handleSeekBarMouseMove(event) {
  // The listener is bound to the seek bar container itself, so there is no
  // need to look it up again on every one of these very frequent events.
  const seekBarContainer = event.currentTarget
  if (!seekBarContainer || !player) return

  const rect = seekBarContainer.getBoundingClientRect()
  const { start, end } = player.seekRange()
  const offsetX = event.clientX - rect.left
  showChapterPreview(seekBarContainer, start + (end - start) * Math.max(0, Math.min(1, offsetX / rect.width)), offsetX, rect)
}

/**
 * @param {HTMLElement} seekBarContainer
 * @param {number} hoverTime
 * @param {number} offsetX the preview's center within the seek bar container
 * @param {DOMRect} [seekBarRect]
 */
function showChapterPreview(seekBarContainer, hoverTime, offsetX, seekBarRect = null) {
  if (!container.value || !player) return

  if (props.chapters.length === 0) {
    const chapterPreview = container.value.querySelector('.ft-chapter-preview')
    if (chapterPreview) {
      chapterPreview.style.display = 'none'
    }

    return
  }

  const chapterPreview = getChapterPreview(seekBarContainer)
  if (!chapterPreview) return

  const rect = seekBarRect ?? seekBarContainer.getBoundingClientRect()
  if (rect.width === 0) {
    chapterPreview.style.display = 'none'
    return
  }

  const chapter = props.chapters.find((candidate, index) => {
    return hoverTime >= candidate.startSeconds &&
      (candidate.endSeconds === null
        ? (index === props.chapters.length - 1 || hoverTime < props.chapters[index + 1].startSeconds)
        : hoverTime < candidate.endSeconds ||
          (index === props.chapters.length - 1 && hoverTime === candidate.endSeconds))
  })

  if (!chapter) {
    chapterPreview.style.display = 'none'
    return
  }

  // Batch geometry reads before mutating chapterPreview styles to avoid
  // repeated forced synchronous layouts on every mousemove.
  const playerRect = container.value.getBoundingClientRect()
  const thumbContainer = seekBarContainer.querySelector('.shaka-player-ui-thumbnail-container')
  let bottomPx
  if (thumbContainer && window.getComputedStyle(thumbContainer).visibility === 'visible') {
    const thumbRect = thumbContainer.getBoundingClientRect()
    if (thumbRect.width > 0 && thumbRect.height > 0) {
      bottomPx = rect.bottom - thumbRect.top + 8
    }
  }
  if (bottomPx == null || !Number.isFinite(bottomPx)) {
    bottomPx = seekBarContainer.offsetHeight + 8
  }

  const maxFromSeekBar = rect.width - 8
  const maxFromPlayer = playerRect.width - 16
  const maxW = Math.max(
    Math.min(
      maxFromSeekBar,
      maxFromPlayer,
      getViewportWidth() - 24
    ),
    0
  )

  // The player clips its overflow, so short players get fewer than three lines,
  // and the title overlaps the thumbnail when not even one line fits above it.
  // Compute space above the preview's bottom edge directly from the geometry
  // already read instead of writing bottom and reading back getBoundingClientRect().
  const spaceAbove = rect.bottom - bottomPx - playerRect.top - 4
  const oneLineHeight = CHAPTER_PREVIEW_PADDING_BLOCK + CHAPTER_PREVIEW_LINE_HEIGHT
  const finalBottomPx = spaceAbove < oneLineHeight
    ? bottomPx - (oneLineHeight - spaceAbove)
    : bottomPx
  const lines = Math.max(1, Math.min(3, Math.floor((spaceAbove - CHAPTER_PREVIEW_PADDING_BLOCK) / CHAPTER_PREVIEW_LINE_HEIGHT)))

  const maxWValue = `${maxW}px`
  const bottomValue = `${finalBottomPx}px`
  const linesValue = `${lines}`

  if (chapterPreview.textContent !== chapter.title) {
    chapterPreview.textContent = chapter.title
  }
  if (chapterPreview.style.display !== '') {
    chapterPreview.style.display = ''
  }
  if (chapterPreview.style.getPropertyValue('--ft-chapter-preview-max-width') !== maxWValue) {
    chapterPreview.style.setProperty('--ft-chapter-preview-max-width', maxWValue)
  }
  if (chapterPreview.style.bottom !== bottomValue) {
    chapterPreview.style.bottom = bottomValue
  }
  if (chapterPreview.style.getPropertyValue('--ft-chapter-preview-lines') !== linesValue) {
    chapterPreview.style.setProperty('--ft-chapter-preview-lines', linesValue)
  }

  const previewWidth = chapterPreview.offsetWidth
  const minX = previewWidth / 2
  const maxX = rect.width - (previewWidth / 2)
  const clampedX = Math.max(minX, Math.min(maxX, offsetX))

  chapterPreview.style.left = `${clampedX}px`
}

function handleSeekBarMouseLeave() {
  if (!container.value) return

  const chapterPreview = container.value.querySelector('.ft-chapter-preview')

  if (chapterPreview) {
    chapterPreview.style.display = 'none'
  }
}

/**
 * @param {MouseEvent} event
 */
function handleSeekBarTooltipMouseMove(event) {
  if (!container.value || !player) return

  const seekBarContainer = event.currentTarget
  if (!seekBarContainer) return

  const rect = seekBarContainer.getBoundingClientRect()
  if (rect.width === 0) return

  const seekRange = player.seekRange()
  const duration = seekRange.end - seekRange.start
  if (!Number.isFinite(duration) || duration <= 0) return

  const offsetX = event.clientX - rect.left
  const percentage = Math.max(0, Math.min(1, offsetX / rect.width))
  const hoverTime = seekRange.start + (duration * percentage)
  updateSeekBarTooltip(seekBarContainer, hoverTime, duration / rect.width)
}

function handleSeekBarValueChange(event) {
  const seekBarContainer = container.value?.querySelector('.shaka-seek-bar-container')
  if (!seekBarContainer || !player) return
  const width = seekBarContainer.getBoundingClientRect().width
  const { start, end } = player.seekRange()
  if (width > 0) updateSeekBarTooltip(seekBarContainer, event.time, (end - start) / width)
  // Precise seeking keeps its time off the pointer's spot on the seek bar.
  if (event.chapterX != null) showChapterPreview(seekBarContainer, event.time, event.chapterX)
}

/**
 * Shaka previews keyboard seeks on a timer it starts on keydown, replacing the tooltip text.
 * Run after it, so the labels stay.
 * @param {KeyboardEvent} event
 */
function handleSeekBarKeyDown(event) {
  const seekBarContainer = event.currentTarget.closest('.shaka-seek-bar-container')
  setTimeout(() => {
    const previous = seekBarTooltipLabels.get(seekBarContainer?.querySelector('.shaka-player-ui-thumbnail-time'))
    if (!player || !previous) return
    updateSeekBarTooltip(seekBarContainer, Number(event.target.value), previous.secondsPerPixel)
  })
}

function updateSeekBarTooltip(seekBarContainer, hoverTime, secondsPerPixel) {
  const thumbnailTime = seekBarContainer.querySelector('.shaka-player-ui-thumbnail-time')
  if (!thumbnailTime) return
  const sponsorBlockLabel = getSponsorBlockSeekBarTooltipLabel(hoverTime, secondsPerPixel)
  const popularityLabel = !hidePopularityGraph.value && !isLive.value && isMostReplayed(props.popularityMarkers, hoverTime)
    ? t('Video.Player.Most Replayed')
    : ''
  const tooltipLabel = [popularityLabel, sponsorBlockLabel].filter(Boolean).join(' · ')
  const currentText = thumbnailTime.textContent ?? ''
  const previous = seekBarTooltipLabels.get(thumbnailTime)
  // Reuse the base only while our last write remains intact. Shaka may have
  // replaced it with a new timestamp and chapter title between updates.
  const baseText = previous?.text === currentText ? previous.baseText : currentText
  const text = tooltipLabel ? `${baseText} · ${tooltipLabel}` : baseText
  if (text !== currentText) thumbnailTime.textContent = text
  seekBarTooltipLabels.set(thumbnailTime, { baseText, text, hoverTime, secondsPerPixel })
}

function handleSeekBarInput(event) {
  // Keys that move the bar send an input event. Others, such as a held seek
  // shortcut while the bar has the focus, keep adding up.
  if (event.type === 'keydown') return
  // Leaving the bar without scrubbing it, such as when the D-pad moves on during a held seek, keeps that seek.
  if (event.type === 'blur' && !seekBarMouseDown && !resumeAutoplayAfterSeek) return
  accumulatedSeekSeconds = 0
  pendingSeek.value = null
  if (event.type === 'pointerdown') return
  if (!event.target.matches('.shaka-seek-bar') || event.target.disabled) return
  // Shaka's range control writes currentTime directly. A newer timeline
  // action must supersede a chapter seek queued before metadata was ready.
  if (event.type === 'mousedown') seekBarMouseDown = true
  if (event.type === 'mousedown' || event.type === 'touchstart') {
    seekHistoryJump = null
    // Shaka pauses while scrubbing, which cancels native autoplay before
    // the first frame. Remember that intent until the interaction ends.
    resumeAutoplayAfterSeek = video.value.autoplay && !videoLayoutReady.value && !initialAutoplayCanceled
  }
  rememberSeekPosition(Number(event.target.value), true)
  if (event.type === 'touchend' || event.type === 'touchcancel' || event.type === 'blur') {
    seekBarMouseDown = false
    restoreSeekAutoplay()
  }
}

function handleSeekBarMouseChange(event) {
  if (!seekBarMouseDown) return
  if (event.type === 'mouseup') seekBarMouseDown = false
  rememberSeekPosition(ui.getControls().getDisplayTime(), true)
  if (event.type === 'mouseup') restoreSeekAutoplay()
}

function restoreSeekAutoplay() {
  const shouldResume = resumeAutoplayAfterSeek
  resumeAutoplayAfterSeek = false
  const mediaElement = video.value
  if (shouldResume && !initialAutoplayCanceled && mediaElement?.autoplay && mediaElement.paused) {
    mediaElement.play().catch(() => {})
  }
}

function handleSeekBarWindowBlur() {
  if (!seekBarMouseDown) return
  // End Shaka's drag even when the mouse release happens outside the window.
  container.value?.querySelector('.shaka-seek-bar')?.blur()
}

function setupChapterPreview() {
  if (!container.value) return

  const seekBarContainer = container.value.querySelector('.shaka-seek-bar-container')
  if (!seekBarContainer) return

  for (const event of ['pointerdown', 'keydown', 'input']) {
    seekBarContainer.removeEventListener(event, handleSeekBarInput, true)
    seekBarContainer.addEventListener(event, handleSeekBarInput, true)
  }
  const seekBar = seekBarContainer.querySelector('.shaka-seek-bar')
  if (seekBar) {
    // Run after Shaka updates its value; it stops propagation for these events.
    for (const event of ['mousedown', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'blur']) {
      seekBar.removeEventListener(event, handleSeekBarInput)
      seekBar.addEventListener(event, handleSeekBarInput)
    }
    seekBar.removeEventListener('mouseup', handleSeekBarMouseChange)
    seekBar.addEventListener('mouseup', handleSeekBarMouseChange)
  }
  for (const event of ['mousemove', 'mouseup']) {
    document.removeEventListener(event, handleSeekBarMouseChange)
    document.addEventListener(event, handleSeekBarMouseChange)
  }
  seekBarContainer.removeEventListener('mousemove', handleSeekBarMouseMove)
  seekBarContainer.removeEventListener('mouseleave', handleSeekBarMouseLeave)
  seekBarContainer.addEventListener('mousemove', handleSeekBarMouseMove)
  seekBarContainer.addEventListener('mouseleave', handleSeekBarMouseLeave)
}

function setupSeekBarTooltip() {
  if (!container.value) return

  const seekBarContainer = container.value.querySelector('.shaka-seek-bar-container')
  if (!seekBarContainer) return

  seekBarContainer.removeEventListener('mousemove', handleSeekBarTooltipMouseMove)
  seekBarContainer.addEventListener('mousemove', handleSeekBarTooltipMouseMove)
  const seekBar = seekBarContainer.querySelector('.shaka-seek-bar')
  seekBar?.removeEventListener('keydown', handleSeekBarKeyDown)
  seekBar?.addEventListener('keydown', handleSeekBarKeyDown)
  const controls = ui.getControls()
  controls.removeEventListener('seekbarvaluechange', handleSeekBarValueChange)
  controls.addEventListener('seekbarvaluechange', handleSeekBarValueChange)
}

function refreshPopularityGraph() {
  const seekBarContainer = container.value?.querySelector('.shaka-seek-bar-container')
  if (!seekBarContainer) return
  try {
    addPopularityGraph(seekBarContainer)
  } finally {
    // The graph moves the seek preview, which measures it again.
    seekBarContainer.dispatchEvent(new Event('ft-seek-bar-layout-change'))
  }
}

/** @param {HTMLElement} seekBarContainer */
function addPopularityGraph(seekBarContainer) {
  seekBarContainer.querySelector('.ft-popularity-graph')?.remove()
  seekBarContainer.classList.remove('ft-has-popularity')
  const thumbnailTime = seekBarContainer.querySelector('.shaka-player-ui-thumbnail-time')
  const preview = seekBarTooltipLabels.get(thumbnailTime)
  if (preview) updateSeekBarTooltip(seekBarContainer, preview.hoverTime, preview.secondsPerPixel)
  if (hidePopularityGraph.value || !hasLoaded.value || isLive.value || !player) return

  const path = createPopularityPath(props.popularityMarkers, player.seekRange())
  if (!path) return
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.classList.add('ft-popularity-graph')
  svg.setAttribute('viewBox', '0 0 1000 40')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('role', 'img')
  const peak = props.popularityMarkers.reduce((peak, marker) => marker.intensity > peak.intensity ? marker : peak)
  svg.setAttribute('aria-label', `${t('Video.Player.Most Replayed')}: ${formatDurationAsTimestamp(peak.startSeconds)}`)
  const area = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  area.setAttribute('d', path)
  svg.appendChild(area)
  seekBarContainer.appendChild(svg)
  seekBarContainer.classList.add('ft-has-popularity')
}

watch([() => props.popularityMarkers, hasLoaded, isLive, hidePopularityGraph, () => t('Video.Player.Most Replayed')], refreshPopularityGraph, { flush: 'post' })

function addUICustomizations() {
  /** @type {HTMLDivElement} */
  const controlsContainer = ui.getControls().getControlsContainer()
  observeFullscreenControlsVisibility(controlsContainer)
  syncPlaybackRateToggleState()

  const controls = ui.getControls()
  controls.removeEventListener('submenuopen', handleSubMenuOpen)
  controls.removeEventListener('submenuclose', handleSubMenuClose)
  controls.addEventListener('submenuopen', handleSubMenuOpen)
  controls.addEventListener('submenuclose', handleSubMenuClose)
  cleanupControlStates?.()
  cleanupControlStates = mirrorControlStates(container.value, controlsContainer)

  controlsContainer.removeEventListener('wheel', handleControlsContainerWheel)
  controlsContainer.removeEventListener('click', handleControlsContainerClick, true)
  controlsContainer.removeEventListener('pointerdown', handleTemporaryPlaybackRatePointerDown, true)
  controlsContainer.removeEventListener('pointerleave', handleTemporaryPlaybackRatePointerLeave)
  controlsContainer.removeEventListener('click', handleTemporaryPlaybackRateClick, true)
  controlsContainer.removeEventListener('click', handleVrSurfaceClick, true)
  controlsContainer.removeEventListener('mousedown', handleFullscreenTitleMouseDown, true)
  controlsContainer.removeEventListener('dblclick', handleControlsContainerDoubleClick, true)

  controlsContainer.addEventListener('pointerdown', handleTemporaryPlaybackRatePointerDown, true)
  controlsContainer.addEventListener('pointerleave', handleTemporaryPlaybackRatePointerLeave)
  controlsContainer.addEventListener('click', handleTemporaryPlaybackRateClick, true)
  controlsContainer.addEventListener('click', handleVrSurfaceClick, true)
  controlsContainer.addEventListener('mousedown', handleFullscreenTitleMouseDown, true)
  controlsContainer.addEventListener('dblclick', handleControlsContainerDoubleClick, true)

  if (!useVrMode.value) {
    if (videoVolumeMouseScroll.value || videoSkipMouseScroll.value || videoPlaybackRateMouseScroll.value) {
      controlsContainer.addEventListener('wheel', handleControlsContainerWheel)
    }

    if (videoPlaybackRateMouseScroll.value) {
      controlsContainer.addEventListener('click', handleControlsContainerClick, true)
    }
  }

  // Chromium moves a touch onto the nearest element within the finger's reach
  // that responds to taps, unless the touched element responds itself. Over
  // the video, the touched element is the controls container, which contains
  // the seek bar, so a touch just above the seek bar of a short player seeked
  // instead of starting a swipe. This surface below the controls responds to
  // taps itself, which keeps such touches on the video. Its events bubble to
  // the controls container like before.
  controlsContainer.querySelector(':scope > .playerTouchSurface')?.remove()
  const touchSurface = document.createElement('div')
  touchSurface.className = 'playerTouchSurface'
  touchSurface.addEventListener('click', () => {})
  controlsContainer.prepend(touchSurface)

  // title overlay when the video fills the screen or window
  // placing this inside the controls container so that we can fade it in and out at the same time as the controls
  fullscreenTitleOverlay = document.createElement('h1')
  fullscreenTitleOverlay.textContent = props.title
  fullscreenTitleOverlay.className = 'playerFullscreenTitleOverlay shaka-no-propagation shaka-show-controls-on-mouse-over'
  fullscreenTitleOverlay.dir = 'auto'
  if (props.externalUrl) {
    fullscreenTitleOverlay.classList.add('passiveTitle')
  } else {
    fullscreenTitleOverlay.role = 'button'
    fullscreenTitleOverlay.tabIndex = 0
    fullscreenTitleOverlay.ariaLabel = `${t('Video.Metadata', 'Video information')}: ${props.title}`
    fullscreenTitleOverlay.ariaExpanded = String(showFullscreenMetadata.value)

    const toggleFullscreenMetadata = (event) => {
      event.stopPropagation()
      if (event instanceof MouseEvent) {
        if (consumeMobileTitleClickSuppression()) {
          event.preventDefault()
          return
        }
        rememberFullscreenTitleClick(event)
      }
      if (props.shortsPhonePanels) requestShortsPhonePanel('metadata')
      else setFullscreenMetadata(!showFullscreenMetadata.value)
    }
    fullscreenTitleOverlay.addEventListener('click', toggleFullscreenMetadata)
    fullscreenTitleOverlay.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') {
        return
      }
      event.preventDefault()
      toggleFullscreenMetadata(event)
    })
  }
  controlsContainer.appendChild(fullscreenTitleOverlay)

  if (hasLoaded.value && props.chapters.length > 0) {
    createChapterMarkers()
  }
  refreshAbRepeatMarkers()
  refreshTimestampNoteMarkers()

  setupChapterPreview()
  setupSeekBarTooltip()
  refreshPopularityGraph()

  const fullscreenButton = controlsContainer.querySelector('.shaka-fullscreen-button')
  if (fullscreenButton instanceof HTMLElement) {
    fullscreenButton.removeEventListener('click', handleFullscreenButtonClick, true)
    fullscreenButton.addEventListener('click', handleFullscreenButtonClick, true)
  }
  syncFullscreenButtonState()

  if (useSponsorBlock.value && (sponsorBlockSegments.length > 0 || sponsorBlockCompleteDraftSegments.value.length > 0)) {
    refreshSponsorBlockMarkers()
  }

  updateSponsorBlockSubmissionState()
  setupAdaptiveControlPanelLayout()
  setupOverflowMenuLayout(controlsContainer)
  controlsRebuilds.value++
}

/**
 * The overflow menu and its submenus are rebuilt from scratch whenever the
 * UI is configured, so they need their scrollbars and their height tracking
 * back every time.
 *
 * @param {HTMLElement} controlsContainer
 */
function setupOverflowMenuLayout(controlsContainer) {
  cleanupPhoneOptionsMenu?.()
  cleanupPhoneOptionsMenu = null
  cleanupSubmenuScrolling?.()
  cleanupSubmenuScrolling = null
  overflowMenuResizeObserver?.disconnect()
  overflowMenuResizeObserver = null
  overflowMenuMutationObserver?.disconnect()
  overflowMenuMutationObserver = null
  if (overflowMenuTitleFrame !== null) {
    cancelAnimationFrame(overflowMenuTitleFrame)
    overflowMenuTitleFrame = null
  }
  overflowMenuIdleHeight = 0

  if (overflowMenuElement) {
    removeOverlayScrollbars(overflowMenuElement)
  }

  const menu = controlsContainer.querySelector('.shaka-overflow-menu')
  overflowMenuElement = menu instanceof HTMLElement ? menu : null
  if (!overflowMenuElement) {
    return
  }

  menu.classList.toggle('ft-menu-grid', usePlayerMenuGrid.value)

  for (const label of menu.querySelectorAll('[data-ft-overflow-title]')) {
    label.removeAttribute('title')
    delete label.dataset.ftOverflowTitle
  }

  // Including the submenus of menu groups. Caption timing has controls
  // rather than options, so it keeps its own layout.
  const submenus = menu.querySelectorAll('.shaka-sub-menu:not(.ft-caption-timing-menu)')
  for (const submenu of submenus) {
    const isListMenu = submenu.classList.contains('ft-caption-list-menu')
    submenu.classList.toggle('ft-menu-grid', usePlayerMenuGrid.value && !isListMenu)
    submenu.querySelector('.ft-caption-list-options')
      ?.classList.toggle('ft-menu-grid', usePlayerMenuGrid.value)
  }

  addOverlayScrollbars(menu)
  const cleanupOverflowSubmenus = setupSubmenuScrolling(menu, ui.getControls())
  const cleanupControlBarMenus = setupSubmenuScrolling(controlsContainer, ui.getControls(), CONTROL_BAR_MENUS)
  const cleanupMenuTransitions = setupMenuTransitions(menu, ui.getControls())
  cleanupSubmenuScrolling = () => {
    cleanupOverflowSubmenus()
    cleanupControlBarMenus()
    cleanupMenuTransitions()
  }
  cleanupPhoneOptionsMenu = setupPhoneOptionsMenu(menu, ui.getControls(), t)

  if (!usePlayerMenuGrid.value) {
    menu.style.minBlockSize = ''
    return
  }

  overflowMenuMutationObserver = new MutationObserver(() => {
    scheduleOverflowMenuLabelTitles(menu)
  })
  overflowMenuMutationObserver.observe(menu, {
    attributeFilter: ['class'],
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  })

  // Opening a submenu replaces the tiles, which would otherwise resize the
  // popup around them. Remember how tall the menu is while its own tiles are
  // shown, so that a shorter submenu only leaves empty space below itself.
  // Its border box, unlike its bounding box, isn't scaled while it opens.
  overflowMenuResizeObserver = new ResizeObserver((entries) => {
    scheduleOverflowMenuLabelTitles(menu)

    if (menu.querySelector(':scope > .shaka-sub-menu:not(.shaka-hidden)')) {
      return
    }

    overflowMenuIdleHeight = entries.at(-1).borderBoxSize[0].blockSize
  })
  overflowMenuResizeObserver.observe(menu)

  const controls = ui.getControls()
  controls.removeEventListener('submenuopen', keepOverflowMenuHeight)
  controls.removeEventListener('submenuclose', releaseOverflowMenuHeight)
  controls.addEventListener('submenuopen', keepOverflowMenuHeight)
  controls.addEventListener('submenuclose', releaseOverflowMenuHeight)
  scheduleOverflowMenuLabelTitles(menu)
}

/**
 * Schedule title measurements after Shaka has finished updating the menu.
 *
 * @param {HTMLElement} menu
 */
function scheduleOverflowMenuLabelTitles(menu) {
  if (!isActiveTab.value || menu.classList.contains('shaka-hidden') || overflowMenuTitleFrame !== null) {
    return
  }

  overflowMenuTitleFrame = requestAnimationFrame(() => {
    overflowMenuTitleFrame = null
    updateOverflowMenuLabelTitles(menu)
  })
}

/**
 * Add a native tooltip only when a visible player-menu label is clipped.
 *
 * @param {HTMLElement} menu
 */
function updateOverflowMenuLabelTitles(menu) {
  if (!menu.isConnected || !isActiveTab.value || menu.classList.contains('shaka-hidden')) {
    return
  }
  for (const label of menu.querySelectorAll('.ft-menu-grid button span')) {
    const isVisible = label.clientWidth > 0 && label.clientHeight > 0
    const isClipped = isVisible && (
      label.scrollWidth > label.clientWidth || label.scrollHeight > label.clientHeight
    )

    if (isClipped && (!label.hasAttribute('title') || 'ftOverflowTitle' in label.dataset)) {
      label.title = label.textContent.trim()
      label.dataset.ftOverflowTitle = ''
    } else if (!isClipped && 'ftOverflowTitle' in label.dataset) {
      label.removeAttribute('title')
      delete label.dataset.ftOverflowTitle
    }
  }
}

function keepOverflowMenuHeight() {
  const menu = container.value?.querySelector('.shaka-overflow-menu')
  if (menu instanceof HTMLElement && overflowMenuIdleHeight > 0) {
    menu.style.minBlockSize = `${overflowMenuIdleHeight}px`
  }
  if (menu instanceof HTMLElement) {
    scheduleOverflowMenuLabelTitles(menu)
  }
}

function releaseOverflowMenuHeight() {
  const menu = container.value?.querySelector('.shaka-overflow-menu')
  if (menu instanceof HTMLElement) {
    menu.style.minBlockSize = ''
    scheduleOverflowMenuLabelTitles(menu)
  }
}

watch(uiConfig, (newValue) => {
  if (ui && JSON.stringify(newValue) !== appliedUiConfigKey) {
    configureUI()
  }
})

// The menu is only rebuilt when the UI configuration changes, so switching
// the layout has to reach the existing one.
watch(usePlayerMenuGrid, () => {
  if (ui) {
    setupOverflowMenuLayout(ui.getControls().getControlsContainer())
  }
})

watch(() => store.getters.getAppFont, async () => {
  if (!ui) return
  // Resolve the new font before waiting for its glyphs to finish loading.
  container.value?.getBoundingClientRect()
  await document.fonts.ready
  const controlPanel = container.value?.querySelector('.shaka-controls-button-panel')
  if (controlPanel instanceof HTMLElement) {
    scheduleControlPanelLayout(controlPanel)
  }
  if (overflowMenuElement) {
    scheduleOverflowMenuLabelTitles(overflowMenuElement)
  }
}, { flush: 'post' })

// Reapply any reconfigure that was deferred while the player was unloaded,
// now that it is loaded again and rebuilding the controls is safe.
watch(hasLoaded, (loaded) => {
  if (loaded && pendingUiReconfigure && ui && player) {
    pendingUiReconfigure = false
    configureUI()
  }
})

watch(() => props.chapters, (chapters) => {
  if (chapters.length === 0) {
    closeChaptersOverlay()
  }
  if (hasLoaded.value) {
    // Chapters no longer rebuild the controls, so redraw their markers here.
    refreshChapterMarkers()
    loadChapterThumbnails()
  }
})

watch(() => showChaptersOverlay.value || props.sidebarChaptersOpen, (open) => {
  if (!open || chapterThumbnailsWanted) return
  chapterThumbnailsWanted = true
  if (hasLoaded.value) {
    loadChapterThumbnails()
  }
})

watch(sponsorBlockSubmissionVisibleButtons, () => {
  updateSponsorBlockSubmissionState()
}, { immediate: true })

let mediaSessionStopped = false
// Set while a play the viewer requested for this hidden tab, such as from its
// tab icon, is starting, so it may play without a mini player.
let backgroundPlayRequested = false

const NAVIGATION_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']
// Whether the last click or focus was outside the video, such as in the
// comments, which with navigationKeysFollowFocus gives the page its
// navigation keys back. The panels docked over a full window video count as
// outside it.
let pageHasNavigationKeys = false

watch(() => props.videoId, () => {
  // A new video gets the keys, even though the click that opened it was on the page.
  pageHasNavigationKeys = false
  sponsorBlockRequestGeneration++
  sponsorBlockLoadedVideoId = null
  sponsorBlockInfoLoading.value = false
  resetAbRepeat()
  repeatStatsTracker?.reset()
  syncRepeatStatsMode()
  mediaSessionStopped = false
  voiceOverTranslation.reset()
  showPoster.value = true
  playbackEnded.value = false
  endSeekTarget = null
  pendingSeek.value = null
  sponsorBlockMuteController.reset()
  clearSponsorBlockMuteSegments()
  if (props.shortsPlayer) {
    shortsPaused.value = false
    shortsCaptionsAvailable.value = false
    shortsCaptionsEnabled.value = false
  }
  closeChaptersOverlay()
  if (!props.shortsPlayer) {
    closeSponsorBlockInfo()
  }
  resetSponsorBlockHighlightLabel()
  loadSponsorBlockDrafts()
  sponsorBlockSubmissionError.value = ''
  updateSponsorBlockSubmissionState()
}, { immediate: true })

watch(disableAbRepeat, (disabled) => {
  if (disabled) {
    resetAbRepeat()
  } else {
    updateAbRepeatDuration()
  }
})

watch(
  [() => props.videoId, () => props.paidPromotion, () => props.shortsPlayer],
  ([videoId, paidPromotion, shortsPlayer], previous = []) => {
    resetPaidPromotion()
    if (shouldStartPaidPromotionTimer({
      videoId,
      previousVideoId: previous[0],
      paidPromotion,
      shortsPlayer,
      paused: video.value?.paused,
    })) {
      startPaidPromotionTimer()
    }
  },
  { immediate: true }
)

watch(useSponsorBlock, enabled => {
  if (!enabled) {
    closeSponsorBlockInfo()
    sponsorBlockMuteController.reset()
    clearSponsorBlockMuteSegments(props.offline)
    cancelSponsorBlockSkipSchedule()
    // without SponsorBlock nothing ends these toasts, so they would stay forever,
    // and re-enabling it starts over instead of keeping unskips without a toast to reskip them
    sponsorBlockDoNotSkipSegments.clear()
    sponsorBlockDismissedPromptSegments.clear()
    skippedSponsorBlockSegments.value
      .map(({ uuid }) => uuid)
      .forEach(removeSponsorBlockToast)
    promptSponsorBlockSegments.value = []
  } else if (sponsorBlockLoadedVideoId === props.videoId) {
    syncSponsorBlockPlaybackState()
  } else if (!sponsorBlockInfoLoading.value) {
    setupSponsorBlock()
  }
})

watch(() => props.sponsorBlockAutoSkipDisabled, disabled => {
  syncSponsorBlockMuteSegments(video.value?.currentTime ?? 0, !disabled)
  scheduleSponsorBlockSkip()
})

watch(() => props.sponsorBlockChannelWhitelisted, whitelisted => {
  // Clear even while the player reloads, when it can't seek
  if (whitelisted) {
    promptSponsorBlockSegments.value = []
  } else if (useSponsorBlock.value && canSeek()) {
    syncPromptSponsorBlockSegments(video.value?.currentTime ?? 0)
  }
})

watch(sponsorSkips, scheduleSponsorBlockSkip)

watch(sponsorBlockEnableSubmission, (enabled) => {
  if (!enabled) sponsorBlockToastEditingUuid.value = null
  if (
    enabled &&
    sponsorBlockInfoOpen.value &&
    !sponsorBlockContributionStatsLoaded.value &&
    !sponsorBlockContributionStatsLoading.value
  ) {
    refreshSponsorBlockContributionStats()
  }
  emitSponsorBlockInfoState()
})

watch(sponsorBlockDraftSegmentsByVideoId, () => {
  loadSponsorBlockDrafts()
}, { deep: true })

watch(sponsorBlockCompleteDraftSegments, () => {
  if (useSponsorBlock.value && ui) {
    refreshSponsorBlockMarkers()
  }
}, { deep: true })

watch(videoVolumeMouseScroll, (newValue, oldValue) => {
  if (newValue !== oldValue && ui) {
    configureUI()
  }
})

watch(videoPlaybackRateMouseScroll, (newValue, oldValue) => {
  if (newValue !== oldValue && ui) {
    configureUI()
  }
})

watch(videoSkipMouseScroll, (newValue, oldValue) => {
  if (newValue !== oldValue && ui) {
    configureUI()
  }
})

watch(() => props.autoplayEnabled, (newValue, oldValue) => {
  if (newValue !== oldValue) {
    events.dispatchEvent(new CustomEvent('setAutoplay', {
      detail: newValue
    }))
  }
})

watch(() => props.isLive, (newValue) => {
  isLive.value = newValue
})

watch(voiceOverTranslationLanguage, () => voiceOverTranslation.reset())
watch([voiceOverTranslationAvailable, voiceOverTranslationAutoPrepare], ([available, autoPrepare]) => {
  if (!available) {
    voiceOverTranslation.reset()
  } else if (autoPrepare && video.value?.readyState >= HTMLMediaElement.HAVE_METADATA) {
    voiceOverTranslation.prepare()
  }
})

watch(
  [
    useQuickPlaybackSpeedBar,
    enableChannelSettings,
    autoUpdateChannelPlaybackSpeeds,
    savedChannelPlaybackRate,
    quickPlaybackSpeedBarOptions,
    () => props.channelId
  ],
  () => {
    events.dispatchEvent(new CustomEvent('quickPlaybackRateBarStateChanged'))
  }
)

/** @type {ResizeObserver|null} */
let containerResizeObserver = null

/** @type {ResizeObserver|null} */
let overflowMenuResizeObserver = null

/** @type {MutationObserver|null} */
let overflowMenuMutationObserver = null

/** @type {number|null} */
let overflowMenuTitleFrame = null

/** How tall the overflow menu is while its own tiles are shown. */
let overflowMenuIdleHeight = 0

/** @type {HTMLElement|null} */
let overflowMenuElement = null
let cleanupPhoneOptionsMenu = null
let cleanupSubmenuScrolling = null
let cleanupControlStates = null

/** @type {MutationObserver|null} */
let fullscreenControlsVisibilityObserver = null
let androidStatusBarVisible = true
let androidTransientSystemBars = false
let androidNavigationBarHiddenForFullscreen = false

function handleSubMenuOpen() {
  isSubMenuOpened.value = true
}

function handleSubMenuClose() {
  isSubMenuOpened.value = false
}

function syncAndroidStatusBarVisibility() {
  const controlsContainer = ui?.getControls().getControlsContainer()
  if (
    isCapacitorMobilePlayer() &&
    video.value?.ended &&
    controlsContainer?.hasAttribute('shown') === false
  ) {
    controlsContainer.setAttribute('shown', 'true')
  }
  shakaControlsShown.value = controlsContainer?.hasAttribute('shown') === true
  syncAndroidNavigationBarVisibility()
  const active = isActiveTab.value
  const fullscreen = isNativeFullscreenActive() || androidRotationFullscreen
  const keepHidden = !process.env.IS_IOS && keepStatusBarHiddenInFullscreen.value
  syncAndroidTransientSystemBars(active && fullscreen && keepHidden)
  const visible = shouldShowAndroidStatusBar({
    active,
    fullscreen,
    controlsShown: !process.env.IS_IOS && !touchControlsLocked.value && controlsContainer?.hasAttribute('shown') === true,
    keepHidden,
  })
  if (visible === androidStatusBarVisible) return

  androidStatusBarVisible = visible
  // An edge swipe reveals both system bars. Hide them again with the controls.
  if (!visible && !process.env.IS_IOS) setAndroidNavigationBarVisible(false).catch(() => {})
  setAndroidStatusBarVisible(visible).catch(error => {
    androidStatusBarVisible = !visible
    console.error('Failed to update Android status bar visibility:', error)
  })
}

// The bar behavior belongs to the window, so only the fullscreen player sets it.
function syncAndroidTransientSystemBars(enabled) {
  if (enabled === androidTransientSystemBars) return
  androidTransientSystemBars = enabled
  setAndroidTransientSystemBars(enabled).catch(error => {
    androidTransientSystemBars = !enabled
    console.error('Failed to update Android system bar behavior:', error)
  })
}

watch(keepStatusBarHiddenInFullscreen, () => syncAndroidStatusBarVisibility())

// Native fullscreen covers the WebView only, so hide the navigation bar
// like rotation fullscreen does.
function syncAndroidNavigationBarVisibility() {
  if (process.env.IS_IOS) return
  const hidden = isActiveTab.value && isNativeFullscreenActive()
  if (hidden === androidNavigationBarHiddenForFullscreen) return
  androidNavigationBarHiddenForFullscreen = hidden
  // Rotation fullscreen restores the bar itself when it ends.
  if (!hidden && androidRotationFullscreen) return
  setAndroidNavigationBarVisible(!hidden).catch(() => {})
}

function restoreAndroidStatusBarVisibility() {
  if (!isActiveTab.value || !ui) return
  // Android can reveal the bar while the notification shade owns focus.
  // Reapply the current preference even when the controls never changed.
  androidStatusBarVisible = null
  syncAndroidStatusBarVisibility()
}

function observeFullscreenControlsVisibility(controlsContainer) {
  fullscreenControlsVisibilityObserver?.disconnect()
  fullscreenControlsVisibilityObserver = new MutationObserver(syncAndroidStatusBarVisibility)
  fullscreenControlsVisibilityObserver.observe(controlsContainer, {
    attributeFilter: ['shown'],
    attributes: true,
  })
  syncAndroidStatusBarVisibility()
}

/** @type {ResizeObserverCallback} */
function resized(entries) {
  const inlineSize = entries[0].contentBoxSize[0].inlineSize
  // Ignore measurements taken while the tab is hidden (an ancestor is
  // display:none, so the inline size collapses to 0). Treating that as
  // "narrow" would wrongly fold the whole control bar into the overflow
  // menu, and it would stay collapsed once the tab is presented again.
  if (inlineSize === 0) {
    return
  }
  // Mini-player controls are separate from Shaka's hidden inline controls.
  // Changing their layout here rebuilds every Shaka control at both ends of
  // the animation, even though the inline layout often has not changed.
  // Mobile players always use the overflow menu.
  if (!ui?.isMobile() && !scrollMiniPlayerActive.value && !scrollMiniPlayerAnimating.value && !scrollMiniPlayerDragStyle.value) {
    onlyUseOverFlowMenu.value = inlineSize <= USE_OVERFLOW_MENU_WIDTH_THRESHOLD
  }
  rememberInlinePlayerLayoutHeight()
  repairScrollMiniPlaceholderHeight()
}

// Remeasure the control bar layout once the tab becomes presented. A player
// that mounted in a background tab could not measure its real width, and the
// ResizeObserver does not always fire for an ancestor display:none toggle.
function remeasureControlPanelWidth() {
  if (!ui || scrollMiniPlayerActive.value || scrollMiniPlayerAnimating.value || scrollMiniPlayerDragStyle.value) {
    return
  }
  const width = container.value?.getBoundingClientRect().width ?? 0
  if (width > 0) {
    if (!ui.isMobile()) onlyUseOverFlowMenu.value = width <= USE_OVERFLOW_MENU_WIDTH_THRESHOLD

    const controlPanel = container.value?.querySelector('.shaka-controls-button-panel')
    if (controlPanel instanceof HTMLElement) {
      scheduleControlPanelLayout(controlPanel)
    }
  }
}

// #endregion UI config

// #region player locales

// shaka-player ships with some locales prebundled and already loaded
const loadedLocales = new Set(process.env.SHAKA_LOCALES_PREBUNDLED)
const originalShakaControlLocalizations = new Map()
const replayLabel = ref('')
const mobileMiniBarSeekLabel = ref('')

/**
 * @param {string} locale
 */
async function setLocale(locale) {
  // For most of FreeTube's locales, there is an equivalent one in shaka-player,
  // however if there isn't one we should fall back to US English.
  // At the time of writing "et", "eu", "gl", "is" don't have any translations
  const shakaLocale = PLAYER_LOCALE_MAPPINGS.get(locale) ?? 'en'

  const localization = ui.getControls().getLocalization()

  const cachedLocales = store.state.player.cachedPlayerLocales

  if (!loadedLocales.has(shakaLocale)) {
    if (!Object.hasOwn(cachedLocales, shakaLocale)) {
      await store.dispatch('cachePlayerLocale', shakaLocale)
    }

    localization.insert(shakaLocale, new Map(Object.entries(cachedLocales[shakaLocale])))

    loadedLocales.add(shakaLocale)
  }

  localization.changeLocale([shakaLocale])
  replayLabel.value = localization.resolve('REPLAY')
  mobileMiniBarSeekLabel.value = localization.resolve('SEEK')

  // Add the keyboard shortcut to the label for the default Shaka controls
  if (!originalShakaControlLocalizations.has(shakaLocale)) {
    const controlLocalizations = new Map()
    Object.keys(SHAKA_CONTROL_KEYS_TO_SHORTCUTS).forEach((shakaControlKey) => {
      controlLocalizations.set(shakaControlKey, localization.resolve(shakaControlKey))
    })
    originalShakaControlLocalizations.set(shakaLocale, controlLocalizations)
  }

  const shakaControlKeysToShortcutLocalizations = new Map()
  Object.entries(SHAKA_CONTROL_KEYS_TO_SHORTCUTS).forEach(([shakaControlKey, getShortcut]) => {
    const originalLocalization = originalShakaControlLocalizations.get(shakaLocale).get(shakaControlKey)
    if (originalLocalization === '') {
      // e.g., A Shaka localization key in SHAKA_CONTROL_KEYS_TO_SHORTCUTS has fallen out of date and need to be updated
      console.error('Missing Shaka localization key "%s"', shakaControlKey)
      return
    }

    const localizationWithShortcut = addKeyboardShortcutToActionTitle(
      originalLocalization,
      getShortcut()
    )

    shakaControlKeysToShortcutLocalizations.set(shakaControlKey, localizationWithShortcut)
  })

  localization.insert(shakaLocale, shakaControlKeysToShortcutLocalizations)
  syncFullscreenButtonState()

  events.dispatchEvent(new CustomEvent('localeChanged'))
}

watch(locale, setLocale)
watch(() => store.getters.getKeyboardShortcuts, () => setLocale(locale.value))

// #endregion player locales

function registerMediaSessionHandlers() {
  tabMediaCoordinator.setActionHandlers(mediaTabId, mediaSessionSource, {
    play: (details = {}) => {
      const videoElement = video.value
      if (!videoElement) return
      setFormatSwitchPaused(false)
      backgroundPlayRequested = details.allowBackground === true
      const playPromise = videoElement.play()
      playPromise.catch(() => {
        backgroundPlayRequested = false
      })
      return playPromise
    },
    pause,
    stop: () => {
      const videoElement = video.value
      if (!videoElement) return
      const wasPaused = videoElement.paused
      mediaSessionStopped = true
      pauseWhenMuted.cancelResume()
      initialAutoplayCanceled = true
      setFormatSwitchPaused(true)
      if (wasPaused) videoElement.autoplay = false
      videoElement.pause()
      if (seekingIsPossible.value && Number.isFinite(videoElement.duration)) {
        setCurrentTime(0)
      }
      if (wasPaused) {
        tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')
      }
    },
    // Null keys stop another player in the same tab from supplying seek actions this player lacks.
    ...(seekingIsPossible.value
      ? {
          seekbackward: (details = {}) => {
            seekBySeconds(-(details.seekOffset ?? defaultSkipInterval.value), false, true)
          },
          seekforward: (details = {}) => {
            seekBySeconds(details.seekOffset ?? defaultSkipInterval.value, false, true)
          },
          seekto: (details = {}) => {
            const videoElement = video.value
            if (!videoElement || !canSeek() || !Number.isFinite(details.seekTime)) return
            accumulatedSeekSeconds = 0
            pendingSeek.value = null
            rememberSeekPosition(details.seekTime, true)
            if (details.fastSeek === true && typeof videoElement.fastSeek === 'function') {
              videoElement.fastSeek(details.seekTime)
            } else {
              videoElement.currentTime = details.seekTime
            }
          }
        }
      : { seekbackward: null, seekforward: null, seekto: null }),
    enterpictureinpicture: () => {
      if (!audioOnlyMedia.value && ui?.getControls?.().isPiPAllowed()) {
        ui.getControls().togglePiP()
      }
    },
    // The Android notification and lock screen offer it while notes are on
    mark: enableTimestampNotes.value && !isLive.value ? addTimestampMarker : null,
  })
}

// #region video event handlers

/**
 * @param {Element} button
 * @param {string} iconPath
 */
function createPlayPauseMorphIcon(button, iconPath) {
  const icon = document.createElementNS(SVG_NAMESPACE, 'svg')
  icon.classList.add('shaka-ui-icon', 'ft-play-pause-morph-icon')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')

  const path = document.createElementNS(SVG_NAMESPACE, 'path')
  path.setAttribute('d', iconPath)
  icon.appendChild(path)
  button.appendChild(icon)
}

function syncPlayPauseControlIcons() {
  const video_ = video.value
  if (!video_) return

  // Shaka can reach its seek-range end before the media element is ended.
  const nextState = (playbackEnded.value || video_.ended || player?.isEnded()) && video_.duration ? 'replay' : video_.paused ? 'play' : 'pause'

  window.requestAnimationFrame(() => {
    container.value?.querySelectorAll('.shaka-play-button').forEach((button) => {
      if (!button.querySelector('.ft-play-pause-morph-icon')) {
        createPlayPauseMorphIcon(button, PLAY_MORPH_PATH)
      }

      if (nextState === 'replay') {
        button.querySelector(
          ':scope > .shaka-ui-icon:not(.ft-play-pause-morph-icon) > path'
        )?.setAttribute('d', shaka.ui.Enums.MaterialDesignSVGIcons.REPLAY)
      }

      button.setAttribute('data-ft-play-pause-state', nextState)
    })
  })
}

/**
 * @param {boolean} muted
 */
function syncMuteControlIcons(muted) {
  window.requestAnimationFrame(() => {
    container.value?.querySelectorAll('.shaka-mute-button').forEach((button) => {
      button.querySelector(':scope > .shaka-ui-icon > path')?.setAttribute(
        'd',
        shaka.ui.Enums.MaterialDesignSVGIcons.MUTE
      )

      if (!button.querySelector('.ft-mute-toggle-slash')) {
        const slash = document.createElement('span')
        slash.classList.add('ft-mute-toggle-slash')
        slash.ariaHidden = 'true'
        button.appendChild(slash)
      }

      button.setAttribute('data-ft-muted', String(muted))
    })
  })
}

/**
 * shaka-player's picture in picture button only tells its state through its
 * label, so the overflow menu can't highlight it while it is active.
 *
 * @param {boolean} active
 */
function syncPipToggleState(active) {
  window.requestAnimationFrame(() => {
    container.value?.querySelectorAll('.shaka-pip-button').forEach((button) => {
      button.ariaPressed = active ? 'true' : 'false'
    })
  })
}

/**
 * shaka-player's playback rate entry only tells its rate through its label,
 * so the overflow menu highlights it whenever playback isn't at normal speed.
 */
function syncPlaybackRateToggleState() {
  const rate = getCurrentPlaybackRate()
  const active = rate !== null && Math.abs(rate - NORMAL_PLAYBACK_RATE) >= 0.01
  container.value?.querySelectorAll('.shaka-playbackrate-button').forEach((button) => {
    button.classList.toggle('ft-active', active)
  })
}

function handleRateChange() {
  syncMediaSessionPosition()
  syncPlaybackRateToggleState()
}

function handlePlay() {
  pauseWhenMuted.handlePlay()
  const allowBackgroundPlay = backgroundPlayRequested
  backgroundPlayRequested = false
  if (shortsNavigationSuspended.value) {
    video.value.pause()
    return
  }
  if (playbackEnded.value || isEndSeekPosition()) {
    setCurrentTime(player.seekRange().start)
  }
  if (!video.value.paused) initialAutoplayCanceled = false
  if (!isTemporaryPlaybackRateActive()) setShowUiOnPaused(true)
  playerPaused.value = false
  clearPausedInterfaceReveal()
  shortsPaused.value = false
  playbackEnded.value = false
  const isCurrentPictureInPictureVideo = document.pictureInPictureElement === video.value
  if (
    !isActiveTab.value &&
    !allowBackgroundPlay &&
    !isCurrentPictureInPictureVideo &&
    !scrollMiniPlayerDetached.value &&
    !miniPlayerStartPending.value &&
    !pictureInPictureStartPending.value
  ) {
    video.value.pause()
    return
  }

  if (rewindOnResumePausedAt !== null) {
    const pausedSeconds = (performance.now() - rewindOnResumePausedAt) / 1000
    rewindOnResumePausedAt = null
    if (rewindOnResume.value > 0 && pausedSeconds >= rewindOnResumeMinimumPause.value && canSeek()) {
      const currentTime = video.value.currentTime
      const rewindTime = clampRewindToSponsorBlockSkips(
        Math.max(player.seekRange().start, currentTime - rewindOnResume.value),
        currentTime
      )
      // Not the viewer's own seek, so it stays out of the seek history.
      if (rewindTime !== currentTime) setCurrentTime(rewindTime)
    }
  }

  mediaSessionStopped = false

  flushPendingMusicPlaybackRateToast()

  syncPlayPauseControlIcons()

  sleepTimer.resumeCountdown()
  startSponsorBlockHighlightLabelCountdown()
  scheduleSponsorBlockSkip()
  scheduleAbRepeatBoundary()

  tabMediaCoordinator.setPlaybackState(mediaTabId, 'playing')

  updateAutoPip()
  scheduleScrollMiniPlayerUpdate()

  // Paused mini players show their controls, so only restart their hide timer.
  // Hidden ones docked after playback started, before this event arrived.
  if (scrollMiniPlayerActive.value && scrollMiniPlayPauseVisible.value) {
    showScrollMiniPlayPause(true)
  }

  emit('play')
}

function handlePlaying() {
  if (shortsNavigationSuspended.value) return
  autoplayRequested.value = false
  hasPlaybackPosition.value = true
  // A decoded video frame replaces the retained startup/format-switch poster.
  showPoster.value = false
  mediaWaiting.value = false
  startPaidPromotionTimer()

  if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
    window.ftElectron.tabs.setPlaybackState('playing', tabId)
  }
  emit('playing')
}

function handleWaiting() {
  mediaWaiting.value = true
  if (shortsNavigationSuspended.value) return
  if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
    window.ftElectron.tabs.setPlaybackState('waiting', tabId)
  }
  emit('waiting')
}

function handlePause() {
  if (shortsNavigationSuspended.value) return
  if (video.value?.paused && !ui?.getControls().isSeeking() && !resumeAutoplayAfterSeek) {
    initialAutoplayCanceled = true
  }
  // Also called directly, without a pause event.
  updateAutoplayPending()
  const temporaryPlaybackRatePause = consumeTemporaryPlaybackRatePause()
  if (!temporaryPlaybackRatePause) setShowUiOnPaused(true)
  // Only a pause during playback rewinds on resume. Ending, scrubbing,
  // format switches, screenshots, notes and releasing a hold that started paused don't.
  const video_ = video.value
  const rewindOnResumeApplies = !!video_ && video_.played.length > 0 && !video_.ended &&
    !ui?.getControls().isSeeking() && pendingFormatSwitchState === null && !temporaryPlaybackRatePause &&
    !actionPausePending
  actionPausePending = false
  // Keep the earlier time when a play in a background tab is paused again.
  rewindOnResumePausedAt = rewindOnResumeApplies ? (rewindOnResumePausedAt ?? performance.now()) : null
  playerPaused.value = true
  clearPausedInterfaceReveal()
  shortsPaused.value = true
  syncPlayPauseControlIcons()

  sleepTimer.pauseCountdown()
  pauseSponsorBlockHighlightLabelCountdown()
  cancelSponsorBlockSkipSchedule()
  clearAbRepeatBoundarySchedule()

  if (mediaSessionStopped) {
    tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')
  } else if (video.value?.ended) {
    tabMediaCoordinator.endPlayback(mediaTabId)
  } else {
    tabMediaCoordinator.setPlaybackState(mediaTabId, 'paused')
  }

  if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
    window.ftElectron.tabs.setPlaybackState('paused', tabId)
  }

  updateAutoPip()
  scheduleScrollMiniPlayerUpdate()

  // A pause event that arrives after playback resumed must not pin the controls.
  if (scrollMiniPlayerActive.value && video_?.paused) {
    showScrollMiniPlayPause(false)
  }

  emit('pause')
}

function handleEnded() {
  if (shortsNavigationSuspended.value) return
  endSeekTarget = null
  clearSabrBackoffTimer({ refreshPreview: true })
  const sleepTimerEnded = sleepTimer.consumeEndOfVideo()
  if (!sleepTimerEnded && abRepeatEnabled.value && hasValidAbRepeatRange()) {
    // Seeking to the media end can queue ended after seeked has returned
    // playback to A, which must not count or seek again.
    checkAbRepeatBoundary()
    playMedia(video.value)
    return
  }

  setShowUiOnPaused(true)
  shortsPaused.value = true
  autoplayCanceled.value = false
  playbackEnded.value = true
  syncPlayPauseControlIcons()

  if (isCapacitorMobilePlayer()) {
    showOverlayControls()
  }

  sleepTimer.pauseCountdown()

  pauseSponsorBlockHighlightLabelCountdown()
  cancelSponsorBlockSkipSchedule()
  promptSponsorBlockSegments.value = []
  clearAbRepeatBoundarySchedule()

  tabMediaCoordinator.endPlayback(mediaTabId)

  if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
    window.ftElectron.tabs.setPlaybackState('none', tabId)
  }

  updateAutoPip()

  updateScrollMiniPlayer()
  if (scrollMiniPlayerActive.value) {
    showScrollMiniPlayPause(false)
  }

  emit('ended', sleepTimerEnded)
}

function isEndSeekPosition() {
  if (endSeekTarget === null || !video.value) return false
  const currentTime = video.value.currentTime
  const backoff = player.getConfiguration().streaming.durationBackoff
  const backedOffTarget = Math.max(player.seekRange().start, endSeekTarget - backoff)
  // Accept Shaka's duration clamp, but discard a superseding timeline or
  // Media Session seek. The seek bar stops 1 ms before duration; allow
  // timestamp rounding as well, only for an explicitly requested end seek.
  return Math.abs(currentTime - endSeekTarget) < 0.002 ||
    Math.abs(currentTime - backedOffTarget) < 0.001
}

// Start positions are applied before the first frame and keep the poster.
let mediaFrameLoaded = false
let seekRevealsFrame = false
// Chromium can report the first frame before the seeking event of a start
// position requested at loadedmetadata, so that seek is marked instead.
let startPositionSeekPending = false

/** @param {boolean} loaded */
function handleMediaFrameLoaded(loaded) {
  mediaFrameLoaded = loaded
  // The new source has its own dimensions, see unloadForFormatSwitch
  if (loaded) video.value?.style.removeProperty('aspect-ratio')
  // A replaced source never seeks to the old start position.
  if (!loaded) startPositionSeekPending = false
}

function handleSeeking() {
  if (shortsNavigationSuspended.value) return
  seekRevealsFrame = mediaFrameLoaded && !startPositionSeekPending
  startPositionSeekPending = false
  hasPlaybackPosition.value = true
  // A position chosen while paused is where playback should resume.
  if (video.value?.paused) rewindOnResumePausedAt = null
  if (!isEndSeekPosition()) endSeekTarget = null
  playbackEnded.value = false
  sleepTimer.checkChapterBoundary()
  cancelSponsorBlockSkipSchedule()
  handleAbRepeatSeeking()
  syncPlayPauseControlIcons()
  emit('seeking', video.value?.currentTime ?? 0)
}

function handleSeeked() {
  if (shortsNavigationSuspended.value) return
  // A paused seek decodes the new frame without a playing event.
  if (seekRevealsFrame && video.value?.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.value.videoWidth > 0) {
    showPoster.value = false
  }
  updateMobileMiniBarProgress()
  if (isEndSeekPosition()) playbackEnded.value = true
  // A paused seek can reach the end without dispatching an ended event.
  // Show replay without starting autoplay from a paused video.
  if (!props.shortsPlayer && video.value?.paused && !video.value.loop && !isLive.value &&
      !(abRepeatEnabled.value && hasValidAbRepeatRange()) &&
      (playbackEnded.value || video.value.ended || player?.isEnded())) {
    playbackEnded.value = true
    autoplayCanceled.value = true
  }
  if (playbackEnded.value || video.value?.ended) {
    syncPlayPauseControlIcons()
  }
  sponsorBlockCurrentTime.value = video.value?.currentTime ?? 0
  updateSecondaryCaptionText()
  sleepTimer.handleSeeked()
  checkAbRepeatBoundary(false)
  emit('seeked', video.value?.currentTime ?? 0)
}

function applyPendingPresentationModes() {
  if (!ui) {
    return
  }

  // Only Picture-in-Picture continues while the Watch page is hidden.
  if (isActiveTab.value) {
    if (startInFullwindow && fullWindowListenerReady) {
      startInFullwindow = false
      events.dispatchEvent(new CustomEvent('setFullWindow', { detail: true }))
    }

    if (startInFullscreen && hasLoaded.value && process.env.IS_CAPACITOR) {
      // A manual entry in progress also fulfills the request.
      if (androidFullscreenHostActive.value || androidRotationFullscreen || androidFullscreenEntering) {
        startInFullscreen = false
      } else if (!process.env.IS_IOS && fullWindowListenerReady && video.value?.readyState && mobileAdjustmentsVisible.value) {
        // Native fullscreen would need a user gesture, which has expired by now.
        startInFullscreen = false
        if (!touchControlsLocked.value) {
          enterAndroidRotationFullscreen(shouldRotateFullscreenToLandscape(true, video.value, rotateFullscreenToLandscape.value, fullscreenAspectRatio.value))
        }
      }
    } else if (startInFullscreen && hasLoaded.value && process.env.IS_ELECTRON) {
      startInFullscreen = false
      window.ftElectron.requestFullscreen(tabId)
    }
  }

  if (
    startInPip &&
    !audioOnlyMedia.value &&
    video.value?.readyState >= HTMLMediaElement.HAVE_METADATA &&
    ui.getControls().isPiPAllowed() &&
    process.env.IS_ELECTRON
  ) {
    startInPip = false
    restorePictureInPicture(props.autoPictureInPictureState?.autoPipActive === true)
  }
}

function handleCanPlay() {
  // Metadata initialization can restore Shaka's original start time after
  // an earlier seek. Apply that seek before playback becomes ready.
  if (pendingMetadataSeek !== null) {
    // Restoring an existing seek must preserve its accumulated OSD feedback.
    if (seekingIsPossible.value) {
      rememberSeekPosition(pendingMetadataSeek)
      video.value.currentTime = pendingMetadataSeek
    }
    pendingMetadataSeek = null
  }

  // PiP can only be activated once the video's readyState and video track are populated.
  applyPendingPresentationModes()

  // Re-evaluate auto-PiP now that PiP is actually allowed (the video was possibly
  // in a hidden tab / scrolled out of view while still loading).
  updateAutoPip()
  handleVideoResize()
  videoLayoutReady.value = true
}

function handleVideoResize() {
  updateVideoIntrinsicSize()
  updateAnnotationVideoAspectRatio()
  updateScrollMiniVideoAspectRatio()
  scheduleScrollMiniPlayerUpdate()

  if (isActiveTab.value && isNativeFullscreenActive()) {
    requestFullscreenOrientation(true)
  }
}

let volumeUserSetTimer = null

// Dragging the volume slider fires a continuous stream of events,
// so wait for the user to settle on a volume before persisting it
function emitVolumeUserSet(volume) {
  clearTimeout(volumeUserSetTimer)
  volumeUserSetTimer = setTimeout(() => {
    volumeUserSetTimer = null
    emit('volume-user-set', volume)
  }, 500)
}

function cancelPendingVolumeUserSet() {
  clearTimeout(volumeUserSetTimer)
  volumeUserSetTimer = null
}

function updateVolume() {
  const video_ = video.value
  const muted = video_.muted || video_.volume === 0
  shortsMuted.value = muted
  scrollMiniVolume.value = muted ? 0 : video_.volume

  syncMuteControlIcons(muted)

  if (showStats.value) {
    stats.volume = (video_.volume * 100).toFixed(1)
  }

  const sponsorBlockVolumeChange = sponsorBlockMuteController.handleVolumeChange()
  skippedSponsorBlockSegments.value
    .filter(segment => segment.isMute)
    .forEach(segment => {
      segment.unskipped = !video_.muted
    })
  // SponsorBlock mutes only a segment, so its mute must not pause the video,
  // even when the viewer changes the volume during the segment.
  pauseWhenMuted.setPlayerMuted(video_.volume === 0 || (video_.muted && !sponsorBlockMuteController.isMutedBySponsorBlock()))
  if (sponsorBlockVolumeChange) {
    return
  }
  if (initialVolumeState !== null) {
    if (video_.volume === initialVolumeState.volume && video_.muted === initialVolumeState.muted) {
      return
    }
    initialVolumeState = null
  }

  if (isCapacitorMobilePlayer()) return

  const volume = video_.muted ? 0 : video_.volume
  emit('volume-updated', volume)
  emitVolumeUserSet(volume)

  if (!rememberVolume.value) {
    return
  }

  const remembered = getRememberedPlayerVolume()

  // https://docs.videojs.com/html5#volume
  if (remembered !== null && !remembered.muted && video_.volume === 0) {
    // If video is muted by dragging volume slider, it doesn't change 'muted' to true
    // hence compare it with the last remembered unmuted state and restore default volume.
    setRememberedPlayerVolume(defaultVolume.value, true)
  } else {
    setRememberedPlayerVolume(video_.volume, video_.muted)
  }
}

/**
 * @param {HTMLVideoElement} videoElement
 */
function applyInitialVolume(videoElement) {
  if (isCapacitorMobilePlayer()) {
    videoElement.volume = 1
    videoElement.muted = false
    emit('volume-updated', 1)
    return
  }

  // The channel's volume is more specific than the globally remembered one, so it wins
  if (savedChannelVolume.value !== null) {
    videoElement.volume = savedChannelVolume.value
    videoElement.muted = savedChannelVolume.value === 0
  } else if (rememberVolume.value) {
    const remembered = getRememberedPlayerVolume()

    if (remembered !== null) {
      videoElement.volume = remembered.volume
      videoElement.muted = remembered.muted
    } else {
      videoElement.volume = defaultVolume.value
      videoElement.muted = defaultVolume.value === 0
    }
  } else {
    videoElement.volume = defaultVolume.value
    videoElement.muted = defaultVolume.value === 0
  }

  initialVolumeState = { volume: videoElement.volume, muted: videoElement.muted }
  emit('volume-updated', videoElement.muted ? 0 : videoElement.volume)
}

function handleTimeupdate() {
  if (shortsNavigationSuspended.value) return
  if (video.value) {
    if (hasLostMediaPosition(video.value)) return
    lastMediaPosition = video.value.currentTime
    if (sleepTimer.checkChapterBoundary()) return
    checkAbRepeatBoundary()
    const currentTime = video.value.currentTime
    if (scrollMiniPlayerActive.value || scrollMiniPlayerAnimating.value || scrollMiniPlayerDragStyle.value) {
      updateMobileMiniBarProgress()
      // A live seek range moves on without changing the progress, so refresh its time text.
      renderMiniPlayerProgress()
    }
    sponsorBlockCurrentTime.value = currentTime
    annotationCurrentTime = currentTime
    updateActiveAnnotations()
    preloadEndScreenImages(currentTime)
    updateHiddenShortsSeekBar(currentTime)
    updateSecondaryCaptionText()

    emit('timeupdate', currentTime)
    emitTerminalSponsorBlockOutroStarted(currentTime)
    syncMediaSessionPosition()

    if (showStats.value && hasLoaded.value) {
      updateStats()
    }

    handleSponsorBlockPreviewSkip(currentTime)

    if (useSponsorBlock.value && sponsorBlockSegments.length > 0 && canSeek()) {
      syncPromptSponsorBlockSegments(currentTime)
      updateSponsorBlockHighlightState(currentTime)
      syncSponsorBlockMuteSegments(currentTime, !props.sponsorBlockAutoSkipDisabled)

      if (!props.sponsorBlockAutoSkipDisabled) {
        skipSponsorBlockSegments(currentTime)
        scheduleSponsorBlockSkip()
      } else {
        releaseLeftUnskippedSponsorBlockSegments(currentTime)
      }
    } else {
      sponsorBlockMuteController.setSourceActive('segments', false)
    }

    updateScrollMiniDragHandleContrast()
  }
}

function syncMediaSessionPosition() {
  const videoElement = video.value
  if (
    !videoElement ||
    !Number.isFinite(videoElement.duration) ||
    videoElement.duration <= 0 ||
    !Number.isFinite(videoElement.currentTime)
  ) {
    return
  }

  const ended = !mediaSessionStopped && videoElement.ended
  tabMediaCoordinator.setPositionState(
    mediaTabId,
    {
      duration: videoElement.duration,
      position: Math.min(videoElement.duration, Math.max(0, videoElement.currentTime)),
      playbackRate: videoElement.playbackRate,
    },
    ended ? null : mediaSessionStopped ? 'none' : videoElement.paused ? 'paused' : 'playing'
  )
  if (ended) tabMediaCoordinator.endPlayback(mediaTabId)
}

/**
 * Shaka stops refreshing its seek bar while its controls are hidden, but
 * Shorts keep the seek bar visible. Keep that visible progress in sync
 * without interfering while Shaka is showing or operating the controls.
 * @param {number} currentTime
 */
function updateHiddenShortsSeekBar(currentTime) {
  const controls = ui?.getControls()
  if (!props.shortsPlayer || !hasLoaded.value || !player || !controls ||
      controls.getControlsContainer().hasAttribute('shown') || controls.isSeeking()) {
    return
  }

  const seekBarContainer = container.value?.querySelector('.shaka-seek-bar-container')
  const seekBar = seekBarContainer?.querySelector('.shaka-seek-bar')
  if (!(seekBarContainer instanceof HTMLElement) || !(seekBar instanceof HTMLInputElement)) {
    return
  }

  const seekRange = player.seekRange()
  const seekRangeSize = seekRange.end - seekRange.start
  if (seekRangeSize <= 0) {
    return
  }

  const clampedCurrentTime = Math.min(Math.max(currentTime, seekRange.start), seekRange.end)
  const buffered = video.value.buffered
  const bufferedEnd = buffered.length > 0
    ? Math.min(buffered.end(buffered.length - 1), seekRange.end)
    : clampedCurrentTime
  const playedPercent = (clampedCurrentTime - seekRange.start) / seekRangeSize * 100
  const bufferedPercent = Math.max(
    playedPercent,
    (bufferedEnd - seekRange.start) / seekRangeSize * 100
  )
  const colors = ui.getConfiguration().seekBarColors
  const gradient = [
    'to right',
    `${colors.played} 0%`,
    `${colors.played} ${playedPercent}%`,
    `${colors.buffered} ${playedPercent}%`,
    `${colors.buffered} ${bufferedPercent}%`,
    `${colors.base} ${bufferedPercent}%`,
    `${colors.base} 100%`,
  ]

  seekBar.min = seekRange.start.toString()
  seekBar.max = seekRange.end.toString()
  seekBar.value = clampedCurrentTime.toString()
  seekBarContainer.style.background = `linear-gradient(${gradient.join(', ')})`
  updateSponsorBlockSeekBarState(seekBarContainer)
}

function updateVideoIntrinsicSize() {
  const width = video.value?.videoWidth ?? 0
  const height = video.value?.videoHeight ?? 0
  if (width !== videoIntrinsicSize.value.width || height !== videoIntrinsicSize.value.height) {
    videoIntrinsicSize.value = { width, height }
  }
}

const captionPlayerVariables = computed(() => {
  return {
    ...getCaptionPlayerVariables(videoElementLayoutHeight.value, captionSettings.value.fontScaleFactor),
    '--caption-background': captionStyle.value.background,
  }
})

function updateAnnotationVideoAspectRatio() {
  const video_ = video.value

  annotationVideoAspectRatio.value = video_?.videoWidth > 0 && video_.videoHeight > 0
    ? video_.videoWidth / video_.videoHeight
    : null
}
const {
  scrollMiniPlayerDragStyle,
  mobileMiniBar,
  phoneMiniPlayerControls,
  mobileMiniBarSingleRow,
  mobileMiniBarCanDismiss,
  mobileMiniBarOverlayStyle,
  mobileMiniBarProgress,
  mobileMiniBarHasSeekRange,
  updateMobileMiniBarProgress,
  beginScrollMiniPlayerDrag,
  moveScrollMiniPlayerDrag,
  getScrollMiniPlayerDragDistance,
  finishScrollMiniPlayerDrag,
  restoreScrollMiniPlayerFromTap,
  cancelScrollMiniPlayerDrag,
  deactivateScrollMiniPlayer,
  dismissCrossTabMiniPlayer,
  handleFullscreenButtonClick: handleScrollMiniFullscreenButtonClick,
  handleScrollMiniControlsPointerMove,
  handleScrollMiniDragPointerDown,
  handleScrollMiniPlayerEnter,
  handleScrollMiniPlayerLeave,
  handleScrollMiniPlayPauseMouseEnter,
  handleScrollMiniResizePointerDown,
  handleScrollMiniVolumeMouseEnter,
  handleScrollMiniVolumeMouseLeave,
  handleScrollMiniVolumePointerDown,
  handleScrollMiniWindowResize,
  handleScrollMiniWindowScroll,
  isNativeFullscreenActive,
  rememberDockOrigin,
  rememberInlinePlayerLayoutHeight,
  scheduleScrollMiniPlayerUpdate,
  repairScrollMiniPlaceholderHeight,
  scrollMiniAnchor,
  scrollMiniDragHandleOnLightBg,
  scrollMiniIsPaused,
  scrollMiniPlaceholder,
  scrollMiniPlaceholderHeight,
  scrollMiniPlayerActive,
  scrollMiniPlayerAnimating,
  scrollMiniPlayerDetached,
  scrollMiniPlayerDismissed,
  scrollMiniPlayerStyle,
  scrollMiniPlayerStashed,
  scrollMiniPlayerStashedSide,
  scrollPinnedPlayer,
  scrollMiniPlayPauseVisible,
  scrollMiniResizeCorner,
  scrollMiniResizeHandleOnLightBg,
  scrollMiniScrollToTop,
  scrollMiniTogglePlayPause,
  trackScrollMiniClick,
  isScrollMiniVideoDoubleClick,
  handleScrollMiniDoubleClick,
  revealScrollMiniPlayerControls,
  scrollMiniVolume,
  scrollMiniVolumeExpanded,
  scrollMiniVolumeIcon,
  scrollMiniVolumePercent,
  scrollMiniVolumeTrack,
  setupScrollMiniIntersectionObserver,
  showScrollMiniPlayPause,
  suppressScrollMiniPlayPausePointerReveal,
  teardownScrollMiniPlayer,
  togglePlayerFullScreen,
  updateScrollMiniDragHandleContrast,
  updateScrollMiniPlayer,
  updateScrollMiniVideoAspectRatio,
  toggleScrollMiniMuted,
  updateScrollMiniVolume,
} = useScrollMiniPlayer({
  container,
  mobileMiniBarOverlay,
  fullWindowEnabled,
  inlineSixteenByNine: computed(() => audioPlayerMode.value || (!props.shortsPlayer && !videoLayoutReady.value)),
  getUi: () => ui,
  getSeekRange: () => hasLoaded.value ? player?.seekRange() : null,
  isActiveTab,
  isPlayerSuspended: shortsNavigationSuspended,
  miniPlayerStartPending,
  pictureInPictureActive,
  props,
  tabId,
  video,
})

const {
  cancelControlPanelLayout,
  destroyAdaptiveControlPanelLayout,
  scheduleControlPanelLayout,
  setupAdaptiveControlPanelLayout,
} = useAdaptiveControlPanelLayout({
  container,
  events,
  isActiveTab,
  scrollMiniPlayerActive,
  scrollMiniPlayerAnimating,
  scrollMiniPlayerDragStyle,
})

// The page reserves room below its content for the bar (mirrors the template's classes).
const mobileMiniBarShown = computed(() => mobileMiniBar.value && (scrollMiniPlayerActive.value || scrollMiniPlayerAnimating.value))
useRootClass('appMiniBar', mobileMiniBarShown)
useRootClass('appMiniBarSingleRow', () => mobileMiniBarShown.value && mobileMiniBarSingleRow.value)

const floatingMiniPlayerControls = computed(() => store.getters.getFloatingMiniPlayerControls)
const MINI_PLAYER_BUTTONS = Object.fromEntries(MINI_PLAYER_BUTTON_DEFINITIONS.map(button => [button.id, button]))
// Seeking needs a seekable stream; the other buttons only need the mini player to be at rest.
const MINI_PLAYER_SEEK_BUTTONS = new Set(['rewind', 'forward'])

/**
 * The playback buttons of a mini player in their saved order, without skip
 * buttons that have no video to skip to.
 * @param {string[]} controls
 */
function getAvailableMiniPlayerButtons(controls) {
  return getMiniPlayerButtons(controls)
    .filter(id => (id !== 'previous' || props.canSkipPrevious) && (id !== 'next' || props.canSkipNext))
}

// A ref inside the button groups' v-for would collect an array.
function setScrollMiniVolumeTrack(element) {
  scrollMiniVolumeTrack.value = element
}

// The floating mini player centers play/pause between the buttons before and after it.
const floatingMiniPlayerButtonGroups = computed(() => {
  const buttons = getAvailableMiniPlayerButtons(floatingMiniPlayerControls.value)
  const center = buttons.indexOf('playPause')
  return [
    { id: 'start', controls: buttons.slice(0, center) },
    { id: 'center', controls: ['playPause'] },
    { id: 'end', controls: buttons.slice(center + 1) },
  ]
})
const phoneMiniPlayerButtons = computed(() => getAvailableMiniPlayerButtons(phoneMiniPlayerControls.value))

/** @param {string} control a mini player button other than play/pause */
function getMiniPlayerButtonLabel(control) {
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  return t(MINI_PLAYER_BUTTONS[control].labelKey)
}

/** @param {string} control a mini player button other than play/pause */
function runMiniPlayerButton(control) {
  switch (control) {
    case 'previous':
      emit('skip-to-prev')
      break
    case 'next':
      emit('skip-to-next')
      break
    case 'rewind':
      seekBySeconds(-10, false, false, false)
      break
    case 'forward':
      seekBySeconds(10, false, false, false)
      break
  }
}

const mobileMiniBarControlsDisabled = computed(() => Boolean(scrollMiniPlayerDragStyle.value || scrollMiniPlayerAnimating.value || mobileMiniPlayerDismissSettling.value))
const mobileMiniBarSeekDisabled = computed(() => mobileMiniBarControlsDisabled.value || !hasLoaded.value || !seekingIsPossible.value || !mobileMiniBarHasSeekRange.value)
const mobileMiniBarSeeking = ref(false)
watch([mobileMiniBarSeekDisabled, scrollMiniPlayerActive], ([disabled, active]) => {
  if (disabled || !active) mobileMiniBarSeeking.value = false
})
const mobileMiniBarProgressFill = useTemplateRef('mobileMiniBarProgressFill')
const mobileMiniBarSeekInput = useTemplateRef('mobileMiniBarSeekInput')
const scrollMiniProgressFill = useTemplateRef('scrollMiniProgressFill')
const scrollMiniSeekInput = useTemplateRef('scrollMiniSeekInput')

// Progress changes on every timeupdate. Writing it here instead of binding it
// in the template keeps the player's render function out of playback.
function renderMiniPlayerProgress() {
  const progress = mobileMiniBarProgress.value
  for (const fill of [mobileMiniBarProgressFill.value, scrollMiniProgressFill.value]) {
    if (fill) fill.style.transform = `scaleX(${progress})`
  }
  for (const input of [mobileMiniBarSeekInput.value, scrollMiniSeekInput.value]) {
    if (!input) continue
    const value = String(progress * 100)
    if (input.value !== value) input.value = value
    const range = player?.seekRange()
    input.setAttribute('aria-valuetext', formatDurationAsTimestamp(range
      ? range.start + (range.end - range.start) * progress
      : 0))
  }
}

watch(
  [mobileMiniBarProgress, mobileMiniBarProgressFill, mobileMiniBarSeekInput, scrollMiniProgressFill, scrollMiniSeekInput],
  renderMiniPlayerProgress,
  { flush: 'post' }
)

/** @param {Event} event */
function handleMobileMiniBarSeekInput(event) {
  if (mobileMiniBarSeekDisabled.value || !(event.target instanceof HTMLInputElement)) return
  const fraction = Math.min(1, Math.max(0, event.target.valueAsNumber / 100))
  if (!Number.isFinite(fraction)) return
  const range = player.seekRange()
  // An absolute position, not an offset from a pending target.
  pendingSeek.value = null
  seekBySeconds(range.start + (range.end - range.start) * fraction - video.value.currentTime, false, false, false)
  updateMobileMiniBarProgress()
}

/** @param {PointerEvent} event */
function startMobileMiniBarSeek(event) {
  if (mobileMiniBarSeekDisabled.value || !event.isPrimary || event.button !== 0) return
  mobileMiniBarSeeking.value = true
  seekHistoryJump = null
  event.currentTarget.setPointerCapture(event.pointerId)
}

// The window may have resized while docked. Measure the settled inline
// player once, after the return animation, rather than its scaled bounds.
watch([scrollMiniPlayerActive, scrollMiniPlayerAnimating, scrollMiniPlayerDragStyle], ([active, animating, dragging]) => {
  if (!active && !animating && !dragging) nextTick(remeasureControlPanelWidth)
})

let androidRotationFullscreen = false
let androidRotationOrientationLocked = false
let androidRotationLockAttempt = 0

function exitAndroidRotationFullscreen() {
  androidRotationLockAttempt++
  if (!androidRotationFullscreen) return
  androidRotationFullscreen = false
  syncFullscreenButtonState()
  if (androidRotationOrientationLocked) {
    androidRotationOrientationLocked = false
    setLandscapeOrientation(false).catch(() => {})
  }
  if (fullWindowEnabled.value) events.dispatchEvent(new CustomEvent('setFullWindow', { detail: false }))
  if (androidFullscreenHost?.matches(':popover-open')) androidFullscreenHost.hidePopover()
  androidFullscreenHost?.removeAttribute('popover')
  setAndroidNavigationBarVisible(true).catch(() => {})
  syncAndroidStatusBarVisibility()
}

function handleAndroidRotationPopoverToggle(event) {
  if (event.newState === 'closed') exitAndroidRotationFullscreen()
}

function handleAndroidRotation(landscape) {
  if (!isActiveTab.value || !ui || !fullWindowListenerReady || touchControlsLocked.value) return
  if (pictureInPictureActive.value || androidFullscreenEntering) return
  if (!landscape) {
    if (androidRotationFullscreen) exitAndroidRotationFullscreen()
    // A late portrait display event from the previous exit must not end
    // fullscreen that was entered again since. Physical rotation is current.
    else if (isNativeFullscreenActive() && (fullscreenRotationIgnoresSystemLock.value || !isLandscapeLocked())) {
      document.exitFullscreen().catch(() => {})
    }
    return
  }
  // Resume can deliver portrait before the visibility event reaches the renderer.
  if (!mobileAdjustmentsVisible.value) return
  // Use display rotation by default; physical rotation is an explicit opt-in.
  if (!enterFullscreenOnDisplayRotate.value) return
  enterAndroidRotationFullscreen(fullscreenRotationIgnoresSystemLock.value)
}

// Unlike native fullscreen, this needs no user activation, so it also serves
// the Full Screen default viewing mode.
function enterAndroidRotationFullscreen(lockLandscape) {
  if (scrollMiniPlayerActive.value || audioOnlyMedia.value || props.shortsPlayer) return
  if (!video.value?.readyState || pictureInPictureActive.value) return
  if (androidRotationFullscreen || isNativeFullscreenActive() || !androidFullscreenHost) return
  androidFullscreenHost.setAttribute('popover', 'manual')
  androidFullscreenHost.showPopover()
  androidRotationFullscreen = true
  events.dispatchEvent(new CustomEvent('setFullWindow', { detail: true }))
  if (!fullWindowEnabled.value) {
    exitAndroidRotationFullscreen()
    return
  }
  syncFullscreenButtonState()
  if (lockLandscape) {
    androidRotationOrientationLocked = true
    const attempt = ++androidRotationLockAttempt
    setLandscapeOrientation(true).catch(() => {
      if (attempt === androidRotationLockAttempt) exitAndroidRotationFullscreen()
    })
  }
  setAndroidNavigationBarVisible(false).catch(() => {})
  syncAndroidStatusBarVisibility()
}

// Keep rotation fullscreen while Watch loads the next video. Until another
// player adopts it, portrait or closing Watch still ends it.
function handOffAndroidRotationFullscreen() {
  const host = androidFullscreenHost
  if (!androidRotationFullscreen || !host?.isConnected) return
  androidRotationFullscreen = false
  const handoff = {
    orientationLocked: androidRotationOrientationLocked,
    released: false,
    release() {
      if (handoff.released) return
      handoff.released = true
      handoff.stopRotation()
      if (handoff.orientationLocked) setLandscapeOrientation(false).catch(() => {})
      if (host.matches(':popover-open')) host.hidePopover()
      host.removeAttribute('popover')
      setAndroidNavigationBarVisible(true).catch(() => {})
    },
  }
  androidRotationFullscreenHandoffs.set(host, handoff)
  handoff.stopRotation = (fullscreenRotationIgnoresSystemLock.value ? observeAndroidDeviceRotation : observeAndroidDisplayRotation)(landscape => {
    if (!landscape) handoff.release()
  })
}

function adoptAndroidRotationFullscreen() {
  const handoff = androidRotationFullscreenHandoffs.get(androidFullscreenHost)
  if (!handoff) return
  androidRotationFullscreenHandoffs.delete(androidFullscreenHost)
  // Portrait already ended this fullscreen while the video loaded.
  if (handoff.released) {
    startInFullwindow = false
    return
  }
  if (!props.startInFullwindow || props.shortsPlayer || !isActiveTab.value) {
    handoff.release()
    return
  }
  handoff.stopRotation()
  androidRotationFullscreen = true
  androidRotationOrientationLocked = handoff.orientationLocked
  syncFullscreenButtonState()
  syncAndroidStatusBarVisibility()
}

let stopAndroidRotation = () => {}
watch([enterFullscreenOnDisplayRotate, isActiveTab, fullscreenRotationIgnoresSystemLock], ([enabled, active, ignoreLock]) => {
  stopAndroidRotation()
  exitAndroidRotationFullscreen()
  stopAndroidRotation = enabled && active && process.env.IS_CAPACITOR && !process.env.IS_IOS
    ? (ignoreLock ? observeAndroidDeviceRotation : observeAndroidDisplayRotation)(handleAndroidRotation)
    : () => {}
}, { immediate: true })
onBeforeUnmount(() => {
  handOffAndroidRotationFullscreen()
  stopAndroidRotation()
  exitAndroidRotationFullscreen()
  androidFullscreenHost?.removeEventListener('toggle', handleAndroidRotationPopoverToggle)
})

// Shaka's fullscreen button only knows native fullscreen and updates on
// fullscreenchange. Rotation fullscreen also exits through it, so show that.
// Overriding isFullScreenEnabled instead would make Shaka exit native
// fullscreen on unload and Picture-in-Picture while none is active.
function syncFullscreenButtonState() {
  const controls = ui?.getControls()
  const button = controls?.getControlsContainer().querySelector('.shaka-fullscreen-button')
  if (!(button instanceof HTMLElement)) return
  const enabled = androidRotationFullscreen || controls.isFullScreenEnabled()
  button.querySelector(':scope > .shaka-ui-icon > path')?.setAttribute('d', enabled
    ? shaka.ui.Enums.MaterialDesignSVGIcons.EXIT_FULLSCREEN
    : shaka.ui.Enums.MaterialDesignSVGIcons.FULLSCREEN)
  button.ariaLabel = controls.getLocalization().resolve(enabled ? 'EXIT_FULL_SCREEN' : 'FULL_SCREEN')
  button.ariaPressed = String(enabled)
}

function handleFullscreenButtonClick(event) {
  finishAndroidFullscreenExit(true)
  if (androidRotationFullscreen) {
    event.preventDefault()
    event.stopImmediatePropagation()
    exitAndroidRotationFullscreen()
    return
  }
  handleScrollMiniFullscreenButtonClick(event)
}

const mobileFullscreenBrightnessActive = computed(() => process.env.IS_CAPACITOR &&
  isActiveTab.value && !scrollMiniPlayerActive.value && mobileAdjustmentsVisible.value &&
  isFullscreen.value && store.getters.getMobileFullscreenBrightness)
watch(mobileFullscreenBrightnessActive, enabled => mobileAdjustments.setFullscreenBrightness(Boolean(enabled)))
watch([isActiveTab, scrollMiniPlayerActive, mobileAdjustmentsVisible, () => props.videoId], ([active, , visible, videoId], [, , previousVisible, previousVideoId]) => {
  // Revealing retained Watch during an upward drag presents this player
  // again. That transition must not cancel the gesture that caused it.
  // A committed close also survives visibility changes for the same video.
  resetMobileAdjustments(Boolean(videoId === previousVideoId && (
    (scrollMiniPlayerDragStyle.value && active && visible) ||
    (mobileMiniPlayerDismissSettling.value && visible !== previousVisible)
  )))
  if (mobileFullscreenBrightnessActive.value) mobileAdjustments.setFullscreenBrightness(true)
})
watch(() => [store.getters.getMobileLeftSwipeAction, store.getters.getMobileRightSwipeAction, store.getters.getEnableMobileFullscreenSeek], () => {
  cancelMobileFullscreenGesture()
  mobileAdjustments.cancel()
})
function handleMobileAdjustmentsVisibility() {
  mobileAdjustmentsVisible.value = !isAppHidden()
  // A Full Screen start that arrived while hidden waits for the app to return.
  if (process.env.IS_CAPACITOR && !process.env.IS_IOS && mobileAdjustmentsVisible.value) applyPendingPresentationModes()
  if (process.env.IS_IOS && !mobileAdjustmentsVisible.value && !store.getters.getContinuePlaybackWhenScreenIsLocked) {
    pauseWhenMuted.cancelResume()
    video.value?.pause()
  }
}
onMounted(() => document.addEventListener('visibilitychange', handleMobileAdjustmentsVisibility))
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', handleMobileAdjustmentsVisibility)
  resetMobileAdjustments()
})

watch(scrollMiniPlayerDetached, (detached) => {
  isCrossTabMiniPlayerPresented.value = detached
  tabMediaCoordinator.setMiniPlayer(mediaTabId, detached)
}, { immediate: true })
// Synchronous, so the ended event that hides a mini player over another
// tab already finds the handoff to the next video's player.
watch([scrollMiniPlayerDetached, scrollMiniPlaceholderHeight], ([detached, height]) => {
  if (detached) {
    miniPlayerHandoffHeight = height
    miniPlayerStartPending.value = false
  } else if (video.value?.ended && miniPlayerHandoffHeight > 0 && !scrollMiniPlayerDismissed.value) {
    miniPlayerStartPending.value = true
  }
}, { flush: 'sync' })

/**
 * The inline height that the next player of this Watch page needs to take
 * over the mini player, or 0 when this one does not play there.
 */
function getMiniPlayerHandoffHeight() {
  // A mini player that turned into Picture-in-Picture docks again once the window closes.
  return scrollMiniPlayerDetached.value || miniPlayerStartPending.value || pictureInPictureActive.value
    ? miniPlayerHandoffHeight
    : 0
}

watch([isActiveTab, isCrossTabMiniPlayerPresented, scrollMiniPlayerDismissed, audioPlayerMode], () => {
  screenWakeBinding?.update()
})

// Logical tabs restore their saved scroll position after becoming active.
// Refresh once that restoration is complete so an already-active mini player
// is placed directly at its saved bounds instead of replaying its entrance.
useTabLifecycle({
  activate: () => updateScrollMiniPlayer({ animateActivation: false }),
  deactivate: rememberDockOrigin
})

const ambientModeVisible = computed(() => {
  return isActiveTab.value &&
    ambientMode.value &&
    !audioOnlyMedia.value &&
    !videoHidden.value &&
    props.vrProjection !== 'EQUIRECTANGULAR' &&
    props.vrProjection !== 'VR180' &&
    !scrollMiniPlayerActive.value &&
    !scrollMiniPlayerAnimating.value &&
    !scrollMiniPlayerDragStyle.value
})

const musicVisualizerActive = computed(() => {
  return musicVisualizerEnabled.value &&
    isActiveTab.value &&
    !videoHidden.value &&
    !scrollMiniPlayerActive.value &&
    !scrollMiniPlayerAnimating.value &&
    !scrollMiniPlayerDragStyle.value &&
    !playerPaused.value
})

const { musicVisualizerCanvas } = useMusicVisualizer({
  active: musicVisualizerActive,
  video,
  sourceKey: () => `${props.videoId}:${props.playbackSourceKey}`,
})

const fullscreenAmbientBarsVisible = computed(() => {
  const aspectRatio = annotationVideoAspectRatio.value
  // A quarter turn fits the turned frame into the element.
  const contentAspectRatio = aspectRatio !== null && videoRotation.value % 180 !== 0 ? 1 / aspectRatio : aspectRatio
  const elementWidth = videoElementWidth.value
  const elementHeight = videoElementHeight.value

  if (!isFullscreen.value || contentAspectRatio === null ||
    elementWidth === 0 || elementHeight === 0) {
    return false
  }

  const fittedWidth = Math.min(elementWidth, elementHeight * contentAspectRatio)
  const fittedHeight = Math.min(elementHeight, elementWidth / contentAspectRatio)
  const minimumBarSize = 1

  return elementWidth - fittedWidth > minimumBarSize ||
    elementHeight - fittedHeight > minimumBarSize
})

const { ambientCanvas, ambientFullscreenCanvas, ambientLayoutCanvas } = useAmbientMode({
  enabled: ambientModeVisible,
  mirrored: mirrorVideo,
  rotation: videoRotation,
  video,
})

function updateVideoElementGeometry() {
  if (video.value) {
    const video_ = video.value
    if (!isElementRendered(video_) || video_.clientWidth === 0 || video_.clientHeight === 0) return
    const devicePixelRatio = window.devicePixelRatio > 1 ? window.devicePixelRatio : 1

    videoElementWidth.value = video_.clientWidth * devicePixelRatio
    videoElementHeight.value = video_.clientHeight * devicePixelRatio
    videoElementLayoutHeight.value = video_.clientHeight
    videoElementLayoutWidth.value = video_.clientWidth
    updateVideoIntrinsicSize()
    updateAnnotationVideoAspectRatio()
    updateScrollMiniVideoAspectRatio()
  }
}

/** @type {ResizeObserver} */
const videoResizeObserver = new ResizeObserver(updateVideoElementGeometry)

/** @type {PictureInPictureWindow | null} */
let pipWindow = null
const pipWindowWidth = ref(null)
const pipWindowHeight = ref(null)

/**
 * @param {PictureInPictureEvent} event
 */
function handleEnterPictureInPicture(event) {
  pictureInPictureActive.value = true
  pictureInPictureStartPending.value = false
  pipWindow = event.pictureInPictureWindow
  tabMediaCoordinator.setPictureInPicture(mediaTabId, true)
  handlePictureInPictureResize()
  pipWindow.addEventListener('resize', handlePictureInPictureResize)

  if (scrollMiniPlayerActive.value) {
    deactivateScrollMiniPlayer()
  }

  notifyPictureInPictureState(true)
  syncPipToggleState(true)
}

function handleLeavePictureInPicture() {
  pictureInPictureActive.value = false
  tabMediaCoordinator.setPictureInPicture(mediaTabId, false)

  if (pipWindow) {
    pipWindow.removeEventListener('resize', handlePictureInPictureResize)
  }

  pipWindow = null
  pipWindowWidth.value = null
  pipWindowHeight.value = null

  notifyPictureInPictureState(false)
  syncPipToggleState(false)

  updateScrollMiniPlayer()
}

// The inline player only shows a poster during Picture-in-Picture, so keep its
// controls up instead of fading them as over a playing video. showUI()
// restarts the fade once Picture-in-Picture ends.
watch(pictureInPictureActive, active => {
  const controls = ui?.getControls()
  if (!controls) return
  keepControlsShown(controls, 'pictureInPicture', active)
  controls.showUI()
})

function handlePictureInPictureResize() {
  const devicePixelRatio = window.devicePixelRatio > 1 ? window.devicePixelRatio : 1

  pipWindowWidth.value = pipWindow.width * devicePixelRatio
  pipWindowHeight.value = pipWindow.height * devicePixelRatio
}

function clearDisplayedCaptions() {
  const textContainer = container.value?.getElementsByClassName('shaka-text-container')[0]

  if (textContainer instanceof HTMLElement) {
    textContainer.replaceChildren()
  }
}

function wrapTextTrackSelection() {
  const selectTextTrack = player.selectTextTrack.bind(player)

  // Shaka's own UI only passes the track, so anything without `isUserAction`
  // is a selection the user made themselves. Only picking a track in the menu
  // changes the remembered auto-translation, toggling captions on doesn't.
  player.selectTextTrack = (track = null, isUserAction = true, isTrackChoice = isUserAction) => {
    const activeTextTrack = player.getTextTracks().find(textTrack => textTrack.active)

    if (isUserAction) {
      // A caption chosen while the tracks are still being added must not be replaced by the restored one
      restoreCaptionIndex = null

      // For videos played from a URL, Shaka applies the preferred captions only after the first frame
      // has loaded, if no captions are on by then. Drop the preference so it can't undo the user's choice.
      if (player.getConfiguration().preferredText.length > 0) {
        player.configure('preferredText', [])
      }

      emit('subtitles-state-user-set', track !== null)
    }

    if (track === null) {
      clearDisplayedCaptions()
    } else {
      lastSelectedCaptionTrack = track

      if (isTrackChoice) {
        rememberAutoTranslatedCaption(track)
      }

      if (activeTextTrack && activeTextTrack.id !== track.id) {
        selectTextTrack(null)
        clearDisplayedCaptions()
      }
    }

    selectTextTrack(track)
    emit('subtitles-state-updated', track !== null)
  }
}

const playerWidth = computed(() => Math.round(pipWindowWidth.value ?? videoElementWidth.value))
const playerHeight = computed(() => Math.round(pipWindowHeight.value ?? videoElementHeight.value))
const compactAutoplayLayout = computed(() => playerHeight.value > 0 && playerHeight.value <= 440)
const tinyAutoplayLayout = computed(() => playerWidth.value > 0 && playerWidth.value <= 360)

// #endregion video event handlers

// #region SABR

/** @type {shaka.extern.Manifest | undefined} */
let sabrManifest

/** @type {import('../../helpers/player/SabrSchemePlugin').SabrStream | undefined} */
let sabrStream
/** @type {AbortController | undefined} */
let sabrAbortController
/** @type {AbortController | undefined} */
let foregroundLoadAbortController

const sabrBackoffRemainingMs = ref(0)
const sabrBackoffDurationMs = ref(0)
/** @type {number|null} */
let sabrBackoffIntervalId = null

const preRollRemainingMs = ref(0)
const preRollDurationMs = ref(0)
/** @type {number|null} */
let preRollIntervalId = null

const countdownRemainingMs = computed(() => sabrBackoffRemainingMs.value || preRollRemainingMs.value)
const countdownDurationMs = computed(() => sabrBackoffRemainingMs.value > 0 ? sabrBackoffDurationMs.value : preRollDurationMs.value)
const showCountdownOverlay = computed(() => countdownRemainingMs.value > 0)
// A countdown shows the wait itself and keeps the play button to cancel autoplay.
const autoplayLoading = computed(() => autoplayPending.value && !showCountdownOverlay.value)
const countdownTimeSeconds = computed(() => +(countdownRemainingMs.value / 1000).toFixed(1))
const countdownTimeLabel = computed(() => `${countdownTimeSeconds.value}s`)
const countdownAriaLabel = computed(() => {
  // Whole seconds, so the live region doesn't change on every 100 ms tick.
  const remindingTimeSeconds = Math.ceil(countdownRemainingMs.value / 1000)
  if (sabrBackoffRemainingMs.value > 0) {
    return t('Video.Watch.Remaining SABR backoff time: {remindingTimeSeconds}s', { remindingTimeSeconds })
  }

  return t('Video.Watch.Remaining preroll-ad time: {remindingTimeSeconds}s', { remindingTimeSeconds })
})
const COUNTDOWN_RING_RADIUS = 38
const countdownRingCircumference = 2 * Math.PI * COUNTDOWN_RING_RADIUS
const countdownRingDashoffset = computed(() => {
  if (countdownDurationMs.value <= 0) {
    return countdownRingCircumference
  }

  const progress = 1 - (countdownRemainingMs.value / countdownDurationMs.value)
  const clampedProgress = Math.min(1, Math.max(0, progress))
  return countdownRingCircumference * (1 - clampedProgress)
})
// The countdown ticks every 100 ms. Binding these in the template rendered the
// whole player again on each tick, so they are written to the overlay directly.
const countdownOverlay = useTemplateRef('countdownOverlay')
watch([countdownOverlay, countdownAriaLabel], ([overlay, label]) => {
  overlay?.setAttribute('aria-label', label)
}, { flush: 'post' })
watch([countdownOverlay, countdownRingDashoffset], ([overlay, offset]) => {
  overlay?.querySelector('.countdownRingProgress')?.setAttribute('stroke-dashoffset', String(offset))
}, { flush: 'post' })

function requestTabPreviewRefresh(delayMs = SABR_BACKOFF_PREVIEW_REFRESH_DELAY_MS) {
  if (
    !process.env.IS_ELECTRON ||
    typeof window.ftElectron?.tabs?.requestPreviewRefresh !== 'function'
  ) {
    return
  }

  window.ftElectron.tabs.requestPreviewRefresh({ tabId, delayMs })
}

function clearSabrBackoffTimer({ refreshPreview = false } = {}) {
  if (sabrBackoffIntervalId !== null) {
    clearInterval(sabrBackoffIntervalId)
    sabrBackoffIntervalId = null
  }

  sabrBackoffRemainingMs.value = 0
  sabrBackoffDurationMs.value = 0

  if (refreshPreview) {
    requestTabPreviewRefresh()
  }
}

function clearPreRollTimer() {
  if (preRollIntervalId !== null) {
    clearInterval(preRollIntervalId)
    preRollIntervalId = null
  }

  preRollRemainingMs.value = 0
  preRollDurationMs.value = 0
}

function startSabrBackoffTimer(backoffMs) {
  if (props.localFilePlayback || props.manifestMimeType !== MANIFEST_TYPE_SABR || ignoreErrors || video.value?.ended || backoffMs <= 0) {
    clearSabrBackoffTimer({ refreshPreview: true })
    return
  }

  const endsAt = Date.now() + backoffMs
  sabrBackoffDurationMs.value = backoffMs

  const updateRemainingMs = () => {
    const remainingMs = Math.max(0, endsAt - Date.now())
    sabrBackoffRemainingMs.value = remainingMs

    if (remainingMs === 0) {
      clearSabrBackoffTimer({ refreshPreview: true })
    }
  }

  if (sabrBackoffIntervalId !== null) {
    clearInterval(sabrBackoffIntervalId)
  }

  updateRemainingMs()
  requestTabPreviewRefresh()
  sabrBackoffIntervalId = setInterval(updateRemainingMs, 100)
}

function startPreRollTimer(delayMs) {
  if (delayMs <= 0) {
    clearPreRollTimer()
    return
  }

  const endsAt = Date.now() + delayMs
  preRollDurationMs.value = delayMs

  const updateRemainingMs = () => {
    const remainingMs = Math.max(0, endsAt - Date.now())
    preRollRemainingMs.value = remainingMs

    if (remainingMs === 0) {
      clearPreRollTimer()
    }
  }

  if (preRollIntervalId !== null) {
    clearInterval(preRollIntervalId)
  }

  updateRemainingMs()
  preRollIntervalId = setInterval(updateRemainingMs, 100)
}

function ensureSabrStream() {
  if (!process.env.SUPPORTS_LOCAL_API || sabrStream || !props.sabrData) return

  sabrStream = /** @__NOINLINE__ */ setupSabrScheme(props.sabrData, () => player, () => sabrManifest, playerWidth, playerHeight)
  sabrAbortController = new AbortController()
  sabrStream.onBackoffRequested(({ backoffMs }) => {
    startSabrBackoffTimer(backoffMs)
  })
  sabrStream.onReloadOnce((reloadPlaybackContext, reason) => {
    sabrAbortController.abort()
    clearSabrBackoffTimer()
    const mediaWithheld = reason?.mediaWithheld === true
    if (shortsNavigationSuspended.value) {
      // The parent handles reloads for the presented Short only.
      suspendedShortsSabrReload = { reloadPlaybackContext, mediaWithheld }
      return
    }
    emit('player-reload-requested', { ...getSabrReloadState(), reloadPlaybackContext, mediaWithheld })
  })
  sabrStream.onAttestationFailed(() => {
    // A suspended Short meets the withheld media once it plays again
    if (!shortsNavigationSuspended.value) emit('sabr-attestation-failed', getSabrReloadState())
  })
}

ensureSabrStream()

// #endregion SABR

// #region request/response filters

/** @type {shaka.extern.RequestFilter} */
function requestFilter(type, request, _context) {
  if (type === RequestType.SEGMENT) {
    request.uris = request.uris.map(avoidUnreachableGoogleVideoHost)
    const url = new URL(request.uris[0])
    if (url.hostname.endsWith('.googlevideo.com')) {
      setGoogleVideoConnectionTimeout(request, player.getConfiguration().streaming.retryParameters.connectionTimeout)
    }
    const isSabrRequest = props.sabrData && url.protocol === `${props.sabrData.scheme}:`

    prepareGoogleVideoRequest(request, isSabrRequest)
  }
}

/** @type {shaka.extern.ResponseFilter} */
function responseFilter(type, response, context) {
  if (type === RequestType.SEGMENT) {
    const url = new URL(response.uri)

    if (props.sabrData && url.protocol === `${props.sabrData.scheme}:`) {
      return
    }

    if (response.data && response.data.byteLength > 4 &&
      new DataView(response.data).getUint32(0) === HTTP_IN_HEX) {
      // Interpret the response data as a URL string.
      const responseAsString = shaka.util.StringUtils.fromUTF8(response.data)

      const retryParameters = player.getConfiguration().streaming.retryParameters

      // Make another request for the redirect URL.
      const uris = [responseAsString]
      const redirectRequest = shaka.net.NetworkingEngine.makeRequest(uris, retryParameters)
      // Return the redirect request instead of awaiting it. Aborting a request
      // (on seeks, quality switches and unload) waits for a pending filter,
      // but aborts an operation the filter returns. Otherwise, leaving a
      // video on a slow connection waits for the whole redirected segment.
      return player.getNetworkingEngine().request(type, redirectRequest, context).chain((redirectResponse) => {
        // Modify the original response to contain the results of the redirect
        // response.
        response.data = redirectResponse.data
        response.headers = redirectResponse.headers
        response.uri = redirectResponse.uri
      })
    } else {
      // Fix positioning for auto-generated subtitles
      if (url.hostname.endsWith('.youtube.com') && url.pathname === '/api/timedtext' &&
        url.searchParams.get('caps') === 'asr' && url.searchParams.get('kind') === 'asr' && url.searchParams.get('fmt') === 'vtt') {
        const stringBody = new TextDecoder().decode(response.data)
        // position:0% for LTR text and position:100% for RTL text
        const cleaned = stringBody.replaceAll(/ align:start position:(?:10)?0%$/gm, '')

        response.data = new TextEncoder().encode(cleaned).buffer
      }
    }
  } else if (type === RequestType.MANIFEST && context.type === AdvancedRequestType.MASTER_PLAYLIST) {
    const manifest = new TextDecoder().decode(response.data)
    response.data = new TextEncoder().encode(ignoreLoneHlsVideoDefaults(preferOriginalHlsAudio(manifest))).buffer
  } else if (type === RequestType.MANIFEST && context.type === AdvancedRequestType.MEDIA_PLAYLIST) {
    const url = new URL(response.uri)

    let modifiedText

    // Fixes proxied HLS manifests, as Invidious replaces the path parameters with query parameters,
    // so shaka-player isn't able to infer the mime type from the `/file/seg.ts` part like it does for non-proxied HLS manifests.
    // Shaka-player does attempt to detect it with HEAD request but the `Content-Type` header is `application/octet-stream`,
    // which still doesn't tell shaka-player how to handle the stream because that's the equivalent of saying "binary data".
    if (url.searchParams.has('local')) {
      const stringBody = new TextDecoder().decode(response.data)

      modifiedText = stringBody.replaceAll(/https?:\/\/.+$/gm, hlsProxiedUrlReplacer)
    }

    // The audio-only streams are actually raw AAC, so correct the file extension from `.ts` to `.aac`
    if (/\/itag\/23[34]\//.test(url.pathname) || url.searchParams.get('itag') === '233' || url.searchParams.get('itag') === '234') {
      if (!modifiedText) {
        modifiedText = new TextDecoder().decode(response.data)
      }

      modifiedText = modifiedText.replaceAll('/file/seg.ts', '/file/seg.aac')
    }

    if (modifiedText) {
      response.data = new TextEncoder().encode(modifiedText).buffer
    }
  }
}

// #endregion request/response filters

// #region set quality

/**
 * @param {number | undefined} width
 * @param {number | undefined} height
 * @returns {string | null}
 */
function getQualityFromDimensions(width, height) {
  if (typeof width !== 'number' || typeof height !== 'number') {
    return null
  }

  return `${height > width ? width : height}`
}

/**
 * @returns {string | null}
 */
function getActiveVariantQuality() {
  const activeVariant = player?.getVariantTracks().find(track => track.active)

  if (!activeVariant) {
    return null
  }

  const quality = getDashQualityFromDimensions(activeVariant.width, activeVariant.height)
  return quality === null ? null : `${quality}`
}

/**
 * The languages the user reads, when dubs replace original audio in other languages.
 * @returns {string[] | null}
 */
function getAutoDubLanguages() {
  return store.getters.getAutoSelectDubs ? getReadableLanguagesFromSettings() : null
}

/**
 * Automatic quality starts with the main audio, so switch it to a dub in a
 * readable language when the original audio is in none.
 */
function selectReadableDubAudioTrack() {
  const dubLanguages = getAutoDubLanguages()
  if (!dubLanguages || !hasMultipleAudioTracks.value) return

  const variants = getDefaultAudioVariants(player.getVariantTracks(), dubLanguages)
  if (variants.length === 0 || variants.some(variant => variant.active)) return

  const { language, label } = variants[0]
  const track = [...deduplicateAudioTracks(player.getAudioTracks()).values()]
    .find(audioTrack => audioTrack.language === language && audioTrack.label === label)
  if (track) player.selectAudioTrack(track)
}

/**
 * @param {number} quality
 * @param {number | undefined} audioBandwidth
 * @param {string | undefined} label
 * @param {object} [options]
 * @param {boolean} [options.keepActiveQuality] leaves a variant of the same quality playing,
 *   which the start of playback already chose
 * @param {number | null} [options.clearBufferSafeMargin] replaces the buffered media after this many
 *   seconds with the new quality, instead of playing all of it first
 * @param {string} [options.language] the audio language to keep when the audio has no label
 */
function setDashQuality(quality, audioBandwidth, label, { keepActiveQuality = false, clearBufferSafeMargin = null, language } = {}) {
  let variants = player.getVariantTracks()

  if (label) {
    variants = variants.filter(variant => variant.label === label)
  } else if (language && variants.some(variant => variant.language === language)) {
    variants = variants.filter(variant => variant.language === language)
  } else if (hasMultipleAudioTracks.value) {
    variants = getDefaultAudioVariants(variants, getAutoDubLanguages())
  }

  // In the codecs that automatic quality would play, so the preferred codec
  // can limit the resolution
  const autoVariants = variants.filter(variant => autoQualityVideoIds.has(variant.videoId))
  if (autoVariants.length > 0) {
    variants = autoVariants
  }

  if (variants.length === 0) return
  const isPortrait = variants[0].height > variants[0].width

  let matches = variants.filter(variant => {
    return quality === getDashQualityFromDimensions(variant.width, variant.height)
  })

  if (matches.length === 0) {
    matches = variants.filter(variant => {
      return quality > (isPortrait ? variant.width : variant.height)
    })
  }

  if (matches.length === 0) {
    const dimension = isPortrait ? 'width' : 'height'
    const lowest = Math.min(...variants.map(variant => variant[dimension]).filter(Number.isFinite))
    matches = variants.filter(variant => variant[dimension] === lowest)
    if (matches.length === 0) matches = [variants[0]]
  }

  matches.sort((a, b) => isPortrait ? b.width - a.width : b.height - a.height)

  let chosenVariant

  if (typeof audioBandwidth === 'number') {
    const width = matches[0].width
    const height = matches[0].height

    matches = matches.filter(variant => variant.width === width && variant.height === height)

    chosenVariant = findMostSimilarAudioBandwidth(matches, audioBandwidth)
  } else {
    chosenVariant = matches[0]
  }

  if (keepActiveQuality) {
    const active = player.getVariantTracks().find(track => track.active)
    // Playback starts with the main audio, which a readable dub may replace
    if (active && active.language === chosenVariant.language && active.label === chosenVariant.label &&
      getDashQualityFromDimensions(active.width, active.height) ===
      getDashQualityFromDimensions(chosenVariant.width, chosenVariant.height)) return
  }

  if (clearBufferSafeMargin === null) {
    player.selectVariantTrack(chosenVariant)
  } else {
    player.selectVariantTrack(chosenVariant, true, clearBufferSafeMargin)
  }
}

/**
 * @param {number|null} playbackPosition
 * @param {number|undefined} previousQuality
 * @param {number|null|undefined} playbackRate
 */
async function setLegacyQuality(playbackPosition = null, previousQuality = undefined, playbackRate = undefined) {
  if (typeof previousQuality === 'undefined') {
    previousQuality = preferredVideoQuality.value
  }

  if (props.legacyFormats.length === 0) { return }

  const format = findLegacyFormatForQuality(props.legacyFormats, previousQuality)

  hasMultipleAudioTracks.value = false

  events.dispatchEvent(new CustomEvent('setLegacyFormat', {
    detail: {
      format,
      playbackPosition,
      playbackRate
    }
  }))
}

// #endregion set quality

// #region stats

function gatherInitialStatsValues() {
  /** @type {HTMLVideoElement} */
  const video_ = video.value

  stats.volume = (video_.volume * 100).toFixed(1)

  if (props.format === 'legacy') {
    updateLegacyQualityStats(activeLegacyFormat.value)
  }

  if (!hasLoaded.value) {
    player.addEventListener('loaded', () => {
      if (showStats.value) {
        if (props.format !== 'legacy') {
          updateQualityStats({
            newTrack: player.getVariantTracks().find(track => track.active)
          })
        }

        updateStats()
      }
    }, {
      once: true
    })

    return
  }

  if (props.format !== 'legacy') {
    updateQualityStats({
      newTrack: player.getVariantTracks().find(track => track.active)
    })
  }

  updateStats()
}

/**
 * @param {{
 *   type: ('adaptation'|'variantchanged'),
 *   newTrack: shaka.extern.Track,
 *   oldTrack: shaka.extern.Track
 * }} track
 */
function updateQualityStats({ newTrack }) {
  if (!showStats.value || props.format === 'legacy') {
    return
  }

  stats.bitrate = (newTrack.bandwidth / 1000).toFixed(2)

  // Combined audio and video HLS streams
  if (newTrack.videoCodec?.includes(',')) {
    stats.codecs.audioItag = ''
    stats.codecs.videoItag = ''

    const [audioCodec, videoCodec] = newTrack.videoCodec.split(',')

    stats.codecs.audioCodec = audioCodec
    stats.codecs.videoCodec = videoCodec

    stats.resolution.frameRate = newTrack.frameRate
    stats.resolution.width = newTrack.width
    stats.resolution.height = newTrack.height
  } else {
    stats.codecs.audioItag = newTrack.originalAudioId.split('-', 1)[0]
    stats.codecs.audioCodec = newTrack.audioCodec

    if (props.format === 'dash') {
      stats.resolution.frameRate = newTrack.frameRate

      stats.codecs.videoItag = newTrack.originalVideoId.split('-', 1)[0]
      stats.codecs.videoCodec = newTrack.videoCodec

      stats.resolution.width = newTrack.width
      stats.resolution.height = newTrack.height
    }
  }
}

function updateLegacyQualityStats(newFormat) {
  if (!showStats.value || props.format !== 'legacy') {
    return
  }

  const { fps, bitrate, mimeType, itag, width, height } = newFormat

  const codecsMatch = mimeType.match(/codecs="(?<videoCodec>.+), ?(?<audioCodec>.+)"/)

  stats.codecs.audioItag = itag
  stats.codecs.audioCodec = codecsMatch?.groups?.audioCodec ?? ''

  stats.codecs.videoItag = itag
  stats.codecs.videoCodec = codecsMatch?.groups?.videoCodec ?? ''

  stats.resolution.frameRate = fps

  stats.bitrate = (bitrate / 1000).toFixed(2)

  stats.resolution.width = width
  stats.resolution.height = height
}

function updateStats() {
  const playerStats = player.getStats()

  if (props.format !== 'audio') {
    stats.frames = {
      droppedFrames: playerStats.droppedFrames,
      totalFrames: playerStats.decodedFrames
    }
  }

  if (props.format !== 'legacy') {
    // estimated bandwidth is NaN for legacy, as none of the requests go through shaka,
    // so it has no way to estimate the bandwidth
    stats.bandwidth = (playerStats.estimatedBandwidth / 1000).toFixed(2)
  }

  let bufferedSeconds = 0

  const buffered = player.getBufferedInfo().total

  for (const { start, end } of buffered) {
    bufferedSeconds += end - start
  }

  const seekRange = player.seekRange()
  const duration = seekRange.end - seekRange.start

  stats.buffered = ((bufferedSeconds / duration) * 100).toFixed(2)
}

watch(showStats, (newValue) => {
  if (newValue) {
    // for abr changes/auto quality
    player.addEventListener('adaptation', updateQualityStats)

    // for manual changes e.g. in quality selector
    player.addEventListener('variantchanged', updateQualityStats)
  } else {
    // for abr changes/auto quality
    player.removeEventListener('adaptation', updateQualityStats)

    // for manual changes e.g. in quality selector
    player.removeEventListener('variantchanged', updateQualityStats)
  }
})

watch(activeLegacyFormat, updateLegacyQualityStats)

// #endregion stats

// #region screenshots

async function takeScreenshot() {
  const video_ = video.value

  const width = video_.videoWidth
  const height = video_.videoHeight

  if (width <= 0) {
    return
  }

  // Need to set crossorigin="anonymous" for LegacyFormat on Invidious
  // https://developer.mozilla.org/en-US/docs/Web/HTML/CORS_enabled_image
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  try {
    context.drawImage(video_, 0, 0)
  } catch (error) {
    showToast({ message: t('Screenshot Error', { error: error.message }), icon: ['fas', 'circle-exclamation'] })
    return
  }

  // Navigator Clipboard API only supports PNG
  const format = screenshotMode.value === 'clipboard' ? 'png' : screenshotFormat.value
  const mimeType = `image/${format === 'jpg' ? 'jpeg' : format}`
  // imageQuality is ignored for pngs, so it is still okay to pass the quality value
  const imageQuality = screenshotQuality.value / 100

  const wasPlaying = !video_.paused
  const needsFilePicker = screenshotMode.value === 'prompt_folder' ||
    (process.env.IS_CAPACITOR && screenshotMode.value === 'default_folder' && !store.getters.getScreenshotFolderPath)
  const pauseForScreenshot = needsFilePicker || (!process.env.IS_ELECTRON && !process.env.IS_CAPACITOR)
  if (pauseForScreenshot && wasPlaying) {
    actionPausePending = true
    video_.pause()
  }

  try {
    /**
     * JPEG XL encoding takes seconds, so the save dialog calls this only
     * after it has used the click's user activation.
     * @returns {Promise<Blob>}
     */
    const encodeScreenshot = () => format === 'jxl'
      ? encodeJxl(context.getImageData(0, 0, width, height), screenshotQuality.value)
      : new Promise((resolve, reject) => canvas.toBlob(
          blob => blob ? resolve(blob) : reject(new Error('Image encoding failed')),
          mimeType,
          imageQuality
        ))

    if (screenshotMode.value === 'clipboard') {
      await copyToClipboard(await encodeScreenshot(), { messageOnSuccess: t('Screenshot Clipboard Success'), messageOnError: t('Screenshot Clipboard Error') })
    } else if (screenshotMode.value === 'prompt_folder' || screenshotMode.value === 'default_folder') {
      let filename
      try {
        filename = await store.dispatch('parseScreenshotCustomFileName', {
          date: new Date(),
          playerTime: video_.currentTime,
          videoId: props.videoId
        })
      } catch (err) {
        console.error(`Parse failed: ${err.message}`)
        showToast({ message: t('Screenshot Error', { error: err.message }), icon: ['fas', 'circle-exclamation'] })
        canvas.remove()
        return
      }

      const filenameWithExtension = `${filename}.${format}`

      if (!process.env.IS_ELECTRON || screenshotMode.value === 'prompt_folder') {
        let directory
        if (process.env.IS_CAPACITOR && screenshotMode.value === 'default_folder') {
          directory = store.getters.getScreenshotFolderPath
          if (!directory) {
            directory = await chooseAndroidDirectory()
            if (!directory) return
            await store.dispatch('updateScreenshotFolderPath', directory)
          }
        }
        const saved = await writeFileWithPicker(
          filenameWithExtension,
          encodeScreenshot,
          format.toUpperCase(),
          mimeType,
          `.${format}`,
          'player-screenshots',
          'pictures',
          directory
        )

        if (saved) {
          showToast({ message: t('Screenshot Success'), icon: ['fas', 'file-image'] })
        }
      } else {
        const arrayBuffer = await (await encodeScreenshot()).arrayBuffer()

        if (await window.ftElectron.writeToDefaultFolder(filenameWithExtension, arrayBuffer)) {
          showToast({ message: t('Screenshot Success'), icon: ['fas', 'file-image'] })
        }
      }
    }
  } catch (error) {
    console.error(error)
    showToast({ message: t('Screenshot Error', { error }), icon: ['fas', 'circle-exclamation'] })
  } finally {
    canvas.remove()

    if (pauseForScreenshot && wasPlaying) {
      // A note opened meanwhile resumes playback once it closes
      if (timestampNote.value !== null) {
        resumeAfterTimestampNote = true
      } else {
        playMedia(video_)
      }
    }
  }
}

// #endregion screenshots

// #region timestamp notes

/** The time and video of the note being written, kept in case the player moves on to another video */
const timestampNote = ref(/** @type {{ seconds: number, video: ReturnType<typeof timestampNoteVideo> } | null} */ (null))
const savingTimestampNote = ref(false)
let resumeAfterTimestampNote = false

function takeTimestampNote() {
  const video_ = video.value
  // Until a source has loaded, such as during a format switch, the time is not the viewer's position
  if (!video_ || !hasLoaded.value || pendingFormatSwitchState !== null || timestampNote.value !== null || isLive.value) return

  const seconds = timestampNoteSeconds()
  resumeAfterTimestampNote = !video_.paused
  if (resumeAfterTimestampNote) {
    actionPausePending = true
    video_.pause()
  }
  timestampNote.value = { seconds, video: timestampNoteVideo() }
}

/** @param {string} text */
async function saveTimestampNote(text) {
  const pending = timestampNote.value
  if (pending === null || savingTimestampNote.value) return
  const note = createTimestampNote(pending.video, pending.seconds, text)
  savingTimestampNote.value = true
  /** @type {import('../../helpers/timestampNotes').TimestampNote | null} */
  let nearby = null
  const saved = await store.dispatch('updateTimestampNotes', (notes) => {
    const current = normalizeTimestampNotes(notes)
    // An empty note is a marker, which a moment that is already marked doesn't need
    nearby = note.text === '' ? findNearbyTimestampNote(current, note) : null
    return nearby ? current : [...current, note]
  })
  savingTimestampNote.value = false
  // Keep the note open to try again
  if (!saved) {
    showToast({ message: t('Timestamp Notes.Save Failed'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  if (nearby) {
    showToast({ message: t('Timestamp Notes.Marker Exists', { time: formatDurationAsTimestamp(nearby.seconds) }), icon: ['fas', 'flag'] })
    if (timestampNote.value === pending) closeTimestampNote()
    return
  }
  showToast({
    message: t('Timestamp Notes.Note Saved'),
    icon: ['fas', 'note-sticky'],
    buttons: [{
      label: t('Timestamp Notes.Show Notes'),
      icon: ['fas', 'note-sticky'],
      action: () => openInternalPath({ path: '/notes', doCreateNewTab: true }),
    }],
  })
  // Cancel stays available while saving, so a newer note may be open by now
  if (timestampNote.value === pending) closeTimestampNote()
}

/** The viewer's position, also while recovering media holds the element at 0 */
function timestampNoteSeconds() {
  const position = getCurrentTime()
  return Number.isFinite(position) ? Math.max(0, Math.floor(position)) : 0
}

/** The video of this player, as its notes and markers name it */
function timestampNoteVideo() {
  return {
    videoId: props.videoId,
    externalUrl: props.externalUrl ?? '',
    title: props.title,
    channelName: props.channelName,
    thumbnail: props.thumbnail,
  }
}

/** Saves the current moment without pausing, so a note can follow later. */
async function addTimestampMarker() {
  const video_ = video.value
  if (!video_ || !hasLoaded.value || pendingFormatSwitchState !== null || isLive.value) return

  const seconds = timestampNoteSeconds()
  const marker = createTimestampNote(timestampNoteVideo(), seconds, '')
  /** @type {import('../../helpers/timestampNotes').TimestampNote | null} */
  let nearby = null
  const saved = await store.dispatch('updateTimestampNotes', (notes) => {
    const current = normalizeTimestampNotes(notes)
    nearby = findNearbyTimestampNote(current, marker)
    return nearby ? current : [...current, marker]
  })
  if (!saved) {
    showToast({ message: t('Timestamp Notes.Save Failed'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  if (nearby) {
    showToast({ message: t('Timestamp Notes.Marker Exists', { time: formatDurationAsTimestamp(nearby.seconds) }), icon: ['fas', 'flag'] })
    return
  }
  showToast({
    message: t('Timestamp Notes.Marker Added', { time: formatDurationAsTimestamp(seconds) }),
    icon: ['fas', 'flag'],
    buttons: [{
      label: t('Undo'),
      icon: ['fas', 'arrow-rotate-left'],
      primary: true,
      // A note added to the marker meanwhile, such as in another window, stays
      action: async () => {
        if (!await store.dispatch('updateTimestampNotes', notes => normalizeTimestampNotes(notes)
          .filter(note => note.id !== marker.id || note.updatedAt !== marker.updatedAt))) {
          showToast({ message: t('Timestamp Notes.Save Failed'), icon: ['fas', 'circle-exclamation'] })
        }
      },
    }],
  })
}

function closeTimestampNote() {
  timestampNote.value = null
  if (resumeAfterTimestampNote) playMedia(video.value)
  resumeAfterTimestampNote = false
}

/** The notes and markers of this video, which the seek bar shows */
const videoTimestampNotes = computed(() => {
  if (!enableTimestampNotes.value || isLive.value) return []
  const key = getTimestampNoteGroupKey({ videoId: props.videoId, externalUrl: props.externalUrl ?? '' })
  return normalizeTimestampNotes(store.getters.getTimestampNotes).filter(note => getTimestampNoteGroupKey(note) === key)
})

function refreshTimestampNoteMarkers() {
  // A marker of this player with the keyboard focus gets it back once the
  // markers are rebuilt. Another player, such as the mini player, keeps its own.
  const active = document.activeElement
  const focused = active instanceof HTMLElement && active.classList.contains('timestampNoteMarker') && container.value?.contains(active)
    ? active.dataset.noteId
    : null
  container.value?.querySelectorAll('.timestampNoteMarker').forEach(marker => marker.remove())
  addTimestampNoteMarkers()
  if (focused === null) return
  // The seek bar takes it when the note is gone
  const target = container.value?.querySelector(`.timestampNoteMarker[data-note-id="${CSS.escape(focused)}"]`) ??
    container.value?.querySelector('.shaka-seek-bar')
  target?.focus({ preventScroll: true })
}

function addTimestampNoteMarkers() {
  if (!player || !container.value?.querySelector('.shaka-seek-bar-container') || videoTimestampNotes.value.length === 0) return

  const { start, end } = player.seekRange()
  const duration = end - start
  if (!Number.isFinite(duration) || duration <= 0) return

  addMarkers(videoTimestampNotes.value.map((note) => {
    const time = formatDurationAsTimestamp(note.seconds)
    const marker = document.createElement('button')
    marker.type = 'button'
    // Markers without a note are hollow
    marker.className = `timestampNoteMarker${note.text === '' ? ' timestampNoteMarkerEmpty' : ''}`
    marker.style.left = `${Math.min(100, Math.max(0, ((note.seconds - start) / duration) * 100))}%`
    marker.title = note.text === '' ? t('Timestamp Notes.Marker at {time}', { time }) : `${time} · ${note.text}`
    marker.ariaLabel = t('Timestamp Notes.Play From', { time })
    // The seek bar below would otherwise start a seek to where the pointer is
    marker.addEventListener('pointerdown', event => event.stopPropagation())
    marker.dataset.noteId = note.id
    marker.dataset.seconds = String(note.seconds)
    marker.addEventListener('click', (event) => {
      event.stopPropagation()
      setCurrentTime(event.detail === 0 ? note.seconds : nearestTimestampNoteSeconds(event.clientX), true)
    })
    return marker
  }))
}

/**
 * Close markers overlap, and the one on top would take clicks meant for the
 * others, so a click goes to the marker whose center is nearest.
 * @param {number} clientX
 */
function nearestTimestampNoteSeconds(clientX) {
  let nearest = null
  for (const marker of container.value.querySelectorAll('.timestampNoteMarker')) {
    const box = marker.getBoundingClientRect()
    const distance = Math.abs(box.left + box.width / 2 - clientX)
    if (nearest === null || distance < nearest.distance) nearest = { distance, seconds: Number(marker.dataset.seconds) }
  }
  return nearest.seconds
}

watch(videoTimestampNotes, refreshTimestampNoteMarkers)

// #endregion timestamp notes

// #region custom player controls

const { ContextMenu: shakaContextMenu, Controls: shakaControls, OverflowMenu: shakaOverflowMenu } = shaka.ui

/**
 * Shaka's element registries are process-global, so a player that mounts
 * later overwrites this player's factories with ones bound to its own
 * component instance. Remember our registrations so they can be re-applied
 * before our own `ui.configure()` calls, which rebuild every control
 * element from the registries.
 * @type {[typeof shakaControls | typeof shakaOverflowMenu | typeof shakaContextMenu, string, shaka.extern.IUIElement.Factory][]}
 */
const ownElementRegistrations = []
/** @type {[string, shaka.extern.IUIElement.Factory][]} */
const ownBigElementRegistrations = []

/**
 * @param {typeof shakaControls | typeof shakaOverflowMenu | typeof shakaContextMenu} registry
 * @param {string} name
 * @param {shaka.extern.IUIElement.Factory} factory
 */
function registerOwnElement(registry, name, factory) {
  ownElementRegistrations.push([registry, name, factory])
  registry.registerElement(name, factory)
}

function registerOwnBigElement(name, factory) {
  ownBigElementRegistrations.push([name, factory])
  shakaControls.registerBigElement(name, factory)
}

function reRegisterOwnElements() {
  for (const [registry, name, factory] of ownElementRegistrations) {
    registry.registerElement(name, factory)
  }
  for (const [name, factory] of ownBigElementRegistrations) {
    shakaControls.registerBigElement(name, factory)
  }
}

function registerAudioTrackSelection() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class AudioTrackSelectionFactory {
    create(rootElement, controls) {
      return new AudioTrackSelection(rootElement, controls)
    }
  }

  const audioTrackSelectionFactory = new AudioTrackSelectionFactory()

  registerOwnElement(shakaControls, 'ft_audio_tracks', audioTrackSelectionFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_audio_tracks', audioTrackSelectionFactory)
}

function registerQualitySelection() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class QualitySelectionFactory {
    create(rootElement, controls) {
      return new QualitySelection(events, rootElement, controls)
    }
  }

  const qualitySelectionFactory = new QualitySelectionFactory()

  registerOwnElement(shakaControls, 'quality', qualitySelectionFactory)
  registerOwnElement(shakaOverflowMenu, 'quality', qualitySelectionFactory)
}

function registerCaptionSelection() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class CaptionSelectionFactory {
    create(rootElement, controls) {
      // Shaka's factory registry is process-global, so this factory can be
      // invoked briefly while another player instance is being created.
      // Always use the player belonging to these controls instead of the
      // component's player, which may already have been destroyed.
      return new CaptionSelection(
        events,
        () => controls.getPlayer().isLive() ? [] : props.captionTranslations,
        caption => Boolean(findMatchingTextTrack(controls.getPlayer().getTextTracks(), caption)?.active),
        caption => selectCaptionTranslation(caption, controls.getPlayer()),
        {
          getOptions: () => {
            if (controls.getPlayer().isLive()) return []
            // The main track can't be shown a second time
            const activeTrack = controls.getPlayer().getTextTracks().find(track => track.active)
            return props.captions.filter(caption => !isShownAsMainCaption(caption, activeTrack))
          },
          isAvailable: () => {
            if (controls.getPlayer().isLive() || props.captions.length === 0) return false
            const activeTrack = controls.getPlayer().getTextTracks().find(track => track.active)
            // A translated main track leaves even a video's only original track free to show as the second one,
            // and a remembered secondary track always needs a way to turn it off
            return getSecondaryCaption() !== null || (activeTrack
              ? props.captions.some(caption => !isShownAsMainCaption(caption, activeTrack))
              : props.captions.length > 1)
          },
          isSelected: caption => caption === getSecondaryCaption(),
          select: caption => selectSecondaryCaption(caption),
        },
        {
          // Shaka can only add text tracks to a loaded video that isn't live
          isAvailable: () => {
            const captionPlayer = controls.getPlayer()
            const loadMode = captionPlayer.getLoadMode()
            return (loadMode === shaka.Player.LoadMode.MEDIA_SOURCE || loadMode === shaka.Player.LoadMode.SRC_EQUALS) &&
              !captionPlayer.isLive()
          },
          load: () => loadLocalCaption(controls.getPlayer()),
        },
        { getOffset: () => captionTimingOffset, setOffset: updateCaptionTiming },
        rootElement,
        controls
      )
    }
  }

  const captionSelectionFactory = new CaptionSelectionFactory()

  registerOwnElement(shakaControls, 'captions', captionSelectionFactory)
  registerOwnElement(shakaOverflowMenu, 'captions', captionSelectionFactory)

  /** @implements {shaka.extern.IUIElement.Factory} */
  class CaptionStyleResetButtonFactory {
    create(rootElement, controls) {
      return new CaptionStyleResetButton(resetCaptionSettings, rootElement, controls)
    }
  }

  // Shaka's reset would restore its own defaults, which don't keep the position
  const captionStyleResetButtonFactory = new CaptionStyleResetButtonFactory()

  registerOwnElement(shakaControls, 'captions-style-reset', captionStyleResetButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'captions-style-reset', captionStyleResetButtonFactory)

  /** @implements {shaka.extern.IUIElement.Factory} */
  class CaptionStyleSliderFactory {
    /** @param {import('./player-components/CaptionStyleSlider').CaptionStyleSliderOptions} options */
    constructor(options) {
      this.options = options
    }

    create(rootElement, controls) {
      return new CaptionStyleSlider(this.options, rootElement, controls)
    }
  }

  // Shaka's font size and background opacity menus only offer a few fixed values
  for (const [name, options] of [
    ['captions-size', CAPTION_FONT_SIZE_SLIDER],
    ['captions-background-opacity', CAPTION_BACKGROUND_OPACITY_SLIDER],
  ]) {
    const captionStyleSliderFactory = new CaptionStyleSliderFactory(options)

    registerOwnElement(shakaControls, name, captionStyleSliderFactory)
    registerOwnElement(shakaOverflowMenu, name, captionStyleSliderFactory)
  }
}

/**
 * Lets the user pick an SRT or WebVTT file and shows it as a new caption track.
 * @param {shaka.Player} captionPlayer
 * @returns {Promise<boolean>}
 */
async function loadLocalCaption(captionPlayer) {
  try {
    const file = await pickFileWithPicker(t('Video.Player.Subtitle File.Subtitle Files'), LOCAL_CAPTION_FILE_TYPES, 'local-captions')
    if (file === null || captionPlayer !== player) {
      return false
    }

    const text = normalizeLocalCaptionText(file.name, await file.text())
    const caption = createLocalCaption(file.name, text, captionPlayer.getTextTracks().map(track => track.label))
    // Check the file now, Shaka would only parse it once the track is shown
    const cues = caption && shaka.text.TextEngine.findParser(caption.mimeType)().parseMedia(
      new TextEncoder().encode(text),
      { periodStart: 0, segmentStart: 0, segmentEnd: Infinity, vttOffset: 0 },
      caption.url,
      []
    )
    if (!cues?.length) {
      throw new Error(`${file.name} contains no SRT or WebVTT subtitles`)
    }

    const track = await addCaptionTrack(caption, captionPlayer)
    if (captionPlayer !== player) {
      return false
    }

    localCaptions.value = [...localCaptions.value, caption]
    captionPlayer.selectTextTrack(track)
    return true
  } catch (error) {
    console.error('Failed to load the subtitle file', error)
    showToast({ message: t('Video.Player.Subtitle File.Error'), icon: ['fas', 'circle-exclamation'] })
    return false
  }
}

let captionTranslationSelectionGeneration = 0

/**
 * Native WebVTT tracks bypass Shaka's networking engine, so authenticate
 * external captions before handing them to the player as well.
 * @param {{ url: string, label: string, language: string, mimeType: string }} caption
 * @param {shaka.Player} [captionPlayer]
 * @returns {Promise<shaka.extern.Track>}
 */
async function addCaptionTrack(caption, captionPlayer = player) {
  const url = await getSubtitleRequestUrl(caption.url, store.getters)
  const track = await captionPlayer.addTextTrackAsync(
    url,
    caption.language,
    'captions',
    caption.mimeType,
    undefined,
    caption.label
  )
  if (!captionSources.has(captionPlayer)) captionSources.set(captionPlayer, new Map())
  captionSources.get(captionPlayer).set(track.id, caption)
  return track
}

/**
 * @param {{ url: string, label: string, language: string, mimeType: string }} caption
 * @param {shaka.Player} captionPlayer
 * @returns {Promise<boolean>}
 */
async function selectCaptionTranslation(caption, captionPlayer) {
  if (captionPlayer.isLive()) {
    return false
  }

  const selectionGeneration = ++captionTranslationSelectionGeneration
  let track = findMatchingTextTrack(captionPlayer.getTextTracks(), caption)

  if (!track) {
    try {
      track = await addCaptionTrack(caption, captionPlayer)
    } catch (error) {
      handleError(error, 'addTextTrackAsync', caption)
      return false
    }
  }

  if (
    selectionGeneration !== captionTranslationSelectionGeneration ||
    captionPlayer !== player
  ) {
    return false
  }

  captionPlayer.selectTextTrack(track)
  return true
}

/**
 * Picking an auto-translation makes later videos open with captions translated into the same language,
 * picking any other track forgets it again.
 * @param {shaka.extern.Track} track
 */
function rememberAutoTranslatedCaption(track) {
  // Tracks from a SABR manifest are not added by us, so they are only found through the caption list
  const caption = captionSources.get(player)?.get(track.id) ??
    props.captions.find(caption => findMatchingTextTrack([track], caption))
  const language = caption?.isAutotranslated ? caption.language : ''

  if (language !== store.getters.getAutoTranslatedCaptionLocale) {
    store.dispatch('updateAutoTranslatedCaptionLocale', language)
  }
}

function handleTextTrackChanged() {
  syncShortsCaptionsEnabled()
  restoreSecondaryCaption()
  updateSecondaryCaptionText()
}

function toggleCaptions() {
  const textTracks = player.getTextTracks()

  if (textTracks.length === 0) {
    return false
  }

  if (textTracks.some(track => track.active)) {
    player.selectTextTrack(null)
  } else {
    player.selectTextTrack(getTextTrackToEnable(textTracks), true, false)
  }

  showOverlayControls()
  return true
}

function toggleShortsPlayback() {
  if (video.value.paused) {
    playMedia(video.value)
  } else {
    video.value.pause()
  }
}

function toggleShortsMuted() {
  video.value.muted = !video.value.muted
}

function syncShortsCaptionsEnabled() {
  const textTracks = player?.getTextTracks() ?? []
  shortsCaptionsAvailable.value = textTracks.length > 0
  shortsCaptionsEnabled.value = textTracks.some(track => track.active)
}

function toggleShortsCaptions() {
  if (toggleCaptions()) {
    syncShortsCaptionsEnabled()
  }
}

function openShortsOverflowMenu(event) {
  const buttonRect = event.currentTarget.getBoundingClientRect()
  const controlsContainer = ui?.getControls().getControlsContainer()
  const containerRect = controlsContainer?.getBoundingClientRect() ??
    container.value.getBoundingClientRect()
  container.value.style.setProperty(
    '--shorts-menu-top',
    `${buttonRect.bottom - containerRect.top + 8}px`
  )
  container.value.style.setProperty(
    '--shorts-menu-right',
    `${containerRect.right - buttonRect.right}px`
  )
  container.value?.querySelector('.shaka-overflow-menu-button')?.click()
}

function resetShortsOverflowMenu() {
  const controls = ui?.getControls()
  controls?.dispatchEvent(new shaka.util.FakeEvent('submenuclose'))
  controls?.getControlsContainer()
    .querySelectorAll('.shaka-overflow-menu, .shaka-settings-menu')
    .forEach(menu => menu.classList.add('shaka-hidden'))
  container.value?.style.removeProperty('--shorts-menu-top')
  container.value?.style.removeProperty('--shorts-menu-right')
}

/** @type {HTMLElement | null} */
let shortsContextMenuElement = null

function positionShortsContextMenu() {
  if (!props.shortsPlayer || !container.value) {
    return
  }

  const playerContainer = container.value
  const contextMenu = playerContainer.querySelector('.shaka-context-menu')
  // A short player limits the menu's height, so it can scroll
  if (contextMenu instanceof HTMLElement && contextMenu !== shortsContextMenuElement) {
    if (shortsContextMenuElement) removeOverlayScrollbars(shortsContextMenuElement)
    shortsContextMenuElement = contextMenu
    addOverlayScrollbars(contextMenu)
  }
  contextMenu?.style.removeProperty('--shorts-context-menu-x')
  contextMenu?.style.removeProperty('--shorts-context-menu-y')

  requestAnimationFrame(() => {
    if (!contextMenu || contextMenu.classList.contains('shaka-hidden')) {
      return
    }

    const gap = 8
    const containerRect = playerContainer.getBoundingClientRect()
    const menuRect = contextMenu.getBoundingClientRect()
    const minLeft = containerRect.left + gap
    const maxRight = containerRect.right - gap
    const minTop = containerRect.top + gap
    const maxBottom = containerRect.bottom - gap
    const translateX = menuRect.left < minLeft
      ? minLeft - menuRect.left
      : Math.min(0, maxRight - menuRect.right)
    const translateY = menuRect.top < minTop
      ? minTop - menuRect.top
      : Math.min(0, maxBottom - menuRect.bottom)

    contextMenu.style.setProperty('--shorts-context-menu-x', `${translateX}px`)
    contextMenu.style.setProperty('--shorts-context-menu-y', `${translateY}px`)
  })
}

/** @type {HTMLElement | null} */
let shortsQuickPlaybackRatePanel = null
let lastShortsQuickPlaybackRateOpacity = ''

function setShortsQuickPlaybackRateOpacity(panel, value) {
  if (shortsQuickPlaybackRatePanel && shortsQuickPlaybackRatePanel !== panel) {
    shortsQuickPlaybackRatePanel.style.removeProperty('--shorts-quick-playback-rate-bar-opacity')
    lastShortsQuickPlaybackRateOpacity = ''
  }
  shortsQuickPlaybackRatePanel = panel
  if (!panel) {
    lastShortsQuickPlaybackRateOpacity = ''
    return
  }
  if (lastShortsQuickPlaybackRateOpacity === value) return
  lastShortsQuickPlaybackRateOpacity = value
  if (value === '') {
    panel.style.removeProperty('--shorts-quick-playback-rate-bar-opacity')
  } else {
    panel.style.setProperty('--shorts-quick-playback-rate-bar-opacity', value)
  }
}

function handlePlayerMouseLeave(event) {
  handleScrollMiniPlayerLeave(event)
  setShortsQuickPlaybackRateOpacity(shortsQuickPlaybackRatePanel, '')

  // Dragging the seek bar keeps the controls up until the drag ends.
  if (props.shortsPlayer && !video.value.paused && !pictureInPictureActive.value && !ui?.getControls().isSeeking()) {
    ui?.getControls().getControlsContainer().removeAttribute('shown')
  }
}

/**
 * Fade the Shorts quick playback controls in as the pointer approaches
 * without adding an invisible element that intercepts clicks.
 * @param {MouseEvent} event
 */
function updateShortsQuickPlaybackRateBarProximity(event) {
  const playerContainer = container.value
  if (!playerContainer) {
    return
  }

  if (!props.shortsPlayer) {
    if (lastShortsQuickPlaybackRateOpacity !== '') {
      setShortsQuickPlaybackRateOpacity(shortsQuickPlaybackRatePanel, '')
    }
    return
  }

  const target = event.target instanceof Element ? event.target : null
  const playbackRateBar = playerContainer.querySelector('.ft-quick-playback-rate-bar')
  const panel = playbackRateBar?.parentElement instanceof HTMLElement ? playbackRateBar.parentElement : null
  const seekBarTarget = target?.closest('.shaka-seek-bar-container')
  const focusedElement = document.activeElement
  if (
    seekBarTarget &&
    focusedElement instanceof HTMLElement &&
    playbackRateBar?.contains(focusedElement)
  ) {
    focusedElement.blur()
  }

  if (!playbackRateBar || !panel || seekBarTarget) {
    setShortsQuickPlaybackRateOpacity(panel, '0')
    return
  }

  const proximity = 36
  const bounds = playbackRateBar.getBoundingClientRect()
  const distanceX = Math.max(bounds.left - event.clientX, 0, event.clientX - bounds.right)
  const distanceY = Math.max(bounds.top - event.clientY, 0, event.clientY - bounds.bottom)
  const distance = Math.hypot(distanceX, distanceY)
  const opacity = Math.max(0, 1 - (distance / proximity))

  setShortsQuickPlaybackRateOpacity(panel, opacity.toFixed(3))
}

/**
 * In fullscreen Shaka's controls surface fills the viewport, so mouse
 * movement over the empty space would keep the controls visible. Prevent
 * those events from reaching Shaka and treat the explicit video-space
 * column like the inline player's hover area.
 * @param {MouseEvent} event
 */
function handlePlayerMouseMove(event) {
  // Android sends a synthetic mouse move when a long press opens the
  // context menu, before the speed hold activates. Touch gestures own UI visibility.
  if (isCapacitorMobilePlayer() && event.sourceCapabilities?.firesTouchEvents && isPlayerSurfaceTarget(event.target)) {
    event.stopImmediatePropagation()
    return
  }
  // Touch browsers synthesize mouse movement after tapping a notice.
  // The notice keeps its own interactions without revealing player UI.
  if (event.target instanceof Element && event.target.closest('.skippedSegmentsWrapper')) return
  // Shaka reveals the controls for mouse movement, so reveal all of them.
  if (seekOnlyControls.value && !event.sourceCapabilities?.firesTouchEvents) showAllControls()
  updateShortsQuickPlaybackRateBarProximity(event)

  const videoElement = video.value
  if (!isFullscreenDockTarget(event.target)) revealPausedInterface()

  if (!props.shortsPlayer || !isFullscreen.value || videoElement.paused) {
    return
  }

  const videoSpace = container.value?.querySelector('.shortsFullscreenVideoSpace')
  if (!videoSpace) {
    return
  }

  const bounds = videoSpace.getBoundingClientRect()
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) {
    container.value.classList.remove('no-cursor')
    event.stopPropagation()
    ui?.getControls().getControlsContainer().removeAttribute('shown')
  }
}

function handlePlayerFocusIn(event) {
  handleScrollMiniPlayerEnter(event)
  if (!fullscreenDockFocusLost && !isFullscreenDockTarget(event.target)) revealPausedInterface()
  keepControlsShownForNavigation(event.target)
}

// Whether a visible focus in the controls holds them, see keepControlsShownForNavigation().
let controlsKeptForNavigation = false

/**
 * Shaka keeps its controls shown while the keyboard moves the focus among
 * them, but it sees no keys from gamepads. Their focus is visible, though.
 * @param {EventTarget | null} target
 */
function keepControlsShownForNavigation(target) {
  const controlsContainer = container.value?.querySelector('.shaka-controls-container')
  if (!(target instanceof Element) || !controlsContainer?.contains(target) || !target.matches(':focus-visible')) {
    return
  }
  // Controls that only show the seek bar after a seek must show the focused one.
  showAllControls()
  // Shaka already started it for a focus from the keyboard, such as with Tab,
  // which a gamepad seek then has to keep too.
  if (!controlsContainer.classList.contains('shaka-keyboard-navigation')) {
    // Shows the controls and restarts their timer, which then sees the navigation.
    showOverlayControls()
    controlsContainer.classList.add('shaka-keyboard-navigation')
  }
  controlsKeptForNavigation = true
}

/** @param {FocusEvent} event */
function releaseControlsKeptForNavigation(event) {
  const controlsContainer = container.value?.querySelector('.shaka-controls-container')
  if (!controlsKeptForNavigation || controlsContainer == null ||
    (event.relatedTarget instanceof Node && controlsContainer.contains(event.relatedTarget))) {
    return
  }
  controlsKeptForNavigation = false
  if (controlsContainer.classList.contains('shaka-keyboard-navigation') && !tvOverlayRequested.value) {
    // Lets them fade like after the pointer leaves.
    controlsContainer.classList.remove('shaka-keyboard-navigation')
    showOverlayControls()
  }
  // The paused interface's timeout passed while the focus held it, so it
  // starts again, or the interface hides when nothing reveals it anymore.
  if (pausedInterfaceRevealed.value && pausedInterfaceRevealTimeout === null) {
    pausedInterfaceRevealed.value = false
    revealPausedInterface()
  }
}

// Closing a dock hides its focused element, so Shaka and FtMobileSheet move the
// focus back into the player. Only the viewer's next input may reveal the
// paused interface again.
let fullscreenDockFocusLost = false

/** @param {FocusEvent} event */
function handlePlayerFocusOut(event) {
  handleScrollMiniPlayerLeave(event)
  releaseControlsKeptForNavigation(event)
  if (event.relatedTarget === null && isFullscreenDockTarget(event.target)) fullscreenDockFocusLost = true
}

function clearFullscreenDockFocusLost() {
  fullscreenDockFocusLost = false
}

/** @param {EventTarget | null} target */
function isFullscreenDockTarget(target) {
  return target instanceof Element && target.closest('.fullscreenDockSheet') !== null
}

/**
 * Reading, scrolling or rearranging the side docks leaves the player controls
 * hidden: only activity over the video reveals them, so keep the movement from
 * Shaka. Shaka hides the cursor in its whole container while the pointer
 * rests, so show it again here.
 * @param {MouseEvent} event
 */
function handleFullscreenDockMouseMove(event) {
  event.stopPropagation()
  container.value?.classList.remove('no-cursor')
}

// A Short already fills a phone held upright. One that is still in the
// fullscreen it entered in landscape keeps the button to leave it.
const showShortsFullscreenButton = computed(() =>
  !process.env.IS_CAPACITOR || !props.shortsPhonePanels || isFullscreen.value)

function toggleShortsFullscreen() {
  togglePlayerFullScreen()
}

function registerCaptionToggleButton() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class CaptionToggleButtonFactory {
    create(rootElement, controls) {
      return new CaptionToggleButton(toggleCaptions, events, rootElement, controls)
    }
  }

  registerOwnElement(shakaControls, 'ft_caption_toggle', new CaptionToggleButtonFactory())
}

function registerChapterOverlayButton() {
  events.addEventListener('setChaptersOverlay', (/** @type {CustomEvent} */ event) => {
    if (syncingChapterOverlayButton) {
      return
    }

    const shouldOpen = event.detail && props.chapters.length > 0
    if (shouldOpen && props.shortsPhonePanels) {
      requestShortsPhonePanel('chapters')
      return
    }

    if (!isNativeFullscreenActive() && !fullWindowEnabled.value) {
      if (shouldOpen) ui?.getControls().hideSettingsMenus()
      emit('chapters-overlay-change', shouldOpen)
      return
    }

    showChaptersOverlay.value = shouldOpen

    if (shouldOpen) {
      ui?.getControls().hideSettingsMenus()
      nextTick(() => chapterOverlay.value?.focus({ preventScroll: true }))
    }
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class ChapterOverlayButtonFactory {
    create(rootElement, controls) {
      return new ChapterOverlayButton(
        currentChapterTitle,
        chaptersAvailable,
        isNativeFullscreenActive() || fullWindowEnabled.value
          ? showChaptersOverlay.value
          : props.sidebarChaptersOpen,
        events,
        rootElement,
        controls
      )
    }
  }

  const chapterOverlayButtonFactory = new ChapterOverlayButtonFactory()

  registerOwnElement(shakaControls, 'ft_chapters', chapterOverlayButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_chapters', chapterOverlayButtonFactory)
}

/** @type {Map<string, { change: object, cancelled: boolean }>} */
const pendingDockPanelCloses = new Map()
let unmountingDockPanels = false

/**
 * Reports a dock change to the page, which teleports the dock's content. A
 * closing dock reports only after it has slid out, so its content leaves with
 * it instead of emptying the panel at the start of the slide.
 * @param {{ panel: string, open: boolean, target: HTMLElement | null, presentationActive?: boolean }} change
 */
async function emitDockPanelChange(change) {
  const pending = pendingDockPanelCloses.get(change.panel)
  if (pending) {
    pending.cancelled = true
    pendingDockPanelCloses.delete(change.panel)
  }

  if (change.open || !change.target || presentationModeChanging.value || unmountingDockPanels ||
    (!isNativeFullscreenActive() && !fullWindowEnabled.value)) {
    emit('dock-panel-change', change)
    return
  }

  const close = { change, cancelled: false }
  pendingDockPanelCloses.set(change.panel, close)
  await nextTick()
  const slides = change.target.closest('aside')?.getAnimations()
    .filter(animation => animation instanceof CSSTransition && animation.transitionProperty === 'transform') ?? []
  await Promise.allSettled(slides.map(animation => animation.finished))
  if (close.cancelled) return
  pendingDockPanelCloses.delete(change.panel)
  emit('dock-panel-change', change)
}

// Registered before the teardown below, so the docks it closes report at once
// instead of after a slide that outlives the player.
onBeforeUnmount(() => {
  unmountingDockPanels = true
  for (const close of pendingDockPanelCloses.values()) {
    close.cancelled = true
    emit('dock-panel-change', close.change)
  }
  pendingDockPanelCloses.clear()
})

function setFullscreenComments(shouldOpen) {
  const open = Boolean(
    shouldOpen && props.commentsAvailable &&
    (isNativeFullscreenActive() || fullWindowEnabled.value)
  )
  showFullscreenComments.value = open
  events.dispatchEvent(new CustomEvent('setFullscreenComments', { detail: open }))
  emitDockPanelChange({
    panel: 'comments',
    open,
    target: fullscreenCommentsOverlay.value
  })
}

function requestShortsPhonePanel(panel) {
  if (isNativeFullscreenActive()) ui?.getControls().toggleFullScreen()
  if (fullWindowEnabled.value) events.dispatchEvent(new CustomEvent('setFullWindow', { detail: false }))
  emit('open-phone-panel', panel)
}

function setFullscreenLiveChat(shouldOpen) {
  const open = Boolean(
    shouldOpen && props.liveChatAvailable &&
    (isNativeFullscreenActive() || fullWindowEnabled.value)
  )
  showFullscreenLiveChat.value = open
  emitDockPanelChange({
    panel: 'liveChat',
    open,
    target: fullscreenLiveChatTarget.value
  })
}

/**
 * Escape closes a dock or overlay, unless it cancels text that an input method
 * composes in one of its fields.
 * @param {KeyboardEvent} event
 * @param {() => void} close
 */
function closeOnEscape(event, close) {
  if (isComposingKey(event)) return
  event.preventDefault()
  close()
}

function closeFullscreenLiveChat() {
  setFullscreenLiveChat(false)
}

function closeFullscreenComments() {
  setFullscreenComments(false)
}

function setFullscreenMetadata(shouldOpen) {
  const presentationActive = isNativeFullscreenActive() || fullWindowEnabled.value
  const open = Boolean(
    shouldOpen && !props.externalUrl && presentationActive
  )
  showFullscreenMetadata.value = open
  if (fullscreenTitleOverlay) {
    fullscreenTitleOverlay.ariaExpanded = String(open)
  }
  emitDockPanelChange({
    panel: 'metadata',
    open,
    target: fullscreenMetadataTarget.value,
    presentationActive
  })
}

function closeFullscreenMetadata() {
  setFullscreenMetadata(false)
}

function setFullscreenTranscript(shouldOpen) {
  const open = Boolean(
    shouldOpen && props.captions.length > 0 &&
    (isNativeFullscreenActive() || fullWindowEnabled.value)
  )
  showFullscreenTranscript.value = open
  emitDockPanelChange({
    panel: 'transcript',
    open,
    target: fullscreenTranscriptTarget.value
  })
}

function closeFullscreenTranscript() {
  setFullscreenTranscript(false)
}

function dismissFullscreenTranscript() {
  dockedPanelMemory.set('transcript', false)
  closeFullscreenTranscript()
}

function toggleFullscreenTranscript() {
  if (props.shortsPhonePanels) {
    requestShortsPhonePanel('transcript')
    return
  }
  const shouldOpen = !showFullscreenTranscript.value

  if (shouldOpen !== props.transcriptOpen) {
    emit('toggle-transcript')
  }
  setFullscreenTranscript(shouldOpen)
}

function setFullscreenSponsorBlock(shouldOpen) {
  const open = Boolean(
    shouldOpen && (isNativeFullscreenActive() || fullWindowEnabled.value)
  )
  showFullscreenSponsorBlock.value = open
  emitDockPanelChange({
    panel: 'sponsorBlock',
    open,
    target: fullscreenSponsorBlockTarget.value
  })
}

function closeFullscreenSponsorBlock() {
  setFullscreenSponsorBlock(false)
}

function toggleFullscreenSponsorBlock() {
  if (props.shortsPhonePanels) {
    requestShortsPhonePanel('sponsorBlock')
    return
  }
  const shouldOpen = !showFullscreenSponsorBlock.value

  if (shouldOpen !== sponsorBlockInfoOpen.value) {
    toggleSponsorBlockInfo()
  }
  setFullscreenSponsorBlock(shouldOpen)
}

function setFullscreenPlaylist(shouldOpen) {
  const open = Boolean(
    shouldOpen && props.watchingPlaylist &&
    (isNativeFullscreenActive() || fullWindowEnabled.value)
  )
  showFullscreenPlaylist.value = open
  emitDockPanelChange({
    panel: 'playlist',
    open,
    target: fullscreenPlaylistTarget.value
  })
}

function closeFullscreenPlaylist() {
  setFullscreenPlaylist(false)
}

function setFullscreenQueue(shouldOpen) {
  const open = Boolean(shouldOpen && props.queueAvailable &&
    (isNativeFullscreenActive() || fullWindowEnabled.value))
  showFullscreenQueue.value = open
  emitDockPanelChange({ panel: 'queue', open, target: fullscreenQueueTarget.value })
}

function closeFullscreenQueue() {
  setFullscreenQueue(false)
}

function setFullscreenRecommendations(shouldOpen) {
  const open = Boolean(shouldOpen && props.recommendationsAvailable &&
    (isNativeFullscreenActive() || fullWindowEnabled.value))
  showFullscreenRecommendations.value = open
  emitDockPanelChange({ panel: 'recommendations', open, target: fullscreenRecommendationsTarget.value })
}

function closeFullscreenRecommendations() {
  setFullscreenRecommendations(false)
}

/** @type {Record<import('./opentubex/dockedPanels').DockedPanel, { shown: import('vue').Ref<boolean>, set: (open: boolean) => void }>} */
const dockedPanels = {
  chapters: {
    shown: showChaptersOverlay,
    set: open => events.dispatchEvent(new CustomEvent('setChaptersOverlay', {
      detail: open && props.chapters.length > 0
    }))
  },
  comments: { shown: showFullscreenComments, set: setFullscreenComments },
  liveChat: { shown: showFullscreenLiveChat, set: setFullscreenLiveChat },
  metadata: { shown: showFullscreenMetadata, set: setFullscreenMetadata },
  transcript: { shown: showFullscreenTranscript, set: setFullscreenTranscript },
  sponsorBlock: { shown: showFullscreenSponsorBlock, set: setFullscreenSponsorBlock },
  queue: { shown: showFullscreenQueue, set: setFullscreenQueue },
  recommendations: { shown: showFullscreenRecommendations, set: setFullscreenRecommendations },
  playlist: { shown: showFullscreenPlaylist, set: setFullscreenPlaylist },
}

/**
 * Reopens a dock that is still sliding out, which the page still reports as
 * open, so a toggle on the page reopens it instead of closing it again.
 * @param {Exclude<import('./opentubex/dockedPanels').DockedPanel, 'chapters'>} panel
 * @returns {boolean} whether the dock was closing
 */
function reopenClosingDockPanel(panel) {
  if (!pendingDockPanelCloses.has(panel)) return false
  expandCollapsedFullscreenDock(panel)
  dockedPanels[panel].set(true)
  return true
}

function rememberAndCloseDockedPanels() {
  for (const panel of DOCKED_PANEL_CLOSE_ORDER) {
    dockedPanelMemory.set(panel, dockedPanels[panel].shown.value)
  }
  for (const panel of DOCKED_PANEL_CLOSE_ORDER) {
    dockedPanels[panel].set(false)
  }
}

function restoreDockedPanels() {
  if (!isNativeFullscreenActive() && !fullWindowEnabled.value) {
    return
  }

  for (const panel of DOCKED_PANEL_RESTORE_ORDER) {
    if (dockedPanelMemory.take(panel)) dockedPanels[panel].set(true)
  }
}

watch(() => props.commentsAvailable, available => {
  if (!available && showFullscreenComments.value) {
    closeFullscreenComments()
  }
})

watch(() => props.liveChatAvailable, available => {
  if (!available && showFullscreenLiveChat.value) closeFullscreenLiveChat()
})

watch(() => props.captions.length, captionCount => {
  if (captionCount === 0 && showFullscreenTranscript.value) {
    dismissFullscreenTranscript()
  }
})

watch(() => props.queueAvailable, available => {
  if (!available) {
    dockedPanelMemory.set('queue', false)
    if (showFullscreenQueue.value) closeFullscreenQueue()
  }
})

watch(() => props.recommendationsAvailable, available => {
  if (!available && showFullscreenRecommendations.value) closeFullscreenRecommendations()
})

watch(() => props.watchingPlaylist, watching => {
  if (!watching && showFullscreenPlaylist.value) {
    closeFullscreenPlaylist()
  }
})

watch(() => props.shortsMetadataOpen, open => {
  if (!props.shortsPlayer || props.shortsPhonePanels) {
    return
  }

  if (isNativeFullscreenActive() || fullWindowEnabled.value) {
    if (open) expandCollapsedFullscreenDock('metadata')
    setFullscreenMetadata(open)
  } else {
    dockedPanelMemory.set('metadata', open)
  }
}, { immediate: true })

watch(() => props.sidebarChaptersOpen, () => {
  if (!isNativeFullscreenActive() && !fullWindowEnabled.value) {
    syncChapterOverlayButton()
  }
})

watch(() => props.title, title => {
  if (fullscreenTitleOverlay) {
    fullscreenTitleOverlay.textContent = title
    fullscreenTitleOverlay.ariaLabel = `${t('Video.Metadata', 'Video information')}: ${title}`
  }
})

// Shaka keeps its controls shown during keyboard navigation, which the
// overlay that Back shows in the TV layout relies on until the video is used again.
watch(tvOverlayRequested, requested => {
  const controlsContainer = container.value?.querySelector('.shaka-controls-container')
  if (controlsContainer == null) return
  if (requested) {
    showOverlayControls()
    controlsContainer.classList.add('shaka-keyboard-navigation')
  } else if (!controlsKeptForNavigation && controlsContainer.classList.contains('shaka-keyboard-navigation')) {
    // Lets them fade like after the pointer leaves.
    controlsContainer.classList.remove('shaka-keyboard-navigation')
    showOverlayControls()
  }
})

watch(fullWindowEnabled, enabled => {
  if (!enabled) tvOverlayRequested.value = false
  if (!enabled && androidRotationFullscreen) exitAndroidRotationFullscreen()
  if (!enabled && !isNativeFullscreenActive()) {
    rememberAndCloseDockedPanels()
  }
})

watch(chapterThumbnails, (thumbnails) => {
  emit('chapter-thumbnails-change', thumbnails)
})

let chapterThumbnailLoadGeneration = 0
async function loadChapterThumbnails() {
  const loadGeneration = ++chapterThumbnailLoadGeneration
  chapterThumbnails.value = []

  if (!chapterThumbnailsWanted) {
    return
  }

  const activePlayer = player
  const videoId = props.videoId

  if (!activePlayer || activePlayer.getImageTracks().length === 0) {
    return
  }

  const imageDimensions = new Map()
  const thumbnails = await Promise.all(props.chapters.map(async chapter => {
    if (chapter.thumbnail?.url) {
      return null
    }

    try {
      const thumbnail = await activePlayer.getThumbnails(null, chapter.startSeconds)
      const uri = thumbnail?.uris[0]

      if (!thumbnail || !uri || thumbnail.codecs === 'mjpg' || uri.startsWith('offline:')) {
        return null
      }

      const result = {
        url: uri.split('#xywh=')[0],
        width: thumbnail.width,
        height: thumbnail.height,
        imageWidth: thumbnail.imageWidth,
        imageHeight: thumbnail.imageHeight,
        positionX: thumbnail.positionX,
        positionY: thumbnail.positionY,
        sprite: thumbnail.sprite ||
          thumbnail.imageWidth > thumbnail.width ||
          thumbnail.imageHeight > thumbnail.height
      }

      if (result.sprite && (!result.imageWidth || !result.imageHeight)) {
        if (!imageDimensions.has(result.url)) {
          imageDimensions.set(result.url, loadImageDimensions(result.url))
        }

        const dimensions = await imageDimensions.get(result.url)

        if (!dimensions) {
          return null
        }

        result.imageWidth = dimensions.width
        result.imageHeight = dimensions.height
      }

      return result
    } catch {
      return null
    }
  }))

  if (loadGeneration === chapterThumbnailLoadGeneration && player === activePlayer && props.videoId === videoId) {
    chapterThumbnails.value = thumbnails
  }
}

/**
 * @param {string} url
 * @returns {Promise<{ width: number, height: number } | null>}
 */
function loadImageDimensions(url) {
  return new Promise(resolve => {
    const image = new Image()

    image.addEventListener('load', () => {
      resolve({ width: image.naturalWidth, height: image.naturalHeight })
    }, { once: true })
    image.addEventListener('error', () => resolve(null), { once: true })
    image.src = url
  })
}

function registerAutoplayToggle() {
  events.addEventListener('toggleAutoplay', () => {
    emit('toggle-autoplay')
  })

  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class AutoplayToggleFactory {
    create(rootElement, controls) {
      return new AutoplayToggle(props.autoplayEnabled, events, rootElement, controls)
    }
  }

  const autoplayToggleFactory = new AutoplayToggleFactory()

  registerOwnElement(shakaControls, 'ft_autoplay_toggle', autoplayToggleFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_autoplay_toggle', autoplayToggleFactory)
}

function registerTheatreModeButton() {
  events.addEventListener('toggleTheatreMode', () => {
    emit('toggle-theatre-mode')
  })

  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class TheatreModeButtonFactory {
    create(rootElement, controls) {
      return new TheatreModeButton(props.useTheatreMode, events, rootElement, controls)
    }
  }

  const theatreModeButtonFactory = new TheatreModeButtonFactory()

  registerOwnElement(shakaControls, 'ft_theatre_mode', theatreModeButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_theatre_mode', theatreModeButtonFactory)
}

function registerFullWindowButton() {
  events.addEventListener('setFullWindow', async (/** @type {CustomEvent} */ event) => {
    // Moving the player while its overflow menu is open can leave both the
    // menu DOM and its submenu state stuck. Reset both synchronously; the
    // public hide method uses a timer and can otherwise lose a race with
    // the layout transition and the next overflow-button click.
    resetShortsOverflowMenu()

    fullWindowAnimation?.cancel()
    fullWindowAnimation = null

    const playerContainer = container.value
    const shouldAnimate = playerContainer !== null && !isReducedMotionEnabled()
    const animationDuration = shouldAnimate
      ? FULL_WINDOW_ANIMATION_DURATION_MS / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed)
      : FULL_WINDOW_ANIMATION_DURATION_MS
    suppressPanelTransitions(animationDuration + 50)
    let previousRect = shouldAnimate ? playerContainer.getBoundingClientRect() : null
    // Start from where a fullscreen swipe displaced the video, which fills the
    // player, without the video zoom that stays on it.
    const swipe = releaseMobileFullscreenSwipe()
    if (previousRect && swipe) {
      const { x, y, width, height } = previousRect
      const { offset, scale } = swipe
      previousRect = new DOMRect(x + width * (1 - scale) / 2, y + height * (1 - scale) / 2 + offset, width * scale, height * scale)
    }

    if (event.detail) {
      fullWindowPlaceholderHeight.value = playerContainer.getBoundingClientRect().height
    }

    fullWindowEnabled.value = event.detail
    syncChapterOverlayButton()

    if (fullWindowEnabled.value) {
      restoreDockedPanels()
    }

    if (fullWindowEnabled.value) {
      document.body.dataset.playerFullWindowOwner = mediaTabId
      document.body.classList.add('playerFullWindow')
      document.documentElement.classList.add('appPlayerFullWindow')
    } else if (document.body.dataset.playerFullWindowOwner === mediaTabId) {
      delete document.body.dataset.playerFullWindowOwner
      document.body.classList.remove('playerFullWindow')
      document.documentElement.classList.remove('appPlayerFullWindow')
      // Nested fullscreen or Picture-in-Picture can leave the page instance
      // with the zero-overflow range it measured while this class was active.
      updateOverlayScrollbars(document.body)
    }

    if (process.env.IS_IOS) document.dispatchEvent(new Event('fullscreenchange'))

    if (previousRect === null) {
      return
    }

    await nextTick()
    const nextRect = playerContainer.getBoundingClientRect()
    const animation = applyAnimationSpeed(playerContainer.animate([
      {
        transform: `translate(${previousRect.left - nextRect.left}px, ${previousRect.top - nextRect.top}px) scale(${previousRect.width / nextRect.width}, ${previousRect.height / nextRect.height})`,
        transformOrigin: 'top left'
      },
      {
        transform: 'none',
        transformOrigin: 'top left'
      }
    ], {
      duration: FULL_WINDOW_ANIMATION_DURATION_MS,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)'
    }))

    fullWindowAnimation = animation
    animation.addEventListener('finish', () => {
      if (fullWindowAnimation === animation) {
        fullWindowAnimation = null
      }
    })
  })

  // The handoff keeps watching for portrait until this player can handle rotation.
  adoptAndroidRotationFullscreen()
  fullWindowListenerReady = true
  applyPendingPresentationModes()

  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class FullWindowButtonFactory {
    create(rootElement, controls) {
      return new FullWindowButton(fullWindowEnabled.value, events, rootElement, controls)
    }
  }

  const fullWindowButtonFactory = new FullWindowButtonFactory()

  registerOwnElement(shakaControls, 'ft_full_window', fullWindowButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_full_window', fullWindowButtonFactory)
}

function registerAndroidPictureInPictureButton() {
  if (!process.env.IS_CAPACITOR || process.env.IS_IOS) return

  events.addEventListener('enterAndroidPictureInPicture', () => {
    enterAndroidPictureInPicture(video.value).catch(error => {
      console.error('Failed to enter Android Picture-in-Picture:', error)
    })
  })

  class AndroidPictureInPictureButtonFactory {
    create(rootElement, controls) {
      return new AndroidPictureInPictureButton(events, rootElement, controls)
    }
  }

  const factory = new AndroidPictureInPictureButtonFactory()
  registerOwnElement(shakaControls, 'ft_android_picture_in_picture', factory)
  registerOwnElement(shakaOverflowMenu, 'ft_android_picture_in_picture', factory)
}

function registerPictureInPictureButton() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class PictureInPictureButtonFactory {
    create(rootElement, controls) {
      return new PictureInPictureButton(rootElement, controls)
    }
  }

  const factory = new PictureInPictureButtonFactory()
  registerOwnElement(shakaControls, 'ft_picture_in_picture', factory)
  registerOwnElement(shakaOverflowMenu, 'ft_picture_in_picture', factory)
}

function registerVideoInfoButton() {
  events.addEventListener('toggleVideoInfo', () => {
    if (props.shortsPlayer) emit('toggle-shorts-metadata')
    else if (props.shortsPhonePanels) requestShortsPhonePanel('metadata')
    else setFullscreenMetadata(!showFullscreenMetadata.value)
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class VideoInfoButtonFactory {
    create(rootElement, controls) {
      // Outside full screen and full window, the information is on the page.
      return new VideoInfoButton(events, rootElement, controls,
        () => props.shortsPlayer || isNativeFullscreenActive() || fullWindowEnabled.value)
    }
  }

  registerOwnElement(
    shakaOverflowMenu,
    'ft_video_info',
    new VideoInfoButtonFactory()
  )
}

function registerLockControlsButton() {
  if (!process.env.IS_CAPACITOR || process.env.IS_IOS) return

  events.addEventListener('lockTouchControls', lockTouchControls)
  registerOwnElement(shakaOverflowMenu, 'ft_lock_controls', {
    create(rootElement, controls) {
      return new LockControlsButton(events, rootElement, controls, isPlayerFullscreenOrFullWindow)
    }
  })
}

/** Settles once the latest legacy format has loaded or failed to */
let legacyFormatSelection = Promise.resolve()

/**
 * Loading a new legacy source pauses the media element, and its autoplay
 * attribute then starts it again. Keep the state from before the first
 * pending user selection, as a newer one finds the element paused.
 * @type {{ wasPaused: boolean, autoplay: boolean, autoplayDisabled?: boolean, trackPlayback: () => void } | null}
 */
let selectionPlaybackState = null

/** @returns {NonNullable<typeof selectionPlaybackState>} the released state */
function releaseSelectionPlaybackState() {
  const state = /** @type {NonNullable<typeof selectionPlaybackState>} */ (selectionPlaybackState)
  selectionPlaybackState = null
  video.value?.removeEventListener('play', state.trackPlayback)
  video.value?.removeEventListener('pause', state.trackPlayback)
  return state
}

/**
 * A format switch restores the playback state itself, so only undo what the
 * selections changed. A pause, also one requested meanwhile, keeps autoplay off.
 */
function releaseReplacedSelection() {
  if (selectionPlaybackState === null) return
  const { wasPaused, autoplay, autoplayDisabled } = releaseSelectionPlaybackState()
  if (autoplayDisabled && !wasPaused && video.value) video.value.autoplay = autoplay
}

function registerLegacyQualitySelection() {
  let selectionGeneration = 0

  events.addEventListener('setLegacyFormat', (/** @type {CustomEvent} */ event) => {
    legacyFormatSelection = selectLegacyFormat(event)
  })

  /** @param {CustomEvent} event */
  async function selectLegacyFormat(event) {
    const currentSelectionGeneration = ++selectionGeneration
    // A format or source switch while this selection waits replaces it
    const currentFormatSwitchGeneration = formatSwitchGeneration
    const {
      format,
      playbackPosition,
      playbackRate = getPlaybackRateToRestore(),
      restoreCaptionIndex: restoreCaptionIndex_ = null,
      userSelected = false
    } = event.detail
    const mediaElement = video.value

    if (userSelected && selectionPlaybackState === null) {
      const state = {
        wasPaused: isPausedByUser(mediaElement),
        autoplay: mediaElement.autoplay,
        // Playing or pausing while the selection is pending replaces that state. Loading the
        // new source pauses the element without a pause event, so this only sees other changes.
        trackPlayback: () => { state.wasPaused = mediaElement.paused }
      }
      mediaElement.addEventListener('play', state.trackPlayback)
      mediaElement.addEventListener('pause', state.trackPlayback)
      selectionPlaybackState = state
    }

    queuePlaybackRateRestore(playbackRate)

    if (restoreCaptionIndex_ !== null) {
      restoreCaptionIndex = restoreCaptionIndex_
    }

    activeLegacyFormat.value = event.detail.format
    emit('legacy-format-selected', format)
    const quality = getQualityFromDimensions(format.width, format.height)

    // Only remember the quality when the user picked it themselves. The legacy formats top out
    // at 360p, so remembering an automatically chosen one would downgrade the preferred quality
    // when switching back to the DASH formats.
    if (userSelected && quality !== null) {
      meteredQualityLimitOverridden.value = true
      emit('video-quality-updated', quality)
      emit('video-quality-user-set', quality)
    }

    let loaded = false
    try {
      const isAvailable = await waitForYtDlpFormatAvailability(format)
      // The media element loads progressive streams without the request filter
      const url = avoidUnreachableGoogleVideoHost(format.url)
      const mediaElementUrl = process.env.IS_IOS && isAvailable ? await getIOSMediaElementUrl(url, registerIOSMedia) : url

      if (currentSelectionGeneration !== selectionGeneration) {
        return
      }
      if (currentFormatSwitchGeneration !== formatSwitchGeneration) {
        releaseReplacedSelection()
        return
      }

      if (!isAvailable) {
        throw new Error('yt-dlp format availability delay is too long')
      }

      if (selectionPlaybackState?.wasPaused) {
        mediaElement.autoplay = false
        selectionPlaybackState.autoplayDisabled = true
      }

      await loadPlaybackSource(mediaElementUrl, playbackPosition, format.mimeType)
      loaded = true
    } catch (error) {
      if (currentSelectionGeneration === selectionGeneration && currentFormatSwitchGeneration === formatSwitchGeneration) {
        handleError(error, 'setLegacyFormat', event.detail)
      }
    }

    if (currentSelectionGeneration !== selectionGeneration || selectionPlaybackState === null) {
      return
    }
    if (currentFormatSwitchGeneration !== formatSwitchGeneration) {
      releaseReplacedSelection()
      return
    }

    const { wasPaused, autoplay } = releaseSelectionPlaybackState()

    if (loaded) {
      // Pausing also keeps the restored autoplay attribute from starting the new source.
      if (wasPaused) {
        mediaElement.pause()
      } else {
        mediaElement.play().catch(() => {})
      }
    }

    mediaElement.autoplay = autoplay
  }
}

/**
 * Registers the legacy quality controls, which the player removes from the
 * global factories again once its custom controls are cleaned up.
 */
function registerLegacyQualityControls() {
  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class LegacyQualitySelectionFactory {
    create(rootElement, controls) {
      return new LegacyQualitySelection(
        () => activeLegacyFormat.value,
        props.legacyFormats,
        events,
        rootElement,
        controls
      )
    }
  }

  const legacyQualitySelectionFactory = new LegacyQualitySelectionFactory()

  registerOwnElement(shakaControls, 'ft_legacy_quality', legacyQualitySelectionFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_legacy_quality', legacyQualitySelectionFactory)
}

function registerStatsButton() {
  events.addEventListener('setStatsVisibility', (/** @type {CustomEvent} */ event) => {
    showStats.value = event.detail

    if (showStats.value) {
      gatherInitialStatsValues()
    }
  })

  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class StatsButtonFactory {
    create(rootElement, controls) {
      return new StatsButton(showStats.value, events, rootElement, controls)
    }
  }

  registerOwnElement(shakaContextMenu, 'ft_stats', new StatsButtonFactory())
}

function registerAmbientModeButton() {
  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class AmbientModeButtonFactory {
    create(rootElement, controls) {
      return new AmbientModeButton(
        ambientMode,
        updateAmbientMode,
        events,
        rootElement,
        controls
      )
    }
  }

  registerOwnElement(shakaOverflowMenu, 'ft_ambient_mode', new AmbientModeButtonFactory())
}

function registerMusicVisualizerButton() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class MusicVisualizerButtonFactory {
    create(rootElement, controls) {
      return new MusicVisualizerButton(
        musicVisualizer,
        updateMusicVisualizer,
        events,
        rootElement,
        controls
      )
    }
  }

  registerOwnElement(
    shakaOverflowMenu,
    'ft_music_visualizer',
    new MusicVisualizerButtonFactory()
  )
}

function registerVideoZoomSelection() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class VideoZoomSelectionFactory {
    create(rootElement, controls) {
      return new LevelSelection(
        {
          value: videoZoom,
          updateValue: updateVideoZoom,
          levels: VIDEO_ZOOM_LEVELS,
          step: VIDEO_ZOOM_STEP,
          defaultLevel: DEFAULT_VIDEO_ZOOM,
          formatLevel: zoom => zoom === DEFAULT_VIDEO_ZOOM ? t('Video.Player.Zoom.Off') : formatVideoZoom(zoom),
          getLabel: () => t('Video.Player.Zoom.Zoom'),
          icon: { path: PlayerIcons.ZOOM_IN_ROUNDED, viewBox: ZOOM_IN_ICON_VIEWBOX },
          className: 'video-zoom',
        },
        events,
        rootElement,
        controls
      )
    }
  }

  registerOwnElement(shakaOverflowMenu, 'ft_video_zoom', new VideoZoomSelectionFactory())
}

function registerVolumeBoostSelection() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class VolumeBoostSelectionFactory {
    create(rootElement, controls) {
      return new LevelSelection(
        {
          value: volumeBoost,
          updateValue: updateVolumeBoost,
          levels: VOLUME_BOOST_LEVELS,
          step: VOLUME_BOOST_STEP,
          defaultLevel: DEFAULT_VOLUME_BOOST,
          formatLevel: boost => boost === DEFAULT_VOLUME_BOOST
            ? t('Video.Player.Volume Boost.Off')
            : `${Math.round(boost * 100)}%`,
          getLabel: () => t('Video.Player.Volume Boost.Volume Boost'),
          mappedIcon: 'volume-high',
          className: 'volume-boost',
        },
        events,
        rootElement,
        controls
      )
    }
  }

  registerOwnElement(shakaOverflowMenu, 'ft_volume_boost', new VolumeBoostSelectionFactory())
}

function registerMonoAudioButton() {
  registerOwnElement(shakaOverflowMenu, 'ft_mono_audio', {
    create(rootElement, controls) {
      return new BooleanSettingButton({
        value: monoAudio,
        updateValue: value => store.commit('setTabMonoAudio', { tabId: mediaTabId, value }),
        events,
        className: 'mono-audio-button',
        mappedIcon: 'speaker',
        getLabel: () => t('Settings.Player Settings.Mono Audio'),
      }, rootElement, controls)
    }
  })
}

function updateHideVideo(value) {
  store.commit('setTabHideVideo', { tabId: mediaTabId, value })
}

function registerHideVideoButton() {
  const factory = {
    create(rootElement, controls) {
      return new BooleanSettingButton({
        value: hideVideo,
        updateValue: updateHideVideo,
        events,
        className: 'hide-video-button',
        // Like the caption toggle, the icon shows whether the video is visible.
        mappedIcon: 'video',
        activeMappedIcon: 'video-slash',
        getLabel: () => {
          const label = t('Video.Player.Hide Video')
          const shortcut = KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_HIDE_VIDEO
          return shortcut ? addKeyboardShortcutToActionTitle(label, shortcut) : label
        },
      }, rootElement, controls)
    }
  }
  registerOwnElement(shakaControls, 'ft_hide_video', factory)
  registerOwnElement(shakaOverflowMenu, 'ft_hide_video', factory)
}

function registerLightsOffButton() {
  registerOwnElement(shakaOverflowMenu, 'ft_lights_off', {
    create(rootElement, controls) {
      return new BooleanSettingButton({
        value: lightsOff,
        updateValue: value => store.commit('setTabLightsOff', { tabId: mediaTabId, value }),
        events,
        className: 'lights-off-button',
        mappedIcon: 'moon',
        getLabel: () => t('Settings.Player Settings.Lights Off'),
      }, rootElement, controls)
    }
  })
}

function registerMirrorVideoButton() {
  registerOwnElement(shakaOverflowMenu, 'ft_mirror_video', {
    create(rootElement, controls) {
      return new BooleanSettingButton({
        value: mirrorVideo,
        updateValue: value => store.commit('setTabMirrorVideo', { tabId: mediaTabId, videoId: mediaKey.value, value }),
        events,
        className: 'mirror-video-button',
        mappedIcon: 'flip-horizontal',
        getLabel: () => t('Settings.Player Settings.Mirror Video'),
      }, rootElement, controls)
    }
  })
}

function registerRotateVideoSelection() {
  registerOwnElement(shakaOverflowMenu, 'ft_rotate_video', {
    create(rootElement, controls) {
      return new VideoRotationSelection({
        value: videoRotation,
        updateValue: setVideoRotation,
        events,
      }, rootElement, controls)
    }
  })
}

function registerMusicModeButton() {
  registerOwnElement(shakaOverflowMenu, 'ft_music_mode', {
    create(rootElement, controls) {
      return new BooleanSettingButton({
        value: musicMode,
        updateValue: value => store.commit('setTabMusicMode', { tabId: mediaTabId, value }),
        events,
        className: 'music-mode-button',
        mappedIcon: 'headphones',
        getLabel: () => t('Video.Player.Music Mode'),
      }, rootElement, controls)
    }
  })
}

function registerSkipSilenceButton() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class SkipSilenceButtonFactory {
    create(rootElement, controls) {
      return new SkipSilenceButton(
        skipSilence,
        updateSkipSilence,
        events,
        rootElement,
        controls
      )
    }
  }

  registerOwnElement(shakaOverflowMenu, 'ft_skip_silence', new SkipSilenceButtonFactory())
}

function registerVoiceOverTranslationButton() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class VoiceOverTranslationButtonFactory {
    create(rootElement, controls) {
      return new VoiceOverTranslationButton(
        voiceOverTranslation.state,
        voiceOverTranslation.enabled,
        voiceOverTranslation.toggle,
        events,
        rootElement,
        controls
      )
    }
  }

  registerOwnElement(
    shakaOverflowMenu,
    'ft_voice_over_translation',
    new VoiceOverTranslationButtonFactory()
  )
}

function registerSleepTimer() {
  events.addEventListener('setSleepTimerDuration', (/** @type {CustomEvent} */ event) => {
    sleepTimer.startDuration(event.detail)
  })
  events.addEventListener('setSleepTimerEndOfVideo', () => {
    sleepTimer.startEndOfVideo()
  })
  events.addEventListener('setSleepTimerEndOfChapter', (/** @type {CustomEvent} */ event) => {
    sleepTimer.startEndOfChapter(event.detail)
  })
  events.addEventListener('cancelSleepTimer', () => {
    sleepTimer.cancel()
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class SleepTimerFactory {
    create(rootElement, controls) {
      return new SleepTimer(sleepTimer, !isLive.value, currentChapterEndSeconds, events, rootElement, controls)
    }
  }

  registerOwnElement(shakaOverflowMenu, 'ft_sleep_timer', new SleepTimerFactory())
}

function registerSeekHistoryMenu() {
  events.addEventListener('seekHistorySelect', selectSeekHistoryEntry)

  /** @implements {shaka.extern.IUIElement.Factory} */
  class SeekHistoryMenuFactory {
    create(rootElement, controls) {
      return new SeekHistoryMenu(seekHistory, seekHistoryChapters, events, rootElement, controls)
    }
  }

  registerOwnElement(shakaOverflowMenu, 'ft_seek_history', new SeekHistoryMenuFactory())
}

/** @type {(() => void) | null} */
let removeAbRepeatContext = null
/** @type {(() => void) | null} */
let removeLoopButtonContext = null

function registerAbRepeatControl() {
  const controls = ui?.getControls()
  if (controls) {
    removeAbRepeatContext?.()
    removeAbRepeatContext = setAbRepeatContext(controls, {
      start: abRepeatStart,
      end: abRepeatEnd,
      enabled: abRepeatEnabled,
      validation: abRepeatValidation,
      validationMessage: abRepeatValidationMessage,
      setCurrentBoundary: setCurrentAbRepeatBoundary,
      toggle: toggleAbRepeat,
      clear: clearAbRepeat,
      getShortcut: action => ({
        start: KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_START,
        end: KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_END,
        clear: KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.CLEAR_AB_REPEAT,
      })[action],
    })
    removeLoopButtonContext?.()
    removeLoopButtonContext = setLoopButtonContext(controls, {
      isEnabled: () => Boolean(video.value?.loop || abRepeatEnabled.value),
      // The A-B repeat entry replaces the loop entry in the menu while a
      // range exists, unless it is hidden.
      isVisible: location => location !== 'overflow' || !abRepeatAvailable.value ||
        store.getters.getHiddenPlayerMenuControls.includes('abRepeat'),
      subscribe: callback => watch([abRepeatAvailable, abRepeatEnabled], callback),
      toggle: () => {
        if (abRepeatAvailable.value) {
          toggleAbRepeat()
        } else if (video.value) {
          video.value.loop = !video.value.loop
        }
      },
    })
  }

  class AbRepeatControlFactory {
    create(rootElement, controls) {
      return new AbRepeatControl(rootElement, controls)
    }
  }

  registerOwnElement(shakaOverflowMenu, 'ft_ab_repeat', new AbRepeatControlFactory())
}

/** @type {(() => void) | null} */
let removeCopyVideoUrlContext = null

/** @type {(() => void) | null} */
let removeQuickPlaybackRateBarContext = null

function registerContextMenuButtons() {
  /**
   * @returns {number}
   */
  function getCurrentTimestamp() {
    const currentTime = Math.floor(video.value?.currentTime ?? 0)
    return Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0
  }

  /**
   * @param {'youtube' | 'invidious'} backend
   * @param {boolean} includeTimestamp
   * @returns {string}
   */
  function getVideoUrl(backend, includeTimestamp) {
    if (props.externalUrl) return props.externalUrl
    const videoUrl = backend === 'invidious'
      ? getInvidiousVideoUrl(store.getters.getCurrentInvidiousInstanceUrl, props.videoId, shareablePlaylistId.value)
      : getYoutubeVideoShareUrl(props.videoId, shareablePlaylistId.value)

    if (!includeTimestamp) {
      return videoUrl
    }

    return appendTimestamp(videoUrl, getCurrentTimestamp())
  }

  /**
   * @param {'youtube' | 'invidious'} backend
   * @param {boolean} includeTimestamp
   * @returns {string | null}
   */
  function getCopySuccessMessage(backend, includeTimestamp) {
    if (props.externalUrl) return null
    if (includeTimestamp) {
      return t('Share.Timestamp Link Copied')
    }

    return backend === 'invidious'
      ? t('Share.Invidious URL copied to clipboard')
      : t('Share.YouTube URL copied to clipboard')
  }

  /**
   * @param {'youtube' | 'invidious'} backend
   * @param {boolean} includeTimestamp
   * @returns {string}
   */
  function getCopyLabel(backend, includeTimestamp) {
    if (props.externalUrl) return t('Share.Copy Link')
    const baseLabel = backend === 'invidious'
      ? t('Video.Copy Invidious Link')
      : t('Video.Copy YouTube Link')

    if (!includeTimestamp) {
      return baseLabel
    }

    return `${baseLabel} (${t('Share.Include Timestamp')})`
  }

  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class CopyVideoUrlButtonFactory {
    /**
     * @param {'youtube' | 'invidious'} backend
     * @param {boolean} includeTimestamp
     */
    constructor(backend, includeTimestamp) {
      this.backend = backend
      this.includeTimestamp = includeTimestamp
    }

    create(rootElement, controls) {
      return new CopyVideoUrlButton(
        this.backend,
        this.includeTimestamp,
        rootElement,
        controls
      )
    }
  }

  // The button factory is registered on shaka's renderer-global element
  // registry, so it can't close over this instance's state. Expose this
  // instance's URL/label resolvers keyed by its own `Controls` object, which
  // the button resolves at click time (see CopyVideoUrlButton).
  const controls = ui?.getControls()
  if (controls) {
    removeCopyVideoUrlContext?.()
    removeCopyVideoUrlContext = setCopyVideoUrlContext(controls, {
      getVideoUrl,
      getLabel: getCopyLabel,
      getSuccessMessage: getCopySuccessMessage
    })
  }

  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class LoopButtonFactory {
    create(rootElement, controls) {
      return new LoopButton(rootElement, controls)
    }
  }

  registerOwnElement(shakaContextMenu, 'ft_copy_youtube_video_url', new CopyVideoUrlButtonFactory('youtube', false))
  registerOwnElement(shakaContextMenu, 'ft_copy_youtube_video_url_at_current_time', new CopyVideoUrlButtonFactory('youtube', true))
  registerOwnElement(shakaContextMenu, 'ft_copy_invidious_video_url', new CopyVideoUrlButtonFactory('invidious', false))
  registerOwnElement(shakaContextMenu, 'ft_copy_invidious_video_url_at_current_time', new CopyVideoUrlButtonFactory('invidious', true))

  const loopButtonFactory = new LoopButtonFactory()

  registerOwnElement(shakaContextMenu, 'ft_loop', loopButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_loop', loopButtonFactory)
  registerOwnElement(shakaControls, 'ft_loop', loopButtonFactory)
}

function registerScreenshotButton() {
  events.addEventListener('takeScreenshot', () => {
    takeScreenshot()
  })

  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class ScreenshotButtonFactory {
    create(rootElement, controls) {
      return new ScreenshotButton(events, rootElement, controls)
    }
  }

  const screenshotButtonFactory = new ScreenshotButtonFactory()

  registerOwnElement(shakaControls, 'ft_screenshot', screenshotButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_screenshot', screenshotButtonFactory)
}

function registerTimestampNoteButton() {
  events.addEventListener('takeTimestampNote', () => {
    takeTimestampNote()
  })

  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class TimestampNoteButtonFactory {
    create(rootElement, controls) {
      return new TimestampNoteButton(events, rootElement, controls)
    }
  }

  const timestampNoteButtonFactory = new TimestampNoteButtonFactory()

  registerOwnElement(shakaControls, 'ft_timestamp_note', timestampNoteButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_timestamp_note', timestampNoteButtonFactory)
}

function registerTimestampMarkerButton() {
  events.addEventListener('addTimestampMarker', () => {
    addTimestampMarker()
  })

  /**
   * @implements {shaka.extern.IUIElement.Factory}
   */
  class TimestampMarkerButtonFactory {
    create(rootElement, controls) {
      return new TimestampMarkerButton(events, rootElement, controls)
    }
  }

  const timestampMarkerButtonFactory = new TimestampMarkerButtonFactory()

  registerOwnElement(shakaControls, 'ft_timestamp_marker', timestampMarkerButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_timestamp_marker', timestampMarkerButtonFactory)
}

function registerSponsorBlockSubmissionButtons() {
  events.addEventListener('startSponsorBlockSegment', () => {
    startSponsorBlockDraft()
  })
  events.addEventListener('endSponsorBlockSegment', () => {
    endSponsorBlockDraft()
  })
  events.addEventListener('toggleSponsorBlockSubmissionMenu', () => {
    if (sponsorBlockSubmissionMenuOpen.value) {
      closeSponsorBlockSubmissionMenu()
    } else {
      openSponsorBlockSubmissionMenu()
    }
  })
  events.addEventListener('cancelSponsorBlockSegment', () => {
    cancelCurrentSponsorBlockDraft()
  })
  events.addEventListener('clearSponsorBlockSegments', () => {
    clearSponsorBlockDrafts()
  })

  class SponsorBlockStartButtonFactory {
    create(rootElement, controls) {
      return new SponsorBlockStartButton(events, rootElement, controls)
    }
  }

  class SponsorBlockEndButtonFactory {
    create(rootElement, controls) {
      return new SponsorBlockEndButton(events, rootElement, controls)
    }
  }

  class SponsorBlockOpenMenuButtonFactory {
    create(rootElement, controls) {
      return new SponsorBlockOpenMenuButton(events, rootElement, controls)
    }
  }

  class SponsorBlockCancelButtonFactory {
    create(rootElement, controls) {
      return new SponsorBlockCancelButton(events, rootElement, controls)
    }
  }

  class SponsorBlockClearButtonFactory {
    create(rootElement, controls) {
      return new SponsorBlockClearButton(events, rootElement, controls)
    }
  }

  registerOwnElement(shakaControls, 'ft_sponsorblock_start', new SponsorBlockStartButtonFactory())
  registerOwnElement(shakaControls, 'ft_sponsorblock_end', new SponsorBlockEndButtonFactory())
  registerOwnElement(shakaControls, 'ft_sponsorblock_open_menu', new SponsorBlockOpenMenuButtonFactory())
  registerOwnElement(shakaControls, 'ft_sponsorblock_cancel', new SponsorBlockCancelButtonFactory())
  registerOwnElement(shakaControls, 'ft_sponsorblock_clear', new SponsorBlockClearButtonFactory())

  updateSponsorBlockSubmissionState()
}

function registerSponsorBlockHighlightButton() {
  events.addEventListener('skipToSponsorBlockHighlight', () => {
    skipToSponsorBlockHighlight()
  })

  class SponsorBlockHighlightButtonFactory {
    create(rootElement, controls) {
      return new SponsorBlockHighlightButton(events, rootElement, controls, getSponsorBlockHighlightState())
    }
  }

  registerOwnElement(shakaControls, 'ft_sponsorblock_highlight', new SponsorBlockHighlightButtonFactory())
  updateSponsorBlockHighlightState()
}

function registerSkipButtons() {
  // Only offer skipping where there actually is a video to skip to. The watch
  // view knows where those come from, a playlist or the watch queue.
  const canSkipNext = toRef(props, 'canSkipNext')
  const canSkipPrevious = toRef(props, 'canSkipPrevious')

  // skip to next video button
  events.addEventListener('nextVideo', () => {
    emit('skip-to-next')
  })

  class SkipNextButtonFactory {
    create(rootElement, controls) {
      return new SkipButton(events, canSkipNext, rootElement, controls, 'next')
    }
  }

  const skipNextButtonFactory = new SkipNextButtonFactory()

  registerOwnElement(shakaControls, 'ft_skip_next', skipNextButtonFactory)
  registerOwnBigElement('ft_skip_next', skipNextButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_skip_next', skipNextButtonFactory)

  // skip to previous video button
  events.addEventListener('previousVideo', () => {
    emit('skip-to-prev')
  })

  class SkipPreviousButtonFactory {
    create(rootElement, controls) {
      return new SkipButton(events, canSkipPrevious, rootElement, controls, 'previous')
    }
  }

  const skipPreviousButtonFactory = new SkipPreviousButtonFactory()

  registerOwnElement(shakaControls, 'ft_skip_previous', skipPreviousButtonFactory)
  registerOwnBigElement('ft_skip_previous', skipPreviousButtonFactory)
  registerOwnElement(shakaOverflowMenu, 'ft_skip_previous', skipPreviousButtonFactory)
}

function registerPlaybackAdjustedTime() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class PlaybackAdjustedTimeFactory {
    create(rootElement, controls) {
      return new FtPlaybackAdjustedTime(
        () => showPlaybackRateAdjustedTimestamp.value,
        events,
        rootElement,
        controls
      )
    }
  }

  registerOwnElement(shakaControls, 'ft_playback_adjusted_time', new PlaybackAdjustedTimeFactory())
}

function registerQuickPlaybackRateBar() {
  events.addEventListener('quickPlaybackRateUserSet', (/** @type {CustomEvent} */ event) => {
    const playbackRate = normalizePlaybackRate(event.detail)

    if (playbackRate === null) {
      return
    }

    setPlaybackRate(playbackRate)
  })

  events.addEventListener('removeChannelPlaybackSpeed', () => {
    removeChannelPreference(store, props.channelId, 'playbackSpeed')
  })

  events.addEventListener('saveChannelPlaybackSpeed', () => {
    emit('save-channel-playback-speed')
  })

  const controls = ui?.getControls()
  if (controls) {
    removeQuickPlaybackRateBarContext?.()
    removeQuickPlaybackRateBarContext = setQuickPlaybackRateBarContext(controls, {
      getPlaybackRateOptions: () => quickPlaybackSpeedBarOptions.value,
      getDisplayedPlaybackRate: getCurrentPlaybackRate,
      getSavedChannelPlaybackRate: () => savedChannelPlaybackRate.value,
      getCanSaveChannelPlaybackSpeed: () => canManuallySaveChannelPlaybackRate.value,
      events
    })
  }

  /** @implements {shaka.extern.IUIElement.Factory} */
  class QuickPlaybackRateBarFactory {
    create(rootElement, controls) {
      return new QuickPlaybackRateBar(rootElement, controls)
    }
  }

  registerOwnElement(shakaControls, 'ft_quick_playback_rate_bar', new QuickPlaybackRateBarFactory())
}

/**
 * As shaka-player doesn't let you unregister custom control factories,
 * overwrite them with `null` instead so the referenced objects
 * (e.g. {@linkcode events}, {@linkcode fullWindowEnabled}) can get garbage collected
 */
function cleanUpCustomPlayerControls() {
  removeAbRepeatContext?.()
  removeAbRepeatContext = null

  removeLoopButtonContext?.()
  removeLoopButtonContext = null

  removeCopyVideoUrlContext?.()
  removeCopyVideoUrlContext = null

  removeQuickPlaybackRateBarContext?.()
  removeQuickPlaybackRateBarContext = null

  if (!registeredCustomControls) {
    return
  }
  registeredCustomControls = false
  liveCustomControlPlayers.delete(reRegisterOwnElements)

  // Clear exactly what this instance registered, including optional controls.
  for (const [registry, name] of ownElementRegistrations) {
    registry.registerElement(name, defaultShakaElementFactories.get(name) ?? null)
  }
  for (const [name] of ownBigElementRegistrations) {
    shakaControls.registerBigElement(name, null)
  }
  ownElementRegistrations.length = 0
  ownBigElementRegistrations.length = 0

  // Reapply a survivor's factories synchronously so its next ui.configure()
  // never uses a disposed player's closures or a null factory.
  liveCustomControlPlayers.values().next().value?.()
}

// #endregion custom player controls

// #region mouse and keyboard helpers

/**
 * Changes the volume by the Volume Steps setting.
 * @param {1 | -1} direction
 */
function changeVolume(direction) {
  const video_ = video.value

  const oldValue = video_.muted ? 0 : video_.volume * 100
  const newValue = oldValue + (direction * videoVolumeInterval.value)

  // Like dragging shaka-player's volume bar. The phone layout has no volume bar.
  video_.volume = Math.min(100, Math.max(0, newValue)) / 100
  if (video_.volume > 0) {
    video_.muted = false
  }

  let messageIcon
  if (newValue <= 0) {
    messageIcon = 'volume-xmark'
  } else if (newValue > 0 && newValue < oldValue) {
    messageIcon = 'volume-low'
  } else if (newValue > 0 && newValue > oldValue) {
    messageIcon = 'volume-high'
  }
  showValueChange(`${Math.round(video.value.volume * 100)}%`, messageIcon, { level: video.value.volume })
}

const {
  showTemporaryPlaybackRateIndicator,
  temporaryPlaybackRateIndicatorMessage,
  isMusicVideoDetected,
  getDefaultPlaybackRateForVideo,
  getInitialPlaybackRate,
  getUnforcedPlaybackRate,
  showMusicPlaybackRateToast,
  flushPendingMusicPlaybackRateToast,
  getCurrentPlaybackRate,
  getPlaybackRateToRestore,
  isPlaybackRateRestoreQueued,
  queuePlaybackRateRestore,
  restorePendingPlaybackRate,
  startTemporaryPlaybackRateHold,
  finishTemporaryPlaybackRateHold,
  cancelTemporaryPlaybackRateHolds,
  isTemporaryPlaybackRateActive,
  isTemporaryPlaybackRateSourceActive,
  isTemporaryPlaybackRateHoldPending,
  consumeTemporaryPlaybackRatePause,
  applyMusicModePlaybackRate,
  setVideoPlaybackRate,
  setPlaybackRate,
  handlePlayerMenuPlaybackRateSelected,
  applyPlaybackRate,
  changePlayBackRate,
  getSteppedPlaybackRate,
  toggleNormalPlaybackRate,
} = usePlaybackRate({
  video,
  getPlayer: () => player,
  hasLoaded,
  isLive,
  musicMode,
  hasSponsorBlockMusicOfftopicSegment,
  shortsNavigationSuspended,
  props,
  defaultPlaybackRate,
  maxVideoPlaybackRate,
  videoPlaybackRateInterval,
  savedChannelPlaybackRate,
  holdPlaybackRateMultiplier,
  onPlaybackRateUpdated: rate => emit('playback-rate-updated', rate),
  onPlaybackRateUserSet: rate => emit('playback-rate-user-set', rate),
  updatePendingPlaybackRateMenu,
  showValueChange,
  showToast,
  t,
})

function canSeek() {
  if (!player || !hasLoaded.value) {
    return false
  }

  const seekRange = player.seekRange()

  // Seeking not possible e.g. with HLS
  if (seekRange.start === seekRange.end || !seekingIsPossible.value) {
    return false
  }

  return true
}

/**
 * @param {number} seconds The number of seconds to seek by, positive values seek forwards, negative ones seek backwards
 * @param {boolean} canSeekResult Allow functions that have already checked whether seeking is possible, to skip the extra check (e.g. frameByFrame)
 * @param {boolean} showPopUp Whether to show a pop-up with the seconds seeked
 * @param {boolean} revealControls Whether seeking should reveal the player controls
 * @param {boolean} defer Whether to only preview the target until commitPendingSeek()
 */
function seekBySeconds(seconds, canSeekResult = false, showPopUp = false, revealControls = true, defer = false) {
  if (!(canSeekResult || canSeek())) {
    return
  }
  endSeekTarget = null

  const seekRange = player.seekRange()

  const video_ = video.value

  // Continue from a pending seek's target, which the video has not reached yet.
  const currentTime = pendingSeek.value?.time ?? video_.currentTime
  const newTime = currentTime + seconds
  if (showPopUp && accumulatedSeekSeconds === 0) accumulatedSeekOrigin = currentTime

  const time = Math.min(Math.max(newTime, seekRange.start), seekRange.end)
  const live = newTime > seekRange.end && isLive.value
  if (defer) {
    pendingSeek.value = { time, live }
  } else {
    pendingSeek.value = null
    applySeek(time, live)
  }
  if (showPopUp) {
    // Measure from where the accumulated seek started. Each seek continues from
    // the current position, so near the start or end of the video, adding up
    // the requested seconds would count seconds that were never skipped.
    const target = Math.min(Math.max(accumulatedSeekOrigin + accumulatedSeekSeconds + seconds, seekRange.start), seekRange.end)
    const totalSeconds = target - accumulatedSeekOrigin
    if (process.env.IS_CAPACITOR) {
      // Like the double-tap feedback, phones show only the signed offset.
      showValueChange(formatSeekOffset(totalSeconds, true), [], { seekSeconds: totalSeconds, revealControls })
    } else {
      const forward = totalSeconds > 0
      showValueChange(formatSeekOffset(totalSeconds, false), forward ? 'arrow-right' : 'arrow-left', {
        invertContentOrder: forward,
        seekSeconds: totalSeconds,
        revealControls,
      })
    }
  } else {
    accumulatedSeekSeconds = 0
    if (revealControls) showOverlayControls()
  }
}

/**
 * @param {number} time
 * @param {boolean} live Whether to go to the live edge instead
 */
function applySeek(time, live) {
  if (live) {
    player.goToLive()
  } else {
    rememberSeekPosition(time, true)
    video.value.currentTime = time
  }
}

/**
 * Seeks to the target of a held seek key or a run of double taps.
 */
function commitPendingSeek() {
  heldSeekKey = null
  const pending = pendingSeek.value
  if (!pending) return
  pendingSeek.value = null
  if (!video.value || !canSeek()) return
  endSeekTarget = null
  applySeek(pending.time, pending.live)
}

/**
 * @param {number} seconds
 * @param {boolean} signed Whether to show the direction as a sign, instead of beside an arrow
 * @returns {string} The offset, such as +10s, -5s or 5s
 */
function formatSeekOffset(seconds, signed) {
  // `+value` converts string back to float
  const formatted = +Math.abs(seconds).toFixed(2)
  const sign = !signed || formatted === 0 ? '' : seconds > 0 ? '+' : '-'
  return `${sign}${formatted}s`
}

// #endregion mouse and keyboard helpers

// #region mouse scroll handlers

const mouseScrollThrottleWaitMs = 200

/**
 * @param {WheelEvent} event
 */
function mouseScrollPlaybackRate(event) {
  if ((event.deltaY < 0 || event.deltaX > 0)) {
    changePlayBackRate(0.05)
  } else if ((event.deltaY > 0 || event.deltaX < 0)) {
    changePlayBackRate(-0.05)
  }
}
const mouseScrollPlaybackRateThrottle = throttle(mouseScrollPlaybackRate, mouseScrollThrottleWaitMs)
/**
 * @param {WheelEvent} event
 */
function mouseScrollPlaybackRateHandler(event) {
  event.preventDefault()

  // Touchpad scroll = small deltaX/deltaY
  if (Math.abs(event.deltaX) <= 5 && Math.abs(event.deltaY) <= 5) {
    mouseScrollPlaybackRateThrottle(event)
  } else {
    mouseScrollPlaybackRate(event)
  }
}

/**
 * @param {WheelEvent} event
 */
function mouseScrollSkip(event) {
  const seekMultiplier = seekIntervalMultiplyByPlaybackRate.value ? getCurrentPlaybackRate() : 1
  if ((event.deltaY < 0 || event.deltaX > 0)) {
    seekBySeconds(defaultSkipInterval.value * seekMultiplier, true)
  } else if ((event.deltaY > 0 || event.deltaX < 0)) {
    seekBySeconds(-defaultSkipInterval.value * seekMultiplier, true)
  }
}
const mouseScrollSkipThrottle = throttle(mouseScrollSkip, mouseScrollThrottleWaitMs)
/**
 * @param {WheelEvent} event
 */
function mouseScrollSkipHandler(event) {
  if (canSeek()) {
    event.preventDefault()

    // Touchpad scroll = small deltaX/deltaY
    if (Math.abs(event.deltaX) <= 5 && Math.abs(event.deltaY) <= 5) {
      mouseScrollSkipThrottle(event)
    } else {
      mouseScrollSkip(event)
    }
  }
}

/**
 * @param {WheelEvent} event
 */
function mouseScrollVolume(event) {
  const video_ = video.value

  if (video_.muted && (event.deltaY < 0 || event.deltaX > 0)) {
    video_.muted = false
    video_.volume = 0
  }

  if (!video_.muted) {
    if ((event.deltaY < 0 || event.deltaX > 0)) {
      changeVolume(1)
    } else if ((event.deltaY > 0 || event.deltaX < 0)) {
      changeVolume(-1)
    }
  }
}
const mouseScrollVolumeThrottle = throttle(mouseScrollVolume, mouseScrollThrottleWaitMs)
/**
 * @param {WheelEvent} event
 */
function mouseScrollVolumeHandler(event) {
  if (!event.ctrlKey && !event.metaKey) {
    event.preventDefault()
    event.stopPropagation()

    // Touchpad scroll = small deltaX/deltaY
    if (Math.abs(event.deltaX) <= 5 && Math.abs(event.deltaY) <= 5) {
      mouseScrollVolumeThrottle(event)
    } else {
      mouseScrollVolume(event)
    }
  }
}

// #endregion mouse scroll handlers

// #region keyboard shortcuts

/**
 * @param {number} step
 */
function frameByFrame(step) {
  if (audioOnlyMedia.value || !canSeek()) {
    return
  }

  pauseWhenMuted.cancelResume()
  video.value.pause()

  /** @type {number} */
  let fps
  if (props.format === 'legacy') {
    fps = activeLegacyFormat.value.fps
  } else {
    fps = player.getVariantTracks().find(track => track.active).frameRate
  }

  const frameTime = 1 / fps
  const dist = frameTime * step
  seekBySeconds(dist, true)
}

// Blur player buttons to remove :focus-visible state, preventing tooltips from staying visible
const buttonWithTooltipClasses = [
  'shaka-play-button',
  'shaka-fullscreen-button',
  'shaka-mute-button',
  'shaka-pip-button',
  'full-window-button',
  'theatre-button',
  'screenshot-button',
  'timestamp-note-button',
  'timestamp-marker-button',
]
function blurTooltipButtons() {
  const element = document.activeElement
  if (buttonWithTooltipClasses.some(className => element.classList.contains(className))) {
    element.blur()
  }
}

/**
 * @param {EventTarget | null} target
 */
function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  // The seekbar keeps focus after scrubbing and must still allow player shortcuts.
  if (target.classList.contains('shaka-seek-bar') || target.closest('.scrollMiniPlayerControls')) {
    return false
  }

  return target.classList.contains('ft-input') ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.getAttribute('role') === 'combobox' ||
    target.isContentEditable
}

/**
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
function isSpaceKey(event) {
  return event.key === ' ' || event.key.toLowerCase() === 'spacebar'
}

/**
 * @param {KeyboardEvent} event
 */
function keyboardShortcutKeyupHandler(event) {
  // Releasing a held seek key seeks to where it got to.
  if (event.code === heldSeekKey) commitPendingSeek()

  if (!isActiveTab.value || !isSpaceKey(event)) {
    return
  }

  const wasPending = isTemporaryPlaybackRateHoldPending(TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE)
  const wasActive = isTemporaryPlaybackRateSourceActive(TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE)

  if (!wasPending && !wasActive) {
    return
  }

  event.preventDefault()
  finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE)

  if (wasPending && !wasActive && player && hasLoaded.value && video.value) {
    video.value.paused ? video.value.play() : video.value.pause()
    blurTooltipButtons()
  }
}

function handleTemporaryPlaybackRateFocusLoss() {
  cancelTemporaryPlaybackRateHolds()
  temporaryPlaybackRatePointerId = null
  temporaryPlaybackRatePointerCancelled = false
  suppressTemporaryPlaybackRateClick = false
}

function handleTemporaryPlaybackRateVisibilityChange() {
  if (isAppHidden()) {
    handleTemporaryPlaybackRateFocusLoss()
  }
}

/**
 * A TV remote's D-pad moves the focus, and its own keys change the volume. It
 * seeks only from the video or its seek bar, and moves between the two with
 * up and down.
 * @param {KeyboardEvent} event
 * @returns {boolean} true when the player's shortcuts must not handle the key
 */
function handleTelevisionRemoteKey(event) {
  switch (event.key) {
    case 'ArrowLeft':
    case 'ArrowRight':
      return !isVideoOrSeekBar(event.target)
    case 'ArrowUp':
    case 'ArrowDown':
      if (moveFocusBetweenVideoAndSeekBar(event.target, event.key === 'ArrowUp' ? 'up' : 'down')) {
        event.preventDefault()
      }
      return true
    default:
      return false
  }
}

/**
 * Gamepads send no keys, so gamepadNavigation.js asks the focused element
 * first. Like a TV remote's D-pad, they play and seek from the video, and move
 * between it and its seek bar with up and down.
 * @param {CustomEvent<{ action: 'up' | 'down' | 'left' | 'right' | 'primary' | 'release', repeat: boolean, released?: string }>} event
 */
function handleGamepadAction(event) {
  // Only a focus in this player sends these, which includes its mini player
  // over another tab.
  if (!ui || !player) return
  const { action, repeat, released } = event.detail
  // Like the keys, playing or seeking from the video puts away what Back showed.
  if (['primary', 'left', 'right'].includes(action) && event.target === container.value) {
    tvOverlayRequested.value = false
  }
  switch (action) {
    case 'primary':
      if (event.target === container.value) {
        event.preventDefault()
        video.value.paused ? video.value.play() : video.value.pause()
      }
      break
    case 'left':
    case 'right':
      if (isVideoOrSeekBar(event.target)) {
        event.preventDefault()
        seekBySkipInterval(action === 'left' ? -1 : 1, 1, repeat)
        heldSeekKey = repeat ? `gamepad:${action}` : null
      }
      break
    case 'release':
      // Releasing the held direction seeks to where it got to.
      if (heldSeekKey === `gamepad:${released}`) commitPendingSeek()
      break
    case 'up':
    case 'down':
      if (moveFocusBetweenVideoAndSeekBar(event.target, action)) {
        event.preventDefault()
      }
      break
  }
}

/** @param {EventTarget | null} target */
function isVideoOrSeekBar(target) {
  return target === container.value || (target instanceof Element && target.matches('.shaka-seek-bar') && container.value?.contains(target))
}

/**
 * Down from the video shows its controls and focuses the seek bar, and up from
 * the seek bar returns to the video.
 * @param {EventTarget | null} target
 * @param {'up' | 'down'} direction
 * @returns {boolean} whether the focus moves
 */
function moveFocusBetweenVideoAndSeekBar(target, direction) {
  const seekBar = container.value?.querySelector('.shaka-seek-bar')
  if (direction === 'up') {
    // In the TV layout, up from the video reaches the actions beside it, such
    // as the comments, which show with the controls.
    if (target === container.value && store.getters.getTvLayout && fullWindowEnabled.value) {
      showOverlayControls()
      // The actions become visible a few frames after the controls show.
      const focusAction = (frames) => {
        const action = fullscreenActionsElement.value?.querySelector('button:not(:disabled)')
        if (document.activeElement !== container.value || !(action instanceof HTMLElement)) return
        action.focus({ focusVisible: true })
        if (document.activeElement !== action && frames > 0) requestAnimationFrame(() => focusAction(frames - 1))
      }
      focusAction(10)
      return true
    }
    if (seekBar == null || target !== seekBar) return false
    container.value.focus({ focusVisible: true })
    return true
  }

  if (target !== container.value) return false
  showOverlayControls()
  if (seekBar == null || !isElementRendered(seekBar)) return false
  const focusSeekBar = () => {
    if (document.activeElement === container.value && !seekBar.disabled) {
      seekBar.focus({ focusVisible: true })
    }
  }
  // Shaka enables the seek bar in a task after it shows the controls.
  if (seekBar.disabled) {
    setTimeout(focusSeekBar)
  } else {
    focusSeekBar()
  }
  return true
}

/**
 * @param {-1 | 1} direction
 * @param {number} [intervals] How many skip intervals to seek by
 * @param {boolean} [held] Whether a held key repeats the seek, which then waits for its release
 */
function seekBySkipInterval(direction, intervals = 1, held = false) {
  const multiplier = seekIntervalMultiplyByPlaybackRate.value ? getCurrentPlaybackRate() : 1
  seekBySeconds(direction * defaultSkipInterval.value * multiplier * intervals, false, true, true, held)
}

/**
 * @param {KeyboardEvent} event
 * @param {-1 | 1} direction
 * @param {number} [intervals] How many skip intervals to seek by
 */
function seekByShortcut(event, direction, intervals = 1) {
  seekBySkipInterval(direction, intervals, event.repeat)
  // Only this key's release ends the held seek, not that of a key pressed meanwhile.
  heldSeekKey = event.repeat ? event.code : null
}

/** @param {PointerEvent | FocusEvent} event */
function trackNavigationKeysOwner(event) {
  const target = event.target
  if (!(target instanceof Element)) return
  const inPlayer = container.value?.contains(target) ?? false
  const inDock = inPlayer && target.closest('.fullscreenDockTheme') !== null
  // Dialogs and menus come and go over whatever had the keys, and so do the
  // backdrops that dismiss modal dialogs. In fullscreen, modal dialogs and
  // their backdrops open inside the player, so a modal one counts there too.
  if (!inDock && (document.querySelector('[aria-modal="true"]') ||
    (!inPlayer && target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [popover]')))) return
  // Typing into a field, such as the search box, does not choose the page.
  if (isEditableTarget(target)) return
  pageHasNavigationKeys = !inPlayer || inDock
}

/**
 * @param {KeyboardEvent} event
 */
function isPageNavigationKey(event) {
  return pageHasNavigationKeys && NAVIGATION_KEYS.includes(event.key) &&
    !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
    store.getters.getNavigationKeysFollowFocus && !store.getters.getTelevision
}

/**
 * @param {KeyboardEvent} event
 */
async function keyboardShortcutHandler(event) {
  // destroyPlayer() releases ui before the player finishes destroying.
  if (!ui || !player) {
    return
  }
  // Playing, pausing or seeking from the video puts the controls that Back showed away again.
  if (tvOverlayRequested.value && event.target === container.value && !['Escape', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    tvOverlayRequested.value = false
  }
  // A TV remote's D-pad still plays and seeks the mini player that follows to
  // another tab once it focuses that player.
  if (!isActiveTab.value && !(store.getters.getTelevision && event.target instanceof Element && container.value?.contains(event.target))) {
    return
  }

  if (isEditableTarget(event.target) || isEditableTarget(document.activeElement) || isPageNavigationKey(event)) {
    return
  }

  // A cross-tab mini player's controls belong to that player, not the active tab's.
  if (event.target instanceof Element && event.target.closest('.ftVideoPlayer') && !container.value?.contains(event.target)) {
    return
  }

  // Notice buttons, such as Retry now or Play now, and the note markers on the
  // seek bar activate like other buttons
  if ((isSpaceKey(event) || event.key === 'Enter') && event.target instanceof Element &&
    event.target.closest('.streamRecoveryNotice button, .skippedSegment button, .timestampNoteMarker')) {
    return
  }

  if (store.getters.getTelevision && handleTelevisionRemoteKey(event)) {
    return
  }

  const matches = shortcut => matchesKeyboardShortcut(event, shortcut)

  // exit fullscreen and/or fullwindow if keyboard shortcut modal is opened
  if (matches(KeyboardShortcuts.APP.GENERAL.SHOW_SHORTCUTS)) {
    event.preventDefault()

    if (ui.getControls().isFullScreenEnabled()) {
      ui.getControls().toggleFullScreen()
    }

    if (fullWindowEnabled.value) {
      events.dispatchEvent(new CustomEvent('setFullWindow', {
        detail: !fullWindowEnabled.value
      }))
    }

    return
  }

  // allow copying text
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
    return
  }

  // allow focusing on search bar without affecting the playback
  const searchShortcuts = KeyboardShortcuts.APP.GENERAL
  if ([
    searchShortcuts.FOCUS_SEARCH,
    searchShortcuts.FOCUS_SEARCH_ALT,
    searchShortcuts.FOCUS_SEARCH_ALT_MAC,
    searchShortcuts.FOCUS_SEARCH_ALT_SLASH,
  ].some(matches)) {
    return
  }

  const video_ = video.value

  // Skip to next video in playlist or recommended
  if (matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SKIP_TO_NEXT)) {
    event.preventDefault()
    emit('skip-to-next')
    return
  }

  // Skip to previous video in playlist
  if (matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SKIP_TO_PREV)) {
    event.preventDefault()
    emit('skip-to-prev')
    return
  }

  switch (true) {
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.FULLSCREEN):
      // Toggle full screen
      event.preventDefault()
      togglePlayerFullScreen()
      blurTooltipButtons()
      break
    case event.key.toLowerCase() === 'escape':
      if (ui?.getControls().anyContextMenusAreOpen()) {
        event.preventDefault()
        ui.getControls().hideContextMenus()
        break
      }
      // The TV layout plays only in full window, where Back first shows the
      // controls and what plays next, then leaves the video.
      if (fullWindowEnabled.value && store.getters.getTvLayout && !props.shortsPlayer) {
        event.preventDefault()
        // Panels beside the video, such as the comments, close first.
        if (fullscreenDockOpen.value) {
          for (const panel of DOCKED_PANEL_RESTORE_ORDER) dockedPanels[panel]?.set(false)
          container.value?.focus({ focusVisible: true })
          break
        }
        if (tvOverlayRequested.value || tvUpNextFocused.value) {
          emit('tv-back')
        } else {
          tvOverlayRequested.value = true
          showOverlayControls()
          if (!container.value?.contains(document.activeElement)) container.value?.focus({ focusVisible: true })
        }
        break
      }
      // Exit full window
      if (fullWindowEnabled.value) {
        event.preventDefault()

        events.dispatchEvent(new CustomEvent('setFullWindow', {
          detail: false
        }))
      }
      break
    case !process.env.IS_CAPACITOR && matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.FULLWINDOW):
      // Toggle full window mode
      event.preventDefault()
      events.dispatchEvent(new CustomEvent('setFullWindow', {
        detail: !fullWindowEnabled.value
      }))
      blurTooltipButtons()
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.THEATRE_MODE):
      // Toggle theatre mode
      if (props.theatrePossible) {
        event.preventDefault()

        events.dispatchEvent(new CustomEvent('toggleTheatreMode', {
          detail: !props.useTheatreMode
        }))
      }
      blurTooltipButtons()
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.DECREASE_VIDEO_SPEED):
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.DECREASE_VIDEO_SPEED_ALT):
      // Decrease playback rate by user configured interval
      event.preventDefault()
      changePlayBackRate(-videoPlaybackRateInterval.value, true)
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.INCREASE_VIDEO_SPEED):
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.INCREASE_VIDEO_SPEED_ALT):
      // Increase playback rate by user configured interval
      event.preventDefault()
      changePlayBackRate(videoPlaybackRateInterval.value, true)
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.TOGGLE_NORMAL_PLAYBACK_SPEED):
      // Toggle between 1x and the previous playback speed
      event.preventDefault()
      toggleNormalPlaybackRate()
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.MUTE): {
      event.preventDefault()
      const isMuted = !video_.muted
      video_.muted = isMuted

      const messageIcon = isMuted ? 'volume-xmark' : 'volume-high'
      const message = isMuted ? '0%' : `${Math.round(video_.volume * 100)}%`
      showValueChange(message, messageIcon, { level: isMuted ? 0 : video_.volume })
      blurTooltipButtons()
      break
    }
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_HIDE_VIDEO): {
      if (!showHideVideoToggle.value || useVrMode.value) break
      event.preventDefault()
      const hidden = !hideVideo.value
      updateHideVideo(hidden)
      showValueChange(ui.getControls().getLocalization().resolve(hidden ? 'ON' : 'OFF'), hidden ? 'video-slash' : 'video')
      blurTooltipButtons()
      break
    }
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.TOGGLE_SKIP_SILENCE): {
      if (process.env.IS_IOS) break
      event.preventDefault()
      const enabled = !skipSilence.value
      updateSkipSilence(enabled)

      // Only confirm the state that was actually applied to this tab.
      if (skipSilence.value !== enabled) {
        break
      }

      const localization = ui.getControls().getLocalization()
      const message = localization.resolve(enabled ? 'ON' : 'OFF')
      showValueChange(message, ['forward-step', 'volume-xmark'], { invertContentOrder: true })
      blurTooltipButtons()
      break
    }
  }

  if (event.defaultPrevented) {
    return
  }

  if (!hasLoaded.value) {
    return
  }

  if (!store.getters.isAnyPromptOpen && !store.getters.getSettingsWindowOpen &&
    !sponsorBlockSubmissionPending.value) {
    const shortcuts = KeyboardShortcuts.VIDEO_PLAYER.SPONSORBLOCK
    const submissionActions = [
      [shortcuts.START_SPONSORBLOCK_SEGMENT, 'start', 'startSponsorBlockSegment'],
      [shortcuts.END_SPONSORBLOCK_SEGMENT, 'end', 'endSponsorBlockSegment'],
      [shortcuts.OPEN_SPONSORBLOCK_SUBMISSION_MENU, 'menu', 'toggleSponsorBlockSubmissionMenu'],
      [shortcuts.CANCEL_SPONSORBLOCK_SEGMENT, 'cancel', 'cancelSponsorBlockSegment'],
      [shortcuts.CLEAR_SPONSORBLOCK_SEGMENTS, 'clear', 'clearSponsorBlockSegments'],
    ]
    const action = submissionActions.find(([shortcut, button]) =>
      matches(shortcut) && sponsorBlockSubmissionVisibleButtons.value.includes(button))
    if (action) {
      event.preventDefault()
      if (!event.repeat) {
        events.dispatchEvent(new CustomEvent(action[2]))
      }
      return
    }
  }

  if (event.key === 'Enter' && toggleActiveSponsorBlockSkipState()) {
    event.preventDefault()
    return
  }

  switch (true) {
    // The center of a TV remote's D-pad plays and pauses the video it is on.
    case event.key === 'Enter' && store.getters.getTelevision && event.target === container.value:
      event.preventDefault()
      video_.paused ? playMedia(video_) : video_.pause()
      break
    case isSpaceKey(event) && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey:
      event.preventDefault()
      if (holdPlaybackRateMultiplier.value) {
        startTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE)
      } else {
        video_.paused ? playMedia(video_) : video_.pause()
        blurTooltipButtons()
      }
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.PLAY):
      // Toggle Play/Pause
      event.preventDefault()
      video_.paused ? playMedia(video_) : video_.pause()
      blurTooltipButtons()
      break
    case !disableAbRepeat.value && matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_START):
      event.preventDefault()
      setCurrentAbRepeatBoundary('start')
      break
    case !disableAbRepeat.value && matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_END):
      event.preventDefault()
      setCurrentAbRepeatBoundary('end')
      break
    case !disableAbRepeat.value && matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.CLEAR_AB_REPEAT):
      event.preventDefault()
      clearAbRepeat()
      showValueChange(t('Video.Player.A-B Repeat.Cleared'), AB_REPEAT_VALUE_CHANGE_ICON)
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LARGE_REWIND):
      // Rewind by 2x the time-skip interval (in seconds)
      event.preventDefault()
      seekByShortcut(event, -1, 2)
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LARGE_FAST_FORWARD):
      // Fast-Forward by 2x the time-skip interval (in seconds)
      event.preventDefault()
      seekByShortcut(event, 1, 2)
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.CAPTIONS): {
      // Toggle caption/subtitles
      if (toggleCaptions()) {
        event.preventDefault()
      }
      break
    }
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VOLUME_UP):
      // Increase volume
      event.preventDefault()
      changeVolume(1)
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VOLUME_DOWN):
      // Decrease Volume
      event.preventDefault()
      changeVolume(-1)
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LAST_CHAPTER):
      if (navigateChapters('previous') !== null) {
        event.preventDefault()
        showOverlayControls()
      }
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.NEXT_CHAPTER):
      if (navigateChapters('next') !== null) {
        event.preventDefault()
        showOverlayControls()
      }
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SMALL_REWIND):
      event.preventDefault()
      seekByShortcut(event, -1)
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SMALL_FAST_FORWARD):
      event.preventDefault()
      seekByShortcut(event, 1)
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.PICTURE_IN_PICTURE):
      // Toggle picture in picture
      if (!audioOnlyMedia.value) {
        const controls = ui.getControls()
        if (controls.isPiPAllowed()) {
          event.preventDefault()
          controls.togglePiP()
        }
      }
      blurTooltipButtons()
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SKIP_N_TENTHS): {
      // Jump to percentage in the video
      if (canSeek()) {
        event.preventDefault()

        // use seek range instead of duration so that it works for live streams too
        const seekRange = player.seekRange()

        const length = seekRange.end - seekRange.start
        const percentage = parseInt(event.key) / 10

        setCurrentTime(seekRange.start + (length * percentage), true)
        showOverlayControls()
      }
      break
    }
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LAST_FRAME):
      if (video_.paused) {
        event.preventDefault()
        // Return to previous frame
        frameByFrame(-1)
      }
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.NEXT_FRAME):
      if (video_.paused) {
        event.preventDefault()
        // Advance to next frame
        frameByFrame(1)
      }
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.STATS):
      // Toggle stats display
      event.preventDefault()

      events.dispatchEvent(new CustomEvent('setStatsVisibility', {
        detail: !showStats.value
      }))
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.HOME):
      // Jump to beginning of video
      if (canSeek()) {
        event.preventDefault()
        // use seek range instead of duration so that it works for live streams too
        const seekRange = player.seekRange()
        setCurrentTime(seekRange.start, true)
        showOverlayControls()
      }
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.END):
      // Jump to end of video
      if (canSeek()) {
        event.preventDefault()
        // use seek range instead of duration so that it works for live streams too
        const seekRange = player.seekRange()
        const wasPaused = video_.paused
        setCurrentTime(seekRange.end, true)
        if (wasPaused && !isLive.value && !video_.loop &&
            !(abRepeatEnabled.value && hasValidAbRepeatRange())) {
          // Paused seeks need not fire ended, and Shaka can back off from
          // the duration. End still means replay, without counting a seek
          // as naturally completed playback.
          endSeekTarget = seekRange.end
          playbackEnded.value = !video_.seeking
          pauseWhenMuted.cancelResume()
          syncPlayPauseControlIcons()
        }
        showOverlayControls()
      }
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.UNDO_SEEK):
    case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.REDO_SEEK):
      if (seekHistoryAvailable.value && canSeek()) {
        event.preventDefault()
        stepSeekHistory(matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.UNDO_SEEK) ? 'back' : 'forward')
      }
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TAKE_SCREENSHOT):
      if (enableScreenshot.value && !audioOnlyMedia.value) {
        event.preventDefault()
        // Holding the key would start a slow JPEG XL encode per repeat.
        if (!event.repeat) takeScreenshot()
      }
      blurTooltipButtons()
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VIDEO_ZOOM_IN):
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VIDEO_ZOOM_OUT):
      if (videoZoomPossible.value) {
        event.preventDefault()
        changeVideoZoom(matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VIDEO_ZOOM_IN) ? 1 : -1)
      }
      blurTooltipButtons()
      break
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.ROTATE_VIDEO_CLOCKWISE):
    case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.ROTATE_VIDEO_COUNTERCLOCKWISE):
      if (rotateVideoPossible.value) {
        event.preventDefault()
        const quarterTurns = matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.ROTATE_VIDEO_CLOCKWISE) ? 1 : -1
        setVideoRotation(turnVideoRotation(videoRotation.value, quarterTurns))
        showValueChange(ROTATION_LABELS[videoRotation.value](), 'rotate-right')
      }
      blurTooltipButtons()
      break
    case props.quickBookmarkEnabled && !store.getters.isAnyPromptOpen &&
      matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_QUICK_BOOKMARK):
      event.preventDefault()
      if (!event.repeat) toggleQuickBookmark()
      break
    case enableTimestampNotes.value && !isLive.value && !store.getters.isAnyPromptOpen &&
      matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TAKE_TIMESTAMP_NOTE):
      event.preventDefault()
      if (!event.repeat) takeTimestampNote()
      break
    case enableTimestampNotes.value && !isLive.value && !store.getters.isAnyPromptOpen &&
      matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.ADD_TIMESTAMP_MARKER):
      event.preventDefault()
      if (!event.repeat) addTimestampMarker()
      break
    case showFullscreenPlaylistAction.value && props.playlistVideoData != null && !store.getters.isAnyPromptOpen &&
      matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.OPEN_ADD_TO_PLAYLIST):
      event.preventDefault()
      if (!event.repeat) {
        store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [{ ...props.playlistVideoData }] })
      }
      break
  }
}

// #endregion keyboard shortcuts

let ignoreErrors = false

/** When segment requests started timing out, without a segment loading since */
let segmentTimeoutsStartedAt = null
/** How long to keep retrying segment requests that time out before reporting the error */
const SEGMENT_TIMEOUT_RECOVERY_MS = 60_000

/**
 * @param {shaka.util.Error} error
 * @param {string} context
 * @param {object?} details
 */
function handleError(error, context, details) {
  // A previous critical error is already being handled, or the player is
  // unloading/destroying. Shaka can still dispatch errors from its queued
  // segment requests during that window; neither log nor emit them again.
  if (ignoreErrors) {
    return
  }

  // These two errors are just wrappers around another error, so use the original error instead
  // As they can be nested (e.g. multiple googlevideo redirects because the Invidious server was far away from the user) we should pick the inner most one
  while (error.code === ErrorCode.REQUEST_FILTER_ERROR || error.code === ErrorCode.RESPONSE_FILTER_ERROR) {
    error = error.data[0]
  }

  // Allow shaka-player to retry on potentially recoverable network errors
  if (error.severity === ErrorSeverity.RECOVERABLE && error.category === ErrorCategory.NETWORK) {
    /** @type {keyof ErrorCategory} */
    const categoryText = Object.keys(ErrorCategory).find((/** @type {keyof ErrorCategory} */ key) => ErrorCategory[key] === error.category)

    /** @type {keyof ErrorCode} */
    const codeText = Object.keys(ErrorCode).find((/** @type {keyof ErrorCode} */ key) => ErrorCode[key] === error.code)

    console.warn(
      'Recoverable network error retrying...\n' +
      `Category: ${categoryText} (${error.category})\n` +
      `Code: ${codeText} (${error.code})\n` +
      'Data', error.data
    )
    return
  }

  // Recoverable network errors, including routine SABR request aborts, return
  // above. Any remaining abort or lifecycle interruption is still not evidence
  // that the current format failed: loads are also cancelled during
  // reload/unload/destroy. Ignore these codes instead of dropping to legacy.
  if (
    error.code === ErrorCode.OPERATION_ABORTED ||
    error.code === ErrorCode.LOAD_INTERRUPTED ||
    error.code === ErrorCode.OBJECT_DESTROYED ||
    error.code === ErrorCode.CONTENT_NOT_LOADED ||
    error.code === ErrorCode.PRELOAD_DESTROYED
  ) {
    console.warn(`Ignoring player abort/interruption (code ${error.code}) in ${context}`)
    return
  }

  // Shaka treats a segment request that didn't answer in time as fatal for videos. On a
  // high-latency network that doesn't mean the format is broken, so keep streaming
  // instead of falling back to the legacy formats and reloading (#2604)
  // Audio and video report their timeouts separately, so limit the time rather than the retries
  if (error.code === ErrorCode.TIMEOUT && error.data[1] === RequestType.SEGMENT && !isSabrPlayback.value) {
    segmentTimeoutsStartedAt ??= Date.now()
    if (Date.now() - segmentTimeoutsStartedAt < SEGMENT_TIMEOUT_RECOVERY_MS && player?.retryStreaming()) {
      console.warn('Segment request timed out, retrying...', error.data[0])
      return
    }
  }

  // Shaka retries the retained stream on reconnect. Do not mark an offline
  // transport failure as a terminal error or suppress its future errors.
  if (error.code === ErrorCode.HTTP_ERROR && !navigator.onLine) return

  logShakaError(error, context, props.videoId, details)

  // Caption loading can also fail with MANIFEST errors (e.g. 4033).
  // Log caption and thumbnail failures without triggering video recovery.
  // That covers every network error of a caption request, not only HTTP statuses:
  // a response the browser can't read (e.g. without CORS headers) is an HTTP_ERROR (#3510).
  if (
    !ignoreErrors &&
    context !== 'addTextTrackAsync' &&
    error.category !== ErrorCategory.TEXT &&
    !(error.category === ErrorCategory.NETWORK && typeof error.data?.[0] === 'string' &&
      error.data[0].startsWith('https://www.youtube.com/api/timedtext'))
  ) {
    // Retained Shorts can finish requests after navigation. Recover only
    // when that player is presented again; caption failures stay optional.
    if (shortsNavigationSuspended.value) {
      suspendedShortsError = { error, context, details }
      return
    }

    // don't react to multiple consecutive errors, otherwise we don't give the format fallback from the previous error a chance to work
    ignoreErrors = true

    emit('error', error)

    tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')

    if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
      window.ftElectron.tabs.setPlaybackState('none', tabId)
    }
  }
}

// #region seek bar markers

function clearSponsorBlockMarkers() {
  container.value.querySelectorAll('.sponsorBlockMarker').forEach(marker => marker.remove())
}

function getSponsorBlockMarkerDuration() {
  if (hasLoaded.value && player) {
    const { start, end } = player.seekRange()
    return end - start
  }

  return sponsorBlockAverageVideoDuration || getSponsorBlockSubmissionVideoDuration() || 0
}

function createSponsorBlockMarker(
  duration,
  startTime,
  endTime,
  title,
  className,
  isPointMarker = false,
  customColor = null
) {
  const markerDiv = document.createElement('div')

  markerDiv.title = title
  markerDiv.className = className
  markerDiv.style.setProperty('--marker-start', (startTime / duration * 100).toString())
  // A point switches state as a whole; keep its gradient divisor nonzero.
  markerDiv.style.setProperty('--marker-width', Math.max((endTime - startTime) / duration * 100, 0.001).toString())
  if (customColor !== null) {
    markerDiv.style.setProperty('--primary-color', customColor)
  }
  if (isPointMarker) {
    markerDiv.style.left = `calc(${(startTime / duration) * 100}% - 1px)`
  } else {
    markerDiv.style.width = `${((endTime - startTime) / duration) * 100}%`
    markerDiv.style.left = `${(startTime / duration) * 100}%`
  }

  return markerDiv
}

function refreshSponsorBlockMarkers() {
  clearSponsorBlockMarkers()

  const duration = getSponsorBlockMarkerDuration()
  if (!Number.isFinite(duration) || duration <= 0) {
    return
  }

  const markers = sponsorBlockSegments.map((segment) => {
    const isPointMarker = isSponsorBlockPointSegment(segment)
    const color = sponsorSkips.value.categoryData[segment.category]?.color ?? 'Green'
    const customColor = isHexColor(color) ? color : null

    return createSponsorBlockMarker(
      duration,
      segment.startTime,
      segment.endTime,
      translateSponsorBlockCategory(segment.category),
      `sponsorBlockMarker${isPointMarker ? ' sponsorBlockPointMarker' : ''}${customColor === null ? ` main${color}` : ''}`,
      isPointMarker,
      customColor
    )
  })

  const draftMarkers = sponsorBlockCompleteDraftSegments.value
    .filter(segment => !isSponsorBlockFullVideoSegment(segment))
    .map((segment) => {
      const isPointMarker = isSponsorBlockPointSegment(segment)

      return createSponsorBlockMarker(
        duration,
        segment.startTime,
        segment.endTime,
        translateSponsorBlockCategory(segment.category),
        `sponsorBlockMarker sponsorBlockDraftMarker${isPointMarker ? ' sponsorBlockPointMarker' : ''}`,
        isPointMarker
      )
    })

  const allMarkers = markers.concat(draftMarkers)
  addMarkers(allMarkers)
  if (allMarkers.length > 0) {
    const seekBarContainer = container.value.querySelector('.shaka-seek-bar-container')
    if (seekBarContainer instanceof HTMLElement) updateSponsorBlockSeekBarState(seekBarContainer)
  }
}

function createChapterMarkers() {
  const { start, end } = player.seekRange()
  const duration = end - start

  /**
   * @type {{
   *   title: string,
   *   timestamp: string,
   *   startSeconds: number,
   *   endSeconds: number,
   *   thumbnail?: string
   * }[]}
   */
  const chapters = props.chapters

  addMarkers(
    chapters.map(chapter => {
      const markerDiv = document.createElement('div')

      markerDiv.title = chapter.title
      markerDiv.className = 'chapterMarker'
      // Due to unknown reasons, there are offsets to the left of actual timestamp on seek bar for later timestamps
      // The markers will be adjusted to the left to align with the chapter previews
      const extraOffsetPercentAbs = Math.pow(((chapter.startSeconds - (duration * 0.5)) / duration), 2)
      const extraOffsetPercent = chapter.startSeconds > duration * 0.5 ? -extraOffsetPercentAbs : extraOffsetPercentAbs
      markerDiv.style.left = `calc(${((chapter.startSeconds) / duration) * 100 + extraOffsetPercent}% - 1px)`

      return markerDiv
    })
  )
}

function refreshChapterMarkers() {
  if (!player || !container.value?.querySelector('.shaka-seek-bar-container')) return
  container.value.querySelectorAll('.chapterMarker').forEach(marker => marker.remove())
  if (props.chapters.length > 0) {
    createChapterMarkers()
  }
}

/**
 * @param {HTMLElement[]} markers
 */
function addMarkers(markers) {
  const seekBarContainer = container.value.querySelector('.shaka-seek-bar-container')
  // addUICustomizations draws them once the controls exist
  if (!(seekBarContainer instanceof HTMLElement)) return

  if (seekBarContainer.firstElementChild?.classList.contains('markerContainer')) {
    /** @type {HTMLDivElement} */
    const markerBar = seekBarContainer.firstElementChild

    markers.forEach(marker => markerBar.appendChild(marker))
  } else {
    const markerBar = document.createElement('div')
    markerBar.className = 'markerContainer'

    markers.forEach(marker => markerBar.appendChild(marker))

    seekBarContainer.insertBefore(markerBar, seekBarContainer.firstElementChild)
  }
}

// #endregion seek bar markers

// #region offline message

const isOffline = ref(!navigator.onLine)
const isBuffering = ref(false)
// Shaka stops reporting buffering once its streaming failed, but the
// media element still reports running out of data.
const mediaWaiting = ref(false)

// The spinner takes the center play button's place once it fades in, after
// the same delay as in bufferSpinner.css, so short buffers while seeking keep it.
const bufferingSpinnerShown = ref(false)
let bufferingSpinnerTimeout
watch(() => isBuffering.value || autoplayLoading.value, (loading) => {
  clearTimeout(bufferingSpinnerTimeout)
  if (loading) {
    bufferingSpinnerTimeout = setTimeout(() => { bufferingSpinnerShown.value = true }, 400)
  } else {
    bufferingSpinnerShown.value = false
  }
})
onBeforeUnmount(() => clearTimeout(bufferingSpinnerTimeout))

function onlineHandler() {
  isOffline.value = false
}

function offlineHandler() {
  isOffline.value = true
}

let androidFullscreenRotationRequested = false
function requestFullscreenOrientation(fullscreen) {
  // Locked touch controls keep the orientation they locked, even when the video resizes.
  if (fullscreen && touchControlsLocked.value) return
  // Keep this until exit finishes: unlocking after a preference/metadata
  // change can still have a rotation in flight when fullscreen closes.
  androidFullscreenRotationRequested ||= shouldRotateFullscreenToLandscape(fullscreen, video.value, rotateFullscreenToLandscape.value, fullscreenAspectRatio.value)
  return setFullscreenOrientation(fullscreen, video.value, rotateFullscreenToLandscape.value, fullscreenAspectRatio.value).catch(() => {})
}
/** @returns {Promise<void> | undefined} Settles once the native orientation request was applied. */
function updateFullscreenOrientation(fullscreen) {
  if (!isActiveTab.value || isNativeFullscreenActive() !== fullscreen) return
  if (fullscreen && androidFullscreenEntering) return
  return requestFullscreenOrientation(fullscreen)
}
/** @type {(preserveOrientation?: boolean) => void} */
let finishAndroidFullscreenExit = () => {}
onBeforeUnmount(() => finishAndroidFullscreenExit())
watch(isActiveTab, active => {
  if (!active) {
    finishAndroidFullscreenExit()
    androidFullscreenRotationRequested = false
  }
})

/** @param {Promise<void> | undefined} unlocked Settles once native code applied the exit orientation. */
function retainAndroidFullscreenDuringRotation(unlocked) {
  if (!androidFullscreenHost || !androidFullscreenRotationRequested) return
  const portraitBeforeUnlock = window.innerHeight >= window.innerWidth

  // The device may have turned while fullscreen locked its display, even
  // when entry and exit viewports match. Retain the surface until an unlocked
  // orientation arrives, or the delayed native check confirms no rotation.
  const host = androidFullscreenHost
  host.setAttribute('popover', 'manual')
  host.showPopover()
  androidFullscreenHostActive.value = true
  suppressPanelTransitions(5000)
  let restoredFrame = null
  const finish = (preserveOrientation = false) => {
    clearTimeout(timeout)
    cancelAnimationFrame(restoredFrame)
    window.removeEventListener('resize', resized)
    finishAndroidFullscreenExit = () => {}
    // When preserving the orientation, another fullscreen request takes over
    // this surface, including any swipe preview on it.
    if (!preserveOrientation) {
      androidFullscreenRotationRequested = false
      releaseMobileFullscreenSwipe()
    }
    if (host.matches(':popover-open')) host.hidePopover()
    host.removeAttribute('popover')
    androidFullscreenHostActive.value = document.fullscreenElement === host
    suppressPanelTransitions(100)
  }
  const resized = () => {
    if ((window.innerHeight >= window.innerWidth) === portraitBeforeUnlock || restoredFrame !== null) return
    // Android's rotation already captured the swiped surface, and holds the
    // window until the rotated viewport has drawn.
    releaseMobileFullscreenSwipe()
    // Paint the restored viewport before replacing its fullscreen surface.
    restoredFrame = requestAnimationFrame(() => {
      restoredFrame = requestAnimationFrame(() => finish())
    })
  }
  // Auto-rotate or a different display can keep the device in landscape.
  // Only check for that case after allowing the rotation to settle. Never
  // replace the expected orientation with an immediate, potentially stale
  // read after unlock. If native rotation has arrived but the WebView has
  // not resized yet, keep protecting it until resize or the safety deadline.
  // A busy device can take seconds to apply the unlock itself, so the
  // settling time starts once it has, or after 5 s if it never answers.
  let settling = false
  const settle = () => {
    if (settling || finishAndroidFullscreenExit !== finish) return
    settling = true
    clearTimeout(timeout)
    timeout = window.setTimeout(() => {
      timeout = window.setTimeout(finish, 4500)
      getAndroidDisplayOrientation().then(orientation => {
        if (finishAndroidFullscreenExit !== finish) return
        if (orientation.startsWith('portrait') === portraitBeforeUnlock) finish()
      }).catch(() => {
        if (finishAndroidFullscreenExit === finish) finish()
      })
    }, 500)
  }
  let timeout = window.setTimeout(settle, 5000)
  Promise.resolve(unlocked).then(settle)
  finishAndroidFullscreenExit = finish
  window.addEventListener('resize', resized)
}

async function uncoverAndroidFullscreenEntryAfterUpdate(entered) {
  // Chromium can resolve the request before it dispatches fullscreenchange,
  // which applies the fullscreen layout. The cover times out if it never comes.
  if (entered && !isFullscreen.value) {
    await new Promise(resolve => document.addEventListener('fullscreenchange', resolve, { once: true }))
  }
  await nextTick()
  uncoverAndroidFullscreenEntry().catch(() => {})
}

function fullscreenChangeHandler() {
  const fullscreen = isNativeFullscreenActive()
  const wasFullscreen = isFullscreen.value
  const retainDuringRotation = !shortsNavigationSuspended.value && isActiveTab.value &&
    wasFullscreen && !fullscreen && process.env.IS_CAPACITOR && !process.env.IS_IOS &&
    !!androidFullscreenHost && androidFullscreenRotationRequested
  // A fullscreen swipe's preview ends in the first frame of the new
  // presentation. The retained exit surface keeps it until rotation.
  if (!retainDuringRotation) releaseMobileFullscreenSwipe()
  if (shortsNavigationSuspended.value) return
  finishAndroidFullscreenExit(true)
  androidFullscreenHostActive.value = !!androidFullscreenHost && document.fullscreenElement === androidFullscreenHost
  handleVideoZoomFullscreenChange(fullscreen)
  isFullscreen.value = fullscreen
  if (props.shortsPlayer) {
    resetShortsOverflowMenu()
  }
  suppressPanelTransitions(process.env.IS_CAPACITOR ? 500 : 100)
  syncChapterOverlayButton()

  // Switching tabs can exit native fullscreen after this player becomes inactive.
  // The dock still needs to return to its inline location in that case.
  if (wasFullscreen && !fullscreen && !fullWindowEnabled.value) {
    rememberAndCloseDockedPanels()
  }

  if (!isActiveTab.value) {
    // Switching tabs can exit native fullscreen after this player hid the bar.
    syncAndroidNavigationBarVisibility()
    return
  }

  const orientationApplied = updateFullscreenOrientation(fullscreen)
  if (retainDuringRotation) retainAndroidFullscreenDuringRotation(orientationApplied)
  syncAndroidStatusBarVisibility()

  if (fullscreen) {
    if (scrollMiniPlayerActive.value) {
      deactivateScrollMiniPlayer()
    }
    restoreDockedPanels()
  } else {
    updateScrollMiniPlayer()
  }

  nextTick(showOverlayControls)
}

async function exitPresentationModes() {
  if (!ui) return

  try {
    const controls = ui.getControls()
    // Exit fullscreen if enabled
    if (controls && controls.isFullScreenEnabled && controls.isFullScreenEnabled()) {
      const documentFullscreen = document.fullscreenElement !== null
      await controls.toggleFullScreen()
      // The exit promise can resolve before fullscreenchange closes the docks.
      if (documentFullscreen && isFullscreen.value) {
        await new Promise(resolve => {
          document.addEventListener('fullscreenchange', resolve, { once: true })
        })
      }
    }

    // Exit fullwindow if enabled
    if (fullWindowEnabled.value && events) {
      events.dispatchEvent(new CustomEvent('setFullWindow', {
        detail: false
      }))
    }
    // The full-window listener creates its exit animation after rendering.
    // Cancel it before navigation relocates the container into the mini-player.
    await nextTick()
    fullWindowAnimation?.cancel()
    fullWindowAnimation = null
  } catch (error) {
    // Silently ignore errors if component is not fully initialized
    console.error('Error exiting player presentation modes:', error)
  }
}

/**
 * Keep Shaka's menu selection in sync while its playback controller is unavailable.
 */
function updatePendingPlaybackRateMenu() {
  if (hasLoaded.value || !container.value) return
  const rate = getCurrentPlaybackRate()
  for (const menu of container.value.querySelectorAll('.shaka-playback-rates')) {
    for (const button of menu.querySelectorAll('.shaka-playback-rate-preset-btn')) {
      const selected = Math.abs(Number.parseFloat(button.dataset.rate) - rate) < 0.01
      button.ariaChecked = String(selected)
      button.classList.toggle('shaka-chosen-item', selected)
    }
    const slider = menu.querySelector('.shaka-playback-rate-slider')
    if (slider) slider.value = String(rate)
    const value = menu.querySelector('.shaka-playback-rate-value')
    if (value) value.textContent = `${rate.toFixed(2)}x`
  }
  for (const button of container.value.querySelectorAll('.shaka-playbackrate-button')) {
    button.setAttribute('shaka-status', `${rate}x`)
    for (const label of button.querySelectorAll('.shaka-current-selection-span, .shaka-overflow-playback-rate-mark')) {
      label.textContent = `${rate}x`
    }
  }
  syncPlaybackRateToggleState()
}

/**
 * @param {EventTarget | null} target
 * @returns {boolean}
 */
function isPlayerMenuTarget(target) {
  return isActiveTab.value && target instanceof Element && !!container.value?.contains(target)
}

/**
 * @param {MouseEvent} event
 */
function handlePlaybackRateMenuClick(event) {
  const target = event.target
  if (!isPlayerMenuTarget(target)) {
    return
  }

  const button = target.closest('.shaka-playback-rates :is(.shaka-playback-rate-preset-btn, .shaka-playback-rate-step-btn)')
  if (!button) {
    return
  }

  const isPreset = button.classList.contains('shaka-playback-rate-preset-btn')
  // Shaka's - and + buttons move by the slider's step, which is finer than the
  // interval they use here, like the keyboard shortcuts.
  if (isPreset && !isPlaybackRateRestoreQueued()) {
    handlePlayerMenuPlaybackRateSelected()
    return
  }

  event.preventDefault()
  event.stopPropagation()

  if (isPreset) {
    const rate = normalizePlaybackRate(Number.parseFloat(button.dataset.rate))
    if (rate !== null) {
      setPlaybackRate(rate)
      ui.getControls().hideSettingsMenus()
    }
  } else if (!button.disabled) {
    const interval = videoPlaybackRateInterval.value
    const delta = button === button.parentElement.querySelector('.shaka-playback-rate-step-btn') ? -interval : interval
    setPlaybackRate(getSteppedPlaybackRate(getCurrentPlaybackRate() ?? NORMAL_PLAYBACK_RATE, delta))
  }
}

/**
 * @param {Event} event
 */
function handlePlaybackRateSliderInput(event) {
  const target = event.target
  if (!isPlayerMenuTarget(target) || !target.matches('.shaka-playback-rates .shaka-playback-rate-slider')) {
    return
  }

  if (!isPlaybackRateRestoreQueued()) {
    if (event.type === 'change') {
      handlePlayerMenuPlaybackRateSelected()
    }
    return
  }

  // Shaka's rate controller may not exist yet, so handle the value ourselves.
  event.stopPropagation()
  const rate = normalizePlaybackRate(Number.parseFloat(target.value))
  if (rate !== null) {
    setPlaybackRate(rate)
  }
}
/**
 * @param {MouseEvent} event
 */
function handleQualityMenuClick(event) {
  const target = event.target
  if (!isActiveTab.value || !(target instanceof Element) || !container.value?.contains(target)) {
    return
  }
  // The codec switcher only changes which resolutions are listed
  if (target.closest('.shaka-resolutions :is(.explicit-resolution, .shaka-enable-abr-button)')) {
    setTimeout(() => {
      if (!player) {
        return
      }

      // Variant changes don't report auto, so report it here
      if (player.getConfiguration().abr.enabled) {
        emit('video-quality-updated', 'auto')
        emit('video-quality-user-set', 'auto')
        return
      }

      const quality = getActiveVariantQuality()

      if (quality !== null) {
        meteredQualityLimitOverridden.value = true
        // The variant change skips qualities within the metered network limit
        emit('video-quality-updated', quality)
        emit('video-quality-user-set', quality)
      }
    }, 50)
  }
}

window.addEventListener('online', onlineHandler)
window.addEventListener('offline', offlineHandler)

const retryingConnection = ref(false)

async function retryConnection() {
  if (retryingConnection.value) return
  retryingConnection.value = true
  try {
    // A failure can come back at once, so keep the spinner long enough to notice
    await Promise.all([retryWaitingRequests(), new Promise(resolve => setTimeout(resolve, 1000))])
  } finally {
    retryingConnection.value = false
  }
}

// Local files can buffer while seeking without needing a network connection.
// Only display the offline message for streams while buffering/the loading symbol is visible.
// If we briefly lose the connection but it comes back before the buffer is empty,
// the user won't notice anything so we don't need to display the message.
const showOfflineMessage = computed(() => {
  return !props.localFilePlayback && isOffline.value && (isBuffering.value || mediaWaiting.value)
})

// Like the offline message, only once the buffered video has played
const showConnectionWaitMessage = computed(() => {
  return props.waitingForConnection && !isOffline.value && (isBuffering.value || mediaWaiting.value)
})

// #endregion offline message

// #region setup
let unbindAndroidMediaErrors = null
let disableTwitchTsVideoGap = null
// Released once the first media loads, or when the player unmounts before that.
// Legacy formats load after performFirstLoad returns, so wait for `loaded`.
let releasePlaybackStartup = () => {}

onMounted(async () => {
  releasePlaybackStartup = holdForPlaybackStartup(tabId ?? null)
  // Before the awaits below, so a click on the page during them still counts
  document.addEventListener('pointerdown', trackNavigationKeysOwner, true)
  document.addEventListener('focusin', trackNavigationKeysOwner, true)
  const videoElement = video.value
  if (process.env.IS_CAPACITOR && !process.env.IS_IOS) {
    unbindAndroidMediaErrors = bindAndroidMediaErrors(videoElement)
  }
  // Before Shaka's listener, which would recover by decoding the same packet again
  videoElement.addEventListener('error', skipUndecodablePacket, { capture: true })
  if (process.env.IS_CAPACITOR) {
    // The Watch view survives video changes, so its fullscreen element can
    // remain mounted while the Shaka player is replaced.
    androidFullscreenHost = container.value.closest('.videoLayout')
    androidFullscreenHost?.addEventListener('toggle', handleAndroidRotationPopoverToggle)
    androidFullscreenHostActive.value = !!androidFullscreenHost && document.fullscreenElement === androidFullscreenHost
    isFullscreen.value = androidFullscreenHostActive.value
    // The previous player's fullscreen continues. Once it ends, start inline.
    if (androidFullscreenHostActive.value) startInFullscreen = false
  }

  screenWakeBinding = playbackScreenWake?.bindVideo(videoElement, () =>
    !audioPlayerMode.value && !scrollMiniPlayerDismissed.value && (isActiveTab.value || isCrossTabMiniPlayerPresented.value)
  )

  // iOS ignores the element volume, and the player applies no gains there.
  if (!process.env.IS_IOS) playerAudioOutput.attach(videoElement)
  voiceOverTranslation.attach(videoElement)
  playerAudioOutput.setGain('boost', volumeBoost.value)
  playerAudioOutput.setMono(monoAudio.value)
  playerAudioOutput.setGain('loudness', loudnessGain.value)

  if (props.twitchSubOnlyVod || props.twitchLiveRecording) {
    disableTwitchTsVideoGap = enableTwitchTsVideoGap(props.twitchLiveRecording?.manifestSrc ?? props.manifestSrc)
  }

  const localPlayer = new shaka.Player()
  if (props.twitchLiveRecording) {
    twitchLiveRewind.attach(localPlayer, videoElement)
    videoElement.addEventListener('timeupdate', twitchLiveRewind.handleTimeUpdate)
    localPlayer.addEventListener('loaded', twitchLiveRewind.handleLoaded)
  }
  if (props.twitchLiveLogin) localPlayer.addEventListener('loaded', twitchLiveAds.handleLoaded)
  localPlayer.addEventListener('loading', resetLiveEdgeSource)
  videoElement.addEventListener('seeking', resetAtLiveEdge)

  ui = new shaka.ui.Overlay(
    localPlayer,
    container.value,
    videoElement,
    vrCanvas.value
  )
  // Read by the time display (see the shaka-player patch)
  ui.getControls().ftGetSecondsBehindLive = getSecondsBehindLive

  // This has to be called after creating the UI, so that the player uses the UI's UITextDisplayer
  // otherwise it uses the browsers native captions which get displayed underneath the UI controls
  await localPlayer.attach(videoElement)

  const initialPlaybackRate = getInitialPlaybackRate()
  queuePlaybackRateRestore(initialPlaybackRate)
  setVideoPlaybackRate(initialPlaybackRate)
  videoElement.defaultPlaybackRate = getDefaultPlaybackRateForVideo()

  // check if the component is already getting destroyed
  // which is possible because this function runs asynchronously
  if (!ui) {
    return
  }

  if (!playerVisible.value) ui.setEnabled(false)
  const controls = ui.getControls()
  captionCueLayoutCleanup = setupCaptionCueLayout(container.value)
  if (process.env.IS_CAPACITOR && !process.env.IS_IOS) {
    androidFullscreenCleanup = bindAndroidFullscreen(controls, {
      isActive: () => isActiveTab.value,
      prepareEnter: async () => {
        finishAndroidFullscreenExit(true)
        // The orientation event must not start a competing popover entry.
        androidFullscreenEntering = true
        // The rotation hides the entry. Without one, cover it until finishEnter.
        androidFullscreenEntryCovered = window.innerHeight <= window.innerWidth ||
          !shouldRotateFullscreenToLandscape(true, video.value, rotateFullscreenToLandscape.value, fullscreenAspectRatio.value)
        await (androidFullscreenEntryCovered ? coverAndroidFullscreenEntry() : prepareAndroidFullscreenRotation()).catch(() => {})
        requestFullscreenOrientation(true)
      },
      finishEnter: entered => {
        androidFullscreenEntering = false
        if (androidFullscreenEntryCovered) {
          androidFullscreenEntryCovered = false
          uncoverAndroidFullscreenEntryAfterUpdate(entered)
        }
        if (!entered) {
          androidFullscreenRotationRequested = false
          setLandscapeOrientation(false).catch(() => {})
        }
      },
    })
  }
  if (process.env.IS_ELECTRON && process.platform === 'darwin') {
    macFullscreenCleanup = bindMacFullscreen(controls, {
      enterWindowFullscreen: () => window.ftElectron.enterWindowFullscreenForVideo(),
      leaveWindowFullscreen: () => window.ftElectron.leaveWindowFullscreenForVideo(),
    })
  }
  if (process.env.IS_IOS) {
    iosCaptionsCleanup = bindIosNativeCaptions(videoElement)
    iosFullscreenCleanup = bindIosFullscreen(controls, {
      isEnabled: () => fullWindowEnabled.value,
      setEnabled: enabled => events.dispatchEvent(new CustomEvent('setFullWindow', { detail: enabled })),
      canRotate: () => isActiveTab.value && fullscreenOnRotationEnabled.value && videoElement.readyState > 0,
    })
  }
  player = controls.getPlayer()
  const textDisplayFactory = player.getConfiguration().textDisplayFactory
  player.configure({
    textDisplayFactory: instance => {
      captionTextDisplayer = textDisplayFactory(instance)
      return captionTextDisplayer
    },
    // Before following the configuration, so that Shaka's defaults don't replace the settings
    textDisplayer: getCaptionTextDisplayerConfig(captionSettings.value),
  })
  nativeCaptionTiming = bindNativeCaptionTiming(
    videoElement,
    () => usesNativeCaptionTracks() ? captionTimingOffset : null,
    () => captionTextDisplayer?.remove(0, Infinity)
  )
  player.addEventListener('loaded', applyCaptionTiming)
  const captionPlayer = player
  player.addEventListener('configurationchanged', () => saveCaptionSettings(captionPlayer))
  wrapTextTrackSelection()
  player.addEventListener('textchanged', handleTextTrackChanged)

  player.addEventListener('buffering', event => {
    isBuffering.value = event.buffering
  })
  const resetSegmentTimeouts = () => {
    segmentTimeoutsStartedAt = null
  }
  player.addEventListener('loading', resetSegmentTimeouts)
  player.addEventListener('segmentappended', resetSegmentTimeouts)
  player.addEventListener('loading', () => { bandwidthEstimateSegments = 0 })
  player.addEventListener('segmentappended', saveMeasuredBandwidth)

  player.addEventListener('error', event => handleError(event.detail, 'shaka error handler'))

  player.configure(getPlayerConfig(props.format, preferAutoQuality.value))

  if (process.env.SUPPORTS_LOCAL_API) {
    player.getNetworkingEngine().registerRequestFilter(requestFilter)
    player.getNetworkingEngine().registerResponseFilter(responseFilter)
    // The retry runs the request filter again, which moves it to the backup server
    player.getNetworkingEngine().addEventListener('retry', ({ error }) => {
      const { Code } = shaka.util.Error
      // Android's native proxy answers a connection failure with 502
      if (error.code === Code.TIMEOUT || error.code === Code.HTTP_ERROR ||
        (error.code === Code.BAD_HTTP_STATUS && error.data[1] === 502)) {
        markGoogleVideoHostUnreachable(error.data[0])
      }
    })
  }
  if (props.twitchSubOnlyVod || props.twitchLiveRecording) {
    player.getNetworkingEngine().registerResponseFilter(twitchSubOnlyVodResponseFilter)
  }
  if (props.twitchLiveLogin) {
    player.getNetworkingEngine().registerResponseFilter(twitchLiveAdResponseFilter)
  }
  if (process.env.IS_ELECTRON) {
    player.getNetworkingEngine().registerRequestFilter(async (_type, request) => {
      request.uris = await Promise.all(request.uris.map(url => getSubtitleRequestUrl(url, store.getters)))
    })
  }
  player.getNetworkingEngine().registerResponseFilter(youtubeHlsSegmentResponseFilter)
  player.getNetworkingEngine().registerRequestFilter(silenceSkippingRequestFilter)
  player.getNetworkingEngine().registerResponseFilter(silenceSkippingResponseFilter)
  // Runs after the other filters so it sees the final segment data, including redirects
  player.getNetworkingEngine().registerResponseFilter(webmProjectionResponseFilter)

  applyInitialVolume(videoElement)

  player.addEventListener('loading', () => {
    activeAudioId.value = null
    chapterThumbnailLoadGeneration++
    chapterThumbnailsWanted = showChaptersOverlay.value || props.sidebarChaptersOpen
    silenceSkipping.reset()
    hasLoaded.value = false
    hasPlaybackPosition.value = false
    lastMediaPosition = 0
    rewindOnResumePausedAt = null
    videoLayoutReady.value = false
    annotationVideoAspectRatio.value = null
    if (props.shortsPlayer) {
      shortsPaused.value = false
      shortsCaptionsAvailable.value = false
      shortsCaptionsEnabled.value = false
    }
    chapterThumbnails.value = []
  })

  player.addEventListener('loaded', handleLoaded)
  // Dubbed and Stable Volume tracks, and ABR switches between audio formats, can change the loudness
  player.addEventListener('loaded', updateActiveAudioId)
  player.addEventListener('variantchanged', updateActiveAudioId)
  player.addEventListener('adaptation', updateActiveAudioId)
  player.addEventListener('loaded', () => releasePlaybackStartup())
  player.addEventListener('variantchanged', () => {
    if (props.format === 'legacy' || player.getConfiguration().abr.enabled) {
      return
    }

    const quality = getActiveVariantQuality()

    // Keep reporting the preferred quality while the metered network limit lowers it,
    // so that it comes back on an unmetered network and in channel settings. Videos
    // without a quality within the limit play their lowest one, above the limit.
    if (quality !== null && !(preferredVideoQuality.value < unlimitedVideoQuality.value &&
      Number(quality) < unlimitedVideoQuality.value)) {
      emit('video-quality-updated', quality)
    }
  })

  // shaka-player doesn't start with the cursor hidden, so hide it here for instances in which the
  // cursor is in the video player area when the video first loads
  container.value.classList.add('no-cursor')

  // Start loading DASH and audio media before building the custom controls,
  // so their requests are already on the way while the controls are built.
  // The controls are built right away, as anything the viewer opens in the
  // default ones would be lost when they are replaced.
  const startMediaBeforeUi = props.format === 'dash' || props.format === 'audio'
  // A failed first load can switch to the legacy formats while the controls are built
  registerLegacyQualitySelection()
  const firstLoadPromise = startMediaBeforeUi ? performFirstLoad() : null
  // Segments that start at 0s must be known before the first frame plays.
  // Their markers are drawn once the UI exists.
  if (useSponsorBlock.value) {
    setupSponsorBlock()
    if (sponsorBlockInfoOpen.value) {
      refreshSponsorBlockContributionStats()
    }
  }
  await initializeActiveTab()
  if (!ui || !player || playerDestruction !== null) {
    return
  }

  await setLocale(locale.value)

  if (isMusicVideoDetected.value) {
    showMusicPlaybackRateToast(getUnforcedPlaybackRate())
  }

  // check if the component is already getting destroyed
  // which is possible because this function runs asynchronously
  if (!ui || !player || playerDestruction !== null) {
    return
  }

  videoResizeObserver.observe(videoElement)

  registerScreenshotButton()
  registerTimestampNoteButton()
  registerTimestampMarkerButton()
  registerAudioTrackSelection()
  registerQualitySelection()
  registerCaptionSelection()
  registerCaptionToggleButton()
  registerChapterOverlayButton()
  registerAutoplayToggle()
  registerAmbientModeButton()
  registerMusicVisualizerButton()
  registerMusicModeButton()
  registerVideoZoomSelection()
  registerVolumeBoostSelection()
  registerMonoAudioButton()
  registerLightsOffButton()
  registerHideVideoButton()
  registerMirrorVideoButton()
  registerRotateVideoSelection()
  registerSkipSilenceButton()
  registerVoiceOverTranslationButton()
  registerSleepTimer()
  registerSeekHistoryMenu()
  registerAbRepeatControl()

  registerTheatreModeButton()
  registerFullWindowButton()
  registerAndroidPictureInPictureButton()
  registerPictureInPictureButton()
  registerVideoInfoButton()
  registerLockControlsButton()

  if (
    props.autoOpenChapters &&
    props.chapters.length > 0 &&
    !isNativeFullscreenActive() &&
    !fullWindowEnabled.value
  ) {
    emit('chapters-overlay-change', true)
  }

  registerLegacyQualityControls()
  registerContextMenuButtons()
  registerStatsButton()
  registerSponsorBlockSubmissionButtons()
  registerSponsorBlockHighlightButton()
  registerSkipButtons()
  registerPlaybackAdjustedTime()
  registerQuickPlaybackRateBar()

  registeredCustomControls = true
  liveCustomControlPlayers.add(reRegisterOwnElements)

  if (ui.isMobile()) {
    onlyUseOverFlowMenu.value = true
  } else {
    const initialWidth = container.value.getBoundingClientRect().width
    // A zero width means the player mounted in a non-presented tab (an
    // ancestor is display:none), not that the player is actually narrow.
    // Default to the full control bar; the resize/presentation remeasure
    // decides the real layout once the tab is visible.
    onlyUseOverFlowMenu.value = initialWidth > 0 && initialWidth <= USE_OVERFLOW_MENU_WIDTH_THRESHOLD
  }
  // Also remembers the inline height, which a mini player docking from a
  // hidden Watch view needs on phones too.
  containerResizeObserver = new ResizeObserver(resized)
  containerResizeObserver.observe(container.value)

  controls.addEventListener('uiupdated', addUICustomizations)
  controls.addEventListener('timeandseekrangeupdated', () => {
    updateAtLiveEdge()
    if (scrollMiniPlayerActive.value || scrollMiniPlayerAnimating.value || scrollMiniPlayerDragStyle.value) {
      updateMobileMiniBarProgress()
    }
  })
  configureUI(true)

  document.removeEventListener('keydown', keyboardShortcutHandler)
  document.addEventListener('keydown', keyboardShortcutHandler)
  document.addEventListener('keyup', keyboardShortcutKeyupHandler)
  document.addEventListener('keydown', handleVideoZoomModifierKey)
  document.addEventListener('keyup', handleVideoZoomModifierKey)
  // Not a template listener: it only swallows the click that shaka-player
  // would otherwise read as play/pause at the end of a pan.
  container.value?.addEventListener('click', handleVideoZoomClickCapture, true)
  container.value?.addEventListener(GAMEPAD_ACTION_EVENT, handleGamepadAction)
  // Release the hold before mobile gestures consume pointerup on window.
  window.addEventListener('pointerup', handleTemporaryPlaybackRatePointerUp, true)
  window.addEventListener('keydown', clearFullscreenDockFocusLost, { capture: true, passive: true })
  window.addEventListener('pointerdown', clearFullscreenDockFocusLost, { capture: true, passive: true })
  window.addEventListener('pointercancel', handleTemporaryPlaybackRatePointerCancel, true)
  document.addEventListener('visibilitychange', handleTemporaryPlaybackRateVisibilityChange)
  document.addEventListener('fullscreenchange', fullscreenChangeHandler)
  window.addEventListener('opentubex:android-window-focus', restoreAndroidStatusBarVisibility)
  // Use event delegation on document with capture phase to catch events before shaka-no-propagation stops them from bubbling
  document.addEventListener('click', handlePlaybackRateMenuClick, true)
  document.addEventListener('input', handlePlaybackRateSliderInput, true)
  document.addEventListener('change', handlePlaybackRateSliderInput, true)
  document.addEventListener('click', handleQualityMenuClick, true)

  // Set up IPC listener for exit fullscreen when tab becomes inactive (Electron only)
  // Only set up after UI is fully initialized
  if (process.env.IS_ELECTRON && ui && window.ftElectron?.tabs?.onExitFullscreen) {
    try {
      exitFullscreenCleanup = window.ftElectron.tabs.onExitFullscreen(exitPresentationModes, tabId)
    } catch (error) {
      console.error('Failed to set up exit fullscreen listener:', error)
    }
  }

  setupAutoPictureInPicture()

  if (container.value) {
    setupScrollMiniIntersectionObserver()
  }

  window.addEventListener('scroll', handleScrollMiniWindowScroll, { passive: true })
  window.addEventListener('resize', handleScrollMiniWindowResize)
  window.addEventListener('blur', handleTemporaryPlaybackRateFocusLoss)
  // A key released outside the window sends no keyup.
  window.addEventListener('blur', commitPendingSeek)
  window.addEventListener('blur', handleSeekBarWindowBlur)

  await (firstLoadPromise ?? performFirstLoad())
  // Whatever runs after `performFirstLoad` might be after switching to another page due to SABR backoff

  player?.addEventListener('ratechange', () => {
    const playbackRate = player.getPlaybackRate()
    if (!isTemporaryPlaybackRateActive() && !shortsNavigationSuspended.value) {
      emit('playback-rate-updated', playbackRate)
    }
    scheduleSponsorBlockSkip()
    scheduleAbRepeatBoundary()
    sleepTimer.checkChapterBoundary()
  })
})
onUnmounted(() => {
  releasePlaybackStartup()
  unbindAndroidMediaErrors?.()
  video.value?.removeEventListener('error', skipUndecodablePacket, { capture: true })
  clearSabrBackoffTimer()
  clearPreRollTimer()
  cancelSponsorBlockSkipSchedule()
  clearAbRepeatBoundarySchedule()
})

// The legacy formats that the player registers itself for iOS, and the streams
// of yt-dlp's manifests, must keep loading while the source stays open.
const loadedPlaybackSource = shallowRef(null)
retainIosMediaSources(() => [loadedPlaybackSource.value])

/**
 * @param {string} url
 * @param {number|null} startTime
 * @param {string} mimeType
 */
async function loadPlaybackSource(url, startTime, mimeType) {
  foregroundLoadAbortController?.abort()
  const loadingPlayer = player
  const mediaElement = video.value
  if (process.env.IS_CAPACITOR && !process.env.IS_IOS &&
    !props.localFilePlayback && mimeType === MANIFEST_TYPE_SABR &&
    mediaElement.autoplay && !initialAutoplayCanceled &&
    mediaElement.played.length === 0 && isActiveTab.value &&
    // A format switch that resumes playback keeps its running service.
    (pendingFormatSwitchState === null || pendingFormatSwitchState.wasPaused || pendingFormatSwitchState.awaitingAutoplay)) {
    // Android cannot start a fresh playback service from a hidden activity.
    // Metadata can finish after the app-state pause sweep, so defer this
    // initial load until foreground protection can be established, unless
    // the service still runs for the video that ended before this one.
    if (getAndroidAppActive() !== true && !tabMediaCoordinator.holdsEndedPlayback(mediaTabId)) {
      const controller = new AbortController()
      const generation = formatSwitchGeneration
      foregroundLoadAbortController = controller
      while (getAndroidAppActive() !== true) {
        const activityState = getAndroidAppActive()
        if (activityState === false && !store.getters.getContinuePlaybackWhenScreenIsLocked) break
        await waitForAndroidAppState(controller.signal, activityState)
        if (controller.signal.aborted) return
      }
      if (foregroundLoadAbortController === controller) foregroundLoadAbortController = undefined
      if (controller.signal.aborted || loadingPlayer !== player || generation !== formatSwitchGeneration) return
    }
    // Protect pending autoplay before the asynchronous SABR load: even its
    // first response can arrive after Android hides the activity.
    // A queued startup seek is a position, but has not played any media.
    if (getAndroidAppActive() === true && mediaElement.autoplay && !initialAutoplayCanceled && isActiveTab.value) {
      tabMediaCoordinator.setPlaybackState(mediaTabId, 'playing')
    } else if (!store.getters.getContinuePlaybackWhenScreenIsLocked) {
      // A player initialized while hidden missed the pause sweep. Cancel
      // autoplay without publishing a paused session that starts a service.
      initialAutoplayCanceled = true
      mediaElement.autoplay = false
      mediaElement.pause()
    }
  }
  const restoreNativeStart = () => {
    if (player !== loadingPlayer || pendingMetadataSeek !== null ||
      hasPlaybackPosition.value || mediaElement.seeking || startTime == null) return
    startPositionSeekPending = true
    mediaElement.currentTime = startTime
  }
  const prepareStartTime = () => {
    // Native playback still reports NOT_LOADED at this event.
    if (loadingPlayer.getManifestType() !== null) return
    // Native playback otherwise restores saved progress on canplay, after
    // a user may have sought. Restore it at metadata readiness instead.
    loadingPlayer.updateStartTime(null)
    mediaElement.addEventListener('loadedmetadata', restoreNativeStart, { once: true })
  }
  loadingPlayer.addEventListener('canupdatestarttime', prepareStartTime, { once: true })
  sourceStartTime = startTime
  // Diagnostic reports have no other record of which stream each load used
  console.warn(`Loading video ${props.videoId} from ${props.playbackEngine} extraction: ${props.format} (${mimeType}) at ${Math.round(startTime ?? 0)}s`)
  progressivePlayback.value = /^(?:audio|video)\//.test(mimeType ?? '')
  loadingPlayer.configure({ streaming: bufferingConfig.value })
  loadedPlaybackSource.value = url
  try {
    await loadingPlayer.load(url, startTime, mimeType)
  } finally {
    loadingPlayer.removeEventListener('canupdatestarttime', prepareStartTime)
    mediaElement.removeEventListener('loadedmetadata', restoreNativeStart)
  }
}

async function performFirstLoad(isCurrentLoad = () => true, startTime = props.startTime) {
  const generation = formatSwitchGeneration
  const isCurrentInitialLoad = () => generation === formatSwitchGeneration && isCurrentLoad()
  clearSabrBackoffTimer()
  clearPreRollTimer()
  if (process.env.SUPPORTS_LOCAL_API && sabrStream) {
    // Longer timeout for receiving larger responses
    player.configure({
      streaming: {
        retryParameters: {
          timeout: 30 * 1000 * 2,
        }
      }
    })
  } else {
    // Reset to default value
    player.configure({
      streaming: {
        retryParameters: {
          timeout: 30 * 1000,
        }
      }
    })
  }

  // Online metadata may include a preroll deadline even when playing a download.
  const initialLoadDelayMs = props.delayLoadUntilUnix - Date.now()
  if (!props.localFilePlayback && initialLoadDelayMs > 0 && (props.format === 'legacy' || props.manifestMimeType !== MANIFEST_TYPE_SABR)) {
    startPreRollTimer(initialLoadDelayMs)
    await new Promise((resolve) => setTimeout(resolve, initialLoadDelayMs))
    if (!ui || !player || !isCurrentInitialLoad()) return
    clearPreRollTimer()
  }

  if (props.format === 'dash' || props.format === 'audio') {
    try {
      await loadPlaybackSource(twitchLiveRewind.manifestSrc.value, startTime, props.manifestMimeType)
      if (!ui || !player || !isCurrentInitialLoad()) return

      if (props.format === 'dash') {
        // Let shaka-player's ABR pick the variant when auto quality is preferred.
        // Otherwise playback already started in the chosen quality, see chooseStartVariant.
        if (!preferAutoQuality.value) {
          setDashQuality(preferredVideoQuality.value, undefined, undefined, { keepActiveQuality: true })
        } else {
          selectReadableDubAudioTrack()
        }
      } else {
        let variants = player.getVariantTracks()

        if (hasMultipleAudioTracks.value) {
          variants = getDefaultAudioVariants(variants, getAutoDubLanguages())
        }

        if (variants.length > 0) {
          const highestBandwidth = Math.max(...variants
            .map(variant => variant.audioBandwidth)
            .filter(Number.isFinite))
          const selectedVariant = variants.find(variant => (
            variant.audioBandwidth === highestBandwidth
          )) ?? variants[0]

          player.selectVariantTrack(selectedVariant)
        }
      }
    } catch (error) {
      if (ui && player && isCurrentInitialLoad() && !twitchLiveAds.handleLoadError(error)) {
        handleError(error, 'loading dash/audio manifest and setting default quality in mounted')
      }
    }
  } else {
    await setLegacyQuality(startTime)
  }
}

/**
 * Adds the captions and thumbnail tracks, also restores the previously selected captions track,
 * if this was triggered by a format change and the user had the captions enabled.
 */
// Shaka can emit loaded again on the same player (format switch) while an
// earlier handleLoaded still waits for its caption tracks.
let loadGeneration = 0
// The load whose own captions were already added to the player. Before
// the first load, handleLoaded() adds the latest captions itself.
let videoCaptionsGeneration = -1

// A download can start playing before its metadata, which brings the captions.
watch(() => props.captions, async (captions, previous) => {
  if (previous.length > 0 || captions.length === 0 || !player || !hasLoaded.value || videoCaptionsGeneration !== loadGeneration || isLive.value) return
  if (process.env.SUPPORTS_LOCAL_API && props.format !== 'legacy' && props.manifestMimeType === MANIFEST_TYPE_SABR) return
  const loadedPlayer = player
  const generation = loadGeneration
  await Promise.all(captions.map(addVideoCaption))
  if (player !== loadedPlayer || !hasLoaded.value || generation !== loadGeneration) return

  // Apply the subtitle default the load had no captions for, unless a track was chosen meanwhile.
  // The late metadata can also bring the channel, so its preference is read now.
  // Later loads of this player, such as format switches, keep the viewer's choice.
  mountedWithoutCaptions = false
  const textTracks = player.getTextTracks()
  const enableSubtitles = getSavedChannelSubtitlesState() ?? store.getters.getEnableSubtitlesByDefault
  if (enableSubtitles && !textTracks.some(track => track.active)) {
    const textTrack = findMatchingTextTrack(textTracks, getCaptionToEnable()) ?? textTracks[0]
    if (textTrack) player.selectTextTrack(textTrack, false)
  }
  syncShortsCaptionsEnabled()
  emit('subtitles-state-updated', player.getTextTracks().some(track => track.active))
})

// A TV remote plays and seeks from the video, so a new video takes the focus
// that the page it was opened from had.
watch(hasLoaded, () => {
  const focused = document.activeElement
  if (store.getters.getTelevision && isActiveTab.value &&
    (!(focused instanceof HTMLElement) || focused === document.body || !isElementRendered(focused))) {
    container.value?.focus({ preventScroll: true, focusVisible: true })
  }
}, { once: true })

/** @type {WeakMap<shaka.Player, { depth: number }>} */
const tracksChangedBatches = new WeakMap()

/**
 * Coalesces the player's trackschanged events while `work` runs into one per
 * task. Shaka dispatches one for each added caption track, and each rebuilds
 * the caption, quality and audio menus, which kept videos with many captions
 * from requesting their first segments for hundreds of milliseconds.
 * @template T
 * @param {shaka.Player} target
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
async function coalesceTracksChanged(target, work) {
  let batch = tracksChangedBatches.get(target)
  if (!batch) {
    batch = { depth: 0 }
    tracksChangedBatches.set(target, batch)
    const dispatch = target.dispatchEvent
    let pending = false
    target.dispatchEvent = event => {
      if (event.type !== 'trackschanged') return dispatch.call(target, event)
      if (!pending) {
        pending = true
        setTimeout(() => {
          pending = false
          dispatch.call(target, event)
        })
      }
      return false
    }
  }
  batch.depth++
  try {
    return await work()
  } finally {
    if (--batch.depth === 0) {
      tracksChangedBatches.delete(target)
      // Uses the prototype's method again
      delete target.dispatchEvent
    }
  }
}

async function handleLoaded() {
  const loadedPlayer = player
  const generation = ++loadGeneration
  // Files loaded while this runs are already added to the player
  const reloadedLocalCaptions = localCaptions.value
  hasLoaded.value = true
  // Ideally we would set this in the `streaming` event handler, but for HLS this is only set to true after the loaded event fires.
  // The recording of an ongoing Twitch broadcast is an EVENT playlist, with a finite but growing duration
  isLive.value = player.isLive() || (props.isLive && player.isDynamic())
  restorePendingPlaybackRate()
  const mediaElement = video.value
  // Native HLS can emit canplay before Shaka finishes loading its tracks.
  // Seeks already applied in that interval must not survive to a later rebuffer.
  if (videoLayoutReady.value && player.getManifestType() === null && mediaElement.readyState >= 3) pendingMetadataSeek = null
  // Background tabs may finish loading without emitting play or pause.
  shortsPaused.value = isPausedByUser(mediaElement)
  if (process.env.IS_ELECTRON && !mediaElement.autoplay && mediaElement.paused) {
    window.ftElectron?.tabs?.setPlaybackState('paused', tabId)
  }
  if (props.format === 'legacy' && activeLegacyFormat.value?.localFile &&
    mediaElement.videoWidth > 0 && mediaElement.videoHeight > 0) {
    const format = activeLegacyFormat.value
    format.width = mediaElement.videoWidth
    format.height = mediaElement.videoHeight
    format.qualityLabel = `${format.width}×${format.height} • ${format.localFileLabel}`
    events.dispatchEvent(new CustomEvent('legacyFormatMetadataChanged'))
  }
  emit('loaded', {
    duration: mediaElement.duration,
    width: mediaElement.videoWidth,
    height: mediaElement.videoHeight
  })

  // The container's resize observer remembers the inline height once loading
  // resizes the player, without forcing a layout of the rendering page.

  // getAudioTracks() returns an empty array when no variant is active, so we can't do this in the `streaming` event
  hasMultipleAudioTracks.value = deduplicateAudioTracks(player.getAudioTracks()).size > 1

  if (process.env.SUPPORTS_LOCAL_API && props.format !== 'legacy' && props.manifestMimeType === MANIFEST_TYPE_SABR) {
    sabrManifest = player.getManifest()
  }

  // Shaka cannot add external text tracks to a live presentation. Keep any
  // captions supplied by the live manifest instead. SABR already includes
  // the thumbnails, chapters and subtitles in its manifest.
  if (!isLive.value && (!process.env.SUPPORTS_LOCAL_API || props.format === 'legacy' || props.manifestMimeType !== MANIFEST_TYPE_SABR)) {
    videoCaptionsGeneration = generation

    await coalesceTracksChanged(loadedPlayer, () => {
      const promises = props.captions.map(addVideoCaption)

      if (!isLive.value && props.storyboardSrc) {
        promises.push(
          // Only log the error, as the thumbnails are a nice to have
          // If an error occurs with them, it's not critical
          player.addThumbnailsTrack(props.storyboardSrc, 'text/vtt')
            .catch(error => logShakaError(error, 'addThumbnailsTrack', props.videoId, props.storyboardSrc))
        )
      }

      return Promise.all(promises)
    })

    // Switching videos while caption tracks were still downloading tears
    // the player down; the rejected track promises are swallowed above.
    // destroyPlayer() clears hasLoaded before its own awaits, so this also
    // catches a teardown that has not nulled the player yet.
    if (player !== loadedPlayer || !hasLoaded.value || generation !== loadGeneration) {
      return
    }
  }

  // After the video's own captions, so that a restored caption index still matches the same track
  if (!isLive.value) {
    for (const caption of reloadedLocalCaptions) {
      try {
        await addCaptionTrack(caption, loadedPlayer)
      } catch (error) {
        handleError(error, 'addTextTrackAsync', caption)
      }

      if (player !== loadedPlayer || !hasLoaded.value || generation !== loadGeneration) {
        return
      }
    }
  }

  const translation = restoreCaptionTranslation
  restoreCaptionTranslation = null
  let translationTrack = null
  if (translation !== null && restoreCaptionIndex !== null && !isLive.value) {
    try {
      // The source's captions can come with fresh URLs, such as after expired streams
      translationTrack = await addCaptionTrack(props.captionTranslations.find(caption => caption.id === translation.id) ?? translation, loadedPlayer)
    } catch (error) {
      handleError(error, 'addTextTrackAsync', translation)
    }

    if (player !== loadedPlayer || !hasLoaded.value || generation !== loadGeneration) {
      return
    }
  }

  loadChapterThumbnails()

  if (restoreCaptionIndex !== null) {
    const index = restoreCaptionIndex
    restoreCaptionIndex = null

    const textTracks = player.getTextTracks()
    // A translation that could not be added again must not fall back to the index of another track
    const textTrack = translation !== null ? translationTrack : findMatchingTextTrack(textTracks, initialCaption) ?? textTracks[index]
    initialCaption = null

    if (textTrack) {
      player.selectTextTrack(textTrack, false)
    }
  } else if (mountedWithoutCaptions && props.captions.length > 0) {
    // Captions that arrived between mounting and loading were added above,
    // but the subtitle default was decided while there were none.
    mountedWithoutCaptions = false
    const textTracks = player.getTextTracks()
    if ((getSavedChannelSubtitlesState() ?? store.getters.getEnableSubtitlesByDefault) && !textTracks.some(track => track.active)) {
      const textTrack = findMatchingTextTrack(textTracks, getCaptionToEnable()) ?? textTracks[0]
      if (textTrack) player.selectTextTrack(textTrack, false)
    }
  }
  syncShortsCaptionsEnabled()
  emit('subtitles-state-updated', player.getTextTracks().some(track => track.active))

  // Chapters that arrived while the tracks above loaded already drew markers
  refreshChapterMarkers()
  refreshAbRepeatMarkers()
  refreshTimestampNoteMarkers()

  applyPendingPresentationModes()

  if (props.resumePlaybackAfterSabrReload && !props.pauseForStreamRecovery) {
    playMedia(video.value)
  }
  if (props.resumePlaybackAfterSabrReload || suppressInitialAutoplay) {
    emit('resume-playback-after-sabr-reload-done')
  }
}

/**
 * Adds one of the video's captions to the player.
 * @param {{ url: string, label: string, language: string, mimeType: string }} caption
 */
function addVideoCaption(caption) {
  if (props.format === 'legacy') {
    const url = new URL(caption.url)

    if (url.hostname.endsWith('.youtube.com') && url.pathname === '/api/timedtext' &&
      url.searchParams.get('caps') === 'asr' && url.searchParams.get('kind') === 'asr' && url.searchParams.get('fmt') === 'vtt') {
      return (async () => {
        try {
          const response = await fetch(await getSubtitleRequestUrl(caption.url, store.getters))
          let text = await response.text()

          // position:0% for LTR text and position:100% for RTL text
          text = text.replaceAll(/ align:start position:(?:10)?0%$/gm, '')

          const url = `data:${caption.mimeType};charset=utf-8,${encodeURIComponent(text)}`

          await player.addTextTrackAsync(
            url,
            caption.language,
            'captions',
            caption.mimeType,
            undefined, // codec, only needed if the captions are inside a container (e.g. mp4)
            caption.label
          )
        } catch (error) {
          if (error instanceof shaka.util.Error) {
            handleError(error, 'addTextTrackAsync', caption)
          } else {
            console.error(error)
          }
        }
      })()
    }
  }
  return addCaptionTrack(caption)
    .catch(error => handleError(error, 'addTextTrackAsync', caption))
}

async function unloadForFormatSwitch() {
  // The previous frame disappears when Shaka unloads. Keep the normal
  // player dimensions filled with the thumbnail until the new format has
  // produced a frame of its own.
  showPoster.value = true
  video.value?.removeAttribute('poster')
  // Unloading clears the video's intrinsic dimensions, which would collapse
  // the player to the empty video's 150px default height until the new
  // source reports its own. Keep the ratio until it has loaded a frame.
  if (video.value?.videoWidth > 0 && video.value.videoHeight > 0) {
    video.value.style.aspectRatio = `${video.value.videoWidth} / ${video.value.videoHeight}`
  }

  try {
    await player.unload()
  } catch { }
}

let formatSwitchGeneration = 0
/**
 * A newer source update can supersede a format switch after it has paused
 * and unloaded the media element. Keep the user's state from before the
 * first switch so the latest generation does not mistake that pause for
 * user intent or restart from the beginning.
 * @type {{
 *   oldFormat: 'dash'|'audio'|'legacy',
 *   wasPaused: boolean,
 *   awaitingAutoplay: boolean,
 *   playbackPosition: number | null,
 *   useAutoQuality: boolean,
 *   audioBandwidth: number|undefined,
 *   label: string|undefined,
 *   language: string|undefined,
 *   previousQuality: number|undefined,
 *   dashQuality: number|undefined,
 *   dashQualityLimit: number
 * } | null}
 */
let pendingFormatSwitchState = null
/** @type {number|null} */
let restartedSourceKey = null
/** Whether the next source switch replaces a broken stream, which keeps the queued start */
let recoverySourceSwitch = false

/**
 * The last restart past packets that the decoder rejected, for further
 * failures nearby.
 * @type {import('../../helpers/player/undecodablePackets').UndecodablePacketSkip | null}
 */
let undecodablePacketSkip = null
/**
 * Where the source reloads after the decoder rejected a packet, and whether it plays.
 * @type {{ position: number, resume: boolean } | null}
 */
let undecodablePacketRestart = null
const undecodablePacketRestarts = ref(0)

/**
 * A media element can't continue after its decoder rejects a packet, such as
 * a corrupt audio frame in a Twitch VOD. Shaka's MediaSource recovery would
 * resume before it and decode it again, and the seek that resumes into the
 * emptied buffer allows its next recovery right away, so it can retry the
 * packet forever without reporting the error. Reload the source past it
 * instead, or report the error.
 * @param {Event} event
 */
function skipUndecodablePacket(event) {
  const mediaElement = video.value
  if (event.target !== mediaElement || undecodablePacketRestart !== null ||
    !isRejectedPacketError(mediaElement.error)) return
  event.stopImmediatePropagation()
  // The first load and format switches report the error, as their position
  // isn't where the packet failed
  const skip = hasLoaded.value && pendingFormatSwitchState === null
    ? getUndecodablePacketSkip(mediaElement.error, mediaElement.currentTime, undecodablePacketSkip)
    : null
  if (skip === null) {
    const { code, message } = mediaElement.error
    handleError(new shaka.util.Error(ErrorSeverity.CRITICAL, ErrorCategory.MEDIA, ErrorCode.VIDEO_ERROR, code, null, message),
      'decoder rejected a packet')
    return
  }

  undecodablePacketSkip = skip
  // The media element pauses before this event, which playerPaused only learns afterwards
  const awaitingAutoplay = mediaElement.autoplay && mediaElement.played.length === 0 && !initialAutoplayCanceled
  undecodablePacketRestart = { position: skip.position, resume: !playerPaused.value || awaitingAutoplay }
  console.warn(`Restarting playback at ${skip.position.toFixed(2)}s after ${mediaElement.error.message}`)
  undecodablePacketRestarts.value++
}

watch(
  () => [props.format, props.playbackSourceKey, twitchLiveRewind.mode.value, twitchLiveRewind.liveManifestSrc.value, undecodablePacketRestarts.value],
  /**
   * Handles changing between formats. It tries its best to backup and restore the settings:
   * - playback position
   * - paused state
   * - playback rate
   * - audio track
   * - captions track
   * - video quality
   * @param {'dash'|'audio'|'legacy'} newFormat
   * @param {'dash'|'audio'|'legacy'} oldFormat
   */
  async ([newFormat, newSourceKey], [oldFormat, oldSourceKey]) => {
    const generation = ++formatSwitchGeneration
    const packetRestart = undecodablePacketRestart
    undecodablePacketRestart = null
    // Other sources start without the damage
    if (packetRestart === null) undecodablePacketSkip = null
    // A queued copy of the same video replaced this player's source, so it
    // starts over, also after format fallbacks. Fallbacks of other queued
    // loads, such as playlist advances, keep their requested start.
    const recovery = recoverySourceSwitch
    recoverySourceSwitch = false
    if (props.autoplayRequested && newSourceKey !== oldSourceKey && !recovery) restartedSourceKey = newSourceKey
    const queuedSourceSwitch = packetRestart === null && props.autoplayRequested && newSourceKey === restartedSourceKey
    foregroundLoadAbortController?.abort()
    const isCurrentFormatSwitch = () => generation === formatSwitchGeneration
    ignoreErrors = true

    // format switch happened before the player loaded, probably because of an error
    // as there are no previous player settings to restore, we should treat it like this was the original format
    if (!hasLoaded.value && pendingFormatSwitchState === null) {
      // A source that failed to load keeps the position it was loading from
      const startTime = packetRestart?.position ??
        (queuedSourceSwitch ? 0 : sourceStartTime === undefined ? props.startTime : getCurrentTime())
      await unloadForFormatSwitch()
      if (!isCurrentFormatSwitch()) return
      ensureSabrStream()

      if (newFormat === 'audio' && props.thumbnail) {
        // A media element that has already painted video frames may keep
        // its last frame instead of showing a newly assigned poster. Reset
        // it after Shaka detaches the video source so audio-only playback
        // reliably returns to the thumbnail.
        video.value.poster = props.thumbnail
        video.value.load()
      }

      ignoreErrors = false

      player.configure(getPlayerConfig(newFormat, preferAutoQuality.value))

      await performFirstLoad(isCurrentFormatSwitch, startTime)
      return
    }

    const video_ = video.value
    const twitchSwitchStartTime = twitchLiveRewind.takeSwitchStartTime()
    const switchStartTime = packetRestart?.position ?? twitchSwitchStartTime
    if (switchStartTime !== undefined) {
      // Seeks queued before the switch use the previous source's timeline
      pendingMetadataSeek = null
      if (pendingFormatSwitchState !== null) pendingFormatSwitchState.playbackPosition = switchStartTime
    }
    if (pendingFormatSwitchState === null) {
      const activeVariant = oldFormat === 'legacy'
        ? undefined
        : player.getVariantTracks().find(track => track.active)
      const activeCaptionIndex = player.getTextTracks().findIndex(caption => caption.active)
      const activeCaption = activeCaptionIndex >= 0
        ? captionSources.get(player)?.get(player.getTextTracks()[activeCaptionIndex].id)
        : undefined

      // Queue the current speed before unloading so later user choices
      // replace it instead of being overwritten by a pre-switch snapshot.
      queuePlaybackRateRestore()
      // A new source, such as refreshed streams, can arrive before autoplay starts
      // The media element paused for the rejected packet
      const pausedByUser = packetRestart ? !packetRestart.resume : isPausedByUser(video_)
      pendingFormatSwitchState = {
        oldFormat,
        wasPaused: pausedByUser,
        // Pausing it during the switch only cancels autoplay, as the element is already paused
        awaitingAutoplay: packetRestart === null && video_.paused && !pausedByUser,
        // Twitch's live playlist and the broadcast's recording have different timelines
        playbackPosition: switchStartTime === undefined ? getCurrentTime() : switchStartTime,
        // The legacy formats don't have an ABR configuration to carry over,
        // so fall back to the user's preference when switching away from them.
        useAutoQuality: oldFormat === 'legacy'
          ? preferAutoQuality.value
          : player.getConfiguration().abr.enabled,
        audioBandwidth: typeof activeVariant?.audioBandwidth === 'number'
          ? activeVariant.audioBandwidth
          : undefined,
        label: activeVariant?.label || undefined,
        language: activeVariant?.language || undefined,
        previousQuality: oldFormat === 'dash' && activeVariant
          ? (activeVariant.height > activeVariant.width ? activeVariant.width : activeVariant.height)
          : undefined,
        dashQuality: oldFormat === 'dash' && activeVariant
          ? getDashQualityFromDimensions(activeVariant.width, activeVariant.height) ?? undefined
          : undefined,
        dashQualityLimit: preferredVideoQuality.value
      }

      if (!pendingFormatSwitchState.wasPaused) {
        video_.pause()
      }

      restoreCaptionTranslation = activeCaption && !props.captions.some(caption => caption.id === activeCaption.id) &&
        props.captionTranslations.some(caption => caption.id === activeCaption.id)
        ? activeCaption
        : null
      if (activeCaptionIndex >= 0) {
        restoreCaptionIndex = activeCaptionIndex

        // hide captions before switching as shaka/the browser doesn't clean up the displayed captions
        // when switching away from the legacy formats
        player.selectTextTrack(null, false)
      } else {
        restoreCaptionIndex = null
      }

      // Shaka clears its manifest before unload() finishes. A timeupdate can
      // still arrive from the media element in that window, so stop handlers
      // from querying player state as soon as the format switch begins.
      hasLoaded.value = false
      hasPlaybackPosition.value = false
    }

    // Start the queued item instead of restoring the previous source's end.
    if (queuedSourceSwitch) {
      pendingFormatSwitchState.wasPaused = false
      pendingFormatSwitchState.playbackPosition = 0
    }

    const switchState = pendingFormatSwitchState
    const {
      oldFormat: sourceFormat,
      playbackPosition,
      useAutoQuality,
      audioBandwidth,
      label,
      language,
      previousQuality,
      dashQuality,
      dashQualityLimit
    } = pendingFormatSwitchState
    // Where the switch resumes, while the media element has no position
    sourceStartTime = playbackPosition

    if (newFormat === 'audio' || newFormat === 'dash') {
      let dimension

      if (sourceFormat === 'legacy' && newFormat === 'dash') {
        if (!useAutoQuality) {
          // Use the preferred quality instead of the active legacy format's dimensions, as the
          // legacy formats top out at 360p and the user may never have chosen that themselves
          dimension = preferredVideoQuality.value
        }
      }

      if (sourceFormat === 'audio' && newFormat === 'dash' && !useAutoQuality) {
        dimension = preferredVideoQuality.value
      }

      // A new source for the same format, such as refreshed streams
      if (sourceFormat === 'dash' && newFormat === 'dash' && !useAutoQuality) {
        dimension = dashQuality
      }

      await unloadForFormatSwitch()
      if (!isCurrentFormatSwitch()) return
      ensureSabrStream()

      if (newFormat === 'audio' && props.thumbnail) {
        video_.poster = props.thumbnail
        video_.load()
      }

      ignoreErrors = false

      player.configure(getPlayerConfig(newFormat, useAutoQuality))

      try {
        await loadPlaybackSource(twitchLiveRewind.manifestSrc.value, playbackPosition, props.manifestMimeType)
        if (!isCurrentFormatSwitch()) return

        if (useAutoQuality) {
          if (label) {
            const audioTracks = deduplicateAudioTracks(player.getAudioTracks()).values()

            for (const track of audioTracks) {
              if (label === track.label) {
                player.selectAudioTrack(track)
                break
              }
            }
          } else {
            selectReadableDubAudioTrack()
          }
        } else {
          if (dimension) {
            // A network change while the source loaded skipped applying its quality limit
            setDashQuality(dashQualityLimit === preferredVideoQuality.value ? dimension : preferredVideoQuality.value, audioBandwidth, label, { language })
          } else {
            let variants = player.getVariantTracks()

            if (label) {
              variants = variants.filter(variant => variant.label === label)
            } else if (variants.length > 1) {
              variants = getDefaultAudioVariants(variants, getAutoDubLanguages())
            }

            let chosenVariant

            if (typeof audioBandwidth === 'number') {
              chosenVariant = findMostSimilarAudioBandwidth(variants, audioBandwidth)
            } else {
              chosenVariant = variants.reduce((previous, current) => {
                return previous === null || current.bandwidth > previous.bandwidth ? current : previous
              }, null)
            }

            if (chosenVariant) {
              player.selectVariantTrack(chosenVariant)
            }
          }
        }
      } catch (error) {
        // The reload of the replaced playlist reuses the state from before the switch
        if (!isCurrentFormatSwitch() || twitchLiveAds.handleLoadError(error)) return
        activeLegacyFormat.value = null
        // Nothing loaded, so the next switch, such as the fallback for this
        // error, restores the paused state and position from before this one.
        handleError(error, 'loading dash/audio manifest for format switch', `${sourceFormat} -> ${newFormat}`)
        return
      }
      activeLegacyFormat.value = null
    } else {
      await unloadForFormatSwitch()
      if (!isCurrentFormatSwitch()) return

      ignoreErrors = false

      await setLegacyQuality(playbackPosition, previousQuality)
      // The autoplay attribute starts the new source, so a paused video is
      // only paused again once it has loaded.
      await legacyFormatSelection
      if (!isCurrentFormatSwitch()) return
    }

    pendingFormatSwitchState = null
    // A pause during the switch updates its state.
    if (formatSwitchEndsPaused(switchState)) {
      video_.pause()
    } else {
      playMedia(video_)
    }
  }
)

// #endregion setup

// Stream-failure recovery pauses in place so the notice can be read and
// reported before playback continues.
watch(() => props.streamRecoveryNotice, notice => {
  if (notice !== null && props.pauseForStreamRecovery) {
    pauseWhenMuted.cancelResume()
    video.value?.pause()
  }
})

function dismissStreamRecoveryNotice() {
  emit('stream-recovery-notice-dismiss')
}

function copyStreamRecoveryNotice() {
  copyToClipboard(props.streamRecoveryNotice, {
    messageOnSuccess: t('Video.Player.Stream Recovery.Error Copied')
  })
}

// #region tear down

onBeforeUnmount(() => {
  sponsorBlockRequestGeneration++
  screenWakeBinding?.destroy()
  screenWakeBinding = null
  androidFullscreenCleanup?.()
  androidFullscreenCleanup = null
  macFullscreenCleanup?.()
  macFullscreenCleanup = null
  iosFullscreenCleanup?.()
  iosFullscreenCleanup = null
  iosCaptionsCleanup?.()
  iosCaptionsCleanup = null
  captionCueLayoutCleanup?.()
  captionCueLayoutCleanup = null
  nativeCaptionTiming?.release()
  nativeCaptionTiming = null
  captionTextDisplayer = null
  player?.removeEventListener('loaded', applyCaptionTiming)
  clearTimeout(paidPromotionTimer)
  disableTwitchTsVideoGap?.()
  cancelPendingVolumeUserSet()
  fullWindowAnimation?.cancel()
  hasLoaded.value = false
  hasPlaybackPosition.value = false
  pendingMetadataSeek = null
  seekBarMouseDown = false
  resumeAutoplayAfterSeek = false
  initialAutoplayCanceled = false
  if (!shortsNavigationSuspended.value) {
    closeFullscreenMetadata()
    closeFullscreenTranscript()
    closeFullscreenSponsorBlock()
    closeFullscreenLiveChat()
    closeFullscreenComments()
    closeFullscreenPlaylist()
    closeFullscreenQueue()
    closeFullscreenRecommendations()
    if (document.body.dataset.playerFullWindowOwner === mediaTabId) {
      delete document.body.dataset.playerFullWindowOwner
      document.body.classList.remove('playerFullWindow')
      document.documentElement.classList.remove('appPlayerFullWindow')
    }
  }

  document.removeEventListener('keydown', keyboardShortcutHandler)
  document.removeEventListener('pointerdown', trackNavigationKeysOwner, true)
  document.removeEventListener('focusin', trackNavigationKeysOwner, true)
  document.removeEventListener('mousemove', handleSeekBarMouseChange)
  document.removeEventListener('mouseup', handleSeekBarMouseChange)
  document.removeEventListener('keyup', keyboardShortcutKeyupHandler)
  document.removeEventListener('keydown', handleVideoZoomModifierKey)
  document.removeEventListener('keyup', handleVideoZoomModifierKey)
  container.value?.removeEventListener('click', handleVideoZoomClickCapture, true)
  container.value?.removeEventListener(GAMEPAD_ACTION_EVENT, handleGamepadAction)
  window.removeEventListener('pointerup', handleTemporaryPlaybackRatePointerUp, true)
  window.removeEventListener('keydown', clearFullscreenDockFocusLost, true)
  window.removeEventListener('pointerdown', clearFullscreenDockFocusLost, true)
  window.removeEventListener('pointercancel', handleTemporaryPlaybackRatePointerCancel, true)
  document.removeEventListener('visibilitychange', handleTemporaryPlaybackRateVisibilityChange)
  document.removeEventListener('fullscreenchange', fullscreenChangeHandler)
  window.removeEventListener('opentubex:android-window-focus', restoreAndroidStatusBarVisibility)
  document.removeEventListener('click', handlePlaybackRateMenuClick, true)
  document.removeEventListener('input', handlePlaybackRateSliderInput, true)
  document.removeEventListener('change', handlePlaybackRateSliderInput, true)
  document.removeEventListener('click', handleQualityMenuClick, true)
  window.removeEventListener('blur', handleTemporaryPlaybackRateFocusLoss)
  window.removeEventListener('blur', commitPendingSeek)
  window.removeEventListener('blur', handleSeekBarWindowBlur)
  player?.removeEventListener('textchanged', handleTextTrackChanged)

  cancelTemporaryPlaybackRateHolds()

  // Clean up IPC listener for exit fullscreen
  if (exitFullscreenCleanup) {
    exitFullscreenCleanup()
    exitFullscreenCleanup = null
  }

  teardownAutoPictureInPicture()
  teardownScrollMiniPlayer()

  if (containerResizeObserver) {
    containerResizeObserver.disconnect()
    containerResizeObserver = null
  }

  if (overflowMenuResizeObserver) {
    overflowMenuResizeObserver.disconnect()
    overflowMenuResizeObserver = null
  }

  if (overflowMenuMutationObserver) {
    overflowMenuMutationObserver.disconnect()
    overflowMenuMutationObserver = null
  }

  if (overflowMenuTitleFrame !== null) {
    cancelAnimationFrame(overflowMenuTitleFrame)
    overflowMenuTitleFrame = null
  }

  cleanupPhoneOptionsMenu?.()
  cleanupPhoneOptionsMenu = null
  cleanupSubmenuScrolling?.()
  cleanupSubmenuScrolling = null
  cleanupControlStates?.()
  cleanupControlStates = null
  if (overflowMenuElement) {
    removeOverlayScrollbars(overflowMenuElement)
    overflowMenuElement = null
  }
  if (shortsContextMenuElement) {
    removeOverlayScrollbars(shortsContextMenuElement)
    shortsContextMenuElement = null
  }

  destroyAdaptiveControlPanelLayout()

  if (fullscreenControlsVisibilityObserver) {
    fullscreenControlsVisibilityObserver.disconnect()
    fullscreenControlsVisibilityObserver = null
  }

  const controls = ui?.getControls()
  controls?.removeEventListener('timeandseekrangeupdated', updateMobileMiniBarProgress)
  controls?.removeEventListener('submenuopen', handleSubMenuOpen)
  controls?.removeEventListener('submenuclose', handleSubMenuClose)

  if (!androidStatusBarVisible) {
    androidStatusBarVisible = true
    setAndroidStatusBarVisible(true).catch(() => {})
  }
  if (androidTransientSystemBars) {
    androidTransientSystemBars = false
    setAndroidTransientSystemBars(false).catch(() => {})
  }
  if (androidNavigationBarHiddenForFullscreen) {
    androidNavigationBarHiddenForFullscreen = false
    setAndroidNavigationBarVisible(true).catch(() => {})
  }

  if (videoResizeObserver) {
    videoResizeObserver.disconnect()
  }

  cleanUpCustomPlayerControls()

  if (!shortsNavigationSuspended.value) {
    tabMediaCoordinator.setMiniPlayer(mediaTabId, false)
    tabMediaCoordinator.setActionHandlers(mediaTabId, mediaSessionSource, {})
    tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')

    // Clear tab playback state indicator when the active player is destroyed.
    if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
      window.ftElectron.tabs.setPlaybackState('none', tabId)
    }
  }

  skippedSponsorBlockSegments.value.forEach(segment => clearTimeout(segment.timeoutId))
  promptSponsorBlockSegments.value = []
  stopSponsorBlockToastTimer()
  clearSponsorBlockNotFoundRefetchTimeout()
  sponsorBlockMuteController.reset()

  window.removeEventListener('online', onlineHandler)
  window.removeEventListener('offline', offlineHandler)
  if (ui || player) {
    destroyPlayer().catch(error => {
      console.warn('Could not release an evicted Short player', error)
    })
  }
})

// #endregion tear down

// #region functions used by the watch page

let resumeShortsAfterActivation = false

function suspendForShortsNavigation() {
  if (!props.shortsPlayer || shortsNavigationSuspended.value || !video.value) return
  resumeShortsAfterActivation = !video.value.paused
  pauseWhenMuted.cancelResume()
  video.value.pause()
  shortsNavigationSuspended.value = true
  sleepTimer.pauseCountdown()
  cancelSponsorBlockSkipSchedule()
  clearAbRepeatBoundarySchedule()
  tabMediaCoordinator.setActionHandlers(mediaTabId, mediaSessionSource, {})
  tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')
  // The pause above is ignored while suspended, so clear the tab's playing
  // indicator before the next Short reports its own state.
  if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
    window.ftElectron.tabs.setPlaybackState('none', tabId)
  }
}

/**
 * The frame the video shows, which previews a retained Short while a swipe
 * brings it back, as its player shows that frame again.
 * @returns {Promise<Blob | null>} null when the video shows no frame of its own
 */
async function captureShortsFrame() {
  const element = video.value
  // A zoomed video shows only part of its frame
  if (!element || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || element.videoWidth === 0 ||
    videoHidden.value || audioPlayerMode.value || useVrMode.value || videoZoom.value !== DEFAULT_VIDEO_ZOOM) return null
  // The preview fills the player, so more pixels than it shows are wasted
  const scale = Math.min(1, (container.value?.clientHeight ?? 0) * window.devicePixelRatio / element.videoHeight) || 1
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(element.videoWidth * scale)
  canvas.height = Math.round(element.videoHeight * scale)
  const context = canvas.getContext('2d')
  if (!context) return null
  // The preview shows the frame as the mirrored video does
  if (mirrorVideo.value) context.setTransform(-1, 0, 0, 1, canvas.width, 0)
  context.drawImage(element, 0, 0, canvas.width, canvas.height)
  try {
    return await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
  } catch {
    // Progressive media from another origin taints the canvas
    return null
  }
}

/**
 * Replays a stream error when this retained Short is presented again,
 * after the watch page stopped waiting to recover it.
 * @param {shaka.util.Error} error
 */
function deferErrorUntilActivated(error) {
  ignoreErrors = false
  suspendedShortsError = { error, context: 'shaka error handler', details: undefined, resumePlayback: true }
}

onDeactivated(suspendForShortsNavigation)
onActivated(() => {
  if (!shortsNavigationSuspended.value) return
  shortsNavigationSuspended.value = false
  const resume = resumeShortsAfterActivation
  resumeShortsAfterActivation = false
  if (musicMode.value) {
    setCurrentTime(0)
    applyMusicModePlaybackRate()
  }
  registerMediaSessionHandlers()
  if (suspendedShortsSabrReload) {
    const reloadContext = suspendedShortsSabrReload
    suspendedShortsSabrReload = null
    // An error from the aborted transport is part of this same recovery.
    suspendedShortsError = null
    emit('player-reload-requested', { ...getSabrReloadState(), ...reloadContext, wasPlaying: resume })
    return
  }
  // Fullscreen may have ended while suspended, so restore the bars and docks first.
  fullscreenChangeHandler()
  if (suspendedShortsError) {
    const { error, context, details, resumePlayback } = suspendedShortsError
    suspendedShortsError = null
    handleError(error, context, details)
    // The retried stream plays once its server answers
    if (resumePlayback && resume && isTabPresented?.value !== false) {
      video.value?.play().catch(error => {
        console.warn('Could not resume retained Short', error)
      })
    }
    return
  }
  emit('loaded', {
    duration: video.value.duration,
    width: video.value.videoWidth,
    height: video.value.videoHeight
  })
  // A Short that played to its end starts over, like one whose player was unloaded.
  const restart = playbackEnded.value
  if (restart) setCurrentTime(0)
  handleTimeupdate()
  // This only restores the paused interface, so keep the viewer's own pause state.
  const pausedAt = rewindOnResumePausedAt
  handlePause()
  rewindOnResumePausedAt = pausedAt
  if ((resume || restart) && isTabPresented?.value !== false) {
    video.value?.play().catch(error => {
      console.warn('Could not resume retained Short', error)
    })
  }
})

function isPaused() {
  return video.value.paused
}

/** Includes iOS Picture-in-Picture, which also counts while WebKit is starting it. */
function isInPictureInPicture() {
  return pictureInPictureActive.value || video.value?.webkitPresentationMode === 'picture-in-picture' ||
    isEnteringIosPictureInPicture(video.value)
}

function pause() {
  initialAutoplayCanceled = true
  setFormatSwitchPaused(true)
  // Pause When Muted pauses through here too, and only then takes over resuming.
  pauseWhenMuted.cancelResume()
  const videoElement = video.value
  if (!videoElement) return
  const wasPaused = videoElement.paused
  if (wasPaused) videoElement.autoplay = false
  videoElement.pause()
  // Pending autoplay has no play event yet, so pause() emits no pause event.
  if (wasPaused) handlePause()
}

/**
 * Records a play or pause request while a format switch or a legacy quality
 * selection loads, as they otherwise restore the state from before they started.
 * @param {boolean} paused
 */
function setFormatSwitchPaused(paused) {
  if (selectionPlaybackState !== null) selectionPlaybackState.wasPaused = paused
  if (pendingFormatSwitchState === null) return
  pendingFormatSwitchState.wasPaused = paused
  if (!paused) pendingFormatSwitchState.awaitingAutoplay = false
}

/** @param {NonNullable<typeof pendingFormatSwitchState>} switchState */
function formatSwitchEndsPaused(switchState) {
  return switchState.wasPaused || (switchState.awaitingAutoplay && initialAutoplayCanceled) || props.pauseForStreamRecovery
}

/**
 * Whether the video plays or is about to, as format switches and legacy
 * quality selections pause the element while they load.
 */
function isPlaybackIntended() {
  if (pendingFormatSwitchState !== null) return !formatSwitchEndsPaused(pendingFormatSwitchState)
  if (selectionPlaybackState !== null) return !selectionPlaybackState.wasPaused
  return !!video.value && !isPausedByUser(video.value) && !video.value.ended
}

function play() {
  setFormatSwitchPaused(false)
  return video.value.play()
}

/**
 * The media element reports 0 until a source has loaded media, which a stream
 * that fails right away never does, so it keeps the position it was loading from.
 */
function getCurrentTime() {
  if (!hasPlaybackPosition.value) return sourceStartTime ?? video.value.currentTime
  return hasLostMediaPosition(video.value) ? lastMediaPosition : video.value.currentTime
}

/**
 * Where the latest source load starts, such as a reload after an error, for
 * failures before it has a playback position.
 * @returns {number | null}
 */
function getLoadStartTime() {
  return sourceStartTime ?? null
}

/** Includes an end position that Shaka's duration backoff keeps short of `ended`. */
function hasEnded() {
  return playbackEnded.value
}

/** Whether playback starts over instead of ending, by looping or A-B repeat. */
function isRepeating() {
  return Boolean(video.value?.loop || abRepeatEnabled.value)
}

/**
 * @param {number} time
 * @param {boolean} [recordSeekHistory] Whether this is the viewer's own seek, so leaving the current position adds to the seek history
 */
function setCurrentTime(time, recordSeekHistory = false) {
  if (!seekingIsPossible.value) return
  endSeekTarget = null
  pendingSeek.value = null
  accumulatedSeekSeconds = 0
  rememberSeekPosition(time, recordSeekHistory)
  video.value.currentTime = time
}

function getActiveCaption() {
  const active = player?.getTextTracks().find(track => track.active)
  if (!active) return null
  return captionSources.get(player)?.get(active.id) ??
    props.captions.find(caption => findMatchingTextTrack([active], caption)) ?? null
}

/**
 * Call before a user's seek to `time` is applied.
 * @param {number} time
 * @param {boolean} [recordSeekHistory] Whether this is the viewer's own seek, so leaving the current position adds to the seek history
 */
function rememberSeekPosition(time, recordSeekHistory = false) {
  if (recordSeekHistory) {
    noteSeekHistoryJump(time)
    // Unlike automatic seeks, such as to the start position or past SponsorBlock segments
    emit('viewer-seek', time)
  }
  // Playback should resume from the chosen position, even when it starts
  // before the seeking event arrives.
  rewindOnResumePausedAt = null
  // Explicit seeks supersede earlier end intent, even at its backoff position.
  endSeekTarget = null
  // Shaka temporarily pauses while scrubbing. Retain a requested end only
  // after it has restored the original playback state, including seek retries.
  if (player && video.value.paused && !props.shortsPlayer && !isLive.value && !video.value.loop &&
      !ui?.getControls().isSeeking() && !(abRepeatEnabled.value && hasValidAbRepeatRange())) {
    const { start, end } = player.seekRange()
    if (Number.isFinite(end) && end > start && time >= end) endSeekTarget = end
  }
  hasPlaybackPosition.value = true
  // Once the first canplay has passed, a lower readyState only means seeking
  // or rebuffering. Queuing then would replay the target after canplay.
  if (pendingMetadataSeek !== null || !hasLoaded.value || !videoLayoutReady.value) pendingMetadataSeek = time
}

/** @returns {string | null} the SABR server URL, which redirects can change */
function getSabrUrl() {
  return sabrStream?.getUrl() ?? null
}

function getSabrReloadState() {
  // A failed initial load has not emitted playing yet. Preserve its pending
  // autoplay through recovery unless the user canceled it.
  const pendingAutoplay = video.value?.autoplay === true &&
    video.value.played.length === 0 && !initialAutoplayCanceled
  const captionIndex = player?.getTextTracks().findIndex(caption => caption.active) ?? -1

  return {
    wasPlaying: !video.value?.paused || pendingAutoplay,
    captionIndex: captionIndex >= 0 ? captionIndex : null,
    captionTimingOffset,
    localCaptions: localCaptions.value,
    playbackRate: getCurrentPlaybackRate(),
    // The preferred quality, which the reloaded player limits again on metered networks.
    // Auto stays auto, as its fallback quality would become a fixed one.
    videoQuality: preferredVideoQuality.value < unlimitedVideoQuality.value && props.currentVideoQuality !== 'auto'
      ? `${unlimitedVideoQuality.value}`
      : getActiveVariantQuality(),
    meteredQualityLimitOverridden: meteredQualityLimitOverridden.value,
    meteredConnection: getMeteredConnection(),
    loopEnabled: video.value?.loop === true,
    abRepeat: {
      start: abRepeatStart.value,
      end: abRepeatEnd.value,
      enabled: abRepeatEnabled.value
    },
    repeatStats: repeatStatsTracker?.getState() ?? null
  }
}

/** Marks the next source switch as stream recovery, not as a queued copy of the video starting over */
function prepareRecoverySourceSwitch() {
  recoverySourceSwitch = true
}

function retryStreaming() {
  if (!player) return false
  ignoreErrors = false
  segmentTimeoutsStartedAt = null
  return player.retryStreaming()
}

let playerDestruction = null

/**
 * Vue's lifecycle hooks are synchonous, so if we destroy the player in {@linkcode onBeforeUnmount},
 * it won't be finished in time, as the player destruction is asynchronous.
 * To workaround that we destroy the player first and wait for it to finish before we unmount this component.
 *
 * @returns {Promise<{
 *   startNextVideoInFullscreen: boolean,
 *   startNextVideoInFullwindow: boolean,
 *   startNextVideoInPip: boolean,
 *   autoPictureInPictureState: object | null,
 *   dockedPanels: import('./opentubex/dockedPanels').DockedPanel[]
 * }>}
 */
function destroyPlayer(options = {}) {
  // Watch cleanup and unmount can overlap. Share the teardown and its saved
  // UI state so no caller touches Shaka's proxy after its sender is released.
  playerDestruction ??= destroyPlayerRuntime(options)
  return playerDestruction
}

async function destroyPlayerRuntime({ preservePoster = true } = {}) {
  foregroundLoadAbortController?.abort()
  clearSabrBackoffTimer()
  repeatStatsTracker?.destroy()
  repeatStatsLoopObserver?.disconnect()
  screenWakeBinding?.destroy()
  screenWakeBinding = null
  androidFullscreenCleanup?.()
  androidFullscreenCleanup = null
  macFullscreenCleanup?.()
  macFullscreenCleanup = null
  iosFullscreenCleanup?.()
  iosFullscreenCleanup = null
  iosCaptionsCleanup?.()
  iosCaptionsCleanup = null
  captionCueLayoutCleanup?.()
  captionCueLayoutCleanup = null
  nativeCaptionTiming?.release()
  nativeCaptionTiming = null
  captionTextDisplayer = null
  player?.removeEventListener('loaded', applyCaptionTiming)
  ignoreErrors = true
  cancelPendingVolumeUserSet()
  cancelSponsorBlockSkipSchedule()
  // Shaka may wait for active requests while destroying the player.
  if (process.env.SUPPORTS_LOCAL_API && sabrStream) {
    sabrStream.cleanup()
    sabrAbortController?.abort()
  }
  // The media element can emit one final timeupdate while Shaka is being
  // destroyed, after its internal manifest has already been cleared.
  hasLoaded.value = false
  hasPlaybackPosition.value = false

  // Shaka clears the video's intrinsic dimensions before this component
  // unmounts. Keep its ratio so the player doesn't briefly collapse to the
  // empty video's 150px default height.
  if (video.value?.videoWidth > 0 && video.value.videoHeight > 0) {
    video.value.style.aspectRatio = `${video.value.videoWidth} / ${video.value.videoHeight}`
  }
  const remotePlayback = video.value?.remote
  // Recovery shows the poster again. A player that makes way for another
  // video unmounts right after, so it skips that render.
  if (preservePoster) {
    showPoster.value = true
    await nextTick()
  }

  let uiState = {
    startNextVideoInFullscreen: false,
    startNextVideoInFullwindow: false,
    startNextVideoInPip: false,
    autoPictureInPictureState: null,
    dockedPanels: []
  }

  if (ui) {
    if (ui.getControls()) {
      // save the state of player settings to reinitialize them upon next creation
      const controls = ui.getControls()
      const isCurrentPlayerInPip = document.pictureInPictureElement === video.value
      uiState = {
        startNextVideoInFullscreen: controls.isFullScreenEnabled(),
        startNextVideoInFullwindow: fullWindowEnabled.value,
        startNextVideoInPip: isCurrentPlayerInPip,
        autoPictureInPictureState: isCurrentPlayerInPip
          ? getAutoPictureInPictureState()
          : null,
        // The transcript and SponsorBlock panels stay closed for the next video.
        dockedPanels: DOCKED_PANEL_RESTORE_ORDER.filter(panel =>
          panel !== 'transcript' && panel !== 'sponsorBlock' && dockedPanels[panel].shown.value)
      }
    }

    // destroying the ui also destroys the player. Release it first, as its
    // controls lose their container before the destruction finishes.
    const destroyingUi = ui
    ui = null
    await destroyingUi.destroy()
    player = null
  } else if (player) {
    await player.destroy()
    player = null
  }

  // Concurrent Shaka UI updates can lose availability-watch IDs. Cancel
  // every watch on this retired video so RemotePlayback releases its DOM
  // without holding up the next video's mount.
  remotePlayback?.cancelWatchAvailability().catch(() => {})

  // shaka-player doesn't clear these itself, which prevents shaka.ui.Overlay from being garbage collected
  // Should really be fixed in shaka-player but it's easier just to do it ourselves
  if (container.value) {
    container.value.ui = null
  }

  if (video.value) {
    video.value.ui = null
  }

  return uiState
}

defineExpose({
  isFullscreen,
  stopAutoplay,
  hasLoaded,
  hasPlaybackPosition,
  scrollMiniPlayerActive,
  presentedOutsideTab,
  getMiniPlayerHandoffHeight,
  exitPresentationModes,

  isPaused,
  isPlaybackIntended,
  isInPictureInPicture,
  play,
  pause,
  suspendForShortsNavigation,
  captureShortsFrame,
  getCurrentTime,
  getLoadStartTime,
  hasEnded,
  isRepeating,
  getCurrentPlaybackRate,
  setCurrentTime,
  getSabrReloadState,
  getSabrUrl,
  deferErrorUntilActivated,
  getActiveCaption,
  retryStreaming,
  prepareRecoverySourceSwitch,
  setFullscreenMetadata,
  closeFullscreenMetadata,
  reopenClosingDockPanel,
  setFullscreenTranscript,
  closeFullscreenTranscript,
  dismissFullscreenTranscript,
  setFullscreenSponsorBlock,
  closeFullscreenSponsorBlock,
  closeFullscreenComments,
  closeFullscreenLiveChat,
  closeFullscreenPlaylist,
  setFullscreenQueue,
  closeFullscreenQueue,
  setFullscreenRecommendations,
  closeFullscreenRecommendations,
  closeChaptersOverlay,
  toggleSponsorBlockInfo,
  closeSponsorBlockInfo,
  refreshSponsorBlockInfo,
  skipSponsorBlockInfoSegment,
  voteOnSponsorBlockInfoSegment,
  changeSponsorBlockInfoSegmentCategory,
  copyAndDownvoteSponsorBlockInfoSegment,
  copyChapterTimestamp,
  toggleChapterLoop,
  destroyPlayer
})

// #endregion functions used by the watch page

const showValueChangePopup = ref(false)
const valueChangeMessage = ref('')
const valueChangeIcons = ref([])
const invertValueChangeContentOrder = ref(false)
/** @type {import('vue').Ref<number | null>} */
const valueChangeLevel = ref(null)
let valueChangeTimeout = null
let accumulatedSeekSeconds = 0
// The playback position where the accumulated seek started.
let accumulatedSeekOrigin = 0

// Gestures with live feedback take over the OSD while they run.
const valueChangeOsd = computed(() => {
  if (videoZoomPinching.value) {
    return { icons: ['magnifying-glass'], text: videoZoomPinchText.value, level: null, invertContentOrder: false }
  }
  if (showTemporaryPlaybackRateIndicator.value) {
    return { icons: ['forward'], text: temporaryPlaybackRateIndicatorMessage.value, level: null, invertContentOrder: true }
  }
  return {
    icons: valueChangeIcons.value,
    text: valueChangeMessage.value,
    level: valueChangeLevel.value,
    invertContentOrder: invertValueChangeContentOrder.value,
  }
})

// Pop the badge when its icon changes, not on every value of a drag or pinch.
const valueChangeIconsKey = computed(() => {
  return valueChangeOsd.value.icons.map(icon => typeof icon === 'string' ? icon : icon.path).join(' ')
})

function setShowUiOnPaused(value) {
  const config = ui?.getControls().getConfig()
  if (config) config.showUIOnPaused = value
}

function showOverlayControls() {
  // Fullscreen can end after a playback-engine fallback released the UI.
  const controls = ui?.getControls()
  if (!controls) return
  showAllControls()
  controls.showUI()
  // showUI() acts like a pointer move, which ends Shaka's keyboard navigation.
  // A gamepad seek from the seek bar shows its result this way, while the
  // focus stays in the controls, see keepControlsShownForNavigation().
  if (controlsKeptForNavigation) {
    controls.getControlsContainer().classList.add('shaka-keyboard-navigation')
  }
}

/**
 * Shows a popup with a message and an icon on top of the video player.
 * @param {string} message - The message to display.
 * @param {ValueChangeIcon | ValueChangeIcon[]} icons - The icons to display.
 * @param {object} [options]
 * @param {boolean} [options.invertContentOrder] - Whether to invert the order of the icon and message.
 * @param {number} [options.seekSeconds] - Accumulated seek offset, reset by other messages.
 * @param {boolean} [options.revealControls] - Whether to also show the player controls.
 * @param {number | null} [options.level] - Fraction from 0 to 1 shown as a level indicator, e.g. for the volume.
 */
function showValueChange(message, icons = [], { invertContentOrder = false, seekSeconds = 0, revealControls = true, level = null } = {}) {
  accumulatedSeekSeconds = seekSeconds
  valueChangeMessage.value = message
  valueChangeIcons.value = Array.isArray(icons) ? icons : [icons]
  valueChangeLevel.value = level === null ? null : Math.min(Math.max(level, 0), 1)
  showValueChangePopup.value = true
  invertValueChangeContentOrder.value = invertContentOrder

  if (valueChangeTimeout) {
    clearTimeout(valueChangeTimeout)
  }

  valueChangeTimeout = setTimeout(() => {
    showValueChangePopup.value = false
    accumulatedSeekSeconds = 0
  }, 2000)

  if (revealControls) showOverlayControls()
}

const fullscreenDockHeaderSelector = FULLSCREEN_DOCK_HEADER_SELECTOR
const replayIcon = shaka.ui.Enums.MaterialDesignSVGIcons.REPLAY
const closedCaptionsOutlinedIcon = CLOSED_CAPTIONS_OUTLINED
const closedCaptionsFilledIcon = shaka.ui.Enums.MaterialDesignSVGIcons.CLOSED_CAPTIONS
const voiceOverTranslationState = voiceOverTranslation.state
</script>

<script>
// State shared by every player and one-time Shaka setup. Unlike <script setup>,
// this runs once per module rather than once per player instance.

// Shaka's UI element registries (Controls/OverflowMenu/ContextMenu) are
// Restore a surviving player's factories when a tab releases its controls.
// The process-global registries must not retain factories from disposed players.
const liveCustomControlPlayers = new Set()
let configuringCustomPlayerControls = false

/**
 * Shaka's own controls that the player replaces, restored once no player needs
 * the replacements, as Shaka's default layout includes them.
 * @type {Map<string, shaka.extern.IUIElement.Factory>}
 */
const defaultShakaElementFactories = new Map([
  ['captions', { create: (rootElement, controls) => new shaka.ui.TextSelection(rootElement, controls) }],
  ['captions-size', { create: (rootElement, controls) => new shaka.ui.TextSize(rootElement, controls) }],
  ['captions-background-opacity', { create: (rootElement, controls) => new shaka.ui.TextBackgroundOpacity(rootElement, controls) }],
  ['captions-style-reset', { create: (rootElement, controls) => new shaka.ui.TextStyleResetButton(rootElement, controls) }],
  ['quality', { create: (rootElement, controls) => new shaka.ui.ResolutionSelection(rootElement, controls) }],
])

// Shaka keeps the window.fetch it finds when it loads, which is the network
// recovery wrapper because Shaka loads with the Watch view. That wrapper's
// per-origin queue would hold manifests and segments behind unrelated failed
// requests. Shaka retries, times out and resumes after reconnecting itself.
const fetchPlugin = (...args) => withoutNetworkRecovery(() => shaka.net.HttpFetchPlugin.parse(...args))
const baseHttpsPlugin = process.env.IS_IOS
  ? createIOSMediaTransport(shaka, registerPluginOnce('SabrHttp'), fetchPlugin)
  : fetchPlugin
const { PluginPriority } = shaka.net.NetworkingEngine
shaka.net.NetworkingEngine.registerScheme('http', fetchPlugin, PluginPriority.APPLICATION, true)
shaka.net.NetworkingEngine.registerScheme('https',
  createCachedMediaTransport(shaka, baseHttpsPlugin),
  PluginPriority.APPLICATION, true)
if (process.env.IS_IOS) {
  shaka.net.NetworkingEngine.registerScheme('capacitor', fetchPlugin, PluginPriority.APPLICATION, true)
}
</script>

<style src="shaka-player/dist/controls.css" />
<style scoped src="./FtShakaVideoPlayer.css" />
<style scoped src="./opentubex/musicAudio.css" />
<style scoped src="./opentubex/shortsPlayer.css" />
<style scoped src="./opentubex/endedScreen.css" />
<style scoped src="./opentubex/chapters.css" />
<style scoped src="./opentubex/playerMenu.css" />
<style scoped src="./opentubex/controlBar.css" />
<style scoped src="./opentubex/playerOverlays.css" />
<style scoped src="./opentubex/sponsorBlock.css" />
<style scoped src="./opentubex/seekBarMarkers.css" />
<style scoped src="./opentubex/fullscreen.css" />
<style scoped src="./opentubex/bufferSpinner.css" />
<style scoped src="./opentubex/fullscreenControls.css" />
<style scoped src="./opentubex/controlBarItems.css" />
<style scoped src="./opentubex/captions.css" />
<style scoped src="./opentubex/scrollMiniPlayer.css" />
<style scoped src="./opentubex/tooltips.css" />
<style scoped src="./opentubex/videoLayout.css" />
<style scoped src="./opentubex/phonePlayerOptions.css" />
<style scoped src="./opentubex/classicPlayerControls.css" />
<style scoped src="./opentubex/portraitFullscreenDocks.css" />
<style scoped src="./opentubex/touchControlsLock.css" />
<style scoped src="./opentubex/tvUpNext.css" />
<style>
/* Unscoped: pseudo-elements on range inputs do not work reliably with Vue scoped CSS. */
.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar {
  appearance: none;
  background: transparent;
  cursor: pointer;
}

.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar::-webkit-slider-runnable-track {
  inline-size: 100%;
  block-size: 4px;
  background: transparent;
  border: 0;
  color: transparent;
  cursor: pointer;
}

.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar::-webkit-slider-thumb {
  appearance: none;
  border: 0;
  border-radius: 50%;
  inline-size: 12px;
  block-size: 12px;
  background: #fff;
  margin-block-start: -4px;
  cursor: pointer;
}

.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar::-moz-range-track {
  inline-size: 100%;
  block-size: 4px;
  background: transparent;
  border: 0;
  color: transparent;
  cursor: pointer;
}

.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar::-moz-range-thumb {
  appearance: none;
  border: 0;
  border-radius: 50%;
  inline-size: 12px;
  block-size: 12px;
  background: #fff;
  cursor: pointer;
}
</style>
