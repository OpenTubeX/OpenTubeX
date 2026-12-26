import { test, expect, submitSearch } from '../../helpers/app.mjs'

const image = (width, height) => ({
  contentType: 'image/svg+xml',
  body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`
})

test.use({
  seed: {
    settings: { uiScale: 95 },
    history: [{ _id: 'watched0000', videoId: 'watched0000', title: 'Watched video', author: 'Example channel', authorId: 'UCexample', lengthSeconds: 60, watchProgress: 60, isWatched: true, timeWatched: Date.now(), type: 'video' }]
  }
})

test('shows the moving thumbnail of a video while the pointer rests on it', async ({ page }) => {
  const { promise: released, resolve: releasePreview } = Promise.withResolvers()
  const finished = []
  page.on('requestfinished', request => finished.push(new URL(request.url()).pathname.split('/')[2]))
  const requested = []
  await page.route('https://i.ytimg.com/an_webp/**', async route => {
    const videoId = new URL(route.request().url()).pathname.split('/')[2]
    requested.push(videoId)
    // YouTube answers with a small placeholder when a video has no moving thumbnail
    if (videoId === 'missing0000') return route.fulfill({ status: 404, ...image(120, 90) })
    await released
    return route.fulfill(image(320, 180))
  })
  await page.evaluate(videoIds => window.$store.commit('addToSessionSearchHistory', {
    query: 'previews',
    data: videoIds.map(videoId => ({
      type: 'video',
      videoId,
      title: videoId,
      author: 'Example channel',
      authorId: 'UCexample',
      lengthSeconds: 60,
      viewCount: 1,
      publishedText: 'Today',
      videoThumbnails: [],
      thumbnailPreviewUrl: `https://i.ytimg.com/an_webp/${videoId}/mqdefault_6s.webp`
    })),
    searchSettings: { prioritize: 'relevance', time: '', type: 'all', duration: '', features: [] },
    nextPageRef: null,
    hasMoreResults: false,
    apiUsed: 'local'
  }), ['watched0000', 'missing0000'])
  await submitSearch(page, 'previews')

  const video = page.locator('.ft-list-video').first()
  const thumbnail = video.locator('.thumbnailLink')
  const preview = video.locator('.thumbnailPreview')
  await expect(video).toHaveClass(/watched/)

  await thumbnail.hover()
  await expect.poll(() => requested).toContain('watched0000')
  await expect(preview).toHaveCount(0)

  // A preview that loads after the pointer left stays hidden until it returns
  await page.mouse.move(0, 0)
  releasePreview()
  await expect.poll(() => finished).toContain('watched0000')
  await expect(preview).toHaveCount(0)

  await thumbnail.hover()
  await expect(preview).toHaveClass(/active/, { timeout: 400 })
  await expect(preview).toHaveCSS('opacity', '1')
  await expect.poll(() => preview.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true)
  const [thumbnailBox, previewBox] = await Promise.all([
    video.locator('.thumbnailImage:not(.thumbnailPreview):visible').boundingBox(),
    preview.boundingBox()
  ])
  for (const side of ['x', 'y', 'width', 'height']) expect(previewBox[side]).toBeCloseTo(thumbnailBox[side], 1)

  await page.mouse.move(0, 0)
  await expect(preview).toHaveCount(0)

  // A placeholder is not shown, and is requested again the next time
  await page.evaluate(() => {
    window.__previewLoaders = 0
    window.Image = new Proxy(window.Image, {
      construct(target, args) {
        window.__previewLoaders++
        return Reflect.construct(target, args)
      }
    })
  })
  const secondVideo = page.locator('.ft-list-video').nth(1)
  await secondVideo.locator('.thumbnailLink').hover()
  await expect.poll(() => finished).toContain('missing0000')
  await page.waitForTimeout(600)
  await expect(secondVideo.locator('.thumbnailPreview')).toHaveCount(0)
  await expect(secondVideo.locator('.thumbnailImage:not(.thumbnailPreview):visible')).toBeVisible()
  const loaders = await page.evaluate(() => window.__previewLoaders)
  await page.mouse.move(0, 0)
  await secondVideo.locator('.thumbnailLink').hover()
  await expect.poll(() => page.evaluate(() => window.__previewLoaders)).toBeGreaterThan(loaders)

  await page.evaluate(() => window.$store.commit('setThumbnailPreviewMode', 'off'))
  await thumbnail.hover()
  await page.waitForTimeout(600)
  await expect(preview).toHaveCount(0)
})
