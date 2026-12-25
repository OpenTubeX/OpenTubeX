<template>
  <div>
    <FtLoader
      v-if="isLoading"
      :fullscreen="true"
    />
    <FtCard
      v-else
      class="card"
    >
      <h2 :id="headingId">
        <ft-icon
          :icon="['fas', 'hashtag']"
          aria-hidden="false"
          class="headingIcon"
        />
        <bdi>{{ hashtag }}</bdi>
      </h2>
      <p
        v-if="statsText"
        class="hashtagStats"
      >
        {{ statsText }}
      </p>
      <FtTabs
        v-if="hasShortsTab"
        class="hashtagTabs"
        :aria-labelledby="headingId"
      >
        <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
        <div
          :id="videosTabId"
          ref="videosTab"
          class="tab"
          role="tab"
          :aria-selected="currentTab === 'videos'"
          :aria-controls="panelId"
          :tabindex="currentTab === 'videos' ? 0 : -1"
          @click="changeTab('videos')"
          @keydown.space.enter.prevent="changeTab('videos')"
          @keydown.left.right="focusTab(shortsTab, $event)"
        >
          <FtIcon
            :icon="['fa', 'video']"
            class="tabIcon"
          />
          {{ $t('Global.Videos') }}
        </div>
        <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
        <div
          :id="shortsTabId"
          ref="shortsTab"
          class="tab"
          role="tab"
          :aria-selected="currentTab === 'shorts'"
          :aria-controls="panelId"
          :tabindex="currentTab === 'shorts' ? 0 : -1"
          @click="changeTab('shorts')"
          @keydown.space.enter.prevent="changeTab('shorts')"
          @keydown.left.right="focusTab(videosTab, $event)"
        >
          <FtIcon
            :icon="['fa', 'clapperboard']"
            class="tabIcon"
          />
          {{ $t('Global.Shorts') }}
        </div>
      </FtTabs>
      <div
        :id="panelId"
        :role="hasShortsTab ? 'tabpanel' : undefined"
        :aria-labelledby="hasShortsTab ? (currentTab === 'shorts' ? shortsTabId : videosTabId) : undefined"
      >
        <FtLoader v-if="currentTab === 'shorts' && isLoadingShorts" />
        <FtElementList
          v-else-if="shownItems.length > 0"
          :key="currentTab"
          :data="shownItems"
          :youtube-style-shorts="currentTab === 'shorts' && useCustomShortsPlayer"
        />
        <FtStatusMessage
          v-else-if="unsupported"
          tone="neutral"
          :icon="['fas', 'server']"
          :message="$t('Yattee Server.Unsupported page', { fallbackSetting: $t('Settings.General Settings.Fallback to Non-Preferred Backend on Failure') })"
        />
        <FtStatusMessage
          v-else-if="currentTab === 'shorts' ? shortsLoadFailed : loadFailed"
          :message="$t('Hashtag.Load Error')"
        >
          <FtButton
            :label="$t('User Playlists.SinglePlaylistView.Retry')"
            :icon="['fas', 'arrows-rotate']"
            variant="filled"
            theme="primary"
            @click="currentTab === 'shorts' ? changeTab('shorts') : reloadHashtag()"
          />
        </FtStatusMessage>
        <FtStatusMessage
          v-else
          tone="neutral"
          :icon="['fas', 'hashtag']"
          :message="$t('Hashtag.This hashtag does not currently have any videos')"
        />

        <FtAutoLoadNextPageWrapper
          v-if="hasMoreResults"
          :key="`${currentTab}:${autoLoadRevision}`"
          :loading="isLoadingMore"
          :paused="nextPageFailed"
          @load-next-page="handleFetchMore"
        >
          <div
            class="getNextPage"
            role="button"
            tabindex="0"
            @click="handleFetchMore"
            @keydown.enter.space.prevent="handleFetchMore"
          >
            <FtIcon :icon="['fas', 'magnifying-glass']" /> {{ $t("Search Filters.Fetch more results") }}
          </div>
        </FtAutoLoadNextPageWrapper>
        <p
          v-else-if="shownItems.length > 0"
          class="message paginationStatus"
          role="status"
        >
          {{ $t("Search Filters.There are no more results for this search") }}
        </p>
      </div>
    </FtCard>
  </div>
