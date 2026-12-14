<template>
  <FtSettingsSection
    :title="t('Settings.Subscription Settings.RSS Feeds')"
    :title-id="titleId"
    :icon="['fas', 'rss']"
  >
    <FtFlexBox>
      <FtToggleSwitch
        :label="t('Settings.Subscription Settings.Enable RSS Feeds')"
        :default-value="enableRssFeeds"
        setting-key="enableRssFeeds"
        :tooltip="t('Tooltips.Subscription Settings.Enable RSS Feeds')"
        :compact="true"
        @change="value => store.dispatch('updateEnableRssFeeds', value)"
      />
    </FtFlexBox>
    <FtFlexBox
      v-if="enableRssFeeds"
      class="feedButtons"
    >
      <FtButton
        :label="t('Settings.Subscription Settings.Manage RSS Feeds')"
        :icon="['fas', 'rss']"
        data-settings-subpage="rss-feeds"
        @click="showManager = true"
      />
      <FtButton
        :label="t('Subscriptions.RSS Feeds.Import OPML')"
        :icon="['fas', 'import']"
        @click="importOpml"
      />
      <FtButton
        :label="t('Subscriptions.RSS Feeds.Export OPML')"
        :icon="['fas', 'export']"
        :disabled="feeds.length === 0"
        @click="exportOpml"
      />
    </FtFlexBox>
    <FtFlexBox v-if="enableRssFeeds">
      <div class="autoRefreshInterval">
        <FtSelect
          :placeholder="t('Settings.Subscription Settings.Auto Refresh Interval')"
          :describe-by-id="titleId"
          :value="autoRefreshInterval"
          setting-key="rssFeedsAutoRefreshInterval"
          :select-names="autoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :tooltip="t('Tooltips.Subscription Settings.RSS Feeds Auto Refresh Interval')"
          :icon="['fas', 'clock']"
          @change="value => store.dispatch('updateRssFeedsAutoRefreshInterval', value)"
        />
      </div>
    </FtFlexBox>
    <FtSettingsSubpage
      :open="showManager"
      :title="t('Settings.Subscription Settings.RSS Feeds')"
      :icon="['fas', 'rss']"
      @close="showManager = false"
    >
      <div class="rssFeedsHeader">
        <div class="rssHubRow">
          <Translation
            keypath="Subscriptions.RSS Feeds.Description"
            tag="p"
          >
            <template #rssHub>
              <a :href="RSSHUB_URL">{{ RSSHUB_NAME }}</a>
            </template>
          </Translation>
          <div class="feedSourceButtons">
            <FtButton
              :label="t('Subscriptions.RSS Feeds.Podcasts.Open')"
              :icon="['fas', 'podcast']"
              :disabled="isAdding"
              @click="showPodcastPrompt = true"
            />
            <FtButton
              :label="t('Subscriptions.RSS Feeds.RSSHub.Browse')"
              :icon="['fas', 'magnifying-glass']"
              :disabled="isAdding"
              @click="showRssHubPrompt = true"
            />
          </div>
        </div>
        <div class="feedInput">
          <FtInput
            ref="feedInput"
            :label="t('Subscriptions.RSS Feeds.Add Feed')"
            :placeholder="t('Subscriptions.RSS Feeds.Feed URL')"
            :icon="['fas', 'rss']"
            :show-label="true"
            :show-action-button="true"
            :action-button-label="t('Subscriptions.RSS Feeds.Add Feed')"
            :force-action-button-icon-name="['fas', 'plus']"
            :disabled="isAdding"
            @click="addFeedFromInput"
          />
          <div
            v-if="isAdding"
            class="addFeedProgress"
            role="progressbar"
            :aria-label="t('Subscriptions.RSS Feeds.Add Feed')"
          />
        </div>
        <div
          v-if="showListControls"
          class="listControls"
        >
          <FtInput
            class="feedSearch"
            input-type="search"
            :label="t('Subscriptions.RSS Feeds.Search Feeds')"
            :icon="['fas', 'magnifying-glass']"
            :placeholder="t('Subscriptions.RSS Feeds.Search Feeds')"
            :show-action-button="false"
            :value="query"
            @input="query = $event"
          />
          <!-- Phones sort through a menu beside the search, so the list keeps its room -->
          <FtIconButton
            v-if="phoneControls"
            :title="t('Global.Sort By')"
            :icon="sortByIcon"
            theme="secondary"
            :dropdown-options="sortByOptions"
            :mobile-actions="sortByMobileActions"
            @click="updateSortBy"
          />
          <FtSelect
            v-else
            size-to-content
            :placeholder="t('Global.Sort By')"
            :value="sortBy"
            :select-names="sortByNames"
            :select-values="SORT_BY_VALUES"
            :icon="sortByIcon"
            @change="updateSortBy"
          />
        </div>
        <div
          v-if="feeds.length > 0"
          class="selectionBar"
        >
          <FtCheckboxList
            ref="selectAllCheckbox"
            class="selectAll"
            :model-value="allSelected ? ['all'] : []"
            :labels="[t('Select all')]"
            :values="['all']"
            :disabled-values="shownFeeds.length === 0 ? ['all'] : []"
            :indeterminate-values="selectedFeeds.length > 0 && !allSelected ? ['all'] : []"
            @update:model-value="setSelected(shownFeeds, $event.length > 0)"
          />
          <span
            class="feedCount"
            aria-live="polite"
          >{{ countText }}</span>
          <FtButton
            class="removeSelected"
            :label="t('User Playlists.Remove')"
            :icon="['fas', 'trash']"
            :disabled="selectedFeeds.length === 0"
            variant="text"
            @click="removeSelectedFeeds"
          />
        </div>
        <!-- Outside the list's scroller, so it doesn't add to its scroll range -->
        <span
          class="visuallyHidden"
          role="status"
        >{{ reorderStatus }}</span>
      </div>
      <div
        ref="feedScroller"
        v-overlay-scrollbars
        class="rssFeedsScroller"
      >
        <div ref="feedContent">
          <FtStatusMessage
            v-if="feeds.length === 0"
            class="emptyState"
            compact
            tone="neutral"
            :icon="['fas', 'rss']"
            :message="t('Subscriptions.RSS Feeds.No Feeds')"
          />
          <FtStatusMessage
            v-else-if="shownFeeds.length === 0"
            class="emptyState"
            compact
            tone="neutral"
            :icon="['fas', 'magnifying-glass']"
            :message="t('Subscriptions.RSS Feeds.No Matching Feeds')"
          />
          <ul
            v-else
            ref="feedList"
            class="feedList"
            :aria-label="t('Subscriptions.RSS Feeds.Followed Feeds')"
            @pointerdown.capture="startFeedDrag"
          >
            <!-- Distant rows keep only an empty shell of their height, so long lists open quickly. Rows
                 keep mounting while a feed is dragged, so the rows it passes show; the drag measures
                 rows again when their size changes. -->
            <FtWindowedListItem
              v-for="(feed, index) in shownFeeds"
              :key="feed.url"
              tag="li"
              class="feedItem"
              :data-feed-url="feed.url"
              :initially-visible="index < INITIALLY_VISIBLE_ROWS"
              :keep-mounted="draggedUrl === feed.url"
            >
              <RssFeedRow
                :url="feed.url"
                :title="feed.title"
                :avatar="feed.avatar"
                :last-item="lastItems.get(feed.url) ?? null"
                :selected="selectedUrls.has(feed.url)"
                :has-error="errorFeedUrls.has(feed.url)"
                :retrying="retryingFeedUrls.has(feed.url)"
                :reorderable="canReorder"
                :show-bell="showBells"
                :notifications="feed.notifications === true"
                @select="setSelected([feed], $event)"
                @retry="retryFeed(feed)"
                @remove="removeFeeds([feed])"
                @rename="renameFeed(feed, $event)"
                @toggle-notifications="setFeedNotifications(feed, $event)"
                @move-key="moveWithKeyboard($event, feed)"
              />
            </FtWindowedListItem>
          </ul>
        </div>
      </div>
    </FtSettingsSubpage>
    <RssHubFeedPrompt
      v-if="showManager && showRssHubPrompt"
      @add="addFeedFromPrompt"
      @close="showRssHubPrompt = false"
    />
    <PodcastSearchPrompt
      v-if="showManager && showPodcastPrompt"
      :adding-urls="addingPodcastUrls"
      @add="followPodcast"
      @close="showPodcastPrompt = false"
    />
  </FtSettingsSection>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { Translation, useI18n } from 'vue-i18n'

