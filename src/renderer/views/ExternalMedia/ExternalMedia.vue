<template>
  <main class="externalMedia">
    <!-- One layout for the loading, failed and loaded media, so the sidebar's
         panels stay as they are while the next entry of a playlist loads. -->
    <!-- Like on the watch page, parental control keeps media for adults from showing -->
    <FtAgeRestricted
      v-if="ageRestricted && !showsMediaState"
      class="externalMediaAgeRestricted"
    />
    <div
      v-else-if="showsMediaState || info"
      ref="videoLayout"
      class="videoLayout"
      :class="[pageLayout.classes, { ambientModeActive: ambientModeActive && !showsMediaState, useTheatreMode }]"
      @toggle="handleFullscreenHostToggle"
    >
      <template v-if="showsMediaState">
        <div class="videoArea">
          <div class="videoAreaMargin">
            <div
              v-if="loading"
              class="externalMediaState externalMediaLoading"
              :class="{ fullWindowCover: loadingInFullWindow }"
              data-tab-loading-indicator
              role="status"
            >
              <div class="externalMediaStateContent">
                <FtLoader
                  class="externalMediaSpinner"
                  inline
                  :tab-loading-indicator="false"
                />
                <p v-if="localFileId === null">
                  {{ t('Video.Fetching Streams') }}
                </p>
                <span
                  v-if="hostname"
                  class="externalMediaOrigin"
                >{{ hostname }}</span>
              </div>
            </div>
            <div
              v-else
              class="externalMediaState externalMediaError"
              role="alert"
            >
              <div class="externalMediaStateContent">
                <FtIcon
                  :icon="['fas', 'circle-exclamation']"
                  class="externalMediaErrorIcon"
                />
                <h1 dir="auto">
                  {{ info?.title || hostname || mediaLabel || t('Change Format.Stream Source') }}
                </h1>
                <span
                  v-if="info?.title && hostname"
                  class="externalMediaOrigin"
                >{{ hostname }}</span>
                <p class="externalMediaDiagnostic">
                  {{ errorMessage }}
                </p>
                <p v-if="mayBeBlockedProxy(errorMessage, store.getters.getUseProxy)">
                  {{ t('Settings.Proxy Settings.Proxy May Be Blocked') }}
                </p>
                <!-- The access to a file can end, and files can move -->
                <FtButton
                  v-if="localFileGone && canChooseLocalFiles"
                  class="externalMediaRetry"
                  :label="t('Local Files.Choose File')"
                  :icon="['fas', 'folder-open']"
                  @click="chooseLocalFileAgain"
                />
                <FtButton
                  v-else-if="localFileId !== null && toolbarActions.externalPlayer.visible"
                  class="externalMediaRetry"
                  :label="toolbarActions.externalPlayer.label"
                  :icon="toolbarActions.externalPlayer.icon"
                  @click="openInExternalPlayer"
                />
                <FtButton
                  v-else-if="supportsYtDlp && isYtDlpMediaUrl(mediaUrl)"
                  class="externalMediaRetry"
                  :label="t('User Playlists.SinglePlaylistView.Retry')"
                  :icon="['fas', 'arrows-rotate']"
                  @click="retryMedia(route.query.url)"
                />
                <FtButton
                  v-if="canRetryWithCookies"
                  class="externalMediaRetry"
                  :label="t('Video.Try With Configured Cookies')"
                  :icon="['fas', 'cookie']"
                  @click="retryMedia(mediaUrl, true)"
                />
              </div>
            </div>
          </div>
        </div>
        <div
          v-if="loading || pageLayout.active"
          class="infoArea"
        >
          <WatchVideoInfoSkeleton
            v-if="loading"
            class="watchVideo"
          />
          <div
            v-if="pageLayout.active"
            v-panel-slots="pageLayout.regions.below"
          />
        </div>
      </template>
      <template v-else>
        <div class="videoArea">
          <FtFixedBackground />
          <div class="videoAreaMargin">
            <template v-if="source">
              <FtShakaVideoPlayer
                ref="player"
                :key="loadGeneration"
                :suppress-autoplay-after-sabr-reload="pausedForRecovery"
                class="videoPlayer"
                :manifest-src="source.manifestSrc"
                :manifest-mime-type="source.manifestMimeType"
                :twitch-sub-only-vod="source.twitchSubOnlyVod === true"
                :twitch-live-recording="source.twitchLiveRecording ?? null"
                :twitch-live-login="source.twitchLiveLogin ?? null"
                :twitch-live-fallback-src="source.twitchLiveFallbackSrc ?? null"
                :legacy-formats="source.legacyFormats"
                :audio-only="source.audioOnly === true"
                :format="source.manifestSrc ? (source.audioOnly ? 'audio' : 'dash') : 'legacy'"
                :captions="source.captions"
                :caption-translations="source.captionTranslations"
                :title="info.title ?? ''"
                :artist="musicPlayerArtist"
                :channel-name="creatorName"
                :channel-thumbnail="creatorAvatarUrl"
                :thumbnail="thumbnail"
                :is-live="source.isLive"
                :is-live-dvr-enabled="source.isLive && !source.manifestSrc ? false : null"
                :start-time="source.separateAudioUrl ? null : startTime"
                :current-playback-rate="currentPlaybackRate"
                :current-video-quality="currentVideoQuality"
                :channel-id="channelPreferenceKey"
                :picked-audio-track="pickedAudioTrack"
                :storyboard-src="source.storyboardSrc"
                :chapters="chapters"
                :current-chapter-index="currentChapterIndex"
                :auto-open-chapters="autoOpenChapters"
                :sidebar-chapters-open="phonePanelsEnabled ? mobilePanel === 'chapters' : showChapters"
                :transcript-open="transcriptShown"
                :transcript-available="transcriptAvailable"
                :download-available="downloadAvailable"
                :local-file-playback="source.localFile === true"
                :downloaded="source.localFile === true"
                :external-url="mediaUrl"
                :live-chat-available="chatAvailable"
                :theatre-possible="theatreTogglePossible"
                :use-theatre-mode="useTheatreMode"
                :start-in-fullscreen="!autoplaysInBackground && defaultViewingMode.startsWith('fullscreen')"
                :start-in-fullwindow="startsInFullWindow"
                :start-in-pip="!autoplaysInBackground && defaultViewingMode === 'pip'"
                :autoplay-requested="queuedAutoplay || autoplaysInBackground"
                :plays-silently-in-background="autoplaysInBackground"
                :opened-in-background="openedInBackground"
                :can-skip-next="nextQueuedItem !== null"
                :can-skip-previous="canSkipToPrevious"
                :up-next-video="companionLoopsEndlessly ? null : nextQueuedItem"
                :up-next-timeline="soundtrackTimeline"
                :queue-available="queueAvailable"
                :watching-playlist="playlistPanelAvailable"
                playback-engine="yt-dlp"
                @tv-back="leaveTvPlayback(tabId)"
                @error="playerErrorHandler"
                @loaded="handleMediaLoaded"
                @legacy-format-selected="setCompanionFormat"
                @play="handlePlay"
                @playing="playCompanionAudio"
                @pause="handlePlaybackStopped"
                @waiting="handleBuffering"
                @ended="handleMediaEnded"
                @volume-updated="updateVolume"
                @volume-user-set="value => handleChannelPreferenceUserSet('volume', value)"
                @volume-boost-updated="value => currentVolumeBoost = value"
                @playback-rate-updated="updatePlaybackRate"
                @playback-rate-controls-change="shown => playbackRateControlsShown = shown"
                @playback-rate-user-set="value => handleChannelPreferenceUserSet('playbackSpeed', value)"
                @save-channel-playback-speed="saveChannelPreferenceManually('playbackSpeed')"
                @video-quality-updated="value => currentVideoQuality = String(value)"
                @video-quality-user-set="value => handleChannelPreferenceUserSet('videoQuality', String(value))"
                @audio-track-updated="value => currentAudioTrack = value"
                @audio-track-user-set="handleAudioTrackUserSet"
                @subtitles-state-updated="value => currentSubtitlesState = value"
                @subtitles-state-user-set="handleSubtitlesStateUserSet"
                @timeupdate="updateCurrentTime"
                @seeking="handleSeeking"
                @viewer-seek="handleViewerSeek"
                @seeked="handleSeeked"
                @dock-panel-change="handleDockPanelChange"
                @toggle-theatre-mode="toggleTheatreMode"
                @chapters-overlay-change="setChaptersOpen"
                @chapter-thumbnails-change="chapterThumbnails = $event"
                @looped-chapter-change="loopedChapterIndex = $event"
                @toggle-transcript="toggleTranscript"
                @open-download="showDownloadPrompt = true"
                @skip-to-next="skipToNext"
                @skip-to-prev="skipToPrevious"
                @up-next-play="playNextQueuedItem"
              />
              <!-- eslint-disable-next-line vuejs-accessibility/media-has-caption -->
              <audio
                v-if="source.separateAudioUrl"
                ref="companionAudio"
                class="externalMediaCompanionAudio"
                :src="source.separateAudioUrl"
                preload="auto"
                hidden
                aria-hidden="true"
                @loadedmetadata="handleMediaLoaded"
                @ended="handleCompanionAudioEnded"
                @timeupdate="updateSoundtrackTimeline"
              />
            </template>
            <div
              v-else
              class="externalMediaState"
              role="status"
            >
              {{ t('Video.Upcoming') }}
            </div>
          </div>
        </div>
        <div class="infoArea">
          <FtCard class="watchVideo externalMediaDetails">
            <div class="externalMediaHeader">
              <div class="externalMediaHeaderText">
                <h1
                  class="videoTitle"
                  dir="auto"
                >
                  {{ info.title || mediaLabel }}
                </h1>
                <div
                  v-if="statusBadges.length"
                  class="externalMediaBadges"
                >
                  <span
                    v-for="badge in statusBadges"
                    :key="badge"
                    class="externalMediaBadge"
                  >{{ badge }}</span>
                </div>
                <FtInlineMetadata
                  class="externalMediaMetrics externalMediaMainMetrics"
                  icon-labels
                >
                  <a
                    v-if="hostname"
                    class="externalMediaSiteLink"
                    :href="mediaUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                  ><FtIcon
                    :icon="['fas', 'globe']"
                    class="statIcon"
                  />{{ hostname }}</a>
                  <time
                    v-if="publishedAt !== null"
                    class="publishedDate"
                    :datetime="new Date(publishedAt).toISOString()"
                    :title="`${publishedDateLabel} ${formattedPublishedDate}`"
                  ><FtIcon
                    :icon="['fas', 'calendar-days']"
                    class="statIcon"
                    role="img"
                    :aria-label="publishedDateLabel"
                  />{{ formattedPublishedDate }}</time>
                  <ExternalMediaLiveUptime
                    v-if="liveStartedAt !== null"
                    :started-at="liveStartedAt"
                    :active="isTabPresented ?? true"
                  />
                  <span
                    v-else-if="publishedTimeAgo"
                    class="publishedTimeAgo"
                  ><FtIcon
                    :icon="['fas', 'clock']"
                    class="statIcon"
                  />{{ publishedTimeAgo }}</span>
                  <span
                    v-if="formattedViewCount"
                    class="videoViews"
                  ><FtIcon
                    :icon="['fas', 'eye']"
                    class="statIcon"
                  />{{ formattedViewCount }}</span>
                  <!-- Like on Twitch, the viewers of a stream with other channels count them all, and list each one's
                       on hover or when pressed. With hidden view counts, the label lists the channels instead. -->
                  <button
                    v-if="streamCollaborators.length > 0"
                    ref="streamTogetherTrigger"
                    type="button"
                    class="streamTogetherViewers"
                  >
                    <FtIcon
                      :icon="['fas', concurrentViewCount === null ? 'tower-broadcast' : 'users']"
                      class="statIcon"
                    />{{ concurrentViewCount === null
                      ? t('Video.Stream Together.Title')
                      : t('Global.Counts.Watching Count', { count: formattedConcurrentViewCount }, concurrentViewCount) }}<FtIcon
                      :icon="['fas', 'angle-down']"
                      class="streamTogetherViewersChevron"
                    />
                  </button>
                  <span v-else-if="concurrentViewCount !== null"><FtIcon
                    :icon="['fas', 'users']"
                    class="statIcon"
                  />{{ t('Global.Counts.Watching Count', { count: formattedConcurrentViewCount }, concurrentViewCount) }}</span>
                  <span
                    v-if="streamCollaborators.length > 0 && concurrentViewCount !== null"
                    class="streamTogetherLabel"
                  ><FtIcon
                    :icon="['fas', 'tower-broadcast']"
                    class="statIcon"
                  />{{ t('Video.Stream Together.Title') }}</span>
                  <span
                    v-if="liveCategory"
                    class="liveCategory"
                    :title="`${t('Description.Video Category')} ${liveCategory.name}`"
                  ><FtIcon
                    :icon="['fas', 'icons']"
                    class="statIcon"
                    role="img"
                    :aria-label="t('Description.Video Category')"
                  /><RouterLink
                    v-if="liveCategory.route"
                    class="liveCategoryLink"
                    :to="liveCategory.route"
                    :data-tab-title="liveCategory.name"
                  ><bdi>{{ liveCategory.name }}</bdi></RouterLink><bdi v-else>{{ liveCategory.name }}</bdi></span>
                  <bdi
                    v-if="metadata.categories.length"
                    :title="`${t('Description.Video Category')} ${metadata.categories.join(', ')}`"
                  ><FtIcon
                    :icon="['fas', 'icons']"
                    class="statIcon"
                    role="img"
                    :aria-label="t('Description.Video Category')"
                  />{{ metadata.categories.join(', ') }}</bdi>
                </FtInlineMetadata>
                <FtInlineMetadata
                  v-if="engagement.length"
                  class="externalMediaMetrics"
                  icon-labels
                >
                  <span
                    v-for="item in engagement"
                    :key="item.label"
                  ><FtIcon
                    :icon="item.icon"
                    class="statIcon"
                  />{{ item.text }}</span>
                </FtInlineMetadata>
              </div>
              <WatchVideoLikes
                :like-count="metadata.likeCount"
                :dislike-count="metadata.dislikeCount"
              />
            </div>
            <div class="externalMediaCreator">
              <!-- Like the watch page: the avatar beside the name and the follow button -->
              <div
                v-if="(creatorName || creatorChannel) && !hideUploader"
                class="externalMediaCreatorIdentity"
              >
                <!-- Channels of the platforms the user uses open in the app. The name is the link's tab stop,
                     so the avatar only shows beside it. -->
                <!-- Like on Twitch, the avatar of a live channel says so -->
                <span
                  v-if="creatorAvatarUrl && creatorName"
                  class="externalMediaCreatorAvatarFrame"
                >
                  <component
                    :is="creatorLinkTag"
                    class="externalMediaCreatorAvatarLink"
                    tabindex="-1"
                    aria-hidden="true"
                    v-bind="creatorLinkAttributes"
                  >
                    <FtRetryImage
                      :fallback-icon="['fas', 'circle-user']"
                      :src="creatorAvatarUrl"
                      class="externalMediaCreatorAvatar"
                      alt=""
                    />
                  </component>
                  <span
                    v-if="isLiveNow"
                    class="externalMediaLiveBadge"
                  >{{ t('Video.Live') }}</span>
                </span>
                <div>
                  <component
                    :is="creatorLinkTag"
                    v-if="creatorName"
                    class="externalMediaCreatorProfile"
                    dir="auto"
                    v-bind="creatorLinkAttributes"
                  >
                    {{ creatorName }}
                  </component>
                  <!-- Like on Twitch, the channels it streams with open their cards -->
                  <p
                    v-if="streamCollaborators.length > 0"
                    class="externalMediaLiveWith"
                  >
                    <span class="externalMediaLiveWithLabel">{{ t('Video.Stream Together.Live With') }}</span>
                    <component
                      :is="enableChannelLinks ? 'button' : 'span'"
                      v-for="collaborator in streamCollaborators"
                      :key="collaborator.id"
                      :type="enableChannelLinks ? 'button' : null"
                      class="externalMediaLiveWithChannel"
                      :class="{ unlinked: !enableChannelLinks }"
                      @click="enableChannelLinks && openStreamCollaborator(collaborator, $event)"
                    >
                      <FtRetryImage
                        :fallback-icon="['fas', 'circle-user']"
                        :src="collaborator.avatar ?? ''"
                        class="externalMediaLiveWithAvatar"
                        alt=""
                      />
                      <bdi>{{ collaborator.name }}</bdi>
                    </component>
                  </p>
                  <PlatformFollowButton
                    v-if="followableCreatorChannel && !hideUnsubscribeButton"
                    :platform="followableCreatorChannel.platform"
                    :channel-id="followableCreatorChannel.id"
                  />
                </div>
              </div>
              <WatchVideoToolbar
                :actions="toolbarActions"
                :overflow-order="TOOLBAR_OVERFLOW_ORDER"
              >
                <template #primary="{ inToolbar }">
                  <!-- Like on the watch page, media can be saved in playlists -->
                  <FtIconButton
                    v-if="mediaPlaylistSaving.canSave.value"
                    :title="t('User Playlists.Add to Playlist')"
                    :icon="mediaPlaylistSaving.addToPlaylistIcon.value"
                    theme="base-no-default"
                    force-dropdown
                    mobile-sheet
                  >
                    <FtAddToPlaylistDropdown :video-data="mediaPlaylistEntry" />
                  </FtIconButton>
                  <FtIconButton
                    v-if="inToolbar('quickBookmark')"
                    :title="toolbarActions.quickBookmark.label"
                    :icon="toolbarActions.quickBookmark.icon"
                    class="quickBookmarkVideoIcon"
                    :class="{ bookmarked: mediaPlaylistSaving.isQuickBookmarked.value }"
                    :theme="mediaPlaylistSaving.isQuickBookmarked.value ? 'base-no-default favorite' : 'base-no-default'"
                    @click="toolbarActions.quickBookmark.run()"
                  />
                  <WatchChannelSettingsButton
                    v-if="source"
                    :channel-id="channelPreferenceKey"
                    :current-playback-rate="currentPlaybackRate"
                    :current-video-quality="currentVideoQuality"
                    :current-audio-track="currentAudioTrack"
                    :current-subtitles-state="currentSubtitlesState"
                    :current-volume="currentVolume"
                    :current-volume-boost="currentVolumeBoost"
                    :types="channelPreferenceTypes"
                    @save="saveChannelPreferenceManually"
                  />
                  <template
                    v-for="key in ['liveChat', 'transcript']"
                    :key="key"
                  >
                    <FtIconButton
                      v-if="inToolbar(key)"
                      :title="toolbarActions[key].label"
                      :icon="toolbarActions[key].icon"
                      :class="{ toolbarActive: toolbarActions[key].active }"
                      theme="base-no-default"
                      :aria-pressed="toolbarActions[key].active"
                      @click="toolbarActions[key].run()"
                    />
                  </template>
                </template>
                <template #secondary="{ inToolbar }">
                  <FtShareButton
                    v-if="!hideSharingActions"
                    id=""
                    :external-url="mediaUrl"
                    :get-timestamp="source?.isLive ? null : getCurrentTime"
                    theme="base-no-default"
                  />
                  <FtIconButton
                    v-if="inToolbar('externalPlayer')"
                    :title="toolbarActions.externalPlayer.label"
                    :icon="toolbarActions.externalPlayer.icon"
                    theme="base-no-default"
                    @click="openInExternalPlayer"
                  />
                </template>
                <template #trailing>
                  <FtButton
                    v-if="downloadAvailable"
                    ref="downloadButton"
                    class="downloadButton"
                    :title="t('Downloads.Download')"
                    :aria-label="t('Downloads.Download')"
                    aria-haspopup="menu"
                    :icon="['fas', 'download']"
                    theme="secondary"
                    shape="square"
                    @click="openDownloadMenu"
                  >
                    <template #label>
                      <span class="downloadLabel">{{ t('Downloads.Download') }}</span>
                    </template>
                  </FtButton>
                </template>
              </WatchVideoToolbar>
            </div>
          </FtCard>
          <FtCard
            v-if="metadataRows.length"
            class="watchVideo externalMediaExtra"
          >
            <h2>{{ t('Video.Metadata') }}</h2>
            <dl>
              <div
                v-for="item in metadataRows"
                :key="item.label"
              >
                <dt>{{ item.label }}</dt>
                <dd dir="auto">
                  {{ item.value }}
                </dd>
              </div>
            </dl>
          </FtCard>
          <PhoneDescriptionButton
            v-if="phonePanelsEnabled && hasDescription"
            :description="descriptionHtml"
            :tags="metadata.tags"
            :license="metadata.license"
            :panel-open="mobilePanel === 'description'"
            class="watchVideo phoneDescriptionPreview"
            @open="mobilePanel = 'description'"
          />
          <PhonePanelButton
            v-if="phonePanelsEnabled && nextInQueue"
            class="watchVideo phoneQueueButton"
            :icon="['fas', 'queue']"
            :label="t('Video.Queue')"
            :preview="nextInQueueTitle"
            :expanded="mobilePanel === 'queue'"
            @open="mobilePanel = 'queue'"
          />
          <PhonePanelButton
            v-if="phonePanelsEnabled && playlistPanelAvailable"
            class="watchVideo phonePlaylistButton"
            :icon="['fas', 'list']"
            :label="t('Playlist.Playlist')"
            :expanded="mobilePanel === 'playlist'"
            @open="mobilePanel = 'playlist'"
          />
          <Teleport
            :to="pageLayout.slotOf('description') || 'body'"
            :disabled="!pageLayout.slotOf('description')"
          >
            <FtPhonePanel
              :enabled="phonePanelsEnabled"
              :open="mobilePanel === 'description'"
              class="phoneDescriptionPanel"
              :title="t('Description.Title')"
              :icon="['fas', 'align-left']"
              @close="mobilePanel = null"
            >
              <WatchVideoDescription
                v-if="hasDescription"
                class="watchVideo externalMediaDescription"
                :description="descriptionHtml"
                :tags="metadata.tags"
                :tag-platform="followableCreatorChannel?.platform ?? null"
                :license="metadata.license"
                :always-expanded="phonePanelsEnabled"
                :expanded="descriptionMode === 'expanded'"
                @timestamp-event="seekTo"
              />
            </FtPhonePanel>
          </Teleport>
          <div
            v-if="pageLayout.active"
            v-panel-slots="pageLayout.regions.below"
          />
        </div>
      </template>
      <aside class="sidebarArea">
        <template v-if="showsMediaState">
          <Teleport
            :to="pageLayout.slotOf('liveChat') || 'body'"
            :disabled="!pageLayout.slotOf('liveChat')"
          >
            <FtCard
              v-if="!phonePanelsEnabled && loading && chatAvailable && chatOpen"
              class="watchVideoSideBar externalMediaChatSkeleton"
              :style="twitchChatSize ? { blockSize: `${twitchChatSize}px` } : null"
              aria-hidden="true"
            >
              <div class="externalMediaChatSkeletonTitle ft-shimmer" />
              <LiveChatSkeleton />
            </FtCard>
          </Teleport>
        </template>
        <template v-else>
          <WatchSidebarPanel
            :slot-target="pageLayout.slotOf('chapters')"
            :phone-enabled="phonePanelsEnabled"
            :phone-open="chaptersSheetOpen"
            :title="t('Chapters.Chapters')"
            :icon="['fas', 'list-ol']"
            @close="reason => closeSidebarPanel(reason, false, () => setChaptersOpen(false))"
          >
            <WatchVideoChaptersPanel
              v-if="chaptersPanelOpen"
              class="watchVideoSideBar"
              :title="t('Chapters.Chapters')"
              :chapters="chapters"
              :chapter-thumbnails="chapterThumbnails"
              :current-chapter-index="currentChapterIndex"
              :fallback-thumbnail="thumbnail"
              :looped-chapter-index="loopedChapterIndex"
              :hide-links="localFileId !== null"
              @close="setChaptersOpen(false)"
              @timestamp-event="seekTo"
              @copy-timestamp="copyChapterTimestamp"
              @loop-chapter="player?.toggleChapterLoop($event)"
            />
          </WatchSidebarPanel>
          <WatchSidebarPanel
            :dock-target="fullscreenDocks.transcript.target"
            :slot-target="pageLayout.slotOf('transcript')"
            :phone-enabled="phonePanelsEnabled"
            :phone-open="mobilePanel === 'transcript'"
            :title="t('Video.Transcript.Title')"
            custom-header
            @close="reason => closeSidebarPanel(reason, fullscreenDocks.transcript.open, closeTranscript)"
          >
            <WatchVideoTranscript
              v-if="transcriptPanelOpen"
              :captions="transcriptCaptions"
              :current-time="getCurrentTime"
              :preferred-caption-index="preferredTranscriptCaptionIndex"
              :video-title="info.title ?? ''"
              :fullscreen-overlay="fullscreenDocks.transcript.open"
              class="watchVideoSideBar watchVideoTranscript"
              @close="closeTranscript"
              @timestamp-event="playTranscriptSegment"
            />
          </WatchSidebarPanel>
          <WatchSidebarPanel
            :dock-target="fullscreenDocks.liveChat.target"
            :slot-target="pageLayout.slotOf('liveChat')"
            :phone-enabled="phonePanelsEnabled"
            :phone-open="mobilePanel === 'chat'"
            :title="twitchChatTarget?.type === 'replay' ? t('Video.Live Chat Replay') : t('Video.Live Chat')"
            custom-header
            anchor-bottom
            @close="reason => closeSidebarPanel(reason, fullscreenDocks.liveChat.open, closeChat)"
          >
            <TwitchChat
              v-if="chatAvailable && chatOpen"
              ref="twitchChat"
              :key="`${twitchChatTarget.type}:${twitchChatTarget.id}`"
              class="watchVideoSideBar phoneLiveChat"
              :target="twitchChatTarget"
              :saved-chat="savedChat"
              :time-offset="chatTimeOffset"
              :channel-name="creatorName"
              :current-time="getCurrentTime"
              :seek-count="seekCount"
              :seeking="seeking"
              :fullscreen-overlay="fullscreenDocks.liveChat.open"
              @close="closeChat"
            />
          </WatchSidebarPanel>
        </template>
        <!-- The queue and the playlist also stay while media loads, so they can
             skip media that fails to load. -->
        <WatchSidebarPanel
          :dock-target="fullscreenDocks.queue.target"
          :slot-target="pageLayout.slotOf('queue')"
          :phone-enabled="phonePanelsEnabled"
          :phone-open="mobilePanel === 'queue'"
          :title="t('Video.Queue')"
          custom-header
          @close="reason => closeSidebarPanel(reason, fullscreenDocks.queue.open, closeQueue)"
        >
          <WatchVideoQueue
            v-if="queueAvailable"
            ref="watchVideoQueue"
            :fullscreen-overlay="fullscreenDocks.queue.open"
            class="watchVideoSideBar watchVideoQueue"
            @close="player?.setDockedPanel('queue', false)"
            @pause-player="player?.pause()"
          />
        </WatchSidebarPanel>
        <WatchSidebarPanel
          :dock-target="fullscreenDocks.playlist.target"
          :slot-target="pageLayout.slotOf('playlist')"
          :phone-enabled="phonePanelsEnabled"
          :phone-open="mobilePanel === 'playlist'"
          :title="t('Playlist.Playlist')"
          custom-header
          :transition="null"
          @close="reason => closeSidebarPanel(reason, fullscreenDocks.playlist.open, closePlaylist)"
        >
          <WatchVideoPlaylist
            v-if="playlistPanelAvailable"
            ref="watchVideoPlaylist"
            :watch-view-loading="loading"
            :playlist-id="mediaPlaylist.playlist.value._id"
            playlist-type="user"
            :video-id="historyId"
            :playlist-item-id="mediaPlaylist.playlistItemId.value"
            :fullscreen-overlay="fullscreenDocks.playlist.open"
            :phone-panel="phonePanelsEnabled"
            class="watchVideoSideBar watchVideoPlaylist resizablePlaylist"
            :class="{ theatrePlaylist: useTheatreMode }"
            @close="closePlaylist"
            @pause-player="player?.pause()"
            @restart-current-video="restartMedia"
            @skip-availability-change="availability => playlistSkipAvailability = availability"
          />
        </WatchSidebarPanel>
        <div
          v-if="pageLayout.active"
          v-panel-slots="pageLayout.regions.end"
        />
      </aside>
      <div
        v-if="pageLayout.active"
        v-panel-slots="pageLayout.regions.start"
        class="sidebarArea startSidebarArea"
      />
    </div>
    <FtStreamTogetherPopover
      v-if="streamCollaborators.length > 0"
      :target="streamTogetherTrigger"
      :channels="streamTogetherRows"
      platform="twitch"
      :summary="streamTogetherSummary"
    />
    <WatchVideoDownloadPrompt
      v-if="enableDownloads && showDownloadPrompt"
      :key="mediaUrl"
      :external-url="mediaUrl"
      :media-info="info"
      :title="info?.title || mediaUrl"
      :thumbnail="thumbnail"
      @close="showDownloadPrompt = false"
    />
  </main>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, onUnmounted, provide, reactive, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'
