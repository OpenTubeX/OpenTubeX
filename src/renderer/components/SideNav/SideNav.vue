<template>
  <FtFlexBox
    class="sideNav"
    :class="[{ opened: isOpen, expanded: isOpen || props.forceExpanded, scrollHidden: scrollHidden || softwareKeyboardOpen, keyboardHidden: softwareKeyboardOpen, compactLabels: compactNavigationLabels, activeLabelOnly: navigationBarLabels === 'active', highlightTransitionsDisabled, layoutTransitionsDisabled }, applyHiddenLabels]"
    data-tutorial="navigation"
    role="navigation"
    @focusin="resetScrollVisibility"
  >
    <div
      ref="innerRef"
      v-overlay-scrollbars
      class="inner"
      :class="applyHiddenLabels"
    >
      <router-link
        v-for="(item, index) in visibleNavigationItems"
        :key="item.id"
        class="navOption mobileNavItem"
        :class="{
          topNavOption: index === 0,
          mobileHidden: !mobilePrimaryItemIds.has(item.id),
        }"
        role="button"
        :to="`/${item.id}`"
        :title="item.id === 'history' ? historyTitle : item.label"
        :aria-label="item.label"
        @pointerdown="item.id === 'subscriptions' && startSubscriptionsHold($event)"
      >
        <div class="thumbnailContainer">
          <FtIcon
            :icon="item.icon"
            class="navIcon"
            :class="applyNavIconExpand"
          />
        </div>
        <NavLabel
          :label="item.label"
          :short-label="item.shortLabel"
        />
      </router-link>
      <SideNavMoreOptions
        v-if="showMobileMore"
        :items="mobileOverflowItems"
        :pinned-items="mobilePinnedItems"
        :reorder-status="reorderStatus"
        :class="{ compactLabels: compactNavigationLabels }"
        @move-pinned="movePinned"
        @refresh-subscriptions="refreshSubscriptionsInBackground"
      />
      <hr>
      <div
        v-if="pinnedPlaylists.length > 0"
        class="mobileHidden pinnedPlaylists"
        @pointerdown.capture="startPlaylistDrag"
        @touchmove="holdPlaylistDrag"
      >
        <router-link
          v-for="playlist in pinnedPlaylists"
          :key="playlist._id"
          :to="{ path: `/playlist/${playlist._id}`, query: { playlistType: 'user' } }"
          :data-tab-title="playlist.playlistName"
          :data-pinned-id="playlist._id"
          class="navChannel channelLink"
          :title="playlist.playlistName"
          role="button"
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          @keydown="movePinnedWithKeyboard($event, pinnedPlaylistReorder)"
        >
          <div class="thumbnailContainer">
            <FtRetryImage
              v-if="pinnedPlaylistThumbnail(playlist) != null"
              :fallback-icon="['fas', 'list']"
              class="channelThumbnail playlistThumbnail"
              :class="{ blur: blurThumbnails }"
              height="35"
              width="35"
              loading="lazy"
              :src="pinnedPlaylistThumbnail(playlist)"
              sizes="35px"
              :alt="isOpen ? '' : playlist.playlistName"
            />
            <FtIcon
              v-else
              class="channelThumbnail noThumbnail playlistThumbnail"
              :icon="['fas', 'list']"
            />
          </div>
          <p
            v-if="isOpen"
            class="navLabel"
            dir="auto"
          >
            {{ playlist.playlistName }}
          </p>
        </router-link>
        <hr v-if="pinnedChannels.length > 0 || !hideActiveSubscriptions">
      </div>
      <div
        v-if="pinnedChannels.length > 0"
        class="mobileHidden pinnedChannels"
        @pointerdown.capture="startChannelDrag"
        @touchmove="holdChannelDrag"
      >
        <component
          :is="enableChannelLinks ? 'router-link' : 'span'"
          v-for="channel in pinnedChannels"
          :key="channel.id"
          :to="channel.route"
          :data-tab-title="channel.name"
          :data-pinned-id="channel.id"
          :class="enableChannelLinks ? '' : 'disabledIcon'"
          class="navChannel channelLink mobileHidden"
          :title="channel.name"
          :aria-label="channel.name"
          :role="enableChannelLinks ? 'button' : undefined"
          :aria-keyshortcuts="enableChannelLinks ? 'Alt+ArrowUp Alt+ArrowDown' : undefined"
          @keydown="movePinnedWithKeyboard($event, pinnedChannelReorder)"
        >
          <div
            class="thumbnailContainer"
          >
            <FtRetryImage
              v-if="channel.thumbnail != null"
              :fallback-icon="['fas', 'circle-user']"
              class="channelThumbnail"
              height="35"
              width="35"
              loading="lazy"
              :src="channel.thumbnail"
              :alt="isOpen ? '' : channel.name"
            />
            <FtIcon
              v-else
              class="channelThumbnail noThumbnail"
              :icon="['fas', 'circle-user']"
            />
          </div>
          <p
            v-if="isOpen"
            class="navLabel"
            dir="auto"
          >
            {{ channel.name }}
          </p>
        </component>
        <hr v-if="!hideActiveSubscriptions">
      </div>
      <div
        v-if="!hideActiveSubscriptions"
        class="mobileHidden"
      >
        <!-- The navigation renders again when a watch page collapses it, which
             must not render every subscribed channel again with it. -->
        <component
          :is="enableChannelLinks ? 'router-link' : 'span'"
          v-for="channel in displayedActiveSubscriptions"
          :key="channel.id"
          v-memo="[channel.id, channel.name, channel.thumbnail, isOpen, enableChannelLinks]"
          :to="`/channel/${channel.id}`"
          :data-tab-title="channel.name"
          :class="enableChannelLinks ? '' : 'disabledIcon'"
          class="navChannel channelLink mobileHidden"
          :title="channel.name"
          :role="enableChannelLinks ? 'button' : undefined"
        >
          <div
            class="thumbnailContainer"
          >
            <FtRetryImage
              v-if="channel.thumbnail != null"
              :fallback-icon="['fas', 'circle-user']"
              class="channelThumbnail"
              height="35"
              width="35"
              loading="lazy"
              :src="channel.thumbnail"
              :alt="isOpen ? '' : channel.name"
            />
            <FtIcon
              v-else
              class="channelThumbnail noThumbnail"
              :icon="['fas', 'circle-user']"
            />
          </div>
          <p
            v-if="isOpen"
            class="navLabel"
            dir="auto"
          >
            {{ channel.name }}
          </p>
        </component>
        <div
          v-if="hasMoreActiveSubscriptions"
          :key="activeSubscriptionLimit"
          v-observe-visibility="{
            callback: onActiveSubscriptionsVisibilityChanged
          }"
          class="subscriptionLoadSentinel"
          aria-hidden="true"
        />
      </div>
    </div>
    <FtPrompt
      v-if="subscriptionsHoldRefresh?.showRefreshWarning.value"
      theme="readable-width"
      :label="$t('Subscriptions.New Feed Refresh Warning Title')"
      :extra-labels="[
        $t('Subscriptions.New Feed Refresh Warning', { count: subscriptionsHoldRefresh.activeSubscriptionIds.value.size }, subscriptionsHoldRefresh.activeSubscriptionIds.value.size),
        $t('Confirmations.Settings Hint')
      ]"
      :option-names="[$t('Yes'), $t('No'), $t('Confirmations.Never Ask Again')]"
      :option-values="['refresh', 'cancel', 'neverAskAgain']"
      :option-icons="[['fas', 'arrows-rotate'], ['fas', 'xmark'], ['fas', 'eye-slash']]"
      autosize
      @click="subscriptionsHoldRefresh.handleRefreshWarning"
    />
    <!-- A plain live region, as pages own the status role. -->
    <p
      class="pinReorderStatus"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ reorderStatus }}
    </p>
  </FtFlexBox>
