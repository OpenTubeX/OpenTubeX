import { createDefaultSettings, resolveDefaultLandingPage } from '../../../settingsDefaults.js'
import { startsOnTelevision } from '../../helpers/television'
import { getTransferableSettings } from '../../../nonTransferableSettings.js'
import { NON_SYNCABLE_SETTINGS, SHARED_ONLY_SETTINGS, settingTraits } from '../../../settingTraits.js'
import { getApiOrder, splitInvidiousInstanceCredentials } from '../../../apiBackends.js'
import { normalizeMaterialSeedColor } from '../../../materialThemeConstants.js'
import { normalizeSignalAccentColor } from '../../../signalTheme.js'
import i18n, { loadLocale, rememberStartupLocale, setAITranslationCompletionsEnabled } from '../../i18n/index'
import { resolveSystemLocale } from '../../../systemLocale.js'
import { applyKeyboardShortcutOverrides, resolveLandingPage, sanitizeKeyboardShortcutOverrides, SyncEvents } from '../../../constants'
import { DBProfileHandlers, DBSettingHandlers, getDataScope } from '../../../datastores/handlers/index'
import * as datastoreApi from '../../../datastores/opentubex/api.js'
import { applySyncEvent } from '../../../datastores/opentubex/protocol.js'
import { SCOPED_SEEN_MARK_SETTINGS, seenMarksSettingId, shownSeenMarksSetting } from '../../../subscriptionSeenMarkSettings.js'
import { hashPassword } from '../../helpers/passwords'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { isTwitchPageEnabled, normalizeDisabledPlatforms } from '../../../disabledPlatforms.js'
import { ANDROID_PROXY_SETTING_KEYS, configureAndroidProxy, readAndroidProxySettings } from '../../helpers/androidProxy'
import { ensureAndroidLocalNetworkAccess } from '../../helpers/androidLocalNetwork'
import { setNativeAppLocale } from '../../helpers/nativeAppLocale'
import { getTabNavigationService } from '../../tabs/TabNavigationService'
import { getSystemLocale, showToast } from '../../helpers/utils'
import { normalizeTabBarPosition } from '../../constants/tabBarPosition'
import { setReducedMotionPreference } from '../../helpers/reducedMotion'
import { whenStartupSplashHidden } from '../../helpers/startupSplash'
import { applyCapacitorNotificationMode } from '../../helpers/liveReminders'
import { setAnimationSpeed } from '../../helpers/animationSpeed'
import { normalizeYouTubeCaptionLanguageCode } from '../../helpers/player/youtubeCaptionLanguages'
import { clearSeekHistories } from '../../helpers/player/seekHistory'
import { isIconPack, loadIconPack, setIconPack } from '../../icons/iconPackState'
import { resolveBaseTheme, resolveSystemTheme } from '../../../appearanceSettings.js'
import { resolveColor } from '../../helpers/colors.js'
import { normalizeAppFont } from '../../helpers/appFont.js'
import {
  LAST_USED_VERSION_SETTING_ID,
  TUTORIAL_AUDIENCE_SETTING_ID,
} from '../../helpers/tutorialState.js'
import { SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY } from '../../helpers/subscription-settings-sync'
import { PLAYLIST_PREFERENCES_SYNC_KEYS } from '../../helpers/playlist-preferences-sync'
import { CUSTOM_THEMES_SYNC_KEY } from '../../../customTheme.js'
import { emitCommentPinsChanged } from '../../helpers/sync-comment-pins.js'
import { SYNC_OPTION_REASONS } from '../../helpers/sync-server-scheduling.js'
import { normalizeQuickSettings } from '../../helpers/quickSettings.js'
import { normalizeFullscreenActions } from '../../helpers/fullscreenActions.js'
import { normalizeMediaNotificationButtons } from '../../helpers/mediaNotificationButtons.js'
import { normalizeFloatingMiniPlayerControls, normalizePhoneMiniPlayerControls } from '../../helpers/miniPlayerControls.js'
import { normalizeSubscriptionTabs } from '../../helpers/subscriptionTabs.js'
import { normalizeWatchPageLayout } from '../../helpers/watchPageLayout.js'
import { getShownControlBarButtons, normalizeControlBarButtons } from '../../helpers/controlBarButtons.js'
import { normalizeHiddenPlayerMenuControls, normalizePlayerMenuControls, withoutControlBarButtons } from '../../helpers/playerMenuControls.js'
import { createOptimisticSettingUpdater, createSavedSettingEditor, createSettingUpdateQueue, createSettingWriteTracker } from '../../helpers/settingUpdateQueue.js'
import { seenMarksState, withSeenMarkChanges } from '../../helpers/seenMarksState.js'
import { hasSeenMarkChanges } from '../../../seenMarks.js'
import { SEEN_VIDEO_MARKS } from '../../../subscriptionSeenVideos.js'
import { SEEN_POST_MARKS } from '../../../subscriptionSeenPosts.js'
import { RSS_FEED_SEEN_ITEM_MARKS } from '../../helpers/rssFeedSeenItems.js'
import { filterAvailableNavigationItems } from '../../../navigationAvailability.js'
import { normalizeNavigationItems } from '../../../navigationItems.js'
import { splitOutSettingValues, withSplitOutProfileSettings } from '../../../datastores/settingsMigrations.js'
import { migrateSyncServerUrl, migrateYouTubeAccount } from '../../helpers/settings-migrations.js'
import { setDiagnosticLogging } from '../../helpers/diagnostics.js'
import { setShowDaysInDurations } from '../../helpers/durationFormat.js'
import { setAlwaysUseGoogleVideoBackupServer } from '../../helpers/player/googleVideoFallback.js'
import { networkMetered } from '../../helpers/player/networkQualityLimit.js'
import {
  canHaveOwnSettings,
  changedProfileSettingEditTimeIds,
  collectProfileSettings,
  isProfileSettingsId,
  ownSettingsOf,
  planProfileSettingsOf,
  profileIdFromSettingsId,
  profileSettingEditTimeId,
  profileSettingsId,
  profileSettingsOf,
  settingEditedBetween,
  sharedSettingValue,
  syncedProfileSettingsOf,
  withReplacedSettings,
} from '../../../profileSettings.js'
import { isPlainObject } from '../../../sharedUtils.js'
import { withLock } from '../../helpers/locks.js'
import { areJsonValuesEqual } from '../../helpers/jsonValues.js'
export { sharedSettingValue } from '../../../profileSettings.js'
export { NON_TRANSFERABLE_SETTINGS } from '../../../settingTraits.js'

const CHANNEL_SETTINGS_SYNC_MIGRATION_SETTING = 'channelSettingsSyncMigration'
const CONTROL_BAR_BUTTONS_MIGRATION_SETTING = 'controlBarButtonsMigration'
const NAVIGATION_TWITCH_MIGRATION_SETTING = 'navigationTwitchMigration'
const NAVIGATION_NOTES_MIGRATION_SETTING = 'navigationNotesMigration'
const TUTORIAL_STATE_SETTING_IDS = new Set([
  LAST_USED_VERSION_SETTING_ID,
  TUTORIAL_AUDIENCE_SETTING_ID,
])

/*
 * Due to the complexity of the settings module in FreeTube, a more
 * in-depth explanation for adding new settings is required.
 *
 * The explanation will be written with the assumption that
 * the reader knows how Vuex works.
 *
 * And no, there's no need to read the entire wall of text.
 * We'll direct you where you need to go as we walk you through it.
 * Additionally, the text actually looks bigger than it truly is.
 * Each line has, at most, 72 characters.
 *
 ****
 * Introduction
 *
 * You can add a new setting in two different methods.
 *
 * The first method benefits from the auto-generation of
 * a getter, a mutation and a few actions related to the setting.
 * This method should be preferred whenever possible:
 * - `state`, initialized by `src/settingsDefaults.js`
 *
 * The last one DOES NOT feature any kind of auto-generation and should
 * only be used in scenarios that don't fall under the other 2 options:
 * - `customState`
 *
 ****
 * ASIDE:
 * The aforementioned "side effects" cover a large area
 * of interactions with other modules
 * A good example would be a setting that utilizes the Electron API
 * when its value changes.
 *
 ****
 * First and foremost, you have to understand what type of setting
 * you intend to add to the app.
 *
 * You'll have to select one of these three scenarios:
 *
 * 1) You just want to add a simple setting that does not actively
 *    interact with the Electron API, `localStorage` or
 *    other parts outside of the settings module.
 * -> Please consult the `state` section.
 *
 * 2) You want to add a more complex setting that interacts
 *    with other parts of the app and tech stack.
 * -> Please consult the `state` and `sideEffectHandlers` sections.
 *
 * 3) You want to add a completely custom state based setting
 *    that does not work like the usual settings.
 * -> Please consult the `state` and `customState` sections.
 *
 ****
 * `state`
 * This object contains settings that have NO SIDE EFFECTS.
 *
 * A getter, mutation and an action function is auto-generated
 * for every setting present in the `state` object.
 * They have the following format (exemplified with setting 'example'):
 *
 * Getter: `getExample` (gets the value from current state)
 * Mutation:
 *   `setExample`
 *     (takes a value
 *      and uses it to update the current state)
 * Action:
 *   `updateExample`
 *     (takes a value,
 *      saves it to the database
 *      and calls `setExample` with it)
 *
 ***
 * `sideEffectHandlers`
 * This object contains the side-effect handlers for settings that have SIDE EFFECTS.
 *
 * Each one of these settings must specify a handler,
 *   which should essentially be a callback of type
 *   `(store, value) => void` (the same as you would use for an `action`)
 *   that deals with the side effects for that setting
 *
 * NOTE: Example implementations of such handlers can be found
 * in the `sideEffectHandlers` object in case
 * the explanation isn't clear enough.
 *
 * All functions auto-generated for settings in `state`
 * (if you haven't read the `state` section, do it now),
 * are also auto-generated for settings in `sideEffectHandlers,
 * with a few key differences (exemplified with setting 'example'):
 *
 * - an additional action is auto-generated:
 *   - `triggerExampleSideEffects`
 *       (triggers the `handler` for that setting;
 *        you'll most likely never call this directly)
 *
 * - the behavior of `updateExample` changes a bit:
 *   - `updateExample`
 *       (saves value to the database,
 *        calls `triggerExampleSideEffects` and calls `setExample`)
 *
 ***
 * `customState`
 * This object contains settings that
 * don't linearly fall under the other two options.
 *
 * No auto-generation of any kind is performed
 * when a setting is added to `customState`
 *
 * You must manually add any getters, mutations and actions to
 * `customGetters`, `customMutations` and `customActions` respectively
 * that you find appropriate for that setting.
 *
 * NOTE:
 * When adding a setting to the `customState`,
 * additional consultation with the FreeTube team is preferred
 * to evaluate if it is truly necessary
 * and to ensure that the implementation works as intended.
 *
 ***
 * `SETTING_TRAITS` in `src/settingTraits.js`
 * These traits decide whether a setting is encrypted, exported,
 * shared by every profile and synced.
 *
 * When adding a new setting, it should be considered
 * whether this setting can be exported or not. For example, settings
 * that are OS or user specific like paths should not be exported.
 *
 ****
 * ENDING NOTES
 *
 * Only two more things that need mentioning.
 *
 * 1) It's perfectly fine to add extra functionality
 *    to the `customGetters`, `customMutations` and `customActions`,
 *    whether it's related to a setting or just serving as
 *    standalone functionality for the module
 *    (e.g. `grabUserSettings` (standalone action))
 *
 * 2) It's also possible to OVERRIDE auto-generated functionality by
 *    adding functions with the same identifier to
 *    the respective `custom__` object,
 *    but you must have an acceptable reason for doing so.
 ****
 */

// HELPERS
const capitalize = str => str.charAt(0).toUpperCase() + str.slice(1)
export const defaultGetterId = settingId => 'get' + capitalize(settingId)
const defaultMutationId = settingId => 'set' + capitalize(settingId)
export const defaultUpdaterId = settingId => 'update' + capitalize(settingId)
const defaultSideEffectsTriggerId = settingId =>
  'trigger' + capitalize(settingId) + 'SideEffects'
/*****/

const state = createDefaultSettings({
  supportsLocalApi: process.env.SUPPORTS_LOCAL_API,
  isElectron: process.env.IS_ELECTRON,
  isTelevision: startsOnTelevision,
  isWebos: process.env.IS_WEBOS,
})

// Keep a snapshot separate from Vuex's reactive state so settings can reliably
// be compared with and restored to their original values.
export const DEFAULT_SETTINGS = Object.freeze(structuredClone(state))

/** @type {Record<string, string[]>} The settings that newer versions added, with the message keys of their labels */
const NEW_SETTINGS = process.env.NEW_SETTINGS ?? {}

const runLocaleChange = createSettingUpdateQueue()

const TEXT_TRANSLATION_GETTERS = ['getEnableCommentTranslations', 'getEnableDescriptionTranslations', 'getEnablePostTranslations', 'getEnableLiveChatTranslations']

/**
 * Releases the language detector once none of comments, descriptions, posts and live chat offer translations,
 * and untranslated video text isn't limited to the languages the user reads.
 * @param {{ getters: Record<string, unknown> }} store
 * @param {boolean} value whether the changed setting needs the detector
 * @param {string} changedGetter the getter of the setting being changed, which still reports its old value
 */
function terminateUnusedTranslationLanguageDetector({ getters }, value, changedGetter) {
  if (value || TEXT_TRANSLATION_GETTERS.some(getter => getter !== changedGetter && getters[getter])) return
  const avoidTranslation = changedGetter === 'getAvoidTranslation' ? 'disabled' : getters.getAvoidTranslation
  const languages = changedGetter === 'getAvoidTranslationLanguages' ? 'all' : getters.getAvoidTranslationLanguages
  if (avoidTranslation !== 'disabled' && languages === 'readable') return
  import('../../helpers/comment-translations')
    .then(({ terminateCommentTranslationLanguageDetector }) => {
      // The setting is saved by now, and another one may need the detector again
      if (TEXT_TRANSLATION_GETTERS.some(getter => getters[getter]) ||
        (getters.getAvoidTranslation !== 'disabled' && getters.getAvoidTranslationLanguages === 'readable')) return
      terminateCommentTranslationLanguageDetector()
    })
    .catch(() => {})
}

