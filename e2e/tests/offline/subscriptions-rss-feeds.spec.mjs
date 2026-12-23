import { chmod, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  test,
  expect,
  goTo,
  goToSettingsSection,
  abortUnmockedRequest,
  choosePickerPaths,
  expectScrollAtRenderedEnd,
  repoRoot,
  openNewWindowFromTabBar,
  setWindowSize,
  waitForAppReady
} from '../../helpers/app.mjs'
import { encryptSyncDocument, decryptSyncDocument, syncCollectionContext } from '../../../src/renderer/helpers/sync-server-privacy.js'
import { DBActions } from '../../../src/constants.js'
import { SYNC_KEY, SYNC_SALT, mockSyncServer, syncWithSyncServer } from '../../helpers/sync-history.mjs'
import { externalHistoryEntry, saveExternalHistoryEntry } from '../../helpers/external-media-history.mjs'
import { activeTab, waitForPlayback } from '../../helpers/player.mjs'
import { swipeAction } from '../../helpers/thumbnail-swipe.mjs'

const THUMBNAIL_PATH = fileURLToPath(new URL('../../fixtures/images/opentubex-playlist.jpg', import.meta.url))

const now = Date.now()

/** A history entry another device synced after watching the media to its end */
function watchedRemotely(url, watchedAt) {
  return {
    video: { id: url, title: url, upload_date: 0, uploader: { id: 'opentubex:unknown-uploader', name: '', avatar: null, verified: false }, thumbnail_url: '', duration: 0 },
    metadata: { added_date: watchedAt, watched_state: 'completed', position_millis: 0 },
  }
}
// An RSSHub route for a Twitch channel
/**
 * The titles of the items that the feed cache stores as new
 * @param {import('@playwright/test').Page} page
 */
function cachedNewTitles(page) {
  return page.evaluate(async findAction => (await window.ftElectron.dbFeedCache(findAction))
    .map(text => JSON.parse(text))
    .filter(doc => doc._id.startsWith('rss:'))
    .flatMap(doc => doc.items)
    .filter(item => item.isNew)
    .map(item => item.title), DBActions.GENERAL.FIND)
}

const RSS_URL = 'https://rss.example.test/twitch/video/Streamer'
const ATOM_URL = 'https://rss.example.test/peertube/channel.atom'
const BROKEN_URL = 'https://rss.example.test/broken.xml'
const RSS_FEED = { url: RSS_URL, title: "Streamer's Twitch videos" }
const BROKEN_FEED = { url: BROKEN_URL, title: 'Broken feed' }
const TWITCH_AVATAR = 'https://rss.example.test/twitch-avatar.jpg'
const PEERTUBE_AVATAR = 'https://rss.example.test/peertube-avatar.jpg'

const rssFeed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Streamer's Twitch videos</title>
    <link>https://www.twitch.tv/streamer/videos</link>
    <generator>RSSHub</generator>
    <item>
      <title>Older VOD</title>
      <link>https://www.twitch.tv/videos/1</link>
      <description><![CDATA[<img src="https://rss.example.test/thumb-1.jpg"><br>Stream description]]></description>
      <pubDate>${new Date(now - 3 * 86400000).toUTCString()}</pubDate>
      <guid isPermaLink="false">vod-1</guid>
      <dc:creator>Streamer</dc:creator>
    </item>
    <item>
      <title>Newest VOD</title>
      <link>https://www.twitch.tv/videos/3</link>
      <pubDate>${new Date(now - 3600000).toUTCString()}</pubDate>
      <guid isPermaLink="false">vod-3</guid>
      <dc:creator>Streamer</dc:creator>
    </item>
    <item>
      <title>Item without a web link</title>
      <link>javascript:alert(1)</link>
    </item>
  </channel>
</rss>`

const atomFeed = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <title>PeerTube channel</title>
  <icon>${PEERTUBE_AVATAR}</icon>
  <entry>
    <id>urn:peertube:2</id>
    <title type="html">Atom &lt;b&gt;video&lt;/b&gt;</title>
    <link rel="alternate" href="/w/abc"/>
    <updated>${new Date(now).toISOString()}</updated>
    <published>${new Date(now - 2 * 86400000).toISOString()}</published>
    <author><name>PeerTube creator</name></author>
    <media:thumbnail url="https://rss.example.test/thumb-2.jpg"/>
  </entry>
</feed>`

const brokenFeed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Broken feed</title>
    <item>
      <title>Repaired item</title>
      <link>https://rss.example.test/repaired</link>
      <pubDate>${new Date(now - 2 * 3600000).toUTCString()}</pubDate>
    </item>
  </channel>
