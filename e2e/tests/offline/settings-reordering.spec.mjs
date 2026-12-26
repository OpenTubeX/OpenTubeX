import { IpcChannels } from '../../../src/constants.js'
import { test, expect, setWindowSize, openInterfaceCustomizer, expectOverlayScrollRange } from '../../helpers/app.mjs'

const editors = [
  { name: 'quick setting categories', tab: 'quick settings', row: '.selectedSection', attribute: 'data-section-id' },
  // The chapters button keeps its place next to the time, so it has no drag handle.
  { name: 'control bar buttons', tab: 'control bar', row: '[data-placement-section="bar"] .placementItem:not(.unordered)', attribute: 'data-control-bar-button-id' },
]

/** Return visible geometry with a useful failure instead of a null dereference. */
async function visibleBox(locator) {
  const box = await locator.boundingBox()
  expect(box, `Expected visible geometry for ${locator}`).not.toBeNull()
  return box
}

test.describe('quick-settings scroll range', { tag: '@scale' }, () => {
  test.use({
    seed: {
      settings: {
        quickSettings: ['baseTheme', 'mainColor', 'uiScale', 'thumbnailSize', 'uiRoundness', 'animationSpeed',
          'defaultQuality', 'playNextVideo', 'enableSubtitlesByDefault', 'listType', 'playlistViewType',
          'hideComments', 'currentLocale', 'region', 'rememberHistory'],
      }
    }
  })

  test('clamps after removing rows and whole categories, resetting, and resizing', async ({ app, page }) => {
    await setWindowSize(app, page, { width: 500, height: 600 })
    await openInterfaceCustomizer(page, 'quick settings')
    const scroller = page.locator('.customizerEditorScroll:visible')
    const scrollToBottom = async () => {
      await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
      await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
      await expectOverlayScrollRange(scroller, '.selectedSettings, .emptyState')
    }
    for (const id of ['rememberHistory', 'hideComments', 'hideRecommendedVideos', 'listType']) {
      await scrollToBottom()
      const setting = page.locator(`[data-setting-id="${id}"]`)
      await setting.getByRole('button', { name: /^Remove / }).click()
      await expect(setting).toHaveCount(0)
      await expectOverlayScrollRange(scroller, '.selectedSettings, .emptyState')
      if (id === 'rememberHistory') {
        await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
        await scrollToBottom()
        await page.getByRole('button', { name: /^Reset to defaults$/i }).evaluate(element => element.click())
        await expect(page.locator('[data-setting-id="animationSpeed"]')).toHaveCount(0)
        await expectOverlayScrollRange(scroller, '.selectedSettings, .emptyState')
      }
    }
    await scrollToBottom()
    await setWindowSize(app, page, { width: 1000, height: 900 })
    await expectOverlayScrollRange(scroller, '.selectedSettings, .emptyState')
    await setWindowSize(app, page, { width: 500, height: 600 })
    await scrollToBottom()
    const settings = page.locator('.selectedSetting')
    while (await settings.count() > 0) {
      await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
      await settings.last().getByRole('button', { name: /^Remove / }).click()
      await expectOverlayScrollRange(scroller, '.selectedSettings, .emptyState')
    }
    await expect(page.locator('.emptyState')).toBeVisible()
    await expectOverlayScrollRange(scroller, '.selectedSettings, .emptyState')
  })
})

for (const method of ['pointer', 'button']) {
  const editor = editors[0]
  test(`does not announce a failed ${editor.name} ${method} reorder and retries after relaunch`, async ({ app, page }) => {
    const openEditor = async () => {
      await openInterfaceCustomizer(page, editor.tab)
      return page.locator(editor.row)
    }
    let rows = await openEditor()
    const ids = () => rows.evaluateAll((elements, attribute) => elements.map(element => element.getAttribute(attribute)), editor.attribute)
    const initial = await ids()
    await app.electronApp.evaluate(({ ipcMain }, channel) => {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => { throw new Error('Reorder save failed') })
    }, IpcChannels.DB_SETTINGS)

    const moveFirstDown = async () => {
      if (method === 'button') {
        await rows.first().locator('.sectionHeader').getByRole('button', { name: / down$/ }).click()
        return
      }
      const handle = rows.first().locator('.dragHandle').first()
      await handle.scrollIntoViewIfNeeded()
      const start = await visibleBox(handle)
      const source = await visibleBox(rows.first())
      const target = await visibleBox(rows.nth(1))
      const y = start.y + start.height / 2
      await page.mouse.move(start.x + start.width / 2, y)
      await page.mouse.down()
      await page.mouse.move(start.x + start.width / 2, y + target.y + target.height - source.y - source.height, { steps: 10 })
      await page.mouse.up()
    }
    const errorLogged = page.waitForEvent('console', {
      predicate: message => message.type() === 'error' && message.text().includes('Reorder save failed')
    })
    await moveFirstDown()
    await errorLogged
    await expect.poll(ids).toEqual(initial)
    await expect(page.locator('.reorderStatus')).toHaveText('')

    // Relaunch restores the production handler without inspecting Electron internals.
    ;({ page } = await app.relaunch())
    rows = await openEditor()
    await expect.poll(ids).toEqual(initial)
    await moveFirstDown()
    await expect.poll(ids).toEqual([initial[1], initial[0], ...initial.slice(2)])
    await expect(page.locator('.reorderStatus')).not.toHaveText('')
  })
}

