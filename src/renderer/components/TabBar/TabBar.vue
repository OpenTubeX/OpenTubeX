<template>
  <div
    v-if="isElectron"
    v-bind="$attrs"
    ref="tabBarRef"
    class="tabBar"
    data-tutorial="tabs"
    :class="[`position-${tabBarPosition}`, { vertical, newTabButtonNextToTabs }]"
    :style="tabSizeStyle"
  >
    <div class="tabsViewport">
      <!-- With a custom title bar, the layer inherits the bar's drag region,
        which ignores pointer-events. Chromium applies the regions in document
        order, so the layer must come before the tabs, whose no-drag regions
        would otherwise be covered and their clicks taken by the window. -->
      <div
        ref="tabGhostLayer"
        class="tabGhostLayer"
        aria-hidden="true"
      />
      <div
        ref="dropZoneRef"
        v-overlay-scrollbars
        data-scrollbar-click-scroll
        class="tabsContainer"
        @scroll="handleScroll"
        @wheel="handleWheel"
        @pointerdown="handleTabContainerPointerDown"
        @mousedown.middle="handleTabListMiddleMouseDown"
        @auxclick="handleTabListAuxClick"
      >
        <div
          ref="tabsRow"
          class="tabsRow"
        >
          <TransitionGroup
            ref="tabsContentGroup"
            tag="div"
            class="tabsContent"
            :css="false"
            data-skip-move
            @before-enter="stripTransition.onBeforeEnter"
            @enter="stripTransition.onEnter"
            @enter-cancelled="stripTransition.onEnterCancelled"
            @leave="stripTransition.onLeave"
          >
            <div
              v-for="(item, index) in stripItems"
              :key="item.id"
              class="tabStripItem"
            >
              <SortableTab
                v-if="item.type === 'tab'"
                :tab="item.tab"
                :group="getShownTabGroup(item)"
                :is-group-end="groupEndTabIds.has(item.id)"
                :index="index"
                :vertical="vertical"
                :tab-bar-position="tabBarPosition"
                :offset="tabOffsets[item.id] || 0"
                :is-dragging="draggingTabIds.has(item.id)"
                :is-settling="isSettling && settlingTabIds.has(item.id)"
                :suppress-transition="suppressTransitions"
                :disable-tooltips="draggingTabIds.size > 0"
                :show-icon="showTabIcons"
                :show-preview="showTabPreviews"
                :is-selected="selectedTabIds.has(item.id)"
                :close-label="t('Close Tab')"
                @activate="handleActivate"
                @press="handlePress"
                @close="closeTab"
                @middle-click="handleMiddleClick"
              />
              <TabTooltip
                v-else
                :title="item.group.name"
                :tabs="item.tabs"
                :show-icon="showTabIcons"
                is-group
                :tab-bar-position="tabBarPosition"
                :disable-tooltips="draggingTabIds.size > 0"
                :show-preview="showTabPreviews"
              >
                <template #anchor="{ bindings }">
                  <button
                    v-bind="bindings"
                    class="tabBarReorderItem tabGroupHeader"
                    :class="{
                      collapsed: item.group.isCollapsed,
                      active: item.isActive,
                      unloaded: item.isUnloaded,
                      dragging: draggingTabIds.has(item.id),
                      settling: isSettling && settlingTabIds.has(item.id),
                      bottom: tabBarPosition === 'bottom',
                      noTransition: suppressTransitions,
                      vertical
                    }"
                    :data-reorder-id="item.id"
                    :data-group-id="item.group.id"
                    :style="groupHeaderStyle(item)"
                    :aria-label="groupHeaderLabel(item)"
                    :aria-expanded="!item.group.isCollapsed"
                    @click="toggleTabGroup(item.group)"
                  >
                    <FtIcon
                      :icon="['fas', item.group.icon || 'layer-group']"
                      class="tabGroupIcon"
                      aria-hidden="true"
                    />
                    <span class="tabGroupName">
                      {{ item.group.name }}
                    </span>
                  </button>
                </template>
              </TabTooltip>
            </div>
          </TransitionGroup>
          <button
            v-if="newTabButtonNextToTabs"
            ref="inlineNewTabButton"
            class="newTabButton stripNewTabButton"
            :aria-label="t('New Tab')"
            :title="newTabTooltip"
            @click="createNewTab"
          >
            <FtIcon
              :icon="['fas', 'plus']"
              class="newTabIcon"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
    </div>
    <div class="tabBarActions">
      <button
        class="tabOrganizerButton"
        :aria-label="t('Tab Organizer.Title')"
        :title="tabOrganizerTooltip"
        @click="openTabOrganizer"
      >
        <FtIcon
          :icon="['fas', 'layer-group']"
          class="newTabIcon"
          aria-hidden="true"
        />
      </button>
      <button
        v-if="!newTabButtonNextToTabs"
        class="newTabButton"
        :aria-label="t('New Tab')"
        :title="newTabTooltip"
        @click="createNewTab"
      >
        <FtIcon
          :icon="['fas', 'plus']"
          class="newTabIcon"
          aria-hidden="true"
        />
      </button>
    </div>
  </div>
  <TabTooltipOverlay v-if="isElectron" />
  <div
    v-if="isElectron && vertical"
    v-bind="$attrs"
    class="tabBarResizeHandle"
    :class="`position-${tabBarPosition}`"
    role="separator"
    aria-orientation="vertical"
    :aria-label="t('Resize Tab Bar')"
    :title="t('Resize Tab Bar')"
    @pointerdown="handleResizePointerDown"
    @dblclick="resetTabBarWidth"
  />
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../../store/index'
import { getConfiguredKeyboardShortcuts } from '../../../constants'
import { localizeAndAddKeyboardShortcutToActionTitle } from '../../helpers/utils'
import { fixedTabWidthStyle } from '../../constants/tabWidth'
import { normalizeVerticalTabHeight } from '../../constants/tabHeight'
import { isVerticalTabBarPosition, normalizeTabBarPosition } from '../../constants/tabBarPosition'
import { getTabAvatarUrl } from '../../tabs/tabPreview'
import { getTabAccentColor } from '../../constants/tabColors'
import { removeLegacyTabAvatar } from '../../helpers/channelThumbnailStorage'
import { cacheTabAvatar } from '../../helpers/tabAvatar'
import { getPlatformPageLink } from '../../helpers/platformPageLinks'
import { computeReorderOffsets } from '../../helpers/reorderOffsets'
import { getAnimationSpeedMultiplier } from '../../helpers/animationSpeed'
import { clampOverlayScrollLeft, clampOverlayScrollTop } from '../../helpers/overlayScrollbars'
import SortableTab from './SortableTab.vue'
import { AUTO_SCROLL_EDGE, createEdgeAutoScroll, edgeScrollSpeed } from '../../helpers/edgeAutoScroll'
import TabTooltip from './TabTooltip.vue'
import TabTooltipOverlay from './TabTooltipOverlay.vue'
import { provideTabTooltip } from './useTabTooltip'
import { getLayoutRect, useTabStripTransition } from './tabStripTransition'
import {
  buildCurrentShiftedTabIds,
  buildDragUnits,
  buildShiftedTabIds,
  getDraggedTabIds,
  getDropGroupId,
  getDropSlots,
  getGroupEndTabIds,
  getTabIndexShift
} from './tabReorder'

defineOptions({ inheritAttrs: false })

const tabTooltip = provideTabTooltip()
function dismissTabTooltips() {
  tabTooltip.dismiss()
}

const { t } = useI18n()
const appKeyboardShortcuts = computed(() => getConfiguredKeyboardShortcuts(
  store.getters.getKeyboardShortcuts
).APP.GENERAL)

const isElectron = process.env.IS_ELECTRON
const OPEN_TAB_ORGANIZER_EVENT = 'opentubex:open-tab-organizer'

function openTabOrganizer() {
  window.dispatchEvent(new CustomEvent(OPEN_TAB_ORGANIZER_EVENT))
}

/** @type {import('vue').ComputedRef<Array<{id: string, url: string, title: string, isActive: boolean, isPinned?: boolean, color?: string | null}>>} */
const tabs = computed(() => store.getters.getTabs)
const tabGroupById = computed(() => new Map(
  store.getters.getTabGroups.map(group => [group.id, group])
))
const stripItems = computed(() => buildStripItems(tabs.value))

/**
 * Put a header before each group's tabs, which main keeps together. A
 * collapsed group shows only its header, which then retains all its tab ids so
 * reordering nearby tabs can still produce a complete, valid main-process tab
 * order. The tabs of an expanded group follow as their own items.
 * @param {Array<object>} currentTabs
 */
function buildStripItems(currentTabs) {
  const groupTabs = new Map()
  for (const tab of currentTabs) {
    if (!tabGroupById.value.has(tab.groupId)) continue

    const tabsOfGroup = groupTabs.get(tab.groupId)
    if (tabsOfGroup) tabsOfGroup.push(tab)
    else groupTabs.set(tab.groupId, [tab])
  }

  const items = []
  for (const tab of currentTabs) {
    const group = tabGroupById.value.get(tab.groupId)
    if (!group) {
      items.push({ id: tab.id, type: 'tab', tab, tabIds: [tab.id], isPinned: tab.isPinned, groupItemId: null })
      continue
    }

    const groupItemId = `group:${group.id}`
    const tabsOfGroup = groupTabs.get(group.id)
    if (tabsOfGroup[0] === tab) {
      items.push({
        id: groupItemId,
        type: 'group',
        group,
        tabs: tabsOfGroup,
        tabIds: group.isCollapsed ? tabsOfGroup.map(groupTab => groupTab.id) : [],
        isPinned: tab.isPinned,
        isActive: group.isCollapsed && tabsOfGroup.some(groupTab => groupTab.isActive),
        isUnloaded: tabsOfGroup.every(groupTab => groupTab.isUnloaded),
        groupItemId: null
      })
    }
    if (!group.isCollapsed) {
      items.push({ id: tab.id, type: 'tab', tab, tabIds: [tab.id], isPinned: tab.isPinned, groupItemId })
    }
  }
  return items
}

