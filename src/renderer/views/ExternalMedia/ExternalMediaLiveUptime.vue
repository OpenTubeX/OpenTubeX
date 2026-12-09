<template>
  <span
    ref="root"
    class="liveUptime"
    :title="t('Video.Stream Uptime')"
  ><FtIcon
    :icon="['fas', 'clock']"
    class="statIcon"
    role="img"
    :aria-label="t('Video.Stream Uptime')"
  />{{ uptime }}</span>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { FtIcon } from '@opentubex/icons'
import { isAppHidden } from '../../helpers/appVisibility'
import { formatDurationAsTimestamp } from '../../helpers/utils'

const props = defineProps({
  /** When the stream started, in ms since the epoch */
  startedAt: {
    type: Number,
    required: true
  },
  /** Whether the uptime is on screen */
  active: {
    type: Boolean,
    default: true
  }
})

const { t } = useI18n()

const now = ref(Date.now())
/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null
const root = useTemplateRef('root')
// Whether the uptime is scrolled into view, unknown until the observer first reports
let onScreen = false
const observer = new IntersectionObserver(entries => {
  onScreen = entries[entries.length - 1].isIntersecting
  update()
})

function tick() {
  now.value = Date.now()
  // The next second of the uptime, not of the clock
  timer = setTimeout(tick, 1000 - (((now.value - props.startedAt) % 1000) + 1000) % 1000)
}

// Nobody sees the uptime offscreen, in a background tab or in a hidden app, so it only catches up when shown.
function update() {
  clearTimeout(timer)
  timer = null
  if (props.active && onScreen && !isAppHidden()) tick()
}

watch(() => [props.active, props.startedAt], update)
document.addEventListener('visibilitychange', update)
onMounted(() => observer.observe(root.value))
onBeforeUnmount(() => {
  observer.disconnect()
  document.removeEventListener('visibilitychange', update)
  clearTimeout(timer)
})

const uptime = computed(() => formatDurationAsTimestamp(Math.max(0, (now.value - props.startedAt) / 1000)))
</script>

<style scoped>
.liveUptime {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
