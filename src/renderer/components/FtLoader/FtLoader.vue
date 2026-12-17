<template>
  <div
    class="loadingIndicator"
    :class="{ fullscreen, compact, inline }"
    :role="label ? 'status' : undefined"
    :aria-label="label || undefined"
    :style="size ? { '--loading-indicator-size': size } : undefined"
    :data-tab-loading-indicator="tabLoadingIndicator ? '' : undefined"
  >
    <span
      ref="container"
      class="indicatorContainer"
      aria-hidden="true"
    >
      <span
        v-if="onScreen"
        class="activeIndicator"
      />
    </span>
  </div>
</template>

<script setup>
import { useTemplateRef } from 'vue'
import { useOnScreen } from '../../composables/useOnScreen'

defineProps({
  fullscreen: {
    type: Boolean,
    default: false
  },
  /** Pads the indicator lightly instead of centering it in a large area. */
  compact: {
    type: Boolean,
    default: false
  },
  /** Flows with surrounding content and drops the tonal container. */
  inline: {
    type: Boolean,
    default: false
  },
  /** Overrides the indicator size; callers can also set `--loading-indicator-size`. */
  size: {
    type: String,
    default: null
  },
  /** Announces the indicator as a status with this name. */
  label: {
    type: String,
    default: null
  },
  tabLoadingIndicator: {
    type: Boolean,
    default: true
  }
})

// Its animation would keep running once it left the screen, see useOnScreen.
const onScreen = useOnScreen(useTemplateRef('container'))
</script>

<style scoped src="./FtLoader.css" />
