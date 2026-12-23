import { goTo, sel } from '../../helpers/app.mjs'
import { test, expect, YOUTUBE_RESPONSE_TIMEOUT } from '../../helpers/innertube.mjs'
import { demoPlayerResponse } from '../../helpers/media.mjs'

test.describe('search', () => {
  test('search returns video results', async ({ page }) => {
    let blockPreviewRequests = true
    let returnPreviewPlaceholder = false
    /** @type {Map<string, () => void>} */
    const blockedPreviewRequests = new Map()
    const finishedPreviewRequests = new Set()
    let placeholderPreviewRequested = false
    const previewVideoId = url => /\/an_webp\/([^/]+)\//.exec(url)?.[1]
    page.on('requestfinished', request => {
      const id = previewVideoId(request.url())
      if (id) {
        finishedPreviewRequests.add(id)
      }
    })
    await page.route(/\/an_webp\//, async route => {
      if (returnPreviewPlaceholder) {
        placeholderPreviewRequested = true
        await route.fulfill({
          status: 404,
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"/>'
        })
        return
      }

      // Hold every preview until the test releases them. The pointer of the
      // test display can rest over another result while the list renders, so
      // keep track of each video's request instead of only the latest one.
      if (blockPreviewRequests) {
        await new Promise(resolve => {
          blockedPreviewRequests.set(previewVideoId(route.request().url()), resolve)
        })
      }
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"/>'
      })
    })

    const video = page.locator('.ft-list-video').first()
    const thumbnail = video.locator('.thumbnailLink')
    const preview = video.locator('.thumbnailPreview')
    let videoId
    let hasThumbnailPreview = false
    /** @type {{ index: number, videoId: string }[]} */
    let otherPreviews = []
    // Some YouTube search responses leave out every moving thumbnail, so
    // search again until the first result and another one have one to hover.
    for (let attempt = 0; attempt < 5 && !hasThumbnailPreview; attempt++) {
      if (attempt > 0) {
        await page.evaluate(() => window.$store.dispatch('clearSessionSearchHistory'))
        await goTo(page, 'history')
      }
      await page.locator(sel.searchInput).fill('big buck bunny')
      await page.locator(sel.searchInput).press('Enter')

      await expect(page).toHaveURL(/#\/search\//)
      await expect(video).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
      expect(await page.locator('.ft-list-video').count()).toBeGreaterThan(3)

      const href = await thumbnail.getAttribute('href')
      videoId = /\/watch\/([^?]+)/.exec(href)?.[1]
      expect(videoId).toBeTruthy()
      // Results such as movies have no moving thumbnail, so look for other
      // results that have one instead of assuming it is the second.
      otherPreviews = await page.evaluate(() => {
        const search = window.$store.getters.getSessionSearchHistory.find(entry => entry.query === 'big buck bunny')
        return [...document.querySelectorAll('.ft-list-video')].flatMap((card, index) => {
          const href = card.querySelector('.thumbnailLink')?.getAttribute('href')
          const videoId = /\/watch\/([^?]+)/.exec(href ?? '')?.[1]
          const result = search?.data.find(item => item.videoId === videoId)
          return typeof result?.thumbnailPreviewUrl === 'string' ? [{ index, videoId }] : []
        })
      })
      hasThumbnailPreview = otherPreviews[0]?.index === 0 && otherPreviews.length > 1
    }
    expect(hasThumbnailPreview, 'YouTube must return moving thumbnails for the first and another search result').toBe(true)

    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateUiScale', 95)
    })
    await page.evaluate((videoId) => {
      const store = window.$store
      store.commit('upsertToHistoryCache', { videoId, isWatched: true })
    }, videoId)
    await expect(video).toHaveClass(/watched/)

    await thumbnail.hover()
    await expect.poll(() => blockedPreviewRequests.has(videoId)).toBe(true)
    await expect(preview).toHaveCount(0)

    await page.mouse.move(0, 0)
    await expect(preview).toHaveCount(0)

    blockPreviewRequests = false
    blockedPreviewRequests.forEach(release => release())
    await expect.poll(() => finishedPreviewRequests.has(videoId)).toBe(true)
    await expect(preview).toHaveCount(0)

    await thumbnail.hover()
    await expect(preview).toHaveAttribute('src', /\/an_webp\//)
    await expect(preview).toHaveClass(/active/, { timeout: 400 })
    await expect(preview).toHaveCSS('opacity', '1')
    await expect.poll(() => preview.evaluate(image => (
      image.complete && image.naturalWidth > 0
    ))).toBe(true)

    const [thumbnailBox, previewBox] = await Promise.all([
      video.locator('.thumbnailImage:not(.thumbnailPreview):visible').boundingBox(),
      preview.boundingBox()
    ])
    expect(previewBox.x).toBeCloseTo(thumbnailBox.x, 1)
    expect(previewBox.y).toBeCloseTo(thumbnailBox.y, 1)
    expect(previewBox.width).toBeCloseTo(thumbnailBox.width, 1)
    expect(previewBox.height).toBeCloseTo(thumbnailBox.height, 1)

    await page.mouse.move(0, 0)
    await expect(preview).toHaveCount(0)

    await page.evaluate(() => {
      const NativeImage = window.Image
      window.__thumbnailPreviewLoaderCount = 0
      window.Image = new Proxy(NativeImage, {
        construct(target, args) {
          window.__thumbnailPreviewLoaderCount++
          return Reflect.construct(target, args)
        }
      })
    })

    returnPreviewPlaceholder = true
    // Skip previews that already loaded under the resting pointer, since the
    // image cache would answer them without a request.
    const otherPreview = otherPreviews.find(({ index, videoId }) => index > 0 && !finishedPreviewRequests.has(videoId))
    expect(otherPreview, 'Another search result must have a moving thumbnail that has not loaded yet').toBeTruthy()
    const secondVideo = page.locator('.ft-list-video').nth(otherPreview.index)
    await secondVideo.locator('.thumbnailLink').hover()
    await expect.poll(() => placeholderPreviewRequested).toBe(true)
    await page.waitForTimeout(600)
    await expect(secondVideo.locator('.thumbnailPreview')).toHaveCount(0)
    await expect(secondVideo.locator('.thumbnailImage:not(.thumbnailPreview):visible')).toBeVisible()
    const loaderCountAfterPlaceholder = await page.evaluate(() => window.__thumbnailPreviewLoaderCount)

    await page.mouse.move(0, 0)
    returnPreviewPlaceholder = false
    await secondVideo.locator('.thumbnailLink').hover()
    await expect.poll(() => page.evaluate(() => window.__thumbnailPreviewLoaderCount))
      .toBeGreaterThan(loaderCountAfterPlaceholder)

    await page.evaluate(() => {
      const store = window.$store
      store.commit('setThumbnailPreviewMode', 'off')
    })

    await thumbnail.hover()
    await page.waitForTimeout(600)
    await expect(preview).toHaveCount(0)
  })

  test('opening a search result loads the watch page', async ({ page, innertube }) => {
    await page.locator(sel.searchInput).fill('big buck bunny')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.locator('.ft-list-video').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })

    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateUiScale', 95)
      store.commit('setTabBarPosition', 'left')
    })
    await expect(page.locator('.tabBar.vertical')).toBeVisible()
    // Only a thumbnail shown as an image can morph, not the loading shimmer,
    // which also shows while a missing resolution falls back to a smaller one.
    // The thumbnails can still be loading here, and the new layout can pick a
    // larger srcset candidate.
    await expect.poll(() => page.locator('.ft-list-video').evaluateAll(videos => videos.slice(0, 3).map(video => {
      const shown = video.querySelector('.thumbnailImage.retryImagePlaceholder') ?? video.querySelector('.thumbnailImage')
      return shown instanceof HTMLImageElement && shown.complete
    })), { timeout: 30_000 }).toEqual([true, true, true])

    // Pause thumbnail copies while subsequent real pointer clicks land.
    await page.evaluate(() => {
      window.__thumbnailMorphs = []
      const animate = Element.prototype.animate
      Element.prototype.animate = function (keyframes, options) {
        const animation = animate.call(this, keyframes, options)
        if (this.classList.contains('newTabMorph')) {
          animation.pause()
          window.__thumbnailMorphs.push(animation)
        }
        return animation
      }
      window.__backgroundDocumentSnapshots = 0
      const startViewTransition = document.startViewTransition.bind(document)
      document.startViewTransition = (...args) => {
        window.__backgroundDocumentSnapshots++
        return startViewTransition(...args)
      }
    })

    await page.locator('.ft-list-video .title').first().click({ button: 'middle' })
    await expect(page.locator(sel.tabs)).toHaveCount(2)
    await expect(page).toHaveURL(/#\/search\//)
    await expect(page.locator(sel.tabs).first()).toHaveClass(/active/)
    await expect(page.locator('.newTabMorph')).toHaveCount(1)
    await expect(page.locator('.newTabMorph')).toHaveCSS('pointer-events', 'none')

    for (const index of [1, 2]) {
      const video = page.locator('.ft-list-video').nth(index)
      const link = video.locator(index === 1 ? '.title' : '.thumbnailLink')
      await link.click({ button: 'middle' })
      await expect(page.locator(sel.tabs)).toHaveCount(index + 2, { timeout: 3000 })
      await expect(page.locator('.newTabMorph')).toHaveCount(index + 1)
    }

    expect(await page.evaluate(() => window.__backgroundDocumentSnapshots)).toBe(0)
    await page.evaluate(() => window.__thumbnailMorphs.forEach(animation => animation.finish()))
    await expect(page.locator('.newTabMorph')).toHaveCount(0)

    await page.evaluate(() => {
      document.documentElement.dataset.reducedMotion = 'reduce'
    })
    await page.locator('.ft-list-video .title').nth(1).click({ button: 'middle' })
    await expect(page.locator(sel.tabs)).toHaveCount(5)
    expect(await page.evaluate(() => window.__thumbnailMorphs)).toHaveLength(3)

    await page.locator(sel.tabs).nth(1).click()
    await expect(page).toHaveURL(/#\/watch\//)
    if (!innertube.replay) {
      // Full watch page hydration needs the real API.
      await expect(page.locator('.tabContent[aria-hidden="false"] .videoTitle')).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    }
  })

  test('search results show upload times that YouTube omits for Topic videos', async ({ page, innertube }) => {
    if (innertube.replay) {
      // The replayed demo player response has no publish date.
      await page.route(/\/youtubei\/v1\/player/, route => route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(demoPlayerResponse(JSON.parse(route.request().postData()).videoId, {
          microformat: { playerMicroformatRenderer: { publishDate: '2020-01-01T00:00:00Z' } }
        }))
      }))
    }

    await page.locator(sel.searchInput).fill('vivaldi four seasons spring topic')
    await page.locator(sel.searchInput).press('Enter')

    const topicVideo = page.locator('.ft-list-video')
      .filter({ has: page.locator('.channelNameText', { hasText: / - Topic$/ }) })
      .first()
    await expect(topicVideo).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    await expect(topicVideo.locator('.uploadedTime')).toBeVisible({ timeout: 30_000 })
  })
})
