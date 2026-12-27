<template>
  <div>
    <FtCard class="videoRecordsPage">
      <h2 class="pageTitle">
        <FtIcon
          :icon="['fas', 'link-slash']"
          class="headingIcon"
        />
        {{ t('Removed Videos.Removed Videos') }}
      </h2>
      <p class="pageDescription">
        {{ t('Removed Videos.Description') }}
      </p>
      <div
        v-if="!trackingEnabled"
        class="pageNotice"
      >
        <span>{{ t('Removed Videos.Tracking Off') }}</span>
        <FtButton
          :label="t('Removed Videos.Open Settings')"
          :icon="['fas', 'gear']"
          @click="openSettings"
        />
      </div>
      <div
        v-if="videos.length > 0"
        class="removedVideoFilters"
      >
        <FtSelect
          size-to-content
          :placeholder="t('History.Channel Filter')"
          :value="channelFilter"
          :select-names="channelNames"
          :select-values="channelValues"
          :option-icons="channelIcons"
          :option-images="channelAvatars"
          :icon="['fas', 'circle-user']"
          @change="channelFilter = $event"
        />
        <FtSelect
          size-to-content
          :placeholder="t('Removed Videos.Status Filter')"
          :value="statusFilter"
          :select-names="statusNames"
          :select-values="STATUS_VALUES"
          :icon="['fas', 'circle-info']"
          @change="statusFilter = $event"
        />
        <FtSelect
          size-to-content
          :placeholder="t('Removed Videos.Detected Filter')"
          :value="detectedFilter"
          :select-names="detectedNames"
          :select-values="DETECTED_VALUES"
          :icon="['fas', 'calendar-day']"
          @change="detectedFilter = $event"
        />
      </div>
      <ul
        v-if="filteredVideos.length > 0"
        class="recordList"
      >
        <FtWindowedListItem
          v-for="(video, index) in filteredVideos"
          :key="video.videoId"
          :ref="row => setRow(video.videoId, row)"
          tag="li"
          class="removedVideo"
          :class="{ highlighted: video.videoId === highlightedVideoId }"
          :initially-visible="index < INITIALLY_VISIBLE_ROWS"
          :keep-mounted="video.videoId === highlightedVideoId"
        >
          <RouterLink
            class="recordThumbnail"
            :to="`/watch/${video.videoId}`"
            :data-tab-title="video.title || null"
            :data-tab-avatar="video.channelId ? channelAvatar(video.channelId) : null"
            tabindex="-1"
            aria-hidden="true"
          >
            <FtRetryImage
              v-if="thumbnailSource(video)"
              :src="thumbnailSource(video)"
              sizes="160px"
              :class="{ blur: blurThumbnails }"
              :fallback-icon="['fas', 'link-slash']"
              loading="lazy"
              alt=""
            />
            <FtIcon
              v-else
              class="thumbnailFallback"
              :icon="['fas', 'link-slash']"
            />
            <span
              v-if="video.lengthSeconds > 0"
              class="removedVideoDuration"
            >
              <FtVideoDuration
                :seconds="video.lengthSeconds"
                :seconds-at-speed="getSecondsAtStartingSpeed({ lengthSeconds: video.lengthSeconds, author: video.channelName, authorId: video.channelId })"
              />
            </span>
          </RouterLink>
          <div class="recordDetails">
            <RouterLink
              class="recordTitle"
              :to="`/watch/${video.videoId}`"
              :data-tab-title="video.title || null"
              :data-tab-avatar="video.channelId ? channelAvatar(video.channelId) : null"
              dir="auto"
            >
              {{ video.title || video.videoId }}
            </RouterLink>
            <RouterLink
              v-if="video.channelId"
              class="removedVideoChannel"
              :to="`/channel/${video.channelId}`"
              :data-tab-title="video.channelName || null"
            >
              <FtChannelAvatar
                v-if="showChannelAvatars"
                :thumbnail="channelAvatar(video.channelId)"
              />
              <span dir="auto">{{ video.channelName || video.channelId }}</span>
            </RouterLink>
            <span
              class="removedVideoStatus"
              :data-status="video.status"
            >
              <FtIcon
                :icon="STATUS_ICONS[video.status]"
              />
              {{ statusName(video.status) }}
            </span>
            <span class="removedVideoDates">
              <time
                v-if="video.published > 0"
                :datetime="isoDate(video.published)"
              >{{ t('Video.Published on') }} {{ formatDay(video.published) }}</time>
              <time :datetime="isoDate(video.lastSeenAt)">{{ t('Removed Videos.Last Seen', { date: formatDay(video.lastSeenAt) }) }}</time>
              <time :datetime="isoDate(video.detectedAt)">{{ t('Removed Videos.Detected', { date: formatDay(video.detectedAt) }) }}</time>
            </span>
          </div>
          <div class="removedVideoActions">
            <FtButton
              v-if="video.hasHistory"
              :title="t('Settings.Privacy Settings.Cache Video Metadata')"
              :icon="['fas', 'clock-rotate-left']"
              variant="text"
              @click="showHistory(video)"
            >
              <template #label>
                <span class="actionLabel">{{ t('Settings.Privacy Settings.Cache Video Metadata') }}</span>
              </template>
            </FtButton>
            <FtButton
              :title="t('Removed Videos.Keep')"
              :icon="[video.kept ? 'fas' : 'far', 'bookmark']"
              :selected="video.kept"
              variant="text"
              @click="setKept(video, !video.kept)"
            >
              <template #label>
                <span class="actionLabel">{{ t('Removed Videos.Keep') }}</span>
              </template>
            </FtButton>
            <FtButton
              :title="t('Dismiss')"
              :icon="['fas', 'xmark']"
              variant="text"
              @click="dismiss(video)"
            >
              <template #label>
                <span class="actionLabel">{{ t('Dismiss') }}</span>
              </template>
            </FtButton>
          </div>
        </FtWindowedListItem>
      </ul>
      <FtStatusMessage
        v-else-if="loaded"
        tone="neutral"
        :icon="videos.length > 0 ? ['fas', 'magnifying-glass'] : ['fas', 'video-slash']"
        :message="videos.length > 0 ? t('Removed Videos.Empty Filter Message') : t('Removed Videos.Empty')"
      />
      <FtStatusMessage
        v-else-if="loadFailed"
        role="alert"
        :message="t('Storage Startup Error.Title')"
      >
        <FtButton
          :label="t('Storage Startup Error.Retry')"
          :icon="['fas', 'arrows-rotate']"
          variant="filled"
          theme="primary"
          @click="load().then(highlightRequestedVideo)"
        />
      </FtStatusMessage>
    </FtCard>
    <WatchVideoMetadataHistory
      v-if="history"
      :history="history"
      include-latest
      @close="history = null"
    />
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute } from 'vue-router'

