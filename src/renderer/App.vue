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
      capacitorTabs: isCapacitor,
      capacitorPhoneLayout: isCapacitor && !capacitorTabletLayout && !tvLayout,
      capacitorTabletLayout: capacitorTabletLayout && !tvLayout,
      tvLayout,
      verticalTabs: useVerticalTabBar && !tvLayout,
      verticalTabsLeft: tabBarPosition === 'left' && !tvLayout,
      verticalTabsRight: tabBarPosition === 'right' && !tvLayout,
      bottomTabs: isElectron && tabBarPosition === 'bottom' && !tvLayout,
      topTabs: ((isElectron && tabBarPosition === 'top') || showTabletTabStrip) && !tvLayout,
      customTitleBar: hasCustomTitleBar,
      watchSideNavOverlay: useWatchSideNavOverlay,
      watchSideNavTransitionDisabled
    }, `tabBar-${tabBarPosition}`]"
    :style="appStyle"
  >
    <TabBar
      v-if="isElectron && !tvLayout"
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
      <FtFlexBox>
        <FtButton
          v-if="packageManagerUpdate"
          :label="t('Copy')"
          :icon="['fas', 'copy']"
          @click="copyPackageManagerUpdateCommand"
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
      :extra-labels="[t('Channels.Unsubscribe Prompt', { channelName: channelUnsubscribeConfirmation.channelName })]"
      :option-names="[t('Yes'), t('No')]"
      :option-values="['yes', 'no']"
      :option-icons="[['fas', 'check'], ['fas', 'xmark']]"
      @click="answerChannelUnsubscribeConfirmation"
    />
    <WatchVideoDownloadPrompt
      v-if="videoLinkDownloadPrompt && supportsYtDlp && store.getters.getEnableDownloads"
      :video-id="videoLinkDownloadPrompt.videoId"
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
    <Teleport :to="mobileContextMenuTarget">
      <FtBottomSheet
        ref="mobileContextSheetRef"
        :open="!!(mobileContextLink || mobileContextActions)"
        layer-class="mobileLinkActionsBackdrop"
        class="mobileLinkActions"
        :class="{ fullscreenDockTheme: mobileContextDockTheme }"
        role="menu"
        :aria-label="mobileContextMenuTitle"
        :can-dismiss-on-back="canDismissMobileContextMenu"
        :submenu="mobileContextSubmenu"
        @dismiss="closeMobileLinkActions"
        @closed="releaseMobileContextSheet"
        @keydown="handleMobileContextKeydown"
        @keydown.space.stop
      >
        <div class="mobileLinkActionsHeader">
          <button
            v-if="mobileContextMenuStack.length > 1"
            type="button"
            class="mobileLinkActionsBack"
            @click="backMobileContextMenu"
          >
            <FtIcon
              :icon="['fas', 'arrow-left']"
              aria-hidden="true"
            />
            {{ t('Back') }}
          </button>
          <strong
            v-if="mobileContextMenuStack.length === 1"
            dir="auto"
          >{{ mobileContextMenuTitle }}</strong>
        </div>
        <div
          ref="mobileLinkActionsScrollRef"
          v-overlay-scrollbars
          class="mobileLinkActionsScroll"
        >
          <div
            ref="mobileLinkActionsContentRef"
            class="mobileLinkActionsContent"
          >
            <div
              v-if="mobileContextQuickActionGroups.length"
              class="mobileLinkQuickActionGroups"
            >
              <div
                v-for="group in mobileContextQuickActionGroups"
                :key="group.className"
                class="mobileLinkQuickActions"
                :class="group.className"
              >
                <div
                  v-for="(row, rowIndex) in group.rows"
                  :key="rowIndex"
                  class="mobileLinkQuickActionRow"
                >
                  <button
                    v-for="action in row"
                    :key="action.label"
                    type="button"
                    :role="action.pressed === undefined ? 'menuitem' : 'menuitemcheckbox'"
                    :aria-label="quickActionAccessibleName(action)"
                    :aria-checked="action.pressed"
                    :disabled="action.enabled === false"
                    @click="runMobileContextAction(action)"
                  >
                    <FtIcon
                      class="mobileLinkQuickActionIcon"
                      :icon="action.icon"
                      aria-hidden="true"
                    />
                    <span class="mobileLinkQuickActionLabel">{{ action.shortLabel ?? action.label }}</span>
                  </button>
                </div>
              </div>
            </div>
            <template
              v-for="(action, index) in mobileContextMenuRows"
              :key="`${index}:${action.label}`"
            >
              <div
                v-if="action.type === 'separator'"
                class="mobileLinkActionsSeparator"
                role="separator"
              />
              <button
                v-else
                type="button"
                :role="action.checked === undefined ? 'menuitem' : action.type === 'radio' ? 'menuitemradio' : 'menuitemcheckbox'"
                :aria-checked="action.checked"
                :aria-label="action.detail ? `${action.label} ${action.detail}` : action.label"
                :data-label="action.label"
                :disabled="action.enabled === false"
                :aria-haspopup="action.submenu ? 'menu' : undefined"
                @click="runMobileContextAction(action)"
              >
                <FtRetryImage
                  v-if="typeof action.icon === 'string'"
                  :src="action.icon"
                  :fallback-icon="action.fallbackIcon ?? ['fas', 'circle']"
                  class="mobileLinkActionImage"
                  :class="{ roundImageIcon: action.roundIcon }"
                  alt=""
                  referrerpolicy="no-referrer"
                />
                <FtIcon
                  v-else-if="action.icon"
                  :icon="action.icon"
                  aria-hidden="true"
                />
                <span
                  v-else
                  aria-hidden="true"
                />
                <span>
                  {{ action.label }}
                  <span
                    v-if="action.detail"
                    class="mobileLinkActionDetail"
                  >{{ action.detail }}</span>
                </span>
                <span
                  v-if="action.submenu"
                  class="mobileLinkSubmenuArrow"
                  aria-hidden="true"
                />
                <!-- For rows whose icon does not already turn into the check mark, such as images. -->
                <FtIcon
                  v-else-if="action.checked && action.icon?.[1] !== 'check'"
                  class="mobileLinkActionCheck"
                  :icon="['fas', 'check']"
                  aria-hidden="true"
                />
              </button>
            </template>
            <button
              v-if="mobileContextLink"
              type="button"
              role="menuitem"
              @click="openMobileContextLink(false)"
            >
              <FtIcon :icon="['fas', 'link']" />
              {{ t('Share.Open Link') }}
            </button>
            <button
              v-if="mobileContextLinkCanOpenInTab"
              type="button"
              role="menuitem"
              @click="openMobileContextLink(true)"
            >
              <FtIcon :icon="['fas', 'arrow-up-right-from-square']" />
              {{ t('Context Menu.Open in a New Tab') }}
            </button>
            <button
              v-if="mobileContextLinkCopyUrl"
              type="button"
              role="menuitem"
              @click="copyMobileContextLink"
            >
              <FtIcon :icon="['fas', 'copy']" />
              {{ t('Share.Copy Link') }}
            </button>
            <button
              v-if="mobileContextLinkCopyUrl"
              type="button"
              role="menuitem"
              @click="shareMobileContextLink"
            >
              <FtIcon
                :icon="['fas', 'share-nodes']"
                aria-hidden="true"
              />
              {{ t('Share.Share Link') }}
            </button>
          </div>
        </div>
      </FtBottomSheet>
    </Teleport>
    <FtToast v-if="toastMounted" />
    <FtProgressBar
      v-if="showProgressBar"
      :progress="getDisplayedProgressBarPercentage"
    />
    <div
      v-if="findbarVisible"
      class="findbar"
      role="search"
      @keydown.stop="handleFindbarNavigationShortcut"
    >
      <FtIcon
        :icon="['fas', 'magnifying-glass']"
        class="findbarIcon"
        aria-hidden="true"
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
          aria-hidden="true"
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
          aria-hidden="true"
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
          aria-hidden="true"
        />
      </button>
    </div>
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
        @pointermove="activateTabSwitcherPointer"
        @pointerleave="clearTabSwitcherSelection"
      >
        <button
          v-for="(tab, index) in tabSwitcherTabs"
          :id="`tab-switcher-option-${tab.id}`"
          :key="tab.id"
          type="button"
          class="tabSwitcherItem"
          :class="{ selected: index === tabSwitcherSelectedIndex }"
          :style="getTabSwitcherItemStyle(tab)"
          role="option"
          :aria-selected="index === tabSwitcherSelectedIndex"
          @pointermove="setTabSwitcherSelectedIndex(index)"
          @focus="setTabSwitcherSelectedIndex(index)"
          @click="commitTabSwitcherSelection(index)"
        >
          <span
            v-if="showTabPreviews"
            class="tabSwitcherPreview"
          >
            <FtRetryImage
              v-if="getUsableTabSwitcherPreviewUrl(tab)"
              :src="tabSwitcherPreviewUrls[tab.id]"
              :alt="`${tab.title} preview`"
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
              :alt="`${tab.title} preview`"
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
            <FtRetryImage
              v-if="showTabIcons && getUsableTabSwitcherAvatarUrl(tab)"
              :fallback-icon="getTabPageIcon(tab) || ['fas', 'display']"
              :src="getUsableTabSwitcherAvatarUrl(tab)"
              class="tabSwitcherTitleAvatar"
              alt=""
              loading="lazy"
              decoding="async"
              draggable="false"
              @error="handleTabSwitcherAvatarError(tab)"
            />
            <FtIcon
              v-else-if="showTabIcons && getTabPageIcon(tab)"
              :icon="getTabPageIcon(tab)"
              class="tabSwitcherTitleIcon"
              aria-hidden="true"
            />
            <span class="tabSwitcherTitleText">
              {{ tab.title }}
            </span>
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { OPEN_MOBILE_CONTEXT_MENU_EVENT } from './helpers/buttonMenu'
import { installIosContextMenu } from './helpers/iosContextMenu'
import { getFullscreenLayer, isInFullscreenDock, onFullscreenLayerChange } from './helpers/fullscreenLayer'
import '@fontsource-variable/geist'
import '@fontsource-variable/google-sans'
import '@fontsource-variable/figtree'
import '@fontsource-variable/source-sans-3'
import '@fontsource-variable/ibm-plex-sans'
import '@fontsource-variable/inter'
import '@fontsource-variable/manrope'
import '@fontsource-variable/plus-jakarta-sans'
import FtRetryImage from './components/FtRetryImage.vue'
import { managedToolErrorMessage } from './helpers/managedToolErrors'
import { supportsYtDlp } from './helpers/ytDlpCapabilities'
import { isOutdatedYtDlpVersion, minimumRecommendedYtDlpVersion } from '../ytDlpVersion'
import { hasConfiguredRestrictedPlaybackAuthentication } from './helpers/restricted-playback'
import { isAppHidden, setAndroidAppActive, setAndroidAppVisible } from './helpers/appVisibility.js'
import { initializeShimmerVisibility } from './helpers/shimmerVisibility.js'
import { createAppShortcuts, getAppShortcutPath } from './helpers/appShortcuts'
import { getHomeWidgetPage } from './helpers/homeWidgetData'
import { syncHomeWidgets } from './helpers/homeWidgets'
import { AppShortcuts } from '@capawesome/capacitor-app-shortcuts'
import { playbackScreenWake } from './helpers/playbackScreenWake'
import { FtIcon } from '@opentubex/icons'
import { App as CapacitorApp } from '@capacitor/app'
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'
import { Browser } from '@capacitor/browser'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from './helpers/overlayScrollbars'
import { computed, defineAsyncComponent, effectScope, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, toRaw, unref, useId, useTemplateRef, watch } from 'vue'
import { useScrollClamp } from './composables/useScrollClamp'
import { usePhoneLayout } from './composables/usePhoneLayout'
import { useTitleBarOverlay } from './composables/useTitleBarOverlay'
import { useI18n } from 'vue-i18n'
import i18n, { tmWithFallback } from './i18n/index'
import { routerKey, useRoute, useRouter } from 'vue-router'

import FtFlexBox from './components/ft-flex-box/ft-flex-box.vue'
import TopNav from './components/TopNav/TopNav.vue'
import SideNav from './components/SideNav/SideNav.vue'
import { multipleTabsActionConfirmationKey } from './tabs/multipleTabsActionConfirmation'
import TabContent from './components/TabContent/TabContent.vue'
import { initializeAndroidIncomingShare } from './helpers/androidIncomingShare'
import { handleRestoredAndroidAppData } from './helpers/androidStorage'
import { shouldOpenExternalMediaUrl } from './helpers/externalMediaUrlChecks'
import { isExternalMediaHistoryId } from './helpers/externalMediaHistory'
import { openExternalMediaInExternalPlayer } from './helpers/externalMediaPlayer'
import FtButton from './components/FtButton/FtButton.vue'
import FtBottomSheet from './components/FtBottomSheet/FtBottomSheet.vue'
import { getConnectionState, initializeNetworkRecovery } from './helpers/networkRecovery'
import FtProgressBar from './components/FtProgressBar/FtProgressBar.vue'
import { lockBodyScroll, unlockBodyScroll } from './components/FtPrompt/scrollLock'
import { getLoadedIconData } from './icons/registerMappedIcons.js'
import { resolveIconifyId } from './icons/resolveIconifyId.js'

import store from './store/index'
import { isSyncServerOidcCallbackUrl } from './helpers/sync-server-oidc'
import { MATERIAL_SYSTEM_SEED, MATERIAL_THEME_VALUES, normalizeSystemAccentColor } from '../materialThemeConstants.js'
import { SIGNAL_THEME_VALUES } from '../signalTheme.js'
import { androidDynamicColors, desktopSystemAccentColor, ensureMaterialThemeLoaded, getAndroidDynamicColors, initializeAndroidDynamicColors, isMaterialThemeLoaded, onAndroidDynamicColorsChanged } from './helpers/dynamicColors'
import {
  exitAndroidApp,
  getAndroidTelevision,
  getAndroidHardwareKeyboardState,
  isAndroidLauncherReturnInProgress,
  setAndroidIncognitoKeyboard,
  setAndroidPictureInPictureDocumentState,
  setAndroidSystemBarsBackground,
  whileAndroidGamepadConnected
} from './helpers/androidUi'
import {
  applyThemeToDocument,
  getThemeBackground,
  getThemePrimaryColor,
  handleCustomThemeUpdated,
  loadCustomThemes,
} from './helpers/customTheme'
import { repairSystemThemeSettings } from './helpers/customThemeSync'

import packageDetails from '../../package.json'
import { MAIN_PROFILE_ID, MULTIPLE_TABS_CONFIRM_THRESHOLD, KeyboardShortcuts } from '../constants'
import { DBHistoryHandlers, DBProfileHandlers, DBSettingHandlers, getDataScope, setDataScope } from '../datastores/handlers/index'
import { holdSyncServerUntil } from './helpers/syncServerStartupHold'
import { updateAppIcon, updateTrayIcon } from './helpers/desktopIcons'
import { resolveBaseTheme, resolveSystemThemeSettings } from '../appearanceSettings'
import { calculateColorLuminance, resolveColor } from './helpers/colors'
import { LOCAL_SEARCH_EVENT } from './composables/useLocalSearch'
import { matchesKeyboardShortcut } from './helpers/keyboardShortcuts'
import { initializeAndroidBack } from './helpers/androidBack'
import {
  combineAndroidBackPreviews,
  getAndroidBackPage,
  getAndroidBackPlayer,
  getAndroidBackSheet,
  getAndroidBackView
} from './helpers/androidBackGesture'
import { createAndroidBackDialogPreview } from './helpers/androidBackDialog'
import { getSettingsWindowIconButton, getUtilityWindowCloseKeyframes, getUtilityWindowMorphHooks } from './helpers/utilityWindowMorph'
import { keyboardEventInitFromShortcut, OPEN_COMMAND_PALETTE_EVENT } from './helpers/commandPalette'
import {
  resolveExternalLinkAction,
  resolveMobileContextLinkCopyUrl,
} from './helpers/mobileLinkActions'
import { startProgressBarOperation } from './helpers/progressBar'
import { initializePlatformInfo, isLinuxWayland, supportsAutoPictureInPictureMinimize } from './helpers/platform'
import { cacheStartupAppearance, revealStartupSplash, whenStartupSplashHidden } from './helpers/startupSplash'
import { mirrorAppState, useRootClass } from './helpers/rootClasses'
import { applyAnimationSpeed } from './helpers/animationSpeed'
import { getFixedBackgroundContainment } from './helpers/fixedBackground'
import {
  shouldShowProgressStartToast,
  shouldUseProgressToast,
} from './helpers/progressPresentation'
import { fetchReleasePages, findUpdateReleases, formatReleaseChangelog, isOlderRelease, scheduleUpdateChecks } from './helpers/releaseUpdates'
import { copyToClipboard, isUnloadedBackgroundTabClick, openExternalLink, openInExternalPlayer, openInternalPath, shareLink, showToast, ToastEventBus } from './helpers/utils'
import { titleUnloadedTabsFromSavedData } from './helpers/unloadedTabTitles'
import { channelUnsubscribeConfirmation, videoLinkDownloadPrompt } from './helpers/contextMenuPrompts'
import { initializeCapacitorLiveReminderActions } from './helpers/liveReminders'
import {
  getSettingsNotificationTarget,
  recordNotification,
  removeOverNotifications,
  setUpdateNotificationHandler,
  showInAppNotification,
  supportsNotificationHistory
} from './helpers/notificationHistory'
import { getNotificationOpenUrl } from '../notificationHistory'
import {
  addAndroidMediaSessionActionListener,
  setAndroidMediaButtonsIgnored,
  shouldPauseAndroidPlaybackOnAppStateChange,
} from './helpers/androidMediaSession'
import { classifyRequestFailure } from './helpers/api/requestDiagnostics'
import { requestSubscriptionFeedRefresh } from './helpers/subscriptionFeedRefreshRequest'
import { getPlatformChannelRoute } from '../platforms/routes'
import { getLinkTabAvatar, getLinkTabTitle, trackClickedLinks } from './helpers/linkTabDetails'
import { startAndroidNotificationSuppressions } from './helpers/androidNotificationSuppressions'
import { translateWindowTitle } from './helpers/strings'
import { normalizeScrollbarThumbWidth } from './constants/scrollbar'
import { getAppFontFamily } from './helpers/appFont'
import { canMarkHistoryEntryAsWatched } from './helpers/history'
import { setupPhoneViewport } from './helpers/phoneViewport'
import { createCapacitorUiScale } from './helpers/capacitorUiScale'
import { usesCapacitorTabletLayout } from './helpers/capacitorLayout'
import { findSwipeTab, shouldFinishPageSwipe } from './helpers/capacitorPageSwipe'
import { getTabAccentColor } from './constants/tabColors'
import { getThumbnailListStyles } from './constants/thumbnailSize'
import { getUiDensityScale } from './constants/uiDensity'
import {
  getNextTabBarPosition,
  isVerticalTabBarPosition,
  normalizeTabBarPosition
} from './constants/tabBarPosition'
import {
  cacheCompletedTutorialAudience,
  getLastUsedVersion,
  getTutorialAudience,
  markTutorialCompleted,
  setLastUsedVersion,
  setTutorialAudience,
} from './helpers/tutorialState'
import { dismissAutoSyncNotice, shouldShowAutoSyncNotice, showAutoSyncNoticeOnce } from './helpers/sync-auto-sync-notice'
import { dismissNotice, showNoticeOnce } from './helpers/oneTimeNotice'
import { getTabNavigationService } from './tabs/TabNavigationService'
import { isPlayerRoutePath } from './tabs/playerDockDestination'
import { initializeCapacitorTabService } from './tabs/CapacitorTabService'
import { tabMediaCoordinator } from './tabs/TabMediaCoordinator'
import { tabRuntimeRegistry } from './tabs/TabRuntimeRegistry'
import { getTabAvatarUrl, getTabPageIcon, getTabPreviewFallbackUrl, getTabVideoThumbnailUrl, isPageCapture } from './tabs/tabPreview'
import { tabPreviewFilter } from './tabs/tabPreviewFilter'
import { preloadResolvedRoute, preloadUtilityRoutes, SettingsWindow } from './router/index'
import { installRoutePreloadIntent } from './helpers/routePreloadIntent'
import { installVideoPrefetchIntent } from './helpers/videoPrefetchIntent'
import { startPlayerScriptRefresh } from './helpers/api/playerScriptRefresh'
import { installFocusClearance } from './helpers/focusClearance'
import { getTabsKeptLoaded } from './tabs/TabResidency'
import { initializeCapacitorPullToRefresh } from './helpers/capacitorPullToRefresh'
import { initializeHapticFeedback, lightHaptic } from './helpers/mobileHaptics'
import { getWebViewHeapStatistics, startMemoryPressureMonitor } from './helpers/memoryPressure'
import { collapseSeparators } from './helpers/menuSeparators'
import { supportsYouTubeAccount } from './helpers/youtube-account-state'
import { holdPageGesture } from './helpers/pageGestures'
import WatchVideoDownloadPrompt from './components/WatchVideoDownloadPrompt/lazyWatchVideoDownloadPrompt'

