import { app } from 'electron'
import path from 'path'
import asyncFs from 'fs/promises'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'

import { IpcChannels } from '../constants'
import { getLocalMediaMimeType } from '../localFiles.js'
import { createSerialQueue } from '../serialQueue.js'
import { getLocalFiles } from './localFiles'
import { choosePath, choosePathSetting } from './pathSettingPicker'
import { readSetting } from './settings'
import { EXECUTABLE_PATH_SETTINGS, TEMPLATE_DOWNLOAD_FOLDERS_SETTING } from './settingWriteGuard'
import { getSubscriptionAutoRefreshOwner } from './subscriptionAutoRefresh'
import { handleTrusted, onTrusted } from './ipc'
import { handleYtDlpCheckBinaryUpdate, handleYtDlpDownloadBinary, handleYtDlpGetInfo } from './ytDlpBinaries'
import {
  getYtDlpDownloadChatFile,
  getYtDlpDownloadFile,
  handleYtDlpCancelDownload,
  handleYtDlpClearDownloads,
  handleYtDlpControlDownload,
  handleYtDlpDownload,
  handleYtDlpGetDownloadLog,
  handleYtDlpListDownloads,
  handleYtDlpOpenDownload,
  handleYtDlpQueueAction,
  handleYtDlpRemoveDownloads,
} from './ytDlpDownloads'
import {
  handleYtDlpCancelHistoryRepair,
  handleYtDlpGetHistoryMetadata,
  handleYtDlpGetPlaybackInfo,
  handleYtDlpGetRecommendations,
  handleYtDlpGetSubtitle,
  handleYtDlpRegisterStreamRequests,
  handleYtDlpSearch,
} from './ytDlpPlayback'
import { handleChooseImportedDownloadsFolder, handleImportDownloads } from './importedDownloads'
import { getPickedFilePath, handleAddLocalTwitchVod, handleChooseLocalTwitchVodFile } from './localTwitchVods'
import {
  handleYtDlpPlaybackCacheClear,
  handleYtDlpPlaybackCacheDelete,
  handleYtDlpPlaybackCacheGet,
  handleYtDlpPlaybackCacheSet,
  handleYtDlpPlaybackCacheUsableUntil,
} from './ytDlpPlaybackCache'

/**
 * The file a downloadmedia:// address names: media or the saved chat of a
 * completed download, a file that the user picked to add to the downloads, or
 * one that they opened.
 * @param {URL} url
 * @returns {Promise<{ path: string, mode?: string } | null | undefined>} undefined for an invalid address
 */
async function getRequestedFile(url) {
  const [, name, videoId] = url.pathname.split('/')
  if (url.host === 'picked') {
    const path = getPickedFilePath(name)
    return path === null ? null : { path }
  }
  if (url.host === 'local') {
    const path = await getLocalFiles().getPath(name)
    return path === null ? null : { path }
  }
  if (!['file', 'chat'].includes(url.host) || !/^\d+$/.test(name ?? '')) return undefined
  if (url.host === 'file') return await getYtDlpDownloadFile(Number(name), videoId ?? '', url.searchParams.get('path'))
  const path = await getYtDlpDownloadChatFile(Number(name))
  return path === null ? null : { path }
}

