import { test, expect, latestSettings, readDatastore, goTo, sel, waitForAppReady } from '../../helpers/app.mjs'
import { fulfillVisualFixture, expectImagesLoaded } from '../../helpers/visual-fixtures.mjs'
import { mockWatchPage } from '../../helpers/watch.mjs'

const channel = { id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Example Channel', thumbnail: 'https://yt3.googleusercontent.com/example=s176' }
const otherChannel = { id: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'Other Channel', thumbnail: null }

function seed(settings = {}) {
  return {
    settings: {
      backendPreference: 'invidious',
      backendFallback: false,
      defaultInvidiousInstance: 'https://invidious.test',
      fetchSubscriptionsAutomatically: false,
      pinnedChannels: [otherChannel],
      ...settings
    },
    profiles: [{
      _id: 'allChannels',
      name: 'All Channels',
      bgColor: '#000000',
      textColor: '#FFFFFF',
      subscriptions: [otherChannel]
    }]
  }
}

test.use({ seed: seed() })

test.beforeEach(async ({ page }) => {
  await page.route('https://invidious.test/ggpht/**', route => fulfillVisualFixture(route, 'avatar'))
  await page.route('https://invidious.test/api/v1/search**', route => route.fulfill({
    json: new URL(route.request().url()).searchParams.get('page') === '1'
      ? [{
          type: 'channel',
          authorId: channel.id,
          author: channel.name,
          authorThumbnails: [{ url: channel.thumbnail }],
          channelHandle: '@example',
          subCount: 1000,
          description: ''
        }]
      : []
  }))
})

test('pins an unsubscribed channel from its name context menu and unpins from navigation', async ({ app, page }) => {
  await page.locator(sel.searchInput).fill('channels')
  await page.locator(sel.searchInput).press('Enter')
  const card = page.locator('.ft-list-channel')
  await expect(card.locator('.h3Title')).toHaveText(channel.name)
  await expectImagesLoaded(card.locator('img'))
  const searchUrl = page.url()
  const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
  const pin = menu.getByRole('menuitem', { name: 'Pin to Navigation', exact: true })
  const unpin = menu.getByRole('menuitem', { name: 'Unpin from Navigation', exact: true })

  await card.locator('.title').click({ button: 'right' })
  await expect(pin).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Hide channel', exact: true })).toBeVisible()
  await pin.click()
  await expect(menu).toBeHidden()
  await expect(page).toHaveURL(searchUrl)
  await expect.poll(() => latestSettings(readDatastore(app.userDataDir, 'settings')).pinnedChannels)
    .toEqual([otherChannel, channel])
  await expect(page.getByText('Failed to save channel settings', { exact: true })).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.$store.getters.getActiveProfile.subscriptions.map(channel => channel.id)))
    .toEqual([otherChannel.id])

  await card.locator('.title').click({ button: 'right' })
  await expect(unpin).toBeVisible()
  await expect(pin).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.reload()
  await waitForAppReady(page)
  const pinned = page.locator(`.sideNav .pinnedChannels a[href="#/channel/${channel.id}"]`)
  await expect(pinned).toHaveAttribute('title', channel.name)
  await pinned.click({ button: 'right' })
  await unpin.click()
  await expect(pinned).toHaveCount(0)
  await expect(page).toHaveURL(searchUrl)
  await expect.poll(() => latestSettings(readDatastore(app.userDataDir, 'settings')).pinnedChannels)
    .toEqual([otherChannel])
})

test('subscribes from a channel name context menu and unsubscribes after confirming', async ({ app, page }) => {
  await page.evaluate(() => window.$store.dispatch('updateUnsubscriptionPopupStatus', true))
  await page.locator(sel.searchInput).fill('channels')
  await page.locator(sel.searchInput).press('Enter')
  const title = page.locator('.ft-list-channel .title')
  await expect(title).toHaveText(channel.name)
  const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
  const subscribedIds = () => readDatastore(app.userDataDir, 'profiles').trim().split('\n').filter(Boolean)
    .map(line => JSON.parse(line)).findLast(profile => profile._id === 'allChannels')
    .subscriptions.map(subscription => subscription.id)

  await title.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Subscribe', exact: true }).click()
  await expect(menu).toBeHidden()
  await expect.poll(subscribedIds).toEqual([otherChannel.id, channel.id])

  await title.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Unsubscribe', exact: true }).click()
  const prompt = page.getByRole('dialog', { name: 'Unsubscribe', exact: true })
  await expect(prompt).toHaveAccessibleDescription(new RegExp(channel.name))
  await prompt.getByRole('button', { name: 'No', exact: true }).click()
  await expect(prompt).toBeHidden()
  expect(subscribedIds()).toEqual([otherChannel.id, channel.id])

  await title.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Unsubscribe', exact: true }).click()
  await prompt.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect.poll(subscribedIds).toEqual([otherChannel.id])
})

