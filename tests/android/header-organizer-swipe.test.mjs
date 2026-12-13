import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect as baseExpect } from '@playwright/test'
import { goTo } from '../../e2e/helpers/app.mjs'
import { rethrowWithAndroidState } from '../helpers/android-failure.mjs'
import { closeTabOrganizer, connectAndroidApp, expectTabOrganizerClosed, tapOnInputClock } from '../helpers/android-webview.mjs'

// Install the current debug APK on a locked emulator, forward its WebView
// socket, and set ANDROID_CDP_URL to run these real touch regressions.

// A busy or software-rendered emulator can take longer than Playwright's 5 s
// default to capture a tab preview or settle an animation.
const expect = baseExpect.configure({ timeout: 30000 })
test('Android organizer pull follows the finger, settles into its card and preserves header controls', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  // CDP may have no referenced handles while Android processes touch input.
  const keepAlive = setTimeout(() => {}, 240_000)
  let saved
  let failure
  const touch = (type, point) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: point ? [point] : [],
  })
  const pointFor = async selector => {
    const box = await page.locator(selector).boundingBox()
    assert.ok(box, `${selector} must be visible`)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const tap = async selector => {
    await touch('touchStart', await pointFor(selector))
    // Give Chromium a real tap duration rather than back-to-back CDP events.
    await page.waitForTimeout(60)
    await touch('touchEnd')
  }
  const swipe = async (selector, distance, slow = false) => {
    const point = await pointFor(selector)
    await touch('touchStart', point)
    for (const fraction of [0.15, 0.4, 0.7, 1]) {
      await touch('touchMove', { ...point, x: point.x + distance * fraction })
      await page.waitForTimeout(slow ? 180 : 60)
    }
    await touch('touchEnd')
    await expect(page.locator('.pageSwipeFrom, .pageSwipeTo')).toHaveCount(0)
  }
  const presented = () => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getPresentedTabId)
  try {
    await page.locator('.profileTrigger').waitFor()
    const skip = page.getByRole('button', { name: 'Skip', exact: true })
    if (await skip.isVisible()) await skip.click()
    await expect(page.locator('.tutorialOverlay')).toHaveCount(0)
    saved = await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const values = {
        CapacitorLayoutMode: 'phone',
        CurrentLocale: 'en-US',
        EnableMobileTabs: true,
        EnableDownloads: true,
        MoveDownloadsToAppHeader: true,
        MoveSettingsToAppHeader: true,
        AlwaysShowMobileSearchBar: false,
        ShowTabPreviews: true,
        UiScale: 100,
        ReducedMotion: 'off',
        NewTabPosition: 'afterCurrent',
        AnimationSpeed: 100,
        BaseTheme: 'system',
        SystemDarkTheme: 'openTubeXDark',
        SystemLightTheme: 'openTubeXLight',
      }
      const settings = Object.fromEntries(Object.keys(values).map(key => [key, store.getters['get' + key]]))
      const tabs = JSON.parse(JSON.stringify(store.state.tabs))
      const route = location.hash
      for (const [key, value] of Object.entries(values)) await store.dispatch('update' + key, value)
      return { settings, tabs, route }
    })
    await closeTabOrganizer(page)
    await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      store.commit('setTabsState', { ...store.state.tabs, tabs: [store.getters.getPresentedTab] })
    })
    await goTo(page, 'userplaylists')
    const first = await presented()
    await tap('.capacitorPhoneTabSwitcherButton')
    await page.getByRole('button', { name: 'New Tab', exact: true }).click()
    await expectTabOrganizerClosed(page)
    await goTo(page, 'history')
    const second = await presented()
    assert.notEqual(first, second)

    const dialog = page.locator('#capacitor-phone-tab-dialog')
    const movingPage = page.locator('.organizerSwipePage')
    // The organizer opens from the last-seen preview, which the app captures
    // once the page has rested after a scroll, load or similar event.
    const waitForPreviewCapture = () => expect.poll(() => page.evaluate(() => {
      const state = window.__organizerPreviewCaptures
      return state.captured > state.lastEvent
    })).toBe(true)
    // Capture a known page region, then scroll and let the preview refresh.
    // The pull must morph only the region below the fixed header, including
    // at fractional layout scales.
    for (const scale of [100, 125]) {
      await page.evaluate(async scale => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        await store.dispatch('updateUiScale', scale)
        const { nativePromise } = window.Capacitor
        const state = { nativePromise, lastEvent: performance.now(), captured: 0, events: ['scroll', 'load', 'loadeddata', 'playing', 'seeked'] }
        state.onEvent = () => { state.lastEvent = performance.now() }
        for (const type of state.events) document.addEventListener(type, state.onEvent, true)
        window.__organizerPreviewCaptures = state
        window.Capacitor.nativePromise = function (plugin, method, ...args) {
          const result = nativePromise.call(this, plugin, method, ...args)
          if (plugin === 'Screenshot' && method === 'take') {
            const started = performance.now()
            result.then(() => { state.captured = Math.max(state.captured, started) }, () => {})
          }
          return result
        }
        const fixture = document.createElement('div')
        fixture.id = 'organizer-scroll-fixture'
        fixture.style.cssText = 'height:2400px;background:linear-gradient(#f60 0 700px,#0080ff 700px 100%);'
        document.querySelector('.app > .routerView').prepend(fixture)
        window.scrollTo(0, 0)
        // Refresh the preview for the fixture even when the page was at the top already.
        document.dispatchEvent(new Event('scroll'))
      }, scale)
      try {
        await waitForPreviewCapture()
        await tap('.capacitorPhoneTabSwitcherButton')
        const thumbnail = page.locator(`.capacitorPhoneTabTarget[data-tab-id="${second}"] img.capacitorTabThumbnail`)
        await expect(thumbnail).toBeVisible()
        await dialog.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(dialog).toHaveCount(0)
        const initial = await page.evaluate(() => {
          window.scrollTo(0, 900.5)
          const page = document.querySelector('.app > .routerView').getBoundingClientRect()
          return {
            scroll: window.scrollY,
            top: page.top,
            width: page.width,
            header: document.querySelector('.topNav').getBoundingClientRect().bottom
          }
        })
        assert.ok(initial.top < 0)
        await waitForPreviewCapture()
        const start = await pointFor('.capacitorPhoneTabSwitcherButton')
        await touch('touchStart', start)
        await touch('touchMove', { ...start, y: start.y + 45 })
        await expect(movingPage).toHaveCount(1)
        await expect(thumbnail).toBeAttached()
        await expect(thumbnail).toBeHidden()
        const color = await thumbnail.evaluate(async image => {
          await image.decode()
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 1
          const context = canvas.getContext('2d')
          context.drawImage(image, 0, 0, 1, 1)
          return [...context.getImageData(0, 0, 1, 1).data]
        })
        assert.ok(color[2] > 200 && color[0] < 40, `preview must refresh to the visible blue region: ${color}`)
        const aspect = await thumbnail.evaluate(image => {
          const preview = image.closest('.capacitorTabPreview').getBoundingClientRect()
          return { image: image.naturalWidth / image.naturalHeight, card: preview.width / preview.height }
        })
        assert.ok(Math.abs(aspect.card - 16 / 9) < 0.01, 'phone previews must retain their compact landscape dimensions')
        assert.ok(Math.abs(aspect.image - aspect.card) < 0.01, 'the preview must preserve the captured viewport without cropping')
        const clipTop = await movingPage.evaluate(element => Number.parseFloat(getComputedStyle(element).clipPath.slice(6)))
        assert.ok(Math.abs(clipTop - (initial.header - initial.top)) < 1, 'hidden page content must stay clipped throughout the drag')
        await touch('touchMove', { ...start, y: start.y + 320 })
        const geometry = await movingPage.evaluate(element => {
          const bounds = element.getBoundingClientRect()
          const style = getComputedStyle(element)
          const top = Number.parseFloat(style.clipPath.slice(6))
          const visibleBottom = Number(style.clipPath.match(/calc\(100% - ([-\d.]+)px\)/)[1])
          const scale = new DOMMatrixReadOnly(style.transform).a
          return {
            left: bounds.left,
            top: bounds.top + top * scale,
            width: bounds.width,
            height: (visibleBottom - top) * scale
          }
        })
        const preview = await thumbnail.boundingBox()
        assert.ok(Math.abs(geometry.left - preview.x) < 1 && Math.abs(geometry.top - preview.y) < 1 &&
          Math.abs(geometry.width - preview.width) < 1 && Math.abs(geometry.height - preview.height) < 1,
        'the visible crop must land in its card')
        const corners = await movingPage.evaluate(element => {
          const style = getComputedStyle(element)
          return { radius: Number.parseFloat(style.clipPath.split('round ')[1]), scale: new DOMMatrixReadOnly(style.transform).a }
        })
        const targetRadius = await thumbnail.evaluate(image => Number.parseFloat(getComputedStyle(image.closest('.capacitorPhoneTabTarget')).borderTopLeftRadius))
        assert.ok(Math.abs(corners.radius * corners.scale - targetRadius) < 1, 'the live page must meet the rounded preview corners')
        await touch('touchEnd')
        await expect(movingPage).toHaveCount(0)
        await dialog.getByRole('button', { name: 'Close', exact: true }).click()
        assert.equal(await page.evaluate(() => window.scrollY), initial.scroll, 'returning to the page preserves its viewport')
      } finally {
        await touch('touchCancel').catch(() => {})
        if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'Close', exact: true }).click({ timeout: 1000 }).catch(() => {})
        await page.evaluate(() => {
          const state = window.__organizerPreviewCaptures
          if (state) {
            window.Capacitor.nativePromise = state.nativePromise
            for (const type of state.events) document.removeEventListener(type, state.onEvent, true)
          }
          delete window.__organizerPreviewCaptures
          document.querySelector('#organizer-scroll-fixture')?.remove()
          window.scrollTo(0, 0)
        })
      }
    }
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateUiScale', 100))
    // A failed first tap shows where each touch landed, when the browser
    // created it (`timeStamp`) and the page handled it (`at`), and whether a
    // tab's actions opened instead.
    await page.evaluate(() => {
      const events = window.__organizerTapEvents = []
      const describe = element => element && (element.className?.baseVal ?? element.className)
      for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click', 'contextmenu']) {
        document.addEventListener(type, event => events.push({
          type,
          at: Math.round(performance.now()),
          timeStamp: Math.round(event.timeStamp),
          x: Math.round(event.clientX),
          y: Math.round(event.clientY),
          target: describe(event.target),
          tabId: event.target.closest?.('[data-tab-id]')?.dataset.tabId ?? null,
        }), true)
      }
    })
    // A new touch must select a card immediately after release, while the
    // page is still settling. Use real touch input: locator.click() waits for
    // inert overlays to become interactive and would hide this regression.
    for (const [speed, target] of [[25, first], [100, first], [100, second]]) {
      await page.evaluate(speed => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateAnimationSpeed', speed), speed)
      const start = await pointFor('.capacitorPhoneTabSwitcherButton')
      await touch('touchStart', start)
      for (let step = 1; step <= 8; step++) {
        await touch('touchMove', { ...start, y: start.y + step * 20 })
        await page.waitForTimeout(40)
      }
      await expect(movingPage).toHaveCount(1)
      const card = await pointFor(`.capacitorPhoneTabTarget[data-tab-id="${target}"] .capacitorPhoneTabTitle`)
      await touch('touchEnd')
      await expect(page.locator('.capacitorPhoneTabOverlay')).not.toHaveClass(/organizerGesture/)
      // A settling page is slow to handle the touches, so lift the finger
      // 60 ms after it went down on the input clock. Otherwise this tap can
      // become a press longer than the 400 ms that opens the card's actions.
      await tapOnInputClock(session, card)
      try {
        await expect.poll(presented, { message: `first tap after releasing a pull must select the card at ${speed}% speed` }).toBe(target)
      } catch (error) {
        await rethrowWithAndroidState(error, page, 'header-organizer-first-tap', ({ card, target, first, second }) => {
          const title = document.querySelector(`.capacitorPhoneTabTarget[data-tab-id="${target}"] .capacitorPhoneTabTitle`)
          const hit = document.elementFromPoint(card.x, card.y)
          return {
            now: Math.round(performance.now()),
            tabs: { target, first, second },
            card,
            hit: hit && { className: hit.className?.baseVal ?? hit.className, tabId: hit.closest('[data-tab-id]')?.dataset.tabId ?? null },
            targetTitle: title?.getBoundingClientRect().toJSON() ?? null,
            overlay: document.querySelector('.capacitorPhoneTabOverlay')?.className ?? null,
            swipePage: !!document.querySelector('.organizerSwipePage'),
            sheet: document.querySelector('dialog.mobileSheet[open]')?.textContent.trim().slice(0, 200) ?? null,
            focused: document.activeElement?.className ?? null,
            events: window.__organizerTapEvents?.slice(-60) ?? null,
          }
        }, { card, target, first, second })
      }
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('dialog.mobileSheet[open]')).toHaveCount(0)
      await page.locator('.capacitorPhoneTabSwitcherButton').click()
      await expect(dialog).toBeVisible()
      await page.locator(`.capacitorPhoneTabTarget[data-tab-id="${second}"]`).click()
      await expect(dialog).toHaveCount(0)
      await expect.poll(presented).toBe(second)
      await expect(page.locator('.organizerSwipePage, .capacitorPhoneTabOverlay')).toHaveCount(0)
    }
    for (const [scale, motion] of [[100, 'off'], [125, 'off'], [125, 'on']]) {
      await page.evaluate(async ({ scale, motion }) => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        await store.dispatch('updateUiScale', scale)
        await store.dispatch('updateReducedMotion', motion)
      }, { scale, motion })
      for (const selector of ['.logo', '.navSearchButton', '.capacitorPhoneTabSwitcherButton', '.profileTrigger', '.settingsButton']) {
        if (!await page.locator(selector).isVisible()) continue
        const point = await pointFor(selector)
        await touch('touchStart', point)
        await touch('touchMove', { ...point, y: point.y + 45 })
        await expect(dialog).toBeVisible()
        await expect(page.locator('.capacitorPhoneTabOverlay')).toHaveClass(/organizerGesture/)
        if (motion === 'off') {
          await expect(movingPage).toHaveCount(1)
          const initial = await movingPage.boundingBox()
          await touch('touchMove', { ...point, y: point.y + 100 })
          const later = await movingPage.boundingBox()
          assert.ok(later.width < initial.width, 'the page must shrink as the finger moves')
        }
        // Full travel must land exactly on the current card, including a
        // fractional UI scale, before the finger releases.
        await touch('touchMove', { ...point, y: point.y + 320 })
        if (motion === 'off') {
          const from = await movingPage.boundingBox()
          const to = await page.locator(`.capacitorPhoneTabTarget[data-tab-id="${second}"] .capacitorTabPreview`).boundingBox()
          assert.ok(Math.abs(from.x - to.x) < 1 && Math.abs(from.y - to.y) < 1 && Math.abs(from.width - to.width) < 1,
            `live page must meet its preview: ${JSON.stringify({ from, to })}`)
        }
        await touch('touchEnd')
        await expect(page.locator('.organizerGesture, .organizerSwipePage')).toHaveCount(0)
        await expect(dialog).toBeVisible()
        await expect.poll(presented).toBe(second)
        await expect(page.locator('.settingsWindow, .quickSettingsMenu')).toHaveCount(0)
        await expect(page.locator('.topNav .ft-input')).toBeHidden()
        await dialog.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(dialog).toHaveCount(0)
      }
    }
    await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      await store.dispatch('updateUiScale', 100)
      await store.dispatch('updateReducedMotion', 'off')
    })
    for (const ending of ['short', 'reverse', 'cancel', 'resize']) {
      const point = await pointFor('.capacitorPhoneTabSwitcherButton')
      await touch('touchStart', point)
      await touch('touchMove', { ...point, y: point.y + (ending === 'reverse' ? 160 : 40) })
      await expect(movingPage).toHaveCount(1)
      if (ending === 'reverse') await touch('touchMove', { ...point, y: point.y + 5 })
      if (ending === 'resize') await page.evaluate(() => window.dispatchEvent(new Event('resize')))
      await page.waitForTimeout(400)
      await touch(ending === 'cancel' ? 'touchCancel' : 'touchEnd')
      await expect(dialog).toHaveCount(0)
      await expect(movingPage).toHaveCount(0)
      await expect.poll(presented).toBe(second)
    }
    // Opening the active card below a long list must scroll the organizer
    // before measuring the destination, without moving the underlying page.
    // Keep the active card below the viewport even in the compact two-column grid.
    for (let index = 0; index < 10; index++) {
      await tap('.capacitorPhoneTabSwitcherButton')
      await dialog.getByRole('button', { name: 'New Tab', exact: true }).click()
      await expect(dialog).toHaveCount(0)
    }
    const last = await presented()
    const point = await pointFor('.capacitorPhoneTabSwitcherButton')
    await touch('touchStart', point)
    await touch('touchMove', { ...point, y: point.y + 320 })
    await expect(movingPage).toHaveCount(1)
    const activePreview = page.locator(`.capacitorPhoneTabTarget[data-tab-id="${last}"] .capacitorTabPreview`)
    const from = await movingPage.boundingBox()
    const to = await activePreview.boundingBox()
    assert.ok(to.y > 0 && to.y + to.height <= await page.evaluate(() => innerHeight), 'active card must be in view')
    assert.ok(Math.abs(from.y - to.y) < 1 && Math.abs(from.x - to.x) < 1, 'scrolled card must remain the destination')
    await touch('touchEnd')
    await expect(movingPage).toHaveCount(0)
    await page.locator(`.capacitorPhoneTabTarget[data-tab-id="${second}"]`).click()
    await expect(dialog).toHaveCount(0)
    // Horizontal swipes and taps still work after repeated pull cancellation.
    await swipe('.capacitorPhoneTabSwitcherButton', 170)
    await expect.poll(presented).toBe(first)
    await tap('.navSearchButton')
    await expect(page.locator('.topNav .ft-input')).toBeFocused()
    await page.locator('.topNav .ft-input').fill('keep this draft')
    // A failure shows which touch, pointer, click and focus events the drag
    // and the close tap below reached.
    await page.evaluate(() => {
      const events = []
      const recording = new AbortController()
      window.__closeSearchTrace = { events, stop: () => recording.abort() }
      for (const type of ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup', 'pointercancel', 'click', 'contextmenu', 'focusin', 'focusout']) {
        document.addEventListener(type, event => events.push({
          type,
          at: Math.round(performance.now()),
          target: event.target.closest?.('button')?.className ?? event.target.nodeName,
        }), { capture: true, passive: true, signal: recording.signal })
      }
    })
    const inputPoint = await pointFor('.topNav .ft-input')
    await touch('touchStart', inputPoint)
    await touch('touchMove', { ...inputPoint, y: inputPoint.y + 180 })
    await touch('touchEnd')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.topNav .ft-input')).toHaveValue('keep this draft')
    await tap('.closeMobileSearch')
    try {
      await expect(page.locator('.topNav .ft-input')).toBeHidden()
    } catch (error) {
      await rethrowWithAndroidState(error, page, 'header-organizer-close-search', () => ({
        now: Math.round(performance.now()),
        events: window.__closeSearchTrace?.events ?? null,
        active: document.activeElement?.className ?? null,
        close: document.querySelector('.closeMobileSearch')?.getBoundingClientRect().toJSON() ?? null,
        viewport: { width: innerWidth, height: innerHeight, visualHeight: visualViewport?.height, scrollY },
        topNav: document.querySelector('.topNav')?.className ?? null,
      }))
    }
    await tap('.capacitorPhoneTabSwitcherButton')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateCapacitorLayoutMode', 'tablet'))
    const tabletPoint = await pointFor('.logo')
    await touch('touchStart', tabletPoint)
    await touch('touchMove', { ...tabletPoint, y: tabletPoint.y + 180 })
    await touch('touchEnd')
    await expect(dialog).toHaveCount(0)
  } catch (error) {
    // Keep the failure visible when restoring the state fails too.
    failure = error
    throw error
  } finally {
    try {
      try {
        await touch('touchCancel').catch(() => {})
        await page.evaluate(() => window.__closeSearchTrace?.stop()).catch(() => {})
        // A closing organizer detaches its button, which must not hide the failure.
        const close = page.locator('#capacitor-phone-tab-dialog').getByRole('button', { name: 'Close', exact: true })
        if (await close.isVisible()) await close.click({ timeout: 5000 }).catch(() => {})
        // The phone search covers the header's tab switcher, which the later
        // tests in this file pull, so close it when a failure left it open.
        const closeSearch = page.locator('.closeMobileSearch')
        if (await closeSearch.isVisible()) await closeSearch.click({ timeout: 5000 }).catch(() => {})
      } finally {
        if (saved) {
          const errors = []
          for (const [key, value] of Object.entries(saved.settings)) {
            await page.evaluate(({ key, value }) => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('update' + key, value), { key, value })
              .catch(error => { errors.push(new Error(`Could not restore ${key}`, { cause: error })) })
          }
          await page.evaluate(saved => {
            const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
            store.commit('setTabsState', saved.tabs)
            store.commit('setPresentedTab', saved.tabs.presentedTabId)
            location.hash = saved.route
          }, saved).catch(error => { errors.push(new Error('Could not restore tabs and route', { cause: error })) })
          // eslint-disable-next-line no-unsafe-finally -- unrestored emulator state must fail the run
          if (errors.length) throw new AggregateError(failure ? [failure, ...errors] : errors, 'Could not fully restore Android test state')
        }
      }
    } finally {
      clearTimeout(keepAlive)
      await session.detach().catch(() => {})
      await browser.close()
    }
  }
})

