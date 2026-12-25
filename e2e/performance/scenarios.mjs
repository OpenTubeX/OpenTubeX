import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'

import { abortUnmockedRequest, expect, goTo, sel } from '../helpers/app.mjs'
import { routeWatchPageHtml } from '../helpers/media.mjs'
import { mockPlayableWatchPage } from '../helpers/watch.mjs'
import { runLargeSubscriptionsBenchmark } from './subscriptions.mjs'

const actionTimeoutMs = 30_000
const navigationCycles = 10
const scrollFrames = 60
const playbackCycles = 5
// Deliberate clicks typically follow a pointer rest of a few hundred milliseconds.
const hoverRestMs = 300

export async function mockPerformanceServices(page) {
  await page.route(/^https?:\/\//, route => {
    // Aborting unrelated channel/trending requests marks the shared YouTube
    // origin unavailable and makes later mocked playback wait in retry backoff.
    if (new URL(route.request().url()).hostname === 'www.youtube.com') {
      return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
    }
    return abortUnmockedRequest(route)
  })
  // After one failed watch page, the app loads videos through the YouTube home
  // page for a while, which the mocked playback does not serve.
  await routeWatchPageHtml(page)
}

function measureRendererAction(page, scenario) {
  const timeoutMessage = scenario === 'navigation'
    ? 'Subscribed Channels did not render within the performance timeout'
    : 'Subscribed Channels search did not finish within the performance timeout'

  return page.evaluate(({ scenario, timeoutMessage, actionTimeoutMs }) => {
    return new Promise((resolve, reject) => {
      const startedAt = performance.now()
      let previousFrame = startedAt
      let longestFrame = 0
      let settled = false
      const timeout = setTimeout(() => {
        settled = true
        reject(new Error(timeoutMessage))
      }, actionTimeoutMs)

      const isComplete = () => {
        const count = document.querySelector('.countBadge')?.title ?? ''
        if (scenario === 'navigation') {
          return location.hash.startsWith('#/subscribedchannels') &&
            count.includes('933') &&
            document.querySelector('.channel') !== null
        }

        const channels = [...document.querySelectorAll('.channel')]
        return count.includes('1 channel(s) found.') &&
          channels.length === 1 &&
          (channels[0].textContent ?? '').includes('Channel 932')
      }

      function sampleFrame() {
        if (settled) return

        // A frame's timestamp can predate the action that started within it.
        const timestamp = performance.now()
        longestFrame = Math.max(longestFrame, timestamp - previousFrame)
        previousFrame = timestamp

        if (isComplete()) {
          settled = true
          requestAnimationFrame(() => {
            const finishedAt = performance.now()
            clearTimeout(timeout)
            resolve({
              elapsed: finishedAt - startedAt,
              longestFrame: Math.max(longestFrame, finishedAt - previousFrame)
            })
          })
          return
        }

        requestAnimationFrame(sampleFrame)
      }

      if (scenario === 'navigation') {
        const links = [...document.querySelectorAll('.sideNav a[href="#/subscribedchannels"]')]
        const target = links.find(link => link.getClientRects().length > 0)
        if (!target) throw new Error('Subscribed Channels navigation link is not visible')
        target.click()
      } else {
        const input = document.querySelector('.tabContent[aria-hidden="false"] input.ft-input')
        if (!input) throw new Error('Subscribed Channels search input is missing')
        input.value = 'Channel 932'
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      requestAnimationFrame(sampleFrame)
    })
  }, { scenario, timeoutMessage, actionTimeoutMs })
}

async function expandSideNavigation(page) {
  const expandNavigation = page.getByRole('button', { name: 'Expand side navigation', exact: true })
  if (await expandNavigation.isVisible()) await expandNavigation.click()
}

async function measureSubscribedChannelsNavigation(page) {
  // The collapsed side navigation omits Channels.
  await expandSideNavigation(page)
  await goTo(page, 'trending')

  const result = await measureRendererAction(page, 'navigation')

  await expect(page.getByText('933 channel(s) found.')).toBeVisible()
  return result
}

async function measureChannelSearch(page) {
  // The library header shows its search field once its button opens it.
  await page.locator('.tabContent[aria-hidden="false"]').getByRole('button', { name: 'Search Channels' }).click()
  await expect(page.locator('.tabContent[aria-hidden="false"] input.ft-input')).toBeVisible()
  const result = await measureRendererAction(page, 'search')

  await expect(page.locator('.channel', { hasText: 'Channel 932' })).toBeVisible()
  return result
}

export async function measureLargeFeedScroll(page) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('Performance.enable')
    const before = await session.send('Performance.getMetrics')
    const result = await page.evaluate(({ scrollFrames, actionTimeoutMs }) => new Promise((resolve, reject) => {
      const startedAt = performance.now()
      let previousFrame = startedAt
      let longestFrame = 0
      let frame = 0
      let animationFrame
      const timeout = setTimeout(() => {
        cancelAnimationFrame(animationFrame)
        reject(new Error('Large feed scrolling did not finish within the performance timeout'))
      }, actionTimeoutMs)

      function sample() {
        const timestamp = performance.now()
        longestFrame = Math.max(longestFrame, timestamp - previousFrame)
        previousFrame = timestamp
        frame++

        const maximum = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
        if (maximum === 0) {
          clearTimeout(timeout)
          reject(new Error('The large feed has no scroll range'))
          return
        }
        window.scrollTo({ top: maximum * frame / scrollFrames, behavior: 'instant' })

        if (frame === scrollFrames) {
          animationFrame = requestAnimationFrame(() => {
            const finishedAt = performance.now()
            clearTimeout(timeout)
            if (window.scrollY <= 0) {
              reject(new Error('The large feed did not scroll'))
              return
            }
            resolve({
              elapsed: finishedAt - startedAt,
              longestFrame: Math.max(longestFrame, finishedAt - previousFrame)
            })
          })
          return
        }
        animationFrame = requestAnimationFrame(sample)
      }

      animationFrame = requestAnimationFrame(sample)
    }), { scrollFrames, actionTimeoutMs })
    const after = await session.send('Performance.getMetrics')
    const taskDuration = metrics => metrics.metrics.find(metric => metric.name === 'TaskDuration')?.value
    const taskMs = (taskDuration(after) - taskDuration(before)) * 1000
    if (!Number.isFinite(taskMs) || taskMs < 0) {
      throw new Error('Renderer TaskDuration is unavailable')
    }
    return { ...result, taskMs }
  } finally {
    await session.detach()
  }
}

