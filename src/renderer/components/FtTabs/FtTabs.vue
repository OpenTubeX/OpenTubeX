<template>
  <!-- Child tabs receive focus; the tablist only delegates their events. -->
  <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
  <div
    ref="root"
    class="materialTabs"
    :class="{ segmented: props.variant === 'segmented', fitLabels: props.fitLabels, stackLabels: props.stackLabels }"
    role="tablist"
    @click.capture="markUserSelection"
    @keydown.capture="markUserSelection"
  >
    <slot />
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, onUpdated, useTemplateRef } from 'vue'

import { applyAnimationSpeed } from '../../helpers/animationSpeed'
import { isRendered } from '../../helpers/rendered'

const props = defineProps({
  variant: {
    type: String,
    default: 'pills',
    validator: value => ['pills', 'segmented'].includes(value)
  },
  /**
   * Keeps every label, the tabs' direct `.materialTabLabel` children, on one
   * line and reports with `labels-fit` whether the tabs fit the row that way,
   * so the owner can offer another navigation where they don't.
   */
  fitLabels: {
    type: Boolean,
    default: false
  },
  /**
   * Moves the `.materialTabLabel`s below the icons while they don't all fit
   * beside them. Once they don't fit there either, `labels-fit` reports it and
   * the longest labels shorten.
   */
  stackLabels: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['labels-fit'])

const root = useTemplateRef('root')
let previousSelected
let userSelection
let selectionResetTimer

function markUserSelection(event) {
  const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null
  const onTab = tab && root.value.contains(tab)
  if (event.type === 'click' && !onTab) return
  const keys = onTab ? ['Enter', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'] : ['ArrowLeft', 'ArrowRight']
  if (event.type === 'keydown' && !keys.includes(event.key)) return
  userSelection = event
  // Keep the event through native handlers and Vue's selection update.
  clearTimeout(selectionResetTimer)
  selectionResetTimer = setTimeout(() => { userSelection = undefined }, 0)
}

function updateSelection() {
  const container = root.value
  const selected = container.querySelector('[role="tab"][aria-selected="true"]')
  // Panel/document navigation consumes arrow keys before changing selection.
  const deliberateSelection = userSelection && (container.contains(userSelection.target) || userSelection.defaultPrevented)
  if (previousSelected !== undefined && selected !== previousSelected && !deliberateSelection) {
    // Automatic changes snap both outgoing and incoming highlights.
    container.style.setProperty('--material-tab-highlight-transition', 'none')
    // Commit the opacity before restoring normal selection fades.
    getComputedStyle(selected ?? previousSelected, '::before').getPropertyValue('opacity')
    container.style.removeProperty('--material-tab-highlight-transition')
  } else if (previousSelected !== undefined && selected !== previousSelected) {
    // Start the fades now and apply the animation speed right away. Waiting for
    // transitionrun lets a long task run them at full speed first.
    for (const tab of [previousSelected, selected]) {
      if (!tab?.isConnected) continue
      getComputedStyle(tab, '::before').getPropertyValue('opacity')
      tab.getAnimations({ subtree: true })
        .filter(animation => animation.effect?.target === tab && animation.effect.pseudoElement === '::before')
        .forEach(applyAnimationSpeed)
    }
  }
  previousSelected = selected
}

let fitFrame
let fittedWidth
let fittedParentWidth
let labelsFit
let resizeObserver
let mutationObserver

// Unlike clientWidth, this isn't rounded, which matters for a row exactly as wide as its tabs.
const exactWidth = element => Number.parseFloat(getComputedStyle(element).width)

/**
 * Whether the tabs fit the row in their current layout.
 * @param {HTMLElement} container
 */
function tabsFitRow(container) {
  fittedWidth = exactWidth(container)
  // Labeled tabs keep at least their one-line width, so together they overflow when they don't fit.
  const width = [...container.children].reduce((sum, tab) => sum + tab.getBoundingClientRect().width, 0)
  const style = getComputedStyle(container)
  const [borderStart, borderEnd, gap] = [style.borderInlineStartWidth, style.borderInlineEndWidth, style.columnGap]
    .map(value => Number.parseFloat(value) || 0)
  // Rects include transforms, like an opening window's scale, so the room inside the border and the gaps are scaled the same way.
  const scale = container.getBoundingClientRect().width / fittedWidth
  return width <= (fittedWidth - borderStart - borderEnd - gap * (container.children.length - 1)) * scale + 0.5
}

/** @param {boolean} [resized] whether the row or its labels changed width, rather than which tabs it has */
function measureLabelsFit(resized = false) {
  const container = root.value
  if (!container || !isRendered(container) || container.clientWidth === 0) return
  // Labels return beside their icons while they are measured, before anything paints
  if (props.stackLabels) {
    delete container.dataset.labelsFit
    delete container.dataset.labelsStacked
  }
  let fit = tabsFitRow(container)
  if (!fit && props.stackLabels) {
    container.dataset.labelsStacked = ''
    fit = tabsFitRow(container)
  }
  fittedParentWidth = exactWidth(container.parentElement)
  // Tells when the fit is known, such as to tests waiting for the owner's navigation
  container.dataset.labelsFit = String(fit)
  if (fit === labelsFit) return
  // The first fit is the tabs' own, even where showing them resized the row
  emit('labels-fit', fit, resized && labelsFit !== undefined)
  labelsFit = fit
}

function scheduleFit() {
  cancelAnimationFrame(fitFrame)
  fitFrame = requestAnimationFrame(() => measureLabelsFit(true))
}

onMounted(() => {
  updateSelection()
  document.addEventListener('keydown', markUserSelection, true)
  if (!props.fitLabels && !props.stackLabels) return
  // A tab never gets narrower than its label, so it resizes when the label's
  // width does, such as when the app font changes or loads. Height changes of
  // the row and its parent leave the fit as it is. ResizeObserver delivers its initial
  // observation after layout and before first paint, avoiding a forced layout
  // during mount.
  resizeObserver = new ResizeObserver((entries) => {
    // Tabs that mounted hidden get their first fit before they paint
    if (labelsFit === undefined) measureLabelsFit()
    else if (entries.some(({ target }) => {
      if (target === root.value) return exactWidth(target) !== fittedWidth
      return target !== root.value.parentElement || exactWidth(target) !== fittedParentWidth
    })) scheduleFit()
  })
  observeTabSizes()
  // Catches tabs that change or relabel, such as after a locale change, before they paint
  mutationObserver = new MutationObserver(() => {
    observeTabSizes()
    measureLabelsFit()
  })
  mutationObserver.observe(root.value, { childList: true, subtree: true, characterData: true })
})

function observeTabSizes() {
  resizeObserver.disconnect()
  resizeObserver.observe(root.value)
  // A row as wide as its tabs doesn't resize itself when there is room for the labels again
  if (props.stackLabels) resizeObserver.observe(root.value.parentElement)
  for (const tab of root.value.children) resizeObserver.observe(tab)
}
onUpdated(updateSelection)
onBeforeUnmount(() => {
  document.removeEventListener('keydown', markUserSelection, true)
  clearTimeout(selectionResetTimer)
  cancelAnimationFrame(fitFrame)
  resizeObserver?.disconnect()
  mutationObserver?.disconnect()
})
</script>

<style scoped src="./FtTabs.css" />
