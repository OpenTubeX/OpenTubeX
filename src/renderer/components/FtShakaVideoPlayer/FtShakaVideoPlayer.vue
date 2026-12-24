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
    <!-- Expanded Ambient Mode's backdrop already spreads the glow across the page. -->
    <canvas
      v-show="ambientModeVisible && !ambientBackdropShown"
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
      :class="[dockedPanelClasses, {
        downloadedPlayer: downloaded,
        autoQualityUnavailable: !autoQualitySupported,
        classicPlayerControls: !useFrostedGlassPlayerUi,
        fullWindow: fullWindowLayout,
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
      }]"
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
      @pointermove.passive="trackVideoZoomHover"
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
        :autoplay="autoplayMedia ? true : null"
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
      <EndedScreen
        :ended-screen="endedScreen"
        :player-locale="playerLocale"
        :show-ended-screen="showEndedScreen"
      />
      <MusicAudioSurface
        :ambient-backdrop="ambientBackdrop"
        :music-audio="musicAudio"
        :scroll-mini-player="scrollMiniPlayer"
        :thumbnail="thumbnail"
        :title="title"
        :artist="artist"
        :channel-thumbnail="channelThumbnail"
      />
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
      <StreamNotices
        :connection-status="connectionStatus"
        :stream-recovery-notice="streamRecoveryNotice"
      />
      <FtPaidPromotionBadge
        v-if="showPaidPromotion"
        class="paidPromotionOverlay shaka-no-propagation"
      />
      <ShortsTopControls
        :playback-intent="playbackIntent"
        :presentation="presentation"
        :scroll-mini-player="scrollMiniPlayer"
        :shorts-controls="shortsControls"
        :shorts-player="shortsPlayer"
        :shorts-paused="shortsPaused"
        :playback-ended="playbackEnded"
      />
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
      <AutoplayCountdownOverlay
        :next-video-countdown="nextVideoCountdown"
        :video-geometry="videoGeometry"
        :autoplay-countdown="autoplayCountdown"
      />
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
      <FullscreenActions
        :fullscreen-actions="fullscreenActions"
        :fullscreen-panels="fullscreenPanels"
        :player-interface="playerInterface"
        :shorts-controls="shortsControls"
        :sponsor-block="sponsorBlock"
        :shorts-phone-panels="shortsPhonePanels"
        :video-id="videoId"
        :external-url="externalUrl"
        :playlist-id="playlistId"
        :is-live="isLive"
        :playlist-video-data="playlistVideoData"
        :quick-bookmarked="quickBookmarked"
        :quick-bookmark-title="quickBookmarkTitle"
        :quick-bookmark-icon="quickBookmarkIcon"
      />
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
      <FullscreenPanels
        :chapter-loop="chapterLoop"
        :chapters-overlay="chaptersOverlay"
        :fullscreen-panels="fullscreenPanels"
        :kept-controls="keptControls"
        :presentation="presentation"
        :thumbnails="thumbnails"
        :chapters="chapters"
        :chapters-kind="chaptersKind"
        :current-chapter-index="currentChapterIndex"
        :thumbnail="thumbnail"
      />
      <PlayerStatsOverlay
        :player-stats="playerStats"
        :video-id="videoId"
        :format="format"
      />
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
      <ValueChangePopup
        :gestures="gestures"
        :playback-speed="playbackSpeed"
        :value-change-popup="valueChangePopup"
        :video-zoom-gestures="videoZoomGestures"
      />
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
      <WaitCountdownOverlay :wait-countdown="waitCountdown" />
      <SponsorBlockNotices
        :sponsor-block="sponsorBlock"
        :up-next-prompt="upNextPrompt"
        @up-next-play="emit('up-next-play')"
      />
      <SponsorBlockSubmissionMenu
        :sponsor-block="sponsorBlock"
        :video="video"
      />
      <MobileMiniBar
        :gestures="gestures"
        :mini-player-buttons="miniPlayerButtons"
        :player-locale="playerLocale"
        :scroll-mini-player="scrollMiniPlayer"
        :title="title"
        :channel-name="channelName"
        :playback-ended="playbackEnded"
      />
      <FloatingMiniPlayerControls
        :mini-player-buttons="miniPlayerButtons"
        :player-locale="playerLocale"
        :scroll-mini-player="scrollMiniPlayer"
        :title="title"
        :playback-ended="playbackEnded"
      />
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
    <RepeatStats
      :presentation="presentation"
      :scroll-mini-player="scrollMiniPlayer"
      :video-loop="videoLoop"
      :shorts-player="shortsPlayer"
    />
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
// Before the components, whose styles override Shaka's
import 'shaka-player/dist/controls.css'
import { isEnteringIosPictureInPicture } from '../../helpers/player/iosAutoPictureInPicture'
import { isAppHidden } from '../../helpers/appVisibility.js'
import { normalizeHoldPlaybackRateMultiplier } from '../../helpers/holdPlaybackRate.js'
import { playbackScreenWake } from '../../helpers/playbackScreenWake'
import { getChapterNavigationTarget } from '../../helpers/player/chapterNavigation'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onBeforeUpdate,
  onMounted,
  onUnmounted,
  onUpdated,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import FtPaidPromotionBadge from '../FtPaidPromotionBadge/FtPaidPromotionBadge.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import shaka from 'shaka-player'