import FtButton from '../../FtButton/FtButton.vue'
import FtCheckboxList from '../../FtCheckboxList/FtCheckboxList.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtIconButton from '../../FtIconButton/FtIconButton.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'
import FtWindowedListItem from '../../FtWindowedListItem/FtWindowedListItem.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtStatusMessage from '../../FtStatusMessage/FtStatusMessage.vue'
import PodcastSearchPrompt from './PodcastSearchPrompt.vue'
import RssFeedRow from './RssFeedRow.vue'
import RssHubFeedPrompt from './RssHubFeedPrompt.vue'

import store from '../../../store/index'
import { useGridReorder } from '../../../composables/useGridReorder'
import { usePhoneLayout } from '../../../composables/usePhoneLayout'
import { useSortMenu } from '../../../composables/useSortMenu'
import { mergeRememberedOrder, moveItemToRenderedOrder } from '../../../../orderedItems'
import { AUTO_REFRESH_INTERVAL_VALUES, getAutoRefreshIntervalNames } from '../../../helpers/autoRefreshIntervals'
import { defineSearchFields, filterBySearch } from '../../../helpers/localSearch'
import { clampOverlayScrollTop } from '../../../helpers/overlayScrollbars'
import {
  addLoadedRssFeed,
  fetchRssFeed,
  getCachedRssFeedUrls,
  normalizeHttpUrl,
  refreshRssFeeds,
  retryRssFeed,
  RssFeedBrowserCheckError,
  rssFeedCacheLoaded,
  rssFeedErrors,
  updateMissingRssFeedAvatars
} from '../../../helpers/rssFeeds'
import {
  getIconForSortPreference,
  getTodayDateStrLocalTimezone,
  readFileWithPicker,
  showToast,
  writeFileWithPicker
} from '../../../helpers/utils'
import { getRssFeedLastItems } from '../../../helpers/lastUploads'
import { buildOpml, getOpmlYouTubeChannelId, parseOpmlFeeds } from '../../../helpers/opml'
import { holdAndroidBackgroundWork } from '../../../helpers/androidBackgroundSync.js'