const loadTabBar = () => import('./components/TabBar/TabBar.vue')
const TabBar = defineAsyncComponent(loadTabBar)
const TvNavRail = defineAsyncComponent(() => import('./components/TvNavRail/TvNavRail.vue'))
const WindowControls = defineAsyncComponent(() => import('./components/WindowControls/WindowControls.vue'))
const CapacitorTabletTabBar = defineAsyncComponent(() => import('./components/TabBar/CapacitorTabletTabBar.vue'))
const SharedYoutubeLinkPrompt = defineAsyncComponent(() => import('./components/SharedYoutubeLinkPrompt/SharedYoutubeLinkPrompt.vue'))
const FtAddToPlaylistDropdown = defineAsyncComponent(() => import('./components/FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'))
const FtPlaylistAddVideoPrompt = defineAsyncComponent(() => import('./components/FtPlaylistAddVideoPrompt/FtPlaylistAddVideoPrompt.vue'))
const FtCreatePlaylistPrompt = defineAsyncComponent(() => import('./components/FtCreatePlaylistPrompt/FtCreatePlaylistPrompt.vue'))
const FtSearchFilters = defineAsyncComponent(() => import('./components/FtSearchFilters/FtSearchFilters.vue'))
const FtTutorialOverlay = defineAsyncComponent(() => import('./components/FtTutorialOverlay/FtTutorialOverlay.vue'))
const FtCommandPalette = defineAsyncComponent(() => import('./components/FtCommandPalette/FtCommandPalette.vue'))
const TabOrganizer = defineAsyncComponent(() => import('./components/TabOrganizer/TabOrganizer.vue'))
const SaferHtmlContent = defineAsyncComponent(() => import('./components/SaferHtmlContent.vue'))
const DigitalWellbeing = defineAsyncComponent(() => import('./components/DigitalWellbeing/DigitalWellbeing.vue'))
const FtPrompt = defineAsyncComponent(() => import('./components/FtPrompt/FtPrompt.vue'))
const loadYtDlp = () => import('./helpers/ytDlp')
const loadPlatformPageLinks = () => import('./helpers/platformPageLinks')
let startupTabsReady = Promise.resolve()
const OPEN_TAB_ORGANIZER_EVENT = 'opentubex:open-tab-organizer'
const REFRESH_SUBSCRIPTIONS_EVENT = 'opentubex:refresh-subscriptions'

const route = useRoute()
const router = useRouter()
const availableRoutePaths = new Set(router.getRoutes().map(candidate => candidate.path))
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
const pageSwipeNeighborIds = computed(() => {
  if (!isCapacitor || activeTabId.value !== presentedTabId.value) return []
  return [-1, 1]
    .map(direction => findSwipeTab(store.getters.getTabs, presentedTabId.value, direction)?.id)
    .filter(Boolean)
})

const topNav = useTemplateRef('topNav')
const organizerSwipeActive = ref(false)
const organizerPrewarming = ref(false)
const pageSwipe = shallowRef(null)
// The pages slide out of the viewport sideways, which must not evict their rows.
let releasePageSwipeGesture = null
watch(() => pageSwipe.value !== null, swiping => {
  if (swiping) {
    releasePageSwipeGesture ??= holdPageGesture()
  } else {
    releasePageSwipeGesture?.()
    releasePageSwipeGesture = null
  }
}, { flush: 'sync' })
let pageSwipePointer = null
let pageSwipeClickPointerId = null
let pageSwipeClickTimeout = null
/**
 * The two tabs a page swipe moves. They follow the finger with a transform set
 * here, so a move neither renders them again nor lays them out.
 * @typedef {{ element: HTMLElement | null, animation: Animation | null, fields: { element: HTMLElement, name: string }[] }} PageSwipePart
 * @type {{ fromId: string, toId: string, from: PageSwipePart, to: PageSwipePart } | null}
 */
let pageSwipeDom = null

/** @param {string} tabId @returns {PageSwipePart} */
function createPageSwipePart(tabId) {
  const element = document.querySelector(`.tabContent[data-tab-id="${CSS.escape(tabId)}"]`)
  return { element: element instanceof HTMLElement ? element : null, animation: null, fields: [] }
}

/** @param {PageSwipePart} part */
function resetPageSwipePart(part) {
  part.animation?.cancel()
  part.animation = null
  part.element?.style.removeProperty('transform')
  for (const { element, name } of part.fields) element.style.removeProperty(name)
  part.fields = []
}

function clearPageSwipeDom() {
  if (!pageSwipeDom) return
  resetPageSwipePart(pageSwipeDom.from)
  resetPageSwipePart(pageSwipeDom.to)
  pageSwipeDom = null
}

function getPageSwipeTransform(offset) {
  return `translate3d(${offset}px, 0, 0)`
}

function applyPageSwipeTransform(fromId, toId, direction, offset, width) {
  if (!pageSwipeDom || pageSwipeDom.fromId !== fromId || pageSwipeDom.toId !== toId) {
    clearPageSwipeDom()
    const dom = { fromId, toId, from: createPageSwipePart(fromId), to: createPageSwipePart(toId) }
    pageSwipeDom = dom
    // The transform makes each tab contain the fixed card fields of themes
    // that paint them, see getFixedBackgroundContainment. Measure them once
    // the render for this swipe has positioned the incoming tab.
    nextTick(() => {
      if (pageSwipeDom !== dom) return
      for (const part of [dom.from, dom.to]) {
        if (!part.element) continue
        part.fields = getFixedBackgroundContainment(part.element)
        for (const { element, name, value } of part.fields) element.style.setProperty(name, value)
      }
    })
  }
  pageSwipeDom.from.element?.style.setProperty('transform', getPageSwipeTransform(offset))
  pageSwipeDom.to.element?.style.setProperty('transform', getPageSwipeTransform(offset + direction * width))
  return pageSwipeDom
}

function clearPageSwipeClick() {
  window.clearTimeout(pageSwipeClickTimeout)
  pageSwipeClickTimeout = null
  pageSwipeClickPointerId = null
}

