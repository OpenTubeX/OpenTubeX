import { test, expect, goTo, goToSettingsSection, setWindowSize, waitForAppReady, openCustomThemeEditor } from '../../helpers/app.mjs'

test.use({
  seed: {
    settings: { currentLocale: 'en-US', fetchSubscriptionsAutomatically: false, enableHomeRecommendations: true },
    profiles: [{
      _id: 'allChannels',
      name: 'All Channels',
      bgColor: '#000000',
      textColor: '#FFFFFF',
      subscriptions: [{ id: `UC${'0'.repeat(22)}`, name: 'Alpha Channel', thumbnail: '' }]
    }]
  }
})

const surfaces = [
  {
    name: 'subscription options',
    trigger: '.channel .buttonList',
    popup: '.profileDropdown',
    alignment: 'end',
    async open(page, positionTrigger) {
      await goTo(page, 'subscribedchannels')
      await positionTrigger?.(page.locator(this.trigger))
      const button = page.getByRole('button', { name: 'Subscription settings', exact: true })
      if (positionTrigger) await button.evaluate(element => element.click())
      else await button.click()
    }
  },
  {
    name: 'help tooltip',
    trigger: '.settingsContent .select .selectTooltip .button',
    popup: 'body > [role="tooltip"]',
    alignment: 'center',
    async open(page, positionTrigger) {
      await goTo(page, 'settings')
      await positionTrigger?.(page.locator(this.trigger).first())
      await page.locator(this.trigger).first().focus()
    }
  },
  {
    name: 'color picker',
    trigger: '.customThemeEditor .colorFieldTrigger',
    popup: '.colorPickerPopover',
    alignment: 'start',
    async open(page, positionTrigger) {
      await goToSettingsSection(page, 'appearance')
      await openCustomThemeEditor(page)
      await positionTrigger?.(page.locator(this.trigger).first())
      const button = page.locator(this.trigger).first()
      if (positionTrigger) await button.evaluate(element => element.click())
      else await button.click()
    }
  },
  {
    name: 'portaled icon menu',
    trigger: '.recommendationOptions .iconButton',
    popup: '.recommendationOptionsPopover',
    alignment: 'end',
    async open(page, positionTrigger) {
      await goTo(page, 'home')
      await positionTrigger?.(page.locator(this.trigger))
      const button = page.locator(this.trigger)
      if (positionTrigger) await button.evaluate(element => element.click())
      else await button.click()
    }
  }
]

async function waitForPopupLayout(popup) {
  await expect.poll(() => popup.evaluate(element => element.getAnimations().length)).toBe(0)
  let previousGeometry
  await expect.poll(async () => {
    const geometry = await popup.evaluate(element => {
      const rect = element.getBoundingClientRect()
      return [rect.left, rect.top, rect.width, rect.height].join(',')
    })
    const settled = geometry === previousGeometry
    previousGeometry = geometry
    return settled
  }).toBe(true)
}

for (const anchors of [true, false]) {
  // The help tooltip and portaled icon menu have dedicated scrolling tests below.
  for (const surface of surfaces.filter(({ name }) => ['subscription options', 'color picker'].includes(name))) {
    test(`${surface.name} follows its trigger with anchors ${anchors}`, { tag: anchors ? ['@scale'] : [] }, async ({ page, uiScale }, testInfo) => {
      if (!anchors) {
        await page.addInitScript(() => {
          const supports = CSS.supports.bind(CSS)
          CSS.supports = (...args) => args[0] === 'position-anchor' ? false : supports(...args)
        })
        await page.reload()
        await waitForAppReady(page)
      }
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await surface.open(page)
      const popup = page.locator(surface.popup).filter({ visible: true })
      await expect(popup).toBeVisible()
      // Let opening transitions, font loads and ResizeObserver notifications settle.
      await waitForPopupLayout(popup)
      const result = await page.evaluate(async ({ triggerSelector, popupSelector }) => {
        const trigger = document.querySelector(triggerSelector)
        const popup = Array.from(document.querySelectorAll(popupSelector))
          .find(element => element.checkVisibility())
        const measure = () => {
          const button = Element.prototype.getBoundingClientRect.call(trigger)
          const menu = Element.prototype.getBoundingClientRect.call(popup)
          return {
            x: menu.left - button.left,
            y: menu.top - button.top,
            left: menu.left,
            right: menu.right,
            top: menu.top,
            bottom: menu.bottom
          }
        }
        const frame = () => new Promise(requestAnimationFrame)
        await frame()
        await frame()
        // Start with the popup centered, so the viewport margins clamp neither
        // position: a popup at an edge moves less than its trigger.
        const opened = measure()
        const center = innerWidth / 2 - (opened.left + opened.right) / 2
        trigger.style.translate = `${center}px 0px`
        window.dispatchEvent(new Event('scroll'))
        for (let i = 0; i < 6; i++) await frame()
        const initial = measure()
        const shift = 32
        let reads = 0
        const original = trigger.getBoundingClientRect
        trigger.getBoundingClientRect = function () { reads++; return original.call(this) }
        try {
          trigger.style.translate = `${center + shift}px 0px`
          // Ancestor transforms and scrolling are followed by CSS, without
          // writing new offsets or measuring the trigger on a scroll callback.
          window.dispatchEvent(new Event('scroll'))
          for (let i = 0; i < 6; i++) await frame()
          const moved = measure()
          // Keep menus inside the viewport when scrolling or layout changes
          // would otherwise carry their anchors past an edge.
          trigger.style.translate = `${innerWidth}px ${innerHeight}px`
          window.dispatchEvent(new Event('scroll'))
          for (let i = 0; i < 6; i++) await frame()
          const edge = measure()
          return {
            reads,
            deltaX: moved.x - initial.x,
            deltaY: moved.y - initial.y,
            shift: moved.left - initial.left,
            fits: edge.left >= 7 && edge.right <= innerWidth - 7 &&
              edge.top >= 7 && edge.bottom <= innerHeight - 7
          }
        } finally {
          trigger.getBoundingClientRect = original
          trigger.style.removeProperty('translate')
        }
      }, { triggerSelector: surface.trigger, popupSelector: surface.popup })
      expect(result.deltaX).toBeCloseTo(0, 0)
      expect(result.deltaY).toBeCloseTo(0, 0)
      expect(Math.abs(result.shift)).toBeCloseTo(32, 0)
      expect(result.fits).toBe(true)
      if (anchors) expect(result.reads).toBe(0)
      else expect(result.reads).toBeGreaterThan(0)
      if (surface.name === 'subscription options' && uiScale === 100 && anchors) {
        const buttonBounds = await page.locator(surface.trigger).boundingBox()
        const popupBounds = await popup.boundingBox()
        expect(buttonBounds, 'subscription options trigger remains visible for capture').not.toBeNull()
        expect(popupBounds, 'subscription options popup remains visible for capture').not.toBeNull()
        const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
        const x = Math.max(0, Math.min(buttonBounds.x, popupBounds.x) - 24)
        const y = Math.max(0, Math.min(buttonBounds.y, popupBounds.y) - 24)
        await page.screenshot({
          path: testInfo.outputPath('subscription-options.png'),
          clip: {
            x,
            y,
            width: Math.min(viewport.width, Math.max(buttonBounds.x + buttonBounds.width, popupBounds.x + popupBounds.width) + 24) - x,
            height: Math.min(viewport.height, Math.max(buttonBounds.y + buttonBounds.height, popupBounds.y + popupBounds.height) + 24) - y
          }
        })
      }
    })
  }
}

