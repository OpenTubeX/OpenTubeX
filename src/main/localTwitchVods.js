import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'

import { DOWNLOADED_MEDIA_MIME_TYPES } from '../constants'
import { addLocalTwitchVod } from './ytDlpDownloads'

/**
 * Twitch VODs that the user saved with other tools, added to the downloads
 * together with their chat. The renderer only gets a token of each file that
 * the user picked, as it may not name files itself.
 */

/** The names chat files have next to their video. TwitchDownloader names both the same. */
const CHAT_SUFFIXES = ['.chat.json', '.chat.json.gz', '.json', '.json.gz']
const MAX_PICKED_FILES = 20

/** @type {Map<string, { path: string, kind: 'media' | 'chat' }>} */
const pickedFiles = new Map()

/**
 * @param {string} path
 * @param {'media' | 'chat'} kind
 */
function rememberPickedFile(path, kind) {
  const token = randomUUID()
  pickedFiles.set(token, { path, kind })
  for (const oldest of pickedFiles.keys()) {
    if (pickedFiles.size <= MAX_PICKED_FILES) break
    pickedFiles.delete(oldest)
  }
  return { token, name: basename(path), url: `downloadmedia://picked/${token}` }
}

/**
 * The file a `downloadmedia://picked/` address names, for the renderer to read
 * a picked chat and the length of a picked video.
 * @param {string | undefined} token
 * @returns {string | null}
 */
export function getPickedFilePath(token) {
  return pickedFiles.get(token ?? '')?.path ?? null
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {'media' | 'chat'} kind
 * @returns {Promise<{ token: string, name: string, url: string, chat?: { token: string, name: string, url: string } } | null>}
 *   the file, and for a video also the chat that lies next to it
 */
export async function handleChooseLocalTwitchVodFile(event, kind) {
  if (kind !== 'media' && kind !== 'chat') return null
  /** @type {import('electron').OpenDialogOptions} */
  const options = {
    properties: ['openFile'],
    defaultPath: app.getPath('downloads'),
    filters: kind === 'media'
      ? [{ name: 'Video and Audio Files', extensions: Object.keys(DOWNLOADED_MEDIA_MIME_TYPES) }]
      : [{ name: 'Chat Files', extensions: ['json', 'gz'] }, { name: 'All Files', extensions: ['*'] }]
  }
  const window = BrowserWindow.fromWebContents(event.sender)
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null

  const path = result.filePaths[0]
  const file = rememberPickedFile(path, kind)
  if (kind === 'chat') return file
  const base = path.replace(/\.[^./\\]+$/, '')
  const chatPath = CHAT_SUFFIXES.map(suffix => base + suffix).find(existsSync)
  return chatPath === undefined ? file : { ...file, chat: rememberPickedFile(chatPath, 'chat') }
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {any} vod the tokens of its files, and what its chat and the player know about it
 */
export async function handleAddLocalTwitchVod(event, vod) {
  const media = pickedFiles.get(vod?.media)
  const chat = pickedFiles.get(vod?.chat)
  if (media?.kind !== 'media' || chat?.kind !== 'chat' || !existsSync(media.path) || !existsSync(chat.path)) {
    return { error: 'ENOENT' }
  }
  return await addLocalTwitchVod({ path: media.path, chatFile: chat.path }, vod)
}
