import { test } from 'node:test'
import { expect } from '@playwright/test'
import { goTo, openInterfaceCustomizer } from '../../e2e/helpers/app.mjs'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'
import { demoVideo, leaveWatchFixture, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Use a current debug APK on a locked emulator with its WebView forwarded.
test('Android places the compact controls on the control bar, in the player menu or nowhere', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const originalRoute = await page.evaluate(() => location.hash)
  let settings
  try {
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    settings = await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const values = {
        ControlBarButtons: ['chapters', 'captions', 'pictureInPicture', 'menu', 'fullscreen'],
        PlayerMenuControls: null,
        HiddenPlayerMenuControls: [],
      }
      const saved = {
        ControlBarButtons: store.getters.getControlBarButtons,
        PlayerMenuControls: store.getters.getPlayerMenuControls,
        HiddenPlayerMenuControls: store.state.settings.hiddenPlayerMenuControls,
      }
      for (const [key, value] of Object.entries(values)) await store.dispatch('update' + key, value)
      store.commit('setCurrentLocale', 'en-US')
      return saved
    })

    if (await page.locator('.settingsWindow').isVisible()) await page.locator('.settingsCloseButton').click()
    await goTo(page, 'settings')
    while (!await page.locator('.settingsMenu').isVisible()) await page.locator('.settingsBackButton').click()
    await openInterfaceCustomizer(page, 'control bar')
    const ids = section => page.locator(`[data-placement-section="${section}"] .placementItem`).evaluateAll(elements => (
      elements.map(element => element.dataset.controlBarButtonId ?? element.dataset.playerMenuControlId ?? element.dataset.hiddenControlId)
    ))
    // The control bar only offers the buttons of the compact control bar.
    await expect.poll(() => ids('bar')).toEqual(['chapters', 'captions', 'pictureInPicture', 'menu', 'fullscreen'])
    // The phone menu starts with the playback settings, which stay in the menu.
    await expect.poll(async () => (await ids('menu')).slice(0, 3)).toEqual(['quality', 'playbackRate', 'audioTracks'])
    await expect(page.locator('[data-player-menu-control-id="quality"] [data-placement-action="higher"]')).toHaveCount(0)
    await expect(page.locator('[data-player-menu-control-id="theatreMode"], [data-hidden-control-id="theatreMode"], [data-hidden-control-id="fullWindow"]')).toHaveCount(0)
    await page.getByRole('button', { name: 'Move Captions to the player menu', exact: true }).click()
    await page.getByRole('button', { name: 'Hide Fullscreen', exact: true }).click()
    await page.getByRole('button', { name: 'Hide Ambient Mode', exact: true }).click()
    await page.getByRole('button', { name: 'Move Player menu up', exact: true }).click()
    await expect.poll(() => ids('bar')).toEqual(['chapters', 'menu', 'pictureInPicture'])
    await expect.poll(async () => (await ids('hidden')).filter(id => id === 'ambientMode' || id === 'fullscreen')).toEqual(['ambientMode', 'fullscreen'])
    await page.locator('.settingsCloseButton').click()

    await openWatchFixture(page, { FullscreenLandscapeRotation: 'never', EnterFullscreenOnDisplayRotate: false })
    await replaceWatchVideo(page, {
      ...await demoVideo(),
      videoTitle: 'Control bar test',
      videoLengthSeconds: 30,
    })
    const player = page.locator('.ftVideoPlayer')
    await expect.poll(() => player.locator('.shaka-controls-button-panel > button').evaluateAll(elements => elements
      .map(element => ['shaka-overflow-menu-button', 'shaka-pip-button', 'caption-toggle-button', 'shaka-fullscreen-button']
        .find(className => element.classList.contains(className)))
      .filter(className => className != null)))
      .toEqual(['shaka-overflow-menu-button', 'shaka-pip-button'])

    // Captions moved into the player menu, and ambient mode is hidden from it.
    await player.locator('.shaka-controls-container').evaluate(element => element.setAttribute('shown', 'true'))
    await player.locator('.shaka-controls-button-panel > .shaka-overflow-menu-button').click()
    await expect(page.locator('.phonePlayerOptions[open] .shaka-caption-button')).toBeVisible()
    await expect(page.locator('.phonePlayerOptions[open] .sleep-timer-button')).toBeVisible()
    await expect(page.locator('.phonePlayerOptions[open] .ambient-mode-button')).toHaveCount(0)
  } finally {
    await leaveWatchFixture(page, originalRoute).catch(() => {})
    await page.evaluate(async settings => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      for (const [key, value] of Object.entries(settings ?? {})) await store.dispatch('update' + key, value)
    }, settings).catch(() => {})
    await browser.close()
  }
})
