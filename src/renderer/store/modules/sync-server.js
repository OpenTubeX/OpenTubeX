import { toRaw } from 'vue'
import { runBackgroundJob } from '../../helpers/background-jobs.js'
import { SyncLiveConnectionState, SyncCollectionCache, createSyncActivity, validateDeviceRequest, watchSyncChanges } from '../../helpers/sync-server-live'
import i18n from '../../i18n/index'
import { openExternalLink, showToast, showToastOnAllTabs } from '../../helpers/utils'
import { tabs as platformTabs } from '../../platform/tabs'
import { isAppHidden } from '../../helpers/appVisibility.js'
import { afterPageGestures } from '../../helpers/pageGestures'
import {
  holdAndroidBackgroundWork,
  isAndroidBackgroundRenderer,
  onAndroidWindowBlur,
  onPeriodicBackgroundTask,
} from '../../helpers/androidBackgroundSync.js'
import { checkConnection, connectionEvents, getConnectionState } from '../../helpers/networkRecovery.js'
import { ipBlockRecoveryRunEvents, isIpBlockRecoveryRunning } from '../../helpers/ipBlockRecoveryRun.js'
import {
  SyncServerClient,
  createSyncWriteId,
  forgetSyncDeviceId,
  getSavedOtherDeviceSessions,
  normalizeSyncServerUrl,
  syncHistory,
  syncPlaylistBookmarks,
  syncPlaylists,
  syncProfiles,
  syncSessions,
  syncSeparateProfiles,
  syncSettings,
  syncSubscriptions
} from '../../helpers/sync-server'
import {
  SyncServerCancelledError,
  SyncServerTabRevocationPendingError,
  SyncServerUnsupportedError,
  SyncServerDataLossError,
  SYNC_SERVER_SESSION_EXPIRED_MESSAGE,
  SYNC_SERVER_RESTORED_DEVICE_MESSAGE,
  SYNC_SIGN_IN_SAVE_FAILED_MESSAGE,
  SYNC_PRIVACY_PASSPHRASE_INCORRECT_MESSAGE,
  SYNC_SAVED_PRIVACY_KEY_REJECTED_MESSAGE,
  localizeSyncErrorMessage,
  expiredSyncSession,
  isExpiredSessionReauthentication,
  isUnfinishedSyncDisconnect,
  UNFINISHED_DISCONNECT_SETTINGS,
  isAccountDeletedError,
  isSessionExpiredError,
  isServerBusyError,
  isUnknownWriteOutcome
} from '../../helpers/sync-server-errors'
import {
  EncryptedSyncAdapter,
  createEmptySyncDocument,
  decryptLegacySyncDocument,
  decryptSyncDocument,
  encryptSyncChange,
  encryptSyncDocument,
  encryptSyncEvent,
  loadLegacySyncDocument,
  migrateLegacyPlaybackSpeedsToSettings,
  readSyncCollection,
  SYNC_EVENT_CONTEXT,
  SYNC_LEGACY_DOCUMENT_CONTEXT,
  syncCollectionContext,
  verifyPrivacyKey,
} from '../../helpers/sync-server-privacy'
import {
  assertValidPrivacyPassphrase,
  preparePrivacyKeyFromPassphrase,
} from '../../helpers/sync-server-recovery-phrase'
import {
  encryptSyncServerDeviceInfo,
  loadSyncServerDevices,
} from '../../helpers/sync-server-sessions'
import { mergePlaylistBookmarkConflict } from '../../helpers/playlist-bookmarks'
import { getPreviousSyncSessions, removeSyncDeviceSessions, removeSyncSession } from '../../helpers/sync-sessions'
import {
  AUTO_SYNC_INTERVAL_MS,
  dispatchRemoteSyncAction,
  isSyncReasonEnabled,
} from '../../helpers/sync-server-scheduling'
import { createSyncScheduler } from '../../helpers/sync-server-scheduler'
import { catchUpSyncServerSnapshot, isSettingSyncEnabled, readSavedSettingEditTimes, whenSyncServerSnapshotLoaded } from './settings'
import { syncSubscriptionSeenVideos, syncSubscriptionSeenPosts } from '../../helpers/subscription-seen-videos'
import { syncRssFeedSeenItems } from '../../helpers/rssFeedSeenItems'
import { containsWatchStatsDevice, mergeWatchStats, replaceWatchStatsDevice, persistUploadedWatchStatsReset, savedWatchStatsReset, syncWatchStats, watchStatsDeviceDays } from '../../helpers/sync-watch-stats'
import { areJsonValuesEqual } from '../../helpers/jsonValues'
import { DBCommentPinsHandlers, DBSearchHistoryHandlers, DBSettingHandlers, DBWatchStatsHandlers, getDataScope, withDataScope } from '../../../datastores/handlers/index'
import { syncLiveReminders } from '../../helpers/sync-live-reminders'
import { liveReminder } from '../../helpers/liveReminders'
import { syncNotificationDismissals } from '../../helpers/sync-notification-dismissals'
import { searchHistoryMarksScope, searchHistorySyncMarks, syncSearchHistory } from '../../helpers/sync-search-history'
import { onCommentPinsSaved, syncCommentPins } from '../../helpers/sync-comment-pins'
import { getRetentionCutoff } from '../../../history'
import { getSettingsNotificationTarget, notificationHistory, recordNotification, removeOverNotifications } from '../../helpers/notificationHistory'
import { MAIN_PROFILE_ID } from '../../../constants'
import { isValidSeparateProfileId } from '../../../datastores/profileDatastoreNames.js'
import { historyChanges } from '../../helpers/sync-history-changes.js'
import { playlistChanges } from '../../helpers/sync-playlist-changes.js'
import { whenSyncServerUnheld } from '../../helpers/syncServerStartupHold'
import {
  SYNC_DELETION_MARKS_COLLECTION,
  addSyncDeletionMarks,
  parseSyncDeletionListKey,
  readSyncDeletionMarks,
  syncDeletionKey,
  syncDeletionListKey,
  syncDeletions,
  translateSyncDeletionMarks,
  unsentSyncDeletionMarks,
  withRemoteSyncDeletions,
} from '../../helpers/sync-deletions.js'
import { withLock } from '../../helpers/locks.js'
import {
  LEGACY_SYNC_COLLECTIONS,
  SCOPED_SYNC_COLLECTIONS,
  enabledSyncCollections,
  syncCollection,
  syncCollectionOfDeletionList,
} from '../../helpers/sync-collections.js'
import {
  supportsSeparateProfiles,
  dataScopeLoading,
  fromSharedSyncDeletionMarks,
  isScopedSyncDeletionKey,
  readScopedSnapshot,
  scopedSyncCollection,
  syncScopeKey,
  toSharedSyncDeletionMarks,
  writeScopedSnapshot,
} from '../../helpers/sync-data-scope.js'
import {
  SYNC_SERVER_OIDC_REDIRECT_URL,
  SyncServerOidcCallbacks,
  createSyncServerOidcState,
  getSyncServerOidcCallbackToken,
  isSyncServerOidcUsername,
  syncServerOidcLoginUrl,
  syncServerOidcUsername,
} from '../../helpers/sync-server-oidc'

const ENCRYPTED_SYNC_RETRIES = 3
// Lost uploads remembered per collection, see `persistFailedSyncBaselines`
const MAX_PENDING_WRITES = 4

const collectionCache = new SyncCollectionCache()
const oidcCallbacks = new SyncServerOidcCallbacks()
let oidcFlow = 0
const liveConnection = new SyncLiveConnectionState(typeof navigator !== 'undefined' ? navigator.locks : null)
let liveClient = null
let syncCapabilities = null
/** The remote history revision and data scope the saved baseline was merged with. */
let mergedHistory = null
/**
 * What the last playlist merge started from, and the baseline it saved.
 * @type {{ identity: string, scope: string, revision: number | undefined, changes: number, baseline: object } | null}
 */
let mergedPlaylists = null
let liveLockController = null
let liveGeneration = 0
let eventsSince = ''
let eventsRefresh = null
const activeSyncClients = new Set()
// Clients of syncs and refreshes that start on their own and retry later
const backgroundSyncClients = new Set()
let listenersInstalled = false
// Startup skipped the server while offline, see the reconnect listener
let initializationDeferred = false
// A recovery run deferred it, which may happen while the server is reachable,
// so it initializes again even when library sync is manual
let initializationDeferredByRecovery = false
/** The full sync that a reconnect started, while it runs. */
let reconnectSync = null
let deviceRefreshId = 0
// Automatic syncs in a row that failed because the server stayed busy.
let automaticBusyFailures = 0
let syncServerEnabledChange = Promise.resolve()

/** @type {ReturnType<typeof createSyncScheduler> | null} */
let scheduler = null

// The scheduler outlives the action that creates it. It only uses what every
// action context shares: the store's root state and dispatch.
function getScheduler(context) {
  scheduler ??= createSyncScheduler({
    getSettings: () => context.rootState.settings,
    getSyncState: () => context.rootState.syncServer,
    runSync: options => runSync(context, options),
    requestSync: options => context.dispatch('syncWithSyncServer', options),
    requestAutoSync: restart => context.dispatch(restart ? 'restartSyncServerAutoSync' : 'startSyncServerAutoSync'),
    withSyncLock,
    isOffline: isSyncServerOffline,
    isPaused: isSyncServerPaused,
    getDataScope: () => context.rootGetters.getActiveDataScope ?? null,
    isLiveConnected: () => liveConnection.isConnected(),
    startLive: () => context.dispatch('startSyncServerLive'),
    stopLive: () => context.dispatch('stopSyncServerLive'),
    afterIdle: afterPageGestures,
  })
  return scheduler
}

/**
 * Merging synced data changes the pages, which would make a running tab swipe
 * stutter. Syncs that start on their own wait for it, as only their start moves.
 */
function whenPageGesturesEnd() {
  return new Promise(resolve => afterPageGestures(resolve))
}

function isSyncServerOffline() {
  return getConnectionState() === 'offline' ||
    (typeof navigator !== 'undefined' && navigator.onLine === false)
}

/**
 * Whether syncs and refreshes that start on their own wait. The IP block
 * recovery script may take the connection down, so they wait for it like for
 * a lost connection instead of failing. Syncs the user starts still run.
 */
function isSyncServerPaused() {
  return isSyncServerOffline() || isIpBlockRecoveryRunning()
}

function clearSyncServerDevices(commit) {
  deviceRefreshId++
  commit('setSyncServerDevices', {})
}

function activityAccountKey(settings) {
  // NeDB rejects dots in field names. A JSON escape preserves the account identity.
  return JSON.stringify([settings.syncServerUrl,
    settings.syncServerUsername, settings.syncServerDeviceId]).replaceAll('.', '\\u002e')
}

function unclearedActivity(entries, settings) {
  const cutoff = settings.syncServerActivityClearedThrough?.[activityAccountKey(settings)]
  return typeof cutoff === 'string'
    ? entries.filter(entry => entry.id.split(':')[0] > cutoff)
    : entries
}

/**
 * @param {SyncServerClient} client
 * @param {{ background?: boolean }} [options] whether it belongs to a sync or refresh that starts on its own and retries later
 */
function trackSyncClient(client, { background = false } = {}) {
  activeSyncClients.add(client)
  if (background) backgroundSyncClients.add(client)
  return client
}

function releaseSyncClient(client) {
  activeSyncClients.delete(client)
  backgroundSyncClients.delete(client)
}

/** @param {{ pause?: 'offline' | null }} [options] whether a lost connection cancels them */
function cancelActiveSyncClients(options) {
  for (const client of activeSyncClients) client.cancel(options)
}

/** Snapshot writes of syncs that passed their last check, which disconnecting waits for */
const baselineWrites = new Set()
// While disconnecting clears the account, syncs of this window that have not
// started their baseline writes skip them.
let disconnecting = 0

// Signing in and disconnecting replace the account under this lock, which
// every window shares, and baseline writes hold it in shared mode. Settings
// reach the other windows one by one, so without it they could save one
// account's baselines after another window cleared them, or pair the server
// of one sign-in with the token of another.
const SYNC_ACCOUNT_LOCK = 'opentubex-sync-server-account'

/**
 * Replaces the saved account while no window saves baselines.
 * @template T
 * @param {() => Promise<T>} replace
 */
function replaceSyncAccount(replace) {
  return withLock(SYNC_ACCOUNT_LOCK, replace)
}

/**
 * The token saved in the datastore. Another window's change can reach the
 * store after the lock it held is released.
 * @returns {Promise<string>}
 */
async function savedSyncServerToken() {
  return await DBSettingHandlers.findValue('syncServerToken') ?? ''
}

/**
 * Whether the saved account is still the one of a session that ended, see
 * `disconnectSyncServer`. Call it with the account lock held.
 * @param {{ token: string, account?: { url: string, username: string }, deleted?: boolean }} ended
 */
async function isSavedSession({ token, account, deleted = false }) {
  const savedToken = await savedSyncServerToken()
  if (savedToken === token) return true
  // Another window may have expired the same session meanwhile. Every session
  // of a deleted account ended, also one another window signed in with.
  return account !== undefined && (deleted || savedToken === '') &&
    (await DBSettingHandlers.findValue('syncServerUrl') ?? '') === account.url &&
    (await DBSettingHandlers.findValue('syncServerUsername') ?? '') === account.username
}

/**
 * Saves what a change the server confirmed means for this window's baselines.
 * The change stands also when the account was replaced or signed out
 * meanwhile, and then this skips them.
 * @param {string} token the session that made the change
 * @param {(savedToken: string) => Promise<void>} write gets the saved token, see `trackBaselineWrite`
 * @returns {Promise<boolean>} whether it saved them
 */
async function adoptConfirmedChange(token, write) {
  try {
    await trackBaselineWrite(token, write)
    return true
  } catch (error) {
    if (error instanceof SyncServerCancelledError) return false
    throw error
  }
}

/**
 * Throws when another window signed in or out since this sign-in started.
 * Writing this account's fields between its own would pair one account's
 * server with the other's token.
 * @param {string} savedToken
 * @param {string} previousToken the token when the sign-in started
 */
function assertAccountUnchanged(savedToken, previousToken) {
  if (savedToken !== previousToken) throw new Error(i18n.global.t('Settings.Sync Settings.Account Changed Elsewhere'))
}

/**
 * Throws when another window signed in while a prompt asked to delete this
 * account. Another server must not get its password, and a new account can have
 * the same name as one that an interrupted attempt already deleted.
 * @param {{ syncServerUrl: string, syncServerUsername: string, syncServerToken: string }} settings
 * @param {{ url: string, username: string, token: string }} account the account the prompt was opened for
 */
function assertConfirmedAccount({ syncServerUrl, syncServerUsername, syncServerToken }, account) {
  if (syncServerUrl !== account.url || syncServerUsername !== account.username || syncServerToken !== account.token) {
    throw new Error(i18n.global.t('Settings.Sync Settings.Account Changed Elsewhere'))
  }
}

/**
 * Clears a signed-in account's token before a sign-in replaces its fields, so
 * that a failed save never pairs the new account's reset baselines with it.
 * @param {Function} dispatch
 * @param {string} previousToken
 */
async function signOutBeforeReplacing(dispatch, previousToken) {
  if (previousToken !== '' && await dispatch('replaceSyncServerToken', '') === false) {
    throw new Error(SYNC_SIGN_IN_SAVE_FAILED_MESSAGE)
  }
}

/**
 * Ends the session the server opened for a sign-in that this device then
 * refused, so it doesn't linger in the account.
 * @param {string} serverUrl
 * @param {string} token
 */
async function revokeRefusedSession(serverUrl, token) {
  const client = trackSyncClient(new SyncServerClient(serverUrl, token))
  try {
    if (!await client.supportsAccountSessions()) return
    const current = (await client.getAccountSessions())?.sessions?.find(session => session.current)
    if (current) await client.revokeAccountSession(current.id)
  } catch (error) {
    if (!(error instanceof SyncServerCancelledError)) console.warn('Failed to end a refused sync session:', error)
  } finally {
    releaseSyncClient(client)
  }
}

/**
 * A digest of a session token, so the rotation record holds no usable token.
 * @param {string} token
 */
async function tokenDigest(token) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * The password changes that led to the saved token, see `replaceSyncServerPasswordToken`.
 * @returns {Promise<[string, string][]>} digests of each replaced token and its replacement
 */
async function savedTokenRotations() {
  try {
    const links = JSON.parse(await DBSettingHandlers.findValue('syncServerTokenRotation') || '[]')
    return Array.isArray(links)
      ? links.filter(link => Array.isArray(link) && link.length === 2 && link.every(digest => typeof digest === 'string'))
      : []
  } catch {
    return []
  }
}

/**
 * Whether password changes replaced `from` with `to`, which keeps the account.
 * @param {string} from
 * @param {string} to
 */
async function isTokenRotation(from, to) {
  if (!from || !to) return false
  const links = new Map(await savedTokenRotations())
  const target = await tokenDigest(to)
  let digest = await tokenDigest(from)
  for (let step = 0; step < links.size && links.has(digest); step++) {
    digest = /** @type {string} */ (links.get(digest))
    if (digest === target) return true
  }
  return false
}

/**
 * The saved token, while it is `token` or password changes replaced `token`
 * with it. Call it with the account lock held.
 * @param {string} token
 * @returns {Promise<string | null>} null once the account was replaced or signed out
 */
async function savedTokenOfSession(token) {
  const saved = await savedSyncServerToken()
  if (saved === token) return saved
  return await isTokenRotation(token, saved) ? saved : null
}

/**
 * Saves baselines of the session with `token`, unless any window has replaced
 * the account since. A password change keeps the account, and `write` gets
 * the token it saved.
 * @template T
 * @param {string} token
 * @param {(savedToken: string) => Promise<T>} write
 * @returns {Promise<T>}
 */
async function trackBaselineWrite(token, write) {
  if (disconnecting > 0) throw new SyncServerCancelledError()
  const promise = withLock(SYNC_ACCOUNT_LOCK, async () => {
    const saved = await savedTokenOfSession(token)
    if (saved === null) throw new SyncServerCancelledError()
    return write(saved)
  }, { mode: 'shared' })
  baselineWrites.add(promise)
  try {
    return /** @type {T} */ (await promise)
  } finally {
    baselineWrites.delete(promise)
  }
}

function cancelBackgroundSyncClients() {
  for (const client of backgroundSyncClients) client.cancel({ pause: 'recovery' })
}

function assertSyncEnabled(rootState, client) {
  if (!rootState.settings.syncServerEnabled || client.cancelled) {
    throw new SyncServerCancelledError()
  }
}

