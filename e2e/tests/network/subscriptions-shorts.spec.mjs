import { goTo, mainProfile } from '../../helpers/app.mjs'
import { test, expect } from '../../helpers/innertube.mjs'

const CHANNEL_ID = 'UCmlzNHg8QiWVutUyFOV2UdQ'

test.use({
  seed: {
    settings: {
      backendPreference: 'local',
      fetchSubscriptionsAutomatically: false,
      hideSubscriptionsVideos: true,
      hideSubscriptionsLive: true,
      hideSubscriptionsCommunity: true,
      useCustomShortsPlayer: true
    },
    profiles: [mainProfile([{ id: CHANNEL_ID, name: 'The Stock Pot', thumbnail: '' }])]
  }
})

test('subscription refresh uses YouTube selected Shorts thumbnails', async ({ page, innertube }) => {
  test.skip(innertube.replay, 'subscription refresh needs the real API')

  // The app takes the dates of Shorts missing from the RSS feed from their watch
  // pages, which YouTube's bot check withholds from CI. This test is about the
  // thumbnails, which still come from the real API.
  await page.route(/^https:\/\/www\.youtube\.com\/watch\?/, route => {
    const player = {
      videoDetails: { videoId: new URL(route.request().url()).searchParams.get('v') },
      microformat: { playerMicroformatRenderer: { publishDate: '2026-01-01T00:00:00-08:00' } }
    }
    return route.fulfill({ contentType: 'text/html', body: `<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>` })
  })

  await goTo(page, 'subscriptions')
  await page.locator('[data-subscription-feed-tab="shorts"]').click()

  const short = page.locator('.ft-list-video.youtubeShort').first()

  // YouTube sometimes answers with an empty Shorts tab for a channel that does
  // have Shorts, so the finished refresh leaves the feed empty. Asking again
  // returns the real one, the refresh button only comes back once the previous
  // refresh is done.
  let served = false
  for (let attempt = 0; attempt < 3 && !served; attempt++) {
    await page.getByRole('button', { name: /Refresh Shorts/ }).click()
    served = await short.waitFor({ state: 'visible', timeout: 25_000 }).then(() => true, () => false)
  }

  if (!served) {
    // Only a refresh that finished and reported an empty feed is the API
    // withholding the Shorts. Shorts that never render without that message
    // are a real failure, so they fall through to the assertion below.
    const emptyFeed = page.locator('.statusMessageText', { hasText: 'does not have any videos' })
    const confirmedEmpty = await emptyFeed.waitFor({ state: 'visible', timeout: 15_000 })
      .then(() => true, () => false)
    test.skip(confirmedEmpty, 'the live API kept answering with an empty Shorts tab')
  }

  await expect(short).toBeVisible()
  const thumbnailUrl = await short.locator('.thumbnailImage:not(.retryImagePlaceholder)').getAttribute('src')

  expect(thumbnailUrl).toMatch(/^https:\/\/i\.ytimg\.com\/vi\//)
  expect(thumbnailUrl).not.toMatch(/oardefault\.jpg|thumbnail_placeholder/)
})
