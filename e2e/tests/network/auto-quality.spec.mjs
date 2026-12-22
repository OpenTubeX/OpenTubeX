import { test, expect } from '../../helpers/innertube.mjs'
import { activeTab, findWatchComponent, openVideoOrSkip, waitForPlaybackOrSkip } from '../../helpers/player.mjs'

// "Me at the zoo" - the oldest video on YouTube, short and stable.
const VIDEO = {
  id: 'jNQXAC9IVRw',
  title: 'Me at the zoo',
  url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
}

const MANIFEST_TYPE_SABR = 'application/sabr+json'

/**
 * Reads the ABR state together with the playback engine and manifest type that
 * ended up serving the streams.
 *
 * @param {import('@playwright/test').Page} page
 */
async function readAbrState(page) {
  const watchComponent = await page.evaluateHandle(findWatchComponent)

  try {
    return await page.locator(`${activeTab} .ftVideoPlayer`).evaluate((element, watchComponent) => {
      const overlay = element.ui ?? element.querySelector('video')?.ui
      const player = overlay?.getControls().getPlayer()
      if (!watchComponent || !player) {
        throw new Error('Unable to access the mounted player')
      }

      const autoButton = element.querySelector('.shaka-enable-abr-button')

      return {
        engine: watchComponent.proxy.activePlaybackEngine,
        manifestMimeType: watchComponent.proxy.manifestMimeType,
        abrEnabled: player.getConfiguration().abr.enabled,
        autoButtonVisible: autoButton != null && getComputedStyle(autoButton).display !== 'none'
      }
    }, watchComponent)
  } finally {
    await watchComponent.dispose()
  }
}

test.describe('auto quality', () => {
  test.describe('with yt-dlp', () => {
    test.use({
      seed: {
        settings: {
          defaultQuality: 'auto',
          videoPlaybackEngine: 'yt-dlp'
        }
      }
    })

    test('is offered and used', async ({ page, innertube }) => {
      test.skip(innertube.replay, 'needs the adaptive formats of the real API')
      await openVideoOrSkip(test, page, VIDEO)
      await waitForPlaybackOrSkip(test, page)

      const { engine, abrEnabled, autoButtonVisible } = await readAbrState(page)
      // The E2E app does not install a managed yt-dlp, so without one on the
      // PATH the built-in engine serves the streams, as SABR when YouTube
      // bot-checks its visionOS request.
      test.skip(engine !== 'yt-dlp', `yt-dlp is unavailable, the ${engine} engine served the streams`)
      expect(abrEnabled).toBe(true)
      expect(autoButtonVisible).toBe(true)
    })
  })

  test.describe('with the built-in engine', () => {
    test.use({
      seed: {
        settings: {
          defaultQuality: 'auto',
          videoPlaybackEngine: 'built-in'
        }
      }
    })

    test('is offered and used with the visionOS streams', async ({ page, innertube }) => {
      test.skip(innertube.replay, 'needs the adaptive formats of the real API')
      await openVideoOrSkip(test, page, VIDEO)
      await waitForPlaybackOrSkip(test, page)

      const { manifestMimeType, abrEnabled, autoButtonVisible } = await readAbrState(page)
      // A bot-checked visionOS request falls back to the WEB streams, which are SABR.
      test.skip(manifestMimeType === MANIFEST_TYPE_SABR, 'the visionOS streams are unavailable from the live API, SABR served the streams')
      expect(abrEnabled).toBe(true)
      expect(autoButtonVisible).toBe(true)
    })
  })

  test.describe('with SABR only built-in streams', () => {
    test.use({
      seed: {
        settings: {
          defaultQuality: 'auto',
          videoPlaybackEngine: 'built-in',
          builtInStreams: 'sabr'
        }
      }
    })

    test('stays hidden, as it is broken with SABR', async ({ page, innertube }) => {
      test.skip(innertube.replay, 'needs the adaptive formats of the real API')
      await openVideoOrSkip(test, page, VIDEO)
      await waitForPlaybackOrSkip(test, page)

      const { abrEnabled, autoButtonVisible } = await readAbrState(page)
      expect(abrEnabled).toBe(false)
      expect(autoButtonVisible).toBe(false)
    })
  })
})
