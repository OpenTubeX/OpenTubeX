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
// Vimium's step for a single press
const SCROLL_STEP = 60
// Pixels per second while a scroll key is held
const HELD_SCROLL_SPEED = 1000
// Like Vim's timeoutlen, after which a started key sequence is dropped
const SEQUENCE_TIMEOUT = 1000
// Controls that take letter keys themselves
const KEY_CONSUMER_SELECTOR = 'select, [role="combobox"], [role="menu"], [role="menubar"], [role="listbox"], [data-captures-keys]'

/**
 * @typedef {object} VimAction
 * @property {(event: KeyboardEvent) => void} run
 * @property {boolean} [repeats] Whether holding the key repeats the action
 * @property {boolean} [pageOnly] Whether it acts on the page or its tab, which
 *   an open dialog, sheet or menu covers. Scrolling and hints work in those.
 * @property {() => boolean} [available]
 */

/** @type {Record<string, VimAction>} */
const ACTIONS = {
  SCROLL_DOWN: { run: event => scrollByStep(1, event), repeats: true },
  SCROLL_UP: { run: event => scrollByStep(-1, event), repeats: true },
  SCROLL_HALF_PAGE_DOWN: { run: () => scrollByHalfPage(1), repeats: true },
  SCROLL_HALF_PAGE_UP: { run: () => scrollByHalfPage(-1), repeats: true },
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
  if (hints.value.length > 0) {
    handleHintKeydown(event)
    return
  }
  // Shift and the other modifiers alone are part of the next key.
  if (MODIFIER_KEYS.has(event.key)) return
  if (props.paused || event.isComposing || !takesKeysFrom(event.target)) {
    resetSequence()
    stopHeldScroll()
    return
  }
  // App shortcuts set while this navigation was off may use its keys. They
  // get the key first, and it comes back here if nothing takes it. Electron's
  // menu takes the shortcuts that the page leaves alone, so they keep the key.
  if (sequence.length === 0 && isAppShortcut(event)) {
    if (process.env.IS_ELECTRON) stopHeldScroll()
    else unhandledAppShortcut = event
    return
  }
  handleVimKey(event)
}

/** @type {KeyboardEvent | null} */
let unhandledAppShortcut = null
// The held key whose first press an app shortcut took, which keeps its repeats
let appHeldKey = ''

/**
 * @param {KeyboardEvent} event
 */
function handleUnhandledKeydown(event) {
  if (event !== unhandledAppShortcut) return
  unhandledAppShortcut = null
  if (!event.repeat) appHeldKey = event.defaultPrevented ? event.code : ''
  if (event.defaultPrevented || (event.repeat && appHeldKey === event.code)) {
    stopHeldScroll()
    return
  }
  handleVimKey(event)
}

/**
 * @param {KeyboardEvent} event
 */
function handleVimKey(event) {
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
      if (!event.repeat || action.repeats) action.run(event)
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
  }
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

function getScrollBehavior() {
  return store.getters.getDisableSmoothScrolling || isReducedMotionEnabled() ? 'instant' : 'smooth'
}

/** @type {{ code: string, frame: number } | null} */
let heldScroll = null

/**
 * @param {1 | -1} direction
 * @param {KeyboardEvent} event
 */
function scrollByStep(direction, event) {
  const scroller = getStickScrollTarget()
  if (scroller === null) return
  if (!event.repeat) {
    scroller.scrollBy({ top: direction * SCROLL_STEP, behavior: getScrollBehavior() })
    return
  }

  // Key repeats come too far apart for a smooth scroll, so a held key scrolls
  // on every frame until it is released.
  if (heldScroll?.code === event.code) return
  stopHeldScroll()
  let previousTime = performance.now()
  /** @param {number} time */
  const scrollFrame = (time) => {
    // Frames after a stall would jump.
    const elapsed = Math.min(time - previousTime, 50)
    previousTime = time
    scroller.scrollBy({ top: direction * HELD_SCROLL_SPEED * elapsed / 1000, behavior: 'instant' })
    if (heldScroll !== null) heldScroll.frame = requestAnimationFrame(scrollFrame)
  }
  heldScroll = { code: event.code, frame: requestAnimationFrame(scrollFrame) }
}

function stopHeldScroll() {
  if (heldScroll === null) return
  cancelAnimationFrame(heldScroll.frame)
  heldScroll = null
}

/**
 * @param {1 | -1} direction
 */
function scrollByHalfPage(direction) {
  const scroller = getStickScrollTarget()
  scroller?.scrollBy({ top: direction * scroller.clientHeight / 2, behavior: getScrollBehavior() })
}

/**
 * @param {boolean} bottom
 */
function scrollToEdge(bottom) {
  const scroller = getStickScrollTarget()
  scroller?.scrollTo({ top: bottom ? scroller.scrollHeight : 0, behavior: getScrollBehavior() })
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

watch(() => props.paused, (paused) => {
  if (!paused) return
  resetSequence()
  stopHeldScroll()
  hideHints()
})

window.addEventListener('keydown', handleKeydown, { capture: true })
window.addEventListener('keydown', handleUnhandledKeydown)
window.addEventListener('keyup', stopHeldScroll, { capture: true, passive: true })
// A click can move the focus to a control that takes the keys, or open a dialog.
window.addEventListener('focusin', stopHeldScroll, { capture: true, passive: true })
window.addEventListener('blur', stopHeldScroll)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, { capture: true })
  window.removeEventListener('keydown', handleUnhandledKeydown)
  window.removeEventListener('keyup', stopHeldScroll, { capture: true })
  window.removeEventListener('focusin', stopHeldScroll, { capture: true })
  window.removeEventListener('blur', stopHeldScroll)
  resetSequence()
  stopHeldScroll()
  hideHints()
})
</script>

<style scoped src="./FtVimNavigation.css" />
