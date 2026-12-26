import { createHash } from 'node:crypto'
import { toRaw } from 'vue'
import { DEFAULT_CHANNEL_AVATAR, UNKNOWN_SYNC_UPLOADER_ID, uploaderToLocal, normalizeChannelAvatar, enrichSyncVideo, mergeIds as mergeSyncIds, videoToRemote as syncVideoToRemote, selectChangedHistory, mergeChangedHistoryBaseline } from '../../src/renderer/helpers/sync-history-merge.js'
import { createHistoryChangeTracker } from '../../src/renderer/helpers/sync-history-changes.js'
import {
  SYNC_DELETION_MARKS_COLLECTION,
  addSyncDeletionMarks,
  createSyncDeletionDecisions,
  createUnsentSyncDeletionMarks,
  parseSyncDeletionListKey,
  readSyncDeletionMarks,
  syncDeletionKey,
  syncDeletionListKey,
  translateSyncDeletionMarks,
  withRemoteSyncDeletions,
} from '../../src/renderer/helpers/sync-deletions.js'
import * as dataScopes from '../../src/renderer/helpers/sync-data-scope.js'
import * as syncCollections from '../../src/renderer/helpers/sync-collections.js'
import { isValidSeparateProfileId } from '../../src/datastores/profileDatastoreNames.js'
import { isExternalMediaHistoryId, isValidExternalMediaId } from '../../src/renderer/helpers/externalMediaHistory.js'
import { executeBackgroundJob as runBackgroundJob } from '../../src/renderer/helpers/background-job-operations.js'
import * as releasedClient from '../helpers/released-sync-sessions.mjs'
import * as sessions from '../../src/renderer/helpers/sync-sessions.js'
import { isValidSyncServerDeviceId } from '../../src/renderer/helpers/sync-server-sessions.js'
import * as bookmarks from '../../src/renderer/helpers/playlist-bookmarks.js'
import * as syncLive from '../../src/renderer/helpers/sync-server-live.js'
import { syncLiveReminders } from '../../src/renderer/helpers/sync-live-reminders.js'
import { syncNotificationDismissals } from '../../src/renderer/helpers/sync-notification-dismissals.js'
import { createSearchHistorySyncMarks, searchHistoryMarksScope, syncSearchHistory } from '../../src/renderer/helpers/sync-search-history.js'
import { onCommentPinsSaved, syncCommentPins } from '../../src/renderer/helpers/sync-comment-pins.js'
import { changedCommentPinRecords, commentPinsByKey } from '../../src/commentPins.js'
import { getSearchHistoryEntryKey } from '../../src/search-history.js'
import { getRetentionCutoff } from '../../src/history.js'
import { mergeNotificationDismissals, normalizeNotificationDismissals } from '../../src/notificationHistory.js'
import * as subscriptionSettingsSync from '../../src/renderer/helpers/subscription-settings-sync.js'
import * as playlistPreferencesSync from '../../src/renderer/helpers/playlist-preferences-sync.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { memoryDatastore } from '../helpers/memory-datastore.mjs'

import { encryptLegacyDocument } from '../helpers/encrypt-legacy-sync-document.mjs'
import { CUSTOM_THEMES_SYNC_KEY, DEFAULT_CUSTOM_THEME, normalizeCustomThemes } from '../../src/customTheme.js'
import { areSyncSettingValuesEqual, isListSetting, mergeSettingEntry, mergeSettingItemsEntry, mergeSettingListEntry, mergeProfileSettingsEntry, migrateLegacySyncedSettings, profileSettingTimesOf, resolveMergedThemeEntry } from '../../src/renderer/helpers/sync-settings-conflict.js'
import * as settingPlaylistIds from '../../src/renderer/helpers/sync-setting-playlist-ids.js'

import * as errors from '../../src/renderer/helpers/sync-server-errors.js'
import { bytesToBase64Url } from '../../src/renderer/helpers/sync-server-protocol.js'
import * as oidc from '../../src/renderer/helpers/sync-server-oidc.js'
import * as privacy from '../../src/renderer/helpers/sync-server-privacy.js'
import * as recoveryPhrase from '../../src/renderer/helpers/sync-server-recovery-phrase.js'
import { dispatchRemoteSyncAction, isRecentSync, isSyncReasonEnabled } from '../../src/renderer/helpers/sync-server-scheduling.js'
import { createSyncServerRequestHeaders } from '../../src/renderer/helpers/sync-server-request.js'
import { mergeSubscriptionSeenPosts } from '../../src/subscriptionSeenPosts.js'
import { mergeSubscriptionSeenVideos } from '../../src/subscriptionSeenVideos.js'
import { syncSubscriptionSeenVideos, syncSubscriptionSeenPosts } from '../../src/renderer/helpers/subscription-seen-videos.js'
import { mergeRssFeedSeenItems, syncRssFeedSeenItems } from '../../src/renderer/helpers/rssFeedSeenItems.js'
import * as profileSettings from '../../src/profileSettings.js'
import { settleRunningTimers } from '../helpers/fake-timers.mjs'
import { watchMembers } from '../helpers/watch-source.mjs'

const collectionContext = privacy.syncCollectionContext

// These modules use bundler imports. Keep their actual request, merge, and store
// code while replacing platform dependencies and the network with local fixtures.
function withoutImports (source) {
  return source.replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')
    .replace(/^export \{[\s\S]*?\}\n/gm, '')
    .replace(/^export (?=(async )?(function|class|const))/gm, '')
}

const helperSource = await readFile(new URL('../../src/renderer/helpers/sync-server.js', import.meta.url), 'utf8')
const storeSource = await readFile(new URL('../../src/renderer/store/modules/sync-server.js', import.meta.url), 'utf8')
const schedulerSource = await readFile(new URL('../../src/renderer/helpers/sync-server-scheduler.js', import.meta.url), 'utf8')
const locksSource = await readFile(new URL('../../src/renderer/helpers/locks.js', import.meta.url), 'utf8')

function fixture (overrides = {}, { encrypted = false, respond, connectionState = 'online', online = true, browser = false, deferLock = false, syncableSettingKeys = ['channelPlaybackSpeeds'], reminderService, connected = false, timer, locks, desktopTabs, connectionChanges, capacitor = false, backgroundJob = runBackgroundJob, settingsReader, receiptStorage, openExternalLink = async () => {}, notificationDismissals = normalizeNotificationDismissals(null), hiddenRenderer = false, deletions = createSyncDeletionDecisions(), unsentMarks = createUnsentSyncDeletionMarks(), checkConnection, dataScope = null, searchHistory = [], searchHistoryMarks = createSearchHistorySyncMarks(null), commentPins = [], syncServerHold = null, playlistChanges = { revision: NaN } } = {}) {
  const connectionEvents = new EventTarget()
  const ipBlockRecoveryRunEvents = new EventTarget()
  const network = { state: connectionState, online, ipBlockRecoveryRunning: false }
  const requests = []
  const commits = []
  const notifications = []
  const dispatched = []
  const periodicTasks = []
  const settings = {
    syncServerEnabled: true,
    syncServerUrl: 'https://sync.example',
    syncServerUsername: 'alice',
    syncServerToken: 'saved-token',
    syncServerPrivacyMode: 'enhanced',
    syncServerPrivacyKey: Buffer.alloc(32, 1).toString('base64'),
    syncServerPrivacySalt: Buffer.alloc(16, 2).toString('base64'),
    syncServerSnapshot: '{}',
    syncServerAutoSync: true,
    syncServerResumeAutoSync: false,
    syncServerSyncSubscriptions: true,
    ...overrides,
  }
  const storedReceipts = new Map()
  const local = { notificationDismissals, searchHistory, commentPins }
  const common = {
    DBSettingHandlers: {
      find: () => settingsReader?.(settings) ?? Object.entries(settings).map(([_id, value]) => ({ _id, value })),
      async findValue(_id) { return (await this.find()).find(setting => setting._id === _id)?.value },
    },
    DEFAULT_CHANNEL_AVATAR,
    UNKNOWN_SYNC_UPLOADER_ID,
    uploaderToLocal,
    normalizeChannelAvatar,
    enrichSyncVideo,
    mergeSyncIds,
    syncVideoToRemote,
    selectChangedHistory,
    mergeChangedHistoryBaseline,
    runBackgroundJob: backgroundJob,
    toRaw,
    ...syncLive,
    ...(connectionChanges
      ? {
          SyncLiveConnectionState: class extends syncLive.SyncLiveConnectionState {
            setConnected(value) {
              connectionChanges.push(value)
              super.setConnected(value)
            }
          },
        }
      : {}),
    ...(reminderService
      ? {
          syncLiveReminders: (client, previous, _service, options) => syncLiveReminders(client, previous, reminderService, options),
          SyncLiveConnectionState: class { async isConnected() { return connected } setConnected() {} },
        }
      : {}),
    ...bookmarks,
    ...sessions,
    isValidSyncServerDeviceId,
    applySyncServerUserAgent: headers => headers,
    capacitorHttpFetch: (url, options) => common.fetch(url, options),
    delegateRequests: () => () => {},
    ...subscriptionSettingsSync,
    ...playlistPreferencesSync,
    ...errors,
    bytesToBase64Url,
    ...oidc,
    openExternalLink: url => openExternalLink(url),
    showToast: options => notifications.push(options),
    showToastOnAllTabs: (message, time, icon, buttonAction) => notifications.push({
      message, time, icon, buttonAction, broadcast: true,
    }),
    i18n: { global: { t: key => key } },
    ...privacy,
    ...recoveryPhrase,
    syncSubscriptionSeenVideos,
    syncSubscriptionSeenPosts,
    syncRssFeedSeenItems,
    syncNotificationDismissals,
    syncSearchHistory,
    searchHistorySyncMarks: searchHistoryMarks,
    searchHistoryMarksScope,
    syncCommentPins,
    onCommentPinsSaved,
    getRetentionCutoff,
    DBSearchHistoryHandlers: { find: async () => structuredClone(local.searchHistory) },
    DBCommentPinsHandlers: {
      find: async () => structuredClone(local.commentPins),
      async mergeImported(records) {
        const changed = changedCommentPinRecords(local.commentPins, records)
        const pins = { ...commentPinsByKey(local.commentPins), ...commentPinsByKey(changed) }
        local.commentPins = Object.entries(pins).map(([_id, pinState]) => ({ _id, ...pinState }))
        return changed
      },
    },
    notificationHistory: {
      async mergeDismissals(remote) {
        local.notificationDismissals = mergeNotificationDismissals(local.notificationDismissals, remote)
        return local.notificationDismissals
      },
      onDismissed: () => () => {},
    },
    liveReminder: { onUpdated: () => () => {} },
    recordNotification: () => {},
    removeOverNotifications: () => {},
    getSettingsNotificationTarget: section => ({ path: '/settings', query: { section } }),
    dispatchRemoteSyncAction,
    isRecentSync,
    isSyncReasonEnabled,
    AUTO_SYNC_INTERVAL_MS: 5 * 60 * 1000,
    getConnectionState: () => network.state,
    isIpBlockRecoveryRunning: () => network.ipBlockRecoveryRunning,
    ipBlockRecoveryRunEvents,
    checkConnection: async () => checkConnection ? checkConnection() : network.state !== 'offline' && network.online,
    navigator: {
      get onLine() { return network.online },
      ...(locks ? { locks } : deferLock ? { locks: { request: (name, options, callback) => Promise.resolve().then(() => (callback ?? options)({ name })) } } : {})
    },
    connectionEvents,
    ...(browser ? { window: new EventTarget(), document: new EventTarget(), isAppHidden: () => false } : {}),
    ...(desktopTabs ? { getCapacitorTabService: () => desktopTabs, platformTabs: desktopTabs, window: { ftElectron: { tabs: desktopTabs } }, localStorage: receiptStorage ?? { getItem: key => storedReceipts.get(key) ?? null, setItem: (key, value) => storedReceipts.set(key, value) } } : {}),
    crypto,
    Date,
    URL,
    Headers,
    Response,
    AbortController,
    setTimeout: timer ?? setTimeout,
    clearTimeout,
    setActiveTimeout: (callback, ms) => {
      const timeout = (timer ?? setTimeout)(callback, ms)
      return () => clearTimeout(timeout)
    },
    holdAndroidBackgroundWork: () => () => {},
    afterPageGestures: callback => callback(),
    setPeriodicBackgroundTask: () => {},
    onPeriodicBackgroundTask: task => { periodicTasks.push(task) },
    onAndroidWindowBlur: () => {},
    isAndroidBackgroundRenderer: hiddenRenderer,
    structuredClone,
    TextEncoder,
    TextDecoder,
    process: { env: { IS_ELECTRON: !capacitor && Boolean(reminderService || desktopTabs), IS_CAPACITOR: capacitor, IS_ANDROID: capacitor, IS_NATIVE: capacitor || Boolean(reminderService || desktopTabs) } },
    packageDetails: { version: 'test' },
    MAIN_PROFILE_ID: 'main',
    isValidSeparateProfileId,
    // Without recorded mutations, every sync merges the whole history.
    historyChanges: createHistoryChangeTracker(),
    // Tests edit the playlists without mutations, so by default these always count as changed.
    playlistChanges,
    syncDeletions: deletions,
    unsentSyncDeletionMarks: unsentMarks,
    syncDeletionKey,
    SYNC_DELETION_MARKS_COLLECTION,
    addSyncDeletionMarks,
    parseSyncDeletionListKey,
    readSyncDeletionMarks,
    translateSyncDeletionMarks,
    withRemoteSyncDeletions,
    syncDeletionListKey,
    ...dataScopes,
    ...syncCollections,
    getDataScope: () => dataScope,
    withDataScope: (_scope, operation) => operation(),
    deepCopy: structuredClone,
    createSyncServerRequestHeaders,
    CUSTOM_THEMES_SYNC_KEY,
    normalizeCustomThemes,
    DEFAULT_SETTINGS: {},
    areSyncSettingValuesEqual,
    mergeSettingEntry,
    mergeSettingItemsEntry,
    isListSetting,
    ...settingPlaylistIds,
    mergeSettingListEntry,
    mergeProfileSettingsEntry,
    profileSettingTimesOf,
    migrateLegacySyncedSettings,
    resolveMergedThemeEntry,
    // App settings sync only with the Settings option
    getSyncableSettingKeys: settings => settings.syncServerSyncSettings ? syncableSettingKeys : [],
    isSettingSyncEnabled: (settings, key) => !settings.syncServerSettingsExcluded?.includes(key),
    readSavedSettingEditTimes: async () => ({}),
    whenSyncServerSnapshotLoaded: async () => {},
    catchUpSyncServerSnapshot: async () => {},
    whenSyncServerUnheld: async () => { await syncServerHold?.() },
    settingWritesSettled: () => null,
    ...profileSettings,
    syncedProfileSettings: profileSettings.syncedProfileSettingsOf,
    withSharedSettings: operation => operation(),
    isPlaylistSortOrder: () => false,
    isExternalMediaHistoryId,
    isValidExternalMediaId,
    fetch: async (url, options) => {
      requests.push({ url, method: options.method ?? 'GET', body: options.body })
      if (respond) {
        const response = await respond(url, options)
        if (response instanceof Response) return response
        if (response !== undefined) return new Response(JSON.stringify(response))
      }
      let result = null
      if (url.endsWith('/health')) result = encrypted ? { capabilities: { encrypted_sync: 1, live_sync: 1 } } : 'OK'
      else if (url.endsWith('/account/login') || url.endsWith('/account/register')) result = { jwt: 'new-token' }
      else if (new URL(url).pathname === '/v1/encrypted_sync/events') result = []
      else if (url.endsWith('/encrypted_sync')) result = { collections: [], legacy_data: false }
      else if (url.includes('/encrypted_sync/')) result = { revision: 0, payload: null }
      else if (url.endsWith('/subscriptions/') && !options.method) result = []
      return new Response(JSON.stringify(result))
    },
  }
  const helper = vm.createContext({ ...common })
  vm.runInContext(withoutImports(helperSource) + '\nglobalThis.exports = { SyncServerClient, syncSubscriptions, syncSettings, syncHistory, syncPlaylists, syncPlaylistBookmarks, syncProfiles, syncSeparateProfiles, syncSessions, normalizeSyncServerUrl, createSyncWriteId };', helper)
  const store = vm.createContext({ ...common, ...helper.exports, getSavedOtherDeviceSessions: () => [] })
  // The store locks with the fixture's Web Locks, if it has any.
  vm.runInContext(withoutImports(locksSource) + withoutImports(schedulerSource) + withoutImports(storeSource).replace('export default { state, getters, actions, mutations }', 'globalThis.exports = { state, actions, mutations }'), store)
  const context = {
    rootState: {
      settings,
      syncServer: store.exports.state,
      history: { historyCacheSorted: [] },
      playlists: { playlists: [] },
      utils: { customThemes: [] },
      profiles: { profileList: [{ _id: 'main', subscriptions: [{ id: 'private-channel', name: 'Private subscription' }] }] },
    },
    rootGetters: {
      getActiveDataScope: dataScope,
      get getPlaylistBookmarks() { return Array.isArray(settings.playlistBookmarks) ? settings.playlistBookmarks : [] },
      get getTabsEnabled() { return !settings.tvLayout && settings.enableMobileTabs !== false },
    },
    state: store.exports.state,
    commit: (action, value) => {
      commits.push([action, value])
      if (action === 'setSyncServerEnabled') settings.syncServerEnabled = value
      store.exports.mutations[action]?.(store.exports.state, value)
    },
    dispatch: async (action, value) => {
      dispatched.push([action, value])
      if (action === 'updateActivePlaylistBookmarks') {
        settings.playlistBookmarks = value(settings.playlistBookmarks ?? [])
        return true
      }
      if (action === 'updateProfileSubscriptionsFromSync') {
        const profile = context.rootState.profiles.profileList.find(profile => profile._id === value.profileId)
        if (JSON.stringify(profile.subscriptions) !== JSON.stringify(value.previous)) return false
        profile.subscriptions = value.subscriptions
        return true
      }
      if (action === 'updateChannelSettings') {
        const channel = context.rootState.profiles.profileList[0].subscriptions.find(channel => channel.id === value.channelId)
        Object.assign(channel, value.settings, { subscriptionSettingsUpdatedAt: value.updatedAt })
        return true
      }
      if (action === 'setSyncServerAutoSync') return store.exports.actions.setSyncServerAutoSync(context, value)
      if (action === 'expireSyncServerSession') return store.exports.actions.expireSyncServerSession(context, value)
      if (action === 'applySyncServerEnabled') return store.exports.actions.applySyncServerEnabled(context, value)
      if (action === 'mergeSubscriptionSeenPosts') {
        settings.subscriptionSeenPosts = JSON.stringify(mergeSubscriptionSeenPosts(settings.subscriptionSeenPosts, value))
      }
      if (action === 'mergeRssFeedSeenItems') {
        settings.rssFeedSeenItems = JSON.stringify(mergeRssFeedSeenItems(settings.rssFeedSeenItems, value))
      }
      if (action === 'mergeSubscriptionSeenVideos') {
        settings.subscriptionSeenVideos = JSON.stringify(mergeSubscriptionSeenVideos(settings.subscriptionSeenVideos, value))
      }
      if (action.startsWith('updateSyncServer')) {
        const key = action.slice(6)
        settings[key[0].toLowerCase() + key.slice(1)] = value
      }
      // The datastore's merge, see `SearchHistory.mergeSynced`
      if (action === 'applySyncedSearchHistory') {
        assert.equal(value.scope, dataScope)
        local.searchHistory = value.entries.map(entry => ({ _id: entry.query, ...entry }))
      }
      if (action === 'updateChannelPlaybackSpeeds') settings.channelPlaybackSpeeds = typeof value === 'function' ? value(settings.channelPlaybackSpeeds) : value
      if (action === 'updateAutoplayVideos') settings.autoplayVideos = value
      if (action === 'updateBaseTheme') settings.baseTheme = value
      if (action === 'updateChannelsHidden') settings.channelsHidden = typeof value === 'function' ? value(settings.channelsHidden) : value
      if (action === 'replaceSyncServerToken') settings.syncServerToken = value
      if (action === 'initializeSyncServer') return store.exports.actions.initializeSyncServer(context, value)
      if (action === 'syncWithSyncServer') return store.exports.actions.syncWithSyncServer(context, value)
      if (action === 'syncSyncServerInBackground') return store.exports.actions.syncSyncServerInBackground(context, value)
    },
  }
  return { network, connectionEvents, ipBlockRecoveryRunEvents, periodicTasks, settings, requests, commits, notifications, dispatched, context, local, actions: store.exports.actions, Client: helper.exports.SyncServerClient, normalizeSyncServerUrl: helper.exports.normalizeSyncServerUrl }
}

test('unsupported watch-stat initialization preserves another window’s newer sync baseline', async () => {
  const newer = { playlists: { local: { remoteId: 'server-generated', videos: ['uploaded-video'] } }, watchStats: [] }
  let locked = false
  const f = fixture({
    syncServerPrivacyMode: 'legacy',
    syncServerPrivacyKey: '',
    syncServerAutoSync: false,
    syncServerSyncWatchStats: true,
    syncServerSnapshot: JSON.stringify({ playlists: {}, watchStats: [] }),
  }, {
    locks: {
      request: async (name, options, callback = options) => {
        if (name === 'opentubex-sync-server-account') return callback()
        assert.equal(name, 'opentubex-sync-server')
        locked = true
        try { return await callback() } finally { locked = false }
      }
    },
    settingsReader: settings => {
      assert.equal(locked, true, 'read the persisted baseline while holding the shared sync lock')
      return Object.entries({ ...settings, syncServerSnapshot: JSON.stringify(newer) }).map(([_id, value]) => ({ _id, value }))
    },
  })
  await f.actions.initializeSyncServer(f.context)
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot), { playlists: newer.playlists })
})

for (const stage of ['waiting for lock', 'reading snapshot']) {
  test(`unsupported watch-stat initialization preserves a changed account while ${stage}`, async () => {
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const newerSnapshot = JSON.stringify({ playlists: { otherAccount: { remoteId: 'keep' } } })
    let reads = 0
    const f = fixture({
      syncServerPrivacyMode: 'legacy',
      syncServerPrivacyKey: '',
      syncServerAutoSync: false,
      syncServerSyncWatchStats: true,
      syncServerSnapshot: JSON.stringify({ watchStats: [] }),
    }, {
      locks: {
        request: async (name, options, callback = options) => {
          if (name === 'opentubex-sync-server-account') return callback()
          assert.equal(name, 'opentubex-sync-server')
          entered.resolve()
          if (stage === 'waiting for lock') await release.promise
          return callback()
        }
      },
      settingsReader: settings => {
        reads++
        settings.syncServerToken = 'other-account-token'
        settings.syncServerSnapshot = newerSnapshot
        return [{ _id: 'syncServerSnapshot', value: JSON.stringify({ watchStats: [] }) }]
      },
    })
    const initializing = f.actions.initializeSyncServer(f.context)
    if (stage === 'waiting for lock') {
      await entered.promise
      f.settings.syncServerToken = 'other-account-token'
      f.settings.syncServerSnapshot = newerSnapshot
      release.resolve()
    }
    await initializing
    assert.equal(reads, stage === 'waiting for lock' ? 0 : 1)
    assert.equal(f.settings.syncServerSnapshot, newerSnapshot)
    assert.equal(f.dispatched.some(([action]) => action === 'updateSyncServerSnapshot'), false)
  })
}

for (const transition of ['concurrent snapshot', 'disabled', 'new token', 'new privacy key', 'new privacy mode']) {
  test(`legacy history acknowledges partial writes across ${transition}`, async () => {
    const metadata = { added_date: 1, watched_state: 'watching', position_millis: 15_000 }
    const record = id => ({ video: { id, title: id, duration: 120, uploader: { id: 'channel', name: 'Channel' } }, metadata })
    let remote = ['kept', 'first', 'second'].map(record)
    let failed = false
    let snapshots = 0
    const f = fixture({
      syncServerPrivacyMode: 'legacy',
      syncServerPrivacyKey: '',
      syncServerSyncHistory: true,
      syncServerSyncSubscriptions: false,
      syncServerSnapshot: JSON.stringify({ history: ['kept', 'first', 'second'], subscriptions: ['old'] }),
    }, {
      backgroundJob: async (operation, input) => {
        const result = await runBackgroundJob(operation, input)
        if (operation === 'updateHistorySnapshot' && ++snapshots === 1) {
          if (transition === 'concurrent snapshot') {
            f.settings.syncServerSnapshot = JSON.stringify({ history: ['kept', 'first', 'second'], subscriptions: ['new'] })
          } else if (transition === 'disabled') f.settings.syncServerEnabled = false
          else if (transition === 'new token') f.settings.syncServerToken = 'replacement'
          else if (transition === 'new privacy key') f.settings.syncServerPrivacyKey = 'replacement'
          else f.settings.syncServerPrivacyMode = 'enhanced'
        }
        return result
      },
      respond: (url, options) => {
        const path = new URL(url).pathname
        if (path === '/health') return { capabilities: { bulk_sync: 1 } }
        if (path === '/v1/watch_history/') return remote
        if (path === '/v1/watch_history/bulk') {
          remote.push(...JSON.parse(options.body))
          return {}
        }
        if (path.startsWith('/v1/watch_history/') && options.method === 'DELETE') {
          const id = path.split('/').at(-1)
          if (id === 'second' && !failed) {
            failed = true
            return new Response('Second deletion failed', { status: 500 })
          }
          remote = remote.filter(entry => entry.video.id !== id)
          if (id === 'first') {
            f.context.rootState.history.historyCacheSorted.push({ videoId: id, authorId: 'channel', timeWatched: 1, watchProgress: 99, lengthSeconds: 120 })
          }
          return {}
        }
      },
    })
    f.context.rootState.history = {
      historyCacheSorted: [{ videoId: 'kept', authorId: 'channel', timeWatched: 1, watchProgress: 15, lengthSeconds: 120 }],
    }
    await assert.rejects(f.actions.syncWithSyncServer(f.context), /Second deletion failed/)
    const snapshot = JSON.parse(f.settings.syncServerSnapshot)
    if (transition.startsWith('new ')) {
      assert.deepEqual(snapshot.history, ['kept', 'first', 'second'])
      assert.equal(f.dispatched.some(([action]) => action === 'updateSyncServerSnapshot'), false)
      return
    }
    assert.deepEqual(snapshot.history, { kept: null, second: null })
    assert.deepEqual(snapshot.subscriptions, [transition === 'concurrent snapshot' ? 'new' : 'old'])
    f.settings.syncServerEnabled = true
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(f.context.rootState.history.historyCacheSorted.find(entry => entry.videoId === 'first').watchProgress, 99)
    assert.equal(remote.find(entry => entry.video.id === 'first').metadata.position_millis, 99_000)
  })
}

test('a sync whose baseline could not be saved does not record the sync time', async () => {
  const f = fixture({
    syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '', syncServerSyncHistory: true, syncServerSyncSubscriptions: false,
  }, {
    respond: url => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { bulk_sync: 1 } }
      if (path === '/v1/watch_history/') return []
    },
  })
  f.context.rootState.history = { historyCacheSorted: [{ videoId: 'kept', title: 'kept', authorId: 'channel', author: 'Channel', timeWatched: 1, watchProgress: 15, lengthSeconds: 120 }] }
  const dispatch = f.context.dispatch
  f.context.dispatch = async (action, ...args) => {
    if (action !== 'updateSyncServerSnapshot') return dispatch(action, ...args)
    f.dispatched.push([action, args[0]])
    return false
  }
  await f.actions.syncWithSyncServer(f.context).catch(() => {})
  assert.ok(f.dispatched.some(([action]) => action === 'updateSyncServerSnapshot'))
  assert.equal(f.dispatched.some(([action]) => action === 'updateSyncServerLastSyncAt'), false)
})

test('an unchanged history baseline is not saved or broadcast again', async () => {
  const metadata = { added_date: 1, watched_state: 'watching', position_millis: 15_000 }
  const remote = [{ video: { id: 'kept', title: 'kept', duration: 120, uploader: { id: 'channel', name: 'Channel' } }, metadata }]
  const jobs = []
  const f = fixture({
    syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '', syncServerSyncHistory: true, syncServerSyncSubscriptions: false,
  }, {
    backgroundJob: (operation, input) => { jobs.push(operation); return runBackgroundJob(operation, input) },
    respond: url => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { bulk_sync: 1 } }
      if (path === '/v1/watch_history/') return remote
    },
  })
  const record = { videoId: 'kept', title: 'kept', authorId: 'channel', author: 'Channel', timeWatched: 1, watchProgress: 15, lengthSeconds: 120 }
  f.context.rootState.history = { historyCacheSorted: [record] }
  await f.actions.syncWithSyncServer(f.context)
  const saved = f.settings.syncServerSnapshot
  assert.deepEqual(JSON.parse(saved).history, { kept: metadata })
  f.dispatched.length = 0
  jobs.length = 0
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.dispatched.some(([action]) => action === 'updateSyncServerSnapshot'), false)
  assert.equal(jobs.includes('updateHistorySnapshot'), false)
  assert.equal(f.settings.syncServerSnapshot, saved)
  assert.ok(f.dispatched.some(([action]) => action === 'updateSyncServerLastSyncAt'))

  f.context.rootState.history.historyCacheSorted = [{ ...record, timeWatched: 2, watchProgress: 30 }]
  f.dispatched.length = 0
  await f.actions.syncWithSyncServer(f.context)
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).history.kept, { added_date: 2, watched_state: 'watching', position_millis: 30_000 })
})