</template>
<script setup>
import { computed, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { FtIcon } from '@opentubex/icons'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtTabs from '../../components/FtTabs/FtTabs.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import store from '../../store/index'
import { usesInvidiousApi } from '../../../apiBackends'
import { invidiousFallbackSignal, requestLocalWithFallback } from '../../helpers/api/fallback'
import { useRoute } from 'vue-router'
import { useAutoLoadRevision } from '../../composables/useAutoLoadRevision'
import { useOwnRoute } from '../../composables/useOwnRoute'
import { getHashtagLocal, getHashtagShortsLocal, getHashtagVideosLocal, HASHTAG_PAGE_SIZE, hasHashtagShortsTab, parseLocalHashtagHeader, parseLocalListVideo, parseShort } from '../../helpers/api/local'
import { parseInRequestLanguage } from '../../helpers/youtube-text'
import { formatNumber, getInvidiousApiErrorMessage, showInvidiousFallbackToast, showApiErrorToast, showToast } from '../../helpers/utils'
import { getHashtagInvidious } from '../../helpers/api/invidious'
import { YatteeUnsupportedError } from '../../helpers/api/yattee'
import { isRoundedNumber } from '../../helpers/viewCounts'
import { useI18n } from 'vue-i18n'
import { useTabTitle } from '../../tabs/TabContext'
const { t } = useI18n()

const route = useRoute()
const isOwnRoute = useOwnRoute(route)
const setTabTitle = useTabTitle()

const headingId = useId()
const panelId = useId()
const videosTabId = useId()
const shortsTabId = useId()
const videosTab = useTemplateRef('videosTab')
const shortsTab = useTemplateRef('shortsTab')

const hashtag = ref('')
const hashtagFeed = shallowRef(null)
/** @type {import('vue').Ref<number | null>} */
const nextVideosPosition = ref(null)
/** @type {import('vue').ShallowRef<{ videoCount: number | null, channelCount: number | null }>} */
const counts = shallowRef({ videoCount: null, channelCount: null })
const videos = shallowRef([])
/** @type {import('vue').Ref<'videos' | 'shorts'>} */
const currentTab = ref('videos')
const shorts = shallowRef([])
const shortsContinuationData = shallowRef(null)
const shortsLoaded = ref(false)
const isLoadingShorts = ref(false)
/** @type {import('vue').Ref<'local' | 'invidious'>} */
const apiUsed = ref('local')
const pageNumber = ref(1)
const isLoading = ref(true)
const isLoadingMore = ref(false)
// A failed continuation waits for the user to retry, so auto-loading cannot loop.
const nextPageFailed = ref(false)
const hasMoreVideos = ref(false)
const unsupported = ref(false)
const loadFailed = ref(false)
const shortsLoadFailed = ref(false)

const hasShortsTab = computed(() => hashtagFeed.value !== null && hasHashtagShortsTab(hashtagFeed.value))
const shownItems = computed(() => currentTab.value === 'shorts' ? shorts.value : videos.value)
// Each loaded page checks again whether the end of the list is in view, also
// one that finishes after switching tabs, whose request the guard dropped.
const autoLoadRevision = useAutoLoadRevision(() => [nextVideosPosition.value, shortsContinuationData.value, pageNumber.value])
const hasMoreResults = computed(() => currentTab.value === 'shorts' ? shortsContinuationData.value !== null : hasMoreVideos.value)

/**
 * YouTube only provides rounded counts (e.g. 47M), so keep them compact
 * @param {number} count
 */
function formatCount(count) {
  return formatNumber(count, isRoundedNumber(count) ? { notation: 'compact' } : undefined)
}

/** @type {import('vue').ComputedRef<string>} */
const statsText = computed(() => {
  const { videoCount, channelCount } = counts.value
  return [
    videoCount !== null && t('Global.Counts.Video Count', { count: formatCount(videoCount) }, videoCount),
    channelCount !== null && t('Global.Counts.Channel Count', { count: formatCount(channelCount) }, channelCount)
  ].filter(Boolean).join(' • ')
})

const useCustomShortsPlayer = computed(() => store.getters.getUseCustomShortsPlayer)

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => {
  return store.getters.getBackendPreference
})

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => {
  return store.getters.getBackendFallback
})