import { bindAndroidMediaErrors } from '../../helpers/player/androidMediaErrors'
import { holdForPlaybackStartup } from '../../helpers/playbackStartup'
import { useI18n } from 'vue-i18n'
import store from '../../store/index'
import { enableTwitchTsVideoGap } from '../../helpers/player/twitchTsVideoGap'
import LightsOffOverlay from './LightsOffOverlay.vue'
import { useTabContext, useTabLifecycle } from '../../tabs/TabContext'
import { tabMediaCoordinator } from '../../tabs/TabMediaCoordinator'
import { showToast } from '../../helpers/utils'
import { lockCurrentOrientation, setLandscapeOrientation } from '../../helpers/capacitorUi'
import { isRendered as isElementRendered } from '../../helpers/rendered'
import { GAMEPAD_ACTION_EVENT } from '../../helpers/gamepadNavigation'
import { MUSIC_MEDIA_TYPE } from '../../helpers/player/musicMediaType'
import { getLimitedConnection } from '../../helpers/player/networkQualityLimit'
import { getSavedChannelPreference } from '../../helpers/channel-preferences'
import { getVideoRotationFit } from '../../helpers/player/videoRotation'
import { useAbRepeat } from './opentubex/useAbRepeat'
import { useAdaptiveControlPanelLayout } from './opentubex/useAdaptiveControlPanelLayout'
import { DOCKED_PANEL_CLOSE_ORDER } from './opentubex/dockedPanels'
import { usePlayerPresentation } from './opentubex/usePlayerPresentation'
import { usesMobilePlayer } from '../../helpers/mobilePlayer'
import { useAudioTracks } from './opentubex/useAudioTracks'
import { useAutoPictureInPicture } from './opentubex/useAutoPictureInPicture'
import { isMobilePlayer } from './opentubex/useMobileFullscreenGestures'
import { HOLD_TO_UNLOCK_MS, useTouchControlsLock } from './opentubex/useTouchControlsLock'
import { useScrollMiniPlayer } from './opentubex/useScrollMiniPlayer'
import { useSecondaryCaptions } from './opentubex/useSecondaryCaptions'
import { useTwitchLiveAds } from './opentubex/useTwitchLiveAds'
import { useTwitchLiveRewind } from './opentubex/useTwitchLiveRewind'
import { useSleepTimer } from './opentubex/useSleepTimer'
import { useUpNextPrompt } from './opentubex/useUpNextPrompt'
import { usePlayerAudioOutput } from './opentubex/usePlayerAudioOutput'
import { useVideoZoom } from './opentubex/useVideoZoom'
import FtVideoAnnotations from '../FtVideoAnnotations/FtVideoAnnotations.vue'
import FtTimestampNotePrompt from '../FtTimestampNotePrompt/FtTimestampNotePrompt.vue'
import { useRootClass } from '../../helpers/rootClasses'
import './opentubex/shakaNetworking'
import './player-components/SeekPreviewBar'
import { createPlaybackState } from './opentubex/playbackState'
import { definePlayerContext } from './opentubex/playerContext'
import { useAutoplayCountdown } from './opentubex/useAutoplayCountdown'
import { useEndedScreen } from './opentubex/useEndedScreen'
import { usePaidPromotion } from './opentubex/usePaidPromotion'
import { usePauseWhenMuted } from './opentubex/usePauseWhenMuted'
import { useVideoAnnotations } from './opentubex/useVideoAnnotations'
import { useLiveEdge } from './opentubex/useLiveEdge'
import { useNetworkQualityLimit } from './opentubex/useNetworkQualityLimit'
import { usePlayerConfig } from './opentubex/usePlayerConfig'
import { useVrLayout } from './opentubex/useVrLayout'
import { useVideoGeometry } from './opentubex/useVideoGeometry'
import { useAudioGains } from './opentubex/useAudioGains'
import { useVideoPointerGestures } from './opentubex/useVideoPointerGestures'
import { useVideoLoop } from './opentubex/useVideoLoop'
import { useChapterLoop } from './opentubex/useChapterLoop'
import { useSeekHistory } from './opentubex/useSeekHistory'
import { usePlayerUiConfiguration } from './opentubex/usePlayerUiConfiguration'
import { useControlsContainerClicks } from './opentubex/useControlsContainerClicks'
import { useSeekBarPreview } from './opentubex/useSeekBarPreview'
import { usePopularityGraph } from './opentubex/usePopularityGraph'
import { useOverflowMenuLayout } from './opentubex/useOverflowMenuLayout'
import { useAndroidIdleRefreshRate } from './opentubex/useAndroidIdleRefreshRate'
import { useAndroidSystemBars } from './opentubex/useAndroidSystemBars'
import { usePlayerLocale } from './opentubex/usePlayerLocale'
import { useFullscreenOrientation } from './opentubex/useFullscreenOrientation'
import { useAndroidRotationFullscreen } from './opentubex/useAndroidRotationFullscreen'
import { useFullscreenButton } from './opentubex/useFullscreenButton'
import { usePlatformFullscreen } from './opentubex/usePlatformFullscreen'
import { useMediaSession } from './opentubex/useMediaSession'
import { useControlStateIcons } from './opentubex/useControlStateIcons'
import { usePlayerVolume } from './opentubex/usePlayerVolume'
import { useMiniPlayerButtons } from './opentubex/useMiniPlayerButtons'
import { useWaitCountdown } from './opentubex/useWaitCountdown'
import { usePlayerRequests } from './opentubex/usePlayerRequests'
import { useQualitySelection } from './opentubex/useQualitySelection'
import { usePlayerStats } from './opentubex/usePlayerStats'
import { useScreenshots } from './opentubex/useScreenshots'
import { useTimestampNotes } from './opentubex/useTimestampNotes'
import { findMatchingTextTrack, useCaptionTracks } from './opentubex/useCaptionTracks'
import { useCaptionDisplay } from './opentubex/useCaptionDisplay'
import { useShortsControls } from './opentubex/useShortsControls'
import { isFullscreenDockTarget, useControlsKeptForNavigation } from './opentubex/useControlsKeptForNavigation'
import { useChapterThumbnails } from './opentubex/useChapterThumbnails'
import { useChaptersOverlay } from './opentubex/useChaptersOverlay'
import { useMouseScrollGestures } from './opentubex/useMouseScrollGestures'
import { useKeyboardShortcuts } from './opentubex/useKeyboardShortcuts'
import { usePlayerErrors } from './opentubex/usePlayerErrors'
import { useSeekBarMarkers } from './opentubex/useSeekBarMarkers'
import { useSponsorBlockMarkers } from './opentubex/useSponsorBlockMarkers'
import { useSponsorBlockSegments } from './opentubex/useSponsorBlockSegments'
import { usePlayerMenuClicks } from './opentubex/usePlayerMenuClicks'
import { useConnectionStatus } from './opentubex/useConnectionStatus'
import { useBufferingSpinner } from './opentubex/useBufferingSpinner'
import { useValueChangePopup } from './opentubex/useValueChangePopup'
import { useShortsNavigation } from './opentubex/useShortsNavigation'
import { useVoiceOver } from './opentubex/useVoiceOver'
import { useFullWindow } from './opentubex/useFullWindow'
import { useFullscreenTitle } from './opentubex/useFullscreenTitle'
import { usePlaybackSource } from './opentubex/usePlaybackSource'
import { usePlayerControls } from './opentubex/usePlayerControls'
import { useAmbientBackdrop } from './opentubex/useAmbientBackdrop'
import { useSeeking } from './opentubex/useSeeking'
import { usePlaybackIntent } from './opentubex/usePlaybackIntent'
import { useAutoplay } from './opentubex/useAutoplay'
import { useMobileGestures } from './opentubex/useMobileGestures'
import { useMiniPlayerPresentation } from './opentubex/useMiniPlayerPresentation'
import { usePlayerInterface } from './opentubex/usePlayerInterface'
import { useFullscreenPanels } from './opentubex/useFullscreenPanels'
import { usePlayerPictureInPicture } from './opentubex/usePlayerPictureInPicture'
import { useControlBarWidth } from './opentubex/useControlBarWidth'
import { usePresentationModes } from './opentubex/usePresentationModes'
import { usePlayerPlaybackRate } from './opentubex/usePlayerPlaybackRate'
import { useMediaEvents } from './opentubex/useMediaEvents'
import { useControlsSetup } from './opentubex/useControlsSetup'
import { useFullscreenActions } from './opentubex/useFullscreenActions'
import { useMusicAudio } from './opentubex/useMusicAudio'
import EndedScreen from './overlays/EndedScreen.vue'
import MusicAudioSurface from './overlays/MusicAudioSurface.vue'
import StreamNotices from './overlays/StreamNotices.vue'
import ShortsTopControls from './overlays/ShortsTopControls.vue'
import AutoplayCountdownOverlay from './overlays/AutoplayCountdownOverlay.vue'
import FullscreenActions from './overlays/FullscreenActions.vue'
import FullscreenPanels from './overlays/FullscreenPanels.vue'
import PlayerStatsOverlay from './overlays/PlayerStatsOverlay.vue'
import ValueChangePopup from './overlays/ValueChangePopup.vue'
import WaitCountdownOverlay from './overlays/WaitCountdownOverlay.vue'
import SponsorBlockNotices from './overlays/SponsorBlockNotices.vue'
import SponsorBlockSubmissionMenu from './overlays/SponsorBlockSubmissionMenu.vue'
import MobileMiniBar from './overlays/MobileMiniBar.vue'
import FloatingMiniPlayerControls from './overlays/FloatingMiniPlayerControls.vue'
import RepeatStats from './overlays/RepeatStats.vue'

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
  /** The title the overlay shows, such as DeArrow's, when it differs from the one notes save */
  displayTitle: {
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
  // What the autoplay toggle shows, which leaves out queued videos, see `Watch.autoplayToggleEnabled`
  autoplayToggleEnabled: {
    type: Boolean,
    default: false
  },
  autoplayRequested: {
    type: Boolean,
    default: false
  },
  /**
   * Plays in a background tab, without sound and at the lowest quality, such
   * as a live stream that the app plays on its own until the user opens its tab
   */
  playsSilentlyInBackground: {
    type: Boolean,
    default: false
  },
  // The video started loading in a tab the user had not opened yet
  openedInBackground: {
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
  // The previous player's fullscreen that a swipe entered continues in portrait.
  startInPortraitFullscreen: {
    type: Boolean,
    default: false
  },
  // The orientation that the previous player's Rotate Screen button chose for its fullscreen.
  startFullscreenOrientation: {
    type: String,
    default: null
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
  playerHandoffState: {
    type: Object,
    default: null
  },
  /** The audio track the user picked for this video, which players that replace this one keep playing */
  pickedAudioTrack: {
    /** @type {import('vue').PropType<import('../../helpers/player/defaultAudioTrack').PickedAudioTrack>} */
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
  'playback-rate-controls-change',
  'video-quality-updated',
  'video-quality-user-set',
  'legacy-format-selected',
  'audio-track-updated',
  'audio-track-user-set',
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

const { locale, t } = useI18n()

const { tabId, isTabPresented } = useTabContext()
const shortsNavigationSuspended = ref(false)

const playerIsPresented = computed(() => !shortsNavigationSuspended.value && (isTabPresented?.value ?? true))

const mediaTabId = tabId ?? 'web'

const lightsOff = computed(() => store.getters.getTabLightsOff(mediaTabId))
const showHideVideoToggle = computed(() => store.getters.getShowHideVideoToggle)
const hideVideo = computed(() => store.getters.getTabHideVideo(mediaTabId))
// VR players draw the video on a canvas of their own and offer no toggle.
const videoHidden = computed(() => showHideVideoToggle.value && hideVideo.value && !playerConfig.useVrMode.value)
const musicMode = computed(() => store.getters.getTabMusicMode(mediaTabId))

const showLightsOffToggle = computed(() => store.getters.getShowLightsOffToggle)
// Mono audio needs Web Audio processing, which the player does not use on iOS.
const showMonoAudioToggle = computed(() => !process.env.IS_IOS && store.getters.getShowMonoAudioToggle)

const lightsOffVisible = computed(() => showLightsOffToggle.value && lightsOff.value &&
  (isTabPresented?.value ?? true))
// Shorts request autoplay, so do not render their paused-only controls
// while the media element is still preparing its first `play` event.
const shortsPaused = ref(false)
const playbackEnded = ref(false)

const autoplayCanceled = ref(false)

const showEndedScreen = computed(() => playbackEnded.value &&
  (!props.autoplayEnabled || autoplayCanceled.value) &&
  !props.autoplayCountdown && !props.shortsPlayer && !musicAudio.audioPlayerMode.value)

const showPoster = ref(true)

/** @type {shaka.Player|null} */
let player = null

/** @type {shaka.ui.Overlay|null} */
let ui = null

let screenWakeBinding = null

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

const video = useTemplateRef('video')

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
  seekTo: seconds => { if (video.value) seeking.setCurrentTime(seconds) },
  tabId,
})

const vrCanvas = useTemplateRef('vrCanvas')

const presentation = usePlayerPresentation({ getUi: () => ui })
const { fullWindowEnabled, fullWindowLayout } = presentation
const pictureInPictureActive = ref(false)
const mobileAdjustmentsVisible = ref(!isAppHidden())
let androidFullscreenHost = null
const playerPaused = ref(true)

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

const useFrostedGlassPlayerUi = computed(() => store.getters.getUseFrostedGlassPlayerUi)
const showVideoTitleWhenPaused = computed(() => store.getters.getShowVideoTitleWhenPaused)
const hideFullscreenVideoTitle = computed(() => store.getters.getHideFullscreenVideoTitle)

const chaptersAvailable = computed(() => props.chapters.length > 0)

/**
 * Seeks to the start of the next, previous, or current chapter.
 * @param {'next' | 'previous' | 'restart'} action
 * @returns {number | null} the index of the chapter it seeked to
 */
function navigateChapters(action) {
  if (!seeking.canSeek() || props.chapters.length === 0) return null
  const index = getChapterNavigationTarget(props.chapters, video.value.currentTime, action)
  if (index === null) return null
  seeking.setCurrentTime(props.chapters[index].startSeconds, true)
  return index
}

const playbackState = createPlaybackState()

const hasLoaded = ref(false)
const hasPlaybackPosition = ref(false)

const videoLayoutReady = ref(false)

const hasMultipleAudioTracks = ref(false)
const isLive = ref(props.isLive)

const playerAudioOutput = usePlayerAudioOutput(video)
watch(() => props.playsSilentlyInBackground, (silent) => {
  playerAudioOutput.setGain('background', silent ? 0 : 1)
  tabMediaCoordinator.setUnattended(mediaTabId, silent)
}, { immediate: true })
onBeforeUnmount(() => tabMediaCoordinator.setUnattended(mediaTabId, false))

const activeLegacyFormat = shallowRef(null)

// Slots aren't reactive, so the template checks for the row's content itself.
const showTvUpNext = computed(() => store.getters.getTvLayout && presentation.fullWindowEnabled.value && !props.shortsPlayer &&
  !fullscreenPanels.fullscreenDockOpen.value)

let startInPip = props.startInPip
// The next video restores the Picture-in-Picture window of the previous
// one, also while its Watch page is hidden.
const pictureInPictureStartPending = ref(startInPip)
let exitFullscreenCleanup = null

const isCrossTabMiniPlayerPresented = ref(false)
// This player replaces one that played in the mini player, for example
// the next video, so it may play while its Watch page is hidden until it
// docks there too.
const miniPlayerStartPending = ref(props.miniPlayerStartHeight > 0)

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

const autoPictureInPicture = useAutoPictureInPicture({
  getUi: () => ui,
  props,
  video,
  tabId,
  isTabPresented: playerIsPresented,
  isCrossTabMiniPlayerPresented,
  isPictureInPictureRestorePending: () => startInPip,
  initialState: props.autoPictureInPictureState,
})
const { isActiveTab } = autoPictureInPicture

// Mirroring and rotation only apply to the media they were chosen for. External media has no video ID.
const mediaKey = computed(() => props.videoId || props.externalUrl)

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

const playerContext = definePlayerContext({
  props,
  emit,
  t,
  locale,
  tabId,
  mediaTabId,
  mediaKey,
  events,
  container,
  video,
  isActiveTab: autoPictureInPicture.isActiveTab,
  isLive,
  hasLoaded,
  hasPlaybackPosition,
  videoLayoutReady,
  playerPaused,
  playbackEnded,
  seekingIsPossible,
  showPoster,
  shortsNavigationSuspended,
  getPlayer: () => player,
  getUi: () => ui,
})

const { pauseWhenMuted } = usePauseWhenMuted({
  ...playerContext,
  isPlaybackIntended: (...args) => playbackIntent.isPlaybackIntended(...args),
  pause: (...args) => playbackIntent.pause(...args),
  play: (...args) => playbackIntent.play(...args),
})

const nextVideoCountdown = useAutoplayCountdown({ ...playerContext, autoplayCanceled })

// The user returned to the Watch page before this player mounted.
if (autoPictureInPicture.isActiveTab.value) {
  miniPlayerStartPending.value = false
  pictureInPictureStartPending.value = false
}

const touchControlsUnlockButton = useTemplateRef('touchControlsUnlockButton')
const touchControlsLock = useTouchControlsLock({
  isAvailable: () => autoPictureInPicture.isActiveTab.value && (presentation.fullscreenOrFullWindow.value || presentation.androidFullscreenHostActive.value),
  getUnlockButton: () => touchControlsUnlockButton.value,
  onLock() {
    gestures.cancelMobileFullscreenGesture()
    ui?.getControls().hideUI()
    systemBars.syncAndroidStatusBarVisibility()
    // Rotating the phone would otherwise rotate the video or end full screen.
    lockCurrentOrientation(() => touchControlsLock.touchControlsLocked.value).catch(() => {})
  },
  onUnlock(restoreInterface) {
    // The lock is already off here, so the fullscreen orientation request applies.
    if (rotationFullscreen.getAndroidRotationFullscreen() && fullscreenOrientation.chosenFullscreenOrientation.value) rotationFullscreen.lockAndroidRotationFullscreenOrientation()
    else if (rotationFullscreen.getAndroidRotationFullscreen()) setLandscapeOrientation(rotationFullscreen.getAndroidRotationOrientationLocked()).catch(() => {})
    else if (presentation.isNativeFullscreenActive()) fullscreenOrientation.requestFullscreenOrientation(true)
    else setLandscapeOrientation(false).catch(() => {})
    if (!restoreInterface) return
    playerInterface.showOverlayControls()
    systemBars.syncAndroidStatusBarVisibility()
  },
})
const {
  touchControlsLocked,
  unlockButtonShown: touchControlsUnlockButtonShown,
  unlockHolding: touchControlsUnlockHolding,
} = touchControlsLock
// Runs before the rotation fullscreen handoff, so the next player inherits
// the orientation policy instead of this lock.
onBeforeUnmount(() => touchControlsLock.unlockTouchControls(false))

const valueChangePopup = useValueChangePopup({
  playbackState,
  showOverlayControls: (...args) => playerInterface.showOverlayControls(...args),
})

const voiceOver = useVoiceOver({ ...playerContext, playerAudioOutput })

const playbackIntent = usePlaybackIntent({
  ...playerContext,
  playbackState,
  handlePause: (...args) => mediaEvents.handlePause(...args),
  pauseWhenMuted,
})

const musicAudio = useMusicAudio({
  ...playerContext,
  setCurrentTime: (...args) => seeking.setCurrentTime(...args),
})
const { musicAudioTrack, audioOnlyMedia, audioPlayerMode } = musicAudio

const autoplay = useAutoplay({
  ...playerContext,
  playbackState,
  playbackIntent,
  presentedOutsideTab,
})
const { autoplayMedia } = autoplay

/** @type {import('vue').ComputedRef<boolean>} */
const loopShorts = computed(() => {
  return store.getters.getLoopShorts
})

watch(autoPictureInPicture.isActiveTab, (active) => {
  if (active) {
    miniPlayerStartPending.value = false
    pictureInPictureStartPending.value = false
    nextTick(() => {
      presentationModes.applyPendingPresentationModes()
      controlBarWidth.remeasureControlPanelWidth()
      systemBars.syncAndroidStatusBarVisibility()
    })
  } else {
    controlPanelLayout.cancelControlPanelLayout()
    keyboard.handleTemporaryPlaybackRateFocusLoss()
    systemBars.syncAndroidStatusBarVisibility()
  }
})

// Keep the theatre mode button's icon/label in sync when theatre mode is
// toggled programmatically (e.g. a side panel opening forces the default
// theatre mode), not just when the user clicks the button itself.
watch(() => props.useTheatreMode, (value) => {
  events.dispatchEvent(new CustomEvent('syncTheatreMode', { detail: value }))
})

const vrLayout = useVrLayout({ ...playerContext })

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
  reportLoadError: error => errors.handleError(error, 'loading another Twitch live playlist'),
})

