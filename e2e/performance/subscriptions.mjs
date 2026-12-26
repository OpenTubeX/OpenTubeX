import { expect, goTo, mainProfile } from '../helpers/app.mjs'
import { measureUntil } from './measure.mjs'

const now = Date.now()
const channelCount = 933
const videosPerChannel = 36

const profiles = [mainProfile(Array.from({ length: channelCount }, (_, channelIndex) => ({
  id: `UC${String(channelIndex).padStart(22, '0')}`,
  name: `Channel ${channelIndex}`,
  thumbnail: ''
})))]

const subscriptionCache = profiles[0].subscriptions.map((channel, channelIndex) => ({
  _id: channel.id,
  videos: Array.from({ length: videosPerChannel }, (_, videoIndex) => ({
    videoId: `video-${channelIndex}-${videoIndex}`,
    title: `Video ${channelIndex}-${videoIndex}`,
    author: channel.name,
    authorId: channel.id,
    published: now - (videoIndex * channelCount + channelIndex) * 3600000,
    viewCount: 1000,
    lengthSeconds: 120,
    liveNow: false,
    isUpcoming: false,
    isNewInSubscriptionFeed: true,
    type: 'video'
  })),
  videosTimestamp: new Date(now).toISOString(),
  shorts: [],
  shortsTimestamp: new Date(now).toISOString()
}))

export const largeSubscriptionsSeed = {
  settings: {
    fetchSubscriptionsAutomatically: false,
    hideSubscriptionsVideos: false,
    hideSubscriptionsShorts: true,
    hideSubscriptionsLive: true,
    hideSubscriptionsCommunity: true,
    showNewSubscriptionFeed: true,
    generalAutoLoadMorePaginatedItemsEnabled: false,
    reducedMotion: 'off',
    uiScale: 95,
    keepPlayingOnNavigation: false
  },
  profiles,
  subscriptionCache
}

const measureVideosSwitch = page => measureUntil(page, '[data-subscription-feed-tab="videos"]', () =>
  document.querySelector('[data-subscription-feed-tab="videos"][aria-selected="true"]') &&
  document.querySelector('#subscriptionsPanel:not(.newFeed) .ft-list-video'))

export async function runLargeSubscriptionsBenchmark(page) {
  await goTo(page, 'trending')
  await page.evaluate(() => localStorage.setItem('Subscriptions/currentTab', 'new'))
  await goTo(page, 'subscriptions')

  await expect(page.locator('#subscriptionsPanel.newFeed')).toBeVisible()
  const firstSwitch = await measureVideosSwitch(page)
  await expect(page.getByText('Video 0-0')).toBeVisible()

  await page.locator('[data-subscription-feed-tab="all"]').click()
  await expect(page.locator('#subscriptionsPanel.newFeed')).toBeVisible()
  const repeatedSwitch = await measureVideosSwitch(page)
  await expect(page.getByText('Video 0-0')).toBeVisible()

  return {
    firstSwitchElapsedMs: firstSwitch.elapsed,
    firstSwitchLongestFrameMs: firstSwitch.longestFrame,
    repeatedSwitchElapsedMs: repeatedSwitch.elapsed,
    repeatedSwitchLongestFrameMs: repeatedSwitch.longestFrame
  }
}
