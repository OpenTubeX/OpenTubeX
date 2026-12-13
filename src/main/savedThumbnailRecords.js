// @ts-check
import { readFile } from 'node:fs/promises'

import { writeFileAtomic } from './writeFileAtomic.js'

const VIDEO_ID_REGEX = /^[\w-]{11}$/
const MAX_RECORDED_THUMBNAILS = 10_000

/** @typedef {Map<string, { path: string, savedAt: number }>} SavedThumbnailRecords */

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
    loaded.set(videoId, { path: filePath, savedAt: Date.now() })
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
  /** @type {SavedThumbnailRecords} */
  const records = new Map()
  let contents
  try {
    contents = await readFile(recordPath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return records
    throw error
  }
  try {
    for (const [videoId, record] of Object.entries(JSON.parse(contents))) {
      if (VIDEO_ID_REGEX.test(videoId) && typeof record?.path === 'string') {
        records.set(videoId, { path: record.path, savedAt: Number(record.savedAt) || 0 })
      }
    }
  } catch (error) {
    // A corrupted record cannot be recovered, so start a new one.
    console.error('Failed to parse the saved thumbnails', error)
  }
  return records
}