const RSSHUB_NAME = 'RSSHub'
const RSSHUB_URL = 'https://github.com/DIYgod/RSSHub'

const { t, locale } = useI18n()

// The refresh select repeats another section's label, so it names its section.
const titleId = useId()

const enableRssFeeds = computed(() => store.getters.getEnableRssFeeds)

const autoRefreshIntervalNames = computed(() => getAutoRefreshIntervalNames(t))
const autoRefreshInterval = computed(() => store.getters.getRssFeedsAutoRefreshInterval)
/** @type {import('vue').ComputedRef<import('../../../helpers/rssFeeds').RssFeed[]>} */
const feeds = computed(() => store.getters.getFollowedRssFeeds)
const errorFeedUrls = computed(() => new Set(rssFeedErrors.value))
/** When each feed last published an item, to find the ones that stopped */
const lastItems = computed(() => getRssFeedLastItems())

const showManager = ref(false)
const showRssHubPrompt = ref(false)
const showPodcastPrompt = ref(false)
const isAdding = ref(false)
const feedInput = useTemplateRef('feedInput')
const feedScroller = useTemplateRef('feedScroller')
const feedContent = useTemplateRef('feedContent')
const feedList = useTemplateRef('feedList')
const selectAllCheckbox = useTemplateRef('selectAllCheckbox')

watch(enableRssFeeds, enabled => {
  if (!enabled) showManager.value = false
})

/**
 * @param {import('../../../helpers/rssFeeds').RssFeed} feed
 */
function feedName(feed) {
  return feed.title || feed.url
}

// #region searching and sorting

const query = ref('')
const normalizedQuery = computed(() => query.value.trim())
// Untitled feeds show their address, which only matches a query it contains
const FEED_SEARCH_FIELDS = defineSearchFields(['title'], { identifiers: ['url'] })
// A search stays removable however few feeds it leaves
const showListControls = computed(() => feeds.value.length > 1 || query.value !== '')

