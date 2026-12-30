// @ts-check
// The files of this device that the user opens, see OpenFilePrompt.vue.
import { shallowRef } from 'vue'
import { getLocalMediaMimeType } from '../../localFiles.js'
import { formatDurationAsTimestamp } from '../../renderer/helpers/durationFormat'
import { formatBytes } from '../../renderer/helpers/fileSize'
import { clearRecentLocalFiles, getLocalFileTitle, getRecentLocalFiles, openLocalFiles } from '../../renderer/helpers/localFiles'
import { localFiles } from '../../renderer/platform/localFiles'
import store from '../../renderer/store/index'

/** Grows when the list is cleared, as nothing else tells while the prompt shows */
const cleared = shallowRef(0)

/** @param {import('../../renderer/helpers/localFileRecords').LocalFileRecord} file */
function toRow({ id, name, size, position, duration }) {
  const length = duration === null ? null : formatDurationAsTimestamp(duration)
  return {
    id,
    title: getLocalFileTitle(name),
    details: [position > 0 && length !== null ? `${formatDurationAsTimestamp(position)} / ${length}` : length, formatBytes(size)].filter(Boolean).join(' • '),
    icon: getLocalMediaMimeType(name)?.startsWith('audio/') ? 'music' : 'film',
    progress: position > 0 && duration !== null && duration > 0 ? position / duration : null,
  }
}

export const localFileSlices = {
  /** The recent files, read again whenever the prompt opens. */
  'localFiles.recent': () => cleared.value >= 0 && store.getters.getShowOpenFilePrompt ? getRecentLocalFiles().map(toRow) : [],
}

export const localFilesApi = {
  /** @param {{ folder: boolean }} input */
  'localFiles.choose': async ({ folder }) => {
    const files = await localFiles?.choose({ folder })
    // Nothing changes when the user cancels the picker
    if (files) await openLocalFiles(files)
  },
  /** @param {{ id: string }} input */
  'localFiles.openRecent': async ({ id }) => {
    const file = getRecentLocalFiles().find(record => record.id === id)
    if (file) await openLocalFiles([file])
  },
  /** Files that another app opens in this one. @param {{ files: import('../../renderer/platform/localFiles').LocalFile[] }} input */
  'localFiles.open': ({ files }) => openLocalFiles(files),
  'localFiles.clearRecent': async () => {
    await clearRecentLocalFiles()
    cleared.value++
  },
}