const videoGeometry = useVideoGeometry({
  ...playerContext,
  updateAnnotationVideoAspectRatio: (...args) => videoAnnotations.updateAnnotationVideoAspectRatio(...args),
  updateScrollMiniVideoAspectRatio: (...args) => scrollMiniPlayer.updateScrollMiniVideoAspectRatio(...args),
})

const captionDisplay = useCaptionDisplay({
  ...playerContext,
  videoGeometry,
  updateSecondaryCaptionText: (...args) => secondaryCaptions.updateSecondaryCaptionText(...args),
  wrapTextTrackSelection: (...args) => captionTracks.wrapTextTrackSelection(...args),
})
const { captionStyle, captionsUseAppFont, secondaryCaptionPosition, captionPlayerVariables } = captionDisplay

const secondaryCaptions = useSecondaryCaptions({
  container,
  getCaptionTimingOffset: () => captionDisplay.getCaptionTimingOffset(),
  getPlayer: () => player,
  props,
  video,
})
const { secondaryCaptionsBox, secondaryCaptionText } = secondaryCaptions

/** @type {import('vue').ComputedRef<number>} */
const defaultSkipInterval = computed(() => {
  return store.getters.getDefaultSkipInterval
})

const showPlaybackRateAdjustedTimestamp = computed(() => {
  return store.getters.getShowPlaybackRateAdjustedTimestamp
})

watch(defaultSkipInterval, (newValue) => {
  uiConfiguration.configurePlayerControls(() => ui.configure({
    tapSeekDistance: newValue
  }))
})

watch(showPlaybackRateAdjustedTimestamp, () => {
  events.dispatchEvent(new CustomEvent('timeDisplaySettingsChanged'))
})

// Read by every time Shaka formats (see the shaka-player patch)
watch(() => store.getters.getShowDaysInDurations, showDays => {
  shaka.ui.Overlay.ftShowDays = showDays
}, { immediate: true })

const fullscreenOrientation = useFullscreenOrientation({
  ...playerContext,
  musicAudio,
  presentation,
  touchControlsLock,
  configurePlayerControls: (...args) => uiConfiguration.configurePlayerControls(...args),
  mobileAdjustmentsVisible,
  pictureInPictureActive,
})
const { enableMobileFullscreenSwipe } = fullscreenOrientation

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
  const value = getSavedChannelPreference(store, props.channelId, 'playbackSpeed')
  const rate = typeof value === 'string' ? Number.parseFloat(value) : value
  return typeof rate === 'number' && Number.isFinite(rate) ? rate : null
})

const videoPlaybackRateInterval = computed(() => {
  return parseFloat(store.getters.getVideoPlaybackRateInterval)
})

/** @type {import('vue').ComputedRef<boolean>} */
const videoVolumeMouseScroll = computed(() => {
  return !usesMobilePlayer && store.getters.getVideoVolumeMouseScroll
})

/** The Hold to Speed Up multiplier, or 0 when holding is off. */
const holdPlaybackRateMultiplier = computed(() => {
  return normalizeHoldPlaybackRateMultiplier(store.getters.getHoldPlaybackRateMultiplier)
})

watch(holdPlaybackRateMultiplier, (multiplier) => {
  if (!multiplier) {
    keyboard.handleTemporaryPlaybackRateFocusLoss()
  }
})

const chaptersOverlay = useChaptersOverlay({
  ...playerContext,
  presentation,
  loadChapterThumbnails: (...args) => thumbnails.loadChapterThumbnails(...args),
  refreshChapterMarkers: (...args) => seekBarMarkers.refreshChapterMarkers(...args),
  requestShortsPhonePanel: (...args) => shortsControls.requestShortsPhonePanel(...args),
  setCurrentTime: (...args) => seeking.setCurrentTime(...args),
})
const { showChaptersOverlay } = chaptersOverlay

const shortsControls = useShortsControls({
  ...playerContext,
  presentation,
  toggleCaptions: (...args) => captionTracks.toggleCaptions(...args),
  togglePlayerFullScreen: (...args) => scrollMiniPlayer.togglePlayerFullScreen(...args),
})
const { positionShortsContextMenu } = shortsControls

const mirrorVideo = computed(() => mirrorVideoPossible.value && store.getters.getTabMirrorVideo(mediaTabId, mediaKey.value))

const fullscreenPanels = useFullscreenPanels({
  ...playerContext,
  chaptersOverlay,
  presentation,
  shortsControls,
  mirrorVideo,
})
const {
  fullscreenActionsBlockSize,
  presentationModeChanging,
  dockedPanelClasses,
  fullscreenDockLayoutOpen,
  fullscreenDockReordering,
  fullscreenDockResizing,
  fullscreenDockWidthResizing,
  fullscreenDockWidthStyle,
  portraitFullscreenDocks,
} = fullscreenPanels

const videoAnnotations = useVideoAnnotations({
  ...playerContext,
  musicAudio,
  presentation,
  showEndedScreen,
})
const { annotationsHidden, shownAnnotations, annotationVideoAspectRatio, annotationVideoFit } = videoAnnotations

const endedScreen = useEndedScreen({
  ...playerContext,
  fullscreenPanels,
  musicAudio,
  videoAnnotations,
  showEndedScreen,
})
const { endedRecommendations, endedScreenVisible } = endedScreen

const liveEdge = useLiveEdge({ ...playerContext })
const { atLiveEdge } = liveEdge

const captionTracks = useCaptionTracks({
  ...playerContext,
  secondaryCaptions,
  shortsControls,
  handleError: (...args) => errors.handleError(...args),
  getLoadGeneration: () => playbackSource.getLoadGeneration(),
  setRestoreCaptionIndex: value => playbackSource.setRestoreCaptionIndex(value),
  showOverlayControls: (...args) => playerInterface.showOverlayControls(...args),
})

const networkQuality = useNetworkQualityLimit({
  ...playerContext,
  captionTracks,
  activeLegacyFormat,
  getActiveVariantQuality: (...args) => qualitySelection.getActiveVariantQuality(...args),
  setRestoreCaptionIndex: value => playbackSource.setRestoreCaptionIndex(value),
  setRestoreCaptionTranslation: value => playbackSource.setRestoreCaptionTranslation(value),
  setDashQuality: (...args) => qualitySelection.setDashQuality(...args),
})
const { autoQualitySupported } = networkQuality

const audioTracks = useAudioTracks({ ...playerContext, hasMultipleAudioTracks })

const playerConfig = usePlayerConfig({
  ...playerContext,
  audioTracks,
  captionDisplay,
  captionTracks,
  networkQuality,
  playerVisible,
  getRestoreCaptionIndex: () => playbackSource.getRestoreCaptionIndex(),
})
const { useVrMode } = playerConfig

// VR renders the video to its own canvas, so there is no image to mirror.
const mirrorVideoPossible = computed(() => store.getters.getShowMirrorVideoToggle && !musicAudio.audioOnlyMedia.value && !playerConfig.useVrMode.value)

// Like zoom, rotation leaves out the shorts player, whose inline layout covers its box with the video.
const rotateVideoPossible = computed(() => {
  return store.getters.getShowRotateVideoMenu && !musicAudio.audioOnlyMedia.value && !playerConfig.useVrMode.value && !props.shortsPlayer
})
const videoRotation = computed(() => rotateVideoPossible.value ? store.getters.getTabVideoRotation(mediaTabId, mediaKey.value) : 0)

/** @param {number} value */
function setVideoRotation(value) {
  store.commit('setTabVideoRotation', { tabId: mediaTabId, videoId: mediaKey.value, value })
}
const videoRotationFit = computed(() => getVideoRotationFit(
  videoRotation.value,
  { width: videoGeometry.videoElementLayoutWidth.value, height: videoGeometry.videoElementLayoutHeight.value },
  videoGeometry.videoIntrinsicSize.value,
))

const audioGains = useAudioGains({ ...playerContext, playerAudioOutput, showMonoAudioToggle })

