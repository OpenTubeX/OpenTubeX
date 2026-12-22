<template>
  <slot
    name="anchor"
    :bindings="triggerBindings"
  />
</template>

<script setup>
import { inject, onBeforeUnmount, ref, useId, watch } from 'vue'
import { tabTooltipKey } from './useTabTooltip'

const props = defineProps({
  title: { type: String, required: true },
  tabs: { type: Array, required: true },
  group: { type: Object, default: null },
  isGroup: { type: Boolean, default: false },
  isActive: { type: Boolean, default: false },
  tabBarPosition: { type: String, default: 'top' },
  disableTooltips: { type: Boolean, default: false },
  showPreview: { type: Boolean, default: true },
  showIcon: { type: Boolean, default: true }
})

const tooltip = inject(tabTooltipKey)
const tabRef = ref(null)
const tooltipId = useId()
let suppressTooltipUntilPointerLeave = false
let lastSeenBlurGeneration = tooltip.getBlurGeneration()
// Static bindings object (no dependency on `tooltip.active`) so hovering one
// tab never triggers an O(N) re-render across all tabs in the tab bar;
// `provideTabTooltip` toggles `aria-describedby` directly on the active anchor.
const triggerBindings = {
  ref: element => { tabRef.value = element },
  onPointerenter: handlePointerEnter,
  onPointerleave: handlePointerLeave,
  onFocusin: showTooltip,
  onFocusout: hideTooltip,
  onPointerdown: handlePointerDown
}

function isSuppressed() {
  if (tooltip.getBlurGeneration() !== lastSeenBlurGeneration) {
    lastSeenBlurGeneration = tooltip.getBlurGeneration()
    suppressTooltipUntilPointerLeave = true
  }
  return suppressTooltipUntilPointerLeave
}

function showTooltip() {
  if (props.disableTooltips || isSuppressed()) return
  tooltip.show({ id: tooltipId, element: tabRef.value, props })
}

function handlePointerEnter() {
  lastSeenBlurGeneration = tooltip.getBlurGeneration()
  suppressTooltipUntilPointerLeave = false
  showTooltip()
}

function handlePointerLeave() {
  if (document.hasFocus()) {
    lastSeenBlurGeneration = tooltip.getBlurGeneration()
    suppressTooltipUntilPointerLeave = false
  }
  tooltip.leave(tooltipId)
}

function handlePointerDown() {
  suppressTooltipUntilPointerLeave = true
  hideTooltip()
}

function hideTooltip() {
  tooltip.hide(tooltipId)
}

onBeforeUnmount(hideTooltip)
watch(() => props.isActive, active => { if (active) hideTooltip() })
watch(() => props.disableTooltips, disabled => { if (disabled) hideTooltip() })
watch(() => props.tabBarPosition, hideTooltip)
watch(() => props.showPreview, enabled => {
  if (enabled && tooltip.active.value?.id === tooltipId) {
    hideTooltip()
    showTooltip()
  }
})
</script>