test('repeated reads of the same sync snapshot parse it once and return independent copies', () => {
  const start = storeSource.indexOf('let parsedSnapshot')
  const parseSource = storeSource.slice(start, storeSource.indexOf('\nasync function clearUnsupportedWatchStats', start))
  let parses = 0
  const parseSnapshot = vm.runInNewContext(`${parseSource}\nparseSnapshot`, {
    JSON: { parse: value => { parses++; return JSON.parse(value) } },
  })
  const value = JSON.stringify({ history: { video: { added_date: 1 } }, watchStats: [] })
  const first = parseSnapshot(value)
  delete first.watchStats
  const second = parseSnapshot(value)
  assert.equal(parses, 1)
  assert.deepEqual(Object.keys(second), ['history', 'watchStats'])
  assert.equal(second.history, first.history)
  assert.deepEqual({ ...parseSnapshot('{"history":{}}') }, { history: {} })
  assert.deepEqual({ ...parseSnapshot('invalid') }, {})
  assert.equal(parses, 3)
})

for (const refreshAction of ['refreshSyncServerEvents', 'refreshSyncServerDevices']) {
  for (const cached of [false, true]) {
    test(`${cached ? 'cached' : 'completed'} library sync does not wait for ${refreshAction}`, async () => {
      const f = liveFixture()
      if (cached) await f.actions.syncWithSyncServer(f.context)
      let releaseRefresh
      const refreshPending = new Promise(resolve => { releaseRefresh = resolve })
      let refreshStarted
      const started = new Promise(resolve => { refreshStarted = resolve })
      const originalDispatch = f.context.dispatch
      f.context.dispatch = (action, ...args) => {
        if (action === refreshAction) {
          refreshStarted()
          return refreshPending
        }
        return originalDispatch(action, ...args)
      }
      let completed = false
      const syncing = f.actions.syncWithSyncServer(f.context, { remoteOnly: cached }).then(() => { completed = true })
      try {
        await started
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(completed, true, 'Account metadata must not hold library sync open')
        assert.equal(f.context.state.syncServerStatus, 'success')
        assert.equal(f.context.state.syncServerProgress, null)
        assert.ok(f.settings.syncServerLastSyncAt > 0)
      } finally {
        releaseRefresh()
        await syncing
      }
    })
  }
}

test('encrypted activity downloads can outlast the ordinary request timeout', async () => {
  const events = Array.from({ length: 81 }, (_, index) => ({ id: String(index), payload: 'encrypted activity' }))
  const f = fixture({}, {
    // Scale deadlines to keep the regression fast: the response takes the
    // equivalent of 90 seconds, longer than the ordinary 60-second timeout.
    timer: (callback, delay) => setTimeout(callback, delay / 1000),
    respond: (_url, options) => new Promise((resolve, reject) => {
      const response = setTimeout(() => resolve(events), 90)
      options.signal.addEventListener('abort', () => {
        clearTimeout(response)
        reject(new DOMException('Aborted', 'AbortError'))
      }, { once: true })
    }),
  })
  const client = new f.Client('https://sync.example', 'saved-token')
  const downloaded = await client.getSyncEvents()
  assert.equal(downloaded.length, events.length)
  assert.equal(f.requests.length, 1)
})

for (const [method, args, path, verb] of [
  ['authenticate', ['login', 'alice', 'password'], '/account/login', 'POST'],
]) {
  test(`${verb} ${path} preserves v1 errors without trying an unversioned alias`, async () => {
    const f = fixture({}, {
      respond: () => new Response('Resource missing', { status: 404 }),
    })
    const client = new f.Client('https://sync.example', 'saved-token')
    await assert.rejects(client[method](...args), error =>
      error.status === 404 && error.message === 'Resource missing')
    assert.deepEqual(f.requests.map(({ url, method }) => [url, method]), [
      [`https://sync.example/v1${path}`, verb],
    ])
  })

  test(`${verb} ${path} stays on v1 after legacy API prefix discovery`, async () => {
    const f = fixture()
    const client = new f.Client('https://sync.example', 'saved-token')
    client.apiPrefix = ''
    await client[method](...args)
    assert.equal(f.requests[0].url, `https://sync.example/v1${path}`)
  })
}

for (const [collection, idKey, setting, capability] of [
  ['seenVideos', 'videoId', 'subscriptionSeenVideos', 'seen_videos'],
  ['seenPosts', 'postId', 'subscriptionSeenPosts', 'seen_posts'],
  ['seenRssItems', 'key', 'rssFeedSeenItems', 'seen_rss_items'],
]) {
  test(`a live check discovers newly supported ${collection} before consuming its revision`, async () => {
    let supported = false
    const f = fixture({
      syncServerSyncSubscriptions: false,
      syncServerSyncHistory: true,
      [setting]: '[]',
    }, {
      encrypted: true,
      respond: async url => {
        if (url.endsWith('/health')) {
          return {
            capabilities: {
              encrypted_sync: 1,
              live_sync: 1,
              seen_videos: 1,
              seen_posts: 1,
              seen_rss_items: 1,
              [capability]: supported ? 1 : 0,
            }
          }
        }
        if (url.endsWith('/encrypted_sync')) {
          return {
            collections: supported ? [{ collection, revision: 1 }] : [], legacy_data: false,
          }
        }
        if (supported && url.endsWith(`/encrypted_sync/${collection}`)) {
          return {
            revision: 1,
            payload: await privacy.encryptSyncDocument([{ [idKey]: 'peer-entry', seenAt: 1000 }],
              f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext(collection)),
          }
        }
      },
    })
    await f.actions.syncWithSyncServer(f.context)
    supported = true
    await f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
    assert.equal(JSON.parse(f.settings[setting])[0]?.[idKey], 'peer-entry')
    assert.equal(f.requests.filter(request => request.url.endsWith('/health')).length, 2)
    await f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
    assert.equal(f.requests.filter(request => request.url.endsWith('/health')).length, 2,
      'positive capabilities remain reusable after the upgrade')
  })

  for (const historyEnabled of [false, true]) {
    for (const supported of [false, true]) {
      test(`${collection} sync requires history enabled=${historyEnabled} and server support=${supported}`, async () => {
        const f = fixture({
          syncServerSyncHistory: historyEnabled,
          [setting]: JSON.stringify([{ [idKey]: 'private-seen-entry', seenAt: 1000 }]),
        }, {
          encrypted: true,
          respond: url => url.endsWith('/health')
            ? { capabilities: { encrypted_sync: 1, live_sync: 1, [capability]: supported ? 1 : 0 } }
            : undefined,
        })
        await f.actions.syncWithSyncServer(f.context)
        assert.equal(f.context.state.syncServerStatus, 'success')
        const seenRequests = f.requests.filter(request => request.url.endsWith(`/encrypted_sync/${collection}`))
        assert.equal(seenRequests.length, historyEnabled && supported ? 2 : 0)
        if (seenRequests.length > 0) {
          const upload = seenRequests.find(request => request.method === 'PUT')
          assert.ok(!upload.body.includes('private-seen-entry'))
          const entries = await privacy.decryptSyncDocument(JSON.parse(upload.body).payload, f.settings.syncServerPrivacyKey, collectionContext(collection))
          assert.equal(entries[0][idKey], 'private-seen-entry')
        }
      })
    }
  }

  test(`${collection} upload conflicts retain marks added by both devices`, async () => {
    const key = Buffer.alloc(32, 1).toString('base64')
    const salt = Buffer.alloc(16, 2).toString('base64')
    const remote = await privacy.encryptSyncDocument([{ [idKey]: 'other-device', seenAt: 2000 }], key, salt, collectionContext(collection))
    let uploads = 0
    const f = fixture({
      syncServerSyncHistory: true,
      [setting]: JSON.stringify([{ [idKey]: 'local-device', seenAt: 1000 }]),
    }, {
      encrypted: true,
      respond(url, options) {
        if (url.endsWith('/health')) return { capabilities: { encrypted_sync: 1, live_sync: 1, [capability]: 1 } }
        if (!url.endsWith(`/encrypted_sync/${collection}`)) return
        if (options.method === 'PUT' && ++uploads === 1) return new Response('{}', { status: 409 })
        if (!options.method && uploads > 0) return { revision: 1, payload: remote }
      },
    })
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(f.context.state.syncServerStatus, 'success')
    const upload = f.requests.filter(request => request.method === 'PUT' && request.url.endsWith(`/${collection}`)).at(-1)
    const entries = await privacy.decryptSyncDocument(JSON.parse(upload.body).payload, key, collectionContext(collection))
    assert.deepEqual(entries.map(entry => entry[idKey]), ['local-device', 'other-device'])
    assert.equal(uploads, 2)
  })
}

test('syncing history leaves the external media positions of older versions on the server', async () => {
  const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncHistory: true }, {
    encrypted: true,
    respond: url => {
      if (url.endsWith('/health')) return { capabilities: { encrypted_sync: 1, live_sync: 1, external_media_positions: 1 } }
      if (url.endsWith('/encrypted_sync')) return { collections: [{ collection: 'externalMediaPositions', revision: 1 }], legacy_data: false }
    },
  })
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.context.state.syncServerStatus, 'success')
  assert.deepEqual(f.requests.filter(request => request.url.endsWith('/encrypted_sync/externalMediaPositions')), [])
})

test('unchanged playlists merge only once, and later edits on either side still sync', async () => {
  let remote = []
  let revision = 0
  let reads = 0
  const context = collectionContext('playlists')
  const playlistChanges = { revision: 0 }
  const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncPlaylists: true }, {
    encrypted: true,
    playlistChanges,
    respond: async (url, options) => {
      if (url.endsWith('/encrypted_sync')) return { collections: revision ? [{ collection: 'playlists', revision }] : [], legacy_data: false }
      if (!url.endsWith('/encrypted_sync/playlists')) return
      if (options.method !== 'PUT') {
        return { revision, payload: revision ? await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, context) : null }
      }
      remote = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, context)
      return { revision: ++revision }
    },
  })
  const video = id => ({ videoId: id, title: id, author: 'Channel', authorId: 'channel', lengthSeconds: 60, timeAdded: 1, playlistItemId: id })
  let videos = [video('first')]
  // Only merges read the saved videos.
  const local = { _id: 'mix', playlistName: 'Mix', description: '', protected: false, get videos() { reads++; return videos }, set videos(value) { videos = value } }
  f.context.rootState.playlists = { playlists: [local] }
  const { dispatch } = f.context
  f.context.dispatch = async (action, value) => {
    if (action !== 'updatePlaylistFromSync') return dispatch(action, value)
    Object.assign(local, value.playlist)
    playlistChanges.revision++
    return true
  }
  const sync = async () => {
    reads = 0
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(f.context.state.syncServerStatus, 'success', f.context.state.syncServerError)
    return reads > 0
  }
  const remoteIds = () => remote.flatMap(entry => entry.videos.map(item => item.id))

  assert.equal(await sync(), true)
  const baseline = JSON.parse(f.settings.syncServerSnapshot).playlists
  assert.deepEqual(baseline.mix.videos, ['first'])
  assert.equal(await sync(), false)
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).playlists, baseline)

  videos = [...videos, video('second')]
  playlistChanges.revision++
  assert.equal(await sync(), true)
  assert.deepEqual(remoteIds(), ['first', 'second'])
  assert.equal(await sync(), false)

  // Another device removes a video.
  remote[0].videos = remote[0].videos.filter(item => item.id !== 'first')
  remote[0].ordered = ['second']
  revision++
  assert.equal(await sync(), true)
  assert.deepEqual(Array.from(videos, item => item.videoId), ['second'])
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).playlists.mix.videos, ['second'])
  // Saving that removal was a change, so the next sync checks once more.
  assert.equal(await sync(), true)
  assert.equal(await sync(), false)
  assert.deepEqual(remoteIds(), ['second'])
})

test('a subscription removed during an upload conflict stays removed, and unsent local ones survive', async () => {
  let uploads = 0
  let uploaded
  const f = fixture({ syncServerSnapshot: JSON.stringify({ subscriptions: ['private-channel'] }) }, {
    encrypted: true,
    respond: async (url, options) => {
      if (url.endsWith('/encrypted_sync')) return { collections: [{ collection: 'subscriptions', revision: 1 }], legacy_data: false }
      if (!url.endsWith('/encrypted_sync/subscriptions')) return
      if (options.method === 'PUT') {
        if (++uploads === 1) return new Response('{}', { status: 409 })
        uploaded = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('subscriptions'))
        return { revision: 3 }
      }
      // Another device removed the downloaded subscription before this upload.
      const channels = [{ id: 'private-channel', name: 'Private subscription' }]
      if (uploads === 0) channels.push({ id: 'remote-channel', name: 'Remote subscription' })
      return {
        revision: uploads === 0 ? 1 : 2,
        payload: await privacy.encryptSyncDocument(channels, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('subscriptions')),
      }
    },
  })
  f.context.rootState.profiles.profileList[0].subscriptions.push({ id: 'local-channel', name: 'Local subscription' })
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.context.state.syncServerStatus, 'success')
  assert.equal(uploads, 2)
  assert.deepEqual(uploaded.map(channel => channel.id), ['private-channel', 'local-channel'])
  assert.deepEqual(Array.from(f.context.rootState.profiles.profileList[0].subscriptions, channel => channel.id), ['private-channel', 'local-channel'])
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).subscriptions, ['private-channel', 'local-channel'])
})

test('a separate profile syncs its library only in its own collections and never into the shared ones', async () => {
  const scope = Buffer.from('separate-1').toString('hex')
  const key = Buffer.alloc(32, 1).toString('base64')
  const salt = Buffer.alloc(16, 2).toString('base64')
  const entry = id => ({ id, name: id, bgColor: '#123456', textColor: '#FFFFFF' })
  const metadata = id => ({ name: id, bgColor: '#123456', textColor: '#FFFFFF', icon: null })
  const newer = { ...entry('newer-1'), bgColor: 'color(display-p3 0 0 1)' }
  const sharedHistory = { 'shared-video': { added_date: 1, watched_state: 'watching', position_millis: 1000 } }
  const uploads = {}
  const f = fixture({
    syncServerSyncHistory: true,
    syncServerSyncProfiles: true,
    syncServerSnapshot: JSON.stringify({
      subscriptions: ['private-channel'],
      history: sharedHistory,
      separateProfiles: { 'separate-1': metadata('separate-1'), 'gone-1': metadata('gone-1') },
    }),
  }, {
    encrypted: true,
    dataScope: 'separate-1',
    respond: async (url, options) => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { encrypted_sync: 1, live_sync: 1, separate_profiles: 2 } }
      if (path === '/v1/encrypted_sync') return { collections: [{ collection: 'separateProfiles', revision: 1 }], legacy_data: false }
      if (path === '/v1/encrypted_sync/separateProfiles' && !options.method) {
        // Another device deleted the profile `gone-1`, and a newer version added
        // one this version can't read.
        return { revision: 1, payload: await privacy.encryptSyncDocument([entry('separate-1'), entry('gone-1'), newer], key, salt, collectionContext('separateProfiles')) }
      }
      if (options.method === 'PUT') {
        const body = JSON.parse(options.body)
        uploads[path.split('/').at(-1)] = { activity: body.activity, data: await privacy.decryptSyncDocument(body.payload, key, collectionContext(path.split('/').at(-1))) }
        return { revision: 2 }
      }
    },
  })
  f.context.rootState.profiles.profileList.push({
    _id: 'separate-1',
    name: 'separate-1',
    bgColor: '#123456',
    textColor: '#FFFFFF',
    separate: true,
    subscriptions: [{ id: 'separate-channel', name: 'Separate subscription' }],
  })
  f.context.rootState.history = {
    historyCacheSorted: [{ videoId: 'separate-video', title: 'Separate video', authorId: 'channel', author: 'Channel', timeWatched: 1, watchProgress: 15, lengthSeconds: 120 }],
  }
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.context.state.syncServerStatus, 'success', f.context.state.syncServerError)

  // The separate profile's data goes only to its collections, without activity older versions would show.
  assert.equal(uploads.subscriptions, undefined)
  assert.equal(uploads.history, undefined)
  assert.deepEqual(uploads[`subscriptions.${scope}`].data.map(channel => channel.id), ['separate-channel'])
  assert.deepEqual(uploads[`history.${scope}`].data.map(item => item.video.id), ['separate-video'])
  assert.equal(uploads[`subscriptions.${scope}`].activity, undefined)
  // Only shared profiles go to `profiles`.
  assert.ok(!JSON.stringify(uploads.profiles?.data ?? []).includes('separate-1'))
  assert.deepEqual(uploads.separateProfiles.data, [newer, entry('separate-1')])
  assert.equal(uploads.separateProfiles.activity, undefined)
  // The deleted profile's data is deleted once no profile lists it, and the
  // data of the one this version can't read stays.
  assert.deepEqual(f.requests.filter(request => request.method === 'DELETE').map(request => new URL(request.url).pathname).sort(),
    ['history', 'playlists', 'subscriptions', 'watchStats', 'playlistBookmarks', 'seenVideos', 'seenPosts'].map(base => `/v1/encrypted_sync/${base}.${Buffer.from('gone-1').toString('hex')}`).sort())

  // Neither profile lost channels, and the shared baselines stay for the next shared sync.
  assert.deepEqual(Array.from(f.context.rootState.profiles.profileList, profile => Array.from(profile.subscriptions, channel => channel.id)),
    [['private-channel'], ['separate-channel']])
  const snapshot = JSON.parse(f.settings.syncServerSnapshot)
  assert.deepEqual(snapshot.subscriptions, ['private-channel'])
  assert.deepEqual(snapshot.history, sharedHistory)
  assert.deepEqual(snapshot.scopes[scope].subscriptions, ['separate-channel'])
  assert.deepEqual(Object.keys(snapshot.scopes[scope].history), ['separate-video'])
  assert.deepEqual(Object.keys(snapshot.separateProfiles), ['separate-1'])
})

for (const failure of ['deletion', 'later upload']) {
  test(`a removed separate profile's data is deleted by the next sync after a failed ${failure}`, async () => {
    const key = Buffer.alloc(32, 1).toString('base64')
    const salt = Buffer.alloc(16, 2).toString('base64')
    const entry = id => ({ id, name: id, bgColor: '#123456', textColor: '#FFFFFF' })
    const metadata = id => ({ name: id, bgColor: '#123456', textColor: '#FFFFFF', icon: null })
    // This device deleted `gone-1`, which the server still lists.
    let listed = { revision: 1, payload: await privacy.encryptSyncDocument([entry('kept-1'), entry('gone-1')], key, salt, collectionContext('separateProfiles')) }
    let failing = true
    const respond = async (url, options) => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { encrypted_sync: 1, live_sync: 1, separate_profiles: 2 } }
      if (path === '/v1/encrypted_sync') return { collections: [{ collection: 'separateProfiles', revision: listed.revision }], legacy_data: false }
      if (path !== '/v1/encrypted_sync/separateProfiles') {
        // Settings upload after the profiles.
        if (failing && (failure === 'deletion' ? options.method === 'DELETE' : options.method === 'PUT' && path.endsWith('/settings'))) return new Response('{}', { status: 503 })
        return
      }
      if (options.method !== 'PUT') return listed
      listed = { revision: listed.revision + 1, payload: JSON.parse(options.body).payload }
      return { revision: listed.revision }
    }
    const settings = {
      syncServerSyncProfiles: true,
      syncServerSyncSettings: failure === 'later upload',
      syncServerSnapshot: JSON.stringify({ separateProfiles: { 'kept-1': metadata('kept-1'), 'gone-1': metadata('gone-1') } }),
    }
    const f = fixture(settings, { encrypted: true, respond })
    f.context.rootState.profiles.profileList.push({ _id: 'kept-1', name: 'kept-1', bgColor: '#123456', textColor: '#FFFFFF', separate: true, subscriptions: [] })
    const deletes = () => f.requests.filter(request => request.method === 'DELETE').map(request => new URL(request.url).pathname)

    await assert.rejects(f.actions.syncWithSyncServer(f.context))
    // The upload no longer lists the profile, but the baseline keeps it until its data is gone.
    assert.deepEqual((await privacy.decryptSyncDocument(listed.payload, key, collectionContext('separateProfiles'))).map(profile => profile.id), ['kept-1'])
    assert.deepEqual(Object.keys(JSON.parse(f.settings.syncServerSnapshot).separateProfiles).sort(), ['gone-1', 'kept-1'])

    failing = false
    const failed = deletes().length
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(f.context.state.syncServerStatus, 'success', f.context.state.syncServerError)
    assert.deepEqual(deletes().slice(failed).sort(),
      ['history', 'playlists', 'subscriptions', 'watchStats', 'playlistBookmarks', 'seenVideos', 'seenPosts'].map(base => `/v1/encrypted_sync/${base}.${Buffer.from('gone-1').toString('hex')}`).sort())
    assert.deepEqual(Object.keys(JSON.parse(f.settings.syncServerSnapshot).separateProfiles), ['kept-1'])
  })
}

test('a sync that leaves out a list keeps the deletions made in it for a sync that merges it', async () => {
  const deletions = createSyncDeletionDecisions()
  deletions.confirm('subscriptions', ['removed-channel'])
  deletions.confirm('playlistBookmarks', ['removed-playlist'])
  const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncPlaylists: true }, { encrypted: true, deletions })
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.context.state.syncServerStatus, 'success', f.context.state.syncServerError)
  assert.deepEqual(Object.keys(deletions.snapshot()), ['subscriptions'])

  // An older server without history or profile groups merges neither.
  const legacyDeletions = createSyncDeletionDecisions()
  legacyDeletions.confirm('history', ['removed-video'])
  legacyDeletions.confirm('profiles', ['removed-profile'])
  const legacy = fixture({ syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '', syncServerPrivacySalt: '', syncServerSyncHistory: true, syncServerSyncProfiles: true }, {
    deletions: legacyDeletions,
    respond: url => /\/(watch_history|subscriptions\/groups)\//.test(new URL(url).pathname)
      ? new Response('Resource missing', { status: 404 })
      : undefined,
  })
  await legacy.actions.syncWithSyncServer(legacy.context)
  assert.equal(legacy.context.state.syncServerStatus, 'success', legacy.context.state.syncServerError)
  assert.deepEqual(Object.keys(legacyDeletions.snapshot()).sort(), ['history', 'profiles'])
})

test('a separate profile does not sync its library without server support', async () => {
  const key = Buffer.alloc(32, 1).toString('base64')
  const f = fixture({ syncServerSyncHistory: true, syncServerSyncSettings: true }, {
    encrypted: true,
    dataScope: 'separate-1',
    respond: url => url.endsWith('/health')
      ? { capabilities: { encrypted_sync: 1, live_sync: 1, seen_videos: 1, seen_rss_items: 1, separate_profiles: 1 } }
      : undefined,
  })
  f.context.rootState.profiles.profileList.push({
    _id: 'separate-1',
    name: 'separate-1',
    separate: true,
    subscriptions: [{ id: 'separate-channel', name: 'Separate subscription', hideShorts: true }],
  })
  f.context.rootState.history = { historyCacheSorted: [{ videoId: 'separate-video', authorId: 'channel', timeWatched: 1, watchProgress: 15, lengthSeconds: 120 }] }
  f.context.rootState.profiles.profileList[0].subscriptions[0].feedTypes = ['videos']
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.context.state.syncServerStatus, 'success', f.context.state.syncServerError)
  assert.deepEqual(f.requests.filter(request => /\/encrypted_sync\/(history|subscriptions|playlists|watchStats|seenVideos)/.test(request.url)), [])
  // The separate profile's channel settings stay here, while the shared settings and RSS seen marks sync.
  const settingsUpload = f.requests.find(request => request.method === 'PUT' && request.url.endsWith('/encrypted_sync/settings'))
  const keys = (await privacy.decryptSyncDocument(JSON.parse(settingsUpload.body).payload, key, collectionContext('settings'))).map(entry => entry.key)
  assert.ok(keys.includes('subscriptionChannelSettings'))
  assert.ok(!keys.some(key => key.startsWith('subscriptionChannelSettings.')))
  assert.ok(f.requests.some(request => request.method === 'PUT' && request.url.endsWith('/encrypted_sync/seenRssItems')))
})

for (const overrides of [
  {},
  { syncServerPrivacyKey: '' },
  { syncServerPrivacyMode: 'legacy' },
]) {
  test(`startup refuses a capability downgrade with ${JSON.stringify(overrides)}`, async () => {
    const f = fixture(overrides)
    const saved = { ...f.settings }
    await f.actions.initializeSyncServer(f.context)
    assert.deepEqual(f.settings, saved)
    assert.equal(f.requests.length, 1)
    assert.ok(f.context.state.syncServerError.includes('encrypted sync'))
  })
}

test('legacy clients still upload subscriptions to legacy servers', async () => {
  const f = fixture({ syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '' })
  await f.actions.initializeSyncServer(f.context)
  assert.equal(f.settings.syncServerPrivacyMode, 'legacy')
  assert.ok(f.requests.some(request => request.method === 'PUT' && request.url.endsWith('/subscriptions/') && request.body.includes('Private subscription')))
})

test('encrypted accounts still sync when the server supports encryption', async () => {
  const f = fixture({}, { encrypted: true })
  await f.actions.initializeSyncServer(f.context)
  assert.equal(f.settings.syncServerPrivacyMode, 'enhanced')
  const uploads = f.requests.filter(request => request.method === 'PUT')
  assert.equal(uploads.length, 1)
  assert.ok(uploads[0].url.endsWith('/encrypted_sync/subscriptions'))
  const document = await privacy.decryptSyncDocument(
    JSON.parse(uploads[0].body).payload,
    f.settings.syncServerPrivacyKey, collectionContext('subscriptions')
  )
  assert.equal(document[0].name, 'Private subscription')
})

test('encrypted servers without live sync stop before authentication or data transfer', async () => {
  const f = fixture({}, {
    encrypted: true,
    respond: url => url.endsWith('/health') ? { capabilities: { encrypted_sync: 1 } } : undefined,
  })
  await f.actions.initializeSyncServer(f.context)
  assert.equal(f.context.state.syncServerError, errors.SYNC_SERVER_UPDATE_REQUIRED_MESSAGE)
  await assert.rejects(f.actions.syncWithSyncServer(f.context), errors.SyncServerUnsupportedError)
  await assert.rejects(f.actions.authenticateSyncServer(f.context, credentials), errors.SyncServerUnsupportedError)
  assert.ok(f.requests.every(request => request.url.endsWith('/health')))
  assert.equal(f.settings.syncServerPrivacyMode, 'enhanced')
  assert.ok(f.settings.syncServerPrivacyKey)
})

test('saved legacy accounts cannot bypass the encrypted live requirement with manual sync', async () => {
  const f = fixture({ syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '' }, {
    respond: url => url.endsWith('/health') ? { capabilities: { encrypted_sync: 1 } } : undefined,
  })
  await assert.rejects(f.actions.syncWithSyncServer(f.context), errors.SyncServerUnsupportedError)
  assert.ok(f.requests.every(request => request.url.endsWith('/health')))
})

test('manual sync uses encryption when a saved key survives an earlier downgrade', async () => {
  const f = fixture({ syncServerPrivacyMode: 'legacy' }, { encrypted: true })
  await f.actions.syncWithSyncServer(f.context)
  const uploads = f.requests.filter(request => request.method === 'PUT')
  assert.equal(uploads.length, 1)
  assert.ok(uploads[0].url.endsWith('/encrypted_sync/subscriptions'))
  assert.ok(!uploads[0].body.includes('Private subscription'))
})

const credentials = {
  mode: 'login',
  serverUrl: 'https://sync.example',
  username: 'alice',
  password: 'account-password',
  deviceId: 'device',
  deviceName: 'Laptop',
  deviceSystemInfo: { platform: 'linux' },
}

test('reauthentication cannot downgrade the same encrypted account', async () => {
  const f = fixture()
  const saved = { ...f.settings }
  await assert.rejects(f.actions.authenticateSyncServer(f.context, credentials), /encrypted sync/)
  assert.deepEqual(f.settings, saved)
  assert.ok(!f.requests.some(request => request.url.endsWith('/account/login')))
})

// What expiry leaves behind: the account's baseline, its privacy key, and which account it was.
const expiredSession = {
  syncServerToken: '',
  syncServerExpiredSession: JSON.stringify(['https://sync.example', 'alice']),
  syncServerSnapshot: JSON.stringify({ subscriptions: ['private-channel'] }),
}

