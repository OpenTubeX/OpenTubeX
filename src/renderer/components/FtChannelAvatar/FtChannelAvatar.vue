<template>
  <span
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
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'

defineProps({
  thumbnail: {
    type: String,
    default: null
  }
})
</script>

<style scoped src="./FtChannelAvatar.css" />
