<template>
  <div
    v-if="dataReady"
    ref="appRoot"
    class="app"
    :class="[{
      hideOutlines: outlinesHidden,
      isLocaleRightToLeft: isLocaleRightToLeft,
      isSideNavOpen: isSideNavOpen,
      hideLabelsSideBar: hideLabelsSideBar && !isSideNavOpen,
      compactNavigation: compactNavigationLabels,
      floatingNavigation: floatingNavigation,
      capacitorTabs: isCapacitor,
      capacitorPhoneLayout: isCapacitor && !capacitorTabletLayout && !tvLayout,
      capacitorTabletLayout: capacitorTabletLayout && !tvLayout,
      tvLayout,
      verticalTabs: useVerticalTabBar,
      verticalTabsLeft: tabBarPosition === 'left',
      verticalTabsRight: tabBarPosition === 'right',
      bottomTabs: tabBarPosition === 'bottom',
      topTabs: tabBarPosition === 'top' || showTabletTabStrip,
      customTitleBar: hasCustomTitleBar,
      watchSideNavOverlay: useWatchSideNavOverlay,
      watchSideNavTransitionDisabled
    }, tabBarPosition && `tabBar-${tabBarPosition}`]"
    :style="appStyle"
  >
    <AmbientBackdrop />
    <TabBar
      v-if="tabBarPosition"
      :inert="isAnyPromptOpen"
    />
    <WindowControls
      v-if="hasLinuxWindowControls"
      @insets="windowControlsInsets = $event"
    />
    <CapacitorTabletTabBar
      v-if="isCapacitor && store.getters.getTabsEnabled && !tvLayout"
      :inert="isAnyPromptOpen"
      @request-exit="requestAndroidAppExit"
    />
    <TopNav
      ref="topNav"
      :inert="isAnyPromptOpen"
      @request-android-exit="requestAndroidAppExit"
      @pointerdown.capture="startPageSwipe"
      @pointermove.capture="movePageSwipe"
      @pointerup.capture="finishPageSwipe"
      @pointercancel.capture="cancelPageSwipe"
      @click.capture="suppressPageSwipeClick"
    />
    <TvNavRail
      v-if="tvLayout"
      :inert="isAnyPromptOpen"
    />
    <SideNav
      v-else
      :inert="isAnyPromptOpen"
      :force-expanded="useWatchSideNavOverlay"
      :data-watch-return-expanded="sideNavOpenBeforeWatchOverlay"
      :data-watch-return-labels-hidden="(sideNavOpenBeforeWatchOverlay === false && hideLabelsSideBar) || undefined"
    />
    <Transition name="fade">
      <button
        v-if="useWatchSideNavOverlay && isSideNavOpen"
        type="button"
        class="sideNavBackdrop"
        :inert="isAnyPromptOpen"
        :aria-label="t('Close')"
        @click="closeSideNav"
      />
    </Transition>
    <!-- Fixed mini players must stay outside the route's query container. -->
    <div
      id="cross-tab-mini-player-layer"
      class="crossTabMiniPlayerLayer"
      :inert="isAnyPromptOpen"
    />
    <FtFlexBox
      class="flexBox routerView"
      role="main"
      :inert="isAnyPromptOpen && !rotationFullscreen"
    >
      <template v-if="usesLogicalTabs">
        <TabContent
          v-for="tab in tabContainers"
          :key="tab.id"
          :tab="tab"
          :page-swipe="pageSwipe"
          :prewarm="pageSwipeNeighborIds.includes(tab.id)"
        />
      </template>
      <RouterView
        v-else
        v-slot="{ Component }"
        class="routerView"
      >
        <Transition
          mode="out-in"
          name="fade"
        >
          <component :is="Component" />
        </Transition>
      </RouterView>
    </FtFlexBox>
    <!-- Keyframes avoid staging classes that restyle the settings subtree. -->
    <Transition
      name="settings-window"
      :css="!settingsWindowMorphing"
      enter-from-class=""
      enter-to-class=""
      leave-from-class=""
      leave-to-class=""
      v-bind="settingsWindowMorphing ? getUtilityWindowMorphHooks() : {}"
    >
      <KeepAlive>
        <SettingsWindow
          v-if="settingsWindowOpen"
          :hardware-keyboard-attached="hardwareKeyboardAttached"
          :search-target="settingsSearchTarget"
          @search-target-opened="clearSettingsSearchTarget"
        />
      </KeepAlive>
    </Transition>
    <FtTutorialOverlay
      v-if="showTutorial"
      :initial-step="tutorialStep"
      @close="completeTutorial"
    />
    <FtCommandPalette
      v-if="commandPaletteOpen"
      :commands="commandPaletteCommands"
      :video-sources="commandPaletteVideoSources"
      :show-shortcuts="hardwareKeyboardAttached"
      @close="closeCommandPalette"
    />
    <TabOrganizer
      v-if="tabOrganizerOpen"
      @close="closeTabOrganizer"
    />
    <DigitalWellbeing />
    <FtPrompt
      v-if="showReleaseNotes"
      theme="readable-width"
      card-class="flex-column"
      @click="closeReleaseNotes"
    >
      <template #label="{ labelId }">
        <h1
          :id="labelId"
          class="changeLogTitle"
        >
          {{ changeLogTitle }}
        </h1>
      </template>
      <div
        ref="changeLogScroller"
        v-overlay-scrollbars
        class="changeLogText"
        :style="changeLogAlertIconStyle"
        dir="ltr"
        lang="en"
      >
        <div
          ref="changeLogContent"
          class="changeLogContent"
        >
          <SaferHtmlContent
            :html="updateChangelog"
            lenient
          />
        </div>
      </div>
      <p
        v-if="packageManagerUpdate"
        class="changeLogUpdateCommand"
      >
        {{ t('Update With Package Manager', { packageManager: packageManagerUpdate.packageManager }) }}
        <code dir="ltr">{{ packageManagerUpdate.command }}</code>
      </p>
      <p
        v-else-if="androidUpdate?.updater"
        class="changeLogUpdateCommand"
      >
        {{ t('App Update.Updated By App', { app: androidUpdate.updater.label }) }}
      </p>
      <div
        v-if="androidUpdateProgress"
        class="changeLogUpdateProgress"
      >
        <FtLinearProgress
          :value="androidUpdateProgress.percent"
          :indeterminate="androidUpdateProgress.state === 'installing'"
          aria-labelledby="changeLogUpdateProgressText"
        />
        <p
          id="changeLogUpdateProgressText"
          aria-live="polite"
        >
          {{ androidUpdateProgress.state === 'installing' ? t('App Update.Installing') : t('App Update.Downloading', { percent: androidUpdateProgress.percent }) }}
        </p>
      </div>
      <FtFlexBox>
        <FtButton
          v-if="packageManagerUpdate"
          :label="t('Copy')"
          :icon="['fas', 'copy']"
          @click="copyPackageManagerUpdateCommand"
        />
        <FtButton
          v-else-if="androidUpdate?.updater"
          :label="t('App Update.Open App', { app: androidUpdate.updater.label })"
          :icon="['fas', 'arrow-up-right-from-square']"
          @click="openUpdater"
        />
        <!-- One button that turns into Cancel keeps its focus. -->
        <FtButton
          v-else-if="androidUpdate?.apk"
          :label="androidUpdateProgress ? t('Cancel') : t('App Update.Update')"
          :icon="androidUpdateProgress ? ['fas', 'ban'] : ['fas', 'download']"
          @click="androidUpdateProgress ? cancelUpdate() : installUpdate()"
        />
        <FtButton
          v-else
          :label="runningUnderArm64Translation ? getArm64DownloadLabel() : t('Download From Site')"
          :icon="['fas', 'download']"
          @click="openDownloadsPage"
        />
        <FtButton
          :label="t('About.Donate')"
          :icon="['fas', 'heart']"
          variant="tonal"
          @click="openDonatePage"
        />
        <FtButton
          :label="t('Close')"
          :icon="['fas', 'xmark']"
          :text-color="null"
          :background-color="null"
          @click="closeReleaseNotes"
        />
      </FtFlexBox>
    </FtPrompt>
    <FtPrompt
      v-if="showExternalLinkOpeningPrompt"
      autosize
      :label="t('Are you sure you want to open this link?')"
      :extra-labels="[lastExternalLinkToBeOpened]"
      :option-names="externalLinkOpeningPromptNames"
      :option-values="EXTERNAL_LINK_OPENING_PROMPT_VALUES"
      :option-icons="[['fas', 'arrow-up-right-from-square'], ['fas', 'xmark']]"
      :option-variants="['tonal']"
      @click="handleExternalLinkOpeningPromptAnswer"
    />
    <FtPrompt
      v-if="multipleTabsActionPrompt != null"
      autosize
      :card-class="isCapacitor ? 'capacitorTabsPrompt' : ''"
      :label="multipleTabsActionPromptTitle"
      :extra-labels="[multipleTabsActionPromptMessage, t('Confirmations.Settings Hint')]"
      :option-names="multipleTabsActionPromptNames"
      :option-values="MULTIPLE_TABS_ACTION_PROMPT_VALUES"
      :option-icons="multipleTabsActionPromptIcons"
      @click="handleMultipleTabsActionPromptAnswer"
    />
    <FtPrompt
      v-if="libraryNotice"
      :key="libraryNotices[0]"
      autosize
      :label="libraryNotice.title"
      @click="dismissLibraryNotice"
    >
      <p class="libraryNoticeText">
        {{ libraryNotice.message }}
      </p>
      <p class="libraryNoticeText">
        {{ libraryNotice.detail }}
      </p>
      <FtFlexBox>
        <FtButton
          :label="t('Ok')"
          :icon="['fas', 'check']"
          @click="dismissLibraryNotice"
        />
      </FtFlexBox>
    </FtPrompt>
    <FtPrompt
      v-if="channelUnsubscribeConfirmation"
      autosize
      :label="t('Channel.Unsubscribe')"
      :extra-labels="[channelUnsubscribeConfirmation.message]"
      :option-names="[t('Yes'), t('No')]"
      :option-values="['yes', 'no']"
      :option-icons="[['fas', 'check'], ['fas', 'xmark']]"
      @click="answerChannelUnsubscribeConfirmation"
    />
    <FtSubscriptionGroupPrompt
      v-if="channelGroupPrompt"
      :key="channelGroupPrompt.channelIds.join()"
      :channel-ids="channelGroupPrompt.channelIds"
      :description="channelGroupPrompt.description"
      @close="closeChannelGroupPrompt"
    />
    <WatchVideoDownloadPrompt
      v-if="videoLinkDownloadPrompt && supportsYtDlp && store.getters.getEnableDownloads"
      :video-id="videoLinkDownloadPrompt.videoId"
      :external-url="videoLinkDownloadPrompt.externalUrl"
      :title="videoLinkDownloadPrompt.title"
      :thumbnail="videoLinkDownloadPrompt.thumbnail"
      @close="closeVideoLinkDownloadPrompt"
    />
    <FtPrompt
      v-if="showAndroidExitPrompt"
      autosize
      is-first-option-destructive
      :label="t('Close Confirmation.Title')"
      :extra-labels="[t('Close Confirmation.Message')]"
      :option-names="androidExitPromptNames"
      :option-values="ANDROID_EXIT_PROMPT_VALUES"
      :option-icons="[['fas', 'power-off'], ['fas', 'xmark'], ['fas', 'eye-slash']]"
      @click="handleAndroidExitPromptAnswer"
    />
    <FtSearchFilters
      v-if="showSearchFilters"
      :key="presentedTabId"
    />
    <SharedYoutubeLinkPrompt
      v-if="sharedYoutubeLink"
      :key="sharedYoutubeLink.id"
      :url="sharedYoutubeLink.url"
      :video-id="sharedYoutubeLink.videoId"
      @open="openSharedYoutubeLink"
      @close="sharedYoutubeLink = null"
    />
    <!-- Phones pick playlists for a single video in the same sheet as the video's own Save button -->
    <FtAddToPlaylistDropdown
      v-if="addToPlaylistSheetVideo"
      :video-data="addToPlaylistSheetVideo"
      force-sheet
      @closed="store.dispatch('hideAddToPlaylistPrompt')"
    />
    <FtPlaylistAddVideoPrompt
      v-else-if="showAddToPlaylistPrompt"
    />
    <FtCreatePlaylistPrompt
      v-if="showCreatePlaylistPrompt"
    />
    <FtContextMenu v-if="contextMenuMounted" />
    <FtMobileContextMenu
      ref="mobileContextMenu"
      :target="mobileContextMenuTarget"
      @open-link="openMobileContextLink"
    />
    <FtToast v-if="toastMounted" />
    <FtProgressBar
      v-if="showProgressBar"
      :progress="getDisplayedProgressBarPercentage"
    />
    <FtFindBar ref="findBar" />
    <FtVimNavigation
      v-if="vimNavigation"
      :paused="vimNavigationPaused"
      :tabs="shortcutTabsAvailable"
      :new-tab-links="isElectron && store.getters.getTabsEnabled"
      @open-command-palette="openCommandPalette"
      @copy-current-url="copyCurrentPageLink"
      @history="goHistoryFromCommandPalette"
      @new-tab="store.dispatch('createTab', { makeActive: true })"
      @close-tab="closeVimNavigationTabs"
      @restore-closed-tab="store.dispatch('restoreClosedTab')"
      @next-tab="store.dispatch('nextTab')"
      @previous-tab="store.dispatch('prevTab')"
    />
    <TabSwitcherOverlay
      v-if="isElectron"
      ref="tabSwitcher"
    />
  </div>
</template>

<script setup>
import { OPEN_MOBILE_CONTEXT_MENU_EVENT } from './helpers/buttonMenu'
import { installIosContextMenu } from './helpers/iosContextMenu'
import { getFullscreenLayer, onFullscreenLayerChange } from './helpers/fullscreenLayer'
import '@fontsource-variable/geist'
import { supportsYtDlp } from './helpers/ytDlpCapabilities'
import { isAppHidden } from './helpers/appVisibility.js'
import { migrateLegacyCommentPins } from './helpers/commentPins'
import { initializeShimmerVisibility } from './helpers/shimmerVisibility.js'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { usePhoneLayout } from './composables/usePhoneLayout'
import { useTitleBarOverlay } from './composables/useTitleBarOverlay'
import { useAndroidBack } from './composables/useAndroidBack'
import { useAppTheme } from './composables/useAppTheme'
import { usePageSwipe } from './composables/usePageSwipe'
import { useCapacitorIntegrations } from './composables/useCapacitorIntegrations'
import { useManagedExternalSoftware } from './composables/useManagedExternalSoftware'
import { useAppUpdates } from './composables/useAppUpdates'
import { useCommandPalette } from './composables/useCommandPalette'
import { useBackgroundServices } from './composables/useBackgroundServices'
import { useI18n } from 'vue-i18n'
import i18n from './i18n/index'
import { routerKey, useRoute, useRouter } from 'vue-router'

