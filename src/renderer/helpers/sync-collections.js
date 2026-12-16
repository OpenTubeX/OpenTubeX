// @ts-check

/**
 * Where a sync runs, for the collections that only some platforms sync.
 * @typedef {object} SyncPlatform
 * @property {boolean} native The Android or iOS app
 * @property {boolean} backgroundRenderer The renderer that syncs while the Android app is closed
 */

/**
 * @typedef {object} SyncCollection
 * @property {string} name The name a sync merges it under, which is also its
 *   name on the server unless it is `scoped`
 * @property {(settings: Record<string, any>, platform: SyncPlatform) => boolean} settingGate
 *   Whether the sync options and the platform sync it
 * @property {true} [scoped] A separate profile keeps its own, which the server
 *   stores as `<name>.<scope key>`. A separate profile's data only syncs with
 *   encryption.
 * @property {true} [encryptedOnly] Syncs only with enhanced privacy
 * @property {true} [afterHistory] Merges right after the history, once the
 *   server's capabilities show that it keeps the collection
 * @property {string} [progressStage] The stage the progress shows while it merges
 * @property {string} [legacyName] Its name in the data of the legacy sync,
 *   which migrates into it
 * @property {string[]} [deletionLists] The collection part of the keys of its
 *   deletion lists, see `syncDeletionKey`
 * @property {true} [serverIds] Its items, and the lists nested in them, have
 *   the IDs a legacy sync server assigned. Devices that synced through it can
 *   know them by other IDs, which the baselines' `remoteId` maps.
 * @property {{ id: (entry: any) => unknown, title: (entry: any) => unknown }} [activity]
 *   How the sync activity names its items
 */

/**
 * The collections of the sync server, in the order a sync merges them. Each
 * sync merges them with its own functions, see `runSync`.
 * @type {readonly Readonly<SyncCollection>[]}
 */
export const SYNC_COLLECTIONS = Object.freeze([
  {
    name: 'subscriptions',
    settingGate: settings => settings.syncServerSyncSubscriptions,
    scoped: true,
    legacyName: 'subscriptions',
    deletionLists: ['subscriptions'],
    activity: { id: entry => entry?.id, title: entry => entry?.name },
  },
  {
    name: 'playlists',
    settingGate: settings => settings.syncServerSyncPlaylists,
    scoped: true,
    legacyName: 'playlists',
    deletionLists: ['playlists', 'playlistVideos'],
    serverIds: true,
    activity: { id: entry => entry?.playlist?.id, title: entry => entry?.playlist?.title },
  },
  {
    name: 'playlistBookmarks',
    settingGate: settings => settings.syncServerSyncPlaylists,
    scoped: true,
    legacyName: 'playlistBookmarks',
    deletionLists: ['playlistBookmarks'],
    activity: { id: entry => entry?.playlist?.id, title: entry => entry?.playlist?.title },
  },
  {
    name: 'history',
    settingGate: settings => settings.syncServerSyncHistory,
    scoped: true,
    legacyName: 'history',
    deletionLists: ['history'],
  },
  // Seen marks sync with the history.
  {
    name: 'seenRssItems',
    settingGate: settings => settings.syncServerSyncHistory,
    encryptedOnly: true,
    afterHistory: true,
    progressStage: 'history',
  },
  {
    name: 'seenPosts',
    settingGate: settings => settings.syncServerSyncHistory,
    scoped: true,
    encryptedOnly: true,
    afterHistory: true,
    progressStage: 'history',
  },
  {
    name: 'seenVideos',
    settingGate: settings => settings.syncServerSyncHistory,
    scoped: true,
    encryptedOnly: true,
    afterHistory: true,
    progressStage: 'history',
  },
  {
    name: 'watchStats',
    settingGate: settings => settings.syncServerSyncWatchStats,
    scoped: true,
    encryptedOnly: true,
  },
  {
    name: 'searchHistory',
    // Searches stay on a device that does not remember them.
    settingGate: settings => settings.syncServerSyncSearchHistory && settings.rememberSearchHistory,
    scoped: true,
    encryptedOnly: true,
  },
  {
    name: 'liveReminders',
    // The notification plugin that schedules them belongs to the app's renderer.
    settingGate: (settings, platform) => platform.native && !platform.backgroundRenderer && settings.syncServerSyncLiveReminders,
    encryptedOnly: true,
  },
  {
    name: 'notificationDismissals',
    settingGate: (settings, platform) => platform.native && settings.syncServerSyncNotifications,
    encryptedOnly: true,
  },
  {
    name: 'commentPins',
    settingGate: settings => settings.syncServerSyncCommentPins,
    scoped: true,
    encryptedOnly: true,
  },
  {
    name: 'profiles',
    settingGate: settings => settings.syncServerSyncProfiles,
    // Older versions named the profiles subscription groups.
    legacyName: 'subscriptionGroups',
    deletionLists: ['profiles', 'profileChannels'],
    serverIds: true,
    activity: { id: entry => entry?.group?.id, title: entry => entry?.group?.title },
  },
  {
    name: 'separateProfiles',
    settingGate: settings => settings.syncServerSyncProfiles,
    encryptedOnly: true,
    progressStage: 'profiles',
    deletionLists: ['separateProfiles'],
  },
  {
    name: 'sessionsV2',
    settingGate: (settings, platform) => platform.native && settings.syncServerSyncSessions,
    encryptedOnly: true,
  },
  {
    name: 'settings',
    // It also holds the settings of channels and playlists, which sync with them.
    settingGate: settings => settings.syncServerSyncSettings || settings.syncServerSyncSubscriptions || settings.syncServerSyncPlaylists,
    encryptedOnly: true,
  },
])