</template>

<script setup>
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtRetryImage from '../FtRetryImage.vue'
import NavLabel from './NavLabel.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, effectScope, nextTick, onBeforeUnmount, onMounted, onUpdated, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { ObserveVisibility as vObserveVisibility } from 'vue-observe-visibility'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import SideNavMoreOptions from '../SideNavMoreOptions/SideNavMoreOptions.vue'

import store from '../../store/index'

import { youtubeImageUrlToInvidious } from '../../helpers/api/invidious-image-url'
import { filterAvailableNavigationItems } from '../../../navigationAvailability'
import { getVideoThumbnailUrl, localizeAndAddKeyboardShortcutToActionTitle } from '../../helpers/utils'
import { getConfiguredKeyboardShortcuts } from '../../../constants'
import { NAVIGATION_ITEM_DEFINITIONS } from '../../../navigationItems'
import { getPlatformChannelRoute } from '../../../platforms/index'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { createMobileNavigationScroll, lastScrollPosition, mobileNavigationMinimizePreview, readScrollPosition } from '../../helpers/mobileNavigationScroll'
import { softwareKeyboardOpen } from '../../helpers/phoneViewport'
import { getTabNavigationService } from '../../tabs/TabNavigationService'
import { sortSubscribedChannels } from '../../helpers/subscription-groups'
import { useGridReorder } from '../../composables/useGridReorder'
import { moveItemToRenderedOrder } from '../../../orderedItems'
import { usePointerHold } from '../../composables/usePointerHold'
import { lightHaptic } from '../../helpers/mobileHaptics.js'

