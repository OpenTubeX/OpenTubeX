<template>
  <span
    v-if="statusLabel !== null || seconds !== null"
    class="homeMediaDuration"
    :class="{ live: state.isLive || state.isStation }"
  >
    <template v-if="statusLabel !== null">{{ statusLabel }}</template>
    <FtVideoDuration
      v-else
      :seconds="seconds"
      :seconds-at-speed="getSecondsAtStartingSpeed({ lengthSeconds: seconds, author: video.author, authorId: video.authorId, isMusic: video.isMusic })"
    />
  </span>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../../store/index'
import FtVideoDuration from '../../components/FtVideoDuration/FtVideoDuration.vue'
import { useStartingSpeed } from '../../composables/useStartingSpeed'
import { formatDurationAsTimestamp } from '../../helpers/durationFormat'
import { getVideoBadgeState } from '../../helpers/videoBadge'

const props = defineProps({
  /** A history entry, subscription feed entry, recommendation, or watch queue item */
  video: {
    type: Object,
    required: true
  }
})

const { t } = useI18n()
const { getSecondsAtStartingSpeed } = useStartingSpeed()

const state = computed(() => getVideoBadgeState(props.video))

// The same labels as FtListVideo's badge
const statusLabel = computed(() => {
  const { isLive, isPremiere, isStation, isUpcoming } = state.value
  if (isPremiere) return t('Video.Premiere')
  if (isLive) return t('Video.Live')
  if (isUpcoming) return t('Video.Upcoming')
  if (isStation) return t('Video.Station')
  return null
})

// RSS entries have no length of their own, so they show the one their history
// record saved, if any.
const seconds = computed(() => {
  let { lengthSeconds } = props.video
  if (lengthSeconds === '' || lengthSeconds === 0 || lengthSeconds === '0:00') {
    lengthSeconds = store.getters.getHistoryCacheById[props.video.videoId]?.lengthSeconds
  }
  if (lengthSeconds == null || ['', '0:00'].includes(formatDurationAsTimestamp(lengthSeconds))) return null
  return lengthSeconds
})
</script>

<style scoped lang="scss">
@use '../../scss-partials/thumbnail-badge';

// Home's thumbnails are as small as the watch playlist's, so the badge uses its size.
.homeMediaDuration {
  @include thumbnail-badge.badge;

  position: absolute;
  inset-block-end: 4px;
  inset-inline-end: 4px;
  font-size: 12px;

  &.live {
    @include thumbnail-badge.live;
  }
}
</style>
