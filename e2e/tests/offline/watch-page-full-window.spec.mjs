import { goTo, setPlayerFullscreen, test, expect } from '../../helpers/app.mjs'
import { openMockedVideo, waitForPlayback } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

const FULLSCREEN_PLAYLIST = {
  _id: 'fullscreen-preview',
  playlistName: 'Fullscreen preview',
  protected: false,
  description: '',
  videos: [{
    videoId: 'jNQXAC9IVRw',
    title: 'Me at the zoo',
    author: 'jawed',
    authorId: 'UC4QobU6STFB0P71PMvOGN5A',
    lengthSeconds: 19,
    type: 'video'
  }],
  createdAt: Date.now() - 86_400_000,
  lastUpdatedAt: Date.now() - 86_400_000
}

test.use({ seed: { settings: WATCH_PAGE_SEED } })

test('fullscreen comments dock preserves its active state and scroll position', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())

  await expect(page.locator('.commentsTitle')).toBeVisible({ timeout: 30_000 })

  await setPlayerFullscreen(page, true)
  await page.locator('.fullscreenCommentsToggle').evaluate(button => button.click())

  const comments = page.locator('.fullscreenCommentsOverlay .commentsContentWrapper')
  await expect(comments).toBeVisible()
  await expect.poll(async () => comments.evaluate((element) => element.scrollHeight)).toBeGreaterThan(500)
  await comments.evaluate((element) => { element.scrollTop = 300 })
  await expect.poll(async () => comments.evaluate((element) => element.scrollTop)).toBe(300)

  await page.locator('.fullscreenCommentHeader .fullscreenCommentAction').last().click()
  await expect(page.locator('.fullscreenCommentsOverlay.open')).toHaveCount(0)
  await page.locator('.fullscreenCommentsToggle').evaluate(button => button.click())
  await expect(comments).toBeVisible()
  await expect.poll(async () => comments.evaluate((element) => element.scrollTop)).toBe(300)

  await setPlayerFullscreen(page, false)
  await setPlayerFullscreen(page, true)
  await expect(page.locator('.fullscreenCommentsOverlay.open')).toBeVisible()
  await expect.poll(async () => comments.evaluate((element) => element.scrollTop)).toBe(300)
})

