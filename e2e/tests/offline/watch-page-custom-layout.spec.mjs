import { expect, expectScrollAtRenderedEnd, readSettings, sel, setWindowSize, test } from '../../helpers/app.mjs'
import { activeTab, openMockedVideo } from '../../helpers/player.mjs'
import { clickVideoAction, mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

const REST = ['sponsorBlock', 'transcript', 'liveChat', 'queue', 'playlist']
const COMMENTS_LEFT = { start: ['chapters', 'comments'], below: ['description', 'summary'], end: [...REST, 'recommendations'] }
const COMMENTS_RIGHT = { start: ['recommendations'], below: ['description', 'summary'], end: ['chapters', 'comments', ...REST] }

/** Where the parts of the page are, from the areas they render in */
function columnsOf(page) {
  return page.locator(`${activeTab} .videoLayout`).evaluate(layout => {
    const box = selector => layout.querySelector(selector)?.getBoundingClientRect()
    const player = box('.ftVideoPlayer')
    return Object.fromEntries(Object.entries({
      comments: '.commentThread',
      chapters: '.watchVideoChaptersPanel',
      recommendations: '.watchVideoRecommendations',
      description: '.videoDescription',
    }).filter(([, selector]) => box(selector)).map(([name, selector]) => {
      const { left, right, top } = box(selector)
      if (right <= player.left) return [name, 'left']
      if (left >= player.right) return [name, 'right']
      return [name, top >= player.bottom ? 'below' : 'covering the player']
    }))
  })
}

test.describe('customized watch page layout', () => {
  test.use({ seed: { settings: { ...WATCH_PAGE_SEED, watchPageLayout: COMMENTS_LEFT } } })

  test('puts panels on both sides of the video and keeps them when they move', { tag: '@scale' }, async ({ app, page, uiScale }) => {
    test.setTimeout(120_000)
    const resize = (width, height) => setWindowSize(app, page, { width, height }, uiScale)
    await mockPlayableWatchPage(app, page)
    let commentPages = 0
    page.on('request', request => {
      if (/\/youtubei\/v1\/next/.test(request.url()) && request.postDataJSON()?.continuation) commentPages++
    })
    await resize(1700, 900)
    await openMockedVideo(page)
    await page.locator(`${activeTab} .ftVideoPlayer video`).evaluate(video => video.pause())
    const view = await watchViewHandle(page)
    await view.evaluate(view => {
      view.videoChapters = [0, 10, 20].map(startSeconds => ({ title: `Chapter ${startSeconds}`, timestamp: `0:${startSeconds}`, startSeconds }))
      view.showSidebarChapters = true
    })
    await expect(page.locator(`${activeTab} .commentThread`).first()).toBeVisible()
    await expect.poll(() => columnsOf(page)).toEqual({ comments: 'left', chapters: 'left', recommendations: 'right', description: 'below' })

    // The comments beside the video scroll in their own panel and load more there.
    const comments = page.locator(`${activeTab} .sideCommentCard .commentsContentWrapper`)
    const pageScroll = await page.evaluate(() => scrollY)
    expect(commentPages).toBe(1)
    await comments.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => commentPages).toBe(2)
    expect(await page.evaluate(() => scrollY)).toBe(pageScroll)

    // Moving panels moves their elements, with what they loaded and how far they were scrolled.
    await comments.evaluate(element => { element.scrollTop = 300 })
    await page.evaluate(selector => {
      for (const panel of ['.commentThread', '.watchVideoRecommendations', '.watchVideoChaptersPanel']) {
        document.querySelector(`${selector} ${panel}`).dataset.kept = ''
      }
    }, activeTab)
    const kept = page.locator(`${activeTab} [data-kept]`)
    const setLayout = layout => page.evaluate(layout => window.$store.dispatch('updateWatchPageLayout', layout), layout)
    await setLayout(COMMENTS_RIGHT)
    await expect.poll(() => columnsOf(page)).toEqual({ comments: 'right', chapters: 'right', recommendations: 'left', description: 'below' })
    await expect(kept).toHaveCount(3)
    await expect.poll(() => comments.evaluate(element => Math.round(element.scrollTop))).toBe(300)

    // A hidden page keeps them too, as it only takes a changed layout once it shows.
    await page.locator(sel.newTabButton).click()
    await expect(comments).toHaveCount(0)
    await setLayout(COMMENTS_LEFT)
    await page.locator(sel.tabs).first().click()
    await expect.poll(() => columnsOf(page)).toMatchObject({ comments: 'left', recommendations: 'right' })
    await expect.poll(() => comments.evaluate(element => Math.round(element.scrollTop))).toBe(300)
    await setLayout(COMMENTS_RIGHT)

    // Windows with room for one column put both sides into it instead of using theater mode.
    await resize(1250, 900)
    await expect.poll(() => columnsOf(page)).toEqual({ comments: 'right', chapters: 'right', recommendations: 'right', description: 'below' })
    // The panel's scroll range follows its content at the new width.
    await comments.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expectScrollAtRenderedEnd(comments)

    // Smaller ones use the default layout, in which the comments scroll with the page.
    await resize(1000, 900)
    await expect.poll(() => columnsOf(page)).toEqual({ comments: 'below', chapters: 'below', recommendations: 'below', description: 'below' })
    await expect(page.locator(`${activeTab} .commentsArea .commentThread`).first()).toBeAttached()
    await expect(page.locator(`${activeTab} .startSidebarArea`)).toHaveCount(0)
    await expect(kept).toHaveCount(3)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    await resize(1700, 900)
    await expect.poll(() => columnsOf(page)).toEqual({ comments: 'right', chapters: 'right', recommendations: 'left', description: 'below' })
    await expect(kept).toHaveCount(3)

    // A column whose last panel closes gives its space to the video.
    await setLayout({ start: ['chapters'], below: ['description', 'summary', 'comments'], end: [...REST, 'recommendations'] })
    const player = page.locator(`${activeTab} .videoArea`)
    await expect.poll(() => columnsOf(page)).toMatchObject({ chapters: 'left', comments: 'below', recommendations: 'right' })
    const width = await player.evaluate(element => element.getBoundingClientRect().width)
    await page.locator(`${activeTab} .watchVideoChaptersPanel`).getByRole('button', { name: 'Close Chapters', exact: true }).click()
    await expect.poll(() => player.evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(width + 100)
    await expect(page.locator(`${activeTab} .watchVideoChaptersPanel`)).toHaveCount(0)

    // An open phone sheet becomes the panel beside the video once there is room for it.
    await resize(590, 900)
    await expect.poll(() => view.evaluate(view => view.phonePanelsEnabled)).toBe(true)
    await view.evaluate(view => view.openPhonePanel('chapters'))
    const sheet = page.locator('.dockedSheet[open]')
    await expect(sheet.locator('.watchVideoChaptersPanel')).toBeVisible()
    await resize(1700, 900)
    await expect.poll(() => columnsOf(page)).toMatchObject({ chapters: 'left' })
    await expect(sheet).toHaveCount(0)
  })
})

test('edits the watch page layout from the More menu of the video', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await setWindowSize(app, page, { width: 1700, height: 1000 })
  await openMockedVideo(page)
  const customizer = page.locator('.interfaceCustomizer')
  const openEditor = async () => {
    await clickVideoAction(page, 'Customize watch page')
    await expect(customizer).toBeVisible()
  }
  await openEditor()
  const row = id => customizer.locator(`[data-watch-page-item="${id}"]`)
  const previewed = place => customizer.locator(`.watchPagePreview .${place} [data-preview-watch-panel]`)
    .evaluateAll(panels => panels.map(panel => panel.dataset.previewWatchPanel))
  const savedLayout = () => readSettings(app.userDataDir).watchPageLayout

  // By keyboard, the arrows also cross into the next place.
  await row('comments').getByRole('button', { name: 'Move Comments down', exact: true }).press('Enter')
  await expect.poll(() => previewed('end')).toContain('comments')
  await expect(row('comments').getByRole('button', { name: 'Move Comments down', exact: true })).toBeFocused()
  await expect.poll(() => savedLayout()?.end[0]).toBe('comments')

  // Dragging works across the headings, too, here into the empty column.
  const handle = await row('comments').locator('.dragHandle').boundingBox()
  const heading = await row('place:below').boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2, heading.y + heading.height / 2, { steps: 15 })
  await page.mouse.move(handle.x + handle.width / 2, heading.y + 4, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => savedLayout()?.start).toEqual(['comments'])
  await expect.poll(() => previewed('start')).toEqual(['comments'])

  await page.locator('.settingsWindow').getByRole('button', { name: 'Close', exact: true }).click()
  await expect.poll(() => columnsOf(page)).toMatchObject({ comments: 'left', recommendations: 'right' })

  await openEditor()
  await customizer.getByRole('button', { name: 'Reset to defaults' }).click()
  await expect(customizer.getByRole('button', { name: 'Reset to defaults' })).toBeDisabled()
  await expect(page.locator(`${activeTab} .startSidebarArea`)).toHaveCount(0)
})
