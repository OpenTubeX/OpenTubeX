import { randomBytes } from 'node:crypto'

import { test, expect, setWindowSize } from '../../helpers/app.mjs'
import {
  encryptSyncServerDeviceInfo,
  randomSyncServerDeviceId,
} from '../../../src/renderer/helpers/sync-server-sessions.js'

async function enableSyncedSessions(page) {
  await page.evaluate(() => {
    const store = window.$store
    store.commit('setSyncServerEnabled', true)
    store.commit('setSyncServerToken', 'e2e-token')
    store.commit('setSyncServerPrivacyMode', 'enhanced')
    store.commit('setSyncServerSyncSessions', true)
    store.commit('setSyncServerSharedTabs', false)
  })
}

async function enablePhoneTabSwitcher(page) {
  await page.evaluate(() => { window.$component('CapacitorPhoneTabSwitcher').props.enabled = true })
  await expect(page.locator('.capacitorPhoneTabSwitcherButton')).toBeVisible()
}

async function phoneTabScrollState(page, contentSelector) {
  return await page.locator('.capacitorPhoneTabDialog').evaluate((dialog, selector) => {
    const content = dialog.querySelector(selector)
    const viewport = content.closest('[data-overlayscrollbars-viewport]')
    const scrollbar = viewport.querySelector(':scope > .os-scrollbar-vertical')
    const paddingBottom = Number.parseFloat(getComputedStyle(viewport).paddingBottom) || 0
    const maximum = Math.max(0, content.getBoundingClientRect().bottom - viewport.getBoundingClientRect().top +
      viewport.scrollTop + paddingBottom - viewport.clientHeight)
    return {
      scrollTop: viewport.scrollTop,
      maximum,
      scrollbarUnusable: scrollbar?.classList.contains('os-scrollbar-unusable') ?? false,
    }
  }, contentSelector)
}

test('phone organizer covers navigation and keeps themed safe areas in dark mode', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 760 })
  await page.evaluate(async () => {
    await window.$store.dispatch('updateBaseTheme', 'dark')
    document.documentElement.style.setProperty('--safe-area-inset-top', '28px')
    document.documentElement.style.setProperty('--safe-area-inset-bottom', '24px')
  })
  await enablePhoneTabSwitcher(page)
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  const overlay = page.locator('.capacitorPhoneTabOverlay')
  await expect(overlay).toBeVisible()
  for (const size of [{ width: 375, height: 760 }, { width: 760, height: 375 }]) {
    if (size.width !== 375) await setWindowSize(app, page, size)
    const metrics = await overlay.evaluate(element => {
      const dialog = element.querySelector('.capacitorPhoneTabDialog')
      const header = element.querySelector('.capacitorPhoneTabHeader')
      const bounds = dialog.getBoundingClientRect()
      return {
        top: bounds.top,
        bottom: innerHeight - bounds.bottom,
        left: bounds.left,
        right: innerWidth - bounds.right,
        background: getComputedStyle(element).backgroundColor,
        headerBackground: getComputedStyle(header).backgroundColor,
      }
    })
    expect(metrics.background).toBe(metrics.headerBackground)
    expect(metrics.top).toBeCloseTo(28, 0)
    expect(metrics.bottom).toBeCloseTo(24, 0)
    expect(metrics.left).toBeCloseTo(0, 0)
    expect(metrics.right).toBeCloseTo(0, 0)
  }
})

test('phone organizer clamps its grid after column and viewport changes', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 400 })
  await page.evaluate(async () => {
    await window.ftElectron.setZoomFactor(0.95)
    for (let index = 0; index < 6; index++) {
      await window.$store.dispatch('createTab', { route: '/subscriptions', makeActive: index === 5 })
    }
  })
  await enablePhoneTabSwitcher(page)
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  const panel = page.locator('#capacitor-phone-open-tabs-panel')
  // Opening reveals the whole active card.
  await expect.poll(() => page.locator('.capacitorPhoneTabDialog').evaluate(dialog => {
    const card = dialog.querySelector('.capacitorPhoneTabRow.active').getBoundingClientRect()
    const viewport = dialog.querySelector('.capacitorPhoneTabList').getBoundingClientRect()
    return card.top >= viewport.top && card.bottom <= viewport.bottom
  })).toBe(true)
  await panel.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(async () => (await phoneTabScrollState(page, '.capacitorPhoneOpenTabs')).scrollTop)
    .toBeGreaterThan(100)
  const portrait = await phoneTabScrollState(page, '.capacitorPhoneOpenTabs')
  await setWindowSize(app, page, { width: 760, height: 401 })
  await expect.poll(async () => {
    const state = await phoneTabScrollState(page, '.capacitorPhoneOpenTabs')
    return state.maximum < portrait.maximum && state.scrollTop <= state.maximum + 1
  }).toBe(true)
  await expect.poll(() => panel.evaluate(viewport => {
    const track = viewport.querySelector('.os-scrollbar-vertical .os-scrollbar-track')
    const handle = track.querySelector('.os-scrollbar-handle')
    const actual = handle.getBoundingClientRect().height / track.getBoundingClientRect().height
    const expected = viewport.clientHeight / viewport.scrollHeight
    return Math.abs(actual - expected)
  })).toBeLessThan(0.02)
  await setWindowSize(app, page, { width: 375, height: 400 })
  await panel.evaluate(element => { element.scrollTop = element.scrollHeight })
  await setWindowSize(app, page, { width: 376, height: 950 })
  await expect.poll(() => phoneTabScrollState(page, '.capacitorPhoneOpenTabs')).toEqual({
    scrollTop: 0,
    maximum: 0,
    scrollbarUnusable: true,
  })
})

