/**
 * Lightweight Vuex shell for the sync-server module. Keeps sync client,
 * encryption, and BIP39 recovery-phrase code out of the initial renderer bundle
 * until sync is enabled or a sync action is actually invoked.
 */

import { isUnfinishedSyncDisconnect } from '../../helpers/sync-server-errors.js'

export function activityAccountKey(settings) {
  // NeDB rejects dots in field names. A JSON escape preserves the account identity.
  return JSON.stringify([
    settings.syncServerUrl,
    settings.syncServerUsername,
    settings.syncServerDeviceId,
  ]).replaceAll('.', '\\u002e')
}

export function unclearedActivity(entries, settings) {
  const cutoff = settings.syncServerActivityClearedThrough?.[activityAccountKey(settings)]
  return typeof cutoff === 'string'
    ? entries.filter(entry => entry.id.split(':')[0] > cutoff)
    : entries
}

let loadedModule = null
let loadPromise = null

function loadSyncServerModule() {
  if (loadedModule) return Promise.resolve(loadedModule)
  loadPromise ??= import('./sync-server').then(({ default: mod }) => {
    loadedModule = mod
    return mod
  }).catch(error => {
    loadPromise = null
    throw error
  })
  return loadPromise
}

function isSyncConfigured(rootState) {
  return Boolean(rootState?.settings?.syncServerEnabled && rootState?.settings?.syncServerToken)
}

const state = {
  syncServerLiveSupported: false,
  syncServerActivity: [],
  syncServerStatus: 'idle',
  syncServerProgress: null,
  syncServerError: '',
  /** Whether the error should not be notified because the next sync retries it */
  syncServerErrorQuiet: false,
  syncServerHistorySupported: null,
  syncServerWatchStatsSupported: null,
  syncServerLiveRemindersSupported: null,
  syncServerLiveRemindersPending: false,
  /** Whether this device has deletions it failed to share with other devices */
  syncServerDeletionMarksPending: false,
  syncServerNotificationDismissalsSupported: null,
  syncServerSearchHistorySupported: null,
  syncServerCommentPinsSupported: null,
  syncServerSeparateProfilesSupported: null,
  syncServerOtherDeviceSessions: [],
  syncServerDevices: {},
  /** Deletions the last sync stopped at, until the user reviews them */
  syncServerPendingDeletion: null,
  /** The OIDC flow waiting for the browser: 'login', 'delete', or null */
  syncServerOidcPending: null,
}

const getters = {
  getSyncServerLiveSupported: state => state.syncServerLiveSupported,
  getSyncServerActivity: (state, _getters, rootState) => unclearedActivity(state.syncServerActivity, rootState.settings),
  getSyncServerDevices: (state, _getters, rootState) => Object.entries(state.syncServerDevices)
    .filter(([id]) => id !== rootState.settings.syncServerDeviceId)
    .map(([id, device]) => ({ id, ...device })),
  getSyncServerStatus: state => state.syncServerStatus,
  getSyncServerProgress: state => state.syncServerProgress,
  getSyncServerError: state => {
    if (!state.syncServerError) return ''
    return loadedModule ? loadedModule.getters.getSyncServerError(state) : state.syncServerError
  },
  getSyncServerErrorQuiet: state => state.syncServerErrorQuiet,
  getSyncServerPendingDeletion: state => state.syncServerPendingDeletion,
  getSyncServerOidcPending: state => state.syncServerOidcPending,
  getSyncServerHistorySupported: state => state.syncServerHistorySupported,
  getSyncServerWatchStatsSupported: state => state.syncServerWatchStatsSupported,
  getSyncServerLiveRemindersSupported: state => state.syncServerLiveRemindersSupported,
  getSyncServerNotificationDismissalsSupported: state => state.syncServerNotificationDismissalsSupported,
  getSyncServerSearchHistorySupported: state => state.syncServerSearchHistorySupported,
  getSyncServerCommentPinsSupported: state => state.syncServerCommentPinsSupported,
  getSyncServerSeparateProfilesSupported: state => state.syncServerSeparateProfilesSupported,
  getSyncServerOtherDeviceSessions: state => state.syncServerOtherDeviceSessions.map(session => ({
    ...session,
    syncDeviceName: state.syncServerDevices[session.syncDeviceId]?.name ?? '',
  })),
  getShowOtherDeviceSessions: (state, getters) => getters.getSyncServerEnabled &&
    getters.getSyncServerToken !== '' &&
    getters.getSyncServerPrivacyMode === 'enhanced' &&
    getters.getSyncServerSyncSessions &&
    !getters.getSyncServerSharedTabs &&
    state.syncServerOtherDeviceSessions.length > 0,
}

