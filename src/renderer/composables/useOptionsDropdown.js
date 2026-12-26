import { computed, effectScope, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'

import { useAnchoredViewportBounds } from './useAnchoredViewportBounds'
import { PHONE_LAYOUT_QUERY } from './usePhoneLayout'
import { placePopup, trackPopupPlacement } from '../helpers/popupPlacement'
import { isRendered } from '../helpers/rendered'
import { useTabContext } from '../tabs/TabContext'

/**
 * The options of a split button in FtSubscribeButton.css's look: a dropdown
 * anchored to its buttons, or a bottom sheet on phones.
 * @param {object} options
 * @param {import('vue').ShallowRef<HTMLElement | null>} options.control Closes the dropdown when the focus leaves it
 * @param {import('vue').ShallowRef<HTMLElement | null>} options.trigger What the dropdown is placed at
 * @param {import('vue').ShallowRef<HTMLElement | null>} options.dropdown
 * @param {string} options.anchor The trigger's CSS anchor name
 * @param {() => void} [options.onFirstOpen] Creates effects that only an open dropdown needs, as long lists have a button per row
 */
export function useOptionsDropdown({ control, trigger, dropdown, anchor, onFirstOpen }) {
  const isOpen = ref(false)
  // Whether the open options use the phone bottom sheet instead of the dropdown
  const isSheet = ref(false)
  const isSheetOpen = ref(false)
  // Content outside a fullscreen element is not rendered, so the dropdown must
  // open inside the fullscreen player when the button is part of its overlay.
  const teleportTarget = shallowRef(document.body)
  const style = ref({ left: '8px', top: '8px' })
  const isAnchoredLeftEdge = ref(false)
  const isPositioned = ref(false)
  const opensAbove = ref(false)
  const dropdownClass = computed(() => ({
    profileSheet: isSheet.value,
    profileDropdownAnchoredLeftEdge: isAnchoredLeftEdge.value,
    profileDropdownPositioned: isPositioned.value,
    profileDropdownOpensAbove: opensAbove.value
  }))
  const dropdownStyle = computed(() => isSheet.value ? null : style.value)

  /** @type {import('vue').EffectScope | null} */
  let trackingScope = null
  let openGeneration = 0
  let placementRequest = 0
  let stopTrackingPlacement = null

  function dismiss() {
    isOpen.value = false
  }

  function stopTracking() {
    openGeneration++
    placementRequest++
    // The teleport target only matches the fullscreen state the dropdown opened in.
    document.removeEventListener('fullscreenchange', dismiss)
    stopTrackingPlacement?.()
    stopTrackingPlacement = null
  }

  watch(isOpen, async (open) => {
    stopTracking()
    if (!open) return

    if (trackingScope === null) {
      trackingScope = effectScope()
      trackingScope.run(() => {
        useAnchoredViewportBounds(trigger, dropdown, computed(() => isOpen.value && !isSheet.value))
        onFirstOpen?.()
      })
    }
    if (isSheet.value) return
    const generation = openGeneration
    const isCurrent = () => generation === openGeneration && isOpen.value && dropdown.value && trigger.value
    await nextTick()
    if (!isCurrent()) return
    await position()
    await nextTick()
    if (!isCurrent()) return
    dropdown.value.focus({ preventScroll: true })
    stopTrackingPlacement = trackPopupPlacement(trigger.value, dropdown.value, position)
    document.addEventListener('fullscreenchange', dismiss)
  })

  // The dropdown renders outside the page, so it would stay open over the tab
  // switched to, whose page keeps the trigger without showing it. Closed
  // dropdowns don't follow the tab, as long lists have a button per row.
  const { isTabPresented } = useTabContext()
  watch(() => isOpen.value && isTabPresented?.value === false, (hidden) => {
    if (hidden) dismiss()
  })

  onBeforeUnmount(() => {
    stopTracking()
    trackingScope?.stop()
  })

  async function position() {
    if (!dropdown.value || !trigger.value) return
    // A hidden trigger, such as the Shorts overlay after leaving full window,
    // leaves nothing to anchor to.
    if (!isRendered(trigger.value)) {
      dismiss()
      return
    }
    // Measure the height the popover wants, not the limit from a previous placement.
    dropdown.value.style.maxBlockSize = ''
    const request = ++placementRequest
    const placement = await placePopup(trigger.value, dropdown.value, { placement: 'bottom-end', fitHeight: true, anchor })
    if (request !== placementRequest || !isOpen.value) return
    style.value = {
      ...placement.style,
      maxBlockSize: placement.maxHeight === null ? null : `${placement.maxHeight}px`
    }
    isAnchoredLeftEdge.value = getComputedStyle(trigger.value).direction === 'rtl'
    opensAbove.value = placement.side === 'top'
    isPositioned.value = true
  }

  function toggle() {
    if (isOpen.value) {
      close()
      return
    }
    isSheet.value = window.matchMedia(PHONE_LAYOUT_QUERY).matches
    isSheetOpen.value = true
    teleportTarget.value = control.value?.closest(':fullscreen') ?? document.body
    isPositioned.value = false
    isOpen.value = true
  }

  function close() {
    // The sheet closes with its animation and restores focus itself.
    if (isSheet.value) {
      isSheetOpen.value = false
      return
    }
    dismiss()
    nextTick(() => control.value?.querySelector('.profileDropdownToggle')?.focus({ preventScroll: true }))
  }

  /** @param {FocusEvent} event */
  function handleFocusOut(event) {
    if (isSheet.value) return
    const next = event.relatedTarget
    if (!(next instanceof Node && (control.value?.contains(next) || dropdown.value?.contains(next)))) dismiss()
  }

  return { isOpen, isSheet, isSheetOpen, teleportTarget, dropdownClass, dropdownStyle, toggle, close, handleFocusOut }
}