import FtFlexBox from './components/ft-flex-box/ft-flex-box.vue'
import TopNav from './components/TopNav/TopNav.vue'
import SideNav from './components/SideNav/SideNav.vue'
import AmbientBackdrop from './components/AmbientBackdrop/AmbientBackdrop.vue'
import { multipleTabsActionConfirmationKey } from './tabs/multipleTabsActionConfirmation'
import TabContent from './components/TabContent/TabContent.vue'
import { handleRestoredAndroidAppData } from './helpers/androidStorage'
import { shouldOpenExternalMediaUrl } from './helpers/externalMediaUrlChecks'
import FtButton from './components/FtButton/FtButton.vue'
import FtMobileContextMenu from './components/FtMobileContextMenu/FtMobileContextMenu.vue'
import FtFindBar from './components/FtFindBar/FtFindBar.vue'
import TabSwitcherOverlay from './components/TabBar/TabSwitcherOverlay.vue'
import { getConnectionState, initializeNetworkRecovery } from './helpers/networkRecovery'
import FtProgressBar from './components/FtProgressBar/FtProgressBar.vue'
import FtLinearProgress from './components/FtLinearProgress/FtLinearProgress.vue'

import store from './store/index'
import {
  getAndroidAmazonWebView,
  getAndroidTelevision,
  getAndroidHardwareKeyboardState,
  setAndroidIncognitoKeyboard,
  setAndroidPictureInPictureDocumentState,
  whileAndroidGamepadConnected
} from './helpers/androidUi'
import { loadCustomThemes } from './helpers/customTheme'

import packageDetails from '../../package.json'
import { MAIN_PROFILE_ID, MULTIPLE_TABS_CONFIRM_THRESHOLD, KeyboardShortcuts } from '../constants'
import { DBHistoryHandlers, DBProfileHandlers, DBSettingHandlers, getDataScope, setDataScope } from '../datastores/handlers/index'
import { holdSyncServerUntil } from './helpers/syncServerStartupHold'
import { LOCAL_SEARCH_EVENT } from './composables/useLocalSearch'
import { matchesKeyboardShortcut } from './helpers/keyboardShortcuts'
import { getUtilityWindowMorphHooks } from './helpers/utilityWindowMorph'
import { keyboardEventInitFromShortcut, OPEN_COMMAND_PALETTE_EVENT } from './helpers/commandPalette'
import { resolveExternalLinkAction } from './helpers/mobileLinkActions'
import { initializePlatformInfo } from './helpers/platform'
import { isStartupRevealPending, revealStartupSplash, whenStartupSplashHidden } from './helpers/startupSplash'
import { mirrorAppState, useRootClass } from './helpers/rootClasses'
import {
  shouldShowProgressStartToast,
  shouldUseProgressToast,
} from './helpers/progressPresentation'
import { copyToClipboard, isUnloadedBackgroundTabClick, openExternalLink, openInternalPath, showToast, ToastEventBus } from './helpers/utils'
import { titleUnloadedTabsFromSavedData } from './helpers/unloadedTabTitles'
import { channelGroupPrompt, channelUnsubscribeConfirmation, videoLinkDownloadPrompt } from './helpers/contextMenuPrompts'
import { getPlatformChannelRoute } from '../platforms/routes'
import { getLinkTabAvatar, getLinkTabTitle, trackClickedLinks } from './helpers/linkTabDetails'
import { translateWindowTitle } from './helpers/strings'
import { normalizeScrollbarThumbWidth } from './constants/scrollbar'
import { getAppFontFamily } from './helpers/appFont'
import { ensureAppFontLoaded } from './helpers/appFontLoader'
import { setupPhoneViewport } from './helpers/phoneViewport'
import { createCapacitorUiScale } from './helpers/capacitorUiScale'
import { usesCapacitorTabletLayout } from './helpers/capacitorLayout'
import { getThumbnailListStyles } from './constants/thumbnailSize'
import { getUiDensityScale } from './constants/uiDensity'
import {
  getNextTabBarPosition,
  isVerticalTabBarPosition
} from './constants/tabBarPosition'
import {
  getLastUsedVersion,
  initializeTutorial,
  markTutorialCompleted,
  setLastUsedVersion,
} from './helpers/tutorialState'
import { shouldShowAutoSyncNotice } from './helpers/sync-auto-sync-notice'
import { reportOutdatedWebViewStart, showPreviousAutoSyncNotice } from './startup/startupNotices'
import { getStartupFeedHistoryVideoIds } from './startup/startupHistory'
import { getTabNavigationService } from './tabs/TabNavigationService'
import { isPlayerRoutePath } from './tabs/playerDockDestination'
import { initializeCapacitorTabService } from './tabs/CapacitorTabService'
import { preloadResolvedRoute, preloadUtilityRoutes, SettingsWindow } from './router/index'
import { installRoutePreloadIntent } from './helpers/routePreloadIntent'
import { installVideoPrefetchIntent } from './helpers/videoPrefetchIntent'
import { startPlayerScriptRefresh } from './helpers/api/playerScriptRefresh'
import { installFocusClearance } from './helpers/focusClearance'
import { isPageCovered, leaveFullWindow } from './helpers/player/fullWindowPage'
import { getTabsKeptLoaded } from './tabs/TabResidency'
import { getWebViewHeapStatistics, startMemoryPressureMonitor } from './helpers/memoryPressure'
import WatchVideoDownloadPrompt from './components/WatchVideoDownloadPrompt/lazyWatchVideoDownloadPrompt'
import { isVideoId } from '../sharedUtils.js'

const loadTabBar = () => import('./components/TabBar/TabBar.vue')
const TabBar = defineAsyncComponent(loadTabBar)
const TvNavRail = defineAsyncComponent(() => import('./components/TvNavRail/TvNavRail.vue'))
const WindowControls = defineAsyncComponent(() => import('./components/WindowControls/WindowControls.vue'))
const FtVimNavigation = defineAsyncComponent(() => import('./components/FtVimNavigation/FtVimNavigation.vue'))
const CapacitorTabletTabBar = defineAsyncComponent(() => import('./components/TabBar/CapacitorTabletTabBar.vue'))
const SharedYoutubeLinkPrompt = defineAsyncComponent(() => import('./components/SharedYoutubeLinkPrompt/SharedYoutubeLinkPrompt.vue'))
const FtAddToPlaylistDropdown = defineAsyncComponent(() => import('./components/FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'))
const FtPlaylistAddVideoPrompt = defineAsyncComponent(() => import('./components/FtPlaylistAddVideoPrompt/FtPlaylistAddVideoPrompt.vue'))
const FtSubscriptionGroupPrompt = defineAsyncComponent(() => import('./components/FtSubscriptionGroupPrompt/FtSubscriptionGroupPrompt.vue'))
const FtCreatePlaylistPrompt = defineAsyncComponent(() => import('./components/FtCreatePlaylistPrompt/FtCreatePlaylistPrompt.vue'))
const FtSearchFilters = defineAsyncComponent(() => import('./components/FtSearchFilters/FtSearchFilters.vue'))
const FtTutorialOverlay = defineAsyncComponent(() => import('./components/FtTutorialOverlay/FtTutorialOverlay.vue'))
const FtCommandPalette = defineAsyncComponent(() => import('./components/FtCommandPalette/FtCommandPalette.vue'))
const TabOrganizer = defineAsyncComponent(() => import('./components/TabOrganizer/TabOrganizer.vue'))
const SaferHtmlContent = defineAsyncComponent(() => import('./components/SaferHtmlContent.vue'))
const DigitalWellbeing = defineAsyncComponent(() => import('./components/DigitalWellbeing/DigitalWellbeing.vue'))
const FtPrompt = defineAsyncComponent(() => import('./components/FtPrompt/FtPrompt.vue'))
const loadPlatformPageLinks = () => import('./helpers/platformPageLinks')
const OPEN_TAB_ORGANIZER_EVENT = 'opentubex:open-tab-organizer'
const REFRESH_SUBSCRIPTIONS_EVENT = 'opentubex:refresh-subscriptions'

const route = useRoute()
const router = useRouter()
const isElectron = process.env.IS_ELECTRON
if (isElectron) {
  loadTabBar().catch(() => {})
}
const isCapacitor = process.env.IS_CAPACITOR
const isAndroid = isCapacitor && !process.env.IS_IOS
const usesLogicalTabs = isElectron || isCapacitor
const navigation = usesLogicalTabs ? getTabNavigationService() : null
const capacitorTabService = isCapacitor
  ? initializeCapacitorTabService(router, store, navigation)
  : null
if (usesLogicalTabs) {
  provide(routerKey, navigation.createPresentedRouterFacade())
}
const { locale, t } = useI18n()
initializePlatformInfo()

const tabContainers = computed(() => {
  return store.getters.getTabContainerIds
    .map(tabId => store.getters.getTabById(tabId))
    .filter(Boolean)
})
const activeTabId = computed(() => store.getters.getActiveTabId)
const presentedTabId = computed(() => store.getters.getPresentedTabId)
const selectionRevision = computed(() => store.state.tabs.selectionRevision)

/** @type {import('vue').ComputedRef<boolean>} */
const isSideNavOpen = computed(() => store.getters.getIsSideNavOpen)

/** @type {import('vue').ComputedRef<boolean>} */
const hideLabelsSideBar = computed(() => store.getters.getHideLabelsSideBar)
const compactNavigationLabels = computed(() => store.getters.getNavigationBarLabels === 'none')
const floatingNavigation = computed(() => store.getters.getFloatingNavigationBar)

// Desktop's tab bar, which turning tabs off or the TV layout hides
const tabBarPosition = computed(() => store.getters.getShownTabBarPosition)
const useVerticalTabBar = computed(() => isVerticalTabBarPosition(tabBarPosition.value))
// Fixed when the window is created, so a changed setting waits for a restart.
const hasCustomTitleBar = isElectron && window.ftElectron.customTitleBar
// Linux has no native window controls overlay, so the renderer draws them.
const hasLinuxWindowControls = hasCustomTitleBar && process.platform === 'linux'
/** @type {import('vue').Ref<{ left: number, right: number } | null>} */
const windowControlsInsets = ref(null)
const tabletTabStripQuery = window.matchMedia('(min-width: 768px)')
const automaticTabletTabStrip = ref(tabletTabStripQuery.matches)
const capacitorLayoutMode = computed(() => store.getters.getCapacitorLayoutMode)
const capacitorTabletLayout = computed(() => isCapacitor && (
  usesCapacitorTabletLayout(capacitorLayoutMode.value, automaticTabletTabStrip.value)
))
const tvLayout = computed(() => store.getters.getTvLayout)
useRootClass('appTvLayout', tvLayout)
const showTabletTabStrip = computed(() => capacitorTabletLayout.value && store.getters.getTabsEnabled && !tvLayout.value)
tabletTabStripQuery.addEventListener('change', handleTabletTabStripChange)

// Always an object, since patching to no style would remove the attribute
// along with the tab bar width written below.
const appStyle = computed(() => {
  const style = {}
  if (showTabletTabStrip.value) style['--top-tab-bar-height'] = '48px'
  if (windowControlsInsets.value) {
    style['--title-bar-inset-left'] = `${windowControlsInsets.value.left}px`
    style['--title-bar-inset-right'] = `${windowControlsInsets.value.right}px`
    style['--title-bar-controls-height'] = '32px'
  }

  return style
})

function handleTabletTabStripChange(event) {
  automaticTabletTabStrip.value = event.matches
}

/** @type {import('vue').ComputedRef<boolean>} */
const useWatchSideNavOverlay = computed(() => {
  return store.getters.getHideSideBarOnWatchPages && isPlayerRoutePath(route.path) && !tvLayout.value
})

const sideNavOpenBeforeWatchOverlay = ref(null)
const watchSideNavTransitionDisabled = ref(false)
let watchSideNavTransitionFrame = null

if (isCapacitor) {
  watch(() => store.getters.getTabIncognito(presentedTabId.value), incognito => {
    setAndroidIncognitoKeyboard(incognito).catch(error => console.warn('Could not update the incognito keyboard', error))
  }, { immediate: true })
}

watch(useWatchSideNavOverlay, (enabled) => {
  if (enabled) {
    disableWatchSideNavTransitionForNextFrame()
    sideNavOpenBeforeWatchOverlay.value = isSideNavOpen.value
    closeSideNav()
  } else if (sideNavOpenBeforeWatchOverlay.value !== null) {
    // Leaving the overlay brings the sidebar back into normal flow and may
    // reopen it. Suppress its inline-size transition for the reflow so the
    // content snaps to its final position instead of sliding in from the right.
    disableWatchSideNavTransitionForNextFrame()

    if (isSideNavOpen.value !== sideNavOpenBeforeWatchOverlay.value) {
      store.commit('toggleSideNav')
    }

    sideNavOpenBeforeWatchOverlay.value = null
  }
}, { immediate: true })

function disableWatchSideNavTransitionForNextFrame() {
  cancelWatchSideNavTransitionReset()
  watchSideNavTransitionDisabled.value = true

  watchSideNavTransitionFrame = requestAnimationFrame(() => {
    watchSideNavTransitionFrame = requestAnimationFrame(() => {
      watchSideNavTransitionDisabled.value = false
      watchSideNavTransitionFrame = null
    })
  })
}

function cancelWatchSideNavTransitionReset() {
  if (watchSideNavTransitionFrame !== null) {
    cancelAnimationFrame(watchSideNavTransitionFrame)
    watchSideNavTransitionFrame = null
  }
}

function closeSideNav() {
  if (isSideNavOpen.value) {
    store.commit('toggleSideNav')
  }
}

/** @type {import('vue').ComputedRef<boolean>} */
const isAnyPromptOpen = computed(() => store.getters.isAnyPromptOpen)

const topNav = useTemplateRef('topNav')
const {
  pageSwipe,
  pageSwipeNeighborIds,
  organizerSwipeActive,
  organizerPrewarming,
  startPageSwipe,
  movePageSwipe,
  finishPageSwipe,
  cancelPageSwipe,
  suppressPageSwipeClick,
  prewarmTabOrganizer,
  releasePageSwipeGesture,
} = usePageSwipe({ store, topNav, isAnyPromptOpen, activeTabId, presentedTabId, capacitorTabService })

const sharedYoutubeLink = ref(null)
let sharedYoutubeLinkId = 0

/** @type {import('vue').ComputedRef<boolean>} */
const showSearchFilters = computed(() => store.getters.getShowSearchFilters)

/** @type {import('vue').ComputedRef<boolean>} */
const isKeyboardShortcutPromptShown = computed(() => store.getters.getIsKeyboardShortcutPromptShown)
const settingsWindowOpen = computed(() => store.getters.getSettingsWindowOpen)
// The window lies below a full window player, and outside one in fullscreen. It
// can already be open there.
onBeforeUnmount(store.subscribe(({ type, payload }) => {
  if (type === 'setSettingsWindowOpen' && payload) leaveFullWindow()
}))
const settingsWindowMorphing = computed(() => store.getters.getSettingsWindowMorphing)

/** @type {import('vue').ComputedRef<boolean>} */
const showAddToPlaylistPrompt = computed(() => store.getters.getShowAddToPlaylistPrompt)

/**
 * The single video to show in the phone playlist sheet instead of the prompt.
 * Loading videos, several videos, and copies of a playlist (which name the new playlist) keep the prompt.
 * It is chosen when the prompt opens, so resizing the window does not swap one for the other.
 * @type {import('vue').ShallowRef<object | null>}
 */
const addToPlaylistSheetVideo = shallowRef(null)
watch(showAddToPlaylistPrompt, (show) => {
  const videos = store.getters.getToBeAddedToPlaylistVideoList
  addToPlaylistSheetVideo.value = show && phoneLayout.value && videos.length === 1 &&
    store.getters.getToBeAddedToPlaylistPendingVideos == null &&
    Object.keys(store.getters.getNewPlaylistDefaultProperties).length === 0
    ? videos[0]
    : null
})