// Whether this window asked the translation engine to keep models loaded
let keepsTranslationModelsLoaded = false

/**
 * Loads the language models that the user keeps loaded, once the app shows,
 * and releases them when device translation is no longer used.
 * @param {{ getters: Record<string, any> }} store
 */
function keepTranslationModelsLoaded({ getters }) {
  // Side effects run before the setting is committed, so it is read after that.
  whenStartupSplashHidden(() => queueMicrotask(() => {
    const keys = getters.getTranslationService === 'device' && Array.isArray(getters.getTranslationModelsKeptLoaded)
      ? getters.getTranslationModelsKeptLoaded
      : []
    // Most sessions never load the engine, which needs no release then.
    if (keys.length === 0 && !keepsTranslationModelsLoaded) return
    keepsTranslationModelsLoaded = keys.length > 0
    import('../../helpers/translation/deviceTranslation')
      .then(({ keepModelsLoaded }) => keepModelsLoaded(keys))
      .catch(error => console.error('Could not load the language models', error))
  }))
}

const sideEffectHandlers = {
  diagnosticLogging: (_store, value) => {
    setDiagnosticLogging(value === true)
  },

  alwaysUseBackupMediaServer: (_store, value) => {
    setAlwaysUseGoogleVideoBackupServer(value === true)
  },

  showDaysInDurations: (_store, value) => {
    setShowDaysInDurations(value === true)
  },

  useAiSlopList: ({ dispatch, getters }, value) => {
    if (!value) {
      dispatch('clearAiSlopList')
      return
    }

    // Defer parsing the cached list until the startup splash has revealed the
    // app; cards reactively apply it once loaded.
    // Side effects run before the setting is committed, so read it after that.
    whenStartupSplashHidden(() => queueMicrotask(() => {
      if (getters.getUseAiSlopList) dispatch('loadAiSlopList')
    }))
  },

  useAITranslationCompletions: (_store, value) => {
    return setAITranslationCompletionsEnabled(value)
  },

  enableCommentTranslations: (store, value) => terminateUnusedTranslationLanguageDetector(store, value, 'getEnableCommentTranslations'),
  enableDescriptionTranslations: (store, value) => terminateUnusedTranslationLanguageDetector(store, value, 'getEnableDescriptionTranslations'),
  enablePostTranslations: (store, value) => terminateUnusedTranslationLanguageDetector(store, value, 'getEnablePostTranslations'),
  enableLiveChatTranslations: (store, value) => terminateUnusedTranslationLanguageDetector(store, value, 'getEnableLiveChatTranslations'),
  avoidTranslation: (store, value) => terminateUnusedTranslationLanguageDetector(store,
    value !== 'disabled' && store.getters.getAvoidTranslationLanguages === 'readable', 'getAvoidTranslation'),
  avoidTranslationLanguages: (store, value) => terminateUnusedTranslationLanguageDetector(store,
    value === 'readable' && store.getters.getAvoidTranslation !== 'disabled', 'getAvoidTranslationLanguages'),
  translationService: store => keepTranslationModelsLoaded(store),
  translationModelsKeptLoaded: store => keepTranslationModelsLoaded(store),

  showVolumeBoostToggle: ({ commit }, value) => {
    // Turning the toggle back on must not resume an earlier boost
    if (!value) {
      commit('clearTabVolumeBoosts')
    }
  },

  showMonoAudioToggle: ({ commit }, value) => {
    // Turning the toggle back on must not resume earlier mono audio
    if (!value) {
      commit('clearTabMonoAudio')
    }
  },

  enableSeekHistory: (_store, value) => {
    // Turning seek history back on must not bring back earlier positions
    if (!value) {
      clearSeekHistories()
    }
  },

  showFamilyFriendlyOnly: ({ commit }) => {
    // Cached search results were requested with the previous restriction
    commit('setSessionSearchHistory', [])
  },

  backendPreference: ({ commit }) => {
    // Cached search results came from the previous backend
    commit('setSessionSearchHistory', [])
  },

  keyboardShortcuts: (_store, value) => {
    applyKeyboardShortcutOverrides(value)
  },

  reducedMotion: (store, value) => {
    setReducedMotionPreference(value)
  },

  notificationMode: (_store, value) => applyCapacitorNotificationMode(value),

  animationSpeed: (_store, value) => {
    setAnimationSpeed(value)
  },

  // Locale changes run in order, and one replaced while its locale loads is
  // skipped, so the last change wins.
  currentLocale: ({ dispatch }, value) => runLocaleChange('currentLocale', async isLatest => {
    const fallbackLocale = 'en-US'

    let targetLocale = value
    if (value === 'system') {
      const systemLocale = resolveSystemLocale(await getSystemLocale())

      if (systemLocale !== null) {
        targetLocale = systemLocale
      } else {
        // Go back to default value if locale is unavailable
        targetLocale = fallbackLocale
        // Translating this string isn't necessary
        // because the user will always see it in the default locale
        // (in this case, English (US))
        showToast({ message: `Locale not found, defaulting to ${fallbackLocale}`, icon: ['fas', 'circle-exclamation'] })
      }
    }

    // Always finish loading the English fallback before the app is ready.
    const loadPromises = [loadLocale(fallbackLocale)]

    // "es" is used as a fallback for "es-AR" and "es-MX"
    if (targetLocale === 'es-AR' || targetLocale === 'es-MX') {
      loadPromises.push(
        loadLocale('es')
      )
    }

    // "pt" is used as a fallback for "pt-PT" and "pt-BR"
    if (targetLocale === 'pt-PT' || targetLocale === 'pt-BR') {
      loadPromises.push(
        loadLocale('pt')
      )
    }

    if (targetLocale !== fallbackLocale) {
      loadPromises.push(
        loadLocale(targetLocale)
      )
    }

    await Promise.allSettled(loadPromises)

    if (!isLatest()) return
    i18n.global.locale.value = targetLocale
    rememberStartupLocale(targetLocale)
    // Native strings, such as home screen widgets, follow the same language.
    setNativeAppLocale(value === 'system' ? '' : targetLocale).catch(console.error)
    // Region names are only needed in Settings and Trending pickers, so load
    // them without blocking startup readiness.
    dispatch('getRegionData', targetLocale).catch(console.error)
  }),

  defaultInvidiousInstance: ({ commit, rootState }, value) => {
    // Servers with their own Invidious server always use it, even with synced settings
    if (value !== '' && !process.env.SELF_HOSTED_INVIDIOUS && rootState.invidious.currentInvidiousInstance !== value) {
      commit('setCurrentInvidiousInstance', value)
    }
  },

  enableWatchStats: ({ dispatch }, value) => {
    if (value) {
      whenStartupSplashHidden(() => {
        dispatch('grabWatchStats')
      })
    }
  },

  uiScale: (_, value) => {
    if (process.env.IS_ELECTRON) {
      window.ftElectron.setZoomFactor(value / 100)
    }
  },

  iconPack: async (_, value) => {
    const preferredPack = isIconPack(value) ? value : 'material'
    const preferred = await loadIconPack(preferredPack)
    // A newer selection, such as that of a profile switch, shows its own pack.
    if (preferred === 'applied' || preferred === 'superseded') {
      return preferredPack
    }

    const fallbackPack = preferredPack === 'material' ? 'remix' : 'material'
    const fallback = await loadIconPack(fallbackPack)
    if (fallback === 'applied') {
      return fallbackPack
    }
    if (fallback === 'superseded') {
      return preferredPack
    }

    throw new Error(`Unable to apply icon pack: ${value}`)
  },

  maxVideoPlaybackRate: ({ dispatch, state }, value) => {
    if (state.defaultPlayback > value) {
      dispatch('updateDefaultPlayback', value)
    }
  },

  showSkipSilenceButton: ({ dispatch }, value) => {
    if (!value) {
      dispatch('clearTabSkipSilence')
    }
  },

  // Session sync skips the tabs while they are off, so it catches up once they
  // are back on, after a sync that is still running and skipped them
  enableMobileTabs: async ({ dispatch, rootGetters, rootState }) => {
    // Side effects run before the new value is committed
    await Promise.resolve()
    if (!rootGetters.getTabsEnabled || !rootState.settings.syncServerEnabled) return
    dispatch('scheduleSyncServer', 'sessions')
    // Videos sent from other devices wait for tabs, also without session sync.
    // A refresh still running may have skipped them, so this one runs after it.
    dispatch('refreshSyncServerEvents', { fresh: true })
      .catch(error => console.error('Failed to open the videos sent while tabs were off', error))
  },
  tvLayout: (context) => sideEffectHandlers.enableMobileTabs(context),

  rememberTabNavigationHistory: (_, value) => {
    // Sync (or clear) the histories of already-open tabs right away,
    // so toggling doesn't require a navigation in every tab first.
    if (process.env.IS_ELECTRON) {
      getTabNavigationService().publishAllHistories(value === true)
    }
  },
}

const settingsWithSideEffects = Object.keys(sideEffectHandlers)

/**
 * Entries of the settings collection that hold the settings of channels and
 * playlists, by the sync option they sync with. The channels and playlists
 * remain the local source of truth.
 */
const ITEM_SETTINGS_SYNC_OPTIONS = new Map([
  [SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY, 'syncServerSyncSubscriptions'],
  ...PLAYLIST_PREFERENCES_SYNC_KEYS.map(key => [key, 'syncServerSyncPlaylists']),
])

export function isSettingSyncable(settingKey) {
  return ITEM_SETTINGS_SYNC_OPTIONS.has(settingKey) ||
    (Object.prototype.hasOwnProperty.call(state, settingKey) && !NON_SYNCABLE_SETTINGS.has(settingKey))
}

/**
 * The sync option a setting syncs with. The settings of channels and playlists
 * sync with them, and followed feeds and channels with the subscriptions, not
 * with the app settings.
 * @param {string} settingKey
 */
export function settingSyncOption(settingKey) {
  return ITEM_SETTINGS_SYNC_OPTIONS.get(settingKey) ?? settingTraits(settingKey).syncsWith ?? 'syncServerSyncSettings'
}

/**
 * The reason to schedule a sync with after an edit of a setting
 * @param {string} settingKey
 */
export function settingSyncReason(settingKey) {
  return SYNC_OPTION_REASONS[settingSyncOption(settingKey)]
}

export function isSettingSyncEnabled(settings, settingKey) {
  const excluded = Array.isArray(settings.syncServerSettingsExcluded)
    ? settings.syncServerSettingsExcluded
    : []
  return isSettingSyncable(settingKey) && !excluded.includes(settingKey)
}

/** The settings that sync with the sync options turned on in `settings` */
export function getSyncableSettingKeys(settings) {
  return Object.keys(state).filter(settingKey => {
    const { requires } = settingTraits(settingKey)
    return isSettingSyncEnabled(settings, settingKey) && Boolean(settings[settingSyncOption(settingKey)]) &&
      (requires === undefined || Boolean(settings[requires]))
  })
}

/**
 * Saves the edit time `update` returns for each of `settingIds`, for sync, or
 * removes it for `undefined`. Windows can edit different settings at once, so
 * it reads the saved times inside a lock they share.
 * @param {Function} commit
 * @param {string | string[]} settingIds
 * @param {(editedAt: number | undefined, settingId: string) => number | undefined} update
 * @returns {Promise<boolean>} whether the edit times were saved
 */
function updateSettingSyncTimestamp(commit, settingIds, update) {
  return runLockedSettingUpdate('syncServerSettingUpdatedAt', async () => {
    // Read the datastore, as the broadcast of another window's edit may still be on its way.
    const saved = await DBSettingHandlers.findValue('syncServerSettingUpdatedAt')
    const updatedAt = { ...(saved !== null && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}) }
    let changed = false
    for (const settingId of [settingIds].flat()) {
      const editedAt = update(updatedAt[settingId], settingId)
      if (editedAt === updatedAt[settingId]) continue
      changed = true
      if (editedAt === undefined) delete updatedAt[settingId]
      else updatedAt[settingId] = editedAt
    }
    if (!changed) return
    await DBSettingHandlers.upsert('syncServerSettingUpdatedAt', updatedAt)
    commit('setSyncServerSettingUpdatedAt', updatedAt)
  })
}

/**
 * Saves an edit of `settingId` with `save`, and its edit time for sync:
 * - The edit time is saved first, so no window can pair the new value with the
 *   previous edit time.
 * - If either save fails, the edit fails and the previous edit time comes back,
 *   so sync doesn't count the unchanged value as a newer edit. Edits of a
 *   setting take turns in all windows, so the previous edit time is always
 *   that of a saved value.
 * @template T
 * @param {Function} commit
 * @param {string} settingId
 * @param {() => Promise<T>} save
 * @param {number} [editedAt]
 * @param {string[]} [editedParts] other edit times to save with it, such as
 *   those of the settings a profile's own settings change, see `profileSettingEditTimeId`
 * @returns {Promise<T>}
 */
function saveSettingEdit(commit, settingId, save, editedAt = Date.now(), editedParts = []) {
  if (!isSettingSyncable(settingId) && settingId !== CUSTOM_THEMES_SYNC_KEY && !isProfileSettingsId(settingId)) return save()

  return withSettingEditLock(settingId, () => saveWithEditTime(commit, settingId, save, editedAt, editedParts))
}

/** Edits of a setting take turns in all windows. */
function withSettingEditLock(settingId, edit) {
  return withLock(`opentubex-setting-edit-${settingId}`, edit)
}

/** The part of `saveSettingEdit` that needs `withSettingEditLock`. */
async function saveWithEditTime(commit, settingId, save, editedAt, editedParts = []) {
  const ids = [settingId, ...editedParts]
  const previous = new Map()
  const recorded = await updateSettingSyncTimestamp(commit, ids, (saved, id) => {
    previous.set(id, saved)
    return editedAt
  })
  if (!recorded) throw new Error(`Failed to save when ${settingId} was edited`)
  try {
    return await save()
  } catch (error) {
    // Keep an edit time that something else saved meanwhile.
    await updateSettingSyncTimestamp(commit, ids, (saved, id) => saved === editedAt ? previous.get(id) : saved)
    throw error
  }
}

const settingWrites = createSettingWriteTracker(settingId => DBSettingHandlers.findValue(settingId))

/**
 * The edit times saved for sync. Another window saves an edit's time before
 * this window receives it, so these can be newer than the ones it shows.
 * @returns {Promise<Record<string, unknown>>}
 */