// The custom order is the order of the followed feeds, which new feeds join at the end
const SORT_BY_VALUES = ['custom', 'name_ascending', 'name_descending', 'last_upload_descending', 'last_upload_ascending']
const sortByNames = computed(() => [
  t('Playlist.Sort By.Custom'),
  t('User Playlists.Sort By.NameAscending'),
  t('User Playlists.Sort By.NameDescending'),
  t('Subscriptions.RSS Feeds.Sort By.Latest Item Newest'),
  t('Subscriptions.RSS Feeds.Sort By.Latest Item Oldest'),
])
const sortBy = computed(() => {
  const value = store.getters.getRssFeedsSortBy
  return SORT_BY_VALUES.includes(value) ? value : 'custom'
})
const sortByIcon = computed(() => getIconForSortPreference(sortBy.value))

/** @param {string} value */
function updateSortBy(value) {
  store.dispatch('updateRssFeedsSortBy', value)
}

// Matches the phone breakpoint of RssFeedSettings.css
const phoneControls = usePhoneLayout('(max-width: 680px)')
const { options: sortByOptions, mobileActions: sortByMobileActions } = useSortMenu(SORT_BY_VALUES, sortByNames, sortBy, updateSortBy)

const collator = computed(() => new Intl.Collator([locale.value, 'en'], { sensitivity: 'base', numeric: true }))

/** @type {import('vue').ComputedRef<import('../../../helpers/rssFeeds').RssFeed[]>} */
const sortedFeeds = computed(() => {
  const compareNames = (a, b) => collator.value.compare(feedName(a), feedName(b))
  switch (sortBy.value) {
    case 'name_ascending':
      return feeds.value.toSorted(compareNames)
    case 'name_descending':
      return feeds.value.toSorted((a, b) => compareNames(b, a))
    case 'last_upload_descending':
    case 'last_upload_ascending': {
      const direction = sortBy.value === 'last_upload_descending' ? -1 : 1
      // Feeds without items come last either way
      return feeds.value.toSorted((a, b) => {
        const first = lastItems.value.get(a.url) ?? null
        const second = lastItems.value.get(b.url) ?? null
        if (first === null || second === null) {
          return (first === null) - (second === null) || compareNames(a, b)
        }
        return (first - second) * direction || compareNames(a, b)
      })
    }
    default:
      return feeds.value
  }
})

/** The feeds that match the search, in the chosen order */
const shownFeeds = computed(() => {
  return filterBySearch(sortedFeeds.value, query.value, FEED_SEARCH_FIELDS, { locale: locale.value })
})

// Rows that show right away when the manager opens, before the list measures which are near
const INITIALLY_VISIBLE_ROWS = 20

// #endregion searching and sorting

function showFeedsNotSavedToast() {
  showToast({ message: t('Subscriptions.RSS Feeds.Feeds Could Not Be Saved'), icon: ['fas', 'circle-exclamation'] })
}

// #region selecting and removing

/** @type {import('vue').ShallowRef<Set<string>>} */
const selectedUrls = shallowRef(new Set())
// Only shown feeds can be selected, so a search narrows what Remove applies to
const selectedFeeds = computed(() => shownFeeds.value.filter(feed => selectedUrls.value.has(feed.url)))
const allSelected = computed(() => shownFeeds.value.length > 0 && selectedFeeds.value.length === shownFeeds.value.length)

const countText = computed(() => {
  const selected = selectedFeeds.value.length
  if (selected > 0) return t('Subscriptions.RSS Feeds.Selected Count', { count: selected }, selected)
  const count = new Intl.NumberFormat([locale.value, 'en']).format(feeds.value.length)
  return t('Subscriptions.RSS Feeds.Feed Count', { count }, feeds.value.length)
})

/**
 * @param {import('../../../helpers/rssFeeds').RssFeed[]} changed
 * @param {boolean} selected
 */
function setSelected(changed, selected) {
  const urls = new Set(selectedUrls.value)
  for (const feed of changed) {
    if (selected) urls.add(feed.url)
    else urls.delete(feed.url)
  }
  selectedUrls.value = urls
}

