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
        thumbnailSwipeUndo: thumbnailSwipe.action.undo === true || thumbnailSwipe.action.pressed === true,
      }"
      :title="thumbnailSwipe.action.label"
      aria-hidden="true"
    >
      <FtIcon :icon="thumbnailSwipe.action.icon" />
    </div>
    <div
      ref="card"
      class="ft-list-video ft-list-item"
      :class="{ [appearance]: true, grid: layout === 'grid', list: layout === 'list', watched: showWatchedStyle && position?.watched }"
      @contextmenu="openContextMenu"
      @keydown="handleTileKeydown"
      @pointerdown="startMenuHold"
      @pointermove="moveMenuHold"
      @pointerup="cancelMenuHold"
      @pointercancel="cancelMenuHold"
      @dragstart="handleMenuHoldDragStart"
      @pointerenter="mountDescriptionPopover"
    >
      <FtCardHoverPopover
        v-if="descriptionPopoverMounted && descriptionShown"
        :target="card"
        :content-key="data.url"
        :load="loadDescription"
        :heading="t('Description.Title')"
        :icon="['fas', 'align-left']"
        preformatted
      />
      <!-- Like on YouTube videos, grid cards of user playlists reorder with their grab bar -->
      <div
        v-if="showGrabBar"
        class="grabBar"
        :class="{
          grabBarDisabled: !grabBarEnabled,
        }"
        :role="grabBarEnabled ? 'button' : null"
        :tabindex="grabBarEnabled ? 0 : null"
        :aria-label="grabBarEnabled ? t('User Playlists.Reorder Hint') : null"
        :title="grabBarEnabled ? t('User Playlists.Reorder Hint') : null"
        :aria-keyshortcuts="grabBarEnabled ? 'ArrowUp ArrowDown Home End' : null"
      >
        <FtIcon
          :icon="['fas', 'bars']"
        />
      </div>
      <div
        class="videoThumbnail durationHoverArea"
        :class="{ downloadedContent: downloaded }"
      >
        <RouterLink
          class="thumbnailLink"
          tabindex="-1"
          :to="to"
          :data-tab-title="data.title"
          :data-tab-avatar="channelAvatar || null"
          :aria-label="data.title"
          @click.capture="handleLinkClick"
          @auxclick.middle="handleLinkClick"
          @pointerenter="startPreview"
          @pointerleave="stopPreview"
        >
          <FtRetryImage
            v-if="thumbnail"
            :src="thumbnail"
            class="thumbnailImage"
            :class="{ blur: blurThumbnails }"
            alt=""
          />
          <span
            v-else
            class="thumbnailImage thumbnailPlaceholder"
          >
            <FtIcon
              :icon="platformIcon ?? ['fas', 'rss']"
            />
          </span>
          <span
            v-if="previewFrames > 1"
            class="thumbnailPreview"
            :class="{ blur: blurThumbnails }"
            :style="{ '--preview-frames': previewFrames }"
            aria-hidden="true"
          >
            <img
              :src="previewStrip"
              alt=""
            >
          </span>
          <FtEmbeddedProgress
            v-if="progress > 0"
            class="watchedProgressBar"
            :progress="progress * 100"
            :corner-radius="thumbnailProgressRadius"
            :line-width="3"
          />
        </RouterLink>
        <div
          v-if="thumbnailIndex !== null"
          class="playlistIndexBadge"
        >
          {{ thumbnailIndex + 1 }}
        </div>
        <div
          v-if="data.isLive || isUpcoming || data.duration > 0 || downloaded"
          class="videoDuration"
          :class="{ live: data.isLive, upcoming: isUpcoming }"
        >
          <!-- Like on YouTube videos, downloaded episodes show that they are saved on the device. iOS plays them from Downloads. -->
          <FtIcon
            v-if="downloaded"
            :icon="['fas', 'circle-down']"
            role="img"
            :aria-label="t('Downloads.Downloaded')"
          />
          <template v-if="data.isLive || isUpcoming">
            {{ data.isLive ? t('Video.Live') : t('Video.Upcoming') }}
          </template>
          <FtVideoDuration
            v-else-if="data.duration > 0"
            :seconds="data.duration"
            :seconds-at-speed="getSecondsAtStartingSpeed({ lengthSeconds: data.duration, authorId: getExternalMediaAuthorId(data.platform, data.channelId) })"
          />
        </div>
        <div
          v-if="showWatchedStyle && position?.watched"
          class="videoWatched"
        >
          {{ t('Video.Watched') }}
        </div>
        <FtQuickBookmarkBadge v-if="showQuickBookmarkBadge" />
        <FtActionIconButton
          v-if="canOpenInExternalPlayer && !externalPlayerIsDefaultViewingMode"
          :title="externalPlayerItem.label"
          :icon="externalPlayerItem.icon"
          class="externalPlayerIcon"
          theme="base"
          :padding="7"
          :size="16"
          @click="openInExternalPlayer()"
        />
        <!-- Like on YouTube videos, phones show these in the menu instead -->
        <span
          v-if="!useMobileThumbnailActions && (extraThumbnailActionButton || playlistSaving.canSave.value || inUserPlaylist)"
          class="playlistIcons"
        >
          <FtActionIconButton
            v-if="extraThumbnailActionButton"
            :title="extraThumbnailActionButton.label"
            :icon="extraThumbnailActionButton.icon"
            class="extraThumbnailActionIcon"
            theme="base"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="extraThumbnailActionButton.run()"
          />
          <FtIconButton
            v-if="playlistSaving.canSave.value && !showQuickRemoveButton"
            :title="t('User Playlists.Add to Playlist')"
            :icon="playlistSaving.addToPlaylistIcon.value"
            class="addToPlaylistIcon"
            :class="{ alwaysVisible: alwaysShowAddToPlaylistButton }"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            force-dropdown
            mobile-sheet
            dropdown-position-x="left"
            :dropdown-portal="appearance === 'watchPlaylistItem'"
            :dropdown-position-y="appearance === 'watchPlaylistItem' ? 'top' : 'bottom'"
          >
            <FtAddToPlaylistDropdown :video-data="playlistEntry" />
          </FtIconButton>
          <FtActionIconButton
            v-if="showQuickBookmarkButton"
            :title="playlistSaving.quickBookmarkLabel.value"
            :icon="playlistSaving.quickBookmarkIcon.value"
            class="quickBookmarkVideoIcon"
            :class="{
              bookmarked: playlistSaving.isQuickBookmarked.value,
              alwaysVisible: alwaysShowAddToPlaylistButton,
            }"
            :theme="playlistSaving.isQuickBookmarked.value ? 'base favorite' : 'base'"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="playlistSaving.toggleQuickBookmark()"
          />
          <FtActionIconButton
            v-if="!playlistRowMenu && inUserPlaylist && canMoveVideoUp"
            :title="t('User Playlists.Move Video Up')"
            :icon="verticalMoveControls ? ['fas', 'arrow-up'] : ['fas', 'arrow-left']"
            class="upArrowIcon"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="emitPlaylistEvent('move-video-up')"
          />
          <FtActionIconButton
            v-if="!playlistRowMenu && inUserPlaylist && canMoveVideoDown"
            :title="t('User Playlists.Move Video Down')"
            :icon="verticalMoveControls ? ['fas', 'arrow-down'] : ['fas', 'arrow-right']"
            class="downArrowIcon"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="emitPlaylistEvent('move-video-down')"
          />
          <FtActionIconButton
            v-if="inUserPlaylist && canRemoveFromPlaylist"
            :title="t('User Playlists.Remove from Playlist')"
            :icon="['fas', 'trash']"
            class="trashIcon"
            :padding="playlistIconPadding"
            :size="playlistIconSize"
            @click="emitPlaylistEvent('remove-from-playlist')"
          />
        </span>
      </div>
      <div class="info">
        <RouterLink
          class="title"
          :to="to"
          :data-tab-title="data.title"
          :data-tab-avatar="channelAvatar || null"
          :title="store.getters.getTitleLineLimit > 0 ? data.title : null"
          @click.capture="handleLinkClick"
          @auxclick.middle="handleLinkClick"
        >
          <h3
            class="h3Title"
            dir="auto"
          >
            <FtNewContentDot v-if="showNewIndicator" />{{ data.title }}
          </h3>
        </RouterLink>
        <div class="infoLine">
          <!-- Like on Twitch, a stream with other channels lists them all on hover or when pressed -->
          <component
            :is="collaborators.length > 0 ? 'button' : enableChannelLinks && (channelRoute || feedLinkAttributes) ? 'router-link' : 'bdi'"
            v-if="data.author || platform"
            ref="channelNameRef"
            class="channelName"
            :class="{ streamTogetherButton: collaborators.length > 0 }"
            dir="auto"
            v-bind="channelNameAttributes"
          >
            <FtChannelAvatarStack
              v-if="showChannelAvatar && collaborators.length > 0"
              :thumbnails="streamTogetherAvatars"
            />
            <FtChannelAvatar
              v-else-if="showChannelAvatar"
              :thumbnail="channelAvatar"
            />
            <span class="channelNameText"><FtVerifiedBadge
              :name="data.author || t('Platforms.Anonymous')"
              :subscribed="channelFollowed"
              :subscribed-label="t('Subscriptions.Platforms.Following')"
            /></span>
            <span
              v-if="collaborators.length > 0"
              class="streamTogetherCount"
            >{{ t('Video.Stream Together.More Channels', { count: formatNumber(collaborators.length) }) }}</span>
            <FtIcon
              v-if="platformBadge"
              class="platformIcon"
              :icon="platformBadge.icon"
              role="img"
              :aria-label="platformBadge.name"
              :title="platformBadge.name"
            />
          </component>
          <FtInlineMetadata
            v-if="publishedText || viewCountText || streamCategory || hiddenByLimit > 0"
            class="videoInfo"
            icon-labels
          >
            <span
              v-if="viewCountText"
              class="viewCount"
            ><FtIcon
              :icon="['fas', data.isLive ? 'users' : 'eye']"
              class="statIcon"
            />{{ viewCountText }}</span>
            <span
              v-if="streamCategory"
              class="streamCategory"
              :title="`${t('Description.Video Category')} ${streamCategory.name}`"
            ><FtIcon
              :icon="['fas', 'icons']"
              class="statIcon"
              role="img"
              :aria-label="t('Description.Video Category')"
            /><RouterLink
              v-if="streamCategory.route"
              class="streamCategoryLink"
              :to="streamCategory.route"
              :data-tab-title="streamCategory.name"
            ><bdi>{{ streamCategory.name }}</bdi></RouterLink><bdi v-else>{{ streamCategory.name }}</bdi></span>
            <span
              v-if="publishedText"
              class="uploadedTime"
            ><FtIcon
              :icon="['fas', 'clock']"
              class="statIcon"
            />{{ publishedText }}</span>
            <span v-if="hiddenByLimit > 0"><FtIcon
              :icon="['fas', 'eye-slash']"
              class="statIcon"
            />{{ t('Channel.More videos hidden', { count: formatNumber(hiddenByLimit) }, hiddenByLimit) }}</span>
          </FtInlineMetadata>
          <FtInlineMetadata
            v-if="watchDateText"
            class="watchDate"
            icon-labels
          >
            <span><FtIcon
              :icon="['fas', 'clock-rotate-left']"
              class="statIcon"
            />{{ watchDateText }}</span>
          </FtInlineMetadata>
        </div>
        <div
          v-if="chapterMenuItems.length > 0 || expiryText || mutedText"
          class="videoTagLine"
        >
          <div class="videoTagContent">
            <button
              v-if="chapterMenuItems.length > 0"
              ref="chaptersButton"
              class="chaptersButton"
              type="button"
              aria-haspopup="menu"
              @click="openChaptersMenu"
            >
              <FtIcon
                :icon="['fas', 'list-ol']"
              />
              <span class="chaptersLabel">{{ t('Chapters.Chapters') }}</span>
              <span class="chapterCount">{{ chapterMenuItems.length }}</span>
            </button>
            <span
              v-if="expiryText"
              class="videoTag"
              role="img"
              :aria-label="expiryText"
              :title="expiryText"
            >
              <FtIcon
                class="tagIcon"
                :icon="['fas', 'hourglass-end']"
              />
              <span class="tagText">{{ expiryText }}</span>
              <span class="shortTagText">{{ expiryTime }}</span>
            </span>
            <span
              v-if="mutedText"
              class="videoTag"
              role="img"
              :aria-label="mutedText"
              :title="mutedText"
            >
              <FtIcon
                class="tagIcon"
                :icon="['fas', 'volume-xmark']"
              />
              <span class="tagText">{{ mutedText }}</span>
              <span class="shortTagText">{{ mutedDuration }}</span>
            </span>
          </div>
        </div>
        <div class="buttonStack">
          <FtActionIconButton
            v-if="store.getters.getShowVideoMenuButton"
            ref="menuButton"
            class="optionsButton"
            :title="t('Video.More Options')"
            :icon="['fas', 'ellipsis-vertical']"
            theme="base-no-default"
            :size="16"
            :aria-expanded="false"
            @click="openOptionsMenu"
          />
        </div>
      </div>
      <FtStreamTogetherPopover
        v-if="collaborators.length > 0"
        :target="streamTogetherTarget"
        :channels="streamTogetherRows"
        :platform="data.platform"
        :summary="streamTogetherSummary"
      />
      <WatchVideoDownloadPrompt
        v-if="canDownload && showDownloadPrompt"
        :external-url="data.url"
        :title="data.title"
        :thumbnail="thumbnail"
        @close="showDownloadPrompt = false"
      />
      <FtAddToPlaylistDropdown
        v-if="mobilePlaylistPickerOpen && playlistEntry"
        :video-data="playlistEntry"
        force-sheet
        @closed="mobilePlaylistPickerOpen = false"
      />
      <DownloadRemovePrompt
        v-if="pendingSwipeRemoval"
        :download="pendingSwipeRemoval"
        @close="pendingSwipeRemoval = null"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, inject, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import WatchVideoDownloadPrompt from '../WatchVideoDownloadPrompt/lazyWatchVideoDownloadPrompt'
