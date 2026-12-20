<template>
  <div ref="channelsContainer">
    <ft-card class="card">
      <FtLibraryHeader
        v-model:expanded="searchOpen"
        :count="activeChannelEntries.length"
        :search-label="$t('Channels.Search bar placeholder')"
        :query="query"
        searchable
        :search-input-props="searchInputProps"
        :sort-by="sortBy"
        :sort-names="sortByNames"
        :sort-values="sortByValues"
        @sort="updateSortBy"
        @input="handleQueryChange"
        @submit="submitQuery"
        @paste="markQueryPasted"
      >
        <template #title>
          <h2
            class="pageTitle"
            tabindex="-1"
          >
            <FtIcon
              :icon="['fas', 'user-check']"
              class="headingIcon"
            />
            {{ $t('Channels.Title') }}
            <span
              v-if="activeChannelEntries.length > 0"
              class="countBadge"
              :title="countLabel"
            >
              <span aria-hidden="true">{{ formattedCount }}</span>
              <span class="visuallyHidden">{{ countLabel }}</span>
            </span>
          </h2>
        </template>
        <!-- An activity filter, such as from a notification, stays removable however few channels it leaves -->
        <template
          v-if="activeChannelEntries.length > 1 || inactiveFor > 0"
          #filters
        >
          <FtIconButton
            class="activityButton"
            :title="inactiveFor > 0 ? activityNames[activityValues.indexOf(String(inactiveFor))] : $t('Channels.Activity')"
            :icon="['fas', 'clock']"
            :theme="inactiveFor > 0 ? 'primary' : 'secondary'"
            dropdown-portal
            :dropdown-options="activityOptions"
            :mobile-actions="activityMobileActions"
            @click="changeInactiveFor"
          />
        </template>
        <template #actions>
          <div
            v-if="showNewGroupButton || hasOtherSources || activeChannelEntries.length > 0"
            class="headingActions"
          >
            <FtIconButton
              v-if="activeChannelEntries.length > 0"
              class="viewButton"
              :title="isListView ? t('Channels.Grid View') : t('Channels.List View')"
              :icon="['fas', isListView ? 'border-all' : 'list']"
              theme="secondary"
              @click="toggleListView"
            />
            <!-- The group bar offers this once a group exists -->
            <FtIconButton
              v-if="showNewGroupButton"
              ref="newGroupButton"
              class="newGroupButton"
              :title="t('Subscription Groups.New Group')"
              :icon="['fas', 'layer-group']"
              theme="secondary"
              @click="showGroupEditor = true"
            />
            <div
              v-if="hasOtherSources"
              ref="platformControl"
              class="platformControl"
              @focusout="restorePlatformFocus"
            >
              <FtSelect
                class="headerSortSelect platformSelect"
                :value="selectedPlatform"
                :select-names="platformNames"
                :select-values="platformValues"
                :option-icons="platformOptionIcons"
                :placeholder="$t('Subscriptions.Platforms.Platform')"
                :icon="['fas', 'globe']"
                @change="changePlatform"
              />
              <!-- Narrow headers show the platform by its icon -->
              <FtIconButton
                ref="platformButton"
                class="platformButton"
                dropdown-class="platformMenu"
                :title="$t('Subscriptions.Platforms.Platform')"
                :icon="platformOptionIcons[platformValues.indexOf(selectedPlatform)]"
                theme="secondary"
                dropdown-portal
                :dropdown-options="platformOptions"
                :mobile-actions="platformMobileActions"
                @click="changePlatform"
              />
            </div>
          </div>
        </template>
        <template #searchStatus>
          <div
            v-if="isAdding"
            class="addChannelProgress"
            role="progressbar"
            :aria-label="$t('Subscriptions.Platforms.Add Channel')"
          />
        </template>
      </FtLibraryHeader>
      <FtSubscriptionGroupBar
        v-if="selectedPlatform === 'youtube' && hasSubscriptions && hasSubscriptionGroups"
        ref="groupBar"
        class="groupBar"
        panel-id="subscribedChannelsList"
      />
      <FtSubscriptionGroupEditor
        v-if="showGroupEditor"
        @close="closeGroupEditor"
        @created="selectCreatedGroup"
      />
      <!-- The list view's header and rows share the columns of this grid -->
      <div
        class="channelTable"
        :class="{ listView: isListView, reorderable: canReorder }"
      >
        <!-- Shows the actions for the selected channels in place of the column headers, so the rows don't move -->
        <div
          v-if="isListView && (showsChannelList || selectedIds.size > 0)"
          class="listHeader"
          :class="{ selecting: selectedIds.size > 0, reorderable: canReorder }"
          :role="selectedIds.size > 0 ? 'toolbar' : null"
          :aria-label="selectedIds.size > 0 ? selectedCountText : null"
        >
          <FtCheckboxList
            v-if="selectableEntries.length > 0 || selectedIds.size > 0"
            class="selectionCheckbox"
            :model-value="allShownSelectedState === true ? ['all'] : []"
            :labels="[t('Profile.Select All')]"
            :values="['all']"
            :indeterminate-values="allShownSelectedState === 'mixed' ? ['all'] : []"
            :disabled="selectableEntries.length === 0"
            @update:model-value="toggleAllShown"
          />
          <template v-if="selectedIds.size > 0">
            <div class="bulkActions">
              <span
                class="selectedCount"
                aria-hidden="true"
              >{{ selectedCountText }}</span>
              <FtButton
                v-for="action in bulkActions"
                :key="action.id"
                class="bulkAction"
                :aria-label="action.label"
                :title="action.label"
                :icon="action.icon"
                :theme="action.destructive ? 'destructive' : null"
                variant="text"
                @click="action.run"
              >
                <template #label>
                  <span class="bulkActionLabel">{{ action.label }}</span>
                </template>
              </FtButton>
            </div>
          </template>
          <div
            v-else
            class="columnSorts"
          >
            <button
              type="button"
              class="columnSort channelColumn"
              :aria-pressed="sortedByName"
              @click="sortByNameColumn"
            >
              {{ t('Channels.Channel Column') }}
              <FtIcon
                v-if="sortedByName"
                :icon="sortIcon"
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              class="columnSort statusColumn"
              :aria-pressed="sortedByLastUpload"
              @click="sortByActivityColumn"
            >
              {{ t('Channels.Activity') }}
              <FtIcon
                v-if="sortedByLastUpload"
                :icon="sortIcon"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
        <FtStatusMessage
          v-if="activeChannelEntries.length === 0"
          class="emptyState"
          tone="neutral"
          :icon="['fas', 'users']"
          :message="emptyMessage"
          :description="emptyDescription"
        >
          <FtButton
            v-if="showsSubscriptionImport"
            :label="t('Settings.Data Settings.Import Subscriptions')"
            :icon="['fas', 'import']"
            @click="openSubscriptionImport"
          />
        </FtStatusMessage>
        <FtStatusMessage
          v-else-if="inactiveFor > 0 && activityFilteredChannels.length === 0"
          class="emptyState"
          tone="neutral"
          :icon="['fas', 'clock']"
          :message="$t('Channels.No Inactive Channels', { period: formatInactivityPeriod(inactiveFor, locale) })"
        />
        <template v-else>
          <p
            class="visuallyHidden"
            aria-live="polite"
          >
            {{ selectedIds.size > 0 ? selectedCountText : '' }}
          </p>
          <!-- Moves only animate while reordering, as the transition measures every card -->
          <component
            :is="canReorder ? TransitionGroup : 'div'"
            id="subscribedChannelsList"
            v-bind="canReorder ? { tag: 'div', name: 'channelMove' } : {}"
            class="channels"
            :class="{ listView: isListView, reorderable: canReorder }"
            :role="selectedPlatform === 'youtube' && hasSubscriptionGroups ? 'tabpanel' : null"
          >
            <div
              v-for="(entry, index) in displayedChannels"
              :key="entry.key"
              v-first-visible="index < INITIAL_ACTION_BUTTON_COUNT || revealedChannelActions.has(entry.key) ? false : () => revealChannelActions(entry.key)"
              class="channel"
              :class="{ reorderable: canReorder, draggedChannel: draggedChannel?.videoId === entry.key, selected: selectedIds.has(entry.key) }"
              :draggable="canReorder && !pointerDragging"
              :data-playlist-drag-item="canReorder ? '' : null"
              :data-video-id="canReorder ? entry.key : null"
              @focusin="index >= INITIAL_ACTION_BUTTON_COUNT && revealChannelActions(entry.key)"
              @pointerdown.capture="canReorder && startPointerDrag($event, channelDragData(entry.channel))"
              @keydown="canReorder && moveWithKeyboard($event, channelDragData(entry.channel))"
              v-on="canReorder ? channelDragHandlers(entry.channel) : {}"
            >
              <div
                v-if="canReorder"
                class="grabBar"
                role="button"
                tabindex="0"
                :aria-label="$t('User Playlists.Reorder Hint')"
                :title="$t('User Playlists.Reorder Hint')"
                aria-keyshortcuts="ArrowUp ArrowDown Home End"
              >
                <FtIcon
                  :icon="['fas', 'grip']"
                  aria-hidden="true"
                />
              </div>
              <FtCheckboxList
                v-if="isListView && entry.platform === 'youtube'"
                class="selectionCheckbox"
                :model-value="selectedIds.has(entry.key) ? [entry.key] : []"
                :labels="[entry.name]"
                :values="[entry.key]"
                @click.capture="rememberRangeClick"
                @update:model-value="toggleSelection(entry.key, selectsRange)"
              />
              <component
                :is="enableChannelLinks && entry.route ? 'a' : 'span'"
                tabindex="-1"
                class="thumbnailContainer"
                :draggable="canReorder ? 'false' : null"
                :href="enableChannelLinks && entry.route ? routeToHashHref(entry.route) : null"
                :data-tab-title="entry.name"
                @click="enableChannelLinks && entry.route && navigateChannelEntry($event, entry.route)"
              >
                <FtRetryImage
                  v-if="entry.thumbnail !== null && !failedThumbnailUrls.has(entry.thumbnail)"
                  :fallback-icon="entry.platform === 'rss' ? ['fas', 'rss'] : ['fas', 'circle-user']"
                  class="channelThumbnail"
                  :class="{ feedThumbnail: entry.platform === 'rss' }"
                  :src="entry.thumbnail"
                  alt=""
                  :draggable="canReorder ? 'false' : null"
                  @error.once="entry.platform === 'youtube' && handleThumbnailError(entry.channel)"
                />
                <ft-icon
                  v-else
                  class="channelThumbnail"
                  :class="{ feedThumbnail: entry.platform === 'rss' }"
                  :icon="entry.platform === 'rss' ? ['fas', 'rss'] : ['fas', 'circle-user']"
                />
              </component>
              <div class="channelText">
                <component
                  :is="enableChannelLinks && entry.route ? 'a' : 'span'"
                  class="channelName"
                  :tabindex="enableChannelLinks && entry.route ? null : -1"
                  :role="enableChannelLinks && entry.route ? null : 'group'"
                  :aria-label="entry.name"
                  dir="auto"
                  :title="entry.name"
                  :draggable="canReorder ? 'false' : null"
                  :href="enableChannelLinks && entry.route ? routeToHashHref(entry.route) : null"
                  :data-tab-title="entry.name"
                  @click="enableChannelLinks && entry.route && navigateChannelEntry($event, entry.route)"
                >
                  {{ entry.name }}
                </component>
                <span
                  v-if="entry.handle"
                  class="channelHandle"
                  dir="auto"
                  :title="entry.handle"
                >
                  {{ entry.handle }}
                </span>
                <span
                  v-if="isListView && showsGroupsOf(entry)"
                  class="channelGroups"
                >
                  <template v-if="groupsByChannelId.has(entry.key)">
                    <span
                      v-for="group in groupsByChannelId.get(entry.key).slice(0, SHOWN_GROUP_COUNT)"
                      :key="group.id"
                      class="groupChip"
                    >
                      <FtIcon
                        v-if="group.icon"
                        :icon="getGroupIconProp(group.icon)"
                        aria-hidden="true"
                      />
                      <bdi>{{ group.name }}</bdi>
                    </span>
                    <span
                      v-if="groupsByChannelId.get(entry.key).length > SHOWN_GROUP_COUNT"
                      class="groupChip"
                      :title="groupsByChannelId.get(entry.key).slice(SHOWN_GROUP_COUNT).map(group => group.name).join(', ')"
                    >
                      {{ t('Channels.More Groups', { count: groupsByChannelId.get(entry.key).length - SHOWN_GROUP_COUNT }) }}
                    </span>
                  </template>
                  <span
                    v-else
                    class="groupChip ungroupedChip"
                  >
                    {{ t('Subscription Groups.Ungrouped') }}
                  </span>
                </span>
                <span
                  v-if="!isListView && showLastUploads && lastUploads.has(entry.key)"
                  class="channelLastUpload"
                >
                  {{ $t('Channels.Last Upload', { time: getRelativeTimeFromDate(lastUploads.get(entry.key), true) }) }}
                </span>
                <span
                  v-if="selectedPlatform === 'all'"
                  class="channelPlatform"
                >
                  <FtIcon
                    :icon="platformOptionIcons[platformValues.indexOf(entry.platform)] ?? ['fas', 'globe']"
                    aria-hidden="true"
                  />
                  {{ platformNames[platformValues.indexOf(entry.platform)] ?? entry.platform }}
                </span>
              </div>
              <div
                v-if="isListView"
                class="channelStatus"
              >
                <span
                  class="activityStatus"
                  :class="`activity-${getActivityLevel(lastUploads.get(entry.key), statusNow)}`"
                >
                  <span
                    class="activityDot"
                    aria-hidden="true"
                  />
                  <time
                    v-if="lastUploads.has(entry.key)"
                    :datetime="new Date(lastUploads.get(entry.key)).toISOString()"
                    :title="formatDate(new Date(lastUploads.get(entry.key)), locale, dateFormat, { dateStyle: 'long' })"
                  >{{ $t('Channels.Last Upload', { time: getRelativeTimeFromDate(lastUploads.get(entry.key), true) }) }}</time>
                  <span v-else>{{ t('Channels.Last Upload Unknown') }}</span>
                </span>
                <span
                  v-if="refreshErrors.has(entry.key)"
                  class="refreshError"
                  :title="refreshErrors.get(entry.key).reasons"
                >
                  <FtIcon
                    :icon="['fas', 'triangle-exclamation']"
                    aria-hidden="true"
                  />
                  {{ refreshErrors.get(entry.key).unavailable ? t('Channel.This channel does not exist') : t('Channels.Refresh Failed') }}
                </span>
              </div>
              <div
                v-if="!hideUnsubscribeButton"
                class="unsubscribeContainer"
              >
                <template v-if="index < INITIAL_ACTION_BUTTON_COUNT || revealedChannelActions.has(entry.key)">
                  <ft-subscribe-button
                    v-if="entry.platform === 'youtube'"
                    :channel-id="entry.channel.id"
                    :channel-name="entry.channel.name"
                    :channel-thumbnail="entry.channel.thumbnail"
                    :channel-handle="entry.channel.handle"
                    :open-dropdown-on-subscribe="false"
                  />
                  <!-- Like channels on other platforms, a feed stops being followed from its button -->
                  <FtButton
                    v-else-if="entry.platform === 'rss'"
                    :label="t('Subscriptions.Platforms.Following')"
                    :icon="['fas', 'check']"
                    theme="primary"
                    variant="tonal"
                    @click="removeRssFeeds(new Set([entry.channel.id]), t)"
                  />
                  <PlatformFollowButton
                    v-else
                    :platform="entry.platform"
                    :channel-id="entry.channel.id"
                  />
                </template>
              </div>
            </div>
          </component>
        </template>
      </div>
      <FtAutoLoadNextPageWrapper
        v-if="showsChannelList && hasMoreChannels"
        :key="channelPage"
        @load-next-page="channelPage++"
      >
        <ft-flex-box>
          <FtButton
            :label="$t('Channels.Load More Channels')"
            :icon="['fas', 'arrow-down']"
            background-color="var(--primary-color)"
            text-color="var(--text-with-main-color)"
            @click="loadMoreChannels"
          />
        </ft-flex-box>
      </FtAutoLoadNextPageWrapper>
    </ft-card>
    <FtPrompt
      v-if="showUnsubscribePrompt"
      autosize
      :label="t('Channel.Unsubscribe')"
      :extra-labels="unsubscribePromptMessages"
      :option-names="[t('Channel.Unsubscribe'), t('Cancel')]"
      :option-values="['unsubscribe', 'cancel']"
      :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
      is-first-option-destructive
      @click="answerUnsubscribePrompt"
    />
    <FtSubscriptionGroupPrompt
      v-if="showGroupsPrompt"
      :channel-ids="selectedIdList"
      :description="selectedCountText"
      @changed="markGroupsChanged"
      @close="closeGroupsPrompt"
    />
    <FtSubscriptionSettingsPrompt
      v-if="showSettingsPrompt"
      :channel-ids="selectedIdList"
      :description="selectedCountText"
      @close="showSettingsPrompt = false"
    />
  </div>