function startPageSwipe(event) {
  if (event.isPrimary) clearPageSwipeClick()
  if (!isCapacitor || event.pointerType !== 'touch' || !event.isPrimary ||
      pageSwipe.value || organizerSwipeActive.value || isAnyPromptOpen.value ||
      activeTabId.value !== presentedTabId.value ||
      !event.target.closest('.topNavInner') ||
      event.target.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"], .dropdownLayer, .ft-input-component .options')) return

  const area = document.querySelector('.app > .routerView')?.getBoundingClientRect()
  if (!area?.width) return
  pageSwipePointer = {
    id: event.pointerId,
    fromId: presentedTabId.value,
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
    width: area.width,
    scrollTop: window.scrollY,
    // Where the tabs' container starts in the document, below the header.
    containerTop: area.top + window.scrollY,
    dragging: false,
    hadMoveFrame: false,
    canceled: false
  }
}

function movePageSwipe(event) {
  const pointer = pageSwipePointer
  if (!pointer || pointer.id !== event.pointerId || pointer.canceled) return

  const distance = event.clientX - pointer.x
  const verticalDistance = Math.abs(event.clientY - pointer.y)
  if (!pointer.dragging) {
    if (Math.max(Math.abs(distance), verticalDistance) < 10) return
    if (verticalDistance > Math.abs(distance) * 1.2) {
      const organizer = topNav.value?.organizerSwipe
      if (event.clientY <= pointer.y || !organizer?.begin()) {
        pageSwipePointer = null
        return
      }
      pointer.organizer = organizer
      organizerSwipeActive.value = true
    } else if (Math.abs(distance) < verticalDistance * 1.2) {
      return
    }
  }

  if (isAnyPromptOpen.value || activeTabId.value !== pointer.fromId || presentedTabId.value !== pointer.fromId) {
    // Keep tracking the release so cancellation cannot turn a drag into a click.
    pointer.canceled = true
    clearPageSwipeDom()
    pageSwipe.value = null
    if (pointer.organizer) {
      pointer.organizer.cancel()
      organizerSwipeActive.value = false
    }
    return
  }

  if (!pointer.dragging) {
    pointer.dragging = true
    pageSwipeClickPointerId = event.pointerId
    // A drag that starts with the release has nothing left to capture.
    if (event.type !== 'pointerup') event.currentTarget.setPointerCapture(event.pointerId)
  }
  event.preventDefault()

  if (pointer.organizer) {
    pointer.organizer.update(event.clientY - pointer.y)
    return
  }

  const direction = distance < 0 ? 1 : -1
  const target = findSwipeTab(store.getters.getTabs, pointer.fromId, direction)
  if (!target) {
    clearPageSwipeDom()
    if (pageSwipe.value !== null) pageSwipe.value = null
    return
  }
  const offset = Math.max(-pointer.width, Math.min(pointer.width, distance))
  const current = pageSwipe.value
  if (current?.fromId === pointer.fromId && current.toId === target.id && current.direction === direction) {
    // Update the transform imperatively on the DOM so dragging triggers no
    // Vue re-renders, style recalculations, layouts, or repaints.
    current.offset = offset
  } else {
    pageSwipe.value = {
      fromId: pointer.fromId,
      toId: target.id,
      direction,
      offset,
      width: pointer.width,
      scrollTop: pointer.scrollTop,
      containerTop: pointer.containerTop
    }
  }
  applyPageSwipeTransform(pointer.fromId, target.id, direction, offset, pointer.width)
  if (event.type !== 'pointerup') pointer.hadMoveFrame = true
}

function suppressPageSwipeClick(event) {
  if (event.detail === 0 || event.pointerId !== pageSwipeClickPointerId) return
  clearPageSwipeClick()
  event.preventDefault()
  event.stopPropagation()
}

async function finishPageSwipe(event, canceled = false) {
  const pointer = pageSwipePointer
  if (!pointer || pointer.id !== event.pointerId) return
  const hadMoveFrame = pointer.hadMoveFrame
  // A busy page can merge its last moves, even the first one past the drag
  // threshold, into the release, so a drag ends where the finger lifted, not
  // at the last move the page handled.
  if (!canceled) movePageSwipe(event)
  pageSwipePointer = null
  // Keep suppression for the click dispatched with pointerup, then expire it
  // even when capture release or cancellation produces no click.
  if (pointer.dragging) pageSwipeClickTimeout = window.setTimeout(clearPageSwipeClick, 0)
  if (pointer.organizer) {
    try {
      await pointer.organizer.finish(event.timeStamp - pointer.time, canceled || pointer.canceled || isAnyPromptOpen.value || activeTabId.value !== pointer.fromId || presentedTabId.value !== pointer.fromId)
    } finally {
      organizerSwipeActive.value = false
    }
    return
  }
  const swipe = pageSwipe.value
  if (!swipe) return

  const commit = !canceled && !isAnyPromptOpen.value && shouldFinishPageSwipe(swipe.offset, swipe.width, event.timeStamp - pointer.time) &&
    findSwipeTab(store.getters.getTabs, swipe.fromId, swipe.direction)?.id === swipe.toId
  const targetOffset = commit ? -swipe.direction * swipe.width : 0
  const reducedMotion = document.documentElement.dataset.reducedMotion === 'reduce'
  if (!reducedMotion && !hadMoveFrame) {
    // All moves merged into the release: let the incoming tab render once first.
    await nextTick()
    await new Promise(resolve => requestAnimationFrame(resolve))
    if (pageSwipe.value !== swipe) return
  }
  const settledSwipe = { ...swipe, offset: targetOffset }
  pageSwipe.value = settledSwipe
  await nextTick()
  if (pageSwipe.value !== settledSwipe) return
  if (reducedMotion) {
    applyPageSwipeTransform(swipe.fromId, swipe.toId, swipe.direction, targetOffset, swipe.width)
  } else {
    const dom = applyPageSwipeTransform(swipe.fromId, swipe.toId, swipe.direction, swipe.offset, swipe.width)
    const timing = { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' }
    const edge = swipe.direction * swipe.width
    const finished = [[dom.from, 0], [dom.to, edge]].map(([part, start]) => {
      if (!part.element) return null
      part.animation = applyAnimationSpeed(part.element.animate([
        { transform: getPageSwipeTransform(swipe.offset + start) },
        { transform: getPageSwipeTransform(targetOffset + start) }
      ], timing))
      return part.animation.finished.catch(() => {})
    })
    let timeoutId
    await Promise.race([
      Promise.all(finished),
      // Covers the slowest 25% animation-speed setting if the page is hidden.
      new Promise(resolve => { timeoutId = window.setTimeout(resolve, 1000) })
    ])
    window.clearTimeout(timeoutId)
  }
  if (pageSwipe.value !== settledSwipe) return
  try {
    if (commit && !isAnyPromptOpen.value && activeTabId.value === swipe.fromId && presentedTabId.value === swipe.fromId &&
        findSwipeTab(store.getters.getTabs, swipe.fromId, swipe.direction)?.id === swipe.toId) {
      // The incoming tab ended where it is laid out. Presenting it moves it and
      // restores its scroll position, which its transform and the card field
      // insets measured for it would no longer match.
      if (pageSwipeDom) resetPageSwipePart(pageSwipeDom.to)
      await capacitorTabService.activateTab(swipe.toId)
    }
  } finally {
    clearPageSwipeDom()
    pageSwipe.value = null
  }
}

/** Lets the phone tab organizer draw once before its first opening, see its prewarm(). */
async function prewarmTabOrganizer() {
  const organizer = topNav.value?.organizerSwipe
  if (!organizer || document.visibilityState !== 'visible' || pageSwipePointer || pageSwipe.value ||
    organizerSwipeActive.value || isAnyPromptOpen.value || activeTabId.value !== presentedTabId.value) return
  organizerPrewarming.value = true
  try {
    await organizer.prewarm()
  } finally {
    organizerPrewarming.value = false
  }
}

function cancelPageSwipe(event) {
  if (event) {
    finishPageSwipe(event, true)
    return
  }
  clearPageSwipeClick()
  clearPageSwipeDom()
  topNav.value?.organizerSwipe?.cancel()
  organizerSwipeActive.value = false
  pageSwipePointer = null
  pageSwipe.value = null
}

/** @type {import('vue').ComputedRef<boolean>} */
const isSideNavOpen = computed(() => store.getters.getIsSideNavOpen)

/** @type {import('vue').ComputedRef<boolean>} */
const hideLabelsSideBar = computed(() => store.getters.getHideLabelsSideBar)
const compactNavigationLabels = computed(() => store.getters.getNavigationBarLabels === 'none')

const tabBarPosition = computed(() => isElectron
  ? normalizeTabBarPosition(store.getters.getTabBarPosition)
  : 'top')
const useVerticalTabBar = computed(() => isElectron && isVerticalTabBarPosition(tabBarPosition.value))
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
const sharedYoutubeLink = ref(null)
let sharedYoutubeLinkId = 0

/** @type {import('vue').ComputedRef<boolean>} */
const showSearchFilters = computed(() => store.getters.getShowSearchFilters)

/** @type {import('vue').ComputedRef<boolean>} */
const isKeyboardShortcutPromptShown = computed(() => store.getters.getIsKeyboardShortcutPromptShown)
const settingsWindowOpen = computed(() => store.getters.getSettingsWindowOpen)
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
const findbarVisible = ref(false)
const findbarQuery = ref('')
const findbarMatchIndex = ref(0)
const findbarMatchCount = ref(0)
const findbarInputRef = useTemplateRef('findbarInputRef')
const tabSwitcherVisible = ref(false)
const tabSwitcherSelectedIndex = ref(-1)
const tabSwitcherPreviewUrls = ref({})
const tabSwitcherPreviewPending = ref({})
const tabSwitcherFailedAvatarUrls = ref({})
const tabSwitcherFailedPreviewUrls = ref({})
const tabSwitcherPointerActive = ref(false)
const tabSwitcherRef = useTemplateRef('tabSwitcherRef')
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

const commandPaletteOpen = ref(false)
const createCommandPaletteRegistryRef = shallowRef(null)
const hardwareKeyboardAttached = ref(!isCapacitor)
provide('hardwareKeyboardAttached', hardwareKeyboardAttached)
const mobileContextLink = ref(null)
const mobileContextLinkPlatformChannel = shallowRef(null)
const mobileContextActions = shallowRef(null)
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
const mobileContextMenuPath = ref([])
const mobileContextMenuStack = computed(() => {
  const stack = [{ label: mobileContextLinkLabel.value, items: unref(mobileContextActions.value?.actions) ?? [] }]
  for (const label of mobileContextMenuPath.value) {
    const action = stack.at(-1).items.find(item => item.label === label)
    if (!action?.submenu) break
    stack.push({ label: action.label, items: action.submenu })
  }
  return stack
})
const mobileContextMenuItems = computed(() => mobileContextMenuStack.value.at(-1).items)
const mobileContextQuickActions = computed(() => mobileContextMenuItems.value.filter(action => action.quickAction))
const mobileContextThumbnailActions = computed(() => mobileContextMenuStack.value.length === 1
  ? unref(mobileContextActions.value?.thumbnailActions) ?? []
  : [])
// The accessible name keeps the full action and must contain the visible label so voice control can target it.
function quickActionAccessibleName(action) {
  return !action.shortLabel || action.label.toLocaleLowerCase().includes(action.shortLabel.toLocaleLowerCase())
    ? action.label
    : `${action.shortLabel}, ${action.label}`
}
const MOBILE_QUICK_ACTION_COLUMNS = 4
function balanceQuickActionRows(actions) {
  const columns = Math.ceil(actions.length / Math.ceil(actions.length / MOBILE_QUICK_ACTION_COLUMNS))
  return Array.from({ length: Math.ceil(actions.length / columns) }, (_, row) => actions.slice(row * columns, (row + 1) * columns))
}
const mobileContextQuickActionGroups = computed(() => [
  { className: 'mobileLinkShortcutRow', actions: mobileContextQuickActions.value },
  { className: 'mobileThumbnailActionRow', actions: mobileContextThumbnailActions.value }
].filter(group => group.actions.length).map(group => ({ className: group.className, rows: balanceQuickActionRows(group.actions) })))
const mobileContextMenuRows = computed(() => {
  const rows = mobileContextMenuItems.value.filter(action => !action.quickAction)
  return collapseSeparators(rows)
})
const mobileContextMenuTitle = computed(() => mobileContextMenuStack.value.at(-1).label)
// The button that opened the sheet gets focus back when it closes.
let mobileContextTrigger = null
// Sheets opened from a fullscreen dock take its dark glass, see themes.css.
const mobileContextDockTheme = ref(false)
let mobileContextReturnFocus = null
/**
 * Menu buttons bind `aria-expanded` to their own popover, which the sheet
 * replaces, so report the sheet's state on them while it is open.
 * @param {HTMLElement | null} trigger
 * @param {boolean} expanded
 */
function setMobileContextTriggerExpanded(trigger, expanded) {
  if (trigger?.matches('[aria-expanded], [aria-haspopup]')) trigger.setAttribute('aria-expanded', String(expanded))
}
/** Counts link menu requests, so one that loaded after another menu opened is dropped */
let mobileLinkContextRequest = 0
async function openMobileContextActions(menu) {
  // A link menu still loading would replace this one.
  mobileLinkContextRequest++
  if (!mobileContextActions.value) {
    mobileContextDockTheme.value = isInFullscreenDock(menu.source ?? menu.trigger ?? document.activeElement)
    mobileContextTrigger = menu.trigger ?? null
    setMobileContextTriggerExpanded(mobileContextTrigger, true)
    rememberMobileContextFocus()
  }
  mobileContextMenuPath.value = []
  mobileContextLink.value = null
  mobileContextLinkPlatformChannel.value = null
  mobileContextActions.value = menu
  await nextTick()
  focusMobileLinkActions()
}
provide('openMobileContextActions', openMobileContextActions)

/**
 * A menu opened from a control's context menu, such as by a keyboard or a TV
 * remote, returns the focus to that control when it closes.
 */
function rememberMobileContextFocus() {
  const focused = document.activeElement
  if (mobileContextTrigger === null && focused instanceof HTMLElement && focused !== document.body &&
    !mobileLinkActionsRef.value?.contains(focused)) {
    mobileContextReturnFocus = focused
  }
}

/** A TV remote starts on the first action, as it has no other way to point at one. */
function focusMobileLinkActions() {
  const sheet = mobileLinkActionsRef.value
  const target = (television.value && sheet?.querySelector('button:enabled:not(.bottomSheetHandle)')) || sheet
  target?.focus({ preventScroll: true })
}
/** @param {CustomEvent} event */
function handleOpenMobileContextMenu(event) {
  openMobileContextActions(event.detail)
}
const mobileLinkActionsPromptId = useId()
const mobileContextSheetRef = useTemplateRef('mobileContextSheetRef')
const mobileLinkActionsRef = computed(() => mobileContextSheetRef.value?.sheet ?? null)
const canDismissMobileContextMenu = () => mobileContextMenuStack.value.length === 1
const mobileContextSubmenu = { getElement: () => mobileLinkActionsScrollRef.value, back: backMobileContextMenu }
const mobileLinkActionsScrollRef = useTemplateRef('mobileLinkActionsScrollRef')
const mobileLinkActionsContentRef = useTemplateRef('mobileLinkActionsContentRef')
watch(mobileLinkActionsContentRef, (content, _, onCleanup) => {
  if (!content) return
  const scroller = mobileLinkActionsScrollRef.value
  const observer = new ResizeObserver(() => clampOverlayScrollTop(scroller, content))
  observer.observe(content)
  observer.observe(scroller)
  onCleanup(() => observer.disconnect())
})
watch([mobileContextLink, mobileContextActions, mobileContextMenuPath], async () => {
  await nextTick()
  if (mobileLinkActionsScrollRef.value) restoreOverlayScrollTop(mobileLinkActionsScrollRef.value, 0)
})
let mobileLinkActionsLocked = false
const mobileContextLinkLabel = computed(() => {
  if (mobileContextActions.value) return mobileContextActions.value.title
  const link = mobileContextLink.value
  if (!link) return ''

  const itemTitle = link.closest('.ft-list-item')?.querySelector('.h3Title, .playlistTitle')?.textContent
  return link.dataset.tabTitle?.trim() ||
    link.getAttribute('aria-label')?.trim() ||
    link.textContent?.trim() ||
    itemTitle?.trim() ||
    link.href
})
watch(() => mobileContextMenuStack.value.length, (depth) => {
  if (mobileContextMenuPath.value.length >= depth) {
    mobileContextMenuPath.value = mobileContextMenuPath.value.slice(0, depth - 1)
  }
})
const mobileContextLinkCanOpenInTab = computed(() => {
  if (!store.getters.getTabsEnabled) return false
  const href = mobileContextLink.value?.href ?? ''
  return href.startsWith(`${window.location.href.split('#')[0]}#`) ||
    /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//.test(href) ||
    mobileContextLinkPlatformChannel.value !== null
})
const mobileContextLinkCopyUrl = computed(() => {
  const href = mobileContextLink.value?.href
  return href
    ? resolveMobileContextLinkCopyUrl(href, window.location.href.split('#')[0])
    : null
})
/**
 * A hold opens the sheet under the finger, and the platform's own hold then
 * selects text there: an action label, or text of the inert page behind it.
 * @param {Event} event
 */
function preventMobileContextSelection(event) {
  event.preventDefault()
}
watch(() => mobileContextLink.value !== null || mobileContextActions.value !== null, (isOpen) => {
  if (isOpen && !mobileLinkActionsLocked) {
    lockBodyScroll()
    store.commit('addOpenPrompt', mobileLinkActionsPromptId)
    document.addEventListener('selectstart', preventMobileContextSelection, true)
    mobileLinkActionsLocked = true
  }
})
function releaseMobileContextSheet() {
  if (mobileContextLink.value || mobileContextActions.value || !mobileLinkActionsLocked) return
  store.commit('removeOpenPrompt', mobileLinkActionsPromptId)
  unlockBodyScroll()
  document.removeEventListener('selectstart', preventMobileContextSelection, true)
  mobileLinkActionsLocked = false
  const trigger = mobileContextReturnFocus
  mobileContextReturnFocus = null
  // The app stays inert until the prompt is removed. Skip it when an action already moved focus, like into a dialog.
  nextTick(() => {
    if (trigger instanceof HTMLElement && trigger.isConnected && (!document.activeElement || document.activeElement === document.body)) {
      trigger.focus({ preventScroll: true })
    }
  })
}
const tabOrganizerOpen = ref(false)
const showAndroidExitPrompt = ref(false)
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
let removeCapacitorIntegrationListeners = null
let removeAndroidIncomingShare = null
let removeShareActions = null
let capacitorPullToRefreshSetup = null
let removeCapacitorTabPreviews = null
let removeCapacitorTabAvatars = null
let removeYtDlpBinaryUpdatedListener = null
let removeIpBlockRecoveryScriptFinishedListener = null
let removeAndroidYtDlpSettingsListener = null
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
            onNavigate: () => store.dispatch('showOutlines'),
            onPlayPause: handleGamepadPlayPause,
          })
        })
        .catch(error => console.error('Failed to initialize gamepad navigation', error))
      return () => {
        stopped = true
        cleanup?.()
      }
    }
    removeGamepadNavigation = process.env.IS_CAPACITOR && !process.env.IS_IOS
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
let tabSwitcherPreviewRequestId = 0
let tabSwitcherOpenTimer = null
let tabSwitcherScrollPending = false
const TAB_SWITCHER_HOLD_DELAY_MS = 150
let findbarMatches = []
const findbarStateByTabId = new Map()

const tabSwitcherTabs = computed(() => store.getters.getTabs)
const showTabIcons = computed(() => store.getters.getShowTabIcons)
const showTabPreviews = computed(() => store.getters.getShowTabPreviews)
const findbarStatus = computed(() => {
  if (findbarQuery.value.trim().length === 0) {
    return ''
  }

  if (findbarMatchCount.value === 0) {
    return t('No matches')
  }

  return `${findbarMatchIndex.value}/${findbarMatchCount.value}`
})
const tabSwitcherSelectedTabId = computed(() => {
  const tab = tabSwitcherTabs.value[tabSwitcherSelectedIndex.value]
  return tab ? `tab-switcher-option-${tab.id}` : undefined
})

// When each managed tool last downloaded or updated fine, kept across restarts.
const MANAGED_TOOL_UPDATES_KEY = 'managedToolUpdatedAt'

/**
 * Falls back to OpenTubeX-managed external software when the configured system
 * executables are unavailable. Selected managed executables are updated when
 * automatic updates are enabled or the user accepts an available update.
 * @param {('yt-dlp' | 'ffmpeg')[] | null} requestedUpdates
 */
async function initializeManagedExternalSoftware(requestedUpdates = null) {
  if (!supportsYtDlp) {
    return
  }
  const { ytDlp } = await loadYtDlp()
  if (ytDlp.isBundledIosRuntime) {
    return
  }

  const recovery = initializeNetworkRecovery()
  // Native tool downloads do not pass through the renderer fetch wrapper.
  // Wait before displaying download progress or checking for updates.
  await recovery.run('managed-tools', async () => {})

  const info = await ytDlp.ytDlpGetInfo()
  if (info === null) {
    return
  }

  /** @type {('yt-dlp' | 'ffmpeg' | 'ffprobe')[]} */
  const missingBinaries = []
  /** @type {('yt-dlp' | 'ffmpeg')[]} */
  const binariesToUpdate = []

  if (!info.ytDlp.available) {
    missingBinaries.push('yt-dlp')
  }
  if (!info.ffmpeg.available) {
    missingBinaries.push('ffmpeg')
  }
  if (!info.ffprobe.available) {
    missingBinaries.push('ffprobe')
  }

  const updateMode = store.getters.getExternalSoftwareUpdateMode
  const automaticUpdates = updateMode === 'automatic'
  let missingManagedBinaries = missingBinaries
  if (!automaticUpdates && missingBinaries.length > 0) {
    const managedInfo = await ytDlp.ytDlpGetInfo({ ytDlpSource: 'managed', ffmpegSource: 'managed' })
    if (managedInfo !== null) {
      missingManagedBinaries = missingBinaries.filter(binary => {
        if (binary === 'yt-dlp') {
          return !managedInfo.ytDlp.available
        }
        return binary === 'ffmpeg' ? !managedInfo.ffmpeg.available : !managedInfo.ffprobe.available
      })
    }
  }

  if (missingManagedBinaries.includes('yt-dlp') ||
    ((isCapacitor || store.getters.getYtDlpSource === 'managed') &&
      (automaticUpdates || requestedUpdates?.includes('yt-dlp')))) {
    binariesToUpdate.push('yt-dlp')
  }
  if (missingManagedBinaries.includes('ffmpeg') || missingManagedBinaries.includes('ffprobe') ||
    (!isCapacitor && store.getters.getYtDlpFfmpegSource === 'managed' &&
      (automaticUpdates || requestedUpdates?.includes('ffmpeg')))) {
    binariesToUpdate.push('ffmpeg')
  }

  // An update replaces an outdated managed yt-dlp below
  const outdatedYtDlpReported = info.ytDlp.available && !binariesToUpdate.includes('yt-dlp') &&
    notifyAboutOutdatedYtDlp(info.ytDlp.version, isCapacitor || info.ytDlp.source === 'managed')
  // The outdated warning already offers its update
  const notOffered = outdatedYtDlpReported ? ['yt-dlp'] : []

  const settingUpdates = []
  if (missingBinaries.includes('yt-dlp') && store.getters.getYtDlpSource !== 'managed') {
    settingUpdates.push(store.dispatch('updateYtDlpSource', 'managed'))
  }
  if ((missingBinaries.includes('ffmpeg') || missingBinaries.includes('ffprobe')) &&
    store.getters.getYtDlpFfmpegSource !== 'managed') {
    settingUpdates.push(store.dispatch('updateYtDlpFfmpegSource', 'managed'))
  }
  await Promise.all(settingUpdates)

  if (binariesToUpdate.length === 0) {
    if (updateMode === 'ask' && requestedUpdates === null) {
      await notifyAboutManagedExternalSoftwareUpdates(notOffered)
    }
    return
  }

  await recovery.run('managed-tools', async () => {})

  let downloadStarted = missingManagedBinaries.length > 0
  let toolProgressPercentage = 0
  let progressOperation = null

  function showToolProgress(message) {
    const progress = {
      icon: ['fas', 'download'],
      message,
      percentage: toolProgressPercentage,
    }
    if (progressOperation === null) {
      progressOperation = startProgressBarOperation(store, progress)
    } else {
      progressOperation.update(progress)
    }
  }

  if (downloadStarted) {
    const tools = binariesToUpdate.join(' and ')
    const message = t('Settings.Download Settings.Managed Tools Download Started Template', { tools })
    if (showProgressStartToast.value) {
      showToast({ message, icon: ['fas', 'download'] })
    }
    showToolProgress(message)
  }

  const progressByBinary = Object.fromEntries(
    binariesToUpdate.map(binary => [binary, 0])
  )
  const removeProgressListener = ytDlp.addYtDlpBinaryDownloadProgressListener(({ binary, percent, inProgress }) => {
    if (!binariesToUpdate.includes(binary) || !inProgress || percent === null) {
      return
    }

    if (!downloadStarted) {
      downloadStarted = true
      const tools = binariesToUpdate.join(' and ')
      const message = t('Settings.Download Settings.Managed Tools Update Started Template', { tools })
      if (showProgressStartToast.value) {
        showToast({ message, icon: ['fas', 'download'] })
      }
      showToolProgress(message)
    }

    progressByBinary[binary] = Math.max(progressByBinary[binary] ?? 0, percent)
    const percentages = Object.values(progressByBinary)
    const combinedPercentage = percentages.reduce((sum, value) => sum + value, 0) / percentages.length
    toolProgressPercentage = Math.max(toolProgressPercentage, combinedPercentage)
    progressOperation.update({ percentage: toolProgressPercentage })
  })

  try {
    const results = await Promise.all(binariesToUpdate.map(async binary => {
      try {
        const result = await recovery.run('managed-tools', async () => {
          const result = await ytDlp.ytDlpDownloadBinary(binary)
          if (result === null || 'error' in result) {
            throw Object.assign(new Error(result?.error ?? ''), { code: result?.errorCode })
          }
          return result
        }, {
          isNetworkError: async error => {
            const failure = classifyRequestFailure(error)
            return failure === 'network' || (failure === 'api' && !await recovery.checkConnection())
          },
        })
        return { binary, result }
      } catch (error) {
        return { binary, result: { error: String(error), errorCode: error?.code } }
      }
    }))
    const failures = results.filter(({ result }) => result === null || 'error' in result)
    let updatedAt = {}
    try { updatedAt = JSON.parse(localStorage.getItem(MANAGED_TOOL_UPDATES_KEY) ?? '{}') ?? {} } catch {}
    for (const { binary, result } of results) {
      if (result !== null && !('error' in result)) updatedAt[binary] = Date.now()
    }
    localStorage.setItem(MANAGED_TOOL_UPDATES_KEY, JSON.stringify(updatedAt))
    // An earlier failure is over once each of its tools updated fine since,
    // possibly in separate updates.
    removeOverNotifications(entry => entry.kind === 'tool-update-failed' && !!entry.query?.tools &&
      entry.query.tools.split(',').every(tool => (updatedAt[tool] ?? -Infinity) > entry.createdAt))
    const updatedBinaries = results
      .filter(({ result }) => result !== null && 'version' in result && result.updated)
      .map(({ binary }) => binary)

    if (failures.length === 0 && updatedBinaries.length > 0) {
      toolProgressPercentage = 100
      progressOperation?.update({ percentage: toolProgressPercentage })
      const updatedTools = updatedBinaries.join(' and ')
      showToast({
        message: missingManagedBinaries.length > 0
          ? t('Settings.Download Settings.Managed Tools Download Finished Template', { tools: updatedTools })
          : t('Settings.Download Settings.Managed Tools Update Finished Template', { tools: updatedTools }),
        icon: ['fas', 'check'],
      })
    } else {
      if (failures.length > 0) {
        const errors = failures.map(({ binary, result }) => `${binary}: ${managedToolErrorMessage(result, t)}`).join('; ')
        const message = t('Settings.Download Settings.Managed Tools Download Error Template', { errors })
        showToast({ message, icon: ['fas', 'circle-exclamation'] })
        const target = getSettingsNotificationTarget('external-software')
        recordNotification({
          kind: 'tool-update-failed',
          ...target,
          // Lets a later update remove the entry once these tools work again.
          query: { ...target.query, tools: failures.map(({ binary }) => binary).join(',') },
          title: t('Settings.External Software Settings.External Software Settings'),
          body: message
        })
      }
    }
  } finally {
    removeProgressListener()
    progressOperation?.finish()
  }

  if (updateMode === 'ask' && requestedUpdates === null) {
    await notifyAboutManagedExternalSoftwareUpdates([...missingManagedBinaries, ...notOffered])
  }
}

