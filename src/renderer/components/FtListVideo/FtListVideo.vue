<template>
  <div
    class="videoSwipeFrame"
    :class="{
      thumbnailSwipeEnabled,
      videoSwipeActive: thumbnailSwipe,
      videoSwipeDragging: thumbnailSwipe && !thumbnailSwipe.settling,
    }"
    @pointerdown="startThumbnailSwipe"
    @pointermove="moveThumbnailSwipe"
    @pointerup="finishThumbnailSwipe"
    @pointercancel="abortThumbnailSwipe"
    @lostpointercapture.self="abortThumbnailSwipe"
  >
    <div
      v-if="thumbnailSwipe"
      :key="thumbnailSwipe.direction"
      class="thumbnailSwipeFeedback"
      :class="{
        thumbnailSwipeReady: thumbnailSwipe.ready,
        thumbnailSwipeLeft: thumbnailSwipe.direction === 'left',
        thumbnailSwipeUndo: isThumbnailSwipeUndo(thumbnailSwipe.action),
      }"
      :title="thumbnailSwipe.action.label"
      aria-hidden="true"
    >
      <FtIcon :icon="thumbnailSwipe.action.icon" />
    </div>
    <div
      ref="card"
      class="ft-list-video ft-list-item"
      :class="{
        list: effectiveListTypeIsList,
        grid: !effectiveListTypeIsList,
        [appearance]: true,
        watched: addWatchedStyle
      }"
      @contextmenu="openVideoContextMenu"
      @pointerdown="startMenuHold"
      @pointermove="moveMenuHold"
      @pointerup="cancelMenuHold"
      @pointercancel="cancelMenuHold"
      @dragstart="handleMenuHoldDragStart"
      @keydown="handleTileKeydown"
    >
      <div
        v-if="showGrabBar"
        class="grabBar"
        :class="{
          grabBarDisabled: !grabBarEnabled,
        }"
        :role="grabBarEnabled ? 'button' : null"
        :tabindex="grabBarEnabled ? 0 : null"
        :aria-label="grabBarEnabled ? cardLabels.reorderHint : null"
        :title="grabBarEnabled ? cardLabels.reorderHint : null"
        :aria-keyshortcuts="grabBarEnabled ? 'ArrowUp ArrowDown Home End' : null"
      >
        <FtIcon
          :icon="['fas', 'bars']"
        />
      </div>
      <div
        class="videoThumbnail"
        :class="{
          downloadedContent: localDownloadId !== undefined,
          hasSponsorBlockLabel: useSponsorBlock && Boolean(sponsorBlockFullVideoCategory)
        }"
        draggable="true"
        @dragstart="onDragStart"
      >
        <a
          class="thumbnailLink"
          tabindex="-1"
          :href="watchVideoHref"
          :aria-label="title"
          @click="handleWatchPageLinkClick"
          @auxclick="handleWatchPageLinkClick"
          @pointerenter="startThumbnailPreview"
          @pointerleave="stopThumbnailPreviewOnLeave"
        >
          <FtRetryImage
            :src="thumbnail"
            :sizes="SIDEBAR_THUMBNAIL_SIZES[appearance]"
            class="thumbnailImage"
            :class="{
              blur: blurThumbnails,
              deArrowThumbnail: appearance !== 'youtubeShort' && showDeArrowThumbnail && deArrowCache?.thumbnail != null
            }"
            alt=""
          />
          <img
            v-if="thumbnailPreviewActive && thumbnailPreviewLoaded"
            :src="thumbnailPreviewUrl"
            class="thumbnailImage thumbnailPreview active loaded"
            :class="{ blur: blurThumbnails }"
            alt=""
            aria-hidden="true"
            @error="resetThumbnailPreview"
          >
          <FtEmbeddedProgress
            v-if="historyEntryExists && progressPercentage > 0"
            class="watchedProgressBar"
            :progress="progressPercentage"
            :corner-radius="thumbnailProgressRadius"
            :end-arc-fraction="0.5"
            :line-width="3"
            :start-arc-fraction="0.5"
          />
        </a>
        <div
          v-if="thumbnailIndex !== null"
          class="playlistIndexBadge"
        >
          {{ thumbnailIndex + 1 }}
        </div>
        <div
          v-if="isLive || isUpcoming || isStation || localDownloadId !== undefined || (displayDuration !== '' && displayDuration !== '0:00')"
          class="videoDuration"
          :class="{
            live: isLive || isStation,
            upcoming: isUpcoming
          }"
        >
          <FtIcon
            v-if="isStation"
            :icon="['fa', 'tower-broadcast']"
            class="subscriptionIcon"
          />
          <FtIcon
            v-if="localDownloadId !== undefined"
            :icon="['fas', 'circle-down']"
            class="downloadedIcon"
            role="img"
            :aria-label="cardLabels.downloaded"
          />
          <FtIcon
            v-if="data.isMusic === true"
            :icon="['fas', 'music']"
            role="img"
            :aria-label="cardLabels.musicVideoBadge"
          />
          {{ displayDurationLabel === '0:00' ? '' : displayDurationLabel }}
        </div>
        <template v-if="useSponsorBlock && sponsorBlockFullVideoCategory">
          <!-- Watch playlist and queue thumbnails only fit the icon, so it opens the -->
          <!-- category in a prompt for touch and keyboard users. -->
          <!-- Watch page shortcuts must not take Space and Enter from it. A middle -->
          <!-- mousedown would start autoscroll, which swallows the next key press. -->
          <button
            v-if="sponsorBlockLabelOpensPrompt"
            class="sponsorBlockVideoLabel"
            type="button"
            aria-haspopup="dialog"
            :title="sponsorBlockFullVideoTitle"
            @click="sponsorBlockPromptOpen = true"
            @keydown.space.enter.stop
            @mousedown.middle.prevent
            @pointerleave="stopThumbnailPreviewOnLeave"
          >
            <FtIcon :icon="sponsorBlockFullVideoIcon" />
            <span>{{ sponsorBlockFullVideoLabel }}</span>
          </button>
          <!-- Elsewhere the label can be truncated, so it takes the pointer to -->
          <!-- show the full category in its tooltip and acts as part of the thumbnail. -->
          <a
            v-else
            class="sponsorBlockVideoLabel"
            tabindex="-1"
            :href="watchVideoHref"
            :title="sponsorBlockFullVideoTitle"
            @click="handleWatchPageLinkClick"
            @auxclick="handleWatchPageLinkClick"
            @pointerenter="startThumbnailPreview"
            @pointerleave="stopThumbnailPreviewOnLeave"
          >
            <FtIcon :icon="sponsorBlockFullVideoIcon" />
            <span>{{ sponsorBlockFullVideoLabel }}</span>
          </a>
        </template>
        <FtIconButton
          v-if="externalPlayer !== '' && !externalPlayerIsDefaultViewingMode"
          :title="t('Video.External Player.OpenInTemplate', { externalPlayer })"
          :icon="['fas', 'external-player']"
          class="externalPlayerIcon"
          theme="base"
          :padding="appearance === 'watchPlaylistItem' ? 6 : 7"
          :size="appearance === 'watchPlaylistItem' ? 12 : 16"
          draggable="true"
          @click="openInExternalPlayer"
          @dragstart="onDragStart"
        />
        <span
          class="playlistIcons"
          :class="{ mobileThumbnailActions: useMobileThumbnailActions }"
          draggable="true"
          @dragstart="onDragStart"
        >
          <FtActionIconButton
            v-if="!useMobileThumbnailActions && extraThumbnailActionButton"
            :title="extraThumbnailActionButton.title"
            :icon="extraThumbnailActionButton.icon"
            class="extraThumbnailActionIcon"
            theme="base"
            :padding="appearance === 'watchPlaylistItem' ? 5 : 6"
            :size="appearance === 'watchPlaylistItem' ? 14 : 18"
            @click="handleExtraThumbnailAction"
          />
          <FtIconButton
            v-if="showPlaylists && !showQuickRemoveButton"
            :title="cardLabels.addToPlaylist"
            :icon="isInAnyPlaylist ? ['fac', 'playlist-check'] : ['fac', 'playlist-add']"
            class="addToPlaylistIcon"
            :class="alwaysShowAddToPlaylistButton ? 'alwaysVisible' : ''"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            force-dropdown
            mobile-sheet
            dropdown-position-x="left"
            :dropdown-portal="appearance === 'watchPlaylistItem'"
            :dropdown-position-y="appearance === 'watchPlaylistItem' ? 'top' : 'bottom'"
          >
            <FtAddToPlaylistDropdown :video-data="addToPlaylistVideoData" />
          </FtIconButton>
          <FtActionIconButton
            v-if="isQuickBookmarkEnabled && quickBookmarkButtonEnabled"
            :title="quickBookmarkIconText"
            :icon="quickBookmarkIcon"
            class="quickBookmarkVideoIcon"
            :class="{
              bookmarked: isInQuickBookmarkPlaylist,
              alwaysVisible: alwaysShowAddToPlaylistButton,
            }"
            :theme="quickBookmarkIconTheme"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="toggleQuickBookmarked"
          />
          <FtActionIconButton
            v-if="!playlistRowMenu && inUserPlaylist && canMoveVideoUp"
            :title="cardLabels.moveVideoUp"
            :icon="verticalMoveControls ? ['fas', 'arrow-up'] : ['fas', 'arrow-left']"
            class="upArrowIcon"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="moveVideoUp"
          />
          <FtActionIconButton
            v-if="!playlistRowMenu && inUserPlaylist && canMoveVideoDown"
            :title="cardLabels.moveVideoDown"
            :icon="verticalMoveControls ? ['fas', 'arrow-down'] : ['fas', 'arrow-right']"
            class="downArrowIcon"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="moveVideoDown"
          />
          <FtActionIconButton
            v-if="inUserPlaylist && canRemoveFromPlaylist"
            :title="cardLabels.removeFromPlaylist"
            :icon="['fas', 'trash']"
            class="trashIcon"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="removeFromPlaylist"
          />
          <FtActionIconButton
            v-if="canToggleLiveReminder"
            :title="liveReminderActive ? cardLabels.notificationOn : cardLabels.notifyMe"
            :icon="['fas', 'calendar-days']"
            :aria-pressed="liveReminderActive"
            :disabled="liveReminderLoading"
            class="liveReminderIcon"
            :class="{ reminderActive: liveReminderActive }"
            theme="base"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="toggleLiveReminder"
          />
        </span>
        <div
          v-if="addWatchedStyle"
          class="videoWatched"
        >
          {{ cardLabels.watched }}
        </div>
      </div>

      <div
        class="info"
        draggable="true"
        @dragstart="onDragStart"
      >
        <!-- Like the DeArrow extension, its toggle follows the title. -->
        <div class="titleRow">
          <a
            class="title"
            :href="watchVideoHref"
            :title="fullTitleTooltip"
            @click="handleWatchPageLinkClick"
            @auxclick="handleWatchPageLinkClick"
          >
            <h3
              class="h3Title"
              dir="auto"
            >
              <FtNewContentDot v-if="showNewSubscriptionFeedIndicator" />
              {{ displayTitle }}
            </h3>
          </a>
          <button
            v-if="deArrowChangedContent || deArrowTogglePinned"
            :title="deArrowToggleTitle"
            class="optionsButton deArrowToggleButton"
            :class="{ alwaysVisible: deArrowTogglePinned || showDeArrowBadge, showingOriginal: deArrowTogglePinned }"
            @click="toggleDeArrow"
            @keydown.space.stop
          >
            <FtDeArrowLogo class="deArrowToggleIcon" />
          </button>
        </div>
        <div class="infoLine">
          <button
            v-if="shouldShowChannelResolverButton"
            type="button"
            class="channelName channelResolverButton"
            dir="auto"
            :disabled="isFetchingCollaborators"
            @click.stop.prevent="openChannelByline"
            @mousedown.middle.prevent
            @auxclick.middle.stop.prevent="openChannelByline"
          >
            <FtChannelAvatarStack
              v-if="showChannelAvatar"
              :thumbnails="channelThumbnails"
            />
            <span class="channelNameText"><FtVerifiedBadge
              v-if="channelSubscribed"
              :name="channelName"
              :subscribed="channelSubscribed"
            /><template v-else>{{ channelName }}</template></span>
            <FtIcon
              v-if="showPlatformBadge"
              class="platformIcon"
              :icon="['fab', 'youtube']"
              role="img"
              aria-label="YouTube"
              title="YouTube"
            />
          </button>
          <component
            :is="disableChannelLinks ? 'span' : 'a'"
            v-else-if="channelId !== null"
            class="channelName"
            dir="auto"
            :href="disableChannelLinks ? null : `#/channel/${channelId}`"
            :data-tab-title="channelName"
            :data-tab-avatar="channelThumbnails[0] || null"
            @click="handleChannelLeftClick"
            @auxclick="handleChannelLinkClick"
          >
            <FtChannelAvatarStack
              v-if="showChannelAvatar"
              :thumbnails="channelThumbnails"
            />
            <span class="channelNameText"><FtVerifiedBadge
              v-if="data.authorVerified || data.authorVerifiedArtist || channelSubscribed"
              :name="channelName"
              :verified="data.authorVerified"
              :artist="data.authorVerifiedArtist"
              :subscribed="channelSubscribed"
            /><template v-else>{{ channelName }}</template></span>
            <FtIcon
              v-if="showPlatformBadge"
              class="platformIcon"
              :icon="['fab', 'youtube']"
              role="img"
              aria-label="YouTube"
              title="YouTube"
            />
          </component>
          <bdi
            v-else-if="channelName !== null"
            class="channelName"
          >
            <FtChannelAvatarStack
              v-if="showChannelAvatar"
              :thumbnails="channelThumbnails"
            />
            <span class="channelNameText"><FtVerifiedBadge
              v-if="data.authorVerified || data.authorVerifiedArtist || channelSubscribed"
              :name="channelName"
              :verified="data.authorVerified"
              :artist="data.authorVerifiedArtist"
              :subscribed="channelSubscribed"
            /><template v-else>{{ channelName }}</template></span>
            <FtIcon
              v-if="showPlatformBadge"
              class="platformIcon"
              :icon="['fab', 'youtube']"
              role="img"
              aria-label="YouTube"
              title="YouTube"
            />
          </bdi>
          <span
            class="ftInlineMetadata iconLabels videoInfo"
          >
            <span
              v-if="!isLive && !isUpcoming && !data.premium && !isStation && !hideViews && data.viewCount != null"
              class="viewCount"
            ><FtIcon
              :icon="['fas', 'eye']"
              class="statIcon"
              aria-hidden="true"
            />{{ t('Global.Counts.View Count', { count: parsedViewCount }, viewCount) }}</span>
            <span
              v-if="displayedUploadedTime !== '' && !isLive && !isStation"
              class="uploadedTime"
            ><FtIcon
              :icon="['fas', 'clock']"
              class="statIcon"
              aria-hidden="true"
            />{{ displayedUploadedTime }}</span>
            <span
              v-if="subscriptionHiddenVideoCount > 0"
              class="subscriptionHiddenVideoCount"
            ><FtIcon
              :icon="['fas', 'eye-slash']"
              class="statIcon"
              aria-hidden="true"
            />{{ t('Channel.More videos hidden', { count: subscriptionHiddenVideoCount }, subscriptionHiddenVideoCount) }}</span>
            <span
              v-if="(isLive || isStation) && !hideViews"
              class="viewCount"
            ><FtIcon
              :icon="['fas', 'users']"
              class="statIcon"
              aria-hidden="true"
            />{{ t('Global.Counts.Watching Count', { count: parsedViewCount }, data.viewCount) }}</span>
          </span>
          <span
            v-if="watchDateText"
            class="ftInlineMetadata iconLabels watchDate"
          >
            <span><FtIcon
              :icon="['fas', 'clock-rotate-left']"
              class="statIcon"
              aria-hidden="true"
            />{{ watchDateText }}</span>
          </span>
        </div>
        <FtCollaboratorsPrompt
          v-if="showCollaboratorsPrompt"
          :collaborators="channelCollaborators"
          @close="showCollaboratorsPrompt = false"
        />
        <div
          v-if="isAiSlopWarned || data.isMembersOnly === true || data.is4k || data.hasCaptions || data.is8k || data.isNew || data.isVr180 || data.isVr360 || data.is3d"
          class="videoTagLine"
        >
          <div
            v-if="isAiSlopWarned"
            class="videoTag aiSlopTag"
          >
            <FtIcon
              :icon="['fas', 'robot']"
              aria-hidden="true"
            />
            {{ cardLabels.possiblyAiGenerated }}
          </div>
          <div
            v-if="data.isMembersOnly === true"
            class="videoTag membersOnlyTag"
          >
            <FtIcon
              :icon="['fas', 'users']"
              aria-hidden="true"
            />
            {{ cardLabels.membersOnly }}
          </div>
          <div
            v-if="data.isNew"
            class="videoTag"
            :aria-label="cardLabels.newLabel"
            role="img"
          >
            {{ cardLabels.newLabel }}
          </div>
          <div
            v-if="data.is4k"
            class="videoTag"
            :aria-label="cardLabels.label4k"
            role="img"
          >
            {{ cardLabels.label4k }}
          </div>
          <div
            v-if="data.is8k"
            class="videoTag"
            :aria-label="cardLabels.label8k"
            role="img"
          >
            {{ cardLabels.label8k }}
          </div>
          <div
            v-if="data.isVr180"
            class="videoTag"
            :aria-label="cardLabels.vr180"
            role="img"
          >
            {{ cardLabels.vr180 }}
          </div>
          <div
            v-if="data.isVr360"
            class="videoTag"
            :aria-label="cardLabels.vr360"
            role="img"
          >
            {{ cardLabels.vr360 }}
          </div>
          <div
            v-if="data.is3d"
            class="videoTag"
            :aria-label="cardLabels.label3d"
            role="img"
          >
            {{ cardLabels.label3d }}
          </div>
          <div
            v-if="data.hasCaptions"
            class="videoTag"
            :aria-label="cardLabels.closedCaptions"
            role="img"
          >
            {{ cardLabels.subtitles }}
          </div>
        </div>
        <div class="buttonStack">
          <FtActionIconButton
            v-if="showVideoMenuButton"
            ref="videoMenuButton"
            class="optionsButton"
            :icon="['fas', 'ellipsis-vertical']"
            :title="cardLabels.moreOptions"
            theme="base-no-default"
            :size="16"
            @click="openVideoOptionsMenu"
          />
        </div>
        <p
          v-if="data.description && effectiveListTypeIsList && appearance === 'result'"
          v-safer-html="data.description"
          class="description"
          dir="auto"
        />
        <div
          v-if="effectiveListTypeIsList"
          class="restArea"
        >
        &nbsp;
        </div>
      </div>
    </div>
    <FtAddToPlaylistDropdown
      v-if="mobilePlaylistPickerOpen"
      :video-data="addToPlaylistVideoData"
      force-sheet
      @closed="mobilePlaylistPickerOpen = false"
    />
    <FtPrompt
      v-if="sponsorBlockPromptOpen"
      autosize
      theme="slim"
      :label="sponsorBlockFullVideoTitle"
      :option-names="[t('Close')]"
      :option-values="[null]"
      :option-icons="[['fas', 'xmark']]"
      @click="sponsorBlockPromptOpen = false"
    />
    <DownloadRemovePrompt
      v-if="pendingSwipeRemoval"
      :download="pendingSwipeRemoval"
      @close="pendingSwipeRemoval = null"
    />
    <WatchVideoDownloadPrompt
      v-if="enableDownloads && showDownloadPrompt"
      :video-id="id"
      :title="title"
      :thumbnail="thumbnail"
      @close="showDownloadPrompt = false"
    />
    <FtVideoSummaryPrompt
      v-if="showSummaryPrompt"
      :video-id="id"
      :title="displayTitle"
      @close="showSummaryPrompt = false"
    />
    <FtVideoSummaryPopover
      v-if="canShowAiSummary && videoCardAiSummaries.includes('hover')"
      :target="card"
      :video-id="id"
    />
  </div>