</template>

<script setup>
import FtRetryImage from '../../components/FtRetryImage.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, shallowRef, watch, useTemplateRef, TransitionGroup } from 'vue'
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from 'vue-router'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtCheckboxList from '../../components/FtCheckboxList/FtCheckboxList.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtLibraryHeader from '../../components/FtLibraryHeader.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtSubscribeButton from '../../components/FtSubscribeButton/FtSubscribeButton.vue'
import FtSubscriptionGroupBar from '../../components/FtSubscriptionGroupBar/FtSubscriptionGroupBar.vue'
import FtSubscriptionGroupEditor from '../../components/FtSubscriptionGroupEditor/FtSubscriptionGroupEditor.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import PlatformFollowButton from '../../components/PlatformFollowButton/PlatformFollowButton.vue'
import { invidiousGetChannelInfo, youtubeImageUrlToInvidious, invidiousImageUrlToInvidious } from '../../helpers/api/invidious'
import { getLocalChannel, getOriginalChannelName, parseLocalChannelHeader } from '../../helpers/api/local'
import { mapConcurrently } from '../../helpers/concurrent-map'
import { vFirstVisible } from '../../helpers/firstVisible'
import { useListPagination } from '../../composables/useListPagination'
import { usePlaylistDrag } from '../../composables/usePlaylistDrag'
import { useSortMenu } from '../../composables/useSortMenu'
import { useSwappedSelectFocus } from '../../composables/useSwappedSelectFocus'
import { getIconForSortPreference, getRelativeTimeFromDate, showToast, throttle } from '../../helpers/utils'
import { formatDate } from '../../helpers/dateFormat'
import { getGroupIconProp } from '../../helpers/groups'
import { formatInactivityPeriod, getActivityLevel, getPlatformLastUploads, getRssFeedLastItems, INACTIVITY_PERIODS, isInactive, loadYouTubeLastUploads } from '../../helpers/lastUploads'
import { isProfileSubscribed, subscribeToChannel, unsubscribeFromChannels } from '../../helpers/channel-subscriptions'
import { subscriptionChannelErrors } from '../../helpers/subscriptionRefreshErrors'
import { listsSubscriptionChannelError } from '../../helpers/subscription-channels'
import { onLastUploadChange } from '../../helpers/channelIndex'
import { defineSearchFields, filterBySearch } from '../../helpers/localSearch'
import {
  followPlatformChannel,
  getFollowedChannels,
  PlatformChannelInputError,
  platformFeed,
  platformFeedCacheLoaded,
  platformFeedFailedChannels
} from '../../helpers/platformFeed'
import { enabledPlatforms, findEnabledPlatformChannel } from '../../helpers/enabledPlatforms'
import { rssFeedCacheLoaded, rssFeedErrors, rssFeedItems } from '../../helpers/rssFeeds'
import { followRssFeed, removeRssFeeds } from '../../helpers/rssFeedActions'
import { getRssFeedLinkAttributes } from '../../helpers/rssFeedLinks'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { checkYoutubeChannelId, loadChannelSummary } from '../../helpers/channels'
import { isYouTubeHostname } from '../../../youTubeHostname.js'
import { getPlatformChannelKey, getPlatformChannelRoute, PLATFORM_ICONS, PLATFORM_METADATA } from '../../../platforms/routes'
import {
  getGroupsByChannelId,
  SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS as SORT_BY_OPTIONS,
  sortSubscribedChannels,
  UNGROUPED_SUBSCRIPTION_GROUP_ID
} from '../../helpers/subscription-groups'
import { moveItemByVisibleOffset } from '../../../orderedItems'
import { useI18n } from 'vue-i18n'
import store from '../../store/index'
import { useTabContext } from '../../tabs/TabContext'

