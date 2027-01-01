// @ts-check
import { join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'

import { IpcChannels } from '../constants'
import { getLocalFileId, LOCAL_MEDIA_EXTENSIONS, LOCAL_SUBTITLE_EXTENSIONS } from '../localFiles'
import { handleTrusted } from './ipc'
import { createLocalFileRegistry } from './localFileRegistry'
import { getMainTranslator } from './mainTranslator'
import { TabManager } from './tabs/TabManager'

/** @type {ReturnType<typeof createLocalFileRegistry> | null} */
let registry = null

/** The media files of this device that the user opened, see `localFileRegistry.js`. */
export function getLocalFiles() {
  registry ??= createLocalFileRegistry(join(app.getPath('userData'), 'local-files.json'), process.env.FLATPAK_ID !== undefined)
  return registry
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {{ folder?: boolean, multiple?: boolean }} [options]
 */
async function handleChooseLocalFiles(event, { folder = false, multiple = true } = {}) {
  const t = await getMainTranslator()
  /** @type {import('electron').OpenDialogOptions} */
  const options = folder === true
    ? { properties: ['openDirectory'] }
    : {
        properties: multiple === true ? ['openFile', 'multiSelections'] : ['openFile'],
        filters: [
          { name: t('Local Files.Media Files'), extensions: [...LOCAL_MEDIA_EXTENSIONS, ...LOCAL_SUBTITLE_EXTENSIONS] },
          { name: t('Local Files.All Files'), extensions: ['*'] },
        ],
      }
  const window = BrowserWindow.fromWebContents(event.sender)
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  return result.canceled ? null : await getLocalFiles().add(result.filePaths)
}

/** The files that tabs would open again after a restart, also ones that left the recent files. */
function getOpenFileIds() {
  return Array.from(TabManager.getAll(), manager => manager._tabsWithHidden().flatMap(tab => getLocalFileId(tab.route.query?.url) ?? [])).flat()
}

/** @param {() => Promise<object[]>} readQueues the items in the watch queues of all profiles */
export function setupLocalFilesIpc(readQueues) {
  handleTrusted(IpcChannels.LOCAL_FILES_CHOOSE, handleChooseLocalFiles, null, { requireFocus: true })
  // The preload script reads the paths from files that the user dropped
  handleTrusted(IpcChannels.LOCAL_FILES_ADD, (_event, paths) => Array.isArray(paths)
    ? getLocalFiles().add(paths.filter(path => typeof path === 'string' && path !== ''))
    : [], [])
  handleTrusted(IpcChannels.LOCAL_FILES_GET, (_event, id) => getLocalFiles().get(id), null)
  handleTrusted(IpcChannels.LOCAL_FILES_REMEMBER, (_event, ids, kept) => getLocalFiles().remember(ids, kept))
  handleTrusted(IpcChannels.LOCAL_FILES_KEEP_ONLY, (_event, ids) => getLocalFiles().keepOnly(ids))
  handleTrusted(IpcChannels.LOCAL_FILES_NEEDED, async () => [
    ...(await readQueues()).flatMap(item => getLocalFileId(/** @type {any} */ (item)?.videoId) ?? []),
    ...getOpenFileIds()
  ], [])
}