for (const remoteData of ['saved key', 'other key', 'other salt']) {
  test(`signing in again after the server ended the session ${remoteData === 'saved key' ? 'reuses the saved privacy key' : `asks for the passphrase when the data has another ${remoteData.slice(6)}`}`, async () => {
    const f = fixture(expiredSession, {
      encrypted: true,
      respond: async (url, options) => {
        const path = new URL(url).pathname
        if (path === '/v1/encrypted_sync') return { collections: [{ collection: 'subscriptions', revision: 1 }], legacy_data: false }
        if (path !== '/v1/encrypted_sync/subscriptions' || options.method === 'PUT') return
        const key = remoteData === 'other key' ? Buffer.alloc(32, 3).toString('base64') : f.settings.syncServerPrivacyKey
        const salt = remoteData === 'other salt' ? Buffer.alloc(16, 4).toString('base64') : f.settings.syncServerPrivacySalt
        return {
          revision: 1,
          payload: await privacy.encryptSyncDocument([{ id: 'private-channel', name: 'Private subscription' }], key, salt, collectionContext('subscriptions')),
        }
      },
    })
    const saved = { key: f.settings.syncServerPrivacyKey, salt: f.settings.syncServerPrivacySalt }
    const signIn = f.actions.authenticateSyncServer(f.context, credentials)
    if (remoteData === 'saved key') {
      await signIn
      assert.equal(f.settings.syncServerToken, 'new-token')
      assert.equal(f.settings.syncServerExpiredSession, '')
      assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).subscriptions, ['private-channel'])
    } else {
      await assert.rejects(signIn, { message: errors.SYNC_SAVED_PRIVACY_KEY_REJECTED_MESSAGE })
      assert.equal(f.settings.syncServerToken, '')
    }
    assert.deepEqual({ key: f.settings.syncServerPrivacyKey, salt: f.settings.syncServerPrivacySalt }, saved)
  })
}

test('a saved privacy key does not sign in to an account without data to check it against', async () => {
  const f = fixture(expiredSession, { encrypted: true })
  await assert.rejects(f.actions.authenticateSyncServer(f.context, credentials), { message: errors.SYNC_SAVED_PRIVACY_KEY_REJECTED_MESSAGE })
  assert.equal(f.settings.syncServerToken, '')
})

test('registering under an expired account’s username starts with a fresh baseline', async () => {
  // A deleted account looks expired, and the server may let its username be registered again.
  const f = fixture(expiredSession, { encrypted: true })
  await f.actions.authenticateSyncServer(f.context, { ...credentials, mode: 'register', privacyPassphrase: 'alice-new-privacy-passphrase' })
  assert.equal(f.settings.syncServerToken, 'new-token')
  // Against the old baseline, the empty new account would delete the local subscription.
  assert.deepEqual(Array.from(f.context.rootState.profiles.profileList[0].subscriptions, channel => channel.id), ['private-channel'])
  assert.ok(f.dispatched.some(([action, value]) => action === 'updateSyncServerSnapshot' && value === '{}'))
})

for (const replacementData of [true, false]) {
  test(`logging in to another account under an expired account’s username ${replacementData ? 'with data' : 'without data'} starts with a fresh baseline`, async () => {
    // The account was deleted, and someone registered its username again with their own passphrase.
    const passphrase = 'replacement-privacy-passphrase'
    const replacement = await privacy.preparePrivacyKey(null, passphrase)
    const f = fixture(expiredSession, {
      encrypted: true,
      respond: async (url, options) => {
        const path = new URL(url).pathname
        if (!replacementData) return
        if (path === '/v1/encrypted_sync') return { collections: [{ collection: 'subscriptions', revision: 1 }], legacy_data: false }
        if (path !== '/v1/encrypted_sync/subscriptions' || options.method === 'PUT') return
        return { revision: 1, payload: await privacy.encryptSyncDocument([], replacement.key, replacement.salt, collectionContext('subscriptions')) }
      },
    })
    await f.actions.authenticateSyncServer(f.context, { ...credentials, privacyPassphrase: passphrase })
    assert.equal(f.settings.syncServerToken, 'new-token')
    // Against the old baseline, the empty account would delete the local subscription.
    assert.deepEqual(Array.from(f.context.rootState.profiles.profileList[0].subscriptions, channel => channel.id), ['private-channel'])
    assert.ok(f.dispatched.some(([action, value]) => action === 'updateSyncServerSnapshot' && value === '{}'))
  })
}

test('logging in to an expired plaintext account starts with a fresh baseline', async () => {
  // Without a key, nothing shows that the username still names the same account.
  const f = fixture({ ...expiredSession, syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '', syncServerPrivacySalt: '' })
  await f.actions.authenticateSyncServer(f.context, credentials)
  assert.equal(f.settings.syncServerToken, 'new-token')
  assert.ok(f.dispatched.some(([action, value]) => action === 'updateSyncServerSnapshot' && value === '{}'))
})

test('an interrupted sign-in to another account leaves neither its baseline nor a resumable session', async () => {
  const f = fixture(expiredSession, { encrypted: true })
  const dispatch = f.context.dispatch
  f.context.dispatch = async (action, value) => {
    const result = await dispatch(action, value)
    // Turning sync off cancels the sign-in once the new username is saved.
    if (action === 'updateSyncServerUsername') f.settings.syncServerEnabled = false
    return result
  }
  await assert.rejects(f.actions.authenticateSyncServer(f.context, {
    ...credentials, username: 'bob', privacyPassphrase: 'bob-privacy-passphrase',
  }))
  assert.equal(f.settings.syncServerUsername, 'bob')
  assert.equal(f.settings.syncServerToken, '')
  assert.equal(f.settings.syncServerSnapshot, '{}')
  assert.equal(f.settings.syncServerExpiredSession, '')
})

test('signing in to another account stops when the previous baseline cannot be cleared', async () => {
  const f = fixture(expiredSession, { encrypted: true })
  const dispatch = f.context.dispatch
  f.context.dispatch = async (action, value) => action === 'updateSyncServerSnapshot' ? false : dispatch(action, value)
  await assert.rejects(f.actions.authenticateSyncServer(f.context, {
    ...credentials, username: 'bob', privacyPassphrase: 'bob-privacy-passphrase',
  }), { message: errors.SYNC_SIGN_IN_SAVE_FAILED_MESSAGE })
  assert.equal(f.settings.syncServerUsername, 'alice')
  assert.equal(f.settings.syncServerToken, '')
  // The expired account can still be signed in to again without the passphrase.
  assert.equal(f.settings.syncServerExpiredSession, expiredSession.syncServerExpiredSession)
})

test('a supplied privacy passphrase cannot silently select plaintext login', async () => {
  const f = fixture({ syncServerPrivacyMode: 'unknown', syncServerPrivacyKey: '' })
  await assert.rejects(f.actions.authenticateSyncServer(f.context, {
    ...credentials, privacyPassphrase: 'privacy-passphrase',
  }), /encrypted sync/)
  assert.ok(!f.requests.some(request => request.url.endsWith('/account/login')))
})

test('a recovery phrase that matches the password in another case is rejected before registering', async () => {
  const phrase = recoveryPhrase.generateRecoveryPhrase()
  for (const [password, privacyPassphrase] of [[phrase, phrase.toUpperCase()], [phrase.toUpperCase(), phrase]]) {
    const f = fixture({}, { encrypted: true })
    await assert.rejects(f.actions.authenticateSyncServer(f.context, {
      ...credentials,
      mode: 'register',
      username: 'carol',
      password,
      privacyPassphrase,
    }), /different from the account password/)
    assert.ok(!f.requests.some(request => request.url.endsWith('/account/register')))
  }
})

test('connecting a different legacy account does not inherit the previous account encryption requirement', async () => {
  const f = fixture()
  await f.actions.authenticateSyncServer(f.context, { ...credentials, username: 'bob' })
  assert.equal(f.settings.syncServerPrivacyMode, 'legacy')
  assert.equal(f.settings.syncServerPrivacyKey, '')
  assert.equal(f.settings.syncServerUsername, 'bob')
  assert.ok(f.requests.some(request => request.url.endsWith('/account/login')))
})

for (const source of ['plaintext', 'single document', 'collection']) {
  test(`migrates ${source} playback speeds into settings without recreating the deleted collection`, async () => {
    const collections = new Map()
    const speeds = [{ channel_id: 'legacy-channel', playback_speed: 1.5 }]
    // Retain the legacy migration flag on subsequent runs, as an older server
    // does when playbackSpeeds is missing or plaintext data remains.
    const f = fixture({
      syncServerSyncSettings: true,
      channelPlaybackSpeeds: JSON.stringify({ 'local-channel': 2 }),
    }, {
      encrypted: true,
      respond: (url, options) => {
        const path = new URL(url).pathname
        if (path === '/v1/encrypted_sync') {
          return {
            collections: [...collections].map(([collection, entry]) => ({ collection, revision: entry.revision })),
            legacy_data: source === 'plaintext',
            legacy_encrypted_data: source === 'single document',
          }
        }
        if (path === '/v1/encrypted_sync/legacy') return { revision: 1, payload: legacyPayload }
        if (path.startsWith('/v1/encrypted_sync/')) {
          const collection = path.split('/').at(-1)
          if (options.method === 'PUT') {
            const entry = JSON.parse(options.body)
            assert.equal(entry.revision, collections.get(collection)?.revision ?? 0)
            collections.set(collection, { revision: entry.revision + 1, payload: entry.payload })
          }
          return collections.get(collection) ?? { revision: 0, payload: null }
        }
        if (path === '/v1/channel_playback_speeds/') return speeds
        if (path.startsWith('/v1/')) return []
      },
    })
    const legacyPayload = await encryptLegacyDocument({
      ...privacy.createEmptySyncDocument(), version: 1, playbackSpeeds: speeds,
    }, { key: f.settings.syncServerPrivacyKey, salt: f.settings.syncServerPrivacySalt })
    if (source === 'collection') {
      collections.set('playbackSpeeds', {
        revision: 1,
        payload: await privacy.encryptSyncDocument(speeds, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('playbackSpeeds')),
      })
    }

    const expected = { 'legacy-channel': 1.5, 'local-channel': 2 }
    for (let run = 0; run < 2; run++) {
      await f.actions.syncWithSyncServer(f.context)
      const manifests = f.requests.filter(request => new URL(request.url).pathname === '/v1/encrypted_sync')
      assert.equal(new URL(manifests.at(-1).url).searchParams.get('playback_speeds_in_settings'), run === 1 ? 'true' : null)
      assert.equal(f.context.state.syncServerError, '')
      assert.equal(f.requests.some(request => request.method === 'PUT' &&
        request.url.endsWith('/encrypted_sync/playbackSpeeds')), false)
      const settings = await privacy.decryptSyncDocument(
        collections.get('settings').payload, f.settings.syncServerPrivacyKey, collectionContext('settings')
      )
      assert.deepEqual(JSON.parse(settings.find(entry => entry.key === 'channelPlaybackSpeeds').value), expected)
      assert.deepEqual(JSON.parse(f.settings.channelPlaybackSpeeds), expected)
      if (run === 0) collections.delete('playbackSpeeds')
    }
    assert.equal(collections.has('playbackSpeeds'), false)
    assert.equal(f.requests.some(request => request.method === 'GET' &&
      request.url.endsWith('/encrypted_sync/playbackSpeeds')), source === 'collection')
  })
}

for (const overrides of [
  { syncServerSyncSettings: false },
  { syncServerSyncSettings: true, syncServerSettingsExcluded: ['channelPlaybackSpeeds'] },
]) {
  test(`does not acknowledge playback-speed migration with disabled sync: ${JSON.stringify(overrides)}`, async () => {
    const f = fixture({
      ...overrides,
      channelPlaybackSpeeds: '{}',
      syncServerSnapshot: JSON.stringify({ settings: { channelPlaybackSpeeds: { value: '{}', updatedAt: 1 } } }),
    }, { encrypted: true })
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(f.context.state.syncServerError, '')
    assert.ok(f.requests.some(request => request.url.endsWith('/v1/encrypted_sync')))
    assert.equal(f.requests.some(request => request.url.includes('playback_speeds_in_settings')), false)
  })
}

// The server lost all three subscriptions this device synced before.
const LOST_CHANNELS = [
  { id: 'private-channel', name: 'Private subscription' },
  { id: 'second-channel', name: 'Second subscription' },
  { id: 'third-channel', name: 'Third subscription' },
]

function serverLostFixture (overrides = {}, options) {
  const f = fixture({
    syncServerPrivacyMode: 'legacy',
    syncServerPrivacyKey: '',
    syncServerSnapshot: JSON.stringify({ subscriptions: LOST_CHANNELS.map(channel => channel.id) }),
    ...overrides,
  }, options)
  f.context.rootState.profiles.profileList[0].subscriptions = structuredClone(LOST_CHANNELS)
  return f
}

test('blocked background sync notifies the user and links to sync settings', async () => {
  const f = serverLostFixture()

  await assert.rejects(f.actions.syncWithSyncServer(f.context), errors.SyncServerDataLossError)

  assert.equal(f.settings.syncServerAutoSync, false)
  assert.equal(f.notifications.length, 1)
  const notification = f.notifications[0]
  assert.equal(notification.message, 'Settings.Sync Settings.Destructive Sync Blocked')
  assert.equal(notification.broadcast, true)
  assert.equal(notification.buttonAction, 'open-sync-settings')
  assert.equal(f.requests.some(({ method }) => method === 'DELETE'), false)
})

for (const choice of ['keep', 'delete']) {
  test(`reviewing blocked deletions with ${choice} applies the choice once and resumes automatic sync`, async () => {
    const f = serverLostFixture()
    await assert.rejects(f.actions.syncWithSyncServer(f.context), errors.SyncServerDataLossError)
    // Sync settings reviews the deletions of a background sync when it opens.
    assert.deepEqual(structuredClone(f.context.state.syncServerPendingDeletion), {
      collection: 'subscriptions',
      scope: null,
      scopeName: null,
      deleted: 3,
      previous: 3,
      items: LOST_CHANNELS,
    })

    await f.actions.resolveSyncServerDeletion(f.context, choice)
    assert.equal(f.context.state.syncServerPendingDeletion, null)
    assert.equal(f.settings.syncServerAutoSync, true)
    const subscriptions = Array.from(f.context.rootState.profiles.profileList[0].subscriptions, channel => channel.id)
    const lostIds = LOST_CHANNELS.map(channel => channel.id)
    assert.deepEqual(subscriptions, choice === 'keep' ? lostIds : [])
    assert.equal(f.requests.some(({ method, url }) => method === 'PUT' && url.includes('/subscriptions/')), choice === 'keep')
    assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).subscriptions, choice === 'keep' ? lostIds : [])

    // The choice covered only that sync. The mock server lost the channel
    // again, which needs a new review.
    if (choice === 'keep') {
      await assert.rejects(f.actions.syncWithSyncServer(f.context), errors.SyncServerDataLossError)
    } else {
      await f.actions.syncWithSyncServer(f.context)
    }
  })
}

test('startup checks a paused sync again and shows its review only in the new window', async () => {
  const f = serverLostFixture({ syncServerAutoSync: false, syncServerResumeAutoSync: true })
  await f.actions.initializeSyncServer(f.context)
  assert.equal(f.context.state.syncServerPendingDeletion?.deleted, LOST_CHANNELS.length)
  assert.deepEqual(f.notifications.map(({ message, broadcast }) => [message, broadcast]), [
    ['Settings.Sync Settings.Destructive Sync Blocked', undefined],
  ])
  assert.equal(f.settings.syncServerAutoSync, false)
  assert.equal(f.settings.syncServerResumeAutoSync, true)
})

test('other devices apply shared deletions without asking, while a server that lost data still asks', async () => {
  const ids = LOST_CHANNELS.map(channel => channel.id)
  const settings = { syncServerSnapshot: JSON.stringify({ subscriptions: ids }) }
  const collections = new Map()
  const puts = []
  const key = Buffer.alloc(32, 1).toString('base64')
  const salt = Buffer.alloc(16, 2).toString('base64')
  collections.set('subscriptions', { revision: 1, payload: await privacy.encryptSyncDocument(LOST_CHANNELS, key, salt, collectionContext('subscriptions')) })
  const respond = async (url, options) => {
    const path = new URL(url).pathname
    if (path === '/health') return { capabilities: { encrypted_sync: 1, live_sync: 1, sync_deletions: 1 } }
    if (path === '/v1/encrypted_sync') {
      return {
        collections: Array.from(collections, ([collection, { revision }]) => ({ collection, revision })),
        legacy_data: false,
      }
    }
    const collection = path.match(/^\/v1\/encrypted_sync\/(subscriptions|syncDeletions)$/)?.[1]
    if (!collection) return
    const saved = collections.get(collection) ?? { revision: 0, payload: null }
    if (options.method !== 'PUT') return saved
    const body = JSON.parse(options.body)
    if (body.revision !== saved.revision) return new Response('{}', { status: 409 })
    puts.push(collection)
    collections.set(collection, { revision: saved.revision + 1, payload: body.payload })
    return { revision: saved.revision + 1 }
  }

  // The user unsubscribed from all channels on one device.
  const deletions = createSyncDeletionDecisions()
  deletions.confirm('subscriptions', ids)
  const deleting = fixture(settings, { encrypted: true, respond, deletions })
  deleting.context.rootState.profiles.profileList[0].subscriptions = []
  await deleting.actions.syncWithSyncServer(deleting.context)
  assert.equal(deleting.context.state.syncServerStatus, 'success')
  // Shared before the deletion, so no device sees one without the other.
  assert.deepEqual(puts, ['syncDeletions', 'subscriptions'])

  const other = fixture(settings, { encrypted: true, respond })
  other.context.rootState.profiles.profileList[0].subscriptions = structuredClone(LOST_CHANNELS)
  await other.actions.syncWithSyncServer(other.context)
  assert.equal(other.context.state.syncServerPendingDeletion, null)
  assert.equal(other.context.rootState.profiles.profileList[0].subscriptions.length, 0)
  assert.equal(other.settings.syncServerAutoSync, true)

  // Without the marks, the same deletions look like a server that lost data.
  collections.delete('syncDeletions')
  const unaware = fixture(settings, { encrypted: true, respond })
  unaware.context.rootState.profiles.profileList[0].subscriptions = structuredClone(LOST_CHANNELS)
  await assert.rejects(unaware.actions.syncWithSyncServer(unaware.context), errors.SyncServerDataLossError)
})

test('a failed transfer of the shared deletions does not stop the sync, and a later sync shares them', async () => {
  const ids = LOST_CHANNELS.map(channel => channel.id)
  const settings = { syncServerSnapshot: JSON.stringify({ subscriptions: ids }) }
  const key = Buffer.alloc(32, 1).toString('base64')
  const salt = Buffer.alloc(16, 2).toString('base64')
  const collections = new Map([
    ['subscriptions', { revision: 1, payload: await privacy.encryptSyncDocument(LOST_CHANNELS, key, salt, collectionContext('subscriptions')) }],
  ])
  let marksAvailable = false
  const respond = async (url, options) => {
    const path = new URL(url).pathname
    if (path === '/health') return { capabilities: { encrypted_sync: 1, live_sync: 1, sync_deletions: 1 } }
    if (path === '/v1/encrypted_sync') {
      return {
        collections: Array.from(collections, ([collection, { revision }]) => ({ collection, revision })),
        legacy_data: false,
      }
    }
    const collection = path.match(/^\/v1\/encrypted_sync\/(subscriptions|syncDeletions)$/)?.[1]
    if (!collection) return
    if (collection === 'syncDeletions' && !marksAvailable) return new Response('{}', { status: 500 })
    const saved = collections.get(collection) ?? { revision: 0, payload: null }
    if (options.method !== 'PUT') return saved
    collections.set(collection, { revision: saved.revision + 1, payload: JSON.parse(options.body).payload })
    return { revision: saved.revision + 1 }
  }

  const deletions = createSyncDeletionDecisions()
  const unsentMarks = createUnsentSyncDeletionMarks()
  deletions.confirm('subscriptions', ids)
  const deleting = fixture(settings, { encrypted: true, respond, deletions, unsentMarks })
  deleting.context.rootState.profiles.profileList[0].subscriptions = []
  await deleting.actions.syncWithSyncServer(deleting.context)
  assert.equal(deleting.context.state.syncServerStatus, 'success')
  assert.equal(collections.get('subscriptions').revision, 2)
  assert.equal(collections.has('syncDeletions'), false)
  assert.equal(deleting.context.state.syncServerDeletionMarksPending, true)

  // The server recovers before the next sync of the deleting device. A check
  // for remote changes, which live sync runs, shares them too.
  marksAvailable = true
  await deleting.actions.syncWithSyncServer(deleting.context, { automatic: true, remoteOnly: true })
  assert.equal(collections.has('syncDeletions'), true)
  assert.equal(deleting.context.state.syncServerDeletionMarksPending, false)

  // A device that still had the channels did not see the deletions as data loss.
  collections.set('subscriptions', { revision: 3, payload: await privacy.encryptSyncDocument([], key, salt, collectionContext('subscriptions')) })
  const other = fixture(settings, { encrypted: true, respond })
  other.context.rootState.profiles.profileList[0].subscriptions = structuredClone(LOST_CHANNELS)
  await other.actions.syncWithSyncServer(other.context)
  assert.equal(other.context.state.syncServerPendingDeletion, null)
  assert.equal(other.context.rootState.profiles.profileList[0].subscriptions.length, 0)
})

test('dismissing the deletion review keeps sync paused', async () => {
  const f = serverLostFixture()
  await assert.rejects(f.actions.syncWithSyncServer(f.context), errors.SyncServerDataLossError)
  await f.actions.dismissSyncServerDeletion(f.context)
  assert.equal(f.context.state.syncServerPendingDeletion, null)
  assert.equal(f.settings.syncServerAutoSync, false)
  assert.equal(await f.actions.resolveSyncServerDeletion(f.context, 'delete'), null)
  assert.equal(f.context.rootState.profiles.profileList[0].subscriptions.length, LOST_CHANNELS.length)
})

for (const previouslyEnabled of [true, false]) {
  test(`successful confirmation restores automatic sync only when previously enabled: ${previouslyEnabled}`, async () => {
    const f = serverLostFixture({ syncServerAutoSync: previouslyEnabled })
    // Cancel and retry must not overwrite the remembered preference with false.
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(f.actions.syncWithSyncServer(f.context), errors.SyncServerDataLossError)
      assert.equal(f.settings.syncServerAutoSync, false)
    }
    await f.actions.syncWithSyncServer(f.context, { allowDataLoss: true })
    assert.equal(f.settings.syncServerAutoSync, previouslyEnabled)
    assert.equal(f.settings.syncServerResumeAutoSync, false)
  })
}

test('remembers paused automatic sync across restart and resumes only after success', async () => {
  const f = serverLostFixture()
  await assert.rejects(f.actions.syncWithSyncServer(f.context), errors.SyncServerDataLossError)
  let fail = true
  const restarted = fixture(structuredClone(f.settings), {
    respond: () => fail ? new Response('Offline', { status: 503 }) : undefined,
  })
  await assert.rejects(restarted.actions.syncWithSyncServer(restarted.context, { allowDataLoss: true }))
  assert.equal(restarted.settings.syncServerAutoSync, false)
  fail = false
  await restarted.actions.syncWithSyncServer(restarted.context, { allowDataLoss: true })
  assert.equal(restarted.settings.syncServerAutoSync, true)
  assert.equal(restarted.settings.syncServerResumeAutoSync, false)
})

test('an explicit automatic-sync choice clears a pending resume', async () => {
  const f = fixture({
    syncServerPrivacyMode: 'legacy',
    syncServerPrivacyKey: '',
    syncServerAutoSync: false,
    syncServerResumeAutoSync: true,
  })
  await f.actions.setSyncServerAutoSync(f.context, false)
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.settings.syncServerAutoSync, false)
  assert.equal(f.settings.syncServerResumeAutoSync, false)
})

test('disabling sync clears recovery before a later manual sync succeeds', async () => {
  const f = serverLostFixture()
  await assert.rejects(f.actions.syncWithSyncServer(f.context), errors.SyncServerDataLossError)
  assert.equal(f.settings.syncServerResumeAutoSync, true)
  await f.actions.setSyncServerEnabled(f.context, false)
  assert.equal(f.settings.syncServerEnabled, false)
  assert.equal(f.settings.syncServerResumeAutoSync, false)
  await f.actions.setSyncServerEnabled(f.context, true)
  await f.actions.syncWithSyncServer(f.context, { allowDataLoss: true })
  assert.equal(f.settings.syncServerAutoSync, false)
})

test('turning sync off and on quickly keeps it enabled', async () => {
  const f = fixture({ syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '', syncServerAutoSync: false })
  await Promise.all([
    f.actions.setSyncServerEnabled(f.context, false),
    f.actions.setSyncServerEnabled(f.context, true),
  ])
  assert.equal(f.settings.syncServerEnabled, true)
  assert.ok(f.requests.some(request => request.url.endsWith('/health')), 'enabling sync must contact the server')
})

for (const offline of [{ connectionState: 'offline' }, { online: false }]) {
  test(`sync skips requests while offline: ${JSON.stringify(offline)}`, async () => {
    const f = fixture({}, { encrypted: true, ...offline })
    await f.actions.initializeSyncServer(f.context)
    assert.equal(f.requests.length, 0, 'startup must not contact the server offline')
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(f.requests.length, 0)
    assert.equal(f.commits.some(([name]) => name === 'setSyncServerError'), false)
    f.network.state = 'online'
    f.network.online = true
    await f.actions.initializeSyncServer(f.context)
    assert.ok(f.requests.length > 0, 'sync can resume once connectivity returns')
  })
}

test('offline startup registers recovery and reconnect initializes sync', async () => {
  const f = fixture({}, { encrypted: true, connectionState: 'offline', browser: true })
  await f.actions.initializeSyncServer(f.context)
  assert.equal(f.requests.length, 0)
  f.network.state = 'restored'
  f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'restored' }))
  await Promise.resolve()
  assert.ok(f.dispatched.some(([action]) => action === 'initializeSyncServer'))
  for (let i = 0; i < 100 && !f.requests.length; i++) await Promise.resolve()
  assert.ok(f.requests.length > 0)
})

test('a queued sync rechecks connectivity after acquiring its lock', async () => {
  const f = fixture({}, { encrypted: true, deferLock: true })
  const syncing = f.actions.syncWithSyncServer(f.context)
  f.network.state = 'offline'
  await syncing
  assert.equal(f.requests.length, 0)
})

for (const settings of [{ syncServerSyncSubscriptions: false }, { syncServerAutoSync: false }]) {
  test(`reconnect respects automatic sync preferences: ${JSON.stringify(settings)}`, async () => {
    const f = fixture(settings, { encrypted: true, connectionState: 'offline', browser: true })
    await f.actions.initializeSyncServer(f.context)
    f.network.state = 'restored'
    f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'restored' }))
    await Promise.resolve()
    assert.equal(f.dispatched.some(([action]) => action === 'initializeSyncServer'), false)
    assert.equal(f.requests.length, 0)
  })
}

test('startup without an account still registers reconnect handling for a later connection', async () => {
  const f = fixture({ syncServerToken: '' }, { encrypted: true, connectionState: 'offline', browser: true })
  await f.actions.initializeSyncServer(f.context)
  f.settings.syncServerToken = 'connected-token'
  f.network.state = 'restored'
  f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'restored' }))
  for (let i = 0; i < 20; i++) await Promise.resolve()
  assert.ok(f.dispatched.some(([action]) => action === 'initializeSyncServer'))
})

test('reconnect sync includes offline changes even when the last sync was recent', async () => {
  const f = fixture({ syncServerLastSyncAt: Date.now() }, { encrypted: true, connectionState: 'offline', browser: true })
  await f.actions.initializeSyncServer(f.context)
  let options
  const dispatch = f.context.dispatch
  f.context.dispatch = async (action, value) => {
    if (action === 'syncWithSyncServer') { options = value; return null }
    return dispatch(action, value)
  }
  f.network.state = 'restored'
  f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'restored' }))
  for (let i = 0; i < 100 && !options; i++) await Promise.resolve()
  assert.equal(options?.skipIfRecent, false)
})

for (const restored of ['by its check', 'just before it ran']) {
  test(`the Android background job waits for the reconnect sync that uploads offline edits when the connection returned ${restored}`, async () => {
    const restore = () => {
      f.network.state = 'restored'
      f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'restored' }))
    }
    let uploaded
    const f = fixture({}, {
      encrypted: true,
      connectionState: 'offline',
      browser: true,
      respond: async (url, options) => {
        if (options.method === 'PUT' && url.endsWith('/encrypted_sync/subscriptions')) {
          uploaded = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('subscriptions'))
        }
      },
      // Android blocked the hidden app's check when the connection returned; the job has network access.
      checkConnection: async () => {
        restore()
        return true
      },
    })
    await f.actions.initializeSyncServer(f.context)
    f.context.rootState.profiles.profileList[0].subscriptions.push({ id: 'offline-channel', name: 'Offline subscription' })
    if (restored === 'just before it ran') restore()
    assert.equal(f.periodicTasks.length, 1)
    await f.periodicTasks[0]()
    // The job waited for the reconnect's sync instead of starting another one.
    const syncs = f.dispatched.filter(([action]) => action === 'syncWithSyncServer').map(([, options]) => options)
    assert.equal(syncs.length, 1)
    assert.notEqual(syncs[0].remoteOnly, true, 'a remote-only check would skip the edits made offline')
    assert.deepEqual(uploaded?.map(channel => channel.id), ['private-channel', 'offline-channel'])
  })
}