export async function readSavedSettingEditTimes() {
  const saved = await DBSettingHandlers.findValue('syncServerSettingUpdatedAt')
  return isPlainObject(saved) ? saved : {}
}

/**
 * Optimistic edits show their value before their edit time is saved, so sync
 * waits for this window's setting writes.
 * @returns {Promise<unknown> | null} settles once the writes in flight finish,
 * or `null` if there are none
 */
export function settingWritesSettled() {
  return settingWrites.settled()
}

/**
 * Runs a write of a synchronized value saved outside this module, such as
 * custom themes, so sync waits for it too.
 * @template T
 * @param {string} settingId
 * @param {() => Promise<T>} write
 * @returns {Promise<T>}
 */
export function trackSettingWrite(settingId, write) {
  return settingWrites.track(settingId, write)
}

// #region profile settings

/*
 * A profile with its own settings saves only the values that differ from the
 * shared ones, see `profileSettingsId`. While it is active, the state holds
 * its values, so everything that reads a setting sees them, and the shared
 * values they replace wait in `profileSettingsState.shared`:
 * - `set<Setting>` mutations always set the shared value. While the active
 *   profile replaces it, they keep it in `shared` instead.
 * - Updaters save to the active profile instead of the shared settings, unless
 *   they run in `withSharedSettings`, like sync and imports do.
 * - `applyProfileSettings` shows the values of the profile that is active and
 *   runs their side effects, see `profileSettingsPlugin`.
 */

// Settings with their own updater that also save to a profile. The other
// settings with their own updater keep data rather than a preference.
const PROFILE_ROUTED_CUSTOM_SETTINGS = new Set([
  'preferredCaptionLocale', 'baseTheme', 'systemLightTheme', 'systemDarkTheme', 'mainColor', 'secColor',
  'tabBarPosition', 'materialSeedColor', 'signalAccentColor', 'iconPack',
  'fullscreenActions', 'mediaNotificationControls', 'floatingMiniPlayerControls', 'phoneMiniPlayerControls', 'subscriptionTabs', 'controlBarButtons', 'playerMenuControls', 'hiddenPlayerMenuControls',
  'quickSettings', 'quickPlaybackSpeedBarOptions', 'navigationItems', 'homeSectionLayout', 'watchPageLayout',
])

/** @type {Set<string>} Filled once the actions exist, see below. */
const PROFILE_SPECIFIC_SETTINGS = new Set()

/**
 * Whether a profile with its own settings can give the setting its own value.
 * @param {unknown} settingId
 */
function isProfileSpecificSetting(settingId) {
  return typeof settingId === 'string' && PROFILE_SPECIFIC_SETTINGS.has(settingId)
}

/**
 * The settings of a profile that it can have, from a backup, sync or the datastore.
 * @param {unknown} settings
 * @returns {Record<string, unknown>}
 */
function sanitizeProfileSettings(settings) {
  return profileSettingsOf(settings, isProfileSpecificSetting)
}

/**
 * The own settings of a profile that sync uploads, see `syncedProfileSettingsOf`.
 * @param {unknown} settings the profile's own settings, or null if it uses the shared ones
 * @param {(settingId: string) => boolean} isSynced whether this device syncs a setting
 */
export function syncedProfileSettings(settings, isSynced) {
  return syncedProfileSettingsOf(settings, settingId => isProfileSpecificSetting(settingId) && isSynced(settingId))
}

/**
 * What showing the settings of `target` changes, see `planProfileSettingsOf`.
 * @param {Record<string, any>} settings the settings state
 * @param {string | null} target
 */
function planProfileSettings(settings, target) {
  return planProfileSettingsOf(settings, target, isProfileSpecificSetting, normalizeProfileSetting)
}

/**
 * A profile's own value as the setting's mutation would save it, as restored
 * or synced values skip it.
 * @param {string} settingId
 * @param {unknown} value
 */
function normalizeProfileSetting(settingId, value) {
  switch (settingId) {
    case 'preferredCaptionLocale': return normalizeYouTubeCaptionLanguageCode(value)
    case 'tabBarPosition': return normalizeTabBarPosition(value)
    default: return value
  }
}

let sharedSettingWrites = 0

/**
 * Runs `operation` so that the updaters it dispatches save the shared settings
 * even while a profile with its own settings is active, as sync and imports
 * do. Like `withDataScope`, `operation` must dispatch them synchronously.
 * @template T
 * @param {() => T} operation
 * @returns {T}
 */
export function withSharedSettings(operation) {
  sharedSettingWrites++
  try {
    return operation()
  } finally {
    sharedSettingWrites--
  }
}

/** The settings that the side effects of others change too, see `sideEffectHandlers` */
const SETTINGS_CHANGED_ALONG = { maxVideoPlaybackRate: ['defaultPlayback'] }

/**
 * Runs `update`, which dispatches the updaters of the shared settings
 * `settingIds`, and saves what they save in one transaction. If that fails,
 * none is saved, and the previous values show again. Desktop windows, whose
 * main process tells the others about each save, save them one by one.
 * @param {import('vuex').Store<any>} store
 * @param {string[]} settingIds
 * @param {() => Promise<void>} update
 * @returns {Promise<boolean>} whether they were saved together
 */
export async function saveSettingsTogether(store, settingIds, update) {
  if (typeof DBSettingHandlers.saveTogether !== 'function') {
    await update()
    return true
  }
  const ids = new Set(settingIds.flatMap(settingId => [settingId, ...SETTINGS_CHANGED_ALONG[settingId] ?? []]))
  let previous = []
  try {
    await DBSettingHandlers.saveTogether([...ids], async () => {
      // Another import can run until now.
      previous = [...ids].map(settingId => [settingId, sharedSettingValue(store.state.settings, settingId)])
      await update()
      // Updaters don't wait for the settings that their side effects save.
      await settingWritesSettled()
    })
    return true
  } catch (error) {
    console.error(error)
    // All of them first, else a side effect sees a mix of new and previous values and saves from it.
    for (const [settingId, value] of previous) store.commit(defaultMutationId(settingId), value)
    for (const [settingId] of previous) applySettingSideEffects(store, settingId, store.state.settings[settingId])
    // Else sync takes the previous values for new edits.
    store.commit('setSyncServerSettingUpdatedAt', await readSavedSettingEditTimes())
    return false
  }
}

/**
 * The profile an update of `settingId` saves to, or null for the shared settings.
 * @param {string} settingId
 */
function settingTarget(settingId) {
  const applied = state.profileSettingsState.applied
  return applied !== null && sharedSettingWrites === 0 && PROFILE_SPECIFIC_SETTINGS.has(settingId) ? applied : null
}

/** Whether the active profile replaces the shared value of `settingId` */
function isSettingReplaced(settingId) {
  return Object.hasOwn(state.profileSettingsState.shared, settingId)
}

function assignSharedSetting(settingsState, settingId, value) {
  const shared = settingsState.profileSettingsState.shared
  if (Object.hasOwn(shared, settingId)) shared[settingId] = value
  else settingsState[settingId] = value
}

/**
 * Runs `run` inside the lock that writes of a profile's own settings take, so
 * deleting the profile can't run between a write's read and save.
 * @template T
 * @param {string} profileId
 * @param {() => Promise<T>} run
 * @returns {Promise<T>}
 */
export function withProfileSettingsLock(profileId, run) {
  return canHaveOwnSettings(profileId) ? withLock(`opentubex-setting-${profileSettingsId(profileId)}`, run) : run()
}

/**
 * Whether a profile still exists. Writes that can create its settings record
 * check this inside its lock, so they can't recreate the record of a profile
 * deleted meanwhile, see `withProfileSettingsLock`.
 * @param {string} profileId
 */
async function profileExists(profileId) {
  return (await DBProfileHandlers.find()).some(profile => profile._id === profileId)
}

/**
 * Saves the value of `settingId` in the own settings of a profile, or with
 * `undefined` goes back to the shared value. Edits read the saved settings
 * inside a lock all windows share, so they build on each other.
 * @param {Function} commit
 * @param {string} profileId
 * @param {string} settingId
 * @param {unknown} value
 */
function saveProfileSettingValue(commit, profileId, settingId, value) {
  const id = profileSettingsId(profileId)
  return withLock(`opentubex-setting-${id}`, async () => {
    const stored = await DBSettingHandlers.findValue(id)
    if (!isPlainObject(stored)) throw new Error('The profile no longer has its own settings')
    // Saving drops settings that newer ones replaced, so a reset can't bring them back.
    const saved = withReplacedSettings(stored)
    if (value === undefined ? !Object.hasOwn(saved, settingId) : areJsonValuesEqual(saved[settingId], value)) {
      commit('setProfileOwnSettings', { profileId, settings: saved })
      return
    }
    const settings = { ...saved }
    if (value === undefined) delete settings[settingId]
    else settings[settingId] = value
    await saveSettingEdit(commit, id, () => DBSettingHandlers.upsert(id, settings), Date.now(), [profileSettingEditTimeId(id, settingId)])
    commit('setProfileOwnSettings', { profileId, settings })
  })
}

const runProfileSettingUpdate = createSettingUpdateQueue()

/**
 * Previews and optimistic edits of profiles' own settings that aren't saved
 * yet, by setting ID and profile. Saved settings that show meanwhile keep them,
 * so the next edit builds on them.
 *
 * `count` is the number of edits still saving, and `confirmed` the last saved
 * value, which shows again after a preview that nothing saved, and after a
 * failed edit if the saved settings can't be read either.
 * @typedef {{ profileId: string, settingId: string, value: unknown, count: number, preview: boolean, confirmed: unknown }} PendingProfileEdit
 * @type {Map<string, PendingProfileEdit>}
 */
const pendingProfileEdits = new Map()

/** @returns {PendingProfileEdit} */
function showPendingProfileEdit(commit, profileId, settingId, value, preview) {
  const key = `${profileSettingsId(profileId)}/${settingId}`
  const pending = pendingProfileEdits.get(key) ?? {
    profileId, settingId, value, count: 0, preview, confirmed: ownSettingsOf(state.profileSettingsState.overrides, profileId)?.[settingId],
  }
  pending.value = value
  pending.preview = preview
  pendingProfileEdits.set(key, pending)
  commit('setProfileSettingValue', { profileId, settingId, value })
  return pending
}

let watchingPreviews = false

/**
 * Ends the previews once the pointer is released, unless a save took them over.
 * A slider saves nothing if it is back where it was or was hidden while dragged.
 */
function endPreviewsOnRelease(commit) {
  if (watchingPreviews) return
  watchingPreviews = true
  const end = event => {
    // Another finger doesn't move the slider.
    if (!event.isPrimary) return
    window.removeEventListener('pointerup', end, true)
    window.removeEventListener('pointercancel', end, true)
    watchingPreviews = false
    // The release saves changed values first.
    setTimeout(() => {
      for (const [key, { profileId, settingId, preview, confirmed }] of pendingProfileEdits) {
        if (!preview) continue
        pendingProfileEdits.delete(key)
        commit('setProfileSettingValue', { profileId, settingId, value: confirmed })
      }
    })
  }
  window.addEventListener('pointerup', end, true)
  window.addEventListener('pointercancel', end, true)
}

/**
 * @param {string} profileId
 * @param {Record<string, unknown>} settings saved settings of the profile
 */
function withPendingProfileEdits(profileId, settings) {
  const edits = [...pendingProfileEdits.values()].filter(edit => edit.profileId === profileId)
  if (edits.length === 0) return settings
  const shown = { ...settings }
  for (const edit of edits) {
    const { settingId, value } = edit
    edit.confirmed = settings[settingId]
    if (value === undefined) delete shown[settingId]
    else shown[settingId] = value
  }
  return shown
}

/**
 * Saves an edit of `settingId` to the own settings of `profileId`. Optimistic
 * edits, and those of a previewed setting, show right away, so the next edit
 * builds on them.
 * @returns {Promise<boolean>} whether the edit was saved
 */
function updateProfileSetting(commit, profileId, settingId, value, optimistic = false) {
  // A profile saves only the values that differ from the shared ones, so it
  // follows later changes of the others.
  if (value !== undefined && areJsonValuesEqual(value, sharedSettingValue(state, settingId))) value = undefined
  const id = profileSettingsId(profileId)
  const key = `${id}/${settingId}`
  const pending = optimistic || pendingProfileEdits.get(key)?.preview
    ? showPendingProfileEdit(commit, profileId, settingId, value, false)
    : null
  if (pending) pending.count++
  const settle = () => {
    if (pending && --pending.count === 0 && !pending.preview && pendingProfileEdits.get(key) === pending) pendingProfileEdits.delete(key)
  }
  // The edit stops showing over the saved settings before the write
  // tracker shows those another window saved meanwhile.
  return settingWrites.track(id, async () => {
    try {
      // A newer queued edit skips this one, which then confirms no value.
      await runProfileSettingUpdate(key, async () => {
        await saveProfileSettingValue(commit, profileId, settingId, value)
        if (pending) pending.confirmed = value
      })
    } finally {
      settle()
    }
  }).then(() => true, async error => {
    console.error(error)
    if (pending) {
      const saved = await DBSettingHandlers.findValue(id).catch(() => undefined)
      if (saved !== undefined) {
        commit('setProfileOwnSettings', { profileId, settings: isPlainObject(saved) ? saved : null })
      } else if (!pendingProfileEdits.has(key)) {
        commit('setProfileSettingValue', { profileId, settingId, value: pending.confirmed })
      }
    }
    return false
  })
}

/** Mutations that can change which settings show, see `profileSettingsPlugin` */
const PROFILE_SETTINGS_MUTATIONS = new Set([
  'setActiveProfile', 'setProfileList', 'removeProfileFromList', 'setProfileSettingsList', 'setProfileOwnSettings',
  'setProfileSettingValue',
])

/**
 * Shows the settings of the active profile: its own while it has them,
 * otherwise the shared ones. Until the profiles load, the settings stay those
 * that `grabUserSettings` showed for the default profile.
 * @param {import('vuex').Store<any>} store
 */
