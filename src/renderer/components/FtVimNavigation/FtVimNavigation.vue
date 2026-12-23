<template>
  <!-- A popover, so the hints show above open dialogs and sheets -->
  <div
    v-if="hints.length > 0"
    ref="hintLayer"
    class="linkHints"
    popover="manual"
    aria-hidden="true"
  >
    <span
      v-for="hint in matchingHints"
      :key="hint.label"
      class="linkHint"
      :style="{ transform: `translate(${hint.x}px, ${hint.y}px)` }"
    ><span class="typed">{{ typedHint }}</span>{{ hint.label.slice(typedHint.length) }}</span>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { isKeyboardShortcutEditable, KeyboardShortcuts } from '../../../constants'
import { DEFAULT_VIM_SCROLL_STEP, normalizeVimScrollStep } from '../../constants/vimScrollStep'
import store from '../../store/index'
import { isTextField } from '../../helpers/focusWithRemote'
import { getNavigationRoot, getStickScrollTarget } from '../../helpers/gamepadNavigation'
import { matchesKeyboardShortcut, matchKeyboardShortcutSequence } from '../../helpers/keyboardShortcuts'
import {
  activateLinkHint,
  collectLinkHintTargets,
  createLinkHintLabels,
  LINK_HINT_CHARACTERS,
} from '../../helpers/linkHints'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'
import { createScrollAnimation } from '../../helpers/scrollSpeed'

