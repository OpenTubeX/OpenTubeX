import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { rethrowWithAndroidState } from '../helpers/android-failure.mjs'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'
import { demoVideo, leaveWatchFixture, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run against a current debug APK on a locked emulator, forwarding its WebView
// socket and setting ANDROID_CDP_URL=http://127.0.0.1:<forwarded-port> and ANDROID_SERIAL.
test('fullscreen hides the status bar again after closing the notification shade', {
  skip: !process.env.ANDROID_CDP_URL || !process.env.ANDROID_SERIAL,
}, async () => {
  assert.match(process.env.ANDROID_SERIAL, /^emulator-\d+$/)
  const { browser, page } = await connectAndroidApp()
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  const originalRoute = await page.evaluate(() => location.hash)
  try {
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    await openWatchFixture(page, {
      EnableMobileFullscreenSwipe: true,
      FullscreenLandscapeRotation: 'always',
      EnterFullscreenOnDisplayRotate: false,
      // The test hides the controls itself. The longest delay keeps them
      // shown while a busy emulator opens and closes the shade.
      PlayingInterfaceHideDelay: 10,
      MobileLeftSwipeAction: 'disabled',
      MobileRightSwipeAction: 'disabled',
    })
    await replaceWatchVideo(page, {
      ...await demoVideo(),
      videoTitle: 'Fullscreen status bar test',
      videoLengthSeconds: 60,
    })
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    const controls = player.locator('.shaka-controls-container')
    // A saved position from seek tests can loop this short fixture mid-assertion.
    await video.evaluate(video => { video.currentTime = 0; video.loop = true; return video.play() })
    await expect.poll(() => video.evaluate(video => video.paused)).toBe(false)
    await player.evaluate(element => element.ui.getControls().hideUI())
    await expect(controls).not.toHaveAttribute('shown', { timeout: 10000 })

    const adb = (...args) => execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, 'shell', ...args], { encoding: 'utf8' })
    const apiLevel = Number(adb('getprop', 'ro.build.version.sdk').trim())
    const statusBarState = () => {
      if (apiLevel >= 30) {
        const displays = adb('dumpsys', 'window', 'displays')
        const visible = displays.match(/mSource=InsetsSource[^\n]*type=statusBars[^\n]*visible=(true|false)/)?.[1]
        assert.ok(visible, 'Read the native status bar inset provider')
        return visible === 'true' ? 'WINDOW_STATE_SHOWING' : 'WINDOW_STATE_HIDDEN'
      }
      const policy = adb('dumpsys', 'window', 'policy')
      const state = policy.match(/BarController.StatusBar\s+mState=(\w+)/)?.[1]
      assert.ok(state, 'Read the real native status bar visibility')
      return state
    }
    const focusedWindow = () => adb('dumpsys', 'window').match(/mCurrentFocus=([^\n]*)/)?.[1]
    // SystemUI's status bar window state, whose change to hidden collapses the shade.
    let statusBarWindowState
    // SystemUI handles swipes and shade commands on its main thread, which a
    // busy emulator delays by seconds. A swipe's fling, or an expansion that
    // waits for layout, can then open the shade again after a later collapse,
    // so each step waits until the shade has settled. Images without this dump
    // only wait for the window focus.
    const shadeSettled = expanded => {
      const dump = adb('dumpsys', 'activity', 'service', 'com.android.systemui/.SystemUIService', 'NotificationPanelViewController',
        'com.android.systemui.shade.QuickSettingsControllerImpl', 'com.android.systemui.statusbar.phone.CentralSurfacesImpl',
        'com.google.android.systemui.statusbar.phone.CentralSurfacesGoogle')
      const field = name => dump.match(new RegExp(`\\s${name}=(\\S+)`))?.[1]
      statusBarWindowState = field('mStatusBarWindowState')
      const fraction = field('mExpandedFraction')
      if (fraction === undefined) return true
      const idle = ['isTracking\\(\\)', 'mIsExpandingOrCollapsing', 'mInstantExpanding', 'mIsFlinging', 'isClosing\\(\\)']
        .every(name => field(name) !== 'true')
      return idle && (expanded === undefined || Number(fraction) === (expanded ? 1 : 0))
    }
    // When the shade closes, the app regains focus and hides a status bar that
    // a swipe revealed, which a busy emulator delays by seconds. SystemUI
    // collapses the shade when the status bar hides, so an expansion sent
    // before that lands is dropped. Wait until SystemUI has the bar state the
    // controls ask for, unless the shade is open. A closed shade can keep the
    // focus for a moment after the swipes and then hand it back to the app.
    const statusBarMatchesControls = async () => {
      if (!focusedWindow()?.includes('org.opentubex.app.dev')) return shadeSettled(true)
      const expected = await controls.getAttribute('shown') === 'true' ? 'WINDOW_STATE_SHOWING' : 'WINDOW_STATE_HIDDEN'
      shadeSettled()
      return statusBarState() === expected && [undefined, expected].includes(statusBarWindowState)
    }
    const expandShade = async () => {
      await expect.poll(statusBarMatchesControls, {
        timeout: 30000,
        message: 'The app applies the status bar visibility of its controls before the shade opens',
      }).toBe(true)
      adb('cmd', 'statusbar', 'expand-notifications')
      await expect.poll(focusedWindow, { timeout: 30000 }).toMatch(/NotificationShade|StatusBar/)
      await expect.poll(() => shadeSettled(true), { timeout: 30000, message: 'The notification shade settles open' }).toBe(true)
    }
    const collapseShade = async () => {
      adb('cmd', 'statusbar', 'collapse')
      await expect.poll(focusedWindow, { timeout: 30000 }).toContain('org.opentubex.app.dev')
      await expect.poll(() => shadeSettled(false), { timeout: 30000, message: 'The notification shade settles closed' }).toBe(true)
    }
    await session.send('Runtime.evaluate', {
      expression: "document.querySelector('.ftVideoPlayer').ui.getControls().toggleFullScreen()",
      awaitPromise: true,
      userGesture: true,
    })
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
    await player.evaluate(element => element.ui.getControls().hideUI())
    await expect(controls).not.toHaveAttribute('shown', { timeout: 10000 })
    await expect.poll(statusBarState).toBe('WINDOW_STATE_HIDDEN')
    const screenshot = execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, 'exec-out', 'screencap', '-p'])
    const x = Math.round(screenshot.readUInt32BE(16) / 2)
    const height = screenshot.readUInt32BE(20)
    adb('input', 'swipe', String(x), '1', String(x), String(Math.round(height * 0.7)), '500')
    adb('input', 'swipe', String(x), '1', String(x), String(Math.round(height * 0.7)), '500')
    await expect.poll(() => shadeSettled(), { timeout: 30000, message: 'The shade finishes handling the swipes' }).toBe(true)
    await expandShade()
    // Simulate the idle timer hiding controls while the shade still owns focus.
    // Android can override that hide request; the cached preference must be retried.
    await player.evaluate(element => element.ui.getControls().hideUI())
    await expect(controls).not.toHaveAttribute('shown')
    await collapseShade()
    await player.evaluate(element => element.ui.getControls().hideUI())
    await expect(controls).not.toHaveAttribute('shown', { timeout: 10000 })
    await expect.poll(statusBarState, {
      timeout: 10000,
      message: 'Status bar hides again after closing the notification shade with idle fullscreen controls',
    }).toBe('WINDOW_STATE_HIDDEN')
    assert.equal(await video.evaluate(video => video.paused), false)
    assert.equal(await page.evaluate(() => !!document.fullscreenElement), true)

    // Restoring focus must also preserve the bar when controls are visible.
    await player.evaluate(element => element.ui.getControls().showUI())
    await expect.poll(statusBarState).toBe('WINDOW_STATE_SHOWING')
    await expandShade()
    // Restart the idle timer, so the controls are still shown when the shade closes.
    await player.evaluate(element => element.ui.getControls().showUI())
    await collapseShade()
    await expect(controls).toHaveAttribute('shown', 'true')
    await expect.poll(statusBarState).toBe('WINDOW_STATE_SHOWING')
    await player.evaluate(element => element.ui.getControls().hideUI())
    await expect.poll(statusBarState).toBe('WINDOW_STATE_HIDDEN')
    await page.evaluate(() => document.exitFullscreen())
    // Leaving fullscreen also rotates back to portrait, which takes a busy
    // emulator several seconds.
    await expect.poll(statusBarState, { timeout: 30000 }).toBe('WINDOW_STATE_SHOWING')
  } catch (error) {
    await rethrowWithAndroidState(error, page, 'fullscreen-status-bar', () => ({
      fullscreen: !!document.fullscreenElement,
      controlsShown: document.querySelector('.ftVideoPlayer .shaka-controls-container')?.getAttribute('shown'),
    }))
  } finally {
    execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, 'shell', 'cmd', 'statusbar', 'collapse'])
    await leaveWatchFixture(page, originalRoute)
    await session.detach()
    await browser.close()
  }
})
