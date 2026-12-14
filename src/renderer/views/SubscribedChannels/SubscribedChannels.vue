<template>
  <div ref="channelsContainer">
    <ft-card class="card">
      <FtLibraryHeader
        v-model:expanded="searchOpen"
        :count="activeChannelEntries.length"
        :search-label="$t('Channels.Search bar placeholder')"
        :query="query"
        :maxlength="canFollowByAddress ? null : 255"
        :searchable="canFollowByAddress"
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
            v-if="showNewGroupButton || enabledPlatforms.length > 0"
            class="headingActions"
            @focusout="restorePlatformFocus"
          >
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
            <FtSelect
              v-if="enabledPlatforms.length > 0"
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
              v-if="enabledPlatforms.length > 0"
              class="platformButton"
              :title="$t('Subscriptions.Platforms.Platform')"
              :icon="platformOptionIcons[platformValues.indexOf(selectedPlatform)]"
              theme="secondary"
              dropdown-portal
              :dropdown-options="platformOptions"
              :mobile-actions="platformMobileActions"
              @click="changePlatform"
            />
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
      <FtStatusMessage
        v-if="activeChannelEntries.length === 0"
        class="emptyState"
        tone="neutral"
        :icon="['fas', 'users']"
        :message="emptyMessage"
        :description="selectedPlatform !== 'youtube' ? emptyDescription : ''"
      />
      <FtStatusMessage
        v-else-if="inactiveFor > 0 && activityFilteredChannels.length === 0"
        class="emptyState"
        tone="neutral"
        :icon="['fas', 'clock']"
        :message="$t('Channels.No Inactive Channels', { period: formatInactivityPeriod(inactiveFor, locale) })"
      />
      <template v-else>
        <!-- Moves only animate while reordering, as the transition measures every card -->
        <component
          :is="canReorder ? TransitionGroup : 'div'"
          id="subscribedChannelsList"
          v-bind="canReorder ? { tag: 'div', name: 'channelMove' } : {}"
          class="channels"
          :role="selectedPlatform === 'youtube' && hasSubscriptionGroups ? 'tabpanel' : null"
        >
          <div
            v-for="entry in displayedChannels"
            :key="entry.key"
            class="channel"
            :class="{ reorderable: canReorder, draggedChannel: draggedChannel?.videoId === entry.key }"
            :draggable="canReorder && !pointerDragging"
            :data-playlist-drag-item="canReorder ? '' : null"
            :data-video-id="canReorder ? entry.key : null"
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
            <component
              :is="enableChannelLinks ? 'router-link' : 'span'"
              tabindex="-1"
              class="thumbnailContainer"
              :draggable="canReorder ? 'false' : null"
              :to="entry.route"
              :data-tab-title="entry.name"
            >
              <FtRetryImage
                v-if="entry.thumbnail !== null && !failedThumbnailUrls.has(entry.thumbnail)"
                :fallback-icon="['fas', 'circle-user']"
                class="channelThumbnail"
                :src="entry.thumbnail"
                alt=""
                :draggable="canReorder ? 'false' : null"
                @error.once="entry.platform === 'youtube' && handleThumbnailError(entry.channel)"
              />
              <ft-icon
                v-else
                class="channelThumbnail"
                :icon="['fas', 'circle-user']"
              />
            </component>
            <div class="channelText">
              <component
                :is="enableChannelLinks ? 'router-link' : 'span'"
                class="channelName"
                :tabindex="enableChannelLinks ? null : -1"
                :role="enableChannelLinks ? null : 'group'"
                :aria-label="entry.name"
                dir="auto"
                :title="entry.name"
                :draggable="canReorder ? 'false' : null"
                :to="entry.route"
                :data-tab-title="entry.name"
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
                v-if="showLastUploads && lastUploads.has(entry.key)"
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
              v-if="!hideUnsubscribeButton"
              class="unsubscribeContainer"
            >
              <ft-subscribe-button
                v-if="entry.platform === 'youtube'"
                :channel-id="entry.channel.id"
                :channel-name="entry.channel.name"
                :channel-thumbnail="entry.channel.thumbnail"
                :channel-handle="entry.channel.handle"
                :open-dropdown-on-subscribe="false"
              />
              <PlatformFollowButton
                v-else
                :platform="entry.platform"
                :channel-id="entry.channel.id"
              />
            </div>
          </div>
        </component>
        <FtAutoLoadNextPageWrapper
          v-if="hasMoreChannels"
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
      </template>
    </ft-card>
  </div>
