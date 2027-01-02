<template>
  <div
    v-if="findbarVisible"
    class="findbar"
    role="search"
    @keydown="handleKeydown"
  >
    <FtIcon
      :icon="['fas', 'magnifying-glass']"
      class="findbarIcon"
    />
    <input
      ref="findbarInputRef"
      v-model="findbarQuery"
      class="findbarInput"
      type="search"
      :placeholder="t('Find in page')"
      :aria-label="t('Find in page')"
      @input="findInPage"
      @keydown.enter.prevent="findInPage($event.shiftKey)"
      @keydown.esc.prevent="closeFindbar"
    >
    <span
      class="findbarStatus"
      aria-live="polite"
    >
      {{ findbarStatus }}
    </span>
    <button
      type="button"
      class="findbarButton"
      :aria-label="t('Previous match')"
      :title="t('Previous match')"
      @click="findInPage(true)"
    >
      <FtIcon
        :icon="['fas', 'angle-up']"
      />
    </button>
    <button
      type="button"
      class="findbarButton"
      :aria-label="t('Next match')"
      :title="t('Next match')"
      @click="findInPage(false)"
    >
      <FtIcon
        :icon="['fas', 'angle-down']"
      />
    </button>
    <button
      type="button"
      class="findbarButton"
      :aria-label="t('Close find bar')"
      :title="t('Close')"
      @click="closeFindbar"
    >
      <FtIcon
        :icon="['fas', 'xmark']"
      />
    </button>
  </div>
</template>

<script setup>
/**
 * The in-page find bar. App.vue routes the find shortcuts here through the
 * exposed methods; each desktop tab keeps its own query.
 */
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../../store/index'
import { KeyboardShortcuts } from '../../../constants'
import { matchesKeyboardShortcut } from '../../helpers/keyboardShortcuts'
import { isRendered } from '../../helpers/rendered'
import { findTextMatches } from '../../helpers/textSearch'
import { tabRuntimeRegistry } from '../../tabs/TabRuntimeRegistry'

const { t } = useI18n()

const findbarVisible = ref(false)
const findbarQuery = ref('')
const findbarMatchIndex = ref(0)
const findbarMatchCount = ref(0)
const findbarInputRef = useTemplateRef('findbarInputRef')
let findbarMatches = []
const findbarStateByTabId = new Map()

const presentedTabId = computed(() => store.getters.getPresentedTabId)
const findbarStatus = computed(() => {
  if (findbarQuery.value.trim().length === 0) {
    return ''
  }

  if (findbarMatchCount.value === 0) {
    return t('No matches')
  }

  return `${findbarMatchIndex.value}/${findbarMatchCount.value}`
})

watch(presentedTabId, async (tabId, previousTabId) => {
  if (!process.env.IS_ELECTRON || tabId === previousTabId) {
    return
  }

  if (previousTabId) {
    if (findbarVisible.value || findbarQuery.value !== '') {
      findbarStateByTabId.set(previousTabId, {
        visible: findbarVisible.value,
        query: findbarQuery.value,
        matchIndex: Math.max(0, findbarMatchIndex.value - 1)
      })
    } else {
      findbarStateByTabId.delete(previousTabId)
    }
  }
  // Closed tabs never show their find bar again.
  const openTabIds = new Set(store.getters.getTabs.map(tab => tab.id))
  for (const id of findbarStateByTabId.keys()) {
    if (!openTabIds.has(id)) findbarStateByTabId.delete(id)
  }

  clearFindbarHighlights()
  const state = findbarStateByTabId.get(tabId) ?? {
    visible: false,
    query: '',
    matchIndex: 0
  }
  findbarVisible.value = state.visible
  findbarQuery.value = state.query
  findbarMatchIndex.value = 0
  findbarMatchCount.value = 0

  if (state.visible && state.query.trim().length > 0) {
    await nextTick()
    highlightFindbarMatches(state.query.trim())
    selectFindbarMatch(state.matchIndex)
  }
})

/**
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
function handleFindbarNavigationShortcut(event) {
  const shortcuts = KeyboardShortcuts.APP.GENERAL
  const isNextShortcut = [
    shortcuts.FIND_NEXT,
    shortcuts.FIND_NEXT_ALT,
  ].some(shortcut => matchesKeyboardShortcut(event, shortcut))
  const isPreviousShortcut = [
    shortcuts.FIND_PREVIOUS,
    shortcuts.FIND_PREVIOUS_ALT,
  ].some(shortcut => matchesKeyboardShortcut(event, shortcut))

  if (!isNextShortcut && !isPreviousShortcut) {
    return false
  }

  event.preventDefault()
  findInPage(isPreviousShortcut)
  return true
}

/**
 * Keeps keys from the page's shortcuts, except Escape and a remote's Back,
 * with which App.vue closes the bar from its buttons too, and a remote's arrow
 * keys, which move the focus out of it.
 * @param {KeyboardEvent} event
 */
