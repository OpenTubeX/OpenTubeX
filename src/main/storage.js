// @ts-check
import { app, session } from 'electron'
import { lstat, readdir, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { IpcChannels } from '../constants'
import { CUSTOM_THEMES_DIRECTORY } from '../customTheme'
import * as baseHandlers from '../datastores/handlers/base'
import { handleTrusted } from './ipc'
import { TabManager } from './tabs/TabManager'
import { tabPreviewStorage } from './tabs/TabPreviewStorage'
import { clearYtDlpPlaybackCache } from './ytDlpPlaybackCache'

// Includes the legacy NeDB file, which stays until the start after its import,
// and which an older version can create again.
const sqliteFiles = name => [`${name}.sqlite`, `${name}.sqlite-wal`, `${name}.sqlite-shm`, `${name}.db`]

// Separate profiles keep these datastores as `profile-<hex ID>-<name>.sqlite`.
const PROFILE_DATASTORE_FILE = /^profile-[0-9a-f]+-(history|watch-stats|recommendations|playlists|search-history|comment-pins)\.sqlite(?:-wal|-shm)?$/
const PROFILE_DATASTORE_CATEGORIES = {
  history: 'history',
  'watch-stats': 'watchStats',
  recommendations: 'recommendations',
  playlists: 'playlists',
  'search-history': 'searchHistory',
  'comment-pins': 'commentPins',
}

const USER_DATA_FILES = {
  downloadRecords: 'downloads.json',
  videoMetadata: sqliteFiles('video-metadata-cache'),
  // With the items of RSS feeds and channels on other platforms
  subscriptionCache: [...sqliteFiles('subscription-cache'), ...sqliteFiles('feed-cache')],
  channelIndex: sqliteFiles('channel-index'),
  searchHistory: sqliteFiles('search-history'),
  commentPins: sqliteFiles('comment-pins'),
  history: sqliteFiles('history'),
  watchStats: sqliteFiles('watch-stats'),
  recommendations: sqliteFiles('recommendations'),
  playlists: sqliteFiles('playlists'),
  profiles: sqliteFiles('profiles'),
  settings: [...sqliteFiles('settings'), ...sqliteFiles('sync-snapshot'), ...sqliteFiles('account-ratings'), CUSTOM_THEMES_DIRECTORY],
  tabSessions: [...sqliteFiles('tab-session'), 'closed-windows.json'],
  liveReminders: sqliteFiles('live-reminders'),
  // The earlier single file is removed once the cache loads.
  ytDlpPlayback: ['yt-dlp-playback-cache', 'yt-dlp-playback-cache.json']
}

const BROWSER_CACHE_ENTRIES = [
  'Code Cache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'Dictionaries',
  'GPUCache',
  'GPUPersistentCache',
  'GrShaderCache',
  'Safe Browsing',
  'Service Worker',
  'ShaderCache',
  'Shared Dictionary',
  'component_crx_cache',
  'extensions_crx_cache'
]

const BROWSER_RUNTIME_ENTRIES = [
  'AutofillStrikeDatabase',
  'BrowserMetrics',
  'Cookies',
  'Cookies-journal',
  'Crash Reports',
  'Crashpad',
  'DIPS',
  'DIPS-journal',
  'DIPS-shm',
  'DIPS-wal',
  'DevToolsActivePort',
  'Favicons',
  'Favicons-journal',
  'File System',
  'History',
  'History-journal',
  'IndexedDB',
  'Local State',
  'Local Storage',
  'Login Data',
  'Login Data-journal',
  'Network',
  'Network Persistent State',
  'Origin Bound Certs',
  'Origin Bound Certs-journal',
  'Preferences',
  'QuotaManager',
  'QuotaManager-journal',
  'Reporting and NEL',
  'Reporting and NEL-journal',
  'Secure Preferences',
  'Session Storage',
  'SharedStorage',
  'SharedStorage-wal',
  'Shortcuts',
  'Shortcuts-journal',
  'Site Characteristics Database',
  'Top Sites',
  'Top Sites-journal',
  'TransportSecurity',
  'Trust Tokens',
  'Trust Tokens-journal',
  'VideoDecodeStats',
  'Visited Links',
  'Web Data',
  'Web Data-journal',
  'WebStorage',
  'blob_storage',
  'databases',
  'segmentation_platform',
  'shared_proto_db'
]

/** Counts an entry that is gone or that the user may not read as empty, so the other sizes stay known. */
function sizeOfMissingEntry(error) {
  if (['ENOENT', 'EACCES', 'EPERM'].includes(error?.code)) return 0
  throw error
}

async function fileSize(filePath) {
  try {
    const fileStat = await stat(filePath)
    return fileStat.isFile() ? fileStat.size : 0
  } catch (error) {
    return sizeOfMissingEntry(error)
  }
}

async function entrySize(entryPath) {
  try {
    const entryStat = await lstat(entryPath)
    if (entryStat.isDirectory()) return directorySize(entryPath)
    if (entryStat.isFile()) return entryStat.size
    return 0
  } catch (error) {
    return sizeOfMissingEntry(error)
  }
}

async function profileEntrySizes(directoryPath) {
  let entries
  try {
    entries = await readdir(directoryPath)
  } catch (error) {
    if (error?.code === 'ENOENT') return new Map()
    throw error
  }

  return new Map(await Promise.all(entries.map(async entry => (
    [entry, await entrySize(join(directoryPath, entry))]
  ))))
}

function sumEntries(entrySizes, entryNames) {
  if (!(entrySizes instanceof Map)) return null
  return entryNames.reduce((total, entry) => total + (entrySizes.get(entry) ?? 0), 0)
}

async function readSize(read, label) {
  try {
    return await read()
  } catch (error) {
    console.warn(`Could not calculate ${label} storage usage`, error)
    return null
  }
}

export async function directorySize(directoryPath) {
  let entries
  try {
    entries = await readdir(directoryPath, { withFileTypes: true })
  } catch (error) {
    return sizeOfMissingEntry(error)
  }

  const sizes = await Promise.all(entries.map(entry => {
    const entryPath = join(directoryPath, entry.name)
    if (entry.isDirectory()) return directorySize(entryPath)
    if (entry.isFile()) return fileSize(entryPath)
    return 0
  }))
  return sizes.reduce((total, size) => total + size, 0)
}

export async function getStorageUsage() {
  const userDataPath = app.getPath('userData')
  const entrySizes = await readSize(() => profileEntrySizes(userDataPath), 'profile directory')
  const fileEntries = Object.entries(USER_DATA_FILES).map(([key, fileNames]) => (
    [key, sumEntries(entrySizes, [fileNames].flat())]
  ))
  // Each category includes the data of every separate profile.
  if (entrySizes instanceof Map) {
    const totals = Object.fromEntries(fileEntries)
    for (const [entry, size] of entrySizes) {
      const kind = PROFILE_DATASTORE_FILE.exec(entry)?.[1]
      if (kind) totals[PROFILE_DATASTORE_CATEGORIES[kind]] += size
    }
    fileEntries.splice(0, fileEntries.length, ...Object.entries(totals))
  }
  const categorizedUsage = {
    ...Object.fromEntries(fileEntries),
    httpCache: sumEntries(entrySizes, ['Cache']),
    tabPreviews: sumEntries(entrySizes, [basename(tabPreviewStorage.directory())]),
    playerCache: sumEntries(entrySizes, ['player_cache']),
    // The managed yt-dlp, FFmpeg and FFprobe, see src/main/ytDlpBinaries.js
    downloadTools: sumEntries(entrySizes, ['yt-dlp']),
    browserCacheData: sumEntries(entrySizes, BROWSER_CACHE_ENTRIES),
    browserRuntimeData: sumEntries(entrySizes, BROWSER_RUNTIME_ENTRIES)
  }
  const profileTotal = entrySizes instanceof Map
    ? [...entrySizes.values()].reduce((total, size) => total + size, 0)
    : null
  const categorizedSizes = Object.values(categorizedUsage)
  const otherProfileData = Number.isFinite(profileTotal) && categorizedSizes.every(Number.isFinite)
    ? Math.max(profileTotal - categorizedSizes.reduce((total, size) => total + size, 0), 0)
    : null

  return {
    ...categorizedUsage,
    otherProfileData,
    profileTotal
  }
}

export async function clearStorage(category) {
  const userDataPath = app.getPath('userData')
  switch (category) {
    case 'http-cache':
      await session.defaultSession.clearCache()
      break
    case 'tab-previews':
      await TabManager.clearTabPreviewCache()
      break
    case 'yt-dlp-playback':
      await clearYtDlpPlaybackCache()
      break
    case 'player-cache':
      await rm(join(userDataPath, 'player_cache'), { force: true, recursive: true })
      break
    default:
      return false
  }
  return true
}

export async function compactStorageDatabases() {
  const results = await baseHandlers.compactAllDatastores()
  return results.every(result => result.status === 'fulfilled')
}

/**
 * @param {object} options
 * @param {() => Promise<boolean>} options.factoryReset
 */
export function setupStorageIpc({ factoryReset }) {
  handleTrusted(IpcChannels.STORAGE_GET_USAGE, () => getStorageUsage(), {})
  // Only the focused window may clear data, after the user confirmed it there.
  handleTrusted(IpcChannels.STORAGE_CLEAR, (_event, category) => clearStorage(category), false, { requireFocus: true })
  handleTrusted(IpcChannels.STORAGE_COMPACT_DATABASES, () => compactStorageDatabases(), false)
  handleTrusted(IpcChannels.STORAGE_FACTORY_RESET, () => factoryReset(), false, { requireFocus: true })
}