</template>

<script setup>
import FtAddToPlaylistDropdown from '../FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'
import { getSyncServerDeviceIcon } from '../../helpers/sync-server-sessions'
import '../FtInlineMetadata/FtInlineMetadata.css'
import { getAnimationSpeedMultiplier } from '../../helpers/animationSpeed'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'
import { useThumbnailSwipe } from '../../composables/useThumbnailSwipe'
import { useContextMenuHold } from '../../composables/useContextMenuHold'
import { lightHaptic } from '../../helpers/mobileHaptics'
import { PHONE_LAYOUT_QUERY, usePhoneLayout } from '../../composables/usePhoneLayout'
import FtRetryImage from '../FtRetryImage.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import { ytDlp } from '../../helpers/ytDlp'
import { cardDownloadId, playDownloadedFile, refreshDownloadRecords } from '../../helpers/downloadPlayback'
import { isSubscriptionEntryNew } from '../../helpers/subscription-seen-videos'
import { queueSwipeAction, findSwipeDownload, downloadSwipeAction } from '../../helpers/videoSwipeActions'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { saveThumbnailManually, supportsThumbnailSaving } from '../../helpers/thumbnailSaving'
import { FtIcon } from '@opentubex/icons'
import { computed, defineAsyncComponent, getCurrentInstance, inject, onBeforeUnmount, ref, toRaw, toRef, useTemplateRef, watch } from 'vue'
import WatchVideoDownloadPrompt from '../WatchVideoDownloadPrompt/lazyWatchVideoDownloadPrompt'
import { downloadMenuItem } from '../../helpers/templateDownloads'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import FtChannelAvatarStack from '../FtChannelAvatar/FtChannelAvatarStack.vue'
import FtEmbeddedProgress from '../FtEmbeddedProgress/FtEmbeddedProgress.vue'
import FtActionIconButton from '../FtIconButton/FtActionIconButton.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtDeArrowLogo from '../FtDeArrowLogo/FtDeArrowLogo.vue'
import FtNewContentDot from '../FtNewContentDot/FtNewContentDot.vue'
import FtVerifiedBadge from '../FtVerifiedBadge/FtVerifiedBadge.vue'
import { platformBadgesKey, subscribedBadgesKey } from '../../helpers/subscribedBadges'
import { vSaferHtml } from '../../directives/vSaferHtml.js'
import { isCollaborativeVideoAuthor } from '../../helpers/video-collaborators'

import store from '../../store/index'
import { sharedQuickBookmarkLabels, sharedVideoCardLabels } from '../../helpers/sharedLabels'
import { usesInvidiousInstance } from '../../../apiBackends'

import {
  copyToClipboard,
  ERROR_TOAST_ICON,
  formatDurationAsTimestamp,
  formatViewCount,
  getCachedOembedInfo,
  getOembedInfo,
  getRelativeTimeFromDate,
  getShortThumbnailUrl,
  getVideoThumbnailUrl,
  openExternalLink,
  openInExternalPlayer as openExternalPlayer,
  openInternalPath,
  isUnloadedBackgroundTabClick,
  showToast,
  toDistractionFreeTitle,
  deepCopy,
  debounce
} from '../../helpers/utils.js'
import { share } from '../../platform/share'
import { getPreferredVideoTitle, showsOriginalText } from '../../helpers/original-text.js'
import { requestWithFallback } from '../../helpers/api/fallback.js'
import { getLocalVideoChannels, invidiousGetVideoInformation } from '../../helpers/api/lazyVideoLookups.js'
import { isOnAiSlopList } from '../../helpers/aiSlopList.js'
import { isHistoryEntryWatched } from '../../helpers/history.js'
import { isOriginalTitleOutdated, noteOriginalTitleShown, reportOriginalTitle } from '../../helpers/originalFeedTitles.js'
import { liveReminder, supportsLiveReminders } from '../../helpers/liveReminders'
import { withThumbnail } from '../../helpers/notificationHistory'
import { getUpcomingPremiereTimestamp } from '../../helpers/subscription-entries.js'
import { getVideoBadgeState } from '../../helpers/videoBadge.js'
import { useThumbnailPlayback } from '../../composables/useThumbnailPlayback'
import { isThumbnailPreviewImageUsable } from '../../helpers/thumbnailPreview.js'
import { deArrowThumbnail, getSponsorBlockVideoLabel, loadDeArrowBranding } from '../../helpers/sponsorblock.js'
import { requestWatchPageViewTransition } from '../../helpers/viewTransitions.js'
import { setCollaboratorsLoading } from './collaboratorsLoading.js'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock.js'
import { useWatchDate } from '../../composables/useWatchDate.js'
import { thumbnailSizeSettingKey } from '../../composables/useThumbnailSizeSlider'
import { useListType, useViewType } from '../../composables/useListType'
import { useHideSubscriptionFeedType } from '../../composables/useHideSubscriptionFeedType'
import { getKnownResultChannelThumbnail, useResultChannelAvatar } from '../../composables/useResultChannelAvatar.js'
import { formatDate, formatDateTime } from '../../helpers/dateFormat.js'
import { hasExactPublicationDate } from '../../helpers/feed-metadata.js'
import { getYoutubeVideoShareUrl } from '../../helpers/share'
import { isTileMarkShortcut, tileKeyboardShortcutsKey } from '../../helpers/tileNavigation'
import { keepsBrowserContextMenu } from '../../helpers/browserContextMenu'
import { playInBackgroundKey, useIncognitoTab, watchNavigationKey } from '../../tabs/TabContext'
import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'
import { withTimeoutFallback } from '../../../sharedUtils.js'

const DownloadRemovePrompt = defineAsyncComponent(() => import('../DownloadRemovePrompt/DownloadRemovePrompt.vue'))
const FtCollaboratorsPrompt = defineAsyncComponent(() => import('../FtCollaboratorsPrompt/FtCollaboratorsPrompt.vue'))
const FtVideoSummaryPopover = defineAsyncComponent(() => import('../FtVideoSummaryPopover/FtVideoSummaryPopover.vue'))
const FtVideoSummaryPrompt = defineAsyncComponent(() => import('../FtVideoSummaryPrompt/FtVideoSummaryPrompt.vue'))

// Sidebar rows have fixed thumbnail widths; lists and grids provide theirs.
const SIDEBAR_THUMBNAIL_SIZES = { recommendation: '163px', watchPlaylistItem: '134px' }

