<template>
  <FtCard
    class="watchVideoInfo"
    :class="{ phoneVideoInfo: phone }"
  >
    <div class="videoHeader">
      <div class="videoHeaderText">
        <div class="videoHeading">
          <div class="videoTitleRow">
            <!-- rendered as HTML so that the hashtags and handles in the title are clickable -->
            <h1
              v-safer-html="titleHtml"
              class="videoTitle"
              dir="auto"
            />
            <!-- Like the DeArrow extension, its toggle follows the title. -->
            <button
              v-if="canShowOriginalTitle"
              type="button"
              class="deArrowToggleButton"
              :class="{ showingOriginal: showingOriginalTitle }"
              :title="deArrowToggleTitle"
              :aria-label="deArrowToggleTitle"
              :aria-pressed="showingOriginalTitle"
              @click="emit('toggle-original-title')"
              @keydown.space.stop
            >
              <FtDeArrowLogo class="deArrowToggleIcon" />
            </button>
          </div>
          <div
            v-if="isUnlisted || isAgeRestricted || hasAiGeneratedContent || sponsorBlockFullVideoCategory"
            class="videoBadges"
          >
            <div
              v-if="isUnlisted"
              class="videoBadge unlistedBadge"
            >
              <FtIcon
                :icon="['fas', 'eye-slash']"
                aria-hidden="true"
              />
              {{ t('Video.Unlisted') }}
            </div>
            <div
              v-if="isAgeRestricted"
              class="videoBadge ageRestrictedBadge"
            >
              <FtIcon
                :icon="['fas', 'user-lock']"
                aria-hidden="true"
              />
              {{ t('Video.Age Restricted Badge') }}
            </div>
            <div
              v-if="hasAiGeneratedContent"
              :aria-label="t('Video.AI-generated content')"
              :title="t('Video.AI-generated content')"
              class="videoBadge"
            >
              <FtIcon :icon="['fas', 'circle-info']" />
              {{ t('Video.AI') }}
            </div>
            <div
              v-if="sponsorBlockFullVideoCategory"
              class="videoBadge"
            >
              <FtIcon :icon="['fas', 'shield-halved']" />
              {{ t('Video.Player.SponsorBlock.FullVideoLabel', {
                segmentCategory: translateSponsorBlockCategory(sponsorBlockFullVideoCategory)
              }) }}
            </div>
          </div>
        </div>
        <WatchVideoStats
          v-if="!hideStats"
          :published="published"
          :view-count="viewCount"
          :category="category"
          :is-live="isLive"
          :is-live-content="isLiveContent"
          :pending="metadataPending"
        />
      </div>
      <template v-if="!phone">
        <div
          v-if="showLikesSkeleton"
          class="likesSkeleton ft-shimmer"
          aria-hidden="true"
        />
        <WatchVideoLikes
          v-else
          :like-count="likeCount"
          :dislike-count="useReturnYoutubeDislikes ? dislikeCount : null"
          :video-id="offline ? '' : id"
        />
      </template>
    </div>
    <div class="videoButtons">
      <div
        class="profileRow"
        :class="{
          profileRowWithUploader: !hideUploader,
          profileRowWithSubscribe: !hideUploader && !hideUnsubscribeButton && !hasMultipleCollaborators
        }"
      >
        <div
          v-if="!hideUploader && showChannelSkeleton"
          class="profileRowSkeleton"
          aria-hidden="true"
        >
          <span class="channelThumbnailSkeleton ft-shimmer" />
          <div class="channelDetailsSkeleton">
            <span class="channelNameSkeleton ft-shimmer" />
            <span
              v-if="!hideUnsubscribeButton"
              class="subscribeButtonSkeleton ft-shimmer"
            />
          </div>
        </div>
        <button
          v-else-if="!hideUploader && hasMultipleCollaborators"
          type="button"
          class="collaboratorSummary"
          @click="showCollaboratorsPrompt = true"
          @mousedown.middle.prevent
          @auxclick.middle.prevent="showCollaboratorsPrompt = true"
        >
          <span class="collaboratorSummaryThumbnails">
            <span class="collaboratorSummaryStack">
              <span
                v-for="collaborator in channelCollaborators"
                :key="collaborator.id"
                class="channelThumbnail collaboratorThumbnail"
              >
                <FtRetryImage
                  :fallback-icon="['fas', 'circle-user']"
                  :src="collaborator.thumbnail"
                  class="collaboratorThumbnailImage"
                  alt=""
                />
              </span>
            </span>
            <span
              v-if="isLive && isLiveContent"
              class="channelLiveBadge"
            >{{ t('Video.Live') }}</span>
          </span>
          <span
            class="channelName collaboratorSummaryName"
            :title="collaboratorSummaryName"
            dir="auto"
          >
            {{ collaboratorSummaryName }}
          </span>
        </button>
        <template v-else>
          <div
            v-if="!hideUploader"
            class="channelAvatarFrame"
          >
            <component
              :is="enableChannelLinks ? 'RouterLink' : 'div'"
              :to="`/channel/${channelId}`"
              class="channelThumbnailLink"
              :aria-label="enableChannelLinks ? channelName : null"
              :data-tab-title="enableChannelLinks ? channelName || null : null"
              :data-tab-avatar="enableChannelLinks ? channelThumbnail || null : null"
              @click="handleChannelLinkClick"
              @auxclick="handleChannelLinkClick"
            >
              <FtRetryImage
                :fallback-icon="['fas', 'circle-user']"
                :src="channelThumbnail"
                :class="enableChannelLinks ? '' : 'initialCursor'"
                class="channelThumbnail"
                alt=""
              />
            </component>
            <!-- Like on Twitch, the avatar of a live channel says so -->
            <span
              v-if="isLive && isLiveContent"
              class="channelLiveBadge"
            >{{ t('Video.Live') }}</span>
          </div>
          <div class="channelDetails">
            <div
              v-if="!hideUploader"
              class="channelNameBlock"
            >
              <component
                :is="enableChannelLinks ? 'RouterLink' : 'span'"
                :to="`/channel/${channelId}`"
                :class="enableChannelLinks ? '' : 'initialCursor'"
                class="channelName"
                dir="auto"
                :data-tab-title="enableChannelLinks ? channelName || null : null"
                :data-tab-avatar="enableChannelLinks ? channelThumbnail || null : null"
                @click="handleChannelLinkClick"
                @auxclick="handleChannelLinkClick"
              >
                <!-- Phones cut a long name off, which must not reach the badge -->
                <span
                  v-if="phone"
                  class="channelNameText"
                >{{ channelName }}</span>
                <FtVerifiedBadge
                  :name="phone ? '' : channelName"
                  :verified="channelVerified"
                  :artist="channelVerifiedArtist"
                />
              </component>
              <span
                v-if="phoneSubscriberCount"
                class="channelSubscriberCount"
              >{{ phoneSubscriberCount }}</span>
            </div>
            <FtSubscribeButton
              v-if="channelId && !hideUnsubscribeButton"
              :channel-id="channelId"
              :channel-name="channelName"
              :channel-thumbnail="channelThumbnail"
              :subscription-count-text="phone ? '' : subscriptionCountText"
            />
          </div>
        </template>
        <FtCollaboratorsPrompt
          v-if="showCollaboratorsPrompt"
          :collaborators="channelCollaborators"
          @close="showCollaboratorsPrompt = false"
        />
      </div>
      <WatchVideoToolbar
        :actions="toolbarActions"
        :overflow-order="OVERFLOW_ORDER"
        :dropdown-portal="channelSettingDropdownPortal"
        :labeled="phone"
      >
        <template
          v-if="phone"
          #leading
        >
          <!-- Keeps the other buttons from narrowing when the likes arrive -->
          <span
            v-if="showLikesSkeleton"
            class="likesColumnSkeleton"
            aria-hidden="true"
          ><span class="ft-shimmer" /></span>
          <WatchVideoLikes
            v-else
            :like-count="likeCount"
            :dislike-count="useReturnYoutubeDislikes ? dislikeCount : null"
            :video-id="offline ? '' : id"
            stacked
          />
        </template>
        <template #primary="{ inToolbar }">
          <slot name="cast-action" />
          <FtIconButton
            v-if="showPlaylists && !isUpcoming && !hidePlaylistActions"
            :title="t('User Playlists.Add to Playlist')"
            :label="t('User Playlists.Save')"
            :icon="isInAnyPlaylist ? ['fac', 'playlist-check'] : ['fac', 'playlist-add']"
            theme="base-no-default"
            force-dropdown
            mobile-sheet
          >
            <FtAddToPlaylistDropdown :video-data="addToPlaylistVideoData" />
          </FtIconButton>
          <FtIconButton
            v-if="inToolbar('quickBookmark')"
            :title="quickBookmarkIconText"
            :icon="quickBookmarkIcon"
            class="quickBookmarkVideoIcon"
            :class="{
              bookmarked: isInQuickBookmarkPlaylist,
            }"
            :theme="quickBookmarkIconTheme"
            @click="toggleQuickBookmarked"
          />
          <FtIconButton
            v-if="inToolbar('saveProgress')"
            :title="toolbarActions.saveProgress.label"
            :icon="['fas', 'bars-progress']"
            theme="base-no-default"
            @click="saveWatchedProgressManually"
          />
          <!-- Phones open its menu from the More menu -->
          <WatchChannelSettingsButton
            v-if="!isUpcoming"
            ref="channelSettingsButton"
            class="channelSettingsButton"
            :channel-id="channelId"
            :current-playback-rate="currentPlaybackRate"
            :current-video-quality="currentVideoQuality"
            :current-audio-track="currentAudioTrack"
            :current-subtitles-state="currentSubtitlesState"
            :current-volume="currentVolume"
            :types="channelPreferenceTypes"
            :dropdown-portal="channelSettingDropdownPortal"
            @save="setting => emit('save-channel-preference', setting)"
          />
          <FtIconButton
            v-if="inToolbar('sponsorBlock')"
            :title="sponsorBlockInfoTitle"
            :icon="['fas', 'shield-halved']"
            :class="{ toolbarActive: sponsorBlockPanelOpen }"
            theme="base-no-default"
            @click="emit('toggle-sponsorblock-info')"
          />
          <FtIconButton
            v-if="inToolbar('liveChat')"
            :title="liveChatToggleTitle"
            :icon="['fas', 'message']"
            :class="{ toolbarActive: liveChatOpen }"
            theme="base-no-default"
            :aria-pressed="liveChatOpen"
            @click="emit('toggle-live-chat')"
          />
          <FtIconButton
            v-if="inToolbar('transcript')"
            :title="toolbarActions.transcript.label"
            :icon="['fas', 'file-lines']"
            :class="{ toolbarActive: transcriptOpen }"
            theme="base-no-default"
            @click="emit('toggle-transcript')"
          />
          <FtIconButton
            v-if="inToolbar('saveThumbnail')"
            :title="toolbarActions.saveThumbnail.label"
            :icon="['fas', 'file-image']"
            theme="base-no-default"
            @click="saveThumbnail"
          />
          <FtIconButton
            v-if="inToolbar('metadataHistory')"
            :title="toolbarActions.metadataHistory.label"
            :icon="['fas', 'clock-rotate-left']"
            theme="base-no-default"
            @click="showMetadataHistory = true"
          />
        </template>
        <template #secondary="{ inToolbar }">
          <FtIconButton
            v-if="inToolbar('externalPlayer')"
            :title="toolbarActions.externalPlayer.label"
            :icon="toolbarActions.externalPlayer.icon"
            theme="base-no-default"
            @click="handleExternalPlayer"
          />
          <FtIconButton
            v-if="inToolbar('formats')"
            :title="toolbarActions.formats.label"
            :icon="['fas', 'file-video']"
            theme="base-no-default"
            @click="openFormatPrompt"
          />
          <FtShareButton
            v-if="!hideSharingActions && !hideShareButton"
            :id="id"
            :get-timestamp="getTimestamp"
            :playlist-id="playlistId"
            :label="t('Downloads.Share')"
            theme="base-no-default"
          />
        </template>
        <template #trailing>
          <FtIconButton
            v-if="downloadAvailable && phone"
            ref="downloadButton"
            :title="t('Downloads.Download')"
            :icon="['fas', 'download']"
            theme="base-no-default"
            :aria-expanded="false"
            @click="openDownloadMenu"
          />
          <FtButton
            v-else-if="downloadAvailable"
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
    <WatchVideoFormatPrompt
      v-if="showFormatPrompt"
      :active-format="activeFormat"
      :playback-engine="playbackEngine"
      :playback-engine-version="playbackEngineVersion"
      :playback-engine-selection="playbackEngineSelection"
      :stream-type="streamType"
      :dash-available="dashAvailable"
      :legacy-available="legacyAvailable"
      :audio-available="audioAvailable"
      :local-file-playback="localFilePlayback"
      :local-playback-downloads="localPlaybackDownloads"
      :can-change-playback-engine="canChangePlaybackEngine"
      :offline="offline"
      @change-format="changeFormat"
      @change-playback-engine="changePlaybackEngine"
      @use-local-source="emit('use-local-source', $event)"
      @use-online-source="emit('use-online-source')"
      @close="showFormatPrompt = false"
    />
    <WatchVideoMetadataHistory
      v-if="metadataHistory && showMetadataHistory"
      :history="metadataHistory"
      @close="showMetadataHistory = false"
    />
  </FtCard>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import { ytDlp } from '../../helpers/ytDlp'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { saveThumbnailManually, supportsThumbnailSaving } from '../../helpers/thumbnailSaving'
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAddToPlaylistDropdown from '../FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtCard from '../ft-card/ft-card.vue'
import FtCollaboratorsPrompt from '../FtCollaboratorsPrompt/FtCollaboratorsPrompt.vue'
import FtDeArrowLogo from '../FtDeArrowLogo/FtDeArrowLogo.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtShareButton from '../FtShareButton/FtShareButton.vue'
import FtSubscribeButton from '../FtSubscribeButton/FtSubscribeButton.vue'
import FtVerifiedBadge from '../FtVerifiedBadge/FtVerifiedBadge.vue'
import WatchVideoFormatPrompt from '../WatchVideoFormatPrompt/WatchVideoFormatPrompt.vue'
import WatchVideoMetadataHistory from '../WatchVideoMetadataHistory/WatchVideoMetadataHistory.vue'
import WatchVideoToolbar from '../WatchVideoToolbar/WatchVideoToolbar.vue'
import WatchChannelSettingsButton from '../WatchChannelSettingsButton/WatchChannelSettingsButton.vue'
import WatchVideoLikes from '../WatchVideoLikes/WatchVideoLikes.vue'
import WatchVideoStats from '../WatchVideoStats/WatchVideoStats.vue'

