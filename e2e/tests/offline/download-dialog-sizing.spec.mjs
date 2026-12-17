import { test, expect, expectScrollAtRenderedEnd, goTo, waitForBottomSheet } from '../../helpers/app.mjs'

async function expectCompactOptions(prompt) {
  await expect.poll(() => prompt.evaluate(element => {
    const advanced = element.querySelector('.advancedDownloadOptions').getBoundingClientRect()
    const footer = element.querySelector('.downloadFooter').getBoundingClientRect()
    return footer.top - advanced.bottom
  })).toBeLessThanOrEqual(32)
  const scroller = prompt.locator('.downloadOptions')
  await expect.poll(() => scroller.evaluate(element => {
    const scrollbar = element.querySelector('.os-scrollbar-vertical')
    return element.scrollTop === 0 && element.scrollHeight <= element.clientHeight + 1 &&
      scrollbar !== null && (!scrollbar.classList.contains('os-scrollbar-visible') ||
        scrollbar.classList.contains('os-scrollbar-unusable'))
  })).toBe(true)
}

async function scrollToBottom(scroller) {
  await expect.poll(() => scroller.evaluate(element => {
    element.scrollTop = element.scrollHeight
    return element.scrollTop
  })).toBeGreaterThan(0)
  await expectScrollAtRenderedEnd(scroller)
  await expectScrollbarMatchesOverflow(scroller)
}

async function expectScrollbarMatchesOverflow(scroller) {
  await expect.poll(() => scroller.evaluate(element => {
    const scrollbar = element.querySelector('.os-scrollbar-vertical')
    const hasOverflow = element.scrollHeight > element.clientHeight + 1
    const usableScrollbar = scrollbar !== null && scrollbar.classList.contains('os-scrollbar-visible') &&
      !scrollbar.classList.contains('os-scrollbar-unusable')
    return hasOverflow === usableScrollbar
  })).toBe(true)
}

async function expectFixedSections(prompt) {
  for (const selector of ['.downloadHeader', '.fixedTemplateSection', '.downloadFooter', '.chooseFolderButton']) {
    await expect(prompt.locator(selector)).toBeInViewport()
  }
  for (const button of await prompt.locator('.downloadFooter .btn').all()) {
    await expect(button).toBeInViewport({ ratio: 1 })
  }
  await expect.poll(() => prompt.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
  await expect.poll(() => prompt.evaluate(element => element.scrollTop)).toBe(0)
  await expect.poll(() => prompt.evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0)
  await expect.poll(() => prompt.evaluate(element => element.getBoundingClientRect().bottom - innerHeight)).toBeLessThanOrEqual(1)
  await expect.poll(() => prompt.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
}

test.describe('download dialog sizing', { tag: '@scale' }, () => {
  test.use({
    seed: {
      settings: { baseTheme: 'openTubeXDark' },
      playlists: [{
        _id: 'download-sizing',
        playlistName: 'Download sizing playlist',
        description: '',
        protected: false,
        createdAt: 1700000000000,
        lastUpdatedAt: 1700000000000,
        videos: [{ videoId: 'jNQXAC9IVRw', title: 'Video', author: 'Channel', lengthSeconds: 120 }]
      }]
    }
  })

  test('fits collapsed options and adjusts after expansion, collapse, and resize', async ({ page, attachScreenshot }) => {
    await goTo(page, 'userplaylists')
    await page.getByRole('link', { name: 'Download sizing playlist', exact: true }).click()
    await page.setViewportSize({ width: 461, height: 1026 })
    await page.getByTitle('Download Playlist').click()
    await waitForBottomSheet(page)
    await page.getByRole('menuitem', { name: 'Customize…', exact: true }).click()
    const prompt = page.locator('.downloadPromptCard')
    const advanced = prompt.locator('.advancedDownloadOptions')
    const scroller = prompt.locator('.downloadOptions')
    await expect(advanced).not.toHaveAttribute('open')
    await expectCompactOptions(prompt)
    await expectFixedSections(prompt)
    const compactHeight = await prompt.evaluate(element => element.getBoundingClientRect().height)

    await advanced.locator('summary').click()
    await expect(advanced).toHaveAttribute('open')
    await expect.poll(() => prompt.evaluate(element => element.getBoundingClientRect().height))
      .toBeGreaterThan(compactHeight + 32)
    await scrollToBottom(scroller)
    await expectFixedSections(prompt)
    await advanced.evaluate(element => { element.open = false })
    await expectCompactOptions(prompt)
    await expectFixedSections(prompt)
    await attachScreenshot('compact mobile download dialog')

    // A short viewport needs scrolling even with Advanced collapsed.
    await page.setViewportSize({ width: 375, height: 580 })
    await scrollToBottom(scroller)
    await expectFixedSections(prompt)
    await page.setViewportSize({ width: 461, height: 1200 })
    await expectCompactOptions(prompt)
    await expectFixedSections(prompt)

    // Widening into the two-column layout reduces the expanded scroll range.
    await page.setViewportSize({ width: 375, height: 812 })
    await advanced.locator('summary').click()
    await scrollToBottom(scroller)
    await page.setViewportSize({ width: 900, height: 1200 })
    await expectScrollAtRenderedEnd(scroller)
    await expectScrollbarMatchesOverflow(scroller)
    await expectFixedSections(prompt)

    for (const viewport of [{ width: 812, height: 375 }, { width: 600, height: 320 }]) {
      await page.setViewportSize(viewport)
      await advanced.evaluate(element => { element.open = true })
      await scrollToBottom(scroller)
      await expectFixedSections(prompt)
      await expect.poll(() => scroller.evaluate(element => element.clientHeight)).toBeGreaterThanOrEqual(48)
      await attachScreenshot(`landscape mobile download dialog at ${viewport.width}px`)
      await advanced.evaluate(element => { element.open = false })
      await expectScrollAtRenderedEnd(scroller)
      await expectScrollbarMatchesOverflow(scroller)
      await expectFixedSections(prompt)
    }
  })

  test.describe('video selection', () => {
    test.use({
      seed: {
        settings: { baseTheme: 'openTubeXDark' },
        playlists: [{
          _id: 'download-selection-sizing',
          playlistName: 'Download selection playlist',
          description: '',
          protected: false,
          createdAt: 1700000000000,
          lastUpdatedAt: 1700000000000,
          videos: Array.from({ length: 30 }, (_, index) => ({
            videoId: `video-${String(index).padStart(5, '0')}`,
            title: `A long video title that wraps onto a second line in narrow dialogs ${index + 1}`,
            author: 'Channel',
            lengthSeconds: 120
          }))
        }]
      }
    })

    test('clamps the video list when wrapped titles unwrap', async ({ page }) => {
      await goTo(page, 'userplaylists')
      await page.getByRole('link', { name: 'Download selection playlist', exact: true }).click()
      await page.setViewportSize({ width: 375, height: 812 })
      await page.getByTitle('Download Playlist').click()
      await waitForBottomSheet(page)
      await page.getByRole('menuitem', { name: 'Customize…', exact: true }).click()
      const selection = page.locator('.downloadPromptCard .videoSelection')
      await selection.locator('summary').click()
      const list = selection.locator('.videoSelectionScroller')
      await scrollToBottom(list)

      // Widening unwraps the titles, which shortens the list
      const wrappedHeight = await list.evaluate(element => element.scrollHeight)
      await page.setViewportSize({ width: 1100, height: 812 })
      await expect.poll(() => list.evaluate(element => element.scrollHeight)).toBeLessThan(wrappedHeight)
      await expectScrollAtRenderedEnd(list)
      await expectScrollbarMatchesOverflow(list)
    })
  })
})