const props = defineProps({
  data: {
    type: Object,
    required: true
  },
  playlistId: {
    type: String,
    default: null
  },
  playlistType: {
    type: String,
    default: null
  },
  playlistSortOrder: {
    type: String,
    default: ''
  },
  playlistItemId: {
    type: String,
    default: null
  },
  downloadId: {
    type: String,
    default: ''
  },
  playlistIndex: {
    type: Number,
    default: null
  },
  thumbnailIndex: {
    type: Number,
    default: null
  },
  playlistReverse: {
    type: Boolean,
    default: false
  },
  playlistShuffle: {
    type: Boolean,
    default: false
  },
  playlistLoop: {
    type: Boolean,
    default: false
  },
  forceListType: {
    type: String,
    default: null
  },
  appearance: {
    type: String,
    required: true
  },
  showVideoWithLastViewedPlaylist: {
    type: Boolean,
    default: false
  },
  showWatchedStyleInHistory: {
    type: Boolean,
    default: false,
  },
  alwaysShowAddToPlaylistButton: {
    type: Boolean,
    default: false,
  },
  quickBookmarkButtonEnabled: {
    type: Boolean,
    default: true,
  },
  // The row reorders through its own menu, so the thumbnail keeps only removal.
  playlistRowMenu: {
    type: Boolean,
    default: false,
  },
  canMoveVideoUp: {
    type: Boolean,
    default: false,
  },
  canMoveVideoDown: {
    type: Boolean,
    default: false,
  },
  canRemoveFromPlaylist: {
    type: Boolean,
    default: false,
  },
  showGrabBar: {
    type: Boolean,
    default: false,
  },
  grabBarEnabled: {
    type: Boolean,
    default: false,
  },
  // Actions of the list that holds the video, such as the queue, which lead its menu.
  rowMenuItems: {
    type: Array,
    default: () => [],
  },
  // Lists that remove hidden videos, such as search results and recommendations, offer to hide this one.
  canHideVideo: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits([
  'display-title-change',
  'move-video-down',
  'move-video-to-the-bottom',
  'move-video-to-the-top',
  'move-video-up',
  'open-video',
  'pause-player',
  'remove-from-playlist'
])

const { locale, t } = useI18n()
const cardLabels = sharedVideoCardLabels
const route = useRoute()
const router = useRouter()
const dateFormat = computed(() => store.getters.getDateFormat)

/** @type {import('vue').ComputedRef<boolean>} */
const showExactPublishDates = computed(() => store.getters.getShowExactPublishDates)
const timeFormat = computed(() => store.getters.getTimeFormat)

const subscriptionHiddenVideoCount = computed(() => (
  Number.isInteger(props.data.subscriptionHiddenVideoCount)
    ? props.data.subscriptionHiddenVideoCount
    : 0
))

const id = ref('')
const title = ref('')
const channelName = ref(null)
const channelId = ref(null)
const channelCollaborators = ref([])
const uploadedTime = ref('')
const uploadedTimeIsRelative = ref(false)
const relativeTimeNow = useRelativeTimeClock()
let relativeTimeDataLoadedAt = Date.now()
let relativeTimeClockAtLoad = relativeTimeNow.value
const lengthSeconds = ref(0)
const duration = computed(() => formatDurationAsTimestamp(lengthSeconds.value))
const published = ref(undefined)
const displayedUploadedTime = computed(() => {
  if (uploadedTimeIsRelative.value && published.value) {
    const clockNow = relativeTimeNow.value
    if (clockNow === relativeTimeClockAtLoad && uploadedTime.value !== '') {
      return uploadedTime.value
    }
    // Follow later shared clock ticks, including backward clock corrections.
    const now = clockNow === relativeTimeClockAtLoad
      ? relativeTimeDataLoadedAt
      : clockNow

    return getRelativeTimeFromDate(published.value, false, true, now)
  }

  return uploadedTime.value
})
const isLive = ref(false)
const isPremiere = ref(false)
/** Channels on the AiSList warnlist are labelled instead of being hidden */
const isAiSlopWarned = computed(() => isOnAiSlopList(store.getters.getAiSlopWarnedChannels, props.data))
const isUpcoming = ref(false)
const isStation = ref(false)
const showDownloadPrompt = ref(false)
const showSummaryPrompt = ref(false)
const card = useTemplateRef('card')

const videoCardAiSummaries = computed(() => store.getters.getVideoCardAiSummaries)

// Only the local API returns YouTube's summaries. Invidious users never contact YouTube directly.
const canShowAiSummary = computed(() => process.env.SUPPORTS_LOCAL_API &&
  backendPreference.value === 'local' &&
  !isUpcoming.value && !isLive.value && !isStation.value)
const pendingSwipeRemoval = ref(null)
const enableDownloads = computed(() => store.getters.getEnableDownloads)

const localDownloadId = computed(() => supportsYtDlp && enableDownloads.value
  ? store.getters.getLocalPlaybackDownloadIds.get(id.value)
  : undefined)

const cardDownload = computed(() => props.downloadId
  ? cardDownloadId(store.getters.getYtDlpDownloads, id.value, props.downloadId, localDownloadId.value)
  : (localDownloadId.value !== undefined ? String(localDownloadId.value) : props.downloadId))
// iOS plays downloads natively from the card click instead of on the watch page.
const linkDownloadId = computed(() => process.env.IS_IOS ? props.downloadId : cardDownload.value)

watch(enableDownloads, (enabled) => {
  if (!enabled) showDownloadPrompt.value = false
})
const hideViews = ref(false)
const hoverPlayback = useThumbnailPlayback()
const thumbnailPreviewActive = ref(false)
const thumbnailPreviewLoaded = ref(false)
const THUMBNAIL_PREVIEW_DELAY = 250
let thumbnailPreviewLoader = null
let thumbnailPreviewLoaderUrl = null
let thumbnailPreviewTimer = null
const deArrowTogglePinned = ref(false)
const showCollaboratorsPrompt = ref(false)
const isFetchingCollaborators = ref(false)
const sponsorBlockFullVideoCategory = ref(null)
const liveReminderActive = ref(false)
const liveReminderLoading = ref(false)
let liveReminderLoadGeneration = 0
let removeLiveReminderUpdatedListener = null

const historyEntry = computed(() => store.getters.getHistoryCacheById[id.value])

const historyEntryExists = computed(() => historyEntry.value !== undefined)

const isWatched = computed(() => isHistoryEntryWatched(historyEntry.value))

const watchDateText = useWatchDate(() => isWatched.value ? historyEntry.value : null)

const premiereTimestamp = computed(() => getUpcomingPremiereTimestamp(props.data))
const premiereNow = ref(Date.now())
const MAX_TIMEOUT_DELAY = 2_147_483_647
const LIVE_REMINDER_TITLE_TIMEOUT_MS = 5000
let premiereStartTimer = null

const canToggleLiveReminder = computed(() => (
  supportsLiveReminders &&
  store.getters.getNotificationMode !== 'off' &&
  premiereTimestamp.value != null &&
  premiereTimestamp.value > premiereNow.value
))

// A scheduled premiere can only be watched once its start time has passed,
// even if a cached entry still carries a stale upcoming flag.
const upcoming = computed(() => premiereTimestamp.value != null
  ? premiereTimestamp.value > premiereNow.value
  : isUpcoming.value)

const canMarkAsWatched = computed(() => !isLive.value && !upcoming.value)

function clearPremiereStartTimer() {
  if (premiereStartTimer != null) {
    clearTimeout(premiereStartTimer)
    premiereStartTimer = null
  }
}

function schedulePremiereStartInvalidation() {
  clearPremiereStartTimer()

  const timestamp = premiereTimestamp.value
  const now = Date.now()
  premiereNow.value = now
  if (timestamp == null || timestamp <= now) {
    return
  }

  premiereStartTimer = setTimeout(() => {
    premiereStartTimer = null
    schedulePremiereStartInvalidation()
  }, Math.min(timestamp - now + 1, MAX_TIMEOUT_DELAY))
}

// Like FtListFeedItem, a saved position within the last 2 seconds already counts as the end
const canMarkAsFullySeen = computed(() => canMarkAsWatched.value &&
  Number.isFinite(lengthSeconds.value) && lengthSeconds.value > 0 &&
  !(isWatched.value && historyEntry.value.watchProgress >= lengthSeconds.value - 2))

const watchProgress = computed(() => {
  if (!historyEntryExists.value || !watchedProgressSavingEnabled.value) {
    return 0
  }

  return historyEntry.value.watchProgress
})

const listType = useListType()

const effectiveListTypeIsList = computed(() => {
  return (listType.value === 'list' || props.forceListType === 'list') &&
    props.forceListType !== 'grid'
})

const thumbnailSizeSetting = inject(thumbnailSizeSettingKey, 'thumbnailSize')
const viewType = useViewType(thumbnailSizeSetting)
const tileKeyboardShortcuts = inject(tileKeyboardShortcutsKey, false)
const playInBackground = inject(playInBackgroundKey, null)
// Videos listed on a Watch page would replace the video that the page plays.
const listedOnWatchPage = inject(watchNavigationKey, null) !== null
const showSubscribedBadge = inject(subscribedBadgesKey, false)
const showPlatformBadge = inject(platformBadgesKey, false)
// Any subscribed channel of a collaboration marks its byline.
const channelSubscribed = computed(() => {
  if (!showSubscribedBadge) return false
  /** @type {Set<string>} */
  const subscribedChannelIds = store.getters.getActiveSubscribedChannelIdSet
  return (channelId.value !== null && subscribedChannelIds.has(channelId.value)) ||
    channelCollaborators.value.some(channel => subscribedChannelIds.has(channel.id))
})
// Full width grid cards form a single column, so moving them goes up and down.
const verticalMoveControls = computed(() => {
  return effectiveListTypeIsList.value ||
    viewType.value === 'fullWidth'
})

/** @type {import('vue').ComputedRef<'' | 'start' | 'middle' | 'end' | 'hidden' | 'blur'>} */
const thumbnailPreference = computed(() => store.getters.getThumbnailPreference)

/** @type {import('vue').ComputedRef<boolean>} */
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)

const thumbnailPreviewUrl = computed(() => {
  if (
    store.getters.getThumbnailPreviewMode === 'off' ||
    thumbnailPreference.value === 'hidden' ||
    props.appearance === 'youtubeShort'
  ) {
    return null
  }

  return typeof props.data.thumbnailPreviewUrl === 'string'
    ? props.data.thumbnailPreviewUrl
    : null
})

function clearThumbnailPreviewTimer() {
  if (thumbnailPreviewTimer !== null) {
    clearTimeout(thumbnailPreviewTimer)
    thumbnailPreviewTimer = null
  }
}

function startThumbnailPreview(event) {
  if (!isLive.value && !isUpcoming.value && hoverPlayback.start(event, props.data, {
    fallback: startAnimatedThumbnail,
    isShort: props.appearance === 'youtubeShort' || props.data.isShort
  })) return
  startAnimatedThumbnail()
}

function startAnimatedThumbnail() {
  clearThumbnailPreviewTimer()

  const previewUrl = thumbnailPreviewUrl.value
  if (!previewUrl) {
    return
  }

  if (thumbnailPreviewLoaderUrl !== previewUrl) {
    const loader = new Image()
    thumbnailPreviewLoader = loader
    thumbnailPreviewLoaderUrl = previewUrl
    thumbnailPreviewLoaded.value = false

    loader.onload = () => {
      if (
        thumbnailPreviewLoader === loader &&
        thumbnailPreviewUrl.value === previewUrl
      ) {
        if (isThumbnailPreviewImageUsable(loader)) {
          thumbnailPreviewLoaded.value = true
        } else {
          resetThumbnailPreview()
        }
      }
    }
    loader.onerror = () => {
      if (thumbnailPreviewLoader === loader) {
        thumbnailPreviewLoader = null
        thumbnailPreviewLoaderUrl = null
        thumbnailPreviewLoaded.value = false
      }
    }
    loader.src = previewUrl
  }

  thumbnailPreviewTimer = setTimeout(() => {
    thumbnailPreviewTimer = null
    if (thumbnailPreviewUrl.value === previewUrl) {
      thumbnailPreviewActive.value = true
    }
  }, THUMBNAIL_PREVIEW_DELAY)
}

function stopThumbnailPreview() {
  clearThumbnailPreviewTimer()
  thumbnailPreviewActive.value = false
}

/**
 * Keeps the preview running while the pointer moves between the thumbnail and
 * the SponsorBlock label on top of it, which links to the same video.
 * @param {PointerEvent} event
 */
function stopThumbnailPreviewOnLeave(event) {
  const target = event.relatedTarget instanceof Element
    ? event.relatedTarget.closest('.thumbnailLink, .sponsorBlockVideoLabel')
    : null
  if (target !== null && target !== event.currentTarget && target.parentElement === event.currentTarget.parentElement) {
    return
  }
  hoverPlayback.stop()
  stopThumbnailPreview()
}

function resetThumbnailPreview() {
  stopThumbnailPreview()
  if (thumbnailPreviewLoader !== null) {
    thumbnailPreviewLoader.onload = null
    thumbnailPreviewLoader.onerror = null
  }
  thumbnailPreviewLoader = null
  thumbnailPreviewLoaderUrl = null
  thumbnailPreviewLoaded.value = false
}

watch(thumbnailPreviewUrl, resetThumbnailPreview)

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => store.getters.getCurrentInvidiousInstanceUrl)

const showChannelAvatar = computed(() => (
  !store.getters.getHideChannelAvatars &&
  ['result', 'youtubeShort', 'communityPost'].includes(props.appearance) &&
  channelName.value !== null
))

const { channelThumbnails } = useResultChannelAvatar(
  toRef(props, 'data'),
  channelId,
  showChannelAvatar
)

/** The avatar the video's tab shows until its Watch page loads it */
function getTabAvatar() {
  return channelThumbnails.value[0] ?? getKnownResultChannelThumbnail(props.data, channelId.value)
}

const showPlaylists = computed(() => !store.getters.getHidePlaylists)
// One-tap removal takes the place of Add to Playlist, which moves to the row menu,
// so the thumbnail shortcuts keep fitting (#2342).
const showQuickRemoveButton = computed(() => props.playlistRowMenu && inUserPlaylist.value && props.canRemoveFromPlaylist)
const useSponsorBlock = computed(() => store.getters.getUseSponsorBlock)

const sponsorBlockFullVideoIcon = computed(() => {
  switch (sponsorBlockFullVideoCategory.value) {
    case 'exclusive_access':
      return ['fas', 'ticket']
    case 'selfpromo':
      return ['fas', 'bullhorn']
    default:
      return ['fas', 'rectangle-ad']
  }
})

const sponsorBlockFullVideoLabel = computed(() => {
  switch (sponsorBlockFullVideoCategory.value) {
    case 'exclusive_access':
      return t('Video.Sponsor Block category.exclusive access')
    case 'selfpromo':
      return t('Video.Sponsor Block category.self-promotion')
    default:
      return t('Video.Sponsor Block category.sponsor')
  }
})

const sponsorBlockFullVideoTitle = computed(() => t('Video.Player.SponsorBlock.FullVideoLabel', {
  segmentCategory: sponsorBlockFullVideoLabel.value
}))

const sponsorBlockLabelOpensPrompt = computed(() => props.appearance === 'watchPlaylistItem')
const sponsorBlockPromptOpen = ref(false)

const extraThumbnailAction = computed(() => store.getters.getExtraThumbnailAction)

const extraThumbnailActionButton = computed(() => {
  switch (extraThumbnailAction.value) {
    case 'history':
      if (!canMarkAsWatched.value) {
        return null
      }
      return {
        title: isWatched.value
          ? t('Video.Unmark As Watched')
          : t('Video.Mark As Watched'),
        icon: isWatched.value ? ['fas', 'eye-slash'] : ['fas', 'eye']
      }
    case 'markAsFullySeen':
      return canMarkAsFullySeen.value
        ? {
            title: t('Video.Mark As Fully Watched'),
            icon: ['fas', 'flag-checkered']
          }
        : null
    case 'playNext':
    case 'addToQueue': {
      const action = queueSwipeAction(extraThumbnailAction.value, [{ ...props.data, videoId: id.value }], store.getters.getWatchQueue, {
        t, commit: store.commit, add: addToWatchQueue,
      })
      return { title: action.label, icon: action.icon, run: action.run }
    }
    case 'openBackgroundTab':
      return process.env.IS_ELECTRON && store.getters.getTabsEnabled
        ? {
            title: t('Context Menu.Open in a Background Tab'),
            icon: ['fas', 'clone']
          }
        : null
    case 'markAsSeen':
      if (showMarkAsSeen.value) {
        return { title: t('Subscriptions.Mark As Seen'), icon: ['fas', 'check'] }
      }
      return isEntrySeenInSubscriptionFeed.value
        ? { title: t('Subscriptions.Mark As Unseen'), icon: ['fas', 'eye-slash'], run: () => handleOptionsClick('markAsUnseen') }
        : null
    case 'copyYoutube':
      return {
        title: t('Video.Copy YouTube Link'),
        icon: ['fas', 'link']
      }
    case 'openYoutube':
      return {
        title: t('Video.Open in YouTube'),
        icon: ['fab', 'youtube']
      }
    case 'download':
      return supportsYtDlp && enableDownloads.value
        ? {
            title: t('Downloads.Download'),
            icon: ['fas', 'download']
          }
        : null
    default:
      return null
  }
})

