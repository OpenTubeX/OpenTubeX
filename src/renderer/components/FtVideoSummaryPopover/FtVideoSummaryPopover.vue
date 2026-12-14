<template>
  <FtCardHoverPopover
    :target="target"
    :content-key="videoId"
    :load="load"
    :heading="t('Video.AI-generated video summary')"
    :icon="['fas', 'robot']"
    :disclaimer="t('Video.Quality and accuracy may vary')"
  />
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import FtCardHoverPopover from '../FtCardHoverPopover/FtCardHoverPopover.vue'
import { getLocalVideoSummary } from '../../helpers/api/local'

const props = defineProps({
  /** The card that shows the summary while the pointer rests on it */
  target: {
    type: Object,
    default: null
  },
  videoId: {
    type: String,
    required: true
  }
})

const { t } = useI18n()

function load() {
  return getLocalVideoSummary(props.videoId)
}
</script>