function refreshSyncServerAccount({ dispatch }) {
  // Account activity and device metadata do not determine whether library data
  // was saved. Keep them fresh without holding the sync lock or progress open.
  for (const action of ['refreshSyncServerEvents', 'refreshSyncServerDevices']) {
    dispatch(action, { background: true }).catch(error => {
      if (!(error instanceof SyncServerCancelledError)) {
        console.warn('Failed to refresh sync account information:', error)
      }
    })
  }
}

/**
 * Without the shared deletion marks, the sync asks the user to review the deletions
 * instead, so failing to transfer them must not stop it.
 * @template T
 * @param {() => Promise<T>} transfer
 * @returns {Promise<T | null>}
 */
async function tryDeletionMarks(transfer) {
  try {
    return await transfer()
  } catch (error) {
    if (error instanceof SyncServerCancelledError || isSessionExpiredError(error)) throw error
    console.warn('Failed to transfer the shared sync deletions:', error)
    return null
  }
}

async function tryLoadSyncServerDevices(client, privacyKey) {
  try {
    return await loadSyncServerDevices(client, privacyKey)
  } catch (error) {
    if (error instanceof SyncServerCancelledError || isSessionExpiredError(error)) throw error
    console.warn('Failed to load encrypted sync devices:', error)
    return null
  }
}

const state = {
  syncServerLiveSupported: false,
  syncServerActivity: [],
  syncServerStatus: 'idle',
  syncServerProgress: null,
  syncServerError: '',
  /** Whether the error should not be notified because the next sync retries it */
  syncServerErrorQuiet: false,
  syncServerLastResult: null,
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
  getSyncServerActivity: (state, getters, rootState) => unclearedActivity(state.syncServerActivity, rootState.settings),
  getSyncServerDevices: (state, getters, rootState) => Object.entries(state.syncServerDevices)
    .filter(([id]) => id !== rootState.settings.syncServerDeviceId)
    .map(([id, device]) => ({ id, ...device })),
  getSyncServerStatus: state => state.syncServerStatus,
  getSyncServerProgress: state => state.syncServerProgress,
  getSyncServerError: state => localizeSyncErrorMessage(state.syncServerError, i18n.global.t),
  getSyncServerErrorQuiet: state => state.syncServerErrorQuiet,
  getSyncServerLastResult: state => state.syncServerLastResult,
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
}

let parsedSnapshot = { value: undefined, snapshot: {} }

/**
 * The snapshot holds a baseline for every synced history entry and is read
 * by each sync. Parse an unchanged value only once. Callers receive a copy of
 * its top level, as they replace or delete collections but never edit them.
 */
function parseSnapshot(value) {
  if (value !== parsedSnapshot.value) {
    let snapshot
    try {
      snapshot = JSON.parse(value)
    } catch {}
    parsedSnapshot = { value, snapshot: snapshot && typeof snapshot === 'object' ? snapshot : {} }
  }
  return { ...parsedSnapshot.snapshot }
}

/** The baselines without the watch statistics of every data scope */
function withoutWatchStats(snapshot) {
  const result = { ...snapshot }
  delete result.watchStats
  if (result.scopes) {
    result.scopes = Object.fromEntries(Object.entries(result.scopes).map(([key, { watchStats: _watchStats, ...scope } = {}]) => [key, scope]))
  }
  return result
}

function hasWatchStats(snapshot) {
  return 'watchStats' in snapshot || Object.values(snapshot.scopes ?? {}).some(scope => scope && 'watchStats' in scope)
}

async function clearUnsupportedWatchStats({ commit, dispatch, rootState }, snapshotValue = rootState.settings.syncServerSnapshot) {
  commit('setSyncedWatchStats', [])
  const snapshot = parseSnapshot(snapshotValue)
  if (!hasWatchStats(snapshot)) return
  await dispatch('updateSyncServerSnapshot', JSON.stringify(withoutWatchStats(snapshot)), { root: true })
}

/**
 * The separate profile whose data the store shows, or undefined while a
 * switch to another profile loads its data
 * @returns {string | null | undefined}
 */
function shownDataScope(rootGetters) {
  const scope = getDataScope()
  return !dataScopeLoading() && (rootGetters.getActiveDataScope ?? null) === scope ? scope : undefined
}

/** The other devices' watch statistics of the data the store shows, as of the last sync */
function syncedWatchStatsOf(snapshot, rootGetters) {
  const watchStats = readScopedSnapshot(snapshot, syncScopeKey(rootGetters.getActiveDataScope ?? null)).watchStats
  return Array.isArray(watchStats) ? watchStats : []
}

/** Keeps the baselines of the separate profiles that still exist */
function withoutRemovedScopes(snapshot, profiles) {
  if (!snapshot.scopes && !snapshot.pendingWrites) return snapshot
  const keys = new Set(profiles.filter(profile => profile.separate === true && isValidSeparateProfileId(profile._id))
    .map(profile => syncScopeKey(profile._id)))
  const kept = { ...snapshot }
  if (snapshot.scopes) kept.scopes = Object.fromEntries(Object.entries(snapshot.scopes).filter(([key]) => keys.has(key)))
  // Pending uploads are named by their server collection, `<collection>.<scope>` in a separate profile.
  if (snapshot.pendingWrites) {
    const pendingWrites = Object.entries(snapshot.pendingWrites)
      .filter(([name]) => !name.includes('.') || keys.has(name.slice(name.indexOf('.') + 1)))
    if (pendingWrites.length > 0) kept.pendingWrites = Object.fromEntries(pendingWrites)
    else delete kept.pendingWrites
  }
  return kept
}

async function persistUploadedHistoryRepairs(entries, store) {
  // Every sync checks the whole history, which few records need
  const repaired = (toRaw(store.state.history?.historyCacheSorted) ?? [])
    .filter(record => record.pendingDurationRepair === true && Number.isFinite(record.lengthSeconds))
  if (repaired.length === 0) return
  const durations = new Map(entries.map(entry => [entry.video.id, entry.video.duration]))
  const acknowledgedRepairs = []
  for (const record of repaired) {
    if (Math.round(record.lengthSeconds) === durations.get(record.videoId)) {
      acknowledgedRepairs.push({
        videoId: record.videoId,
        lengthSeconds: record.lengthSeconds,
        pendingDurationRepair: true,
      })
    }
  }
  if (acknowledgedRepairs.length) {
    store.assertActive?.()
    await store.dispatch('updateSubscriptionHistory', { acknowledgedRepairs })
  }
}

function withSyncLock(callback) {
  return withLock('opentubex-sync-server', callback)
}

function requiresEncryptedSync(settings) {
  // A key may survive a privacy-mode downgrade made by an older app version.
  return settings.syncServerPrivacyMode === 'enhanced' || Boolean(settings.syncServerPrivacyKey)
}

async function getSyncServerCapabilities(client, { refresh = false, requiredCapabilities = [] } = {}) {
  const identity = JSON.stringify([client.serverUrl, client.token])
  const age = syncCapabilities ? Date.now() - syncCapabilities.checkedAt : Infinity
  if (!refresh && syncCapabilities?.identity === identity && syncCapabilities.value &&
      age >= 0 && age < AUTO_SYNC_INTERVAL_MS &&
      requiredCapabilities.every(capability => capability === 'separate_profiles'
        ? supportsSeparateProfiles(syncCapabilities.value)
        : syncCapabilities.value[capability] === 1)) {
    return syncCapabilities.value
  }
  // Failed discovery must not leave previously advertised support reusable.
  const discovery = { identity, value: null, checkedAt: 0 }
  syncCapabilities = discovery
  const value = await client.getCapabilities()
  // An older in-flight discovery must not replace a newer result or revive a
  // cache cleared when the live connection was stopped.
  if (syncCapabilities === discovery) {
    discovery.value = value
    discovery.checkedAt = Date.now()
  }
  return syncCapabilities?.identity === identity && syncCapabilities.value
    ? syncCapabilities.value
    : value
}

function assertEncryptionSupported(supported, required) {
  if (required && !supported) {
    throw new Error('This account requires encrypted sync, but the server no longer supports it')
  }
}

/** @returns {{ key: string, salt: string } | null} */
function savedPrivacyKey(settings) {
  const { syncServerPrivacyKey: key, syncServerPrivacySalt: salt } = settings
  return key && salt ? { key, salt } : null
}

function assertPrivacyPassphrase(supported, privacyPassphrase, password) {
  if (!supported) return
  if (!privacyPassphrase) {
    throw new Error('A privacy passphrase is required by this server')
  }
  assertValidPrivacyPassphrase(privacyPassphrase, password)
}

/**
 * Opens an OIDC flow in the browser and resolves with the URL the server
 * redirects back to.
 * @param {Function} commit
 * @param {'login' | 'delete'} kind
 * @param {string} url
 * @param {string | null} state the `state` the callback must carry, or null
 * @returns {Promise<string>}
 */
async function runOidcFlow(commit, kind, url, state) {
  oidcCallbacks.cancel(new SyncServerCancelledError())
  const flow = ++oidcFlow
  const callback = oidcCallbacks.wait(state)
  // Not awaited yet while the browser opens; cancelling it then must not
  // become an unhandled rejection.
  callback.catch(() => {})
  commit('setSyncServerOidcPending', kind)
  try {
    await openExternalLink(url)
    return await callback
  } catch (error) {
    // A newer flow that replaced this one now owns the pending callback.
    if (flow === oidcFlow) oidcCallbacks.cancel(error)
    throw error
  } finally {
    if (flow === oidcFlow) commit('setSyncServerOidcPending', null)
  }
}

/** The settings identifying a sync account and its privacy context. */
function getSyncAccount(settings) {
  return [settings.syncServerUrl, settings.syncServerToken, settings.syncServerPrivacyMode,
    settings.syncServerPrivacyKey, settings.syncServerPrivacySalt]
}

/**
 * The stage that merges the items of a deletion list. Nested lists share
 * their parent's.
 * @param {string} list
 */
function deletionListStage(list) {
  return syncCollectionOfDeletionList(list)?.name ?? list
}

function isSameSyncAccount(settings, account) {
  return getSyncAccount(settings).every((value, index) => value === account[index])
}

/** @type {import('../../helpers/sync-collections.js').SyncPlatform} */
const SYNC_PLATFORM = { native: Boolean(process.env.IS_NATIVE), backgroundRenderer: isAndroidBackgroundRenderer }

/** @param {boolean} allTabs false for a window that learns of a sync other windows announced */
function showDataLossToast(allTabs) {
  const message = i18n.global.t('Settings.Sync Settings.Destructive Sync Blocked')
  const icon = ['fas', 'triangle-exclamation']
  if (allTabs) {
    showToastOnAllTabs(message, 15000, icon, 'open-sync-settings')
    recordNotification({
      kind: 'sync-blocked',
      ...getSettingsNotificationTarget('sync'),
      title: i18n.global.t('Settings.Sync Settings.Sync Settings'),
      body: message
    })
  } else {
    showToast({ message, time: 15000, icon, buttonAction: 'open-sync-settings' })
  }
}

/** A sync that finished, or signing out, leaves no deletions to review. */
function removeDataLossNotifications() {
  removeOverNotifications(entry => entry.kind === 'sync-blocked')
}