const props = defineProps({
  /** While another layer, such as the command palette, takes the keys */
  paused: {
    type: Boolean,
    default: false,
  },
  /** Whether there are tabs to open, close and switch */
  tabs: {
    type: Boolean,
    default: false,
  },
  /** Whether links can open in new tabs */
  newTabLinks: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits([
  'open-command-palette',
  'copy-current-url',
  'history',
  'new-tab',
  'close-tab',
  'restore-closed-tab',
  'next-tab',
  'previous-tab',
])

const MODIFIER_KEYS = new Set(['Alt', 'AltGraph', 'CapsLock', 'Control', 'Fn', 'Meta', 'Shift'])
// Pixels per second while a key that scrolls by the default step is held
const HELD_SCROLL_SPEED = 1000
// Like Vim's timeoutlen, after which a started key sequence is dropped
const SEQUENCE_TIMEOUT = 1000
// Controls that take letter keys themselves
const KEY_CONSUMER_SELECTOR = 'select, [role="combobox"], [role="menu"], [role="menubar"], [role="listbox"], [data-captures-keys]'

/**
 * @typedef {object} VimAction
 * @property {(event: KeyboardEvent) => void} run
 * @property {boolean} [scrolls] Whether it scrolls by a distance, which holding
 *   the key continues
 * @property {boolean} [pageOnly] Whether it acts on the page or its tab, which
 *   an open dialog, sheet or menu covers. Scrolling and hints work in those.
 * @property {() => boolean} [available]
 */

/** @type {Record<string, VimAction>} */
const ACTIONS = {
  SCROLL_DOWN: { run: event => scrollByDistance(1, getScrollStep, event), scrolls: true },
  SCROLL_UP: { run: event => scrollByDistance(-1, getScrollStep, event), scrolls: true },
  SCROLL_HALF_PAGE_DOWN: { run: event => scrollByDistance(1, getHalfPage, event), scrolls: true },
  SCROLL_HALF_PAGE_UP: { run: event => scrollByDistance(-1, getHalfPage, event), scrolls: true },
  SCROLL_TO_TOP: { run: () => scrollToEdge(false) },
  SCROLL_TO_BOTTOM: { run: () => scrollToEdge(true) },
  OPEN_LINK: { run: () => showHints(false) },
  OPEN_LINK_IN_NEW_TAB: { run: () => showHints(true), available: () => props.newTabLinks },
  HISTORY_BACKWARD: { run: () => emit('history', -1), pageOnly: true },
  HISTORY_FORWARD: { run: () => emit('history', 1), pageOnly: true },
  OPEN_COMMAND_PALETTE: { run: () => emit('open-command-palette'), pageOnly: true },
  COPY_CURRENT_URL: { run: () => emit('copy-current-url'), pageOnly: true },
  NEW_TAB: { run: () => emit('new-tab'), pageOnly: true, available: () => props.tabs },
  CLOSE_TAB: { run: () => emit('close-tab'), pageOnly: true, available: () => props.tabs },
  RESTORE_CLOSED_TAB: { run: () => emit('restore-closed-tab'), pageOnly: true, available: () => props.tabs },
  PREV_TAB: { run: () => emit('previous-tab'), pageOnly: true, available: () => props.tabs },
  NEXT_TAB: { run: () => emit('next-tab'), pageOnly: true, available: () => props.tabs },
}

/** @type {KeyboardEvent[]} */
let sequence = []
let sequenceTimeout = 0

/**
 * @param {KeyboardEvent} event
 */
function handleKeydown(event) {
  // Keys the app sends itself, such as the gamepad's play/pause, go to their
  // target.
  if (!event.isTrusted) return
  // Focus can move to a text field without a click, which would close them.
  if (hints.value.length > 0 && (event.isComposing || isTextField(document.activeElement))) {
    hideHints()
    return
  }
  if (hints.value.length > 0) {
    handleHintKeydown(event)
    return
  }
  // Shift and the other modifiers alone are part of the next key.
  if (MODIFIER_KEYS.has(event.key)) return
  if (props.paused || event.isComposing || !takesKeysFrom(event.target)) {
    resetSequence()
    stopScroll()
    return
  }
  // App shortcuts set while this navigation was off may use its keys, and
  // keep them. A started sequence tries to continue first.
  if (sequence.length === 0 && isAppShortcut(event)) {
    stopScroll()
    return
  }

  const events = [...sequence, event]
  /** @type {boolean | undefined} */
  let onPage
  let startsSequence = false
  for (const [code, action] of Object.entries(ACTIONS)) {
    const match = matchKeyboardShortcutSequence(events, KeyboardShortcuts.APP.VIM[code])
    if (match === null || action.available?.() === false ||
      (action.pageOnly && !(onPage ??= getNavigationRoot() === document))) {
      continue
    }
    if (match === 'complete') {
      consume(event)
      resetSequence()
      if (!action.scrolls) stopScroll()
      if (!event.repeat || action.scrolls) action.run(event)
      return
    }
    startsSequence ||= match === 'prefix'
  }

  if (startsSequence) {
    consume(event)
    sequence = events
    clearTimeout(sequenceTimeout)
    sequenceTimeout = window.setTimeout(resetSequence, SEQUENCE_TIMEOUT)
    return
  }

  // A key that doesn't continue the sequence may start another.
  if (sequence.length > 0) {
    resetSequence()
    handleKeydown(event)
    return
  }
  // The page or a focused control takes the key, which may open another page.
  stopScroll()
}

/**
 * @param {KeyboardEvent} event
 */
function isAppShortcut(event) {
  return Object.entries(KeyboardShortcuts.APP).some(([group, shortcuts]) => group !== 'VIM' &&
    Object.entries(shortcuts).some(([code, shortcut]) => (
      isKeyboardShortcutEditable(['APP', group, code], shortcut) && matchesKeyboardShortcut(event, shortcut)
    )))
}

function resetSequence() {
  sequence = []
  clearTimeout(sequenceTimeout)
}

/**
 * The window sees the keys first, so the keys don't reach the player or the
 * focused control as well.
 * @param {KeyboardEvent} event
 */
function consume(event) {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * Text fields, menus and lists keep their keys, and a focused player and full
 * screen or full window videos keep the player's shortcuts.
 * @param {EventTarget | null} target
 */
function takesKeysFrom(target) {
  if (document.fullscreenElement !== null || document.body.classList.contains('playerFullWindow')) return false
  const focused = document.activeElement
  if (focused instanceof Element && isTextField(focused)) return false
  if (!(target instanceof Element)) return true
  return !isTextField(target) && target.closest(`${KEY_CONSUMER_SELECTOR}, .ftVideoPlayer`) === null
}

// Scrolling

function isSmoothScrollingEnabled() {
  return !store.getters.getDisableSmoothScrolling && !isReducedMotionEnabled()
}

function getScrollStep() {
  return normalizeVimScrollStep(store.getters.getVimNavigationScrollStep)
}

/** @param {Element} scroller */
function getHalfPage(scroller) {
  return scroller.clientHeight / 2
}

/** @type {{ scroller: Element, animation: ReturnType<typeof createScrollAnimation> } | null} */
let pressScroll = null
/** @type {{ code: string, frame: number } | null} */
let heldScroll = null

/**
 * @param {1 | -1} direction
 * @param {(scroller: Element) => number} getDistance
 * @param {KeyboardEvent} event
 */
function scrollByDistance(direction, getDistance, event) {
  const scroller = getStickScrollTarget()
  if (scroller === null) return
  const distance = getDistance(scroller)
  if (!event.repeat) {
    stopHeldScroll()
    if (!isSmoothScrollingEnabled()) {
      scroller.scrollBy({ top: direction * distance, behavior: 'instant' })
      return
    }
    if (pressScroll?.scroller !== scroller) {
      pressScroll?.animation.stop()
      pressScroll = { scroller, animation: createScrollAnimation(scroller) }
    }
    // Quick presses add up, while each native smooth scroll would drop the
    // rest of the one before. They stop at the ends of the page, so a press in
    // the other direction scrolls its whole distance from there.
    const { animation } = pressScroll
    const { scrollTop } = scroller
    const maximum = scroller.scrollHeight - scroller.clientHeight
    /** @param {number} top */
    const withinRange = top => Math.min(Math.max(top, 0), maximum)
    const destination = withinRange(withinRange(scrollTop + animation.remaining('y')) + direction * distance)
    animation.setRemaining('y', destination - scrollTop)
    return
  }

  // Key repeats come too far apart for a smooth scroll, so a held key scrolls
  // on every frame until it is released.
  if (heldScroll?.code === event.code) return
  stopScroll()
  // Like in Vimium, the speed grows much slower than the distance, so the page
  // stays readable.
  const speed = HELD_SCROLL_SPEED * Math.cbrt(distance / DEFAULT_VIM_SCROLL_STEP)
  let previousTime = performance.now()
  /** @param {number} time */
  const scrollFrame = (time) => {
    // Frames after a stall would jump.
    const elapsed = Math.min(time - previousTime, 50)
    previousTime = time
    scroller.scrollBy({ top: direction * speed * elapsed / 1000, behavior: 'instant' })
    if (heldScroll !== null) heldScroll.frame = requestAnimationFrame(scrollFrame)
  }
  heldScroll = { code: event.code, frame: requestAnimationFrame(scrollFrame) }
}

function stopHeldScroll() {
  if (heldScroll === null) return
  cancelAnimationFrame(heldScroll.frame)
  heldScroll = null
}

function stopScroll() {
  stopHeldScroll()
  pressScroll?.animation.stop()
}

/**
 * @param {boolean} bottom
 */
function scrollToEdge(bottom) {
  const scroller = getStickScrollTarget()
  scroller?.scrollTo({ top: bottom ? scroller.scrollHeight : 0, behavior: isSmoothScrollingEnabled() ? 'smooth' : 'instant' })
}

// Link hints

/** @type {import('vue').ShallowRef<{ label: string, element: HTMLElement, x: number, y: number }[]>} */
const hints = shallowRef([])
const typedHint = ref('')
const hintLayer = useTemplateRef('hintLayer')
let hintsOpenNewTabs = false

const matchingHints = computed(() => hints.value.filter(hint => hint.label.startsWith(typedHint.value)))

/**
 * @param {boolean} inNewTab
 */
function showHints(inNewTab) {
  const targets = collectLinkHintTargets(getNavigationRoot())
  if (targets.length === 0) return
  const labels = createLinkHintLabels(targets.length)
  hintsOpenNewTabs = inNewTab
  typedHint.value = ''
  hints.value = targets.map((target, index) => ({ ...target, label: labels[index] }))
  // Hints keep their place in the window, so anything that moves the page puts them away.
  window.addEventListener('scroll', handleHintScroll, { capture: true, passive: true })
  window.addEventListener('resize', hideHints, { passive: true })
  window.addEventListener('pointerdown', hideHints, { capture: true, passive: true })
  window.addEventListener('blur', hideHints)
  nextTick(() => hintLayer.value?.showPopover())
}

function hideHints() {
  if (hints.value.length === 0) return
  hints.value = []
  typedHint.value = ''
  window.removeEventListener('scroll', handleHintScroll, { capture: true })
  window.removeEventListener('resize', hideHints)
  window.removeEventListener('pointerdown', hideHints, { capture: true })
  window.removeEventListener('blur', hideHints)
}

/**
 * A nested list that scrolls, such as a live chat that follows new messages,
 * only takes the hints of its own controls away.
 * @param {Event} event
 */
function handleHintScroll(event) {
  const scroller = event.target
  if (!(scroller instanceof Element) || scroller === document.scrollingElement) {
    hideHints()
    return
  }
  const remaining = hints.value.filter(hint => !scroller.contains(hint.element))
  if (remaining.length === hints.value.length) return
  if (remaining.length === 0) {
    hideHints()
  } else {
    hints.value = remaining
  }
}

/**
 * @param {KeyboardEvent} event
 */
function handleHintKeydown(event) {
  if (MODIFIER_KEYS.has(event.key)) return
  consume(event)
  if (event.repeat) return

  if (event.key === 'Backspace') {
    typedHint.value = typedHint.value.slice(0, -1)
    return
  }

  const character = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
    ? event.key.toLowerCase()
    : ''
  if (character === '' || !LINK_HINT_CHARACTERS.includes(character)) {
    hideHints()
    return
  }

  const typed = typedHint.value + character
  const matches = hints.value.filter(hint => hint.label.startsWith(typed))
  if (matches.length === 0) return
  if (matches.length === 1 && matches[0].label === typed) {
    const { element } = matches[0]
    hideHints()
    activateLinkHint(element, hintsOpenNewTabs)
    return
  }
  typedHint.value = typed
}

function handlePointerdown() {
  resetSequence()
  stopScroll()
}

watch(() => props.paused, (paused) => {
  if (!paused) return
  resetSequence()
  stopScroll()
  hideHints()
})

window.addEventListener('keydown', handleKeydown, { capture: true })
window.addEventListener('keyup', stopHeldScroll, { capture: true, passive: true })
// A click can move the focus to a control that takes the keys, or open a dialog.
window.addEventListener('focusin', stopScroll, { capture: true, passive: true })
window.addEventListener('blur', stopScroll)
// A click can switch the tab or page that a started sequence or scroll would act on.
window.addEventListener('pointerdown', handlePointerdown, { capture: true, passive: true })

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, { capture: true })
  window.removeEventListener('keyup', stopHeldScroll, { capture: true })
  window.removeEventListener('focusin', stopScroll, { capture: true })
  window.removeEventListener('blur', stopScroll)
  window.removeEventListener('pointerdown', handlePointerdown, { capture: true })
  resetSequence()
  stopScroll()
  hideHints()
})
</script>

<style scoped src="./FtVimNavigation.css" />
