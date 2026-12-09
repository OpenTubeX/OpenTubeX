import { test, expect, setWindowSize } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'

async function resizeViewport(app, page, width, uiScale) {
  await app.electronApp.evaluate(({ BrowserWindow }, { width, uiScale }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(Math.round(width * uiScale / 100), Math.round(900 * uiScale / 100))
  }, { width, uiScale })
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
}

test.describe('comment header spacing', { tag: '@scale' }, () => {
  test.use({ seed: { settings: { videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true } } })

  test('keeps phone header actions on one row, hiding the icon before moving extras into More', async ({ app, page, uiScale }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(0, 0))
    await resizeViewport(app, page, 300, uiScale)
    await (await watchViewHandle(page)).evaluate(view => view.openPhonePanel('comments'))
    const sheet = page.locator('.mobileSheet[open]')
    const header = sheet.locator('.mobileSheetHeader')
    await expect(sheet.locator('.comment').first()).toBeVisible()

    const expectOneRow = () => expect.poll(() => header.evaluate(header => {
      const bounds = header.getBoundingClientRect()
      const title = header.querySelector('.commentHeaderTitle')
      const minimumSize = parseFloat(getComputedStyle(header).getPropertyValue('--phone-touch-target'))
      const buttons = [...header.querySelectorAll('button')]
        .filter(button => button.checkVisibility())
        .map(button => button.getBoundingClientRect())
      const titleBounds = title.getBoundingClientRect()
      const center = titleBounds.top + titleBounds.height / 2
      return {
        titleFits: title.scrollWidth - title.clientWidth <= 1,
        buttonsFit: buttons.every(button => button.width >= minimumSize - 1 && button.height >= minimumSize - 1 &&
          button.left >= bounds.left && button.right <= bounds.right &&
          Math.abs(button.top + button.height / 2 - center) <= 1)
      }
    })).toEqual({ titleFits: true, buttonsFit: true })

    const icon = header.locator('h3 > :first-child')
    await expectOneRow()
    await expect(icon).toBeHidden()
    await expect(header.getByRole('button', { name: 'Reload Comments' })).toBeHidden()
    await header.getByRole('button', { name: 'More', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: 'Reload Comments' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menuitem', { name: 'Reload Comments' })).toHaveCount(0)

    // Hiding the icon alone makes room for every action.
    await resizeViewport(app, page, 340, uiScale)
    await expect(header.getByRole('button', { name: 'Reload Comments' })).toBeVisible()
    await expect(header.getByRole('button', { name: 'More', exact: true })).toBeHidden()
    await expect(icon).toBeHidden()
    await expectOneRow()

    await resizeViewport(app, page, 440, uiScale)
    await expect(icon).toBeVisible()
    await expect(header.getByRole('button', { name: 'Reload Comments' })).toBeVisible()
    await expect(header.getByRole('button', { name: 'More', exact: true })).toBeHidden()
    await expectOneRow()

    await header.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(sheet).toHaveCount(0)
  })

  test('aligns the toolbar and bounds search without overflowing narrow cards', async ({ app, page, uiScale }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    await expect(page.locator('.commentsTitle')).toBeVisible()
    await page.getByRole('button', { name: 'Filter loaded comments' }).click()
    await page.getByRole('checkbox', { name: 'Search loaded comments' }).click()

    const search = page.getByRole('searchbox', { name: 'Search loaded comments' })
    await expect(search).toBeFocused()

    for (const { width, cardWidth } of [
      { width: 1600, cardWidth: '' },
      { width: 640, cardWidth: '' },
      { width: 640, cardWidth: '320px' }
    ]) {
      await resizeViewport(app, page, width, uiScale)
      await page.locator('.commentHeader').evaluate((header, cardWidth) => {
        header.parentElement.style.maxInlineSize = cardWidth
      }, cardWidth)

      await expect.poll(() => page.locator('.commentHeader').evaluate(header => {
        const title = header.querySelector('.commentsTitle').getBoundingClientRect()
        const actions = header.querySelector('.commentHeaderActions').getBoundingClientRect()
        const buttons = [...header.querySelectorAll('.commentHeaderActions button')]
        const actionsCenter = (actions.top + actions.bottom) / 2
        return {
          actionsAligned: buttons.every(button => {
            const bounds = button.getBoundingClientRect()
            return Math.abs((bounds.top + bounds.bottom) / 2 - actionsCenter) <= 1
          }),
          titleAlignedOrAbove: actions.top >= title.bottom || Math.abs((title.top + title.bottom) / 2 - actionsCenter) <= 1,
          noOverflow: header.scrollWidth <= header.clientWidth + 1
        }
      })).toEqual({ actionsAligned: true, titleAlignedOrAbove: true, noOverflow: true })

      await expect.poll(() => search.evaluate(input => {
        const bounds = input.closest('.commentSearchRow').getBoundingClientRect()
        const card = input.closest('.card')
        const cardStyle = getComputedStyle(card)
        const contentWidth = card.clientWidth - parseFloat(cardStyle.paddingInlineStart) - parseFloat(cardStyle.paddingInlineEnd)
        const close = input.closest('.commentSearchRow').querySelector('.commentSearchClose').getBoundingClientRect()
        return Math.max(Math.abs(bounds.width - Math.min(480, contentWidth)), close.right - bounds.right)
      })).toBeLessThanOrEqual(1)
    }

    await search.fill('honored')
    await expect(page.locator('.commentFilterCount')).toBeVisible()
    await page.locator('.commentTools').getByRole('button', { name: 'Close search', exact: true }).click()
    await expect(search).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Filter loaded comments' })).toBeFocused()
  })
})

/** Reads the fullscreen comment dock header, which must stay one row. */
function readCommentDockHeader(comments) {
  return comments.locator('.fullscreenCommentHeader').evaluate(element => {
    const header = element.getBoundingClientRect()
    const center = header.top + header.height / 2
    const title = element.querySelector('.commentHeaderTitle')
    const parts = [element.querySelector('h3'), ...element.querySelectorAll('.fullscreenCommentActions button')]
    return {
      oneRow: Math.round(header.height) === 52 && parts.filter(part => part.checkVisibility()).every(part => {
        const bounds = part.getBoundingClientRect()
        return bounds.left >= header.left - 1 && bounds.right <= header.right + 1 &&
          Math.abs(bounds.top + bounds.height / 2 - center) <= 1
      }),
      titleTruncated: title.scrollWidth - title.clientWidth > 1,
      icon: element.querySelector('h3 > :first-child').checkVisibility(),
      actions: [...element.querySelectorAll('.fullscreenCommentActions button')]
        .filter(button => button.checkVisibility())
        .map(button => button.getAttribute('aria-label')),
    }
  })
}

test.describe('fullscreen comment header', () => {
  test.use({ seed: { settings: { videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true } } })

  test('hides the icon, then moves Sort and Reload into More, to stay one row', { tag: '@scale' }, async ({ app, page, uiScale }) => {
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    await video.evaluate(element => element.pause())
    await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(0, 0))
    await setWindowSize(app, page, { width: Math.round(1000 * uiScale / 100), height: 480 })
    const player = page.locator('.ftVideoPlayer')
    await page.locator('body').press('s')
    await expect(player).toHaveClass(/fullWindow/)
    await player.hover({ position: { x: 20, y: 20 } })
    await player.locator('.fullscreenActions').getByRole('button', { name: 'Comments', exact: true }).click()
    const comments = player.locator('.fullscreenCommentsOverlay.open')
    const loadComments = comments.locator('.getCommentsTitle')
    if (await loadComments.count() > 0) await loadComments.click()
    await expect(comments.locator('.commentThread').first()).toBeVisible()
    const allActions = ['Filter loaded comments', 'Sort by', 'Reload Comments', 'Hide Comments']
    await expect.poll(() => readCommentDockHeader(comments)).toEqual({
      oneRow: true, titleTruncated: false, icon: true, actions: allActions
    })

    await setWindowSize(app, page, { width: Math.round(900 * uiScale / 100), height: 470 })
    await expect.poll(() => readCommentDockHeader(comments)).toEqual({
      oneRow: true, titleTruncated: false, icon: false, actions: allActions
    })

    await setWindowSize(app, page, { width: Math.round(800 * uiScale / 100), height: 460 })
    await expect.poll(() => readCommentDockHeader(comments)).toEqual({
      oneRow: true, titleTruncated: false, icon: false, actions: ['Filter loaded comments', 'More', 'Hide Comments']
    })
    // Windows this short use the phone layout, which opens a bottom sheet.
    await comments.getByRole('button', { name: 'More', exact: true }).click()
    const menu = page.getByRole('menu', { name: 'More', exact: true })
    await expect(menu.getByRole('menuitem', { name: 'Reload Comments', exact: true })).toBeEnabled()
    await expect(menu.getByRole('menuitem', { name: 'Hide Comments', exact: true })).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Sort by', exact: true }).click()
    const sort = page.getByRole('menu', { name: 'Sort by', exact: true })
    await expect(sort.getByRole('menuitemradio')).not.toHaveCount(0)
    // Escape goes back to the More list first, then closes the sheet.
    await page.keyboard.press('Escape')
    await expect(menu.getByRole('menuitem', { name: 'Reload Comments', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()

    // Taller windows open a menu, whose Escape must not also leave full window.
    await setWindowSize(app, page, { width: Math.round(790 * uiScale / 100), height: Math.round(700 * uiScale / 100) })
    await comments.getByRole('button', { name: 'More', exact: true }).click()
    const contextMenu = page.getByRole('menu', { name: 'Context menu', exact: true })
    await contextMenu.getByRole('menuitem', { name: 'Sort by', exact: true }).hover()
    await expect(contextMenu.getByRole('menuitemradio', { name: 'Top comments', exact: true })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(contextMenu).toBeHidden()
    await expect(player).toHaveClass(/fullWindow/)

    // The dock clips its content, so the filter menu must not hang past its start.
    await comments.getByRole('button', { name: 'Filter loaded comments', exact: true }).click()
    const filterMenu = comments.getByRole('dialog', { name: 'Comment filters', exact: true })
    await expect(filterMenu).toBeVisible()
    await expect.poll(() => filterMenu.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      const dock = element.closest('.fullscreenCommentsOverlay').getBoundingClientRect()
      return bounds.left >= dock.left && bounds.right <= dock.right
    })).toBe(true)
    await page.keyboard.press('Escape')
    await expect(filterMenu).toHaveCount(0)

    // The narrowest dock truncates the title but keeps one row.
    await setWindowSize(app, page, { width: 640, height: 450 })
    await expect.poll(() => readCommentDockHeader(comments)).toMatchObject({ oneRow: true, icon: false })
  })
})