test('a failed reconnect makes the next background sync merge the offline edits', async () => {
  const collections = new Map()
  let serverDown = false
  const f = fixture({ syncServerSyncSettings: true, channelPlaybackSpeeds: '{}' }, {
    encrypted: true,
    browser: true,
    deferLock: true,
    respond: (url, options) => {
      const path = new URL(url).pathname
      if (serverDown && path === '/health') return new Response('Unavailable', { status: 503 })
      if (path === '/v1/encrypted_sync') {
        return { collections: [...collections].map(([collection, entry]) => ({ collection, revision: entry.revision })), legacy_data: false }
      }
      if (path.startsWith('/v1/encrypted_sync/') && path !== '/v1/encrypted_sync/events') {
        const collection = path.split('/').at(-1)
        if (options.method === 'PUT') {
          const body = JSON.parse(options.body)
          collections.set(collection, { revision: body.revision + 1, payload: body.payload })
        }
        return collections.get(collection) ?? { revision: 0, payload: null }
      }
    },
    checkConnection: async () => {
      f.network.state = 'restored'
      f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'restored' }))
      return true
    },
  })
  await f.actions.initializeSyncServer(f.context)
  f.network.state = 'offline'
  f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'offline' }))
  f.settings.channelPlaybackSpeeds = JSON.stringify({ channel: 1.5 })
  serverDown = true
  await f.periodicTasks[0]()
  assert.ok(f.context.state.syncServerError)
  serverDown = false
  f.requests.length = 0
  // The next job only checks the server for changes, which it has none of, and
  // the last successful sync was recent.
  await f.periodicTasks[0]()
  const saved = await privacy.decryptSyncDocument(collections.get('settings').payload, f.settings.syncServerPrivacyKey, collectionContext('settings'))
  assert.deepEqual(JSON.parse(saved.find(entry => entry.key === 'channelPlaybackSpeeds').value), { channel: 1.5 },
    'the offline edit is uploaded')
})

test('a hidden app syncs before showing notifications, also right after another sync', async () => {
  const f = fixture({}, { encrypted: true, browser: true, deferLock: true })
  await f.actions.initializeSyncServer(f.context)
  const manifestReads = () => f.requests.filter(({ url, method }) => method === 'GET' && new URL(url).pathname === '/v1/encrypted_sync').length
  const before = manifestReads()
  // The periodic job skips a sync this recent; another device may have read the news since.
  await f.periodicTasks[0]()
  assert.equal(manifestReads(), before)
  await f.actions.syncSyncServerInBackground(f.context, true)
  assert.equal(manifestReads(), before + 1, 'it reads what changed on the server')
})

test('disconnect cancels an active sync and reconnect waits for it to settle', async () => {
  let releaseRequest
  let signal
  let started
  const requestStarted = new Promise(resolve => { started = resolve })
  const f = fixture({}, {
    encrypted: true,
    connectionState: 'offline',
    browser: true,
    respond: (url, options) => {
      if (signal) return
      signal = options.signal
      return new Promise((resolve, reject) => {
        releaseRequest = () => reject(new DOMException('Aborted', 'AbortError'))
        started()
      })
    },
  })
  await f.actions.initializeSyncServer(f.context)
  f.network.state = 'online'
  const syncing = f.actions.syncWithSyncServer(f.context)
  await requestStarted
  try {
    f.network.state = 'offline'
    f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'offline' }))
    assert.equal(signal.aborted, true)
    f.network.state = 'restored'
    f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'restored' }))
    for (let i = 0; i < 20; i++) await Promise.resolve()
    assert.equal(f.requests.length, 1, 'reconnect must wait for the cancelled sync to settle')
  } finally {
    releaseRequest()
    await syncing
  }
  for (let i = 0; i < 100 && f.requests.length === 1; i++) await Promise.resolve()
  assert.ok(f.requests.length > 1, 'a fresh sync starts after cancellation settles')
})

test('an IP block recovery run cancels a sync quietly, holds syncs back and syncs once it ends', async () => {
  let releaseRequest
  let signal
  let started
  const requestStarted = new Promise(resolve => { started = resolve })
  const f = fixture({}, {
    encrypted: true,
    browser: true,
    respond: (url, options) => {
      if (signal) return
      signal = options.signal
      // The connection drops as the run starts, so the request fails on its own.
      return new Promise((resolve, reject) => {
        releaseRequest = () => reject(new TypeError('Failed to fetch'))
        started()
      })
    },
  })
  const setRecoveryRunning = running => {
    f.network.ipBlockRecoveryRunning = running
    f.ipBlockRecoveryRunEvents.dispatchEvent(new Event('change'))
  }
  // Installs the listeners without contacting the server
  f.network.state = 'offline'
  await f.actions.initializeSyncServer(f.context)
  f.network.state = 'online'
  const syncing = f.actions.syncWithSyncServer(f.context, { automatic: true })
  await requestStarted
  // The script may take the connection down, so the sync must not fail on it.
  setRecoveryRunning(true)
  assert.equal(signal.aborted, true)
  releaseRequest()
  assert.equal(await syncing, null)
  assert.deepEqual(f.commits.filter(([name, value]) => name === 'setSyncServerError' && value !== ''), [])
  const requestsDuringRun = f.requests.length
  await f.actions.syncWithSyncServer(f.context, { automatic: true })
  assert.equal(f.requests.length, requestsDuringRun, 'no automatic sync starts during the run')
  setRecoveryRunning(false)
  for (let i = 0; i < 100 && f.requests.length === requestsDuringRun; i++) await Promise.resolve()
  assert.ok(f.requests.length > requestsDuringRun, 'a fresh sync starts once the run ends')
})

test('unchanged collection revisions skip downloads and uploads; remote changes download only their collection', async () => {
  const collections = new Map()
  const f = fixture({ syncServerSyncSettings: true, channelPlaybackSpeeds: '{}' }, {
    encrypted: true,
    respond: (url, options) => {
      const path = new URL(url).pathname
      if (path === '/v1/encrypted_sync') {
        return {
          collections: [...collections].map(([collection, entry]) => ({ collection, revision: entry.revision })),
          legacy_data: false,
        }
      }
      if (path.startsWith('/v1/encrypted_sync/')) {
        const collection = path.split('/').at(-1)
        if (options.method === 'PUT') {
          const body = JSON.parse(options.body)
          assert.equal(body.revision, collections.get(collection)?.revision ?? 0)
          collections.set(collection, { revision: body.revision + 1, payload: body.payload })
        }
        return collections.get(collection) ?? { revision: 0, payload: null }
      }
    },
  })
  await f.actions.syncWithSyncServer(f.context)
  f.requests.length = 0
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.requests.some(request => request.url.includes('/encrypted_sync/')), false)
  const remote = await privacy.decryptSyncDocument(collections.get('settings').payload, f.settings.syncServerPrivacyKey, collectionContext('settings'))
  const entry = remote.find(entry => entry.key === 'channelPlaybackSpeeds')
  entry.value = JSON.stringify({ channel: 1.5 })
  entry.updatedAt = Date.now() + 1000
  collections.set('settings', {
    revision: collections.get('settings').revision + 1,
    payload: await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('settings')),
  })
  f.requests.length = 0
  await f.actions.syncWithSyncServer(f.context)
  assert.deepEqual(f.requests.filter(request => request.url.includes('/encrypted_sync/')).map(request => [request.method, new URL(request.url).pathname]), [
    ['GET', '/v1/encrypted_sync/settings'],
  ])
  assert.deepEqual(JSON.parse(f.settings.channelPlaybackSpeeds), { channel: 1.5 })
})

test('a sync reads only the collections an account has, and all of them while it has none', async () => {
  const server = encryptedSyncServer()
  const reads = f => f.requests.filter(({ url, method }) => method !== 'PUT' && /\/encrypted_sync\/(?!events)/.test(url))
    .map(({ url }) => new URL(url).pathname.split('/').at(-1))
  const first = fixture({ syncServerSyncSubscriptions: false, syncServerSyncSettings: true, channelPlaybackSpeeds: '{}' }, { encrypted: true, respond: server.respond })
  await first.actions.syncWithSyncServer(first.context)
  // Servers append changes only once every session has read a collection.
  assert.ok(reads(first).includes('settings'))
  assert.deepEqual([...server.collections.keys()], ['settings'])

  const second = fixture({ syncServerDeviceId: 'phone', syncServerSyncSettings: true, channelPlaybackSpeeds: '{}' }, { encrypted: true, respond: server.respond })
  await second.actions.syncWithSyncServer(second.context)
  assert.deepEqual(reads(second), ['settings'])
  assert.ok(server.collections.has('subscriptions'))
})

test('a sign-out received from another window stops sync and clears account activity', async () => {
  const f = fixture({ syncServerToken: '' })
  f.context.state.syncServerActivity = [{ id: 'old-account-event' }]
  f.context.state.syncServerLiveSupported = true
  await f.actions.applySyncServerToken(f.context)
  assert.equal(f.dispatched[0][0], 'stopSyncServerAutoSync')
  assert.equal(f.context.state.syncServerActivity.length, 0)
  assert.equal(f.context.state.syncServerLiveSupported, false)
  assert.equal(f.dispatched.some(([action]) => action === 'initializeSyncServer'), false)
})

test('failed capability discovery can be retried on the same client', async () => {
  let attempts = 0
  const f = fixture({}, {
    respond: () => ++attempts === 1
      ? new Response('temporarily unavailable', { status: 503 })
      : { capabilities: { encrypted_sync: 1, live_sync: 1 } }
  })
  const client = new f.Client(f.settings.syncServerUrl, f.settings.syncServerToken)
  await assert.rejects(client.getCapabilities(), { status: 503 })
  assert.equal((await client.getCapabilities()).live_sync, 1)
  assert.equal(attempts, 2)
})

test('encrypted uploads with activity use the full transfer deadline', async () => {
  const f = fixture()
  const client = new f.Client(f.settings.syncServerUrl)
  client.request = async (_path, options) => options
  const response = await client.putEncryptedSyncCollection('settings', 0, 'x'.repeat(1024 * 1024), 'a'.repeat(256 * 1024))
  assert.equal(response.timeoutMs, 300000)
})

test('unreadable and expired broadcast events advance the activity cursor', async () => {
  const now = Date.now()
  const events = [
    { id: '001', recipient: '', payload: 'unreadable', expires_at: now + 60000 },
    { id: '002', recipient: '', payload: 'expired', expires_at: now - 1000 },
  ]
  const cursors = []
  const f = fixture({}, {
    respond: url => {
      const since = new URL(url).searchParams.get('since')
      cursors.push(since)
      return events.filter(event => event.id > since)
    }
  })
  await f.actions.refreshSyncServerEvents(f.context)
  await f.actions.refreshSyncServerEvents(f.context)
  assert.deepEqual(cursors, ['', '002'])
  assert.equal(f.context.state.syncServerActivity.length, 0)
})

function liveFixture(settings = {}) {
  const collections = new Map()
  let polls = 0
  const f = fixture(settings, {
    encrypted: true,
    syncableSettingKeys: ['autoplayVideos'],
    respond: (url, options) => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { encrypted_sync: 1, live_sync: 1 } }
      if (path === '/v1/encrypted_sync/changes') {
        const cursor = String(collections.get('subscriptions')?.revision ?? 0)
        if (++polls === 3) queueMicrotask(() => f.actions.stopSyncServerLive())
        return { cursor }
      }
      if (path === '/v1/encrypted_sync') {
        return {
          collections: [...collections].map(([collection, entry]) => ({ collection, revision: entry.revision })),
          legacy_data: false,
        }
      }
      if (path.startsWith('/v1/encrypted_sync/')) {
        const collection = path.split('/').at(-1)
        if (options.method === 'PUT') {
          const body = JSON.parse(options.body)
          collections.set(collection, { revision: body.revision + 1, payload: body.payload })
        }
        return collections.get(collection) ?? { revision: 0, payload: null }
      }
    },
  })
  return { ...f, collections }
}

test('startup and its own live notifications produce only one visible sync', async () => {
  const f = liveFixture()
  await Promise.all([
    f.actions.syncWithSyncServer(f.context),
    f.actions.startSyncServerLive(f.context),
  ])
  assert.equal(f.commits.filter(([action, value]) => action === 'setSyncServerStatus' && value === 'syncing').length, 1)
  assert.equal(f.requests.filter(request => request.method === 'PUT').length, 1)
  assert.equal(f.dispatched.filter(([action]) => action === 'updateSyncServerSnapshot').length, 1)
  assert.equal(f.requests.filter(request => request.url.endsWith('/health')).length, 2,
    'discover support once for the full sync and once for the live listener')
})

test('a failed pending local sync does not back off or skip the live change check', async () => {
  let releaseFailure
  let reachedSync
  let reachedPoll
  let polls = 0
  let manifests = 0
  const connectionChanges = []
  const syncReached = new Promise(resolve => { reachedSync = resolve })
  const pollReached = new Promise(resolve => { reachedPoll = resolve })
  const f = fixture({ syncServerSyncSubscriptions: false }, {
    encrypted: true,
    connectionChanges,
    respond: url => {
      const path = new URL(url).pathname
      if (path === '/v1/encrypted_sync' && ++manifests === 1) {
        reachedSync()
        return new Promise(resolve => { releaseFailure = resolve })
      }
      if (path === '/v1/encrypted_sync/changes') {
        reachedPoll()
        if (++polls === 3) queueMicrotask(() => f.actions.stopSyncServerLive())
        return { cursor: 'peer-change' }
      }
    },
  })
  const syncing = f.actions.syncWithSyncServer(f.context)
  const failed = assert.rejects(syncing, /Local sync unavailable/)
  await syncReached
  const listening = f.actions.startSyncServerLive(f.context)
  try {
    await pollReached
    // Let the listener capture the still-pending local sync before it fails.
    await new Promise(resolve => setImmediate(resolve))
    releaseFailure(new Response('Local sync unavailable', { status: 503 }))
    await failed
    await listening
    assert.deepEqual(connectionChanges, [true, false], 'the live poll disconnects only when stopped')
    assert.equal(manifests, 2, 'the peer change is checked immediately after the local failure')
    assert.equal(f.dispatched.filter(([action, options]) =>
      action === 'syncWithSyncServer' && options?.remoteOnly).length, 1)
  } finally {
    f.actions.stopSyncServerLive()
    releaseFailure(new Response('Local sync unavailable', { status: 503 }))
    await failed
    await listening
  }
})

test('a full sync refreshes capabilities reused by subsequent live checks', async () => {
  let upgraded = false
  let releasePoll
  let reachedPoll
  const pollReached = new Promise(resolve => { reachedPoll = resolve })
  const f = fixture({ syncServerSyncSubscriptions: false }, {
    encrypted: true,
    respond: (url) => {
      if (url.endsWith('/health')) {
        return {
          capabilities: {
            encrypted_sync: 1, live_sync: 1, watch_stats: upgraded ? 1 : 0, live_reminders: upgraded ? 1 : 0,
          }
        }
      }
      if (new URL(url).pathname === '/v1/encrypted_sync/changes') {
        reachedPoll()
        return new Promise(resolve => { releasePoll = resolve })
      }
    },
  })
  const listening = f.actions.startSyncServerLive(f.context)
  try {
    await pollReached
    upgraded = true
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(f.context.state.syncServerWatchStatsSupported, true)
    assert.equal(f.context.state.syncServerLiveRemindersSupported, true)
    await f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
    assert.equal(f.context.state.syncServerWatchStatsSupported, true)
    assert.equal(f.context.state.syncServerLiveRemindersSupported, true)
    assert.equal(f.requests.filter(request => request.url.endsWith('/health')).length, 2)
  } finally {
    f.actions.stopSyncServerLive()
    releasePoll({ cursor: 'latest' })
    await listening
  }
})

test('remote capability discovery expires and remains isolated by server and token', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000000 })
  const f = fixture({ syncServerSyncSubscriptions: false }, { encrypted: true })
  const check = () => f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
  const discoveries = () => f.requests.filter(request => request.url.endsWith('/health')).length
  await check()
  await check()
  assert.equal(discoveries(), 1)
  t.mock.timers.tick(5 * 60 * 1000)
  await check()
  assert.equal(discoveries(), 2)
  f.settings.syncServerToken = 'another-token'
  await check()
  assert.equal(discoveries(), 3)
  f.settings.syncServerUrl = 'https://another-sync.example'
  await check()
  assert.equal(discoveries(), 4)
})

test('an older live discovery cannot overwrite a newer full-sync capability result', async () => {
  let discoveries = 0
  let releaseDiscovery
  let reachedDiscovery
  let releasePoll
  let reachedPoll
  const discoveryReached = new Promise(resolve => { reachedDiscovery = resolve })
  const pollReached = new Promise(resolve => { reachedPoll = resolve })
  const f = fixture({ syncServerSyncSubscriptions: false }, {
    encrypted: true,
    respond: url => {
      if (url.endsWith('/health')) {
        if (++discoveries === 1) {
          reachedDiscovery()
          return new Promise(resolve => { releaseDiscovery = resolve })
        }
        return { capabilities: { encrypted_sync: 1, live_sync: 1, watch_stats: 1, live_reminders: 1 } }
      }
      if (new URL(url).pathname === '/v1/encrypted_sync/changes') {
        reachedPoll()
        return new Promise(resolve => { releasePoll = resolve })
      }
    },
  })
  const listening = f.actions.startSyncServerLive(f.context)
  try {
    await discoveryReached
    await f.actions.syncWithSyncServer(f.context)
    releaseDiscovery({ capabilities: { encrypted_sync: 1, live_sync: 1 } })
    await pollReached
    await f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
    assert.equal(f.context.state.syncServerWatchStatsSupported, true)
    assert.equal(f.context.state.syncServerLiveRemindersSupported, true)
    assert.equal(discoveries, 2)
  } finally {
    f.actions.stopSyncServerLive()
    releasePoll?.({ cursor: 'latest' })
    await listening
  }
})

test('an automatic check with no net local change neither uploads nor displays a sync cycle', async () => {
  const f = liveFixture({ syncServerSyncSettings: true, autoplayVideos: true })
  await f.actions.syncWithSyncServer(f.context)
  f.commits.length = 0
  f.requests.length = 0
  // A setting toggled twice during debounce retains its value, despite a new edit timestamp.
  f.settings.autoplayVideos = false
  f.settings.autoplayVideos = true
  f.settings.syncServerSettingUpdatedAt = { autoplayVideos: Date.now() + 1000 }
  await f.actions.syncWithSyncServer(f.context, { automatic: true })
  assert.equal(f.requests.filter(request => request.method === 'PUT').length, 0)
  assert.equal(f.commits.filter(([action, value]) => action === 'setSyncServerStatus' && value === 'syncing').length, 0)
})

test('automatic sync still uploads a real setting change and reports progress', async () => {
  const f = liveFixture({ syncServerSyncSettings: true, autoplayVideos: true })
  await f.actions.syncWithSyncServer(f.context)
  f.commits.length = 0
  f.requests.length = 0
  f.settings.autoplayVideos = false
  await f.actions.syncWithSyncServer(f.context, { automatic: true })
  assert.deepEqual(f.requests.filter(request => request.method === 'PUT').map(request => new URL(request.url).pathname), ['/v1/encrypted_sync/settings'])
  assert.equal(f.commits.filter(([action, value]) => action === 'setSyncServerStatus' && value === 'syncing').length, 1)
})

test('remote-only checks process changed revisions and keep message delivery on unchanged revisions', async () => {
  const f = liveFixture()
  await f.actions.syncWithSyncServer(f.context)
  const remote = [{ id: 'private-channel', name: 'Private subscription' }, { id: 'remote-channel', name: 'Remote channel' }]
  f.collections.set('subscriptions', { revision: 2, payload: await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('subscriptions')) })
  f.requests.length = 0
  f.dispatched.length = 0
  await f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
  assert.ok(f.requests.some(request => request.method === 'GET' && request.url.endsWith('/encrypted_sync/subscriptions')))
  assert.ok(f.dispatched.some(([action]) => action === 'updateSyncServerSnapshot'))
  f.dispatched.length = 0
  f.requests.length = 0
  await f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
  assert.equal(f.requests.some(request => request.url.endsWith('/encrypted_sync/subscriptions')), false)
  assert.equal(f.dispatched.some(([action]) => action === 'updateSyncServerSnapshot'), false)
  assert.ok(f.dispatched.some(([action]) => action === 'refreshSyncServerEvents'))
})

test('live retries a downloaded revision when applying its snapshot failed', async () => {
  const f = liveFixture()
  const dispatch = f.context.dispatch
  let attempts = 0
  f.context.dispatch = (action, value) => {
    if (action === 'updateSyncServerSnapshot' && ++attempts === 1) throw new Error('Snapshot write failed')
    return dispatch(action, value)
  }
  await assert.rejects(f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true }), /Snapshot write failed/)
  await f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
  assert.equal(attempts, 2)
})

test('a local sync requested during a remote-only check still uploads local changes', async () => {
  const f = liveFixture({ syncServerSyncSettings: true, autoplayVideos: true })
  await f.actions.syncWithSyncServer(f.context)
  f.settings.autoplayVideos = false
  f.requests.length = 0
  await Promise.all([
    f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true }),
    f.actions.syncWithSyncServer(f.context, { automatic: true }),
  ])
  assert.equal(f.requests.filter(request => request.method === 'PUT').length, 1)
})

test('successful silent remote checks clear a transient error without showing sync progress', async () => {
  const f = liveFixture()
  await f.actions.syncWithSyncServer(f.context)
  const manifest = f.Client.prototype.getEncryptedSyncManifest
  f.Client.prototype.getEncryptedSyncManifest = () => { throw new Error('Temporary network failure') }
  await assert.rejects(f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true }), /Temporary network failure/)
  f.Client.prototype.getEncryptedSyncManifest = manifest
  f.commits.length = 0
  await f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
  assert.equal(f.context.state.syncServerStatus, 'success')
  assert.equal(f.context.state.syncServerError, '')
  assert.equal(f.commits.some(([action, value]) => action === 'setSyncServerStatus' && value === 'syncing'), false)
})

test('a failed remote-only check does not consume a queued local setting upload', async () => {
  const f = liveFixture({ syncServerSyncSettings: true, autoplayVideos: true })
  await f.actions.syncWithSyncServer(f.context)
  f.settings.autoplayVideos = false
  f.requests.length = 0
  const manifest = f.Client.prototype.getEncryptedSyncManifest
  f.Client.prototype.getEncryptedSyncManifest = () => {
    f.Client.prototype.getEncryptedSyncManifest = manifest
    throw new Error('Temporary network failure')
  }
  const results = await Promise.allSettled([
    f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true }),
    f.actions.syncWithSyncServer(f.context, { automatic: true }),
  ])
  assert.equal(results[0].status, 'rejected')
  assert.equal(results[1].status, 'fulfilled')
  assert.equal(f.requests.filter(request => request.method === 'PUT').length, 1)
})

test('bookmark upload conflicts persist the merged baseline and local bookmarks', async () => {
  const local = bookmarks.createPlaylistBookmark({ id: 'local', title: 'Local', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 123 })
  const remote = bookmarks.createPlaylistBookmark({ id: 'remote', title: 'Remote', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 456 })
  let uploads = 0
  let uploaded
  const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncPlaylists: true, playlistBookmarks: [local] }, {
    encrypted: true,
    respond: async (url, options) => {
      if (!url.endsWith('/encrypted_sync/playlistBookmarks')) return undefined
      if (options.method === 'PUT') {
        if (++uploads === 1) return new Response('{}', { status: 409 })
        uploaded = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('playlistBookmarks'))
        return { revision: 2 }
      }
      if (!uploads) return { revision: 0, payload: null }
      return { revision: 1, payload: await privacy.encryptSyncDocument([bookmarks.playlistBookmarkForSync(remote)], f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('playlistBookmarks')) }
    },
  })
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(uploads, 2)
  assert.deepEqual(uploaded.map(item => item.playlist.id).sort(), ['local', 'remote'])
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).playlistBookmarks.sort(), ['local', 'remote'])
  assert.deepEqual(Array.from(f.settings.playlistBookmarks, item => item.playlist.id).sort(), ['local', 'remote'])
})

test('a failed upload after a bookmark conflict keeps unsent bookmarks out of the baseline', async () => {
  const local = bookmarks.createPlaylistBookmark({ id: 'local', title: 'Local', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 123 })
  const remote = bookmarks.createPlaylistBookmark({ id: 'remote', title: 'Remote', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 456 })
  let uploads = 0
  const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncPlaylists: true, playlistBookmarks: [local] }, {
    encrypted: true,
    respond: async (url, options) => {
      if (!url.endsWith('/encrypted_sync/playlistBookmarks')) return undefined
      if (options.method === 'PUT') return new Response('{}', { status: ++uploads === 1 ? 409 : 503 })
      if (!uploads) return { revision: 0, payload: null }
      return { revision: 1, payload: await privacy.encryptSyncDocument([bookmarks.playlistBookmarkForSync(remote)], f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('playlistBookmarks')) }
    },
  })
  await assert.rejects(f.actions.syncWithSyncServer(f.context))
  assert.equal(uploads, 2)
  assert.deepEqual(Array.from(f.settings.playlistBookmarks, item => item.playlist.id).sort(), ['local', 'remote'])
  // The server never received the local bookmark, so the next sync uploads it instead of removing it.
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).playlistBookmarks, ['remote'])
})

for (const conflict of [true, false]) {
  test(`a playlist merge ${conflict ? 'retried after a conflict ' : ''}that fails to save a download keeps only the saved ones in the baseline`, async () => {
    let uploads = 0
    const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncPlaylists: true }, {
      encrypted: true,
      respond: async (url, options) => {
        if (!url.endsWith('/encrypted_sync/playlists')) return undefined
        if (options.method === 'PUT') return new Response('{}', { status: ++uploads === 1 ? 409 : 503 })
        if (conflict && !uploads) return { revision: 0, payload: null }
        const remote = ['saved', 'unsaved'].map(id => ({ playlist: { id, title: id }, videos: [] }))
        return { revision: 1, payload: await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('playlists')) }
      },
    })
    const dispatch = f.context.dispatch
    f.context.dispatch = async (action, value) => {
      if (action !== 'addPlaylist') return dispatch(action, value)
      if (value._id !== 'saved') return false
      f.context.rootState.playlists.playlists.push(value)
      return true
    }
    await assert.rejects(f.actions.syncWithSyncServer(f.context), /Could not save synced playlist/)
    assert.equal(uploads, conflict ? 1 : 0)
    // The next sync downloads the unsaved playlist again instead of removing it from the server,
    // and a removal of the saved one on another device removes it here.
    assert.deepEqual(Object.keys(JSON.parse(f.settings.syncServerSnapshot).playlists ?? {}), ['saved'])
  })
}

test('a shared tab closed during an upload conflict stays closed', async () => {
  const first = { sessionId: 'first', updatedAt: 1, tabs: [{ route: '/first' }] }
  const second = { sessionId: 'second', updatedAt: 5, tabs: [{ route: '/second' }] }
  const document = shared => ({ version: sessions.SYNC_SESSIONS_VERSION, mode: 'shared', devices: {}, shared, deletedSessions: {} })
  let local = [first]
  let uploads = 0
  let uploaded
  const f = fixture({
    syncServerSyncSubscriptions: false,
    syncServerSyncSessions: true,
    syncServerSharedTabs: true,
    syncServerDeviceId: 'test-device',
    syncServerSnapshot: JSON.stringify({ sessionsV2: document([first]) }),
  }, {
    encrypted: true,
    desktopTabs: {
      getSyncSessions: async () => local,
      applySyncSessions: async sessions => { local = sessions; return true },
    },
    respond: async (url, options) => {
      if (url.endsWith('/encrypted_sync')) return { collections: [{ collection: 'sessionsV2', revision: 1 }], legacy_data: false }
      if (!url.endsWith('/encrypted_sync/sessionsV2')) return
      if (options.method === 'PUT') {
        if (++uploads === 1) return new Response('{}', { status: 409 })
        uploaded = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('sessionsV2'))
        return { revision: 3 }
      }
      // Another device opens a shared tab, then closes it before this upload.
      return {
        revision: uploads + 1,
        payload: await privacy.encryptSyncDocument(document(uploads === 0 ? [first, second] : [first]),
          f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('sessionsV2')),
      }
    },
  })
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.context.state.syncServerStatus, 'success')
  assert.equal(uploads, 2)
  assert.deepEqual(uploaded.shared.map(session => session.sessionId), ['first'])
  assert.deepEqual(Array.from(local, session => session.sessionId), ['first'])
})

test('a bookmark removed during a second upload conflict stays removed', async () => {
  const local = bookmarks.createPlaylistBookmark({ id: 'local', title: 'Local', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 123 })
  const remote = bookmarks.createPlaylistBookmark({ id: 'remote', title: 'Remote', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 456 })
  let uploads = 0
  let uploaded
  const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncPlaylists: true, playlistBookmarks: [local] }, {
    encrypted: true,
    respond: async (url, options) => {
      if (!url.endsWith('/encrypted_sync/playlistBookmarks')) return undefined
      if (options.method === 'PUT') {
        if (++uploads < 3) return new Response('{}', { status: 409 })
        uploaded = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('playlistBookmarks'))
        return { revision: 3 }
      }
      if (!uploads) return { revision: 0, payload: null }
      // Another device saves a bookmark, then removes it before the third upload.
      const entries = uploads === 1 ? [bookmarks.playlistBookmarkForSync(remote)] : []
      return { revision: uploads, payload: await privacy.encryptSyncDocument(entries, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('playlistBookmarks')) }
    },
  })
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.context.state.syncServerStatus, 'success')
  assert.equal(uploads, 3)
  assert.deepEqual(uploaded.map(item => item.playlist.id), ['local'])
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).playlistBookmarks, ['local'])
  assert.deepEqual(Array.from(f.settings.playlistBookmarks, item => item.playlist.id), ['local'])
})