import store from '../../store'

import { vSaferHtml } from '../../directives/vSaferHtml'

import { linkifyHashtagsAndHandles } from '../../helpers/descriptionLinks'
import { escapeHTML, getVideoThumbnailUrl, isUnloadedBackgroundTabClick, openInExternalPlayer, openInternalPath, showToast } from '../../helpers/utils'
import { translateSponsorBlockCategory } from '../../helpers/player/utils'
import { refreshDownloadRecords } from '../../helpers/downloadPlayback'
import { downloadTemplateMenuItems } from '../../helpers/templateDownloads'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { useMediaSessionMetadata } from '../../composables/useMediaSessionMetadata'
import { isSignedInToYouTube } from '../../helpers/youtube-account-state'
import { CHANNEL_PREFERENCE_TYPES } from '../../helpers/channel-preferences'

const props = defineProps({
  offline: {
    type: Boolean,
    default: false
  },
  id: {
    type: String,
    required: true
  },
  /** The creator's title, which saved data such as playlists keeps */
  title: {
    type: String,
    required: true
  },
  /** The title as shown, such as DeArrow's */
  displayTitle: {
    type: String,
    default: ''
  },
  /** Whether DeArrow replaced the title, so it can be switched back to the creator's */
  canShowOriginalTitle: {
    type: Boolean,
    default: false
  },
  showingOriginalTitle: {
    type: Boolean,
    default: false
  },
  channelId: {
    type: String,
    required: true
  },
  currentPlaybackRate: {
    type: Number,
    default: null
  },
  /** False for live streams without a rewind window, which play at normal speed, null until the player reports it */
  playbackRateAdjustable: {
    type: Boolean,
    default: null
  },
  currentVideoQuality: {
    type: String,
    default: null
  },
  /** The language to save for the playing audio track, null without a choice */
  currentAudioTrack: {
    type: String,
    default: null
  },
  currentSubtitlesState: {
    type: Boolean,
    default: null
  },
  currentVolume: {
    type: Number,
    default: null
  },
  channelName: {
    type: String,
    required: true
  },
  channelVerified: {
    type: Boolean,
    default: false
  },
  channelVerifiedArtist: {
    type: Boolean,
    default: false
  },
  channelThumbnail: {
    type: String,
    required: true
  },
  channelCollaborators: {
    type: Array,
    default: () => []
  },
  published: {
    type: Number,
    required: true
  },
  premiereDate: {
    type: Date,
    default: undefined
  },
  viewCount: {
    type: Number,
    default: null
  },
  subscriptionCountText: {
    type: String,
    required: true
  },
  likeCount: {
    type: Number,
    default: 0
  },
  dislikeCount: {
    type: Number,
    default: 0
  },
  category: {
    type: String,
    default: ''
  },
  getTimestamp: {
    type: Function,
    required: true
  },
  isLive: {
    type: Boolean,
    required: false
  },
  isLiveContent: {
    type: Boolean,
    required: true
  },
  isUpcoming: {
    type: Boolean,
    required: true
  },
  /** Whether yt-dlp can download the video, unlike an upcoming or unplayable one */
  downloadAvailable: {
    type: Boolean,
    default: false
  },
  /** Whether yt-dlp can play the video, unlike the trailer of an upcoming or paid one */
  canChangePlaybackEngine: {
    type: Boolean,
    default: false
  },
  playlistId: {
    type: String,
    default: null
  },
  /** @type {import('vue').PropType<() => { index: number, reverse: boolean, shuffle: boolean, loop: boolean }>} */
  getPlaylistState: {
    type: Function,
    required: true
  },
  lengthSeconds: {
    type: Number,
    required: true
  },
  videoThumbnail: {
    type: String,
    required: true
  },
  metadataHistory: {
    type: Object,
    default: null
  },
  inUserPlaylist: {
    type: Boolean,
    required: true
  },
  isUnlisted: {
    type: Boolean,
    required: false
  },
  isAgeRestricted: {
    type: Boolean,
    default: false
  },
  hasAiGeneratedContent: {
    type: Boolean,
    default: false
  },
  sponsorBlockFullVideoCategory: {
    type: String,
    default: null
  },
  /** @type {import('vue').PropType<'dash' | 'legacy' | 'audio'>} */
  activeFormat: {
    type: String,
    default: 'dash'
  },
  /** @type {import('vue').PropType<'built-in' | 'yt-dlp'>} */
  playbackEngine: {
    type: String,
    default: 'built-in'
  },
  playbackEngineVersion: {
    type: String,
    default: null
  },
  /** @type {import('vue').PropType<'built-in' | 'yt-dlp'>} */
  playbackEngineSelection: {
    type: String,
    default: 'built-in'
  },
  /** @type {import('vue').PropType<'sabr' | 'dash' | 'hls' | 'none'>} */
  streamType: {
    type: String,
    default: 'none'
  },
  dashAvailable: {
    type: Boolean,
    default: false
  },
  legacyAvailable: {
    type: Boolean,
    default: false
  },
  audioAvailable: {
    type: Boolean,
    default: false
  },
  localFilePlayback: {
    type: Boolean,
    default: false
  },
  localPlaybackDownloads: {
    type: Array,
    default: () => []
  },
  canSaveWatchedProgress: {
    type: Boolean,
    required: true
  },
  sponsorBlockPanelOpen: {
    type: Boolean,
    default: false
  },
  sponsorBlockAvailable: {
    type: Boolean,
    default: false
  },
  transcriptOpen: {
    type: Boolean,
    default: false
  },
  transcriptAvailable: {
    type: Boolean,
    default: false
  },
  liveChatAvailable: {
    type: Boolean,
    default: false
  },
  liveChatOpen: {
    type: Boolean,
    default: false
  },
  liveChatReplay: {
    type: Boolean,
    default: false
  },
  hideShareButton: {
    type: Boolean,
    default: false
  },
  hidePlaylistActions: {
    type: Boolean,
    default: false
  },
  /** The phone layout, which moves the likes into the labeled toolbar */
  phone: {
    type: Boolean,
    default: false
  },
  /** Leaves the date, views, and category to the phone description card */
  hideStats: {
    type: Boolean,
    default: false
  },
  /** Whether the cast-action slot has a Cast button, which phones open from More */
  castAvailable: {
    type: Boolean,
    default: false
  },
  casting: {
    type: Boolean,
    default: false
  },
  /** Picks the plural of the phone layout's subscriber count */
  subscriptionCount: {
    type: Number,
    default: null
  },
  hideFullscreenDockActions: {
    type: Boolean,
    default: false
  },
  channelSettingDropdownPortal: {
    type: Boolean,
    default: false
  },
  metadataPending: {
    type: Boolean,
    default: false
  },
})

