import { createServer } from 'node:http'

import { test, expect, goTo, goToSettingsSection, latestSettings, readDatastore } from '../../helpers/app.mjs'
import { createInternetProbe, INTERNET_CHECK_URL } from '../../../src/renderer/helpers/internetConnectivity.js'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({ seed: { settings: { fetchSubscriptionsAutomatically: false, currentLocale: 'en-US' } } })

test.describe('full-window connection banner', () => {
  test.use({
    seed: {
      settings: {
        fetchSubscriptionsAutomatically: false,
        videoPlaybackEngine: 'built-in',
        ytDlpPlaybackEngineDefaultMigration: true,
        animationSpeed: 0,
        currentLocale: 'en-US',
      }
    }
  })

  test('reconnecting banner spans full-window playback', { tag: '@scale' }, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    await page.locator('video.player').evaluate(video => video.pause())
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route(INTERNET_CHECK_URL, route => route.abort('internetdisconnected'))
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      window.dispatchEvent(new Event('offline'))
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
      window.dispatchEvent(new Event('online'))
    })
    const banner = page.locator('.connectionStatus')
    const player = page.locator('.ftVideoPlayer')
    await expect(banner).toHaveText('Connection lost. Trying to reconnect…')
    const fullWindowButton = player.locator('.full-window-button')
    const toggleFullWindow = async () => {
      // Moving the tab bar resizes the player over several frames. A click that
      // lands in between scrolls the page, which turns the player into the
      // mini player and hides the button.
      await expect.poll(() => fullWindowButton.evaluate(async button => {
        const before = button.getBoundingClientRect()
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const bounds = button.getBoundingClientRect()
        const hit = document.elementFromPoint((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2)
        const settled = ['left', 'top', 'right', 'bottom'].every(side => before[side] === bounds[side])
        return settled && bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight && button.contains(hit)
          ? 'reachable'
          : `${settled ? '' : 'moving, '}left ${bounds.left}, right ${bounds.right}, top ${bounds.top}, bottom ${bounds.bottom}, window ${innerWidth}x${innerHeight}, scrolled ${document.documentElement.scrollLeft},${document.documentElement.scrollTop}`
      }), { message: 'The Full Window button must settle inside the window, uncovered' }).toBe('reachable')
      await fullWindowButton.click()
    }
    const expectPlayerAboveBanner = async () => {
      await expect(player).toBeVisible()
      await expect(banner).toBeVisible()
      await expect.poll(async () => {
        const videoBounds = await player.boundingBox()
        const statusBounds = await banner.boundingBox()
        if (!videoBounds || !statusBounds) return Infinity
        return Math.abs(videoBounds.y + videoBounds.height - statusBounds.y)
      }, { message: 'Full-window player must clear the visible connection banner' }).toBeLessThan(1)
    }
    const expectBounds = async (left, right, bottom) => {
      await expect.poll(() => banner.evaluate((element, { left, right, bottom }) => {
        const bounds = element.getBoundingClientRect()
        return Math.max(
          Math.abs(bounds.left - left),
          Math.abs(window.innerWidth - bounds.right - right),
          Math.abs(window.innerHeight - bounds.bottom - bottom)
        )
      }, { left, right, bottom })).toBeLessThan(1)
    }
    for (const direction of ['ltr', 'rtl']) {
      await page.evaluate(direction => { document.documentElement.dir = direction }, direction)
      for (const position of ['left', 'right', 'top', 'bottom']) {
        await page.evaluate(position => {
          const store = window.$store
          store.commit('setTabBarPosition', position)
          store.commit('setVerticalTabBarWidth', 280)
        }, position)
        const left = position === 'left' ? 280 : 0
        const right = position === 'right' ? 280 : 0
        const tabBar = page.locator('.tabBar')
        await expect(tabBar).toHaveClass(new RegExp(`position-${position}`))
        const bottom = position === 'bottom' ? (await tabBar.boundingBox()).height : 0
        await expectBounds(left, right, bottom)
        // The page kept behind Watch keeps its width, which must not outgrow
        // the narrower tab and let the window scroll sideways.
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
          'The window must not scroll sideways').toBeLessThanOrEqual(0)
        await toggleFullWindow()
        await expect(player).toHaveClass(/fullWindow/)
        await expectBounds(0, 0, 0)
        await expectPlayerAboveBanner()
        await toggleFullWindow()
        await expect(player).not.toHaveClass(/fullWindow/)
        await expectBounds(left, right, bottom)
      }
    }
    // Wrapped translations and resizing must resize the reserved area too.
    await toggleFullWindow()
    await page.evaluate(() => {
      const store = window.$store
      store.commit('setShowProgressBarToast', false)
      store.commit('addProgressOperation', { id: 'e2e', icon: ['fas', 'arrows-rotate'], message: '', percentage: 0 })
    })
    await expect(page.locator('.app > .progressBar')).toBeVisible()
    for (const safeArea of ['0px', '24px']) {
      await page.evaluate(safeArea => document.documentElement.style.setProperty('--safe-area-inset-bottom', safeArea), safeArea)
      await expectPlayerAboveBanner()
    }
    await page.evaluate(() => {
      document.documentElement.style.removeProperty('--safe-area-inset-bottom')
      window.$store.commit('removeProgressOperation', 'e2e')
    })
    await banner.evaluate(element => { element.style.fontSize = '28px' })
    await page.setViewportSize({ width: 480, height: 800 })
    await expectPlayerAboveBanner()
    await page.route(INTERNET_CHECK_URL, route => route.fulfill({ status: 204 }))
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(banner).toHaveText('Back online')
    await expect(banner).toBeHidden()
    await expect.poll(() => player.evaluate(element => Math.abs(innerHeight - element.getBoundingClientRect().bottom))).toBeLessThan(1)
  })
})