// The first Watch navigation of a window includes loading its code, unless
// resting the pointer on the link already loaded it.
async function measureHoveredWatchNavigation(page) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  const link = page.locator('.tabContent[aria-hidden="false"] .ft-list-video a.title').first()
  await link.hover()
  await page.waitForTimeout(hoverRestMs)

  const elapsed = await page.evaluate(({ actionTimeoutMs }) => new Promise((resolve, reject) => {
    const link = document.querySelector('.tabContent[aria-hidden="false"] .ft-list-video a.title')
    const startedAt = performance.now()
    const timeout = setTimeout(() => reject(new Error('Watch did not mount within the performance timeout')), actionTimeoutMs)
    const sampleFrame = () => {
      if (document.querySelector('.tabContent[aria-hidden="false"] .videoLayout')) {
        clearTimeout(timeout)
        resolve(performance.now() - startedAt)
        return
      }
      requestAnimationFrame(sampleFrame)
    }
    link.click()
    requestAnimationFrame(sampleFrame)
  }), { actionTimeoutMs })

  await expect(page).toHaveURL(/#\/watch\//)
  // The side navigation is out of view on the watch page.
  await page.locator(sel.backButton).click()
  await expect(page).toHaveURL(/#\/subscriptions/)
  return elapsed
}

function measureSideNavigation(page, route, scenario) {
  return page.evaluate(({ route, scenario, actionTimeoutMs }) => new Promise((resolve, reject) => {
    const startedAt = performance.now()
    let previousFrame = startedAt
    let longestFrame = 0
    const timeout = setTimeout(() => reject(new Error(`${route} did not render within the performance timeout`)), actionTimeoutMs)
    const isComplete = () => scenario === 'home'
      ? document.querySelector('.tabContent[aria-hidden="false"] .homePage[aria-busy="false"] [data-home-section="newSinceLastVisit"] .mediaGrid li') !== null
      : document.querySelector('.tabContent[aria-hidden="false"] #subscriptionsPanel.newFeed .ft-list-video') !== null

    function sampleFrame() {
      const timestamp = performance.now()
      longestFrame = Math.max(longestFrame, timestamp - previousFrame)
      previousFrame = timestamp
      if (!isComplete()) {
        requestAnimationFrame(sampleFrame)
        return
      }
      requestAnimationFrame(() => {
        const finishedAt = performance.now()
        clearTimeout(timeout)
        resolve({ elapsed: finishedAt - startedAt, longestFrame: Math.max(longestFrame, finishedAt - previousFrame) })
      })
    }

    const link = [...document.querySelectorAll(`.sideNav a[href="#/${route}"]`)]
      .find(element => element.getClientRects().length > 0)
    if (!link) throw new Error(`${route} navigation link is not visible`)
    link.click()
    requestAnimationFrame(sampleFrame)
  }), { route, scenario, actionTimeoutMs })
}

// Pages remount on every navigation, as when switching the Android bottom
// navigation. The first visits load their code, so measure returning visits.
async function measureNewFeedPageSwitches(page) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.evaluate(() => localStorage.setItem('Subscriptions/currentTab', 'new'))
  await measureSideNavigation(page, 'home', 'home')
  await measureSideNavigation(page, 'subscriptions', 'subscriptions')
  const home = await measureSideNavigation(page, 'home', 'home')
  const subscriptions = await measureSideNavigation(page, 'subscriptions', 'subscriptions')
  return {
    homeReturnElapsedMs: home.elapsed,
    homeReturnLongestFrameMs: home.longestFrame,
    subscriptionsReturnElapsedMs: subscriptions.elapsed,
    subscriptionsReturnLongestFrameMs: subscriptions.longestFrame
  }
}