// The outdated yt-dlp version the user was last told about, with the minimum it
// missed and its source, so each one is reported once.
const OUTDATED_YT_DLP_NOTICE_KEY = 'outdatedYtDlpNotice'
/** @type {AbortController | null} closes the outdated warning once it no longer applies */
let outdatedYtDlpToast = null

/**
 * Asks to update a yt-dlp older than the one playback is verified with.
 * @param {string} version
 * @param {boolean} managed whether OpenTubeX can update it
 * @returns {boolean} whether the warning was shown
 */
function notifyAboutOutdatedYtDlp(version, managed) {
  const signedIn = hasConfiguredRestrictedPlaybackAuthentication(store.getters)
  if (!isOutdatedYtDlpVersion(version, signedIn)) {
    forgetOutdatedYtDlpNotice()
    return false
  }
  const minimum = minimumRecommendedYtDlpVersion(signedIn)
  // Configuring cookies later raises the minimum, which is reported again, and
  // switching the source changes the advice
  const notice = `${version} ${minimum} ${managed ? 'managed' : 'system'}`
  if (localStorage.getItem(OUTDATED_YT_DLP_NOTICE_KEY) === notice) {
    return false
  }
  localStorage.setItem(OUTDATED_YT_DLP_NOTICE_KEY, notice)
  outdatedYtDlpToast?.abort()
  outdatedYtDlpToast = new AbortController()

  const message = managed
    ? t('Settings.External Software Settings.Outdated Managed yt-dlp Template', { version, minimum })
    : t('Settings.External Software Settings.Outdated System yt-dlp Template', { version, minimum })
  const target = getSettingsNotificationTarget('external-software')
  showToast({
    message,
    time: Infinity,
    abortSignal: outdatedYtDlpToast.signal,
    icon: ['fas', 'triangle-exclamation'],
    buttons: [
      { label: t('Cancel') },
      managed
        ? {
            label: t('Settings.External Software Settings.Update yt-dlp'),
            icon: ['fas', 'download'],
            primary: true,
            action: () => {
              initializeManagedExternalSoftware(['yt-dlp'])
                .catch(error => console.error('Failed to update yt-dlp', error))
            }
          }
        : {
            // A system yt-dlp updates through its package manager, or the source can be switched
            label: t('Settings.Settings'),
            icon: ['fas', 'gear'],
            primary: true,
            action: () => {
              store.commit('setSettingsWindowSection', target.query.section)
              store.dispatch('showSettingsWindow')
            }
          }
    ]
  })
  // Replaces the entry about an earlier version or source
  removeOverNotifications(entry => entry.kind === 'tool-outdated').then(() => recordNotification({
    kind: 'tool-outdated',
    ...target,
    title: t('Settings.External Software Settings.External Software Settings'),
    body: message
  }))
  return true
}

function forgetOutdatedYtDlpNotice() {
  outdatedYtDlpToast?.abort()
  outdatedYtDlpToast = null
  if (localStorage.getItem(OUTDATED_YT_DLP_NOTICE_KEY) === null) return
  localStorage.removeItem(OUTDATED_YT_DLP_NOTICE_KEY)
  removeOverNotifications(entry => entry.kind === 'tool-outdated')
}

/**
 * Checks installed managed tools and offers an explicit update action.
 * @param {('yt-dlp' | 'ffmpeg' | 'ffprobe')[]} skippedBinaries installed this run, or offered by another prompt
 */
async function notifyAboutManagedExternalSoftwareUpdates(skippedBinaries) {
  const { ytDlp } = await import('./helpers/ytDlp')
  await initializeNetworkRecovery().run('managed-tools', async () => {})
  const candidates = []
  if ((isCapacitor || store.getters.getYtDlpSource === 'managed') && !skippedBinaries.includes('yt-dlp')) {
    candidates.push('yt-dlp')
  }
  if (!isCapacitor && store.getters.getYtDlpFfmpegSource === 'managed' &&
    !skippedBinaries.includes('ffmpeg') && !skippedBinaries.includes('ffprobe')) {
    candidates.push('ffmpeg')
  }

  const checks = await Promise.all(candidates.map(async binary => {
    const result = await ytDlp.ytDlpCheckBinaryUpdate(binary)
    if (result !== null && 'error' in result) {
      console.warn(`Checking for a managed ${binary} update failed`, result.error)
    }
    return result?.available === true ? binary : null
  }))
  const availableUpdates = checks.filter(binary => binary !== null)
  if (availableUpdates.length === 0) {
    return
  }

  showManagedExternalSoftwareUpdatePrompt(availableUpdates)
}

/**
 * @param {('yt-dlp' | 'ffmpeg')[]} availableUpdates
 */
function showManagedExternalSoftwareUpdatePrompt(availableUpdates) {
  const message = t('Settings.Download Settings.Managed Tools Update Available Template', {
    tools: availableUpdates.join(' and ')
  })
  showToast({
    // Android only updates yt-dlp, which app stores do not review.
    message: isCapacitor ? `${message} ${t('Settings.Download Settings.Managed Tools Update Source Notice')}` : message,
    time: Infinity,
    icon: ['fas', 'download'],
    buttons: [
      { label: t('Cancel') },
      {
        label: t('Settings.Download Settings.Update Managed Tools'),
        primary: true,
        action: () => {
          initializeManagedExternalSoftware(availableUpdates)
            .catch(error => console.error('Failed to update managed external software', error))
        }
      }
    ]
  })
}

const MANAGED_TOOLS_UPDATE_PREVIEW_EVENT = 'opentubex:preview-managed-tools-update'

/**
 * Allows the real actionable update prompt to be previewed from DevTools.
 * @param {Event} event
 */
function previewManagedExternalSoftwareUpdatePrompt(event) {
  const detail = event instanceof CustomEvent ? event.detail : null
  const availableUpdates = Array.isArray(detail)
    ? detail.filter(binary => binary === 'yt-dlp' || binary === 'ffmpeg')
    : []
  showManagedExternalSoftwareUpdatePrompt(availableUpdates.length > 0 ? [...new Set(availableUpdates)] : ['yt-dlp'])
}

async function initializeTutorial(hasExistingInstallation, lastUsedVersion, persistedAudience) {
  try {
    const audience = getTutorialAudience(persistedAudience)
    if (audience === 'completed') cacheCompletedTutorialAudience()
    if (audience === 'completed' || audience === 'existing') return false
    if (hasExistingInstallation === null) return false

    if (audience !== 'new') {
      if (hasExistingInstallation || lastUsedVersion !== null) return false
      await setTutorialAudience('new')
    }

    return true
  } catch (error) {
    console.error('Failed to initialize tutorial', error)
    return false
  }
}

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
      preloadResolvedRoute(router.resolve(path))
      if (process.env.SUPPORTS_LOCAL_API && path.startsWith('/watch/')) {
        import('./helpers/api/local')
          .then(({ warmLocalVisitorData }) => warmLocalVisitorData())
          .catch(() => {})
      }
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
    window.addEventListener(MANAGED_TOOLS_UPDATE_PREVIEW_EVENT, previewManagedExternalSoftwareUpdatePrompt)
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
    startupTabsReady = tabsReady
    // Register native listeners and read the launch URL right away so their
    // bridge round-trips overlap with settings and tabs initialization.
    capacitorIntegrationsReady = enableCapacitorIntegrations().then(cleanup => {
      removeCapacitorIntegrationListeners = cleanup
    })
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
          (store.getters.getActiveProfile?._id === MAIN_PROFILE_ID && store.getters.getActiveSubscriptionGroup === null)))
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
          // Seed historyCacheById for candidate new videos and the newest cached
          // feed videos via the videoId index (<2ms) so watched indicators and
          // New-feed filtering are accurate on frame 1 before full history loads.
          const seenVideos = store.getters.getSubscriptionSeenVideos?.byId
          const cache = toRaw(store.state.subscriptionCache.videoCache)
          const candidateIds = new Set()
          const recent = []
          for (const channel of Object.values(cache)) {
            const list = toRaw(channel?.videos)
            if (!Array.isArray(list)) continue
            for (let i = 0; i < list.length; i++) {
              const video = list[i]
              const id = video?.videoId
              if (!id) continue
              if (video.isNewInSubscriptionFeed === true && !seenVideos?.has(id)) {
                candidateIds.add(id)
              }
              if (i < 3 && typeof video.published === 'number') {
                recent.push([video.published, id])
              }
            }
          }
          if (recent.length > 0) {
            recent.sort((a, b) => b[0] - a[0])
            for (let i = 0; i < Math.min(40, recent.length); i++) candidateIds.add(recent[i][1])
          }
          if (candidateIds.size === 0) return true
          return store.dispatch('grabHistoryForVideoIds', [...candidateIds])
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

  if (themes !== null) {
    try {
      store.commit('setCustomThemes', themes)
      customThemesLoaded = true
      if (baseTheme.value === 'custom' && themes.length > 0) {
        await store.dispatch('repairShownSetting', { settingId: 'baseTheme', value: `custom:${themes[0].id}` })
      }
      await sanitizeAppearanceSettings(themes)
    } catch (error) {
      console.error('Failed to load custom theme:', error)
    }
  }
  removeCustomThemeListener = handleCustomThemeUpdated(async (themes) => {
    store.commit('setCustomThemes', themes)
    customThemesLoaded = true
    // A later update can commit newer themes while this one repairs settings.
    await repairSystemThemeSettings(store, store.getters.getCustomThemes)
    // Another window can have deleted a custom theme of the active profile's own settings.
    await sanitizeAppearanceSettings(store.getters.getCustomThemes, true)
    updateTheme()
  })
  appearanceSettingsReady = true
  const initialTheme = baseTheme.value === 'system'
    ? (systemUsesDarkTheme.value ? store.getters.getSystemDarkTheme : store.getters.getSystemLightTheme)
    : baseTheme.value
  const needsDynamicColors = isCapacitor && !process.env.IS_IOS && (
    initialTheme === 'dynamic' ||
    (MATERIAL_THEME_VALUES.includes(initialTheme) && store.getters.getMaterialSeedColor === MATERIAL_SYSTEM_SEED) ||
    (SIGNAL_THEME_VALUES.includes(initialTheme) && store.getters.getSignalAccentColor === MATERIAL_SYSTEM_SEED)
  )
  if (needsDynamicColors) {
    await initializeAndroidDynamicColors().catch(error => {
      console.error('Failed to load initial Android dynamic colors:', error)
    })
  }
  if (MATERIAL_THEME_VALUES.includes(initialTheme)) {
    await ensureMaterialThemeLoaded()
  }
  updateTheme({ cacheAppearance: false })
  if (store.getters.getTrayIconPreset !== 'theme') refreshTrayIcon()
  if (store.getters.getAppIconPreset !== 'theme') refreshAppIcon()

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

  // Syncs with other windows, the sync server, and accounts once the library is read.
  const startLibraryServices = () => {
    if (appUnmounted) return
    if (process.env.IS_ELECTRON) {
      store.dispatch('setupListenersToSyncWindows')
    }
    store.dispatch('initializeSyncServer').catch(error => {
      console.error('Initial sync server sync failed', error)
    })
    if (supportsYouTubeAccount) {
      import('./helpers/youtube-sync')
        .then(({ startYouTubeSync }) => { if (!appUnmounted) startYouTubeSync() })
        .catch(error => console.error('Failed to start YouTube sync', error))
    }
    if (supportsYtDlp) {
      import('./helpers/twitchFollowSync')
        .then(({ startTwitchFollowSync }) => { if (!appUnmounted) startTwitchFollowSync() })
        .catch(error => console.error('Failed to start Twitch sync', error))
    }
  }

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
      await searchHistoryReady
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
    whenStartupSplashHidden(async () => {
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
      initializeManagedExternalSoftware().catch(error => console.error('Failed to initialize managed external software', error))
      if (supportsYtDlp) {
        import('./helpers/ytDlp').then(({ initializeCapacitorYtDlp, ytDlp }) => {
          if (appUnmounted) return
          removeYtDlpBinaryUpdatedListener = ytDlp.addYtDlpBinaryUpdatedListener(() => {
            // Covers updates started from the settings too. A managed yt-dlp is current after one.
            forgetOutdatedYtDlpNotice()
            import('./helpers/player/ytDlpPlayback')
              .then(({ invalidateAllYtDlpPlaybackSources }) => invalidateAllYtDlpPlaybackSources())
              .catch(error => console.error('Failed to invalidate yt-dlp playback sources', error))
          })
          removeAndroidYtDlpSettingsListener = initializeCapacitorYtDlp()
        }).catch(error => console.error('Failed to initialize yt-dlp integration', error))
      }
      if (isCapacitor) {
        Promise.all([
          import('./tabs/capacitorTabPreviews'),
          import('./tabs/capacitorTabAvatars')
        ]).then(([{ initializeCapacitorTabPreviews }, { initializeCapacitorTabAvatars }]) => {
          if (appUnmounted) return
          removeCapacitorTabPreviews = initializeCapacitorTabPreviews(store, computed(() => pageSwipe.value || organizerSwipeActive.value || organizerPrewarming.value), tabsReady, tabId => navigation.isTabLoading(tabId))
          removeCapacitorTabAvatars = initializeCapacitorTabAvatars(store, tabsReady)
        }).catch(error => console.error('Failed to initialize mobile tab previews', error))
        initializeHapticFeedback(store)
        capacitorPullToRefreshSetup = initializeCapacitorPullToRefresh()
          .catch(error => console.error('Failed to initialize pull to refresh', error))
        store.dispatch('loadAndroidProxySettings').catch(() => {
          showToast({
            message: t('Settings.Proxy Settings["Error getting network information. Is your proxy configured properly?"]'),
            icon: ['fas', 'circle-exclamation'],
          })
        })
        try {
          removeAndroidIncomingShare = await initializeAndroidIncomingShare(handleSharedText)
          // Loaded later, as it includes the link parsers and the playlist and download code.
          const removeActions = appUnmounted
            ? null
            : await import('./helpers/appShareActions').then(({ initializeAppShareActions }) => initializeAppShareActions(handleSharedText))
          if (appUnmounted) removeActions?.()
          else removeShareActions = removeActions
        } catch (error) {
          console.error('Failed to initialize incoming shares', error)
        }
      }
    })

    await nextTick()
    if (showAutoSyncNotice) {
      showAutoSyncNoticeOnce(release => {
        const dismissNotice = () => {
          dismissAutoSyncNotice()
          release()
        }
        showToast({
          message: t('Settings.Sync Settings.Previous Auto Sync Notice'),
          time: Infinity,
          dismissible: false,
          icon: ['fas', 'arrows-rotate'],
          verticalButtons: true,
          buttons: [{
            label: t('Dismiss'),
            icon: ['fas', 'xmark'],
            action: dismissNotice,
          }, {
            label: t('Settings.Sync Settings.Enable Automatic Sync'),
            icon: ['fas', 'arrows-rotate'],
            primary: true,
            action: async () => {
              try {
                await store.dispatch('setSyncServerAutoSync', true)
                dismissNotice()
              } catch (error) {
                showToast({ message: error.message, icon: ['fas', 'circle-exclamation'] })
              } finally {
                release()
              }
            },
          }],
        })
      })
    }
    if (runningUnderArm64Translation) showArm64TranslationNotice()
    if (outdatedWebViewVersion !== null) showOutdatedWebViewNotice()
    if (tutorialPending) store.commit('setTutorialStep', 0)

    setTimeout(() => {
      checkForNewUpdates()
    }, 500)
    stopUpdateChecks = scheduleUpdateChecks(checkForNewUpdates, UPDATE_CHECK_INTERVAL, document)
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
  if (mobileLinkActionsLocked) {
    store.commit('removeOpenPrompt', mobileLinkActionsPromptId)
    unlockBodyScroll()
    document.removeEventListener('selectstart', preventMobileContextSelection, true)
    mobileLinkActionsLocked = false
  }
  tabletTabStripQuery.removeEventListener('change', handleTabletTabStripChange)
  releasePageSwipeGesture?.()
  capacitorTabService?.dispose()
  removeCapacitorTabPreviews?.()
  removeCapacitorTabAvatars?.()
  document.documentElement.classList.remove('hideOutlines', 'touchInput', 'limitTitleLines')
  document.documentElement.style.removeProperty('--title-line-limit')
  delete document.documentElement.dataset.linkUnderline
  delete document.documentElement.dataset.modalBackdrop
  document.documentElement.style.removeProperty('--ui-density')
  removeGamepadNavigation()
  removeCustomThemeListener()
  cancelIdleStartupWork()
  cancelTabSwitcher()
  systemColorScheme.removeEventListener('change', handleSystemColorSchemeChange)
  if (isElectron) {
    window.ftElectron.tabs.setPreviewCapturePaused(false)
    window.ftElectron.tabs.setShortcutsBlocked(false).catch(() => {})
  }
  cancelWatchSideNavTransitionReset()
  subscriptionAutoRefresh?.stop()
  subscriptionAutoRefreshScope?.stop()
  rssFeedAutoRefresh?.stop()
  rssFeedAutoRefreshScope?.stop()
  platformFeedAutoRefresh?.stop()
  platformFeedAutoRefreshScope?.stop()
  stopTwitchLiveNotifications?.()
  stopRemovedVideoChecks?.()
  stopChannelIndexCrawler?.()
  stopInactiveChannelNotifications?.()
  stopCommentReplyNotifications?.()
  stopAndroidNotificationSuppressions?.()
  clearInterval(historyCleanupTimer)
  clearInterval(searchHistoryCleanupTimer)
  stopUpdateChecks?.()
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
  window.removeEventListener(MANAGED_TOOLS_UPDATE_PREVIEW_EVENT, previewManagedExternalSoftwareUpdatePrompt)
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
  removeCapacitorIntegrationListeners?.()
  removeAndroidIncomingShare?.()
  removeShareActions?.()
  capacitorPullToRefreshSetup?.then(remove => remove?.())
  removeYtDlpBinaryUpdatedListener?.()
  removeIpBlockRecoveryScriptFinishedListener?.()
  removeAndroidYtDlpSettingsListener?.()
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
  if (!usesLogicalTabs || !ready || (!presented && loadState !== 'unloaded') || !document.getElementById('startup-splash')) return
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