const inHistory = computed(() => {
  // When in the history page, showing relative dates isn't very useful.
  // We want to show the exact date instead
  return route.name === 'history'
})

const inSubscriptions = computed(() => route.name === 'subscriptions' || route.name === 'default')

const inUserPlaylist = computed(() => playlistTypeFinal.value === 'user' || selectedUserPlaylist.value != null)

/** @type {import('vue').ComputedRef<any>} */
const selectedUserPlaylist = computed(() => {
  if (playlistIdFinal.value == null || playlistIdFinal.value === '') { return null }

  return store.getters.getPlaylist(playlistIdFinal.value)
})

const progressPercentage = computed(() => {
  if (typeof lengthSeconds.value !== 'number' || lengthSeconds.value === 0) {
    return 0
  }

  const percentage = (Math.ceil(watchProgress.value) / lengthSeconds.value) * 100
  return Math.min(percentage, 100)
})

// Matches --shape-corner-medium on .thumbnailLink.
const thumbnailProgressRadius = computed(() => 12 * store.getters.getUiRoundness / 100)

const playlistSharable = computed(() => {
  // `playlistId` can be undefined
  // User playlist ID should not be shared
  return playlistIdFinal.value && playlistIdFinal.value.length > 0 && !inUserPlaylist.value
})

/** @type {import('vue').ComputedRef<boolean>} */
const showInvidiousShareOptions = computed(() => usesInvidiousInstance(backendPreference.value, store.getters.getBackendFallback))

const { hideSubscriptionFeedType, hideSubscriptionFeedTypeOption } = useHideSubscriptionFeedType(() => channelId.value)

// Only the mobile mini bar can dock an audio-only player. iOS plays most
// downloads natively, so their Watch page would stream them instead.
const canPlayInBackground = computed(() => process.env.IS_CAPACITOR && playInBackground !== null &&
  !listedOnWatchPage && !upcoming.value && props.data.isShort !== true &&
  !(process.env.IS_IOS && localDownloadId.value !== undefined && !linkDownloadId.value))

const videoMenuOptions = computed(() => {
  const options = [
    ...(store.getters.getTabsEnabled
      ? [{
          label: t('Context Menu.Open in a New Tab'),
          value: 'openNewTab',
          icon: ['fas', 'arrow-up-right-from-square']
        }]
      : []),
    ...(process.env.IS_ELECTRON
      ? [{
          label: t('Context Menu.Open in a New Window'),
          value: 'openNewWindow',
          icon: ['fas', 'up-right-from-square']
        }]
      : []),
    ...(store.getters.getIncognitoTabsEnabled
      ? [{
          label: t('Context Menu.Open in an Incognito Tab'),
          value: 'openIncognitoTab',
          icon: ['fas', 'user-secret']
        }]
      : []),
    ...(process.env.IS_ELECTRON && externalPlayer.value !== ''
      ? [{
          label: t('Video.External Player.OpenInTemplate', { externalPlayer: externalPlayer.value }),
          value: 'openExternalPlayer',
          icon: ['fas', 'external-player']
        }]
      : []),
    { type: 'divider' },
    ...(canPlayInBackground.value
      ? [{
          label: t('Video.Play in Background'),
          value: 'playInBackground',
          icon: ['fas', 'headphones']
        }]
      : []),
    // The TV layout's remote reaches only the item, not its DeArrow button.
    ...(store.getters.getTvLayout && (deArrowChangedContent.value || deArrowTogglePinned.value)
      ? [{
          label: deArrowToggleTitle.value,
          value: 'toggleDeArrow',
          icon: ['fas', deArrowTogglePinned.value ? 'eye-slash' : 'eye']
        }]
      : []),
    {
      label: t('Video.Play Next'),
      value: 'playNext',
      icon: ['fas', 'play-next']
    },
    {
      label: t('Video.Add to Queue'),
      value: 'addToQueue',
      icon: ['fas', 'add-to-queue']
    },
    {
      type: 'divider'
    },
    ...showMarkAsSeen.value
      ? [{
          label: t('Subscriptions.Mark As Seen'),
          value: 'markAsSeen',
          icon: ['fas', 'check']
        }]
      : [],
    ...isEntrySeenInSubscriptionFeed.value
      ? [{
          label: t('Subscriptions.Mark As Unseen'),
          value: 'markAsUnseen',
          icon: ['fas', 'eye-slash']
        }]
      : [],
    ...canMarkAsWatched.value
      ? [{
          label: isWatched.value
            ? t('Video.Unmark As Watched')
            : t('Video.Mark As Watched'),
          value: 'history',
          icon: isWatched.value ? ['fas', 'eye-slash'] : ['fas', 'eye']
        }]
      : [],
    ...canMarkAsFullySeen.value
      ? [{
          label: t('Video.Mark As Fully Watched'),
          value: 'markAsFullySeen',
          icon: ['fas', 'flag-checkered']
        }]
      : [],
    ...historyEntryExists.value
      ? [{
          label: t('Video.Remove From History'),
          value: 'removeHistory',
          icon: ['fas', 'trash']
        }]
      : [],
    ...(supportsYtDlp && enableDownloads.value && !isUpcoming.value
      ? [{
          label: t('Downloads.Download'),
          value: 'download',
          icon: ['fas', 'download']
        }]
      : []),
    ...(supportsThumbnailSaving && store.getters.getEnableThumbnailSaving
      ? [{
          label: t('Video.Save Thumbnail'),
          value: 'saveThumbnail',
          icon: ['fas', 'file-image']
        }]
      : []),
    ...(canShowAiSummary.value && videoCardAiSummaries.value.includes('menu')
      ? [{
          label: t('Video.Show AI Summary'),
          value: 'showAiSummary',
          icon: ['fas', 'robot']
        }]
      : [])
  ]
  if (hideSubscriptionFeedTypeOption.value) {
    options.push(hideSubscriptionFeedTypeOption.value)
  }
  if (inUserPlaylist.value) {
    if (props.canMoveVideoUp || props.canMoveVideoDown) {
      options.push({ type: 'divider' })
    }
    if (props.canMoveVideoUp) {
      options.push({
        label: t('User Playlists.Move Video to the Top'),
        value: 'moveVideoTop',
        icon: ['fas', 'arrow-up']
      })
    }
    if (props.canMoveVideoDown) {
      options.push({
        label: t('User Playlists.Move Video to the Bottom'),
        value: 'moveVideoBottom',
        icon: ['fas', 'arrow-down']
      })
    }
  }
  options.push(
    {
      type: 'divider'
    },
    {
      label: t('Context Menu.Copy YouTube Link'),
      value: 'copyYoutube',
      icon: ['fab', 'youtube']
    },
    ...playlistSharable.value
      ? [{
          label: t('Context Menu.Copy {service} link without playlist', { service: 'YouTube' }),
          value: 'copyYoutubeWithoutPlaylist',
          icon: ['fab', 'youtube']
        }]
      : [],
    {
      label: t('Video.Open in YouTube'),
      value: 'openYoutube',
      icon: ['fab', 'youtube']
    },
    ...showInvidiousShareOptions.value
      ? [
          {
            type: 'divider'
          },
          {
            label: t('Context Menu.Copy Invidious Link'),
            value: 'copyVideoInvidious',
            icon: ['fas', 'link']
          },
          ...playlistSharable.value
            ? [{
                label: t('Context Menu.Copy {service} link without playlist', { service: 'Invidious' }),
                value: 'copyInvidiousWithoutPlaylist',
                icon: ['fas', 'link']
              }]
            : [],
          {
            label: t('Video.Open in Invidious'),
            value: 'openInvidious',
            icon: ['fas', 'up-right-from-square']
          }
        ]
      : [],
  )
  if (channelId.value !== null) {
    options.push(
      {
        type: 'divider'
      },
      {
        label: t('Video.Open Channel in YouTube'),
        value: 'openYoutubeChannel',
        icon: ['fab', 'youtube']
      },
      ...showInvidiousShareOptions.value
        ? [
            {
              type: 'divider'
            },
            {
              label: t('Video.Open Channel in Invidious'),
              value: 'openInvidiousChannel',
              icon: ['fas', 'up-right-from-square']
            }
          ]
        : [],
    )
  }

  const hideOptions = []
  if (props.canHideVideo && id.value) {
    hideOptions.push(store.getters.getVideosHiddenIds.has(id.value)
      ? {
          label: t('Video.Unhide Video'),
          value: 'unhideVideo',
          icon: ['fas', 'eye']
        }
      : {
          label: t('Video.Hide Video'),
          value: 'hideVideo',
          icon: ['fas', 'eye-slash']
        })
  }

  if (channelId.value !== null && !inSubscriptions.value) {
    const channelShouldBeHidden = store.getters.getChannelsHiddenNames.has(channelId.value)

    hideOptions.push(
      channelShouldBeHidden
        ? {
            label: t('Video.Unhide Channel'),
            value: 'unhideChannel',
            icon: ['fas', 'user-check']
          }
        : {
            label: t('Video.Hide Channel'),
            value: 'hideChannel',
            icon: ['fas', 'user-lock']
          }
    )
  }

  if (hideOptions.length > 0) {
    options.push({ type: 'divider' }, ...hideOptions)
  }

  const normalizedOptions = []
  for (const option of options) {
    if (
      option.type === 'divider' &&
      (normalizedOptions.length === 0 || normalizedOptions.at(-1).type === 'divider')
    ) {
      continue
    }
    normalizedOptions.push(option)
  }
  if (normalizedOptions.at(-1)?.type === 'divider') {
    normalizedOptions.pop()
  }
  return normalizedOptions
})

/** Callers check that the card still shows the video before scheduling the payload. */
async function getLiveReminderPayload() {
  const videoId = id.value
  let videoTitle = title.value
  // The original title may still be loading, or have failed to load, for the shown title.
  // Requests wait out network outages, so fall back to the shown title instead of
  // holding the reminder back. Close to the start, a lookup could outlast the
  // premiere, and a reminder for a past start cannot be scheduled.
  if (store.getters.getAvoidTranslation === 'entire_app' &&
    premiereTimestamp.value - Date.now() > LIVE_REMINDER_TITLE_TIMEOUT_MS) {
    videoTitle = await withTimeoutFallback(getPreferredVideoTitle(videoId, props.data.title), LIVE_REMINDER_TITLE_TIMEOUT_MS, null) ?? videoTitle
  }
  return {
    videoId,
    // Read after the lookup, so a premiere time that changed meanwhile is scheduled.
    startTimestamp: premiereTimestamp.value,
    notificationTitle: t('Video.Scheduled video starting'),
    notificationBody: t('Video.Live notification body', { videoTitle }),
    ...withThumbnail(id.value)
  }
}

async function syncLiveReminder() {
  const generation = ++liveReminderLoadGeneration
  const videoId = id.value
  const startTimestamp = premiereTimestamp.value

  if (!canToggleLiveReminder.value) {
    liveReminderActive.value = false
    return
  }

  try {
    const reminder = await liveReminder.get(videoId)
    if (
      generation !== liveReminderLoadGeneration ||
      videoId !== id.value ||
      startTimestamp !== premiereTimestamp.value
    ) {
      return
    }

    if (reminder && reminder.startTimestamp !== startTimestamp) {
      const payload = await getLiveReminderPayload()
      // A toggle or newer sync during the title lookup takes over.
      if (
        generation !== liveReminderLoadGeneration ||
        videoId !== id.value ||
        payload.startTimestamp !== startTimestamp
      ) return
      liveReminderActive.value = await liveReminder.schedule(payload)
    } else {
      liveReminderActive.value = reminder !== null
    }
  } catch (error) {
    console.error('Failed to load live stream reminder', error)
  }
}

async function toggleLiveReminder() {
  if (liveReminderLoading.value || !canToggleLiveReminder.value) return

  const videoId = id.value
  // Invalidates a pending sync, so it cannot reschedule a canceled reminder.
  liveReminderLoadGeneration++
  liveReminderLoading.value = true
  try {
    if (liveReminderActive.value) {
      await liveReminder.cancel(videoId)
      if (videoId !== id.value) return
      liveReminderActive.value = false
      showToast({
        message: t('Video.Notification cancelled'),
        image: toastThumbnail.value,
        icon: ['fas', 'calendar-days']
      })
    } else {
      const payload = await getLiveReminderPayload()
      if (videoId !== id.value) return
      const scheduled = await liveReminder.schedule(payload)
      if (videoId !== id.value) return
      liveReminderActive.value = scheduled
      showToast({
        message: scheduled
          ? t('Video.Notification enabled')
          : t('Video.Notification unavailable'),
        image: toastThumbnail.value,
        icon: scheduled ? ['fas', 'calendar-days'] : ['fas', 'circle-exclamation']
      })
    }
  } catch (error) {
    console.error('Failed to update live stream reminder', error)
    if (videoId === id.value) {
      showToast({
        message: t('Video.Notification unavailable'),
        image: toastThumbnail.value,
        icon: ['fas', 'circle-exclamation']
      })
    }
  } finally {
    // The flag belongs to the card, which may show another video by now. The
    // guard above keeps toggles from overlapping, so no newer toggle is running.
    liveReminderLoading.value = false
  }
}

function getYoutubeChannelUrl() {
  return `https://youtube.com/channel/${channelId.value}`
}

