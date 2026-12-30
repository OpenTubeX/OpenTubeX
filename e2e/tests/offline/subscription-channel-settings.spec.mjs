import {
  test,
  expect,
  expectProfileDropdownSettled,
  expectScrollAtRenderedEnd,
  goTo,
  goToSettingsSection,
  openNewWindowFromTabBar,
  waitForAppReady,
  setWindowSize,
  readDatastore, mainProfile,
} from '../../helpers/app.mjs'

const CHANNEL_ID = `UC${'0'.repeat(22)}`
const subscriptions = Array.from({ length: 18 }, (_, index) => ({
  id: `UC${String(index).padStart(22, '0')}`,
  name: index === 0 ? 'Alpha Channel' : `Channel ${String(index).padStart(2, '0')}`,
  thumbnail: '',
  ...(index === 0 ? { feedTypes: ['videos'] } : {}),
  ...(index === 1 ? { dailyVideoLimit: 1, showMembersOnly: true, showRefreshErrors: false } : {})
}))

const baseSettings = {
  currentLocale: 'en-US',
  fetchSubscriptionsAutomatically: false,
  ytDlpPlaybackAuthMode: 'browser',
  ytDlpPlaybackCookiesBrowser: 'firefox'
}
const profiles = [
  mainProfile(subscriptions),
  {
    _id: 'profile-1',
    name: 'Profile 1',
    bgColor: '#000000',
    textColor: '#FFFFFF',
    subscriptions: [subscriptions[0]]
  }
]

test.use({ seed: { settings: { ...baseSettings, uiScale: 125 }, profiles } })