const videoZoomGestures = useVideoZoom({
  container,
  deferPinch: () => gestures.isMobileTwoFingerTapCandidate(),
  isNativeFullscreenActive: () => presentation.isNativeFullscreenActive(),
  mediaTabId,
  onPinchStart: () => {
    gestures.cancelMobileFullscreenGesture()
    gestures.invalidateMobileTwoFingerTap()
  },
  mirrored: mirrorVideo,
  props,
  rotation: videoRotation,
  rotationFit: videoRotationFit,
  showValueChange: valueChangePopup.showValueChange,
  useVrMode: playerConfig.useVrMode,
  video,
})
const {
  handleVideoZoomPointerEnter,
  handleVideoZoomPointerLeave,
  settleVideoRotation,
  trackVideoZoomHover,
  videoZoomPanReady,
  videoZoomPanning,
  videoZoomPinching,
  videoZoomPossible,
  videoZoomStyle,
} = videoZoomGestures

const disableAbRepeat = computed(() => store.getters.getDisableAbRepeat)
const abRepeat = useAbRepeat({
  addMarkers: (...args) => seekBarMarkers.addMarkers(...args),
  container,
  disableAbRepeat,
  getPlayer: () => player,
  isLive,
  onRepeat: () => videoLoop.getRepeatStatsTracker()?.repeat(),
  resetSeekAccumulation: () => { playbackState.accumulatedSeekSeconds = 0 },
  showValueChange: valueChangePopup.showValueChange,
  t,
  video,
})

const videoLoop = useVideoLoop({ ...playerContext, abRepeat })

function handleAbRepeatDurationChange() {
  abRepeat.updateAbRepeatDuration()
  timestampNotes.refreshTimestampNoteMarkers()
  videoGeometry.updateVideoElementGeometry()
  mediaSession.syncMediaSessionPosition()
}

const chapterLoop = useChapterLoop({
  ...playerContext,
  abRepeat,
  valueChangePopup,
  setCurrentTime: (...args) => seeking.setCurrentTime(...args),
})

const containerClicks = useControlsContainerClicks({
  ...playerContext,
  valueChangePopup,
  getFullscreenTitleOverlay: () => fullscreenTitle.getFullscreenTitleOverlay(),
  getDefaultPlaybackRateForVideo: (...args) => playbackSpeed.getDefaultPlaybackRateForVideo(...args),
  getMobileTapDirection: (...args) => gestures.getMobileTapDirection(...args),
  setPlaybackRate: (...args) => playbackSpeed.setPlaybackRate(...args),
})
const { handlePlayerControlDoubleClick } = containerClicks

const seeking = useSeeking({
  ...playerContext,
  playbackState,
  abRepeat,
  valueChangePopup,
  noteSeekHistoryJump: (...args) => seekHistoryNavigation.noteSeekHistoryJump(...args),
  showOverlayControls: (...args) => playerInterface.showOverlayControls(...args),
})

const seekBarPreview = useSeekBarPreview({
  ...playerContext,
  playbackState,
  seeking,
  getSponsorBlockSeekBarTooltipLabel: (...args) => sponsorBlock.getSponsorBlockSeekBarTooltipLabel(...args),
  setSeekHistoryJump: value => seekHistoryNavigation.setSeekHistoryJump(value),
})

const popularityGraph = usePopularityGraph({ ...playerContext, seekBarPreview })

const sponsorBlock = useSponsorBlockSegments({
  ...playerContext,
  playbackState,
  fullscreenPanels,
  seeking,
  shortsControls,
  clearSponsorBlockMarkers: (...args) => sponsorBlockMarkers.clearSponsorBlockMarkers(...args),
  refreshSponsorBlockMarkers: (...args) => sponsorBlockMarkers.refreshSponsorBlockMarkers(...args),
  showOverlayControls: (...args) => playerInterface.showOverlayControls(...args),
})
const { sponsorBlockNoticeSize } = sponsorBlock

const fullscreenActions = useFullscreenActions({ ...playerContext, sponsorBlock })

watch(() => props.videoId, () => {
  sponsorBlock.setSponsorBlockRequestGeneration(sponsorBlock.getSponsorBlockRequestGeneration() + 1)
  sponsorBlock.setSponsorBlockLoadedVideoId(null)
  sponsorBlock.sponsorBlockInfoLoading.value = false
  abRepeat.resetAbRepeat()
  videoLoop.getRepeatStatsTracker()?.reset()
  videoLoop.syncRepeatStatsMode()
  playbackState.mediaSessionStopped = false
  voiceOver.voiceOverTranslation.reset()
  showPoster.value = true
  playbackEnded.value = false
  playbackState.endSeekTarget = null
  seeking.pendingSeek.value = null
  sponsorBlock.sponsorBlockMuteController.reset()
  sponsorBlock.clearSponsorBlockMuteSegments()
  if (props.shortsPlayer) {
    shortsPaused.value = false
    shortsControls.shortsCaptionsAvailable.value = false
    shortsControls.shortsCaptionsEnabled.value = false
  }
  chaptersOverlay.closeChaptersOverlay()
  if (!props.shortsPlayer) {
    sponsorBlock.closeSponsorBlockInfo()
  }
  sponsorBlock.resetSponsorBlockHighlightLabel()
  sponsorBlock.loadSponsorBlockDrafts()
  sponsorBlock.sponsorBlockSubmissionError.value = ''
  sponsorBlock.updateSponsorBlockSubmissionState()
}, { immediate: true })

const upNextPrompt = useUpNextPrompt({
  currentTime: computed(() => props.upNextTimeline?.currentTime ?? sponsorBlock.sponsorBlockCurrentTime.value),
  getDuration: () => props.upNextTimeline ? props.upNextTimeline.duration : sponsorBlock.getSponsorBlockSubmissionVideoDuration(),
  getSegments: () => sponsorBlock.getSponsorBlockSegments(),
  // The TV layout shows what plays next below the controls instead.
  hidden: computed(() => !hasLoaded.value || playbackEnded.value || !!props.autoplayCountdown ||
    props.shortsPlayer || isLive.value || store.getters.getTvLayout),
  props,
})

watch(disableAbRepeat, (disabled) => {
  if (disabled) {
    abRepeat.resetAbRepeat()
  } else {
    abRepeat.updateAbRepeatDuration()
  }
})

const paidPromotionBadge = usePaidPromotion({ ...playerContext })
const { showPaidPromotion } = paidPromotionBadge

watch(() => props.autoplayToggleEnabled, (newValue, oldValue) => {
  if (newValue !== oldValue) {
    events.dispatchEvent(new CustomEvent('setAutoplay', {
      detail: newValue
    }))
  }
})

watch(() => props.isLive, (newValue) => {
  isLive.value = newValue
})

const overflowMenuLayout = useOverflowMenuLayout({ ...playerContext })

const playerInterface = usePlayerInterface({
  ...playerContext,
  fullscreenActions,
  presentation,
  getControlsKeptForNavigation: () => keptControls.getControlsKeptForNavigation(),
  showAllControls: (...args) => gestures.showAllControls(...args),
})
const {
  pausedInterfaceRevealed,
  shakaControlsShown,
  isSubMenuOpened,
  showPlayerControlsWhenPaused,
  showFullscreenActionsWhenPaused,
  playingInterfaceHideDelay,
  playerControlsShown,
  actionDockVisible,
} = playerInterface

const systemBars = useAndroidSystemBars({
  ...playerContext,
  playerInterface,
  presentation,
  touchControlsLock,
  getAndroidRotationFullscreen: () => rotationFullscreen.getAndroidRotationFullscreen(),
})

const playerLocale = usePlayerLocale({
  ...playerContext,
  syncFullscreenButtonState: (...args) => fullscreenButtonSync.syncFullscreenButtonState(...args),
})

const controlIcons = useControlStateIcons({
  ...playerContext,
  getCurrentPlaybackRate: (...args) => playbackSpeed.getCurrentPlaybackRate(...args),
})

const mediaSession = useMediaSession({
  ...playerContext,
  playbackState,
  musicAudio,
  playbackIntent,
  seeking,
  videoLoop,
  addTimestampMarker: (...args) => timestampNotes.addTimestampMarker(...args),
  chaptersAvailable,
  navigateChapters,
  pauseWhenMuted,
})

const scrollMiniPlayer = useScrollMiniPlayer({
  container,
  fullWindowEnabled: presentation.fullWindowEnabled,
  isFullscreenOrFullWindow: presentation.isFullscreenOrFullWindow,
  inlineSixteenByNine: computed(() => musicAudio.audioPlayerMode.value || (!props.shortsPlayer && !videoLayoutReady.value)),
  getUi: () => ui,
  getSeekRange: () => hasLoaded.value ? player?.seekRange() : null,
  isActiveTab: autoPictureInPicture.isActiveTab,
  isPlayerSuspended: shortsNavigationSuspended,
  miniPlayerStartPending,
  pictureInPictureActive,
  props,
  tabId,
  video,
})
const {
  scrollMiniPlayerDragStyle,
  mobileMiniBar,
  mobileMiniBarSingleRow,
  updateMobileMiniBarProgress,
  handleScrollMiniPlayerEnter,
  scrollMiniAnchor,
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
} = scrollMiniPlayer

const controlBarWidth = useControlBarWidth({
  ...playerContext,
  scrollMiniPlayer,
  scheduleControlPanelLayout: (...args) => controlPanelLayout.scheduleControlPanelLayout(...args),
})

const controlPanelLayout = useAdaptiveControlPanelLayout({
  container,
  events,
  isActiveTab: autoPictureInPicture.isActiveTab,
  scrollMiniPlayerActive: scrollMiniPlayer.scrollMiniPlayerActive,
  scrollMiniPlayerAnimating: scrollMiniPlayer.scrollMiniPlayerAnimating,
  scrollMiniPlayerDragStyle: scrollMiniPlayer.scrollMiniPlayerDragStyle,
})

// The page reserves room below its content for the bar (mirrors the template's classes).
const mobileMiniBarShown = computed(() => scrollMiniPlayer.mobileMiniBar.value && (scrollMiniPlayer.scrollMiniPlayerActive.value || scrollMiniPlayer.scrollMiniPlayerAnimating.value))
useRootClass('appMiniBar', mobileMiniBarShown)
useRootClass('appMiniBarSingleRow', () => mobileMiniBarShown.value && scrollMiniPlayer.mobileMiniBarSingleRow.value)

const playerStats = usePlayerStats({ ...playerContext, videoGeometry, activeLegacyFormat })

const idleRefreshRate = useAndroidIdleRefreshRate({ ...playerContext, activeLegacyFormat, musicAudio, videoHidden })

const playerVolume = usePlayerVolume({
  ...playerContext,
  controlIcons,
  playerStats,
  scrollMiniPlayer,
  shortsControls,
  sponsorBlock,
  valueChangePopup,
  pauseWhenMuted,
})
const { updateVolume } = playerVolume

const rotationFullscreen = useAndroidRotationFullscreen({
  ...playerContext,
  fullscreenOrientation,
  musicAudio,
  presentation,
  scrollMiniPlayer,
  systemBars,
  touchControlsLock,
  getAndroidFullscreenHost: () => androidFullscreenHost,
  getFullWindowListenerReady: () => fullWindow.getFullWindowListenerReady(),
  mobileAdjustmentsVisible,
  pictureInPictureActive,
  setStartInFullwindow: value => presentationModes.setStartInFullwindow(value),
  syncFullscreenButtonState: (...args) => fullscreenButtonSync.syncFullscreenButtonState(...args),
})

