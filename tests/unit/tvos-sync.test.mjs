// Pairing of the Apple TV app (src/tvos/sync.js), whose cancellations must not
// save an account or end the pairing that replaced them.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { compileFunction } from 'node:vm'

const source = fs.readFileSync(new URL('../../src/tvos/sync.js', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?from '[^']+'\n/gm, '')
  .replace(/^export /gm, '')

function deferred() {
  let resolve
  let reject
  const promise = new Promise((_resolve, _reject) => { resolve = _resolve; reject = _reject })
  return { promise, resolve, reject }
}

const settle = () => new Promise(resolve => setImmediate(resolve))

function createSync() {
  const actions = []
  const timers = []
  const clients = []
  const hooks = { createPairingSession: null, completeSyncServerPairing: null }
  const store = {
    getters: {
      getSyncServerUrl: 'https://sync.example',
      getSyncServerEnabled: true,
      getSyncServerDeviceId: 'device',
      getSyncServerDeviceName: 'TV',
    },
    async dispatch(name) {
      actions.push(name)
      if (name === 'completeSyncServerPairing') await hooks.completeSyncServerPairing?.promise
      actions.push(`${name} done`)
    },
  }
  class SyncServerClient {
    constructor() {
      this.cancelled = false
      this.cancelledSessions = []
      clients.push(this)
    }

    cancel() { this.cancelled = true }
    async getCapabilities() { return { key_pairing: 1, encrypted_sync: 1 } }
    async createPairingSession() {
      await hooks.createPairingSession?.promise
      return { expires_at: 1 }
    }

    async cancelPairingSession(sessionId) { this.cancelledSessions.push(sessionId) }
    async getPairingSession() { return { account_id: null, approved: true } }
    async consumePairingSession() { return {} }
    async getEncryptedSyncManifest() { return { collections: [{ collection: 'history' }] } }
    async getEncryptedSyncCollection() { return { payload: 'payload' } }
  }
  const dependencies = {
    store,
    i18n: { global: { t: key => key } },
    SyncServerClient,
    normalizeSyncServerUrl: url => url,
    isValidSyncServerDeviceId: () => true,
    randomSyncServerDeviceId: () => 'device',
    resolveSyncServerDeviceName: name => name,
    getCurrentSyncServerDeviceInfo: async () => ({ name: 'TV' }),
    createPairingRecipient: async () => ({ recipientToken: 'token', recipientDeviceId: 'device', recipientDeviceName: 'TV' }),
    createPairingRequest: (recipient, origin) => ({ sessionId: `session${clients.length}`, origin }),
    pairingSessionMatchesRequest: () => true,
    bindPairingRequestToAccount: request => request,
    createPairingQrPayload: () => 'qr',
    decryptPairingKey: async () => ({ username: 'user', token: 'token', key: 'key', salt: 'salt', verificationCode: '123456' }),
    decryptSyncDocument: async () => {},
    decryptLegacySyncDocument: async () => {},
    syncCollectionContext: collection => collection,
    setTimeout: callback => timers.push(callback),
    clearTimeout: () => {},
  }
  const sync = compileFunction(`${source}\nreturn { startPairing, confirmPairing, cancelPairing, disconnect, pairing }`, Object.keys(dependencies))(...Object.values(dependencies))
  /** Starts pairing and lets the connected device approve it. */
  async function reachConfirmation() {
    await sync.startPairing({})
    timers.shift()()
    for (let i = 0; i < 20 && sync.pairing().stage !== 'confirm'; i++) await settle()
    assert.equal(sync.pairing().stage, 'confirm')
  }
  return { sync, actions, clients, hooks, reachConfirmation }
}

test('a pairing cancelled while it starts ends its session and shows no code', async () => {
  const { sync, clients, hooks } = createSync()
  hooks.createPairingSession = deferred()
  const starting = sync.startPairing({})
  await settle()
  sync.cancelPairing()
  hooks.createPairingSession.resolve()
  await assert.rejects(starting)
  assert.deepEqual(clients[0].cancelledSessions, ['session1'])
  assert.equal(sync.pairing().stage, 'idle')
})

test('a disconnect during the confirmation stays disconnected and starts no sync', async () => {
  const { sync, actions, hooks, reachConfirmation } = createSync()
  await reachConfirmation()
  hooks.completeSyncServerPairing = deferred()
  const confirming = sync.confirmPairing()
  await settle()
  const disconnecting = sync.disconnect()
  await settle()
  assert.ok(!actions.includes('disconnectSyncServer'), 'The disconnect waits for the account to be saved')
  hooks.completeSyncServerPairing.resolve()
  await confirming
  await disconnecting
  assert.ok(actions.indexOf('disconnectSyncServer') > actions.indexOf('completeSyncServerPairing done'))
  assert.ok(!actions.includes('syncWithSyncServer'))
})

test('a disconnect waits for every confirmation that still saves an account', async () => {
  const { sync, actions, hooks, reachConfirmation } = createSync()
  await reachConfirmation()
  const earlierSave = deferred()
  hooks.completeSyncServerPairing = earlierSave
  const earlier = sync.confirmPairing().catch(() => {})
  await settle()
  // A later pairing saves its account while the earlier one still does.
  hooks.completeSyncServerPairing = null
  await reachConfirmation()
  await sync.confirmPairing()
  const disconnecting = sync.disconnect()
  await settle()
  assert.ok(!actions.includes('disconnectSyncServer'), 'The disconnect waits for the earlier save')
  earlierSave.resolve()
  await earlier
  await disconnecting
  assert.equal(actions.at(-1), 'disconnectSyncServer done')
})

test('an earlier confirmation that finishes leaves the pairing that replaced it alone', async () => {
  const { sync, clients, hooks, reachConfirmation } = createSync()
  await reachConfirmation()
  hooks.completeSyncServerPairing = deferred()
  const confirming = sync.confirmPairing()
  await settle()
  await sync.startPairing({})
  hooks.completeSyncServerPairing.resolve()
  await confirming
  assert.equal(sync.pairing().stage, 'waiting')
  assert.equal(clients.at(-1).cancelled, false)
})