</rss>`

const RSSHUB_NAMESPACES = {
  twitch: {
    name: 'Twitch',
    url: 'www.twitch.tv',
    routes: {
      '/live/:login': {
        path: '/live/:login',
        name: 'Live',
        example: '/twitch/live/riotgames',
        parameters: { login: 'Twitch username' }
      },
      '/video/:login/:filter?': {
        path: '/video/:login/:filter?',
        name: 'Channel Video',
        example: '/twitch/video/riotgames/highlights',
        parameters: {
          login: 'Twitch username',
          filter: {
            description: 'Video type, Default to all',
            options: [{ value: 'archive', label: 'Archive' }, { value: 'all', label: 'All' }],
            default: 'all'
          }
        }
      }
    }
  },
  art: {
    name: 'Art',
    url: 'art.com.tw',
    routes: { '/new': { path: '/new', name: 'New works' } }
  },
  // Another service for the same site
  twitchmirror: {
    name: 'Twitch',
    url: 'www.twitch.tv',
    routes: { '/clips/:login': { path: '/clips/:login', name: 'Clips', parameters: { login: 'Twitch username' } } }
  },
  peertube: {
    name: 'PeerTube',
    routes: { '/channel/:id': { path: '/channel/:id', name: 'Channel', parameters: { id: 'Channel ID' } } }
  }
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function mockFeeds(page) {
  const state = { brokenFeedWorks: false, twitchLogins: [] }
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await page.route('https://rss.example.test/**', route => {
    const url = route.request().url()
    if (url === RSS_URL) return route.fulfill({ contentType: 'application/rss+xml', body: rssFeed })
    if (url === ATOM_URL) return route.fulfill({ contentType: 'application/atom+xml', body: atomFeed })
    if (url === BROKEN_URL) {
      return state.brokenFeedWorks
        ? route.fulfill({ contentType: 'application/rss+xml', body: brokenFeed })
        : route.fulfill({ status: 500, body: 'Server error' })
    }
    if (url.endsWith('.jpg')) return route.fulfill({ path: THUMBNAIL_PATH })
    return route.abort()
  })
  await page.route('https://gql.twitch.tv/gql', route => {
    const { login } = route.request().postDataJSON().variables
    state.twitchLogins.push(login)
    return route.fulfill({ json: { data: { user: { id: '1001', login, displayName: 'Streamer', profileImageURL: TWITCH_AVATAR } } } })
  })
  return state
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function openFeedManager(page) {
  const section = await goToSettingsSection(page, 'subscriptions')
  await section.getByRole('button', { name: 'Manage RSS feeds' }).click()
  return page.locator('.settingsSubpageContent')
}

test.describe('with followed feeds', () => {
  test.use({
    seed: {
      settings: {
        fetchSubscriptionsAutomatically: false,
        enableRssFeeds: true,
        followedRssFeeds: [RSS_FEED, BROKEN_FEED]
      }
    }
  })

  test('shows the items of followed feeds and opens them with yt-dlp', async ({ page }) => {
    const mock = await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()

    const panel = page.locator('#subscriptionsPanel')
    const titles = panel.locator('.ft-list-item .h3Title')
    await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
    await expect(panel.locator('.ft-list-item').nth(1).locator('img.thumbnailImage'))
      .toHaveAttribute('src', 'https://rss.example.test/thumb-1.jpg')
    await expect(panel.locator('.ft-list-item').first().locator('.channelName')).toHaveText('Streamer')
    // The RSSHub route identifies the Twitch channel
    await expect(panel.locator('.ft-list-item').first().locator('.channelName img'))
      .toHaveAttribute('src', TWITCH_AVATAR)
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeVisible()
    await expect(panel.getByRole('textbox')).toHaveCount(0)
    expect(mock.twitchLogins).toEqual(['streamer'])
    expect(await page.evaluate(() => window.$store.getters.getFollowedRssFeeds[0]))
      .toEqual({ ...RSS_FEED, avatar: TWITCH_AVATAR })

    await titles.first().click()
    await expect.poll(() => page.evaluate(() => {
      const { path, query } = window.$router.currentRoute.value
      return { path, query }
    })).toEqual({ path: '/external-media', query: { url: 'https://www.twitch.tv/videos/3' } })
  })

  test('adds and removes feeds in the settings', async ({ page }) => {
    await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const titles = page.locator('#subscriptionsPanel .ft-list-item .h3Title')
    await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])

    const section = await goToSettingsSection(page, 'subscriptions')
    await expect(section.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible()
    await expect(section.getByRole('heading', { name: 'RSS feeds', exact: true })).toBeVisible()

    const manager = await openFeedManager(page)
    await expect(manager.getByRole('link', { name: 'RSSHub', exact: true }))
      .toHaveAttribute('href', 'https://github.com/DIYgod/RSSHub')
    const rows = manager.locator('.feedRow')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText(RSS_URL)
    await expect(rows.first().locator('img.feedAvatar')).toHaveAttribute('src', TWITCH_AVATAR)
    await expect(manager.getByRole('button', { name: 'Browse RSSHub' })).toBeVisible()
    // The tab has already refreshed the feeds in this window
    await expect(manager.locator('.feedRow.hasError')).toContainText('Broken feed')

    const input = manager.getByRole('textbox', { name: 'Add Feed' })
    await input.fill('not a url')
    await input.press('Enter')
    await expect(page.getByText('Enter a web address that starts with http:// or https://.')).toBeVisible()

    await input.fill(RSS_URL)
    await input.press('Enter')
    await expect(page.getByText('You already follow this feed.')).toBeVisible()

    await input.fill(ATOM_URL)
    await input.press('Enter')
    await expect(rows).toHaveCount(3)
    await expect(rows.last()).toContainText('PeerTube channel')
    // Feeds that aren't from RSSHub can supply their own image
    await expect(rows.last().locator('img.feedAvatar')).toHaveAttribute('src', PEERTUBE_AVATAR)
    await expect(input).toHaveValue('')

    await manager.getByRole('button', { name: 'Remove Broken feed' }).click()
    await expect(rows).toHaveCount(2)
    expect(await page.evaluate(() => window.$store.getters.getFollowedRssFeeds)).toEqual([
      { ...RSS_FEED, avatar: TWITCH_AVATAR },
      { url: ATOM_URL, title: 'PeerTube channel', avatar: PEERTUBE_AVATAR }
    ])

    await page.locator('.settingsCloseButton').click()
    await expect(page.locator('.settingsWindow')).toBeHidden()
    await expect(titles).toHaveText(['Newest VOD', 'Atom video', 'Older VOD'])
    await expect(page.getByText('1 feed could not be refreshed.')).toBeHidden()
  })

  test('lists, searches, adds and removes feeds in the channel list', async ({ page }) => {
    await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    await expect(page.locator('#subscriptionsPanel .ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])

    await goTo(page, 'subscribedchannels')
    await page.getByRole('combobox', { name: 'Platform' }).click()
    await page.getByRole('option', { name: 'RSS feeds' }).click()
    const rows = page.locator('#subscribedChannelsList .channel')
    const names = rows.locator('.channelName')
    await expect(names).toHaveText(['Broken feed', "Streamer's Twitch videos"])
    // Sorted by their latest items, feeds whose items are unknown come last
    await page.getByRole('combobox', { name: 'Sort By' }).click()
    await page.getByRole('option', { name: 'Last upload (Newest)' }).click()
    await expect(names).toHaveText(["Streamer's Twitch videos", 'Broken feed'])

    // It opened on the empty YouTube list, where it's how channels are added
    const input = page.getByRole('searchbox', { name: 'Search Channels' })
    await input.fill('broken')
    await expect(names).toHaveText(['Broken feed'])
    // and by their address
    await input.fill('broken.xml')
    await expect(names).toHaveText(['Broken feed'])

    // Like in the feed manager, removing a feed can be undone
    await rows.getByRole('button', { name: 'Following' }).click()
    await expect(rows).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFollowedRssFeeds.map(feed => feed.url))).toEqual([RSS_URL])
    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
    await expect(names).toHaveText(['Broken feed'])
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFollowedRssFeeds.map(feed => feed.url))).toEqual([RSS_URL, BROKEN_URL])

    // Addresses follow the feed there
    await input.fill(ATOM_URL)
    await input.press('Enter')
    await expect(input).toHaveValue('')
    await expect(names).toHaveText(["Streamer's Twitch videos", 'PeerTube channel', 'Broken feed'])
    await expect(rows.nth(1).locator('img.channelThumbnail')).toHaveAttribute('src', PEERTUBE_AVATAR)

    // A feed opens its items in the RSS tab
    await names.filter({ hasText: "Streamer's Twitch videos" }).click()
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.path)).toBe('/subscriptions')
    await expect(page.locator('#subscriptionsPanel .ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])
  })

  test('adds a feed by picking an RSSHub instance, service and creator', async ({ page }) => {
    await mockFeeds(page)
    const otherUrl = 'https://rss.example.test/twitch/video/Other'
    const requests = []
    let release
    const held = new Promise(resolve => { release = resolve })
    await page.route('https://raw.githubusercontent.com/RSSNext/rsshub-docs/**', route => route.fulfill({
      body: `const instances = [
  { url: 'https://down.example.test', location: '🇩🇪', maintainer: 'Down' },
  { url: 'https://rss.example.test/', location: '🇺🇸' },
];`
    }))
    await page.route('https://down.example.test/**', route => route.fulfill({ status: 502, body: 'Bad gateway' }))
    await page.route(/^https:\/\/rss\.example\.test\/(api\/namespace|twitch\/video\/Other)/, route => {
      const url = route.request().url()
      requests.push(url)
      if (url === otherUrl) {
        return held.then(() => route.fulfill({ contentType: 'application/rss+xml', body: rssFeed.replace("Streamer's Twitch videos", "Other's Twitch videos") }))
      }
      return route.fulfill({ json: RSSHUB_NAMESPACES })
    })

    const manager = await openFeedManager(page)
    await manager.getByRole('button', { name: 'Browse RSSHub' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add a feed from RSSHub' })
    const service = dialog.getByRole('combobox', { name: 'Service' })
    await expect(service).toBeDisabled()

    const instance = dialog.getByRole('combobox', { name: 'RSSHub instance' })
    await instance.click()
    const instanceOptions = dialog.locator('.instanceInput .list li')
    await expect(instanceOptions).toHaveText(['down.example.test 🇩🇪', 'rss.example.test 🇺🇸'])
    await instanceOptions.first().click()
    await expect(dialog.getByRole('alert')).toContainText('This instance did not return its services.')
    await expect(service).toBeDisabled()

    // A custom host works without a scheme
    await instance.fill('rss.example.test')
    await instance.press('Enter')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await expect(service).toBeEnabled()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getRssHubInstance)).toBe('https://rss.example.test')

    await service.fill('tw')
    // Name matches come before matches in the address
    const serviceOptions = dialog.locator('.serviceInput .list li')
    await expect(serviceOptions).toHaveText(['Twitch (www.twitch.tv) · twitch', 'Twitch (www.twitch.tv) · twitchmirror', 'Art (art.com.tw)'])
    // Services with the same name stay apart
    await serviceOptions.nth(1).click()
    await expect(dialog.getByRole('combobox', { name: 'Feed type' })).toContainText('Clips')
    await service.fill('tw')
    await serviceOptions.first().click()
    await expect(service).toHaveValue('Twitch (www.twitch.tv) · twitch')

    const feedType = dialog.getByRole('combobox', { name: 'Feed type' })
    await expect(feedType).toContainText('Live')
    await feedType.click()
    await page.getByRole('option', { name: 'Channel Video' }).click()
    await expect(dialog.getByRole('combobox', { name: 'filter (optional)' })).toContainText('All')

    const add = dialog.getByRole('button', { name: 'Add Feed' })
    await expect(add).toBeDisabled()
    const login = dialog.getByRole('textbox', { name: 'login' })
    await expect(login).toHaveAttribute('placeholder', 'e.g. riotgames')
    await login.fill('Other')
    // The default filter is left out of the address
    await expect(dialog.locator('.feedUrlPreview')).toHaveText(otherUrl)
    await add.click()

    // The dialog closes without waiting for the feed, which loads from the feed URL box
    await expect(dialog).toHaveCount(0)
    const input = manager.getByRole('textbox', { name: 'Add Feed' })
    await expect(input).toHaveValue(otherUrl)
    await expect(input).toBeDisabled()
    await expect(manager.getByRole('progressbar', { name: 'Add Feed' })).toBeVisible()
    await expect(manager.getByRole('button', { name: 'Browse RSSHub' })).toBeDisabled()

    release()
    await expect(manager.locator('.feedRow').last()).toContainText("Other's Twitch videos")
    await expect(input).toHaveValue('')
    expect(await page.evaluate(() => window.$store.getters.getFollowedRssFeeds.at(-1).url)).toBe(otherUrl)
    expect(requests).toEqual(['https://rss.example.test/api/namespace', otherUrl])

    // The instance is remembered
    await manager.getByRole('button', { name: 'Browse RSSHub' }).click()
    await expect(dialog.getByRole('combobox', { name: 'RSSHub instance' })).toHaveValue('https://rss.example.test')
    await expect(dialog.getByRole('combobox', { name: 'Service' })).toBeEnabled()
  })

  test('retries a failed feed from the feed manager', async ({ page }) => {
    const mock = await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    const titles = panel.locator('.ft-list-item .h3Title')
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeVisible()

    // The edit button beside the refresh button opens the feed manager directly
    await page.locator('.subscriptionsHeader').getByRole('button', { name: 'Manage RSS feeds' }).click()
    const manager = page.locator('.settingsSubpageContent')
    const brokenRow = manager.locator('.feedRow').filter({ hasText: 'Broken feed' })
    const retry = brokenRow.getByRole('button', { name: 'Retry Broken feed' })
    await expect(brokenRow).toHaveClass(/hasError/)
    await expect(manager.locator('.feedRow').first().getByRole('button', { name: /^Retry/ })).toHaveCount(0)

    await retry.click()
    await expect(page.getByText('The feed could not be loaded.', { exact: false })).toBeVisible()
    await expect(brokenRow).toHaveClass(/hasError/)

    mock.brokenFeedWorks = true
    await retry.click()
    await expect(brokenRow).not.toHaveClass(/hasError/)
    await expect(retry).toHaveCount(0)

    await page.locator('.settingsCloseButton').click()
    await expect(titles).toHaveText(['Newest VOD', 'Repaired item', 'Older VOD'])
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeHidden()
  })

  test('dismisses the refresh error banner until the failed feeds change', async ({ page }) => {
    await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    // The status region stays mounted so that screen readers announce the banner
    const status = panel.getByRole('status').filter({ has: page.locator('.errorBanner') })
    const banner = status.locator('.errorBanner')
    await expect(banner).toHaveText('1 feed could not be refreshed.')

    // A refresh hides the banner, so it takes the focus off its button
    let releaseShortcutRefresh
    const shortcutRefreshHeld = new Promise(resolve => { releaseShortcutRefresh = resolve })
    await page.route(RSS_URL, async route => {
      await shortcutRefreshHeld
      await route.fallback()
    })
    await banner.getByRole('button', { name: 'Close' }).focus()
    await page.keyboard.press('r')
    await expect(banner).toHaveCount(0)
    await expect(panel).toBeFocused()
    releaseShortcutRefresh()
    await expect(banner).toHaveText('1 feed could not be refreshed.')
    await page.unroute(RSS_URL)

    await banner.getByRole('button', { name: 'Close' }).click()
    await expect(banner).toHaveCount(0)
    await expect(panel).toBeFocused()
    await expect(panel.locator('.errorStatus')).toBeEmpty()

    // Leaving the page keeps the banner dismissed
    await goTo(page, 'history')
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])
    await expect(banner).toHaveCount(0)

    // The same feed failing again keeps the banner dismissed
    let release
    const held = new Promise(resolve => { release = resolve })
    await page.route(RSS_URL, async route => {
      await held
      await route.fulfill({ contentType: 'application/rss+xml', body: rssFeed })
    })
    const header = page.locator('.subscriptionsHeader')
    const refreshing = page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')
    await header.getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(refreshing).toBeVisible()
    release()
    await expect(refreshing).toHaveCount(0)
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])
    await expect(banner).toHaveCount(0)

    await page.unroute(RSS_URL)
    await page.route(RSS_URL, route => route.fulfill({ status: 500, body: 'Server error' }))
    await header.getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(banner).toHaveText('2 feeds could not be refreshed.')

    // The earlier dismissal no longer applies once the failures changed
    await page.unroute(RSS_URL)
    await header.getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(banner).toHaveText('1 feed could not be refreshed.')
  })

  test('opens the feed manager from the RSS tab after settings were opened before', async ({ page }) => {
    await mockFeeds(page)
    const section = await goToSettingsSection(page, 'subscriptions')
    const manager = page.locator('.settingsSubpageContent')
    await page.locator('.settingsCloseButton').click()
    await expect(page.locator('.settingsWindow')).toBeHidden()

    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const header = page.locator('.subscriptionsHeader')
    for (let attempt = 0; attempt < 2; attempt++) {
      await header.getByRole('button', { name: 'Manage RSS feeds' }).click()
      await expect(manager.getByRole('textbox', { name: 'Add Feed' })).toBeVisible()
      // Focus stays in the window, so Escape closes it
      await page.keyboard.press('Escape')
      await expect(page.locator('.settingsWindow')).toBeHidden()
    }

    // The settings button still opens the manager afterwards
    await goTo(page, 'settings')
    await page.locator('.settingsWindow').getByRole('banner').getByRole('button', { name: 'Subscriptions' }).click()
    await expect(manager).toHaveCount(0)
    await section.getByRole('button', { name: 'Manage RSS feeds' }).click()
    await expect(manager.getByRole('textbox', { name: 'Add Feed' })).toBeVisible()
  })

  test('keeps a feed added while another refresh is running', async ({ page }) => {
    await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const titles = page.locator('#subscriptionsPanel .ft-list-item .h3Title')
    await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])

    // Hold the next refresh of the existing feed until the new feed is added
    let release
    const held = new Promise(resolve => { release = resolve })
    let delivered = false
    await page.route(RSS_URL, async route => {
      await held
      await route.fulfill({ contentType: 'application/rss+xml', body: rssFeed })
      delivered = true
    })
    const header = page.locator('.subscriptionsHeader')
    await header.getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toBeVisible()

    await header.getByRole('button', { name: 'Manage RSS feeds' }).click()
    const manager = page.locator('.settingsSubpageContent')
    const input = manager.getByRole('textbox', { name: 'Add Feed' })
    await input.fill(ATOM_URL)
    await input.press('Enter')
    await expect(manager.locator('.feedRow')).toHaveCount(3)
    await page.locator('.settingsCloseButton').click()
    await expect(titles).toHaveText(['Newest VOD', 'Atom video', 'Older VOD'])

    release()
    await expect.poll(() => delivered).toBe(true)
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    // Let the finished refresh render before checking that it kept the new feed
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(await titles.allTextContents()).toEqual(['Newest VOD', 'Atom video', 'Older VOD'])
  })

  test('keeps a feed retried while another refresh is running', async ({ page }) => {
    const mock = await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    const titles = panel.locator('.ft-list-item .h3Title')
    await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeVisible()

    // The broken feed fails again in the held refresh, then a retry repairs it
    let release
    const held = new Promise(resolve => { release = resolve })
    let delivered = false
    await page.route(RSS_URL, async route => {
      await held
      await route.fulfill({ contentType: 'application/rss+xml', body: rssFeed })
      delivered = true
    })
    const header = page.locator('.subscriptionsHeader')
    await header.getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toBeVisible()

    mock.brokenFeedWorks = true
    await header.getByRole('button', { name: 'Manage RSS feeds' }).click()
    const brokenRow = page.locator('.settingsSubpageContent .feedRow').filter({ hasText: 'Broken feed' })
    await brokenRow.getByRole('button', { name: 'Retry Broken feed' }).click()
    await expect(brokenRow).not.toHaveClass(/hasError/)
    await page.locator('.settingsCloseButton').click()
    await expect(titles).toHaveText(['Newest VOD', 'Repaired item', 'Older VOD'])

    mock.brokenFeedWorks = false
    release()
    await expect.poll(() => delivered).toBe(true)
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(await titles.allTextContents()).toEqual(['Newest VOD', 'Repaired item', 'Older VOD'])
    await expect(panel.getByText('1 feed could not be refreshed.')).toHaveCount(0)
  })

  test('cancels a running refresh and keeps the previous items', async ({ page }) => {
    await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    const titles = panel.locator('.ft-list-item .h3Title')
    await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeVisible()

    // The feed never answers, so only cancelling ends the refresh
    let aborted = 0
    page.on('requestfailed', (request) => {
      if (request.url() === RSS_URL) aborted++
    })
    await page.route(RSS_URL, () => {})
    const header = page.locator('.subscriptionsHeader')
    const loading = page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')
    await header.getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(loading).toBeVisible()
    await header.getByRole('button', { name: 'Cancel Refresh' }).click()
    await expect(loading).toHaveCount(0)
    await expect.poll(() => aborted).toBe(1)
    await expect(header.getByRole('button', { name: /^Refresh RSS/ })).toHaveAttribute('aria-disabled', 'false')
    expect(await titles.allTextContents()).toEqual(['Newest VOD', 'Older VOD'])
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeVisible()

    // The New feed refreshes only the RSS feeds without subscriptions, and cancels them too
    await page.locator('[data-subscription-feed-tab="all"]').click()
    await header.getByRole('button', { name: /^Refresh / }).click()
    await expect(loading).toBeVisible()
    await header.getByRole('button', { name: 'Cancel Refresh' }).click()
    await expect(loading).toHaveCount(0)
    await expect.poll(() => aborted).toBe(2)

    // Holding the New tab on phones cancels it too
    await header.getByRole('button', { name: /^Refresh / }).click()
    await expect(loading).toBeVisible()
    await page.locator('[data-subscription-feed-tab="all"]').evaluate(element => element.dispatchEvent(new PointerEvent('contextmenu', {
      bubbles: true, cancelable: true, pointerType: 'touch'
    })))
    await page.locator('.mobileLinkActions').getByRole('menuitem', { name: 'Cancel Refresh' }).click()
    await expect(loading).toHaveCount(0)
    await expect.poll(() => aborted).toBe(3)

    // The tab renders its items after switching
    await page.locator('[data-rss-feeds-tab]').click()
    await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeVisible()
  })

  test('keeps the previous items of a feed that fails to refresh', async ({ page }) => {
    await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    const titles = panel.locator('.ft-list-item .h3Title')
    await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])

    let failed = false
    await page.route(RSS_URL, async route => {
      await route.fulfill({ status: 500, body: 'Server error' })
      failed = true
    })
    await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(panel.getByText('2 feeds could not be refreshed.')).toBeVisible()
    expect(failed).toBe(true)
    expect(await titles.allTextContents()).toEqual(['Newest VOD', 'Older VOD'])
  })

  test('takes over the items and seen history that earlier versions cached', async ({ page }) => {
    await mockFeeds(page)
    let requested = false
    await page.route(RSS_URL, (route) => {
      requested = true
      return route.fulfill({ contentType: 'application/rss+xml', body: rssFeed })
    })
    // Earlier versions kept them in the local storage
    await page.evaluate(({ feedUrl, published }) => {
      localStorage.setItem('rssFeedItems', JSON.stringify([
        { id: 'vod-9', url: 'https://www.twitch.tv/videos/9', title: 'Cached VOD', author: 'Streamer', thumbnail: '', published, feedUrl, isNew: true }
      ]))
      localStorage.setItem('rssFeedSeenHistory', JSON.stringify({ [feedUrl]: ['vod-8'] }))
    }, { feedUrl: RSS_URL, published: now })
    await page.reload()
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()

    // The feed loaded before, so only the one that never did loads
    const panel = page.locator('#subscriptionsPanel')
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Cached VOD'])
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeVisible()
    expect(requested).toBe(false)
    await expect.poll(() => cachedNewTitles(page)).toEqual(['Cached VOD'])
    expect(await page.evaluate(() => [localStorage.getItem('rssFeedItems'), localStorage.getItem('rssFeedSeenHistory')]))
      .toEqual([null, null])
  })

  test('loads only the feeds that never loaded after a restart', async ({ page }) => {
    const state = await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    const titles = panel.locator('.ft-list-item .h3Title')
    await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeVisible()

    let requested = false
    await page.route(RSS_URL, (route) => {
      requested = true
      return route.fulfill({ contentType: 'application/rss+xml', body: rssFeed })
    })
    await page.reload()
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    await expect(panel.getByText('1 feed could not be refreshed.')).toBeVisible()
    await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
    expect(requested).toBe(false)

    // Once the feed loads, it shows its cached items after a restart too
    state.brokenFeedWorks = true
    await page.reload()
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    await expect(titles).toHaveText(['Newest VOD', 'Repaired item', 'Older VOD'])
    state.brokenFeedWorks = false
    await page.reload()
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    await expect(titles).toHaveText(['Newest VOD', 'Repaired item', 'Older VOD'])
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    await expect(panel.getByText(/could not be refreshed/)).toHaveCount(0)
    expect(requested).toBe(false)
  })

  test.describe('with fetching on startup enabled', () => {
    test.use({
      seed: {
        settings: {
          fetchSubscriptionsAutomatically: true,
          enableRssFeeds: true,
          followedRssFeeds: [RSS_FEED, BROKEN_FEED]
        }
      }
    })

    test('keeps the items of a feed that fails to refresh after a restart', async ({ page }) => {
      await mockFeeds(page)
      await goTo(page, 'subscriptions')
      await page.locator('[data-rss-feeds-tab]').click()
      const panel = page.locator('#subscriptionsPanel')
      const titles = panel.locator('.ft-list-item .h3Title')
      await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])

      await page.route(RSS_URL, route => route.fulfill({ status: 500, body: 'Server error' }))
      await page.reload()
      await goTo(page, 'subscriptions')
      await page.locator('[data-rss-feeds-tab]').click()
      await expect(panel.getByText('2 feeds could not be refreshed.')).toBeVisible()
      await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
    })

    test('keeps the startup refresh running, and canceled once canceled, when another feed opens', async ({ page }) => {
      await mockFeeds(page)
      await goTo(page, 'subscriptions')
      await page.locator('[data-rss-feeds-tab]').click()
      const titles = page.locator('#subscriptionsPanel .ft-list-item .h3Title')
      await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])

      // The feed never answers, so only cancelling ends the refresh
      let requested = 0
      let aborted = 0
      await page.route(RSS_URL, () => { requested++ })
      await page.reload()
      page.on('requestfailed', (request) => {
        if (request.url() === RSS_URL) aborted++
      })
      await goTo(page, 'subscriptions')
      const newTab = page.locator('[data-subscription-feed-tab="all"]')
      const rssTab = page.locator('[data-rss-feeds-tab]')
      const loading = rssTab.locator('.tabLoadingIndicator')
      await newTab.click()
      await expect.poll(() => requested).toBe(1)
      await rssTab.click()
      await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
      await expect(loading).toBeVisible()
      expect({ requested, aborted }).toEqual({ requested: 1, aborted: 0 })

      await page.locator('.subscriptionsHeader').getByRole('button', { name: 'Cancel Refresh' }).click()
      await expect.poll(() => aborted).toBe(1)
      await newTab.click()
      await expect(newTab).toHaveAttribute('aria-selected', 'true')
      await rssTab.click()
      await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
      await expect(loading).toHaveCount(0)
      expect(requested).toBe(1)
    })

    test('keeps the items of a feed added before the RSS tab was opened after a restart', async ({ page }) => {
      await mockFeeds(page)
      const manager = await openFeedManager(page)
      const input = manager.getByRole('textbox', { name: 'Add Feed' })
      await input.fill(ATOM_URL)
      await input.press('Enter')
      await expect(manager.locator('.feedRow')).toHaveCount(3)
      // The list shows the feed before it is saved, and the input clears once it is
      await expect(input).toHaveValue('')

      await page.route(ATOM_URL, route => route.fulfill({ status: 500, body: 'Server error' }))
      await page.reload()
      await goTo(page, 'subscriptions')
      await page.locator('[data-rss-feeds-tab]').click()
      const panel = page.locator('#subscriptionsPanel')
      await expect(panel.getByText('2 feeds could not be refreshed.')).toBeVisible()
      await expect(panel.locator('.ft-list-item .h3Title', { hasText: 'Atom video' })).toBeVisible()
    })
  })

  test('shows the progress of watched items', async ({ page }) => {
    await mockFeeds(page)
    // A lower watched threshold counts it as watched halfway through
    await saveExternalHistoryEntry(page, 'https://www.twitch.tv/videos/3', { isWatched: true, watchProgress: 60, lengthSeconds: 120 })
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const items = page.locator('#subscriptionsPanel .ft-list-item')
    await expect(items).toHaveCount(2)
    await expect(items.first()).toHaveClass(/watched/)
    await expect(items.first().locator('.videoWatched')).toHaveText('Watched')
    // Like on YouTube video cards, the line shows the saved position, not the whole length
    await expect(items.first().locator('.watchedProgressBar')).toHaveAttribute('data-progress', '50')
    await expect(items.nth(1)).not.toHaveClass(/watched/)
    await expect(items.nth(1).locator('.watchedProgressBar')).toHaveCount(0)

    // Playback saves a position
    await saveExternalHistoryEntry(page, 'https://www.twitch.tv/videos/1', { watchProgress: 30, lengthSeconds: 120 })
    await expect(items.nth(1).locator('.watchedProgressBar')).toHaveAttribute('data-progress', '25')
    await expect(items.nth(1)).not.toHaveClass(/watched/)

    // Marking it as watched without playing it leaves it without a position
    await saveExternalHistoryEntry(page, 'https://www.twitch.tv/videos/1', { isWatched: true, lengthSeconds: 120 })
    await expect(items.nth(1)).toHaveClass(/watched/)
    await expect(items.nth(1).locator('.watchedProgressBar')).toHaveCount(0)
  })

  test('marks items as watched, copies their link, and downloads them from the context menu', async ({ app, page }) => {
    const newestUrl = 'https://www.twitch.tv/videos/3'
    const olderUrl = 'https://www.twitch.tv/videos/1'
    await mockFeeds(page)
    await saveExternalHistoryEntry(page, olderUrl, { watchProgress: 30, lengthSeconds: 120 })
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const items = page.locator('#subscriptionsPanel .ft-list-item')
    const [newest, older] = [items.first(), items.nth(1)]
    await expect(items).toHaveCount(2)
    const menu = page.locator('.contextMenu')
    const position = async url => {
      const entry = await externalHistoryEntry(page, url)
      return entry && { watchProgress: entry.watchProgress, lengthSeconds: entry.lengthSeconds, isWatched: entry.isWatched }
    }
    const openMenu = item => item.locator('.title').click({ button: 'right' })

    // Without a saved position, marking it as watched already starts it over next time
    await openMenu(newest)
    await expect(menu.getByRole('menuitem', { name: 'Mark As Fully Watched' })).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Mark As Watched' }).click()
    await expect(newest).toHaveClass(/watched/)
    await expect(newest.locator('.videoWatched')).toHaveText('Watched')
    expect(await position(newestUrl)).toEqual({ watchProgress: 0, lengthSeconds: 0, isWatched: true })

    await openMenu(newest)
    await menu.getByRole('menuitem', { name: 'Unmark As Watched' }).click()
    await expect(newest).not.toHaveClass(/watched/)
    expect(await position(newestUrl)).toEqual({ watchProgress: 0, lengthSeconds: 0, isWatched: false })

    // Marking it as watched keeps where it resumes, marking it as fully watched starts it over
    await openMenu(older)
    await menu.getByRole('menuitem', { name: 'Mark As Watched' }).click()
    await expect(older).toHaveClass(/watched/)
    expect(await position(olderUrl)).toEqual({ watchProgress: 30, lengthSeconds: 120, isWatched: true })
    await openMenu(older)
    await menu.getByRole('menuitem', { name: 'Mark As Fully Watched' }).click()
    await expect.poll(() => position(olderUrl)).toEqual({ watchProgress: 120, lengthSeconds: 120, isWatched: true })
    await expect(older).toHaveClass(/watched/)

    await openMenu(older)
    await menu.getByRole('menuitem', { name: 'Copy Link' }).click()
    await expect.poll(() => app.electronApp.evaluate(({ clipboard }) => clipboard.readText())).toBe(olderUrl)

    // The swipe gestures from the settings work on them too
    await page.evaluate(() => window.$store.commit('setThumbnailLeftSwipeAction', 'history'))
    const session = await page.context().newCDPSession(page)
    try {
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
      await swipeAction(page, session, newest.locator('.title'), null)
      await expect(newest).toHaveClass(/watched/)
      // A hold that opened the menu doesn't also swipe
      const rect = await newest.locator('.title').boundingBox()
      const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
      await expect(page.getByRole('menuitem', { name: 'Unmark As Watched' })).toBeVisible()
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x - 40 }] })
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x - 120 }] })
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await expect(page.locator('.thumbnailSwipeFeedback')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menuitem', { name: 'Unmark As Watched' })).toHaveCount(0)
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    } finally { await session.detach() }
    await expect(newest).toHaveClass(/watched/)
    expect(await position(newestUrl)).toEqual({ watchProgress: 0, lengthSeconds: 0, isWatched: true })
    await expect(page).toHaveURL(/#\/subscriptions/)

    // The options button opens the same menu
    await page.evaluate(() => window.$store.dispatch('updateShowVideoMenuButton', true))
    await older.hover()
    await older.getByRole('button', { name: 'More Options' }).click()
    await menu.getByRole('menuitem', { name: 'Download', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Older VOD' })).toBeVisible()
  })
})

test.describe('with a followed feed', () => {
  test.use({
    seed: {
      settings: { fetchSubscriptionsAutomatically: false, enableRssFeeds: true, followedRssFeeds: [RSS_FEED] }
    }
  })

  test('shows and cancels a refresh running in another window', async ({ app, page }) => {
    await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    await expect(page.locator('#subscriptionsPanel .ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])

    // The feed never answers, so only cancelling ends the refresh
    let aborted = 0
    page.on('requestfailed', (request) => {
      if (request.url() === RSS_URL) aborted++
    })
    await page.route(RSS_URL, () => {})
    await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toBeVisible()

    const other = await openNewWindowFromTabBar(app, page)
    await waitForAppReady(other)
    // The other window shows the cached items and doesn't refresh them itself
    const otherRequests = []
    await mockFeeds(other)
    other.on('request', (request) => {
      if (request.url() === RSS_URL) otherRequests.push(request.url())
    })
    await goTo(other, 'subscriptions')
    await other.locator('[data-rss-feeds-tab]').click()
    await expect(other.locator('#subscriptionsPanel .ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])
    const otherLoading = other.locator('[data-rss-feeds-tab] .tabLoadingIndicator')
    await expect(otherLoading).toBeVisible()

    await other.locator('.subscriptionsHeader').getByRole('button', { name: 'Cancel Refresh' }).click()
    await expect.poll(() => aborted).toBe(1)
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    await expect(otherLoading).toHaveCount(0)
    await expect(other.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }))
      .toHaveAttribute('aria-disabled', 'false')

    // The refresh ends for the other window when its window closes
    await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(otherLoading).toBeVisible()
    await page.close()
    app.page = other
    await expect(otherLoading).toHaveCount(0)
    expect(otherRequests).toEqual([])
  })
})

test.describe('with new items', () => {
  test.use({
    seed: {
      settings: {
        fetchSubscriptionsAutomatically: false,
        enableRssFeeds: true,
        followedRssFeeds: [RSS_FEED],
        showNewSubscriptionFeedIndicators: true,
        newSubscriptionFeedView: 'combined'
      }
    }
  })

  // Two items that the first load didn't have
  const updatedRssFeed = rssFeed.replace('<item>', `<item>
      <title>Brand new VOD</title>
      <link>https://www.twitch.tv/videos/4</link>
      <pubDate>${new Date(now - 60000).toUTCString()}</pubDate>
      <guid isPermaLink="false">vod-4</guid>
    </item>
    <item>
      <title>Second new VOD</title>
      <link>https://www.twitch.tv/videos/5</link>
      <pubDate>${new Date(now - 120000).toUTCString()}</pubDate>
      <guid isPermaLink="false">vod-5</guid>
    </item>
    <item>`)

  /**
   * @param {import('@playwright/test').Page} page
   */
  async function loadNewItems(page) {
    await mockFeeds(page)
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])
    // The first load of a feed has nothing to compare to
    await expect(panel.locator('.newContentDot')).toHaveCount(0)

    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: updatedRssFeed }))
    await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(panel.locator('.ft-list-item .h3Title'))
      .toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD', 'Older VOD'])
  }

  test('marks items from later refreshes as new until they are seen', async ({ page }) => {
    await loadNewItems(page)
    const panel = page.locator('#subscriptionsPanel')
    const newItems = panel.locator('.ft-list-item').filter({ has: page.locator('.newContentDot') })
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD', 'Second new VOD'])

    // The context menu marks a single item as seen
    await newItems.nth(1).locator('.title').click({ button: 'right' })
    await page.locator('.contextMenu').getByRole('menuitem', { name: 'Mark As Seen' }).click()
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD'])

    // Another refresh keeps both the new and the seen state
    await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD'])

    // So does a restart
    await page.reload()
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD'])

    await page.getByRole('button', { name: 'Mark all as seen' }).click()
    await expect(newItems).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Mark all as seen' })).toHaveCount(0)
    await expect(panel.locator('.ft-list-item')).toHaveCount(4)
  })

  test('marks an item as seen when it is opened', async ({ page }) => {
    await loadNewItems(page)
    const panel = page.locator('#subscriptionsPanel')
    await panel.locator('.ft-list-item .h3Title', { hasText: 'Brand new VOD' }).click()
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.path)).toBe('/external-media')
    await expect.poll(() => cachedNewTitles(page)).toEqual(['Second new VOD'])
  })

  test('marks the first item of a feed that was empty as new', async ({ page }) => {
    await mockFeeds(page)
    // A live stream feed only has an item while the stream is live
    const emptyFeed = rssFeed.replace(/<item>[\s\S]*<\/item>/, '')
    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: emptyFeed }))
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    await expect(panel.getByText('Your feeds currently do not have any items.')).toBeVisible()

    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: rssFeed }))
    await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])
    await expect(panel.locator('.newContentDot')).toHaveCount(2)
  })

  test('lists new items in the New feed', async ({ page }) => {
    await loadNewItems(page)
    const panel = page.locator('#subscriptionsPanel')
    await page.locator('[data-subscription-feed-tab="all"]').click()

    // The combined view has a section for them
    const section = panel.locator('section', { has: page.getByRole('heading', { name: 'RSS' }) })
    await expect(section.locator('.ft-list-item .h3Title')).toHaveText(['Brand new VOD', 'Second new VOD'])
    // Everything in the New feed is new, so the items don't need dots
    await expect(section.locator('.newContentDot')).toHaveCount(0)

    // Its refresh also refreshes the RSS feeds, and waits for them
    let release
    const held = new Promise(resolve => { release = resolve })
    let rssRequests = 0
    await page.route(RSS_URL, async (route) => {
      rssRequests++
      await held
      await route.fulfill({ contentType: 'application/rss+xml', body: updatedRssFeed })
    })
    const header = page.locator('.subscriptionsHeader')
    const refresh = header.getByRole('button', { name: /^Refresh / })
    await refresh.click()
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toBeVisible()
    await expect(header.getByRole('button', { name: 'Cancel Refresh' })).toBeVisible()
    release()
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    await expect(refresh).toHaveAttribute('aria-disabled', 'false')

    // As does the tabbed view, from any of its tabs
    await header.getByRole('button', { name: 'Show Tabbed View' }).click()
    await page.locator('[data-new-feed-tab="videos"]').click()
    await refresh.click()
    await expect.poll(() => rssRequests).toBe(2)
    await expect(refresh).toHaveAttribute('aria-disabled', 'false')

    // And reloading all feeds from another tab
    await page.locator('[data-subscription-feed-tab="videos"]').click()
    await page.locator('[data-subscription-feed-tab="all"]').click({ button: 'right' })
    await page.getByRole('menu', { name: 'Context menu' }).getByRole('menuitem', { name: 'Reload All Feeds' }).click()
    await expect.poll(() => rssRequests).toBe(3)
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    await page.locator('[data-subscription-feed-tab="all"]').click()

    const rssTab = page.locator('[data-new-feed-rss-tab]')
    await expect(rssTab.locator('.newFeedTabDot')).toBeVisible()
    await rssTab.click()
    await expect(rssTab).toHaveAttribute('aria-selected', 'true')
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Brand new VOD', 'Second new VOD'])

    // The sort order applies to them too
    await page.evaluate(() => window.$store.dispatch('updateNewSubscriptionFeedSortBy', 'oldest'))
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Second new VOD', 'Brand new VOD'])

    await page.getByRole('button', { name: 'Mark all as seen' }).click()
    await expect(panel.getByText('There is no new content.')).toBeVisible()
    await expect(rssTab.locator('.newFeedTabDot')).toHaveCount(0)

    await page.locator('[data-rss-feeds-tab]').click()
    await expect(page.locator('#subscriptionsPanel .ft-list-item')).toHaveCount(4)
    await expect(page.locator('#subscriptionsPanel .newContentDot')).toHaveCount(0)
  })

  test('refreshes the feeds on their auto refresh interval', async ({ page }) => {
    await mockFeeds(page)
    await page.evaluate(() => window.$store.dispatch('updateRssFeedsAutoRefreshInterval', '1800000'))
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])

    const header = page.locator('.subscriptionsHeader')
    const nextRefresh = () => page.evaluate(() => Number(localStorage.getItem('rssFeedsNextAutoRefresh')))
    const scheduled = await nextRefresh()
    expect(scheduled - Date.now()).toBeGreaterThan(29 * 60000)
    await expect(header.locator('.nextAutoRefreshTimestamp')).toBeVisible()
    await expect(header.locator('.nextAutoRefreshCountdown')).toBeVisible()

    // Another window reaches the deadline
    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: updatedRssFeed }))
    await page.evaluate(() => {
      localStorage.setItem('rssFeedsNextAutoRefresh', String(Date.now() - 1000))
      window.dispatchEvent(new StorageEvent('storage', { key: 'rssFeedsNextAutoRefresh' }))
    })
    await expect(panel.locator('.ft-list-item .h3Title'))
      .toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD', 'Older VOD'])
    await expect.poll(nextRefresh).toBeGreaterThan(Date.now() + 29 * 60000)

    // Reaching the deadline during a refresh that ends without moving it, such
    // as a cancelled one, still schedules the next refresh
    await page.route(RSS_URL, () => {})
    await header.getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(header.getByRole('button', { name: 'Cancel Refresh' })).toBeVisible()
    await page.evaluate(() => {
      localStorage.setItem('rssFeedsNextAutoRefresh', String(Date.now() - 1000))
      window.dispatchEvent(new StorageEvent('storage', { key: 'rssFeedsNextAutoRefresh' }))
    })
    await expect.poll(nextRefresh).toBeGreaterThan(Date.now() + 29 * 60000)
    await header.getByRole('button', { name: 'Cancel Refresh' }).click()
    await expect(header.getByRole('button', { name: /^Refresh RSS/ })).toBeVisible()
    expect(await nextRefresh()).toBeGreaterThan(Date.now() + 29 * 60000)

    // Turning it off stops the refreshes
    await page.evaluate(() => window.$store.dispatch('updateRssFeedsAutoRefreshInterval', '0'))
    await expect.poll(nextRefresh).toBe(0)
  })

  test('marks items as unseen from the context menu', async ({ page }) => {
    await loadNewItems(page)
    const panel = page.locator('#subscriptionsPanel')
    const newItems = panel.locator('.ft-list-item').filter({ has: page.locator('.newContentDot') })
    const menu = page.locator('.contextMenu')
    const openMenu = title => panel.locator('.ft-list-item', { hasText: title }).locator('.title').click({ button: 'right' })

    // New items can only be marked as seen
    await openMenu('Brand new VOD')
    await expect(menu.getByRole('menuitem', { name: 'Mark As Seen' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Mark As Unseen' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await openMenu('Newest VOD')
    await expect(menu.getByRole('menuitem', { name: 'Mark As Seen' })).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Mark As Unseen' }).click()
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD'])

    // A watched item comes back to the New feed too
    await openMenu('Older VOD')
    await menu.getByRole('menuitem', { name: 'Mark As Watched' }).click()
    await expect(panel.locator('.ft-list-item', { hasText: 'Older VOD' })).toHaveClass(/watched/)
    await openMenu('Older VOD')
    await menu.getByRole('menuitem', { name: 'Mark As Unseen' }).click()
    await expect(panel.locator('.ft-list-item', { hasText: 'Older VOD' })).not.toHaveClass(/watched/)
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD', 'Older VOD'])

    // The marks outlast refreshes and restarts
    await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    await page.reload()
    await goTo(page, 'subscriptions')
    await page.locator('[data-subscription-feed-tab="all"]').click()
    const section = panel.locator('section', { has: page.getByRole('heading', { name: 'RSS' }) })
    await expect(section.locator('.ft-list-item .h3Title'))
      .toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD', 'Older VOD'])
  })

  test('reloads the RSS feeds and marks them as seen from the context menus of their tabs', async ({ page }) => {
    await loadNewItems(page)
    let requests = 0
    page.on('request', (request) => {
      if (request.url() === RSS_URL) requests++
    })
    const rssTab = page.locator('[data-rss-feeds-tab]')
    const loading = rssTab.locator('.tabLoadingIndicator')
    await expect(loading).toHaveCount(0)
    const menu = page.getByRole('menu', { name: 'Context menu' })

    await rssTab.click({ button: 'right' })
    await expect(menu.getByRole('menuitem', { name: 'Mark All as Seen' })).toBeVisible()
    await menu.getByRole('menuitem', { name: 'Reload RSS Feeds' }).click()
    await expect.poll(() => requests).toBe(1)
    await expect(loading).toHaveCount(0)

    // The RSS tab of the New feed has the same menu
    await page.locator('[data-subscription-feed-tab="all"]').click()
    await page.locator('.subscriptionsHeader').getByRole('button', { name: 'Show Tabbed View' }).click()
    const newFeedRssTab = page.locator('[data-new-feed-rss-tab]')
    await newFeedRssTab.click()
    const panel = page.locator('#subscriptionsPanel')
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Brand new VOD', 'Second new VOD'])
    await newFeedRssTab.click({ button: 'right' })
    await expect(menu.getByRole('menuitem', { name: 'Reload RSS Feeds' })).toBeVisible()
    await menu.getByRole('menuitem', { name: 'Mark All as Seen' }).click()
    await expect(panel.getByText('There is no new content.')).toBeVisible()
    await expect(newFeedRssTab.locator('.newFeedTabDot')).toHaveCount(0)

    await rssTab.click({ button: 'right' })
    await expect(menu.getByRole('menuitem', { name: 'Reload RSS Feeds' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Mark All as Seen' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    // Holding the tab opens the same actions on phones
    await rssTab.evaluate(element => element.dispatchEvent(new PointerEvent('contextmenu', {
      bubbles: true, cancelable: true, pointerType: 'touch'
    })))
    const mobileMenu = page.locator('.mobileLinkActions')
    await expect(mobileMenu.getByRole('menuitem', { name: 'Mark All as Seen' })).toHaveCount(0)
    await mobileMenu.getByRole('menuitem', { name: 'Reload RSS Feeds', exact: true }).click()
    await expect.poll(() => requests).toBe(2)
  })

  test('remembers items marked as seen that leave the feed before the next refresh', async ({ page }) => {
    await loadNewItems(page)
    const panel = page.locator('#subscriptionsPanel')
    const newItems = panel.locator('.ft-list-item').filter({ has: page.locator('.newContentDot') })
    await panel.locator('.ft-list-item').filter({ hasText: 'Second new VOD' }).locator('.title').click({ button: 'right' })
    await page.locator('.contextMenu').getByRole('menuitem', { name: 'Mark As Seen' }).click()
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD'])

    const withoutItem = updatedRssFeed.replace(/<item>\s*<title>Second new VOD<\/title>[\s\S]*?<\/item>/, '')
    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: withoutItem }))
    const refresh = page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ })
    await refresh.click()
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Brand new VOD', 'Newest VOD', 'Older VOD'])

    // Newer marks push old ones out of the bounded marks, the feed's history still knows it
    await page.evaluate(() => window.$store.commit('setRssFeedSeenItems', '[]'))
    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: updatedRssFeed }))
    await refresh.click()
    await expect(panel.locator('.ft-list-item .h3Title'))
      .toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD', 'Older VOD'])
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD'])
  })

  test('keeps the seen state of items that leave the feed and come back', async ({ page }) => {
    await loadNewItems(page)
    const panel = page.locator('#subscriptionsPanel')
    const newItems = panel.locator('.ft-list-item').filter({ has: page.locator('.newContentDot') })
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD', 'Second new VOD'])

    // The feed drops an item that wasn't new and one that was
    const withoutItems = updatedRssFeed.replace(/<item>\s*<title>(?:Older VOD|Second new VOD)<\/title>[\s\S]*?<\/item>/g, '')
    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: withoutItems }))
    const refresh = page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ })
    await refresh.click()
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Brand new VOD', 'Newest VOD'])

    // When they come back, each keeps its state
    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: updatedRssFeed }))
    await refresh.click()
    await expect(panel.locator('.ft-list-item .h3Title'))
      .toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD', 'Older VOD'])
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD', 'Second new VOD'])
  })

  test('brings back unseen items that another device watched earlier', async ({ page }) => {
    await loadNewItems(page)
    const panel = page.locator('#subscriptionsPanel')
    const menu = page.locator('.contextMenu')
    const item = title => panel.locator('.ft-list-item', { hasText: title })

    // Watched here, then marked as unseen on another device
    await item('Newest VOD').locator('.title').click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Mark As Watched' }).click()
    await expect(item('Newest VOD')).toHaveClass(/watched/)
    const watchedAt = (await externalHistoryEntry(page, 'https://www.twitch.tv/videos/3')).timeWatched
    // Watched on another device, then marked as unseen here
    await item('Older VOD').locator('.title').click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Mark As Unseen' }).click()

    const remote = {
      history: await encryptSyncDocument([watchedRemotely('https://www.twitch.tv/videos/1', now - 60000)], SYNC_KEY, SYNC_SALT, syncCollectionContext('history')),
      seenRssItems: await encryptSyncDocument([{ key: `${RSS_URL}\nvod-3`, unseenAt: watchedAt + 1000 }], SYNC_KEY, SYNC_SALT, syncCollectionContext('seenRssItems')),
    }
    await mockSyncServer(page, remote)
    expect(await syncWithSyncServer(page)).toEqual(['success', ''])

    // The later unseen marks win over the earlier watches
    await expect(item('Newest VOD')).not.toHaveClass(/watched/)
    await expect(item('Older VOD')).not.toHaveClass(/watched/)
    await page.locator('[data-subscription-feed-tab="all"]').click()
    const section = panel.locator('section', { has: page.getByRole('heading', { name: 'RSS' }) })
    await expect(section.locator('.ft-list-item .h3Title'))
      .toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD', 'Older VOD'])
  })

  test('brings back new items that another device watched', async ({ page }) => {
    await loadNewItems(page)
    const panel = page.locator('#subscriptionsPanel')
    const menu = page.locator('.contextMenu')
    const item = panel.locator('.ft-list-item', { hasText: 'Brand new VOD' })

    const remote = {
      history: await encryptSyncDocument([watchedRemotely('https://www.twitch.tv/videos/4', Date.now())], SYNC_KEY, SYNC_SALT, syncCollectionContext('history')),
      seenRssItems: await encryptSyncDocument([], SYNC_KEY, SYNC_SALT, syncCollectionContext('seenRssItems')),
    }
    await mockSyncServer(page, remote)
    expect(await syncWithSyncServer(page)).toEqual(['success', ''])

    // The New feed leaves it out, so it can't be marked as seen, only brought back
    await expect(item).toHaveClass(/watched/)
    await expect(item.locator('.newContentDot')).toHaveCount(0)
    await item.locator('.title').click({ button: 'right' })
    await expect(menu.getByRole('menuitem', { name: 'Mark As Seen' })).toHaveCount(0)
    await page.evaluate(() => {
      window.scheduledSyncs = []
      window.$store.subscribeAction(action => {
        if (action.type === 'scheduleSyncServer') window.scheduledSyncs.push(action.payload)
      })
    })
    await menu.getByRole('menuitem', { name: 'Mark As Unseen' }).click()
    await expect(item).not.toHaveClass(/watched/)
    await expect(item.locator('.newContentDot')).toHaveCount(1)
    // Other devices learn that it is no longer watched, and the fresh unseen
    // mark wins over older seen marks they haven't synced yet
    await expect.poll(() => page.evaluate(() => window.scheduledSyncs)).toContain('history')
    expect(await page.evaluate(key => [...window.$store.getters.getRssFeedSeenItems.byId.values()]
      .find(entry => entry.key === key), `${RSS_URL}\nvod-4`)).toEqual({ key: `${RSS_URL}\nvod-4`, unseenAt: expect.any(Number) })
  })

  test('opens items in a new tab or window from the context menu and marks them as seen', async ({ app, page }) => {
    await loadNewItems(page)
    // The new tab's external media page keeps a Subscriptions page mounted below its player
    const panel = page.locator(`${activeTab} #subscriptionsPanel`)
    const menu = page.locator('.contextMenu')
    const item = title => panel.locator('.ft-list-item', { hasText: title })
    const tabState = () => page.evaluate(() => window.ftElectron.tabs.getState())
    const { tabs: initialTabs, activeTabId } = await tabState()

    await item('Brand new VOD').locator('.title').click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Open in a New Tab', exact: true }).click()
    await expect.poll(async () => (await tabState()).tabs.length).toBe(initialTabs.length + 1)
    // Like in browsers, the new tab opens behind the current one
    const { tabs, activeTabId: newActiveTabId } = await tabState()
    expect(newActiveTabId).toBe(activeTabId)
    expect(tabs.find(tab => !initialTabs.some(initial => initial.id === tab.id)).route.query)
      .toEqual({ url: 'https://www.twitch.tv/videos/4' })
    await expect(page).toHaveURL(/#\/subscriptions$/)
    await expect.poll(() => cachedNewTitles(page)).toEqual(['Second new VOD'])

    await item('Second new VOD').locator('.title').click({ button: 'right' })
    const [newWindow] = await Promise.all([
      app.electronApp.waitForEvent('window'),
      menu.getByRole('menuitem', { name: 'Open in a New Window', exact: true }).click()
    ])
    await waitForAppReady(newWindow)
    await expect(newWindow).toHaveURL(/#\/external-media\?url=https:\/\/www\.twitch\.tv\/videos\/5$/)
    await expect.poll(() => cachedNewTitles(page)).toEqual([])
  })

  test('brings back unseen items that another device watched earlier while they were out of their feed', async ({ page }) => {
    await loadNewItems(page)
    const panel = page.locator('#subscriptionsPanel')
    const titles = panel.locator('.ft-list-item .h3Title')
    const item = panel.locator('.ft-list-item', { hasText: 'Older VOD' })
    await item.locator('.title').click({ button: 'right' })
    await page.locator('.contextMenu').getByRole('menuitem', { name: 'Mark As Watched' }).click()
    await expect(item).toHaveClass(/watched/)
    const watchedAt = (await externalHistoryEntry(page, 'https://www.twitch.tv/videos/1')).timeWatched

    // The item leaves its feed before a later unseen mark from another device syncs
    const withoutItem = updatedRssFeed.replace(/<item>\s*<title>Older VOD<\/title>[\s\S]*?<\/item>/, '')
    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: withoutItem }))
    const refresh = page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ })
    await refresh.click()
    await expect(titles).toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD'])
    await mockSyncServer(page, {
      history: await encryptSyncDocument([], SYNC_KEY, SYNC_SALT, syncCollectionContext('history')),
      seenRssItems: await encryptSyncDocument([{ key: `${RSS_URL}\nvod-1`, unseenAt: watchedAt + 1000 }], SYNC_KEY, SYNC_SALT, syncCollectionContext('seenRssItems'))
    })
    expect(await syncWithSyncServer(page)).toEqual(['success', ''])

    // When it comes back, the later unseen mark wins over the earlier watch
    await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: updatedRssFeed }))
    await refresh.click()
    await expect(titles).toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD', 'Older VOD'])
    await expect(item).not.toHaveClass(/watched/)
    await expect(item.locator('.newContentDot')).toBeVisible()
  })

  test('syncs the seen items with history', async ({ page }) => {
    const remote = {
      history: await encryptSyncDocument([], SYNC_KEY, SYNC_SALT, syncCollectionContext('history')),
      seenRssItems: await encryptSyncDocument([
        { key: `${RSS_URL}\nvod-4`, seenAt: now },
        // Seen on another device before it loads here
        { key: `${RSS_URL}\nvod-6`, seenAt: now }
      ], SYNC_KEY, SYNC_SALT, syncCollectionContext('seenRssItems'))
    }
    await loadNewItems(page)
    await mockSyncServer(page, remote)

    const panel = page.locator('#subscriptionsPanel')
    const newItems = panel.locator('.ft-list-item').filter({ has: page.locator('.newContentDot') })
    await expect(newItems.locator('.h3Title')).toHaveText(['Brand new VOD', 'Second new VOD'])

    expect(await syncWithSyncServer(page)).toEqual(['success', ''])
    await expect(newItems.locator('.h3Title')).toHaveText(['Second new VOD'])

    // An item that another device saw before it loaded here doesn't become new
    await page.route(RSS_URL, route => route.fulfill({
      contentType: 'application/rss+xml',
      body: updatedRssFeed.replace('<item>', `<item>
      <title>Seen elsewhere VOD</title>
      <link>https://www.twitch.tv/videos/6</link>
      <pubDate>${new Date(now - 30000).toUTCString()}</pubDate>
      <guid isPermaLink="false">vod-6</guid>
    </item>
    <item>`)
    }))
    await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
    await expect(panel.locator('.ft-list-item .h3Title', { hasText: 'Seen elsewhere VOD' })).toBeVisible()
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    await expect(newItems.locator('.h3Title')).toHaveText(['Second new VOD'])

    // Items seen here upload with the next sync
    await newItems.locator('.title').click({ button: 'right' })
    await page.locator('.contextMenu').getByRole('menuitem', { name: 'Mark As Seen' }).click()
    await expect(newItems).toHaveCount(0)
    await page.evaluate(() => window.$store.dispatch('syncWithSyncServer'))
    expect((await decryptSyncDocument(remote.seenRssItems, SYNC_KEY, syncCollectionContext('seenRssItems'))).map(entry => entry.key)).toEqual([
      `${RSS_URL}\nvod-4`,
      `${RSS_URL}\nvod-5`,
      `${RSS_URL}\nvod-6`
    ])
  })

  test.describe('in several feeds', () => {
    const ATOM_FEED = { url: ATOM_URL, title: 'PeerTube channel', avatar: PEERTUBE_AVATAR }
    test.use({
      seed: {
        settings: {
          fetchSubscriptionsAutomatically: false,
          enableRssFeeds: true,
          followedRssFeeds: [RSS_FEED, ATOM_FEED],
          showNewSubscriptionFeedIndicators: true
        }
      }
    })

    test('filters the items by feed and marks only the shown ones as seen', async ({ page }) => {
      await mockFeeds(page)
      await goTo(page, 'subscriptions')
      await page.locator('[data-rss-feeds-tab]').click()
      const panel = page.locator('#subscriptionsPanel')
      const titles = panel.locator('.ft-list-item .h3Title')
      await expect(titles).toHaveText(['Newest VOD', 'Atom video', 'Older VOD'])

      await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: updatedRssFeed }))
      await page.route(ATOM_URL, route => route.fulfill({
        contentType: 'application/atom+xml',
        body: atomFeed.replace('<entry>', `<entry>
    <id>urn:peertube:3</id>
    <title>New Atom video</title>
    <link rel="alternate" href="/w/def"/>
    <published>${new Date(now - 30000).toISOString()}</published>
  </entry>
  <entry>`)
      }))
      await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
      const newItems = panel.locator('.ft-list-item').filter({ has: page.locator('.newContentDot') })
      await expect(newItems.locator('.h3Title')).toHaveText(['New Atom video', 'Brand new VOD', 'Second new VOD'])

      const filter = page.getByRole('combobox', { name: 'Feed' })
      await filter.click()
      await expect(page.getByRole('option')).toHaveText(['All feeds', 'PeerTube channel', "Streamer's Twitch videos"])
      await page.getByRole('option', { name: 'PeerTube channel' }).click()
      await expect(titles).toHaveText(['New Atom video', 'Atom video'])
      await page.getByRole('button', { name: 'Mark all as seen' }).click()
      await expect(newItems).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Mark all as seen' })).toHaveCount(0)
      await expect.poll(() => cachedNewTitles(page)).toEqual(['Brand new VOD', 'Second new VOD'])

      // The filter stays after a restart
      await page.reload()
      await goTo(page, 'subscriptions')
      await page.locator('[data-rss-feeds-tab]').click()
      await expect(titles).toHaveText(['New Atom video', 'Atom video'])

      // The tab's context menu marks the new items of every feed
      const rssTab = page.locator('[data-rss-feeds-tab]')
      await expect(rssTab).toHaveAttribute('data-has-new-content', 'true')
      await rssTab.click({ button: 'right' })
      await page.getByRole('menu', { name: 'Context menu' }).getByRole('menuitem', { name: 'Mark all as seen' }).click()
      await expect(rssTab).toHaveAttribute('data-has-new-content', 'false')
      await expect.poll(() => cachedNewTitles(page)).toEqual([])
      await filter.click()
      await page.getByRole('option', { name: 'All feeds' }).click()
      await expect(titles).toHaveText(['New Atom video', 'Brand new VOD', 'Second new VOD', 'Newest VOD', 'Atom video', 'Older VOD'])
      await expect(newItems).toHaveCount(0)

      // Like a channel's name, an item's feed name opens only the items of its feed,
      // also once the filter changed while its address stayed open
      const atomFeedName = panel.locator('.ft-list-item')
        .filter({ has: page.locator('.h3Title', { hasText: /^Atom video$/ }) })
        .locator('.channelName')
      for (let index = 0; index < 2; index++) {
        await atomFeedName.click()
        await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.query.rssFeed)).toBe(ATOM_URL)
        await expect(titles).toHaveText(['New Atom video', 'Atom video'])
        await expect(filter).toContainText('PeerTube channel')
        await filter.click()
        await page.getByRole('option', { name: 'All feeds' }).click()
        await expect(titles).toHaveCount(6)
      }

      // Unfollowing the filtered feed shows the items of every feed again
      await filter.click()
      await page.getByRole('option', { name: 'PeerTube channel' }).click()
      await expect(titles).toHaveText(['New Atom video', 'Atom video'])
      await page.evaluate(feed => window.$store.dispatch('updateFollowedRssFeeds', [feed]), RSS_FEED)
      await expect(filter).toHaveCount(0)
      await expect(titles).toHaveText(['Brand new VOD', 'Second new VOD', 'Newest VOD', 'Older VOD'])
    })
  })

  test.describe('with notifications for the feed', () => {
    test.use({
      seed: {
        settings: {
          fetchSubscriptionsAutomatically: false,
          enableRssFeeds: true,
          followedRssFeeds: [{ ...RSS_FEED, notifications: true }],
          showNewSubscriptionFeedIndicators: true,
          notificationMode: 'both'
        }
      }
    })

    test('announces the items that later refreshes find once, and seeing them reads the news', async ({ page }) => {
      // By title, as both arrive at almost the same time
      const history = () => page.evaluate(async () => (await window.ftElectron.notificationHistory.list())
        .map(({ kind, title, body, query, read }) => ({ kind, title, body, url: query?.url, read }))
        .sort((a, b) => a.body.localeCompare(b.body)))
      const entry = (body, url) => ({ kind: 'feed-item', title: "Streamer's Twitch videos", body, url, read: false })
      // The first load announces nothing, the refresh the two items it found
      await loadNewItems(page)
      await expect.poll(history).toEqual([
        entry('Brand new VOD', 'https://www.twitch.tv/videos/4'),
        entry('Second new VOD', 'https://www.twitch.tv/videos/5')
      ])

      // Another refresh doesn't announce them again
      await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
      await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
      expect(await history()).toHaveLength(2)

      // Marking an item as seen reads its news
      const panel = page.locator('#subscriptionsPanel')
      await panel.locator('.ft-list-item', { hasText: 'Second new VOD' }).locator('.title').click({ button: 'right' })
      await page.locator('.contextMenu').getByRole('menuitem', { name: 'Mark As Seen' }).click()
      await expect.poll(async () => (await history()).filter(({ read }) => !read).map(({ body }) => body)).toEqual(['Brand new VOD'])

      // and the news opens the item in a new tab
      await page.getByRole('button', { name: 'Notifications (1 unread)', exact: true }).click()
      await page.locator('.notificationCenterDropdown').getByRole('link', { name: /Brand new VOD/ }).click()
      await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.query.url)).toBe('https://www.twitch.tv/videos/4')
      await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.path)).toBe('/external-media')
      await expect.poll(async () => (await history()).every(({ read }) => read)).toBe(true)

      // Opening it also sees the item in its feed, like opening a video does
      await page.evaluate(() => window.$router.push('/subscriptions'))
      const openedItem = panel.locator('.ft-list-item', { hasText: 'Brand new VOD' })
      await expect(openedItem.first()).toBeAttached()
      await expect(openedItem.locator('.newContentDot')).toHaveCount(0)
    })

    test('the news of an item offers the commands of the item', async ({ page }) => {
      await loadNewItems(page)
      const url = 'https://www.twitch.tv/videos/4'
      await page.getByRole('button', { name: 'Notifications (2 unread)', exact: true }).click()
      const news = page.locator('.notificationCenterDropdown').getByRole('link', { name: /Brand new VOD/ })
      const menu = page.locator('.contextMenu')

      // Playlists save the item with the details of its feed
      await news.click({ button: 'right' })
      await menu.getByRole('menuitem', { name: 'Add to playlist', exact: true }).click()
      const prompt = page.getByRole('dialog').filter({ has: page.locator('.playlistPromptHeading') })
      await expect(prompt.locator('.videoSummaryTitle')).toHaveText('Brand new VOD')
      await expect(prompt.locator('.videoSummaryAuthor')).toHaveText("Streamer's Twitch videos")
      await page.keyboard.press('Escape')
      await expect(prompt).toHaveCount(0)

      // Marking it as watched saves it in the history and sees it, like on its card
      await page.getByRole('button', { name: 'Notifications (2 unread)', exact: true }).click()
      await news.click({ button: 'right' })
      await menu.getByRole('menuitem', { name: 'Mark As Watched', exact: true }).click()
      await expect.poll(() => page.evaluate(url => window.$store.getters.getHistoryCacheById[url], url)).toMatchObject({
        videoId: url,
        title: 'Brand new VOD',
        isWatched: true
      })
      const card = page.locator('#subscriptionsPanel .ft-list-item', { hasText: 'Brand new VOD' })
      await expect(card.locator('.newContentDot')).toHaveCount(0)
      await expect(card).toHaveClass(/watched/)

      // The list stays open after the command
      await news.click({ button: 'right' })
      await expect(menu.getByRole('menuitem', { name: 'Unmark As Watched', exact: true })).toBeVisible()
      await expect(menu.getByRole('menuitem', { name: 'Remove From History', exact: true })).toBeVisible()
    })

    test('items seen on another device read their news', async ({ page }) => {
      const unread = () => page.evaluate(async () => (await window.ftElectron.notificationHistory.list())
        .filter(({ read }) => !read).map(({ body }) => body).sort())
      await loadNewItems(page)
      await expect.poll(unread).toEqual(['Brand new VOD', 'Second new VOD'])

      // As a sync merges the marks of a device without the notification
      const merge = key => page.evaluate(key => window.$store.dispatch('mergeRssFeedSeenItems', [{ key, seenAt: Date.now() }]), key)
      await merge(`${RSS_URL}\nvod-5`)
      await expect(page.locator('#subscriptionsPanel .ft-list-item', { hasText: 'Second new VOD' }).locator('.newContentDot')).toHaveCount(0)
      await expect.poll(unread).toEqual(['Brand new VOD'])

      // also once the item left its feed
      await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: rssFeed }))
      await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh RSS/ }).click()
      await expect(page.locator('#subscriptionsPanel .ft-list-item .h3Title')).toHaveText(['Newest VOD', 'Older VOD'])
      await merge(`${RSS_URL}\nvod-4`)
      await expect.poll(unread).toEqual([])
    })
  })
})