test('automatic sync retries reminders after notification permission becomes available', async () => {
  const reminder = {
    videoId: 'abcdefghijk',
    startTimestamp: Date.now() + 60_000,
    notificationTitle: 'Starting soon',
    notificationBody: 'Open stream',
  }
  const local = []
  let permissionGranted = false
  let attempts = 0
  let tick
  const reminderService = {
    list: async () => local,
    schedule: async record => {
      attempts++
      if (!permissionGranted) return false
      local.push(record)
      return true
    },
    cancel: async () => {},
  }
  const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncLiveReminders: true }, {
    encrypted: true,
    reminderService,
    connected: true,
    timer: callback => { tick = callback },
    respond: async (url) => {
      if (url.endsWith('/health')) return { capabilities: { encrypted_sync: 1, live_sync: 1, live_reminders: 1 } }
      if (url.endsWith('/encrypted_sync')) return { collections: [{ collection: 'liveReminders', revision: 1 }], legacy_data: false }
      if (url.endsWith('/encrypted_sync/liveReminders')) {
        return {
          revision: 1,
          payload: await privacy.encryptSyncDocument([reminder], f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('liveReminders')),
        }
      }
    },
  })
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.context.state.syncServerStatus, 'success')
  assert.equal(f.context.state.syncServerLiveRemindersPending, true)
  assert.equal(attempts, 1)
  f.actions.startSyncServerAutoSync(f.context)
  permissionGranted = true
  await tick()
  assert.equal(attempts, 2)
  assert.equal(f.context.state.syncServerLiveRemindersPending, false)
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).liveReminders, [reminder])
})

test('a skipped reminder merge after a 409 keeps the prior snapshot and does not retry upload', async () => {
  const localReminder = {
    videoId: 'abcdefghijk',
    startTimestamp: Date.now() + 60_000,
    notificationTitle: 'Local stream',
    notificationBody: 'Open local stream',
  }
  const remoteReminder = { ...localReminder, videoId: 'lmnopqrstuv', notificationTitle: 'Remote stream' }
  let uploads = 0
  let permissionGranted = false
  let uploaded
  const local = [localReminder]
  const reminderService = {
    list: async () => local,
    schedule: async record => {
      if (!permissionGranted) return false
      local.push(record)
      return true
    },
    cancel: async () => {},
  }
  const f = fixture({
    syncServerSyncSubscriptions: false,
    syncServerSyncLiveReminders: true,
    syncServerSnapshot: JSON.stringify({ liveReminders: [] }),
  }, {
    encrypted: true,
    reminderService,
    respond: async (url, options) => {
      if (url.endsWith('/health')) return { capabilities: { encrypted_sync: 1, live_sync: 1, live_reminders: 1 } }
      if (url.endsWith('/encrypted_sync')) {
        return {
          collections: uploads > 0 ? [{ collection: 'liveReminders', revision: 1 }] : [],
          legacy_data: false,
        }
      }
      if (url.endsWith('/encrypted_sync/liveReminders')) {
        if (options.method === 'PUT') {
          uploads++
          if (uploads > 1) uploaded = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('liveReminders'))
          return uploads === 1 ? new Response('{}', { status: 409 }) : { revision: 2 }
        }
        return uploads === 0
          ? { revision: 0, payload: null }
          : {
              revision: 1,
              payload: await privacy.encryptSyncDocument([remoteReminder], f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('liveReminders')),
            }
      }
    },
  })
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(uploads, 1)
  assert.equal(f.context.state.syncServerLiveRemindersPending, true)
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).liveReminders, [])
  permissionGranted = true
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(uploads, 2)
  assert.equal(f.context.state.syncServerLiveRemindersPending, false)
  assert.deepEqual(uploaded.map(record => record.videoId), [localReminder.videoId, remoteReminder.videoId])
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).liveReminders.map(record => record.videoId),
    [localReminder.videoId, remoteReminder.videoId])
})

test('live checks retry failed local uploads before clearing the sync error', async () => {
  const f = liveFixture({ syncServerSyncSettings: true, autoplayVideos: true })
  await f.actions.syncWithSyncServer(f.context)
  f.settings.autoplayVideos = false
  const put = f.Client.prototype.putEncryptedSyncCollection
  f.Client.prototype.putEncryptedSyncCollection = async () => { throw new Error('Upload unavailable') }
  await assert.rejects(f.actions.syncWithSyncServer(f.context), /Upload unavailable/)
  await assert.rejects(f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true }), /Upload unavailable/)
  assert.equal(f.context.state.syncServerStatus, 'error')
  f.Client.prototype.putEncryptedSyncCollection = put
  f.requests.length = 0
  await f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
  assert.ok(f.requests.some(request => request.method === 'PUT' && request.url.endsWith('/encrypted_sync/settings')))
  assert.equal(f.context.state.syncServerStatus, 'success')
  assert.equal(f.context.state.syncServerError, '')
  assert.equal(JSON.parse(f.settings.syncServerSnapshot).settings.autoplayVideos.value, false)
})

// A server that keeps the encrypted collections devices upload, except the one named by `failingUpload`
function encryptedSyncServer({ writeReceipts = false } = {}) {
  const server = { collections: new Map(), failingUpload: null, writes: new Map() }
  server.respond = async (url, options) => {
    const path = new URL(url).pathname
    if (path === '/health') return { capabilities: { encrypted_sync: 1, live_sync: 1, ...(writeReceipts ? { write_receipts: 1 } : {}) } }
    const receipt = writeReceipts && path.match(/^\/v1\/encrypted_sync\/([^/]+)\/writes\/([^/]+)$/)
    if (receipt) {
      const revision = server.writes.get(`${receipt[1]}/${receipt[2]}`)
      return revision === undefined ? new Response('{}', { status: 404 }) : { revision }
    }
    if (path === '/v1/encrypted_sync') {
      return {
        collections: [...server.collections].map(([collection, entry]) => ({ collection, revision: entry.revision })),
        legacy_data: false,
      }
    }
    if (path === '/v1/encrypted_sync/events') return []
    if (path.startsWith('/v1/encrypted_sync/')) {
      const collection = path.split('/').at(-1)
      if (options.method === 'PUT') {
        if (collection === server.failingUpload) return new Response('{}', { status: 503 })
        const body = JSON.parse(options.body)
        if (body.revision !== (server.collections.get(collection)?.revision ?? 0)) return new Response('{}', { status: 409 })
        server.collections.set(collection, { revision: body.revision + 1, payload: body.payload })
        if (writeReceipts && body.write_id) server.writes.set(`${collection}/${body.write_id}`, body.revision + 1)
      }
      return server.collections.get(collection) ?? { revision: 0, payload: null }
    }
  }
  return server
}

test('a failed upload keeps the applied server settings as the baseline, so removals on other devices stay removed', async () => {
  const { collections, respond } = encryptedSyncServer()
  const settings = { syncServerSyncSubscriptions: false, syncServerSyncSettings: true, autoplayVideos: true, baseTheme: 'dark', channelsHidden: '[]' }
  const syncableSettingKeys = ['autoplayVideos', 'baseTheme', 'channelsHidden']
  const a = fixture({ ...settings, syncServerDeviceId: 'desktop' }, { encrypted: true, respond, syncableSettingKeys })
  const b = fixture({ ...settings, syncServerDeviceId: 'phone' }, { encrypted: true, respond, syncableSettingKeys })
  const hidden = (...names) => JSON.stringify(names.map(name => ({ name, preferredName: '' })))
  const edit = (f, key, value) => {
    f.settings[key] = value
    f.settings.syncServerSettingUpdatedAt = { ...f.settings.syncServerSettingUpdatedAt, [key]: Date.now() }
  }
  const remote = async () => Object.fromEntries((await privacy.decryptSyncDocument(
    collections.get('settings').payload, a.settings.syncServerPrivacyKey, collectionContext('settings')
  )).map(entry => [entry.key, entry.value]))
  await a.actions.syncWithSyncServer(a.context)
  await b.actions.syncWithSyncServer(b.context)

  edit(b, 'channelsHidden', hidden('UC-hidden-elsewhere'))
  edit(b, 'autoplayVideos', false)
  await b.actions.syncWithSyncServer(b.context)

  // This device applies the other device's settings, but its upload of its own edit fails.
  edit(a, 'baseTheme', 'light')
  const put = a.Client.prototype.putEncryptedSyncCollection
  a.Client.prototype.putEncryptedSyncCollection = async () => {
    throw Object.assign(new Error('Service Unavailable'), { status: 503 })
  }
  await assert.rejects(a.actions.syncWithSyncServer(a.context), /Service Unavailable/)
  a.Client.prototype.putEncryptedSyncCollection = put
  assert.equal(a.settings.channelsHidden, hidden('UC-hidden-elsewhere'))
  assert.equal(a.settings.autoplayVideos, false)

  // Meanwhile, this device hides another channel and the other device reverts its edits.
  edit(a, 'channelsHidden', hidden('UC-hidden-elsewhere', 'UC-hidden-here'))
  edit(b, 'channelsHidden', hidden())
  edit(b, 'autoplayVideos', true)
  await b.actions.syncWithSyncServer(b.context)

  await a.actions.syncWithSyncServer(a.context)
  const { autoplayVideos, baseTheme, channelsHidden } = await remote()
  assert.deepEqual({ autoplayVideos, baseTheme, channelsHidden }, {
    autoplayVideos: true,
    baseTheme: 'light',
    channelsHidden: hidden('UC-hidden-here'),
  })
  assert.equal(a.settings.channelsHidden, hidden('UC-hidden-here'))
  assert.equal(a.settings.autoplayVideos, true)
})

test('a failed setting save keeps its baseline, so the next sync applies the server value', async () => {
  const server = encryptedSyncServer()
  const settings = { syncServerSyncSubscriptions: false, syncServerSyncSettings: true, autoplayVideos: true, baseTheme: 'dark' }
  const options = { encrypted: true, respond: server.respond, syncableSettingKeys: ['autoplayVideos', 'baseTheme'] }
  const a = fixture({ ...settings, syncServerDeviceId: 'desktop' }, options)
  const b = fixture({ ...settings, syncServerDeviceId: 'phone' }, options)
  await a.actions.syncWithSyncServer(a.context)
  await b.actions.syncWithSyncServer(b.context)
  b.settings.autoplayVideos = false
  b.settings.syncServerSettingUpdatedAt = { autoplayVideos: Date.now() }
  await b.actions.syncWithSyncServer(b.context)

  // Saving the other device's value fails, with the upload of this device's edit failing and then succeeding.
  a.settings.baseTheme = 'light'
  a.settings.syncServerSettingUpdatedAt = { baseTheme: Date.now() }
  const dispatch = a.context.dispatch
  a.context.dispatch = async (action, value) => action === 'updateAutoplayVideos' ? false : dispatch(action, value)
  for (const failingUpload of ['settings', null]) {
    server.failingUpload = failingUpload
    const sync = a.actions.syncWithSyncServer(a.context)
    await (failingUpload ? assert.rejects(sync) : sync)
  }
  a.context.dispatch = dispatch
  assert.equal(a.settings.autoplayVideos, true)

  await a.actions.syncWithSyncServer(a.context)
  assert.equal(a.settings.autoplayVideos, false)
  const remote = await privacy.decryptSyncDocument(server.collections.get('settings').payload, a.settings.syncServerPrivacyKey, collectionContext('settings'))
  assert.equal(remote.find(entry => entry.key === 'autoplayVideos').value, false)
})

test('a failed upload keeps what the sync applied as the baseline, so removals on other devices stay removed', async () => {
  const server = encryptedSyncServer()
  const { collections, respond } = server
  const bookmark = id => bookmarks.createPlaylistBookmark({ id, title: id, uploaderId: 'channel', uploaderName: 'Channel', savedAt: 1 })
  const a = fixture({ syncServerSyncPlaylists: true, playlistBookmarks: [bookmark('PL-shared')], syncServerDeviceId: 'desktop' }, { encrypted: true, respond })
  const b = fixture({ syncServerSyncPlaylists: true, playlistBookmarks: [], syncServerDeviceId: 'phone' }, { encrypted: true, respond })
  const subscriptions = f => f.context.rootState.profiles.profileList[0].subscriptions
  const remote = async collection => (await privacy.decryptSyncDocument(
    collections.get(collection).payload, a.settings.syncServerPrivacyKey, collectionContext(collection)
  ))
  await a.actions.syncWithSyncServer(a.context)
  await b.actions.syncWithSyncServer(b.context)

  subscriptions(b).push({ id: 'UC-elsewhere', name: 'Elsewhere' })
  b.settings.playlistBookmarks = [...b.settings.playlistBookmarks, bookmark('PL-elsewhere')]
  await b.actions.syncWithSyncServer(b.context)

  // The subscriptions upload succeeds, and the bookmarks upload of this device's own addition fails.
  subscriptions(a).push({ id: 'UC-here', name: 'Here' })
  a.settings.playlistBookmarks = [...a.settings.playlistBookmarks, bookmark('PL-here')]
  server.failingUpload = 'playlistBookmarks'
  await assert.rejects(a.actions.syncWithSyncServer(a.context))
  server.failingUpload = null
  assert.deepEqual(Array.from(subscriptions(a), channel => channel.id).sort(), ['UC-elsewhere', 'UC-here', 'private-channel'])
  assert.deepEqual(Array.from(a.settings.playlistBookmarks, item => item.playlist.id).sort(), ['PL-elsewhere', 'PL-here', 'PL-shared'])

  // Meanwhile, the other device removes what it added.
  await b.actions.syncWithSyncServer(b.context)
  b.context.rootState.profiles.profileList[0].subscriptions = subscriptions(b).filter(channel => channel.id !== 'UC-elsewhere')
  b.settings.playlistBookmarks = b.settings.playlistBookmarks.filter(item => item.playlist.id !== 'PL-elsewhere')
  await b.actions.syncWithSyncServer(b.context)

  await a.actions.syncWithSyncServer(a.context)
  assert.deepEqual(Array.from(await remote('subscriptions'), channel => channel.id).sort(), ['UC-here', 'private-channel'])
  assert.deepEqual(Array.from(await remote('playlistBookmarks'), item => item.playlist.id).sort(), ['PL-here', 'PL-shared'])
  assert.deepEqual(Array.from(subscriptions(a), channel => channel.id).sort(), ['UC-here', 'private-channel'])
  assert.deepEqual(Array.from(a.settings.playlistBookmarks, item => item.playlist.id).sort(), ['PL-here', 'PL-shared'])
})

test('a sync the user starts runs during an IP block recovery run, and the run does not cancel it', async () => {
  let release
  let signal
  const f = fixture({}, {
    encrypted: true,
    browser: true,
    respond: (url, options) => {
      if (signal) return
      signal = options.signal
      return new Promise(resolve => { release = resolve })
    },
  })
  f.network.state = 'offline'
  await f.actions.initializeSyncServer(f.context)
  f.network.state = 'online'
  f.network.ipBlockRecoveryRunning = true
  f.ipBlockRecoveryRunEvents.dispatchEvent(new Event('change'))
  const syncing = f.actions.syncWithSyncServer(f.context)
  for (let i = 0; i < 100 && !signal; i++) await Promise.resolve()
  assert.ok(signal, 'Sync now reaches the server')
  f.ipBlockRecoveryRunEvents.dispatchEvent(new Event('change'))
  assert.equal(signal.aborted, false)
  release(undefined)
  assert.notEqual(await syncing, null)
})

test('a manual-sync startup that an IP block recovery run deferred initializes once the connection returns', async () => {
  const f = fixture({ syncServerAutoSync: false }, { encrypted: true, browser: true })
  f.network.ipBlockRecoveryRunning = true
  await f.actions.initializeSyncServer(f.context)
  assert.equal(f.requests.length, 0, 'startup waits for the run')
  // The run ends while the connection is still down.
  f.network.state = 'offline'
  f.network.ipBlockRecoveryRunning = false
  f.ipBlockRecoveryRunEvents.dispatchEvent(new Event('change'))
  for (let i = 0; i < 50; i++) await Promise.resolve()
  assert.equal(f.dispatched.some(([action]) => action === 'initializeSyncServer'), false)
  f.network.state = 'restored'
  f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'restored' }))
  for (let i = 0; i < 100 && !f.dispatched.some(([action]) => action === 'initializeSyncServer'); i++) await Promise.resolve()
  assert.ok(f.dispatched.some(([action]) => action === 'initializeSyncServer'), 'startup finishes once the connection returns')
})

test('a sync cancelled by an IP block recovery run keeps what it applied as the baseline', async () => {
  const { collections, respond } = encryptedSyncServer()
  let cancelUpload = null
  const a = fixture({ syncServerDeviceId: 'desktop' }, {
    encrypted: true,
    browser: true,
    respond: (url, options) => {
      if (cancelUpload && options.method === 'PUT') {
        cancelUpload()
        cancelUpload = null
        throw new DOMException('Aborted', 'AbortError')
      }
      return respond(url, options)
    },
  })
  const b = fixture({ syncServerDeviceId: 'phone' }, { encrypted: true, respond })
  const subscriptions = f => f.context.rootState.profiles.profileList[0].subscriptions
  const remote = async () => (await privacy.decryptSyncDocument(
    collections.get('subscriptions').payload, a.settings.syncServerPrivacyKey, collectionContext('subscriptions')
  ))
  // Installs the listeners without contacting the server
  a.network.state = 'offline'
  await a.actions.initializeSyncServer(a.context)
  a.network.state = 'online'
  await a.actions.syncWithSyncServer(a.context)
  await b.actions.syncWithSyncServer(b.context)

  subscriptions(b).push({ id: 'UC-elsewhere', name: 'Elsewhere' })
  await b.actions.syncWithSyncServer(b.context)

  // The run starts once this device has applied the download, before its upload.
  subscriptions(a).push({ id: 'UC-here', name: 'Here' })
  cancelUpload = () => {
    a.network.ipBlockRecoveryRunning = true
    a.ipBlockRecoveryRunEvents.dispatchEvent(new Event('change'))
    // The run can end before the cancelled sync settles.
    a.network.ipBlockRecoveryRunning = false
  }
  assert.equal(await a.actions.syncWithSyncServer(a.context, { automatic: true }), null)
  assert.deepEqual(Array.from(subscriptions(a), channel => channel.id).sort(), ['UC-elsewhere', 'UC-here', 'private-channel'])

  // Meanwhile, the other device removes what it added.
  b.context.rootState.profiles.profileList[0].subscriptions = subscriptions(b).filter(channel => channel.id !== 'UC-elsewhere')
  await b.actions.syncWithSyncServer(b.context)

  await a.actions.syncWithSyncServer(a.context)
  assert.deepEqual(Array.from(await remote(), channel => channel.id).sort(), ['UC-here', 'private-channel'])
  assert.deepEqual(Array.from(subscriptions(a), channel => channel.id).sort(), ['UC-here', 'private-channel'])
})

for (const writeReceipts of [true, false]) {
  test(`an upload whose response was lost ${writeReceipts ? 'becomes the baseline once the server confirms it' : 'still counts as unsent without write receipts'}`, async () => {
    const { collections, respond } = encryptedSyncServer({ writeReceipts })
    let loseResponse = false
    const a = fixture({ syncServerDeviceId: 'desktop' }, {
      encrypted: true,
      respond: async (url, options) => {
        const response = await respond(url, options)
        if (loseResponse && options.method === 'PUT') {
          loseResponse = false
          throw new TypeError('Failed to fetch')
        }
        return response
      },
    })
    const b = fixture({ syncServerDeviceId: 'phone' }, { encrypted: true, respond })
    const subscriptions = f => f.context.rootState.profiles.profileList[0].subscriptions
    const remote = async () => (await privacy.decryptSyncDocument(
      collections.get('subscriptions').payload, a.settings.syncServerPrivacyKey, collectionContext('subscriptions')
    )).map(channel => channel.id).sort()
    await a.actions.syncWithSyncServer(a.context)
    await b.actions.syncWithSyncServer(b.context)

    // The server saves this device's upload, but the response never arrives.
    subscriptions(a).push({ id: 'UC-here', name: 'Here' })
    loseResponse = true
    await assert.rejects(a.actions.syncWithSyncServer(a.context))
    assert.deepEqual(await remote(), ['UC-here', 'private-channel'])

    // Another device removes it before this one syncs again.
    await b.actions.syncWithSyncServer(b.context)
    b.context.rootState.profiles.profileList[0].subscriptions = subscriptions(b).filter(channel => channel.id !== 'UC-here')
    await b.actions.syncWithSyncServer(b.context)

    await a.actions.syncWithSyncServer(a.context)
    const expected = writeReceipts ? ['private-channel'] : ['UC-here', 'private-channel']
    assert.deepEqual(await remote(), expected)
    assert.deepEqual(Array.from(subscriptions(a), channel => channel.id).sort(), expected)
    assert.equal(JSON.parse(a.settings.syncServerSnapshot).pendingWrites, undefined)
  })
}

for (const removedElsewhere of [false, true]) {
  test(`an upload saved only after the next sync downloaded ${removedElsewhere ? 'resolves at its conflict' : 'keeps its additions'} and stops counting as pending`, async () => {
    const server = encryptedSyncServer({ writeReceipts: true })
    const b = fixture({ syncServerDeviceId: 'phone' }, { encrypted: true, respond: server.respond })
    let delayedUpload = null
    let delayUpload = false
    const a = fixture({ syncServerDeviceId: 'desktop' }, {
      encrypted: true,
      respond: async (url, options) => {
        if (delayUpload && options.method === 'PUT') {
          delayUpload = false
          delayedUpload = () => server.respond(url, options)
          throw new TypeError('Failed to fetch')
        }
        const response = await server.respond(url, options)
        // The server saves the upload once the next sync read the manifest.
        // Another device may remove its addition before that sync's upload conflicts.
        if (delayedUpload && new URL(url).pathname === '/v1/encrypted_sync') {
          await delayedUpload()
          delayedUpload = null
          if (removedElsewhere) {
            await b.actions.syncWithSyncServer(b.context)
            b.context.rootState.profiles.profileList[0].subscriptions = subscriptions(b).filter(channel => channel.id !== 'UC-here')
            await b.actions.syncWithSyncServer(b.context)
          }
        }
        return response
      },
    })
    const ids = list => Array.from(list, channel => channel.id).sort()
    const subscriptions = f => f.context.rootState.profiles.profileList[0].subscriptions
    const remote = async () => ids(await privacy.decryptSyncDocument(
      server.collections.get('subscriptions').payload, a.settings.syncServerPrivacyKey, collectionContext('subscriptions')
    ))
    await a.actions.syncWithSyncServer(a.context)

    subscriptions(a).push({ id: 'UC-here', name: 'Here' })
    delayUpload = true
    await assert.rejects(a.actions.syncWithSyncServer(a.context))

    subscriptions(a).push({ id: 'UC-later', name: 'Later' })
    await a.actions.syncWithSyncServer(a.context)
    const here = removedElsewhere ? [] : ['UC-here']
    assert.deepEqual(ids(subscriptions(a)), [...here, 'UC-later', 'private-channel'])
    assert.deepEqual(await remote(), [...here, 'UC-later', 'private-channel'])
    assert.equal(JSON.parse(a.settings.syncServerSnapshot).pendingWrites, undefined)

    // A removal on another device after that sync stays removed.
    await b.actions.syncWithSyncServer(b.context)
    b.context.rootState.profiles.profileList[0].subscriptions = subscriptions(b).filter(channel => channel.id !== 'UC-later')
    await b.actions.syncWithSyncServer(b.context)
    await a.actions.syncWithSyncServer(a.context)
    assert.deepEqual(ids(subscriptions(a)), [...here, 'private-channel'])
    assert.deepEqual(await remote(), [...here, 'private-channel'])
  })
}

test('a bookmark conflict applies the removal of a bookmark from a lost upload the server saved', async () => {
  const server = encryptedSyncServer({ writeReceipts: true })
  const bookmark = id => bookmarks.createPlaylistBookmark({ id, title: id, uploaderId: 'channel', uploaderName: 'Channel', savedAt: 1 })
  const settings = { syncServerSyncSubscriptions: false, syncServerSyncPlaylists: true }
  const b = fixture({ ...settings, syncServerDeviceId: 'phone', playlistBookmarks: [bookmark('kept')] }, { encrypted: true, respond: server.respond })
  let delayedUpload = null
  let delayUpload = false
  const a = fixture({ ...settings, syncServerDeviceId: 'desktop', playlistBookmarks: [bookmark('kept')] }, {
    encrypted: true,
    respond: async (url, options) => {
      if (delayUpload && options.method === 'PUT' && url.endsWith('/playlistBookmarks')) {
        delayUpload = false
        delayedUpload = () => server.respond(url, options)
        throw new TypeError('Failed to fetch')
      }
      const response = await server.respond(url, options)
      // The server saves the upload once the next sync read the manifest, and
      // another device removes its bookmark before that sync's upload conflicts.
      if (delayedUpload && new URL(url).pathname === '/v1/encrypted_sync') {
        await delayedUpload()
        delayedUpload = null
        await b.actions.syncWithSyncServer(b.context)
        b.settings.playlistBookmarks = b.settings.playlistBookmarks.filter(entry => entry.playlist.id !== 'uploaded')
        await b.actions.syncWithSyncServer(b.context)
      }
      return response
    },
  })
  const ids = list => Array.from(list, entry => entry.playlist.id).sort()
  await a.actions.syncWithSyncServer(a.context)
  await b.actions.syncWithSyncServer(b.context)

  a.settings.playlistBookmarks = [...a.settings.playlistBookmarks, bookmark('uploaded')]
  delayUpload = true
  await assert.rejects(a.actions.syncWithSyncServer(a.context))

  a.settings.playlistBookmarks = [...a.settings.playlistBookmarks, bookmark('unsent')]
  await a.actions.syncWithSyncServer(a.context)
  assert.deepEqual(ids(a.settings.playlistBookmarks), ['kept', 'unsent'])
  assert.deepEqual(ids(await privacy.decryptSyncDocument(
    server.collections.get('playlistBookmarks').payload, a.settings.syncServerPrivacyKey, collectionContext('playlistBookmarks')
  )), ['kept', 'unsent'])
})

for (const lost of [2, 5]) {
  test(`the first of ${lost} lost uploads based on the same revision can be the one the server saved`, async () => {
    const server = encryptedSyncServer({ writeReceipts: true })
    const b = fixture({ syncServerDeviceId: 'phone' }, { encrypted: true, respond: server.respond })
    let delayedUpload = null
    let lostUploads = 0
    const a = fixture({ syncServerDeviceId: 'desktop' }, {
      encrypted: true,
      respond: (url, options) => {
        if (lostUploads > 0 && options.method === 'PUT') {
          // The first reaches the server later, the others never do.
          if (lostUploads-- === lost) delayedUpload = () => server.respond(url, options)
          throw new TypeError('Failed to fetch')
        }
        return server.respond(url, options)
      },
    })
    const ids = list => Array.from(list, channel => channel.id).sort()
    const subscriptions = f => f.context.rootState.profiles.profileList[0].subscriptions
    await a.actions.syncWithSyncServer(a.context)

    subscriptions(a).push({ id: 'UC-here', name: 'Here' })
    lostUploads = lost
    for (let sync = 0; sync < lost; sync++) await assert.rejects(a.actions.syncWithSyncServer(a.context))
    await delayedUpload()

    await b.actions.syncWithSyncServer(b.context)
    b.context.rootState.profiles.profileList[0].subscriptions = subscriptions(b).filter(channel => channel.id !== 'UC-here')
    await b.actions.syncWithSyncServer(b.context)
    await a.actions.syncWithSyncServer(a.context)
    assert.deepEqual(ids(subscriptions(a)), ['private-channel'])
  })
}

test('turning sync off right after an upload keeps the baseline the server acknowledged', async () => {
  const server = encryptedSyncServer()
  let disableAfterUpload = false
  const f = fixture({}, {
    encrypted: true,
    respond: async (url, options) => {
      const response = await server.respond(url, options)
      if (disableAfterUpload && options.method === 'PUT') {
        disableAfterUpload = false
        f.settings.syncServerEnabled = false
      }
      return response
    },
  })
  await f.actions.syncWithSyncServer(f.context)
  f.context.rootState.profiles.profileList[0].subscriptions.push({ id: 'UC-uploaded', name: 'Uploaded' })
  disableAfterUpload = true
  assert.equal(await f.actions.syncWithSyncServer(f.context), null)
  assert.ok(JSON.parse(f.settings.syncServerSnapshot).subscriptions.includes('UC-uploaded'))
})

