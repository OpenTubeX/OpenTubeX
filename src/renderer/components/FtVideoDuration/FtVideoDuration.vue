<!-- A video's length. When it is shown at the playback speed, pointing at the link or -->
<!-- the `durationHoverArea` around it shows the regular length instead. -->
<template>
  <template v-if="secondsAtSpeed === seconds">
    {{ formatDurationAsTimestamp(seconds) }}
  </template>
  <template v-else>
    <span class="durationAtSpeed">{{ formatDurationAsTimestamp(secondsAtSpeed) }}</span>
    <span class="regularDuration">{{ formatDurationAsTimestamp(seconds) }}</span>
  </template>
</template>

<script setup>
import { formatDurationAsTimestamp } from '../../helpers/durationFormat'

defineProps({
  seconds: {
    type: [Number, String],
    required: true
  },
  /** See `getSecondsAtStartingSpeed` */
  secondsAtSpeed: {
    type: [Number, String],
    required: true
  }
})
</script>

<style scoped src="./FtVideoDuration.css" />
