import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

const calls = []
const datastoreNames = [
  'settings', 'history', 'watchStats', 'recommendations', 'profiles',
  'playlists', 'searchHistory', 'commentPins', 'subscriptionCache', 'tabSession',
  'liveReminders', 'videoMetadataCache', 'feedCache'
]
const db = Object.fromEntries(datastoreNames.map(name => [name, {
  loadDatabaseAsync() { calls.push(name); return Promise.resolve() },
  updateAsync: async () => 0,
  findAsync: async () => [],
}]))
const { loadDatastores, loadDeferredDatastores, profiles } = await loadModule('src/datastores/handlers/base.js', { db })

test('startup leaves the large datastores until after the window appears', async () => {
  await loadDatastores()
  assert.deepEqual(calls, ['settings', 'tabSession'])

  await profiles.find()
  assert.deepEqual(calls, ['settings', 'tabSession', 'profiles'],
    'a new session loads profiles only when choosing its landing tab')
  calls.length = 0
  await loadDeferredDatastores()
  assert.deepEqual(calls, datastoreNames.filter(name => !['settings', 'tabSession', 'profiles'].includes(name)))
})
