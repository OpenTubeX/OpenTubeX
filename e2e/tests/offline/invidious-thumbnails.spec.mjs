import { test, expect, submitSearch } from '../../helpers/app.mjs'
import { invidiousChannel } from '../../helpers/invidious.mjs'

const INSTANCE_URL = 'https://invidious.test'
const CHANNEL_ID = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const PLAYLIST_ID = 'PLaaaaaaaaaaaaaaaaaaaaaa'
const AUTHOR_THUMBNAIL = 'https://yt3.ggpht.com/channel-avatar=s176-c-k-c0x00ffffff-no-rj'
const PROXIED_AUTHOR_THUMBNAIL = `${INSTANCE_URL}/ggpht/channel-avatar=s176-c-k-c0x00ffffff-no-rj`

function channelResponse() {
  return invidiousChannel({
    author: 'Small thumbnail channel',
    authorId: CHANNEL_ID,
    authorThumbnails: [{ url: AUTHOR_THUMBNAIL, width: 176, height: 176 }],
    subCount: 1,
    totalViews: 2,
    joined: 1_700_000_000,
    tabs: []
  })
}

async function openChannel(page) {
  const tab = await page.evaluate((channelId) => window.ftElectron.tabs.create({
    route: `/channel/${channelId}`,
    makeActive: false
  }), CHANNEL_ID)
  await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
}

test.use({
  seed: {
    settings: {
      backendPreference: 'invidious',
      defaultInvidiousInstance: INSTANCE_URL
    }
  }
})

test.beforeEach(async ({ page }) => {
  await page.route(PROXIED_AUTHOR_THUMBNAIL, route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg"/>'
  }))
})

test('loads a playlist with one author thumbnail', async ({ page }) => {
  await page.route(`${INSTANCE_URL}/api/v1/playlists/**`, route => route.fulfill({
    json: {
      title: 'Small thumbnail playlist',
      playlistId: PLAYLIST_ID,
      author: 'Test channel',
      authorId: CHANNEL_ID,
      authorThumbnails: [{ url: AUTHOR_THUMBNAIL, width: 176, height: 176 }],
      description: '',
      descriptionHtml: '',
      videoCount: 0,
      viewCount: 0,
      updated: 1_756_000_000,
      videos: []
    }
  }))

  await submitSearch(page, `https://www.youtube.com/playlist?list=${PLAYLIST_ID}`)

  await expect(page).toHaveURL(new RegExp(`#/playlist/${PLAYLIST_ID}`))
  await expect(page.locator('.playlistTitle')).toHaveText('Small thumbnail playlist')
  await expect(page.locator('.playlistChannel img.channelThumbnail'))
    .toHaveAttribute('src', PROXIED_AUTHOR_THUMBNAIL)
})

test('loads a channel with one author thumbnail', async ({ page }) => {
  await page.route(`${INSTANCE_URL}/api/v1/channels/**`, route => route.fulfill({
    json: channelResponse()
  }))

  await openChannel(page)

  const channel = page.locator('.channelDetails:visible')
  await expect(channel.locator('.name')).toHaveText('Small thumbnail channel')
  await expect(channel.locator('img.thumbnail')).toHaveAttribute('src', PROXIED_AUTHOR_THUMBNAIL)
  await expect(page.locator('.toast', { hasText: 'Invidious API Error' })).toHaveCount(0)
})

test('offers subscription options while subscribed and other profiles while not', async ({ page }) => {
  await page.route(`${INSTANCE_URL}/api/v1/channels/**`, route => route.fulfill({
    json: channelResponse()
  }))
  await openChannel(page)

  const channel = page.locator('.channelDetails:visible')
  const subscribeButton = channel.locator('.subscribeButton')
  const settingsArrow = channel.getByRole('button', { name: 'Subscription settings', exact: true })
  // With one profile there is nothing to choose before subscribing.
  await expect(subscribeButton).toHaveText('Subscribe')
  await expect(settingsArrow).toHaveCount(0)
  await expect(subscribeButton).not.toHaveClass(/hasProfileDropdownToggle/)
  await subscribeButton.click()
  await expect(subscribeButton).toContainText('Unsubscribe')
  await settingsArrow.click()
  const dropdown = page.locator('body > .profileDropdown')
  const feedTypes = dropdown.getByRole('group', { name: 'Show in subscription feed' })
  const shorts = feedTypes.getByRole('checkbox', { name: 'Shorts' })
  await expect(shorts).toHaveAttribute('aria-checked', 'true')
  await shorts.click()

  // The stepper starts at one, so one step sets a limit of two.
  await dropdown.getByRole('button', { name: 'More videos per day', exact: true }).click()

  await expect(channel.getByRole('button', { name: 'Unsubscribe', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(channelId => {
    const subscriptions = document.querySelector('#app').__vue_app__.config.globalProperties
      .$store.getters.getActiveProfile.subscriptions
    const subscription = subscriptions.find(item => item.id === channelId)
    return subscription && {
      dailyVideoLimit: subscription.dailyVideoLimit,
      feedTypes: subscription.feedTypes,
      showMembersOnly: subscription.showMembersOnly
    }
  }, CHANNEL_ID)).toEqual({
    dailyVideoLimit: 2,
    feedTypes: ['videos', 'live', 'posts'],
    showMembersOnly: false
  })
  await page.keyboard.press('Escape')
  await expect(dropdown).toHaveCount(0)

  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateUnsubscriptionPopupStatus', false)
    await store.dispatch('createProfile', {
      _id: 'empty-profile',
      name: 'Empty Profile',
      bgColor: '#000000',
      textColor: '#FFFFFF',
      subscriptions: []
    })
    await store.dispatch('updateActiveProfile', 'empty-profile')
  })

  // The arrow names the profile that has the channel, without subscribing first.
  const elsewhereArrow = channel.getByRole('button', { name: 'Subscription settings (subscribed in All Channels)', exact: true })
  await expect(subscribeButton).toHaveText('Subscribe')
  await expect(subscribeButton).toHaveClass(/hasProfileDropdownToggle/)
  await elsewhereArrow.click()
  await expect(dropdown).toBeVisible()
  // The channel's own settings need a subscription in this profile.
  await expect(feedTypes).toHaveCount(0)
  await expect(dropdown.getByRole('group', { name: 'Groups' })).toHaveCount(0)
  const allChannels = dropdown.getByRole('checkbox', { name: 'All Channels', exact: true })
  const emptyProfile = dropdown.getByRole('checkbox', { name: 'Empty Profile', exact: true })
  await expect(allChannels).toBeChecked()
  await expect(emptyProfile).not.toBeChecked()

  await emptyProfile.click()
  await expect(subscribeButton).toContainText('Unsubscribe')
  await expect(feedTypes).toBeVisible()
  await expect(emptyProfile).toBeFocused()

  // Unsubscribing here keeps the profiles open, as the channel stays in All Channels.
  await emptyProfile.click()
  await expect(subscribeButton).toHaveText('Subscribe')
  await expect(feedTypes).toHaveCount(0)
  await expect(emptyProfile).toBeFocused()
  await expect(elsewhereArrow).toBeVisible()

  await allChannels.click()
  await expect(allChannels).not.toBeChecked()
  await expect(settingsArrow).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dropdown).toHaveCount(0)

  // Subscribing still opens the options.
  await subscribeButton.click()
  await expect(subscribeButton).toContainText('Unsubscribe')
  await expect(feedTypes).toBeVisible()
})