const FtSubscriptionGroupPrompt = defineAsyncComponent(() => import('../../components/FtSubscriptionGroupPrompt/FtSubscriptionGroupPrompt.vue'))
const FtSubscriptionSettingsPrompt = defineAsyncComponent(() => import('../../components/FtSubscriptionSettingsPrompt/FtSubscriptionSettingsPrompt.vue'))

const route = useRoute()
const { isTabPresented } = useTabContext()
const router = useRouter()

/**
 * Converts a route location into a hash href without instantiating a Vue
 * RouterLink component and route-table lookup for every channel card.
 * @param {string | { path?: string, query?: Record<string, unknown> } | null} routeLocation
 */
function routeToHashHref(routeLocation) {
  if (!routeLocation) return null
  if (typeof routeLocation === 'string') return `#${routeLocation}`
  const path = routeLocation.path ?? ''
  const query = routeLocation.query
  if (!query) return `#${path}`
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value == null) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item != null) params.append(key, String(item))
      }
    } else {
      params.set(key, String(value))
    }
  }
  const qs = params.toString()
  return qs ? `#${path}?${qs}` : `#${path}`
}

/**
 * @param {MouseEvent} event
 * @param {import('vue-router').RouteLocationRaw} routeLocation
 */
function navigateChannelEntry(event, routeLocation) {
  if (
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
  router.push(routeLocation)
}
const { locale, t } = useI18n()

const re = {
  url: /(.+=\w)\d+(.+)/,
  ivToYt: /^.+ggpht\/(.+)/
}
const ytBaseURL = 'https://yt3.ggpht.com'
const thumbnailSize = 176
const channelsPerPage = 50
const INITIAL_ACTION_BUTTON_COUNT = 20
/** @type {import('vue').ShallowRef<Set<string>>} */
const revealedChannelActions = shallowRef(new Set())
/** @type {Set<string>} */
const pendingRevealedChannelActions = new Set()
let revealChannelActionsScheduled = false

/** @param {string} key */
function revealChannelActions(key) {
  if (revealedChannelActions.value.has(key) || pendingRevealedChannelActions.has(key)) return
  pendingRevealedChannelActions.add(key)
  if (revealChannelActionsScheduled) return
  revealChannelActionsScheduled = true
  queueMicrotask(() => {
    revealChannelActionsScheduled = false
    if (pendingRevealedChannelActions.size === 0) return
    const next = new Set(revealedChannelActions.value)
    for (const pendingKey of pendingRevealedChannelActions) next.add(pendingKey)
    pendingRevealedChannelActions.clear()
    revealedChannelActions.value = next
  })
}
const channelsContainer = useTemplateRef('channelsContainer')
let errorCount = 0
/** @type {Set<ReturnType<typeof setTimeout>>} */
const thumbnailRetryTimers = new Set()
/** @type {Set<string>} */
const pendingThumbnailChannelIds = new Set()

const query = ref('')
const failedThumbnailUrls = ref(new Set())
/** Failures collected until the next frame, which publishes them together. */
const newFailedThumbnailUrls = new Set()
let failedThumbnailFrame = null
/** Refreshed channel details, saved together instead of once per channel. */
let refreshedChannels = []
let refreshedChannelsTimer = null

/** @type {import('vue').ComputedRef<object>} */
const activeProfile = computed(() => {
  return store.getters.getActiveProfile
})

/** @type {import('vue').ComputedRef<string>} */
const activeProfileId = computed(() => {
  return activeProfile.value._id
})

/** @type {import('vue').ComputedRef<Array>} */
const activeProfileSubscriptions = computed(() => {
  return activeProfile.value.subscriptions
})

const hasSubscriptionGroups = computed(() => store.getters.getSubscriptionGroupList.length > 0)
const showGroupEditor = ref(false)
const groupBar = useTemplateRef('groupBar')
const newGroupButton = useTemplateRef('newGroupButton')

// Deleting the last group removes the bar and the editor in it, so the
// heading button takes the focus they had.
watch(hasSubscriptionGroups, async (hasGroups, hadGroups) => {
  if (hasGroups || !hadGroups) return
  await nextTick()
  if (document.activeElement === null || document.activeElement === document.body) {
    newGroupButton.value?.$el.querySelector('button')?.focus()
  }
}, { flush: 'post' })

let createdGroupId = null

/** @param {string} groupId */
function selectCreatedGroup(groupId) {
  store.dispatch('selectSubscriptionGroup', groupId)
  createdGroupId = groupId
}

/**
 * The heading button that opened the editor is gone once the first group
 * exists, so the new group's tab takes focus. The page is inert until the
 * editor closes.
 */
async function closeGroupEditor() {
  showGroupEditor.value = false
  const groupId = createdGroupId
  createdGroupId = null
  if (groupId === null) return
  await nextTick()
  groupBar.value?.focusTab(groupId)
}

// Groups can hold any subscription, even while the active profile is empty.
const hasSubscriptions = computed(() => store.getters.getSubscriptionRootProfile.subscriptions.length > 0)

/** @type {import('vue').ComputedRef<string | null>} */
const activeGroupId = computed(() => {
  return store.getters.getActiveSubscriptionGroupId
})

/** @type {import('vue').ComputedRef<Array>} */
const activeSubscriptionList = computed(() => {
  return store.getters.getActiveGroupSubscriptions
})

const CHANNELS_PLATFORM_STORAGE_KEY = 'channelsPlatform'
// Feeds are listed like the channels of a platform, as their items play through yt-dlp too
const rssFeedsEnabled = computed(() => supportsYtDlp && store.getters.getEnableRssFeeds)
/** @type {import('vue').ComputedRef<import('../../helpers/rssFeeds').RssFeed[]>} */
const rssFeeds = computed(() => rssFeedsEnabled.value ? store.getters.getFollowedRssFeeds : [])
/** Whether the list has more than YouTube channels to choose from */
const hasOtherSources = computed(() => enabledPlatforms.value.length > 0 || rssFeedsEnabled.value)
const platformValues = computed(() => [
  'all',
  'youtube',
  ...enabledPlatforms.value.map(platform => platform.id),
  ...(rssFeedsEnabled.value ? ['rss'] : [])
])
const platformOptionIcons = computed(() => [
  ['fas', 'globe'],
  ['fab', 'youtube'],
  ...enabledPlatforms.value.map(platform => PLATFORM_ICONS[platform.id]),
  ...(rssFeedsEnabled.value ? [['fas', 'rss']] : [])
])
const platformNames = computed(() => [
  t('Subscriptions.Platforms.All Platforms'),
  'YouTube',
  ...enabledPlatforms.value.map(platform => platform.name),
  ...(rssFeedsEnabled.value ? [t('Settings.Subscription Settings.RSS Feeds')] : [])
])

// The last platform shown stays selected for later visits, like on the search page
/** @type {import('vue').ComputedRef<string>} */
// Read once, so a choice made in another tab doesn't switch this page
const storedPlatform = localStorage.getItem(CHANNELS_PLATFORM_STORAGE_KEY)
const selectedPlatform = computed(() => {
  if (!hasOtherSources.value) return 'youtube'
  const requested = route.query.platform ?? storedPlatform
  return platformValues.value.includes(requested) ? requested : 'youtube'
})
const selectedPlatformName = computed(() => platformNames.value[platformValues.value.indexOf(selectedPlatform.value)])
const platformOptions = computed(() => platformValues.value.map((value, index) => ({
  label: platformNames.value[index],
  value,
  icon: platformOptionIcons.value[index],
  active: value === selectedPlatform.value
})))
const platformMobileActions = computed(() => platformOptions.value.map(({ label, value, icon, active }) => ({
  label,
  icon: active ? ['fas', 'check'] : icon,
  type: 'radio',
  checked: active,
  enabled: true,
  run: () => changePlatform(value)
})))

const restorePlatformFocus = useSwappedSelectFocus(useTemplateRef('platformControl'), useTemplateRef('platformButton'), 'platformMenu')

/**
 * @param {string} platform
 */
function changePlatform(platform) {
  localStorage.setItem(CHANNELS_PLATFORM_STORAGE_KEY, platform)
  // From the current text, as a replace for clearing it can still be pending
  const { searchQueryText: _, ...otherQuery } = route.query
  router.replace({
    name: 'subscribedChannels',
    query: { ...otherQuery, platform, ...(query.value === '' ? {} : { searchQueryText: query.value }) },
    state: { preserveScroll: true }
  })
}

const SORT_BY_VALUES = Object.values(SORT_BY_OPTIONS)
// Only YouTube subscriptions have a custom order. The platforms keep their
// channels in separate lists, so All Platforms can't tell which came last, and
// feeds keep the order they were arranged in instead.
const sortByValues = computed(() => {
  switch (selectedPlatform.value) {
    case 'youtube':
      return SORT_BY_VALUES
    case 'all':
    case 'rss':
      return SORT_BY_VALUES.filter(value => value !== SORT_BY_OPTIONS.Custom && value !== SORT_BY_OPTIONS.RecentlyAdded)
    default:
      return SORT_BY_VALUES.filter(value => value !== SORT_BY_OPTIONS.Custom)
  }
})

const sortByNames = computed(() => {
  const names = {
    [SORT_BY_OPTIONS.NameAscending]: t('User Playlists.Sort By.NameAscending'),
    [SORT_BY_OPTIONS.NameDescending]: t('User Playlists.Sort By.NameDescending'),
    [SORT_BY_OPTIONS.Custom]: t('Playlist.Sort By.Custom'),
    [SORT_BY_OPTIONS.LastUploadNewest]: t('Channels.Sort By.Last Upload Newest'),
    [SORT_BY_OPTIONS.LastUploadOldest]: t('Channels.Sort By.Last Upload Oldest'),
    [SORT_BY_OPTIONS.RecentlyAdded]: t('Channels.Sort By.Recently Added'),
  }
  return sortByValues.value.map(value => names[value])
})

/** @type {import('vue').ComputedRef<string>} a SORT_BY_OPTIONS value */
const sortBy = computed(() => {
  const value = store.getters.getSubscribedChannelsSortBy
  return sortByValues.value.includes(value) ? value : SORT_BY_OPTIONS.NameAscending
})

function updateSortBy(value) {
  store.dispatch('updateSubscribedChannelsSortBy', value)
}

const sortIcon = computed(() => getIconForSortPreference(sortBy.value))
const sortedByName = computed(() => sortBy.value === SORT_BY_OPTIONS.NameAscending || sortBy.value === SORT_BY_OPTIONS.NameDescending)
const sortedByLastUpload = computed(() => sortBy.value === SORT_BY_OPTIONS.LastUploadNewest || sortBy.value === SORT_BY_OPTIONS.LastUploadOldest)

// The column headers sort by their column, and reverse the order when sorted by it already
function sortByNameColumn() {
  updateSortBy(sortBy.value === SORT_BY_OPTIONS.NameAscending ? SORT_BY_OPTIONS.NameDescending : SORT_BY_OPTIONS.NameAscending)
}

function sortByActivityColumn() {
  updateSortBy(sortBy.value === SORT_BY_OPTIONS.LastUploadNewest ? SORT_BY_OPTIONS.LastUploadOldest : SORT_BY_OPTIONS.LastUploadNewest)
}

const VIEW_STORAGE_KEY = 'channelsView'

function readListView() {
  // Blocked site storage throws, which must not break the page
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'list'
  } catch {
    return false
  }
}

