<template>
  <div>
    <FtCard class="card">
      <h2
        :id="headingId"
        class="pageTitle"
      >
        <FtIcon
          :icon="PLATFORM_ICONS.twitch"
          class="headingIcon"
        />
        {{ twitch.name }}
      </h2>
      <FtInput
        class="twitchSearch"
        input-type="search"
        :label="t('Twitch Page.Search')"
        :placeholder="t('Twitch Page.Search Placeholder')"
        :action-button-label="t('Twitch Page.Search')"
        :icon="['fas', 'magnifying-glass']"
        :value="query"
        :maxlength="200"
        @click="search"
        @input="text => { if (!text.trim()) search('') }"
        @clear="search('')"
      />
      <FtTabs
        class="channelTabs"
        role="tablist"
        :aria-labelledby="headingId"
      >
        <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -- the tabs use a roving tabindex, which the rule can't see -->
        <div
          v-for="tab in TABS"
          :id="`${panelId}-${tab}`"
          :key="tab"
          :ref="element => setTabRef(tab, element)"
          class="tab"
          role="tab"
          :aria-selected="currentTab === tab"
          :aria-controls="panelId"
          :tabindex="currentTab === tab ? 0 : -1"
          :data-twitch-tab="tab"
          @click="changeTab(tab)"
          @keydown.space.enter.prevent="changeTab(tab)"
          @keydown.left.right="focusNextTab(tab, $event)"
        >
          <FtIcon
            :icon="TAB_ICONS[tab]"
            class="tabIcon"
          />
          {{ tabLabels[tab] }}
        </div>
      </FtTabs>
    </FtCard>
    <FtCard
      :id="panelId"
      class="card"
      role="tabpanel"
      :aria-labelledby="`${panelId}-${currentTab}`"
    >
      <PlatformSearchResults
        v-if="query && currentTab !== 'following'"
        :platform="twitch"
        :query="query"
        :type="currentTab"
      />
      <template v-else>
        <PlatformFilters
          v-if="currentTab === 'channels'"
          class="liveFilters"
          :platform="twitch"
          :options="twitch.liveStreamFilters"
          :filters="filters"
          @change="updateRoute"
        />
        <FtLoader v-if="browseLoading" />
        <FtStatusMessage
          v-else-if="browseError"
          role="alert"
          :message="t('Platforms.Load Error', { platform: twitch.name })"
        >
          <FtButton
            :label="t('User Playlists.SinglePlaylistView.Retry')"
            :icon="['fas', 'arrows-rotate']"
            variant="filled"
            theme="primary"
            @click="loadBrowse"
          />
        </FtStatusMessage>
        <template v-else-if="currentTab === 'following'">
          <!-- The lists have every channel followed when the tab loaded, so
               unfollowing the last one keeps its card to follow it again -->
          <FtStatusMessage
            v-if="following.live.length === 0 && following.offline.length === 0"
            tone="neutral"
            :icon="['fas', 'users']"
            :message="t('Twitch Page.No Followed Channels')"
          />
          <template v-else>
            <section data-twitch-following="live">
              <h3>{{ t('Global.Live') }}</h3>
              <FtStatusMessage
                v-if="following.live.length === 0"
                compact
                tone="neutral"
                :icon="['fas', 'tower-broadcast']"
                :message="t('Twitch Page.No Followed Channels Live')"
              />
              <PlatformResultList
                v-else
                appear
                :results="following.live"
              />
            </section>
            <section
              v-if="following.offline.length > 0"
              data-twitch-following="offline"
            >
              <h3>{{ t('Twitch Page.Offline') }}</h3>
              <PlatformResultList
                appear
                :results="following.offline"
              />
            </section>
          </template>
        </template>
        <template v-else>
          <FtStatusMessage
            v-if="browseResults.length === 0"
            tone="neutral"
            :icon="['fas', 'box-archive']"
            :message="t('Platforms.Empty Tab')"
          />
          <!-- Each tab and set of filters mounts its own list, so it enters
               like channel tabs do instead of reflowing the previous grid -->
          <PlatformResultList
            :key="`${currentTab}:${filtersKey}`"
            appear
            :results="browseResults"
          />
          <!-- A later page that failed loads again with the next page button -->
          <FtStatusMessage
            v-if="moreError"
            compact
            role="alert"
            :message="t('Platforms.Load Error', { platform: twitch.name })"
          />
          <FtAutoLoadNextPageWrapper
            v-if="browseContinuation !== null"
            :key="`${currentTab}:${filtersKey}:${autoLoadRevision}`"
            :loading="moreLoading"
            :paused="moreError"
            @load-next-page="loadMoreStreams"
          >
            <div
              class="getNextPage"
              role="button"
              tabindex="0"
              @click="loadMoreStreams"
              @keydown.enter.space.prevent="loadMoreStreams"
            >
              <FtIcon :icon="['fas', 'magnifying-glass']" /> {{ t('Search Filters.Fetch more results') }}
            </div>
          </FtAutoLoadNextPageWrapper>
        </template>
      </template>
    </FtCard>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { FtIcon } from '@opentubex/icons'

