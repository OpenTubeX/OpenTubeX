<template>
  <!-- Like Twitch's tooltip, it opens beside its trigger on hover, and stays open after a click or tap -->
  <Teleport :to="layer">
    <div
      :id="id"
      ref="popover"
      class="streamTogetherPopover"
      popover="manual"
      role="dialog"
      :aria-labelledby="`${id}-title`"
      data-tab-preview-overlay
      :data-placement="placement"
      @pointerenter="handlePopoverPointerEnter"
      @pointerleave="handlePointerLeave"
      @focusout="handleFocusOut"
    >
      <template v-if="rendered">
        <p
          :id="`${id}-title`"
          class="streamTogetherTitle"
        >
          {{ t('Video.Stream Together.Title') }}
        </p>
        <p
          v-if="summary"
          class="streamTogetherSummary"
        >
          <FtIcon
            :icon="['fas', 'users']"
            aria-hidden="true"
          />
          {{ summary }}
        </p>
        <!-- Only the channels scroll in short windows, below the title -->
        <ul
          v-overlay-scrollbars
          class="streamTogetherChannels"
        >
          <li
            v-for="channel in channels"
            :key="channel.id"
          >
            <component
              :is="enableChannelLinks ? 'RouterLink' : 'div'"
              :to="getPlatformChannelRoute(platform, channel.id)"
              class="streamTogetherChannel"
              :class="{ streamTogetherChannelLink: enableChannelLinks }"
              :data-tab-title="channel.name"
              @click="close"
            >
              <FtRetryImage
                :fallback-icon="['fas', 'circle-user']"
                :src="channel.thumbnail"
                class="streamTogetherAvatar"
                alt=""
              />
              <bdi class="streamTogetherName">{{ channel.name }}</bdi>
              <span
                v-if="channel.subtitle"
                class="streamTogetherChannelViewers"
              >{{ channel.subtitle }}</span>
            </component>
          </li>
        </ul>
      </template>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtRetryImage from '../FtRetryImage.vue'

import store from '../../store'
import { getFullscreenLayer, onFullscreenLayerChange } from '../../helpers/fullscreenLayer'
import { freezeFollowingPosition, getFollowingPosition } from '../../helpers/anchoredPosition'
import { placePopup, trackPopupPlacement } from '../../helpers/popupPlacement'
import { useTabContext } from '../../tabs/TabContext'
import { getPlatformChannelRoute } from '../../../platforms/routes'

// Short, like Twitch's, but long enough that moving the pointer across a feed opens nothing
const SHOW_DELAY_MS = 250
// Lets the pointer move from the trigger into the popover
const HIDE_DELAY_MS = 200
const GAP_PX = 6

const props = defineProps({
  /** The button that opens the popover, on hover or when pressed */
  target: {
    type: Object,
    default: null
  },
  /**
   * The channels that stream together, the stream's own channel first
   * @type {import('vue').PropType<import('../../helpers/streamTogether').StreamTogetherRow[]>}
   */
  channels: {
    type: Array,
    required: true
  },
  platform: {
    type: String,
    required: true
  },
  /** The viewers of all of them */
  summary: {
    type: String,
    default: ''
  }
})

const { t } = useI18n()
const id = useId()
const anchor = `--stream-together-${id}`
const popover = useTemplateRef('popover')
const layer = shallowRef(document.body)
// The list renders once it first opens, so cards that are never hovered add nothing
const rendered = ref(false)
const placement = ref('below')
const { isTabPresented } = useTabContext()
const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

let isOpen = false
// Opened with a click or tap, so it stays open when the pointer leaves
let pinned = false
let timer = 0
let placeRequest = 0
/** @type {(() => void) | null} */
let stopTracking = null
/** @type {(() => void) | null} */
let removeFullscreenListener = null

function clearTimer() {
  window.clearTimeout(timer)
  timer = 0
}

/**
 * @param {{ pin?: boolean, focus?: boolean }} [options]
 */
async function open({ pin = false, focus = false } = {}) {
  clearTimer()
  pinned ||= pin
  if (!isOpen) {
    isOpen = true
    props.target?.setAttribute('aria-expanded', 'true')
    document.addEventListener('pointerdown', handleOutsidePointerDown, true)
    document.addEventListener('keydown', handleKeydown, true)
    window.addEventListener('blur', handleWindowBlur)
    // The layer it was teleported to no longer shows
    removeFullscreenListener = onFullscreenLayerChange(close)
    layer.value = getFullscreenLayer() ?? document.body
    rendered.value = true
    await nextTick()
    const element = popover.value
    if (!isOpen || !element || !props.target?.isConnected) return
    element.showPopover()
    await position()
    if (!isOpen) return
    stopTracking = trackPopupPlacement(props.target, element, position, { ancestorScroll: true })
  }
  if (focus) {
    await nextTick()
    if (isOpen) popover.value?.querySelector('a, [tabindex]')?.focus()
  }
}

