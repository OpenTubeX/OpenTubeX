import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  choosePickerPaths,
  expect,
  expectProfileDropdownSettled,
  goTo,
  goToSettingsSection,
  openNewWindowFromTabBar,
  sel,
  test,
  waitForAppReady
} from '../../helpers/app.mjs'
import { activeTab, waitForPlayback } from '../../helpers/player.mjs'
import { DEMO_MEDIA_URL, routeDemoMedia } from '../../helpers/media.mjs'
import { SYNC_KEY, SYNC_SALT, mockSyncServer, syncWithSyncServer } from '../../helpers/sync-history.mjs'
import { encryptSyncDocument, syncCollectionContext } from '../../../src/renderer/helpers/sync-server-privacy.js'
import { externalHistoryEntry } from '../../helpers/external-media-history.mjs'
import { DBActions } from '../../../src/constants.js'

const THUMBNAIL_PATH = fileURLToPath(new URL('../../fixtures/images/opentubex-playlist.jpg', import.meta.url))
const AVATAR = 'https://twitch.example.test/avatar.jpg'
const CHANNEL = { id: '1001', login: 'streamer', name: 'Streamer', avatar: AVATAR }
const OTHER_CHANNEL = { id: '1002', login: 'other', name: 'Other', avatar: AVATAR }

/**
 * The documents of the followed channels in the feed cache
 * @param {import('@playwright/test').Page} page
 */
function cachedChannels(page) {
  return page.evaluate(async findAction => (await window.ftElectron.dbFeedCache(findAction))
    .map(text => JSON.parse(text))
    .filter(doc => doc._id.startsWith('platform:')), DBActions.GENERAL.FIND)
}

/**
 * @param {typeof CHANNEL} channel
 */
const followed = ({ id, login, name }) => ({ platform: 'twitch', id, name, url: `https://www.twitch.tv/${login}`, avatar: AVATAR })
const now = Date.now()

/**
 * @param {typeof CHANNEL} channel
 * @param {{ stream?: object | null }} [options]
 */
function twitchUser({ id, login, name }, { stream = null } = {}) {
  return {
    id,
    login,
    displayName: name,
    profileImageURL: AVATAR,
    stream,
    videos: {
      edges: [
        { node: { id: `${id}2`, title: `${name} newest VOD`, publishedAt: new Date(now - 3600000).toISOString(), lengthSeconds: 3725, viewCount: 12, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } },
        { node: { id: `${id}1`, title: `${name} older VOD`, publishedAt: new Date(now - 3 * 86400000).toISOString(), lengthSeconds: 60, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } }
      ]
    },
    clips: {
      edges: [{ node: { slug: `${login}-clip`, title: `${name} clip`, createdAt: new Date(now - 7200000).toISOString(), durationSeconds: 30, thumbnailURL: 'https://twitch.example.test/clip.jpg' } }]
    }
  }
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} type
 */
async function chooseSearchType(page, type) {
  await page.locator('.navFilterButton').click()
  const filters = page.locator('.prompt:not([inert]) .searchFiltersCard')
  await filters.locator('.searchFilterGroup', { hasText: 'Type' }).getByText(type, { exact: true }).click()
  await filters.getByRole('button', { name: 'Close', exact: true }).click()
}

/**
 * Answers Twitch's GraphQL API from the given channels, which tests can change.
 * @param {import('@playwright/test').Page} page
 * @param {Record<string, object>} users by ID
 */
async function mockTwitch(page, users) {
  const requests = []
  await page.route('https://twitch.example.test/**', route => route.fulfill({ path: THUMBNAIL_PATH }))
  await page.route('https://gql.twitch.tv/gql', route => {
    const { query, variables } = route.request().postDataJSON()
    requests.push(variables)
    if (query.includes('searchFor')) {
      // Twitch wants an integrity token for searches from its website's client
      if (route.request().headers()['client-id'] === 'kimne78kx3ncx6brgo4mv6wki5h1ko') {
        return route.fulfill({ json: { errors: [{ message: 'failed integrity check', path: ['searchFor'], extensions: { code: 'IntegrityCheckFailed' } }], data: { searchFor: null } } })
      }
      const matches = Object.values(users).filter(user => user.displayName.toLowerCase().includes(variables.query.toLowerCase()))
      return route.fulfill({
        json: {
          data: {
            searchFor: query.includes('index: CHANNEL')
              ? { channels: { cursor: null, items: matches } }
              : { videos: { cursor: null, items: matches.flatMap(user => user.videos.edges.map(edge => ({ ...edge.node, owner: user }))) } }
          }
        }
      })
    }
    if (variables.ids) return route.fulfill({ json: { data: { users: variables.ids.map(id => users[id] ?? null) } } })
    const user = Object.values(users).find(user => user.id === variables.id || user.login === variables.login) ?? null
    return route.fulfill({ json: { data: { user } } })
  })
  return requests
}

/**
 * @param {import('../../helpers/app.mjs').App} app
 * @param {import('@playwright/test').Page} page
 * @param {string} mediaUrl
 * @param {{ description?: string, live?: boolean }} [options] `live` plays the channel's live stream
 */