import { downloadMenuItem } from '../../helpers/templateDownloads'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtChannelAvatar from '../FtChannelAvatar/FtChannelAvatar.vue'
import FtChannelAvatarStack from '../FtChannelAvatar/FtChannelAvatarStack.vue'
import FtVerifiedBadge from '../FtVerifiedBadge/FtVerifiedBadge.vue'
import FtVideoDuration from '../FtVideoDuration/FtVideoDuration.vue'
import FtStreamTogetherPopover from '../FtStreamTogetherPopover/FtStreamTogetherPopover.vue'
import FtEmbeddedProgress from '../FtEmbeddedProgress/FtEmbeddedProgress.vue'
import FtActionIconButton from '../FtIconButton/FtActionIconButton.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtInlineMetadata from '../FtInlineMetadata/FtInlineMetadata.vue'
import FtNewContentDot from '../FtNewContentDot/FtNewContentDot.vue'
import FtQuickBookmarkBadge from '../FtQuickBookmarkBadge.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtAddToPlaylistDropdown from '../FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'

import store from '../../store/index'
import { followsItemChannel } from '../../helpers/platformFeed'
import { platformBadgesKey, subscribedBadgesKey } from '../../helpers/subscribedBadges'
import { useCardContextMenu } from '../../composables/useCardContextMenu'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
import { usePlatformChannelAvatar } from '../../composables/usePlatformChannelAvatar'
import { useThumbnailSwipe } from '../../composables/useThumbnailSwipe'
import { useWatchDate } from '../../composables/useWatchDate'
import { formatDate } from '../../helpers/dateFormat.js'
import { externalMediaPlaylistEntry, getExternalMediaAuthorId, getExternalMediaHistoryId } from '../../helpers/externalMediaHistory'
import { getHistoryEntryProgress, isHistoryEntryWatched, lastViewedPlaylistQuery } from '../../helpers/history'
import { removeWatchedVideoNotifications } from '../../helpers/notificationHistory'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'
import { setRssFeedItemsSeen } from '../../helpers/rssFeeds'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { getDeviceMenuItem } from '../../helpers/tab-device-menu'
import { openElsewhereMenuItems } from '../../helpers/openElsewhereMenuItems'
import { downloadSwipeAction, findSwipeDownload, queueSwipeAction } from '../../helpers/videoSwipeActions'
import { ytDlp } from '../../helpers/ytDlp'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useMediaPlaylistSaving } from '../../composables/useMediaPlaylistSaving'
import { useStartingSpeed } from '../../composables/useStartingSpeed'
import {
  copyToClipboard,
  formatDurationAsTimestamp,
  formatNumber,
  formatViewCount,
  getRelativeTimeFromDate,
  openExternalLink,
  openInExternalPlayer as openExternalPlayer,
  openInternalPath,
  showToast,
  ERROR_TOAST_ICON
} from '../../helpers/utils'
import { share } from '../../platform/share'
import { removeTrackingParameters } from '../../../trackingParameters'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { isTileMarkShortcut, tileKeyboardShortcutsKey } from '../../helpers/tileNavigation'
import { useIncognitoTab } from '../../tabs/TabContext'
import { findPlatformMetadata, getPlatformCategoryRoute, getPlatformChannelRoute, PLATFORM_ICONS } from '../../../platforms/routes'
import { isPlatformEnabled } from '../../helpers/platformEnabled'
import { withTabTitle } from '../../helpers/tabTitles'
import { getStreamTogetherRows } from '../../helpers/streamTogether'
import { isPlatformChannelHidden, setPlatformChannelHidden } from '../../helpers/hiddenPlatformChannels'
import { hideVideo, unhideVideo } from '../../helpers/hiddenVideos'
import { saveThumbnailManually, supportsThumbnailSaving } from '../../helpers/thumbnailSaving'
import { findMediaFileFeedUrl, getRssFeedLinkAttributes } from '../../helpers/rssFeedLinks'

