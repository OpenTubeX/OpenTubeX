<template>
  <div class="navigationActions">
    <div
      ref="itemPickerAnchorRef"
      class="itemPickerAnchor"
    >
      <FtButton
        :label="t('Settings.General Settings.Navigation.Add Item')"
        :icon="['fas', 'plus']"
        aria-haspopup="menu"
        :aria-expanded="itemPickerOpen"
        :aria-controls="itemPickerId"
        :disabled="availableItems.length === 0"
        @click="toggleItemPicker"
      />
      <div
        v-if="itemPickerOpen"
        :id="itemPickerId"
        class="itemPickerPopover"
        data-settings-escape-scope
        role="menu"
        tabindex="-1"
        :aria-label="t('Settings.General Settings.Navigation.Add Item')"
        @keydown.esc.stop="closeItemPicker(true)"
        @keydown.down.prevent="focusAdjacentPickerItem($event, 1)"
        @keydown.up.prevent="focusAdjacentPickerItem($event, -1)"
      >
        <div
          ref="itemPickerListRef"
          v-overlay-scrollbars
          class="itemPickerList"
          role="none"
        >
          <ul
            ref="itemPickerContentRef"
            class="itemPickerContent"
            role="none"
          >
            <li
              v-for="item in availableItems"
              :key="item.id"
              role="none"
            >
              <button
                type="button"
                class="itemPickerOption"
                role="menuitem"
                @click="addItem(item.id)"
              >
                <FtIcon
                  class="itemPickerIcon"
                  :icon="item.icon"
                  aria-hidden="true"
                />
                <bdi>{{ item.label }}</bdi>
              </button>
            </li>
          </ul>
        </div>
      </div>
    </div>
    <FtButton
      :label="t('KeyboardShortcutPrompt.Reset to Defaults')"
      :icon="['fas', 'arrow-rotate-left']"
      :disabled="isDefaultNavigation"
      theme="secondary"
      @click="resetItems"
    />
  </div>

  <ul
    v-if="selectedItems.length > 0"
    class="selectedItems"
  >
    <li
      v-for="(item, index) in selectedItems"
      :key="item.id"
      class="selectedItem"
      :data-navigation-item-id="item.id"
      :class="{ dragging: draggedItemId === item.id }"
      :style="rowStyle(item.id)"
    >
      <span
        class="dragHandle"
        aria-hidden="true"
        @dragstart.prevent
        @pointerdown="startPointerDrag($event, item.id)"
        @pointermove="movePointerDrag"
        @pointerup="endPointerDrag"
        @pointercancel="cancelPointerDrag"
        @lostpointercapture="cancelPointerDrag"
      >
        <FtIcon :icon="['fas', 'grip']" />
      </span>
      <FtIcon
        class="selectedItemIcon"
        :icon="item.icon"
        aria-hidden="true"
      />
      <span>{{ item.label }}</span>
      <div class="itemActions">
        <FtIconButton
          class="itemAction"
          :title="t('Home Page.Move section up', { section: item.label })"
          :disabled="index === 0"
          :icon="['fas', 'arrow-up']"
          theme="base-no-default"
          @click="moveItem(item.id, -1)"
        />
        <FtIconButton
          class="itemAction"
          :title="t('Home Page.Move section down', { section: item.label })"
          :disabled="index === selectedItems.length - 1"
          :icon="['fas', 'arrow-down']"
          theme="base-no-default"
          @click="moveItem(item.id, 1)"
        />
        <FtIconButton
          class="itemAction"
          :title="`${t('Search Bar.Remove')} ${item.label}`"
          :icon="['fas', 'xmark']"
          theme="base-no-default"
          @click="removeItem(item.id)"
        />
      </div>
    </li>
  </ul>
  <p
    class="reorderStatus"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    {{ reorderStatus }}
  </p>
  <div
    ref="fixedNavigationOptionsRef"
    class="fixedNavigationOptions"
  >
    <template v-if="props.layout === 'mobile'">
      <FtToggleSwitch
        :label="t('Settings.General Settings.Navigation.Hide Navigation Bar On Scroll')"
        :compact="true"
        :default-value="!alwaysShowNavigationBar"
        setting-key="alwaysShowNavigationBar"
        @change="store.dispatch('updateAlwaysShowNavigationBar', !$event)"
      />
      <FtToggleSwitch
        :label="t('Settings.General Settings.Navigation.Floating Navigation Bar')"
        :compact="true"
        :default-value="floatingNavigationBar"
        setting-key="floatingNavigationBar"
        @change="store.dispatch('updateFloatingNavigationBar', $event)"
      />
      <FtSelect
        class="navigationBarLabelsSelect"
        :placeholder="t('Settings.General Settings.Navigation.Navigation Bar Labels')"
        :value="navigationBarLabels"
        :select-names="navigationBarLabelNames"
        :select-values="NAVIGATION_BAR_LABEL_VALUES"
        :icon="['fas', 'font']"
        setting-key="navigationBarLabels"
        @change="store.dispatch('updateNavigationBarLabels', $event)"
      />
      <FtSelect
        v-if="showPhoneHistoryButtons"
        class="phoneHistoryButtonsSelect"
        :placeholder="t('Settings.General Settings.Navigation.Phone History Buttons.Phone History Buttons')"
        :value="phoneHistoryButtons"
        :select-names="phoneHistoryButtonNames"
        :select-values="PHONE_HISTORY_BUTTON_VALUES"
        :icon="['fas', 'arrow-right']"
        setting-key="phoneHistoryButtons"
        @change="store.dispatch('updatePhoneHistoryButtons', $event)"
      />
    </template>
    <FtToggleSwitch
      v-else
      :label="t('Settings.General Settings.Navigation.Show Active Subscriptions')"
      :compact="true"
      :default-value="!hideActiveSubscriptions"
      setting-key="hideActiveSubscriptions"
      @change="store.dispatch('updateHideActiveSubscriptions', !$event)"
    />
  </div>