test('phone organizer shows a responsive thumbnail grid in light mode', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 760 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const thumbnail = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#216a83"/><circle cx="220" cy="70" r="40" fill="#f7c76a"/></svg>'
  await page.route('https://i.ytimg.com/vi/grid-video/*', route => route.fulfill({
    contentType: 'image/svg+xml', body: thumbnail,
  }))
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateBaseTheme', 'light')
    for (const [route, title] of [
      ['/watch/grid-video', 'A walk along the coast at sunset'],
      ['/channel/grid-channel', 'Travel channel'],
      ['/history', 'History'],
      ['/playlists', 'Playlists'],
    ]) {
      await store.dispatch('createTab', { route, title, makeActive: false, lazyLoad: true })
    }
    store.commit('setChannelThumbnail', {
      channelId: 'grid-channel',
      thumbnail: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#6b4596"/></svg>'),
    })
    await store.dispatch('setTabPinned', { tabId: store.getters.getActiveTabId, isPinned: true })
  })
  await enablePhoneTabSwitcher(page)
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  const grid = page.locator('.capacitorPhoneOpenTabs')
  const cards = grid.locator('.capacitorPhoneTabRow')
  await expect(cards).toHaveCount(5)
  await expect(grid.locator('.capacitorPhoneTabDragHandle')).toHaveCount(0)
  // The loading shimmer shares the thumbnail class until the image loads.
  await expect(cards.nth(1).locator('img.capacitorTabThumbnail')).toBeVisible()
  await expect.poll(() => cards.nth(1).locator('img').evaluate(image => image.naturalWidth)).toBe(320)
  await expect(cards.nth(2).locator('.capacitorTabPreviewAvatar')).toBeVisible()
  await expect(cards.first().locator('.capacitorTabPreviewPin')).toBeVisible()
  await expect(cards.nth(3).locator('.capacitorTabPreview [data-icon="clock-rotate-left"]')).toBeVisible()
  await expect(cards.first().locator('[role="tab"]')).toHaveAttribute('aria-selected', 'true')

  for (const scenario of [
    { width: 375, height: 760, scale: 1, direction: 'ltr', columns: 2 },
    { width: 760, height: 375, scale: 0.95, direction: 'rtl', columns: 5 },
    { width: 375, height: 760, scale: 1.1, direction: 'ltr', columns: 2 },
  ]) {
    if (scenario.scale !== 1) await setWindowSize(app, page, scenario)
    await page.evaluate(({ scale, direction }) => {
      window.ftElectron.setZoomFactor(scale)
      document.body.dir = direction
    }, scenario)
    await expect.poll(() => grid.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length))
      .toBe(scenario.columns)
    const geometry = await cards.evaluateAll(elements => elements.map(element => {
      const card = element.getBoundingClientRect()
      const preview = element.querySelector('.capacitorTabPreview').getBoundingClientRect()
      const close = element.querySelector('.capacitorPhoneTabClose').getBoundingClientRect()
      return {
        inside: card.left >= 0 && card.right <= innerWidth,
        ratio: preview.width / preview.height,
        closeInside: close.left >= card.left && close.right <= card.right && close.bottom <= card.bottom,
        targets: [close.width, close.height],
      }
    }))
    for (const card of geometry) {
      expect(card.inside).toBe(true)
      expect(card.ratio).toBeCloseTo(16 / 9, 1)
      expect(card.closeInside).toBe(true)
      expect(Math.min(...card.targets)).toBeGreaterThanOrEqual(47.9)
    }
  }
  await page.evaluate(() => { window.$store.commit('setThumbnailPreference', 'hidden') })
  await expect(cards.nth(1).locator('.capacitorTabThumbnail')).toHaveCount(0)
  await expect(cards.nth(1).locator('.capacitorTabPreview [data-icon="clapperboard"]')).toBeVisible()
})