/** The list shows the channels in rows with their groups and activity, and lets several be changed together */
const isListView = ref(readListView())

function toggleListView() {
  isListView.value = !isListView.value
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, isListView.value ? 'list' : 'grid')
  } catch (error) {
    console.error('Failed to save the channel view', error)
  }
}

/**
 * When each channel last uploaded, by entry key, see helpers/lastUploads.js
 * @type {import('vue').ShallowRef<Map<string, number>>}
 */
const lastUploads = shallowRef(new Map())
/** When the last uploads loaded, which the activity levels count from */
const statusNow = ref(Date.now())

/** Shows channels without uploads for this many days, or every channel with 0 */
const inactiveFor = computed(() => {
  const days = Number(route.query.inactiveFor)
  return INACTIVITY_PERIODS.includes(days) ? days : 0
})
const activityValues = ['0', ...INACTIVITY_PERIODS.map(String)]
const activityNames = computed(() => [
  t('Channels.Any Activity'),
  ...INACTIVITY_PERIODS.map(days => t('Channels.Inactive For', { period: formatInactivityPeriod(days, locale.value) })),
])

// Matches the phone breakpoint of SubscribedChannels.css

const { options: activityOptions, mobileActions: activityMobileActions } = useSortMenu(activityValues, activityNames, () => String(inactiveFor.value), changeInactiveFor)

/** @param {string} value */
function changeInactiveFor(value) {
  const { inactiveFor: _, ...otherQuery } = route.query
  router.replace({
    name: 'subscribedChannels',
    query: { ...otherQuery, ...(value === '0' ? {} : { inactiveFor: value }) },
    state: { preserveScroll: true }
  })
}

const showLastUploads = computed(() => isListView.value || inactiveFor.value > 0 || sortedByLastUpload.value)

/** The shown YouTube channels, set once the list paginates */
const shownYouTubeIds = shallowRef([])

// Sorting and filtering by activity need every channel's last upload, the
// list only those of the rows it shows.
const lastUploadChannelIds = computed(() => inactiveFor.value > 0 || sortedByLastUpload.value
  ? [...new Set([...activeProfileSubscriptions.value, ...store.getters.getSubscriptionRootProfile.subscriptions].map(channel => channel.id))]
  : shownYouTubeIds.value)

// Counts the channel index saves, in any window, that changed a listed channel's last upload
const savedLastUploadChanges = ref(0)
const lastUploadChannelIdSet = computed(() => new Set(lastUploadChannelIds.value))
const stopLastUploadChanges = onLastUploadChange((channelId) => {
  if (lastUploadChannelIdSet.value.has(channelId)) savedLastUploadChanges.value++
})
onBeforeUnmount(stopLastUploadChanges)

/** Changes when the loaded feeds, a refresh of them, or the channel index may change a last upload */
function lastUploadSources() {
  const { videoCache, shortsCache, liveCache } = store.state.subscriptionCache
  return [
    store.getters.getSubscriptionCacheReady,
    platformFeed.value,
    rssFeedsEnabled.value,
    rssFeedItems.value,
    savedLastUploadChanges.value,
    ...lastUploadChannelIds.value.flatMap(id => [videoCache[id]?.timestamp, shortsCache[id]?.timestamp, liveCache[id]?.timestamp]),
  ]
}

// A feed refresh updates the channels one at a time, and each reload reads
// every listed channel, so reload at most once a second, and only while shown.
const LAST_UPLOADS_RELOAD_INTERVAL_MS = 1000
let lastUploadsRequest = 0
let lastUploadsTimer = null
let lastUploadsLoadedAt = -Infinity
let lastUploadsStale = false