test('disconnecting while a cancelled sync saves its baselines leaves them cleared', async () => {
  const { respond } = encryptedSyncServer()
  let cancelUpload = null
  const f = fixture({}, {
    encrypted: true,
    browser: true,
    respond: (url, options) => {
      if (cancelUpload && options.method === 'PUT') {
        cancelUpload()
        cancelUpload = null
        throw new DOMException('Aborted', 'AbortError')
      }
      return respond(url, options)
    },
  })
  // Installs the listeners without contacting the server
  f.network.state = 'offline'
  await f.actions.initializeSyncServer(f.context)
  f.network.state = 'online'
  await f.actions.syncWithSyncServer(f.context)
  // Another device adds a subscription, which this sync downloads and applies.
  const b = fixture({ syncServerDeviceId: 'phone' }, { encrypted: true, respond })
  await b.actions.syncWithSyncServer(b.context)
  b.context.rootState.profiles.profileList[0].subscriptions.push({ id: 'UC-elsewhere', name: 'Elsewhere' })
  await b.actions.syncWithSyncServer(b.context)

  let release
  let disconnecting
  let savingBaselines
  const baselinesSaving = new Promise(resolve => { savingBaselines = resolve })
  const dispatch = f.context.dispatch
  f.context.dispatch = async (action, value, options) => {
    // The cancelled sync saves its baselines while the user disconnects.
    if (action === 'updateSyncServerSnapshot' && value !== '{}' && !disconnecting) {
      disconnecting = f.actions.disconnectSyncServer(f.context)
      const released = new Promise(resolve => { release = resolve })
      savingBaselines()
      await released
    }
    return dispatch(action, value, options)
  }
  f.context.rootState.profiles.profileList[0].subscriptions.push({ id: 'UC-here', name: 'Here' })
  cancelUpload = () => {
    f.network.ipBlockRecoveryRunning = true
    f.ipBlockRecoveryRunEvents.dispatchEvent(new Event('change'))
    f.network.ipBlockRecoveryRunning = false
  }
  const syncing = f.actions.syncWithSyncServer(f.context, { automatic: true })
  // Encrypting the upload runs on the thread pool, so wait for the save itself
  // rather than for a number of event loop turns.
  await Promise.race([baselinesSaving, syncing])
  assert.ok(release, 'the cancelled sync saves its baselines')
  release()
  assert.equal(await syncing, null)
  await disconnecting
  f.context.dispatch = dispatch
  assert.equal(f.settings.syncServerSnapshot, '{}')
})

test('a sync does not start when another window replaced the account it has not heard of yet', async () => {
  const f = fixture({}, {
    encrypted: true,
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: 'other-window-token' })
      .map(([_id, value]) => ({ _id, value })),
  })
  assert.equal(await f.actions.syncWithSyncServer(f.context), null)
  assert.deepEqual(f.requests, [])
})

test('a skipped expiry finishes the sync without signing out the session another window signed in with', async () => {
  // Another window signs in once this sync started.
  let reads = 0
  const f = fixture({}, {
    encrypted: true,
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: reads++ === 0 ? settings.syncServerToken : 'other-window-token' })
      .map(([_id, value]) => ({ _id, value })),
    respond: url => new URL(url).pathname === '/v1/encrypted_sync' ? new Response('{}', { status: 401 }) : undefined,
  })
  assert.equal(await f.actions.syncWithSyncServer(f.context), null)
  assert.equal(f.context.state.syncServerStatus, 'idle')
  assert.equal(f.settings.syncServerExpiredSession ?? '', '')
  assert.equal(f.settings.syncServerToken, 'saved-token')
})

test('a sync saves no baselines once another window signed out', async () => {
  // Another window signs out once this sync started, but its settings have not reached this window yet.
  let reads = 0
  const f = fixture({}, {
    encrypted: true,
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: reads++ === 0 ? settings.syncServerToken : '' })
      .map(([_id, value]) => ({ _id, value })),
  })
  assert.equal(await f.actions.syncWithSyncServer(f.context), null)
  assert.ok(f.requests.some(request => request.url.endsWith('/encrypted_sync/subscriptions')), 'the sync downloaded the collections')
  assert.equal(f.settings.syncServerSnapshot, '{}')
  assert.equal(f.settings.syncServerLastSyncAt, undefined)
})

test('a sync saves its baselines after another window changed the password twice', async () => {
  // The password changes save their tokens once this sync started, which has not heard of them yet.
  const digest = token => createHash('sha256').update(token).digest('hex')
  let reads = 0
  const f = fixture({}, {
    encrypted: true,
    settingsReader: settings => Object.entries(reads++ === 0
      ? settings
      : {
          ...settings,
          syncServerToken: 'third-token',
          syncServerTokenRotation: JSON.stringify([[digest('saved-token'), digest('second-token')], [digest('second-token'), digest('third-token')]]),
        })
      .map(([_id, value]) => ({ _id, value })),
  })
  assert.notEqual(await f.actions.syncWithSyncServer(f.context), null)
  assert.notEqual(f.settings.syncServerSnapshot, '{}')
  assert.ok(f.settings.syncServerLastSyncAt > 0)
})

test('password changes save which tokens they replaced, and save the new token also when that fails', async () => {
  const digest = token => createHash('sha256').update(token).digest('hex')
  const f = fixture({}, {
    respond: url => new URL(url).pathname === '/health' ? { capabilities: {} } : undefined,
  })
  // Left by another account, whose tokens no longer matter
  f.settings.syncServerTokenRotation = JSON.stringify([[digest('other-account-token'), digest('other-account-new-token')]])
  assert.equal(await f.actions.replaceSyncServerPasswordToken(f.context, { serverUrl: 'https://sync.example', previousToken: 'saved-token', token: 'second-token' }), true)
  assert.equal(await f.actions.replaceSyncServerPasswordToken(f.context, { serverUrl: 'https://sync.example', previousToken: 'second-token', token: 'third-token' }), true)
  assert.equal(f.settings.syncServerToken, 'third-token')
  assert.equal(f.settings.syncServerTokenRotation, JSON.stringify([[digest('saved-token'), digest('second-token')], [digest('second-token'), digest('third-token')]]))

  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'updateSyncServerTokenRotation' ? false : dispatch(action, value, options)
  // The server revoked the previous session.
  assert.equal(await f.actions.replaceSyncServerPasswordToken(f.context, { serverUrl: 'https://sync.example', previousToken: 'third-token', token: 'fourth-token' }), true)
  assert.equal(f.settings.syncServerToken, 'fourth-token')
})

test('a rejected earlier session does not sign out the one another window signed in with since', async () => {
  let savedToken = 'saved-token'
  const f = fixture({}, {
    encrypted: true,
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: savedToken })
      .map(([_id, value]) => ({ _id, value })),
    respond: url => new URL(url).pathname === '/v1/encrypted_sync' ? new Response('{}', { status: 401 }) : undefined,
  })
  // The sync reports the token the server rejected.
  await assert.rejects(f.actions.syncWithSyncServer(f.context), /session expired/)
  assert.deepEqual(f.dispatched.filter(([action]) => action === 'expireSyncServerSession'), [['expireSyncServerSession', 'saved-token']])
  assert.equal(f.settings.syncServerToken, '')

  // Signed in again
  f.settings.syncServerToken = 'saved-token'
  f.settings.syncServerExpiredSession = ''
  // Another window's sign-in is saved, but its settings have not reached this window yet.
  savedToken = 'other-window-token'
  await f.actions.expireSyncServerSession(f.context, 'saved-token')
  assert.equal(f.settings.syncServerToken, 'saved-token')
  assert.equal(f.settings.syncServerExpiredSession, '')

  savedToken = 'saved-token'
  await f.actions.expireSyncServerSession(f.context, 'saved-token')
  assert.equal(f.settings.syncServerToken, '')
  assert.equal(f.settings.syncServerExpiredSession, JSON.stringify(['https://sync.example', 'alice']))
})

test('a sign-in writes nothing and ends its session when another window signed in meanwhile', async () => {
  const f = fixture({ syncServerUrl: '', syncServerUsername: '', syncServerToken: '', syncServerPrivacyMode: 'unknown', syncServerPrivacyKey: '', syncServerPrivacySalt: '' }, {
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: 'other-window-token' })
      .map(([_id, value]) => ({ _id, value })),
    respond: url => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { account_sessions: 1 } }
      if (path === '/v1/account/sessions') return { sessions: [{ id: 'other-login' }, { id: 'refused-login', current: true }] }
      if (path.startsWith('/v1/account/sessions/')) return new Response(null, { status: 204 })
    },
  })
  const saved = { ...f.settings }
  await assert.rejects(f.actions.authenticateSyncServer(f.context, credentials), /Account Changed Elsewhere/)
  assert.ok(f.requests.some(request => request.url.endsWith('/account/login')), 'the server signed it in')
  assert.deepEqual(f.settings, saved)
  assert.deepEqual(f.requests.filter(request => request.method === 'DELETE').map(request => new URL(request.url).pathname), ['/v1/account/sessions/refused-login'])
})

test('disconnecting after a session ended keeps the account another window signed in with since', async () => {
  let savedToken = 'other-window-token'
  const f = fixture({ syncServerSnapshot: JSON.stringify({ subscriptions: ['UC-kept'] }) }, {
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: savedToken })
      .map(([_id, value]) => ({ _id, value })),
  })
  const saved = { ...f.settings }
  await f.actions.disconnectSyncServer(f.context, { token: 'saved-token' })
  assert.deepEqual(f.settings, saved)
  assert.equal(f.dispatched.at(-1)[0], 'startSyncServerAutoSync', 'this window keeps syncing')

  // A session another window signed in with and that expired since keeps its account for signing in again.
  savedToken = ''
  await f.actions.disconnectSyncServer(f.context, { token: 'saved-token' })
  assert.deepEqual(f.settings, saved)

  savedToken = 'saved-token'
  await f.actions.disconnectSyncServer(f.context, { token: 'saved-token' })
  assert.equal(f.settings.syncServerToken, '')
  assert.equal(f.settings.syncServerSnapshot, '{}')
})

test('a sign-in while connected writes nothing when it cannot sign the earlier account out', async () => {
  const snapshot = JSON.stringify({ subscriptions: ['UC-kept'] })
  const f = fixture({ syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '', syncServerSnapshot: snapshot })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'replaceSyncServerToken' ? Promise.resolve(false) : dispatch(action, value, options)
  await assert.rejects(f.actions.authenticateSyncServer(f.context, { ...credentials, username: 'bob' }), /Could not save the sign-in on this device/)
  assert.equal(f.settings.syncServerSnapshot, snapshot)
  assert.equal(f.settings.syncServerUsername, 'alice')
  assert.equal(f.settings.syncServerToken, 'saved-token')
})

const confirmedDeletion = { password: 'account-password', account: { url: 'https://sync.example', username: 'alice', token: 'saved-token' } }

test('deleting the account signs out only the session that deleted it', async () => {
  const f = fixture({}, {
    respond: url => new URL(url).pathname === '/v1/account/delete' ? new Response(null, { status: 204 }) : undefined,
  })
  await f.actions.deleteSyncServerAccount(f.context, confirmedDeletion)
  // Another window's sign-in since stays, see `disconnectSyncServer`.
  assert.deepEqual(JSON.parse(JSON.stringify(f.dispatched.filter(([action]) => action === 'disconnectSyncServer'))), [['disconnectSyncServer', {
    token: 'saved-token', account: confirmedDeletion.account, deleted: true,
  }]])
})

test('a deletion interrupted by a lost connection keeps the account, and a retry signs out once the server says it is gone', async () => {
  let interrupt = true
  const f = fixture({ syncServerSnapshot: JSON.stringify({ subscriptions: ['UC-kept'] }) }, {
    browser: true,
    respond: url => {
      if (new URL(url).pathname !== '/v1/account/delete') return
      if (!interrupt) return new Response("account doesn't exist", { status: 404 })
      f.network.state = 'offline'
      f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'offline' }))
      throw new TypeError('Failed to fetch')
    },
  })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value) => action === 'disconnectSyncServer'
    ? f.actions.disconnectSyncServer(f.context, value)
    : dispatch(action, value)
  await f.actions.initializeSyncServer(f.context)
  const saved = { ...f.settings }

  assert.equal(await f.actions.deleteSyncServerAccount(f.context, confirmedDeletion), null)
  assert.deepEqual(f.settings, saved)

  interrupt = false
  assert.notEqual(await f.actions.deleteSyncServerAccount(f.context, confirmedDeletion), null)
  assert.equal(f.settings.syncServerToken, '')
  assert.equal(f.settings.syncServerUsername, '')
  assert.equal(f.settings.syncServerPrivacyKey, '')
  assert.equal(f.settings.syncServerSnapshot, '{}')
})

for (const [change, settings] of [
  ['another server', { syncServerUrl: 'https://other.example' }],
  ['another user', { syncServerUsername: 'carol' }],
  ['a new account of the same name', {}],
]) {
  test(`a confirmed deletion sends nothing once another window signed in to ${change}`, async () => {
    const f = fixture({ ...settings, syncServerToken: 'other-window-token' })
    await assert.rejects(f.actions.deleteSyncServerAccount(f.context, confirmedDeletion), /Account Changed Elsewhere/)
    await assert.rejects(f.actions.deleteSyncServerOidcAccount(f.context, confirmedDeletion.account), /Account Changed Elsewhere/)
    assert.deepEqual(f.requests, [])
  })
}

test('a sync address without a scheme uses HTTPS, never HTTP', () => {
  const { normalizeSyncServerUrl } = fixture()
  for (const [address, expected] of [
    [' sync.example ', 'https://sync.example'],
    ['localhost:8080/v1', 'https://localhost:8080'],
    ['http://192.168.1.5:8080', 'http://192.168.1.5:8080'],
  ]) assert.equal(normalizeSyncServerUrl(address), expected)
  for (const address of ['', 'ftp://sync.example', 'https://', 'sync.example:8080@other.example']) assert.throws(() => normalizeSyncServerUrl(address))
})

test('a pairing that cannot sign the earlier account out ends the session it was given', async () => {
  const f = fixture({}, {
    respond: url => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { account_sessions: 1 } }
      if (path === '/v1/account/sessions') return { sessions: [{ id: 'paired-login', current: true }] }
      if (path.startsWith('/v1/account/sessions/')) return new Response(null, { status: 204 })
    },
  })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'replaceSyncServerToken' ? Promise.resolve(false) : dispatch(action, value, options)
  await assert.rejects(f.actions.completeSyncServerPairing(f.context, {
    serverUrl: 'https://sync.example',
    username: 'bob',
    token: 'paired-token',
    privacyKey: Buffer.alloc(32, 3).toString('base64'),
    privacySalt: Buffer.alloc(16, 4).toString('base64'),
    deviceId: 'device',
    deviceName: 'Laptop',
  }), /Could not save the sign-in on this device/)
  assert.equal(f.settings.syncServerUsername, 'alice')
  assert.deepEqual(f.requests.filter(request => request.method === 'DELETE').map(request => new URL(request.url).pathname), ['/v1/account/sessions/paired-login'])
})

test('a sign-in whose baseline reset fails keeps them with the account they belong to', async () => {
  const snapshot = JSON.stringify({ subscriptions: ['UC-alice'] })
  const f = fixture({ syncServerToken: '', syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '', syncServerSnapshot: snapshot, syncServerExpiredSession: JSON.stringify(['https://sync.example', 'alice']) })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'updateSyncServerSnapshot' ? Promise.resolve(false) : dispatch(action, value, options)
  await assert.rejects(f.actions.authenticateSyncServer(f.context, { ...credentials, username: 'bob' }), /Could not save the sign-in on this device/)
  // A retry as the other account doesn't resume these baselines.
  assert.equal(f.settings.syncServerUsername, 'alice')
  assert.equal(f.settings.syncServerSnapshot, snapshot)
})

test('a sign-in to another account that reset the baselines resumes nothing later', async () => {
  const f = fixture({ syncServerToken: '', syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '', syncServerLastSyncAt: 5, syncServerExpiredSession: JSON.stringify(['https://sync.example', 'alice']) })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'updateSyncServerLastSyncAt' ? Promise.resolve(false) : dispatch(action, value, options)
  await assert.rejects(f.actions.authenticateSyncServer(f.context, { ...credentials, username: 'bob' }), /Could not save the sign-in on this device/)
  assert.equal(f.settings.syncServerExpiredSession, '')
})

test('a sign-in whose account fields could not be saved does not save its token', async () => {
  const f = fixture({ syncServerToken: '', syncServerPrivacyMode: 'unknown', syncServerPrivacyKey: '' })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'updateSyncServerSnapshot' ? Promise.resolve(false) : dispatch(action, value, options)
  await assert.rejects(f.actions.authenticateSyncServer(f.context, { ...credentials, username: 'bob' }), /Could not save the sign-in on this device/)
  assert.equal(f.settings.syncServerToken, '')
})

test('a pairing whose sign-in could not be saved fails and ends the session it was given', async () => {
  const f = fixture({ syncServerToken: '' }, {
    respond: url => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { account_sessions: 1 } }
      if (path === '/v1/account/sessions') return { sessions: [{ id: 'paired-login', current: true }] }
      if (path.startsWith('/v1/account/sessions/')) return new Response(null, { status: 204 })
    },
  })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'replaceSyncServerToken' ? Promise.resolve(false) : dispatch(action, value, options)
  await assert.rejects(f.actions.completeSyncServerPairing(f.context, {
    serverUrl: 'https://sync.example',
    username: 'bob',
    token: 'paired-token',
    privacyKey: Buffer.alloc(32, 3).toString('base64'),
    privacySalt: Buffer.alloc(16, 4).toString('base64'),
    deviceId: 'device',
    deviceName: 'Laptop',
  }), /Could not save the sign-in on this device/)
  assert.deepEqual(f.requests.filter(request => request.method === 'DELETE').map(request => new URL(request.url).pathname), ['/v1/account/sessions/paired-login'])
})

for (const savedToken of ['', 'other-window-token']) {
  test(`a deleted account goes ${savedToken ? 'after another window signed in to it again' : 'even after its session expired'}, but another account stays`, async () => {
    let savedUsername = 'alice'
    const f = fixture({ syncServerSnapshot: JSON.stringify({ subscriptions: ['UC-deleted'] }) }, {
      settingsReader: settings => Object.entries({ ...settings, syncServerToken: savedToken, syncServerUsername: savedUsername })
        .map(([_id, value]) => ({ _id, value })),
    })
    const account = { url: 'https://sync.example', username: 'alice' }
    // Another account signed in and expired meanwhile.
    savedUsername = 'carol'
    assert.equal(await f.actions.disconnectSyncServer(f.context, { token: 'saved-token', account, deleted: true }), false)
    assert.equal(f.settings.syncServerUsername, 'alice')

    savedUsername = 'alice'
    assert.equal(await f.actions.disconnectSyncServer(f.context, { token: 'saved-token', account, deleted: true }), true)
    assert.equal(f.settings.syncServerSnapshot, '{}')
    assert.equal(f.settings.syncServerUsername, '')
  })
}

test('revoking this session disconnects also after another window expired it, but keeps a new sign-in', async () => {
  let savedToken = 'other-window-token'
  const f = fixture({ syncServerSnapshot: JSON.stringify({ subscriptions: ['UC-kept'] }) }, {
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: savedToken })
      .map(([_id, value]) => ({ _id, value })),
  })
  const ended = { token: 'saved-token', account: { url: 'https://sync.example', username: 'alice' } }
  assert.equal(await f.actions.disconnectSyncServer(f.context, ended), false)
  assert.equal(f.settings.syncServerUsername, 'alice')

  savedToken = ''
  assert.equal(await f.actions.disconnectSyncServer(f.context, ended), true)
  assert.equal(f.settings.syncServerSnapshot, '{}')
})

test('deleting the account clears it also when clearing its token could not be saved', async () => {
  const f = fixture({ syncServerSnapshot: JSON.stringify({ subscriptions: ['UC-deleted'] }) })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'replaceSyncServerToken' ? Promise.resolve(false) : dispatch(action, value, options)
  assert.equal(await f.actions.disconnectSyncServer(f.context, {
    token: 'saved-token', account: { url: 'https://sync.example', username: 'alice' }, deleted: true,
  }), true)
  assert.equal(f.settings.syncServerSnapshot, '{}')
  assert.equal(f.settings.syncServerPrivacyKey, '')
})

test('a password change saves its new token only while the session that changed it is saved', async () => {
  let savedToken = 'other-window-token'
  const f = fixture({}, {
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: savedToken })
      .map(([_id, value]) => ({ _id, value })),
    respond: url => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { account_sessions: 1 } }
      if (path === '/v1/account/sessions') return { sessions: [{ id: 'new-password-login', current: true }] }
      if (path.startsWith('/v1/account/sessions/')) return new Response(null, { status: 204 })
    },
  })
  const change = { serverUrl: 'https://sync.example', previousToken: 'saved-token', token: 'new-password-token' }
  assert.equal(await f.actions.replaceSyncServerPasswordToken(f.context, change), false)
  assert.equal(f.settings.syncServerToken, 'saved-token')
  assert.deepEqual(f.requests.filter(request => request.method === 'DELETE').map(request => new URL(request.url).pathname), ['/v1/account/sessions/new-password-login'])

  savedToken = 'saved-token'
  assert.equal(await f.actions.replaceSyncServerPasswordToken(f.context, change), true)
  assert.equal(f.settings.syncServerToken, 'new-password-token')
})

test('revoking this session clears it also when clearing its token could not be saved', async () => {
  const f = fixture({ syncServerSnapshot: JSON.stringify({ subscriptions: ['UC-revoked'] }) })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'replaceSyncServerToken' ? Promise.resolve(false) : dispatch(action, value, options)
  assert.equal(await f.actions.disconnectSyncServer(f.context, {
    token: 'saved-token', account: { url: 'https://sync.example', username: 'alice' }, revoked: true,
  }), true)
  assert.equal(f.settings.syncServerSnapshot, '{}')
  assert.equal(f.settings.syncServerPrivacyKey, '')
})

test('deleting the account finishes when another window signed in to another account meanwhile', async () => {
  const f = fixture({}, {
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: 'other-window-token', syncServerUsername: 'carol' })
      .map(([_id, value]) => ({ _id, value })),
    respond: url => new URL(url).pathname === '/v1/account/delete' ? new Response(null, { status: 204 }) : undefined,
  })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'disconnectSyncServer'
    ? f.actions.disconnectSyncServer(f.context, value)
    : dispatch(action, value, options)
  await f.actions.deleteSyncServerAccount(f.context, confirmedDeletion)
  assert.equal(f.context.state.syncServerStatus, 'idle')
  assert.equal(f.settings.syncServerUsername, 'alice')
})

for (const replacedElsewhere of [false, true]) {
  test(`signing in again after an expiry ${replacedElsewhere ? 'resets the baselines when another account expired in another window meanwhile' : 'resumes the baselines of the account it expired'}`, async () => {
    const server = encryptedSyncServer()
    let savedRecord
    const f = fixture({}, {
      encrypted: true,
      respond: server.respond,
      settingsReader: settings => Object.entries({ ...settings, ...(savedRecord === undefined ? {} : { syncServerExpiredSession: savedRecord }) })
        .map(([_id, value]) => ({ _id, value })),
    })
    await f.actions.syncWithSyncServer(f.context)
    await f.actions.expireSyncServerSession(f.context, 'saved-token')
    // Another window signed in to another account, and that session expired too.
    if (replacedElsewhere) savedRecord = JSON.stringify(['https://sync.example', 'carol'])
    await f.actions.authenticateSyncServer(f.context, { ...credentials, privacyPassphrase: undefined })
    const resets = f.dispatched.some(([action, value]) => action === 'updateSyncServerSnapshot' && value === '{}')
    assert.equal(resets, replacedElsewhere)
  })
}

test('a disconnect that could not clear the privacy key is reported as unfinished', async () => {
  const f = fixture()
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'updateSyncServerPrivacyKey'
    ? false
    : dispatch(action, value, options)
  await assert.rejects(f.actions.disconnectSyncServer(f.context), /Could not sign out of sync/)
  assert.equal(f.settings.syncServerToken, '')
  assert.equal(f.settings.syncServerUsername, '')
})

test('starting finishes a disconnect that stopped after signing out', async () => {
  const f = fixture({ syncServerToken: '', syncServerUsername: '', syncServerSnapshot: JSON.stringify({ subscriptions: ['UC-left'] }) })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'disconnectSyncServer'
    ? f.actions.disconnectSyncServer(f.context, value)
    : dispatch(action, value, options)
  await f.actions.initializeSyncServer(f.context)
  assert.equal(f.settings.syncServerPrivacyKey, '')
  assert.equal(f.settings.syncServerPrivacyMode, 'unknown')
  assert.equal(f.settings.syncServerSnapshot, '{}')
  assert.equal(f.requests.length, 0)
})

test('starting keeps an account another window signed in to before it could finish a disconnect', async () => {
  const f = fixture({ syncServerToken: '', syncServerUsername: '' }, {
    // Saved by the other window, which this one has not heard of yet
    settingsReader: settings => Object.entries({ ...settings, syncServerToken: 'other-token', syncServerUsername: 'bob' })
      .map(([_id, value]) => ({ _id, value })),
  })
  const key = f.settings.syncServerPrivacyKey
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'disconnectSyncServer'
    ? f.actions.disconnectSyncServer(f.context, value)
    : dispatch(action, value, options)
  await f.actions.initializeSyncServer(f.context)
  assert.equal(f.settings.syncServerPrivacyKey, key)
  assert.equal(f.settings.syncServerPrivacyMode, 'enhanced')
})

test('starting keeps an expired session to sign in again', async () => {
  const f = fixture({ syncServerToken: '', syncServerExpiredSession: JSON.stringify(['https://sync.example', 'alice']) })
  const key = f.settings.syncServerPrivacyKey
  await f.actions.initializeSyncServer(f.context)
  assert.equal(f.settings.syncServerPrivacyKey, key)
  assert.equal(f.settings.syncServerUsername, 'alice')
})

test('a disconnect whose sign-out could not be saved keeps the baselines of the signed-in account', async () => {
  const snapshot = JSON.stringify({ subscriptions: ['UC-kept'] })
  const f = fixture({ syncServerSnapshot: snapshot })
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value, options) => action === 'replaceSyncServerToken' ? Promise.resolve(false) : dispatch(action, value, options)
  await assert.rejects(f.actions.disconnectSyncServer(f.context), /Could not sign out of sync/)
  assert.equal(f.settings.syncServerSnapshot, snapshot)
  assert.equal(f.settings.syncServerUsername, 'alice')
})