function groupHeaderLabel(item) {
  const parameters = { name: item.group.name, count: item.tabs.length }
  return item.group.isCollapsed
    ? t('Tab Organizer.Expand Group Label', parameters, item.tabs.length)
    : t('Tab Organizer.Collapse Group Label', parameters, item.tabs.length)
}

function groupHeaderStyle(item) {
  const style = {
    '--tab-group-color': getTabAccentColor(item.group.color) || 'var(--secondary-text-color)'
  }
  // The drag moves dragged items directly, see updateActiveDragPosition.
  if (!draggingTabIds.value.has(item.id)) style.transform = getReorderTransform(tabOffsets.value[item.id] || 0) || undefined
  return style
}

/**
 * The group a tab shows it belongs to, which follows a dragged tab into or out
 * of groups before it is dropped.
 * @param {{id: string, tab: {groupId?: string | null}}} item
 */
function getShownTabGroup(item) {
  const groupId = dropGroupPreview.value?.has(item.id)
    ? dropGroupPreview.value.get(item.id)
    : item.tab.groupId
  return tabGroupById.value.get(groupId) ?? null
}

/**
 * @param {{id: string, isCollapsed?: boolean}} group
 */
function toggleTabGroup(group) {
  store.dispatch('updateTabGroup', {
    groupId: group.id,
    changes: { isCollapsed: !group.isCollapsed }
  })
}

const tabBarPosition = computed(() => normalizeTabBarPosition(store.getters.getTabBarPosition))
const vertical = computed(() => isVerticalTabBarPosition(tabBarPosition.value))
const showTabIcons = computed(() => store.getters.getShowTabIcons)
const showTabPreviews = computed(() => store.getters.getShowTabPreviews)
const newTabButtonNextToTabs = computed(() => store.getters.getNewTabButtonNextToTabs)
const switchTabsWithMouseWheel = computed(() => store.getters.getSwitchTabsWithMouseWheel)
/** @type {Map<string, string>} the route and remote avatar last cached for each tab */
const cachingAvatarUrls = new Map()
const attemptedAutomaticAvatarRoutes = new Map()

watch(showTabPreviews, enabled => {
  if (isElectron) {
    window.ftElectron.tabs.setPreviewsEnabled(enabled)
  }
}, { immediate: true })

watch(showTabIcons, enabled => {
  if (isElectron) {
    window.ftElectron.tabs.setAvatarsEnabled(enabled)
  }
}, { immediate: true })

