<template>
  <nav
    ref="header"
    class="topNav"
    :class="{ compactLogo, phoneLayout, phoneSearchOpen: phoneLayout && showSearchContainer, phoneSearchPinned, tvLayout, phoneHistoryForward: phoneHistoryButtons !== 'none', phoneHistoryBack: phoneHistoryButtons === 'both' }"
    :style="{ '--header-side-space': `${headerSideSpace}px` }"
    @keydown.esc="closePhoneSearch"
  >
    <div class="topNavInner">
      <div
        ref="navigationActions"
        class="side"
      >
        <button
          class="menuButton navButton"
          data-tutorial="navigation-toggle"
          :aria-label="expandCollapseSideBarLabel"
          :title="expandCollapseSideBarLabel"
          @click="toggleSideNav"
        >
          <FtIcon
            class="navIcon"
            :icon="['fas', 'bars']"
          />
        </button>
        <FtIconButton
          class="navIconButton navBackButton"
          :disabled="isArrowBackwardDisabled"
          :class="{ arrowDisabled: isArrowBackwardDisabled }"
          :icon="['fas', 'arrow-left']"
          :theme="null"
          :size="20"
          dropdown-position-x="right"
          :dropdown-options="navigationHistoryDropdownOptions"
          open-on-right-or-long-click
          :title="backwardText"
          @click="historyBack"
        />
        <FtIconButton
          class="navIconButton navForwardButton"
          :disabled="isArrowForwardDisabled"
          :class="{ arrowDisabled: isArrowForwardDisabled }"
          :icon="['fas', 'arrow-right']"
          :theme="null"
          :size="20"
          dropdown-position-x="right"
          :dropdown-options="navigationHistoryDropdownOptions"
          open-on-right-or-long-click
          :title="forwardText"
          @click="historyForward"
        />
        <RouterLink
          v-if="!hideHeaderLogo"
          class="logo"
          dir="ltr"
          :title="headerLogoTitle"
          :to="landingPage"
        >
          <div
            class="logoIcon"
          />
          <div
            class="logoText"
          />
        </RouterLink>
      </div>
      <div class="middle">
        <button
          v-if="phoneSearchPinned"
          ref="pinnedSearchTrigger"
          type="button"
          class="pinnedSearchTrigger"
          :aria-label="pinnedSearchText ? `${searchPlaceholder}: ${pinnedSearchText}` : searchPlaceholder"
          data-tutorial="search"
          @click="focusSearch"
        >
          <FtIcon
            :icon="['fas', 'magnifying-glass']"
          />
          <span class="pinnedSearchLabel">{{ pinnedSearchText || searchPlaceholder }}</span>
        </button>
        <div
          v-if="!hideSearchBar"
          v-show="showSearchContainer"
          ref="searchContainer"
          class="searchContainer"
          data-tutorial="search"
          @focusout="handleSearchFocusOut"
        >
          <button
            v-if="phoneLayout"
            type="button"
            class="closeMobileSearch navButton"
            :aria-label="t('Close')"
            :title="t('Close')"
            @click="closePhoneSearch"
          >
            <FtIcon
              :icon="['fas', 'arrow-left']"
            />
          </button>
          <FtInput
            ref="searchInput"
            :placeholder="searchPlaceholder"
            :show-label="false"
            class="searchInput"
            input-type="search"
            is-search
            show-suggestion-fill-button
            external-media-navigation
            :action-button-label="t('Search Bar.Search')"
            :data-list="activeDataList"
            :data-list-properties="activeDataListProperties"
            :style="{ '--visible-search-suggestions': visibleSearchSuggestions, '--link-batch-rows': linkBatchRowCount }"
            show-data-when-empty
            :preview-has-actions="!!linkPreview?.links"
            :value="currentSearchText"
            @input="getSearchSuggestionsDebounce"
            @focus="getSearchSuggestionsDebounce(currentSearchText)"
            @click="goToSearch"
            @clear="handleSearchInputClear"
            @remove="removeSearchHistoryEntryInDbAndCache"
          >
            <template #extraAction>
              <button
                type="button"
                class="navFilterButton navButton"
                :class="{ filterChanged: searchFilterValueChanged }"
                :aria-label="t('Search Filters.Search Filters')"
                :title="t('Search Filters.Search Filters')"
                @click="showSearchFilters"
                @contextmenu.stop.prevent="clearSearchFilters"
              >
                <FtIcon
                  class="navIcon"
                  :icon="['fas', 'filter']"
                />
              </button>
            </template>
            <template
              v-if="linkPreview && (!linkPreview.links || linkBatchGroups.length > 0)"
              #preview
            >
              <div
                v-if="linkPreview.links"
                class="linkBatch"
              >
                <div
                  v-for="group in linkBatchGroups"
                  :key="group.type"
                  class="linkBatchGroup"
                  role="group"
                  :aria-label="group.label"
                >
                  <span
                    v-if="group.thumbnails.length > 0"
                    class="linkPreview"
                  >
                    <span class="linkBatchThumbnails">
                      <img
                        v-for="thumbnail in group.thumbnails"
                        :key="thumbnail"
                        class="linkBatchThumbnail"
                        :src="thumbnail"
                        alt=""
                      >
                    </span>
                    <span
                      class="linkPreviewTitle"
                      aria-live="polite"
                    >{{ group.label }}</span>
                  </span>
                  <span
                    v-else
                    class="linkBatchHeading"
                    aria-live="polite"
                  >{{ group.label }}</span>
                  <button
                    v-for="action in group.actions"
                    :key="action.id"
                    type="button"
                    class="linkBatchAction"
                    @click="runLinkBatchAction(action.id, group.links)"
                  >
                    <FtIcon
                      class="linkBatchActionIcon"
                      :icon="action.icon"
                    />
                    <span class="linkBatchActionLabel">{{ action.label }}</span>
                  </button>
                </div>
                <button
                  v-if="opensLinkTabs && linkBatchGroups.length > 1"
                  type="button"
                  class="linkBatchAction linkBatchOpenAll"
                  @click="runLinkBatchAction('tabs', linkPreview.links)"
                >
                  <FtIcon
                    class="linkBatchActionIcon"
                    :icon="['fas', 'arrow-up-right-from-square']"
                  />
                  <span class="linkBatchActionLabel">{{ t('Search Bar.Open All in New Tabs') }}</span>
                </button>
              </div>
              <a
                v-else
                class="linkPreview"
                :href="getSearchResultHref(linkPreview.queryText)"
              >
                <img
                  v-if="linkPreviewThumbnail"
                  class="linkPreviewThumbnail"
                  :class="{ linkPreviewAvatar: !linkPreview.videoId }"
                  :src="linkPreviewThumbnail"
                  alt=""
                >
                <span
                  class="linkPreviewText"
                  aria-live="polite"
                >
                  <bdi class="linkPreviewTitle">{{ linkPreview.title ?? t('Share.Loading Video Information') }}</bdi>
                  <bdi
                    v-if="linkPreview.details || linkPreview.video"
                    class="linkPreviewDetails"
                  >
                    {{ linkPreview.details }}
                    <template v-if="linkPreview.video">
                      {{ linkPreview.details ? '•' : '' }}
                      <FtVideoDuration
                        :seconds="linkPreview.video.lengthSeconds"
                        :seconds-at-speed="getSecondsAtStartingSpeed(linkPreview.video)"
                      />
                    </template>
                  </bdi>
                </span>
              </a>
            </template>
          </FtInput>
        </div>
      </div>
      <div
        ref="headerActions"
        class="side profiles"
      >
        <button
          v-if="!hideSearchBar && !phoneSearchPinned"
          ref="searchTrigger"
          type="button"
          class="navSearchButton navButton"
          :aria-label="t('Search Bar.Open Search Container')"
          :title="t('Search Bar.Open Search Container')"
          data-tutorial="search"
          @click="focusSearch"
        >
          <FtIcon
            class="navIcon"
            :icon="['fas', 'magnifying-glass']"
          />
        </button>
        <button
          v-if="showSyncIndicator && !compactPhoneActions"
          type="button"
          class="syncIndicator navButton"
          :aria-label="syncIndicatorLabel"
          :title="syncIndicatorLabel"
          @click="openSyncSettings"
        >
          <FtIcon
            class="navIcon"
            :icon="['fas', 'arrows-rotate']"
          />
        </button>
        <button
          v-if="settingsWindowMinimized && !compactPhoneActions"
          type="button"
          class="minimizedUtilityButton navButton"
          :aria-label="restoreSettingsWindowLabel"
          :title="restoreSettingsWindowLabel"
          @click="restoreSettingsWindow"
        >
          <FtIcon
            class="navIcon"
            :icon="minimizedSettingsWindowIcon"
          />
        </button>
        <button
          v-if="showSyncButton && !headerShortcutsOverflow"
          type="button"
          class="manualSyncButton navButton"
          :class="{ syncing }"
          :aria-label="manualSyncLabel"
          :aria-disabled="syncing"
          :title="manualSyncTooltip"
          @click="syncNow"
        >
          <FtIcon
            class="navIcon"
            :icon="['fas', 'arrows-rotate']"
          />
        </button>
        <FtNotificationCenter v-if="supportsNotificationHistory && showsInAppNotifications(store.getters.getNotificationMode) && !tvLayout" />
        <button
          v-if="showDownloadsButton && !headerShortcutsOverflow"
          type="button"
          class="downloadsButton navButton"
          :class="{ active: downloadsWindowOpen }"
          data-settings-window-icon="downloads"
          :aria-label="t('Settings.Download Settings.Download Settings')"
          :title="t('Settings.Download Settings.Download Settings')"
          :aria-pressed="downloadsWindowOpen"
          @click="toggleDownloadsWindow"
        >
          <FtIcon
            class="navIcon"
            :icon="['fas', 'download']"
          />
        </button>
        <button
          v-if="showSettingsButton && !headerShortcutsOverflow"
          type="button"
          class="settingsButton navButton"
          :class="{ active: settingsWindowOpen }"
          data-settings-window-icon="settings"
          :aria-label="t('Settings.Settings')"
          :title="t('Settings.Settings')"
          :aria-pressed="settingsWindowOpen"
          @click="toggleSettingsWindow"
        >
          <FtIcon
            class="navIcon"
            :icon="['fas', 'gear']"
          />
        </button>
        <CapacitorPhoneTabSwitcher
          v-if="store.getters.getTabsEnabled"
          ref="phoneTabSwitcher"
          @request-exit="emit('request-android-exit')"
        />
        <FtQuickSettingsMenu
          v-if="!tvLayout"
          :compact-header="phoneLayout"
          :header-actions-overflow="headerShortcutsOverflow"
        >
          <template #overflow-actions="{ openOverlay }">
            <template v-if="compactPhoneActions">
              <button
                v-if="showSyncIndicator"
                type="button"
                class="phoneOverflowAction phoneOverflowSync"
                @click="openOverlay(openSyncSettings)"
              >
                <FtIcon
                  class="phoneOverflowIcon"
                  :icon="['fas', 'arrows-rotate']"
                />
                <span>{{ syncIndicatorLabel }}</span>
              </button>
              <button
                v-if="settingsWindowMinimized"
                type="button"
                class="phoneOverflowAction phoneOverflowRestore"
                @click="openOverlay(restoreSettingsWindow)"
              >
                <FtIcon
                  class="phoneOverflowIcon"
                  :icon="minimizedSettingsWindowIcon"
                />
                <span>{{ restoreSettingsWindowLabel }}</span>
              </button>
            </template>
          </template>
        </FtQuickSettingsMenu>
      </div>
    </div>
  </nav>
