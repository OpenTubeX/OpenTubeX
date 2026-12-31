<template>
  <div
    ref="ftIconButton"
    class="ftIconButton"
    @focusout="handleDropdownFocusOut"
  >
    <button
      ref="iconButton"
      class="iconButton"
      :aria-label="title"
      :title="title"
      :class="{
        [theme]: true,
        pressed: openOnRightOrLongClick && dropdownShown,
        labeled: showLabel,
        disabled
      }"
      :style="{
        // Labeled toolbars pad their buttons to fit the label
        padding: showLabel || $slots.label ? null : padding + 'px',
        fontSize: size + 'px',
        // Only while it has a dropdown, as menus opened from the button name it too
        ...(dropdownShown || dropdownRendered ? { anchorName: getDropdownAnchor() } : {})
      }"
      :aria-disabled="disabled"
      :aria-expanded="ariaExpanded ?? (forceDropdown || dropdownOptions.length > 0 ? dropdownShown : null)"
      :data-dropdown-open="dropdownShown || null"
      :aria-pressed="ariaPressed"
      @pointerdown="handleIconPointerDown"
      @contextmenu.prevent="handleIconContextMenu"
      @click="handleIconClick"
    >
      <FtIconLayers
        v-if="overlayIcon"
        class="icon"
      >
        <FtIcon
          :icon="icon"
          :spin="spin"
        />
        <FtIcon
          class="overlayIcon"
          :icon="overlayIcon"
        />
      </FtIconLayers>
      <FtIcon
        v-else
        class="icon"
        :icon="icon"
        :spin="spin"
      />
      <!-- Holds the label of a toolbar that lays out its buttons itself. -->
      <slot name="label">
        <span
          v-if="showLabel"
          class="iconButtonLabel"
          aria-hidden="true"
        >{{ label || title }}</span>
      </slot>
    </button>
    <template v-if="(dropdownShown || dropdownRendered) && settingsOverlayActive">
      <slot v-if="dropdownShown && ownsPhoneSheet()" />
      <FtPrompt
        v-else-if="dropdownShown && useModal()"
        :autosize="true"
        :card-class="dropdownClass"
        :label="title"
        @click="setDropdownShown(false)"
      >
        <slot>
          <ul
            v-if="dropdownOptions.length > 0"
            class="list"
            role="listbox"
          >
            <li
              v-for="(option, index) in dropdownOptions"
              :id="getButtonId() + '-' + index"
              :key="index"
              role="option"
              :aria-selected="option.active"
              tabindex="-1"
              :class="{
                listItemDivider: option.type === 'divider',
                listItem: option.type !== 'divider',
                active: option.active
              }"
              @click="handleDropdownClick(option)"
              @keydown.enter="handleDropdownClick(option)"
              @keydown.space="handleDropdownClick(option)"
            >
              {{ option.type === 'divider' ? '' : option.label }}
            </li>
          </ul>
        </slot>
      </FtPrompt>
      <Teleport
        v-else-if="(dropdownShown || dropdownRendered) && !ownsPhoneSheet() && !useModal()"
        :to="fullscreenDropdownTarget ?? '.app'"
        :disabled="!portaledDropdown()"
      >
        <Transition
          name="icon-dropdown"
          :css="animatedDropdown"
          appear
          @enter="finishDropdownTransition"
          @leave="finishDropdownTransition"
          @after-leave="dropdownRendered = dropdownShown"
        >
          <div
            v-if="dropdownShown"
            class="dropdownLayer"
            :class="{ fullscreenDropdownLayer: fullscreenDropdownTarget }"
            :role="fullscreenDropdownTarget ? 'dialog' : null"
            :aria-label="fullscreenDropdownTarget ? title : null"
            @keydown.esc.stop="handleDropdownEscape"
            @keydown.space.stop
            @pointerdown.self.prevent
            @pointerdown.stop
            @touchstart.stop
            @touchend.stop
            @dblclick.stop
            @click.stop="($event.target === $event.currentTarget) && handleDropdownEscape()"
          >
            <div
              ref="dropdown"
              v-overlay-scrollbars="!$slots['dropdown-header']"
              tabindex="-1"
              class="iconDropdown"
              :class="{
                kebabMenu: isKebabMenu(),
                left: dropdownPositionX === 'left',
                right: dropdownPositionX === 'right',
                center: dropdownPositionX === 'center',
                bottom: dropdownPositionY === 'bottom',
                top: dropdownPositionY === 'top',
                portal: portaledDropdown(),
                hasFixedHeader: !!$slots['dropdown-header'],
                [dropdownClass]: dropdownClass !== ''
              }"
              @focusout="handleDropdownFocusOut"
              @keydown.esc.stop="handleDropdownEscape"
            >
              <div
                v-if="$slots['dropdown-header']"
                class="iconDropdownHeader"
              >
                <slot name="dropdown-header" />
              </div>
              <div
                v-if="$slots['dropdown-header']"
                ref="dropdownContent"
                v-overlay-scrollbars
                class="iconDropdownContent"
              >
                <div ref="dropdownContentInner">
                  <slot />
                </div>
              </div>
              <slot v-else>
                <ul
                  v-if="dropdownOptions.length > 0"
                  ref="dropdownContentInner"
                  class="list"
                  role="listbox"
                >
                  <li
                    v-for="(option, index) in dropdownOptions"
                    :id="getButtonId() + index"
                    :key="index"
                    :role="option.type === 'divider' ? 'separator' : 'option'"
                    :aria-selected="option.active"
                    :aria-disabled="option.disabled"
                    :tabindex="option.type === 'divider' || option.disabled ? '-1' : '0'"
                    :class="{
                      listItemDivider: option.type === 'divider',
                      listItem: option.type !== 'divider',
                      active: option.active,
                      disabled: option.disabled
                    }"
                    @click="handleDropdownClick(option)"
                    @keydown.enter="handleDropdownClick(option)"
                    @keydown.space.prevent="handleDropdownClick(option)"
                  >
                    <div
                      v-if="option.icon || option.active"
                      class="optionIconColumn"
                    >
                      <FtIcon
                        :icon="option.active ? ['fas', 'check'] : option.icon"
                      />
                    </div>
                    <span
                      v-if="option.type !== 'divider'"
                      :class="{ wrapLabel: option.wrapLabel }"
                    >{{ option.label }}</span>
                  </li>
                </ul>
              </slot>
            </div>
          </div>
        </Transition>
      </Teleport>
    </template>
  </div>
