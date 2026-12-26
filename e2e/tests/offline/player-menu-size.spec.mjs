import { test, expect, setWindowSize, expectOverlayScrollRange } from '../../helpers/app.mjs'
import { openMockedVideo, openCaptionLanguages, openOverflowMenu } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

const extraCaptionTracks = [
  'ar', 'bg', 'bn', 'bs', 'ca', 'cs', 'da', 'de', 'el', 'es', 'et', 'fa', 'fi', 'fil', 'fr', 'gu', 'he', 'hi',
  'hr', 'hu', 'id', 'it', 'ja', 'kn', 'ko', 'lt', 'lv', 'ml', 'mr', 'ms', 'nl', 'no', 'pa', 'pl', 'pt', 'ro',
  'ru', 'sk', 'sl', 'sr', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'vi',
].map(languageCode => ({ languageCode, name: `${languageCode} subtitles` }))

/**
 * Where the caption menu's header, options and footer are, relative to the menu around them.
 * @param {import('@playwright/test').Locator} player
 */
function captionMenuLayout(player) {
  return player.locator('.shaka-text-languages').evaluate(submenu => {
    const menu = submenu.closest('.shaka-overflow-menu')
    const options = submenu.querySelector(':scope > .ft-caption-list-options')
    const menuRect = menu.getBoundingClientRect()
    const header = submenu.querySelector(':scope > .shaka-back-to-overflow-button').getBoundingClientRect()
    const footer = submenu.querySelector(':scope > .ft-caption-actions').getBoundingClientRect()
    return {
      menuScrolls: menu.scrollHeight > menu.clientHeight + 1,
      optionsScroll: options.scrollHeight > options.clientHeight + 1,
      headerVisible: header.top >= menuRect.top - 1 && header.bottom <= menuRect.bottom + 1,
      footerVisible: footer.top >= menuRect.top - 1 && footer.bottom <= menuRect.bottom + 1,
    }
  })
}

test.describe('grid player menu', () => {
  test.use({ seed: { settings: { ...WATCH_PAGE_SEED, enableSubtitlesByDefault: true, usePlayerMenuGrid: true } } })

  test('scrolls only the caption options between a fixed header and footer @scale', async ({ app, page }) => {
    await setWindowSize(app, page, { width: 1500, height: 1000 })
    await mockPlayableWatchPage(app, page, { captionTranslations: true, extraCaptionTracks })
    await openMockedVideo(page)
    const player = await openOverflowMenu(page)
    await openCaptionLanguages(player)
    await expect(player.locator('.shaka-text-languages .shaka-turn-captions-off-button')).toBeAttached()

    const height = await player.locator('.shaka-overflow-menu').evaluate(menu => menu.getBoundingClientRect().height)
    expect(height).toBeLessThanOrEqual(340.5)

    const options = player.locator('.shaka-text-languages > .ft-caption-list-options')
    expect(await captionMenuLayout(player)).toEqual({
      menuScrolls: false,
      optionsScroll: true,
      headerVisible: true,
      footerVisible: true,
    })

    // Dragging the scrollbar must not count as a click that closes the submenu.
    const track = options.locator(':scope > .os-scrollbar-vertical')
    const handle = track.locator('.os-scrollbar-handle')
    // The scrollbar only shows while the pointer is over the options.
    await options.hover()
    await expect(track).toHaveClass(/os-scrollbar-visible/)
    const start = await handle.boundingBox()
    const end = await track.boundingBox()
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(start.x + start.width / 2, end.y + end.height + 20, { steps: 5 })
    await page.mouse.up()
    await expect(player.locator('.shaka-text-languages')).toBeVisible()
    await expect(options.getByRole('button', { name: 'Auto-translate' })).toBeInViewport()
    expect(await captionMenuLayout(player)).toMatchObject({ headerVisible: true, footerVisible: true })

    // Coming back from a page that opens from the list starts at its top again.
    await options.getByRole('button', { name: 'Auto-translate' }).click()
    await player.locator('.ft-caption-translation-menu > .shaka-back-to-overflow-button').click()
    await expect(player.locator('.shaka-text-languages')).toBeVisible()
    await expect.poll(() => options.evaluate(element => element.scrollTop)).toBe(0)

    // Shaka rebuilds the choices when the tracks change, here to a shorter list.
    await options.evaluate(element => element.scrollTo({ top: element.scrollHeight }))
    await player.evaluate((element) => {
      const shakaPlayer = element.ui.getControls().getPlayer()
      const tracks = shakaPlayer.getTextTracks().slice(0, 20)
      shakaPlayer.getTextTracks = () => tracks
      shakaPlayer.dispatchEvent({ type: 'trackschanged' })
    })
    await expect(options.locator(':scope > button')).toHaveCount(23)
    await expectOverlayScrollRange(options, ':scope > button:last-of-type')

    // So does a window size that gives the menu more room.
    await options.evaluate(element => element.scrollTo({ top: element.scrollHeight }))
    await setWindowSize(app, page, { width: 1260, height: 820 })
    await expectOverlayScrollRange(options, ':scope > button:last-of-type')
  })
})