watch(presentedTabId, async (tabId, previousTabId) => {
  if (!isElectron || tabId === previousTabId) {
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
  const openTabIds = new Set(tabSwitcherTabs.value.map(tab => tab.id))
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
let subscriptionAutoRefresh = null
let subscriptionAutoRefreshScope = null
let subscriptionAutoRefreshPromise = null
function startSubscriptionAutoRefresh() {
  if (subscriptionAutoRefreshPromise || appUnmounted) return subscriptionAutoRefreshPromise
  subscriptionAutoRefreshPromise = import('./composables/useSubscriptionAutoRefresh')
    .then(async ({ useSubscriptionAutoRefresh }) => {
      if (appUnmounted) return
      subscriptionAutoRefreshScope = effectScope()
      subscriptionAutoRefresh = subscriptionAutoRefreshScope.run(() => useSubscriptionAutoRefresh({ dataReady, t }))
      subscriptionAutoRefresh.start()
      if (isCapacitor) {
        await subscriptionAutoRefresh.listenForNativeCancellation()
      }
    })
    .catch(error => console.error('Failed to start subscription auto refresh', error))
  return subscriptionAutoRefreshPromise
}
let rssFeedAutoRefresh = null
let rssFeedAutoRefreshScope = null
let platformFeedAutoRefresh = null
let platformFeedAutoRefreshScope = null
// Starts once the followed channels and the notification settings have loaded
let stopTwitchLiveNotifications = null
let stopCommentReplyNotifications = null
let commentReplyNotificationsLoading = false
let stopAndroidNotificationSuppressions = null
let stopRemovedVideoChecks = null
let stopChannelIndexCrawler = null
let stopInactiveChannelNotifications = null
function startBackgroundMonitors() {
  if (appUnmounted) return
  if (rssFeedAutoRefresh === null) {
    rssFeedAutoRefresh = { stop: () => {} }
    import('./composables/useRssFeedAutoRefresh')
      .then(({ useRssFeedAutoRefresh }) => {
        if (appUnmounted) return
        rssFeedAutoRefreshScope = effectScope()
        rssFeedAutoRefresh = rssFeedAutoRefreshScope.run(() => useRssFeedAutoRefresh(dataReady))
        rssFeedAutoRefresh.start()
      })
      .catch(error => console.error('Failed to start RSS feed auto refresh', error))
  }
  if (platformFeedAutoRefresh === null) {
    platformFeedAutoRefresh = { stop: () => {} }
    import('./composables/usePlatformFeedAutoRefresh')
      .then(({ usePlatformFeedAutoRefresh }) => {
        if (appUnmounted) return
        platformFeedAutoRefreshScope = effectScope()
        platformFeedAutoRefresh = platformFeedAutoRefreshScope.run(() => usePlatformFeedAutoRefresh(dataReady))
        platformFeedAutoRefresh.start()
      })
      .catch(error => console.error('Failed to start platform feed auto refresh', error))
  }
  if (stopInactiveChannelNotifications === null) {
    // Notifies about channels that stopped uploading, see helpers/inactiveChannelNotifications.js
    stopInactiveChannelNotifications = () => {}
    import('./helpers/inactiveChannelNotifications')
      .then(({ startInactiveChannelNotifications }) => {
        if (!appUnmounted) stopInactiveChannelNotifications = startInactiveChannelNotifications()
      })
      .catch(error => console.error('Failed to start inactive channel notifications', error))
  }
  if (stopTwitchLiveNotifications === null) {
    stopTwitchLiveNotifications = () => {}
    import('./helpers/platformFeed')
      .then(({ startTwitchLiveNotifications }) => {
        if (!appUnmounted) stopTwitchLiveNotifications = startTwitchLiveNotifications()
      })
      .catch(error => console.error('Failed to start Twitch live notifications', error))
  }
  if (stopChannelIndexCrawler === null) {
    // Indexes the subscribed channels while the setting is on, see helpers/channelIndexCrawler.js
    stopChannelIndexCrawler = () => {}
    import('./helpers/channelIndexCrawler')
      .then(({ startChannelIndexCrawler }) => {
        if (!appUnmounted) stopChannelIndexCrawler = startChannelIndexCrawler(store)
      })
      .catch(error => console.error('Failed to start the channel indexer', error))
  }
  if (process.env.IS_ELECTRON && stopRemovedVideoChecks === null) {
    // Checks the videos that disappeared from subscription feeds, see the main process' removedVideos.js
    stopRemovedVideoChecks = () => {}
    import('./helpers/removedVideos')
      .then(({ startRemovedVideoChecks }) => {
        if (!appUnmounted) stopRemovedVideoChecks = startRemovedVideoChecks()
      })
      .catch(error => console.error('Failed to start removed video checks', error))
  }
  if (stopAndroidNotificationSuppressions === null) {
    stopAndroidNotificationSuppressions = startAndroidNotificationSuppressions()
  }
  if (supportsNotificationHistory && stopCommentReplyNotifications === null && !commentReplyNotificationsLoading) {
    commentReplyNotificationsLoading = true
    import('./helpers/commentReplyNotifications')
      .then(({ startCommentReplyNotifications }) => {
        if (appUnmounted) return
        stopCommentReplyNotifications = startCommentReplyNotifications()
      })
      .catch(error => {
        commentReplyNotificationsLoading = false
        console.error('Failed to start comment reply notifications', error)
      })
  }
}

/** @type {import('vue').ComputedRef<string>} */
const baseTheme = computed(() => store.getters.getBaseTheme)
const capacitorUiScale = isCapacitor ? createCapacitorUiScale(window, document) : null
watch(() => store.getters.getUiScale, value => {
  capacitorUiScale?.setScale(value)
  document.documentElement.style.setProperty('--phone-touch-target', `${Math.max(48, 4800 / value)}px`)
}, { immediate: true })
onBeforeUnmount(setupPhoneViewport(window, document, isCapacitor && !process.env.IS_IOS))
onBeforeUnmount(() => capacitorUiScale?.dispose())

const appFont = computed(() => store.getters.getAppFont)
let removeCustomThemeListener = () => {}
let customThemesLoaded = false
const systemColorScheme = window.matchMedia('(prefers-color-scheme: dark)')
const systemUsesDarkTheme = ref(systemColorScheme.matches)
systemColorScheme.addEventListener('change', handleSystemColorSchemeChange)

if (isCapacitor) {
  let dynamicColorsListener
  let disposed = false
  const receiveColors = (colors) => {
    if (disposed) return
    androidDynamicColors.value = colors
    const theme = baseTheme.value === 'system'
      ? (systemUsesDarkTheme.value ? store.getters.getSystemDarkTheme : store.getters.getSystemLightTheme)
      : baseTheme.value
    if (MATERIAL_THEME_VALUES.includes(theme) ||
      (SIGNAL_THEME_VALUES.includes(theme) && store.getters.getSignalAccentColor === MATERIAL_SYSTEM_SEED)) updateTheme()
  }
  onMounted(() => {
    whenStartupSplashHidden(async () => {
      if (disposed) return
      try {
        dynamicColorsListener = await onAndroidDynamicColorsChanged(receiveColors)
        if (disposed) {
          await dynamicColorsListener?.remove()
          return
        }
        receiveColors(await getAndroidDynamicColors())
      } catch (error) {
        console.error('Failed to load Android dynamic colors:', error)
      }
    })
  })
  onBeforeUnmount(() => {
    disposed = true
    dynamicColorsListener?.remove()
  })
}

if (isElectron) {
  let disposed = false
  let receivedUpdate = false
  const receiveAccent = color => {
    if (disposed) return
    desktopSystemAccentColor.value = normalizeSystemAccentColor(color)
    if (baseTheme.value === 'dynamic' || [store.getters.getMaterialSeedColor, store.getters.getSignalAccentColor].includes(MATERIAL_SYSTEM_SEED)) updateTheme()
  }
  const removeListener = window.ftElectron.handleSystemAccentColorUpdated(color => {
    receivedUpdate = true
    receiveAccent(color)
  })
  window.ftElectron.getSystemAccentColor().then(color => {
    if (!receivedUpdate) receiveAccent(color)
  }).catch(error => console.error('Failed to load system accent color:', error))
  onBeforeUnmount(() => {
    disposed = true
    removeListener()
  })
}

watch(baseTheme, updateTheme)
watch(() => store.getters.getMaterialSeedColor, updateTheme)
watch(() => store.getters.getSignalAccentColor, updateTheme)
watch(appFont, updateAppFont)
watch(() => store.getters.getSystemLightTheme, updateTheme)
watch(() => store.getters.getSystemDarkTheme, updateTheme)

/** @type {import('vue').ComputedRef<string>} */
const mainColor = computed(() => store.getters.getMainColor)

watch(mainColor, updateTheme)
watch(() => store.getters.getHideStartupSplash, cacheNextStartupAppearance)
watch(() => store.getters.getCustomThemes, cacheNextStartupAppearance)
// The own settings of the profile switched to, or those sync or a restore
// gave the active profile, can name a deleted custom theme. Only the shown
// settings repair them.
watch(() => [
  store.state.settings.profileSettingsState.applied,
  store.getters.getBaseTheme,
  store.getters.getSystemLightTheme,
  store.getters.getSystemDarkTheme,
  store.getters.getMainColor,
  store.getters.getSecColor,
], () => {
  if (!customThemesLoaded) return
  sanitizeAppearanceSettings(store.getters.getCustomThemes, true).catch(error => console.error(error))
})

/** @type {import('vue').ComputedRef<string>} */
const secColor = computed(() => store.getters.getSecColor)

watch(secColor, updateTheme)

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

let appearanceSettingsReady = false
watch(() => store.getters.getTrayIconPreset, refreshTrayIcon)
watch(() => store.getters.getAppIconPreset, refreshAppIcon)

function refreshTrayIcon() {
  if (isElectron && appearanceSettingsReady) {
    updateTrayIcon(store.getters.getTrayIconPreset).catch(error => console.error('Unable to update tray icon', error))
  }
}

function refreshAppIcon() {
  if (isElectron && appearanceSettingsReady) {
    updateAppIcon(store.getters.getAppIconPreset).catch(error => console.error('Unable to update app icon', error))
  }
}

function updateTheme({ cacheAppearance = true } = {}) {
  // Keep Android's cached native background until the saved theme is known.
  // Applying the store's temporary system default can otherwise flash white.
  if (isCapacitor && Capacitor.getPlatform() === 'android' && !appearanceSettingsReady) return
  const effectiveTheme = baseTheme.value === 'system'
    ? (systemUsesDarkTheme.value ? store.getters.getSystemDarkTheme : store.getters.getSystemLightTheme)
    : baseTheme.value
  if (MATERIAL_THEME_VALUES.includes(effectiveTheme) && !isMaterialThemeLoaded()) {
    ensureMaterialThemeLoaded().then(() => updateTheme({ cacheAppearance }))
    return
  }
  applyThemeToDocument(
    effectiveTheme, mainColor.value, secColor.value, findCustomTheme(effectiveTheme),
    store.getters.getMaterialSeedColor, store.getters.getSignalAccentColor
  )
  if (cacheAppearance) cacheNextStartupAppearance()
  if (store.getters.getTrayIconPreset === 'theme') refreshTrayIcon()
  if (store.getters.getAppIconPreset === 'theme') refreshAppIcon()
  updateSystemBarsStyle()
}

function findCustomTheme(theme) {
  const customThemes = store.getters.getCustomThemes
  return customThemes.find(({ id }) => `custom:${id}` === theme) ??
    (theme === 'custom' ? customThemes[0] : null) ?? null
}

// The splash paints before the settings load. Electron's main process reads
// the background from them; the primary color and Capacitor's whole
// appearance come from this cache.
function cacheNextStartupAppearance() {
  if (!(isElectron || isCapacitor) || !appearanceSettingsReady) return
  const lightTheme = baseTheme.value === 'system' ? store.getters.getSystemLightTheme : baseTheme.value
  const darkTheme = baseTheme.value === 'system' ? store.getters.getSystemDarkTheme : baseTheme.value
  if ((MATERIAL_THEME_VALUES.includes(lightTheme) || MATERIAL_THEME_VALUES.includes(darkTheme)) && !isMaterialThemeLoaded()) {
    ensureMaterialThemeLoaded().then(() => cacheNextStartupAppearance())
    return
  }
  const appearance = (dark) => {
    const theme = baseTheme.value === 'system'
      ? (dark ? store.getters.getSystemDarkTheme : store.getters.getSystemLightTheme)
      : baseTheme.value
    const seed = store.getters.getMaterialSeedColor
    const background = getThemeBackground(theme, store.getters.getCustomThemes, dark, seed)
    const primary = getThemePrimaryColor(
      theme, mainColor.value, secColor.value, findCustomTheme(theme), seed, store.getters.getSignalAccentColor, dark
    )
    return { background, dark: calculateColorLuminance(background) !== '#000000', primary }
  }
  cacheStartupAppearance({
    light: appearance(false),
    dark: appearance(true),
    hideSplash: store.getters.getHideStartupSplash
  })
}

function updateSystemBarsStyle() {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('SystemBars')) return

  // Native video needs a transparent WebView; use the theme backdrop behind it.
  const bodyStyle = getComputedStyle(document.body)
  const backgroundColor = bodyStyle.getPropertyValue('--bg-color').trim() || bodyStyle.backgroundColor
  const usesDarkIcons = calculateColorLuminance(backgroundColor) === '#000000'
  Promise.all([
    setAndroidSystemBarsBackground(backgroundColor, ['system', 'dynamic'].includes(baseTheme.value)),
    SystemBars.setStyle({
      style: usesDarkIcons ? SystemBarsStyle.Light : SystemBarsStyle.Dark
    })
  ]).catch((error) => {
    console.error('Failed to update system bar style:', error)
  })
}

function updateAppFont() {
  document.body.style.setProperty(
    '--app-font-family',
    getAppFontFamily(appFont.value)
  )
}

/**
 * Replaces theme settings that name missing custom themes and invalid colors.
 * @param {object[]} customThemes
 * @param {boolean} [profileOnly] only those the active profile replaces with
 *   its own values. The main process repairs the shared ones.
 */
async function sanitizeAppearanceSettings(customThemes, profileOnly = false) {
  const replaced = store.state.settings.profileSettingsState.shared
  const systemThemes = resolveSystemThemeSettings({
    systemLightTheme: store.getters.getSystemLightTheme,
    systemDarkTheme: store.getters.getSystemDarkTheme,
  }, customThemes)
  const settings = [
    ['BaseTheme', resolveBaseTheme(store.getters.getBaseTheme, 'system', customThemes)],
    ['SystemLightTheme', systemThemes.systemLightTheme],
    ['SystemDarkTheme', systemThemes.systemDarkTheme],
    ['MainColor', resolveColor(store.getters.getMainColor, 'Red')],
    ['SecColor', resolveColor(store.getters.getSecColor, 'Blue')],
  ]

  await Promise.all(settings.map(([name, value]) => {
    if (profileOnly && !Object.hasOwn(replaced, name.charAt(0).toLowerCase() + name.slice(1))) return null
    return store.getters[`get${name}`] === value ? null : store.dispatch('repairShownSetting', { settingId: name.charAt(0).toLowerCase() + name.slice(1), value })
  }))
}

function handleSystemColorSchemeChange(event) {
  systemUsesDarkTheme.value = event.matches
  if (['system', 'dynamic'].includes(baseTheme.value)) updateTheme()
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

const showReleaseNotes = ref(false)
const changeLogTitle = ref('')
const updateChangelog = ref('')
// GitHub's alert icons, see the githubAlert extension in releaseNotesMarkdown
const CHANGE_LOG_ALERT_ICONS = {
  note: 'circle-info',
  tip: 'lightbulb',
  important: 'comment-exclamation',
  warning: 'triangle-exclamation',
  caution: 'octagon-exclamation'
}
// Sanitized release notes cannot mount FtIcon, so the alert titles mask
// these glyphs of the selected pack instead.
const changeLogAlertIconStyle = computed(() => Object.fromEntries(
  Object.entries(CHANGE_LOG_ALERT_ICONS).flatMap(([type, name]) => {
    const icon = getLoadedIconData(resolveIconifyId(name))
    if (!icon) {
      return []
    }
    // Iconify's default glyph size
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon.width ?? 16} ${icon.height ?? 16}">${icon.body}</svg>`
    return [[`--change-log-alert-icon-${type}`, `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`]]
  })
))
/** @type {import('vue').Ref<{ packageManager: string, command: string } | null>} */
const packageManagerUpdate = ref(null)
useScrollClamp(useTemplateRef('changeLogScroller'), useTemplateRef('changeLogContent'))
const DISMISSED_UPDATE_VERSION_STORAGE_KEY = 'opentubex-dismissed-update-version'
/** @type {{ tagName: string, versionNumber: string } | null} */
let availableUpdate = null
/** @type {AbortController | null} */
let availableUpdateToast = null
const UPDATE_CHECK_INTERVAL = 6 * 60 * 60 * 1000
/** @type {(() => void) | null} */
let stopUpdateChecks = null
/** @type {() => string} */
let renderUpdateChangelog = () => ''
// Release notes can be labeled for some platforms, so the prompt hides notes for others.
const releaseNotePlatform = process.env.IS_ELECTRON
  ? { darwin: 'macos', linux: 'linux', win32: 'windows' }[process.platform] ?? null
  : process.env.IS_CAPACITOR ? (process.env.IS_IOS ? 'ios' : 'android') : 'web'

/** @type {import('vue').ComputedRef<boolean>} */
const checkForUpdates = computed(() => store.getters.getCheckForUpdates)

function dismissAvailableUpdate() {
  if (availableUpdate !== null) {
    sessionStorage.setItem(DISMISSED_UPDATE_VERSION_STORAGE_KEY, availableUpdate.tagName)
  }
}

function showAvailableUpdateToast() {
  const update = availableUpdate
  if (
    update === null ||
    sessionStorage.getItem(DISMISSED_UPDATE_VERSION_STORAGE_KEY) === update.tagName
  ) {
    return
  }

  // A later check can find a newer release while the older one's toast is open
  availableUpdateToast?.abort()
  availableUpdateToast = new AbortController()
  showToast({
    abortSignal: availableUpdateToast.signal,
    message: t('Version {versionNumber} is now available.', {
      versionNumber: update.versionNumber
    }),
    time: Infinity,
    dismissible: false,
    icon: ['fas', 'arrows-rotate'],
    verticalButtons: true,
    buttons: [
      {
        label: t('Dismiss'),
        icon: ['fas', 'xmark'],
        action: dismissAvailableUpdate
      },
      {
        label: t('See changes and update'),
        icon: ['fas', 'file-lines'],
        primary: true,
        action: openAvailableUpdate
      }
    ]
  })
}

function openAvailableUpdate() {
  updateChangelog.value = renderUpdateChangelog()
  showReleaseNotes.value = true
}

/**
 * Opens the update a notification announces. A tab that has not found it, for
 * example because it is installed now or another tab found it, shows the
 * release on GitHub instead. A newer update's notes include older ones.
 * @param {string | undefined} tagName
 */
function openUpdateNotification(tagName) {
  if (availableUpdate !== null && !isOlderRelease(availableUpdate.tagName, tagName ?? '')) {
    store.dispatch('hideSettingsWindow')
    openAvailableUpdate()
  } else if (typeof tagName === 'string' && /^v[\w.-]+$/.test(tagName)) {
    handleExternalLink(`https://github.com/OpenTubeX/OpenTubeX/releases/tag/${tagName}`)
  }
}
setUpdateNotificationHandler(openUpdateNotification)

async function checkForNewUpdates() {
  // An announced update is over once it is installed, also with update checks off.
  removeOverNotifications(entry => entry.kind === 'app-update' &&
    !isOlderRelease(packageDetails.version, entry.query?.version ?? ''))
  // Self-hosted servers are updated by their admin
  if (!checkForUpdates.value || process.env.IS_SELF_HOSTED) {
    return
  }

  // Each release lists dozens of assets, so fetch small pages and stop at the installed release
  const releasesUrl = 'https://api.github.com/repos/OpenTubeX/OpenTubeX/releases?per_page=5'

  try {
    const availableReleases = await fetchReleasePages(releasesUrl, fetch, packageDetails.version)
    const releases = findUpdateReleases(availableReleases, packageDetails.version)
    if (releases.length === 0) {
      return
    }

    const release = releases[0]
    const tagName = release.tag_name
    const versionNumber = tagName.replace('v', '').replace('-beta', '')
    // A newer release replaces the one announced before, also when this
    // window announced it already and an older entry arrived late.
    removeOverNotifications(entry => entry.kind === 'app-update' && isOlderRelease(entry.query?.version ?? '', tagName))
    // The toast for this release is open, was dismissed, or was answered already
    if (
      availableUpdate?.tagName === tagName ||
      sessionStorage.getItem(DISMISSED_UPDATE_VERSION_STORAGE_KEY) === tagName
    ) {
      return
    }

    const changelog = formatReleaseChangelog(releases, releaseNotePlatform)
      // Link usernames to their GitHub profiles
      .replaceAll(/@(\S+)\b/g, '[@$1](https://github.com/$1)')
      // Shorten pull request links to #1234
      .replaceAll(/https:\/\/github\.com\/OpenTubeX\/OpenTubeX\/pull\/(\d+)/g, '[#$1]($&)')

    const [{ createReleaseNotesMarkdown, resolvePictureColorScheme }, packageManager] = await Promise.all([
      import('./helpers/releaseNotesMarkdown'),
      window.ftElectron?.getPackageManagerUpdate() ?? null
    ])
    // The setting can change during the request, and an open prompt keeps its changelog
    if (!checkForUpdates.value || showReleaseNotes.value) {
      return
    }
    packageManagerUpdate.value = packageManager
    const changelogHtml = createReleaseNotesMarkdown().parse(changelog)
    // Pick screenshots for the app theme when the prompt opens, because the
    // theme can change after this check. The OS color scheme can differ from it.
    renderUpdateChangelog = () => {
      const isDark = getComputedStyle(document.body).getPropertyValue('--native-color-scheme').trim() === 'dark'
      return resolvePictureColorScheme(changelogHtml, isDark ? 'dark' : 'light')
    }
    changeLogTitle.value = t('Update to {version}', { version: release.name ?? tagName })
    availableUpdate = { tagName, versionNumber }
    showAvailableUpdateToast()
    recordNotification({
      kind: 'app-update',
      path: '/update',
      query: { version: tagName },
      title: changeLogTitle.value,
      body: t('Version {versionNumber} is now available.', { versionNumber })
    })
  } catch (error) {
    console.error('errored while checking for updates', releasesUrl, error)
  }
}

function closeReleaseNotes() {
  showReleaseNotes.value = false
  showAvailableUpdateToast()
}

function copyPackageManagerUpdateCommand() {
  copyToClipboard(packageManagerUpdate.value.command, { messageOnSuccess: t('Update Command Copied') })
}

const ARM64_TRANSLATION_NOTICE_STORAGE_KEY = 'opentubex.arm64-translation-notice'
// The x64 build runs through much slower emulation on Apple silicon and Windows on Arm
const runningUnderArm64Translation = window.ftElectron?.runningUnderArm64Translation === true
const isWindows = process.platform === 'win32'
// The download service path and release asset suffix of the arm64 build in the format the user installed
const [arm64DownloadPath, arm64AssetSuffix] = !isWindows
  ? ['macos/dmg-arm64', 'mac-arm64.dmg']
  : window.ftElectron?.portableBuild === true
    ? ['windows/zip-arm64', 'win-arm64-portable.zip']
    : ['windows/exe-arm64', 'setup-arm64.exe']

function getArm64DownloadLabel() {
  return isWindows ? t('Download for Arm64') : t('Download for Apple Silicon')
}

/**
 * @param {string | null} tagName the release to download, or null for the latest stable one
 */
function getArm64DownloadUrl(tagName) {
  return tagName === null
    ? `https://download.opentubex.org/${arm64DownloadPath}`
    : `https://github.com/OpenTubeX/OpenTubeX/releases/download/${tagName}/opentubex-${tagName.replace(/^v/, '')}-${arm64AssetSuffix}`
}

function showArm64TranslationNotice() {
  // Nightly builds offer the same nightly, as the latest stable release is older
  const tagName = /-nightly-\d+$/.test(packageDetails.version) ? `v${packageDetails.version}` : null
  showNoticeOnce(ARM64_TRANSLATION_NOTICE_STORAGE_KEY, release => {
    const dismiss = () => {
      dismissNotice(ARM64_TRANSLATION_NOTICE_STORAGE_KEY)
      release()
    }
    showToast({
      message: isWindows ? t('x64 Build on Windows on Arm') : t('Intel Build on Apple Silicon'),
      time: Infinity,
      dismissible: false,
      icon: ['fas', 'gauge'],
      verticalButtons: true,
      buttons: [{
        label: t('Dismiss'),
        icon: ['fas', 'xmark'],
        action: dismiss,
      }, {
        label: getArm64DownloadLabel(),
        icon: ['fas', 'download'],
        primary: true,
        action: () => {
          handleExternalLink(getArm64DownloadUrl(tagName))
          // Show it again next time if the link was blocked or still needs confirmation
          if (resolveExternalLinkAction(externalLinkHandling.value) === 'open') dismiss()
          else release()
        },
      }],
    })
  })
}

// Custom ROMs often ship a WebView that the Play Store does not update. Older
// than the build targets (_scripts/rspack/minimizers.js), its layout and colors break.
const outdatedWebViewVersion = (() => {
  if (!isAndroid) return null
  const version = Number(/\bChrome\/(\d+)\./.exec(navigator.userAgent)?.[1])
  return version > 0 && version < process.env.MIN_CHROME_VERSION ? version : null
})()

function showOutdatedWebViewNotice() {
  // Told again after an update that is still too old
  const storageKey = `opentubex.outdated-webview-notice.${outdatedWebViewVersion}`
  showNoticeOnce(storageKey, release => {
    showToast({
      message: t('Outdated WebView', { version: outdatedWebViewVersion, minimum: process.env.MIN_CHROME_VERSION }),
      time: Infinity,
      dismissible: false,
      icon: ['fas', 'triangle-exclamation'],
      buttons: [{
        label: t('Dismiss'),
        icon: ['fas', 'xmark'],
        primary: true,
        action: () => {
          dismissNotice(storageKey)
          release()
        },
      }],
    })
  })
}

function openDownloadsPage() {
  handleExternalLink(runningUnderArm64Translation
    ? getArm64DownloadUrl(availableUpdate?.tagName ?? null)
    : 'https://opentubex.org/downloads/')
  // Keep the update reachable unless the link opened right away
  if (resolveExternalLinkAction(externalLinkHandling.value) !== 'open') return
  dismissAvailableUpdate()
  showReleaseNotes.value = false
}

function openDonatePage() {
  handleExternalLink('https://opentubex.org/donate/')
}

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
          onNavigate: () => store.dispatch('showOutlines'),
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
const commandPaletteDownloads = computed(previous => {
  const downloads = Object.values(store.getters.getYtDlpDownloads).map(({ id, title, status }) => ({ id, title, status }))
  return previous?.length === downloads.length && downloads.every((download, index) => (
    download.id === previous[index].id && download.title === previous[index].title && download.status === previous[index].status
  ))
    ? previous
    : downloads
})
const commandPaletteVideoSources = computed(() => ({
  history: store.getters.getHistoryCacheSorted,
  saveVideoHistoryWithLastViewedPlaylist: store.getters.getSaveVideoHistoryWithLastViewedPlaylist,
  playlists: store.getters.getAllPlaylists,
  downloads: store.getters.getYtDlpDownloads,
  queue: store.getters.getWatchQueue,
  group: t('CommandPalette.Groups.Local Videos'),
  subscriptionGroup: t('Subscriptions.Subscriptions'),
  sources: {
    history: t('History.History'),
    playlists: t('Playlists'),
    downloads: t('Settings.Download Settings.Download Settings'),
    queue: t('Video.Queue'),
    unlisted: t('Video.Unlisted'),
  },
  playLibraryVideo: playLibraryVideoFromCommandPalette,
  playDownloadedVideo: playDownloadedVideoFromCommandPalette,
  playQueuedVideo: playQueuedVideoFromCommandPalette,
  removeQueuedVideo: id => {
    const videoId = store.getters.getWatchQueue.find(item => item.queueItemId === id)?.videoId
    store.commit('removeVideoFromWatchQueue', id)
    // The command palette removes a queued video to play it
    if (videoId) store.commit('setPlayedQueueVideoId', videoId)
  },
}))
const commandPaletteCommands = computed(() => {
  if (!commandPaletteOpen.value || createCommandPaletteRegistryRef.value === null) return []
  return createCommandPaletteRegistryRef.value({
    t,
    tm: tmWithFallback,
    locale: locale.value,
    routePath: route.path,
    store,
    downloads: commandPaletteDownloads.value,
    isElectron,
    isCapacitor,
    phoneLayout: phoneLayout.value,
    hardwareKeyboardAttached: hardwareKeyboardAttached.value,
    navigate: navigateFromCommandPalette,
    openSettingsSection,
    openSettingsSearchResult,
    openSettingsView,
    goHistory: goHistoryFromCommandPalette,
    openFindbar,
    focusSearch: focusSearchFromCommandPalette,
    showKeyboardShortcuts: () => store.dispatch('showKeyboardShortcutPrompt'),
    createTab: () => store.dispatch('createTab', { makeActive: true }),
    closeTabs: closeTabsFromCommandPalette,
    reloadTabs: reloadTabsFromCommandPalette,
    runShortcut: runShortcutFromCommandPalette,
    createWindow: createWindowFromCommandPalette,
    routeAvailable: path => availableRoutePaths.has(path),
    supportsLocalApi: !!process.env.SUPPORTS_LOCAL_API,
    isMac: process.platform === 'darwin',
    isLinuxWayland: isLinuxWayland.value,
    supportsAutoPictureInPictureMinimize: supportsAutoPictureInPictureMinimize.value,
  })
})

function openCommandPalette() {
  if (showTutorial.value || (!commandPaletteOpen.value && isAnyPromptOpen.value)) return
  if (createCommandPaletteRegistryRef.value === null) {
    import('./helpers/commandPaletteRegistry')
      .then(({ createCommandPaletteRegistry }) => {
        createCommandPaletteRegistryRef.value = createCommandPaletteRegistry
      })
      .catch(error => console.error('Failed to load command palette registry', error))
  }
  commandPaletteOpen.value = true
}

function closeCommandPalette() {
  commandPaletteOpen.value = false
}

function openTabOrganizer() {
  if (!isElectron || showTutorial.value || (!tabOrganizerOpen.value && isAnyPromptOpen.value)) return
  tabOrganizerOpen.value = true
}

function closeTabOrganizer() {
  tabOrganizerOpen.value = false
}

function navigateFromCommandPalette(location) {
  if (isElectron) {
    return navigation.push(presentedTabId.value, location)
  }
  return router.push(location)
}

async function playLibraryVideoFromCommandPalette(video, location) {
  if (!isElectron || store.getters.getExternalPlayer === '' || store.getters.getDefaultViewingMode !== 'external_player') {
    return navigateFromCommandPalette(location)
  }
  // The viewer can switch tabs while the player launches
  const incognito = store.getters.getTabIncognito(presentedTabId.value)
  tabMediaCoordinator.dispatchAction('pause', {}, presentedTabId.value)
  if (isExternalMediaHistoryId(video.videoId)) {
    await openExternalMediaInExternalPlayer(video, incognito)
    return
  }
  await store.dispatch('ensureHistoryEntries', [video.videoId])
  const history = store.getters.getHistoryCacheById[video.videoId]
  const saveProgress = ['auto', 'semi-auto'].includes(store.getters.getWatchedProgressSavingMode)
  const opened = await openInExternalPlayer({
    videoId: video.videoId,
    // Palette results have no position within a remote playlist.
    playlistId: null,
    startTime: saveProgress ? history?.watchProgress ?? 0 : 0,
    playbackRate: store.getters.getDefaultPlayback,
  })
  if (opened && store.getters.getRememberHistory && !incognito &&
    canMarkHistoryEntryAsWatched(video)) {
    store.dispatch('updateHistory', {
      ...video,
      ...history,
      watchProgress: history?.watchProgress ?? 0,
      isWatched: true,
      timeWatched: history?.timeWatched ?? Date.now(),
      type: 'video',
    })
  }
}

function playQueuedVideoFromCommandPalette(location) {
  const currentRoute = usesLogicalTabs ? store.getters.getTabById(presentedTabId.value)?.route : route
  const withoutTimestamp = fullPath => {
    const url = new URL(fullPath, 'https://opentubex.invalid')
    url.searchParams.delete('timestamp')
    return `${url.pathname}${url.search}${url.hash}`
  }
  if (currentRoute && withoutTimestamp(router.resolve(location).fullPath) === withoutTimestamp(currentRoute.fullPath)) {
    // No Watch page loads to take the marker, and the current video was already checked.
    store.commit('setPlayedQueueVideoId', null)
    const mediaTabId = usesLogicalTabs ? presentedTabId.value : 'web'
    tabMediaCoordinator.dispatchAction('seekto', { seekTime: 0 }, mediaTabId)
    tabMediaCoordinator.dispatchAction('play', {}, mediaTabId)
    return
  }
  return navigateFromCommandPalette(location)
}

async function playDownloadedVideoFromCommandPalette(id, file) {
  const [{ ytDlp }, { playDownloadedFile, refreshDownloadRecords }] = await Promise.all([
    import('./helpers/ytDlp'),
    import('./helpers/downloadPlayback')
  ])
  return playDownloadedFile(id, file, {
    refreshDownloads: () => refreshDownloadRecords(ytDlp, store),
    playNative: (id, path) => ytDlp.ytDlpPlayDownload(id, path),
    navigate: navigateFromCommandPalette,
    fileNotFound: () => showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] }),
  })
}

