import { test, expect, sel } from '../../helpers/app.mjs'
import { demoPlayerResponse } from '../../helpers/media.mjs'
import { activeTab, waitForPlayback } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

const ACCESS_TOKEN = 'test-access-token'
const VIDEO_ID = 'jNQXAC9IVRw'

test.use({
  seed: {
    settings: {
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
      },
      // The blocked video must end at its error instead of another backend or engine.
      backendFallback: false,
      playbackEngineFallback: false,
      ytDlpPath: 'opentubex-e2e-missing-yt-dlp'
    }
  }
})

for (const engine of ['built-in', 'yt-dlp']) {
  test(`plays a video YouTube blocks for signed-out viewers with the YouTube account only when asked, with the ${engine} engine`, async ({ app, page }) => {
    await page.evaluate(value => window.$store.dispatch('updateVideoPlaybackEngine', value), engine)
    await mockPlayableWatchPage(app, page)

    const accountPlayerRequests = []
    // Signed out, YouTube asks to sign in; the account gets the demo video.
    await page.route(/\/youtubei\/v1\/player/, (route, request) => {
      const { videoId, context } = JSON.parse(request.postData() ?? '{}')
      if (request.headers().authorization === `Bearer ${ACCESS_TOKEN}`) {
        accountPlayerRequests.push(context?.client?.clientName)
        return route.fallback()
      }
      const response = demoPlayerResponse(videoId)
      response.playabilityStatus = { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }
      delete response.streamingData
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) })
    })

    await page.locator(sel.searchInput).fill(`https://www.youtube.com/watch?v=${VIDEO_ID}`)
    await page.locator(sel.searchInput).press('Enter')
    const retry = page.locator(activeTab).getByRole('button', { name: 'Retry with YouTube account' })
    await expect(retry).toBeVisible({ timeout: 30_000 })
    // Without the opt-in setting, YouTube learns nothing about the video from the account until asked.
    expect(accountPlayerRequests).toEqual([])

    await retry.click()
    await waitForPlayback(page)
    expect(accountPlayerRequests.length).toBeGreaterThan(0)
    expect(new Set(accountPlayerRequests)).toEqual(new Set(['TVHTML5']))
  })
}