test('portaled icon menu stays within viewport bounds during real page scrolling', { tag: '@scale' }, async ({ app, page, uiScale }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // 700 CSS pixels at every UI Scale: taller than the phone layout, which shows the
  // menu in a bottom sheet, and short enough that the menu shrinks below the chrome
  await setWindowSize(app, page, { width: 1200, height: Math.round(700 * uiScale / 100) })
  await surfaces.find(surface => surface.name === 'portaled icon menu').open(page)
  const popup = page.locator('.recommendationOptionsPopover')
  await waitForPopupLayout(popup)
  await page.locator('.homePage').evaluate(element => { element.style.minBlockSize = `${innerHeight * 3}px` })
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight))
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
  await expect.poll(() => popup.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const chrome = Math.max(...['.topNav', '.tabBar.position-top'].map(selector => (
      document.querySelector(selector)?.getBoundingClientRect().bottom ?? 0
    )))
    return rect.top >= chrome + 3 && rect.bottom <= innerHeight - 7
  })).toBe(true)
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect.poll(() => popup.evaluate(element => {
    const button = document.querySelector('.recommendationOptions .iconButton').getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    return Math.abs(rect.right - button.right)
  })).toBeLessThanOrEqual(1)
})
test('help tooltip stays within viewport bounds during real nested scrolling', { tag: '@scale' }, async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await setWindowSize(app, page, { width: 1200, height: 500 })
  await goToSettingsSection(page, 'layout')
  const trigger = page.locator('.settingsContent .settingsRowTooltip .button').first()
  await trigger.focus()
  const popup = page.locator('body > [role="tooltip"]').filter({ visible: true })
  await expect(popup).toBeVisible()
  await waitForPopupLayout(popup)
  await trigger.evaluate(element => {
    const original = element.getBoundingClientRect
    window.tooltipTriggerReads = 0
    element.getBoundingClientRect = function () { window.tooltipTriggerReads++; return original.call(this) }
  })
  const scroller = page.locator('.settingsContent')
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await expect.poll(() => popup.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return bounds.top >= 7 && bounds.bottom <= innerHeight - 7
  })).toBe(true)
  expect(await page.evaluate(() => window.tooltipTriggerReads)).toBe(0)
  const overflowBetweenFrames = await popup.evaluate(async element => {
    const overflow = []
    window.dispatchEvent(new Event('scroll'))
    for (let i = 0; i < 3; i++) {
      await new Promise(requestAnimationFrame)
      const bounds = element.getBoundingClientRect()
      overflow.push(Math.max(0, 7 - bounds.top, bounds.bottom - innerHeight + 7))
    }
    return Math.max(...overflow)
  })
  expect(overflowBetweenFrames, 'an active viewport correction persists between scroll frames').toBeLessThanOrEqual(1)
  await scroller.evaluate(element => { element.scrollTop = 0 })
  await expect.poll(() => popup.evaluate(element => {
    const trigger = document.querySelector('.settingsContent .settingsRowTooltip .button')
    const button = Element.prototype.getBoundingClientRect.call(trigger)
    const menu = element.getBoundingClientRect()
    const preferredLeft = element.classList.contains('bottom-left')
      ? button.right - menu.width
      : button.left + (button.width - menu.width) / 2
    const left = Math.max(8, Math.min(preferredLeft, innerWidth - menu.width - 8))
    // Settings rows show their help above it, where it fits.
    const preferredTop = menu.bottom <= button.top ? button.top - menu.height - 16 : button.bottom + 16
    const top = Math.max(8, Math.min(preferredTop, innerHeight - menu.height - 8))
    return Math.max(Math.abs(menu.left - left), Math.abs(menu.top - top))
  })).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => window.tooltipTriggerReads)).toBe(0)
})