import ExternalMediaLiveUptime from './ExternalMediaLiveUptime.vue'

import FtButton from '../../components/FtButton/FtButton.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtFixedBackground from '../../components/FtFixedBackground/FtFixedBackground.vue'
import FtInlineMetadata from '../../components/FtInlineMetadata/FtInlineMetadata.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtAddToPlaylistDropdown from '../../components/FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtRetryImage from '../../components/FtRetryImage.vue'
import FtStreamTogetherPopover from '../../components/FtStreamTogetherPopover/FtStreamTogetherPopover.vue'
import FtShareButton from '../../components/FtShareButton/FtShareButton.vue'
import FtAgeRestricted from '../../components/FtAgeRestricted/FtAgeRestricted.vue'
import FtShakaVideoPlayer from '../../components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue'
import WatchVideoDescription from '../../components/WatchVideoDescription/WatchVideoDescription.vue'
import PhoneDescriptionButton from '../../components/PhoneDescriptionButton/PhoneDescriptionButton.vue'
import PhonePanelButton from '../../components/PhonePanelButton/PhonePanelButton.vue'
import WatchVideoChaptersPanel from '../../components/WatchVideoChaptersPanel/WatchVideoChaptersPanel.vue'
import WatchVideoDownloadPrompt from '../../components/WatchVideoDownloadPrompt/lazyWatchVideoDownloadPrompt'
import WatchVideoLikes from '../../components/WatchVideoLikes/WatchVideoLikes.vue'
import WatchVideoTranscript from '../../components/WatchVideoTranscript/WatchVideoTranscript.vue'
import WatchVideoQueue from '../../components/WatchVideoQueue/WatchVideoQueue.vue'
import WatchVideoPlaylist from '../../components/WatchVideoPlaylist/WatchVideoPlaylist.vue'
import WatchSidebarPanel from '../../components/WatchSidebarPanel/WatchSidebarPanel.vue'
import WatchVideoToolbar from '../../components/WatchVideoToolbar/WatchVideoToolbar.vue'
import WatchVideoInfoSkeleton from '../../components/WatchVideoInfoSkeleton/WatchVideoInfoSkeleton.vue'
import LiveChatSkeleton from '../../components/LiveChatSkeleton/LiveChatSkeleton.vue'
import FtPhonePanel from '../../components/FtPhonePanel/FtPhonePanel.vue'
import TwitchChat from './TwitchChat.vue'
import PlatformFollowButton from '../../components/PlatformFollowButton/PlatformFollowButton.vue'
import WatchChannelSettingsButton from '../../components/WatchChannelSettingsButton/WatchChannelSettingsButton.vue'
import { getTwitchChannelUrl, getTwitchChatTarget, parseTwitchChannelLogin, TWITCH_LIVE_AUTOPLAY_QUERY } from '../../../twitchUrls'
import { getStreamTogetherRows } from '../../helpers/streamTogether'
import { addAppExitTask, removeAppExitTask, trackAppExitWrite } from '../../helpers/appExit.js'
import { getDataScope } from '../../../datastores/handlers/dataScope.js'
import { isAppInBackground } from '../../helpers/appVisibility.js'
import { markFeedItemNotificationsRead, markLiveStreamNotificationsRead } from '../../helpers/notificationHistory'
import { getExternalYtDlpPlaybackSource, releaseTwitchVodRegistration } from '../../helpers/player/ytDlpPlayback'
import { buildYtDlpPlaybackCacheKey } from '../../helpers/player/ytDlpPlaybackPreload'
import { preloadRssEpisodes, selectUpcomingRssEpisodes } from '../../helpers/player/upcomingMediaPreload'
import { retainIosMediaSources } from '../../helpers/player/dlnaCast'
import { createWatchLayoutAnimator, isTheatreLayoutAvailable } from '../../helpers/watchLayout'
import { useRootClass } from '../../helpers/rootClasses'
import { getPreferredCaption } from '../../../captionLanguages'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { usePanelSize } from '../../composables/usePanelSize'
import { getWatchPageLayoutAction, useWatchPageLayout } from '../../composables/useWatchPageLayout'
import { vPanelSlots } from '../../directives/vPanelSlots'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import { mayBeBlockedProxy } from '../../helpers/proxyBlockHint'
import { getDeArrowTitle, loadDeArrowDetails, usesDeArrowThumbnails } from '../../helpers/sponsorblock'
import { createCleanupSignal } from '../../helpers/abortable'
import { usesYtDlpCookiesFor } from '../../../ytDlpCookieUses'
import { formatViewCount, getRelativeTimeFromDate, openInExternalPlayer as openInExternalPlayerHelper, showToast } from '../../helpers/utils'
import {
  autoSaveChannelPreference,
  CHANNEL_PREFERENCE_TYPES,
  getSavedChannelPreference,
  saveChannelPreferenceWithToast
} from '../../helpers/channel-preferences'
import { getPlatformChannelPreferenceKey } from '../../helpers/platformChannelPreferenceKey'
import { formatDate, formatDateTime } from '../../helpers/dateFormat'
import { escapeHTML } from '../../helpers/feed-metadata'
import { useMediaSessionMetadata } from '../../composables/useMediaSessionMetadata'
import { usePlatformChannelAvatar } from '../../composables/usePlatformChannelAvatar'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
import { isYtDlpMediaUrl } from '../../../ytDlpMediaUrl'
import { getLocalFileId } from '../../../localFiles'
import { isLiteBuild, supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import {
  describeLocalFile, getLocalFilePosition, getLocalFileTitle, lastOpenedLocalFile, markLocalFilePlayed, openLocalFile, requestLocalFiles, saveLocalFilePosition
} from '../../helpers/localFiles'
import { findUndecodedTrack } from '../../helpers/player/undecodedTrack'
import { canChooseLocalFiles, localFiles } from '../../platform/localFiles'
import { probeLocalFile } from '../../helpers/localFileProbe'
import { saveLiveStreamRecording } from '../../helpers/endedLiveStreams'
import { isListedInPlaylist } from '../../helpers/playlistVideos'
import { SAME_LIVE_STREAM_TOLERANCE_MS, getExternalMediaAuthorId, getExternalMediaHistoryId } from '../../helpers/externalMediaHistory'
import { webUrl, ytDlpDate } from '../../helpers/sharedMediaEntry'
import { normalizeHttpUrl } from '../../../sharedUtils'
import { useMediaPagePlaylist } from '../../composables/useMediaPagePlaylist'
import { useMediaPlaylistSaving } from '../../composables/useMediaPlaylistSaving'
import { useAutoplayInterruption } from '../../composables/useAutoplayInterruption'
import { fetchPodcastChapters, findSearchedPodcastEpisode, isMediaFileTitle, toMediaChapters, withMediaFileMetadata } from '../../helpers/podcasts'
import { findRssFeedItem, isRssFeedMediaUrl, loadRssFeedCache, rssFeedItems, setRssFeedItemsSeen } from '../../helpers/rssFeeds'
import { findMediaFileFeedUrl, getRssFeedLinkAttributes } from '../../helpers/rssFeedLinks'
import {
  HISTORY_MIN_PLAYBACK_SECONDS,
  WATCH_PROGRESS_AUTOSAVE_INTERVAL_MS,
  hasReachedWatchedThreshold,
  isHistoryEntryWatched,
} from '../../helpers/history'
import { findPlatformChannel } from '../../../platforms/index'
import { getPlatformChannelRoute } from '../../../platforms/routes'
import { isPlatformEnabled } from '../../helpers/enabledPlatforms'
import { createWatchTimeTracker } from '../../helpers/watchTimeTracker'
import { useTwitchLiveInfo } from '../../composables/useTwitchLiveInfo'
import { routeWithoutQuery } from '../../tabs/routes'
import { useIncognitoTab, useTabAvatar, useTabContext, useTabLifecycle, useTabTitle } from '../../tabs/TabContext'
import { tabMediaCoordinator } from '../../tabs/TabMediaCoordinator'
import { openDownloadFiles } from '../../helpers/downloadFiles'
import { downloadRecordsLoaded } from '../../helpers/downloadRecords'
import { downloadedFileMimeType, downloadFileTitle, findExternalMediaDownload, isSectionDownload, watchRouteForVideo } from '../../helpers/downloadPlayback'
import { holdMedia } from '../../helpers/watchedDownloads'
import { useSavedTwitchChat } from '../../composables/useSavedTwitchChat'
import { parseDownloadTimestamp } from '../../../ytDlpArguments'
import { mapExternalPlaybackMetadata } from '../../../ytDlpMetadata'
import { withTabTitle } from '../../helpers/tabTitles'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { useDeviceToolbarAction } from '../../helpers/tab-device-menu'
import { setWatchTimestamp } from '../../store/modules/tabs'
import { downloadTemplateMenuItems } from '../../helpers/templateDownloads'
import { requestQueuedPlayback, takeQueuedPlayback } from '../../helpers/queuedPlayback'
import store from '../../store/index'
import { leaveTvPlayback } from '../../helpers/tvPlayback'
import { releaseAndroidRotationFullscreenHandoff } from '../../helpers/player/androidFullscreen'
import { createFullWindowCover } from '../../helpers/player/fullWindowPage'

const route = useRoute()
const router = useRouter()
const { t, locale } = useI18n()
// The chat skeleton takes the height the chat was resized to.
const twitchChatSize = usePanelSize('opentubex-twitch-chat-panel-height')
const relativeTimeNow = useRelativeTimeClock()
const setTabTitle = useTabTitle()
const setTabAvatar = useTabAvatar()
const { tabId, isTabPresented } = useTabContext()
const isIncognitoTab = useIncognitoTab()
/** Whether the media plays from a download of only a section of it, whose timeline isn't the media's */
const playsSection = ref(false)
/** The second of the media that such a section starts at */
const sectionStart = ref(0)
/** The downloaded files the page plays, which iOS only opens for as long as it does */
let openedFiles = null
const { savedChat, openChat, closeChat: closeSavedChat } = useSavedTwitchChat()
// Custom arguments can also cut the download, which only its saved chat knows the start of
const chatTimeOffset = computed(() => playsSection.value ? savedChat.value?.file.value?.video.start ?? sectionStart.value : 0)
// Incognito tabs still resume from saved progress, but save nothing. A
// section's end doesn't mean the whole media was watched.
const savesHistory = computed(() => store.getters.getRememberHistory && !isIncognitoTab.value && !playsSection.value)

const loading = ref(true)
const errorMessage = ref('')
// The page shows that media loads or failed to load in place of its player and details.
const showsMediaState = computed(() => loading.value || errorMessage.value !== '')
const info = shallowRef(null)
const source = shallowRef(null)
// yt-dlp's streams and captions on iOS, including the ones the viewer can switch to later
retainIosMediaSources(() => source.value
  ? [
      source.value.manifestSrc,
      source.value.separateAudioUrl,
      ...source.value.legacyFormats.map(format => format.url),
      ...source.value.captions.map(caption => caption.url),
      ...source.value.captionTranslations.map(caption => caption.url)
    ]
  : [])
const player = useTemplateRef('player')
const companionAudio = useTemplateRef('companionAudio')
const companionAudioNeeded = ref(false)
// Coub media loops both tracks without ending, so nothing plays next.
const companionLoopsEndlessly = ref(false)
// A video looping over a longer soundtrack ends with the soundtrack. The player
// reads its position through getters, so that each timeupdate updates only what
// depends on it, instead of passing a new object that renders this page and the
// whole player again.
const soundtrackActive = ref(false)
const soundtrackTime = ref(0)
const soundtrackDuration = ref(Number.NaN)
const soundtrackTimelineSource = {
  get currentTime() { return soundtrackTime.value },
  get duration() { return soundtrackDuration.value },
}
const soundtrackTimeline = computed(() => soundtrackActive.value ? soundtrackTimelineSource : null)
const videoLayout = useTemplateRef('videoLayout')
const phoneLayout = usePhoneLayout()
provide('phonePanelPlayer', () => player.value?.$refs.container)
provide('phonePanelInlinePlayer', () => player.value?.scrollMiniPlayerActive
  ? player.value.$refs.scrollMiniPlaceholder
  : player.value?.$refs.container)
const mediaUrl = ref('')
/** Media whose downloaded file failed to play, which streams until it opens again */
let streamedUrl = null
/**
 * The hold on the media the page shows, which keeps the cleanup of watched
 * downloads from deleting its download until the page leaves it, also while it streams
 * @type {(import('../../helpers/watchedDownloads').MediaHold & { historyId: string }) | null}
 */
let mediaHold = null
/** @type {AbortController | null} */
let feedChaptersController = null
const currentTime = ref(0)
const startTime = ref(null)
/** @type {number | null} where a timestamp link starts the media, instead of the saved position */
let startTimestamp = null
/** Whether `startTimestamp` is where the media played when the tab reloaded, see `prepareReload` */
let startsAfterReload = false
/**
 * Where playback failed, for a retry to continue there, and the timestamp link
 * it followed. A link opened since then replaces the position.
 * @type {{ position: number, timestamp: unknown } | null}
 */
let failedPlayback = null
/** @type {string | undefined | null} the timestamp query the position already follows */
let appliedQueryTimestamp = null
/** @type {number | null} where the viewer seeked to, until the media joins the history */
let historyChosenSeconds = null
/** @type {number | null} how far into its broadcast a live stream last played, for its recording to continue there */
let livePosition = null
/** @type {number | null} the start of the stream that Twitch had when the media loaded, in ms since the epoch */
let loadedStreamStartedAt = null
let lastPositionSave = 0
let lastSavedPosition = 0
// Whether the last save ran during playback, which syncs less often
let lastSaveWhilePlaying = false
let lastPlaybackPosition = 0
let hasBeenPresented = isTabPresented?.value ?? true
// Like on the watch page, whether the media started loading in a tab the user had
// not opened yet, which starts it once they do, see `autoplayVideosOpenedInBackground`
const openedInBackground = ref(false)
watch(() => isTabPresented?.value, presented => {
  if (presented) {
    hasBeenPresented = true
    addToHistoryOnce()
  } else {
    // Phone sheets open outside this page, so like on the watch page, hiding
    // the page, such as while it plays in the mini player, closes them.
    mobilePanel.value = null
  }
})
/**
 * Whether the live stream plays on its own in a background tab that the user
 * hasn't opened yet, see main/twitchLiveAutoplay.js. It plays silently, at its
 * lowest quality, and counts as watching only for the Twitch account.
 */
const autoplaysInBackground = ref(route.query[TWITCH_LIVE_AUTOPLAY_QUERY] !== undefined && !(isTabPresented?.value ?? true))
watch(() => isTabPresented?.value ?? true, presented => {
  if (!presented) return
  const tookOver = autoplaysInBackground.value
  autoplaysInBackground.value = false
  // Watching it starts now, within the digital wellbeing limits
  if (tookOver && player.value?.isPaused() === false && !blockPlaybackForWellbeing()) store.commit('markWellbeingPlay', Date.now())
  if (!(TWITCH_LIVE_AUTOPLAY_QUERY in route.query)) return
  // The tab is the user's now, so the app neither closes it nor plays the stream again
  const query = { ...route.query }
  delete query[TWITCH_LIVE_AUTOPLAY_QUERY]
  router.replace({ path: route.path, query, hash: route.hash, state: { preserveScroll: true } })
}, { immediate: true })
// Like on the watch page, media joins the history once the viewer has played
// it for a few seconds or chosen a position, see engageHistory.
let historyAdded = false
let historyPlaybackSeconds = 0
let historyEngaged = false
/** @type {Promise<unknown> | null} the watched write of the loaded media */
let watchedMarkPending = null
/**
 * The data scopes whose history this playback marked the media watched in.
 * Each playback marks it once, so unmarking it stays.
 * @type {Set<string | null>}
 */
const watchedMarkScopes = new Set()
const historyId = computed(() => getExternalMediaHistoryId(mediaUrl.value))
/** The file of this device that the page plays, which never joins the history */
const localFileId = computed(() => getLocalFileId(mediaUrl.value))
/** What to call media without a title. The address of a local file says nothing. */
const mediaLabel = computed(() => localFileId.value === null ? mediaUrl.value : t('Downloads.Local File'))
/** @type {import('../../helpers/localFiles').PlayedLocalFile | null} */
let localFile = null
/** @type {import('../../helpers/localFileDetails').LocalFileDetails | null} */
let localFileDetails = null
/** @type {AbortController | null} */
let undecodedTrackNotice = null
let localFilePlayedSeconds = 0
const localFileGone = ref(false)
const historyEntry = computed(() => historyId.value ? store.getters.getHistoryCacheById[historyId.value] : undefined)
// Media opened from a user playlist continues with its next entry.
const mediaPlaylist = useMediaPagePlaylist({
  route,
  tabId,
  getHistoryId: () => historyId.value,
  isIncognito: () => isIncognitoTab.value,
  getThumbnail: () => thumbnail.value || null,
})
const showChapters = ref(false)
const showDownloadPrompt = ref(false)
const enableDownloads = computed(() => store.getters.getEnableDownloads)
const downloadButton = useTemplateRef('downloadButton')
const downloadMenuItems = computed(() => downloadTemplateMenuItems({
  target: () => ({
    externalUrl: mediaUrl.value,
    title: info.value?.title || mediaUrl.value,
    thumbnail: thumbnail.value
  }),
  customize: () => { showDownloadPrompt.value = true },
  t,
  locale
}))

function openDownloadMenu() {
  openButtonMenu(downloadButton.value.$el, downloadMenuItems, t('Downloads.Download'))
}
const musicMode = computed(() => store.getters.getTabMusicMode(tabId))
const defaultPlaybackRate = computed(() => store.getters.getDefaultPlayback)
const currentPlaybackRate = ref(defaultPlaybackRate.value)
/** @type {import('vue').Ref<boolean | null>} null until the player reports it */
const playbackRateControlsShown = ref(null)
/** @type {import('vue').Ref<string | null>} */
const currentVideoQuality = ref(null)
/** @type {import('vue').ShallowRef<import('../../helpers/player/defaultAudioTrack').PickedAudioTrack | null>} the user's choice for this media, which retries keep */
const pickedAudioTrack = shallowRef(null)
/** @type {import('vue').Ref<string | null>} the language to save for the playing audio track, null without a choice */
const currentAudioTrack = ref(null)
/** @type {import('vue').Ref<boolean | null>} the player reports these once it has loaded */
const currentSubtitlesState = ref(null)
/** @type {import('vue').Ref<number | null>} */
const currentVolume = ref(null)
/** @type {import('vue').Ref<number | null>} also null while the player offers no volume boost */
const currentVolumeBoost = ref(null)
/** Whether the loaded media starts at its channel's speed and quality, which retries keep */
let channelPreferencesApplied = false
const ambientModeActive = computed(() => store.getters.getAmbientMode && source.value && !source.value.audioOnly)
// Ambient light extends past the layout, so the app clips its overflow.
useRootClass('appAmbientMode', () => Boolean(ambientModeActive.value))
const attemptUsedCookies = ref(false)
const drmError = ref(false)
const seekCount = ref(0)
const seeking = ref(false)
const chatOpen = ref(true)
const useTheatreMode = ref(false)
// Like on the watch page, Android and iOS start players inline, except that
// Android supports the fullscreen modes. Each media starts in the default
// viewing mode, as it does not play on into the next.
const defaultViewingMode = computed(() => {
  // The TV layout plays every video over the whole screen.
  if (store.getters.getTvLayout) return 'fullwindow_always_on'
  const mode = store.getters.getDefaultViewingMode
  return process.env.IS_CAPACITOR && (process.env.IS_IOS || !mode.startsWith('fullscreen')) ? 'default' : mode
})
// Back while media loads in full window, or portrait on Android, starts it
// inline, also when it loads again after an error.
const leftFullWindow = ref(false)
const startsInFullWindow = computed(() => !autoplaysInBackground.value && !leftFullWindow.value &&
  defaultViewingMode.value.startsWith('fullwindow'))
const loadingInFullWindow = computed(() => loading.value && startsInFullWindow.value && isTabPresented?.value !== false)
const fullWindowCover = createFullWindowCover(tabId)
watch(loadingInFullWindow, covers => {
  if (covers) fullWindowCover.show(handleBackWhileLoading, startInline)
  else fullWindowCover.hide()
}, { immediate: true })

function handleBackWhileLoading() {
  if (store.getters.getTvLayout) leaveTvPlayback(tabId)
  else startInline()
}

function startInline() {
  leftFullWindow.value = true
  releaseAndroidRotationFullscreenHandoff(videoLayout.value)
}

/** @param {ToggleEvent} event */
function handleFullscreenHostToggle(event) {
  if (event.newState === 'closed' && loadingInFullWindow.value) leftFullWindow.value = true
}

// The player hands Android's rotation fullscreen to the next one in this
// element. Once the element is gone, such as with the page, nothing adopts it.
/** @type {HTMLElement | null} */
let fullscreenHost = null
watch(videoLayout, host => {
  releaseAndroidRotationFullscreenHandoff(fullscreenHost)
  fullscreenHost = host
}, { flush: 'post' })
onUnmounted(() => releaseAndroidRotationFullscreenHandoff(fullscreenHost))

let theatreModeToggledManually = false
const layoutAnimator = createWatchLayoutAnimator()
const theatreLayoutAvailable = ref(isTheatreLayoutAvailable(store))
const showTranscript = ref(false)
// The player only offers the live chat, transcript and queue docks for external
// media. Like on the watch page, a dock's target is only set while it is open.
const fullscreenDocks = reactive({
  liveChat: { open: false, target: null },
  transcript: { open: false, target: null },
  queue: { open: false, target: null },
  playlist: { open: false, target: null },
})
// Like on the watch page, phones show the panels as sheets over the page.
const phonePanelsEnabled = computed(() => phoneLayout.value && !Object.values(fullscreenDocks).some(dock => dock.open))
let loadGeneration = 0
// Whether the media plays from yt-dlp's metadata of an earlier load, which may have gone stale
let sourceFromCache = false
// Whether the media is playing, which the element no longer tells once it failed,
// and whether it played at all, unlike a position the player only restored
let mediaPlaying = false
let mediaStarted = false
// A replacement for media the viewer paused stays paused
const pausedForRecovery = ref(false)
const canRetryWithCookies = computed(() => errorMessage.value && !drmError.value && isYtDlpMediaUrl(mediaUrl.value) && !attemptUsedCookies.value &&
  hasConfiguredRestrictedPlaybackAuthentication(store.getters))
/** The setting stays while no cookies are configured anymore. */
function usesCookiesForPlayback() {
  return usesYtDlpCookiesFor(store.getters.getYtDlpCookieUses, 'playback') && hasConfiguredRestrictedPlaybackAuthentication(store.getters)
}

let seekTimer = null
// Digital wellbeing limits count playback even when watch statistics are off.
const watchTimeTracker = createWatchTimeTracker(
  () => !loading.value && !autoplaysInBackground.value && player.value?.isPaused() === false,
  (date, seconds, retry, source) => store.dispatch('recordPlaybackTime', { date, seconds, isShort: false, incognito: isIncognitoTab.value, retry, source }),
  {
    // Like the history, only the channels of supported platforms are known,
    // and a later extraction that lacks the creator keeps the saved one.
    getSource: () => ({
      id: creatorAuthorId.value,
      name: creatorName.value || historyEntry.value?.author,
      videoId: historyId.value,
    }),
  }
)
const twitchLive = useTwitchLiveInfo({
  mediaUrl: () => mediaUrl.value,
  isLive: () => source.value?.isLive === true,
  isPresented: () => isTabPresented?.value ?? true,
  // Incognito tabs leave no trace, also not on Twitch.
  watchedLogin: () => loading.value || isIncognitoTab.value || player.value?.isPaused() !== false
    ? null
    : source.value?.twitchLiveLogin ?? null
})
const twitchWatchTime = twitchLive.watchTime
watch(() => store.getters.getWatchStatsResetAt, () => watchTimeTracker.clear())
// Buffered time follows the recording policy it was watched under.
watch(() => [savesHistory.value, store.getters.getEnableWatchStats], () => watchTimeTracker.clear())
// The reached daily limit that lets the current media finish, so it can resume after a pause
/** @type {import('../../store/modules/wellbeing.js').LimitKind | false} */
let wellbeingFinishing = false
watch(() => store.getters.getWellbeing.status, status => {
  // More time or a new day ends the allowance, so a later limit can't reuse it.
  if (wellbeingFinishing && status[wellbeingFinishing] !== 'reached') wellbeingFinishing = false
}, { deep: true })
watch(() => store.getters.getWellbeingPauseRequest, request => {
  // The limits count only what the user watches
  if (!request || request.shortsOnly || autoplaysInBackground.value || player.value?.isPaused() !== false) return
  // Media that ends on its own finishes first, then shows the prompt.
  if (request.untilEnd && getWellbeingPlaybackSeconds() !== null && !playbackRepeats()) {
    wellbeingFinishing = request.untilEnd
    return
  }
  player.value.pause()
  if (request.untilEnd) store.commit('showWellbeingPrompt', request.untilEnd)
})

/**
 * The time this playback still needs to reach its end, which the daily limit
 * counts in played time, so faster playback needs less.
 * @returns {number | null} null for live streams, which have no end, and
 * until a soundtrack's length tells which timeline plays and where it resumes
 */
function getWellbeingPlaybackSeconds(position = getPlaybackPosition() ?? 0) {
  const media = getPositionMedia()
  const duration = getMediaDuration()
  if (source.value?.isLive || !media || !(duration > 0) || !hasCompanionMetadata()) return null
  return Math.max(0, duration - position) / Math.max(media.playbackRate || 1, 0.01)
}

function playbackRepeats() {
  // A video looping over a longer soundtrack ends with the soundtrack.
  return getPositionMedia() === companionAudio.value ? companionLoopsEndlessly.value : player.value?.isRepeating() === true
}

const hostname = computed(() => URL.parse(mediaUrl.value)?.hostname ?? '')
const isCoub = computed(() => hostname.value === 'coub.com' || hostname.value.endsWith('.coub.com'))
const twitchChatTarget = computed(() => {
  if (loading.value || (errorMessage.value && !info.value)) return getTwitchChatTarget(mediaUrl.value, true)
  if (!info.value || !source.value) return null
  return getTwitchChatTarget(info.value.webpageUrl, source.value.isLive) ?? getTwitchChatTarget(mediaUrl.value, source.value.isLive)
})
const chatAvailable = computed(() => twitchChatTarget.value && !(twitchChatTarget.value.type === 'replay'
  ? store.getters.getHideLiveChatReplay
  : store.getters.getHideLiveChat))
const chaptersPanelOpen = computed(() => Boolean(source.value && chapters.value.length && showChapters.value))
// Media that loads in a background tab can open its chapters on its own. The
// sheet must wait until the user opens the tab.
const chaptersSheetOpen = computed(() => mobilePanel.value === 'chapters' && isTabPresented?.value !== false)
// The transcript reads WebVTT and SRT, while other sites may only offer TTML.
const transcriptCaptions = computed(() => source.value?.captions.filter(caption => caption.mimeType !== 'application/ttml+xml') ?? [])
const transcriptAvailable = computed(() => transcriptCaptions.value.length > 0 && !source.value.isLive)
const transcriptPanelOpen = computed(() => transcriptAvailable.value && showTranscript.value)
const getPreferredCaptionIndex = captions => {
  const caption = getPreferredCaption(captions, store.getters.getPreferredCaptionLocale || locale.value, store.getters.getEnableCaptionTranslations)
  return caption ? captions.indexOf(caption) : 0
}
const preferredTranscriptCaptionIndex = computed(() => getPreferredCaptionIndex(transcriptCaptions.value))
const queueAvailable = computed(() => store.getters.getWatchQueueLength > 0)
const nextInQueue = computed(() => store.getters.getNextQueuedVideo)
const nextInQueueTitle = computed(() => getDeArrowTitle(nextInQueue.value?.videoId) ?? nextInQueue.value?.title)
// Like on the watch page, the queue plays before the rest of the playlist the
// media is from, or the playlist the queue interrupted.
const nextQueuedItem = computed(() => nextInQueue.value ?? mediaPlaylist.returnItem.value ?? mediaPlaylist.nextItem.value)
watch([() => nextQueuedItem.value?.videoId, () => store.getters.getUseDeArrowTitles, usesDeArrowThumbnails], ([videoId], _previous, onCleanup) => {
  loadDeArrowDetails(videoId, createCleanupSignal(onCleanup))
}, { immediate: true })
const autoplayInterruption = useAutoplayInterruption()
// Once the media has loaded, so they don't delay it, the RSS episodes that can play next are preloaded.
const upcomingRssPreloadUrls = computed(() => loading.value
  ? []
  : selectUpcomingRssEpisodes({
      currentUrl: mediaUrl.value,
      playlistVideos: mediaPlaylist.playlist.value ? mediaPlaylist.upcomingItems.value : null,
    }))
watch(upcomingRssPreloadUrls, (urls, previousUrls) => {
  // Feed refreshes and queue changes elsewhere often leave the episodes the same
  if (previousUrls !== undefined && urls.join('\n') === previousUrls.join('\n')) return
  preloadRssEpisodes(urls, { persist: !isIncognitoTab.value, isUpcoming: url => upcomingRssPreloadUrls.value.includes(url) })
}, { immediate: true })
// Like on the watch page, the playlist the media plays from lists its entries.
const playlistPanelAvailable = computed(() => mediaPlaylist.playlist.value !== null && historyId.value !== null)
const pageLayout = useWatchPageLayout({
  layoutElement: videoLayout,
  isPanelShown,
  isAllowed: () => !phoneLayout.value,
  // Media that loads or fails replaces the info area, which can hold the queue and the playlist.
  movesPanels: [showsMediaState],
})
const theatreTogglePossible = computed(() => (theatreLayoutAvailable.value || pageLayout.active) &&
  (pageLayout.startColumnShown || pageLayout.endColumnShown))

/**
 * Like on the watch page, whether the page shows a panel, or its skeleton.
 * @param {string} panel
 */
function isPanelShown(panel) {
  // Phones show the panels as sheets instead.
  if (phonePanelsEnabled.value) return false
  switch (panel) {
    case 'description': return !showsMediaState.value && hasDescription.value
    case 'chapters': return chaptersPanelOpen.value
    case 'transcript': return transcriptPanelOpen.value
    case 'liveChat': return Boolean(chatAvailable.value && chatOpen.value)
    case 'queue': return queueAvailable.value
    case 'playlist': return playlistPanelAvailable.value
    default: return false
  }
}
// Whether the layout shows loaded media, unlike the state that replaces it
// while media loads or after it failed to load
let layoutShowsMedia = false
watch(showsMediaState, shows => { layoutShowsMedia = !shows }, { flush: 'post', immediate: true })
// This runs before the render that changes the layout, so the animator
// measures the areas where they were drawn. Media that has just loaded
// replaces the areas instead of moving them.
watch(() => pageLayout.shownColumns, () => {
  if (layoutShowsMedia && !showsMediaState.value) layoutAnimator.animate(videoLayout.value)
})
// Like on the watch page, with theatre as the default, the first panel opened
// on media without a sidebar appears below the video instead of beside it,
// unless the user has chosen a layout. So does media that loaded where theater
// mode was unavailable, once a wider window or a rotated tablet allows it.
watch(theatreTogglePossible, (possible, wasPossible) => {
  if (possible && !wasPossible && !loading.value && !theatreModeToggledManually &&
    store.getters.getDefaultViewingMode === 'theatre') useTheatreMode.value = true
})

function toggleTheatreMode() {
  theatreModeToggledManually = true
  return layoutAnimator.animate(videoLayout.value, () => {
    useTheatreMode.value = !useTheatreMode.value
  })
}

/** @param {boolean} open */
function setChaptersOpen(open) {
  if (open && phonePanelsEnabled.value) mobilePanel.value = 'chapters'
  else if (mobilePanel.value === 'chapters') mobilePanel.value = null
  showChapters.value = open
}

function toggleTranscript() {
  if (transcriptShown.value) {
    closeTranscript()
    return
  }
  showTranscript.value = true
  if (phonePanelsEnabled.value) mobilePanel.value = 'transcript'
}

function closeTranscript() {
  if (mobilePanel.value === 'transcript') mobilePanel.value = null
  showTranscript.value = false
  player.value?.dismissFullscreenTranscript()
}

function playTranscriptSegment(seconds) {
  if (!player.value?.hasLoaded) return
  seekTo(seconds)
  if (player.value.isPaused()) player.value.play()
}

// Like on the watch page, phone sheets only open on request, not when the
// layout switches to phone with a panel open.
/** @type {import('vue').Ref<'chapters' | 'chat' | 'transcript' | 'description' | 'queue' | 'playlist' | null>} */
const mobilePanel = ref(null)
const chatShown = computed(() => phonePanelsEnabled.value ? mobilePanel.value === 'chat' : chatOpen.value)
const transcriptShown = computed(() => phonePanelsEnabled.value ? mobilePanel.value === 'transcript' : showTranscript.value)
// The description components take HTML, while yt-dlp returns plain text
const descriptionHtml = computed(() => escapeHTML(info.value?.description ?? ''))
const descriptionMode = computed(() => store.getters.getVideoDescriptionMode)
// Like on the watch page, the Video Descriptions setting can hide it
const hasDescription = computed(() => descriptionMode.value !== 'hide' &&
  Boolean(info.value?.description || metadata.value.tags?.length || metadata.value.license))

// The order in which actions move to the More menu
const TOOLBAR_OVERFLOW_ORDER = ['externalPlayer', 'transcript', 'liveChat', 'quickBookmark']
const externalPlayer = computed(() => store.getters.getExternalPlayer)
// Saved like the history record of the media. Live streams play from their
// channel's address, so playlists don't take them.
const mediaPlaylistEntry = computed(() => {
  if (!info.value || !source.value || source.value.isLive || historyId.value === null) return null
  return mediaRecord(info.value.duration)
})
const creatorAuthorId = computed(() => creatorChannel.value
  ? getExternalMediaAuthorId(creatorChannel.value.platform, creatorChannel.value.id)
  : historyEntry.value?.authorId)

/**
 * What playlists and the history save of the media. A later extraction can
 * lack the creator, or the image that the feed of a media file supplied.
 * @param {number | undefined} duration
 */
function mediaRecord(duration) {
  const entry = historyEntry.value
  const savedThumbnail = thumbnail.value || entry?.thumbnail
  return {
    videoId: historyId.value,
    title: info.value.title || entry?.title || historyId.value,
    author: creatorName.value || entry?.author || '',
    authorId: creatorAuthorId.value ?? '',
    ...(creatorAvatarUrl.value ? { authorThumbnail: creatorAvatarUrl.value } : {}),
    ...(savedThumbnail ? { thumbnail: savedThumbnail } : {}),
    lengthSeconds: Number.isFinite(duration) && duration > 0 ? duration : (entry?.lengthSeconds ?? 0),
    published: publishedAt.value > 0 ? publishedAt.value : (entry?.published ?? 0),
    ...(Number.isFinite(info.value.viewCount) ? { viewCount: info.value.viewCount } : {}),
    type: 'video',
  }
}
const mediaPlaylistSaving = useMediaPlaylistSaving(() => mediaPlaylistEntry.value, () => thumbnail.value || null)
const openOnDevice = useDeviceToolbarAction(() => historyId.value === null
  ? null
  : { videoId: historyId.value, title: info.value?.title || mediaUrl.value, tabId }, t)
const toolbarActions = computed(() => ({
  quickBookmark: {
    // A bookmark playlist synced with YouTube explains why it doesn't take the media.
    visible: mediaPlaylistSaving.quickBookmarkEnabled.value || mediaPlaylistSaving.quickBookmarkRefused.value,
    label: mediaPlaylistSaving.quickBookmarkLabel.value,
    icon: mediaPlaylistSaving.quickBookmarkIcon.value,
    run: () => mediaPlaylistSaving.quickBookmarkRefused.value
      ? showToast({ message: mediaPlaylistSaving.quickBookmarkLabel.value, icon: ['fas', 'circle-exclamation'] })
      : mediaPlaylistSaving.toggleQuickBookmark()
  },
  externalPlayer: {
    visible: process.env.IS_ELECTRON && externalPlayer.value !== '',
    label: t('Video.External Player.OpenInTemplate', { externalPlayer: externalPlayer.value }),
    icon: ['fas', 'external-player'],
    run: openInExternalPlayer
  },
  liveChat: {
    visible: Boolean(chatAvailable.value),
    label: twitchChatTarget.value?.type === 'replay'
      ? chatShown.value ? t('Video.Close Live Chat Replay') : t('Video.Show Live Chat Replay')
      : chatShown.value ? t('Video.Close Live Chat') : t('Video.Show Live Chat'),
    icon: ['fas', 'message'],
    active: chatShown.value,
    run: toggleChat
  },
  transcript: {
    visible: transcriptAvailable.value,
    label: transcriptShown.value ? t('Video.Transcript.Hide') : t('Video.Transcript.Show'),
    icon: ['fas', 'file-lines'],
    active: transcriptShown.value,
    run: toggleTranscript
  },
  openOnDevice: openOnDevice.value,
  ...(!phoneLayout.value && { customizeLayout: getWatchPageLayoutAction(t, pageLayout.editorOffered) }),
}))

// Like on the Watch page, the external player continues where this player is
function openInExternalPlayer() {
  const position = source.value && !source.value.isLive ? getPlaybackPosition() : undefined
  player.value?.pause()
  openInExternalPlayerHelper({
    url: mediaUrl.value,
    startTime: position,
    playbackRate: source.value?.isLive ? null : currentPlaybackRate.value,
  })
}

/**
 * Like on the watch page, a phone sheet that the page disabled reports a
 * presentation close. That only moves the panel into the dock, or beside the
 * player once the window has room for that, unlike closing the sheet or
 * pressing Escape in the dock.
 * @param {string | undefined} reason
 * @param {boolean} docked
 * @param {() => void} close
 */
function closeSidebarPanel(reason, docked, close) {
  if (reason === 'presentation' && (docked || !phoneLayout.value)) mobilePanel.value = null
  else close()
}

function closeChat() {
  if (mobilePanel.value === 'chat') mobilePanel.value = null
  chatOpen.value = false
  player.value?.setDockedPanel('liveChat', false)
}

function toggleChat() {
  if (chatShown.value) {
    closeChat()
    return
  }
  chatOpen.value = true
  if (phonePanelsEnabled.value) mobilePanel.value = 'chat'
}

watch(queueAvailable, available => {
  if (!available && mobilePanel.value === 'queue') mobilePanel.value = null
})

function closeQueue() {
  if (mobilePanel.value === 'queue') mobilePanel.value = null
  player.value?.setDockedPanel('queue', false)
}

watch(playlistPanelAvailable, available => {
  if (!available && mobilePanel.value === 'playlist') mobilePanel.value = null
})

function closePlaylist() {
  if (mobilePanel.value === 'playlist') mobilePanel.value = null
  player.value?.setDockedPanel('playlist', false)
}

const watchVideoQueue = useTemplateRef('watchVideoQueue')
const watchVideoPlaylist = useTemplateRef('watchVideoPlaylist')
// Like on the watch page, the docked queue and playlist keep their own
// positions apart from the sidebar's. The playlist centers the playing entry
// where it has none yet.
const queueScrollPositions = { sidebar: 0, fullscreen: 0 }
const playlistScrollPositions = { sidebar: null, fullscreen: null }

function handleDockPanelChange({ panel, open, target }) {
  const dock = fullscreenDocks[panel]
  if (!dock) return
  const queue = watchVideoQueue.value
  const playlist = watchVideoPlaylist.value
  if (panel === 'queue') queueScrollPositions[dock.open ? 'fullscreen' : 'sidebar'] = queue?.getScrollTop() ?? 0
  if (panel === 'playlist') playlistScrollPositions[dock.open ? 'fullscreen' : 'sidebar'] = playlist?.getScrollPosition() ?? null
  dock.open = open && target !== null
  dock.target = dock.open ? target : null
  if (panel === 'queue') {
    const position = queueScrollPositions[dock.open ? 'fullscreen' : 'sidebar']
    nextTick(() => queue?.restoreScrollTop(position))
  } else if (panel === 'playlist') {
    const position = playlistScrollPositions[dock.open ? 'fullscreen' : 'sidebar']
    nextTick(() => position === null ? playlist?.centerCurrentVideo() : playlist?.restoreScrollPosition(position))
  } else if (panel === 'liveChat' && dock.open) {
    chatOpen.value = true
  }
}

function updateTheatreLayoutAvailability() {
  theatreLayoutAvailable.value = isTheatreLayoutAvailable(store)
}

// The tablet layout offers theater mode at other widths.
watch(() => [store.getters.getCapacitorLayoutMode, store.getters.getTvLayout], updateTheatreLayoutAvailability)

function handleSeeking(time) {
  // A seek takes precedence over a restore still waiting for companion metadata.
  startTime.value = null
  if (seekTimer !== null) clearTimeout(seekTimer)
  seekTimer = null
  seeking.value = true
  currentTime.value = time
  syncCompanionAudio(time, 0)
}

function handleSeeked(time) {
  currentTime.value = time
  syncCompanionAudio(time, 0)
  if (source.value?.isLive) livePosition = getLivePosition()
  // Joining the history saves the chosen position as well
  if (!addToHistoryOnce(getPlaybackPosition() ?? time) &&
    (store.getters.getWatchedProgressSavingMode === 'auto' || player.value?.isPaused())) savePosition()
  if (seekTimer !== null) clearTimeout(seekTimer)
  seekTimer = setTimeout(() => {
    seekTimer = null
    seeking.value = false
    seekCount.value++
  }, 150)
}

onMounted(() => {
  window.addEventListener('resize', updateTheatreLayoutAvailability)
  window.addEventListener('beforeunload', savePositionOnExit)
  document.addEventListener('visibilitychange', savePositionWhenAppHides)
  // Recents keeps the app visible until a swipe there ends it.
  if (process.env.IS_ANDROID) window.addEventListener('opentubex:android-window-blur', savePositionOnExit)
  // The native scene event can arrive after WebKit's visibilitychange.
  if (process.env.IS_IOS) window.addEventListener('opentubex:enter-background', savePositionWhenAppHides)
  addAppExitTask(savePositionBeforeAppExit)
})
const thumbnail = computed(() => info.value?.cover || webUrl(info.value?.thumbnail))
const metadata = computed(() => info.value?.externalMetadata ?? {})
/** Whether parental control hides the media, which its site says is for adults */
const ageRestricted = computed(() => store.getters.getShowFamilyFriendlyOnly && metadata.value.ageLimit > 0)
/**
 * The chapters of a podcast episode that its feed links to, which load after
 * the media. Chapters of the media itself win.
 * @type {import('vue').ShallowRef<{ startSeconds: number, endSeconds: number | null, title: string }[]>}
 */
const feedChapters = shallowRef([])
const chapters = computed(() => store.getters.getHideChapters
  ? []
  : metadata.value.chapters?.length ? metadata.value.chapters : feedChapters.value)
/** @type {import('vue').Ref<number | null>} */
const loopedChapterIndex = ref(null)
const chapterThumbnails = shallowRef([])
const autoOpenChapters = computed(() => !process.env.IS_CAPACITOR && store.getters.getAutoOpenChapters)
const downloadAvailable = computed(() => enableDownloads.value && Boolean(source.value) && !source.value.twitchSubOnlyVod &&
  !source.value.localFile)
const currentChapterIndex = computed(() => chapters.value.findLastIndex(chapter => currentTime.value >= chapter.startSeconds))
const creatorName = computed(() => info.value?.channel || info.value?.uploader || '')
const musicPlayerArtist = computed(() => metadata.value.artists?.join(', ') || creatorName.value)
useMediaSessionMetadata(() => source.value && !errorMessage.value
  ? { title: info.value.title ?? '', artist: musicPlayerArtist.value, artworkSrc: thumbnail.value }
  : null)
const creatorUrl = computed(() => webUrl(info.value?.channel ? info.value.channelUrl : info.value?.uploaderUrl))
// Only the creator's profile names the channel; the media URL can be a clip or VOD
const creatorChannel = computed(() => findPlatformChannel(creatorUrl.value))
// yt-dlp only finds the avatars of some sites, so the channels of supported platforms load theirs
const creatorAvatarUrl = usePlatformChannelAvatar(() => ({
  platform: creatorChannel.value?.platform,
  channelId: creatorChannel.value?.id,
  avatar: webUrl(info.value?.channel ? info.value.channelThumbnail : info.value?.uploaderThumbnail)
}), { inList: false })
// Like YouTube channels, the creator's channel remembers the playback settings picked for its media
const channelPreferenceKey = computed(() => creatorChannel.value ? getPlatformChannelPreferenceKey(creatorChannel.value) : '')
/** @type {import('vue').ComputedRef<import('../../helpers/channel-preferences').ChannelPreferenceType[]>} */
const channelPreferenceTypes = computed(() => CHANNEL_PREFERENCE_TYPES
  .map(({ type }) => type)
  // Live streams without a rewind window play at normal speed, and some media has no video or captions
  .filter(type => !(type === 'playbackSpeed' && playbackRateControlsShown.value !== true) &&
    !(type === 'videoQuality' && source.value?.audioOnly) &&
    !(type === 'subtitlesState' && !source.value?.captions.length)))
// Only channels on the platforms the user uses open and follow in the app
const followableCreatorChannel = computed(() => isPlatformEnabled(creatorChannel.value?.platform) ? creatorChannel.value : null)
// Media files of followed feeds, such as podcast episodes, open the items of their feed
const creatorFeedLinkAttributes = computed(() => {
  if (followableCreatorChannel.value) return null
  const feedUrl = findMediaFileFeedUrl(mediaUrl.value)
  return feedUrl ? getRssFeedLinkAttributes(feedUrl) : null
})
// Like on the watch page, the settings can hide the creator and their follow
// button, and turn their links into text
const hideUploader = computed(() => store.getters.getHideUploader)
const hideUnsubscribeButton = computed(() => store.getters.getHideUnsubscribeButton)
const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)
const creatorLinkTag = computed(() => {
  if (!enableChannelLinks.value) return 'span'
  return followableCreatorChannel.value || creatorFeedLinkAttributes.value ? 'router-link' : creatorUrl.value ? 'a' : 'span'
})
// A fallthrough href, even an undefined one, would replace the router link's own
const creatorLinkAttributes = computed(() => {
  if (!enableChannelLinks.value) return {}
  const channel = followableCreatorChannel.value
  if (channel) return { to: getPlatformChannelRoute(channel.platform, channel.id), 'data-tab-title': creatorName.value || null }
  if (creatorFeedLinkAttributes.value) return creatorFeedLinkAttributes.value
  return creatorUrl.value ? { href: creatorUrl.value, target: '_blank', rel: 'noopener noreferrer' } : {}
})
const hideSharingActions = computed(() => store.getters.getHideSharingActions || localFileId.value !== null)
const formattedViewCount = computed(() => {
  const count = info.value?.viewCount
  // yt-dlp counts the viewers of a Twitch stream as its views.
  if (store.getters.getHideVideoViews || count == null || twitchLiveLogin.value !== null) return ''
  return t('Global.Counts.View Count', { count: formatViewCount(count, store.getters.getShortenViewCounts) }, count)
})

