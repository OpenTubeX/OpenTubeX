import { test, expect, expectScrollAtRenderedEnd, goTo, openInterfaceCustomizer, setWindowSize } from '../../helpers/app.mjs'

test.describe('interface customizer', () => {
  test('previews the control bar order and moves removed buttons into the player menu', async ({ page }) => {
    const customizer = await openInterfaceCustomizer(page, 'control bar')
    const preview = customizer.locator('.playerPreview')
    const previewIds = () => preview.locator('.previewRightGroup [data-preview-control]').evaluateAll(elements => (
      elements.map(element => element.dataset.previewControl).filter(id => id !== 'screenshot')
    ))
    const sectionIds = section => customizer.locator(`[data-placement-section="${section}"] .placementItem`).evaluateAll(elements => (
      elements.map(element => element.dataset.controlBarButtonId ?? element.dataset.playerMenuControlId ?? element.dataset.hiddenControlId)
    ))
    const menuIds = () => preview.locator('[data-preview-overflow-item]').evaluateAll(elements => (
      elements.map(element => element.dataset.previewOverflowItem)
    ))
    const row = id => customizer.locator(`[data-control-bar-button-id="${id}"]`)

    await expect.poll(() => sectionIds('bar')).toEqual(['chapters', 'autoplay', 'captions', 'menu', 'pictureInPicture', 'theatreMode', 'fullWindow', 'fullscreen'])
    // The chapters button sits next to the time instead.
    await expect.poll(previewIds).toEqual((await sectionIds('bar')).slice(1))
    await expect(preview.locator('[data-preview-chapters]')).toBeVisible()
    // The player menu holds every other control, so it cannot leave the control bar.
    await expect(row('menu').locator('[data-placement-action="lower"]')).toHaveCount(0)

    await row('fullscreen').getByRole('button', { name: /^Move .* up$/ }).click()
    for (const id of ['autoplay', 'pictureInPicture', 'theatreMode']) {
      await row(id).getByRole('button', { name: /to the player menu$/ }).click()
    }
    await expect.poll(previewIds).toEqual(['captions', 'menu', 'fullscreen', 'fullWindow'])

    // Removed buttons return to their place in the menu.
    await expect.poll(async () => {
      const ids = await menuIds()
      return [ids[ids.indexOf('sleepTimer') + 1], ...ids.slice(-2)]
    }).toEqual(['autoplay', 'pictureInPicture', 'theatreMode'])
    await expect.poll(async () => (await sectionIds('menu')).filter(id => ['autoplay', 'pictureInPicture', 'theatreMode'].includes(id)))
      .toEqual(['autoplay', 'pictureInPicture', 'theatreMode'])

    await customizer.locator('[data-player-menu-control-id="autoplay"]').getByRole('button', { name: 'Move Autoplay to the control bar' }).click()
    await expect(preview.locator('[data-preview-overflow-item="autoplay"]')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.$store.getters.getControlBarButtons))
      // The screenshot button keeps its place while screenshots are disabled.
      .toEqual(['chapters', 'screenshot', 'captions', 'menu', 'fullscreen', 'fullWindow', 'autoplay'])

    // Fullscreen has no menu entry, so it goes straight to the hidden controls and back.
    await row('fullscreen').getByRole('button', { name: 'Hide Fullscreen' }).click()
    await expect.poll(() => sectionIds('hidden')).toContain('fullscreen')
    await customizer.locator('[data-hidden-control-id="fullscreen"]').getByRole('button', { name: 'Move Fullscreen to the control bar' }).click()
    await expect.poll(() => sectionIds('bar')).toEqual(['chapters', 'captions', 'menu', 'fullWindow', 'autoplay', 'fullscreen'])

    // Chapters leave the time for their place in the menu.
    await row('chapters').getByRole('button', { name: 'Move Chapters to the player menu' }).click()
    await expect(preview.locator('[data-preview-chapters]')).toHaveCount(0)
    await expect(preview.locator('[data-preview-overflow-item="chapters"]')).toBeVisible()

    await customizer.getByRole('button', { name: 'Reset to defaults' }).click()
    await expect.poll(() => sectionIds('bar')).toEqual(['chapters', 'autoplay', 'captions', 'menu', 'pictureInPicture', 'theatreMode', 'fullWindow', 'fullscreen'])
    await expect(customizer.getByRole('button', { name: 'Reset to defaults' })).toBeDisabled()
  })

  test('places each control on the control bar, in the player menu or nowhere', async ({ page }) => {
    const customizer = await openInterfaceCustomizer(page, 'control bar')
    const preview = customizer.locator('.playerPreview')
    const previewItem = id => preview.locator(`[data-preview-overflow-item="${id}"]`)
    const menuRow = id => customizer.locator(`[data-player-menu-control-id="${id}"]`)
    const hiddenRow = id => customizer.locator(`[data-hidden-control-id="${id}"]`)
    const menuIds = () => customizer.locator('[data-placement-section="menu"] .placementItem').evaluateAll(elements => (
      elements.map(element => element.dataset.playerMenuControlId)
    ))
    const getter = name => page.evaluate(name => window.$store.getters[name], name)

    // Controls of features turned off in the player settings are left out, and
    // placing a control never turns its feature on or off.
    const anyRow = id => customizer.locator(`[data-control-bar-button-id="${id}"], [data-player-menu-control-id="${id}"], [data-hidden-control-id="${id}"]`)
    await expect(anyRow('lightsOff')).toHaveCount(0)
    await expect(anyRow('screenshot')).toHaveCount(0)
    await page.evaluate(() => window.$store.dispatch('updateShowLightsOffToggle', true))
    await expect(menuRow('lightsOff')).toBeVisible()
    await expect(previewItem('lightsOff')).toBeVisible()
    await menuRow('abRepeat').getByRole('button', { name: /^Hide / }).click()
    await expect(previewItem('abRepeat')).toHaveCount(0)
    await expect(hiddenRow('abRepeat')).toBeVisible()
    await expect.poll(() => getter('getHiddenPlayerMenuControls')).toEqual(['abRepeat'])
    expect(await getter('getDisableAbRepeat')).toBe(false)

    await expect(previewItem('ambientMode')).toBeVisible()
    await menuRow('ambientMode').getByRole('button', { name: 'Hide Ambient Mode' }).click()
    await expect(previewItem('ambientMode')).toHaveCount(0)
    await expect(hiddenRow('ambientMode')).toBeVisible()
    await expect.poll(() => getter('getHiddenPlayerMenuControls')).toEqual(['abRepeat', 'ambientMode'])

    // A hidden control returns to the menu before it can join the control bar.
    await menuRow('quality').getByRole('button', { name: 'Hide Resolution' }).click()
    await expect(previewItem('quality')).toHaveCount(0)
    await hiddenRow('quality').getByRole('button', { name: 'Move Resolution to the player menu' }).click()
    await menuRow('quality').getByRole('button', { name: 'Move Resolution to the control bar' }).click()
    await expect(preview.locator('.previewRightGroup [data-preview-control="quality"]')).toBeVisible()
    await expect(previewItem('quality')).toHaveCount(0)
    await expect(menuRow('quality')).toHaveCount(0)
    await expect.poll(() => getter('getHiddenPlayerMenuControls')).toEqual(['abRepeat', 'ambientMode'])
    // A control that was hidden before it joined the control bar returns to the menu.
    await page.evaluate(() => window.$store.dispatch('updateHiddenPlayerMenuControls', ['abRepeat', 'ambientMode', 'pictureInPicture']))
    await customizer.locator('[data-control-bar-button-id="pictureInPicture"]').getByRole('button', { name: 'Move Picture in Picture to the player menu' }).click()
    await expect(menuRow('pictureInPicture')).toBeVisible()
    await expect.poll(() => getter('getHiddenPlayerMenuControls')).toEqual(['abRepeat', 'ambientMode'])

    // Features that are turned off have no menu entry to place.
    await expect(customizer.locator('[data-player-menu-control-id="voiceOverTranslation"], [data-hidden-control-id="voiceOverTranslation"]')).toHaveCount(0)
    await page.evaluate(() => window.$store.dispatch('updateUseVoiceOverTranslation', true))
    await expect(menuRow('voiceOverTranslation')).toBeVisible()
    await page.evaluate(() => window.$store.dispatch('updateUseVoiceOverTranslation', false))
    await expect(menuRow('voiceOverTranslation')).toHaveCount(0)

    // Menu-only controls cannot join the control bar.
    await expect(menuRow('sleepTimer').locator('[data-placement-action="higher"]')).toHaveCount(0)

    // The menu order follows the editor, and the preview follows the menu order.
    const before = await menuIds()
    await menuRow('sleepTimer').getByRole('button', { name: /^Move .* up$/ }).click()
    const sleepIndex = before.indexOf('sleepTimer')
    const expected = before.slice()
    expected.splice(sleepIndex - 1, 2, 'sleepTimer', before[sleepIndex - 1])
    await expect.poll(menuIds).toEqual(expected)
    // The caption menu stays with the caption toggle on the control bar.
    await expect.poll(() => preview.locator('[data-preview-overflow-item]').evaluateAll(elements => (
      elements.map(element => element.dataset.previewOverflowItem).filter(id => id !== 'captions')
    ))).toEqual(expected.filter(id => ['audioTracks', 'playbackRate', 'sleepTimer', 'musicVisualizer', 'lightsOff', 'videoZoom', 'loop', 'pictureInPicture'].includes(id)))

    // Resetting restores the placement but leaves the features' own settings alone.
    await customizer.getByRole('button', { name: 'Reset to defaults' }).click()
    await expect(customizer.getByRole('button', { name: 'Reset to defaults' })).toBeDisabled()
    await expect.poll(() => getter('getHiddenPlayerMenuControls')).toEqual([])
    for (const id of ['ambientMode', 'quality', 'lightsOff', 'abRepeat']) await expect(menuRow(id)).toBeVisible()
    expect(await getter('getShowLightsOffToggle')).toBe(true)

    // Turning a feature off removes its control without moving it.
    await page.evaluate(() => window.$store.dispatch('updateDisableAbRepeat', true))
    await expect(anyRow('abRepeat')).toHaveCount(0)
    expect(await getter('getHiddenPlayerMenuControls')).toEqual([])
  })

  test('reorders the subscription tabs and keeps hidden tabs in place', async ({ page }) => {
    const customizer = await openInterfaceCustomizer(page, 'subscription tabs')
    const previewTabs = customizer.locator('[data-preview-subscription-tab]')
    const previewLabels = () => previewTabs.locator('.materialTabLabel').allTextContents()
    const row = id => customizer.locator(`[data-subscription-tab-id="${id}"]`)

    await page.evaluate(() => window.$store.dispatch('updateHideSubscriptionsShorts', true))
    await expect(row('shorts').locator('.disabledLabel')).toBeVisible()
    await expect(customizer.locator('[data-preview-subscription-tab="shorts"]')).toHaveCount(0)

    for (let step = 0; step < 4; step++) {
      await row('new').getByRole('button', { name: /^Move .* up$/ }).click()
    }
    await expect.poll(() => page.evaluate(() => window.$store.getters.getSubscriptionTabs))
      .toEqual(['new', 'videos', 'shorts', 'live', 'community', 'platforms', 'feeds'])
    await expect(previewTabs.first()).toHaveAttribute('data-preview-subscription-tab', 'new')
    const labels = await previewLabels()

    await page.locator('.settingsCloseButton').click()
    await expect(page.locator('.settingsWindow')).toBeHidden()
    await goTo(page, 'subscriptions')
    const tabs = page.locator('.subscriptionsHeader .tabs [role="tab"]')
    await expect.poll(() => tabs.locator('.tabLabel').evaluateAll(elements => elements.map(element => element.dataset.label)))
      .toEqual(labels)
    // Arrow keys follow the new order.
    const selectedIndex = await tabs.evaluateAll(elements => elements.findIndex(element => element.ariaSelected === 'true'))
    const nextTab = tabs.nth((selectedIndex + 1) % labels.length)
    await tabs.nth(selectedIndex).press('ArrowRight')
    await expect(nextTab).toBeFocused()
    await expect(nextTab).toHaveAttribute('aria-selected', 'true')
  })

  test('edits the desktop and mobile mini player controls and previews them', async ({ page }) => {
    const customizer = await openInterfaceCustomizer(page, 'mini player')
    const preview = customizer.locator('.miniPlayerPreview')
    const previewButtons = () => preview.locator('[data-preview-mini-player-control]')
      .evaluateAll(elements => elements.map(element => element.dataset.previewMiniPlayerControl))
    await expect(preview).toHaveClass(/desktop/)
    await expect.poll(previewButtons).toEqual(['volume', 'previous', 'playPause', 'next'])

    await customizer.locator('[data-mini-player-switch="title"] .switch-label').click()
    await customizer.locator('[data-mini-player-control="next"]').getByRole('button', { name: /^Remove / }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFloatingMiniPlayerControls))
      .toEqual(['title', 'volume', 'previous', 'playPause'])
    await expect(preview.locator('[data-preview-mini-player-title]')).toBeVisible()
    await expect.poll(previewButtons).toEqual(['volume', 'previous', 'playPause'])

    // The mobile bar keeps its own controls, and fits few of them in one row.
    await customizer.getByRole('tab', { name: 'Mobile', exact: true }).click()
    await expect(preview).toHaveClass(/mobile/)
    await expect(preview.locator('.previewBar')).not.toHaveClass(/singleRow/)
    await customizer.locator('[data-mini-player-switch="title"] .switch-label').click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getPhoneMiniPlayerControls))
      .toEqual(['previous', 'rewind', 'playPause', 'forward', 'next'])
    await expect(preview.locator('.previewBar')).toHaveClass(/singleRow/)
    await expect(preview.locator('[data-preview-mini-player-title]')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFloatingMiniPlayerControls))
      .toEqual(['title', 'volume', 'previous', 'playPause'])
  })

  test('restores each tab editor scroll position when switching tabs', { tag: '@scale' }, async ({ app, page }) => {
    await setWindowSize(app, page, { width: 900, height: 600 })
    const customizer = await openInterfaceCustomizer(page, 'fullscreen actions')
    const scroller = customizer.locator('.customizerEditorScroll')
    const scrollTop = () => scroller.evaluate(element => element.scrollTop)
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(scrollTop).toBeGreaterThan(0)
    const actionsTop = await scrollTop()

    await customizer.locator('[data-settings-subpage-tab="controlBar"]').click()
    await expect.poll(scrollTop).toBeLessThanOrEqual(1)
    await scroller.evaluate(element => { element.scrollTop = 40 })
    await expect.poll(scrollTop).toBeGreaterThan(30)
    const controlBarTop = await scrollTop()

    await customizer.locator('[data-settings-subpage-tab="fullscreenActions"]').click()
    await expect.poll(async () => Math.abs(await scrollTop() - actionsTop)).toBeLessThanOrEqual(1)
    await customizer.locator('[data-settings-subpage-tab="controlBar"]').click()
    await expect.poll(async () => Math.abs(await scrollTop() - controlBarTop)).toBeLessThanOrEqual(1)

    // A shortened editor clamps its stored position to the remaining content.
    await page.evaluate(() => window.$store.dispatch('updateFullscreenActions', ['queue']))
    await customizer.locator('[data-settings-subpage-tab="fullscreenActions"]').click()
    await expect.poll(() => scroller.evaluate(element => (
      element.scrollTop <= Math.max(0, element.scrollHeight - element.clientHeight) + 1
    ))).toBe(true)
    await expect.poll(scrollTop).toBeLessThan(actionsTop)
  })

  test('supports keyboard tab switching', async ({ page }) => {
    const customizer = await openInterfaceCustomizer(page, 'control bar')
    const controlBarTab = customizer.locator('[data-settings-subpage-tab="controlBar"]')
    await controlBarTab.focus()
    await page.keyboard.press('ArrowRight')
    await expect(customizer.locator('[data-settings-subpage-tab="fullscreenActions"]')).toBeFocused()
    await expect(customizer.locator('.selectedAction').first()).toBeVisible()
    await page.keyboard.press('End')
    await expect(customizer.locator('[data-settings-subpage-tab="miniPlayer"]')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(controlBarTab).toHaveAttribute('aria-selected', 'true')
    await expect(customizer.locator('.customizerPanel')).toHaveAttribute('role', 'tabpanel')

    // A customizer with one editor shows it without tabs.
    await page.locator('.settingsBackButton').click()
    const navigation = await openInterfaceCustomizer(page, 'navigation')
    await expect(navigation.locator('[data-settings-subpage-tab]')).toHaveCount(0)
    await expect(navigation.locator('.customizerPanel')).not.toHaveAttribute('role')
    await expect(navigation.locator('[data-preview-mode]')).toHaveCount(2)
  })

  test.describe('with long tab labels', () => {
    test.use({
      seed: { settings: { currentLocale: 'de-DE' } },
      // Everything else falls back to English.
      localeOverrides: {
        'de-DE': { Settings: { 'Fullscreen Actions': { Title: 'Fullscreen actions with a name too long for phones' } } }
      }
    })

    test('lists the tabs where their labels do not fit, and opens them from the list and from search', { tag: '@scale' }, async ({ page }) => {
      const longLabel = 'Fullscreen actions with a name too long for phones'
      await page.setViewportSize({ width: 1200, height: 800 })
      const customizer = (await openInterfaceCustomizer(page, 'mini player')).filter({ visible: true })
      const tabs = customizer.getByRole('tab', { name: longLabel })
      const row = customizer.getByRole('button', { name: longLabel })
      const panel = customizer.locator('.customizerPanel')
      const breadcrumb = page.locator('.settingsBreadcrumb')
      const back = page.locator('.settingsBackButton')
      await expect(tabs).toBeVisible()

      // Narrowing the window keeps the open tab and steps back to the list.
      await page.setViewportSize({ width: 360, height: 700 })
      await expect(tabs).toBeHidden()
      await expect(customizer.locator('.miniPlayerPreview')).toBeVisible()
      await expect(breadcrumb).toContainText('Mini player')
      await expect(panel).toBeFocused()
      await back.click()
      await expect(panel).toHaveCount(0)
      await expect(customizer.getByRole('button', { name: 'Mini player' })).toBeFocused()

      // The list keeps a valid scroll position when it gets room for more of its rows.
      const list = customizer.locator('.customizerTabList')
      await page.setViewportSize({ width: 360, height: 260 })
      await expect.poll(() => list.evaluate(element => {
        element.scrollTop = element.scrollHeight
        return element.scrollTop
      })).toBeGreaterThan(20)
      await page.setViewportSize({ width: 360, height: 280 })
      await expectScrollAtRenderedEnd(list)
      await page.setViewportSize({ width: 360, height: 700 })

      await row.click()
      await expect(panel).toBeFocused()
      await expect(customizer.locator('.selectedAction').first()).toBeVisible()

      // Widening shows the opened tab in the tab bar again.
      await page.setViewportSize({ width: 1200, height: 800 })
      await expect(tabs).toHaveAttribute('aria-selected', 'true')
      await expect(tabs).toBeFocused()
      await expect(breadcrumb).not.toContainText(longLabel)
      await back.click()

      // Search opens the tab, not the list.
      await page.setViewportSize({ width: 360, height: 700 })
      await back.click()
      await page.getByRole('searchbox', { name: 'Search settings' }).fill('Customize mini player')
      await page.getByRole('button', { name: 'Customize mini player', exact: true }).click()
      await expect(customizer.locator('.miniPlayerPreview')).toBeVisible()
      await expect(page.locator('.settingsSubpageContent.settingsSearchTarget')).toBeVisible()
    })
  })

  // The desktop sizes stay above the phone layout's 600px at every UI scale.
  const scrollingMenuLayouts = [
    // The labels of the customizer's tabs fit both phone sizes at every UI scale, so resizing doesn't switch to its list.
    { name: 'phone grid', size: { width: 400, height: 760 }, resized: { width: 380, height: 640 }, grid: true },
    { name: 'desktop list', size: { width: 1200, height: 800 }, resized: { width: 1050, height: 780 }, grid: false },
  ]
  for (const layout of scrollingMenuLayouts) {
    test(`scrolls the ${layout.name} player menu preview and clamps it when its range shrinks`, { tag: '@scale' }, async ({ app, page }) => {
      const phone = layout.name.startsWith('phone')
      const toggles = ['ShowSkipSilenceButton', 'ShowMusicModeToggle', 'ShowLightsOffToggle', 'ShowVolumeBoostToggle', 'ShowMonoAudioToggle']
      const setToggles = value => page.evaluate(async ({ toggles, value }) => {
        for (const toggle of toggles) await window.$store.dispatch(`update${toggle}`, value)
      }, { toggles, value })
      await setWindowSize(app, page, layout.size)
      await page.evaluate(async (grid) => {
        await window.$store.dispatch('updateUsePlayerMenuGrid', grid)
        // The full control bar keeps most entries out of the menu.
        await window.$store.dispatch('updateControlBarButtons', ['menu', 'fullscreen'])
      }, layout.grid)
      const customizer = await openInterfaceCustomizer(page, 'control bar')
      await setToggles(true)
      if (phone) await customizer.getByRole('tab', { name: 'Player menu', exact: true }).click()
      const grid = customizer.locator('.previewOverflowGrid')
      // The phone menu keeps its scrollbar visible, the desktop one hides it while idle.
      const expectScrollbarToMatchRange = () => expect.poll(() => grid.evaluate((element, phone) => {
        const scrollbar = element.querySelector(':scope > .os-scrollbar-vertical')
        if (element.scrollHeight - element.clientHeight <= 1) {
          return !scrollbar.classList.contains('os-scrollbar-visible') || scrollbar.classList.contains('os-scrollbar-unusable')
        }
        const track = scrollbar.querySelector('.os-scrollbar-track').getBoundingClientRect()
        const handle = scrollbar.querySelector('.os-scrollbar-handle').getBoundingClientRect()
        return (!phone || getComputedStyle(scrollbar).visibility === 'visible') && handle.height >= 1 &&
          Math.abs(handle.bottom - track.bottom) <= 2
      }, phone)).toBe(true)
      const scrollToEnd = async () => {
        await grid.evaluate(element => { element.scrollTop = element.scrollHeight })
        await expectScrollAtRenderedEnd(grid)
        await expectScrollbarToMatchRange()
      }

      // Like the player's menu, the entries that don't fit scroll into view.
      await expect.poll(() => grid.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(1)
      await scrollToEnd()

      await setToggles(false)
      await expectScrollAtRenderedEnd(grid)
      await expectScrollbarToMatchRange()

      await setToggles(true)
      await scrollToEnd()
      await setWindowSize(app, page, layout.resized)
      await expectScrollAtRenderedEnd(grid)
      await expectScrollbarToMatchRange()

      // The tiles take less room than the rows of the list.
      if (!layout.grid) {
        await scrollToEnd()
        await page.evaluate(() => window.$store.dispatch('updateUsePlayerMenuGrid', true))
        await expectScrollAtRenderedEnd(grid)
        await expectScrollbarToMatchRange()
      }
    })
  }
})

test.describe('interface customizer with Invidious', () => {
  test.use({
    seed: {
      settings: { backendPreference: 'invidious', defaultInvidiousInstance: 'https://invidious.test' },
      profiles: [{
        _id: 'allChannels',
        name: 'All Channels',
        bgColor: '#000000',
        textColor: '#FFFFFF',
        subscriptions: [{
          id: 'UCpreviewchannel',
          name: 'Preview Channel',
          thumbnail: 'https://yt3.ggpht.com/preview-avatar=s176-c-k-c0x00ffffff-no-rj'
        }]
      }]
    }
  })

  test('loads navigation preview avatars through the selected backend', async ({ page }) => {
    await page.route('https://invidious.test/**', route => route.fulfill({ status: 404 }))
    const customizer = await openInterfaceCustomizer(page, 'navigation')
    const avatar = customizer.locator('.previewChannel img').first()
    await expect(avatar).toHaveAttribute('src', /^https:\/\/invidious\.test\//)
  })
})