function getInvidiousUrl() {
  const videoUrl = `${currentInvidiousInstanceUrl.value}/watch?v=${id.value}`
  // `playlistId` can be undefined
  if (playlistSharable.value) {
    // `index` seems can be ignored
    return videoUrl + `&list=${playlistIdFinal.value}`
  }
  return videoUrl
}

function getInvidiousChannelUrl() {
  return `${currentInvidiousInstanceUrl.value}/channel/${channelId.value}`
}

const quickActionShortLabels = computed(() => ({
  openNewTab: t('New Tab'),
  openNewWindow: t('New Window'),
  playNext: t('Video.Play Next'),
  addToQueue: t('Video.Queue')
}))

const videoContextMenuItems = computed(() => {
  const items = videoMenuOptions.value.map(option => {
    if (option.type === 'divider') return { type: 'separator' }
    if (option.value === 'download') {
      return downloadMenuItem({
        label: option.label,
        actionId: option.value,
        target: () => ({ videoId: id.value, title: title.value, thumbnail: thumbnail.value }),
        customize: () => handleOptionsClick(option.value),
        t,
        locale
      })
    }
    return {
      label: option.label,
      actionId: option.value,
      quickAction: option.value in quickActionShortLabels.value,
      shortLabel: quickActionShortLabels.value[option.value],
      icon: option.icon,
      enabled: !option.disabled,
      run: () => handleOptionsClick(option.value)
    }
  })
  const copyItems = items.filter(item => item.actionId?.startsWith('copy'))
  const openItems = items.filter(item => ['openYoutube', 'openInvidious', 'openYoutubeChannel', 'openInvidiousChannel'].includes(item.actionId))
  const rows = [
    ...props.rowMenuItems,
    ...(props.rowMenuItems.length ? [{ type: 'separator' }] : []),
    ...items.filter(item => !copyItems.includes(item) && !openItems.includes(item))
  ]
  if (copyItems.length || openItems.length) rows.push({ type: 'separator' })
  if (copyItems.length) {
    rows.push(copyItems.length === 1
      ? copyItems[0]
      : {
          label: t('Share.Copy Link'),
          icon: ['fas', 'link'],
          enabled: true,
          submenu: copyItems
        })
  }
  if (openItems.length) {
    rows.push(openItems.length === 1
      ? openItems[0]
      : {
          label: t('Share.Open Link'),
          icon: ['fas', 'up-right-from-square'],
          enabled: true,
          submenu: openItems
        })
  }
  if (store.getters.getSyncServerEnabled && store.getters.getSyncServerLiveSupported) {
    const devices = store.getters.getSyncServerDevices
    rows.push({
      label: t('Settings.Sync Settings.Open On Device'),
      icon: ['fas', 'devices'],
      enabled: devices.length > 0,
      submenu: devices.map(device => ({
        label: device.name,
        icon: getSyncServerDeviceIcon(device.platform),
        enabled: true,
        run: () => sendToDevice(device.id),
      })),
    })
  }
  if (process.env.IS_CAPACITOR) {
    rows.push({
      label: t('Share.Share Link'),
      actionId: 'share',
      icon: ['fas', 'share-nodes'],
      enabled: true,
      run: () => share.shareLink(getYoutubeVideoShareUrl(id.value, playlistSharable.value ? playlistIdFinal.value : ''))
    })
  }
  return rows
})

async function sendToDevice(recipient) {
  try {
    await store.dispatch('sendSyncServerVideo', { recipient, videoId: id.value, title: title.value })
    showToast({ message: t('Settings.Sync Settings.Video Sent'), icon: ['fas', 'devices'] })
  } catch (error) {
    showToast({ message: error.message, icon: ['fas', 'circle-exclamation'] })
  }
}

const phoneLayout = usePhoneLayout()
const useMobileThumbnailActions = computed(() => process.env.IS_CAPACITOR || phoneLayout.value)
const mobilePlaylistPickerOpen = ref(false)
const mobileThumbnailActions = computed(() => {
  const actions = []
  // Unless "Open in a New Tab" opens tabs in the background already
  if (process.env.IS_NATIVE && !store.getters.getOpenNewTabsInBackground && store.getters.getTabsEnabled) {
    actions.push({
      label: t('Context Menu.Open in a Background Tab'),
      shortLabel: t('Context Menu.Background Tab'),
      icon: ['fas', 'clone'],
      run: () => handleOptionsClick('openBackgroundTab')
    })
  }
  if (showPlaylists.value) {
    actions.push({
      label: t('User Playlists.Add to Playlist'),
      shortLabel: t('User Playlists.Save'),
      actionId: 'addToPlaylist',
      icon: isInAnyPlaylist.value ? ['fac', 'playlist-check'] : ['fac', 'playlist-add'],
      run: () => { mobilePlaylistPickerOpen.value = true }
    })
  }
  if (isQuickBookmarkEnabled.value && props.quickBookmarkButtonEnabled) {
    actions.push({
      label: quickBookmarkIconText.value,
      shortLabel: quickBookmarkPlaylist.value.playlistName,
      actionId: 'quickBookmark',
      icon: quickBookmarkIcon.value,
      pressed: isInQuickBookmarkPlaylist.value,
      // A held remote button then saves to the quick bookmark playlist with one more press.
      televisionFocus: true,
      run: toggleQuickBookmarked
    })
  }
  if (inUserPlaylist.value && props.canMoveVideoUp) {
    actions.push({
      label: t('User Playlists.Move Video Up'),
      shortLabel: t('User Playlists.Move Up'),
      icon: verticalMoveControls.value ? ['fas', 'arrow-up'] : ['fas', 'arrow-left'],
      run: moveVideoUp
    })
  }
  if (inUserPlaylist.value && props.canMoveVideoDown) {
    actions.push({
      label: t('User Playlists.Move Video Down'),
      shortLabel: t('User Playlists.Move Down'),
      icon: verticalMoveControls.value ? ['fas', 'arrow-down'] : ['fas', 'arrow-right'],
      run: moveVideoDown
    })
  }
  if (inUserPlaylist.value && props.canRemoveFromPlaylist) {
    actions.push({ label: t('User Playlists.Remove from Playlist'), shortLabel: t('User Playlists.Remove'), actionId: 'removeFromPlaylist', icon: ['fas', 'trash'], run: removeFromPlaylist })
  }
  if (canToggleLiveReminder.value) {
    actions.push({
      label: liveReminderActive.value ? t('Video.Notification on') : t('Video.Notify me'),
      icon: ['fas', 'calendar-days'],
      pressed: liveReminderActive.value,
      enabled: !liveReminderLoading.value,
      run: toggleLiveReminder
    })
  }
  return actions
})

const openMobileContextActions = inject('openMobileContextActions')
// The bottom sheet leads with the thumbnail actions, so it leaves out list
// actions that repeat them, such as moving a video in a user playlist.
const sheetVideoContextMenuItems = computed(() => {
  const thumbnailLabels = new Set(mobileThumbnailActions.value.map(action => action.label))
  return videoContextMenuItems.value.filter(item => !props.rowMenuItems.includes(item) || !thumbnailLabels.has(item.label))
})

const { startMenuHold, moveMenuHold, cancelMenuHold, handleMenuHoldDragStart, suppressMenuHoldClick } = useContextMenuHold(openVideoContextMenu)

function getThumbnailSwipeAction(direction) {
  let actionId = direction === 'left'
    ? store.getters.getThumbnailLeftSwipeAction
    : store.getters.getThumbnailRightSwipeAction
  if (actionId === 'disabled') return null
  if (actionId === 'markAsFullySeen' && canMarkAsWatched.value && isWatched.value) actionId = 'history'
  if (actionId === 'addToQueue' || actionId === 'playNext') {
    return queueSwipeAction(actionId, [{ ...props.data, videoId: id.value }], store.getters.getWatchQueue, {
      t, commit: store.commit, add: addToWatchQueue,
    })
  }
  if (actionId === 'download' && supportsYtDlp && enableDownloads.value) {
    const reverse = downloadSwipeAction(findSwipeDownload(store.getters.getYtDlpDownloads, id.value), {
      t,
      cancel: download => ytDlp.ytDlpCancelDownload(download.id),
      remove: download => { pendingSwipeRemoval.value = download },
    })
    if (reverse) return reverse
  }
  // In the bookmark playlist, the bookmark shortcut removes the swiped entry.
  const isQuickBookmarkPlaylist = () => selectedUserPlaylist.value != null &&
    selectedUserPlaylist.value._id === quickBookmarkPlaylist.value?._id
  if (inUserPlaylist.value && props.canRemoveFromPlaylist &&
    (actionId === 'addToPlaylist' || (actionId === 'quickBookmark' && isQuickBookmarkPlaylist()))) {
    actionId = 'removeFromPlaylist'
  }
  const action = [...mobileThumbnailActions.value, ...videoContextMenuItems.value]
    // Submenu entries such as the download one are shortcuts themselves
    .flatMap(item => item.submenu ? [item, ...item.submenu] : item)
    .find(item => item.actionId === actionId)
  return action?.enabled !== false && action?.run ? action : null
}

// Swiping again reverses these actions, so the hint shows them in another color.
function isThumbnailSwipeUndo(action) {
  return action.undo === true || action.pressed === true || action.actionId === 'removeFromPlaylist' ||
    (action.actionId === 'history' && isWatched.value)
}

let contextMenuOpened = false

const {
  enabled: thumbnailSwipeEnabled, swipe: thumbnailSwipe,
  startSwipe: startThumbnailSwipe, moveSwipe: moveThumbnailSwipe,
  finishSwipe: finishThumbnailSwipe, abortSwipe: abortThumbnailSwipe, cancelSwipe: cancelThumbnailSwipe,
} = useThumbnailSwipe({
  getAction: getThumbnailSwipeAction,
  // Check only whether a swipe shortcut is configured; resolving the full
  // context menu on every card mount slows down large lists and scrolling.
  isEnabled: () => store.getters.getThumbnailLeftSwipeAction !== 'disabled' ||
    store.getters.getThumbnailRightSwipeAction !== 'disabled',
  cancelHold: cancelMenuHold,
  suppressClick: suppressMenuHoldClick,
  getSettleDuration: () => isReducedMotionEnabled() ? 0 : 200 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed),
  onCommit: action => {
    lightHaptic()
    action.run()
  },
})

watch([id, () => store.getters.getThumbnailLeftSwipeAction, () => store.getters.getThumbnailRightSwipeAction], cancelThumbnailSwipe)

onBeforeUnmount(() => {
  if (!contextMenuOpened) return
  for (const items of [videoContextMenuItems, sheetVideoContextMenuItems]) {
    window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: items }))
  }
})

const showVideoMenuButton = computed(() => store.getters.getShowVideoMenuButton)

const videoMenuButton = useTemplateRef('videoMenuButton')

function openVideoOptionsMenu() {
  contextMenuOpened = true
  cancelMenuHold()
  if (process.env.IS_CAPACITOR || window.matchMedia(PHONE_LAYOUT_QUERY).matches) {
    openMobileContextActions({
      title: displayTitle.value,
      actions: sheetVideoContextMenuItems,
      thumbnailActions: mobileThumbnailActions,
      trigger: videoMenuButton.value.$el.querySelector('button')
    })
    return
  }
  const button = videoMenuButton.value.$el.querySelector('button')
  button.focus({ preventScroll: true })
  const bounds = button.getBoundingClientRect()
  window.dispatchEvent(new CustomEvent('opentubex:context-menu', {
    detail: {
      x: document.body.dir === 'rtl' ? bounds.right : bounds.left,
      y: bounds.bottom,
      anchorTop: bounds.top,
      items: videoContextMenuItems
    }
  }))
}

function openVideoContextMenu(event) {
  contextMenuOpened = true
  cancelThumbnailSwipe()
  const target = event.target
  // Channel links, dialogs, and dropdowns keep their own context menus. Bylines
  // without a link (collaborations, disabled channel links) have none and use the video's.
  const nestedControl = target.closest('a.channelName, [role="dialog"], [role="menu"], .iconDropdown')
  if (target.closest('.ft-list-video')?.contains(nestedControl)) return

  if (event.pointerType === 'touch') {
    event.preventDefault()
    event.stopPropagation()
    cancelMenuHold()
    suppressMenuHoldClick()
    openMobileContextActions({
      title: displayTitle.value,
      actions: sheetVideoContextMenuItems,
      thumbnailActions: mobileThumbnailActions,
      source: target
    })
    lightHaptic()
    return
  }

  if (keepsBrowserContextMenu(event)) return

  event.preventDefault()
  event.stopPropagation()
  cancelMenuHold()
  const bounds = target.getBoundingClientRect()
  const keyboard = event.type === 'keydown' || (event.clientX === 0 && event.clientY === 0)
  window.dispatchEvent(new CustomEvent('opentubex:context-menu', {
    detail: {
      x: keyboard ? bounds.left : event.clientX,
      y: keyboard ? bounds.bottom : event.clientY,
      items: videoContextMenuItems,
      contextEvent: event
    }
  }))
}

function handleTileKeydown(event) {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    openVideoContextMenu(event)
  } else if (tileKeyboardShortcuts && isTileMarkShortcut(event)) {
    // Like the menu, a new subscription video is marked as seen first.
    if (showMarkAsSeen.value) {
      event.preventDefault()
      markSubscriptionVideoAsSeen()
    } else if (canMarkAsWatched.value) {
      event.preventDefault()
      if (isWatched.value) {
        unmarkAsWatched()
      } else {
        markAsWatched()
      }
    }
  }
}

/**
 * @param {string} option
 */
