<template>
  <span class="channelAvatars">
    <span
      v-for="(thumbnail, index) in thumbnails"
      :key="index"
      class="channelAvatar"
      aria-hidden="true"
    >
      <FtRetryImage
        :fallback-icon="['fas', 'circle-user']"
        class="channelAvatarImage"
        :src="thumbnail"
        alt=""
        width="24"
        height="24"
        loading="lazy"
        decoding="async"
      />
    </span>
  </span>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'

defineProps({
  thumbnails: {
    type: Array,
    required: true
  }
})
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
