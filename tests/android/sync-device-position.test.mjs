import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { findWatchComponent, seekAsViewer } from '../../e2e/helpers/player.mjs'
import { decryptSyncDocument, SYNC_EVENT_CONTEXT } from '../../src/renderer/helpers/sync-server-privacy.js'
import { closeTabOrganizer, connectAndroidApp } from '../helpers/android-webview.mjs'
import { demoVideo, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run on a locked emulator with a current debug APK and a forwarded WebView.
// Playback uses local media; the encrypted device request crosses a fixture transport.
test('Android sends live tab progress and receives it ahead of stale history', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  page.setDefaultTimeout(15000)
  const key = Buffer.alloc(32, 1).toString('base64')
  const salt = Buffer.alloc(16, 2).toString('base64')
  const eventId = `handoff-${Date.now()}`
  let sent
  let saved
  try {
    await page.getByRole('button', { name: 'Quick settings', exact: true }).waitFor()
    await closeTabOrganizer(page)
    saved = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      return { route: location.hash, tabIds: store.getters.getTabs.map(tab => tab.id), activeTabId: store.getters.getActiveTabId }
    })
    await page.exposeBinding('__handoffRequest', async (_source, options) => {
      const method = options.method ?? 'GET'
      let data = []
      if (method === 'POST') {
        sent = typeof options.data === 'string' ? JSON.parse(options.data) : options.data
        data = { id: eventId }
      } else if (method === 'GET' && sent) {
        data = [{ id: eventId, recipient: 'laptop', payload: sent.payload, created_at: Date.now(), expires_at: Date.now() + 60000 }]
      }
      return { status: 200, headers: { 'content-type': 'application/json' }, data: JSON.stringify(data), url: options.url }
    })
    await page.evaluate(({ key, salt }) => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const { nativePromise } = window.Capacitor
      window.Capacitor.nativePromise = function(plugin, method, options, ...rest) {
        if ((plugin === 'CapacitorHttp' || plugin === 'AndroidHttp') && method === 'request') {
          return options.url.startsWith('https://sync.example/')
            ? window.__handoffRequest(options)
            : Promise.reject(new Error('Local media fixture'))
        }
        return nativePromise.call(this, plugin, method, options, ...rest)
      }
      const { fetch } = window
      window.fetch = (url, options) => String(url).startsWith('https://localhost/')
        ? fetch(url, options)
        : Promise.reject(new Error('Local media fixture'))
      Object.assign(store.state.settings, {
        currentLocale: 'en-US',
        videoPlaybackEngine: 'built-in',
        autoplayVideos: false,
        useSponsorBlock: false,
        useReturnYouTubeDislikes: false,
        rememberHistory: false,
        syncServerEnabled: true,
        syncServerAutoSync: false,
        syncServerUrl: 'https://sync.example',
        syncServerUsername: 'fixture',
        syncServerToken: 'fixture',
        syncServerPrivacyKey: key,
        syncServerPrivacySalt: salt,
        syncServerDeviceId: 'phone',
        enableMobileTabs: true,
      })
      store.commit('setSyncServerLiveSupported', true)
      store.commit('setSyncServerDevices', { laptop: { name: 'Test laptop', platform: 'linux' } })
      location.hash = '#/watch/jNQXAC9IVRw'
    }, { key, salt })
    const activeTabId = () => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getActiveTabId)
    const preparePlayer = async tabId => {
      const watch = await replaceWatchVideo(page, {
        ...await demoVideo(),
        videoTitle: 'Device handoff fixture',
        videoLengthSeconds: 60,
      }, tabId)
      await watch.dispose()
      return page.locator(`.tabContent[data-tab-id="${tabId}"] .ftVideoPlayer video`)
    }
    const video = await preparePlayer(await activeTabId())
    await video.evaluate(element => { element.pause(); element.currentTime = 4.75 })
    await expect.poll(() => page.evaluate(() => {
      const { getters } = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      return getters.getWatchTimestamp(getters.getActiveTabId)
    })).toBe(4.75)
    await page.getByRole('button', { name: /^Tab Organizer:/ }).click()
    await page.getByRole('tablist', { name: 'Tab Organizer', exact: true }).getByRole('tab', { selected: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Open on another device', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Test laptop', exact: true }).click()
    await expect.poll(() => !!sent).toBe(true)
    const request = await decryptSyncDocument(sent.payload, key, SYNC_EVENT_CONTEXT)
    assert.equal(request.position, 4.75)
    assert.equal(request.videoId, 'jNQXAC9IVRw')
    const received = await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      store.state.settings.syncServerDeviceId = 'laptop'
      store.commit('upsertToHistoryCache', { videoId: 'jNQXAC9IVRw', watchProgress: 1 })
      const tabIds = store.getters.getTabs.map(tab => tab.id)
      await store.dispatch('refreshSyncServerEvents')
      return store.getters.getTabs.find(tab => !tabIds.includes(tab.id))
    })
    assert.match(received.route.fullPath, /timestamp=4(?:&|$)/)
    await page.locator(`.capacitorPhoneTabTarget[data-tab-id="${received.id}"]`).click()
    const resumed = await preparePlayer(received.id)
    await expect.poll(() => resumed.evaluate(element => Math.floor(element.currentTime))).toBe(4)
    // The tab keeps its timestamp until the video is watched, such as by seeking.
    await resumed.evaluate(seekAsViewer, 4)
    await expect.poll(() => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getActiveTab.route.query.timestamp)).toBeUndefined()
    // Reuse this tab for a new video whose player has not loaded yet.
    const previousPayload = sent.payload
    await page.evaluate(() => { location.hash = '#/watch/aqz-KE-bpKQ' })
    await expect.poll(() => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getActiveTab.route.path)).toBe('/watch/aqz-KE-bpKQ')
    await page.evaluate(() => {
      document.querySelector('#app').__vue_app__.config.globalProperties.$store.state.settings.syncServerDeviceId = 'phone'
    })
    await page.getByRole('button', { name: /^Tab Organizer:/ }).click()
    await page.getByRole('tablist', { name: 'Tab Organizer', exact: true }).getByRole('tab', { selected: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Open on another device', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Test laptop', exact: true }).click()
    await expect.poll(() => sent.payload !== previousPayload).toBe(true)
    const nextVideo = await decryptSyncDocument(sent.payload, key, SYNC_EVENT_CONTEXT)
    assert.equal(nextVideo.videoId, 'aqz-KE-bpKQ')
    assert.equal(nextVideo.position, 0)
    // The device menu's sheet has a Close handle of its own until it has slid away.
    await expect(page.getByRole('menu', { name: 'Open on another device', exact: true })).toHaveCount(0)
    await page.locator('#capacitor-phone-tab-dialog').getByRole('button', { name: 'Close', exact: true }).click()
    await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      store.state.settings.rememberHistory = true
      store.commit('upsertToHistoryCache', { videoId: 'aqz-KE-bpKQ', watchProgress: 30 })
      location.hash = '#/watch/aqz-KE-bpKQ?timestamp=0'
    })
    const restarted = await preparePlayer(received.id)
    await expect.poll(() => restarted.evaluate(element => element.currentTime)).toBe(0)
    await restarted.evaluate(seekAsViewer, 0)
    await expect.poll(() => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getActiveTab.route.query.timestamp)).toBeUndefined()
    const restartedWatch = await page.evaluateHandle(findWatchComponent, received.id)
    try {
      await expect.poll(() => restartedWatch.evaluate(component => component.proxy.historyEntry.watchProgress)).toBe(0)
      assert.equal(await restartedWatch.evaluate(component => component.proxy.startTimeSeconds), null)
    } finally {
      await restartedWatch.dispose()
    }
  } finally {
    if (saved) {
      const organizer = page.locator('#capacitor-phone-tab-dialog')
      if (!await organizer.isVisible()) await page.getByRole('button', { name: /^Tab Organizer:/ }).click()
      const addedIds = await page.evaluate(ids => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getTabs
        .filter(tab => !ids.includes(tab.id)).map(tab => tab.id), saved.tabIds)
      for (const id of addedIds) {
        await page.locator('.capacitorPhoneTabRow').filter({ has: page.locator(`[data-tab-id="${id}"]`) }).locator('.capacitorPhoneTabClose').click()
      }
      await page.locator(`.capacitorPhoneTabTarget[data-tab-id="${saved.activeTabId}"]`).click()
      await page.evaluate(route => { location.hash = route }, saved.route)
    }
    await browser.close()
  }
})
