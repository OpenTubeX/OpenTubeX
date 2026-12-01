// The Apple TV app never stored NeDB files, so its library has no legacy
// datastores to import. Stands in for src/datastores/androidStorage.js.
export const readFileAsync = async () => ''
export const readRetainedAsync = async () => ''
export const appendFileAsync = async () => {}
export const unlinkAsync = async () => {}
export const removeDocumentsAsync = async () => {}
export const crashSafeWriteFileLinesAsync = async () => {}
export const existsAsync = async () => false
export const ensureDatafileIntegrityAsync = async () => {}
export const ensureParentDirectoryExistsAsync = async () => {}