// Removed feeds leave the selection, also when another device or window removed them
watch(feeds, (current) => {
  const urls = new Set(current.map(feed => feed.url))
  if ([...selectedUrls.value].some(url => !urls.has(url))) {
    selectedUrls.value = new Set([...selectedUrls.value].filter(url => urls.has(url)))
  }
})

async function removeSelectedFeeds() {
  if (selectedFeeds.value.length === 0) return
  await removeFeeds(selectedFeeds.value)
  // The disabled Remove button can't keep the focus
  await nextTick()
  if (document.activeElement === document.body) selectAllCheckbox.value?.$el.querySelector('input')?.focus()
}

/**
 * @param {import('../../../helpers/rssFeeds').RssFeed[]} removedFeeds
 */
async function removeFeeds(removedFeeds) {
  const urls = new Set(removedFeeds.map(feed => feed.url))
  // The row after a removed one takes its Remove button's focus
  const shownUrls = shownFeeds.value.map(feed => feed.url)
  const focusedUrl = document.activeElement?.closest('.feedItem')?.dataset.feedUrl
  const nextUrl = focusedUrl && urls.has(focusedUrl)
    ? shownUrls.slice(shownUrls.indexOf(focusedUrl)).find(url => !urls.has(url)) ??
      shownUrls.slice(0, shownUrls.indexOf(focusedUrl)).findLast(url => !urls.has(url))
    : undefined

  // Undo restores the feeds as they were saved
  /** @type {import('../../../helpers/rssFeeds').RssFeed[]} */
  let removed = []
  const saved = await store.dispatch('updateFollowedRssFeeds', (followed) => {
    removed = followed.filter(feed => urls.has(feed.url))
    if (removed.length === 0) return followed
    rememberedOrder = mergeRememberedOrder(followed.map(feed => feed.url), rememberedOrder)
    return followed.filter(feed => !urls.has(feed.url))
  })
  if (nextUrl !== undefined && document.activeElement === document.body) {
    feedList.value?.querySelector(`[data-feed-url="${CSS.escape(nextUrl)}"] .removeFeed button`)?.focus()
  }
  if (saved === false) {
    showFeedsNotSavedToast()
    return
  }
  if (removed.length === 0) return

  showToast({
    message: t('Subscriptions.RSS Feeds.Feeds Removed', { count: removed.length }, removed.length),
    icon: ['fas', 'trash'],
    buttons: [undoRemovalButton(removed)],
  })
}

/**
 * The order of the followed feeds when feeds were last removed, which keeps the
 * removed ones, so that undoing several removals in any order puts every feed
 * back between the same neighbors
 * @type {string[]}
 */
let rememberedOrder = []

/**
 * @param {import('../../../helpers/rssFeeds').RssFeed[]} removed
 */
function undoRemovalButton(removed) {
  return {
    label: t('Undo'),
    icon: ['fas', 'arrow-rotate-left'],
    primary: true,
    action: () => undoRemoval(removed),
  }
}

/**
 * @param {import('../../../helpers/rssFeeds').RssFeed[]} removed
 */
async function undoRemoval(removed) {
  const removedFeeds = new Map(removed.map(feed => [feed.url, feed]))
  const saved = await store.dispatch('updateFollowedRssFeeds', (followed) => {
    const followedFeeds = new Map(followed.map(feed => [feed.url, feed]))
    // Feeds followed again meanwhile, such as by sync, stay where they are
    const order = mergeRememberedOrder(followed.map(feed => feed.url), rememberedOrder, url => removedFeeds.has(url))
    // Feeds that no remembered order holds, such as after reopening the settings, go last
    const restored = order.map(url => followedFeeds.get(url) ?? removedFeeds.get(url))
    const ordered = new Set(order)
    const missing = removed.filter(feed => !ordered.has(feed.url))
    return restored.length === followed.length && missing.length === 0 ? followed : [...restored, ...missing]
  })
  if (saved !== false) return
  // The toast that offered Undo has closed, so the error offers it again
  showToast({
    message: t('Subscriptions.RSS Feeds.Feeds Could Not Be Saved'),
    icon: ['fas', 'circle-exclamation'],
    buttons: [undoRemovalButton(removed)],
  })
}