watch([showTabIcons, tabs], ([enabled, currentTabs]) => {
  if (!isElectron) return

  if (!enabled) {
    attemptedAutomaticAvatarRoutes.clear()
    cachingAvatarUrls.clear()
    return
  }

  const currentTabIds = new Set(currentTabs.map(tab => tab.id))
  for (const tabId of attemptedAutomaticAvatarRoutes.keys()) {
    if (!currentTabIds.has(tabId)) attemptedAutomaticAvatarRoutes.delete(tabId)
  }
  for (const tabId of cachingAvatarUrls.keys()) {
    if (!currentTabIds.has(tabId)) cachingAvatarUrls.delete(tabId)
  }

  // Try each unloaded tab route once, including tabs opened after startup.
  // Loaded pages fetch and publish their own avatars. Record the
  // attempt before loading so state updates cannot duplicate pending requests
  // or repeatedly retry a failed icon; the settings action can retry it.
  const missingTabs = currentTabs.filter(tab => {
    if (!tab.isUnloaded || getTabAvatarUrl(tab) != null) return false
    const routePath = tab.route.path
    if (!/^\/(?:channel|watch)\//.test(routePath ?? '')) return false
    if (attemptedAutomaticAvatarRoutes.get(tab.id) === routePath) return false
    attemptedAutomaticAvatarRoutes.set(tab.id, routePath)
    return true
  })
  if (missingTabs.length > 0) {
    import('../../helpers/loadTabAvatars')
      .then(({ loadMissingTabAvatars }) => loadMissingTabAvatars(missingTabs))
      .catch(error => console.error('Failed to load missing tab icons:', error))
  }

  for (const tab of currentTabs) {
    const avatarUrl = getTabAvatarUrl(tab)
    if (!avatarUrl?.startsWith('http')) continue
    // Media pages share one path, so only the same media may take the avatar.
    const routeKey = tab.route.path === '/external-media' ? tab.route.fullPath : tab.route.path
    // Each remote avatar is tried once per tab route, as this runs on every tab update
    const attempt = `${routeKey}\n${avatarUrl}`
    if (cachingAvatarUrls.get(tab.id) === attempt) continue

    cachingAvatarUrls.set(tab.id, attempt)
    cacheRemoteTabAvatar(tab, routeKey, avatarUrl)
  }
}, { immediate: true })

async function cacheRemoteTabAvatar(tab, routeKey, avatarUrl) {
  try {
    // The page may have saved its own avatar in the meantime, which takes precedence.
    const cached = await cacheTabAvatar(tab.id, routeKey, avatarUrl, () => !store.getters.getTabById(tab.id)?.avatarUrl)
    if (cached) {
      removeLegacyTabAvatar(tab.route)
    }
  } catch (error) {
    console.error('Failed to cache tab avatar:', error)
  }
}

// Only the horizontal bar sizes tabs by their content, so the fixed width is
// applied there; vertical tabs always fill the column and take a set height.
const verticalTabHeight = computed(() => normalizeVerticalTabHeight(store.getters.getVerticalTabHeight))

const tabSizeStyle = computed(() => {
  if (vertical.value) {
    return { '--vertical-tab-height': `${verticalTabHeight.value}px` }
  }

  return fixedTabWidthStyle(store.getters.getFixedTabWidth)
})

const newTabTooltip = computed(() => {
  return localizeAndAddKeyboardShortcutToActionTitle(
    t('New Tab'),
    appKeyboardShortcuts.value.NEW_TAB
  )
})

const tabOrganizerTooltip = computed(() => {
  return localizeAndAddKeyboardShortcutToActionTitle(
    t('Tab Organizer.Title'),
    appKeyboardShortcuts.value.OPEN_TAB_ORGANIZER
  )
})

const tabBarRef = useTemplateRef('tabBarRef')
const tabsContentGroup = useTemplateRef('tabsContentGroup')
/** @type {import('vue').ComputedRef<HTMLElement | null>} */
const tabsContentRef = computed(() => tabsContentGroup.value?.$el ?? null)
const dropZoneRef = useTemplateRef('dropZoneRef')
/** Holds the tabs and the inline new tab button, and spans the scroll range. */
const tabsRowRef = useTemplateRef('tabsRow')
const inlineNewTabButtonRef = useTemplateRef('inlineNewTabButton')

// Tabs that arrive with the first state update, such as a restored session,
// appear without animating.
let animateStripEnter = false
/** @param {Array<object>} items */
function getGroupsCollapsed(items) {
  return new Map(items.filter(item => item.type === 'group').map(item => [item.group.id, item.group.isCollapsed]))
}
/** Whether each group was collapsed in the last update. @type {Map<string, boolean>} */
let groupsCollapsed = getGroupsCollapsed(stripItems.value)
/** The groups the last update expanded or collapsed. @type {Set<string>} */
let toggledGroupIds = new Set()
watch(stripItems, (items, previousItems) => {
  animateStripEnter = previousItems.length > 0
  const collapsed = getGroupsCollapsed(items)
  toggledGroupIds = new Set([...collapsed]
    .filter(([groupId, isCollapsed]) => groupsCollapsed.has(groupId) && groupsCollapsed.get(groupId) !== isCollapsed)
    .map(([groupId]) => groupId))
  groupsCollapsed = collapsed
})

const tabGhostLayer = useTemplateRef('tabGhostLayer')
/** @param {HTMLElement} item */
function revealOpenedTab(item) {
  if (!item.classList.contains('active')) return
  revealActiveTabPending = true
  revealActiveTab()
}
const stripTransition = useTabStripTransition({
  isVertical: () => vertical.value,
  shouldAnimateEnter: () => animateStripEnter,
  getStrip: () => tabsContentRef.value,
  // The new tab button after the tabs slides along with them.
  getTrailingItems: () => inlineNewTabButtonRef.value ? [inlineNewTabButtonRef.value] : [],
  getGhostLayer: () => tabGhostLayer.value,
  // Revealing the opened tab before the strip is measured lets the tabs
  // slide to their scrolled positions.
  onEnter: revealOpenedTab,
  onEntered: revealOpenedTab,
  onLeft: () => clampTabsScroll(),
  onSettled: () => clampTabsScroll(),
  // A group's line grows from its header as it expands, and shrinks back into
  // it as it collapses.
  leadsRun: item => item.classList.contains('tabGroupHeader') && toggledGroupIds.has(item.dataset.groupId)
})
const selectedTabIds = computed(() => new Set(store.getters.getSelectedTabIds))
/** @type {string | null} */
let selectionAnchorId = null

// ===== Drag and drop state =====
const DRAG_THRESHOLD_PX = 5
const SETTLE_DURATION_MS = 180
const REORDER_STATE_UPDATE_TIMEOUT_MS = 300

/** @type {import('vue').Ref<Set<string>>} */
const draggingTabIds = ref(new Set())
/** @type {import('vue').Ref<Set<string>>} */
const settlingTabIds = ref(new Set())
/** @type {import('vue').Ref<Record<string, number>>} */
const tabOffsets = ref({})
const isSettling = ref(false)
const suppressTransitions = ref(false)
/**
 * The groups dropped tabs join, which they show until the drop is committed.
 * @type {import('vue').Ref<Map<string, string | null> | null>}
 */
const dropGroupPreview = ref(null)
/**
 * The tabs that end their group where dragged tabs are dropped, which they
 * show until the drop is committed.
 * @type {import('vue').ShallowRef<Set<string> | null>}
 */
const groupEndPreview = shallowRef(null)
const groupEndTabIds = computed(() => {
  return groupEndPreview.value ?? getGroupEndTabIds(stripItems.value, item => item.groupItemId ?? null)
})

/**
 * Drag positions are measured along the tab bar's main axis:
 * horizontal (clientX/scrollLeft) normally, vertical (clientY/scrollTop)
 * when the vertical tab bar layout is enabled. They grow toward the end of
 * the strip, so a right-to-left strip negates the horizontal coordinates;
 * toPhysicalOffset converts offsets back for transforms.
 * The drag moves units of strip items (see buildDragUnits); the indexes,
 * rects and offsets below are of those units.
 * @typedef {object} DragSession
 * @property {string} tabId the strip item the drag started on
 * @property {string[]} tabIds every strip item that moves
 * @property {string[]} draggedItemIds the strip items that were picked up
 * @property {string[]} unitIds the units that move
 * @property {Set<string>} draggedTabIdSet the units that move
 * @property {import('./tabReorder').DragUnit[]} tabs
 * @property {Map<string, string[]>} itemIdsByUnitId
 * @property {string | null | undefined} sourceGroupId the group of a dragged
 * unpinned tab, undefined when the drag cannot change groups
 * @property {-1 | 0 | 1 | undefined} dropBand whether the dragged tab is held
 * back from, at or pulled past its resting position in its slot
 * @property {Map<string, string | null>} dropGroupIds the groups all dragged
 * tabs join
 * @property {Map<string, {groupId: string | null, atGroupEnd: boolean}>} dropSlots
 * the group around the proposed slot of each dragged tab
 * @property {boolean} dropSlotsChanged
 * @property {number} restingOffset where the dragged tabs rest in the slot
 * @property {boolean} showsDropGroup whether the dragged tabs show the group
 * they join themselves
 * @property {Map<string, import('./tabReorder').DragUnit>} unitById
 * @property {Map<string, {id: string, start: number, size: number}>} rectById
 * @property {1 | -1} direction whether the strip runs toward greater physical
 * coordinates
 * @property {number} containerSize the size of the scroll container
 * @property {number} sourceIndex
 * @property {number} indexShift
 * @property {string[]} reorderedTabIds the units in their proposed order
 * @property {number} pointerStart
 * @property {number} pointerCurrent
 * @property {number} scrollStart
 * @property {number} viewportStart where the strip's uncovered viewport starts
 * @property {number} viewportEnd where the strip's uncovered viewport ends
 * @property {number} coveredStart how far the new tab button covers the
 * viewport's start, which the scroll position doesn't include
 * @property {Array<{id: string, start: number, size: number}>} rects
 * @property {number} gap
 * @property {number} groupStartIndex
 * @property {number} groupEndIndex
 * @property {number} minOffset
 * @property {number} maxOffset
 * @property {Record<string, number>} neighborOffsets
 * @property {boolean} neighborsRendered
 * @property {HTMLElement[]} draggedElements
 * @property {number | null} renderedOffset
 * @property {boolean} started
 * @property {boolean} moved
 * @property {number} draggedOffset
 * @property {number} draggedSize
 * @property {boolean} deferPositionUpdates
 */

/** @type {DragSession | null} */
let dragSession = null
let dragAnimationFrameId = null
let settleTimeoutId = null
/**
 * @typedef {object} PendingReorder
 * @property {string[]} draggedItemIds
 * @property {string[]} unitIds
 * @property {number} indexShift
 * @property {boolean} isPinned
 * @property {Record<string, string | null> | null} groupChanges the groups
 * dropped tabs join or leave
 * @property {Map<string, string | null> | null} dropGroupPreview
 * @property {Set<string> | null} groupEndPreview
 */
/** @type {PendingReorder | null} */
let pendingSettleReorder = null

/**
 * @param {number} offset
 * @returns {string}
 */
function getReorderTransform(offset) {
  if (offset === 0) return ''
  return `translate3d(${vertical.value ? `0, ${offset}px` : `${offset}px, 0`}, 0)`
}

/**
 * @param {PointerEvent | MouseEvent} event
 */
function pointerAxisPosition(event) {
  return vertical.value ? event.clientY : event.clientX
}

/**
 * @param {number} offset an offset toward the end of the strip
 * @returns {number} the offset along the physical axis
 */
function toPhysicalOffset(offset) {
  return (dragSession?.direction ?? 1) * offset
}

/**
 * @param {DragSession} session
 * @param {HTMLElement} container
 * @returns {number} where the viewport starts in the strip's drag positions
 */
function dragScrollPosition(session, container) {
  const scroll = containerScrollPosition(container)
  return session.direction === 1 ? scroll : -(scroll + session.containerSize)
}

/**
 * @param {HTMLElement} container
 */
function containerScrollPosition(container) {
  return vertical.value ? container.scrollTop : container.scrollLeft
}

/**
 * @param {{start: number, size: number}} first
 * @param {{start: number, size: number}} last
 * @returns {[number, number]} the start and end of the span both rects cover
 * in either text direction
 */
function getRectSpan(first, last) {
  return [
    Math.min(first.start, last.start),
    Math.max(first.start + first.size, last.start + last.size)
  ]
}

/**
 * Begin tracking a potential drag from a tab.
 * @param {PointerEvent} event
 */
function handleTabContainerPointerDown(event) {
  if (event.button !== 0) return

  const target = event.target
  if (!(target instanceof Element)) return

  if (target.closest('.os-scrollbar')) {
    cancelScrollAnimation()
    return
  }

  // Ignore clicks on the close button
  if (target.closest('.closeButton')) return

  const reorderItemEl = target.closest('.tabBarReorderItem[data-reorder-id]')
  if (!(reorderItemEl instanceof HTMLElement)) {
    clearTabSelection()
    return
  }

  // Measure the strip without tabs that are still opening or closing.
  stripTransition.finishAll()

  const interruptedSettle = isSettling.value
  const pendingTabOrder = finishSettle(true)

  const container = dropZoneRef.value
  if (!container) return

  const tabId = reorderItemEl.dataset.reorderId
  const currentTabs = tabs.value
  const currentTabsById = new Map(currentTabs.map(tab => [tab.id, tab]))
  const orderedTabs = pendingTabOrder
    ? pendingTabOrder.map(tabId => currentTabsById.get(tabId)).filter(Boolean)
    : currentTabs
  const stripItemList = buildStripItems(orderedTabs)
  const sourceItem = stripItemList.find(item => item.id === tabId)
  if (!sourceItem) return
  const draggedItemIds = sourceItem.type === 'group'
    ? [tabId]
    : getDraggedTabIds(stripItemList, selectedTabIds.value, tabId)
  const tabsList = buildDragUnits(stripItemList, draggedItemIds)
  const sourceIndex = tabsList.findIndex(unit => unit.id === tabId)
  if (sourceIndex === -1) return
  const draggedItemIdSet = new Set(draggedItemIds)
  const draggedUnits = tabsList.filter(unit => unit.itemIds.some(itemId => draggedItemIdSet.has(itemId)))
  const unitIds = draggedUnits.map(unit => unit.id)
  const tabIds = draggedUnits.flatMap(unit => unit.itemIds)

  const tabEls = Array.from(container.querySelectorAll('.tabBarReorderItem[data-reorder-id]'))
  if (tabEls.length === 0) return

  const containerRect = container.getBoundingClientRect()
  const containerScroll = containerScrollPosition(container)
  const [coveredStart, coveredEnd] = getStripNewTabButtonCover(container)
  const direction = !vertical.value && getComputedStyle(container).direction === 'rtl' ? -1 : 1
  const containerSize = vertical.value ? containerRect.height : containerRect.width
  const viewportStart = (vertical.value ? containerRect.top : containerRect.left) + coveredStart
  const viewportEnd = (vertical.value ? containerRect.bottom : containerRect.right) - coveredEnd

  // Layout start = position within the scrollable content (so it stays
  // consistent regardless of the current scroll offset).
  /** @param {number} start @param {number} size */
  const toStripStart = (start, size) => direction === 1 ? start : -(start + size)
  const layoutRects = []
  const measuredRects = tabEls.map(el => {
    // The items of an interrupted drop may still be sliding toward its order,
    // which the DOM doesn't have yet, so measure where they slide to.
    const rect = getLayoutRect(el)
    const size = vertical.value ? rect.height : rect.width
    const start = (vertical.value ? rect.top - containerRect.top : rect.left - containerRect.left) + containerScroll
    const target = el.style.transform ? new DOMMatrixReadOnly(el.style.transform) : null
    const offset = target ? (vertical.value ? target.m42 : target.m41) : 0
    layoutRects.push({ start: toStripStart(start, size), size })
    return {
      id: el.dataset.reorderId,
      start: toStripStart(start + offset, size),
      size
    }
  })
  const measuredRectById = new Map(measuredRects.map(rect => [rect.id, rect]))
  if (!stripItemList.every(item => measuredRectById.has(item.id))) return
  // Compute the gap between adjacent tabs (matches the .tabsContent gap) from
  // their layout, as an interrupted drop moves them out of the DOM order.
  let gap = 0
  if (layoutRects.length > 1) {
    gap = layoutRects[1].start - (layoutRects[0].start + layoutRects[0].size)
  }
  const rects = tabsList.map(unit => {
    const [start, end] = getRectSpan(measuredRectById.get(unit.itemIds[0]), measuredRectById.get(unit.itemIds.at(-1)))
    return { id: unit.id, start, size: end - start }
  })

  const draggedTabIdSet = new Set(unitIds)
  const draggedRects = rects.filter(rect => draggedTabIdSet.has(rect.id))
  const pinnedCount = tabsList.filter(tab => tab.isPinned === true).length
  const isSourcePinned = tabsList[sourceIndex].isPinned === true
  const groupStartIndex = isSourcePinned ? 0 : pinnedCount
  const groupEndIndex = isSourcePinned ? pinnedCount - 1 : tabsList.length - 1
  const firstDraggedRect = draggedRects[0]
  const lastDraggedRect = draggedRects[draggedRects.length - 1]
  const [draggedStart, draggedEnd] = getRectSpan(firstDraggedRect, lastDraggedRect)

  const allTabIds = new Set(tabIds)
  dragSession = {
    tabId,
    tabIds,
    draggedItemIds,
    unitIds,
    draggedTabIdSet,
    tabs: tabsList,
    itemIdsByUnitId: new Map(tabsList.map(unit => [unit.id, unit.itemIds])),
    // Only unpinned tabs join or leave groups
    sourceGroupId: sourceItem.type === 'tab' && !sourceItem.isPinned ? sourceItem.tab.groupId ?? null : undefined,
    dropBand: undefined,
    dropGroupIds: new Map(),
    dropSlots: getDropSlots(tabsList, draggedTabIdSet),
    dropSlotsChanged: false,
    restingOffset: 0,
    showsDropGroup: false,
    unitById: new Map(tabsList.map(unit => [unit.id, unit])),
    rectById: new Map(rects.map(rect => [rect.id, rect])),
    direction,
    containerSize,
    sourceIndex,
    indexShift: 0,
    reorderedTabIds: tabsList.map(tab => tab.id),
    pointerStart: direction * pointerAxisPosition(event),
    pointerCurrent: direction * pointerAxisPosition(event),
    scrollStart: direction === 1 ? containerScroll : -(containerScroll + containerSize),
    viewportStart: direction === 1 ? viewportStart : -viewportEnd,
    viewportEnd: direction === 1 ? viewportEnd : -viewportStart,
    coveredStart: direction === 1 ? coveredStart : coveredEnd,
    rects,
    gap,
    groupStartIndex,
    groupEndIndex,
    minOffset: rects[groupStartIndex].start - firstDraggedRect.start,
    maxOffset: rects[groupEndIndex].start + rects[groupEndIndex].size -
      lastDraggedRect.start - lastDraggedRect.size,
    neighborOffsets: {},
    neighborsRendered: true,
    draggedElements: tabEls.filter(el => allTabIds.has(el.dataset.reorderId)),
    renderedOffset: null,
    started: false,
    moved: false,
    draggedOffset: 0,
    draggedSize: draggedEnd - draggedStart,
    deferPositionUpdates: interruptedSettle
  }
  const currentDragSession = dragSession

  window.addEventListener('pointermove', handleDragPointerMove)
  window.addEventListener('pointerup', handleDragPointerUp)
  window.addEventListener('pointercancel', handleDragPointerCancel)

  if (interruptedSettle) {
    resumeDragAfterSettle(currentDragSession)
  }
}

/**
 * Let the interrupted reorder render once without transitions before applying
 * offsets from the new drag. Otherwise the old layout swap and new transform
 * animation are combined into one frame and neighboring tabs jump.
 * @param {DragSession} session
 */
function resumeDragAfterSettle(session) {
  nextTick(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (dragSession !== session) {
          if (!dragSession?.deferPositionUpdates) {
            suppressTransitions.value = false
          }
          return
        }

        session.deferPositionUpdates = false
        suppressTransitions.value = false
        updateActiveDragPosition()
      })
    })
  })
}