async function collectRendererHeapAfterGcKiB(page) {
  const session = await page.context().newCDPSession(page)
  try {
    // Collect Blink's disposed DOM wrappers as well as ordinary V8 objects.
    for (let index = 0; index < 3; index++) {
      await session.send('HeapProfiler.collectGarbage')
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }

    const { usedSize } = await session.send('Runtime.getHeapUsage')
    if (!Number.isFinite(usedSize)) {
      throw new Error('Precise renderer heap information is unavailable')
    }
    return usedSize / 1024
  } finally {
    await session.detach()
  }
}

async function measureNavigationHeapGrowth(page) {
  await goTo(page, 'trending')
  const before = await collectRendererHeapAfterGcKiB(page)

  for (let index = 0; index < navigationCycles; index++) {
    await goTo(page, 'subscribedchannels')
    await expect(page.getByText('933 channel(s) found.')).toBeVisible()
    await goTo(page, 'trending')
  }

  const after = await collectRendererHeapAfterGcKiB(page)
  return Math.max(0, after - before) / 1024
}

async function measurePlaybackStart(electronApp, page) {
  await mockPlayableWatchPage({ electronApp, page }, page)
  // Keep the watch API/media fixtures, with the performance fallback for other
  // requests throughout the later playback and disposal measurements.
  await page.unroute(/^https?:\/\//, abortUnmockedRequest)
  await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')

  await page.evaluate(() => {
    const startedAt = performance.now()
    let previousFrame = startedAt
    let longestFrame = 0
    let animationFrame

    const sampleFrame = timestamp => {
      longestFrame = Math.max(longestFrame, timestamp - previousFrame)
      previousFrame = timestamp
      animationFrame = requestAnimationFrame(sampleFrame)
    }
    animationFrame = requestAnimationFrame(sampleFrame)

    const recordPlaybackStart = event => {
      if (!(event.target instanceof HTMLVideoElement) || window.__performancePlaybackStart) {
        return
      }
      cancelAnimationFrame(animationFrame)
      window.__performancePlaybackStart = {
        elapsed: performance.now() - startedAt,
        longestFrame: Math.max(longestFrame, performance.now() - previousFrame)
      }
      document.removeEventListener('playing', recordPlaybackStart, true)
    }
    document.addEventListener('playing', recordPlaybackStart, true)
  })

  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
  await expect.poll(
    () => page.evaluate(() => window.__performancePlaybackStart ?? null),
    { timeout: actionTimeoutMs, message: 'waiting for local playback to start' }
  ).not.toBeNull()

  return page.evaluate(() => window.__performancePlaybackStart)
}

export async function measurePlaybackHeapGrowth(page) {
  await expandSideNavigation(page)
  await goTo(page, 'trending')
  await expect(page.locator('.ftVideoPlayer')).toHaveCount(0)
  await page.evaluate(() => {
    if (window.__heapSampledPlayers) return
    const seen = new WeakSet()
    window.__heapSampledPlayers = []
    document.addEventListener('playing', event => {
      if (!(event.target instanceof HTMLVideoElement) || seen.has(event.target)) return
      seen.add(event.target)
      window.__heapSampledPlayers.push(new WeakRef(event.target))
    }, true)
  })

  // Avatar requests can retain closed players until their five-second deadline,
  // which a loaded runner can stretch. Sample once the closed players are collected,
  // bounded so that a deliberately retained player is still measured.
  async function collectAfterClosedPlayers() {
    const session = await page.context().newCDPSession(page)
    try {
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        await session.send('HeapProfiler.collectGarbage')
        const retained = await page.evaluate(() => window.__heapSampledPlayers.filter(reference => reference.deref()).length)
        if (retained === 0) break
        await page.waitForTimeout(250)
      }
    } finally {
      await session.detach()
    }
    return collectRendererHeapAfterGcKiB(page)
  }

  async function cycle() {
    const tab = await page.evaluate(() => window.ftElectron.tabs.create({
      route: '/watch/jNQXAC9IVRw', makeActive: true
    }))
    const panel = page.locator(`.tabContent[data-tab-id="${tab.id}"]`)
    await expect.poll(() => panel.locator('video').evaluateAll(videos => videos.some(video =>
      !video.paused && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    )), { timeout: actionTimeoutMs }).toBe(true)
    await page.evaluate(id => window.ftElectron.tabs.close(id), tab.id)
    await expect(panel).toHaveCount(0)
    await expect(page.locator('.ftVideoPlayer')).toHaveCount(0)
  }

  // Exclude one-time player initialization, lazy modules and media caches.
  await cycle()
  const before = await collectAfterClosedPlayers()
  for (let index = 0; index < playbackCycles; index++) await cycle()
  const after = await collectAfterClosedPlayers()
  return Math.max(0, after - before) / 1024
}