test.describe('subscription settings layout', { tag: '@scale' }, () => {
  test.use({ seed: { settings: baseSettings, profiles } })

  test('subscription cards keep their controls within the card', async ({ app, page }) => {
    await page.evaluate(() => localStorage.setItem('opentubex-settings-window-bounds', JSON.stringify({ x: 40, y: 40, width: 1400, height: 900 })))
    const settings = await goToSettingsSection(page, 'channel')
    await settings.getByRole('button', { name: 'Subscription settings', exact: true }).click()
    for (const width of [1600, 480]) {
      await setWindowSize(app, page, { width, height: 1000 })
      const card = page.locator('.channelSettings').first()
      await card.scrollIntoViewIfNeeded()
      expect.soft(await card.evaluate(element => {
        const bounds = element.getBoundingClientRect()
        return [...element.querySelectorAll('.preferenceChip, .dailyVideoLimit, .togglePreference')].some(control => {
          const rect = control.getBoundingClientRect()
          return rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5 || control.scrollWidth > control.clientWidth + 1
        })
      }), `controls overflow at ${width}px`).toBe(false)
      expect(await card.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    }
  })

  test('keeps subscription popover controls within the popover', async ({ app, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await goTo(page, 'subscribedchannels')
    const alpha = page.locator('.channel', { hasText: 'Alpha Channel' })
    await alpha.getByRole('button', { name: 'Subscription settings' }).click()
    const popover = page.locator('.profileDropdown')
    for (const width of [1200, 400]) {
      await setWindowSize(app, page, { width, height: width === 1200 ? 800 : 900 })
      for (const direction of ['ltr', 'rtl']) {
        await page.evaluate(value => { document.body.dir = value }, direction)
        const overflow = await popover.evaluate(element => {
          const bounds = element.getBoundingClientRect()
          return [...element.querySelectorAll('.preferenceChip, .dailyVideoLimit, .togglePreference')].some(control => {
            const rect = control.getBoundingClientRect()
            return rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5 || control.scrollWidth > control.clientWidth + 1
          })
        })
        expect.soft(overflow, `${direction} controls overflow at ${width}px`).toBe(false)
        await expect(popover.getByRole('checkbox', { name: 'Show members-only videos' })).toBeVisible()
      }
      await page.evaluate(() => { document.body.dir = 'ltr' })
    }
    await page.evaluate(() => window.$store.dispatch('updateYtDlpPlaybackAuthMode', 'none'))
    await expect(popover.getByRole('checkbox', { name: 'Show members-only videos' })).toHaveCount(0)
    await expect(popover.getByRole('button', { name: 'Use global setting', exact: true })).toBeVisible()
  })

  test('keeps the selection toolbar fixed above its scrolling list', async ({ app, page }) => {
    await page.evaluate(() => window.$store.dispatch('updateBaseTheme', 'openTubeXDark'))
    const settings = await goToSettingsSection(page, 'channel')
    await settings.getByRole('button', { name: 'Subscription settings', exact: true }).click()
    const toolbar = page.locator('.channelSelectionToolbar')
    const scroller = page.locator('.channelSettingsScroller')
    for (const width of [1600, 480]) {
      await setWindowSize(app, page, { width, height: 1000 })
      await scroller.evaluate(element => { element.scrollTop = 0 })
      const initialBounds = await toolbar.boundingBox()
      await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
      await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
      // IntersectionObserver can round full visibility below 1 at fractional zoom.
      await expect(toolbar).toBeInViewport({ ratio: 0.999 })
      expect((await toolbar.boundingBox()).y).toBeCloseTo(initialBounds.y, 0)
      await expectScrollAtRenderedEnd(scroller)
      await toolbar.getByRole('button', { name: 'Select All' }).click()
      await expect(toolbar).toContainText(`${subscriptions.length} selected`)
      await expect(toolbar).toBeInViewport({ ratio: 0.999 })
      await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
      await expectScrollAtRenderedEnd(scroller)
      await toolbar.getByRole('button', { name: 'Select None' }).click()
      await expect(toolbar).toContainText('0 selected')
      await expectScrollAtRenderedEnd(scroller)
    }

    const scrollbar = scroller.locator(':scope > .os-scrollbar-vertical')
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
    const previousRange = await scroller.evaluate(element => element.scrollHeight - element.clientHeight)
    await setWindowSize(app, page, { width: 1600, height: 1000 })
    await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThan(previousRange)
    await expectScrollAtRenderedEnd(scroller)
    await expect(scrollbar).not.toHaveClass(/os-scrollbar-unusable/)
  })
})

test('keeps the popover and Subscription Settings manager in sync', async ({ app, page }) => {
  // Two app launches and a full edit round trip exceed the default budget when workers run in parallel.
  test.slow()
  const subscriptionSettings = await goToSettingsSection(page, 'channel')
  await subscriptionSettings.getByRole('button', { name: 'Subscription settings', exact: true }).click()
  await expect.poll(() => page.evaluate(() => {
    const scroller = document.querySelector('.channelSettingsScroller')
    return Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      scroller.scrollWidth - scroller.clientWidth
    )
  })).toBeLessThanOrEqual(1)

  const alphaSettings = page.getByRole('group', { name: 'Alpha Channel' })
  const alphaFeed = alphaSettings.getByRole('group', { name: 'Show in subscription feed', exact: true })
  const videos = alphaFeed.getByRole('checkbox', { name: 'Videos' })
  const shorts = alphaFeed.getByRole('checkbox', { name: 'Shorts' })
  await expect(videos).toHaveAttribute('aria-checked', 'true')
  await expect(shorts).toHaveAttribute('aria-checked', 'false')
  await shorts.click()
  await videos.click()
  const membersOnly = alphaSettings.getByRole('checkbox', { name: 'Show members-only videos' })
  await expect(membersOnly).not.toBeChecked()
  await alphaSettings.locator('label', { hasText: 'Show members-only videos' }).click()
  await expect(membersOnly).toBeChecked()

  await expect(alphaSettings.getByRole('button', { name: 'Use global setting', exact: true }))
    .toHaveAttribute('aria-pressed', 'true')
  // The stepper starts at one, so one step sets a limit of two.
  await alphaSettings.getByRole('button', { name: 'More videos per day', exact: true }).click()

  await expect.poll(async () => {
    const records = readDatastore(app.userDataDir, 'profiles')
    return ['allChannels', 'profile-1'].map(profileId => {
      const channel = records.find(profile => profile._id === profileId).subscriptions
        .find(subscription => subscription.id === CHANNEL_ID)
      return {
        dailyVideoLimit: channel.dailyVideoLimit,
        feedTypes: channel.feedTypes,
        showMembersOnly: channel.showMembersOnly
      }
    })
  }).toEqual([
    { dailyVideoLimit: 2, feedTypes: ['shorts'], showMembersOnly: true },
    { dailyVideoLimit: 2, feedTypes: ['shorts'], showMembersOnly: true }
  ])

  ;({ page } = await app.relaunch())
  await goTo(page, 'subscribedchannels')
  const alpha = page.locator('.channel', { hasText: 'Alpha Channel' })
  await alpha.getByRole('button', { name: 'Subscription settings' }).click()
  const popover = page.locator('.profileDropdown')
  await expect(popover).toHaveClass(/profileDropdownPositioned/)
  await expectProfileDropdownSettled(popover)
  await expect.poll(() => page.evaluate(() => (
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  ))).toBeLessThanOrEqual(1)
  const [popoverBounds, viewport] = await Promise.all([
    popover.boundingBox(),
    page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
  ])
  expect(popoverBounds.x).toBeGreaterThanOrEqual(0)
  expect(popoverBounds.y).toBeGreaterThanOrEqual(0)
  expect(popoverBounds.x + popoverBounds.width).toBeLessThanOrEqual(viewport.width + 1)
  expect(popoverBounds.y + popoverBounds.height).toBeLessThanOrEqual(viewport.height + 1)
  const popoverScroller = popover.locator('.profileDropdownScroller')
  await expect(popoverScroller).toHaveAttribute('data-overlayscrollbars-viewport')
  // Whether the popover fits depends on where the channel sits, so the
  // scrollbar only has to match the popover's own overflow.
  await expect.poll(() => popoverScroller.evaluate(element => {
    const scrollbar = element.querySelector(':scope > .os-scrollbar-vertical')
    return scrollbar.classList.contains('os-scrollbar-unusable') === (element.scrollHeight <= element.clientHeight)
  })).toBe(true)
  const popoverFeed = popover.getByRole('group', { name: 'Show in subscription feed' })
  const popoverVideos = popoverFeed.getByRole('checkbox', { name: 'Videos' })
  const popoverShorts = popoverFeed.getByRole('checkbox', { name: 'Shorts' })
  await expect(popoverVideos)
    .toHaveAttribute('aria-checked', 'false')
  await expect(popoverShorts)
    .toHaveAttribute('aria-checked', 'true')
  const popoverMembersOnly = popover.getByRole('checkbox', { name: 'Show members-only videos' })
  await expect(popoverMembersOnly).toBeChecked()
  await popover.locator('label', { hasText: 'Show members-only videos' }).click()
  await expect(popoverMembersOnly).not.toBeChecked()
  await popoverFeed.getByRole('checkbox', { name: 'Live' }).click()
  const popoverLimit = popover.locator('.dailyVideoLimitCount')
  await expect(popoverLimit).toHaveText('2')
  await expect(popoverLimit).toHaveAttribute('aria-pressed', 'true')

  await popover.getByRole('button', { name: 'Unlimited', exact: true }).click()
  await expect.poll(async () => {
    const records = readDatastore(app.userDataDir, 'profiles')
    const channel = records.find(record => record._id === 'allChannels').subscriptions
      .find(subscription => subscription.id === CHANNEL_ID)
    return {
      dailyVideoLimit: channel.dailyVideoLimit,
      showMembersOnly: channel.showMembersOnly
    }
  }).toEqual({ dailyVideoLimit: null, showMembersOnly: false })

  const reopenedSubscriptionSettings = await goToSettingsSection(page, 'channel')
  await reopenedSubscriptionSettings
    .getByRole('button', { name: 'Subscription settings', exact: true })
    .click()
  const syncedAlphaSettings = page.getByRole('group', { name: 'Alpha Channel' })
  await expect(syncedAlphaSettings.getByRole('group', { name: 'Show in subscription feed', exact: true })
    .getByRole('checkbox', { name: 'Live' })).toHaveAttribute('aria-checked', 'true')
  await expect(syncedAlphaSettings.getByRole('checkbox', { name: 'Show members-only videos' }))
    .not.toBeChecked()
  await expect(syncedAlphaSettings.getByRole('button', { name: 'Unlimited', exact: true }))
    .toHaveAttribute('aria-pressed', 'true')
})

test('changes subscription settings for selected channels', async ({ app, page }) => {
  const subscriptionSettings = await goToSettingsSection(page, 'channel')
  await subscriptionSettings.getByRole('button', { name: 'Subscription settings', exact: true }).click()

  const selectionToolbar = page.locator('.channelSelectionToolbar')
  const selectAll = selectionToolbar.getByRole('button', { name: 'Select All' })
  const selectNone = selectionToolbar.getByRole('button', { name: 'Select None' })
  await expect(selectionToolbar).toContainText('0 selected')
  await expect(page.locator('.bulkFeedTypeSettings')).toHaveCount(0)

  await selectAll.click()
  await expect(selectionToolbar).toContainText(`${subscriptions.length} selected`)
  await expect(page.getByRole('checkbox', { name: 'Alpha Channel' })).toBeChecked()
  await selectNone.click()

  // The label covers the shared checkbox's input, as for the mouse
  await page.getByRole('group', { name: 'Alpha Channel' }).locator('.channelSelectionOption label').click()
  await page.getByRole('group', { name: 'Channel 01' }).locator('.channelSelectionOption label').click()
  await expect(selectionToolbar).toContainText('2 selected')

  const bulkSettings = page.locator('.bulkFeedTypeSettings')
  const bulkFeed = bulkSettings.getByRole('group', { name: 'Show in subscription feed', exact: true })
  const bulkVideos = bulkFeed.getByRole('checkbox', { name: 'Videos' })
  const bulkShorts = bulkFeed.getByRole('checkbox', { name: 'Shorts' })
  const bulkMembersOnly = bulkSettings.getByRole('checkbox', { name: 'Show members-only videos' })
  const bulkDailyLimit = bulkSettings.locator('.dailyVideoLimit')
  await expect(bulkVideos).toHaveAttribute('aria-checked', 'true')
  await expect(bulkShorts).toHaveAttribute('aria-checked', 'mixed')
  await expect(bulkMembersOnly).toHaveAttribute('aria-checked', 'mixed')
  await expect(bulkMembersOnly).toHaveJSProperty('indeterminate', true)
  // The channels use different limits, so no option is selected.
  await expect(bulkDailyLimit.locator('[aria-pressed="true"]')).toHaveCount(0)

  await setWindowSize(app, page, { width: 375, height: 700 })
  await expect.poll(() => page.locator('.settingsContent').evaluate(element => (
    element.scrollWidth - element.clientWidth
  ))).toBeLessThanOrEqual(1)
  await bulkDailyLimit.scrollIntoViewIfNeeded()
  await expect(bulkMembersOnly).toBeVisible()
  await expect(bulkDailyLimit).toBeVisible()

  await bulkVideos.click()
  await bulkShorts.click()
  await bulkMembersOnly.focus()
  await bulkMembersOnly.press('Space')
  await expect(bulkMembersOnly).toBeChecked()
  await expect(bulkMembersOnly).toHaveJSProperty('indeterminate', false)
  await bulkSettings.locator('.membersOnlyPreference .switch-label').click()
  await expect(bulkMembersOnly).not.toBeChecked()
  await bulkMembersOnly.focus()
  await bulkMembersOnly.press('Space')
  await bulkSettings.getByRole('button', { name: 'More videos per day', exact: true }).click()
  await expect(bulkVideos).toHaveAttribute('aria-checked', 'false')
  await expect(bulkShorts).toHaveAttribute('aria-checked', 'true')
  await expect(bulkMembersOnly).toBeChecked()
  await expect(bulkMembersOnly).toHaveJSProperty('indeterminate', false)
  await expect(bulkSettings.locator('.dailyVideoLimitCount')).toHaveText('2')
  await expect(bulkSettings.locator('.dailyVideoLimitCount')).toHaveAttribute('aria-pressed', 'true')

  await expect.poll(async () => {
    const records = readDatastore(app.userDataDir, 'profiles')
    return ['allChannels', 'profile-1'].map(profileId => (
      records.find(profile => profile._id === profileId).subscriptions
        .filter(channel => [subscriptions[0].id, subscriptions[1].id].includes(channel.id))
        .sort((left, right) => left.id.localeCompare(right.id))
        .map(channel => ({
          dailyVideoLimit: channel.dailyVideoLimit,
          feedTypes: channel.feedTypes,
          showMembersOnly: channel.showMembersOnly
        }))
    ))
  }).toEqual([
    [
      { dailyVideoLimit: 2, feedTypes: ['shorts'], showMembersOnly: true },
      { dailyVideoLimit: 2, feedTypes: ['shorts', 'live', 'posts'], showMembersOnly: true }
    ],
    [
      { dailyVideoLimit: 2, feedTypes: ['shorts'], showMembersOnly: true }
    ]
  ])

  const scroller = page.locator('.channelSettingsScroller')
  const scrollbar = scroller.locator(':scope > .os-scrollbar-vertical')
  // Consume the setup scroll before clearing selection changes the header height.
  await scroller.evaluate(element => new Promise(resolve => {
    const settle = () => {
      element.removeEventListener('scroll', settle)
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    }
    element.addEventListener('scroll', settle, { once: true })
    const previous = element.scrollTop
    element.scrollTop = element.scrollHeight
    if (element.scrollTop === previous) settle()
  }))
  await expectScrollAtRenderedEnd(scroller)
  await expect(scrollbar).not.toHaveClass(/os-scrollbar-unusable/)

  await selectNone.evaluate(button => button.click())
  await expect(selectionToolbar).toContainText('0 selected')
  await expect(page.locator('.bulkFeedTypeSettings')).toHaveCount(0)
  await expectScrollAtRenderedEnd(scroller)
  await expect(scrollbar).not.toHaveClass(/os-scrollbar-unusable/)
  await setWindowSize(app, page, { width: 1600, height: 900 })
  await expectScrollAtRenderedEnd(scroller)
  await expect(page.locator('.channelSettings').last()).toBeInViewport()
})

test('does not carry a failed popover edit into a later update', async ({ app, page }) => {
  await goTo(page, 'subscribedchannels')
  const alpha = page.locator('.channel', { hasText: 'Alpha Channel' })
  await alpha.getByRole('button', { name: 'Subscription settings' }).click()
  const popover = page.locator('.profileDropdown')
  await expectProfileDropdownSettled(popover)

  await page.evaluate(() => {
    const store = window.$store
    const updateChannelSettings = store._actions.updateChannelSettings[0]
    let updateCount = 0
    store._actions.updateChannelSettings = [payload => {
      updateCount++
      if (updateCount === 1) {
        return new Promise(resolve => {
          window.resolveFirstChannelSettingsWrite = () => resolve(false)
        })
      }
      return updateChannelSettings(payload)
    }]
    window.channelSettingsUpdateCount = () => updateCount
  })

  await popover.locator('label', { hasText: 'Show members-only videos' }).click()
  await expect.poll(() => page.evaluate(() => window.channelSettingsUpdateCount())).toBe(1)

  // The stepper starts at one, so one step sets a limit of two.
  await popover.getByRole('button', { name: 'More videos per day', exact: true }).click()
  await page.evaluate(() => window.resolveFirstChannelSettingsWrite())

  await expect.poll(async () => {
    const records = readDatastore(app.userDataDir, 'profiles')
    const channel = records.find(record => record._id === 'allChannels').subscriptions
      .find(subscription => subscription.id === CHANNEL_ID)
    return {
      dailyVideoLimit: channel.dailyVideoLimit,
      showMembersOnly: channel.showMembersOnly ?? false
    }
  }).toEqual({ dailyVideoLimit: 2, showMembersOnly: false })
  await expect(page.locator('.toast', {
    hasText: 'Failed to save channel settings'
  })).toBeVisible()
})

test('reports subscription setting write failures from the settings manager', async ({ page }) => {
  const subscriptionSettings = await goToSettingsSection(page, 'channel')
  await subscriptionSettings.getByRole('button', { name: 'Subscription settings', exact: true }).click()
  const alphaSettings = page.getByRole('group', { name: 'Alpha Channel' })
  const shorts = alphaSettings.getByRole('group', { name: 'Show in subscription feed', exact: true })
    .getByRole('checkbox', { name: 'Shorts' })
  await expect(shorts).toHaveAttribute('aria-checked', 'false')

  await page.evaluate(() => { window.$store._actions.updateChannelSettings = [() => Promise.resolve(false)] })
  await shorts.click()

  await expect(page.locator('.toast', {
    hasText: 'Failed to save channel settings'
  })).toBeVisible()
  await expect(shorts).toHaveAttribute('aria-checked', 'false')
})

test.describe('with followed channels on other platforms', () => {
  const followedChannels = [
    { platform: 'twitch', id: '1001', name: 'Alpha Streamer', url: 'https://www.twitch.tv/alphastreamer', notifications: [] },
    { platform: 'kick', id: 'bravo', name: 'Bravo Streamer', url: 'https://kick.com/bravo' },
    { platform: 'odysee', id: '@charlie:1', name: 'Charlie Channel', url: 'https://odysee.com/@charlie:1' }
  ]
  test.use({ seed: { settings: { ...baseSettings, twitchLiveNotifications: false, followedChannels }, profiles } })

  test('changes the settings of channels on every platform, one at a time and together', async ({ app, page }) => {
    const settings = await goToSettingsSection(page, 'channel')
    await settings.getByRole('button', { name: 'Subscription settings', exact: true }).click()
    const chips = (container, name) => container.getByRole('group', { name: 'Notify about new uploads' }).getByRole('checkbox', { name, exact: true })
    const twitch = page.locator('.channelSettings', { hasText: 'Alpha Streamer' })
    const kick = page.locator('.channelSettings', { hasText: 'Bravo Streamer' })
    await expect(chips(twitch, 'Live')).toHaveAttribute('aria-checked', 'false')
    await expect(chips(kick, 'Live')).toHaveAttribute('aria-checked', 'true')
    await expect(chips(kick, 'Clips')).toHaveCount(0)
    // The app doesn't check Odysee for live streams
    const odysee = page.locator('.channelSettings', { hasText: 'Charlie Channel' })
    await expect(chips(odysee, 'Live')).toHaveCount(0)
    await chips(odysee, 'Videos').click()
    await expect(chips(odysee, 'Videos')).toHaveAttribute('aria-checked', 'true')
    const limit = container => container.getByRole('group', { name: 'Videos per day' })
    await expect(limit(odysee).getByRole('button', { name: 'Use global setting' })).toHaveCount(0)
    await expect(limit(odysee).getByRole('button', { name: 'Unlimited' })).toHaveAttribute('aria-pressed', 'true')
    await limit(odysee).getByRole('button', { name: 'More videos per day' }).click()
    await expect(limit(odysee).getByRole('button', { name: '2', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await chips(twitch, 'Clips').click()
    await expect(chips(twitch, 'Clips')).toHaveAttribute('aria-checked', 'true')

    for (const card of [twitch, kick, page.locator('.channelSettings', { hasText: 'Alpha Channel' })]) {
      await card.locator('.channelSelectionOption label').click()
    }
    const bulk = page.locator('.bulkFeedTypeSettings')
    const platforms = bulk.getByRole('group', { name: 'Twitch Kick', exact: true })
    await expect(chips(platforms, 'Live')).toHaveAttribute('aria-checked', 'mixed')
    await chips(platforms, 'Live').click()
    await chips(platforms, 'Videos').click()
    await expect(chips(platforms, 'Videos')).toHaveAttribute('aria-checked', 'true')
    await limit(platforms).getByRole('button', { name: '1', exact: true }).click()
    await chips(bulk.getByRole('group', { name: 'YouTube', exact: true }), 'Videos').click()

    // Each part only changes the channels it names
    await expect.poll(() => {
      const saved = readDatastore(app.userDataDir, 'settings').find(({ _id }) => _id === 'followedChannels').value
      const root = readDatastore(app.userDataDir, 'profiles').find(({ _id }) => _id === 'allChannels')
      return [...saved.map(channel => [channel.notifications, channel.dailyVideoLimit]), root.subscriptions.find(({ id }) => id === CHANNEL_ID).notificationFeedTypes]
    }).toEqual([[['live', 'videos', 'clips'], 1], [['live', 'videos'], 1], [['videos'], 2], ['videos']])
  })
})

test('shows refresh errors again for channels whose errors are hidden', async ({ page }) => {
  const subscriptionSettings = await goToSettingsSection(page, 'channel')
  await subscriptionSettings.getByRole('button', { name: 'Subscription settings', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Alpha Channel' }).getByRole('button', { name: 'Show refresh errors' })).toHaveCount(0)

  const showErrors = page.getByRole('group', { name: 'Channel 01' }).getByRole('button', { name: 'Show refresh errors' })
  await showErrors.click()
  await expect(showErrors).toHaveCount(0)
  await expect.poll(() => page.evaluate(id => window.$store.getters.getSubscribedChannelsById.get(id).showRefreshErrors, subscriptions[1].id)).toBe(true)
})

test('saves Select All members-only changes together before leaving the manager', async ({ app, page }) => {
  const settings = await goToSettingsSection(page, 'channel')
  await settings.getByRole('button', { name: 'Subscription settings', exact: true }).click()
  await page.locator('.channelSelectionToolbar').getByRole('button', { name: 'Select All' }).click()
  await page.evaluate(() => {
    window.subscriptionSettingsSaves = 0
    window.$store.subscribeAction(({ type }) => {
      if (type === 'updateChannelSettings' || type === 'batchUpdateChannelSettings') {
        window.subscriptionSettingsSaves += 1
      }
    })
  })
  const members = page.locator('.bulkFeedTypeSettings .membersOnlyPreference')
  await expect(members.getByRole('checkbox')).toHaveAttribute('aria-checked', 'mixed')
  await members.locator('.switch-label').click()
  await expect(members.getByRole('checkbox')).toBeChecked()
  await members.locator('.switch-label').click()
  await expect(members.getByRole('checkbox')).not.toBeChecked()
  await page.locator('.settingsWindow').getByRole('button', { name: 'Close', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (
    window.$store
      .getters.getProfileList.every(profile => profile.subscriptions.every(channel => (
        channel.showMembersOnly === false && channel.subscriptionSettingsUpdatedAt > 0
      )))
  ))).toBe(true)
  expect(await page.evaluate(() => window.subscriptionSettingsSaves)).toBe(2)
  ;({ page } = await app.relaunch())
  expect(await page.evaluate(() => (
    window.$store
      .getters.getProfileList.every(profile => profile.subscriptions.every(channel => channel.showMembersOnly === false))
  ))).toBe(true)
})

test('merges a pending bulk save with another window’s preferences and preserves explicit resets', async ({ app, page }) => {
  const other = await openNewWindowFromTabBar(app, page)
  await waitForAppReady(other)
  await app.electronApp.evaluate(({ ipcMain }) => {
    const handler = ipcMain._invokeHandlers.get('db-profiles')
    ipcMain.removeHandler('db-profiles')
    ipcMain.handle('db-profiles', async (event, request) => {
      if (request.action === 'batchUpdateChannelSettings') {
        await new Promise(resolve => { globalThis.releaseBulkSettingsSave = resolve })
        ipcMain.removeHandler('db-profiles')
        ipcMain.handle('db-profiles', handler)
      }
      return handler(event, request)
    })
  })
  const settings = await goToSettingsSection(page, 'channel')
  await settings.getByRole('button', { name: 'Subscription settings', exact: true }).click()
  await page.locator('.channelSelectionToolbar').getByRole('button', { name: 'Select All' }).click()
  await page.locator('.bulkFeedTypeSettings .membersOnlyPreference .switch-label').click()
  await expect.poll(() => app.electronApp.evaluate(() => typeof globalThis.releaseBulkSettingsSave)).toBe('function')
  expect(await other.evaluate(channelId => (
    window.$store.dispatch('updateChannelSettings', {
      channelId, settings: { dailyVideoLimit: 7, showMembersOnly: false }
    })
  ), CHANNEL_ID)).toBe(true)
  await app.electronApp.evaluate(() => globalThis.releaseBulkSettingsSave())
  for (const window of [page, other]) {
    await expect.poll(() => window.evaluate(channelId => (
      window.$store.getters.getProfileList
        .every(profile => profile.subscriptions.every(channel => channel.showMembersOnly === (channel.id !== channelId)) &&
          profile.subscriptions.find(channel => channel.id === channelId)?.dailyVideoLimit === 7)
    ), CHANNEL_ID)).toBe(true)
  }
  // A reset must survive the real renderer-to-main IPC boundary.
  expect(await page.evaluate(channelId => (
    window.$store.dispatch('batchUpdateChannelSettings', [
      { channelId, settings: { dailyVideoLimit: undefined } },
      { channelId: 'UC0000000000000000000001', settings: { dailyVideoLimit: null } }
    ])
  ), CHANNEL_ID)).toBe(true)
  ;({ page } = await app.relaunch())
  expect(await page.evaluate(channelId => (
    window.$store.getters.getProfileList
      .every(profile => {
        const channel = profile.subscriptions.find(channel => channel.id === channelId)
        return !Object.hasOwn(channel, 'dailyVideoLimit') && channel.showMembersOnly === false &&
          channel.feedTypes.join(',') === 'videos'
      })
  ), CHANNEL_ID)).toBe(true)
  expect(await page.evaluate(() => (
    window.$store.getters.getProfileList[0]
      .subscriptions[1].dailyVideoLimit
  ))).toBe(null)
})

test('clamps the channel list after searching', async ({ app, page }) => {
  // Tall enough for the single remaining channel to fit without scrolling
  await setWindowSize(app, page, { width: 1500, height: 1050 })
  const subscriptionSettings = await goToSettingsSection(page, 'channel')
  await subscriptionSettings.getByRole('button', { name: 'Subscription settings', exact: true }).click()

  const scroller = page.locator('.channelSettingsScroller')
  const scrollbar = scroller.locator(':scope > .os-scrollbar-vertical')
  await expect(scroller).toHaveAttribute('data-overlayscrollbars-viewport')
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await expect(scrollbar).not.toHaveClass(/os-scrollbar-unusable/)

  await page.getByLabel('Search channels').fill('Alpha Channel')
  await expect(page.locator('.channelSettings')).toHaveCount(1)
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(0)
  await expect(scrollbar).toHaveClass(/os-scrollbar-unusable/)
})

test('returns to Subscriptions at its scroll position from the profile manager', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 1500, height: 700 })
  const subscriptionSettings = await goToSettingsSection(page, 'subscription')
  const content = page.locator('.settingsContent')
  const openProfileManager = subscriptionSettings.getByRole('button', { name: 'Open profile manager', exact: true })
  await openProfileManager.scrollIntoViewIfNeeded()
  const scrollTop = await content.evaluate(element => element.scrollTop)
  expect(scrollTop).toBeGreaterThan(0)

  await openProfileManager.click()
  await expect(page.locator('.settingsBreadcrumb')).toContainText('Profile Manager')
  await page.locator('.settingsBackButton').click()

  await expect(subscriptionSettings).toBeVisible()
  await expect.poll(() => content.evaluate(element => element.scrollTop)).toBeCloseTo(scrollTop, 0)
})