const { locale, t } = useI18n()
const appKeyboardShortcuts = computed(() => getConfiguredKeyboardShortcuts(
  store.getters.getKeyboardShortcuts
).APP.GENERAL)

const SUPPORTS_LOCAL_API = process.env.SUPPORTS_LOCAL_API
const activeSubscriptionsPerPage = 50

const props = defineProps({
  forceExpanded: {
    type: Boolean,
    default: false
  }
})

const route = useRoute()
const highlightTransitionsDisabled = ref(false)
watch(() => route.fullPath, (_route, _previousRoute, onCleanup) => {
  // Tab switches project the route before updating the presented tab. Suppress
  // only that highlight update, keeping interaction feedback during slow mounts.
  highlightTransitionsDisabled.value = getTabNavigationService().isPresentingRoute(route.fullPath)
  if (!highlightTransitionsDisabled.value) return

  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      highlightTransitionsDisabled.value = false
    })
  })
  onCleanup(() => cancelAnimationFrame(frame))
}, { flush: 'sync' })

/** @type {import('vue').ComputedRef<boolean>} */
const isOpen = computed(() => {
  return store.getters.getIsSideNavOpen
})

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => {
  return store.getters.getBackendFallback
})

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => {
  return store.getters.getBackendPreference
})

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => {
  return store.getters.getCurrentInvidiousInstanceUrl
})

/** @type {import('vue').ComputedRef<object>} */
const activeProfile = computed(() => {
  return store.getters.getActiveProfile
})

// Channels of other platforms only have pages where yt-dlp plays their media
const pinnedChannels = computed(() => store.getters.getPinnedChannels.flatMap(channel => {
  channel = { ...channel, ...store.getters.getPinnedChannelMetadata[channel.id] }
  if (channel.platform) {
    return supportsYtDlp ? [{ ...channel, route: getPlatformChannelRoute(channel.platform, channel.channelId) }] : []
  }
  let thumbnail = channel.thumbnail?.replace(/=s\d+/, '=s35')
  if (backendPreference.value === 'invidious') {
    thumbnail = youtubeImageUrlToInvidious(thumbnail, currentInvidiousInstanceUrl.value)
  }
  return [{ ...channel, thumbnail, route: { path: `/channel/${channel.id}` } }]
}))