export async function packedCodeSizeKiB(appRoot) {
  const distRoot = path.join(appRoot, 'dist-e2e')
  const entries = await readdir(distRoot, { withFileTypes: true, recursive: true })
  const bundleFiles = entries.filter(entry => entry.isFile() && (
    entry.name.endsWith('.css') ||
    entry.name.endsWith('.js')
  ))
  const sizes = await Promise.all(bundleFiles.map(async entry => (
    await stat(path.join(entry.parentPath, entry.name))
  ).size))
  return sizes.reduce((total, size) => total + size, 0) / 1024
}

export async function runPerformanceScenarios({ electronApp, page }, startup, appRoot) {
  const subscribedChannelsNavigation = await measureSubscribedChannelsNavigation(page)
  const channelSearch = await measureChannelSearch(page)
  const subscriptionSwitches = await runLargeSubscriptionsBenchmark(page)
  const scroll = await measureLargeFeedScroll(page)
  const hoveredWatchNavigationElapsedMs = await measureHoveredWatchNavigation(page)
  const newFeedPageSwitches = await measureNewFeedPageSwitches(page)
  const navigationHeapGrowthMiB = await measureNavigationHeapGrowth(page)
  const playbackStart = await measurePlaybackStart(electronApp, page)
  const playbackHeapGrowthMiB = await measurePlaybackHeapGrowth(page)

  return {
    ...startup,
    subscribedChannelsNavigationElapsedMs: subscribedChannelsNavigation.elapsed,
    subscribedChannelsNavigationLongestFrameMs: subscribedChannelsNavigation.longestFrame,
    channelSearchElapsedMs: channelSearch.elapsed,
    channelSearchLongestFrameMs: channelSearch.longestFrame,
    ...subscriptionSwitches,
    largeFeedScrollLongestFrameMs: scroll.longestFrame,
    largeFeedScrollElapsedMs: scroll.elapsed,
    largeFeedScrollTaskMs: scroll.taskMs,
    hoveredWatchNavigationElapsedMs,
    ...newFeedPageSwitches,
    navigationHeapGrowthMiB,
    playbackStartElapsedMs: playbackStart.elapsed,
    playbackStartLongestFrameMs: playbackStart.longestFrame,
    playbackHeapGrowthMiB,
    packedCodeSizeKiB: await packedCodeSizeKiB(appRoot)
  }
}
