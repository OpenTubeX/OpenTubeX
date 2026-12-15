import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { expect } from '@playwright/test'
import { findWatchComponent } from '../../e2e/helpers/player.mjs'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'

// Run against a current debug APK on a locked emulator with its WebView
// socket forwarded to ANDROID_CDP_URL.
test('Android swaps cached recommendations for saved thumbnails on disconnect and restores them on reconnect', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const ids = [Date.now(), Date.now() + 1]
  let browser
  let page
  let saved
  let watch
  try {
    ;({ browser, page } = await connectAndroidApp())
    await page.locator('.profileTrigger').waitFor()
    const tutorial = page.locator('.tutorialOverlay')
    if (await tutorial.isVisible()) await tutorial.locator('.tutorialSkip button').click()
    saved = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const values = {
        VideoPlaybackEngine: 'built-in',
        AutoplayVideos: false,
        UseSponsorBlock: false,
        UseReturnYouTubeDislikes: false,
        HideRecommendedVideos: false,
        CapacitorLayoutMode: 'phone',
        ThumbnailPreference: '',
        BlurThumbnails: false
      }
      const settings = Object.fromEntries(Object.keys(values).map(key => [key, structuredClone(store.getters['get' + key])]))
      const downloads = structuredClone(Object.values(store.getters.getYtDlpDownloads).map(download => JSON.parse(JSON.stringify(download))))
      const queue = JSON.parse(JSON.stringify(store.getters.getWatchQueue))
      window.__offlineRecommendationsOnline = Object.getOwnPropertyDescriptor(navigator, 'onLine')
      return { route: location.hash, settings, downloads, queue, values }
    })
    await blockAppNetwork(page)
    await page.evaluate(({ downloads, values }) => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      store.commit('clearWatchQueue')
      for (const download of downloads) store.commit('removeYtDlpDownload', download.id)
      for (const [key, value] of Object.entries(values)) store.commit('set' + key, value)
      location.hash = '#/watch/jNQXAC9IVRw'
    }, saved)
    await expect.poll(async () => {
      const handle = await page.evaluateHandle(findWatchComponent)
      try {
        return await handle.evaluate(component => !!component && component.proxy.onMountedRun &&
          component.proxy.preparingVideoLoadGeneration === null && component.proxy.isCurrentlyPresented())
      } finally { await handle.dispose() }
    }).toBe(true)
    watch = await page.evaluateHandle(findWatchComponent)
    const thumbnail = `data:image/svg+xml;base64,${(await readFile(new URL('../../e2e/fixtures/media/video-thumbnail.svg', import.meta.url))).toString('base64')}`
    await watch.evaluate((component, { ids, thumbnail }) => {
      const watch = component.proxy
      watch.videoLoadGeneration++
      Object.assign(watch, {
        isLoading: false,
        ytDlpStreamsPending: false,
        errorMessage: null,
        isOffline: false,
        localFilePlayback: false,
        isUpcoming: false,
        isLive: false,
        videoTitle: 'Offline recommendations regression',
        channelName: 'Test channel',
        recommendedVideos: [{
          videoId: 'online00001',
          title: 'Online recommendation',
          author: 'Online channel',
          authorId: 'UC-online',
          lengthSeconds: 60,
          viewCount: 123,
          published: Date.now(),
          type: 'video'
        }]
      })
      for (const [index, id] of ids.entries()) {
        watch.$store.commit('upsertYtDlpDownload', {
          id,
          videoId: index === 1 ? '' : `saved00000${index}`,
          title: `Saved audio ${index + 1}`,
          author: 'Offline channel',
          // A YouTube link of its own, like a video a feed linked to, since
          // downloads of other sites play on their own page instead
          ...(index === 1 ? { retryPayload: { externalUrl: 'https://www.youtube.com/watch?v=saved000001' } } : {}),
          status: 'completed',
          mode: 'audio',
          thumbnail,
          files: [{ videoId: `saved00000${index}`, ...(index === 1 ? { title: 'Saved audio 2' } : {}), path: '/test.mp3', extension: 'mp3', available: true }],
        })
      }
    }, { ids, thumbnail })
    const recommendations = page.locator('.watchVideoRecommendations')
    await expect(recommendations.getByRole('heading', { name: 'Up Next', exact: true })).toBeVisible()
    await recommendations.scrollIntoViewIfNeeded()
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
      window.dispatchEvent(new Event('offline'))
    })
    await expect(recommendations.getByRole('heading', { name: 'Available offline', exact: true })).toBeVisible()
    await expect(recommendations.locator('.offlineDownloadTitle')).toHaveText(['Saved audio 2', 'Saved audio 1'])
    for (const image of await recommendations.locator('img').all()) await expect(image).toHaveAttribute('src', thumbnail)
    await expect.poll(() => recommendations.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0))).toBe(true)
    assert.equal(await watch.evaluate(component => component.proxy.fullscreenRecommendationsAvailable), true)
    if (process.env.ANDROID_RECOMMENDATIONS_SCREENSHOT) await recommendations.screenshot({ path: process.env.ANDROID_RECOMMENDATIONS_SCREENSHOT })
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setThumbnailPreference', 'hidden'))
    await expect.poll(() => recommendations.locator('img').evaluateAll(images => images.length === 2 && images.every(image => image.src.includes('thumbnail_placeholder.svg')))).toBe(true)
    await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      store.commit('setThumbnailPreference', '')
      store.commit('setBlurThumbnails', true)
    })
    await expect.poll(() => recommendations.locator('img').evaluateAll(images => images.length === 2 && images.every(image => getComputedStyle(image).filter.includes('blur(')))).toBe(true)
    await page.evaluate(() => {
      document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setBlurThumbnails', false)
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
      window.dispatchEvent(new Event('online'))
    })
    await expect(recommendations.getByRole('heading', { name: 'Up Next', exact: true })).toBeVisible()
    await expect(recommendations.locator('.h3Title')).toHaveText(['Online recommendation'])
  } finally {
    try {
      if (saved) {
        await page.evaluate(() => {
          window.__androidTestNetwork?.restore()
          if (window.__offlineRecommendationsOnline) Object.defineProperty(navigator, 'onLine', window.__offlineRecommendationsOnline)
          else delete navigator.onLine
          delete window.__offlineRecommendationsOnline
        })
      }
      if (saved) {
        await page.evaluate(({ saved, ids }) => {
          document.querySelector('video')?.pause()
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
          for (const id of ids) store.commit('removeYtDlpDownload', id)
          for (const download of saved.downloads) store.commit('upsertYtDlpDownload', download)
          store.state.watchQueue.items.splice(0, store.state.watchQueue.items.length, ...saved.queue)
          for (const [key, value] of Object.entries(saved.settings)) store.commit('set' + key, value)
          window.dispatchEvent(new Event(navigator.onLine ? 'online' : 'offline'))
          location.hash = saved.route
        }, { saved, ids })
      }
    } finally {
      try {
        await watch?.dispose()
      } finally {
        await browser?.close()
      }
    }
  }
})