import FtButton from '../../components/FtButton/FtButton.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtChannelAvatar from '../../components/FtChannelAvatar/FtChannelAvatar.vue'
import FtRetryImage from '../../components/FtRetryImage.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtVideoDuration from '../../components/FtVideoDuration/FtVideoDuration.vue'
import FtWindowedListItem from '../../components/FtWindowedListItem/FtWindowedListItem.vue'
import WatchVideoMetadataHistory from '../../components/WatchVideoMetadataHistory/WatchVideoMetadataHistory.vue'

import store from '../../store/index'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
import { getKnownResultChannelThumbnail } from '../../composables/useResultChannelAvatar'
import { useStartingSpeed } from '../../composables/useStartingSpeed'
import { formatDate } from '../../helpers/dateFormat'
import { isRemovedVideoTrackingEnabled } from '../../helpers/removedVideos'
import { getMediumVideoThumbnailUrl } from '../../helpers/utils'

const { locale, t } = useI18n()
const { getSecondsAtStartingSpeed } = useStartingSpeed()
const route = useRoute()

const STATUS_VALUES = ['', 'deleted', 'private', 'unlisted', 'unavailable', 'unverified']
const STATUS_ICONS = {
  deleted: ['fas', 'trash'],
  private: ['fas', 'lock'],
  unlisted: ['fas', 'link'],
  unavailable: ['fas', 'ban'],
  unverified: ['fas', 'circle-question']
}
const DAY_MS = 86_400_000
const DETECTED_VALUES = ['', '7', '30', '365']
/** Rows that can be on screen when the page opens */
const INITIALLY_VISIBLE_ROWS = 12

/** @type {import('vue').ShallowRef<object[]>} */
const videos = shallowRef([])
const loaded = ref(false)
const loadFailed = ref(false)
const history = shallowRef(null)
const channelFilter = ref('')
const statusFilter = ref('')
const detectedFilter = ref('')
const highlightedVideoId = ref(null)

const trackingEnabled = computed(() => isRemovedVideoTrackingEnabled())
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)
const showChannelAvatars = computed(() => !store.getters.getHideChannelAvatars)

function statusName(status) {
  switch (status) {
    case 'deleted': return t('Removed Videos.Statuses.Deleted')
    case 'private': return t('Removed Videos.Statuses.Private')
    case 'unlisted': return t('Removed Videos.Statuses.Unlisted')
    case 'unavailable': return t('Removed Videos.Statuses.Unavailable')
    default: return t('Removed Videos.Statuses.Unverified')
  }
}

