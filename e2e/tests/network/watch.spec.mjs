import { sel, submitSearch, mainProfile, setWindowSize } from '../../helpers/app.mjs'
import { test, expect, setPlayerFullscreen } from '../../helpers/innertube.mjs'
import { findWatchComponent, openVideoOrSkip, playWhenLoaded, seekAsViewer, waitForPlaybackOrSkip } from '../../helpers/player.mjs'
import { loadComments } from '../../helpers/watch.mjs'

// "Me at the zoo" - the oldest video on YouTube, short and stable.
const VIDEO_URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const COMMENTS_DISABLED_VIDEO = {
  id: 'Mapn4dhcFlc',
  title: 'Public Works - How to turn your water on and off',
  url: 'https://www.youtube.com/watch?v=Mapn4dhcFlc'
}
// YouTube credits the song in the description's music section.
const MUSIC_VIDEO = {
  id: 'dQw4w9WgXcQ',
  title: 'Never Gonna Give You Up',
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
}
function openVideo(page, video = { id: 'jNQXAC9IVRw', title: 'Me at the zoo', url: VIDEO_URL }) {
  return openVideoOrSkip(test, page, video)
}

function disableAutomaticCommentLoading(page) {
  return page.evaluate(() => {
    const store = window.$store
    store.commit('setAutoLoadComments', false)
  })
}

test.describe('background watch tab', () => {
  test.use({
    seed: {
      settings: {
        autoLoadComments: true
      }
    }
  })

  test('auto-loads comments for a video opened in the background', async ({ page, innertube }) => {
    test.skip(innertube.replay, 'watch page hydration needs the real API')
    await page.evaluate((route) => window.ftElectron.tabs.create({
      route,
      makeActive: false
    }), '/watch/jNQXAC9IVRw')

    const backgroundTab = page.locator(sel.tabs).nth(1)
    const backgroundContent = page.locator('.tabContent[aria-hidden="true"]').nth(0)
    await expect(backgroundContent.locator('.videoTitle')).toContainText('Me at the zoo', { timeout: 30_000 })
    await expect(backgroundContent.locator('.commentsTitle')).toHaveCount(1, { timeout: 30_000 })
    await expect(backgroundContent.locator('.comment')).not.toHaveCount(0, { timeout: 30_000 })

    await backgroundTab.click()
    await expect(page.locator('.commentsTitle')).toBeVisible()
  })
})