/**
 * @param {PointerEvent} event
 */
function handleDragPointerMove(event) {
  if (!dragSession) return

  dragSession.pointerCurrent = dragSession.direction * pointerAxisPosition(event)

  const pointerDelta = dragSession.pointerCurrent - dragSession.pointerStart

  if (!dragSession.started) {
    if (Math.abs(pointerDelta) < DRAG_THRESHOLD_PX) return
    dragSession.started = true
    if (dragSession.tabs[dragSession.sourceIndex].type === 'group') {
      // A group moves without the tabs selected elsewhere
      if (selectedTabIds.value.size > 0) clearTabSelection()
    } else if (
      !selectedTabIds.value.has(dragSession.tabId) ||
      selectedTabIds.value.size !== dragSession.draggedItemIds.length
    ) {
      setTabSelection(dragSession.draggedItemIds.length > 1 ? dragSession.draggedItemIds : [])
      selectionAnchorId = dragSession.tabId
    }
    draggingTabIds.value = new Set(dragSession.tabIds)
    dismissTabTooltips()
    document.body.classList.add('tab-bar-grabbing')
  }

  dragSession.moved = true
  // Prevent text selection while dragging
  event.preventDefault()

  scheduleDragPositionUpdate()
  dragAutoScroll.start()
}

/**
 * Scroll the tab list while the pointer is held near or past either end, so
 * the dragged tabs can reach positions outside the visible range. The scroll
 * handler then moves the dragged tabs along with the list.
 */
const dragAutoScroll = createEdgeAutoScroll({
  getSpeed: getDragAutoScrollSpeed,
  // Follow wall-clock time on slow frames, but limit the jump after a stall.
  maxFrameMs: 100,
  scrollBy: distance => {
    const container = dropZoneRef.value
    const step = toPhysicalOffset(distance)
    if (vertical.value) {
      container.scrollTop += step
    } else {
      // Only the horizontal layout animates wheel scrolling toward a target.
      cancelScrollAnimation()
      container.scrollLeft += step
    }
  },
})

/**
 * The new tab button after the tabs sticks to the end of the strip once they
 * overflow, which hides the tabs scrolling beneath it.
 * @param {HTMLElement} container
 * @returns {[number, number]} how far it covers the viewport's physical start
 * and end along the strip
 */
function getStripNewTabButtonCover(container) {
  if (!inlineNewTabButtonRef.value) return [0, 0]

  // The strip's scroll padding reserves the button's space when revealing a
  // tab. A tab revealed there may end a fraction of a pixel inside the button
  // at fractional zoom levels, which still counts as revealed.
  const style = getComputedStyle(container)
  const padding = Number.parseFloat(vertical.value ? style.scrollPaddingBlockEnd : style.scrollPaddingInlineEnd) || 0
  const size = Math.max(0, padding - 1)
  const rtl = !vertical.value && style.direction === 'rtl'
  return rtl ? [size, 0] : [0, size]
}

/**
 * @returns {number} -1 toward the start to 1 toward the end, growing as the
 * pointer nears or passes that edge
 */
function getDragAutoScrollSpeed() {
  const container = dropZoneRef.value
  if (!dragSession?.started || !container) return 0

  const {
    pointerCurrent, viewportStart, viewportEnd, coveredStart,
    rects, groupStartIndex, groupEndIndex, draggedSize
  } = dragSession
  const viewportSize = viewportEnd - viewportStart
  const edge = Math.min(AUTO_SCROLL_EDGE, viewportSize / 4)
  const scroll = dragScrollPosition(dragSession, container) + coveredStart
  const [listStart, listEnd] = getRectSpan(rects[0], rects[rects.length - 1])
  const [groupStart, groupEnd] = getRectSpan(rects[groupStartIndex], rects[groupEndIndex])
  // Scroll to that end of the list, past the other pin group, if the dragged
  // tabs held at their group's boundary stay in view there. Otherwise stop
  // once that boundary is visible, since they cannot move past it.
  const speed = edgeScrollSpeed(pointerCurrent, viewportStart, viewportEnd, edge)
  if (speed < 0) {
    const target = groupStart + draggedSize <= listStart + viewportSize ? listStart : groupStart
    return target < scroll ? speed : 0
  }
  const target = groupEnd - draggedSize >= listEnd - viewportSize ? listEnd : groupEnd
  return target > scroll + viewportSize ? speed : 0
}

function scheduleDragPositionUpdate() {
  if (!dragSession?.started || dragAnimationFrameId != null) return

  dragAnimationFrameId = requestAnimationFrame(() => {
    dragAnimationFrameId = null
    updateActiveDragPosition(!dragSession?.deferPositionUpdates)
  })
}

/**
 * @param {boolean} [updateVisuals]
 */
