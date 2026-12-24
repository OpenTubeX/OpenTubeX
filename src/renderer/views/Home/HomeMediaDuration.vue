<template>
  <span
    v-if="label !== ''"
    class="homeMediaDuration"
    :class="{ live: state.isLive || state.isStation }"
  >{{ label }}</span>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../../store/index'
import { formatDurationAsTimestamp } from '../../helpers/utils'
import { getVideoBadgeState } from '../../helpers/videoBadge'

const props = defineProps({
  /** A history entry, subscription feed entry, recommendation, or watch queue item */
  video: {
    type: Object,
    required: true
  }
})

const { t } = useI18n()

const state = computed(() => getVideoBadgeState(props.video))

// The same label as FtListVideo's badge. RSS entries have no length of their
// own, so they show the one their history record saved, if any.
const label = computed(() => {
  const { isLive, isPremiere, isStation, isUpcoming } = state.value
  if (isPremiere) return t('Video.Premiere')
  if (isLive) return t('Video.Live')
  if (isUpcoming) return t('Video.Upcoming')
  if (isStation) return t('Video.Station')

  let { lengthSeconds } = props.video
  if (lengthSeconds === '' || lengthSeconds === 0 || lengthSeconds === '0:00') {
    lengthSeconds = store.getters.getHistoryCacheById[props.video.videoId]?.lengthSeconds
  }
  if (lengthSeconds == null || lengthSeconds === '') return ''
  const duration = formatDurationAsTimestamp(lengthSeconds)
  return duration === '0:00' ? '' : duration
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