test.describe('in-place settings reordering', { tag: '@scale' }, () => {
  test.use({
    seed: {
      settings: {
        quickSettings: ['baseTheme', 'mainColor', 'defaultQuality', 'playNextVideo', 'hideComments'],
      }
    }
  })

  for (const editor of editors) {
    test(`slides ${editor.name} in place and persists only on drop`, async ({ app, page, uiScale }) => {
      if (uiScale === 125) await setWindowSize(app, page, { width: 500, height: 850 })
      await openInterfaceCustomizer(page, editor.tab)
      const rows = page.locator(editor.row)
      const ids = () => rows.evaluateAll((elements, attribute) => elements.map(element => element.getAttribute(attribute)), editor.attribute)
      const initial = await ids()
      const first = rows.first()
      const second = rows.nth(1)
      const handle = first.locator('.dragHandle').first()
      // Leave the editor height below the preview for both rows, but start outside the edge auto-scroll zone.
      await first.evaluate(element => {
        element.style.scrollMarginTop = '80px'
        element.scrollIntoView({ block: 'start' })
      })
      const start = await visibleBox(handle)
      const source = await visibleBox(first)
      const target = await visibleBox(second)
      const last = await visibleBox(rows.last())
      const x = start.x + start.width / 2
      const y = start.y + start.height / 2
      const distance = target.y + target.height / 2 - source.y - source.height / 2 + 8
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y + distance, { steps: 12 })
      await expect(first).toHaveClass(/reorderDragged/)
      await expect.poll(() => second.evaluate(element => Number.parseFloat(getComputedStyle(element).translate.split(' ')[1]))).toBeLessThan(-10)
      await expect.poll(ids).toEqual(initial)
      const dragged = await visibleBox(first)
      // The row follows the pointer until it reaches the end of the list.
      expect(dragged.y - source.y).toBeCloseTo(Math.min(distance, last.y + last.height - source.y - source.height), 0)
      await page.mouse.up()
      const reordered = [initial[1], initial[0], ...initial.slice(2)]
      await expect.poll(ids).toEqual(reordered)
      await expect(rows.locator('[style*="translate"]')).toHaveCount(0)
      await expect.poll(() => rows.evaluateAll(elements => elements.every(element => getComputedStyle(element).translate === 'none'))).toBe(true)
      await page.reload()
      await openInterfaceCustomizer(page, editor.tab)
      await expect.poll(ids).toEqual(reordered)
    })
  }

  test('confines individual quick settings to their category and cancels with Escape', async ({ page }) => {
    await openInterfaceCustomizer(page, 'quick settings')
    const rows = page.locator('.selectedSetting')
    const ids = () => rows.evaluateAll(elements => elements.map(element => element.dataset.settingId))
    const original = await ids()
    const handle = page.locator('[data-setting-id="baseTheme"] .dragHandle')
    const start = await visibleBox(handle)
    const target = await visibleBox(page.locator('[data-section-id="playback"]'))
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(start.x + start.width / 2, target.y + target.height / 2, { steps: 10 })
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect.poll(ids).toEqual(original)
    await expect(page.locator('.selectedSection')).toHaveCount(3)
    await handle.dragTo(page.locator('[data-section-id="playback"] .sectionHeader'))
    await expect.poll(ids).toEqual(['mainColor', 'baseTheme', ...original.slice(2)])
    await expect(page.locator('.selectedSection h3')).toHaveText(['Appearance', 'Playback', 'Content'])
  })
})

