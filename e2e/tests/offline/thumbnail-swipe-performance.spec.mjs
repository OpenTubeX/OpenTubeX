import { test, expect, goTo, abortUnmockedRequest } from '../../helpers/app.mjs'
import { SWIPE_VIDEO } from '../../helpers/thumbnail-swipe.mjs'
import { fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'

// A long history, so that work for every card or the page would show.
const history = Array.from({ length: 150 }, (_, index) => ({
  ...SWIPE_VIDEO,
  _id: `swipePerf${String(index).padStart(2, '0')}`,
  videoId: `swipePerf${String(index).padStart(2, '0')}`,
  title: `Swipe performance ${index}`,
  timeWatched: 1700000000000 - index * 1000,
}))

const RSS_URL = 'https://rss.example.test/feed.xml'
const rssFeed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Swipe feed</title>
    <link>https://media.example.test/</link>
    ${Array.from({ length: 150 }, (_, index) => `<item>
      <title>Swipe feed item ${index}</title>
      <link>https://media.example.test/${index}</link>
      <pubDate>${new Date(1700000000000 - index * 3600000).toUTCString()}</pubDate>
      <guid isPermaLink="false">swipe-${index}</guid>
    </item>`).join('')}
  </channel>
</rss>`

test.use({
  trace: 'off',
  seed: {
    history,
    settings: {
      currentLocale: 'en-US',
      thumbnailLeftSwipeAction: 'addToQueue',
      thumbnailRightSwipeAction: 'history',
      fetchSubscriptionsAutomatically: false,
      enableRssFeeds: true,
      followedRssFeeds: [{ url: RSS_URL, title: 'Swipe feed' }],
    },
  },
})

/**
 * Drags a card's title to the left over 40 frames and returns the work they did.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} card
 */
async function measureSwipe(page, card) {
  const title = card.locator('.title')
  await expect(title).toBeVisible()
  // Page and tab transitions restyle and lay out on their own. Wait for
  // animations that end; scroll-driven ones only end at the end of their scroller.
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(document.getAnimations()
      .filter(animation => animation.playState === 'running' && animation.timeline === document.timeline &&
        animation.effect?.getComputedTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => {})))
  })

  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const events = []
  session.on('Tracing.dataCollected', ({ value }) => events.push(...value))
  const rect = await title.boundingBox()
  const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  const touch = (type, x) => session.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ ...point, x }] })
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const stamp = message => page.evaluate(message => console.timeStamp(message), message)

  await session.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' })
  await touch('touchStart', point.x)
  // Past the start of the swipe, so that only following the finger is measured.
  await touch('touchMove', point.x - 20)
  await frame()
  await stamp('drag start')
  // 40 moves of 2px each, which cross the 96px commit threshold on the way.
  for (let step = 1; step <= 40; step++) {
    await touch('touchMove', point.x - 20 - step * 2)
    await frame()
  }
  await stamp('drag end')
  await expect(card.locator('..').locator('.thumbnailSwipeFeedback')).toHaveClass(/thumbnailSwipeReady/)
  const complete = new Promise(resolve => session.once('Tracing.tracingComplete', resolve))
  await session.send('Tracing.end')
  await complete
  await touch('touchEnd')
  await session.detach()

  const at = message => events.find(event => event.name === 'TimeStamp' && event.args?.data?.message === message)
  const start = at('drag start')
  const end = at('drag end')
  const drag = events.filter(event => event.tid === start.tid && event.ts >= start.ts && event.ts <= end.ts)
  const ms = names => Math.round(drag.filter(event => names.includes(event.name)).reduce((total, event) => total + (event.dur ?? 0), 0) / 100) / 10
  const work = {
    restyled: drag.filter(event => event.name === 'UpdateLayoutTree').reduce((total, event) => total + (event.args?.elementCount ?? 0), 0),
    layouts: drag.filter(event => event.name === 'Layout').length,
    cardSize: await card.evaluate(element => element.querySelectorAll('*').length + 1),
  }
  console.log({ ...work, frameMs: ms(['FireAnimationFrame']), dispatchMs: ms(['EventDispatch']) })
  return work
}

/** @param {{ restyled: number, layouts: number, cardSize: number }} work */
function expectLocalWork({ restyled, layouts, cardSize }) {
  // Each move restyles the card itself, and the feedback and its icon.
  // Restyling the card's subtree on every move would restyle 40 × cardSize.
  expect(restyled, 'restyled elements while dragging').toBeLessThanOrEqual(40 * cardSize / 3)
  expect(layouts, 'layouts while dragging').toBeLessThanOrEqual(8)
}

test('a video swipe restyles only the moving card, without laying out on every frame', async ({ page }) => {
  await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
  await page.setViewportSize({ width: 412, height: 915 })
  await goTo(page, 'history')
  expectLocalWork(await measureSwipe(page, page.locator('.ft-list-video').nth(1)))
})

test('an RSS item swipe restyles only the moving card, without laying out on every frame', async ({ page }) => {
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await page.route(RSS_URL, route => route.fulfill({ contentType: 'application/rss+xml', body: rssFeed }))
  await page.setViewportSize({ width: 412, height: 915 })
  await goTo(page, 'subscriptions')
  await page.locator('[data-rss-feeds-tab]').click()
  expectLocalWork(await measureSwipe(page, page.locator('#subscriptionsPanel .ft-list-item').nth(1)))
})