function updateActiveDragPosition(updateVisuals = true) {
  if (!dragSession || !dragSession.started) return

  const container = dropZoneRef.value
  if (!container) return

  const delta = dragSession.pointerCurrent -
    dragSession.pointerStart +
    dragScrollPosition(dragSession, container) -
    dragSession.scrollStart

  const {
    rects, sourceIndex, gap, draggedTabIdSet,
    groupStartIndex, groupEndIndex, minOffset, maxOffset
  } = dragSession
  const sourceRect = rects[sourceIndex]
  const draggedOffset = Math.max(minOffset, Math.min(maxOffset, delta))
  const intendedDraggedCenter = sourceRect.start + delta + sourceRect.size / 2

  dragSession.draggedOffset = draggedOffset

  const indexShift = getTabIndexShift(
    rects,
    draggedTabIdSet,
    sourceIndex,
    intendedDraggedCenter,
    groupStartIndex,
    groupEndIndex
  )
  // Neighbor positions only change when the target slot changes. Keep the
  // pointer's continuous movement out of the full-order calculations.
  if (indexShift !== dragSession.indexShift) {
    const reorderedTabIds = buildShiftedTabIds(
      dragSession.tabs.map(tab => tab.id),
      dragSession.unitIds,
      indexShift
    )
    dragSession.indexShift = indexShift
    dragSession.reorderedTabIds = reorderedTabIds
    dragSession.neighborOffsets = computeReorderOffsets(
      rects,
      reorderedTabIds,
      gap,
      draggedTabIdSet
    )
    dragSession.neighborsRendered = false
    if (dragSession.sourceGroupId !== undefined) {
      const { unitById } = dragSession
      dragSession.dropSlots = getDropSlots(reorderedTabIds.map(unitId => unitById.get(unitId)), draggedTabIdSet)
      dragSession.dropSlotsChanged = true
      // Where the dragged tab rests in this slot, laid out like computeReorderOffsets
      let restingStart = rects[0].start
      for (const unitId of reorderedTabIds) {
        if (unitId === sourceRect.id) break
        restingStart += dragSession.rectById.get(unitId).size + gap
      }
      dragSession.restingOffset = restingStart - sourceRect.start
    }
  }
  updateDropGroup(delta)
  if (!updateVisuals) return
  if (!dragSession.neighborsRendered) {
    const offsets = getItemOffsets(dragSession.neighborOffsets)
    for (const tabId of dragSession.tabIds) delete offsets[tabId]
    tabOffsets.value = offsets
    dragSession.neighborsRendered = true
  }
  // The dragged items move on every frame. Moving them directly keeps the
  // strip from rendering again each time; their styles leave out the
  // transform while they are dragged.
  if (dragSession.renderedOffset !== draggedOffset) {
    const transform = getReorderTransform(toPhysicalOffset(draggedOffset))
    for (const element of dragSession.draggedElements) element.style.transform = transform
    dragSession.renderedOffset = draggedOffset
  }
}

/**
 * @param {Record<string, number>} unitOffsets
 * @returns {Record<string, number>} the physical offsets of the strip items in
 * the units
 */
function getItemOffsets(unitOffsets) {
  const offsets = {}
  for (const [unitId, offset] of Object.entries(unitOffsets)) {
    const physicalOffset = toPhysicalOffset(offset)
    for (const itemId of dragSession?.itemIdsByUnitId.get(unitId) ?? [unitId]) offsets[itemId] = physicalOffset
  }
  return offsets
}

/**
 * Work out which group dragged tabs join in their current slot, and show it.
 * Like their position, the dragged tabs show it directly, so the strip does
 * not render again for it during the drag.
 * @param {number} delta how far the pointer moved the dragged tabs
 */
function updateDropGroup(delta) {
  if (!dragSession || dragSession.sourceGroupId === undefined) return

  const { rects, sourceIndex, dropSlots, restingOffset, unitById } = dragSession
  const pastRestingPosition = delta - restingOffset
  const threshold = rects[sourceIndex].size / 3
  // Groups at a group's end change only when the dragged tab crosses a threshold
  const band = pastRestingPosition > threshold ? 1 : pastRestingPosition < -threshold ? -1 : 0
  if (band === dragSession.dropBand && !dragSession.dropSlotsChanged) return

  dragSession.dropSlotsChanged = false
  dragSession.dropBand = band
  // Selected tabs dropped next to the dragged one are held where it is. Each
  // keeps or changes its own group by that, and other runs keep their group at
  // a group's end, as nothing holds them there.
  const sourceSlot = dropSlots.get(rects[sourceIndex].id)
  const shownGroupIds = dragSession.dropGroupIds
  const dropGroupIds = new Map()
  for (const unitId of dragSession.unitIds) {
    const slot = dropSlots.get(unitId)
    const held = slot === sourceSlot ? pastRestingPosition : 0
    dropGroupIds.set(unitId, getDropGroupId(slot, unitById.get(unitId).groupId, held, threshold))
  }
  dragSession.dropGroupIds = dropGroupIds
  const groupEnds = getGroupEndTabIds(
    dragSession.reorderedTabIds.map(unitId => unitById.get(unitId)),
    unit => dropGroupIds.has(unit.id) ? dropGroupIds.get(unit.id) : unit.groupId
  )
  const shownGroupEnds = groupEndTabIds.value
  if (groupEnds.size !== shownGroupEnds.size || [...groupEnds].some(tabId => !shownGroupEnds.has(tabId))) {
    groupEndPreview.value = groupEnds
  }
  for (const element of dragSession.draggedElements) {
    const tabId = element.dataset.reorderId
    const groupId = dropGroupIds.get(tabId) ?? null
    const shownGroupId = shownGroupIds.has(tabId) ? shownGroupIds.get(tabId) : unitById.get(tabId)?.groupId ?? null
    if (groupId === shownGroupId) continue

    const color = groupId == null
      ? null
      : getTabAccentColor(tabGroupById.value.get(groupId)?.color) || 'var(--secondary-text-color)'
    dragSession.showsDropGroup = true
    element.dataset.dropGroup = color == null ? 'out' : 'in'
    if (color == null) element.style.removeProperty('--drop-group-color')
    else element.style.setProperty('--drop-group-color', color)
  }
}

/**
 * @param {DragSession} session
 */
function clearShownDropGroup(session) {
  if (!session.showsDropGroup) return
  session.showsDropGroup = false
  for (const element of session.draggedElements) {
    delete element.dataset.dropGroup
    element.style.removeProperty('--drop-group-color')
  }
}

function handleDragPointerUp() {
  cleanupDragListeners()

  if (!dragSession) return

  // A release can arrive before the scheduled frame. Settle into the slot
  // selected by the latest pointer and scroll positions.
  updateActiveDragPosition(false)

  const {
    started,
    moved,
    tabIds,
    draggedItemIds,
    unitIds,
    tabs: tabsSnapshot,
    indexShift,
    rects,
    gap,
    reorderedTabIds,
    sourceGroupId,
    dropGroupIds
  } = dragSession
  clearShownDropGroup(dragSession)

  if (started && moved) {
    suppressNextClick()
  }

  document.body.classList.remove('tab-bar-grabbing')

  if (!started) {
    // Treated as a click; let the regular click handler activate the tab.
    dragSession = null
    return
  }

  // Snap the dragged tab to its final slot with an animation, then commit
  // the reorder once the snap finishes. Other tabs are already shifted to
  // their target positions via offsets, so they'll stay put through the swap.
  const snapOffsets = getItemOffsets(computeReorderOffsets(rects, reorderedTabIds, gap))

  tabOffsets.value = snapOffsets
  draggingTabIds.value = new Set()
  settlingTabIds.value = new Set(tabIds)
  isSettling.value = true

  const sourceTab = tabsSnapshot.find(tab => tab.id === dragSession.tabId)
  const tabsById = new Map(tabs.value.map(tab => [tab.id, tab]))
  const groupChanges = sourceGroupId === undefined
    ? []
    : [...dropGroupIds].filter(([tabId, groupId]) => (tabsById.get(tabId)?.groupId ?? null) !== groupId)
  // The dropped tabs show their new group until the store has it
  if (groupChanges.length > 0) dropGroupPreview.value = new Map(groupChanges)
  pendingSettleReorder = {
    draggedItemIds,
    unitIds,
    indexShift,
    isPinned: sourceTab?.isPinned === true,
    groupChanges: groupChanges.length > 0 ? Object.fromEntries(groupChanges) : null,
    dropGroupPreview: dropGroupPreview.value,
    groupEndPreview: groupEndPreview.value
  }
  settleTimeoutId = window.setTimeout(() => {
    settleTimeoutId = null
    const pendingReorder = pendingSettleReorder
    pendingSettleReorder = null
    if (pendingReorder) {
      commitReorder(pendingReorder)
    }
  }, SETTLE_DURATION_MS / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed))

  dragSession = null
}

/**
 * Commit the reorder to the store, then reset transforms without animating
 * (so the elements don't jump from their offset positions back to 0).
 * @param {PendingReorder} pendingReorder
 * @param {boolean} [cleanupVisuals]
 */
async function commitReorder(pendingReorder, cleanupVisuals = true) {
  const reorderedTabIds = buildPendingTabOrder(pendingReorder)
  if (!tabOrderMatches(reorderedTabIds) || pendingReorder.groupChanges) {
    suppressTransitions.value = true
    const reordered = waitForTabOrder(reorderedTabIds)
    store.dispatch('reorderTabs', { tabIds: reorderedTabIds, groupChanges: pendingReorder.groupChanges })
    await reordered
  }
  // The store shows the dropped tabs in their group now. A newer drag may
  // already show its own.
  if (dropGroupPreview.value === pendingReorder.dropGroupPreview) dropGroupPreview.value = null
  if (groupEndPreview.value === pendingReorder.groupEndPreview) groupEndPreview.value = null

  if (cleanupVisuals) {
    tabOffsets.value = {}
    isSettling.value = false
    settlingTabIds.value = new Set()
  }

  nextTick(() => {
    requestAnimationFrame(() => {
      if (!dragSession?.deferPositionUpdates) {
        suppressTransitions.value = false
      }
    })
  })
}

/**
 * Apply a dropped drag to the current strip, which may have changed while the
 * dropped tabs settled.
 * @param {PendingReorder} pendingReorder
 * @returns {string[]} the complete tab order
 */
