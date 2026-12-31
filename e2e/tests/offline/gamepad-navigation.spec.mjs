import { expect, goTo, goToSettingsSection, openCustomThemeEditor, recordAnchoredPopups, test } from '../../helpers/app.mjs'
import { activeTab, openMockedVideo, openPlayerOptions } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

const PLAYER_SEED = {
  baseTheme: 'openTubeXDark',
  videoPlaybackEngine: 'built-in',
  ytDlpPlaybackEngineDefaultMigration: true
}

const GAMEPAD_BUTTON_INDEX = Object.freeze({
  primary: 0,
  back: 1,
  menu: 3,
  playPause: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
})

test.use({ seed: { settings: PLAYER_SEED } })

/** Tells the open windows whether the system has a gamepad, as the main process does on Linux. */
function setGamepadConnected(app, connected) {
  return app.electronApp.evaluate(({ BrowserWindow }, connected) => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('gamepad-connected-changed', connected)
  }, connected)
}

// On Linux, the app looks for gamepads only while the system has one. Windows
// that asked before this runs get the message, and the others ask afterwards.
test.beforeEach(async ({ app }) => {
  await app.electronApp.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('get-gamepad-connected')
    ipcMain.handle('get-gamepad-connected', () => true)
  })
  await setGamepadConnected(app, true)
})

test('only shows focus feedback during keyboard or gamepad navigation', async ({ page }) => {
  const searchInput = page.locator('.topNav .searchInput input.ft-input')
  await expect(searchInput).not.toBeFocused()
  await searchInput.click()
  await expect(searchInput).toBeFocused()
  await expect(page.locator('.app')).toHaveClass(/hideOutlines/)
  await expect(searchInput).toHaveCSS('outline-style', 'none')

  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(searchInput).toBeFocused()
  await expect(page.locator('.app')).not.toHaveClass(/hideOutlines/)
  await expect(searchInput).toHaveCSS('outline-style', 'solid')

  await searchInput.click()
  await expect(searchInput).toBeFocused()
  await expect(page.locator('.app')).toHaveClass(/hideOutlines/)
  await expect(searchInput).toHaveCSS('outline-style', 'none')
})

/**
 * Connects a mock gamepad and waits until the app has polled it once, so it has
 * seen centered axes at rest and later tilts count.
 * @param {import('@playwright/test').Page} page
 * @param {number[]} [axes]
 */
async function connectMockGamepad(page, axes = [0, 0, 0, 0]) {
  await page.evaluate((axes) => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }))
    const gamepad = {
      axes,
      buttons,
      connected: true,
      id: 'E2E standard controller',
      index: 1,
      mapping: 'standard',
      timestamp: 0,
    }

    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => {
        const snapshot = structuredClone(gamepad)
        // The app ignores gamepads while the window lacks focus
        if (document.hasFocus()) {
          window.__e2eGamepadPolls++
          const releaseInput = window.__e2eReleaseGamepadInput
          window.__e2eReleaseGamepadInput = null
          releaseInput?.()
        }
        return [null, snapshot]
      }
    })
    window.__e2eGamepad = gamepad
    window.__e2eGamepadPolls = 0
    window.__e2eReleaseGamepadInput = null
    const event = new Event('gamepadconnected')
    Object.defineProperty(event, 'gamepad', { value: gamepad })
    window.dispatchEvent(event)
  }, axes)
  await waitForGamepadPoll(page, 0)
}

/**
 * Waits until the app has polled the gamepad while focused since `polls` was read.
 * A fixed hold can fall between polls on a slow runner, so the input would be lost.
 * @param {import('@playwright/test').Page} page
 * @param {number} polls
 */
async function waitForGamepadPoll(page, polls) {
  await page.waitForFunction(previous => window.__e2eGamepadPolls > previous, polls)
}