for (const fetchOnStartup of [false, true]) {
  test.describe(`after a restart with fetching on startup ${fetchOnStartup ? 'enabled' : 'disabled'}`, () => {
    test.use({
      seed: {
        settings: {
          fetchSubscriptionsAutomatically: fetchOnStartup,
          enableRssFeeds: true,
          followedRssFeeds: [RSS_FEED]
        }
      }
    })

    test(`${fetchOnStartup ? 'refreshes' : 'shows the cached items of'} the feeds`, async ({ page }) => {
      await mockFeeds(page)
      await goTo(page, 'subscriptions')
      await page.locator('[data-rss-feeds-tab]').click()
      const titles = page.locator('#subscriptionsPanel .ft-list-item .h3Title')
      await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])

      // Held, so that a refresh stays visible
      let requested = false
      await page.route(RSS_URL, () => { requested = true })
      await page.reload()
      await goTo(page, 'subscriptions')
      await page.locator('[data-rss-feeds-tab]').click()
      await expect(titles).toHaveText(['Newest VOD', 'Older VOD'])
      const loader = page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')
      if (fetchOnStartup) {
        await expect(loader).toBeVisible()
        await expect.poll(() => requested).toBe(true)
      } else {
        await expect(loader).toHaveCount(0)
        expect(requested).toBe(false)
      }
    })
  })
}