test('phone cards open actions while held and dismiss them when dragging', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 760 })
  await enablePhoneTabSwitcher(page)
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  const card = page.locator('.capacitorPhoneTabRow').first()
  const target = card.locator('.capacitorPhoneTabTarget')
  const bounds = await target.boundingBox()
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + 24

  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(card).toHaveClass(/holding/)
  const actions = page.locator('.capacitorTabActions')
  await expect(actions).toBeVisible()
  await page.mouse.up()
  await expect(actions.getByRole('menuitem', { name: 'Pin Tab', exact: true })).toBeVisible()
  await page.locator('.capacitorTabActionsBackdrop').click({ position: { x: 5, y: 5 } })
  await expect(actions).toBeHidden()

  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(card).toHaveClass(/holding/)
  await page.mouse.move(x + 24, y + 24, { steps: 4 })
  await expect(card).toHaveClass(/dragging/)
  await page.mouse.up()
  await expect(actions).toBeHidden()
  await expect(card).not.toHaveClass(/holding|dragging/)
  await expect(page.locator('.capacitorPhoneTabDialog')).toBeVisible()

  await target.click({ button: 'right' })
  await expect(actions).toBeVisible()
})

test('phone dragged cards follow the pointer and slide neighbors into their new slots', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 760 })
  await page.evaluate(async () => {
    for (let index = 0; index < 3; index++) {
      await window.$store.dispatch('createTab', { route: '/subscriptions', makeActive: false })
    }
  })
  await enablePhoneTabSwitcher(page)
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  const cards = page.locator('.capacitorPhoneTabRow')
  const source = cards.first()
  const neighbor = cards.nth(1)
  const initial = await source.boundingBox()
  const adjacent = await neighbor.boundingBox()
  const x = initial.x + initial.width / 2
  const y = initial.y + 30
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(source).toHaveClass(/holding/)
  await page.mouse.move(x + 24, y + 18, { steps: 3 })
  await expect.poll(async () => {
    const rect = await source.boundingBox()
    return { x: Math.round(rect.x - initial.x), y: Math.round(rect.y - initial.y) }
  }).toEqual({ x: 24, y: 18 })
  await page.mouse.move(adjacent.x + adjacent.width / 2, y + 18, { steps: 6 })
  await expect.poll(async () => (await neighbor.boundingBox()).x).toBeCloseTo(initial.x, 0)
  await expect(source).toHaveCSS('transition-duration', '0s')
  await expect(neighbor).not.toHaveCSS('transition-duration', '0s')
  await expect(page.locator('.capacitorTabActions')).toBeHidden()
  // Cancelling returns to the committed order without activating a tab.
  await source.dispatchEvent('pointercancel')
  await page.mouse.up()
  await expect.poll(async () => (await source.boundingBox()).x).toBeCloseTo(initial.x, 0)
  await expect.poll(async () => (await neighbor.boundingBox()).x).toBeCloseTo(adjacent.x, 0)
})

test('phone card dragging keeps its finger offset while scrolling and stops at the content end', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 450 })
  await page.evaluate(async () => {
    window.ftElectron.setZoomFactor(0.95)
    for (let index = 0; index < 7; index++) {
      await window.$store.dispatch('createTab', { route: '/subscriptions', makeActive: false })
    }
  })
  await enablePhoneTabSwitcher(page)
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  const card = page.locator('.capacitorPhoneTabRow').first()
  const panel = page.locator('.capacitorPhoneTabList')
  const bounds = await card.boundingBox()
  const viewport = await panel.boundingBox()
  const x = bounds.x + bounds.width / 2
  const edgeY = viewport.y + viewport.height - 12
  await page.mouse.move(x, bounds.y + 30)
  await page.mouse.down()
  await expect(card).toHaveClass(/holding/)
  await page.mouse.move(x, edgeY, { steps: 5 })
  await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBeGreaterThan(100)
  await expect.poll(async () => (await card.boundingBox()).y).toBeCloseTo(edgeY - 30, 0)
  await expect.poll(async () => {
    const state = await phoneTabScrollState(page, '.capacitorPhoneOpenTabs')
    return Math.abs(state.scrollTop - state.maximum)
  }).toBeLessThan(2)
  // Keep holding at the edge after reaching the end; the translated card
  // must not continually extend the scroll range beneath itself.
  await page.waitForTimeout(300)
  const state = await phoneTabScrollState(page, '.capacitorPhoneOpenTabs')
  expect(state.scrollTop).toBeLessThanOrEqual(state.maximum + 1)
  await card.dispatchEvent('pointercancel')
  await page.mouse.up()
  await expect(card).not.toHaveClass(/holding|dragging/)
})

