import { expectOverlayScrollRange, expectScrollAtRenderedEnd, setPlayerFullscreen, setWindowSize, test, expect } from '../../helpers/app.mjs'
import { activeTab, findWatchComponent, openMockedVideo, waitForPlayback } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle, startFakeLiveChat } from '../../helpers/watch.mjs'
import { demoPlayerResponse } from '../../helpers/media.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

test.use({ seed: { settings: WATCH_PAGE_SEED } })

async function mockTranslatedEndscreen(app, page) {
  await mockPlayableWatchPage(app, page)

  await page.route(/\/youtubei\/v1\/player/, (route, request) => {
    const videoId = JSON.parse(request.postData() ?? '{}').videoId ?? 'jNQXAC9IVRw'
    const response = demoPlayerResponse(videoId, {
      endscreen: {
        endscreenRenderer: {
          elements: [{
            endscreenElementRenderer: {
              style: 'VIDEO',
              title: { simpleText: 'Translated end-screen title' },
              endpoint: { watchEndpoint: { videoId: 'end-screen-video' } },
              image: {
                thumbnails: [{
                  url: 'https://i.ytimg.com/vi/end-screen-video/hqdefault.jpg',
                  width: 480,
                  height: 270
                }]
              },
              left: '0.1',
              top: '0.1',
              width: '0.3',
              aspectRatio: '1.777',
              startMs: '0',
              endMs: '30000',
              id: 'original-title-annotation'
            }
          }],
          startMs: '0'
        }
      }
    })

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(response)
    })
  })

  await page.evaluate(async () => { await window.$store.dispatch('updateAvoidTranslation', 'watch_only') })
}

/** @param {import('@playwright/test').Locator} scroller */
async function scrollToBottom(scroller) {
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
}

