import * as releasedClient from '../../tests/helpers/released-sync-sessions.mjs'
import { expect } from '@playwright/test'
import { preparePrivacyKey, encryptSyncDocument, decryptSyncDocument, syncCollectionContext } from '../../src/renderer/helpers/sync-server-privacy.js'
import { normalizeSyncSessionsDocument, removeSyncSession } from '../../src/renderer/helpers/sync-sessions.js'
import { encryptSyncServerDeviceInfo } from '../../src/renderer/helpers/sync-server-sessions.js'
import { goToSettingsSection, waitForAppReady } from './app.mjs'

export async function verifySyncDeviceReconnection(page, { conflict = false, phone = false, intentionalDeletion = false, olderLogin = false, pendingRevocation = false, abandonRevocation = false } = {}) {
  await expect(page.locator('.topNav')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => page.evaluate(() => (
    document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getTabs.length
  )), { timeout: 30_000 }).toBeGreaterThan(0)
  const skip = page.getByRole('button', { name: 'Skip', exact: true })
  if (await skip.isVisible()) await skip.click()
  const passphrase = 'fixture-separate-privacy-passphrase'
  const { key, salt } = await preparePrivacyKey(null, passphrase)
  const deviceId = Buffer.alloc(16, 9).toString('base64url')
  const saved = await page.evaluate(() => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
    return JSON.parse(JSON.stringify({ settings: store.state.settings, sync: store.state.syncServer }))
  })
  const localSessions = await page.evaluate(async phone => {
    if (!phone) return window.ftElectron.tabs.getSyncSessions()
    const tabs = document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getTabs
      .map(tab => ({ id: tab.id, url: new URL(tab.route.fullPath, location.origin).toString(), title: tab.title }))
    return [{ sessionId: 'mobile', updatedAt: 1, activeTabId: tabs[0].id, tabs }]
  }, phone)
  const sessionIds = localSessions.map(session => session.sessionId)
  const tabIds = localSessions.flatMap(session => session.tabs.map(tab => tab.id))
  let document = normalizeSyncSessionsDocument({
    devices: {
      [deviceId]: { platform: phone ? 'mobile' : 'desktop', sessions: localSessions },
      laptop: { platform: 'desktop', sessions: [{ sessionId: 'laptop', tabs: [{ id: 'laptop-tab', url: '/subscriptions' }] }] },
    }
  })
  document = removeSyncSession(document, 'other-phone', 'mobile')
  const previous = structuredClone(document)
  let revision = 1
  let revoked = false
  let signedIn = false
  let loginDeviceId
  let reconnectPuts = 0
  let sessionPuts = 0
  let revocationFailed = false
  let deviceInfo = await encryptSyncServerDeviceInfo({ name: 'Fixture phone', platform: 'android', architecture: 'x64', release: '15' }, key, deviceId)
  async function verifyPendingTabSync() {
    const cleaned = structuredClone(document)
    const previousPuts = sessionPuts
    let extraPage
    if (!phone) {
      // Session registration alone does not mean the renderer is ready to close.
      const newPage = page.context().waitForEvent('page')
      await page.evaluate(() => window.ftElectron.openInNewWindow('/subscriptions'))
      extraPage = await newPage
      await waitForAppReady(extraPage)
      await expect.poll(async () => {
        const sessions = await page.evaluate(() => window.ftElectron.tabs.getSyncSessions())
        return sessions.some(session => !sessionIds.includes(session.sessionId))
      }).toBe(true)
    }
    try {
      const error = await page.evaluate(async () => {
        try {
          await document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('syncWithSyncServer')
          return ''
        } catch (error) { return error.message }
      })
      expect(error).toBe('Tab syncing is paused while revocation of this login is pending. Retry revocation in Sync Settings.')
      await expect(page.locator('.settingsContent > [data-section="sync"]').getByText(error, { exact: true })).toBeVisible()
      expect(sessionPuts).toBe(previousPuts)
      expect(document).toEqual(cleaned)
      expect(await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getTabs.length)).toBeGreaterThan(0)
    } finally {
      if (extraPage) {
        await extraPage.close()
        await expect.poll(async () => {
          const sessions = await page.evaluate(() => window.ftElectron.tabs.getSyncSessions())
          return sessions.map(session => session.sessionId)
        }).toEqual(sessionIds)
      }
    }
  }
  const request = async options => {
    const path = new URL(options.url).pathname
    const body = options.data ? JSON.parse(options.data) : null
    let status = 200
    let data = {}
    if (path === '/health') data = { capabilities: { encrypted_sync: 1, live_sync: 1, account_sessions: 1 } }
    else if (path === '/v1/account/login') {
      loginDeviceId = body.device_id
      signedIn = true
      data = { jwt: 'new-fixture-token' }
    } else if (path === '/v1/account/sessions') {
      const now = Date.now()
      data = {
        password_login: true,
        sessions: [{
          id: signedIn ? 'new-login' : 'old-login',
          device_id: deviceId,
          current: true,
          created_at: now,
          last_active_at: now,
          expires_at: now + 86400000,
          encrypted_device_info: deviceInfo
        }]
      }
    } else if (path === '/v1/account/sessions/old-login' && options.method === 'DELETE') {
      expect(document.devices[deviceId]).toBeUndefined()
      if (abandonRevocation && !revocationFailed) {
        revocationFailed = true
        return { status: 503, data: 'Fixture revocation failure', headers: {}, url: options.url }
      }
      if (pendingRevocation) await verifyPendingTabSync()
      revoked = true
      status = 204
    } else if (path === '/v1/account/sessions/current' || options.method === 'PATCH') {
      deviceInfo = body.encrypted_device_info
      status = 204
    } else if (path === '/v1/encrypted_sync') data = { collections: [{ collection: 'sessionsV2', revision }] }
    else if (path === '/v1/encrypted_sync/events') data = []
    else if (path === '/v1/encrypted_sync/sessions') data = { revision: 0, payload: null }
    else if (path === '/v1/encrypted_sync/sessionsV2') {
      if (options.method === 'PUT') {
        sessionPuts++
        if (signedIn && !intentionalDeletion && ++reconnectPuts === 1) {
          if (conflict) {
            document.devices.laptop.sessions.push({ sessionId: 'concurrent-laptop', tabs: [{ id: 'new-laptop-tab', url: '/history' }] })
            revision++
          }
          return { status: conflict ? 409 : 503, data: 'Fixture upload failure', headers: {}, url: options.url }
        }
        expect(body.revision).toBe(revision)
        document = await decryptSyncDocument(body.payload, key, syncCollectionContext('sessionsV2'))
        revision++
      }
      data = { revision, payload: await encryptSyncDocument(document, key, salt, syncCollectionContext('sessionsV2')) }
    } else status = 404
    return { status, data: status === 204 ? '' : JSON.stringify(data), headers: {}, url: options.url }
  }
  if (phone) {
    await page.exposeBinding('__syncDeviceReconnectionRequest', (_source, options) => request(options))
    await page.evaluate(() => {
      window.__syncDeviceReconnectionNativePromise = window.Capacitor.nativePromise
      window.Capacitor.nativePromise = (plugin, method, options) => (
        (plugin === 'CapacitorHttp' || plugin === 'AndroidHttp') && method === 'request' && options.url.startsWith('https://device-reconnection.example/')
          ? window.__syncDeviceReconnectionRequest(options)
          : window.__syncDeviceReconnectionNativePromise(plugin, method, options)
      )
    })
  } else {
    await page.route('https://device-reconnection.example/**', async route => {
      const response = await request({ url: route.request().url(), method: route.request().method(), data: route.request().postData() })
      await route.fulfill({ status: response.status, body: response.data, contentType: 'application/json' })
    })
  }
  try {
    await page.evaluate(async ({ key, salt, deviceId, previous }) => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const settings = {
        SyncServerEnabled: true,
        SyncServerAutoSync: false,
        SyncServerUrl: 'https://device-reconnection.example',
        SyncServerUsername: 'fixture-user',
        SyncServerToken: 'old-fixture-token',
        SyncServerDeviceId: deviceId,
        SyncServerDeviceName: 'Fixture phone',
        SyncServerPrivacyMode: 'enhanced',
        SyncServerPrivacyKey: key,
        SyncServerPrivacySalt: salt,
        SyncServerSnapshot: JSON.stringify({ sessionsV2: previous }),
        SyncServerSyncSessions: true,
        SyncServerSharedTabs: false,
        EnableMobileTabs: true,
        CapacitorLayoutMode: 'phone',
        CurrentLocale: 'en-US'
      }
      for (const key of Object.keys(store.state.settings).filter(key => key.startsWith('syncServerSync'))) {
        store.commit(`set${key[0].toUpperCase()}${key.slice(1)}`, false)
      }
      for (const [name, value] of Object.entries(settings)) store.commit(`set${name}`, value)
      // Sync saves baselines only for the token in the datastore, as a sign-in leaves it.
      await store.dispatch('updateSyncServerToken', settings.SyncServerToken)
    }, { key, salt, deviceId, previous })
    if (intentionalDeletion) {
      await page.evaluate(async ({ deviceId, sessionIds }) => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        for (const sessionId of sessionIds) await store.dispatch('deleteSyncServerSession', { syncDeviceId: deviceId, sessionId })
        await store.dispatch('disconnectSyncServer')
      }, { deviceId, sessionIds })
    } else {
      const sync = await goToSettingsSection(page, 'sync')
      await sync.locator('.sessionCard', { hasText: 'Current device' }).getByRole('button', { name: 'Revoke access' }).click()
      const prompt = page.getByRole('dialog', { name: 'Revoke this session?' })
      await prompt.getByRole('button', { name: 'Revoke session', exact: true }).click()
      // Revoking deletes and re-encrypts the synced tab sets through several
      // requests, which takes longer than the default timeout on a slow phone.
      if (abandonRevocation) {
        await expect(prompt.getByRole('alert')).toContainText('revocation could not be confirmed', { timeout: 30_000 })
        await prompt.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(prompt).toBeHidden()
        expect(revoked).toBe(false)
        await verifyPendingTabSync()
        await sync.locator('.sessionCard', { hasText: 'Current device' }).getByRole('button', { name: 'Revoke access' }).click()
        await prompt.getByRole('button', { name: 'Revoke session', exact: true }).click()
      }
      // With a pending revocation, the server holds the request while the
      // checks above run, which takes longer than the default timeout on a
      // slow phone.
      await expect(prompt).toBeHidden({ timeout: 30_000 })
      expect(revoked).toBe(true)
    }
    // Disconnecting clears the token first and sets the idle status once it cleared the rest.
    await expect.poll(() => page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      return [store.state.settings.syncServerToken, store.state.syncServer.syncServerStatus]
    }), { timeout: 30_000 }).toEqual(['', 'idle'])
    expect(document.deletedSessions[deviceId]).toEqual(sessionIds)
    expect(document.deletedSessions[`revoked:${deviceId}`]).toEqual(intentionalDeletion ? undefined : sessionIds)
    expect(document.deletedSessions[`revoked-login:${deviceId}`]).toEqual(intentionalDeletion ? undefined : ['old-login'])
    // A connected peer still running the released v1 client rewrites the
    // encrypted collection between revocation and the owning device's login.
    document = releasedClient.mergeSyncSessions({
      remoteValue: document,
      localSessions: document.devices.laptop.sessions,
      deviceId: 'laptop',
      platform: 'desktop',
      preferredMode: 'separate',
    }).document
    revision++
    let error
    if (olderLogin) {
      await request({
        url: 'https://device-reconnection.example/v1/account/login',
        method: 'POST',
        data: JSON.stringify({ name: 'fixture-user', password: 'fixture-account-password', device_id: deviceId })
      })
      document = releasedClient.mergeSyncSessions({
        remoteValue: document,
        localSessions,
        deviceId,
        platform: phone ? 'mobile' : 'desktop',
        preferredMode: 'separate'
      }).document
      revision++
      // Reproduce the persisted state of an older authenticated installation.
      // The updated app runs ordinary sync without calling its sign-in action.
      await page.evaluate(async ({ key, salt, deviceId, snapshot }) => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        store.commit('setSyncServerUrl', 'https://device-reconnection.example')
        store.commit('setSyncServerDeviceId', deviceId)
        store.commit('setSyncServerPrivacyMode', 'enhanced')
        store.commit('setSyncServerPrivacyKey', key)
        store.commit('setSyncServerPrivacySalt', salt)
        store.commit('setSyncServerSnapshot', JSON.stringify({ sessionsV2: snapshot }))
        await store.dispatch('replaceSyncServerToken', 'new-fixture-token')
      }, { key, salt, deviceId, snapshot: document })
      error = await page.evaluate(async () => {
        try {
          await document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('syncWithSyncServer')
          return ''
        } catch (error) { return error.message }
      })
    } else {
      error = await page.evaluate(async ({ deviceId, passphrase }) => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        try {
          await store.dispatch('authenticateSyncServer', {
            mode: 'login',
            serverUrl: 'https://device-reconnection.example',
            username: 'fixture-user',
            password: 'fixture-account-password',
            privacyPassphrase: passphrase,
            deviceId,
            deviceName: 'Fixture phone',
            deviceSystemInfo: { platform: 'android', architecture: 'x64', release: '15' }
          })
          return ''
        } catch (error) { return error.message }
      }, { deviceId, passphrase })
    }
    if (!conflict && !intentionalDeletion) {
      expect(error).toBe('Fixture upload failure')
      expect(document.deletedSessions[`revoked-login:${deviceId}`]).toEqual(['old-login'])
      await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('syncWithSyncServer'))
    } else expect(error).toBe('')
    expect(loginDeviceId).toBe(deviceId)
    expect(document.devices[deviceId].sessions.map(session => session.sessionId)).toEqual(intentionalDeletion ? [] : sessionIds)
    expect(document.devices[deviceId].sessions.flatMap(session => session.tabs.map(tab => tab.id))).toEqual(intentionalDeletion ? [] : tabIds)
    expect(document.deletedSessions[deviceId]).toEqual(intentionalDeletion ? sessionIds : undefined)
    expect(document.deletedSessions[`revoked:${deviceId}`]).toBeUndefined()
    expect(document.deletedSessions['other-phone']).toEqual(['mobile'])
    expect(document.devices.laptop.sessions).toHaveLength(conflict ? 2 : 1)
    expect(document.deletedSessions[`revoked-login:${deviceId}`]).toBeUndefined()
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('syncWithSyncServer'))
    expect(document.devices[deviceId].sessions.flatMap(session => session.tabs.map(tab => tab.id))).toEqual(intentionalDeletion ? [] : tabIds)
  } finally {
    await page.evaluate(async saved => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      await store.dispatch('stopSyncServerAutoSync')
      store.commit('setSyncServerEnabled', false)
      for (const name of ['Url', 'Username', 'DeviceId', 'DeviceName', 'Snapshot', 'LastSyncAt', 'PrivacyMode', 'PrivacyKey', 'PrivacySalt', 'Token', 'ResumeAutoSync']) {
        const key = `syncServer${name}`
        await store.dispatch(`updateSyncServer${name}`, saved.settings[key])
      }
      Object.assign(store.state.settings, saved.settings)
      Object.assign(store.state.syncServer, saved.sync)
      if (window.__syncDeviceReconnectionNativePromise) {
        window.Capacitor.nativePromise = window.__syncDeviceReconnectionNativePromise
        delete window.__syncDeviceReconnectionNativePromise
      }
    }, saved)
    if (!phone) await page.unroute('https://device-reconnection.example/**')
  }
}