async function prepareTwitchYtDlp(app, page, mediaUrl, { description, live = false } = {}) {
  const executable = path.join(app.userDataDir, 'twitch-yt-dlp.sh')
  const response = JSON.stringify({
    title: 'A Twitch broadcast',
    description,
    webpage_url: mediaUrl,
    uploader: 'Streamer',
    uploader_id: 'streamer',
    live_status: live ? 'is_live' : 'was_live',
    ...(live ? {} : { duration: 30 }),
    formats: [{ format_id: 'webm-360', url: DEMO_MEDIA_URL, protocol: 'https', ext: 'webm', vcodec: 'vp9', acodec: 'opus', width: 640, height: 360, tbr: 200 }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(() => window.$store.dispatch('updateYtDlpSource', 'system'))
  if (!live) return
  // The live stream plays yt-dlp's formats, without a recording or ad-free playlists
  await app.electronApp.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('twitch-live-vod')
    ipcMain.handle('twitch-live-vod', () => null)
    ipcMain.removeHandler('twitch-ad-free-live-playlist')
    ipcMain.handle('twitch-ad-free-live-playlist', () => null)
  })
}

// The main process checks for live streams while notifications are on. Tests turn
// them on once they answer its requests.
const SETTINGS = { fetchSubscriptionsAutomatically: false, hideSideBarOnWatchPages: false, twitchLiveNotifications: false, newSubscriptionFeedView: 'combined', platformFeedView: 'combined' }

test.describe('Channels on other platforms', () => {
  test.use({ seed: { settings: SETTINGS } })

  test('follows a Twitch channel from its media page and lists its streams, videos and clips', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const liveStream = { id: 'stream-1', title: 'Live right now', createdAt: new Date(now - 600000).toISOString(), viewersCount: 42, previewImageURL: 'https://twitch.example.test/live.jpg', archiveVideo: { id: '10013' } }
    const user = twitchUser(CHANNEL, { stream: liveStream })
    // The video recording the running stream, which is left out while it runs
    user.videos.edges.unshift({ node: { id: '10013', title: 'Recording of the live stream', publishedAt: new Date(now - 600000).toISOString(), lengthSeconds: 600, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
    const requests = await mockTwitch(page, { [CHANNEL.id]: user, [OTHER_CHANNEL.id]: twitchUser(OTHER_CHANNEL) })
    const mediaUrl = 'https://www.twitch.tv/videos/123456789'
    await prepareTwitchYtDlp(app, page, mediaUrl, { description: 'Also streaming at https://www.twitch.tv/other' })
    // Without followed channels, there is no Platforms tab
    await goTo(page, 'subscriptions')
    await expect(page.locator('[data-subscription-feed-tab="videos"]')).toBeVisible()
    await expect(page.locator('[data-platforms-tab]')).toHaveCount(0)

    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    await waitForPlayback(page)
    const follow = page.locator('.externalMediaCreator').getByRole('button', { name: 'Follow', exact: true })
    await follow.click()
    await expect(page.locator('.externalMediaCreator').getByRole('button', { name: 'Following' })).toBeVisible()
    expect(await page.evaluate(() => window.$store.getters.getFollowedChannels)).toEqual([followed(CHANNEL)])

    // The creator is a real link that opens the channel page in the app, not the website
    await page.locator('.externalMediaCreatorProfile').focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => {
      const { path, query } = window.$router.currentRoute.value
      return { path, query }
    })).toEqual({ path: '/external-channel', query: { platform: 'twitch', id: 'streamer' } })
    await expect(page.locator('.channelHeader .channelName')).toHaveText('Streamer')
    await expect(page.locator('.channelActions').getByRole('button', { name: 'Following' })).toBeVisible()
    // The live stream comes first, without the video recording it
    await expect(page.locator('.ft-list-item .h3Title')).toHaveText(['Live right now', 'Streamer newest VOD', 'Streamer older VOD'])
    const requestCount = requests.length
    await page.locator('[data-channel-tab="clips"]').click()
    await expect(page.locator('.ft-list-item .h3Title')).toHaveText(['Streamer clip'])
    await expect(page.locator(`${sel.activeTab} .tabTitleText`)).toHaveText('Streamer')
    // Switching tabs loads only the new tab, not the channel again, and keeps the loaded one
    await page.locator('[data-channel-tab="videos"]').click()
    await expect(page.locator('.ft-list-item .h3Title')).toHaveText(['Live right now', 'Streamer newest VOD', 'Streamer older VOD'])
    expect(requests.slice(requestCount)).toEqual([{ id: CHANNEL.id, cursor: null }])

    await goTo(page, 'subscriptions')
    await page.locator('[data-platforms-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    // Following loaded the channel, so the tab needs no refresh
    await expect(panel.locator('[data-platform-section]')).toHaveCount(3)
    const live = panel.locator('[data-platform-section="live"]')
    await expect(live.locator('.h3Title')).toHaveText('Live right now')
    await expect(live.locator('.videoDuration')).toHaveText('Live')
    await expect(live.locator('.viewCount')).toContainText('42')
    await expect(live.locator('.channelName img')).toHaveAttribute('src', AVATAR)
    // The archive of the running stream is left out
    const videos = panel.locator('[data-platform-section="videos"]')
    await expect(videos.locator('.h3Title')).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])
    const newestVideo = videos.locator('.ft-list-item', { hasText: 'Streamer newest VOD' })
    await expect(newestVideo.locator('.videoDuration')).toHaveText('1:02:05')
    await expect(panel.locator('[data-platform-section="clips"] .h3Title')).toHaveText('Streamer clip')

    // Videos can come back to the New feed, but clips aren't new content
    await newestVideo.click({ button: 'right' })
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: 'Mark As Watched' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Mark As Unseen' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await panel.locator('[data-platform-section="clips"] .ft-list-item').click({ button: 'right' })
    await expect(menu.getByRole('menuitem', { name: 'Mark As Watched' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Mark As Unseen' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    // The channel of an item opens its page
    await newestVideo.locator('.channelName').click()
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.fullPath))
      .toBe('/external-channel?platform=twitch&id=1001')
    await expect(page.locator('.channelHeader .channelName')).toHaveText('Streamer')
    await page.locator(sel.backButton).click()

    await newestVideo.locator('.h3Title').click()
    await expect.poll(() => page.evaluate(() => {
      const { path, query } = window.$router.currentRoute.value
      return { path, query }
    })).toEqual({ path: '/external-media', query: { url: 'https://www.twitch.tv/videos/10012' } })

    // Links to channels open the channel page in the app, not the website
    await page.locator(`${activeTab} .externalMediaDescription a`, { hasText: 'twitch.tv/other' }).click()
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.fullPath))
      .toBe('/external-channel?platform=twitch&id=other')
    await expect(page.locator('.channelHeader .channelName')).toHaveText('Other')
    await page.locator(sel.backButton).click()

    // Unfollowing the last channel removes the tab
    await page.locator('.externalMediaCreator').getByRole('button', { name: 'Following' }).click()
    await expect(page.locator('.externalMediaCreator').getByRole('button', { name: 'Follow', exact: true })).toBeVisible()
    await goTo(page, 'subscriptions')
    await expect(page.locator('[data-subscription-feed-tab="videos"]')).toBeVisible()
    await expect(page.locator('[data-platforms-tab]')).toHaveCount(0)
  })

  test.describe('with a followed channel', () => {
    test.use({ seed: { settings: { ...SETTINGS, followedChannels: [followed(CHANNEL)] } } })

    test('adds and removes channels on the channels page and refreshes the tab', async ({ app, page }) => {
      const users = { [CHANNEL.id]: twitchUser(CHANNEL), [OTHER_CHANNEL.id]: twitchUser(OTHER_CHANNEL) }
      const requests = await mockTwitch(page, users)
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const titles = page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')
      // Nothing is cached yet, so the tab loads the channel
      await expect(titles).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])
      await expect(page.locator('[data-platform-section="live"]')).toHaveCount(0)

      // The channels page lists the followed channels of every platform
      await goTo(page, 'subscribedchannels')
      await page.getByRole('combobox', { name: 'Platform' }).click()
      await page.getByRole('option', { name: 'All platforms' }).click()
      const rows = page.locator('#subscribedChannelsList .channel')
      await expect(rows).toHaveCount(1)
      await expect(rows.first()).toContainText('Streamer')
      await expect(rows.first()).toContainText('Twitch')

      // One bar searches the list and follows channels by their address. It
      // opened on the empty YouTube list, where it's how channels are added.
      const input = page.getByRole('searchbox', { name: 'Search Channels' })
      await expect(input).toBeVisible()
      // Names alone don't say which platform they are on, so they only search
      await input.fill('Other')
      await input.press('Enter')
      await expect(rows).toHaveCount(0)
      // Videos aren't channels
      const invalid = page.getByText(/^Enter the address of a channel page on /)
      await input.fill('https://www.twitch.tv/videos/123')
      // Addresses aren't searched for
      await expect(rows).toHaveCount(1)
      await input.press('Enter')
      await expect(invalid).toBeVisible()

      await input.fill('https://www.twitch.tv/Streamer')
      await input.press('Enter')
      await expect(page.getByText('You already follow this channel.')).toBeVisible()

      await input.fill('https://www.twitch.tv/unknown')
      await input.press('Enter')
      await expect(page.getByText('There is no channel at this address.')).toBeVisible()

      // Pasting an address follows its channel
      await input.fill('')
      const lookup = Promise.withResolvers()
      await page.route('https://gql.twitch.tv/gql', async route => {
        await lookup.promise
        await route.fallback()
      }, { times: 1 })
      await app.electronApp.evaluate(({ clipboard }) => clipboard.writeText('https://m.twitch.tv/Other/videos'))
      try {
        await input.press('ControlOrMeta+V')
        // Find in page stays available while a channel lookup disables local search.
        await expect(input).toBeDisabled()
        await page.keyboard.press('ControlOrMeta+f')
        await expect(page.locator('.findbarInput')).toBeFocused()
        await page.keyboard.press('Escape')
      } finally {
        lookup.resolve()
      }
      // Sorted by name, like YouTube subscriptions
      await expect(rows.locator('.channelName')).toHaveText(['Other', 'Streamer'])
      await expect(input).toHaveValue('')
      await page.keyboard.press('ControlOrMeta+f')
      await expect(input).toBeFocused()
      await expect(page.locator('.findbar')).toBeHidden()

      // Like YouTube channels, channels are unfollowed once confirmed when the setting asks for it
      await page.evaluate(() => window.$store.dispatch('updateUnsubscriptionPopupStatus', true))
      const prompt = page.getByRole('dialog', { name: 'Unsubscribe' })
      await rows.filter({ hasText: 'Streamer' }).getByRole('button', { name: 'Following' }).click()
      await expect(prompt).toContainText('Streamer')
      await prompt.getByRole('button', { name: 'No' }).click()
      await expect(rows).toHaveCount(2)
      await rows.filter({ hasText: 'Streamer' }).getByRole('button', { name: 'Following' }).click()
      await prompt.getByRole('button', { name: 'Yes' }).click()
      await expect(rows).toHaveCount(1)
      expect(await page.evaluate(() => window.$store.getters.getFollowedChannels)).toEqual([followed(OTHER_CHANNEL)])
      // Its items and history are forgotten as soon as the setting changes, as for
      // channels unfollowed through sync, so following it again starts over
      await expect.poll(async () => (await cachedChannels(page)).map(doc => doc._id)).not.toContain(`platform:twitch:${CHANNEL.id}`)

      await page.locator(sel.backButton).click()
      await expect(titles).toHaveText(['Other newest VOD', 'Other older VOD'])

      // Twitch renamed the channel, and a refresh picks that up
      users[OTHER_CHANNEL.id] = { ...twitchUser(OTHER_CHANNEL), login: 'renamed', displayName: 'Renamed' }
      const requestCount = requests.length
      await page.getByRole('button', { name: /Refresh Platforms/ }).click()
      await expect(page.locator('#subscriptionsPanel .ft-list-item', { hasText: 'Other newest VOD' }).locator('.channelNameText')).toHaveText('Renamed')
      expect(requests.slice(requestCount)).toEqual([{ ids: [OTHER_CHANNEL.id] }])
      await expect.poll(() => page.evaluate(() => window.$store.getters.getFollowedChannels))
        .toEqual([followed({ ...OTHER_CHANNEL, login: 'renamed', name: 'Renamed' })])

      // The channel list opens the page of a channel, and keeps the platform chosen last
      await goTo(page, 'subscribedchannels')
      await rows.locator('.channelName', { hasText: 'Renamed' }).click()
      await expect.poll(() => page.evaluate(() => {
        const { path, query } = window.$router.currentRoute.value
        return { path, query }
      })).toEqual({ path: '/external-channel', query: { platform: 'twitch', id: OTHER_CHANNEL.id } })
      await expect(page.locator('.channelHeader .channelName')).toHaveText('Renamed')
    })

    test('shows and cancels a refresh running in another window', async ({ app, page }) => {
      await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL) })
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const titles = '#subscriptionsPanel [data-platform-section="videos"] .h3Title'
      await expect(page.locator(titles)).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])

      // Twitch never answers, so only cancelling ends the refresh
      let aborted = 0
      page.on('requestfailed', (request) => {
        if (request.url() === 'https://gql.twitch.tv/gql') aborted++
      })
      await page.route('https://gql.twitch.tv/gql', () => {})
      const refreshButton = window => window.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh Platforms/ })
      await refreshButton(page).click()
      await expect(page.locator('[data-platforms-tab] .tabLoadingIndicator')).toBeVisible()
      // The other window would refresh on startup, which the running refresh does
      // for it, so cancelling that one leaves the feed as it is
      await page.evaluate(() => window.$store.dispatch('updateFetchSubscriptionsAutomatically', true))

      const other = await openNewWindowFromTabBar(app, page)
      await waitForAppReady(other)
      // The other window shows the cached items and doesn't refresh them itself
      const otherRequests = await mockTwitch(other, { [CHANNEL.id]: twitchUser(CHANNEL) })
      await goTo(other, 'subscriptions')
      await other.locator('[data-platforms-tab]').click()
      await expect(other.locator(titles)).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])
      const otherLoading = other.locator('[data-platforms-tab] .tabLoadingIndicator')
      await expect(otherLoading).toBeVisible()

      await other.locator('.subscriptionsHeader').getByRole('button', { name: 'Cancel Refresh' }).click()
      await expect.poll(() => aborted).toBeGreaterThan(0)
      await expect(page.locator('[data-platforms-tab] .tabLoadingIndicator')).toHaveCount(0)
      await expect(otherLoading).toHaveCount(0)
      await expect(refreshButton(other)).toHaveAttribute('aria-disabled', 'false')
      // The canceled refresh counted as the other window's startup refresh, also once the tab shows again
      await other.locator('[data-subscription-feed-tab="videos"]').click()
      await other.locator('[data-platforms-tab]').click()
      await expect(other.locator(titles)).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])
      await other.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      await expect(otherLoading).toHaveCount(0)
      expect(otherRequests).toEqual([])

      // The refresh ends for the other window when its window closes
      await refreshButton(page).click()
      await expect(otherLoading).toBeVisible()
      await page.close()
      app.page = other
      await expect(otherLoading).toHaveCount(0)
      expect(otherRequests).toEqual([])
    })

    test('loads a channel followed while another window refreshes once that refresh ends', async ({ app, page }) => {
      const users = { [CHANNEL.id]: twitchUser(CHANNEL), [OTHER_CHANNEL.id]: twitchUser(OTHER_CHANNEL) }
      const requests = await mockTwitch(page, users)
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const titles = '#subscriptionsPanel [data-platform-section="videos"] .h3Title'
      await expect(page.locator(titles)).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])

      // Twitch doesn't answer this window's refresh until it is canceled
      const hang = () => {}
      await page.route('https://gql.twitch.tv/gql', hang)
      await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh Platforms/ }).click()
      const loading = page.locator('[data-platforms-tab] .tabLoadingIndicator')
      await expect(loading).toBeVisible()

      const other = await openNewWindowFromTabBar(app, page)
      await waitForAppReady(other)
      const otherRequests = await mockTwitch(other, users)
      await goTo(other, 'subscriptions')
      await other.locator('[data-platforms-tab]').click()
      await expect(other.locator('[data-platforms-tab] .tabLoadingIndicator')).toBeVisible()

      // Followed after the running refresh took the channels, as through a sync
      await other.evaluate(channel => window.$store.dispatch('updateFollowedChannels', followed => [...followed, channel]), followed(OTHER_CHANNEL))
      await page.unroute('https://gql.twitch.tv/gql', hang)
      await page.locator('.subscriptionsHeader').getByRole('button', { name: 'Cancel Refresh' }).click()

      // The newest and the older VODs of both channels came out at the same time
      for (const window of [other, page]) {
        await expect(window.locator(titles)).toHaveCount(4)
        await expect(window.locator(titles).filter({ hasText: 'Other newest VOD' })).toHaveCount(1)
      }
      await expect(loading).toHaveCount(0)
      await expect(other.locator('[data-platforms-tab] .tabLoadingIndicator')).toHaveCount(0)
      // One of the windows loads it, not both
      const loadsOfOther = [...requests, ...otherRequests].filter(variables => JSON.stringify(variables).includes(OTHER_CHANNEL.id))
      expect(loadsOfOther).toHaveLength(1)
    })

    test('keeps the items and name of a channel followed again during a refresh that loaded it before', async ({ page }) => {
      const users = { [CHANNEL.id]: twitchUser(CHANNEL) }
      await mockTwitch(page, users)
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const titles = page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')
      await expect(titles).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])

      // The refresh gets its answer only after the channel is followed again
      let refreshRoute
      let refreshAnswer
      await page.route('https://gql.twitch.tv/gql', route => {
        const { variables } = route.request().postDataJSON()
        if (refreshRoute || !variables.ids) return route.fallback()
        refreshRoute = route
        refreshAnswer = structuredClone({ data: { users: variables.ids.map(id => users[id] ?? null) } })
      })
      await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh Platforms/ }).click()
      await expect.poll(() => refreshRoute).toBeTruthy()
      await page.evaluate(() => window.$store.dispatch('updateFollowedChannels', () => []))
      users[CHANNEL.id].videos.edges.unshift({ node: { id: '10013', title: 'Streamer brand new VOD', publishedAt: new Date(now - 60000).toISOString(), lengthSeconds: 90, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
      users[CHANNEL.id].displayName = 'Streamer Renamed'
      await goTo(page, 'subscribedchannels')
      const input = page.getByRole('searchbox', { name: 'Search Channels' })
      await input.fill('https://www.twitch.tv/Streamer')
      await input.press('Enter')
      await expect(input).toHaveValue('')
      await refreshRoute.fulfill({ json: refreshAnswer })

      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      await expect(page.locator('[data-platforms-tab] .tabLoadingIndicator')).toHaveCount(0)
      await expect(titles).toHaveText(['Streamer brand new VOD', 'Streamer newest VOD', 'Streamer older VOD'])
      expect(await page.evaluate(() => window.$store.getters.getFollowedChannels.map(channel => channel.name))).toEqual(['Streamer Renamed'])
    })

    test('loads a channel followed again through a sync during a refresh once that refresh ends', async ({ page }) => {
      const users = { [CHANNEL.id]: twitchUser(CHANNEL) }
      await mockTwitch(page, users)
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const titles = page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')
      await expect(titles).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])

      let refreshRoute
      await page.route('https://gql.twitch.tv/gql', route => {
        if (refreshRoute || !route.request().postDataJSON().variables.ids) return route.fallback()
        refreshRoute = route
      })
      await page.locator('.subscriptionsHeader').getByRole('button', { name: /^Refresh Platforms/ }).click()
      await expect.poll(() => refreshRoute).toBeTruthy()
      // Synced follows come without the items that a follow here loads
      await page.evaluate(() => window.$store.dispatch('updateFollowedChannels', () => []))
      // The tab goes away without followed channels
      await expect(page.locator('[data-platforms-tab]')).toHaveCount(0)
      await page.evaluate(channel => window.$store.dispatch('updateFollowedChannels', followed => [...followed, channel]), followed(CHANNEL))
      // Showing the tab waits for the running refresh, which loaded the channel before
      await page.locator('[data-platforms-tab]').click()
      users[CHANNEL.id].videos.edges.unshift({ node: { id: '10013', title: 'Streamer brand new VOD', publishedAt: new Date(now - 60000).toISOString(), lengthSeconds: 90, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
      await refreshRoute.fallback()

      await expect(titles).toHaveText(['Streamer brand new VOD', 'Streamer newest VOD', 'Streamer older VOD'])
      await expect(page.locator('[data-platforms-tab] .tabLoadingIndicator')).toHaveCount(0)
    })

    test('takes over the items and history that earlier versions cached', async ({ page }) => {
      const requests = await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL) })
      const key = `twitch:${CHANNEL.id}`
      // Earlier versions kept them in the local storage
      await page.evaluate(({ key, channelId, published }) => {
        localStorage.setItem('platformFeed', JSON.stringify({
          live: [],
          videos: [{ platform: 'twitch', id: '99', url: 'https://www.twitch.tv/videos/99', title: 'Cached VOD', author: 'Streamer', channelId, thumbnail: '', published }],
          clips: [],
          channelKeys: [key]
        }))
        localStorage.setItem('platformFeedHistory', JSON.stringify({ [key]: ['99'] }))
        localStorage.setItem('platformFeedLastRefresh', String(published))
      }, { key, channelId: CHANNEL.id, published: now })
      await page.reload()
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()

      // The cached items cover the followed channel, so it doesn't load
      await expect(page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')).toHaveText(['Cached VOD'])
      expect(requests).toEqual([])
      await expect.poll(async () => (await cachedChannels(page)).map(({ _id, loaded, history }) => ({ _id, loaded, history })))
        .toEqual([{ _id: `platform:${key}`, loaded: true, history: ['99'] }])
      expect(await page.evaluate(() => [localStorage.getItem('platformFeed'), localStorage.getItem('platformFeedHistory')]))
        .toEqual([null, null])
    })

    test('lists new videos and live streams in the New feed until they are seen', async ({ page }) => {
      const user = twitchUser(CHANNEL)
      const requests = await mockTwitch(page, { [CHANNEL.id]: user })
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const videos = page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')
      // The first load of a channel has nothing new
      await expect(videos).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])

      user.videos.edges.unshift({ node: { id: '10013', title: 'Streamer brand new VOD', publishedAt: new Date(now - 60000).toISOString(), lengthSeconds: 90, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
      user.stream = { id: 'stream-2', title: 'Back live', createdAt: new Date(now).toISOString(), viewersCount: 5, previewImageURL: 'https://twitch.example.test/live.jpg', archiveVideo: { id: '10014' } }
      await page.getByRole('button', { name: /Refresh Platforms/ }).click()
      await expect(videos).toHaveText(['Streamer brand new VOD', 'Streamer newest VOD', 'Streamer older VOD'])

      await page.locator('[data-subscription-feed-tab="all"]').click()
      const section = page.locator('#subscriptionsPanel [data-new-feed-section="platforms"]')
      await expect(section.locator('.h3Title')).toHaveText(['Back live', 'Streamer brand new VOD'])
      // Clips come from viewers, so they aren't new content
      await expect(section.getByText('Streamer clip')).toHaveCount(0)

      await page.getByRole('button', { name: 'Mark All as Seen' }).click()
      await expect(section).toHaveCount(0)
      await expect.poll(() => page.evaluate(() => [...window.$store.getters.getRssFeedSeenItems.byId.values()].map(entry => entry.key).sort()))
        .toEqual([`twitch:${CHANNEL.id}\n10013`, `twitch:${CHANNEL.id}\nstream-2`])

      // The video of the stream isn't new again once the stream ends
      user.stream = null
      user.videos.edges.unshift({ node: { id: '10014', title: 'Recording of Back live', publishedAt: new Date(now).toISOString(), lengthSeconds: 90, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
      await page.locator('[data-platforms-tab]').click()
      await page.getByRole('button', { name: /Refresh Platforms/ }).click()
      await expect(videos.first()).toHaveText('Recording of Back live')
      await expect.poll(async () => (await cachedChannels(page)).flatMap(doc => doc.videos).filter(item => item.isNew)).toEqual([])

      // Refreshing all feeds covers other platforms too, from any tab of the tabbed New feed
      await page.evaluate(() => window.$store.dispatch('updateNewSubscriptionFeedView', 'tabbed'))
      const newTab = page.locator('[data-subscription-feed-tab="all"]')
      await newTab.click()
      await page.locator('[data-new-feed-tab="videos"]').click()
      let requestCount = requests.length
      await page.getByRole('button', { name: /Refresh New content/ }).click()
      await expect.poll(() => requests.length).toBeGreaterThan(requestCount)
      await expect(page.getByRole('button', { name: /Refresh New content/ })).toHaveAttribute('aria-disabled', 'false')
      requestCount = requests.length
      await newTab.click({ button: 'right' })
      await page.getByRole('menu', { name: 'Context menu' }).getByRole('menuitem', { name: 'Reload All Feeds' }).click()
      await expect.poll(() => requests.length).toBeGreaterThan(requestCount)

      // Also while the New feed shows only other platforms
      let rssRequests = 0
      await page.route('https://rss.example.test/feed.xml', (route) => {
        rssRequests++
        return route.fulfill({ contentType: 'application/rss+xml', body: '<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title></channel></rss>' })
      })
      await page.evaluate(() => Promise.all([
        window.$store.dispatch('updateEnableRssFeeds', true),
        window.$store.dispatch('updateFollowedRssFeeds', [{ url: 'https://rss.example.test/feed.xml', title: 'Feed' }])
      ]))
      await page.locator('[data-new-feed-platforms-tab]').click()
      const rssRequestCount = rssRequests
      await newTab.click({ button: 'right' })
      await page.getByRole('menu', { name: 'Context menu' }).getByRole('menuitem', { name: 'Reload All Feeds' }).click()
      await expect.poll(() => rssRequests).toBeGreaterThan(rssRequestCount)
    })

    test('applies the subscription feed filters, blurring blocked items while the settings blur them', async ({ page }) => {
      const user = twitchUser(CHANNEL)
      user.videos.edges.unshift({ node: { id: '10013', title: 'Streamer spoiler VOD', publishedAt: new Date(now - 60000).toISOString(), lengthSeconds: 90, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
      await mockTwitch(page, { [CHANNEL.id]: user })
      await page.evaluate(() => Promise.all([
        window.$store.dispatch('updateForbiddenTitles', JSON.stringify(['spoiler'])),
        window.$store.dispatch('updateOnlyShowLatestFromChannel', true),
        window.$store.dispatch('updateOnlyShowLatestFromChannelNumber', 1)
      ]))
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const videos = page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')
      // The blocked upload leaves only the newest of the others
      await expect(videos).toHaveText(['Streamer newest VOD'])

      await page.evaluate(() => window.$store.dispatch('updateBlockedItemsMode', 'blur'))
      await expect(videos).toHaveText(['Streamer spoiler VOD'])
      await expect(page.locator('#subscriptionsPanel [data-platform-section="videos"] .blockedItem.covered')).toHaveCount(1)
    })

    test('brings back uploads that another device marked as unseen after they were watched here', async ({ page }) => {
      await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL) })
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const panel = page.locator('#subscriptionsPanel')
      const item = panel.locator('[data-platform-section="videos"] .ft-list-item', { hasText: 'Streamer newest VOD' })
      await item.locator('.title').click({ button: 'right' })
      await page.locator('.contextMenu').getByRole('menuitem', { name: 'Mark As Watched' }).click()
      await expect(item).toHaveClass(/watched/)
      const watchedAt = (await externalHistoryEntry(page, 'https://www.twitch.tv/videos/10012')).timeWatched

      await mockSyncServer(page, {
        history: await encryptSyncDocument([], SYNC_KEY, SYNC_SALT, syncCollectionContext('history')),
        seenRssItems: await encryptSyncDocument([{ key: `twitch:${CHANNEL.id}\n10012`, unseenAt: watchedAt + 1000 }], SYNC_KEY, SYNC_SALT, syncCollectionContext('seenRssItems'))
      })
      expect(await syncWithSyncServer(page)).toEqual(['success', ''])

      // The later unseen mark wins over the earlier watch
      await expect(item).not.toHaveClass(/watched/)
      await page.locator('[data-subscription-feed-tab="all"]').click()
      await expect(panel.locator('[data-new-feed-section="platforms"] .h3Title')).toHaveText(['Streamer newest VOD'])
    })

    test('notifies about the new videos and clips of a channel whose bell includes them, and seeing a video reads its news', async ({ page }) => {
      // The cards offer to mark new uploads as seen with their indicators
      await page.evaluate(() => Promise.all([
        window.$store.dispatch('updateNotificationMode', 'both'),
        window.$store.dispatch('updateShowNewSubscriptionFeedIndicators', true)
      ]))
      const user = twitchUser(CHANNEL)
      const requests = await mockTwitch(page, { [CHANNEL.id]: user })
      await goTo(page, 'subscriptions')
      const platformsTab = page.locator('[data-platforms-tab]')
      await platformsTab.click()
      const panel = page.locator('#subscriptionsPanel')
      await expect(panel.locator('[data-platform-section="videos"] .h3Title')).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])

      // The channel's options add its videos and clips to its live streams
      const openChannel = async () => {
        await panel.locator('[data-platform-section="videos"] .ft-list-item', { hasText: 'Streamer newest VOD' }).locator('.channelName').click()
        await expect(page.locator(`${activeTab} .channelHeader .channelName`)).toHaveText('Streamer')
      }
      await openChannel()
      const actions = page.locator(`${activeTab} .channelActions`)
      await expect(actions.getByRole('button', { name: 'Notify about new uploads' })).toHaveAttribute('aria-pressed', 'true')
      await actions.getByRole('button', { name: 'Follow settings' }).click()
      const dropdown = page.locator('.profileDropdown')
      await expectProfileDropdownSettled(dropdown)
      const chip = name => dropdown.getByRole('checkbox', { name, exact: true })
      await expect(chip('Live')).toBeChecked()
      await expect(chip('Videos')).not.toBeChecked()
      await expect(chip('Clips')).not.toBeChecked()
      await chip('Videos').click()
      await chip('Clips').click()
      await expect(chip('Clips')).toBeChecked()
      expect(await page.evaluate(() => window.$store.getters.getFollowedChannels)).toEqual([{ ...followed(CHANNEL), notifications: ['live', 'videos', 'clips'] }])
      await page.keyboard.press('Escape')
      await expect(dropdown).toHaveCount(0)

      // The next refresh announces the video and the clip that appeared since the first load
      user.videos.edges.unshift({ node: { id: '10013', title: 'Streamer brand new VOD', publishedAt: new Date(now - 60000).toISOString(), lengthSeconds: 90, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
      user.clips.edges.unshift({ node: { slug: 'streamer-new-clip', title: 'Streamer new clip', createdAt: new Date(now - 60000).toISOString(), durationSeconds: 20, thumbnailURL: 'https://twitch.example.test/clip.jpg' } })
      const history = () => page.evaluate(async () => (await window.ftElectron.notificationHistory.list())
        .map(({ kind, title, body, query, read }) => ({ kind, title, body, url: query?.url, read }))
        .sort((a, b) => a.body.localeCompare(b.body)))
      const entry = (body, url, read = false) => ({ kind: 'feed-item', title: 'Streamer', body, url, read })
      await goTo(page, 'subscriptions')
      const menu = page.getByRole('menu', { name: 'Context menu' })
      const reload = async () => {
        const requestCount = requests.length
        await platformsTab.click({ button: 'right' })
        await menu.getByRole('menuitem', { name: 'Reload Platforms' }).click()
        await expect.poll(() => requests.length).toBeGreaterThan(requestCount)
        await expect(platformsTab.locator('.tabLoadingIndicator')).toHaveCount(0)
      }
      await reload()
      await expect.poll(history).toEqual([
        entry('Streamer brand new VOD', 'https://www.twitch.tv/videos/10013'),
        entry('Streamer new clip', 'https://www.twitch.tv/streamer/clip/streamer-new-clip')
      ])
      // Another refresh doesn't announce them again
      await reload()
      expect(await history()).toHaveLength(2)

      // Seeing the video reads its news
      await panel.locator('[data-platform-section="videos"] .ft-list-item', { hasText: 'Streamer brand new VOD' }).locator('.title').click({ button: 'right' })
      await page.locator('.contextMenu').getByRole('menuitem', { name: 'Mark As Seen' }).click()
      await expect.poll(history).toEqual([
        entry('Streamer brand new VOD', 'https://www.twitch.tv/videos/10013', true),
        entry('Streamer new clip', 'https://www.twitch.tv/streamer/clip/streamer-new-clip')
      ])

      // The bell turns all of them off
      await openChannel()
      const bell = actions.getByRole('button', { name: 'Notify about new uploads' })
      await bell.click()
      await expect(bell).toHaveAttribute('aria-pressed', 'false')
      expect(await page.evaluate(() => window.$store.getters.getFollowedChannels)).toEqual([{ ...followed(CHANNEL), notifications: [] }])
      user.videos.edges.unshift({ node: { id: '10014', title: 'Streamer unannounced VOD', publishedAt: new Date(now - 30000).toISOString(), lengthSeconds: 90, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
      await goTo(page, 'subscriptions')
      await reload()
      await expect(panel.locator('[data-platform-section="videos"] .h3Title').first()).toHaveText('Streamer unannounced VOD')
      expect(await history()).toHaveLength(2)

      // and back on with the live streams only, which the settings keep from showing
      await openChannel()
      await bell.click()
      await expect(bell).toHaveAttribute('aria-pressed', 'true')
      expect(await page.evaluate(() => window.$store.getters.getFollowedChannels)).toEqual([followed(CHANNEL)])
      // and the toast turns them on
      await page.locator('.toast').getByRole('button', { name: 'Turn On' }).click()
      await expect.poll(() => page.evaluate(() => window.$store.getters.getTwitchLiveNotifications)).toBe(true)
    })

    test('reloads the feed and marks it as seen from the context menus of its tabs', async ({ page }) => {
      const user = twitchUser(CHANNEL)
      const requests = await mockTwitch(page, { [CHANNEL.id]: user })
      await goTo(page, 'subscriptions')
      const platformsTab = page.locator('[data-platforms-tab]')
      await platformsTab.click()
      const videos = page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')
      await expect(videos).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])
      const clips = page.locator('#subscriptionsPanel [data-platform-section="clips"] .h3Title')
      await expect(clips).toHaveText(['Streamer clip'])
      user.videos.edges.unshift({ node: { id: '10013', title: 'Streamer brand new VOD', publishedAt: new Date(now - 60000).toISOString(), lengthSeconds: 90, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
      // Twitch's clip service fails now and then, also when the clips load again
      user.clips = null

      const menu = page.getByRole('menu', { name: 'Context menu' })
      let requestCount = requests.length
      await platformsTab.click({ button: 'right' })
      await expect(menu.getByRole('menuitem', { name: 'Mark All as Seen' })).toHaveCount(0)
      await menu.getByRole('menuitem', { name: 'Reload Platforms' }).click()
      await expect.poll(() => requests.length).toBeGreaterThan(requestCount)
      await expect(videos).toHaveText(['Streamer brand new VOD', 'Streamer newest VOD', 'Streamer older VOD'])
      // The channel keeps the clips it had
      await expect(clips).toHaveText(['Streamer clip'])

      // The Platforms tab of the New feed has the same menu
      await page.locator('[data-subscription-feed-tab="all"]').click()
      await page.locator('.subscriptionsHeader').getByRole('button', { name: 'Show tabbed view' }).click()
      const newFeedPlatformsTab = page.locator('[data-new-feed-platforms-tab]')
      await newFeedPlatformsTab.click()
      const panel = page.locator('#subscriptionsPanel')
      await expect(panel.locator('.ft-list-item .h3Title')).toHaveText(['Streamer brand new VOD'])
      await newFeedPlatformsTab.click({ button: 'right' })
      await expect(menu.getByRole('menuitem', { name: 'Reload Platforms' })).toBeVisible()
      await menu.getByRole('menuitem', { name: 'Mark All as Seen' }).click()
      await expect(panel.getByText('There is no new content.')).toBeVisible()

      await platformsTab.click({ button: 'right' })
      await expect(menu.getByRole('menuitem', { name: 'Reload Platforms' })).toBeVisible()
      await expect(menu.getByRole('menuitem', { name: 'Mark All as Seen' })).toHaveCount(0)
      await page.keyboard.press('Escape')

      // Holding the tab opens the same actions on phones
      await platformsTab.evaluate(element => element.dispatchEvent(new PointerEvent('contextmenu', {
        bubbles: true, cancelable: true, pointerType: 'touch'
      })))
      requestCount = requests.length
      await page.locator('.mobileLinkActions').getByRole('menuitem', { name: 'Reload Platforms', exact: true }).click()
      await expect.poll(() => requests.length).toBeGreaterThan(requestCount)
    })

    test('announces each broadcast of a followed channel once from the main process', async ({ app, page }) => {
      const users = { [CHANNEL.id]: twitchUser(CHANNEL, { stream: { id: 'stream-1', title: 'Going live', previewImageURL: 'https://twitch.example.test/live.jpg' } }) }
      await mockTwitch(page, users)
      // The main process checks, so it answers its own requests
      const setMainUsers = value => app.electronApp.evaluate((_, value) => { globalThis.twitchUsers = value }, value)
      await setMainUsers(users)
      await app.electronApp.evaluate(({ Notification, BrowserWindow, net }) => {
        globalThis.shownNotifications = []
        globalThis.twitchRequests = 0
        const fetch = net.fetch
        net.fetch = async (url, options) => {
          if (String(url) === 'https://gql.twitch.tv/gql') {
            globalThis.twitchRequests++
            const ids = JSON.parse(options.body).variables.ids
            globalThis.twitchRequestedIds = ids
            return Response.json({ data: { users: ids.map(id => globalThis.twitchUsers[id] ?? null) } })
          }
          // Thumbnails fail right away instead of delaying system notifications
          if (String(url).includes('twitch.example.test')) throw new Error('Offline')
          return fetch(url, options)
        }
        Notification.isSupported = () => true
        Notification.prototype.show = function () {
          globalThis.shownNotifications.push({ title: this.title, body: this.body })
        }
        // The test window's focus depends on the display
        BrowserWindow.getFocusedWindow = () => null
      })
      const liveEntries = () => page.evaluate(async () => (await window.ftElectron.notificationHistory.list())
        .filter(entry => entry.kind === 'live')
        .map(({ title, body, path, query }) => ({ title, body, path, query })))
      const cachedLiveStreams = async () => (await cachedChannels(page)).flatMap(doc => doc.live).map(item => item.id)
      const shown = () => app.electronApp.evaluate(() => globalThis.shownNotifications)

      await page.evaluate(() => window.$store.dispatch('updateTwitchLiveNotifications', true))
      // Live at the first check, so not news, but the Twitch tab shows it
      await expect.poll(cachedLiveStreams).toEqual(['stream-1'])
      expect(await liveEntries()).toEqual([])
      // The feed loads the channel, so its next broadcast is new there
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      await expect(page.locator('#subscriptionsPanel [data-platform-section="live"] .h3Title')).toHaveText(['Going live'])

      // Following another channel checks again, and the channel went live with another broadcast
      await setMainUsers({
        [CHANNEL.id]: twitchUser(CHANNEL, { stream: { id: 'stream-2', title: 'Live again', previewImageURL: 'https://twitch.example.test/live.jpg' } }),
        [OTHER_CHANNEL.id]: twitchUser(OTHER_CHANNEL, { stream: { id: 'other-1', title: 'Already live' } })
      })
      await page.evaluate(channel => window.$store.dispatch('updateFollowedChannels', [...window.$store.getters.getFollowedChannels, channel]), followed(OTHER_CHANNEL))
      await expect.poll(liveEntries).toEqual([{
        title: 'Streamer is live',
        body: 'Live again',
        path: '/external-media',
        query: { url: 'https://www.twitch.tv/streamer', stream: 'stream-2' }
      }])
      await expect.poll(shown).toEqual([{ title: 'Streamer is live', body: 'Live again' }])
      await expect.poll(cachedLiveStreams).toEqual(expect.arrayContaining(['stream-2', 'other-1']))

      // The same broadcast isn't announced again by the next check
      const requests = await app.electronApp.evaluate(() => globalThis.twitchRequests)
      await page.evaluate(channel => window.$store.dispatch('updateFollowedChannels', [channel]), followed(CHANNEL))
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.twitchRequests)).toBeGreaterThan(requests)
      await expect.poll(cachedLiveStreams).toEqual(['stream-2'])
      expect(await shown()).toHaveLength(1)

      // Marking the broadcast as seen in the New feed reads its notification
      const unreadLive = () => page.evaluate(async () => (await window.ftElectron.notificationHistory.list())
        .filter(entry => entry.kind === 'live' && !entry.read).length)
      expect(await unreadLive()).toBe(1)
      await page.locator('[data-subscription-feed-tab="all"]').click()
      await page.locator('.subscriptionsHeader').getByRole('button', { name: 'Show tabbed view' }).click()
      await page.locator('[data-new-feed-platforms-tab]').click()
      const panel = page.locator('#subscriptionsPanel')
      await expect(panel.locator('.ft-list-item .h3Title')).toContainText(['Live again'])
      await page.getByRole('button', { name: 'Mark all as seen' }).click()
      await expect(panel.getByText('There is no new content.')).toBeVisible()
      await expect.poll(unreadLive).toBe(0)

      // A channel whose live notifications are off is neither checked nor
      // announced, and keeps the stream the feed loaded while the others are checked
      const liveAgain = (otherStream) => ({
        [CHANNEL.id]: twitchUser(CHANNEL, { stream: { id: 'stream-3', title: 'Unannounced broadcast' } }),
        [OTHER_CHANNEL.id]: twitchUser(OTHER_CHANNEL, { stream: { id: otherStream, title: 'Other again' } })
      })
      Object.assign(users, liveAgain('other-2'))
      await setMainUsers(liveAgain('other-2'))
      await page.evaluate(channels => window.$store.dispatch('updateFollowedChannels', channels), [{ ...followed(CHANNEL), notifications: [] }, followed(OTHER_CHANNEL)])
      // The feed loads the channel followed again, with the other
      await expect.poll(cachedLiveStreams).toEqual(expect.arrayContaining(['stream-3', 'other-2']))
      await setMainUsers(liveAgain('other-3'))
      await page.evaluate(channels => window.$store.dispatch('updateFollowedChannels', channels), [{ ...followed(CHANNEL), notifications: [] }, { ...followed(OTHER_CHANNEL), name: 'Other renamed' }])
      await expect.poll(cachedLiveStreams).toContain('other-3')
      expect(await cachedLiveStreams()).toContain('stream-3')
      expect(await app.electronApp.evaluate(() => globalThis.twitchRequestedIds)).toEqual([OTHER_CHANNEL.id])
      // The other channel's new broadcast is news if a check saw the one before
      expect((await shown()).filter(({ title }) => title === 'Streamer is live')).toHaveLength(1)
    })

    test('plays the live streams of a chosen channel silently in a background tab until they end or the user opens it', async ({ app, page }) => {
      test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
      const mediaUrl = `https://www.twitch.tv/${CHANNEL.login}`
      await prepareTwitchYtDlp(app, page, mediaUrl, { live: true })
      const live = id => ({ [CHANNEL.id]: twitchUser(CHANNEL, { stream: id ? { id, title: 'Going live', previewImageURL: 'https://twitch.example.test/live.jpg' } : null }) })
      await mockTwitch(page, live('stream-1'))
      // The main process checks, so it answers its own requests
      const setMainUsers = value => app.electronApp.evaluate((_, value) => { globalThis.twitchUsers = value }, value)
      await setMainUsers(live('stream-1'))
      await app.electronApp.evaluate(({ net }) => {
        const fetch = net.fetch
        net.fetch = async (url, options) => {
          if (String(url) === 'https://gql.twitch.tv/gql') {
            const ids = JSON.parse(options.body).variables.ids
            return Response.json({ data: { users: ids.map(id => globalThis.twitchUsers[id] ?? null) } })
          }
          return fetch(url, options)
        }
      })
      // A change of the channels checks again right away
      const checkAgain = name => page.evaluate(channel => window.$store.dispatch('updateFollowedChannels', [channel]), { ...followed(CHANNEL), name })
      const backgroundVideo = page.locator('.tabContent[aria-hidden="true"] video')
      const plays = () => backgroundVideo.evaluate(video => video.currentTime > 0 && video.played.length > 0).catch(() => false)
      // The volume that plays, under the one the controls show
      const volumes = () => backgroundVideo.evaluate(video => [Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume').get.call(video), video.volume])
      const tabs = page.locator('.tab[data-tab-id]')
      const startTabId = await page.locator(activeTab).getAttribute('data-tab-id')

      // With notifications off, choosing the channel checks for its streams
      await page.evaluate(id => window.$store.dispatch('updateTwitchAutoplayLiveChannels', [id]), CHANNEL.id)
      await expect.poll(plays, { timeout: 60_000 }).toBe(true)
      expect(await volumes()).toEqual([0, 1])
      // A reached wellbeing limit pauses only what the user watches
      await page.evaluate(() => window.$store.commit('requestWellbeingPause'))
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve))))
      expect(await backgroundVideo.evaluate(video => video.paused)).toBe(false)
      // The user's tab stays in front, and nothing announces the stream
      expect(await page.locator(activeTab).getAttribute('data-tab-id')).toBe(startTabId)
      await expect(tabs).toHaveCount(2)
      expect(await page.evaluate(async () => (await window.ftElectron.notificationHistory.list()).length)).toBe(0)

      // The tab closes once the stream ended
      await setMainUsers(live(null))
      await checkAgain('Streamer ended')
      await expect(tabs).toHaveCount(1)
      await expect(backgroundVideo).toHaveCount(0)

      // Opening the tab of the next stream makes it the user's, with sound
      await setMainUsers(live('stream-2'))
      await checkAgain('Streamer again')
      await expect.poll(plays, { timeout: 60_000 }).toBe(true)
      const streamTabId = await page.locator('.tabContent[aria-hidden="true"]:has(video)').getAttribute('data-tab-id')
      await page.locator(`.tab[data-tab-id="${streamTabId}"]`).click()
      const video = await waitForPlayback(page)
      await expect.poll(() => video.evaluate(element => Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume').get.call(element))).toBe(1)
      await expect(page).not.toHaveURL(/liveAutoplay/)
      // The options of the Following button turn it off
      await page.locator(activeTab).getByRole('button', { name: 'Follow settings' }).click()
      await expectProfileDropdownSettled(page.locator('.profileDropdown'))
      const toggle = page.locator('.profileDropdown').getByRole('checkbox', { name: 'Play live streams automatically' })
      await expect(toggle).toBeChecked()
      await page.locator('.profileDropdown label.switch-label').click()
      await expect(toggle).not.toBeChecked()
      expect(await page.evaluate(() => window.$store.getters.getTwitchAutoplayLiveChannels)).toEqual([])
      await page.keyboard.press('Escape')
      await expect(page.locator('.profileDropdown')).toHaveCount(0)
      // Nor does the app close it once its stream ends. The check that plays
      // another channel's stream has handled the ended one before.
      await setMainUsers({ ...live(null), [OTHER_CHANNEL.id]: twitchUser(OTHER_CHANNEL, { stream: { id: 'other-1', title: 'Other live' } }) })
      await page.evaluate(channels => window.$store.dispatch('updateFollowedChannels', channels), [followed(CHANNEL), followed(OTHER_CHANNEL)])
      await page.evaluate(ids => window.$store.dispatch('updateTwitchAutoplayLiveChannels', ids), [CHANNEL.id, OTHER_CHANNEL.id])
      await expect(tabs).toHaveCount(3)
      await expect(page.locator(activeTab).locator('video')).toHaveCount(1)
      expect(await page.locator(activeTab).getAttribute('data-tab-id')).toBe(streamTabId)
    })
  })

  test('searches Twitch for channels and videos, and follows a channel from the results', async ({ page }) => {
    await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL), [OTHER_CHANNEL.id]: twitchUser(OTHER_CHANNEL) })
    await page.locator(sel.searchInput).fill('stream')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page).toHaveURL(/#\/search\/stream/)
    await page.getByRole('combobox', { name: 'Platform' }).click()
    await page.getByRole('option', { name: 'Twitch' }).click()
    // Videos come first
    await expect(page.locator('.platformSearch .ft-list-item .h3Title')).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])
    await chooseSearchType(page, 'Channels')
    const result = page.locator('.platformSearch .ft-list-channel')
    await expect(result).toHaveCount(1)
    await expect(result.locator('.h3Title')).toHaveText('Streamer')
    await result.getByRole('button', { name: 'Follow', exact: true }).click()
    await expect(result.getByRole('button', { name: 'Following' })).toBeVisible()
    expect(await page.evaluate(() => window.$store.getters.getFollowedChannels)).toEqual([followed(CHANNEL)])

    // The platform and type stay selected for the next search
    await page.locator(sel.searchInput).fill('other')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.getByRole('combobox', { name: 'Platform' })).toContainText('Twitch')
    await expect(result.locator('.h3Title')).toHaveText('Other')

    // YouTube's search links search YouTube, and so does the next search from their results
    await page.locator(sel.searchInput).fill('https://www.youtube.com/results?search_query=example')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page).toHaveURL(/#\/search\/example/)
    await expect(page.getByRole('combobox', { name: 'Platform' })).toContainText('YouTube')
    await page.locator(sel.searchInput).fill('other')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page).toHaveURL(/#\/search\/other\?.*platform=youtube/)

    // Channel addresses open the channel page instead of playing the live stream
    await page.locator(sel.searchInput).fill('https://www.twitch.tv/other')
    await page.locator(sel.searchInput).press('Enter')
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.fullPath))
      .toBe('/external-channel?platform=twitch&id=other')
    await expect(page.locator('.channelHeader .channelName')).toHaveText('Other')
  })

  test('follows, pins and copies a Twitch channel from its context menu', async ({ app, page }) => {
    await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL) })
    await page.locator(sel.searchInput).fill('stream')
    await page.locator(sel.searchInput).press('Enter')
    await page.getByRole('combobox', { name: 'Platform' }).click()
    await page.getByRole('option', { name: 'Twitch' }).click()
    await chooseSearchType(page, 'Channels')
    const title = page.locator('.platformSearch .ft-list-channel .title')
    await expect(title).toHaveText('Streamer')
    const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
    const readClipboard = () => app.electronApp.evaluate(({ clipboard }) => clipboard.readText())
    const pin = { id: `twitch:${CHANNEL.id}`, platform: 'twitch', channelId: CHANNEL.id, name: CHANNEL.name, thumbnail: AVATAR, url: `https://www.twitch.tv/${CHANNEL.login}` }

    // Without the channel followed or pinned, the link loads the channel's address
    await title.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Copy Link', exact: true }).click()
    await expect.poll(readClipboard).toBe(pin.url)

    await title.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Follow', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFollowedChannels)).toEqual([followed(CHANNEL)])

    await title.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Pin to Navigation', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getPinnedChannels)).toEqual([pin])
    const pinned = page.locator(`.sideNav .pinnedChannels a[href="#/external-channel?platform=twitch&id=${CHANNEL.id}"]`)
    await expect(pinned).toHaveAttribute('title', CHANNEL.name)

    await pinned.click({ button: 'right' })
    await expect(menu.getByRole('menuitem', { name: 'Unfollow', exact: true })).toBeVisible()
    await menu.getByRole('menuitem', { name: 'Unpin from Navigation', exact: true }).click()
    await expect(pinned).toHaveCount(0)
    expect(await page.evaluate(() => window.$store.getters.getPinnedChannels)).toEqual([])

    await title.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Unfollow', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFollowedChannels)).toEqual([])

    // Like YouTube channels, hidden channels leave the results, and so do their videos
    await title.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Hide channel', exact: true }).click()
    await expect(title).toHaveCount(0)
    expect(await page.evaluate(() => window.$store.getters.getChannelsHiddenParsed)).toEqual([expect.objectContaining({
      name: `twitch:${CHANNEL.id}`,
      preferredName: CHANNEL.name,
      iconHref: `/external-channel?platform=twitch&id=${CHANNEL.id}`
    })])
    await page.evaluate(() => window.$store.dispatch('updateChannelsHidden', '[]'))
    await chooseSearchType(page, 'Videos')
    const videos = page.locator('.platformSearch .ft-list-item')
    await expect(videos).toHaveCount(2)
    await videos.first().locator('.h3Title').click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Hide channel', exact: true }).click()
    await expect(videos).toHaveCount(0)
    expect(await page.evaluate(key => window.$store.getters.getChannelsHiddenNames.has(key), `twitch:${CHANNEL.id}`)).toBe(true)
  })

  test('offers the menu actions of YouTube videos for a Twitch video that was never opened', async ({ app, page }) => {
    const folder = path.join(app.userDataDir, 'thumbnails')
    await mkdir(folder)
    await app.electronApp.evaluate(({ dialog, shell }, folder) => {
      // The first save asks for the folder.
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
      globalThis.openedUrls = []
      shell.openExternal = async url => { globalThis.openedUrls.push(url) }
    }, folder)
    await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL) })
    await page.evaluate(() => window.$store.dispatch('updateEnableThumbnailSaving', true))
    await page.locator(sel.searchInput).fill('stream')
    await page.locator(sel.searchInput).press('Enter')
    await page.getByRole('combobox', { name: 'Platform' }).click()
    await page.getByRole('option', { name: 'Twitch' }).click()
    const videos = page.locator('.platformSearch .ft-list-item')
    await expect(videos).toHaveCount(2)
    const newest = videos.filter({ hasText: 'Streamer newest VOD' })
    const url = `https://www.twitch.tv/videos/${CHANNEL.id}2`
    const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
    const choose = async name => {
      await newest.locator('.h3Title').click({ button: 'right' })
      await menu.getByRole('menuitem', { name, exact: true }).click()
    }

    await choose('Mark As Fully Watched')
    await expect.poll(() => externalHistoryEntry(page, url)).toMatchObject({ watchProgress: 3725, lengthSeconds: 3725, isWatched: true })
    await newest.locator('.h3Title').click({ button: 'right' })
    await expect(menu.getByRole('menuitem', { name: 'Unmark As Watched' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Mark As Fully Watched' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await choose('Save Thumbnail')
    await expect(page.locator('.toast', { hasText: 'Saved thumbnail' })).toBeVisible()
    expect(await readdir(folder)).toEqual(['Streamer - Streamer newest VOD [twitch.tv-videos-10012].jpg'])

    await choose('Open Channel on Twitch')
    await expect.poll(() => app.electronApp.evaluate(() => globalThis.openedUrls)).toEqual([`https://www.twitch.tv/${CHANNEL.login}`])

    await choose('Hide Video')
    await expect(newest).toHaveCount(0)
    await expect(videos).toHaveCount(1)

    // Followed channels' feeds leave it out too, until it is shown again
    await page.evaluate(channels => window.$store.dispatch('updateFollowedChannels', channels), [followed(CHANNEL)])
    await goTo(page, 'subscriptions')
    await page.locator('[data-platforms-tab]').click()
    const titles = page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')
    await expect(titles).toHaveText(['Streamer older VOD'])
    await page.evaluate(() => window.$store.dispatch('updateVideosHidden', '[]'))
    await expect(titles).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])
  })

  test('browses Twitch, searches it for categories and opens a category with its live streams', async ({ page }) => {
    const chess = { slug: 'chess', displayName: 'Chess', viewersCount: 1200, boxArtURL: 'https://twitch.example.test/chess.jpg' }
    const streamOf = ({ id, login, name }) => ({
      node: {
        id: `${id}9`,
        title: `${name} live`,
        createdAt: new Date(now - 600000).toISOString(),
        viewersCount: 42,
        previewImageURL: 'https://twitch.example.test/live.jpg',
        broadcaster: { id, login, displayName: name, profileImageURL: AVATAR }
      }
    })
    const streamOptions = []
    await page.route('https://twitch.example.test/**', route => route.fulfill({ path: THUMBNAIL_PATH }))
    await page.route('https://gql.twitch.tv/gql', route => {
      const { query, variables } = route.request().postDataJSON()
      if (query.includes('index: GAME')) {
        return route.fulfill({ json: { data: { searchFor: { games: { cursor: null, items: variables.query === 'chess' ? [chess] : [] } } } } })
      }
      if (query.includes('game(slug') && query.includes('clips(')) {
        const clip = { slug: 'chess-clip', title: 'Chess clip', createdAt: new Date(now - 600000).toISOString(), durationSeconds: 30, thumbnailURL: 'https://twitch.example.test/clip.jpg', broadcaster: { id: OTHER_CHANNEL.id, login: OTHER_CHANNEL.login, displayName: OTHER_CHANNEL.name } }
        return route.fulfill({ json: { data: { game: { ...chess, clips: { edges: [{ node: clip }] } } } } })
      }
      if (query.includes('game(slug')) {
        streamOptions.push(variables.options)
        return route.fulfill({ json: { data: { game: variables.slug === 'chess' ? { ...chess, streams: { edges: [streamOf(OTHER_CHANNEL)] } } : null } } })
      }
      return route.fulfill({ json: { data: { games: { edges: [{ node: chess }] }, streams: { edges: [streamOf(CHANNEL)] } } } })
    })

    await goTo(page, 'twitch')
    const results = page.locator(`${activeTab} [role="tabpanel"] .ft-list-item .h3Title`)
    await expect(results).toHaveText(['Chess'])
    await page.getByRole('tab', { name: 'Channels' }).click()
    await expect(results).toHaveText(['Streamer live'])

    // A search lists matching categories on their tab, and back returns to the search
    const search = page.getByRole('searchbox', { name: 'Search Twitch' })
    await search.fill('chess')
    await search.press('Enter')
    await page.getByRole('tab', { name: 'Categories' }).click()
    await expect(page.locator(`${activeTab} .platformSearch .ft-list-item .h3Title`)).toHaveText(['Chess'])
    await page.locator(`${activeTab} .platformSearch .ft-list-item .title`).click()
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.fullPath))
      .toBe('/external-category?platform=twitch&id=chess')
    await expect(page.locator(`${activeTab} .channelHeader .channelName`)).toHaveText('Chess')
    await expect(page.locator(`${activeTab} .ft-list-item .h3Title`)).toHaveText(['Other live'])

    // Several languages filter the streams together, and stay in the address
    const languages = page.locator(activeTab).getByRole('combobox', { name: 'Language' })
    await languages.click()
    await page.getByRole('option', { name: 'German' }).click()
    await page.getByRole('option', { name: 'French' }).click()
    await expect(page.getByRole('listbox')).toBeVisible()
    await expect.poll(() => streamOptions.at(-1)).toEqual({ sort: 'VIEWER_COUNT', broadcasterLanguages: ['FR', 'DE'] })
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.fullPath))
      .toBe('/external-category?platform=twitch&id=chess&language=fr&language=de')
    await expect(page.locator(`${activeTab} .ft-list-item .h3Title`)).toHaveText(['Other live'])
    // All languages clears the others
    await page.getByRole('option', { name: 'All languages' }).click()
    await expect.poll(() => streamOptions.at(-1)).toEqual({ sort: 'VIEWER_COUNT' })
    await page.keyboard.press('Escape')

    // The other tabs list the category's videos and clips
    await page.locator(activeTab).getByRole('tab', { name: 'Clips' }).click()
    await expect(page.locator(`${activeTab} .ft-list-item .h3Title`)).toHaveText(['Chess clip'])
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.fullPath))
      .toBe('/external-category?platform=twitch&id=chess&tab=clips')
    await page.locator(sel.backButton).click()
    await expect(search).toHaveValue('chess')
    await expect(page.locator(`${activeTab} .platformSearch .ft-list-item .h3Title`)).toHaveText(['Chess'])

    // Emptying the search shows the most watched categories again
    await search.fill('')
    await expect(page.locator(`${activeTab} .platformSearch`)).toHaveCount(0)
    await expect(results).toHaveText(['Chess'])
  })

  test('finds and follows a Kick channel, lists its stream and broadcasts, and offers what Kick notifies about', async ({ page }) => {
    const videoId = index => `${index}1234567-89ab-4def-8123-456789abcdef`
    const user = { username: 'Kicker', profile_pic: 'https://kick.example.test/avatar.jpg', profilePic: 'https://kick.example.test/avatar.jpg' }
    const fulfill = json => route => route.fulfill({ json })
    await page.route(url => url.hostname === 'kick.example.test' || url.pathname.endsWith('/thumbnail.jpeg'), route => route.fulfill({ path: THUMBNAIL_PATH }))
    await page.route('https://kick.com/api/search?*', fulfill({ channels: [{ slug: 'kicker', user }], categories: [] }))
    await page.route('https://kick.com/api/v2/channels/kicker', fulfill({
      id: 1001,
      slug: 'kicker',
      user,
      followers_count: '12',
      livestream: { id: 5001, session_title: 'Kicker live', is_live: true, start_time: new Date(now - 600000).toISOString(), viewer_count: 42 }
    }))
    const video = (index, title, isLive) => ({ id: videoId(index), title, is_live: isLive, status: 'public', duration: 60, start_time: new Date(now - index * 3600000).toISOString(), thumbnail: { src: 'https://kick.example.test/video.jpg' } })
    await page.route('https://web.kick.com/api/v1/channels/1001/videos', fulfill({ data: [video(1, 'Kicker live', true), video(2, 'Kicker broadcast', false)] }))
    await page.route('https://web.kick.com/api/v1/channels/1001/clips?*', fulfill({
      data: { clips: [{ id: 'clip_01', title: 'Kicker clip', duration: 30, created_at: new Date(now).toISOString(), thumbnail_url: 'https://kick.example.test/clip.jpg', views_count: 3 }], cursor: '' }
    }))

    await page.locator(sel.searchInput).fill('kicker')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page).toHaveURL(/#\/search\/kicker/)
    await page.getByRole('combobox', { name: 'Platform' }).click()
    await page.getByRole('option', { name: 'Kick', exact: true }).click()
    const result = page.locator('.platformSearch .ft-list-channel')
    await expect(result.locator('.title')).toHaveText('Kicker')
    await result.locator('.title').click()
    const titles = page.locator(`${activeTab} .ft-list-item .h3Title`)
    // The recording of the running stream isn't listed besides it
    await expect(titles).toHaveText(['Kicker live', 'Kicker broadcast'])
    await page.locator(activeTab).getByRole('tab', { name: 'Clips' }).click()
    await expect(titles).toHaveText(['Kicker clip'])

    const actions = page.locator(`${activeTab} .channelActions`)
    await actions.getByRole('button', { name: 'Follow', exact: true }).click()
    await actions.getByRole('button', { name: 'Follow settings' }).click()
    const dropdown = page.locator('.profileDropdown')
    await expectProfileDropdownSettled(dropdown)
    // The feed has no clips of Kick, so there are none to notify about
    await expect(dropdown.getByRole('checkbox', { name: 'Videos' })).toBeVisible()
    await expect(dropdown.getByRole('checkbox', { name: 'Clips' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await goTo(page, 'subscriptions')
    await page.locator('[data-platforms-tab]').click()
    const panel = page.locator('#subscriptionsPanel')
    await expect(panel.locator('[data-platform-section="live"] .h3Title')).toHaveText(['Kicker live'])
    await expect(panel.locator('[data-platform-section="videos"] .h3Title')).toHaveText(['Kicker broadcast'])
    await expect(panel.locator('[data-platform-section="clips"]')).toHaveCount(0)
  })

  test.describe('with followed Twitch channels', () => {
    const GONE_CHANNEL = { id: '1003', login: 'gone', name: 'Gone', avatar: AVATAR }
    test.use({ seed: { settings: { ...SETTINGS, followedChannels: [followed(OTHER_CHANNEL), followed(CHANNEL), followed(GONE_CHANNEL)] } } })

    test('lists the followed channels on the Twitch page, the live ones first', async ({ page }) => {
      const liveStream = { id: 'stream-1', title: 'Live right now', createdAt: new Date(now - 600000).toISOString(), viewersCount: 42, previewImageURL: 'https://twitch.example.test/live.jpg' }
      // Twitch no longer knows the third channel
      const requests = await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL, { stream: liveStream }), [OTHER_CHANNEL.id]: twitchUser(OTHER_CHANNEL) })
      await goTo(page, 'twitch')
      await page.getByRole('tab', { name: 'Following' }).click()
      await expect(page.locator(`${activeTab} [data-twitch-following="live"] .h3Title`)).toHaveText(['Live right now'])
      await expect(page.locator(`${activeTab} [data-twitch-following="offline"] .h3Title`)).toHaveText(['Gone', 'Other'])
      expect(requests.some(variables => variables.ids?.length === 3)).toBe(true)

      // A search covers all of Twitch, so it moves on to the channels
      const search = page.getByRole('searchbox', { name: 'Search Twitch' })
      await search.fill('Other')
      await search.press('Enter')
      await expect(page.getByRole('tab', { name: 'Channels' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator(`${activeTab} .platformSearch .ft-list-item .h3Title`)).toHaveText(['Other'])

      // Going back to the followed channels clears it
      await page.getByRole('tab', { name: 'Following' }).click()
      await expect(search).toHaveValue('')
      await expect(page.locator(`${activeTab} [data-twitch-following="live"] .h3Title`)).toHaveText(['Live right now'])
    })
  })

  test.describe('with a followed channel and every YouTube feed hidden', () => {
    test.use({
      seed: {
        settings: {
          ...SETTINGS,
          followedChannels: [followed(CHANNEL)],
          enableRssFeeds: true,
          hideSubscriptionsVideos: true,
          hideSubscriptionsShorts: true,
          hideSubscriptionsLive: true,
          hideSubscriptionsCommunity: true
        }
      }
    })

    test('refreshes the followed channels from the combined New feed without followed RSS feeds', async ({ page }) => {
      const requests = await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL) })
      await goTo(page, 'subscriptions')
      await page.locator('[data-subscription-feed-tab="all"]').click()
      const header = page.locator('.subscriptionsHeader')
      // The tab opens on startup, before the Twitch API is mocked, so only later requests count
      const refresh = header.getByRole('button', { name: /^Refresh / })
      await expect(refresh).toBeEnabled()
      const requestCount = requests.length
      await refresh.click()
      await expect.poll(() => requests.slice(requestCount)).toEqual([{ ids: [CHANNEL.id] }])
    })
  })

  test.describe('with a followed PeerTube channel', () => {
    test.use({ seed: { settings: { ...SETTINGS, followedChannels: [{ platform: 'peertube', id: 'makers@peertube.example.test', name: 'Makers', url: 'https://peertube.example.test/video-channels/makers' }] } } })

    test('keeps loading channel pages while the end of the list stays in view, and keeps them for going back', async ({ page }) => {
      const apiRequests = []
      await page.route('https://peertube.example.test/**', (route) => {
        const url = new URL(route.request().url())
        if (url.pathname.startsWith('/lazy-static/')) return route.fulfill({ path: THUMBNAIL_PATH })
        apiRequests.push(url.pathname)
        if (url.pathname === '/api/v1/video-channels/makers') {
          return route.fulfill({ json: { name: 'makers', host: 'peertube.example.test', displayName: 'Makers', url: 'https://peertube.example.test/video-channels/makers' } })
        }
        if (url.pathname === '/api/v1/video-channels/makers/videos') {
          // Three pages of one video each, too short to move the end of the list out of view
          const count = Number(url.searchParams.get('count'))
          const index = Number(url.searchParams.get('start')) / count
          const uuid = `00000000-0000-4000-8000-00000000000${index}`
          return route.fulfill({
            json: {
              total: 3 * count,
              data: [{
                uuid,
                name: `Makers video ${index + 1}`,
                url: `https://peertube.example.test/w/${uuid}`,
                publishedAt: new Date(now - (index + 1) * 3600000).toISOString(),
                duration: 125,
                thumbnailPath: '/lazy-static/thumbnails/video.jpg',
                channel: { name: 'makers', host: 'peertube.example.test', displayName: 'Makers' }
              }]
            }
          })
        }
        return route.fulfill({ status: 404, json: {} })
      })
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      await page.locator('#subscriptionsPanel .ft-list-item', { hasText: 'Makers video 1' }).locator('.channelName').click()
      await expect(page.locator('.channelHeader .channelName')).toHaveText('Makers')
      await expect(page.locator('.ft-list-item .h3Title')).toHaveText(['Makers video 1', 'Makers video 2', 'Makers video 3'])
      await expect(page.locator('.ft-auto-load-next-page-wrapper')).toHaveCount(0)

      // Going back to the channel shows the pages it loaded, without loading them again
      const requestCount = apiRequests.length
      await page.locator(sel.backButton).click()
      await expect(page.locator('#subscriptionsPanel')).toBeVisible()
      await page.locator(sel.forwardButton).click()
      await expect(page.locator('.channelHeader .channelName')).toHaveText('Makers')
      await expect(page.locator('.ft-list-item .h3Title')).toHaveText(['Makers video 1', 'Makers video 2', 'Makers video 3'])
      expect(apiRequests).toHaveLength(requestCount)

      // Reloading the tab loads it again
      await page.evaluate(() => window.$store.dispatch('reloadTab', window.$store.getters.getPresentedTabId))
      await expect.poll(() => apiRequests.slice(requestCount)).toContain('/api/v1/video-channels/makers')
      await expect(page.locator('.ft-list-item .h3Title')).toHaveText(['Makers video 1', 'Makers video 2', 'Makers video 3'])
    })
    test('keeps the reloaded channel, not the pages of the one it replaced', async ({ page }) => {
      let version = 'Old'
      let finishOldPage = null
      await page.route('https://peertube.example.test/**', (route) => {
        const url = new URL(route.request().url())
        if (url.pathname.startsWith('/lazy-static/')) return route.fulfill({ path: THUMBNAIL_PATH })
        if (url.pathname === '/api/v1/video-channels/makers') {
          return route.fulfill({ json: { name: 'makers', host: 'peertube.example.test', displayName: 'Makers', url: 'https://peertube.example.test/video-channels/makers' } })
        }
        if (url.pathname === '/api/v1/video-channels/makers/videos') {
          const count = Number(url.searchParams.get('count'))
          const index = Number(url.searchParams.get('start')) / count
          const uuid = `00000000-0000-4000-8000-00000000000${index}`
          const json = {
            total: 3 * count,
            data: [{
              uuid,
              name: `${version} video ${index + 1}`,
              url: `https://peertube.example.test/w/${uuid}`,
              publishedAt: new Date(now - (index + 1) * 3600000).toISOString(),
              duration: 125,
              thumbnailPath: '/lazy-static/thumbnails/video.jpg',
              channel: { name: 'makers', host: 'peertube.example.test', displayName: 'Makers' }
            }]
          }
          // The last page of the first load answers after the tab reloads
          if (version === 'Old' && index === 2 && !url.searchParams.has('isLive')) {
            finishOldPage = () => route.fulfill({ json })
            return
          }
          return route.fulfill({ json })
        }
        return route.fulfill({ status: 404, json: {} })
      })
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      await page.locator('#subscriptionsPanel .ft-list-item', { hasText: 'Old video 1' }).locator('.channelName').click()
      await expect(page.locator('.ft-list-item .h3Title')).toHaveText(['Old video 1', 'Old video 2'])
      await expect.poll(() => finishOldPage !== null).toBe(true)

      version = 'New'
      await page.evaluate(() => window.$store.dispatch('reloadTab', window.$store.getters.getPresentedTabId))
      const titles = ['New video 1', 'New video 2', 'New video 3']
      await expect(page.locator('.ft-list-item .h3Title')).toHaveText(titles)
      const oldPageFinished = page.waitForEvent('requestfinished', request => new URL(request.url()).searchParams.get('start') === '40' && request.response() !== null)
      await finishOldPage()
      await oldPageFinished
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve))))

      await page.locator(sel.backButton).click()
      await expect(page.locator('#subscriptionsPanel')).toBeVisible()
      await page.locator(sel.forwardButton).click()
      await expect(page.locator('.channelHeader .channelName')).toHaveText('Makers')
      await expect(page.locator('.ft-list-item .h3Title')).toHaveText(titles)
    })
  })

  test.describe('with a followed Twitch channel and a PeerTube instance', () => {
    test.use({ seed: { settings: { ...SETTINGS, followedChannels: [followed(CHANNEL)] } } })

    test('follows a PeerTube channel by its address and filters the feed by platform', async ({ page }) => {
      const video = (uuid, name, hoursAgo) => ({
        uuid,
        name,
        url: `https://peertube.example.test/w/${uuid}`,
        publishedAt: new Date(now - hoursAgo * 3600000).toISOString(),
        duration: 125,
        views: 7,
        thumbnailPath: '/lazy-static/thumbnails/video.jpg',
        channel: { name: 'makers', host: 'peertube.example.test', displayName: 'Makers' }
      })
      const peerTubeRequests = []
      let failingVideoRequests = 0
      await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL) })
      await page.route('https://peertube.example.test/**', (route) => {
        const url = new URL(route.request().url())
        peerTubeRequests.push(url.pathname)
        if (url.pathname === '/api/v1/video-channels/makers/videos' && failingVideoRequests > 0) {
          failingVideoRequests--
          return route.fulfill({ status: 500, json: {} })
        }
        if (url.pathname.startsWith('/lazy-static/')) return route.fulfill({ path: THUMBNAIL_PATH })
        if (url.pathname === '/api/v1/video-channels/makers') {
          return route.fulfill({ json: { name: 'makers', host: 'peertube.example.test', displayName: 'Makers', url: 'https://peertube.example.test/video-channels/makers', followersCount: 950, avatars: [{ path: '/lazy-static/avatars/makers.jpg', width: 120 }] } })
        }
        if (url.pathname === '/api/v1/video-channels/makers/videos') {
          return route.fulfill({ json: { total: 2, data: [video('9c9de5e8-0a1e-484a-b099-e80766180a6d', 'Makers newest video', 2), video('1d0c6b9e-5d4f-4b5e-8b0e-1c2d3e4f5a6b', 'Makers older video', 50)] } })
        }
        return route.fulfill({ status: 404, json: {} })
      })
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const titles = page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')
      await expect(titles).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])

      await goTo(page, 'subscribedchannels')
      // Choosing a platform lists only its channels
      await page.getByRole('combobox', { name: 'Platform' }).click()
      await page.getByRole('option', { name: 'Twitch' }).click()
      const rows = page.locator('#subscribedChannelsList .channel')
      await expect(rows).toHaveCount(1)
      // Opened on the empty YouTube list
      const input = page.getByRole('searchbox', { name: 'Search Channels' })
      await input.fill('https://peertube.example.test/c/makers/videos')
      await input.press('Enter')
      // The list switches to the platform of a channel added on another one
      await expect(page.getByRole('combobox', { name: 'Platform' })).toContainText('PeerTube')
      await expect(rows).toHaveCount(1)
      await expect(rows).toContainText('Makers')
      await page.getByRole('combobox', { name: 'Platform' }).click()
      await page.getByRole('option', { name: 'All platforms' }).click()
      await expect(rows.locator('.channelName')).toHaveText(['Makers', 'Streamer'])
      await page.locator(sel.backButton).click()

      // Both platforms in one feed, newest first
      await expect(titles).toHaveText(['Streamer newest VOD', 'Makers newest video', 'Makers older video', 'Streamer older VOD'])
      await page.getByRole('combobox', { name: 'Platform' }).click()
      await page.getByRole('option', { name: 'PeerTube' }).click()
      await expect(titles).toHaveText(['Makers newest video', 'Makers older video'])

      // A refresh loads each platform the way it can
      const requestCount = peerTubeRequests.length
      await page.getByRole('button', { name: /Refresh Platforms/ }).click()
      await expect.poll(() => peerTubeRequests.slice(requestCount)).toContain('/api/v1/video-channels/makers/videos')

      // The channel's first page fails once, and loads when tried again
      failingVideoRequests = 1
      await page.locator('#subscriptionsPanel .ft-list-item', { hasText: 'Makers newest video' }).locator('.channelName').click()
      await expect.poll(() => page.evaluate(() => {
        const { path, query } = window.$router.currentRoute.value
        return { path, query }
      })).toEqual({ path: '/external-channel', query: { platform: 'peertube', id: 'makers@peertube.example.test' } })
      await expect(page.locator('.channelHeader .channelName')).toHaveText('Makers')
      await expect(page.locator('.channelMeta')).toContainText('950 followers')
      await expect(page.getByText('This page could not be loaded from PeerTube.')).toBeVisible()
      await page.getByRole('button', { name: 'Retry' }).click()
      await expect(page.locator('.ft-list-item .h3Title')).toHaveText(['Makers newest video', 'Makers older video'])

      // The tabbed view has a tab for each kind of item the shown platforms have
      await page.locator(sel.backButton).click()
      const header = page.locator('.subscriptionsHeader')
      await header.getByRole('button', { name: 'Show tabbed view' }).click()
      const tabs = page.getByRole('tablist', { name: 'Platform content tabs' }).getByRole('tab')
      await expect(tabs).toHaveText(['Videos', 'Live'])
      const shown = page.locator('#subscriptionsPanel .ft-list-item .h3Title')
      await expect(shown).toHaveText(['Makers newest video', 'Makers older video'])
      await page.getByRole('combobox', { name: 'Platform' }).click()
      await page.getByRole('option', { name: 'All platforms' }).click()
      await expect(tabs).toHaveText(['Videos', 'Live', 'Clips'])
      await tabs.filter({ hasText: 'Clips' }).click()
      await expect(shown).toHaveText(['Streamer clip'])
      await expect(page.locator('#subscriptionsPanel [data-platform-section] > h3')).toHaveCount(0)
      await header.getByRole('button', { name: 'Show combined view' }).click()
      await expect(page.locator('#subscriptionsPanel [data-platform-section] > h3')).toHaveText(['Videos', 'Clips'])

      // Channels on a platform the user stops using leave the feed and the
      // channels page, but stay saved for when they use it again
      await page.evaluate(() => window.$store.dispatch('updateDisabledPlatforms', ['twitch']))
      await expect(page.locator('#subscriptionsPanel [data-platform-section]')).toHaveAttribute('data-platform-section', 'videos')
      await expect(shown).toHaveText(['Makers newest video', 'Makers older video'])
      await goTo(page, 'subscribedchannels')
      await expect(rows.locator('.channelName')).toHaveText(['Makers'])
      await page.getByRole('combobox', { name: 'Platform' }).click()
      await expect(page.getByRole('option', { name: 'Twitch' })).toHaveCount(0)
      await page.keyboard.press('Escape')
      // Its channels can't be added either, and the hint names the platforms in use
      await page.getByRole('button', { name: 'Search Channels' }).click()
      await input.fill('https://www.twitch.tv/Other')
      await input.press('Enter')
      const hint = page.locator('.toast', { hasText: 'PeerTube' })
      await expect(hint).toBeVisible()
      await expect(hint).not.toContainText('Twitch')
      expect(await page.evaluate(() => window.$store.getters.getFollowedChannels.map(channel => channel.name))).toEqual(['Streamer', 'Makers'])

      await page.evaluate(() => window.$store.dispatch('updateDisabledPlatforms', []))
      await expect(rows.locator('.channelName')).toHaveText(['Makers', 'Streamer'])
    })
  })

  test.describe('with a followed PeerTube channel', () => {
    const MAKERS = { platform: 'peertube', id: 'makers@peertube.example.test', name: 'Makers', url: 'https://peertube.example.test/c/makers' }
    test.use({ seed: { settings: { ...SETTINGS, notificationMode: 'inApp', followedChannels: [MAKERS] } } })

    test('notifies about its uploads once the bell is on, and shows as many per day as its settings allow', async ({ page }) => {
      const channel = { name: 'makers', host: 'peertube.example.test', displayName: 'Makers', url: MAKERS.url }
      const videos = []
      const upload = (index, name, minutesAgo) => videos.unshift({
        uuid: `${index}c9de5e8-0a1e-484a-b099-e80766180a6d`,
        name,
        url: `https://peertube.example.test/w/${index}`,
        publishedAt: new Date(now - minutesAgo * 60000).toISOString(),
        duration: 125,
        channel
      })
      upload(1, 'Makers older video', 3000)
      await page.route('https://peertube.example.test/**', (route) => {
        const { pathname } = new URL(route.request().url())
        if (pathname === '/api/v1/video-channels/makers') return route.fulfill({ json: channel })
        if (pathname === '/api/v1/video-channels/makers/videos') return route.fulfill({ json: { total: videos.length, data: videos } })
        return route.fulfill({ status: 404, json: {} })
      })
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const items = page.locator('#subscriptionsPanel [data-platform-section="videos"] .ft-list-item')
      await expect(items.locator('.h3Title')).toHaveText(['Makers older video'])

      await items.locator('.channelName').click()
      const actions = page.locator(`${activeTab} .channelActions`)
      const bell = actions.getByRole('button', { name: 'Notify about new uploads' })
      await expect(bell).toHaveAttribute('aria-pressed', 'false')
      await bell.click()
      await expect(bell).toHaveAttribute('aria-pressed', 'true')
      await actions.getByRole('button', { name: 'Follow settings' }).click()
      const dropdown = page.locator('.profileDropdown')
      await expectProfileDropdownSettled(dropdown)
      await expect(dropdown.getByRole('checkbox', { name: 'Videos', exact: true })).toBeChecked()
      await dropdown.getByRole('group', { name: 'Videos per day' }).getByRole('button', { name: '1', exact: true }).click()
      await expect.poll(() => page.evaluate(() => window.$store.getters.getFollowedChannels)).toEqual([{ ...MAKERS, notifications: ['videos'], dailyVideoLimit: 1 }])
      await page.keyboard.press('Escape')

      upload(2, 'Makers second video', 0.02)
      upload(3, 'Makers third video', 0.01)
      await page.locator(sel.backButton).click()
      await page.getByRole('button', { name: /Refresh Platforms/ }).click()
      await expect(items.locator('.h3Title')).toHaveText(['Makers third video', 'Makers older video'])
      await expect(items.first()).toContainText('+1 more')
      // The limit only shortens the feed
      await expect.poll(() => page.evaluate(async () => (await window.ftElectron.notificationHistory.list())
        .map(({ title, body }) => `${title}: ${body}`).sort())).toEqual(['Makers: Makers second video', 'Makers: Makers third video'])
      // A hidden video leaves its place in the limit to the next one
      await page.evaluate(() => window.$store.dispatch('updateVideosHidden', JSON.stringify([{ videoId: 'https://peertube.example.test/w/3' }])))
      await expect(items.locator('.h3Title')).toHaveText(['Makers second video', 'Makers older video'])
    })
  })

  test.describe('with followed channels that fail to refresh', () => {
    const peertubeChannel = name => ({ platform: 'peertube', id: `${name.toLowerCase()}@peertube.example.test`, name, url: `https://peertube.example.test/video-channels/${name.toLowerCase()}` })
    test.use({
      seed: {
        settings: {
          ...SETTINGS,
          followedChannels: [peertubeChannel('Makers'), peertubeChannel('Bakers'), { platform: 'kick', id: 'renamed', name: 'Renamed', url: 'https://kick.com/renamed' }]
        }
      }
    })

    test('lists them with their reasons, and retries, hides, and unfollows them on their own', async ({ app, page }) => {
      const failing = new Set(['makers', 'bakers'])
      const requests = []
      await page.route('https://kick.com/**', route => route.fulfill({ status: 404, json: {} }))
      await page.route('https://peertube.example.test/**', (route) => {
        const name = new URL(route.request().url()).pathname.split('/')[4]
        requests.push(name)
        return failing.has(name) ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { total: 0, data: [] } })
      })
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()

      const box = page.locator('.channelErrors.hasErrors')
      const rows = box.getByRole('listitem')
      await expect(box.getByRole('status')).toHaveText('3 channels could not be refreshed.')
      // The channel that is gone needs a decision instead of a retry
      await expect(rows.locator('.channelName')).toHaveText(['Renamed', 'Bakers', 'Makers'])
      await expect(rows.nth(0)).toContainText('This channel does not exist')
      await expect(rows.nth(0).getByRole('button', { name: /^Retry/ })).toHaveCount(0)
      await expect(rows.nth(1)).toContainText('HTTP 503')
      await expect(rows.nth(1).getByRole('link')).toHaveAttribute('href', /external-channel\?platform=peertube/)
      await box.getByRole('button', { name: 'Copy technical details' }).click()
      await expect.poll(() => app.electronApp.evaluate(({ clipboard }) => clipboard.readText())).toContain('Makers (peertube:makers@peertube.example.test): request=platform feed; backend=PeerTube')

      // Only the retried channel loads, and the others keep their errors
      const lastRefresh = () => page.evaluate(() => localStorage.getItem('platformFeedLastRefresh'))
      const refreshedAt = await lastRefresh()
      failing.delete('bakers')
      requests.length = 0
      await box.getByRole('button', { name: 'Retry Bakers', exact: true }).click()
      await expect(rows.locator('.channelName')).toHaveText(['Renamed', 'Makers'])
      expect(new Set(requests)).toEqual(new Set(['bakers']))
      expect(await lastRefresh()).toBe(refreshedAt)

      requests.length = 0
      const hiddenSetting = () => page.evaluate(() => window.$store.getters.getFollowedChannels.find(channel => channel.name === 'Makers').showRefreshErrors)
      await box.getByRole('button', { name: 'Hide errors Makers', exact: true }).click()
      await expect(rows.locator('.channelName')).toHaveText(['Renamed'])
      expect(await hiddenSetting()).toBe(false)
      await page.locator('.toast', { hasText: 'Errors from Makers are hidden' }).click()
      await expect(rows.locator('.channelName')).toHaveText(['Renamed', 'Makers'])
      expect(await hiddenSetting()).toBeUndefined()
      // Changing what the box lists doesn't refresh the feed
      expect(requests).toEqual([])

      await rows.nth(0).getByRole('button', { name: 'Unfollow' }).click()
      await expect(rows.locator('.channelName')).toHaveText(['Makers'])

      await box.getByRole('button', { name: 'Close' }).click()
      await expect(box).toHaveCount(0)
      await expect(page.locator('#subscriptionsPanel')).toContainText('There is nothing here yet.')
    })
  })

  test.describe('with a followed channel and an auto refresh interval', () => {
    test.use({ seed: { settings: { ...SETTINGS, followedChannels: [followed(CHANNEL)], platformFeedAutoRefreshInterval: '1800000' } } })

    test('refreshes the feed on its auto refresh interval', async ({ page }) => {
      const users = { [CHANNEL.id]: twitchUser(CHANNEL) }
      await mockTwitch(page, users)
      await goTo(page, 'subscriptions')
      await page.locator('[data-platforms-tab]').click()
      const titles = page.locator('#subscriptionsPanel [data-platform-section="videos"] .h3Title')
      await expect(titles).toHaveText(['Streamer newest VOD', 'Streamer older VOD'])

      const header = page.locator('.subscriptionsHeader')
      const nextRefresh = () => page.evaluate(() => Number(localStorage.getItem('platformFeedNextAutoRefresh')))
      await expect.poll(nextRefresh).toBeGreaterThan(Date.now())
      await expect(header.locator('.nextAutoRefreshTimestamp')).toBeVisible()

      // The deadline passes, here through another window
      users[CHANNEL.id].videos.edges.unshift({ node: { id: '10019', title: 'Streamer brand new VOD', publishedAt: new Date().toISOString(), lengthSeconds: 90, previewThumbnailURL: 'https://twitch.example.test/vod.jpg' } })
      await page.evaluate(() => {
        localStorage.setItem('platformFeedNextAutoRefresh', String(Date.now() - 1000))
        window.dispatchEvent(new StorageEvent('storage', { key: 'platformFeedNextAutoRefresh' }))
      })
      await expect(titles).toHaveText(['Streamer brand new VOD', 'Streamer newest VOD', 'Streamer older VOD'])
      await expect.poll(nextRefresh).toBeGreaterThan(Date.now())

      // Turning it off stops the refreshes
      await page.evaluate(() => window.$store.dispatch('updatePlatformFeedAutoRefreshInterval', '0'))
      await expect.poll(nextRefresh).toBe(0)
    })
  })
})