/**
 * Reports a button press or stick movement for exactly one focused poll and
 * releases it in the next. Releasing it from the test instead can take longer
 * than the app's repeat delay on a busy runner, so the app would repeat it.
 * @param {import('@playwright/test').Page} page
 * @param {{ kind: 'button' | 'axis', index: number, value: number }} input
 */
async function pulseGamepadInput(page, input) {
  const polls = await page.evaluate(({ kind, index, value }) => {
    const gamepad = window.__e2eGamepad
    const setInput = (inputValue) => {
      if (kind === 'button') {
        gamepad.buttons[index].pressed = inputValue !== 0
        gamepad.buttons[index].value = inputValue
      } else {
        gamepad.axes[index] = inputValue
      }
      gamepad.timestamp++
    }
    setInput(value)
    window.__e2eReleaseGamepadInput = () => setInput(0)
    return window.__e2eGamepadPolls
  }, input)
  // One poll reads the input and the next its release, so repeating the same
  // input counts as a new press.
  await waitForGamepadPoll(page, polls + 1)
}

async function pressGamepadButton(page, action) {
  const buttonIndex = GAMEPAD_BUTTON_INDEX[action]
  if (buttonIndex === undefined) {
    throw new Error(`Unknown gamepad action: ${action}`)
  }

  await pulseGamepadInput(page, { kind: 'button', index: buttonIndex, value: 1 })
}

async function moveGamepadAxis(page, axisIndex, value) {
  await pulseGamepadInput(page, { kind: 'axis', index: axisIndex, value })
}

test('navigates and activates the interface with a standard gamepad', async ({ page }) => {
  await goTo(page, 'settings')
  const pageUrl = page.url()
  await page.bringToFront()
  await connectMockGamepad(page)

  const categories = page.locator('.settingsMenu [data-section]')
  await page.evaluate(() => document.activeElement?.blur())
  await pressGamepadButton(page, 'primary')
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)

  await categories.first().focus()
  await moveGamepadAxis(page, 1, 1)
  await expect(categories.nth(1)).toBeFocused()
  await pressGamepadButton(page, 'down')
  await expect(categories.nth(2)).toBeFocused()
  await expect(page.locator('.app')).not.toHaveClass(/hideOutlines/)

  const selectedSection = await categories.nth(2).getAttribute('data-section')
  await pressGamepadButton(page, 'primary')
  await expect(page.locator(`.settingsContent > [data-section="${selectedSection}"]`)).toBeVisible()

  await pressGamepadButton(page, 'back')
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeHidden()
  await expect(page).toHaveURL(pageUrl)

  await goTo(page, 'history')
  await pressGamepadButton(page, 'back')
  await expect(page).toHaveURL(pageUrl)
})

test('starts the search filters on their chips', async ({ page }) => {
  await page.bringToFront()
  await connectMockGamepad(page)
  await page.locator('.navFilterButton').focus({ focusVisible: true })
  await pressGamepadButton(page, 'primary')

  // The footer's Close button leaves a gamepad nowhere to go but up.
  const groups = page.locator('.searchFiltersCard .filterChips')
  await expect(groups.first().locator('.filterChipInput:checked')).toBeFocused()
  // The platforms can take several rows
  await expect(async () => {
    await pressGamepadButton(page, 'down')
    await expect(groups.nth(1).locator('.filterChipInput:focus')).toHaveCount(1, { timeout: 500 })
  }).toPass()
})

