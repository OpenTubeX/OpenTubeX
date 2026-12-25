import { loadModule } from './load-module.mjs'

/**
 * Loads the Electron datastore handlers.
 * @param {Record<string, any>} stand provides the preload's
 *   `window.ftElectron` and replaces imports, see `loadModule`
 */
export function loadElectronDatastoreHandlers(stand) {
  return loadModule('src/datastores/handlers/electron.js', {
    runBackgroundJob: () => { throw new Error('Unexpected background job') },
    ...stand,
  })
}