test('full-window and fullscreen modes show the title', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page, {
    captionText: 'Test transcript line.',
    // Long enough to be shortened on the page
    originalTexts: { description: Array.from({ length: 12 }, (_, line) => `Line ${line}`).join('\n') }
  })
  await openMockedVideo(page)

  const title = page.locator('.playerFullscreenTitleOverlay')
  await page.keyboard.press('s')
  await expect(page.locator('.ftVideoPlayer')).toHaveClass(/fullWindow/)
  await expect(title).toBeVisible()
  await expect(title).toContainText('Me at the zoo')
  await page.keyboard.press('s')
  await expect(page.locator('.ftVideoPlayer')).not.toHaveClass(/fullWindow/)
  await expect(title).toBeHidden()

  await setPlayerFullscreen(page, true)
  const titleBounds = await title.boundingBox()
  const playerBounds = await page.locator('.ftVideoPlayer').boundingBox()
  const titleRight = titleBounds.x + titleBounds.width
  const besideTitleX = titleRight + (playerBounds.x + playerBounds.width - titleRight) / 2
  const titleCenterY = titleBounds.y + titleBounds.height / 2

  await page.mouse.dblclick(besideTitleX, titleCenterY)
  await expect.poll(
    async () => page.locator('.ftVideoPlayer').evaluate((element) => document.fullscreenElement === element)
  ).toBe(false)

  await setPlayerFullscreen(page, true)
  await page.mouse.move(titleBounds.x + titleBounds.width / 2, titleCenterY)
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await page.waitForTimeout(100)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await expect.poll(
    async () => page.locator('.ftVideoPlayer').evaluate((element) => document.fullscreenElement === element)
  ).toBe(true)

  await title.click({ force: true })

  await expect(title).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.fullscreenMetadataOverlay.open')).toBeVisible()
  await expect(page.locator('.fullscreenMetadataTarget .videoTitle')).toContainText('Me at the zoo')
  await expect(page.locator('.fullscreenMetadataTarget')).toHaveAttribute('data-overlayscrollbars-viewport')
  await expect(page.locator('.fullscreenMetadataOverlay .os-scrollbar-vertical')).toHaveCount(1)
  await expect(page.locator('.fullscreenMetadataTarget .descriptionScroll'))
    .not.toHaveAttribute('data-overlayscrollbars-viewport')
  await expect(page.locator('.fullscreenMetadataTarget .shareButton')).toHaveCount(0)
  await expect(page.locator('.fullscreenMetadataTarget .quickBookmarkVideoIcon')).toHaveCount(0)
  await expect(page.locator('.fullscreenMetadataTarget').getByRole('button', { name: 'Add to playlist' })).toHaveCount(0)
  await expect(page.locator('.fullscreenActions .fullscreenShareAction')).toHaveCount(1)
  await expect(page.locator('.fullscreenActions .fullscreenPlaylistAction')).toHaveCount(1)
  await expect(page.locator('.fullscreenActions .fullscreenQuickBookmarkAction')).toHaveCount(1)
  await expect(page.locator('.fullscreenActions .fullscreenTranscriptToggle')).toHaveCount(1)
  await expect(page.locator('.fullscreenMetadataTarget').getByRole('button', { name: 'Show transcript' })).toHaveCount(0)
  const dockDescription = page.locator('.fullscreenMetadataTarget .videoDescription')
  await expect(dockDescription).toHaveClass(/alwaysExpanded/)
  await expect(dockDescription).not.toHaveClass(/short/)
  await expect(dockDescription.locator('.descriptionStatus')).toHaveCount(0)
  await expect(page.locator('.infoArea .videoTitle')).toHaveCount(0)
  await expect(page.locator('.fullscreenMetadataHeader')).not.toHaveCSS('cursor', 'grab')
  const playerVideo = page.locator('.ftVideoPlayer video.player')
  const metadataDock = page.locator('.fullscreenMetadataOverlay.open')
  await expect.poll(async () => {
    const [currentVideoBounds, currentMetadataBounds] = await Promise.all([
      playerVideo.boundingBox(),
      metadataDock.boundingBox()
    ])
    return currentVideoBounds.x + currentVideoBounds.width - currentMetadataBounds.x
  }).toBeLessThanOrEqual(1)
  await page.locator('.ftVideoPlayer').evaluate((element) => {
    const annotations = document.createElement('div')
    annotations.className = 'videoAnnotations'
    annotations.dataset.testAnnotations = ''
    annotations.style.position = 'absolute'
    annotations.style.insetBlock = '0'
    annotations.style.insetInlineStart = '0'
    element.append(annotations)
  })
  const annotations = page.locator('[data-test-annotations]')
  await expect.poll(async () => {
    const [videoBounds, annotationBounds] = await Promise.all([
      playerVideo.boundingBox(),
      annotations.boundingBox()
    ])
    return Math.abs(
      videoBounds.x + videoBounds.width - annotationBounds.x - annotationBounds.width
    )
  }).toBeLessThanOrEqual(1)
  await page.locator('.fullscreenActions').getByRole('button', { name: 'Show transcript' }).click()
  await expect(page.locator('.fullscreenTranscriptOverlay.open')).toBeVisible()
  await expect(page.locator('.fullscreenMetadataHeader')).toHaveCSS('cursor', 'grab')
  await expect(page.locator('.fullscreenTranscriptTarget .transcriptCard')).toBeVisible()
  await expect(page.locator('.fullscreenTranscriptTarget .transcriptSegment').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.fullscreenTranscriptTarget .transcriptSegments'))
    .toHaveAttribute('data-overlayscrollbars-viewport')
  await expect(page.locator('.fullscreenTranscriptTarget .transcriptActions .iconButton')).toHaveCount(2)

  const transcriptDock = page.locator('.fullscreenTranscriptOverlay.open')
  await expect.poll(async () => {
    const [metadataBox, transcriptBox] = await Promise.all([
      metadataDock.boundingBox(),
      transcriptDock.boundingBox()
    ])
    return Math.abs(metadataBox.height - transcriptBox.height)
  }).toBeLessThan(5)
  const [stackedMetadataBounds, transcriptBounds] = await Promise.all([
    metadataDock.boundingBox(),
    transcriptDock.boundingBox()
  ])
  const resizeHandle = metadataDock.locator('.fullscreenDockResizeHandle')
  const resizeHandleBounds = await resizeHandle.boundingBox()
  await page.mouse.move(
    resizeHandleBounds.x + resizeHandleBounds.width / 2,
    resizeHandleBounds.y + resizeHandleBounds.height / 2
  )
  await page.mouse.down()
  await page.locator('.ftVideoPlayer').evaluate(element => element.classList.add('no-cursor'))
  await expect(page.locator('.ftVideoPlayer')).toHaveCSS('cursor', 'row-resize')
  await expect(metadataDock).toHaveCSS('transition-duration', '0s')
  await page.mouse.move(resizeHandleBounds.x + resizeHandleBounds.width / 2, resizeHandleBounds.y + 100)
  await page.mouse.up()
  await page.locator('.ftVideoPlayer').evaluate(element => element.classList.remove('no-cursor'))
  await expect.poll(async () => (await metadataDock.boundingBox()).height)
    .toBeGreaterThan(stackedMetadataBounds.height + 60)
  await expect.poll(async () => (await transcriptDock.boundingBox()).height)
    .toBeLessThan(transcriptBounds.height - 60)

  const resizedMetadataHeight = (await metadataDock.boundingBox()).height
  await resizeHandle.press('ArrowUp')
  await expect.poll(async () => (await metadataDock.boundingBox()).height)
    .toBeLessThan(resizedMetadataHeight)

  const [currentHandleBounds, fullscreenPlayerBounds] = await Promise.all([
    resizeHandle.boundingBox(),
    page.locator('.ftVideoPlayer').boundingBox()
  ])
  await page.mouse.move(
    currentHandleBounds.x + currentHandleBounds.width / 2,
    currentHandleBounds.y + currentHandleBounds.height / 2
  )
  await page.mouse.down()
  await page.mouse.move(
    currentHandleBounds.x + currentHandleBounds.width / 2,
    fullscreenPlayerBounds.y + fullscreenPlayerBounds.height - 1
  )
  await page.mouse.up()
  await expect.poll(async () => (await transcriptDock.boundingBox()).height)
    .toBeGreaterThanOrEqual(360)

  const fullscreenPlayer = page.locator('.ftVideoPlayer')
  // The docks measure the player's bounds, so a short one makes them a dense stack.
  await fullscreenPlayer.evaluate(element => {
    const getBounds = element.getBoundingClientRect
    element.getBoundingClientRect = function () {
      const bounds = getBounds.call(this)
      return new DOMRect(bounds.x, bounds.y, bounds.width, 700)
    }
  })
  await expect.poll(async () => fullscreenPlayer.evaluate(element => element.getBoundingClientRect().height)).toBe(700)
  const denseStackMetadataHeight = (await metadataDock.boundingBox()).height
  const denseStackHandleBounds = await resizeHandle.boundingBox()
  await page.mouse.move(
    denseStackHandleBounds.x + denseStackHandleBounds.width / 2,
    denseStackHandleBounds.y + denseStackHandleBounds.height / 2
  )
  await page.mouse.down()
  await page.mouse.move(
    denseStackHandleBounds.x + denseStackHandleBounds.width / 2,
    denseStackHandleBounds.y + 60
  )
  await page.mouse.up()
  await expect.poll(async () => (await metadataDock.boundingBox()).height)
    .toBeGreaterThan(denseStackMetadataHeight + 20)
  await resizeHandle.dblclick({ force: true })
  await expect.poll(async () => {
    const [metadataBox, transcriptBox] = await Promise.all([
      metadataDock.boundingBox(),
      transcriptDock.boundingBox()
    ])
    return Math.abs(metadataBox.height - transcriptBox.height)
  }).toBeLessThan(5)
  await fullscreenPlayer.evaluate(element => { delete element.getBoundingClientRect })
  await expect.poll(async () => fullscreenPlayer.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(700)

  const metadataHeader = metadataDock.locator('.fullscreenMetadataHeader')
  const transcriptHeader = transcriptDock.locator('.transcriptHeader')
  const expandedMetadataHeight = (await metadataDock.boundingBox()).height
  await metadataHeader.dblclick({ position: { x: 30, y: 26 } })
  await expect.poll(async () => (await metadataDock.boundingBox()).height)
    .toBeGreaterThanOrEqual(60)
  await expect.poll(async () => (await metadataDock.boundingBox()).height)
    .toBeLessThan(61)
  await metadataHeader.dblclick({ position: { x: 30, y: 26 } })
  await expect.poll(async () => Math.abs((await metadataDock.boundingBox()).height - expandedMetadataHeight))
    .toBeLessThan(2)

  // The docks glide into their new slots. A header measured mid-glide lies
  // below where it stops, and a press there can land on the panel's content,
  // whose buttons don't start a drag.
  const settleDocks = () => fullscreenPlayer.evaluate(player => Promise.all(player.getAnimations({ subtree: true })
    // Scroll-driven animations, like the scrollbars', never finish.
    .filter(animation => animation.timeline === document.timeline &&
      Number.isFinite(animation.effect?.getComputedTiming().endTime))
    .map(animation => animation.finished.catch(() => {}))))
  await settleDocks()
  const [metadataHeaderBounds, transcriptHeaderBounds] = await Promise.all([
    metadataHeader.boundingBox(),
    transcriptHeader.boundingBox()
  ])
  await page.mouse.move(
    transcriptHeaderBounds.x + 30,
    transcriptHeaderBounds.y + transcriptHeaderBounds.height / 2
  )
  await page.mouse.down()
  await page.mouse.move(
    metadataHeaderBounds.x + 30,
    metadataHeaderBounds.y + 10,
    { steps: 5 }
  )
  await page.mouse.up()
  await expect.poll(async () => {
    const [metadataBox, transcriptBox] = await Promise.all([
      metadataDock.boundingBox(),
      transcriptDock.boundingBox()
    ])
    return transcriptBox.y < metadataBox.y
  }).toBe(true)

  await settleDocks()
  const [reorderedMetadataBounds, reorderedTranscriptHeaderBounds] = await Promise.all([
    metadataDock.boundingBox(),
    transcriptHeader.boundingBox()
  ])
  await page.mouse.move(
    reorderedTranscriptHeaderBounds.x + 30,
    reorderedTranscriptHeaderBounds.y + reorderedTranscriptHeaderBounds.height / 2
  )
  await page.mouse.down()
  await page.mouse.move(
    reorderedMetadataBounds.x + 30,
    reorderedMetadataBounds.y + reorderedMetadataBounds.height - 10,
    { steps: 5 }
  )
  await page.mouse.up()
  await expect.poll(async () => {
    const [metadataBox, transcriptBox] = await Promise.all([
      metadataDock.boundingBox(),
      transcriptDock.boundingBox()
    ])
    return metadataBox.y < transcriptBox.y
  }).toBe(true)

  await page.getByRole('button', { name: 'Close transcript' }).click()
  await expect(page.locator('.fullscreenTranscriptOverlay.open')).toHaveCount(0)

  await setPlayerFullscreen(page, false)
  await expect(page.locator('.infoArea .videoTitle')).toBeVisible()
  const inlineDescription = page.locator('.infoArea .videoDescription')
  await expect(inlineDescription).not.toHaveClass(/alwaysExpanded/)
  await expect(inlineDescription.locator('.descriptionStatus')).not.toHaveCount(0)
  await setPlayerFullscreen(page, true)
  await expect(page.locator('.fullscreenMetadataOverlay.open')).toBeVisible()

  await page.getByRole('button', { name: 'Close video information' }).click()
  await expect(title).toHaveAttribute('aria-expanded', 'false')
})