const fullscreenButtonSync = useFullscreenButton({
  ...playerContext,
  fullscreenOrientation,
  presentation,
  rotationFullscreen,
  scrollMiniPlayer,
  touchControlsLock,
  videoGeometry,
  getFinishAndroidFullscreenExit: () => platformFullscreen.getFinishAndroidFullscreenExit(),
})

const playbackSpeed = usePlayerPlaybackRate({
  ...playerContext,
  sponsorBlock,
  valueChangePopup,
  configurePlayerControls: (...args) => uiConfiguration.configurePlayerControls(...args),
  holdPlaybackRateMultiplier,
  musicMode,
  quickPlaybackSpeedBarOptions,
  savedChannelPlaybackRate,
  updatePendingPlaybackRateMenu: (...args) => menuClicks.updatePendingPlaybackRateMenu(...args),
  videoPlaybackRateInterval,
})

const gestures = useMobileGestures({
  ...playerContext,
  containerClicks,
  fullscreenOrientation,
  fullscreenPanels,
  playbackIntent,
  playbackSpeed,
  playerInterface,
  presentation,
  rotationFullscreen,
  scrollMiniPlayer,
  seeking,
  valueChangePopup,
  applyPendingPresentationModes: (...args) => presentationModes.applyPendingPresentationModes(...args),
  getFinishAndroidFullscreenExit: () => platformFullscreen.getFinishAndroidFullscreenExit(),
  mobileAdjustmentsVisible,
  navigateChapters,
  pauseWhenMuted,
  videoPlaybackRateInterval,
})
const {
  seekOnlyControls,
  handleMobilePlayerTouchMove,
  mobileFullscreenSwipeSettling,
  mobileFullscreenSwiping,
} = gestures

const miniPlayerButtons = useMiniPlayerButtons({
  ...playerContext,
  controlBarWidth,
  gestures,
  scrollMiniPlayer,
  seeking,
  setSeekHistoryJump: value => seekHistoryNavigation.setSeekHistoryJump(value),
})

const seekHistoryNavigation = useSeekHistory({ ...playerContext, miniPlayerButtons, seeking, valueChangePopup })

const uiConfiguration = usePlayerUiConfiguration({
  ...playerContext,
  audioGains,
  captionTracks,
  controlBarWidth,
  controlIcons,
  controlPanelLayout,
  fullscreenOrientation,
  mediaSession,
  musicAudio,
  overflowMenuLayout,
  playbackSpeed,
  playerConfig,
  seekHistoryNavigation,
  sponsorBlock,
  videoZoomGestures,
  voiceOver,
  getAndroidFullscreenHost: () => androidFullscreenHost,
  hasMultipleAudioTracks,
  hasOwnControls: (...args) => playerControls.hasOwnControls(...args),
  mirrorVideoPossible,
  rebuildOwnControls: (...args) => playerControls.rebuildOwnControls(...args),
  rotateVideoPossible,
  showMonoAudioToggle,
  videoVolumeMouseScroll,
})

const { getMiniPlayerHandoffHeight } = useMiniPlayerPresentation({
  ...playerContext,
  musicAudio,
  scrollMiniPlayer,
  isCrossTabMiniPlayerPresented,
  miniPlayerStartPending,
  pictureInPictureActive,
  getScreenWakeBinding: () => screenWakeBinding,
})

// Logical tabs restore their saved scroll position after becoming active.
// Refresh once that restoration is complete so an already-active mini player
// is placed directly at its saved bounds instead of replaying its entrance.
useTabLifecycle({
  activate: () => scrollMiniPlayer.updateScrollMiniPlayer({ animateActivation: false }),
  deactivate: scrollMiniPlayer.rememberDockOrigin
})

const playerControls = usePlayerControls({
  ...playerContext,
  abRepeat,
  audioGains,
  audioTracks,
  captionDisplay,
  captionTracks,
  chaptersOverlay,
  fullscreenPanels,
  musicAudio,
  playbackSpeed,
  playerStats,
  presentation,
  rotationFullscreen,
  secondaryCaptions,
  seekHistoryNavigation,
  shortsControls,
  sponsorBlock,
  touchControlsLock,
  videoLoop,
  videoZoomGestures,
  voiceOver,
  addTimestampMarker: (...args) => timestampNotes.addTimestampMarker(...args),
  chaptersAvailable,
  hideVideo,
  lightsOff,
  mirrorVideo,
  musicMode,
  quickPlaybackSpeedBarOptions,
  savedChannelPlaybackRate,
  setVideoRotation,
  showPlaybackRateAdjustedTimestamp,
  sleepTimer,
  takeTimestampNote: (...args) => timestampNotes.takeTimestampNote(...args),
  videoRotation,
})

const ambientBackdrop = useAmbientBackdrop({
  ...playerContext,
  musicAudio,
  presentation,
  scrollMiniPlayer,
  videoAnnotations,
  videoGeometry,
  mirrorVideo,
  videoHidden,
  videoRotation,
})
const {
  ambientModeVisible,
  fullscreenAmbientBarsVisible,
  ambientBackdropShown,
  ambientCanvas,
  ambientFullscreenCanvas,
  ambientLayoutCanvas,
} = ambientBackdrop

const pictureInPicture = usePlayerPictureInPicture({
  ...playerContext,
  autoPictureInPicture,
  controlIcons,
  scrollMiniPlayer,
  videoGeometry,
  pictureInPictureActive,
  pictureInPictureStartPending,
})
const { handleEnterPictureInPicture, handleLeavePictureInPicture } = pictureInPicture

/** @type {AbortController | undefined} */
let foregroundLoadAbortController

const waitCountdown = useWaitCountdown({
  ...playerContext,
  playbackIntent,
  getIgnoreErrors: () => errors.getIgnoreErrors(),
})
const { showCountdownOverlay, autoplayLoading } = waitCountdown

const timestampNotes = useTimestampNotes({
  ...playerContext,
  playbackState,
  seeking,
  addMarkers: (...args) => seekBarMarkers.addMarkers(...args),
  getCurrentTime,
})
const { timestampNote, savingTimestampNote, saveTimestampNote, closeTimestampNote } = timestampNotes

const requests = usePlayerRequests({
  ...playerContext,
  captionTracks,
  musicAudio,
  videoGeometry,
  vrLayout,
  waitCountdown,
  getPlayerHandoffState,
  setSuspendedShortsSabrReload: value => shortsNavigation.setSuspendedShortsSabrReload(value),
  twitchLiveAds,
})