function handleOptionsClick(option) {
  switch (option) {
    case 'openNewTab':
    case 'openBackgroundTab':
    case 'openNewWindow':
      openInternalPath({
        path: `/watch/${id.value}`,
        query: watchPageLinkQuery.value,
        title: watchTabTitle.value,
        thumbnail: toastThumbnail.value,
        avatar: getTabAvatar(),
        doCreateNewTab: option !== 'openNewWindow',
        doCreateNewWindow: option === 'openNewWindow',
        makeActive: option === 'openNewTab' && !store.getters.getOpenNewTabsInBackground,
        morphFrom: card.value
      })
      break
    case 'openIncognitoTab':
      openInternalPath({
        path: `/watch/${id.value}`,
        query: watchPageLinkQuery.value,
        title: watchTabTitle.value,
        avatar: getTabAvatar(),
        doCreateNewTab: true,
        incognito: true,
        morphFrom: card.value
      })
      break
    case 'copyYoutubeWithoutPlaylist':
      copyToClipboard(`https://youtu.be/${id.value}`, { messageOnSuccess: t('Share.YouTube URL copied to clipboard') })
      break
    case 'copyVideoInvidious':
      copyToClipboard(getInvidiousUrl())
      break
    case 'copyInvidiousWithoutPlaylist':
      copyToClipboard(`${currentInvidiousInstanceUrl.value}/watch?v=${id.value}`)
      break
    case 'hideSubscriptionFeedType':
      hideSubscriptionFeedType()
      break
    case 'playInBackground':
      playInBackground({ path: `/watch/${id.value}`, query: watchPageLinkQuery.value }, {
        title: displayTitle.value,
        artist: channelName.value ?? '',
        artwork: [{ src: thumbnail.value }]
      })
      break
    case 'openExternalPlayer':
      openInExternalPlayer()
      break
    case 'toggleDeArrow':
      toggleDeArrow()
      break
    case 'playNext':
      addToWatchQueue(true)
      break
    case 'addToQueue':
      addToWatchQueue(false)
      break
    case 'markAsUnseen':
      store.dispatch('markSubscriptionVideoAsUnseen', id.value)
      break
    case 'markAsSeen':
      markSubscriptionVideoAsSeen()
      break
    case 'history':
      if (isWatched.value) {
        unmarkAsWatched()
      } else {
        markAsWatched()
      }
      break
    case 'markAsFullySeen':
      if (canMarkAsFullySeen.value) {
        markAsWatched(true)
      }
      break
    case 'removeHistory':
      removeFromHistory()
      break
    case 'moveVideoTop':
      emit('move-video-to-the-top', id.value, props.playlistItemId)
      break
    case 'moveVideoBottom':
      emit('move-video-to-the-bottom', id.value, props.playlistItemId)
      break
    case 'copyYoutube': {
      let videoUrl = `https://youtu.be/${id.value}`

      if (playlistSharable.value) {
        // `index` seems can be ignored
        videoUrl += `?list=${playlistIdFinal.value}`
      }

      copyToClipboard(videoUrl, { messageOnSuccess: t('Share.YouTube URL copied to clipboard') })
      break
    }
    case 'openYoutube': {
      let videoUrl = `https://www.youtube.com/watch?v=${id.value}`

      if (playlistSharable.value) {
        // `index` seems can be ignored
        videoUrl += `&list=${playlistIdFinal.value}`
      }

      openExternalLink(videoUrl)
      break
    }
    case 'openInvidious':
      openExternalLink(getInvidiousUrl())
      break
    case 'openYoutubeChannel':
      openExternalLink(getYoutubeChannelUrl())
      break
    case 'openInvidiousChannel':
      openExternalLink(getInvidiousChannelUrl())
      break
    case 'hideVideo':
      hideVideo()
      break
    case 'unhideVideo':
      unhideVideo(id.value)
      break
    case 'hideChannel': {
      const name = channelCollaborators.value.length > 0 ? channelCollaborators.value[0].name : channelName.value
      setChannelHidden(name, channelId.value, true)
      break
    }
    case 'unhideChannel': {
      const name = channelCollaborators.value.length > 0 ? channelCollaborators.value[0].name : channelName.value
      setChannelHidden(name, channelId.value, false)
      break
    }
    case 'download':
      showDownloadPrompt.value = true
      break
    case 'saveThumbnail':
      saveThumbnailManually({
        videoId: id.value,
        // The title as shown, without distraction-free formatting
        title: showDeArrowTitle.value && deArrowCache.value?.title ? deArrowCache.value.title : title.value,
        channelName: channelName.value ?? undefined,
        published: published.value
      }, thumbnailPreference.value === 'hidden' ? null : thumbnail.value)
      break
    case 'showAiSummary':
      showSummaryPrompt.value = true
      break
  }
}

function addToWatchQueue(playNext) {
  store.commit('addVideoToWatchQueue', {
    video: deepCopy(props.data),
    playNext
  })
  showToast({
    message: playNext
      ? t('Video.Added to Play Next')
      : t('Video.Added to Queue'),
    image: toastThumbnail.value,
    icon: ['fas', 'list'],
  })
}

const thumbnail = computed(() => {
  if (thumbnailPreference.value === 'hidden') {
    return thumbnailPlaceholder
  }

  if (showDeArrowThumbnail.value && deArrowCache.value?.thumbnail != null) {
    return deArrowCache.value.thumbnail
  }

  if (props.appearance === 'youtubeShort') {
    return getShortThumbnailUrl(
      props.data,
      backendPreference.value,
      currentInvidiousInstanceUrl.value,
      thumbnailPreference.value,
      store.getters.getUseDataSaverThumbnails
    ) ?? thumbnailPlaceholder
  }

  return getVideoThumbnailUrl(
    id.value,
    backendPreference.value,
    currentInvidiousInstanceUrl.value,
    thumbnailPreference.value
  ) ?? thumbnailPlaceholder
})

// The placeholder is fine in the list, but in a toast it would just be a grey
// box in place of the toast's fallback icon, so leave the image out instead
const toastThumbnail = computed(() => thumbnailPreference.value === 'hidden' ? null : thumbnail.value)

/** @type {import('vue').ComputedRef<boolean>} */
const hideVideoViews = computed(() => store.getters.getHideVideoViews)

/** @type {import('vue').ComputedRef<boolean>} */
const shortenViewCounts = computed(() => store.getters.getShortenViewCounts)

/** The view count of the video in its channel's subscription cache. */
function findSubscriptionCacheViewCount() {
  const channelId = props.data.authorId
  if (typeof channelId !== 'string') return undefined
  const { videoCache, shortsCache, liveCache } = store.state.subscriptionCache
  for (const cache of [videoCache, shortsCache, liveCache]) {
    const videos = cache[channelId]?.videos
    if (!Array.isArray(videos)) continue
    const entry = toRaw(videos).find(video => video.videoId === id.value)
    if (entry) return entry.viewCount
  }
  return undefined
}

// History, user playlists and the subscription feeds show the view count from
// when they saved the video. Show the highest count the history entry, written
// when the video was last opened, or the subscription cache has. Their save
// times don't tell when the counts were fetched, but view counts rarely drop.
const viewCount = computed(() => {
  const ownViewCount = props.data.viewCount
  if (!Number.isFinite(ownViewCount) || isLive.value || isUpcoming.value || isStation.value) return ownViewCount
  if (!inHistory.value && !inUserPlaylist.value && typeof props.data.isNewInSubscriptionFeed !== 'boolean') return ownViewCount
  return Math.max(ownViewCount, ...[historyEntry.value?.viewCount, findSubscriptionCacheViewCount()].filter(Number.isFinite))
})

const parsedViewCount = computed(() => {
  if (viewCount.value != null) {
    return formatViewCount(viewCount.value, shortenViewCounts.value)
  }

  return props.data.viewCountText?.replace(' views', '') ?? ''
})

const addWatchedStyle = computed(() => {
  return isWatched.value && (!inHistory.value || props.showWatchedStyleInHistory)
})

/** @type {import('vue').ComputedRef<string>} */
const externalPlayer = computed(() => store.getters.getExternalPlayer)

/** @type {import('vue').ComputedRef<boolean>} */
const externalPlayerIsDefaultViewingMode = computed(() => {
  return process.env.IS_ELECTRON && externalPlayer.value !== '' && store.getters.getDefaultViewingMode === 'external_player'
})

/** @type {import('vue').ComputedRef<number>} */
const defaultPlayback = computed(() => store.getters.getDefaultPlayback)

const watchedProgressSavingEnabled = computed(() => {
  return ['auto', 'semi-auto'].includes(store.getters.getWatchedProgressSavingMode)
})

const watchedPercentageThreshold = computed(() => store.getters.getWatchedPercentageThreshold)

/** @type {import('vue').ComputedRef<boolean>} */
const isIncognitoTab = useIncognitoTab()
// Opening the external player from an incognito tab does not mark the video as watched
const rememberHistory = computed(() => store.getters.getRememberHistory && !isIncognitoTab.value)

/** @type {import('vue').ComputedRef<boolean>} */
const saveVideoHistoryWithLastViewedPlaylist = computed(() => store.getters.getSaveVideoHistoryWithLastViewedPlaylist)

/** @type {import('vue').ComputedRef<boolean>} */
const showDistractionFreeTitles = computed(() => store.getters.getShowDistractionFreeTitles)

// Subscription feeds other than New show cached entries without their seen
// marks, so each card looks up its own mark.
const isEntryNewInSubscriptionFeed = computed(() => {
  if (!inSubscriptions.value) return props.data.isNewInSubscriptionFeed === true
  return isSubscriptionEntryNew(
    props.data,
    store.getters.getSubscriptionSeenVideosById,
    store.getters.getActiveDataScope,
    'videoId'
  )
})
// Items without a feed state, such as those of RSS feeds, are neither.
const isEntrySeenInSubscriptionFeed = computed(() => inSubscriptions.value &&
  typeof props.data.isNewInSubscriptionFeed === 'boolean' && !isEntryNewInSubscriptionFeed.value)

const showNewSubscriptionFeedIndicator = computed(() => {
  return store.getters.getShowNewSubscriptionFeedIndicators &&
    isEntryNewInSubscriptionFeed.value &&
    props.data.hideNewSubscriptionFeedIndicator !== true &&
    !isHistoryEntryWatched(historyEntry.value)
})

const showMarkAsSeen = computed(() => {
  return isEntryNewInSubscriptionFeed.value &&
    (props.data.isInNewSubscriptionFeed === true || showNewSubscriptionFeedIndicator.value)
})

/** @type {import('vue').ComputedRef<string>} */
const displayTitle = computed(() => {
  let title_
  if (showDeArrowTitle.value && deArrowCache.value?.title) {
    title_ = deArrowCache.value.title
  } else {
    title_ = title.value
  }

  if (showDistractionFreeTitles.value) {
    return toDistractionFreeTitle(title_)
  } else {
    return title_
  }
})

// Clamped titles show their full text on hover.
const fullTitleTooltip = computed(() => store.getters.getTitleLineLimit > 0 ? displayTitle.value : null)

const displayDuration = computed(() => {
  if (useDeArrowTitles.value && (duration.value === '' || duration.value === '0:00') && deArrowCache.value?.videoDuration) {
    return formatDurationAsTimestamp(deArrowCache.value.videoDuration)
  }

  return duration.value
})

const displayDurationLabel = computed(() => {
  if (isPremiere.value) return t('Video.Premiere')
  if (isLive.value) return t('Video.Live')
  if (isUpcoming.value) return t('Video.Upcoming')
  if (isStation.value) return t('Video.Station')

  return displayDuration.value
})

/** @type {import('vue').ComputedRef<{ playlistId: string | undefined, playlistType: string | undefined, playlistItemId: string | undefined } | undefined>} */
const playlistIdTypePairFinal = computed(() => {
  if (props.playlistId) {
    return {
      playlistId: props.playlistId,
      playlistType: props.playlistType,
      playlistItemId: props.playlistItemId,
    }
  }

  // Get playlist ID from history ONLY if option enabled
  if (!props.showVideoWithLastViewedPlaylist || !saveVideoHistoryWithLastViewedPlaylist.value) {
    return
  }

  return {
    playlistId: historyEntry.value?.lastViewedPlaylistId,
    playlistType: historyEntry.value?.lastViewedPlaylistType,
    playlistItemId: historyEntry.value?.lastViewedPlaylistItemId,
  }
})

const playlistIdFinal = computed(() => playlistIdTypePairFinal.value?.playlistId)
const playlistTypeFinal = computed(() => playlistIdTypePairFinal.value?.playlistType)
const playlistItemIdFinal = computed(() => playlistIdTypePairFinal.value?.playlistItemId)

const quickBookmarkPlaylist = computed(() => store.getters.getQuickBookmarkPlaylist)
const isInAnyPlaylist = computed(() => store.getters.getPlaylistVideoCounts.has(id.value))

const isQuickBookmarkEnabled = computed(() => showPlaylists.value && quickBookmarkPlaylist.value != null)
const quickBookmarkIcon = computed(() => isInQuickBookmarkPlaylist.value
  ? store.getters.getQuickBookmarkSavedIcon
  : store.getters.getQuickBookmarkIcon)

/** @type {import('vue').ComputedRef<boolean>} */
const isInQuickBookmarkPlaylist = computed(() => {
  return store.getters.getQuickBookmarkVideoIds.has(id.value)
})

const quickBookmarkIconText = computed(() => {
  if (!isQuickBookmarkEnabled.value) { return '' }

  const labels = sharedQuickBookmarkLabels.value
  return isInQuickBookmarkPlaylist.value ? labels.remove : labels.add
})

const quickBookmarkIconTheme = computed(() => isInQuickBookmarkPlaylist.value ? 'base favorite' : 'base')

const playlistIconPadding = computed(() => props.appearance === 'watchPlaylistItem' ? 5 : 6)
const playlistIconSize = computed(() => props.appearance === 'watchPlaylistItem' ? 14 : 18)

const watchPageLinkQuery = computed(() => {
  const query = {}

  if (playlistIdFinal.value) {
    query.playlistId = playlistIdFinal.value
  }

  if (playlistTypeFinal.value) {
    query.playlistType = playlistTypeFinal.value
  }

  if (playlistItemIdFinal.value) {
    query.playlistItemId = playlistItemIdFinal.value
  } else if (props.playlistId && playlistTypeFinal.value !== 'user' && Number.isInteger(props.data.index)) {
    // A YouTube playlist can list a video more than once, so open the entry at this position
    query.playlistItemIndex = String(props.data.index)
  }

  if (props.playlistId && props.playlistSortOrder) {
    query.playlistSortOrder = props.playlistSortOrder
  }

  if (linkDownloadId.value) {
    query.downloadId = linkDownloadId.value
  }

  if (typeof props.data.isShort === 'boolean') {
    query.short = String(props.data.isShort)
  }

  if (props.data.isMusic === true) {
    query.musicVideo = 'true'
  }

  if (props.data.isShort === true) {
    if (props.data.shortSource === 'channel' && props.data.shortChannelId) {
      query.shortSource = 'channel'
      query.shortChannelId = props.data.shortChannelId
    } else if (inSubscriptions.value) {
      query.shortSource = 'subscriptions'
    }
  }

  // Queued downloads link to the exact file they were queued from
  return { ...query, ...props.data.route?.query }
})

