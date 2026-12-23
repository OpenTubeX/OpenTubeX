import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import * as releasedClient from '../helpers/released-sync-sessions.mjs'

import { decryptSyncDocument, encryptSyncDocument, readSyncCollection, syncCollectionContext } from '../../src/renderer/helpers/sync-server-privacy.js'
import { getOtherDeviceSessions, normalizeSyncSessionsDocument, removeSyncDeviceSessions, removeSyncSession } from '../../src/renderer/helpers/sync-sessions.js'

const component = await readFile(new URL('../../src/renderer/components/Settings/Sync/SyncAccountManagement.vue', import.meta.url), 'utf8')
const revokeSource = component.slice(component.indexOf('function openRevokePrompt('), component.indexOf('\ndefineExpose'))
const storeSource = await readFile(new URL('../../src/renderer/store/modules/sync-server.js', import.meta.url), 'utf8')
const deleteStart = storeSource.indexOf('  deleteSyncServerSession(')
const deleteSource = storeSource.slice(deleteStart, storeSource.indexOf('  async completeSyncServerPairing', deleteStart))

const tabSet = id => ({ sessionId: id, tabs: [{ id: `${id}-tab`, url: '/subscriptions' }] })

async function fixture({ current = false, alreadyRevoked = false, releasedUploadDuringRevoke = false, postCleanupFailsOnce = false, otherLoginAfterRevoke = false, conflict = false, cleanupFails = false, cleanupFailsOnce = false, otherLogin = false, otherLoginExpires = false, otherLoginDuringCleanup = false, otherLoginAfterConflict = false, cleanupAccountResponse, accountResponse, revokeFailsOnce = false, revokeResponseLost = false, snapshotSavedElsewhere = null, accountReplaced = false, accountSwitchesDuringCatchUp = false, passwordChangesDuringCatchUp = false } = {}) {
  const key = Buffer.alloc(32, 1).toString('base64')
  const salt = Buffer.alloc(16, 2).toString('base64')
  let remote = normalizeSyncSessionsDocument({
    devices: {
      'old-phone': { platform: 'mobile', sessions: [tabSet('old-tabs'), tabSet('older-tabs')] },
      'new-phone': { platform: 'mobile', sessions: [tabSet('new-tabs')] },
      laptop: { platform: 'desktop', sessions: [tabSet('laptop-tabs')] },
    }
  })
  if (alreadyRevoked) {
    remote = removeSyncSession(remote, 'old-phone', 'old-tabs', { revokedAccountSessionId: 'former-login' })
    remote = removeSyncSession(remote, 'old-phone', 'older-tabs')
  }
  remote.shared = [tabSet('shared-tabs')]
  const settings = {
    syncServerEnabled: true,
    syncServerToken: 'token',
    syncServerPrivacyKey: key,
    syncServerPrivacySalt: salt,
    syncServerDeviceId: current ? 'old-phone' : 'new-phone',
    syncServerSnapshot: '{}',
  }
  let revoked = false
  let revokeAttempts = 0
  let puts = 0
  let visible = getOtherDeviceSessions(remote, settings.syncServerDeviceId)
  const context = {
    rootState: { settings },
    commit(name, value) {
      if (name === 'setSyncServerOtherDeviceSessions') visible = value
    },
    dispatch: async (name, value) => {
      if (name === 'updateSyncServerSnapshot') settings.syncServerSnapshot = value
      else if (actions[name]) return actions[name](context, value)
      else assert.fail(`Unexpected action: ${name}`)
    }
  }
  const CancelledError = class extends Error {}
  const actions = vm.runInNewContext(`({${deleteSource}})`, {
    readSavedSettingEditTimes: async () => ({}),
    whenSyncServerSnapshotLoaded: async () => {},
    // Another window's last sync reaches this one only through the catch-up.
    catchUpSyncServerSnapshot: async () => {
      if (snapshotSavedElsewhere !== null) settings.syncServerSnapshot = snapshotSavedElsewhere
      // Another window's sign-in to another account arrives meanwhile.
      if (accountSwitchesDuringCatchUp) settings.syncServerToken = 'other-account-token'
      // A password change in another window keeps the account.
      if (passwordChangesDuringCatchUp) settings.syncServerToken = 'new-password-token'
    },
    isTokenRotation: async (from, to) => passwordChangesDuringCatchUp && from === 'token' && to === 'new-password-token',
    whenSyncServerUnheld: async () => {},
    SyncServerClient: class {
      async getAccountSessions() {
        if (cleanupAccountResponse !== undefined) return cleanupAccountResponse
        return accountSessions()
      }

      async getEncryptedSyncCollection(collection) {
        if (current && revoked) throw Object.assign(new Error('Session expired'), { status: 401 })
        if (otherLoginDuringCleanup) addLogin()
        return { revision: puts, payload: await encryptSyncDocument(remote, key, salt, syncCollectionContext(collection)) }
      }

      async putEncryptedSyncCollection(collection, revision, payload) {
        puts++
        if (cleanupFails || (cleanupFailsOnce && puts === 1) || (postCleanupFailsOnce && puts === 2)) throw new Error('Offline')
        if ((conflict || otherLoginAfterConflict) && puts === 1) {
          if (otherLoginAfterConflict) addLogin()
          remote.devices['old-phone'].sessions.push(tabSet('concurrent-tabs'))
          throw Object.assign(new Error('Conflict'), { status: 409 })
        }
        remote = await decryptSyncDocument(payload, key, syncCollectionContext(collection))
      }
    },
    trackSyncClient: client => client,
    releaseSyncClient() {},
    assertSyncEnabled() {},
    withSyncLock: callback => callback(),
    // Another window may have replaced the account by then, which the saved-token check refuses.
    trackBaselineWrite: (_token, write) => accountReplaced ? Promise.reject(new CancelledError()) : write(),
    adoptConfirmedChange: async (_token, write) => {
      if (accountReplaced) return false
      await write()
      return true
    },
    ENCRYPTED_SYNC_RETRIES: 3,
    decryptSyncDocument,
    encryptSyncDocument,
    readSyncCollection,
    syncCollectionContext,
    removeSyncDeviceSessions,
    removeSyncSession,
    normalizeSyncSessionsDocument,
    i18n: { global: { t: key => key } },
    parseSnapshot: JSON.parse,
    getSavedOtherDeviceSessions: snapshot => getOtherDeviceSessions(snapshot.sessionsV2, settings.syncServerDeviceId),
    SyncServerCancelledError: CancelledError,
    isSessionExpiredError: () => false,
  })
  const prompt = { value: { id: 'login-id', device_id: 'old-phone', current } }
  const sessions = { value: [prompt.value, ...(otherLogin ? [{ id: 'remaining-login', device_id: 'old-phone' }] : [])] }
  function addLogin() {
    if (!sessions.value.some(session => session.id === 'remaining-login')) {
      sessions.value.push({ id: 'remaining-login', device_id: 'old-phone' })
    }
  }
  function accountSessions() {
    if (accountResponse !== undefined) return accountResponse
    return {
      sessions: sessions.value.filter(session => (
        (!otherLoginExpires || session.id === 'login-id') && (!revoked || session.id !== 'login-id')
      ))
    }
  }
  const revokeDeletesTabs = { value: false }
  const revokeTabsDeleted = { value: false }
  const revokeAccessRevoked = { value: false }
  const promptError = { value: '' }
  const emitted = []
  let reloads = 0
  const componentContext = vm.createContext({
    sessionToRevoke: prompt,
    promptError,
    actionBusy: { value: false },
    sessions,
    revokeDeletesTabs,
    revokeTabsDeleted,
    revokeAccessRevoked,
    client: () => ({
      token: 'token',
      async getAccountSessions() { return accountSessions() },
      async revokeAccountSession() {
        revokeAttempts++
        if (releasedUploadDuringRevoke) {
          remote = releasedClient.mergeSyncSessions({
            remoteValue: remote,
            localSessions: [tabSet('new-window')],
            deviceId: 'old-phone',
            platform: 'desktop',
          }).document
        }
        if (otherLoginAfterRevoke) addLogin()
        if (revokeResponseLost) {
          if (revoked) throw new Error('Not found')
          revoked = true
          throw new Error('Response lost')
        }
        if (revokeFailsOnce && revokeAttempts === 1) {
          remote.devices.laptop.sessions.push(tabSet('new-laptop-tabs'))
          throw new Error('Offline')
        }
        revoked = true
      },
      cancel() {},
    }),
    store: { dispatch: context.dispatch, getters: { getSyncServerUrl: 'https://sync.example', getSyncServerUsername: 'user' } },
    showToast() {},
    t: key => key,
    emit: event => emitted.push(event),
    loadSessions: async () => { reloads++ },
    handleRequestError: async (error, token, target) => { target.value = error.message },
    isSessionExpiredError: error => error?.status === 401,
  })
  vm.runInContext(revokeSource, componentContext)
  componentContext.openRevokePrompt(prompt.value)
  return {
    revoke: () => componentContext.revokeSession(),
    disappear: () => { revoked = true },
    deleteSessions: request => actions.deleteSyncServerSessions(context, request),
    state: () => ({ remote, visible, revoked, puts, prompt: prompt.value, error: promptError.value, emitted, tabsWarning: revokeDeletesTabs.value, revokeAttempts, reloads, snapshot: JSON.parse(settings.syncServerSnapshot) }),
  }
}