</template>

<script setup>
import { FtIcon, FtIconLayers } from '@opentubex/icons'
import { computed, effectScope, inject, nextTick, onBeforeUnmount, provide, ref, useSlots, useTemplateRef, watch } from 'vue'

import FtPrompt from '../FtPrompt/FtPrompt.vue'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { usePointerHold } from '../../composables/usePointerHold'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { getAnchoredPosition, getUntransformedRect, supportsAnchorPositioning } from '../../helpers/anchoredPosition'
import { placePopup, trackPopupPlacement } from '../../helpers/popupPlacement'
import { getViewportHeight } from '../../helpers/viewport'
import { finishTransition } from '../../helpers/animationSpeed'
import { useAnchoredViewportBounds } from '../../composables/useAnchoredViewportBounds'
import { useSettingsOverlay } from '../../composables/useSettingsOverlay'
import { openMobileContextMenu, usesMobileContextSheet } from '../../helpers/buttonMenu'

const props = defineProps({
  mobileSheet: { type: Boolean, default: false },
  /** Short visible label for toolbars that label their buttons, which falls back to the title */
  label: { type: String, default: '' },
  // Context menu actions that replace the dropdown on phones
  mobileActions: { type: Array, default: null },
  title: {
    type: String,
    required: true,
  },
  icon: {
    type: [Array, Object],
    default: () => ['fas', 'ellipsis-vertical']
  },
  overlayIcon: {
    type: Array,
    default: null
  },
  disabled: {
    type: Boolean,
    default: false
  },
  spin: {
    type: Boolean,
    default: false
  },
  ariaPressed: {
    type: Boolean,
    default: null
  },
  ariaExpanded: {
    type: Boolean,
    default: null
  },
  theme: {
    type: String,
    default: 'base'
  },
  padding: {
    type: Number,
    default: 10
  },
  size: {
    type: Number,
    default: 20
  },
  forceDropdown: {
    type: Boolean,
    default: false
  },
  dropdownPortal: {
    type: Boolean,
    default: false
  },
  // Opens and closes the dropdown like the quick settings menu
  animatedDropdown: {
    type: Boolean,
    default: false
  },
  dropdownClass: {
    type: String,
    default: ''
  },
  dropdownPositionX: {
    type: String,
    default: 'center'
  },
  dropdownPositionY: {
    type: String,
    default: 'bottom'
  },
  dropdownOptions: {
    // Array of objects with these properties
    // - type: ('labelValue'|'divider', default to 'labelValue' for less typing)
    // - label: String (if type === 'labelValue')
    // - value: String (if type === 'labelValue')
    // - (OPTIONAL) icon: semantic icon tuple (if type === 'labelValue')
    // - (OPTIONAL) active: Number (if type === 'labelValue')
    // - (OPTIONAL) disabled: Boolean (if type === 'labelValue')
    // - (OPTIONAL) wrapLabel: Boolean (if type === 'labelValue')
    type: Array,
    default: () => []
  },
  dropdownModalOnMobile: {
    type: Boolean,
    default: false
  },
  openOnRightOrLongClick: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['click', 'disabled-click', 'dropdown-open'])

const slots = useSlots()
// Toolbars such as the phone watch page's show the label below the icon. The
// buttons in this one's dropdown keep their own layout.
const labeledButtons = inject('labeledIconButtons', null)
const showLabel = computed(() => Boolean(labeledButtons?.value))
provide('labeledIconButtons', null)
let buttonId = null
function getButtonId() {
  return (buttonId ??= `icon-btn-${++nextIconButtonId}`)
}
function getDropdownAnchor() {
  return `--icon-menu-${getButtonId()}`
}

// Phones show the options in the bottom sheet that context menus use.
let mobileDropdownActionsRef = null
function getMobileDropdownActions() {
  if (mobileDropdownActionsRef === null) {
    mobileDropdownActionsRef = computed(() => props.mobileActions ?? props.dropdownOptions.map(option => option.type === 'divider'
      ? { type: 'separator' }
      : {
          label: option.label,
          icon: option.active ? ['fas', 'check'] : option.icon,
          checked: option.active,
          enabled: !option.disabled,
          run: () => emit('click', option.value)
        }))
  }
  return mobileDropdownActionsRef
}

function isKebabMenu() {
  return Array.isArray(props.icon) && props.icon[1] === 'ellipsis-vertical'
}

const dropdownShown = ref(false)
// Keeps the dropdown, its Teleport, and the anchor it is placed against while its close animation runs
const dropdownRendered = ref(false)
const settingsOverlayActive = useSettingsOverlay(() => {
  setDropdownShown(false)
  dropdownRendered.value = false
  longPress.cancel()
})
const phoneLayout = props.mobileSheet ? usePhoneLayout() : null
function ownsPhoneSheet() {
  return props.mobileSheet && Boolean(phoneLayout?.value)
}
const fullscreenDropdownTarget = ref(null)
function portaledDropdown() {
  return props.dropdownPortal || fullscreenDropdownTarget.value !== null
}
function usesDropdownAnchor() {
  return supportsAnchorPositioning && portaledDropdown() && !fullscreenDropdownTarget.value
}
const modalLayout = props.dropdownModalOnMobile ? usePhoneLayout('(max-width: 900px), (max-height: 600px)') : null
function useModal() {
  return props.dropdownModalOnMobile && Boolean(modalLayout?.value) && !fullscreenDropdownTarget.value
}

// A held left button or finger opens what a right click opens.
const longPress = usePointerHold(() => {
  if (settingsOverlayActive.value) handleIconClick(null, true)
})
let fullscreenTargetObserver = null
/** @type {import('vue').EffectScope | null} */
let dropdownScope = null

const ftIconButton = useTemplateRef('ftIconButton')
const iconButton = useTemplateRef('iconButton')
const dropdown = useTemplateRef('dropdown')
const dropdownContent = useTemplateRef('dropdownContent')
const dropdownContentInner = useTemplateRef('dropdownContentInner')

function ensureDropdownTracking() {
  if (dropdownScope !== null) return
  dropdownScope = effectScope()
  dropdownScope.run(() => {
    useAnchoredViewportBounds(iconButton, dropdown, computed(() => dropdownShown.value && usesDropdownAnchor()))

    watch([() => dropdownShown.value && !useModal() && !ownsPhoneSheet(), ftIconButton, dropdown, dropdownContentInner], ([shown, button, menu, content], _, onCleanup) => {
      if (!shown || !button || !menu) return
      onCleanup(trackPopupPlacement(button, menu, keepDropdownInViewport, {
        // A constrained menu keeps its size while its content changes.
        content: content ? [content] : [],
        // Menus in the page move with it, but they are kept in the viewport with a
        // transform, which has to follow scrolling even where CSS anchors exist.
        ancestorScroll: !usesDropdownAnchor()
      }))
    }, { flush: 'post', immediate: true })

    watch(fullscreenDropdownTarget, (target) => {
      fullscreenTargetObserver?.disconnect()
      fullscreenTargetObserver = null
      document.removeEventListener('fullscreenchange', syncFullscreenDropdownTarget)
      if (!target) return
      fullscreenTargetObserver = new MutationObserver(syncFullscreenDropdownTarget)
      fullscreenTargetObserver.observe(target, {
        attributes: true,
        attributeFilter: ['class']
      })
      document.addEventListener('fullscreenchange', syncFullscreenDropdownTarget)
    }, { immediate: true })
  })
}

function setDropdownShown(shown) {
  if (dropdownShown.value === shown) return
  dropdownShown.value = shown
  if (shown) {
    outerDropdown?.setNested(dropdown)
    ensureDropdownTracking()
    if (!useModal() && !ownsPhoneSheet()) {
      dropdownRendered.value = true
    }
  } else {
    dropdownPlacementRequest++
    fullscreenDropdownTarget.value = null
  }
}

function syncFullscreenDropdownTarget() {
  const target = fullscreenDropdownTarget.value
  if (target && !target.matches(':fullscreen, .fullWindow')) {
    handleDropdownEscape()
  }
}

function closeMobileSheet() {
  if (mobileDropdownActionsRef === null) return
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: mobileDropdownActionsRef }))
}