test('disconnecting does not wait for a sync the startup hold blocks', async () => {
  let releaseHold
  const held = new Promise(resolve => { releaseHold = resolve })
  let holding = true
  const f = fixture({}, { encrypted: true, syncServerHold: () => holding ? held : undefined })
  // Sync now waits for the restored-device check, which has not finished yet.
  const syncing = f.actions.syncWithSyncServer(f.context)
  for (let i = 0; i < 20; i++) await Promise.resolve()
  let disconnected = false
  const disconnecting = f.actions.disconnectSyncServer(f.context).then(() => { disconnected = true })
  for (let i = 0; i < 1000 && !disconnected; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(disconnected, true, 'disconnecting finishes while the hold lasts')
  holding = false
  releaseHold()
  assert.equal(await syncing, null, 'the held sync finds the account gone')
  await disconnecting
  assert.equal(f.requests.length, 0)
  assert.equal(f.settings.syncServerSnapshot, '{}')
})

test('a sync requested for one account does not sync another that signed in while it waited', async () => {
  let releaseHold
  let holding = true
  const held = new Promise(resolve => { releaseHold = resolve })
  const f = fixture({}, { encrypted: true, syncServerHold: () => holding ? held : undefined })
  const syncing = f.actions.syncWithSyncServer(f.context)
  for (let i = 0; i < 20; i++) await Promise.resolve()
  // Another window signs in to another account meanwhile.
  f.settings.syncServerToken = 'replacement-token'
  holding = false
  releaseHold()
  assert.equal(await syncing, null)
  assert.equal(f.requests.length, 0)
})

test('an encrypted sync whose second profile fails to save keeps the download the main profile saved in the baseline', async () => {
  const { collections, respond } = encryptedSyncServer()
  const a = fixture({ syncServerDeviceId: 'desktop' }, { encrypted: true, respond })
  const b = fixture({ syncServerDeviceId: 'phone' }, { encrypted: true, respond })
  const profiles = a.context.rootState.profiles.profileList
  const ids = list => Array.from(list, channel => channel.id).sort()
  const remote = async () => ids(await privacy.decryptSyncDocument(
    collections.get('subscriptions').payload, a.settings.syncServerPrivacyKey, collectionContext('subscriptions')
  ))
  profiles.push({ _id: 'second', subscriptions: [{ id: 'UC-gone', name: 'Gone' }] })
  profiles[0].subscriptions.push({ id: 'UC-gone', name: 'Gone' })
  await a.actions.syncWithSyncServer(a.context)
  await b.actions.syncWithSyncServer(b.context)

  // Another device swaps a subscription. The second profile then fails to save.
  b.context.rootState.profiles.profileList[0].subscriptions = [
    ...b.context.rootState.profiles.profileList[0].subscriptions.filter(channel => channel.id !== 'UC-gone'),
    { id: 'UC-new', name: 'New' },
  ]
  await b.actions.syncWithSyncServer(b.context)
  const dispatch = a.context.dispatch
  a.context.dispatch = async (action, value, options) => {
    if (action === 'updateProfileSubscriptionsFromSync' && value.profileId === 'second') throw new Error('Database write failed')
    return dispatch(action, value, options)
  }
  await assert.rejects(a.actions.syncWithSyncServer(a.context), /Database write failed/)
  a.context.dispatch = dispatch
  assert.deepEqual(ids(profiles[0].subscriptions), ['UC-new', 'private-channel'])

  // Meanwhile, the other device removes what it added.
  b.context.rootState.profiles.profileList[0].subscriptions = b.context.rootState.profiles.profileList[0].subscriptions
    .filter(channel => channel.id !== 'UC-new')
  await b.actions.syncWithSyncServer(b.context)

  await a.actions.syncWithSyncServer(a.context)
  assert.deepEqual(await remote(), ['private-channel'])
  assert.deepEqual(ids(profiles[0].subscriptions), ['private-channel'])
})

test('an encrypted conflict retry whose second profile fails to save keeps the retry download in the baseline', async () => {
  const server = encryptedSyncServer()
  const { collections } = server
  let conflict = null
  const respond = async (url, options) => {
    if (conflict && options.method === 'PUT' && url.endsWith('/subscriptions')) {
      const beforeUpload = conflict
      conflict = null
      // Another device changes the subscriptions before this upload arrives.
      await beforeUpload()
      return new Response('{}', { status: 409 })
    }
    return server.respond(url, options)
  }
  const a = fixture({ syncServerDeviceId: 'desktop' }, { encrypted: true, respond })
  const b = fixture({ syncServerDeviceId: 'phone' }, { encrypted: true, respond })
  const profiles = a.context.rootState.profiles.profileList
  const phone = () => b.context.rootState.profiles.profileList[0]
  const ids = list => Array.from(list, channel => channel.id).sort()
  const remote = async () => ids(await privacy.decryptSyncDocument(
    collections.get('subscriptions').payload, a.settings.syncServerPrivacyKey, collectionContext('subscriptions')
  ))
  profiles.push({ _id: 'second', subscriptions: [{ id: 'UC-gone', name: 'Gone' }] })
  profiles[0].subscriptions.push({ id: 'UC-gone', name: 'Gone' })
  await a.actions.syncWithSyncServer(a.context)
  await b.actions.syncWithSyncServer(b.context)

  const dispatch = a.context.dispatch
  let retrying = false
  a.context.dispatch = async (action, value, options) => {
    if (retrying && action === 'updateProfileSubscriptionsFromSync' && value.profileId === 'second') throw new Error('Database write failed')
    return dispatch(action, value, options)
  }
  conflict = async () => {
    phone().subscriptions = [...phone().subscriptions.filter(channel => channel.id !== 'UC-gone'), { id: 'UC-new', name: 'New' }]
    await b.actions.syncWithSyncServer(b.context)
    // The retry saves the main profile, then fails to save the second one.
    retrying = true
  }
  profiles[0].subscriptions.push({ id: 'UC-here', name: 'Here' })
  await assert.rejects(a.actions.syncWithSyncServer(a.context), /Database write failed/)
  a.context.dispatch = dispatch
  assert.equal(conflict, null, 'the upload conflicted')
  assert.deepEqual(ids(profiles[0].subscriptions), ['UC-here', 'UC-new', 'private-channel'])

  // Meanwhile, the other device removes what it added.
  phone().subscriptions = phone().subscriptions.filter(channel => channel.id !== 'UC-new')
  await b.actions.syncWithSyncServer(b.context)

  await a.actions.syncWithSyncServer(a.context)
  assert.deepEqual(await remote(), ['UC-here', 'private-channel'])
  assert.deepEqual(ids(profiles[0].subscriptions), ['UC-here', 'private-channel'])
})

test('a legacy sync cancelled while retrying another profile keeps the merge the main profile saved as the baseline', async () => {
  const remote = new Map([['private-channel', { id: 'private-channel', name: 'Private subscription' }]])
  let cancelRetry = null
  let reads = 0
  const f = fixture({ syncServerPrivacyMode: 'legacy', syncServerPrivacyKey: '' }, {
    browser: true,
    respond: (url, options) => {
      const path = new URL(url).pathname
      if (!/\/subscriptions\/(bulk|[^/]*)$/.test(path) || path.includes('/groups')) return
      if (options.method === 'PUT') {
        for (const channel of [JSON.parse(options.body)].flat()) remote.set(channel.id, channel)
        return {}
      }
      if (options.method === 'DELETE') {
        remote.delete(decodeURIComponent(path.split('/').at(-1)))
        return {}
      }
      if (cancelRetry && ++reads === 2) {
        cancelRetry()
        cancelRetry = null
        throw new DOMException('Aborted', 'AbortError')
      }
      return [...remote.values()]
    },
  })
  const profiles = f.context.rootState.profiles.profileList
  const ids = list => Array.from(list, channel => channel.id).sort()
  profiles.push({ _id: 'second', subscriptions: [{ id: 'UC-gone', name: 'Gone' }] })
  profiles[0].subscriptions.push({ id: 'UC-gone', name: 'Gone' })
  // Installs the listeners without contacting the server
  f.network.state = 'offline'
  await f.actions.initializeSyncServer(f.context)
  f.network.state = 'online'
  await f.actions.syncWithSyncServer(f.context)
  assert.deepEqual([...remote.keys()].sort(), ['UC-gone', 'private-channel'])

  // Another device swaps a subscription. While the main profile saves the
  // merge, the second profile changes, so its save is rejected and retried.
  remote.delete('UC-gone')
  remote.set('UC-new', { id: 'UC-new', name: 'New' })
  const dispatch = f.context.dispatch
  f.context.dispatch = async (action, value, options) => {
    const saved = await dispatch(action, value, options)
    if (action === 'updateProfileSubscriptionsFromSync' && value.profileId === 'main') {
      profiles[1].subscriptions = []
    }
    return saved
  }
  // A recovery run cancels the retry.
  cancelRetry = () => {
    f.network.ipBlockRecoveryRunning = true
    f.ipBlockRecoveryRunEvents.dispatchEvent(new Event('change'))
  }
  assert.equal(await f.actions.syncWithSyncServer(f.context, { automatic: true }), null)
  assert.equal(cancelRetry, null, 'the run cancels the retry')
  f.context.dispatch = dispatch
  f.network.ipBlockRecoveryRunning = false
  assert.deepEqual(ids(profiles[0].subscriptions), ['UC-new', 'private-channel'])

  // Meanwhile, the other device removes what it added.
  remote.delete('UC-new')
  await f.actions.syncWithSyncServer(f.context)
  assert.deepEqual([...remote.keys()], ['private-channel'])
  assert.deepEqual(ids(profiles[0].subscriptions), ['private-channel'])
})

for (const [scenario, desktopKeys, phoneKeys] of [
  ['different setting orders', ['autoplayVideos', 'baseTheme'], ['baseTheme', 'autoplayVideos']],
  ['different enabled settings', ['baseTheme', 'autoplayVideos'], ['autoplayVideos']],
  ['different theme defaults and orders', ['autoplayVideos'], ['autoplayVideos']],
]) {
  test(`two devices with ${scenario} settle after live notifications`, async () => {
    const collections = new Map()
    const writes = []
    const documents = []
    const respond = async (url, options) => {
      const path = new URL(url).pathname
      if (path === '/health') return { capabilities: { encrypted_sync: 1, live_sync: 1 } }
      if (path === '/v1/encrypted_sync') {
        return {
          collections: [...collections].map(([collection, entry]) => ({ collection, revision: entry.revision })),
          legacy_data: false,
        }
      }
      if (path === '/v1/encrypted_sync/events') return []
      if (path.startsWith('/v1/encrypted_sync/')) {
        const collection = path.split('/').at(-1)
        if (options.method === 'PUT') {
          const body = JSON.parse(options.body)
          writes.push(collection)
          documents.push(await privacy.decryptSyncDocument(body.payload, Buffer.alloc(32, 1).toString('base64'), collectionContext(collection)))
          collections.set(collection, { revision: body.revision + 1, payload: body.payload })
        }
        return collections.get(collection) ?? { revision: 0, payload: null }
      }
    }
    const settings = { syncServerSyncSubscriptions: false, syncServerSyncSettings: true, autoplayVideos: true, baseTheme: 'dark' }
    const a = fixture({ ...settings, syncServerDeviceId: 'desktop' }, { encrypted: true, respond, syncableSettingKeys: desktopKeys })
    const b = fixture({ ...settings, syncServerDeviceId: 'phone' }, { encrypted: true, respond, syncableSettingKeys: phoneKeys })
    if (scenario === 'different theme defaults and orders') {
      const themes = normalizeCustomThemes([
        { ...DEFAULT_CUSTOM_THEME, id: 'youtube', name: 'YouTube Web Dark' },
        { ...DEFAULT_CUSTOM_THEME, id: 'd3sox', name: 'D3SOX' },
      ])
      const phoneThemes = structuredClone(themes)
      for (const theme of phoneThemes) {
        delete theme.colors.watchedThumbnailOverlay
        delete theme.colors.thumbnailBadgeBackground
        delete theme.blurs.thumbnailBadgeBackground
      }
      const received = { key: CUSTOM_THEMES_SYNC_KEY, value: phoneThemes, updatedAt: 10 }
      collections.set('settings', {
        revision: 1,
        payload: await privacy.encryptSyncDocument([received], a.settings.syncServerPrivacyKey, a.settings.syncServerPrivacySalt, collectionContext('settings')),
      })
      for (const f of [a, b]) {
        f.settings.syncServerSnapshot = JSON.stringify({ settings: { [CUSTOM_THEMES_SYNC_KEY]: received } })
        f.settings.syncServerSettingUpdatedAt = { [CUSTOM_THEMES_SYNC_KEY]: 20 }
      }
      // Existing devices can have equivalent snapshots serialized differently
      // at the same edit time. Neither snapshot should overwrite the server.
      b.settings.syncServerSnapshot = JSON.stringify({
        settings: { [CUSTOM_THEMES_SYNC_KEY]: { ...received, value: themes } },
      })
      a.context.rootState.utils.customThemes = [...themes].reverse()
      b.context.rootState.utils.customThemes = phoneThemes
    }
    await a.actions.syncWithSyncServer(a.context)
    await b.actions.syncWithSyncServer(b.context)
    // A peer can serialize the same entries in another order. Do not echo it.
    const saved = collections.get('settings')
    const reordered = (await privacy.decryptSyncDocument(saved.payload, a.settings.syncServerPrivacyKey, collectionContext('settings'))).reverse()
    collections.set('settings', {
      revision: saved.revision + 1,
      payload: await privacy.encryptSyncDocument(reordered, a.settings.syncServerPrivacyKey, a.settings.syncServerPrivacySalt, collectionContext('settings')),
    })
    writes.length = 0
    for (let notification = 0; notification < 4; notification++) {
      // Force periodic merges too: cached live notifications alone skip local comparison.
      await a.actions.syncWithSyncServer(a.context, { automatic: true })
      await b.actions.syncWithSyncServer(b.context, { automatic: true })
    }
    const sorted = document => [...document].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    for (const document of documents) assert.deepEqual(sorted(document), sorted(documents[0]))
    assert.deepEqual(writes, [])
    a.settings.autoplayVideos = false
    a.settings.syncServerSettingUpdatedAt = { autoplayVideos: Date.now() + 1000 }
    await a.actions.syncWithSyncServer(a.context, { automatic: true })
    await b.actions.syncWithSyncServer(b.context, { automatic: true, remoteOnly: true })
    await a.actions.syncWithSyncServer(a.context, { automatic: true, remoteOnly: true })
    await b.actions.syncWithSyncServer(b.context, { automatic: true, remoteOnly: true })
    assert.equal(b.settings.autoplayVideos, false)
    assert.deepEqual(writes, ['settings'])
  })
}

test('a user edit during remote collection application schedules a follow-up upload', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = liveFixture({ syncServerSyncSettings: true, autoplayVideos: true })
  f.context.rootState.syncServer = f.context.state
  await f.actions.syncWithSyncServer(f.context)
  const remote = await privacy.decryptSyncDocument(f.collections.get('settings').payload, f.settings.syncServerPrivacyKey, collectionContext('settings'))
  const entry = remote.find(entry => entry.key === 'autoplayVideos')
  entry.value = false
  entry.updatedAt = Date.now() + 1000
  f.collections.set('settings', { revision: 2, payload: await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('settings')) })
  let releaseRemote
  let reachedRemote
  const blocked = new Promise(resolve => { releaseRemote = resolve })
  const reached = new Promise(resolve => { reachedRemote = resolve })
  const dispatch = f.context.dispatch
  f.context.dispatch = async (...args) => {
    const result = await dispatch(...args)
    if (args[0] === 'updateAutoplayVideos') {
      reachedRemote()
      await blocked
    }
    return result
  }
  const syncing = f.actions.syncWithSyncServer(f.context, { automatic: true, remoteOnly: true })
  await reached
  try {
    f.settings.autoplayVideos = true
    f.settings.syncServerSettingUpdatedAt = { autoplayVideos: entry.updatedAt + 1000 }
    f.actions.scheduleSyncServer(f.context, 'settings')
  } finally {
    releaseRemote()
    await syncing
  }
  f.requests.length = 0
  t.mock.timers.tick(1500)
  assert.ok(f.dispatched.some(([action, options]) => action === 'syncWithSyncServer' && options.automatic && !options.remoteOnly))
  await f.actions.syncWithSyncServer(f.context, { automatic: true })
  assert.ok(f.requests.some(request => request.method === 'PUT' && request.url.endsWith('/encrypted_sync/settings')))
  const saved = await privacy.decryptSyncDocument(f.collections.get('settings').payload, f.settings.syncServerPrivacyKey, collectionContext('settings'))
  assert.equal(saved.find(entry => entry.key === 'autoplayVideos').value, true)
})

test('a non-sync operation does not leave a stale follow-up sync request', async () => {
  const f = liveFixture({ syncServerSyncSettings: true, autoplayVideos: true })
  f.context.rootState.syncServer = f.context.state
  f.context.commit('setSyncServerStatus', 'syncing')
  f.actions.scheduleSyncServer(f.context, 'settings')
  f.context.commit('setSyncServerStatus', 'idle')
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.dispatched.some(([action]) => action === 'scheduleSyncServer'), false)
})

for (const syncServerPrivacyMode of ['enhanced', 'legacy']) {
  test(`manual sync rejects an encryption downgrade with a saved key in ${syncServerPrivacyMode} mode`, async () => {
    const f = fixture({ syncServerPrivacyMode })
    await assert.rejects(f.actions.syncWithSyncServer(f.context), /server no longer supports it/)
    assert.ok(f.requests.every(request => request.url.endsWith('/health')))
  })
}

test('activity refresh shares an in-flight download and retries after failure', async () => {
  let fail = true
  let release
  let pending = new Promise(resolve => { release = resolve })
  const f = fixture({}, {
    encrypted: true,
    respond: async url => {
      if (new URL(url).pathname !== '/v1/encrypted_sync/events') return
      await pending
      if (fail) throw new Error('Activity unavailable')
      return []
    }
  })
  const first = f.actions.refreshSyncServerEvents(f.context)
  const second = f.actions.refreshSyncServerEvents(f.context)
  const settled = Promise.allSettled([first, second])
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.requests.length, 1)
  release()
  assert.ok((await settled).every(result => result.status === 'rejected'))
  fail = false
  pending = Promise.resolve()
  await f.actions.refreshSyncServerEvents(f.context)
  assert.equal(f.requests.length, 2)
})

for (const [syncServerUrl, syncServerUsername, syncServerDeviceId] of [
  ['http://localhost:8080', 'alice.name', 'laptop.1'],
  ['http://localhost:8080', 'alice\\u002ename', 'laptop'],
]) {
  test(`activity cutoffs persist in the settings datastore for ${syncServerUrl} and ${syncServerUsername}`, async () => {
    const database = memoryDatastore('settings')
    const f = fixture({ syncServerUrl, syncServerUsername, syncServerDeviceId })
    const dispatch = f.context.dispatch
    f.context.dispatch = async (action, value) => {
      if (action === 'updateSyncServerActivityClearedThrough') {
        const _id = 'syncServerActivityClearedThrough'
        await database.updateAsync({ _id }, { _id, value }, { upsert: true })
      }
      return dispatch(action, value)
    }
    f.context.commit('setSyncServerActivity', [{ id: '0001:0', createdAt: Date.now() }])
    await f.actions.clearSyncServerActivity(f.context)
    const saved = await database.findOneAsync({ _id: 'syncServerActivityClearedThrough' })
    const [accountKey] = Object.keys(saved.value)
    assert.equal(saved.value[accountKey], '0001')
    assert.deepEqual(JSON.parse(accountKey), [syncServerUrl, syncServerUsername, syncServerDeviceId])
    assert.equal(f.context.state.syncServerActivity.length, 0)
  })
}

test('cleared activity stays hidden after reauthentication while newer activity remains visible', async () => {
  let events = []
  const f = fixture({ syncServerDeviceId: 'laptop' }, {
    encrypted: true,
    respond: url => {
      if (new URL(url).pathname === '/v1/encrypted_sync/events') return events
    }
  })
  const payload = await privacy.encryptSyncDocument({
    version: 1, type: 'activity', deviceName: 'Laptop', changes: [{ key: 'autoplayVideos', value: true }],
  }, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, privacy.SYNC_EVENT_CONTEXT)
  const event = id => ({ id, recipient: '', payload, created_at: Date.now(), expires_at: Date.now() + 60000 })
  events = [event('0001'), event('0002')]
  await f.actions.refreshSyncServerEvents(f.context)
  await f.actions.clearSyncServerActivity(f.context)
  assert.equal(f.context.state.syncServerActivity.length, 0)
  assert.ok(f.dispatched.some(([action]) => action === 'updateSyncServerActivityClearedThrough'))
  assert.equal(f.requests.some(request => request.method !== 'GET'), false)
  const dispatch = f.context.dispatch
  f.context.dispatch = (action, value) => action === 'initializeSyncServer'
    ? Promise.resolve()
    : dispatch(action, value)
  await f.actions.applySyncServerToken(f.context)
  events.push(event('0003'))
  await f.actions.refreshSyncServerEvents(f.context)
  assert.deepEqual(Array.from(f.context.state.syncServerActivity, entry => entry.id), ['0003:0'])

  f.settings.syncServerUsername = 'bob'
  await f.actions.applySyncServerToken(f.context)
  await f.actions.refreshSyncServerEvents(f.context)
  assert.equal(f.context.state.syncServerActivity.length, 3, 'Another account keeps its activity')
})

test('a download already in flight cannot restore cleared activity', async () => {
  let release
  const pending = new Promise(resolve => { release = resolve })
  const f = fixture({}, {
    respond: async url => {
      if (new URL(url).pathname === '/v1/encrypted_sync/events') {
        await pending
        return events
      }
    }
  })
  const payload = await privacy.encryptSyncDocument({
    version: 1, type: 'activity', deviceName: 'Laptop', changes: [{ key: 'autoplayVideos', value: true }],
  }, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, privacy.SYNC_EVENT_CONTEXT)
  const events = ['0001', '0002'].map(id => ({
    id, recipient: '', payload, created_at: Date.now(), expires_at: Date.now() + 60000,
  }))
  f.context.commit('setSyncServerActivity', [{ id: '0001:0', createdAt: Date.now() }])
  const refreshing = f.actions.refreshSyncServerEvents(f.context)
  await f.actions.clearSyncServerActivity(f.context)
  release()
  await refreshing
  assert.deepEqual(Array.from(f.context.state.syncServerActivity, entry => entry.id), ['0002:0'])
})

test('an in-flight activity refresh cannot commit after the username changes before the token', async () => {
  let release
  let downloadStarted
  const pending = new Promise(resolve => { release = resolve })
  const started = new Promise(resolve => { downloadStarted = resolve })
  const f = fixture({ syncServerDeviceId: 'laptop' }, {
    respond: async url => {
      if (new URL(url).pathname === '/v1/encrypted_sync/events') {
        downloadStarted()
        await pending
        return events
      }
    }
  })
  const payload = await privacy.encryptSyncDocument({
    version: 1, type: 'activity', deviceName: 'Laptop', changes: [{ key: 'autoplayVideos', value: true }],
  }, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, privacy.SYNC_EVENT_CONTEXT)
  const events = [{ id: '0001', recipient: '', payload, created_at: Date.now(), expires_at: Date.now() + 60000 }]
  const accountKey = JSON.stringify([f.settings.syncServerUrl, 'alice', 'laptop']).replaceAll('.', '\\u002e')
  f.settings.syncServerActivityClearedThrough = { [accountKey]: '0001' }

  const refreshing = f.actions.refreshSyncServerEvents(f.context)
  await started
  await f.context.dispatch('updateSyncServerUsername', 'bob')
  release()
  await refreshing
  assert.equal(f.settings.syncServerToken, 'saved-token')
  assert.equal(f.commits.some(([action]) => action === 'setSyncServerActivity'), false)
  assert.equal(f.context.state.syncServerActivity.length, 0)
})

test('failed persistence leaves activity available to retry clearing', async () => {
  const f = fixture()
  f.context.commit('setSyncServerActivity', [{ id: '0001:0', createdAt: Date.now() }])
  f.context.dispatch = async () => { throw new Error('Disk full') }
  await assert.rejects(f.actions.clearSyncServerActivity(f.context), /Disk full/)
  assert.equal(f.context.state.syncServerActivity.length, 1)
})

for (const refreshAction of ['refreshSyncServerEvents', 'refreshSyncServerDevices']) {
  test(`failure of ${refreshAction} cannot turn a saved library sync into an error`, async () => {
    const f = liveFixture()
    const originalDispatch = f.context.dispatch
    f.context.dispatch = (action, ...args) => action === refreshAction
      ? Promise.reject(new Error('Account metadata unavailable'))
      : originalDispatch(action, ...args)
    await f.actions.syncWithSyncServer(f.context)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(f.context.state.syncServerStatus, 'success')
    assert.equal(f.context.state.syncServerError, '')
    assert.ok(f.settings.syncServerLastSyncAt > 0)
  })
}

test('background activity skips another renderer download while explicit refresh waits for the lock', async () => {
  const lockOptions = []
  const f = fixture({}, {
    encrypted: true,
    locks: {
      request(name, options, callback) {
        lockOptions.push(options)
        return Promise.resolve(callback(options.ifAvailable ? null : { name }))
      },
    }
  })
  await f.actions.refreshSyncServerEvents(f.context, { background: true })
  assert.equal(f.requests.length, 0)
  await f.actions.refreshSyncServerEvents(f.context)
  assert.equal(f.requests.length, 1)
  assert.equal(lockOptions[0].ifAvailable, true)
  assert.equal(lockOptions[1].ifAvailable, false)
})

test('the live listener retries failed message refresh independently of completed library sync', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = liveFixture()
  const dispatch = f.context.dispatch
  let refreshes = 0
  f.context.dispatch = (action, value) => {
    if (action === 'refreshSyncServerEvents' && !value?.background) {
      refreshes++
      if (refreshes === 1) return Promise.reject(new Error('Messages unavailable'))
      f.actions.stopSyncServerLive(f.context)
      return Promise.resolve()
    }
    return dispatch(action, value)
  }
  await settleRunningTimers(t, f.actions.startSyncServerLive(f.context))
  assert.equal(refreshes, 2)
  assert.equal(f.context.state.syncServerStatus, 'success')
  assert.equal(f.context.state.syncServerError, '')
})

test('an explicit activity refresh still downloads when a concurrent background refresh skipped a busy renderer', async () => {
  const f = fixture({}, {
    encrypted: true,
    locks: {
      async request(name, options, callback) {
        await new Promise(resolve => setImmediate(resolve))
        return callback(options.ifAvailable ? null : { name })
      },
    }
  })
  await Promise.all([
    f.actions.refreshSyncServerEvents(f.context, { background: true }),
    f.actions.refreshSyncServerEvents(f.context),
  ])
  assert.equal(f.requests.length, 1)
})

test('a new live device message is delivered after an older activity response finishes', { timeout: 10_000 }, async () => {
  const recipient = 'test-device'
  let releaseOldResponse
  const oldResponse = new Promise(resolve => { releaseOldResponse = resolve })
  let firstStarted
  const started = new Promise(resolve => { firstStarted = resolve })
  let notified
  const notification = new Promise(resolve => { notified = resolve })
  let syncFinished
  const synced = new Promise(resolve => { syncFinished = resolve })
  let downloads = 0
  const opened = []
  const f = fixture({ syncServerDeviceId: recipient }, {
    encrypted: true,
    desktopTabs: {
      async create(route) {
        opened.push(route.route)
        f.actions.stopSyncServerLive(f.context)
        return true
      }
    },
    respond: async url => {
      const path = new URL(url).pathname
      if (path === '/v1/encrypted_sync/changes') {
        await new Promise(resolve => setImmediate(resolve))
        notified()
        return { cursor: 'new-message-cursor' }
      }
      if (path !== '/v1/encrypted_sync/events') return
      if (++downloads === 1) {
        firstStarted()
        await oldResponse
        return [] // Snapshotted before the newer device message existed.
      }
      // Delivery can take longer than a short fixed assertion delay.
      await new Promise(resolve => setTimeout(resolve, 150))
      return [{ id: 'new-message', recipient, payload, created_at: Date.now(), expires_at: Date.now() + 60000 }]
    },
  })
  const payload = await privacy.encryptSyncDocument({
    version: 1,
    type: 'openVideo',
    recipient,
    videoId: 'jNQXAC9IVRw',
    title: 'Local fixture',
    position: 12,
    expiresAt: Date.now() + 60000,
  }, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, privacy.SYNC_EVENT_CONTEXT)
  const dispatch = f.context.dispatch
  f.context.dispatch = async (action, value) => {
    if (action === 'refreshSyncServerEvents') return f.actions.refreshSyncServerEvents(f.context, value)
    const result = await dispatch(action, value)
    if (action === 'syncWithSyncServer') syncFinished()
    return result
  }
  const refreshing = f.actions.refreshSyncServerEvents(f.context)
  await started
  const listening = f.actions.startSyncServerLive(f.context)
  try {
    await notification
    await synced
    assert.equal(f.context.state.syncServerStatus, 'success')
    releaseOldResponse()
    await refreshing
    await listening
    assert.deepEqual(opened, ['/watch/jNQXAC9IVRw?timestamp=12'])
    assert.equal(downloads, 2)
  } finally {
    releaseOldResponse()
    f.actions.stopSyncServerLive(f.context)
    await listening
  }
})

test('a device request replayed under new event ids opens only once', async () => {
  const recipient = 'test-device'
  const opened = []
  const acknowledged = []
  let ids = ['first', 'second']
  const f = fixture({ syncServerDeviceId: recipient }, {
    encrypted: true,
    desktopTabs: { async create({ route }) { opened.push(route); return true } },
    respond: (url, options) => {
      const path = new URL(url).pathname
      if (options?.method === 'DELETE') acknowledged.push(path)
      return path === '/v1/encrypted_sync/events'
        ? ids.map(id => ({ id, recipient, payload, created_at: Date.now(), expires_at: Date.now() + 60000 }))
        : undefined
    },
  })
  const payload = await privacy.encryptSyncDocument({
    version: 1,
    type: 'openVideo',
    recipient,
    videoId: 'jNQXAC9IVRw',
    title: 'Video',
    position: 0,
    expiresAt: Date.now() + 60000,
  }, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, privacy.SYNC_EVENT_CONTEXT)
  await f.actions.refreshSyncServerEvents(f.context)
  ids = ['third']
  await f.actions.refreshSyncServerEvents(f.context)
  assert.deepEqual(opened, ['/watch/jNQXAC9IVRw?timestamp=0'])
  assert.equal(acknowledged.length, 3)
})

test('a device request opens only after its receipt is saved', async () => {
  const recipient = 'test-device'
  const opened = []
  const acknowledged = []
  const stored = new Map()
  let quotaExceeded = true
  let failOpen = false
  const f = fixture({ syncServerDeviceId: recipient }, {
    encrypted: true,
    desktopTabs: { async create({ route }) { if (failOpen) return false; opened.push(route); return true } },
    receiptStorage: {
      getItem: key => stored.get(key) ?? null,
      setItem: (key, value) => {
        if (quotaExceeded) throw new Error('QuotaExceededError')
        stored.set(key, value)
      },
    },
    respond: (url, options) => {
      const path = new URL(url).pathname
      if (options?.method === 'DELETE') acknowledged.push(path)
      return path === '/v1/encrypted_sync/events'
        ? [{ id: 'event', recipient, payload, created_at: Date.now(), expires_at: Date.now() + 60000 }]
        : undefined
    },
  })
  const payload = await privacy.encryptSyncDocument({
    version: 1,
    type: 'openVideo',
    recipient,
    videoId: 'jNQXAC9IVRw',
    title: 'Video',
    position: 0,
    expiresAt: Date.now() + 60000,
  }, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, privacy.SYNC_EVENT_CONTEXT)
  // A receipt that cannot be saved would let the next refresh open the video again
  await f.actions.refreshSyncServerEvents(f.context).catch(() => {})
  assert.deepEqual(opened, [])
  assert.deepEqual(acknowledged, [])
  // A failed open forgets the receipt, so the next refresh retries it
  quotaExceeded = false
  failOpen = true
  await f.actions.refreshSyncServerEvents(f.context).catch(() => {})
  assert.deepEqual(opened, [])
  failOpen = false
  await f.actions.refreshSyncServerEvents(f.context)
  await f.actions.refreshSyncServerEvents(f.context)
  assert.deepEqual(opened, ['/watch/jNQXAC9IVRw?timestamp=0'])
})