const twitchLiveLogin = twitchLive.login
const liveStreamInfo = twitchLive.info
watch(() => liveStreamInfo.value?.title, title => {
  if (!title || !info.value || title === info.value.title) return
  info.value = { ...info.value, title }
  setTabTitle(title)
})
// Live streams save no positions that would carry a new title, so the saved one follows a rename,
// also one that arrives while the first history write is pending. Only the title, since a whole
// record from the cache could undo a newer save that hasn't reached it.
watch(() => [historyEntry.value?.title, info.value?.title], ([savedTitle, title]) => {
  if (!historyAdded || !savesHistory.value || !title || savedTitle === undefined || savedTitle === title ||
    compareLiveEntry() !== 0) return
  trackAppExitWrite(store.dispatch('updateSubscriptionHistory', { metadata: [{ videoId: historyEntry.value.videoId, title }] }))
})
/** The other channels the Twitch stream streams together with */
const streamCollaborators = computed(() => liveStreamInfo.value?.collaborators ?? [])
const streamTogetherTrigger = useTemplateRef('streamTogetherTrigger')
const concurrentViewCount = computed(() => {
  if (store.getters.getHideVideoViews) return null
  // Like on Twitch, the viewers of all the channels that stream together
  if (streamCollaborators.value.length > 0 && Number.isFinite(liveStreamInfo.value.collaborationViewerCount)) {
    return liveStreamInfo.value.collaborationViewerCount
  }
  return metadata.value.concurrentViewCount ??
    liveStreamInfo.value?.viewerCount ??
    (twitchLiveLogin.value !== null && Number.isFinite(info.value?.viewCount) ? info.value.viewCount : null)
})
const formattedConcurrentViewCount = computed(() => new Intl.NumberFormat(locale.value).format(concurrentViewCount.value ?? 0))
const streamTogetherRows = computed(() => getStreamTogetherRows(
  {
    id: liveStreamInfo.value?.channelId ?? '',
    name: creatorName.value,
    avatar: creatorAvatarUrl.value,
    viewerCount: liveStreamInfo.value?.viewerCount
  },
  streamCollaborators.value,
  store.getters.getHideVideoViews
    ? null
    : count => t('Global.Counts.Watching Count', { count: new Intl.NumberFormat(locale.value).format(count) }, count)
))
const streamTogetherSummary = computed(() => {
  // Only a total of all the channels, not the fallback to this channel's viewers
  const count = liveStreamInfo.value?.collaborationViewerCount
  if (store.getters.getHideVideoViews || !Number.isFinite(count)) return ''
  return t('Video.Stream Together.Total Viewers', { count: new Intl.NumberFormat(locale.value).format(count) }, count)
})
const twitchChat = useTemplateRef('twitchChat')