test('connection banner reserves page and settings space', { tag: '@scale' }, async ({ page }) => {
  await page.evaluate(() => {
    const store = window.$store
    store.commit('setTabBarPosition', 'left')
    // Exercise range clamping independently of responsive scroll anchoring.
    document.documentElement.style.overflowAnchor = 'none'
    const content = document.createElement('div')
    content.dataset.connectionLayoutContent = ''
    content.style.height = '1600px'
    document.querySelector('.tabContent[aria-hidden="false"] .routerView').append(content)
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    window.dispatchEvent(new Event('offline'))
  })
  const banner = page.locator('.connectionStatus')
  await expect(banner).toBeVisible()
  await banner.evaluate(element => {
    element.style.fontSize = '28px'
    element.textContent = 'Connection lost. Trying to reconnect…'
  })
  const expectValidScrollEnd = async (maximumBeforeResize = Infinity) => {
    await expect.poll(() => page.evaluate(maximumBeforeResize => {
      const root = document.documentElement
      const maximum = root.scrollHeight - root.clientHeight
      const handle = document.querySelector('body > .os-scrollbar-vertical .os-scrollbar-handle')
      const fraction = Number(getComputedStyle(handle).getPropertyValue('--os-viewport-percent'))
      return Math.max(
        maximum <= maximumBeforeResize
          ? Math.abs(maximum - root.scrollTop)
          : Math.max(0, -root.scrollTop, root.scrollTop - maximum),
        Math.abs(root.clientHeight / fraction - root.scrollHeight)
      ) * devicePixelRatio
    }, maximumBeforeResize)).toBeLessThanOrEqual(2)
  }
  await page.setViewportSize({ width: 1600, height: 800 })
  await expect.poll(() => banner.evaluate(element => Math.abs(
    element.getBoundingClientRect().height -
    parseFloat(getComputedStyle(document.body).getPropertyValue('--connection-status-height'))
  ))).toBeLessThan(1)
  for (const width of [1600, 480, 1600]) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(async () => {
      const content = await page.locator('[data-connection-layout-content]').boundingBox()
      const status = await banner.boundingBox()
      if (!content || !status) return -Infinity
      return status.y - content.y - content.height
    }).toBeGreaterThanOrEqual(0)
    const maximumBeforeResize = await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => banner.evaluate(element => Math.abs(
      element.getBoundingClientRect().height -
      parseFloat(getComputedStyle(document.body).getPropertyValue('--connection-status-height'))
    ))).toBeLessThan(1)
    // Responsive content may grow even when the banner unwraps. Require
    // the bottom only when the actual scroll range stays the same or shrinks.
    await expectValidScrollEnd(maximumBeforeResize)
    if (width === 1600) {
      await expect.poll(async () => {
        const sidebar = await page.locator('.sideNav').boundingBox()
        const status = await banner.boundingBox()
        if (!sidebar || !status) return -Infinity
        return status.y - sidebar.y - sidebar.height
      }).toBeGreaterThanOrEqual(-1)
    }
  }
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await banner.evaluate(element => { element.style.fontSize = '' })
  await expectValidScrollEnd()
  // Restore the narrow header's full width and reveal its quick settings.
  await page.evaluate(() => {
    window.$store.commit('setTabBarPosition', 'top')
    window.scrollTo(0, 0)
  })
  await page.setViewportSize({ width: 480, height: 800 })
  await goTo(page, 'settings')
  await expect(page.locator('.settingsWindow')).toHaveClass(/maximized/)
  await expect.poll(async () => {
    const settings = await page.locator('.settingsWindow').boundingBox()
    const status = await banner.boundingBox()
    if (!settings || !status) return Infinity
    return Math.abs(settings.y + settings.height - status.y)
  }).toBeLessThan(1)
  await page.locator('.settingsWindowHeader').getByRole('button', { name: 'Close', exact: true }).click()
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    window.dispatchEvent(new Event('online'))
  })
  await expect(banner).toBeHidden()
  await expectValidScrollEnd()
})

