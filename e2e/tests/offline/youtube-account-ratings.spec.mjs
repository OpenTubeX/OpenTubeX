import { readDatastore, test, expect, waitForAppReady } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

const ACCESS_TOKEN = 'test-access-token'
// The first comment of the watch page fixture
const COMMENT_ID = 'UgzuC3zzpRZkjc5Qzsd4AaABAg'

test.use({
  seed: {
    settings: {
      ...WATCH_PAGE_SEED,
      autoLoadComments: false,
      youTubeAccount: {
        credentials: {
          access_token: ACCESS_TOKEN,
          refresh_token: 'test-refresh-token',
          // Far enough ahead that the sign-in is never refreshed.
          expiry_date: '2999-01-01T00:00:00.000Z',
          client: { client_id: 'test-client-id', client_secret: 'test-client-secret' }
        },
        profiles: [{ name: 'Test Channel', handle: '@testchannel', thumbnail: null, pageId: null }],
        pageId: null,
        channelId: 'UCtestchannel000000000000',
        signInId: 'test-sign-in'
      }
    }
  }
})

test('remembers video ratings made here and reads the account\'s ratings only after opting in', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)

  // Where the TV client reads the comment's replies
  const replyPage = {
    showEngagementPanelEndpoint: {
      engagementPanel: {
        engagementPanelSectionListRenderer: {
          content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { continuations: [{ reloadContinuationData: { continuation: 'replies' } }] } }] } }
        }
      }
    }
  }
  /** @type {string[]} what each signed-in `next` request read */
  const reads = []
  await page.route(/\/youtubei\/v1\/next/, (route, request) => {
    if (request.headers().authorization !== `Bearer ${ACCESS_TOKEN}`) return route.fallback()
    const { continuation } = request.postDataJSON()
    reads.push(continuation ? 'comments' : 'video')
    // YouTube no longer has the like made here, and the first comment was disliked elsewhere.
    const body = continuation
      ? {
          continuationContents: {
            itemSectionContinuation: { contents: [{ commentThreadRenderer: { comment: { commentRenderer: { commentId: COMMENT_ID, voteStatus: 'DISLIKE', detailViewEndpoint: replyPage } } } }] }
          }
        }
      : { frameworkUpdates: { entityBatchUpdate: { mutations: [{ payload: { likeStatusEntity: { likeStatus: 'INDIFFERENT' } } }] } } }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  const rated = []
  await page.route(/\/youtubei\/v1\/like\//, route => {
    rated.push(new URL(route.request().url()).pathname.split('/').pop())
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  const loadComments = async () => {
    const button = page.locator('.getCommentsTitle')
    await button.scrollIntoViewIfNeeded()
    await button.click()
    await expect(page.locator('.commentsTitle')).toBeVisible({ timeout: 30_000 })
  }

  await openMockedVideo(page)
  const like = page.locator('.likeBarContainer .rateButton.likeCount')
  await like.click()
  await expect(like).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => rated).toEqual(['like'])
  const savedRatings = () => readDatastore(app.userDataDir, 'account-ratings').split('\n').filter(Boolean).map(line => JSON.parse(line))
  await expect.poll(savedRatings).toEqual([expect.objectContaining({ kind: 'video', rating: 'LIKE' })])

  // The like stays after the app starts again, and nothing is read from the account.
  await page.reload()
  await waitForAppReady(page)
  await openMockedVideo(page)
  await expect(like).toHaveAttribute('aria-pressed', 'true')
  await loadComments()
  const commentDislike = page.locator('.commentAccountAction[aria-pressed]').nth(1)
  await expect(commentDislike).toHaveAttribute('aria-pressed', 'false')
  expect(reads).toEqual([])

  await page.evaluate(() => window.$store.dispatch('updateYouTubeAccountLoadRatings', true))
  await expect(like).toHaveAttribute('aria-pressed', 'false')
  // Comments are read along with the pages the app loads.
  await page.reload()
  await waitForAppReady(page)
  await openMockedVideo(page)
  await loadComments()
  await expect(commentDislike).toHaveAttribute('aria-pressed', 'true')
  expect(reads.toSorted()).toEqual(['comments', 'video', 'video'])

  // Turned off, only ratings made here show, without the like YouTube no longer has.
  await page.evaluate(() => window.$store.dispatch('updateYouTubeAccountLoadRatings', false))
  await expect(commentDislike).toHaveAttribute('aria-pressed', 'false')
  await expect(like).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(savedRatings).toEqual([])
  // Replies loaded after turning it off read nothing with the account either.
  await page.locator('.commentReplyRootToggle button').first().click()
  await expect(page.locator('.commentReplyContent').first()).toBeVisible()
  expect(reads).toHaveLength(3)
  expect(rated).toEqual(['like'])
})
