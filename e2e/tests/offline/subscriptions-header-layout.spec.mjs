import { abortUnmockedRequest, test, expect, goTo, setWindowSize, defaultThemeClass } from '../../helpers/app.mjs'
import { expectTabHighlightAligned } from '../../helpers/tabs.mjs'

const now = Date.now()
const CHANNEL_ID = 'UCaaaaaaaaaaaaaaaaaaaaaa'

const videos = Array.from({ length: 5 }, (_, index) => ({
  videoId: `video${String(index).padStart(6, '0')}`,
  title: `video ${String(index).padStart(3, '0')}`,
  author: 'Channel A',
  authorId: CHANNEL_ID,
  published: now - index * 3600000,
  viewCount: 1000,
  lengthSeconds: 120,
  liveNow: false,
  isUpcoming: false,
  type: 'video',
  // So that the header also carries the Mark all as seen button
  isNewInSubscriptionFeed: true
}))

test.use({
  seed: {
    settings: {
      fetchSubscriptionsAutomatically: false,
      hideSubscriptionsVideos: false,
      hideSubscriptionsShorts: false,
      showNewSubscriptionFeedIndicators: true,
      newSubscriptionFeedView: 'combined',
      uiScale: 95
    },
    profiles: [
      {
        _id: 'allChannels',
        name: 'All Channels',
        bgColor: '#000000',
        textColor: '#FFFFFF',
        subscriptions: [{ id: CHANNEL_ID, name: 'Channel A', thumbnail: '' }]
      }
    ],
    subscriptionCache: [
      {
        _id: CHANNEL_ID,
        videos,
        videosTimestamp: new Date(now).toISOString()
      }
    ]
  }
})

// The bounds are set in the main process, while the header layout follows a
// ResizeObserver in the renderer, so the renderer has to catch up before the
// layout may be read back
async function setWindowWidth (app, page, width) {
  const previousWidth = await page.evaluate(() => window.innerWidth)

  await app.electronApp.evaluate(({ BrowserWindow }, targetWidth) => {
    const browserWindow = BrowserWindow.getAllWindows()[0]
    const bounds = browserWindow.getBounds()
    browserWindow.setBounds({ ...bounds, width: targetWidth })
  }, width)

  await page.waitForFunction(previous => window.innerWidth !== previous, previousWidth)

  // One frame for the ResizeObserver, one for the class it ends up setting
  await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  }))
}

