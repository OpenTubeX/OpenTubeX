<template>
  <svg
    ref="svg"
    class="embeddedProgress"
    :data-progress="clampedProgress"
    :viewBox="`0 0 ${width} ${height}`"
    aria-hidden="true"
  >
    <path
      class="embeddedProgressPath"
      :d="path"
      :style="{ strokeDasharray: `${visibleLength}px ${pathLength * 2}px` }"
    />
  </svg>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

const props = defineProps({
  progress: {
    type: Number,
    default: 100,
  },
  cornerRadius: {
    type: Number,
    required: true,
  },
  lineWidth: {
    type: Number,
    default: 2,
  },
})

// The line ends halfway up both corners
const ARC_ANGLE = Math.PI / 4

const svg = useTemplateRef('svg')
const initialSize = getRememberedProgressSize(props.lineWidth)
const width = ref(initialSize?.width ?? 1)
const height = ref(initialSize?.height ?? 1)

const clampedProgress = computed(() => Math.min(100, Math.max(0, props.progress)))

const geometry = computed(() => {
  const strokeInset = props.lineWidth / 2
  const radius = Math.min(
    Math.max(props.cornerRadius, strokeInset),
    width.value / 2,
    height.value / 2
  )
  const arcRadius = Math.max(0, radius - strokeInset)

  return {
    arcRadius,
    bottom: height.value - strokeInset,
    inset: radius - arcRadius * Math.sin(ARC_ANGLE),
    radius,
    top: height.value - radius + arcRadius * Math.cos(ARC_ANGLE),
  }
})

const pathLength = computed(() => {
  return Math.max(0, width.value - 2 * geometry.value.radius + geometry.value.arcRadius * 2 * ARC_ANGLE)
})
/**
 * Distance in px from either side to the outermost painted point of the line,
 * round caps included, so a clip can sweep across exactly the part of the box
 * the line covers.
 */
const lineInset = computed(() => Math.max(0, geometry.value.inset - props.lineWidth / 2))
const visibleLength = computed(() => pathLength.value * clampedProgress.value / 100)

const path = computed(() => {
  const { arcRadius, bottom, inset, radius, top } = geometry.value

  return [
    `M ${inset} ${top}`,
    `A ${arcRadius} ${arcRadius} 0 0 0 ${radius} ${bottom}`,
    `H ${width.value - radius}`,
    `A ${arcRadius} ${arcRadius} 0 0 0 ${width.value - inset} ${top}`,
  ].join(' ')
})

/**
 * Sizes the viewBox from the layout box reported by the observer. Deliberately
 * not `getBoundingClientRect()`: that includes ancestor transforms, so an
 * element measured while its container is mid transition (the toast enter
 * animation scales to 0.95) would keep a permanently mis-scaled viewBox.
 * @param {ResizeObserverEntry} entry
 */
function updateGeometry(entry) {
  const element = svg.value
  if (!element) return
  const box = entry.borderBoxSize?.[0]
  const nextWidth = box ? box.inlineSize : entry.contentRect.width
  const nextHeight = box ? box.blockSize : entry.contentRect.height
  if (nextWidth <= 0 || nextHeight <= 0 || element.closest('.backgroundTab')) return
  const clampedWidth = Math.max(1, nextWidth)
  const clampedHeight = Math.max(1, nextHeight)
  rememberProgressSize(props.lineWidth, clampedWidth, clampedHeight)
  if (width.value !== clampedWidth) width.value = clampedWidth
  if (height.value !== clampedHeight) height.value = clampedHeight
}

defineExpose({ lineInset })

onMounted(() => {
  if (svg.value) observeProgressResize(svg.value, updateGeometry)
})

onBeforeUnmount(() => {
  if (svg.value) unobserveProgressResize(svg.value)
})
</script>

<script>
/** @type {Map<number, { width: number, height: number }>} */
const rememberedProgressSizes = new Map()
/** @type {ResizeObserver | null} */
let sharedProgressResizeObserver = null
/** @type {WeakMap<Element, (entry: ResizeObserverEntry) => void>} */
const progressResizeHandlers = new WeakMap()

function getRememberedProgressSize(key) {
  return rememberedProgressSizes.get(key)
}

function rememberProgressSize(key, width, height) {
  rememberedProgressSizes.set(key, { width, height })
}

function observeProgressResize(element, handler) {
  sharedProgressResizeObserver ??= new ResizeObserver((entries) => {
    for (const entry of entries) {
      progressResizeHandlers.get(entry.target)?.(entry)
    }
  })
  progressResizeHandlers.set(element, handler)
  sharedProgressResizeObserver.observe(element)
}

function unobserveProgressResize(element) {
  progressResizeHandlers.delete(element)
  sharedProgressResizeObserver?.unobserve(element)
}
</script>

<style scoped>
.embeddedProgress {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  overflow: visible;
  pointer-events: none;
}

.embeddedProgressPath {
  fill: none;
  stroke: var(--primary-color);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: v-bind(lineWidth);
}

.embeddedProgress:dir(rtl) .embeddedProgressPath {
  transform: scaleX(-1);
  transform-origin: center;
  transform-box: view-box;
}
</style>
