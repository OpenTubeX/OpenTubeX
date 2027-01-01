<template>
  <span
    class="channelAvatar"
    aria-hidden="true"
  >
    <FtRetryImage
      :fallback-icon="fallbackIcon"
      class="channelAvatarImage"
      :src="thumbnail"
      alt=""
      width="24"
      height="24"
      loading="lazy"
      decoding="async"
    />
  </span>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'

defineProps({
  thumbnail: {
    type: String,
    default: null
  },
  fallbackIcon: {
    type: Array,
    default: () => ['fas', 'circle-user']
  }
})
</script>

<style scoped src="./FtChannelAvatar.css" />
