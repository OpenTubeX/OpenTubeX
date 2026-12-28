<template>
  <div
    ref="toolbar"
    class="videoOptions"
    :class="[layout, { iconsOnly, permanentMenu }]"
  >
    <span class="videoOptionsMobileRow">
      <slot name="leading" />
      <slot
        name="primary"
        :in-toolbar="inToolbar"
      />
    </span>
    <span class="videoOptionsMobileRow">
      <slot
        name="secondary"
        :in-toolbar="inToolbar"
      />
      <FtIconButton
        v-if="overflowMenuItems.length > 0"
        class="moreActions"
        :title="t('Video.More Options')"
        :label="t('More')"
        :icon="['fas', 'ellipsis']"
        theme="base-no-default"
        :aria-expanded="false"
        @click="openOverflowMenu"
      />
      <slot name="trailing" />
    </span>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, provide, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import { useTabContext } from '../../tabs/TabContext'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { isRendered } from '../../helpers/rendered'

/**
 * @typedef ToolbarAction
 * @property {boolean} visible
 * @property {string} label
 * @property {string[]} icon
 * @property {boolean} [active]
 * @property {boolean} [menuOnly] always in the More menu
 * @property {(trigger: HTMLElement | null) => void} [run] Gets the More button, which a sheet it opens returns focus to
 * @property {object[]} [submenu] The items the More menu lists for a `menuOnly` action, which then needs no `run`
 */

const props = defineProps({
  /**
   * Actions without menus of their own, keyed by name. The slots render them
   * while `inToolbar(name)` is true, and the More menu takes the rest.
   * @type {import('vue').PropType<Record<string, ToolbarAction>>}
   */
  actions: { type: Object, required: true },
  /** The order in which actions move to the More menu. */
  overflowOrder: { type: Array, required: true },
  /**
   * Labels the buttons and shares the width evenly between them, as on
   * phones. The More menu takes every action without a menu of its own.
   */
  labeled: { type: Boolean, default: false }
})

const { t } = useI18n()

// Smallest touch target of a button in the even layout
const MIN_EVEN_BUTTON_SIZE = 44

const toolbar = useTemplateRef('toolbar')
/** @type {import('vue').Ref<'full' | 'even' | 'labeled'>} */
const layout = ref(props.labeled ? 'labeled' : 'full')
provide('labeledIconButtons', computed(() => props.labeled))
const overflowCount = ref(0)
// Whether the labeled layout drops its labels, which don't all fit
const iconsOnly = ref(false)
let layoutFrame = null
// Whether a layout was skipped while Android's picture-in-picture hid the page
let layoutPending = false
// A background tab keeps its layout without rendering it, and a change that
// leaves the rows at their size reports no resize once it shows again.
let layoutWhenShown = false
const { isTabPresented } = useTabContext()
watch(() => isTabPresented?.value, presented => {
  if (presented && layoutWhenShown) scheduleLayout()
})
// Moving the actions of a group to the More menu can remove the divider, so
// the overflow keeps budgeting for it. Otherwise the freed space would bring
// an action back, which brings the divider back too.
let dividerWidth = 0

const visibleOverflowOrder = computed(() => props.overflowOrder.filter(key => props.actions[key]?.visible))
// Whether the More menu holds an action that never fits into the toolbar, so its button always shows
const permanentMenu = computed(() => Object.values(props.actions).some(action => action.menuOnly && action.visible))
const overflowedActions = computed(() => new Set(props.labeled
  ? visibleOverflowOrder.value
  : visibleOverflowOrder.value.slice(0, overflowCount.value)))

/** @param {string} key */
function inToolbar(key) {
  return Boolean(props.actions[key]?.visible) && !overflowedActions.value.has(key)
}

const overflowMenuItems = computed(() => Object.entries(props.actions)
  .filter(([key, action]) => overflowedActions.value.has(key) || (action.menuOnly && action.visible))
  .map(([, { label, icon, active, submenu, run }]) => ({
    label,
    icon,
    enabled: true,
    ...(active !== undefined && { type: 'checkbox', checked: active }),
    ...(submenu ? { submenu } : { run: () => run(getMoreButton()) })
  })))

function getMoreButton() {
  return toolbar.value.querySelector('.moreActions > button')
}

function openOverflowMenu() {
  openButtonMenu(getMoreButton(), overflowMenuItems, t('Video.More Options'))
}

function closeOverflowMenu() {
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: overflowMenuItems }))
}

// The actions can go away or fit into the toolbar again while the menu is open
watch(() => overflowMenuItems.value.length === 0, empty => {
  if (empty) closeOverflowMenu()
})

/**
 * Width of an action group on one line, including its divider.
 * @param {HTMLElement} group
 */
function getGroupWidth(group) {
  const gap = parseFloat(getComputedStyle(group).columnGap) || 0
  const items = getToolbarItems(group)
  return items.reduce((width, item) => width + item.getBoundingClientRect().width + getInlineMargins(getComputedStyle(item)), 0) +
    gap * Math.max(items.length - 1, 0) + getDividerWidth(group)
}

/** @param {HTMLElement} group */
function getDividerWidth(group) {
  const divider = getComputedStyle(group, '::before')
  return divider.content === 'none'
    ? 0
    : parseFloat(divider.inlineSize) + getInlineMargins(divider) + (parseFloat(getComputedStyle(group).columnGap) || 0)
}

/** @param {HTMLElement} group */
function getToolbarItems(group) {
  return [...group.children].filter(item => item.getClientRects().length > 0)
}

/**
 * @param {CSSStyleDeclaration} style
 */
