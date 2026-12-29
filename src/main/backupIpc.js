// @ts-check
import { app } from 'electron'

import { IpcChannels } from '../constants'
import { handleTrusted } from './ipc'
import { choosePathSetting } from './pathSettingPicker'

/**
 * @param {object} options
 * @param {(request: { sections: string[], settings?: object }) => Promise<unknown>} options.createBackupArchive
 * @param {(settingKey: string, value: unknown) => Promise<unknown>} options.updateSettingFromMain
 * @param {() => void} options.checkScheduledBackup
 */
export function setupBackupIpc({ createBackupArchive, updateSettingFromMain, checkScheduledBackup }) {
  handleTrusted(IpcChannels.CREATE_BACKUP_ARCHIVE, async (_event, sections, settings) => {
    if (!Array.isArray(sections) || sections.some(section => typeof section !== 'string') ||
      (settings !== undefined && (settings === null || typeof settings !== 'object' || Array.isArray(settings)))) {
      throw new TypeError('Invalid backup sections or settings')
    }
    return createBackupArchive({ sections, settings })
  }, null)

  handleTrusted(IpcChannels.CHOOSE_SCHEDULED_BACKUP_FOLDER, async (event) => {
    const folder = await choosePathSetting({
      webContents: event.sender,
      settingId: 'scheduledBackupFolderPath',
      fallbackPath: app.getPath('documents'),
      dialogOptions: { properties: ['openDirectory', 'createDirectory'] },
      updateSettingFromMain
    })
    if (folder) checkScheduledBackup()
    return folder
  })
}
