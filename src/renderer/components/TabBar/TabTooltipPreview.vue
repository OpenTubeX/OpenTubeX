<template>
  <div class="tabTooltipPreview">
    <FtRetryImage
      v-if="previewUrl"
      :src="previewUrl"
      alt=""
      :class="{ tabPageCapture: isPageCapture(previewUrl) }"
      draggable="false"
      @error="previewUrl = null"
    />
    <FtRetryImage
      v-else-if="avatarUrl && avatarUrl !== failedAvatarUrl"
      :fallback-icon="pageIcon || ['fas', 'display']"
      :src="avatarUrl"
      :subject="getTabAvatarSubject(tab)"
      alt=""
      class="tabTooltipPreviewAvatar"
      draggable="false"
      @error="failedAvatarUrl = avatarUrl"
    />
    <div
      v-else
      class="tabTooltipPreviewFallback"
      aria-hidden="true"
    >
      <FtIcon
        :icon="pageIcon || ['fas', 'display']"
        class="tabTooltipFallbackIcon"
      />
    </div>
  </div>
  <div
    v-if="showTitle"
    class="tabTooltipGridTitle"
  >
    <TabIcon
      v-if="showIcon"
      :tab="tab"
      :fallback-icon="null"
    />
    <span class="tabTooltipGridTitleText">{{ tab.title }}</span>
  </div>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getTabAvatarSubject, getTabAvatarUrl, getTabPageIcon, getTabPreviewFallbackUrl, getTabVideoThumbnailUrl, isPageCapture } from '../../tabs/tabPreview'
import { tabPreviewFilter } from '../../tabs/tabPreviewFilter'
import TabIcon from './TabIcon.vue'

const props = defineProps({
  tab: { type: Object, required: true },
  showTitle: { type: Boolean, default: false },
  showIcon: { type: Boolean, default: true }
})
const previewUrl = ref(null)
const failedAvatarUrl = ref(null)
const avatarUrl = computed(() => getTabAvatarUrl(props.tab) || getTabPreviewFallbackUrl(props.tab))
const pageIcon = computed(() => getTabPageIcon(props.tab))
let requestId = 0

// Captures only match the grayscale filter they were taken with.
watch([() => props.tab.id, tabPreviewFilter], async ([tabId]) => {
  const currentRequestId = ++requestId
  previewUrl.value = null
  if (!process.env.IS_ELECTRON || typeof window.ftElectron?.tabs?.getCachedPreviews !== 'function') return
  try {
    const dataUrl = (await window.ftElectron.tabs.getCachedPreviews([tabId]))[tabId]
    if (currentRequestId === requestId) {
      previewUrl.value = typeof dataUrl === 'string' && dataUrl.length > 0 ? dataUrl : getTabVideoThumbnailUrl(props.tab)
    }
  } catch {
    // Unloaded tabs or failed captures keep their avatar or page icon.
  }
}, { immediate: true })

onBeforeUnmount(() => { requestId++ })
</script>

<style scoped>
.tabTooltipPreview {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 16 / 9;
  inline-size: 100%;
  overflow: hidden;
  border-radius: var(--shape-corner-extra-small);
  background-color: var(--secondary-card-bg-color);
  backdrop-filter: var(--secondary-card-bg-blur, none);
}

.tabTooltipPreview img,
.tabTooltipPreview .retryImagePlaceholder {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
}

.tabTooltipPreview .tabTooltipPreviewAvatar {
  inline-size: auto;
  block-size: 72%;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: 50%;
}

.tabTooltipPreviewFallback {
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
  block-size: 100%;
  color: var(--tertiary-text-color);
}

.tabTooltipFallbackIcon {
  font-size: 24px;
  opacity: 0.72;
}

.tabTooltipGridTitle {
  display: flex;
  align-items: center;
  gap: 6px;
  min-inline-size: 0;
  font-size: 12px;
  line-height: 1.35;
  flex-shrink: 0;
}

.tabTooltipGridTitleText {
  min-inline-size: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tabTooltipGridTitle :is(.tabAvatar, .tabPageIcon) {
  inline-size: 14px;
  block-size: 14px;
  flex-shrink: 0;
}

.tabTooltipGridTitle .tabAvatar {
  border-radius: 50%;
  object-fit: cover;
}

.tabTooltipGridTitle .tabPageIcon {
  color: var(--secondary-text-color);
}
</style>
