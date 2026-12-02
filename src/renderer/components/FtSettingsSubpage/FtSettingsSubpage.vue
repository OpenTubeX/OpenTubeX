<template>
  <Teleport
    v-if="open && isCurrent"
    :to="`#${settingsWindow.breadcrumbTargetId}`"
  >
    <slot name="breadcrumb-action" />
  </Teleport>
  <Teleport
    v-if="open"
    :to="`#${settingsWindow.targetId}`"
  >
    <!-- A subpage that opened another one stays mounted underneath it. -->
    <div
      v-show="isCurrent"
      class="settingsSubpageContent"
      :class="{ growWithContent, spansPadding: !flush }"
    >
      <slot />
    </div>
  </Teleport>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, watch } from 'vue'

import { settingsSubpageKey } from './settingsSubpage'

const props = defineProps({
  open: {
    type: Boolean,
    required: true
  },
  title: {
    type: String,
    required: true
  },
  icon: {
    type: Array,
    default: null
  },
  growWithContent: {
    type: Boolean,
    default: false
  },
  flush: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['close'])
const settingsWindow = inject(settingsSubpageKey)

function close() {
  emit('close')
}

const isCurrent = computed(() => settingsWindow.isCurrent?.(close) ?? true)

watch(
  () => [props.open, props.title, props.icon, props.flush],
  ([open, title, icon, flush]) => {
    if (open) {
      settingsWindow.open(title, close, icon, flush)
    } else {
      settingsWindow.close(close)
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => settingsWindow.close(close))
</script>

<style scoped>
/* Settings rows and sections lay out against the subpage's width, as on the
   pages it opens from, so narrow windows stack their controls. */
.settingsSubpageContent {
  container-name: settings-content;
  container-type: inline-size;
  min-block-size: 100%;
  block-size: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
}

/* Spans the page's padding, keeping its content in place, so scrollers inside
   can reach the window's edge without overflowing it. */
.settingsSubpageContent.spansPadding {
  margin-inline: calc(-1 * var(--settings-subpage-padding));
  padding-inline: var(--settings-subpage-padding);
}

.settingsSubpageContent.growWithContent {
  block-size: auto;
}
</style>
