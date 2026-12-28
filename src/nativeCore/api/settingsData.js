// @ts-check
// Import, export and backups. Their code loads when it is used, as few starts
// of the app need it.

const load = () => import('./settingsTransfer.js')

/** @typedef {'subscriptions' | 'history' | 'playlists' | 'searchHistory' | 'settings'} DataKind */
/** @typedef {{ uri: string, name: string }} PickedFile */

export const settingDataApi = {
  /** Resolves to a file for the app to save. @param {{ kind: DataKind, format?: string }} input */
  'settings.exportData': input => load().then(({ exportData }) => exportData(input)),
  /** Merges picked files with the saved data. Toasts tell the result. @param {{ kind: DataKind, files: PickedFile[] }} input */
  'settings.importData': input => load().then(({ importData }) => importData(input)),
  /** @param {{ sections: string[] }} input */
  'settings.exportBackup': input => load().then(({ exportBackup }) => exportBackup(input)),
  /**
   * Reads a picked ZIP: a complete backup, or the backup of NewPipe. Resolves
   * to what it holds, or null after telling why it can't be read.
   * @param {{ file: PickedFile }} input
   */
  'settings.openBackup': input => load().then(({ openBackup }) => openBackup(input)),
  /** Resolves to whether everything was imported. @param {{ sections: string[] }} input */
  'settings.importBackup': input => load().then(({ importBackup }) => importBackup(input)),
  /** Lists what a ZIP from Google Takeout holds, or opens it as a backup of NewPipe. @param {{ file: PickedFile }} input */
  'settings.openTakeout': input => load().then(({ openTakeout }) => openTakeout(input)),
  /** @param {{ types: string[] }} input */
  'settings.previewTakeout': input => load().then(({ previewTakeout }) => previewTakeout(input)),
  /** @param {{ types: string[] }} input */
  'settings.importTakeout': input => load().then(({ importTakeout }) => importTakeout(input)),
  /** Forgets the opened files. */
  'settings.closeImport': () => load().then(({ closeImport }) => closeImport()),
}