test.describe('watch page metadata', () => {
  // The tab shows a play icon instead of the channel avatar while the video
  // plays, so keep this tab out of the playing state entirely.
  test.use({ seed: { settings: { autoplayVideos: false } } })

  test('shows video metadata', async ({ page }) => {
    await openVideo(page)
    await expect(page.getByText('jawed').first()).toBeVisible()
    await expect(page.locator(sel.activeTab).locator('img.tabAvatar')).toBeVisible()
  })

  test('shows the music credited in the description', async ({ page, innertube }) => {
    test.skip(innertube.replay, 'watch page hydration needs the real API')
    await openVideo(page, MUSIC_VIDEO)
    const description = page.locator('.videoDescription').visible()
    await expect(description.locator('.musicHeading')).toHaveText('Music')
    const track = description.locator('.musicTrack').first()
    // YouTube credits the song, or only its album in a newer layout it serves to some requests
    await expect(track.locator('.musicTrackTitle')).toContainText(/Never Gonna Give You Up|Whenever You Need Somebody/)
    await expect(track.locator('.musicTrackArtist')).toHaveText('Rick Astley')
    await expect(track.locator('img.musicTrackArt[src]').first()).toHaveAttribute('src', /^https:\/\//)
  })
})

test.describe('watch page', () => {
  test('shows a pasted comment link as the first unpinned highlighted comment', async ({ page, innertube }) => {
    test.skip(innertube.replay, 'watch page hydration needs the real API')
    const commentId = 'UgxZaBRFEKqDUoZULy94AaABAg'
    await submitSearch(page, `${VIDEO_URL}&lc=${commentId}&pp=0gcJCSIANpG00pGi`)

    await expect(page).toHaveURL(new RegExp(`#\\/watch\\/jNQXAC9IVRw\\?.*commentId=${commentId}`))
    const badge = page.getByText('Highlighted comment', { exact: true })
    await expect(badge).toBeVisible({ timeout: 60_000 })

    const highlightedThread = badge.locator('..')
    await expect.poll(async () => {
      return highlightedThread.evaluate((thread) => {
        const threads = [...thread.parentElement.children]
        const highlightedIndex = threads.indexOf(thread)
        const lastPinnedIndex = threads.findLastIndex(candidate => candidate.querySelector('.commentPinned'))
        const allPreviousThreadsArePinned = threads
          .slice(0, highlightedIndex)
          .every(candidate => candidate.querySelector('.commentPinned') !== null)
        return highlightedIndex >= 0 &&
          allPreviousThreadsArePinned &&
          highlightedIndex === lastPinnedIndex + 1
      })
    }).toBe(true)

    const replyId = 'UgzuC3zzpRZkjc5Qzsd4AaABAg.958xaQsh63D95AEkVnh_di'
    await submitSearch(page, `${VIDEO_URL}&lc=${replyId}`)

    await expect(page).toHaveURL(new RegExp(`commentId=${replyId.replace('.', '\\.')}`))
    const replyBadge = page.getByText('Highlighted reply', { exact: true })
    await expect(replyBadge).toBeVisible({ timeout: 60_000 })
  })

  test('fullscreen comments keep auto-loading while the sentinel stays visible', async ({ page, innertube }) => {
    test.skip(innertube.replay, 'needs more comment pages than are recorded')
    await openVideo(page)
    await waitForPlaybackOrSkip(test, page)

    await expect(page.locator('.commentsTitle')).toBeVisible({ timeout: 30_000 })

    await setPlayerFullscreen(page, true)
    await page.locator('.fullscreenCommentsToggle').click({ force: true })

    const comments = page.locator('.fullscreenCommentsOverlay .commentsContentWrapper')
    const commentCards = page.locator('.fullscreenCommentsOverlay .comment')
    await expect(comments).toBeVisible()

    await page.addStyleTag({
      content: `
        .fullscreenCommentsOverlay .comment { display: none; }
        .fullscreenCommentsOverlay.open { inset-block-start: calc(100% - 306px) !important; }
      `
    })
    await page.route(/\/youtubei\/v1\/next/, async (route) => {
      await new Promise(resolve => setTimeout(resolve, 500))
      await route.continue()
    })
    await page.evaluate(() => {
      const store = window.$store
      store.commit('setAutoLoadComments', true)
    })
    const initialCommentCount = await commentCards.count()
    await expect.poll(() => commentCards.count(), { timeout: 30_000 }).toBeGreaterThan(initialCommentCount)
    const repeatedLoadCount = await commentCards.count()
    await expect.poll(() => commentCards.count(), { timeout: 30_000 }).toBeGreaterThan(repeatedLoadCount)
  })

  test('keeps the thumbnail visible while switching formats', async ({ page, innertube }) => {
    test.skip(innertube.replay, 'needs the adaptive formats of the real API')
    await openVideo(page)
    await waitForPlaybackOrSkip(test, page)

    const initialUrl = page.url()
    const player = page.locator('.ftVideoPlayer')
    const watchComponent = await page.evaluateHandle(findWatchComponent)
    const formats = await player.evaluate((element, watchComponent) => {
      const overlay = element.ui ?? element.querySelector('video')?.ui
      const shakaPlayer = overlay?.getControls().getPlayer()
      if (!watchComponent || !shakaPlayer) {
        throw new Error('Unable to access the mounted player')
      }

      window.__hasLoadedAtFormatUnload = []
      window.__blockNextFormatUnload = false
      window.__formatUnloadBlocked = false
      const unload = shakaPlayer.unload.bind(shakaPlayer)
      shakaPlayer.unload = async (...args) => {
        window.__hasLoadedAtFormatUnload.push(watchComponent.refs.player.hasLoaded)
        await unload(...args)

        if (window.__blockNextFormatUnload) {
          window.__blockNextFormatUnload = false
          await new Promise(resolve => {
            window.__finishFormatUnload = resolve
            window.__formatUnloadBlocked = true
          })
        }
      }

      const watchView = watchComponent.proxy
      const oldFormat = watchView.activeFormat
      const newFormat = oldFormat === 'audio' ? 'dash' : 'audio'
      watchView.handleFormatChange(newFormat)
      return { oldFormat, newFormat }
    }, watchComponent)

    await expect.poll(() => page.evaluate(() => window.__hasLoadedAtFormatUnload)).toEqual([false])
    await expect.poll(() => watchComponent.evaluate((component) => ({
      format: component.proxy.activeFormat,
      loaded: component.refs.player.hasLoaded
    }))).toEqual({ format: formats.newFormat, loaded: true })
    expect(page.url()).toBe(initialUrl)

    const playbackPosition = await player.locator('video').evaluate((element) => {
      if (element.paused) throw new Error('Expected playback before the rapid format switch')
      return element.currentTime
    })
    await page.evaluate(() => { window.__blockNextFormatUnload = true })
    await watchComponent.evaluate((component, format) => component.proxy.handleFormatChange(format), formats.oldFormat)
    await expect.poll(() => page.evaluate(() => window.__formatUnloadBlocked)).toBe(true)
    await expect(player.locator('.countdownPoster, .musicAudioSurface')).toBeVisible()
    await watchComponent.evaluate((component, format) => component.proxy.handleFormatChange(format), formats.newFormat)
    await page.evaluate(() => window.__finishFormatUnload())
    await expect.poll(() => watchComponent.evaluate((component) => ({
      format: component.proxy.activeFormat,
      loaded: component.refs.player.hasLoaded,
      paused: component.refs.player.$el.querySelector('video').paused
    }))).toEqual({ format: formats.newFormat, loaded: true, paused: false })
    await expect.poll(() => player.locator('video').evaluate(element => element.currentTime))
      .toBeGreaterThanOrEqual(playbackPosition - 1)
    expect(page.url()).toBe(initialUrl)

    await watchComponent.dispose()
  })

  test('keeps audio-only playback at video size with the thumbnail visible', async ({ page, innertube }) => {
    test.skip(innertube.replay, 'needs the adaptive formats of the real API')
    await openVideo(page)
    await waitForPlaybackOrSkip(test, page)

    const watchComponent = await page.evaluateHandle(findWatchComponent)
    await page.evaluate((watchComponent) => {
      if (!watchComponent) throw new Error('Unable to access the watch view')
      watchComponent.proxy.handleFormatChange('audio')
    }, watchComponent)
    await watchComponent.dispose()

    const player = page.locator('.ftVideoPlayer')
    await expect(player).toHaveClass(/sixteenByNine/)
    await expect(player.locator('video')).toHaveAttribute('poster', /\S+/)
  })

  test('comments load on request', async ({ app, page }) => {
    await disableAutomaticCommentLoading(page)
    await openVideo(page)

    await loadComments(page)
    expect(await page.locator('.comment').count()).toBeGreaterThan(0)

    const commentHeader = page.locator('.commentHeader')
    const commentTitle = commentHeader.locator('.commentsTitle')
    const commentActions = commentHeader.locator('.commentHeaderActions')
    const commentSort = commentActions.locator('.select')
    const reloadComments = commentActions.locator('.reloadComments')

    await page.evaluate(() => {
      const store = window.$store
      store.commit('setTabBarPosition', 'left')
      store.commit('setVerticalTabBarWidth', 180)
    })
    await expect(page.locator('.app')).toHaveClass(/verticalTabs/)
    await setWindowSize(app, page, { width: 660 })
    await expect.poll(async () => {
      const [
        tabBarBox,
        topNavBox,
        routeBox,
        sideNavBox,
        headerBox,
        titleBox,
        actionsBox,
        sortBox,
        reloadBox
      ] = await Promise.all([
        page.locator('.tabBar.vertical').boundingBox(),
        page.locator('.topNav').boundingBox(),
        page.locator('.app > .routerView').boundingBox(),
        page.locator('.sideNav').boundingBox(),
        commentHeader.boundingBox(),
        commentTitle.boundingBox(),
        commentActions.boundingBox(),
        commentSort.boundingBox(),
        reloadComments.boundingBox()
      ])
      const viewportWidth = await page.evaluate(() => window.innerWidth)
      return (
        topNavBox.x >= tabBarBox.x + tabBarBox.width - 1 &&
        topNavBox.x + topNavBox.width <= viewportWidth + 1 &&
        routeBox.x + routeBox.width <= viewportWidth + 1 &&
        sideNavBox.x >= tabBarBox.x + tabBarBox.width - 1 &&
        sideNavBox.x + sideNavBox.width <= viewportWidth + 1 &&
        actionsBox.y >= titleBox.y + titleBox.height &&
        Math.abs(actionsBox.width - headerBox.width) <= 1 &&
        sortBox.x >= headerBox.x &&
        reloadBox.x + reloadBox.width <= headerBox.x + headerBox.width
      )
    }).toBe(true)
    await reloadComments.click({ trial: true })

    await page.evaluate(() => {
      const store = window.$store
      store.commit('setTabBarPosition', 'top')
    })
    await expect(page.locator('.app')).not.toHaveClass(/verticalTabs/)
    await expect.poll(async () => {
      const [topNavBox, routeBox, titleBox, actionsBox] = await Promise.all([
        page.locator('.topNav').boundingBox(),
        page.locator('.app > .routerView').boundingBox(),
        commentTitle.boundingBox(),
        commentActions.boundingBox()
      ])
      const viewportWidth = await page.evaluate(() => window.innerWidth)
      return (
        topNavBox.x <= 1 &&
        topNavBox.x + topNavBox.width <= viewportWidth + 1 &&
        routeBox.x + routeBox.width <= viewportWidth + 1 &&
        actionsBox.y < titleBox.y + titleBox.height
      )
    }).toBe(true)
    await setWindowSize(app, page, { width: 1600 })

    await page.evaluate(() => {
      const store = window.$store
      store.commit('setAutoLoadComments', true)
    })
    await expect(page.getByRole('status', { name: 'Load More Comments' })).toHaveCount(0)

    // Exercise reply loading and its continuation path, not only the initial
    // top-level comment batch (8bcf0b58d).
    const replyToggle = page.locator('.commentReplyRootToggle .commentReplyContinuationButton').first()
    await expect(replyToggle).toBeVisible()
    await replyToggle.click()
    const replies = page.locator('.commentReplyBranch')
    await expect(replies.first()).toBeVisible({ timeout: 30_000 })

    const showMoreReplies = page.locator(
      '.commentReplies > .commentReplyContinuation > .commentReplyContinuationButton:not([aria-expanded])'
    ).first()
    await expect(showMoreReplies).toBeVisible()
    const [continuationResponse] = await Promise.all([
      page.waitForResponse((response) => (
        response.request().method() === 'POST' &&
        response.url().includes('/youtubei/v1/next')
      )),
      showMoreReplies.click()
    ])
    expect(continuationResponse.ok()).toBe(true)
    await expect(replies.first()).toBeVisible()
  })

  test('reports comments as turned off instead of empty', async ({ page, innertube }) => {
    test.skip(innertube.replay, 'watch page hydration needs the real API')
    await openVideo(page, COMMENTS_DISABLED_VIDEO)

    const commentSection = page.locator('.commentsArea')
    await expect(commentSection.locator('.noCommentMsg')).toHaveText(
      'Comments are turned off',
      { timeout: 30_000 }
    )
    // Nothing to load, sort or reload, so those affordances stay hidden.
    await expect(commentSection.locator('.getCommentsTitle')).toHaveCount(0)
    await expect(commentSection.locator('.noCommentActions')).toHaveCount(0)
    await expect(commentSection.locator('.comment')).toHaveCount(0)

    // Losing the actions must not collapse the card into a cramped strip.
    const [messageBox, cardBox] = await Promise.all([
      commentSection.locator('.noCommentMsg').boundingBox(),
      commentSection.locator('.card').boundingBox()
    ])
    expect(cardBox.height).toBeGreaterThanOrEqual(messageBox.height + 40)
  })
})

// YouTube's bot check sends the live Shorts page through the WEB streams and
// BotGuard, which can take over 30 seconds on CI, as in openVideoOrSkip.
/** Returns the Shorts player once it shows, or skips the test when YouTube doesn't serve the Short. */
async function shortsPlayerOrSkip(page) {
  const player = page.locator('.ftVideoPlayer.shortsPlayer')
  const errorMessage = page.locator('.errorMessage')
  await expect(player.or(errorMessage)).toBeVisible({ timeout: 60_000 })
  if (await errorMessage.isVisible()) {
    test.skip(true, `Shorts watch page unavailable from the live API: ${await errorMessage.textContent()}`)
  }
  return player
}

async function openShort(page) {
  await submitSearch(page, 'https://www.youtube.com/shorts/w1WKmSqwM8I')
  await expect(page).toHaveURL(/#\/watch\/w1WKmSqwM8I\?short=true/)
  return shortsPlayerOrSkip(page)
}

test.describe('custom Shorts player', () => {
  const SHORTS_CHANNEL = 'UCshortsfeed000000000000'
  const FIRST_SHORT_THUMBNAIL = 'https://i.ytimg.com/vi/w1WKmSqwM8I/frame0.jpg?selected=1'
  const SECOND_SHORT_THUMBNAIL = 'https://i.ytimg.com/vi/xSuIqigPUfg/frame0.jpg?selected=1'

  test.use({
    seed: {
      settings: {
        useCustomShortsPlayer: true,
        useSponsorBlock: true,
        fetchSubscriptionsAutomatically: false,
        playNextVideo: true,
        defaultInterval: 0
      },
      profiles: [mainProfile([{ id: SHORTS_CHANNEL, name: 'Shorts Channel', thumbnail: '' }])],
      subscriptionCache: [{
        _id: SHORTS_CHANNEL,
        shorts: [
          {
            type: 'video',
            videoId: 'w1WKmSqwM8I',
            title: 'First seeded Short',
            author: 'Shorts Channel',
            authorId: SHORTS_CHANNEL,
            published: 2,
            isShort: true,
            lengthSeconds: '',
            thumbnailUrl: FIRST_SHORT_THUMBNAIL
          },
          {
            type: 'video',
            videoId: 'xSuIqigPUfg',
            title: 'Second seeded Short',
            author: 'Shorts Channel',
            authorId: SHORTS_CHANNEL,
            published: 1,
            isShort: true,
            lengthSeconds: '',
            thumbnailUrl: SECOND_SHORT_THUMBNAIL
          }
        ],
        shortsTimestamp: new Date().toISOString()
      }]
    }
  })

  test('keeps a previous Short buffered when navigating back', async ({ page }) => {
    await page.route(/\/youtubei\/v1\/reel\/reel_item_watch/, route => route.fulfill({ json: {} }))
    await page.evaluate(() => {
      window.$store.commit('setUseSponsorBlock', false)
    })
    const firstPlayer = await openShort(page)

    const firstVideo = await waitForPlaybackOrSkip(test, page)
    await firstVideo.evaluate(async element => {
      element.pause()
      element.currentTime = Math.min(3, element.duration / 2)
      if (element.seeking) {
        await new Promise(resolve => element.addEventListener('seeked', resolve, { once: true }))
      }
      window.__retainedShortVideo = element
    })
    const previousTime = await firstVideo.evaluate(element => element.currentTime)

    await page.locator('.shortsNavigationButton').last().click()
    await expect(page).toHaveURL(/#\/watch\/xSuIqigPUfg/)
    await shortsPlayerOrSkip(page)

    const watchComponent = await page.evaluateHandle(findWatchComponent)
    await expect.poll(() => watchComponent.evaluate(component =>
      Date.now() >= component.proxy.shortsNavigation.lockedUntil
    )).toBe(true)
    await page.locator('.shortsNavigationButton').first().click()
    await expect(page).toHaveURL(/#\/watch\/w1WKmSqwM8I/)
    await expect(firstPlayer).toBeVisible({ timeout: 30_000 })
    const retained = await firstPlayer.locator('video').evaluate(element => ({
      sameElement: element === window.__retainedShortVideo,
      currentTime: element.currentTime,
      bufferedRanges: element.buffered.length,
      paused: element.paused,
    }))
    expect(retained.sameElement).toBe(true)
    expect(retained.currentTime).toBeCloseTo(previousTime, 0)
    expect(retained.bufferedRanges).toBeGreaterThan(0)
    expect(retained.paused).toBe(true)
    const restoredState = await watchComponent.evaluate(component => ({
      loaded: component.proxy.videoPlayerLoaded,
      currentTime: component.proxy.currentTime,
    }))
    expect(restoredState.loaded).toBe(true)
    expect(restoredState.currentTime).toBeCloseTo(previousTime, 0)
  })

  test('preserves the tall aspect ratio of an explicit Shorts link', async ({ page, innertube }) => {
    test.skip(innertube.replay, 'Shorts detection needs the real API')

    await page.evaluate(() => {
      window.__shortsSeekBarFlashedWhileLoading = false
      const observer = new MutationObserver(() => {
        if (document.querySelector('.ftVideoPlayer.shortsPlayer.shortsPaused')) {
          window.__shortsSeekBarFlashedWhileLoading = true
        }
      })
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: ['class'],
        childList: true,
        subtree: true
      })
    })

    const player = await openShort(page)

    await expect(page.locator('.videoLayout')).toHaveClass(/shortsPlayerActive/)
    await expect(page.locator('.shortsExternalMetadata .shortsExternalTitle')).toBeVisible()
    await expect(page.locator('.shortsTopControls')).toBeVisible()
    await expect(page.locator('.shortsActionRail')).toBeVisible()
    await expect(page.locator('.shortsNavigation')).toBeVisible()
    await expect(page.locator('.infoArea')).toBeHidden()
    const video = player.locator('video')
    await expect(video).toHaveAttribute('loop', '')
    await expect(player.locator('.countdownPoster img:not(.retryImagePlaceholder)')).toHaveAttribute('src', FIRST_SHORT_THUMBNAIL)
    await expect(video).toHaveCSS('object-fit', 'cover')
    expect(await player.evaluate(element => {
      return element.ui.getConfiguration().doubleClickForFullscreen
    })).toBe(false)
    expect(await page.evaluate(() => window.__shortsSeekBarFlashedWhileLoading)).toBe(false)

    await playWhenLoaded(video)
    await expect(player).not.toHaveClass(/shortsPaused/)
    const playerBounds = await player.boundingBox()
    await page.mouse.move(
      playerBounds.x + playerBounds.width / 2,
      playerBounds.y + playerBounds.height / 2
    )
    await player.locator('.shortsTopControl').first().click()
    // Production regression: this class depends on hasLoaded being available
    // to the template after pausing, where Vue runtime warnings are stripped.
    await expect(player).toHaveClass(/shortsPaused/)
    const volumeControl = player.locator('.shortsVolumeControl')
    await volumeControl.hover()
    await expect(volumeControl.locator('.shortsVolumeSlider')).toBeVisible()

    const moreOptions = player.getByRole('button', { name: 'More Options' })
    const overflowMenu = player.locator('.shaka-overflow-menu')
    await moreOptions.click()
    await expect(overflowMenu).toBeVisible()
    const [playerBox, menuBox] = await Promise.all([
      player.boundingBox(),
      overflowMenu.boundingBox(),
    ])
    expect(menuBox.y).toBeLessThan(playerBox.y + playerBox.height / 2)
    expect(menuBox.x).toBeGreaterThanOrEqual(playerBox.x)
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(playerBox.x + playerBox.width)

    const fullWindowMenuButton = overflowMenu.getByRole('menuitemcheckbox', {
      name: /Full window/i
    })
    await fullWindowMenuButton.click()
    await expect(player).toHaveClass(/fullWindow/)

    await moreOptions.click()
    const exitFullWindowMenuButton = overflowMenu.getByRole('menuitemcheckbox', {
      name: /Exit full window/i
    })
    await expect(exitFullWindowMenuButton).toBeVisible()
    await exitFullWindowMenuButton.click()
    await expect(player).not.toHaveClass(/fullWindow/)

    await moreOptions.dblclick()
    expect(await page.evaluate(() => document.fullscreenElement === null)).toBe(true)

    await moreOptions.click()
    const videoInfoMenuButton = overflowMenu.getByRole('menuitem', {
      name: 'Video information'
    })
    await expect(videoInfoMenuButton).toBeVisible()
    await videoInfoMenuButton.evaluate(element => element.click())
    await expect(page.locator('.shortsAuxPanel')).toHaveClass(/shortsAuxPanelOpen/)
    await page.getByRole('button', { name: 'Close video information' }).evaluate(element => element.click())
    await expect(page.locator('.shortsAuxPanel')).not.toHaveClass(/shortsAuxPanelOpen/)

    await expect(page).toHaveURL(/#\/watch\/w1WKmSqwM8I\?short=true/)
    for (const label of ['Share Video', 'Add to Playlist']) {
      const action = page.locator('.shortsComponentAction').filter({ hasText: label })
      const actionButton = action.getByRole('button', { name: label })
      await actionButton.evaluate(element => element.click())
      await expect(actionButton).toHaveAttribute('aria-expanded', 'true')
      await actionButton.evaluate(element => element.click())
    }

    await expect(page).toHaveURL(/#\/watch\/w1WKmSqwM8I\?short=true/)
    const commentsButton = page.locator('.shortsCommentsAction').getByRole('button')
    await commentsButton.evaluate(element => element.click())
    await expect(commentsButton).toHaveAttribute('aria-pressed', 'true')
    await expect(commentsButton).toHaveAccessibleName('Hide Comments')
    await expect(page.locator('.shortsCommentsPanel')).toHaveClass(/shortsCommentsPanelOpen/)
    await commentsButton.evaluate(element => element.click())
    await expect(commentsButton).toHaveAttribute('aria-pressed', 'false')

    await expect(page).toHaveURL(/#\/watch\/w1WKmSqwM8I\?short=true/)
    const quickBookmark = page.locator('.shortsQuickBookmark')
    if (await quickBookmark.count()) {
      await quickBookmark.locator('.iconButton').evaluate(element => element.click())
      await expect(quickBookmark).toHaveClass(/shortsQuickBookmarked/)
    }

    const bounds = await player.boundingBox()
    expect(bounds.height).toBeGreaterThan(bounds.width)
  })

  test('only exposes applicable controls and stays in the Shorts player', async ({ page, innertube }) => {
    test.skip(innertube.replay, 'Shorts detection needs the real API')

    const player = await openShort(page)

    const playingVideo = await waitForPlaybackOrSkip(test, page)
    await playingVideo.evaluate(element => element.pause())
    const captionTrackCount = await player.evaluate(element => {
      return element.ui.getControls().getPlayer().getTextTracks().length
    })
    await expect(player.locator('.shortsCaptionsControl')).toHaveCount(captionTrackCount > 0 ? 1 : 0)

    const overflowMenu = player.locator('.shaka-overflow-menu')
    const menuButton = player.getByRole('button', { name: 'More Options' })
    const menuBounds = await menuButton.boundingBox()
    await page.mouse.move(menuBounds.x + menuBounds.width / 2, menuBounds.y + menuBounds.height / 2)
    await menuButton.evaluate(button => button.click())
    await expect(overflowMenu).toBeVisible()
    await expect(overflowMenu.locator('.autoplay-toggle')).toHaveCount(0)

    const video = player.locator('video')
    await expect.poll(() => video.evaluate(element => element.duration))
      .toBeGreaterThan(0)
    const duration = await video.evaluate(element => element.duration)
    await video.evaluate(element => element.pause())
    await video.evaluate(seekAsViewer, duration - 0.25)

    // Scrubbing to the end must not count as completing the Short.
    await expect.poll(() => page.evaluate((expectedDuration) => {
      const store = window.$store
      const entry = store.getters.getHistoryCacheById.w1WKmSqwM8I
      return {
        nearEnd: document.querySelector('.ftVideoPlayer.shortsPlayer video').currentTime >= expectedDuration - 0.5,
        full: entry?.watchProgress === entry?.lengthSeconds
      }
    }, duration)).toEqual({ nearEnd: true, full: false })

    await video.evaluate(async (element, playbackStart) => {
      element.currentTime = playbackStart
      if (element.seeking) {
        await new Promise(resolve => element.addEventListener('seeked', resolve, { once: true }))
      }
      await element.play()
    }, duration - 2)

    await expect.poll(() => page.evaluate(() => {
      const store = window.$store
      const entry = store.getters.getHistoryCacheById.w1WKmSqwM8I
      return {
        watched: entry?.isWatched,
        fullProgress: entry?.watchProgress === entry?.lengthSeconds
      }
    })).toEqual({ watched: true, fullProgress: true })

    // Ticks from the next automatic loop must not replace completed progress
    // with a resume point near the beginning.
    await video.evaluate(element => {
      element.currentTime = 0.2
      element.dispatchEvent(new Event('timeupdate'))
      element.dispatchEvent(new Event('pause'))
    })
    await expect.poll(() => page.evaluate(() => {
      const store = window.$store
      const entry = store.getters.getHistoryCacheById.w1WKmSqwM8I
      return entry.watchProgress === entry.lengthSeconds
    })).toBe(true)

    await video.evaluate(element => {
      element.loop = false
      element.dispatchEvent(new Event('ended'))
    })
    await page.waitForTimeout(500)

    await expect(page).toHaveURL(/#\/watch\/[^?]+\?[^#]*\bshort=true\b/)
    await expect(page.locator('.autoplayCountdownOverlay')).toHaveCount(0)
  })
})