// #endregion selecting and removing

// #region renaming

/**
 * Names the feed in the app. Feeds keep the name they were followed with, so
 * refreshes don't change it back.
 * @param {import('../../../helpers/rssFeeds').RssFeed} feed
 * @param {string} title
 */
async function renameFeed(feed, title) {
  const saved = await store.dispatch('updateFollowedRssFeeds', followed => followed.map(item => (
    item.url === feed.url ? { ...item, title } : item
  )))
  if (saved === false) showFeedsNotSavedToast()
}

// #endregion renaming

// #region notifications

// Like the bells of subscriptions, only where the app shows notifications
const showBells = computed(() => !!(process.env.IS_ELECTRON || process.env.IS_CAPACITOR) && store.getters.getNotificationMode !== 'off')

/**
 * @param {import('../../../helpers/rssFeeds').RssFeed} feed
 * @param {boolean} enabled
 */
async function setFeedNotifications(feed, enabled) {
  const saved = await store.dispatch('updateFollowedRssFeeds', followed => followed.map((item) => {
    if (item.url !== feed.url) return item
    // Feeds without the flag have notifications off, like those followed before it existed
    const { notifications: _, ...rest } = item
    return enabled ? { ...rest, notifications: true } : rest
  }))
  if (saved === false) {
    showFeedsNotSavedToast()
    return
  }
  // The bell only changes its icon, so confirm what it did
  showToast({
    message: enabled
      ? t('Subscriptions.RSS Feeds.Item Notifications On', { feed: feedName(feed) })
      : t('Subscriptions.RSS Feeds.Item Notifications Off', { feed: feedName(feed) }),
    icon: ['fas', enabled ? 'bell' : 'bell-slash']
  })
  if (enabled && process.env.IS_CAPACITOR) {
    import('../../../helpers/platformFeed')
      .then(({ requestCapacitorNotificationPermission }) => requestCapacitorNotificationPermission())
      .catch(error => console.error(error))
  }
}

// #endregion notifications

// #region reordering

// A search or another order shows only part of the custom order
const canReorder = computed(() => sortBy.value === 'custom' && normalizedQuery.value === '' && feeds.value.length > 1)
const reorderStatus = ref('')

const { draggedId: draggedUrl, onPointerDown: startFeedDrag } = useGridReorder({
  itemSelector: '.feedItem',
  handleSelector: '.feedGrip',
  getId: item => item.dataset.feedUrl,
  commit: moveFeed,
})

/**
 * Moves the feed next to its new rendered neighbors in the followed feeds
 * @param {string} url
 * @param {string[]} order
 */
async function moveFeed(url, order) {
  // The edit runs again on the saved feeds, where another window's edit can reject the move
  let moved = false
  const saved = await store.dispatch('updateFollowedRssFeeds', (followed) => {
    const result = moveItemToRenderedOrder(followed, feed => feed.url, url, order)
    moved = result !== followed
    return result
  })
  if (saved === false) {
    showFeedsNotSavedToast()
    return
  }
  const position = shownFeeds.value.findIndex(feed => feed.url === url)
  if (!moved || position === -1) return
  reorderStatus.value = t('Home Page.Section moved', {
    section: feedName(shownFeeds.value[position]),
    position: position + 1,
    total: shownFeeds.value.length,
  })
}

const KEYBOARD_MOVES = {
  ArrowUp: (index) => index - 1,
  ArrowDown: (index) => index + 1,
  Home: () => 0,
  End: (_index, lastIndex) => lastIndex,
}

/**
 * @param {KeyboardEvent} event
 * @param {import('../../../helpers/rssFeeds').RssFeed} feed
 */
