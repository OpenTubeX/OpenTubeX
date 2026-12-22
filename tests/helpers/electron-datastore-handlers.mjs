import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { DBActions } from '../../src/constants.js'
import { newestUniqueHistoryRecords } from '../../src/history.js'
import * as datastoreApi from '../../src/datastores/opentubex/api.js'
import { installDatastoreProxy, parseStoredDocument, throwDatastoreError } from '../../src/datastores/opentubex/protocol.js'

const source = (await readFile(new URL('../../src/datastores/handlers/electron.js', import.meta.url), 'utf8'))
  .replace(/^import .+\n/gm, '')
  .replace('export const recommendations', 'const recommendations')
  .replace(/^export \{([\s\S]*?)\}\n/m, (_, names) => `globalThis.handlers = {${names.replace(/(\w+) as (\w+)/g, '$2: $1')}}\n`)

/**
 * Evaluates the Electron datastore handlers, which import through bundler
 * aliases, and returns their exports. `globals` provides the preload's
 * `window.ftElectron` and replaces the other imports.
 * @param {Record<string, unknown>} globals
 */
export function loadElectronDatastoreHandlers(globals) {
  const context = vm.createContext({
    DBActions,
    datastoreApi,
    installDatastoreProxy,
    parseStoredDocument,
    throwDatastoreError,
    newestUniqueHistoryRecords,
    structuredClone,
    runBackgroundJob: () => { throw new Error('Unexpected background job') },
    getDataScope: () => null,
    withDataScope: (_scope, operation) => operation(),
    ...globals,
  })
  vm.runInContext(source, context)
  return context.handlers
}
