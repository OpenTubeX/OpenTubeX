import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

// The module imports the store, which needs the whole app, so run the function
// on its own with a store copy that lags behind the saved setting.
const source = await readFile(new URL('../../src/renderer/helpers/accountSync.js', import.meta.url), 'utf8')
const start = source.indexOf('export function createAccountSyncState(')
const functionSource = source.slice(start, source.indexOf('\n}\n', start) + 2).replace(/^export /, '')

function fixture({ saved, shown, readFails = false }) {
  const database = { state: saved }
  const store = {
    getters: { getSyncState: shown },
    async dispatch(_action, state) {
      database.state = state
      store.getters.getSyncState = state
      return true
    },
  }
  const createAccountSyncState = vm.runInNewContext(`${functionSource}\ncreateAccountSyncState`, {
    store,
    DBSettingHandlers: {
      findValue: async () => {
        if (readFails) throw new Error('Datastore unavailable')
        return structuredClone(database.state)
      },
    },
    console: { error: () => {} },
    withLock: (_name, callback) => callback(),
  })
  const syncState = createAccountSyncState({
    setting: 'syncState',
    getter: 'getSyncState',
    action: 'updateSyncState',
    lockName: 'sync',
    initial: key => ({ key, pending: [] }),
    service: 'Test',
  })
  return { database, store, syncState }
}

test('work in the sync lock builds on the saved state, not an older copy in the store', async () => {
  // Another window sent the change, but its save has not reached this window's store.
  const { database, syncState } = fixture({
    saved: { key: 'account', pending: [], syncedAt: 2 },
    shown: { key: 'account', pending: ['channel'], syncedAt: 1 },
  })
  assert.deepEqual([...syncState.get('account').pending], ['channel'])

  await syncState.withSyncLock(async () => {
    assert.deepEqual([...syncState.get('account').pending], [])
    await syncState.update('account', { syncedAt: 3 })
    assert.equal(syncState.get('account').syncedAt, 3)
  })

  assert.deepEqual({ ...database.state, pending: [...database.state.pending] }, { key: 'account', pending: [], syncedAt: 3 })
})

test('sync work still runs on the store\'s copy when the saved state cannot be read', async () => {
  const { syncState } = fixture({
    saved: { key: 'account', pending: [] },
    shown: { key: 'account', pending: ['channel'] },
    readFails: true,
  })
  const pending = await syncState.withSyncLock(async () => [...syncState.get('account').pending])
  assert.deepEqual(pending, ['channel'])
})