test.describe('when RSS feeds are the only enabled feeds', () => {
  test.use({
    seed: {
      settings: {
        fetchSubscriptionsAutomatically: false,
        enableRssFeeds: true,
        followedRssFeeds: [RSS_FEED],
        hideSubscriptionsVideos: true,
        hideSubscriptionsShorts: true,
        hideSubscriptionsLive: true,
        hideSubscriptionsCommunity: true
      }
    }
  })

  test('lists the new RSS items in the New feed', async ({ page }) => {
    await mockFeeds(page)
    let requests = 0
    page.on('request', (request) => {
      if (request.url() === RSS_URL) requests++
    })
    await goTo(page, 'subscriptions')
    const tabs = page.locator('[data-subscription-feed-tab]')
    await expect(tabs).toHaveCount(1)
    await expect(tabs).toHaveAttribute('data-subscription-feed-tab', 'all')
    await expect(page.locator('[data-rss-feeds-tab]')).toBeVisible()

    await tabs.click()
    const panel = page.locator('#subscriptionsPanel')
    await expect(panel.getByText('There is no new content.')).toBeVisible()
    await expect(panel.getByText('No subscriptions yet')).toHaveCount(0)
    const header = page.locator('.subscriptionsHeader')
    await expect(header.getByRole('button', { name: 'Manage RSS feeds' })).toBeVisible()
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    expect(requests).toBe(1)

    // Its refresh and the refresh shortcut refresh the RSS feeds
    await page.route(RSS_URL, route => route.fulfill({
      contentType: 'application/rss+xml',
      body: rssFeed.replace('<item>', `<item>
      <title>Brand new VOD</title>
      <link>https://www.twitch.tv/videos/4</link>
      <pubDate>${new Date(now - 60000).toUTCString()}</pubDate>
      <guid isPermaLink="false">vod-4</guid>
    </item>
    <item>`)
    }))
    await header.getByRole('button', { name: /^Refresh / }).click()
    await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Brand new VOD'])
    await expect(page.locator('[data-rss-feeds-tab] .tabLoadingIndicator')).toHaveCount(0)
    expect(requests).toBe(2)
    await page.keyboard.press('r')
    await expect.poll(() => requests).toBe(3)

    await page.getByRole('button', { name: 'Mark all as seen' }).click()
    await expect(panel.getByText('There is no new content.')).toBeVisible()
  })
})