const statusNames = computed(() => [t('Removed Videos.All Statuses'), ...STATUS_VALUES.slice(1).map(statusName)])
const detectedNames = computed(() => [
  t('Search Filters.Time.Any Time'),
  t('Search Filters.Time.This Week'),
  t('Search Filters.Time.This Month'),
  t('Search Filters.Time.This Year')
])

const channels = computed(() => {
  const names = new Map()
  for (const video of videos.value) {
    if (video.channelId && !names.has(video.channelId)) names.set(video.channelId, video.channelName || video.channelId)
  }
  return [...names].sort(([, left], [, right]) => left.localeCompare(right, locale.value))
})
const channelNames = computed(() => [t('History.All Channels'), ...channels.value.map(([, name]) => name)])
const channelValues = computed(() => ['', ...channels.value.map(([id]) => id)])
const channelIcons = computed(() => [['fas', 'users'], ...channels.value.map(() => ['fas', 'circle-user'])])
const channelAvatars = computed(() => showChannelAvatars.value ? [null, ...channels.value.map(([id]) => channelAvatar(id))] : [])

/**
 * The avatar of a subscribed or already loaded channel, at the size the rows show it.
 * @param {string} channelId
 */
function channelAvatar(channelId) {
  return getKnownResultChannelThumbnail(null, channelId)?.replace(/=s\d+/, '=s48') ?? null
}

// Videos leave the detected filter as time passes
const now = useRelativeTimeClock()

const filteredVideos = computed(() => {
  const detectedAfter = detectedFilter.value ? now.value - Number(detectedFilter.value) * DAY_MS : 0
  return videos.value.filter(video =>
    (!channelFilter.value || video.channelId === channelFilter.value) &&
    (!statusFilter.value || video.status === statusFilter.value) &&
    video.detectedAt >= detectedAfter)
})

/**
 * The thumbnail the metadata history saved, or the video's own, which may be gone.
 * @param {{ videoId: string, thumbnail: string | null }} video
 */
function thumbnailSource(video) {
  if (store.getters.getThumbnailPreference === 'hidden') return null
  return video.thumbnail ?? getMediumVideoThumbnailUrl(video.videoId, store.getters)
}

function formatDay(timestamp) {
  return formatDate(timestamp, locale.value, store.getters.getDateFormat, { dateStyle: 'medium' })
}

function isoDate(timestamp) {
  return new Date(timestamp).toISOString()
}

const rows = new Map()
function setRow(videoId, row) {
  if (row) rows.set(videoId, row.$el)
  else rows.delete(videoId)
}

/** Notifications lead here with the video they are about. */
async function highlightRequestedVideo() {
  const videoId = route.query.video
  if (typeof videoId !== 'string' || !videos.value.some(video => video.videoId === videoId)) return
  channelFilter.value = ''
  statusFilter.value = ''
  detectedFilter.value = ''
  highlightedVideoId.value = videoId
  await nextTick()
  rows.get(videoId)?.scrollIntoView({ block: 'center' })
}

let loadRequest = 0
async function load() {
  const request = ++loadRequest
  try {
    const list = await window.ftElectron.removedVideos.list()
    if (request !== loadRequest) return
    videos.value = list
    loaded.value = true
  } catch (error) {
    console.error('Failed to load the removed videos', error)
    if (request === loadRequest) loadFailed.value = true
  }
}

async function showHistory(video) {
  try {
    history.value = await window.ftElectron.removedVideos.getHistory(video.videoId)
  } catch (error) {
    console.error('Failed to load the metadata history', error)
  }
}

function setKept(video, kept) {
  videos.value = videos.value.map(entry => entry.videoId === video.videoId ? { ...entry, kept } : entry)
  window.ftElectron.removedVideos.setKept(video.videoId, kept)
    .catch((error) => {
      console.error('Failed to keep a removed video', error)
      load()
    })
}

function dismiss(video) {
  videos.value = videos.value.filter(entry => entry.videoId !== video.videoId)
  window.ftElectron.removedVideos.dismiss([video.videoId])
    .catch((error) => {
      console.error('Failed to dismiss a removed video', error)
      load()
    })
}

function openSettings() {
  store.commit('setSettingsWindowSection', 'subscription')
  store.dispatch('showSettingsWindow')
}

watch(() => route.query.video, highlightRequestedVideo)

let removeUpdatedListener = null
let removeClearedListener = null
onMounted(async () => {
  removeUpdatedListener = window.ftElectron.removedVideos.onUpdated(load)
  removeClearedListener = window.ftElectron.videoMetadataCache.onCleared(load)
  await load()
  highlightRequestedVideo()
})
onBeforeUnmount(() => {
  removeUpdatedListener?.()
  removeClearedListener?.()
})
</script>

<style scoped src="../videoRecordsPage.css" />
<style scoped src="./RemovedVideos.css" />