</template>

<script setup>
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import FtButton from '../FtButton/FtButton.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { listenForOutsidePress } from '../../helpers/outsidePress'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { useOrderedItemReorder } from '../../composables/useOrderedItemReorder'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { usesCapacitorTabletLayout } from '../../helpers/capacitorLayout'
import { useSettingsOverlay } from '../../composables/useSettingsOverlay'
import { moveItemByVisibleOffset } from '../../../orderedItems'
import {
  DEFAULT_NAVIGATION_ITEMS,
  NAVIGATION_ITEM_DEFINITIONS,
} from '../../../navigationItems'

const props = defineProps({
  // The navigation the preview shows, whose options are listed.
  layout: {
    type: String,
    default: 'desktop',
    validator: value => ['desktop', 'mobile'].includes(value)
  }
})

const { locale, t } = useI18n()
const route = useRoute()
const router = useRouter()
const itemPickerOpen = ref(false)
const reorderStatus = ref('')
const itemPickerId = `navigation-item-picker-${useId().replaceAll(':', '')}`
const itemPickerAnchorRef = useTemplateRef('itemPickerAnchorRef')
const itemPickerListRef = useTemplateRef('itemPickerListRef')
const itemPickerContentRef = useTemplateRef('itemPickerContentRef')
const fixedNavigationOptionsRef = useTemplateRef('fixedNavigationOptionsRef')
let itemPickerResizeObserver = null
let navigationResizeObserver = null
const settingsOverlayActive = useSettingsOverlay(closeItemPicker)

const catalog = computed(() => NAVIGATION_ITEM_DEFINITIONS
  .filter(item => (!item.requiresLocalApi || process.env.SUPPORTS_LOCAL_API) && (!item.requiresYtDlp || supportsYtDlp))
  // Turned off, the Twitch page can't be added either
  .filter(item => item.id !== 'twitch' || store.getters.getEnableTwitchPage)
  .filter(item => item.id !== 'notes' || store.getters.getEnableTimestampNotes)
  .map(item => ({
    ...item,
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    label: t(item.labelKey),
  })))