for (const surface of ['sidebar', 'settings']) {
  test(`${surface} nested scrollers clear the connection banner`, { tag: '@scale' }, async ({ app, page, uiScale }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const resize = async (width, height) => {
      await app.electronApp.evaluate(({ BrowserWindow }, bounds) => {
        const window = BrowserWindow.getAllWindows()[0]
        window.setBounds({ ...window.getBounds(), ...bounds })
      }, { width: Math.round(width * uiScale / 100), height: Math.round(height * uiScale / 100) })
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height])
    }
    await resize(1600, 700)
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      window.dispatchEvent(new Event('offline'))
    })
    const banner = page.locator('.connection-status-holder .connectionStatus')
    await expect(banner).toBeVisible()
    await banner.evaluate(element => {
      element.style.fontSize = '40px'
      element.textContent = 'Connection lost. Trying to reconnect…'
    })
    if (surface === 'settings') {
      await goToSettingsSection(page, 'general')
      await page.locator('.settingsWindow').getByRole('button', { name: 'Maximize', exact: true }).click()
    }
    const scrollers = surface === 'sidebar'
      ? [page.locator('.sideNav .inner')]
      : [page.locator('.settingsMenu'), page.locator('.settingsContent')]
    for (const scroller of scrollers) {
      await scroller.evaluate(element => {
        // Keep this range-clamping check independent of native scroll anchoring.
        element.style.overflowAnchor = 'none'
        const content = element.querySelector(':scope > .section') ?? element
        const end = document.createElement(element.matches('menu') ? 'li' : 'div')
        end.dataset.connectionScrollEnd = ''
        end.style.height = '1200px'
        end.style.flexShrink = '0'
        content.append(end)
      })
    }
    const expectBannerMeasured = async () => {
      await expect.poll(() => page.evaluate(() => {
        const holder = document.querySelector('.connection-status-holder')
        const actualHeight = holder?.getBoundingClientRect().height ?? 0
        const measuredHeight = Number.parseFloat(getComputedStyle(document.body).getPropertyValue('--connection-status-height')) || 0
        return Math.abs(actualHeight - measuredHeight)
      })).toBeLessThan(1)
    }
    const expectNestedEnd = async (scroller, maximumBefore = Infinity) => {
      const scrollbar = scroller.locator(':scope > .os-scrollbar-vertical')
      await expect(scrollbar).toHaveClass(/os-scrollbar-visible/)
      await expect(scrollbar).not.toHaveClass(/os-scrollbar-unusable/)
      await expect.poll(() => scroller.evaluate((element, maximumBefore) => {
        const content = element.querySelector(':scope > .section, [data-connection-scroll-end]')
        const trackElement = element.querySelector(':scope > .os-scrollbar-vertical .os-scrollbar-track')
        const thumbElement = element.querySelector(':scope > .os-scrollbar-vertical .os-scrollbar-handle')
        if (!content || !trackElement || !thumbElement) return Infinity
        const style = getComputedStyle(element)
        const contentEnd = content.getBoundingClientRect().bottom +
          Number.parseFloat(getComputedStyle(content).marginBottom) + Number.parseFloat(style.paddingBottom)
        const viewportEnd = element.getBoundingClientRect().bottom - Number.parseFloat(style.borderBottomWidth)
        const maximum = element.scrollHeight - element.clientHeight
        const track = trackElement.getBoundingClientRect()
        const thumb = thumbElement.getBoundingClientRect()
        return Math.max(
          Math.max(0, -element.scrollTop, element.scrollTop - maximum),
          maximum <= maximumBefore ? Math.abs(contentEnd - viewportEnd) : Math.max(0, viewportEnd - contentEnd),
          Math.abs(thumb.height / track.height - element.clientHeight / element.scrollHeight) * track.height,
          maximum <= maximumBefore ? Math.abs(track.bottom - thumb.bottom) : 0
        ) * devicePixelRatio
      }, maximumBefore)).toBeLessThanOrEqual(2)
    }
    const triggers = [
      () => resize(surface === 'sidebar' ? 720 : 1200, 700),
      () => resize(1600, 900),
      () => banner.evaluate(element => { element.style.fontSize = '' }),
      async () => {
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
          window.dispatchEvent(new Event('online'))
        })
        await expect(banner).toBeHidden()
      }
    ]
    for (const trigger of triggers) {
      await expectBannerMeasured()
      const maximums = []
      for (const scroller of scrollers) {
        await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
        await expectNestedEnd(scroller)
        maximums.push(await scroller.evaluate(element => element.scrollHeight - element.clientHeight))
      }
      await trigger()
      await expectBannerMeasured()
      for (const [index, scroller] of scrollers.entries()) {
        await expectNestedEnd(scroller, maximums[index])
      }
    }
  })
}