for (const cancellation of ['pointercancel', 'blur']) {
  test(`cancels a navigation drag on ${cancellation}`, async ({ page }) => {
    await openInterfaceCustomizer(page, 'navigation')
    const rows = page.locator('.selectedAction')
    const ids = () => rows.evaluateAll(elements => elements.map(element => element.dataset.navigationItemId))
    const original = await ids()
    const handle = rows.first().locator('.dragHandle')
    // The list stops the event on its way to the handle.
    await handle.evaluate(element => window.addEventListener('pointerdown', event => {
      element.dataset.testPointerId = event.pointerId
    }, { once: true, capture: true }))
    const source = await visibleBox(handle)
    const target = await visibleBox(rows.nth(1))
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
    await page.mouse.down()
    await page.mouse.move(source.x + source.width / 2, target.y + target.height / 2 + 8, { steps: 8 })
    await expect(rows.first()).toHaveClass(/reorderDragged/)
    if (cancellation === 'blur') {
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    } else {
      await handle.evaluate(element => {
        const pointerId = Number(element.dataset.testPointerId)
        element.dispatchEvent(new PointerEvent('pointercancel', { pointerId, bubbles: true }))
      })
    }
    await expect(page.locator('.selectedAction.reorderDragged')).toHaveCount(0)
    await page.mouse.up()
    expect(await ids()).toEqual(original)
    await expect.poll(() => rows.evaluateAll(elements => elements.every(element => getComputedStyle(element).translate === 'none'))).toBe(true)
  })
}

test('cancels a navigation drop when another row disappears while it settles', async ({ page }) => {
  await openInterfaceCustomizer(page, 'navigation')
  const rows = page.locator('.selectedAction')
  const ids = () => rows.evaluateAll(elements => elements.map(element => element.dataset.navigationItemId))
  const original = await ids()
  const removed = rows.nth(1)
  await page.addStyleTag({ content: '.selectedAction { transition-duration: 2s !important }' })
  const source = await visibleBox(rows.first().locator('.dragHandle'))
  const target = await visibleBox(rows.nth(2))
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(source.x + source.width / 2, target.y + target.height / 2 + 8, { steps: 8 })
  await page.mouse.up()
  await expect(rows.first()).toHaveClass(/reorderDropping/)
  await removed.getByRole('button', { name: /^Remove/ }).evaluate(button => button.click())
  await expect(page.locator('.selectedAction.reorderDragged')).toHaveCount(0)
  expect(await ids()).toEqual([original[0], ...original.slice(2)])
})

test.describe('unequal category heights', () => {
  test.use({ seed: { settings: { quickSettings: ['baseTheme', 'mainColor', 'uiScale', 'defaultQuality'] } } })

  test('moves a tall category past a shorter last category without increasing the scroll range', async ({ page }) => {
    await openInterfaceCustomizer(page, 'quick settings')
    const first = page.locator('.selectedSection').first()
    const last = page.locator('.selectedSection').last()
    const original = await page.locator('.selectedSection').evaluateAll(elements => elements.map(element => element.dataset.sectionId))
    const source = await visibleBox(first.locator('.dragHandle').first())
    const listBounds = await visibleBox(page.locator('.selectedSettings'))
    const firstBounds = await visibleBox(first)
    const lastBounds = await visibleBox(last)
    expect(firstBounds.height).toBeGreaterThan(lastBounds.height)
    const x = source.x + source.width / 2
    const y = source.y + source.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + lastBounds.y + lastBounds.height - firstBounds.y - firstBounds.height, { steps: 15 })
    const draggingBounds = await visibleBox(first)
    expect(draggingBounds.y + draggingBounds.height).toBeLessThanOrEqual(listBounds.y + listBounds.height + 1)
    await page.mouse.up()
    await expect.poll(() => page.locator('.selectedSection').evaluateAll(elements => elements.map(element => element.dataset.sectionId)))
      .toEqual([...original.slice(1), original[0]])
  })
})

test.describe('reorder edge scrolling', () => {
  test.use({ seed: { settings: { uiScale: 125 } } })

  test('scrolls while holding a row near the edge without extending the content range', async ({ app, page }) => {
    await setWindowSize(app, page, { width: 800, height: 600 })
    await openInterfaceCustomizer(page, 'navigation')
    const rows = page.locator('.selectedAction')
    const original = await rows.evaluateAll(elements => elements.map(element => element.dataset.navigationItemId))
    const scroller = page.locator('.customizerEditorScroll')
    await scroller.evaluate(element => { element.scrollTop = 0 })
    const scrollHeight = await scroller.evaluate(element => element.scrollHeight)
    const bounds = await visibleBox(scroller)
    const handle = await visibleBox(rows.first().locator('.dragHandle'))
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(handle.x + handle.width / 2, bounds.y + bounds.height - 8, { steps: 10 })
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(60)
    expect(await scroller.evaluate(element => element.scrollHeight)).toBe(scrollHeight)
    await page.mouse.up()
    await expect.poll(() => rows.evaluateAll(elements => elements.map(element => element.dataset.navigationItemId))).not.toEqual(original)
    await expect(page.locator('.selectedAction.reorderDragged')).toHaveCount(0)
    expect(await scroller.evaluate(element => element.scrollHeight)).toBe(scrollHeight)
  })
})
