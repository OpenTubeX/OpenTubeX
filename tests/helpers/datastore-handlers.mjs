import { loadModule } from './load-module.mjs'
import { memoryDatastore } from './memory-datastore.mjs'

const NAMES = [
  'settings', 'history', 'watchStats', 'recommendations', 'profiles', 'playlists', 'searchHistory', 'commentPins', 'subscriptionCache',
  'tabSession', 'liveReminders', 'videoMetadataCache', 'feedCache', 'channelIndex', 'syncSnapshot', 'accountRatings',
]

/**
 * A new copy of the datastore handlers on empty in-memory datastores, which
 * open when something first uses them and close after the test. The result has
 * the handlers by the names of their classes, such as `History`, and `db`.
 * @param {import('node:test').TestContext | import('node:test')} t
 * @param {Record<string, any>} [stand] replaces what the handlers import or declare, see `loadModule`
 */
export function loadDatastoreHandlers(t, stand) {
  const db = {}
  for (const name of NAMES) {
    let datastore
    Object.defineProperty(db, name, {
      enumerable: true,
      get() {
        if (!datastore) {
          const opened = datastore = memoryDatastore(name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`))
          t.after(() => opened.driver.close())
        }
        return datastore
      },
      set(value) { datastore = value },
    })
  }
  return loadModule('src/datastores/handlers/base.js', { db, ...stand })
}