/** @type {import('vue').ComputedRef<boolean>} */
const showCreatePlaylistPrompt = computed(() => store.getters.getShowCreatePlaylistPrompt)

/** @type {import('vue').ComputedRef<number[]>} */
const progressPercentages = computed(() => {
  const percentages = store.getters.getProgressOperations.map(operation => operation.percentage ?? 0)
  if (store.getters.getSubscriptionFeedRefreshInProgress) {
    percentages.unshift(store.getters.getSubscriptionFeedRefreshProgress)
  }
  return percentages
})
const progressUsesToast = computed(() => {
  return shouldUseProgressToast(store.getters.getEffectiveShowProgressBarToast)
})
const showProgressStartToast = computed(() => {
  return shouldShowProgressStartToast(store.getters.getEffectiveShowProgressBarToast)
})

const showProgressBar = computed(() => {
  return !progressUsesToast.value && progressPercentages.value.length > 0
})
// The single bar shows the combined progress of every running operation.
const displayedProgressBarPercentage = computed(() => {
  const percentages = progressPercentages.value
  return percentages.reduce((sum, percentage) => sum + percentage, 0) / Math.max(percentages.length, 1)
})
// A subscription refresh updates the progress for every channel. Passing a
// getter keeps those updates from rendering the whole app template again.
function getDisplayedProgressBarPercentage() {
  return displayedProgressBarPercentage.value
}

const landingPage = computed(() => '/' + store.getters.getLandingPage)
/** Pages that show the history, which startup reads before them. */
const pathNeedsHistory = path => path === '/history' || path === '/home' || path === '/stats' ||
  path === '/removedvideos' || path.startsWith('/watch')
/** Pages that show the playlists, which startup reads before them. */
const pathNeedsPlaylists = path => path.startsWith('/playlist') || path === '/userplaylists' || path.startsWith('/watch')
// Landing pages that show nothing from the subscription feed cache
const FEEDLESS_LANDING_PAGES = new Set(['/userplaylists', '/history', '/trending', '/popular', '/stats', '/twitch', '/notes'])

/** @type {import('vue').ComputedRef<string>} */
const defaultInvidiousInstance = computed(() => store.getters.getDefaultInvidiousInstance)

/** @type {import('vue').ComputedRef<string>} */
const historyRetentionDays = computed(() => store.getters.getHistoryRetentionDays)
/** @type {import('vue').ComputedRef<string>} */
const searchHistoryRetentionDays = computed(() => store.getters.getSearchHistoryRetentionDays)

const dataReady = ref(false)
const appRoot = useTemplateRef('appRoot')
// Page-wide and teleported styles read the layout from <html>.
watch(appRoot, (app, _previous, onCleanup) => {
  if (app) onCleanup(mirrorAppState(app))
}, { flush: 'sync' })
// Resizing the vertical tab bar changes its width on every frame. Writing it
// directly keeps that from rendering the whole app template again.
watch([appRoot, useVerticalTabBar, () => store.getters.getVerticalTabBarWidth], ([app, vertical, width]) => {
  if (!app) return
  if (vertical) app.style.setProperty('--vertical-tab-bar-width', `${width}px`)
  else app.style.removeProperty('--vertical-tab-bar-width')
}, { flush: 'sync', immediate: true })
useTitleBarOverlay(() => [dataReady.value, tabBarPosition.value])
const tutorialStep = computed(() => store.getters.getTutorialStep)
const showTutorial = computed(() => tutorialStep.value !== null)
const findBar = useTemplateRef('findBar')
const findbarVisible = computed(() => findBar.value?.visible ?? false)
const tabSwitcher = useTemplateRef('tabSwitcher')
const FtContextMenu = defineAsyncComponent(() => import('./components/FtContextMenu/FtContextMenu.vue'))
const contextMenuMounted = ref(false)
const FtToast = defineAsyncComponent(() => import('./components/FtToast/FtToast.vue'))
const toastMounted = ref(false)
const mountToastOnDemand = () => {
  if (!toastMounted.value) toastMounted.value = true
}
ToastEventBus.addEventListener('toast-open', mountToastOnDemand)
// Other windows' toasts can arrive before FtToast loads, which then shows the
// queued ones.
const removeShowToastListener = process.env.IS_ELECTRON
  ? window.ftElectron.handleShowToast((message, time, icon, buttonAction) => {
      showToast({ message, time, icon, buttonAction })
    })
  : null
let gamepadNavigationModule = null
let gamepadNavigationPromise = null
function loadGamepadNavigation() {
  if (gamepadNavigationModule) return Promise.resolve(gamepadNavigationModule)
  gamepadNavigationPromise ??= import('./helpers/gamepadNavigation').then(mod => {
    gamepadNavigationModule = mod
    return mod
  }).catch(error => {
    gamepadNavigationPromise = null
    throw error
  })
  return gamepadNavigationPromise
}
const hasVisibleGamepadLayer = () => gamepadNavigationModule?.hasVisibleGamepadLayer() ?? false
const deactivateActiveRangeInput = () => gamepadNavigationModule?.deactivateActiveRangeInput() ?? false
const restorePageFocus = () => gamepadNavigationModule?.restorePageFocus()

const hardwareKeyboardAttached = ref(!isCapacitor)
provide('hardwareKeyboardAttached', hardwareKeyboardAttached)
const mobileContextMenu = useTemplateRef('mobileContextMenu')
const mobileContextMenuOpen = computed(() => mobileContextMenu.value?.isOpen ?? false)
const mobileContextMenuTarget = shallowRef(getFullscreenLayer() ?? document.body)
// Android's rotation fullscreen is a popover in the watch layout, which, unlike
// a fullscreen element, stays inert with the route. It covers the route anyway.
const rotationFullscreen = ref(false)
function updateFullscreenLayer() {
  const layer = getFullscreenLayer()
  mobileContextMenuTarget.value = layer ?? document.body
  rotationFullscreen.value = layer !== null && layer !== document.fullscreenElement
}
updateFullscreenLayer()
onBeforeUnmount(onFullscreenLayerChange(updateFullscreenLayer))
/** @param {object} menu See `openMobileContextMenu` */
const openMobileContextActions = menu => mobileContextMenu.value?.openActions(menu)
provide('openMobileContextActions', openMobileContextActions)
/** @param {CustomEvent} event */
function handleOpenMobileContextMenu(event) {
  openMobileContextActions(event.detail)
}
const tabOrganizerOpen = ref(false)
const settingsSearchTarget = ref(null)
watch(() => store.getters.getSettingsWindowSectionRequest, request => {
  if (request) settingsSearchTarget.value = null
}, { flush: 'sync' })
watch(isKeyboardShortcutPromptShown, shown => {
  if (!shown) return
  settingsSearchTarget.value = null
  store.commit('setSettingsWindowSection', null)
}, { flush: 'sync' })
if (process.env.IS_ELECTRON) {
  // The main process adds the credentials to player, caption and image requests.
  watch(() => [store.getters.getApiServerAuthorization, store.getters.getApiServerUrl], ([authorization, url]) => {
    if (authorization) {
      window.ftElectron.setInvidiousAuthorization(authorization, url)
    } else {
      window.ftElectron.clearInvidiousAuthorization()
    }
  }, { immediate: true, flush: 'sync' })
}
function startTabMemoryPressureMonitor(getHeapStatistics, unloadTabs) {
  return startMemoryPressureMonitor({
    getHeapStatistics,
    getSettings: () => ({
      enabled: store.getters.getAutoUnloadTabs,
      memoryThreshold: store.getters.getAutoUnloadMemoryThreshold,
      tabPercentage: store.getters.getAutoUnloadTabPercentage
    }),
    unloadTabs,
    notify: count => showToast({
      message: t('Tabs Unloaded To Free Memory', { count }, count),
      icon: ['fas', 'memory']
    })
  })
}

const HISTORY_CLEANUP_INTERVAL = 60 * 60 * 1000
let historyCleanupTimer = null
let searchHistoryCleanupTimer = null
let removeTabsStateListener = null
let stopMemoryPressureMonitor = null
let removeReloadRequestListener = null
let removeConfirmMultipleTabsActionListener = null
let removeLibraryNoticesListener = null
let removeOpenUrlListener = null
let stopTitlingUnloadedTabs = null
let removeRoutePreloadIntent = null
let removeClickedLinkTracking = null
let removeVideoPrefetchIntent = null
let stopPlayerScriptRefresh = null
let removeFocusClearance = null
let removeIpBlockRecoveryScriptFinishedListener = null
let removeOpenTabOrganizerListener = null
let removeGamepadNavigation = () => {}
/** @type {number|null} */
let idleStartupWorkId = null
let idleStartupWorkUsesIdleCallback = false

function isSyncSettingsVisible() {
  const section = document.querySelector(
    '.settingsWindow .settingsContent > [data-section="sync"] .syncSettings'
  )
  return settingsWindowOpen.value && section !== null && section.getClientRects().length > 0
}

watch([
  dataReady,
  () => store.getters.getSyncServerError,
  // An automatic sync that fails again with the same error only stops being quiet.
  () => store.getters.getSyncServerErrorQuiet,
], ([ready, error, quiet]) => {
  // Blocked deletions have their own notification that opens their review.
  if (!ready || error === '' || quiet || isSyncSettingsVisible() || store.getters.getSyncServerPendingDeletion) return

  showToast({
    message: t('Settings.Sync Settings.Sync failed', { error }),
    icon: ['fas', 'circle-exclamation'],
  })
}, { flush: 'post' })

/** Runs what the first screen does not need once the app is idle. */
function scheduleIdleStartupWork() {
  if (idleStartupWorkId !== null) {
    return
  }

  const run = () => {
    idleStartupWorkId = null
    preloadUtilityRoutes()
    import('./helpers/player/decodingInfoCache')
      .then(({ prewarmCommonDecodingInfo }) => prewarmCommonDecodingInfo())
      .catch(() => {})
    const shakaLocale = new Map(process.env.SHAKA_LOCALE_MAPPINGS).get(locale.value) ?? 'en'
    if (!process.env.SHAKA_LOCALES_PREBUNDLED?.includes(shakaLocale) &&
      !Object.hasOwn(store.state.player.cachedPlayerLocales, shakaLocale)) {
      store.dispatch('cachePlayerLocale', shakaLocale).catch(() => {})
    }
    if (process.env.SUPPORTS_LOCAL_API) {
      stopPlayerScriptRefresh ??= startPlayerScriptRefresh({
        // Android can keep the page visible for a background refresh.
        shouldRefresh: () => store.getters.getBackendPreference === 'local' && getConnectionState() !== 'offline' &&
          !isAppHidden(),
        refresh: () => import('./helpers/api/local').then(({ prepareLocalPlayerScript }) => prepareLocalPlayerScript())
      })
    }
    if (isCapacitor) prewarmTabOrganizer()
    // Chromium starts polling gamepads as soon as a page listens for them,
    // which blocks this thread until the main process has set that up.
    const startGamepadNavigation = () => {
      let stopped = false
      let cleanup = null
      loadGamepadNavigation()
        .then(({ initializeGamepadNavigation }) => {
          if (stopped || appUnmounted) return
          cleanup = initializeGamepadNavigation({
            onBack: handleGamepadBack,
            onNavigate: () => { if (outlinesHidden.value) store.dispatch('showOutlines') },
            onPlayPause: handleGamepadPlayPause,
          })
        })
        .catch(error => console.error('Failed to initialize gamepad navigation', error))
      return () => {
        stopped = true
        cleanup?.()
      }
    }
    removeGamepadNavigation = process.env.IS_ANDROID
      ? whileAndroidGamepadConnected(startGamepadNavigation)
      : startGamepadNavigation()
  }

  if (typeof window.requestIdleCallback === 'function') {
    idleStartupWorkUsesIdleCallback = true
    idleStartupWorkId = window.requestIdleCallback(run, { timeout: 2000 })
  } else {
    idleStartupWorkUsesIdleCallback = false
    idleStartupWorkId = window.setTimeout(run, 1000)
  }
}

function cancelIdleStartupWork() {
  if (idleStartupWorkId === null) {
    return
  }

  if (idleStartupWorkUsesIdleCallback) {
    window.cancelIdleCallback(idleStartupWorkId)
  } else {
    clearTimeout(idleStartupWorkId)
  }
  idleStartupWorkId = null
}

const { startManagedExternalSoftware } = useManagedExternalSoftware({ store, t, showProgressStartToast })

if (isElectron) {
  watch(showTutorial, async (blocked) => {
    try {
      await window.ftElectron.tabs.setShortcutsBlocked(blocked)
    } catch (error) {
      console.error('Failed to update tab shortcuts for the tutorial', error)
    }
  })
}

async function completeTutorial() {
  store.commit('setTutorialStep', null)

  try {
    await markTutorialCompleted()
  } catch (error) {
    console.error('Failed to save tutorial completion', error)
  }
}

let removeInternetConnectivitySettingsListener = null
let removeIosContextMenu = null
let removeShimmerVisibility = null

// Profile switches load the data of the profile switched to, once startup
// applied the default profile's.
let dataScopeApplied = false
watch(() => store.getters.getActiveDataScope, () => {
  if (dataScopeApplied) store.dispatch('loadDataScope')
})

