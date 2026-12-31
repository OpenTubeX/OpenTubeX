<!-- Opens media files that the user drags onto the window. -->
<template>
  <Transition name="fade">
    <div
      v-if="dragsFiles"
      class="fileDropTarget"
      aria-hidden="true"
    >
      <div class="fileDropHint">
        <FtIcon :icon="['fas', 'file-video']" />
        {{ t('Local Files.Drop Files') }}
      </div>
    </div>
  </Transition>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import { requestLocalFiles } from '../../helpers/localFiles'
import { localFiles } from '../../platform/localFiles'

const { t } = useI18n()

const dragsFiles = ref(false)
/** Images of the page count as files too while they are dragged */
let dragStartedHere = false

/** @param {DragEvent} event */
const hasFiles = event => !dragStartedHere && !event.defaultPrevented && event.dataTransfer?.types.includes('Files') === true

/** @param {DragEvent} event one that is canceled starts no drag, so none ends either */
function handleDragStart(event) { dragStartedHere = !event.defaultPrevented }
function handleDragEnd() { dragStartedHere = false }

/** @param {DragEvent} event */
function handleDragOver(event) {
  if (!hasFiles(event)) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  dragsFiles.value = true
}

/** @param {DragEvent} event */
function handleDragLeave(event) {
  // Only the leave of the window has no element that the pointer enters
  if (event.relatedTarget === null) dragsFiles.value = false
}

/** @param {DragEvent} event */
function handleDrop(event) {
  dragsFiles.value = false
  if (!hasFiles(event)) return
  event.preventDefault()
  requestLocalFiles(() => localFiles.drop(event.dataTransfer))
}

const listeners = {
  dragstart: handleDragStart,
  dragend: handleDragEnd,
  dragover: handleDragOver,
  dragleave: handleDragLeave,
  drop: handleDrop,
}
onMounted(() => {
  for (const [type, listener] of Object.entries(listeners)) window.addEventListener(type, listener)
})
onBeforeUnmount(() => {
  for (const [type, listener] of Object.entries(listeners)) window.removeEventListener(type, listener)
})
</script>

<style scoped src="./FileDropTarget.css" />
