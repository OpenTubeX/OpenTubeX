import * as errors from '../../src/renderer/helpers/sync-server-errors.js'
import { loadModule } from './load-module.mjs'

/**
 * Loads `helpers/sync-server.js`, whose functions a test can call whether they
 * are exported or not. It throws the error classes that tests import.
 * @param {Record<string, any>} [stand] replaces imports and globals as `loadModule` does
 * @param {Parameters<typeof loadModule>[2]} [options]
 */
export function loadSyncServer(stand, options) {
  return loadModule('src/renderer/helpers/sync-server.js', stand, {
    reuse: true,
    ...options,
    modules: { 'src/renderer/helpers/sync-server-errors.js': errors, ...options?.modules },
  })
}
