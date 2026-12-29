// @ts-check
// Runs the imports and exports that the data settings share with the other
// versions. The app shows the system's pickers, so it brings the files along
// and saves the ones that an export makes.
import { useDataTransfer } from '../../renderer/composables/useDataTransfer.js'
import { files } from '../../renderer/platform/files'
import store from '../../renderer/store/index'
import { emit } from '../transport.js'
import { offerFile, readPickedFile } from './settingsFiles.js'
import { t } from './settingsText.js'

/** @typedef {{ uri: string, name: string }} PickedFile */

const transfer = useDataTransfer()

/** Answers the picker that shared code opens first with files that the user picked before. @template T @param {PickedFile[]} picked @param {() => T} run @returns {T} */
function withPicked(picked, run) {
  const { pickFile, pickFiles } = files
  const read = () => Promise.all(picked.map(({ uri, name }) => readPickedFile(uri, name)))
  files.pickFiles = read
  files.pickFile = async () => (await read())[0] ?? null
  try {
    return run()
  } finally {
    Object.assign(files, { pickFile, pickFiles })
  }
}

/** @typedef {ReturnType<typeof offerFile>} FileOffer */

/** Hands a file to the app, and resolves to whether it was saved. @param {(file: FileOffer) => void} show @param {string} name @param {string} mimeType @param {Blob | string} content */
const saveInApp = (show, name, mimeType, content) => new Promise((resolve, reject) => {
  show(offerFile(name, mimeType, content, (saved, error) => error ? reject(error) : resolve(saved)))
})

/**
 * Resolves to the file that shared code saves first, or to null when it has
 * none. That code waits until the app saved the file, and tells how it went.
 * @param {() => unknown} run
 * @returns {Promise<FileOffer | null>}
 */
function offered(run) {
  return new Promise(resolve => {
    const { saveFile } = files
    files.saveFile = async ({ fileName, mimeType, content }) => {
      try {
        return await saveInApp(resolve, fileName, mimeType, typeof content === 'function' ? await content() : content)
      } catch (error) {
        resolve(null)
        throw error
      }
    }
    try {
      run()
    } finally {
      files.saveFile = saveFile
    }
  })
}

const item = (/** @type {string} */ kind) => transfer.dataItems.value.find(({ id }) => id === kind)

/** @param {{ kind: string, files: PickedFile[] }} input */
export async function importData({ kind, files: picked }) {
  // The other kinds take one file at a time.
  const groups = kind === 'playlists' ? [picked] : picked.map(file => [file])
  for (const group of groups) await withPicked(group, () => item(kind)?.import())
}

/** What an export needs from the library, which loads after the app shows. */
const LOADERS = /** @type {Record<string, string>} */ ({ history: 'ensureHistoryLoaded', playlists: 'ensurePlaylistsLoaded' })

/** @param {{ kind: string, format?: any }} input the app's own format by default, which is the only one of some data */
export async function exportData({ kind, format = 'freetube' }) {
  if (LOADERS[kind]) await store.dispatch(LOADERS[kind])
  return offered(() => {
    item(kind)?.export()
    // Data with several file types asks for one.
    const option = transfer.exportOptions.value?.find(({ id }) => id === format)
    if (option) transfer.runExport(option.value)
  })
}

/** @param {{ sections: string[] }} input */
export function exportBackup({ sections }) {
  transfer.selectedExportSections.value = sections
  return offered(transfer.exportUnifiedBackup)
}

/** @param {readonly string[]} values @param {string[]} labels */
const options = (values, labels) => values.map((value, index) => ({ value, label: labels[index] }))

/** @param {any[]} rows from import-preview.js @param {{ value: string, label: string }[]} sections */
const describePreview = (rows, sections) => rows.map(({ category, unit, effect, added, existing, skipped, failedFiles = 0 }) => ({
  section: category,
  label: sections.find(({ value }) => value === category)?.label ?? category,
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of import-preview.js
  unit: unit ? t(unit) : null,
  added,
  existing,
  skipped,
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of import-preview.js
  effect: t(`Settings.Data Settings.Import Preview.${effect}`),
  failedFiles,
}))

function openedBackup() {
  if (!transfer.showBackupImport.value) return null
  const sections = options(transfer.backupImportSections.value, transfer.backupImportLabels.value)
  return {
    name: transfer.backupFilename.value,
    sections,
    preview: describePreview(transfer.backupPreview.value, sections),
    separateProfiles: transfer.backupProfileDataCount.value,
    canRepeat: transfer.backupSource.value === 'opentubex',
  }
}

const takeoutTypes = () => options(transfer.takeoutTypes.value, transfer.takeoutLabels.value)

/** @param {{ file: PickedFile }} input */
export async function openBackup({ file }) {
  closeImport()
  await withPicked([file], transfer.selectUnifiedBackup)
  return openedBackup()
}

/**
 * @param {{ sections: string[] }} input
 * @returns whether it was imported, or null when no backup is open, as this page is not the one that opened it
 */
export async function importBackup({ sections }) {
  if (!transfer.showBackupImport.value) return null
  transfer.selectedBackupSections.value = sections
  await transfer.importUnifiedBackup({ onBasicsImported: () => emit('settings.backupBasicsImported') })
  return !transfer.showBackupImport.value
}

/** @param {{ file: PickedFile }} input */
export async function openTakeout({ file }) {
  closeImport()
  await withPicked([file], transfer.selectTakeoutZip)
  if (transfer.showTakeoutImport.value) return { takeout: { name: transfer.takeoutFilename.value, types: takeoutTypes() } }
  const backup = openedBackup()
  return backup && { backup }
}

/** Reads only the chosen types, as a Takeout can be large. @param {{ types: string[] }} input */
export async function previewTakeout({ types }) {
  transfer.selectedTakeoutTypes.value = types
  await transfer.previewSelectedTakeoutData()
  return transfer.takeoutPreviewReady.value ? describePreview(transfer.takeoutPreview.value, takeoutTypes()) : null
}

/** @param {{ types: string[] }} input @returns as for {@link importBackup} */
export async function importTakeout({ types }) {
  if (!transfer.showTakeoutImport.value) return null
  transfer.selectedTakeoutTypes.value = types
  if (!transfer.takeoutPreviewReady.value) await transfer.previewSelectedTakeoutData()
  await transfer.importSelectedTakeoutData()
  return !transfer.showTakeoutImport.value
}

export function closeImport() {
  transfer.closeBackupImport()
  transfer.closeTakeoutImport()
}