async function playDownloadFromHomeWidget(id) {
  const [{ ytDlp }, { playDownloadedFile, refreshDownloadRecords }] = await Promise.all([
    import('./helpers/ytDlp'),
    import('./helpers/downloadPlayback')
  ])
  return playDownloadedFile(id, null, {
    refreshDownloads: () => refreshDownloadRecords(ytDlp, store),
    playNative: (id, path) => ytDlp.ytDlpPlayDownload(id, path),
    navigate: ({ state, ...route }) => openInternalPath({ ...route, title: state?.tabTitle }),
    fileNotFound: () => showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] }),
  })
}

function goHistoryFromCommandPalette(offset) {
  if (usesLogicalTabs) {
    return navigation.go(presentedTabId.value, offset)
  }
  return router.go(offset)
}

const ANDROID_EXIT_PROMPT_VALUES = ['quit', 'cancel', 'neverAskAgain']
const androidExitPromptNames = computed(() => [
  t('Close Confirmation.Quit'),
  t('Cancel'),
  t('Close Confirmation.Never Ask Again')
])

async function requestAndroidAppExit() {
  if (!store.getters.getConfirmCloseApp) {
    await exitAndroidApp()
    return
  }

  showAndroidExitPrompt.value = true
}

/** @param {'quit' | 'cancel' | 'neverAskAgain' | null} option */
async function handleAndroidExitPromptAnswer(option) {
  showAndroidExitPrompt.value = false
  if (option === 'neverAskAgain') {
    await store.dispatch('updateConfirmCloseApp', false)
  }
  if (option === 'quit' || option === 'neverAskAgain') {
    await exitAndroidApp()
  }
}