test('finishes cleanup after a lost revocation response without repeating the DELETE', async () => {
  const app = await fixture({ revokeResponseLost: true })
  await app.revoke()
  assert.equal(app.state().revoked, true)
  assert.equal(app.state().error, 'Settings.Sync Settings.Revoke Session Partial Failure')
  assert.equal(app.state().prompt.device_id, 'old-phone')
  assert.equal(app.state().puts, 1)
  await app.revoke()
  assert.equal(app.state().prompt, null)
  assert.equal(app.state().puts, 2)
  assert.equal(app.state().revokeAttempts, 1)
  assert.equal(app.state().reloads, 1)
})

test('removing a login revokes it once the server removed its tabs, also when another window replaced the account', async () => {
  const app = await fixture({ accountReplaced: true })
  await app.revoke()
  assert.equal(app.state().prompt, null)
  assert.equal(app.state().revokeAttempts, 1)
  assert.equal(app.state().remote.devices['old-phone'], undefined)
})

for (const whenSwitched of ['before', 'during the snapshot catch-up of']) {
  test(`tab cleanup for one account leaves another account alone that another window switched to ${whenSwitched} it`, async () => {
    const app = await fixture({ accountSwitchesDuringCatchUp: whenSwitched !== 'before' })
    const expectedToken = whenSwitched === 'before' ? 'earlier-account-token' : 'token'
    await assert.rejects(app.deleteSessions({ syncDeviceId: 'old-phone', accountSessionId: 'login-id', expectedToken }), /Account Changed Elsewhere/)
    assert.equal(app.state().puts, 0)
  })
}

