// @ts-check
// Everything around the pages: tabs, navigation, links, search, notifications,
// overlays, and what the app tells the core about its own state.
import { effectScope, onScopeDispose, shallowRef, watch } from 'vue'
import { KeyboardShortcuts } from '../../constants'
import { useDigitalWellbeing } from '../../renderer/composables/useDigitalWellbeing'
import { useManagedExternalSoftware } from '../../renderer/composables/useManagedExternalSoftware'
import { isAppHidden, setAndroidAppActive, setAndroidAppVisible } from '../../renderer/helpers/appVisibility.js'
import { isAndroidBackgroundRenderer } from '../../renderer/helpers/androidBackgroundSync'
import { runAppExitTasks } from '../../renderer/helpers/appExit.js'
import { startPlayerScriptRefresh } from '../../renderer/helpers/api/playerScriptRefresh'
import { initializeAppShareActions } from '../../renderer/helpers/appShareActions'
import { syncHomeWidgets } from '../../renderer/helpers/homeWidgets'
import { getConnectionState, retryWaitingRequestsVisibly } from '../../renderer/helpers/networkRecovery'
import { holdPageGesture } from '../../renderer/helpers/pageGestures'
import { markTutorialCompleted } from '../../renderer/helpers/tutorialState.js'
import { setEnabledPlatforms } from '../../renderer/helpers/enabledPlatforms'
import { profileMenuDescription } from '../../renderer/helpers/profileSwitching'
import { canChooseLocalFiles } from '../../renderer/platform/localFiles'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { reportOutdatedWebViewStart, scheduleDonationNotice } from '../../renderer/startup/startupNotices'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { PLATFORM_ICONS, PLATFORM_METADATA } from '../../platforms/routes'
import { loadLibrary, start } from '../boot.js'
import { defineSlices } from '../slices.js'
import { emit } from '../transport.js'
import { iconName, respondToCore } from '../shell/app.js'
import { paletteApi } from '../shell/commandPalette.js'
import { linkApi } from '../shell/links.js'
import { navigationApi, navigationSlices } from '../shell/navigation.js'
import { notificationApi, notificationSlices, startNotifications } from '../shell/notifications.js'
import { quickSettingApi, quickSettingSlices } from '../shell/quickSettings.js'
import { searchApi, searchSlices } from '../shell/search.js'
import { observeConnection, statusApi, statusSlices, watchSyncErrors } from '../shell/status.js'
import { tabApi, tabSlices } from '../shell/tabs.js'
import { startToasts, toastApi } from '../shell/toasts.js'
import { startUpdates, updateApi, updateSlices } from '../shell/updates.js'

/** @type {any} */
const t = i18n.global.t
const HOUR_MS = 60 * 60 * 1000

/** Store actions that open or close the settings window, which the app owns. */
const SETTINGS_WINDOW_ACTIONS = new Set([
  'showSettingsWindow', 'showSettingsViewFromSettings', 'openSettingsWindowFromIcon', 'toggleSettingsWindow',
  'restoreSettingsWindow', 'hideSettingsWindow', 'closeSettingsWindowToIcon', 'showKeyboardShortcutPrompt',
])
/** Prompts of other areas that shared code opens through the store, by their name in OverlayRegistry.kt. */
const STORE_OVERLAYS = {
  addToPlaylist: 'getShowAddToPlaylistPrompt',
  createPlaylist: 'getShowCreatePlaylistPrompt',
  openFile: 'getShowOpenFilePrompt',
  searchFilters: 'getShowSearchFilters',
}
/** @type {Record<string, () => unknown>} */
const CLOSE_OVERLAY = {
  addToPlaylist: () => store.dispatch('hideAddToPlaylistPrompt'),
  createPlaylist: () => store.commit('setShowCreatePlaylistPrompt', false),
  openFile: () => store.commit('setShowOpenFilePrompt', false),
  searchFilters: () => store.dispatch('hideSearchFilters'),
}

if (!isAndroidBackgroundRenderer) {
  // The app loads this page while it shows, and tells when that changes. The
  // page itself always counts as visible.
  setAndroidAppActive(true)
  setAndroidAppVisible(true)
}

