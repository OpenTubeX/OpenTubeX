import { createAndroidRecordStorage } from './androidRecordStorage.js'
import { registerPluginOnce } from '../renderer/helpers/capacitorPlugins.js'

const storage = createAndroidRecordStorage(indexedDB, process.env.IS_IOS ? null : registerPluginOnce('AndroidStorage'))
export const { readFileAsync, unlinkAsync, removeDocumentsAsync, readRetainedAsync, crashSafeWriteFileLinesAsync, existsAsync, ensureDatafileIntegrityAsync, ensureParentDirectoryExistsAsync } = storage
