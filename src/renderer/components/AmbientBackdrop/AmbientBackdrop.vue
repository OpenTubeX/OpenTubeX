<template>
  <div
    class="ambientBackdrop"
    :class="{ downloadedContent: ambientBackdropDownloaded }"
    aria-hidden="true"
  >
    <canvas
      ref="canvas"
      class="ambientBackdropCanvas"
    />
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'

import store from '../../store/index'
import { AMBIENT_BACKDROP_HEIGHT, AMBIENT_BACKDROP_WIDTH } from '../FtShakaVideoPlayer/opentubex/useAmbientMode'
import { ambientBackdropCanvas, ambientBackdropDownloaded } from '../../helpers/ambientBackdrop'

const canvas = useTemplateRef('canvas')

// Scales the opacity of every ambient glow, including the player's own. It
// only changes with the setting.
watch(() => store.getters.getAmbientModeStrength, strength => {
  document.documentElement.style.setProperty('--ambient-strength', String(strength / 50))
}, { immediate: true })

onMounted(() => {
  canvas.value.width = AMBIENT_BACKDROP_WIDTH
  canvas.value.height = AMBIENT_BACKDROP_HEIGHT
  ambientBackdropCanvas.value = canvas.value
})

onBeforeUnmount(() => {
  if (ambientBackdropCanvas.value === canvas.value) ambientBackdropCanvas.value = null
})
</script>

<style scoped>
/* Below everything else in .app, which turns transparent while it shows (App.css). */
.ambientBackdrop {
  display: none;
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background-color: var(--bg-color);
  background-image: var(--bg-image);
  background-repeat: no-repeat;
}

:global(:root.appExpandedAmbientMode .ambientBackdrop) {
  display: block;
}

/* The canvas is blurred already (useAmbientMode), so scaling it up is enough. */
.ambientBackdropCanvas {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  opacity: calc(0.32 * var(--ambient-strength, 1));
  filter: var(--content-filter,);
}
</style>