/**
 * Serves completed downloads and opened files to the player through downloadmedia://, with
 * byte ranges so that it can seek.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
export async function handleDownloadMediaRequest(request) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
  }

  const file = await getRequestedFile(new URL(request.url))
  if (file === undefined) return new Response(null, { status: 400 })
  if (file === null) return new Response(null, { status: 404 })

  let fileSize
  try {
    const fileStats = await asyncFs.stat(file.path)
    if (!fileStats.isFile()) {
      return new Response(null, { status: 404 })
    }
    fileSize = fileStats.size
  } catch {
    return new Response(null, { status: 404 })
  }
  const extension = path.extname(file.path).toLowerCase()
  const mimeType = file.mode === 'audio' && extension === '.webm'
    ? 'audio/webm'
    : file.mode === 'audio' && extension === '.mp4'
      ? 'audio/mp4'
      : getLocalMediaMimeType(file.path) ?? 'application/octet-stream'
  const headers = {
    'Accept-Ranges': 'bytes',
    'Content-Type': mimeType
  }
  if (fileSize === 0) {
    return new Response(null, { status: 200, headers: { ...headers, 'Content-Length': '0' } })
  }
  const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '')
  let start = 0
  let end = fileSize - 1
  let status = 200

  if (rangeMatch !== null) {
    const [, rawStart, rawEnd] = rangeMatch
    if (rawStart === '') {
      const suffixLength = Number(rawEnd)
      start = Math.max(0, fileSize - suffixLength)
    } else {
      start = Number(rawStart)
      if (rawEnd !== '') end = Math.min(Number(rawEnd), end)
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= fileSize) {
      return new Response(null, {
        status: 416,
        headers: { ...headers, 'Content-Range': `bytes */${fileSize}` }
      })
    }
    status = 206
    headers['Content-Range'] = `bytes ${start}-${end}/${fileSize}`
  }

  headers['Content-Length'] = String(end - start + 1)
  const body = request.method === 'HEAD'
    ? null
    : Readable.toWeb(createReadStream(file.path, { start, end }))
  return new Response(body, { status, headers })
}

/**
 * Registers the yt-dlp handlers for downloads, metadata, the playback cache,
 * binary updates and the settings file pickers.
 * @param {object} options
 * @param {(settingKey: string, value: unknown) => Promise<unknown>} options.updateSettingFromMain
 */
export function setupYtDlpIpc({ updateSettingFromMain }) {
  /**
   * @param {import('electron').IpcMainInvokeEvent} event
   * @param {string} settingId
   * @param {string} fallbackPath
   * @param {import('electron').OpenDialogOptions} dialogOptions
   */
  function choose(event, settingId, fallbackPath, dialogOptions) {
    return choosePathSetting({ webContents: event.sender, settingId, fallbackPath, dialogOptions, updateSettingFromMain })
  }

  handleTrusted(IpcChannels.YT_DLP_DOWNLOAD, (event, payload, retryDownloadId) => {
    const subscriptionAutoRefreshOwner = getSubscriptionAutoRefreshOwner()
    const automaticDownloadAuthorized = subscriptionAutoRefreshOwner?.webContents.id === event.sender.id &&
      payload?.refreshOwnerTabId === subscriptionAutoRefreshOwner.tabId
    return handleYtDlpDownload(event, payload, retryDownloadId, automaticDownloadAuthorized)
  }, null)

  onTrusted(IpcChannels.YT_DLP_CANCEL_DOWNLOAD, handleYtDlpCancelDownload)

  // Channel, handler, what other senders receive, and whether only a focused
  // window may call it
  for (const [channel, handler, untrustedResult, requireFocus] of [
    [IpcChannels.YT_DLP_CONTROL_DOWNLOAD, handleYtDlpControlDownload, false, true],
    [IpcChannels.YT_DLP_QUEUE_ACTION, handleYtDlpQueueAction, false, true],
    [IpcChannels.YT_DLP_LIST_DOWNLOADS, handleYtDlpListDownloads, []],
    [IpcChannels.CHOOSE_LOCAL_TWITCH_VOD_FILE, handleChooseLocalTwitchVodFile, null, true],
    [IpcChannels.ADD_LOCAL_TWITCH_VOD, handleAddLocalTwitchVod, null, true],
    [IpcChannels.CHOOSE_IMPORTED_DOWNLOADS_FOLDER, handleChooseImportedDownloadsFolder, null, true],
    [IpcChannels.IMPORT_DOWNLOADS, handleImportDownloads, null, true],
    [IpcChannels.YT_DLP_CLEAR_DOWNLOADS, handleYtDlpClearDownloads, false, true],
    [IpcChannels.YT_DLP_GET_DOWNLOAD_LOG, handleYtDlpGetDownloadLog, null],
    [IpcChannels.YT_DLP_OPEN_DOWNLOAD, handleYtDlpOpenDownload, false, true],
    [IpcChannels.YT_DLP_REMOVE_DOWNLOADS, handleYtDlpRemoveDownloads, [], true],

    [IpcChannels.YT_DLP_GET_INFO, handleYtDlpGetInfo, null],

    [IpcChannels.YT_DLP_GET_SUBTITLE, handleYtDlpGetSubtitle, null],
    [IpcChannels.YT_DLP_CANCEL_HISTORY_REPAIR, handleYtDlpCancelHistoryRepair, undefined],
    [IpcChannels.YT_DLP_GET_HISTORY_METADATA, handleYtDlpGetHistoryMetadata, null],
    [IpcChannels.YT_DLP_GET_PLAYBACK_INFO, handleYtDlpGetPlaybackInfo, null],
    [IpcChannels.YT_DLP_REGISTER_STREAM_REQUESTS, handleYtDlpRegisterStreamRequests, false],
    [IpcChannels.YT_DLP_GET_RECOMMENDATIONS, handleYtDlpGetRecommendations, null],
    [IpcChannels.YT_DLP_SEARCH, handleYtDlpSearch, null],
    [IpcChannels.YT_DLP_PLAYBACK_CACHE_GET, handleYtDlpPlaybackCacheGet, null],
    [IpcChannels.YT_DLP_PLAYBACK_CACHE_SET, handleYtDlpPlaybackCacheSet, false],
    [IpcChannels.YT_DLP_PLAYBACK_CACHE_USABLE_UNTIL, handleYtDlpPlaybackCacheUsableUntil, null],
    [IpcChannels.YT_DLP_PLAYBACK_CACHE_DELETE, handleYtDlpPlaybackCacheDelete, false],
    [IpcChannels.YT_DLP_PLAYBACK_CACHE_CLEAR, handleYtDlpPlaybackCacheClear, false],

    [IpcChannels.YT_DLP_CHECK_BINARY_UPDATE, handleYtDlpCheckBinaryUpdate, null],
    [IpcChannels.YT_DLP_DOWNLOAD_BINARY, handleYtDlpDownloadBinary, null],
  ]) {
    handleTrusted(channel, handler, untrustedResult, { requireFocus })
  }

  // Picked paths are saved here instead of by the renderer, which may only
  // reset them (see settingWriteGuard.js).
  handleTrusted(IpcChannels.CHOOSE_EXECUTABLE, async (event, settingId) => {
    if (!EXECUTABLE_PATH_SETTINGS.includes(settingId)) {
      return
    }

    /** @type {import('electron').FileFilter[]} */
    const filters = process.platform === 'win32'
      ? [
          { name: 'Executable Files', extensions: ['exe'] },
          { name: 'All Files', extensions: ['*'] }
        ]
      : [{ name: 'All Files', extensions: ['*'] }]

    return await choose(event, settingId, app.getPath('home'), { properties: ['openFile'], filters })
  })

  // yt-dlp saves the cookie jar back to this file, so it is a write path.
  handleTrusted(IpcChannels.YT_DLP_CHOOSE_COOKIES, async (event) => {
    return await choose(event, 'ytDlpPlaybackCookiesPath', app.getPath('home'), {
      properties: ['openFile'],
      filters: [
        { name: 'Cookie Files', extensions: ['txt'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    })
  })

  handleTrusted(IpcChannels.YT_DLP_CHOOSE_BROWSER_PROFILE, async (event) => {
    return await choose(event, 'ytDlpPlaybackCookiesBrowserProfile', app.getPath('home'), { properties: ['openDirectory'] })
  })

  handleTrusted(IpcChannels.YT_DLP_CHOOSE_DOWNLOAD_FOLDER, async (event) => {
    return await choose(event, 'ytDlpDownloadFolderPath', app.getPath('downloads'), { properties: ['openDirectory'] })
  })

  // Two windows can pick a folder at the same time
  const queueTemplateFolder = createSerialQueue()
  // Templates keep their folder themselves, so downloads check it against the picked ones.
  handleTrusted(IpcChannels.YT_DLP_CHOOSE_TEMPLATE_FOLDER, async (event) => {
    const folder = await choosePath(event.sender, {
      properties: ['openDirectory'],
      defaultPath: await readSetting('ytDlpDownloadFolderPath') || app.getPath('downloads')
    })
    if (folder !== undefined) {
      await queueTemplateFolder(async () => {
        const folders = await readSetting(TEMPLATE_DOWNLOAD_FOLDERS_SETTING) ?? []
        if (!folders.includes(folder)) await updateSettingFromMain(TEMPLATE_DOWNLOAD_FOLDERS_SETTING, [...folders, folder])
      })
    }
    return folder
  })
}