async function reloadLastUploads() {
  lastUploadsTimer = null
  if (isTabPresented && !isTabPresented.value) {
    lastUploadsStale = true
    return
  }
  lastUploadsStale = false
  lastUploadsLoadedAt = performance.now()
  const request = ++lastUploadsRequest
  const [youtube] = await Promise.all([
    loadYouTubeLastUploads(lastUploadChannelIds.value),
    // Startup reads the cached items of other platforms and of the feeds only when needed
    platformFeedCacheLoaded.then(() => {}, () => {}),
    rssFeedsEnabled.value ? rssFeedCacheLoaded.then(() => {}, () => {}) : null,
  ])
  if (request === lastUploadsRequest) {
    statusNow.value = Date.now()
    const feeds = rssFeedsEnabled.value ? [...getRssFeedLastItems()].map(([url, time]) => [rssFeedKey(url), time]) : []
    lastUploads.value = new Map([...youtube, ...getPlatformLastUploads(), ...feeds])
  }
}

watch(() => showLastUploads.value && lastUploadSources(), (needed) => {
  if (!needed || lastUploadsTimer !== null) return
  const wait = Math.max(0, lastUploadsLoadedAt + LAST_UPLOADS_RELOAD_INTERVAL_MS - performance.now())
  if (wait === 0) {
    reloadLastUploads()
  } else {
    lastUploadsTimer = setTimeout(reloadLastUploads, wait)
  }
}, { immediate: true })

watch(() => isTabPresented?.value, (presented) => {
  if (presented && lastUploadsStale && showLastUploads.value) reloadLastUploads()
})

onBeforeUnmount(() => clearTimeout(lastUploadsTimer))

const collator = computed(() => new Intl.Collator([locale.value, 'en'], { sensitivity: 'base', numeric: true }))

/** @type {import('vue').Ref<string[] | null>} Order shown while dragging, saved on drop */
const tempCustomOrder = ref(null)

// The entries resolve thumbnails while the list paginates during setup
/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => {
  return store.getters.getBackendPreference
})

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => {
  return store.getters.getCurrentInvidiousInstanceUrl
})

// Rewritten URLs depend only on the backend and instance, so each original is
// rewritten once per configuration rather than on every list update.
const thumbnailURLCache = computed(() => ({
  backend: backendPreference.value,
  instance: currentInvidiousInstanceUrl.value,
  /** @type {Map<string, string | null>} */
  urls: new Map()
}))

/**
 * @typedef {object} ChannelEntry
 * @property {string} key
 * @property {string} platform `youtube` or the ID of another platform
 * @property {{ id: string, name: string, handle?: string, thumbnail?: string }} channel
 * @property {string} name
 * @property {string | null} handle
 * @property {string | null} thumbnail
 * @property {string | import('vue-router').RouteLocationRaw | null} route null for feeds while the RSS tab is hidden
 */

/**
 * @param {{ id: string, name: string, handle?: string, thumbnail?: string }} channel
 * @returns {ChannelEntry}
 */
function youtubeEntry(channel) {
  return {
    key: channel.id,
    platform: 'youtube',
    channel,
    name: channel.name,
    handle: typeof channel.handle === 'string' ? channel.handle : null,
    // Failed thumbnails are checked while rendering, so a broken image does not
    // sort and rebuild every entry again.
    thumbnail: thumbnailURL(channel.thumbnail),
    route: `/channel/${channel.id}`
  }
}

/**
 * @param {import('../../helpers/platformFeed').FollowedChannel} channel
 * @returns {ChannelEntry}
 */
function platformEntry(channel) {
  return {
    key: getPlatformChannelKey(channel),
    platform: channel.platform,
    channel,
    name: channel.name,
    handle: null,
    thumbnail: channel.avatar || null,
    route: getPlatformChannelRoute(channel.platform, channel.id)
  }
}

/**
 * Like inactivity notifications, feeds are keyed by their address.
 * @param {string} url
 */
function rssFeedKey(url) {
  return `rss:${url}`
}

/**
 * @param {import('../../helpers/rssFeeds').RssFeed} feed
 * @returns {ChannelEntry}
 */
function rssEntry(feed) {
  const name = feed.title || feed.url
  return {
    key: rssFeedKey(feed.url),
    platform: 'rss',
    channel: { id: feed.url, name },
    name,
    handle: null,
    thumbnail: feed.avatar || null,
    // Feeds have no page, so they open their items in the RSS tab
    route: getRssFeedLinkAttributes(feed.url)?.to ?? null
  }
}

/**
 * The channels of the selected platform, before searching. Groups only hold
 * YouTube subscriptions, so the other views list the whole profile.
 * @type {import('vue').ComputedRef<ChannelEntry[]>}
 */
const activeChannelEntries = computed(() => {
  if (selectedPlatform.value === 'youtube') {
    return sortSubscribedChannels(
      activeSubscriptionList.value,
      sortBy.value,
      tempCustomOrder.value ?? store.getters.getSubscribedChannelsCustomOrderList,
      collator.value,
      channel => lastUploads.value.get(channel.id) ?? null
    ).map(youtubeEntry)
  }

  const followed = getFollowedChannels()
    .filter(channel => selectedPlatform.value === 'all' || channel.platform === selectedPlatform.value)
    .map(platformEntry)
  const feeds = selectedPlatform.value === 'all' || selectedPlatform.value === 'rss' ? rssFeeds.value.map(rssEntry) : []
  const entries = selectedPlatform.value === 'all'
    ? [...activeProfileSubscriptions.value.map(youtubeEntry), ...followed, ...feeds]
    : [...followed, ...feeds]
  return sortSubscribedChannels(entries, sortBy.value, [], collator.value, entry => lastUploads.value.get(entry.key) ?? null)
})