onBeforeUnmount(() => {
  if (dropdown.value?.contains(document.activeElement)) outerDropdown?.focus()
  if (mobileDropdownActionsRef !== null) closeMobileSheet()
  dropdownPlacementRequest++
  dropdownScope?.stop()
  dropdownScope = null
  if (fullscreenTargetObserver !== null) {
    fullscreenTargetObserver.disconnect()
    fullscreenTargetObserver = null
    document.removeEventListener('fullscreenchange', syncFullscreenDropdownTarget)
  }
})

/**
 * @param {PointerEvent | null} e
 * @param {boolean} isRightOrLongClick
 * @param {HTMLElement | null} [trigger] The button that phones return focus to, if not this one
 */
function handleIconClick(e, isRightOrLongClick = false, trigger = null) {
  if (!settingsOverlayActive.value) return

  if (props.disabled) {
    emit('disabled-click')
    return
  }

  longPress.cancel()

  if ((!props.openOnRightOrLongClick || (props.openOnRightOrLongClick && isRightOrLongClick)) &&
    (props.forceDropdown || props.dropdownOptions.length > 0)) {
    if (!dropdownShown.value && (props.mobileActions || !slots.default) && usesMobileContextSheet()) {
      openMobileContextMenu({ title: props.title, actions: getMobileDropdownActions(), trigger: trigger ?? ftIconButton.value?.firstElementChild })
      emit('dropdown-open')
      return
    }
    if (!dropdownShown.value) {
      fullscreenDropdownTarget.value = props.dropdownModalOnMobile
        ? ftIconButton.value?.closest(':fullscreen, .fullWindow') ?? null
        : null
    }
    setDropdownShown(!dropdownShown.value)
    if (dropdownShown.value) emit('dropdown-open')
    if (dropdownShown.value && !useModal() && !ownsPhoneSheet()) {
      // wait until the dropdown is visible
      // then focus it so we can hide it automatically when it loses focus
      nextTick(() => {
        if (!settingsOverlayActive.value || !dropdownShown.value) return
        // Place the menu first: focusing it where it overflows would scroll the page to it.
        keepDropdownInViewport()
        const start = dropdown.value?.querySelector('[autofocus]') ?? dropdown.value
        start?.focus({ preventScroll: true })
      })
    }
  } else {
    emit('click')
  }
}