test('fits synced-device tabs in the phone tab organizer', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 760 })
  await enablePhoneTabSwitcher(page)
  await enableSyncedSessions(page)
  await page.evaluate(() => {
    window.$store.commit('setSyncServerOtherDeviceSessions', [
      {
        syncDeviceId: 'desktop-e2e',
        syncPlatform: 'desktop',
        sessionId: 'desktop-session',
        tabs: [
          { id: 'history', title: 'History', url: '/history' },
          { id: 'subscriptions', title: 'Subscriptions', url: '/subscriptions' },
        ]
      },
      {
        syncDeviceId: 'mobile-e2e',
        syncPlatform: 'mobile',
        sessionId: 'mobile-session',
        tabs: [
          { id: 'home', title: 'Home', url: '/home' },
        ]
      },
    ])
  })
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  await page.getByRole('tab', { name: 'Tabs from other devices' }).click()

  const dialog = page.locator('.capacitorPhoneTabDialog')
  await expect.poll(() => dialog.evaluate(element => (
    element.scrollWidth <= element.clientWidth + 1
  ))).toBe(true)

  const touchTargetHeights = await dialog.getByRole('button').evaluateAll(buttons => (
    buttons.map(button => button.getBoundingClientRect().height)
  ))
  expect(touchTargetHeights.every(height => height >= 48)).toBe(true)
  const actionAlignment = await dialog.locator('.capacitorPhoneSyncedSessionHeader')
    .evaluate(header => {
      const headerBounds = header.getBoundingClientRect()
      const openAllBounds = header.querySelector('.capacitorPhoneSyncedOpenAll').getBoundingClientRect()
      const deleteBounds = header.querySelector('.capacitorPhoneSyncedDelete').getBoundingClientRect()
      return {
        openAllStartOffset: Math.abs(openAllBounds.left - headerBounds.left),
        deleteEndOffset: Math.abs(deleteBounds.right - headerBounds.right),
      }
    })
  expect(actionAlignment.openAllStartOffset).toBeLessThanOrEqual(1)
  expect(actionAlignment.deleteEndOffset).toBeLessThanOrEqual(1)
  await expect(dialog.locator('.capacitorPhoneTabViewTabs [aria-selected="true"]')).toBeVisible()

  await setWindowSize(app, page, { width: 760, height: 375 })
  await expect.poll(() => dialog.evaluate(element => (
    element.scrollWidth <= element.clientWidth + 1 &&
    element.scrollHeight <= element.clientHeight + 1
  ))).toBe(true)
})

for (const layout of ['phone', 'desktop']) {
  test(`confirms opening all synced tabs in the ${layout} organizer`, async ({ app, page }) => {
    if (layout === 'phone') {
      await setWindowSize(app, page, { width: 375, height: 760 })
      await enablePhoneTabSwitcher(page)
    }
    await enableSyncedSessions(page)
    await page.evaluate(() => {
      window.$store.commit('setSyncServerOtherDeviceSessions', [{
        syncDeviceId: 'desktop-e2e',
        syncPlatform: 'desktop',
        sessionId: 'desktop-session',
        tabs: [
          { id: 'history', title: 'History', url: '/history' },
          { id: 'playlists', title: 'Playlists', url: '/playlists' },
        ],
      }])
    })
    const initialTabIds = await page.evaluate(() => window.ftElectron.tabs.getState().then(state => state.tabs.map(tab => tab.id)))
    await page.locator(layout === 'phone' ? '.capacitorPhoneTabSwitcherButton' : '.tabBar .tabOrganizerButton').click()
    const organizer = page.getByRole('dialog', { name: 'Tab Organizer', exact: true })
    if (layout === 'phone') await organizer.getByRole('tab', { name: 'Tabs from other devices' }).click()
    const openAll = organizer.getByRole('button', { name: 'Open all tabs' })
    const confirmation = page.getByRole('dialog', { name: 'Open all tabs?', exact: true })
    // A single synced tab must still open directly, without the bulk confirmation.
    await organizer.locator(layout === 'phone' ? '.capacitorPhoneSyncedTabTarget' : '.syncedTabTarget')
      .filter({ hasText: 'History' }).click()
    await expect.poll(() => page.evaluate(() => window.ftElectron.tabs.getState().then(state => state.tabs.length)))
      .toBe(initialTabIds.length + 1)
    expect(await page.evaluate(() => window.ftElectron.tabs.getState().then(state => state.tabs.at(-1).route.fullPath)))
      .toBe('/history')
    await expect(confirmation).toHaveCount(0)
    if (layout === 'phone') {
      await expect(organizer).toHaveCount(0)
      await page.locator('.capacitorPhoneTabSwitcherButton').click()
      await organizer.getByRole('tab', { name: 'Tabs from other devices' }).click()
    }
    const tabIdsBefore = await page.evaluate(() => window.ftElectron.tabs.getState().then(state => state.tabs.map(tab => tab.id)))
    await page.evaluate(() => {
      const store = window.$store
      const openSession = store._actions.openSyncServerSession[0]
      window.__syncOpen = { calls: 0 }
      store._actions.openSyncServerSession[0] = async session => {
        window.__syncOpen.calls += 1
        await new Promise((resolve, reject) => {
          window.__syncOpen.release = fail => fail ? reject(new Error('Test opening failure')) : resolve()
        })
        return openSession(session)
      }
    })
    for (const dismiss of ['cancel', 'escape', 'backdrop']) {
      await openAll.click()
      await expect(confirmation).toContainText('Desktop · 2 tabs')
      await expect(organizer).toHaveAttribute('inert', '')
      if (dismiss === 'cancel') await confirmation.getByRole('button', { name: 'Cancel' }).click()
      else if (dismiss === 'escape') await page.keyboard.press('Escape')
      else await page.locator('.prompt:not([inert])').click({ position: { x: 5, y: 5 } })
      await expect(confirmation).toHaveCount(0)
      await expect(organizer).not.toHaveAttribute('inert')
      await expect(openAll).toBeFocused()
      expect(await page.evaluate(() => window.ftElectron.tabs.getState().then(state => state.tabs.map(tab => tab.id))))
        .toEqual(tabIdsBefore)
    }
    for (const [index, fail] of [true, false].entries()) {
      await openAll.click()
      await confirmation.getByRole('button', { name: 'Open all tabs', exact: true }).click()
      await expect.poll(() => page.evaluate(() => window.__syncOpen.calls)).toBe(index + 1)
      await expect(confirmation).toBeVisible()
      await expect(organizer).toHaveAttribute('inert', '')
      await expect(confirmation).toHaveAttribute('inert', '')
      // Synthetic clicks exercise the handler guard even when native inert filtering is bypassed.
      await confirmation.getByRole('button', { name: 'Open all tabs', exact: true }).dispatchEvent('click')
      await confirmation.getByRole('button', { name: 'Cancel', exact: true }).dispatchEvent('click')
      await page.keyboard.press('Escape')
      await page.mouse.click(5, 5)
      await expect(organizer).toBeVisible()
      await expect(confirmation).toBeVisible()
      expect(await page.evaluate(() => window.__syncOpen.calls)).toBe(index + 1)
      await page.evaluate(fail => window.__syncOpen.release(fail), fail)
      await expect(confirmation).toHaveCount(0)
      if (fail) {
        await expect(organizer).not.toHaveAttribute('inert')
        await expect(openAll).toBeFocused()
        expect(await page.evaluate(() => window.ftElectron.tabs.getState().then(state => state.tabs.map(tab => tab.id))))
          .toEqual(tabIdsBefore)
      }
    }
    if (layout === 'phone') await expect(organizer).toHaveCount(0)
    else await expect(organizer).not.toHaveAttribute('inert')
    await expect.poll(() => page.evaluate(() => window.ftElectron.tabs.getState().then(state => (
      state.tabs.slice(-2).map(tab => tab.route.fullPath)
    )))).toEqual(['/history', '/playlists'])
    expect(await page.evaluate(() => window.ftElectron.tabs.getState().then(state => state.tabs.length)))
      .toBe(tabIdsBefore.length + 2)
  })
}