</template>

<script setup>
import { syncProgressLabel } from '../../helpers/syncProgressLabel'
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import FtInput from '../FtInput/FtInput.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtQuickSettingsMenu from '../FtQuickSettingsMenu/FtQuickSettingsMenu.vue'
import FtNotificationCenter from '../FtNotificationCenter/FtNotificationCenter.vue'
import FtVideoDuration from '../FtVideoDuration/FtVideoDuration.vue'
import CapacitorPhoneTabSwitcher from './CapacitorPhoneTabSwitcher.vue'

import store from '../../store/index'
import { usesInvidiousApi } from '../../../apiBackends'
import { invidiousFallbackSignal } from '../../helpers/api/fallback'

import { getConfiguredKeyboardShortcuts, SEARCH_RESULTS_DISPLAY_LIMIT } from '../../../constants'
import { isTypingTarget, matchesKeyboardShortcut } from '../../helpers/keyboardShortcuts'
import { clipboard } from '../../platform/clipboard'
import { getDataScope } from '../../../datastores/handlers/index'
import { getSearchFilterTabId, getSearchHistoryEntryQuery } from '../../../search-history'
import { ALL_PLATFORMS, defaultSearchSettings, getSearchRouteQuery, getSearchSettingsFromRouteQuery, hasSearchFilters, YOUTUBE } from '../../../searchSettings.js'
import { CHANNEL_HANDLE_REGEX, formatSubscriberCount, isUnloadedBackgroundTabClick, localizeAndAddKeyboardShortcutToActionTitle, openInternalPath, searchFiltersMatch, showInvidiousFallbackToast, showToast } from '../../helpers/utils'
import { getActiveSearchFilters, getSearchFilterLabels } from '../../helpers/searchFilterLabels'
import { getAvailableSearchSettings, getSearchPlatformName, getSearchPlatforms } from '../../helpers/searchPlatforms'
import { translateWindowTitle } from '../../helpers/strings'
import { getChannelHandleFromUrl } from '../../helpers/feed-metadata'
import { youtubeImageUrlToInvidious } from '../../helpers/api/invidious-image-url'
import { getTabNavigationService } from '../../tabs/TabNavigationService'
import { isPlayerRoutePath } from '../../tabs/playerDockDestination'
import { shouldOpenExternalMediaUrl } from '../../helpers/externalMediaUrlChecks'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useManualSync } from '../../composables/useManualSync'
import { useStartingSpeed } from '../../composables/useStartingSpeed'
import { usesCapacitorTabletLayout } from '../../helpers/capacitorLayout'
import { getNotificationThumbnailUrl, supportsNotificationHistory } from '../../helpers/notificationHistory'
import { showsInAppNotifications } from '../../../notificationModes'
import { waitForLoadedPageTitle } from '../../helpers/loadedPageTitles'
import { getViewportWidth } from '../../helpers/viewport'
import { leaveFullWindow } from '../../helpers/player/fullWindowPage'
import { isMobilePlayer } from '../../helpers/mobilePlayer'

const { t, locale } = useI18n()
const { getSecondsAtStartingSpeed } = useStartingSpeed()
const syncing = computed(() => store.getters.getSyncServerStatus === 'syncing')
const syncLabel = computed(() => syncProgressLabel(t, store.getters.getSyncServerProgress?.stage))
const syncIndicatorLabel = computed(() => `${t('Settings.Sync Settings.Sync Settings')}: ${syncLabel.value}`)
const {
  available: manualSyncAvailable,
  label: manualSyncLabel,
  tooltip: manualSyncTooltip,
  sync: syncNow,
} = useManualSync()
const showSyncButton = computed(() => manualSyncAvailable.value && store.getters.getMoveSyncToAppHeader)
// The Sync now button in the header turns while it syncs instead.
const showSyncIndicator = computed(() => syncing.value && !store.getters.getHideHeaderSyncIndicator &&
  !(showSyncButton.value && !headerShortcutsOverflow.value))
const emit = defineEmits(['request-android-exit'])
const appKeyboardShortcuts = computed(() => getConfiguredKeyboardShortcuts(
  store.getters.getKeyboardShortcuts
).APP.GENERAL)
const router = useRouter()
const route = useRoute()
const navigation = getTabNavigationService()

const automaticTabletViewport = usePhoneLayout('(min-width: 768px)')
const header = useTemplateRef('header')
const phoneTabSwitcher = useTemplateRef('phoneTabSwitcher')
defineExpose({
  organizerSwipe: computed(() => usesCapacitorTabletLayout(store.getters.getCapacitorLayoutMode, automaticTabletViewport.value)
    ? null
    : phoneTabSwitcher.value?.organizerSwipe)
})
const navigationActions = useTemplateRef('navigationActions')
const headerActions = useTemplateRef('headerActions')
const headerMetrics = shallowRef({ width: getViewportWidth(), navigation: 0, actions: 0, logoText: 0, shortcutSpace: getViewportWidth() })
const compactLogo = computed(() => !hideSearchBar.value && headerMetrics.value.width < 440 + 2 * Math.max(
  headerMetrics.value.navigation + headerMetrics.value.logoText,
  headerMetrics.value.actions
))
const headerSideSpace = computed(() => Math.max(
  headerMetrics.value.navigation + (compactLogo.value ? 0 : headerMetrics.value.logoText),
  headerMetrics.value.actions
))
const compactHeader = computed(() => headerMetrics.value.width <= 680 ||
  headerMetrics.value.width < 240 + 2 * Math.max(headerMetrics.value.navigation, headerMetrics.value.actions))
// The TV layout's rail opens the search over the page, like on phones.
const tvLayout = computed(() => store.getters.getTvLayout)
const phoneLayout = computed(() => tvLayout.value || (process.env.IS_CAPACITOR
  ? compactHeader.value || !usesCapacitorTabletLayout(store.getters.getCapacitorLayoutMode, automaticTabletViewport.value)
  : compactHeader.value))
const showSearchContainer = ref(!phoneLayout.value)
const narrowHeader = computed(() => headerMetrics.value.width < 480)
const compactPhoneActions = computed(() => phoneLayout.value && narrowHeader.value)
const headerShortcutsOverflow = computed(() => phoneLayout.value &&
  headerMetrics.value.shortcutSpace < 52 * (
    Number(showSyncButton.value) + Number(showDownloadsButton.value) + Number(showSettingsButton.value)
  ))
const searchTrigger = useTemplateRef('searchTrigger')
const pinnedSearchTrigger = useTemplateRef('pinnedSearchTrigger')
watch(phoneLayout, phone => { showSearchContainer.value = !phone })
// Phones hide the history arrows unless this asks for them. The arrows don't
// resize the observed elements, so measure the shortcut space again.
const phoneHistoryButtons = computed(() => tvLayout.value ? 'none' : store.getters.getPhoneHistoryButtons)
watch(phoneHistoryButtons, () => measureHeader(), { flush: 'post' })

