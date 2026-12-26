<template>
  <div
    v-if="tabSwitcherVisible"
    class="tabSwitcherOverlay"
    data-tab-preview-overlay
    data-tab-preview-preserve-visibility
    @mousedown.prevent
    @wheel.prevent="handleTabSwitcherWheel"
  >
    <div
      ref="tabSwitcherRef"
      v-overlay-scrollbars
      class="tabSwitcher"
      :class="{
        pointerActive: tabSwitcherPointerActive,
        noPreviews: !showTabPreviews
      }"
      role="listbox"
      :aria-label="t('KeyboardShortcutPrompt.Tab Switcher')"
      :aria-activedescendant="tabSwitcherSelectedTabId"
      @pointermove="tabSwitcherPointerActive = true"
      @pointerleave="clearTabSwitcherSelection"
    >
      <button
        v-for="(tab, index) in tabSwitcherTabs"
        :id="`tab-switcher-option-${tab.id}`"
        :key="tab.id"
        type="button"
        class="tabSwitcherItem"
        :class="{ selected: index === tabSwitcherSelectedIndex }"
        :style="{ '--tab-switcher-accent-color': getTabAccentColor(tab.color) || undefined }"
        role="option"
        :aria-selected="index === tabSwitcherSelectedIndex"
        @pointermove="tabSwitcherSelectedIndex = index"
        @focus="tabSwitcherSelectedIndex = index"
        @click="commitTabSwitcherSelection(index)"
      >
        <span
          v-if="showTabPreviews"
          class="tabSwitcherPreview"
        >
          <FtRetryImage
            v-if="getUsableTabSwitcherPreviewUrl(tab)"
            :src="tabSwitcherPreviewUrls[tab.id]"
            alt=""
            :class="{ tabPageCapture: isPageCapture(tabSwitcherPreviewUrls[tab.id]) }"
            loading="lazy"
            decoding="async"
            draggable="false"
            @error="handleTabSwitcherPreviewError(tab)"
          />
          <FtRetryImage
            v-else-if="!tabSwitcherPreviewPending[tab.id] && getUsableTabSwitcherAvatarUrl(tab)"
            :fallback-icon="getTabPageIcon(tab) || ['fas', 'display']"
            :src="getUsableTabSwitcherAvatarUrl(tab)"
            :subject="getTabAvatarSubject(tab)"
            alt=""
            class="tabSwitcherPreviewAvatar"
            loading="lazy"
            decoding="async"
            draggable="false"
            @error="handleTabSwitcherAvatarError(tab)"
          />
          <span
            v-else-if="!tabSwitcherPreviewPending[tab.id]"
            class="tabSwitcherPreviewFallback"
            aria-hidden="true"
          >
            <FtIcon
              :icon="getTabPageIcon(tab) || ['fas', 'display']"
              class="tabSwitcherFallbackIcon"
            />
          </span>
        </span>
        <span class="tabSwitcherTitle">
          <TabIcon
            v-if="showTabIcons"
            :tab="tab"
            :fallback-icon="null"
            lazy
          />
          <span class="tabSwitcherTitleText">
            {{ tab.title }}
          </span>
        </span>
      </button>
    </div>
  </div>
</template>

<script setup>
/**
 * The desktop Ctrl+Tab switcher. App.vue routes the keyboard shortcuts, the
 * Control key release and window blur here through the exposed methods.
 */
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtRetryImage from '../FtRetryImage.vue'
import TabIcon from './TabIcon.vue'
import store from '../../store/index'
import { getTabAccentColor } from '../../constants/tabColors'
import { getTabAvatarSubject, getTabAvatarUrl, getTabPageIcon, getTabVideoThumbnailUrl, isPageCapture } from '../../tabs/tabPreview'
import { tabPreviewFilter } from '../../tabs/tabPreviewFilter'

const { t } = useI18n()

const tabSwitcherVisible = ref(false)
const tabSwitcherSelectedIndex = ref(-1)
const tabSwitcherPreviewUrls = ref({})
const tabSwitcherPreviewPending = ref({})
const tabSwitcherFailedAvatarUrls = ref({})
const tabSwitcherFailedPreviewUrls = ref({})
const tabSwitcherPointerActive = ref(false)
const tabSwitcherRef = useTemplateRef('tabSwitcherRef')

const tabSwitcherTabs = computed(() => store.getters.getTabs)
const showTabIcons = computed(() => store.getters.getShowTabIcons)
const showTabPreviews = computed(() => store.getters.getShowTabPreviews)
const tabSwitcherSelectedTabId = computed(() => {
  const tab = tabSwitcherTabs.value[tabSwitcherSelectedIndex.value]
  return tab ? `tab-switcher-option-${tab.id}` : undefined
})

let tabSwitcherPreviewRequestId = 0
let tabSwitcherOpenTimer = null
let tabSwitcherScrollPending = false
const TAB_SWITCHER_HOLD_DELAY_MS = 150

/**
 * @param {KeyboardEvent} event
 */
function handleKeyboardShortcutKeyup(event) {
  if (!isTabSwitcherActive()) {
    return
  }

  if (event.key === 'Control' || !event.ctrlKey) {
    event.preventDefault()
    commitTabSwitcherSelection()
  }
}

/**
 * @param {number} direction
 */