/**
 * The Menu key and a gamepad's menu button report no pointer button, so they
 * open what a right click opens, which pointerdown handles otherwise.
 * @param {MouseEvent} event
 */
function handleIconContextMenu(event) {
  if (props.openOnRightOrLongClick && event.button === -1) handleIconClick(null, true)
}

/** @param {PointerEvent} event */
function handleIconPointerDown(event) {
  if (!settingsOverlayActive.value || !props.openOnRightOrLongClick) {
    return
  }

  if (event.button === 2) { // right button click
    handleIconClick(null, true)
  } else {
    longPress.onPointerDown(event)
  }
}

// Which edge of the button the menu lines up with, by the side it extends to
const DROPDOWN_ALIGNMENTS = { left: '-end', right: '-start' }
let dropdownPlacementRequest = 0

async function keepDropdownInViewport() {
  const menu = dropdown.value
  if (menu == null) {
    return
  }

  // Measuring the unconstrained menu removes its scroll range, which resets
  // the offset. Restore it once the menu is constrained again.
  const scroller = dropdownContent.value ?? menu
  const scrollTop = scroller.scrollTop
  menu.style.removeProperty('transform')
  menu.style.removeProperty('max-block-size')
  menu.style.removeProperty('overflow-y')

  const fullscreen = fullscreenDropdownTarget.value !== null
  const isPortaled = portaledDropdown()
  const button = isPortaled ? ftIconButton.value?.querySelector('.iconButton') : ftIconButton.value
  if (button == null) return
  // Menus in the page keep the distance their side has in CSS from the button.
  const rect = isPortaled ? null : getUntransformedRect(menu)
  const container = isPortaled ? null : button.getBoundingClientRect()
  const gap = rect === null
    ? 4
    : props.dropdownPositionY === 'top' ? container.top - rect.bottom : rect.top - container.bottom
  const request = ++dropdownPlacementRequest
  const placement = await placePopup(button, menu, {
    placement: `${props.dropdownPositionY === 'top' ? 'top' : 'bottom'}${DROPDOWN_ALIGNMENTS[props.dropdownPositionX] ?? ''}`,
    gap,
    // Horizontal positions are physical, like the classes that place menus in the page.
    rtl: false,
    // Long menus, like device and playlist lists, use the whole window height
    // and cover their small button instead of shrinking to one side of it.
    size: rect === null ? undefined : { width: rect.width, height: rect.height }
  })
  if (request !== dropdownPlacementRequest || !dropdownShown.value || dropdown.value !== menu) return

  if (placement.maxHeight !== null) {
    menu.style.maxBlockSize = `${placement.maxHeight}px`
    menu.style.overflowY = dropdownContent.value ? 'hidden' : 'auto'
  }
  if (scroller.scrollTop !== scrollTop) restoreOverlayScrollTop(scroller, scrollTop)

  if (dropdownContentInner.value) {
    clampOverlayScrollTop(dropdownContent.value ?? menu, dropdownContentInner.value)
  }

  // A fullscreen player docks its menus to the bottom edge.
  const top = fullscreen ? placement.limits.maxTop : placement.top
  if (rect !== null) {
    // Menus placed from their bottom edge move when they shrink.
    const placed = placement.maxHeight === null ? rect : getUntransformedRect(menu)
    // The classes place the menu horizontally, which only moves into the viewport.
    const { minLeft, maxLeft } = placement.limits
    const offsetX = Math.max(minLeft, Math.min(placed.left, maxLeft)) - placed.left
    menu.style.transform = `translate(${offsetX}px, ${top - placed.top}px)`
    return
  }

  menu.style.inset = 'auto'
  if (usesDropdownAnchor()) {
    const position = getAnchoredPosition(getDropdownAnchor(), placement.referenceRect, placement.left, top, placement.limits, {
      above: placement.side === 'top', gap, bottomMargin: getViewportHeight() - placement.bounds.bottom
    })
    for (const [property, value] of Object.entries(position)) {
      if (property.startsWith('--')) menu.style.setProperty(property, value ?? '')
      else menu.style[property] = value
    }
  } else {
    menu.style.left = `${placement.left}px`
    menu.style.top = `${top}px`
  }
}

