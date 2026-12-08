import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { rethrowWithAndroidState } from '../helpers/android-failure.mjs'
import { connectAndroidApp, expectTabOrganizerClosed, tapOnInputClock } from '../helpers/android-webview.mjs'

// Run against a current debug APK on an exclusively locked emulator.
test('Android organizer button morphs into the active card and remains interactive during settlement', {
  skip: !process.env.ANDROID_CDP_URL,
}, async t => {
  // CDP can temporarily have no referenced Node handles while Android processes input.
  const keepAlive = setTimeout(() => {}, 120_000)
  t.after(() => clearTimeout(keepAlive))
  const { browser, page } = await connectAndroidApp()
  t.after(() => browser.close())
  const session = await browser.contexts()[0].newCDPSession(page)
  const touch = (type, point) => session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] })
  const tap = async selector => {
    const box = await page.locator(selector).boundingBox()
    assert.ok(box, `${selector} must be visible before tapping`)
    await tapOnInputClock(session, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
  }
  let saved
  try {
    saved = await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const values = { CapacitorLayoutMode: 'phone', EnableMobileTabs: true, ReducedMotion: 'off', AnimationSpeed: 25 }
      const settings = Object.fromEntries(Object.keys(values).map(key => [key, store.getters['get' + key]]))
      for (const [key, value] of Object.entries(values)) await store.dispatch('update' + key, value)
      return settings
    })
    const moving = page.locator('.organizerSwipePage')
    // The morphs settle over several frames, which a starved emulator draws
    // seconds apart, especially while the app still starts up.
    const settled = { timeout: 30000 }
    const dialog = page.locator('#capacitor-phone-tab-dialog')
    await page.evaluate(() => {
      window.__organizerAnimationSamples = []
      window.__organizerAnimationFrameTimes = []
      const slowed = new Set()
      const record = time => {
        // The last frames suffice, and keep the failure report short.
        window.__organizerAnimationFrameTimes = [...window.__organizerAnimationFrameTimes.slice(-59), Math.round(time)]
        const element = document.querySelector('.organizerSwipePage')
        if (element) {
          const samples = window.__organizerAnimationSamples
          const scale = new DOMMatrixReadOnly(getComputedStyle(element).transform).a
          samples.push(scale)
          // Once a shrinking frame painted partway, let the morph finish at its
          // own speed so the test does not wait for the slowed one.
          if (scale < 0.95 && scale < samples.at(-2)) {
            for (const animation of slowed) animation.playbackRate = 1
          }
        }
        window.__organizerAnimationFrame = requestAnimationFrame(record)
      }
      window.__organizerAnimationFrame = requestAnimationFrame(record)
      // A software-rendered emulator can draw no frame for over 8 s while the
      // organizer first appears, far longer than the whole morph. Slow the
      // tap's morph to 16 s so the frames it draws land partway. A timer still
      // runs while frames are starved, before the next frame commits the
      // animation. Set the rate rather than scaling it: the app applies the
      // animation speed with updatePlaybackRate(), which stays pending until
      // that frame, so the rate read here could be either.
      window.__organizerAnimationSlowdown = setInterval(() => {
        for (const animation of document.querySelector('.organizerSwipePage')?.getAnimations() ?? []) {
          if (slowed.has(animation) || animation.playState !== 'running') continue
          slowed.add(animation)
          animation.playbackRate = 240 / 16000
        }
      }, 4)
    })
    await tap('.capacitorPhoneTabSwitcherButton')
    await expect(dialog).toBeVisible()
    await expect(moving).toHaveCount(0, settled)
    const { samples, frameTimes } = await page.evaluate(() => {
      clearInterval(window.__organizerAnimationSlowdown)
      delete window.__organizerAnimationSlowdown
      cancelAnimationFrame(window.__organizerAnimationFrame)
      const recorded = { samples: window.__organizerAnimationSamples, frameTimes: window.__organizerAnimationFrameTimes }
      delete window.__organizerAnimationFrame
      delete window.__organizerAnimationSamples
      delete window.__organizerAnimationFrameTimes
      return recorded
    })
    // The page shrinks to its card's width, about 0.45 of a phone's. A starved
    // emulator paints only a few frames of the morph, so compare against that
    // end rather than a fixed scale.
    const endScale = await page.evaluate(() => {
      const preview = document.querySelector('#capacitor-phone-tab-dialog .capacitorPhoneTabTarget[aria-selected="true"] .capacitorTabPreview')
      return preview.getBoundingClientRect().width / document.querySelector('.app > .routerView').getBoundingClientRect().width
    })
    assert.ok(samples.some((scale, index) => scale < 0.95 && scale > endScale + 0.01 && scale < samples[index - 1]),
      `tapping must paint intermediate shrinking frames above the end scale ${endScale}: ${JSON.stringify(samples)}, ` +
      // Frames seconds apart mean a starved emulator rather than a morph that jumps.
      `last frame times: ${JSON.stringify(frameTimes)}`)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expectTabOrganizerClosed(page)

    await tap('.capacitorPhoneTabSwitcherButton')
    await expect(moving).toHaveCount(1)
    await tap('.capacitorPhoneTabTarget[aria-selected="true"] .capacitorPhoneTabTitle')
    await expectTabOrganizerClosed(page)
    await expect(moving).toHaveCount(0, settled)
    await expect(page.locator('html')).not.toHaveCSS('overflow', 'hidden')

    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateReducedMotion', 'on'))
    await tap('.capacitorPhoneTabSwitcherButton')
    await expect(dialog).toBeVisible()
    await expect(moving).toHaveCount(0, settled)
    await expect(page.locator('.organizerGesture')).toHaveCount(0)
  } catch (error) {
    // Shows whether the morph's animations are still running, paused or
    // never finished, and what the organizer and page looked like.
    await rethrowWithAndroidState(error, page, 'organizer-animation', () => {
      const describe = element => element && {
        className: element.className,
        rect: element.getBoundingClientRect().toJSON(),
        opacity: getComputedStyle(element).opacity,
        transform: getComputedStyle(element).transform,
      }
      return {
        now: Math.round(performance.now()),
        visibility: document.visibilityState,
        overlay: describe(document.querySelector('.capacitorPhoneTabOverlay')),
        dialogInert: document.querySelector('#capacitor-phone-tab-dialog')?.inert ?? null,
        moving: [...document.querySelectorAll('.organizerSwipePage')].map(describe),
        rootOverflow: getComputedStyle(document.documentElement).overflow,
        animations: document.getAnimations().map(animation => ({
          target: animation.effect?.target?.className ?? null,
          playState: animation.playState,
          currentTime: animation.currentTime,
          playbackRate: animation.playbackRate,
          duration: animation.effect?.getComputedTiming().duration ?? null,
        })),
        samples: window.__organizerAnimationSamples?.length ?? null,
        // Frames seconds apart mean a starved emulator rather than a stuck morph.
        frameTimes: window.__organizerAnimationFrameTimes ?? null,
      }
    })
  } finally {
    await touch('touchCancel').catch(() => {})
    const close = page.locator('#capacitor-phone-tab-dialog').getByRole('button', { name: 'Close', exact: true })
    if (await close.isVisible()) await close.click()
    await page.evaluate(async saved => {
      clearInterval(window.__organizerAnimationSlowdown)
      delete window.__organizerAnimationSlowdown
      cancelAnimationFrame(window.__organizerAnimationFrame)
      delete window.__organizerAnimationFrame
      delete window.__organizerAnimationSamples
      delete window.__organizerAnimationFrameTimes
      if (!saved) return
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      for (const [key, value] of Object.entries(saved)) await store.dispatch('update' + key, value)
    }, saved)
  }
})