onMounted(async () => {
  removeShimmerVisibility = initializeShimmerVisibility()
  // Listen before startup finishes: views render links as soon as their
  // data loads. YouTube links have to be caught in both builds, otherwise
  // the browser navigates away from the app instead of opening the linked
  // video, channel, playlist or hashtag in it.
  document.addEventListener('click', handleClick)
  document.addEventListener('auxclick', handleAuxClick)
  if (usesLogicalTabs) removeClickedLinkTracking = trackClickedLinks()
  removeFocusClearance = installFocusClearance(document)
  removeRoutePreloadIntent = installRoutePreloadIntent({
    preload: path => {
      if (process.env.SUPPORTS_LOCAL_API && path.startsWith('/watch/')) {
        import('./helpers/api/local')
          .then(({ warmLocalVisitorData }) => warmLocalVisitorData())
          .catch(() => {})
      }
      return preloadResolvedRoute(router.resolve(path))
    }
  })
  if (process.env.SUPPORTS_LOCAL_API) {
    removeVideoPrefetchIntent = installVideoPrefetchIntent({
      prefetch: videoId => {
        import('./helpers/api/local')
          .then(({ prefetchLocalVideoStreams }) => prefetchLocalVideoStreams(videoId))
          .catch(error => console.warn('Could not prefetch the pressed video', error))
      }
    })
  }
  let tabsReady = Promise.resolve()

  if (isElectron) {
    // Another window's recovery run may have changed the IP address too
    removeIpBlockRecoveryScriptFinishedListener = window.ftElectron.onIpBlockRecoveryScriptFinished(() => {
      import('./helpers/ipBlockRecovery')
        .then(({ forgetPreviousIpAddress }) => forgetPreviousIpAddress())
        .catch(error => console.error('Failed to forget the state of the previous IP address', error))
    })
    tabsReady = store.dispatch('initializeTabs').then((removeListener) => {
      removeTabsStateListener = removeListener
      window.ftElectron.tabs.rendererReady()
    })
    stopMemoryPressureMonitor = startTabMemoryPressureMonitor(
      window.ftElectron.getHeapStatistics,
      percentage => window.ftElectron.tabs.unloadLeastRecentlyUsed(percentage, getTabsKeptLoaded())
    )
  } else if (isCapacitor && getWebViewHeapStatistics()) {
    stopMemoryPressureMonitor = startTabMemoryPressureMonitor(
      getWebViewHeapStatistics,
      async percentage => capacitorTabService.unloadLeastRecentlyUsedTabs(percentage, getTabsKeptLoaded())
    )
  }

  // Start reading profiles in parallel with startup settings; queue seen marks
  // right after findStartupSettings so the small settings read finishes first
  // while seen marks overlap with settings processing.
  if (typeof DBProfileHandlers !== 'undefined') DBProfileHandlers.prefetchAll?.()
  const deferSeenMarks = typeof DBSettingHandlers.findStartupSettings === 'function'
  const settingsReady = store.dispatch('grabUserSettings', { deferSeenMarks }).then(async tutorialState => {
    removeInternetConnectivitySettingsListener = store.watch(
      () => store.getters.getInternetConnectivityChecks,
      enabled => initializeNetworkRecovery().setInternetChecksEnabled(enabled),
      { immediate: true, flush: 'sync' }
    )
    return tutorialState
  })
  DBSettingHandlers.prefetchSeenMarks?.()
  let capacitorIntegrationsReady = Promise.resolve()
  if (isCapacitor) {
    tabsReady = settingsReady.then(() => capacitorTabService.initialize(route))
    // Register native listeners and read the launch URL right away so their
    // bridge round-trips overlap with settings and tabs initialization.
    capacitorIntegrationsReady = enableCapacitorIntegrations(tabsReady)
  }
  // A failed load is no empty catalog, so it repairs no theme selections.
  const customThemesReady = loadCustomThemes().catch((error) => {
    console.error('Failed to load custom theme:', error)
    return null
  })
  const invidiousInstancesReady = store.dispatch('fetchInvidiousInstancesFromFile')
  const profilesReady = settingsReady.then(() => (
    store.dispatch('grabAllProfiles', t('Profile.All Channels'))
  ))
  // A separate default profile shows its own data, so its library waits for
  // the profiles. Later switches load the data of the profile switched to.
  const dataScopeReady = settingsReady.then(async () => {
    if (store.state.settings.defaultProfile === MAIN_PROFILE_ID) return
    await profilesReady
    const scope = store.getters.getActiveDataScope
    if (scope === null) return
    setDataScope(scope)
    // The settings loaded the shared seen marks.
    store.commit('setSubscriptionSeenVideos', '[]')
    store.commit('setSubscriptionSeenPosts', '[]')
    await Promise.all([
      store.dispatch('loadWatchQueueScope', scope),
      store.dispatch('grabSubscriptionSeenMarks').catch((error) => {
        console.error(error)
        store.dispatch('markDataScopeIncomplete', scope)
      }),
    ])
    // Watch stats load with the settings, before the profiles.
    if (store.getters.getEnableWatchStats) store.dispatch('grabWatchStats')
  })
  const seenMarksReady = dataScopeReady.then(() => {
    // Separate profiles loaded their own seen marks in dataScopeReady above, and
    // platforms without findStartupSettings already loaded them with settings.
    if (!deferSeenMarks || getDataScope() !== null) return true
    // Seen-mark writes merge in the datastore, so the app shows without them.
    return store.dispatch('grabSubscriptionSeenMarks').catch((error) => {
      console.error(error)
      store.dispatch('markDataScopeIncomplete', null)
      return false
    })
  })
  dataScopeReady.then(() => {
    dataScopeApplied = true
    // A switch during startup loads the data of the profile switched to now.
    store.dispatch('loadDataScope')
  })
  // The page the app opens with. A tab at `/` opens the landing page.
  const getInitialPath = () => {
    const path = (usesLogicalTabs ? store.getters.getActiveTab?.route : route)?.path ?? ''
    return path === '/' ? landingPage.value : path
  }
  const subscriptionsReady = Promise.all([profilesReady, seenMarksReady, tabsReady]).then(() => {
    if (process.env.IS_ELECTRON) store.dispatch('setupProfileListenerToSyncWindows')
    const path = getInitialPath()
    // Pages without the subscription feed open with the startup snapshot, and
    // feed pages when it holds what they show.
    const canUseSnapshot = FEEDLESS_LANDING_PAGES.has(path) ||
      ((path === '/subscriptions' || path === '/home') &&
        (store.getters.getCurrentSubTab === 'new' ||
          (store.getters.getActiveProfile?._id === MAIN_PROFILE_ID && store.getters.getActiveSubscriptionGroupId === null)))
    return store.dispatch('grabAllSubscriptions', { useStartupSnapshot: canUseSnapshot })
  })
  // Signs restored app data out of sync before any sync can start, without
  // holding up the first paint.
  if (isAndroid) holdSyncServerUntil(settingsReady.then(() => handleRestoredAndroidAppData(store)))
  const initialRouteCheck = Promise.all([tabsReady, settingsReady]).then(() => {
    const path = getInitialPath()
    // Other pages show before the history and playlists load. They read the
    // records of the videos they show through the videoId index meanwhile,
    // which Electron's datastores lack, and Electron reads both quickly.
    const canDeferLibrary = typeof DBHistoryHandlers.findByVideoIds === 'function'
    const needsHistory = !canDeferLibrary || pathNeedsHistory(path)
    if (!needsHistory) store.commit('setHistoryDeferred', true)
    const hasVisiblePinnedPlaylists = !(isCapacitor && !capacitorTabletLayout.value && !tvLayout.value) &&
      store.getters.getPinnedPlaylistIds.length > 0
    const needsPlaylists = !canDeferLibrary || pathNeedsPlaylists(path) || hasVisiblePinnedPlaylists
    if (!needsPlaylists) store.commit('setPlaylistsDeferred', true)
    if (isCapacitor && supportsYtDlp && (path.startsWith('/watch') || path === '/home')) {
      import('./startup/ytDlpDownloads')
        .then(({ startYtDlpDownloads }) => startYtDlpDownloads(store, i18n))
        .catch(error => console.warn('Could not load download history', error))
    }
    return { path, needsHistory, needsPlaylists }
  })
  const initialLibraryReady = Promise.all([
    subscriptionsReady,
    seenMarksReady,
    initialRouteCheck.then(async ({ path, needsHistory, needsPlaylists }) => {
      const blocking = []
      if (needsHistory) {
        blocking.push(dataScopeReady.then(() => store.dispatch('grabHistory')))
      } else if (path === '/subscriptions') {
        blocking.push(Promise.all([subscriptionsReady, seenMarksReady]).then(() => {
          const candidateIds = getStartupFeedHistoryVideoIds(store)
          if (candidateIds.length === 0) return true
          return store.dispatch('grabHistoryForVideoIds', candidateIds)
        }))
      }
      if (needsPlaylists) blocking.push(dataScopeReady.then(() => store.dispatch('grabAllPlaylists')))
      await Promise.all(blocking)
    }),
  ])
  tabsReady.then(() => {
    const initialRoute = usesLogicalTabs ? store.getters.getActiveTab?.route : route
    if (initialRoute) {
      return preloadResolvedRoute(router.resolve(initialRoute.fullPath))
    }
  }).catch(error => {
    console.error('Failed to preload the initial route', error)
  })
  const [tutorialState, themes] = await Promise.all([
    settingsReady,
    customThemesReady,
    invidiousInstancesReady,
    tabsReady,
  ])
  const lastUsedVersion = getLastUsedVersion(tutorialState.lastUsedVersion)
  const showAutoSyncNotice = shouldShowAutoSyncNotice(lastUsedVersion, store.state.settings)
  if (tutorialState.landingPageToInitialize !== null) {
    await store.dispatch('updateLandingPage', tutorialState.landingPageToInitialize)
  }

  await applySavedAppearance(themes)

  if (defaultInvidiousInstance.value === '' || process.env.SELF_HOSTED_INVIDIOUS) {
    await store.dispatch('setRandomCurrentInvidiousInstance')
  }

  // Refresh the bundled list once a random instance serves API requests,
  // including when a settings change makes it do so
  let invidiousInstancesRefreshed = false
  watch(() => {
    const { backendPreference, backendFallback } = store.state.settings
    // Yattee requests go to its own server, never to a random instance
    return defaultInvidiousInstance.value === '' && backendPreference !== 'yattee' &&
      (!process.env.SUPPORTS_LOCAL_API || backendPreference === 'invidious' || (backendPreference === 'local' && backendFallback))
  }, (usesRandomInstance) => {
    if (!usesRandomInstance || invidiousInstancesRefreshed) return
    invidiousInstancesRefreshed = true
    const previousInvidiousInstance = store.getters.getCurrentInvidiousInstance
    store.dispatch('fetchInvidiousInstances').then(() => {
      // Keep an instance chosen while the list was loading
      if (defaultInvidiousInstance.value === '' && store.getters.getCurrentInvidiousInstance === previousInvidiousInstance) {
        store.dispatch('setRandomCurrentInvidiousInstance')
      }
    })
  }, { immediate: true })

  profilesReady.then(async (hasExistingProfiles) => {
    const hasExistingInstallation = tutorialState.hasExistingSettings === true || hasExistingProfiles === true
      ? true
      : tutorialState.hasExistingSettings === null || hasExistingProfiles === null
        ? null
        : false
    const tutorialPending = await initializeTutorial(
      hasExistingInstallation,
      lastUsedVersion,
      tutorialState.tutorialAudience
    )
    if (hasExistingInstallation !== null || lastUsedVersion !== null) {
      // Persist in the background; when already at the current version this only updates localStorage.
      setLastUsedVersion(packageDetails.version, tutorialState.lastUsedVersion)
    }

    if (process.env.IS_ELECTRON) {
      removeOpenUrlListener = enableOpenUrl()
      stopTitlingUnloadedTabs = titleUnloadedTabsFromSavedData()
      store.dispatch('getExternalPlayerCmdArgumentsData')
      removeReloadRequestListener = window.ftElectron.tabs.onRequestReload(prepareAndReloadTab)
      removeConfirmMultipleTabsActionListener = window.ftElectron.tabs
        .onConfirmMultipleAction(handleConfirmMultipleTabsActionRequest)
    }

    // Desktop reads the whole library before showing the app, so it starts the
    // services that use it then, as other windows' changes wait for it.
    const searchHistoryReady = process.env.IS_ELECTRON
      ? dataScopeReady.then(() => store.dispatch('grabSearchHistoryEntries'))
      : null
    // Older versions kept the pins in the local storage. Sync waits for them.
    // Without the profiles, separate profiles' pins can't find their data, so
    // they stay where they are until a later start reads the profiles.
    const commentPinsReady = profilesReady.then(profiles => profiles === null ? undefined : migrateLegacyCommentPins(store.getters.getProfileList), () => {})
    await Promise.all([initialLibraryReady, capacitorIntegrationsReady])
    // A launch link may have opened a page that shows what startup deferred,
    // including another one while those reads ran.
    for (;;) {
      const shownPath = getInitialPath()
      const reads = [
        store.state.history.historyDeferred && pathNeedsHistory(shownPath) ? 'ensureHistoryLoaded' : null,
        store.state.playlists.playlistsDeferred && pathNeedsPlaylists(shownPath) ? 'ensurePlaylistsLoaded' : null,
      ].filter(read => read !== null)
      if (reads.length === 0) break
      // A failed read stays deferred, and the page loads it again after the splash.
      const results = await Promise.allSettled(reads.map(read => store.dispatch(read)))
      for (const result of results) {
        if (result.status === 'rejected') console.error(result.reason)
      }
      if (results.some(result => result.status === 'rejected')) break
    }
    if (process.env.IS_ELECTRON) {
      // The preload holds back other windows' changes until the app listens,
      // then passes on those that the reads above do not contain.
      await Promise.all([searchHistoryReady, commentPinsReady])
      startLibraryServices()
    }

    dataReady.value = true
    cacheNextStartupAppearance()

    if (process.env.IS_ELECTRON) {
      // Prompts teleport into .app, which renders once data is ready.
      nextTick(() => {
        removeLibraryNoticesListener = window.ftElectron.libraryNotices.onChanged(loadLibraryNotices)
        loadLibraryNotices()
      })
    }

    // Hydrate the remaining library data and start background services once
    // the startup splash has uncovered the app, keeping the reveal smooth.
    whenStartupSplashHidden(() => {
      if (appUnmounted) return
      // Desktop read its whole library before the first paint.
      if (process.env.IS_ELECTRON) startSubscriptionAutoRefresh()
      // Start the deferred reads first: until they finish, writes to the
      // history and playlists wait for them, and sync and refreshes don't start.
      const fullLibraryReady = Promise.allSettled([
        initialLibraryReady,
        subscriptionsReady.then(() => store.dispatch('ensureFullSubscriptionCacheLoaded')),
        dataScopeReady.then(() => store.dispatch('ensureHistoryLoaded')),
        dataScopeReady.then(() => store.dispatch('ensurePlaylistsLoaded')),
        searchHistoryReady ?? dataScopeReady.then(() => store.dispatch('grabSearchHistoryEntries')),
        commentPinsReady,
      ])
      // Start the services even when a read failed: syncs, refreshes, and
      // writes read what is still missing again and stop while it is.
      fullLibraryReady.then(results => {
        for (const result of results) {
          if (result.status === 'rejected') console.error('Failed to load the library', result.reason)
        }
        if (appUnmounted) return
        if (!process.env.IS_ELECTRON) startLibraryServices()
        startSubscriptionAutoRefresh()
        startBackgroundMonitors()
      })
      scheduleIdleStartupWork()
      startManagedExternalSoftware()
      if (isCapacitor) startDeferredCapacitorIntegrations(tabsReady)
    })

    await nextTick()
    if (showAutoSyncNotice) showPreviousAutoSyncNotice(store, t)
    if (runningUnderArm64Translation) showArm64TranslationNotice()
    reportOutdatedWebViewStart()
    if (tutorialPending) store.commit('setTutorialStep', 0)

    setTimeout(() => {
      checkForNewUpdates()
    }, 500)
    startUpdateChecks()
  })

  await router.isReady()

  if (isElectron) {
    const activeTab = store.getters.getActiveTab
    if (activeTab?.route.path === '/') {
      await navigation.replace(activeTab.id, { path: landingPage.value })
    }
  } else if (route.path === '/') {
    await router.replace({ path: landingPage.value })
  }

  setWindowTitle()

  document.addEventListener('keydown', handleKeyboardShortcuts)
  window.addEventListener('opentubex:close-context-menu', closeOwnedMobileContextMenu)
  window.addEventListener(OPEN_MOBILE_CONTEXT_MENU_EVENT, handleOpenMobileContextMenu)
  window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, openCommandPalette)
  window.addEventListener(OPEN_TAB_ORGANIZER_EVENT, openTabOrganizer)
  if (isCapacitor) {
    window.addEventListener('opentubex:android-pip', handleAndroidPictureInPictureChange)
    window.addEventListener('opentubex:hardware-keyboard', handleHardwareKeyboardChange)
    if (process.env.IS_IOS) removeIosContextMenu = installIosContextMenu(document)
    document.addEventListener('contextmenu', handleMobileLinkContextMenu, true)
    whenStartupSplashHidden(async () => {
      if (appUnmounted) return
      hardwareKeyboardAttached.value = await getAndroidHardwareKeyboardState()
    })
  }
  document.addEventListener('keyup', handleKeyboardShortcutKeyup)
  document.addEventListener('beforeinput', rejectNonNumericInput)
  document.addEventListener('dragstart', handleDragStart)
  window.addEventListener('blur', cancelTabSwitcher)
  if (process.env.IS_ELECTRON) {
    removeOpenTabOrganizerListener = window.ftElectron.tabs.onOpenOrganizer(openTabOrganizer)
    contextMenuMounted.value = true
  }
  whenStartupSplashHidden(() => {
    if (!appUnmounted) {
      contextMenuMounted.value = true
      toastMounted.value = true
    }
  })
})