// Reserve equal space on each side using the actual controls, including optional
// actions. Exclude the search icon so collapsing search cannot change its cutoff.
function measureHeader() {
  const width = header.value.getBoundingClientRect().width
  if (phoneLayout.value && showSearchContainer.value) {
    headerMetrics.value = { ...headerMetrics.value, width }
    return
  }
  const headerStyle = getComputedStyle(header.value.firstElementChild)
  const headerPaddingStart = parseFloat(headerStyle.paddingInlineStart) || 12
  const measureGroup = (element, outerMargin, splitShortcuts = false) => {
    const style = getComputedStyle(element)
    const gap = parseFloat(style.columnGap) || 0
    const chrome = (parseFloat(style.paddingInlineStart) || 0) +
      (parseFloat(style.paddingInlineEnd) || 0) +
      (parseFloat(style[outerMargin]) || 0) +
      headerPaddingStart
    let total = 0
    let count = 0
    let withoutShortcutsTotal = 0
    let withoutShortcutsCount = 0
    for (const child of element.children) {
      if (child.classList.contains('navSearchButton')) continue
      const childWidth = child.getBoundingClientRect().width
      if (!(childWidth > 0)) continue
      const childStyle = getComputedStyle(child)
      const itemSize = childWidth +
        (parseFloat(childStyle.marginInlineStart) || 0) +
        (parseFloat(childStyle.marginInlineEnd) || 0)
      total += itemSize
      count++
      if (splitShortcuts && !child.matches('.manualSyncButton, .downloadsButton, .settingsButton')) {
        withoutShortcutsTotal += itemSize
        withoutShortcutsCount++
      }
    }
    const all = total + Math.max(0, count - 1) * gap + chrome
    if (!splitShortcuts) return all
    return {
      all,
      withoutShortcuts: withoutShortcutsTotal + Math.max(0, withoutShortcutsCount - 1) * gap + chrome
    }
  }
  const text = navigationActions.value.querySelector('.logoText')
  const textStyle = text && getComputedStyle(text)
  const logoText = textStyle ? parseFloat(textStyle.inlineSize) + parseFloat(textStyle.marginInlineStart) : 0
  const navigationWidth = /** @type {number} */ (measureGroup(navigationActions.value, 'marginInlineStart'))
  const navigationSpace = navigationWidth -
    (text?.getBoundingClientRect().width > 0 ? logoText : 0)
  const sectionGap = parseFloat(headerStyle.columnGap) || 0
  const { all: actionsWidth, withoutShortcuts: actionsWithoutShortcuts } =
    /** @type {{ all: number, withoutShortcuts: number }} */ (measureGroup(headerActions.value, 'marginInlineEnd', true))
  headerMetrics.value = {
    width,
    navigation: navigationSpace,
    actions: actionsWidth,
    logoText,
    // Reserve a 48px touch target plus the 4px gap for search and each shortcut.
    // Budget phone shortcuts against the icon so hiding the name cannot make
    // shortcuts appear again and repeatedly toggle the layout.
    shortcutSpace: width - (phoneLayout.value ? navigationSpace : navigationWidth) - sectionGap - actionsWithoutShortcuts -
      (hideSearchBar.value ? 0 : 52)
  }
}
const headerResizeObserver = new ResizeObserver(measureHeader)
// The getter runs again whenever any tab changes, such as when a link opens in
// a new one. Keep the previous state then so the header does not render again.
const logicalHistoryState = computed(previous => {
  const state = store.getters.getTabHistoryState(store.getters.getPresentedTabId)
  return previous?.canGoBack === state.canGoBack &&
    previous.canGoForward === state.canGoForward &&
    previous.options.length === state.options.length &&
    state.options.every((option, index) => {
      const previousOption = previous.options[index]
      return option.label === previousOption.label &&
        option.value === previousOption.value &&
        option.active === previousOption.active &&
        option.icon === previousOption.icon
    })
    ? previous
    : state
})
const navigationHistoryDropdownOptions = computed(() => logicalHistoryState.value.options)
/** @type {import('vue').ShallowRef<string[]>} */
const searchSuggestionsDataList = shallowRef([])
// Shows which video or channel a link or handle opens before it is submitted. It
// belongs to the search suggestions, as both request data for text that was not submitted.
// Text with several links shows them grouped by type with actions for all of them.
/** @type {import('vue').ShallowRef<{ queryText: string, videoId?: string, links?: import('../../helpers/pastedLinks').PastedLink[], avatar?: string | null, title?: string, details?: string } | null>} */
const linkPreview = shallowRef(null)
// Video thumbnails follow the thumbnail settings, which can change while a preview is loaded.
const linkPreviewThumbnail = computed(() => {
  if (!linkPreview.value) return null
  return linkPreview.value.videoId ? getNotificationThumbnailUrl(linkPreview.value.videoId) : linkPreview.value.avatar
})
// The web build opens tabs in the browser, whose popup blocker stops all but the first.
const opensLinkTabs = computed(() => process.env.IS_NATIVE && store.getters.getTabsEnabled)
const linkBatchGroups = computed(() => {
  const links = linkPreview.value?.links
  if (!links) return []
  const groups = [
    {
      type: 'video',
      getLabel: count => t('Global.Counts.Video Count', { count }, count),
      getActions: () => [
        { id: 'queue', label: t('Video.Add to Queue'), icon: ['fas', 'add-to-queue'] },
        { id: 'playlist', label: t('User Playlists.Add to Playlist'), icon: ['fas', 'playlist-add'] }
      ]
    },
    {
      type: 'channel',
      getLabel: count => t('Global.Counts.Channel Count', { count }, count),
      getActions: () => [{ id: 'subscribe', label: t('Channel.Subscribe'), icon: ['fas', 'user-plus'] }]
    },
    {
      type: 'playlist',
      getLabel: count => t('Global.Counts.Playlist Count', { count }, count),
      getActions: count => [{
        id: 'save',
        label: count === 1 ? t('User Playlists.Save Playlist') : t('Search Bar.Save Playlists'),
        icon: ['far', 'bookmark']
      }]
    },
    {
      type: 'hashtag',
      getLabel: count => t('Global.Counts.Hashtag Count', { count }, count),
      getActions: () => []
    }
  ].map(({ type, getLabel, getActions }) => {
    const linksOfType = links.filter(link => link.type === type)
    const count = linksOfType.length
    return {
      type,
      links: linksOfType,
      label: getLabel(count),
      thumbnails: [],
      actions: [
        ...getActions(count),
        ...opensLinkTabs.value
          ? [{
              id: 'tabs',
              label: count === 1 ? t('Context Menu.Open in a New Tab') : t('Search Bar.Open in New Tabs'),
              icon: ['fas', 'arrow-up-right-from-square']
            }]
          : []
      ]
    }
  }).filter(group => group.links.length > 0 && group.actions.length > 0)
  // The thumbnails load from the video host, like the preview of one link, which
  // only shows with search suggestions. With other links, the rows need the space.
  if (groups.length === 1 && groups[0].type === 'video' && enableSearchSuggestions.value) {
    groups[0].thumbnails = groups[0].links.slice(0, 3).map(link => getNotificationThumbnailUrl(link.id)).filter(Boolean)
  }
  return groups
})
// The headings, actions and "Open All in New Tabs", which the dropdown makes room for.
const linkBatchRowCount = computed(() => linkBatchGroups.value.reduce((rows, group) => rows + 1 + group.actions.length, 1))
/** The text whose preview is shown or loading. */
let linkPreviewQuery = null
let linkPreviewController = null
const lastSuggestionQuery = ref('')
/** @type {AbortController | null} */
let suggestionController = null
/** @type {string | null} */
let completedSuggestionQuery = null
let suggestionTimeout

/** @type {import('vue').ComputedRef<boolean>} */
const hideSearchBar = computed(() => store.getters.getHideSearchBar)
// Search pages always pin the phone search so their query stays visible. The
// setting is for phones, so narrow desktop windows ignore one that a backup brought.
const phoneSearchPinned = computed(() => phoneLayout.value && !tvLayout.value && !hideSearchBar.value && !showSearchContainer.value &&
  ((store.getters.getAlwaysShowMobileSearchBar && isMobilePlayer()) || presentedRoutePath.value.startsWith('/search/')))
watch(hideSearchBar, hidden => {
  if (hidden && phoneLayout.value) closePhoneSearch()
})
/** @type {import('vue').ComputedRef<boolean>} */
const hideHeaderLogo = computed(() => store.getters.getHideHeaderLogo)
const useWatchSideNavOverlay = computed(() => {
  return store.getters.getHideSideBarOnWatchPages && isPlayerRoutePath(route.path)
})
/** @type {import('vue').ComputedRef<boolean>} */
const enableSearchSuggestions = computed(() => store.getters.getEnableSearchSuggestions)
const visibleSearchSuggestions = computed(() => store.getters.getVisibleSearchSuggestions)
/** @type {import('vue').ComputedRef<string>} */
const expandCollapseSideBarLabel = computed(() => {
  return store.getters.getIsSideNavOpen ? t('Compact side navigation') : t('Expand side navigation')
})