onMounted(() => {
  getHashtag()
})

watch(() => route.params.hashtag, () => {
  if (isOwnRoute()) {
    reloadHashtag()
  } else {
    // Responses for the hashtag the page is leaving are no longer shown
    requestGeneration++
  }
})

function reloadHashtag() {
  resetData()
  getHashtag()
}

/**
 * Incremented for each opened hashtag, so responses for a hashtag the page
 * has since left are ignored. Fallback requests keep the hashtag's generation.
 */
let requestGeneration = 0

function resetData() {
  isLoading.value = true
  unsupported.value = false
  loadFailed.value = false
  shortsLoadFailed.value = false
  hashtagFeed.value = null
  nextVideosPosition.value = null
  currentTab.value = 'videos'
  shorts.value = []
  shortsContinuationData.value = null
  shortsLoaded.value = false
  isLoadingShorts.value = false
  counts.value = { videoCount: null, channelCount: null }
  videos.value = []
  apiUsed.value = 'local'
  pageNumber.value = 1
  isLoadingMore.value = false
  nextPageFailed.value = false
  hasMoreVideos.value = false
}

async function getHashtag() {
  const generation = ++requestGeneration
  // Hashtag pages only exist in lowercase, querying them with the casing used in
  // a video description (e.g. `#ShiorinSketch`) returns no videos at all
  hashtag.value = decodeURIComponent(route.params.hashtag).toLowerCase()
  if (process.env.SUPPORTS_LOCAL_API && backendPreference.value === 'local') {
    await getLocalHashtag(generation)
  } else {
    await getInvidiousHashtag(generation)
  }
  if (generation === requestGeneration) {
    setTabTitle(`#${hashtag.value}`)
  }
}

/**
 * @param {number} generation
 * @param {number} page
 */
async function getInvidiousHashtag(generation, page = 1) {
  try {
    // Only the first page falls back
    const signal = page === 1 ? invidiousFallbackSignal({ backend: backendPreference.value, fallback: backendFallback.value }) : undefined
    const fetchedVideos = await getHashtagInvidious(hashtag.value, page, signal)
    if (generation !== requestGeneration) return
    isLoading.value = false
    apiUsed.value = 'invidious'
    videos.value = videos.value.concat(fetchedVideos)
    hasMoreVideos.value = fetchedVideos.length > 0
    pageNumber.value += 1
  } catch (error) {
    if (generation !== requestGeneration) return
    console.error(error)
    const isUnsupported = error instanceof YatteeUnsupportedError
    if (!isUnsupported) {
      showApiErrorToast(getInvidiousApiErrorMessage(backendPreference.value), error)
    }
    if (page > 1) {
      // Another backend can only start over at its first page, which would
      // replace the loaded videos, so keep them and let the user retry.
      nextPageFailed.value = true
    } else if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      resetData()
      getLocalHashtag(generation)
    } else {
      unsupported.value = isUnsupported
      loadFailed.value = !isUnsupported
      isLoading.value = false
    }
  }
}

/**
 * @param {number} generation
 */
async function getLocalHashtag(generation) {
  try {
    const hashtagData = await requestLocalWithFallback({ backend: backendPreference.value, fallback: backendFallback.value }, undefined, signal => getHashtagLocal(hashtag.value, signal))
    if (generation !== requestGeneration) return
    counts.value = parseInRequestLanguage(hashtagData, () => parseLocalHashtagHeader(hashtagData.header))
    videos.value = parseInRequestLanguage(hashtagData, () => hashtagData.videos.map((video) => parseLocalListVideo(video)).filter(_ => _))
    apiUsed.value = 'local'
    hashtagFeed.value = hashtagData
    nextVideosPosition.value = videos.value.length > 0 ? HASHTAG_PAGE_SIZE : null
    hasMoreVideos.value = nextVideosPosition.value !== null
    isLoading.value = false
  } catch (error) {
    if (generation !== requestGeneration) return
    console.error(error)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, error)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      resetData()
      getInvidiousHashtag(generation)
    } else {
      loadFailed.value = true
      isLoading.value = false
    }
  }
}