</template>

<script setup>
import FtRetryImage from '../../components/FtRetryImage.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, useTemplateRef, TransitionGroup } from 'vue'
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from 'vue-router'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtLibraryHeader from '../../components/FtLibraryHeader.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtSubscribeButton from '../../components/FtSubscribeButton/FtSubscribeButton.vue'
import FtSubscriptionGroupBar from '../../components/FtSubscriptionGroupBar/FtSubscriptionGroupBar.vue'
import FtSubscriptionGroupEditor from '../../components/FtSubscriptionGroupEditor/FtSubscriptionGroupEditor.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import PlatformFollowButton from '../../components/PlatformFollowButton/PlatformFollowButton.vue'
import { invidiousGetChannelInfo, youtubeImageUrlToInvidious, invidiousImageUrlToInvidious } from '../../helpers/api/invidious'
import { getLocalChannel, getOriginalChannelName, parseLocalChannelHeader } from '../../helpers/api/local'
import { mapConcurrently } from '../../helpers/concurrent-map'
import { useListPagination } from '../../composables/useListPagination'
import { usePlaylistDrag } from '../../composables/usePlaylistDrag'
import { useSortMenu } from '../../composables/useSortMenu'
import { getRelativeTimeFromDate, showToast, throttle } from '../../helpers/utils'
import { formatInactivityPeriod, getPlatformLastUploads, INACTIVITY_PERIODS, isInactive, loadYouTubeLastUploads } from '../../helpers/lastUploads'
import { onLastUploadChange } from '../../helpers/channelIndex'
import {
  followChannelByUrl,
  getFollowedChannels,
  PlatformChannelInputError,
  platformFeed,
  platformFeedCacheLoaded
} from '../../helpers/platformFeed'
import { enabledPlatforms } from '../../helpers/enabledPlatforms'
import { getPlatformChannelKey, getPlatformChannelRoute, PLATFORM_ICONS, PLATFORMS } from '../../../platforms/index'
import {
  SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS as SORT_BY_OPTIONS,
  sortSubscribedChannels
} from '../../helpers/subscription-groups'
import { moveItemByVisibleOffset } from '../../../orderedItems'
import { useI18n } from 'vue-i18n'
import store from '../../store/index'
import { useTabContext } from '../../tabs/TabContext'

const route = useRoute()
const { isTabPresented } = useTabContext()
const router = useRouter()
const { locale, t } = useI18n()

const re = {
  url: /(.+=\w)\d+(.+)/,
  ivToYt: /^.+ggpht\/(.+)/
}
const ytBaseURL = 'https://yt3.ggpht.com'
const thumbnailSize = 176
const channelsPerPage = 50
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
  return store.getters.getActiveSubscriptionGroup?.id ?? null
})

/** @type {import('vue').ComputedRef<Array>} */
const activeSubscriptionList = computed(() => {
  return store.getters.getActiveGroupSubscriptions
})

const CHANNELS_PLATFORM_STORAGE_KEY = 'channelsPlatform'
const platformValues = computed(() => ['all', 'youtube', ...enabledPlatforms.value.map(platform => platform.id)])
const platformOptionIcons = computed(() => [
  ['fas', 'globe'],
  ['fab', 'youtube'],
  ...enabledPlatforms.value.map(platform => PLATFORM_ICONS[platform.id])
])
const platformNames = computed(() => [
  t('Subscriptions.Platforms.All Platforms'),
  'YouTube',
  ...enabledPlatforms.value.map(platform => platform.name)
])