function handleKeydown(event) {
  handleFindbarNavigationShortcut(event)
  const leavesBar = ['Escape', 'Backspace', 'BrowserBack'].includes(event.key) ||
    (store.getters.getTelevision && event.key.startsWith('Arrow'))
  if (event.defaultPrevented || !leavesBar) event.stopPropagation()
}

function openFindbar() {
  findbarVisible.value = true

  const selection = window.getSelection()?.toString().trim()
  if (selection) {
    findbarQuery.value = selection
  }

  nextTick(() => {
    findbarInputRef.value?.focus()
    findbarInputRef.value?.select()
    findInPage()
  })
}

function closeFindbar() {
  findbarVisible.value = false
  findbarMatchIndex.value = 0
  findbarMatchCount.value = 0
  clearFindbarHighlights()
}

/**
 * @param {boolean | Event} [backwards]
 */
function findInPage(backwards = null) {
  const query = findbarQuery.value.trim()
  if (query.length === 0) {
    findbarMatchIndex.value = 0
    findbarMatchCount.value = 0
    clearFindbarHighlights()
    return
  }

  const input = findbarInputRef.value
  const selectionStart = input?.selectionStart ?? query.length
  const selectionEnd = input?.selectionEnd ?? query.length
  const isNavigation = typeof backwards === 'boolean'
  const direction = backwards === true ? -1 : 1

  if (!isNavigation || findbarMatches.length === 0) {
    highlightFindbarMatches(query)
  } else {
    selectFindbarMatch(findbarMatchIndex.value - 1 + direction)
  }

  requestAnimationFrame(() => {
    input?.focus()
    input?.setSelectionRange(selectionStart, selectionEnd)
  })
}

const UNSEARCHABLE = '.findbar, [aria-hidden="true"], datalist, input, option, optgroup, script, select, style, template, textarea'

/**
 * @param {string} query
 */
function highlightFindbarMatches(query) {
  clearFindbarHighlights()

  const walker = document.createTreeWalker(
    tabRuntimeRegistry.getRoot(presentedTabId.value) ?? document.body,
    NodeFilter.SHOW_TEXT,
    ({ parentElement }) => parentElement.closest(UNSEARCHABLE) || !isRendered(parentElement, { visibilityProperty: true })
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT
  )
  while (walker.nextNode()) {
    const node = walker.currentNode
    for (const [start, end] of findTextMatches(node.textContent, query)) {
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, end)
      findbarMatches.push(range)
    }
  }

  findbarMatchCount.value = findbarMatches.length
  window.CSS.highlights.set('findbarmatch', new window.Highlight(...findbarMatches))
  selectFindbarMatch(0)
}

function clearFindbarHighlights() {
  window.CSS.highlights.delete('findbarmatch')
  window.CSS.highlights.delete('findbarmatchcurrent')
  findbarMatches = []
}

/**
 * @param {number} index
 */
function selectFindbarMatch(index) {
  const matches = findbarMatches
  if (matches.length === 0) {
    findbarMatchIndex.value = 0
    return
  }

  const nextIndex = (index + matches.length) % matches.length
  const currentMatch = matches[nextIndex]
  const currentHighlight = new window.Highlight(currentMatch)
  currentHighlight.priority = 1

  window.CSS.highlights.set('findbarmatchcurrent', currentHighlight)
  scrollFindbarMatchIntoView(currentMatch)

  findbarMatchIndex.value = nextIndex + 1
}

/**
 * @param {Range} match
 */
function scrollFindbarMatchIntoView(match) {
  const rect = match.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) {
    return
  }

  const targetBlockCenter = rect.top + rect.height / 2
  const viewportBlockCenter = window.innerHeight / 2
  window.scrollBy({
    top: targetBlockCenter - viewportBlockCenter,
    behavior: 'smooth'
  })
}

defineExpose({
  visible: findbarVisible,
  open: openFindbar,
  close: closeFindbar,
  findInPage,
  handleNavigationShortcut: handleFindbarNavigationShortcut
})
</script>

<style scoped src="./FtFindBar.css" />