const pointerGestures = useVideoPointerGestures({
  ...playerContext,
  containerClicks,
  gestures,
  playbackSpeed,
  playerConfig,
  scrollMiniPlayer,
  shortsControls,
  videoZoomGestures,
  holdPlaybackRateMultiplier,
  pictureInPictureActive,
})
const {
  handleVideoZoomPointerDown,
  handlePlayerTouchEnd,
  handlePlayerContextMenu,
  handlePlayerMouseLeave,
} = pointerGestures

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
  if (isMobilePlayer() && event.sourceCapabilities?.firesTouchEvents && containerClicks.isPlayerSurfaceTarget(event.target)) {
    event.stopImmediatePropagation()
    return
  }
  // Touch browsers synthesize mouse movement after tapping a notice.
  // The notice keeps its own interactions without revealing player UI.
  if (event.target instanceof Element && event.target.closest('.skippedSegmentsWrapper')) return
  // Shaka reveals the controls for mouse movement, so reveal all of them.
  if (gestures.seekOnlyControls.value && !event.sourceCapabilities?.firesTouchEvents) gestures.showAllControls()
  shortsControls.updateShortsQuickPlaybackRateBarProximity(event)

  const videoElement = video.value
  if (!isFullscreenDockTarget(event.target)) playerInterface.revealPausedInterface()

  if (!props.shortsPlayer || !presentation.isFullscreen.value || videoElement.paused) {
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

const keptControls = useControlsKeptForNavigation({
  ...playerContext,
  gestures,
  playerInterface,
  scrollMiniPlayer,
  tvOverlayRequested,
})
const { handlePlayerFocusIn, handlePlayerFocusOut } = keptControls

const fullscreenTitle = useFullscreenTitle({ ...playerContext, fullscreenPanels })

// Shaka keeps its controls shown during keyboard navigation, which the
// overlay that Back shows in the TV layout relies on until the video is used again.
watch(tvOverlayRequested, requested => {
  const controlsContainer = container.value?.querySelector('.shaka-controls-container')
  if (controlsContainer == null) return
  if (requested) {
    playerInterface.showOverlayControls()
    controlsContainer.classList.add('shaka-keyboard-navigation')
  } else if (!keptControls.getControlsKeptForNavigation() && controlsContainer.classList.contains('shaka-keyboard-navigation')) {
    // Lets them fade like after the pointer leaves.
    controlsContainer.classList.remove('shaka-keyboard-navigation')
    playerInterface.showOverlayControls()
  }
})

watch(presentation.fullWindowEnabled, enabled => {
  if (!enabled) tvOverlayRequested.value = false
  if (!enabled && rotationFullscreen.getAndroidRotationFullscreen()) rotationFullscreen.exitAndroidRotationFullscreen()
  if (!enabled && !presentation.isNativeFullscreenActive()) {
    fullscreenPanels.rememberAndCloseDockedPanels()
  }
})

const thumbnails = useChapterThumbnails({ ...playerContext, chaptersOverlay })

const fullWindow = useFullWindow({
  ...playerContext,
  chaptersOverlay,
  fullscreenPanels,
  gestures,
  playerControls,
  presentation,
  rotationFullscreen,
  shortsControls,
  applyPendingPresentationModes: (...args) => presentationModes.applyPendingPresentationModes(...args),
})
const { fullWindowPlaceholderHeight } = fullWindow

const qualitySelection = useQualitySelection({
  ...playerContext,
  playbackState,
  audioTracks,
  networkQuality,
  playbackIntent,
  playbackSpeed,
  playerConfig,
  playerControls,
  activeLegacyFormat,
  getFormatSwitchGeneration: () => playbackSource.getFormatSwitchGeneration(),
  getCurrentTime,
  handleError: (...args) => errors.handleError(...args),
  hasMultipleAudioTracks,
  loadPlaybackSource: (...args) => playbackSource.loadPlaybackSource(...args),
})

const screenshots = useScreenshots({
  ...playerContext,
  playbackState,
  playerControls,
  timestampNotes,
})

const mouseScroll = useMouseScrollGestures({
  ...playerContext,
  playbackSpeed,
  playerVolume,
  seeking,
  videoVolumeMouseScroll,
})

const keyboard = useKeyboardShortcuts({
  ...playerContext,
  playbackState,
  abRepeat,
  captionTracks,
  controlIcons,
  fullscreenActions,
  fullscreenPanels,
  musicAudio,
  playbackSpeed,
  playerConfig,
  playerControls,
  playerInterface,
  playerStats,
  playerVolume,
  pointerGestures,
  presentation,
  screenshots,
  scrollMiniPlayer,
  seekHistoryNavigation,
  seeking,
  sponsorBlock,
  timestampNotes,
  valueChangePopup,
  videoZoomGestures,
  activeLegacyFormat,
  hideVideo,
  holdPlaybackRateMultiplier,
  lightsOff,
  navigateChapters,
  pauseWhenMuted,
  rotateVideoPossible,
  setVideoRotation,
  tvOverlayRequested,
  tvUpNextFocused,
  videoPlaybackRateInterval,
  videoRotation,
})

const errors = usePlayerErrors({
  ...playerContext,
  networkQuality,
  setSuspendedShortsError: value => shortsNavigation.setSuspendedShortsError(value),
})

const sponsorBlockMarkers = useSponsorBlockMarkers({
  ...playerContext,
  sponsorBlock,
  addMarkers: (...args) => seekBarMarkers.addMarkers(...args),
})

const seekBarMarkers = useSeekBarMarkers({ ...playerContext })

const bufferingSpinner = useBufferingSpinner({ waitCountdown })
const { bufferingSpinnerShown } = bufferingSpinner

const mediaEvents = useMediaEvents({
  ...playerContext,
  playbackState,
  abRepeat,
  autoPictureInPicture,
  autoplay,
  bufferingSpinner,
  controlIcons,
  endedScreen,
  fullscreenOrientation,
  idleRefreshRate,
  mediaSession,
  miniPlayerButtons,
  paidPromotionBadge,
  playbackIntent,
  playbackSpeed,
  playerInterface,
  playerStats,
  presentation,
  scrollMiniPlayer,
  secondaryCaptions,
  seeking,
  shortsControls,
  sponsorBlock,
  videoAnnotations,
  videoGeometry,
  waitCountdown,
  applyPendingPresentationModes: (...args) => presentationModes.applyPendingPresentationModes(...args),
  autoplayCanceled,
  miniPlayerStartPending,
  pauseWhenMuted,
  pictureInPictureStartPending,
  shortsPaused,
  sleepTimer,
})
const {
  handleRateChange,
  handlePlay,
  handlePlaying,
  handleWaiting,
  handlePause,
  handleEnded,
  handleMediaFrameLoaded,
  handleSeeking,
  handleSeeked,
  handleCanPlay,
  handleVideoResize,
  handleTimeupdate,
} = mediaEvents

const platformFullscreen = usePlatformFullscreen({
  ...playerContext,
  fullscreenOrientation,
  fullscreenPanels,
  gestures,
  presentation,
  getAndroidFullscreenHost: () => androidFullscreenHost,
})

const presentationModes = usePresentationModes({
  ...playerContext,
  autoPictureInPicture,
  chaptersOverlay,
  fullWindow,
  fullscreenButtonSync,
  fullscreenOrientation,
  fullscreenPanels,
  gestures,
  musicAudio,
  platformFullscreen,
  playerInterface,
  presentation,
  rotationFullscreen,
  scrollMiniPlayer,
  shortsControls,
  systemBars,
  touchControlsLock,
  videoZoomGestures,
  getAndroidFullscreenHost: () => androidFullscreenHost,
  mobileAdjustmentsVisible,
  getStartInPip: () => startInPip,
  setStartInPip: value => { startInPip = value },
})

const menuClicks = usePlayerMenuClicks({
  ...playerContext,
  controlIcons,
  networkQuality,
  playbackSpeed,
  qualitySelection,
  videoPlaybackRateInterval,
})

let unbindAndroidMediaErrors = null
let disableTwitchTsVideoGap = null
// Released once the first media loads, or when the player unmounts before that.
// Legacy formats load after performFirstLoad returns, so wait for `loaded`.
let releasePlaybackStartup = () => {}

const controlsSetup = useControlsSetup({
  ...playerContext,
  abRepeat,
  containerClicks,
  controlIcons,
  controlPanelLayout,
  endedScreen,
  fullscreenButtonSync,
  fullscreenPanels,
  fullscreenTitle,
  gestures,
  mouseScroll,
  overflowMenuLayout,
  playerConfig,
  pointerGestures,
  popularityGraph,
  seekBarMarkers,
  seekBarPreview,
  shortsControls,
  sponsorBlock,
  sponsorBlockMarkers,
  systemBars,
  timestampNotes,
  videoVolumeMouseScroll,
})

onMounted(async () => {
  releasePlaybackStartup = holdForPlaybackStartup(tabId ?? null)
  // Before the awaits below, so a click on the page during them still counts
  document.addEventListener('pointerdown', keyboard.trackNavigationKeysOwner, true)
  document.addEventListener('focusin', keyboard.trackNavigationKeysOwner, true)
  const videoElement = video.value
  if (process.env.IS_ANDROID) {
    unbindAndroidMediaErrors = bindAndroidMediaErrors(videoElement)
  }
  // Before Shaka's listener, which would recover by decoding the same packet again
  videoElement.addEventListener('error', playbackSource.skipUndecodablePacket, { capture: true })
  if (process.env.IS_CAPACITOR) {
    // The Watch view survives video changes, so its fullscreen element can
    // remain mounted while the Shaka player is replaced.
    androidFullscreenHost = container.value.closest('.videoLayout')
    androidFullscreenHost?.addEventListener('toggle', rotationFullscreen.handleAndroidRotationPopoverToggle)
    presentation.androidFullscreenHostActive.value = !!androidFullscreenHost && document.fullscreenElement === androidFullscreenHost
    presentation.isFullscreen.value = presentation.androidFullscreenHostActive.value
    // The previous player's fullscreen continues. Once it ends, start inline.
    if (presentation.androidFullscreenHostActive.value) presentationModes.setStartInFullscreen(false)
  }

  screenWakeBinding = playbackScreenWake?.bindVideo(videoElement, () =>
    !musicAudio.audioPlayerMode.value && !scrollMiniPlayer.scrollMiniPlayerDismissed.value && (autoPictureInPicture.isActiveTab.value || isCrossTabMiniPlayerPresented.value)
  )

  // iOS ignores the element volume, and the player applies no gains there.
  if (!process.env.IS_IOS) playerAudioOutput.attach(videoElement)
  voiceOver.voiceOverTranslation.attach(videoElement)
  playerAudioOutput.setGain('boost', audioGains.volumeBoost.value)
  playerAudioOutput.setMono(audioGains.monoAudio.value)
  playerAudioOutput.setGain('loudness', audioGains.loudnessGain.value)

  if (props.twitchSubOnlyVod || props.twitchLiveRecording) {
    disableTwitchTsVideoGap = enableTwitchTsVideoGap(props.twitchLiveRecording?.manifestSrc ?? props.manifestSrc)
  }

  const localPlayer = new shaka.Player()
  // A live file stays live unless it has a confirmed rewind window. Radio servers can state
  // a made-up length, which the browser takes for a file's, and Shaka would then consider it
  // a recording that ended, as it has no seek range.
  const isLiveStream = localPlayer.isLive.bind(localPlayer)
  localPlayer.isLive = () => (props.isLive && props.isLiveDvrEnabled !== true && props.format === 'legacy') || isLiveStream()
  if (props.twitchLiveRecording) {
    twitchLiveRewind.attach(localPlayer, videoElement)
    videoElement.addEventListener('timeupdate', twitchLiveRewind.handleTimeUpdate)
    localPlayer.addEventListener('loaded', twitchLiveRewind.handleLoaded)
  }
  if (props.twitchLiveLogin) localPlayer.addEventListener('loaded', twitchLiveAds.handleLoaded)
  localPlayer.addEventListener('loading', liveEdge.resetLiveEdgeSource)
  videoElement.addEventListener('seeking', liveEdge.resetAtLiveEdge)

  // Avoid constructing Shaka's default controls, overflow menu, and context
  // menu only to destroy and rebuild them in configureUI(true). Every key
  // overridden here is set explicitly by uiConfig in configureUI(true).
  // Keep addSeekBar at its default: Shaka's initial createDOM_ reads
  // controlsButtonPanel_ when addSeekBar is false before creating it.
  ui = new shaka.ui.Overlay(
    localPlayer,
    container.value,
    videoElement,
    vrCanvas.value,
    {
      controlPanelElements: [],
      bigButtons: [],
      topControlPanelElements: [],
      overflowMenuButtons: [],
      contextMenuElements: [],
      customContextMenu: false,
    }
  )
  // Read by the time display (see the shaka-player patch)
  ui.getControls().ftGetSecondsBehindLive = liveEdge.getSecondsBehindLive

  // This has to be called after creating the UI, so that the player uses the UI's UITextDisplayer
  // otherwise it uses the browsers native captions which get displayed underneath the UI controls
  await localPlayer.attach(videoElement)

  const initialPlaybackRate = playbackSpeed.getInitialPlaybackRate()
  playbackSpeed.queuePlaybackRateRestore(initialPlaybackRate)
  playbackSpeed.setVideoPlaybackRate(initialPlaybackRate)
  videoElement.defaultPlaybackRate = playbackSpeed.getDefaultPlaybackRateForVideo()

  // check if the component is already getting destroyed
  // which is possible because this function runs asynchronously
  if (!ui) {
    return
  }

  if (!playerVisible.value) ui.setEnabled(false)
  const controls = ui.getControls()
  captionDisplay.bindCaptionLayout(videoElement)
  platformFullscreen.bindPlatformFullscreen(controls, videoElement)

  player = controls.getPlayer()
  // Its text displayer settings apply before following the configuration,
  // so that Shaka's defaults don't replace the caption settings
  player.configure({
    ...playerConfig.getPlayerConfig(props.format, networkQuality.preferAutoQuality.value),
    textDisplayFactory: captionDisplay.rememberTextDisplayer(player.getConfiguration().textDisplayFactory),
  })
  captionDisplay.bindCaptions(videoElement)
  player.addEventListener('textchanged', captionTracks.handleTextTrackChanged)

  player.addEventListener('buffering', event => {
    bufferingSpinner.isBuffering.value = event.buffering
  })
  const resetSegmentTimeouts = () => {
    errors.setSegmentTimeoutsStartedAt(null)
  }
  player.addEventListener('loading', resetSegmentTimeouts)
  player.addEventListener('segmentappended', resetSegmentTimeouts)
  player.addEventListener('loading', () => { playerConfig.setBandwidthEstimateSegments(0) })
  player.addEventListener('loading', vrLayout.resetVrLayout)
  player.addEventListener('segmentappended', playerConfig.saveMeasuredBandwidth)

  player.addEventListener('error', event => errors.handleError(event.detail, 'shaka error handler'))

  requests.registerNetworkFilters()

  playerVolume.applyInitialVolume(videoElement)

  player.addEventListener('loading', () => {
    audioGains.activeAudioId.value = null
    thumbnails.setChapterThumbnailLoadGeneration(thumbnails.getChapterThumbnailLoadGeneration() + 1)
    thumbnails.setChapterThumbnailsWanted(chaptersOverlay.showChaptersOverlay.value || props.sidebarChaptersOpen)
    musicAudio.silenceSkipping.reset()
    hasLoaded.value = false
    hasPlaybackPosition.value = false
    playbackState.lastMediaPosition = 0
    playbackState.rewindOnResumePausedAt = null
    videoLayoutReady.value = false
    videoAnnotations.annotationVideoAspectRatio.value = null
    if (props.shortsPlayer) {
      shortsPaused.value = false
      shortsControls.shortsCaptionsAvailable.value = false
      shortsControls.shortsCaptionsEnabled.value = false
    }
    thumbnails.chapterThumbnails.value = []
  })

  player.addEventListener('loaded', playbackSource.handleLoaded)
  // Dubbed and Stable Volume tracks, and ABR switches between audio formats, can change the loudness
  player.addEventListener('loaded', audioGains.updateActiveAudioId)
  player.addEventListener('variantchanged', audioGains.updateActiveAudioId)
  player.addEventListener('adaptation', audioGains.updateActiveAudioId)
  // The other quality can have another frame rate.
  player.addEventListener('variantchanged', idleRefreshRate.syncIdleRefreshRate)
  player.addEventListener('adaptation', idleRefreshRate.syncIdleRefreshRate)
  player.addEventListener('loaded', () => releasePlaybackStartup())
  player.addEventListener('variantchanged', qualitySelection.emitChosenQuality)
  player.addEventListener('loaded', audioTracks.handleAudioTrackChanged)
  player.addEventListener('variantchanged', audioTracks.handleAudioTrackChanged)

  // shaka-player doesn't start with the cursor hidden, so hide it here for instances in which the
  // cursor is in the video player area when the video first loads
  container.value.classList.add('no-cursor')

  // Start loading DASH and audio media before building the custom controls,
  // so their requests are already on the way while the controls are built.
  // The controls are built right away, as anything the viewer opens in the
  // default ones would be lost when they are replaced.
  const startMediaBeforeUi = props.format === 'dash' || props.format === 'audio'
  // A failed first load can switch to the legacy formats while the controls are built
  qualitySelection.registerLegacyQualitySelection()
  const firstLoadPromise = startMediaBeforeUi ? playbackSource.performFirstLoad() : null
  // Segments that start at 0s must be known before the first frame plays.
  // Their markers are drawn once the UI exists.
  if (sponsorBlock.useSponsorBlock.value) {
    sponsorBlock.setupSponsorBlock()
    if (sponsorBlock.sponsorBlockInfoOpen.value) {
      sponsorBlock.refreshSponsorBlockContributionStats()
    }
  }
  await autoPictureInPicture.initializeActiveTab()
  if (!ui || !player || playerDestruction !== null) {
    return
  }

  await playerLocale.setLocale(locale.value)

  if (playbackSpeed.isMusicVideoDetected.value) {
    playbackSpeed.showMusicPlaybackRateToast(playbackSpeed.getUnforcedPlaybackRate())
  }

  // check if the component is already getting destroyed
  // which is possible because this function runs asynchronously
  if (!ui || !player || playerDestruction !== null) {
    return
  }

  videoGeometry.videoResizeObserver.observe(videoElement)

  screenshots.registerScreenshotButton()
  playerControls.registerAudioTrackSelection()
  playerControls.registerAutoplayToggle()
  playerControls.registerOwnControls()

  playerControls.registerTheatreModeButton()
  fullWindow.registerFullWindowButton()

  if (
    props.autoOpenChapters &&
    props.chapters.length > 0 &&
    !presentation.isNativeFullscreenActive() &&
    !presentation.fullWindowEnabled.value
  ) {
    emit('chapters-overlay-change', true)
  }

  qualitySelection.registerLegacyQualityControls()
  playerControls.registerStatsButton()
  playerControls.registerSkipButtons()

  playerControls.activateOwnControls()

  controlBarWidth.trackControlBarWidth()

  controls.addEventListener('uiupdated', controlsSetup.addUICustomizations)
  controls.addEventListener('timeandseekrangeupdated', () => {
    liveEdge.updateAtLiveEdge()
    if (scrollMiniPlayer.scrollMiniPlayerActive.value || scrollMiniPlayer.scrollMiniPlayerAnimating.value || scrollMiniPlayer.scrollMiniPlayerDragStyle.value) {
      scrollMiniPlayer.updateMobileMiniBarProgress()
    }
  })
  uiConfiguration.configureUI(true)

  document.removeEventListener('keydown', keyboard.keyboardShortcutHandler)
  document.addEventListener('keydown', keyboard.keyboardShortcutHandler)
  document.addEventListener('keyup', keyboard.keyboardShortcutKeyupHandler)
  document.addEventListener('keydown', videoZoomGestures.handleVideoZoomModifierKey)
  document.addEventListener('keyup', videoZoomGestures.handleVideoZoomModifierKey)
  // Not a template listener: it only swallows the click that shaka-player
  // would otherwise read as play/pause at the end of a pan.
  container.value?.addEventListener('click', pointerGestures.handleVideoZoomClickCapture, true)
  container.value?.addEventListener(GAMEPAD_ACTION_EVENT, keyboard.handleGamepadAction)
  // Release the hold before mobile gestures consume pointerup on window.
  window.addEventListener('pointerup', pointerGestures.handleTemporaryPlaybackRatePointerUp, true)
  window.addEventListener('keydown', keptControls.clearFullscreenDockFocusLost, { capture: true, passive: true })
  window.addEventListener('pointerdown', keptControls.clearFullscreenDockFocusLost, { capture: true, passive: true })
  window.addEventListener('pointercancel', pointerGestures.handleTemporaryPlaybackRatePointerCancel, true)
  document.addEventListener('visibilitychange', keyboard.handleTemporaryPlaybackRateVisibilityChange)
  document.addEventListener('fullscreenchange', presentationModes.fullscreenChangeHandler)
  // iOS fullscreen is full-window, which a next video already restored above,
  // before this listener heard of it.
  if (process.env.IS_IOS && presentation.fullWindowEnabled.value) presentationModes.fullscreenChangeHandler()
  window.addEventListener('opentubex:android-window-focus', systemBars.restoreAndroidStatusBarVisibility)
  // Use event delegation on document with capture phase to catch events before shaka-no-propagation stops them from bubbling
  document.addEventListener('click', menuClicks.handlePlaybackRateMenuClick, true)
  document.addEventListener('input', menuClicks.handlePlaybackRateSliderInput, true)
  document.addEventListener('change', menuClicks.handlePlaybackRateSliderInput, true)
  document.addEventListener('click', menuClicks.handleQualityMenuClick, true)

  // Set up IPC listener for exit fullscreen when tab becomes inactive (Electron only)
  // Only set up after UI is fully initialized
  if (process.env.IS_ELECTRON && ui && window.ftElectron?.tabs?.onExitFullscreen) {
    try {
      exitFullscreenCleanup = window.ftElectron.tabs.onExitFullscreen(presentationModes.exitPresentationModes, tabId)
    } catch (error) {
      console.error('Failed to set up exit fullscreen listener:', error)
    }
  }

  autoPictureInPicture.setupAutoPictureInPicture()

  if (container.value) {
    scrollMiniPlayer.setupScrollMiniIntersectionObserver()
  }

  window.addEventListener('scroll', scrollMiniPlayer.handleScrollMiniWindowScroll, { passive: true })
  window.addEventListener('resize', scrollMiniPlayer.handleScrollMiniWindowResize)
  window.addEventListener('blur', keyboard.handleTemporaryPlaybackRateFocusLoss)
  // A key released outside the window sends no keyup.
  window.addEventListener('blur', seeking.commitPendingSeek)
  window.addEventListener('blur', seekBarPreview.handleSeekBarWindowBlur)

  await (firstLoadPromise ?? playbackSource.performFirstLoad())
  // Whatever runs after `performFirstLoad` might be after switching to another page due to SABR backoff

  player?.addEventListener('ratechange', () => {
    const playbackRate = player.getPlaybackRate()
    if (!playbackSpeed.isTemporaryPlaybackRateActive() && !shortsNavigationSuspended.value) {
      emit('playback-rate-updated', playbackRate)
    }
    sponsorBlock.scheduleSponsorBlockSkip()
    abRepeat.scheduleAbRepeatBoundary()
    sleepTimer.checkChapterBoundary()
  })
})
onUnmounted(() => {
  releasePlaybackStartup()
  unbindAndroidMediaErrors?.()
  video.value?.removeEventListener('error', playbackSource.skipUndecodablePacket, { capture: true })
  waitCountdown.clearSabrBackoffTimer()
  waitCountdown.clearPreRollTimer()
  sponsorBlock.cancelSponsorBlockSkipSchedule()
  abRepeat.clearAbRepeatBoundarySchedule()
})

// A TV remote plays and seeks from the video, so a new video takes the focus
// that the page it was opened from had.
watch(hasLoaded, () => {
  const focused = document.activeElement
  if (store.getters.getTelevision && autoPictureInPicture.isActiveTab.value &&
    (!(focused instanceof HTMLElement) || focused === document.body || !isElementRendered(focused))) {
    container.value?.focus({ preventScroll: true, focusVisible: true })
  }
}, { once: true })

const playbackSource = usePlaybackSource({
  ...playerContext,
  playbackState,
  abRepeat,
  audioTracks,
  autoplay,
  captionTracks,
  errors,
  networkQuality,
  playbackIntent,
  playbackSpeed,
  playerConfig,
  presentationModes,
  qualitySelection,
  requests,
  seekBarMarkers,
  shortsControls,
  thumbnails,
  timestampNotes,
  waitCountdown,
  activeLegacyFormat,
  getForegroundLoadAbortController: () => foregroundLoadAbortController,
  setForegroundLoadAbortController: value => { foregroundLoadAbortController = value },
  getCurrentTime,
  hasMultipleAudioTracks,
  shortsPaused,
  twitchLiveAds,
  twitchLiveRewind,
})

const connectionStatus = useConnectionStatus({ ...playerContext, bufferingSpinner, pauseWhenMuted })
const { showOfflineMessage } = connectionStatus

onBeforeUnmount(() => {
  sponsorBlock.cancelSponsorBlockRequests()
  releaseVideoBindings()

  paidPromotionBadge.cancelPaidPromotionTimer()
  disableTwitchTsVideoGap?.()
  playerVolume.cancelPendingVolumeUserSet()
  fullWindow.getFullWindowAnimation()?.cancel()
  hasLoaded.value = false
  hasPlaybackPosition.value = false
  playbackState.pendingMetadataSeek = null
  playbackState.seekBarMouseDown = false
  playbackState.resumeAutoplayAfterSeek = false
  playbackState.initialAutoplayCanceled = false
  if (!shortsNavigationSuspended.value) {
    for (const panel of DOCKED_PANEL_CLOSE_ORDER) fullscreenPanels.closeDockedPanel(panel)
    if (document.body.dataset.playerFullWindowOwner === mediaTabId) {
      delete document.body.dataset.playerFullWindowOwner
      document.body.classList.remove('playerFullWindow')
      document.documentElement.classList.remove('appPlayerFullWindow')
    }
  }

  document.removeEventListener('keydown', keyboard.keyboardShortcutHandler)
  document.removeEventListener('pointerdown', keyboard.trackNavigationKeysOwner, true)
  document.removeEventListener('focusin', keyboard.trackNavigationKeysOwner, true)
  document.removeEventListener('mousemove', seekBarPreview.handleSeekBarMouseChange)
  document.removeEventListener('mouseup', seekBarPreview.handleSeekBarMouseChange)
  document.removeEventListener('keyup', keyboard.keyboardShortcutKeyupHandler)
  document.removeEventListener('keydown', videoZoomGestures.handleVideoZoomModifierKey)
  document.removeEventListener('keyup', videoZoomGestures.handleVideoZoomModifierKey)
  container.value?.removeEventListener('click', pointerGestures.handleVideoZoomClickCapture, true)
  container.value?.removeEventListener(GAMEPAD_ACTION_EVENT, keyboard.handleGamepadAction)
  window.removeEventListener('pointerup', pointerGestures.handleTemporaryPlaybackRatePointerUp, true)
  window.removeEventListener('keydown', keptControls.clearFullscreenDockFocusLost, true)
  window.removeEventListener('pointerdown', keptControls.clearFullscreenDockFocusLost, true)
  window.removeEventListener('pointercancel', pointerGestures.handleTemporaryPlaybackRatePointerCancel, true)
  document.removeEventListener('visibilitychange', keyboard.handleTemporaryPlaybackRateVisibilityChange)
  document.removeEventListener('fullscreenchange', presentationModes.fullscreenChangeHandler)
  window.removeEventListener('opentubex:android-window-focus', systemBars.restoreAndroidStatusBarVisibility)
  document.removeEventListener('click', menuClicks.handlePlaybackRateMenuClick, true)
  document.removeEventListener('input', menuClicks.handlePlaybackRateSliderInput, true)
  document.removeEventListener('change', menuClicks.handlePlaybackRateSliderInput, true)
  document.removeEventListener('click', menuClicks.handleQualityMenuClick, true)
  window.removeEventListener('blur', keyboard.handleTemporaryPlaybackRateFocusLoss)
  window.removeEventListener('blur', seeking.commitPendingSeek)
  window.removeEventListener('blur', seekBarPreview.handleSeekBarWindowBlur)
  player?.removeEventListener('textchanged', captionTracks.handleTextTrackChanged)

  playbackSpeed.cancelTemporaryPlaybackRateHolds()

  // Clean up IPC listener for exit fullscreen
  if (exitFullscreenCleanup) {
    exitFullscreenCleanup()
    exitFullscreenCleanup = null
  }

  autoPictureInPicture.teardownAutoPictureInPicture()
  scrollMiniPlayer.teardownScrollMiniPlayer()

  controlBarWidth.releaseControlBarWidth()

  seekBarPreview.releaseChapterPreview()
  overflowMenuLayout.releaseOverflowMenu()
  controlsSetup.getCleanupControlStates()?.()
  controlsSetup.setCleanupControlStates(null)
  shortsControls.releaseShortsContextMenu()

  controlPanelLayout.destroyAdaptiveControlPanelLayout()

  const controls = ui?.getControls()
  controls?.removeEventListener('submenuopen', systemBars.handleSubMenuOpen)
  controls?.removeEventListener('submenuclose', systemBars.handleSubMenuClose)

  systemBars.releaseAndroidSystemBars()

  if (videoGeometry.videoResizeObserver) {
    videoGeometry.videoResizeObserver.disconnect()
  }

  playerControls.cleanUpCustomPlayerControls()

  if (!shortsNavigationSuspended.value) {
    mediaSession.releaseTabMedia()
  }

  sponsorBlock.skippedSponsorBlockSegments.value.forEach(segment => clearTimeout(segment.timeoutId))
  sponsorBlock.promptSponsorBlockSegments.value = []
  sponsorBlock.stopSponsorBlockToastTimer()
  sponsorBlock.clearSponsorBlockNotFoundRefetchTimeout()
  sponsorBlock.sponsorBlockMuteController.reset()

  window.removeEventListener('online', connectionStatus.onlineHandler)
  window.removeEventListener('offline', connectionStatus.offlineHandler)
  if (ui || player) {
    destroyPlayer().catch(error => {
      console.warn('Could not release an evicted Short player', error)
    })
  }
})

const shortsNavigation = useShortsNavigation({
  ...playerContext,
  playbackState,
  abRepeat,
  errors,
  mediaEvents,
  mediaSession,
  musicAudio,
  playbackSpeed,
  playerConfig,
  presentationModes,
  seeking,
  sponsorBlock,
  videoZoomGestures,
  getPlayerHandoffState,
  isTabPresented,
  mirrorVideo,
  musicMode,
  pauseWhenMuted,
  sleepTimer,
  videoHidden,
})

function isPaused() {
  return video.value.paused
}

/** Includes iOS Picture-in-Picture, which also counts while WebKit is starting it. */
function isInPictureInPicture() {
  return pictureInPictureActive.value || video.value?.webkitPresentationMode === 'picture-in-picture' ||
    isEnteringIosPictureInPicture(video.value)
}

/**
 * The media element reports 0 until a source has loaded media, which a stream
 * that fails right away never does, so it keeps the position it was loading from.
 */
function getCurrentTime() {
  if (!hasPlaybackPosition.value) return playbackState.sourceStartTime ?? video.value.currentTime
  return mediaEvents.hasLostMediaPosition(video.value) ? playbackState.lastMediaPosition : video.value.currentTime
}

/**
 * Where the latest source load starts, such as a reload after an error, for
 * failures before it has a playback position.
 * @returns {number | null}
 */
function getLoadStartTime() {
  return playbackState.sourceStartTime ?? null
}

/** Includes an end position that Shaka's duration backoff keeps short of `ended`. */
function hasEnded() {
  return playbackEnded.value
}

/** Whether playback starts over instead of ending, by looping or A-B repeat. */
function isRepeating() {
  return Boolean(video.value?.loop || abRepeat.abRepeatEnabled.value)
}

function getActiveCaption() {
  const active = player?.getTextTracks().find(track => track.active)
  if (!active) return null
  return captionTracks.captionSources.get(player)?.get(active.id) ??
    props.captions.find(caption => findMatchingTextTrack([active], caption)) ?? null
}

/** @returns {string | null} the SABR server URL, which redirects can change */
function getSabrUrl() {
  return requests.getSabrStream()?.getUrl() ?? null
}

/** The player's state for the player that replaces it after a reload or engine switch */
function getPlayerHandoffState() {
  // A failed initial load has not emitted playing yet. Preserve its pending
  // autoplay through recovery unless the user canceled it.
  const pendingAutoplay = video.value?.autoplay === true &&
    video.value.played.length === 0 && !playbackState.initialAutoplayCanceled
  const captionIndex = player?.getTextTracks().findIndex(caption => caption.active) ?? -1

  return {
    wasPlaying: !video.value?.paused || pendingAutoplay,
    captionIndex: captionIndex >= 0 ? captionIndex : null,
    captionTimingOffset: captionDisplay.getCaptionTimingOffset(),
    localCaptions: captionTracks.localCaptions.value,
    playbackRate: playbackSpeed.getCurrentPlaybackRate(),
    // The preferred quality, which the reloaded player limits again on metered and roaming networks.
    // Auto stays auto, as its fallback quality would become a fixed one.
    videoQuality: networkQuality.preferredVideoQuality.value < networkQuality.unlimitedVideoQuality.value && props.currentVideoQuality !== 'auto'
      ? `${networkQuality.unlimitedVideoQuality.value}`
      : qualitySelection.getActiveVariantQuality(),
    networkQualityLimitOverridden: networkQuality.networkQualityLimitOverridden.value,
    limitedConnection: getLimitedConnection(),
    loopEnabled: video.value?.loop === true,
    abRepeat: {
      start: abRepeat.abRepeatStart.value,
      end: abRepeat.abRepeatEnd.value,
      enabled: abRepeat.abRepeatEnabled.value
    },
    repeatStats: videoLoop.getRepeatStatsTracker()?.getState() ?? null
  }
}

/** Marks the next source switch as stream recovery, not as a queued copy of the video starting over */
function prepareRecoverySourceSwitch() {
  playbackSource.setRecoverySourceSwitch(true)
}

function retryStreaming() {
  if (!player) return false
  errors.setIgnoreErrors(false)
  errors.setSegmentTimeoutsStartedAt(null)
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
 *   startNextVideoInPortraitFullscreen: boolean,
 *   startNextVideoInFullscreenOrientation: 'portrait' | 'landscape' | null,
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
  requests.cancelPlayerRequestFilters()
  waitCountdown.clearSabrBackoffTimer()
  videoLoop.getRepeatStatsTracker()?.destroy()
  videoLoop.getRepeatStatsLoopObserver()?.disconnect()
  releaseVideoBindings()

  errors.setIgnoreErrors(true)
  playerVolume.cancelPendingVolumeUserSet()
  sponsorBlock.cancelSponsorBlockSkipSchedule()
  // Shaka may wait for active requests while destroying the player.
  if (process.env.SUPPORTS_LOCAL_API && requests.getSabrStream()) {
    requests.getSabrStream().cleanup()
    requests.getSabrAbortController()?.abort()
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
    startNextVideoInPortraitFullscreen: false,
    startNextVideoInFullscreenOrientation: null,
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
        // Not controls.isFullScreenEnabled(), which no longer knows iOS's
        // full-window fullscreen once its cleanup above restored Shaka's methods.
        startNextVideoInPortraitFullscreen: fullscreenOrientation.swipePortraitFullscreen.value && (presentation.isFullscreen.value || rotationFullscreen.androidRotationFullscreenShown.value),
        startNextVideoInFullscreenOrientation: presentation.isFullscreen.value || rotationFullscreen.androidRotationFullscreenShown.value
          ? fullscreenOrientation.chosenFullscreenOrientation.value
          : null,
        startNextVideoInFullwindow: presentation.fullWindowEnabled.value,
        startNextVideoInPip: isCurrentPlayerInPip,
        autoPictureInPictureState: isCurrentPlayerInPip
          ? autoPictureInPicture.getAutoPictureInPictureState()
          : null,
        dockedPanels: fullscreenPanels.getDockedPanelsForNextVideo()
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
  isFullscreen: presentation.isFullscreen,
  stopAutoplay: nextVideoCountdown.stopAutoplay,
  hasLoaded,
  hasPlaybackPosition,
  scrollMiniPlayerActive: scrollMiniPlayer.scrollMiniPlayerActive,
  presentedOutsideTab,
  getMiniPlayerHandoffHeight,
  exitPresentationModes: presentationModes.exitPresentationModes,

  isPaused,
  isPlaybackIntended: playbackIntent.isPlaybackIntended,
  isInPictureInPicture,
  play: playbackIntent.play,
  pause: playbackIntent.pause,
  suspendForShortsNavigation: shortsNavigation.suspendForShortsNavigation,
  captureShortsFrame: shortsNavigation.captureShortsFrame,
  getCurrentTime,
  getLoadStartTime,
  hasEnded,
  isRepeating,
  getCurrentPlaybackRate: playbackSpeed.getCurrentPlaybackRate,
  setCurrentTime: seeking.setCurrentTime,
  getPlayerHandoffState,
  getSabrUrl,
  deferErrorUntilActivated: shortsNavigation.deferErrorUntilActivated,
  getActiveCaption,
  retryStreaming,
  prepareRecoverySourceSwitch,
  setDockedPanel: fullscreenPanels.setDockedPanel,
  reopenClosingDockPanel: fullscreenPanels.reopenClosingDockPanel,
  dismissFullscreenTranscript: fullscreenPanels.dismissFullscreenTranscript,
  closeChaptersOverlay: chaptersOverlay.closeChaptersOverlay,
  toggleSponsorBlockInfo: sponsorBlock.toggleSponsorBlockInfo,
  closeSponsorBlockInfo: sponsorBlock.closeSponsorBlockInfo,
  refreshSponsorBlockInfo: sponsorBlock.refreshSponsorBlockInfo,
  skipSponsorBlockInfoSegment: sponsorBlock.skipSponsorBlockInfoSegment,
  voteOnSponsorBlockInfoSegment: sponsorBlock.voteOnSponsorBlockInfoSegment,
  changeSponsorBlockInfoSegmentCategory: sponsorBlock.changeSponsorBlockInfoSegmentCategory,
  copyAndDownvoteSponsorBlockInfoSegment: sponsorBlock.copyAndDownvoteSponsorBlockInfoSegment,
  copyChapterTimestamp: chaptersOverlay.copyChapterTimestamp,
  toggleChapterLoop: chapterLoop.toggleChapterLoop,
  destroyPlayer
})

const voiceOverTranslationState = voiceOver.voiceOverTranslation.state

/** Disconnects the video from everything it was bound to while mounting. */
function releaseVideoBindings() {
  screenWakeBinding?.destroy()
  screenWakeBinding = null
  platformFullscreen.releasePlatformFullscreen()
  captionDisplay.releaseCaptions()
}
</script>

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
