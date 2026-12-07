<template>
  <FtBottomSheet
    ref="bottomSheetRef"
    :open="open"
    layer-class="capacitorTabActionsBackdrop mode-tablet"
    class="capacitorTabActions"
    role="menu"
    :aria-label="t('Tab Organizer.Recently Closed')"
    @dismiss="emit('dismiss')"
    @closed="finishClose"
  >
    <header class="capacitorTabActionHeader">
      <strong>{{ t('Tab Organizer.Recently Closed') }}</strong>
    </header>
    <div
      ref="actionList"
      v-overlay-scrollbars
      class="capacitorTabActionList"
    >
      <div
        ref="actionContent"
        class="capacitorTabActionContent"
      >
        <button
          v-for="tab in closedTabs"
          :key="tab.id"
          type="button"
          role="menuitem"
          :aria-label="`${t('Restore')}: ${tab.title || tab.route.fullPath}`"
          @click="emit('restore', tab.id)"
        >
          <FtIcon
            :icon="getTabPageIcon(tab) || ['fas', 'display']"
            aria-hidden="true"
          />
          <span
            class="closedTabTitle"
            dir="auto"
          >{{ tab.title || tab.route.fullPath }}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          class="dangerAction"
          @click="emit('clear')"
        >
          <FtIcon
            :icon="['fas', 'trash']"
            aria-hidden="true"
          />
          {{ t('Tab Organizer.Clear') }}
        </button>
      </div>
    </div>
  </FtBottomSheet>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtBottomSheet from '../FtBottomSheet/FtBottomSheet.vue'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import store from '../../store/index'
import { getTabPageIcon } from '../../tabs/tabPageIcon'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
})
const emit = defineEmits(['dismiss', 'closed', 'restore', 'clear'])
const { t } = useI18n()
const closedTabs = computed(() => store.getters.getClosedTabs)
const bottomSheetRef = useTemplateRef('bottomSheetRef')
const sheetRef = computed(() => bottomSheetRef.value?.sheet ?? null)
const actionList = useTemplateRef('actionList')
const actionContent = useTemplateRef('actionContent')
let previousFocus = null

function finishClose() {
  emit('closed')
  // Let the tablet parent release its inert state before focusing the opener.
  nextTick(() => {
    if (!props.open && previousFocus?.isConnected && document.activeElement === document.body) {
      previousFocus.focus({ preventScroll: true })
    }
  })
}

watch(() => props.open, async (isOpen) => {
  if (!isOpen) return
  previousFocus = document.activeElement
  await nextTick()
  if (actionList.value) restoreOverlayScrollTop(actionList.value, 0)
  sheetRef.value?.focus({ preventScroll: true })
})

watch(actionContent, (content, _previous, onCleanup) => {
  if (!content) return
  const observer = new ResizeObserver(() => {
    if (actionList.value) clampOverlayScrollTop(actionList.value, content)
  })
  observer.observe(content)
  observer.observe(actionList.value)
  onCleanup(() => observer.disconnect())
})
</script>

<style scoped src="./CapacitorTabActionsMenu.css" />

<style scoped>
.closedTabTitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