test.describe('subscriptions header layout', () => {
  test('keeps keyboard focus in visual order when the header changes layout', async ({ app, page }) => {
    await goTo(page, 'subscriptions')
    await page.locator('[data-subscription-feed-tab="all"]').click()
    await expect(page.locator('.headerSortSelect')).toBeVisible()

    const markAllSeen = page.locator('.markAllSeenButton')
    // Phones keep Mark all as seen with the other actions, between the title
    // and the feed tabs
    const placements = { 375: /headerActions/, 640: /headerActions/, 1600: /tabsRow/ }
    for (const width of [375, 1600, 640, 1600]) {
      await markAllSeen.focus()
      await setWindowWidth(app, page, width)
      await expect(markAllSeen.locator('xpath=..')).toHaveClass(placements[width])
      await expect(markAllSeen).toBeFocused()
      let controls = [
        '.headerViewToggle .iconButton',
        '.headerSortSelect .select-text',
        '.refreshButton .iconButton'
      ]
      if (width === 1600) {
        await page.locator('[data-subscription-feed-tab="all"]').focus()
        controls.unshift('.markAllSeenButton')
      } else {
        const markEnd = await markAllSeen.evaluate(element => element.getBoundingClientRect().right)
        const headerEnd = await page.locator('.subscriptionsHeader').evaluate(element => element.getBoundingClientRect().right)
        expect(markEnd).toBeLessThanOrEqual(headerEnd)
        // On phones, the controls come before the feed tabs, Mark all as seen
        // before the refresh button beside it
        await page.locator('.headerViewToggle .iconButton').focus()
        controls = [
          '.headerSortSelect .select-text',
          '.markAllSeenButton',
          '.refreshButton .iconButton',
          '[data-subscription-feed-tab="all"]'
        ]
      }

      for (const selector of controls) {
        await page.keyboard.press('Tab')
        await expect(page.locator(selector)).toBeFocused()
      }
    }
  })

  test('keeps Mark all as seen beside the desktop feed tabs', { tag: '@scale' }, async ({ app, page, attachScreenshot, uiScale }) => {
    // The file seeds 95%, so apply the project scale directly.
    await app.electronApp.evaluate(({ BrowserWindow }, scale) => {
      BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(scale / 100)
    }, uiScale)
    await goTo(page, 'subscriptions')
    // Keep the 1600 CSS-pixel desktop width at every scale.
    if (uiScale !== 100) await setWindowWidth(app, page, Math.round(1600 * uiScale / 100))

    for (const tab of ['videos', 'all', 'tabbed', 'videos']) {
      if (tab === 'tabbed') {
        await page.getByRole('button', { name: 'Show tabbed view' }).click()
      } else {
        await page.locator(`[data-subscription-feed-tab="${tab}"]`).click()
      }
      await expect(page.locator('.subscriptionsHeader')).toHaveClass(/singleRow/)
      await expect(page.locator('.markAllSeenButton')).toBeVisible()

      await expect.poll(() => page.evaluate(() => {
        const tabs = document.querySelector('.tabs').getBoundingClientRect()
        const mark = document.querySelector('.markAllSeenButton').getBoundingClientRect()
        return mark.left - tabs.right
      })).toBeLessThanOrEqual(9)
      const layout = await page.evaluate(() => {
        const tabs = document.querySelector('.tabs').getBoundingClientRect()
        const mark = document.querySelector('.markAllSeenButton').getBoundingClientRect()
        const nextControl = document.querySelector('.headerViewToggle, .headerRefreshWidget').getBoundingClientRect()
        return {
          gap: mark.left - tabs.right,
          centerOffset: Math.abs((mark.top + mark.bottom - tabs.top - tabs.bottom) / 2),
          controlsGap: nextControl.left - mark.right
        }
      })
      expect(layout.gap).toBeGreaterThanOrEqual(0)
      expect(layout.centerOffset).toBeLessThanOrEqual(2)
      expect(layout.controlsGap).toBeGreaterThanOrEqual(0)
      await attachScreenshot(`desktop ${tab} feed action`)
    }
  })

  test('shows the New feed action and regular feed refresh status on mobile', async ({ app, page, attachScreenshot }) => {
    await goTo(page, 'subscriptions')
    await page.locator('[data-subscription-feed-tab="all"]').click()
    await setWindowWidth(app, page, 375)

    const markAllSeen = page.getByRole('button', { name: 'Mark all as seen' })
    await expect(markAllSeen).toBeVisible()
    await expect(markAllSeen.locator('xpath=..')).toHaveClass(/headerActions/)

    // Only its icon shows, so it shares the sort control's row while the sort
    // value stays readable
    const sortLayout = await page.evaluate(() => {
      const markRect = document.querySelector('.markAllSeenButton').getBoundingClientRect()
      const select = document.querySelector('.headerSortSelect .select-text')
      const selectRect = select.getBoundingClientRect()
      const refreshRect = document.querySelector('.refreshButton').getBoundingClientRect()
      const value = select.querySelector('.selectedValue')
      return {
        markBesideSelect: markRect.top < selectRect.bottom && markRect.bottom > selectRect.top && markRect.left >= selectRect.right,
        refreshBesideSelect: refreshRect.top < selectRect.bottom && refreshRect.bottom > selectRect.top,
        valueClipped: value.scrollWidth > value.clientWidth
      }
    })
    expect(sortLayout).toEqual({ markBesideSelect: true, refreshBesideSelect: true, valueClipped: false })
    await expect(page.locator('.headerRefreshWidget .lastRefreshTimestamp')).toHaveCount(0)
    await expect(page.locator('.headerRefreshWidget .nextAutoRefreshTimestamp')).toHaveCount(0)
    await attachScreenshot('portrait mobile New feed action')

    await page.locator('[data-subscription-feed-tab="videos"]').click()
    await expect(page.getByText(/Videos feed last updated:/)).toBeVisible()
    await expect(page.locator('.headerRefreshWidget .nextAutoRefreshTimestamp')).toHaveCount(0)
    const initialRefreshLayout = await page.evaluate(() => {
      const timestamp = document.querySelector('.headerRefreshWidget > .lastRefreshTimestamp')
      const updated = timestamp.getBoundingClientRect()
      const refresh = document.querySelector('.headerRefreshWidget .refreshButton').getBoundingClientRect()
      const header = document.querySelector('.subscriptionsHeader')
      const text = document.createRange()
      text.selectNodeContents(timestamp)
      return {
        sameRow: refresh.top < updated.bottom && refresh.bottom > updated.top && refresh.left >= updated.right,
        textStart: text.getBoundingClientRect().left,
        contentStart: header.getBoundingClientRect().left + parseFloat(getComputedStyle(header).paddingInlineStart)
      }
    })
    expect(initialRefreshLayout.sameRow).toBe(true)
    expect(Math.abs(initialRefreshLayout.textStart - initialRefreshLayout.contentStart)).toBeLessThanOrEqual(2)

    await page.evaluate(() => {
      const store = window.$store
      store.commit('setSubscriptionFeedAutoRefreshInterval', String(60 * 60 * 1000))
      store.commit('setSubscriptionFeedNextAutoRefreshTimestamp', Date.now() + 60 * 60 * 1000)
    })

    await expect(page.getByText(/Videos feed last updated:/)).toBeVisible()
    await expect(page.getByText(/Next auto refresh:/)).toBeVisible()
    // The status moves the header's items, which slide into their new places
    // once the header is laid out again, on the next frame
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.locator('.subscriptionsHeader').evaluate(header => Promise.all(header.getAnimations({ subtree: true })
      .filter(animation => animation.effect.getKeyframes().some(frame => frame.translate != null))
      .map(animation => animation.finished.catch(() => {}))))
    const refreshStatusLayout = await page.evaluate(() => {
      const updated = document.querySelector('.headerRefreshWidget > .lastRefreshTimestamp').getBoundingClientRect()
      const refresh = document.querySelector('.headerRefreshWidget .refreshButton').getBoundingClientRect()
      const next = document.querySelector('.headerRefreshWidget .nextAutoRefreshTimestamp').getBoundingClientRect()
      const mark = document.querySelector('.markAllSeenButton').getBoundingClientRect()
      const header = document.querySelector('.subscriptionsHeader').getBoundingClientRect()
      return { updated, refresh, next, mark, header }
    })
    expect(Math.abs(
      (refreshStatusLayout.refresh.top + refreshStatusLayout.refresh.bottom) / 2 -
      (refreshStatusLayout.updated.top + refreshStatusLayout.next.bottom) / 2
    )).toBeLessThanOrEqual(2)
    // Between the status and the refresh button, beside both status lines
    expect(refreshStatusLayout.mark.left).toBeGreaterThanOrEqual(refreshStatusLayout.updated.right)
    expect(refreshStatusLayout.mark.right).toBeLessThanOrEqual(refreshStatusLayout.refresh.left)
    expect(refreshStatusLayout.mark.top).toBeLessThan(refreshStatusLayout.refresh.bottom)
    expect(refreshStatusLayout.mark.bottom).toBeGreaterThan(refreshStatusLayout.refresh.top)
    expect(refreshStatusLayout.refresh.left).toBeGreaterThanOrEqual(refreshStatusLayout.updated.right)
    expect(refreshStatusLayout.refresh.right).toBeLessThanOrEqual(refreshStatusLayout.header.right)
    expect(refreshStatusLayout.next.top).toBeGreaterThanOrEqual(refreshStatusLayout.updated.bottom)
    await expect.poll(() => page.evaluate(() => {
      return document.documentElement.scrollWidth - document.documentElement.clientWidth
    })).toBeLessThanOrEqual(2)
    await attachScreenshot('portrait mobile subscription refresh status')

    await setWindowSize(app, page, { width: 640, height: 375 })
    await expect(markAllSeen.locator('.markAllSeenLabel')).toBeVisible()
    await expect(page.getByText(/Videos feed last updated:/)).toBeVisible()
    await expect(page.getByText(/Next auto refresh:/)).toBeVisible()
    await expect.poll(() => page.evaluate(() => {
      return document.documentElement.scrollWidth - document.documentElement.clientWidth
    })).toBeLessThanOrEqual(2)
    await attachScreenshot('landscape mobile subscription refresh status')

    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateBaseTheme', 'black')
    })
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)')
    await expect(markAllSeen.locator('.markAllSeenLabel')).toBeVisible()
    await expect(page.getByText(/Next auto refresh:/)).toBeVisible()
    await attachScreenshot('dark landscape mobile subscription refresh status')

    await markAllSeen.click()
    await expect(markAllSeen).toBeHidden()
    const withoutMarkLayout = await page.evaluate(() => {
      const updated = document.querySelector('.headerRefreshWidget > .lastRefreshTimestamp').getBoundingClientRect()
      const next = document.querySelector('.headerRefreshWidget .nextAutoRefreshTimestamp').getBoundingClientRect()
      const refresh = document.querySelector('.headerRefreshWidget .refreshButton').getBoundingClientRect()
      return { updated, next, refresh }
    })
    expect(Math.abs(
      (withoutMarkLayout.refresh.top + withoutMarkLayout.refresh.bottom) / 2 -
      (withoutMarkLayout.updated.top + withoutMarkLayout.next.bottom) / 2
    )).toBeLessThanOrEqual(2)
  })

  test('keeps the New feed sort control wide until its row needs to shrink', async ({ app, page, attachScreenshot }, testInfo) => {
    await goTo(page, 'subscriptions')
    await page.locator('[data-subscription-feed-tab="all"]').click()

    await setWindowWidth(app, page, 640)
    const roomySelectWidth = await page.locator('.headerSortSelect .select-text').evaluate(element => {
      return element.getBoundingClientRect().width
    })
    expect(roomySelectWidth).toBeGreaterThanOrEqual(210)

    await setWindowWidth(app, page, 340)

    const layout = await page.evaluate(() => {
      const toBox = element => {
        const rect = element.getBoundingClientRect()
        return { start: rect.left, end: rect.right, top: rect.top, bottom: rect.bottom }
      }
      const select = document.querySelector('.headerSortSelect .select-text')
      const value = select.querySelector('.selectedValue')

      return {
        header: toBox(document.querySelector('.subscriptionsHeader')),
        viewToggle: toBox(document.querySelector('.headerViewToggle .iconButton')),
        select: toBox(select),
        label: toBox(document.querySelector('.headerSortSelect .select-label')),
        markAllSeen: toBox(document.querySelector('.markAllSeenButton')),
        refresh: toBox(document.querySelector('.headerRefreshWidget .refreshButton')),
        selectedText: select.textContent.trim(),
        selectedValueClipped: value.scrollWidth > value.clientWidth
      }
    })

    expect(layout.selectedText).toBe('Newest first')
    expect(layout.select.end - layout.select.start).toBeLessThan(roomySelectWidth)
    expect(layout.viewToggle.start).toBeGreaterThanOrEqual(layout.header.start)
    expect(layout.viewToggle.end).toBeLessThanOrEqual(layout.select.start)
    expect(layout.select.end).toBeLessThanOrEqual(layout.header.end)
    expect(layout.markAllSeen.end).toBeLessThanOrEqual(layout.header.end)
    expect(layout.refresh.start).toBeGreaterThanOrEqual(layout.header.start)
    expect(layout.refresh.end).toBeLessThanOrEqual(layout.header.end)
    expect(Math.abs(
      (layout.viewToggle.top + layout.viewToggle.bottom) / 2 -
      (layout.select.top + layout.select.bottom) / 2
    )).toBeLessThanOrEqual(1)
    // Only its icon, on the controls' row after the sort control
    expect(layout.markAllSeen.start).toBeGreaterThanOrEqual(layout.select.end)
    expect(layout.markAllSeen.top).toBeLessThan(layout.select.bottom)
    expect(layout.markAllSeen.bottom).toBeGreaterThan(layout.select.top)
    expect(layout.selectedValueClipped).toBe(false)
    expect(Math.abs(
      (layout.refresh.top + layout.refresh.bottom) / 2 -
      (layout.select.top + layout.select.bottom) / 2
    )).toBeLessThanOrEqual(1)
    expect(layout.label.top).toBeGreaterThanOrEqual(layout.select.top)
    expect(layout.label.bottom).toBeLessThanOrEqual(layout.select.bottom)
    await attachScreenshot('compact New feed header actions')

    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateBaseTheme', 'system')
    })
    for (const scheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme: scheme })
      await expect(page.locator('body')).toHaveClass(defaultThemeClass(scheme))
      for (const width of [1600, 640, 340]) {
        await setWindowWidth(app, page, width)
        for (const direction of ['ltr', 'rtl']) {
          await page.evaluate(value => { document.body.dir = value }, direction)
          const geometry = await page.locator('.headerSortSelect').evaluate(element => {
            const field = element.querySelector('.select-text').getBoundingClientRect()
            const label = element.querySelector('.select-label').getBoundingClientRect()
            const outline = element.querySelector('.selectOutline').getBoundingClientRect()
            return {
              labelCenter: Math.abs(label.top + label.height / 2 - field.top - field.height / 2),
              outlineOffset: Math.max(Math.abs(outline.top - field.top), Math.abs(outline.bottom - field.bottom))
            }
          })
          expect(geometry.labelCenter).toBeLessThanOrEqual(1)
          expect(geometry.outlineOffset).toBeLessThanOrEqual(1)
        }
      }
      await page.evaluate(() => { document.body.dir = 'ltr' })
      await setWindowWidth(app, page, 1000)
    }
    // Fractional Electron zoom offsets Playwright's element screenshot crop.
    // Keep the geometry checks above at 95%, then capture at normal scale.
    await page.evaluate(() => window.ftElectron.setZoomFactor(1))
    for (const scheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme: scheme })
      await expect(page.locator('body')).toHaveClass(defaultThemeClass(scheme))
      await page.locator('.headerSortSelect').screenshot({ path: testInfo.outputPath(`subscription-sort-${scheme}.png`) })
    }
  })

  test('puts the New feed controls beside the title, or below the main feed tabs and above them on phones, at narrow widths', async ({ app, page, attachScreenshot }) => {
    await goTo(page, 'subscriptions')
    await page.locator('[data-subscription-feed-tab="all"]').click()
    await page.getByRole('button', { name: 'Show tabbed view' }).click()

    const readLayout = () => page.evaluate(() => {
      const toBox = selector => {
        const rect = document.querySelector(selector).getBoundingClientRect()
        return { start: rect.left, end: rect.right, top: rect.top, bottom: rect.bottom }
      }

      return {
        row: toBox('.feedTabsControlsRow'),
        header: toBox('.subscriptionsHeader'),
        title: toBox('.pageTitle'),
        tabs: toBox('.tabs'),
        actions: toBox('.headerActions'),
        upperTabs: [...document.querySelectorAll('[data-subscription-feed-tab]')]
          .map(tab => {
            const rect = tab.getBoundingClientRect()
            return { start: rect.left, end: rect.right, top: rect.top }
          })
      }
    })

    const wideLayout = await readLayout()
    expect(wideLayout.actions.top).toBeLessThan(wideLayout.tabs.bottom)
    expect(wideLayout.tabs.top).toBeLessThan(wideLayout.actions.bottom)
    expect(Math.abs(wideLayout.row.end - wideLayout.actions.end)).toBeLessThanOrEqual(1)

    for (const width of [900, 680, 375, 340]) {
      await setWindowWidth(app, page, width)
      await expect(page.locator('.subscriptionsHeader')).not.toHaveClass(/singleRow/)

      if (width === 900) {
        await expect(page.locator('.subscriptionsHeader')).toHaveClass(/actionsBesideTitle/)
      }
      const layout = await readLayout()

      expect(layout.tabs.top).toBeGreaterThanOrEqual(layout.title.bottom)
      if (width === 900) {
        // Beside the title, above the tabs
        expect(layout.actions.top).toBeLessThan(layout.title.bottom)
        expect(layout.title.top).toBeLessThan(layout.actions.bottom)
        expect(layout.actions.bottom).toBeLessThanOrEqual(layout.tabs.top)
      } else if (await page.evaluate(() => matchMedia('(width <= 680px)').matches)) {
        // Phones: between the title and the tabs, so the tabs stay beside the groups
        expect(layout.actions.top).toBeGreaterThanOrEqual(layout.title.bottom)
        expect(layout.actions.bottom).toBeLessThanOrEqual(layout.tabs.top)
      } else {
        // Below the tabs
        expect(layout.actions.top).toBeGreaterThanOrEqual(layout.tabs.bottom)
      }
      expect(layout.actions.start).toBeGreaterThanOrEqual(layout.header.start)
      expect(layout.actions.end).toBeLessThanOrEqual(layout.header.end)
      expect(Math.min(...layout.upperTabs.map(tab => tab.start))).toBeGreaterThanOrEqual(layout.header.start)
      expect(Math.max(...layout.upperTabs.map(tab => tab.end))).toBeLessThanOrEqual(layout.header.end)
      if (width >= 680) {
        expect(new Set(layout.upperTabs.map(tab => tab.top)).size).toBe(1)
      }
      await expect.poll(() => page.evaluate(() => {
        return document.documentElement.scrollWidth - document.documentElement.clientWidth
      })).toBeLessThanOrEqual(2)
    }

    await attachScreenshot('New feed controls at narrow widths')
  })

  test('merges the rows again when the window grows back', async ({ app, page, attachScreenshot }) => {
    await goTo(page, 'subscriptions')

    await setWindowWidth(app, page, 800)
    await expect(page.locator('.subscriptionsHeader')).not.toHaveClass(/singleRow/)

    await setWindowWidth(app, page, 1600)
    await expect(page.locator('.subscriptionsHeader')).toHaveClass(/singleRow/)

    // The layout has to settle instead of flipping between the two
    const heights = []
    for (let index = 0; index < 3; index++) {
      await page.waitForTimeout(150)
      heights.push(await page.evaluate(() => {
        return document.querySelector('.subscriptionsHeader').getBoundingClientRect().height
      }))
    }

    expect(new Set(heights).size).toBe(1)
    await expect(page.locator('.subscriptionsHeader')).toHaveClass(/singleRow/)
    await attachScreenshot('merged header after growing the window')
  })

  test('keeps all five feed tabs on one row at phone widths', async ({ app, page, attachScreenshot }) => {
    await goTo(page, 'subscriptions')
    await expect(page.locator('[data-subscription-feed-tab]')).toHaveCount(5)

    for (const width of [500, 375]) {
      await setWindowWidth(app, page, width)
      await expect(page.locator('[data-subscription-feed-tab]')).toHaveCount(5)

      const layout = await page.evaluate(() => {
        const container = document.querySelector('.tabs').getBoundingClientRect()
        const tabs = [...document.querySelectorAll('[data-subscription-feed-tab]')]
          .map(tab => tab.getBoundingClientRect())
        const label = document.querySelector('.tabs .selectedTab .tabLabel > span').getBoundingClientRect()
        const selectedTab = document.querySelector('.tabs [aria-selected="true"]').getBoundingClientRect()
        // The title, or the refresh status between it and the tabs
        const above = Math.max(...[...document.querySelectorAll('.pageTitle, .titleActions')]
          .filter(element => element.getClientRects().length > 0)
          .map(element => element.getBoundingClientRect().bottom))
        return {
          container,
          tabs,
          gapAbove: label.top - above,
          highlightGap: selectedTab.top - above,
          indicatorGap: selectedTab.bottom - 3 - label.bottom
        }
      })

      expect(layout.tabs).toHaveLength(5)
      expect(Math.max(...layout.tabs.map(tab => tab.top)) - Math.min(...layout.tabs.map(tab => tab.top))).toBeLessThan(1)
      expect(layout.tabs.every(tab => tab.left >= layout.container.left - 1 && tab.right <= layout.container.right + 1)).toBe(true)
      expect(layout.tabs.every(tab => tab.height >= 44)).toBe(true)
      expect(layout.gapAbove).toBeGreaterThanOrEqual(-1)
      expect(layout.gapAbove).toBeLessThanOrEqual(24)
      // The selected tab's highlight must not touch the row above it.
      expect(layout.highlightGap).toBeGreaterThanOrEqual(7.5)
      await expectTabHighlightAligned(page.locator('.tabs [aria-selected="true"]'))
      expect(layout.indicatorGap).toBeGreaterThanOrEqual(-1)
      expect(layout.indicatorGap).toBeLessThanOrEqual(12.5)
      await expect(page.locator('.subscriptionsHeader')).not.toHaveClass(/singleRow/)
      await attachScreenshot(`feed tabs at ${width}px`)
    }
  })

  test.describe('with feeds from other platforms', () => {
    test.use({
      seed: {
        settings: {
          fetchSubscriptionsAutomatically: false,
          platformFeedAutoRefreshInterval: '1800000',
          twitchLiveNotifications: false,
          followedChannels: [
            { platform: 'twitch', id: '1001', name: 'Streamer', url: 'https://www.twitch.tv/streamer' },
            { platform: 'peertube', id: 'makers@peertube.example.test', name: 'Makers', url: 'https://peertube.example.test/video-channels/makers' }
          ]
        },
        subscriptionCache: [{ _id: CHANNEL_ID, videos, videosTimestamp: new Date(now).toISOString() }]
      }
    })

    test('keeps the feed tabs in place when switching between feeds on phones', async ({ app, page }) => {
      await page.route(/^https?:\/\//, abortUnmockedRequest)
      await goTo(page, 'subscriptions')
      await page.evaluate(() => {
        const store = window.$store
        store.commit('setSubscriptionFeedAutoRefreshInterval', String(60 * 60 * 1000))
        store.commit('setSubscriptionFeedNextAutoRefreshTimestamp', Date.now() + 60 * 60 * 1000)
        localStorage.setItem('platformFeedLastRefresh', String(Date.now() - 600000))
        window.dispatchEvent(new StorageEvent('storage', { key: 'platformFeedLastRefresh' }))
      })

      for (const size of [{ width: 360, height: 700 }, { width: 780, height: 375 }]) {
        await setWindowSize(app, page, size)
        const tops = []
        // With a refresh status, never loaded, with a sort control, and with a
        // refresh status and a filter
        for (const tab of ['[data-subscription-feed-tab="videos"]', '[data-subscription-feed-tab="shorts"]', '[data-subscription-feed-tab="all"]', '[data-platforms-tab]']) {
          await page.locator(tab).click()
          await expect(page.locator(tab)).toHaveAttribute('aria-selected', 'true')
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          tops.push(await page.locator('.subscriptionsHeader .tabs').evaluate(element => element.getBoundingClientRect().top))
        }
        await expect(page.getByText(/Platforms feed last updated:/)).toBeVisible()
        expect(Math.max(...tops) - Math.min(...tops), `at ${size.width}px: ${tops}`).toBeLessThanOrEqual(1)
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      }
    })
  })

  test('keeps the feed tabs usable on one row at 200% zoom', async ({ app, page }) => {
    await app.electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2)
    })
    await goTo(page, 'subscriptions')
    await setWindowWidth(app, page, 375)

    const layout = await page.evaluate(() => {
      const container = document.querySelector('.tabs').getBoundingClientRect()
      const tabs = [...document.querySelectorAll('[data-subscription-feed-tab]')]
        .map(tab => tab.getBoundingClientRect())
      return { container, tabs }
    })

    expect(layout.tabs).toHaveLength(5)
    expect(Math.max(...layout.tabs.map(tab => tab.top)) - Math.min(...layout.tabs.map(tab => tab.top))).toBeLessThan(1)
    expect(layout.tabs.every(tab => tab.width >= 24)).toBe(true)
    expect(layout.tabs.every(tab => tab.left >= layout.container.left - 1 && tab.right <= layout.container.right + 1)).toBe(true)
  })
})