function cycleTabSwitcher(direction) {
  const tabs = tabSwitcherTabs.value
  if (tabs.length <= 1) {
    return
  }

  if (!isTabSwitcherActive()) {
    const activeIndex = Math.max(0, tabs.findIndex(tab => tab.id === store.getters.getActiveTabId))
    tabSwitcherSelectedIndex.value = wrapTabSwitcherIndex(activeIndex + direction, tabs.length)
    // A quick release commits the selection without mounting the menu,
    // measuring its scrollbar, or requesting/decoding previews.
    tabSwitcherOpenTimer = setTimeout(() => {
      tabSwitcherOpenTimer = null
      if (showTabPreviews.value) {
        window.ftElectron.tabs.setPreviewCapturePaused(true)
      }
      tabSwitcherVisible.value = true
      scrollTabSwitcherSelectionIntoView()
      loadTabSwitcherPreviews()
    }, TAB_SWITCHER_HOLD_DELAY_MS)
    return
  }

  tabSwitcherSelectedIndex.value = wrapTabSwitcherIndex(
    tabSwitcherSelectedIndex.value + direction,
    tabs.length
  )
  scrollTabSwitcherSelectionIntoView()
}

function wrapTabSwitcherIndex(index, length) {
  return (index + length) % length
}

function isTabSwitcherActive() {
  return tabSwitcherOpenTimer != null || tabSwitcherVisible.value
}

function loadTabSwitcherPreviews() {
  if (!showTabPreviews.value) return

  const requestId = ++tabSwitcherPreviewRequestId
  const tabIds = tabSwitcherTabs.value.map(tab => tab.id)
  tabSwitcherPreviewPending.value = Object.fromEntries(tabIds.map(tabId => [tabId, true]))

  window.ftElectron.tabs.getCachedPreviews(tabIds).then((previews) => {
    if (requestId !== tabSwitcherPreviewRequestId || !tabSwitcherVisible.value) {
      return
    }

    tabSwitcherPreviewUrls.value = Object.fromEntries(tabSwitcherTabs.value
      .map(tab => [tab.id, previews[tab.id] || getTabVideoThumbnailUrl(tab)])
      .filter(([, url]) => url !== null))
  }).catch(() => {}).finally(() => {
    if (requestId === tabSwitcherPreviewRequestId && tabSwitcherVisible.value) {
      tabSwitcherPreviewPending.value = {}
    }
  })
}

// Captures only match the grayscale filter they were taken with.
watch(tabPreviewFilter, () => {
  if (!tabSwitcherVisible.value) return
  tabSwitcherPreviewUrls.value = {}
  loadTabSwitcherPreviews()
})

function getUsableTabSwitcherAvatarUrl(tab) {
  const avatarUrl = getTabAvatarUrl(tab)
  return avatarUrl !== tabSwitcherFailedAvatarUrls.value[tab.id] ? avatarUrl : null
}

function getUsableTabSwitcherPreviewUrl(tab) {
  const previewUrl = tabSwitcherPreviewUrls.value[tab.id]
  return previewUrl !== tabSwitcherFailedPreviewUrls.value[tab.id] ? previewUrl : null
}

function handleTabSwitcherAvatarError(tab) {
  tabSwitcherFailedAvatarUrls.value = {
    ...tabSwitcherFailedAvatarUrls.value,
    [tab.id]: getUsableTabSwitcherAvatarUrl(tab)
  }
}

function handleTabSwitcherPreviewError(tab) {
  tabSwitcherFailedPreviewUrls.value = {
    ...tabSwitcherFailedPreviewUrls.value,
    [tab.id]: getUsableTabSwitcherPreviewUrl(tab)
  }
}

function clearTabSwitcherSelection() {
  tabSwitcherSelectedIndex.value = -1
  tabSwitcherPointerActive.value = false
}

/**
 * @param {WheelEvent} event
 */
function handleTabSwitcherWheel(event) {
  const switcher = tabSwitcherRef.value
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
    ? event.deltaX
    : event.deltaY

  // Prefer vertical scrolling when the switcher wraps into multiple rows;
  // fall back to horizontal when that is the only overflow axis.
  if (switcher.scrollHeight > switcher.clientHeight) {
    switcher.scrollTop += delta
  } else {
    switcher.scrollLeft += delta
  }
}

function scrollTabSwitcherSelectionIntoView() {
  if (!tabSwitcherVisible.value || tabSwitcherScrollPending) return
  tabSwitcherScrollPending = true
  nextTick(() => {
    tabSwitcherScrollPending = false
    if (!tabSwitcherVisible.value) return
    const selectedTabId = tabSwitcherSelectedTabId.value
    if (selectedTabId == null) {
      return
    }

    document.getElementById(selectedTabId)?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest'
    })
  })
}

/**
 * @param {number} [index]
 */
function commitTabSwitcherSelection(index) {
  if (typeof index === 'number') {
    tabSwitcherSelectedIndex.value = index
  }

  const selectedTab = tabSwitcherTabs.value[tabSwitcherSelectedIndex.value]
  cancelTabSwitcher()

  if (selectedTab && selectedTab.id !== store.getters.getActiveTabId) {
    store.dispatch('activateTab', selectedTab.id)
  }
}

function cancelTabSwitcher() {
  clearTimeout(tabSwitcherOpenTimer)
  tabSwitcherOpenTimer = null
  tabSwitcherSelectedIndex.value = -1
  if (!tabSwitcherVisible.value) {
    return
  }

  tabSwitcherVisible.value = false
  tabSwitcherPreviewUrls.value = {}
  tabSwitcherPreviewPending.value = {}
  tabSwitcherFailedAvatarUrls.value = {}
  tabSwitcherFailedPreviewUrls.value = {}
  tabSwitcherPointerActive.value = false
  tabSwitcherPreviewRequestId++
  window.ftElectron.tabs.setPreviewCapturePaused(false)
}

defineExpose({
  cycle: cycleTabSwitcher,
  cancel: cancelTabSwitcher,
  isActive: isTabSwitcherActive,
  handleKeyup: handleKeyboardShortcutKeyup
})
</script>

<style scoped src="./TabSwitcherOverlay.css" />