/**
 * Opens the card of a channel the stream streams together with in the chat,
 * like the cards of the chat's viewers, or the channel's page without the chat.
 * @param {import('../../../platforms/types').PlatformCollaborator} collaborator
 * @param {MouseEvent} event
 */
async function openStreamCollaborator(collaborator, event) {
  const opener = /** @type {HTMLElement} */ (event.currentTarget)
  const login = parseTwitchChannelLogin(collaborator.url)
  if (!login || !chatAvailable.value) {
    router.push(getPlatformChannelRoute('twitch', collaborator.id))
    return
  }
  if (!chatShown.value) toggleChat()
  await nextTick()
  twitchChat.value?.openUser({ login, name: collaborator.name, color: '' }, opener)
}
const liveCategory = twitchLive.category
const publishedTimestamp = computed(() => {
  const value = metadata.value.timestamp
  return Number.isFinite(value) && Number.isFinite(new Date(value * 1000).getTime()) ? value : null
})
/** In ms since the epoch */
const publishedAt = computed(() => publishedTimestamp.value === null
  ? ytDlpDate(info.value?.uploadDate)
  : publishedTimestamp.value * 1000)
const formattedPublishedDate = computed(() => formatDate(
  publishedAt.value,
  locale.value,
  store.getters.getDateFormat,
  { dateStyle: 'medium', ...(publishedTimestamp.value === null ? { timeZone: 'UTC' } : {}) }
).replaceAll(' ', '\u00A0'))
/** When the live media started streaming, in ms since the epoch */
const liveStartedAt = computed(() => {
  if (info.value?.liveStatus !== 'is_live') return null
  return liveStreamInfo.value?.startedAt ?? (publishedTimestamp.value === null ? null : publishedTimestamp.value * 1000)
})
watch(() => liveStreamInfo.value?.startedAt, startedAt => { loadedStreamStartedAt ??= startedAt ?? null }, { flush: 'sync' })