async function runSync(context, { allowDataLoss = false, notifyDataLoss = true, automatic = false, background = false, remoteOnly = false, account = null } = {}) {
  const { commit, dispatch, rootGetters, rootState } = context
  // A sync merges the history, playlists, watch statistics, and subscriptions
  // of the data the store shows: a separate profile's, or else the shared ones.
  // A profile switch first loads the other profile's data.
  do {
    for (let loading = dataScopeLoading(); loading; loading = dataScopeLoading()) await loading.catch(() => {})
    // Startup reads the history and playlists after the first paint. Merging
    // them before would delete the unread ones from the server.
    try {
      await Promise.all([
        dispatch('ensureHistoryLoaded'),
        dispatch('ensurePlaylistsLoaded'),
        dispatch('ensureSubscriptionSeenMarksLoaded'),
        whenSyncServerUnheld(),
      ])
    } catch (error) {
      // Reported like a failed sync, which schedules a retry.
      commit('setSyncServerError', error.message)
      commit('setSyncServerStatus', 'error')
      throw error
    }
    await whenSyncServerSnapshotLoaded()
    // The sync another window just finished saved its baselines. A sign-in or
    // disconnect there replaces them with the account, and its token may not
    // have reached this window yet, so both are read while no window replaces them.
    const sameAccount = await withLock(SYNC_ACCOUNT_LOCK, async () => {
      await catchUpSyncServerSnapshot()
      return await savedSyncServerToken() === rootState.settings.syncServerToken
    }, { mode: 'shared' })
    if (!sameAccount) return null
    // A profile switch that started meanwhile loads its data before this syncs it.
  } while (dataScopeLoading())
  // Read after waiting, so a sign-in or privacy-mode change made meanwhile applies.
  const settings = rootState.settings
  // Signed out meanwhile, such as restored app data signing out of sync
  if (!settings.syncServerEnabled || !settings.syncServerToken) return null
  // Disconnecting cancels only the clients of syncs that reached the server.
  // A reconnect syncs again.
  const startedOnItsOwn = automatic || background
  if (startedOnItsOwn ? isSyncServerPaused() : isSyncServerOffline()) return null
  // Disconnecting has cancelled the syncs that reached the server already.
  if (disconnecting > 0) return null
  // A sign-in to another account may have finished while it waited.
  if (account !== null && account !== `${settings.syncServerUrl}\n${settings.syncServerToken}`) return null
  const encrypted = requiresEncryptedSync(settings)
  const dataScope = rootGetters.getActiveDataScope ?? null
  const scopeKey = syncScopeKey(dataScope)
  // The server keeps a separate profile's collections under their own names.
  const remoteName = collection => scopedSyncCollection(collection, scopeKey)
  const networkClient = trackSyncClient(
    new SyncServerClient(settings.syncServerUrl, settings.syncServerToken),
    { background: startedOnItsOwn }
  )
  let client = networkClient
  let encryptedCollections = null
  const cacheIdentity = JSON.stringify([settings.syncServerUrl, settings.syncServerToken, settings.syncServerPrivacyKey])
  collectionCache.use(cacheIdentity)
  let savedSnapshot = parseSnapshot(settings.syncServerSnapshot)
  const previous = readScopedSnapshot(savedSnapshot, scopeKey)
  const next = { ...previous }
  // After a conflicting upload, a collection merges again against the previous
  // baseline plus what this sync downloaded. The previous baseline alone would
  // undo removals of downloaded items, while the merged result would drop
  // local items that were never uploaded.
  /** @type {Record<string, () => unknown>} */
  const retryBaselines = {}
  // How often the main profile saved a subscriptions merge
  let subscriptionMergesSaved = 0
  const baseline = collection => retryBaselines[collection] ? retryBaselines[collection]() : previous[collection]
  // Playlist preferences use the server's playlist IDs, which only this sync's
  // playlist merge maps. A separate profile's playlists have none.
  const playlistSnapshot = () => settings.syncServerSyncPlaylists && dataScope === null ? next.playlists ?? null : null
  const historyAccount = getSyncAccount(settings)
  // A password change in another window keeps the account. This window may
  // still show either token until its settings update arrives.
  const accountTokens = new Set([historyAccount[1]])
  const isSameAccount = () => getSyncAccount(rootState.settings)
    .every((value, index) => index === 1 ? accountTokens.has(value) : value === historyAccount[index])
  /** @type {<T>(write: () => Promise<T>) => Promise<T>} */
  const writeBaselines = write => trackBaselineWrite(historyAccount[1], saved => {
    accountTokens.add(saved)
    return write()
  })
  // Deletions made or reviewed before this sync; ones made while it runs wait for the next.
  // A separate profile's lists take the deletions made in its data.
  const commonDeletions = Object.entries(syncDeletions.snapshot())
    .filter(([key]) => dataScope === null || !isScopedSyncDeletionKey(key))
  const scopeDeletions = dataScope === null
    ? []
    : Object.entries(syncDeletions.snapshot(dataScope)).filter(([key]) => isScopedSyncDeletionKey(key))
  const deletions = Object.fromEntries([...commonDeletions, ...scopeDeletions])
  // Merges also apply the deletions other devices confirmed.
  let mergeDeletions = deletions
  // Unsent deletion marks stay with their account, also when its token is renewed.
  const deletionMarksAccount = JSON.stringify([settings.syncServerUrl, settings.syncServerUsername, settings.syncServerPrivacyKey])
  // The confirmed deletions as other devices know the lists, by their server
  // IDs and with a separate profile's lists marked as its own
  const sharedDeletions = Object.fromEntries(toSharedSyncDeletionMarks(translateSyncDeletionMarks(
    Object.entries(deletions).map(([key, { confirmed = [] }]) => ({ key, ids: confirmed })),
    previous,
    true
  ), dataScope).map(({ key, ids }) => [key, { confirmed: ids }]))
  const result = {}
  const skippedCollections = new Set()
  // Collections this sync merged into the local data, and in enhanced privacy
  // mode the ones whose merge the server also holds
  const appliedCollections = new Set()
  const uploadedCollections = new Set()
  // Uploads whose response was lost, by collection, with the revision each was based on
  /** @type {Map<string, { id: string, revision: number }>} */
  const unconfirmedUploads = new Map()
  // The server revision each collection's baseline reflects. A pending upload
  // stays open while it is at most the revision the upload was based on.
  /** @type {Map<string, number>} */
  const baselineRevisions = new Map()
  // Collections whose merge saved only part of the download, which keep the
  // baseline from before the merge for the rest
  const partlyMergedCollections = new Set()
  // The separate profiles this sync uploaded, and those whose data it deleted
  let uploadedSeparateProfiles = []
  const deletedProfileData = new Set()
  // The playlists the current playlist merge saved locally, for when a later one fails
  const savedPlaylistIds = new Set()
  let tabRevocationError = null
  // This device's search removals that the merged search history holds
  let searchHistorySentMarks = null
  // The server has no settings entry for speeds this sync migrated, and a saved
  // one would acknowledge the migration before its upload succeeded.
  let migratedPlaybackSpeedsEntry = false
  const store = {
    state: rootState,
    getters: rootGetters,
    commit,
    // Saves go to the data the store shows, so none may follow a profile switch.
    dispatch: (...args) => shownDataScope(rootGetters) === dataScope
      ? dispatchRemoteSyncAction(dispatch, ...args)
      : Promise.reject(new SyncServerCancelledError()),
    assertActive: assertSyncStillActive,
    readSavedSettingEditTimes,
    persistPlaylistSyncBaseline(id, { remoteId, metadata, applied = false, videos: syncedVideos, added = [], removed = [] }) {
      return writeBaselines(async () => {
        // Encrypted adapter mutations are only published in the final upload.
        if (encrypted) {
          if (applied) savedPlaylistIds.add(id)
          return
        }
        if (!isSameAccount()) return
        const current = rootState.settings
        const saved = parseSnapshot(current.syncServerSnapshot)
        // Until the local save succeeds, retain the shared header baseline so a
        // retry can still distinguish a remote rename from a new local edit.
        const sharedMetadata = applied ? metadata : saved.playlists?.[id]?.metadata ?? metadata
        const videos = new Set(applied ? syncedVideos : saved.playlists?.[id]?.videos ?? [])
        for (const videoId of added) videos.add(videoId)
        for (const videoId of removed) videos.delete(videoId)
        const baseline = { remoteId, metadata: sharedMetadata, videos: [...videos] }
        // Every completed playlist reports its baseline. Skip identical ones
        // instead of saving the whole sync snapshot again for each playlist.
        if (JSON.stringify(saved.playlists?.[id]) === JSON.stringify(baseline)) return
        await dispatch('updateSyncServerSnapshot', JSON.stringify({
          ...saved,
          playlists: { ...saved.playlists, [id]: baseline },
        }), { root: true })
      })
    },
    persistHistorySyncBaseline(changes) {
      return writeBaselines(async () => {
        // A disable can cancel requests after they succeeded. Record those
        // effects, but never carry them into a different account/privacy context.
        while (isSameAccount()) {
          const snapshot = rootState.settings.syncServerSnapshot
          const updated = await runBackgroundJob('updateHistorySnapshot', { snapshot, ...changes })
          if (!isSameAccount()) return
          if (snapshot !== rootState.settings.syncServerSnapshot) continue
          if (updated !== snapshot) await dispatch('updateSyncServerSnapshot', updated, { root: true })
          return
        }
      })
    },
    persistSettingsSyncBaseline(entries) {
      return writeBaselines(async () => {
        // The applied server entries are its state even when the upload fails.
        // Without them, the next sync would take them for local edits and
        // upload items and values other devices changed since.
        if (!isSameAccount()) return
        const saved = parseSnapshot(rootState.settings.syncServerSnapshot)
        const applied = { ...entries }
        if (migratedPlaybackSpeedsEntry) delete applied.channelPlaybackSpeeds
        const settings = { ...saved.settings, ...applied }
        if (JSON.stringify(settings) === JSON.stringify(saved.settings ?? {})) return
        await dispatch('updateSyncServerSnapshot', JSON.stringify({ ...saved, settings }), { root: true })
      })
    },
  }
  const stages = [
    ...(encrypted ? ['download'] : []),
    ...enabledSyncCollections(settings, { encrypted, dataScope, platform: SYNC_PLATFORM }),
    ...(encrypted ? ['upload'] : []),
    'finishing',
  ]
  let completedStages = 0
  let progressStarted = false

  function startProgress(stage) {
    if (progressStarted) return
    progressStarted = true
    commit('setSyncServerStatus', 'syncing')
    commit('setSyncServerProgress', { stage, percentage: Math.round((completedStages / stages.length) * 100) })
    commit('setSyncServerError', '')
  }

  function finishProgress() {
    automaticBusyFailures = 0
    if (!progressStarted && context.state.syncServerStatus !== 'error') return
    commit('setSyncServerError', '')
    commit('setSyncServerProgress', null)
    commit('setSyncServerStatus', 'success')
  }

  function assertSyncStillActive() {
    assertSyncEnabled(rootState, networkClient)
    // The next sync merges the data of the profile switched to.
    if (shownDataScope(rootGetters) !== dataScope) throw new SyncServerCancelledError()
  }

  async function runStage(stage, callback) {
    assertSyncStillActive()
    const progressStage = syncCollection(stage)?.progressStage ?? stage
    if (progressStarted) {
      commit('setSyncServerProgress', {
        stage: progressStage,
        percentage: Math.round((completedStages / stages.length) * 100),
      })
    }
    const value = await callback()
    assertSyncStillActive()
    completedStages++
    if (progressStarted) {
      commit('setSyncServerProgress', {
        stage: progressStage,
        percentage: Math.round((completedStages / stages.length) * 100),
      })
    }
    return value
  }

  if (!automatic || !encrypted) startProgress(stages[0])

  /** @type {number | undefined} undefined until the playlists stage reads it */
  let takenPlaylistChanges
  /** @type {Set<string> | null | undefined} undefined until the history stage takes them */
  let takenHistoryChanges
  function takeHistoryChanges() {
    const taken = historyChanges.take()
    takenHistoryChanges = takenHistoryChanges === undefined
      ? taken
      : takenHistoryChanges && taken && new Set([...takenHistoryChanges, ...taken])
    return takenHistoryChanges
  }

  /** The shared deletion marks, from the cache while their revision is unchanged. */
  async function downloadDeletionMarks(manifestRevision) {
    if (manifestRevision === 0) return { revision: 0, data: undefined }
    const known = collectionCache.latest(SYNC_DELETION_MARKS_COLLECTION)
    if (known?.revision === manifestRevision) return known
    const remote = await readSyncCollection(
      SYNC_DELETION_MARKS_COLLECTION,
      await networkClient.getEncryptedSyncCollection(SYNC_DELETION_MARKS_COLLECTION),
      null,
      settings.syncServerPrivacyKey
    )
    collectionCache.put(SYNC_DELETION_MARKS_COLLECTION, remote.revision, remote.data, cacheIdentity)
    return remote
  }

  /**
   * Shares this device's confirmed deletions before uploading them, so other
   * devices apply them without asking.
   * @param {{ revision: number, data: unknown }} marks
   * @param {import('../../helpers/sync-deletions.js').SyncDeletionMark[]} unsent
   * @param {(key: string) => boolean} includeKey
   * @returns {Promise<true>}
   */
  async function uploadDeletionMarks({ revision, data }, unsent, includeKey) {
    for (let attempt = 0; ; attempt++) {
      const known = [...readSyncDeletionMarks(data), ...unsent]
      const marks = addSyncDeletionMarks(known, sharedDeletions, { includeKey }) ?? (unsent.length > 0 ? known : null)
      if (!marks) return true
      assertSyncStillActive()
      startProgress('upload')
      try {
        const saved = await networkClient.putEncryptedSyncCollection(
          SYNC_DELETION_MARKS_COLLECTION,
          revision,
          await encryptSyncDocument(
            marks, settings.syncServerPrivacyKey, settings.syncServerPrivacySalt,
            syncCollectionContext(SYNC_DELETION_MARKS_COLLECTION)
          )
        )
        collectionCache.put(SYNC_DELETION_MARKS_COLLECTION, saved.revision, marks, cacheIdentity)
        return true
      } catch (error) {
        if (error.status !== 409 || attempt === ENCRYPTED_SYNC_RETRIES - 1) throw error
        ;({ revision, data } = await readSyncCollection(
          SYNC_DELETION_MARKS_COLLECTION,
          await networkClient.getEncryptedSyncCollection(SYNC_DELETION_MARKS_COLLECTION),
          null,
          settings.syncServerPrivacyKey
        ))
      }
    }
  }

  // The next sync must not take what this one downloaded and applied for local
  // additions, which would upload items that other devices removed meanwhile.
  // A collection the server holds the merge of keeps it as its baseline. One
  // the upload missed keeps the conflict retry's: the previous baseline plus
  // the download, which still tells this device's unsent edits apart.
  async function persistFailedSyncBaselines() {
    if (!isSameAccount()) return
    const saved = parseSnapshot(rootState.settings.syncServerSnapshot)
    // A separate profile's baselines go to its own part of the snapshot.
    const updated = readScopedSnapshot(saved, scopeKey)
    const pendingWrites = { ...updated.pendingWrites }
    /** The baseline of a collection the server holds the merge of */
    const uploadedBaseline = collection => {
      const value = next[collection]
      // The baseline keeps removed profiles whose data the server may still
      // have, so the next sync finds them again and deletes it. Deleting
      // again is harmless.
      return collection === 'separateProfiles' && value !== undefined
        ? { ...value, ...Object.fromEntries(removedProfileIds().map(id => [id, previous.separateProfiles?.[id] ?? null])) }
        : value
    }
    for (const collection of appliedCollections) {
      if (skippedCollections.has(collection)) continue
      const name = remoteName(collection)
      // syncSettings saves the entries it applied on its own
      const value = !encryptedCollections
        ? next[collection]
        : uploadedCollections.has(collection)
          ? uploadedBaseline(collection)
          : collection === 'settings' ? undefined : retryBaselines[collection]?.()
      if (value !== undefined) {
        updated[collection] = value
        // The saved baseline holds what the server did with it.
        if (pendingWrites[name] !== undefined && !partlyMergedCollections.has(collection) &&
            !isPendingWriteOpen(pendingWrites[name], baselineRevisions.get(collection))) {
          delete pendingWrites[name]
        }
      }
      // The next sync asks whether the server saved it, and then takes its
      // baseline. Otherwise items other devices removed meanwhile would look
      // like unsent additions.
      const write = unconfirmedUploads.get(collection)
      const baseline = uploadedBaseline(collection)
      if (write !== undefined && baseline !== undefined) {
        // Uploads based on the same revision exclude each other, so any of them may be the saved one.
        const earlier = pendingWrites[name]?.revision === write.revision ? pendingWrites[name].writes ?? [] : []
        pendingWrites[name] = {
          revision: write.revision,
          writes: [...earlier, { id: write.id, baseline }],
        }
      }
    }
    if (Object.keys(pendingWrites).length > 0) updated.pendingWrites = pendingWrites
    else delete updated.pendingWrites
    const snapshot = JSON.stringify(writeScopedSnapshot(saved, updated, scopeKey))
    if (snapshot !== rootState.settings.syncServerSnapshot) {
      await dispatch('updateSyncServerSnapshot', snapshot, { root: true })
    }
  }

  /**
   * Whether the server could still save a pending upload, or the baseline at
   * `revision` lacks its outcome. It was based on its own `revision`, and the
   * server saves it as the next one or never.
   * @param {{ revision?: unknown }} write the uploads based on one revision, see `persistFailedSyncBaselines`
   * @param {number | undefined} revision
   */
  function isPendingWriteOpen(write, revision) {
    return Number.isSafeInteger(write?.revision) && revision !== undefined && revision <= /** @type {number} */ (write.revision)
  }

  /**
   * Takes the merge of an earlier sync's upload as the baseline once a
   * download is past the revision it was based on and the server reports that
   * it saved it. Its additions are then in the server's history, so ones
   * missing from the download were removed there.
   * @param {string} collection
   * @param {number} revision of the download about to be merged
   * @param {Record<string, unknown>} capabilities
   * @returns {Promise<{ baseline: unknown } | false>} the upload, if the server saved it
   */
  async function resolvePendingWrite(collection, revision, capabilities) {
    const name = remoteName(collection)
    const write = previous.pendingWrites?.[name]
    // A baseline this sync merged past it already holds its outcome.
    const merged = baselineRevisions.get(collection)
    if (write === undefined || (merged !== undefined && !isPendingWriteOpen(write, merged)) ||
        isPendingWriteOpen(write, revision) || capabilities.write_receipts !== 1 || !Array.isArray(write.writes)) return false
    for (const upload of write.writes) {
      // Not saved, or so long ago that the server no longer knows
      if (typeof upload?.id === 'string' && await networkClient.getEncryptedSyncWrite(name, upload.id) !== null) return upload
    }
    return false
  }

  /**
   * Resolves the pending uploads of the collections this sync downloaded.
   * @param {string[]} collections
   * @param {Record<string, unknown>} capabilities
   * @param {Record<string, { revision: number }>} downloaded
   */
  async function resolvePendingWrites(collections, capabilities, downloaded) {
    for (const collection of collections) {
      const revision = downloaded[collection]?.revision ?? 0
      const write = await resolvePendingWrite(collection, revision, capabilities)
      baselineRevisions.set(collection, revision)
      if (!write) continue
      previous[collection] = write.baseline
      next[collection] = write.baseline
    }
  }

  /**
   * The pending uploads that the baselines of the collections this sync
   * merged don't supersede
   * @param {Record<string, any> | undefined} pendingWrites
   */
  function openPendingWrites(pendingWrites) {
    const open = { ...pendingWrites }
    for (const [collection, revision] of baselineRevisions) {
      const name = remoteName(collection)
      if (open[name] !== undefined && !skippedCollections.has(collection) && !isPendingWriteOpen(open[name], revision)) delete open[name]
    }
    return Object.keys(open).length > 0 ? open : undefined
  }

  /**
   * A playlist merge that failed keeps the baseline it started from, except
   * for the playlists it saved, which take the download they merged.
   * @param {Record<string, unknown>} startBaseline
   */
  function keepSavedPlaylistsBaseline(startBaseline) {
    partlyMergedCollections.add('playlists')
    const mergeBaseline = retryBaselines.playlists
    const savedIds = Array.from(savedPlaylistIds)
    retryBaselines.playlists = () => {
      const downloaded = mergeBaseline?.() ?? {}
      const baseline = { ...startBaseline }
      for (const id of savedIds) {
        if (downloaded[id]) baseline[id] = downloaded[id]
      }
      return baseline
    }
  }

  /** Separate profiles the server may still keep data for, while no profile lists them */
  function removedProfileIds() {
    const ids = [
      ...Object.keys(previous.separateProfiles ?? {}),
      ...(encryptedCollections?.original.separateProfiles ?? []).map(entry => entry?.id),
    ]
    const remaining = new Set(Object.keys(next.separateProfiles ?? {}))
    for (const profile of rootState.profiles.profileList) remaining.add(profile._id)
    // The uploaded list also keeps the profiles this version can't read.
    for (const entry of Array.isArray(uploadedSeparateProfiles) ? uploadedSeparateProfiles : []) remaining.add(entry?.id)
    return [...new Set(ids)].filter(id => isValidSeparateProfileId(id) && !remaining.has(id) && !deletedProfileData.has(id))
  }

  // Whether the server keeps the data of separate profiles, see the capability check
  let separateProfilesSupported = false
  // Servers without these collections refuse requests for them.
  let searchHistoryServerSupported = false
  let commentPinsServerSupported = false
  // The channel settings of the separate profile this sync merges sync in
  // their own entry, which goes once the profile is deleted. Without server
  // support, they stay on this device like the profile's other data.
  function settingsScope() {
    return {
      dataScope: separateProfilesSupported ? dataScope : null,
      removedProfileIds: removedProfileIds().filter(id => id !== dataScope),
      // Settings that name playlists name the main profile's. The baselines
      // stay while playlists don't sync, and still translate the IDs.
      playlistIdSnapshot: dataScope === null ? next.playlists ?? {} : null,
    }
  }

  async function deleteRemovedProfileData() {
    for (const id of removedProfileIds()) {
      for (const collection of SCOPED_SYNC_COLLECTIONS) {
        if (collection === 'searchHistory' && !searchHistoryServerSupported) continue
        if (collection === 'commentPins' && !commentPinsServerSupported) continue
        assertSyncStillActive()
        await networkClient.deleteEncryptedSyncCollection(scopedSyncCollection(collection, syncScopeKey(id)))
      }
      deletedProfileData.add(id)
    }
  }

  // Merges each collection of `SYNC_COLLECTIONS` with its own function.
  async function applyCollection(collection, targetClient) {
    const onRetryBaseline = getBaseline => { retryBaselines[collection] = getBaseline }
    switch (collection) {
      case 'seenVideos':
        result.seenVideos = await syncSubscriptionSeenVideos(targetClient, store, assertSyncStillActive)
        break
      case 'seenPosts':
        result.seenPosts = await syncSubscriptionSeenPosts(targetClient, store, assertSyncStillActive)
        break
      case 'seenRssItems':
        result.seenRssItems = await syncRssFeedSeenItems(targetClient, store)
        break
      case 'subscriptions':
        next.subscriptions = await syncSubscriptions(
          targetClient,
          store,
          baseline(collection),
          {
            allowDataLoss,
            deletions: mergeDeletions,
            onRetryBaseline,
            onMainProfileSaved: ids => {
              next.subscriptions = ids
              appliedCollections.add(collection)
              subscriptionMergesSaved++
            },
            profileId: dataScope,
          }
        )
        result.subscriptions = next.subscriptions.length
        break
      case 'playlists':
        savedPlaylistIds.clear()
        takenPlaylistChanges = playlistChanges.revision
        // Merging reads every saved video several times, and most syncs are for
        // something else. Without edits on either side, the result is the same.
        if (targetClient === client && mergedPlaylists?.identity === cacheIdentity && mergedPlaylists.scope === scopeKey &&
            mergedPlaylists.changes === takenPlaylistChanges && encryptedCollections?.remote.playlists?.revision > 0 &&
            mergedPlaylists.revision === encryptedCollections.remote.playlists.revision &&
            !Object.keys(deletions).some(key => deletionListStage(key.split(':', 1)[0]) === 'playlists')) {
          next.playlists = mergedPlaylists.baseline
          result.playlists = Object.keys(next.playlists).length
          break
        }
        next.playlists = await syncPlaylists(
          targetClient,
          store,
          baseline(collection),
          // Takeout only supplies video IDs. Encrypted sync can carry unknown
          // uploaders; the legacy server requires real channel metadata. Like
          // the history, media from other sites only syncs with encryption.
          { allowDataLoss, deletions: mergeDeletions, allowMissingUploader: encrypted, allowExternalMedia: encrypted, onRetryBaseline }
        )
        result.playlists = Object.keys(next.playlists).length
        break
      case 'playlistBookmarks':
        next.playlistBookmarks = await syncPlaylistBookmarks(
          targetClient,
          store,
          previous.playlistBookmarks,
          { allowDataLoss, deletions: mergeDeletions, onRetryBaseline }
        )
        result.playlistBookmarks = next.playlistBookmarks.length
        break
      case 'history': {
        const changedIds = takeHistoryChanges()
        // While the remote history is the one this window last merged, only
        // local changes since then need merging.
        const unchangedRemote = targetClient === client && mergedHistory?.identity === cacheIdentity &&
          mergedHistory.scope === scopeKey && mergedHistory.revision === encryptedCollections?.remote.history?.revision
        const history = await syncHistory(
          targetClient,
          store,
          baseline(collection),
          // Imported playlist videos can enter history without uploader metadata.
          { allowDataLoss, deletions: mergeDeletions, allowMissingUploader: encrypted, allowExternalMedia: encrypted },
          // Restoring entries can involve ones that did not change locally.
          { changedIds: unchangedRemote && !deletions.history ? changedIds : null, onRetryBaseline }
        )
        if (history !== null) {
          commit('setSyncServerHistorySupported', true)
          next.history = history
          result.history = Object.keys(history).length
        } else {
          // The server has no history, so this sync merged none.
          skippedCollections.add(collection)
          commit('setSyncServerHistorySupported', false)
        }
        break
      }
      case 'watchStats':
        next.watchStats = await syncWatchStats(targetClient, store, { dataScope })
        result.watchStats = next.watchStats.length
        break
      case 'liveReminders':
        {
          const reminders = await syncLiveReminders(targetClient, baseline(collection), undefined, { onRetryBaseline })
          if (reminders === null) {
            skippedCollections.add('liveReminders')
            if ('liveReminders' in previous) next.liveReminders = previous.liveReminders
            else delete next.liveReminders
            delete result.liveReminders
            commit('setSyncServerLiveRemindersPending', true)
          } else {
            next.liveReminders = reminders
            result.liveReminders = reminders.length
            commit('setSyncServerLiveRemindersPending', false)
          }
        }
        break
      case 'notificationDismissals':
        result.notificationDismissals = await syncNotificationDismissals(targetClient, notificationHistory)
        break
      case 'searchHistory': {
        const { merged, sent } = await syncSearchHistory(targetClient, store, {
          dataScope,
          marksScope: searchHistoryMarksScope(settings, dataScope),
          cutoff: getRetentionCutoff(settings.searchHistoryRetentionDays),
          marks: searchHistorySyncMarks,
          // The data of the profile this sync merges, also after a profile switch
          handlers: { find: () => withDataScope(dataScope, () => DBSearchHistoryHandlers.find()) },
        })
        searchHistorySentMarks = sent
        result.searchHistory = merged.entries.length
        break
      }
      case 'commentPins':
        result.commentPins = await syncCommentPins(targetClient, {
          find: () => withDataScope(dataScope, () => DBCommentPinsHandlers.find()),
          // A removed profile's datastore must not come back.
          mergeImported: records => {
            assertSyncStillActive()
            return withDataScope(dataScope, () => DBCommentPinsHandlers.mergeImported(records))
          },
        })
        break
      case 'profiles':
        {
          const profiles = await syncProfiles(
            targetClient,
            store,
            baseline(collection),
            { allowDataLoss, deletions: mergeDeletions, onRetryBaseline }
          )
          if (profiles !== null) {
            next.profiles = profiles
            result.profiles = Object.keys(profiles).length
          } else {
            // The server has no profile groups, so this sync merged none.
            skippedCollections.add(collection)
          }
        }
        break
      case 'separateProfiles':
        next.separateProfiles = await syncSeparateProfiles(
          targetClient,
          store,
          baseline(collection),
          { allowDataLoss, deletions, onRetryBaseline }
        )
        break
      case 'settings':
        next.settings = await syncSettings(targetClient, store, previous.settings, playlistSnapshot(), { onRetryBaseline, ...settingsScope() })
        result.settings = Object.keys(next.settings).length
        break
      case 'sessionsV2': {
        let sessions
        try {
          sessions = await syncSessions(
            targetClient,
            store,
            retryBaselines.sessionsV2 ? retryBaselines.sessionsV2() : getPreviousSyncSessions(previous),
            { accountClient: networkClient, onRetryBaseline }
          )
        } catch (error) {
          if (!(error instanceof SyncServerTabRevocationPendingError)) throw error
          // Finish the other collections before reporting paused tab sync.
          skippedCollections.add(collection)
          tabRevocationError = error
          if ('sessionsV2' in previous) next.sessionsV2 = previous.sessionsV2
          else delete next.sessionsV2
          delete result.sessions
          break
        }
        // Without tabs, the next sync after they are back merges the sessions again
        if (sessions === null && !rootGetters.getTabsEnabled) skippedCollections.add(collection)
        if (sessions !== null) {
          next.sessionsV2 = sessions.document
          result.sessions = sessions.sessionsToApply.reduce(
            (count, session) => count + session.tabs.length,
            0
          )
          commit('setSyncServerOtherDeviceSessions', sessions.otherDeviceSessions)
        }
        break
      }
      default:
        throw new Error(`No merge for the sync collection ${collection}`)
    }
  }

  try {
    assertSyncStillActive()
    // Remote checks share recent discovery. Full syncs refresh it for subsequent
    // live checks too, so new support cannot be reverted by an old live client.
    // Recheck missing support before consuming a live notification, otherwise an
    // enabled collection added by a server upgrade could miss its only event.
    const capabilities = await getSyncServerCapabilities(networkClient, {
      refresh: !remoteOnly,
      requiredCapabilities: [
        ...(stages.includes('watchStats') ? ['watch_stats'] : []),
        ...(stages.includes('liveReminders') ? ['live_reminders'] : []),
        ...(stages.includes('notificationDismissals') ? ['notification_dismissals'] : []),
        ...(stages.includes('searchHistory') ? ['search_history'] : []),
        ...(stages.includes('commentPins') ? ['comment_pins'] : []),
        ...(encrypted && settings.syncServerSyncHistory ? ['seen_videos', 'seen_posts', 'seen_rss_items'] : []),
        ...(stages.includes('separateProfiles') ||
          (dataScope !== null && stages.some(stage => SCOPED_SYNC_COLLECTIONS.has(stage)))
          ? ['separate_profiles']
          : []),
      ],
    })
    const watchStatsSupported = encrypted && capabilities.watch_stats === 1
    commit('setSyncServerWatchStatsSupported', watchStatsSupported)
    if (!watchStatsSupported) {
      const index = stages.indexOf('watchStats')
      if (index !== -1) stages.splice(index, 1)
      if (settings.syncServerSyncWatchStats) {
        delete next.watchStats
        savedSnapshot = withoutWatchStats(savedSnapshot)
        await writeBaselines(() => clearUnsupportedWatchStats(context))
      }
    }
    // Without support, a separate profile's data stays on this device.
    separateProfilesSupported = encrypted && supportsSeparateProfiles(capabilities)
    commit('setSyncServerSeparateProfilesSupported', separateProfilesSupported)
    if (!separateProfilesSupported) {
      for (const stage of ['separateProfiles', ...(dataScope === null ? [] : SCOPED_SYNC_COLLECTIONS)]) {
        const index = stages.indexOf(stage)
        if (index !== -1) stages.splice(index, 1)
      }
    }
    const liveRemindersSupported = encrypted && capabilities.live_reminders === 1
    commit('setSyncServerLiveRemindersSupported', liveRemindersSupported)
    if (!liveRemindersSupported) {
      commit('setSyncServerLiveRemindersPending', false)
      const index = stages.indexOf('liveReminders')
      if (index !== -1) stages.splice(index, 1)
    }
    const notificationDismissalsSupported = encrypted && capabilities.notification_dismissals === 1
    commit('setSyncServerNotificationDismissalsSupported', notificationDismissalsSupported)
    if (!notificationDismissalsSupported) {
      const index = stages.indexOf('notificationDismissals')
      if (index !== -1) stages.splice(index, 1)
    }
    const searchHistorySupported = encrypted && capabilities.search_history === 1
    searchHistoryServerSupported = searchHistorySupported
    commit('setSyncServerSearchHistorySupported', searchHistorySupported)
    if (!searchHistorySupported) {
      const index = stages.indexOf('searchHistory')
      if (index !== -1) stages.splice(index, 1)
    }
    const commentPinsSupported = encrypted && capabilities.comment_pins === 1
    commentPinsServerSupported = commentPinsSupported
    commit('setSyncServerCommentPinsSupported', commentPinsSupported)
    if (!commentPinsSupported) {
      const index = stages.indexOf('commentPins')
      if (index !== -1) stages.splice(index, 1)
    }
    assertEncryptionSupported(capabilities.encrypted_sync === 1, encrypted)
    const liveSupported = encrypted && capabilities.live_sync === 1
    commit('setSyncServerLiveSupported', liveSupported)
    if (encrypted) {
      // Seen marks sync with the history, which a separate profile keeps on
      // this device while the server lacks its collections.
      const syncsHistory = stages.includes('history')
      if (syncsHistory && capabilities.seen_videos === 1) {
        stages.splice(stages.indexOf('history') + 1, 0, 'seenVideos')
      }
      if (syncsHistory && capabilities.seen_posts === 1) {
        stages.splice(stages.indexOf('history') + 1, 0, 'seenPosts')
      }
      // RSS feeds are the same in every profile, and so are their seen marks.
      if (settings.syncServerSyncHistory && capabilities.seen_rss_items === 1) {
        stages.splice(stages.indexOf(syncsHistory ? 'history' : 'download') + 1, 0, 'seenRssItems')
      }
      if (!settings.syncServerPrivacyKey) {
        throw new Error('Reconnect and enter your privacy passphrase to enable enhanced privacy')
      }
      const enabledCollections = stages.filter(stage => ![
        'download',
        'upload',
        'finishing',
      ].includes(stage))
      const {
        document,
        original,
        remote,
        uploadCollections,
        unchanged,
        migratedPlaybackSpeeds,
        deletionMarks,
      } = await runStage('download', async () => {
        // The snapshot is saved only after successful collection uploads.
        // Never infer completed migration from unrelated encrypted settings.
        const playbackSpeedsInSettings = settings.syncServerSyncSettings &&
          isSettingSyncEnabled(settings, 'channelPlaybackSpeeds') &&
          Boolean(previous.settings?.channelPlaybackSpeeds)
        const manifest = await networkClient.getEncryptedSyncManifest({ playbackSpeedsInSettings })
        const legacyEncrypted = manifest.legacy_encrypted_data
          ? await networkClient.getLegacyEncryptedSync()
          : null
        const legacy = legacyEncrypted?.payload
          ? await decryptLegacySyncDocument(
              legacyEncrypted.payload,
              settings.syncServerPrivacyKey
            )
          : manifest.legacy_data
            ? await loadLegacySyncDocument(networkClient)
            : createEmptySyncDocument()
        // Legacy data is the shared data, which migrates while a shared profile is active.
        const uploadCollections = manifest.legacy_data || legacyEncrypted?.payload
          ? Array.from(new Set([...enabledCollections, ...LEGACY_SYNC_COLLECTIONS
              .filter(collection => remoteName(collection) === collection)]))
          : enabledCollections
        const hasLegacyPlaybackSpeeds = manifest.collections.some(
          entry => entry.collection === 'playbackSpeeds'
        )
        const compatibilityCollections = [
          ...(hasLegacyPlaybackSpeeds ? ['playbackSpeeds'] : []),
          ...(enabledCollections.includes('sessionsV2') ? ['sessions'] : []),
        ]
        const downloadCollections = Array.from(new Set([
          ...uploadCollections,
          ...compatibilityCollections,
        ]))
        const revisions = new Map(manifest.collections.map(entry => [entry.collection, entry.revision]))
        const manifestRevisionOf = collection => revisions.get(remoteName(collection)) ?? 0
        // A cursor also changes for our own uploads and device messages. Avoid
        // merging every collection again when its revision is already cached.
        if (remoteOnly && context.state.syncServerStatus !== 'error' && !manifest.legacy_data && !legacyEncrypted?.payload &&
            !(capabilities.sync_deletions === 1 && unsentSyncDeletionMarks.read(deletionMarksAccount).length > 0) &&
            downloadCollections.every(collection => collectionCache.isSynced(
              remoteName(collection), manifestRevisionOf(collection)
            ))) return { unchanged: true }
        // Servers only append changes once every session has read a collection
        // with `since`, so a session reads the missing ones when it has no other.
        const skipsMissing = downloadCollections.some(collection => manifestRevisionOf(collection) > 0)
        const document = createEmptySyncDocument()
        // Legacy speeds are read for migration into settings, never uploaded.
        document.playbackSpeeds = legacy.playbackSpeeds ?? []
        const original = {}
        const entries = await Promise.all(downloadCollections.map(async collection => {
          const name = remoteName(collection)
          const manifestRevision = manifestRevisionOf(collection)
          const known = !manifest.legacy_data && !legacyEncrypted?.payload
            ? collectionCache.latest(name)
            : null
          let remote = known?.revision === manifestRevision ? known : null
          if (!remote && manifestRevision === 0 && skipsMissing) {
            remote = { revision: 0, data: undefined }
          } else if (!remote) {
            startProgress('download')
            // An older cached revision lets the server send only later changes.
            remote = await readSyncCollection(
              collection,
              await networkClient.getEncryptedSyncCollection(
                name, capabilities.collection_changes === 1 ? known?.revision ?? 0 : undefined
              ),
              known,
              settings.syncServerPrivacyKey,
              name
            )
          }
          // The document, its baseline and the cache share this value. The sync
          // adapter replaces collections instead of editing them.
          const legacyData = name === collection ? legacy[collection] : undefined
          document[collection] = (remote === known ? remote.data : remote.data ?? legacyData) ?? document[collection]
          if (remote !== known) collectionCache.put(name, remote.revision, document[collection], cacheIdentity)
          original[collection] = document[collection]
          return [collection, { revision: remote.revision }]
        }))
        let migratedPlaybackSpeeds = false
        if (settings.syncServerSyncSettings &&
            isSettingSyncEnabled(settings, 'channelPlaybackSpeeds')) {
          document.settings = document.settings.slice()
          migratedPlaybackSpeeds = migrateLegacyPlaybackSpeedsToSettings(
            document,
            settings.channelPlaybackSpeeds
          )
        }
        return {
          document,
          original,
          remote: Object.fromEntries(entries),
          uploadCollections,
          migratedPlaybackSpeeds,
          deletionMarks: capabilities.sync_deletions === 1
            ? await tryDeletionMarks(() => downloadDeletionMarks(manifest.collections
                .find(entry => entry.collection === SYNC_DELETION_MARKS_COLLECTION)?.revision ?? 0))
            : null,
        }
      })
      if (unchanged) {
        finishProgress()
        refreshSyncServerAccount(context)
        return null
      }
      await resolvePendingWrites(uploadCollections, capabilities, remote)
      client = new EncryptedSyncAdapter(document)
      if (migratedPlaybackSpeeds) {
        client.touched.add('settings')
        migratedPlaybackSpeedsEntry = true
      }
      if (deletionMarks) {
        mergeDeletions = withRemoteSyncDeletions(
          deletions,
          translateSyncDeletionMarks(fromSharedSyncDeletionMarks(readSyncDeletionMarks(deletionMarks.data), dataScope), previous, false)
        )
      }
      encryptedCollections = {
        original,
        remote,
        enabled: enabledCollections,
        upload: uploadCollections,
        shareDeletions: capabilities.sync_deletions === 1,
        deletionMarks,
      }
    }

    const collections = encryptedCollections?.enabled ?? stages.filter(stage => ![
      'download',
      'upload',
      'finishing',
      'settings',
    ].includes(stage))
    for (const collection of collections) {
      try {
        await runStage(collection, async () => {
          await applyCollection(collection, client)
          // Applied, even if the sync is cancelled before the stage ends
          appliedCollections.add(collection)
        })
      } catch (error) {
        if (encryptedCollections && collection === 'playlists' && savedPlaylistIds.size > 0 &&
            !appliedCollections.has(collection)) {
          keepSavedPlaylistsBaseline(previous.playlists ?? {})
          appliedCollections.add(collection)
        }
        throw error
      }
    }

    if (encryptedCollections) {
      await runStage('upload', async () => {
        if (encryptedCollections.shareDeletions) {
          const includeKey = key => {
            const collection = parseSyncDeletionListKey(key)?.[1].split(':', 1)[0] ?? ''
            return encryptedCollections.enabled.includes(deletionListStage(collection))
          }
          const unsent = unsentSyncDeletionMarks.read(deletionMarksAccount)
          const { deletionMarks } = encryptedCollections
          const shared = deletionMarks && await tryDeletionMarks(() => uploadDeletionMarks(deletionMarks, unsent, includeKey))
          // The decisions go once this sync succeeds, so the next ones share the marks.
          if (shared) unsentSyncDeletionMarks.remove(deletionMarksAccount, unsent)
          else unsentSyncDeletionMarks.add(deletionMarksAccount, sharedDeletions, includeKey)
          // Live sync replaces periodic syncs, which then still retry these.
          commit('setSyncServerDeletionMarksPending', unsentSyncDeletionMarks.read(deletionMarksAccount).length > 0)
        }
        for (const collection of encryptedCollections.upload) {
          if (skippedCollections.has(collection)) continue
          assertSyncStillActive()
          let revision = encryptedCollections.remote[collection].revision
          let data = client.document[collection]
          const persistUploaded = async () => {
            if (collection === 'separateProfiles') uploadedSeparateProfiles = data
            if (collection === 'watchStats') await persistUploadedWatchStatsReset(data, store, dataScope)
            if (collection === 'history') await persistUploadedHistoryRepairs(data, store)
            if (collection === 'searchHistory' && searchHistorySentMarks) await searchHistorySyncMarks.forget(searchHistoryMarksScope(settings, dataScope), searchHistorySentMarks)
          }
          // Untouched collections are still the downloaded value, and history
          // merges only write changed entries. Sending a collection to a worker
          // for comparison would cost more than serializing it here.
          // Accounts that only sync channel or playlist settings, which have
          // none yet, need no settings collection.
          if ((revision > 0 && (!client.touched.has(collection) || (collection !== 'history' &&
              JSON.stringify(data) === JSON.stringify(encryptedCollections.original[collection])))) ||
              (revision === 0 && collection === 'settings' && data.length === 0)) {
            await persistUploaded()
            uploadedCollections.add(collection)
            continue
          }
          startProgress('upload')
          const name = remoteName(collection)
          let activityBefore = encryptedCollections.original[collection]
          let changes = client
          for (let attempt = 0; attempt < ENCRYPTED_SYNC_RETRIES; attempt++) {
            // Older versions would show the activity of separate profiles as
            // their own. A separate profile's names stay out of shared activity.
            const activity = name !== collection || collection === 'separateProfiles'
              ? null
              : createSyncActivity(
                  collection, activityBefore, data, settings.syncServerDeviceId, settings.syncServerDeviceName,
                  [...(dataScope === null ? [...(encryptedCollections.original.subscriptions ?? []), ...(client.document.subscriptions ?? [])] : []),
                    ...(rootState.profiles.profileList.find(profile => profile._id === MAIN_PROFILE_ID)?.subscriptions ?? [])],
                  dataScope === null
                    ? [...(encryptedCollections.original.playlists ?? []), ...(client.document.playlists ?? [])].map(entry => entry?.playlist)
                    : []
                )
            const activityPayload = activity
              ? await encryptSyncEvent(activity, settings.syncServerPrivacyKey, settings.syncServerPrivacySalt)
              : undefined
            // Named on servers that keep receipts, so a lost response can be resolved later.
            // Past the uploads remembered for one revision, it goes unnamed rather
            // than push out one the server may still have saved.
            const pending = previous.pendingWrites?.[name]
            const remembered = pending?.revision === revision ? pending.writes?.length ?? 0 : 0
            const nameWrite = () => capabilities.write_receipts === 1 && remembered < MAX_PENDING_WRITES ? createSyncWriteId() : undefined
            let writeId
            try {
              assertSyncStillActive()
              const change = capabilities.collection_changes === 1 && revision > 0
                ? changes.getChange(collection)
                : null
              let saved = null
              if (change) {
                try {
                  // Upload only the edits. Other devices apply them to their copy.
                  const payload = await encryptSyncChange(change, settings.syncServerPrivacyKey, settings.syncServerPrivacySalt, name)
                  writeId = nameWrite()
                  saved = await networkClient.appendEncryptedSyncChange(name, revision, payload, activityPayload, writeId)
                } catch (error) {
                  // The server asks for a full upload to replace a long change log,
                  // while a device that cannot read changes is signed in (412), or
                  // when a large batch exceeds the change size limit (413).
                  if (error.status !== 412 && error.status !== 413) throw error
                  writeId = undefined
                }
              }
              if (!saved) {
                const payload = await encryptSyncDocument(
                  data, settings.syncServerPrivacyKey, settings.syncServerPrivacySalt, syncCollectionContext(name)
                )
                writeId = nameWrite()
                saved = await networkClient.putEncryptedSyncCollection(name, revision, payload, activityPayload, writeId)
              }
              collectionCache.put(name, saved.revision, data, cacheIdentity)
              // The server holds the merge, even if this sync is cancelled now.
              uploadedCollections.add(collection)
              baselineRevisions.set(collection, saved.revision)
              assertSyncStillActive()
              await persistUploaded()
              break
            } catch (error) {
              if (writeId !== undefined && !uploadedCollections.has(collection) && isUnknownWriteOutcome(error)) {
                unconfirmedUploads.set(collection, { id: writeId, revision })
              }
              if (error.status !== 409 || attempt === ENCRYPTED_SYNC_RETRIES - 1) throw error
              const remote = await readSyncCollection(
                collection,
                await networkClient.getEncryptedSyncCollection(
                  name, capabilities.collection_changes === 1 ? revision : undefined
                ),
                { revision, data: activityBefore },
                settings.syncServerPrivacyKey,
                name
              )
              // An upload the server saved after this sync downloaded is in this one.
              const pendingWrite = await resolvePendingWrite(collection, remote.revision, capabilities)
              if (pendingWrite) retryBaselines[collection] = () => pendingWrite.baseline
              const retryDocument = createEmptySyncDocument()
              const remoteData = remote.data ?? null
              // The download the rejected upload was merged from.
              const base = activityBefore
              activityBefore = remoteData
              if (collection === 'playlistBookmarks') {
                revision = remote.revision
                // The confirmed upload's bookmarks were on the server, so ones missing now were removed
                // there. Ones still there keep the download as their original, so newer local edits win.
                const confirmed = pendingWrite ? new Set(Array.isArray(pendingWrite.baseline) ? pendingWrite.baseline : []) : null
                const knownIds = new Set([...(base ?? []), ...(remoteData ?? [])].map(entry => entry?.playlist?.id))
                data = mergePlaylistBookmarkConflict({
                  original: confirmed
                    ? [...(base ?? []), ...data.filter(entry => confirmed.has(entry?.playlist?.id) && !knownIds.has(entry?.playlist?.id))]
                    : base,
                  local: data,
                  remote: remoteData,
                })
                retryDocument.playlistBookmarks = data
                const retryClient = new EncryptedSyncAdapter(retryDocument)
                const appliedBaseline = retryBaselines.playlistBookmarks
                next.playlistBookmarks = await syncPlaylistBookmarks(
                  retryClient, store, next.playlistBookmarks, { allowDataLoss, deletions: mergeDeletions }
                )
                // The conflict merge also holds unsent local bookmarks, so only
                // the downloaded ones this retry applied join the baseline.
                const downloadedIds = (Array.isArray(remoteData) ? remoteData : [])
                  .map(bookmark => bookmark?.playlist?.id)
                  .filter(id => typeof id === 'string')
                retryBaselines.playlistBookmarks = () => Array.from(new Set([
                  ...(appliedBaseline?.() ?? previous.playlistBookmarks ?? []),
                  ...downloadedIds,
                ]))
                result.playlistBookmarks = next.playlistBookmarks.length
                baselineRevisions.set(collection, revision)
                data = retryClient.document.playlistBookmarks
                changes = retryClient
                continue
              }
              retryDocument[collection] = remoteData
              if (collection !== 'subscriptions') {
                retryDocument.subscriptions = client.document.subscriptions
              }
              const retryClient = new EncryptedSyncAdapter(retryDocument)
              // The retry registers the download as its baseline before applying it
              const appliedBaseline = retryBaselines[collection]
              const mergesSavedBefore = subscriptionMergesSaved
              try {
                if (collection === 'settings') {
                  next.settings = await syncSettings(retryClient, store, next.settings, playlistSnapshot(), {
                    listSnapshot: baseline('settings') ?? {},
                    onRetryBaseline: getBaseline => { retryBaselines.settings = getBaseline },
                    ...settingsScope(),
                  })
                  result.settings = Object.keys(next.settings).length
                } else {
                  await applyCollection(collection, retryClient)
                }
              } catch (error) {
                // Downloaded items it could not save must not look removed here next time
                if (collection === 'playlists') {
                  keepSavedPlaylistsBaseline(appliedBaseline?.() ?? previous.playlists ?? {})
                } else if (collection !== 'subscriptions' || subscriptionMergesSaved === mergesSavedBefore) {
                  // Subscriptions the main profile saved keep the retry's baseline,
                  // which holds their download.
                  retryBaselines[collection] = appliedBaseline
                }
                throw error
              }
              if (skippedCollections.has(collection)) break
              revision = remote.revision
              baselineRevisions.set(collection, revision)
              data = retryClient.document[collection]
              changes = retryClient
            }
          }
        }
        // Once no profile lists them, the data of deleted separate profiles goes too.
        if (encryptedCollections.upload.includes('separateProfiles') && !skippedCollections.has('separateProfiles')) {
          await deleteRemovedProfileData()
        }
      })
    }

    await runStage('finishing', async () => {
      const lastSyncAt = Date.now()
      const pendingWrites = openPendingWrites(next.pendingWrites)
      if (pendingWrites) next.pendingWrites = pendingWrites
      else delete next.pendingWrites
      // Copying the baselines to a worker costs more than serializing them.
      const snapshot = JSON.stringify(withoutRemovedScopes(
        writeScopedSnapshot(savedSnapshot, next, scopeKey), rootState.profiles.profileList
      ))
      assertSyncStillActive()
      // Saving the snapshot writes and broadcasts it to every window. Skip that
      // when this sync confirmed the saved baseline. It is saved first: it has
      // a datastore of its own, and a new timestamp with an old baseline would
      // skip the next syncs and then merge against the old baseline.
      await writeBaselines(async () => {
        if (snapshot !== rootState.settings.syncServerSnapshot &&
          await dispatch('updateSyncServerSnapshot', snapshot, { root: true }) === false) {
          throw new Error('Unable to save the sync baseline')
        }
        await dispatch('updateSyncServerLastSyncAt', lastSyncAt, { root: true })
      })
    })
    if (encryptedCollections) {
      collectionCache.markSynced(Object.keys(encryptedCollections.remote)
        .filter(collection => !skippedCollections.has(collection)).map(remoteName))
      // The saved baseline now matches this revision of the remote history.
      mergedHistory = takenHistoryChanges === undefined
        ? null
        : { identity: cacheIdentity, scope: scopeKey, revision: collectionCache.latest(remoteName('history'))?.revision }
      mergedPlaylists = takenPlaylistChanges === undefined
        ? null
        : {
            identity: cacheIdentity,
            scope: scopeKey,
            revision: collectionCache.latest(remoteName('playlists'))?.revision,
            changes: takenPlaylistChanges,
            baseline: next.playlists,
          }
    }
    if (settings.syncServerResumeAutoSync) {
      await dispatch('setSyncServerAutoSync', true)
    }
    // Lists this sync didn't merge keep their decisions for a sync that does.
    const merged = ([key]) => {
      const stage = deletionListStage(key.split(':', 1)[0])
      return appliedCollections.has(stage) && !skippedCollections.has(stage)
    }
    syncDeletions.release(Object.fromEntries(commonDeletions.filter(merged)))
    if (dataScope !== null) syncDeletions.release(Object.fromEntries(scopeDeletions.filter(merged)), dataScope)
    commit('setSyncServerPendingDeletion', null)
    removeDataLossNotifications()
    if (progressStarted) commit('setSyncServerLastResult', result)
    if (tabRevocationError) throw tabRevocationError
    finishProgress()
    if (liveSupported) refreshSyncServerAccount(context)
    return result
  } catch (error) {
    // A cancelled sync keeps what it applied and uploaded too. Disconnecting
    // and signing in to another account cleared the baselines, which the
    // saved-token check then keeps from coming back.
    try {
      await writeBaselines(persistFailedSyncBaselines)
    } catch (persistError) {
      if (!(persistError instanceof SyncServerCancelledError)) {
        console.error('Failed to save the baselines of a failed sync:', persistError)
      }
    }
    // A failed sync may have uploaded history or playlists without saving their baseline.
    mergedHistory = null
    mergedPlaylists = null
    if (takenHistoryChanges !== undefined) historyChanges.restore(takenHistoryChanges)
    if (error instanceof SyncServerCancelledError) {
      commit('setSyncServerProgress', null)
      commit('setSyncServerError', '')
      commit('setSyncServerStatus', 'idle')
      return null
    }
    if (error instanceof SyncServerDataLossError) {
      if (settings.syncServerAutoSync) {
        await dispatch('updateSyncServerResumeAutoSync', true, { root: true })
      }
      // Pause without treating it as the user's choice to disable automatic sync.
      await dispatch('updateSyncServerAutoSync', false, { root: true })
      await dispatch('stopSyncServerAutoSync')
      if (notifyDataLoss) showDataLossToast(true)
    }
    commit('setSyncServerProgress', null)
    if (isSessionExpiredError(error)) {
      // Retrying cannot help once the token is rejected, and every scheduled
      // sync would keep failing with the same opaque message. Drop the token so
      // automatic sync stops and the UI asks for a sign-in.
      if (await dispatch('expireSyncServerSession', networkClient.token)) {
        throw new Error(SYNC_SERVER_SESSION_EXPIRED_MESSAGE, { cause: error })
      }
      // Another window signed in since, and this one follows its session.
      commit('setSyncServerError', '')
      commit('setSyncServerStatus', 'idle')
      return null
    }
    // Automatic syncs retry a failed sync soon, which usually outlasts a short
    // busy spell of the server, so only a second failure in a row is notified.
    automaticBusyFailures = automatic && isServerBusyError(error) ? automaticBusyFailures + 1 : 0
    commit(automaticBusyFailures === 1 ? 'setSyncServerQuietError' : 'setSyncServerError', error.message)
    commit('setSyncServerStatus', 'error')
    // Sync settings reviews these deletions when it opens. The review accepts
    // a choice only after the sync stopped.
    // A separate profile's lists record their deletions in its data.
    if (error instanceof SyncServerDataLossError) {
      commit('setSyncServerPendingDeletion', { ...error.details, ...(dataScope === null ? {} : { dataScope }) })
    }
    throw error
  } finally {
    releaseSyncClient(networkClient)
  }
}

