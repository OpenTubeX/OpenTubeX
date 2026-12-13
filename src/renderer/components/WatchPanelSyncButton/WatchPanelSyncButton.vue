<template>
  <Transition name="watchPanelSync">
    <button
      v-if="visible"
      ref="button"
      class="watchPanelSync"
      :class="{ themed }"
      type="button"
      @click="sync"
      @keydown.space.stop
    >
      <FtIcon
        class="watchPanelSyncIcon"
        :icon="icon"
        aria-hidden="true"
      />
      {{ label || $t('Chapters.Sync to Video Time') }}
    </button>
  </Transition>
</template>

<script setup>
import { onBeforeUnmount, useTemplateRef, watch } from 'vue'
import { FtIcon } from '@opentubex/icons'

defineProps({
  visible: {
    type: Boolean,
    required: true
  },
  /** Uses the theme's primary color instead of the player overlay's white. */
  themed: {
    type: Boolean,
    default: false
  },
  /** Defaults to the label of lists that follow the video time. */
  label: {
    type: String,
    default: ''
  },
  icon: {
    type: Array,
    default: () => ['fas', 'clock']
  }
})

/** Emits whether the button had focus, so the list can keep it. */
const emit = defineEmits(['sync'])

// The list keeps room below its last row for the button, whose height follows
// the Font Size setting and wrapped translations.
const blockSize = defineModel('blockSize', { type: Number, default: 0 })

const button = useTemplateRef('button')
const resizeObserver = new ResizeObserver(([entry]) => {
  blockSize.value = entry.borderBoxSize[0].blockSize
})

watch(button, (element) => {
  resizeObserver.disconnect()
  if (element) resizeObserver.observe(element)
}, { flush: 'post' })

onBeforeUnmount(() => resizeObserver.disconnect())

/** @param {MouseEvent} event */
function sync(event) {
  emit('sync', event.currentTarget === document.activeElement)
}
</script>

<style scoped src="./WatchPanelSyncButton.css" />