test('internet probe works with browser web security enabled', async ({ app }) => {
  const probeUrl = `${INTERNET_CHECK_URL}?web-security`
  const { reachable, probeRequests } = await app.electronApp.evaluate(async ({ BrowserWindow, session }, { probeSource, url }) => {
    // Answer the probe in the main process. Playwright's context routes miss
    // requests from a new window it has not attached to yet.
    const probeSession = session.fromPartition('internet-probe-web-security')
    let probeRequests = 0
    probeSession.protocol.handle('https', request => {
      if (request.url !== url) return new Response(null, { status: 404 })
      probeRequests++
      return new Response(null, { status: 204 })
    })
    // Explicitly enforce the fetch restrictions that also apply to WebView,
    // independently of the app window configuration.
    const window = new BrowserWindow({ show: false, webPreferences: { webSecurity: true, session: probeSession } })
    try {
      await window.loadURL('about:blank')
      const reachable = await window.webContents.executeJavaScript(`
        (${probeSource})(fetch, ${JSON.stringify(url)})(new AbortController().signal)
      `)
      return { reachable, probeRequests }
    } finally {
      window.destroy()
      probeSession.protocol.unhandle('https')
    }
  }, { probeSource: createInternetProbe.toString(), url: probeUrl })
  expect(reachable).toBe(true)
  expect(probeRequests).toBe(1)
})