test.describe('with a watched video', () => {
  test.use({
    seed: {
      // Opens Settings from Quick Settings, which the app header takes by default.
      settings: { ...PLAYER_SEED, moveSettingsToAppHeader: false },
      history: [{
        _id: 'gamepadvideo',
        videoId: 'gamepadvideo',
        title: 'Gamepad video',
        author: 'Gamepad Channel',
        authorId: 'UCgamepadgamepadgamepad1',
        published: Date.now() - 86_400_000,
        description: '',
        viewCount: 1,
        lengthSeconds: 60,
        watchProgress: 0,
        isWatched: false,
        timeWatched: Date.now(),
        isLive: false,
        type: 'video'
      }]
    }
  })

  test('opens and leaves a video\'s menu and dropdowns', async ({ page }) => {
    await goTo(page, 'history')
    await page.bringToFront()
    await connectMockGamepad(page)
    const video = page.locator('.tabContent[aria-hidden="false"] .ft-list-video').first()
    const title = video.locator('a.title')

    // Y opens the menu that a right click opens, with the focus in it, and
    // Back returns the focus where it shows.
    await title.focus({ focusVisible: true })
    await pressGamepadButton(page, 'menu')
    const menu = page.locator('.contextMenu')
    await expect(menu).toBeVisible()
    await expect.poll(() => menu.evaluate(element => element.contains(document.activeElement))).toBe(true)

    // The way out of a fly-out leads back to the entry that opened it.
    const opener = menu.getByRole('menuitem', { name: 'Open Link', exact: true })
    const flyout = opener.locator('xpath=following-sibling::*[@role="menu"]')
    const focusInFlyout = () => flyout.evaluate(element => element.contains(document.activeElement))
    await opener.focus({ focusVisible: true })
    await expect(flyout).toBeVisible()
    const opensRight = await flyout.evaluate(element =>
      element.getBoundingClientRect().left > element.parentElement.getBoundingClientRect().left)
    const [into, outOf] = opensRight ? ['right', 'left'] : ['left', 'right']
    await pressGamepadButton(page, into)
    await expect.poll(focusInFlyout).toBe(true)
    await pressGamepadButton(page, outOf)
    await expect(opener).toBeFocused()
    await pressGamepadButton(page, 'primary')
    await expect.poll(focusInFlyout).toBe(true)

    await pressGamepadButton(page, 'back')
    await expect(menu).toBeHidden()
    await expect(title).toBeFocused()
    expect(await title.evaluate(element => element.matches(':focus-visible'))).toBe(true)

    // The focus stays in a dropdown until Back closes it, also from its search field.
    const addToPlaylist = video.locator('.addToPlaylistIcon button')
    await addToPlaylist.focus({ focusVisible: true })
    await pressGamepadButton(page, 'primary')
    const dropdown = page.locator('.iconDropdown')
    const search = dropdown.getByRole('searchbox')
    await expect(search).toBeFocused()
    await pressGamepadButton(page, 'up')
    await expect(search).toBeFocused()
    await pressGamepadButton(page, 'back')
    await expect(dropdown).toBeHidden()
    await expect(addToPlaylist).toBeFocused()
    expect(await addToPlaylist.evaluate(element => element.matches(':focus-visible'))).toBe(true)

    await addToPlaylist.click()
    await search.focus()
    await page.keyboard.press('Escape')
    await expect(dropdown).toBeHidden()

    // Back after the mouse shows where the focus returns.
    await addToPlaylist.click()
    await expect(page.locator('html')).toHaveClass(/hideOutlines/)
    await pressGamepadButton(page, 'back')
    await expect(dropdown).toBeHidden()
    await expect(page.locator('html')).not.toHaveClass(/hideOutlines/)

    // Y opens what a right click opens, such as the Back button's history.
    await page.locator('.topNav .navBackButton button').focus({ focusVisible: true })
    await pressGamepadButton(page, 'menu')
    await expect(dropdown).toBeVisible()
    await pressGamepadButton(page, 'back')
    await expect(dropdown).toBeHidden()

    // Settings opened from the quick settings menu, which is gone once they
    // close, return the focus to the page.
    await title.focus({ focusVisible: true })
    await page.locator('.profileTrigger').focus({ focusVisible: true })
    await pressGamepadButton(page, 'primary')
    await page.locator('.allSettingsShortcut').focus({ focusVisible: true })
    await pressGamepadButton(page, 'primary')
    await expect(page.locator('.settingsWindow')).toBeVisible()
    await pressGamepadButton(page, 'back')
    await expect(page.locator('.settingsWindow')).toBeHidden()
    await expect(title).toBeFocused()
  })

  test('moves through the days of a calendar and out of them', async ({ page }) => {
    await goTo(page, 'history')
    await page.locator('.libraryControls').getByRole('button', { name: 'Search filters', exact: true }).click()
    await page.bringToFront()
    await connectMockGamepad(page)

    await page.getByRole('button', { name: 'From', exact: true }).focus({ focusVisible: true })
    await pressGamepadButton(page, 'primary')
    const calendar = page.getByRole('dialog', { name: 'From', exact: true })
    const today = calendar.locator('.calendarDay.today')
    await expect(today).toBeFocused()
    const focusedDate = () => page.evaluate(() => document.activeElement?.dataset.date)
    const start = await focusedDate()
    const nextDay = await page.evaluate(date => {
      const [year, month, day] = date.split('-').map(Number)
      const next = new Date(year, month - 1, day + 1)
      return [next.getFullYear(), String(next.getMonth() + 1).padStart(2, '0'), String(next.getDate()).padStart(2, '0')].join('-')
    }, start)
    await pressGamepadButton(page, 'right')
    await expect.poll(focusedDate).toBe(nextDay)
    await pressGamepadButton(page, 'left')
    await expect.poll(focusedDate).toBe(start)

    // Past the month's first and last week lie the buttons around the days.
    await expect(async () => {
      await pressGamepadButton(page, 'up')
      await expect(calendar.locator('.calendarHeader button:focus')).toHaveCount(1, { timeout: 500 })
    }).toPass()
    // From there, the days are next, also where the focused one lies in another column.
    await calendar.getByRole('button', { name: 'Next month', exact: true }).focus({ focusVisible: true })
    await pressGamepadButton(page, 'down')
    await expect(calendar.locator('.calendarDay:focus')).toHaveCount(1)
    await expect(async () => {
      await pressGamepadButton(page, 'down')
      await expect(calendar.locator('.calendarActions button:focus')).toHaveCount(1, { timeout: 500 })
    }).toPass()
    await pressGamepadButton(page, 'up')
    await expect(calendar.locator('.calendarDay:focus')).toHaveCount(1)
    const date = await focusedDate()
    await pressGamepadButton(page, 'primary')
    await expect(calendar).toBeHidden()
    await page.getByRole('button', { name: 'From', exact: true }).click()
    await expect(calendar.locator('.calendarDay.selected')).toHaveAttribute('data-date', date)
  })
})