// The title the watch page shows, which follows DeArrow even after this card's toggle
const watchTabTitle = computed(() => (useDeArrowTitles.value && deArrowCache.value?.title) || title.value)

const watchVideoRouterLink = computed(() => ({
  path: `/watch/${id.value}`,
  query: watchPageLinkQuery.value,
  state: { tabTitle: watchTabTitle.value },
}))

const watchVideoHref = computed(() => {
  const query = watchPageLinkQuery.value
  const base = `#/watch/${id.value}`
  if (!query) return base
  let params = null
  for (const key in query) {
    const value = query[key]
    if (value == null) continue
    if (params === null) params = new URLSearchParams()
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item != null) params.append(key, String(item))
      }
    } else {
      params.set(key, String(value))
    }
  }
  const qs = params ? params.toString() : ''
  return qs ? `${base}?${qs}` : base
})

/** @type {import('vue').ComputedRef<boolean>} */
const useDeArrowTitles = computed(() => store.getters.getUseDeArrowTitles)

/** @type {import('vue').ComputedRef<boolean>} */
const useDeArrowThumbnails = computed(() => store.getters.getUseDeArrowThumbnails)

const showDeArrowTitle = computed(() => useDeArrowTitles.value && !deArrowTogglePinned.value)
const showDeArrowThumbnail = computed(() => useDeArrowThumbnails.value && !deArrowTogglePinned.value)

const deArrowChangedContent = computed(() => {
  return (useDeArrowThumbnails.value && thumbnailPreference.value !== 'hidden' && deArrowCache.value?.thumbnail) ||
      (useDeArrowTitles.value && deArrowCache.value?.title &&
        props.data.title.localeCompare(deArrowCache.value.title, undefined, { sensitivity: 'accent' }) !== 0)
})

// Keeps the DeArrow toggle visible as a badge on cards whose details DeArrow changed.
/** @type {import('vue').ComputedRef<boolean>} */
const showDeArrowBadge = computed(() => store.getters.getShowDeArrowBadge)

const deArrowToggleTitle = computed(() => {
  return deArrowTogglePinned.value
    ? t('Video.DeArrow.Show Modified Details')
    : t('Video.DeArrow.Show Original Details')
})

const deArrowCache = computed(() => store.getters.getDeArrowCache[id.value])

const disableChannelLinks = computed(() => store.getters.getDisableChannelLinks)

const shouldShowChannelResolverButton = computed(() => !disableChannelLinks.value && channelName.value !== null && (
  !!props.data.hasCollaborators || channelCollaborators.value.length > 1 || channelId.value === null
))

async function handleWatchPageLinkClick(event) {
  if (event?.defaultPrevented) {
    return
  }

  // `auxclick` also fires for the right mouse button after `contextmenu`.
  // Treat only middle clicks as opening the video.
  if (event?.type === 'auxclick' && event.button !== 1) {
    return
  }

  // Lists such as the queue consume a video that a plain click plays here.
  const plainLeftClick = event?.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey

  if (externalPlayerIsDefaultViewingMode.value) {
    event?.preventDefault()
    if (await openInExternalPlayer() && plainLeftClick) emit('open-video', { opensWatchPage: false })
    return
  }

  if (process.env.IS_IOS && localDownloadId.value !== undefined && event?.type === 'click') {
    event.preventDefault()
    if (plainLeftClick) emit('pause-player')
    const markAsSeen = captureSubscriptionSeenMark()
    let played = true
    await playDownloadedFile(Number(cardDownload.value), { videoId: id.value }, {
      refreshDownloads: ids => refreshDownloadRecords(ytDlp, store, ids),
      playNative: (downloadId, path) => ytDlp.ytDlpPlayDownload(downloadId, path),
      navigate: () => {},
      fileNotFound: () => {
        played = false
        showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] })
      }
    })
    if (played) markAsSeen()
    // A file that could not play stays wherever it was listed, such as the queue.
    if (played && plainLeftClick) emit('open-video', { opensWatchPage: false })
    return
  }

  const opensTab = process.env.IS_ELECTRON &&
    event?.button === 0 &&
    (event.ctrlKey || event.metaKey) &&
    !event.shiftKey &&
    !event.altKey

  // Like in browsers, Ctrl/Cmd+click opens a background tab, as middle-click does, unless the user chose to switch to new tabs
  if (opensTab && !store.getters.getOpenNewTabsInBackground) {
    event.preventDefault()
    requestWatchPageViewTransition(event.currentTarget, {
      isShort: props.data.isShort === true && store.getters.getUseCustomShortsPlayer,
      allowVisiblePlayer: props.appearance === 'recommendation'
    })
    openInternalPath({
      path: `/watch/${id.value}`,
      query: watchPageLinkQuery.value,
      title: watchTabTitle.value,
      avatar: getTabAvatar(),
      doCreateNewTab: true
    })
    return
  }

  if (process.env.IS_ELECTRON && (event?.button === 1 || opensTab)) {
    event.preventDefault()

    try {
      await openInternalPath({
        path: `/watch/${id.value}`,
        query: watchPageLinkQuery.value,
        title: watchTabTitle.value,
        avatar: getTabAvatar(),
        doCreateNewWindow: event.shiftKey,
        doCreateNewTab: !event.shiftKey,
        makeActive: false,
        lazyLoad: isUnloadedBackgroundTabClick(event),
        morphFrom: card.value
      })
    } catch (error) {
      console.error('Failed to open the video in a new tab:', error)
    }
    return
  }

  // Plain left click navigates in this tab: morph the thumbnail into the player
  if (plainLeftClick) {
    event?.preventDefault()
    emit('open-video', { opensWatchPage: true })
    requestWatchPageViewTransition(event.currentTarget, {
      isShort: props.data.isShort === true && store.getters.getUseCustomShortsPlayer,
      allowVisiblePlayer: props.appearance === 'recommendation'
    })
    router.push(watchVideoRouterLink.value)
  }
}

function handleChannelLeftClick(event) {
  if (
    disableChannelLinks.value ||
    channelId.value === null ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return
  }
  event.preventDefault()
  router.push(`/channel/${channelId.value}`)
}

function handleChannelLinkClick(event) {
  if (!process.env.IS_ELECTRON || event?.button !== 1 || channelId.value === null) {
    return
  }

  event.preventDefault()

  openInternalPath({
    path: `/channel/${channelId.value}`,
    title: channelName.value,
    avatar: getTabAvatar(),
    doCreateNewWindow: event.shiftKey,
    doCreateNewTab: !event.shiftKey,
    makeActive: false,
    lazyLoad: isUnloadedBackgroundTabClick(event),
    morphFrom: event.currentTarget
  })
}

async function fetchDeArrowThumbnail() {
  if (thumbnailPreference.value === 'hidden' || !showDeArrowThumbnail.value || !deArrowCache.value) { return }

  const deArrowCacheClone = deepCopy(deArrowCache.value)
  const thumbnail = await deArrowThumbnail(deArrowCacheClone.videoId, deArrowCacheClone.thumbnailTimestamp)

  if (thumbnail) {
    deArrowCacheClone.thumbnail = thumbnail
    store.commit('addThumbnailToDeArrowCache', deArrowCacheClone)
  }
}

const debounceGetDeArrowThumbnail = debounce(fetchDeArrowThumbnail, 1000)

async function fetchDeArrowData(videoId) {
  if (!await loadDeArrowBranding(videoId)) return

  // fetch dearrow thumbnails if enabled
  if (id.value === videoId && showDeArrowThumbnail.value && deArrowCache.value?.thumbnail === null) {
    debounceGetDeArrowThumbnail()
  }
}

function toggleDeArrow() {
  if (!deArrowChangedContent.value && !deArrowTogglePinned.value) {
    return
  }

  deArrowTogglePinned.value = !deArrowTogglePinned.value
}

function markSubscriptionVideoAsSeen() {
  if (isEntryNewInSubscriptionFeed.value && id.value) {
    store.dispatch('markSubscriptionVideoAsSeen', id.value)
  }
}

/**
 * For playback outside a Watch page, which marks its video as seen itself.
 * Captures the video before playback starts, since the card can show another
 * one by the time it has. Opening a video from an incognito tab leaves it new.
 * @returns {() => void} marks the captured video as seen
 */
function captureSubscriptionSeenMark() {
  const videoId = id.value
  const marks = isEntryNewInSubscriptionFeed.value && !!videoId && !isIncognitoTab.value
  return () => {
    if (marks) store.dispatch('markSubscriptionVideoAsSeen', videoId)
  }
}

/**
 * Marks the video as seen and watched only once the player has started.
 * @returns {Promise<boolean>} whether the player started
 */
async function openInExternalPlayer() {
  emit('pause-player')
  const markAsSeen = captureSubscriptionSeenMark()

  const payload = {
    videoId: id.value,
    playlistId: playlistIdFinal.value,
    startTime: watchProgress.value,
    playbackRate: defaultPlayback.value,
    playlistIndex: props.playlistIndex,
    playlistReverse: props.playlistReverse,
    playlistShuffle: props.playlistShuffle,
    playlistLoop: props.playlistLoop,
  }
  // Only play video in non playlist mode when user playlist detected
  if (inUserPlaylist.value) {
    Object.assign(payload, {
      playlistId: null,
      playlistIndex: null,
      playlistReverse: null,
      playlistShuffle: null,
      playlistLoop: null,
    })
  }

  if (!process.env.IS_ELECTRON || !await openExternalPlayer(payload)) {
    return false
  }

  markAsSeen()
  if (rememberHistory.value && canMarkAsWatched.value) {
    markAsWatched()
  }
  return true
}

/**
 * Only the local API lists the collaborators of a video. The Invidious API returns
 * its main channel without contacting YouTube from this device.
 * @param {string} videoId
 */
async function getVideoChannels(videoId) {
  const { result } = await requestWithFallback({
    // Shared with other lists, so it keeps its own deadline instead of this request's signal
    local: () => getLocalVideoChannels(videoId),
    invidious: async signal => {
      const video = await invidiousGetVideoInformation(videoId, signal)
      return video.authorId
        ? [{ id: video.authorId, name: video.author, thumbnail: video.authorThumbnails?.at(-1)?.url ?? '', subtitle: '' }]
        : []
    }
  }, { backend: backendPreference.value, fallback: store.getters.getBackendFallback })
  return result
}

/**
 * Opens the collaborators prompt for collaboration videos, or the single
 * channel otherwise. In Electron, a middle click opens that channel in a
 * background tab like the regular channel link. Elsewhere a new tab can't be
 * opened reliably after the lookup, so a middle click shows the prompt instead
 * of navigating the current tab.
 * @param {MouseEvent} event
 */
async function openChannelByline(event) {
  if (disableChannelLinks.value || isFetchingCollaborators.value) {
    return
  }

  if (channelCollaborators.value.length > 1) {
    showCollaboratorsPrompt.value = true
    return
  }

  isFetchingCollaborators.value = true
  setCollaboratorsLoading(true)
  const videoId = id.value
  // The event no longer has a current target once the collaborators load.
  const byline = event?.currentTarget

  try {
    const collaborators = await getVideoChannels(videoId)

    if (id.value !== videoId || disableChannelLinks.value) {
      return
    }

    channelCollaborators.value = collaborators
    const isMiddleClick = event?.type === 'auxclick'

    if (channelCollaborators.value.length > 1 || (channelCollaborators.value.length === 1 && isMiddleClick && !process.env.IS_ELECTRON)) {
      showCollaboratorsPrompt.value = true
    } else if (channelCollaborators.value.length === 1) {
      const { id: collaboratorId, name } = channelCollaborators.value[0]
      openInternalPath({
        path: `/channel/${collaboratorId}`,
        title: name,
        doCreateNewWindow: isMiddleClick && event.shiftKey,
        doCreateNewTab: isMiddleClick && !event.shiftKey,
        makeActive: !isMiddleClick,
        lazyLoad: isUnloadedBackgroundTabClick(event),
        morphFrom: byline
      })
    }
  } catch (error) {
    if (id.value === videoId) {
      console.error(`Failed to fetch collaborators for ${videoId}`, error)
      showToast({ message: t('Video.Failed to load collaborators'), icon: ['fas', 'circle-exclamation'] })
    }
  } finally {
    isFetchingCollaborators.value = false
    setCollaboratorsLoading(false)
  }
}

function handleExtraThumbnailAction() {
  if (extraThumbnailActionButton.value?.run) {
    extraThumbnailActionButton.value.run()
  } else {
    handleOptionsClick(extraThumbnailAction.value)
  }
}

function updateUploadedTime() {
  uploadedTime.value = ''
  uploadedTimeIsRelative.value = false
  published.value = undefined

  if (props.data.premiereDate != null) {
    let premiereDate = props.data.premiereDate

    // premiereDate will be a string when the subscriptions are restored from the cache
    if (typeof premiereDate === 'string') {
      premiereDate = new Date(premiereDate)
    }
    uploadedTime.value = formatDateTime(
      premiereDate,
      locale.value,
      dateFormat.value,
      { year: 'numeric', month: 'numeric', day: 'numeric' },
      { hour: 'numeric', minute: '2-digit', second: '2-digit' },
      timeFormat.value
    )
    published.value = premiereDate.getTime()
  } else if (props.data.premiereTimestamp > 0) {
    const premiereDate = new Date(props.data.premiereTimestamp * 1000)
    uploadedTime.value = formatDateTime(
      premiereDate,
      locale.value,
      dateFormat.value,
      { year: 'numeric', month: 'numeric', day: 'numeric' },
      { hour: 'numeric', minute: '2-digit', second: '2-digit' },
      timeFormat.value
    )
    published.value = props.data.premiereTimestamp * 1000
  } else if (typeof props.data.published === 'number' && props.data.published > 0 && !isLive.value && !isStation.value) {
    published.value = props.data.published

    if (inHistory.value || (showExactPublishDates.value && hasExactPublicationDate(props.data))) {
      uploadedTime.value = formatDate(
        props.data.published,
        locale.value,
        dateFormat.value,
        { year: 'numeric', month: 'numeric', day: 'numeric' }
      )
    } else {
      // Use 30 days per month, just like calculatePublishedDate
      uploadedTime.value = getRelativeTimeFromDate(props.data.published, false)
      uploadedTimeIsRelative.value = true
    }
  }
}