test('Android header keeps native panning only while the phone organizer is unavailable', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const session = await browser.contexts()[0].newCDPSession(page)
  const touch = (type, point) => session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] })
  const originalScroll = await page.evaluate(() => window.scrollY)
  const keepAlive = setTimeout(() => {}, 60_000)
  const saved = await page.evaluate(() => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
    return { EnableMobileTabs: store.getters.getEnableMobileTabs, CapacitorLayoutMode: store.getters.getCapacitorLayoutMode }
  })
  try {
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateCapacitorLayoutMode', 'phone'))
    await page.locator('.app > .routerView').waitFor()
    await page.evaluate(() => {
      const fixture = document.createElement('div')
      fixture.id = 'header-pan-fixture'
      fixture.style.height = '2400px'
      document.querySelector('.app > .routerView').prepend(fixture)
    })
    for (const [layout, tabs, expected] of [
      // The organizer's header owns its touches, so a busy phone cannot cancel
      // a pull halfway, which it does for touches that may pan the page.
      ['phone', true, 'none'], ['phone', false, 'pan-y'],
      ['phone', true, 'none'], ['tablet', true, 'pan-y'],
    ]) {
      await page.evaluate(async ({ layout, tabs }) => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        await store.dispatch('updateCapacitorLayoutMode', layout)
        await store.dispatch('updateEnableMobileTabs', tabs)
      }, { layout, tabs })
      await expect(page.locator('.topNav'), `${layout} header with tabs ${tabs ? 'enabled' : 'disabled'}`)
        .toHaveCSS('touch-action', expected)
      if (layout === 'phone') {
        await page.evaluate(() => window.scrollTo(0, 400))
        const initial = await page.evaluate(() => window.scrollY)
        const box = await page.locator('.topNav').boundingBox()
        const point = { x: box.x + box.width / 2, y: box.y + box.height - 4 }
        await touch('touchStart', point)
        for (let step = 1; step <= 8; step++) {
          await touch('touchMove', { ...point, y: point.y - Math.min(48, point.y - 2) * step / 8 })
          await page.waitForTimeout(30)
        }
        await touch('touchEnd')
        if (tabs) {
          // Let a pan the header had allowed reach the page before measuring.
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          assert.equal(await page.evaluate(() => window.scrollY), initial, 'an upward drag on the organizer header must not pan the page')
        } else {
          await expect.poll(() => page.evaluate(() => window.scrollY),
            { message: 'an upward header drag must scroll with mobile tabs disabled' }).toBeGreaterThan(initial + 5)
        }
        await expect(page.locator('#capacitor-phone-tab-dialog')).toHaveCount(0)
      }
    }
  } finally {
    await touch('touchCancel').catch(() => {})
    await page.evaluate(scroll => { document.querySelector('#header-pan-fixture')?.remove(); window.scrollTo(0, scroll) }, originalScroll)
    await page.evaluate(async saved => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      for (const [key, value] of Object.entries(saved)) await store.dispatch('update' + key, value)
    }, saved)
    await session.detach()
    await browser.close()
    clearTimeout(keepAlive)
  }
})