const activeSubscriptions = computed(() => {
  const instanceUrl = backendPreference.value === 'invidious' ? currentInvidiousInstanceUrl.value : null

  // Only copy the displayed fields: a deep copy would track every nested
  // channel setting and rerun this for unrelated subscription updates.
  const subscriptions = activeProfile.value.subscriptions.map(({ id, name, thumbnail }) => {
    // Change thumbnail size to 35x35, as that's the size we display it
    // so we don't need to download a bigger image (the default is 176x176)
    thumbnail = thumbnail?.replace(/=s\d+/, '=s35')
    if (instanceUrl !== null) thumbnail = youtubeImageUrlToInvidious(thumbnail, instanceUrl)
    return { id, name, thumbnail }
  })

  // Follow the order of the Channels page, so it can be arranged there.
  const sortedSubscriptions = sortSubscribedChannels(
    subscriptions,
    store.getters.getSubscribedChannelsSortBy,
    store.getters.getSubscribedChannelsCustomOrderList,
    new Intl.Collator([locale.value, 'en'], { sensitivity: 'base', numeric: true })
  )

  const pinnedIds = new Set(store.getters.getPinnedChannels.map(channel => channel.id))
  return sortedSubscriptions.filter(channel => !pinnedIds.has(channel.id))
})

const activeSubscriptionLimit = ref(activeSubscriptionsPerPage)

const displayedActiveSubscriptions = computed(() => {
  return activeSubscriptions.value.slice(0, activeSubscriptionLimit.value)
})

const hasMoreActiveSubscriptions = computed(() => {
  return displayedActiveSubscriptions.value.length < activeSubscriptions.value.length
})

function onActiveSubscriptionsVisibilityChanged(isVisible) {
  if (isVisible) {
    activeSubscriptionLimit.value += activeSubscriptionsPerPage
  }
}

// Pins keep their own order, which the navigation arranges like pinned channels.
const pinnedPlaylists = computed(() => {
  const pinnedIds = store.getters.getPinnedPlaylistIds
  if (pinnedIds.length === 0) return []
  const playlists = new Map(store.getters.getAllPlaylists.map(playlist => [playlist._id, playlist]))
  return pinnedIds.map(id => playlists.get(id)).filter(playlist => playlist != null)
})

function pinnedPlaylistThumbnail(playlist) {
  const thumbnailPreference = store.getters.getThumbnailPreference
  if (thumbnailPreference === 'hidden') return null
  if (playlist.customThumbnail) return playlist.customThumbnail
  const videoId = playlist.videos[0]?.videoId
  if (videoId == null) return null
  return getVideoThumbnailUrl(videoId, backendPreference.value, currentInvidiousInstanceUrl.value, thumbnailPreference)
}

const blurThumbnails = computed(() => store.getters.getBlurThumbnails)

// ===== Reordering pins =====
const reorderStatus = ref('')

/**
 * @template T
 * @param {object} options
 * @param {import('vue').ComputedRef<{ id: string, label: string }[]>} options.rendered
 * @param {(item: T) => string} options.getId
 * @param {(update: (items: T[]) => T[]) => Promise<boolean>} options.update
 */
function createPinReorder({ rendered, getId, update }) {
  /**
   * Moves the pin next to its new rendered neighbors in the saved list, which
   * can hold pins that this window does not show, such as deleted playlists.
   * @param {string} id
   * @param {string[]} order
   */
  async function move(id, order) {
    // The edit runs again on the saved value, where another window's edit can reject the move.
    let moved = false
    const saved = await update(items => {
      const result = moveItemToRenderedOrder(items, getId, id, order)
      moved = result !== items
      return result
    })
    const items = rendered.value
    const position = items.findIndex(item => item.id === id)
    if (!saved || !moved || position === -1) return
    reorderStatus.value = t('Home Page.Section moved', {
      section: items[position].label,
      position: position + 1,
      total: items.length,
    })
  }
  return { rendered, move }
}