/**
 * @param {number} generation
 */
async function getLocalHashtagMore(generation) {
  try {
    const shownVideoIds = new Set(videos.value.map(video => video.videoId))
    const { videos: newVideos, nextPosition } = await getHashtagVideosLocal(hashtagFeed.value, hashtag.value, nextVideosPosition.value, shownVideoIds)
    if (generation !== requestGeneration) return
    nextVideosPosition.value = nextPosition
    hasMoreVideos.value = nextPosition !== null
    videos.value = videos.value.concat(newVideos)
  } catch (error) {
    if (generation !== requestGeneration) return
    console.error(error)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, error)
    // Keep the loaded videos; see getInvidiousHashtag.
    nextPageFailed.value = true
  }
}

/**
 * @param {HTMLElement | null} tab
 * @param {KeyboardEvent} event
 */
function focusTab(tab, event) {
  if (event.altKey) return

  event.preventDefault()
  store.dispatch('showOutlines')
  tab?.focus()
}

/**
 * @param {'videos' | 'shorts'} tab
 */
async function changeTab(tab) {
  currentTab.value = tab
  nextPageFailed.value = false
  if (tab !== 'shorts' || shortsLoaded.value || isLoadingShorts.value) {
    return
  }

  const feed = hashtagFeed.value
  isLoadingShorts.value = true
  shortsLoadFailed.value = false
  try {
    const shortsData = await getHashtagShortsLocal(feed)
    // Ignore responses for a hashtag the page has since left.
    if (feed !== hashtagFeed.value) return
    shorts.value = parseInRequestLanguage(shortsData, () => shortsData.videos.map(short => parseShort(short)))
    shortsContinuationData.value = shortsData.has_continuation ? shortsData : null
    shortsLoaded.value = true
  } catch (error) {
    console.error(error)
    showApiErrorToast(t('Local API Error (Click to copy)'), error)
    if (feed === hashtagFeed.value) {
      shortsLoadFailed.value = true
    }
  } finally {
    if (feed === hashtagFeed.value) {
      isLoadingShorts.value = false
    }
  }
}

async function getLocalHashtagShortsMore() {
  const feed = hashtagFeed.value
  try {
    const continuation = await shortsContinuationData.value.getContinuation()
    if (feed !== hashtagFeed.value) return
    shortsContinuationData.value = continuation.has_continuation ? continuation : null
    shorts.value = shorts.value.concat(parseInRequestLanguage(continuation, () => continuation.videos.map(short => parseShort(short))))
  } catch (error) {
    if (feed !== hashtagFeed.value) return
    console.error(error)
    showApiErrorToast(t('Local API Error (Click to copy)'), error)
    nextPageFailed.value = true
  }
}

async function handleFetchMore() {
  if (isLoadingMore.value) {
    return
  }

  const generation = requestGeneration
  const tab = currentTab.value
  isLoadingMore.value = true
  nextPageFailed.value = false
  try {
    if (tab === 'shorts') {
      await getLocalHashtagShortsMore()
    } else if (process.env.SUPPORTS_LOCAL_API && apiUsed.value === 'local') {
      await getLocalHashtagMore(generation)
    } else if (apiUsed.value === 'invidious') {
      await getInvidiousHashtag(generation, pageNumber.value)
    }
  } finally {
    if (generation === requestGeneration) {
      isLoadingMore.value = false
    }
    // A failure from the previous tab must not pause the selected one.
    if (generation === requestGeneration && currentTab.value !== tab) nextPageFailed.value = false
  }
}
</script>
<style scoped src="./Hashtag.css" />