test.describe('watch page', () => {
  test('shows the donor handle in live chat and the expanded donation', { tag: '@scale' }, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    await startFakeLiveChat(await watchViewHandle(page), {
      messages: [{ id: 'donation', text: 'Thank you for the stream! https://example.com/merch', amount: '$10.00', author: '@donor' }]
    })

    const chat = page.locator(`${activeTab} .watchVideoPlaylist`).filter({ hasText: 'Live Chat' })
    const author = chat.locator('.liveChatComments .channelName')
    await expect(author).toBeVisible()
    await expect(author).toHaveText('@donor')
    await expect(author).toHaveAttribute('href', '#/channel/donation-author')

    // The fade mask leaves the scrollbar's strip solid, so messages must end before it.
    const scroller = chat.locator('.liveChatComments')
    const card = scroller.locator('.comment.superChatMessage')
    const cardBox = await card.boundingBox()
    const scrollbarBox = await scroller.locator(':scope > .os-scrollbar-vertical').boundingBox()
    expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(scrollbarBox.x + 0.5)

    await chat.locator('.superChatComments .superChat').click()
    const expanded = chat.locator('.openedSuperChat')
    await expect(expanded.locator('.channelName')).toBeVisible()
    await expect(expanded.locator('.channelName')).toHaveText('@donor')
    await expect(expanded.locator('.channelName')).toHaveAttribute('href', '#/channel/donation-author')
    await expect(expanded.locator('.donationAmount')).toHaveText('$10.00')
    await expect(expanded.locator('.chatMessage')).toHaveText('Thank you for the stream! example.com/merch')

    await app.electronApp.evaluate(({ shell }) => {
      globalThis.superChatExternalUrls = []
      shell.openExternal = async url => {
        globalThis.superChatExternalUrls.push(url)
      }
    })
    await page.evaluate(() => window.$store.dispatch('updateExternalLinkHandling', ''))
    await expanded.locator('.chatMessage a').click()
    await expect.poll(() => app.electronApp.evaluate(() => globalThis.superChatExternalUrls))
      .toEqual(['https://example.com/merch'])
    await expanded.locator('.chatMessage').click({ position: { x: 1, y: 1 } })
    await expect(expanded).toBeVisible()
    await expanded.click({ position: { x: 4, y: 4 } })
    await expect(expanded).toBeHidden()
  })

  test('resizes the sidebar chat from its handle, stays at the live edge, and keeps the size', { tag: '@scale' }, async ({ app, page, uiScale }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    // Keep the sidebar layout at every scale.
    await setWindowSize(app, page, { width: Math.round(1400 * uiScale / 100), height: Math.round(1100 * uiScale / 100) })
    const view = await watchViewHandle(page)
    await startFakeLiveChat(view, {
      messages: Array.from({ length: 14 }, (_, index) => ({ id: `message-${index}`, text: `Message ${index + 1}`, amount: '$1.00' }))
    })

    const chat = page.locator(`${activeTab} .watchVideoPlaylist`).filter({ hasText: 'Live Chat' })
    const scroller = chat.locator('.liveChatComments')
    const handle = chat.getByRole('button', { name: 'Resize Panel' })
    const cardHeight = () => chat.evaluate(element => element.getBoundingClientRect().height)
    await expect(scroller.locator('.comment')).toHaveCount(14)
    // The card grows to its height while it opens.
    await expect(chat).not.toHaveClass(/sidebar-panel-enter/)
    await expectScrollAtRenderedEnd(scroller)
    const initial = await cardHeight()

    // Growing the chat shrinks its scroll range; it stays at the newest message.
    await chat.scrollIntoViewIfNeeded()
    const box = await handle.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 100, { steps: 4 })
    await page.mouse.up()
    await expect.poll(async () => Math.abs(await cardHeight() - initial - 100)).toBeLessThan(2)
    await expectScrollAtRenderedEnd(scroller)
    await expectOverlayScrollRange(scroller)
    const resized = await cardHeight()

    await view.evaluate(async view => {
      view.liveChatOpen = false
      await view.$nextTick()
    })
    await expect(chat).toHaveCount(0)
    await view.evaluate(view => { view.liveChatOpen = true })
    await expect(scroller.locator('.comment')).not.toHaveCount(0)
    await expect.poll(async () => Math.abs(await cardHeight() - resized)).toBeLessThan(2)

    // A double click restores the default height.
    await handle.dblclick()
    await expect.poll(async () => Math.abs(await cardHeight() - initial)).toBeLessThan(2)
    await view.dispose()
  })

  test('stops following new messages when the scrollbar is dragged to the end and back up', { tag: '@scale' }, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    const view = await watchViewHandle(page)
    const messages = Array.from({ length: 80 }, (_, index) => ({ id: `message-${index}`, text: `Message ${index + 1}` }))
    await startFakeLiveChat(view, { messages: messages.slice(0, 60) })

    const chat = page.locator(`${activeTab} .watchVideoPlaylist`).filter({ hasText: 'Live Chat' })
    const scroller = chat.locator('.liveChatComments')
    const toBottom = chat.getByRole('button', { name: 'Scroll to Bottom' })
    await expect(scroller.locator('.comment')).toHaveCount(60)
    await expectScrollAtRenderedEnd(scroller)
    await chat.scrollIntoViewIfNeeded()

    const thumb = await scroller.locator(':scope > .os-scrollbar-vertical .os-scrollbar-handle').boundingBox()
    const x = thumb.x + thumb.width / 2
    const y = thumb.y + thumb.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y - 80, { steps: 4 })
    await expect(toBottom).toBeVisible()
    await page.mouse.move(x, y + 20, { steps: 4 })
    await expectScrollAtRenderedEnd(scroller)
    await expect(toBottom).toBeHidden()
    await page.mouse.move(x, y - 80, { steps: 4 })
    await expect(toBottom).toBeVisible()
    await page.mouse.up()

    const readback = await scroller.evaluate(element => element.scrollTop)
    await view.evaluate((view, added) => view.liveChat.update(added), messages.slice(60, 70))
    await expect(scroller.locator('.comment')).toHaveCount(70)
    await expect(toBottom).toBeVisible()
    expect(Math.abs(await scroller.evaluate(element => element.scrollTop) - readback)).toBeLessThanOrEqual(1)

    // Releasing the thumb at the end follows new messages again.
    const moved = await scroller.locator(':scope > .os-scrollbar-vertical .os-scrollbar-handle').boundingBox()
    await page.mouse.move(x, moved.y + moved.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, y + 60, { steps: 4 })
    await page.mouse.up()
    await expect(toBottom).toBeHidden()
    await view.evaluate((view, added) => view.liveChat.update(added), messages.slice(70))
    await expect(scroller.locator('.comment')).toHaveCount(80)
    await expectScrollAtRenderedEnd(scroller)
    await view.dispose()
  })

  test('scrolls a long expanded Super Chat with overlay scrollbars', { tag: '@scale' }, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    await startFakeLiveChat(await watchViewHandle(page), {
      messages: [
        { id: 'long-donation', text: 'Thank you for the stream, this is a very long Super Chat message. '.repeat(40), amount: '$50.00' },
        { id: 'short-donation', text: 'Short', amount: '$5.00' }
      ]
    })

    const chat = page.locator(`${activeTab} .watchVideoPlaylist`).filter({ hasText: 'Live Chat' })
    const chips = chat.locator('.superChatComments .superChat')
    await chips.filter({ hasText: '$50.00' }).click()
    const expanded = chat.locator('.openedSuperChat')
    await expect(expanded.locator('.donationAmount')).toHaveText('$50.00')
    await expect(expanded).toHaveAttribute('data-overlayscrollbars-viewport', '')
    // The bar measures the new range on a later frame.
    await expect.poll(() => expanded.evaluate(element => ({
      overflows: element.scrollHeight - element.clientHeight > 1,
      nativeScrollbar: getComputedStyle(element).scrollbarWidth,
      overlayScrollbar: element.querySelector(':scope > .os-scrollbar-vertical:not(.os-scrollbar-unusable)') !== null
    }))).toEqual({ overflows: true, nativeScrollbar: 'none', overlayScrollbar: true })

    await scrollToBottom(expanded)
    await expectScrollAtRenderedEnd(expanded)
    await expectOverlayScrollRange(expanded)

    // At this window size, the chat is wider and the message takes fewer lines.
    const originalRange = await expanded.evaluate(element => element.scrollHeight - element.clientHeight)
    await setWindowSize(app, page, { width: 1000, height: 899 })
    await expect.poll(() => expanded.evaluate(element => element.scrollHeight - element.clientHeight))
      .toBeLessThan(originalRange)
    await expectOverlayScrollRange(expanded)

    // Another Super Chat replaces the content and starts at its top.
    await scrollToBottom(expanded)
    await chips.filter({ hasText: '$5.00' }).click()
    await expect(expanded.locator('.donationAmount')).toHaveText('$5.00')
    await expect.poll(() => expanded.evaluate(element => element.scrollTop)).toBe(0)
    await expectOverlayScrollRange(expanded)
  })

  test('retries failed live chat avatars and preserves the pop-out target', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)

    let avatarRequests = 0
    await page.route('https://yt3.ggpht.com/e2e-live-chat-avatar*', (route) => {
      avatarRequests++
      return route.fulfill({ status: 500, body: '' })
    })
    // DNS blocklists can sinkhole yt4, which serves the same avatars as yt3.
    let blockedAvatarRequests = 0
    await page.route('https://yt4.ggpht.com/**', (route) => {
      blockedAvatarRequests++
      return route.abort('timedout')
    })

    const watchView = await watchViewHandle(page)
    await startFakeLiveChat(watchView)

    await expect(page.locator(`${activeTab} .liveChatSkeleton`)).toBeVisible()
    await page.evaluate(async () => {
      await window.$store.dispatch('updateExternalLinkHandling', '')
      window.__e2eOpenedExternalUrl = null
      window.open = (url) => {
        window.__e2eOpenedExternalUrl = String(url)
        return null
      }
    })
    await page.getByRole('link', { name: 'Popout Chat' }).click()
    await expect.poll(() => page.evaluate(() => window.__e2eOpenedExternalUrl))
      .toBe('https://www.youtube.com/live_chat?is_popout=1&v=jNQXAC9IVRw')
    await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)

    await watchView.evaluate(view => view.liveChat.start([{
      id: 'avatar-retry-message', text: 'Avatar retry', avatar: 'https://yt4.ggpht.com/e2e-live-chat-avatar'
    }]))

    const avatar = page.locator(`${activeTab} .liveChatComments .channelThumbnail`).first()
    await expect(avatar).toHaveAttribute('src', /^https:\/\/yt3\.ggpht\.com\/e2e-live-chat-avatar/)
    await expect.poll(() => avatarRequests, { timeout: 6_000 }).toBeGreaterThanOrEqual(2)
    await expect(avatar).toHaveAttribute('src', /opentubex_retry=/)
    expect(blockedAvatarRequests).toBe(0)
  })

  test('replay bursts follow and trim', { tag: '@scale' }, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    await page.locator('video.player').evaluate(element => element.pause())
    const view = await watchViewHandle(page)
    await startFakeLiveChat(view, {
      replay: true,
      messages: Array.from({ length: 300 }, (_, id) => ({ id: `burst-${id}`, text: `Replay burst message ${id}`, offset: id < 150 ? 1000 : 2000 }))
    })
    const chat = page.locator(`${activeTab} .watchVideoPlaylist`).filter({ hasText: 'Live Chat Replay' })
    await expect(chat.locator('.liveChatMessage')).toBeVisible()
    const scroller = chat.locator('.liveChatComments')
    for (const seconds of [1, 2]) {
      await view.evaluate((view, seconds) => { view.currentTime = seconds }, seconds)
      await expect(scroller.locator('.comment')).toHaveCount(150)
      await expect(scroller.locator('.chatMessage').first()).toHaveText(`Replay burst message ${(seconds - 1) * 150}`)
      await expect.poll(() => scroller.evaluate(element =>
        Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop)
      )).toBeLessThanOrEqual(1)
      await expect(scroller.locator(':scope > .os-scrollbar-vertical')).not.toHaveClass(/os-scrollbar-unusable/)
    }
    // Seek clears the full list while playback remains paused.
    await view.evaluate(view => { view.liveChatSeekRequest = { seconds: 0 } })
    await expect(chat.locator('.liveChatMessage')).toBeVisible()
    await expect(chat.locator('.comment')).toHaveCount(0)
    // Empty chat replaces the viewport instead of retaining a zero-range scroller.
    await expect(scroller).toHaveCount(0)
    await expect(chat.locator('.os-scrollbar-vertical')).toHaveCount(0)
    await expect(chat.getByRole('button', { name: 'Scroll to Bottom' })).toHaveCount(0)
  })

  test('keeps replay messages after delayed playback updates and resets on actual seeks', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    const video = page.locator('video.player')
    await video.evaluate(element => element.pause())
    const view = await watchViewHandle(page)
    await startFakeLiveChat(view, { replay: true, messages: [{ id: 'delayed-update-message', text: 'Keep this replay message' }] })
    const chat = page.locator(`${activeTab} .watchVideoPlaylist`).filter({ hasText: 'Live Chat Replay' })
    await expect(chat.getByText('Keep this replay message')).toBeVisible()

    // Simulate a throttled timeupdate without a media seek.
    await view.evaluate(async view => {
      view.currentTime = 8
      await view.$nextTick()
    })
    await expect(chat.getByText('Keep this replay message')).toBeVisible()
    await expect(chat.locator('.liveChatMessage')).toHaveCount(0)
    expect(await view.evaluate(view => view.liveChat.seeks)).toEqual([])

    // Exercise the real media event through the player and Watch into chat.
    await video.evaluate(element => { element.currentTime = 2.25 })
    await expect.poll(() => view.evaluate(view => view.liveChat.seeks.at(-1))).toBe(2250)
    await expect(chat.locator('.liveChatMessage')).toBeVisible()
    await expect(chat.getByText('Keep this replay message')).toHaveCount(0)
  })

  test('keeps live chat and replay visibility independent and restores a closed chat', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)

    const watchView = await watchViewHandle(page)
    await watchView.evaluate(view => view.$store.commit('setHideLiveChat', true))
    await startFakeLiveChat(watchView, { replay: true })

    const replay = page.locator(`${activeTab} .watchVideoPlaylist`).filter({ hasText: 'Live Chat Replay' })
    await expect(replay).toBeVisible()
    const skeleton = replay.locator('.liveChatSkeleton')
    await expect(skeleton).toBeVisible()

    await setPlayerFullscreen(page, true)
    await page.locator('video.player').evaluate(element => element.pause())
    const fullscreenLiveChatToggle = page.locator('.fullscreenLiveChatToggle')
    await fullscreenLiveChatToggle.click({ force: true })
    const fullscreenChat = page.locator('.fullscreenLiveChatOverlay.open')
    const fullscreenSkeleton = fullscreenChat.locator('.liveChatSkeleton')
    await expect(fullscreenSkeleton).toBeVisible()

    const messages = Array.from({ length: 520 }, (_, index) => ({ id: `mock-live-chat-message-${index}`, text: `Mock live chat message ${index}` }))
    await watchView.evaluate((view, first) => view.liveChat.start(first), messages.slice(0, 60))

    const liveChatComments = fullscreenChat.locator('.liveChatComments')
    await expect(liveChatComments).toBeVisible()
    await expect(liveChatComments).toHaveClass(/atLiveEdge/)
    await expect.poll(() => liveChatComments.evaluate(
      element => element.scrollHeight > element.clientHeight
    )).toBe(true)
    await liveChatComments.evaluate((element) => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => liveChatComments.evaluate(
      element => element.scrollTop
    )).toBeGreaterThan(0)

    const readbackAnchor = liveChatComments.locator('.comment').filter({
      has: page.getByText('Mock live chat message 30', { exact: true })
    })
    // Scroll away from the live edge in the same task as the wheel input, like a
    // real wheel scroll. A separate step lets the pending scroll event from the
    // jump to the bottom run in between and re-enable live-edge following.
    await liveChatComments.evaluate((element) => {
      element.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
      const anchor = Array.from(element.querySelectorAll('.comment'))
        .find(comment => comment.querySelector('.chatMessage')?.textContent === 'Mock live chat message 30')
      element.scrollTop = anchor.offsetTop
    })
    const anchorTop = await readbackAnchor.evaluate((element) => (
      element.getBoundingClientRect().top - element.closest('.liveChatComments').getBoundingClientRect().top
    ))

    await watchView.evaluate((view, added) => view.liveChat.update(added), messages.slice(60))

    await expect(liveChatComments.locator('.comment')).toHaveCount(500)
    await expect(liveChatComments.locator('.chatMessage').first()).toHaveText('Mock live chat message 20')
    await expect.poll(() => readbackAnchor.evaluate((element) => Math.round(
      element.getBoundingClientRect().top - element.closest('.liveChatComments').getBoundingClientRect().top
    ))).toBe(Math.round(anchorTop))
    expect(await liveChatComments.evaluate((element) => {
      const content = element.querySelector('.liveChatCommentList')
      const maximumScrollTop = Math.max(0, content.offsetTop + content.offsetHeight - element.clientHeight)
      return {
        maximumScrollTop,
        overflowing: maximumScrollTop > 0,
        scrollTop: element.scrollTop,
        withinRange: element.scrollTop <= maximumScrollTop + 1
      }
    })).toMatchObject({ overflowing: true, withinRange: true })
    await expect(liveChatComments.locator(':scope > .os-scrollbar-vertical'))
      .not.toHaveClass(/os-scrollbar-unusable/)
    await fullscreenChat.getByRole('button', { name: 'Scroll to Bottom' }).click()

    await page.locator('.fullscreenCommentsToggle').click({ force: true })
    await expect(page.locator('.fullscreenCommentsOverlay.open')).toBeVisible()
    await expect.poll(() => liveChatComments.evaluate(element =>
      Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop)
    )).toBeLessThanOrEqual(1)
    await page.locator('.fullscreenCommentsToggle').click({ force: true })
    await expect(page.locator('.fullscreenCommentsOverlay.open')).toHaveCount(0)

    await liveChatComments.locator('.comment').evaluateAll((comments) => {
      for (const comment of comments.slice(3)) {
        comment.style.display = 'none'
      }
    })
    await expect.poll(() => liveChatComments.evaluate(element => ({
      fits: element.scrollHeight <= element.clientHeight,
      scrollTop: element.scrollTop
    }))).toEqual({ fits: true, scrollTop: 0 })
    await expect(liveChatComments.locator(':scope > .os-scrollbar-vertical'))
      .toHaveClass(/os-scrollbar-unusable/)

    await page.keyboard.press('Control+t')
    await expect(page.locator('.tabBar .tab')).toHaveCount(2)
    await page.locator('.tabBar .tab').first().click()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true)
    await expect(page.locator(`${activeTab} .fullscreenLiveChatOverlay`)).toBeHidden()
    await expect(replay).toBeVisible()

    await setPlayerFullscreen(page, true)
    await expect(fullscreenChat).toBeVisible()
    await fullscreenLiveChatToggle.click({ force: true })
    await expect(fullscreenChat).toHaveCount(0)
    await setPlayerFullscreen(page, false)
    await watchView.evaluate((view) => {
      view.liveChat.dispatchEvent(new ErrorEvent('error', { message: 'Unavailable' }))
    })
    await expect(replay.locator('.liveChatError')).toBeVisible()
    await replay.getByRole('button', { name: 'Close Live Chat Replay' }).click()
    await expect(replay).toHaveCount(0)

    const replayToggle = page.getByTitle('Show Live Chat Replay')
    await expect(replayToggle).toBeVisible()
    await replayToggle.click()
    await expect(replay).toBeVisible()
    await expect(replay.getByRole('button', { name: 'Close Live Chat Replay' })).toBeVisible()

    await watchView.evaluate(async (view) => {
      view.$store.commit('setHideLiveChat', false)
      view.$store.commit('setHideLiveChatReplay', true)
      await view.$nextTick()
    })
    await expect(replay).toHaveCount(0)
    await expect(page.getByTitle('Show Live Chat Replay')).toHaveCount(0)

    await watchView.evaluate(async (view) => {
      view.liveChat.is_replay = false
      view.liveChatIsReplay = false
      view.isLive = true
      await view.$nextTick()
    })
    const activeChat = page.locator(`${activeTab} .watchVideoPlaylist`).filter({ hasText: 'Live Chat' })
    await expect(activeChat).toBeVisible()
    await activeChat.getByRole('button', { name: 'Close Live Chat' }).click()
    await expect(activeChat).toHaveCount(0)

    const activeChatToggle = page.getByTitle('Show Live Chat')
    await expect(activeChatToggle).toBeVisible()
    await activeChatToggle.click()
    await expect(activeChat).toBeVisible()

    await watchView.evaluate(async (view) => {
      view.$store.commit('setHideLiveChat', true)
      await view.$nextTick()
    })
    await expect(activeChat).toHaveCount(0)
  })

  test('transitions a premiere when its start time passes', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    await page.clock.install({ time: Date.now() })

    const watchComponent = await page.evaluateHandle(findWatchComponent)
    await watchComponent.evaluate(async (component) => {
      const watchView = component.proxy
      watchView.isLoading = false
      watchView.errorMessage = ''
      watchView.isUpcoming = true
      watchView.playabilityStatus = 'UNPLAYABLE'
      watchView.upcomingTimestamp = 'August 11 at 5:00 PM'
      watchView.premiereDate = new Date(Date.now() + 60_000)
      watchView.scheduleLiveReminderStartInvalidation()
      await watchView.$nextTick()
    })

    await expect(page.locator(`${activeTab} .premiereTextTimeLeft`)).toHaveCount(1)

    await page.clock.fastForward(60_001)

    await expect(page.locator(`${activeTab} .premiereTextTimeLeft`)).toHaveCount(0)
    await expect(page.locator(`${activeTab} .premiereText`)).toHaveText(
      'Starting soon, please refresh the page to check again'
    )
  })

  test('keeps original video titles in end-screen annotations', async ({ app, page }) => {
    await mockTranslatedEndscreen(app, page)
    await page.route(/\/oembed\?/, route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ title: 'Original end-screen title' })
    }))

    await openMockedVideo(page)
    await waitForPlayback(page)

    await expect(page.locator(`${activeTab} .annotationTitleText`))
      .toHaveText('Original end-screen title')
  })

  test('does not replace an end-screen title after original text is disabled', async ({ app, page }) => {
    await mockTranslatedEndscreen(app, page)

    let releaseOembed
    const { promise: oembedRequested, resolve: markOembedRequested } = Promise.withResolvers()
    await page.route(/\/oembed\?/, async (route) => {
      markOembedRequested()
      await new Promise((resolve) => { releaseOembed = resolve })
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ title: 'Original end-screen title' })
      })
    })

    await openMockedVideo(page)
    await waitForPlayback(page)
    await oembedRequested

    await page.evaluate(async () => { await window.$store.dispatch('updateAvoidTranslation', 'disabled') })
    const oembedResponse = page.waitForResponse(/\/oembed\?/)
    releaseOembed()
    await oembedResponse
    await page.waitForTimeout(100)

    await expect(page.locator(`${activeTab} .annotationTitleText`))
      .toHaveText('Translated end-screen title')
  })
})
