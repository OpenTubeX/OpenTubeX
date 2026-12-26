<template>
  <!-- Stays mounted so that screen readers announce the banner when it appears -->
  <div
    ref="statusRef"
    class="errorStatus"
    role="status"
  >
    <div
      v-if="shown"
      class="errorBanner"
    >
      <FtIcon
        class="errorBannerIcon"
        :icon="['fas', 'triangle-exclamation']"
        aria-hidden="true"
      />
      <p class="errorBannerText">
        {{ message }}
      </p>
      <FtIconButton
        :title="t('Close')"
        :icon="['fas', 'xmark']"
        theme="base-no-default"
        :size="16"
        :padding="6"
        @click="emit('dismiss')"
      />
    </div>
  </div>
</template>

<script setup>
import { useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtIconButton from '../FtIconButton/FtIconButton.vue'

/** Tells above a feed that some of its sources failed to refresh. Its parent element takes the focus. */
const props = defineProps({
  message: {
    type: String,
    required: true
  },
  shown: {
    type: Boolean,
    required: true
  }
})

const emit = defineEmits(['dismiss'])

const { t } = useI18n()
const statusRef = useTemplateRef('statusRef')

// Runs before the banner unmounts, so a focused close button doesn't take the focus with it
watch(() => props.shown, shown => {
  if (!shown && statusRef.value.contains(document.activeElement)) {
    statusRef.value.parentElement.focus({ preventScroll: true })
  }
})
</script>

<style scoped src="./RefreshErrorBanner.css" />