test('shows remote tab sets as tabs and confirms deletion in the phone organizer', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 760 })
  await page.evaluate(() => window.ftElectron.setZoomFactor(0.95))
  await enablePhoneTabSwitcher(page)
  await enableSyncedSessions(page)
  await page.evaluate(() => {
    const store = window.$store
    store.commit('setSyncServerOtherDeviceSessions', [
      {
        syncDeviceId: 'phone-e2e',
        syncPlatform: 'mobile',
        sessionId: 'mobile-session-e2e',
        tabs: Array.from({ length: 30 }, (_, index) => ({
          id: `mobile-${index}`,
          title: `Mobile tab ${index}`,
          url: `/watch/mobile-${index}`,
        })),
      },
      {
        syncDeviceId: 'desktop-e2e',
        syncPlatform: 'desktop',
        sessionId: 'desktop-session-e2e',
        tabs: [{ id: 'desktop-subscriptions', title: 'Desktop subscriptions', url: '/subscriptions' }],
      },
      ...Array.from({ length: 7 }, (_, sessionIndex) => ({
        syncDeviceId: `extra-desktop-${sessionIndex}`,
        syncPlatform: 'desktop',
        sessionId: `extra-session-${sessionIndex}`,
        tabs: Array.from({ length: sessionIndex + 2 }, (_, tabIndex) => ({
          id: `extra-${sessionIndex}-${tabIndex}`,
          title: `Extra tab ${sessionIndex}-${tabIndex}`,
          url: `/watch/extra-${sessionIndex}-${tabIndex}`,
        })),
      })),
    ])
    store._actions.deleteSyncServerSession = [session => {
      store.commit(
        'setSyncServerOtherDeviceSessions',
        store.getters.getSyncServerOtherDeviceSessions.filter(candidate => (
          candidate.syncDeviceId !== session.syncDeviceId ||
          candidate.sessionId !== session.sessionId
        ))
      )
      return Promise.resolve(true)
    }]
  })

  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  const organizer = page.locator('.capacitorPhoneTabDialog')
  await organizer.getByRole('tab', { name: 'Tabs from other devices' }).click()

  const sessionTabs = organizer.locator('.capacitorPhoneSyncedSessionTabs')
  const mobileTab = sessionTabs.getByRole('tab', { name: 'Mobile · 30 tabs', exact: true })
  const desktopTab = sessionTabs.getByRole('tab', { name: 'Desktop · 1 tab', exact: true })
  const syncedPanel = organizer.locator('.capacitorPhoneSyncedTabs')
  const syncedSet = organizer.locator('.capacitorPhoneSyncedSession[role="tabpanel"]')
  await expect(sessionTabs).toHaveAttribute('data-overlayscrollbars-viewport')
  const sessionTablist = sessionTabs.getByRole('tablist', { name: 'Tabs from other devices' })
  await expect(sessionTablist).toHaveCount(1)
  await expect(sessionTablist.locator(':scope > [role="tab"]')).toHaveCount(9)
  await expect(sessionTabs.getByRole('tab')).toHaveCount(9)
  await expect.poll(() => sessionTabs.evaluate(element => ({
    horizontallyScrollable: element.scrollWidth > element.clientWidth,
    selectedSetVisible: document.querySelector('.capacitorPhoneSyncedTabs').clientHeight > 0,
  }))).toEqual({ horizontallyScrollable: true, selectedSetVisible: true })
  await expect(mobileTab).toHaveAttribute('aria-selected', 'true')
  await expect(desktopTab).toHaveAttribute('aria-selected', 'false')
  await expect(syncedSet).toContainText('Mobile tab 0')
  await expect(syncedSet).not.toContainText('Desktop subscriptions')

  await mobileTab.press('ArrowRight')
  await expect(desktopTab).toBeFocused()
  await expect(desktopTab).toHaveAttribute('aria-selected', 'true')
  await expect(syncedSet).toContainText('Desktop subscriptions')
  await expect(syncedSet).not.toContainText('Mobile tab 0')
  // The chosen device survives a visit to the open tabs.
  await organizer.getByRole('tab', { name: /open tabs?$/ }).click()
  await organizer.getByRole('tab', { name: 'Tabs from other devices' }).click()
  await expect(desktopTab).toHaveAttribute('aria-selected', 'true')
  await expect(syncedSet).toContainText('Desktop subscriptions')

  await desktopTab.press('Home')
  await expect(mobileTab).toBeFocused()
  await expect(mobileTab).toHaveAttribute('aria-selected', 'true')
  await syncedPanel.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(async () => (
    await phoneTabScrollState(page, '.capacitorPhoneSyncedTabsContent')
  ).scrollTop).toBeGreaterThan(0)

  const deleteSet = syncedSet.getByRole('button', { name: 'Delete: Mobile · 30 tabs' })
  await deleteSet.click()
  let confirmation = page.getByRole('dialog', { name: 'Delete' })
  await expect(confirmation).toContainText('Mobile · 30 tabs')
  await expect(organizer).toHaveAttribute('inert', '')
  await confirmation.getByRole('button', { name: 'Cancel' }).click()
  await expect(organizer).not.toHaveAttribute('inert')
  await expect(syncedSet).toBeVisible()

  await deleteSet.click()
  confirmation = page.getByRole('dialog', { name: 'Delete' })
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(mobileTab).toHaveCount(0)
  await expect(desktopTab).toBeFocused()
  await expect(desktopTab).toHaveAttribute('aria-selected', 'true')
  await expect(syncedSet).toContainText('Desktop subscriptions')
  await expect.poll(() => phoneTabScrollState(page, '.capacitorPhoneSyncedTabsContent')).toEqual({
    scrollTop: 0,
    maximum: 0,
    scrollbarUnusable: true,
  })
  await page.evaluate(() => {
    const store = window.$store
    store.commit('setSyncServerOtherDeviceSessions', store.getters.getSyncServerOtherDeviceSessions.slice(0, 1))
  })
  await syncedSet.getByRole('button', { name: 'Delete: Desktop · 1 tab' }).click()
  await page.getByRole('dialog', { name: 'Delete' })
    .getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(sessionTabs).toHaveCount(0)
  await expect(organizer.locator('.capacitorPhoneTabTarget[aria-selected="true"]')).toBeFocused()
})