test.describe('at 95% UI scale', () => {
  test.use({ seed: { settings: { ...PLAYER_SEED, uiScale: 95 } } })

  test('keeps spatial gamepad navigation aligned', async ({ page }) => {
    await goTo(page, 'settings')
    await expect.poll(() => page.evaluate(() => window.devicePixelRatio)).toBeCloseTo(0.95, 2)
    await page.bringToFront()
    await connectMockGamepad(page)

    const categories = page.locator('.settingsMenu [data-section]')
    await categories.first().focus()
    await moveGamepadAxis(page, 1, 1)
    await expect(categories.nth(1)).toBeFocused()
    await pressGamepadButton(page, 'down')
    await expect(categories.nth(2)).toBeFocused()

    // Checkboxes hide their inputs in a corner, and columns place them apart
    // from their labels, so right must follow the labels to the next column.
    const subscriptionSettings = await goToSettingsSection(page, 'subscription')
    const checkboxes = subscriptionSettings.locator('.checkboxColumns input[type="checkbox"]')
    await checkboxes.first().focus()
    const nextInRow = await checkboxes.evaluateAll(inputs => {
      const [first, ...others] = inputs.map(input => input.labels[0].getBoundingClientRect())
      return others.findIndex(rect => rect.left > first.right && rect.top < first.bottom && first.top < rect.bottom) + 1
    })
    expect(nextInRow).toBeGreaterThan(0)
    await pressGamepadButton(page, 'right')
    await expect(checkboxes.nth(nextInRow)).toBeFocused()
    // Nothing follows the last column in its row, so the focus stays.
    await pressGamepadButton(page, 'right')
    await expect(checkboxes.nth(nextInRow)).toBeFocused()
  })
})

