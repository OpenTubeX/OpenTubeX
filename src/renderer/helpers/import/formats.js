// The formats that the history, search history and playlist imports detect
// in a picked file, tried in order. `detect` checks the parsed file: the rows
// of a `.db` file, or the JSON of a `.json` file. `convert` returns an
// `ImportResult` (see records.js), and `rule` tells how its records merge
// with the saved ones. NewPipe's backup ZIPs are read in a background job.

import { convertFreeTubeSearchHistory, convertFreeTubeWatchHistory } from './freetube.js'
import { convertInvidiousPlaylists, convertInvidiousWatchHistory, isInvidiousPlaylistsExport, isInvidiousWatchHistoryExport } from './invidious.js'
import {
  convertLibreTubePlaylists,
  convertLibreTubeSearchHistory,
  convertLibreTubeWatchHistory,
  isLibreTubePlaylistsExport,
  isLibreTubeSearchHistoryBackup,
  isLibreTubeWatchHistoryBackup,
} from './libretube.js'
import { parseTakeoutSearchHistory, parseTakeoutWatchHistory } from './takeout.js'

/**
 * @typedef {{
 *   name: string,
 *   extension?: '.db' | '.json',
 *   detect: (data: any) => boolean,
 *   convert: (data: any) => import('./records.js').ImportResult,
 *   rule?: string,
 * }} ImportFormat
 */

/**
 * Rules of `History.importRecords`: `replace` keeps the export's records,
 * `undated` keeps the saved watch times over made-up ones, and `takeout`
 * fills the saved records' missing details.
 * @type {ImportFormat[]}
 */
export const HISTORY_IMPORT_FORMATS = [
  { name: 'OpenTubeX', extension: '.db', detect: Array.isArray, convert: convertFreeTubeWatchHistory, rule: 'replace' },
  { name: 'LibreTube', extension: '.json', detect: isLibreTubeWatchHistoryBackup, convert: convertLibreTubeWatchHistory, rule: 'undated' },
  { name: 'Invidious', extension: '.json', detect: isInvidiousWatchHistoryExport, convert: convertInvidiousWatchHistory, rule: 'undated' },
  { name: 'YouTube', extension: '.json', detect: Array.isArray, convert: parseTakeoutWatchHistory, rule: 'takeout' },
]

/**
 * `undated` searches have made-up times, so searches saved already keep theirs.
 * @type {ImportFormat[]}
 */
export const SEARCH_HISTORY_IMPORT_FORMATS = [
  { name: 'OpenTubeX', extension: '.db', detect: Array.isArray, convert: convertFreeTubeSearchHistory, rule: 'merge' },
  { name: 'LibreTube', extension: '.json', detect: isLibreTubeSearchHistoryBackup, convert: convertLibreTubeSearchHistory, rule: 'undated' },
  { name: 'YouTube', extension: '.json', detect: Array.isArray, convert: parseTakeoutSearchHistory, rule: 'merge' },
]

/**
 * Exports of other apps, which hold one JSON object. Anything else is a
 * playlist database. Their add times are made up, so a repeated import
 * matches videos by ID.
 * @type {ImportFormat[]}
 */
export const PLAYLIST_IMPORT_FORMATS = [
  { name: 'Invidious', detect: isInvidiousPlaylistsExport, convert: convertInvidiousPlaylists },
  { name: 'LibreTube', detect: isLibreTubePlaylistsExport, convert: convertLibreTubePlaylists },
]

const IMPORT_FORMATS = {
  history: HISTORY_IMPORT_FORMATS,
  searchHistory: SEARCH_HISTORY_IMPORT_FORMATS,
  playlists: PLAYLIST_IMPORT_FORMATS,
}

/**
 * The first format of a kind of data that a picked file matches, or null
 * @param {keyof typeof IMPORT_FORMATS} kind
 * @param {string} filename
 * @param {unknown} data the parsed file
 * @returns {ImportFormat | null}
 */
export function detectImportFormat(kind, filename, data) {
  const name = filename.toLowerCase()
  return IMPORT_FORMATS[kind].find(format => (format.extension === undefined || name.endsWith(format.extension)) && format.detect(data)) ?? null
}
