// @ts-check
// Small states the app's bars show: sync, progress, the connection, the
// notification bell and the profile.
import { ref } from 'vue'
import { areProfilesSearchable } from '../../renderer/composables/useProfileSearch'
import { getProfileTextColor } from '../../renderer/helpers/colors'
import { getCustomIconImageSource } from '../../renderer/helpers/customIcons'
import { hidesConnectionStatus, ipBlockRecoveryRunEvents } from '../../renderer/helpers/ipBlockRecoveryRun'
import { connectionEvents, getConnectionState } from '../../renderer/helpers/networkRecovery'
import { PROFILE_ICONS } from '../../renderer/helpers/profileIcons'
import { switchActiveProfile, translateProfileName } from '../../renderer/helpers/profileSwitching'
import { getFirstCharacter } from '../../renderer/helpers/strings'
import { syncProgressLabel } from '../../renderer/helpers/syncProgressLabel'
import { showToast } from '../../renderer/helpers/utils'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { formatMediumDateTime } from '../../renderer/helpers/dateFormat'

/** @type {any} */
const t = i18n.global.t

const connection = ref('online')
const networkAvailable = ref(true)

function updateConnection() {
  const state = getConnectionState()
  // The IP block recovery script may take the connection down on purpose.
  connection.value = hidesConnectionStatus(state) ? 'online' : state
  networkAvailable.value = navigator.onLine !== false
}

export function observeConnection() {
  updateConnection()
  connectionEvents.addEventListener('change', updateConnection)
  ipBlockRecoveryRunEvents.addEventListener('change', updateConnection)
  window.addEventListener('online', updateConnection)
  window.addEventListener('offline', updateConnection)
}

/** @param {any} profile */
function toProfile(profile) {
  const name = translateProfileName(profile, t)
  const { icon } = profile
  return {
    id: profile._id,
    name,
    initial: name ? getFirstCharacter(name, i18n.global.locale.value) : '',
    // A color, or `var(--token)` for one of the theme's
    background: profile.bgColor,
    foreground: getProfileTextColor(profile),
    image: getCustomIconImageSource(icon) || null,
    icon: icon?.type === 'icon' && PROFILE_ICONS.includes(icon.value) ? icon.value : null,
    emoji: icon?.type === 'emoji' && typeof icon.value === 'string' ? icon.value : null,
    isSeparate: profile.separate === true,
    hasOwnSettings: store.getters.getProfileOwnSettings(profile._id) !== null,
  }
}

function manualSync() {
  const { getters } = store
  if (!getters.getSyncServerEnabled || getters.getSyncServerToken === '' || getters.getSyncServerAutoSync) return null
  const label = t('Settings.Sync Settings.Sync Now')
  const lastSyncAt = getters.getSyncServerLastSyncAt
  if (!lastSyncAt) return { label, hint: '' }
  const date = formatMediumDateTime(lastSyncAt, i18n.global.locale.value, getters.getDateFormat, getters.getTimeFormat)
  return { label, hint: t('Settings.Sync Settings.Last synced', { date }) }
}

export const statusSlices = {
  'shell.status': () => {
    const { getters } = store
    const syncing = getters.getSyncServerStatus === 'syncing'
    return {
      syncing,
      syncLabel: syncing ? syncProgressLabel(t, getters.getSyncServerProgress?.stage) : '',
      manualSync: manualSync(),
      connection: connection.value,
      networkAvailable: networkAvailable.value,
      profile: toProfile(getters.getActiveProfile),
      canSendTabs: getters.getSyncServerEnabled && getters.getSyncServerLiveSupported,
      hasSettingsPassword: getters.getSettingsPassword !== '',
    }
  },
  /** The mean of everything that runs, from 0 to 100, or null while nothing does. */
  'shell.progress': () => {
    const { getters } = store
    const percentages = getters.getProgressOperations.map((/** @type {any} */ operation) => operation.percentage ?? 0)
    if (getters.getSubscriptionFeedRefreshInProgress) percentages.push(getters.getSubscriptionFeedRefreshProgress)
    return percentages.length === 0
      ? null
      : percentages.reduce((/** @type {number} */ sum, /** @type {number} */ value) => sum + value, 0) / percentages.length
  },
  'shell.profiles': () => ({
    activeId: store.getters.getActiveProfile._id,
    profiles: store.getters.getProfileList.map(toProfile),
    searchable: areProfilesSearchable(),
  }),
}

export const statusApi = {
  /** @param {{ id: string }} input */
  'shell.switchProfile': ({ id }) => {
    const profile = store.getters.getProfileList.find((/** @type {any} */ candidate) => candidate._id === id)
    if (profile) switchActiveProfile(store, profile, t)
  },
  'shell.syncNow': async () => {
    if (store.getters.getSyncServerStatus === 'syncing') return
    const previousError = store.getters.getSyncServerError
    try {
      if (await store.dispatch('syncWithSyncServer') !== null) {
        showToast({ message: t('Settings.Sync Settings.Sync completed'), icon: ['fas', 'arrows-rotate'] })
      }
    } catch {
      // A changed error shows by itself, see `watchSyncErrors`.
      const error = store.getters.getSyncServerError
      if (error !== '' && error === previousError && !store.getters.getSyncServerPendingDeletion) showSyncError(error)
    }
  },
}

/** @param {string} error */
export function showSyncError(error) {
  showToast({ message: t('Settings.Sync Settings.Sync failed', { error }), icon: ['fas', 'circle-exclamation'] })
}

/** @param {() => boolean} showsSyncSettings whether the sync settings are on screen, which show the error themselves */
export function watchSyncErrors(showsSyncSettings) {
  store.watch(() => [store.getters.getSyncServerError, store.getters.getSyncServerErrorQuiet], ([error, quiet]) => {
    // Blocked deletions have their own notification that opens their review.
    if (error === '' || quiet || showsSyncSettings() || store.getters.getSyncServerPendingDeletion) return
    showSyncError(error)
  }, { immediate: true })
}
