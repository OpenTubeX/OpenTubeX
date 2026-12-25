<template>
  <div
    class="customizerHeader"
    :class="{ measuring }"
    :inert="measuring"
  >
    <FtTabs
      class="customizerTabs"
      stack-labels
      :aria-label="label"
      @labels-fit="(fits, resized) => emit('labels-fit', fits, resized)"
      @keydown="handleTabKeydown($event, tabs, activeTabId, id => emit('select', id))"
    >
      <button
        v-for="tab in tabs"
        :id="`${idPrefix}-tab-${tab.id}`"
        :key="tab.id"
        type="button"
        role="tab"
        :aria-selected="tab.id === activeTabId"
        :aria-controls="`${idPrefix}-panel`"
        :tabindex="tab.id === activeTabId ? 0 : -1"
        :data-settings-subpage-tab="tab.id"
        @click="emit('select', tab.id)"
      >
        <FtIcon
          :icon="tab.icon"
          aria-hidden="true"
        />
        <span class="materialTabLabel">{{ tab.label }}</span>
      </button>
    </FtTabs>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'

import FtTabs from '../../../FtTabs/FtTabs.vue'
import { handleTabKeydown } from './tabKeydown'

defineProps({
  idPrefix: {
    type: String,
    required: true
  },
  label: {
    type: String,
    required: true
  },
  /** @type {import('vue').PropType<{ id: string, icon: string[], label: string }[]>} */
  tabs: {
    type: Array,
    required: true
  },
  activeTabId: {
    type: String,
    required: true
  },
  /** Hides the bar where the customizer lists its tabs, but keeps it laid out to tell when its labels fit again */
  measuring: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['select', 'labels-fit'])
</script>

<style scoped>
/* Keep the tabs outside the editor's scroll viewport. */
.customizerHeader {
  border-block-end: 1px solid var(--divider-color);
  flex-shrink: 0;
  padding-block: 8px;
  padding-inline: 12px;
}

.customizerHeader.measuring {
  inset-block-start: 0;
  inset-inline: 0;
  position: absolute;
  visibility: hidden;
}

.customizerTabs {
  justify-content: center;
}

@container (inline-size <= 560px) {
  .customizerTabs {
    --material-tab-padding-inline: 12px;
  }
}
</style>