function handleDropdownFocusOut(event) {
  const nextTarget = event.relatedTarget
  const focusStaysInControl = (
    nextTarget instanceof Node &&
    (
      ftIconButton.value?.contains(nextTarget) ||
      dropdown.value?.contains(nextTarget) ||
      nestedDropdown?.value?.contains(nextTarget) ||
      // The context menu of a link in the dropdown opens over it and returns focus when it closes.
      (nextTarget instanceof Element && nextTarget.closest('.contextMenu, .mobileLinkActions') !== null)
    )
  )

  if (!useModal() && !ownsPhoneSheet() && dropdownShown.value && !focusStaysInControl) {
    setDropdownShown(false)
  }
  if (portaledDropdown()) outerDropdown?.handleFocusOut(event)
}

provide('closeIconDropdown', handleDropdownEscape)

// A button in this dropdown can open one of its own, which renders outside
// this one's element but keeps it open while it has the focus.
const outerDropdown = inject('outerIconDropdown', null)
/** @type {import('vue').ShallowRef<HTMLElement | null> | null} */
let nestedDropdown = null
provide('outerIconDropdown', {
  handleFocusOut: handleDropdownFocusOut,
  setNested: element => { nestedDropdown = element },
  focus: () => dropdown.value?.focus({ preventScroll: true })
})

/**
 * @param {Element} layer
 * @param {() => void} done
 */
function finishDropdownTransition(layer, done) {
  if (props.animatedDropdown) finishTransition(layer.firstElementChild ?? layer, done)
  else done()
}

function handleDropdownEscape() {
  setDropdownShown(false)
  if (settingsOverlayActive.value) ftIconButton.value?.firstElementChild?.focus()
}

function handleDropdownClick(option) {
  if (!settingsOverlayActive.value) return
  if (option.disabled) return

  emit('click', option.value)

  setDropdownShown(false)
}

defineExpose({
  dropdownShown: computed(() => dropdownShown.value),
  /**
   * Acts like a press, for menus that a phone layout opens from elsewhere.
   * Their sheet returns focus to the given trigger, such as a More button.
   * @param {HTMLElement | null} [trigger]
   */
  open: trigger => handleIconClick(null, false, trigger),
  hideDropdown: () => {
    setDropdownShown(false)
    if (props.mobileActions) closeMobileSheet()
  }
})
</script>

<script>
let nextIconButtonId = 0
</script>

<style scoped lang="scss" src="./FtIconButton.scss" />