// The last platform shown stays selected for later visits, like on the search page
/** @type {import('vue').ComputedRef<string>} */
// Read once, so a choice made in another tab doesn't switch this page
const storedPlatform = localStorage.getItem(CHANNELS_PLATFORM_STORAGE_KEY)
const selectedPlatform = computed(() => {
  if (enabledPlatforms.value.length === 0) return 'youtube'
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

/**
 * A container query swaps the platform select and button without moving
 * focus, so hand it to the one that's shown.
 * @param {FocusEvent} event
 */
function restorePlatformFocus(event) {
  if (event.relatedTarget || event.target.getClientRects().length) return
  const replacement = event.target.matches('[role="combobox"]') ? '.platformButton .iconButton' : '.platformSelect [role="combobox"]'
  event.currentTarget.querySelector(replacement)?.focus({ preventScroll: true })
}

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
// Only YouTube subscriptions have a custom order
const sortByValues = computed(() => selectedPlatform.value === 'youtube'
  ? SORT_BY_VALUES
  : SORT_BY_VALUES.filter(value => value !== SORT_BY_OPTIONS.Custom))

const sortByNames = computed(() => {
  const names = {
    [SORT_BY_OPTIONS.NameAscending]: t('User Playlists.Sort By.NameAscending'),
    [SORT_BY_OPTIONS.NameDescending]: t('User Playlists.Sort By.NameDescending'),
    [SORT_BY_OPTIONS.Custom]: t('Playlist.Sort By.Custom'),
    [SORT_BY_OPTIONS.LastUploadNewest]: t('Channels.Sort By.Last Upload Newest'),
    [SORT_BY_OPTIONS.LastUploadOldest]: t('Channels.Sort By.Last Upload Oldest'),
  }
  return sortByValues.value.map(value => names[value])
})

/** @type {import('vue').ComputedRef<'name_ascending' | 'name_descending' | 'custom'>} */
const sortBy = computed(() => {
  const value = store.getters.getSubscribedChannelsSortBy
  return sortByValues.value.includes(value) ? value : SORT_BY_OPTIONS.NameAscending
})

function updateSortBy(value) {
  store.dispatch('updateSubscribedChannelsSortBy', value)
}

/**
 * When each channel last uploaded, by entry key, see helpers/lastUploads.js
 * @type {import('vue').ShallowRef<Map<string, number>>}
 */
const lastUploads = shallowRef(new Map())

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

const showLastUploads = computed(() => inactiveFor.value > 0 ||
  sortBy.value === SORT_BY_OPTIONS.LastUploadNewest || sortBy.value === SORT_BY_OPTIONS.LastUploadOldest)

const lastUploadChannelIds = computed(() => [...new Set([...activeProfileSubscriptions.value, ...store.getters.getSubscriptionRootProfile.subscriptions].map(channel => channel.id))])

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
    // Startup reads the cached items of other platforms only when needed
    platformFeedCacheLoaded.then(() => {}, () => {}),
  ])
  if (request === lastUploadsRequest) lastUploads.value = new Map([...youtube, ...getPlatformLastUploads()])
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
 * @property {string | import('vue-router').RouteLocationRaw} route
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
  const entries = selectedPlatform.value === 'all'
    ? [...activeProfileSubscriptions.value.map(youtubeEntry), ...followed]
    : followed
  return sortSubscribedChannels(entries, sortBy.value, [], collator.value, entry => lastUploads.value.get(entry.key) ?? null)
})