/**
 * When the stream that plays started. The refreshed info can already be about
 * the channel's next stream, and cached metadata about the one before.
 * @returns {number | null} in ms since the epoch
 */
function getPlayingStreamStart() {
  return loadedStreamStartedAt ?? liveStartedAt.value
}
const publishedTimeAgo = computed(() => {
  if (!locale.value || publishedAt.value === null || publishedAt.value <= 0 || publishedAt.value > relativeTimeNow.value) return ''
  return getRelativeTimeFromDate(publishedAt.value, false, true, relativeTimeNow.value)
})
const publishedDateLabel = computed(() => {
  if (info.value?.liveStatus === 'is_live') return t('Video.Started streaming on')
  return ['was_live', 'post_live'].includes(info.value?.liveStatus)
    ? t('Video.Streamed on')
    : t('Video.Published on')
})
const isLiveNow = computed(() => info.value?.liveStatus === 'is_live')
const statusBadges = computed(() => {
  const badges = []
  // The avatar says so where it shows
  if (info.value?.liveStatus === 'is_live' && !(creatorAvatarUrl.value && creatorName.value)) badges.push(t('Video.Live Now'))
  if (info.value?.liveStatus === 'is_upcoming') badges.push(t('Video.Upcoming'))
  if (metadata.value.availability === 'unlisted') badges.push(t('Video.Unlisted'))
  if (metadata.value.ageLimit > 0) badges.push(t('Video.Age Restricted Badge'))
  if (source.value?.localFile) badges.push(t('Downloads.Local File'))
  return badges
})
const numberFormat = computed(() => new Intl.NumberFormat(locale.value))
function engagementCount(value, label) {
  return `${numberFormat.value.format(value)} ${label}`
}
const engagement = computed(() => {
  const counts = [
    ['commentCount', 'comment', value => t('Global.Counts.Comment Count', { count: numberFormat.value.format(value) }, value)],
    ['repostCount', 'retweet', value => engagementCount(value, t('Video.External Media.Reposts', {}, value))],
    ['saveCount', 'bookmark', value => engagementCount(value, t('Video.External Media.Saves', {}, value))]
  ]
  return counts.flatMap(([key, icon, format]) => metadata.value[key] === null
    ? []
    : [{ label: key, icon: ['fas', icon], text: format(metadata.value[key]) }])
})
const metadataRows = computed(() => {
  const values = [
    ['series', t('Video.External Media.Series')],
    ['season', t('Video.External Media.Season')],
    ['seasonNumber', t('Video.External Media.Season Number')],
    ['episode', t('Video.External Media.Episode')],
    ['episodeNumber', t('Video.External Media.Episode Number')],
    ['track', t('Video.External Media.Track')],
    ['trackNumber', t('Video.External Media.Track Number')],
    ['artists', t('Video.External Media.Artists')],
    ['album', t('Video.External Media.Album')],
    ['genres', t('Video.External Media.Genres')],
    ['mediaType', t('Video.External Media.Media Type')],
    ['availability', t('Video.External Media.Availability')],
    ['ageLimit', t('Video.External Media.Age Limit')]
  ]
  const availabilityLabels = {
    public: t('Video.External Media.Availability Values.public'),
    private: t('Video.External Media.Availability Values.private'),
    premium_only: t('Video.External Media.Availability Values.premium_only'),
    subscriber_only: t('Video.External Media.Availability Values.subscriber_only'),
    needs_auth: t('Video.External Media.Availability Values.needs_auth'),
    unlisted: t('Video.External Media.Availability Values.unlisted')
  }
  const rows = values.flatMap(([key, label]) => {
    const value = metadata.value[key]
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0) || (key === 'ageLimit' && value === 0)) return []
    const displayValue = key === 'availability' && availabilityLabels[value]
      ? availabilityLabels[value]
      : Array.isArray(value) ? value.join(', ') : value
    return [{ label, value: displayValue }]
  })
  const hasReleaseTime = metadata.value.releaseTimestamp !== null && metadata.value.releaseTimestamp !== undefined
  const releasedAt = hasReleaseTime ? metadata.value.releaseTimestamp * 1000 : ytDlpDate(metadata.value.releaseDate)
  if (releasedAt !== null && !Number.isNaN(new Date(releasedAt).getTime())) {
    const { getDateFormat, getTimeFormat } = store.getters
    rows.push({
      label: t('Video.External Media.Release Date'),
      value: hasReleaseTime
        ? formatDateTime(releasedAt, locale.value, getDateFormat, { dateStyle: 'medium' }, { timeStyle: 'short' }, getTimeFormat)
        : formatDate(releasedAt, locale.value, getDateFormat, { dateStyle: 'medium', timeZone: 'UTC' })
    })
  }
  return rows
})
const playerErrorHandler = ref(() => {})

// Playback may drift slightly between the tracks, but a seek has to land exactly.
function syncCompanionAudio(time, tolerance = 0.5) {
  const audio = companionAudio.value
  // A looping Coub video has its own timeline; seeking it must not restart the soundtrack.
  if (audio && companionAudioNeeded.value && !getCompanionVideo()?.loop && Number.isFinite(time) && Math.abs(audio.currentTime - time) > tolerance) {
    audio.currentTime = time
  }
}

function getCompanionVideo() {
  // The mini player can move the player out of this page.
  return player.value?.$refs.video
}

function getPositionMedia() {
  const video = getCompanionVideo()
  return companionAudioNeeded.value && video?.loop ? companionAudio.value : video
}

/** @returns {number | undefined} */
function getPlaybackPosition() {
  const media = getPositionMedia()
  if (!media) return undefined
  // The player keeps the position while it replaces the video's media
  return media === companionAudio.value ? media.currentTime : player.value.getCurrentTime()
}

function restoreCompanionPosition() {
  if (!source.value?.separateAudioUrl || startTime.value === null || !player.value?.hasLoaded) return
  if (!hasCompanionMetadata()) return
  const video = getCompanionVideo()
  const audio = companionAudio.value
  // Separate tracks can have different lengths. Wait for metadata before
  // deciding whether the soundtrack or the video supplies the resume timeline.
  const media = getPositionMedia()
  const position = getStartPosition(media.duration)
  lastSavedPosition = position ?? 0
  startTime.value = null
  if (position === null) return
  if (media === audio) {
    audio.currentTime = position
    lastPlaybackPosition = position
    player.value.setCurrentTime(position % video.duration)
  } else {
    player.value.setCurrentTime(position)
    syncCompanionAudio(position, 0)
  }
}

/**
 * Like on the watch page, a timestamp link starts there instead of at the saved
 * position, and Music Mode starts from the beginning.
 * @param {number | null} duration
 */
function getStartPosition(duration) {
  // Like a saved position, one kept over a reload restarts media within two seconds of its end.
  const end = startsAfterReload ? duration - 2 : duration
  if (startTimestamp !== null && (!Number.isFinite(duration) || startTimestamp < end)) return startTimestamp
  if (musicMode.value) return null
  if (!store.getters.getRememberHistory || playsSection.value || store.getters.getWatchedProgressSavingMode === 'never') return null
  const position = localFile === null ? historyEntry.value?.watchProgress : getLocalFilePosition(localFile)
  // Like on the watch page, media within two seconds of its end restarts.
  if (!(position > 0) || (Number.isFinite(duration) && position >= duration - 2)) return null
  return position
}

/** @returns {number | null} */
function getQueryTimestamp() {
  const seconds = parseFloat(route.query.timestamp)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null
}

/** @returns {number | null} */
function getReloadPosition() {
  const seconds = parseFloat(route.query.oneTimeTimestamp)
  return seconds >= 0 ? seconds : null
}

/** Like on the watch page, restoring or reloading the tab later resumes instead of returning to the timestamp. */
function consumeTimestamp() {
  appliedQueryTimestamp = null
  if (!('timestamp' in route.query) && !('oneTimeTimestamp' in route.query)) return
  const query = { ...route.query }
  delete query.timestamp
  delete query.oneTimeTimestamp
  router.replace({
    path: route.path,
    query,
    hash: route.hash,
    state: { preserveScroll: true }
  })
}

function handleMediaLoaded() {
  updateCompanionLoop()
  restoreCompanionPosition()
  addToHistoryOnce()
  applyQueryTimestamp()
  // Playback can start before the soundtrack's length decides whether it fits.
  if (!autoplaysInBackground.value && player.value?.isPaused() === false) blockPlaybackForWellbeing()
}

function getMediaDuration() {
  const media = getPositionMedia()
  // Radio servers can state a made-up length, which the media takes for the stream's
  return !source.value?.isLive && Number.isFinite(media?.duration) ? media.duration : info.value?.duration
}

/**
 * @param {number} watchProgress
 * @param {boolean} [isWatched]
 */
function addToHistory(watchProgress, isWatched) {
  // A record built while the startup history read is unfinished or failed
  // would replace the stored one's details, so it is read first.
  const prepared = historyEntry.value === undefined && store.state.history.historyDeferred
    ? store.dispatch('ensureHistoryEntries', [historyId.value])
    : null
  if (prepared) {
    const id = historyId.value
    // A retry of the same media meanwhile clears what this record is built from.
    const generation = loadGeneration
    return trackAppExitWrite(prepared.then(
      // Saving history may have been turned off meanwhile.
      () => id === historyId.value && generation === loadGeneration && savesHistory.value
        ? writeHistory(watchProgress, isWatched)
        : false,
      error => {
        console.error('Failed to read the history entry', error)
        return false
      }
    ))
  }
  return writeHistory(watchProgress, isWatched)
}

/**
 * A channel's live streams share their address, so the entry can be about
 * another stream than the one that plays.
 * @returns {number} below 0 for an earlier stream, above 0 for a later one
 */
function compareLiveEntry() {
  const entry = historyEntry.value
  const startedAt = getPlayingStreamStart()
  if (!entry?.isLive || startedAt === null) return 0
  const difference = (entry.published ?? 0) - startedAt
  return Math.abs(difference) <= SAME_LIVE_STREAM_TOLERANCE_MS ? 0 : difference
}

/**
 * @param {number | (() => number)} watchProgress a function reads it once the entry is read
 * @param {boolean} [isWatched] by default what the entry says, or the watched mark still on its way to it
 */