onBeforeUnmount(() => {
  removeShowToastListener?.()
  appUnmounted = true
  ToastEventBus.removeEventListener('toast-open', mountToastOnDemand)
  cancelPageSwipe()
  removeShimmerVisibility?.()
  removeInternetConnectivitySettingsListener?.()
  tabletTabStripQuery.removeEventListener('change', handleTabletTabStripChange)
  releasePageSwipeGesture()
  capacitorTabService?.dispose()
  document.documentElement.classList.remove('hideOutlines', 'touchInput', 'limitTitleLines')
  document.documentElement.style.removeProperty('--title-line-limit')
  delete document.documentElement.dataset.linkUnderline
  delete document.documentElement.dataset.modalBackdrop
  document.documentElement.style.removeProperty('--ui-density')
  removeGamepadNavigation()
  disposeAppTheme()
  cancelIdleStartupWork()
  cancelTabSwitcher()
  if (isElectron) {
    window.ftElectron.tabs.setPreviewCapturePaused(false)
    window.ftElectron.tabs.setShortcutsBlocked(false).catch(() => {})
  }
  cancelWatchSideNavTransitionReset()
  clearInterval(historyCleanupTimer)
  clearInterval(searchHistoryCleanupTimer)
  store.dispatch('stopSyncServerAutoSync')
  document.removeEventListener('keydown', handleKeyboardShortcuts)
  window.removeEventListener('opentubex:close-context-menu', closeOwnedMobileContextMenu)
  window.removeEventListener(OPEN_MOBILE_CONTEXT_MENU_EVENT, handleOpenMobileContextMenu)
  window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, openCommandPalette)
  window.removeEventListener(OPEN_TAB_ORGANIZER_EVENT, openTabOrganizer)
  window.removeEventListener('opentubex:android-pip', handleAndroidPictureInPictureChange)
  window.removeEventListener('opentubex:hardware-keyboard', handleHardwareKeyboardChange)
  removeIosContextMenu?.()
  document.removeEventListener('contextmenu', handleMobileLinkContextMenu, true)
  document.removeEventListener('keyup', handleKeyboardShortcutKeyup)
  window.removeEventListener('keydown', trackFocusKey, true)
  window.removeEventListener('keyup', refreshFocusKey, true)
  window.removeEventListener('pointerdown', handlePointerDown, true)
  window.removeEventListener('pointermove', handlePointerMove, { capture: true })
  window.removeEventListener('focusin', handleFocusIn, true)
  window.removeEventListener('blur', clearFocusKey)
  document.removeEventListener('beforeinput', rejectNonNumericInput)
  document.removeEventListener('dragstart', handleDragStart)
  document.removeEventListener('click', handleClick)
  document.removeEventListener('auxclick', handleAuxClick)
  window.removeEventListener('blur', cancelTabSwitcher)
  removeTabsStateListener?.()
  stopMemoryPressureMonitor?.()
  removeReloadRequestListener?.()
  removeConfirmMultipleTabsActionListener?.()
  removeLibraryNoticesListener?.()
  removeOpenUrlListener?.()
  stopTitlingUnloadedTabs?.()
  removeRoutePreloadIntent?.()
  removeClickedLinkTracking?.()
  removeVideoPrefetchIntent?.()
  stopPlayerScriptRefresh?.()
  removeFocusClearance?.()
  removeIpBlockRecoveryScriptFinishedListener?.()
  removeOpenTabOrganizerListener?.()
})

watch([activeTabId, selectionRevision], ([tabId, revision]) => {
  if (isElectron && tabId) {
    navigation.requestPresentation(tabId, revision)
  }
}, { immediate: true })

const STARTUP_PRELOAD_TIMEOUT_MS = 5000

watch([
  dataReady,
  presentedTabId,
  () => store.getters.getActiveTab?.loadState,
  () => store.getters.getTabById(presentedTabId.value)?.route.fullPath,
], async ([ready, presented, loadState, fullPath], _, onCleanup) => {
  if (!usesLogicalTabs || !ready || (!presented && loadState !== 'unloaded') || !isStartupRevealPending()) return
  let cancelled = false
  let preloadTimeout
  onCleanup(() => {
    cancelled = true
    clearTimeout(preloadTimeout)
  })
  if (presented && fullPath) {
    try {
      // Tab presentation acknowledges its container before an async route has
      // loaded. Wait for its content, but expose the shell if the chunk stalls.
      await Promise.race([
        preloadResolvedRoute(router.resolve(fullPath)),
        new Promise(resolve => { preloadTimeout = setTimeout(resolve, STARTUP_PRELOAD_TIMEOUT_MS) })
      ])
    } catch (error) {
      // A failed route must still expose the shell so navigation can recover.
      console.error('Failed to load the startup route', error)
    } finally {
      clearTimeout(preloadTimeout)
    }
  }
  await nextTick()
  if (!cancelled) {
    revealStartupSplash()
  }
}, { flush: 'post' })

watch(historyRetentionDays, days => {
  clearInterval(historyCleanupTimer)
  historyCleanupTimer = scheduleRetentionCleanup('removeHistoryOlderThan', days)
})
watch(searchHistoryRetentionDays, days => {
  clearInterval(searchHistoryCleanupTimer)
  searchHistoryCleanupTimer = scheduleRetentionCleanup('removeSearchHistoryOlderThan', days)
})

/**
 * @param {string} action
 * @param {string} days
 * @returns {ReturnType<typeof setInterval> | null}
 */
function scheduleRetentionCleanup(action, days) {
  const parsedDays = Number(days)
  if (!Number.isInteger(parsedDays) || parsedDays < 1) {
    return null
  }

  return setInterval(() => {
    store.dispatch(action, parsedDays)
  }, HISTORY_CLEANUP_INTERVAL)
}

let appUnmounted = false
const { startLibraryServices, startSubscriptionAutoRefresh, startBackgroundMonitors } = useBackgroundServices({ store, dataReady, t })

const capacitorUiScale = isCapacitor ? createCapacitorUiScale(window, document) : null
watch(() => store.getters.getUiScale, value => {
  capacitorUiScale?.setScale(value)
  // The web build has no UI scale, so one that a backup brought must not enlarge the touch targets.
  document.documentElement.style.setProperty('--phone-touch-target', `${process.env.IS_NATIVE ? Math.max(48, 4800 / value) : 48}px`)
}, { immediate: true })
onBeforeUnmount(setupPhoneViewport(window, document, isCapacitor && !process.env.IS_IOS))
onBeforeUnmount(() => capacitorUiScale?.dispose())

const appFont = computed(() => store.getters.getAppFont)
const { updateTheme, cacheNextStartupAppearance, applySavedAppearance, disposeAppTheme } = useAppTheme({ store })
watch(appFont, updateAppFont)

/** @type {import('vue').ComputedRef<number>} */
const uiRoundness = computed(() => store.getters.getUiRoundness)

watch(uiRoundness, updateUiRoundness)

/** @type {import('vue').ComputedRef<number>} */
const fontSize = computed(() => store.getters.getFontSize)

watch(fontSize, updateFontSize)

/** @type {import('vue').ComputedRef<number>} */
const scrollbarThumbWidth = computed(() => store.getters.getScrollbarThumbWidth)

watch(scrollbarThumbWidth, updateScrollbarThumbWidth)

/** @type {import('vue').ComputedRef<number>} */
const thumbnailSize = computed(() => store.getters.getThumbnailSize)

watch(thumbnailSize, updateThumbnailListSize)

function updateAppFont() {
  ensureAppFontLoaded(appFont.value)
  document.body.style.setProperty(
    '--app-font-family',
    getAppFontFamily(appFont.value)
  )
}

function updateUiRoundness() {
  document.body.style.setProperty('--ui-roundness', String(uiRoundness.value / 100))
}

function updateFontSize() {
  document.body.style.setProperty('--font-scale', String(fontSize.value / 100))
}

function updateScrollbarThumbWidth() {
  document.documentElement.style.setProperty(
    '--scrollbar-thumb-width',
    `${normalizeScrollbarThumbWidth(scrollbarThumbWidth.value)}px`
  )
}

// Setting these once on the body keeps a thumbnail size change from
// re-rendering every list that shows thumbnails.
function updateThumbnailListSize() {
  for (const [property, value] of Object.entries(getThumbnailListStyles(thumbnailSize.value))) {
    document.body.style.setProperty(property, value)
  }
}

updateTheme()
updateAppFont()
updateUiRoundness()
updateFontSize()
updateScrollbarThumbWidth()
updateThumbnailListSize()

const {
  showReleaseNotes,
  changeLogTitle,
  updateChangelog,
  changeLogAlertIconStyle,
  packageManagerUpdate,
  androidUpdate,
  androidUpdateProgress,
  installUpdate,
  cancelUpdate,
  openUpdater,
  runningUnderArm64Translation,
  getArm64DownloadLabel,
  checkForNewUpdates,
  startUpdateChecks,
  showArm64TranslationNotice,
  closeReleaseNotes,
  copyPackageManagerUpdateCommand,
  openDownloadsPage,
  openDonatePage,
} = useAppUpdates({ store, t, handleExternalLink })

/** @type {import('vue').ComputedRef<boolean>} */
const outlinesHidden = computed(() => store.getters.getOutlinesHidden)

watch(outlinesHidden, hidden => {
  document.documentElement.classList.toggle('hideOutlines', hidden)
}, { flush: 'sync', immediate: true })

// TVs and TV boxes: the remote's D-pad moves the focus, which therefore always shows.
const television = computed(() => store.getters.getTelevision)
// TV boxes that run plain Android report neither Android TV nor a missing
// touchscreen, so MainActivity.java recognizes them by their remote instead.
const handleRemoteUsed = () => store.commit('setTelevision', true)
window.addEventListener('opentubex:remote-used', handleRemoteUsed)
// A remote used during startup, before this listened
getAndroidTelevision().then(television => { if (television) handleRemoteUsed() })
  .catch(error => console.error('Failed to read the Android TV state', error))
onBeforeUnmount(() => window.removeEventListener('opentubex:remote-used', handleRemoteUsed))
useRootClass('appTelevision', television)
// Amazon's WebView draws video on its own hardware layer (videoLayout.css).
const amazonWebView = ref(false)
getAndroidAmazonWebView().then(amazon => { amazonWebView.value = amazon })
  .catch(error => console.error('Failed to read the WebView provider', error))
useRootClass('appAmazonWebView', amazonWebView)
useRootClass('appTvScreenMargin', computed(() => television.value && store.getters.getTvScreenMargin))
let removeRemoteNavigation = null
let remoteNavigationSession = 0
watch(television, enabled => {
  remoteNavigationSession++
  const session = remoteNavigationSession
  removeRemoteNavigation?.()
  removeRemoteNavigation = null
  if (enabled) {
    store.dispatch('showOutlines')
    loadGamepadNavigation()
      .then(({ initializeRemoteNavigation }) => {
        if (appUnmounted || session !== remoteNavigationSession) return
        removeRemoteNavigation = initializeRemoteNavigation({
          onNavigate: () => { if (outlinesHidden.value) store.dispatch('showOutlines') },
        })
      })
      .catch(error => console.error('Failed to initialize remote navigation', error))
  }
}, { immediate: true })
onBeforeUnmount(() => removeRemoteNavigation?.())
// Back from a video returns the remote's focus to where the page had it.
watch(() => route.fullPath, () => {
  if (television.value) requestAnimationFrame(() => requestAnimationFrame(restorePageFocus))
}, { flush: 'post' })

// On <html>, like hideOutlines, so every list in the document matches.
watch(() => store.getters.getTitleLineLimit, lines => {
  const root = document.documentElement
  root.classList.toggle('limitTitleLines', lines > 0)
  root.style.setProperty('--title-line-limit', String(lines))
}, { flush: 'sync', immediate: true })

watch(() => store.getters.getLinkUnderline, value => {
  document.documentElement.dataset.linkUnderline = value
}, { flush: 'sync', immediate: true })

// Mobile apps only dim behind dialogs and sheets: Android WebViews blur the page
// again on every frame a sheet moves or the page under it changes, which stutters.
watch(() => store.getters.getModalBackdrop, value => {
  document.documentElement.dataset.modalBackdrop = isCapacitor ? 'dim' : value
}, { flush: 'sync', immediate: true })

watch(() => store.getters.getUiDensity, value => {
  document.documentElement.style.setProperty('--ui-density', String(getUiDensityScale(value)))
}, { flush: 'sync', immediate: true })

const phoneLayout = usePhoneLayout()
const {
  commandPaletteOpen,
  commandPaletteCommands,
  commandPaletteVideoSources,
  openCommandPalette,
  closeCommandPalette,
  goHistoryFromCommandPalette,
} = useCommandPalette({
  store,
  t,
  locale,
  route,
  router,
  navigation,
  presentedTabId,
  landingPage,
  showTutorial,
  isAnyPromptOpen,
  phoneLayout,
  capacitorTabletLayout,
  hardwareKeyboardAttached,
  openSettingsSection,
  openSettingsSearchResult,
  openSettingsView,
  openFindbar,
  closeShortcutTabs,
  getShortcutTabIds,
  prepareAndReloadTab,
})

const vimNavigation = computed(() => store.getters.getVimNavigation && !television.value)
const vimNavigationPaused = computed(() => showTutorial.value || commandPaletteOpen.value || tabOrganizerOpen.value)
// Like the tab shortcuts
const shortcutTabsAvailable = computed(() => (isElectron || isCapacitor) && store.getters.getTabsEnabled)

function openTabOrganizer() {
  if (!isElectron || !store.getters.getTabsEnabled || showTutorial.value || (!tabOrganizerOpen.value && isAnyPromptOpen.value)) return
  tabOrganizerOpen.value = true
}

function closeTabOrganizer() {
  tabOrganizerOpen.value = false
}

function handleAndroidPictureInPictureChange(event) {
  setAndroidPictureInPictureDocumentState(event.active === true, event)
}

function handleHardwareKeyboardChange(event) {
  hardwareKeyboardAttached.value = event.attached === true
  if (!hardwareKeyboardAttached.value) {
    store.dispatch('hideKeyboardShortcutPrompt')
  }
}

function openSettingsView(view) {
  settingsSearchTarget.value = null
  store.commit('setSettingsWindowSection', null)
  store.dispatch('showSettingsWindow', view)
}

function openSettingsSection(section) {
  settingsSearchTarget.value = null
  store.commit('setSettingsWindowSection', section)
  store.dispatch('showSettingsWindow')
}

function openSettingsSearchResult(section, match) {
  settingsSearchTarget.value = { section, ...match }
  store.commit('setSettingsWindowSection', null)
  store.dispatch('showSettingsWindow')
}

function clearSettingsSearchTarget(target) {
  if (settingsSearchTarget.value === target) {
    settingsSearchTarget.value = null
  }
}

function handleGamepadPlayPause() {
  document.dispatchEvent(new KeyboardEvent(
    'keydown',
    keyboardEventInitFromShortcut(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.PLAY)
  ))
}

