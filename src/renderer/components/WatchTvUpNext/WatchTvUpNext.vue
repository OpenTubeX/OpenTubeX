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
      <FtListVideo
        v-for="entry in entries"
        :key="entry.key"
        class="watchTvUpNextItem"
        :data="entry.video"
        :playlist-id="entry.playlist ? playlistId : null"
        :playlist-type="entry.playlist ? playlistType : null"
        :playlist-item-id="entry.playlist ? entry.video.playlistItemId : null"
        appearance="recommendation"
        force-list-type="grid"
        @click.capture="entry.queued && playQueuedVideo(entry.video)"
      />
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtListVideo from '../FtListVideo/FtListVideo.vue'

import store from '../../store/index'
import { attachTvRowScroll } from '../../helpers/tvRowScroll'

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

const { t } = useI18n()
const headingId = useId()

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

/** Like playing it from the queue anywhere else, which removes it there. */
function playQueuedVideo(video) {
  store.commit('removeVideoFromWatchQueue', video.queueItemId)
  store.commit('setPlayedQueueVideoId', video.videoId)
}
</script>

<style scoped src="./WatchTvUpNext.css" />
