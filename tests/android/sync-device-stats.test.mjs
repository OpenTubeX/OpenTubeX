import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { goToSettingsSection } from '../../e2e/helpers/app.mjs'
import { decryptSyncDocument, encryptSyncDocument, syncCollectionContext } from '../../src/renderer/helpers/sync-server-privacy.js'
import { rethrowWithAndroidState } from '../helpers/android-failure.mjs'
import { connectAndroidApp } from '../helpers/android-webview.mjs'

// Run against a current debug APK on a locked emulator with its WebView forwarded.
// Only the native HTTP transport is replaced; pairing, encryption and the UI are real.
test('Android repairs duplicate stats and reuses its identity when creating another pairing code', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const key = Buffer.alloc(32, 1).toString('base64')
  const salt = Buffer.alloc(16, 2).toString('base64')
  const currentId = Buffer.alloc(16, 3).toString('base64url')
  const oldId = Buffer.alloc(16, 4).toString('base64url')
  let saved
  let seededStats = false
  let revision = 1
  let payload
  let pairing
  const pairingRequests = []
  // Native requests with their times, for a failure's message.
  const nativeRequests = []
  try {
    await page.locator('.profileTrigger').waitFor()
    saved = await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      await store.dispatch('stopSyncServerAutoSync')
      await store.dispatch('grabWatchStats')
      return JSON.parse(JSON.stringify({ settings: store.state.settings, watchStats: store.state.watchStats, route: location.hash }))
    })
    if (Object.keys(saved.watchStats.watchSecondsByDate).length === 0) {
      await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store
        .dispatch('recordWatchTime', { date: '2026-10-08', seconds: 3600 }))
      seededStats = true
    }
    const local = await page.evaluate(() => ({ ...document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getWatchSecondsByDate }))
    const oldDays = Object.fromEntries(Object.entries(local).map(([date, seconds]) => [date, seconds / 2]))
    oldDays['2020-01-01'] = (local['2020-01-01'] ?? 0) + 1800
    payload = await encryptSyncDocument([{ deviceId: oldId, deviceName: 'Pixel (old)', platform: 'android', days: oldDays }], key, salt, syncCollectionContext('watchStats'))
    await page.exposeBinding('__statsRepairNativeRequest', async (_source, options) => {
      const pathname = new URL(options.url).pathname
      const method = options.method ?? 'GET'
      nativeRequests.push(`${Date.now()} ${method} ${pathname}`)
      let data
      if (pathname === '/health') data = { capabilities: { encrypted_sync: 1, live_sync: 1, key_pairing: 1, watch_stats: 1 } }
      else if (pathname === '/v1/encrypted_sync') data = { collections: [{ collection: 'watchStats', revision }], legacy_data: false }
      else if (pathname === '/v1/account/sessions') data = { sessions: [] }
      else if (pathname === '/v1/encrypted_sync/events') data = []
      else if (pathname === '/v1/encrypted_sync/watchStats') {
        if (method === 'PUT') {
          const body = typeof options.data === 'string' ? JSON.parse(options.data) : options.data
          assert.equal(body.revision, revision)
          payload = body.payload
          revision++
        }
        data = { revision, payload }
      } else if (pathname === '/v1/pairing' && method === 'POST') {
        const body = typeof options.data === 'string' ? JSON.parse(options.data) : options.data
        pairingRequests.push(body)
        pairing = {
          version: 1,
          id: body.id,
          account_id: null,
          recipient_public_key: body.recipient_public_key,
          recipient_device_id: body.recipient_device_id,
          recipient_device_name: body.recipient_device_name,
          approving_device_id: null,
          expires_at: Date.now() + 120000,
          approved: false
        }
        data = pairing
      } else if (pathname.startsWith('/v1/pairing/')) data = pairing
      else throw new Error(`Unexpected native sync fixture request: ${method} ${pathname}`)
      return { status: 200, headers: { 'content-type': 'application/json' }, data: JSON.stringify(data), url: options.url }
    })
    await page.evaluate(async ({ key, salt, currentId }) => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      window.__statsRepairNativePromise = window.Capacitor.nativePromise
      window.Capacitor.nativePromise = (plugin, method, options) => (
        plugin === 'AndroidHttp' && method === 'request' && options.url.startsWith('https://sync.example/')
          ? window.__statsRepairNativeRequest(options)
          : window.__statsRepairNativePromise(plugin, method, options)
      )
      Object.assign(store.state.settings, {
        currentLocale: 'en-US',
        baseTheme: 'system',
        systemDarkTheme: 'openTubeXDark',
        systemLightTheme: 'openTubeXLight',
        rememberHistory: true,
        enableWatchStats: true,
        syncServerEnabled: true,
        syncServerAutoSync: false,
        syncServerUrl: 'https://sync.example',
        syncServerUsername: 'test',
        syncServerToken: 'test-token',
        syncServerPrivacyMode: 'enhanced',
        syncServerPrivacyKey: key,
        syncServerPrivacySalt: salt,
        syncServerDeviceId: currentId,
        syncServerDeviceName: 'Pixel',
        syncServerWatchStatsReset: null,
        syncServerSyncWatchStats: true,
        syncServerSyncSubscriptions: false,
        syncServerSyncPlaylists: false,
        syncServerSyncHistory: false,
        syncServerSyncProfiles: false,
        syncServerSyncSessions: false,
        syncServerSyncSettings: false,
        syncServerSyncLiveReminders: false,
      })
      // Syncs save their baselines only for the token in the datastore, as a sign-in leaves it.
      await store.dispatch('updateSyncServerToken', 'test-token')
      await store.dispatch('syncWithSyncServer')
      location.hash = '#/stats'
    }, { key, salt, currentId })
    const tutorial = page.locator('.tutorialOverlay')
    if (await tutorial.isVisible()) {
      await tutorial.locator('.tutorialSkip button').click()
      await expect(tutorial).toBeHidden()
    }
    // An earlier test can leave Settings open over the Statistics page.
    if (await page.locator('.settingsWindow').isVisible()) await page.locator('.settingsCloseButton').click()
    await expect(page.locator('.settingsWindow')).toBeHidden()
    const picker = page.getByRole('group', { name: 'Devices' })
    await expect(picker.getByRole('button')).toHaveCount(3)
    await picker.getByRole('button', { name: 'Pixel (old)', exact: true }).click()
    await page.getByRole('button', { name: 'Replace old device', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Replace old device' })
    await expect(dialog.getByRole('button', { name: 'Replace old device' })).toBeDisabled()
    await dialog.getByRole('radio', { name: /Keep larger daily total/ }).check()
    await expect(dialog.locator('.repairResult')).not.toContainText('—')
    const scroller = dialog.locator('.promptContentScroller')
    await expect(scroller.locator(':scope > .os-scrollbar-vertical')).toHaveCount(1)
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
    const footer = await dialog.locator('.promptFixedFooter').boundingBox()
    assert.ok(footer.y + footer.height <= (await page.evaluate(() => innerHeight)) + 1)
    if (process.env.ANDROID_STATS_SCREENSHOT) await page.screenshot({ path: process.env.ANDROID_STATS_SCREENSHOT })
    if (process.env.ANDROID_STATS_RECORDING) await page.waitForTimeout(1500)
    await dialog.getByRole('button', { name: 'Replace old device', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(picker.getByRole('button')).toHaveCount(2)
    await picker.scrollIntoViewIfNeeded()
    if (process.env.ANDROID_STATS_RECORDING) await page.waitForTimeout(1500)
    const repaired = await decryptSyncDocument(payload, key, syncCollectionContext('watchStats'))
    assert.equal(repaired.length, 1)
    assert.deepEqual(repaired[0].replacedDevices[0].days, oldDays)
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('syncWithSyncServer'))
    await expect(picker.getByRole('button')).toHaveCount(2)
    // Reset only statistics seeded by this test; never erase an existing profile.
    if (seededStats) {
      await page.locator('.resetStatsButton').click()
      await page.getByRole('button', { name: 'Reset', exact: true }).click()
      const total = page.locator('.summaryCard').filter({ hasText: 'Total watch time' })
      await expect(total.locator('strong')).toHaveText('0 min')
      await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('syncWithSyncServer'))
      await expect(total.locator('strong')).toHaveText('0 min')
      const cleared = await decryptSyncDocument(payload, key, syncCollectionContext('watchStats'))
      assert.deepEqual(cleared[0].days, {})
      assert.deepEqual(cleared[0].reset.baselines[oldId], oldDays)
      await page.evaluate(async () => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        await store.dispatch('recordWatchTime', { date: '2026-10-08', seconds: 60 })
        await store.dispatch('syncWithSyncServer')
      })
      await expect(total.locator('strong')).toHaveText('1 min')
    }

    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store
      .dispatch('updateSyncServerToken', ''))
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('showSettingsWindow'))
    await expect(page.locator('.settingsWindow')).toBeVisible()
    if (!await page.locator('.settingsMenu').isVisible()) await page.locator('.settingsBackButton').click()
    const sync = await goToSettingsSection(page, 'sync')
    for (let attempt = 0; attempt < 2; attempt++) {
      await sync.getByRole('button', { name: 'Pair with an existing device' }).click()
      const receiver = page.getByRole('dialog', { name: 'Pair with an existing device' })
      const createdAt = Date.now()
      await receiver.getByRole('button', { name: 'Create pairing code' }).click()
      try {
        await expect(receiver.locator('.pairingQr')).toBeVisible()
      } catch (error) {
        // Shows whether pairing failed, is still creating the code, or never
        // started, and how long its native requests took.
        await rethrowWithAndroidState(error, page, 'sync-device-stats', ({ attempt, createdAt, nativeRequests }) => ({
          attempt,
          createdAt,
          now: Date.now(),
          nativeRequests: nativeRequests.slice(-12),
          visibility: document.visibilityState,
          dialogs: [...document.querySelectorAll('[role="dialog"]')].map(dialog => ({
            label: dialog.getAttribute('aria-label') ?? dialog.querySelector('h2, h3')?.textContent?.trim(),
            text: dialog.innerText.slice(0, 600),
          })),
          focused: document.activeElement?.outerHTML.slice(0, 200) ?? null,
        }), { attempt, createdAt, nativeRequests })
      }
      assert.equal(pairingRequests[attempt].recipient_device_id, currentId)
      await receiver.press('Escape')
      await expect(receiver).toBeHidden()
    }
    assert.notEqual(pairingRequests[0].id, pairingRequests[1].id)
    assert.notEqual(pairingRequests[0].recipient_public_key, pairingRequests[1].recipient_public_key)
  } finally {
    await page.evaluate(async ({ saved, seededStats }) => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      await store.dispatch('stopSyncServerAutoSync')
      window.Capacitor.nativePromise = window.__statsRepairNativePromise ?? window.Capacitor.nativePromise
      delete window.__statsRepairNativePromise
      if (saved) {
        if (seededStats) await store.dispatch('clearWatchStats')
        Object.assign(store.state.settings, saved.settings)
        Object.assign(store.state.watchStats, saved.watchStats)
        await store.dispatch('updateSyncServerSnapshot', saved.settings.syncServerSnapshot)
        await store.dispatch('updateSyncServerToken', saved.settings.syncServerToken)
        await store.dispatch('updateSyncServerLastSyncAt', saved.settings.syncServerLastSyncAt)
        await store.dispatch('updateSyncServerWatchStatsReset', saved.settings.syncServerWatchStatsReset)
        store.commit('setSettingsWindowOpen', false)
        location.hash = saved.route
      }
    }, { saved, seededStats }).catch(() => {})
    await browser.close()
  }
})