test('connection banner follows navbar coverage', { tag: '@scale' }, async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    window.dispatchEvent(new Event('offline'))
  })
  const banner = page.locator('.connection-status-holder')
  await expect(banner).toBeVisible()
  const bottomGap = () => banner.evaluate(element => window.innerHeight - element.getBoundingClientRect().bottom)
  await expect.poll(bottomGap).toBeCloseTo(60, 0)
  await goTo(page, 'settings')
  await expect(page.locator('.settingsWindow')).toHaveClass(/maximized/)
  await expect.poll(bottomGap).toBeCloseTo(0, 0)
  // The banner ignores pointer events, so make it hit-testable while probing.
  const bannerIsTopmost = (fromBottom = null) => banner.evaluate((element, fromBottom) => {
    const probe = document.createElement('style')
    probe.textContent = '.connection-status-holder, .connection-status-holder * { pointer-events: auto !important; }'
    document.head.append(probe)
    const rect = element.getBoundingClientRect()
    const y = fromBottom === null ? rect.top + rect.height / 2 : window.innerHeight - fromBottom
    const topmost = document.elementFromPoint(rect.left + rect.width / 2, y)
    probe.remove()
    return element.contains(topmost) && getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)'
  }, fromBottom)
  const statusGap = () => banner.locator('.connectionStatus').evaluate(element => window.innerHeight - element.getBoundingClientRect().bottom)
  await page.locator('.app').evaluate(element => element.classList.add('capacitorPhoneLayout'))
  await page.evaluate(() => document.documentElement.style.setProperty('--safe-area-inset-bottom', '24px'))
  // Settings ends above the banner and the safe area, so the banner's surface
  // has to cover the safe area instead of showing the page behind it.
  await expect.poll(statusGap).toBeCloseTo(24, 0)
  await expect.poll(bottomGap).toBeCloseTo(0, 0)
  await expect.poll(() => bannerIsTopmost(12)).toBe(true)
  // On phones the progress bar sits above the navigation bar, behind Settings,
  // so the banner keeps no room for it below.
  await page.evaluate(() => {
    window.$store.commit('setShowProgressBarToast', false)
    window.$store.commit('addProgressOperation', { id: 'e2e', icon: ['fas', 'arrows-rotate'], message: '', percentage: 50 })
  })
  await expect(page.locator('html')).toHaveClass(/\bappProgressBar\b/)
  await expect.poll(bottomGap).toBeCloseTo(0, 0)
  await expect.poll(() => banner.evaluate(element => element.getBoundingClientRect().top -
    document.querySelector('.settingsWindow').getBoundingClientRect().bottom)).toBeCloseTo(0, 0)
  await page.evaluate(() => window.$store.commit('removeProgressOperation', 'e2e'))
  await expect(page.locator('html')).not.toHaveClass(/\bappProgressBar\b/)
  await page.locator('.settingsWindowHeader').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.locator('.settingsWindow')).toBeHidden()
  await expect.poll(bottomGap).toBeCloseTo(84, 0)

  // The mobile sheet component is developed separately; exercise its DOM contract.
  await page.evaluate(() => {
    const sheet = document.createElement('dialog')
    sheet.className = 'mobileSheet'
    document.body.append(sheet)
  })
  const sheet = page.locator('dialog.mobileSheet')
  await expect.poll(bottomGap).toBeCloseTo(84, 0)
  await sheet.evaluate(element => element.show())
  await expect.poll(statusGap).toBeCloseTo(24, 0)
  await expect.poll(bottomGap).toBeCloseTo(0, 0)
  await sheet.evaluate(element => element.close())
  await expect.poll(bottomGap).toBeCloseTo(84, 0)
  await sheet.evaluate(element => element.remove())

  // Full-window prompts on phones must not show the banner over their actions.
  await expect.poll(bannerIsTopmost).toBe(true)
  await page.evaluate(() => window.$store.dispatch('showSearchFilters'))
  await expect(page.locator('.searchFiltersCard')).toBeVisible()
  await expect.poll(bannerIsTopmost).toBe(false)
  await page.keyboard.press('Escape')
  await expect(page.locator('.searchFiltersCard')).toBeHidden()
  await expect.poll(bannerIsTopmost).toBe(true)
  await page.locator('.profileTrigger').click()
  await page.getByRole('dialog', { name: 'Quick settings', exact: true }).getByRole('button', { name: 'About', exact: true }).click()
  await page.getByRole('dialog', { name: 'About', exact: true }).getByRole('button', { name: 'Show tutorial', exact: true }).click()
  const tutorial = page.locator('.tutorialCard')
  await expect(tutorial).toBeVisible()
  await expect.poll(bannerIsTopmost).toBe(false)
  await tutorial.getByRole('button', { name: 'Skip', exact: true }).click()
  await expect(tutorial).toBeHidden()
  await expect.poll(bannerIsTopmost).toBe(true)
})

test('connection banner pauses requests and confirms recovery', { tag: '@scale' }, async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 800 })
  await page.locator('.app').evaluate(element => element.classList.add('capacitorPhoneLayout'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let requests = 0
  await page.route('https://connection.example/**', route => {
    requests++
    return route.fulfill({ status: 200, body: 'restored', headers: { 'access-control-allow-origin': '*' } })
  })
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    window.dispatchEvent(new Event('offline'))
    window.connectionTestRequests = Promise.all(Array.from({ length: 8 }, () => fetch('https://connection.example/status').then(response => response.text())))
  })
  const banner = page.locator('.connectionStatus')
  await expect(banner).toHaveText('Offline')
  await expect(banner).toBeVisible()
  expect(requests).toBe(0)
  await expect(page.locator('.toast-slot:not(.persistent-slot)')).toHaveCount(0)
  const geometry = await banner.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left, right: rect.right, bottom: rect.bottom, width: window.innerWidth, height: window.innerHeight }
  })
  expect(geometry.left).toBeGreaterThanOrEqual(0)
  // Electron zoom can round the viewport below the fractional layout edges.
  expect(geometry.right).toBeLessThanOrEqual(geometry.width + 1)
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.height - 59)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    window.dispatchEvent(new Event('online'))
  })
  expect(await page.evaluate(() => window.connectionTestRequests)).toEqual(Array(8).fill('restored'))
  expect(requests).toBe(8)
  await expect(banner).toHaveText('Back online')
  await expect(banner).toBeHidden({ timeout: 5000 })
})