test.describe('in the feed manager', () => {
  const FEEDS = [
    { url: 'https://rss.example.test/beta.xml', title: 'Beta podcast' },
    { url: 'https://rss.example.test/alpha.xml', title: 'Alpha news' },
    { url: 'https://rss.example.test/gamma.xml', title: 'Gamma videos' },
  ]
  test.use({
    seed: { settings: { fetchSubscriptionsAutomatically: false, enableRssFeeds: true, followedRssFeeds: FEEDS } }
  })

  /** @param {import('@playwright/test').Page} page */
  function savedTitles(page) {
    return page.evaluate(() => window.$store.getters.getFollowedRssFeeds.map(feed => feed.title))
  }

  test('renames and reorders feeds, and finds them by searching and sorting', async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    const manager = await openFeedManager(page)
    const rows = manager.locator('.feedRow')
    await expect(manager.locator('.feedCount')).toHaveText('3 feeds')
    await expect(rows).toHaveText([/Beta podcast/, /Alpha news/, /Gamma videos/])

    // Escape and an empty name keep the old name, without closing the settings
    const name = manager.getByRole('textbox', { name: 'Feed name' })
    await manager.getByRole('button', { name: 'Rename Beta podcast' }).click()
    await expect(name).toBeFocused()
    await name.fill('Discarded')
    await name.press('Escape')
    await expect(manager.getByRole('button', { name: 'Rename Beta podcast' })).toBeFocused()
    await manager.getByRole('button', { name: 'Rename Beta podcast' }).click()
    await name.fill('  ')
    await name.press('Enter')
    await expect(manager.getByRole('button', { name: 'Rename Beta podcast' })).toBeFocused()
    await manager.getByRole('button', { name: 'Rename Beta podcast' }).click()
    await name.fill('Zeta podcast')
    await name.press('Enter')
    await expect(manager.getByRole('button', { name: 'Rename Zeta podcast' })).toBeFocused()
    await expect.poll(() => savedTitles(page)).toEqual(['Zeta podcast', 'Alpha news', 'Gamma videos'])

    // The grips move feeds in the custom order, with the keyboard and by dragging
    const grip = feed => manager.getByRole('button', { name: `${feed}: Drag or use the arrow keys to reorder` })
    await grip('Zeta podcast').focus()
    await grip('Zeta podcast').press('End')
    await expect(rows).toHaveText([/Alpha news/, /Gamma videos/, /Zeta podcast/])
    await expect(grip('Zeta podcast')).toBeFocused()
    await expect(manager.getByRole('status').filter({ hasText: 'moved' })).toHaveText('Zeta podcast moved to position 3 of 3.')
    await grip('Zeta podcast').press('ArrowUp')
    await expect(rows).toHaveText([/Alpha news/, /Zeta podcast/, /Gamma videos/])

    const from = await grip('Gamma videos').boundingBox()
    const to = await rows.first().boundingBox()
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 8 })
    await page.mouse.up()
    await expect(rows).toHaveText([/Gamma videos/, /Alpha news/, /Zeta podcast/])
    await expect.poll(() => savedTitles(page)).toEqual(['Gamma videos', 'Alpha news', 'Zeta podcast'])

    // Other orders and searches show only part of the custom order, so they can't reorder it
    await manager.getByRole('combobox', { name: 'Sort By' }).click()
    await page.getByRole('option', { name: 'Z-A' }).click()
    await expect(rows).toHaveText([/Zeta podcast/, /Gamma videos/, /Alpha news/])
    await expect(manager.locator('.feedGrip')).toHaveCount(0)
    expect(await page.evaluate(() => window.$store.getters.getRssFeedsSortBy)).toBe('name_descending')
    await expect.poll(() => savedTitles(page)).toEqual(['Gamma videos', 'Alpha news', 'Zeta podcast'])

    const search = manager.getByRole('searchbox', { name: 'Search feeds' })
    await manager.getByRole('combobox', { name: 'Sort By' }).click()
    await page.getByRole('option', { name: 'Custom' }).click()
    await search.fill('ZETA')
    await expect(rows).toHaveText([/Zeta podcast/])
    await expect(manager.locator('.feedGrip')).toHaveCount(0)
    // Addresses match too
    await search.fill('alpha.xml')
    await expect(rows).toHaveText([/Alpha news/])
    await search.fill('nothing')
    await expect(rows).toHaveCount(0)
    await expect(manager.getByText('No feeds match your search.')).toBeVisible()
    await search.fill('')
    await expect(rows).toHaveText([/Gamma videos/, /Alpha news/, /Zeta podcast/])
  })

  test('syncs added and renamed feeds with the subscriptions, also without the settings', async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    const encrypt = (collection, document) => encryptSyncDocument(document, SYNC_KEY, SYNC_SALT, syncCollectionContext(collection))
    const remote = {
      subscriptions: await encrypt('subscriptions', []),
      history: await encrypt('history', []),
      seenRssItems: await encrypt('seenRssItems', []),
      settings: await encrypt('settings', []),
    }
    await mockSyncServer(page, remote)
    const sync = () => syncWithSyncServer(page, { SyncServerSyncSubscriptions: true })
    const remoteFeeds = async () => (await decryptSyncDocument(remote.settings, SYNC_KEY, syncCollectionContext('settings')))
      .find(entry => entry.key === 'followedRssFeeds')
    expect(await sync()).toEqual(['success', ''])
    expect((await remoteFeeds()).value).toEqual(FEEDS)

    // Another device renames a feed and adds one
    const synced = await remoteFeeds()
    const added = { url: 'https://rss.example.test/delta.xml', title: 'Delta radio' }
    remote.settings = await encrypt('settings', [{
      ...synced,
      value: [FEEDS[0], { ...FEEDS[1], title: 'Renamed news' }, FEEDS[2], added],
      updatedAt: synced.updatedAt + 1000,
    }])
    expect(await sync()).toEqual(['success', ''])
    const manager = await openFeedManager(page)
    await expect(manager.locator('.feedRow')).toHaveText([/Beta podcast/, /Renamed news/, /Gamma videos/, /Delta radio/])

    // A rename here schedules a sync, which shares it
    await page.evaluate(() => {
      window.scheduledSyncs = []
      window.$store.subscribeAction(action => {
        if (action.type === 'scheduleSyncServer') window.scheduledSyncs.push(action.payload)
      })
    })
    await manager.getByRole('button', { name: 'Rename Beta podcast' }).click()
    const name = manager.getByRole('textbox', { name: 'Feed name' })
    await name.fill('Zeta podcast')
    await name.press('Enter')
    await expect.poll(() => page.evaluate(() => window.scheduledSyncs)).toEqual(['subscriptionSettings'])
    expect(await sync()).toEqual(['success', ''])
    expect((await remoteFeeds()).value.map(feed => feed.title)).toEqual(['Zeta podcast', 'Renamed news', 'Gamma videos', 'Delta radio'])
  })

  test('removes the selected feeds and brings them back to their places', async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    const manager = await openFeedManager(page)
    const rows = manager.locator('.feedRow')
    const remove = manager.locator('.selectionBar').getByRole('button', { name: 'Remove' })
    await expect(remove).toBeDisabled()

    await rows.nth(0).locator('.feedCheckbox label').click()
    await rows.nth(2).locator('.feedCheckbox label').click()
    await expect(manager.locator('.feedCount')).toHaveText('2 selected')
    // Only the feeds a search shows stay selected
    await manager.getByRole('searchbox', { name: 'Search feeds' }).fill('gamma')
    await expect(manager.locator('.feedCount')).toHaveText('1 selected')
    await manager.getByRole('searchbox', { name: 'Search feeds' }).fill('')
    await expect(manager.locator('.feedCount')).toHaveText('2 selected')

    await remove.click()
    await expect(rows).toHaveText([/Alpha news/])
    await expect(manager.locator('.feedCount')).toHaveText('1 feed')
    await expect(manager.getByRole('checkbox', { name: 'Select all' })).toBeFocused()
    await expect.poll(() => savedTitles(page)).toEqual(['Alpha news'])

    await page.locator('.toast-holder').getByText('2 feeds removed.').waitFor()
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(rows).toHaveText([/Beta podcast/, /Alpha news/, /Gamma videos/])
    await expect.poll(() => savedTitles(page)).toEqual(['Beta podcast', 'Alpha news', 'Gamma videos'])

    // Select all selects every shown feed, and removing a single feed moves the focus to the next one
    await manager.locator('.selectAll label').click()
    await expect(manager.locator('.feedCount')).toHaveText('3 selected')
    await manager.locator('.selectAll label').click()
    await expect(manager.locator('.feedCount')).toHaveText('3 feeds')
    await manager.getByRole('button', { name: 'Remove Alpha news' }).click()
    await expect(rows).toHaveText([/Beta podcast/, /Gamma videos/])
    await expect(manager.getByRole('button', { name: 'Remove Gamma videos' })).toBeFocused()
  })

  test('asks before removing feeds when unsubscribing needs confirmation', async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await page.evaluate(() => window.$store.dispatch('updateUnsubscriptionPopupStatus', true))
    const manager = await openFeedManager(page)
    const rows = manager.locator('.feedRow')
    const prompt = page.getByRole('dialog', { name: 'Unsubscribe' })

    // Canceling keeps the feed and the focus on its button
    await manager.getByRole('button', { name: 'Remove Alpha news' }).click()
    await expect(prompt).toContainText('Alpha news')
    await prompt.getByRole('button', { name: 'No' }).click()
    await expect(prompt).toBeHidden()
    await expect(rows).toHaveText([/Beta podcast/, /Alpha news/, /Gamma videos/])
    await expect(manager.getByRole('button', { name: 'Remove Alpha news' })).toBeFocused()

    await manager.getByRole('button', { name: 'Remove Alpha news' }).click()
    await prompt.getByRole('button', { name: 'Yes' }).click()
    await expect(rows).toHaveText([/Beta podcast/, /Gamma videos/])
    await expect(manager.getByRole('button', { name: 'Remove Gamma videos' })).toBeFocused()
    await expect.poll(() => savedTitles(page)).toEqual(['Beta podcast', 'Gamma videos'])

    await manager.locator('.selectAll label').click()
    await manager.locator('.selectionBar').getByRole('button', { name: 'Remove' }).click()
    await expect(prompt).toContainText('2 feeds')
    await prompt.getByRole('button', { name: 'Yes' }).click()
    await expect(rows).toHaveCount(0)
    await expect.poll(() => savedTitles(page)).toEqual([])
  })
})

