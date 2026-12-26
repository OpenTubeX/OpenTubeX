<template>
  <!-- Without a root, as the TV layout styles the thumbnail as a child of the link -->
  <span
    class="mediaThumbnail"
    v-bind="$attrs"
  >
    <FtRetryImage
      v-if="thumbnail !== null"
      :src="thumbnail"
      sizes="144px"
      :class="{ blur: store.getters.getBlurThumbnails }"
      width="160"
      height="90"
      loading="lazy"
    />
    <!-- @slot Overlays of the thumbnail -->
    <slot />
  </span>
  <span class="mediaDetails">
    <strong
      dir="auto"
      :title="title"
    >{{ title }}</strong>
    <span dir="auto">{{ subtitle }}</span>
  </span>
</template>

<script setup>
import FtRetryImage from '../../components/FtRetryImage.vue'
import store from '../../store/index'

defineOptions({ inheritAttrs: false })

defineProps({
  /** `null` when the default slot shows something else */
  thumbnail: {
    type: String,
    default: null
  },
  title: {
    type: String,
    default: undefined
  },
  subtitle: {
    type: String,
    default: undefined
  }
})
</script>

<style scoped>
.mediaThumbnail {
  position: relative;
  display: block;
  overflow: hidden;
  inline-size: 144px;
  aspect-ratio: 16 / 9;
  border-radius: var(--shape-corner-small);
  background-color: var(--card-bg-color);
}

.mediaThumbnail img,
.mediaThumbnail .retryImagePlaceholder {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.mediaThumbnail .blur {
  filter: blur(12px) var(--content-filter,);
  scale: 1.1;
}

.mediaDetails {
  display: flex;
  min-inline-size: 0;
  flex-direction: column;
  gap: 7px;
}

.mediaDetails strong {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.mediaDetails span {
  overflow: hidden;
  color: var(--tertiary-text-color);
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media only screen and (width <= 520px) {
  .mediaThumbnail {
    inline-size: 120px;
  }
}
</style>
