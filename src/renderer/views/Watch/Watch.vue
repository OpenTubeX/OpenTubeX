<template>
  <div
    ref="videoLayout"
    class="videoLayout"
    :class="{
      ambientModeActive,
      isLoading,
      shortsPlayerActive: customShortsPlayerActive,
      useTheatreMode: isLoading
        ? (loadingTheatreMode ?? (defaultViewingMode === 'theatre'))
        : useTheatreMode,
      noSidebar
    }"
    @toggle="handleFullscreenHostToggle"
  >
    <!-- Suppress the compatibility click after dragging; keyboard navigation is handled on the document. -->
    <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
    <div
      v-if="(isFamilyFriendly !== false || !showFamilyFriendlyOnly)"
      class="videoArea"
      :style="customShortsPlayerActive
        ? {
          '--shorts-aspect-ratio': videoAspectRatio,
          '--shorts-player-width': `${shortsPlayerWidth}px`,
          '--shorts-player-height': `${shortsPlayerHeight}px`
        }
        : undefined"
      @wheel="shortsNavigation.handleWheel"
      @pointerdown.capture="shortsNavigation.handlePointerDown"
      @pointermove.capture="shortsNavigation.handlePointerMove"
      @pointerup.capture="shortsNavigation.handlePointerUp"
      @pointercancel.capture="shortsNavigation.handlePointerCancel"
      @lostpointercapture="shortsNavigation.handlePointerCancel"
      @click.capture="shortsNavigation.handleClick"
    >
      <FtFixedBackground />
      <div class="videoAreaMargin">
        <div
          ref="shortsSwipeViewport"
          class="shortsSwipeViewport"
          :class="{
            shortsSwipeActive: shortsNavigation.state.pointer?.dragging || shortsNavigation.state.settling,
            shortsSwipeExpanded: shortsNavigation.state.presentationTarget !== null
          }"
        >
          <div
            v-if="isLoading && customShortsPlayerActive"
            class="videoPlayer videoPlayerPlaceholder shortsPlayerPlaceholder"
            data-tab-loading-indicator
          >
            <FtRetryImage
              v-if="shortsNavigation.state.transitionPreview"
              :src="shortsNavigation.state.transitionPreview"
              class="shortsTransitionPreview"
              :class="{
                shortsTransitionNext: shortsNavigation.state.transitionDirection > 0,
                shortsTransitionPrevious: shortsNavigation.state.transitionDirection < 0
              }"
              alt=""
            />
            <div
              v-else
              class="shortsSkeleton"
              aria-hidden="true"
            >
              <div class="shortsSkeletonControls">
                <div class="shortsSkeletonControlGroup">
                  <span class="ft-shimmer" />
                  <span class="shortsSkeletonVolume ft-shimmer" />
                </div>
                <div class="shortsSkeletonControlGroup">
                  <span class="ft-shimmer" />
                  <span class="ft-shimmer" />
                </div>
              </div>
              <span class="shortsSkeletonSeek ft-shimmer" />
            </div>
            <div
              v-if="waitingForConnection"
              class="connectionWaitNotice"
              role="status"
            >
              <span>{{ $t('Video.Waiting For Connection') }}</span>
              <FtButton
                background-color="var(--primary-color)"
                text-color="var(--text-with-main-color)"
                :aria-disabled="retryingConnection"
                :aria-busy="retryingConnection"
                @click="retryConnection"
              >
                <FtIcon
                  :icon="['fas', 'arrows-rotate']"
                  :spin="retryingConnection"
                  aria-hidden="true"
                />
                {{ $t('Video.Retry Now') }}
              </FtButton>
            </div>
            <ft-loader
              v-else
              compact
              class="videoPlayerPlaceholderLoader"
              :tab-loading-indicator="false"
            />
          </div>
          <div
            v-else-if="isLoading"
            class="videoPlayer videoPlayerPlaceholder ft-shimmer"
            :class="{ fullWindowCover: loadingInFullWindow }"
            data-tab-loading-indicator
          >
            <div
              v-if="waitingForConnection"
              class="connectionWaitNotice"
              role="status"
            >
              <span>{{ $t('Video.Waiting For Connection') }}</span>
              <FtButton
                background-color="var(--primary-color)"
                text-color="var(--text-with-main-color)"
                :aria-disabled="retryingConnection"
                :aria-busy="retryingConnection"
                @click="retryConnection"
              >
                <FtIcon
                  :icon="['fas', 'arrows-rotate']"
                  :spin="retryingConnection"
                  aria-hidden="true"
                />
                {{ $t('Video.Retry Now') }}
              </FtButton>
            </div>
            <ft-loader
              v-else
              compact
              class="videoPlayerPlaceholderLoader"
              :tab-loading-indicator="false"
            />
          </div>
          <div
            v-else-if="streamPlaceholderShown"
            class="videoPlayer videoPlayerPlaceholder streamPlaceholder"
            :class="{ shortsPlayerPlaceholder: customShortsPlayerActive, fullWindowCover: loadingInFullWindow }"
            data-tab-loading-indicator
          >
            <FtRetryImage
              v-if="thumbnail"
              :src="thumbnail"
              class="videoThumbnail"
              alt=""
            />
            <div class="streamPlaceholderOverlay">
              <ft-loader
                inline
                class="streamPlaceholderSpinner"
              />
              <span class="streamPlaceholderText">{{ ytDlpStreamsPending ? $t("Video.Fetching Streams") : $t("Theme Discovery.Loading") }}</span>
            </div>
          </div>
          <KeepAlive
            :key="customShortsPlayerActive ? 'shorts' : 'watch'"
            :max="customShortsPlayerActive ? 4 : 1"
            :include="customShortsPlayerActive ? undefined : []"
          >
            <ft-shaka-video-player
              v-if="playerReady && (!isUpcoming || playabilityStatus === 'OK') && !errorMessage"
              :key="customShortsPlayerActive ? `short:${videoId}:${shortsPlayerReloads[videoId] ?? 0}` : `watch:${playerLoadGeneration}`"
              ref="player"
              :manifest-src="manifestSrc"
              :manifest-mime-type="manifestMimeType"
              :playback-engine="activePlaybackEngine"
              :sabr-data="sabrData"
              :legacy-formats="legacyFormats"
              :playback-source-key="playbackSourceKey"
              :local-file-playback="localFilePlayback"
              :start-time="startTimeSeconds"
              :captions="captions"
              :caption-translations="captionTranslations"
              :storyboard-src="videoStoryboardSrc"
              :annotations="videoAnnotations"
              :hide-annotations="hideEndScreenAnnotations"
              :end-screen-recommendations="endScreenRecommendations"
              :format="activeFormat"
              :thumbnail="thumbnail"
              :video-id="videoId"
              :playlist-id="playlistId"
              :chapters="videoChapters"
              :popularity-markers="videoPopularity"
              :current-chapter-index="videoCurrentChapterIndex"
              :chapters-kind="videoChaptersKind"
              :chapters-src="chaptersSrc"
              :title="videoTitle"
              :display-title="displayVideoTitle"
              :channel-name="channelName"
              :channel-thumbnail="channelThumbnail"
              :artist="musicPlayerArtist"
              :music-media-type="musicMediaType"
              :theatre-possible="theatreTogglePossible"
              :use-theatre-mode="useTheatreMode"
              :autoplay-possible="autoplayPossible"
              :autoplay-enabled="autoplayEnabled"
              :autoplay-toggle-enabled="autoplayToggleEnabled"
              :autoplay-requested="queuedPlaybackVideoId === videoId"
              :opened-in-background="openedInBackground"
              :autoplay-countdown="autoplayCountdown"
              :up-next-video="upNextPromptVideo"
              :auto-open-chapters="autoOpenChapters"
              :sidebar-chapters-open="showSidebarChapters"
              :watching-playlist="watchingPlaylist"
              :can-skip-next="canSkipToNextVideo"
              :can-skip-previous="canSkipToPreviousVideo"
              :vr-projection="vrProjection"
              :loudness-db="loudnessDb"
              :audio-format-loudness-db="audioFormatLoudnessDb"
              :start-in-fullscreen="startNextVideoInFullscreen"
              :start-in-portrait-fullscreen="startNextVideoInPortraitFullscreen"
              :start-fullscreen-orientation="startNextVideoInFullscreenOrientation"
              :start-in-fullwindow="startNextVideoInFullwindow"
              :start-in-pip="startNextVideoInPip"
              :mini-player-start-height="miniPlayerStartHeight"
              :auto-picture-in-picture-state="nextVideoAutoPictureInPictureState"
              :start-with-docked-panels="startNextVideoWithDockedPanels"
              :queue-available="$store.getters.getWatchQueueLength > 0 && (isFamilyFriendly !== false || !showFamilyFriendlyOnly)"
              :recommendations-available="fullscreenRecommendationsAvailable"
              :download-available="downloadAvailable"
              :channel-id="channelId"
              :playlist-video-data="addToPlaylistVideoData"
              :published="videoPublished"
              :is-live="isLivePlayback"
              :is-live-dvr-enabled="isLiveDvrEnabled"
              :is-upcoming="isUpcoming"
              :transcript-open="phonePanelsEnabled ? mobilePanel === 'transcript' : showTranscript"
              :sponsor-block-info-open="showSidebarSponsorBlock"
              :video-is-music="isMusicVideo"
              :current-playback-rate="currentPlaybackRate"
              :current-video-quality="currentVideoQuality"
              :delay-load-until-unix="adEndTimeUnixMs"
              :sponsor-block-auto-skip-disabled="sponsorBlockAutoSkipDisabled"
              :sponsor-block-channel-whitelisted="isSponsorBlockChannelWhitelisted"
              :comments-available="commentsAvailable"
              :offline="isOffline"
              :live-chat-available="liveChatAvailable"
              :quick-bookmark-enabled="isQuickBookmarkEnabled"
              :quick-bookmarked="isCurrentVideoQuickBookmarked"
              :quick-bookmark-title="quickBookmarkIconText"
              :quick-bookmark-icon="quickBookmarkIcon"
              :paid-promotion="showPaidPromotion"
              :paid-promotion-duration-ms="paidPromotionDurationMs"
              :resume-playback-after-sabr-reload="resumePlaybackAfterSabrReload"
              :suppress-autoplay-after-sabr-reload="suppressAutoplayAfterSabrReload"
              :player-handoff-state="playerHandoffState"
              :picked-audio-track="pickedAudioTracks.get(videoId) ?? null"
              :stream-recovery-notice="streamRecoveryNotice"
              :waiting-for-connection="waitingForPlaybackConnection"
              :pause-for-stream-recovery="streamRecoveryNotice !== null && streamRecoveryPausesPlayback"
              :shorts-player="customShortsPlayerActive"
              :shorts-phone-panels="shortsPhonePanelsEnabled"
              :shorts-metadata-open="shortsMetadataOpen"
              :shorts-aspect-ratio="videoAspectRatio"
              :video-aspect-ratio="videoAspectRatio"
              :downloaded="isDownloaded"
              class="videoPlayer"
              @error="handlePlayerError"
              @loaded="handleVideoLoaded"
              @timeupdate="handleTimeUpdate"
              @play="handleVideoPlay"
              @playing="handleVideoPlaying"
              @terminal-outro-started="handleTerminalOutroStarted"
              @ended="handlePlayerEnded"
              @pause="handleVideoPause"
              @seeking="handlePlayerSeeking"
              @viewer-seek="engageHistory"
              @toggle-theatre-mode="toggleTheatreMode"
              @toggle-autoplay="toggleAutoplay"
              @autoplay-cancel="abortAutoplayCountdown"
              @autoplay-play-now="playNextVideoNow"
              @up-next-play="playUpNextVideo"
              @playback-rate-updated="updatePlaybackRate"
              @playback-rate-controls-change="shown => playbackRateAdjustable = shown"
              @playback-rate-user-set="value => handleChannelPreferenceUserSet('playbackSpeed', value)"
              @save-channel-playback-speed="saveChannelPreferenceManually('playbackSpeed')"
              @video-quality-updated="updateVideoQuality"
              @video-quality-user-set="handleVideoQualityUserSet"
              @audio-track-updated="value => currentAudioTrack = value"
              @audio-track-user-set="handleAudioTrackUserSet"
              @subtitles-state-updated="updateSubtitlesState"
              @subtitles-state-user-set="handleSubtitlesStateUserSet"
              @volume-updated="updateVolume"
              @volume-user-set="handleVolumeUserSet"
              @skip-to-next="handleSkipToNext"
              @skip-to-prev="handleSkipToPrev"
              @player-reload-requested="onPlayerReloadRequested"
              @sabr-attestation-failed="onSabrAttestationFailed"
              @resume-playback-after-sabr-reload-done="onResumePlaybackAfterSabrReloadDone"
              @stream-recovery-notice-dismiss="streamRecoveryNotice = null"
              @dock-panel-change="handleDockPanelChange"
              @toggle-transcript="toggleTranscript"
              @open-download="openVideoDownloadPrompt"
              @toggle-quick-bookmark="toggleCurrentVideoQuickBookmarked"
              @chapters-overlay-change="handleChaptersOverlayChange"
              @chapter-thumbnails-change="handleChapterThumbnailsChange"
              @looped-chapter-change="videoLoopedChapterIndex = $event"
              @sponsorblock-info-change="handleSponsorBlockInfoChange"
              @toggle-shorts-metadata="toggleShortsMetadata"
              @open-phone-panel="openShortsPhonePanel"
              @tv-back="leaveTvPlayback"
            >
              <template
                v-if="tvLayout && tvUpNextAvailable"
                #tv-up-next
              >
                <WatchTvUpNext
                  :video-id="videoId"
                  :queued-videos="$store.getters.getWatchQueue"
                  :playlist-videos="watchingPlaylist ? upcomingPlaylistVideos : []"
                  :playlist-id="playlistId"
                  :playlist-type="playlistType"
                  :recommendations="tvUpNextRecommendations"
                  @pause-player="pausePlayer"
                />
              </template>
              <template #shorts-fullscreen-metadata>
                <div class="shortsFullscreenMetadataContent">
                  <FtPaidPromotionBadge
                    v-if="showPaidPromotion"
                    class="shortsPaidPromotion"
                  />
                  <div class="shortsFullscreenChannelRow">
                    <component
                      :is="disableChannelLinks ? 'span' : 'router-link'"
                      v-if="!hideUploader && channelId"
                      class="shortsFullscreenChannel"
                      :to="disableChannelLinks ? undefined : `/channel/${channelId}`"
                      :data-tab-title="channelName || null"
                      :data-tab-avatar="channelThumbnail || null"
                      @click="openShortsChannel"
                      @auxclick="openShortsChannel"
                    >
                      <FtRetryImage
                        v-if="channelThumbnail"
                        :fallback-icon="['fas', 'circle-user']"
                        :src="channelThumbnail"
                        class="shortsFullscreenChannelThumbnail"
                        alt=""
                      />
                      <span dir="auto">{{ channelName }}</span>
                      <FtVerifiedBadge
                        :verified="channelVerified"
                        :artist="channelVerifiedArtist"
                      />
                    </component>
                    <FtSubscribeButton
                      v-if="!hideUnsubscribeButton"
                      :channel-id="channelId"
                      :channel-name="channelName"
                      :channel-thumbnail="channelThumbnail"
                      :subscription-count-text="channelSubscriptionCountText"
                    />
                  </div>
                  <h1 class="shortsFullscreenTitle">
                    <button
                      type="button"
                      class="shortsFullscreenTitleButton"
                      dir="auto"
                      :aria-label="`${$t('Video.Metadata')}: ${displayVideoTitle}`"
                      :aria-expanded="fullscreenDocks.metadata.open"
                      @click="toggleShortsMetadata"
                    >
                      {{ displayVideoTitle }}
                    </button>
                  </h1>
                </div>
              </template>
            </ft-shaka-video-player>
          </KeepAlive>
          <Teleport
            :to="shortsNavigation.state.presentationTarget || 'body'"
            :disabled="shortsNavigation.state.presentationTarget === null"
          >
            <div
              v-if="shortsNavigation.state.preview"
              class="shortsSwipePreview"
              aria-hidden="true"
            >
              <FtRetryImage
                :src="shortsNavigation.state.preview"
                alt=""
              />
            </div>
          </Teleport>
          <div
            v-if="!isLoading && (isUpcoming || errorMessage)"
            class="videoPlayer"
            :class="{ videoPlayerError: errorMessage }"
          >
            <FtRetryImage
              v-if="!isUpcoming || playabilityStatus !== 'OK'"
              :src="thumbnail"
              class="videoThumbnail"
              alt=""
            />
            <div
              v-if="isUpcoming"
              class="premiereDate"
              :class="{trailer: isUpcoming && playabilityStatus === 'OK'}"
            >
              <ft-icon
                :icon="['fas', 'satellite-dish']"
                class="premiereIcon"
              />
              <p
                v-if="upcomingTimestamp !== null && !hasScheduledPremiereStarted"
                class="premiereText"
              >
                <span
                  class="premiereTextTimeLeft"
                >
                  {{ $t("Video.Premieres") }} {{ displayedUpcomingTimeLeft }}
                </span>
                <br>
                <span
                  class="premiereTextTimestamp"
                >
                  {{ upcomingTimestamp }}
                </span>
              </p>
              <p
                v-else
                class="premiereText"
              >
                {{ $t("Video.Starting soon, please refresh the page to check again") }}
              </p>
              <button
                v-if="canToggleLiveReminder"
                type="button"
                class="liveReminderButton"
                :class="{ active: liveReminderActive }"
                :disabled="liveReminderLoading"
                :aria-pressed="liveReminderActive"
                @click="toggleLiveReminder"
              >
                <ft-icon :icon="['fas', 'calendar-days']" />
                {{ liveReminderActive ? $t('Video.Notification on') : $t('Video.Notify me') }}
              </button>
            </div>
            <div
              v-else-if="errorMessage"
              ref="errorContainer"
              v-overlay-scrollbars
              class="errorContainer"
            >
              <div
                class="errorWrapper"
              >
                <div
                  class="errorIconShape"
                  :class="{ errorIconShapeCustom: customErrorIcon }"
                >
                  <ft-icon
                    :icon="customErrorIcon || ['fas', 'circle-exclamation']"
                    aria-hidden="true"
                    class="errorIcon"
                  />
                </div>
                <div class="errorContent">
                  <p
                    class="errorMessage"
                  >
                    {{ errorMessage }}
                  </p>
                  <p
                    v-if="restrictedPlaybackError !== null && !hasConfiguredRestrictedPlaybackAuthentication"
                    class="restrictedPlaybackHint"
                  >
                    {{ $t('Video.Configure Restricted Playback Cookies Hint') }}
                  </p>
                  <div
                    v-if="canRetryWithYouTubeAccount || canTryRestrictedPlaybackWithCookies || canRetryWithOtherPlaybackEngine"
                    class="errorActions"
                  >
                    <FtButton
                      v-if="canRetryWithYouTubeAccount"
                      class="errorActionButton"
                      :label="$t('Video.Retry With YouTube Account')"
                      :icon="['fas', 'circle-user']"
                      :text-color="null"
                      :background-color="null"
                      @click="retryWithYouTubeAccount"
                    />
                    <FtButton
                      v-if="canTryRestrictedPlaybackWithCookies"
                      class="errorActionButton"
                      :label="$t('Video.Try With Configured Cookies')"
                      :icon="['fas', 'cookie']"
                      :text-color="null"
                      :background-color="null"
                      @click="tryRestrictedPlaybackWithCookies"
                    />
                    <FtButton
                      v-if="canRetryWithOtherPlaybackEngine"
                      class="errorActionButton"
                      :label="retryWithOtherPlaybackEngineLabel"
                      :icon="['fas', 'arrows-rotate']"
                      :text-color="null"
                      :background-color="null"
                      @click="retryWithOtherPlaybackEngine"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div
            v-if="!isLoading && isPaidTrailer && !errorMessage"
            class="premiereDate trailer"
            role="note"
          >
            <ft-icon
              :icon="['fas', 'film']"
              class="premiereIcon"
            />
            <p class="premiereText">
              <span class="premiereTextTimeLeft">{{ $t('Video.PaidContentTrailer') }}</span>
              <br>
              <span class="premiereTextTimestamp">{{ paidTrailerMessage }}</span>
            </p>
          </div>
        </div>
        <div
          v-if="customShortsPlayerActive"
          class="shortsExternalMetadata"
          :class="{ shortsMetadataSkeleton: isLoading }"
        >
          <template v-if="isLoading">
            <div class="shortsSkeletonChannelRow">
              <span class="shortsSkeletonAvatar ft-shimmer" />
              <span class="shortsSkeletonChannel ft-shimmer" />
              <span
                v-if="!hideUnsubscribeButton"
                class="shortsSkeletonSubscribe ft-shimmer"
              />
            </div>
            <span class="shortsSkeletonTitle ft-shimmer" />
          </template>
          <template v-else>
            <FtPaidPromotionBadge
              v-if="showPaidPromotion"
              class="shortsPaidPromotion"
            />
            <div
              v-if="watchNextPending && !channelThumbnail && !hideUploader"
              class="shortsSkeletonChannelRow"
              aria-hidden="true"
            >
              <span class="shortsSkeletonAvatar ft-shimmer" />
              <span class="shortsSkeletonChannel ft-shimmer" />
              <span
                v-if="!hideUnsubscribeButton"
                class="shortsSkeletonSubscribe ft-shimmer"
              />
            </div>
            <div
              v-else-if="!isPrivateVideo"
              class="shortsChannelRow"
            >
              <component
                :is="disableChannelLinks ? 'span' : 'router-link'"
                v-if="!hideUploader && channelId"
                class="shortsExternalChannel"
                :to="disableChannelLinks ? undefined : `/channel/${channelId}`"
                :data-tab-title="channelName || null"
                :data-tab-avatar="channelThumbnail || null"
                @click="openShortsChannel"
                @auxclick="openShortsChannel"
              >
                <FtRetryImage
                  v-if="channelThumbnail"
                  :fallback-icon="['fas', 'circle-user']"
                  :src="channelThumbnail"
                  class="shortsExternalChannelThumbnail"
                  alt=""
                />
                <span dir="auto">{{ channelName }}</span>
                <FtVerifiedBadge
                  :verified="channelVerified"
                  :artist="channelVerifiedArtist"
                />
              </component>
              <FtSubscribeButton
                v-if="!hideUnsubscribeButton"
                :channel-id="channelId"
                :channel-name="channelName"
                :channel-thumbnail="channelThumbnail"
                :subscription-count-text="channelSubscriptionCountText"
              />
            </div>
          </template>
          <h1
            v-if="!isLoading && !isPrivateVideo"
            class="shortsExternalTitle"
          >
            <button
              type="button"
              class="shortsExternalTitleButton"
              dir="auto"
              :aria-label="`${$t('Video.Metadata')}: ${displayVideoTitle}`"
              :aria-expanded="shortsMetadataOpen"
              @click="toggleShortsMetadata"
            >
              {{ displayVideoTitle }}
            </button>
          </h1>
          <RouterLink
            v-if="!isLoading && shortsLinkedVideo?.videoId"
            class="shortsLinkedVideo"
            :to="`/watch/${shortsLinkedVideo.videoId}`"
            :title="shortsLinkedVideo.title"
            :data-tab-title="shortsLinkedVideo.title || null"
            @click="openShortsLinkedVideo"
            @auxclick="openShortsLinkedVideo"
          >
            <ft-icon :icon="['fas', 'play']" />
            <span dir="auto">{{ shortsLinkedVideo.title }}</span>
          </RouterLink>
        </div>
        <div
          v-if="customShortsPlayerActive"
          ref="shortsActionRail"
          v-overlay-scrollbars
          class="shortsActionRail"
          :class="{ shortsActionRailSkeleton: isLoading }"
        >
          <div
            v-if="hasPreviousSubscriptionShort || hasNextSubscriptionShort"
            class="shortsNavigation"
          >
            <button
              type="button"
              class="shortsNavigationButton"
              :disabled="!hasPreviousSubscriptionShort"
              :aria-label="$t('Video.Previous')"
              :title="$t('Video.Previous')"
              @click="shortsNavigation.navigate(-1)"
            >
              <ft-icon :icon="['fas', 'arrow-up']" />
            </button>
            <button
              type="button"
              class="shortsNavigationButton"
              :disabled="!hasNextSubscriptionShort"
              :aria-label="$t('Video.Next')"
              :title="$t('Video.Next')"
              @click="shortsNavigation.navigate(1)"
            >
              <ft-icon :icon="['fas', 'arrow-down']" />
            </button>
          </div>
          <template v-if="isLoading">
            <div
              v-for="index in shortsActionSkeletonCount"
              :key="index"
              class="shortsAction shortsActionSkeleton"
            >
              <span class="ft-shimmer" />
            </div>
            <span class="shortsSkeletonSound ft-shimmer" />
          </template>
          <div
            v-if="!isLoading && !isPrivateVideo"
            class="shortsAction shortsComponentAction shortsMetadataAction"
            :class="{ active: shortsMetadataOpen }"
          >
            <FtIconButton
              :title="$t('Video.Metadata')"
              :icon="['fas', 'circle-info']"
              :aria-expanded="shortsMetadataOpen"
              theme="base"
              @click="toggleShortsMetadata"
            />
            <span>{{ $t('Video.Metadata') }}</span>
          </div>
          <div
            v-if="!isLoading && commentsAvailable"
            class="shortsAction shortsComponentAction shortsCommentsAction"
            :class="{ active: shortsCommentsOpen }"
          >
            <FtIconButton
              :title="shortsCommentsText"
              :icon="['fas', 'message']"
              :aria-pressed="shortsCommentsOpen"
              theme="base"
              @click="toggleShortsComments"
            />
            <span>{{ shortsCommentsText }}</span>
          </div>
          <div
            v-if="!isLoading && !isLive && !isUpcoming && transcriptAvailable"
            class="shortsAction shortsComponentAction"
            :class="{ active: showTranscript }"
          >
            <FtIconButton
              :title="showTranscript
                ? $t('Video.Transcript.Hide')
                : $t('Video.Transcript.Show')"
              :icon="['fas', 'file-lines']"
              :aria-pressed="showTranscript"
              theme="base"
              @click="toggleTranscript"
            />
            <span>{{ $t('Video.Transcript.Title') }}</span>
          </div>
          <div
            v-if="!isLoading && !isPrivateVideo && useSponsorBlock && !isUpcoming"
            class="shortsAction shortsComponentAction"
            :class="{ active: showSidebarSponsorBlock }"
          >
            <FtIconButton
              :title="$t('Video.Player.SponsorBlock.OpenInfoPanel')"
              :icon="['fas', 'shield-halved']"
              :aria-pressed="showSidebarSponsorBlock"
              theme="base"
              @click="toggleSponsorBlockInfo"
            />
            <span>{{ $t('Settings.SponsorBlock Settings.SponsorBlock Settings') }}</span>
          </div>
          <div
            v-if="!isLoading && !isPrivateVideo && !hideSharingActions"
            class="shortsAction shortsComponentAction"
          >
            <FtShareButton
              :id="videoId"
              :get-timestamp="getTimestamp"
              :playlist-id="playlistId"
              dropdown-position-y="top"
              dropdown-portal
            />
            <span>{{ $t('Share.Share Video') }}</span>
          </div>
          <div
            v-if="!isLoading && !isPrivateVideo && showPlaylists && !isUpcoming"
            class="shortsAction shortsComponentAction"
          >
            <FtIconButton
              :title="$t('User Playlists.Add to Playlist')"
              :icon="isInAnyPlaylist ? ['fac', 'playlist-check'] : ['fac', 'playlist-add']"
              force-dropdown
              dropdown-portal
              mobile-sheet
              dropdown-position-x="left"
              dropdown-position-y="top"
            >
              <FtAddToPlaylistDropdown :video-data="addToPlaylistVideoData" />
            </FtIconButton>
            <span>{{ $t('User Playlists.Add to Playlist') }}</span>
          </div>
          <div
            v-if="!isLoading && !isPrivateVideo && isQuickBookmarkEnabled"
            class="shortsAction shortsComponentAction shortsQuickBookmark"
            :class="{ shortsQuickBookmarked: isCurrentVideoQuickBookmarked }"
          >
            <FtIconButton
              :title="quickBookmarkIconText"
              :icon="quickBookmarkIcon"
              :theme="isCurrentVideoQuickBookmarked ? 'favorite' : 'base'"
              @click="toggleCurrentVideoQuickBookmarked"
            />
            <span>{{ quickBookmarkIconText }}</span>
          </div>
          <component
            :is="disableChannelLinks ? 'span' : 'router-link'"
            v-if="!isLoading && channelId && channelThumbnail"
            class="shortsSoundThumbnail"
            :to="disableChannelLinks ? undefined : `/channel/${channelId}`"
            :data-tab-title="channelName || null"
            :data-tab-avatar="channelThumbnail || null"
            :title="channelName"
            @click="openShortsChannel"
            @auxclick="openShortsChannel"
          >
            <FtRetryImage
              :fallback-icon="['fas', 'circle-user']"
              :src="channelThumbnail"
              alt=""
            />
          </component>
        </div>
        <button
          v-if="customShortsPlayerActive && nextSubscriptionShortThumbnail"
          type="button"
          class="shortsNextPreview"
          :style="{ '--shorts-next-thumbnail': `url(${nextSubscriptionShortThumbnail})` }"
          :aria-label="$t('Video.Next')"
          @click="shortsNavigation.navigate(1)"
        />
      </div>
      <div
        v-if="customShortsPlayerActive"
        ref="shortsCommentsTarget"
        class="shortsCommentsPanel"
        :class="{ shortsCommentsPanelOpen }"
      />
      <FtPhonePanel
        :enabled="shortsPhonePanelsEnabled"
        :open="mobilePanel === 'metadata'"
        :title="$t('Video.Metadata')"
        :icon="['fas', 'circle-info']"
        @close="closeShortsPhonePanel"
      >
        <div
          v-if="customShortsPlayerActive"
          class="shortsAuxPanel"
          :class="{ shortsAuxPanelOpen, shortsPhoneSheetContent: shortsPhonePanelsEnabled }"
        >
          <div
            v-if="shortsMetadataOpen && !shortsPhonePanelsEnabled"
            class="shortsAuxPanelHeader"
          >
            <h2>
              <ft-icon :icon="['fas', 'circle-info']" />
              {{ $t('Video.Metadata') }}
            </h2>
            <button
              type="button"
              class="shortsAuxPanelClose"
              :aria-label="$t('Video.Close Metadata')"
              :title="$t('Video.Close Metadata')"
              @click="toggleShortsMetadata"
            >
              <ft-icon :icon="['fas', 'xmark']" />
            </button>
          </div>
          <div
            ref="shortsAuxPanelTarget"
            v-overlay-scrollbars="!shortsPhonePanelsEnabled"
            class="shortsAuxPanelTarget"
          >
            <watch-video-info
              v-if="shortsMetadataOpen && !isLoading"
              :id="videoId"
              :title="videoTitle"
              :display-title="displayVideoTitle"
              :can-show-original-title="deArrowTitle !== null"
              :showing-original-title="showOriginalTitle"
              :channel-id="channelId"
              :channel-name="channelName"
              :channel-verified="channelVerified"
              :channel-verified-artist="channelVerifiedArtist"
              :channel-thumbnail="channelThumbnail"
              :channel-collaborators="channelCollaborators"
              :metadata-pending="watchNextPending"
              :published="videoPublished"
              :premiere-date="premiereDate"
              :subscription-count-text="channelSubscriptionCountText"
              :offline="isOffline"
              :like-count="videoLikeCount"
              :dislike-count="videoDislikeCount"
              :category="videoCategory"
              :view-count="videoViewCount"
              :get-timestamp="getTimestamp"
              :is-live-content="isLiveContent"
              :is-live="isLive"
              :is-upcoming="isUpcoming"
              :download-available="downloadAvailable"
              :can-change-playback-engine="canChangePlaybackEngine"
              :playlist-id="playlistId"
              :get-playlist-state="getPlaylistState"
              :length-seconds="videoLengthSeconds"
              :video-thumbnail="thumbnail"
              :metadata-history="videoMetadataHistory"
              :in-user-playlist="!!selectedUserPlaylist"
              :is-unlisted="isUnlisted"
              :is-age-restricted="isFamilyFriendly === false"
              :has-ai-generated-content="hasAiGeneratedContent"
              :sponsor-block-full-video-category="sponsorBlockFullVideoCategory"
              :active-format="activeFormat"
              :playback-engine="activePlaybackEngine"
              :playback-engine-version="activePlaybackEngineVersion"
              :playback-engine-selection="playbackEngineSelection"
              :stream-type="playbackStreamType"
              :dash-available="dashFormatAvailable"
              :legacy-available="legacyFormatAvailable"
              :audio-available="audioFormatAvailable"
              :local-file-playback="localFilePlayback"
              :local-playback-downloads="localPlaybackDownloads"
              :can-save-watched-progress="canSaveWatchProgress"
              :current-playback-rate="currentPlaybackRate"
              :playback-rate-adjustable="playbackRateAdjustable"
              :current-video-quality="currentVideoQuality"
              :current-audio-track="currentAudioTrack"
              :current-subtitles-state="currentSubtitlesState"
              :current-volume="currentVolume"
              :sponsor-block-panel-open="showSidebarSponsorBlock"
              :sponsor-block-available="useSponsorBlock"
              :transcript-open="phonePanelsEnabled ? mobilePanel === 'transcript' : showTranscript"
              :transcript-available="transcriptAvailable"
              channel-setting-dropdown-portal
              hide-share-button
              hide-playlist-actions
              hide-fullscreen-dock-actions
              class="watchVideo"
              @change-format="handleFormatChange"
              @change-playback-engine="handlePlaybackEngineChange"
              @use-local-source="useLocalPlaybackSource"
              @use-online-source="useOnlinePlaybackSource"
              @pause-player="pausePlayer"
              @toggle-original-title="showOriginalTitle = !showOriginalTitle"
              @open-download="openVideoDownloadPrompt"
              @save-watched-progress="handleWatchProgressManualSave"
              @save-channel-preference="saveChannelPreferenceManually"
            />
            <WatchVideoInfoPanels
              v-if="shortsMetadataOpen && !isLoading && infoPanels"
              :panels="infoPanels"
              class="watchVideo"
            />
            <watch-video-description
              v-if="shortsMetadataOpen && !isLoading && videoDescriptionMode !== 'hide'"
              :description="videoDescription"
              :description-html="videoDescriptionHtml"
              :tags="videoTags"
              :license="license"
              :content-disclosures="contentDisclosures"
              :games="videoGames"
              :sections="videoDescriptionSections"
              :music-tracks="videoMusicTracks"
              always-expanded
              class="watchVideo"
              @timestamp-event="changeTimestamp"
            />
            <WatchVideoSummary
              v-if="shortsMetadataOpen && !isLoading && aiVideoSummaryMode !== 'hide' && videoSummary.length"
              :key="videoId"
              :paragraphs="videoSummary"
              :expanded="aiVideoSummaryMode === 'expanded'"
              class="watchVideo"
              @toggle="clampShortsAuxPanelScroll"
            />
            <watch-video-sponsor-block
              v-if="showSidebarSponsorBlock && !isLoading && !shortsPhonePanelsEnabled"
              class="watchVideoSideBar watchVideoSponsorBlock"
              :offline="isOffline"
              :loading="sponsorBlockInfoLoading"
              :pending-uuid="sponsorBlockInfoPendingUuid"
              :segments="sponsorBlockInfoSegments"
              :submission-enabled="sponsorBlockInfoSubmissionEnabled"
              :contribution-stats="sponsorBlockContributionStats"
              :contribution-stats-error="sponsorBlockContributionStatsError"
              :contribution-stats-loaded="sponsorBlockContributionStatsLoaded"
              :contribution-stats-loading="sponsorBlockContributionStatsLoading"
              :auto-skip-disabled="sponsorBlockAutoSkipTemporarilyDisabled"
              :channel-whitelisted="isSponsorBlockChannelWhitelisted"
              :can-whitelist-channel="Boolean(channelId)"
              :current-time="getLiveChatCurrentTime"
              @close="closeSidebarSponsorBlock"
              @refresh="refreshSponsorBlockInfo"
              @skip="skipSponsorBlockInfoSegment"
              @auto-skip-change="handleSponsorBlockAutoSkipToggle"
              @channel-whitelist-change="handleSponsorBlockChannelWhitelistToggle"
              @vote="voteOnSponsorBlockInfoSegment"
              @category-vote="changeSponsorBlockInfoSegmentCategory"
              @copy-and-downvote="copyAndDownvoteSponsorBlockInfoSegment"
            />
            <watch-video-transcript
              v-if="(showTranscript || (isOffline && transcriptLoaded)) && transcriptAvailable && !isLoading && !isLive && !isUpcoming && !shortsPhonePanelsEnabled"
              v-show="showTranscript"
              :captions="captions"
              :offline="isOffline"
              :current-time="showTranscript ? getCurrentTime : getLiveChatCurrentTime"
              :preferred-caption-index="preferredTranscriptCaptionIndex"
              :requested="transcriptRequestedVideoId === videoId"
              :video-title="videoTitle"
              class="watchVideoSideBar watchVideoTranscript"
              @loaded="transcriptLoaded = $event"
              @close="closeTranscript"
              @timestamp-event="playTranscriptSegment"
            />
            <div
              ref="shortsAuxPanelContentEnd"
              class="shortsAuxPanelContentEnd"
              aria-hidden="true"
            />
          </div>
        </div>
      </FtPhonePanel>
    </div>
    <ft-age-restricted
      v-if="(!isLoading && isFamilyFriendly === false && showFamilyFriendlyOnly)"
      class="ageRestricted"
    />
    <div
      v-if="(isFamilyFriendly !== false || !showFamilyFriendlyOnly)"
      class="infoArea"
    >
      <WatchVideoInfoSkeleton
        v-if="isLoading"
        class="watchVideo"
      />
      <Teleport
        :to="fullscreenDocks.metadata.target || 'body'"
        :disabled="!fullscreenDocks.metadata.open"
      >
        <watch-video-info
          v-if="!isLoading && !isPrivateVideo && (!customShortsPlayerActive || fullscreenDocks.metadata.open)"
          :id="videoId"
          :title="videoTitle"
          :display-title="displayVideoTitle"
          :can-show-original-title="deArrowTitle !== null"
          :showing-original-title="showOriginalTitle"
          :channel-id="channelId"
          :channel-name="channelName"
          :channel-verified="channelVerified"
          :channel-verified-artist="channelVerifiedArtist"
          :channel-thumbnail="channelThumbnail"
          :channel-collaborators="channelCollaborators"
          :metadata-pending="watchNextPending"
          :published="videoPublished"
          :premiere-date="premiereDate"
          :subscription-count-text="channelSubscriptionCountText"
          :offline="isOffline"
          :like-count="videoLikeCount"
          :dislike-count="videoDislikeCount"
          :category="videoCategory"
          :view-count="videoViewCount"
          :get-timestamp="getTimestamp"
          :is-live-content="isLiveContent"
          :is-live="isLive"
          :is-upcoming="isUpcoming"
          :download-available="downloadAvailable"
          :can-change-playback-engine="canChangePlaybackEngine"
          :playlist-id="playlistId"
          :get-playlist-state="getPlaylistState"
          :length-seconds="videoLengthSeconds"
          :video-thumbnail="thumbnail"
          :metadata-history="videoMetadataHistory"
          :in-user-playlist="!!selectedUserPlaylist"
          :is-unlisted="isUnlisted"
          :is-age-restricted="isFamilyFriendly === false"
          :has-ai-generated-content="hasAiGeneratedContent"
          :sponsor-block-full-video-category="sponsorBlockFullVideoCategory"
          :active-format="activeFormat"
          :playback-engine="activePlaybackEngine"
          :playback-engine-version="activePlaybackEngineVersion"
          :playback-engine-selection="playbackEngineSelection"
          :stream-type="playbackStreamType"
          :dash-available="dashFormatAvailable"
          :legacy-available="legacyFormatAvailable"
          :audio-available="audioFormatAvailable"
          :local-file-playback="localFilePlayback"
          :local-playback-downloads="localPlaybackDownloads"
          :can-save-watched-progress="canSaveWatchProgress"
          :current-playback-rate="currentPlaybackRate"
          :playback-rate-adjustable="playbackRateAdjustable"
          :current-video-quality="currentVideoQuality"
          :current-audio-track="currentAudioTrack"
          :current-subtitles-state="currentSubtitlesState"
          :current-volume="currentVolume"
          :sponsor-block-panel-open="phonePanelsEnabled ? mobilePanel === 'sponsorBlock' : showSidebarSponsorBlock"
          :sponsor-block-available="useSponsorBlock"
          :transcript-open="phonePanelsEnabled ? mobilePanel === 'transcript' : showTranscript"
          :transcript-available="transcriptAvailable"
          :live-chat-available="liveChatAvailable"
          :live-chat-open="phonePanelsEnabled ? mobilePanel === 'chat' : showLiveChat"
          :live-chat-replay="liveChatIsReplay"
          :hide-share-button="fullscreenDocks.metadata.open"
          :hide-playlist-actions="fullscreenDocks.metadata.open"
          :hide-fullscreen-dock-actions="fullscreenDocks.metadata.open"
          :phone="phonePanelsEnabled && narrowLayout"
          :hide-stats="phonePanelsEnabled && videoDescriptionMode !== 'hide'"
          :subscription-count="channelSubscriptionCount"
          :cast-available="castButtonAvailable"
          :casting="castingActive"
          class="watchVideo"
          :class="{ theatreWatchVideo: useTheatreMode }"
          @change-format="handleFormatChange"
          @change-playback-engine="handlePlaybackEngineChange"
          @use-local-source="useLocalPlaybackSource"
          @use-online-source="useOnlinePlaybackSource"
          @pause-player="pausePlayer"
          @toggle-original-title="showOriginalTitle = !showOriginalTitle"
          @open-download="openVideoDownloadPrompt"
          @save-watched-progress="handleWatchProgressManualSave"
          @save-channel-preference="saveChannelPreferenceManually"
          @toggle-sponsorblock-info="toggleSponsorBlockInfo"
          @toggle-transcript="toggleTranscript"
          @toggle-live-chat="toggleLiveChat"
          @open-cast-menu="trigger => $refs.chromecast?.openMenu(trigger)"
        >
          <template
            v-if="castButtonAvailable"
            #cast-action
          >
            <WatchCast
              ref="chromecast"
              :key="`cast-${videoId}`"
              :video-id="videoId"
              :google-cast-enabled="supportsChromecast && castProtocols.includes('googleCast')"
              :fcast-enabled="supportsChromecast && castProtocols.includes('fcast')"
              :dlna-enabled="castProtocols.includes('dlna')"
              :formats="legacyFormats"
              :manifest-url="manifestSrc"
              :manifest-type="manifestMimeType"
              :captions="captions"
              :subtitles-enabled="currentSubtitlesState"
              :is-live="isLivePlayback"
              :title="displayVideoTitle"
              :get-player="() => $refs.player"
              :get-source="() => getChromecastSource()"
              @dlna-change="handleDlnaChange"
              @casting-change="handleChromecastChange"
              @playback-state="handleChromecastState"
              @ended="handlePlayerEnded"
            />
          </template>
        </watch-video-info>
        <PhoneDescriptionButton
          v-if="phonePanelsEnabled && !isLoading && !isPrivateVideo && videoDescriptionMode !== 'hide'"
          :description="videoDescription"
          :description-html="videoDescriptionHtml"
          :tags="videoTags"
          :license="license"
          :content-disclosures="contentDisclosures"
          :games="videoGames"
          :sections="videoDescriptionSections"
          :music-tracks="videoMusicTracks"
          :panel-open="mobilePanel === 'description'"
          class="watchVideo phoneDescriptionPreview"
          @open="openPhonePanel('description')"
        >
          <template
            v-if="videoStatsAvailable"
            #stats
          >
            <WatchVideoStats
              :published="videoPublished"
              :view-count="videoViewCount"
              :is-live="isLive"
              :is-live-content="isLiveContent"
              :pending="watchNextPending"
              compact
            />
          </template>
        </PhoneDescriptionButton>
        <WatchVideoInfoPanels
          v-if="!isLoading && !isPrivateVideo && infoPanels && (!customShortsPlayerActive || fullscreenDocks.metadata.open)"
          :panels="infoPanels"
          class="watchVideo"
        />
        <PhoneQueueButton
          v-if="phonePanelsEnabled && $store.getters.getNextQueuedVideo && !isLoading"
          class="watchVideo"
          :next-title="$store.getters.getNextQueuedVideo.title"
          :expanded="mobilePanel === 'queue'"
          @open="openPhonePanel('queue')"
        />
        <PhonePlaylistButton
          v-if="phonePanelsEnabled && watchingPlaylist && !isLoading"
          class="watchVideo"
          :expanded="mobilePanel === 'playlist'"
          @open="openPhonePanel('playlist')"
        />
        <PhoneCommentsButton
          v-if="phonePanelsEnabled && commentsAvailable && !isLoading"
          :key="videoId"
          :comments="commentPreviews"
          :loading="commentPreviewsPending"
          :panel-open="mobilePanel === 'comments'"
          :video-playing="videoPlaying"
          class="watchVideo"
          @open="openPhonePanel('comments')"
        />
        <FtPhonePanel
          :enabled="phonePanelsEnabled"
          :open="mobilePanel === 'description'"
          class="phoneDescriptionPanel"
          :title="$t('Description.Title')"
          :icon="['fas', 'align-left']"
          @close="mobilePanel = null"
        >
          <watch-video-description
            v-if="!isLoading && !isPrivateVideo && videoDescriptionMode !== 'hide' && (!customShortsPlayerActive || fullscreenDocks.metadata.open)"
            :description="videoDescription"
            :description-html="videoDescriptionHtml"
            :tags="videoTags"
            :license="license"
            :content-disclosures="contentDisclosures"
            :games="videoGames"
            :sections="videoDescriptionSections"
            :music-tracks="videoMusicTracks"
            :always-expanded="fullscreenDocks.metadata.open || phonePanelsEnabled"
            :expanded="videoDescriptionMode === 'expanded'"
            class="watchVideo"
            :class="{ theatreWatchVideo: useTheatreMode }"
            @timestamp-event="changeTimestamp"
          >
            <!-- The phone layout moves these here from the video info -->
            <template
              v-if="phonePanelsEnabled && (videoStatsAvailable || videoCategory)"
              #stats
            >
              <WatchVideoStats
                :published="videoPublished"
                :view-count="videoViewCount"
                :category="videoCategory"
                :is-live="isLive"
                :is-live-content="isLiveContent"
                :pending="watchNextPending"
              />
            </template>
          </watch-video-description>
        </FtPhonePanel>
        <WatchVideoSummary
          v-if="!isLoading && aiVideoSummaryMode !== 'hide' && videoSummary.length && (!customShortsPlayerActive || fullscreenDocks.metadata.open)"
          :key="videoId"
          :paragraphs="videoSummary"
          :expanded="aiVideoSummaryMode === 'expanded'"
          :phone="phonePanelsEnabled"
          class="watchVideo"
        />
      </Teleport>
    </div>
    <div
      v-if="(isFamilyFriendly !== false || !showFamilyFriendlyOnly)"
      class="sidebarArea"
    >
      <div
        v-if="isLoading && watchingPlaylist"
        class="playlistSkeleton watchVideoSideBar watchVideoPlaylist"
        :style="playlistPanelSize ? { blockSize: `${playlistPanelSize + 140}px` } : null"
        aria-hidden="true"
      >
        <div class="skeletonLine skeletonPlaylistTitle ft-shimmer" />
        <div class="skeletonLine skeletonPlaylistMeta ft-shimmer" />
        <div class="skeletonPlaylistProgress ft-shimmer" />
        <div class="skeletonPlaylistButtons">
          <div
            v-for="n in 3"
            :key="n"
            class="skeletonPlaylistButton ft-shimmer"
          />
        </div>
        <div class="skeletonPlaylistItems">
          <div
            v-for="n in 4"
            :key="n"
            class="skeletonPlaylistItem"
          >
            <div class="skeletonPlaylistIndex ft-shimmer" />
            <div class="skeletonPlaylistThumbnail ft-shimmer" />
            <div class="skeletonPlaylistDetails">
              <div class="skeletonPlaylistDetailLine ft-shimmer" />
              <div class="skeletonPlaylistDetailLine short ft-shimmer" />
              <div class="skeletonPlaylistDetailLine shorter ft-shimmer" />
            </div>
          </div>
        </div>
      </div>
      <div
        v-if="(isLoading || !secondaryContentReady || (watchNextPending && displayedRecommendations.length === 0)) && !hideRecommendedVideos"
        class="recommendationsSkeleton"
        aria-hidden="true"
      >
        <div
          v-for="n in 5"
          :key="n"
          class="skeletonRecommendation"
        >
          <div class="skeletonRecommendationThumbnail ft-shimmer" />
          <div class="skeletonRecommendationDetails">
            <div class="skeletonLine ft-shimmer" />
            <div class="skeletonLine short ft-shimmer" />
          </div>
        </div>
      </div>
      <WatchSidebarPanel
        :phone-enabled="phonePanelsEnabled || shortsPhonePanelsEnabled"
        :phone-open="mobilePanel === 'chapters'"
        :title="videoChaptersKind === 'keyMoments' ? $t('Chapters.Key Moments') : $t('Chapters.Chapters')"
        :icon="['fas', 'list-ol']"
        transition="chapters-panel"
        @close="closeSidebarChapters"
      >
        <WatchVideoChaptersPanel
          v-if="showSidebarChapters && !isLoading && videoChapters.length > 0"
          class="watchVideoSideBar"
          :class="{ downloadedPlayer: isDownloaded }"
          :title="videoChaptersKind === 'keyMoments' ? $t('Chapters.Key Moments') : $t('Chapters.Chapters')"
          :note="videoChaptersKind === 'autoChapters' ? $t('Chapters.Auto-generated') : ''"
          :chapters="videoChapters"
          :chapter-thumbnails="videoChapterThumbnails"
          :current-chapter-index="videoCurrentChapterIndex"
          :fallback-thumbnail="thumbnail"
          :looped-chapter-index="videoLoopedChapterIndex"
          @close="closeSidebarChapters"
          @copy-timestamp="copyChapterTimestamp"
          @loop-chapter="$refs.player?.toggleChapterLoop($event)"
          @timestamp-event="changeTimestamp"
        />
      </WatchSidebarPanel>
      <WatchSidebarPanel
        :dock-target="shortsPhonePanelsEnabled ? null : fullscreenDocks.sponsorBlock.target"
        :phone-enabled="(phonePanelsEnabled && !fullscreenDocks.sponsorBlock.open) || shortsPhonePanelsEnabled"
        :phone-open="mobilePanel === 'sponsorBlock'"
        :title="$t('Settings.SponsorBlock Settings.SponsorBlock Settings')"
        custom-header
        @close="fullscreenDocks.sponsorBlock.open ? mobilePanel = null : closeSidebarSponsorBlock()"
      >
        <watch-video-sponsor-block
          v-if="showSidebarSponsorBlock && !isLoading && (!customShortsPlayerActive || fullscreenDocks.sponsorBlock.open || shortsPhonePanelsEnabled)"
          class="watchVideoSideBar watchVideoSponsorBlock"
          :resizable="!fullscreenDocks.sponsorBlock.open"
          :offline="isOffline"
          :loading="sponsorBlockInfoLoading"
          :pending-uuid="sponsorBlockInfoPendingUuid"
          :segments="sponsorBlockInfoSegments"
          :submission-enabled="sponsorBlockInfoSubmissionEnabled"
          :contribution-stats="sponsorBlockContributionStats"
          :contribution-stats-error="sponsorBlockContributionStatsError"
          :contribution-stats-loaded="sponsorBlockContributionStatsLoaded"
          :contribution-stats-loading="sponsorBlockContributionStatsLoading"
          :auto-skip-disabled="sponsorBlockAutoSkipTemporarilyDisabled"
          :channel-whitelisted="isSponsorBlockChannelWhitelisted"
          :can-whitelist-channel="Boolean(channelId)"
          :current-time="getLiveChatCurrentTime"
          @close="closeSidebarSponsorBlock"
          @refresh="refreshSponsorBlockInfo"
          @skip="skipSponsorBlockInfoSegment"
          @auto-skip-change="handleSponsorBlockAutoSkipToggle"
          @channel-whitelist-change="handleSponsorBlockChannelWhitelistToggle"
          @vote="voteOnSponsorBlockInfoSegment"
          @category-vote="changeSponsorBlockInfoSegmentCategory"
          @copy-and-downvote="copyAndDownvoteSponsorBlockInfoSegment"
        />
      </WatchSidebarPanel>
      <WatchSidebarPanel
        :dock-target="shortsPhonePanelsEnabled ? null : fullscreenDocks.transcript.target"
        :phone-enabled="phonePanelsEnabled || shortsPhonePanelsEnabled"
        :phone-open="mobilePanel === 'transcript'"
        :title="$t('Video.Transcript.Title')"
        custom-header
        @close="closeTranscript"
      >
        <watch-video-transcript
          v-if="(showTranscript || (isOffline && transcriptLoaded)) && transcriptAvailable && !isLoading && !isLive && !isUpcoming && (!customShortsPlayerActive || fullscreenDocks.transcript.open || shortsPhonePanelsEnabled)"
          v-show="showTranscript"
          :captions="captions"
          :offline="isOffline"
          :current-time="showTranscript ? getCurrentTime : getLiveChatCurrentTime"
          :preferred-caption-index="preferredTranscriptCaptionIndex"
          :requested="transcriptRequestedVideoId === videoId"
          :video-title="videoTitle"
          :fullscreen-overlay="fullscreenDocks.transcript.open"
          class="watchVideoSideBar watchVideoTranscript"
          @loaded="transcriptLoaded = $event"
          @close="closeTranscript"
          @timestamp-event="playTranscriptSegment"
        />
      </WatchSidebarPanel>
      <WatchSidebarPanel
        :dock-target="shortsPhonePanelsEnabled ? null : fullscreenDocks.liveChat.target"
        :phone-enabled="phonePanelsEnabled || shortsPhonePanelsEnabled"
        :phone-open="mobilePanel === 'chat'"
        :title="liveChatIsReplay ? $t('Video.Live Chat Replay') : $t('Video.Live Chat')"
        custom-header
        anchor-bottom
        @close="closeLiveChat"
      >
        <watch-video-live-chat
          v-if="!isLoading && (showLiveChat || (isOffline && liveChatLoaded))"
          v-show="showLiveChat"
          :offline="isOffline"
          :live-chat="liveChat"
          :video-id="videoId"
          :channel-id="channelId"
          :current-time="getLiveChatCurrentTime"
          :seek-request="liveChatSeekRequest"
          :fullscreen-overlay="fullscreenDocks.liveChat.open"
          class="watchVideoSideBar watchVideoPlaylist phoneLiveChat"
          :class="{ theatrePlaylist: useTheatreMode }"
          @loaded="liveChatLoaded = $event"
          @close="closeLiveChat"
        />
      </WatchSidebarPanel>
      <WatchSidebarPanel
        :dock-target="fullscreenDocks.queue.target"
        :phone-enabled="phonePanelsEnabled && !fullscreenDocks.queue.open"
        :phone-open="mobilePanel === 'queue'"
        :title="$t('Video.Queue')"
        custom-header
        :transition="null"
        @close="mobilePanel = null"
      >
        <watch-video-queue
          v-if="$store.getters.getWatchQueueLength > 0"
          ref="watchVideoQueue"
          :fullscreen-overlay="fullscreenDocks.queue.open"
          :current-video-id="videoId"
          class="watchVideoSideBar watchVideoQueue"
          @close="closeFullscreenQueue"
          @pause-player="pausePlayer"
        />
      </WatchSidebarPanel>
      <WatchSidebarPanel
        :dock-target="shortsPhonePanelsEnabled ? null : fullscreenDocks.playlist.target"
        :phone-enabled="(phonePanelsEnabled && !fullscreenDocks.playlist.open) || shortsPhonePanelsEnabled"
        :phone-open="mobilePanel === 'playlist'"
        :title="$t('Playlist.Playlist')"
        custom-header
        :transition="null"
        @close="closeShortsPhonePanel"
      >
        <watch-video-playlist
          v-if="watchingPlaylist"
          ref="watchVideoPlaylist"
          :watch-view-loading="isLoading"
          :auto-skip-unavailable="skipUnavailablePlaylistVideo && $store.getters.getSkipUnavailablePlaylistVideos"
          :autoplay-skipped-unavailable="queuedPlaybackVideoId === videoId"
          :playlist-id="playlistId"
          :playlist-type="playlistType"
          :playlist-sort-order="playlistSortOrder"
          :video-id="videoId"
          :playlist-item-id="playlistItemId"
          :playlist-item-index="playlistItemIndex"
          :download-id="preferredDownload ? String(preferredDownload.id) : ''"
          :fullscreen-overlay="fullscreenDocks.playlist.open"
          :phone-panel="(phonePanelsEnabled && !fullscreenDocks.playlist.open) || shortsPhonePanelsEnabled"
          class="watchVideoSideBar watchVideoPlaylist resizablePlaylist"
          :class="{ theatrePlaylist: useTheatreMode, watchViewLoadingHidden: isLoading }"
          @close="closeFullscreenPlaylist"
          @pause-player="pausePlayer"
          @restart-current-video="restartCurrentVideo"
          @skip-availability-change="handlePlaylistSkipAvailabilityChange"
          @unavailable-video-kept="handleUnavailableVideoKept"
          @unavailable-video-skipped="handleUnavailablePlaylistVideoSkipped"
          @upcoming-videos-change="handleUpcomingPlaylistVideosChange"
        />
      </WatchSidebarPanel>
      <Teleport
        :to="fullscreenDocks.recommendations.target || 'body'"
        :disabled="!fullscreenDocks.recommendations.open"
      >
        <watch-video-recommendations
          v-if="!isLoading && secondaryContentReady && !hideRecommendedVideos && (displayedRecommendations.length > 0 || upNextFiltersHideAll)"
          ref="watchVideoRecommendations"
          :fullscreen-overlay="fullscreenDocks.recommendations.open"
          :data="displayedRecommendations"
          :offline="isOffline"
          :filters-hide-all="upNextFiltersHideAll"
          class="watchVideoSideBar watchVideoRecommendations"
          :class="{
            theatreRecommendations: useTheatreMode,
            watchVideoRecommendationsLowerCard: watchingPlaylist || isLive,
            watchVideoRecommendationsNoCard: !watchingPlaylist || !isLive
          }"
          @close="closeFullscreenRecommendations"
          @pause-player="pausePlayer"
        />
      </Teleport>
    </div>
    <div
      v-if="(isFamilyFriendly !== false || !showFamilyFriendlyOnly)"
      class="commentsArea"
    >
      <Teleport
        :to="fullscreenDocks.comments.target || (shortsCommentsOpen ? $refs.shortsCommentsTarget : null) || 'body'"
        :disabled="shortsPhonePanelsEnabled || (!fullscreenDocks.comments.open && !shortsCommentsOpen)"
      >
        <FtPhonePanel
          :enabled="phonePanelsEnabled || shortsPhonePanelsEnabled"
          :open="mobilePanel === 'comments'"
          fill
          custom-header
          :title="$t('Comments.Comments')"
          @close="shortsPhonePanelsEnabled ? closeShortsPhonePanel() : mobilePanel = null"
        >
          <div
            v-if="(isLoading || !secondaryContentReady || (watchNextPending && !commentsLoaded && !commentsDisabled)) && commentsAvailable"
            class="watchVideo commentsSkeleton"
            :class="{ theatreWatchVideo: useTheatreMode }"
            aria-hidden="true"
          >
            <div class="skeletonLine skeletonCommentsTitle ft-shimmer" />
            <div
              v-for="n in 4"
              :key="n"
              class="skeletonComment"
            >
              <div class="skeletonCommentAvatar ft-shimmer" />
              <div class="skeletonCommentDetails">
                <div class="skeletonLine skeletonCommentAuthor ft-shimmer" />
                <div class="skeletonLine ft-shimmer" />
                <div class="skeletonLine short ft-shimmer" />
              </div>
            </div>
          </div>
          <CommentSection
            v-if="commentSectionMounted"
            :id="videoId"
            class="watchVideo"
            :class="{ theatreWatchVideo: useTheatreMode }"
            :video-title="videoTitle"
            :channel-thumbnail="channelThumbnail"
            :channel-name="channelName"
            :offline="isOffline"
            :comments-disabled="commentsDisabled"
            :fullscreen-overlay="fullscreenDocks.comments.open || (shortsCommentsOpen && !shortsPhonePanelsEnabled)"
            :highlighted-comment-id="tabRoute.query.commentId"
            :current-time="isLive || isUpcoming ? null : getLiveChatCurrentTime"
            @loaded="commentsLoaded = $event"
            @loading="commentsLoading = $event"
            @preview-comments="commentPreviews = $event"
            @close-comments="closeFullscreenComments"
            @timestamp-event="changeTimestamp"
          />
        </FtPhonePanel>
      </Teleport>
    </div>
    <WatchVideoDownloadPrompt
      v-if="showDownloadPrompt && downloadAvailable"
      :video-id="videoId"
      :title="videoTitle"
      :thumbnail="thumbnail"
      @close="showDownloadPrompt = false"
    />
  </div>
</template>

<script src="./Watch.js" />
<style scoped src="./Watch.scss" lang="scss" />
<style scoped src="../../components/phonePanelCard.css" />