async function moveWithKeyboard(event, feed) {
  const move = KEYBOARD_MOVES[event.key]
  if (!move || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  const order = shownFeeds.value.map(item => item.url)
  const index = order.indexOf(feed.url)
  const target = move(index, order.length - 1)
  if (index === -1 || target === index || target < 0 || target >= order.length) return
  order.splice(index, 1)
  order.splice(target, 0, feed.url)
  const grip = /** @type {HTMLElement} */ (event.currentTarget)
  moveFeed(feed.url, order)
  // Moving the row in the document drops its focus
  await nextTick()
  if (grip.isConnected && document.activeElement !== grip) grip.focus()
}

// #endregion reordering

// Removing feeds shortens the list, which can leave the viewport past its end
let contentResizeObserver = null
let observationGeneration = 0

watch(showManager, async (open) => {
  const generation = ++observationGeneration
  stopObservingContent()
  if (!open) return

  await nextTick()
  if (generation !== observationGeneration || !showManager.value) return
  const scroller = feedScroller.value
  const content = feedContent.value
  if (!scroller || !content) return

  const clampScroll = () => clampOverlayScrollTop(scroller, content)
  contentResizeObserver = new ResizeObserver(clampScroll)
  contentResizeObserver.observe(scroller)
  contentResizeObserver.observe(content)
  clampScroll()
})

onBeforeUnmount(() => {
  observationGeneration += 1
  stopObservingContent()
})

function stopObservingContent() {
  contentResizeObserver?.disconnect()
  contentResizeObserver = null
}

/**
 * @param {string} text
 */
async function addFeedFromInput(text) {
  if (isAdding.value) return
  isAdding.value = true
  try {
    if (await addFeed(text)) feedInput.value?.clear()
  } finally {
    isAdding.value = false
  }
}

/** The podcasts that the podcast search is following */
const addingPodcastUrls = shallowRef(new Set())

/**
 * Follows a podcast while its search stays open, so that several can be followed in a row
 * @param {string} url
 */
async function followPodcast(url) {
  if (addingPodcastUrls.value.has(url)) return
  addingPodcastUrls.value = new Set([...addingPodcastUrls.value, url])
  try {
    await addFeed(url)
  } finally {
    addingPodcastUrls.value = new Set([...addingPodcastUrls.value].filter(adding => adding !== url))
  }
}

/**
 * Closes the RSSHub dialog right away and adds the feed through the URL box, which shows the
 * progress and keeps the address for another try if it fails
 * @param {string} url
 */
async function addFeedFromPrompt(url) {
  showRssHubPrompt.value = false
  feedInput.value?.setText(url)
  await addFeedFromInput(url)
  // The dialog couldn't return focus to the button that opened it, which is disabled while the feed loads
  await nextTick()
  if (document.activeElement === document.body) feedInput.value?.focus()
}

/**
 * @param {string} text
 * @returns {Promise<boolean>} whether the feed is followed now
 */
async function addFeed(text) {
  const url = normalizeHttpUrl(text)
  if (url === null) {
    showToast({ message: t('Subscriptions.RSS Feeds.Invalid Feed URL'), icon: ['fas', 'circle-exclamation'] })
    return false
  }
  if (feeds.value.some(feed => feed.url === url)) {
    showToast({ message: t('Subscriptions.RSS Feeds.Feed Already Followed'), icon: ['fas', 'circle-exclamation'] })
    return false
  }

  // Lets the feed load and save in a hidden Android app
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  try {
    // Loading the feed first rejects addresses that aren't feeds and finds its title
    const result = await fetchRssFeed(url)
    const feed = { url, title: result.title }
    // Cached before saving, so that the RSS tab doesn't reload every feed for the new one
    await addLoadedRssFeed(feed, result)
    const added = followed => followed.some(({ url }) => url === feed.url) ? followed : [...followed, feed]
    if (await store.dispatch('updateFollowedRssFeeds', added) === false) {
      throw new Error('The feed could not be saved')
    }
    updateMissingRssFeedAvatars([[feed, result]])
    return true
  } catch (error) {
    showFeedError(error)
    return false
  } finally {
    releaseBackgroundHold()
  }
}

/**
 * @param {unknown} error
 */
function showFeedError(error) {
  const message = error instanceof RssFeedBrowserCheckError
    ? t('Subscriptions.RSS Feeds.Feed Requires Browser Check')
    : t('Subscriptions.RSS Feeds.Feed Could Not Be Loaded')
  showToast({ message, icon: ['fas', 'circle-exclamation'] })
}

const retryingFeedUrls = shallowRef(new Set())

/**
 * @param {import('../../../helpers/rssFeeds').RssFeed} feed
 */
async function retryFeed(feed) {
  retryingFeedUrls.value = new Set([...retryingFeedUrls.value, feed.url])
  try {
    await retryRssFeed(feed)
  } catch (error) {
    showFeedError(error)
  } finally {
    retryingFeedUrls.value = new Set([...retryingFeedUrls.value].filter(url => url !== feed.url))
  }
}

const OPML_DIRECTORY_ID = 'rss-feeds-opml'

/**
 * Follows the feeds of an OPML file, such as the podcasts exported from a
 * podcast app. YouTube channels belong in the subscriptions instead.
 */
async function importOpml() {
  let response
  try {
    response = await readFileWithPicker(
      t('Subscriptions.RSS Feeds.OPML File'),
      { 'application/xml': ['.xml', '.opml'] },
      OPML_DIRECTORY_ID,
      'downloads'
    )
  } catch (error) {
    showToast({ message: `${t('Settings.Data Settings.Unable to read file')}: ${error}`, icon: ['fas', 'circle-exclamation'] })
    return
  }
  if (response === null) return

  const outlines = parseOpmlFeeds(response.content)
  const youTubeChannelCount = outlines.filter(({ xmlUrl }) => getOpmlYouTubeChannelId(xmlUrl) !== null).length
  /** @type {import('../../../helpers/rssFeeds').RssFeed[]} */
  const imported = outlines.flatMap(({ xmlUrl, title }) => {
    const url = getOpmlYouTubeChannelId(xmlUrl) === null ? normalizeHttpUrl(xmlUrl) : null
    return url === null ? [] : [{ url, title: title?.trim() ?? '' }]
  })
  if (imported.length === 0 && youTubeChannelCount === 0) {
    showToast({ message: t('Subscriptions.RSS Feeds.Invalid OPML File'), icon: ['fas', 'circle-exclamation'] })
    return
  }

  let addedCount = 0
  const saved = await store.dispatch('updateFollowedRssFeeds', followed => {
    const urls = new Set(followed.map(feed => feed.url))
    const added = imported.filter(feed => !urls.has(feed.url) && urls.add(feed.url))
    addedCount = added.length
    return [...followed, ...added]
  })
  if (saved === false) {
    showFeedsNotSavedToast()
    return
  }
  const messages = [
    ...(addedCount > 0 ? [t('Subscriptions.RSS Feeds.Feeds Imported', { count: addedCount }, addedCount)] : []),
    ...(addedCount === 0 && imported.length > 0 ? [t('Subscriptions.RSS Feeds.All Feeds Already Followed')] : []),
    ...(youTubeChannelCount > 0 ? [t('Subscriptions.RSS Feeds.YouTube Channels Skipped')] : [])
  ]
  showToast({
    message: messages.join(' '),
    icon: ['fas', addedCount > 0 ? 'check' : 'circle-exclamation'],
    // Users who only see important notifications still learn what was skipped
    important: youTubeChannelCount > 0,
  })
  // Loads the new feeds, which also finds their covers
  if (addedCount > 0) {
    await rssFeedCacheLoaded
    refreshRssFeeds(store.getters.getFollowedRssFeeds, { cachedUrls: getCachedRssFeedUrls() })
  }
}

/** Writes the followed feeds as OPML, for example to move podcasts to a podcast app */
async function exportOpml() {
  try {
    const written = await writeFileWithPicker(
      `rss-feeds-${getTodayDateStrLocalTimezone()}.opml`,
      buildOpml('RSS Feeds', feeds.value.map(feed => ({ xmlUrl: feed.url, title: feedName(feed) }))),
      t('Subscriptions.RSS Feeds.OPML File'),
      'application/xml',
      '.opml',
      OPML_DIRECTORY_ID,
      'downloads'
    )
    if (written) showToast({ message: t('Subscriptions.RSS Feeds.Feeds Exported'), icon: ['fas', 'check'] })
  } catch (error) {
    showToast({ message: `${t('Settings.Data Settings.Unable to write file')}: ${error}`, icon: ['fas', 'circle-exclamation'] })
  }
}

</script>

<style scoped src="./RssFeedSettings.css" />