test('Android organizer unmount releases its modal lock during committed settlement', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const session = await browser.contexts()[0].newCDPSession(page)
  const keepAlive = setTimeout(() => {}, 60_000)
  const saved = await page.evaluate(async () => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
    const values = { CapacitorLayoutMode: 'phone', EnableMobileTabs: true, ReducedMotion: 'off', AnimationSpeed: 25 }
    const settings = Object.fromEntries(Object.keys(values).map(key => [key, store.getters['get' + key]]))
    for (const [key, value] of Object.entries(values)) await store.dispatch('update' + key, value)
    return { settings, overflow: document.documentElement.style.overflow }
  })
  const touch = (type, point) => session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] })
  try {
    // A failure shows whether the pull reached the header, which way the
    // gesture went, and whether the organizer opened (or prewarmed) and closed.
    await page.evaluate(() => {
      const trace = window.__organizerUnmountTrace = { events: [] }
      const describe = element => element && (element.className?.baseVal ?? element.className)
      trace.pointer = event => trace.events.push({
        type: event.type,
        at: Math.round(performance.now()),
        y: Math.round(event.clientY),
        target: describe(event.target),
        header: !!event.target.closest?.('.topNavInner'),
      })
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) document.addEventListener(type, trace.pointer, true)
      let overlay = null
      trace.observer = new MutationObserver(() => {
        const next = describe(document.querySelector('.capacitorPhoneTabOverlay')) ?? null
        if (next !== overlay) trace.events.push({ type: 'overlay', at: Math.round(performance.now()), overlay: next, swipePage: !!document.querySelector('.organizerSwipePage') })
        overlay = next
      })
      trace.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
    })
    const box = await page.locator('.capacitorPhoneTabSwitcherButton').boundingBox()
    assert.ok(box)
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await touch('touchStart', point)
    for (let step = 1; step <= 8; step++) {
      await touch('touchMove', { ...point, y: point.y + step * 20 })
      // Playwright's injected script listens to touches without `passive`,
      // so Chromium waits for the page to handle each touch and cancels the
      // whole touch when one waits for more than a second. The app's own
      // listeners let a finger's moves through without waiting, but drawing
      // the opening organizer can keep a busy emulator's page that long. Move
      // again only once the page has drawn this move.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve))))
    }
    await expect(page.locator('.organizerGesture')).toHaveCount(1)
    await expect(page.locator('.organizerSwipePage')).toHaveCount(1)
    // Observe the commit inside the page and unmount synchronously on that
    // frame, before CDP round trips on a slow emulator can outlast the
    // settlement animation.
    const teardownPromise = page.evaluate(() => new Promise((resolve, reject) => {
      const cleanup = () => {
        observer.disconnect()
        clearTimeout(timer)
      }
      const check = () => {
        if (document.querySelector('.organizerGesture')) return
        if (getComputedStyle(document.documentElement).overflow !== 'hidden') return
        cleanup()
        if (!document.querySelector('.organizerSwipePage')) {
          reject(new Error('the committed gesture must still be settling'))
          return
        }
        const app = document.querySelector('#app').__vue_app__
        const store = app.config.globalProperties.$store
        app.unmount()
        resolve({ overflow: document.documentElement.style.overflow, promptOpen: store.getters.isAnyPromptOpen })
      }
      const observer = new MutationObserver(check)
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] })
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
      const timer = setTimeout(() => {
        cleanup()
        reject(new Error(`timed out waiting for committed settlement: gesture=${Boolean(document.querySelector('.organizerGesture'))}, swipePage=${Boolean(document.querySelector('.organizerSwipePage'))}, overflow=${getComputedStyle(document.documentElement).overflow}`))
      }, 15_000)
      check()
    }))
    await touch('touchEnd')
    const teardown = await teardownPromise
    assert.equal(teardown.overflow, saved.overflow, 'unmount must release the root scroll lock')
    assert.equal(teardown.promptOpen, false, 'unmount must remove the organizer prompt')
  } catch (error) {
    await rethrowWithAndroidState(error, page, 'header-organizer-unmount', () => {
      const store = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$store
      const button = document.querySelector('.capacitorPhoneTabSwitcherButton')
      return {
        now: Math.round(performance.now()),
        events: window.__organizerUnmountTrace?.events ?? null,
        button: button && { rect: button.getBoundingClientRect().toJSON(), expanded: button.getAttribute('aria-expanded') },
        overlay: document.querySelector('.capacitorPhoneTabOverlay')?.className ?? null,
        rootOverflow: getComputedStyle(document.documentElement).overflow,
        store: store && {
          layout: store.getters.getCapacitorLayoutMode,
          mobileTabs: store.getters.getEnableMobileTabs,
          promptOpen: store.getters.isAnyPromptOpen,
          tabs: store.getters.getTabs.length,
          activeTabId: store.getters.getActiveTabId,
        },
        presentedTab: document.querySelector('.tabContent[aria-hidden="false"]')?.dataset.tabId ?? null,
      }
    })
  } finally {
    await touch('touchCancel').catch(() => {})
    await page.reload()
    await page.locator('.profileTrigger').waitFor()
    await page.evaluate(async saved => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      for (const [key, value] of Object.entries(saved.settings)) await store.dispatch('update' + key, value)
    }, saved)
    await session.detach()
    await browser.close()
    clearTimeout(keepAlive)
  }
})