const landingPage = computed(() => '/' + store.getters.getLandingPage)

const headerLogoTitle = computed(() => {
  return t('Go to page', {
    page: translateWindowTitle(
      router.getRoutes()
        .find((route) => route.path === landingPage.value)
        .meta.title)
  })
})

const navigationHistoryAddendum = computed(() => {
  return navigationHistoryDropdownOptions.value.length === 0
    ? ''
    : `\n${t('Right-click or hold to see history')}`
})

const backwardText = computed(() => {
  const shortcuts = process.platform === 'darwin'
    ? [
        appKeyboardShortcuts.value.HISTORY_BACKWARD,
        appKeyboardShortcuts.value.HISTORY_BACKWARD_ALT_MAC
      ]
    : appKeyboardShortcuts.value.HISTORY_BACKWARD

  return localizeAndAddKeyboardShortcutToActionTitle(
    t('Back'),
    shortcuts
  ) + navigationHistoryAddendum.value
})

const forwardText = computed(() => {
  const shortcuts = process.platform === 'darwin'
    ? [
        appKeyboardShortcuts.value.HISTORY_FORWARD,
        appKeyboardShortcuts.value.HISTORY_FORWARD_ALT_MAC
      ]
    : appKeyboardShortcuts.value.HISTORY_FORWARD

  return localizeAndAddKeyboardShortcutToActionTitle(
    t('Forward'),
    shortcuts
  ) + navigationHistoryAddendum.value
})

/**
 * @param {number} offset
 */
function goToOffset(offset) {
  if (offset === 0) {
    return
  }

  const tabId = store.getters.getPresentedTabId
  if (tabId) {
    navigation.go(tabId, offset)
  }
}

/**
 * @param {number} [offset]
 */
function historyBack(offset) {
  goToOffset(offset ?? -1)
}

/**
 * @param {number} [offset]
 */
function historyForward(offset) {
  goToOffset(offset ?? 1)
}

const isElectron = process.env.IS_ELECTRON
const settingsWindowMinimized = computed(() => store.getters.getSettingsWindowMinimized)
const settingsWindowView = computed(() => store.getters.getSettingsWindowView)
const downloadsWindowOpen = computed(() => (
  store.getters.getSettingsWindowOpen &&
  store.getters.getSettingsWindowView === 'downloads'
))
const settingsWindowOpen = computed(() => (
  store.getters.getSettingsWindowOpen &&
  !['about', 'downloads'].includes(store.getters.getSettingsWindowView)
))
const showDownloadsButton = computed(() => (
  supportsYtDlp &&
  store.getters.getEnableDownloads &&
  store.getters.getMoveDownloadsToAppHeader &&
  !(settingsWindowMinimized.value && settingsWindowView.value === 'downloads')
))
const showSettingsButton = computed(() => (
  (isElectron || process.env.IS_CAPACITOR) &&
  store.getters.getMoveSettingsToAppHeader &&
  !(settingsWindowMinimized.value && !['about', 'downloads'].includes(settingsWindowView.value))
))
const minimizedSettingsWindowTitle = computed(() => {
  if (settingsWindowView.value === 'about') return t('About.About')
  if (settingsWindowView.value === 'downloads') return t('Settings.Download Settings.Download Settings')
  return t('Settings.Settings')
})
const minimizedSettingsWindowIcon = computed(() => {
  if (settingsWindowView.value === 'about') return ['fas', 'circle-info']
  if (settingsWindowView.value === 'downloads') return ['fas', 'download']
  return ['fas', 'gear']
})
const restoreSettingsWindowLabel = computed(() => `${t('Restore')}: ${minimizedSettingsWindowTitle.value}`)

function toggleDownloadsWindow() {
  store.dispatch(downloadsWindowOpen.value ? 'closeSettingsWindowToIcon' : 'openSettingsWindowFromIcon', 'downloads')
}

function openSyncSettings() {
  store.commit('setSettingsWindowSection', 'sync')
  store.dispatch('showSettingsWindow')
}

function toggleSettingsWindow() {
  store.dispatch(settingsWindowOpen.value ? 'closeSettingsWindowToIcon' : 'openSettingsWindowFromIcon')
}

function restoreSettingsWindow() {
  store.dispatch('restoreSettingsWindow')
}

const usingOnlySearchHistoryResults = computed(() => lastSuggestionQuery.value.length === 0)

const searchPlatforms = computed(() => getSearchPlatforms(store.getters.getDisabledPlatforms))

/**
 * Searches of platforms that the user turned off, or that this build doesn't
 * search, can come from sync. They would open on YouTube, so they aren't listed.
 * @param {{ searchSettings: { platform?: string } }} entry
 */
function isOnAvailablePlatform({ searchSettings: { platform } }) {
  return platform === undefined || searchPlatforms.value.includes(platform)
}

/** @type {import('vue').ComputedRef<object[]>} */
const latestMatchingSearchHistoryEntries = computed(() => {
  return store.getters.getLatestMatchingSearchHistoryEntries(lastSuggestionQuery.value, isOnAvailablePlatform)
})

/** @type {import('vue').ComputedRef<object[]>} */
const latestSearchHistoryEntries = computed(() => store.getters.getSearchHistoryEntries.filter(isOnAvailablePlatform))

const activeSearchHistoryEntries = computed(() => usingOnlySearchHistoryResults.value
  ? latestSearchHistoryEntries.value
  : latestMatchingSearchHistoryEntries.value)

const searchFilterLabels = computed(() => getSearchFilterLabels(t))

/**
 * @param {{ query: string, searchSettings: object, linkType?: 'video' | 'channel', title?: string }} entry
 * @returns {string}
 */
function getSearchHistoryEntryDisplayText(entry) {
  if (entry.linkType != null) return entry.title ?? entry.query

  const settings = entry.searchSettings
  const platform = settings.platform ?? YOUTUBE
  const filterLabels = getActiveSearchFilters({ ...settings, platform }, searchFilterLabels.value, t, locale.value).map(({ label }) => label)
  if (platform !== YOUTUBE) filterLabels.unshift(getSearchPlatformName(platform, t))

  return filterLabels.length === 0
    ? entry.query
    : `${entry.query} (${filterLabels.join(', ')})`
}

const SEARCH_HISTORY_LINK_ICONS = { video: 'circle-play', channel: 'circle-user' }

/**
 * @param {{ query: string, searchSettings: object, linkType?: 'video' | 'channel', title?: string }} entry
 * @returns {string}
 */
function getSearchHistoryEntryAriaLabel(entry) {
  const text = getSearchHistoryEntryDisplayText(entry)
  switch (entry.linkType) {
    case 'video':
      return t('Search Bar.Video Link', { title: text })
    case 'channel':
      return t('Search Bar.Channel Link', { title: text })
    default:
      return text
  }
}

/** @type {import('vue').ComputedRef<string>} */
const searchFilterTabId = computed(() => getSearchFilterTabId(store.getters.getPresentedTabId))

/** @type {import('vue').ComputedRef<any>} */
const searchSettings = computed(() => store.getters.getSearchSettings(searchFilterTabId.value))

const activeDataList = computed(() => {
  // show latest search history when the search bar is empty
  if (usingOnlySearchHistoryResults.value) {
    return latestSearchHistoryEntries.value.map(getSearchHistoryEntryQuery)
  }

  const searchHistoryNames = latestMatchingSearchHistoryEntries.value.map(getSearchHistoryEntryQuery)
  const searchResults = [...searchHistoryNames]

  if (enableSearchSuggestions.value) {
    for (const searchSuggestion of searchSuggestionsDataList.value) {
      // prevent duplicate results between search history entries and YT search suggestions
      if (searchHistoryNames.includes(searchSuggestion)) {
        continue
      }

      searchResults.push(searchSuggestion)

      if (searchResults.length === SEARCH_RESULTS_DISPLAY_LIMIT) {
        break
      }
    }
  }

  return searchResults
})

const searchHistoryEntriesCount = computed(() => activeSearchHistoryEntries.value.length)

// The getters run only for the rows FtInput renders.
const activeDataListProperties = computed(() => {
  const properties = []

  for (let i = 0; i < activeDataList.value.length; i++) {
    const queryText = activeDataList.value[i]
    const searchHistoryEntry = activeSearchHistoryEntries.value[i]

    properties.push(i < searchHistoryEntriesCount.value
      ? {
          isLink: true,
          isRemoveable: true,
          isSearchHistory: true,
          searchHistoryEntry,
          iconName: SEARCH_HISTORY_LINK_ICONS[searchHistoryEntry.linkType] ?? 'clock-rotate-left',
          get href() { return getSearchResultHref(queryText, searchHistoryEntry.searchSettings) },
          get displayText() { return getSearchHistoryEntryDisplayText(searchHistoryEntry) },
          get ariaLabel() { return getSearchHistoryEntryAriaLabel(searchHistoryEntry) },
        }
      : {
          isLink: true,
          isRemoveable: false,
          isSearchHistory: false,
          iconName: 'magnifying-glass',
          get href() { return getSearchResultHref(queryText) },
        }
    )
  }

  return properties
})

