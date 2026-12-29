<template>
  <input
    ref="imageInput"
    class="imageInput"
    type="file"
    accept="image/*,image/svg+xml,.svg"
    :aria-label="label"
    @change="selectImage"
  >
  <FtPrompt
    v-if="cropDialogOpen"
    autosize
    :label="t('Profile.Crop Image')"
    @click="closeCropEditor"
  >
    <div class="cropEditor">
      <div class="cropCanvasWrapper">
        <canvas
          ref="cropCanvas"
          class="cropCanvas"
          width="320"
          height="320"
          @pointerdown="startCropDrag"
          @pointermove="moveCrop"
          @pointerup="stopCropDrag"
          @pointercancel="stopCropDrag"
        />
        <div
          class="cropOutline"
          :class="{ round }"
        />
      </div>
      <FtSlider
        class="cropZoom"
        :label="t('Profile.Zoom')"
        :default-value="cropZoom"
        :min-value="1"
        :max-value="4"
        :step="0.01"
        @input="cropZoom = $event"
      />
      <FtFlexBox class="cropActions">
        <FtButton
          theme="primary"
          :label="t('Profile.Apply Crop')"
          :icon="['fas', 'scissors']"
          @click="applyCrop"
        />
        <FtButton
          :label="t('Cancel')"
          :icon="['fas', 'xmark']"
          :text-color="null"
          :background-color="null"
          @click="closeCropEditor"
        />
      </FtFlexBox>
    </div>
  </FtPrompt>
</template>

<script setup>
import { nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtSlider from '../FtSlider/FtSlider.vue'

import { showToast } from '../../helpers/utils'

defineProps({
  /** Names the file input */
  label: {
    type: String,
    required: true
  },
  /** Whether the cropped image shows in a circle */
  round: {
    type: Boolean,
    default: false
  }
})

/** `crop` passes the cropped image as a data URL */
const emit = defineEmits(['crop'])
const { t } = useI18n()

const imageInput = useTemplateRef('imageInput')
const cropCanvas = useTemplateRef('cropCanvas')
const cropDialogOpen = ref(false)
const cropZoom = ref(1)
const cropOffset = { x: 0, y: 0 }
let cropBitmap = null
let cropPointer = null
let imageSelectionRequest = 0

watch(cropZoom, () => {
  constrainCropOffset()
  drawCropPreview()
})

onBeforeUnmount(() => {
  imageSelectionRequest++
  cropBitmap?.close?.()
})

defineExpose({
  open: () => imageInput.value?.click(),
  cancel: () => {
    imageSelectionRequest++
    closeCropEditor()
  }
})

async function selectImage(event) {
  const request = ++imageSelectionRequest
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return

  try {
    const bitmap = await loadCropBitmap(file)
    if (request !== imageSelectionRequest) {
      bitmap.close?.()
      return
    }

    cropBitmap?.close?.()
    cropBitmap = bitmap
    cropZoom.value = 1
    cropOffset.x = 0
    cropOffset.y = 0
    cropDialogOpen.value = true
    await nextTick()
    drawCropPreview()
  } catch (error) {
    if (request !== imageSelectionRequest) return

    console.error('Failed to load the image to crop:', error)
    showToast({
      message: t('Profile.The selected image could not be loaded'),
      icon: ['fas', 'circle-exclamation']
    })
  }
}

async function loadCropBitmap(file) {
  const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')
  if (!isSvg) return await createImageBitmap(file)

  const svg = await file.text()
  const visibleSvg = svg.replaceAll(/\bcurrentColor\b/gi, '#FFFFFF')
  const objectUrl = URL.createObjectURL(new Blob([visibleSvg], { type: 'image/svg+xml' }))

  try {
    const image = new Image()
    image.src = objectUrl
    await image.decode()

    const width = image.naturalWidth || image.width
    const height = image.naturalHeight || image.height
    if (width === 0 || height === 0) throw new Error('SVG has no intrinsic dimensions')

    const renderScale = Math.min(1024 / Math.max(width, height), 1024)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * renderScale))
    canvas.height = Math.max(1, Math.round(height * renderScale))
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)

    return canvas
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

