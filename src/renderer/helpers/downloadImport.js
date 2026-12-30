// @ts-check
import { shallowReactive } from 'vue'

import store from '../store/index'
import { refreshDownloadRecords } from './downloadPlayback'
import { commonFolder, planDownloadImport, wantedFileNames } from './downloadImportPlan'
import { parseDownloaderExport } from './import/downloaders'
import { readFileWithPicker, showToast } from './utils'
import { ytDlp } from './ytDlp'

const EXPORT_FILE_TYPES = { 'application/json': ['.json'], 'text/plain': ['.txt'] }

/**
 * The prompt that adds the downloads of Seal and YTDLnis, whose exports name
 * files that only a folder picked by the user gives access to.
 * @param {(key: string, values?: Record<string, unknown>) => string} t
 */
export function createDownloadImport(t) {
  const state = shallowReactive({
    /** @type {{ name: string, content: import('./import/records').ImportResult<import('./import/downloaders').DownloaderEntry> | null } | null} */
    backup: null,
    /** @type {{ name: string, files: import('./downloadImportPlan').FolderFile[] } | null} */
    folder: null,
    /** How many pickers and imports haven't finished */
    pending: 0,
  })

  /** @param {() => Promise<unknown>} action @param {string} errorMessage */
  async function run(action, errorMessage) {
    state.pending++
    try {
      return await action()
    } catch (error) {
      console.error('Could not import downloads', error)
      showToast({ message: errorMessage, icon: ['fas', 'circle-exclamation'] })
    } finally {
      state.pending--
    }
  }

  const plan = () => state.backup?.content
    ? planDownloadImport(state.backup.content.records, state.folder?.files ?? [], store.getters.getYtDlpDownloads)
    : null

  return {
    /** What the prompt shows */
    view() {
      const planned = plan()
      const records = state.backup?.content?.records ?? []
      const savedIn = commonFolder(records)
      const busy = state.pending > 0
      return {
        backup: {
          label: t('Downloads.Import From App.Backup File'),
          name: state.backup?.name ?? null,
          error: state.backup !== null && planned === null ? t('Downloads.Import From App.Invalid Backup') : null,
        },
        folder: {
          label: t('Downloads.Import From App.Downloads Folder'),
          name: state.folder?.name ?? (savedIn === '' ? null : t('Downloads.Import From App.Saved In', { folder: savedIn })),
        },
        canChooseFolder: !busy && records.some(record => record.paths.length > 0),
        summary: planned === null
          ? []
          : [
              { count: planned.found, text: t('Downloads.Import From App.Files Found', { count: planned.found }) },
              { count: planned.missing, text: t('Downloads.Import From App.Files Not Found', { count: planned.missing }) },
              { count: planned.listed, text: t('Downloads.Import From App.Already Listed', { count: planned.listed }) },
              { count: state.backup?.content?.skipped ?? 0, text: t('Downloads.Import From App.Unsupported', { count: state.backup?.content?.skipped ?? 0 }) },
            ].filter(({ count }) => count > 0).map(({ text }) => text),
        busy,
        canImport: !busy && planned !== null && planned.downloads.length > 0,
      }
    },
    chooseBackup: () => run(async () => {
      const file = await readFileWithPicker(t('Downloads.Import From App.Backup File'), EXPORT_FILE_TYPES)
      if (file === null) return
      state.backup = { name: file.filename, content: parseDownloaderExport(file.content) }
      // The folder was only searched for the files of the backup before
      state.folder = null
    }, t('Settings.Data Settings.Unable to read file')),
    chooseFolder: () => run(async () => {
      const records = state.backup?.content?.records ?? []
      state.folder = await ytDlp.chooseImportedDownloadsFolder({ names: wantedFileNames(records), folder: commonFolder(records) }) ?? state.folder
    }, t('Settings.Data Settings.Unable to read file')),
    /** @returns {Promise<boolean>} whether the downloads are in the list now */
    async import() {
      const planned = plan()
      if (state.pending > 0 || planned === null) return false
      return await run(async () => {
        const { ids } = await ytDlp.importDownloads(planned.downloads)
        // Entries of an earlier import whose files are found now
        if (planned.replacedIds.length > 0) await ytDlp.ytDlpClearDownloads(planned.replacedIds)
        await refreshDownloadRecords(ytDlp, store, ids)
        showToast({ message: t('Downloads.Import From App.Imported', { count: ids.length }), icon: ['fas', 'download'] })
        return true
      }, t('Settings.Data Settings.Unable to write file')) === true
    },
  }
}
