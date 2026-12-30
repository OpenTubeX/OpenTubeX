// @ts-check

// Reads the data a backup holds. Web and mobile read the app's datastores,
// and Electron reads the profile folder's SQLite files in a worker thread,
// so this module only imports modules that both can load.

import { migrateLegacyHistoryRecord, newestUniqueHistoryRecords } from '../history.js'
import { PROFILE_DATA_SECTIONS } from '../renderer/helpers/unifiedBackup.js'

/** The watch-stats document that keeps the historical watch time's adjustment */
export const WATCH_STATS_MIGRATION_ID = 'history-watch-time-v1'

/**
 * The part of a datastore that backups read
 * @typedef {{
 *   findAsync: (query: object, projection?: object) => Promise<any[]> & { sort: (sort: object) => Promise<any[]> },
 *   findOneAsync: (query: object) => Promise<any>,
 * }} BackupDatastore
 */

/** @typedef {'playlists' | 'history' | 'searchHistory' | 'watchStats' | 'commentPins'} BackupCollection */

/**
 * A library to back up: the datastores of each data scope, the profiles and the settings.
 * @typedef {{
 *   openDatastore: (scope: string | null, collection: BackupCollection) => BackupDatastore,
 *   findProfiles: () => Promise<any[]>,
 *   findSetting: (id: string) => Promise<any>,
 *   readSettings: () => Promise<object> | object,
 * }} BackupLibrary
 */

/**
 * Watch statistics by day, oldest first
 * @param {BackupDatastore} datastore
 */
export function findWatchStatsDays(datastore) {
  return datastore.findAsync({ date: { $exists: true } }).sort({ date: 1 })
}

/**
 * How much the estimated historical watch time was adjusted, or null
 * @param {BackupDatastore} datastore
 */
export async function findHistoricalAdjustment(datastore) {
  return (await datastore.findOneAsync({ _id: WATCH_STATS_MIGRATION_ID }))?.adjustment ?? null
}

/**
 * Searches, newest first
 * @param {BackupDatastore} datastore
 */
export function findSearchHistory(datastore) {
  return datastore.findAsync({}).sort({ lastUpdatedAt: -1 })
}

/**
 * Playlists synced from YouTube stay on YouTube. One whose sync ended keeps
 * `youTube: null` and is a regular playlist again.
 * @param {{ youTube?: unknown }} playlist
 */
function isBackedUpPlaylist(playlist) {
  return !playlist.youTube
}

/**
 * Reads each section of one data scope.
 * @param {(collection: BackupCollection) => BackupDatastore} openDatastore
 */
export function backupReaders(openDatastore) {
  return {
    playlists: async () => (await openDatastore('playlists').findAsync({})).filter(isBackedUpPlaylist),
    // Like the app's history, keep only the newest record of a video that
    // older sync runs stored twice, as current versions save it.
    history: async () => newestUniqueHistoryRecords(await openDatastore('history').findAsync({})).records
      .map(migrateLegacyHistoryRecord),
    searchHistory: () => findSearchHistory(openDatastore('searchHistory')),
    // The records that only tell sync about removed pins restore nothing.
    commentPins: async () => (await openDatastore('commentPins').findAsync({}))
      .filter(record => Array.isArray(record.commentIds) && record.commentIds.length > 0),
    async watchStats() {
      const datastore = openDatastore('watchStats')
      const [records, adjustment] = await Promise.all([findWatchStatsDays(datastore), findHistoricalAdjustment(datastore)])
      return { records, adjustment }
    },
  }
}

/**
 * @param {BackupLibrary} library
 * @param {string | null} scope
 * @param {string[]} sections
 */
async function readScope(library, scope, sections) {
  const readers = backupReaders(collection => library.openDatastore(scope, collection))
  /** @type {Record<string, any>} */
  const data = Object.fromEntries(await Promise.all(sections.filter(section => Object.hasOwn(readers, section))
    .map(async section => [section, await readers[/** @type {BackupCollection} */ (section)]()])))
  // Tells a device that syncs too whose watch time it imports, see watchStatsImports.js.
  const id = data.watchStats && await library.findSetting('syncServerDeviceId')
  if (id) {
    const reset = scope === null
      ? await library.findSetting('syncServerWatchStatsReset')
      : (await library.findSetting('syncServerScopedWatchStatsResets'))?.[scope]
    data.watchStats.device = { id, resetId: reset?.id ?? null }
  }
  return data
}

/**
 * The selected sections of a backup, for `createUnifiedBackup`. A complete
 * backup holds every separate profile's data too, in `profileData`.
 * @param {BackupLibrary} library
 * @param {readonly string[]} sections
 * @returns {Promise<Record<string, any>>}
 */
export async function readBackupData(library, sections) {
  const dataSections = sections.filter(section => PROFILE_DATA_SECTIONS.includes(section))
  const readsProfiles = sections.includes('profiles') || dataSections.length > 0
  const [data, settings, profiles] = await Promise.all([
    readScope(library, null, dataSections),
    sections.includes('settings') ? library.readSettings() : undefined,
    readsProfiles ? library.findProfiles() : [],
  ])
  if (settings !== undefined) data.settings = settings
  if (sections.includes('profiles')) data.profiles = profiles
  const separateProfiles = dataSections.length > 0 ? profiles.filter(profile => profile.separate === true) : []
  if (separateProfiles.length > 0) {
    data.profileData = Object.fromEntries(await Promise.all(separateProfiles.map(async profile => (
      [profile._id, await readScope(library, profile._id, dataSections)]
    ))))
  }
  return data
}