const props = defineProps({
  /**
   * Items from other platforms can also say how long they are, how often they
   * were viewed, whether they are live, what their channel's avatar is, and
   * details like chapters, see PlatformItem.
   * @type {import('vue').PropType<import('../../helpers/rssFeeds').RssFeedItem & Partial<Pick<import('../../../platforms/types').PlatformItem, 'duration' | 'viewCount' | 'authorAvatar' | 'chapters' | 'mutedSeconds' | 'expires' | 'previewStrip' | 'category' | 'categoryId' | 'collaborators' | 'collaborationViewerCount' | 'subscriptionHiddenVideoCount'>> & { isLive?: boolean, isUpcoming?: boolean }>}
   */
  data: {
    type: Object,
    required: true
  },
  layout: {
    type: String,
    default: 'grid'
  },
  /** The avatar of the feed's creator */
  avatar: {
    type: String,
    default: null
  },
  /** The New feed only lists new items, so they don't need a dot */
  inNewFeed: {
    type: Boolean,
    default: false
  },
  /** Whether the item can be marked as seen, like the items of RSS feeds */
  seenActions: {
    type: Boolean,
    default: true
  },
  /**
   * Saves the seen marks of items from other sources than RSS feeds
   * @type {import('vue').PropType<(items: object[], seen: boolean) => void>}
   */
  setSeen: {
    type: Function,
    default: setRssFeedItemsSeen
  },
  /** Like YouTube videos in the history, watched items are dimmed */
  showWatchedStyle: {
    type: Boolean,
    default: true
  },
  /** Like for YouTube videos, the history shows when items were published instead of how long ago */
  exactDates: {
    type: Boolean,
    default: false
  },
  /** Lists of a single category leave out the category of their live streams */
  showCategory: {
    type: Boolean,
    default: true
  },
  /** Whether the list applies the hidden videos */
  canHideVideo: {
    type: Boolean,
    default: false
  },
  /** Like YouTube videos, `watchPlaylistItem` shows the compact rows of the watch page's playlist */
  appearance: {
    type: String,
    default: 'result'
  },
  // Like on YouTube videos, entries of user playlists open with their playlist and offer its row actions.
  playlistId: {
    type: String,
    default: null
  },
  playlistType: {
    type: String,
    default: null
  },
  playlistItemId: {
    type: String,
    default: null
  },
  /** Like on YouTube videos, opens the item in the playlist it was last played from */
  showVideoWithLastViewedPlaylist: {
    type: Boolean,
    default: false
  },
  alwaysShowAddToPlaylistButton: {
    type: Boolean,
    default: false
  },
  quickBookmarkButtonEnabled: {
    type: Boolean,
    default: true
  },
  // The row reorders through its own menu, so the thumbnail keeps only removal.
  playlistRowMenu: {
    type: Boolean,
    default: false
  },
  canMoveVideoUp: {
    type: Boolean,
    default: false
  },
  canMoveVideoDown: {
    type: Boolean,
    default: false
  },
  canRemoveFromPlaylist: {
    type: Boolean,
    default: false
  },
  showGrabBar: {
    type: Boolean,
    default: false
  },
  grabBarEnabled: {
    type: Boolean,
    default: false
  },
  /** Like YouTube videos, playlist rows number their thumbnails */
  thumbnailIndex: {
    type: Number,
    default: null
  },
  // Actions of the list that holds the item, such as the queue, which lead its menu.
  rowMenuItems: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits([
  'move-video-down',
  'move-video-to-the-bottom',
  'move-video-to-the-top',
  'move-video-up',
  'pause-player',
  'remove-from-playlist',
])

const { t, locale } = useI18n()

const now = useRelativeTimeClock()
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)
// The Hidden thumbnail preference shows the placeholder instead, so the image is never fetched.
const thumbnail = computed(() => store.getters.getThumbnailPreference === 'hidden' ? '' : props.data.thumbnail)
const hideChannelAvatars = computed(() => store.getters.getHideChannelAvatars)
const thumbnailProgressRadius = computed(() => 8 * store.getters.getUiRoundness / 100)
// The external media page adds everything it plays to the history. Live
// streams play from the channel's address, which every broadcast shares, so
// they show no progress.
const historyId = computed(() => getExternalMediaHistoryId(props.data.url))
const historyEntry = computed(() => historyId.value ? store.getters.getHistoryCacheById[historyId.value] : undefined)
const position = computed(() => {
  const entry = historyEntry.value
  if (!entry || props.data.isLive) return null
  return {
    watched: isHistoryEntryWatched(entry),
    seconds: Number.isFinite(entry.watchProgress) ? entry.watchProgress : 0
  }
})
const progress = computed(() => props.data.isLive ? 0 : getHistoryEntryProgress(historyEntry.value, props.data.duration))
const watchDateText = useWatchDate(() => position.value?.watched ? historyEntry.value : null)
const inUserPlaylist = computed(() => props.playlistType === 'user' && Boolean(props.playlistId))
const { getSecondsAtStartingSpeed } = useStartingSpeed(() => inUserPlaylist.value ? store.getters.getPlaylist(props.playlistId) : null)
// Entries of a user playlist continue with the playlist, like YouTube videos in it
const to = computed(() => ({
  path: '/external-media',
  query: {
    url: props.data.url,
    ...(inUserPlaylist.value
      ? { playlistId: props.playlistId, playlistType: 'user', ...(props.playlistItemId ? { playlistItemId: props.playlistItemId } : {}) }
      : props.showVideoWithLastViewedPlaylist && store.getters.getSaveVideoHistoryWithLastViewedPlaylist
        ? lastViewedPlaylistQuery(historyEntry.value)
        : {})
  }
}))
// Items from other platforms link to the page of their channel
const platform = computed(() => findPlatformMetadata(props.data.platform))
const platformIcon = computed(() => platform.value ? PLATFORM_ICONS[platform.value.id] : null)
const showPlatformBadge = inject(platformBadgesKey, false)
const platformBadge = computed(() => {
  if (platform.value) return { name: platform.value.name, icon: platformIcon.value }
  if (!showPlatformBadge) return null
  return props.data.enclosure
    ? { name: t('Channel.Podcasts.Podcasts'), icon: ['fas', 'podcast'] }
    : { name: t('Settings.Subscription Settings.RSS Feeds'), icon: ['fas', 'rss'] }
})
const showSubscribedBadge = inject(subscribedBadgesKey, false)
const channelFollowed = computed(() => showSubscribedBadge && followsItemChannel(props.data))
// Like on YouTube videos, the setting turns the channel's link into text
const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)
const channelRoute = computed(() => platform.value && props.data.channelId
  ? getPlatformChannelRoute(platform.value.id, props.data.channelId)
  : null)