test('an unavailable service retries quietly while another service remains usable', async ({ page }) => {
  let failedRequests = 0
  await page.route('https://unavailable.example/**', route => {
    failedRequests++
    return route.abort('connectionrefused')
  })
  await page.route('https://connection.example/**', route => route.fulfill({ status: 200, body: 'working' }))
  await page.evaluate(() => {
    window.connectionTestController = new AbortController()
    window.connectionTestPending = fetch('https://unavailable.example/status', {
      signal: window.connectionTestController.signal
    }).catch(error => error.name)
  })
  try {
    await expect.poll(() => failedRequests).toBeGreaterThanOrEqual(2)
    expect(await page.evaluate(() => fetch('https://connection.example/status').then(response => response.text()))).toBe('working')
    await expect(page.locator('.connectionStatus')).toBeHidden()
    await expect(page.locator('.toast-slot:not(.persistent-slot)')).toHaveCount(0)
  } finally {
    await page.evaluate(async () => {
      window.connectionTestController.abort()
      await window.connectionTestPending
    })
  }
})

test('a redirect loop fails at once instead of retrying like a lost connection', async ({ page }) => {
  let requests = 0
  const server = createServer((request, response) => {
    requests++
    response.writeHead(302, { location: '/loop' }).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const url = `http://127.0.0.1:${server.address().port}/loop`
    // A retried request would still be waiting for its first 5 s backoff.
    const outcome = await page.evaluate(url => Promise.race([
      fetch(url).then(() => 'resolved', error => error.name),
      new Promise(resolve => setTimeout(() => resolve('pending'), 4000)),
    ]), url)
    expect(outcome).toBe('TypeError')
    const attempt = requests
    expect(attempt).toBeGreaterThan(1)
    // Another request to the origin must not queue behind a retry probe.
    expect(await page.evaluate(url => fetch(url).catch(error => error.name), url)).toBe('TypeError')
    expect(requests).toBe(attempt * 2)
    await expect(page.locator('.connectionStatus')).toBeHidden()
  } finally {
    server.close()
  }
})

test.describe('bottom-center', () => {
  test.use({ seed: { settings: { fetchSubscriptionsAutomatically: false, toastPosition: 'bottom-center' } } })
  test('offline status and wrapped toasts do not overlap at bottom-center', { tag: '@scale' }, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await page.evaluate(() => {
      document.querySelector('.app').classList.add('capacitorPhoneLayout')
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      window.dispatchEvent(new Event('offline'))
      window.ftElectron.showToastOnAllTabs('A separate notification with enough text to wrap onto several lines on a small phone.', 30000, ['fas', 'check'])
    })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const banner = page.locator('.connectionStatus')
    const toast = page.locator('.toast', { hasText: 'A separate notification' })
    await expect(banner).toBeVisible()
    await expect(toast).toBeVisible()
    // Exercise a longer translated status and enlarged text as well as
    // the notification wrapping independently above or below it.
    await banner.evaluate(element => {
      element.textContent = 'இணைய இணைப்பு இல்லை'
      element.style.fontSize = '28px'
    })
    for (const viewport of [{ width: 375, height: 800 }, { width: 800, height: 375 }]) {
      await page.setViewportSize(viewport)
      await expect.poll(async () => {
        const status = await banner.boundingBox()
        const notification = await toast.boundingBox()
        return status.y - notification.y - notification.height
      }).toBeGreaterThanOrEqual(9)
      const bounds = await banner.boundingBox()
      const viewportWidth = await page.evaluate(() => window.innerWidth)
      expect(bounds.x).toBeCloseTo(0, 1)
      // Electron zoom can round innerWidth below the fractional layout edge.
      expect(Math.abs(bounds.width - viewportWidth)).toBeLessThanOrEqual(1)
    }
  })
})

