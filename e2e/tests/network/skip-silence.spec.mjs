import { test, expect } from '../../helpers/innertube.mjs'
import { activeTab, openVideoOrSkip, waitForPlaybackOrSkip } from '../../helpers/player.mjs'

const VIDEO = {
  id: 'erWLQ0uHQkg',
  title: 'silence fast forward test v2',
  url: 'https://www.youtube.com/watch?v=erWLQ0uHQkg'
}
// The video's first silence starts at 6.7 seconds, and skipping it lands at
// about 10.3 seconds. More silences follow from 18 seconds on.
const FIRST_SILENCE = { start: 6.5, landing: 9.8, after: 11 }

test.use({
  seed: {
    settings: {
      showSkipSilenceButton: true,
      // Enabling it mid-playback starts the analysis with the next downloaded
      // segment, which can be inside one of the video's silences
      enableSkipSilenceByDefault: true,
      keyboardShortcuts: JSON.stringify({
        VIDEO_PLAYER: {
          PLAYBACK: {
            TOGGLE_SKIP_SILENCE: 'h'
          }
        }
      })
    }
  }
})

test('jumps to the end of silence without changing playback rate', async ({ page, innertube }) => {
  test.skip(innertube.replay, 'needs the adaptive audio segments of the real API')

  await openVideoOrSkip(test, page, VIDEO)
  const video = await waitForPlaybackOrSkip(test, page)
  await video.evaluate(element => {
    window.__skipSilenceJumps = []
    window.__skipSilenceRates = [element.playbackRate]
    let lastTime = element.currentTime
    element.addEventListener('timeupdate', () => {
      lastTime = element.currentTime
    })
    element.addEventListener('seeking', () => {
      window.__skipSilenceJumps.push({
        from: lastTime,
        to: element.currentTime,
        length: element.currentTime - lastTime,
        at: Math.round(performance.now())
      })
    })
    element.addEventListener('ratechange', () => {
      window.__skipSilenceRates.push(element.playbackRate)
    })
  })

  const tabSkipSilence = () => page.evaluate(() => {
    const store = window.$store
    return store.getters.getTabSkipSilence(store.getters.getActiveTabId)
  })
  expect(await tabSkipSilence()).toBe(true)

  await expect.poll(() => page.evaluate(({ landing, after }) => window.__skipSilenceJumps.some(jump => jump.to > landing && jump.to < after), FIRST_SILENCE), {
    timeout: 30_000,
    intervals: [500]
  }).toBe(true)
  await expect.poll(() => video.evaluate(element => element.playbackRate)).toBe(1)

  const { jumps, rates } = await page.evaluate(() => ({
    jumps: window.__skipSilenceJumps,
    rates: window.__skipSilenceRates
  }))
  // A slow analysis can find the end only once playback is inside the
  // silence, but it still skips the rest in one jump
  expect(jumps.filter(jump => jump.length > 0.1 && jump.to > FIRST_SILENCE.start && jump.to < FIRST_SILENCE.after),
    `One jump into the first silence, of all jumps ${JSON.stringify(jumps)}`).toHaveLength(1)
  expect(rates.every(rate => rate === 1)).toBe(true)

  await page.locator(`${activeTab} .ftVideoPlayer`).press('h')
  await expect.poll(tabSkipSilence).toBe(false)
})