const emit = defineEmits([
  'open-download',
  'change-format',
  'change-playback-engine',
  'use-local-source',
  'use-online-source',
  'pause-player',
  'save-watched-progress',
  'save-channel-preference',
  'toggle-sponsorblock-info',
  'toggle-transcript',
  'toggle-live-chat',
  'toggle-original-title',
  'open-cast-menu',
])

const USING_ELECTRON = process.env.IS_ELECTRON

const { locale, t } = useI18n()

const channelSettingsButton = useTemplateRef('channelSettingsButton')
const showCollaboratorsPrompt = ref(false)
const showFormatPrompt = ref(false)
const showMetadataHistory = ref(false)

const channelPreferenceTypes = computed(() => CHANNEL_PREFERENCE_TYPES
  .map(({ type }) => type)
  .filter(type => type !== 'playbackSpeed' || props.playbackRateAdjustable === true))

/**
 * Actions without menus of their own, in toolbar order. They move to the More
 * menu when the even layout cannot fit every button.
 */
const toolbarActions = computed(() => ({
  quickBookmark: {
    visible: isQuickBookmarkEnabled.value && !props.hidePlaylistActions,
    label: quickBookmarkIconText.value,
    icon: quickBookmarkIcon.value,
    run: toggleQuickBookmarked
  },
  saveProgress: {
    visible: props.canSaveWatchedProgress && watchedProgressSavingInSemiAutoMode.value,
    label: t('Video.Save Watched Progress'),
    icon: ['fas', 'bars-progress'],
    run: saveWatchedProgressManually
  },
  // These open their own menus, from the toolbar outside the phone layout
  cast: {
    visible: props.phone && props.castAvailable,
    label: t('Video.Player.Cast'),
    icon: ['fas', 'cast'],
    active: props.casting,
    opensOverlay: true,
    run: trigger => emit('open-cast-menu', trigger)
  },
  channelSettings: {
    visible: props.phone && Boolean(channelSettingsButton.value?.hasActions),
    label: t('Video.Save Channel Setting'),
    icon: ['fas', 'floppy-disk'],
    opensOverlay: true,
    run: trigger => channelSettingsButton.value?.openMenu(trigger)
  },
  sponsorBlock: {
    visible: useSponsorBlock.value && !props.isUpcoming && !props.hideFullscreenDockActions,
    label: sponsorBlockInfoTitle.value,
    icon: ['fas', 'shield-halved'],
    active: props.sponsorBlockPanelOpen,
    opensOverlay: !props.sponsorBlockPanelOpen,
    run: () => emit('toggle-sponsorblock-info')
  },
  liveChat: {
    visible: props.liveChatAvailable && !props.hideFullscreenDockActions,
    label: liveChatToggleTitle.value,
    icon: ['fas', 'message'],
    active: props.liveChatOpen,
    opensOverlay: !props.liveChatOpen,
    run: () => emit('toggle-live-chat')
  },
  transcript: {
    visible: props.transcriptAvailable && !props.isLive && !props.isUpcoming && !props.hideFullscreenDockActions,
    label: props.transcriptOpen ? t('Video.Transcript.Hide') : t('Video.Transcript.Show'),
    icon: ['fas', 'file-lines'],
    active: props.transcriptOpen,
    opensOverlay: !props.transcriptOpen,
    run: () => emit('toggle-transcript')
  },
  metadataHistory: {
    visible: !!props.metadataHistory,
    label: t('Settings.Privacy Settings.Cache Video Metadata'),
    icon: ['fas', 'clock-rotate-left'],
    opensOverlay: true,
    run: () => { showMetadataHistory.value = true }
  },
  externalPlayer: {
    visible: !props.offline && USING_ELECTRON && externalPlayer.value !== '',
    label: t('Video.External Player.OpenInTemplate', { externalPlayer: externalPlayer.value }),
    icon: ['fas', 'external-player'],
    run: handleExternalPlayer
  },
  formats: {
    visible: !props.isUpcoming && (!props.offline || props.localPlaybackDownloads.length > 0),
    label: t('Change Format.Change Media Formats'),
    icon: ['fas', 'file-video'],
    opensOverlay: true,
    run: openFormatPrompt
  },
  saveThumbnail: {
    visible: !props.offline && supportsThumbnailSaving && store.getters.getEnableThumbnailSaving,
    label: t('Video.Save Thumbnail'),
    icon: ['fas', 'file-image'],
    run: saveThumbnail
  }
}))

