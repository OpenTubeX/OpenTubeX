// @ts-check
// Loads the library like src/renderer/App.vue, in two steps: `start` reads what
// the first screen needs, and `loadLibrary` the rest, once that screen shows.
import { effectScope, ref } from 'vue'
import { version } from '../../package.json'
import { setDataScope } from '../datastores/handlers/dataScope.js'
import { DBProfileHandlers, DBSettingHandlers, DBSubscriptionCacheHandlers } from '../datastores/handlers/index'
import { waitForDatastores } from '../datastores/index'
import { useBackgroundServices } from '../renderer/composables/useBackgroundServices'
import { handleRestoredAndroidAppData } from '../renderer/helpers/androidStorage.js'
import { observeAndroidNetworkState } from '../renderer/helpers/androidUi'
import { migrateLegacyCommentPins } from '../renderer/helpers/commentPins.js'
import { loadCustomThemes } from '../renderer/helpers/customTheme.js'
import { initializeNetworkRecovery, installNetworkFetch } from '../renderer/helpers/networkRecovery'
import { setNetworkState } from '../renderer/helpers/player/networkQualityLimit'
import { holdSyncServerUntil } from '../renderer/helpers/syncServerStartupHold.js'
import { getLastUsedVersion, initializeTutorial, setLastUsedVersion } from '../renderer/helpers/tutorialState.js'
import { showToast } from '../renderer/helpers/utils'
import { supportsYtDlp } from '../renderer/helpers/ytDlpCapabilities'
import i18n from '../renderer/i18n/index'
import store from '../renderer/store/index'
import { bufferYtDlpDownloadEvents } from '../renderer/startup/ytDlpDownloadEvents'
import { snapshot, watchSettings } from './api/settings.js'
import { keepInstancesFresh } from './instances.js'

/** @type {any} */
const t = i18n.global.t

/** @type {Promise<any> | null} */
let started = null
/** @type {Promise<void> | null} */
let loaded = null
/** @type {Promise<unknown>} */
let profilesReady = Promise.resolve()

/** The locale the interface shows, such as `de-DE`. */
function currentLocale() {
  return String(i18n.global.locale.value)
}

/** @param {{ profile?: string }} [input] the active profile of the page that this one replaces */
export function start({ profile } = {}) {
  started ??= readLibraryStart(profile)
  return started
}

/** @param {string} [profile] */
async function readLibraryStart(profile) {
  installNetworkFetch({ checkInternet: true, internetChecksEnabled: false })
  if (supportsYtDlp) bufferYtDlpDownloadEvents()
  await waitForDatastores()
  // Only this platform's handlers have these.
  const [settings, profiles, subscriptionCache] = /** @type {any[]} */ ([DBSettingHandlers, DBProfileHandlers, DBSubscriptionCacheHandlers])
  settings.prefetchStartupSettings?.()
  profiles.prefetchAll?.()
  settings.prefetchSeenMarks?.()
  subscriptionCache.prefetchStartupSnapshot?.()
  observeAndroidNetworkState(setNetworkState).catch(error => console.error('Failed to observe metered and roaming networks:', error))

  const tutorialState = await store.dispatch('grabUserSettings', { deferSeenMarks: true })
  // Defaults must never pass for the user's settings, which sync would then spread.
  if (tutorialState.hasExistingSettings === null) throw new Error(t('Storage Startup Error.Message'))
  // Restored app data must not sync as the installation it came from.
  holdSyncServerUntil(handleRestoredAndroidAppData(store))
  store.watch(() => store.getters.getInternetConnectivityChecks,
    enabled => initializeNetworkRecovery().setInternetChecksEnabled(enabled), { immediate: true, flush: 'sync' })

  const instances = store.dispatch('fetchInvidiousInstancesFromFile').catch(error => console.error(error))
  profilesReady = store.dispatch('grabAllProfiles', t('Profile.All Channels'))
  // A failed load is no empty catalog, so it repairs no theme selections.
  const themes = loadCustomThemes().then(
    customThemes => store.commit('setCustomThemes', customThemes),
    error => console.error('Failed to load the custom themes', error))
  const hasProfiles = await profilesReady
  // What plays on belongs to the profile that was active, not to the default one.
  if (profile !== undefined && store.getters.profileById(profile)) store.commit('setActiveProfile', profile)
  await loadStartScope()
  // The rest of the history and the playlists loads once the app shows. Until
  // then, writes to them wait.
  store.commit('setHistoryDeferred', true)
  store.commit('setPlaylistsDeferred', true)
  await Promise.all([themes, instances, store.dispatch('grabAllSubscriptions', { useStartupSnapshot: true })])
  if (tutorialState.landingPageToInitialize !== null) await store.dispatch('updateLandingPage', tutorialState.landingPageToInitialize)
  if (store.getters.getDefaultInvidiousInstance === '') await store.dispatch('setRandomCurrentInvidiousInstance')

  const lastUsedVersion = getLastUsedVersion(tutorialState.lastUsedVersion)
  const hasInstallation = tutorialState.hasExistingSettings === true || hasProfiles === true ? true : hasProfiles === null ? null : false
  const showTutorial = await initializeTutorial(hasInstallation, lastUsedVersion, tutorialState.tutorialAudience)
  if (hasInstallation !== null || lastUsedVersion !== null) setLastUsedVersion(version, tutorialState.lastUsedVersion)

  store.watch(() => store.getters.getActiveDataScope, () => {
    // It lists the files of the previous profile
    store.commit('setShowOpenFilePrompt', false)
    store.dispatch('loadDataScope')
  })
  watchSettings()
  return { locale: currentLocale(), settings: snapshot(), showTutorial, version }
}