const catalogById = computed(() => new Map(catalog.value.map(item => [item.id, item])))
const navigationItems = computed(() => store.getters.getNavigationItems)
const hideActiveSubscriptions = computed(() => store.getters.getHideActiveSubscriptions)
const alwaysShowNavigationBar = computed(() => store.getters.getAlwaysShowNavigationBar)
const NAVIGATION_BAR_LABEL_VALUES = ['all', 'active', 'none']
const navigationBarLabels = computed(() => store.getters.getNavigationBarLabels)
const navigationBarLabelNames = computed(() => [
  t('Settings.General Settings.Navigation.All Labels'),
  t('Settings.General Settings.Navigation.Current Page Label'),
  t('Settings.General Settings.Navigation.No Labels'),
])
const floatingNavigationBar = computed(() => store.getters.getFloatingNavigationBar)
// The phone layout hides the history arrows to save space, since the system
// Back gesture goes back. Tablets and desktop windows always show them, so
// only the phone layout offers the choice.
const automaticTabletViewport = usePhoneLayout('(min-width: 768px)')
const showPhoneHistoryButtons = computed(() => !!process.env.IS_CAPACITOR && !store.getters.getTvLayout &&
  !usesCapacitorTabletLayout(store.getters.getCapacitorLayoutMode, automaticTabletViewport.value))
const PHONE_HISTORY_BUTTON_VALUES = ['none', 'forward', 'both']
const phoneHistoryButtons = computed(() => store.getters.getPhoneHistoryButtons)
const phoneHistoryButtonNames = computed(() => [
  t('Settings.General Settings.Navigation.Phone History Buttons.Hidden'),
  t('Settings.General Settings.Navigation.Phone History Buttons.Forward Only'),
  t('Settings.General Settings.Navigation.Phone History Buttons.Back and Forward'),
])
const isDefaultNavigation = computed(() => (
  navigationItems.value.length === DEFAULT_NAVIGATION_ITEMS.length &&
  navigationItems.value.every((id, index) => id === DEFAULT_NAVIGATION_ITEMS[index])
))
const selectedItems = computed(() => navigationItems.value
  .map(id => catalogById.value.get(id))
  .filter(item => item != null))
const availableItems = computed(() => catalog.value
  .filter(item => !navigationItems.value.includes(item.id))
  .toSorted((left, right) => left.label.localeCompare(right.label, locale.value)))

async function toggleItemPicker() {
  if (!settingsOverlayActive.value) return
  if (itemPickerOpen.value) {
    closeItemPicker()
    return
  }

  itemPickerOpen.value = true
  await nextTick()
  if (!settingsOverlayActive.value || !itemPickerOpen.value) return
  itemPickerListRef.value?.querySelector('.itemPickerOption')?.focus()
}

function closeItemPicker(restoreFocus = false) {
  itemPickerOpen.value = false
  if (restoreFocus) {
    nextTick(() => {
      if (settingsOverlayActive.value) itemPickerAnchorRef.value?.querySelector('button')?.focus()
    })
  }
}

function focusAdjacentPickerItem(event, offset) {
  const options = Array.from(itemPickerListRef.value?.querySelectorAll('.itemPickerOption') ?? [])
  const currentIndex = options.indexOf(event.target.closest('.itemPickerOption'))
  if (currentIndex === -1 || options.length === 0) return

  options[(currentIndex + offset + options.length) % options.length].focus()
}

function closeItemPickerFromOutside(event) {
  if (!itemPickerOpen.value || itemPickerAnchorRef.value?.contains(event.target)) return
  closeItemPicker()
}

function clampItemPickerScroll() {
  if (itemPickerListRef.value !== null && itemPickerContentRef.value !== null) {
    clampOverlayScrollTop(itemPickerListRef.value, itemPickerContentRef.value)
  }
}

function stopObservingItemPicker() {
  itemPickerResizeObserver?.disconnect()
  itemPickerResizeObserver = null
}

function clampNavigationScroll() {
  const content = fixedNavigationOptionsRef.value?.parentElement
  const scroller = content?.closest('.customizerEditorScroll')
  if (scroller) clampOverlayScrollTop(scroller, content)
}