// The order in which actions move to the More menu
const OVERFLOW_ORDER = ['saveThumbnail', 'metadataHistory', 'cast', 'channelSettings', 'saveProgress', 'externalPlayer', 'formats', 'sponsorBlock', 'transcript', 'liveChat', 'quickBookmark']

function saveThumbnail() {
  // Saves a chosen video frame as shown. Placeholders get the best thumbnail instead.
  const shownThumbnail = /^https?:\/\//.test(props.videoThumbnail) ? props.videoThumbnail : null
  saveThumbnailManually({
    videoId: props.id,
    // The title as shown, like cards save it
    title: shownTitle.value,
    channelName: props.channelName,
    published: props.published
  }, shownThumbnail)
}

const downloadButton = useTemplateRef('downloadButton')
const downloadMenuItems = computed(() => downloadTemplateMenuItems({
  target: () => ({ videoId: props.id, title: props.title, thumbnail: props.videoThumbnail }),
  customize: () => emit('open-download'),
  t,
  locale
}))

function openDownloadMenu() {
  // The phone toolbar's icon button wraps its button
  const element = downloadButton.value.$el
  openButtonMenu(element.querySelector('button') ?? element, downloadMenuItems, t('Downloads.Download'))
}

function closeDownloadMenu() {
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: downloadMenuItems }))
}