function handleGamepadBack() {
  const hadOpenLayer = hasVisibleGamepadLayer()
  const target = document.activeElement instanceof HTMLElement ? document.activeElement : document
  const escapeEvent = new KeyboardEvent('keydown', {
    key: 'Escape',
    code: 'Escape',
    bubbles: true,
    cancelable: true,
  })

  if (!target.dispatchEvent(escapeEvent) || hadOpenLayer) {
    return
  }
  if (document.fullscreenElement !== null) {
    document.exitFullscreen()
    return
  }

  goHistoryFromCommandPalette(-1)
}

/**
 * @param {KeyboardEvent} event
 */
function handleKeyboardShortcuts(event) {
  if (showTutorial.value) return

  if (event.key === 'Escape' && mobileContextMenuOpen.value) {
    event.preventDefault()
    mobileContextMenu.value.back()
    return
  }

  const shortcuts = KeyboardShortcuts.APP.GENERAL

  if (matchesKeyboardShortcut(event, shortcuts.OPEN_COMMAND_PALETTE)) {
    event.preventDefault()
    if (commandPaletteOpen.value) {
      closeCommandPalette()
    } else {
      openCommandPalette()
    }
    return
  }

  if (isElectron && !commandPaletteOpen.value &&
    matchesKeyboardShortcut(event, shortcuts.OPEN_TAB_ORGANIZER) &&
    (tabOrganizerOpen.value || !isTypingTarget(event.target))) {
    event.preventDefault()
    if (event.repeat) return
    if (tabOrganizerOpen.value) closeTabOrganizer()
    else openTabOrganizer()
    return
  }

  if (commandPaletteOpen.value || tabOrganizerOpen.value) return

  if (matchesKeyboardShortcut(event, shortcuts.REFRESH_SUBSCRIPTIONS) &&
    !isAnyPromptOpen.value && !isTypingTarget(event.target)) {
    event.preventDefault()
    if (!event.repeat) window.dispatchEvent(new CustomEvent(REFRESH_SUBSCRIPTIONS_EVENT))
    return
  }

  if (matchesKeyboardShortcut(event, shortcuts.COPY_CURRENT_URL)) {
    event.preventDefault()
    copyCurrentPageLink()
    return
  }

  if (matchesKeyboardShortcut(event, shortcuts.FIND_IN_PAGE)) {
    event.preventDefault()
    store.dispatch('showOutlines')
    if (findbarVisible.value || settingsWindowOpen.value ||
      window.dispatchEvent(new CustomEvent(LOCAL_SEARCH_EVENT, { cancelable: true }))) {
      openFindbar()
    }
    return
  }

  if (supportsYtDlp && matchesKeyboardShortcut(event, shortcuts.NAVIGATE_TO_DOWNLOADS)) {
    event.preventDefault()
    store.dispatch('showSettingsWindow', 'downloads')
    return
  }

  if (findbarVisible.value && findBar.value.handleNavigationShortcut(event)) {
    return
  }

  if (event.key === 'Escape' && tabSwitcher.value?.isActive()) {
    event.preventDefault()
    cancelTabSwitcher()
    return
  }

  if (findbarVisible.value && event.key === 'Escape') {
    event.preventDefault()
    findBar.value.close()
    return
  }

  if (findbarVisible.value && event.key === 'Enter' && !isTypingTarget(event.target)) {
    event.preventDefault()
    findBar.value.findInPage(event.shiftKey)
    return
  }

  if (matchesKeyboardShortcut(event, shortcuts.SHOW_SHORTCUTS) && !isTypingTarget(event.target)) {
    event.preventDefault()
    store.dispatch(isKeyboardShortcutPromptShown.value && settingsWindowOpen.value && !isPageCovered()
      ? 'hideSettingsWindow'
      : 'showKeyboardShortcutPrompt')
  }

  if (event.key === 'Tab' && !event.ctrlKey) {
    store.dispatch('showOutlines')
  }

  // Tab keyboard shortcuts, also for hardware keyboards with mobile tabs.
  // The mobile tab switcher and sheets are modal, so tabs stay put behind them.
  // Without tabs, desktop windows still close and reload with them.
  const tabsEnabled = store.getters.getTabsEnabled
  if (process.env.IS_ELECTRON || (isCapacitor && tabsEnabled && !isAnyPromptOpen.value)) {
    // Ctrl+1..9: Switch to tab by number
    if (tabsEnabled && matchesKeyboardShortcut(event, shortcuts.SWITCH_TO_TAB)) {
      if (!isTypingTarget(event.target)) {
        const index = parseInt(event.key, 10) - 1
        const tabs = store.state.tabs.tabs
        if (index < tabs.length) {
          event.preventDefault()
          store.dispatch('activateTab', tabs[index].id)
          return
        }
      }
    }

    // F1: Toggle between horizontal and vertical tabs
    if (process.env.IS_ELECTRON && tabsEnabled && matchesKeyboardShortcut(event, shortcuts.TOGGLE_TAB_ORIENTATION) && !isTypingTarget(event.target)) {
      event.preventDefault()
      cycleTabLayout()
      return
    }

    // Ctrl+T: New tab
    if (tabsEnabled && matchesKeyboardShortcut(event, shortcuts.NEW_TAB)) {
      event.preventDefault()
      store.dispatch('createTab', { makeActive: true })
      return
    }

    if (tabsEnabled && matchesKeyboardShortcut(event, shortcuts.NEW_INCOGNITO_TAB)) {
      event.preventDefault()
      store.dispatch('createTab', { makeActive: true, isIncognito: true })
      return
    }

    if (process.env.IS_ELECTRON && matchesKeyboardShortcut(event, shortcuts.RESTORE_CLOSED_WINDOW)) {
      event.preventDefault()
      window.ftElectron.reopenClosedWindow()
      return
    }

    // Ctrl+Shift+T: Restore closed tab
    if (tabsEnabled && matchesKeyboardShortcut(event, shortcuts.RESTORE_CLOSED_TAB)) {
      event.preventDefault()
      store.dispatch('restoreClosedTab')
      return
    }

    // Ctrl+W: Close tab (handled in menu, but also here for robustness)
    if (matchesKeyboardShortcut(event, shortcuts.CLOSE_TAB)) {
      event.preventDefault()
      closeShortcutTabs().then((hasRemainingTabs) => {
        if (!hasRemainingTabs && process.env.IS_ELECTRON) {
          window.close()
        }
      })
      return
    }

    // Ctrl+Tab: Next tab. The mobile apps switch directly, without the
    // desktop switcher and its captured previews.
    if (tabsEnabled && matchesKeyboardShortcut(event, shortcuts.NEXT_TAB)) {
      event.preventDefault()
      if (isCapacitor) store.dispatch('nextTab')
      else tabSwitcher.value?.cycle(1)
      return
    }

    // Ctrl+Shift+Tab: Previous tab
    if (tabsEnabled && matchesKeyboardShortcut(event, shortcuts.PREV_TAB)) {
      event.preventDefault()
      if (isCapacitor) store.dispatch('prevTab')
      else tabSwitcher.value?.cycle(-1)
      return
    }

    // Reload tab unless the current view handles refresh itself
    if ([shortcuts.RELOAD_TAB, shortcuts.RELOAD_TAB_ALT]
      .some(shortcut => matchesKeyboardShortcut(event, shortcut))) {
      const tabIds = getShortcutTabIds()
      if (tabIds.length === 1 && /^\/(?:subscriptions|trending|popular)(?:\/|$)/.test(route.path)) {
        event.preventDefault()
        return
      }
      event.preventDefault()
      for (const tabId of tabIds) {
        prepareAndReloadTab(tabId)
      }
    }
  }
}

function copyCurrentPageLink() {
  const hash = new URL(window.location.href).hash.slice(1)
  const copyLink = link => {
    if (link) {
      copyToClipboard(link.url, link.isYouTube
        ? { messageOnSuccess: t('Share.YouTube URL copied to clipboard') }
        : undefined)
    }
  }
  loadPlatformPageLinks()
    .then(({ getTabLink }) => copyLink(getTabLink(hash)))
    .catch(error => console.error('Failed to copy the page link', error))
}

async function closeVimNavigationTabs() {
  const hasRemainingTabs = await closeShortcutTabs()
  if (!hasRemainingTabs && process.env.IS_ELECTRON) {
    window.close()
  }
}

/**
 * The setting is only committed to the store once it has been persisted, so
 * consecutive presses are queued to keep every one of them from advancing
 * from the same stale value.
 */
let pendingTabLayoutUpdate = Promise.resolve()

function cycleTabLayout() {
  pendingTabLayoutUpdate = pendingTabLayoutUpdate.then(() =>
    store.dispatch('updateTabBarPosition', getNextTabBarPosition(tabBarPosition.value))
  )
}

/**
 * @param {EventTarget | null} target
 * @returns {boolean}
 */
function isTypingTarget(target) {
  return target instanceof HTMLElement && (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.isContentEditable
  )
}

function openFindbar() {
  findBar.value?.open()
}

/** @param {KeyboardEvent} event */
function handleKeyboardShortcutKeyup(event) {
  tabSwitcher.value?.handleKeyup(event)
}

function cancelTabSwitcher() {
  tabSwitcher.value?.cancel()
}

async function prepareAndReloadTab(tabId = activeTabId.value) {
  const tab = store.getters.getTabById(tabId)
  if (!tab) {
    return
  }

  if (tab.route.path.startsWith('/watch/')) {
    const timestamp = store.getters.getWatchTimestamp(tabId)
    if (typeof timestamp === 'number' && timestamp > 0) {
      navigation.prepareReload(tabId, {
        path: tab.route.path,
        query: { ...tab.route.query, oneTimeTimestamp: Math.floor(timestamp) }
      })
    }
  }
  store.dispatch('reloadTab', tabId)
}

function getShortcutTabIds() {
  const selectedTabIds = store.getters.getSelectedTabIds
  return selectedTabIds.length > 1
    ? [...selectedTabIds]
    : activeTabId.value ? [activeTabId.value] : []
}

const multipleTabsActionPrompt = ref(null)
const multipleTabsActionPromptCount = ref(0)
/** @type {import('vue').Ref<Array<'olderVersionChanges' | 'libraryFormatChanged'>>} */
const libraryNotices = ref([])
const libraryNotice = computed(() => {
  switch (libraryNotices.value[0]) {
    case 'olderVersionChanges':
      return {
        title: t('Older Version Changes.Title'),
        message: t('Older Version Changes.Message'),
        detail: t('Older Version Changes.Backup'),
      }
    case 'libraryFormatChanged':
      return {
        title: t('Library Format Changed.Title'),
        message: t('Library Format Changed.Message'),
        detail: t('Library Format Changed.Older Versions'),
      }
    default:
      return null
  }
})

async function loadLibraryNotices() {
  try {
    libraryNotices.value = await window.ftElectron.libraryNotices.get()
  } catch (error) {
    console.error('Failed to load library notices', error)
  }
}

function dismissLibraryNotice() {
  const notice = libraryNotices.value.shift()
  if (notice) window.ftElectron.libraryNotices.dismiss(notice)
}

const MULTIPLE_TABS_ACTION_PROMPT_VALUES = ['confirm', 'cancel', 'neverAskAgain']

/** @type {((confirmed: boolean) => void) | null} */
let multipleTabsActionPromptResolve = null
/** @type {Promise<boolean> | null} */
let multipleTabsActionPromptPromise = null

const multipleTabsActionPromptTitle = computed(() => {
  if (multipleTabsActionPrompt.value === 'load') return t('Load Multiple Tabs Confirmation.Title')
  if (multipleTabsActionPrompt.value === 'unload') return t('Unload Multiple Tabs Confirmation.Title')
  return t('Close Multiple Tabs Confirmation.Title')
})
const multipleTabsActionPromptMessage = computed(() => {
  const count = multipleTabsActionPromptCount.value
  const parameters = { count }
  if (multipleTabsActionPrompt.value === 'load') return t('Load Multiple Tabs Confirmation.Message', parameters, count)
  if (multipleTabsActionPrompt.value === 'unload') return t('Unload Multiple Tabs Confirmation.Message', parameters, count)
  return t('Close Multiple Tabs Confirmation.Message', parameters, count)
})
const multipleTabsActionPromptNames = computed(() => [
  multipleTabsActionPrompt.value === 'load'
    ? t(
        'Load Multiple Tabs Confirmation.Load Tabs',
        { count: multipleTabsActionPromptCount.value },
        multipleTabsActionPromptCount.value
      )
    : multipleTabsActionPrompt.value === 'unload'
      ? t(
          'Unload Multiple Tabs Confirmation.Unload Tabs',
          { count: multipleTabsActionPromptCount.value },
          multipleTabsActionPromptCount.value
        )
      : t(
          'Close Multiple Tabs Confirmation.Close Tabs',
          { count: multipleTabsActionPromptCount.value },
          multipleTabsActionPromptCount.value
        ),
  t('Cancel'),
  t('Confirmations.Never Ask Again')
])
const multipleTabsActionPromptIcons = computed(() => [
  ['fas', { load: 'download', unload: 'right-from-bracket' }[multipleTabsActionPrompt.value] ?? 'rectangle-xmark'],
  ['fas', 'xmark'],
  ['fas', 'eye-slash']
])

/**
 * @param {'close' | 'load' | 'unload'} action
 */
function isMultipleTabsActionConfirmationEnabled(action) {
  if (action === 'load') return store.getters.getConfirmLoadMultipleTabs
  if (action === 'unload') return store.getters.getConfirmUnloadMultipleTabs
  return store.getters.getConfirmCloseMultipleTabs
}

/**
 * @param {'close' | 'load' | 'unload'} action
 */
function disableMultipleTabsActionConfirmation(action) {
  if (action === 'load') return store.dispatch('updateConfirmLoadMultipleTabs', false)
  if (action === 'unload') return store.dispatch('updateConfirmUnloadMultipleTabs', false)
  return store.dispatch('updateConfirmCloseMultipleTabs', false)
}

/**
 * Ask the user to confirm an action affecting several tabs at once. Concurrent
 * requests for the same action share one prompt; a different action is rejected.
 * @param {number} count
 * @param {'close' | 'load' | 'unload'} action
 * @returns {Promise<boolean>}
 */
function confirmMultipleTabsAction(count, action) {
  if (!isMultipleTabsActionConfirmationEnabled(action)) return Promise.resolve(true)

  if (multipleTabsActionPromptPromise) {
    if (multipleTabsActionPrompt.value !== action) return Promise.resolve(false)

    multipleTabsActionPromptCount.value = Math.max(multipleTabsActionPromptCount.value, count)
    return multipleTabsActionPromptPromise
  }

  multipleTabsActionPrompt.value = action
  multipleTabsActionPromptCount.value = count
  multipleTabsActionPromptPromise = new Promise(resolve => {
    multipleTabsActionPromptResolve = resolve
  })
  return multipleTabsActionPromptPromise
}

provide(multipleTabsActionConfirmationKey, {
  confirm: confirmMultipleTabsAction,
  open: computed(() => multipleTabsActionPrompt.value != null),
})

/**
 * @param {'confirm' | 'cancel' | 'neverAskAgain' | null} option
 */
async function handleMultipleTabsActionPromptAnswer(option) {
  const action = multipleTabsActionPrompt.value
  multipleTabsActionPrompt.value = null
  multipleTabsActionPromptCount.value = 0
  const resolve = multipleTabsActionPromptResolve
  multipleTabsActionPromptResolve = null
  multipleTabsActionPromptPromise = null
  if (option === 'neverAskAgain' && action != null) {
    try {
      await disableMultipleTabsActionConfirmation(action)
    } catch (error) {
      console.error('Failed to disable the bulk tab action confirmation', error)
    }
  }
  resolve?.(option === 'confirm' || option === 'neverAskAgain')
}