/**
 * Starts the listeners that schedule syncs, once per session. Startup installs
 * them when sync is set up, and the first sign-in or enabling sync otherwise.
 * @param {{ dispatch: Function, rootState: any }} context
 */
function installSyncServerListeners({ dispatch, rootState }) {
  if (listenersInstalled) return
  listenersInstalled = true
  if (process.env.IS_NATIVE) {
    liveReminder.onUpdated(() => dispatch('scheduleSyncServer', 'liveReminders'))
    notificationHistory.onDismissed(() => dispatch('scheduleSyncServer', 'notificationDismissals'))
  }
  onCommentPinsSaved(() => dispatch('scheduleSyncServer', 'commentPins'))
  if (typeof window !== 'undefined') {
    const reconnect = () => {
      const settings = rootState.settings
      // Android freezes a hidden app, which could leave the offline edits unsent.
      const releaseHold = settings.syncServerEnabled && settings.syncServerToken && settings.syncServerAutoSync &&
        isSyncReasonEnabled(settings, 'automatic')
        ? holdAndroidBackgroundWork()
        : () => {}
      const sync = (async () => {
        try {
          // A reconnect must start a fresh sync after cancellation finishes.
          await scheduler?.waitForActiveSync()
          dispatch('startSyncServerLive')
          // A startup that skipped the server also restores the review of the
          // deletions that paused automatic sync.
          if ((rootState.settings.syncServerAutoSync &&
              isSyncReasonEnabled(rootState.settings, 'automatic')) ||
              (initializationDeferred && (initializationDeferredByRecovery || rootState.settings.syncServerResumeAutoSync))) {
            await dispatch('initializeSyncServer', { skipIfRecent: false })
          }
        } catch (error) {
          console.error('Sync server reconnect sync failed', error)
        } finally {
          releaseHold()
          if (reconnectSync === sync) reconnectSync = null
        }
      })()
      reconnectSync = sync
    }
    connectionEvents.addEventListener('change', ({ detail }) => {
      if (detail === 'offline') {
        scheduler?.interrupt()
        cancelActiveSyncClients({ pause: 'offline' })
        dispatch('stopSyncServerLive')
      } else if (detail === 'restored' && !isIpBlockRecoveryRunning()) {
        // The end of an IP block recovery run reconnects instead.
        reconnect()
      }
    })
    ipBlockRecoveryRunEvents.addEventListener('change', () => {
      if (isIpBlockRecoveryRunning()) {
        // The server may still be reachable, so actions the user started, such
        // as signing in or deleting the account, finish.
        scheduler?.interrupt()
        cancelBackgroundSyncClients()
        dispatch('stopSyncServerLive')
      } else if (getConnectionState() !== 'offline') {
        // A connection that is still down reconnects once it is restored.
        reconnect()
      }
    })
    // Live notifications stop while the app is hidden; check periodically instead.
    onPeriodicBackgroundTask(() => dispatch('syncSyncServerInBackground'))
    // Swiping the app away stops syncing until it opens again, so pending
    // edits sync as soon as the user may be leaving it.
    onAndroidWindowBlur(() => dispatch('flushPendingSyncServerEdits'))
    document.addEventListener('visibilitychange', () => {
      if (process.env.IS_CAPACITOR && isAppHidden()) dispatch('stopSyncServerLive')
      if (!isAppHidden()) {
        dispatch('startSyncServerLive')
        dispatch('scheduleSyncServer', 'automatic')
        dispatch('resumeHiddenEventSyncs')
      }
    })
  }
}