const pinnedPlaylistReorder = createPinReorder({
  rendered: computed(() => pinnedPlaylists.value.map(playlist => ({ id: playlist._id, label: playlist.playlistName }))),
  getId: id => id,
  update: update => store.dispatch('updatePinnedPlaylistIds', update),
})

const pinnedChannelReorder = createPinReorder({
  rendered: computed(() => pinnedChannels.value.map(channel => ({ id: channel.id, label: channel.name }))),
  getId: channel => channel.id,
  update: update => store.dispatch('updatePinnedChannels', update),
})

const { onPointerDown: startPlaylistDrag, onTouchMove: holdPlaylistDrag } = useGridReorder({
  itemSelector: '.navChannel',
  handleSelector: '.navChannel',
  getId: item => item.dataset.pinnedId,
  commit: pinnedPlaylistReorder.move,
  clickableHandles: true,
})

const { onPointerDown: startChannelDrag, onTouchMove: holdChannelDrag } = useGridReorder({
  itemSelector: '.navChannel',
  handleSelector: '.navChannel',
  getId: item => item.dataset.pinnedId,
  commit: pinnedChannelReorder.move,
  clickableHandles: true,
})

/**
 * Moves from the phone's More sheet.
 * @param {'playlist' | 'channel'} group
 * @param {string} id
 * @param {string[]} order
 */
function movePinned(group, id, order) {
  (group === 'playlist' ? pinnedPlaylistReorder : pinnedChannelReorder).move(id, order)
}

/**
 * @param {KeyboardEvent} event
 * @param {ReturnType<typeof createPinReorder>} reorder
 */