/** @type {ReadonlyMap<string, Readonly<SyncCollection>>} */
const COLLECTIONS_BY_NAME = new Map(SYNC_COLLECTIONS.map(collection => [collection.name, collection]))

/**
 * @param {string} name
 * @returns {Readonly<SyncCollection> | undefined}
 */
export function syncCollection(name) {
  return COLLECTIONS_BY_NAME.get(name)
}

/**
 * The collections a sync starts with, in their order. The ones that merge
 * after the history join once the server's capabilities are known.
 * @param {Record<string, any>} settings
 * @param {{ encrypted: boolean, dataScope: string | null, platform: SyncPlatform }} options
 * @returns {string[]}
 */
export function enabledSyncCollections(settings, { encrypted, dataScope, platform }) {
  // Separate profiles only sync with encryption.
  const syncsScope = dataScope === null || encrypted
  return SYNC_COLLECTIONS
    .filter(collection => !collection.afterHistory &&
      (!collection.encryptedOnly || encrypted) &&
      (!collection.scoped || syncsScope) &&
      Boolean(collection.settingGate(settings, platform)))
    .map(collection => collection.name)
}

/** Collections a separate profile keeps for itself, see `scoped` */
export const SCOPED_SYNC_COLLECTIONS = new Set(SYNC_COLLECTIONS.filter(collection => collection.scoped).map(collection => collection.name))

/** The collections of the legacy sync, which migrate to the encrypted ones */
export const LEGACY_SYNC_COLLECTIONS = SYNC_COLLECTIONS.filter(collection => collection.legacyName).map(collection => collection.name)

/**
 * The collections of the single document that the original encrypted format
 * held. Legacy speeds migrate into the settings.
 */
export const LEGACY_DOCUMENT_COLLECTIONS = [
  ...SYNC_COLLECTIONS.flatMap(collection => collection.legacyName ? [collection.legacyName] : []),
  'playbackSpeeds',
]

/** @type {ReadonlyMap<string, Readonly<SyncCollection>>} */
const COLLECTIONS_BY_DELETION_LIST = new Map(SYNC_COLLECTIONS.flatMap(collection => (
  (collection.deletionLists ?? []).map(list => [list, collection])
)))

/**
 * The collection whose items a deletion list holds. Nested lists, such as the
 * videos of a playlist, belong to their parent's collection.
 * @param {string} list The collection part of a {@link import('./sync-deletions.js').syncDeletionKey}
 * @returns {Readonly<SyncCollection> | undefined}
 */
export function syncCollectionOfDeletionList(list) {
  return COLLECTIONS_BY_DELETION_LIST.get(list)
}