// A playback error that rules out downloads can arrive while the menu is open
watch(() => props.downloadAvailable, available => {
  if (!available) closeDownloadMenu()
})

onBeforeUnmount(closeDownloadMenu)

const liveChatToggleTitle = computed(() => {
  if (props.liveChatReplay) {
    return props.liveChatOpen ? t('Video.Close Live Chat Replay') : t('Video.Show Live Chat Replay')
  }

  return props.liveChatOpen ? t('Video.Close Live Chat') : t('Video.Show Live Chat')
})

watch(() => props.offline, offline => {
  if (offline) {
    if (props.localPlaybackDownloads.length === 0) showFormatPrompt.value = false
  }
})

watch(() => props.metadataHistory, history => {
  if (!history) showMetadataHistory.value = false
})

// the title is plain text, so it has to be escaped before the hashtags and handles are linked
/** @type {import('vue').ComputedRef<string>} */
const shownTitle = computed(() => props.displayTitle || props.title)
const titleHtml = computed(() => linkifyHashtagsAndHandles(escapeHTML(shownTitle.value)))
const deArrowToggleTitle = computed(() => props.showingOriginalTitle
  ? t('Video.DeArrow.Show Modified Details')
  : t('Video.DeArrow.Show Original Details'))

/** @type {import('vue').ComputedRef<boolean>} */
const hideSharingActions = computed(() => store.getters.getHideSharingActions)

