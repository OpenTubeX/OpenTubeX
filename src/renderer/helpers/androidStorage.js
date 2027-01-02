import { get, withExistingDatabase } from '../../datastores/androidRecordStorage'
import { AI_SLOP_LIST_DATABASE } from './aiSlopList'
import { registerPluginOnce } from './capacitorPlugins'
import { blobToDataUrl } from './fileData'

// Despite the file's name, iOS registers its own plugin with the same methods.
const AndroidStorage = process.env.IS_CAPACITOR ? registerPluginOnce(process.env.IS_IOS ? 'IOSStorage' : 'AndroidStorage') : null

/** Display external-storage and Downloads document IDs as paths without changing the saved URI. */
export function displayAndroidPath(path) {
  if (process.env.IS_IOS && path) {
    try { return JSON.parse(path).name || path } catch {
      return path.startsWith('/') ? path.split('/').slice(-2).join('/') : path
    }
  }
  const downloadsProvider = path?.startsWith('content://com.android.providers.downloads.documents/')
  if (!downloadsProvider && !path?.startsWith('content://com.android.externalstorage.documents/')) return path
  try {
    const url = new URL(path)
    const id = url.pathname.match(/\/(?:document|tree)\/([^/]+)$/)?.[1]
    if (!id) return path
    const documentId = decodeURIComponent(id)
    if (downloadsProvider) {
      // The Downloads root, or a `raw:` document ID that holds the file system path.
      if (documentId === 'downloads') return '/sdcard/Download'
      if (!documentId.startsWith('raw:/')) return path
      return documentId.slice('raw:'.length).replace(/^\/storage\/emulated\/0(?=\/|$)/, '/sdcard')
    }
    const separator = documentId.indexOf(':')
    if (separator < 0) return path
    const volume = documentId.slice(0, separator)
    if (volume !== 'primary' && !/^[\da-f]+(?:-[\da-f]+)+$/i.test(volume)) return path
    return `${volume === 'primary' ? '/sdcard' : `/storage/${volume}`}/${documentId.slice(separator + 1)}`
  } catch {
    return path
  }
}

const INSTALLATION_MARKER_KEY = 'opentubex-installation-marker'

/**
 * Checks whether the app data came from a backup or another device. Android
 * backs up the WebView storage but not the marker kept natively, so restored
 * data holds another installation's marker.
 * @returns {Promise<{ restored: boolean, accept: () => void }>} `accept` records
 *   this installation once the restored data is handled
 */
export async function checkAndroidAppDataRestore() {
  const { marker } = await AndroidStorage.getInstallationMarker()
  const saved = localStorage.getItem(INSTALLATION_MARKER_KEY)
  return {
    // Without a saved marker, this is the first launch since markers were added
    restored: saved !== null && saved !== marker,
    accept: () => localStorage.setItem(INSTALLATION_MARKER_KEY, marker),
  }
}

/**
 * Signs restored app data out of sync before sync starts, so it cannot sync
 * as the installation it came from.
 * @param {import('vuex').Store<any>} store
 */
export async function handleRestoredAndroidAppData(store) {
  try {
    const result = await checkAndroidAppDataRestore()
    if (!result) return
    const { restored, accept } = result
    if (restored) await store.dispatch('forgetRestoredSyncServerDevice')
    accept()
  } catch (error) {
    console.error('Could not check for restored app data', error)
  }
}

export async function chooseAndroidDirectory() {
  const result = await AndroidStorage.chooseDirectory()
  return result.path
}

/**
 * @param {string} fileName
 * @param {string | Blob} content
 * @param {string} mimeType
 * @param {string} [directory] Persisted Android document-tree URI; otherwise prompts for a file.
 * @returns {Promise<boolean>}
 */
export async function saveAndroidFile(fileName, content, mimeType, directory) {
  const blob = typeof content === 'string' ? new Blob([content], { type: mimeType }) : content
  const dataUrl = await blobToDataUrl(blob)
  const result = await AndroidStorage.saveFile({ fileName, data: dataUrl.slice(dataUrl.indexOf(',') + 1), mimeType, directory })
  return result.saved === true
}

/**
 * Saves a video's thumbnail into the chosen folder and records it natively,
 * where the closed-app refresh records the thumbnails it saves.
 * @param {string} videoId
 * @param {string} fileName
 * @param {Blob} blob
 * @param {string} mimeType
 * @param {string} directory Persisted Android document-tree URI
 * @param {boolean} automatic Skips a video whose thumbnail was saved before.
 * @returns {Promise<boolean>}
 */
export async function saveAndroidThumbnail(videoId, fileName, blob, mimeType, directory, automatic) {
  // Without the old record, automatic saves could repeat the thumbnails it lists.
  if (!await importLegacyThumbnailRecord() && automatic) throw new Error('Unable to import the saved thumbnails')
  const dataUrl = await blobToDataUrl(blob)
  const result = await AndroidStorage.saveThumbnail({ videoId, fileName, data: dataUrl.slice(dataUrl.indexOf(',') + 1), mimeType, directory, automatic })
  return result.saved === true
}

/**
 * @param {string} videoId
 * @returns {Promise<boolean>}
 */
export async function hasSavedAndroidThumbnail(videoId) {
  if (!await importLegacyThumbnailRecord()) throw new Error('Unable to import the saved thumbnails')
  return (await AndroidStorage.hasSavedThumbnail({ videoId })).saved === true
}