const isArrowBackwardDisabled = computed(() => !logicalHistoryState.value.canGoBack)
const isArrowForwardDisabled = computed(() => !logicalHistoryState.value.canGoForward)

function toggleSideNav() {
  store.commit('toggleSideNav')
  // The watch page overlay opens over the page for the moment, so only the
  // sidebar's normal state is remembered.
  if (!useWatchSideNavOverlay.value) {
    store.dispatch('updateExpandSideBar', store.getters.getIsSideNavOpen)
  }
}

const searchFilterValueChanged = computed(() => hasSearchFilters(searchSettings.value))

/** Tells where a search goes, unless it goes to YouTube like in builds without other platforms */
const searchPlaceholder = computed(() => {
  const { platform } = searchSettings.value
  if (platform === YOUTUBE) return t('Search / Go to URL')
  return platform === ALL_PLATFORMS
    ? t('Search Bar.Search All Platforms')
    : t('Search Bar.Search Platform', { platform: getSearchPlatformName(platform, t) })
})

function showSearchFilters() {
  store.dispatch('showSearchFilters')
}

function clearSearchFilters() {
  store.commit('setSearchSettings', { tabId: searchFilterTabId.value, value: defaultSearchSettings(searchSettings.value.platform) })
  rerunPresentedSearchWithFilters()
}

watch(() => store.getters.getShowSearchFilters, (shown, wasShown) => {
  if (wasShown && !shown) {
    rerunPresentedSearchWithFilters()
  }
})

/**
 * Applies changed search filters to the search results that are already shown.
 */
function rerunPresentedSearchWithFilters() {
  const presented = presentedRoute.value
  const searchText = presented == null ? null : getSearchTextFromPath(presented.path)
  if (searchText == null ||
    searchFiltersMatch(getSearchSettingsFromRouteQuery(presented.query, store.getters.getLastSearchPlatform), searchSettings.value)) {
    return
  }

  const destination = getTextSearchDestination(searchText, null)
  const { spellCorrection } = presented.query
  openInternalPath({
    ...destination,
    query: spellCorrection == null ? destination.query : { ...destination.query, spellCorrection },
  })
}

const searchInput = useTemplateRef('searchInput')

// The search bar renders once for the whole window and is shared by every
// logical tab, so the store keeps its text per tab.
const currentSearchText = computed({
  get: () => store.getters.getSearchText(searchFilterTabId.value) ?? '',
  set: value => store.commit('setSearchText', { tabId: searchFilterTabId.value, value }),
})
// The pinned phone search pill shows the text while the input is hidden.
const pinnedSearchText = computed(() => currentSearchText.value.trim())

/**
 * @param {string} path
 * @returns {string | null}
 */
function getSearchTextFromPath(path) {
  const encodedQuery = path.match(/^\/search\/(.+)$/)?.[1]
  if (encodedQuery == null) {
    return null
  }

  try {
    return decodeURIComponent(encodedQuery)
  } catch {
    return encodedQuery
  }
}

const presentedRoute = computed(() => {
  const tabId = store.getters.getPresentedTabId
  return store.getters.getTabById(tabId)?.route ?? null
})

const presentedRoutePath = computed(() => presentedRoute.value?.path ?? '')

watch([searchFilterTabId, presentedRoutePath], ([tabId, path], [previousTabId]) => {
  // Tab switches show that tab's text, see the watcher below. Route changes
  // within one tab restore the submitted query from navigation history.
  if (tabId !== previousTabId) {
    return
  }

  const searchText = getSearchTextFromPath(path)
  if (searchText != null) {
    updateSearchInputText(searchText)
    cancelSearchSuggestions()
  }
})

watch(searchFilterTabId, (tabId, previousTabId) => {
  if (store.getters.getSearchText(tabId) == null) {
    // Restored tabs show their search query. Before the first tab is presented,
    // text is kept under 'web' (e.g. a search carried into a new window).
    const carriedText = previousTabId === 'web' ? store.getters.getSearchText('web') : null
    store.commit('setSearchText', {
      tabId,
      value: getSearchTextFromPath(presentedRoutePath.value) ?? carriedText ?? '',
    })
  }
  if (previousTabId === 'web') store.commit('setSearchText', { tabId: 'web', value: undefined })

  if (phoneLayout.value) closePhoneSearch()
  cancelSearchSuggestions()
  lastSuggestionQuery.value = ''
})

/**
 * @typedef {{ linkType: 'video', videoId: string } | { linkType: 'channel', channelId: string, url: string }} SearchHistoryLink
 */

/** Loads the platform route matchers only when a search is an external media URL. */
async function getExternalSearchDestination(queryText) {
  const { getExternalUrlRoute } = await import('../../helpers/externalMediaUrl')
  return { ...getExternalUrlRoute(queryText, store.getters.getDisabledPlatforms), searchQueryText: queryText }
}

/**
 * @param {string} rawQueryText
 * @param {object | null} selectedSearchSettings
 * @param {{ tabId: string | null, opensNewPage: boolean } | null} [clipSource] Clip links need a request, so rows that only show a link leave them unresolved
 * @returns {Promise<{ path: string, query?: object, searchQueryText: string, link?: SearchHistoryLink } | null>} `null` for a clip whose tab moved on meanwhile
 */
async function getSearchDestination(rawQueryText, selectedSearchSettings = null, clipSource = null) {
  const queryText = rawQueryText.trim()
  if (isPlainSearchText(queryText)) return getTextSearchDestination(queryText, selectedSearchSettings)

  if (supportsYtDlp && shouldOpenExternalMediaUrl(queryText, store.getters.getCurrentInvidiousInstanceUrl)) {
    return getExternalSearchDestination(queryText)
  }

  let result = await store.dispatch('getYoutubeUrlInfo', queryText)
  if (result.urlType === 'clip' && clipSource) {
    const { getClipVideoInfo } = await import('../../helpers/videoMetadata')
    result = await getClipVideoInfo(result.clipId, clipSource.tabId, clipSource.opensNewPage)
    if (result === null) return null
  }

  switch (result.urlType) {
    case 'video': {
      const { videoId, timestamp, playlistId, commentId, isShort } = result
      const query = {}

      if (isShort) query.short = 'true'
      if (timestamp) query.timestamp = timestamp
      if (playlistId?.length > 0) query.playlistId = playlistId
      if (commentId) query.commentId = commentId

      return { path: `/watch/${videoId}`, query, searchQueryText: queryText, link: { linkType: 'video', videoId } }
    }

    case 'playlist':
      return {
        path: `/playlist/${result.playlistId}`,
        query: result.query,
        searchQueryText: queryText
      }

    case 'search':
      return {
        path: `/search/${encodeURIComponent(result.searchQuery)}`,
        query: result.query,
        searchQueryText: result.searchQuery
      }

    case 'hashtag':
      return {
        path: `/hashtag/${encodeURIComponent(result.hashtag)}`,
        searchQueryText: `#${result.hashtag}`
      }

    case 'post':
      return {
        path: `/post/${result.postId}`,
        query: result.query,
        searchQueryText: queryText
      }

    case 'channel':
      return {
        path: `/channel/${result.channelId}/${result.subPath}`,
        query: { url: result.url },
        searchQueryText: queryText,
        link: { linkType: 'channel', channelId: result.channelId, url: result.url }
      }

    case 'trending':
    case 'subscriptions':
    case 'history':
    case 'userplaylists':
      return { path: `/${result.urlType}`, searchQueryText: queryText }

    case 'invalid_url':
    default: {
      if (supportsYtDlp && shouldOpenExternalMediaUrl(queryText, store.getters.getCurrentInvidiousInstanceUrl)) {
        return getExternalSearchDestination(queryText)
      }
      return getTextSearchDestination(queryText, selectedSearchSettings)
    }
  }
}

/**
 * Entries of the search history run on the platform they were searched on.
 * @param {object} entrySettings
 */
function getEntrySearchSettings(entrySettings) {
  return getAvailableSearchSettings(entrySettings, store.getters.getDisabledPlatforms)
}

/**
 * @param {string} queryText
 * @param {object | null} selectedSearchSettings
 */
function getTextSearchDestination(queryText, selectedSearchSettings) {
  return {
    path: `/search/${encodeURIComponent(queryText)}`,
    query: getSearchRouteQuery(selectedSearchSettings ? getEntrySearchSettings(selectedSearchSettings) : searchSettings.value),
    searchQueryText: queryText
  }
}

/**
 * URLs need a scheme separator, and handles are the only scheme-less text
 * treated as one. Anything else is searched without the URL parsing in
 * `getYoutubeUrlInfo`, which throws twice for plain text.
 * @param {string} queryText trimmed text
 */
function isPlainSearchText(queryText) {
  return !queryText.includes(':') && !CHANNEL_HANDLE_REGEX.test(queryText)
}

/**
 * @param {string} text
 */
function containsWebLink(text) {
  return /https?:\/\/\S/i.test(text)
}

/**
 * Whether the text may have several links, such as ones copied from a chat.
 * @param {string} queryText trimmed text
 */
function mayContainLinkBatch(queryText) {
  return (queryText.match(/https?:\/\/\S/gi)?.length ?? 0) >= 2
}