/**
 * @param {{ requestId: string, count: number, action: 'close' | 'load' | 'unload' }} request
 */
async function handleConfirmMultipleTabsActionRequest({ requestId, count, action }) {
  const confirmed = await confirmMultipleTabsAction(count, action)
  window.ftElectron.tabs.respondConfirmMultipleAction(requestId, confirmed)
}

async function closeShortcutTabs() {
  const tabIds = getShortcutTabIds()
  if (tabIds.length >= MULTIPLE_TABS_CONFIRM_THRESHOLD && !await confirmMultipleTabsAction(tabIds.length, 'close')) {
    return true
  }

  if (tabIds.length === 0) {
    return true
  }
  if (tabIds.length === 1) {
    return await store.dispatch('closeTab', tabIds[0])
  }

  return await store.dispatch('closeTabs', tabIds)
}

const MODIFIER_KEYS = new Set(['Alt', 'AltGraph', 'CapsLock', 'Control', 'Fn', 'FnLock', 'Hyper', 'Meta', 'NumLock', 'OS', 'ScrollLock', 'Shift', 'Super', 'Symbol', 'SymbolLock'])
const NON_TEXT_INPUT_TYPES = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])

/**
 * The last key pressed, unless it was a modifier key alone: `'plain'`, or
 * `'shortcut'` with Ctrl, Alt or Meta. Events that the app dispatches itself,
 * such as the Escape of the mouse Back button, are not keyboard use.
 * @type {'plain' | 'shortcut' | null}
 */
let focusKey = null
/** When the app last handled a key event of {@link focusKey}, from `performance.now()`. */
let focusKeyTime = 0
/**
 * How long after its last key event a key press still accounts for focus
 * moves. It covers focus that the key moves once a prompt has loaded, and
 * starts when the app handles the event, so a busy main thread extends it.
 * Focus that the app moves on its own later, such as back to a list after a
 * refresh removed the focused row, is not keyboard use.
 */
const FOCUS_KEY_DURATION = 1000

/** @param {KeyboardEvent} event */
function trackFocusKey(event) {
  if (!event.isTrusted || MODIFIER_KEYS.has(event.key)) {
    focusKey = null
  } else {
    focusKey = event.ctrlKey || event.altKey || event.metaKey ? 'shortcut' : 'plain'
    focusKeyTime = performance.now()
  }
}

/**
 * Holding a key, or releasing it late, keeps the press current.
 * @param {KeyboardEvent} event
 */
function refreshFocusKey(event) {
  if (focusKey && event.isTrusted) focusKeyTime = performance.now()
}

// Whether the last pointer was a finger, which leaves what it tapped hovered,
// see _scripts/rspack/postcssInputModality.js.
let touchInput = false

/** @param {boolean} value */
function setTouchInput(value) {
  if (value === touchInput) return
  touchInput = value
  document.documentElement.classList.toggle('touchInput', value)
}

/**
 * Pointer presses are not keyboard use. Taps fire pointerdown even when a
 * gesture cancels the mouse events that would follow it.
 * @param {PointerEvent} event
 */
function handlePointerDown(event) {
  focusKey = null
  setTouchInput(event.pointerType === 'touch')
  if (!outlinesHidden.value) store.dispatch('hideOutlines')
}

/** @param {PointerEvent} event */
function handlePointerMove(event) {
  if (touchInput && event.pointerType === 'mouse') setTouchInput(false)
}

// Neither is the focus that returns with the window.
function clearFocusKey() {
  focusKey = null
}

/**
 * Focus that a key moves, such as the arrow keys in a menu or Escape returning
 * it to a button, switches to keyboard navigation like Tab does. Keys that
 * leave the focus in place, such as F1, keep a clicked control unhighlighted,
 * see _scripts/rspack/postcssInputModality.js. Text fields show their caret anyway, so
 * a shortcut that focuses one, such as /, doesn't switch. Shortcuts with Ctrl,
 * Alt or Meta switch only when they open a dialog, such as Ctrl+W asking before
 * closing tabs, whose focused button Enter would press.
 * @param {FocusEvent} event
 */
function handleFocusIn(event) {
  const target = event.target
  if (!focusKey || performance.now() - focusKeyTime > FOCUS_KEY_DURATION ||
    !outlinesHidden.value || !(target instanceof HTMLElement) ||
    // Shaka gives the focus back to the video when its controls hide after
    // the pointer and keys rest, which no key moves.
    (target.classList.contains('shaka-video-container') &&
      !target.querySelector(':scope > .shaka-controls-container[shown]')) ||
    target instanceof HTMLTextAreaElement || target.isContentEditable ||
    (target instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(target.type)) ||
    (focusKey === 'shortcut' && !target.closest('[role="dialog"], dialog'))) {
    return
  }
  store.dispatch('showOutlines')
}

// Registered during setup, before child components such as FtContextMenu add
// window listeners that stop the keys they handle, so that these see every key.
window.addEventListener('keydown', trackFocusKey, true)
window.addEventListener('keyup', refreshFocusKey, true)
window.addEventListener('pointerdown', handlePointerDown, true)
window.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true })
window.addEventListener('focusin', handleFocusIn, true)
window.addEventListener('blur', clearFocusKey)

/**
 * Firefox lets number inputs take any text and then reports an empty value,
 * which reads as a cleared field. Reject the characters Chromium rejects.
 * @param {InputEvent} event
 */
function rejectNonNumericInput(event) {
  const input = event.target
  if (input instanceof HTMLInputElement && input.type === 'number' && event.data !== null && /[^\d.,eE+-]/.test(event.data)) {
    event.preventDefault()
  }
}

const lastExternalLinkToBeOpened = ref('')
let lastExternalLinkInBackground = false
const showExternalLinkOpeningPrompt = ref(false)
const EXTERNAL_LINK_OPENING_PROMPT_VALUES = ['yes', 'no']

const externalLinkOpeningPromptNames = computed(() => [
  t('Yes, Open Link'),
  t('No')
])

/** @type {import('vue').ComputedRef<'' | 'openLinkAfterPrompt' | 'doNothing'>} */
const externalLinkHandling = computed(() => store.getters.getExternalLinkHandling)

/**
 * @param {'yes' | 'no' | null} option
 */
function handleExternalLinkOpeningPromptAnswer(option) {
  showExternalLinkOpeningPrompt.value = false

  if (option === 'yes' && lastExternalLinkToBeOpened.value.length > 0) {
    // Maybe user should be notified
    // if `lastExternalLinkToBeOpened` is empty

    // Open links externally
    openExternalLink(lastExternalLinkToBeOpened.value, { background: lastExternalLinkInBackground })
  }
}

/**
 * @param {PointerEvent} event
 * @returns {HTMLAnchorElement | null}
 */
function getEventLink(event) {
  const target = event.target instanceof Element ? event.target : null
  const link = target?.closest('a[href]')
  return link instanceof HTMLAnchorElement ? link : null
}

/**
 * @param {HTMLAnchorElement} link
 */
function isExternalLink(link) {
  return link.origin !== window.location.origin
}

/**
 * Opens modified clicks on ordinary internal links through the app's tab and
 * window APIs. Components with specialized navigation can opt out by calling
 * preventDefault() before the event reaches the document.
 * @param {PointerEvent} event
 * @param {HTMLAnchorElement | null} link
 */
function handleInternalLinkShortcut(event, link) {
  if (!process.env.IS_ELECTRON || event.defaultPrevented || link === null || isExternalLink(link)) {
    return false
  }

  const isMiddleClick = event.type === 'auxclick' && event.button === 1
  const ctrlOrCmdPressed = process.platform === 'darwin' ? event.metaKey : event.ctrlKey
  const isCtrlOrCmdClick = event.type === 'click' && event.button === 0 && ctrlOrCmdPressed && !event.altKey
  if (!isMiddleClick && !isCtrlOrCmdClick) {
    return false
  }

  const hashRoute = new URL(link.href).hash.slice(1)
  if (!hashRoute.startsWith('/')) {
    return false
  }

  const destination = router.resolve(hashRoute)
  event.preventDefault()
  openInternalPath({
    path: destination.path,
    query: destination.query,
    title: getLinkTabTitle(link) ?? undefined,
    avatar: getLinkTabAvatar(link),
    doCreateNewWindow: event.shiftKey,
    doCreateNewTab: !event.shiftKey,
    // Like in browsers, Ctrl/Cmd+click keeps the current tab in front unless the user chose to switch to new tabs
    makeActive: isCtrlOrCmdClick && !store.getters.getOpenNewTabsInBackground,
    lazyLoad: isUnloadedBackgroundTabClick(event),
    morphFrom: link
  })
  return true
}

/**
 * @param {PointerEvent} event
 */
function handleClick(event) {
  const link = getEventLink(event)
  if (handleInternalLinkShortcut(event, link)) {
    return
  }

  if (link !== null && isExternalLink(link)) {
    handleLinkClick(event, link)
  }
}

/** @param {MouseEvent} event */
function handleMobileLinkContextMenu(event) {
  if (event.target instanceof Element && event.target.closest('.ft-list-video') && !event.target.closest('.channelName')) return
  const link = getEventLink(event)
  if (!link) return

  event.preventDefault()
  event.stopPropagation()
  mobileContextMenu.value?.openLinkMenu(link)
}

function closeVideoLinkDownloadPrompt() {
  videoLinkDownloadPrompt.value = null
}

/** @param {'yes' | 'no' | null} answer */
function answerChannelUnsubscribeConfirmation(answer) {
  channelUnsubscribeConfirmation.value.resolve(answer === 'yes')
  channelUnsubscribeConfirmation.value = null
}

function closeChannelGroupPrompt() {
  channelGroupPrompt.value = null
}

/** @param {CustomEvent} event */
function closeOwnedMobileContextMenu(event) {
  mobileContextMenu.value?.closeOwned(event.detail)
}

/**
 * Opens the link that FtMobileContextMenu picked.
 * @param {{ link: HTMLAnchorElement, title: string | undefined, newTab: boolean }} options
 */
async function openMobileContextLink({ link, title, newTab }) {
  const href = link.href
  const internalPrefix = `${window.location.href.split('#')[0]}#`
  if (href.startsWith(internalPrefix)) {
    const destination = router.resolve(new URL(href).hash.slice(1))
    await openInternalPath({
      path: destination.path,
      query: destination.query,
      // A channel the sheet couldn't name is named by its ID
      title: title === destination.params.id ? undefined : title,
      avatar: getLinkTabAvatar(link),
      doCreateNewTab: newTab,
      makeActive: true
    })
    return
  }

  if (/^https?:\/\/((www\.|m\.)?youtube\.com|youtu\.be)\//.test(href)) {
    await handleYoutubeLink(href, { doCreateNewTab: newTab, title })
    return
  }

  const platformChannel = await getLinkedPlatformChannel(href)
  if (platformChannel) {
    await openInternalPath({
      ...getPlatformChannelRoute(platformChannel.platform, platformChannel.id),
      title,
      doCreateNewTab: newTab,
      makeActive: true
    })
    return
  }

  handleExternalLink(href)
}

const MOUSE_NAVIGATION_LAYER_SELECTOR = [
  'dialog[open]',
  '.prompt',
  '.commandPaletteBackdrop',
  '.tabOrganizerBackdrop',
  '.tutorialOverlay',
  '.mobileLinkActionsBackdrop',
  // Popups that open outside the window they belong to, such as Settings
  '.selectDropdownPanel',
  '.dropdownLayer',
  '.ft-input-component .list',
  '.colorPickerPopover',
  '.contextMenu',
].join(',')

/**
 * @param {PointerEvent} event
 */
function handleAuxClick(event) {
  const link = getEventLink(event)

  // auxclick fires for all clicks not performed with the primary button
  // only handle the link click if it was the middle button,
  // otherwise the context menu breaks
  if (event.button === 1 && handleInternalLinkShortcut(event, link)) {
    return
  }

  if (link !== null && isExternalLink(link) && event.button === 1) {
    handleLinkClick(event, link)
    return
  }

  // The tab rework replaced the browser's navigation history with a per-tab
  // logical history, so Chromium's native mouse back/forward buttons no longer
  // navigate anything. Route buttons 3 (back) and 4 (forward) through the tab
  // navigation service instead. auxclick fires once per click, avoiding the
  // double dispatch seen with mousedown/mouseup for these buttons.
  // The web build has no logical tabs and the browser's own history still
  // works there, so those buttons are left alone.
  // The settings window handles the buttons itself, see handleSettingsAuxClick.
  if (process.env.IS_ELECTRON && (event.button === 3 || event.button === 4)) {
    event.preventDefault()

    // Modal layers and popups cover the page, so moving its tab would go
    // unseen. Back closes the layer under the pointer as Escape does instead.
    if (event.target instanceof Element && event.target.closest(MOUSE_NAVIGATION_LAYER_SELECTOR)) {
      if (event.button === 3) {
        event.target.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          bubbles: true,
          cancelable: true,
        }))
      }
      return
    }

    const tabId = activeTabId.value
    if (tabId != null) {
      navigation.go(tabId, event.button === 3 ? -1 : 1)
    }
  }
}

/**
 * @param {string} href
 * @param {object} [options]
 * @param {boolean} [options.background] keep the app in front of the browser, as for middle-clicks
 */
function handleExternalLink(href, { background = false } = {}) {
  const action = resolveExternalLinkAction(externalLinkHandling.value)
  if (action === 'disabled') {
    showToast({
      message: t('External link opening has been disabled in Settings → Privacy'),
      icon: ['fas', 'link-slash'],
    })
  } else if (action === 'prompt') {
    lastExternalLinkToBeOpened.value = href
    lastExternalLinkInBackground = background
    showExternalLinkOpeningPrompt.value = true
  } else {
    openExternalLink(href, { background })
  }
}

provide('handleExternalLink', handleExternalLink)
provide('handleDocumentClick', handleClick)

/**
 * @param {PointerEvent} event
 * @param {HTMLAnchorElement} link
 */
async function handleLinkClick(event, link) {
  const href = link.href
  event.preventDefault()

  // Check if it's a YouTube link, but exclude live chat pop out
  const youtubeUrlPattern = /^https?:\/\/((www\.|m\.)?youtube\.com(\/embed)?|youtu\.be)\/(?!.*live_chat).*$/
  const isYoutubeLink = youtubeUrlPattern.test(href)

  // Determine if we should open in new tab or new window.
  // `process.platform` is `undefined` in the web build, where the app can be
  // opened from any OS, so both modifiers count there.
  const ctrlOrCmdPressed = process.env.IS_ELECTRON
    ? ((process.platform !== 'darwin' && event.ctrlKey) || (process.platform === 'darwin' && event.metaKey))
    : (event.ctrlKey || event.metaKey)
  const isMiddleClick = event.type === 'auxclick' && event.button === 1
  // Shift opens a window, also with Ctrl/Cmd or the middle button, as for internal links
  const doCreateNewWindow = event.shiftKey
  const doCreateNewTab = (ctrlOrCmdPressed || isMiddleClick) && !doCreateNewWindow
  // Like in browsers, only Ctrl/Cmd+click can switch to the new tab, and only when the user chose to
  const background = isMiddleClick || (doCreateNewTab && store.getters.getOpenNewTabsInBackground)
  const lazyLoad = isUnloadedBackgroundTabClick(event)

  if (isYoutubeLink) {
    handleYoutubeLink(href, {
      doCreateNewWindow,
      doCreateNewTab,
      background,
      lazyLoad,
      title: getLinkTabTitle(link) ?? undefined,
      morphFrom: link
    })
  } else {
    // The link stays with its tab while the platform lookup loads, see handleYoutubeLink
    const sourceTabId = navigation ? navigation.getPresentedTabId() : null
    // A tab opened from an incognito tab stays incognito, whichever tab shows meanwhile
    const incognito = store.getters.getTabIncognito(sourceTabId)
    const platformChannel = await getLinkedPlatformChannel(href)
    if (platformChannel) {
      const route = getPlatformChannelRoute(platformChannel.platform, platformChannel.id)
      if (navigation && sourceTabId && sourceTabId !== navigation.getPresentedTabId() && !doCreateNewWindow && !doCreateNewTab) {
        const title = getLinkTabTitle(link)
        navigation.push(sourceTabId, { path: route.path, query: route.query, state: title ? { tabTitle: title } : undefined })
      } else {
        openInternalPath({
          ...route,
          title: getLinkTabTitle(link) ?? undefined,
          doCreateNewWindow,
          doCreateNewTab,
          makeActive: !background,
          lazyLoad,
          tabId: sourceTabId,
          incognito,
          morphFrom: link
        })
      }
    } else {
      handleExternalLink(href, { background: isMiddleClick })
    }
  }
}