test.describe('with subscription groups', () => {
  test.use({ seed: seed({ subscriptionGroups: [{ id: 'music', name: 'Music', channelIds: [otherChannel.id] }] }) })

  test('adds a channel subscribed from its context menu to a group', async ({ page }) => {
    await page.locator(sel.searchInput).fill('channels')
    await page.locator(sel.searchInput).press('Enter')
    const title = page.locator('.ft-list-channel .title')
    await expect(title).toHaveText(channel.name)
    const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
    const musicIds = async () => (await page.evaluate(() => window.$store.getters.getSubscriptionGroupList))
      .find(group => group.id === 'music').channelIds

    await title.click({ button: 'right' })
    await expect(menu.getByRole('menuitem', { name: 'Add to Group', exact: true })).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Subscribe', exact: true }).click()
    await page.getByRole('button', { name: 'Add to Group', exact: true }).click()

    const prompt = page.getByRole('dialog', { name: 'Add to Group', exact: true })
    const music = prompt.getByRole('group', { name: 'Groups' }).getByRole('checkbox', { name: 'Music' })
    await expect(music).toHaveAttribute('aria-checked', 'false')
    await music.click()
    await expect(music).toHaveAttribute('aria-checked', 'true')
    await expect.poll(musicIds).toEqual([otherChannel.id, channel.id])
    await prompt.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(prompt).toBeHidden()

    // Subscribed channels can change their groups from the menu
    await title.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Add to Group', exact: true }).click()
    await expect(music).toHaveAttribute('aria-checked', 'true')
    await music.click()
    await expect.poll(musicIds).toEqual([otherChannel.id])

    // A new group starts with the channel, and the editor replaces the prompt
    await prompt.getByRole('button', { name: 'New Group' }).click()
    const editor = page.getByRole('dialog', { name: 'New Group' })
    await expect(editor.getByRole('checkbox', { name: channel.name })).toHaveAttribute('aria-checked', 'true')
    await expect(prompt).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(editor).toBeHidden()
  })
})

test('pins an uncached watch-page channel from its name with the visible avatar', async ({ app, page }) => {
  await page.evaluate(() => window.$store.dispatch('updateBackendPreference', 'local'))
  await mockWatchPage(app, page)
  await page.route(/^https:\/\/yt3\.(ggpht|googleusercontent)\.com\//, route => fulfillVisualFixture(route, 'avatar'))
  await page.evaluate(() => window.ftElectron.tabs.create({ route: '/watch/jNQXAC9IVRw', makeActive: true }))
  const info = page.locator('.watchVideoInfo:visible')
  const link = info.locator('.channelName')
  await expect(link).toBeVisible()
  const image = info.locator('img.channelThumbnail')
  await expectImagesLoaded(image)
  const id = (await link.getAttribute('href')).split('/').at(-1)
  const name = (await link.textContent()).trim()
  const thumbnail = await image.getAttribute('src')
  expect(await page.evaluate(id => window.$store.getters.getChannelThumbnail(id), id)).toBeNull()
  expect(await page.evaluate(id => window.$store.getters.getSubscribedChannelsById.has(id), id)).toBe(false)
  await link.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Pin to Navigation', exact: true }).click()
  await expect.poll(() => latestSettings(readDatastore(app.userDataDir, 'settings')).pinnedChannels)
    .toEqual([otherChannel, { id, name, thumbnail }])
})

for (const pinned of [false, true]) {
  test(`reports a failed channel ${pinned ? 'unpin' : 'pin'} save`, async ({ app, page }) => {
    const savedChannels = pinned ? [otherChannel] : []
    await page.evaluate(async channels => {
      await window.$store.dispatch('updatePinnedChannels', channels)
      window.$store._actions.updatePinnedChannels = [() => Promise.resolve(false)]
    }, savedChannels)
    await goTo(page, 'subscribedchannels')
    await page.locator('.channels .channelName').click({ button: 'right' })
    const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
    await menu.getByRole('menuitem', { name: pinned ? 'Unpin from Navigation' : 'Pin to Navigation', exact: true }).click()
    await expect(menu).toBeHidden()
    await expect(page.getByText('Failed to save channel settings', { exact: true })).toBeVisible()
    expect(latestSettings(readDatastore(app.userDataDir, 'settings')).pinnedChannels).toEqual(savedChannels)
  })
}

test('reports a failed unsubscribe save without claiming the channel was removed', async ({ page }) => {
  await page.evaluate(() => {
    window.$store._actions.removeChannelFromProfiles = [() => Promise.resolve(false)]
  })
  await goTo(page, 'subscribedchannels')
  await page.locator('.channels .channelName').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
  await menu.getByRole('menuitem', { name: 'Unsubscribe', exact: true }).click()
  await expect(page.getByText('Failed to save channel settings', { exact: true })).toBeVisible()
  await expect(page.getByText('Channel has been removed from your subscriptions', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(id => window.$store.getters.getActiveSubscribedChannelIdSet.has(id), otherChannel.id)).toBe(true)
})

test('saves a quick resubscribe only after the pending unsubscribe', async ({ page }) => {
  await page.locator(sel.searchInput).fill('channels')
  await page.locator(sel.searchInput).press('Enter')
  const title = page.locator('.ft-list-channel .title')
  await expect(title).toHaveText(channel.name)
  const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
  const isSubscribed = () => page.evaluate(id => window.$store.getters.getActiveSubscribedChannelIdSet.has(id), channel.id)
  await title.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Subscribe', exact: true }).click()
  await expect.poll(isSubscribed).toBe(true)

  // Holds the removal after it updates the store, like its slower cleanup does.
  await page.evaluate(() => {
    const actions = window.$store._actions
    const [remove] = actions.removeChannelFromProfiles
    const [add] = actions.addChannelToProfiles
    window.e2eSaves = []
    const gate = new Promise(resolve => { window.e2eReleaseRemoval = resolve })
    actions.removeChannelFromProfiles = [async payload => {
      const saved = await remove(payload)
      await gate
      window.e2eSaves.push('removed')
      return saved
    }]
    actions.addChannelToProfiles = [payload => {
      window.e2eSaves.push('add')
      return add(payload)
    }]
  })
  await title.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Unsubscribe', exact: true }).click()
  await expect.poll(isSubscribed).toBe(false)
  await title.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Subscribe', exact: true }).click()
  await expect(menu).toBeHidden()
  await page.evaluate(() => window.e2eReleaseRemoval())

  await expect.poll(isSubscribed).toBe(true)
  expect(await page.evaluate(() => window.e2eSaves)).toEqual(['removed', 'add'])
})
