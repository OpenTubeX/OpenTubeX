import { test, expect, expectProfileDropdownSettled, goTo, readDatastore, setWindowSize, mainProfile, settleAnimations } from '../../helpers/app.mjs'
import { sendTouch } from '../../helpers/touch.mjs'

const now = Date.now()
const HOUR = 3_600_000

const CHANNELS = [
  { id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Alpha Channel' },
  { id: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'Beta Channel' },
  { id: 'UCcccccccccccccccccccccc', name: 'Gamma Channel' }
]
const [ALPHA, BETA, GAMMA] = CHANNELS.map(channel => channel.id)

function cacheEntry({ id, name }, index) {
  const timestamp = new Date(now - HOUR).toISOString()
  return {
    _id: id,
    videos: [{
      videoId: `video${index}`.padEnd(11, 'x'),
      title: `${name} upload`,
      author: name,
      authorId: id,
      published: now - (index + 2) * HOUR,
      premiereTimestamp: 0,
      viewCount: 1000,
      lengthSeconds: 120,
      liveNow: false,
      type: 'video'
    }],
    videosTimestamp: timestamp,
    shorts: [],
    shortsTimestamp: timestamp,
    liveStreams: [],
    liveStreamsTimestamp: timestamp,
    communityPosts: [],
    communityPostsTimestamp: timestamp
  }
}

function seed(settings = {}, subscriptions = CHANNELS) {
  return {
    settings: { fetchSubscriptionsAutomatically: false, ...settings },
    profiles: [mainProfile(subscriptions.map(channel => ({ ...channel, thumbnail: '' })))],
    subscriptionCache: CHANNELS.map(cacheEntry)
  }
}

const groups = page => page.getByRole('tablist', { name: 'Groups' })
const channelNames = page => page.locator('#subscribedChannelsList .channelName')
const editorChannels = editor => editor.locator('.channelPicker').getByRole('checkbox')
const storedGroups = page => page.evaluate(() => window.$store.getters.getSubscriptionGroupList)
const feedVideo = (page, title) => page.locator('#subscriptionsPanel .ft-list-video').filter({ hasText: title })

test.describe('creating subscription groups', () => {
  test.use({ seed: seed() })

  test('creates a group on the channels page that filters channels and the feed', async ({ app, page }) => {
    await goTo(page, 'subscribedchannels')
    await expect(groups(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'New Group' }).click()

    const editor = page.getByRole('dialog', { name: 'New Group' })
    await expect(editor.getByRole('textbox', { name: 'Group Name' })).toBeFocused()
    const create = editor.getByRole('button', { name: 'Create', exact: true })
    await expect(create).toBeDisabled()
    await editor.getByRole('textbox', { name: 'Group Name' }).fill('  Music  ')
    await editor.getByRole('checkbox', { name: 'Alpha Channel' }).click()
    await editor.getByRole('checkbox', { name: 'Gamma Channel' }).click()
    await expect(editor.getByText('2 selected')).toBeVisible()
    await create.click()
    await expect(editor).toBeHidden()

    // The new group is selected right away, and its tab takes the focus from the removed heading button
    await expect(groups(page).getByRole('tab', { name: 'Music' })).toHaveAttribute('aria-selected', 'true')
    await expect(groups(page).getByRole('tab', { name: 'Music' })).toBeFocused()
    await expect(channelNames(page)).toHaveText(['Alpha Channel', 'Gamma Channel'])
    expect(await storedGroups(page)).toEqual([
      { id: expect.any(String), name: 'Music', channelIds: [ALPHA, GAMMA] }
    ])

    await goTo(page, 'subscriptions')
    await expect(groups(page).getByRole('tab', { name: 'Music' })).toHaveAttribute('aria-selected', 'true')
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Gamma Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeHidden()

    await groups(page).getByRole('tab', { name: 'All' }).click()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeVisible()

    // The selection is remembered on this device
    await groups(page).getByRole('tab', { name: 'Music' }).click()
    ;({ page } = await app.relaunch())
    await goTo(page, 'subscriptions')
    await expect(groups(page).getByRole('tab', { name: 'Music' })).toHaveAttribute('aria-selected', 'true')
    await expect(feedVideo(page, 'Beta Channel upload')).toBeHidden()
  })

  test('leaves the channels most of the height on a phone turned sideways', async ({ app, page }) => {
    await goTo(page, 'subscribedchannels')
    await setWindowSize(app, page, { width: 915, height: 412 })
    await page.getByRole('button', { name: 'New Group' }).click()
    const editor = page.getByRole('dialog', { name: 'New Group' })
    const scroller = editor.locator('.promptContentScroller')
    const firstChannel = editor.getByRole('checkbox', { name: 'Alpha Channel' })

    // The fields share a row, so the first channel shows without scrolling
    await expect.poll(async () => {
      const [scrollerBox, channelBox] = await Promise.all([scroller.boundingBox(), firstChannel.boundingBox()])
      return channelBox.y + channelBox.height <= scrollerBox.y + scrollerBox.height
    }).toBe(true)
    expect(await scroller.evaluate(element => element.clientHeight >= Math.min(element.scrollHeight, innerHeight * 0.4))).toBe(true)
  })

  test('creates the first group with a channel from its subscription settings', async ({ page }) => {
    await goTo(page, 'subscribedchannels')
    const toggle = page.locator('.channel', { hasText: 'Beta Channel' }).locator('.profileDropdownToggle')
    await toggle.click()
    await expectProfileDropdownSettled(page.locator('.profileDropdown'))
    const groupList = page.locator('.profileDropdown').getByRole('group', { name: 'Groups' })
    await groupList.getByRole('button', { name: 'New Group' }).click()

    const editor = page.getByRole('dialog', { name: 'New Group' })
    await expect(page.locator('.profileDropdown')).toHaveCount(0)
    await expect(editor.getByRole('checkbox', { name: 'Beta Channel' })).toHaveAttribute('aria-checked', 'true')
    await editor.getByRole('textbox', { name: 'Group Name' }).fill('Music')
    await editor.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(editor).toBeHidden()
    await expect(toggle).toBeFocused()

    // The list stays unfiltered, as the group was made for this channel
    await expect(groups(page).getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
    expect(await storedGroups(page)).toEqual([{ id: expect.any(String), name: 'Music', channelIds: [BETA] }])

    // Phones open the editor once the bottom sheet has closed
    await page.setViewportSize({ width: 375, height: 812 })
    await page.locator('.channel', { hasText: 'Gamma Channel' }).locator('.profileDropdownToggle').click()
    const sheet = page.getByRole('dialog', { name: 'Subscription settings', exact: true })
    await sheet.getByRole('group', { name: 'Groups' }).getByRole('button', { name: 'New Group' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(editor.getByRole('checkbox', { name: 'Gamma Channel' })).toHaveAttribute('aria-checked', 'true')
    await expect(editor.getByRole('checkbox', { name: 'Beta Channel' })).toHaveAttribute('aria-checked', 'false')
  })
})

test.describe('saving subscription groups', () => {
  test.use({ seed: seed() })

  test('keeps the editor open when the group cannot be saved', async ({ page }) => {
    await page.evaluate(() => { window.$store._actions.updateSubscriptionGroups = [() => Promise.resolve(false)] })
    await goTo(page, 'subscribedchannels')
    await page.getByRole('button', { name: 'New Group' }).click()

    const editor = page.getByRole('dialog', { name: 'New Group' })
    await editor.getByRole('textbox', { name: 'Group Name' }).fill('Music')
    await editor.getByRole('checkbox', { name: 'Alpha Channel' }).click()
    await editor.getByRole('button', { name: 'Create', exact: true }).click()

    await expect(page.getByText('The group could not be saved.')).toBeVisible()
    await expect(editor).toBeVisible()
    await expect(editor.getByRole('textbox', { name: 'Group Name' })).toHaveValue('Music')
    await expect(editor.getByRole('checkbox', { name: 'Alpha Channel' })).toHaveAttribute('aria-checked', 'true')
  })

  test.describe('with an empty profile', () => {
    test.use({
      seed: {
        ...seed(),
        profiles: [
          ...seed().profiles,
          { _id: 'empty-profile', name: 'Empty Profile', bgColor: '#000000', textColor: '#FFFFFF', subscriptions: [] }
        ]
      }
    })

    test('can still create groups from every subscription', async ({ page }) => {
      await page.evaluate(() => window.$store.dispatch('updateActiveProfile', 'empty-profile'))
      await goTo(page, 'subscribedchannels')
      await expect(page.getByText('Your channel list is currently empty.')).toBeVisible()
      await page.getByRole('button', { name: 'New Group' }).click()
      await expect(editorChannels(page.getByRole('dialog', { name: 'New Group' })))
        .toHaveText(['Alpha Channel', 'Beta Channel', 'Gamma Channel'])
    })
  })
})

test.describe('picking channels for a group', () => {
  const MANY_CHANNELS = Array.from({ length: 60 }, (_, index) => ({
    id: `UC${String(index).padStart(22, '0')}`,
    name: `Channel ${index}`
  }))
  test.use({ seed: seed({}, MANY_CHANNELS) })

  test('keeps the channel picker scroll range valid while searching', { tag: '@scale' }, async ({ page }) => {
    await goTo(page, 'subscribedchannels')
    await page.getByRole('button', { name: 'New Group' }).click()

    const editor = page.getByRole('dialog', { name: 'New Group' })
    const scroller = editor.locator('.promptContentScroller')
    await expect(scroller).toHaveAttribute('data-overlayscrollbars-viewport')
    // The name and search fields stay outside the scrolling channel list.
    await expect(scroller.getByRole('textbox', { name: 'Group Name' })).toHaveCount(0)
    await expect(scroller.getByRole('searchbox')).toHaveCount(0)
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)

    await editor.getByRole('searchbox', { name: 'Search Channels' }).fill('Channel 59')
    await expect(editorChannels(editor)).toHaveCount(1)
    await expect.poll(() => scroller.evaluate(element => ({
      scrollTop: element.scrollTop,
      overflows: element.scrollHeight > element.clientHeight + 1
    }))).toEqual({ scrollTop: 0, overflows: false })
  })
})

test.describe('picking from many channels', () => {
  const MANY_CHANNELS = Array.from({ length: 250 }, (_, index) => ({
    id: `UC${String(index).padStart(22, '0')}`,
    name: `Channel ${String(index).padStart(3, '0')}`
  }))
  test.use({ seed: seed({}, MANY_CHANNELS) })

  test('only mounts the channels of the loaded pages', { tag: '@performance' }, async ({ page }) => {
    await goTo(page, 'subscribedchannels')
    await page.getByRole('button', { name: 'New Group' }).click()

    const editor = page.getByRole('dialog', { name: 'New Group' })
    const checkboxes = editorChannels(editor)
    await expect(checkboxes).toHaveCount(100)
    await expect(checkboxes.last()).toHaveText('Channel 099')

    const scroller = editor.locator('.promptContentScroller')
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect(checkboxes).toHaveCount(200)

    // Searching covers the channels past the loaded pages.
    await editor.getByRole('searchbox', { name: 'Search Channels' }).fill('Channel 249')
    await expect(checkboxes).toHaveText(['Channel 249'])
    await checkboxes.click()
    await editor.getByRole('searchbox', { name: 'Search Channels' }).fill('')
    await expect(checkboxes).toHaveCount(100)
    await expect(editor.getByText('1 selected')).toBeVisible()

    await editor.getByRole('textbox', { name: 'Group Name' }).fill('Music')
    await editor.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(editor).toBeHidden()
    expect(await storedGroups(page)).toEqual([
      { id: expect.any(String), name: 'Music', channelIds: [MANY_CHANNELS[249].id] }
    ])
  })

  test.describe('without automatic loading', () => {
    test.use({ seed: seed({ generalAutoLoadMorePaginatedItemsEnabled: false }, MANY_CHANNELS) })

    test('keeps focus in the editor when loading more channels by hand', async ({ page }) => {
      await goTo(page, 'subscribedchannels')
      await page.getByRole('button', { name: 'New Group' }).click()

      const editor = page.getByRole('dialog', { name: 'New Group' })
      await expect(editorChannels(editor)).toHaveCount(100)
      const loadMore = editor.getByRole('button', { name: 'Load More Channels' })
      await loadMore.focus()
      await page.keyboard.press('Enter')
      await expect(editorChannels(editor)).toHaveCount(200)
      await expect(editor.getByRole('checkbox', { name: 'Channel 100' })).toBeFocused()

      // The next page's button replaces the one the dialog had when it opened.
      await editor.getByRole('textbox', { name: 'Group Name' }).fill('Music')
      await editor.getByRole('button', { name: 'Create' }).focus()
      await page.keyboard.press('ArrowLeft')
      await expect(loadMore).toBeFocused()
    })
  })
})

test.describe('custom order across pages', () => {
  const MANY_CHANNELS = Array.from({ length: 60 }, (_, index) => ({
    id: `UC${String(index).padStart(22, '0')}`,
    name: `Channel ${index}`
  }))
  test.use({ seed: seed({ subscribedChannelsSortBy: 'custom' }, MANY_CHANNELS) })

  test('keeps a channel moved past the loaded page rendered and focused', async ({ page }) => {
    await goTo(page, 'subscribedchannels')
    await expect(channelNames(page)).toHaveCount(50)

    const handle = page.locator('#subscribedChannelsList .channel')
      .filter({ has: page.locator('.channelName', { hasText: /^\s*Channel 0\s*$/ }) })
      .getByRole('button', { name: 'Drag or use the arrow keys to reorder' })
    await handle.focus()
    await page.keyboard.press('End')
    await expect(channelNames(page).last()).toHaveText('Channel 0')
    await expect(handle).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(channelNames(page).nth(-2)).toHaveText('Channel 0')
    await expect(handle).toBeFocused()
  })
})

test.describe('editing subscription groups', () => {
  test.use({
    seed: seed({
      subscriptionGroups: [
        { id: 'music', name: 'Music', channelIds: [ALPHA, GAMMA, 'UCnotsubscribedhere00000'] },
        { id: 'empty', name: 'Empty', channelIds: [] }
      ]
    })
  })

  test('renames a group, changes its channels and deletes it', async ({ page }) => {
    await goTo(page, 'subscribedchannels')
    await expect(groups(page).getByRole('tab')).toHaveText(['All', 'Empty', 'Music', 'Ungrouped'])
    await expect(page.getByRole('button', { name: 'Edit Group' })).toHaveCount(0)

    await groups(page).getByRole('tab', { name: 'Empty' }).click()
    await expect(page.getByText('This group has no channels in the current profile.')).toBeVisible()

    await groups(page).getByRole('tab', { name: 'Music' }).click()
    await page.getByRole('button', { name: 'Edit Group' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit Group' })
    // Members come first
    await expect(editorChannels(editor)).toHaveText(['Alpha Channel', 'Gamma Channel', 'Beta Channel'])
    await expect(editor.getByText('2 selected')).toBeVisible()
    await editor.getByRole('textbox', { name: 'Group Name' }).fill('Songs')
    await editor.locator('summary').filter({ hasText: 'Group icon' }).click()
    await editor.getByRole('textbox', { name: 'Custom emoji' }).fill('🎸')
    await editor.getByRole('checkbox', { name: 'Alpha Channel' }).click()
    await editor.getByRole('checkbox', { name: 'Beta Channel' }).click()
    await editor.getByRole('button', { name: 'Save' }).click()
    await expect(editor).toBeHidden()

    await expect(groups(page).getByRole('tab')).toHaveText(['All', 'Empty', '🎸Songs', 'Ungrouped'])
    await expect(channelNames(page)).toHaveText(['Beta Channel', 'Gamma Channel'])
    // Channels this device isn't subscribed to stay in the group for other devices
    expect((await storedGroups(page)).find(group => group.id === 'music')).toEqual({
      id: 'music',
      name: 'Songs',
      channelIds: [GAMMA, 'UCnotsubscribedhere00000', BETA],
      icon: { type: 'emoji', value: '🎸' }
    })

    await page.getByRole('button', { name: 'Edit Group' }).click()
    await editor.getByRole('button', { name: 'Delete Group' }).click()
    const confirmation = page.getByRole('dialog', { name: 'Delete Group', exact: true })
    await expect(confirmation).toContainText('Delete the group "Songs"? Its channels stay subscribed.')
    await confirmation.getByRole('button', { name: 'Yes, Delete' }).click()
    await expect(editor).toBeHidden()
    await expect(groups(page).getByRole('tab')).toHaveText(['All', 'Empty', 'Ungrouped'])
    await expect(groups(page).getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
    // The edit button went with the group, so All takes its focus
    await expect(groups(page).getByRole('tab', { name: 'All' })).toBeFocused()
    await expect(channelNames(page)).toHaveText(['Alpha Channel', 'Beta Channel', 'Gamma Channel'])

    // Without groups, the heading button takes the focus of the removed bar
    await groups(page).getByRole('tab', { name: 'Empty' }).click()
    await page.getByRole('button', { name: 'Edit Group' }).click()
    await editor.getByRole('button', { name: 'Delete Group' }).click()
    await confirmation.getByRole('button', { name: 'Yes, Delete' }).click()
    await expect(groups(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New Group' })).toBeFocused()
  })

  test('pins a group to the navigation, which opens the subscriptions with that group', async ({ page }) => {
    await goTo(page, 'subscriptions')
    await groups(page).getByRole('tab', { name: 'Music' }).click()
    await page.getByRole('button', { name: 'Pin to Navigation', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Unpin from Navigation', exact: true })).toHaveAttribute('aria-pressed', 'true')
    const pinned = page.locator('.sideNav .pinnedSubscriptionGroups .navChannel')
    await expect(pinned).toHaveCount(1)
    await expect(pinned).toHaveAttribute('title', 'Music')
    // Every pinned group links to the subscriptions, so only the shown group's pin is active
    await expect(pinned).toContainClass('router-link-active')
    await expect(pinned).toHaveAttribute('aria-current', 'page')
    await groups(page).getByRole('tab', { name: 'All' }).click()
    await expect(pinned).not.toContainClass('router-link-active')
    await expect(pinned).not.toHaveAttribute('aria-current')
    await expect(feedVideo(page, 'Beta Channel upload')).toBeVisible()

    // The group leaves the address once selected, so its pin selects it again on the same page
    await pinned.click()
    await expect(groups(page).getByRole('tab', { name: 'Music' })).toHaveAttribute('aria-selected', 'true')
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeHidden()
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/subscriptions')
    await groups(page).getByRole('tab', { name: 'All' }).click()
    await goTo(page, 'history')
    await pinned.click()
    await expect(groups(page).getByRole('tab', { name: 'Music' })).toHaveAttribute('aria-selected', 'true')
    await expect(feedVideo(page, 'Beta Channel upload')).toBeHidden()

    // Deleting the group unpins it
    await page.evaluate(() => window.$store.dispatch('deleteSubscriptionGroup', 'music'))
    await expect(pinned).toHaveCount(0)
    expect(await page.evaluate(() => window.$store.getters.getPinnedSubscriptionGroupIds)).toEqual([])
  })

  test('keeps the editor open when the group cannot be deleted', async ({ page }) => {
    await page.evaluate(() => { window.$store._actions.updateSubscriptionGroups = [() => Promise.resolve(false)] })
    await goTo(page, 'subscribedchannels')
    await groups(page).getByRole('tab', { name: 'Music' }).click()
    await page.getByRole('button', { name: 'Edit Group' }).click()

    const editor = page.getByRole('dialog', { name: 'Edit Group' })
    await editor.getByRole('button', { name: 'Delete Group' }).click()
    await page.getByRole('dialog', { name: 'Delete Group', exact: true })
      .getByRole('button', { name: 'Yes, Delete' }).click()

    await expect(page.getByText('The group could not be deleted.')).toBeVisible()
    await expect(editor).toBeVisible()
    await expect(editor.getByRole('button', { name: 'Delete Group' })).toBeFocused()
    await expect(groups(page).getByRole('tab', { name: 'Music' })).toHaveAttribute('aria-selected', 'true')
  })

  test('reports a group membership that cannot be saved', async ({ page }) => {
    await page.evaluate(() => { window.$store._actions.updateSubscriptionGroups = [() => Promise.resolve(false)] })
    await goTo(page, 'subscribedchannels')
    await page.locator('.channel', { hasText: 'Beta Channel' }).locator('.profileDropdownToggle').click()
    await expectProfileDropdownSettled(page.locator('.profileDropdown'))
    const music = page.locator('.profileDropdown').getByRole('group', { name: 'Groups' }).getByRole('checkbox', { name: 'Music' })
    await music.click()
    await expect(page.getByText('The group could not be saved.')).toBeVisible()
    await expect(music).toHaveAttribute('aria-checked', 'false')
  })

  test('switches groups with the arrow keys', async ({ page }) => {
    await goTo(page, 'subscriptions')
    const tabs = groups(page).getByRole('tab')
    await tabs.first().focus()
    await page.keyboard.press('ArrowRight')
    await expect(tabs.nth(1)).toBeFocused()
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('This group has no channels in the current profile.')).toBeVisible()
    await page.keyboard.press('End')
    await expect(groups(page).getByRole('tab', { name: 'Ungrouped' })).toBeFocused()
    // Only the channels that are in no group
    await expect(feedVideo(page, 'Beta Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeHidden()
    await page.keyboard.press('ArrowLeft')
    await expect(groups(page).getByRole('tab', { name: 'Music' })).toBeFocused()
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeHidden()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowRight')
    await expect(groups(page).getByRole('tab', { name: 'All' })).toBeFocused()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeVisible()

    // Alt+Left and Alt+Right stay with back and forward navigation
    await page.keyboard.press('Alt+ArrowRight')
    await expect(groups(page).getByRole('tab', { name: 'All' })).toBeFocused()
    await expect(groups(page).getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
  })

  test('adds a channel to a group from its subscription settings', async ({ page }) => {
    await goTo(page, 'subscribedchannels')
    await page.locator('.channel', { hasText: 'Beta Channel' }).locator('.profileDropdownToggle').click()

    const dropdown = page.locator('.profileDropdown')
    await expectProfileDropdownSettled(dropdown)
    const groupList = dropdown.getByRole('group', { name: 'Groups' })
    await expect(groupList.getByRole('checkbox')).toHaveText(['Empty', 'Music'])
    const music = groupList.getByRole('checkbox', { name: 'Music' })
    await expect(music).toHaveAttribute('aria-checked', 'false')
    await music.click()
    await expect(music).toHaveAttribute('aria-checked', 'true')
    await expect.poll(async () => (await storedGroups(page)).find(group => group.id === 'music').channelIds)
      .toEqual([ALPHA, GAMMA, 'UCnotsubscribedhere00000', BETA])
    await music.press('Space')
    await expect(music).toHaveAttribute('aria-checked', 'false')
    await expect.poll(async () => (await storedGroups(page)).find(group => group.id === 'music').channelIds)
      .toEqual([ALPHA, GAMMA, 'UCnotsubscribedhere00000'])
  })

  test('phones show the subscription settings in a bottom sheet that stays open while toggling', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await goTo(page, 'subscribedchannels')
    await page.locator('.channel', { hasText: 'Beta Channel' }).locator('.profileDropdownToggle').click()

    const sheet = page.getByRole('dialog', { name: 'Subscription settings', exact: true })
    await expect(sheet).toHaveClass(/bottomSheet/)
    await expect(sheet.locator('.profileDropdown')).toHaveCSS('position', 'static')
    const music = sheet.getByRole('group', { name: 'Groups' }).getByRole('checkbox', { name: 'Music' })
    await music.click()
    await expect(music).toHaveAttribute('aria-checked', 'true')
    await expect(sheet).toBeVisible()
    await expect.poll(async () => (await storedGroups(page)).find(group => group.id === 'music').channelIds)
      .toContain(BETA)

    // The drag handle is the sheet's only close button.
    await expect(sheet.getByRole('button', { name: 'Close', exact: true })).toHaveClass(/bottomSheetHandle/)
    await sheet.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page.locator('.profileDropdown')).toHaveCount(0)

    // Like the app's other bottom sheets, it closes when dragged down by its handle.
    await page.locator('.channel', { hasText: 'Beta Channel' }).locator('.profileDropdownToggle').click()
    // Measure the handle where the entrance animation leaves it.
    await settleAnimations(sheet.locator('.bottomSheet'))
    const handle = await sheet.locator('.bottomSheetHandle').boundingBox()
    const session = await page.context().newCDPSession(page)
    try {
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
      const point = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }
      await sendTouch(session, 'touchStart', point)
      for (let step = 1; step <= 5; step++) {
        await sendTouch(session, 'touchMove', { x: point.x, y: point.y + step * 20 })
      }
      await sendTouch(session, 'touchEnd')
    } finally {
      await session.detach()
    }
    await expect(sheet).toHaveCount(0)
    await expect(page.locator('.profileDropdown')).toHaveCount(0)
    await expect(page.locator('dialog:modal')).toHaveCount(0)
  })
})

test.describe('managing channels in the list view', () => {
  test.use({ seed: seed({ subscriptionGroups: [{ id: 'music', name: 'Music', channelIds: [ALPHA] }] }) })

  test('adds selected channels to a group and unsubscribes from them after a confirmation', async ({ app, page }) => {
    await goTo(page, 'subscribedchannels')
    await page.getByRole('button', { name: 'List view' }).click()
    const row = name => page.locator('#subscribedChannelsList .channel', { hasText: name })
    // The label covers the shared checkbox's input, as for the mouse
    const checkbox = name => row(name).locator('.selectionCheckbox label')
    await expect(row('Alpha Channel').locator('.groupChip')).toHaveText(['Music'])
    await expect(row('Beta Channel').locator('.groupChip')).toHaveText(['Ungrouped'])

    // Shift+click selects the channels in between too
    await checkbox('Alpha Channel').click()
    await checkbox('Gamma Channel').click({ modifiers: ['Shift'] })
    const bulkBar = page.getByRole('toolbar', { name: '3 selected' })
    await expect(bulkBar).toBeVisible()
    await checkbox('Alpha Channel').click()
    await expect(page.getByRole('toolbar', { name: '2 selected' })).toBeVisible()

    await page.getByRole('toolbar').getByRole('button', { name: 'Groups' }).click()
    const groupsDialog = page.getByRole('dialog', { name: 'Add to Group' })
    await groupsDialog.getByRole('checkbox', { name: 'Music' }).click()
    await expect.poll(() => storedGroups(page)).toEqual([{ id: 'music', name: 'Music', channelIds: [ALPHA, BETA, GAMMA] }])
    await groupsDialog.getByRole('button', { name: 'Close' }).click()
    // The channels could have left the shown group, so they don't stay selected out of sight
    await expect(page.getByRole('toolbar')).toHaveCount(0)

    await groups(page).getByRole('tab', { name: 'Ungrouped' }).click()
    await expect(page.getByText('Every channel in the current profile is in a group.')).toBeVisible()
    await groups(page).getByRole('tab', { name: 'All' }).click()

    // Selections outside the search stay, and the confirmation counts them
    await checkbox('Alpha Channel').click()
    await checkbox('Gamma Channel').click()
    await page.getByRole('button', { name: 'Search Channels' }).click()
    await page.getByRole('searchbox', { name: 'Search Channels' }).fill('Alpha')
    await expect(channelNames(page)).toHaveText(['Alpha Channel'])
    await page.getByRole('toolbar').getByRole('button', { name: 'Unsubscribe' }).click()
    const confirmation = page.getByRole('dialog', { name: 'Unsubscribe', exact: true })
    await expect(confirmation).toContainText('Unsubscribe from 2 channels?')
    await expect(confirmation).toContainText("1 of them isn't shown with the current search, filter or group.")
    await confirmation.getByRole('button', { name: 'Unsubscribe' }).click()

    await expect.poll(() => readDatastore(app.userDataDir, 'profiles').find(record => record._id === 'allChannels').subscriptions.map(channel => channel.id)).toEqual([BETA])
    await expect(page.getByRole('toolbar')).toHaveCount(0)
  })
})

test.describe('subscription groups with automatic fetching', () => {
  test.use({
    seed: seed({
      fetchSubscriptionsAutomatically: true,
      subscriptionGroups: [{ id: 'empty', name: 'Empty', channelIds: [] }]
    })
  })

  test('selecting a group without channels does not refresh the whole profile', async ({ page }) => {
    await goTo(page, 'subscriptions')
    await expect.poll(() => page.evaluate(() => window.$store.getters.getSubscriptionFeedRefreshInProgress)).toBe(false)
    await page.evaluate(() => {
      window.subscriptionRefreshStarted = false
      window.$store.watch(
        (_state, getters) => getters.getSubscriptionFeedRefreshInProgress,
        inProgress => { if (inProgress) window.subscriptionRefreshStarted = true }
      )
    })

    await groups(page).getByRole('tab', { name: 'Empty' }).click()
    await expect(page.getByText('This group has no channels in the current profile.')).toBeVisible()
    // A refresh would start from the watchers of this update, before the next frames
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(await page.evaluate(() => window.subscriptionRefreshStarted)).toBe(false)
  })
})

test.describe('subscription groups in the tabbed New feed', () => {
  test.use({
    seed: seed({
      newSubscriptionFeedView: 'tabbed',
      subscriptionGroups: [{ id: 'music', name: 'Music', channelIds: [ALPHA] }]
    })
  })

  test('share the row of the New feed tabs while they fit beside them @scale', async ({ app, page }) => {
    // Room for All, Music and Ungrouped beside the centered tabs, also at 125% UI Scale
    await setWindowSize(app, page, { width: 1900, height: 820 })
    await goTo(page, 'subscriptions')
    await page.locator('[data-subscription-feed-tab="all"]').click()
    const header = page.locator('.subscriptionsHeader')
    const tabs = page.getByRole('tablist', { name: 'New content tabs' })
    const groupBar = page.locator('.subscriptionGroups')
    await expect(groups(page).getByRole('tab')).toHaveText(['All', 'Music', 'Ungrouped'])

    const bounds = () => Promise.all([header, tabs, groupBar].map(locator => locator.boundingBox()))
    await expect.poll(async () => {
      const [headerBounds, tabsBounds, groupsBounds] = await bounds()
      return groupsBounds.x + groupsBounds.width <= tabsBounds.x &&
        Math.abs(groupsBounds.y + groupsBounds.height / 2 - (tabsBounds.y + tabsBounds.height / 2)) < 1 &&
        Math.abs(tabsBounds.x + tabsBounds.width / 2 - (headerBounds.x + headerBounds.width / 2)) < 1
    }).toBe(true)

    // Without room beside the centered tabs, they move below them
    await setWindowSize(app, page, { width: 760, height: 700 })
    await expect.poll(async () => {
      const [, tabsBounds, groupsBounds] = await bounds()
      return groupsBounds.y >= tabsBounds.y + tabsBounds.height
    }).toBe(true)
  })
})

test.describe('custom channel order', () => {
  test.use({
    seed: seed({
      subscribedChannelsSortBy: 'custom',
      subscriptionGroups: [{ id: 'odd', name: 'Odd', channelIds: [ALPHA, GAMMA] }]
    })
  })

  const handleOf = (page, name) => page.locator('#subscribedChannelsList .channel', { hasText: name })
    .getByRole('button', { name: 'Drag or use the arrow keys to reorder' })
  const sideNavChannels = page => page.locator('.sideNav .navChannel.channelLink')
    .evaluateAll(links => links.map(link => link.title))

  test('reorders channels by keyboard and drag and drop, and the side navigation follows', async ({ app, page }) => {
    await goTo(page, 'subscribedchannels')
    // Channels without a saved position start by name
    await expect(channelNames(page)).toHaveText(['Alpha Channel', 'Beta Channel', 'Gamma Channel'])

    await handleOf(page, 'Gamma Channel').focus()
    await page.keyboard.press('ArrowUp')
    await expect(channelNames(page)).toHaveText(['Alpha Channel', 'Gamma Channel', 'Beta Channel'])
    await expect(handleOf(page, 'Gamma Channel')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(channelNames(page)).toHaveText(['Gamma Channel', 'Alpha Channel', 'Beta Channel'])
    await expect.poll(() => page.evaluate(() => window.$store.getters.getSubscribedChannelsCustomOrder))
      .toEqual([GAMMA, ALPHA, BETA])
    await expect.poll(() => sideNavChannels(page)).toEqual(['Gamma Channel', 'Alpha Channel', 'Beta Channel'])

    await handleOf(page, 'Beta Channel').dragTo(handleOf(page, 'Gamma Channel'))
    await expect(channelNames(page)).toHaveText(['Beta Channel', 'Gamma Channel', 'Alpha Channel'])
    await expect.poll(() => page.evaluate(() => window.$store.getters.getSubscribedChannelsCustomOrder))
      .toEqual([BETA, GAMMA, ALPHA])

    // Moving within a group keeps the position of the channels it hides
    await groups(page).getByRole('tab', { name: 'Odd' }).click()
    await expect(channelNames(page)).toHaveText(['Gamma Channel', 'Alpha Channel'])
    await handleOf(page, 'Alpha Channel').focus()
    await page.keyboard.press('ArrowUp')
    await expect(channelNames(page)).toHaveText(['Alpha Channel', 'Gamma Channel'])
    await expect.poll(() => page.evaluate(() => window.$store.getters.getSubscribedChannelsCustomOrder))
      .toEqual([BETA, ALPHA, GAMMA])

    // Reordering is unavailable while the list is filtered or sorted by name
    await page.getByRole('button', { name: 'Search Channels' }).click()
    await page.getByRole('searchbox', { name: 'Search Channels' }).fill('Channel')
    await expect(page.locator('#subscribedChannelsList .grabBar')).toHaveCount(0)
    await page.getByRole('searchbox', { name: 'Search Channels' }).fill('')
    await expect(page.locator('#subscribedChannelsList .grabBar')).toHaveCount(2)
    await page.getByRole('combobox', { name: 'Sort By' }).click()
    await page.getByRole('option', { name: 'A-Z' }).click()
    await expect(page.locator('#subscribedChannelsList .grabBar')).toHaveCount(0)
    await expect(channelNames(page)).toHaveText(['Alpha Channel', 'Gamma Channel'])
    await expect.poll(() => sideNavChannels(page)).toEqual(['Alpha Channel', 'Beta Channel', 'Gamma Channel'])

    await page.getByRole('combobox', { name: 'Sort By' }).click()
    await page.getByRole('option', { name: 'Custom' }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getSubscribedChannelsSortBy)).toBe('custom')
    ;({ page } = await app.relaunch())
    await goTo(page, 'subscribedchannels')
    await groups(page).getByRole('tab', { name: 'All' }).click()
    await expect(channelNames(page)).toHaveText(['Beta Channel', 'Alpha Channel', 'Gamma Channel'])
  })
})

test.describe('subscription group bar layout', () => {
  test.use({
    seed: seed({
      subscriptionGroups: ['Music', 'Gaming', 'Programming', 'Cooking', 'Travel', 'Science', 'History'].map(name => ({
        id: name.toLowerCase(),
        name,
        channelIds: [ALPHA]
      }))
    })
  })

  test('wraps groups and their actions within the bar', { tag: '@scale' }, async ({ app, page }) => {
    await setWindowSize(app, page, { width: 520, height: 820 })
    await goTo(page, 'subscribedchannels')
    await groups(page).getByRole('tab', { name: 'Science' }).click()

    const barLocator = page.locator('.ftGroupBar')
    const actionsLocator = barLocator.locator('.groupActions')
    await expect(barLocator).toBeVisible()
    await expect(actionsLocator).toBeVisible()
    const bar = await barLocator.boundingBox()
    const tabs = await groups(page).getByRole('tab').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()))
    const actions = await actionsLocator.boundingBox()
    const lastTab = tabs.at(-1)
    expect(lastTab.y).toBeGreaterThan(tabs[0].y + tabs[0].height)
    for (const box of [...tabs, actions]) {
      expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width + 0.5)
    }

    // The actions only start a new row when they don't fit after the last group
    const center = box => box.y + box.height / 2
    if (Math.abs(center(actions) - center(lastTab)) >= 1) {
      expect(lastTab.x + lastTab.width + 4 + actions.width).toBeGreaterThan(bar.x + bar.width)
    }
    await expect(page.getByRole('button', { name: 'Edit Group' })).toBeVisible()
  })

  test('keeps the Subscriptions groups on one line on phones, with the rest in a menu', { tag: '@scale' }, async ({ app, page }) => {
    await setWindowSize(app, page, { width: 375, height: 800 })
    await goTo(page, 'subscriptions')
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()

    const bar = page.locator('.subscriptionGroups')
    const expectOneLine = async (minimum = 2) => {
      const barBox = await bar.boundingBox()
      const boxes = await groups(page).getByRole('tab').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()))
      expect(boxes.length).toBeGreaterThanOrEqual(minimum)
      expect(Math.max(...boxes.map(box => box.top)) - Math.min(...boxes.map(box => box.top))).toBeLessThan(1)
      for (const box of boxes) expect(box.right).toBeLessThanOrEqual(barBox.x + barBox.width + 0.5)
      return boxes.length
    }
    // All, the seven groups and Ungrouped don't fit beside each other
    expect(await expectOneLine()).toBeLessThan(9)
    await expect(groups(page).getByRole('tab', { name: 'History' })).toHaveCount(0)

    // The groups that don't fit and the group actions open from the end of the line
    await page.getByRole('button', { name: /more options/i }).click()
    await expect(page.getByRole('menuitem', { name: 'New Group' })).toBeVisible()
    await page.getByRole('menuitemradio', { name: 'History' }).click()
    const history = groups(page).getByRole('tab', { name: 'History' })
    await expect(history).toHaveAttribute('aria-selected', 'true')
    await expect(history).toBeInViewport()
    await expectOneLine()

    // Keyboard selection reaches the groups that don't fit too. The closing
    // sheet returns focus to its button first.
    await expect(page.getByRole('menuitem', { name: 'New Group' })).toBeHidden()
    await expect(page.getByRole('button', { name: /more options/i })).toBeFocused()
    await history.focus()
    await page.keyboard.press('End')
    const ungrouped = groups(page).getByRole('tab', { name: 'Ungrouped' })
    await expect(ungrouped).toHaveAttribute('aria-selected', 'true')
    await expect(ungrouped).toBeFocused()
    await expectOneLine()

    // A selected group too long for the line shortens its name, so the menu
    // button stays on the line
    await setWindowSize(app, page, { width: 320, height: 700 })
    await page.evaluate(() => window.$store.dispatch('updateSubscriptionGroups', groups => [
      ...groups,
      { id: 'long', name: 'A group name far too long to fit beside the menu button', channelIds: [] }
    ]))
    await page.evaluate(() => window.$store.dispatch('selectSubscriptionGroup', 'long'))
    await expect(groups(page).getByRole('tab', { name: /far too long/ })).toHaveAttribute('aria-selected', 'true')
    await expectOneLine(1)
    const menuEnd = await page.getByRole('button', { name: /more options/i }).evaluate(element => element.getBoundingClientRect().right)
    const barBox = await bar.boundingBox()
    expect(menuEnd).toBeLessThanOrEqual(barBox.x + barBox.width + 0.5)
  })
})

test.describe('refresh errors in a group', () => {
  test.use({
    seed: seed({
      backendPreference: 'invidious',
      backendFallback: false,
      defaultInvidiousInstance: 'https://feeds.example',
      useRssFeeds: true,
      subscriptionGroups: [{ id: 'music', name: 'Music', channelIds: [ALPHA, GAMMA] }]
    })
  })

  test('only lists the errors of the channels in the selected group', async ({ page }) => {
    await page.route('https://feeds.example/**', route => route.fulfill({ status: 404, body: 'Not found' }))
    await goTo(page, 'subscriptions')
    await page.getByRole('button', { name: /Refresh Videos/ }).click()

    const errorChannels = page.locator('.channelErrors .channelName')
    await expect(errorChannels).toHaveText(['Alpha Channel', 'Beta Channel', 'Gamma Channel'])
    await groups(page).getByRole('tab', { name: 'Music' }).click()
    await expect(errorChannels).toHaveText(['Alpha Channel', 'Gamma Channel'])
    await groups(page).getByRole('tab', { name: 'All' }).click()
    await expect(errorChannels).toHaveText(['Alpha Channel', 'Beta Channel', 'Gamma Channel'])
  })
})

test.describe('hiding subscription groups from the All feed', () => {
  const newVideoCache = CHANNELS.map((channel, index) => {
    const entry = cacheEntry(channel, index)
    return {
      ...entry,
      videos: entry.videos.map(video => ({ ...video, isNewInSubscriptionFeed: true }))
    }
  })

  test.use({
    seed: {
      ...seed({
        subscriptionGroups: [
          { id: 'visible', name: 'Visible', channelIds: [ALPHA] },
          { id: 'niche', name: 'Niche', channelIds: [ALPHA, BETA] }
        ]
      }),
      subscriptionCache: newVideoCache
    }
  })

  test('hides channels exclusive to group-only groups from All feeds without affecting other tabs or pages', async ({ app, page }) => {
    await goTo(page, 'subscriptions')
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Gamma Channel upload')).toBeVisible()

    // Edit Niche and turn off "Show channels in All"
    await groups(page).getByRole('tab', { name: 'Niche' }).click()
    await page.getByRole('button', { name: 'Edit Group' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit Group' })
    const showInAllSwitch = editor.getByRole('checkbox', { name: 'Show channels in All' })
    await expect(showInAllSwitch).toBeChecked()
    await editor.locator('label', { hasText: 'Show channels in All' }).click()
    await expect(showInAllSwitch).not.toBeChecked()
    await editor.getByRole('button', { name: 'Save' }).click()
    await expect(editor).toBeHidden()

    // Niche tab still shows its own channels
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Gamma Channel upload')).toBeHidden()

    // All tab excludes Beta (exclusive to Niche), keeps Alpha (also in Visible) and Gamma (ungrouped)
    await groups(page).getByRole('tab', { name: 'All' }).click()
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Gamma Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeHidden()

    // New feed tab respects the same All filter
    await page.locator('[data-subscription-feed-tab="all"]').click()
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Gamma Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeHidden()

    // Channels page All tab still shows every subscribed channel
    await goTo(page, 'subscribedchannels')
    await expect(channelNames(page)).toHaveText(['Alpha Channel', 'Beta Channel', 'Gamma Channel'])

    // Setting persists across relaunch
    expect((await storedGroups(page)).find(group => group.id === 'niche')).toEqual({
      id: 'niche',
      name: 'Niche',
      channelIds: [ALPHA, BETA],
      showInAll: false
    })
    ;({ page } = await app.relaunch())
    await goTo(page, 'subscriptions')
    await expect(groups(page).getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
    await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Gamma Channel upload')).toBeVisible()
    await expect(feedVideo(page, 'Beta Channel upload')).toBeHidden()
  })

  test.describe('when every subscribed channel is hidden from All', () => {
    test.use({
      seed: seed({
        subscriptionGroups: [
          { id: 'only', name: 'Only', channelIds: [ALPHA, BETA, GAMMA], showInAll: false }
        ]
      })
    })

    test('shows an empty message on the All feed while the group tab shows its videos', async ({ page }) => {
      await goTo(page, 'subscriptions')
      await expect(page.getByText('All channels in the current profile are hidden from the All feed.')).toBeVisible()
      await groups(page).getByRole('tab', { name: 'Only' }).click()
      await expect(feedVideo(page, 'Alpha Channel upload')).toBeVisible()
      await expect(feedVideo(page, 'Beta Channel upload')).toBeVisible()
      await expect(feedVideo(page, 'Gamma Channel upload')).toBeVisible()
    })
  })
})

test.describe('groups with channels of several platforms', () => {
  const STREAMER = { platform: 'twitch', id: '1001', name: 'Streamer', url: 'https://www.twitch.tv/streamer' }
  const OTHER_STREAMER = { platform: 'twitch', id: '1002', name: 'Other Streamer', url: 'https://www.twitch.tv/other' }
  const NEWS_FEED = { url: 'https://rss.example.test/news.xml', title: 'News Feed' }
  const BLOG_FEED = { url: 'https://rss.example.test/blog.xml', title: 'Blog Feed' }
  const platformsTab = page => page.locator('[data-platforms-tab]')
  const rssTab = page => page.locator('[data-rss-feeds-tab]')
  const feedTitles = page => page.locator('#subscriptionsPanel .h3Title')

  test.use({
    seed: seed({
      enableRssFeeds: true,
      followedChannels: [STREAMER, OTHER_STREAMER],
      followedRssFeeds: [NEWS_FEED, BLOG_FEED],
      twitchLiveNotifications: false,
      newSubscriptionFeedView: 'combined',
      platformFeedView: 'combined',
      subscriptionGroups: [{ id: 'videos', name: 'Videos', channelIds: [BETA] }],
      pinnedSubscriptionGroupIds: ['videos']
    })
  })

  test('fills a group with YouTube, Twitch and RSS, which filters every feed and the channels', async ({ page }) => {
    await page.route('https://gql.twitch.tv/gql', route => {
      const { variables } = route.request().postDataJSON()
      const users = [STREAMER, OTHER_STREAMER].map(({ id, name }) => ({
        id,
        login: name.toLowerCase().replace(' ', ''),
        displayName: name,
        profileImageURL: null,
        stream: null,
        videos: { edges: [{ node: { id: `${id}1`, title: `${name} VOD`, publishedAt: new Date(now - HOUR).toISOString(), lengthSeconds: 60, previewThumbnailURL: null } }] },
        clips: { edges: [] }
      }))
      return route.fulfill({ json: { data: { users: (variables.ids ?? []).map(id => users.find(user => user.id === id) ?? null) } } })
    })
    await page.route('https://rss.example.test/*.xml', route => {
      const { title } = [NEWS_FEED, BLOG_FEED].find(feed => feed.url === route.request().url())
      return route.fulfill({
        contentType: 'application/rss+xml',
        body: `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title><item><title>${title} item</title><link>https://rss.example.test/${title.length}</link><pubDate>${new Date(now - HOUR).toUTCString()}</pubDate></item></channel></rss>`
      })
    })

    await goTo(page, 'subscribedchannels')
    await page.getByRole('combobox', { name: 'Platform' }).click()
    await page.getByRole('option', { name: 'All platforms' }).click()
    await expect(channelNames(page)).toHaveCount(7)
    await page.getByRole('button', { name: 'New Group' }).click()
    const editor = page.getByRole('dialog', { name: 'New Group' })
    await editor.getByRole('textbox', { name: 'Group Name' }).fill('Mixed')
    for (const name of ['Alpha Channel', 'News Feed RSS', 'Streamer Twitch']) {
      await editor.getByRole('checkbox', { name, exact: true }).click()
    }
    await editor.getByRole('button', { name: 'Create' }).click()
    await expect.poll(async () => (await storedGroups(page)).find(group => group.name === 'Mixed')?.channelIds.toSorted())
      .toEqual([ALPHA, `rss:${NEWS_FEED.url}`, 'twitch:1001'].toSorted())
    await expect(channelNames(page)).toHaveText(['Alpha Channel', 'News Feed', 'Streamer'])

    // The other platforms' feeds show only the group's channels, also what is new and marked as seen
    await goTo(page, 'subscriptions')
    await platformsTab(page).click()
    await expect(feedTitles(page)).toHaveText(['Streamer VOD'])
    await rssTab(page).click()
    await expect(feedTitles(page)).toHaveText(['News Feed item'])
    await page.evaluate(() => {
      const keys = ['twitch:1001\n10011', 'twitch:1002\n10021']
      return window.$store.dispatch('mergeRssFeedSeenItems', { keys, seen: false })
    })
    await page.locator('[data-subscription-feed-tab="all"]').click()
    await expect(page.locator('[data-new-feed-section="platforms"] .h3Title')).toHaveText(['Streamer VOD'])
    await expect(feedVideo(page, 'Beta Channel upload')).toHaveCount(0)
    await page.getByRole('button', { name: 'Mark All as Seen' }).click()
    await expect(page.locator('[data-new-feed-section="platforms"]')).toHaveCount(0)
    await groups(page).getByRole('tab', { name: 'All' }).click()
    await expect(page.locator('[data-new-feed-section="platforms"] .h3Title')).toHaveText(['Other Streamer VOD'])

    // A group without channels on a platform says so, and opening it leaves that platform's feed
    await platformsTab(page).click()
    await groups(page).getByRole('tab', { name: 'Videos' }).click()
    await expect(page.getByText('This group has no channels here.')).toBeVisible()
    await page.locator('.sideNav .pinnedSubscriptionGroups .navChannel').click()
    await expect(platformsTab(page)).toHaveAttribute('aria-selected', 'false')
    await expect(groups(page).getByRole('tab', { name: 'Videos' })).toHaveAttribute('aria-selected', 'true')
  })
})
