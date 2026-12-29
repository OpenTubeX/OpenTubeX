<!-- A video's length. When it is shown at the playback speed, pointing at the link or -->
<!-- the `durationHoverArea` around it shows the regular length instead. The icon -->
<!-- tells the two apart. -->
<template>
  <template v-if="durationAtSpeed === regularDuration">
    {{ regularDuration }}
  </template>
  <template v-else>
    <span class="durationAtSpeed">
      <FtIcon
        :icon="['fas', 'gauge']"
        role="img"
        :aria-label="sharedVideoCardLabels.playbackSpeed"
      />
      {{ durationAtSpeed }}
    </span>
    <span class="regularDuration">{{ regularDuration }}</span>
  </template>
</template>

<script setup>
import { computed } from 'vue'

import { formatDurationAsTimestamp } from '../../helpers/durationFormat'
import { sharedVideoCardLabels } from '../../helpers/sharedLabels'

const props = defineProps({
  seconds: {
    type: [Number, String],
    required: true
  },
  /** See `useStartingSpeed` */
  secondsAtSpeed: {
    type: [Number, String],
    required: true
  }
})

const regularDuration = computed(() => formatDurationAsTimestamp(props.seconds))
const durationAtSpeed = computed(() => formatDurationAsTimestamp(props.secondsAtSpeed))
</script>

<style scoped src="./FtVideoDuration.css" />