function getAndroidBackTarget() {
  const modalDialog = [...document.querySelectorAll('dialog:modal')].at(-1)
  const settingsWindow = settingsWindowOpen.value ? document.querySelector('.settingsWindow') : null
  const openDialog = [...document.querySelectorAll('dialog[open]')].at(-1)
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : document
  const prompt = [...document.querySelectorAll('.prompt:not([inert])')].at(-1)
  const phoneSearch = document.querySelector('.topNav.phoneSearchOpen')
  const phoneTabDialog = document.querySelector('.capacitorPhoneTabDialog')
  const tabTarget = phoneTabDialog?.contains(focused) ? focused : phoneTabDialog
  const searchTarget = phoneSearch?.contains(focused) ? focused : phoneSearch
  // Color pickers in settings are teleported out of the window they belong to.
  const colorPicker = document.querySelector('.colorPickerPopover')
  const colorPickerTarget = colorPicker?.contains(focused) ? focused : colorPicker
  // Focused popups inside a prompt or settings close before their window.
  const promptTarget = prompt?.contains(focused) ? focused : prompt
  return colorPickerTarget ?? modalDialog ?? promptTarget ?? (settingsWindow?.contains(focused) ? focused : settingsWindow) ?? openDialog ?? tabTarget ?? searchTarget ?? focused
}

async function handleAndroidBack() {
  // A remote's Back releases a slider before it closes the view around it.
  if (deactivateActiveRangeInput()) return
  if (mobileContextLink.value !== null || mobileContextActions.value !== null) {
    backMobileContextMenu()
    return
  }

  const sideNavShown = isSideNavBackTarget()
  const hadOpenLayer = hasVisibleGamepadLayer() || sideNavShown
  const target = getAndroidBackTarget()
  const escapeEvent = new KeyboardEvent('keydown', {
    key: 'Escape',
    code: 'Escape',
    bubbles: true,
    cancelable: true,
  })

  if (sideNavShown) {
    closeSideNav()
    return
  }
  if (!target.dispatchEvent(escapeEvent) || hadOpenLayer) {
    return
  }
  if (document.fullscreenElement !== null) {
    await document.exitFullscreen()
    return
  }

  const tabId = presentedTabId.value
  if (tabId && store.getters.getTabHistoryState(tabId).canGoBack) {
    await navigation.back(tabId)
    return
  }

  await requestAndroidAppExit()
}

function shouldInterceptAndroidBack() {
  const tabId = presentedTabId.value
  return Boolean(store.getters.getConfirmCloseApp ||
    (tabId && store.getters.getTabHistoryState(tabId).canGoBack) ||
    isSideNavShown() || settingsWindowOpen.value || isAnyPromptOpen.value ||
    mobileContextLink.value || mobileContextActions.value ||
    document.fullscreenElement || document.querySelector('.ftVideoPlayer.fullWindow, dialog[open], .topNav.phoneSearchOpen, .iconDropdown, [data-gamepad-active]') ||
    hasVisibleGamepadLayer())
}

/** Narrow layouts show the bottom navigation bar instead of the drawer. */
function isSideNavShown() {
  return isSideNavOpen.value && window.matchMedia('(width > 680px)').matches
}

/** Back closes the side nav only when no layer is open above it. */
function isSideNavBackTarget() {
  return isSideNavShown() && !isAnyPromptOpen.value && !settingsWindowOpen.value &&
    !mobileContextLink.value && !mobileContextActions.value && !document.querySelector('dialog[open]') &&
    !getAndroidBackPopup(document.activeElement ?? document.body)
}

/** @param {Element} target */
function getAndroidBackPopup(target) {
  const popup = target.closest?.('[data-settings-escape-scope], .iconDropdown, .colorPickerPopover, .contextMenu')
  if (popup) return popup
  const id = target.closest?.('[aria-expanded="true"][aria-controls]')?.getAttribute('aria-controls')
  const controlled = id ? document.getElementById(id) : null
  // Disclosure buttons also control panels, which Back does not close.
  return controlled?.matches('[role="listbox"], [role="menu"], [role="dialog"]') ? controlled : null
}

function getAndroidBackPreview() {
  if (mobileContextLink.value || mobileContextActions.value) {
    return mobileLinkActionsRef.value ? getAndroidBackSheet(mobileLinkActionsRef.value) : null
  }
  if (isSideNavBackTarget()) {
    const drawer = document.querySelector('.sideNav')
    if (!drawer) return null
    const overlay = useWatchSideNavOverlay.value
    return createAndroidBackDialogPreview(drawer, handleAndroidBack, isSideNavBackTarget, () => overlay
      ? [
          { transform: 'translateX(0)' },
          { transform: `translateX(${(isLocaleRightToLeft.value ? 1 : -1) * drawer.getBoundingClientRect().width}px)` }
        ]
      // The rail pushes the page, so it collapses like the button does.
      : [{ inlineSize: getComputedStyle(drawer).inlineSize }, { inlineSize: 'var(--desktop-nav-rail-width)' }])
  }
  const target = getAndroidBackTarget()
  // FtMobileSheet's bottom sheets sit in a modal dialog, which is the target.
  const bottomSheet = target.closest?.('[data-bottom-sheet]') ?? target.querySelector?.(':scope > .bottomSheetLayer > [data-bottom-sheet]')
  const sheet = getAndroidBackSheet(bottomSheet) ?? getAndroidBackSheet(target)
  if (sheet && !target.classList.contains('compactSheet')) return sheet
  const popup = getAndroidBackPopup(target)
  if (popup) {
    return createAndroidBackDialogPreview(popup, handleAndroidBack, () =>
      popup.isConnected && getAndroidBackPopup(getAndroidBackTarget()) === popup)
  }
  const dialog = target.closest?.('.settingsWindow, .prompt, dialog[open]')
  if (dialog && !target.closest?.('[aria-expanded="true"]')) {
    const nested = dialog.hasAttribute('data-android-back-nested')
    const isAvailable = () =>
      dialog.isConnected && dialog.hasAttribute('data-android-back-nested') === nested &&
      getAndroidBackTarget().closest?.('.settingsWindow, .prompt, dialog[open]') === dialog
    // Back returns to the dialog's previous view, which it uncovers like a page.
    if (nested) return getAndroidBackView(dialog)?.({ back: handleAndroidBack, isAvailable }) ?? null
    if (dialog.matches('.settingsWindow')) {
      // An opening morph owns the window. Ordinary Back closes it once the morph ends.
      if (store.getters.getSettingsWindowMorphing) return null
      // The gesture plays the morph into the header button, so closing must not replay it.
      return createAndroidBackDialogPreview(dialog, () => store.dispatch('hideSettingsWindow'), isAvailable, element =>
        getUtilityWindowCloseKeyframes(element, getSettingsWindowIconButton(store.getters.getSettingsWindowView)))
    }
    return createAndroidBackDialogPreview(dialog, handleAndroidBack, isAvailable)
  }
  const tabOverlay = target.closest?.('.capacitorPhoneTabOverlay')
  if (tabOverlay) {
    const isTarget = () => tabOverlay.isConnected && getAndroidBackTarget().closest?.('.capacitorPhoneTabOverlay') === tabOverlay
    const tabDialog = tabOverlay.querySelector('.capacitorPhoneTabDialog:not([inert]):not([data-closing-to-page])')
    // Back returns from tab history to open tabs inside the switcher.
    if (tabDialog?.hasAttribute('data-android-back-nested')) {
      return getAndroidBackView(tabDialog)?.({
        back: handleAndroidBack,
        isAvailable: () => isTarget() && tabDialog.isConnected && tabDialog.matches('[data-android-back-nested]:not([inert]):not([data-closing-to-page])')
      }) ?? null
    }
    const isClosing = () => isTarget() && !tabOverlay.querySelector('.capacitorPhoneTabDialog:is([inert], [data-android-back-nested], [data-closing-to-page])')
    if (!isClosing()) return null
    return createAndroidBackDialogPreview(tabOverlay, handleAndroidBack, isClosing, () => [
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: 'scale(0.94)' }
    ])
  }
  const search = target.closest?.('.topNav.phoneSearchOpen')
  const searchContainer = search?.querySelector('.searchContainer')
  if (searchContainer) {
    return createAndroidBackDialogPreview(searchContainer, handleAndroidBack, () =>
      searchContainer.isConnected && getAndroidBackTarget().closest?.('.topNav.phoneSearchOpen') === search, () => [
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: `translateX(${isLocaleRightToLeft.value ? -24 : 24}px)` }
    ])
  }
  const tabId = presentedTabId.value
  // Back closes the findbar before it changes history.
  if (!tabId || settingsWindowOpen.value || isAnyPromptOpen.value || findbarVisible.value || hasVisibleGamepadLayer() ||
    document.fullscreenElement || document.querySelector('dialog[open], .topNav.phoneSearchOpen')) return null
  return combineAndroidBackPreviews([
    getAndroidBackPlayer(tabId),
    getAndroidBackPage(tabId)?.({
      back: handleAndroidBack,
      isAvailable: () => presentedTabId.value === tabId && store.getters.getTabHistoryState(tabId).canGoBack
    })
  ])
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

function focusSearchFromCommandPalette() {
  window.dispatchEvent(new CustomEvent('opentubex:focus-search'))
}

function createWindowFromCommandPalette() {
  if (isElectron) {
    openInternalPath({
      path: landingPage.value,
      doCreateNewWindow: true
    })
    return
  }

  const url = new URL(window.location.href)
  url.hash = landingPage.value
  window.open(url.toString(), '_blank', 'noreferrer')
}

async function closeTabsFromCommandPalette() {
  const hasRemainingTabs = await closeShortcutTabs()
  if (!hasRemainingTabs) window.close()
}

function reloadTabsFromCommandPalette() {
  for (const tabId of getShortcutTabIds()) prepareAndReloadTab(tabId)
}

