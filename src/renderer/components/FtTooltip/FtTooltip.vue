<template>
  <div class="tooltip">
    <button
      ref="buttonRef"
      :aria-labelledby="id"
      class="button"
      type="button"
      :style="{ anchorName: visible ? tooltipAnchor : null }"
      @mouseenter="setHovered(true)"
      @mouseleave="setHovered(false)"
      @focus="setFocused(true)"
      @blur="setFocused(false)"
      @click="dialogOpen = noHover"
    >
      <FtIcon :icon="['fas', 'circle-question']" />
    </button>
    <!-- Touch screens cannot hover, and a tap would leave a focus tooltip stuck open. -->
    <FtPrompt
      v-if="dialogOpen"
      autosize
      theme="slim"
      :option-names="[t('Close')]"
      :option-values="[null]"
      :option-icons="[['fas', 'xmark']]"
      @click="dialogOpen = false"
    >
      <template #label="{ labelId }">
        <p
          :id="labelId"
          class="dialogText"
          :class="{ allowNewlines }"
        >
          {{ tooltip }}
        </p>
      </template>
    </FtPrompt>
    <Teleport :to="tooltipTarget">
      <p
        :id="id"
        ref="textRef"
        class="text"
        :class="{
          [placement]: true,
          allowNewlines,
          open: visible && settingsOverlayActive,
        }"
        role="tooltip"
        :style="tooltipStyle"
      >
        {{ tooltip }}
      </p>
    </Teleport>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { nextTick, onBeforeUnmount, ref, shallowRef, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { getUntransformedRect } from '../../helpers/anchoredPosition'
import { placePopup, trackPopupPlacement } from '../../helpers/popupPlacement'
import { getFullscreenLayer, onFullscreenLayerChange } from '../../helpers/fullscreenLayer'
import { useAnchoredViewportBounds } from '../../composables/useAnchoredViewportBounds'
import { useSettingsOverlay } from '../../composables/useSettingsOverlay'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import FtPrompt from '../FtPrompt/FtPrompt.vue'

const { t } = useI18n()

const props = defineProps({
  position: {
    type: String,
    default: 'bottom',
    validator: (value) => value === 'bottom' || value === 'left' || value === 'right' || value === 'top' || value === 'bottom-left'
  },
  tooltip: {
    type: String,
    required: true
  },
  allowNewlines: {
    type: Boolean,
    default: false,
  },
})

const buttonRef = useTemplateRef('buttonRef')
const textRef = useTemplateRef('textRef')
const tooltipTarget = shallowRef(getFullscreenLayer() ?? document.body)
const tooltipStyle = ref({})
const placement = ref(props.position)
const visible = ref(false)
const settingsOverlayActive = useSettingsOverlay(() => {
  setHovered(false)
  setFocused(false)
})
useAnchoredViewportBounds(buttonRef, textRef, visible)
const noHover = usePhoneLayout('(hover: none)')
const dialogOpen = ref(false)
const TOOLTIP_GAP = 16
// Sides are logical: left and right swap in right-to-left layouts.
const FALLBACK_PLACEMENTS = {
  bottom: ['bottom', 'top', 'right', 'left'],
  'bottom-left': ['bottom-left', 'top-left', 'left', 'right'],
  top: ['top', 'bottom', 'right', 'left'],
  left: ['left', 'right', 'bottom', 'top'],
  right: ['right', 'left', 'bottom', 'top'],
}
let hovered = false
let focused = false
let stopTrackingPlacement = null
let placementRequest = 0
let removeFullscreenListener = null

/**
 * @param {boolean} value
 */
function setHovered(value) {
  if (value && (!settingsOverlayActive.value || noHover.value)) return
  hovered = value
  updateVisibility()
}

/**
 * @param {boolean} value
 */
function setFocused(value) {
  if (value && (!settingsOverlayActive.value || noHover.value)) return
  focused = value
  updateVisibility()
}

function updateVisibility() {
  visible.value = hovered || focused
  if (visible.value) {
    tooltipTarget.value = getFullscreenLayer() ?? document.body
    nextTick(() => {
      if (!settingsOverlayActive.value || !visible.value) return
      positionTooltip()
      startTrackingPosition()
    })
  } else {
    stopTrackingPosition()
    freezePosition()
  }
}

/**
 * The trigger loses its anchor-name once the tooltip closes, so keep the
 * tooltip where it is while the close animation plays.
 */
function freezePosition() {
  const text = textRef.value
  if (!text || !tooltipStyle.value.positionAnchor) return
  const rect = getUntransformedRect(text)
  tooltipStyle.value = { left: `${rect.left}px`, top: `${rect.top}px` }
}

function startTrackingPosition() {
  if (!visible.value || stopTrackingPlacement !== null || !buttonRef.value || !textRef.value) return
  removeFullscreenListener = onFullscreenLayerChange(handleFullscreenChange)
  stopTrackingPlacement = trackPopupPlacement(buttonRef.value, textRef.value, positionTooltip)
}

function stopTrackingPosition() {
  placementRequest++
  removeFullscreenListener?.()
  removeFullscreenListener = null
  stopTrackingPlacement?.()
  stopTrackingPlacement = null
}

async function positionTooltip() {
  const button = buttonRef.value
  const text = textRef.value
  if (!visible.value || !button || !text) return

  // Clamping a tooltip into the viewport on its preferred side would slide it
  // over its trigger and the pointer, so it moves to the first side where it
  // fits, or the side it overflows least.
  const rtl = getComputedStyle(button).direction === 'rtl'
  const [preferred, ...fallbacks] = (FALLBACK_PLACEMENTS[props.position] ?? FALLBACK_PLACEMENTS.bottom)
    .map(side => toPlacement(side, rtl))
  const request = ++placementRequest
  const result = await placePopup(button, text, {
    placement: preferred,
    fallbackPlacements: fallbacks,
    gap: TOOLTIP_GAP,
    rtl,
    anchor: tooltipAnchor
  })
  if (request !== placementRequest || !visible.value) return
  placement.value = toTooltipPlacement(result.placement, rtl)
  tooltipStyle.value = result.style
}

/**
 * @param {string} side
 * @param {boolean} rtl
 * @returns {import('@floating-ui/dom').Placement}
 */
function toPlacement(side, rtl) {
  switch (side) {
    case 'left':
      return rtl ? 'right' : 'left'
    case 'right':
      return rtl ? 'left' : 'right'
    case 'top-left':
      return 'top-end'
    case 'bottom-left':
      return 'bottom-end'
    default:
      return side
  }
}

/**
 * @param {import('@floating-ui/dom').Placement} placement
 * @param {boolean} rtl
 */
function toTooltipPlacement(placement, rtl) {
  switch (placement) {
    case 'left':
      return rtl ? 'right' : 'left'
    case 'right':
      return rtl ? 'left' : 'right'
    case 'top-end':
      return 'top-left'
    case 'bottom-end':
      return 'bottom-left'
    default:
      return placement
  }
}

async function handleFullscreenChange() {
  tooltipTarget.value = getFullscreenLayer() ?? document.body
  if (visible.value) {
    await nextTick()
    if (!visible.value) return
    // The tooltip moved to another layer, whose ancestors differ.
    stopTrackingPosition()
    positionTooltip()
    startTrackingPosition()
  }
}

onBeforeUnmount(() => {
  stopTrackingPosition()
})

const id = useId()
const tooltipAnchor = `--tooltip-${id}`

defineExpose({ id })
</script>

<style scoped src="./FtTooltip.css" />
