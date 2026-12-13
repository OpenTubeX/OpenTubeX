<template>
  <section
    class="watchTvUpNext"
    :aria-labelledby="headingId"
  >
    <h2
      :id="headingId"
      class="watchTvUpNextHeading"
    >
      {{ t('Up Next') }}
    </h2>
    <!-- Scrolls only along with the focus, like Home's rows. -->
    <div
      ref="row"
      class="watchTvUpNextRow"
    >
      <template
        v-for="entry in entries"
        :key="entry.key"
      >
        <FtListVideo
          v-if="isYoutubeVideo(entry.video)"
          class="watchTvUpNextItem"
          :data="entry.video"
          :playlist-id="entry.playlist ? playlistId : null"
          :playlist-type="entry.playlist ? playlistType : null"
          :playlist-item-id="entry.playlist ? entry.video.playlistItemId : null"
          appearance="recommendation"
          force-list-type="grid"
          @open-video="({ opensWatchPage }) => entry.queued && playQueuedVideo(entry.video, opensWatchPage)"
        />
        <!-- Downloads and media from other sites in the queue open their own page. -->
        <div
          v-else
          class="watchTvUpNextItem"
        >
          <div class="ft-list-video ft-list-item grid watchTvUpNextExternal">
            <RouterLink
              class="title"
              :to="entry.video.route ?? `/watch/${entry.video.videoId}`"
              :data-tab-title="entry.video.title"
              @click.capture="openQueuedMediaInExternalPlayer(entry.video, $event)"
              @auxclick.middle="openQueuedMediaInExternalPlayer(entry.video, $event)"
              @click="playExternalQueuedVideo(entry.video, $event)"
            >
              <FtRetryImage
                class="thumbnailImage"
                :src="store.getters.getThumbnailPreference === 'hidden' ? '' : entry.video.thumbnail"
                :fallback-icon="['fas', 'film']"
                sizes="176px"
                alt=""
              />
              <h3
                class="h3Title"
                dir="auto"
              >
                {{ entry.video.title }}
              </h3>
            </RouterLink>
          </div>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtListVideo from '../FtListVideo/FtListVideo.vue'
import FtRetryImage from '../FtRetryImage.vue'

import store from '../../store/index'
import { attachTvRowScroll } from '../../helpers/tvRowScroll'
import {
  isPlainLeftClick,
  openQueuedMediaInExternalPlayer as openQueuedMediaInExternalPlayerHelper,
  queuedMediaOpensInExternalPlayer,
} from '../../helpers/externalMediaPlayer'
import { useIncognitoTab } from '../../tabs/TabContext'
import { isVideoId } from '../../../sharedUtils.js'

// A row longer than this is more than a remote would ever reach.
const MAX_VIDEOS = 20

const props = defineProps({
  videoId: {
    type: String,
    required: true
  },
  queuedVideos: {
    type: Array,
    default: () => []
  },
  playlistVideos: {
    type: Array,
    default: () => []
  },
  playlistId: {
    type: String,
    default: null
  },
  playlistType: {
    type: String,
    default: null
  },
  recommendations: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['pause-player'])

const { t } = useI18n()
const headingId = useId()
const isIncognitoTab = useIncognitoTab()

// In the order they play: the queue, the rest of the playlist, then recommendations.
const entries = computed(() => {
  const seen = new Set([props.videoId])
  const result = []
  const add = (videos, kind) => {
    for (const video of videos) {
      if (result.length >= MAX_VIDEOS) return
      if (video?.videoId == null || seen.has(video.videoId)) continue
      seen.add(video.videoId)
      result.push({
        key: `${kind}:${video.queueItemId ?? video.playlistItemId ?? video.videoId}`,
        video,
        queued: kind === 'queue',
        playlist: kind === 'playlist',
      })
    }
  }
  add(props.queuedVideos, 'queue')
  add(props.playlistVideos, 'playlist')
  add(props.recommendations, 'recommendation')
  return result
})

const row = useTemplateRef('row')
let rowScroll = null
onMounted(() => { rowScroll = attachTvRowScroll(row.value) })
onBeforeUnmount(() => rowScroll?.dispose())

/** @param {{ videoId: string }} video */
function isYoutubeVideo(video) {
  return isVideoId(video.videoId)
}

/**
 * Like playing it from the queue anywhere else, which removes it there.
 * @param {{ queueItemId: string, videoId: string }} video
 * @param {boolean} opensWatchPage false for external players, which load no Watch page to take it
 */
function playQueuedVideo(video, opensWatchPage = true) {
  store.commit('removeVideoFromWatchQueue', video.queueItemId)
  if (opensWatchPage) store.commit('setPlayedQueueVideoId', video.videoId)
}

/**
 * @param {{ queueItemId: string, videoId: string }} video
 * @param {MouseEvent} event
 */
function playExternalQueuedVideo(video, event) {
  // The link prevents the default action itself, so this checks the mode instead.
  if (!queuedMediaOpensInExternalPlayer(video) && isPlainLeftClick(event)) {
    playQueuedVideo(video)
  }
}

/**
 * This runs before the link navigates.
 * @param {{ queueItemId: string, videoId: string }} video
 * @param {MouseEvent} event
 */
async function openQueuedMediaInExternalPlayer(video, event) {
  if (!queuedMediaOpensInExternalPlayer(video)) return
  emit('pause-player')
  if (await openQueuedMediaInExternalPlayerHelper(video, event, isIncognitoTab.value)) {
    playQueuedVideo(video, false)
  }
}
</script>

<style scoped src="./WatchTvUpNext.css" />