test('restores and clamps the real phone tab organizer viewports', async ({ app, page }) => {
  const privacyKey = randomBytes(32).toString('base64')
  const desktopDeviceId = randomSyncServerDeviceId()
  const encryptedDeviceInfo = await encryptSyncServerDeviceInfo({
    name: 'Living room PC',
    platform: 'linux',
    architecture: 'x64',
    release: '6.16.4-arch1-1',
  }, privacyKey, desktopDeviceId)
  let accountSessionRequests = 0
  let healthRequests = 0
  await page.route('https://sync.opentubex.org/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/health') {
      healthRequests++
      await route.fulfill({ status: 200, json: { capabilities: { account_sessions: 1 } } })
    } else if (pathname === '/v1/account/sessions') {
      accountSessionRequests++
      await route.fulfill({
        status: 200,
        json: {
          sessions: [{
            device_id: desktopDeviceId,
            encrypted_device_info: encryptedDeviceInfo,
          }],
        },
      })
    } else {
      await route.fulfill({ status: 500, body: 'Unexpected sync request' })
    }
  })
  await setWindowSize(app, page, { width: 375, height: 760 })
  await page.evaluate(() => window.ftElectron.setZoomFactor(0.95))
  await enablePhoneTabSwitcher(page)
  await enableSyncedSessions(page)
  await page.evaluate(async ({ desktopDeviceId, privacyKey }) => {
    const store = window.$store
    store.commit('setSyncServerPrivacyKey', privacyKey)
    store.commit('setSyncServerOtherDeviceSessions', [
      {
        syncDeviceId: desktopDeviceId,
        syncPlatform: 'desktop',
        sessionId: 'long-session-e2e',
        tabs: Array.from({ length: 30 }, (_, index) => ({
          id: `synced-${index}`,
          title: `Synced tab ${index}`,
          url: `/watch/synced-${index}`,
        })),
      },
      {
        syncDeviceId: desktopDeviceId,
        syncPlatform: 'desktop',
        sessionId: 'short-session-e2e',
        tabs: [{ id: 'short-synced', title: 'Short synced tab', url: '/subscriptions' }],
      },
    ])
    for (let index = 0; index < 30; index++) {
      await store.dispatch('createTab', { route: `/watch/local-${index}`, makeActive: false, lazyLoad: true })
    }
  }, { desktopDeviceId, privacyKey })
  await expect.poll(() => page.locator('.capacitorPhoneTabCount').textContent()).toBe('31')
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  await expect.poll(() => accountSessionRequests).toBe(1)
  expect(healthRequests).toBe(0)

  const openPanel = page.locator('#capacitor-phone-open-tabs-panel')
  await expect(openPanel).toHaveAttribute('data-overlayscrollbars-viewport')
  await openPanel.evaluate(element => { element.scrollTop = 240 })
  await expect.poll(async () => (await phoneTabScrollState(page, '.capacitorPhoneOpenTabs')).scrollTop)
    .toBeCloseTo(240, 0)
  await page.getByRole('tab', { name: 'Tabs from other devices' }).click()

  const syncedPanel = page.locator('.capacitorPhoneSyncedTabs')
  await expect(page.getByRole('tab', { name: 'Living room PC · 30 tabs', exact: true }))
    .toHaveAttribute('aria-selected', 'true')
  await expect(syncedPanel).toHaveAttribute('data-overlayscrollbars-viewport')
  await syncedPanel.evaluate(element => { element.scrollTop = 360 })
  await expect.poll(async () => (await phoneTabScrollState(page, '.capacitorPhoneSyncedTabsContent')).scrollTop)
    .toBeCloseTo(360, 0)
  await page.getByRole('tab', { name: /open tabs/ }).click()
  await expect.poll(async () => (await phoneTabScrollState(page, '.capacitorPhoneOpenTabs')).scrollTop)
    .toBeCloseTo(240, 0)

  await openPanel.evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.evaluate(async () => {
    const store = window.$store
    const ids = store.getters.getTabs.slice(0, -2).map(tab => tab.id)
    for (const id of ids) await store.dispatch('closeTab', id)
  })
  await expect(page.locator('.capacitorPhoneTabRow')).toHaveCount(2)
  await expect.poll(() => phoneTabScrollState(page, '.capacitorPhoneOpenTabs')).toEqual({
    scrollTop: 0,
    maximum: 0,
    scrollbarUnusable: true,
  })

  await page.getByRole('tab', { name: 'Tabs from other devices' }).click()
  await expect.poll(async () => (await phoneTabScrollState(page, '.capacitorPhoneSyncedTabsContent')).scrollTop)
    .toBeCloseTo(360, 0)
  await syncedPanel.evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.evaluate(desktopDeviceId => {
    window.$store.commit('setSyncServerDevices', { [desktopDeviceId]: { name: 'Desk PC', platform: 'linux' } })
  }, desktopDeviceId)
  await page.getByRole('tab', { name: 'Desk PC · 1 tab', exact: true }).click()
  await expect(page.locator('.capacitorPhoneSyncedTabTarget')).toHaveCount(1)
  await expect(page.locator('.capacitorPhoneSyncedSessionTab[aria-selected="true"]'))
    .toHaveText('Desk PC · 1 tab')
  await expect.poll(() => phoneTabScrollState(page, '.capacitorPhoneSyncedTabsContent')).toEqual({
    scrollTop: 0,
    maximum: 0,
    scrollbarUnusable: true,
  })
})

