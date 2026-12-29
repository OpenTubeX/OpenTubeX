import store from '../store/index'
import { defaultUpdaterId } from '../store/modules/settings'
import { chooseAndroidDirectory } from '../helpers/androidStorage'

/**
 * Folder settings that the app saves files into without asking. Kept apart
 * from ./files.js, which helpers/utils.js imports, so that the store can load
 * helpers/utils.js.
 * @typedef {'screenshotFolderPath' | 'thumbnailFolderPath' | 'ytDlpDownloadFolderPath' | 'scheduledBackupFolderPath'} FolderSetting
 *
 * @typedef {object} FoldersPlatform
 * @property {(setting: FolderSetting) => Promise<string | null>} choose asks for a folder and
 *   saves it in the setting. Resolves to the folder, or `null` when the picker was canceled.
 * @property {() => Promise<string | null>} chooseForTemplate asks for the folder of a download
 *   template or a single download, which keep it themselves
 */

/**
 * The main process asks for these folders and saves them.
 * @type {Record<FolderSetting, () => Promise<string | undefined>>}
 */
const ELECTRON_FOLDER_PICKERS = {
  screenshotFolderPath: () => window.ftElectron.chooseDefaultFolder(),
  thumbnailFolderPath: () => window.ftElectron.chooseThumbnailFolder(),
  ytDlpDownloadFolderPath: () => window.ftElectron.ytDlpChooseDownloadFolder(),
  scheduledBackupFolderPath: () => window.ftElectron.chooseScheduledBackupFolder(),
}

/** @type {FoldersPlatform} */
const electron = {
  choose: async setting => (await ELECTRON_FOLDER_PICKERS[setting]()) || null,
  chooseForTemplate: async () => (await window.ftElectron.ytDlpChooseTemplateFolder()) || null,
}

/** @type {FoldersPlatform} */
const capacitor = {
  async choose(setting) {
    const path = await chooseAndroidDirectory()
    if (!path) return null
    await store.dispatch(defaultUpdaterId(setting), path)
    return path
  },
  chooseForTemplate: async () => (await chooseAndroidDirectory()) || null,
}

/** @type {FoldersPlatform} */
const browser = {
  // Browsers cannot hand out folders that the app could save into later.
  choose: async () => null,
  chooseForTemplate: async () => null,
}

/**
 * Whether downloads need a folder that the user chose. Desktop saves to the
 * system's Downloads folder by default, and iOS to the app's folder in Files.
 */
export const DOWNLOADS_NEED_FOLDER = !!process.env.IS_CAPACITOR && !process.env.IS_IOS

export const folders = process.env.IS_ELECTRON ? electron : process.env.IS_CAPACITOR ? capacitor : browser
