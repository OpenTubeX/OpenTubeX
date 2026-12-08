<template>
  <FtMobileSheet
    ref="sheet"
    :enabled="phoneLayout"
    :open="sheetOpen"
    :title="title"
    bottom
    @close="close"
    @closed="finish"
  >
    <div
      ref="list"
      v-overlay-scrollbars="phoneLayout"
      class="moreActionsList"
    >
      <div
        ref="content"
        class="moreActionsContent"
      >
        <button
          v-for="action in actions"
          :key="action.value"
          type="button"
          class="moreAction"
          :aria-pressed="action.active ?? null"
          @click="choose(action)"
        >
          <FtIcon
            :icon="action.icon"
            aria-hidden="true"
          />
          <span class="moreActionLabel">{{ action.label }}</span>
          <FtIcon
            v-if="action.active"
            class="moreActionCheck"
            :icon="['fas', 'check']"
            aria-hidden="true"
          />
        </button>
      </div>
    </div>
  </FtMobileSheet>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { inject, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'

defineProps({
  title: { type: String, required: true },
  // Objects with value, label, icon, an optional active state, and whether
  // choosing it opens a sheet or dialog
  actions: { type: Array, required: true }
})

const emit = defineEmits(['select'])

const phoneLayout = usePhoneLayout()
const closeIconDropdown = inject('closeIconDropdown', () => {})
const sheetOpen = ref(true)
const sheet = useTemplateRef('sheet')
let chosen = null

const list = useTemplateRef('list')
const content = useTemplateRef('content')
// Actions leave the open sheet when they go away or fit into the toolbar again
const listResizeObserver = new ResizeObserver(() => {
  if (phoneLayout.value) clampOverlayScrollTop(list.value, content.value)
})

onMounted(() => {
  listResizeObserver.observe(list.value)
  listResizeObserver.observe(content.value)
})

onBeforeUnmount(() => listResizeObserver.disconnect())

/** @param {{ value: string, opensOverlay?: boolean }} action */
function choose({ value, opensOverlay }) {
  if (phoneLayout.value) {
    sheetOpen.value = false
    if (opensOverlay && sheet.value) {
      // Hand off to the sheet or dialog the action opens right away instead of
      // waiting for this sheet's exit animation, which it would compete with
      sheet.value.handoff(() => {
        closeIconDropdown()
        emit('select', value)
      })
    } else {
      // Let the sheet slide out before acting
      chosen = value
    }
  } else {
    closeIconDropdown()
    emit('select', value)
  }
}

function close() {
  if (phoneLayout.value) {
    sheetOpen.value = false
  } else {
    // The sheet is only a wrapper inside the dropdown, so it never closes itself
    closeIconDropdown()
  }
}

function finish() {
  closeIconDropdown()
  if (chosen !== null) emit('select', chosen)
  chosen = null
}
</script>

<style scoped src="./WatchVideoMoreActions.css" />