/** A profile with separate data shows its own library from the start. */
async function loadStartScope() {
  const scope = store.getters.getActiveDataScope
  if (scope !== null) {
    setDataScope(scope)
    store.commit('setSubscriptionSeenVideos', '[]')
    store.commit('setSubscriptionSeenPosts', '[]')
    await store.dispatch('loadWatchQueueScope', scope)
    if (store.getters.getEnableWatchStats) store.dispatch('grabWatchStats')
  }
  await store.dispatch('grabSubscriptionSeenMarks').catch(error => {
    console.error(error)
    store.dispatch('markDataScopeIncomplete', scope)
  })
  await store.dispatch('loadDataScope')
}

/** Reads the rest of the library, then starts the services that change it. */
export function loadLibrary() {
  loaded ??= readRest()
  return loaded
}

async function readRest() {
  await start()
  const results = await Promise.allSettled([
    store.dispatch('ensureFullSubscriptionCacheLoaded'),
    store.dispatch('ensureHistoryLoaded'),
    store.dispatch('ensurePlaylistsLoaded'),
    store.dispatch('grabSearchHistoryEntries'),
    // Older versions kept the pins in the local storage. Sync waits for them.
    profilesReady.then(profiles => profiles === null ? undefined : migrateLegacyCommentPins(store.getters.getProfileList)),
  ])
  for (const result of results) {
    if (result.status === 'rejected') console.error('Failed to load the library', result.reason)
  }
  // Syncs, refreshes and writes read what is still missing again, and stop while it is.
  effectScope(true).run(() => {
    const services = useBackgroundServices({ store, dataReady: ref(true), t })
    services.startLibraryServices()
    services.startSubscriptionAutoRefresh()
    services.startBackgroundMonitors()
  })
  keepInstancesFresh()
  // v0.30.2 and older kept avatars here, by the IDs of the opened videos
  localStorage.removeItem('channelThumbnailCache')
  localStorage.removeItem('videoAvatarCache')
  store.dispatch('loadAndroidProxySettings').catch(error => {
    console.error('Failed to load the proxy settings', error)
    showToast({
      message: t('Settings.Proxy Settings["Error getting network information. Is your proxy configured properly?"]'),
      icon: ['fas', 'circle-exclamation'],
    })
  })
  startDownloads()
}

/** Reads the list of downloads once. The page of a video needs it before the rest of the library. */
export function startDownloads() {
  if (!supportsYtDlp) return
  import('../renderer/startup/ytDlpDownloads')
    .then(({ startYtDlpDownloads }) => startYtDlpDownloads(store, i18n))
    .catch(error => console.warn('Could not load download history', error))
}