/** @type {import('vue').ComputedRef<boolean>} */
const hideUnsubscribeButton = computed(() => store.getters.getHideUnsubscribeButton)

/** @type {import('vue').ComputedRef<boolean>} */
const hideUploader = computed(() => store.getters.getHideUploader)

const hasMultipleCollaborators = computed(() => props.channelCollaborators.length > 1)

// Phones show the count below the channel name instead of in the Subscribe button
const phoneSubscriberCount = computed(() => {
  if (!props.phone || props.subscriptionCountText === '' || store.getters.getHideChannelSubscriptions) return ''
  return t('Global.Counts.Subscriber Count', { count: props.subscriptionCountText }, props.subscriptionCount ?? 2)
})

const collaboratorSummaryName = computed(() => {
  const names = props.channelCollaborators.map(collaborator => collaborator.name).filter(Boolean)

  if (names.length === 0) {
    return props.channelName
  }

  return new Intl.ListFormat(locale.value, {
    style: 'long',
    type: 'conjunction'
  }).formatToParts(names).map((part, index, parts) => {
    return names.length > 2 && index === parts.length - 2
      ? part.value.replace(',', '')
      : part.value
  }).join('')
})

/** @type {import('vue').ComputedRef<boolean>} */
const useReturnYoutubeDislikes = computed(() => store.getters.getUseReturnYouTubeDislikes)