function getInlineMargins(style) {
  return parseFloat(style.marginInlineStart) + parseFloat(style.marginInlineEnd)
}

/**
 * Keeps the toolbar, with the Download label, at its natural width when it
 * fits on one line of its parent row. Otherwise the buttons share the full
 * width evenly, and when even that would make them smaller than a touch
 * target, the actions without menus of their own move to the More menu. CSS
 * cannot measure how wide the toolbar would be in the other layout, so the
 * natural layout is measured within the same frame. The labeled phone layout
 * only checks that its labels fit.
 */
function updateLayout() {
  // Native picture-in-picture shows only the video, and its layout changes
  // resize the hidden page. Measuring forces a style recalculation of the
  // whole document while the window enters picture-in-picture.
  if (document.body.classList.contains('androidPictureInPicture')) {
    layoutPending = true
    return
  }
  const element = toolbar.value
  const row = element?.parentElement
  if (!element || !row) { return }
  layoutWhenShown = !isRendered(row)
  if (layoutWhenShown || row.clientWidth === 0) { return }

  if (props.labeled) {
    updateLabels(element)
    return
  }

  const needsMeasuringClass = layout.value !== 'full' || overflowCount.value > 0
  if (needsMeasuringClass) element.classList.add('measuring')
  const style = getComputedStyle(element)
  const groups = [...element.children].filter(group => group.getClientRects().length > 0)
  const items = groups.flatMap(getToolbarItems)
  const toolbarPadding = parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd)
  const gap = parseFloat(style.columnGap) || 0
  const measuredDividersWidth = groups.reduce((width, group) => width + getDividerWidth(group), 0)
  if (measuredDividersWidth > 0) dividerWidth = measuredDividersWidth
  const dividersWidth = overflowCount.value > 0 ? dividerWidth : measuredDividersWidth
  // The actions in the More menu would each add a button and a gap, and the
  // divider if moving them removed it
  const buttonWidth = overflowedActions.value.size > 0
    ? (element.querySelector('.ftIconButton')?.getBoundingClientRect().width ?? 0)
    : 0
  const hiddenWidth = overflowedActions.value.size * (buttonWidth + gap) + dividersWidth - measuredDividersWidth
  const naturalWidth = groups.reduce((width, group) => width + getGroupWidth(group), 0) +
    gap * Math.max(groups.length - 1, 0) + toolbarPadding + hiddenWidth
  if (needsMeasuringClass) element.classList.remove('measuring')

  const availableWidth = row.clientWidth + 0.5
  if (naturalWidth <= availableWidth) {
    layout.value = 'full'
    overflowCount.value = 0
    return
  }

  layout.value = 'even'
  const buttonCount = items.length + overflowedActions.value.size
  const capacity = Math.floor((availableWidth - toolbarPadding - dividersWidth + gap) / (MIN_EVEN_BUTTON_SIZE + gap))
  // The More button takes one of the slots, unless it is there already
  overflowCount.value = buttonCount > capacity ? buttonCount - capacity + (permanentMenu.value ? 0 : 1) : 0
}

/**
 * Every label sets the least width of its button, so a long one widens its
 * button instead of being cut off. When the labels don't all fit, the buttons
 * show only their icons. They are measured with their labels while they have
 * the measuringLabels class.
 * @param {HTMLElement} element
 */
function updateLabels(element) {
  layout.value = 'labeled'
  overflowCount.value = 0
  if (iconsOnly.value) element.classList.add('measuringLabels')
  const overflows = element.scrollWidth > element.clientWidth + 0.5
  if (iconsOnly.value) element.classList.remove('measuringLabels')
  iconsOnly.value = overflows
}

function scheduleLayout() {
  cancelAnimationFrame(layoutFrame)
  layoutFrame = requestAnimationFrame(updateLayout)
}

function layoutAfterPictureInPicture() {
  if (!layoutPending) { return }
  layoutPending = false
  scheduleLayout()
}

let hasInitialLayout = false
const resizeObserver = new ResizeObserver(() => {
  if (!hasInitialLayout) {
    hasInitialLayout = true
    updateLayout()
  } else {
    scheduleLayout()
  }
})
// Also catches actions that slotted components such as the cast button add
const mutationObserver = new MutationObserver(scheduleLayout)

onMounted(() => {
  resizeObserver.observe(toolbar.value.parentElement)
  for (const group of toolbar.value.children) {
    resizeObserver.observe(group)
  }
  // Text changes, such as a new language or count, can make the labels fit or not
  mutationObserver.observe(toolbar.value, { childList: true, subtree: true, characterData: true })
  // Hiding an action from the closed More menu changes no rendered toolbar rows
  watch(() => `${visibleOverflowOrder.value.join()} ${permanentMenu.value}`, scheduleLayout)
  watch(() => props.labeled, labeled => {
    if (labeled) {
      // Shows the labeled buttons right away, and checks their labels once they render
      layout.value = 'labeled'
      overflowCount.value = 0
      scheduleLayout()
    } else {
      iconsOnly.value = false
      // Keeps every action in the More menu until the measurement brings some
      // back, so that a More sheet open while a phone rotates stays open
      layout.value = 'even'
      overflowCount.value = visibleOverflowOrder.value.length
      scheduleLayout()
    }
  })
  window.addEventListener('opentubex:android-pip-restored', layoutAfterPictureInPicture)
})

onBeforeUnmount(() => {
  closeOverflowMenu()
  window.removeEventListener('opentubex:android-pip-restored', layoutAfterPictureInPicture)
  resizeObserver.disconnect()
  mutationObserver.disconnect()
  cancelAnimationFrame(layoutFrame)
})
</script>

<style scoped src="./WatchVideoToolbar.css" />