test('moves a color in the color picker only while its area is selected', async ({ page }) => {
  await goToSettingsSection(page, 'theme')
  await openCustomThemeEditor(page)
  await page.bringToFront()
  await connectMockGamepad(page)
  await page.locator('.customThemeEditor .colorFieldTrigger').first().click()
  const picker = page.locator('.colorPickerPopover')
  const area = picker.getByRole('slider', { name: 'Saturation and brightness' })
  const hex = picker.locator('.hexInputControl input')
  await picker.locator('.copyFromButton').click()
  await picker.locator('.colorSourceContent button').first().click()
  const color = await hex.inputValue()

  await area.focus({ focusVisible: true })
  await pressGamepadButton(page, 'down')
  await expect(picker.locator('.hueSlider')).toBeFocused()
  await expect(hex).toHaveValue(color)

  await area.focus({ focusVisible: true })
  await pressGamepadButton(page, 'primary')
  await expect(area).toHaveAttribute('data-gamepad-active', 'true')
  const saturationAndBrightness = async () => (await area.getAttribute('aria-valuetext')).match(/\d+/g).map(Number)
  const [saturation, brightness] = await saturationAndBrightness()
  await pressGamepadButton(page, saturation > 50 ? 'left' : 'right')
  await expect.poll(async () => (await saturationAndBrightness())[0]).toBe(saturation + (saturation > 50 ? -1 : 1))
  await pressGamepadButton(page, brightness > 50 ? 'down' : 'up')
  await expect.poll(async () => (await saturationAndBrightness())[1]).toBe(brightness + (brightness > 50 ? -1 : 1))
  await expect(area).toBeFocused()

  // Back lets go of the color before it closes the picker.
  await pressGamepadButton(page, 'back')
  await expect(area).not.toHaveAttribute('data-gamepad-active')
  await expect(picker).toBeVisible()
  await pressGamepadButton(page, 'down')
  await expect(picker.locator('.hueSlider')).toBeFocused()
})

test('adjusts and leaves sliders and commits select options', async ({ page }) => {
  // The renderer crashed once on CI right after the select opened, on Chromium's
  // CHECK on anchor position dependencies, see the `crash dump` attachment
  await recordAnchoredPopups(page)
  const playbackSettings = await goToSettingsSection(page, 'playback')
  await page.bringToFront()
  await connectMockGamepad(page)

  const select = playbackSettings.locator('.select-text').first()
  await select.focus()
  await pressGamepadButton(page, 'primary')
  await expect(select).toHaveAttribute('aria-expanded', 'true')

  const options = page.locator(`#${await select.getAttribute('aria-controls')} [role="option"]`)
  const activeOptionId = await select.getAttribute('aria-activedescendant')
  const activeOptionIndex = await options.evaluateAll((elements, id) => (
    elements.findIndex(element => element.id === id)
  ), activeOptionId)
  await pressGamepadButton(page, activeOptionIndex < await options.count() - 1 ? 'down' : 'up')

  const optionName = await options.filter({ has: page.locator('.optionName') })
    .evaluateAll(elements => elements.find(element => element.classList.contains('active'))?.textContent.trim())
  await pressGamepadButton(page, 'primary')
  await expect(select).toHaveAttribute('aria-expanded', 'false')
  await expect(select.locator('.selectedValue')).toHaveText(optionName)

  const slider = playbackSettings.locator('input[type="range"]:enabled').first()
  await slider.focus()
  await pressGamepadButton(page, 'primary')
  await expect(slider).toHaveAttribute('data-gamepad-active', 'true')
  const initialValue = await slider.inputValue()
  await pressGamepadButton(page, 'right')
  await expect(slider).not.toHaveValue(initialValue)
  await pressGamepadButton(page, 'primary')
  await expect(slider).not.toHaveAttribute('data-gamepad-active')
  await pressGamepadButton(page, 'down')
  await expect(slider).not.toBeFocused()
})