test('tab cleanup goes on after another window changed the password', async () => {
  const app = await fixture({ passwordChangesDuringCatchUp: true })
  await app.deleteSessions({ syncDeviceId: 'old-phone', accountSessionId: 'login-id', expectedToken: 'token' })
  assert.equal(app.state().puts, 1)
})

test('revoking this device disconnects it when a retry finds the session already ended', async () => {
  const app = await fixture({ current: true, revokeResponseLost: true })
  await app.revoke()
  assert.deepEqual(app.state().emitted, [])
  await app.revoke()
  assert.deepEqual(app.state().emitted, ['current-revoked'])
  assert.equal(app.state().prompt, null)
})

test('removing a login keeps the baselines another window saved meanwhile', async () => {
  const savedElsewhere = { subscriptions: ['UC-kept'], pendingWrites: { history: { revision: 3, writes: [{ id: 'lost-upload-0001', baseline: {} }] } } }
  const app = await fixture({ snapshotSavedElsewhere: JSON.stringify(savedElsewhere) })
  await app.revoke()
  assert.equal(app.state().prompt, null)
  const { sessionsV2, ...rest } = app.state().snapshot
  assert.deepEqual(rest, savedElsewhere)
  assert.equal(sessionsV2.devices['old-phone'], undefined)
})

test('cleans up orphaned tabs without a DELETE when the refreshed login is already absent', async () => {
  const app = await fixture({ accountResponse: { sessions: [] } })
  await app.revoke()
  assert.equal(app.state().prompt, null)
  assert.equal(app.state().puts, 1)
  assert.equal(app.state().revokeAttempts, 0)
  assert.equal(app.state().reloads, 1)
  assert.equal(app.state().remote.devices['old-phone'], undefined)
  assert.deepEqual(app.state().remote.deletedSessions['old-phone'], ['old-tabs', 'older-tabs'])
})

test('retries failed cleanup even when the login disappears before retry', async () => {
  const app = await fixture({ cleanupFailsOnce: true })
  await app.revoke()
  assert.equal(app.state().error, 'Offline')
  assert.ok(app.state().remote.devices['old-phone'])
  app.disappear()
  await app.revoke()
  assert.equal(app.state().prompt, null)
  assert.equal(app.state().puts, 2)
  assert.equal(app.state().revokeAttempts, 0)
  assert.equal(app.state().remote.devices['old-phone'], undefined)
})

test('preserves tabs when an absent login still shares its device ID with another login', async () => {
  const app = await fixture({ otherLogin: true })
  app.disappear()
  await app.revoke()
  assert.equal(app.state().prompt, null)
  assert.equal(app.state().puts, 0)
  assert.equal(app.state().revokeAttempts, 0)
  assert.deepEqual(app.state().remote.devices['old-phone'].sessions, [tabSet('old-tabs'), tabSet('older-tabs')])
})