// Links are resolved only for the rows FtInput renders, as the complete search
// history can have thousands of entries. URL entries resolve asynchronously.
let searchResultHrefs = new Map()
const resolvedUrlHrefs = shallowReactive(new Map())
let pendingUrlHrefs = new Set()
const searchHrefGeneration = ref(0)

// Addresses of channels resolve by the platforms the user uses
watch([searchSettings, () => store.getters.getDisabledPlatforms], () => {
  searchHrefGeneration.value++
  searchResultHrefs = new Map()
  pendingUrlHrefs = new Set()
  resolvedUrlHrefs.clear()
}, { deep: true })

/**
 * @param {string} rawQueryText
 * @param {object | null} selectedSearchSettings
 * @returns {string | undefined}
 */
function getSearchResultHref(rawQueryText, selectedSearchSettings = null) {
  // Read during render, so changed search filters re-render the links.
  const generation = searchHrefGeneration.value
  const key = JSON.stringify([rawQueryText, selectedSearchSettings])
  const cachedHref = searchResultHrefs.get(key)
  if (cachedHref !== undefined) return cachedHref

  const queryText = rawQueryText.trim()
  if (isPlainSearchText(queryText)) {
    const destination = getTextSearchDestination(queryText, selectedSearchSettings)
    const href = router.resolve({ path: destination.path, query: destination.query }).href
    // Typed suggestions add entries for as long as the app runs.
    if (searchResultHrefs.size >= 1000) searchResultHrefs.clear()
    searchResultHrefs.set(key, href)
    return href
  }

  const href = resolvedUrlHrefs.get(key)
  if (href === undefined && !pendingUrlHrefs.has(key)) {
    pendingUrlHrefs.add(key)
    getSearchDestination(rawQueryText, selectedSearchSettings).then(destination => {
      if (generation === searchHrefGeneration.value) {
        resolvedUrlHrefs.set(key, router.resolve({ path: destination.path, query: destination.query }).href)
      }
    }).catch(error => {
      console.error(error)
    }).finally(() => {
      if (generation === searchHrefGeneration.value) pendingUrlHrefs.delete(key)
    })
  }
  return href
}

/**
 * @param {string} queryText
 * @param {object} options
 * @param {MouseEvent | KeyboardEvent} options.event
 * @param {{ isSearchHistory?: boolean, searchHistoryEntry?: object }} [options.dataListProperty] the selected row
 */
async function goToSearch(queryText, { event, dataListProperty }) {
  const doCreateNewWindow = event && event.shiftKey
  const ctrlOrCmdPressed = event && ((process.platform !== 'darwin' && event.ctrlKey) ||
    (process.platform === 'darwin' && event.metaKey))
  const isMiddleClick = event?.type === 'auxclick' && event.button === 1
  const doCreateNewTab = (ctrlOrCmdPressed || isMiddleClick) && !doCreateNewWindow
  // Ctrl/Cmd+Enter switches to the new tab, but clicks open it like links do
  const background = isMiddleClick || (doCreateNewTab && event?.type === 'click' && store.getters.getOpenNewTabsInBackground)
  const makeActive = !background

  if (!background) {
    searchInput.value?.blur()
    if (phoneLayout.value) showSearchContainer.value = false
  }

  const loadedLinkPreview = linkPreview.value
  cancelSearchSuggestions()
  cancelLinkPreview()

  const selectedSearchHistoryEntry = dataListProperty?.isSearchHistory ? dataListProperty.searchHistoryEntry : null
  const selectedSearchSettings = selectedSearchHistoryEntry?.searchSettings

  // A link opens the same page with any filters, so it keeps the current ones.
  if (selectedSearchSettings != null && selectedSearchHistoryEntry.linkType == null && !doCreateNewTab && !doCreateNewWindow) {
    store.commit('setSearchSettings', { tabId: searchFilterTabId.value, value: getEntrySearchSettings(selectedSearchSettings) })
  }

  // Query text copied to new window = can be removed from current window
  if (doCreateNewWindow) updateSearchInputText('')

  // The viewer can switch tabs or profiles or clear the history while the address resolves, so
  // its page stays with the tab it was entered in, and its entry with the time and profile
  const sourceTabId = navigation.getPresentedTabId()
  const incognito = store.getters.getTabIncognito(sourceTabId)
  const enteredAt = Date.now()
  const dataScope = getDataScope()
  const found = await getSearchDestination(queryText, selectedSearchSettings, { tabId: sourceTabId, opensNewPage: doCreateNewTab || doCreateNewWindow })
  if (found === null) return
  const { link, ...destination } = found
  const lazyLoad = isUnloadedBackgroundTabClick(event)
  const preview = loadedLinkPreview?.queryText === destination.searchQueryText ? loadedLinkPreview : null
  if (link && !incognito && store.getters.getRememberSearchHistory && getDataScope() === dataScope) {
    // Outside Electron, a new tab can be another browser tab, whose page cannot report its title here.
    const loadsHere = !doCreateNewWindow && !lazyLoad && (!doCreateNewTab || !!process.env.IS_ELECTRON)
    saveLinkToSearchHistory(destination.searchQueryText, link, preview?.title, loadsHere, enteredAt).catch(error => {
      console.error('Unable to save the link to the search history', error)
    })
  }
  // A link shown with its title, in the preview or the search history, opens a tab with that title
  const linkTitle = selectedSearchHistoryEntry?.linkType != null ? selectedSearchHistoryEntry.title : preview?.title
  openInternalPath({
    ...destination,
    title: getNonBlankTitle(linkTitle),
    avatar: preview && !preview.videoId ? preview.avatar ?? null : null,
    doCreateNewWindow,
    doCreateNewTab,
    makeActive,
    lazyLoad,
    incognito,
    tabId: sourceTabId,
  })
}

/** Replaces the search text with the clipboard's and submits it, like an address bar's "Paste and Go". */
async function pasteAndSearch() {
  let text
  try {
    // Line breaks become spaces, as when pasting into the field
    text = (await clipboard.readText()).replaceAll(/[\r\n]+/g, ' ').trim()
  } catch (error) {
    console.error('Unable to read the clipboard', error)
    showToast(t('Color Picker.Clipboard Unavailable'))
    return
  }
  if (text === '') return

  searchInput.value?.focus()
  searchInput.value?.select()
  searchInput.value?.insertText(text)
  const sourceTabId = navigation.getPresentedTabId()

  // Several links show actions for all of them below the field instead
  if (mayContainLinkBatch(text) && (await findPastedLinks(text)).length >= 2) return
  // The viewer can edit the text or switch tabs while the links resolve
  if (currentSearchText.value !== text || navigation.getPresentedTabId() !== sourceTabId) return
  await goToSearch(text, {})
}

/** @param {string} text */
async function findPastedLinks(text) {
  const { extractPastedLinks } = await import('../../helpers/pastedLinks')
  return extractPastedLinks(
    text,
    url => store.dispatch('getYoutubeUrlInfo', url),
    store.getters.getCurrentInvidiousInstanceUrl
  )
}

function cancelSearchSuggestions() {
  clearTimeout(suggestionTimeout)
  suggestionController?.abort()
  suggestionController = null
}

/**
 * A TV remote moves the focus between the field and its suggestions and
 * preview, which keep loading until the focus moves anywhere else.
 * @param {FocusEvent} event
 */
function handleSearchFocusOut(event) {
  const next = event.relatedTarget
  if (next instanceof Element && (next.matches('.searchInput .ft-input') || next.closest('.searchInput .options') !== null)) return
  cancelSearchSuggestions()
  cancelLinkPreview()
}

function handleSearchInputClear() {
  updateSearchInputText('')
  searchSuggestionsDataList.value = []
}

/**
 * @param {string} text
 */
function updateSearchInputText(text) {
  cancelSearchSuggestions()
  resetLinkPreview()
  lastSuggestionQuery.value = ''
  currentSearchText.value = text
}

/**
 * @param {string} query
 */
function getSearchSuggestionsDebounce(query) {
  currentSearchText.value = query
  updateLinkPreview(query)
  if (process.env.SUPPORTS_LOCAL_API && backendPreference.value === 'local' && query.trim() !== '') {
    import('../../helpers/api/local')
      .then(({ warmLocalVisitorData }) => warmLocalVisitorData())
      .catch(() => {})
  }
  if (query === lastSuggestionQuery.value &&
      (suggestionController != null || completedSuggestionQuery === query.trim())) return

  cancelSearchSuggestions()
  completedSuggestionQuery = null
  lastSuggestionQuery.value = query
  // Suggestions for links are never useful, and would send them to the suggestion service.
  if (!enableSearchSuggestions.value || query.trim() === '' || containsWebLink(query)) {
    searchSuggestionsDataList.value = []
    return
  }

  const controller = new AbortController()
  suggestionController = controller
  suggestionTimeout = setTimeout(() => loadSearchSuggestions(query.trim(), controller), 200)
}

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)
/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

watch([enableSearchSuggestions, backendPreference, backendFallback], () => {
  cancelSearchSuggestions()
  resetLinkPreview()
  completedSuggestionQuery = null
  searchSuggestionsDataList.value = []
})

/**
 * @param {string} query
 * @param {AbortController} controller
 */