/** @type {import('vue').ComputedRef<boolean>} */
const hideVideoLikesAndDislikes = computed(() => store.getters.getHideVideoLikesAndDislikes)

const canRateLikes = computed(() => !props.offline && props.id !== '' && isSignedInToYouTube(store.getters))

const showChannelSkeleton = computed(() => props.metadataPending && !hasMultipleCollaborators.value && !props.channelThumbnail)

const showLikesSkeleton = computed(() => props.metadataPending &&
  !hideVideoLikesAndDislikes.value &&
  !canRateLikes.value &&
  props.likeCount === null &&
  (!useReturnYoutubeDislikes.value || props.dislikeCount === null))

/**
 * @param {'dash' | 'legacy' | 'audio'} value
 */
function changeFormat(value) {
  emit('change-format', value)
}

async function openFormatPrompt() {
  if (supportsYtDlp) {
    try {
      // Only the whole list has the video's downloads while the records aren't loaded, such as after that failed
      const ids = store.state.downloads.ytDlpDownloadsLoaded
        ? Object.values(store.getters.getYtDlpDownloads)
            .filter(download => download.videoId === props.id || download.files?.some(file => file.videoId === props.id))
            .map(download => download.id)
        : undefined
      if (ids?.length !== 0) await refreshDownloadRecords(ytDlp, store, ids)
    } catch (error) {
      console.warn('Could not refresh downloads for the media format selector', error)
    }
  }
  showFormatPrompt.value = true
}

/**
 * @param {'built-in' | 'yt-dlp'} value
 */
function changePlaybackEngine(value) {
  emit('change-playback-engine', value)
}

const watchedProgressSavingInSemiAutoMode = computed(() => {
  return store.getters.getWatchedProgressSavingMode === 'semi-auto'
})

function saveWatchedProgressManually() {
  emit('save-watched-progress')
}

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorBlock = computed(() => store.getters.getUseSponsorBlock && (!props.offline || props.sponsorBlockAvailable))

const sponsorBlockInfoTitle = computed(() => props.sponsorBlockPanelOpen
  ? t('Video.Player.SponsorBlock.CloseInfoPanel')
  : t('Video.Player.SponsorBlock.OpenInfoPanel'))

/** @type {import('vue').ComputedRef<string>} */
const externalPlayer = computed(() => store.getters.getExternalPlayer)

/** @type {import('vue').ComputedRef<number>} */
const defaultPlayback = computed(() => store.getters.getDefaultPlayback)

function handleExternalPlayer() {
  emit('pause-player')

  let payload

  // Only play video in non playlist mode when user playlist detected
  if (props.inUserPlaylist) {
    payload = {
      videoId: props.id,
      startTime: props.getTimestamp(),
      playbackRate: defaultPlayback.value,
    }
  } else {
    const playlistState = props.getPlaylistState()

    payload = {
      videoId: props.id,
      playlistId: props.playlistId,
      startTime: props.getTimestamp(),
      playbackRate: defaultPlayback.value,
      playlistIndex: playlistState.index,
      playlistReverse: playlistState.reverse,
      playlistShuffle: playlistState.shuffle,
      playlistLoop: playlistState.loop
    }
  }

  if (process.env.IS_ELECTRON) {
    openInExternalPlayer(payload)
  }
}

useMediaSessionMetadata(() => ({
  title: shownTitle.value,
  artist: props.channelName,
  artworkSrc: props.videoThumbnail
}))