test.describe('with a long list in the feed manager', () => {
  const feeds = Array.from({ length: 60 }, (_, index) => ({
    url: `https://rss.example.test/feed-${index}.xml`,
    title: `Feed ${String(index).padStart(2, '0')}`
  }))
  test.use({
    seed: { settings: { fetchSubscriptionsAutomatically: false, enableRssFeeds: true, followedRssFeeds: feeds } }
  })

  test('renders distant feeds once they scroll near, and keeps a feed moved to the end focused', async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    const manager = await openFeedManager(page)
    const items = manager.locator('.feedItem')
    await expect(items).toHaveCount(60)
    await expect(manager.locator('.feedCount')).toHaveText('60 feeds')
    await expect(items.last().locator('.feedRow')).toHaveCount(0)

    const grip = manager.getByRole('button', { name: 'Feed 00: Drag or use the arrow keys to reorder' })
    await grip.focus()
    await grip.press('End')
    await expect(items.last()).toContainText('Feed 00')
    await expect(grip).toBeFocused()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFollowedRssFeeds.at(-1).title)).toBe('Feed 00')

    await manager.locator('.rssFeedsScroller').evaluate(element => { element.scrollTop = 0 })
    await expect(items.nth(58).locator('.feedRow')).toHaveCount(0)
    await manager.locator('.rssFeedsScroller').evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect(items.nth(58)).toContainText('Feed 59')
  })
})