// Items of followed feeds, also podcast episodes in the history and playlists,
// link to the items of their feed
const feedLinkAttributes = computed(() => {
  if (platform.value) return null
  const feedUrl = props.data.feedUrl ?? findMediaFileFeedUrl(props.data.url)
  return feedUrl ? getRssFeedLinkAttributes(feedUrl) : null
})
const channelAvatar = usePlatformChannelAvatar(
  () => ({ platform: props.data.platform, channelId: props.data.channelId, avatar: props.avatar || props.data.authorAvatar }),
  { enabled: () => !hideChannelAvatars.value }
)
// Like on Twitch, live streams show their game or topic, which links to its page.
const streamCategory = computed(() => {
  if (!props.showCategory || !props.data.isLive || !props.data.category) return null
  const id = props.data.categoryId
  return { name: props.data.category, route: platform.value && id && isPlatformEnabled(platform.value.id) ? getPlatformCategoryRoute(platform.value.id, id) : null }
})
// Like YouTube results, items of channels on other platforms keep the avatar's space while it loads
const showChannelAvatar = computed(() => !hideChannelAvatars.value && Boolean(channelAvatar.value || channelRoute.value))
// Live streams show their viewers instead of their start
const publishedText = computed(() => {
  if (props.data.published === null || props.data.isLive) return ''
  // Scheduled items keep showing how long until they start
  return props.exactDates || (store.getters.getShowExactPublishDates && props.data.published <= now.value)
    ? formatDate(props.data.published, locale.value, store.getters.getDateFormat, { year: 'numeric', month: 'numeric', day: 'numeric' })
    : getRelativeTimeFromDate(props.data.published, false, true, now.value)
})
/** How many others the limit of the channel hides */
const hiddenByLimit = computed(() => props.data.subscriptionHiddenVideoCount ?? 0)
// Like YouTube's, scheduled streams say so until they start
const isUpcoming = computed(() => props.data.isUpcoming === true && !props.data.isLive &&
  (props.data.published === null || props.data.published > now.value))

/** The other channels the live stream streams together with */
const collaborators = computed(() => props.data.isLive && Array.isArray(props.data.collaborators) ? props.data.collaborators : [])
const channelNameRef = useTemplateRef('channelNameRef')
// The byline is a link until the stream gains collaborators, so only its button opens the list
const streamTogetherTarget = computed(() => collaborators.value.length > 0 && channelNameRef.value instanceof HTMLButtonElement ? channelNameRef.value : null)
const streamTogetherAvatars = computed(() => [channelAvatar.value, ...collaborators.value.slice(0, 2).map(channel => channel.avatar ?? '')])
const channelNameAttributes = computed(() => {
  if (collaborators.value.length > 0) {
    return {
      type: 'button',
      // The popover opens on its own, and the card behind must not open the stream
      onClick: (/** @type {MouseEvent} */ event) => {
        event.preventDefault()
        event.stopPropagation()
      }
    }
  }
  if (!enableChannelLinks.value) return {}
  if (channelRoute.value) return { to: channelRoute.value, 'data-tab-title': props.data.author }
  return feedLinkAttributes.value ?? {}
})
/** @param {number} count */
function watchingText(count) {
  return t('Global.Counts.Watching Count', { count: formatViewCount(count, store.getters.getShortenViewCounts) }, count)
}
const streamTogetherRows = computed(() => getStreamTogetherRows(
  { id: props.data.channelId, name: props.data.author, avatar: channelAvatar.value, viewerCount: props.data.viewCount },
  collaborators.value,
  store.getters.getHideVideoViews ? null : watchingText
))
const streamTogetherSummary = computed(() => {
  const count = props.data.collaborationViewerCount
  if (store.getters.getHideVideoViews || !Number.isFinite(count)) return ''
  return t('Video.Stream Together.Total Viewers', { count: formatViewCount(count, store.getters.getShortenViewCounts) }, count)
})
const viewCountText = computed(() => {
  const count = props.data.viewCount
  if (!Number.isFinite(count) || store.getters.getHideVideoViews) return ''
  const formatted = formatViewCount(count, store.getters.getShortenViewCounts)
  return props.data.isLive
    ? t('Global.Counts.Watching Count', { count: formatted }, count)
    : t('Global.Counts.View Count', { count: formatted }, count)
})

const showNewIndicator = computed(() => store.getters.getShowNewSubscriptionFeedIndicators &&
  props.data.isNew === true && !props.inNewFeed && !position.value?.watched)
const showMarkAsSeen = computed(() => props.seenActions && props.data.isNew === true && (props.inNewFeed || showNewIndicator.value))
// Like subscription videos, items that aren't new can come back to the New feed,
// and so can new items that it leaves out because they were watched
const showMarkAsUnseen = computed(() => props.seenActions && !props.inNewFeed &&
  (props.data.isNew !== true || position.value?.watched === true))

function markAsSeen(data = props.data, setSeen = props.setSeen) {
  if (data.isNew === true) setSeen([data], true)
}

const isIncognitoTab = useIncognitoTab()

/** Opening an item from an incognito tab, or into one, leaves it new */
function markAsOpened() {
  if (!isIncognitoTab.value) markAsSeen()
}

function markAsUnseen() {
  // The New feed leaves out watched items
  if (position.value?.watched) store.dispatch('updateHistory', { ...historyEntry.value, isWatched: false })
  props.setSeen([props.data], false)
}

const externalPlayer = computed(() => store.getters.getExternalPlayer)
// External players take the same web addresses as the media page.
const canOpenInExternalPlayer = computed(() => process.env.IS_ELECTRON && externalPlayer.value !== '' && historyId.value !== null)
const externalPlayerIsDefaultViewingMode = computed(() => canOpenInExternalPlayer.value &&
  store.getters.getDefaultViewingMode === 'external_player')