async function loadSearchSuggestions(query, controller) {
  const { signal } = controller
  if (signal.aborted) return
  try {
    let suggestions
    if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)) {
      try {
        const { getInvidiousSearchSuggestions } = await import('../../helpers/api/invidious')
        const requestSignal = invidiousFallbackSignal({ backend: backendPreference.value, fallback: backendFallback.value }, signal)
        suggestions = (await getInvidiousSearchSuggestions(query, requestSignal)).suggestions
      } catch (error) {
        if (signal.aborted || !process.env.SUPPORTS_LOCAL_API || !backendFallback.value) throw error
        showInvidiousFallbackToast(backendPreference.value)
        const { getLocalSearchSuggestions } = await import('../../helpers/api/local')
        suggestions = await getLocalSearchSuggestions(query, signal)
      }
    } else {
      const { getLocalSearchSuggestions } = await import('../../helpers/api/local')
      suggestions = await getLocalSearchSuggestions(query, signal)
    }
    if (!signal.aborted) {
      searchSuggestionsDataList.value = suggestions
      completedSuggestionQuery = query
    }
  } catch (error) {
    if (!signal.aborted) console.error('Error getting search suggestions', error)
  } finally {
    if (suggestionController === controller) suggestionController = null
  }
}

/**
 * @param {string} query
 */
function updateLinkPreview(query) {
  const queryText = query.trim()
  if (queryText === linkPreviewQuery) return

  resetLinkPreview()
  // Unlike the preview of one link, the actions for several make no requests until chosen.
  if (isPlainSearchText(queryText) || (!enableSearchSuggestions.value && !mayContainLinkBatch(queryText))) return

  const controller = new AbortController()
  linkPreviewQuery = queryText
  linkPreviewController = controller
  loadLinkPreview(queryText, controller.signal).catch(error => {
    if (!controller.signal.aborted) console.error('Unable to load the link preview', error)
  }).finally(() => {
    if (linkPreviewController === controller) linkPreviewController = null
  })
}

/** Stops loading, but keeps a loaded preview for when the search is focused again. */
function cancelLinkPreview() {
  if (linkPreviewController !== null) resetLinkPreview()
}

function resetLinkPreview() {
  linkPreviewController?.abort()
  linkPreviewController = null
  linkPreviewQuery = null
  linkPreview.value = null
}

/**
 * @param {{ title: string, author?: string, lengthSeconds?: number, isLive?: boolean }} video
 */
function getVideoPreviewText(video) {
  return { title: video.title, details: video.author, video: !video.isLive && video.lengthSeconds > 0 ? video : null }
}

/**
 * @param {string} queryText
 * @param {AbortSignal} signal
 */
async function loadLinkPreview(queryText, signal) {
  // Wait until a link typed by hand is complete instead of loading every prefix.
  await new Promise(resolve => setTimeout(resolve, 250))
  if (signal.aborted) return

  if (mayContainLinkBatch(queryText)) {
    const links = await findPastedLinks(queryText)
    if (signal.aborted) return
    if (links.length >= 2) {
      linkBatch = await import('../../helpers/linkBatch')
      if (signal.aborted) return
      linkPreview.value = { queryText, links }
      return
    }
    if (!enableSearchSuggestions.value) return
  }

  let result
  try {
    result = await store.dispatch('getYoutubeUrlInfo', queryText)
  } catch {
    return
  }
  if (signal.aborted) return
  if (result.urlType === 'video') await loadVideoLinkPreview(queryText, result.videoId, signal)
  else if (result.urlType === 'channel') await loadChannelLinkPreview(queryText, result, signal)
}

/**
 * @param {string} queryText
 * @param {string} videoId
 * @param {AbortSignal} signal
 */
async function loadVideoLinkPreview(queryText, videoId, signal) {
  const preview = { queryText, videoId }
  const watchedVideo = store.getters.getHistoryCacheById[videoId]
  if (watchedVideo) {
    linkPreview.value = { ...preview, ...getVideoPreviewText(watchedVideo) }
    return
  }

  linkPreview.value = preview
  try {
    const { loadVideoMetadata } = await import('../../helpers/videoMetadata')
    const video = await loadVideoMetadata(videoId, signal)
    linkPreview.value = { ...preview, ...getVideoPreviewText(video) }
  } catch (error) {
    if (signal.aborted) return
    // Submitting the link still opens the watch page, which explains the
    // failure. Focusing the search again retries.
    linkPreviewQuery = null
    linkPreview.value = null
    throw error
  }
}

/**
 * Loaded before the actions show, so that they start with the profile, account
 * and tab in use at the click.
 * @type {typeof import('../../helpers/linkBatch') | null}
 */
let linkBatch = null

/**
 * @param {'queue' | 'playlist' | 'subscribe' | 'save' | 'tabs'} action
 * @param {import('../../helpers/pastedLinks').PastedLink[]} links
 */
async function runLinkBatchAction(action, links) {
  searchInput.value?.blur()
  if (phoneLayout.value) showSearchContainer.value = false
  const run = {
    queue: linkBatch.addLinkedVideosToQueue,
    playlist: linkBatch.addLinkedVideosToPlaylist,
    subscribe: linkBatch.subscribeToLinkedChannels,
    save: linkBatch.saveLinkedPlaylists,
    tabs: linkBatch.openLinksInTabs
  }[action]
  try {
    await run(links)
  } catch (error) {
    console.error('Unable to use the pasted links', error)
  }
}

/**
 * @param {string | null | undefined} url
 * @param {boolean} fromYoutube whether Invidious users get it proxied
 */
function getChannelPreviewAvatar(url, fromYoutube) {
  if (typeof url !== 'string' || url === '') return null
  // Twice the displayed size, instead of the 176px default.
  url = url.replace(/=s\d+/, '=s108')
  return fromYoutube && backendPreference.value === 'invidious' ? youtubeImageUrlToInvidious(url) : url
}

/**
 * @param {string | null} handle
 * @param {number | null} [subscriberCount]
 */
function getChannelPreviewDetails(handle, subscriberCount) {
  return [
    handle,
    subscriberCount == null ? null : t('Global.Counts.Subscriber Count', { count: formatSubscriberCount(subscriberCount) }, subscriberCount)
  ].filter(Boolean).join(' • ')
}

/**
 * Unlike a video, a channel only shows a preview once it is found, as
 * handles typed by hand often name no channel until they are complete.
 * @param {string} queryText
 * @param {{ channelId: string, url: string }} result
 * @param {AbortSignal} signal
 */
async function loadChannelLinkPreview(queryText, { channelId, url }, signal) {
  const subscribedChannel = findSubscribedChannel(channelId, url)
  if (subscribedChannel) {
    linkPreview.value = {
      queryText,
      avatar: getChannelPreviewAvatar(subscribedChannel.thumbnail, true),
      title: subscribedChannel.name,
      details: getChannelPreviewDetails(subscribedChannel.handle ?? null)
    }
    return
  }

  let channel = null
  try {
    const { loadChannelSummary } = await import('../../helpers/channels')
    channel = await loadChannelSummary(channelId, url, { preference: backendPreference.value, fallback: backendFallback.value }, signal)
  } finally {
    // Focusing the search again retries.
    if (channel === null && !signal.aborted) linkPreviewQuery = null
  }
  if (channel === null) return

  linkPreview.value = {
    queryText,
    avatar: getChannelPreviewAvatar(channel.thumbnail, false),
    title: channel.name,
    details: getChannelPreviewDetails(channel.handle ?? getChannelHandleFromUrl(url), channel.subscriberCount)
  }
}

/**
 * @param {string} channelId
 * @param {string} url
 * @returns {{ name: string, thumbnail?: string, handle?: string } | undefined} a subscribed channel with a name
 */
function findSubscribedChannel(channelId, url) {
  const urlHandle = getChannelHandleFromUrl(url)?.toLowerCase()
  const subscriptions = store.getters.getSubscribedChannelsById
  const channel = subscriptions.get(channelId) ??
    (urlHandle ? [...subscriptions.values()].find(channel => channel.handle?.toLowerCase() === urlHandle) : undefined)
  return typeof channel?.name === 'string' && channel.name.trim() ? channel : undefined
}

/**
 * Saves a pasted video or channel link to the search history with the title
 * of what it links to, so the entry can be found again by that title.
 * @param {string} queryText the trimmed link
 * @param {SearchHistoryLink} link
 * @param {string | undefined} previewTitle the title the link preview loaded
 * @param {boolean} loadsHere whether the link opens a page in this window that loads right away
 * @param {number} lastUpdatedAt when the link was entered
 */
async function saveLinkToSearchHistory(queryText, link, previewTitle, loadsHere, lastUpdatedAt) {
  const dataScope = getDataScope()
  const savedTitle = store.getters.getSearchHistoryEntries
    .find(entry => entry.linkType === link.linkType && entry.query === queryText && entry.title)?.title
  let title = getNonBlankTitle(previewTitle) ?? savedTitle

  if (title === undefined) {
    try {
      title = await loadSearchHistoryLinkTitle(link, loadsHere)
    } catch (error) {
      // The entry still opens the link, which it shows instead.
      console.error('Unable to load the title of a link in the search history', error)
    }
    // Turning off the history or switching to a profile with separate data
    // meanwhile drops this save. The datastore drops it when the history was cleared.
    if (!store.getters.getRememberSearchHistory || getDataScope() !== dataScope) return
  }

  await store.dispatch('updateSearchHistoryEntry', { query: queryText, lastUpdatedAt, linkType: link.linkType, title })
}

