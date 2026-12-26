import { app } from 'electron'
import { constants as fsConstants } from 'node:fs'
import asyncFs from 'node:fs/promises'
import path from 'node:path'

import { IpcChannels } from '../constants'
import { handleTrusted } from './ipc'
import { choosePathSetting } from './pathSettingPicker'
import { writeNewFile } from './writeNewFile'
import { readSetting } from './settings'

/**
 * Lets the user pick a folder for an image setting and saves it.
 * @param {import('electron').WebContents} webContents
 * @param {'screenshotFolderPath' | 'thumbnailFolderPath'} settingId
 * @param {(settingKey: string, value: unknown) => Promise<unknown>} updateSettingFromMain
 * @param {boolean} [ignoreSavedPath]
 */
export function chooseImageFolder(webContents, settingId, updateSettingFromMain, ignoreSavedPath) {
  return choosePathSetting({
    webContents,
    settingId,
    fallbackPath: app.getPath('pictures'),
    ignoreSavedPath,
    dialogOptions: { properties: ['openDirectory'] },
    updateSettingFromMain
  })
}

/** Lets windows pick the screenshot folder and save screenshots into it. */
export function setupScreenshotFolderIpc({ updateSettingFromMain }) {
  handleTrusted(IpcChannels.CHOOSE_DEFAULT_FOLDER, (event) => (
    chooseImageFolder(event.sender, 'screenshotFolderPath', updateSettingFromMain)
  ))

  handleTrusted(IpcChannels.WRITE_TO_DEFAULT_FOLDER, async (event, filename, arrayBuffer) => {
    if (typeof filename !== 'string' || !(arrayBuffer instanceof ArrayBuffer)) {
      return
    }

    const folderPath = await readSetting('screenshotFolderPath')

    let directory
    if (typeof folderPath === 'string' && folderPath.length > 0) {
      try {
        await asyncFs.access(path.normalize(folderPath), fsConstants.W_OK)
        directory = folderPath
      } catch {}
    }

    // if setting is not set or we do not have write access to the folder
    // prompt the user for a folder
    // not having write access can happen if the user copies their settings to different machines
    // or if they revoke a previously permitted folder in flatseal
    if (directory === undefined) {
      directory = await chooseImageFolder(event.sender, 'screenshotFolderPath', updateSettingFromMain, true)

      if (typeof directory !== 'string' || directory.length === 0) {
        return false
      }
    }

    directory = path.normalize(directory)

    const filePath = path.resolve(directory, filename)

    // Ensure that we are only writing inside of the expected directory.
    // 'path.resolve' drops trailing separators except for a root folder, like 'path.dirname'.
    if (path.dirname(filePath) !== path.resolve(directory)) {
      throw new Error('Invalid save location')
    }

    try {
      await asyncFs.mkdir(directory, { recursive: true })

      // Screenshots taken within the same second share a name by default.
      await writeNewFile(directory, path.basename(filePath), arrayBuffer)
    } catch (error) {
      console.error('WRITE_TO_DEFAULT_FOLDER failed', error)
      // throw a new error so that we don't expose the real error to the renderer
      // eslint-disable-next-line preserve-caught-error
      throw new Error('Failed to save')
    }

    return true
  })
}
