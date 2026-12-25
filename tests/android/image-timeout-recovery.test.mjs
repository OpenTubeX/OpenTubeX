import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { connectAndroidApp } from '../helpers/android-webview.mjs'

// Run with a current debug APK on a locked emulator and its WebView forwarded
// to ANDROID_CDP_URL. Native HTTP responses use a deterministic transport fixture.
test('Android stalled avatars use native recovery before the bounded browser retry', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const originalRoute = await page.evaluate(() => location.hash)
  const avatarPattern = 'https://yt3.ggpht.com/opentubex-timeout-avatar*'
  const data = (await readFile(new URL('../../e2e/fixtures/images/opentubex-playlist.jpg', import.meta.url))).toString('base64')
  const pending = []
  const nativeRequests = []
  let nativeOutcome = true
  let finishNative
  try {
    await page.locator('.profileTrigger').waitFor()
    await page.route(avatarPattern, async route => {
      pending.push(route)
      if (nativeOutcome === 'delayed' && route.request().url().includes('opentubex_retry=')) await route.abort()
    })
    await page.exposeBinding('__timeoutAvatarRequest', (_source, options) => {
      nativeRequests.push(options)
      if (nativeOutcome === 'stall') return new Promise(() => {})
      if (!nativeOutcome) throw new Error('Native fixture failure')
      const response = { status: 200, headers: { 'content-type': 'image/jpeg' }, data, url: options.url }
      if (nativeOutcome === 'delayed') return new Promise(resolve => { finishNative = () => resolve(response) })
      return response
    })
    await page.evaluate(() => {
      document.querySelector('#app').__vue_app__.config.globalProperties.$store.state.settings.currentLocale = 'en-US'
      const { nativePromise } = window.Capacitor
      window.Capacitor.nativePromise = (plugin, method, options) => (
        plugin === 'CapacitorHttp' && method === 'request' && options.url.startsWith('https://yt3.ggpht.com/opentubex-timeout-avatar')
          ? window.__timeoutAvatarRequest(options)
          : nativePromise(plugin, method, options)
      )
    })
    await page.clock.install()
    for (const succeeds of [true, false, 'stall', 'delayed']) {
      nativeOutcome = succeeds
      pending.length = 0
      nativeRequests.length = 0
      await page.evaluate(succeeds => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        const query = `native-avatar-${succeeds}`
        store.commit('addToSessionSearchHistory', {
          query,
          data: [{ type: 'channel', dataSource: 'local', name: 'Native avatar recovery', id: query, thumbnail: `https://yt3.ggpht.com/opentubex-timeout-avatar?case=${succeeds}` }],
          searchSettings: { prioritize: 'relevance', time: '', type: 'all', duration: '', features: [] },
          nextPageRef: null,
          hasMoreResults: false,
          apiUsed: 'local'
        })
        location.hash = `#/search/${query}`
      }, succeeds)
      const avatar = page.locator(`.ft-list-channel .channelThumbnailLink[href$="/channel/native-avatar-${succeeds}"]`)
      const placeholder = avatar.locator('.retryImagePlaceholder')
      const image = avatar.locator('img:not(.retryImagePlaceholder)')
      await expect.poll(() => pending.length).toBe(1)
      await expect(placeholder).toHaveClass(/ft-shimmer/)
      // Relative to the avatar link, as the results can still move while the image loads.
      const boundsIn = async (element, container) => {
        const [box, origin] = await Promise.all([element.boundingBox(), container.boundingBox()])
        return { ...box, x: box.x - origin.x, y: box.y - origin.y }
      }
      const bounds = await boundsIn(placeholder, avatar)
      await page.clock.fastForward(10_001)
      await expect.poll(() => nativeRequests.length).toBe(1)
      assert.equal(nativeRequests[0].responseType, 'blob')
      assert.equal(nativeRequests[0].connectTimeout, 3000)
      assert.equal(nativeRequests[0].readTimeout, 3000)
      if (succeeds === 'delayed') {
        await page.clock.fastForward(4001)
        expect(pending).toHaveLength(1)
        finishNative()
      }
      if (succeeds === true || succeeds === 'delayed') {
        await expect(image).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
        await expect(placeholder).toHaveCount(0)
        await expect(image).toBeVisible()
        const loadedBounds = await boundsIn(image, avatar)
        for (const [key, value] of Object.entries(bounds)) expect(loadedBounds[key]).toBeCloseTo(value, 1)
        expect(pending).toHaveLength(1)
      } else {
        await expect(placeholder).not.toHaveClass(/ft-shimmer/)
        if (succeeds === 'stall') {
          await page.clock.fastForward(6001)
          expect(pending).toHaveLength(1)
        }
        await page.clock.fastForward(3001)
        await expect.poll(() => pending.length).toBe(2)
        expect(pending[1].request().url()).toContain('opentubex_retry=')
        await pending[1].abort()
        await page.clock.fastForward(120_000)
        expect(pending).toHaveLength(2)
        expect(nativeRequests).toHaveLength(1)
        await expect(placeholder).not.toHaveClass(/ft-shimmer/)
      }
    }
  } finally {
    await page.evaluate(route => { location.hash = route }, originalRoute)
    await browser.close()
  }
})