/**
 * @param {SearchHistoryLink} link
 * @param {boolean} loadsHere whether the link opens a page in this window that loads right away
 * @returns {Promise<string | undefined>}
 */
async function loadSearchHistoryLinkTitle(link, loadsHere) {
  const knownTitle = link.linkType === 'video'
    ? getNonBlankTitle(store.getters.getHistoryCacheById[link.videoId]?.title)
    : getNonBlankTitle(findSubscribedChannel(link.channelId, link.url)?.name)
  if (knownTitle !== undefined) return knownTitle

  const signal = AbortSignal.timeout(30_000)
  // The opened page loads the video or channel anyway. Without its title, the entry shows the link.
  if (loadsHere) {
    return waitForLoadedPageTitle(link.linkType === 'video' ? `video:${link.videoId}` : `channel:${link.url}`, signal)
  }
  if (link.linkType === 'video') {
    const { loadVideoMetadata } = await import('../../helpers/videoMetadata')
    return getNonBlankTitle((await loadVideoMetadata(link.videoId, signal)).title)
  }
  const { loadChannelSummary } = await import('../../helpers/channels')
  const channel = await loadChannelSummary(link.channelId, link.url, { preference: backendPreference.value, fallback: backendFallback.value }, signal)
  return getNonBlankTitle(channel?.name)
}

/**
 * Blank titles, which imported watch history can contain, fall through to the next source.
 * @param {unknown} title
 * @returns {string | undefined}
 */
function getNonBlankTitle(title) {
  return typeof title === 'string' && title.trim() !== '' ? title : undefined
}

/**
 * @param {string} query
 * @param {object} options
 * @param {number} options.dataListIndex
 */
function removeSearchHistoryEntryInDbAndCache(query, { dataListIndex }) {
  const searchHistoryEntry = activeSearchHistoryEntries.value[dataListIndex]
  if (searchHistoryEntry == null) {
    return
  }

  store.dispatch('removeSearchHistoryEntry', searchHistoryEntry._id)
  store.commit('removeFromSessionSearchHistory', {
    query,
    searchSettings: searchHistoryEntry.searchSettings,
  })
}

async function focusSearch(selectText = false) {
  if (hideSearchBar.value) return
  await leaveFullWindow()
  showSearchContainer.value = true
  await nextTick()
  searchInput.value?.focus()
  if (selectText === true) searchInput.value?.select()
}

/** @type {string | null} the blank new tab that focuses the search once it shows */
let searchFocusTabId = null

// Like the address bar of browsers' new tabs. Vim-style keys act on the page
// instead, and phone layouts would open their search over it.
function focusSearchOfNewTab() {
  const presentedTabId = store.getters.getPresentedTabId
  if (searchFocusTabId === null) return
  if (searchFocusTabId !== presentedTabId) {
    // Another tab was selected before the new one showed
    if (searchFocusTabId !== store.getters.getActiveTabId) searchFocusTabId = null
    return
  }
  searchFocusTabId = null
  if (phoneLayout.value || store.getters.getVimNavigation ||
    (store.getters.getSettingsWindowOpen && !store.getters.getSettingsWindowMinimized)) return
  searchInput.value?.focusWithoutOptions()
}

watch(() => store.getters.getPresentedTabId, focusSearchOfNewTab, { flush: 'post' })

// All tabs share the search field, whose focus would keep the next tab's keys.
watch(() => store.getters.getActiveTabId, (_tabId, previousTabId) => {
  if (previousTabId != null) searchInput.value?.blur()
})

function closePhoneSearch(event) {
  if (!phoneLayout.value || !showSearchContainer.value) return
  event?.preventDefault()
  event?.stopPropagation()
  searchInput.value?.blur()
  showSearchContainer.value = false
  nextTick(() => {
    const trigger = tvLayout.value
      ? document.querySelector('.tvNavRail .tvSearchItem')
      : pinnedSearchTrigger.value ?? searchTrigger.value
    trigger?.focus({ preventScroll: true })
  })
}

const searchContainer = useTemplateRef('searchContainer')
const OUTSIDE_PRESS_FOLLOW_UP_EVENTS = ['pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'contextmenu', 'click', 'auxclick']
// Set from the outside press until its click, or the next press when it has none.
let swallowOutsidePress = false

/**
 * Like a modal, the focused phone search closes on the first press outside it
 * and keeps that press from reaching the page underneath. The search field's
 * own context menu is not outside it.
 * @param {PointerEvent} event
 */
function handleOutsidePointerDown(event) {
  swallowOutsidePress = false
  const container = searchContainer.value
  if (!phoneLayout.value || !showSearchContainer.value || container == null ||
    !container.contains(document.activeElement) || container.contains(event.target) ||
    event.target.closest('.contextMenu') !== null) return
  swallowOutsidePress = true
  event.preventDefault()
  event.stopImmediatePropagation()
  closePhoneSearch()
}

/** @param {Event} event */
function swallowOutsidePressEvent(event) {
  if (!swallowOutsidePress) return
  if (event.type === 'click' || event.type === 'auxclick') {
    swallowOutsidePress = false
    // Keyboard clicks have no detail and never belong to the swallowed press.
    if (event.detail === 0) return
  }
  // Window touch listeners are passive, so touches only stop propagating.
  if (!event.type.startsWith('touch')) event.preventDefault()
  event.stopImmediatePropagation()
}

function handleFocusSearch() {
  setTimeout(() => focusSearch(true), 0)
}

/**
 * @param {KeyboardEvent} event
 */
function handleKeyboardShortcuts(event) {
  const target = event.target
  const isTypingInInput = isTypingTarget(target)
  const shortcuts = appKeyboardShortcuts.value
  const focusSearchShortcut = [
    shortcuts.FOCUS_SEARCH,
    shortcuts.FOCUS_SEARCH_ALT,
    ...process.platform === 'darwin' ? [shortcuts.FOCUS_SEARCH_ALT_MAC] : [],
  ].some(shortcut => matchesKeyboardShortcut(event, shortcut))
  const slashShortcut = matchesKeyboardShortcut(event, shortcuts.FOCUS_SEARCH_ALT_SLASH)

  if (
    !hideSearchBar.value &&
    (focusSearchShortcut || (slashShortcut && !isTypingInInput))
  ) {
    event.preventDefault()

    // In order to prevent Klipper's "Synchronize contents of the clipboard
    // and the selection" feature from being triggered when running
    // Chromium on KDE Plasma, it seems both focus() focus and
    // select() have to be called asynchronously (see issue #2019).
    handleFocusSearch()
  }
}

/** @type {(() => void) | undefined} */
let removeFocusSearchListener

onMounted(() => {
  // The observer's initial report measures the header once layout completes,
  // avoiding a forced synchronous layout while the app shell is still mounting.
  for (const element of [header.value, navigationActions.value, headerActions.value]) {
    headerResizeObserver.observe(element)
  }
  // Store is not up-to-date when the component mounts, so we use timeout.
  setTimeout(() => {
    if (store.getters.getExpandSideBar && !useWatchSideNavOverlay.value && !store.getters.getIsSideNavOpen) {
      store.commit('toggleSideNav')
    }
  }, 0)

  window.addEventListener('opentubex:focus-search', handleFocusSearch)
  window.addEventListener('pointerdown', handleOutsidePointerDown, true)
  for (const type of OUTSIDE_PRESS_FOLLOW_UP_EVENTS) window.addEventListener(type, swallowOutsidePressEvent, true)

  const searchText = getSearchTextFromPath(presentedRoutePath.value)
  if (currentSearchText.value.length === 0 && searchText) {
    updateSearchInputText(searchText)
  }

  if (process.env.IS_ELECTRON) {
    window.addEventListener('keydown', handleKeyboardShortcuts)
    window.addEventListener('opentubex:paste-and-search', pasteAndSearch)

    removeFocusSearchListener = window.ftElectron.tabs.onFocusSearch(tabId => {
      searchFocusTabId = tabId
      focusSearchOfNewTab()
    })

    window.ftElectron.handleUpdateSearchInputText((searchQueryText) => {
      if (searchQueryText) {
        updateSearchInputText(searchQueryText)
      }
    })
  }
})

onBeforeUnmount(() => {
  cancelSearchSuggestions()
  headerResizeObserver.disconnect()
  window.removeEventListener('opentubex:focus-search', handleFocusSearch)
  window.removeEventListener('pointerdown', handleOutsidePointerDown, true)
  for (const type of OUTSIDE_PRESS_FOLLOW_UP_EVENTS) window.removeEventListener(type, swallowOutsidePressEvent, true)

  if (process.env.IS_ELECTRON) {
    window.removeEventListener('keydown', handleKeyboardShortcuts)
    window.removeEventListener('opentubex:paste-and-search', pasteAndSearch)
    removeFocusSearchListener?.()

    window.ftElectron.handleUpdateSearchInputText(null)
  }
})
</script>

<style scoped lang="scss" src="./TopNav.scss" />