import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtInput from '../../components/FtInput/FtInput.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtTabs from '../../components/FtTabs/FtTabs.vue'
import PlatformFilters from '../../components/PlatformFilters/PlatformFilters.vue'
import PlatformResultList from '../../components/PlatformResultList/PlatformResultList.vue'
import PlatformSearchResults from '../../components/PlatformSearchResults/PlatformSearchResults.vue'

import { useAutoLoadRevision } from '../../composables/useAutoLoadRevision'
import { usePlatformFilters } from '../../composables/usePlatformFilters'
import { getPlatformFetch } from '../../helpers/platformFetch'
import { getFollowedChannels } from '../../helpers/platformFeed'
import twitch from '../../../platforms/twitch'
import { fetchTwitchChannels } from '../../../twitchFollows'
import { getTwitchChannelUrl } from '../../../twitchUrls'
import { PLATFORM_ICONS } from '../../../platforms/routes'
import { appendPlatformResults } from '../../../platforms/results'

/**
 * Without a search, these tabs list the most watched categories, live streams
 * of every category, and the followed channels, which a search doesn't cover
 */
const TABS = /** @type {const} */ (['categories', 'channels', 'following'])
const TAB_ICONS = {
  categories: ['fas', 'gamepad'],
  channels: ['fas', 'circle-user'],
  following: ['fas', 'heart']
}

const { locale, t } = useI18n()
const route = useRoute()
const headingId = useId()
const panelId = useId()

const tabLabels = computed(() => ({
  categories: t('Platforms.Categories'),
  channels: t('Search Filters.Type.Channels'),
  following: t('Twitch Page.Following')
}))

// The search and tab stay in the address, so back and reload return to them
const query = computed(() => typeof route.query.query === 'string' ? route.query.query.trim() : '')
const currentTab = computed(() => TABS.includes(/** @type {any} */ (route.query.tab)) ? route.query.tab : TABS[0])

const { filters, filtersKey, updateQuery: updateRoute } = usePlatformFilters(computed(() => twitch), computed(() => twitch.liveStreamFilters))

/**
 * @param {string} text
 */
function search(text) {
  // Searches cover all of Twitch, so one started from the followed channels shows matching channels
  updateRoute({ query: text.trim() || undefined, ...(currentTab.value === 'following' && text.trim() ? { tab: 'channels' } : {}) })
}

/**
 * @param {string} tab
 */
function changeTab(tab) {
  if (tab !== currentTab.value) updateRoute({ tab, ...(tab === 'following' ? { query: undefined } : {}) })
}

/** @type {Map<string, HTMLElement>} */
const tabRefs = new Map()

/**
 * @param {string} tab
 * @param {unknown} element
 */
function setTabRef(tab, element) {
  if (element instanceof HTMLElement) tabRefs.set(tab, element)
  else tabRefs.delete(tab)
}

/**
 * @param {string} tab
 * @param {KeyboardEvent} event
 */
function focusNextTab(tab, event) {
  // Alt+Left and Alt+Right navigate back and forward
  if (event.altKey) return
  event.preventDefault()
  const back = (event.key === 'ArrowLeft') !== (getComputedStyle(event.currentTarget).direction === 'rtl')
  const next = TABS[(TABS.indexOf(/** @type {any} */ (tab)) + (back ? TABS.length - 1 : 1)) % TABS.length]
  changeTab(next)
  tabRefs.get(next)?.focus()
}

/** @type {import('vue').ShallowRef<import('../../../platforms/types').PlatformResult[]>} */
const browseResults = shallowRef([])
/** The next page of the live streams, null after the last and on the other tabs */
const browseContinuation = ref(/** @type {string | null} */ (null))
const browseLoading = ref(false)
const browseError = ref(false)
const moreLoading = ref(false)
const moreError = ref(false)
let browseGeneration = 0
/** @type {AbortController | null} */
let browseController = null

const followedChannels = computed(() => getFollowedChannels().filter(channel => channel.platform === 'twitch'))
const followedIds = computed(() => followedChannels.value.map(channel => channel.id))
/**
 * The live streams of the followed channels, and the other channels
 * @type {import('vue').ShallowRef<{ live: import('../../../platforms/types').PlatformResult[], offline: import('../../../platforms/types').PlatformResult[] }>}
 */
const following = shallowRef({ live: [], offline: [] })
/** The followed channels that the tab loaded */
let loadedFollowedIds = new Set()

/**
 * @param {AbortSignal} signal
 */