test('reconfirms cleanup if both logins disappear before confirmation', async () => {
  const app = await fixture({ otherLogin: true, accountResponse: { sessions: [] } })
  await app.revoke()
  assert.equal(app.state().tabsWarning, true)
  assert.ok(app.state().prompt)
  assert.equal(app.state().puts, 0)
  await app.revoke()
  assert.equal(app.state().prompt, null)
  assert.equal(app.state().puts, 1)
  assert.equal(app.state().revokeAttempts, 0)
  assert.equal(app.state().remote.devices['old-phone'], undefined)
})

for (const [label, accountResponse] of [['null', null], ['missing sessions', {}], ['non-array sessions', { sessions: {} }]]) {
  test(`keeps revocation retryable with a translated error for a ${label} response`, async () => {
    const app = await fixture({ accountResponse })
    await app.revoke()
    assert.equal(app.state().revoked, false)
    assert.equal(app.state().puts, 0)
    assert.equal(app.state().error, 'Settings.Sync Settings.Account Management Failed')
    assert.equal(app.state().prompt.device_id, 'old-phone')
  })
}

for (const current of [false, true]) {
  test(`reports completed tab cleanup when revoking a ${current ? 'current' : 'previous'} login fails and preserves newer sync changes on retry`, async () => {
    const app = await fixture({ current, revokeFailsOnce: true })
    await app.revoke()
    assert.equal(app.state().revoked, false)
    assert.equal(app.state().error, 'Settings.Sync Settings.Revoke Session Partial Failure')
    assert.equal(app.state().remote.devices['old-phone'], undefined)
    assert.deepEqual(app.state().remote.deletedSessions['old-phone'], ['old-tabs', 'older-tabs'])
    assert.equal(app.state().prompt.device_id, 'old-phone')
    await app.revoke()
    assert.equal(app.state().revoked, true)
    assert.deepEqual(app.state().remote.devices.laptop.sessions, [tabSet('laptop-tabs'), tabSet('new-laptop-tabs')])
    assert.deepEqual(app.state().remote.deletedSessions['old-phone'], ['old-tabs', 'older-tabs'])
  })
  test(`removing the ${current ? 'current' : 'previous'} phone login removes all its saved tab sets`, async () => {
    const app = await fixture({ current })
    await app.revoke()
    const result = app.state()
    assert.equal(result.revoked, true)
    assert.equal(result.remote.devices['old-phone'], undefined)
    assert.deepEqual(result.remote.deletedSessions['old-phone'], ['old-tabs', 'older-tabs'])
    assert.deepEqual(result.remote.deletedSessions['revoked:old-phone'], ['old-tabs', 'older-tabs'])
    assert.deepEqual(result.remote.devices['new-phone'].sessions, [tabSet('new-tabs')])
    assert.deepEqual(result.remote.devices.laptop.sessions, [tabSet('laptop-tabs')])
    assert.deepEqual(result.remote.shared, [tabSet('shared-tabs')])
    assert.ok(result.visible.every(session => session.syncDeviceId !== 'old-phone'))
    assert.deepEqual(result.emitted, current ? ['current-revoked'] : [])
  })
  test(`requires another confirmation when the other login expires before revoking a ${current ? 'current' : 'previous'} login`, async () => {
    const app = await fixture({ current, otherLogin: true, otherLoginExpires: true })
    assert.equal(app.state().tabsWarning, false)
    await app.revoke()
    const result = app.state()
    assert.equal(result.revoked, false)
    assert.equal(result.puts, 0)
    assert.equal(result.tabsWarning, true)
    assert.equal(result.prompt.device_id, 'old-phone')
    assert.deepEqual(result.remote.devices['old-phone'].sessions, [tabSet('old-tabs'), tabSet('older-tabs')])
    await app.revoke()
    assert.equal(app.state().revoked, true)
    assert.equal(app.state().remote.devices['old-phone'], undefined)
  })
}

test('retries cleanup against the latest tab sets after a concurrent upload', async () => {
  const app = await fixture({ conflict: true })
  await app.revoke()
  assert.equal(app.state().puts, 3)
  assert.equal(app.state().remote.devices['old-phone'], undefined)
  assert.ok(app.state().remote.deletedSessions['old-phone'].includes('concurrent-tabs'))
})

test('keeps the removal retryable when saving the tab cleanup fails', async () => {
  const app = await fixture({ cleanupFails: true })
  await app.revoke()
  assert.equal(app.state().revoked, false)
  assert.equal(app.state().error, 'Offline')
  assert.equal(app.state().prompt.device_id, 'old-phone')
})

