<template>
  <span :aria-hidden="textHidden ? 'true' : undefined">
    <template
      v-for="(part, index) in parts"
      :key="index"
    >
      {{ index > 0 ? ' ' : '' }}<span class="downloadStatusPart">{{ index > 0 ? `• ${part}` : part }}</span>
    </template>
  </span>
  <template v-if="since !== null">
    {{ ' ' }}
    <DownloadActivityTime
      class="downloadStatusPart"
      :since="since"
    />
  </template>
</template>

<script setup>
import { computed } from 'vue'
import DownloadActivityTime from '../DownloadActivityTime/DownloadActivityTime.vue'

const props = defineProps({
  /** Parts joined with ` • ` */
  text: { type: String, required: true },
  /** When the current activity started, to count up from it */
  since: { type: Number, default: null },
  /** Hides the text, but not the time, from assistive technology, such as when a progress bar announces it */
  textHidden: { type: Boolean, default: false }
})

const parts = computed(() => props.text.split(' • '))
</script>

<style scoped>
/* The line breaks only between parts, so a narrow line keeps breaking at the same
   place while the percentage, speed, and times in it change. */
.downloadStatusPart {
  display: inline-block;
  font-variant-numeric: tabular-nums;
}
</style>