async function loadFollowing(signal) {
  const channels = followedChannels.value
  loadedFollowedIds = new Set(followedIds.value)
  if (channels.length === 0) return { live: [], offline: [] }
  const { channels: current, feed } = await fetchTwitchChannels(getPlatformFetch(twitch.id), followedIds.value, { liveOnly: true, collaborations: true, signal })
  const currentById = new Map(current.map(channel => [channel.id, channel]))
  const liveIds = new Set(feed.live.map(item => item.channelId))
  // Channels that Twitch doesn't know anymore stay listed, so they can be unfollowed
  const latest = channels.map((channel) => {
    const found = currentById.get(channel.id)
    const avatar = found?.avatar ?? channel.avatar
    return {
      platform: 'twitch',
      id: channel.id,
      name: found?.name ?? channel.name,
      url: found ? getTwitchChannelUrl(found.login) : channel.url,
      ...(avatar ? { avatar } : {})
    }
  })
  const avatars = new Map(latest.map(channel => [channel.id, channel.avatar]))
  const collator = new Intl.Collator(locale.value, { sensitivity: 'base' })
  return {
    live: feed.live.map((item) => {
      const authorAvatar = avatars.get(item.channelId)
      return { kind: /** @type {const} */ ('item'), item: authorAvatar ? { ...item, authorAvatar } : item }
    }),
    offline: latest
      .filter(channel => !liveIds.has(channel.id))
      .sort((a, b) => collator.compare(a.name, b.name))
      .map(channel => ({ kind: /** @type {const} */ ('channel'), channel }))
  }
}

/** Loads the list of the tab, unless a search shows another */
async function loadBrowse() {
  const generation = ++browseGeneration
  browseController?.abort()
  browseResults.value = []
  browseContinuation.value = null
  following.value = { live: [], offline: [] }
  browseError.value = false
  moreLoading.value = false
  moreError.value = false
  if (query.value && currentTab.value !== 'following') {
    browseLoading.value = false
    return
  }
  const controller = new AbortController()
  browseController = controller
  browseLoading.value = true
  try {
    if (currentTab.value === 'following') {
      const results = await loadFollowing(controller.signal)
      if (generation === browseGeneration) following.value = results
      return
    }
    const fetch = getPlatformFetch(twitch.id)
    if (currentTab.value === 'categories') {
      const results = (await twitch.getTopCategories(fetch, controller.signal)).map(category => ({ kind: /** @type {const} */ ('category'), category }))
      if (generation === browseGeneration) browseResults.value = results
      return
    }
    const { items, continuation } = await twitch.getLiveStreams(fetch, filters.value, null, controller.signal)
    if (generation !== browseGeneration) return
    browseResults.value = itemResults(items)
    browseContinuation.value = continuation
  } catch (error) {
    if (generation !== browseGeneration) return
    console.error('Failed to load Twitch', error)
    browseError.value = true
  } finally {
    if (generation === browseGeneration) browseLoading.value = false
  }
}

/**
 * @param {import('../../../platforms/types').PlatformItem[]} items
 */
function itemResults(items) {
  return items.map(item => ({ kind: /** @type {const} */ ('item'), item }))
}

const autoLoadRevision = useAutoLoadRevision(() => browseContinuation.value)

/** Loads the next page of the live streams below the ones the tab shows */
async function loadMoreStreams() {
  if (moreLoading.value || browseContinuation.value === null) return
  const generation = browseGeneration
  moreLoading.value = true
  moreError.value = false
  try {
    const { items, continuation } = await twitch.getLiveStreams(getPlatformFetch(twitch.id), filters.value, browseContinuation.value, browseController?.signal)
    if (generation !== browseGeneration) return
    browseResults.value = appendPlatformResults(browseResults.value, itemResults(items))
    browseContinuation.value = continuation
  } catch (error) {
    if (generation !== browseGeneration) return
    console.error('Failed to load more Twitch streams', error)
    moreError.value = true
  } finally {
    if (generation === browseGeneration) moreLoading.value = false
  }
}

onBeforeUnmount(() => {
  browseGeneration++
  browseController?.abort()
})

watch([
  () => currentTab.value === 'following' ? '' : query.value,
  currentTab,
  () => currentTab.value === 'channels' ? filtersKey.value : ''
], loadBrowse, { immediate: true })

// Channels followed meanwhile, also through the sync with the Twitch account,
// load in. Unfollowed ones stay, so that they can be followed again.
watch(followedIds, (ids) => {
  if (currentTab.value === 'following' && ids.some(id => !loadedFollowedIds.has(id))) loadBrowse()
})
</script>

<style scoped src="../ExternalChannel/ExternalChannel.css" />
<style scoped>
.pageTitle {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-block: 0 16px;
}

.headingIcon {
  color: var(--primary-color);
}

.twitchSearch {
  inline-size: 100%;
}

/* With the list items' own padding, their thumbnails sit as far below the
   filters as the filters' labels below the card's edge */
.liveFilters {
  margin-block-end: calc(10px * var(--ui-density));
}
</style>
