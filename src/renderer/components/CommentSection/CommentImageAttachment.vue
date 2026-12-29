<template>
  <div
    v-if="source || attachment.unavailableText"
    class="commentImageAttachment"
    :class="{ commentAttachmentReady: posterReady, commentAttachmentAutoplay: autoplay }"
  >
    <p v-if="failed || !source">
      {{ attachment.unavailableText || $t('Comments.Image unavailable') }}
    </p>
    <template v-else>
      <canvas
        v-show="posterReady"
        ref="poster"
        :width="width"
        :height="height"
        role="img"
        :aria-label="attachment.rendererContext?.accessibilityContext?.label ?? ''"
        class="commentAttachmentImage commentAttachmentPoster"
      />
      <div class="commentAttachmentAnimation">
        <FtRetryImage
          :src="source.url"
          :alt="attachment.rendererContext?.accessibilityContext?.label ?? ''"
          :width="width"
          :height="height"
          loading="lazy"
          class="commentAttachmentImage"
          @error="failed = true"
          @load="capturePoster"
        />
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, ref, useTemplateRef, watch } from 'vue'
import FtRetryImage from '../FtRetryImage.vue'
import store from '../../store/index'

const props = defineProps({
  attachment: {
    type: Object,
    required: true
  }
})

const autoplay = computed(() => store.getters.getAutoplayCommentAnimations)
const failed = ref(false)
const poster = useTemplateRef('poster')
const posterReady = ref(false)
const source = computed(() => props.attachment.image?.sources?.find(image => /^https:\/\//i.test(image.url)))
const ratio = computed(() => {
  const width = source.value?.width ?? props.attachment.width
  const height = source.value?.height ?? props.attachment.height
  return width > 0 && height > 0 ? width / height : 1
})
const width = computed(() => Math.round(128 * Math.min(ratio.value, 1)))
const height = computed(() => Math.round(128 / Math.max(ratio.value, 1)))
let loadedImage

function capturePoster(event) {
  loadedImage = event.target
  drawPoster()
}

function drawPoster() {
  // Canvas draws an animated image's default frame, without requiring CORS.
  const context = poster.value?.getContext('2d')
  if (!context || !loadedImage) return
  context.drawImage(loadedImage, 0, 0, width.value, height.value)
  posterReady.value = true
}

watch(() => source.value?.url, () => {
  failed.value = false
  posterReady.value = false
  loadedImage = undefined
})

// Updating canvas dimensions clears its bitmap. Redraw after Vue resizes it.
watch([width, height], drawPoster, { flush: 'post' })
</script>

<style scoped>
.commentImageAttachment {
  inline-size: fit-content;
  max-inline-size: calc(100% - var(--comment-avatar-size, 60px));
  margin-block: 8px;
  margin-inline-start: var(--comment-avatar-size, 60px);
}

.commentAttachmentImage {
  display: block;
  max-inline-size: 100%;
  block-size: auto;
  object-fit: contain;
  border-radius: var(--shape-corner-medium);
}

.commentAttachmentReady > .commentAttachmentAnimation,
:root:not([data-reduced-motion='reduce']) :is(.commentAttachmentReady:hover, .commentAttachmentAutoplay) > .commentAttachmentPoster {
  display: none;
}

:root:not([data-reduced-motion='reduce']) :is(.commentAttachmentReady:hover, .commentAttachmentAutoplay) > .commentAttachmentAnimation {
  display: block;
}
</style>