test('full-window mode locks the page scroll position', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await expect(page.locator('.videoLayout')).toBeVisible()

  const scrollMetrics = await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateAlwaysShowScrollbars', true)
    await store.dispatch('updateUiScale', 95)
    const maxScrollTop = document.documentElement.scrollHeight - window.innerHeight
    const scrollTarget = Math.max(1, Math.min(300, Math.floor(maxScrollTop / 2)))
    window.scrollTo(0, scrollTarget)
    return { maxScrollTop, scrollTop: window.scrollY }
  })
  const { maxScrollTop, scrollTop } = scrollMetrics
  expect(scrollTop).toBeGreaterThan(0)
  expect(scrollTop).toBeLessThan(maxScrollTop)

  const body = page.locator('body')
  const bodyScrollbar = page.locator('body > .os-scrollbar-vertical')
  await expect(bodyScrollbar).toBeVisible()
  await page.keyboard.press('s')
  await expect(page.locator('.ftVideoPlayer')).toHaveClass(/fullWindow/)
  await expect(body).toHaveClass(/playerFullWindow/)
  await expect(bodyScrollbar).toBeHidden()

  await setPlayerFullscreen(page, true)
  await setPlayerFullscreen(page, false)

  await page.mouse.wheel(0, 600)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollTop)

  await page.keyboard.press('s')
  await expect(page.locator('.ftVideoPlayer')).not.toHaveClass(/fullWindow/)
  await expect(body).not.toHaveClass(/playerFullWindow/)
  await expect.poll(async () => (
    bodyScrollbar.evaluate((element) => getComputedStyle(element).display)
  )).not.toBe('none')
  await expect(bodyScrollbar.locator('.os-scrollbar-handle')).toBeVisible()

  await page.keyboard.press('s')
  await expect(page.locator('.ftVideoPlayer')).toHaveClass(/fullWindow/)
  await page.locator('.ftVideoPlayer').hover()
  await page.getByRole('button', { name: /enter picture-in-picture/i }).click()
  await expect.poll(() => page.evaluate(() => document.pictureInPictureElement !== null)).toBe(true)
  await page.evaluate(() => document.exitPictureInPicture())
  await expect.poll(() => page.evaluate(() => document.pictureInPictureElement === null)).toBe(true)
  await page.keyboard.press('s')
  await expect(page.locator('.ftVideoPlayer')).not.toHaveClass(/fullWindow/)
  await expect(bodyScrollbar.locator('.os-scrollbar-handle')).toBeVisible()
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollTop)
})

