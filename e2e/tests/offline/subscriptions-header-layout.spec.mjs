import { test, expect, goTo, setWindowSize } from '../../helpers/app.mjs'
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
    const placements = { 375: /titleMarkAllSeen/, 640: /titleMarkAllSeen/, 1600: /tabsRow/ }
    for (const width of [375, 1600, 640, 1600]) {
      await markAllSeen.focus()
      await setWindowWidth(app, page, width)
      await expect(markAllSeen.locator('xpath=..')).toHaveClass(placements[width])
      await expect(markAllSeen).toBeFocused()
      const controls = [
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
        // On phones, Mark all as seen is beside the title, above the controls
        // and the feed tabs
        controls.push('[data-subscription-feed-tab="all"]')
      }

      for (const selector of controls) {
        await page.keyboard.press('Tab')
        await expect(page.locator(selector)).toBeFocused()
      }
    }
  })
  test('shows the New feed action and regular feed refresh status on mobile', async ({ app, page }) => {
    await goTo(page, 'subscriptions')
    await page.locator('[data-subscription-feed-tab="all"]').click()
    await setWindowWidth(app, page, 375)

    const markAllSeen = page.getByRole('button', { name: 'Mark all as seen' })
    await expect(markAllSeen).toBeVisible()
    // Only its icon fits beside the title
    await expect(markAllSeen.locator('xpath=..')).toHaveClass(/titleMarkAllSeen/)
    await expect(markAllSeen.locator('.markAllSeenLabel')).toHaveCSS('position', 'absolute')

    const sortLayout = await page.evaluate(() => {
      const markRect = document.querySelector('.markAllSeenButton').getBoundingClientRect()
      const titleRect = document.querySelector('.pageTitle').getBoundingClientRect()
      const select = document.querySelector('.headerSortSelect .select-text')
      const selectRect = select.getBoundingClientRect()
      const refreshRect = document.querySelector('.refreshButton').getBoundingClientRect()
      const value = select.querySelector('.selectedValue')
      return {
        markBesideTitle: markRect.top >= titleRect.top && markRect.bottom <= titleRect.bottom && markRect.left >= titleRect.right,
        refreshBesideSelect: refreshRect.top < selectRect.bottom && refreshRect.bottom > selectRect.top,
        valueClipped: value.scrollWidth > value.clientWidth
      }
    })
    expect(sortLayout).toEqual({ markBesideTitle: true, refreshBesideSelect: true, valueClipped: false })
    await expect(page.locator('.headerRefreshWidget .lastRefreshTimestamp')).toHaveCount(0)
    await expect(page.locator('.headerRefreshWidget .nextAutoRefreshTimestamp')).toHaveCount(0)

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
      const header = document.querySelector('.subscriptionsHeader').getBoundingClientRect()
      return { updated, refresh, next, header }
    })
    expect(Math.abs(
      (refreshStatusLayout.refresh.top + refreshStatusLayout.refresh.bottom) / 2 -
      (refreshStatusLayout.updated.top + refreshStatusLayout.next.bottom) / 2
    )).toBeLessThanOrEqual(2)
    expect(refreshStatusLayout.refresh.left).toBeGreaterThanOrEqual(refreshStatusLayout.updated.right)
    expect(refreshStatusLayout.refresh.right).toBeLessThanOrEqual(refreshStatusLayout.header.right)
    expect(refreshStatusLayout.next.top).toBeGreaterThanOrEqual(refreshStatusLayout.updated.bottom)
    await expect.poll(() => page.evaluate(() => {
      return document.documentElement.scrollWidth - document.documentElement.clientWidth
    })).toBeLessThanOrEqual(2)

    // Room for its label too
    await setWindowSize(app, page, { width: 640, height: 375 })
    await expect(markAllSeen.locator('xpath=..')).toHaveClass(/titleMarkAllSeen/)
    await expect(markAllSeen.locator('.markAllSeenLabel')).not.toHaveCSS('position', 'absolute')
    await expect(page.getByText(/Videos feed last updated:/)).toBeVisible()
    await expect(page.getByText(/Next auto refresh:/)).toBeVisible()
    await expect.poll(() => page.evaluate(() => {
      return document.documentElement.scrollWidth - document.documentElement.clientWidth
    })).toBeLessThanOrEqual(2)

    await markAllSeen.click()
    await expect(markAllSeen).toBeHidden()
  })

  test('keeps the New feed sort control wide until its row needs to shrink', async ({ app, page }) => {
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
    // Beside the title, above the controls
    expect(layout.markAllSeen.bottom).toBeLessThanOrEqual(layout.select.top)
    expect(layout.selectedValueClipped).toBe(false)
    expect(Math.abs(
      (layout.refresh.top + layout.refresh.bottom) / 2 -
      (layout.select.top + layout.select.bottom) / 2
    )).toBeLessThanOrEqual(1)
    expect(layout.label.top).toBeGreaterThanOrEqual(layout.select.top)
    expect(layout.label.bottom).toBeLessThanOrEqual(layout.select.bottom)
  })

  test('puts the New feed controls beside the title, or below the main feed tabs and above them on phones, at narrow widths', async ({ app, page }) => {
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
  })

  test('merges the rows again when the window grows back', async ({ app, page }) => {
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
  })

  test('keeps all five feed tabs on one row at phone widths', async ({ app, page }) => {
    await goTo(page, 'subscriptions')
    await expect(page.locator('[data-subscription-feed-tab]')).toHaveCount(5)

    for (const width of [500, 375]) {
      await setWindowWidth(app, page, width)
      await expect(page.locator('[data-subscription-feed-tab]')).toHaveCount(5)

      const layout = await page.evaluate(() => {
        const container = document.querySelector('.tabs').getBoundingClientRect()
        const tabs = [...document.querySelectorAll('[data-subscription-feed-tab]')]
          .map(tab => tab.getBoundingClientRect())
        return {
          container,
          tabs,
        }
      })

      expect(layout.tabs).toHaveLength(5)
      expect(Math.max(...layout.tabs.map(tab => tab.top)) - Math.min(...layout.tabs.map(tab => tab.top))).toBeLessThan(1)
      expect(layout.tabs.every(tab => tab.left >= layout.container.left - 1 && tab.right <= layout.container.right + 1)).toBe(true)
      expect(layout.tabs.every(tab => tab.height >= 44)).toBe(true)
      await expectTabHighlightAligned(page.locator('.tabs [aria-selected="true"]'))
      await expect(page.locator('.subscriptionsHeader')).not.toHaveClass(/singleRow/)
    }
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
