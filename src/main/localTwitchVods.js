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

/**
 * The files the prompt can still add, by the window and what they are to it:
 * the video, the chat next to it, or the chat the user picked. A window's next
 * pick replaces its last one of the same role.
 * @type {Map<string, { token: string, path: string }>}
 */
const pickedFiles = new Map()

/** The windows whose picked files are forgotten once they close */
const pickingSenders = new WeakSet()

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {'media' | 'chat' | 'companion'} role
 * @param {string} path
 */
function rememberPickedFile(event, role, path) {
  const token = randomUUID()
  const sender = event.sender
  const { id } = sender
  if (!pickingSenders.has(sender)) {
    pickingSenders.add(sender)
    sender.once('destroyed', () => {
      for (const role of ['media', 'chat', 'companion']) pickedFiles.delete(`${id}:${role}`)
    })
  }
  pickedFiles.set(`${id}:${role}`, { token, path })
  return { token, name: basename(path), url: `downloadmedia://picked/${token}` }
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {('media' | 'chat' | 'companion')[]} roles
 * @param {unknown} token
 */
function findPickedFile(event, roles, token) {
  return roles.map(role => pickedFiles.get(`${event.sender.id}:${role}`)).find(file => file?.token === token)
}

/**
 * The file a `downloadmedia://picked/` address names, for the renderer to read
 * a picked chat and the length of a picked video.
 * @param {string | undefined} token
 * @returns {string | null}
 */
export function getPickedFilePath(token) {
  return [...pickedFiles.values()].find(file => file.token === token)?.path ?? null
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
  const file = rememberPickedFile(event, kind, path)
  if (kind === 'chat') return file
  const base = path.replace(/\.[^./\\]+$/, '')
  const chatPath = CHAT_SUFFIXES.map(suffix => base + suffix).find(existsSync)
  return chatPath === undefined ? file : { ...file, chat: rememberPickedFile(event, 'companion', chatPath) }
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {any} vod the tokens of its files, and what its chat and the player know about it
 */
export async function handleAddLocalTwitchVod(event, vod) {
  const media = findPickedFile(event, ['media'], vod?.media)
  const chat = findPickedFile(event, ['chat', 'companion'], vod?.chat)
  if (media === undefined || chat === undefined || !existsSync(media.path) || !existsSync(chat.path)) {
    return { error: 'ENOENT' }
  }
  const result = await addLocalTwitchVod({ path: media.path, chatFile: chat.path }, vod)
  // The download names its files from here on
  if ('id' in result) for (const [key, file] of pickedFiles) if (file === media || file === chat) pickedFiles.delete(key)
  return result
}
