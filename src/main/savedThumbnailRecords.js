// @ts-check

import { readJsonState } from './readJsonState.js'
import { writeFileAtomic } from './writeFileAtomic.js'
import { isRecord, isVideoId, normalizeHttpUrl } from '../sharedUtils.js'

const MAX_RECORDED_THUMBNAILS = 10_000

/**
 * YouTube videos have their ID, and media from other sites its address.
 * @param {unknown} value
 * @returns {value is string}
 */
export function isThumbnailVideoId(value) {
  return isVideoId(value) || (typeof value === 'string' && normalizeHttpUrl(value) === value)
}

/** @typedef {Map<string, { path: string }>} SavedThumbnailRecords */

/**
 * Keeps the record of saved thumbnails, so automatic saves skip videos saved
 * before, also after a restart.
 * @param {() => string} getRecordPath
 */
export function createSavedThumbnailRecords(getRecordPath) {
  /** @type {Promise<SavedThumbnailRecords> | null} */
  let recordsLoad = null
  let recordWrite = Promise.resolve()

  /**
   * Windows that ask while the file is read share the read, so none sees an
   * incomplete record. A failed read is retried later, so a save does not
   * replace the file with an empty record.
   * @returns {Promise<SavedThumbnailRecords>}
   */
  function load() {
    recordsLoad ??= readRecords(getRecordPath()).catch((error) => {
      recordsLoad = null
      throw error
    })
    return recordsLoad
  }

  /**
   * @param {string} videoId
   * @param {string} filePath
   */
  async function record(videoId, filePath) {
    let loaded
    try {
      loaded = await load()
    } catch (error) {
      // The image is saved, so only the record misses it.
      console.error('Failed to read the saved thumbnails', error)
      return
    }
    // Keep the newest entries last, so the oldest ones go first.
    loaded.delete(videoId)
    loaded.set(videoId, { path: filePath })
    for (const oldVideoId of loaded.keys()) {
      if (loaded.size <= MAX_RECORDED_THUMBNAILS) break
      loaded.delete(oldVideoId)
    }

    const data = JSON.stringify(Object.fromEntries(loaded))
    recordWrite = recordWrite.then(() => writeFileAtomic(getRecordPath(), data)).catch(error => {
      console.error('Failed to record the saved thumbnail', error)
    })
    await recordWrite
  }

  return { load, record }
}

/**
 * @param {string} recordPath
 * @returns {Promise<SavedThumbnailRecords>}
 */
async function readRecords(recordPath) {
  const records = await readJsonState(recordPath, 'thumbnail records', isRecord) ?? {}
  return new Map(Object.entries(records)
    .filter(([videoId, record]) => isThumbnailVideoId(videoId) && typeof record?.path === 'string')
    .map(([videoId, { path }]) => [videoId, { path }]))
}