test('mobile tab selection uses checkboxes and cancels without activating', { tag: '@scale' }, async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 760 })
  await page.evaluate(async () => {
    for (let index = 0; index < 5; index++) {
      await window.$store.dispatch('createTab', { route: '/subscriptions', makeActive: false })
    }
  })
  await enablePhoneTabSwitcher(page)
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  const cards = page.locator('.capacitorPhoneTabRow')
  const target = cards.first().locator('.capacitorPhoneTabTarget')
  const bounds = await target.boundingBox()
  await page.mouse.move(bounds.x + 24, bounds.y + 24)
  await page.mouse.down()
  await expect(page.locator('.capacitorTabActions')).toBeVisible()
  await page.mouse.up()
  await page.getByRole('menuitem', { name: 'Close Tabs', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Close Tabs Before', exact: true })).toBeDisabled()
  await expect(page.getByRole('menuitem', { name: 'Close Tabs After', exact: true })).toBeEnabled()
  await expect(page.getByRole('menuitem', { name: 'Close Other Tabs', exact: true })).toBeEnabled()
  await page.getByRole('menuitem', { name: 'Back', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Select Tab', exact: true }).click()
  await expect(cards.first().getByRole('checkbox')).toBeChecked()
  await expect(target).toBeFocused()
  await expect(cards.getByRole('checkbox')).toHaveCount(6)
  await expect(page.locator('.capacitorPhoneNewTab')).toBeHidden()
  await cards.nth(1).getByRole('checkbox').check()
  await expect(page.getByRole('button', { name: 'Close 2 Tabs', exact: true })).toBeVisible()
  await cards.nth(2).locator('.capacitorPhoneTabTarget').click()
  await expect(cards.nth(2).getByRole('checkbox')).toBeChecked()
  await expect(page.locator('.capacitorPhoneTabDialog')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Close 3 Tabs', exact: true })).toBeVisible()
  const panel = page.locator('#capacitor-phone-open-tabs-panel')
  await panel.evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(cards.getByRole('checkbox')).toHaveCount(0)
  await expect(page.locator('.capacitorPhoneNewTab')).toBeVisible()
  // The cancel button disappears, so focus must stay in the dialog for keyboard use.
  await expect(page.locator('.capacitorPhoneTabTarget[aria-selected="true"]')).toBeFocused()
  await expect.poll(async () => {
    const state = await phoneTabScrollState(page, '.capacitorPhoneOpenTabs')
    return state.scrollTop <= state.maximum + 1
  }).toBe(true)
  await setWindowSize(app, page, { width: 760, height: 375 })
  await cards.first().locator('.capacitorPhoneTabTarget').click({ button: 'right' })
  const menuScroll = page.locator('.capacitorTabActionList')
  await menuScroll.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => menuScroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await page.getByRole('menuitem', { name: 'Close Tabs', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Select Tab', exact: true })).toHaveCount(0)
  await expect.poll(() => menuScroll.evaluate(element => ({
    offset: element.scrollTop,
    unusable: element.querySelector('.os-scrollbar-vertical').classList.contains('os-scrollbar-unusable'),
  }))).toEqual({ offset: 0, unusable: true })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: 'Close Tabs', exact: true })).toBeFocused()
  await expect.poll(() => menuScroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await page.getByRole('menuitem', { name: 'Select Tab', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
  await expect(cards.first().getByRole('checkbox')).toBeChecked()
})

test('mobile close submenu keeps Back focused when every action is disabled', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 760 })
  await enablePhoneTabSwitcher(page)
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  await page.locator('.capacitorPhoneTabTarget').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close Tabs', exact: true }).click()
  await expect(page.locator('.capacitorTabActionList button:disabled')).toHaveCount(3)
  await expect(page.getByRole('menuitem', { name: 'Back', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: 'Close Tabs', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.capacitorTabActions')).toBeHidden()
  await expect(page.locator('.capacitorPhoneTabDialog')).toBeVisible()
})

test('phone organizer menu opens selection and closed tabs, and Escape closes one layer at a time', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 760 })
  await page.evaluate(async () => {
    for (const route of ['/history', '/userplaylists']) {
      await window.$store.dispatch('createTab', { route, makeActive: false, lazyLoad: true })
    }
  })
  await enablePhoneTabSwitcher(page)
  await page.locator('.capacitorPhoneTabSwitcherButton').click()
  const organizer = page.locator('.capacitorPhoneTabDialog')
  const cards = organizer.locator('.capacitorPhoneTabRow')
  const more = organizer.getByRole('button', { name: 'More', exact: true })
  const menu = organizer.getByRole('menu', { name: 'More', exact: true })
  const choose = async name => {
    await more.click()
    await menu.getByRole('menuitem', { name, exact: true }).click()
    await expect(menu).toHaveCount(0)
  }

  // Escape leaves only the menu, then only the search.
  await more.click()
  await expect(menu).toBeFocused()
  await expect(menu.getByRole('menuitem', { name: 'Recently Closed', exact: true })).toBeDisabled()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'New Incognito Tab', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()
  await organizer.getByRole('searchbox').fill('no tab matches this')
  await expect(cards).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(cards).toHaveCount(3)

  await choose('Select Tabs')
  await expect(cards.getByRole('checkbox')).toHaveCount(3)
  await expect(cards.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await organizer.getByRole('button', { name: 'Cancel', exact: true }).click()

  await page.evaluate(() => {
    const store = window.$store
    return store.dispatch('closeTab', store.getters.getTabs.at(-1).id)
  })
  await expect(cards).toHaveCount(2)
  await choose('Recently Closed')
  await expect(organizer.locator('.capacitorPhoneTabHistoryEntry')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(cards).toHaveCount(2)
})