// Actions that do nothing when sync is unconfigured and the full module has not
// loaded yet, so startup and local edits never pull the sync chunk while off.
const SKIP_WHEN_UNCONFIGURED = new Set([
  'initializeSyncServer',
  'startSyncServerLive',
  'stopSyncServerLive',
  'startSyncServerAutoSync',
  'restartSyncServerAutoSync',
  'stopSyncServerAutoSync',
  'scheduleSyncServer',
  'flushPendingSyncServerEdits',
  'resumeHiddenEventSyncs',
  'applySyncServerDataScope',
])

const ACTION_NAMES = [
  'stopSyncServerLive',
  'startSyncServerLive',
  'applySyncServerToken',
  'clearSyncServerActivity',
  'refreshSyncServerEvents',
  'sendSyncServerVideo',
  'openSyncServerSession',
  'deleteSyncServerSession',
  'deleteSyncServerDeviceSessions',
  'deleteSyncServerSessions',
  'replaceSyncWatchStatsDevice',
  'completeSyncServerPairing',
  'authenticateSyncServer',
  'loginSyncServerWithOidc',
  'receiveSyncServerOidcCallback',
  'cancelSyncServerOidc',
  'expireSyncServerSession',
  'forgetRestoredSyncServerDevice',
  'disconnectSyncServer',
  'deleteSyncServerAccount',
  'deleteSyncServerOidcAccount',
  'syncWithSyncServer',
  'resolveSyncServerDeletion',
  'dismissSyncServerDeletion',
  'applySyncServerDataScope',
  'syncSyncServerInBackground',
  'initializeSyncServer',
  'startSyncServerAutoSync',
  'refreshSyncServerDevices',
  'replaceSyncServerToken',
  'replaceSyncServerPasswordToken',
  'restartSyncServerAutoSync',
  'stopSyncServerAutoSync',
  'scheduleSyncServer',
  'flushPendingSyncServerEdits',
  'resumeHiddenEventSyncs',
  'setSyncServerAutoSync',
  'applySyncServerEnabled',
  'setSyncServerEnabled',
]

const actions = Object.fromEntries(ACTION_NAMES.map(name => [
  name,
  async (context, payload) => {
    // Starting also finishes a disconnect that stopped halfway.
    if (!loadedModule && SKIP_WHEN_UNCONFIGURED.has(name) && !isSyncConfigured(context.rootState) &&
        !(name === 'initializeSyncServer' && isUnfinishedSyncDisconnect(context.rootState?.settings ?? {}))) {
      return
    }
    const mod = await loadSyncServerModule()
    return mod.actions[name](context, payload)
  }
]))

const mutations = {
  setSyncServerLiveSupported(state, supported) {
    state.syncServerLiveSupported = supported
  },
  setSyncServerActivity(state, entries) {
    state.syncServerActivity = entries
  },
  setSyncServerStatus(state, status) {
    state.syncServerStatus = status
  },
  setSyncServerProgress(state, progress) {
    state.syncServerProgress = progress
  },
  setSyncServerError(state, error) {
    state.syncServerError = error
    state.syncServerErrorQuiet = false
  },
  setSyncServerQuietError(state, error) {
    state.syncServerError = error
    state.syncServerErrorQuiet = true
  },
  setSyncServerHistorySupported(state, supported) {
    state.syncServerHistorySupported = supported
  },
  setSyncServerWatchStatsSupported(state, supported) {
    state.syncServerWatchStatsSupported = supported
  },
  setSyncServerLiveRemindersSupported(state, supported) {
    state.syncServerLiveRemindersSupported = supported
  },
  setSyncServerLiveRemindersPending(state, pending) {
    state.syncServerLiveRemindersPending = pending
  },
  setSyncServerDeletionMarksPending(state, pending) {
    state.syncServerDeletionMarksPending = pending
  },
  setSyncServerOidcPending(state, kind) {
    state.syncServerOidcPending = kind
  },
  setSyncServerNotificationDismissalsSupported(state, supported) {
    state.syncServerNotificationDismissalsSupported = supported
  },
  setSyncServerSearchHistorySupported(state, supported) {
    state.syncServerSearchHistorySupported = supported
  },
  setSyncServerCommentPinsSupported(state, supported) {
    state.syncServerCommentPinsSupported = supported
  },
  setSyncServerSeparateProfilesSupported(state, supported) {
    state.syncServerSeparateProfilesSupported = supported
  },
  setSyncServerOtherDeviceSessions(state, sessions) {
    state.syncServerOtherDeviceSessions = sessions
  },
  setSyncServerDevices(state, devices) {
    state.syncServerDevices = devices
  },
  setSyncServerPendingDeletion(state, details) {
    state.syncServerPendingDeletion = details
  },
}

export default { state, getters, actions, mutations }