// Where builds before the native record, which closed-app refreshes share, kept it
const LEGACY_THUMBNAIL_RECORD_KEY = 'opentubex-saved-thumbnails'
/** @type {Promise<boolean> | null} */
let legacyThumbnailRecordImport = null

/**
 * Moves the saved thumbnails that earlier builds recorded in localStorage into the
 * native record, so their automatic saves don't repeat. Retried after a failure.
 * @returns {Promise<boolean>} whether the native record has them
 */
export function importLegacyThumbnailRecord() {
  legacyThumbnailRecordImport ??= (async () => {
    const json = localStorage.getItem(LEGACY_THUMBNAIL_RECORD_KEY)
    if (json === null) return true
    let record = null
    try {
      record = JSON.parse(json)
    } catch {
      // A corrupted record only lets automatic saves repeat.
    }
    if (record !== null && typeof record === 'object' && !Array.isArray(record)) {
      await AndroidStorage.importSavedThumbnails({ record })
    }
    localStorage.removeItem(LEGACY_THUMBNAIL_RECORD_KEY)
    return true
  })().catch(error => {
    legacyThumbnailRecordImport = null
    console.error('Unable to import the saved thumbnails', error)
    return false
  })
  return legacyThumbnailRecordImport
}

function storageBytes(value) {
  return Number.isFinite(value) && value >= 0 ? value : null
}

// A library database with its journal files, also of a separate profile, see src/datastores/profileDatastoreNames.js
const LIBRARY_FILE = /^library-(?:profile-[0-9a-f]+-)?([a-z-]+)\.sqlite(?:-wal|-shm|-journal)?$/
// The storage usage keys of the library databases, as on desktop (src/main/storage.js)
const LIBRARY_CATEGORIES = {
  'video-metadata-cache': 'videoMetadata',
  // Only the items of RSS feeds and channels on other platforms: the subscription cache is in IndexedDB.
  'feed-cache': 'feedCache',
  'channel-index': 'channelIndex',
  'search-history': 'searchHistory',
  'comment-pins': 'commentPins',
  history: 'history',
  'watch-stats': 'watchStats',
  recommendations: 'recommendations',
  playlists: 'playlists',
  profiles: 'profiles',
  settings: 'settings',
  // The sync server snapshot, which desktop counts with the settings too
  'sync-snapshot': 'settings',
  // The ratings of the YouTube account
  'account-ratings': 'settings',
  'tab-session': 'tabSessions',
  'live-reminders': 'liveReminders',
}

/**
 * Sums the library database files by storage usage key.
 * @param {Record<string, unknown>} files sizes by file name
 */
function libraryStorageUsage(files) {
  const usage = Object.fromEntries(Object.values(LIBRARY_CATEGORIES).map(key => [key, 0]))
  for (const [name, bytes] of Object.entries(files)) {
    const key = LIBRARY_CATEGORIES[LIBRARY_FILE.exec(name)?.[1]]
    if (key && storageBytes(bytes) !== null) usage[key] += bytes
  }
  return usage
}

/**
 * The size of the subscription cache in IndexedDB, whose total only Chromium
 * reports. Null without it, and while IndexedDB also holds the library copies
 * of older versions, which a later start deletes.
 */
async function indexedDbSubscriptionCacheUsage() {
  try {
    const { usageDetails } = await navigator.storage.estimate()
    if (!usageDetails) return null
    const databases = await indexedDB.databases()
    if (databases.some(({ name }) => !['opentubex-subscription-cache', 'youtubei.js', AI_SLOP_LIST_DATABASE].includes(name))) return null
    // YouTube.js keeps the script of every player version it has used.
    const playerScripts = await withExistingDatabase(indexedDB, 'youtubei.js', database => get(database, 'kv-store')) ?? []
    const aiSlopLists = await withExistingDatabase(indexedDB, AI_SLOP_LIST_DATABASE, database => get(database, 'lists')) ?? []
    const otherBytes = playerScripts.reduce((bytes, { v }) => bytes + v.byteLength, 0) +
      aiSlopLists.reduce((bytes, { blocked, warned }) => bytes + blocked.length + warned.length, 0)
    // The browser leaves out storage that is empty.
    return Math.max(0, (usageDetails.indexedDB ?? 0) - otherBytes)
  } catch (error) {
    console.warn('Could not measure the subscription cache', error)
    return null
  }
}

export async function getAndroidStorageUsage() {
  const [result, indexedDbSubscriptionCache] = await Promise.all([
    AndroidStorage?.getUsage() ?? {},
    indexedDbSubscriptionCacheUsage()
  ])
  const libraryUsage = libraryStorageUsage(result.libraryFiles)
  return {
    androidAppData: storageBytes(result.appDataBytes),
    androidCache: storageBytes(result.cacheBytes),
    // Only on iOS
    appFolder: storageBytes(result.appFolderBytes),
    unfinishedDownloads: storageBytes(result.unfinishedDownloadBytes),
    downloadTools: storageBytes(result.downloadToolsBytes),
    webViewData: storageBytes(result.webViewDataBytes),
    indexedDbSubscriptionCache,
    ...libraryUsage,
    subscriptionCache: indexedDbSubscriptionCache === null ? null : indexedDbSubscriptionCache + libraryUsage.feedCache,
  }
}

export async function clearAndroidCache() {
  const result = await (AndroidStorage?.clearCache() ?? Promise.resolve({ cleared: false }))
  return result.cleared === true
}

/** Deletes all data of the app and closes it. Only settles if that fails. */
export function factoryResetNativeApp() {
  return AndroidStorage.factoryReset()
}