test.describe('with many followed feeds', () => {
  const feeds = Array.from({ length: 30 }, (_, index) => ({
    url: `https://rss.example.test/feed-${index}.xml`,
    title: `Feed ${String(index).padStart(2, '0')}`
  }))
  test.use({
    seed: { settings: { fetchSubscriptionsAutomatically: false, enableRssFeeds: true, followedRssFeeds: feeds } }
  })

  test('keeps the feed list at its end after removing feeds', { tag: '@scale' }, async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    const manager = await openFeedManager(page)
    const scroller = manager.locator('.rssFeedsScroller')
    const scrollbar = scroller.locator(':scope > .os-scrollbar-vertical')
    await expect(manager.locator('.feedItem')).toHaveCount(30)
    await expect(scrollbar).not.toHaveClass(/os-scrollbar-unusable/)

    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)

    for (const index of [29, 28, 27, 26, 25]) {
      await manager.getByRole('button', { name: `Remove Feed ${index}` }).click()
    }
    await expect(manager.locator('.feedItem')).toHaveCount(25)
    await expectScrollAtRenderedEnd(scroller)

    // Searching and removing the found feeds
    const search = manager.getByRole('searchbox', { name: 'Search feeds' })
    // Feed 01, 10 to 19, and 21
    await search.fill('Feed 1')
    await expect(manager.locator('.feedItem')).toHaveCount(12)
    await expectScrollAtRenderedEnd(scroller)
    await manager.locator('.selectAll label').click()
    await manager.locator('.selectionBar').getByRole('button', { name: 'Remove' }).click()
    await expect(manager.getByText('No feeds match your search.')).toBeVisible()
    await expectScrollAtRenderedEnd(scroller)
    await search.fill('')
    await expect(manager.locator('.feedItem')).toHaveCount(13)
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })

    await page.evaluate(() => window.$store.dispatch('updateFollowedRssFeeds', []))
    await expect(manager.getByText("You don't follow any RSS feeds yet.")).toBeVisible()
    await expectScrollAtRenderedEnd(scroller)
    await expect(scrollbar).toHaveClass(/os-scrollbar-unusable/)
  })
})

