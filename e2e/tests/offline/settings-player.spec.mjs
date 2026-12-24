import { test, expect, goTo, goToSettingsSection, latestSettings, openAdvancedSettings, readDatastore } from '../../helpers/app.mjs'

test('DLNA, Google Cast and FCast casting are opt in from Player Settings', async ({ app, page }) => {
  const playback = await goToSettingsSection(page, 'player')
  const castTo = playback.getByRole('combobox', { name: 'Cast to' })
  await expect(castTo).toHaveText('Off')
  await castTo.click()
  for (const protocol of ['Google Cast', 'FCast', 'DLNA']) {
    const option = page.getByRole('option', { name: protocol, exact: true })
    await expect(option).toHaveAttribute('aria-selected', 'false')
    await option.click()
    await expect(option).toHaveAttribute('aria-selected', 'true')
  }
  await page.keyboard.press('Escape')
  await expect.poll(() => latestSettings(readDatastore(app.userDataDir, 'settings')).castProtocols)
    .toEqual(['googleCast', 'fcast', 'dlna'])
})

test.describe('settings', () => {
  test('hides the end-screen recommendation switch while all recommendations are hidden', async ({ page }) => {
    const focus = await goToSettingsSection(page, 'focus')
    const allRecommendations = focus.getByRole('checkbox', { name: 'Hide recommended videos' })
    const endScreen = focus.getByRole('checkbox', { name: 'Hide end-screen recommendations' })

    await expect(allRecommendations).not.toBeChecked()
    await expect(endScreen).not.toBeChecked()
    await endScreen.click()
    await expect(endScreen).toBeChecked()
    await allRecommendations.click()
    await expect(endScreen).toBeHidden()
    await allRecommendations.click()
    // Its own choice returns with it.
    await expect(endScreen).toBeChecked()
    await endScreen.click()
    await expect(endScreen).not.toBeChecked()
    await allRecommendations.click()
    await expect(endScreen).toBeHidden()
    await allRecommendations.click()
    await expect(endScreen).not.toBeChecked()
  })

  test('preserves the existing AI video summary display mode and saves changes', async ({ app, page }) => {
    const focus = await goToSettingsSection(page, 'focus')
    const summaryMode = focus.getByRole('combobox', { name: 'AI video summaries' })

    await expect(summaryMode).toHaveText('Hide')
    await summaryMode.click()
    await expect(page.getByRole('option', { name: 'Hide', exact: true })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Collapsed', exact: true })).toBeVisible()
    await page.getByRole('option', { name: 'Expanded', exact: true }).click()
    await expect(summaryMode).toHaveText('Expanded')
    await expect.poll(() => page.evaluate(() => {
      const store = window.$store
      return store.getters.getAiVideoSummaryMode
    })).toBe('expanded')
    const { page: relaunchedPage } = await app.relaunch()
    const relaunchedFocus = await goToSettingsSection(relaunchedPage, 'focus')
    await expect(relaunchedFocus.getByRole('combobox', { name: 'AI video summaries' })).toHaveText('Expanded')
  })

  test('edits the SponsorBlock channel whitelist shared with the player', async ({ page }) => {
    const addOns = await goToSettingsSection(page, 'add-ons')
    const channelId = 'UC0000000000000000000000'
    await page.evaluate(async id => {
      const store = window.$store
      await store.dispatch('updateUseSponsorBlock', true)
      await store.dispatch('updateSponsorBlockChannelWhitelist', [id])
    }, channelId)

    const channels = addOns.locator('.ft-input-tags-component').filter({ hasText: 'Excluded channels' })
    await expect(channels.locator('.name')).toHaveText(channelId)
    await channels.getByRole('button', { name: 'Remove' }).click()
    await expect(channels.locator('.name')).toHaveCount(0)
    expect(await page.evaluate(() => {
      const store = window.$store
      return store.getters.getSponsorBlockChannelWhitelist
    })).toEqual([])
  })

  test('loads saved SponsorBlock channel details only while the control is visible', async ({ page }) => {
    const channelId = 'UC0000000000000000000000'
    let lookups = 0
    await page.route(`**/api/v1/channels/${channelId}*`, route => {
      lookups++
      return route.fulfill({ json: { author: 'Example Channel', authorThumbnails: [{ url: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' }], tabs: [] } })
    })
    await goTo(page, 'settings')
    await page.evaluate(async id => {
      const store = window.$store
      await store.dispatch('updateBackendPreference', 'invidious')
      await store.dispatch('updateUseSponsorBlock', false)
      await store.dispatch('updateUseDeArrowTitles', false)
      await store.dispatch('updateUseDeArrowThumbnails', false)
      await store.dispatch('updateSponsorBlockChannelWhitelist', [id])
    }, channelId)

    const addOns = await goToSettingsSection(page, 'add-ons')
    const channels = addOns.locator('.ft-input-tags-component').filter({ hasText: 'Excluded channels' })
    await expect(channels).toHaveCount(0)
    // Excluded channels only affect SponsorBlock, so DeArrow alone keeps them hidden.
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateUseDeArrowTitles', true)
      await store.dispatch('updateUseDeArrowThumbnails', true)
    })
    await openAdvancedSettings(addOns)
    await expect(addOns.getByRole('textbox', { name: /^SponsorBlock API URL/i })).toBeVisible()
    await expect(channels).toHaveCount(0)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(lookups).toBe(0)

    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateUseSponsorBlock', true)
    })
    await expect(channels.locator('.name')).toHaveText('Example Channel')
    expect(lookups).toBe(1)
  })

  test('retries an unresolved SponsorBlock channel when its tags are shown again', async ({ page }) => {
    const channelId = 'UC0000000000000000000000'
    let lookups = 0
    const firstLookupFailed = page.waitForEvent('console', message => (
      message.type() === 'error' && message.text().includes('Temporary channel lookup failure')
    ))
    await page.route(`**/api/v1/channels/${channelId}*`, route => {
      lookups++
      return route.fulfill({
        json: lookups === 1
          ? { error: 'Temporary channel lookup failure' }
          : { author: 'Example Channel', authorThumbnails: [{ url: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' }], tabs: [] }
      })
    })
    await goTo(page, 'settings')
    await page.evaluate(async id => {
      const store = window.$store
      await store.dispatch('updateBackendPreference', 'invidious')
      await store.dispatch('updateUseSponsorBlock', true)
      await store.dispatch('updateSponsorBlockChannelWhitelist', [id])
    }, channelId)

    const addOns = await goToSettingsSection(page, 'add-ons')
    const channels = addOns.locator('.ft-input-tags-component').filter({ hasText: 'Excluded channels' })
    await firstLookupFailed
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
    await expect(channels.locator('.name')).toHaveText(channelId)
    const showItems = channels.getByRole('checkbox', { name: 'Show added items' })
    await expect(showItems).toBeChecked()
    await channels.locator('.pure-checkbox label').click()
    await expect(showItems).not.toBeChecked()
    await channels.locator('.pure-checkbox label').click()
    await expect(showItems).toBeChecked()
    await expect(channels.locator('.name')).toHaveText('Example Channel')
    expect(lookups).toBe(2)
  })

  test('retries a SponsorBlock lookup when tags are reopened while it is pending', async ({ page }) => {
    const channelId = 'UC0000000000000000000000'
    let lookups = 0
    let finishFirstLookup
    const firstLookupPending = new Promise(resolve => { finishFirstLookup = resolve })
    await page.route(`**/api/v1/channels/${channelId}*`, async route => {
      lookups++
      if (lookups === 1) await firstLookupPending
      await route.fulfill({
        json: lookups === 1
          ? { error: 'This channel does not exist.' }
          : { author: 'Example Channel', authorThumbnails: [{ url: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' }], tabs: [] }
      })
    })
    await goTo(page, 'settings')
    await page.evaluate(async id => {
      const store = window.$store
      await store.dispatch('updateBackendPreference', 'invidious')
      await store.dispatch('updateUseSponsorBlock', true)
      await store.dispatch('updateSponsorBlockChannelWhitelist', [id])
    }, channelId)

    const addOns = await goToSettingsSection(page, 'add-ons')
    const channels = addOns.locator('.ft-input-tags-component').filter({ hasText: 'Excluded channels' })
    await expect.poll(() => lookups).toBe(1)
    const showItems = channels.getByRole('checkbox', { name: 'Show added items' })
    await expect(showItems).toBeChecked()
    await channels.locator('.pure-checkbox label').click()
    await expect(showItems).not.toBeChecked()
    await channels.locator('.pure-checkbox label').click()
    await expect(showItems).toBeChecked()
    expect(lookups).toBe(1)
    finishFirstLookup()
    await expect(channels.locator('.name')).toHaveText('Example Channel')
    expect(lookups).toBe(2)
  })

  test('uses current backend options when a saved channel lookup finishes', async ({ page }) => {
    const channelId = 'UC0000000000000000000000'
    let lookups = 0
    let finishFirstLookup
    const firstLookupPending = new Promise(resolve => { finishFirstLookup = resolve })
    await page.route(`**/api/v1/channels/${channelId}*`, async route => {
      const lookup = ++lookups
      if (lookup === 1) await firstLookupPending
      await route.fulfill({
        json: {
          author: lookup === 1 ? 'Old Backend Channel' : 'Current Backend Channel',
          authorThumbnails: [{ url: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' }],
          tabs: []
        }
      })
    })
    await goTo(page, 'settings')
    await page.evaluate(async id => {
      const store = window.$store
      await store.dispatch('updateBackendPreference', 'invidious')
      await store.dispatch('updateBackendFallback', false)
      await store.dispatch('updateUseSponsorBlock', true)
      await store.dispatch('updateSponsorBlockChannelWhitelist', [id])
    }, channelId)

    const addOns = await goToSettingsSection(page, 'add-ons')
    const channels = addOns.locator('.ft-input-tags-component').filter({ hasText: 'Excluded channels' })
    await expect.poll(() => lookups).toBe(1)
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateBackendFallback', true)
    })
    finishFirstLookup()
    await expect(channels.locator('.name')).toHaveText('Current Backend Channel')
    expect(lookups).toBe(2)
  })

  test('stacks caption controls at narrow settings widths', async ({ page, attachScreenshot }) => {
    await page.evaluate(() => {
      localStorage.setItem('opentubex-settings-window-bounds', JSON.stringify({
        x: 40,
        y: 40,
        width: 420,
        height: 700
      }))
    })
    await goTo(page, 'settings')
    await page.locator('.settingsMenu [data-section="playback"]').click()
    await page.locator('.settingsWindow [data-settings-tab="captions"]').click()

    // The sample stays in view above the rows, and resizing its text neither resizes it nor scrolls them.
    const preview = page.locator('.captionPreview')
    const fontSize = page.getByRole('slider', { name: /Font size/ })
    const content = page.locator('.settingsContent')
    await fontSize.scrollIntoViewIfNeeded()
    await expect(preview).toBeInViewport({ ratio: 1 })
    const initialPreviewBounds = await preview.boundingBox()
    const scrollTop = await content.evaluate(element => element.scrollTop)
    expect(scrollTop).toBeGreaterThan(0)
    await fontSize.fill('400')
    await expect.poll(() => page.evaluate(() => JSON.parse(window.$store.getters.getDefaultCaptionSettings).fontScaleFactor)).toBe(4)
    expect(await preview.boundingBox()).toEqual(initialPreviewBounds)
    expect(await content.evaluate(element => element.scrollTop)).toBe(scrollTop)

    // A change made while another one is being saved keeps that one.
    const backgroundOpacity = page.getByRole('slider', { name: /Background opacity/ })
    await page.evaluate(sliders => {
      for (const [slider, value] of sliders) {
        slider.value = value
        slider.dispatchEvent(new Event('input', { bubbles: true }))
        slider.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }, [[await fontSize.elementHandle(), '200'], [await backgroundOpacity.elementHandle(), '40']])
    await expect.poll(() => page.evaluate(() => {
      const { fontScaleFactor, backgroundOpacity } = JSON.parse(window.$store.getters.getDefaultCaptionSettings)
      return { fontScaleFactor, backgroundOpacity }
    })).toEqual({ fontScaleFactor: 2, backgroundOpacity: 0.4 })

    // Each select and slider moves below its setting's name.
    const rows = page.locator('.settingsContent .settingsRow:not(.switchRow)')
    expect(await rows.evaluateAll(elements => elements.every(row => {
      const title = row.querySelector('.settingsRowTitle').getBoundingClientRect()
      return row.querySelector('.settingsRowControl').getBoundingClientRect().top >= title.bottom
    }))).toBe(true)
    await attachScreenshot('caption settings at 420px')

    const contentBounds = await page.locator('.settingsContent').boundingBox()
    expect(await page.locator('.settingsContent .settingsRowControl').evaluateAll((elements, rightEdge) => {
      return elements.every(element => element.getBoundingClientRect().right <= rightEdge + 1)
    }, contentBounds.x + contentBounds.width)).toBe(true)
  })

  test('disables automatic PiP on tab change while videos keep playing in the mini player', async ({ page }) => {
    const playback = await goToSettingsSection(page, 'player-viewing')
    const keepPlaying = playback.getByRole('checkbox', { name: /^Keep playing after leaving a video/ })
    const triggers = playback.getByRole('combobox', { name: 'Automatically enter Picture-in-Picture' })
    const onTabChange = page.getByRole('option', { name: 'When switching tabs', exact: true })

    await expect(keepPlaying).toBeChecked()
    await triggers.click()
    await expect(onTabChange).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Escape')

    await playback.locator('label.switch-label').filter({ hasText: 'Keep playing after leaving a video' }).click()
    await expect(keepPlaying).not.toBeChecked()
    await triggers.click()
    await expect(onTabChange).not.toHaveAttribute('aria-disabled')
    await onTabChange.click()
    await expect(onTabChange).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Escape')

    // While the mini player takes over, the trigger shows as off but stays saved.
    await playback.locator('label.switch-label').filter({ hasText: 'Keep playing after leaving a video' }).click()
    await expect(keepPlaying).toBeChecked()
    await triggers.click()
    await expect(onTabChange).toHaveAttribute('aria-selected', 'false')
    await page.getByRole('option', { name: 'When the window loses focus or is switched away', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getAutoPictureInPictureTriggers))
      .toEqual(expect.arrayContaining(['tab', 'blur']))
  })
})

test.describe('preferred caption language migration', () => {
  test.use({ seed: { settings: { preferredCaptionLocale: 'zh-TW' } } })

  test('persists the equivalent YouTube language code for existing users', async ({ app, page }) => {
    await expect.poll(async () => {
      const settings = latestSettings(
        readDatastore(app.userDataDir, 'settings')
      )
      return settings.preferredCaptionLocale
    }).toBe('zh-Hant')

    const playback = await goToSettingsSection(page, 'caption-appearance')
    await expect(playback.getByRole('combobox', { name: 'Preferred caption language' }))
      .toContainText('Chinese (Traditional)')
  })
})

test.describe('live chat replay visibility migration', () => {
  test.use({ seed: { settings: { hideLiveChat: true } } })

  test('preserves the old live chat visibility choice for replays', async ({ app }) => {
    await expect.poll(async () => {
      const settings = latestSettings(
        readDatastore(app.userDataDir, 'settings')
      )
      return {
        liveChat: settings.hideLiveChat,
        replay: settings.hideLiveChatReplay
      }
    }).toEqual({ liveChat: true, replay: true })
  })
})

test.describe('video description visibility migration', () => {
  test.use({ seed: { settings: { hideVideoDescription: true } } })

  test('turns Hide Video Description into the Video descriptions select', async ({ app, page }, testInfo) => {
    const focus = await goToSettingsSection(page, 'focus')
    const descriptionMode = focus.getByRole('combobox', { name: 'Video descriptions' })
    await expect(descriptionMode).toHaveText('Hide')
    await expect(focus.getByRole('checkbox', { name: 'Hide Video Description' })).toHaveCount(0)

    await descriptionMode.click()
    await page.getByRole('option', { name: 'Expanded', exact: true }).click()
    await expect(descriptionMode).toHaveText('Expanded')
    await descriptionMode.scrollIntoViewIfNeeded()
    await page.screenshot({ path: testInfo.outputPath('video-descriptions-setting.png') })
    await expect.poll(() => (
      latestSettings(readDatastore(app.userDataDir, 'settings')).videoDescriptionMode
    )).toBe('expanded')

    const { page: relaunchedPage } = await app.relaunch()
    const relaunchedFocus = await goToSettingsSection(relaunchedPage, 'focus')
    await expect(relaunchedFocus.getByRole('combobox', { name: 'Video descriptions' })).toHaveText('Expanded')
  })
})

test.describe('SponsorBlock highlight settings', () => {
  test.use({
    seed: {
      settings: {
        highlightChangedSettings: true,
        sponsorBlockHighlight: {
          color: 'Blue',
          skip: 'autoSkip'
        },
        useSponsorBlock: true
      }
    }
  })

  test('preserves the stored skip option when resetting only the color', async ({ app }) => {
    const { page } = app
    await goTo(page, 'settings')
    await page.locator('.settingsMenu [data-section="add-ons"]').click()
    await page.getByRole('button', { name: 'Segment categories', exact: true }).click()

    const highlightCategory = page.locator('.sponsorBlockCategory')
      .filter({ has: page.getByText('Highlight', { exact: true }) })
    const skipOption = highlightCategory.locator('select')

    await expect(highlightCategory.getByRole('radio', { name: 'Blue', exact: true })).toBeChecked()
    await expect(skipOption).toHaveValue('promptToSkip')
    await highlightCategory.getByRole('button', {
      name: 'Reset this setting to its default'
    }).click()
    await expect(highlightCategory.getByRole('radio', { name: 'Red', exact: true })).toBeChecked()

    await expect.poll(async () => {
      const settings = latestSettings(
        readDatastore(app.userDataDir, 'settings')
      )
      return settings.sponsorBlockHighlight
    }).toEqual({
      color: 'Red',
      skip: 'autoSkip'
    })
  })
})

test.describe('SponsorBlock category colors', () => {
  test.use({ seed: { settings: { useSponsorBlock: true } } })

  test('saves a color from the chosen palette, and a custom color only once applied', async ({ app, page }) => {
    const addOns = await goToSettingsSection(page, 'sponsor-block')
    await addOns.getByRole('button', { name: 'Segment categories', exact: true }).click()
    const sponsor = page.locator('.sponsorBlockCategory')
      .filter({ has: page.getByText('Sponsor', { exact: true }) })
    const storedSponsor = () => latestSettings(readDatastore(app.userDataDir, 'settings')).sponsorBlockSponsor

    await expect(sponsor.getByRole('radio', { name: 'Green', exact: true })).toBeChecked()
    const palette = page.getByRole('combobox', { name: 'Color palette' })
    await palette.click()
    await page.getByRole('option', { name: 'Dracula', exact: true }).click()
    await sponsor.getByRole('radio', { name: 'Dracula Pink', exact: true }).check()
    await expect.poll(storedSponsor).toEqual({ color: 'DraculaPink', skip: 'autoSkip' })

    // Closing the picker without applying keeps the palette color.
    await sponsor.getByRole('button', { name: 'Sponsor: Custom color', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Sponsor: Custom color' })
    await picker.getByRole('textbox', { name: /^Hex color/ }).fill('#123456')
    await picker.getByRole('textbox', { name: /^Hex color/ }).press('Tab')
    await page.keyboard.press('Escape')
    await expect(picker).toHaveCount(0)
    await expect(sponsor.getByRole('radio', { name: 'Dracula Pink', exact: true })).toBeChecked()

    await sponsor.getByRole('button', { name: 'Sponsor: Custom color', exact: true }).click()
    await picker.getByRole('textbox', { name: /^Hex color/ }).fill('#123456')
    await picker.getByRole('textbox', { name: /^Hex color/ }).press('Tab')
    await picker.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect.poll(storedSponsor).toEqual({ color: '#123456', skip: 'autoSkip' })
    await expect(sponsor.getByRole('radio', { checked: true })).toHaveCount(0)
  })
})