function applyActiveProfileSettings(store) {
  const settings = store.state.settings
  const { activeProfile, profilesLoaded } = store.state.profiles
  const current = settings.profileSettingsState
  const target = !profilesLoaded
    ? current.applied
    : canHaveOwnSettings(activeProfile) && isPlainObject(ownSettingsOf(current.overrides, activeProfile)) ? activeProfile : null
  const plan = planProfileSettings(settings, target)
  // The replaced settings can change while every value stays the same.
  const replaced = shared => Object.keys(shared).sort().join('\0')
  if (plan.applied === current.applied && plan.changed.length === 0 && replaced(plan.shared) === replaced(current.shared)) return
  // The commit updates `current`.
  const previous = current.applied
  store.commit('applyProfileSettings', plan)
  for (const settingId of plan.changed) {
    applySettingSideEffects(store, settingId, settings[settingId])
  }
  // An icon pack still loading for the previous profile must not show, also
  // when this one uses the same pack.
  if (plan.applied !== previous && !plan.changed.includes('iconPack')) {
    applySettingSideEffects(store, 'iconPack', settings.iconPack)
  }
  reportProfileSettings(settings)
}

/**
 * Tells the main process which own settings this window's active profile
 * shows, as it opens tabs on its landing page and follows its base theme.
 * @param {Record<string, any>} settings the settings state
 */
function reportProfileSettings(settings) {
  if (!process.env.IS_ELECTRON) return
  const shown = Object.fromEntries(Object.keys(settings.profileSettingsState.shared).map(key => [key, settings[key]]))
  // The store's proxies can't be sent.
  window.ftElectron.applyProfileSettings(JSON.parse(JSON.stringify(shown)))
}

/**
 * Runs what a setting does once it shows a new value that came from
 * elsewhere: another window, or a profile switch.
 */
function applySettingSideEffects({ dispatch }, settingId, value) {
  if (settingsWithSideEffects.includes(settingId)) {
    Promise.resolve(dispatch(defaultSideEffectsTriggerId(settingId), value)).catch(error => console.error(error))
  }
  if (settingId === 'navigationItems' && !normalizeNavigationItems(value).includes('home')) {
    dispatch('redirectHomeTabsToLandingPage').catch(error => {
      console.error('Failed to redirect Home tabs after the navigation items changed', error)
    })
  }
}

/**
 * Shows the settings of the active profile whenever it, or the settings of a
 * profile, change.
 * @param {import('vuex').Store<any>} store
 */
export function profileSettingsPlugin(store) {
  store.subscribe(mutation => {
    if (PROFILE_SETTINGS_MUTATIONS.has(mutation.type)) applyActiveProfileSettings(store)
  })
}

// #endregion profile settings

/** The settings that hold seen marks, and their kinds */
const SEEN_MARK_KINDS = {
  subscriptionSeenVideos: SEEN_VIDEO_MARKS,
  subscriptionSeenPosts: SEEN_POST_MARKS,
  rssFeedSeenItems: RSS_FEED_SEEN_ITEM_MARKS,
}

const customState = {
  // Parsed once, and changed per merged mark, see `applySeenMarkChanges`
  ...Object.fromEntries(Object.entries(SEEN_MARK_KINDS)
    .map(([setting, kind]) => [setting, seenMarksState(kind, DEFAULT_SETTINGS[setting])])),
  profileSettingsState: {
    /** The profile whose own settings show, or null for the shared settings */
    applied: null,
    /** The own settings of each profile that has them, by profile ID */
    overrides: {},
    /** The shared values of the settings the applied profile replaces */
    shared: {},
  },
}

const customGetters = {
  // The seen marks by ID, which keep their identity across merges, so a card
  // that looks up its own entry updates only when that entry's mark changes.
  getSubscriptionSeenVideosById: (_state, getters) => getters.getSubscriptionSeenVideos.byId,
  getSubscriptionSeenPostsById: (_state, getters) => getters.getSubscriptionSeenPosts.byId,
  /** The settings added by newer versions that the user hasn't interacted with yet */
  getUnseenNewSettings: (state) => {
    const unseen = new Set(Object.keys(NEW_SETTINGS))
    state.seenNewSettings.forEach(settingId => unseen.delete(settingId))
    return unseen
  },
  getEnableDownloads: (state) => state.enableDownloads,
  getDisabledPlatforms: (state) => normalizeDisabledPlatforms(state.disabledPlatforms),
  // Its switch hides while Twitch isn't used, and the saved choice stays for when it is again.
  getEnableTwitchPage: (state) => isTwitchPageEnabled(state.enableTwitchPage, state.disabledPlatforms),
  // A synchronized preference must not expose a service absent on this device.
  getUseVoiceOverTranslation: (state) => !process.env.IS_IOS && state.useVoiceOverTranslation,
  // The web app loses the local API when its browser extension is removed.
  // Keep the saved choice for when the extension comes back.
  getBackendPreference: (state) => !process.env.SUPPORTS_LOCAL_API && state.backendPreference === 'local'
    ? 'invidious'
    : state.backendPreference,
  // The web build only has YouTube's translation service through the local API extension.
  getTranslationService: (state) => process.env.SUPPORTS_LOCAL_API && state.translationService !== 'device'
    ? 'youtube'
    : 'device',
  // The original texts come from YouTube, so users who only allow an
  // Invidious-compatible backend keep the translations. The setting is hidden
  // then, and the saved choice stays for when YouTube is allowed again.
  getAvoidTranslation: (state, getters) =>
    getApiOrder(getters.getBackendPreference, state.backendFallback).includes('local')
      ? state.avoidTranslation
      : 'disabled',

  // Only Android reports metered networks, so `metered` stays off elsewhere.
  getUseDataSaverThumbnails: (state) => state.thumbnailDataSaverMode === 'always' ||
    (state.thumbnailDataSaverMode === 'metered' && networkMetered.value),

  getFullscreenActions: (state) => normalizeFullscreenActions(state.fullscreenActions),
  getMediaNotificationControls: (state) => normalizeMediaNotificationButtons(state.mediaNotificationControls),
  getFloatingMiniPlayerControls: (state) => normalizeFloatingMiniPlayerControls(state.floatingMiniPlayerControls),
  getPhoneMiniPlayerControls: (state) => normalizePhoneMiniPlayerControls(state.phoneMiniPlayerControls),
  getSubscriptionTabs: (state) => normalizeSubscriptionTabs(state.subscriptionTabs),
  getControlBarButtons: (state) => getShownControlBarButtons(state.controlBarButtons),
  getPlayerMenuControls: (state) => normalizePlayerMenuControls(state.playerMenuControls),
  getHiddenPlayerMenuControls: (state) => withoutControlBarButtons(
    normalizeHiddenPlayerMenuControls(state.hiddenPlayerMenuControls),
    getShownControlBarButtons(state.controlBarButtons)
  ),
  getQuickSettings: (state) => normalizeQuickSettings(state.quickSettings),

  getNavigationItems: (state) => normalizeNavigationItems(state.navigationItems),

  getWatchPageLayout: (state) => normalizeWatchPageLayout(state.watchPageLayout),

  /** What decides which pages can open, for `filterAvailableNavigationItems` */
  getNavigationAvailability: (state, getters) => ({
    supportsLocalApi: !!process.env.SUPPORTS_LOCAL_API,
    backendPreference: getters.getBackendPreference,
    backendFallback: state.backendFallback,
    showWatchStats: state.rememberHistory && state.enableWatchStats,
    supportsYtDlp,
    enableTwitchPage: getters.getEnableTwitchPage,
    enableTimestampNotes: state.enableTimestampNotes,
  }),

  getLandingPage: (state, getters) => resolveLandingPage(
    state.landingPage,
    filterAvailableNavigationItems(getters.getNavigationItems, getters.getNavigationAvailability)
  ),

  // A separate profile keeps the YouTube playlists it saved to itself.
  getPlaylistBookmarks: (state, _getters, _rootState, rootGetters) => {
    const bookmarks = rootGetters.getActiveDataScope === null
      ? state.playlistBookmarks
      : rootGetters.getActiveProfile.playlistBookmarks
    return Array.isArray(bookmarks) ? bookmarks : []
  },

  getPlaylistBookmark: (_state, getters) => (playlistId) => {
    return getters.getPlaylistBookmarks.find(bookmark => bookmark?.playlist?.id === playlistId)
  },

  // These parsed variants are cached by Vuex,
  // so that list items don't each have to parse the JSON strings themselves

  getChannelsHiddenParsed: (state) => {
    return JSON.parse(state.channelsHidden).map((ch) => {
      // Legacy support
      if (typeof ch === 'string') {
        return { name: ch, preferredName: '', icon: '' }
      }
      return ch
    })
  },

  /** Set of the `name` values in `channelsHidden` for cheap exact-match lookups */
  getChannelsHiddenNames: (_state, getters) => {
    return new Set(getters.getChannelsHiddenParsed.map((ch) => ch.name))
  },

  /** @returns {{ videoId: string, title?: string, author?: string, hiddenAt?: number }[]} */
  getVideosHiddenParsed: (state) => {
    return JSON.parse(state.videosHidden).filter(video => typeof video?.videoId === 'string')
  },

  /** Set of the hidden video IDs for cheap lookups */
  getVideosHiddenIds: (_state, getters) => {
    return new Set(getters.getVideosHiddenParsed.map(video => video.videoId))
  },

  /** Only showing important notifications moves progress to the progress bar */
  getEffectiveShowProgressBarToast: (state) => {
    return state.showProgressBarToast && !state.onlyShowImportantToasts
  },

  /** Whether the block lists hide or blur what they match */
  getBlockListsActive: (state) => {
    return state.blockedItemsMode !== 'show'
  },

  getActiveChannelsHidden: (_state, getters) => {
    return getters.getBlockListsActive ? getters.getChannelsHiddenParsed : []
  },

  getActiveChannelsHiddenNames: (_state, getters) => {
    return getters.getBlockListsActive ? getters.getChannelsHiddenNames : new Set()
  },

  getActiveVideosHiddenIds: (_state, getters) => {
    return getters.getBlockListsActive ? getters.getVideosHiddenIds : new Set()
  },

  /** Lowercased for case-insensitive matching */
  getForbiddenTitlesParsed: (state) => {
    return JSON.parse(state.forbiddenTitles).map((title) => title.toLowerCase())
  },

  getActiveForbiddenTitles: (_state, getters) => {
    return getters.getBlockListsActive ? getters.getForbiddenTitlesParsed : []
  },

  /** Lists keep block list matches and blur them instead of removing them */
  getBlurBlockedItemsActive: (state) => {
    return state.blockedItemsMode === 'blur'
  },

  /** Hidden channels that lists remove; autoplay and navigation use `getActiveChannelsHiddenNames` */
  getChannelsHiddenNamesToRemove: (_state, getters) => {
    return getters.getBlurBlockedItemsActive ? new Set() : getters.getActiveChannelsHiddenNames
  },

  /** Hidden videos that lists remove; autoplay uses `getActiveVideosHiddenIds` */
  getVideosHiddenIdsToRemove: (_state, getters) => {
    return getters.getBlurBlockedItemsActive ? new Set() : getters.getActiveVideosHiddenIds
  },

  /** Forbidden text that lists remove; autoplay and navigation use `getActiveForbiddenTitles` */
  getForbiddenTitlesToRemove: (_state, getters) => {
    return getters.getBlurBlockedItemsActive ? [] : getters.getActiveForbiddenTitles
  },

  // The shared settings, also while the active profile has its own
  getTransferableSettings: (state) => {
    return getTransferableSettings({ ...state, ...state.profileSettingsState.shared })
  },

  /** The own settings of a profile, or null if it uses the shared settings */
  getProfileOwnSettings: (state) => (profileId) => {
    const settings = ownSettingsOf(state.profileSettingsState.overrides, profileId)
    return isPlainObject(settings) ? settings : null
  },

  /** The profile whose own settings show, or null while the shared settings do */
  getProfileSettingsTarget: (state) => state.profileSettingsState.applied,

  /** Whether the active profile gives the setting its own value */
  isSettingProfileSpecificValue: (state) => (settingId) => (
    state.profileSettingsState.applied !== null && Object.hasOwn(state.profileSettingsState.shared, settingId)
  ),

  getDefaultPlayback(state) {
    return Math.round((state.defaultPlayback + Number.EPSILON) * 100) / 100
  },
}

// The sync server snapshot holds the last synced state of the library and can
// take several megabytes. Startup reads the settings without it, and the sync
// loads it before its first use, see `whenSyncServerSnapshotLoaded`.
let syncServerSnapshotLoaded = false
let syncServerSnapshotRevision = 0
/** @type {Promise<void> | null} */
let syncServerSnapshotLoad = null
/** @type {((value: string) => void) | null} */
let commitLoadedSyncServerSnapshot = null
/** The data scope whose seen marks the store holds, once they were read */
let seenMarksReadScope

/**
 * Resolves once the store holds the saved sync server snapshot, loading it
 * if no value was committed yet. Read it only after this.
 * @returns {Promise<void>}
 */
export function whenSyncServerSnapshotLoaded() {
  // Without loaded settings there is nothing to sync.
  if (syncServerSnapshotLoaded || !commitLoadedSyncServerSnapshot) return Promise.resolve()
  const commitSnapshot = commitLoadedSyncServerSnapshot
  syncServerSnapshotLoad ??= (async () => {
    const revision = syncServerSnapshotRevision
    const value = await DBSettingHandlers.findValue('syncServerSnapshot')
    // A value committed meanwhile, saved or from another window, is newer.
    if (revision === syncServerSnapshotRevision) commitSnapshot(value ?? DEFAULT_SETTINGS.syncServerSnapshot)
  })().finally(() => {
    // A failed read is tried again by the next sync.
    syncServerSnapshotLoad = null
  })
  return syncServerSnapshotLoad
}

/**
 * Takes the sync server snapshot that another window saved last, if its
 * broadcast hasn't reached this window yet. A sync merges against it, and a
 * stale one would undo that window's baselines. Call it with the sync lock held.
 * @returns {Promise<void>}
 */
export async function catchUpSyncServerSnapshot() {
  if (!process.env.IS_ELECTRON || !commitLoadedSyncServerSnapshot) return
  const commitSnapshot = commitLoadedSyncServerSnapshot
  // Newer than any broadcast this window applied, and committed before it
  // handles another, so the preload drops the older ones still on their way.
  const newer = await window.ftElectron.findNewerSetting('syncServerSnapshot')
  if (newer) commitSnapshot(typeof newer.value === 'string' ? newer.value : DEFAULT_SETTINGS.syncServerSnapshot)
}

