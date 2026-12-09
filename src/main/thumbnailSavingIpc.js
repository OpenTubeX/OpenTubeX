import { app, nativeImage, net, shell } from 'electron'
import { constants as fsConstants, existsSync } from 'node:fs'
import asyncFs from 'node:fs/promises'
import path from 'node:path'

import { IpcChannels } from '../constants'
import * as baseHandlers from '../datastores/handlers/base'
import { handleTrusted } from './ipc'
import { isInvidiousInstanceUrl } from './invidiousAuthorization'
import {
  DEFAULT_THUMBNAIL_FILENAME_PATTERN,
  getThumbnailExtension,
  getThumbnailFileDate,
  getThumbnailUrls,
  MISSING_THUMBNAIL_SIZE,
  parseThumbnailFileName
} from '../renderer/helpers/thumbnailFileName'
import { createSavedThumbnailRecords } from './savedThumbnailRecords'
import { chooseImageFolder } from './screenshotFolderIpc'
import { writeNewFile } from './writeNewFile'
import { readAtMost } from './utils'

const VIDEO_ID_REGEX = /^[\w-]{11}$/
const THUMBNAIL_TIMEOUT_MS = 20_000
const MAX_THUMBNAIL_BYTES = 16 * 1024 * 1024

// Videos whose automatic save is in progress, which windows refreshing at the same time skip
const automaticSaves = new Set()

const records = createSavedThumbnailRecords(() => path.join(app.getPath('userData'), 'saved-thumbnails.json'))
const loadRecords = records.load
const recordThumbnail = records.record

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

/**
 * Saves the thumbnails that a refresh found while every window was closed,
 * like the windows' automatic saves: into the saved folder, named with the
 * pattern, and recorded so later saves skip them.
 * @param {{ channelName?: string, videos?: { videoId: string, title?: string, author?: string, published?: number }[] }} found
 * @param {{ thumbnails: { pattern?: string, baseUrl?: string }, instanceUrl?: string, authorization?: string | null }} configuration
 */
export async function saveClosedAppThumbnails({ channelName, videos }, { thumbnails, instanceUrl, authorization }) {
  if (!Array.isArray(videos) || typeof thumbnails?.baseUrl !== 'string') return
  const directory = await getWritableFolder()
  if (directory === undefined) return

  for (const video of videos) {
    const videoId = video?.videoId
    if (typeof videoId !== 'string' || !VIDEO_ID_REGEX.test(videoId) || automaticSaves.has(videoId)) continue
    automaticSaves.add(videoId)
    try {
      if ((await loadRecords()).has(videoId)) continue
      const fileName = parseThumbnailFileName(thumbnails.pattern || DEFAULT_THUMBNAIL_FILENAME_PATTERN, {
        date: getThumbnailFileDate(video.published),
        videoId,
        title: video.title,
        channelName: video.author || channelName
      }, key => key)
      const urls = getThumbnailUrls(thumbnails.baseUrl, videoId)
      const { data, extension } = await fetchThumbnail(urls, url => (
        authorization && instanceUrl && isInvidiousInstanceUrl(url, instanceUrl) ? authorization : null
      ))
      const filePath = await writeNewFile(directory, `${fileName}.${extension}`, data)
      await recordThumbnail(videoId, filePath)
    } catch (error) {
      // A later refresh tries again.
      console.error(`Failed to save the thumbnail of ${videoId} in the background`, error)
    } finally {
      automaticSaves.delete(videoId)
    }
  }
}

/**
 * Loads the largest available size through the session, which uses the
 * configured proxy.
 * @param {string[]} urls
 * @param {(url: string) => string | null} authorizationFor
 * @returns {Promise<{ data: ArrayBuffer, extension: string }>}
 */
async function fetchThumbnail(urls, authorizationFor) {
  let lastError = new Error('No thumbnail')
  for (const [index, url] of urls.entries()) {
    try {
      const authorization = authorizationFor(url)
      const response = await net.fetch(url, {
        headers: authorization ? { Authorization: authorization } : {},
        // Never forward the credentials elsewhere.
        redirect: authorization ? 'error' : 'follow',
        signal: AbortSignal.timeout(THUMBNAIL_TIMEOUT_MS)
      })
      const mimeType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? ''
      if (!response.ok || !mimeType.startsWith('image/') || Number(response.headers.get('content-length')) > MAX_THUMBNAIL_BYTES) {
        lastError = new Error(`HTTP ${response.status}`)
        await response.body?.cancel()
        continue
      }
      // The length can be missing or wrong, so the limit also bounds the read.
      const { data: body, complete } = await readAtMost(response, MAX_THUMBNAIL_BYTES)
      if (!complete) throw new Error('Thumbnail is too large')
      const data = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
      // YouTube answers a missing size with a placeholder, so try the next size.
      // Formats that cannot be decoded are saved as they are.
      const { width, height } = nativeImage.createFromBuffer(Buffer.from(data)).getSize()
      if (index < urls.length - 1 && width === MISSING_THUMBNAIL_SIZE.width && height === MISSING_THUMBNAIL_SIZE.height) {
        lastError = new Error('Missing thumbnail size')
        continue
      }
      return { data, extension: getThumbnailExtension(mimeType, url) }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}
