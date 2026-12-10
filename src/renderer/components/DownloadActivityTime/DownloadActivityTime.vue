<template>
  <span class="downloadActivityTime">{{ text }}</span>
</template>

<script setup>
import { computed } from 'vue'
import { useSecondsClock } from '../../composables/useRelativeTimeClock'
import { formatDurationAsTimestamp } from '../../helpers/utils'

// Counts up while a download prepares or processes, which reports no progress,
// so that it shows it is still working. Only this text re-renders every second.
const props = defineProps({
  /** Unix timestamp in milliseconds */
  since: { type: Number, required: true }
})

const now = useSecondsClock()
const text = computed(() => formatDurationAsTimestamp(Math.max(0, (now.value - props.since) / 1000)))
</script>

<style scoped>
.downloadActivityTime {
  font-variant-numeric: tabular-nums;
}

.downloadActivityTime::before {
  content: ' • ';
}
</style>