function close() {
  clearTimer()
  if (!isOpen) return
  isOpen = false
  pinned = false
  placeRequest++
  props.target?.setAttribute('aria-expanded', 'false')
  document.removeEventListener('pointerdown', handleOutsidePointerDown, true)
  document.removeEventListener('keydown', handleKeydown, true)
  window.removeEventListener('blur', handleWindowBlur)
  removeFullscreenListener?.()
  removeFullscreenListener = null
  stopTracking?.()
  stopTracking = null
  if (popover.value) freezeFollowingPosition(popover.value)
  props.target?.style.removeProperty('anchor-name')
  try {
    popover.value?.hidePopover()
  } catch {
    // It never opened, as the trigger left the page first
  }
}

/** Below its trigger, or above it where there is no room */
async function position() {
  const element = popover.value
  const target = props.target
  if (!element || !target) return
  const request = ++placeRequest
  const rtl = getComputedStyle(target).direction === 'rtl'
  // Measured at its full height, which the window may cut short
  element.style.maxBlockSize = ''
  const result = await placePopup(target, element, {
    placement: 'bottom-start',
    fallbackPlacements: ['top-start'],
    gap: GAP_PX,
    fitHeight: true,
    rtl
  })
  if (request !== placeRequest || !isOpen) return
  placement.value = result.side === 'top' ? 'above' : 'below'
  Object.assign(element.style, getFollowingPosition(element, target, anchor, result, GAP_PX))
  element.style.maxBlockSize = result.maxHeight === null ? '' : `${result.maxHeight}px`
}

/** @param {PointerEvent} event */
function handlePointerEnter(event) {
  // Touch has no hover, and the tap that follows opens it
  if (event.pointerType === 'touch') return
  clearTimer()
  if (!isOpen) timer = window.setTimeout(open, SHOW_DELAY_MS)
}

/** @param {PointerEvent} event */
function handlePointerLeave(event) {
  if (event.pointerType === 'touch' || pinned) return
  clearTimer()
  if (isOpen) timer = window.setTimeout(close, HIDE_DELAY_MS)
}

function handlePopoverPointerEnter() {
  if (!pinned) clearTimer()
}

/** @param {MouseEvent} event */
function handleClick(event) {
  if (isOpen && pinned) {
    close()
    return
  }
  // Keyboards press buttons without a pointer, and move into the list
  open({ pin: true, focus: event.detail === 0 })
}

/** @param {PointerEvent} event */
function handleOutsidePointerDown(event) {
  const node = /** @type {Node} */ (event.target)
  if (!props.target?.contains(node) && !popover.value?.contains(node)) close()
}

/** @param {KeyboardEvent} event */
function handleKeydown(event) {
  if (event.key !== 'Escape') return
  const focused = popover.value?.contains(document.activeElement)
  // Only the popover closes, not the dialog or player behind it
  event.stopPropagation()
  close()
  if (focused) props.target?.focus()
}

function handleWindowBlur() {
  if (!pinned) close()
}

/** @param {FocusEvent} event */
function handleFocusOut(event) {
  const next = /** @type {Node | null} */ (event.relatedTarget)
  if (next && !popover.value?.contains(next) && !props.target?.contains(next)) close()
}

/** @param {Element | null} target */
function bind(target) {
  if (!(target instanceof Element)) return
  target.setAttribute('aria-haspopup', 'dialog')
  target.setAttribute('aria-expanded', 'false')
  target.setAttribute('aria-controls', id)
  target.addEventListener('pointerenter', handlePointerEnter)
  target.addEventListener('pointerleave', handlePointerLeave)
  target.addEventListener('click', handleClick)
}

/** @param {Element | null} target */
function unbind(target) {
  if (!(target instanceof Element)) return
  target.removeEventListener('pointerenter', handlePointerEnter)
  target.removeEventListener('pointerleave', handlePointerLeave)
  target.removeEventListener('click', handleClick)
  target.style.removeProperty('anchor-name')
}

watch(() => props.target, (target, previous) => {
  if (previous) {
    close()
    unbind(previous)
  }
  bind(target)
}, { immediate: true })

// Hidden tabs and kept-alive pages leave nothing above the page that shows instead
watch(() => isTabPresented?.value, presented => { if (presented === false) close() })
onDeactivated(close)

onBeforeUnmount(() => {
  close()
  unbind(props.target)
})
</script>

<style scoped src="./FtStreamTogetherPopover.css" />