test('keeps a changed quick settings slider focused', async ({ page }) => {
  const trigger = page.locator('.profileTrigger')
  await trigger.focus()
  await page.bringToFront()
  await connectMockGamepad(page)
  await pressGamepadButton(page, 'primary')

  const menu = page.getByRole('dialog', { name: 'Quick settings' })
  await expect(menu).toBeVisible()
  await expect(menu).not.toBeFocused()
  await expect(menu.locator(':focus')).toHaveCount(1)

  const slider = menu.getByRole('slider').first()
  await slider.focus()
  await pressGamepadButton(page, 'primary')
  await expect(slider).toHaveAttribute('data-gamepad-active', 'true')

  const initialValue = await slider.inputValue()
  await pressGamepadButton(page, 'right')

  await expect(slider).not.toHaveValue(initialValue)
  await expect(slider).toBeFocused()
  await expect(slider).toHaveAttribute('data-gamepad-active', 'true')
  await expect(menu).not.toBeFocused()
})

test.describe('quick settings changed-setting controls', () => {
  test.use({
    seed: {
      settings: {
        ...PLAYER_SEED,
        highlightChangedSettings: true,
        thumbnailSize: 110,
        quickSettings: ['thumbnailSize']
      }
    }
  })

  test('keeps quick settings open after resetting with a gamepad', async ({ page }) => {
    const trigger = page.locator('.profileTrigger')
    await trigger.focus()
    await page.bringToFront()
    await connectMockGamepad(page)
    await pressGamepadButton(page, 'primary')

    const menu = page.getByRole('dialog', { name: 'Quick settings' })
    const slider = menu.locator('.thumbnailSizeSlider').getByRole('slider')
    const reset = slider.locator('..').locator('..').getByRole('button', {
      name: 'Reset this setting to its default'
    })
    await reset.focus()
    await pressGamepadButton(page, 'primary')
    // Give a stray close a chance to happen before checking that the menu stays open.
    await page.waitForTimeout(300)

    await expect(reset).toHaveCount(0)
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect(menu).toBeVisible()
    await expect(slider).toBeFocused()
  })
})

test('uses the menu button to toggle playback', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await page.bringToFront()
  await connectMockGamepad(page)

  await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)
  await pressGamepadButton(page, 'playPause')
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
  await pressGamepadButton(page, 'playPause')
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)
})