const externalPlayerItem = computed(() => ({
  label: t('Video.External Player.OpenInTemplate', { externalPlayer: externalPlayer.value }),
  icon: ['fas', 'external-player'],
  run: () => openInExternalPlayer()
}))

/**
 * Like YouTube videos, the item counts as opened and watched once the player has started.
 * @param {number} [startTime] where a chapter starts, instead of the saved position
 */
async function openInExternalPlayer(startTime) {
  // Like for YouTube videos, the playing video stops for the external player.
  emit('pause-player')
  const saveProgress = ['auto', 'semi-auto'].includes(store.getters.getWatchedProgressSavingMode)
  const opened = await openExternalPlayer({
    url: props.data.url,
    startTime: typeof startTime === 'number' ? startTime : saveProgress && !props.data.isLive ? historyEntry.value?.watchProgress ?? 0 : 0,
    playbackRate: props.data.isLive ? null : store.getters.getDefaultPlayback,
  })
  if (!opened || isIncognitoTab.value) return
  if (store.getters.getRememberHistory && !props.data.isLive) {
    setWatched(true)
  } else {
    markAsSeen()
  }
}

/** @param {MouseEvent} event */
function handleLinkClick(event) {
  if (externalPlayerIsDefaultViewingMode.value) {
    event.preventDefault()
    openInExternalPlayer()
    return
  }
  markAsOpened()
}

/** Platforms delete some videos after a while, which matters once it is soon */
const EXPIRY_NOTICE_MS = 7 * 24 * 60 * 60 * 1000
const expiryTime = computed(() => {
  const expires = props.data.expires
  if (!Number.isFinite(expires) || props.data.isLive || expires <= now.value || expires - now.value > EXPIRY_NOTICE_MS) return ''
  return getRelativeTimeFromDate(expires, false, true, now.value)
})
const expiryText = computed(() => expiryTime.value ? t('Video.Expires', { time: expiryTime.value }) : '')
const mutedDuration = computed(() => {
  const seconds = props.data.mutedSeconds
  if (!(seconds > 0)) return ''
  return seconds < 3600
    ? formatNumber(Math.ceil(seconds / 60), { style: 'unit', unit: 'minute', unitDisplay: 'short' })
    : formatNumber(seconds / 3600, { style: 'unit', unit: 'hour', unitDisplay: 'short', maximumFractionDigits: 1 })
})
const mutedText = computed(() => mutedDuration.value ? t('Video.Muted Duration', { duration: mutedDuration.value }) : '')

// Like Twitch, hovering a thumbnail plays its strip of frames from across the video.
const PREVIEW_DELAY = 250
const previewStrip = computed(() => store.getters.getThumbnailPreviewMode !== 'off' && thumbnail.value && !props.data.isLive
  ? props.data.previewStrip ?? ''
  : '')
const previewFrames = ref(0)
let previewTimer = null
let previewLoader = null

/** @param {PointerEvent} event */
function startPreview(event) {
  stopPreview()
  const url = previewStrip.value
  // Touches open the video right away, and the slideshow is motion
  if (!url || event.pointerType === 'touch' || isReducedMotionEnabled()) return
  previewTimer = setTimeout(() => {
    previewTimer = null
    const loader = new Image()
    previewLoader = loader
    loader.onload = () => {
      if (previewLoader !== loader || previewStrip.value !== url) return
      // The frames are 16:9 and stacked from top to bottom
      const frames = Math.round(loader.naturalHeight / (loader.naturalWidth * 9 / 16))
      previewFrames.value = Number.isFinite(frames) && frames > 1 ? frames : 0
    }
    loader.src = url
  }, PREVIEW_DELAY)
}

function stopPreview() {
  clearTimeout(previewTimer)
  previewTimer = null
  if (previewLoader) previewLoader.onload = null
  previewLoader = null
  previewFrames.value = 0
}

watch(previewStrip, stopPreview)
onBeforeUnmount(stopPreview)

const router = useRouter()
const chaptersButton = useTemplateRef('chaptersButton')
// Like on Twitch, chapters list what was played when, so viewers can pick a part.
// They open the video where the chapter starts.
const chapterMenuItems = computed(() => {
  const chapters = store.getters.getHideChapters || props.data.isLive ? [] : props.data.chapters ?? []
  // Twitch chapters name games, the chapters of podcast episodes name topics
  const chapterIcon = platform.value ? ['fas', 'gamepad'] : ['fas', 'list-ol']
  return chapters.map((chapter, index) => {
    const end = chapters[index + 1]?.startSeconds ?? props.data.duration
    const start = formatDurationAsTimestamp(chapter.startSeconds)
    return {
      label: chapter.title,
      detail: end > chapter.startSeconds ? `${start} – ${formatDurationAsTimestamp(end)}` : start,
      // The Hidden thumbnail preference doesn't fetch box art either
      icon: chapter.image && store.getters.getThumbnailPreference !== 'hidden' ? chapter.image : chapterIcon,
      fallbackIcon: chapterIcon,
      enabled: true,
      run: () => openChapter(chapter.startSeconds)
    }
  })
})

/** @param {number} seconds */
function openChapter(seconds) {
  if (externalPlayerIsDefaultViewingMode.value) {
    openInExternalPlayer(seconds)
    return
  }
  markAsOpened()
  router.push(withTabTitle({ ...to.value, query: { ...to.value.query, timestamp: String(seconds) } }, props.data.title))
}

function openChaptersMenu() {
  openButtonMenu(chaptersButton.value, chapterMenuItems, t('Chapters.Chapters'))
}

onBeforeUnmount(() => {
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: chapterMenuItems }))
})

// Like the AI summaries of videos, resting the pointer on an item shows its
// description, such as the show notes of an episode. Mounted on the first
// hover, so long feeds add nothing for it.
const FtCardHoverPopover = defineAsyncComponent(() => import('../FtCardHoverPopover/FtCardHoverPopover.vue'))
const descriptionShown = computed(() => typeof props.data.description === 'string' && props.data.description !== '' &&
  store.getters.getVideoDescriptionMode !== 'hide')
const descriptionPopoverMounted = ref(false)
const loadDescription = () => [props.data.description]

/** @param {PointerEvent} event */
function mountDescriptionPopover(event) {
  if (event.pointerType !== 'touch' && descriptionShown.value) descriptionPopoverMounted.value = true
}

const showDownloadPrompt = ref(false)
const DownloadRemovePrompt = defineAsyncComponent(() => import('../DownloadRemovePrompt/DownloadRemovePrompt.vue'))
const pendingSwipeRemoval = ref(null)
const canDownload = computed(() => supportsYtDlp && store.getters.getEnableDownloads)
// One index of all downloads serves every card, see getLocalEpisodeDownloadIds
const downloaded = computed(() => canDownload.value && historyId.value !== null &&
  store.getters.getLocalEpisodeDownloadIds.has(historyId.value))
watch(canDownload, (enabled) => {
  if (!enabled) showDownloadPrompt.value = false
})

async function setWatched(watched, fully = false) {
  const saved = await saveWatched(watched, fully)
  // The item shows another video now.
  if (saved === null) return
  if (saved === false) {
    showToast({ message: t('Video.History could not be updated'), icon: ERROR_TOAST_ICON })
    return
  }
  showToast({
    message: watched ? t('Video.Video has been marked as watched') : t('Video.Video has been unmarked as watched'),
    image: thumbnail.value || null,
    icon: ['fas', watched ? 'eye' : 'eye-slash']
  })
}