test.describe('Channels followed with the Twitch account', () => {
  const ACCESS_TOKEN = 'e2etwitchaccesstoken0000000000'
  test.use({
    seed: {
      settings: {
        ...SETTINGS,
        twitchAccount: { accessToken: ACCESS_TOKEN, id: '42', login: 'exampleviewer', name: 'ExampleViewer', signInId: 'test-sign-in' },
        followedChannels: [followed(OTHER_CHANNEL)]
      }
    }
  })

  test('follow sync brings in what changed on Twitch and repeats follows made here', async ({ page }) => {
    await mockTwitch(page, { [CHANNEL.id]: twitchUser(CHANNEL), [OTHER_CHANNEL.id]: twitchUser(OTHER_CHANNEL) })
    let remote = [CHANNEL]
    await page.route(url => url.href.startsWith('https://api.twitch.tv/helix/channels/followed?'), route => {
      expect(route.request().headers().authorization).toBe(`Bearer ${ACCESS_TOKEN}`)
      route.fulfill({ json: { data: remote.map(({ id, login, name }) => ({ broadcaster_id: id, broadcaster_login: login, broadcaster_name: name })), pagination: {} } })
    })
    const mutations = []
    await page.route('https://gql.twitch.tv/gql', route => {
      const { query, variables } = route.request().postDataJSON()
      if (!query.startsWith('mutation')) return route.fallback()
      expect(route.request().headers().authorization).toBe(`OAuth ${ACCESS_TOKEN}`)
      const follow = !query.includes('unfollowUser(')
      mutations.push({ follow, id: variables.id })
      const result = { follow: { followedAt: new Date().toISOString() }, ...(follow ? { error: null } : {}) }
      return route.fulfill({ json: { data: { [follow ? 'followUser' : 'unfollowUser']: result } } })
    })
    const followedIds = () => page.evaluate(() => window.$store.getters.getFollowedChannels.map(channel => channel.id))

    // The first sync only adds the channels followed on Twitch
    const section = await goToSettingsSection(page, 'twitch-account')
    await expect(section.getByText('ExampleViewer', { exact: true })).toBeVisible()
    await section.locator('label.switch-label').filter({ hasText: 'Sync followed channels with Twitch' }).click()
    await expect.poll(followedIds).toEqual([OTHER_CHANNEL.id, CHANNEL.id])

    // Unfollowed on Twitch since, and the channel followed only here stays
    remote = [OTHER_CHANNEL]
    await section.getByRole('button', { name: 'Sync now', exact: true }).click()
    await expect.poll(followedIds).toEqual([OTHER_CHANNEL.id])
    expect(mutations).toEqual([])
    await page.locator('.settingsCloseButton').click()
    await expect(page.locator('.settingsWindow')).toBeHidden()

    await page.locator(sel.searchInput).fill('stream')
    await page.locator(sel.searchInput).press('Enter')
    await page.getByRole('combobox', { name: 'Platform' }).click()
    await page.getByRole('option', { name: 'Twitch' }).click()
    await chooseSearchType(page, 'Channels')
    const title = page.locator('.platformSearch .ft-list-channel .title')
    await expect(title).toHaveText('Streamer')
    const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
    await title.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Follow', exact: true }).click()
    await expect.poll(() => mutations).toEqual([{ follow: true, id: CHANNEL.id }])
    await title.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Unfollow', exact: true }).click()
    await expect.poll(() => mutations).toEqual([{ follow: true, id: CHANNEL.id }, { follow: false, id: CHANNEL.id }])
    // The next sync compares with Twitch as it is after these changes
    await expect.poll(() => page.evaluate(() => window.$store.getters.getTwitchAccountSyncState?.follows)).toEqual([OTHER_CHANNEL.id])
  })
})
