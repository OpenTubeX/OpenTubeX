<template>
  <router-link
    v-if="!selectable"
    class="bubblePadding"
    :aria-labelledby="id"
    :to="`/channel/${channelId}`"
    :data-tab-title="channelName"
  >
    <FtRetryImage
      v-if="channelThumbnail != null"
      :fallback-icon="['fas', 'circle-user']"
      class="bubble"
      :src="channelThumbnail"
      alt=""
    />
    <FtIcon
      v-else
      :icon="['fas', 'circle-user']"
      class="bubble"
    />
    <div
      :id="id"
      class="channelName"
      dir="auto"
    >
      {{ channelName }}
    </div>
  </router-link>
  <div
    v-else
    class="bubblePadding"
    :aria-checked="selected"
    role="checkbox"
    tabindex="0"
    :aria-labelledby="id"
    :title="channelHandle || platformName ? [channelName, channelHandle ?? platformName].join('\n') : null"
    @click="handleClick"
    @keydown.space.enter.prevent="handleClick"
  >
    <FtRetryImage
      v-if="channelThumbnail != null"
      :fallback-icon="fallbackIcon"
      class="bubble"
      :src="channelThumbnail"
      alt=""
    />
    <FtIcon
      v-else
      :icon="fallbackIcon"
      class="bubble"
    />
    <div
      v-if="selected"
      class="bubble selected"
    >
      <FtIcon
        :icon="['fas', 'check']"
        class="icon"
      />
    </div>
    <FtIcon
      v-if="platformIcon !== null"
      :icon="platformIcon"
      class="platformBadge"
    />
    <div
      :id="id"
      class="channelName"
      dir="auto"
    >
      {{ channelName }}
      <span
        v-if="platformName !== null"
        class="visuallyHidden"
      >{{ platformName }}</span>
    </div>
  </div>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import { FtIcon } from '@opentubex/icons'
import { useId } from 'vue'

const props = defineProps({
  channelId: {
    type: String,
    required: true
  },
  channelName: {
    type: String,
    required: true
  },
  channelThumbnail: {
    type: String,
    default: null
  },
  // Shown on hover, as the bubble has no room for it
  channelHandle: {
    type: String,
    default: null
  },
  /** Shown without a thumbnail while selectable */
  fallbackIcon: {
    type: Array,
    default: () => ['fas', 'circle-user']
  },
  /** The name and icon of its platform, for lists that mix YouTube with others */
  platformName: {
    type: String,
    default: null
  },
  platformIcon: {
    type: Array,
    default: null
  },
  selectable: {
    type: Boolean,
    default: false
  },
  selected: {
    type: Boolean,
    default: false
  }
})

const id = useId()

const emit = defineEmits(['change'])

function handleClick() {
  emit('change', !props.selected)
}
</script>

<style scoped src="./FtChannelBubble.css" />