/** The app asks for its prompts before the library is read. */
const wellbeing = shallowRef(/** @type {ReturnType<typeof useDigitalWellbeing> | null} */ (null))
let showsSyncSettings = false
/** @type {(() => void) | null} */
let releaseGesture = null

function followSettingsWindow() {
  store.subscribeAction({
    after: ({ type }) => {
      if (!SETTINGS_WINDOW_ACTIONS.has(type)) return
      const { settingsWindowOpen, settingsWindowView, settingsWindowReturnView, settingsWindowSectionRequest, isKeyboardShortcutPromptShown } = store.state.utils
      emit('settingsWindow', {
        isOpen: settingsWindowOpen,
        view: isKeyboardShortcutPromptShown ? 'shortcuts' : settingsWindowView,
        returnsToSettings: settingsWindowReturnView !== null,
        section: settingsWindowSectionRequest?.section ?? null,
        subpage: settingsWindowSectionRequest?.subpage ?? null,
      })
      if (settingsWindowSectionRequest !== null) store.commit('setSettingsWindowSection', null)
    },
  })
}

function followOverlays() {
  for (const [name, getter] of Object.entries(STORE_OVERLAYS)) {
    store.watch(() => store.getters[getter], isOpen => emit('overlay', { name, isOpen: isOpen === true }))
  }
}

/** Removes what the user's retention settings no longer keep, every hour. */
function startRetention() {
  for (const [getter, action] of [
    ['getHistoryRetentionDays', 'removeHistoryOlderThan'],
    ['getSearchHistoryRetentionDays', 'removeSearchHistoryOlderThan'],
  ]) {
    watch(() => Number(store.getters[getter]), (days, _previous, onCleanup) => {
      if (!Number.isInteger(days) || days < 1) return
      const timer = setInterval(() => store.dispatch(action, days), HOUR_MS)
      onCleanup(() => clearInterval(timer))
    }, { immediate: true })
  }
}

/** @type {Promise<void> | null} */
let started = null

/** Starts what the first screen does not need, once the library is read. */
async function startServices() {
  startToasts()
  observeConnection()
  followSettingsWindow()
  followOverlays()
  watchSyncErrors(() => showsSyncSettings)
  startNotifications().catch(error => console.error('Failed to start the notification center', error))
  await loadLibrary()
  effectScope(true).run(() => {
    startRetention()
    wellbeing.value = useDigitalWellbeing({ t, locale: i18n.global.locale })
    useManagedExternalSoftware({ store, t, showProgressStartToast: /** @type {any} */ ({ value: false }) }).startManagedExternalSoftware()
    onScopeDispose(syncHomeWidgets(store, watch))
  })
  await start()
  startUpdates()
  scheduleDonationNotice(store, t, updateApi['shell.openDonatePage'])
  startPlayerScriptRefresh({
    // Android can keep the page running for a background refresh.
    shouldRefresh: () => store.getters.getBackendPreference === 'local' && getConnectionState() !== 'offline' && !isAppHidden(),
    refresh: () => import('../../renderer/helpers/api/local').then(({ prepareLocalPlayerScript }) => prepareLocalPlayerScript()),
  })
  reportOutdatedWebViewStart()
  // Only the iOS share extension queues text to open.
  await initializeAppShareActions(async () => {})
}

