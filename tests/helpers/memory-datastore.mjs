// In-memory SQLite datastores for handler tests, set up like the app's
// datastore of the same kind. Their driver answers in a later task, like the
// worker thread on desktop and the native bridge on mobile and web.
import { DATASTORE_OPTIONS } from '../../src/datastores/datastoreOptions.js'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createNodeSqliteDriver } from '../../src/datastores/sqliteNode.js'

// Taken before a test can mock the timers
const nextTask = globalThis.setImmediate

/**
 * @param {string} [kind] the datastore's name in `DATASTORE_OPTIONS`, such as `history` or `watch-stats`
 * @param {Partial<ConstructorParameters<typeof SqliteDatastore>[0]>} [options]
 */
export function memoryDatastore(kind, options = {}) {
  const driver = createNodeSqliteDriver(':memory:')
  return new SqliteDatastore({
    driver: {
      ...driver,
      execute: (statements, transaction) => new Promise(resolve => nextTask(resolve)).then(() => driver.execute(statements, transaction)),
    },
    ...DATASTORE_OPTIONS[kind],
    ...options,
  })
}