async function movePinnedWithKeyboard(event, reorder) {
  const offset = { ArrowUp: -1, ArrowDown: 1 }[event.key]
  if (!offset || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  const link = /** @type {HTMLElement} */ (event.currentTarget)
  const id = link.dataset.pinnedId
  const order = reorder.rendered.value.map(item => item.id)
  const index = order.indexOf(id)
  const target = index + offset
  if (index === -1 || target < 0 || target >= order.length) return
  order.splice(index, 1)
  order.splice(target, 0, id)
  reorder.move(id, order)
  // Moving the row in the document drops its focus.
  await nextTick()
  if (link.isConnected && document.activeElement !== link) link.focus()
}

// ===== Holding Subscriptions refreshes its feed =====
const subscriptionsHoldRefreshScope = effectScope()
/** @type {import('vue').ShallowRef<ReturnType<typeof import('../../composables/useSubscriptionsHoldRefresh').useSubscriptionsHoldRefresh> | null>} */
const subscriptionsHoldRefresh = shallowRef(null)

function refreshSubscriptionsInBackground() {
  lightHaptic()
  refreshSubscriptions()
}

async function refreshSubscriptions() {
  try {
    if (subscriptionsHoldRefresh.value === null) {
      const { useSubscriptionsHoldRefresh } = await import('../../composables/useSubscriptionsHoldRefresh')
      subscriptionsHoldRefresh.value ??= subscriptionsHoldRefreshScope.run(useSubscriptionsHoldRefresh)
    }
    subscriptionsHoldRefresh.value?.refresh()
  } catch (error) {
    console.error('Failed to refresh the subscriptions', error)
  }
}

const { onPointerDown: startSubscriptionsHold } = usePointerHold(refreshSubscriptionsInBackground)
// App.vue dispatches this for the refresh subscriptions keyboard shortcut.
const REFRESH_SUBSCRIPTIONS_EVENT = 'opentubex:refresh-subscriptions'

/** @type {import('vue').ComputedRef<boolean>} */
const hideActiveSubscriptions = computed(() => {
  return store.getters.getHideActiveSubscriptions
})

/** @type {import('vue').ComputedRef<boolean>} */
const showWatchStats = computed(() => {
  return store.getters.getRememberHistory && store.getters.getEnableWatchStats
})

const navigationCatalog = computed(() => new Map(NAVIGATION_ITEM_DEFINITIONS.map(item => [
  item.id,
  {
    ...item,
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    label: t(item.labelKey),
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    shortLabel: t(`Mobile Navigation.${item.id}`),
  },
])))

const visibleNavigationItems = computed(() => filterAvailableNavigationItems(
  store.getters.getNavigationItems,
  {
    supportsLocalApi: !!SUPPORTS_LOCAL_API,
    backendPreference: backendPreference.value,
    backendFallback: backendFallback.value,
    showWatchStats: showWatchStats.value,
    supportsYtDlp,
    enableTwitchPage: store.getters.getEnableTwitchPage,
  }
)
  .map(id => navigationCatalog.value.get(id))
  .filter(item => item != null))

// The bottom bar has no room for pins, so More lists them below its destinations.
const mobilePinnedItems = computed(() => [
  ...pinnedPlaylists.value.map(playlist => ({
    key: `playlist-${playlist._id}`,
    id: playlist._id,
    group: 'playlist',
    path: `/playlist/${playlist._id}`,
    query: { playlistType: 'user' },
    label: playlist.playlistName,
    thumbnail: pinnedPlaylistThumbnail(playlist),
    icon: ['fas', 'list'],
    playlist: true,
    blur: blurThumbnails.value,
  })),
  ...pinnedChannels.value.map(channel => ({
    key: `channel-${channel.id}`,
    id: channel.id,
    group: 'channel',
    path: enableChannelLinks.value ? channel.route.path : null,
    query: channel.route.query,
    label: channel.name,
    thumbnail: channel.thumbnail,
    icon: ['fas', 'circle-user'],
  })),
])

const showMobileMore = computed(() => visibleNavigationItems.value.length > 5 || mobilePinnedItems.value.length > 0)
const mobilePrimaryItems = computed(() => showMobileMore.value
  ? visibleNavigationItems.value.slice(0, 4)
  : visibleNavigationItems.value)
const mobilePrimaryItemIds = computed(() => new Set(mobilePrimaryItems.value.map(({ id }) => id)))
const mobileOverflowItems = computed(() => showMobileMore.value
  ? visibleNavigationItems.value.slice(4)
  : [])

/** @type {import('vue').ComputedRef<boolean>} */
const hideText = computed(() => {
  return !isOpen.value && !props.forceExpanded && store.getters.getHideLabelsSideBar
})

const applyNavIconExpand = computed(() => {
  return {
    navIconExpand: hideText.value
  }
})

const applyHiddenLabels = computed(() => {
  return {
    hiddenLabels: hideText.value
  }
})

const historyTitle = computed(() => {
  const shortcut = process.platform === 'darwin'
    ? appKeyboardShortcuts.value.NAVIGATE_TO_HISTORY_MAC
    : appKeyboardShortcuts.value.NAVIGATE_TO_HISTORY

  return localizeAndAddKeyboardShortcutToActionTitle(
    t('History.History'),
    shortcut
  )
})

// Fit visible mobile labels together so every destination has the same size.
// The resize observer measures them after layout and the next frame applies
// the result, so neither a page that is mounting nor the fit's own writes make
// the browser lay out the page early. Both spellings of a label stay laid out
// for this (see NavLabel).
let labelObserver
let observedLabels = []
let labelFitFrame
const mobileLayout = window.matchMedia('(max-width: 680px)')

// Crossing the phone breakpoint swaps the full-width bar for the rail. Its
// width transition would otherwise resize the page over several frames.
const layoutTransitionsDisabled = ref(false)
let layoutTransitionFrame

function handleMobileLayoutChange() {
  layoutTransitionsDisabled.value = true
  cancelAnimationFrame(layoutTransitionFrame)
  layoutTransitionFrame = requestAnimationFrame(() => {
    layoutTransitionFrame = requestAnimationFrame(() => {
      layoutTransitionsDisabled.value = false
    })
  })
}

// Labels and their text resize whenever the fit has to change: with the bar,
// the destinations, the locale, the active destination's weight and the fit.
function observeNavigationLabels() {
  const nav = innerRef.value?.closest('.sideNav')
  if (!nav || !labelObserver) return
  const labels = [...nav.querySelectorAll('.mobileNavItem .navLabel')]
  if (labels.length === observedLabels.length && labels.every((label, index) => label === observedLabels[index])) return
  labelObserver.disconnect()
  labelObserver.observe(nav)
  for (const label of labels) {
    labelObserver.observe(label)
    for (const text of label.children) labelObserver.observe(text)
  }
  observedLabels = labels
}

/** @param {HTMLElement} label */
function measureNavigationLabel(label) {
  const availableWidth = label.getBoundingClientRect().width
  const fullText = label.firstElementChild
  const fullWidth = fullText.getBoundingClientRect().width
  if (availableWidth === 0 || fullWidth === 0) return null
  const maximumSize = parseFloat(getComputedStyle(label).fontSize)
  const currentSize = parseFloat(getComputedStyle(fullText).fontSize)
  const shortText = label.querySelector('.shortLabel')
  const useShortLabel = shortText !== null && currentSize * (availableWidth - 0.25) / fullWidth < 10
  // Both spellings have the same font size.
  const textWidth = useShortLabel ? shortText.getBoundingClientRect().width : fullWidth
  return { useShortLabel, size: Math.min(maximumSize, currentSize * (availableWidth - 0.25) / textWidth) }
}

function fitNavigationLabels() {
  const nav = innerRef.value?.closest('.sideNav')
  if (!nav) return
  const labels = observedLabels.filter(label => label.isConnected)
  const fits = new Map()
  if (mobileLayout.matches) {
    for (const label of labels) {
      const fit = measureNavigationLabel(label)
      if (fit) fits.set(label, fit)
    }
  }
  cancelAnimationFrame(labelFitFrame)
  labelFitFrame = requestAnimationFrame(() => {
    for (const label of labels) label.classList.toggle('useShortLabel', fits.get(label)?.useShortLabel ?? false)
    if (!mobileLayout.matches) {
      nav.style.removeProperty('--fitted-nav-label-size')
      return
    }
    if (fits.size === 0) return
    const smallest = Math.min(...[...fits.values()].map(fit => fit.size))
    const fitted = Math.max(10, Math.floor(smallest * 100) / 100)
    // Text doesn't scale exactly with its font size. Measured at 11.99px, a
    // label can seem to have room for 12px and overflow there, so the labels
    // would shrink and grow again on every frame. Grow them only for a
    // visible gain.
    const current = parseFloat(nav.style.getPropertyValue('--fitted-nav-label-size'))
    if (fitted > current && fitted - current < current * 0.01) return
    const size = `${fitted}px`
    if (nav.style.getPropertyValue('--fitted-nav-label-size') !== size) {
      nav.style.setProperty('--fitted-nav-label-size', size)
    }
  })
}

onUpdated(observeNavigationLabels)

// ===== Bottom navigation scroll visibility =====
const innerRef = useTemplateRef('innerRef')
const scrollHidden = ref(false)
const alwaysShowNavigationBar = computed(() => store.getters.getAlwaysShowNavigationBar)
const navigationBarLabels = computed(() => store.getters.getNavigationBarLabels)
const compactNavigationLabels = computed(() => navigationBarLabels.value === 'none')
const navigationScroll = createMobileNavigationScroll()
let hideOnScroll = false
let scrollResumeFrame = null

function resetScrollVisibility() {
  navigationScroll.reset(lastScrollPosition())
  scrollHidden.value = false
}

function updateScrollLayout() {
  const nav = innerRef.value?.closest('.sideNav')
  // Resolve the CSS layout on mount/resize, not on every page scroll.
  hideOnScroll = nav != null && getComputedStyle(nav).getPropertyValue('--hide-on-scroll').trim() === '1'
  if (hideOnScroll && !alwaysShowNavigationBar.value &&
    (mobileNavigationMinimizePreview.value !== null || scrollResumeFrame !== null)) {
    navigationScroll.reset(readScrollPosition(), scrollHidden.value)
  } else {
    readScrollPosition()
    resetScrollVisibility()
  }
}

function updateScrollVisibility() {
  if (!hideOnScroll) return
  const position = readScrollPosition()
  if (alwaysShowNavigationBar.value || mobileNavigationMinimizePreview.value !== null || scrollResumeFrame !== null) return
  const nav = innerRef.value?.closest('.sideNav')
  if (!nav || nav.querySelector(':focus-visible, [aria-expanded="true"]')) {
    resetScrollVisibility()
    return
  }
  const page = document.scrollingElement
  scrollHidden.value = navigationScroll.update(position, page.scrollHeight - page.clientHeight)
}
watch(() => route.fullPath, () => {
  if (mobileNavigationMinimizePreview.value === null) resetScrollVisibility()
})
watch(mobileNavigationMinimizePreview, tabId => {
  if (scrollResumeFrame !== null) cancelAnimationFrame(scrollResumeFrame)
  scrollResumeFrame = null
  if (tabId === null) {
    // History restoration and the settled bar's scroll anchoring are not user
    // scrolls. Resume after the new layout, at its actual viewport offset.
    scrollResumeFrame = requestAnimationFrame(() => {
      navigationScroll.reset(readScrollPosition(), scrollHidden.value)
      scrollResumeFrame = null
    })
  }
}, { flush: 'post' })
watch(alwaysShowNavigationBar, resetScrollVisibility)
watch([
  () => activeProfile.value._id,
  () => activeProfile.value.subscriptions.length
], () => {
  activeSubscriptionLimit.value = activeSubscriptionsPerPage
})

// Reconcile the real content end when rail labels or destinations disappear
// or a denser UI Density shortens the rows.
// Hidden subscriptions must not be sorted just to be watched.
watch([isOpen, () => props.forceExpanded, hideText, () => store.getters.getUiDensity, visibleNavigationItems, pinnedPlaylists, pinnedChannels, hideActiveSubscriptions, () => hideActiveSubscriptions.value ? null : displayedActiveSubscriptions.value], () => {
  const inner = innerRef.value
  if (inner == null || window.matchMedia('(max-width: 680px)').matches) return
  const contentEnd = [...inner.querySelectorAll(':scope > div.mobileHidden')].at(-1) ?? inner.querySelector('hr')
  clampOverlayScrollTop(inner, contentEnd)
}, { flush: 'post' })

onMounted(() => {
  labelObserver = new ResizeObserver(fitNavigationLabels)
  mobileLayout.addEventListener('change', handleMobileLayoutChange)
  observeNavigationLabels()
  updateScrollLayout()
  window.addEventListener('scroll', updateScrollVisibility, { passive: true })
  window.addEventListener('resize', updateScrollLayout)
  window.addEventListener(REFRESH_SUBSCRIPTIONS_EVENT, refreshSubscriptions)
})

onBeforeUnmount(() => {
  subscriptionsHoldRefreshScope.stop()
  cancelAnimationFrame(labelFitFrame)
  labelObserver?.disconnect()
  cancelAnimationFrame(layoutTransitionFrame)
  mobileLayout.removeEventListener('change', handleMobileLayoutChange)
  if (scrollResumeFrame !== null) cancelAnimationFrame(scrollResumeFrame)
  window.removeEventListener('scroll', updateScrollVisibility)
  window.removeEventListener('resize', updateScrollLayout)
  window.removeEventListener(REFRESH_SUBSCRIPTIONS_EVENT, refreshSubscriptions)
})

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)
</script>

<style scoped src="./SideNav.css" />
<style scoped src="./DesktopNavItem.css" />
<style src="./MobileNavItem.css" />