defineSlices({
  ...navigationSlices,
  ...notificationSlices,
  ...quickSettingSlices,
  ...searchSlices,
  ...statusSlices,
  ...tabSlices,
  ...updateSlices,
  /** The app's keyboard shortcuts with the user's changes, by their path below `APP`. */
  'shell.shortcuts': () => {
    // The shared table changes in place, right before the setting does.
    const { keyboardShortcuts } = store.state.settings
    return keyboardShortcuts && Object.fromEntries(Object.entries(KeyboardShortcuts.APP).flatMap(([group, shortcuts]) =>
      Object.entries(shortcuts).map(([name, shortcut]) => [`${group}.${name}`, shortcut])))
  },
  /** Whether an app on the device lets the user choose files. */
  'shell.canOpenFiles': () => canChooseLocalFiles.value,
  /** The wellbeing prompt, and the grayscale filter of the whole app or its media. */
  'shell.wellbeing': () => {
    const active = wellbeing.value
    return {
      prompt: active?.prompt.value
        ? {
            title: active.promptContent.value.title,
            message: active.promptContent.value.message,
            options: active.promptContent.value.options.map((/** @type {any} */ option) => ({ ...option, icon: iconName(option.icon) })),
          }
        : null,
      grayscale: active?.grayscale.value ? store.getters.getGrayscaleScope : null,
    }
  },
  /** What a password-protected Invidious server needs with its pictures. */
  'shell.instanceAuthorization': () => {
    const { getCurrentInvidiousInstanceAuthorization: value, getCurrentInvidiousInstanceUrl: url } = store.getters
    return value ? { url, value } : null
  },
  'shell.tutorial': () => ({
    profileDescription: profileMenuDescription(store, t),
    supportsPlatforms: supportsYtDlp,
    platforms: supportsYtDlp
      ? PLATFORM_METADATA.map((/** @type {any} */ { id, name }) => ({
          id, name, icon: iconName(/** @type {any} */ (PLATFORM_ICONS)[id]), isEnabled: !store.getters.getDisabledPlatforms.includes(id),
        }))
      : [],
  }),
})

export const shellApi = {
  ...linkApi,
  ...navigationApi,
  ...notificationApi,
  ...paletteApi,
  ...quickSettingApi,
  ...searchApi,
  ...statusApi,
  ...tabApi,
  ...toastApi,
  ...updateApi,

  /** Answers a request of `askApp`. */
  'shell.respond': respondToCore,
  'shell.start': () => {
    started ??= startServices()
    return started
  },
  /**
   * Whether the activity is started, and whether the app counts as visible,
   * which allows for short returns through the launcher.
   * @param {{ active?: boolean, visible?: boolean }} input
   */
  'shell.visibility': ({ active, visible }) => {
    if (active !== undefined) setAndroidAppActive(active)
    if (visible !== undefined) setAndroidAppVisible(visible)
  },
  /**
   * The window events that shared code saves and syncs on.
   * @param {{ name: 'window-blur' | 'window-focus' | 'task-removed' }} input
   */
  'shell.windowEvent': ({ name }) => {
    window.dispatchEvent(new Event(`opentubex:android-${name}`))
  },
  /** TV boxes that run plain Android are recognized by their remote. */
  'shell.remoteUsed': () => store.commit('setTelevision', true),
  /**
   * The page follows a finger, so publishing refreshed feeds and the like waits.
   * @param {{ held: boolean }} input
   */
  'shell.holdGestures': ({ held }) => {
    releaseGesture?.()
    releaseGesture = held ? holdPageGesture() : null
  },
  /** Finishes writes before the app ends, for two seconds at most. */
  'shell.exit': runAppExitTasks,
  'shell.retryConnection': retryWaitingRequestsVisibly,
  /**
   * The state of the settings window, which the app owns.
   * @param {{ isOpen: boolean, view?: string | null, showsSync?: boolean }} input
   */
  'shell.settingsWindow': ({ isOpen, view = null, showsSync = false }) => {
    showsSyncSettings = isOpen && showsSync
    store.commit('setSettingsWindowView', view)
    store.commit('setSettingsWindowMinimized', false)
    store.commit('setSettingsWindowOpen', isOpen)
  },
  'shell.openFile': () => store.commit('setShowOpenFilePrompt', true),
  /** @param {{ name: string }} input a prompt that the user closed */
  'shell.closeOverlay': ({ name }) => CLOSE_OVERLAY[name]?.(),
  /** @param {{ value: string | null }} input */
  'shell.answerWellbeing': ({ value }) => wellbeing.value?.handlePromptAnswer(value),
  /** Whether this installation is new, and has not seen the introduction yet. */
  'shell.showsTutorial': async () => (await start()).showTutorial === true,
  /** Notices wait until the introduction is closed. */
  'shell.openedTutorial': () => store.commit('setTutorialStep', 0),
  'shell.completeTutorial': () => {
    store.commit('setTutorialStep', null)
    markTutorialCompleted()
  },
  /** @param {{ ids: string[] }} input */
  'shell.setPlatforms': ({ ids }) => setEnabledPlatforms(ids),
}
