import { test, expect, submitSearch, YOUTUBE_ACCOUNT } from '../../helpers/app.mjs'
import { demoPlayerResponse } from '../../helpers/media.mjs'
import { activeTab, waitForPlayback } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

const ACCESS_TOKEN = YOUTUBE_ACCOUNT.credentials.access_token
const VIDEO_ID = 'jNQXAC9IVRw'

test.use({
  seed: {
    settings: {
      youTubeAccount: YOUTUBE_ACCOUNT,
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

    await submitSearch(page, `https://www.youtube.com/watch?v=${VIDEO_ID}`)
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