function getCropScale() {
  if (!cropBitmap) return 1

  return Math.max(320 / cropBitmap.width, 320 / cropBitmap.height) * cropZoom.value
}

function constrainCropOffset() {
  if (!cropBitmap) return

  const scale = getCropScale()
  const maxX = Math.max(0, (cropBitmap.width * scale - 320) / 2)
  const maxY = Math.max(0, (cropBitmap.height * scale - 320) / 2)
  cropOffset.x = Math.min(maxX, Math.max(-maxX, cropOffset.x))
  cropOffset.y = Math.min(maxY, Math.max(-maxY, cropOffset.y))
}

function drawCropPreview() {
  if (!cropBitmap || !cropCanvas.value) return

  const context = cropCanvas.value.getContext('2d')
  const scale = getCropScale()
  const width = cropBitmap.width * scale
  const height = cropBitmap.height * scale
  context.clearRect(0, 0, 320, 320)
  context.drawImage(
    cropBitmap,
    (320 - width) / 2 + cropOffset.x,
    (320 - height) / 2 + cropOffset.y,
    width,
    height
  )
}

function startCropDrag(event) {
  cropPointer = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY
  }
  event.currentTarget.setPointerCapture(event.pointerId)
}

function moveCrop(event) {
  if (cropPointer?.id !== event.pointerId) return

  const displayScale = 320 / event.currentTarget.getBoundingClientRect().width
  cropOffset.x += (event.clientX - cropPointer.x) * displayScale
  cropOffset.y += (event.clientY - cropPointer.y) * displayScale
  cropPointer.x = event.clientX
  cropPointer.y = event.clientY
  constrainCropOffset()
  drawCropPreview()
}

function stopCropDrag(event) {
  if (cropPointer?.id === event.pointerId) cropPointer = null
}

function applyCrop() {
  if (!cropBitmap) return

  const scale = getCropScale()
  const sourceSize = 320 / scale
  const sourceX = (cropBitmap.width - sourceSize) / 2 - cropOffset.x / scale
  const sourceY = (cropBitmap.height - sourceSize) / 2 - cropOffset.y / scale
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  canvas.getContext('2d').drawImage(
    cropBitmap,
    sourceX,
    sourceY,
    sourceSize,
    sourceSize,
    0,
    0,
    canvas.width,
    canvas.height
  )

  emit('crop', canvas.toDataURL('image/webp', 0.9))
  closeCropEditor()
}

function closeCropEditor() {
  cropDialogOpen.value = false
  cropPointer = null
  cropBitmap?.close?.()
  cropBitmap = null
}
</script>

<style scoped>
.imageInput {
  display: none;
}

.cropEditor {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.cropCanvasWrapper {
  background-color: #fff;
  background-image:
    linear-gradient(45deg, #bbb 25%, transparent 25%),
    linear-gradient(-45deg, #bbb 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #bbb 75%),
    linear-gradient(-45deg, transparent 75%, #bbb 75%);
  background-position: 0 0, 0 12px, 12px -12px, -12px 0;
  background-size: 24px 24px;
  block-size: min(320px, calc(100vi - 80px));
  inline-size: min(320px, calc(100vi - 80px));
  overflow: hidden;
  position: relative;
}

.cropCanvas {
  block-size: 100%;
  cursor: grab;
  inline-size: 100%;
  touch-action: none;
}

.cropCanvas:active {
  cursor: grabbing;
}

.cropOutline {
  border: 2px solid #fff;
  box-shadow: 0 0 0 999px rgb(0 0 0 / 25%);
  inset: 0;
  pointer-events: none;
  position: absolute;
}

.cropOutline.round {
  border-radius: 50%;
  box-shadow: 0 0 0 999px rgb(0 0 0 / 45%);
}

.cropZoom {
  inline-size: min(320px, calc(100vi - 80px));
  margin-block: 0;
  margin-inline: 0;
}

.cropActions {
  justify-content: center;
}
</style>
