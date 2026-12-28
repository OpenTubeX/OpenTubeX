import { test, expect, expectScrollAtRenderedEnd, setWindowSize } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { clickVideoAction, mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'

test.use({ seed: { settings: { videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true } } })

test('transcript languages stay compact and scroll', { tag: '@scale' }, async ({ app, page }) => {
  await mockPlayableWatchPage(app, page, { captionTranslations: true })
  await openMockedVideo(page)
  const watch = await watchViewHandle(page)
  await watch.evaluate(vm => {
    vm.captions = Array.from({ length: 30 }, (_, index) => ({
      url: 'https://www.youtube.com/api/timedtext?v=jNQXAC9IVRw&lang=en&fmt=vtt',
      label: `Language ${index + 1}`,
      language: 'en'
    }))
    vm.showTranscript = true
  })
  const languageButton = page.getByRole('button', { name: 'Transcript language', exact: true })
  await languageButton.click()
  const menu = page.locator('.transcriptLanguageMenu')
  await expect(menu.getByRole('button')).toHaveCount(30)
  // Fractional UI scales snap the capped height to device pixels.
  await expect.poll(() => menu.evaluate(element => element.getBoundingClientRect().height)).toBeLessThanOrEqual(334.5)
  await expect.poll(() => menu.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0)
  await expect(menu.locator('.os-scrollbar-vertical')).toHaveCount(1)

  const scrollToEnd = async () => {
    await menu.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expectScrollAtRenderedEnd(menu)
    await expect(menu.locator('.os-scrollbar-vertical')).not.toHaveClass(/os-scrollbar-unusable/)
  }
  await scrollToEnd()
  await menu.getByRole('button', { name: 'Language 30', exact: true }).click()
  await expect(menu).toHaveCount(0)
  await languageButton.click()
  await expect(menu.getByRole('button', { name: 'Language 30', exact: true })).toHaveClass(/selected/)

  for (const size of [{ width: 1400, height: 550 }, { width: 1600, height: 1000 }, { width: 480, height: 800 }]) {
    await scrollToEnd()
    await setWindowSize(app, page, size)
    // The menu closes when the transcript moves between the sidebar and the phone
    // sheet, which starts closed.
    if (!await menu.count()) {
      if (!await languageButton.isVisible()) await clickVideoAction(page, 'Show transcript')
      await languageButton.click()
    }
    await expect.poll(() => menu.evaluate(element =>
      element.clientHeight <= Math.min(320, window.innerHeight / 2) + 12
    )).toBe(true)
    await expect.poll(() => menu.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      const contentEnd = element.querySelector('.transcriptLanguages').getBoundingClientRect().bottom +
        Number.parseFloat(style.paddingBottom)
      return element.scrollTop <= element.scrollHeight - element.clientHeight + 1 &&
        contentEnd >= bounds.bottom - Number.parseFloat(style.borderBottomWidth) - 2
    })).toBe(true)
    await menu.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expectScrollAtRenderedEnd(menu)
    await expect(menu.locator('.os-scrollbar-vertical')).not.toHaveClass(/os-scrollbar-unusable/)
  }

  await scrollToEnd()
  await watch.evaluate(vm => { vm.captions.splice(15) })
  await expect(menu.getByRole('button')).toHaveCount(15)
  await expectScrollAtRenderedEnd(menu)
  await expect(menu.locator('.os-scrollbar-vertical')).not.toHaveClass(/os-scrollbar-unusable/)

  await scrollToEnd()
  await watch.evaluate(vm => { vm.captions = vm.captions.slice(0, 2) })
  await expect(menu.getByRole('button')).toHaveCount(2)
  await expect.poll(() => menu.evaluate(element => element.scrollTop)).toBe(0)
  await expect.poll(() => menu.evaluate(element => element.scrollHeight - element.clientHeight)).toBe(0)
  await expect(menu.locator('.os-scrollbar-vertical')).toHaveClass(/os-scrollbar-unusable/)
  await expect(menu.getByRole('button').last()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await watch.dispose()
})