const actions = {
  stopSyncServerLive() {
    syncCapabilities = null
    liveGeneration++
    liveConnection.setConnected(false)
    liveClient?.cancel()
    liveLockController?.abort()
    liveLockController = null
    liveClient = null
  },

  async startSyncServerLive({ commit, dispatch, rootState }) {
    // Restored app data is signed out of sync before live sync uses its token.
    const stopsBefore = liveGeneration
    await whenSyncServerUnheld()
    // Stopped meanwhile
    if (liveGeneration !== stopsBefore) return
    const settings = rootState.settings
    if (liveClient || !settings.syncServerEnabled || !settings.syncServerAutoSync ||
        !settings.syncServerToken || !settings.syncServerPrivacyKey || isSyncServerPaused() ||
        (process.env.IS_CAPACITOR && isAppHidden())) return
    const generation = ++liveGeneration
    const client = new SyncServerClient(settings.syncServerUrl, settings.syncServerToken)
    liveClient = client
    const lockController = new AbortController()
    liveLockController = lockController
    const listen = async () => {
      if (generation !== liveGeneration) return
      await watchSyncChanges(client, async () => {
        if (generation !== liveGeneration) return
        await whenPageGesturesEnd()
        if (generation !== liveGeneration) return
        await dispatch('syncWithSyncServer', { automatic: true, remoteOnly: true })
        if (generation !== liveGeneration) return
        // Device messages must succeed before advancing the live cursor. This
        // wait belongs to the listener, not the completed library sync. A fresh
        // request also covers messages newer than an already downloading response.
        await dispatch('refreshSyncServerEvents', { fresh: true })
      }, async error => {
        if (error instanceof SyncServerUnsupportedError) {
          commit('setSyncServerError', error.message)
          commit('setSyncServerLiveSupported', false)
          return false
        }
        if (isSessionExpiredError(error)) {
          await dispatch('expireSyncServerSession', client.token)
          return false
        }
        return true
      }, {
        waitForPendingSync: async () => await scheduler?.waitForActiveSync() ?? false,
        onConnectionChange: connected => {
          if (generation === liveGeneration) liveConnection.setConnected(connected)
        },
        prepare: async () => {
          const supported = (await getSyncServerCapabilities(client, { refresh: true })).live_sync === 1
          if (generation !== liveGeneration) return false
          commit('setSyncServerLiveSupported', supported)
          return supported
        },
      })
    }
    try {
      // Other renderer tabs wait without occupying HTTP connections. If the
      // owner closes, the browser hands the lock to the next waiting tab.
      if (typeof navigator !== 'undefined' && navigator.locks) {
        await navigator.locks.request('opentubex-sync-server-live', { signal: lockController.signal }, listen)
      } else await listen()
    } catch (error) {
      if (isSessionExpiredError(error)) await dispatch('expireSyncServerSession', client.token)
    } finally {
      if (generation === liveGeneration) {
        liveClient = null
        liveLockController = null
      }
    }
  },

  async applySyncServerToken({ commit, dispatch, rootState }) {
    await dispatch('stopSyncServerAutoSync')
    cancelActiveSyncClients()
    collectionCache.use('')
    eventsSince = ''
    commit('setSyncServerActivity', [])
    commit('setSyncServerLiveSupported', false)
    commit('setSyncServerWatchStatsSupported', null)
    commit('setSyncServerLiveRemindersSupported', null)
    commit('setSyncServerLiveRemindersPending', false)
    commit('setSyncServerDeletionMarksPending', false)
    commit('setSyncServerNotificationDismissalsSupported', null)
    commit('setSyncServerSearchHistorySupported', null)
    commit('setSyncServerCommentPinsSupported', null)
    commit('setSyncServerSeparateProfilesSupported', null)
    commit('setSyncedWatchStats', [])
    clearSyncServerDevices(commit)
    if (rootState.settings.syncServerToken) await dispatch('initializeSyncServer')
  },

  async clearSyncServerActivity({ commit, dispatch, rootState, state }) {
    const settings = rootState.settings
    const accountKey = activityAccountKey(settings)
    const savedCutoff = settings.syncServerActivityClearedThrough?.[accountKey] ?? ''
    const cutoff = state.syncServerActivity.reduce((latest, entry) => {
      const eventId = entry.id.split(':')[0]
      return eventId > latest ? eventId : latest
    }, eventsSince > savedCutoff ? eventsSince : savedCutoff)
    if (!cutoff) return
    await dispatch('updateSyncServerActivityClearedThrough', {
      ...settings.syncServerActivityClearedThrough,
      [accountKey]: cutoff,
    })
    if (activityAccountKey(rootState.settings) === accountKey) {
      commit('setSyncServerActivity', unclearedActivity(state.syncServerActivity, rootState.settings))
    }
  },

  async refreshSyncServerEvents({ commit, dispatch, rootGetters, rootState, state }, { background = false, fresh = false } = {}) {
    const settings = { ...rootState.settings }
    if (!settings.syncServerEnabled || !settings.syncServerToken || !settings.syncServerPrivacyKey) return
    const identity = JSON.stringify([settings.syncServerUrl, settings.syncServerToken,
      settings.syncServerPrivacyKey, settings.syncServerDeviceId])
    if (eventsRefresh?.identity === identity) {
      // A fresh refresh also runs after one that failed
      const refreshed = fresh ? await eventsRefresh.promise.catch(() => false) : await eventsRefresh.promise
      if (fresh || (!background && refreshed === false)) {
        return actions.refreshSyncServerEvents({ commit, dispatch, rootGetters, rootState, state })
      }
      return
    }
    // A failed refresh reports no sync error, so an IP block recovery run
    // leaves it running.
    const client = trackSyncClient(new SyncServerClient(settings.syncServerUrl, settings.syncServerToken))
    const stillCurrent = () => rootState.settings.syncServerEnabled &&
      rootState.settings.syncServerUrl === settings.syncServerUrl &&
      rootState.settings.syncServerUsername === settings.syncServerUsername &&
      rootState.settings.syncServerPrivacyKey === settings.syncServerPrivacyKey &&
      rootState.settings.syncServerDeviceId === settings.syncServerDeviceId &&
      rootState.settings.syncServerToken === settings.syncServerToken && !client.cancelled
    const refresh = async () => {
      const events = await client.getSyncEvents(eventsSince)
      if (!stillCurrent()) return
      if (!Array.isArray(events)) throw new Error('Invalid sync events')
      const activity = [...state.syncServerActivity]
      let nextEventsSince = eventsSince
      for (const event of events) {
        if (!stillCurrent()) return
        if (typeof event.id !== 'string') continue
        // Discarded broadcast entries need not be fetched again. Device requests
        // stay outside this cursor and remain pending until acknowledged.
        if (event.recipient === '' && event.id > nextEventsSince) nextEventsSince = event.id
        if (event.expires_at <= Date.now()) continue
        let value
        try {
          value = await decryptSyncDocument(event.payload, settings.syncServerPrivacyKey, SYNC_EVENT_CONTEXT)
        } catch {
          // An unreadable event must not block all following device requests.
          continue
        }
        if (!stillCurrent()) return
        if (event.recipient === '') {
          if (value?.version === 1 && value.type === 'activity' && Array.isArray(value.changes) &&
              typeof value.deviceName === 'string') {
            for (const [index, change] of value.changes.slice(0, 500).entries()) {
              if (!change || (typeof change.key !== 'string' && typeof change.collection !== 'string')) continue
              const id = `${event.id}:${index}`
              if (!activity.some(entry => entry.id === id)) {
                activity.push({
                  ...change, id, deviceName: value.deviceName, createdAt: event.created_at,
                })
              }
            }
          }
        } else if (event.recipient === settings.syncServerDeviceId &&
            process.env.IS_NATIVE &&
            rootGetters.getTabsEnabled &&
            !(process.env.IS_CAPACITOR && isAppHidden())) {
          const receiptKey = `sync-received:${JSON.stringify([settings.syncServerUrl, settings.syncServerUsername, settings.syncServerDeviceId])}`
          let receipts = []
          try { receipts = JSON.parse(localStorage.getItem(receiptKey) ?? '[]') } catch {}
          // The server assigns event ids, so recognize replays by the encrypted request
          // itself (its millisecond expiry is unique per send) until it expires.
          receipts = Array.isArray(receipts) ? receipts.filter(receipt => Array.isArray(receipt) && receipt[1] > Date.now()) : []
          const requestId = `${value?.expiresAt}:${value?.videoId}`
          if (validateDeviceRequest(value, settings.syncServerDeviceId) && !receipts.some(([id]) => id === requestId)) {
            const route = `/watch/${value.videoId}?timestamp=${Math.floor(value.position)}`
            // Save the receipt first, so a receipt that cannot be saved never lets the
            // next refresh open the video again. A failed open forgets it for a retry.
            localStorage.setItem(receiptKey, JSON.stringify([...receipts, [requestId, value.expiresAt]]))
            let opened
            try {
              opened = await platformTabs.create({ route, title: value.title, makeActive: false })
            } finally {
              if (!opened) localStorage.setItem(receiptKey, JSON.stringify(receipts))
            }
            if (!opened) {
              // Tabs turned off while it opened, so it waits for them as other requests do
              if (!rootGetters.getTabsEnabled) continue
              throw new Error('Unable to open the received video')
            }
            showToastOnAllTabs(i18n.global.t('Settings.Sync Settings.Video Received', { title: value.title }), 6000, ['fas', 'devices'])
          }
          await client.acknowledgeDeviceRequest(event.id)
        }
      }
      if (stillCurrent()) {
        commit('setSyncServerActivity', unclearedActivity(activity, rootState.settings)
          .filter(entry => entry.createdAt > Date.now() - 30 * 24 * 60 * 60 * 1000)
          .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id)).slice(0, 200))
        eventsSince = nextEventsSince
      }
    }
    const promise = (async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.locks) {
          // Other renderer tabs skip background refreshes rather than queueing
          // another full activity download. Explicit UI refreshes still wait.
          return await navigator.locks.request('opentubex-sync-server-events', { ifAvailable: background }, async lock => {
            if (!lock) return false
            await refresh()
            return true
          })
        }
        await refresh()
        return true
      } catch (error) {
        if (stillCurrent() && isSessionExpiredError(error)) await dispatch('expireSyncServerSession', client.token)
        throw error
      } finally {
        releaseSyncClient(client)
      }
    })()
    eventsRefresh = { identity, promise }
    try {
      await promise
    } finally {
      if (eventsRefresh?.promise === promise) eventsRefresh = null
    }
  },

  async sendSyncServerVideo({ rootState }, { recipient, videoId, title = '', position = 0 }) {
    const settings = { ...rootState.settings }
    const request = {
      version: 1,
      type: 'openVideo',
      recipient,
      videoId,
      title: title.slice(0, 500),
      position,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000
    }
    if (!settings.syncServerEnabled || !settings.syncServerToken || !settings.syncServerPrivacyKey ||
        !validateDeviceRequest(request, recipient)) throw new Error('Invalid device request')
    const client = trackSyncClient(new SyncServerClient(settings.syncServerUrl, settings.syncServerToken))
    try {
      const payload = await encryptSyncEvent(request, settings.syncServerPrivacyKey, settings.syncServerPrivacySalt)
      assertSyncEnabled(rootState, client)
      await client.sendDeviceRequest(recipient, payload)
    } finally {
      releaseSyncClient(client)
    }
  },

  async openSyncServerSession(_context, session) {
    if (!Array.isArray(session?.tabs) || session.tabs.length === 0) return false

    return await platformTabs.openSyncedSession(session)
  },

  deleteSyncServerSession({ dispatch }, session) {
    if (typeof session?.sessionId !== 'string') throw new Error('Invalid synced tab set')
    return dispatch('deleteSyncServerSessions', session)
  },

  /**
   * @param {object} context
   * @param {Function} context.dispatch
   * @param {{ syncDeviceId: string, accountSessionId: string, expectedToken?: string }} request
   *   `expectedToken` is the session that asked, whose account the tab sets must be in
   */
  deleteSyncServerDeviceSessions({ dispatch }, { syncDeviceId, accountSessionId, expectedToken }) {
    return dispatch('deleteSyncServerSessions', { syncDeviceId, accountSessionId, expectedToken })
  },

  async deleteSyncServerSessions({ commit, dispatch, rootState }, { syncDeviceId, sessionId, accountSessionId, expectedToken } = {}) {
    const settings = rootState.settings
    if (typeof syncDeviceId !== 'string' || (sessionId !== undefined && typeof sessionId !== 'string') ||
        (sessionId === undefined && typeof accountSessionId !== 'string')) {
      throw new Error('Invalid synced tab set')
    }
    if (!settings.syncServerToken || !settings.syncServerPrivacyKey) {
      throw new Error('Connect to the sync server first')
    }
    await whenSyncServerSnapshotLoaded()

    const deleteSession = async () => {
      // It amends the saved snapshot, which a sync in another window may have just saved.
      await catchUpSyncServerSnapshot()
      // Every request uses the account checked here. Another window may have
      // switched to another account, whose tab sets stay.
      const account = { ...rootState.settings }
      // A password change since keeps the account.
      if (expectedToken !== undefined && account.syncServerToken !== expectedToken &&
          !await isTokenRotation(expectedToken, account.syncServerToken)) {
        throw new Error(i18n.global.t('Settings.Sync Settings.Account Changed Elsewhere'))
      }
      const client = trackSyncClient(new SyncServerClient(
        account.syncServerUrl,
        account.syncServerToken
      ))
      commit('setSyncServerStatus', 'syncing')
      commit('setSyncServerError', '')

      try {
        for (let attempt = 0; attempt < ENCRYPTED_SYNC_RETRIES; attempt++) {
          assertSyncEnabled(rootState, client)
          const remote = await readSyncCollection(
            'sessionsV2', await client.getEncryptedSyncCollection('sessionsV2', 0), null, account.syncServerPrivacyKey
          )
          let remoteValue = remote.data ?? null

          if (remoteValue === null) {
            const legacy = await readSyncCollection(
              'sessions', await client.getEncryptedSyncCollection('sessions', 0), null, account.syncServerPrivacyKey
            )
            remoteValue = legacy.data ?? null
          }

          assertSyncEnabled(rootState, client)
          const nextSessions = sessionId === undefined
            ? removeSyncDeviceSessions(remoteValue, syncDeviceId, accountSessionId)
            : removeSyncSession(remoteValue, syncDeviceId, sessionId)
          const payload = await encryptSyncDocument(
            nextSessions,
            account.syncServerPrivacyKey,
            account.syncServerPrivacySalt,
            syncCollectionContext('sessionsV2')
          )

          // A reconnect can introduce another login while loading or retrying
          // the encrypted collection. Preserve its tabs before every upload.
          if (sessionId === undefined) {
            const response = await client.getAccountSessions()
            if (!Array.isArray(response?.sessions)) {
              throw new Error(i18n.global.t('Settings.Sync Settings.Account Management Failed'))
            }
            assertSyncEnabled(rootState, client)
            if (response.sessions.some(session => (
              session.id !== accountSessionId && session.device_id === syncDeviceId
            ))) {
              commit('setSyncServerStatus', 'idle')
              return 'preserved'
            }
          }

          try {
            await client.putEncryptedSyncCollection('sessionsV2', remote.revision, payload)
          } catch (error) {
            if (error.status === 409 && attempt < ENCRYPTED_SYNC_RETRIES - 1) continue
            throw error
          }

          // The tab sets are gone from the server, so a revocation can go on.
          await adoptConfirmedChange(client.token, async () => {
            assertSyncEnabled(rootState, client)
            const snapshot = parseSnapshot(rootState.settings.syncServerSnapshot)
            snapshot.sessionsV2 = nextSessions
            await dispatch('updateSyncServerSnapshot', JSON.stringify(snapshot), { root: true })
            commit('setSyncServerOtherDeviceSessions', getSavedOtherDeviceSessions(snapshot, account))
          })
          commit('setSyncServerStatus', 'success')
          return true
        }
      } catch (error) {
        if (error instanceof SyncServerCancelledError) {
          commit('setSyncServerStatus', 'idle')
          return false
        }
        if (isSessionExpiredError(error)) {
          if (await dispatch('expireSyncServerSession', client.token)) {
            throw new Error(SYNC_SERVER_SESSION_EXPIRED_MESSAGE, { cause: error })
          }
          // Another window signed in since.
          commit('setSyncServerStatus', 'idle')
          return false
        }
        commit('setSyncServerError', error.message)
        commit('setSyncServerStatus', 'error')
        throw error
      } finally {
        releaseSyncClient(client)
      }
    }

    return withSyncLock(deleteSession)
  },

  replaceSyncWatchStatsDevice({ commit, dispatch, rootGetters, rootState }, { source, overlap, localDays, currentDays, replacedDevices, localReset, previewScope }) {
    const settings = { ...rootState.settings }
    if (!settings.syncServerEnabled || !settings.syncServerToken ||
        settings.syncServerPrivacyMode !== 'enhanced' || !settings.syncServerPrivacyKey ||
        !settings.syncServerSyncWatchStats) {
      throw new Error('Connect to the sync server first')
    }
    // The statistics of the data the store shows, with their own reset. A
    // preview of another profile's statistics would replace this one's.
    const dataScope = shownDataScope(rootGetters)
    if (dataScope === undefined || (previewScope !== undefined && previewScope !== dataScope)) throw new SyncServerCancelledError()
    const scopeKey = syncScopeKey(dataScope)
    const collection = scopedSyncCollection('watchStats', scopeKey)
    const savedReset = savedWatchStatsReset(settings, dataScope)
    /**
     * @param {SyncServerClient} client
     * @param {string} [rotatedToken] the token a password change replaced the session's with
     */
    const assertCurrentAccount = (client, rotatedToken = settings.syncServerToken) => {
      assertSyncEnabled(rootState, client)
      if (activityAccountKey(rootState.settings) !== activityAccountKey(settings) ||
          (rootState.settings.syncServerToken !== settings.syncServerToken && rootState.settings.syncServerToken !== rotatedToken) ||
          !rootState.settings.syncServerSyncWatchStats ||
          shownDataScope(rootGetters) !== dataScope) throw new SyncServerCancelledError()
    }
    return withSyncLock(async () => {
      await whenSyncServerSnapshotLoaded()
      // It amends the saved snapshot, which a sync in another window may have just saved.
      await catchUpSyncServerSnapshot()
      const client = trackSyncClient(new SyncServerClient(settings.syncServerUrl, settings.syncServerToken))
      try {
        for (let attempt = 0; attempt < ENCRYPTED_SYNC_RETRIES; attempt++) {
          assertCurrentAccount(client)
          const remote = await readSyncCollection(
            'watchStats', await client.getEncryptedSyncCollection(collection, 0), null, settings.syncServerPrivacyKey, collection
          )
          const devices = remote.data ?? []
          const records = await DBWatchStatsHandlers.find()
          const days = Object.fromEntries(records.map(record => [record.date, record.seconds]))
          const current = devices.find(device => containsWatchStatsDevice(device, settings.syncServerDeviceId))
          const previous = devices.find(device => device.deviceId === source.deviceId)
          assertCurrentAccount(client)
          if (!areJsonValuesEqual(previous, source) || !areJsonValuesEqual(days, localDays) ||
              !areJsonValuesEqual(current?.replacedDevices ?? [], replacedDevices) ||
              !areJsonValuesEqual(savedWatchStatsReset(rootState.settings, dataScope), localReset) ||
              !areJsonValuesEqual(current ? watchStatsDeviceDays(current, settings.syncServerDeviceId, days, localReset) : days, currentDays)) {
            commit('setSyncedWatchStats', devices)
            throw new Error(i18n.global.t('Stats.Replacement changed'))
          }
          const merged = mergeWatchStats(devices, records, settings.syncServerDeviceId,
            settings.syncServerDeviceName, current?.platform, savedReset)
          const next = replaceWatchStatsDevice(merged, settings.syncServerDeviceId, source.deviceId, overlap, Date.now())
          const payload = await encryptSyncDocument(
            next, settings.syncServerPrivacyKey, settings.syncServerPrivacySalt, syncCollectionContext(collection)
          )
          assertCurrentAccount(client)
          let saved
          try {
            saved = await client.putEncryptedSyncCollection(collection, remote.revision, payload)
          } catch (error) {
            if (error.status === 409 && attempt < ENCRYPTED_SYNC_RETRIES - 1) continue
            throw error
          }
          // The server holds the replacement, which this window shows only
          // while the account and statistics are still the ones it replaced.
          const adopted = await adoptConfirmedChange(client.token, async savedToken => {
            assertCurrentAccount(client, savedToken)
            collectionCache.put(collection, saved.revision, next)
            const snapshot = parseSnapshot(rootState.settings.syncServerSnapshot)
            await dispatch('updateSyncServerSnapshot', JSON.stringify(writeScopedSnapshot(
              snapshot, { ...readScopedSnapshot(snapshot, scopeKey), watchStats: next }, scopeKey
            )), { root: true })
          })
          // The profile switched to meanwhile shows its own statistics.
          const shown = adopted && shownDataScope(rootGetters) === dataScope
          if (shown) commit('setSyncedWatchStats', next)
          // The server holds the replacement, also when another account or
          // profile shows now, which the caller must leave alone.
          return shown ? true : 'saved'
        }
      } finally {
        releaseSyncClient(client)
      }
    })
  },

  async completeSyncServerPairing(
    { dispatch, rootState },
    { serverUrl, username, token, privacyKey, privacySalt, deviceId, deviceName, deviceSystemInfo }
  ) {
    if (!rootState.settings.syncServerEnabled) {
      throw new Error('Enable sync first')
    }
    const normalizedUrl = normalizeSyncServerUrl(serverUrl)
    const trimmedUsername = username.trim()
    if (!trimmedUsername || !token || !privacyKey || !privacySalt || !deviceId || !deviceName) {
      throw new Error('Incomplete pairing result')
    }

    const previousToken = rootState.settings.syncServerToken
    await replaceSyncAccount(async () => {
      assertAccountUnchanged(await savedSyncServerToken(), previousToken)
      await signOutBeforeReplacing(dispatch, previousToken)
      // Every field the new token relies on must be saved before it.
      const save = async (action, value) => {
        if (await dispatch(action, value, { root: true }) === false) throw new Error(SYNC_SIGN_IN_SAVE_FAILED_MESSAGE)
      }
      // The previous account's baseline goes before the account it belongs
      // to changes. Until it is gone, its expired session can still be
      // resumed, and right after it no longer can.
      await save('updateSyncServerSnapshot', '{}')
      await save('updateSyncServerExpiredSession', '')
      await save('updateSyncServerLastSyncAt', 0)
      await save('updateSyncServerResumeAutoSync', false)
      await save('updateSyncServerUrl', normalizedUrl)
      await save('updateSyncServerUsername', trimmedUsername)
      await save('updateSyncServerDeviceId', deviceId)
      await save('updateSyncServerDeviceName', deviceName)
      await save('updateSyncServerPrivacyMode', 'enhanced')
      await save('updateSyncServerPrivacyKey', privacyKey)
      await save('updateSyncServerPrivacySalt', privacySalt)
      await save('replaceSyncServerToken', token)
    }).catch(async error => {
      // The pairing transfer is used up, so the session it opened would linger.
      if (await savedSyncServerToken().catch(() => '') !== token) await revokeRefusedSession(normalizedUrl, token)
      throw error
    })

    if (deviceSystemInfo) {
      const client = trackSyncClient(new SyncServerClient(normalizedUrl, token))
      try {
        if (await client.supportsAccountSessions()) {
          const encryptedDeviceInfo = await encryptSyncServerDeviceInfo(
            { name: deviceName, ...deviceSystemInfo },
            privacyKey,
            deviceId
          )
          await client.updateAccountSession('current', encryptedDeviceInfo)
        }
      } catch {
        // The one-time pairing transfer has already been consumed. Keep the
        // saved account session; account management repairs its metadata later.
      } finally {
        releaseSyncClient(client)
      }
    }

    return dispatch('startSyncServerAutoSync')
  },

  async authenticateSyncServer(
    { dispatch, rootState },
    { mode, serverUrl, username, password, token: oidcToken, privacyPassphrase, deviceId, deviceName, deviceSystemInfo }
  ) {
    if (mode !== 'login' && mode !== 'register' && mode !== 'oidc') {
      throw new Error('Invalid authentication mode')
    }
    if (!rootState.settings.syncServerEnabled) {
      throw new Error('Enable sync first')
    }

    const oidc = mode === 'oidc'
    const normalizedUrl = normalizeSyncServerUrl(serverUrl)
    const trimmedUsername = oidc ? syncServerOidcUsername(oidcToken) : username.trim()
    const previousToken = rootState.settings.syncServerToken
    const expired = expiredSyncSession(rootState.settings)
    // Which account expired when this sign-in started, see the check under the account lock
    const expiredRecord = rootState.settings.syncServerExpiredSession ?? ''
    // A new account starts with a fresh baseline, even when it reuses the
    // username of a deleted one.
    const resumesExpiredSession = mode !== 'register' && isExpiredSessionReauthentication({
      expired: expired !== null,
      savedServerUrl: expired?.serverUrl,
      savedUsername: expired?.username,
      serverUrl: normalizedUrl,
      username: trimmedUsername,
    })
    if (!trimmedUsername || (!oidc && !password) || !deviceId || !deviceName || !deviceSystemInfo) {
      throw new Error('Username, password, and device information are required')
    }
    // The server ending a sign-in leaves the privacy key on this device, so
    // signing in to the same account again doesn't need the passphrase.
    const savedPrivacy = resumesExpiredSession && !privacyPassphrase
      ? savedPrivacyKey(rootState.settings)
      : null

    const client = trackSyncClient(new SyncServerClient(normalizedUrl))
    let resumableSession = ''
    try {
      // Every field the new token relies on must be saved before it.
      const updateWhileEnabled = async (action, value) => {
        assertSyncEnabled(rootState, client)
        const saved = await dispatch(action, value, { root: true })
        assertSyncEnabled(rootState, client)
        if (saved === false) throw new Error(SYNC_SIGN_IN_SAVE_FAILED_MESSAGE)
      }

      const privacySupported = await client.supportsEncryptedSync()
      // The URL field may have changed the saved URL since the session expired.
      const previousAccount = expired ?? {
        serverUrl: rootState.settings.syncServerUrl,
        username: rootState.settings.syncServerUsername,
      }
      const sameAccount = normalizedUrl === previousAccount.serverUrl &&
        trimmedUsername === previousAccount.username
      assertEncryptionSupported(privacySupported, Boolean(privacyPassphrase) ||
        (sameAccount && requiresEncryptedSync(rootState.settings)))
      if (!savedPrivacy) assertPrivacyPassphrase(privacySupported, privacyPassphrase, password)
      let token
      if (oidc) {
        token = oidcToken
        client.token = token
        // Anyone can send the app a callback link. A session the server opened
        // for this device's ID proves that this device started the sign-in.
        // The login button only appears on servers that list sessions.
        const { sessions } = await client.getAccountSessions()
        if (sessions?.find(session => session.current)?.device_id !== deviceId) {
          throw new Error('This sign-in was not started on this device')
        }
      } else {
        token = await client.authenticate(mode, trimmedUsername, password, deviceId)
      }
      let privacyKey = ''
      let privacySalt = ''
      // Plaintext accounts have no key to show that the username still names
      // the account the baseline describes.
      let keepsBaseline = resumesExpiredSession && privacySupported

      if (privacySupported) {
        const manifest = await client.getEncryptedSyncManifest()
        const firstCollection = manifest.collections[0]?.collection
        const remote = firstCollection
          // Older servers ignore `since`. Newer ones refuse reads without it
          // while the collection has appended changes.
          ? await client.getEncryptedSyncCollection(firstCollection, 0)
          : manifest.legacy_encrypted_data
            ? await client.getLegacyEncryptedSync()
            : null
        const context = firstCollection ? syncCollectionContext(firstCollection) : SYNC_LEGACY_DOCUMENT_CONTEXT
        let privacy
        if (savedPrivacy) {
          // Data the key decrypts proves that it belongs to this account. Without
          // any, the passphrase must derive a key the other devices can derive too.
          if (!remote?.payload) throw new Error(SYNC_SAVED_PRIVACY_KEY_REJECTED_MESSAGE)
          try {
            await verifyPrivacyKey(remote.payload, savedPrivacy.key, savedPrivacy.salt, context)
          } catch (error) {
            // A passphrase can't help with data in a format this version can't read.
            if (error?.message !== SYNC_PRIVACY_PASSPHRASE_INCORRECT_MESSAGE) throw error
            throw new Error(SYNC_SAVED_PRIVACY_KEY_REJECTED_MESSAGE, { cause: error })
          }
          privacy = savedPrivacy
        } else {
          privacy = await preparePrivacyKeyFromPassphrase(remote?.payload, privacyPassphrase, context)
          // Only the same account's data derives the saved key again. Without
          // data, or with another key, the username may now name another
          // account, such as one registered again after a deletion, which the
          // baseline doesn't describe.
          if (!remote?.payload || privacy.key !== rootState.settings.syncServerPrivacyKey) keepsBaseline = false
        }
        privacyKey = privacy.key
        privacySalt = privacy.salt
      }

      if (privacySupported && await client.supportsAccountSessions()) {
        const encryptedDeviceInfo = await encryptSyncServerDeviceInfo(
          { name: deviceName, ...deviceSystemInfo },
          privacyKey,
          deviceId
        )
        await client.updateAccountSession('current', encryptedDeviceInfo)
      }

      assertSyncEnabled(rootState, client)

      await replaceSyncAccount(async () => {
        assertAccountUnchanged(await savedSyncServerToken(), previousToken)
        // Another window may have signed in to another account and seen it
        // expire meanwhile, whose baseline the saved one then is.
        const recordUnchanged = (await DBSettingHandlers.findValue('syncServerExpiredSession') ?? '') === expiredRecord
        const keeps = keepsBaseline && recordUnchanged
        try {
          await signOutBeforeReplacing(dispatch, previousToken)
          // Keep writes to the shared settings datastore ordered. In particular,
          // the URL must be committed before the token enables the initial sync.
          // Its automatic sync setting is the account's only while its record is.
          if (!sameAccount || !recordUnchanged) {
            await updateWhileEnabled('updateSyncServerResumeAutoSync', false)
          }
          // The previous account's baseline must be gone before the new account
          // is saved, or its first sync would merge against it. Until it is
          // gone, its expired session can still be resumed without the
          // passphrase, and right after it no longer can.
          if (!keeps) {
            await updateWhileEnabled('updateSyncServerSnapshot', '{}')
            await updateWhileEnabled('updateSyncServerExpiredSession', '')
            await updateWhileEnabled('updateSyncServerLastSyncAt', 0)
          }
          await updateWhileEnabled('updateSyncServerUrl', normalizedUrl)
          await updateWhileEnabled('updateSyncServerUsername', trimmedUsername)
          await updateWhileEnabled('updateSyncServerDeviceId', deviceId)
          await updateWhileEnabled('updateSyncServerDeviceName', deviceName)
          await updateWhileEnabled(
            'updateSyncServerPrivacyMode',
            privacySupported ? 'enhanced' : 'legacy'
          )
          await updateWhileEnabled('updateSyncServerPrivacyKey', privacyKey)
          await updateWhileEnabled('updateSyncServerPrivacySalt', privacySalt)
          // Until the token is saved, the expired session can still be resumed.
          await updateWhileEnabled('replaceSyncServerToken', token)
          resumableSession = rootState.settings.syncServerExpiredSession
          // A record left behind is ignored while a token is saved.
          assertSyncEnabled(rootState, client)
          await dispatch('updateSyncServerExpiredSession', '', { root: true })
          assertSyncEnabled(rootState, client)
        } catch (error) {
          // The earlier account's fields may be partly replaced, so its token
          // does not come back.
          if (error instanceof SyncServerCancelledError && rootState.settings.syncServerToken !== '') {
            await dispatch('replaceSyncServerToken', '')
            // Signed out again, the expired session can still be resumed.
            if (resumableSession) await dispatch('updateSyncServerExpiredSession', resumableSession, { root: true })
          }
          throw error
        }
      }).catch(async error => {
        // Unless this window kept it, nothing uses the session the server opened.
        if (await savedSyncServerToken().catch(() => '') !== token) await revokeRefusedSession(normalizedUrl, token)
        throw error
      })

      await dispatch('startSyncServerAutoSync')
      return dispatch('syncWithSyncServer')
    } finally {
      releaseSyncClient(client)
    }
  },

  async loginSyncServerWithOidc(
    { commit, dispatch, rootState },
    { serverUrl, privacyPassphrase, deviceId, deviceName, deviceSystemInfo }
  ) {
    if (!rootState.settings.syncServerEnabled) {
      throw new Error('Enable sync first')
    }
    const normalizedUrl = normalizeSyncServerUrl(serverUrl)
    const client = trackSyncClient(new SyncServerClient(normalizedUrl))
    let checksState
    try {
      // Check the passphrase before the user signs in at the provider. Signing
      // in to the expired account again can use the saved key instead.
      const expired = expiredSyncSession(rootState.settings)
      const resumesOidcSession = !privacyPassphrase &&
        expired?.serverUrl === normalizedUrl &&
        isSyncServerOidcUsername(expired.username) &&
        savedPrivacyKey(rootState.settings) !== null
      if (!resumesOidcSession) {
        assertPrivacyPassphrase(await client.supportsEncryptedSync(), privacyPassphrase, '')
      }
      checksState = await client.returnsOidcState()
    } finally {
      releaseSyncClient(client)
    }

    const state = createSyncServerOidcState()
    const callbackUrl = await runOidcFlow(
      commit,
      'login',
      syncServerOidcLoginUrl(normalizedUrl, deviceId, state),
      checksState ? state : null
    )
    const token = getSyncServerOidcCallbackToken(callbackUrl)
    if (!token) throw new Error('The sync server did not complete the sign-in')
    return dispatch('authenticateSyncServer', {
      mode: 'oidc',
      serverUrl: normalizedUrl,
      token,
      privacyPassphrase,
      deviceId,
      deviceName,
      deviceSystemInfo,
    })
  },

  /** @returns {boolean} whether an OIDC flow was waiting for the callback */
  receiveSyncServerOidcCallback(_context, url) {
    return oidcCallbacks.receive(url)
  },

  cancelSyncServerOidc() {
    oidcCallbacks.cancel(new SyncServerCancelledError())
  },

  /**
   * Handle the server rejecting the stored token.
   *
   * Only the token is cleared. The server URL, username, snapshot and privacy
   * key are kept so that signing in again resumes where sync left off instead of
   * re-downloading everything.
   * @param {object} context
   * @param {Function} context.commit
   * @param {Function} context.dispatch
   * @param {object} context.rootState
   * @param {string} [rejectedToken] the token the server rejected, if a request with it did
   * @returns {Promise<boolean>} whether it expired the saved session
   */
  async expireSyncServerSession({ commit, dispatch, rootState }, rejectedToken) {
    const expired = await replaceSyncAccount(async () => {
      // A late rejection of an earlier session must not sign out the one another window signed in with since.
      if (typeof rejectedToken === 'string' && await savedSyncServerToken() !== rejectedToken) return false
      await dispatch('stopSyncServerAutoSync')
      const { syncServerToken, syncServerUrl, syncServerUsername } = rootState.settings
      // Requests that started before the first expiry can fail after it, when
      // the URL field may have changed the saved URL. The token decides once.
      if (syncServerToken !== '') {
        await dispatch('updateSyncServerExpiredSession', JSON.stringify([syncServerUrl, syncServerUsername]), { root: true })
      }
      await dispatch('replaceSyncServerToken', '')
      return true
    })
    if (!expired) return false
    commit('setSyncServerProgress', null)
    commit('setSyncServerError', SYNC_SERVER_SESSION_EXPIRED_MESSAGE)
    commit('setSyncServerStatus', 'error')
    return true
  },

  /**
   * App data restored from a backup or another device keeps that
   * installation's sync sign-in, keys, and device ID, so the two would sync
   * as one device. This one signs in again as a new device instead.
   */
  async forgetRestoredSyncServerDevice({ commit, dispatch, rootState }) {
    const { syncServerToken, syncServerDeviceId } = rootState.settings
    forgetSyncDeviceId()
    if (!syncServerToken && !syncServerDeviceId) return
    try {
      await dispatch('disconnectSyncServer')
    } catch (error) {
      // Keep the restored token out of this session; the next launch tries again.
      commit('setSyncServerToken', '')
      throw error
    }
    if (rootState.settings.syncServerToken) {
      // Saving failed. Keep the token out of this session; the next launch tries again.
      commit('setSyncServerToken', '')
      throw new Error('Could not sign restored app data out of sync')
    }
    await dispatch('updateSyncServerDeviceId', '', { root: true })
    await dispatch('updateSyncServerDeviceName', '', { root: true })
    if (syncServerToken) commit('setSyncServerError', SYNC_SERVER_RESTORED_DEVICE_MESSAGE)
  },

  /**
   * @param {object} context
   * @param {Function} context.commit
   * @param {Function} context.dispatch
   * @param {{ token: string, account?: { url: string, username: string }, deleted?: boolean, revoked?: boolean } | { unfinished: true }} [ended]
   *   the session that ended, whose account goes while its token is saved or
   *   it expired. A deleted account goes while it is the saved account. With
   *   `unfinished`, it finishes a disconnect only while it is still unfinished.
   * @returns {Promise<boolean>} whether it cleared the account
   */
  async disconnectSyncServer({ commit, dispatch }, ended) {
    disconnecting++
    try {
      await dispatch('stopSyncServerAutoSync')
      // A running sync must not save its baselines after they are cleared. Once
      // cancelled, it skips the writes it has not started yet.
      cancelActiveSyncClients()
      // Before the lock, which these writes wait for
      await Promise.allSettled([...baselineWrites])
      const cleared = await replaceSyncAccount(async () => {
        // Another window may have signed in, or expired its session, since.
        if (ended && 'unfinished' in ended) {
          const saved = {}
          for (const key of UNFINISHED_DISCONNECT_SETTINGS) {
            saved[key] = await DBSettingHandlers.findValue(key) ?? undefined
          }
          if (!isUnfinishedSyncDisconnect(saved)) return false
        } else if (ended && !await isSavedSession(ended)) {
          return false
        }
        // First, so that a failed save never leaves the cleared baselines with
        // a valid token. The server has invalidated the token of a revoked
        // session or deleted account.
        if (await dispatch('replaceSyncServerToken', '') === false && !ended?.deleted && !ended?.revoked) {
          throw new Error('Could not sign out of sync')
        }
        // Each is checked, so a failed one reports the disconnect as unfinished,
        // and the next start finishes it, see `initializeSyncServer`.
        for (const [action, value] of [
          // Next, as an expired session keeps the username
          ['updateSyncServerUsername', ''],
          ['updateSyncServerExpiredSession', ''],
          ['updateSyncServerResumeAutoSync', false],
          ['updateSyncServerSnapshot', '{}'],
          ['updateSyncServerLastSyncAt', 0],
          ['updateSyncServerPrivacyMode', 'unknown'],
          ['updateSyncServerPrivacyKey', ''],
          ['updateSyncServerPrivacySalt', ''],
        ]) {
          if (await dispatch(action, value, { root: true }) === false) throw new Error('Could not sign out of sync')
        }
        return true
      })
      if (!cleared) {
        // The account another window holds keeps syncing here too.
        await dispatch('startSyncServerAutoSync')
        return false
      }
      commit('setSyncServerError', '')
      commit('setSyncServerLastResult', null)
      commit('setSyncServerHistorySupported', null)
      commit('setSyncServerProgress', null)
      commit('setSyncServerStatus', 'idle')
      commit('setSyncServerOtherDeviceSessions', [])
      commit('setSyncServerPendingDeletion', null)
      removeDataLossNotifications()
      syncDeletions.clear()
      unsentSyncDeletionMarks.clear()
      await searchHistorySyncMarks.clearAll()
      return true
    } finally {
      disconnecting--
    }
  },

  /** Resolves to null when the request was cancelled, and the server may or may not have deleted the account. */
  async deleteSyncServerAccount({ commit, dispatch, rootState }, { password, account }) {
    const token = rootState.settings.syncServerToken
    if (!token) {
      throw new Error('Connect to a sync server first')
    }
    if (!password) {
      throw new Error('Password is required')
    }
    assertConfirmedAccount(rootState.settings, account)

    commit('setSyncServerStatus', 'syncing')
    commit('setSyncServerProgress', null)
    commit('setSyncServerError', '')
    await dispatch('stopSyncServerAutoSync')

    try {
      const client = trackSyncClient(new SyncServerClient(account.url, token))
      try {
        try {
          await client.deleteAccount(password)
        } catch (error) {
          // An earlier attempt whose answer was lost can have deleted it
          if (!isAccountDeletedError(error)) throw error
        }
        // Another window signed in since keeps its account.
        if (!await dispatch('disconnectSyncServer', { token, account, deleted: true })) {
          commit('setSyncServerStatus', 'idle')
        }
      } finally {
        releaseSyncClient(client)
      }
    } catch (error) {
      if (error instanceof SyncServerCancelledError) {
        commit('setSyncServerError', '')
        commit('setSyncServerStatus', 'idle')
        return null
      }
      commit('setSyncServerError', error.message)
      commit('setSyncServerStatus', 'error')
      await dispatch('startSyncServerAutoSync')
      throw error
    }
  },

  /** Resolves to null when checking the outcome was cancelled, like `deleteSyncServerAccount`. */
  async deleteSyncServerOidcAccount({ commit, dispatch, rootState }, account) {
    const token = rootState.settings.syncServerToken
    if (!token) {
      throw new Error('Connect to a sync server first')
    }
    assertConfirmedAccount(rootState.settings, account)

    let client = trackSyncClient(new SyncServerClient(account.url, token))
    const state = createSyncServerOidcState()
    let authorizationUrl
    let checksState
    try {
      checksState = await client.returnsOidcState()
      authorizationUrl = await client.startOidcAccountDeletion(SYNC_SERVER_OIDC_REDIRECT_URL, state)
    } finally {
      releaseSyncClient(client)
    }
    await runOidcFlow(commit, 'delete', authorizationUrl, checksState ? state : null)

    // The callback carries no proof, but the server reports the deleted
    // account. A 401 only means the session ended, for example because another
    // device signed this one out. A sync may have noticed the deletion first
    // and expired the session, which keeps the account's saved state.
    client = trackSyncClient(new SyncServerClient(account.url, token))
    try {
      try {
        await (await client.supportsAccountSessions()
          ? client.getAccountSessions()
          : client.getSubscriptions())
      } catch (error) {
        if (error instanceof SyncServerCancelledError) return null
        if (!isAccountDeletedError(error)) throw error
        const { syncServerUrl, syncServerUsername } = rootState.settings
        if (syncServerUrl === account.url && syncServerUsername === account.username) {
          await dispatch('disconnectSyncServer', { token, account, deleted: true })
        }
        return
      }
      throw new Error('The sync account was not deleted')
    } finally {
      releaseSyncClient(client)
    }
  },

  syncWithSyncServer(context, options = {}) {
    return getScheduler(context).sync(options)
  },

  /**
   * Applies the user's choice for the deletions the last sync stopped at, then
   * syncs again. Deletions in other lists still need their own review.
   * @param {'delete' | 'keep'} choice
   */
  async resolveSyncServerDeletion({ commit, dispatch, state }, choice) {
    const pending = state.syncServerPendingDeletion
    if (!pending) return null
    const deletionKey = syncDeletionKey(pending.collection, pending.scope)
    const key = syncDeletionListKey(deletionKey, isScopedSyncDeletionKey(deletionKey) ? pending.dataScope ?? null : null)
    const ids = pending.items.map(item => item.id)
    if (choice === 'keep') syncDeletions.keep(key, ids)
    else syncDeletions.confirm(key, ids)
    commit('setSyncServerPendingDeletion', null)
    return await dispatch('syncWithSyncServer', { notifyDataLoss: false })
  },

  dismissSyncServerDeletion({ commit }) {
    commit('setSyncServerPendingDeletion', null)
  },

  /** Shows the synced data of the profile switched to and syncs it */
  async applySyncServerDataScope({ commit, dispatch, rootGetters, rootState }) {
    const settings = rootState.settings
    if (!settings.syncServerEnabled || !settings.syncServerToken) return
    await whenSyncServerSnapshotLoaded()
    // Sync may have been turned off while the snapshot loaded.
    if (!settings.syncServerEnabled || !settings.syncServerToken) return
    commit('setSyncedWatchStats', syncedWatchStatsOf(parseSnapshot(settings.syncServerSnapshot), rootGetters))
    return dispatch('scheduleSyncServer', 'data')
  },

  /**
   * Checks for changes from other devices while the Android app is hidden, as
   * the live sync stops then. Before notifications show, it also syncs right
   * after another sync, as another device may have read them since.
   * @param {boolean} [beforeNotifications]
   */
  async syncSyncServerInBackground({ dispatch, rootState, state }, beforeNotifications = false) {
    const settings = rootState.settings
    if (!settings.syncServerEnabled || !settings.syncServerAutoSync || !settings.syncServerToken ||
        !isSyncReasonEnabled(settings, 'automatic')) return
    // Android blocks a hidden app's network, so a connection that returned
    // while hidden still counts as lost until the app is shown. This job runs
    // with network access. A regained connection publishes 'restored', whose
    // full sync uploads the edits made offline; the job waits for it.
    if (isSyncServerPaused() && (!await checkConnection() || isSyncServerPaused())) return
    if (reconnectSync && !beforeNotifications) return reconnectSync
    // A running sync may skip as recent, or have read the server before the change.
    if (beforeNotifications) {
      await reconnectSync?.catch(() => {})
      await scheduler?.waitForActiveSync()
    }
    // A recent success does not cover a sync that failed since, which may
    // have left offline edits unsent.
    return dispatch('syncWithSyncServer', {
      skipIfRecent: !beforeNotifications && state.syncServerStatus !== 'error',
      automatic: true,
      remoteOnly: true,
    })
  },

  async initializeSyncServer({ commit, dispatch, rootGetters, rootState }, { skipIfRecent = true } = {}) {
    installSyncServerListeners({ dispatch, rootState })

    if (isUnfinishedSyncDisconnect(rootState.settings)) {
      try {
        // Unless another window signed in meanwhile
        if (await dispatch('disconnectSyncServer', { unfinished: true }) !== false) return
      } catch (error) {
        console.warn('Failed to finish disconnecting from the sync server:', error)
        return
      }
    }

    if (!rootState.settings.syncServerEnabled || !rootState.settings.syncServerToken) return

    try {
      await whenSyncServerSnapshotLoaded()
    } catch (error) {
      // Automatic sync does not start without the snapshot.
      commit('setSyncServerError', error.message)
      commit('setSyncServerStatus', 'error')
      return
    }
    // Restored app data is signed out of sync before any request uses its token.
    await whenSyncServerUnheld()
    // Sync may have been turned off while the snapshot loaded.
    if (!rootState.settings.syncServerEnabled || !rootState.settings.syncServerToken) return
    const snapshot = parseSnapshot(rootState.settings.syncServerSnapshot)
    commit('setSyncedWatchStats', syncedWatchStatsOf(snapshot, rootGetters))
    commit(
      'setSyncServerOtherDeviceSessions',
      getSavedOtherDeviceSessions(
        snapshot,
        rootState.settings
      )
    )

    // Pending until the server answered, so a reconnect initializes again
    initializationDeferred = true
    if (isSyncServerPaused()) {
      initializationDeferredByRecovery = isIpBlockRecoveryRunning()
      return
    }

    let client
    try {
      client = trackSyncClient(new SyncServerClient(
        rootState.settings.syncServerUrl,
        rootState.settings.syncServerToken
      ), { background: true })
      let privacySupported
      try {
        const capabilities = await client.getCapabilities()
        privacySupported = capabilities.encrypted_sync === 1
        const liveSupported = privacySupported && capabilities.live_sync === 1
        assertSyncEnabled(rootState, client)
        commit('setSyncServerLiveSupported', liveSupported)
        const watchStatsSupported = privacySupported && capabilities.watch_stats === 1
        commit('setSyncServerWatchStatsSupported', watchStatsSupported)
        commit('setSyncServerLiveRemindersSupported', privacySupported && capabilities.live_reminders === 1)
        commit('setSyncServerNotificationDismissalsSupported', privacySupported && capabilities.notification_dismissals === 1)
        commit('setSyncServerSearchHistorySupported', privacySupported && capabilities.search_history === 1)
        commit('setSyncServerCommentPinsSupported', privacySupported && capabilities.comment_pins === 1)
        commit('setSyncServerSeparateProfilesSupported', privacySupported && supportsSeparateProfiles(capabilities))
        if (!watchStatsSupported && rootState.settings.syncServerSyncWatchStats) {
          const account = getSyncAccount(rootState.settings)
          await withSyncLock(async () => {
            const sameAccount = () => isSameSyncAccount(rootState.settings, account)
            if (!sameAccount()) throw new SyncServerCancelledError()
            await trackBaselineWrite(account[1], async () => {
              // A different window may have synced while this initializer waited.
              // Read the shared datastore after acquiring the sync lock, rather
              // than trusting a renderer snapshot whose IPC update is still queued.
              const snapshot = await DBSettingHandlers.findValue('syncServerSnapshot') ?? '{}'
              if (!sameAccount()) throw new SyncServerCancelledError()
              await clearUnsupportedWatchStats({ commit, dispatch, rootState }, snapshot)
            })
          })
        }
        if (liveSupported) await dispatch('refreshSyncServerDevices', { background: true })
      } finally {
        releaseSyncClient(client)
      }
      initializationDeferred = false
      initializationDeferredByRecovery = false
      assertEncryptionSupported(privacySupported, requiresEncryptedSync(rootState.settings))
      const privacyMode = privacySupported ? 'enhanced' : 'legacy'
      await dispatch('updateSyncServerPrivacyMode', privacyMode, { root: true })
      if (privacySupported && !rootState.settings.syncServerPrivacyKey) {
        commit(
          'setSyncServerError',
          'Reconnect and enter your privacy passphrase to enable enhanced privacy'
        )
        return
      }
    } catch (error) {
      // A lost connection or a recovery run initializes again once it ends.
      initializationDeferred = error instanceof SyncServerCancelledError && client?.pausedBy != null
      initializationDeferredByRecovery = initializationDeferred && client?.pausedBy === 'recovery'
      if (error instanceof SyncServerCancelledError) return
      commit('setSyncServerError', error.message)
      // Remote-only syncs skip unchanged collections unless the last sync failed,
      // so this keeps the next background sync from skipping offline edits.
      commit('setSyncServerStatus', 'error')
      return
    }

    await dispatch('startSyncServerAutoSync')
    if (rootState.settings.syncServerAutoSync) {
      await dispatch('syncWithSyncServer', { skipIfRecent, automatic: true })
    } else if (rootState.settings.syncServerResumeAutoSync) {
      // The review of the deletions that paused automatic sync lives only in
      // the window whose sync stopped. Check again, so it returns after a
      // restart or a sync in the background, and automatic sync resumes once
      // nothing would be deleted anymore.
      // Pending until the review sync has a result, as a lost connection or a
      // recovery run can cancel it.
      initializationDeferred = true
      try {
        const result = await dispatch('syncWithSyncServer', { notifyDataLoss: false, background: true })
        if (result !== null) initializationDeferred = false
      } catch (error) {
        initializationDeferred = false
        if (!(error instanceof SyncServerDataLossError)) throw error
        // Other windows already know, so a new window does not notify them again.
        showDataLossToast(false)
      }
    }
  },

  startSyncServerAutoSync(context) {
    // A sign-in or enabling sync during the session starts the scheduler
    // without the startup that installs these.
    installSyncServerListeners(context)
    getScheduler(context).start()
  },

  /** @param {{ background?: boolean }} [options] whether it started on its own, so that a recovery run pauses it */
  async refreshSyncServerDevices({ commit, dispatch, rootState }, { background = false } = {}) {
    if (background ? isSyncServerPaused() : isSyncServerOffline()) return
    const settings = rootState.settings
    if (!settings.syncServerToken || !settings.syncServerPrivacyKey) {
      clearSyncServerDevices(commit)
      return
    }
    const refreshId = ++deviceRefreshId

    const client = trackSyncClient(new SyncServerClient(
      settings.syncServerUrl,
      settings.syncServerToken
    ), { background })
    try {
      const devices = await tryLoadSyncServerDevices(
        client,
        settings.syncServerPrivacyKey
      )
      assertSyncEnabled(rootState, client)
      if (refreshId === deviceRefreshId && devices !== null) {
        commit('setSyncServerDevices', devices)
      }
    } catch (error) {
      if (refreshId !== deviceRefreshId) return
      if (error instanceof SyncServerCancelledError) return
      if (isSessionExpiredError(error)) {
        await dispatch('expireSyncServerSession', client.token)
        return
      }
      throw error
    } finally {
      releaseSyncClient(client)
    }
  },

  async replaceSyncServerToken({ commit, dispatch }, token) {
    await dispatch('stopSyncServerLive')
    collectionCache.use('')
    eventsSince = ''
    commit('setSyncServerActivity', [])
    commit('setSyncServerLiveSupported', false)
    commit('setSyncServerWatchStatsSupported', null)
    commit('setSyncServerLiveRemindersSupported', null)
    commit('setSyncServerLiveRemindersPending', false)
    commit('setSyncServerDeletionMarksPending', false)
    commit('setSyncServerNotificationDismissalsSupported', null)
    commit('setSyncServerSearchHistorySupported', null)
    commit('setSyncServerCommentPinsSupported', null)
    commit('setSyncServerSeparateProfilesSupported', null)
    commit('setSyncedWatchStats', [])
    clearSyncServerDevices(commit)
    return dispatch('updateSyncServerToken', token, { root: true })
  },

  /**
   * Saves the token a password change returned, while the session that
   * changed it is still the saved one. Another window may have signed in to
   * another account meanwhile, whose server must not get it.
   * @param {object} context
   * @param {Function} context.dispatch
   * @param {{ serverUrl: string, previousToken: string, token: string }} change
   * @returns {Promise<boolean>} whether it saved the token
   */
  async replaceSyncServerPasswordToken({ dispatch }, { serverUrl, previousToken, token }) {
    const replaced = await replaceSyncAccount(async () => {
      if (await savedSyncServerToken() !== previousToken) return false
      // Other windows may still save the baselines of uploads they made with
      // an earlier token, see `savedTokenOfSession`. Only the password changes
      // that led to the previous token can matter.
      const previous = await tokenDigest(previousToken)
      const links = await savedTokenRotations()
      const replacedBy = new Map(links.map(([from, to]) => [to, from]))
      /** @type {[string, string][]} */
      const chain = []
      for (let digest = previous; replacedBy.has(digest) && chain.length < links.length;) {
        const from = /** @type {string} */ (replacedBy.get(digest))
        chain.unshift([from, digest])
        digest = from
      }
      chain.push([previous, await tokenDigest(token)])
      // The server revoked every other session, the previous one too, so the
      // replacement is the only one left to keep this device signed in.
      if (await dispatch('updateSyncServerTokenRotation', JSON.stringify(chain), { root: true }) === false) {
        console.warn('Could not save the sync password change for other windows')
      }
      return await dispatch('replaceSyncServerToken', token) !== false
    })
    // Nothing uses the session the server opened for it then.
    if (!replaced) await revokeRefusedSession(serverUrl, token)
    return replaced
  },

  restartSyncServerAutoSync(context) {
    installSyncServerListeners(context)
    getScheduler(context).restart()
  },

  stopSyncServerAutoSync(context) {
    getScheduler(context).stop()
  },

  scheduleSyncServer(context, reason) {
    getScheduler(context).schedule(reason)
  },

  flushPendingSyncServerEdits(context) {
    getScheduler(context).flush()
  },

  resumeHiddenEventSyncs(context) {
    getScheduler(context).resumeHidden()
  },

  async setSyncServerAutoSync({ dispatch }, enabled) {
    await dispatch('updateSyncServerResumeAutoSync', false, { root: true })
    await dispatch('updateSyncServerAutoSync', enabled, { root: true })
    await dispatch(enabled ? 'startSyncServerAutoSync' : 'stopSyncServerAutoSync')
  },

  async applySyncServerEnabled({ commit, dispatch, rootState }, enabled) {
    if (!enabled) {
      cancelActiveSyncClients()
      oidcCallbacks.cancel(new SyncServerCancelledError())
      await dispatch('stopSyncServerAutoSync')
      await dispatch('updateSyncServerResumeAutoSync', false, { root: true })
      commit('setSyncServerProgress', null)
      commit('setSyncServerError', '')
      commit('setSyncServerStatus', 'idle')
      commit('setSyncServerOtherDeviceSessions', [])
      commit('setSyncedWatchStats', [])
      commit('setSyncServerWatchStatsSupported', null)
      commit('setSyncServerLiveRemindersSupported', null)
      commit('setSyncServerNotificationDismissalsSupported', null)
      commit('setSyncServerSearchHistorySupported', null)
      commit('setSyncServerCommentPinsSupported', null)
      commit('setSyncServerSeparateProfilesSupported', null)
      clearSyncServerDevices(commit)
      return
    }
    if (rootState.settings.syncServerToken) {
      await dispatch('initializeSyncServer')
    }
  },

  async setSyncServerEnabled({ commit, dispatch }, enabled) {
    // Turning sync off and on quickly must save the last choice. The disable
    // cleanup saves its value later than a following enable would.
    const change = syncServerEnabledChange.then(async () => {
      if (!enabled) {
        commit('setSyncServerEnabled', false, { root: true })
        await dispatch('applySyncServerEnabled', false)
      }
      await dispatch('updateSyncServerEnabled', enabled, { root: true })
    })
    syncServerEnabledChange = change.catch(() => {})
    await change
    if (enabled) {
      await dispatch('applySyncServerEnabled', true)
    }
  },
}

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
  setSyncServerLastResult(state, result) {
    state.syncServerLastResult = result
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