test('plays, seeks and reaches the controls from the video', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await page.bringToFront()
  await connectMockGamepad(page)
  const container = page.locator(`${activeTab} .shaka-video-container`)
  const controls = container.locator('.shaka-controls-container')
  const seekBar = container.locator('.shaka-seek-bar')
  const time = () => video.evaluate(element => element.currentTime)

  // Playing videos hide their controls, so the video itself is the stop below the header.
  await expect(controls).not.toHaveAttribute('shown')
  await page.locator('.topNav a.logo').focus()
  await pressGamepadButton(page, 'down')
  await expect(container).toBeFocused()

  await pressGamepadButton(page, 'primary')
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
  const start = await time()
  await pressGamepadButton(page, 'right')
  await expect.poll(time).toBeGreaterThan(start + 1)

  // The repeats of a held seek wait for the release, which unplugging the
  // gamepad must send too.
  const holdStart = await time()
  const holdRight = held => page.evaluate(({ index, held }) => {
    window.__e2eGamepad.buttons[index].pressed = held
  }, { index: GAMEPAD_BUTTON_INDEX.right, held })
  await container.evaluate(element => {
    let repeats = 0
    element.addEventListener('opentubex:gamepad-action', event => {
      if (event.detail.repeat && ++repeats === 2) element.dataset.e2eGamepadRepeats = '2'
    })
  })
  await holdRight(true)
  await expect.poll(time).toBeGreaterThan(holdStart + 1)
  const heldFrom = await time()
  await expect(container).toHaveAttribute('data-e2e-gamepad-repeats', '2')
  await setGamepadConnected(app, false)
  await expect.poll(time).toBeGreaterThan(heldFrom + 1)
  await holdRight(false)
  await setGamepadConnected(app, true)
  // Keeps the short demo from ending before the checks below
  await video.evaluate((element, position) => { element.currentTime = position }, start)

  await pressGamepadButton(page, 'primary')
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)

  // Down shows the controls and moves into them, and they stay while they have
  // the focus, also after a seek from the seek bar. A short hide delay lets
  // them fade quickly once the focus leaves.
  await container.evaluate(element => { element.dataset.playingInterfaceHideDelay = '0.1' })
  await pressGamepadButton(page, 'down')
  await expect(seekBar).toBeFocused()
  await expect(controls).toHaveAttribute('shown', 'true')
  const seekStart = await time()
  await pressGamepadButton(page, 'right')
  await expect.poll(time).toBeGreaterThan(seekStart + 1)
  await expect(seekBar).toBeFocused()
  // Give the controls a chance to fade before checking that they stay.
  await page.waitForTimeout(1000)
  await expect(controls).toHaveAttribute('shown', 'true')
  await pressGamepadButton(page, 'down')
  await expect(container.locator(':focus')).toHaveCount(1)
  await expect(seekBar).not.toBeFocused()
  await pressGamepadButton(page, 'up')
  await expect(seekBar).toBeFocused()

  // An activated seek bar takes left and right, but up still returns to the video.
  await pressGamepadButton(page, 'primary')
  await expect(seekBar).toHaveAttribute('data-gamepad-active', 'true')
  await pressGamepadButton(page, 'up')
  await expect(container).toBeFocused()
  await expect(controls).not.toHaveAttribute('shown')

  // Shaka focuses the video for its shortcuts after clicks, where the first
  // press only shows the focus instead of pausing.
  await container.evaluate(element => {
    element.blur()
    element.focus({ focusVisible: false })
  })
  await expect.poll(() => container.evaluate(element => element.matches(':focus-visible'))).toBe(false)
  await pressGamepadButton(page, 'primary')
  await expect.poll(() => container.evaluate(element => element.matches(':focus-visible'))).toBe(true)
  expect(await video.evaluate(element => element.paused)).toBe(false)
})

test('plays the mini player that follows to another tab', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await page.bringToFront()
  await connectMockGamepad(page)
  const player = page.locator('.ftVideoPlayer').first()
  // Not the active tab's video once the new tab opens.
  const paused = () => player.locator('video').evaluate(element => element.paused)
  await expect.poll(paused).toBe(false)

  await page.locator('.tabBar .newTabButton').click()
  await expect(player).toHaveClass(/scrollMiniPlayer/)
  await player.evaluate(element => element.focus({ focusVisible: true }))
  await pressGamepadButton(page, 'primary')
  await expect.poll(paused).toBe(true)
})

test('keeps paused full-window controls while they have the focus', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await page.evaluate(() => Promise.all([
    window.$store.dispatch('updateShowPlayerControlsWhenPaused', false),
    window.$store.dispatch('updatePausedInterfaceHideDelay', 0.5),
  ]))
  await page.bringToFront()
  await connectMockGamepad(page)
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const seekBar = player.locator('.shaka-seek-bar')
  await player.hover({ position: { x: 20, y: 20 } })
  await player.locator('.full-window-button').click()
  await expect(player).toHaveClass(/fullWindow/)
  await video.evaluate(element => element.pause())
  await page.mouse.move(0, 0)

  await player.evaluate(element => element.focus({ focusVisible: true }))
  await pressGamepadButton(page, 'down')
  await expect(seekBar).toBeFocused()
  // Give the paused interface a chance to hide before checking that it stays.
  await page.waitForTimeout(1500)
  await expect(seekBar).toBeVisible()
  await expect(player).toHaveAttribute('data-player-controls-shown', 'true')

  // Once the focus leaves the controls, the paused interface hides as usual.
  await pressGamepadButton(page, 'up')
  await expect(player).toBeFocused()
  await expect(player).toHaveAttribute('data-player-controls-shown', 'false')
})