/**
 * Links to channels of the platforms the user uses, e.g. in a channel's About
 * tab, open their channel page like YouTube links do. PeerTube channel paths are
 * left to the browser, as other sites use them too.
 * @param {string} href
 */
async function getLinkedPlatformChannel(href) {
  const { findEnabledPlatformChannel } = await import('./helpers/enabledPlatforms')
  return findEnabledPlatformChannel(href, { anyHost: false })
}

async function handleYoutubeLink(href, {
  doCreateNewWindow = false,
  doCreateNewTab = false,
  background = false,
  lazyLoad = false,
  title = undefined,
  tabId = null,
  morphFrom = null
} = {}) {
  // The viewer can switch tabs while the link resolves, so the link stays with the tab it came from
  const sourceTabId = tabId ?? (navigation ? navigation.getPresentedTabId() : null)
  const incognito = store.getters.getTabIncognito(sourceTabId)
  let result = await store.dispatch('getYoutubeUrlInfo', tabId ? { url: href, tabId } : href)
  if (result.urlType === 'clip') {
    const { getClipVideoInfo } = await import('./helpers/videoMetadata')
    result = await getClipVideoInfo(result.clipId, sourceTabId, doCreateNewTab || doCreateNewWindow)
    if (result === null) return
  }
  const makeActive = !background
  const openPath = (options) => {
    if (navigation && sourceTabId && !options.doCreateNewWindow && !options.doCreateNewTab) {
      // A closed source tab opens nothing
      return navigation.push(sourceTabId, {
        path: options.path,
        query: options.query,
        state: options.title ? { tabTitle: options.title } : undefined
      })
    }
    return openInternalPath({ ...options, tabId: sourceTabId, lazyLoad, incognito, morphFrom })
  }

  switch (result.urlType) {
    case 'video': {
      const { videoId, timestamp, playlistId, commentId, isShort } = result

      const query = {}
      if (isShort) {
        query.short = 'true'
      }
      if (timestamp) {
        query.timestamp = timestamp
      }
      if (playlistId && playlistId.length > 0) {
        query.playlistId = playlistId
      }
      if (commentId) {
        query.commentId = commentId
      }

      openPath({
        path: `/watch/${videoId}`,
        query,
        title,
        doCreateNewWindow,
        doCreateNewTab,
        makeActive
      })
      break
    }

    case 'playlist': {
      const { playlistId, query } = result

      openPath({
        path: `/playlist/${playlistId}`,
        query,
        title,
        doCreateNewWindow,
        doCreateNewTab,
        makeActive
      })
      break
    }

    case 'search': {
      const { searchQuery, query } = result

      openPath({
        path: `/search/${encodeURIComponent(searchQuery)}`,
        query,
        doCreateNewWindow,
        doCreateNewTab,
        makeActive,
        searchQueryText: searchQuery
      })
      break
    }

    case 'hashtag': {
      const { hashtag } = result
      openPath({
        path: `/hashtag/${encodeURIComponent(hashtag)}`,
        doCreateNewWindow,
        doCreateNewTab,
        makeActive
      })
      break
    }

    case 'post': {
      const { postId, query } = result

      openPath({
        path: `/post/${postId}`,
        query,
        title,
        doCreateNewWindow,
        doCreateNewTab,
        makeActive
      })
      break
    }

    case 'channel': {
      const { channelId, subPath, url } = result

      openPath({
        path: `/channel/${channelId}/${subPath}`,
        title,
        doCreateNewWindow,
        doCreateNewTab,
        makeActive,
        query: {
          url
        }
      })
      break
    }

    case 'trending':
    case 'subscriptions':
    case 'history':
    case 'userplaylists':
      openPath({
        path: `/${result.urlType}`,
        doCreateNewWindow,
        doCreateNewTab,
        makeActive
      })
      break

    case 'invalid_url': {
      // Do nothing
      break
    }

    default: {
      // Unknown URL type
      showToast({
        message: t('Unknown YouTube url type, cannot be opened in app'),
        icon: ['fas', 'circle-exclamation'],
      })
    }
  }
}

function enableOpenUrl() {
  const removeOpenUrl = window.ftElectron.handleOpenUrl(async (url, tabId) => {
    if (!url) return
    // other sites must not reach the YouTube parser, which reads e.g. facebook.com/watch?v= as a video
    if (supportsYtDlp && shouldOpenExternalMediaUrl(url, store.getters.getCurrentInvidiousInstanceUrl)) {
      const { getExternalUrlRoute } = await import('./helpers/externalMediaUrl')
      const route = getExternalUrlRoute(url, store.getters.getDisabledPlatforms)
      if (tabId) navigation.push(tabId, route)
      else openInternalPath(route)
      return
    }
    handleYoutubeLink(url, { tabId })
  })
  const removeOidcCallback = window.ftElectron.handleSyncServerOidcCallback(url => {
    store.dispatch('receiveSyncServerOidcCallback', url)
  })
  return () => {
    removeOpenUrl()
    removeOidcCallback()
  }
}

/**
 * @param {string} url
 * @param {boolean} [doCreateNewTab]
 */
async function openExternalMedia(url, doCreateNewTab = false) {
  const { getExternalUrlRoute } = await import('./helpers/externalMediaUrl')
  return openInternalPath({ ...getExternalUrlRoute(url, store.getters.getDisabledPlatforms), doCreateNewTab })
}

// Autolinker, which finds the links, would otherwise load with the app's startup bundle.
const loadSharedLinkParsers = () => import('./helpers/sharedYoutubeLink')

async function handleSharedText(text) {
  const id = ++sharedYoutubeLinkId
  const { extractSharedMediaLink, extractSharedYoutubeLink } = await loadSharedLinkParsers()
  const url = extractSharedYoutubeLink(text)
  const mediaUrl = !url && supportsYtDlp ? extractSharedMediaLink(text, store.getters.getCurrentInvidiousInstanceUrl) : null
  if (mediaUrl) {
    sharedYoutubeLink.value = null
    await store.dispatch('hideSettingsWindow')
    if (id === sharedYoutubeLinkId) openExternalMedia(mediaUrl)
    return
  }
  let info = null
  try {
    info = url ? await store.dispatch('getYoutubeUrlInfo', url) : null
  } catch (error) {
    console.error('Unable to resolve shared YouTube link', error)
  }
  if (id !== sharedYoutubeLinkId) return
  sharedYoutubeLink.value = null
  if (!info || ['invalid_url', 'unknown'].includes(info.urlType) || (info.urlType === 'video' && !isVideoId(info.videoId))) {
    showToast({ message: t('Share.No YouTube Link'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  sharedYoutubeLink.value = { id, url, videoId: info.videoId ?? '' }
}

function openSharedYoutubeLink() {
  const url = sharedYoutubeLink.value?.url
  sharedYoutubeLink.value = null
  if (url) handleYoutubeLink(url)
}

// Pages without a static title publish their own
const windowTitle = computed(() => typeof route.meta.title === 'string'
  ? translateWindowTitle(route.meta.title)
  : null)

/** @type {import('vue').ComputedRef<string>} */
const appTitle = computed(() => {
  if (isElectron) {
    const tab = store.getters.getTabById(presentedTabId.value)
    return tab?.contentTitle ?? ''
  }
  return store.getters.getAppTitle
})

function publishAppTitle(value) {
  document.title = value.length > 0 ? `${value} - ${packageDetails.productName}` : packageDetails.productName
}

watch(appTitle, publishAppTitle)

// Also watch the route: the title string alone can stay identical across a
// route change (e.g. '/' and '/subscriptions' share the same title), which
// would leave a tab's placeholder title in place when the route-match guard
// in setWindowTitle deferred an earlier update.
watch([windowTitle, () => route.fullPath], setWindowTitle)

function setWindowTitle() {
  if (windowTitle.value === null) {
    return
  }

  const titleTabId = store.state.tabs.transitionTargetTabId ?? presentedTabId.value
  if (usesLogicalTabs && titleTabId) {
    // During startup the shared router briefly sits on its initial route while
    // the restored tab's own route hasn't been projected yet. Only attribute
    // the router's title to the tab when it is actually on this route.
    const tab = store.getters.getTabById(titleTabId)
    if (tab && tab.route.fullPath !== route.fullPath) {
      return
    }
    navigation.setTitle(titleTabId, windowTitle.value)
  } else {
    store.commit('setAppTitle', windowTitle.value)
    publishAppTitle(windowTitle.value)
  }
}

const isLocaleRightToLeft = computed(() => {
  const locale_ = locale.value

  return locale_ === 'ar' || locale_ === 'fa' || locale_ === 'he' ||
  locale_ === 'ur' || locale_ === 'yi' || locale_ === 'ku'
})

watch(locale, (value) => {
  document.documentElement.lang = value

  document.body.dir = isLocaleRightToLeft.value ? 'rtl' : 'ltr'
}, { immediate: true })

const {
  ANDROID_EXIT_PROMPT_VALUES,
  showAndroidExitPrompt,
  androidExitPromptNames,
  requestAndroidAppExit,
  handleAndroidExitPromptAnswer,
  handleAndroidBack,
  shouldInterceptAndroidBack,
  getAndroidBackPreview,
} = useAndroidBack({
  store,
  t,
  navigation,
  presentedTabId,
  isSideNavOpen,
  closeSideNav,
  useWatchSideNavOverlay,
  isLocaleRightToLeft,
  isAnyPromptOpen,
  settingsWindowOpen,
  findbarVisible,
  mobileContextMenu,
  mobileContextMenuOpen,
  hasVisibleGamepadLayer,
  deactivateActiveRangeInput,
})

// Only the mobile apps call these, so other builds leave the integrations out.
const { enableCapacitorIntegrations, startDeferredCapacitorIntegrations } = isCapacitor
  ? useCapacitorIntegrations({
      store,
      t,
      dataReady,
      isAnyPromptOpen,
      navigation,
      getHiddenTabs: () => capacitorTabService.hiddenTabs,
      pageSwipe,
      organizerSwipeActive,
      organizerPrewarming,
      handleYoutubeLink,
      handleExternalLink,
      openExternalMedia,
      handleSharedText,
      handleAndroidBack,
      getAndroidBackPreview,
      shouldInterceptAndroidBack,
    })
  : {}

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => store.getters.getCurrentInvidiousInstanceUrl)

/**
 * Transforms dragged in-app URLs into YouTube ones, so they they can be dragged into other applications.
 * Cancels the drag operation if the URL is FreeTube specific and cannot be transformed e.g. user playlist URLs
 * @param {DragEvent} event
 */
function handleDragStart(event) {
  if (!event.dataTransfer.types.includes('text/uri-list')) {
    return
  }

  const originalUrlString = event.dataTransfer.getData('text/uri-list')
  const originalUrl = new URL(originalUrlString)

  // Check if this is an in-app URL
  if (originalUrl.origin !== window.location.origin || originalUrl.pathname !== window.location.pathname) {
    return
  }

  const [path, query] = originalUrl.hash.slice(2).split('?')
  const pathParts = path.split('/')
  const params = new URLSearchParams(query)

  let transformed = false
  let transformedURL = new URL('https://www.youtube.com')

  switch (pathParts[0]) {
    case 'watch':
      transformedURL.pathname = '/watch'
      transformedURL.searchParams.set('v', pathParts[1])

      if (params.has('timestamp')) {
        transformedURL.searchParams.set('t', params.get('timestamp') + 's')
      }

      if (params.has('playlistId') && params.get('playlistType') !== 'user') {
        transformedURL.searchParams.set('list', params.get('playlistId'))
      }

      transformed = true
      break
    case 'playlist':
      if (params.get('playlistType') !== 'user') {
        transformedURL.pathname = '/playlist'
        transformedURL.searchParams.set('list', pathParts[1])

        transformed = true
      }
      break
    case 'channel':
      transformedURL.pathname = `/channel/${pathParts[1]}`

      if (pathParts[2]) {
        switch (pathParts[2]) {
          case 'community':
            transformedURL.pathname += '/posts'
            break
          case 'search':
            transformedURL.pathname += '/search'
            if (params.has('searchQueryText')) {
              transformedURL.searchParams.set('query', params.get('searchQueryText'))
            }
            break
          case 'videos':
          case 'shorts':
          case 'releases':
          case 'podcasts':
          case 'courses':
          case 'shows':
          case 'playlists':
          case 'about':
            transformedURL.pathname += `/${pathParts[2]}`
            break
        }
      }

      transformed = true
      break
    case 'search':
      transformedURL.pathname = '/results'
      transformedURL.searchParams.set('search_query', decodeURIComponent(pathParts[1]))
      transformed = true
      break
    case 'hashtag':
    case 'post':
      transformedURL.pathname = `/${pathParts[0]}/${pathParts[1]}`
      transformed = true
      break
    case 'subscriptions':
    case 'history':
      transformedURL.pathname = `/feed/${pathParts[0]}`
      transformed = true
      break
    case 'userplaylists':
      transformedURL.pathname = '/feed/playlists'
      transformed = true
      break
    case 'popular':
      transformedURL = new URL(`${currentInvidiousInstanceUrl.value}/feed/popular`)
      transformed = true
      break
  }

  if (transformed) {
    const transformedURLString = transformedURL.toString()

    event.dataTransfer.setData('text/uri-list', transformedURLString)

    const plainText = event.dataTransfer.getData('text/plain')
    if (plainText.length > 0) {
      event.dataTransfer.setData('text/plain', plainText.replaceAll(originalUrlString, transformedURLString))
    }

    const html = event.dataTransfer.getData('text/html')
    if (html.length > 0) {
      const originalUrlStringEncoded = originalUrlString.replaceAll('&', '&amp;')
      const transformedURLStringEncoded = transformedURLString.replaceAll('&', '&amp;')

      event.dataTransfer.setData('text/html', html.replaceAll(originalUrlStringEncoded, transformedURLStringEncoded))
    }
  } else {
    // Cancel the drag operation for FreeTube specific URLs that cannot be transformed such as user playlist URLs
    event.preventDefault()
    event.stopPropagation()
  }
}
</script>

<style src="./themes.css" />
<style src="./tvLayout.css" />
<style scoped src="./App.css" />
