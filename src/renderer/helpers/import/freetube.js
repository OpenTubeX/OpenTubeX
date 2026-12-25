// OpenTubeX's and FreeTube's own exports, which hold one JSON record per row.
// These were upstream's `importFreeTubeWatchHistory` and
// `importFreeTubeSearchHistory` in DataSettings.vue.

import { parseExportedSearchHistoryEntry } from '../../../search-history.js'
import { isRecord } from '../../../sharedUtils.js'
import { normalizeHttpUrl } from '../rssFeedParser.js'
import { importResult } from './records.js'

const REQUIRED_HISTORY_KEYS = [
  'author',
  'authorId',
  'isLive',
  'lengthSeconds',
  'published',
  'timeWatched',
  'title',
  'type',
  'videoId',
  'watchProgress',
]

const OPTIONAL_HISTORY_KEYS = [
  // `_id` absent if marked as watched manually
  '_id',
  'lastViewedPlaylistId',
  'lastViewedPlaylistItemId',
  'lastViewedPlaylistType',
  'isMembersOnly',
  'isMusic',
  'isUpcoming',
  'isWatched',
  'liveNow',
  'viewCount',
  'description',
]

// Media from other sites can't derive its images from its ID like YouTube videos
const HISTORY_IMAGE_KEYS = [
  'authorThumbnail',
  'thumbnail',
]

const IGNORED_HISTORY_KEYS = [
  'paid',
  // Marks a repair this device still has to sync
  'pendingDurationRepair',
]

/**
 * The watch history export. Each record's latest row wins.
 * @param {unknown[]} rows
 */
export function convertFreeTubeWatchHistory(rows) {
  const historyItems = new Map()
  const unknownKeys = new Set()
  let skipped = 0

  for (const historyData of rows) {
    // We would technically already be done by the time the data is parsed,
    // however we want to limit the possibility of malicious data being sent
    // to the app, so we'll only grab the data we need here.
    if (!isRecord(historyData)) {
      skipped++
      console.error('Invalid history record:', historyData)
      continue
    }

    const historyObject = {}
    for (const key of Object.keys(historyData)) {
      if (REQUIRED_HISTORY_KEYS.includes(key) || OPTIONAL_HISTORY_KEYS.includes(key)) {
        historyObject[key] = historyData[key]
      } else if (HISTORY_IMAGE_KEYS.includes(key)) {
        if (historyData[key] === '' || normalizeHttpUrl(historyData[key]) !== null) historyObject[key] = historyData[key]
      } else if (!IGNORED_HISTORY_KEYS.includes(key)) {
        unknownKeys.add(key)
      }
      // Else do not import the key
    }

    const missingKeys = REQUIRED_HISTORY_KEYS.filter(key => !Object.hasOwn(historyObject, key))
    if (missingKeys.length > 0) {
      skipped++
      console.error('Missing Keys: ', missingKeys, historyData)
      continue
    }
    // FreeTube history export does not have this data if the video was marked as watched manually, setting default value
    historyObject.description = historyObject.description ?? ''
    historyItems.set(historyObject.videoId, historyObject)
  }

  return importResult([...historyItems.values()], skipped, unknownKeys)
}

/**
 * The search history export
 * @param {unknown[]} rows
 */
export function convertFreeTubeSearchHistory(rows) {
  const entries = []
  let skipped = 0
  for (const record of rows) {
    const entry = parseExportedSearchHistoryEntry(record)
    if (entry === null) {
      skipped++
      console.error('Missing keys:', record)
    } else {
      entries.push(entry)
    }
  }
  return importResult(entries, skipped)
}