function buildPendingTabOrder(pendingReorder) {
  const units = buildDragUnits(stripItems.value, pendingReorder.draggedItemIds)
  const itemIdsByUnitId = new Map(units.map(unit => [unit.id, unit.itemIds]))
  const reorderedUnitIds = buildCurrentShiftedTabIds(
    units,
    pendingReorder.unitIds,
    pendingReorder.indexShift,
    pendingReorder.isPinned
  )
  return expandStripOrder(reorderedUnitIds.flatMap(unitId => itemIdsByUnitId.get(unitId)))
}

/**
 * Expand visible strip items back into the complete tab order. A group may
 * contain both pinned and unpinned tabs, so retain the visible order within
 * each pin partition and then restore the required pinned boundary.
 * @param {string[]} itemIds
 * @returns {string[]}
 */
function expandStripOrder(itemIds) {
  const itemById = new Map(stripItems.value.map(item => [item.id, item]))
  const tabById = new Map(tabs.value.map(tab => [tab.id, tab]))
  const expandedIds = itemIds.flatMap(itemId => itemById.get(itemId)?.tabIds ?? [])
  return [true, false].flatMap(isPinned => (
    expandedIds.filter(tabId => (tabById.get(tabId)?.isPinned === true) === isPinned)
  ))
}

/**
 * Wait until the main-process tab state update reaches the renderer.
 * @param {string[]} tabIds
 * @returns {Promise<void>}
 */
function waitForTabOrder(tabIds) {
  if (tabOrderMatches(tabIds)) {
    return Promise.resolve()
  }

  return new Promise((resolve) => {
    let timeoutId = null
    const stop = watch(tabs, (newTabs) => {
      if (newTabs.map(tab => tab.id).every((tabId, index) => tabId === tabIds[index])) {
        cleanup()
      }
    })

    function cleanup() {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId)
      }
      stop()
      resolve()
    }

    timeoutId = window.setTimeout(cleanup, REORDER_STATE_UPDATE_TIMEOUT_MS)
  })
}

/**
 * @param {string[]} tabIds
 * @returns {boolean}
 */
function tabOrderMatches(tabIds) {
  return tabs.value.length === tabIds.length &&
    tabs.value.every((tab, index) => tab.id === tabIds[index])
}

function handleDragPointerCancel() {
  cleanupDragListeners()
  document.body.classList.remove('tab-bar-grabbing')

  if (!dragSession) return

  clearShownDropGroup(dragSession)
  if (dragSession.started) {
    // Animate the dragged tab back to its slot; other offsets are already
    // shifted toward the proposed target, so animate them back to 0 too.
    tabOffsets.value = {}
    draggingTabIds.value = new Set()
    settlingTabIds.value = new Set(dragSession.tabIds)
    isSettling.value = true
    dropGroupPreview.value = null
    groupEndPreview.value = null

    settleTimeoutId = window.setTimeout(() => {
      settleTimeoutId = null
      isSettling.value = false
      settlingTabIds.value = new Set()
    }, SETTLE_DURATION_MS / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed))
  }

  dragSession = null
}

function cleanupDragListeners() {
  if (dragAnimationFrameId != null) {
    cancelAnimationFrame(dragAnimationFrameId)
    dragAnimationFrameId = null
  }
  dragAutoScroll.stop()
  window.removeEventListener('pointermove', handleDragPointerMove)
  window.removeEventListener('pointerup', handleDragPointerUp)
  window.removeEventListener('pointercancel', handleDragPointerCancel)
}

/**
 * If a settle animation is currently in progress, finish it immediately so a
 * new drag starts from a clean state.
 * @param {boolean} cancel
 * @returns {string[] | null}
 */
function finishSettle(cancel) {
  if (settleTimeoutId != null) {
    clearTimeout(settleTimeoutId)
    settleTimeoutId = null
  }
  const pendingReorder = pendingSettleReorder
  pendingSettleReorder = null
  const pendingTabOrder = pendingReorder ? buildPendingTabOrder(pendingReorder) : null
  if (cancel) {
    suppressTransitions.value = true
    tabOffsets.value = {}
    isSettling.value = false
    settlingTabIds.value = new Set()
    if (!pendingReorder) {
      dropGroupPreview.value = null
      groupEndPreview.value = null
      nextTick(() => {
        requestAnimationFrame(() => {
          if (!dragSession?.deferPositionUpdates) {
            suppressTransitions.value = false
          }
        })
      })
    }
  }
  if (pendingReorder) {
    commitReorder(pendingReorder, !cancel)
  }
  return pendingTabOrder
}

/**
 * Suppress the `click` event that would otherwise fire after a drag completes.
 */
function suppressNextClick() {
  const handler = (event) => {
    event.stopPropagation()
    event.preventDefault()
    window.removeEventListener('click', handler, true)
  }
  window.addEventListener('click', handler, true)
  // Safety net: drop the listener if no click ever fires (pointer released
  // outside the source element so no click event is dispatched).
  setTimeout(() => {
    window.removeEventListener('click', handler, true)
  }, 200)
}

// ===== Vertical tab bar resizing =====
const MIN_VERTICAL_TAB_BAR_WIDTH = 150
const MAX_VERTICAL_TAB_BAR_WIDTH = 400
const DEFAULT_VERTICAL_TAB_BAR_WIDTH = 220

let isResizingTabBar = false
/** @type {DOMRect | null} */
let resizeBarRect = null
/** @type {number | null} */
let resizeFrameId = null
/**
 * The width the current drag chose, or null before it moves
 * @type {number | null}
 */
let resizeWidth = null

function flushTabBarResize() {
  resizeFrameId = null
  if (resizeWidth !== null && resizeWidth !== store.getters.getVerticalTabBarWidth) {
    // The pointerup handler saves the result.
    store.dispatch('previewSetting', { settingId: 'verticalTabBarWidth', value: resizeWidth })
  }
}

/**
 * @param {PointerEvent} event
 */
function handleResizePointerDown(event) {
  if (event.button !== 0) return

  event.preventDefault()
  if (event.currentTarget instanceof Element && event.pointerId != null) {
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch {}
  }
  isResizingTabBar = true
  resizeBarRect = tabBarRef.value?.getBoundingClientRect() ?? null
  resizeWidth = null
  document.body.classList.add('tab-bar-resizing')
  window.addEventListener('pointermove', handleResizePointerMove)
  window.addEventListener('pointerup', handleResizePointerUp)
  window.addEventListener('pointercancel', handleResizePointerUp)
}

/**
 * @param {PointerEvent} event
 */
function handleResizePointerMove(event) {
  const rect = resizeBarRect ?? tabBarRef.value?.getBoundingClientRect()
  if (!rect) return

  const width = tabBarPosition.value === 'right'
    ? rect.right - event.clientX
    : event.clientX - rect.left
  resizeWidth = Math.round(
    Math.max(MIN_VERTICAL_TAB_BAR_WIDTH, Math.min(MAX_VERTICAL_TAB_BAR_WIDTH, width))
  )
  resizeFrameId ??= requestAnimationFrame(flushTabBarResize)
}

function handleResizePointerUp() {
  if (resizeFrameId !== null) {
    cancelAnimationFrame(resizeFrameId)
    flushTabBarResize()
  }
  const width = resizeWidth
  stopTabBarResize()
  if (width !== null) store.dispatch('updateVerticalTabBarWidth', width)
}

function stopTabBarResize() {
  if (!isResizingTabBar) return

  isResizingTabBar = false
  resizeBarRect = null
  resizeWidth = null
  if (resizeFrameId !== null) {
    cancelAnimationFrame(resizeFrameId)
    resizeFrameId = null
  }
  document.body.classList.remove('tab-bar-resizing')
  window.removeEventListener('pointermove', handleResizePointerMove)
  window.removeEventListener('pointerup', handleResizePointerUp)
  window.removeEventListener('pointercancel', handleResizePointerUp)
}

function resetTabBarWidth() {
  store.dispatch('updateVerticalTabBarWidth', DEFAULT_VERTICAL_TAB_BAR_WIDTH)
}

// ===== Tab actions =====
/**
 * @param {MouseEvent} event
 * @param {string} tabId
 */
function handleActivate(event, tabId) {
  if (event.shiftKey) {
    const anchorId = selectionAnchorId ?? store.getters.getActiveTabId ?? tabId
    const anchorIndex = tabs.value.findIndex(tab => tab.id === anchorId)
    const targetIndex = tabs.value.findIndex(tab => tab.id === tabId)
    if (anchorIndex !== -1 && targetIndex !== -1) {
      const [start, end] = [anchorIndex, targetIndex].sort((a, b) => a - b)
      setTabSelection(tabs.value.slice(start, end + 1).map(tab => tab.id))
      return
    }
  }

  if (event.ctrlKey || event.metaKey) {
    const nextSelection = new Set(selectedTabIds.value)
    if (nextSelection.size === 0) {
      const activeTabId = store.getters.getActiveTabId
      if (activeTabId) nextSelection.add(activeTabId)
    }
    if (nextSelection.has(tabId)) {
      nextSelection.delete(tabId)
    } else {
      nextSelection.add(tabId)
    }
    setTabSelection([...nextSelection])
    selectionAnchorId = nextSelection.size === 1 ? [...nextSelection][0] : tabId
    return
  }

  clearTabSelection()
  selectionAnchorId = tabId
  resetWheelSwitch()
  store.dispatch('activateTab', tabId)
}

/**
 * Activates a tab when the mouse button goes down. A press on one of several
 * selected tabs waits for the click, so dragging them keeps the selection.
 * @param {PointerEvent} event
 * @param {string} tabId
 */