const customMutations = {
  setSyncServerSnapshot: (state, value) => {
    state.syncServerSnapshot = value
    syncServerSnapshotLoaded = true
    syncServerSnapshotRevision++
  },
  setPreferredCaptionLocale: (state, value) => {
    assignSharedSetting(state, 'preferredCaptionLocale', normalizeYouTubeCaptionLanguageCode(value))
  },
  setTabBarPosition: (state, value) => {
    assignSharedSetting(state, 'tabBarPosition', normalizeTabBarPosition(value))
  },
  // Each takes a saved value, which replaces the marks.
  ...Object.fromEntries(Object.entries(SEEN_MARK_KINDS).map(([setting, kind]) => [defaultMutationId(setting), (state, value) => {
    state[setting] = seenMarksState(kind, value)
  }])),
  // Takes what a merge of the marks in `setting` changed, see `SeenMarkChanges`.
  applySeenMarkChanges: (state, { setting, changes }) => {
    state[setting] = withSeenMarkChanges(SEEN_MARK_KINDS[setting], state[setting], changes)
  },

  // The own settings of each profile that has them, by profile ID
  setProfileSettingsList: (state, profiles) => {
    state.profileSettingsState.overrides = profiles
  },

  // `settings` is null when the profile uses the shared settings.
  setProfileOwnSettings: (state, { profileId, settings }) => {
    if (isPlainObject(settings)) state.profileSettingsState.overrides[profileId] = withPendingProfileEdits(profileId, settings)
    else delete state.profileSettingsState.overrides[profileId]
  },

  /** Shows an edit of a profile's own setting before it is saved */
  setProfileSettingValue: (state, { profileId, settingId, value }) => {
    const settings = ownSettingsOf(state.profileSettingsState.overrides, profileId)
    if (!isPlainObject(settings)) return
    if (value === undefined) delete settings[settingId]
    else settings[settingId] = value
  },

  // Takes a plan from `planProfileSettings`.
  applyProfileSettings: (state, { applied, shared, values }) => {
    state.profileSettingsState.applied = applied
    state.profileSettingsState.shared = shared
    Object.assign(state, values)
  },
}

function updateValidatedSetting(commit, settingId, value) {
  const target = settingTarget(settingId)
  if (target !== null) return updateProfileSetting(commit, target, settingId, value)
  return settingWrites.track(settingId, async () => {
    await saveSettingEdit(commit, settingId, () => DBSettingHandlers.upsert(settingId, value))
    commit(defaultMutationId(settingId), value)
  }).then(() => true, error => {
    console.error(error)
    return false
  })
}

/**
 * Runs `persist` inside a lock all windows share for `settingId`, so
 * read-modify-write updates cannot interleave.
 * @param {string} settingId
 * @param {() => Promise<void>} persist
 * @returns {Promise<boolean>} whether the update was saved
 */
function runLockedSettingUpdate(settingId, persist) {
  return withLock(`opentubex-setting-${settingId}`, persist).then(() => true, error => {
    console.error(error)
    return false
  })
}

/**
 * Applies `update` to the saved bookmarks. Every bookmark write, including
 * sync's, reads and writes inside one lock shared by all windows, so
 * concurrent edits build on each other instead of overwriting each other.
 * @param {Function} commit
 * @param {(bookmarks: any[]) => any[]} update
 */
function updateSavedPlaylistBookmarks(commit, update) {
  const persist = async () => {
    // Read the datastore, as the broadcast of another window's edit may still be on its way.
    const saved = await DBSettingHandlers.findValue('playlistBookmarks')
    const bookmarks = update(Array.isArray(saved) ? saved : [])
    await DBSettingHandlers.upsert('playlistBookmarks', bookmarks)
    commit('setPlaylistBookmarks', bookmarks)
  }
  return runLockedSettingUpdate('playlistBookmarks', persist)
}

/** Applies `update` to a separate profile's own bookmarks, or with a null scope to the shared ones. */
function updatePlaylistBookmarksOf(scope, commit, update) {
  if (scope === null) return updateSavedPlaylistBookmarks(commit, update)
  // Like the shared bookmarks, edits read the saved list inside a lock all windows share.
  return runLockedSettingUpdate(`playlistBookmarks-${scope}`, async () => {
    const profile = (await DBProfileHandlers.find()).find(profile => profile._id === scope)
    if (profile?.separate !== true) throw new Error('The separate profile is gone')
    const bookmarks = update(Array.isArray(profile.playlistBookmarks) ? profile.playlistBookmarks : [])
    const saved = await DBProfileHandlers.updatePlaylistBookmarks(scope, bookmarks)
    if (saved === null) throw new Error('The separate profile is gone')
    commit('setProfilePlaylistBookmarks', { profileId: scope, playlistBookmarks: saved.playlistBookmarks })
  })
}

/** The playlists that the shared bookmarks or a separate profile's still save */
async function savedPlaylistBookmarkIds() {
  const ids = new Set()
  const add = bookmarks => Array.isArray(bookmarks) && bookmarks.forEach(bookmark => ids.add(bookmark?.playlist?.id))
  add(await DBSettingHandlers.findValue('playlistBookmarks'))
  for (const profile of await DBProfileHandlers.find()) {
    if (profile.separate === true) add(profile.playlistBookmarks)
  }
  return ids
}

/**
 * Settings that show an edit before it is saved, so a quick second choice in a
 * list starts from the first, with the function that normalizes their values.
 * @type {Record<string, (value: any) => any>}
 */
const ORDERED_SETTINGS = {
  fullscreenActions: normalizeFullscreenActions,
  mediaNotificationControls: normalizeMediaNotificationButtons,
  floatingMiniPlayerControls: normalizeFloatingMiniPlayerControls,
  phoneMiniPlayerControls: normalizePhoneMiniPlayerControls,
  disabledPlatforms: value => value,
  searchExcludedSources: value => value,
  subscriptionTabs: normalizeSubscriptionTabs,
  controlBarButtons: normalizeControlBarButtons,
  playerMenuControls: normalizePlayerMenuControls,
  hiddenPlayerMenuControls: normalizeHiddenPlayerMenuControls,
  quickSettings: normalizeQuickSettings,
  quickPlaybackSpeedBarOptions: value => value,
  navigationItems: normalizeNavigationItems,
  watchPageLayout: normalizeWatchPageLayout,
  subscribedChannelsCustomOrder: value => value,
  materialSeedColor: normalizeMaterialSeedColor,
  signalAccentColor: normalizeSignalAccentColor,
  mainColor: value => resolveColor(value, 'Red'),
  secColor: value => resolveColor(value, 'Blue'),
}

/** @type {Record<string, (value: any) => any>} */
const VALIDATED_SETTINGS = {
  preferredCaptionLocale: normalizeYouTubeCaptionLanguageCode,
  appFont: normalizeAppFont,
  tabBarPosition: normalizeTabBarPosition,
}

// Settings that several windows can edit at the same time, such as lists. Their
// updaters take a new value (sync, imports) or a function that edits the saved
// one, so that renewed Odysee tokens, for example, can't bring back a sign-in
// that another window ended.
const SHARED_LIST_SETTINGS = [
  'pinnedPlaylistIds', 'pinnedSubscriptionGroupIds', 'userPlaylistsPinnedIds', 'playlistGroups', 'subscriptionGroups',
  'timestampNotes', 'followedRssFeeds', 'followedChannels', 'odyseeAccount', 'twitchAutoplayLiveChannels',
  'channelsHidden', 'videosHidden', 'forbiddenTitles', 'sponsorBlockChannelWhitelist',
  'channelPlaybackSpeeds', 'channelVideoQualities', 'channelAudioTracks', 'channelSubtitlesStates', 'channelVolumes',
  'channelVolumeBoosts', 'seenNewSettings', 'syncServerSettingsExcluded',
]

const updateOptimisticSetting = createOptimisticSettingUpdater()

function updateOrderedSetting(commit, settings, settingId, value) {
  const target = settingTarget(settingId)
  if (target !== null) return updateProfileSetting(commit, target, settingId, value, true)
  return settingWrites.track(settingId, () => updateOptimisticSetting(settingId, value, {
    // The shared value, also while the active profile replaces it, so a failed
    // write restores it rather than the profile's.
    read: () => sharedSettingValue(settings, settingId),
    commit: nextValue => commit(defaultMutationId(settingId), nextValue),
    persist: nextValue => saveSettingEdit(commit, settingId, () => DBSettingHandlers.upsert(settingId, nextValue)),
  })).then(() => true).catch(error => {
    console.error(error)
    return false
  })
}

const editSavedSetting = createSavedSettingEditor()

/**
 * Applies `update` to a setting that other windows can change at the same
 * time. A function derives the new value from the current one, so the edit
 * keeps what other windows saved meanwhile. A value (imports, resets) replaces it.
 * @template T
 * @param {Function} commit
 * @param {Record<string, any>} settings
 * @param {string} settingId
 * @param {T | ((value: T) => T)} update
 * @returns {Promise<boolean>} whether the edit was saved
 */
function updateSharedSetting(commit, settings, settingId, update) {
  const edit = typeof update === 'function' ? update : () => update
  return settingWrites.track(settingId, () => editSavedSetting(settingId, edit, {
    read: () => sharedSettingValue(settings, settingId),
    commit: value => commit(defaultMutationId(settingId), value),
    readSaved: async () => (await DBSettingHandlers.findValue(settingId)) ?? structuredClone(DEFAULT_SETTINGS[settingId]),
    write: value => saveSettingEdit(commit, settingId, () => DBSettingHandlers.upsert(settingId, value)),
    lock: run => withLock(`opentubex-setting-${settingId}`, run),
  })).then(() => true, error => {
    console.error(error)
    return false
  })
}

let androidProxyUpdate = Promise.resolve()

