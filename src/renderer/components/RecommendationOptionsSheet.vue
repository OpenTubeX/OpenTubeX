<template>
  <!-- Phones show the options in a bottom sheet; elsewhere the icon button's dropdown holds them. -->
  <FtMobileSheet
    v-if="phoneLayout"
    :open="sheetOpen"
    :title="title"
    bottom
    @close="close"
    @closed="closeIconDropdown"
  >
    <div
      v-overlay-scrollbars
      class="recommendationOptionsSheetScroller"
    >
      <div>
        <slot :phone="true" />
      </div>
    </div>
  </FtMobileSheet>
  <slot
    v-else
    :phone="false"
  />
</template>

<script setup>
import { inject, ref } from 'vue'
import FtMobileSheet from './FtMobileSheet/FtMobileSheet.vue'
import { usePhoneLayout } from '../composables/usePhoneLayout'

defineProps({
  title: { type: String, required: true }
})

const phoneLayout = usePhoneLayout()
const closeIconDropdown = inject('closeIconDropdown', () => {})
const sheetOpen = ref(true)

/** Slides the sheet out on phones before the dropdown closes, and closes the dropdown elsewhere. */
function close() {
  if (phoneLayout.value) {
    sheetOpen.value = false
  } else {
    closeIconDropdown()
  }
}

defineExpose({ close })
</script>