function handlePress(event, tabId) {
  if (selectedTabIds.value.size > 1 && selectedTabIds.value.has(tabId)) return
  handleActivate(event, tabId)
}

function clearTabSelection() {
  setTabSelection([])
}

/**
 * @param {string[]} tabIds
 */
function setTabSelection(tabIds) {
  store.dispatch('setTabSelection', tabIds)
}

/**
 * @param {string} tabId
 */
async function closeTab(tabId) {
  const hasRemainingTabs = await store.dispatch('closeTab', tabId)
  if (!hasRemainingTabs) {
    window.close()
  }
}

/**
 * @param {MouseEvent} event
 * @param {string} tabId
 */
function handleMiddleClick(event, tabId) {
  if (event.button === 1) {
    if (event.ctrlKey) {
      window.ftElectron.tabs.runOrganizerAction('unload', [tabId])
    } else {
      closeTab(tabId)
    }
  }
}

/**
 * @param {EventTarget | null} target
 */
function isEmptyTabListArea(target) {
  return target != null && (
    target === dropZoneRef.value || target === tabsRowRef.value || target === tabsContentRef.value
  )
}

/**
 * Prevent the browser's middle-click scrolling mode in the empty tab-list area.
 * @param {MouseEvent} event
 */
function handleTabListMiddleMouseDown(event) {
  if (isEmptyTabListArea(event.target)) {
    event.preventDefault()
  }
}

/**
 * Create a tab when the empty tab-list area is middle-clicked.
 * @param {MouseEvent} event
 */
function handleTabListAuxClick(event) {
  if (event.button === 1 && isEmptyTabListArea(event.target)) {
    event.preventDefault()
    createNewTab()
  }
}

/**
 * The custom title bar makes the empty tab-list area a drag region, whose
 * clicks reach the window instead of the page.
 * @param {{ x: number, y: number }} point
 */
function handleTitleBarMiddleClick({ x, y }) {
  if (isEmptyTabListArea(document.elementFromPoint(x, y))) {
    createNewTab()
  }
}

function createNewTab() {
  store.dispatch('createTab', { makeActive: true })
}

// ===== Context menu =====
/**
 * @param {{ tabId: string | null, selectedTabIds?: string[], platformLinks?: Record<string, string>, groupId?: string, surface: 'tab' | 'tabBar' | 'tabGroup' | 'content' | 'subscriptionFeedTab', feedTab?: 'videos' | 'shorts' | 'live' | 'posts' | 'all' | 'feeds' | 'platforms' | null, isNewFeedTab?: boolean, hasNewContent?: boolean }} payload
 */
function updateContextMenuTab(payload) {
  window.ftElectron.tabs.setContextMenuTab({ ...payload, verticalLayout: vertical.value })
}

/**
 * @param {Element} target
 */
function updateContextMenuTarget(target) {
  const tabId = target.closest('.tab[data-tab-id]')?.dataset.tabId ?? null
  const contextMenuSelectedTabIds = getContextMenuSelectedTabIds(tabId)
  const newFeedTab = target.closest('[data-new-feed-tab], [data-new-feed-rss-tab], [data-new-feed-platforms-tab]')
  const rssFeedsTab = target.closest('[data-rss-feeds-tab], [data-new-feed-rss-tab]')
  const platformsTab = target.closest('[data-platforms-tab], [data-new-feed-platforms-tab]')
  const feedTab = target.closest('[data-subscription-feed-tab]')?.dataset.subscriptionFeedTab ??
    newFeedTab?.dataset.newFeedTab ?? (rssFeedsTab ? 'feeds' : platformsTab ? 'platforms' : null)
  const isTabBar = target.closest('.tabBar') != null
  const groupId = target.closest('.tabGroupHeader[data-group-id]')?.dataset.groupId
  updateContextMenuTab({
    tabId,
    selectedTabIds: contextMenuSelectedTabIds,
    platformLinks: getPlatformLinks(contextMenuSelectedTabIds),
    groupId,
    surface: tabId ? 'tab' : groupId ? 'tabGroup' : isTabBar ? 'tabBar' : feedTab ? 'subscriptionFeedTab' : 'content',
    feedTab,
    isNewFeedTab: newFeedTab != null,
    hasNewContent: (newFeedTab ?? rssFeedsTab ?? platformsTab)?.dataset.hasNewContent === 'true'
  })
}

/**
 * @param {PointerEvent} event
 */
function handleContextMenuPointerDown(event) {
  if (!isElectron || event.button !== 2 || !(event.target instanceof Element)) {
    return
  }

  updateContextMenuTarget(event.target)
}

/**
 * @param {MouseEvent} event
 */
function handleContextMenuEvent(event) {
  if (!isElectron || !(event.target instanceof Element)) {
    return
  }

  updateContextMenuTarget(event.target)
}

/**
 * The web addresses of the channels, playlists and categories of other
 * platforms that tabs show, which the main process can't tell from their routes.
 * @param {string[]} tabIds
 * @returns {Record<string, string>}
 */
function getPlatformLinks(tabIds) {
  return Object.fromEntries(tabIds.flatMap(tabId => {
    const url = getPlatformPageLink(store.getters.getTabById(tabId)?.route?.fullPath)
    return url ? [[tabId, url]] : []
  }))
}

/**
 * Preserve a multi-selection only when its context menu is opened from one of
 * the selected tabs. Right-clicking elsewhere starts a new single-tab target.
 * @param {string | null} tabId
 * @returns {string[]}
 */
function getContextMenuSelectedTabIds(tabId) {
  if (!tabId) return []
  if (selectedTabIds.value.size > 1 && selectedTabIds.value.has(tabId)) {
    return tabs.value.filter(tab => selectedTabIds.value.has(tab.id)).map(tab => tab.id)
  }
  clearTabSelection()
  selectionAnchorId = tabId
  return [tabId]
}

// ===== Lifecycle =====
onMounted(() => {
  if (isElectron) {
    document.addEventListener('pointerdown', handleContextMenuPointerDown, true)
    document.addEventListener('contextmenu', handleContextMenuEvent, true)
    removeActiveChangedListener = window.ftElectron.tabs.onActiveChanged((_isActive, activeTabId) => {
      dismissTabTooltips()
      clearTabSelection()
      handleWheelSwitchActiveChanged(activeTabId)
    })
    removeTitleBarMiddleClickListener = window.ftElectron.onTitleBarMiddleClick(handleTitleBarMiddleClick)
  }

  nextTick(() => {
    let observing = false
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        initialLayoutObserved = true
        clampTabsScroll()
        revealActiveTab()
      })

      if (tabsRowRef.value) {
        resizeObserver.observe(tabsRowRef.value)
        observing = true
      }

      if (dropZoneRef.value) {
        resizeObserver.observe(dropZoneRef.value)
        observing = true
      }
    }

    if (!observing) {
      clampTabsScroll()
      revealActiveTab()
    }
  })
})

// A reload ends the animation a dropped tab waits for.
const commitDroppedTabs = () => finishSettle(false)
window.addEventListener('pagehide', commitDroppedTabs)

onUnmounted(() => {
  if (isElectron) {
    document.removeEventListener('pointerdown', handleContextMenuPointerDown, true)
    document.removeEventListener('contextmenu', handleContextMenuEvent, true)
    updateContextMenuTab({ tabId: null, surface: 'content' })
    removeActiveChangedListener?.()
    removeActiveChangedListener = null
    removeTitleBarMiddleClickListener?.()
    removeTitleBarMiddleClickListener = null
  }

  cleanupDragListeners()
  window.removeEventListener('pagehide', commitDroppedTabs)
  if (settleTimeoutId != null) {
    clearTimeout(settleTimeoutId)
    settleTimeoutId = null
  }
  pendingSettleReorder = null

  stopTabBarResize()
  cancelScrollAnimation()
  resizeObserver?.disconnect()
  document.body.classList.remove('tab-bar-grabbing')
})

// ===== Scrollbar =====
const tabBarScrollPosition = computed(() => store.getters.getTabBarScrollPosition)

let scrollTarget = null
let scrollAnimationId = null
let resizeObserver = null
let removeActiveChangedListener = null
let removeTitleBarMiddleClickListener = null

function animateScroll() {
  const container = dropZoneRef.value
  if (!container || scrollTarget == null) {
    scrollAnimationId = null
    return
  }

  const diff = scrollTarget - container.scrollLeft
  if (Math.abs(diff) < 0.5) {
    container.scrollLeft = scrollTarget
    scrollTarget = null
    scrollAnimationId = null
    return
  }

  const previousScrollLeft = container.scrollLeft
  container.scrollLeft += diff * 0.25
  // Fractional UI scales can round an animation step to the current offset.
  if (container.scrollLeft === previousScrollLeft) {
    container.scrollLeft = scrollTarget
    scrollTarget = null
    scrollAnimationId = null
    return
  }
  scrollAnimationId = requestAnimationFrame(animateScroll)
}

function cancelScrollAnimation() {
  if (scrollAnimationId != null) {
    cancelAnimationFrame(scrollAnimationId)
    scrollAnimationId = null
  }

  if (dropZoneRef.value) {
    scrollTarget = dropZoneRef.value.scrollLeft
  }
}

/** @param {HTMLElement} container */
function getHorizontalScrollRange(container) {
  const maximumScroll = Math.max(0, tabsRowRef.value.scrollWidth - container.clientWidth)
  const direction = getComputedStyle(container).direction === 'rtl' ? -1 : 1
  return {
    min: Math.min(0, direction * maximumScroll),
    max: Math.max(0, direction * maximumScroll),
    direction
  }
}

