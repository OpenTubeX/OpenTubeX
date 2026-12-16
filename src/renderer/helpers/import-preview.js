import { getSearchHistoryEntryKeyFromEntry } from '../../search-history.js'
import { migrateLegacySettings } from '../../datastores/settingsMigrations.js'
import { parseTakeoutSearchHistory, parseTakeoutSubscriptions, parseTakeoutWatchHistory } from './import/takeout.js'
import { forEachTakeoutImportEntry, nameImportedPlaylists } from './youtube-takeout-zip.js'

function countRecords(imported, current, key) {
  const existing = new Set(current.map(key))
  const incoming = new Set(imported.map(key))
  return {
    added: [...incoming].filter(id => !existing.has(id)).length,
    existing: [...incoming].filter(id => existing.has(id)).length,
    skipped: 0,
  }
}

export function previewBackupImport(data, current) {
  const rows = []
  const keys = { profiles: record => record._id, playlists: record => record._id, history: record => record.videoId, searchHistory: getSearchHistoryEntryKeyFromEntry, watchStats: record => record.date, commentPins: record => record._id }
  for (const category of Object.keys(data)) {
    // Separate profiles' data merges into their own data.
    if (category === 'profileData') continue
    if (category === 'settings') {
      const settings = migrateLegacySettings(data.settings)
      // Backups hold the own settings of profiles under `profileSettings`.
      const accepted = Object.keys(settings).filter(key => Object.hasOwn(current.settings, key) || key === 'profileSettings')
      rows.push({ category, added: 0, existing: accepted.length, skipped: Object.keys(settings).length - accepted.length, effect: 'Settings effect' })
    } else {
      rows.push({
        category,
        ...countRecords(category === 'watchStats' ? data.watchStats.records : data[category], current[category], keys[category]),
        effect: {
          profiles: 'Details effect', playlists: 'Details effect', history: 'Merge effect', searchHistory: 'Merge effect', watchStats: 'Merge effect', commentPins: 'Merge effect',
        }[category]
      })
    }
  }
  if (data.profiles) {
    const memberships = profiles => profiles.flatMap(profile => profile.subscriptions.map(channel => ({ key: JSON.stringify([profile._id, channel.id]) })))
    rows.splice(rows.findIndex(row => row.category === 'profiles') + 1, 0, {
      category: 'profiles',
      unit: 'Subscriptions.Subscriptions',
      ...countRecords(memberships(data.profiles), memberships(current.profiles), record => record.key),
      effect: 'Merge effect',
    })
  }
  return rows
}

/**
 * The sections of a NewPipe backup, which import into the active profile like a Takeout's
 * @param {Record<string, object[]>} data
 * @param {Record<string, object[]>} current
 */
export function previewNewPipeImport(data, current) {
  const keys = { subscriptions: record => record.id, playlists: record => record.playlistName, history: record => record.videoId, searchHistory: getSearchHistoryEntryKeyFromEntry }
  const effects = { subscriptions: 'Subscriptions effect', playlists: 'Details effect', history: 'History merge effect', searchHistory: 'Merge effect' }
  return Object.keys(data).map(category => ({
    category,
    // The import numbers the names of playlists that share one, which adds each.
    ...countRecords(category === 'playlists' ? nameImportedPlaylists(data.playlists) : data[category], current[category], keys[category]),
    effect: effects[category],
  }))
}

/** Retain only identifiers while streaming the archive, never all decoded contents. */
export async function previewTakeoutImport(file, entries, current) {
  const categories = [...new Set(entries.map(entry => entry.type))]
  const incoming = Object.fromEntries(categories.map(category => [category, new Set()]))
  const skipped = Object.fromEntries(categories.map(category => [category, 0]))
  const failedFiles = Object.fromEntries(categories.map(category => [category, 0]))
  await forEachTakeoutImportEntry(file, new Set(categories), entries, entry => {
    let ids
    if (entry.type === 'subscriptions') {
      ids = parseTakeoutSubscriptions(entry).map(channel => channel.id)
    } else if (entry.type === 'playlists') {
      ids = [entry.playlist.playlistName]
    } else if (entry.type === 'history') {
      const history = JSON.parse(entry.content)
      const parsed = parseTakeoutWatchHistory(history)
      skipped.history += parsed.skipped
      ids = parsed.records.map(record => record.videoId)
    } else {
      const history = JSON.parse(entry.content)
      const parsed = parseTakeoutSearchHistory(history)
      skipped.searchHistory += parsed.skipped
      ids = parsed.records.map(getSearchHistoryEntryKeyFromEntry)
    }
    for (const id of ids) incoming[entry.type].add(id)
  }, (_error, category) => { failedFiles[category]++ })
  const keys = { subscriptions: record => record.id, playlists: record => record.playlistName, history: record => record.videoId, searchHistory: getSearchHistoryEntryKeyFromEntry }
  return categories.map(category => {
    const existing = new Set(current[category].map(keys[category]))
    const ids = [...incoming[category]]
    return {
      category,
      added: ids.filter(id => !existing.has(id)).length,
      existing: ids.filter(id => existing.has(id)).length,
      skipped: skipped[category],
      failedFiles: failedFiles[category],
      effect: { subscriptions: 'Subscriptions effect', playlists: 'Details effect', history: 'History merge effect', searchHistory: 'Merge effect' }[category],
    }
  })
}
