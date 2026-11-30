import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { rethrowWithAndroidState } from '../helpers/android-failure.mjs'
import { connectAndroidApp } from '../helpers/android-webview.mjs'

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
    await touch('touchStart', { x: box.x + box.width / 2, y: box.y + box.height / 2 })
    // Model a real finger press; this is input duration, not a readiness wait.
    await page.waitForTimeout(60)
    await touch('touchEnd')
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
    const dialog = page.locator('#capacitor-phone-tab-dialog')
    await page.evaluate(() => {
      window.__organizerAnimationSamples = []
      const record = () => {
        const element = document.querySelector('.organizerSwipePage')
        if (element) window.__organizerAnimationSamples.push(new DOMMatrixReadOnly(getComputedStyle(element).transform).a)
        window.__organizerAnimationFrame = requestAnimationFrame(record)
      }
      window.__organizerAnimationFrame = requestAnimationFrame(record)
    })
    await tap('.capacitorPhoneTabSwitcherButton')
    await expect(dialog).toBeVisible()
    await expect(moving).toHaveCount(0)
    const samples = await page.evaluate(() => {
      cancelAnimationFrame(window.__organizerAnimationFrame)
      const samples = window.__organizerAnimationSamples
      delete window.__organizerAnimationFrame
      delete window.__organizerAnimationSamples
      return samples
    })
    assert.ok(samples.some((scale, index) => scale < 0.95 && scale > 0.5 && scale < samples[index - 1]),
      `tapping must paint intermediate shrinking frames: ${JSON.stringify(samples)}`)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(dialog).toHaveCount(0)

    await tap('.capacitorPhoneTabSwitcherButton')
    await expect(moving).toHaveCount(1)
    await tap('.capacitorPhoneTabTarget[aria-selected="true"] .capacitorPhoneTabTitle')
    await expect(dialog).toHaveCount(0)
    await expect(moving).toHaveCount(0)
    await expect(page.locator('html')).not.toHaveCSS('overflow', 'hidden')

    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateReducedMotion', 'on'))
    await tap('.capacitorPhoneTabSwitcherButton')
    await expect(dialog).toBeVisible()
    await expect(moving).toHaveCount(0)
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
      }
    })
  } finally {
    await touch('touchCancel').catch(() => {})
    const close = page.locator('#capacitor-phone-tab-dialog').getByRole('button', { name: 'Close', exact: true })
    if (await close.isVisible()) await close.click()
    await page.evaluate(async saved => {
      cancelAnimationFrame(window.__organizerAnimationFrame)
      delete window.__organizerAnimationFrame
      delete window.__organizerAnimationSamples
      if (!saved) return
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      for (const [key, value] of Object.entries(saved)) await store.dispatch('update' + key, value)
    }, saved)
  }
})
