<template>
  <div
    class="linearProgress"
    :class="{ indeterminate, flat }"
    role="progressbar"
    :aria-valuenow="indeterminate ? undefined : percent"
    aria-valuemin="0"
    aria-valuemax="100"
    :style="{ '--progress-fraction': percent / 100 }"
  >
    <div class="linearProgressActive">
      <div class="linearProgressWindow">
        <div class="linearProgressWave" />
      </div>
    </div>
    <div class="linearProgressTrack" />
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  /** Percent from 0 to 100, ignored while indeterminate */
  value: {
    type: Number,
    default: 0
  },
  indeterminate: {
    type: Boolean,
    default: false
  },
  /** The flat variant, for secondary progress below a wavy indicator */
  flat: {
    type: Boolean,
    default: false
  }
})

const percent = computed(() => Math.min(100, Math.max(0, props.value || 0)))
</script>

<style scoped src="./FtLinearProgress.css" />