function runShortcutFromCommandPalette(shortcut) {
  nextTick(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', keyboardEventInitFromShortcut(shortcut)))
  })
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

  if (event.key === 'Escape' && (mobileContextLink.value || mobileContextActions.value)) {
    event.preventDefault()
    backMobileContextMenu()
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

  if (findbarVisible.value && handleFindbarNavigationShortcut(event)) {
    return
  }

  if (event.key === 'Escape' && isTabSwitcherActive()) {
    event.preventDefault()
    cancelTabSwitcher()
    return
  }

  if (findbarVisible.value && event.key === 'Escape') {
    event.preventDefault()
    closeFindbar()
    return
  }

  if (findbarVisible.value && event.key === 'Enter' && !isTypingTarget(event.target)) {
    event.preventDefault()
    findInPage(event.shiftKey)
    return
  }

  if (matchesKeyboardShortcut(event, shortcuts.SHOW_SHORTCUTS) && !isTypingTarget(event.target)) {
    event.preventDefault()
    store.dispatch(isKeyboardShortcutPromptShown.value && settingsWindowOpen.value
      ? 'hideSettingsWindow'
      : 'showKeyboardShortcutPrompt')
  }

  if (event.key === 'Tab' && !event.ctrlKey) {
    store.dispatch('showOutlines')
  }

  // Tab keyboard shortcuts, also for hardware keyboards with mobile tabs.
  // The mobile tab switcher and sheets are modal, so tabs stay put behind them.
  if (process.env.IS_ELECTRON || (isCapacitor && store.getters.getTabsEnabled && !isAnyPromptOpen.value)) {
    // Ctrl+1..9: Switch to tab by number
    if (matchesKeyboardShortcut(event, shortcuts.SWITCH_TO_TAB)) {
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
    if (process.env.IS_ELECTRON && matchesKeyboardShortcut(event, shortcuts.TOGGLE_TAB_ORIENTATION) && !isTypingTarget(event.target)) {
      event.preventDefault()
      cycleTabLayout()
      return
    }

    // Ctrl+T: New tab
    if (matchesKeyboardShortcut(event, shortcuts.NEW_TAB)) {
      event.preventDefault()
      store.dispatch('createTab', { makeActive: true })
      return
    }

    if (matchesKeyboardShortcut(event, shortcuts.NEW_INCOGNITO_TAB)) {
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
    if (matchesKeyboardShortcut(event, shortcuts.RESTORE_CLOSED_TAB)) {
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
    if (matchesKeyboardShortcut(event, shortcuts.NEXT_TAB)) {
      event.preventDefault()
      if (isCapacitor) store.dispatch('nextTab')
      else cycleTabSwitcher(1)
      return
    }

    // Ctrl+Shift+Tab: Previous tab
    if (matchesKeyboardShortcut(event, shortcuts.PREV_TAB)) {
      event.preventDefault()
      if (isCapacitor) store.dispatch('prevTab')
      else cycleTabSwitcher(-1)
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

/**
 * @param {string} query
 */
function highlightFindbarMatches(query) {
  clearFindbarHighlights()

  const walker = document.createTreeWalker(
    tabRuntimeRegistry.getRoot(presentedTabId.value) ?? document.body,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) => {
        if (
          isFindbarTextNode(node) ||
          isNonSearchableTextNode(node) ||
          isHiddenTextNode(node)
        ) {
          return NodeFilter.FILTER_REJECT
        }

        return NodeFilter.FILTER_ACCEPT
      }
    }
  )
  const normalizedQuery = query.toLocaleLowerCase()
  const ranges = []

  while (walker.nextNode()) {
    const node = walker.currentNode
    const text = node.textContent ?? ''
    const normalizedText = text.toLocaleLowerCase()
    let index = normalizedText.indexOf(normalizedQuery)

    while (index !== -1) {
      ranges.push({
        node,
        start: index,
        end: index + normalizedQuery.length
      })
      index = normalizedText.indexOf(normalizedQuery, index + normalizedQuery.length)
    }
  }

  const matches = ranges.map((rangeInfo) => {
    const range = document.createRange()
    range.setStart(rangeInfo.node, rangeInfo.start)
    range.setEnd(rangeInfo.node, rangeInfo.end)
    return range
  })

  findbarMatches = matches
  findbarMatchCount.value = matches.length
  paintFindbarHighlights()
  selectFindbarMatch(matches.length > 0 ? 0 : -1)
}

function clearFindbarHighlights() {
  window.CSS.highlights.delete('findbarmatch')
  window.CSS.highlights.delete('findbarmatchcurrent')
  findbarMatches = []
}

function paintFindbarHighlights() {
  const highlight = new window.Highlight(...findbarMatches)
  highlight.priority = 0
  window.CSS.highlights.set('findbarmatch', highlight)
}

/**
 * @param {number} index
 */
function selectFindbarMatch(index) {
  const matches = findbarMatches
  if (matches.length === 0) {
    findbarMatchIndex.value = 0
    findbarMatchCount.value = 0
    return
  }

  const nextIndex = (index + matches.length) % matches.length
  const currentMatch = matches[nextIndex]
  const currentHighlight = new window.Highlight(currentMatch)
  currentHighlight.priority = 1

  window.CSS.highlights.set('findbarmatchcurrent', currentHighlight)
  scrollFindbarMatchIntoView(currentMatch)

  findbarMatchIndex.value = nextIndex + 1
  findbarMatchCount.value = matches.length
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

/**
 * @param {Node} node
 * @returns {boolean}
 */
function isFindbarTextNode(node) {
  return node.parentElement?.closest('.findbar') != null
}

/**
 * @param {Node} node
 * @returns {boolean}
 */
function isNonSearchableTextNode(node) {
  return node.parentElement?.closest('datalist, input, option, optgroup, script, select, style, template, textarea') != null
}

/**
 * @param {Node} node
 * @returns {boolean}
 */
function isHiddenTextNode(node) {
  const element = node.parentElement
  if (element == null) {
    return true
  }

  const style = window.getComputedStyle(element)
  return style.display === 'none' ||
    style.visibility === 'hidden' ||
    element.closest('[aria-hidden="true"]') != null
}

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

/**
 * @param {number} index
 * @param {number} length
 * @returns {number}
 */
function wrapTabSwitcherIndex(index, length) {
  return (index + length) % length
}

function isTabSwitcherActive() {
  return tabSwitcherOpenTimer != null || tabSwitcherVisible.value
}

function loadTabSwitcherPreviews() {
  if (
    !showTabPreviews.value ||
    !process.env.IS_ELECTRON ||
    typeof window.ftElectron?.tabs?.getCachedPreviews !== 'function'
  ) {
    return
  }

  const requestId = ++tabSwitcherPreviewRequestId
  const tabIds = tabSwitcherTabs.value.map(tab => tab.id)
  tabSwitcherPreviewPending.value = Object.fromEntries(tabIds.map(tabId => [tabId, true]))

  window.ftElectron.tabs.getCachedPreviews(tabIds).then((previews) => {
    if (requestId !== tabSwitcherPreviewRequestId || !tabSwitcherVisible.value) {
      return
    }

    tabSwitcherPreviewUrls.value = Object.fromEntries(tabSwitcherTabs.value
      .map(tab => {
        const dataUrl = previews[tab.id]
        return [tab.id, typeof dataUrl === 'string' && dataUrl.length > 0 ? dataUrl : getTabVideoThumbnailUrl(tab)]
      })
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
  const avatarUrl = getTabAvatarUrl(tab) || getTabPreviewFallbackUrl(tab)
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

/**
 * @param {number} index
 */
function setTabSwitcherSelectedIndex(index) {
  tabSwitcherSelectedIndex.value = index
}

function activateTabSwitcherPointer() {
  tabSwitcherPointerActive.value = true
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
  if (!(switcher instanceof HTMLElement)) {
    return
  }

  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
    ? event.deltaX
    : event.deltaY

  if (delta === 0) {
    return
  }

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

/**
 * @param {{color?: string | null}} tab
 * @returns {Record<string, string | undefined>}
 */
function getTabSwitcherItemStyle(tab) {
  return {
    '--tab-switcher-accent-color': getTabAccentColor(tab.color) || undefined
  }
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
  store.dispatch('hideOutlines')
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
    makeActive: isCtrlOrCmdClick,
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

/** Ends a link menu request whose helpers are still loading, see `handleMobileLinkContextMenu` */

async function handleMobileLinkContextMenu(event) {
  if (event.target instanceof Element && event.target.closest('.ft-list-video') && !event.target.closest('.channelName')) return
  const link = getEventLink(event)
  if (!link) return

  event.preventDefault()
  event.stopPropagation()
  const request = ++mobileLinkContextRequest
  const [
    { getAppLinkUrl, getVideoLinkDetails, getVideoLinkMenuItems },
    { getChannelLinkDetails, getChannelLinkMenuItems },
    { findEnabledPlatformChannel }
  ] = await Promise.all([
    import('./helpers/youtube-link-context-menu'),
    import('./helpers/channel-context-menu'),
    import('./helpers/enabledPlatforms')
  ])
  // Navigating, closing, or another menu request while they loaded ends this one.
  if (request !== mobileLinkContextRequest) return
  const video = getVideoLinkDetails(link)
  if (video) {
    // The video's commands include opening, copying and sharing its link
    openMobileContextActions({
      title: video.title || link.textContent?.trim() || link.href,
      actions: getVideoLinkMenuItems(video, { t, locale }),
      source: link
    })
    lightHaptic()
    return
  }

  if (!mobileContextActions.value && !mobileContextLink.value) {
    mobileContextDockTheme.value = isInFullscreenDock(link)
    rememberMobileContextFocus()
  }
  const channel = getChannelLinkDetails(link, getAppLinkUrl(link.href))
  mobileContextActions.value = channel
    // The sheet copies the address of links to other sites itself
    ? { title: channel.name, actions: getChannelLinkMenuItems(channel, t, { copyLink: !channel.url }) }
    : null
  mobileContextLink.value = link
  mobileContextLinkPlatformChannel.value = findEnabledPlatformChannel(link.href, { anyHost: false })
  await nextTick()
  focusMobileLinkActions()
}

function closeVideoLinkDownloadPrompt() {
  videoLinkDownloadPrompt.value = null
}

/** @param {'yes' | 'no' | null} answer */
function answerChannelUnsubscribeConfirmation(answer) {
  channelUnsubscribeConfirmation.value.resolve(answer === 'yes')
  channelUnsubscribeConfirmation.value = null
}

function closeOwnedMobileContextMenu(event) {
  if (mobileContextActions.value?.actions === event.detail) closeMobileLinkActions()
}

watch(() => route.fullPath, closeMobileLinkActions)

function closeMobileLinkActions() {
  mobileLinkContextRequest++
  setMobileContextTriggerExpanded(mobileContextTrigger, false)
  mobileContextReturnFocus = mobileContextTrigger ?? mobileContextReturnFocus
  mobileContextTrigger = null
  mobileContextMenuPath.value = []
  mobileContextLink.value = null
  mobileContextLinkPlatformChannel.value = null
  mobileContextActions.value = null
}

/**
 * Up and Down move through the sheet's items, Left and Right through a quick
 * action row, and the inline-end arrow opens a submenu that the other leaves.
 * @param {KeyboardEvent} event
 */
function handleMobileContextKeydown(event) {
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const sheet = mobileLinkActionsRef.value
  if (!sheet) return
  event.preventDefault()
  // Like Tab, so a sheet opened by touch shows where focus moves.
  store.dispatch('showOutlines')
  const focused = document.activeElement instanceof HTMLElement && sheet.contains(document.activeElement)
    ? document.activeElement
    : null
  const rtl = document.body.dir === 'rtl'
  const forward = event.key === (rtl ? 'ArrowLeft' : 'ArrowRight')
  const backward = event.key === (rtl ? 'ArrowRight' : 'ArrowLeft')
  const row = focused?.closest('.mobileLinkQuickActionRow')
  if ((forward || backward) && !row) {
    if (forward && focused?.getAttribute('aria-haspopup') === 'menu') {
      const action = mobileContextMenuRows.value.find(item => item.label === focused.dataset.label)
      if (action) runMobileContextAction(action, { focusFirstItem: true })
    } else if (backward && mobileContextMenuStack.value.length > 1) {
      backMobileContextMenu()
    }
    return
  }
  const buttons = [...((forward || backward) ? row : sheet).querySelectorAll('button:enabled:not(.bottomSheetHandle)')]
  const index = focused ? buttons.indexOf(focused) : -1
  const step = event.key === 'ArrowUp' || backward ? -1 : 1
  const nextIndex = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? buttons.length - 1
      : index < 0 ? (step > 0 ? 0 : buttons.length - 1) : (index + step + buttons.length) % buttons.length
  buttons[nextIndex]?.focus()
}

async function backMobileContextMenu() {
  if (mobileContextMenuStack.value.length === 1) {
    closeMobileLinkActions()
    return
  }
  const triggerLabel = mobileContextMenuStack.value.at(-1).label
  mobileContextMenuPath.value = mobileContextMenuPath.value.slice(0, mobileContextMenuStack.value.length - 2)
  await nextTick()
  mobileLinkActionsRef.value?.querySelector(`[role="menuitem"][data-label="${CSS.escape(triggerLabel)}"]:not(:disabled)`)?.focus({ preventScroll: true })
}

async function runMobileContextAction(action, { focusFirstItem = false } = {}) {
  if (action.enabled === false) return
  if (action.submenu) {
    mobileContextMenuPath.value = [...mobileContextMenuStack.value.slice(1).map(level => level.label), action.label]
    await nextTick()
    const sheet = mobileLinkActionsRef.value
    const target = (focusFirstItem && sheet?.querySelector('.mobileLinkActionsContent button:enabled')) ||
      sheet?.querySelector('.mobileLinkActionsBack')
    target?.focus({ preventScroll: true })
    return
  }
  closeMobileLinkActions()
  return action.run()
}

async function copyMobileContextLink() {
  const url = mobileContextLinkCopyUrl.value
  if (!url) return

  closeMobileLinkActions()
  await copyToClipboard(url)
}

async function shareMobileContextLink() {
  const url = mobileContextLinkCopyUrl.value
  if (!url) return

  closeMobileLinkActions()
  await shareLink(url)
}

async function openMobileContextLink(newTab) {
  const link = mobileContextLink.value
  if (!link) return

  const href = link.href
  // The channel name the sheet found for a link that doesn't name its page
  const channelName = mobileContextActions.value?.title
  const title = getLinkTabTitle(link) ?? channelName ?? undefined
  closeMobileLinkActions()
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
  const lazyLoad = isUnloadedBackgroundTabClick(event)

  if (isYoutubeLink) {
    handleYoutubeLink(href, {
      doCreateNewWindow,
      doCreateNewTab,
      isMiddleClick,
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
        navigation.push(sourceTabId, { path: route.path, query: route.query })
      } else {
        openInternalPath({
          ...route,
          title: getLinkTabTitle(link) ?? undefined,
          doCreateNewWindow,
          doCreateNewTab,
          makeActive: !isMiddleClick,
          lazyLoad,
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
  isMiddleClick = false,
  lazyLoad = false,
  title = undefined,
  tabId = null,
  morphFrom = null
} = {}) {
  // The viewer can switch tabs while the link resolves, so the link stays with the tab it came from
  const sourceTabId = tabId ?? (navigation ? navigation.getPresentedTabId() : null)
  const incognito = store.getters.getTabIncognito(sourceTabId)
  const result = await store.dispatch('getYoutubeUrlInfo', tabId ? { url: href, tabId } : href)
  // Middle clicks should open tabs in background (not make them active)
  const makeActive = !isMiddleClick
  const openPath = (options) => {
    if (navigation && sourceTabId && !options.doCreateNewWindow && !options.doCreateNewTab) {
      // A closed source tab opens nothing
      return navigation.push(sourceTabId, {
        path: options.path,
        query: options.query,
        state: options.title ? { tabTitle: options.title } : undefined
      })
    }
    return openInternalPath({ ...options, lazyLoad, incognito, morphFrom })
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
  if (!info || ['invalid_url', 'unknown'].includes(info.urlType) || (info.urlType === 'video' && !/^[\w-]{11}$/.test(info.videoId))) {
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

async function enableCapacitorIntegrations() {
  const openUrl = async url => {
    if (!url) return
    await startupTabsReady
    // Android notifications wrap their link, so it opens in a new tab like the notification list's.
    const notificationUrl = getNotificationOpenUrl(url)
    const doCreateNewTab = notificationUrl != null
    if (doCreateNewTab) url = notificationUrl
    if (isSyncServerOidcCallbackUrl(url)) {
      // The browser stays open over the app on iOS.
      if (Capacitor.getPlatform() === 'ios') Browser.close().catch(() => {})
      store.dispatch('receiveSyncServerOidcCallback', url)
      return
    }
    // The iOS share extension opens the app to run the actions it queued,
    // which the app reads when it becomes active, see appShareActions.
    if (/^opentubex(?:-nightly)?:\/\/share\/?$/.test(url)) return
    const widgetPage = getHomeWidgetPage(url)
    if (widgetPage) {
      if (widgetPage.route?.settings) {
        if (supportsYtDlp) await store.dispatch('showSettingsWindow', widgetPage.route.settings)
        return
      }
      await store.dispatch('hideSettingsWindow')
      if (widgetPage.downloadId !== undefined) {
        if (supportsYtDlp) await playDownloadFromHomeWidget(widgetPage.downloadId)
        return
      }
      if (widgetPage.route) return openInternalPath(widgetPage.route)
      const focusSearch = () => {
        if (document.getElementById('app')?.inert) {
          // The startup splash keeps the app inert until it is hidden.
          document.addEventListener('startup-splash-hidden', focusSearch, { once: true })
        } else {
          window.dispatchEvent(new CustomEvent('opentubex:focus-search'))
        }
      }
      // A cold start opens the URL before the top navigation is mounted, and
      // open prompts make it inert, so its search cannot take focus yet.
      const canFocusSearch = () => dataReady.value && !isAnyPromptOpen.value
      if (canFocusSearch()) {
        focusSearch()
      } else {
        const stop = watch(canFocusSearch, ready => {
          if (!ready) return
          stop()
          // Let the update render and mount the top navigation first.
          nextTick(focusSearch)
        })
      }
      return
    }
    // iOS URL handling can remove the embedded protocol's colon.
    const target = url.replace(/^opentubex(?:-nightly)?:(?:\/\/)?/, '').replace(/^(https?)\/\//, '$1://')
    if (supportsYtDlp && shouldOpenExternalMediaUrl(target, store.getters.getCurrentInvidiousInstanceUrl)) {
      const mediaUrl = new URL(target)
      // Android intent filters cannot require Facebook's video ID query parameter.
      if ((mediaUrl.hostname === 'facebook.com' || mediaUrl.hostname.endsWith('.facebook.com')) &&
        /^\/watch\/?$/.test(mediaUrl.pathname) && !/^\d+$/.test(mediaUrl.searchParams.get('v') ?? '')) {
        return handleExternalLink(target)
      }
      await store.dispatch('hideSettingsWindow')
      const opening = openExternalMedia(target, doCreateNewTab)
      if (!doCreateNewTab) return opening
      // A new tab is presented once it mounts, and on a cold start tabs mount
      // only after this setup returns. Like YouTube links, do not wait for it.
      opening.catch(error => console.error('Failed to open a notification link', error))
      return
    }
    return handleYoutubeLink(target, { doCreateNewTab })
  }
  const backButtonHandlePromise = Capacitor.getPlatform() === 'android'
    ? CapacitorApp.addListener('backButton', handleAndroidBack)
    : Promise.resolve(null)
  const isAndroidPlatform = Capacitor.getPlatform() === 'android'
  // Register independent Capacitor plugin listeners concurrently instead of
  // serializing each bridge round-trip before the first frame renders.
  let launchUrl = null
  let retainedLaunchUrl = null
  let receivedAppState = false
  let backgroundStateTimeout = null
  let appStateVersion = 0

  // The listener also receives the launch URL, which it retains until the app
  // subscribes. Open it once, since notification links open a new tab each time.
  const urlHandlePromise = CapacitorApp.getLaunchUrl().then(result => {
    launchUrl = result?.url
    retainedLaunchUrl = launchUrl
    return CapacitorApp.addListener('appUrlOpen', ({ url }) => {
      if (retainedLaunchUrl && url === retainedLaunchUrl) {
        retainedLaunchUrl = null
        return
      }
      // A link tapped during the setup below replaces the launch URL it opens at
      // its end. Sign-in callbacks are not destinations, so they neither replace
      // the launch URL nor get replaced.
      if (!isSyncServerOidcCallbackUrl(url) && !isSyncServerOidcCallbackUrl(launchUrl)) launchUrl = null
      retainedLaunchUrl = null
      openUrl(url)
    })
  })

  const [
    backButtonHandle,
    removeAndroidBack,
    urlHandle,
    shortcutHandle,
    removeReminderActions,
    removeMediaActions,
    appStateHandle,
    appState,
  ] = await Promise.all([
    backButtonHandlePromise,
    isAndroidPlatform
      ? initializeAndroidBack({
          back: handleAndroidBack,
          getPreview: getAndroidBackPreview,
          shouldIntercept: shouldInterceptAndroidBack
        }).catch(error => {
          console.error('Unable to enable predictive back', error)
          return null
        })
      : Promise.resolve(null),
    urlHandlePromise,
    AppShortcuts.addListener('click', async ({ shortcutId }) => {
      // A shortcut that launched the app arrives before the saved tabs are
      // restored, which would replace the page it opens.
      await startupTabsReady
      if (shortcutId === 'downloads') {
        await store.dispatch('showSettingsWindow', 'downloads')
        return
      }
      const path = getAppShortcutPath(shortcutId)
      if (!path) return
      if (shortcutId === 'refreshSubscriptions') requestSubscriptionFeedRefresh()
      await store.dispatch('hideSettingsWindow')
      await openInternalPath({ path })
    }),
    initializeCapacitorLiveReminderActions(async (videoId) => {
      await startupTabsReady
      handleYoutubeLink(`https://www.youtube.com/watch?v=${videoId}`, { doCreateNewTab: true })
    }, showInAppNotification),
    addAndroidMediaSessionActionListener(({ action, ...details }) => {
      tabMediaCoordinator.dispatchAction(action, details)
    }),
    CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isAndroidPlatform) setAndroidAppActive(isActive)
      receivedAppState = true
      appStateVersion += 1
      const version = appStateVersion
      playbackScreenWake?.setAppActive(isActive)
      clearTimeout(backgroundStateTimeout)
      if (isAndroidPlatform && !isActive) {
        // The launcher briefly stops the PiP Activity while returning to its
        // existing task. Do not hide or pause playback for that handoff.
        const checkBackgroundState = async () => {
          if (await isAndroidLauncherReturnInProgress()) {
            if (version === appStateVersion) {
              backgroundStateTimeout = setTimeout(checkBackgroundState, 10_000)
            }
            return
          }
          const state = await CapacitorApp.getState().catch(() => ({ isActive: false }))
          if (version !== appStateVersion || state.isActive) return
          setAndroidAppVisible(false)
          if (shouldPauseAndroidPlaybackOnAppStateChange(
            false,
            store.getters.getContinuePlaybackWhenScreenIsLocked
          )) tabMediaCoordinator.pauseAll()
        }
        backgroundStateTimeout = setTimeout(checkBackgroundState, 250)
        return
      }
      setAndroidAppVisible(isActive)
      if (shouldPauseAndroidPlaybackOnAppStateChange(
        isActive,
        store.getters.getContinuePlaybackWhenScreenIsLocked
      )) tabMediaCoordinator.pauseAll()
    }),
    urlHandlePromise.then(() => CapacitorApp.getState().catch(() => ({ isActive: true }))),
  ])

  let disposed = false
  let stopShortcutUpdates = () => {}
  let stopHomeWidgetUpdates = () => {}
  let stopMediaButtonSetting = () => {}
  whenStartupSplashHidden(() => {
    if (disposed) return
    stopShortcutUpdates = watch(locale, () => {
      const shortcuts = createAppShortcuts({
        refreshSubscriptions: t('Feed.Refresh Feed', { subscriptionName: t('Subscriptions.Subscriptions') }),
        userplaylists: t('Playlists'),
        history: t('History.History'),
        downloads: t('Settings.Download Settings.Download Settings'),
      })
      AppShortcuts.set({ shortcuts: supportsYtDlp ? shortcuts : shortcuts.filter(shortcut => shortcut.id !== 'downloads') }).catch(error => console.error('Failed to update app shortcuts', error))
    }, { immediate: true })
    stopHomeWidgetUpdates = syncHomeWidgets(store, watch)
    stopMediaButtonSetting = watch(
      () => store.getters.getIgnoreHeadphoneControls,
      setAndroidMediaButtonsIgnored,
      { immediate: true }
    )
  })
  const handleTaskRemoved = () => tabMediaCoordinator.pauseAll()
  window.addEventListener('opentubex:android-task-removed', handleTaskRemoved)
  if (!receivedAppState) {
    if (isAndroidPlatform) setAndroidAppActive(appState.isActive)
    playbackScreenWake?.setAppActive(appState.isActive)
    setAndroidAppVisible(appState.isActive)
  }
  retainedLaunchUrl = null
  if (launchUrl) await openUrl(launchUrl)

  return () => {
    disposed = true
    clearTimeout(backgroundStateTimeout)
    stopShortcutUpdates()
    stopHomeWidgetUpdates()
    shortcutHandle.remove()
    backButtonHandle?.remove()
    removeAndroidBack?.()
    urlHandle.remove()
    appStateHandle.remove()
    window.removeEventListener('opentubex:android-task-removed', handleTaskRemoved)
    playbackScreenWake?.setAppActive(false)
    setAndroidAppActive(null)
    setAndroidAppVisible(null)
    removeReminderActions()
    removeMediaActions()
    stopMediaButtonSetting()
  }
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
      transformedURL.pathname = `/feed/${pathParts[1]}`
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