/** @returns {Promise<boolean | null | undefined>} false when the history was not saved, null when the item changed */
async function saveWatched(watched, fully) {
  // The item can show another one while this waits, so it saves the one it started with.
  const { data, setSeen } = props
  const avatar = channelAvatar.value
  // Startup may not have read the history yet, and the record keeps its details
  const id = historyId.value
  try {
    await store.dispatch('ensureHistoryEntries', [id])
  } catch (error) {
    // A record built without the stored one would replace its details.
    console.error(error)
    return false
  }
  if (historyId.value !== id) return null
  const entry = historyEntry.value
  let saved
  if (!watched) {
    saved = await (store.getters.getWatchedPercentageThreshold === 0
      ? store.dispatch('removeFromHistory', id)
      : store.dispatch('updateHistory', { ...entry, isWatched: false }))
  } else {
    const lengthSeconds = entry?.lengthSeconds > 0 ? entry.lengthSeconds : (data.duration ?? 0)
    // Like YouTube videos, the item keeps its history details and only gains them when it has none.
    saved = await store.dispatch('updateHistory', {
      record: {
        videoId: id,
        title: data.title,
        author: data.author,
        authorId: getExternalMediaAuthorId(data.platform, data.channelId),
        ...(avatar ? { authorThumbnail: avatar } : {}),
        thumbnail: data.thumbnail,
        published: data.published ?? 0,
        description: '',
        ...(Number.isFinite(data.viewCount) ? { viewCount: data.viewCount } : {}),
        isLive: false,
        isUpcoming: false,
        type: 'video',
        ...entry,
        lengthSeconds,
        watchProgress: fully ? lengthSeconds : (entry?.watchProgress ?? 0),
        isWatched: true,
        timeWatched: entry?.timeWatched ?? Date.now(),
      },
      // Marking it fully watched sets the progress even when it already equals the length
      explicitFields: fully ? ['watchProgress'] : [],
    })
    if (saved !== false) {
      markAsSeen(data, setSeen)
      removeWatchedVideoNotifications([id])
    }
  }
  // The item shows another one now, whose feedback this would be.
  if (historyId.value !== id) return null
  return saved
}

async function removeFromHistory() {
  const id = historyId.value
  if (await store.dispatch('removeFromHistory', id) === false) {
    showToast({ message: t('Video.History could not be updated'), icon: ERROR_TOAST_ICON })
    return
  }
  // The item shows another one now, whose feedback this would be.
  if (historyId.value !== id) return
  showToast({
    message: t('Video.Video has been removed from your history'),
    image: thumbnail.value || null,
    icon: ['fas', 'trash']
  })
}

/** @param {object} options of `openInternalPath` */
function openElsewhere(options) {
  openInternalPath({ ...to.value, title: props.data.title, avatar: channelAvatar.value, morphFrom: card.value, ...options })
  if (!options.incognito) markAsOpened()
}

const copyLinkItem = computed(() => ({
  label: t('Share.Copy Link'),
  icon: ['fas', 'link'],
  run: () => copyToClipboard(removeTrackingParameters(props.data.url))
}))
const shareLinkItem = computed(() => process.env.IS_CAPACITOR
  ? { label: t('Share.Share Link'), icon: ['fas', 'share-nodes'], run: () => share.shareLink(removeTrackingParameters(props.data.url)) }
  : null)
// The queue opens the item's media page, like the item itself.
const queueVideo = computed(() => ({
  videoId: historyId.value,
  title: props.data.title,
  author: props.data.author,
  authorId: getExternalMediaAuthorId(props.data.platform, props.data.channelId),
  thumbnail: props.data.thumbnail,
  ...(props.data.duration > 0 ? { lengthSeconds: props.data.duration } : {}),
  // Like on the media page, live streams start live and stay out of the history in the external player.
  ...(props.data.isLive ? { isLive: true } : {}),
  // Like when adding the whole playlist
  ...(inUserPlaylist.value
    ? { fromPlaylist: { playlistId: props.playlistId, playlistType: 'user', playlistItemId: props.playlistItemId } }
    : {}),
  route: { path: '/external-media', query: { url: props.data.url } }
}))
// The media page only exists where yt-dlp plays the item.
const canQueue = computed(() => supportsYtDlp && historyId.value !== null)

function addToWatchQueue(playNext) {
  store.commit('addVideoToWatchQueue', { video: queueVideo.value, playNext })
  showToast({
    message: playNext ? t('Video.Added to Play Next') : t('Video.Added to Queue'),
    image: thumbnail.value || null,
    icon: ['fas', 'list']
  })
}

const downloadItem = computed(() => canDownload.value && !isUpcoming.value
  ? downloadMenuItem({
      label: t('Downloads.Download'),
      target: () => ({ externalUrl: props.data.url, title: props.data.title, thumbnail: thumbnail.value }),
      customize: () => { showDownloadPrompt.value = true },
      t,
      locale
    })
  : null)

// Like YouTube videos, media that plays on the media page can be saved in playlists.
const playlistEntry = computed(() => {
  if (!supportsYtDlp) return null
  const entry = externalMediaPlaylistEntry(props.data)
  const avatar = channelAvatar.value
  return entry && typeof avatar === 'string' && /^https?:\/\//.test(avatar) ? { ...entry, authorThumbnail: avatar } : entry
})
const playlistSaving = useMediaPlaylistSaving(() => playlistEntry.value, () => thumbnail.value)
const showQuickBookmarkButton = computed(() => playlistSaving.quickBookmarkEnabled.value && props.quickBookmarkButtonEnabled)
const showQuickRemoveButton = computed(() => props.playlistRowMenu && inUserPlaylist.value && props.canRemoveFromPlaylist)
const phoneLayout = usePhoneLayout()
// Phones and TVs have the buttons of the thumbnail in the menu instead.
const useMobileThumbnailActions = computed(() => process.env.IS_CAPACITOR || phoneLayout.value || store.state.settings.tvLayout)
const showQuickBookmarkBadge = computed(() => useMobileThumbnailActions.value && showQuickBookmarkButton.value &&
  playlistSaving.isQuickBookmarked.value)
const mobilePlaylistPickerOpen = ref(false)
const verticalMoveControls = computed(() => props.layout === 'list')
const playlistIconPadding = computed(() => props.appearance === 'watchPlaylistItem' ? 5 : 6)
const playlistIconSize = computed(() => props.appearance === 'watchPlaylistItem' ? 14 : 18)

/** Like on YouTube videos, phones pick the playlists in a sheet below the player */
function openAddToPlaylistPrompt() {
  addToPlaylistItem.value?.run()
}

defineExpose({ openAddToPlaylistPrompt })

/** @param {'move-video-up' | 'move-video-down' | 'move-video-to-the-top' | 'move-video-to-the-bottom' | 'remove-from-playlist'} event */
function emitPlaylistEvent(event) {
  // The playlist saves the entry by the same address as the history.
  const args = [historyId.value, props.playlistItemId]
  switch (event) {
    case 'move-video-up': emit('move-video-up', ...args); break
    case 'move-video-down': emit('move-video-down', ...args); break
    case 'move-video-to-the-top': emit('move-video-to-the-top', ...args); break
    case 'move-video-to-the-bottom': emit('move-video-to-the-bottom', ...args); break
    case 'remove-from-playlist': emit('remove-from-playlist', ...args); break
  }
}

const addToPlaylistItem = computed(() => playlistSaving.canSave.value
  ? {
      label: t('User Playlists.Add to Playlist'),
      shortLabel: t('User Playlists.Save'),
      actionId: 'addToPlaylist',
      icon: playlistSaving.addToPlaylistIcon.value,
      enabled: true,
      run: () => {
        if (useMobileThumbnailActions.value) {
          mobilePlaylistPickerOpen.value = true
        } else {
          playlistSaving.openAddToPlaylistPrompt()
        }
      }
    }
  : null)