const showPlaylists = computed(() => !store.getters.getHidePlaylists)
const isInAnyPlaylist = computed(() => store.getters.getPlaylistVideoCounts.has(props.id))

// Descriptions are omitted from saved playlist entries.
const addToPlaylistVideoData = computed(() => ({
  videoId: props.id,
  title: props.title,
  author: props.channelName,
  authorId: props.channelId,
  lengthSeconds: props.lengthSeconds,
  published: props.published,
  ...(props.viewCount != null ? { viewCount: props.viewCount } : {}),
  premiereDate: props.premiereDate
}))

const quickBookmarkPlaylist = computed(() => store.getters.getQuickBookmarkPlaylist)

const quickBookmarkThumbnail = computed(() => {
  return getVideoThumbnailUrl(props.id, store.getters.getBackendPreference, store.getters.getCurrentInvidiousInstanceUrl, store.getters.getThumbnailPreference)
})

const isQuickBookmarkEnabled = computed(() => showPlaylists.value && quickBookmarkPlaylist.value != null)
const quickBookmarkIcon = computed(() => isInQuickBookmarkPlaylist.value
  ? store.getters.getQuickBookmarkSavedIcon
  : store.getters.getQuickBookmarkIcon)

const isInQuickBookmarkPlaylist = computed(() => {
  if (!isQuickBookmarkEnabled.value) { return false }

  // One index of the playlist, shared by every card and watch page
  return store.getters.getQuickBookmarkVideoIds.has(props.id)
})

const quickBookmarkIconText = computed(() => {
  if (!isQuickBookmarkEnabled.value) { return '' }

  const translationProperties = {
    playlistName: quickBookmarkPlaylist.value.playlistName,
  }
  return isInQuickBookmarkPlaylist.value
    ? t('User Playlists.Remove from Favorites', translationProperties)
    : t('User Playlists.Add to Favorites', translationProperties)
})

const quickBookmarkIconTheme = computed(() => isInQuickBookmarkPlaylist.value ? 'base-no-default favorite' : 'base-no-default')

function toggleQuickBookmarked() {
  if (!isQuickBookmarkEnabled.value) {
    // This should be prevented by UI
    return
  }

  if (isInQuickBookmarkPlaylist.value) {
    removeFromQuickBookmarkPlaylist()
  } else {
    addToQuickBookmarkPlaylist()
  }
}

async function addToQuickBookmarkPlaylist() {
  const videoData = {
    videoId: props.id,
    title: props.title,
    author: props.channelName,
    authorId: props.channelId,
    lengthSeconds: props.lengthSeconds,
    published: props.published,
    ...(props.viewCount != null ? { viewCount: props.viewCount } : {}),
    premiereDate: props.premiereDate
  }

  const playlistName = quickBookmarkPlaylist.value.playlistName

  const saved = await store.dispatch('addVideo', {
    _id: quickBookmarkPlaylist.value._id,
    videoData,
  })

  showToast({
    message: saved
      ? t('Video.Video has been saved to {playlistName}', { playlistName })
      : t('Video.There was a problem saving the video to {playlistName}', { playlistName }),
    image: quickBookmarkThumbnail.value,
    icon: saved ? ['fas', 'bookmark'] : ['fas', 'circle-exclamation'],
  })
}

async function removeFromQuickBookmarkPlaylist() {
  const playlistName = quickBookmarkPlaylist.value.playlistName

  const removed = await store.dispatch('removeVideo', {
    _id: quickBookmarkPlaylist.value._id,
    // Remove all playlist items with same videoId
    videoId: props.id,
  })

  showToast({
    message: removed
      ? t('Video.Video has been removed from {playlistName}', { playlistName })
      : t('Video.There was a problem removing the video from {playlistName}', { playlistName }),
    image: quickBookmarkThumbnail.value,
    icon: removed ? ['fas', 'trash'] : ['fas', 'circle-exclamation'],
  })
}

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

function handleChannelLinkClick(event) {
  if (!USING_ELECTRON || !enableChannelLinks.value) {
    return
  }

  const isMiddleClick = event.type === 'auxclick' && event.button === 1
  const isModifiedClick = event.type === 'click' && (event.ctrlKey || event.metaKey)
  if (!isMiddleClick && !isModifiedClick) {
    return
  }

  event.preventDefault()
  openInternalPath({
    path: `/channel/${props.channelId}`,
    title: props.channelName,
    avatar: props.channelThumbnail || null,
    doCreateNewWindow: event.shiftKey,
    doCreateNewTab: !event.shiftKey,
    makeActive: !isMiddleClick && !store.getters.getOpenNewTabsInBackground,
    lazyLoad: isUnloadedBackgroundTabClick(event),
    morphFrom: event.currentTarget
  })
}
</script>

<style scoped src="./WatchVideoInfo.css" />
