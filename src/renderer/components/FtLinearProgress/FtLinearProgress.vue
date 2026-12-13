<template>
  <div
    ref="root"
    class="linearProgress"
    :class="{ indeterminate, flat }"
    role="progressbar"
    :aria-valuenow="indeterminate ? undefined : percent"
    aria-valuemin="0"
    aria-valuemax="100"
    :style="{ '--progress-fraction': percent / 100 }"
  >
    <div
      v-if="onScreen"
      class="linearProgressActive"
    >
      <div class="linearProgressWindow">
        <div class="linearProgressWave" />
      </div>
    </div>
    <div class="linearProgressTrack" />
  </div>
</template>

<script setup>
import { computed, useTemplateRef } from 'vue'
import { useOnScreen } from '../../composables/useOnScreen'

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
// Its wave would keep running once it left the screen, see useOnScreen.
const onScreen = useOnScreen(useTemplateRef('root'))
</script>

<style scoped src="./FtLinearProgress.css" />