for (const current of [false, true]) {
  test(`revoking a ${current ? 'current' : 'previous'} login preserves tabs used by another login with the same device ID`, async () => {
    const app = await fixture({ current, otherLogin: true })
    await app.revoke()
    const result = app.state()
    assert.equal(result.revoked, true)
    assert.equal(result.puts, 0)
    assert.deepEqual(result.remote.devices['old-phone'].sessions, [tabSet('old-tabs'), tabSet('older-tabs')])
    assert.deepEqual(result.remote.deletedSessions, {})
    assert.deepEqual(result.emitted, current ? ['current-revoked'] : [])
  })
}

for (const current of [false, true]) {
  for (const otherLoginAfterConflict of [false, true]) {
    test(`revoking a ${current ? 'current' : 'previous'} login preserves tabs when another login appears ${otherLoginAfterConflict ? 'during a conflict retry' : 'during cleanup'}`, async () => {
      const app = await fixture({ current, otherLoginDuringCleanup: !otherLoginAfterConflict, otherLoginAfterConflict })
      await app.revoke()
      assert.equal(app.state().revoked, true)
      assert.equal(app.state().prompt, null)
      assert.equal(app.state().puts, otherLoginAfterConflict ? 1 : 0)
      assert.deepEqual(app.state().remote.devices['old-phone'].sessions, [
        tabSet('old-tabs'), tabSet('older-tabs'), ...(otherLoginAfterConflict ? [tabSet('concurrent-tabs')] : []),
      ])
      assert.deepEqual(app.state().remote.deletedSessions, {})
      assert.deepEqual(app.state().emitted, current ? ['current-revoked'] : [])
    })
  }
}

test('keeps cleanup retryable if the account response becomes malformed during cleanup', async () => {
  const app = await fixture({ cleanupAccountResponse: { sessions: {} } })
  await app.revoke()
  assert.equal(app.state().error, 'Settings.Sync Settings.Account Management Failed')
  assert.ok(app.state().prompt)
  assert.equal(app.state().puts, 0)
  assert.equal(app.state().revokeAttempts, 0)
})

test('does not report deleted tabs when cleanup preserves a newly shared device and revocation fails', async () => {
  const app = await fixture({ otherLoginDuringCleanup: true, revokeFailsOnce: true })
  await app.revoke()
  assert.equal(app.state().error, 'Offline')
  assert.equal(app.state().puts, 0)
  assert.ok(app.state().remote.devices['old-phone'])
  await app.revoke()
  assert.equal(app.state().revoked, true)
  assert.equal(app.state().puts, 0)
  assert.ok(app.state().remote.devices['old-phone'])
})

test('revoking a subsequent login updates classified tombstones while preserving explicit deletions', async () => {
  const app = await fixture({ current: true, alreadyRevoked: true })
  await app.revoke()
  const remote = app.state().remote
  assert.deepEqual(remote.deletedSessions['old-phone'], ['old-tabs', 'older-tabs'])
  assert.deepEqual(remote.deletedSessions['revoked:old-phone'], ['old-tabs'])
  assert.deepEqual(remote.deletedSessions['revoked-login:old-phone'], ['former-login', 'login-id'])
})

test('cleans up a released client window uploaded between initial cleanup and revocation', async () => {
  const app = await fixture({ releasedUploadDuringRevoke: true })
  await app.revoke()
  assert.equal(app.state().remote.devices['old-phone'], undefined)
  assert.ok(app.state().remote.deletedSessions['old-phone'].includes('new-window'))
})

test('retries cleanup after confirmed revocation without another DELETE', async () => {
  const app = await fixture({ releasedUploadDuringRevoke: true, postCleanupFailsOnce: true })
  await app.revoke()
  assert.equal(app.state().revoked, true)
  assert.equal(app.state().error, 'Settings.Sync Settings.Session Revoked: Offline')
  assert.ok(app.state().prompt)
  assert.equal(app.state().remote.devices['old-phone'].sessions[0].sessionId, 'new-window')
  await app.revoke()
  assert.equal(app.state().prompt, null)
  assert.equal(app.state().revokeAttempts, 1)
  assert.equal(app.state().remote.devices['old-phone'], undefined)
})

test('preserves a reconnect while finishing released-client cleanup after revocation', async () => {
  const app = await fixture({ releasedUploadDuringRevoke: true, otherLoginAfterRevoke: true })
  await app.revoke()
  assert.equal(app.state().prompt, null)
  assert.equal(app.state().revoked, true)
  assert.equal(app.state().remote.devices['old-phone'].sessions[0].sessionId, 'new-window')
})
