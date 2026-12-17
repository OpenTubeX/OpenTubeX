<template>
  <component
    :is="switcherComponent"
    v-if="switcherComponent"
    ref="switcherRef"
    :enabled="props.enabled"
    @request-exit="emit('request-exit')"
  />
  <div
    v-else-if="props.enabled"
    class="capacitorPhoneTabSwitcher"
  >
    <button
      type="button"
      class="capacitorPhoneTabSwitcherButton"
      :aria-label="triggerLabel"
      :title="triggerLabel"
      aria-haspopup="dialog"
      aria-expanded="false"
      aria-controls="capacitor-phone-tab-dialog"
      @click="handleEarlyClick"
    >
      <FtIcon
        :icon="['fas', 'layer-group']"
        aria-hidden="true"
      />
      <span
        class="capacitorPhoneTabCount"
        aria-hidden="true"
      >{{ tabs.length }}</span>
    </button>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../../store/index'
import { whenStartupSplashHidden } from '../../helpers/startupSplash'

const props = defineProps({
  enabled: {
    type: Boolean,
    default: process.env.IS_CAPACITOR,
  },
})
const emit = defineEmits(['request-exit'])

const { t } = useI18n()
const tabs = computed(() => store.getters.getTabs)
const triggerLabel = computed(() => `${t('Tab Organizer.Title')}: ${t(
  'Tab Organizer.Open Tab Count',
  { count: tabs.value.length },
  tabs.value.length
)}`)

const switcherComponent = shallowRef(null)
const switcherRef = useTemplateRef('switcherRef')
let loadPromise = null
let unmounted = false

function loadSwitcher() {
  loadPromise ??= import('../TabBar/CapacitorPhoneTabSwitcher.vue').then(({ default: component }) => {
    if (!unmounted) switcherComponent.value = component
    return component
  }).catch(error => {
    loadPromise = null
    throw error
  })
  return loadPromise
}

async function waitForMountedSwitcher() {
  await loadSwitcher()
  await nextTick()
  return switcherRef.value
}

async function handleEarlyClick() {
  const switcher = await waitForMountedSwitcher()
  if (switcher?.organizerSwipe?.begin(true)) {
    switcher.organizerSwipe.finish(0, false, true)
  }
}

const organizerSwipe = {
  begin(committed = false) {
    if (switcherRef.value?.organizerSwipe) return switcherRef.value.organizerSwipe.begin(committed)
    loadSwitcher().catch(() => {})
    return false
  },
  update(distance) {
    switcherRef.value?.organizerSwipe?.update(distance)
  },
  finish(elapsed, cancelled, forceOpen = false) {
    return switcherRef.value?.organizerSwipe?.finish(elapsed, cancelled, forceOpen)
  },
  async prewarm() {
    const switcher = await waitForMountedSwitcher()
    return switcher?.organizerSwipe?.prewarm()
  },
  resize() {
    switcherRef.value?.organizerSwipe?.resize()
  },
  cancel() {
    switcherRef.value?.organizerSwipe?.cancel()
  },
}

defineExpose({ organizerSwipe })

watch(() => props.enabled, (enabled) => {
  if (!enabled) return
  whenStartupSplashHidden(() => {
    if (!unmounted) loadSwitcher().catch(() => {})
  })
}, { immediate: true })

onBeforeUnmount(() => {
  unmounted = true
})
</script>

<style scoped src="../TabBar/CapacitorPhoneTabSwitcherButton.css" />