const quickBookmarkItem = computed(() => showQuickBookmarkButton.value
  ? {
      label: playlistSaving.quickBookmarkLabel.value,
      shortLabel: playlistSaving.quickBookmarkPlaylist.value.playlistName,
      actionId: 'quickBookmark',
      icon: playlistSaving.quickBookmarkIcon.value,
      pressed: playlistSaving.isQuickBookmarked.value,
      enabled: true,
      // A held remote button starts here, as on YouTube videos.
      televisionFocus: true,
      run: () => playlistSaving.toggleQuickBookmark()
    }
  : null)
const removeFromPlaylistItem = computed(() => inUserPlaylist.value && props.canRemoveFromPlaylist
  ? {
      label: t('User Playlists.Remove from Playlist'),
      shortLabel: t('User Playlists.Remove'),
      actionId: 'removeFromPlaylist',
      icon: ['fas', 'trash'],
      undo: true,
      enabled: true,
      run: () => emitPlaylistEvent('remove-from-playlist')
    }
  : null)
const canMarkAsWatched = computed(() => !props.data.isLive && !isUpcoming.value)
const canMarkAsFullyWatched = computed(() => {
  if (!canMarkAsWatched.value) return false
  const seconds = position.value?.seconds ?? 0
  const length = historyEntry.value?.lengthSeconds > 0 ? historyEntry.value.lengthSeconds : props.data.duration
  // Without a length, it only clears the saved position
  return length > 0 ? !(position.value?.watched && seconds >= length - 2) : seconds > 0
})
const watchedItem = computed(() => {
  if (!canMarkAsWatched.value) return null
  const watched = position.value?.watched === true
  return {
    label: watched ? t('Video.Unmark As Watched') : t('Video.Mark As Watched'),
    icon: ['fas', watched ? 'eye-slash' : 'eye'],
    undo: watched,
    run: () => setWatched(!watched)
  }
})
const fullyWatchedItem = computed(() => ({
  label: t('Video.Mark As Fully Watched'),
  icon: ['fas', 'flag-checkered'],
  run: () => setWatched(true, true)
}))
const seenItem = computed(() => {
  if (showMarkAsSeen.value) return { label: t('Subscriptions.Mark As Seen'), icon: ['fas', 'check'], run: () => markAsSeen() }
  return showMarkAsUnseen.value ? { label: t('Subscriptions.Mark As Unseen'), icon: ['fas', 'eye-slash'], run: markAsUnseen } : null
})
// The mobile apps only download over HTTPS
const savableThumbnail = process.env.IS_CAPACITOR ? /^https:\/\//i : /^https?:\/\//i
const saveThumbnailItem = computed(() => supportsThumbnailSaving && store.getters.getEnableThumbnailSaving &&
  historyId.value !== null && savableThumbnail.test(props.data.thumbnail)
  ? {
      label: t('Video.Save Thumbnail'),
      icon: ['fas', 'file-image'],
      run: () => saveThumbnailManually({
        videoId: historyId.value,
        title: props.data.title,
        channelName: props.data.author,
        published: props.data.published ?? undefined
      }, props.data.thumbnail)
    }
  : null)
const openWebsiteItem = computed(() => ({
  // Feeds that aren't from a supported platform link to any website
  label: platform.value ? t('Platforms.Open Website', { platform: platform.value.name }) : t('Share.Open Link'),
  icon: platformIcon.value ?? ['fas', 'up-right-from-square'],
  enabled: true,
  run: () => openExternalLink(removeTrackingParameters(props.data.url))
}))

// The extra thumbnail button of the settings, like on YouTube videos, with
// this item's counterparts of the YouTube link actions.
const extraThumbnailActionButton = computed(() => {
  switch (store.getters.getExtraThumbnailAction) {
    case 'history':
      return watchedItem.value
    case 'markAsFullySeen':
      return canMarkAsFullyWatched.value ? fullyWatchedItem.value : null
    case 'markAsSeen':
      return seenItem.value
    case 'playNext':
    case 'addToQueue':
      return canQueue.value
        ? queueSwipeAction(store.getters.getExtraThumbnailAction, [queueVideo.value], store.getters.getWatchQueue, { t, commit: store.commit, add: addToWatchQueue })
        : null
    case 'openBackgroundTab':
      return process.env.IS_ELECTRON && store.getters.getTabsEnabled
        ? { label: t('Context Menu.Open in a Background Tab'), icon: ['fas', 'clone'], run: () => openElsewhere({ doCreateNewTab: true, makeActive: false }) }
        : null
    case 'copyYoutube':
      return copyLinkItem.value
    case 'openYoutube':
      return openWebsiteItem.value
    case 'download':
      return downloadItem.value
    default:
      return null
  }
})

const route = useRoute()
// Like on YouTube videos, the channel filter applies outside the subscription feeds
const canHideChannel = computed(() => platform.value !== null && Boolean(props.data.channelId) &&
  route.name !== 'subscriptions' && route.name !== 'default')
const hideChannelItem = computed(() => {
  if (!canHideChannel.value) return null
  const channel = { platform: platform.value.id, id: props.data.channelId, name: props.data.author, avatar: channelAvatar.value || null }
  const hidden = isPlatformChannelHidden(channel.platform, channel.id)
  return {
    label: hidden ? t('Video.Unhide Channel') : t('Video.Hide Channel'),
    icon: hidden ? ['fas', 'user-check'] : ['fas', 'user-lock'],
    run: () => setPlatformChannelHidden(channel, !hidden, t)
  }
})

const openChannelWebsiteItem = computed(() => platform.value && props.data.channelId
  ? {
      label: t('Platforms.Open Channel', { platform: platform.value.name }),
      icon: platformIcon.value,
      run: async () => {
        // The item can show another one while this waits.
        const { platform: platformId, channelId } = props.data
        // Loaded on demand, as the platforms would otherwise load with every list.
        const { openPlatformChannelWebsite } = await import('../../helpers/channel-context-menu')
        await openPlatformChannelWebsite(platformId, channelId, t)
      }
    }
  : null)
// Every broadcast of a channel shares its address, so live streams can't be hidden
const hideVideoItem = computed(() => {
  if (!props.canHideVideo || props.data.isLive || historyId.value === null) return null
  return store.getters.getVideosHiddenIds.has(historyId.value)
    ? { label: t('Video.Unhide Video'), icon: ['fas', 'eye'], run: () => unhideVideo(historyId.value, t) }
    : {
        label: t('Video.Hide Video'),
        icon: ['fas', 'eye-slash'],
        run: () => hideVideo({ videoId: historyId.value, title: props.data.title, author: props.data.author ?? '' }, t)
      }
})