function writeHistory(watchProgress, isWatched = watchedMarkPending !== null || isHistoryEntryWatched(historyEntry.value)) {
  if (typeof watchProgress === 'function') watchProgress = watchProgress()
  const isLive = source.value.isLive === true
  const startedAt = isLive ? getPlayingStreamStart() : null
  // The channel's next stream has the entry now
  if (isLive && compareLiveEntry() > 0) return Promise.resolve(false)
  const previousStream = isLive && compareLiveEntry() < 0 ? { ...toRaw(historyEntry.value) } : null
  const timeWatched = Date.now()
  const write = trackAppExitWrite(store.dispatch('updateHistory', {
    ...historyEntry.value,
    thumbnail: '',
    ...mediaRecord(getMediaDuration()),
    description: info.value.description ?? '',
    watchProgress,
    isWatched,
    timeWatched,
    // Tells the channel's streams apart
    ...(startedAt !== null ? { published: startedAt } : {}),
    isLive,
    isUpcoming: false,
    ...(isLive ? {} : lastViewedPlaylistFields()),
  }))
  if (previousStream) write.then(saved => saved && saveLiveStreamRecording(previousStream, timeWatched))
  return write
}

/**
 * The playlist that the history remembers, like on the watch page: the one the
 * media plays in, or else the one it was queued from.
 * @param {Record<string, unknown>} [query] of the route that plays the media
 * @returns {{ lastViewedPlaylistId?: string, lastViewedPlaylistType?: string, lastViewedPlaylistItemId?: string }}
 *   empty to keep the saved one
 */
function lastViewedPlaylistFields(query = route.query) {
  if (!store.getters.getSaveVideoHistoryWithLastViewedPlaylist ||
    // The last save of media that the page is leaving
    getExternalMediaHistoryId(query.url) !== historyId.value) return {}
  const opened = query.playlistType === 'user' && query.playlistId ? query : null
  const { playlistId, playlistType, playlistItemId } = opened ?? queuedFromPlaylist ?? {}
  if (!playlistId) return {}
  if (isListedInPlaylist(playlistId, { videoId: historyId.value, playlistItemId })) {
    return {
      lastViewedPlaylistId: playlistId,
      lastViewedPlaylistType: playlistType,
      lastViewedPlaylistItemId: playlistItemId,
    }
  }
  // A link to a playlist that no longer has the media clears it
  return opened ? { lastViewedPlaylistId: '', lastViewedPlaylistType: '', lastViewedPlaylistItemId: null } : {}
}

/**
 * Media that plays again from another playlist entry or the queue doesn't load
 * again, so its history entry takes the playlist then.
 * @param {Record<string, unknown>} [query] of the route that plays the media
 */
function saveReplayedPlaylist(query) {
  if (!historyAdded || !savesHistory.value || !source.value || source.value.isLive) return
  const playlist = lastViewedPlaylistFields(query)
  // An empty ID clears the saved one
  if (playlist.lastViewedPlaylistId === undefined) return
  trackAppExitWrite(store.dispatch('updateLastViewedPlaylist', { videoId: historyId.value, ...playlist }))
}

function engageHistory() {
  handleViewerSeek()
  addToHistoryOnce()
}

/** The media joins the history once the seek completes, see handleSeeked. */
function handleViewerSeek() {
  historyEngaged = true
  // Until then, restoring the tab returns to the link instead of the older saved position
  consumeTimestamp()
}

/**
 * @param {number} [chosenSeconds] where the viewer seeked to
 * @returns {boolean} whether the media joined the history now
 */
function addToHistoryOnce(chosenSeconds) {
  // The write can wait for companion metadata, which must not lose the chosen position.
  if (historyEngaged && chosenSeconds !== undefined) historyChosenSeconds = chosenSeconds
  if (historyAdded || !historyEngaged || !hasBeenPresented ||
    !savesHistory.value || historyId.value === null ||
    loading.value || !info.value || !source.value || !player.value?.hasLoaded ||
    // Only both tracks' lengths tell how long the media is.
    (source.value.separateAudioUrl && !hasCompanionMetadata())) return false
  historyAdded = true
  // With progress saving off, a seek or timestamp link only sets where playback continues.
  const savesProgress = store.getters.getWatchedProgressSavingMode !== 'never'
  const chosen = savesProgress ? historyChosenSeconds ?? startTimestamp : null
  // At a 0% threshold, joining the history already counts as watched, even
  // when the viewer pauses or leaves before the next time update could mark it.
  const marksWatched = store.getters.getWatchedPercentageThreshold === 0 && source.value.isLive !== true &&
    !isHistoryEntryWatched(historyEntry.value) && !watchedMarkScopes.has(getDataScope())
  // The saved progress is read once the entry is, as startup may not have read it yet.
  const watchProgress = () => source.value.isLive
    ? (savesProgress ? livePosition : null) ?? (compareLiveEntry() === 0 ? historyEntry.value?.watchProgress : null) ?? 0
    : chosen ?? historyEntry.value?.watchProgress ?? 0
  if (marksWatched) saveWatchedMark(watchProgress)
  else addToHistory(watchProgress)
  return true
}

/** @param {number | (() => number)} watchProgress see `writeHistory` */
function saveWatchedMark(watchProgress) {
  const id = historyId.value
  const scope = getDataScope()
  watchedMarkScopes.add(scope)
  const mark = addToHistory(watchProgress, true)
  watchedMarkPending = mark
  mark.then(saved => {
    // Media loaded since then has its own watched write.
    if (watchedMarkPending === mark) watchedMarkPending = null
    // The next time update tries again, also after a reload of the media
    if (saved === false && historyId.value === id) watchedMarkScopes.delete(scope)
  })
}

/**
 * @param {number} seconds
 * @param {boolean} [isFinished]
 */
function markAsWatchedIfFinished(seconds, isFinished = false) {
  markWatchTimeCompleted(seconds, isFinished)
  // Until both tracks' lengths are known, the threshold would use the shorter video.
  // The end of a section isn't the end of the media.
  if (source.value && !source.value.isLive && !playsSection.value &&
    (isFinished || !source.value.separateAudioUrl || hasCompanionMetadata())) {
    mediaPlaylist.removeIfWatched(seconds, getMediaDuration(), {
      finished: isFinished,
      playing: player.value?.isPaused() === false,
      engaged: historyEngaged || (isFinished && historyPlaybackSeconds > 0),
    })
  }
  // Media that ends within the first seconds of playback still counts as played
  if (isFinished && historyPlaybackSeconds > 0) engageHistory()
  if (!hasBeenPresented || !savesHistory.value || historyId.value === null || source.value?.isLive ||
    watchedMarkScopes.has(getDataScope()) || watchedMarkPending) return
  if (!historyEngaged) return
  if (!isFinished && player.value?.isPaused()) return
  // Until both tracks' lengths are known, the threshold would use the shorter video.
  if (!isFinished && source.value?.separateAudioUrl && !hasCompanionMetadata()) return
  if (!isFinished && !hasReachedWatchedThreshold(seconds, getMediaDuration(), store.getters.getWatchedPercentageThreshold)) return
  if (isHistoryEntryWatched(historyEntry.value)) {
    watchedMarkScopes.add(getDataScope())
    return
  }
  saveWatchedMark(store.getters.getWatchedProgressSavingMode === 'never' ? () => historyEntry.value?.watchProgress ?? 0 : seconds)
}

/**
 * Counts the media as completed in the watch statistics once it reaches the
 * watched threshold, even when the history marked it watched before.
 * @param {number} seconds
 * @param {boolean} isFinished
 */
function markWatchTimeCompleted(seconds, isFinished) {
  if (!source.value || source.value.isLive || playsSection.value) return
  if (!isFinished && (player.value?.isPaused() !== false ||
    (source.value.separateAudioUrl && !hasCompanionMetadata()) ||
    !hasReachedWatchedThreshold(seconds, getMediaDuration(), store.getters.getWatchedPercentageThreshold))) return
  watchTimeTracker.markCompleted()
}

function hasCompanionMetadata() {
  return Number.isFinite(getCompanionVideo()?.duration) &&
    (!companionAudioNeeded.value || Number.isFinite(companionAudio.value?.duration))
}

function applyQueryTimestamp() {
  const seconds = getQueryTimestamp()
  if (seconds === null || route.query.timestamp === appliedQueryTimestamp || loading.value || !player.value?.hasLoaded) return
  appliedQueryTimestamp = route.query.timestamp
  // The first history write also stores the latest link
  startTimestamp = seconds
  startsAfterReload = false
  if (source.value?.separateAudioUrl && !hasCompanionMetadata()) {
    // Only both tracks' lengths tell which one supplies the timeline, so the
    // companion restore applies the link once the soundtrack's metadata arrives.
    startTime.value = seconds
  } else {
    // The link wins over a restore still waiting for companion metadata.
    startTime.value = null
    // Opening a link is not watching yet, see handleViewerSeek
    seekTo(seconds, false)
  }
  if (historyEngaged) consumeTimestamp()
}

function updateCompanionLoop() {
  const video = getCompanionVideo()
  const audio = companionAudio.value
  if (video && audio) {
    video.loop = companionAudioNeeded.value && (isCoub.value ||
      (Number.isFinite(video.duration) && Number.isFinite(audio.duration) && audio.duration > video.duration + 0.5))
    audio.loop = companionAudioNeeded.value && isCoub.value
  }
  companionLoopsEndlessly.value = Boolean(audio?.loop)
  updateSoundtrackTimeline()
}

function updateSoundtrackTimeline() {
  const audio = companionAudio.value
  soundtrackActive.value = Boolean(audio) && getPositionMedia() === audio
  if (!soundtrackActive.value) return
  soundtrackTime.value = audio.currentTime
  soundtrackDuration.value = audio.duration
}

function setCompanionFormat(format) {
  companionAudioNeeded.value = Boolean(source.value?.separateAudioUrl && format.requiresSeparateAudio)
  if (!companionAudioNeeded.value) pauseCompanionAudio()
  updateCompanionLoop()
  restoreCompanionPosition()
}

function handleCompanionAudioEnded() {
  if (!companionAudioNeeded.value) return
  if (!isCoub.value) {
    // A shorter soundtrack leaves the video playing to its own end.
    if (getPositionMedia() !== companionAudio.value) return
    // A longer soundtrack ends the media while the video loops.
    markAsWatchedIfFinished(companionAudio.value.currentTime, true)
    // Playing it again from here can mark it again
    watchedMarkScopes.clear()
    savePosition()
    pauseCompanionVideo()
    continueWithQueue()
    return
  }
  savePosition()
  const audio = companionAudio.value
  if (audio && !getCompanionVideo()?.paused) {
    audio.currentTime = 0
    playCompanionAudio()
  }
}

/**
 * Marks the live stream's or the RSS feed item's notification seen once the
 * user can see the media, except in incognito tabs, which leave no trace.
 */
function markMediaNotificationsRead() {
  // Like on the watch page, a background tab's brief autoplay attempt is not watching.
  if (!(isTabPresented?.value ?? true) && player.value?.presentedOutsideTab !== true) return
  if (isIncognitoTab.value || !source.value) return
  if (source.value.isLive === true) markLiveStreamNotificationsRead(mediaUrl.value)
  // An RSS item can link to a live stream too
  if (mediaUrl.value) markFeedItemNotificationsRead([mediaUrl.value])
}

// Opening the stream shows it, even before it plays.
watch(() => [source.value, isTabPresented?.value], () => markMediaNotificationsRead())

// Like on the watch page, opening an RSS feed item marks it as seen in its
// feed however it was opened, such as from its notification, even before it plays.
watch(mediaUrl, (url) => {
  if (!url || isIncognitoTab.value) return
  loadRssFeedCache().then(() => {
    if (mediaUrl.value !== url || isIncognitoTab.value) return
    // Feeds save their addresses normalized, while typed and shared links keep their spelling
    const href = normalizeHttpUrl(url)
    const newItems = rssFeedItems.value.filter(item => item.isNew === true && item.url === href)
    if (newItems.length > 0) setRssFeedItemsSeen(newItems, true)
  }, error => console.error('Failed to read the RSS feed items', error))
}, { immediate: true })

/**
 * Pauses playback and shows the prompt when a digital wellbeing limit blocks it.
 * @param {number | null} [seconds] the time the playback needs, see `getWellbeingPlaybackSeconds`
 * @returns {boolean} whether the limit blocked it
 */
function blockPlaybackForWellbeing(seconds = getWellbeingPlaybackSeconds()) {
  const wellbeingBlock = store.getters.getWellbeingPlaybackBlock(false, seconds)
  // A reached limit lets media it allowed to finish resume after a pause.
  if (!wellbeingBlock || (wellbeingBlock.seconds === undefined && wellbeingFinishing)) return false
  player.value?.pause()
  store.commit('showWellbeingPrompt', wellbeingBlock)
  return true
}

function handlePlay() {
  if (!autoplaysInBackground.value && blockPlaybackForWellbeing()) return
  mediaPlaying = true
  mediaStarted = true
  if (!autoplaysInBackground.value) store.commit('markWellbeingPlay', Date.now())
  // Also when it plays on in the mini player. Each play catches news that arrived since opening.
  markMediaNotificationsRead()
  playCompanionAudio()
}

function playCompanionAudio() {
  const audio = companionAudio.value
  if (!audio || !companionAudioNeeded.value) return
  const video = getCompanionVideo()
  if (video) {
    audio.volume = video.muted ? 0 : video.volume
    audio.playbackRate = video.playbackRate
  }
  updateCompanionLoop()
  syncCompanionAudio(currentTime.value)
  audio.play().catch(error => {
    if (error?.name !== 'AbortError' && companionAudio.value === audio && audio.paused) pauseCompanionVideo()
  })
}

function pauseCompanionAudio() { companionAudio.value?.pause() }
function handleBuffering() {
  pauseCompanionAudio()
  // Buffering keeps the media unpaused, so restart the watch time baseline when playback resumes.
  watchTimeTracker.flush()
  twitchWatchTime.reset()
}
function pauseCompanionVideo() { getCompanionVideo()?.pause() }
function updateVolume(volume) {
  currentVolume.value = volume
  if (companionAudio.value) companionAudio.value.volume = volume
}

/** The player applies the channel's audio track, subtitles state, volume and volume boost on its own. */
function applyChannelPreferences() {
  if (channelPreferencesApplied) return
  channelPreferencesApplied = true
  const speed = musicMode.value ? 1 : Number.parseFloat(String(getSavedChannelPreference(store, channelPreferenceKey.value, 'playbackSpeed')))
  currentPlaybackRate.value = Number.isFinite(speed) && speed > 0 ? speed : defaultPlaybackRate.value
  const quality = getSavedChannelPreference(store, channelPreferenceKey.value, 'videoQuality') ?? store.getters.getDefaultQuality
  // The player lowers it on metered and roaming networks, and raises it again when the network changes
  currentVideoQuality.value = String(quality)
}

/**
 * Saves a setting the user changed for the creator's channel, when that setting saves automatically.
 * @param {string} type
 * @param {unknown} value
 */
function handleChannelPreferenceUserSet(type, value) {
  autoSaveChannelPreference(store, channelPreferenceKey.value, type, value)
}

/** @param {import('../../helpers/player/defaultAudioTrack').PickedAudioTrack} track */
function handleAudioTrackUserSet(track) {
  pickedAudioTrack.value = track
  if (track.language !== null) handleChannelPreferenceUserSet('audioTrack', track.language)
}

/** @param {boolean} enabled */
function handleSubtitlesStateUserSet(enabled) {
  currentSubtitlesState.value = enabled
  handleChannelPreferenceUserSet('subtitlesState', enabled)
}

/** @param {import('../../helpers/channel-preferences').ChannelPreferenceType} type */
function saveChannelPreferenceManually(type) {
  const value = {
    playbackSpeed: currentPlaybackRate.value,
    videoQuality: currentVideoQuality.value,
    audioTrack: currentAudioTrack.value,
    subtitlesState: currentSubtitlesState.value,
    volume: currentVolume.value,
    volumeBoost: currentVolumeBoost.value
  }[type]
  saveChannelPreferenceWithToast(store, channelPreferenceKey.value, type, value, t)
}
function updatePlaybackRate(rate) {
  // Retrying remounts the player, which must keep the chosen speed.
  currentPlaybackRate.value = rate
  if (companionAudio.value) companionAudio.value.playbackRate = rate
}
function getCurrentTime() {
  return currentTime.value
}
// The saved chat of a section can name its start while playback is paused
watch(chatTimeOffset, offset => {
  if (playsSection.value) setWatchTimestamp(tabId, getPlaybackPosition() ?? startTimestamp ?? currentTime.value, offset)
})
function updateCurrentTime(seconds) {
  // Looping or A-B repeat turned on while a reached limit lets the media finish would never end
  if (wellbeingFinishing && playbackRepeats()) {
    wellbeingFinishing = false
    const wellbeingBlock = store.getters.getWellbeingPlaybackBlock(false)
    if (wellbeingBlock) {
      player.value?.pause()
      store.commit('showWellbeingPrompt', wellbeingBlock)
    }
  }
  currentTime.value = seconds
  syncCompanionAudio(seconds)
  watchTimeTracker.track()
  twitchWatchTime.track()
  const media = getPositionMedia()
  const position = getPlaybackPosition() ?? seconds
  // The player that a reload removes can still report the time of the previous media
  if (source.value) setWatchTimestamp(tabId, source.value.isLive ? null : position, chatTimeOffset.value)
  // Only while it plays, as the clock runs on when the stream pauses or ends
  if (source.value?.isLive && media && !media.paused) livePosition = getLivePosition()
  // A looping soundtrack, as on Coub, starts over without ending.
  const duration = getMediaDuration()
  const looped = media?.loop === true && !media.paused && position < lastPlaybackPosition && lastPlaybackPosition >= duration - 2
  // Only natural playback counts towards joining the history, not seeks. Faster playback moves further between time updates.
  const elapsed = position - lastPlaybackPosition
  if (localFileDetails !== null && media && elapsed > 0 && elapsed <= 2) {
    localFilePlayedSeconds += elapsed
    noticeUndecodedTrack(findUndecodedTrack(media, localFileDetails, localFilePlayedSeconds))
  }
  // Nor does what plays on its own in a background tab, which the user doesn't watch
  if (!historyEngaged && !autoplaysInBackground.value && !seeking.value && media && !media.paused && elapsed > 0 &&
    elapsed <= 2 * Math.max(1, media.playbackRate)) {
    historyPlaybackSeconds += elapsed
    if (historyPlaybackSeconds >= HISTORY_MIN_PLAYBACK_SECONDS) engageHistory()
  }
  lastPlaybackPosition = position
  markAsWatchedIfFinished(looped ? duration : position, looped)
  // Pausing, seeking and ending save their position themselves.
  if (store.getters.getWatchedProgressSavingMode === 'auto' && !seeking.value && media && !media.paused &&
    Date.now() - lastPositionSave >= WATCH_PROGRESS_AUTOSAVE_INTERVAL_MS) savePosition(true)
}

