import { app, shell } from 'electron'
import { constants as fsConstants, existsSync } from 'node:fs'
import asyncFs from 'node:fs/promises'
import path from 'node:path'

import { IpcChannels } from '../constants'
import * as baseHandlers from '../datastores/handlers/base'
import { handleTrusted } from './ipc'
import { chooseImageFolder } from './screenshotFolderIpc'
import { writeFileAtomic } from './writeFileAtomic'
import { writeNewFile } from './writeNewFile'

const VIDEO_ID_REGEX = /^[\w-]{11}$/
const MAX_RECORDED_THUMBNAILS = 10_000

let recordWrite = Promise.resolve()
// Videos whose automatic save is in progress, which windows refreshing at the same time skip
const automaticSaves = new Set()

function getRecordPath() {
  return path.join(app.getPath('userData'), 'saved-thumbnails.json')
}

/** @type {Promise<Map<string, { path: string, savedAt: number }>> | null} */
let recordsLoad = null

/** Windows that ask while the file is read share the read, so none sees an incomplete record. */
function loadRecords() {
  // A failed read is retried later, so a save does not replace the file with an empty record.
  recordsLoad ??= readRecords().catch((error) => {
    recordsLoad = null
    throw error
  })
  return recordsLoad
}

async function readRecords() {
  const records = new Map()
  let contents
  try {
    contents = await asyncFs.readFile(getRecordPath(), 'utf8')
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

/**
 * @param {string} videoId
 * @param {string} filePath
 */
async function recordThumbnail(videoId, filePath) {
  let loaded
  try {
    loaded = await loadRecords()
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

/** @returns {Promise<string | undefined>} */
async function getWritableFolder() {
  const folderPath = (await baseHandlers.settings._findOne('thumbnailFolderPath'))?.value
  if (typeof folderPath !== 'string' || folderPath.length === 0) return

  try {
    await asyncFs.access(path.normalize(folderPath), fsConstants.W_OK)
    return path.normalize(folderPath)
  } catch {}
}

/** Lets windows pick the thumbnail folder and save thumbnails into it. */
export function setupThumbnailSavingIpc() {
  handleTrusted(IpcChannels.CHOOSE_THUMBNAIL_FOLDER, async (event) => {
    const currentPath = (await baseHandlers.settings._findOne('thumbnailFolderPath'))?.value
    return await chooseImageFolder(event.sender, currentPath, 'thumbnailFolderPath')
  })

  handleTrusted(IpcChannels.HAS_SAVED_THUMBNAIL, async (_event, videoId) => {
    return typeof videoId === 'string' && (await loadRecords()).has(videoId)
  })

  handleTrusted(IpcChannels.SAVE_THUMBNAIL, async (event, videoId, fileName, data, automatic) => {
    if (typeof videoId !== 'string' || !VIDEO_ID_REGEX.test(videoId) ||
      typeof fileName !== 'string' || !(data instanceof ArrayBuffer)) {
      return null
    }
    if (automatic === true) {
      // Claim the video before waiting, so a window refreshing at the same time skips it.
      if (automaticSaves.has(videoId)) return null
      automaticSaves.add(videoId)
    }
    try {
      if (automatic === true && (await loadRecords()).has(videoId)) return null
      return await saveThumbnail(event, videoId, fileName, data, automatic === true)
    } finally {
      if (automatic === true) automaticSaves.delete(videoId)
    }
  })

  handleTrusted(IpcChannels.SHOW_SAVED_THUMBNAIL, async (_event, videoId) => {
    const filePath = typeof videoId === 'string' ? (await loadRecords().catch(() => null))?.get(videoId)?.path : undefined
    if (filePath === undefined || !existsSync(filePath)) return false
    shell.showItemInFolder(filePath)
    return true
  })
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {string} videoId
 * @param {string} fileName
 * @param {ArrayBuffer} data
 * @param {boolean} automatic
 * @returns {Promise<{ path: string } | null>}
 */
async function saveThumbnail(event, videoId, fileName, data, automatic) {
  // Only write directly inside the chosen folder.
  if (path.basename(fileName) !== fileName || fileName === '.' || fileName === '..') {
    throw new Error('Invalid file name')
  }

  let directory = await getWritableFolder()
  // Like screenshots, ask for a folder when none is set or it is no longer
  // writable, for example after the settings moved to another computer.
  // Automatic saves leave that to the next manual save.
  if (directory === undefined) {
    if (automatic) return null
    directory = await chooseImageFolder(event.sender, undefined, 'thumbnailFolderPath')
    if (typeof directory !== 'string' || directory.length === 0) return null
    directory = path.normalize(directory)
  }

  let filePath
  try {
    await asyncFs.mkdir(directory, { recursive: true })
    filePath = await writeNewFile(directory, fileName, data)
  } catch (error) {
    console.error('SAVE_THUMBNAIL failed', error)
    // Don't expose the real error to the renderer
    // eslint-disable-next-line preserve-caught-error
    throw new Error('Failed to save')
  }

  await recordThumbnail(videoId, filePath)
  return { path: filePath }
}