// A mouse wheel notch is at least this many CSS pixels at the largest UI
// scale, see scrollSpeed.js. Touchpads and high-resolution wheels add up their
// smaller deltas to the same step.
const WHEEL_TAB_SWITCH_STEP = 40
// A pause this long starts a new wheel sequence.
const WHEEL_SEQUENCE_GAP_MS = 250

let wheelSwitchDelta = 0
let lastWheelSwitchEventTime = -Infinity
// The tab the wheel last switched to. The next notch can arrive before main
// reports it active, and must continue from it.
/** @type {string | null} */
let wheelSwitchTabId = null
// The wheel's activation requests main hasn't confirmed yet, in order. Main
// reporting any other tab active means something else switched tabs.
/** @type {string[]} */
let wheelPendingTabIds = []

function resetWheelSwitch() {
  wheelSwitchDelta = 0
  wheelSwitchTabId = null
  wheelPendingTabIds = []
}

/**
 * @param {string} activeTabId
 */
function handleWheelSwitchActiveChanged(activeTabId) {
  const index = wheelPendingTabIds.indexOf(activeTabId)
  if (index === -1) {
    resetWheelSwitch()
  } else {
    wheelPendingTabIds = wheelPendingTabIds.slice(index + 1)
  }
}

/**
 * Switches to the previous or next tab per wheel notch. It stops at either end
 * of the strip and skips the tabs of collapsed groups, which it doesn't show.
 * @param {WheelEvent} event
 */
function switchTabWithWheel(event) {
  if (event.timeStamp - lastWheelSwitchEventTime > WHEEL_SEQUENCE_GAP_MS) resetWheelSwitch()
  lastWheelSwitchEventTime = event.timeStamp

  const delta = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
    ? event.deltaY
    : Math.sign(event.deltaY) * WHEEL_TAB_SWITCH_STEP
  if (Math.sign(delta) !== Math.sign(wheelSwitchDelta)) wheelSwitchDelta = 0
  wheelSwitchDelta += delta
  if (Math.abs(wheelSwitchDelta) < WHEEL_TAB_SWITCH_STEP) return

  // One tab per event, however far a fast spin moves.
  const step = Math.sign(wheelSwitchDelta)
  wheelSwitchDelta = 0

  const currentTabs = tabs.value
  let index = currentTabs.findIndex(tab => tab.id === (wheelSwitchTabId ?? store.getters.getActiveTabId))
  if (index === -1) index = currentTabs.findIndex(tab => tab.id === store.getters.getActiveTabId)
  if (index === -1) return

  for (index += step; index >= 0 && index < currentTabs.length; index += step) {
    const tab = currentTabs[index]
    if (tabGroupById.value.get(tab.groupId)?.isCollapsed) continue

    wheelSwitchTabId = tab.id
    wheelPendingTabIds.push(tab.id)
    if (selectedTabIds.value.size > 0) clearTabSelection()
    selectionAnchorId = tab.id
    store.dispatch('activateTab', tab.id)
    return
  }
}

/**
 * @param {WheelEvent} event
 */
function handleWheel(event) {
  if (switchTabsWithMouseWheel.value && !event.ctrlKey && !event.metaKey) {
    if (!event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      event.preventDefault()
      switchTabWithWheel(event)
      return
    }

    // Shift+wheel scrolls the tabs instead. Chromium turns it into a
    // horizontal delta, which the vertical layout doesn't scroll natively.
    if (vertical.value && event.shiftKey) {
      event.preventDefault()
      dropZoneRef.value?.scrollBy({ top: event.deltaX || event.deltaY })
      return
    }
  }

  // The vertical layout relies on the container's native vertical scrolling.
  if (vertical.value) return

  const container = dropZoneRef.value
  if (!container) return

  const { min, max, direction } = getHorizontalScrollRange(container)
  // While every tab fits, the page scrolls instead.
  if (max - min <= 1) return

  event.preventDefault()

  const delta = event.deltaY ? event.deltaY * direction : event.deltaX

  if (scrollTarget == null) {
    scrollTarget = container.scrollLeft
  }
  scrollTarget = Math.max(min, Math.min(max, scrollTarget + delta))

  if (isElectron) {
    reportTabBarScroll(scrollTarget)
  }

  if (!scrollAnimationId) {
    scrollAnimationId = requestAnimationFrame(animateScroll)
  }
}

function handleScroll() {
  if (isElectron && !vertical.value && !scrollAnimationId) {
    scrollTarget = dropZoneRef.value.scrollLeft
    reportTabBarScroll(scrollTarget)
  }
  scheduleDragPositionUpdate()
}

// Apply the scroll position from main process state broadcasts, which restore
// it after a renderer reload, starting with the state present on mount, before
// the active tab is revealed. The main process only stores the offset this tab
// bar reports, so once it has reported one, every broadcast echoes an earlier
// report. Applied after the update that carries it, an echo would undo a newer
// scroll, such as revealing the tab that same update activates.
let hasReportedTabBarScroll = false

/** @param {number} position */
function reportTabBarScroll(position) {
  hasReportedTabBarScroll = true
  window.ftElectron.tabs.setTabBarScroll(position)
}

watch(tabBarScrollPosition, (newPosition) => {
  if (newPosition == null || vertical.value || hasReportedTabBarScroll) return
  // A freshly mounted tab strip already starts at scrollLeft 0; writing 0
  // synchronously on startup would force a full-document layout before paint.
  if (newPosition === 0 && scrollTarget == null) {
    scrollTarget = 0
    return
  }

  nextTick(() => {
    const container = dropZoneRef.value
    if (!container) return

    if (scrollAnimationId) {
      scrollTarget = newPosition
    } else {
      container.scrollLeft = newPosition
      scrollTarget = newPosition
    }
  })
}, { immediate: true })

function clampTabsScroll() {
  const container = dropZoneRef.value
  const row = tabsRowRef.value
  const content = tabsContentRef.value
  if (!container || !row || !content) return

  if (vertical.value) {
    // Strip items are `display: contents` wrappers without a box of their own.
    clampOverlayScrollTop(container, newTabButtonNextToTabs.value ? row : content.lastElementChild?.firstElementChild)
  } else {
    clampOverlayScrollLeft(container, row)
    if (scrollTarget != null) {
      const { min, max } = getHorizontalScrollRange(container)
      const clampedTarget = Math.max(min, Math.min(max, scrollTarget))
      if (scrollTarget !== clampedTarget) {
        scrollTarget = clampedTarget
        if (isElectron) reportTabBarScroll(scrollTarget)
      }
    }
  }
}

// Keep the active tab visible: the one a restored session starts with, once
// the tabs first lay out, every tab activated after that, such as from a
// keyboard shortcut or a new tab opening at the end of the strip, and the
// active tab after its group collapses or expands or the bar changes
// orientation.
const activeStripItemId = computed(() => stripItems.value.find(item => (
  item.type === 'tab' ? item.tab.isActive : item.isActive
))?.id ?? null)
let revealActiveTabPending = true
let initialLayoutObserved = false

function revealActiveTab() {
  if (!revealActiveTabPending) return

  const container = dropZoneRef.value
  const activeItem = tabsContentRef.value?.querySelector('.tabStripItem > .tabBarReorderItem.active')
  if (!container?.clientWidth || !container.clientHeight || !activeItem) return

  revealActiveTabPending = false
  cancelScrollAnimation()
  activeItem.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

// Switching between tabs of a collapsed group keeps the same strip item.
const activeTabId = computed(() => store.getters.getActiveTabId)

watch([activeTabId, activeStripItemId], () => {
  revealActiveTabPending = true
  revealActiveTab()
}, { flush: 'post' })

// Strip items change with every title, loading and playback update. The row's
// resize observer clamps a reduced scroll range after layout, where clamping
// here forced a layout of the tab bar for each of those updates.
watch(stripItems, () => {
  if (initialLayoutObserved || !resizeObserver) {
    revealActiveTab()
  }
}, { flush: 'post' })

// Taller tabs can push the active tab out of view.
watch(verticalTabHeight, () => {
  if (!vertical.value) return
  revealActiveTabPending = true
  revealActiveTab()
}, { flush: 'post' })

// The strip's New Tab button can cover the active tab when it appears, and
// shortens the scroll range when it goes away.
watch(newTabButtonNextToTabs, () => {
  clampTabsScroll()
  revealActiveTabPending = true
  revealActiveTab()
}, { flush: 'post' })

// A collapsed group's header content slides with its line when the group
// collapses or expands. Moving the strip into a column shifts it as well,
// which should not replay that slide, so the new layout gets its style with
// the transition turned off.
watch(vertical, () => {
  const groupContent = tabsContentRef.value?.querySelector('.tabGroupHeader > *')
  if (!groupContent || !tabBarRef.value) return
  tabBarRef.value.classList.add('switchingOrientation')
  getComputedStyle(groupContent).translate // eslint-disable-line no-unused-expressions
  tabBarRef.value.classList.remove('switchingOrientation')
}, { flush: 'post' })

watch(vertical, () => {
  cancelScrollAnimation()
  scrollTarget = null
  revealActiveTabPending = true
  nextTick(() => {
    clampTabsScroll()
    revealActiveTab()
  })
})

watch(tabs, (nextTabs) => {
  const currentIds = new Set(nextTabs.map(tab => tab.id))
  const nextSelection = new Set([...selectedTabIds.value].filter(tabId => currentIds.has(tabId)))
  if (nextSelection.size !== selectedTabIds.value.size) {
    setTabSelection([...nextSelection])
  }
  if (selectionAnchorId && !currentIds.has(selectionAnchorId)) {
    selectionAnchorId = null
  }
})
</script>

<style scoped src="./TabBar.css" />