test('a connected router without internet pauses requests and recovers without an OS network event', async ({ page }) => {
  let reachable = false
  let requests = 0
  await page.route(INTERNET_CHECK_URL, route => reachable ? route.fulfill({ status: 204 }) : route.abort('internetdisconnected'))
  await page.route('https://wan.example/**', route => {
    requests++
    return reachable ? route.fulfill({ status: 200, body: 'recovered' }) : route.abort('internetdisconnected')
  })
  await page.evaluate(() => {
    window.wanRequest = fetch('https://wan.example/data').then(response => response.text())
  })
  const banner = page.locator('.connectionStatus')
  await expect(banner).toHaveText('Connection lost. Trying to reconnect…')
  expect(await page.evaluate(() => navigator.onLine)).toBe(true)
  expect(requests).toBe(1)
  await expect(page.locator('.toast-slot:not(.persistent-slot)')).toHaveCount(0)
  reachable = true
  expect(await page.evaluate(() => window.wanRequest)).toBe('recovered')
  await expect(banner).toHaveText('Back online')
  expect(requests).toBe(2)
})

test('startup recognises WAN loss and later recovery without an OS network event', async ({ page }) => {
  let reachable = false
  // Cut off every internet host, not only the check endpoint: a real reply
  // during startup, such as the Invidious instance list, proves reachability.
  await page.route(url => url.protocol === 'https:', route => reachable ? route.fallback() : route.abort('internetdisconnected'))
  await page.route(INTERNET_CHECK_URL, route => reachable ? route.fulfill({ status: 204 }) : route.abort('internetdisconnected'))
  await page.reload()
  const banner = page.locator('.connectionStatus')
  await expect(banner).toHaveText('Connection lost. Trying to reconnect…')
  expect(await page.evaluate(() => navigator.onLine)).toBe(true)
  await expect(page.locator('.toast-slot:not(.persistent-slot)')).toHaveCount(0)
  reachable = true
  await expect(banner).toHaveText('Back online')
  await expect(banner).toBeHidden()
})

test('a blocked internet check neither stops reachable services nor keeps the banner', async ({ page }) => {
  // Only the request below may prove reachability. A startup reply from
  // another host, such as the Invidious instance list, would end the outage
  // before the banner can be observed.
  await page.route(url => url.protocol === 'https:', route => route.abort('internetdisconnected'))
  await page.route(INTERNET_CHECK_URL, route => route.abort('blockedbyclient'))
  await page.route('https://wan.example/**', route => route.fulfill({ status: 200, body: 'working', headers: { 'access-control-allow-origin': '*' } }))
  await page.reload()
  const banner = page.locator('.connectionStatus')
  await expect(banner).toHaveText('Connection lost. Trying to reconnect…')
  // Cacheable requests prove nothing, so only one that bypasses the HTTP cache ends the outage
  expect(await page.evaluate(() => fetch('https://wan.example/data', { cache: 'no-store' }).then(response => response.text()))).toBe('working')
  await expect(banner).toHaveText('Back online')
  await expect(banner).toBeHidden()
})

test.describe('internet check privacy setting', () => {
  test.use({ seed: { settings: { fetchSubscriptionsAutomatically: false, internetConnectivityChecks: false } } })

  test('opt-out persists, skips startup probes, and can be toggled without restarting', async ({ app, page }) => {
    let requests = 0
    await page.route(INTERNET_CHECK_URL, route => {
      requests++
      return route.fulfill({ status: 204 })
    })
    await page.reload()
    await goToSettingsSection(page, 'privacy')
    const toggle = page.getByRole('checkbox', { name: 'Internet connectivity checks' })
    const label = page.locator('label.switch-label').filter({ hasText: 'Internet connectivity checks' })
    await expect(toggle).not.toBeChecked()
    expect(requests).toBe(0)
    await label.click()
    await expect(toggle).toBeChecked()
    await expect.poll(() => requests).toBe(1)
    const saved = async () => latestSettings(readDatastore(app.userDataDir, 'settings')).internetConnectivityChecks
    await expect.poll(saved).toBe(true)
    await label.click()
    await expect(toggle).not.toBeChecked()
    await expect.poll(saved).toBe(false)
    await page.reload()
    await goToSettingsSection(page, 'privacy')
    await expect(toggle).not.toBeChecked()
    expect(requests).toBe(1)
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      window.dispatchEvent(new Event('offline'))
    })
    await expect(page.locator('.connectionStatus')).toHaveText('Offline')
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
      window.dispatchEvent(new Event('online'))
    })
    await expect(page.locator('.connectionStatus')).toHaveText('Back online')
    expect(requests).toBe(1)
  })
})