test.describe('fullscreen playlist dock', () => {
  test.use({
    seed: {
      settings: {
        ...WATCH_PAGE_SEED,
        uiRoundness: 200,
      },
      playlists: [FULLSCREEN_PLAYLIST],
      history: [{
        ...FULLSCREEN_PLAYLIST.videos[0],
        _id: 'jNQXAC9IVRw',
        watchProgress: 19,
        isWatched: true,
        timeWatched: Date.now(),
        isLive: false,
      }]
    }
  })

  test('shows the progress preview above the content viewport', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await goTo(page, 'userplaylists')
    await page.getByRole('link', { name: FULLSCREEN_PLAYLIST.playlistName }).first().click()
    await page.getByRole('link', { name: FULLSCREEN_PLAYLIST.videos[0].title }).first().click()
    await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw\?.*playlistId=fullscreen-preview/)
    const video = await waitForPlayback(page)
    await video.evaluate(element => element.pause())
    await expect(page.locator('.watchVideoPlaylist.resizablePlaylist')).toBeVisible()

    await page.locator('.full-window-button').click({ force: true })
    await expect(page.locator('.ftVideoPlayer.fullWindow')).toBeVisible()
    // The player scales into full window for 400ms; a forced click could land on
    // whatever covers the toggle's animated position by then. Let Playwright wait
    // for the toggle to settle and receive the click.
    await page.locator('.fullscreenPlaylistToggle').click()

    const dock = page.locator('.fullscreenPlaylistOverlay.open')
    const content = dock.locator('.fullscreenPlaylistContent')
    const progress = dock.locator('.playlistProgressBarContainer')
    await expect(dock).toBeVisible()
    await progress.hover()
    const progressBox = await progress.boundingBox()
    await page.mouse.move(progressBox.x + 1, progressBox.y + (progressBox.height / 2))

    const preview = dock.locator('.previewTooltip')
    await expect(preview).toBeVisible()
    const contentBox = await content.boundingBox()
    const previewBox = await preview.boundingBox()
    expect(previewBox.y).toBeLessThan(contentBox.y)
    await expect(content).toHaveCSS('overflow', 'visible')
    await expect(content).toHaveAttribute('data-overlayscrollbars-viewport')

    for (const position of [0.25, 0.5, 0.75]) {
      await page.mouse.move(
        progressBox.x + (progressBox.width * position),
        progressBox.y + (progressBox.height / 2)
      )
      const box = await preview.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(contentBox.x - 1)
      expect(box.x + box.width).toBeLessThanOrEqual(contentBox.x + contentBox.width + 1)
    }

    await page.mouse.move(
      progressBox.x + progressBox.width - 1,
      progressBox.y + (progressBox.height / 2)
    )
    const rightEdgeBox = await preview.boundingBox()
    expect(rightEdgeBox.x + rightEdgeBox.width).toBeLessThanOrEqual(
      contentBox.x + contentBox.width + 1
    )
  })
})

test('full window playlist action shows its popover above the player', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())

  await page.locator('.full-window-button').click()
  await expect(page.locator('.ftVideoPlayer.fullWindow')).toBeVisible()
  await page.locator('.fullscreenPlaylistAction .iconButton').click()

  const popover = page.locator('.ftVideoPlayer.fullWindow')
    .getByRole('dialog', { name: 'Add to playlist' })
    .locator('.iconDropdown')
  await expect(popover.locator('.dropdownHeader')).toBeVisible()
  await expect(popover.locator('.playlistRow').first()).toBeVisible()
  // Dismiss the popover before continuing
  await page.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)

  await page.locator('.fullscreenQuickBookmarkAction').click()
  const toastHolder = page.locator('.toast-holder')
  await expect(toastHolder.locator('.toast')).toBeVisible()
  expect(await toastHolder.evaluate(element => Number(getComputedStyle(element).zIndex))).toBeGreaterThan(1000)
})
