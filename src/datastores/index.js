// @ts-check
import Datastore from '@seald-io/nedb'
import { PROFILE_DATASTORES, profileDatastorePrefix } from './profileDatastoreNames.js'
import { DATASTORE_OPTIONS } from './datastoreOptions.js'

export { profileDatastorePrefix }

const legacyChangeListeners = new Set()

/**
 * Called after an older version's writes to a legacy datastore were applied.
 * @param {(change: { name: string, changed: number, deleted: number, backup?: string }) => void} listener
 */
export function onLegacyDatastoreChanges(listener) {
  legacyChangeListeners.add(listener)
}

const legacyImportListeners = new Set()

/**
 * Called after an existing legacy datastore was imported, once per datastore.
 * @param {(imported: { name: string, documents: number }) => void} listener
 */
export function onLegacyDatastoreImported(listener) {
  legacyImportListeners.add(listener)
}

/** @type {(dbName: string) => string} */
let dbPath
let createDatastore
/** Creates a datastore that has no legacy NeDB file to import */
let createNewDatastore
/** @type {((names: string[]) => void) | undefined} */
let preinspectDatastores

if (process.env.IS_ELECTRON_MAIN) {
  const { app } = require('electron')
  const { join, resolve } = require('path')
  const { createDesktopDatastore, createWorkerDrivers, desktopDatastorePaths } = require('./sqliteNode.js')
  const userDataPath = app.getPath('userData') // This is based on the user's OS
  // Disk syncs run in a worker thread, so they never stall windows and menus.
  // Development builds set __dirname to this source directory and emit to dist.
  const createDriver = createWorkerDrivers(process.env.NODE_ENV === 'development'
    ? resolve(__dirname, '../../dist/sqliteNodeWorker.js')
    : join(__dirname, 'sqliteNodeWorker.js'))
  dbPath = (dbName) => desktopDatastorePaths(userDataPath, dbName).legacy

  // Each NeDB file is imported on first use and deleted on a later start.
  createDatastore = (name) => {
    const { filename, legacy } = desktopDatastorePaths(userDataPath, name)
    return createDesktopDatastore(filename, legacy, {
      ...DATASTORE_OPTIONS[name],
      // The notice about older versions' changes points to the profile folder.
      backupDirectory: userDataPath,
      createDriver: (filename, backupDirectory) => createDriver(filename, backupDirectory, name),
      onLegacyChanges: change => legacyChangeListeners.forEach(listener => listener({ name, ...change })),
      onLegacyImported: imported => legacyImportListeners.forEach(listener => listener({ name, ...imported })),
    })
  }
  createNewDatastore = (name, kind) => createDesktopDatastore(join(userDataPath, `${name}.sqlite`), null, {
    ...DATASTORE_OPTIONS[kind],
    createDriver: (filename, backupDirectory) => createDriver(filename, backupDirectory, kind),
  })
} else {
  const { createBrowserDatastore, preinspectBrowserDatastores } = require('./sqliteBrowser.js')
  dbPath = (dbName) => `${dbName}.db`
  createDatastore = (name) => createBrowserDatastore(name, DATASTORE_OPTIONS[name])
  createNewDatastore = (name, kind) => createBrowserDatastore(name, { ...DATASTORE_OPTIONS[kind], legacy: false })
  preinspectDatastores = preinspectBrowserDatastores
}

export const settings = createDatastore('settings')
export const profiles = createDatastore('profiles')
export const playlists = createDatastore('playlists')
export const history = createDatastore('history')
export const watchStats = createDatastore('watch-stats')
export const recommendations = createDatastore('recommendations')
export const searchHistory = createDatastore('search-history')
// Web/Android use channel records in IndexedDB. Load the old NeDB cache only
// when importing an existing installation, not on every application startup.
export const subscriptionCache = process.env.IS_ELECTRON_MAIN ? createDatastore('subscription-cache') : null

// The legacy browser cache stays in NeDB's own storage, read only to import it.
export function loadLegacySubscriptionCache() {
  return new Datastore({ filename: dbPath('subscription-cache'), autoload: true, corruptAlertThreshold: 1 }).findAsync({})
}

export function removeLegacySubscriptionCache() {
  return new Datastore({ filename: dbPath('subscription-cache') }).dropDatabaseAsync()
}
export const tabSession = createDatastore('tab-session')
export const liveReminders = createDatastore('live-reminders')
export const videoMetadataCache = createDatastore('video-metadata-cache')
// The items of followed RSS feeds and channels on other platforms
export const feedCache = createDatastore('feed-cache')
// Channel details and items saved from channel pages, see src/channelIndex.js
export const channelIndex = createNewDatastore('channel-index', 'channel-index')
// Personal comment pins, see src/commentPins.js
export const commentPins = createNewDatastore('comment-pins', 'comment-pins')
// The sync server snapshot, see syncSnapshotStore.js
export const syncSnapshot = createNewDatastore('sync-snapshot', 'sync-snapshot')
// The comment ratings of the YouTube account, see src/commentRatings.js
export const commentRatings = createNewDatastore('comment-ratings', 'comment-ratings')

const profileStores = new Map()

/**
 * A separate profile's datastores, created on first use.
 * @param {string} profileId
 * @returns {Record<keyof typeof PROFILE_DATASTORES, any>}
 */
export function profileDatastores(profileId) {
  let stores = profileStores.get(profileId)
  if (!stores) {
    const prefix = profileDatastorePrefix(profileId)
    stores = Object.fromEntries(Object.entries(PROFILE_DATASTORES).map(([key, kind]) => (
      [key, createNewDatastore(`${prefix}-${kind}`, kind)]
    )))
    profileStores.set(profileId, stores)
  }
  return stores
}

/**
 * Deletes a separate profile's datastores.
 * @param {string} profileId
 */
export async function dropProfileDatastores(profileId) {
  const stores = profileDatastores(profileId)
  profileStores.delete(profileId)
  await Promise.all(Object.values(stores).map(store => store.dropDatabaseAsync()))
}

export async function waitForDatastores() {
  preinspectDatastores?.([
    'settings', 'profiles', 'playlists', 'history', 'watch-stats',
    'recommendations', 'search-history', 'tab-session', 'live-reminders', 'video-metadata-cache',
  ])
  const results = await Promise.allSettled([
    settings, profiles, playlists, history, watchStats, recommendations,
    searchHistory, tabSession, liveReminders, videoMetadataCache,
  ].map(datastore => datastore.autoloadPromise))
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
}