function parseVideoData() {
  if (id.value !== props.data.videoId) {
    channelCollaborators.value = []
    showCollaboratorsPrompt.value = false
    showSummaryPrompt.value = false
  }
  relativeTimeDataLoadedAt = Date.now()
  relativeTimeClockAtLoad = relativeTimeNow.value
  id.value = props.data.videoId
  title.value = props.data.title

  channelName.value = props.data.author ?? null
  // A channel-page refresh can omit collaborators that the byline lookup resolved.
  if (props.data.collaborators?.length > 0) {
    channelCollaborators.value = props.data.collaborators
  }

  if (store.getters.getAvoidTranslation === 'entire_app' && id.value) {
    const videoId = id.value
    const feedTitle = props.data.title
    const applyOriginalText = (info, { current = true } = {}) => {
      if (info === null || id.value !== videoId) return
      const showsOriginalTitle = showsOriginalText(info.title, feedTitle)
      if (showsOriginalTitle instanceof Promise) {
        showsOriginalTitle.then((showsOriginal) => {
          if (showsOriginal && id.value === videoId) title.value = info.title
        })
      } else if (showsOriginalTitle) {
        title.value = info.title
      }
      // The metadata history keeps the original title, also when the card shows YouTube's translation
      if (current && typeof feedTitle === 'string') {
        noteOriginalTitleShown(info, feedTitle)
        if (store.getters.getEnableVideoMetadataCache && !isIncognitoTab.value) {
          reportOriginalTitle(videoId, feedTitle, info.title, info.fetchedAt)
        }
      }
      // YouTube translates channel names too. oEmbed only names the uploader,
      // so collaboration bylines keep every channel.
      // The parsers know a single channel by its ID, even when its translated name joins words with "and"
      if (info.author && channelName.value !== null && channelCollaborators.value.length === 0 &&
        !(props.data.hasCollaborators ?? isCollaborativeVideoAuthor(channelName.value))) {
        channelName.value = info.author
      }
    }
    const cachedInfo = getCachedOembedInfo(videoId)
    if (cachedInfo !== null && (typeof feedTitle !== 'string' || !isOriginalTitleOutdated(cachedInfo, feedTitle))) {
      applyOriginalText(cachedInfo)
    } else {
      // A cached original may predate a rename, so it is looked up again.
      getOembedInfo(videoId, { refresh: cachedInfo !== null }).then(info => {
        // If that fails, it is still closer to the creator's title than the translation.
        if (info === null) applyOriginalText(cachedInfo, { current: false })
        else applyOriginalText(info)
      })
    }
  }
  // Collaboration videos have no authorId; the first collaborator is the main author
  channelId.value = props.data.authorId ?? channelCollaborators.value[0]?.id ?? null

  resolveDuration()

  const badgeState = getVideoBadgeState(props.data)
  isStation.value = badgeState.isStation
  isLive.value = badgeState.isLive
  isPremiere.value = badgeState.isPremiere
  isUpcoming.value = badgeState.isUpcoming
  updateUploadedTime()

  hideViews.value = hideVideoViews.value ||
    (props.data.viewCount == null && props.data.viewCountText === undefined)
}

async function fetchSponsorBlockVideoLabel(videoId) {
  try {
    const label = await getSponsorBlockVideoLabel(videoId)
    if (useSponsorBlock.value && id.value === videoId) {
      sponsorBlockFullVideoCategory.value = label?.category ?? null
    }
  } catch {
    if (id.value === videoId) {
      sponsorBlockFullVideoCategory.value = null
    }
  }
}

/** Whether the card lacks its own duration, as RSS items do */
function lacksOwnDuration() {
  return props.data.lengthSeconds === '' || props.data.lengthSeconds === '0:00'
}

/** A card without its own duration shows the one its history record saved. */
function resolveDuration() {
  if (lacksOwnDuration() && historyEntryExists.value) {
    lengthSeconds.value = historyEntry.value.lengthSeconds
  } else {
    lengthSeconds.value = props.data.lengthSeconds
  }
}

// Startup can read the history record after the card rendered.
watch(() => lacksOwnDuration() ? historyEntry.value?.lengthSeconds : undefined, (length, previous) => {
  if (length !== previous) resolveDuration()
})

function showHistoryUpdateFailed() {
  showToast({
    message: t('Video.History could not be updated'),
    icon: ERROR_TOAST_ICON,
  })
}

async function markAsWatched(fullySeen = false) {
  if (!canMarkAsWatched.value) {
    return
  }

  // Startup may not have read the history yet, and the record keeps its details
  const videoId = id.value
  try {
    await store.dispatch('ensureHistoryEntries', [videoId])
  } catch (error) {
    // A record built without the stored one would replace its details.
    console.error(error)
    showHistoryUpdateFailed()
    return
  }
  // The card can have turned into a live or upcoming stream meanwhile.
  if (id.value !== videoId || !canMarkAsWatched.value) return
  resolveDuration()
  const videoData = {
    ...historyEntry.value,
    videoId: id.value,
    title: title.value,
    author: channelName.value,
    authorId: channelId.value,
    published: published.value,
    description: props.data.description,
    viewCount: viewCount.value,
    lengthSeconds: lengthSeconds.value,
    watchProgress: fullySeen ? lengthSeconds.value : historyEntry.value?.watchProgress ?? 0,
    isWatched: true,
    timeWatched: historyEntry.value?.timeWatched ?? Date.now(),
    isLive: false,
    isStation: false,
    isUpcoming: false,
    isMembersOnly: props.data.isMembersOnly === true,
    ...(props.data.isMusic === true ? { isMusic: true } : {}),
    type: 'video'
  }

  const explicitFields = fullySeen ? ['watchProgress'] : []
  if (await store.dispatch('updateHistory', { record: videoData, explicitFields }) === false) {
    showHistoryUpdateFailed()
    return
  }
  // The card shows another video now, whose thumbnail the toast would show.
  if (id.value !== videoId) return

  showToast({
    message: t('Video.Video has been marked as watched'),
    image: toastThumbnail.value,
    icon: ['fas', 'eye'],
  })
}

async function unmarkAsWatched() {
  const videoId = id.value
  let saved
  try {
    saved = watchedPercentageThreshold.value === 0
      ? await store.dispatch('removeFromHistory', videoId)
      : await store.dispatch('updateHistory', {
          ...historyEntry.value,
          isWatched: false,
        })
  } catch (error) {
    console.error(error)
    saved = false
  }
  if (saved === false) {
    showHistoryUpdateFailed()
    return
  }
  // The card shows another video now, whose thumbnail the toast would show.
  if (id.value !== videoId) return

  showToast({
    message: t('Video.Video has been unmarked as watched'),
    image: toastThumbnail.value,
    icon: ['fas', 'eye-slash'],
  })
}

async function removeFromHistory() {
  const videoId = id.value
  if (await store.dispatch('removeFromHistory', videoId) === false) {
    showHistoryUpdateFailed()
    return
  }
  // The card shows another video now, whose thumbnail the toast would show.
  if (id.value !== videoId) return

  showToast({
    message: t('Video.Video has been removed from your history'),
    image: toastThumbnail.value,
    icon: ['fas', 'trash'],
  })
}

function openAddToPlaylistPrompt() {
  // The video's own sheet stays below the watch page player on phones
  if (phoneLayout.value) {
    mobilePlaylistPickerOpen.value = true
  } else {
    store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [addToPlaylistVideoData.value] })
  }
}

defineExpose({ openAddToPlaylistPrompt })

// Descriptions are omitted from saved playlist entries.
const addToPlaylistVideoData = computed(() => ({
  videoId: id.value,
  title: title.value,
  author: channelName.value,
  authorId: channelId.value,
  lengthSeconds: props.data.lengthSeconds,
  published: published.value,
  ...(viewCount.value != null ? { viewCount: viewCount.value } : {}),
  premiereDate: props.data.premiereDate,
  premiereTimestamp: props.data.premiereTimestamp,
  isMembersOnly: props.data.isMembersOnly === true,
  // Lets Home's recommendations leave saved music out
  ...(props.data.isMusic === true ? { isMusic: true } : {}),
}))

async function hideVideo() {
  // The time tells this hide apart from a later one, which Undo must keep.
  const video = { videoId: id.value, title: title.value, author: channelName.value ?? '', hiddenAt: Date.now() }
  // Edit the saved list, which sync or another window may have changed.
  // A failed save restores the list, so the video stays and nothing is announced.
  const saved = await store.dispatch('updateVideosHidden', saved => JSON.stringify([
    ...JSON.parse(saved).filter(item => item?.videoId !== video.videoId),
    video
  ]))
  if (!saved) return

  showToast({
    message: t('Video Hidden From Lists'),
    time: 5000,
    icon: ['fas', 'eye-slash'],
    buttons: [{
      label: t('Undo'),
      icon: ['fas', 'arrow-rotate-left'],
      primary: true,
      action: () => store.dispatch('updateVideosHidden', saved => JSON.stringify(JSON.parse(saved)
        .filter(item => item?.videoId !== video.videoId || item.hiddenAt !== video.hiddenAt))),
    }],
  })
}

/** @param {string} videoId */
async function unhideVideo(videoId) {
  if (!await store.dispatch('updateVideosHidden', saved => JSON.stringify(JSON.parse(saved).filter(item => item?.videoId !== videoId)))) return
  showToast({ message: t('Video Shown In Lists Again'), icon: ['fas', 'eye'] })
}

/**
 * Adds the channel to the channel filter, or removes it
 * @param {string} channelName
 * @param {string} channelId
 * @param {boolean} hidden
 */
async function setChannelHidden(channelName, channelId, hidden) {
  // Edit the saved list, which sync or another window may have changed.
  const saved = await store.dispatch('updateChannelsHidden', saved => {
    const others = JSON.parse(saved).filter(channel => (typeof channel === 'string' ? channel : channel?.name) !== channelId)
    return JSON.stringify(hidden ? [...others, { name: channelId, preferredName: channelName }] : others)
  })
  if (!saved) {
    showToast({ message: t('Channel.Failed to save subscription settings'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  showToast({
    message: hidden ? t('Channel Hidden', { channel: channelName }) : t('Channel Unhidden', { channel: channelName }),
    icon: hidden ? ['fas', 'eye-slash'] : ['fas', 'eye']
  })
}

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
    videoId: id.value,
    title: title.value,
    author: channelName.value,
    authorId: channelId.value,
    lengthSeconds: props.data.lengthSeconds,
    published: published.value,
    ...(viewCount.value != null ? { viewCount: viewCount.value } : {}),
    premiereDate: props.data.premiereDate,
    premiereTimestamp: props.data.premiereTimestamp,
    isMembersOnly: props.data.isMembersOnly === true,
    ...(props.data.isMusic === true ? { isMusic: true } : {}),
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
    image: toastThumbnail.value,
    icon: saved ? ['fas', 'bookmark'] : ['fas', 'circle-exclamation'],
  })
}

async function removeFromQuickBookmarkPlaylist() {
  const playlistName = quickBookmarkPlaylist.value.playlistName

  const removed = await store.dispatch('removeVideo', {
    _id: quickBookmarkPlaylist.value._id,
    // Remove all playlist items with same videoId
    videoId: id.value,
  })

  showToast({
    message: removed
      ? t('Video.Video has been removed from {playlistName}', { playlistName })
      : t('Video.There was a problem removing the video from {playlistName}', { playlistName }),
    image: toastThumbnail.value,
    icon: removed ? ['fas', 'trash'] : ['fas', 'circle-exclamation'],
  })
}

function moveVideoUp() {
  emit('move-video-up', id.value, props.playlistItemId)
}

function moveVideoDown() {
  emit('move-video-down', id.value, props.playlistItemId)
}

function removeFromPlaylist() {
  emit('remove-from-playlist', id.value, props.playlistItemId)
}

/**
 * @param {DragEvent} event
 */
function onDragStart(event) {
  // Prevent drag event except links
  if (event.target.tagName !== 'A') {
    event.preventDefault()
    event.stopPropagation()
  }
}

watch(() => props.data, parseVideoData, { immediate: true })
if (getCurrentInstance()?.vnode.props?.onDisplayTitleChange) {
  watch(displayTitle, title => emit('display-title-change', title), { immediate: true })
}
watch([locale, dateFormat, timeFormat, showExactPublishDates], updateUploadedTime)

watch([useDeArrowTitles, useDeArrowThumbnails], ([titles, thumbnails]) => {
  if (!titles && !thumbnails) deArrowTogglePinned.value = false
})

watch(id, () => {
  hoverPlayback.stop()
  deArrowTogglePinned.value = false
  debounceGetDeArrowThumbnail.cancel()
})

watch([id, showDeArrowTitle, showDeArrowThumbnail], ([videoId, titles, thumbnails]) => {
  if (!videoId || (!titles && !thumbnails)) return

  if (!deArrowCache.value) {
    fetchDeArrowData(videoId)
  } else if (thumbnails && deArrowCache.value.thumbnail == null) {
    debounceGetDeArrowThumbnail()
  }
}, { immediate: true })

watch([id, premiereTimestamp], ([_videoId, ts]) => {
  schedulePremiereStartInvalidation(ts)
  syncLiveReminder()
  if (ts > 0 && !removeLiveReminderUpdatedListener) {
    removeLiveReminderUpdatedListener = liveReminder.onUpdated((videoId, scheduled) => {
      if (videoId === id.value) {
        liveReminderActive.value = scheduled
      }
    })
  } else if (!(ts > 0) && removeLiveReminderUpdatedListener) {
    removeLiveReminderUpdatedListener()
    removeLiveReminderUpdatedListener = null
  }
}, { immediate: true })

onBeforeUnmount(() => {
  debounceGetDeArrowThumbnail.cancel()
  resetThumbnailPreview()
  clearPremiereStartTimer()
  removeLiveReminderUpdatedListener?.()
})

watch([useSponsorBlock, id], ([enabled, videoId]) => {
  sponsorBlockFullVideoCategory.value = null
  sponsorBlockPromptOpen.value = false
  if (enabled && videoId) {
    fetchSponsorBlockVideoLabel(videoId)
  }
}, { immediate: true })
</script>

<style scoped src="./FtListVideo.scss" lang="scss" />

<style>
.collaboratorsLoading,
.collaboratorsLoading * {
  cursor: wait !important;
}
</style>
