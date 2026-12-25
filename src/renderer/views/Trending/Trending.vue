<template>
  <div
    class="trendingPage"
  >
    <FtCard
      class="card"
    >
      <div class="pageHeader">
        <div class="titleRow">
          <h2 class="pageTitle">
            <FtIcon
              :icon="['fas', 'fire']"
              class="trendingIcon"
            />
            {{ $t("Trending.Trending") }}
          </h2>
          <!-- Like the Subscriptions header, the tabs and the refresh widget move below the title together -->
          <div class="tabsControlsRow">
            <FtTabs
              class="trendingInfoTabs"
              role="tablist"
              :aria-label="$t('Trending.Trending Tabs')"
            >
              <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
              <div
                ref="gamingTab"
                class="tab"
                role="tab"
                :aria-selected="currentTab === 'gaming'"
                aria-controls="trendingPanel"
                :tabindex="currentTab === 'gaming' ? 0 : -1"
                :class="{ selectedTab: currentTab === 'gaming' }"
                @click="changeTab('gaming')"
                @keydown.space.enter.prevent="changeTab('gaming')"
                @keydown.left.right="focusAdjacentTab('gaming', $event)"
              >
                <FtIcon
                  :icon="['fas', 'gamepad']"
                  class="trendingIcon"
                />
                {{ $t("Trending.Gaming") }}
              </div>
              <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
              <div
                ref="musicTab"
                class="tab"
                role="tab"
                :aria-selected="currentTab === 'music'"
                aria-controls="trendingPanel"
                :tabindex="currentTab === 'music' ? 0 : -1"
                :class="{ selectedTab: currentTab === 'music' }"
                @click="changeTab('music')"
                @keydown.space.enter.prevent="changeTab('music')"
                @keydown.left.right="focusAdjacentTab('music', $event)"
              >
                <FtIcon
                  :icon="['fas', 'music']"
                  class="trendingIcon"
                />
                {{ t("Trending.Music") }}
              </div>
              <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
              <div
                ref="sportsTab"
                class="tab"
                role="tab"
                :aria-selected="currentTab === 'sports'"
                aria-controls="trendingPanel"
                :tabindex="currentTab === 'sports' ? 0 : -1"
                :class="{ selectedTab: currentTab === 'sports' }"
                @click="changeTab('sports')"
                @keydown.space.enter.prevent="changeTab('sports')"
                @keydown.left.right="focusAdjacentTab('sports', $event)"
              >
                <FtIcon
                  :icon="['fas', 'trophy']"
                  class="trendingIcon"
                />
                {{ t("Trending.Sports") }}
              </div>
              <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
              <div
                ref="podcastsTab"
                class="tab"
                role="tab"
                :aria-selected="currentTab === 'podcasts'"
                aria-controls="trendingPanel"
                :tabindex="currentTab === 'podcasts' ? 0 : -1"
                :class="{ selectedTab: currentTab === 'podcasts' }"
                @click="changeTab('podcasts')"
                @keydown.space.enter.prevent="changeTab('podcasts')"
                @keydown.left.right="focusAdjacentTab('podcasts', $event)"
              >
                <FtIcon
                  :icon="['fas', 'podcast']"
                  class="trendingIcon"
                />
                {{ t("Channel.Podcasts.Podcasts") }}
              </div>
            </FtTabs>
            <FtRefreshWidget
              embedded
              class="headerRefreshWidget"
              :disable-refresh="isLoading[currentTab]"
              :last-refresh-timestamp="lastTrendingRefreshTimestamp"
              :title="$t('Trending.Trending')"
              @click="getTrendingInfo(true)"
            />
          </div>
        </div>
        <FtFixedBackground />
      </div>
      <div
        id="trendingPanel"
        role="tabpanel"
      >
        <FtLoader
          v-if="isLoading[currentTab]"
        />
        <FtStatusMessage
          v-else-if="currentErrorMessage"
          role="status"
          :tone="isBackendSupported ? 'error' : 'neutral'"
          :icon="isBackendSupported ? ['fas', 'circle-exclamation'] : ['fas', 'server']"
          :message="currentErrorMessage"
        >
          <FtButton
            v-if="isBackendSupported"
            :label="t('User Playlists.SinglePlaylistView.Retry')"
            :icon="['fas', 'arrows-rotate']"
            variant="filled"
            theme="primary"
            @click="getTrendingInfo(true)"
          />
        </FtStatusMessage>
        <FtElementList
          v-else
          :key="currentTab"
          appear
          :data="shownResults"
        />
      </div>
    </FtCard>
  </div>
</template>

<script setup>
import FtTabs from '../../components/FtTabs/FtTabs.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../components/FtButton/FtButton.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtFixedBackground from '../../components/FtFixedBackground/FtFixedBackground.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtRefreshWidget from '../../components/FtRefreshWidget/FtRefreshWidget.vue'

import store from '../../store/index'
import { useTabContext } from '../../tabs/TabContext'

import { getRelativeTimeFromDate, showApiErrorToast } from '../../helpers/utils'
import { useTabToast } from '../../composables/useTabToast'
import { getLocalTrending } from '../../helpers/api/local'
import { useFeedRefreshShortcut } from '../../composables/useFeedRefreshShortcut'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'

const { t } = useI18n()
const showTabToast = useTabToast()

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => {
  return store.getters.getBackendPreference
})

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => {
  return store.getters.getBackendFallback
})

const relativeTimeNow = useRelativeTimeClock()

const lastTrendingRefreshTimestamp = computed(() => {
  return getRelativeTimeFromDate(store.getters.getLastTrendingRefreshTimestamp[currentTab.value], true, true, relativeTimeNow.value)
})