/** @returns {number | null} how far into its broadcast the live stream plays, in seconds */
function getLivePosition() {
  const delay = player.value?.getLiveDelay() ?? null
  const startedAt = getPlayingStreamStart()
  return startedAt === null || delay === null
    ? null
    : Math.max(0, (Date.now() - startedAt) / 1000 - delay)
}

/** @param {boolean} [whilePlaying] a periodic save during playback, which syncs less often */
function savePosition(whilePlaying = false) {
  if (localFile !== null) {
    saveLocalPosition(localFile)
    return
  }
  // Until the first history write, which can wait for companion metadata, it would store an older position.
  if (!historyAdded || !savesHistory.value || store.getters.getWatchedProgressSavingMode === 'never' ||
    loading.value || !source.value || !player.value?.hasPlaybackPosition ||
    !hasBeenPresented || (source.value.separateAudioUrl && startTime.value !== null)) return
  const seconds = source.value.isLive ? livePosition : getPlaybackPosition() ?? player.value.getCurrentTime()
  if (seconds === null) return
  // Pausing or disposing an unchanged tab must not overwrite another tab's progress.
  if (seconds === lastSavedPosition) {
    // Pausing right after a save during playback still syncs it as soon as other saves.
    if (!whilePlaying && lastSaveWhilePlaying) {
      store.dispatch('scheduleSyncServer', 'history')
      lastSaveWhilePlaying = false
    }
    return
  }
  // Once the stream ended, its recording or the channel's next stream can have replaced the entry
  if (source.value.isLive && (!historyEntry.value || compareLiveEntry() > 0)) return
  const duration = source.value.isLive ? 0 : getMediaDuration()
  // Choosing another format can change which track sets the length.
  if (historyEntry.value && compareLiveEntry() === 0 && !(duration > 0 && Math.abs(duration - historyEntry.value.lengthSeconds) > 1)) {
    trackAppExitWrite(store.dispatch(whilePlaying ? 'updatePlaybackWatchProgress' : 'updateWatchProgress', {
      videoId: historyId.value,
      watchProgress: seconds,
    }))
  } else {
    addToHistory(seconds)
  }
  lastSavedPosition = seconds
  lastPositionSave = Date.now()
  lastSaveWhilePlaying = whilePlaying
}

/** @param {import('../../helpers/localFiles').PlayedLocalFile} file */
function saveLocalPosition(file) {
  if (loading.value || !player.value?.hasPlaybackPosition || !hasBeenPresented ||
    store.getters.getWatchedProgressSavingMode === 'never') return
  const position = getPlaybackPosition()
  if (position === undefined || position === lastSavedPosition) return
  saveLocalFilePosition(file, { position, duration: getMediaDuration() || null }, isIncognitoTab.value)
  lastSavedPosition = position
  lastPositionSave = Date.now()
}

/** @returns {Promise<unknown>} the watch time write, which quitting the Android app waits for */
function savePositionBeforeAppExit() {
  if (store.getters.getWatchedProgressSavingMode === 'auto') savePosition()
  // Quitting also waits for the history writes, see trackAppExitWrite.
  return watchTimeTracker.flush()
}

/** Leaving the page does not wait for the writes. */
function savePositionOnExit() {
  savePositionBeforeAppExit()
}

// The system can end a hidden app, or one swiped away in Android's recents,
// without notice, which would lose the progress since the last periodic save.
function savePositionWhenAppHides() {
  if (isAppInBackground()) savePositionOnExit()
}

/** @param {boolean} [sleepTimerEnded] */
function handleMediaEnded(sleepTimerEnded = false) {
  // A reached limit let this media finish, not a replay or the next item.
  wellbeingFinishing = false
  markAsWatchedIfFinished(getPlaybackPosition() ?? currentTime.value, true)
  // Playing it again from here can mark it again
  watchedMarkScopes.clear()
  handlePlaybackStopped()
  if (sleepTimerEnded) showWellbeingPromptAtEnd()
  // Android keeps its playback service for the next item until this reports
  // that nothing follows.
  if (sleepTimerEnded || !continueWithQueue()) tabMediaCoordinator.releaseEndedPlayback(tabId)
}

/**
 * Shows the prompt of a daily limit that let this media finish, instead of playing more.
 * @returns {boolean} whether a limit blocks more playback
 */
function showWellbeingPromptAtEnd() {
  const wellbeingBlock = store.getters.getWellbeingPlaybackBlock(false)
  if (wellbeingBlock) store.commit('showWellbeingPrompt', wellbeingBlock)
  return Boolean(wellbeingBlock)
}

/** @returns {boolean} whether the next queued item, or the playlist's next entry, starts */
function continueWithQueue() {
  wellbeingFinishing = false
  // What plays on its own in a background tab neither prompts nor moves on
  if (autoplaysInBackground.value) return false
  // A digital wellbeing limit that blocks playback keeps the queue for later.
  if (showWellbeingPromptAtEnd()) return false
  // Like on the watch page, only media the user can see or hear moves on.
  if (!(isTabPresented?.value ?? true) && player.value?.presentedOutsideTab !== true) return false
  // Queued items were chosen by the user, unlike autoplay, so bedtime and the
  // autoplay settings wait until the queue has finished.
  if (nextInQueue.value) return playNextQueuedItem()
  return playlistAutoplays() && playNextQueuedItem()
}

/**
 * Whether the playlist continues by itself, which follows the same rules as on the watch page.
 * @returns {boolean}
 */
function playlistAutoplays() {
  const getters = store.getters
  // A bedtime reminder that waited for this media replaces whatever plays next.
  if (getters.getWellbeingBedtimeWaiting) {
    store.commit('showWellbeingPrompt', 'bedtime')
    return false
  }
  const autoplaysPlaylist = mediaPlaylist.autoplayChoice.value ?? getters.getAutoplayPlaylists
  if (getters.getWellbeingStopsAutoplay || !autoplaysPlaylist || nextQueuedItem.value === null) return false
  return !autoplayInterruption.stopsAutoplay()
}

/** Whether a skip keeps playing, which only media that plays or is about to does */
function skipKeepsPlaying() {
  // While media loads, the player that would know is gone.
  if (!player.value) return queuedAutoplay.value
  return player.value.isPlaybackIntended() === true || player.value.isPaused() === false
}

/**
 * Like on the watch page, a skip to the playlist's next entry keeps the play
 * state, while queued items, which the user chose to play, always start.
 */
function skipToNext() {
  return playNextQueuedItem({ autoplay: skipKeepsPlaying() })
}

// What the playlist panel says it can skip to, see `WatchVideoPlaylist`
const playlistSkipAvailability = ref({ canPlayNext: false, canPlayPrevious: false })
// Like on the watch page, Previous steps back through the playlist in the order it plays.
const canSkipToPrevious = computed(() => playlistPanelAvailable.value && playlistSkipAvailability.value.canPlayPrevious)

function skipToPrevious() {
  if (!canSkipToPrevious.value) return
  watchVideoPlaylist.value?.playPreviousVideo({ autoplay: skipKeepsPlaying() })
}

/**
 * Starts the media over, as when the playlist's previous entry is the playing one.
 * @param {boolean} autoplay
 */
function restartMedia(autoplay) {
  // Restarting playing media fires no play event to check the limit.
  if (autoplay && blockPlaybackForWellbeing(getWellbeingPlaybackSeconds(0))) return
  seekToStart()
  if (autoplay) player.value?.play()
}

function seekToStart() {
  seekTo(0)
  mediaPlaylist.handleRestart()
}

/**
 * Plays the first queued item, a YouTube video or other media, and removes it
 * from the queue, or else continues the playlist.
 * @param {{ autoplay?: boolean }} [options] whether the playlist's entry starts
 * @returns {boolean} whether there was one, also when a limit blocks it
 */
function playNextQueuedItem({ autoplay = true } = {}) {
  const item = nextQueuedItem.value
  if (!item?.videoId) return false
  // The queued item doesn't inherit the permission to finish the current one.
  wellbeingFinishing = false
  const location = item.route ? withTabTitle(item.route, item.title) : watchRouteForVideo(store.getters, item)
  const resolved = router.resolve(location)
  const fullPath = resolved.fullPath
  // Another entry or queued copy of the playing media, as when a playlist
  // lists it twice in a row, plays it again, as the page keeps it loaded.
  const restartsCurrentMedia = resolved.path === route.path && resolved.query.url === route.query.url
  // Restarting playing media fires no play event to check the limit, and
  // a limit that blocks playback keeps the queue for later.
  if (restartsCurrentMedia && blockPlaybackForWellbeing(getWellbeingPlaybackSeconds(0))) return true
  // The playlist's entries aren't queued.
  const queued = item.queueItemId !== undefined
  if (queued) {
    store.commit('removeVideoFromWatchQueue', item.queueItemId)
    // Like on the watch page, the playlist continues after the queue.
    mediaPlaylist.interruptForQueue(fullPath)
  } else if (item === mediaPlaylist.returnItem.value) {
    mediaPlaylist.takeReturnItem()
  }
  const plays = queued || autoplay
  if (restartsCurrentMedia) {
    if (queued) {
      queuedFromPlaylist = item.fromPlaylist ?? null
      saveReplayedPlaylist(resolved.query)
    }
    if (routeWithoutQuery(fullPath, 'timestamp') !== routeWithoutQuery(route.fullPath, 'timestamp')) router.push(location)
    seekToStart()
    if (plays) player.value?.play()
  } else {
    if (queued) store.commit('setPlayedQueueVideo', item)
    if (plays) requestQueuedPlayback(tabId, fullPath)
    router.push(location)
  }
  showToast({ message: t('Playing Next Video'), icon: ['fas', 'forward-step'] })
  return true
}

// The operating system's media controls offer the same skip as the player.
watch([() => nextQueuedItem.value !== null, canSkipToPrevious], ([canSkipNext, canSkipPrevious]) => {
  tabMediaCoordinator.setActionHandlers(tabId, 'playlist', {
    ...canSkipPrevious ? { previoustrack: skipToPrevious } : {},
    ...canSkipNext ? { nexttrack: skipToNext } : {}
  })
}, { immediate: true })

function handlePlaybackStopped() {
  mediaPlaying = false
  pauseCompanionAudio()
  watchTimeTracker.flush()
  savePosition()
}
/**
 * @param {number} seconds
 * @param {boolean} [viewerSeek] whether the viewer chose this position, such as with a chapter
 */
function seekTo(seconds, viewerSeek = true) {
  // A looping video over a longer soundtrack follows the soundtrack's timeline.
  const audio = companionAudio.value
  const video = getCompanionVideo()
  if (audio && getPositionMedia() === audio && Number.isFinite(video?.duration)) {
    audio.currentTime = seconds
    // Moving back from the end is not the soundtrack starting over.
    lastPlaybackPosition = seconds
    player.value?.setCurrentTime(seconds % video.duration, viewerSeek)
  } else {
    player.value?.setCurrentTime(seconds, viewerSeek)
  }
}
function copyChapterTimestamp(seconds) { player.value?.copyChapterTimestamp(seconds) }

function handlePlayerError(error) {
  if (loading.value || !source.value) return
  if (localFile !== null) {
    savePosition()
    failLocalFile(error)
    return
  }
  // A download that was moved or deleted meanwhile streams instead
  if (source.value.localFile) {
    console.warn('The downloaded file could not play, streaming it instead', error)
    streamedUrl = mediaUrl.value
    failedPlayback = player.value?.hasPlaybackPosition ? { position: getPlaybackPosition(), timestamp: appliedQueryTimestamp ?? null } : null
    keepPlaybackStateForReload()
    loadMedia(mediaUrl.value, attemptUsedCookies.value, failedPlayback)
    return
  }
  // Also without a saved position, such as with the history turned off. Media
  // that failed before it had a position, such as during a reload, keeps where
  // it started. Separate tracks restore their start themselves, once both have loaded.
  const pendingCompanionStart = source.value.separateAudioUrl ? startTime.value : null
  const position = source.value.isLive
    ? null
    : pendingCompanionStart ?? (player.value?.hasPlaybackPosition
      ? getPlaybackPosition()
      : player.value?.getLoadStartTime() ?? failedPlayback?.position)
  // A link that is still waiting for the media to load replaces the position
  // Without a link, or after consuming it, the position follows none
  failedPlayback = position == null ? null : { position, timestamp: appliedQueryTimestamp ?? null }
  savePosition()
  // Its stream URLs may no longer work, such as when a livestream ended, so yt-dlp runs again once
  if (sourceFromCache && error?.code !== 6001) {
    keepPlaybackStateForReload()
    loadMedia(mediaUrl.value, attemptUsedCookies.value, failedPlayback, true)
    return
  }
  tabMediaCoordinator.releasePlaybackStart(tabId)
  drmError.value = error?.code === 6001
  errorMessage.value = drmError.value
    ? t('Video.External DRM Protected')
    : error?.message ?? String(error)
}

/**
 * Media that had started continues as the viewer left it, playing or paused,
 * also where media starts automatically or doesn't, once it loads again.
 */
function keepPlaybackStateForReload() {
  if (!mediaStarted) return
  queuedAutoplay.value = mediaPlaying
  pausedForRecovery.value = !mediaPlaying
}

/**
 * Media files, such as podcast episodes, take their title and cover from their
 * feed, from the search that found them, or from the history once they left it.
 * @param {string} url
 * @param {import('../../../main/ytDlpPlayback').YtDlpPlaybackInfo} mediaInfo
 */
function withMediaFileMetadataFor(url, mediaInfo) {
  const entry = historyEntry.value
  // The history keeps the show notes of an episode that left its feed, or
  // that the cached feed no longer has the details of, see MAX_DETAILED_RSS_ITEMS
  const savedDescription = typeof entry?.description === 'string' && entry.description !== '' ? entry.description : undefined
  const feedItem = findRssFeedItem(url, true)
  const item = feedItem?.item ?? findSearchedPodcastEpisode(url)
  if (item) {
    const feed = feedItem?.feed
    return withMediaFileMetadata(mediaInfo, {
      title: item.title,
      creator: feed?.title || item.author,
      creatorAvatar: feed?.avatar ?? null,
      thumbnail: item.thumbnail,
      published: item.published,
      duration: item.duration ?? null,
      description: item.description ?? savedDescription,
      chapters: item.chapters
    })
  }
  // Media files can redirect to a differently named file, which yt-dlp names them after
  if (!entry || !(isMediaFileTitle(mediaInfo.title, url) ||
    (mediaInfo.webpageUrl !== null && isMediaFileTitle(mediaInfo.title, mediaInfo.webpageUrl)))) return mediaInfo
  return withMediaFileMetadata(mediaInfo, {
    title: entry.title,
    creator: entry.author,
    creatorAvatar: entry.authorThumbnail ?? null,
    thumbnail: entry.thumbnail,
    published: entry.published || null,
    duration: entry.lengthSeconds || null,
    description: savedDescription
  })
}

/**
 * Loads the chapters file that the feed of a podcast episode links to, when
 * neither the media nor the feed list its chapters.
 * @param {string} url
 * @param {number} generation
 */
function loadFeedChapters(url, generation) {
  const chaptersUrl = findRssFeedItem(url, true)?.item.chaptersUrl
  if (!chaptersUrl || store.getters.getHideChapters || metadata.value.chapters?.length) return
  const controller = new AbortController()
  feedChaptersController = controller
  fetchPodcastChapters(chaptersUrl, controller.signal).then(result => {
    if (generation !== loadGeneration || controller.signal.aborted) return
    feedChapters.value = toMediaChapters(result, info.value?.duration)
  }, error => {
    if (!controller.signal.aborted) console.warn('Could not load the chapters of the episode', error)
  })
}

/**
 * Plays the downloaded file of the media, such as a podcast episode for
 * listening offline, with what its feed, the history and the download know
 * about it.
 * @param {string} url
 * @param {boolean} [unavailable] whether the site doesn't have the media anymore, so any download of it plays
 * @returns {Promise<{ info: import('../../../main/ytDlpPlayback').YtDlpPlaybackInfo, source: object, downloadId: number, section: boolean, sectionStart: number, files: import('../../helpers/downloadFiles').OpenDownloadFiles } | null>}
 */
async function getDownloadedPlayback(url, unavailable = false) {
  if (!enableDownloads.value || streamedUrl === url) return null
  const local = findExternalMediaDownload(store.getters.getYtDlpDownloads, url, {
    downloadId: route.query.downloadId,
    filePath: route.query.downloadFilePath,
    unavailable
  })
  // iOS plays other downloads in its own player, from the Downloads page
  if (!local || (process.env.IS_IOS && !local.download.chatFile)) return null
  const { download, file } = local
  const files = await openDownloadFiles(download, file)
  if (files === null) return null
  const fileUrl = files.url
  const mimeType = downloadedFileMimeType(download, file)
  const duration = Number.isFinite(file.duration) && file.duration > 0 ? file.duration : null
  const audioOnly = download.mode === 'audio' || mimeType.startsWith('audio/')
  return {
    downloadId: download.id,
    section: isSectionDownload(download),
    sectionStart: parseDownloadTimestamp(download.retryPayload.startTime) ?? 0,
    files,
    info: {
      // The feed or the history name the media, see withMediaFileMetadataFor
      title: null,
      description: null,
      channel: file.author || null,
      thumbnail: download.thumbnail || null,
      webpageUrl: url,
      liveStatus: 'not_live',
      duration,
      externalMetadata: mapExternalPlaybackMetadata({ duration }),
      downloadTitle: downloadFileTitle(download, file)
    },
    source: createFileSource(fileUrl, { mimeType, audioOnly, width: file.width, height: file.height })
  }
}

/**
 * What the player plays of a file of this device.
 * @param {string} url
 * @param {{ mimeType: string, audioOnly: boolean, width?: number, height?: number }} file
 */
function createFileSource(url, { mimeType, audioOnly, width, height }, captions = []) {
  const hasDimensions = Number.isInteger(width) && Number.isInteger(height)
  return {
    ...(audioOnly
      ? { manifestSrc: url, manifestMimeType: mimeType, legacyFormats: [], audioOnly: true }
      : {
          manifestSrc: null,
          manifestMimeType: mimeType,
          legacyFormats: [{
            itag: 0,
            qualityLabel: hasDimensions ? `${width}×${height} • ${t('Downloads.Local File')}` : t('Downloads.Local File'),
            fps: null,
            bitrate: 0,
            mimeType,
            height: height ?? 0,
            width: width ?? 0,
            localFile: true,
            localFileLabel: t('Downloads.Local File'),
            url
          }]
        }),
    captions,
    captionTranslations: [],
    storyboardSrc: null,
    isLive: false,
    localFile: true
  }
}