watch(fixedNavigationOptionsRef, (options) => {
  navigationResizeObserver?.disconnect()
  navigationResizeObserver = null
  if (!options) return

  navigationResizeObserver = new ResizeObserver(clampNavigationScroll)
  navigationResizeObserver.observe(options.parentElement)
  navigationResizeObserver.observe(options.closest('.customizerEditorScroll'))
  clampNavigationScroll()
})

watch(itemPickerOpen, async (isOpen) => {
  stopObservingItemPicker()
  if (!isOpen) return

  await nextTick()
  if (!settingsOverlayActive.value || !itemPickerOpen.value || itemPickerListRef.value === null || itemPickerContentRef.value === null) return

  itemPickerResizeObserver = new ResizeObserver(clampItemPickerScroll)
  itemPickerResizeObserver.observe(itemPickerListRef.value)
  itemPickerResizeObserver.observe(itemPickerContentRef.value)
  clampItemPickerScroll()
})

let stopOutsidePress = null
onMounted(() => { stopOutsidePress = listenForOutsidePress(closeItemPickerFromOutside) })
onBeforeUnmount(() => {
  stopObservingItemPicker()
  navigationResizeObserver?.disconnect()
  stopOutsidePress?.()
})

async function updateItems(items) {
  const saved = await store.dispatch('updateNavigationItems', items)

  // A failed re-add can roll back to a persisted list without Home.
  if (store.getters.getNavigationItems.includes('home')) return saved
  if (process.env.IS_ELECTRON) {
    await store.dispatch('redirectHomeTabsToLandingPage')
  } else if (route.path === '/home') {
    await router.replace({ path: `/${store.getters.getLandingPage}` })
  }
  return saved
}

async function addItem(itemId) {
  if (!availableItems.value.some(item => item.id === itemId)) return

  await updateItems([...navigationItems.value, itemId])
  await nextTick()
  clampItemPickerScroll()
  const nextOption = itemPickerListRef.value?.querySelector('.itemPickerOption')
  if (nextOption) {
    nextOption.focus()
  } else {
    closeItemPicker(true)
  }
}

function removeItem(itemId) {
  return updateItems(navigationItems.value.filter(id => id !== itemId))
}

function announceItemMoved(itemId, position) {
  const item = catalogById.value.get(itemId)
  reorderStatus.value = t('Home Page.Section moved', {
    section: item?.label ?? itemId,
    position: position + 1,
    total: navigationItems.value.length,
  })
}

function moveItem(itemId, offset) {
  const visibleItems = selectedItems.value.map(item => item.id)
  const targetIndex = visibleItems.indexOf(itemId) + offset
  const reordered = moveItemByVisibleOffset(
    navigationItems.value,
    visibleItems,
    itemId,
    offset
  )
  if (reordered === navigationItems.value) return

  updateItems(reordered)
  announceItemMoved(itemId, targetIndex)
}

const {
  draggedItemId,
  rowStyle,
  startPointerDrag,
  movePointerDrag,
  endPointerDrag,
  cancelPointerDrag,
} = useOrderedItemReorder({
  items: navigationItems,
  rowSelector: '.selectedItem',
  itemIdAttribute: 'data-navigation-item-id',
  updateItems,
  announceMoved: announceItemMoved,
})

function resetItems() {
  return updateItems([...DEFAULT_NAVIGATION_ITEMS])
}
</script>

<style scoped>
.navigationActions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  inline-size: 100%;
  justify-content: center;
  margin-block-end: 20px;
  margin-inline: auto;
  max-inline-size: 720px;
  position: relative;
}

.itemPickerPopover {
  /* The list reaches through the padding, so its scrollbar sits at the edge. */
  --item-picker-padding: 12px;

  background: var(--card-bg-color);
  border: 1px solid var(--divider-color);
  border-radius: var(--shape-corner-large);
  box-shadow: 0 8px 24px rgb(0 0 0 / 35%);
  box-sizing: border-box;
  inline-size: min(520px, 100%);
  inset-block-start: calc(100% + 8px);
  inset-inline-start: 50%;
  padding: var(--item-picker-padding);
  position: absolute;
  translate: -50% 0;
  z-index: 20;
}