const menuItems = computed(() => {
  // The bottom sheet leads with the thumbnail actions, so it leaves out list
  // actions that repeat them, such as moving the item in a user playlist.
  const thumbnailLabels = new Set(useMobileThumbnailActions.value ? thumbnailActions.value.map(action => action.label) : [])
  const items = props.rowMenuItems.filter(item => !thumbnailLabels.has(item.label))
  if (items.length > 0) items.push({ type: 'separator' })
  items.push(...openElsewhereMenuItems(t, openElsewhere))
  if (canOpenInExternalPlayer.value) items.push({ ...externalPlayerItem.value, actionId: 'externalPlayer' })
  if (items.length > 0) items.push({ type: 'separator' })
  if (canQueue.value) {
    items.push({
      label: t('Video.Play Next'),
      icon: ['fas', 'play-next'],
      quickAction: true,
      run: () => addToWatchQueue(true)
    }, {
      label: t('Video.Add to Queue'),
      shortLabel: t('Video.Queue'),
      icon: ['fas', 'add-to-queue'],
      quickAction: true,
      run: () => addToWatchQueue(false)
    }, { type: 'separator' })
  }
  if (watchedItem.value) items.push(watchedItem.value)
  if (canMarkAsFullyWatched.value) items.push(fullyWatchedItem.value)
  if (seenItem.value) items.push(seenItem.value)
  if (historyEntry.value) {
    items.push({
      label: t('Video.Remove From History'),
      icon: ['fas', 'trash'],
      run: removeFromHistory
    })
  }
  if (downloadItem.value) items.push(downloadItem.value)
  if (saveThumbnailItem.value) items.push(saveThumbnailItem.value)
  if (inUserPlaylist.value && (props.canMoveVideoUp || props.canMoveVideoDown)) {
    if (items.length > 0 && items.at(-1).type !== 'separator') items.push({ type: 'separator' })
    if (props.canMoveVideoUp) {
      items.push({ label: t('User Playlists.Move Video to the Top'), icon: ['fas', 'arrow-up'], run: () => emitPlaylistEvent('move-video-to-the-top') })
    }
    if (props.canMoveVideoDown) {
      items.push({ label: t('User Playlists.Move Video to the Bottom'), icon: ['fas', 'arrow-down'], run: () => emitPlaylistEvent('move-video-to-the-bottom') })
    }
  }
  // The queue group ends with a separator, which live items may not follow with any actions.
  if (items.length > 0 && items.at(-1).type !== 'separator') items.push({ type: 'separator' })
  items.push(copyLinkItem.value, openWebsiteItem.value)
  const deviceItem = historyId.value === null ? null : getDeviceMenuItem([{ videoId: historyId.value, title: props.data.title }], t)
  if (deviceItem) items.push(deviceItem)
  if (shareLinkItem.value) items.push(shareLinkItem.value)
  if (openChannelWebsiteItem.value) items.push({ type: 'separator' }, openChannelWebsiteItem.value)
  const hideItems = [hideVideoItem.value, hideChannelItem.value].filter(item => item !== null)
  if (hideItems.length > 0) items.push({ type: 'separator' }, ...hideItems)
  return items.map(item => item.type === 'separator' ? item : { enabled: true, ...item })
})

// Like on YouTube videos, phones lead the menu with the thumbnail buttons and
// can open the item without leaving the page, unless "Open in a New Tab"
// opens tabs in the background already.
const thumbnailActions = computed(() => {
  const actions = []
  if (process.env.IS_NATIVE && !store.getters.getOpenNewTabsInBackground && store.getters.getTabsEnabled) {
    actions.push({
      label: t('Context Menu.Open in a Background Tab'),
      shortLabel: t('Context Menu.Background Tab'),
      icon: ['fas', 'clone'],
      enabled: true,
      run: () => openElsewhere({ doCreateNewTab: true, makeActive: false })
    })
  }
  if (useMobileThumbnailActions.value) {
    if (addToPlaylistItem.value) actions.push(addToPlaylistItem.value)
    if (quickBookmarkItem.value) actions.push(quickBookmarkItem.value)
    if (inUserPlaylist.value && props.canMoveVideoUp) {
      actions.push({
        label: t('User Playlists.Move Video Up'),
        shortLabel: t('User Playlists.Move Up'),
        icon: verticalMoveControls.value ? ['fas', 'arrow-up'] : ['fas', 'arrow-left'],
        enabled: true,
        run: () => emitPlaylistEvent('move-video-up')
      })
    }
    if (inUserPlaylist.value && props.canMoveVideoDown) {
      actions.push({
        label: t('User Playlists.Move Video Down'),
        shortLabel: t('User Playlists.Move Down'),
        icon: verticalMoveControls.value ? ['fas', 'arrow-down'] : ['fas', 'arrow-right'],
        enabled: true,
        run: () => emitPlaylistEvent('move-video-down')
      })
    }
    if (removeFromPlaylistItem.value) actions.push(removeFromPlaylistItem.value)
  }
  return actions
})

const menuButton = useTemplateRef('menuButton')
const card = useTemplateRef('card')
const {
  startMenuHold, moveMenuHold, cancelMenuHold, handleMenuHoldDragStart, suppressMenuHoldClick,
  openContextMenu, openOptionsMenu: openCardOptionsMenu, handleMenuKeydown,
} = useCardContextMenu({
  items: menuItems,
  title: () => props.data.title,
  thumbnailActions,
  thumbnailButtonsHidden: useMobileThumbnailActions,
  beforeOpen: () => cancelThumbnailSwipe(),
})

function openOptionsMenu() {
  openCardOptionsMenu(menuButton.value.$el.querySelector('button'))
}

/**
 * The swipe actions from the settings, like on YouTube videos. Live streams
 * play from their channel's address, so playlists don't take them.
 * @param {'left' | 'right'} direction
 */
function getThumbnailSwipeAction(direction) {
  const actionId = direction === 'left'
    ? store.getters.getThumbnailLeftSwipeAction
    : store.getters.getThumbnailRightSwipeAction
  switch (actionId) {
    case 'addToPlaylist':
    case 'quickBookmark':
      // In a user playlist, these remove the swiped entry, and in the bookmark
      // playlist, so does the bookmark shortcut.
      if (removeFromPlaylistItem.value && (actionId === 'addToPlaylist' ||
        props.playlistId === playlistSaving.quickBookmarkPlaylist.value?._id)) return removeFromPlaylistItem.value
      return actionId === 'addToPlaylist' ? addToPlaylistItem.value : quickBookmarkItem.value
    case 'history':
    case 'markAsFullySeen':
      // Like on YouTube videos, a watched item is unmarked instead
      return actionId === 'history' || watchedItem.value?.undo !== false ? watchedItem.value : fullyWatchedItem.value
    case 'copyYoutube':
      return copyLinkItem.value
    case 'share':
      return shareLinkItem.value
    case 'download':
      // Like on YouTube videos, a download of the item is canceled or its file removed instead
      return (canDownload.value && downloadSwipeAction(findSwipeDownload(store.getters.getYtDlpDownloads, '', props.data.url), {
        t,
        cancel: download => ytDlp.ytDlpCancelDownload(download.id),
        remove: download => { pendingSwipeRemoval.value = download },
      })) || downloadItem.value
    case 'addToQueue':
    case 'playNext':
      return canQueue.value
        ? queueSwipeAction(actionId, [queueVideo.value], store.getters.getWatchQueue, { t, commit: store.commit, add: addToWatchQueue })
        : null
    default:
      return null
  }
}

const {
  enabled: thumbnailSwipeEnabled, swipe: thumbnailSwipe,
  startSwipe: startThumbnailSwipe, moveSwipe: moveThumbnailSwipe,
  finishSwipe: finishThumbnailSwipe, abortSwipe: abortThumbnailSwipe, cancelSwipe: cancelThumbnailSwipe,
} = useThumbnailSwipe({
  getAction: getThumbnailSwipeAction,
  cancelHold: cancelMenuHold,
  suppressClick: suppressMenuHoldClick,
})

watch([() => props.data.url, () => store.getters.getThumbnailLeftSwipeAction, () => store.getters.getThumbnailRightSwipeAction], cancelThumbnailSwipe)

const tileKeyboardShortcuts = inject(tileKeyboardShortcutsKey, false)

function handleTileKeydown(event) {
  if (handleMenuKeydown(event)) return
  if (tileKeyboardShortcuts && isTileMarkShortcut(event)) {
    // Like the menu, a new item is marked as seen first.
    event.preventDefault()
    if (showMarkAsSeen.value) {
      markAsSeen()
    } else if (canMarkAsWatched.value) {
      setWatched(position.value?.watched !== true)
    }
  }
}
</script>

<style scoped lang="scss" src="./FtListFeedItem.scss" />