const customActions = {
  /**
   * Shows `value` without saving it, as while a slider moves. The setting's own
   * mutation changes the shared value, and a profile with its own settings saves
   * no value that equals the shared one.
   */
  previewSetting({ commit }, { settingId, value }) {
    const target = settingTarget(settingId)
    if (target === null) {
      commit(defaultMutationId(settingId), value)
      return
    }
    showPendingProfileEdit(commit, target, settingId, value, true)
    endPreviewsOnRelease(commit)
  },

  async updateSyncServerActivityClearedThrough({ commit }, value) {
    const persist = async () => {
      const cutoffs = { ...await DBSettingHandlers.findValue('syncServerActivityClearedThrough') }
      for (const [account, cutoff] of Object.entries(value)) {
        if (!cutoffs[account] || cutoff > cutoffs[account]) cutoffs[account] = cutoff
      }
      await DBSettingHandlers.upsert('syncServerActivityClearedThrough', cutoffs)
      commit('setSyncServerActivityClearedThrough', cutoffs)
    }
    // Read and merge inside the shared lock so stale windows cannot undo a
    // newer dismissal or drop another account's cutoff during concurrent clears.
    await withLock('opentubex-sync-server-activity-clear', persist)
  },
  ...Object.fromEntries(ANDROID_PROXY_SETTING_KEYS.filter(() => process.env.IS_CAPACITOR).map(settingId => [
    defaultUpdaterId(settingId),
    ({ commit, state }, value) => {
      // Serialize across fields so a fast host/port edit cannot restore stale values.
      androidProxyUpdate = androidProxyUpdate.then(async () => {
        await configureAndroidProxy({ ...state, [settingId]: value })
        // Native persistence is authoritative, including when the renderer's
        // database cannot save its copy of the settings.
        commit(defaultMutationId(settingId), value)
        await DBSettingHandlers.upsert(settingId, value)
        if (state.useProxy) {
          await ensureAndroidLocalNetworkAccess({ hostname: state.proxyHostname, direct: true })
        }
      }).catch(error => {
        showToast({
          message: error?.code === 'LOCAL_ACCESS_DENIED'
            ? error.message
            : i18n.global.t('Settings.Proxy Settings["Error getting network information. Is your proxy configured properly?"]'),
          icon: ['fas', 'circle-exclamation'],
        })
      })
      return androidProxyUpdate
    }
  ])),
  waitForAndroidProxySettings: () => androidProxyUpdate,
  loadAndroidProxySettings: async ({ commit }) => {
    const settings = await readAndroidProxySettings()
    if (settings === null) return
    for (const settingId of ANDROID_PROXY_SETTING_KEYS) {
      commit(defaultMutationId(settingId), settings[settingId])
    }
  },
  // Marks go to the data scope active when they are made: a separate
  // profile's own, or the shared ones.
  async mergeSubscriptionSeenVideos({ dispatch }, update) {
    const scope = getDataScope()
    const changes = await DBSettingHandlers.mergeSeenVideos(update)
    if (scope === getDataScope()) await dispatch('applySeenMarkChanges', { setting: 'subscriptionSeenVideos', changes })
  },
  async mergeSubscriptionSeenPosts({ dispatch }, update) {
    const scope = getDataScope()
    const changes = await DBSettingHandlers.mergeSeenPosts(update)
    if (scope === getDataScope()) await dispatch('applySeenMarkChanges', { setting: 'subscriptionSeenPosts', changes })
  },
  /**
   * Shows the seen marks of the data scope a profile switch shows, which
   * clears the previous profile's first.
   * @returns {Promise<boolean>} whether they loaded
   */
  async grabSubscriptionSeenMarks({ commit }) {
    const scope = getDataScope()
    // Each read replaces the marks, which a profile load clears right before it.
    // They count as read again only once this read commits them.
    seenMarksReadScope = undefined
    if (scope === null && typeof DBSettingHandlers.findSeenMarks === 'function') {
      const entries = await DBSettingHandlers.findSeenMarks()
      if (scope !== getDataScope()) return true
      const byId = new Map(entries.map(entry => [entry._id, entry.value]))
      for (const setting of SCOPED_SEEN_MARK_SETTINGS) {
        commit(defaultMutationId(setting), byId.get(setting) ?? '[]')
      }
      seenMarksReadScope = scope
      return true
    }
    const values = await Promise.all(SCOPED_SEEN_MARK_SETTINGS.map(setting => DBSettingHandlers.findValue(seenMarksSettingId(setting, scope))))
    if (scope !== getDataScope()) return true
    SCOPED_SEEN_MARK_SETTINGS.forEach((setting, index) => commit(defaultMutationId(setting), values[index] ?? '[]'))
    seenMarksReadScope = scope
    return true
  },

  /**
   * Reads the seen marks again when their startup read failed. Syncs and feed
   * refreshes wait for this, as they would otherwise save the marks as empty.
   */
  async ensureSubscriptionSeenMarksLoaded({ dispatch }) {
    if (seenMarksReadScope === getDataScope()) return
    await dispatch('grabSubscriptionSeenMarks')
    if (seenMarksReadScope !== getDataScope()) throw new Error('The seen marks could not be loaded')
  },
  async mergeRssFeedSeenItems({ dispatch }, update) {
    const changes = await DBSettingHandlers.mergeSeenRssItems(update)
    await dispatch('applySeenMarkChanges', { setting: 'rssFeedSeenItems', changes })
  },
  // Another window's newer update may arrive before this request's reply,
  // which the changes allow.
  applySeenMarkChanges({ commit }, { setting, changes }) {
    if (hasSeenMarkChanges(changes)) commit('applySeenMarkChanges', { setting, changes })
  },
  // Saves an edit of a synced value that is not a setting, such as the custom themes.
  saveSyncSettingEdit: ({ commit }, { settingId, save }) => saveSettingEdit(commit, settingId, save),
  ...Object.fromEntries(Object.entries(ORDERED_SETTINGS).map(([settingId, normalize]) => [
    defaultUpdaterId(settingId),
    ({ commit, state }, value) => updateOrderedSetting(commit, state, settingId, normalize(value))
  ])),
  ...Object.fromEntries(Object.entries(VALIDATED_SETTINGS).map(([settingId, normalize]) => [
    defaultUpdaterId(settingId),
    ({ commit }, value) => updateValidatedSetting(commit, settingId, normalize(value))
  ])),
  ...Object.fromEntries(SHARED_LIST_SETTINGS.map(settingId => [
    defaultUpdaterId(settingId),
    ({ commit, state }, update) => updateSharedSetting(commit, state, settingId, update)
  ])),
  updatePinnedChannels: async ({ commit, state }, update) => {
    const previousIds = state.pinnedChannels.map(channel => channel.id)
    if (!await updateSharedSetting(commit, state, 'pinnedChannels', update)) return false
    // Only drop unpinned channels, as other windows may have pinned channels this one doesn't show yet.
    const pinnedIds = new Set(state.pinnedChannels.map(channel => channel.id))
    const unpinnedIds = previousIds.filter(id => !pinnedIds.has(id) && state.pinnedChannelMetadata[id])
    if (unpinnedIds.length === 0) return true
    return updateSharedSetting(commit, state, 'pinnedChannelMetadata', saved => Object.fromEntries(
      Object.entries(saved).filter(([id]) => !unpinnedIds.includes(id))
    ))
  },
  refreshPinnedChannelMetadata: ({ commit, state }, { id, name, thumbnail }) => {
    const pin = state.pinnedChannels.find(channel => channel.id === id)
    if (!pin) return
    const previous = state.pinnedChannelMetadata[id] ?? pin
    if ((name || previous.name) === previous.name && (thumbnail || previous.thumbnail) === previous.thumbnail) return
    // Missing details fall back to the saved ones, which another window may have refreshed.
    return updateSharedSetting(commit, state, 'pinnedChannelMetadata', saved => {
      const current = saved[id] ?? pin
      return { ...saved, [id]: { name: name || current.name, thumbnail: thumbnail || current.thumbnail } }
    })
  },

  // Home customization edits build on the previous edit, so commit them before the save finishes.
  updateHomeSectionLayout: ({ commit, state }, value) => updateOrderedSetting(
    commit,
    state,
    'homeSectionLayout',
    value
  ),

  updateYtDlpAutomaticDownloadRules: ({ commit, state }, update) => {
    // Imports pass a write they authorized when the user started them.
    const authorizedWrite = update?.authorizedWrite
    if (authorizedWrite) update = update.value
    // Capture authorization during the gesture, before earlier saves can delay this one.
    const persist = process.env.IS_ELECTRON
      ? authorizedWrite ?? window.ftElectron.prepareAutomaticDownloadRulesWrite()
      : value => DBSettingHandlers.upsert('ytDlpAutomaticDownloadRules', value)
    // Apply every mutation to saved rules so later edits preserve intervening cleanups.
    pendingAutomaticDownloadRuleUpdate = pendingAutomaticDownloadRuleUpdate.then(async () => {
      if (persist === null) throw new Error('Automatic download rules require a user action')
      const value = typeof update === 'function' ? update(state.ytDlpAutomaticDownloadRules) : update
      await saveSettingEdit(commit, 'ytDlpAutomaticDownloadRules', () => persist(value))
      // Publish successful writes even if a later edit is queued and could fail.
      commit('setYtDlpAutomaticDownloadRules', value)
      return true
    }).catch(error => {
      console.error(error)
      return false
    })
    return settingWrites.track('ytDlpAutomaticDownloadRules', () => pendingAutomaticDownloadRuleUpdate)
  },

  savePlaylistBookmark: ({ dispatch }, bookmark) => dispatch('updateActivePlaylistBookmarks', bookmarks => [
    ...bookmarks.filter(entry => entry?.playlist?.id !== bookmark.playlist.id),
    bookmark,
  ]),

  /** Saves the playlists that a data scope hasn't saved yet, also by another window meanwhile. */
  addPlaylistBookmarks: ({ commit }, { scope, bookmarks: newBookmarks }) => updatePlaylistBookmarksOf(scope, commit, bookmarks => {
    const savedIds = new Set(bookmarks.map(entry => entry?.playlist?.id))
    return [...bookmarks, ...newBookmarks.filter(bookmark => !savedIds.has(bookmark.playlist.id))]
  }),

  removePlaylistBookmark: async ({ dispatch }, playlistId) => {
    const removed = await dispatch(
      'updateActivePlaylistBookmarks',
      bookmarks => bookmarks.filter(bookmark => bookmark?.playlist?.id !== playlistId)
    )
    if (!removed) return false
    await dispatch('unpinRemovedPlaylistBookmarks', [playlistId])
    return true
  },

  // Saving a playlist again should not bring back an old pin. Every profile shares the pins,
  // so one that still saves the playlist keeps it, as does one whose bookmarks can't be read.
  unpinRemovedPlaylistBookmarks: async ({ dispatch }, playlistIds) => {
    const savedIds = await savedPlaylistBookmarkIds().catch(error => {
      console.error(error)
      return null
    })
    if (savedIds === null) return
    const unsavedIds = new Set(playlistIds.filter(id => !savedIds.has(id)))
    if (unsavedIds.size === 0) return
    // Checks the saved pins, which can have one from another window that this one hasn't received yet.
    const unpin = ids => ids.some(id => unsavedIds.has(id)) ? ids.filter(id => !unsavedIds.has(id)) : ids
    await Promise.all([dispatch('updateUserPlaylistsPinnedIds', unpin), dispatch('updatePinnedPlaylistIds', unpin)])
  },

  // Applies `update` to the bookmarks of the active profile: a separate
  // profile's own, or the shared ones.
  updateActivePlaylistBookmarks: ({ commit, rootGetters }, update) =>
    updatePlaylistBookmarksOf(rootGetters.getActiveDataScope, commit, update),

  /**
   * Saves the reset of a data scope's watch statistics: the shared reset, or a
   * separate profile's. A null reset deletes a separate profile's. Another
   * window can save a newer one meanwhile, so with `pendingId` it only
   * acknowledges that pending reset, and with `replacingId` it only replaces
   * that reset.
   * @param {{ scope: string | null, reset: object | null, pendingId?: string, replacingId?: string }} payload
   */
  updateWatchStatsReset: ({ commit, dispatch }, { scope, reset, pendingId, replacingId }) => {
    const replaces = saved => (pendingId === undefined || (saved?.pending === true && saved.id === pendingId)) &&
      (replacingId === undefined || saved?.id === replacingId)
    if (scope === null) {
      return runLockedSettingUpdate('syncServerWatchStatsResetUpdate', async () => {
        if (replaces(await DBSettingHandlers.findValue('syncServerWatchStatsReset'))) {
          await dispatch('updateSyncServerWatchStatsReset', reset)
        }
      })
    }
    // Windows that show other separate profiles save theirs meanwhile.
    return runLockedSettingUpdate('syncServerScopedWatchStatsResets', async () => {
      const saved = await DBSettingHandlers.findValue('syncServerScopedWatchStatsResets')
      const resets = { ...(saved && typeof saved === 'object' ? saved : {}) }
      if (!replaces(resets[scope])) return
      if (reset) resets[scope] = reset
      else delete resets[scope]
      await DBSettingHandlers.upsert('syncServerScopedWatchStatsResets', resets)
      commit('setSyncServerScopedWatchStatsResets', resets)
    })
  },

  // Takes the new list (imports, resets) or a function that derives it from the
  // saved one (sync). These are the shared bookmarks, whichever profile is active.
  updatePlaylistBookmarks: ({ commit }, update) => updateSavedPlaylistBookmarks(
    commit,
    typeof update === 'function' ? update : () => update
  ),

  updateBaseTheme: ({ commit, rootGetters, state }, value) => updateOrderedSetting(
    commit,
    state,
    'baseTheme',
    resolveBaseTheme(value, 'system', rootGetters.getCustomThemes)
  ),

  updateSystemLightTheme: ({ commit, rootGetters, state }, value) => updateOrderedSetting(
    commit,
    state,
    'systemLightTheme',
    resolveSystemTheme(value, 'light', rootGetters.getCustomThemes)
  ),

  updateSystemDarkTheme: ({ commit, rootGetters, state }, value) => updateOrderedSetting(
    commit,
    state,
    'systemDarkTheme',
    resolveSystemTheme(value, 'dark', rootGetters.getCustomThemes)
  ),

  updateIconPack: async ({ commit, state }, value) => {
    if (!isIconPack(value)) return false
    const target = settingTarget('iconPack')
    // The active profile's own icons keep showing.
    const shown = target !== null || !isSettingReplaced('iconPack')
    if (shown && !await setIconPack(value)) return false
    // The profile's own pack is shown again once it is saved, see `applyActiveProfileSettings`.
    if (target !== null) {
      const saved = await updateProfileSetting(commit, target, 'iconPack', value)
      if (!saved && isIconPack(state.iconPack)) await setIconPack(state.iconPack)
      return saved
    }
    return settingWrites.track('iconPack', async () => {
      try {
        await saveSettingEdit(commit, 'iconPack', () => DBSettingHandlers.upsert('iconPack', value))
        commit('setIconPack', value)
        return true
      } catch (error) {
        // Show the pack of the settings that show now, which a profile switch
        // meanwhile can have changed.
        if (shown && isIconPack(state.iconPack)) {
          await setIconPack(state.iconPack)
        }
        console.error(error)
        return false
      }
    })
  },

  /**
   * Gives a profile its own settings, which start as the shared ones, or
   * deletes them so that it uses the shared settings again.
   * @param {{ profileId: string, enabled: boolean }} payload
   * @returns {Promise<boolean>} whether it was saved
   */
  setProfileOwnSettingsEnabled: ({ commit }, { profileId, enabled }) => {
    if (!canHaveOwnSettings(profileId)) return Promise.resolve(false)
    const id = profileSettingsId(profileId)
    return settingWrites.track(id, () => runLockedSettingUpdate(id, async () => {
      const saved = await DBSettingHandlers.findValue(id)
      if (isPlainObject(saved) === enabled) {
        commit('setProfileOwnSettings', { profileId, settings: enabled ? saved : null })
        return
      }
      if (!isPlainObject(saved) && !await profileExists(profileId)) throw new Error('The profile no longer exists')
      // Turning them off saves null rather than deleting them, so other
      // windows and devices learn about it.
      const settings = enabled ? {} : null
      await saveSettingEdit(commit, id, () => DBSettingHandlers.upsert(id, settings), Date.now(),
        changedProfileSettingEditTimeIds(id, saved, settings))
      commit('setProfileOwnSettings', { profileId, settings })
    }))
  },

  /**
   * Lets the active profile use the shared values of settings again. They all
   * go to the profile active now, even if another one becomes active meanwhile.
   * @param {string[]} settingIds
   * @returns {Promise<boolean>} whether every one was saved
   */
  useSharedSettingValue: ({ commit, state }, settingIds) => {
    const profileId = state.profileSettingsState.applied
    const ids = settingIds.filter(isProfileSpecificSetting)
    if (profileId === null || ids.length === 0) return Promise.resolve(false)
    return Promise.all(ids.map(settingId => updateProfileSetting(commit, profileId, settingId, undefined)))
      .then(results => results.every(Boolean))
  },

  /**
   * Saves a repaired value of a shown setting, such as a theme that names a
   * deleted custom theme, where its value comes from: the own settings of the
   * active profile, or the shared ones it inherits.
   * @param {{ settingId: string, value: unknown }} payload
   */
  repairShownSetting: ({ dispatch, state }, { settingId, value }) => {
    const update = () => dispatch(defaultUpdaterId(settingId), value)
    return Object.hasOwn(state.profileSettingsState.shared, settingId) ? update() : withSharedSettings(update)
  },

  /**
   * Replaces the own settings of a profile with restored ones, such as those
   * of a backup. They count as a new edit, so sync keeps them. Saved settings
   * that only a newer version knows stay, as this one can't restore them.
   * @param {{ profileId: string, settings: unknown }} payload
   * @returns {Promise<boolean>} whether they were saved
   */
  restoreProfileSettings: ({ commit }, { profileId, settings }) => {
    if (!canHaveOwnSettings(profileId) || !isPlainObject(settings)) return Promise.resolve(false)
    const id = profileSettingsId(profileId)
    const restored = sanitizeProfileSettings(settings)
    return settingWrites.track(id, () => runLockedSettingUpdate(id, async () => {
      const saved = await DBSettingHandlers.findValue(id)
      if (!isPlainObject(saved) && !await profileExists(profileId)) throw new Error('The profile no longer exists')
      const next = { ...profileSettingsOf(saved, key => !isProfileSpecificSetting(key)), ...restored }
      if (!isPlainObject(saved) || !areJsonValuesEqual(sanitizeProfileSettings(saved), restored)) {
        await saveSettingEdit(commit, id, () => DBSettingHandlers.upsert(id, next), Date.now(),
          changedProfileSettingEditTimeIds(id, sanitizeProfileSettings(saved), restored))
      }
      commit('setProfileOwnSettings', { profileId, settings: next })
    }))
  },

  /**
   * Saves the own settings of a profile from sync, unless they were edited
   * since sync read them, also back to the same value. Settings this device
   * doesn't sync keep their own value, also those only a newer version knows,
   * which this one can hold after going back to an older version.
   * @param {{ profileId: string, settings: Record<string, unknown> | null, previous: Record<string, unknown> | null, updatedAt: Record<string, unknown>, isSynced: (settingId: string) => boolean }} payload
   *   `previous` holds the synced settings as sync read them, null if the profile used the shared settings,
   *   and `updatedAt` the edit times sync read with them, see `syncServerSettingUpdatedAt`
   * @returns {Promise<boolean>} false if they were edited meanwhile
   */
  saveSyncedProfileSettings: ({ commit }, { profileId, settings, previous, updatedAt, isSynced }) => {
    if (!canHaveOwnSettings(profileId)) return Promise.resolve(false)
    const id = profileSettingsId(profileId)
    let saved = false
    return settingWrites.track(id, () => runLockedSettingUpdate(id, async () => {
      const current = await DBSettingHandlers.findValue(id)
      if (!areJsonValuesEqual(syncedProfileSettings(current, isSynced), previous)) return
      // Edits save their edit times before their value, inside the lock this holds.
      if (settingEditedBetween(updatedAt, await readSavedSettingEditTimes(), id)) return
      if (!isPlainObject(current) && !await profileExists(profileId)) return
      const next = isPlainObject(settings)
        ? {
            ...profileSettingsOf(current, key => !isProfileSpecificSetting(key) || !isSynced(key)),
            ...syncedProfileSettings(settings, isSynced),
          }
        : null
      await DBSettingHandlers.upsert(id, next)
      commit('setProfileOwnSettings', { profileId, settings: next })
      saved = true
    })).then(ok => ok && saved)
  },

  /** @param {Iterable<string>} settingIds settings that are not new are ignored */
  markNewSettingsSeen: async ({ dispatch, getters }, settingIds) => {
    const seen = [...settingIds].filter(settingId => getters.getUnseenNewSettings.has(settingId))
    if (seen.length > 0) await dispatch('updateSeenNewSettings', saved => [...new Set([...saved, ...seen])])
  },

  resetSettingToDefault: ({ dispatch }, settingKey) => {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, settingKey)) {
      return
    }

    return dispatch(defaultUpdaterId(settingKey), structuredClone(DEFAULT_SETTINGS[settingKey]))
  },

  updateSettingsPassword: async ({ commit }, value) => {
    try {
      const hashedPassword = await hashPassword(value)

      await DBSettingHandlers.upsert('settingsPassword', hashedPassword)

      commit('setSettingsPassword', hashedPassword)
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  grabUserSettings: async ({ commit, dispatch, getters, state }, { deferSeenMarks = false } = {}) => {
    try {
      // Leaves out the sync server snapshot (and optionally large seen-mark
      // blobs on startup, which load in parallel with subscriptions).
      const withoutSeenMarks = deferSeenMarks && typeof DBSettingHandlers.findStartupSettings === 'function'
      const userSettings = withoutSeenMarks
        ? await DBSettingHandlers.findStartupSettings()
        : await DBSettingHandlers.find()
      // The full read includes the shared seen marks.
      if (!withoutSeenMarks && getDataScope() === null) seenMarksReadScope = null
      commitLoadedSyncServerSnapshot = value => commit('setSyncServerSnapshot', value)
      let landingPageToInitialize = null

      const settingsById = new Map(userSettings.map(entry => [entry._id, entry]))

      const alreadyTriggeredSideEffects = new Set()
      const sideEffectPromises = []

      // The icons load alongside the other settings' side effects. A pack that
      // cannot load is replaced by the other one, which is then saved.
      let iconPackApplied
      // `owner` is the profile whose own pack `value` is, or null for the shared one.
      const applyIconPack = (value, owner = null) => {
        iconPackApplied = dispatch(defaultSideEffectsTriggerId('iconPack'), value).then(async (resolvedValue) => {
          if (resolvedValue === value) return
          if (owner !== null) {
            await updateProfileSetting(commit, owner, 'iconPack', resolvedValue)
          } else {
            await DBSettingHandlers.upsert('iconPack', resolvedValue)
            commit('setIconPack', resolvedValue)
          }
        })
        // A failure is handled where the result is awaited below.
        iconPackApplied.catch(() => {})
      }

      // The default profile shows its own settings from the start, so their
      // side effects run once, with its values. Until the profiles load,
      // `applyActiveProfileSettings` keeps them.
      const profileSettings = collectProfileSettings(userSettings)
      const defaultProfile = settingsById.get('defaultProfile')?.value
      const startupProfile = canHaveOwnSettings(defaultProfile) && Object.hasOwn(profileSettings, defaultProfile)
        ? defaultProfile
        : null
      const startupProfileSettings = sanitizeProfileSettings(profileSettings[startupProfile])

      for (const { _id, value } of userSettings) {
        let resolvedValue = value
        const migrate = _id === 'syncServerUrl' ? migrateSyncServerUrl : _id === 'youTubeAccount' ? migrateYouTubeAccount : null
        const migratedValue = migrate ? migrate(value) : value
        if (migratedValue !== value) {
          try {
            resolvedValue = await withLock(`opentubex-setting-${_id}`, async () => {
              // Migrates what is saved now, as another window may have
              // migrated or replaced it since, so a new sign-in ID can't
              // replace one already in use.
              const saved = await DBSettingHandlers.findValue(_id)
              if (saved === undefined) return value
              const migratedSaved = migrate(saved)
              if (migratedSaved !== saved) await DBSettingHandlers.upsert(_id, migratedSaved)
              return migratedSaved
            })
          } catch (error) {
            console.error(`Failed to migrate ${_id}`, error)
          }
        }
        if (settingsWithSideEffects.includes(_id) && !Object.hasOwn(startupProfileSettings, _id)) {
          if (_id === 'iconPack') {
            applyIconPack(value)
          } else {
            sideEffectPromises.push(
              dispatch(defaultSideEffectsTriggerId(_id), value)
            )
          }
          alreadyTriggeredSideEffects.add(_id)
        }

        // A separate profile shows its own seen marks, see `grabSubscriptionSeenMarks`.
        const mutationId = defaultMutationId(_id)
        if (Object.hasOwn(mutations, mutationId) && shownSeenMarksSetting(_id, getDataScope()) !== null) {
          commit(mutationId, resolvedValue)
        }
      }

      // Settings split out of one that is still a setting, such as Auto Load
      // Comments from Auto Load Next Page, keep the value it gave them. Saving
      // it settles the choice, so a later change of that setting is not
      // copied. For sync, the copy keeps the edit time of that setting instead
      // of counting as a new edit, so a newer choice from another device wins.
      const savedEditTimes = settingsById.get('syncServerSettingUpdatedAt')?.value
      const lastEditOf = names => Math.max(...names.map(name => savedEditTimes?.[name]).filter(time => typeof time === 'number'))
      const savedValues = new Map(userSettings.map(({ _id, value }) => [_id, value]))
      for (const { setting, value, from } of splitOutSettingValues(savedValues)) {
        commit(defaultMutationId(setting), value)
        try {
          // Profiles with their own value of that setting keep it too.
          for (const [profileId, own] of Object.entries(profileSettings)) {
            const split = withSplitOutProfileSettings(own, Object.fromEntries(savedValues))
            if (Object.hasOwn(own, setting) || !Object.hasOwn(split, setting)) continue
            own[setting] = split[setting]
            const id = profileSettingsId(profileId)
            await withProfileSettingsLock(profileId, async () => {
              const name = profileSettingEditTimeId(id, setting)
              const editedAt = lastEditOf(from.map(key => profileSettingEditTimeId(id, key)))
              const saved = await DBSettingHandlers.findValue(id)
              // Another window may have saved a choice since, also to use the
              // shared value, which only leaves its edit time.
              if (!isPlainObject(saved)) {
                delete profileSettings[profileId]
              } else if (Object.hasOwn(saved, setting) || (await readSavedSettingEditTimes())[name] > editedAt) {
                profileSettings[profileId] = saved
              } else {
                const save = () => DBSettingHandlers.upsert(id, { ...saved, [setting]: own[setting] })
                await (Number.isFinite(editedAt) ? saveSettingEdit(commit, name, save, editedAt) : save())
              }
            })
          }
          await withSettingEditLock(setting, async () => {
            const saved = await DBSettingHandlers.findValue(setting)
            // Another window finished this since, and may have saved newer choices.
            if (saved !== undefined) {
              commit(defaultMutationId(setting), saved)
              const excluded = await DBSettingHandlers.findValue('syncServerSettingsExcluded')
              if (excluded !== undefined) commit('setSyncServerSettingsExcluded', excluded)
              return
            }
            const isExcluded = await dispatch('updateSyncServerSettingsExcluded', excluded =>
              from.some(id => excluded.includes(id)) && !excluded.includes(setting) ? [...excluded, setting] : excluded)
            if (!isExcluded) throw new Error('The settings excluded from sync were not saved')
            // Saved last, so the next start retries all of it after a failure.
            const editedAt = lastEditOf(from)
            const save = () => DBSettingHandlers.upsert(setting, value)
            await (Number.isFinite(editedAt) ? saveWithEditTime(commit, setting, save, editedAt) : save())
          })
        } catch (error) {
          console.error(`Failed to save ${setting}`, error)
        }
      }

      // Navigation lists saved before a page joined the default items lack
      // it, as do the default lists earlier versions saved for everyone, so
      // they gain it once.
      let savedNavigationItems = userSettings.find(entry => entry._id === 'navigationItems')?.value
      for (const [migrationSetting, pageId] of [
        [NAVIGATION_TWITCH_MIGRATION_SETTING, 'twitch'],
        [NAVIGATION_NOTES_MIGRATION_SETTING, 'notes'],
      ]) {
        if (userSettings.some(entry => entry._id === migrationSetting)) continue
        try {
          // A failed save leaves the marker unset, so the next launch retries.
          if (Array.isArray(savedNavigationItems) && !savedNavigationItems.includes(pageId)) {
            const items = [...savedNavigationItems, pageId]
            if (!await dispatch('updateNavigationItems', items)) {
              throw new Error('The navigation items were not saved')
            }
            savedNavigationItems = items
          }
          await DBSettingHandlers.upsert(migrationSetting, true)
        } catch (error) {
          console.error(`Failed to add the ${pageId} page to the saved navigation items`, error)
        }
      }

      const preferredCaptionLocaleEntry = settingsById.get('preferredCaptionLocale')
      if (
        preferredCaptionLocaleEntry &&
        preferredCaptionLocaleEntry.value !== state.preferredCaptionLocale
      ) {
        await dispatch('updatePreferredCaptionLocale', preferredCaptionLocaleEntry.value)
      }

      const hasLandingPage = userSettings.some(entry => entry._id === 'landingPage')
      let isFreshInstallation = false
      if (!hasLandingPage) {
        const profiles = await DBProfileHandlers.find()
        isFreshInstallation = userSettings.length === 0 && profiles.length === 0
        const resolvedLandingPage = resolveDefaultLandingPage(isFreshInstallation)
        commit('setLandingPage', resolvedLandingPage)
        landingPageToInitialize = isFreshInstallation
          ? resolvedLandingPage
          : null
      }

      // Nothing is new to a new user, or about settings that were already changed.
      if (!settingsById.has('seenNewSettings')) {
        const changed = [...settingsById.keys(), ...Object.values(profileSettings).flatMap(settings => Object.keys(settings))]
        await dispatch('markNewSettingsSeen', isFreshInstallation ? getters.getUnseenNewSettings : changed)
      }

      const keyboardShortcutsEntry = userSettings.find(entry => entry._id === 'keyboardShortcuts')
      if (keyboardShortcutsEntry) {
        const sanitizedShortcuts = sanitizeKeyboardShortcutOverrides(keyboardShortcutsEntry.value)
        if (sanitizedShortcuts !== keyboardShortcutsEntry.value) {
          await dispatch('updateKeyboardShortcuts', sanitizedShortcuts)
        }
      }

      const legacyPlaybackSpeedSyncEntry = settingsById.get('syncServerSyncPlaybackSpeeds')
      if (!settingsById.has(CHANNEL_SETTINGS_SYNC_MIGRATION_SETTING)) {
        try {
          if (legacyPlaybackSpeedSyncEntry?.value === false) {
            // A failed save leaves the marker unset, so the next launch retries.
            const saved = await dispatch('updateSyncServerSettingsExcluded', excluded =>
              Array.from(new Set([...excluded, 'channelPlaybackSpeeds'])))
            if (!saved) throw new Error('The settings excluded from sync were not saved')
          }
          await DBSettingHandlers.upsert(CHANNEL_SETTINGS_SYNC_MIGRATION_SETTING, true)
        } catch (error) {
          console.error('Failed to migrate saved channel settings sync', error)
        }
      }

      // The chapters and screenshot buttons used to sit on the control bar
      // before its customizable buttons, so saved control bars from before they
      // were customizable keep them there.
      if (!userSettings.some(entry => entry._id === CONTROL_BAR_BUTTONS_MIGRATION_SETTING)) {
        try {
          const savedButtons = userSettings.find(entry => entry._id === 'controlBarButtons')?.value
          if (Array.isArray(savedButtons)) {
            const added = ['chapters', 'screenshot'].filter(id => !savedButtons.includes(id))
            // A failed save leaves the marker unset, so the next launch retries.
            if (added.length > 0 && !await dispatch('updateControlBarButtons', [...added, ...savedButtons])) {
              throw new Error('The control bar buttons were not saved')
            }
          }
          await DBSettingHandlers.upsert(CONTROL_BAR_BUTTONS_MIGRATION_SETTING, true)
        } catch (error) {
          console.error('Failed to migrate the saved control bar buttons', error)
        }
      }

      // Existing logged-in sync users keep sync enabled; everyone else starts off
      // so the default server is not contacted until the user opts in.
      const hasSyncServerEnabledSetting = userSettings.some(entry => entry._id === 'syncServerEnabled')
      if (!hasSyncServerEnabledSetting) {
        const token = typeof state.syncServerToken === 'string' ? state.syncServerToken : ''
        await dispatch('updateSyncServerEnabled', token !== '')
      }

      commit('setProfileSettingsList', profileSettings)
      if (startupProfile !== null) commit('applyProfileSettings', planProfileSettings(state, startupProfile))
      // Also without own settings, so the main process forgets those a
      // reloaded window showed before.
      reportProfileSettings(state)

      for (const _id of settingsWithSideEffects) {
        if (!alreadyTriggeredSideEffects.has(_id)) {
          if (_id === 'iconPack') {
            applyIconPack(state[_id], Object.hasOwn(startupProfileSettings, 'iconPack') ? startupProfile : null)
          } else {
            sideEffectPromises.push(
              dispatch(defaultSideEffectsTriggerId(_id), state[_id])
            )
          }
        }
      }

      await Promise.allSettled(sideEffectPromises)
      await iconPackApplied
      return {
        hasExistingSettings: userSettings.some(({ _id }) => !TUTORIAL_STATE_SETTING_IDS.has(_id)),
        landingPageToInitialize,
        tutorialAudience: userSettings.find(({ _id }) => _id === TUTORIAL_AUDIENCE_SETTING_ID)?.value ?? null,
        lastUsedVersion: userSettings.find(({ _id }) => _id === LAST_USED_VERSION_SETTING_ID)?.value ?? null,
      }
    } catch (errMessage) {
      console.error(errMessage)
      // The renderer no longer preloads a default icon bundle before mounting.
      // Preserve usable fallback icons even when the settings datastore itself
      // cannot be read during startup.
      await sideEffectHandlers.iconPack(null, state.iconPack)
        .then(value => commit('setIconPack', value))
        .catch(console.error)
      return {
        hasExistingSettings: null,
        landingPageToInitialize: null,
        tutorialAudience: null,
        lastUsedVersion: null,
      }
    }
  },

  redirectHomeTabsToLandingPage: async ({ getters }) => {
    if (!process.env.IS_ELECTRON) { return }

    const landingRoute = { path: `/${getters.getLandingPage}` }
    const homeTabs = getters.getTabs.filter(tab => tab.route.path === '/home')
    const navigation = getTabNavigationService()
    await Promise.all(homeTabs.map(tab => navigation.replace(tab.id, landingRoute)))
  },

  // Separate, so the subscription cache sees subscriptions made in other
  // windows while the window starts before it drops unsubscribed channels.
  setupProfileListenerToSyncWindows: ({ commit }) => {
    if (process.env.IS_ELECTRON) {
      window.ftElectron.handleSyncProfiles((event, data) => {
        switch (event) {
          case SyncEvents.GENERAL.CREATE:
            commit('addProfileToList', data)
            break

          case SyncEvents.GENERAL.UPSERT:
            commit('upsertProfileToList', data)
            break

          case SyncEvents.PROFILES.ADD_CHANNEL:
            commit('addChannelToProfiles', data)
            break

          case SyncEvents.PROFILES.REMOVE_CHANNEL:
            commit('removeChannelFromProfiles', data)
            break

          case SyncEvents.GENERAL.DELETE:
            commit('removeProfileFromList', data)
            break

          default:
            if (!applySyncEvent(datastoreApi.profiles, event, data, commit)) console.error('profiles: invalid sync event received')
        }
      })
    }
  },

  // Should be a root action, but we'll tolerate
  setupListenersToSyncWindows: ({ commit, dispatch }) => {
    if (process.env.IS_ELECTRON) {
      const applySavedSetting = (settingId, value) => {
        // Other windows can show another profile's seen marks.
        const seenMarks = shownSeenMarksSetting(settingId, getDataScope())
        if (seenMarks !== undefined) {
          if (seenMarks !== null) commit(defaultMutationId(seenMarks), value)
          return
        }
        const profileId = profileIdFromSettingsId(settingId)
        if (profileId !== null) {
          commit('setProfileOwnSettings', { profileId, settings: isPlainObject(value) ? value : null })
          return
        }
        commit(defaultMutationId(settingId), value)
        // The active profile's own value keeps showing.
        if (!isSettingReplaced(settingId)) applySettingSideEffects({ dispatch }, settingId, value)
        if (settingId === 'syncServerEnabled') {
          dispatch('applySyncServerEnabled', value, { root: true })
        } else if (settingId === 'syncServerAutoSync') {
          dispatch(value ? 'startSyncServerAutoSync' : 'stopSyncServerAutoSync', null, { root: true })
        } else if (settingId === 'syncServerToken') {
          dispatch('applySyncServerToken', null, { root: true }).catch(error => {
            console.error('Failed to refresh sync after a token change in another window', error)
          })
        }
      }

      window.ftElectron.handleSyncSettings((event, data) => {
        switch (event) {
          case SyncEvents.GENERAL.UPSERT:
            // If this window is writing the setting too, either save can end
            // up last, so this window shows the saved value once its writes finish.
            settingWrites.savedElsewhere(data._id, saved => {
              if (saved !== undefined) applySavedSetting(data._id, saved)
            })
            applySavedSetting(data._id, data.value)
            break

          default:
            if (!applySyncEvent(datastoreApi.settings, event, data, commit)) console.error('settings: invalid sync event received')
        }
      })

      // Other windows can show another profile's data.
      window.ftElectron.handleSyncHistory((event, data, scope) => {
        if (scope !== getDataScope()) return
        switch (event) {
          case SyncEvents.GENERAL.UPSERT:
            commit('upsertToHistoryCache', data)
            break

          case SyncEvents.GENERAL.OVERWRITE: {
            const byId = {}
            data.forEach(video => {
              byId[video.videoId] = video
            })

            // It comes pre-sorted, so we don't have to sort it here
            commit('setHistoryCacheSorted', data)
            commit('setHistoryCacheById', byId)
            break
          }

          case SyncEvents.HISTORY.UPDATE_WATCH_PROGRESS:
            commit('updateRecordWatchProgressInHistoryCache', data)
            break

          case SyncEvents.HISTORY.UPDATE_PLAYLIST:
            commit('updateRecordLastViewedPlaylistIdInHistoryCache', data)
            break

          case SyncEvents.GENERAL.DELETE:
            commit('removeFromHistoryCacheById', data)
            break

          case SyncEvents.GENERAL.DELETE_ALL:
            commit('setHistoryCacheSorted', [])
            commit('setHistoryCacheById', {})
            clearSeekHistories()
            break

          default:
            if (!applySyncEvent(datastoreApi.history, event, data, commit)) console.error('history: invalid sync event received')
        }
      })

      window.ftElectron.handleSyncWatchStats((event, data, scope) => {
        if (scope !== getDataScope()) return
        if (!applySyncEvent(datastoreApi.watchStats, event, data, commit)) console.error('watch stats: invalid sync event received')
      })

      window.ftElectron.handleSyncRecommendations(data => {
        if ((data?.scope ?? null) !== getDataScope()) return
        dispatch('receiveRecommendationUpdate', data).catch(error => console.error('Could not sync recommendation learning', error))
      })

      window.ftElectron.handleSyncSearchHistory((event, data, scope) => {
        if (scope !== getDataScope()) return
        switch (event) {
          case SyncEvents.GENERAL.UPSERT:
            commit('upsertSearchHistoryEntryToList', data)
            break

          case SyncEvents.GENERAL.OVERWRITE:
            // It comes pre-sorted, so we don't have to sort it here
            commit('setSearchHistoryEntries', data)
            break

          case SyncEvents.GENERAL.DELETE:
            commit('removeSearchHistoryEntryFromList', data)
            break

          case SyncEvents.GENERAL.DELETE_ALL:
            commit('setSearchHistoryEntries', [])
            break

          default:
            console.error('search history: invalid sync event received')
        }
      })

      // Keys name their profile, so the records of other data scopes match no
      // comments shown. Only clearing every pin sends no records, which nothing
      // shown needs. Installed by the first comment section instead, the
      // handler kept it and its watch page from being collected.
      window.ftElectron.handleSyncCommentPins((_event, records) => {
        if (Array.isArray(records)) emitCommentPinsChanged(records)
      })

      window.ftElectron.handleSyncPlaylists((event, data, scope) => {
        if (scope !== getDataScope()) return
        switch (event) {
          case SyncEvents.GENERAL.CREATE:
            commit('addPlaylists', data)
            break

          case SyncEvents.GENERAL.DELETE:
            commit('removePlaylist', data)
            break

          case SyncEvents.GENERAL.UPSERT:
            commit('upsertPlaylistToList', data)
            break

          case SyncEvents.PLAYLISTS.UPSERT_VIDEO:
            commit('addVideo', data)
            break

          case SyncEvents.PLAYLISTS.UPSERT_VIDEOS:
            commit('addVideos', data)
            break

          case SyncEvents.PLAYLISTS.DELETE_VIDEO:
            commit('removeVideo', data)
            break

          case SyncEvents.PLAYLISTS.DELETE_VIDEOS:
            commit('removeVideos', data)
            break

          default:
            if (!applySyncEvent(datastoreApi.playlists, event, data, commit)) console.error('playlists: invalid sync event received')
        }
      })

      window.ftElectron.handleSyncSubscriptionCache((event, data) => {
        switch (event) {
          case SyncEvents.SUBSCRIPTION_CACHE.UPDATE_VIDEOS_BY_CHANNEL:
            commit('updateVideoCacheByChannel', data)
            break

          case SyncEvents.SUBSCRIPTION_CACHE.UPDATE_LIVE_STREAMS_BY_CHANNEL:
            commit('updateLiveCacheByChannel', data)
            break

          case SyncEvents.SUBSCRIPTION_CACHE.UPDATE_SHORTS_BY_CHANNEL:
            commit('updateShortsCacheByChannel', data)
            break

          case SyncEvents.SUBSCRIPTION_CACHE.UPDATE_SHORTS_WITH_CHANNEL_PAGE_SHORTS_BY_CHANNEL:
            commit('updateShortsCacheWithChannelPageShorts', data)
            break

          case SyncEvents.SUBSCRIPTION_CACHE.UPDATE_COMMUNITY_POSTS_BY_CHANNEL:
            commit('updatePostsCacheByChannel', data)
            break

          case SyncEvents.GENERAL.DELETE_MULTIPLE:
            commit('clearCachesForManyChannels', data)
            break

          case SyncEvents.GENERAL.DELETE_ALL:
            commit('clearCaches', data)
            break

          default:
            if (!applySyncEvent(datastoreApi.subscriptionCache, event, data, commit)) console.error('subscription-cache: invalid sync event received')
        }
      })
    }
  }
}

/**********************/
/*
 * DO NOT TOUCH ANYTHING BELOW
 * (unless you plan to change the architecture of this module)
 */

const getters = {}
const mutations = {}
const actions = {}
const runSettingUpdate = createSettingUpdateQueue()
/** Saves a shared setting and shows it, unless a newer change of this window waits. */
const saveSetting = ({ commit, state }, settingId, value, show) => settingWrites.track(settingId, () => runSettingUpdate(settingId, async isLatest => {
  try {
    // Once its edit time is saved, the value must be saved too, even if a newer update replaced it.
    await saveSettingEdit(commit, settingId, () => DBSettingHandlers.upsert(settingId, value))
  } catch (error) {
    settingWrites.failed(settingId, saved => {
      if (saved !== undefined && !areJsonValuesEqual(saved, sharedSettingValue(state, settingId))) show(saved)
    })
    throw error
  }
  if (isLatest()) show(value)
}))
let pendingAutomaticDownloadRuleUpdate = Promise.resolve()

// Build default getters, mutations and actions for every setting id
for (const settingId of Object.keys(state)) {
  const getterId = defaultGetterId(settingId)
  const mutationId = defaultMutationId(settingId)
  const updaterId = defaultUpdaterId(settingId)
  // Resolves to whether the write was saved; superseded writes count as saved.
  const handleUpdateError = error => {
    console.error(error)
    if (['scheduledBackupEnabled', 'scheduledBackupInterval', 'scheduledBackupKeepCount'].includes(settingId)) throw error
    return false
  }

  getters[getterId] = (state) => state[settingId]
  // The shared value, see `assignSharedSetting`
  mutations[mutationId] = (state, value) => assignSharedSetting(state, settingId, value)

  const triggerId = settingsWithSideEffects.includes(settingId) ? defaultSideEffectsTriggerId(settingId) : null
  if (triggerId !== null) actions[triggerId] = sideEffectHandlers[settingId]

  actions[updaterId] = (context, value) => {
    const { commit, dispatch } = context
    const target = settingTarget(settingId)
    if (target !== null) return updateProfileSetting(commit, target, settingId, value)
    return saveSetting(context, settingId, value, shown => {
      // The active profile's own value keeps showing.
      if (triggerId !== null && !isSettingReplaced(settingId)) dispatch(triggerId, shown)

      commit(mutationId, shown)
    }).then(() => true, handleUpdateError)
  }
}

for (const settingId of Object.keys(DEFAULT_SETTINGS)) {
  const ownUpdater = Object.hasOwn(customActions, defaultUpdaterId(settingId))
  if (!SHARED_ONLY_SETTINGS.has(settingId) && (!ownUpdater || PROFILE_ROUTED_CUSTOM_SETTINGS.has(settingId))) {
    PROFILE_SPECIFIC_SETTINGS.add(settingId)
  }
}

// Older versions keep the credentials in the instance URL, and sync and
// export it that way. Save them as their own setting instead.
const saveDefaultInvidiousInstance = actions.updateDefaultInvidiousInstance
actions.updateDefaultInvidiousInstance = async (context, value) => {
  const { instance, credentials } = splitInvidiousInstanceCredentials(value)
  if (credentials && !await context.dispatch('updateInvidiousInstanceCredentials', credentials)) return false
  return saveDefaultInvidiousInstance(context, instance)
}

// Add all custom data/logic to their respective objects
Object.assign(state, customState)
Object.assign(getters, customGetters)
Object.assign(mutations, customMutations)
Object.assign(actions, customActions)

for (const settingId of Object.keys(NEW_SETTINGS)) {
  const updaterId = defaultUpdaterId(settingId)
  const update = actions[updaterId]
  actions[updaterId] = (context, value) => {
    context.dispatch('markNewSettingsSeen', [settingId])
    return update(context, value)
  }
}

export default {
  state,
  getters,
  actions,
  mutations
}