for (const conflict of [false, true]) {
  test(`phone reclamation survives ${conflict ? 'a conflicting upload' : 'an upload failure and retry'} and is consumed after success`, async () => {
    const deviceId = Buffer.alloc(16, 7).toString('base64url')
    const local = [{ sessionId: 'mobile', updatedAt: 2, activeTabId: 'tab', tabs: [{ id: 'tab', url: '/subscriptions' }] }]
    const previous = sessions.normalizeSyncSessionsDocument({
      devices: {
        [deviceId]: { platform: 'mobile', sessions: local },
        laptop: { platform: 'desktop', sessions: [{ ...local[0], sessionId: 'laptop' }] },
      }
    })
    let remote = sessions.removeSyncSession(previous, deviceId, 'mobile', { revokedAccountSessionId: 'old-login' })
    let revision = 1
    let puts = 0
    const f = fixture({
      syncServerDeviceId: deviceId,
      syncServerSyncSubscriptions: false,
      syncServerSyncSessions: true,
      syncServerSnapshot: JSON.stringify({ sessionsV2: previous }),
    }, {
      encrypted: true,
      desktopTabs: { getSyncSessions: () => local, applySyncSessions: () => true },
      respond: async (url, options) => {
        if (url.endsWith('/v1/account/sessions')) return { sessions: [{ id: 'new-login', device_id: deviceId, current: true }] }
        if (url.endsWith('/v1/encrypted_sync')) return { collections: [{ collection: 'sessionsV2', revision }] }
        if (!url.endsWith('/v1/encrypted_sync/sessionsV2')) return undefined
        if (options.method === 'PUT') {
          puts++
          if (puts === 1) {
            if (conflict) {
              remote.devices.laptop.sessions.push({ ...local[0], sessionId: 'new-laptop' })
              remote.devices[deviceId] = { platform: 'desktop', sessions: [{ ...local[0], sessionId: 'new-window', updatedAt: 3 }] }
              revision++
            }
            return new Response('Retry', { status: conflict ? 409 : 503 })
          }
          remote = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('sessionsV2'))
          revision++
        }
        return { revision, payload: await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('sessionsV2')) }
      }
    })
    if (!conflict) {
      await assert.rejects(f.actions.syncWithSyncServer(f.context), /Retry/)
      assert.deepEqual(remote.deletedSessions[`revoked-login:${deviceId}`], ['old-login'])
    }
    await f.actions.syncWithSyncServer(f.context)
    assert.deepEqual(remote.devices[deviceId].sessions.filter(session => session.sessionId === 'mobile'), local)
    if (conflict) assert.equal(remote.devices[deviceId].sessions.length, 2)
    assert.equal(remote.deletedSessions[deviceId], undefined)
    if (conflict) assert.equal(remote.devices.laptop.sessions.length, 2)
    remote = sessions.removeSyncSession(remote, deviceId, 'mobile')
    revision++
    await f.actions.syncWithSyncServer(f.context)
    assert.ok(remote.devices[deviceId].sessions.every(session => session.sessionId !== 'mobile'))
    assert.deepEqual(remote.deletedSessions[deviceId], ['mobile'])
  })
}

for (const platform of ['mobile', 'desktop']) {
  for (const login of ['old-login', 'new-login', 'ambiguous', 'missing', 'wrong-device']) {
    test(`upgraded ${platform} client verifies ${login} before reclaiming without local authentication intent`, async () => {
      const deviceId = Buffer.alloc(16, 8).toString('base64url')
      const local = [{ sessionId: 'mobile', updatedAt: 2, tabs: [{ id: 'tab', url: '/subscriptions' }] }]
      let remote = releasedClient.mergeSyncSessions({
        deviceId,
        platform,
        localSessions: local,
        remoteValue: {
          version: 1,
          mode: 'separate',
          shared: [],
          devices: {},
          deletedSessions: {
            [deviceId]: ['mobile'], [`revoked:${deviceId}`]: ['mobile'], [`revoked-login:${deviceId}`]: ['old-login'],
          }
        }
      }).document
      let revision = 1
      let reads = 0
      let puts = 0
      const f = fixture({
        syncServerDeviceId: deviceId,
        syncServerSyncSubscriptions: false,
        syncServerSyncSessions: true,
        syncServerSnapshot: JSON.stringify({ sessionsV2: remote }),
      }, {
        encrypted: true,
        capacitor: platform === 'mobile',
        desktopTabs: { getSyncSessions: () => local, applySyncSessions: () => true },
        respond: async (url, options) => {
          if (url.endsWith('/v1/account/sessions')) {
            reads++
            const current = { id: login, device_id: deviceId, current: true }
            return {
              sessions: login === 'ambiguous'
                ? [current, { ...current, id: 'second-login' }]
                : login === 'missing' ? [] : login === 'wrong-device' ? [{ ...current, device_id: 'another-device' }] : [current]
            }
          }
          if (url.endsWith('/v1/encrypted_sync')) return { collections: [{ collection: 'sessionsV2', revision }] }
          if (!url.endsWith('/v1/encrypted_sync/sessionsV2')) return undefined
          if (options.method === 'PUT') {
            puts++
            remote = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('sessionsV2'))
            revision++
          }
          return { revision, payload: await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('sessionsV2')) }
        }
      })
      if (['ambiguous', 'missing', 'wrong-device'].includes(login)) {
        await assert.rejects(f.actions.syncWithSyncServer(f.context), /Account Management Failed/)
        assert.equal(puts, 0)
      } else {
        if (login === 'old-login') {
          await assert.rejects(f.actions.syncWithSyncServer(f.context), /Tab Sync Revocation Pending/)
          assert.equal(puts, 0)
        } else await f.actions.syncWithSyncServer(f.context)
        assert.deepEqual(remote.devices[deviceId].sessions, login === 'new-login' ? local : [])
        assert.deepEqual(remote.deletedSessions[deviceId], login === 'new-login' ? undefined : ['mobile'])
      }
      assert.equal(reads, 1)
    })
  }
}

test('a reclamation conflict rechecks login identity against refreshed revocation metadata', async () => {
  const deviceId = Buffer.alloc(16, 10).toString('base64url')
  const local = [{ sessionId: 'mobile', tabs: [{ id: 'tab', url: '/subscriptions' }] }]
  let remote = sessions.removeSyncSession({}, deviceId, 'mobile', { revokedAccountSessionId: 'old-login' })
  let revision = 1
  let puts = 0
  let reads = 0
  const baseline = structuredClone(remote)
  const f = fixture({
    syncServerDeviceId: deviceId,
    syncServerSyncSubscriptions: false,
    syncServerSyncSessions: true,
    syncServerSnapshot: JSON.stringify({ sessionsV2: baseline })
  }, {
    encrypted: true,
    desktopTabs: { getSyncSessions: () => local, applySyncSessions: () => true },
    respond: async (url, options) => {
      if (url.endsWith('/v1/account/sessions')) {
        reads++
        return { sessions: [{ id: 'new-login', device_id: deviceId, current: true }] }
      }
      if (url.endsWith('/v1/encrypted_sync')) return { collections: [{ collection: 'sessionsV2', revision }] }
      if (!url.endsWith('/v1/encrypted_sync/sessionsV2')) return undefined
      if (options.method === 'PUT') {
        if (++puts === 1) {
          remote.deletedSessions[`revoked-login:${deviceId}`] = ['new-login']
          revision++
          return new Response('Conflict', { status: 409 })
        }
        remote = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('sessionsV2'))
        revision++
      }
      return { revision, payload: await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('sessionsV2')) }
    },
  })
  await assert.rejects(f.actions.syncWithSyncServer(f.context), /Tab Sync Revocation Pending/)
  assert.equal(reads, 2)
  assert.equal(remote.devices[deviceId], undefined)
  assert.deepEqual(remote.deletedSessions[deviceId], ['mobile'])
  assert.deepEqual(remote.deletedSessions[`revoked-login:${deviceId}`], ['new-login'])
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).sessionsV2, baseline)
  assert.equal(f.context.state.syncServerLastResult.sessions, undefined)
})

for (const initiallyEmpty of [false, true]) {
  test(`pending revocation blocks new windows ${initiallyEmpty ? 'without existing tab sets' : 'after cleanup'} and survives another login reconnecting`, async () => {
    const deviceId = Buffer.alloc(16, 11).toString('base64url')
    const original = { sessionId: 'original', tabs: [{ id: 'original-tab', url: '/subscriptions' }] }
    const newlyOpened = { sessionId: 'new-window', tabs: [{ id: 'new-tab', url: '/history' }] }
    let remote = sessions.removeSyncDeviceSessions(initiallyEmpty
      ? {}
      : {
          devices: { [deviceId]: { platform: 'desktop', sessions: [original] } },
        }, deviceId, 'target-login')
    let currentLogin = 'target-login'
    let targetActive = true
    let revision = 1
    let puts = 0
    const local = [original, newlyOpened]
    const f = fixture({
      syncServerDeviceId: deviceId,
      syncServerSyncSubscriptions: true,
      syncServerSyncSessions: true
    }, {
      encrypted: true,
      desktopTabs: { getSyncSessions: () => local, applySyncSessions: () => true },
      respond: async (url, options) => {
        if (url.endsWith('/v1/account/sessions')) {
          return {
            sessions: [
              { id: currentLogin, device_id: deviceId, current: true },
              ...(targetActive && currentLogin !== 'target-login'
                ? [{ id: 'target-login', device_id: deviceId, current: false }]
                : []),
            ]
          }
        }
        if (url.endsWith('/v1/encrypted_sync')) return { collections: [{ collection: 'sessionsV2', revision }] }
        if (!url.endsWith('/v1/encrypted_sync/sessionsV2')) return undefined
        if (options.method === 'PUT') {
          puts++
          remote = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('sessionsV2'))
          revision++
        }
        return { revision, payload: await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('sessionsV2')) }
      }
    })
    const cleaned = structuredClone(remote)
    await assert.rejects(f.actions.syncWithSyncServer(f.context), /Tab Sync Revocation Pending/)
    assert.ok(f.commits.some(([name, value]) => name === 'setSyncServerStatus' && value === 'error'))
    assert.ok(f.commits.some(([name, value]) => name === 'setSyncServerError' && value === 'Settings.Sync Settings.Tab Sync Revocation Pending'))
    const subscriptionUpload = f.requests.find(request => request.method === 'PUT' && request.url.endsWith('/v1/encrypted_sync/subscriptions'))
    assert.ok(subscriptionUpload)
    const subscriptions = await privacy.decryptSyncDocument(JSON.parse(subscriptionUpload.body).payload, f.settings.syncServerPrivacyKey, collectionContext('subscriptions'))
    assert.equal(subscriptions[0].id, 'private-channel')
    assert.equal(puts, 0)
    assert.deepEqual(remote, cleaned)
    currentLogin = 'reconnected-login'
    await f.actions.syncWithSyncServer(f.context)
    assert.deepEqual(remote.devices[deviceId].sessions, local)
    assert.deepEqual(remote.deletedSessions[`revoked-login:${deviceId}`], ['target-login'])
    const reconnected = structuredClone(remote)
    currentLogin = 'target-login'
    local.push({ sessionId: 'another-window', tabs: [{ id: 'another-tab', url: '/' }] })
    const previousPuts = puts
    await assert.rejects(f.actions.syncWithSyncServer(f.context), /Tab Sync Revocation Pending/)
    assert.equal(puts, previousPuts)
    assert.deepEqual(remote, reconnected)
    currentLogin = 'reconnected-login'
    targetActive = false
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(remote.deletedSessions[`revoked-login:${deviceId}`], undefined)
  })
}

for (const rememberHistory of [false, true]) {
  for (const position of [0, 125.75]) {
    test(`received video resumes at the transferred position ${position} instead of stale history (remember history: ${rememberHistory})`, async () => {
      const recipient = 'test-device'
      const opened = []
      const f = fixture({ syncServerDeviceId: recipient }, {
        encrypted: true,
        desktopTabs: { async create({ route }) { opened.push(route); return true } },
        respond: url => new URL(url).pathname === '/v1/encrypted_sync/events'
          ? [{ id: 'handoff', recipient, payload, created_at: Date.now(), expires_at: Date.now() + 60000 }]
          : undefined,
      })
      const payload = await privacy.encryptSyncDocument({
        version: 1,
        type: 'openVideo',
        recipient,
        videoId: 'jNQXAC9IVRw',
        title: 'Video',
        position,
        expiresAt: Date.now() + 60000,
      }, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, privacy.SYNC_EVENT_CONTEXT)
      await f.actions.refreshSyncServerEvents(f.context)
      assert.equal(opened.length, 1)

      const checkTimestamp = vm.runInNewContext(`({ ${watchMembers('checkIfTimestamp')} }).checkIfTimestamp`)
      const startTime = vm.runInNewContext(`({ ${watchMembers('startTimeSeconds')} }).startTimeSeconds`)
      const watch = {
        tabRoute: { query: Object.fromEntries(new URL(opened[0], 'https://localhost').searchParams) },
        isLoading: false,
        isLive: false,
        musicMode: false,
        customShortsPlayerActive: false,
        videoLengthSeconds: 300,
        watchedProgressSavingEnabled: true,
        historyEntryExists: true,
        historyEntry: { watchProgress: 30 },
      }
      checkTimestamp.call(watch)
      assert.equal(startTime.call(watch), Math.floor(position))
      const consumeTimestamp = vm.runInNewContext(`({ ${watchMembers('consumeTimestamp')} }).consumeTimestamp`)
      const loaded = vm.runInNewContext(`({ ${watchMembers('handleVideoLoaded')} }).handleVideoLoaded`)
      const startPlaybackHistory = vm.runInNewContext(`({ ${watchMembers('startPlaybackHistory')} }).startPlaybackHistory`, { process: { env: { IS_CAPACITOR: true, IS_ELECTRON: false, IS_ANDROID: true, IS_NATIVE: true } } })
      const savedPositions = []
      Object.assign(watch, {
        preparingVideoLoadGeneration: null,
        localFilePlayback: true,
        rememberHistory,
        savesHistory: rememberHistory,
        addToHistory(value) {
          if (typeof value === 'function') value = value()
          savedPositions.push(value)
          this.historyEntry.watchProgress = value
        },
        handlePlaylistPersisting() {},
        updateLocalPlaylistLastPlayedAtSometimes() {},
        showSecondaryContent() {},
        $store: { getters: { getAutoplayVideos: true }, state: { history: { historyDeferred: false } } },
        consumeTimestamp: () => consumeTimestamp.call(watch),
        tabRouter: { async replace(route) { watch.tabRoute = route } },
      })
      loaded.call(watch)
      assert.deepEqual(savedPositions, [], 'loading alone leaves the history unchanged')
      assert.equal(startTime.call(watch), Math.floor(position), 'a reload before playback still starts at the handoff position')
      watch.historyEngaged = true
      startPlaybackHistory.call(watch)
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(watch.tabRoute.query.timestamp, undefined, 'Android consumes the handoff timestamp once playback joins the history')
      assert.deepEqual(savedPositions, rememberHistory ? [Math.floor(position)] : [])
      if (rememberHistory) assert.equal(startTime.call(watch), Math.floor(position) || null, 'a later source load cannot resurrect stale history')
      watch.historyEntry.watchProgress = 30
      checkTimestamp.call(watch)
      assert.equal(startTime.call(watch), 30, 'reopening the saved route uses newer watch history')
    })
  }
}

test('OIDC sign-in reports a browser that fails to open', async () => {
  const unhandled = []
  const onUnhandled = error => unhandled.push(error)
  process.on('unhandledRejection', onUnhandled)
  try {
    const { actions, context } = fixture({ syncServerToken: '' }, {
      respond: () => ({ capabilities: {} }),
      openExternalLink: async () => { throw new Error('no browser') },
    })
    const login = { serverUrl: 'https://sync.example', privacyPassphrase: '', deviceId: 'device-1' }
    await assert.rejects(actions.loginSyncServerWithOidc(context, login), /no browser/)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
})

test('a replaced OIDC sign-in leaves the newer one waiting', async () => {
  const { actions, context, dispatched } = fixture({ syncServerToken: '' }, {
    respond: () => ({ capabilities: {} }),
  })
  const login = { serverUrl: 'https://sync.example', privacyPassphrase: '', deviceId: 'device-1' }
  const first = actions.loginSyncServerWithOidc(context, login)
  const firstRejected = assert.rejects(first, error => error.name === 'SyncServerCancelledError')
  await new Promise(resolve => setTimeout(resolve, 10))
  const second = actions.loginSyncServerWithOidc(context, login)
  await firstRejected
  await new Promise(resolve => setTimeout(resolve, 10))

  assert.equal(actions.receiveSyncServerOidcCallback(context, 'opentubex://oidc?token=a.b.c'), true)
  await second
  assert.equal(dispatched.at(-1)[0], 'authenticateSyncServer')
  assert.equal(dispatched.at(-1)[1].token, 'a.b.c')
})

for (const supported of [true, false]) {
  test(`OIDC sign-in ${supported ? 'accepts only callbacks with its state' : 'accepts callbacks without state from older servers'}`, async () => {
    let state
    let opened
    const browserOpened = new Promise(resolve => { opened = resolve })
    const { actions, context, dispatched } = fixture({ syncServerToken: '' }, {
      respond: url => new URL(url).pathname === '/meta' ? { oidc: true, oidc_state: supported } : { capabilities: {} },
      openExternalLink: async (url) => {
        state = new URL(url).searchParams.get('state')
        opened()
      },
    })
    const login = actions.loginSyncServerWithOidc(context, { serverUrl: 'https://sync.example', privacyPassphrase: '', deviceId: 'device-1' })
    await browserOpened
    assert.match(state, /^[\w-]{43}$/)

    if (supported) {
      assert.equal(actions.receiveSyncServerOidcCallback(context, 'opentubex://oidc?token=forged.b.c&state=other'), false)
      assert.equal(actions.receiveSyncServerOidcCallback(context, 'opentubex://oidc?token=forged.b.c'), false)
    }
    const callback = `opentubex://oidc?token=a.b.c${supported ? `&state=${state}` : ''}`
    assert.equal(actions.receiveSyncServerOidcCallback(context, callback), true)
    await login
    assert.equal(dispatched.at(-1)[0], 'authenticateSyncServer')
    assert.equal(dispatched.at(-1)[1].token, 'a.b.c')
  })
}

test('OIDC deletion ignores callbacks without its state', async () => {
  let deleted = false
  let state
  let opened
  const browserOpened = new Promise(resolve => { opened = resolve })
  const { actions, context, dispatched } = fixture({ syncServerUsername: 'OIDC-ACCOUNT-1' }, {
    respond: (url, options) => {
      const { pathname } = new URL(url)
      if (pathname === '/health') return { capabilities: { account_sessions: 1 } }
      if (pathname === '/meta') return { oidc: true, oidc_state: true }
      if (pathname === '/v1/account/oidc/delete') {
        state = JSON.parse(options.body).state
        return { authorization_url: 'https://auth.example/authorize' }
      }
      if (deleted) return new Response("account doesn't exist", { status: 404 })
    },
    openExternalLink: async () => opened(),
  })
  const deletion = actions.deleteSyncServerOidcAccount(context, { ...confirmedDeletion.account, username: 'OIDC-ACCOUNT-1' })
  await browserOpened
  assert.match(state, /^[\w-]{43}$/)
  assert.equal(actions.receiveSyncServerOidcCallback(context, 'opentubex://oidc'), false)
  deleted = true
  assert.equal(actions.receiveSyncServerOidcCallback(context, `opentubex://oidc?state=${state}`), true)
  await deletion
  assert.equal(dispatched.some(([action]) => action === 'disconnectSyncServer'), true)
})

test('OIDC deletion does not take a revoked session as proof of deletion', async () => {
  let callbackSent = false
  const { actions, context, dispatched, settings } = fixture({}, {
    respond: (url) => {
      const { pathname } = new URL(url)
      if (pathname === '/health') return { capabilities: { account_sessions: 1 } }
      if (pathname === '/v1/account/oidc/delete') return { authorization_url: 'https://auth.example/authorize' }
      if (callbackSent && pathname === '/v1/account/sessions') {
        return new Response('invalid or missing authentication token', { status: 401 })
      }
    },
    openExternalLink: async () => {
      setTimeout(() => {
        callbackSent = true
        actions.receiveSyncServerOidcCallback(context, 'opentubex://oidc')
      })
    },
  })
  await assert.rejects(actions.deleteSyncServerOidcAccount(context, confirmedDeletion.account), error => error.status === 401)
  assert.equal(dispatched.some(([action]) => action === 'disconnectSyncServer'), false)
  assert.equal(settings.syncServerToken, 'saved-token')
})

test('OIDC deletion clears the account a background sync already signed out', async () => {
  let deleted = false
  const { actions, context, dispatched, settings } = fixture({ syncServerUsername: 'OIDC-ACCOUNT-1' }, {
    respond: (url) => {
      const { pathname } = new URL(url)
      if (pathname === '/health') return { capabilities: { account_sessions: 1 } }
      if (pathname === '/v1/account/oidc/delete') return { authorization_url: 'https://auth.example/authorize' }
      if (deleted) return new Response("account doesn't exist", { status: 404 })
    },
    openExternalLink: async () => {
      setTimeout(() => {
        deleted = true
        // Sync saw the deletion first and expired the session.
        settings.syncServerToken = ''
        actions.receiveSyncServerOidcCallback(context, 'opentubex://oidc')
      })
    },
  })
  await actions.deleteSyncServerOidcAccount(context, { ...confirmedDeletion.account, username: 'OIDC-ACCOUNT-1' })
  assert.equal(dispatched.some(([action]) => action === 'disconnectSyncServer'), true)
})

for (const supported of [true, false]) {
  test(`notification dismissals sync ${supported ? 'with' : 'only with'} the server capability`, async () => {
    const now = Date.now()
    const remote = { readThrough: 0, clearedThrough: now - 10, dismissals: [{ key: 'video:/watch/remote', at: now, removedAt: now }] }
    const uploads = []
    const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncNotifications: true }, {
      encrypted: true,
      capacitor: true,
      notificationDismissals: { readThrough: 0, clearedThrough: 0, dismissals: [{ key: 'post:/post/local', at: now - 5 }] },
      respond: async (url, options) => {
        if (url.endsWith('/health')) return { capabilities: { encrypted_sync: 1, live_sync: 1, notification_dismissals: supported ? 1 : 0 } }
        if (url.endsWith('/encrypted_sync')) return { collections: [{ collection: 'notificationDismissals', revision: 1 }], legacy_data: false }
        if (url.endsWith('/encrypted_sync/notificationDismissals')) {
          if (options.method === 'PUT') {
            uploads.push(await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext('notificationDismissals')))
            return { revision: 2 }
          }
          return { revision: 1, payload: await privacy.encryptSyncDocument(remote, f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext('notificationDismissals')) }
        }
      },
    })
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(f.context.state.syncServerStatus, 'success')
    assert.equal(f.context.state.syncServerNotificationDismissalsSupported, supported)
    if (!supported) {
      assert.equal(uploads.length, 0)
      assert.equal(f.local.notificationDismissals.dismissals.length, 1)
      return
    }
    const merged = { readThrough: 0, clearedThrough: now - 10, dismissals: [remote.dismissals[0], { key: 'post:/post/local', at: now - 5 }] }
    assert.deepEqual(f.local.notificationDismissals, merged)
    assert.deepEqual(uploads, [merged])

    // Nothing changed on either side, so nothing is uploaded again.
    remote.dismissals = merged.dismissals
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(uploads.length, 1)
  })
}

for (const supported of [true, false]) {
  test(`search history and comment pins sync ${supported ? 'with' : 'only with'} the server capabilities`, async () => {
    const now = Date.now()
    const key = query => getSearchHistoryEntryKey(query)
    const searchHistoryMarks = createSearchHistorySyncMarks(null)
    // Recorded for this account, see `searchHistoryMarksScope`
    const marksScope = searchHistoryMarksScope({ syncServerUrl: 'https://sync.example', syncServerUsername: 'alice' }, null)
    await searchHistoryMarks.remove(marksScope, key('removed'), now - 1)
    // Another account's removal stays with it.
    await searchHistoryMarks.remove(searchHistoryMarksScope({ syncServerUrl: 'https://other.example', syncServerUsername: 'bob' }, null), key('local'), now - 1)
    const remote = {
      searchHistory: { entries: [{ query: 'remote', lastUpdatedAt: now - 3 }, { query: 'removed', lastUpdatedAt: now - 10 }], removals: [], clearedAt: 0 },
      commentPins: { 'main:video:remote': { commentIds: ['remote'], commentSnapshots: [], updatedAt: now - 4 } },
    }
    const uploads = {}
    const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncSearchHistory: true, rememberSearchHistory: true, syncServerSyncCommentPins: true }, {
      encrypted: true,
      searchHistory: [{ _id: 'local', query: 'local', lastUpdatedAt: now - 5 }, { _id: 'removed', query: 'removed', lastUpdatedAt: now - 10 }],
      searchHistoryMarks,
      commentPins: [{ _id: 'main:video:local', commentIds: ['local'], commentSnapshots: [], updatedAt: now - 2 }],
      respond: async (url, options) => {
        const collection = url.split('/').at(-1)
        if (url.endsWith('/health')) return { capabilities: { encrypted_sync: 1, live_sync: 1, search_history: supported ? 1 : 0, comment_pins: supported ? 1 : 0 } }
        if (url.endsWith('/encrypted_sync')) return { collections: [{ collection: 'searchHistory', revision: 1 }, { collection: 'commentPins', revision: 1 }], legacy_data: false }
        if (Object.hasOwn(remote, collection)) {
          if (options.method === 'PUT') {
            uploads[collection] = await privacy.decryptSyncDocument(JSON.parse(options.body).payload, f.settings.syncServerPrivacyKey, collectionContext(collection))
            return { revision: 2 }
          }
          return { revision: 1, payload: await privacy.encryptSyncDocument(remote[collection], f.settings.syncServerPrivacyKey, f.settings.syncServerPrivacySalt, collectionContext(collection)) }
        }
      },
    })
    await f.actions.syncWithSyncServer(f.context)
    assert.equal(f.context.state.syncServerStatus, 'success')
    assert.equal(f.context.state.syncServerSearchHistorySupported, supported)
    assert.equal(f.context.state.syncServerCommentPinsSupported, supported)
    if (!supported) {
      assert.equal(f.requests.some(request => /\/encrypted_sync\/(searchHistory|commentPins)/.test(request.url)), false)
      // The removal waits for a server that keeps it.
      assert.deepEqual(searchHistoryMarks.read(marksScope).removals, [{ key: key('removed'), at: now - 1 }])
      return
    }
    // The search removed here goes on the server too, and stays removed for devices that sync later.
    assert.deepEqual(uploads.searchHistory.entries.map(entry => entry.query), ['remote', 'local'])
    assert.deepEqual(uploads.searchHistory.removals, [{ key: key('removed'), at: now - 1 }])
    assert.deepEqual(f.local.searchHistory.map(entry => entry.query), ['remote', 'local'])
    // Uploaded, so the next syncs share the removal through the server.
    assert.deepEqual(searchHistoryMarks.read(marksScope).removals, [])
    assert.equal(searchHistoryMarks.read(searchHistoryMarksScope({ syncServerUrl: 'https://other.example', syncServerUsername: 'bob' }, null)).removals.length, 1)
    assert.deepEqual(Object.keys(uploads.commentPins), ['main:video:local', 'main:video:remote'])
    assert.deepEqual(f.local.commentPins.map(record => record._id).sort(), ['main:video:local', 'main:video:remote'])
  })
}

test('the renderer syncing while the Android app is closed leaves live reminders to the app, but syncs notification dismissals', async () => {
  const requests = []
  const f = fixture({ syncServerSyncSubscriptions: false, syncServerSyncLiveReminders: true, syncServerSyncNotifications: true }, {
    encrypted: true,
    capacitor: true,
    hiddenRenderer: true,
    respond: async (url) => {
      requests.push(url)
      if (url.endsWith('/health')) return { capabilities: { encrypted_sync: 1, live_sync: 1, live_reminders: 1, notification_dismissals: 1 } }
      if (url.endsWith('/encrypted_sync')) {
        return {
          collections: [{ collection: 'liveReminders', revision: 1 }, { collection: 'notificationDismissals', revision: 1 }],
          legacy_data: false
        }
      }
    },
  })
  await f.actions.syncWithSyncServer(f.context)
  assert.equal(f.context.state.syncServerStatus, 'success')
  assert.equal(requests.some(url => url.endsWith('/encrypted_sync/liveReminders')), false)
  // Android leaves out notifications that another device dismissed.
  assert.equal(requests.some(url => url.endsWith('/encrypted_sync/notificationDismissals')), true)
})

test('signing in during the session starts the reconnect and background sync listeners once', async () => {
  // Startup skips the sync module while sync is not set up, so it installs no listeners.
  const f = fixture({ syncServerAutoSync: false }, { browser: true })
  assert.equal(f.periodicTasks.length, 0)
  await f.actions.startSyncServerAutoSync(f.context)
  await f.actions.startSyncServerAutoSync(f.context)
  assert.equal(f.periodicTasks.length, 1)
  f.connectionEvents.dispatchEvent(new CustomEvent('change', { detail: 'offline' }))
  assert.ok(f.dispatched.some(([action]) => action === 'stopSyncServerLive'), 'going offline stops live sync')
})