/** @type {import('vue').ComputedRef<string>} */
const region = computed(() => {
  return store.getters.getRegion.toUpperCase()
})

/** @type {import('vue').ComputedRef<{ gaming: any[] | null, music: any[] | null, sports: any[] | null, podcasts: any[] | null }>} */
const trendingCache = computed(() => {
  return store.getters.getTrendingCacheForRegion(region.value)
})

const isLoading = ref({ gaming: false, music: false, sports: false, podcasts: false })
const errorMessages = ref({ gaming: null, music: null, sports: null, podcasts: null })

const { tabId } = useTabContext()
const currentTabStorageKey = tabId ? `Trending/${tabId}/currentTab` : 'Trending/currentTab'

/** @type {import('vue').Ref<'gaming' | 'music' | 'sports' | 'podcasts'>} */
const currentTab = ref('gaming')

const isBackendSupported = computed(() => {
  return process.env.SUPPORTS_LOCAL_API && (backendFallback.value || backendPreference.value === 'local')
})

const currentErrorMessage = computed(() => {
  if (!isBackendSupported.value) {
    return t('Trending.Unsupported Backend')
  }

  return errorMessages.value[currentTab.value]
})

const shownResults = computed(() => {
  return trendingCache.value[currentTab.value] ?? []
})

// Restore last used tab so navigating into a video and back returns here
const lastCurrentTabId = sessionStorage.getItem(currentTabStorageKey)
if (lastCurrentTabId !== null && Object.hasOwn(isLoading.value, lastCurrentTabId)) {
  currentTab.value = lastCurrentTabId
}

const cacheEntry = trendingCache.value[currentTab.value]

if (cacheEntry === null) {
  onMounted(() => {
    getTrendingInfo()
  })
}

function getTrendingInfo(refresh = false) {
  const category = currentTab.value

  if (isLoading.value[category]) {
    return
  }

  if (!isBackendSupported.value) {
    return
  }

  if (refresh) {
    store.commit('clearTrendingCache', category)
  }

  getTrendingInfoLocal(category)
}

/**
 * @param {'gaming' | 'music' | 'sports' | 'podcasts'} category
 */
async function getTrendingInfoLocal(category) {
  isLoading.value[category] = true
  errorMessages.value[category] = null

  const requestedRegion = region.value
  try {
    const results = await getLocalTrending(requestedRegion, category)

    // Results for a region changed while loading are stale and refetched below.
    if (requestedRegion === region.value) {
      store.commit('setTrendingCache', { value: results, page: category, region: requestedRegion })
      store.commit('setLastTrendingRefreshTimestamp', { page: category, timestamp: new Date() })

      if (currentTab.value === category) {
        nextTick(() => {
          // Only recover focus lost to the disabled refresh button; never take
          // it from an element the user moved to while the results loaded.
          const activeElement = document.activeElement
          if (currentTab.value === category && (activeElement === null || activeElement === document.body)) {
            focusTab(category)
          }
        })
      }
    }
  } catch (error) {
    console.error(error)
    // A failure for a region changed while loading is refetched below.
    if (requestedRegion === region.value) {
      errorMessages.value[category] = t('Trending.Load Error')

      if (currentTab.value === category) {
        const errorMessage = t('Local API Error (Click to copy)')
        showApiErrorToast(errorMessage, error, showTabToast)
      }
    }
  } finally {
    isLoading.value[category] = false
  }

  if (requestedRegion !== region.value && currentTab.value === category) {
    getTrendingInfo()
  }
}

const gamingTab = useTemplateRef('gamingTab')
const musicTab = useTemplateRef('musicTab')
const sportsTab = useTemplateRef('sportsTab')
const podcastsTab = useTemplateRef('podcastsTab')

/**
 * @param {'gaming' | 'music' | 'sports' | 'podcasts'} tab
 * @param {KeyboardEvent} event
 */
function focusAdjacentTab(tab, event) {
  if (event.altKey) { return }

  event.preventDefault()
  store.dispatch('showOutlines')

  const tabs = ['gaming', 'music', 'sports', 'podcasts']
  const back = (event.key === 'ArrowLeft') !== (getComputedStyle(event.currentTarget).direction === 'rtl')
  focusTab(tabs[(tabs.indexOf(tab) + (back ? tabs.length - 1 : 1)) % tabs.length])
}

/**
 * @param {string} tab
 */
function focusTab(tab) {
  switch (tab) {
    case 'gaming':
      gamingTab.value?.focus()
      break
    case 'music':
      musicTab.value?.focus()
      break
    case 'sports':
      sportsTab.value?.focus()
      break
    case 'podcasts':
      podcastsTab.value?.focus()
      break
  }
}

/**
 * @param {'gaming' | 'music' | 'sports' | 'podcasts'} tab
 */
function changeTab(tab) {
  if (tab === currentTab.value) {
    return
  }

  currentTab.value = tab

  // Save last used tab, restored when the view is mounted again
  sessionStorage.setItem(currentTabStorageKey, tab)

  const cacheEntry = trendingCache.value[tab]

  if (cacheEntry === null && !isLoading.value[tab] && errorMessages.value[tab] === null) {
    getTrendingInfo()
  }
}

// Results cached for another region are stale, so a kept-alive page reloads.
// Errors from that region must not keep the other categories from loading.
watch(region, () => {
  errorMessages.value = { gaming: null, music: null, sports: null, podcasts: null }
  if (trendingCache.value[currentTab.value] === null) getTrendingInfo()
})

useFeedRefreshShortcut(() => !isLoading.value[currentTab.value], () => getTrendingInfo(true))
</script>

<style scoped src="./Trending.css" />