test.describe('without followed feeds', () => {
  test.use({ seed: { settings: { fetchSubscriptionsAutomatically: false, enableRssFeeds: true } } })

  test('resolves relative links against the redirected feed address', async ({ page }) => {
    // Playwright doesn't intercept redirected requests, so a local server answers both
    const server = createServer((request, response) => {
      if (request.url === '/short') {
        response.writeHead(302, { location: '/channel/feed.xml' }).end()
      } else {
        response.writeHead(200, { 'content-type': 'application/rss+xml' }).end(`<?xml version="1.0"?>
          <rss version="2.0"><channel><title>Redirected feed</title>
          <item><title>Relative episode</title><link>episode/1</link><pubDate>${new Date(now).toUTCString()}</pubDate></item>
          </channel></rss>`)
      }
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    try {
      await page.route(/^https?:\/\//, abortUnmockedRequest)
      await page.route(`${origin}/**`, route => route.continue())
      const manager = await openFeedManager(page)
      const input = manager.getByRole('textbox', { name: 'Add Feed' })
      await input.fill(`${origin}/short`)
      await input.press('Enter')
      await expect(manager.locator('.feedRow')).toContainText('Redirected feed')
      await page.locator('.settingsCloseButton').click()

      await goTo(page, 'subscriptions')
      await page.locator('[data-rss-feeds-tab]').click()
      await page.locator('#subscriptionsPanel .h3Title', { hasText: 'Relative episode' }).click()
      await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.query.url))
        .toBe(`${origin}/channel/episode/1`)
    } finally {
      server.close()
    }
  })

  test('reports a feed that could not be saved', async ({ page }) => {
    await mockFeeds(page)
    const manager = await openFeedManager(page)
    await page.evaluate(() => {
      const store = window.$store
      const dispatch = store.dispatch
      store.dispatch = (type, payload) => type === 'updateFollowedRssFeeds'
        ? Promise.resolve(false)
        : dispatch.call(store, type, payload)
    })
    const input = manager.getByRole('textbox', { name: 'Add Feed' })
    await input.fill(ATOM_URL)
    await input.press('Enter')
    await expect(page.getByText('The feed could not be loaded.', { exact: false })).toBeVisible()
    await expect(input).toHaveValue(ATOM_URL)
    await expect(manager.locator('.feedRow')).toHaveCount(0)
  })

  test('keeps an RSSHub feed that could not be loaded in the focused feed URL box', async ({ page }) => {
    const feedUrl = 'https://rss.example.test/peertube/channel/missing'
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await page.route('https://raw.githubusercontent.com/RSSNext/rsshub-docs/**', route => route.fulfill({ body: '' }))
    await page.route('https://rss.example.test/**', route => route.request().url() === feedUrl
      ? route.fulfill({ status: 500, body: 'Server error' })
      : route.fulfill({ json: RSSHUB_NAMESPACES }))

    const manager = await openFeedManager(page)
    await manager.getByRole('button', { name: 'Browse RSSHub' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add a feed from RSSHub' })
    const instance = dialog.getByRole('combobox', { name: 'RSSHub instance' })
    await instance.fill('rss.example.test')
    await instance.press('Enter')
    await dialog.getByRole('combobox', { name: 'Service' }).fill('PeerTube')
    await dialog.locator('.serviceInput .list li').first().click()
    await dialog.getByRole('textbox', { name: 'id' }).fill('missing')
    await dialog.getByRole('button', { name: 'Add Feed' }).click()

    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('The feed could not be loaded.', { exact: false })).toBeVisible()
    const input = manager.getByRole('textbox', { name: 'Add Feed' })
    await expect(input).toHaveValue(feedUrl)
    // Focus can't return to the Browse button, which was disabled when the dialog closed
    await expect(input).toBeFocused()
    await expect(manager.locator('.feedRow')).toHaveCount(0)
  })

  test('keeps the newer RSSHub instance when a closed dialog finishes loading', async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await page.route('https://raw.githubusercontent.com/RSSNext/rsshub-docs/**', route => route.fulfill({ body: '' }))
    let release
    const held = new Promise(resolve => { release = resolve })
    let slowDelivered = false
    await page.route('https://slow.example.test/api/namespace', async route => {
      await held
      await route.fulfill({ json: RSSHUB_NAMESPACES })
      slowDelivered = true
    })
    await page.route('https://rss.example.test/api/namespace', route => route.fulfill({ json: RSSHUB_NAMESPACES }))
    const savedInstance = () => page.evaluate(() => window.$store.getters.getRssHubInstance)

    const manager = await openFeedManager(page)
    const browse = manager.getByRole('button', { name: 'Browse RSSHub' })
    const dialog = page.getByRole('dialog', { name: 'Add a feed from RSSHub' })
    const instance = dialog.getByRole('combobox', { name: 'RSSHub instance' })
    await browse.click()
    await instance.fill('slow.example.test')
    await instance.press('Enter')
    const service = dialog.getByRole('combobox', { name: 'Service' })
    await expect(service).toHaveAttribute('placeholder', 'Loading services…')
    // Clearing the instance stops waiting for its services
    await instance.fill('')
    await instance.press('Enter')
    await expect(service).toHaveAttribute('placeholder', 'Search services')
    await instance.fill('slow.example.test')
    await instance.press('Enter')
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toHaveCount(0)

    await browse.click()
    await instance.fill('rss.example.test')
    await instance.press('Enter')
    await expect(service).toBeEnabled()
    await expect.poll(savedInstance).toBe('https://rss.example.test')

    release()
    await expect.poll(() => slowDelivered).toBe(true)
    // Give the late response time to be read and parsed before checking that it changed nothing
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)))
    expect(await savedInstance()).toBe('https://rss.example.test')
  })

  test('keeps the RSSHub dialog scrolled within its content when it shrinks', { tag: '@scale' }, async ({ app, page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await page.route('https://raw.githubusercontent.com/RSSNext/rsshub-docs/**', route => route.fulfill({ body: '' }))
    const parameters = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map(name => [name, `Parameter ${name}`]))
    const namespaces = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`service${index}`, {
      name: `Service ${String(index).padStart(2, '0')}`,
      routes: { '/many/:a/:b?/:c?/:d?/:e?/:f?': { name: 'Many fields', parameters } }
    }]))
    await page.route('https://rss.example.test/api/namespace', route => route.fulfill({ json: namespaces }))
    await setWindowSize(app, page, { width: 900, height: 560 })

    const manager = await openFeedManager(page)
    await manager.getByRole('button', { name: 'Browse RSSHub' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add a feed from RSSHub' })
    const instance = dialog.getByRole('combobox', { name: 'RSSHub instance' })
    await instance.fill('rss.example.test')
    await instance.press('Enter')
    const service = dialog.getByRole('combobox', { name: 'Service' })
    await expect(service).toBeEnabled()

    // Filtering the scrolled suggestions
    await service.click()
    const list = dialog.locator('.serviceInput .list')
    const listScrollbar = list.locator(':scope > .os-scrollbar-vertical')
    await expect(list.locator('li')).toHaveCount(30)
    await expect(listScrollbar).not.toHaveClass(/os-scrollbar-unusable/)
    await list.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await service.fill('Service 29')
    await expect(list.locator('li')).toHaveCount(1)
    await expectScrollAtRenderedEnd(list)
    await expect(listScrollbar).toHaveClass(/os-scrollbar-unusable/)

    // Removing the route fields of the scrolled dialog
    await list.locator('li').click()
    const content = page.locator('.promptContentScroller')
    const contentScrollbar = content.locator(':scope > .os-scrollbar-vertical')
    await expect(dialog.getByRole('textbox', { name: 'f (optional)' })).toHaveCount(1)
    await expect(contentScrollbar).not.toHaveClass(/os-scrollbar-unusable/)
    await content.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => content.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    // Editing the service name without scrolling to the field starts a new search
    await service.evaluate(element => element.focus({ preventScroll: true }))
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('none')
    await expect(dialog.getByRole('textbox', { name: 'f (optional)' })).toHaveCount(0)
    await expectScrollAtRenderedEnd(content)
    await expect(contentScrollbar).toHaveClass(/os-scrollbar-unusable/)

    // Enlarging the window
    await service.fill('Service 29')
    await list.locator('li').click()
    await expect(contentScrollbar).not.toHaveClass(/os-scrollbar-unusable/)
    await content.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => content.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    const before = await content.evaluate(element => element.scrollTop)
    await setWindowSize(app, page, { width: 1000, height: 1100 })
    await expectScrollAtRenderedEnd(content)
    expect(await content.evaluate(element => element.scrollTop)).toBeLessThan(before)
    // Larger UI scales can still overflow, so the scrollbar follows the new range
    await expect.poll(() => content.evaluate(element => (element.scrollHeight - element.clientHeight < 1) ===
      element.querySelector(':scope > .os-scrollbar-vertical').classList.contains('os-scrollbar-unusable'))).toBe(true)
  })

  test('follows a podcast found in the Apple Podcasts directory', async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    const searches = []
    await page.route('https://itunes.apple.com/search?**', route => {
      const url = new URL(route.request().url())
      searches.push(url.searchParams.get('term'))
      return route.fulfill({
        json: url.searchParams.get('term') === 'nothing'
          ? { resultCount: 0, results: [] }
          : {
              resultCount: 2,
              results: [
                { collectionName: 'Example Show', artistName: 'Example Host', feedUrl: 'https://rss.example.test/show.xml', artworkUrl100: 'https://rss.example.test/show.jpg' },
                { collectionName: 'Other Show', artistName: 'Other Host', feedUrl: 'https://rss.example.test/other.xml' },
              ]
            }
      })
    })
    await page.route('https://rss.example.test/**', route => {
      const url = route.request().url()
      if (url.endsWith('.jpg')) return route.fulfill({ path: THUMBNAIL_PATH })
      const title = { 'https://rss.example.test/show.xml': 'Example Show', 'https://rss.example.test/other.xml': 'Other Show' }[url]
      if (title) {
        return route.fulfill({ contentType: 'application/rss+xml', body: `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title></channel></rss>` })
      }
      return route.fulfill({ contentType: 'application/rss+xml', body: rssFeed })
    })

    const manager = await openFeedManager(page)
    await manager.getByRole('button', { name: 'Search Podcasts' }).click()
    const dialog = page.getByRole('dialog', { name: 'Find a podcast' })
    const search = dialog.getByRole('textbox', { name: 'Search podcasts' })
    await expect(search).toBeFocused()
    await search.fill('nothing')
    await search.press('Enter')
    await expect(dialog.getByRole('status')).toBeVisible()

    await search.fill('example')
    await search.press('Enter')
    const results = dialog.getByRole('list', { name: 'Podcasts found' }).getByRole('listitem')
    await expect(results).toHaveCount(2)
    await expect(results.first()).toContainText('Example Host')
    await results.first().getByRole('button', { name: 'Follow Example Show' }).click()

    // The search stays open to follow more podcasts, and followed ones can't be followed again
    await expect(results.first().getByRole('button', { name: 'Following' })).toBeDisabled()
    await expect(search).toBeFocused()
    await results.last().getByRole('button', { name: 'Follow Other Show' }).click()
    await expect(results.last().getByRole('button', { name: 'Following' })).toBeDisabled()
    expect(await page.evaluate(() => window.$store.getters.getFollowedRssFeeds.map(feed => feed.url)))
      .toEqual(['https://rss.example.test/show.xml', 'https://rss.example.test/other.xml'])

    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(manager.locator('.feedRow')).toHaveText([/Example Show/, /Other Show/])
    expect(searches).toEqual(['nothing', 'example'])
  })

  test('plays podcast episodes and streams from their enclosure with the metadata of their feed', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const mediaUrl = 'https://cdn.example.test/episode-1.m4a'
    // Streams link their HLS playlist, which yt-dlp also knows nothing about
    const streamUrl = 'https://cdn.example.test/live/playlist.m3u8'
    // Like yt-dlp for a direct media file, which names it after the file and has no codec names for M4A files
    const executable = path.join(app.userDataDir, 'podcast-yt-dlp.sh')
    const response = JSON.stringify({
      title: 'episode-1',
      webpage_url: mediaUrl,
      formats: [{ format_id: 'mp4', url: mediaUrl, protocol: 'https', ext: 'm4a', vcodec: 'none' }]
    })
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      `printf '%s\\n' '${response}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(() => window.$store.dispatch('updateYtDlpSource', 'system'))

    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await page.route('https://rss.example.test/podcast.xml', route => route.fulfill({
      contentType: 'application/rss+xml',
      body: `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Podcast</title>
        <itunes:image href="https://rss.example.test/cover.jpg"/>
        <item><title>Episode 1</title><link>https://rss.example.test/episodes/1</link>
          <enclosure url="${mediaUrl}" type="audio/mp4" length="1"/>
          <itunes:duration>1:02:03</itunes:duration>
          <pubDate>${new Date(now).toUTCString()}</pubDate></item>
        <item><title>Live stream</title><link>${streamUrl}</link>
          <enclosure url="${streamUrl}" type="application/x-mpegURL" length="0"/>
          <media:content url="${streamUrl}" type="application/x-mpegURL" medium="video">
            <media:thumbnail url="https://rss.example.test/stream.jpg"/>
          </media:content>
          <pubDate>${new Date(now - 60_000).toUTCString()}</pubDate></item>
      </channel></rss>`
    }))
    await page.route(/^https:\/\/rss\.example\.test\/(?:cover|stream)\.jpg$/, route => route.fulfill({ path: THUMBNAIL_PATH }))
    await page.route(mediaUrl, async route => route.fulfill({
      contentType: 'audio/mp4',
      body: Buffer.from((await readFile(path.join(repoRoot, 'e2e', 'fixtures', 'media', 'post-live-audio.m4a.b64'), 'utf8')).replaceAll('\n', ''), 'base64')
    }))
    const manager = await openFeedManager(page)
    const input = manager.getByRole('textbox', { name: 'Add Feed' })
    await input.fill('https://rss.example.test/podcast.xml')
    await input.press('Enter')
    await expect(manager.locator('.feedRow')).toContainText('Podcast')
    await page.locator('.settingsCloseButton').click()

    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    // Episodes without their own image show the podcast's cover and their length
    const episode = page.locator('#subscriptionsPanel .ft-list-item', { hasText: 'Episode 1' })
    await expect(episode.locator('img.thumbnailImage')).toHaveAttribute('src', 'https://rss.example.test/cover.jpg')
    await expect(episode.locator('.videoDuration')).toHaveText('1:02:03')
    await episode.locator('.h3Title').click()
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.query.url)).toBe(mediaUrl)

    // The audio player shows the episode's title and cover instead of the file's name
    await waitForPlayback(page)
    const player = page.locator(`${activeTab} .videoPlayer`)
    await expect(player.locator('video')).toHaveClass(/audioOnly/)
    await expect(player.locator('.musicAudioSurface .musicAudioTitle')).toHaveText('Episode 1')
    await expect(player.locator('.musicAudioSurface .musicAudioArtwork')).toHaveAttribute('src', 'https://rss.example.test/cover.jpg')
    await expect(page.locator(`${activeTab} .externalMediaCreatorProfile`)).toHaveText('Podcast')
    await expect.poll(() => page.evaluate(url => Object.values(window.$store.getters.getHistoryCacheById)
      .find(entry => entry.videoId.includes(encodeURIComponent(url)) || entry.videoId.includes(url))?.title, mediaUrl))
      .toBe('Episode 1')

    // Streams take their title and image from the feed too, and keep them in the history
    await page.getByRole('button', { name: /^Back/ }).click()
    await expect(page).toHaveURL(/#\/subscriptions/)
    const stream = page.locator('#subscriptionsPanel .ft-list-item', { hasText: 'Live stream' })
    await expect(stream.locator('img.thumbnailImage')).toHaveAttribute('src', 'https://rss.example.test/stream.jpg')
    await stream.locator('.h3Title').click()
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.query.url)).toBe(streamUrl)
    await waitForPlayback(page)
    await expect.poll(() => page.evaluate(url => {
      const entry = Object.values(window.$store.getters.getHistoryCacheById)
        .find(entry => entry.videoId.includes(encodeURIComponent(url)) || entry.videoId.includes(url))
      return entry && { title: entry.title, thumbnail: entry.thumbnail }
    }, streamUrl)).toEqual({ title: 'Live stream', thumbnail: 'https://rss.example.test/stream.jpg' })

    // The podcast's name opens its episodes, on the media page and in the history, whose entries don't save the feed
    const showsPodcastEpisodes = async () => {
      await expect.poll(() => page.evaluate(() => {
        const { path, query } = window.$router.currentRoute.value
        return { path, rssFeed: query.rssFeed }
      })).toEqual({ path: '/subscriptions', rssFeed: 'https://rss.example.test/podcast.xml' })
      await expect(page.locator('#subscriptionsPanel .ft-list-item .h3Title')).toHaveText(['Episode 1', 'Live stream'])
    }
    await page.locator(`${activeTab} .externalMediaCreatorProfile`).click()
    await showsPodcastEpisodes()
    await goTo(page, 'history')
    await page.locator(`${activeTab} .ft-list-item`, { hasText: 'Episode 1' }).locator('.channelName').click()
    await showsPodcastEpisodes()
  })

  test('imports and exports feeds as OPML from the RSS feed settings', async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await page.route('https://rss.example.test/**', route => route.fulfill({ contentType: 'application/rss+xml', body: rssFeed }))
    const section = await goToSettingsSection(page, 'subscriptions')
    const pickFile = content => page.evaluate(content => {
      Object.defineProperty(window, 'showOpenFilePicker', {
        configurable: true,
        value: async () => [{ getFile: async () => new File([content], 'podcasts.opml', { type: 'application/xml' }) }]
      })
    }, content)

    // YouTube channels belong in the subscriptions
    await pickFile(`<opml version="2.0"><body>
      <outline text="Podcast &amp; Co" type="rss" xmlUrl="https://rss.example.test/podcast.xml"/>
      <outline title="Other show" xmlUrl="https://rss.example.test/other.xml"/>
      <outline title="Channel" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UC${'a'.repeat(22)}"/>
    </body></opml>`)
    await section.getByRole('button', { name: 'Import OPML' }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFollowedRssFeeds.map(({ url, title }) => ({ url, title }))))
      .toEqual([
        { url: 'https://rss.example.test/podcast.xml', title: 'Podcast & Co' },
        { url: 'https://rss.example.test/other.xml', title: 'Other show' }
      ])
    expect(await page.evaluate(() => window.$store.getters.getProfileList[0].subscriptions)).toEqual([])

    // Feeds already followed are not added twice
    await pickFile(`<opml><body>
      <outline xmlUrl="https://rss.example.test/podcast.xml"/>
      <outline title="New show" xmlUrl="https://rss.example.test/new.xml"/>
    </body></opml>`)
    await section.getByRole('button', { name: 'Import OPML' }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFollowedRssFeeds.map(({ url }) => url)))
      .toEqual(['https://rss.example.test/podcast.xml', 'https://rss.example.test/other.xml', 'https://rss.example.test/new.xml'])

    await page.evaluate(() => {
      window.exportedOpml = null
      window.showSaveFilePicker = async () => ({
        createWritable: async () => ({
          write: async content => { window.exportedOpml = content },
          close: async () => {},
        }),
      })
    })
    await section.getByRole('button', { name: 'Export OPML' }).click()
    await expect.poll(() => page.evaluate(() => window.exportedOpml)).not.toBeNull()
    const content = await page.evaluate(() => window.exportedOpml)
    expect(content).toContain('xmlUrl="https://rss.example.test/podcast.xml"')
    expect(content).toContain('title="Podcast &amp; Co"')
  })
})

test.describe('when RSS feeds are disabled', () => {
  test.use({ seed: { settings: { fetchSubscriptionsAutomatically: false, enableRssFeeds: false } } })

  test('hides the tab and the feed management', async ({ page }) => {
    await goTo(page, 'subscriptions')
    await expect(page.locator('[data-subscription-feed-tab="videos"]')).toBeVisible()
    await expect(page.locator('[data-rss-feeds-tab]')).toHaveCount(0)

    const section = await goToSettingsSection(page, 'subscriptions')
    await expect(section.getByRole('button', { name: 'Manage RSS feeds' })).toHaveCount(0)
    await section.locator('label.switch-label').filter({ hasText: 'Follow RSS feeds from other websites' }).click()
    await expect(section.getByRole('button', { name: 'Manage RSS feeds' })).toBeVisible()
    await page.locator('.settingsCloseButton').click()
    await expect(page.locator('[data-rss-feeds-tab]')).toBeVisible()
  })
})

test.describe('with a feed of many items', () => {
  test.use({
    seed: {
      settings: {
        fetchSubscriptionsAutomatically: false,
        generalAutoLoadMorePaginatedItemsEnabled: false,
        enableRssFeeds: true,
        followedRssFeeds: [RSS_FEED]
      }
    }
  })

  test('shows every item of the feed, a page at a time', async ({ page }) => {
    await mockFeeds(page)
    const items = Array.from({ length: 120 }, (_, index) => `<item>
      <title>Episode ${index + 1}</title>
      <link>https://rss.example.test/episodes/${index + 1}</link>
      <pubDate>${new Date(now - index * 3600000).toUTCString()}</pubDate>
    </item>`).join('')
    await page.route(RSS_URL, route => route.fulfill({
      contentType: 'application/rss+xml',
      body: `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Long feed</title>${items}</channel></rss>`
    }))
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()

    const panel = page.locator('#subscriptionsPanel')
    // Rows far from the viewport keep only their windowed shells.
    const rows = panel.locator('[data-feed-item-key]')
    const loadMore = panel.getByRole('button', { name: 'Load more items' })
    await expect(rows).toHaveCount(100)
    await loadMore.click()
    await expect(rows).toHaveCount(120)
    await rows.last().scrollIntoViewIfNeeded()
    await expect(rows.last().locator('.h3Title')).toHaveText('Episode 120')
    await expect(loadMore).toHaveCount(0)
  })

  test('Tab reaches the next item after focus stays in an item scrolled far away', async ({ page }) => {
    await mockFeeds(page)
    const items = Array.from({ length: 100 }, (_, index) => `<item>
      <title>Episode ${index + 1}</title>
      <link>https://rss.example.test/episodes/${index + 1}</link>
      <pubDate>${new Date(now - index * 3600000).toUTCString()}</pubDate>
    </item>`).join('')
    await page.route(RSS_URL, route => route.fulfill({
      contentType: 'application/rss+xml',
      body: `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Long feed</title>${items}</channel></rss>`
    }))
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()

    const rows = page.locator('#subscriptionsPanel [data-feed-item-key]')
    await expect(rows).toHaveCount(100)
    // The last control of the first item, so Tab leaves it next.
    await rows.first().evaluate(row => [...row.querySelectorAll('a[href], button:not([disabled])')].at(-1).focus())
    // Focus stays in the first item while the page scrolls far away from it.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(rows.last().locator('.h3Title')).toHaveText('Episode 100')
    await page.keyboard.press('Tab')
    await expect.poll(() => rows.nth(1).evaluate(row => row.contains(document.activeElement))).toBe(true)
  })
})
