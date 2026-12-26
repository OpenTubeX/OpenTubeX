import { sel, submitSearch } from '../../helpers/app.mjs'
import { test, expect, YOUTUBE_RESPONSE_TIMEOUT } from '../../helpers/innertube.mjs'
import { demoPlayerResponse } from '../../helpers/media.mjs'

test.describe('search', () => {
  test('opening a search result loads the watch page', async ({ page, innertube }) => {
    await submitSearch(page, 'big buck bunny')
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

    await submitSearch(page, 'vivaldi four seasons spring topic')

    const topicVideo = page.locator('.ft-list-video')
      .filter({ has: page.locator('.channelNameText', { hasText: / - Topic$/ }) })
      .first()
    await expect(topicVideo).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    await expect(topicVideo.locator('.uploadedTime')).toBeVisible({ timeout: 30_000 })
  })
})