// Channels on other platforms are followed by the address of their page
const canFollowByAddress = computed(() => selectedPlatform.value !== 'youtube')
// Channel names never start like this, so the text isn't searched for
const queryIsAddress = computed(() => /^https?:\/\//i.test(query.value.trim()))

const isAdding = ref(false)
const searchInputProps = computed(() => ({
  placeholder: canFollowByAddress.value ? t('Subscriptions.Platforms.Search Or Paste Channel') : t('Channels.Search bar placeholder'),
  showActionButton: canFollowByAddress.value && queryIsAddress.value,
  actionButtonLabel: t('Subscriptions.Platforms.Add Channel'),
  forceActionButtonIconName: ['fas', 'plus'],
  disabled: isAdding.value
}))

const searchOpen = ref(false)
// Without channels to search, the field is where they're added, so it stays in sight
watch(() => canFollowByAddress.value && activeChannelEntries.value.length === 0, empty => {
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

/** @type {import('vue').ComputedRef<ChannelEntry[]>} */
const channelList = computed(() => {
  const entries = activityFilteredChannels.value
  if (query.value === '' || (canFollowByAddress.value && queryIsAddress.value)) {
    return entries
  }

  const escapedQuery = query.value.replaceAll(/[$()*+.?[\\\]^{|}]/g, '\\$&')
  const re = new RegExp(escapedQuery, 'i')
  return entries.filter(entry => {
    return re.test(entry.name) || (entry.handle !== null && re.test(entry.handle))
  })
})

const formattedCount = computed(() => new Intl.NumberFormat([locale.value, 'en']).format(channelList.value.length))
const countLabel = computed(() => t('Channels.Count', { number: formattedCount.value }, channelList.value.length))

const emptyMessage = computed(() => {
  if (selectedPlatform.value === 'youtube') {
    return activeProfileSubscriptions.value.length === 0 ? t('Channels.Empty') : t('Subscription Groups.Empty Group')
  }
  return selectedPlatform.value === 'all'
    ? t('Channels.Empty')
    : t('Subscriptions.Platforms.No Platform Channels', { platform: selectedPlatformName.value })
})

/** Whether the user uses only some of the other platforms, which texts listing them all would name */
const usesSomePlatforms = computed(() => enabledPlatforms.value.length < PLATFORMS.length)

/**
 * The names of the platforms the user uses, like "Twitch and SoundCloud"
 * @param {'conjunction' | 'disjunction'} type
 */
function formatEnabledPlatformNames(type) {
  return new Intl.ListFormat([locale.value, 'en'], { type }).format(enabledPlatforms.value.map(platform => platform.name))
}

const emptyDescription = computed(() => {
  if (selectedPlatform.value !== 'all') {
    return t('Subscriptions.Platforms.Platform Description', { platform: selectedPlatformName.value })
  }
  return usesSomePlatforms.value
    ? t('Subscriptions.Platforms.Platform Description', { platform: formatEnabledPlatformNames('conjunction') })
    : t('Subscriptions.Platforms.Description')
})

const { page: channelPage, displayedItems: displayedChannels, hasMore: hasMoreChannels, loadMore: loadMoreChannels } = useListPagination(channelList, {
  pageSize: channelsPerPage,
  append: true,
  resetOn: [query, activeProfileId, activeGroupId, selectedPlatform],
  focusItem: index => channelsContainer.value?.querySelectorAll('.channel')[index]?.querySelector('.channelName')?.focus()
})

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
 * Follows the channel at an address on another platform.
 * @param {string} text
 */
async function addChannel(text) {
  if (isAdding.value) return
  isAdding.value = true
  try {
    const result = await followChannelByUrl(text)
    if (result === null) {
      showError(t('Subscriptions.Platforms.Channel Not Found'))
    } else if (!result.followed) {
      showError(t('Subscriptions.Platforms.Channel Already Followed'))
    } else if (!isUnmounted) {
      // The follow is saved either way, but the page must not navigate after it's left
      handleQueryChange('')
      // Shows the new channel when it's on another platform than the selected one
      if (selectedPlatform.value !== 'all' && selectedPlatform.value !== result.channel.platform) {
        changePlatform(result.channel.platform)
      }
    }
  } catch (error) {
    if (!(error instanceof PlatformChannelInputError)) console.error('Failed to follow the channel', error)
    showError(error instanceof PlatformChannelInputError
      ? (usesSomePlatforms.value
          ? t('Subscriptions.Platforms.Invalid Channel On Platforms', { platforms: formatEnabledPlatformNames('disjunction') })
          : t('Subscriptions.Platforms.Invalid Channel'))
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
  if (pasted && canFollowByAddress.value && queryIsAddress.value) addChannel(val)
}

/**
 * Enter and the action button follow the channel at an address, the list is
 * searched while typing.
 * @param {string} text
 */
function submitQuery(text) {
  if (canFollowByAddress.value && queryIsAddress.value) addChannel(text)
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
