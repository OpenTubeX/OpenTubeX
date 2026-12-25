import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { rethrowWithAndroidState } from '../helpers/android-failure.mjs'
import { blockAppNetwork, connectAndroidApp, tapOnInputClock } from '../helpers/android-webview.mjs'
import { demoAudio, leaveWatchFixture, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run against a current debug APK on a locked emulator with its WebView
// socket forwarded to ANDROID_CDP_URL.
test('audio surface taps toggle controls without interrupting playback', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  const originalRoute = await page.evaluate(() => location.hash)
  try {
    await page.reload()
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    await openWatchFixture(page, {
      FullscreenLandscapeRotation: 'never',
      EnterFullscreenOnDisplayRotate: false,
      PlayingInterfaceHideDelay: 30,
    })
    await replaceWatchVideo(page, {
      ...await demoAudio(),
      videoTitle: 'Audio player tap test',
      channelName: 'Offline test channel',
      videoLengthSeconds: 60,
    })
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    const controls = player.locator('.shaka-controls-container')
    await expect(player).toHaveClass(/musicAudioPlayer/)
    await video.evaluate(element => { element.loop = true; return element.play() })
    // A failure shows each tap's events and when the controls showed or hid.
    await controls.evaluate(element => {
      const events = window.__audioTapEvents = []
      const describe = target => target?.className?.baseVal ?? target?.className ?? null
      // `input` is the event's input time, which tells how long a touch lasted
      // for Chromium's gesture detection; a long press ends in a contextmenu.
      for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click', 'dblclick', 'contextmenu']) {
        document.addEventListener(type, event => events.push({ type, at: Math.round(performance.now()), input: Math.round(event.timeStamp), target: describe(event.target), x: Math.round(event.clientX), y: Math.round(event.clientY) }), true)
      }
      new MutationObserver(() => events.push({ type: 'controls', at: Math.round(performance.now()), shown: element.getAttribute('shown') })).observe(element, { attributes: true, attributeFilter: ['shown'] })
    })
    const tapAt = (x, y) => tapOnInputClock(session, { x, y })
    for (const fullscreen of [false, true]) {
      if (fullscreen) {
        await controls.evaluate(element => element.setAttribute('shown', 'true'))
        await player.locator('.shaka-fullscreen-button').click()
        await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
      }
      for (const paused of [false, true]) {
        await video.evaluate((element, paused) => paused ? element.pause() : element.play(), paused)
        await controls.evaluate(element => element.removeAttribute('shown'))
        for (const shown of [true, false, true]) {
          // A second center tap within the double-tap window would play or pause.
          await expect(player).not.toHaveAttribute('data-center-tap-pending')
          const bounds = await player.boundingBox()
          await tapAt(bounds.x + bounds.width / 2, bounds.y + bounds.height / 4)
          if (shown) await expect(controls).toHaveAttribute('shown', 'true')
          else await expect(controls).not.toHaveAttribute('shown')
          assert.equal(await video.evaluate(element => element.paused), paused, 'Surface taps must preserve playback state')
        }
      }
      // The central button must still own its tap when controls are visible.
      await expect(player).not.toHaveAttribute('data-center-tap-pending')
      const playButton = await player.locator('.shaka-big-buttons-container .shaka-play-button').boundingBox()
      await tapAt(playButton.x + playButton.width / 2, playButton.y + playButton.height / 2)
      await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)
    }
  } catch (error) {
    await rethrowWithAndroidState(error, page, 'audio-player-tap', () => {
      const player = document.querySelector('.ftVideoPlayer')
      const video = player?.querySelector('video')
      return {
        now: Math.round(performance.now()),
        fullscreenElement: document.fullscreenElement?.className ?? null,
        player: player && { className: player.className, rect: player.getBoundingClientRect().toJSON() },
        controls: player?.querySelector('.shaka-controls-container')?.getAttribute('shown') ?? null,
        video: video && { paused: video.paused, currentTime: video.currentTime, readyState: video.readyState },
        events: window.__audioTapEvents?.slice(-40) ?? null,
      }
    })
  } finally {
    await leaveWatchFixture(page, originalRoute)
    await session.detach()
    await browser.close()
  }
})
