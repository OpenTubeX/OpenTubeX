<template>
  <ul
    v-if="videos.length > 0"
    class="activeVideos"
    :aria-label="t('Downloads.Videos in Progress')"
  >
    <li
      v-for="(video, index) in videos"
      :key="index"
      class="activeVideo"
    >
      <p class="activeVideoText">
        <span
          class="activeVideoTitle"
          dir="auto"
          :title="video.label"
        >{{ video.label }}</span>
        <span
          class="activeVideoStatus"
          aria-hidden="true"
        >{{ video.statusText }}</span>
      </p>
      <FtLinearProgress
        class="activeVideoProgress"
        flat
        :value="video.percent"
        :indeterminate="video.indeterminate"
        :aria-label="video.label"
        :aria-valuetext="video.statusText"
      />
    </li>
  </ul>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtLinearProgress from '../FtLinearProgress/FtLinearProgress.vue'
import { downloadActivityText, formatDownloadPercent } from '../../helpers/downloadActivity'

const props = defineProps({
  download: { type: Object, required: true }
})
const { t, locale } = useI18n()

// The parts of a split playlist download several videos at once, so show each of them
const videos = computed(() => {
  const { activeVideos, status, retryPayload } = props.download
  if (!['preparing', 'downloading', 'processing'].includes(status) || !Array.isArray(activeVideos) || activeVideos.length < 2) return []
  const videoIds = Array.isArray(retryPayload?.videoIds) ? retryPayload.videoIds : []
  return activeVideos.map(video => {
    const position = video.playlistIndex || videoIds.indexOf(video.videoId) + 1
    const percent = Number.isFinite(video.percent) ? Math.min(100, Math.max(0, video.percent)) : 0
    // Each video names its phase and post-processor, but not yt-dlp's latest line
    let statusText = downloadActivityText({ status: video.status, step: video.step }, t)
    if (video.status === 'downloading') statusText = video.live ? t('Downloads.Recording') : formatDownloadPercent(percent, locale.value)
    return {
      label: [position > 0 ? String(position) : '', video.title || video.videoId].filter(Boolean).join(' • '),
      statusText,
      percent,
      indeterminate: video.status !== 'downloading' || video.live === true
    }
  })
})
</script>

<style scoped>
.activeVideos {
  display: grid;
  gap: 6px;
  list-style: none;
  margin-block: 4px 8px;
  padding: 0;
}

.activeVideoText {
  color: var(--secondary-text-color);
  display: flex;
  font-size: 0.85rem;
  gap: 8px;
  margin: 0;
}

.activeVideoTitle {
  flex: 1;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.activeVideoStatus {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.activeVideoProgress {
  margin-block-start: 3px;
}
</style>