// Channels are added by the address of their page, on YouTube as on the
// other platforms. Channel names never start like this, so the text isn't searched for.
const queryIsAddress = computed(() => /^https?:\/\//i.test(query.value.trim()))

const isAdding = ref(false)
const searchInputProps = computed(() => ({
  placeholder: selectedPlatform.value === 'rss' ? t('Subscriptions.RSS Feeds.Search Or Paste Feed') : t('Subscriptions.Platforms.Search Or Paste Channel'),
  showActionButton: queryIsAddress.value,
  actionButtonLabel: selectedPlatform.value === 'rss' ? t('Subscriptions.RSS Feeds.Add Feed') : t('Subscriptions.Platforms.Add Channel'),
  forceActionButtonIconName: ['fas', 'plus'],
  disabled: isAdding.value
}))

const searchOpen = ref(false)
// Without channels to search, the field is where they're added, so it stays in
// sight. An empty group isn't filled from it.
watch(() => (selectedPlatform.value === 'youtube' ? activeProfileSubscriptions.value : activeChannelEntries.value).length === 0, empty => {
  if (empty) searchOpen.value = true
}, { immediate: true })

const showNewGroupButton = computed(() => selectedPlatform.value === 'youtube' && hasSubscriptions.value && !hasSubscriptionGroups.value)

/** @type {import('vue').ComputedRef<ChannelEntry[]>} */
const activityFilteredChannels = computed(() => {
  const now = Date.now()
  return inactiveFor.value > 0
    ? activeChannelEntries.value.filter(entry => isInactive(lastUploads.value.get(entry.key), inactiveFor.value, now))
    : activeChannelEntries.value
})

/** Whether the page lists channels rather than says why there are none */
const showsChannelList = computed(() => activeChannelEntries.value.length > 0 &&
  !(inactiveFor.value > 0 && activityFilteredChannels.value.length === 0))

/** The name and handle of channels, and their ID or a feed's address as typed */
const ENTRY_SEARCH_FIELDS = defineSearchFields(['name', 'handle'], { identifiers: [(/** @type {ChannelEntry} */ entry) => entry.channel.id] })

/** @type {import('vue').ComputedRef<ChannelEntry[]>} */
const channelList = computed(() => {
  const entries = activityFilteredChannels.value
  if (query.value === '' || queryIsAddress.value) {
    return entries
  }

  return filterBySearch(entries, query.value, ENTRY_SEARCH_FIELDS, { locale: locale.value })
})

const formattedCount = computed(() => new Intl.NumberFormat([locale.value, 'en']).format(channelList.value.length))
const countLabel = computed(() => t('Channels.Count', { number: formattedCount.value }, channelList.value.length))

const emptyMessage = computed(() => {
  if (selectedPlatform.value === 'youtube') {
    if (activeProfileSubscriptions.value.length === 0) return t('Channels.Empty')
    return activeGroupId.value === UNGROUPED_SUBSCRIPTION_GROUP_ID
      ? t('Subscription Groups.No Ungrouped Channels')
      : t('Subscription Groups.Empty Group')
  }
  if (selectedPlatform.value === 'rss') return t('Subscriptions.RSS Feeds.No Feeds')
  return selectedPlatform.value === 'all'
    ? t('Channels.Empty')
    : t('Subscriptions.Platforms.No Platform Channels', { platform: selectedPlatformName.value })
})

/** Whether the user uses only some of the other platforms, which texts listing them all would name */
const usesSomePlatforms = computed(() => enabledPlatforms.value.length < PLATFORM_METADATA.length)

/**
 * Lists platforms by name, like "Twitch and SoundCloud"
 * @param {string[]} names
 * @param {'conjunction' | 'disjunction'} type
 */
function formatPlatformNames(names, type) {
  return new Intl.ListFormat([locale.value, 'en'], { type }).format(names)
}

const emptyDescription = computed(() => {
  if (selectedPlatform.value === 'youtube') {
    return activeProfileSubscriptions.value.length === 0 ? t('Subscriptions.No Subscriptions Description') : ''
  }
  if (selectedPlatform.value === 'rss') return t('Subscriptions.RSS Feeds.Description', { rssHub: 'RSSHub' })
  if (selectedPlatform.value !== 'all') {
    return t('Subscriptions.Platforms.Platform Description', { platform: selectedPlatformName.value })
  }
  return usesSomePlatforms.value
    ? t('Subscriptions.Platforms.Platform Description', { platform: formatPlatformNames(enabledPlatforms.value.map(platform => platform.name), 'conjunction') })
    : t('Subscriptions.Platforms.Description')
})

/** Imports bring YouTube channels, which the all-platforms list includes */
const showsSubscriptionImport = computed(() => ['youtube', 'all'].includes(selectedPlatform.value) && activeProfileSubscriptions.value.length === 0)

function openSubscriptionImport() {
  store.commit('setSettingsWindowSection', { section: 'data', tab: 'data' })
  store.dispatch('showSettingsWindow')
}

const { page: channelPage, displayedItems: displayedChannels, hasMore: hasMoreChannels, loadMore: loadMoreChannels } = useListPagination(channelList, {
  pageSize: channelsPerPage,
  append: true,
  resetOn: [query, activeProfileId, activeGroupId, selectedPlatform],
  focusItem: index => channelsContainer.value?.querySelectorAll('.channel')[index]?.querySelector('.channelName')?.focus()
})

watch(displayedChannels, (entries) => {
  const ids = entries.filter(entry => entry.platform === 'youtube').map(entry => entry.key)
  const shown = shownYouTubeIds.value
  if (ids.length !== shown.length || ids.some((id, index) => id !== shown[index])) shownYouTubeIds.value = ids
}, { immediate: true })

const canReorder = computed(() => selectedPlatform.value === 'youtube' && sortBy.value === SORT_BY_OPTIONS.Custom && query.value === '' && inactiveFor.value === 0)

/** @type {import('vue').Ref<import('../../helpers/dragAndDrop').VideoData | null>} */
const draggedChannel = ref(null)

// The playlist drag events name the dragged item a video, here it's a channel.
const { dragVideo, moveDraggedVideo, afterDrag, pointerDragging, startPointerDrag, moveWithKeyboard } = usePlaylistDrag((event, ...args) => {
  switch (event) {
    case 'drag-video':
      draggedChannel.value = args[0]
      break
    case 'move-dragged-video':
      onMoveDraggedChannel(args[0], args[1])
      break
    case 'drag-video-end':
      onDragChannelEnd()
      break
    case 'move-video-up':
      moveChannel(args[0], index => index - 1)
      break
    case 'move-video-down':
      moveChannel(args[0], index => index + 1)
      break
    case 'move-video-to-the-top':
      moveChannel(args[0], () => 0)
      break
    case 'move-video-to-the-bottom':
      moveChannel(args[0], (_index, lastIndex) => lastIndex)
      break
  }
})

/** @param {{ id: string }} channel */
function channelDragData(channel) {
  return { videoId: channel.id, playlistItemId: null }
}

/** @param {{ id: string }} channel */
function channelDragHandlers(channel) {
  const channelData = channelDragData(channel)
  return {
    dragstart: (event) => {
      // Links and images start their own drags, only the card itself reorders
      if (event.target === event.currentTarget) dragVideo(event, channelData)
    },
    dragover: event => event.preventDefault(),
    dragenter: () => {
      if (draggedChannel.value === null) return
      // Coming back to the dragged card allows moving onto the previous target again
      if (channel.id === draggedChannel.value.videoId) lastNativeDragTargetId = null
      moveDraggedVideo(channelData, draggedChannel.value)
    },
    dragend: afterDrag
  }
}

/**
 * The saved order plus any channels missing from it, so moving a channel
 * within a group or profile keeps the position of every other channel.
 * @returns {string[]}
 */
function getFullCustomOrder() {
  const order = tempCustomOrder.value ?? store.getters.getSubscribedChannelsCustomOrderList
  const orderedIds = new Set(order)
  const missingChannels = store.getters.getSubscriptionRootProfile.subscriptions.filter(channel => !orderedIds.has(channel.id))
  return [
    ...order,
    ...sortSubscribedChannels(missingChannels, SORT_BY_OPTIONS.NameAscending, [], collator.value).map(channel => channel.id)
  ]
}

/**
 * @param {string} channelId
 * @param {(index: number, lastIndex: number) => number} getTargetIndex
 */
async function moveChannel(channelId, getTargetIndex) {
  const visibleIds = channelList.value.map(entry => entry.key)
  const index = visibleIds.indexOf(channelId)
  const targetIndex = getTargetIndex(index, visibleIds.length - 1)
  if (index === -1 || targetIndex === index || targetIndex < 0 || targetIndex >= visibleIds.length) return

  const order = moveItemByVisibleOffset(getFullCustomOrder(), visibleIds, channelId, targetIndex - index)
  // Keep the moved channel rendered, so its handle keeps focus past the loaded page.
  channelPage.value = Math.max(channelPage.value, Math.floor(targetIndex / channelsPerPage))
  // Show the move before the setting is saved, so repeated keys build on it.
  tempCustomOrder.value = order
  await store.dispatch('updateSubscribedChannelsCustomOrder', order)
  if (tempCustomOrder.value === order) tempCustomOrder.value = null
}

/**
 * @param {import('../../helpers/dragAndDrop').VideoData} target
 * @param {import('../../helpers/dragAndDrop').VideoData} source
 */
function moveDraggedChannelTemporarily(target, source) {
  pendingNativeDragMove = null
  // The cards glide after a move, so the cursor can enter the same target again.
  // Moving onto it twice would undo the first move. Pointer drags track this themselves.
  if (!source.pointerDragging && target.videoId === lastNativeDragTargetId) return
  const ids = getFullCustomOrder()
  const targetIndex = ids.indexOf(target.videoId)
  const sourceIndex = ids.indexOf(source.videoId)
  if (targetIndex === -1 || sourceIndex === -1) return

  ids.splice(sourceIndex, 1)
  ids.splice(targetIndex, 0, source.videoId)
  tempCustomOrder.value = ids
  lastNativeDragTargetId = target.videoId
}

/** @type {string | null} Channel the natively dragged card last moved onto */
let lastNativeDragTargetId = null

/** @type {Parameters<typeof moveDraggedChannelTemporarily> | null} Latest native target skipped by the throttle */
let pendingNativeDragMove = null

// Native drags fire repeatedly while cards animate, so wait between moves. The
// cursor can stop on a target skipped by the wait, so show that one afterwards.
const moveDraggedChannelTemporarilyThrottled = throttle((target, source) => {
  moveDraggedChannelTemporarily(target, source)
  const drag = draggedChannel.value
  setTimeout(() => {
    if (draggedChannel.value === drag && pendingNativeDragMove !== null) {
      moveDraggedChannelTemporarily(...pendingNativeDragMove)
    }
  }, 100)
}, 100)

/**
 * @param {import('../../helpers/dragAndDrop').VideoData} target
 * @param {import('../../helpers/dragAndDrop').VideoData} source
 */
function onMoveDraggedChannel(target, source) {
  // Pointer drags already wait for transitions and flush their final target.
  if (source.pointerDragging) {
    moveDraggedChannelTemporarily(target, source)
  } else {
    pendingNativeDragMove = [target, source]
    moveDraggedChannelTemporarilyThrottled(target, source)
  }
}

async function onDragChannelEnd() {
  if (pendingNativeDragMove != null) moveDraggedChannelTemporarily(...pendingNativeDragMove)
  lastNativeDragTargetId = null
  draggedChannel.value = null
  if (tempCustomOrder.value != null) {
    const order = tempCustomOrder.value
    await store.dispatch('updateSubscribedChannelsCustomOrder', order)
    if (tempCustomOrder.value === order) tempCustomOrder.value = null
  }
}

/** @type {import('vue').ComputedRef<boolean>} */
const hideUnsubscribeButton = computed(() => {
  return store.getters.getHideUnsubscribeButton
})

// region list view

/** How many groups a row names before the rest are counted */
const SHOWN_GROUP_COUNT = 3

/** Looked up for the shown rows only, so group edits don't sort the whole list again */
const groupsByChannelId = computed(() => getGroupsByChannelId(store.getters.getSubscriptionGroupList))

/**
 * Only YouTube subscriptions are in groups. The Ungrouped tab doesn't repeat
 * that each channel is ungrouped; All Platforms lists every channel regardless of it.
 * @param {ChannelEntry} entry
 */
function showsGroupsOf(entry) {
  return entry.platform === 'youtube' && hasSubscriptionGroups.value &&
    !(selectedPlatform.value === 'youtube' && activeGroupId.value === UNGROUPED_SUBSCRIPTION_GROUP_ID)
}

const dateFormat = computed(() => store.getters.getDateFormat)

/**
 * The channels whose last refresh failed, as the error boxes of the feeds list them
 * @type {import('vue').ComputedRef<Map<string, { reasons: string, unavailable: boolean }>>}
 */
const refreshErrors = computed(() => {
  const errors = new Map()
  if (!isListView.value) return errors
  const channels = new Map(activeProfileSubscriptions.value.map(channel => [channel.id, channel]))
  for (const [channelId, feedErrors] of subscriptionChannelErrors) {
    const channel = channels.get(channelId)
    if (channel === undefined) continue
    const shown = Object.entries(feedErrors).filter(([feed, error]) => error !== undefined && listsSubscriptionChannelError(channel, feed))
    if (shown.length === 0) continue
    errors.set(channelId, {
      reasons: [...new Set(shown.flatMap(([, error]) => error.reasons))].join('\n'),
      unavailable: shown.some(([, error]) => error.unavailable)
    })
  }
  for (const key of platformFeedFailedChannels.value) errors.set(key, { reasons: '', unavailable: false })
  for (const url of rssFeedErrors.value) errors.set(rssFeedKey(url), { reasons: '', unavailable: false })
  return errors
})

/**
 * The selected YouTube channels by ID. The selection stays while searching
 * and filtering, so channels can be gathered from several searches.
 * @type {import('vue').ShallowRef<Set<string>>}
 */
const selectedIds = shallowRef(new Set())
const selectedIdList = computed(() => [...selectedIds.value])
/** The channel that a Shift+click selects the channels from */
let selectionAnchor = null
/** Whether the click that toggles a row's checkbox held Shift */
let selectsRange = false

/** @param {MouseEvent} event */
function rememberRangeClick(event) {
  selectsRange = event.shiftKey
}

const selectedCountText = computed(() => t('Profile.{number} selected', { number: selectedIds.value.size }))

/** The shown rows that can be selected */
const selectableEntries = computed(() => isListView.value ? channelList.value.filter(entry => entry.platform === 'youtube') : [])

/** @type {import('vue').ComputedRef<boolean | 'mixed'>} */
const allShownSelectedState = computed(() => {
  const count = selectableEntries.value.filter(entry => selectedIds.value.has(entry.key)).length
  if (count === 0) return false
  return count === selectableEntries.value.length || 'mixed'
})

function clearSelection() {
  selectedIds.value = new Set()
  selectionAnchor = null
}

function toggleAllShown() {
  if (allShownSelectedState.value === true) {
    const shown = new Set(selectableEntries.value.map(entry => entry.key))
    selectedIds.value = new Set([...selectedIds.value].filter(id => !shown.has(id)))
  } else {
    selectedIds.value = new Set([...selectedIds.value, ...selectableEntries.value.map(entry => entry.key)])
  }
}

/**
 * @param {string} channelId
 * @param {boolean} range whether to also change the channels since the last one clicked, as Shift+click does
 */
function toggleSelection(channelId, range) {
  const selected = !selectedIds.value.has(channelId)
  const next = new Set(selectedIds.value)
  const keys = selectableEntries.value.map(entry => entry.key)
  const from = range && selectionAnchor !== null ? keys.indexOf(selectionAnchor) : -1
  const to = keys.indexOf(channelId)
  const changed = from === -1 || to === -1 ? [channelId] : keys.slice(Math.min(from, to), Math.max(from, to) + 1)
  for (const key of changed) {
    if (selected) {
      next.add(key)
    } else {
      next.delete(key)
    }
  }
  selectedIds.value = next
  selectionAnchor = channelId
}

// Channels unsubscribed elsewhere leave the selection. Another profile has other channels.
watch(activeProfileSubscriptions, (subscriptions) => {
  if (selectedIds.value.size === 0) return
  const subscribed = new Set(subscriptions.map(channel => channel.id))
  const kept = [...selectedIds.value].filter(id => subscribed.has(id))
  if (kept.length !== selectedIds.value.size) selectedIds.value = new Set(kept)
})
watch([activeProfileId, isListView], clearSelection)
watch(selectedPlatform, (platform) => {
  if (platform !== 'youtube' && platform !== 'all') clearSelection()
})

const showGroupsPrompt = ref(false)
const showSettingsPrompt = ref(false)
const showUnsubscribePrompt = ref(false)
let groupsChanged = false

function markGroupsChanged() {
  groupsChanged = true
}

// Channels added to or removed from groups can leave the shown group, so
// they'd stay selected out of sight
function closeGroupsPrompt() {
  showGroupsPrompt.value = false
  if (groupsChanged) clearSelection()
  groupsChanged = false
}

// The header's checkbox selects all shown channels
const bulkActions = computed(() => [
  { id: 'selectNone', label: t('Profile.Select None'), icon: ['fas', 'xmark'], run: clearSelection },
  { id: 'groups', label: t('Subscription Groups.Groups'), icon: ['fas', 'layer-group'], run: () => { showGroupsPrompt.value = true } },
  { id: 'settings', label: t('Channel.Subscription settings'), icon: ['fas', 'sliders'], run: () => { showSettingsPrompt.value = true } },
  ...(hideUnsubscribeButton.value
    ? []
    : [{ id: 'unsubscribe', label: t('Channel.Unsubscribe'), icon: ['fas', 'trash'], destructive: true, run: () => { showUnsubscribePrompt.value = true } }]),
])

/** Selected channels that the search, filters or the group hide, which the confirmation warns about */
const hiddenSelectedCount = computed(() => {
  const shown = new Set(channelList.value.map(entry => entry.key))
  return selectedIdList.value.filter(id => !shown.has(id)).length
})

const unsubscribePromptMessages = computed(() => [
  t('Channels.Unsubscribe Selected Prompt', { count: selectedIds.value.size }, selectedIds.value.size),
  ...(hiddenSelectedCount.value > 0
    ? [t('Channels.Selected Channels Hidden', { count: hiddenSelectedCount.value }, hiddenSelectedCount.value)]
    : []),
])

/**
 * The unsubscribed channels leave the selection once they leave the profile,
 * so channels selected while it saves stay selected.
 * @param {'unsubscribe' | 'cancel' | null} value
 */
function answerUnsubscribePrompt(value) {
  showUnsubscribePrompt.value = false
  if (value === 'unsubscribe') unsubscribeFromChannels(activeProfile.value, selectedIdList.value, t)
}

// endregion list view

function thumbnailURL(originalURL) {
  // Imported subscriptions can carry anything here, including non-strings.
  if (typeof originalURL !== 'string' || originalURL === '') { return null }
  const cache = thumbnailURLCache.value.urls
  let url = cache.get(originalURL)
  if (url === undefined) {
    url = rewriteThumbnailURL(originalURL)
    cache.set(originalURL, url)
  }
  return url
}

function rewriteThumbnailURL(originalURL) {
  let newURL = originalURL
  // Sometimes relative protocol URLs are passed in
  if (originalURL.startsWith('//')) {
    newURL = `https:${originalURL}`
  }
  // Subscriptions imported from other apps can carry an unusable thumbnail,
  // which used to throw here and take the whole page render down with it.
  let hostname
  try {
    hostname = new URL(newURL).hostname
  } catch {
    return null
  }
  if (hostname === 'yt3.ggpht.com' || hostname === 'yt3.googleusercontent.com') {
    if (backendPreference.value === 'invidious') { // YT to IV
      newURL = youtubeImageUrlToInvidious(newURL, currentInvidiousInstanceUrl.value)
    }
  } else {
    if (backendPreference.value === 'local') { // IV to YT
      newURL = newURL.replace(re.ivToYt, `${ytBaseURL}/$1`)
    } else { // IV to IV
      newURL = invidiousImageUrlToInvidious(newURL, currentInvidiousInstanceUrl.value)
    }
  }

  return newURL.replace(re.url, `$1${thumbnailSize}$2`)
}

function handleThumbnailError(channel) {
  const url = thumbnailURL(channel.thumbnail)
  if (url !== null) {
    newFailedThumbnailUrls.add(url)
    failedThumbnailFrame ??= requestAnimationFrame(publishFailedThumbnails)
  }

  updateThumbnail(channel)
}

function publishFailedThumbnails() {
  failedThumbnailFrame = null
  failedThumbnailUrls.value = new Set([...failedThumbnailUrls.value, ...newFailedThumbnailUrls])
  newFailedThumbnailUrls.clear()
}

function saveRefreshedChannels() {
  clearTimeout(refreshedChannelsTimer)
  refreshedChannelsTimer = null
  if (refreshedChannels.length === 0) return
  store.dispatch('batchUpdateSubscriptionDetails', refreshedChannels)
  refreshedChannels = []
}

function updateThumbnail(channel) {
  // Re-rendering the list (filtering, profile switch) fires the image error
  // again; one refresh per channel is enough.
  if (pendingThumbnailChannelIds.has(channel.id)) return
  pendingThumbnailChannelIds.add(channel.id)

  errorCount += 1
  // avoid too many concurrent requests
  const timer = setTimeout(async () => {
    thumbnailRetryTimers.delete(timer)
    try {
      let channelThumbnailUrl
      let channelHandle
      if (backendPreference.value === 'local') {
        const response = await getLocalChannel(channel.id)
        if (response.alert) return
        const header = parseLocalChannelHeader(response)
        channelThumbnailUrl = thumbnailURL(header.thumbnailUrl)
        channelHandle = header.handle
      } else {
        const response = await invidiousGetChannelInfo(channel.id)
        // Yattee servers can return channels without avatars
        if (response.authorThumbnails.length === 0) return
        channelThumbnailUrl = thumbnailURL(response.authorThumbnails[0].url)
      }
      // Refreshes are spaced 500 ms apart, so each would otherwise rewrite
      // every profile holding the channel and update all of their getters.
      // The name is left out, so a stale one cannot replace a newer saved name.
      refreshedChannels.push({
        channelThumbnailUrl,
        channelId: channel.id,
        channelHandle
      })
      refreshedChannelsTimer ??= setTimeout(saveRefreshedChannels, 2000)
    } catch (error) {
      console.error('Failed to refresh the channel thumbnail', channel.id, error)
    } finally {
      pendingThumbnailChannelIds.delete(channel.id)
      // Space out the next burst from zero instead of growing the delay forever.
      if (pendingThumbnailChannelIds.size === 0) errorCount = 0
    }
  }, errorCount * 500)
  thumbnailRetryTimers.add(timer)
}

/** Set by a paste, so that the input it causes follows a pasted address */
let queryPasted = false

function markQueryPasted() {
  queryPasted = true
  // A paste that leaves the text unchanged causes no input
  setTimeout(() => { queryPasted = false })
}

let isUnmounted = false

// Some pages save the channel names YouTube translated, while channel feeds
// keep the original ones. The lookups are shared and cached for the session.
const originalNameLookupIds = new Set()
watch([
  displayedChannels,
  () => process.env.SUPPORTS_LOCAL_API && backendPreference.value === 'local' && store.getters.getAvoidTranslation === 'entire_app'
], async ([entries, preferOriginalNames]) => {
  if (!preferOriginalNames) return
  const channels = entries
    .filter(entry => entry.platform === 'youtube' && !originalNameLookupIds.has(entry.key))
    .map(entry => entry.channel)
  if (channels.length === 0) return
  for (const channel of channels) originalNameLookupIds.add(channel.id)

  const updates = []
  await mapConcurrently(channels, 3, async channel => {
    if (isUnmounted) return
    const name = await getOriginalChannelName(channel.id)
    if (name && name !== channel.name) updates.push({ channelId: channel.id, channelName: name })
  })
  store.dispatch('batchUpdateSubscriptionDetails', updates)
}, { immediate: true })

/**
 * @param {string} message
 */
function showError(message) {
  showToast({ message, icon: ['fas', 'circle-exclamation'] })
}

/**
 * The channel at a YouTube address, or at one of an Invidious instance. Other
 * sites can have pages at the paths of YouTube's channel names, so their
 * addresses only count with a channel ID.
 * @param {string} address
 * @returns {Promise<{ channelId: string, url: string } | null>}
 */
async function findYouTubeChannel(address) {
  let hostname
  try {
    hostname = new URL(address).hostname
  } catch {
    return null
  }
  const info = await store.dispatch('getYoutubeUrlInfo', address)
  if (info.urlType !== 'channel') return null
  return isYouTubeHostname(hostname) || checkYoutubeChannelId(info.channelId) ? info : null
}

/**
 * Subscribes a profile to a YouTube channel found at an address.
 * @param {{ _id: string, separate?: boolean }} submittedProfile the profile shown when the
 *   address was submitted, which switching profiles during the lookup doesn't change
 * @param {{ channelId: string, url: string }} address
 * @returns {Promise<{ platform: string, followed: boolean } | null | undefined>} null when
 *   there is no channel at the address, undefined when the subscription couldn't be saved
 *   or the profile was deleted meanwhile
 */
async function subscribeByAddress(submittedProfile, { channelId, url }) {
  const backendOptions = { preference: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback }
  const channel = await loadChannelSummary(channelId, url, backendOptions, AbortSignal.timeout(30_000))
  if (channel === null) return null
  // Read after the lookup, for the subscriptions saved meanwhile
  const profile = store.getters.getProfileList.find(prof => prof._id === submittedProfile._id)
  // An imported profile can reuse a deleted one's ID, but not whether it shares its subscriptions
  if (profile === undefined || (profile.separate === true) !== (submittedProfile.separate === true)) return undefined
  if (isProfileSubscribed(profile, channel.id)) return { platform: 'youtube', followed: false }
  // Shows its own message when the subscription can't be saved
  if (!await subscribeToChannel(profile, channel, t, { offerGroups: true })) return undefined
  return { platform: 'youtube', followed: true }
}

/**
 * Follows or subscribes to the channel at an address on YouTube or another platform.
 * @param {string} text
 */
async function addChannel(text) {
  if (isAdding.value) return
  isAdding.value = true
  try {
    const address = text.trim()
    // The feed view follows feeds by their address
    if (selectedPlatform.value === 'rss') {
      if (await followRssFeed(address, t) && !isUnmounted) handleQueryChange('')
      return
    }
    const { _id, separate } = activeProfile.value
    let result
    const platformChannel = findEnabledPlatformChannel(address)
    if (platformChannel !== null) {
      const followed = await followPlatformChannel(platformChannel.platform, platformChannel.id)
      result = followed && { platform: followed.channel.platform, followed: followed.followed }
    } else {
      const youtubeChannel = await findYouTubeChannel(address)
      if (youtubeChannel === null) throw new PlatformChannelInputError('Not the address of a channel')
      result = await subscribeByAddress({ _id, separate }, youtubeChannel)
    }

    if (result === null) {
      showError(t('Subscriptions.Platforms.Channel Not Found'))
    } else if (result === undefined) {
      // Kept in the field to try again
    } else if (!result.followed) {
      showError(t('Subscriptions.Platforms.Channel Already Followed'))
    } else if (!isUnmounted) {
      // The follow is saved either way, but the page must not navigate after it's left
      handleQueryChange('')
      // Shows the new channel when it's on another platform than the selected one
      if (selectedPlatform.value !== 'all' && selectedPlatform.value !== result.platform) {
        changePlatform(result.platform)
      }
    }
  } catch (error) {
    if (!(error instanceof PlatformChannelInputError)) console.error('Failed to follow the channel', error)
    showError(error instanceof PlatformChannelInputError
      ? t('Subscriptions.Platforms.Invalid Channel On Platforms', {
          platforms: formatPlatformNames(['YouTube', ...enabledPlatforms.value.map(platform => platform.name)], 'disjunction')
        })
      : t('Subscriptions.Platforms.Channel Could Not Be Loaded'))
  } finally {
    isAdding.value = false
  }
}

function handleQueryChange(val) {
  query.value = val

  saveStateInRouter(val)

  const pasted = queryPasted
  queryPasted = false
  if (pasted && queryIsAddress.value) addChannel(val)
}

/**
 * Enter and the action button follow the channel at an address, the list is
 * searched while typing.
 * @param {string} text
 */
function submitQuery(text) {
  if (queryIsAddress.value) addChannel(text)
}

async function saveStateInRouter(query) {
  const { searchQueryText: _, ...otherQuery } = route.query
  await router.replace({
    name: 'subscribedChannels',
    query: query === '' ? otherQuery : { ...otherQuery, searchQueryText: query },
    state: { preserveScroll: true },
  }).catch(failure => {
    if (isNavigationFailure(failure, NavigationFailureType.duplicated)) {
      return
    }

    throw failure
  })
}

watch(activeProfileId, () => {
  query.value = ''
})

// region created

const rawQuery = route.query.searchQueryText
const oldQuery = Array.isArray(rawQuery) ? rawQuery[0] ?? '' : rawQuery ?? ''
if (oldQuery !== '') {
  handleQueryChange(oldQuery)
}

// endregion created

onBeforeUnmount(() => {
  isUnmounted = true
  // Pending refreshes would otherwise keep fetching channel pages after leaving.
  for (const timer of thumbnailRetryTimers) clearTimeout(timer)
  thumbnailRetryTimers.clear()
  pendingThumbnailChannelIds.clear()
  cancelAnimationFrame(failedThumbnailFrame)
  saveRefreshedChannels()
})

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

</script>
<style scoped src="../../components/FtSelect/headerSelect.css" />
<style scoped src="./SubscribedChannels.css" />