/**
 * @param {string} id
 * @param {number} generation
 */
async function loadLocalFile(id, generation) {
  try {
    const file = await openLocalFile(id)
    if (generation !== loadGeneration) {
      file?.release()
      return
    }
    if (file === null) {
      localFileGone.value = true
      errorMessage.value = t('Local Files.File Gone')
      return
    }
    openedFiles = file
    // An error below still names the file
    info.value = { title: getLocalFileTitle(file.name), webpageUrl: null, liveStatus: 'not_live', externalMetadata: mapExternalPlaybackMetadata({}) }
    setTabTitle(info.value.title)
    // Neither waits for the other, so a file that can't be played also releases its details
    const reading = describeLocalFile(file, locale.value)
    openedFiles = {
      release() {
        file.release()
        reading.then(read => read?.release())
      }
    }
    const [{ duration, ...media }, details] = await Promise.all([probeLocalFile(file), reading])
    if (generation !== loadGeneration) return
    localFileDetails = details
    // Songs have proper tags. Those of videos often name who released the file.
    const tags = media.audioOnly ? details : null
    info.value = {
      ...info.value,
      title: tags?.title || info.value.title,
      channel: tags?.artists.join(', ') || null,
      cover: details?.cover,
      duration,
      externalMetadata: mapExternalPlaybackMetadata({ duration, chapters: details?.chapters, artists: tags?.artists, album: tags?.album, genres: tags?.genres })
    }
    setTabTitle(info.value.title)
    applyChannelPreferences()
    localFile = file
    markLocalFilePlayed(file, isIncognitoTab.value)
    const reloadPosition = getReloadPosition()
    startTimestamp = reloadPosition ?? getQueryTimestamp()
    startsAfterReload = reloadPosition !== null
    startTime.value = getStartPosition(duration)
    lastSavedPosition = startTime.value ?? 0
    appliedQueryTimestamp = route.query.timestamp
    source.value = createFileSource(file.url, media, details?.captions)
  } catch (error) {
    if (generation === loadGeneration) failLocalFile(error)
  }
}

/** @param {{ code?: number, name?: string }} error whose message can name the file, which logs must not */
function failLocalFile(error) {
  console.warn('The local file could not play', error?.code ?? error?.name)
  tabMediaCoordinator.releasePlaybackStart(tabId)
  errorMessage.value = t('Local Files.Cannot Play')
}

/**
 * Tells once that a file plays without its sound or picture, which would look like a bug of the app.
 * @param {'sound' | 'picture' | null} track
 */
function noticeUndecodedTrack(track) {
  if (track === null || localFile === null || undecodedTrackNotice !== null) return
  undecodedTrackNotice = new AbortController()
  const { visible, label, icon } = toolbarActions.value.externalPlayer
  showToast({
    message: track === 'sound' ? t('Local Files.No Sound') : t('Local Files.No Picture'),
    icon: ['fas', track === 'sound' ? 'volume-xmark' : 'circle-exclamation'],
    time: 10_000,
    // Its button would open the next media
    abortSignal: undecodedTrackNotice.signal,
    ...(visible ? { buttons: [{ label, icon, action: openInExternalPlayer }] } : {})
  })
}

function chooseLocalFileAgain() {
  return requestLocalFiles(async () => await localFiles?.choose({ multiple: false }) ?? null, { replacesPage: true })
}

watch(lastOpenedLocalFile, opened => {
  if (localFileGone.value && opened.tabId === tabId && opened.address === mediaUrl.value) loadMedia(opened.address)
})

function releaseDownloadedFiles() {
  closeSavedChat()
  openedFiles?.release()
  openedFiles = null
}

/**
 * Fills in what the saved chat of a downloaded VOD knows about it, which
 * Twitch may have deleted.
 * @param {import('../../helpers/twitchChatFile').OpenChatFile | null} file null when it can't be read
 * @param {number} generation
 */
function applySavedChatVideo(file, generation) {
  if (!file || generation !== loadGeneration || !info.value) return
  const { video } = file
  const { duration } = info.value
  const channel = info.value.channel ?? video.channelName ?? video.channelLogin
  info.value = {
    ...info.value,
    title: info.value.title || video.title,
    description: info.value.description ?? video.description,
    channel,
    channelUrl: info.value.channelUrl ?? (channel && video.channelLogin ? getTwitchChannelUrl(video.channelLogin) : null),
    liveStatus: 'was_live',
    externalMetadata: {
      ...info.value.externalMetadata,
      ...mapExternalPlaybackMetadata({
        duration,
        timestamp: video.createdAt === null ? null : video.createdAt / 1000,
        // Those of a part of the video would be off
        chapters: playsSection.value ? [] : video.chapters
      })
    }
  }
  setTabTitle(info.value.title || hostname.value)
}

/**
 * @param {unknown} url
 * @param {boolean} [useCookies]
 */
function retryMedia(url, useCookies) {
  pausedForRecovery.value = false
  loadMedia(url, useCookies, failedPlayback)
}

/**
 * @param {unknown} url
 * @param {boolean} [useCookies]
 * @param {typeof failedPlayback} [retriedPlayback] where a retry continues, instead of the link or saved position
 * @param {boolean} [refreshCache] runs yt-dlp again instead of reusing its metadata of an earlier load
 */
async function loadMedia(url, useCookies = usesCookiesForPlayback(), retriedPlayback = null, refreshCache = false) {
  savePositionOnExit()
  releaseTwitchVodRegistration(source.value)
  releaseDownloadedFiles()
  feedChaptersController?.abort()
  feedChaptersController = null
  feedChapters.value = []
  showDownloadPrompt.value = false
  if (seekTimer !== null) clearTimeout(seekTimer)
  seekTimer = null
  if (url !== mediaUrl.value) {
    currentPlaybackRate.value = defaultPlaybackRate.value
    currentVideoQuality.value = null
    pickedAudioTrack.value = null
    channelPreferencesApplied = false
    // Letting media finish covers only the playback the limit interrupted, not a retry of it
    wellbeingFinishing = false
  }
  currentAudioTrack.value = null
  currentSubtitlesState.value = null
  currentVolume.value = null
  currentVolumeBoost.value = null
  playbackRateControlsShown.value = null
  const generation = ++loadGeneration
  // Android refuses to start its playback service again once the app is hidden,
  // so media that plays on keeps it while it loads.
  if ((queuedAutoplay.value || tabMediaCoordinator.isPlaying(tabId)) && !autoplaysInBackground.value &&
    store.getters.getContinuePlaybackWhenScreenIsLocked) tabMediaCoordinator.holdPlaybackStart(tabId)
  companionAudioNeeded.value = false
  playerErrorHandler.value = error => {
    if (generation === loadGeneration) handlePlayerError(error)
  }
  const previousHistoryId = historyId.value
  mediaUrl.value = typeof url === 'string' ? url : ''
  // Reloads of the media, such as when its stream fails, continue its playback
  if (historyId.value !== previousHistoryId) {
    watchedMarkScopes.clear()
    watchedMarkPending = null
  }
  localFile = null
  localFileDetails = null
  undecodedTrackNotice?.abort()
  undecodedTrackNotice = null
  localFilePlayedSeconds = 0
  localFileGone.value = false
  attemptUsedCookies.value = useCookies
  drmError.value = false
  loading.value = true
  errorMessage.value = ''
  info.value = null
  source.value = null
  playsSection.value = false
  sectionStart.value = 0
  sourceFromCache = false
  mediaPlaying = false
  mediaStarted = false
  currentTime.value = 0
  setWatchTimestamp(tabId, null)
  startTime.value = null
  startTimestamp = null
  startsAfterReload = false
  // A retry whose extraction fails keeps the position for the next one
  failedPlayback = retriedPlayback
  appliedQueryTimestamp = null
  historyChosenSeconds = null
  livePosition = null
  loadedStreamStartedAt = null
  lastPositionSave = 0
  lastSavedPosition = 0
  lastPlaybackPosition = 0
  hasBeenPresented = isTabPresented?.value ?? true
  openedInBackground.value = !hasBeenPresented
  historyAdded = false
  historyPlaybackSeconds = 0
  historyEngaged = false
  showChapters.value = false
  showTranscript.value = false
  mobilePanel.value = null
  chapterThumbnails.value = []
  seekCount.value = 0
  seeking.value = false
  chatOpen.value = true
  useTheatreMode.value = store.getters.getDefaultViewingMode === 'theatre'
  theatreModeToggledManually = false
  for (const panel of ['liveChat', 'transcript']) Object.assign(fullscreenDocks[panel], { open: false, target: null })
  setTabTitle(hostname.value || 'Watch', { placeholder: true })

  // Reloads of the media, such as when its file fails and it streams, keep it held
  if (mediaHold?.historyId !== historyId.value) {
    mediaHold?.release()
    mediaHold = historyId.value === null ? null : holdMedia(historyId.value)
  }
  if (localFileId.value !== null) {
    await loadLocalFile(localFileId.value, generation)
    if (generation === loadGeneration) finishLoading()
    return
  }
  if (!supportsYtDlp || !isYtDlpMediaUrl(url)) {
    errorMessage.value = supportsYtDlp
      ? t('Video.Invalid Media URL')
      : isLiteBuild ? t('CommandPalette.Unavailable.Build') : t('CommandPalette.Unavailable.Desktop')
    loading.value = false
    tabMediaCoordinator.releasePlaybackStart(tabId)
    return
  }

  try {
    // Startup may not have read the history with the saved position yet. The
    // media still plays without it, from the link's time or the start.
    const historyRead = store.dispatch('ensureHistoryEntries', [historyId.value]).catch(error => {
      console.error('Failed to read the saved position', error)
    })
    // Nor the playlists, one of which can start its entries in Music Mode
    const playlistsRead = route.query.playlistType === 'user' && store.dispatch('ensurePlaylistsLoaded').catch(error => {
      console.error('Failed to read the playlists', error)
    })
    // Podcast episodes take their title and cover from the cached feed.
    const rssRead = loadRssFeedCache().catch(error => {
      console.error('Failed to read the cached feeds', error)
    })
    // A tab restored at startup waits for the downloads, so an episode plays
    // offline from its file instead of failing to stream
    if (enableDownloads.value) await downloadRecordsLoaded(store, route, () => generation === loadGeneration)
    if (generation !== loadGeneration) return
    // The cleanup may be removing the file, so it streams instead
    await mediaHold?.ready
    if (generation !== loadGeneration) return
    let downloaded = mediaHold?.held !== false ? await getDownloadedPlayback(url) : null
    const result = downloaded ?? await getExternalYtDlpPlaybackSource(url, useCookies, {
      cacheKey: buildYtDlpPlaybackCacheKey(store.getters),
      persist: !isIncognitoTab.value,
      refresh: refreshCache,
      // Like preloaded episodes, so opening one again soon doesn't wait for yt-dlp. Read
      // once the metadata is cached, when a tab restored at startup has read the feeds.
      get mediaFile() { return isRssFeedMediaUrl(url) }
    }).catch(async error => {
      // Such as a Twitch VOD, which Twitch deletes after a few weeks
      if (generation === loadGeneration) downloaded = await getDownloadedPlayback(url, true)
      if (downloaded === null) throw error
      return downloaded
    })
    await Promise.all([historyRead, playlistsRead, rssRead])
    if (generation !== loadGeneration) {
      downloaded?.files.release()
      releaseTwitchVodRegistration(result.source)
      return
    }
    playsSection.value = downloaded?.section === true
    sectionStart.value = downloaded?.sectionStart ?? 0
    openedFiles = downloaded?.files ?? null
    if (downloaded) {
      const { downloadTitle, ...downloadedInfo } = downloaded.info
      const fileInfo = withMediaFileMetadataFor(url, downloadedInfo)
      info.value = fileInfo.title ? fileInfo : { ...fileInfo, title: downloadTitle }
    } else {
      info.value = withMediaFileMetadataFor(url, result.info)
    }
    if (ageRestricted.value) {
      releaseTwitchVodRegistration(result.source)
      setTabTitle(info.value.title || hostname.value)
      return
    }
    // Before the player loads, which doesn't wait for it, so the panel never asks Twitch
    if (downloaded?.files.chatUrl) openChat(downloaded.files.chatUrl).then(file => applySavedChatVideo(file, generation))
    loadFeedChapters(url, generation)
    applyChannelPreferences()
    if (!result.source?.isLive) {
      // A timestamp link opened since playback failed replaces the position
      const reloadPosition = getReloadPosition()
      if (retriedPlayback !== null && (route.query.timestamp ?? null) === retriedPlayback.timestamp) {
        startTimestamp = retriedPlayback.position
      } else {
        startTimestamp = reloadPosition ?? getQueryTimestamp()
        startsAfterReload = reloadPosition !== null
      }
      // Separate tracks wait for their metadata before choosing the position. A plain
      // file has no length before it loads, but the history keeps the one it had.
      startTime.value = getStartPosition(result.source?.separateAudioUrl
        ? null
        : result.info.duration ?? (historyEntry.value?.lengthSeconds || null))
      lastSavedPosition = startTime.value ?? 0
    }
    source.value = result.source
    sourceFromCache = result.cached === true
    setTabTitle(info.value.title || hostname.value)
    // The start position already uses the link
    appliedQueryTimestamp = route.query.timestamp
    if (result.source?.isLive) consumeTimestamp()
    if (creatorAvatarUrl.value) setTabAvatar(creatorAvatarUrl.value)
  } catch (error) {
    if (generation !== loadGeneration) return
    errorMessage.value = error.message
  } finally {
    if (generation === loadGeneration) finishLoading()
  }
}

function finishLoading() {
  loading.value = false
  if (source.value === null) tabMediaCoordinator.releasePlaybackStart(tabId)
  // Like on the watch page, the theatre default only applies to media that
  // loads with a sidebar until a panel opens.
  useTheatreMode.value &&= theatreTogglePossible.value
}

// Media that the queue opens starts even where media doesn't start automatically.
const queuedAutoplay = ref(false)
/** @type {{ playlistId: string, playlistType: string, playlistItemId?: string } | null} the playlist the media was queued from */
let queuedFromPlaylist = null
/** @returns {boolean} whether the queue played this media */
function takePlayedQueueItem() {
  const { playedVideo } = store.state.watchQueue
  if (playedVideo === null || playedVideo.videoId !== historyId.value) return false
  queuedFromPlaylist = playedVideo.fromPlaylist ?? null
  store.commit('setPlayedQueueVideo', null)
  return true
}
// Also the downloaded file, such as when Downloads plays the media that streams here
watch([() => route.query.url, () => route.query.downloadId, () => route.query.downloadFilePath], ([url]) => {
  queuedAutoplay.value = takeQueuedPlayback(tabId, route.fullPath)
  pausedForRecovery.value = false
  streamedUrl = null
  leftFullWindow.value = false
  loadMedia(url)
  // After `loadMedia` saved the position of the previous media
  queuedFromPlaylist = null
  takePlayedQueueItem()
}, { immediate: true })
// Playing the open media again from the queue or another playlist entry doesn't load it
watch(() => store.state.watchQueue.playedVideo, video => {
  if (video?.videoId !== historyId.value) return
  // Downloads also plays the file that is open, even from behind another page
  const plays = takeQueuedPlayback(tabId, route.fullPath)
  if ((plays || (isTabPresented?.value ?? true)) && takePlayedQueueItem()) saveReplayedPlaylist()
  if (!plays) return
  if (player.value?.hasLoaded) player.value.play()
  else queuedAutoplay.value = true
})
watch([() => route.query.playlistId, () => route.query.playlistItemId], ([playlistId]) => {
  // Playing on its own afterwards keeps this playlist
  if (playlistId) queuedFromPlaylist = null
  saveReplayedPlaylist()
})
// Media that parental control kept from loading loads once it allows it
watch(ageRestricted, (restricted, wasRestricted) => {
  if (wasRestricted && !restricted && !loading.value && source.value === null) loadMedia(route.query.url)
})
// A timestamp link for the loaded media seeks instead of reloading it. While
// it loads, the start position reads the link once extraction finishes, and
// afterwards the player applies it once it has loaded.
watch(() => route.query.timestamp, applyQueryTimestamp)
watch(downloadAvailable, available => {
  if (!available) {
    showDownloadPrompt.value = false
    window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: downloadMenuItems }))
  }
})
// The avatar of a channel that yt-dlp didn't name loads after the media
watch(creatorAvatarUrl, url => {
  if (!url || loading.value || !source.value) return
  setTabAvatar(url)
  const entry = historyEntry.value
  // Only the avatar, since a whole record from the cache could undo a newer save that hasn't reached it
  if (historyAdded && entry && entry.authorThumbnail !== url) {
    trackAppExitWrite(store.dispatch('updateSubscriptionHistory', { metadata: [{ videoId: entry.videoId, authorThumbnail: url }] }))
  }
})
useTabLifecycle({
  beforeNavigate: savePositionOnExit,
  deactivate: savePositionOnExit,
  beforeDispose: savePositionOnExit,
})
onBeforeUnmount(() => {
  undecodedTrackNotice?.abort()
  fullWindowCover.hide()
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: downloadMenuItems }))
  tabMediaCoordinator.setActionHandlers(tabId, 'playlist', {})
  tabMediaCoordinator.releasePlaybackStart(tabId)
  savePositionOnExit()
  releaseTwitchVodRegistration(source.value)
  releaseDownloadedFiles()
  mediaHold?.release()
  feedChaptersController?.abort()
  layoutAnimator.cancel()
  loadGeneration++
  if (seekTimer !== null) clearTimeout(seekTimer)
  window.removeEventListener('resize', updateTheatreLayoutAvailability)
  window.removeEventListener('beforeunload', savePositionOnExit)
  document.removeEventListener('visibilitychange', savePositionWhenAppHides)
  window.removeEventListener('opentubex:android-window-blur', savePositionOnExit)
  window.removeEventListener('opentubex:enter-background', savePositionWhenAppHides)
  removeAppExitTask(savePositionBeforeAppExit)
})
// Once the player, which can report a last time while it closes, is gone
onUnmounted(() => setWatchTimestamp(tabId, null))
</script>

<style scoped src="./ExternalMedia.scss" lang="scss" />
