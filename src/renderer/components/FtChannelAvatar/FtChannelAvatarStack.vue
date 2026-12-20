<template>
  <span class="channelAvatars">
    <span
      v-for="(thumbnail, index) in thumbnails"
      :key="index"
      class="channelAvatar"
      aria-hidden="true"
    >
      <FtRetryImage
        v-if="thumbnail && !failedThumbnails?.has(thumbnail)"
        :fallback-icon="['fas', 'circle-user']"
        class="channelAvatarImage"
        :src="thumbnail"
        alt=""
        width="24"
        height="24"
        loading="lazy"
        decoding="async"
        @error="markFailed(thumbnail)"
      />
      <FtIcon
        v-else
        class="channelAvatarFallback"
        :icon="['fas', 'circle-user']"
      />
    </span>
  </span>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { shallowRef } from 'vue'
import FtRetryImage from '../FtRetryImage.vue'

defineProps({
  thumbnails: {
    type: Array,
    required: true
  }
})

// Lazily allocate a failure set only if an avatar image actually errors.
const failedThumbnails = shallowRef(null)

function markFailed(thumbnail) {
  const next = new Set(failedThumbnails.value)
  next.add(thumbnail)
  failedThumbnails.value = next
}
</script>

<style scoped src="./FtChannelAvatar.css" />

<style scoped>
.channelAvatars {
  display: inline-flex;
  flex-shrink: 0;

  /* Keep the avatar outlines inside horizontally clipped metadata rows. */
  padding-inline: 2px;

  > .channelAvatar {
    background: var(--card-bg-color);
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--card-bg-color);
  }

  > .channelAvatar + .channelAvatar {
    margin-inline-start: -8px;
  }
}
</style>