.itemPickerList {
  max-block-size: min(50vb, 20rem);
  margin-inline-end: calc(-1 * var(--item-picker-padding));
  padding-inline-end: var(--item-picker-padding);
  overflow-y: auto;
}

.itemPickerContent {
  list-style: none;
  margin: 0;
  padding: 0;
}

.itemPickerOption {
  align-items: center;
  background: transparent;
  border: 0;
  border-radius: var(--shape-corner-extra-small);
  color: inherit;
  cursor: pointer;
  display: flex;
  font: inherit;
  gap: 10px;
  inline-size: 100%;
  min-block-size: 44px;
  padding-block: 8px;
  padding-inline: 12px;
  text-align: start;
  user-select: none;
}

.itemPickerOption:hover,
.itemPickerOption:focus-visible {
  background: var(--dropdown-item-hover-color);
  color: var(--dropdown-item-hover-text-color);
}

.itemPickerIcon {
  block-size: 16px;
  flex: 0 0 16px;
  inline-size: 16px;
  opacity: 0.6;
}

/* Rows form one segmented group: large outer corners, tight inner ones.
   A dragged row lifts out of the group with fully rounded corners. */
.selectedItems {
  display: grid;
  gap: 2px;
  inline-size: 100%;
  list-style: none;
  margin-block: 0;
  margin-inline: auto;
  max-inline-size: 720px;
  padding: 0;
}

.selectedItem,
.fixedNavigationOptions {
  --reorder-row-color: color-mix(in srgb, var(--primary-text-color) 6%, var(--card-bg-color));
  --icon-button-hover-color: color-mix(in srgb, var(--primary-text-color) 12%, transparent);
  --icon-button-hover-text-color: var(--primary-text-color);

  align-items: center;
  background: var(--reorder-row-color);
  min-block-size: 56px;
  user-select: none;
}

.selectedItem {
  border-radius: var(--shape-corner-extra-small);
  display: grid;
  grid-template-columns: 44px 24px minmax(0, 1fr) auto;
  padding-inline-end: 8px;
  position: relative;
  transition: border-radius var(--motion-fast-spatial);
}

.selectedItem:first-child {
  border-start-start-radius: var(--shape-corner-large-increased);
  border-start-end-radius: var(--shape-corner-large-increased);
}

.selectedItem:last-child {
  border-end-start-radius: var(--shape-corner-large-increased);
  border-end-end-radius: var(--shape-corner-large-increased);
}

.selectedItem.dragging {
  border-radius: var(--shape-corner-large-increased);
}

.navigationBarLabelsSelect,
.phoneHistoryButtonsSelect {
  /* Fill the row, so the long label stays readable. */
  inline-size: auto;
  margin-block: 16px 8px;
  margin-inline: 8px;
}

.fixedNavigationOptions {
  align-items: stretch;
  border-radius: var(--shape-corner-large-increased);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  inline-size: 100%;
  margin-block: 8px 20px;
  margin-inline: auto;
  max-inline-size: 720px;
  padding-block: 8px;
  padding-inline: 12px;
}

.dragHandle {
  touch-action: none;
  align-items: center;
  align-self: stretch;
  color: var(--secondary-text-color);
  cursor: grab;
  display: flex;
  inline-size: 44px;
  justify-content: center;
}

.dragHandle:active {
  cursor: grabbing;
}

.selectedItemIcon {
  align-items: center;
  block-size: 20px;
  color: var(--secondary-text-color);
  display: flex;
  inline-size: 20px;
  justify-content: center;
}

.itemActions {
  align-items: center;
  align-self: stretch;
  display: flex;
}

.reorderStatus {
  block-size: 1px;
  clip-path: inset(50%);
  inline-size: 1px;
  overflow: hidden;
  position: absolute;
  white-space: nowrap;
}

</style>