test('moves back up through a scrolled page before it enters the header', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  await page.bringToFront()
  await connectMockGamepad(page)

  await page.locator('.topNav a.logo').focus()
  for (let press = 0; press < 30 && await page.evaluate(() => window.scrollY) < 600; press++) {
    await pressGamepadButton(page, 'down')
  }
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(600)

  // Content that scrolled under the header is closer to it than to the header's own controls.
  const inHeader = () => page.evaluate(() => document.activeElement?.closest('.topNav') != null)
  for (let press = 0; press < 60 && !await inHeader(); press++) {
    await pressGamepadButton(page, 'up')
  }
  expect(await inHeader()).toBe(true)
  // The smooth scroll that reveals the content above can still be running.
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(2)
})

test('scrolls with the right stick and moves on from what shows', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  await page.bringToFront()
  await connectMockGamepad(page)
  // Not the video, which stays in view as the mini player once the page scrolls.
  await page.locator(`${activeTab} a.channelName`).first().focus()
  const focusedElement = await page.evaluateHandle(() => document.activeElement)
  const viewportHeight = await page.evaluate(() => window.innerHeight)
  await page.evaluate(() => { window.__e2eGamepad.axes[3] = 1 })
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(viewportHeight)
  await page.evaluate(() => { window.__e2eGamepad.axes[3] = 0 })
  const scrollY = await page.evaluate(() => window.scrollY)

  // The focus scrolled away with the page, so the D-pad continues from what shows.
  await pressGamepadButton(page, 'down')
  expect(await focusedElement.evaluate(element => element === document.activeElement)).toBe(false)
  expect(await page.evaluate(() => {
    const focused = document.activeElement
    const rect = focused.getBoundingClientRect()
    return focused !== document.body && focused.tabIndex >= 0 && rect.bottom > 0 && rect.top < window.innerHeight
  })).toBe(true)
  expect(Math.abs(await page.evaluate(() => window.scrollY) - scrollY)).toBeLessThan(viewportHeight)
})

test('ignores sticks and axes that rest off center until they center', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  await page.bringToFront()
  const channelName = page.locator(`${activeTab} a.channelName`).first()
  await channelName.focus()
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }))
  // Pedals, triggers and throttles of controllers without the standard mapping rest at one end.
  await connectMockGamepad(page, [0, 1, 0, -1])
  let polls = await page.evaluate(() => window.__e2eGamepadPolls)
  await waitForGamepadPoll(page, polls + 10)
  expect(await page.evaluate(() => window.scrollY)).toBe(400)
  await expect(channelName).toBeFocused()

  // Once centered, the right stick scrolls again.
  polls = await page.evaluate(() => {
    window.__e2eGamepad.axes = [0, 0, 0, 0]
    return window.__e2eGamepadPolls
  })
  await waitForGamepadPoll(page, polls + 1)
  await page.evaluate(() => { window.__e2eGamepad.axes[3] = -1 })
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  await page.evaluate(() => { window.__e2eGamepad.axes[3] = 0 })
})

test('backs out of the player menu without leaving the video', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await page.bringToFront()
  await connectMockGamepad(page)

  const pageUrl = page.url()
  const player = page.locator('.tabContent[aria-hidden="false"] .ftVideoPlayer')
  await player.hover()
  await openPlayerOptions(player)
  const overflowMenu = player.locator('.shaka-overflow-menu')
  await expect(overflowMenu).toBeVisible()

  await pressGamepadButton(page, 'back')
  await expect(overflowMenu).toBeHidden()
  await expect(page).toHaveURL(pageUrl)
})