test('copying and saving wait for the transcript of another language', async ({ app, page }) => {
  const { promise: germanReady, resolve: releaseGerman } = Promise.withResolvers()
  await mockPlayableWatchPage(app, page)
  await page.route('https://example.test/*.vtt', async route => {
    if (route.request().url().includes('/de.vtt')) await germanReady
    await route.fulfill({ contentType: 'text/vtt', body: 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nTranscript line\n' })
  })
  await openMockedVideo(page)
  const watch = await watchViewHandle(page)
  await watch.evaluate(vm => {
    vm.captions = [['English', 'en'], ['German', 'de']].map(([label, language]) => ({ url: `https://example.test/${language}.vtt`, label, language }))
    vm.showTranscript = true
  })
  const card = page.locator('.sidebarArea .transcriptCard')
  const copy = card.locator('.transcriptActions').getByRole('button', { name: 'Copy' })
  const save = card.locator('.transcriptActions').getByRole('button', { name: 'Save' })
  await expect(copy).toHaveAttribute('aria-disabled', 'false')
  await card.getByRole('button', { name: 'Transcript language' }).click()
  await card.getByRole('button', { name: 'German' }).click()
  await expect(copy).toHaveAttribute('aria-disabled', 'true')
  await expect(save).toHaveAttribute('aria-disabled', 'true')
  releaseGerman()
  await expect(copy).toHaveAttribute('aria-disabled', 'false')
  await expect(save).toHaveAttribute('aria-disabled', 'false')
})

/**
 * Reads the fullscreen transcript header, which must stay one row with every
 * shown part inside it. The icon hides first, then Copy and Save move into
 * More, then the language does.
 */
function readTranscriptDockHeader(dock) {
  return dock.locator('.transcriptHeader').evaluate(element => {
    const header = element.getBoundingClientRect()
    const center = header.top + header.height / 2
    const label = element.querySelector('.transcriptTitleLabel')
    const text = document.createRange()
    text.selectNodeContents(label)
    const shown = selector => element.querySelector(selector).checkVisibility()
    const parts = [...element.querySelectorAll('.transcriptTitle, .transcriptHeaderActions button')]
    return {
      oneRow: header.height < 60 && parts.filter(part => part.checkVisibility()).every(part => {
        const bounds = part.getBoundingClientRect()
        return bounds.left >= header.left - 1 && bounds.right <= header.right + 1 &&
          Math.abs(bounds.top + bounds.height / 2 - center) <= 1
      }),
      titleTruncated: text.getBoundingClientRect().width - label.getBoundingClientRect().width >= 0.001,
      icon: shown('.transcriptTitleIcon'),
      tools: shown('.transcriptActions'),
      language: shown('.transcriptLanguageAction'),
      more: shown('.transcriptMoreAction'),
    }
  })
}

test('fullscreen transcript header stays one row with its menus inside the dock', { tag: '@scale' }, async ({ app, page, uiScale }) => {
  await mockPlayableWatchPage(app, page, { captionTranslations: true })
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  const watch = await watchViewHandle(page)
  await watch.evaluate(vm => {
    vm.captions = ['English', 'German (translated from "English (auto-generated)")'].map(label => ({
      url: 'https://www.youtube.com/api/timedtext?v=jNQXAC9IVRw&lang=en&fmt=vtt',
      label,
      language: 'en'
    }))
    vm.showTranscript = true
  })
  await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(0, 0))
  await setWindowSize(app, page, { width: Math.round(1360 * uiScale / 100), height: 480 })
  const player = page.locator('.ftVideoPlayer')
  await page.locator('body').press('s')
  await expect(player).toHaveClass(/fullWindow/)
  await watch.evaluate(vm => vm.$refs.player.setDockedPanel('transcript', true))
  const dock = player.locator('.fullscreenTranscriptOverlay.open')
  await expect(dock.locator('.transcriptSegment').first()).toBeVisible()
  await expect.poll(() => readTranscriptDockHeader(dock)).toEqual({
    oneRow: true, titleTruncated: false, icon: true, tools: true, language: true, more: false
  })

  // The icon hides before any action moves, and the language menu stays inside the dock.
  await setWindowSize(app, page, { width: Math.round(940 * uiScale / 100), height: 460 })
  await expect.poll(() => readTranscriptDockHeader(dock)).toEqual({
    oneRow: true, titleTruncated: false, icon: false, tools: true, language: true, more: false
  })
  await dock.getByRole('button', { name: 'Transcript language', exact: true }).click()
  const languageMenu = dock.locator('.transcriptLanguageMenu')
  await expect(languageMenu).toBeVisible()
  await expect.poll(() => languageMenu.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    const dockBounds = element.closest('.fullscreenTranscriptOverlay').getBoundingClientRect()
    return bounds.left >= dockBounds.left && bounds.right <= dockBounds.right
  })).toBe(true)
  await page.keyboard.press('Escape')
  await expect(languageMenu).toHaveCount(0)

  // Then Copy and Save move into More.
  await setWindowSize(app, page, { width: Math.round(850 * uiScale / 100), height: 450 })
  await expect.poll(() => readTranscriptDockHeader(dock)).toEqual({
    oneRow: true, titleTruncated: false, icon: false, tools: false, language: true, more: true
  })
  await dock.getByRole('button', { name: 'More', exact: true }).click()
  // Windows this short use the phone layout, which opens a bottom sheet.
  const menu = page.getByRole('menu', { name: 'More', exact: true })
  await expect(menu.getByRole('menuitem', { name: 'Copy', exact: true })).toBeEnabled()
  await expect(menu.getByRole('menuitem', { name: 'Save', exact: true })).toBeEnabled()
  await expect(menu.getByRole('menuitem', { name: 'Transcript language', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()

  // Then the language moves too, as a submenu.
  await setWindowSize(app, page, { width: Math.round(740 * uiScale / 100), height: 430 })
  await expect.poll(() => readTranscriptDockHeader(dock)).toEqual({
    oneRow: true, titleTruncated: false, icon: false, tools: false, language: false, more: true
  })
  const german = 'German (translated from "English (auto-generated)")'
  const languages = page.getByRole('menu', { name: 'Transcript language', exact: true })
  await dock.getByRole('button', { name: 'More', exact: true }).click()
  await menu.getByRole('menuitem', { name: 'Transcript language', exact: true }).click()
  await expect(languages.getByRole('menuitemradio', { name: 'English', exact: true })).toHaveAttribute('aria-checked', 'true')
  await languages.getByRole('menuitemradio', { name: german, exact: true }).click()
  await expect(languages).toBeHidden()
  await dock.getByRole('button', { name: 'More', exact: true }).click()
  await menu.getByRole('menuitem', { name: 'Transcript language', exact: true }).click()
  await expect(languages.getByRole('menuitemradio', { name: german, exact: true })).toHaveAttribute('aria-checked', 'true')
  // Escape goes back to the More list first, then closes the sheet.
  await page.keyboard.press('Escape')
  await expect(menu.getByRole('menuitem', { name: 'Copy', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()

  // The narrowest dock truncates the title but keeps one row.
  await setWindowSize(app, page, { width: 650, height: 410 })
  await expect.poll(() => readTranscriptDockHeader(dock)).toMatchObject({ oneRow: true, more: true })
  await watch.dispose()
})
