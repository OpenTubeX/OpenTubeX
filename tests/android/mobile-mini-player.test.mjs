import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { checkCustomizedMiniPlayer, swipeMiniPlayerBar } from '../../e2e/helpers/customized-mini-player.mjs'
import { checkMiniPlayerSeeking } from '../../e2e/helpers/mini-player-seeking.mjs'
import { failOnStall, rethrowWithAndroidState } from '../helpers/android-failure.mjs'
import { chromium, expect as baseExpect } from '@playwright/test'
import { findWatchComponent, mobileMiniPlayerRegions, mobileMiniPlayerReturnPoint } from '../../e2e/helpers/player.mjs'
import { mobileMiniPlayerBackdrop, resetMiniPlayerWork, sampleBrowsingPreviewTops, stopTrackingMiniPlayerWork, trackMiniPlayerWork } from '../../e2e/helpers/mini-player-performance.mjs'
import { watchHistoryEntry } from '../../e2e/helpers/watch.mjs'
import { appPage } from '../helpers/android-app-page.mjs'
import { androidAppId, forwardAndroidWebView } from '../helpers/android-webview.mjs'

// Run against a current debug APK on a locked emulator with
// _scripts/android/scriptTests.mjs, or forward its WebView socket and set
// ANDROID_CDP_URL=http://127.0.0.1:<forwarded-port> and ANDROID_SERIAL.
// ANDROID_CPU_THROTTLE=4 slows the WebView down like a busy CI emulator.

// A busy or software-rendered emulator can take longer than Playwright's 5 s
// default to rotate, load a video or settle an animation.
const expect = baseExpect.configure({ timeout: 30000 })
// A synchronous adb call that never returns would also stop every timer of
// this script, including the expectations' timeouts.
const ADB_TIMEOUT = 60000
for (const navigationOnly of [true, false]) {
  test(navigationOnly
    ? 'mobile mini-player preserves bottom navigation during swipes'
    : 'mobile mini-player restores from the whole bar, swipes down to close, and keeps controls separate', {
    skip: !process.env.ANDROID_CDP_URL || (!navigationOnly && !process.env.ANDROID_SERIAL),
  }, t => testMobileMiniPlayer(t, navigationOnly, { stallSeconds: navigationOnly ? 900 : 1800 }))
}

test('mobile mini-player reveals scrolled history without a jump during minimization', {
  skip: !process.env.ANDROID_CDP_URL,
}, t => testMobileMiniPlayer(t, false, { historyScrollOnly: true }))

test('mobile audio artwork stays visible during mini-player swipes and native picture-in-picture', {
  skip: !process.env.ANDROID_CDP_URL || !process.env.ANDROID_SERIAL,
}, t => testMobileMiniPlayer(t, false, { audioOnly: true }))

test('customized mobile mini player controls fit the bar, swipe to skip and restore playback', {
  skip: !process.env.ANDROID_CDP_URL,
}, t => testMobileMiniPlayer(t, false, { compactOnly: true }))

test('mobile mini-player progress line seeks with touch and expands while held', {
  skip: !process.env.ANDROID_CDP_URL,
}, t => testMobileMiniPlayer(t, false, { seekingOnly: true }))

test('audio fullscreen swipes give feedback and mini-player transitions suspend visualizer painting', {
  skip: !process.env.ANDROID_CDP_URL,
}, t => testMobileMiniPlayer(t, false, { audioOnly: true, feedbackOnly: true }))

// Runs in the WebView for both browser screenshots and native PiP captures.
async function sampleAudioArtwork({ png, cropToSurface }) {
  const bytes = Uint8Array.from(atob(png), character => character.charCodeAt(0))
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d')
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  const surface = document.querySelector('.ftVideoPlayer .musicAudioSurface')
  const rect = surface.getBoundingClientRect()
  const scale = devicePixelRatio * visualViewport.scale
  const pixels = cropToSurface
    ? context.getImageData(Math.round(rect.x * scale), Math.round(rect.y * scale),
      Math.max(1, Math.round(rect.width * scale)), Math.max(1, Math.round(rect.height * scale))).data
    : context.getImageData(0, 0, canvas.width, canvas.height).data
  let green = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] < 20 && pixels[i + 1] > 220 && pixels[i + 2] < 20) green++
  }
  return {
    green,
    rect: rect.toJSON(),
    scale,
    viewport: [innerWidth, innerHeight],
    artwork: surface.querySelector('.musicAudioArtwork').getBoundingClientRect().toJSON(),
    player: surface.parentElement.className
  }
}

/**
 * Describes why native picture-in-picture did not show the artwork: the last
 * screen sample, the page's PiP state, the app's and PiP windows and the
 * display state, with the screen capture in ANDROID_ARTIFACT_DIR.
 * @param {import('@playwright/test').Page} page
 * @param {{ png: Buffer, painted: object }} screen
 * @param {(...args: string[]) => string} adbShell
 */
async function describePictureInPicture(page, { png, painted }, adbShell) {
  const report = { painted }
  try {
    report.page = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement)
      const artwork = document.querySelector('.ftVideoPlayer .musicAudioArtwork')
      return {
        body: document.body.className,
        source: ['left', 'top', 'width', 'height'].map(name => root.getPropertyValue(`--android-pip-source-${name}`)),
        artworkLoaded: artwork?.complete && artwork.naturalWidth > 0,
        visibility: document.visibilityState,
        focused: document.hasFocus(),
      }
    })
  } catch (error) {
    report.pageError = String(error?.message ?? error)
  }
  try {
    // The app's and SystemUI's PiP windows: where they are and whether they drew.
    report.windows = adbShell('dumpsys', 'window', 'windows').split(/\n(?=\s*Window #)/)
      .filter(block => block.includes(androidAppId()) || /pip/i.test(block.split('\n')[0]))
      .map(block => block.split('\n').map(line => line.trim())
        .filter(line => /^Window #|^Frames:|isOnScreen=|isVisible=|mHasSurface=|mDrawState=|mShownAlpha=/.test(line)))
    report.power = adbShell('dumpsys', 'power').split('\n').map(line => line.trim())
      .filter(line => /^(mWakefulness=|Display Power: state=)/.test(line))
  } catch (error) {
    report.adbError = String(error?.message ?? error)
  }
  const directory = process.env.ANDROID_ARTIFACT_DIR
  if (directory) {
    await writeFile(`${directory}/picture-in-picture-failure.png`, png).catch(error => {
      report.screenshotError = String(error?.message ?? error)
    })
  }
  return `Picture-in-picture screen: ${JSON.stringify(report, null, 2)}`
}

for (const [audioOnly, landscape] of [[false, false], [true, true]]) {
  test(`mobile ${audioOnly ? 'music artwork' : '4:3 video'} fills the mini thumbnail and restores its inline layout in ${landscape ? 'landscape' : 'portrait'}`, {
    skip: !process.env.ANDROID_CDP_URL || (landscape && !process.env.ANDROID_SERIAL),
  }, t => testMobileMiniPlayer(t, false, { audioOnly, posterOnly: !audioOnly, geometryOnly: true, landscape }))
}

/**
 * Describes why the Watch page did not get ready for the test fixture: the
 * states the poll saw, the Watch pages and tabs, the native calls in flight
 * and the app's log, with a screenshot in ANDROID_ARTIFACT_DIR.
 * @param {import('@playwright/test').Page} page
 * @param {{ uid: number, generation: number } | null} previous
 * @param {object[]} readiness
 */
async function describeWatchLoad(page, previous, readiness) {
  const report = { previous, readiness }
  try {
    report.page = await page.evaluate(() => {
      const watches = []
      const visit = (vnode) => {
        if (vnode?.component?.type?.name === 'Watch') {
          const watch = vnode.component.proxy
          watches.push({ uid: vnode.component.uid, videoId: watch.videoId, isTabPresented: watch.isTabPresented, isLoading: watch.isLoading })
        }
        if (vnode?.component?.subTree) visit(vnode.component.subTree)
        if (Array.isArray(vnode?.children)) vnode.children.forEach(visit)
      }
      visit(document.querySelector('#app')?.__vue_app__?._container?._vnode)
      const store = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$store
      return {
        now: Math.round(performance.now()),
        hash: location.hash,
        visibility: document.visibilityState,
        watches,
        tabs: store?.state.tabs?.tabs?.map(tab => ({ id: tab.id, route: tab.route?.fullPath ?? tab.route })),
        activeTabId: store?.state.tabs?.activeTabId,
        presentedTabId: store?.state.tabs?.presentedTabId,
        pendingNative: [...(window.__miniPlayerPendingNative?.values() ?? [])],
        overlays: [...document.querySelectorAll('.tutorialOverlay, .prompt, [role="dialog"]')].map(element => element.className),
      }
    })
  } catch (error) {
    report.pageError = String(error?.message ?? error)
  }
  const directory = process.env.ANDROID_ARTIFACT_DIR
  if (directory) {
    await page.screenshot({ path: `${directory}/load-test-video-failure.png`, timeout: 10000 }).catch(error => {
      report.screenshotError = String(error?.message ?? error)
    })
    if (process.env.ANDROID_SERIAL) {
      try {
        const adb = (...args) => execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: ADB_TIMEOUT })
        const pid = adb('shell', 'pidof', androidAppId()).trim()
        await writeFile(`${directory}/load-test-video-failure-logcat.txt`, adb('logcat', '-d', '-v', 'threadtime', ...(pid ? [`--pid=${pid}`] : [])))
      } catch (error) {
        report.logcatError = String(error?.message ?? error)
      }
    }
  }
  return `Watch page load: ${JSON.stringify(report, null, 2)}`
}

/**
 * Fails the test after `stallSeconds` without progress, naming the calls it
 * waits for, so that a stalled test leaves time for the rest of this file.
 * The default is about five times a test's time on a CI emulator.
 */
function testMobileMiniPlayer(t, navigationOnly, { stallSeconds = 600, ...options } = {}) {
  return failOnStall('mobile-mini-player', stallSeconds, disconnectOnStall => runMobileMiniPlayer(t, disconnectOnStall, navigationOnly, options))
}

async function runMobileMiniPlayer(t, disconnectOnStall, navigationOnly, { historyScrollOnly = false, audioOnly = false, posterOnly = false, geometryOnly = false, landscape = false, compactOnly = false, seekingOnly = false, feedbackOnly = false } = {}) {
  // An earlier test may have ended with a restarted app or adb server.
  await forwardAndroidWebView()
  const browser = await chromium.connectOverCDP(process.env.ANDROID_CDP_URL, { noDefaults: true })
  disconnectOnStall(browser)
  const context = browser.contexts()[0]
  const page = appPage(browser)
  const session = await context.newCDPSession(page)
  const cpuThrottleRate = Number(process.env.ANDROID_CPU_THROTTLE)
  if (cpuThrottleRate > 1) await session.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottleRate })
  let settings
  let savedHistory
  let savedQueue
  let watch
  const adb = (...args) => execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, 'shell', ...args], { encoding: 'utf8', timeout: ADB_TIMEOUT }).trim()
  const rotates = Boolean(process.env.ANDROID_SERIAL)
  const rotation = rotates ? adb('settings', 'get', 'system', 'user_rotation') : null
  const automaticRotation = rotates ? adb('settings', 'get', 'system', 'accelerometer_rotation') : null
  const setLandscape = async sideways => {
    adb('settings', 'put', 'system', 'accelerometer_rotation', '0')
    adb('settings', 'put', 'system', 'user_rotation', sideways ? '1' : '0')
    await expect.poll(() => page.evaluate(() => innerWidth > innerHeight)).toBe(sideways)
  }
  const originalRoute = await page.evaluate(() => location.hash)
  let failure
  try {
    await page.locator('.profileTrigger').waitFor()
    // An earlier script's queue can outlive the app's restart. A queued video
    // adds a Next button and plays when the fixture ends, so take the queue out
    // without saving that.
    savedQueue = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const queue = store.getters.getWatchQueue
      store.commit('setWatchQueue', [])
      return queue
    })
    settings = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const values = {
        VideoPlaybackEngine: 'built-in',
        // A slow emulator can take long enough to load the fixture that the
        // Watch page falls back to yt-dlp, which replaces the fixture.
        PlaybackEngineFallback: false,
        AutoplayVideos: false,
        PlayNextVideo: false,
        UseSponsorBlock: false,
        UseReturnYouTubeDislikes: false,
        KeepPlayingOnNavigation: true,
        CapacitorLayoutMode: 'phone',
        UiScale: 100,
        ReducedMotion: 'off',
        AnimationSpeed: 100,
        EnableMobileFullscreenSwipe: false,
        FullscreenLandscapeRotation: 'never',
        EnterFullscreenOnDisplayRotate: false,
        PlayingInterfaceHideDelay: 5,
        MobileLeftSwipeAction: 'disabled',
        MobileRightSwipeAction: 'disabled',
        MusicVisualizer: true,
        AmbientMode: true,
        AlwaysShowNavigationBar: false,
        PhoneMiniPlayerControls: ['title', 'previous', 'rewind', 'playPause', 'forward', 'next'],
        IconPack: 'material',
      }
      const saved = Object.fromEntries(Object.keys(values).map(key => [key, structuredClone(store.getters['get' + key])]))
      for (const [key, value] of Object.entries(values)) store.commit('set' + key, value)
      store.dispatch('updateReducedMotion', 'off')
      window.__miniPlayerFetch = window.fetch
      window.fetch = (url, options) => String(url).startsWith('https://localhost/')
        ? window.__miniPlayerFetch(url, options)
        : Promise.reject(new Error('Offline mini-player test'))
      // The app requests through native plugins on Android, which the fetch
      // stub does not reach. Without this, the Watch page waits on the
      // network, and its native timeout matches the wait for it below.
      window.__miniPlayerNativePromise = window.Capacitor.nativePromise
      // Records the native calls in flight for the failure report of loadTestVideo.
      window.__miniPlayerPendingNative = new Map()
      let nativeCallId = 0
      window.Capacitor.nativePromise = function(plugin, method, options, ...rest) {
        if ((plugin === 'CapacitorHttp' || plugin === 'AndroidHttp') && method === 'request') return Promise.reject(new Error('Offline mini-player test'))
        const promise = window.__miniPlayerNativePromise.call(this, plugin, method, options, ...rest)
        const id = ++nativeCallId
        window.__miniPlayerPendingNative?.set(id, { plugin, method, startedAt: Math.round(performance.now()) })
        promise?.finally?.(() => window.__miniPlayerPendingNative?.delete(id)).catch(() => {})
        return promise
      }
      const style = document.createElement('style')
      style.id = 'mini-player-test-style'
      // Toasts, such as an available yt-dlp update, can cover the docked bar.
      style.textContent = '.tutorialOverlay, .toast-holder { display: none !important; }'
      document.head.append(style)
      location.hash = '#/watch/jNQXAC9IVRw'
      return saved
    })
    const media = (await readFile(new URL(posterOnly
      ? '../../e2e/fixtures/media/aspect-ratio-demo.webm'
      : '../../e2e/fixtures/media/demo.webm', import.meta.url))).toString('base64')
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    const loadTestVideo = async () => {
      const previous = watch
        ? await watch.evaluate(component => ({
            uid: component.uid, generation: component.proxy.videoLoadGeneration,
          }))
        : null
      await page.evaluate(() => { location.hash = '#/watch/jNQXAC9IVRw' })
      // The states the poll saw, for the failure report below.
      const readiness = []
      try {
        await expect.poll(async () => {
          const handle = await page.evaluateHandle(findWatchComponent)
          try {
            const state = await handle.evaluate((component, previous) => {
              const watch = component?.proxy
              return {
                ready: !!component && watch.onMountedRun && !watch.isLoading &&
                  watch.preparingVideoLoadGeneration === null && watch.isCurrentlyPresented() &&
                  (!previous || component.uid !== previous.uid || watch.videoLoadGeneration > previous.generation),
                hash: location.hash,
                ...(component && {
                  uid: component.uid,
                  onMountedRun: watch.onMountedRun,
                  isLoading: watch.isLoading,
                  videoId: watch.videoId,
                  videoLoadGeneration: watch.videoLoadGeneration,
                  preparingVideoLoadGeneration: watch.preparingVideoLoadGeneration,
                  isTabPresented: watch.isTabPresented,
                  errorMessage: watch.errorMessage,
                }),
              }
            }, previous)
            const { ready, ...details } = state
            const last = readiness.at(-1)
            if (JSON.stringify(last?.details) === JSON.stringify(details)) last.until = Date.now()
            else readiness.push({ at: Date.now(), details })
            return ready
          } catch (error) {
            readiness.push({ at: Date.now(), error: String(error?.message ?? error).split('\n')[0] })
            throw error
          } finally { await handle.dispose() }
        }).toBe(true)
      } catch (error) {
        throw new Error(`${error.message}\n${await describeWatchLoad(page, previous, readiness)}`, { cause: error })
      }
      await watch?.dispose()
      watch = await page.evaluateHandle(findWatchComponent)
      // The test blocks the Watch page's own requests, and under load the page
      // can report that failure after the fixture replaced its video. Replace
      // it again until the fixture plays.
      await expect(async () => {
        await watch.evaluate((component, { media, audioOnly, posterOnly }) => {
          const watch = component.proxy
          watch.videoLoadGeneration++
          Object.assign(watch, {
            // Replace the player like a real load does. A Watch page kept from an
            // earlier test would otherwise keep playing that test's fixture.
            playerLoadGeneration: watch.videoLoadGeneration,
            isLoading: false,
            ytDlpStreamsPending: false,
            errorMessage: null,
            isUpcoming: false,
            isLive: false,
            localFilePlayback: true,
            activeFormat: 'legacy',
            videoTitle: 'A long mini-player title with more room after removing the expand arrow',
            videoLengthSeconds: 60,
            musicMediaType: audioOnly ? 'audioTrack' : 'unknown',
            thumbnail: audioOnly
              ? "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='180'%3E%3Cpath fill='lime' d='M0 0h320v180H0z'/%3E%3C/svg%3E"
              : 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#326b8a"/></svg>'),
            legacyFormats: [{
              itag: 0,
              qualityLabel: 'Test',
              mimeType: 'video/webm',
              width: 320,
              height: posterOnly ? 240 : 180,
              bitrate: 0,
              localFile: true,
              url: `data:video/webm;base64,${media}`
            }],
          })
        }, { media, audioOnly, posterOnly })
        await expect(player).toBeVisible({ timeout: 10000 })
        await page.evaluate(() => window.scrollTo(0, 0))
        await expect(player).not.toHaveClass(/scrollMiniPlayer/, { timeout: 10000 })
        // Wait for the new fixture rather than one an earlier player had loaded.
        await expect.poll(() => video.evaluate(video => [video.readyState, video.videoWidth, video.videoHeight]), { timeout: 20000 })
          .toEqual([4, ...(posterOnly ? [320, 240] : [640, 360])])
      }).toPass({ timeout: 120000 })
      await watch.evaluate(component => { component.proxy.channelName = 'Mini-player test channel' })
      await video.evaluate(video => { video.loop = true; return video.play() })
    }
    await loadTestVideo()
    if (landscape) await setLandscape(true)
    const originalVideo = await video.elementHandle()
    const touch = (type, point) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: point ? [point] : [],
    })
    // The player ignores clicks for 350 ms after a gesture ends, so that the
    // gesture's own click cannot activate what it uncovers. Wait that out in
    // the page's time before clicking.
    const pageTime = () => page.evaluate(() => performance.now())
    const waitForClickWindow = released => expect.poll(() => page.evaluate(start => performance.now() - start, released)).toBeGreaterThan(400)
    if (feedbackOnly) {
      const thumbnail = (await readFile(new URL('../../e2e/fixtures/media/video-thumbnail.svg', import.meta.url))).toString('base64')
      await watch.evaluate((component, thumbnail) => {
        component.proxy.videoTitle = 'Audio player gesture preview'
        component.proxy.thumbnail = `data:image/svg+xml;base64,${thumbnail}`
      }, thumbnail)
      await page.evaluate(() => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        store.commit('setEnableMobileFullscreenSwipe', true)
      })
      const artwork = player.locator('.musicAudioSurface')
      for (const fullscreen of [false, true]) {
        if (fullscreen) {
          await player.locator('.shaka-fullscreen-button').evaluate(button => button.click())
          await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
        }
        const before = await artwork.boundingBox()
        const bounds = await player.boundingBox()
        assert.ok(before, 'Audio artwork must be visible before the fullscreen swipe')
        assert.ok(bounds, 'The player must be visible before the fullscreen swipe')
        const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height * 0.3 }
        await touch('touchStart', point)
        await touch('touchMove', { ...point, y: point.y + (fullscreen ? 40 : -40) })
        await expect(player).toHaveClass(/mobileFullscreenSwiping/)
        await expect.poll(async () => {
          const after = await artwork.boundingBox()
          assert.ok(after, 'Audio artwork must stay visible during the fullscreen swipe')
          return fullscreen ? after.y - before.y : before.y - after.y
        }).toBeGreaterThan(8)
        if (process.env.ANDROID_ARTIFACT_DIR) {
          await page.screenshot({ path: `${process.env.ANDROID_ARTIFACT_DIR}/audio-swipe-${fullscreen ? 'down' : 'up'}.png` })
        }
        await touch('touchCancel')
        await expect(player).not.toHaveClass(/mobileFullscreenSwiping|mobileFullscreenSwipeSettling/)
      }
      await page.evaluate(() => document.exitFullscreen())
      await page.evaluate(() => {
        // Downward swipes dock the player instead of leaving fullscreen.
        document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setEnableMobileFullscreenSwipe', false)
        window.musicMorphPaints = { inline: 0, morph: 0 }
        const fill = CanvasRenderingContext2D.prototype.fill
        CanvasRenderingContext2D.prototype.fill = function (...args) {
          if (this.canvas.matches('.musicVisualizerCanvas')) {
            window.musicMorphPaints[this.canvas.closest('.ftVideoPlayer').hasAttribute('data-mobile-mini-morph') ? 'morph' : 'inline']++
          }
          return fill.apply(this, args)
        }
        window.musicMorphStarts = 0
        const observer = new MutationObserver(records => {
          window.musicMorphStarts += records.filter(record => record.oldValue === null).length
        })
        observer.observe(document.querySelector('.ftVideoPlayer'), {
          attributes: true, attributeFilter: ['data-mobile-mini-morph'], attributeOldValue: true
        })
        window.restoreMusicMorphProbe = () => {
          observer.disconnect()
          CanvasRenderingContext2D.prototype.fill = fill
        }
        const spacer = document.createElement('div')
        spacer.id = 'mini-player-test-spacer'
        spacer.style.height = '2000px'
        document.body.append(spacer)
      })
      try {
        await expect.poll(() => page.evaluate(() => window.musicMorphPaints.inline)).toBeGreaterThan(0)
        for (let cycle = 0; cycle < 2; cycle++) {
          const starts = await page.evaluate(() => window.musicMorphStarts)
          // Portrait phones pin the player while scrolling, so swipe it into the mini player.
          const full = await player.boundingBox()
          const down = { x: full.x + 12, y: full.y + 12 }
          await touch('touchStart', down)
          for (const distance of [30, 80, 140]) await touch('touchMove', { ...down, y: down.y + distance })
          await touch('touchEnd')
          await expect.poll(() => page.evaluate(() => window.musicMorphStarts)).toBe(starts + 1)
          await expect(player).toHaveClass(/scrollMiniPlayer/)
          await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
          const bar = await player.locator('.mobileMiniBarReturn').boundingBox()
          const up = { x: bar.x + bar.width / 2, y: bar.y + 15 }
          await touch('touchStart', up)
          for (const distance of [30, 80, Math.abs(bar.y - full.y)]) await touch('touchMove', { ...up, y: up.y - distance })
          await touch('touchEnd')
          await expect.poll(() => page.evaluate(() => window.musicMorphStarts)).toBe(starts + 2)
          await expect(player).not.toHaveClass(/scrollMiniPlayer/)
          await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
        }
        console.log('Android audio transition paints:', await page.evaluate(() => window.musicMorphPaints))
        assert.equal(await page.evaluate(() => window.musicMorphPaints.morph), 0)
      } finally {
        await page.evaluate(() => {
          window.restoreMusicMorphProbe()
          document.querySelector('#mini-player-test-spacer')?.remove()
        })
      }
      await originalVideo.dispose()
      return
    }
    if (historyScrollOnly) {
      savedHistory = await page.evaluate(entry => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        const saved = JSON.parse(JSON.stringify(store.getters.getHistoryCacheSorted))
        const history = Array.from({ length: 40 }, (_, index) => ({
          ...entry,
          _id: index ? `history-${index}` : entry.videoId,
          videoId: index ? `history-${index}` : entry.videoId,
          title: `History video ${index}`,
          timeWatched: Date.now() - index * 1000,
        }))
        store.commit('setHistoryCacheSorted', history)
        store.commit('setHistoryCacheById', Object.fromEntries(history.map(item => [item.videoId, item])))
        location.hash = '#/history'
        return saved
      }, watchHistoryEntry)
      for (const scale of [100, 125]) {
        await page.evaluate(async scale => {
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
          store.commit('setUiScale', scale)
          await store.dispatch('updateReducedMotion', scale === 100 ? 'off' : 'on')
        }, scale)
        await expect(page).toHaveURL(/#\/history/)
        await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
        // Pages visited before History stay retained in front of it.
        const history = page.locator('.tabContent > .routerView:not(.retainedPage)')
        await expect(history.locator('.ft-list-video').first()).toBeVisible()
        await page.evaluate(() => window.scrollTo({ top: 600, behavior: 'instant' }))
        const saved = await history.evaluate(element => ({ top: element.getBoundingClientRect().top, scroll: window.scrollY }))
        assert.ok(saved.scroll > 500)
        await player.locator('.mobileMiniBarReturn').click()
        await expect(page).toHaveURL(/#\/watch\//)
        await expect(player).not.toHaveClass(/scrollMiniPlayer/)
        await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
        const box = await player.boundingBox()
        // The middle of the small player at 125% lies within a finger's reach of the seek bar.
        const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        for (const cancelled of [true, false]) {
          await touch('touchStart', start)
          for (const distance of [30, 80, 140, 200]) await touch('touchMove', { ...start, y: start.y + distance })
          await expect(player).toHaveAttribute('data-inline-mini-drag', '')
          assert.ok(Math.abs(await history.evaluate(element => element.getBoundingClientRect().top) - saved.top) <= 2,
            'held gesture must reveal history at its saved scroll position')
          if (process.env.ANDROID_ARTIFACT_DIR && !cancelled) {
            await page.screenshot({ path: `${process.env.ANDROID_ARTIFACT_DIR}/history-minimize-${scale}.png` })
          }
          const frames = cancelled ? null : sampleBrowsingPreviewTops(history)
          await touch(cancelled ? 'touchCancel' : 'touchEnd')
          await expect(player).not.toHaveAttribute('data-inline-mini-drag')
          if (cancelled) {
            await expect(page).toHaveURL(/#\/watch\//)
          } else {
            await expect(page).toHaveURL(/#\/history/)
            assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - saved.scroll) <= 2)
            assert.ok((await frames).every(top => Math.abs(top - saved.top) <= 2), 'history must not jump during settling or navigation')
          }
          assert.equal(await history.evaluate(element => element.style.translate), '')
        }
      }
      // Reload rewrites the current history URL with a playback timestamp.
      // A held downward preview must preserve Watch's offset across that rewrite.
      await page.evaluate(() => {
        document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setUiScale', 100)
      })
      await player.locator('.mobileMiniBarReturn').click()
      await expect(page).toHaveURL(/#\/watch\//)
      await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
      await page.evaluate(() => window.scrollTo({ top: 20, behavior: 'instant' }))
      const watchScroll = await page.evaluate(() => window.scrollY)
      const reloadBox = await player.boundingBox()
      assert.ok(reloadBox, 'the player must be visible before holding the reload swipe')
      const reloadStart = { x: reloadBox.x + reloadBox.width / 2, y: reloadBox.y + reloadBox.height / 2 }
      await touch('touchStart', reloadStart)
      for (const distance of [30, 80, 140, 200]) await touch('touchMove', { ...reloadStart, y: reloadStart.y + distance })
      await expect(player).toHaveAttribute('data-inline-mini-drag', '')
      await page.evaluate(async () => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        store.commit('setCurrentWatchTimestamp', { tabId: store.getters.getPresentedTabId, value: 12 })
        await store.dispatch('reloadActiveTab')
      })
      await expect.poll(() => page.evaluate(() => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        const tab = store.getters.getTabById(store.getters.getPresentedTabId)
        return { timestamp: tab.history[tab.historyIndex].route.query.oneTimeTimestamp, scroll: tab.history[tab.historyIndex].scroll.top }
      })).toEqual({ timestamp: '12', scroll: watchScroll })
      await expect(page.locator('.watchPreviewing')).toHaveCount(0)
      await touch('touchCancel')
      await originalVideo.dispose()
      return
    }
    if (geometryOnly) {
      const media = audioOnly ? player.locator('img.musicAudioArtwork:not(.retryImagePlaceholder)') : video
      const capture = async name => {
        if (process.env.ANDROID_ARTIFACT_DIR) {
          await page.screenshot({ path: `${process.env.ANDROID_ARTIFACT_DIR}/${audioOnly ? 'music' : 'video'}-${landscape ? 'landscape' : 'portrait'}-${name}.png` })
        }
      }
      const settle = async () => {
        await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
        await expect.poll(() => player.evaluate(element => element.getAnimations()
          .every(animation => animation.effect.getTiming().iterations === Infinity || animation.playState !== 'running'))).toBe(true)
      }
      for (const scale of [100, 125]) {
        await page.evaluate(scale => document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setUiScale', scale), scale)
        await settle()
        const inline = await media.boundingBox()
        const full = await player.boundingBox()
        await capture(`inline-${scale}`)
        const down = { x: full.x + 12, y: full.y + 12 }
        await touch('touchStart', down)
        for (const distance of [30, 80, 140]) await touch('touchMove', { ...down, y: down.y + distance })
        await touch('touchEnd')
        await expect(player).toHaveClass(/mobileMiniBar/)
        await settle()
        await capture(`mini-${scale}`)
        await t.test(`thumbnail fills its slot at ${scale}%`, async () => {
          const slot = await (audioOnly ? player.locator('.musicAudioSurface') : video).boundingBox()
          const thumbnail = await media.boundingBox()
          for (const side of ['x', 'y', 'width', 'height']) {
            assert.ok(Math.abs(thumbnail[side] - slot[side]) < 1, `thumbnail ${side}: ${thumbnail[side]} must match slot ${slot[side]}`)
          }
          await expect(media).toHaveCSS('object-fit', 'cover')
        })
        const bar = await player.locator('.mobileMiniBarReturn').boundingBox()
        const up = { x: bar.x + bar.width / 2, y: bar.y + 15 }
        await touch('touchStart', up)
        await touch('touchMove', { ...up, y: up.y - 30 })
        await touch('touchMove', { ...up, y: up.y - Math.abs(bar.y - full.y) })
        await expect(player).toHaveAttribute('data-mobile-mini-morph', '')
        // The morph can show the first move's frame until the next animation
        // frame renders the last one. Measuring across those frames pairs the
        // media of one with the player of the other.
        await expect.poll(async () => {
          const box = await player.boundingBox()
          return box !== null && ['x', 'y', 'width', 'height'].every(side => Math.abs(box[side] - full[side]) < 1)
        }, { message: 'the restore drag must reach the inline player' }).toBe(true)
        await capture(`restoring-${scale}`)
        await t.test(`restore reaches the inline media layout before release at ${scale}%`, async () => {
          const moving = await media.boundingBox()
          const movingPlayer = await player.boundingBox()
          for (const side of ['x', 'y', 'width', 'height']) {
            assert.ok(Math.abs(movingPlayer[side] - full[side]) < 1,
              `restore endpoint ${side}: ${JSON.stringify({ movingPlayer, full })}`)
          }
          for (const side of ['width', 'height']) {
            assert.ok(Math.abs(moving[side] / movingPlayer.width - inline[side] / full.width) < 0.02,
              `restoring ${side} must follow the inline media layout: ${JSON.stringify({ moving, movingPlayer, inline, full })}`)
          }
          for (const side of ['x', 'y']) {
            assert.ok(Math.abs((moving[side] - movingPlayer[side]) / movingPlayer.width -
              (inline[side] - full[side]) / full.width) < 0.02, `restoring ${side} must match the inline media position`)
          }
        })
        await touch('touchEnd')
        await expect(player).not.toHaveClass(/scrollMiniPlayer/)
        await settle()
        const restored = await media.boundingBox()
        for (const side of ['x', 'y', 'width', 'height']) {
          assert.ok(Math.abs(restored[side] - inline[side]) < 1, `restored ${side}: ${JSON.stringify({ restored, inline })}`)
        }
      }
      return
    }
    if (seekingOnly) {
      await page.evaluate(() => { location.hash = '#/subscriptions' })
      await expect(player).toHaveClass(/mobileMiniBar/)
      await expect(player).not.toHaveClass(/scrollMiniPlayerAnimating/)
      for (const scale of [100, 125]) {
        for (const mode of ['standard', 'compact']) {
          await page.evaluate(({ scale, mode }) => {
            const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
            store.commit('setUiScale', scale)
            store.commit('setPhoneMiniPlayerControls', mode === 'compact'
              ? ['title', 'playPause']
              : ['title', 'previous', 'rewind', 'playPause', 'forward', 'next'])
          }, { scale, mode })
          // A touch that never holds the track shows whether it missed the
          // input, found it disabled, or lost its pointer at once.
          const touches = []
          const tracedTouch = (type, point) => {
            touches.push({ type, point, at: Date.now() })
            return touch(type, point)
          }
          await page.evaluate(() => {
            const trace = window.__miniPlayerSeekTrace = []
            const describe = element => element && `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}`
            window.__miniPlayerSeekTraceListener = event => {
              const seek = document.querySelector('.mobileMiniBarSeek')
              trace.push({
                type: event.type,
                at: Math.round(performance.now()),
                pointerId: event.pointerId,
                x: Math.round(event.clientX),
                y: Math.round(event.clientY),
                target: describe(event.target),
                seekDisabled: seek?.disabled ?? null,
                seeking: seek?.classList.contains('mobileMiniBarSeeking') ?? null,
              })
            }
            for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture']) {
              document.addEventListener(type, window.__miniPlayerSeekTraceListener, true)
            }
          })
          await checkMiniPlayerSeeking(page, player, tracedTouch, async state => {
            if (process.env.ANDROID_ARTIFACT_DIR) {
              const bounds = await player.boundingBox()
              await page.screenshot({
                path: `${process.env.ANDROID_ARTIFACT_DIR}/seek-${mode}-${scale}-${state}.png`,
                clip: { x: bounds.x, y: bounds.y - 12, width: bounds.width, height: bounds.height + 12 }
              })
            }
          }, { keyboard: false, expect }).catch(error => rethrowWithAndroidState(error, page, `mobile-mini-player-seek-${mode}-${scale}`, touches => {
            const seek = document.querySelector('.mobileMiniBarSeek')
            const video = document.querySelector('.ftVideoPlayer video')
            const rect = element => element && (({ x, y, width, height }) => ({ x, y, width, height }))(element.getBoundingClientRect())
            const describe = element => element && `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}`
            const start = touches.findLast(touch => touch.type === 'touchStart')?.point
            return {
              now: Math.round(performance.now()),
              hash: location.hash,
              seek: seek && { rect: rect(seek), disabled: seek.disabled, className: seek.className, value: seek.value },
              progress: rect(document.querySelector('.mobileMiniBarProgress')),
              player: describe(document.querySelector('.ftVideoPlayer')),
              video: video && { currentTime: video.currentTime, duration: video.duration, paused: video.paused, seeking: video.seeking, readyState: video.readyState },
              atLastTouchStart: start && describe(document.elementFromPoint(start.x, start.y)),
              touches,
              pointerTrace: window.__miniPlayerSeekTrace?.slice(-30),
            }
          }, touches)).finally(() => page.evaluate(() => {
            for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture']) {
              document.removeEventListener(type, window.__miniPlayerSeekTraceListener, true)
            }
            delete window.__miniPlayerSeekTrace
            delete window.__miniPlayerSeekTraceListener
          }).catch(() => {}))
        }
      }
      await originalVideo.dispose()
      return
    }
    if (compactOnly) {
      if (await page.locator('.settingsWindow').isVisible()) {
        await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('hideSettingsWindow'))
      }
      await page.evaluate(() => {
        const spacer = document.createElement('div')
        spacer.id = 'mini-player-test-spacer'
        spacer.style.height = '2000px'
        document.body.append(spacer)
      })
      for (const scale of [100, 125]) {
        await page.evaluate(async scale => {
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
          store.commit('setUiScale', scale)
          await store.dispatch('updateIconPack', scale === 100 ? 'material' : 'remix')
          await store.dispatch('updateReducedMotion', scale === 100 ? 'off' : 'on')
        }, scale)
        // Portrait phones pin the player while scrolling, so leave the video to dock it.
        await page.evaluate(() => { location.hash = '#/subscriptions' })
        await expect(player).toHaveClass(/scrollMiniPlayer/)
        await expect(player).not.toHaveClass(/scrollMiniPlayerAnimating/)
        await checkCustomizedMiniPlayer(page, player, async state => {
          if (process.env.ANDROID_ARTIFACT_DIR) {
            const path = `${process.env.ANDROID_ARTIFACT_DIR}/${state}-${scale}.png`
            if (process.env.ANDROID_SERIAL) {
              await writeFile(path, execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 16 * 1024 * 1024, timeout: ADB_TIMEOUT }))
            } else await page.screenshot({ path })
          }
        }, undefined, { expect })
      }
      await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateReducedMotion', 'off'))
      // Sideways swipes skip to the queued video, and resist toward the previous
      // one, which this video has none of.
      await watch.evaluate(async component => {
        const vm = component.proxy
        window.miniBarSkips = []
        vm.$store.commit('setWatchQueue', [{ videoId: 'queuedvideo1', title: 'Queued video', author: 'Test channel', queueItemId: 'mini-bar-queue-item' }])
        vm.handleSkipToPrev = () => window.miniBarSkips.push('previous')
        vm.handleSkipToNext = () => window.miniBarSkips.push('next')
        await vm.$nextTick()
      })
      try {
        await expect(player.locator('.mobileMiniBarPlayback').getByRole('button', { name: 'Next', exact: true })).toBeVisible()
        await swipeMiniPlayerBar(player, touch, -150)
        await expect.poll(() => page.evaluate(() => window.miniBarSkips)).toEqual(['next'])
        await swipeMiniPlayerBar(player, touch, 150)
        await expect.poll(() => player.locator('.mobileMiniBarDetails').evaluate(element => getComputedStyle(element).translate)).toBe('0px')
        assert.deepEqual(await page.evaluate(() => window.miniBarSkips), ['next'])
      } finally {
        await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setWatchQueue', []))
      }
      await expect(player).toHaveClass(/scrollMiniPlayer/)
      await expect.poll(() => player.locator('.mobileMiniBarDetails').evaluate(element => getComputedStyle(element).translate)).toBe('0px')
      // The bar ignores clicks right after a swipe, which a touch would send.
      // toPass retries forever without a timeout of its own. A busy device can
      // take over a second to restore after a click that landed, and the
      // restored player has no return button left to click.
      await expect(async () => {
        if (await player.evaluate(element => element.classList.contains('scrollMiniPlayer'))) {
          await player.locator('.mobileMiniBarReturn').click({ timeout: 10000 })
        }
        await expect(player).not.toHaveClass(/scrollMiniPlayer/, { timeout: 1000 })
      }).toPass({ timeout: 60000 }).catch(error => rethrowWithAndroidState(error, page, 'mobile-mini-player-return', () => {
        const element = document.querySelector('.ftVideoPlayer')
        const button = element?.querySelector('.mobileMiniBarReturn')
        const rect = button?.getBoundingClientRect()
        const hit = rect && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        return {
          now: Math.round(performance.now()),
          hash: location.hash,
          scrollY,
          player: element && { className: element.className, style: element.getAttribute('style'), morph: element.dataset.mobileMiniMorph ?? null },
          button: button && { disabled: button.disabled, rect: rect.toJSON(), hit: hit && `${hit.tagName.toLowerCase()}.${[...hit.classList].join('.')}` },
          details: element?.querySelector('.mobileMiniBarDetails') && getComputedStyle(element.querySelector('.mobileMiniBarDetails')).translate,
          animations: element?.getAnimations({ subtree: true }).map(animation => ({
            name: animation.animationName ?? animation.transitionProperty, playState: animation.playState, target: animation.effect?.target?.className,
          })),
        }
      }))
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
      await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store
        .dispatch('updatePhoneMiniPlayerControls', ['title', 'playPause']))
      const full = await player.boundingBox()
      // The middle of the small player at 125% lies within a finger's reach of the seek bar.
      const down = { x: full.x + full.width / 2, y: full.y + full.height / 2 }
      await touch('touchStart', down)
      for (const distance of [30, 80, 150]) await touch('touchMove', { ...down, y: down.y + distance })
      await touch('touchEnd')
      await expect(player).toHaveClass(/scrollMiniPlayer/)
      await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
      await expect.poll(() => player.evaluate(element => element.getBoundingClientRect().height)).toBeCloseTo(64, 1)
      await expect.poll(() => player.evaluate(element =>
        element.getAnimations({ subtree: true }).every(animation => animation.playState !== 'running'))).toBe(true)
      const bar = await player.boundingBox()
      const up = { x: bar.x + 30, y: bar.y + 20 }
      await touch('touchStart', up)
      for (const distance of [30, 80, 150]) await touch('touchMove', { ...up, y: up.y - distance })
      await touch('touchEnd')
      await expect(player).not.toHaveClass(/scrollMiniPlayer/)
      assert.equal(await originalVideo.evaluate(video => video.isConnected), true)
      await page.evaluate(() => { location.hash = '#/subscriptions' })
      await player.locator('.mobileMiniBarDismiss').click()
      await expect(page.locator('.mobileMiniBarOverlay')).toHaveCount(0)
      await originalVideo.dispose()
      return
    }
    const returnPoint = async region => {
      await expect.poll(() => player.evaluate(element =>
        element.getAnimations().every(animation => animation.playState !== 'running'))).toBe(true)
      return player.evaluate(mobileMiniPlayerReturnPoint, region)
    }
    if (audioOnly) {
      const surface = player.locator('.musicAudioSurface')
      const artwork = surface.locator('img.musicAudioArtwork:not(.retryImagePlaceholder)')
      const assertArtwork = async () => {
        await expect(artwork).toBeVisible()
        const png = await page.screenshot()
        const painted = await page.evaluate(sampleAudioArtwork, { png: png.toString('base64'), cropToSurface: true })
        if (painted.green <= 10 && process.env.ANDROID_ARTIFACT_DIR) {
          await page.screenshot({ path: `${process.env.ANDROID_ARTIFACT_DIR}/audio-artwork-failure.png` })
        }
        assert.ok(painted.green > 10, `the artwork must paint above the browsing page: ${JSON.stringify(painted)}`)
      }
      for (const scale of [100, 125]) {
        await page.evaluate(scale => document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setUiScale', scale), scale)
        for (const restoring of [false, true]) {
          const box = await (restoring ? player.locator('.mobileMiniBarReturn') : player).boundingBox()
          const point = restoring
            ? { x: box.x + box.width / 2, y: box.y + box.height / 2 }
            : { x: box.x + 12, y: box.y + 12 }
          const direction = restoring ? -1 : 1
          await touch('touchStart', point)
          try {
            for (const distance of [30, 80, 120]) {
              await touch('touchMove', { ...point, y: point.y + direction * distance })
              await expect(player).toHaveAttribute('data-mobile-mini-morph', '')
              await assertArtwork()
            }
          } finally { await touch('touchEnd') }
          await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
          await assertArtwork()
        }
      }
      // The native window crops the actual WebView; a DOM visibility assertion
      // alone cannot prove that Android painted the artwork on the launcher.
      await player.locator('.shaka-pip-button').first().evaluate(button => button.click())
      await expect(page.locator('body')).toHaveClass(/androidPictureInPicture/)
      let checkError = null
      let screen = null
      try {
        await expect.poll(() => {
          const tasks = execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, 'shell', 'dumpsys', 'activity', 'activities'], { encoding: 'utf8', timeout: ADB_TIMEOUT })
          return /mInPictureInPictureMode=true|mWindowingMode=pinned|Stack #4:\s+mFullscreen=false/.test(tasks)
        }).toBe(true)
        await expect(artwork).toBeVisible()
        await expect.poll(async () => {
          const png = execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 16 * 1024 * 1024, timeout: ADB_TIMEOUT })
          const painted = await page.evaluate(sampleAudioArtwork, { png: png.toString('base64'), cropToSurface: false })
          screen = { png, painted }
          return painted.green
        }).toBeGreaterThan(100)
      } catch (error) {
        // The check only fails on CI, so record what the launcher showed
        // while the app is still in picture-in-picture.
        checkError = screen
          ? new Error(`${error.message}\n${await describePictureInPicture(page, screen, adb)}`, { cause: error })
          : error
      }
      // SystemUI ignores the launch's request to expand picture-in-picture
      // while the window is still animating into it, so launch again until
      // the app has left it.
      try {
        await expect(async () => {
          adb('am', 'start', '-n', `${androidAppId()}/org.opentubex.app.MainActivity`)
          await expect(page.locator('body')).not.toHaveClass(/androidPictureInPicture(?:\s|$)/, { timeout: 5000 })
        }).toPass({ timeout: 60000 })
      } catch (error) {
        // Keep a failed check's own error rather than replacing it with this one.
        if (!checkError) throw error
        console.error('Could not leave picture-in-picture after a failed check:', error)
      }
      if (checkError) throw checkError
      return
    }
    if (navigationOnly) {
      const nav = page.locator('.app > .sideNav')
      const settle = async () => {
        await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
        await expect.poll(() => player.evaluate(element =>
          element.getAnimations().every(animation => animation.playState !== 'running'))).toBe(true)
      }
      // Keep both routes scrollable so returning restores an actual browsing offset.
      await page.evaluate(() => {
        const spacer = document.createElement('div')
        spacer.id = 'mini-player-test-spacer'
        spacer.style.height = '2000px'
        document.body.append(spacer)
        document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setAlwaysShowNavigationBar', false)
      })
      for (const { scale, reducedMotion } of [
        { scale: 100, reducedMotion: 'off' },
        { scale: 125, reducedMotion: 'off' },
        { scale: 125, reducedMotion: 'on' },
      ]) {
        const motionLabel = reducedMotion === 'on' ? 'reduced motion' : 'animated'
        await page.evaluate(async ({ scale, reducedMotion }) => {
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
          store.commit('setUiScale', scale)
          await store.dispatch('updateReducedMotion', reducedMotion)
        }, { scale, reducedMotion })
        for (const hidden of [false, true]) {
          await t.test(`minimize preserves ${hidden ? 'hidden' : 'visible'} Watch navigation without an endpoint jump at ${scale}% (${motionLabel})`, async () => {
            await page.evaluate(() => { location.hash = '#/subscriptions' })
            await expect(player).toHaveClass(/mobileMiniBar/)
            await settle()
            await page.evaluate(() => window.scrollTo(0, 1000))
            await expect(nav).toHaveClass(/scrollHidden/)
            await player.locator('.mobileMiniBarReturn').click()
            await expect(page).toHaveURL(/#\/watch\//)
            await expect(player).not.toHaveClass(/scrollMiniPlayer/)
            await settle()
            await expect(nav).not.toHaveClass(/scrollHidden/)
            if (hidden) {
              await page.evaluate(() => window.scrollTo(0, 40))
              await expect(nav).toHaveClass(/scrollHidden/)
            }
            // Let the nav's own reveal/hide transition finish before sampling geometry.
            await expect.poll(() => nav.evaluate(element => element.getAnimations().length)).toBe(0)
            const box = await player.boundingBox()
            // The middle of the small player at 125% lies within a finger's reach of the seek bar.
            const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
            // A failure tells whether the browsing offset was never restored,
            // restored into a page too short for it, or restored and reset.
            await page.evaluate(() => {
              window.__stopMiniPlayerScrollTrace?.()
              const trace = window.__miniPlayerScrollTrace = []
              const record = () => trace.push({
                at: Math.round(performance.now()),
                y: Math.round(window.scrollY),
                height: document.scrollingElement.scrollHeight,
                hash: location.hash,
              })
              addEventListener('scroll', record, { passive: true })
              window.__stopMiniPlayerScrollTrace = () => removeEventListener('scroll', record)
            })
            let endpoint
            try {
              await touch('touchStart', point)
              await touch('touchMove', { ...point, y: point.y + 30 })
              await expect(player).toHaveAttribute('data-mobile-mini-morph', '')
              await page.evaluate(() => window.dispatchEvent(new Event('resize')))
              if (hidden) await expect(nav).toHaveClass(/scrollHidden/)
              else await expect(nav).not.toHaveClass(/scrollHidden/)
              // The overlay is laid out at the final morph endpoint throughout the drag.
              endpoint = await page.locator('#cross-tab-mini-player-layer > .mobileMiniBarOverlay').boundingBox()
              for (const distance of [60, 100, 160]) await touch('touchMove', { ...point, y: point.y + distance })
              await touch('touchEnd')
            } catch (error) {
              // A touch left down turns the next subtest's touchStart into a no-op.
              await touch('touchCancel').catch(() => {})
              throw error
            }
            await expect(page).toHaveURL(/#\/subscriptions/)
            await expect(player).toHaveClass(/mobileMiniBar/)
            await settle()
            await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(900).catch(error =>
              rethrowWithAndroidState(error, page, 'mobile-mini-player-scroll', () => ({
                now: Math.round(performance.now()),
                scrollY: window.scrollY,
                scrollHeight: document.scrollingElement.scrollHeight,
                innerHeight,
                hash: location.hash,
                spacer: !!document.querySelector('#mini-player-test-spacer'),
                overflowY: [document.documentElement, document.body].map(element => getComputedStyle(element).overflowY),
                bodyClass: document.body.className,
                trace: window.__miniPlayerScrollTrace?.slice(-40),
              })))
            await page.evaluate(() => window.__stopMiniPlayerScrollTrace?.())
            const settled = await player.boundingBox()
            console.log('Navigation endpoint:', { hidden, endpoint, settled, navHidden: await nav.evaluate(el => el.classList.contains('scrollHidden')) })
            if (hidden) await expect(nav).toHaveClass(/scrollHidden/)
            else await expect(nav).not.toHaveClass(/scrollHidden/)
            assert.ok(Math.abs(endpoint.y - settled.y) < 1, 'morph must reach the settled bar without a position jump')
          })
          // Restore even when the subtest failed, keeping subsequent cases independent.
          if (!/watch/.test(await page.evaluate(() => location.hash))) {
            await player.locator('.mobileMiniBarReturn').click()
            await expect(player).not.toHaveClass(/scrollMiniPlayer/)
            await settle()
          }
        }
        let canceled = 0
        await t.test(`downward dismissal paints underneath the bottom navigation at ${scale}% (${motionLabel})`, async () => {
          await page.evaluate(() => { location.hash = '#/subscriptions' })
          await expect(player).toHaveClass(/mobileMiniBar/)
          await page.evaluate(() => window.scrollTo(0, 0))
          await expect(nav).not.toHaveClass(/scrollHidden/)
          await settle()
          await expect.poll(() => nav.evaluate(element => element.getAnimations().length)).toBe(0)
          const box = await player.boundingBox()
          const navBox = await nav.boundingBox()
          const point = { x: box.x + box.width / 2, y: box.y + 8 }
          try {
            await touch('touchStart', point)
            await touch('touchMove', { ...point, y: point.y + 40 })
            await expect.poll(() => player.evaluate(element => Number.parseFloat(element.style.getPropertyValue('--mobile-mini-dismiss-offset')))).toBeCloseTo(40, 2)
            assert.equal(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.sideNav'), {
              x: point.x, y: navBox.y + 12,
            }), true, 'navigation must paint over the dragged mini player')
          } finally {
            await touch('touchCancel')
            canceled = await pageTime()
            // The canceled drag springs back before the next subtest.
            await expect.poll(() => player.evaluate(element => element.style.getPropertyValue('--mobile-mini-dismiss-offset'))).toBe('')
            await settle()
          }
        })
        await waitForClickWindow(canceled)
        await player.locator('.mobileMiniBarReturn').click()
        await expect(player).not.toHaveClass(/scrollMiniPlayer/)
        await settle()
      }
      await t.test('hidden navigation returns after minimizing onto an unscrollable browsing page', async () => {
        await page.evaluate(async () => {
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
          store.commit('setUiScale', 100)
          await store.dispatch('updateReducedMotion', 'off')
          window.scrollTo(0, 40)
        })
        await expect(nav).toHaveClass(/scrollHidden/)
        const box = await player.boundingBox()
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        await touch('touchStart', point)
        await touch('touchMove', { ...point, y: point.y + 30 })
        await expect(player).toHaveAttribute('data-mobile-mini-morph', '')
        // The browsing route has no content to scroll once this fixture is gone.
        await page.evaluate(() => document.querySelector('#mini-player-test-spacer')?.remove())
        for (const distance of [60, 100, 160]) await touch('touchMove', { ...point, y: point.y + distance })
        await touch('touchEnd')
        const released = await pageTime()
        await expect(page).toHaveURL(/#\/subscriptions/)
        await expect(player).toHaveClass(/mobileMiniBar/)
        await settle()
        await expect.poll(() => page.evaluate(() => {
          const root = document.scrollingElement
          return root.scrollHeight <= root.clientHeight
        })).toBe(true)
        // The page can't scroll, so no scroll up could reveal the navigation again.
        await expect(nav).not.toHaveClass(/scrollHidden/)
        await expect.poll(() => nav.evaluate(element => element.getAnimations().length)).toBe(0)
        await waitForClickWindow(released)
        await player.locator('.mobileMiniBarReturn').click()
        await expect(player).not.toHaveClass(/scrollMiniPlayer/)
        await settle()
        await expect(nav).not.toHaveClass(/scrollHidden/)
      })
      await page.evaluate(() => document.querySelector('#mini-player-test-spacer')?.remove())
      return
    }
    await trackMiniPlayerWork(page)
    try {
      await expect.poll(() => page.evaluate(() => window.__miniPlayerWork.ambientDraws)).toBeGreaterThan(0)
      for (const restoring of [false, true]) {
        const box = await (restoring ? player.locator('.mobileMiniBarReturn') : player).boundingBox()
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        const direction = restoring ? -1 : 1
        await touch('touchStart', point)
        await touch('touchMove', { ...point, y: point.y + direction * 30 })
        await expect(player).toHaveAttribute('data-mobile-mini-morph', '')
        await resetMiniPlayerWork(page)
        for (const distance of [40, 60, 80, 100]) {
          await touch('touchMove', { ...point, y: point.y + direction * distance })
          await page.waitForTimeout(30)
        }
        await page.waitForTimeout(350)
        const work = await page.evaluate(() => window.__miniPlayerWork)
        const backdrop = await mobileMiniPlayerBackdrop(page)
        console.log(`Android ${restoring ? 'restore' : 'minimize'} swipe work:`, work)
        await touch('touchEnd')
        await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
        assert.deepEqual(work, { ambientDraws: 0, controlClones: 0 })
        assert.equal(backdrop.left, '0px', 'the backdrop must cover the thumbnail side during the morph')
        assert.equal(backdrop.right, '0px')
        assert.equal(backdrop.image, 'none')
        assert.equal(backdrop.color, backdrop.cardColor)
        assert.equal(await originalVideo.evaluate(element => element === document.querySelector('.ftVideoPlayer video') && !element.paused), true)
      }
      await resetMiniPlayerWork(page)
      await expect.poll(() => page.evaluate(() => window.__miniPlayerWork.ambientDraws)).toBeGreaterThan(0)
    } finally {
      await stopTrackingMiniPlayerWork(page)
    }
    for (const scale of [100, 125]) {
      await page.evaluate(scale => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        store.commit('setUiScale', scale)
        store.dispatch('updateReducedMotion', scale === 125 ? 'on' : 'off')
      }, scale)
      await page.evaluate(() => {
        const spacer = document.createElement('div')
        spacer.id = 'mini-player-test-spacer'
        spacer.style.height = '2000px'
        document.body.append(spacer)
      })
      // A portrait phone pins the player, so only a landscape window docks it on scroll.
      await setLandscape(true)
      for (const region of mobileMiniPlayerRegions) {
        await page.evaluate(() => window.scrollTo(0, 1200))
        await expect(player).toHaveClass(/mobileMiniBar/)
        await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
        await expect(player.locator('.mobileMiniBarDismiss')).toHaveCount(0)
        let point = await returnPoint(region)
        await touch('touchStart', point)
        for (const distance of [20, 40, 80]) await touch('touchMove', { ...point, y: point.y + distance })
        await touch('touchEnd')
        await expect(player, 'same-page scroll mini-player cannot close').toHaveClass(/scrollMiniPlayer/)
        await expect(page).toHaveURL(/#\/watch\//)
        // Native scrolling can hide the navigation bar and move the mini player.
        point = await returnPoint(region)
        await touch('touchStart', point)
        for (const distance of [20, 40, 80, 100]) await touch('touchMove', { ...point, y: point.y - distance })
        await touch('touchEnd')
        await expect(player, `same-page swipe on ${region} at ${scale}%`).not.toHaveClass(/scrollMiniPlayer/)
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
        await page.waitForTimeout(400)
        await expect(page).toHaveURL(/#\/watch\//)
      }
      await page.evaluate(() => document.querySelector('#mini-player-test-spacer')?.remove())
      await setLandscape(false)
      for (const swipe of [false, true]) {
        for (const region of mobileMiniPlayerRegions) {
          // Navigate away while playback continues, retaining the actual player.
          await page.evaluate(() => { location.hash = '#/subscriptions' })
          await expect(player).toHaveClass(/mobileMiniBar/)
          await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
          if (scale === 125) assert.equal(await player.evaluate(element => getComputedStyle(element).transitionDuration), '0s')
          const returnButton = player.locator('.mobileMiniBarReturn')
          await expect(returnButton).toBeEnabled()
          await expect(returnButton.locator('svg')).toHaveCount(0)
          let point = await returnPoint(region)
          await expect.poll(() => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('mobileMiniBarReturn'), point), { message: region }).toBe(true)
          if (swipe) {
            const top = await player.locator('.mobileMiniBarReturn').boundingBox()
            // Start near the top so downward samples stay inside the WebView.
            const down = { ...point, y: top.y + 20 }
            for (const canceled of [false, true]) {
              const before = await player.boundingBox()
              await touch('touchStart', down)
              await touch('touchMove', { ...down, y: down.y + (canceled ? 70 : 24) })
              await expect.poll(() => player.evaluate(element => Number.parseFloat(element.style.getPropertyValue('--mobile-mini-dismiss-offset')))).toBeCloseTo(canceled ? 70 : 24, 2)
              await expect.poll(async () => (await player.boundingBox()).y - before.y).toBeCloseTo(canceled ? 70 : 24, 0)
              await touch(canceled ? 'touchCancel' : 'touchEnd')
              await expect.poll(() => player.evaluate(element => element.style.getPropertyValue('--mobile-mini-dismiss-offset'))).toBe('')
              await expect(player, 'short and canceled downward swipes keep playback').toHaveClass(/scrollMiniPlayer/)
              await expect(page).toHaveURL(/#\/subscriptions/)
              assert.equal(await originalVideo.evaluate(video => !video.paused), true)
            }
          }
          point = await returnPoint(region)
          await touch('touchStart', point)
          if (swipe) {
            for (const distance of [20, 40, 80, 100]) await touch('touchMove', { ...point, y: point.y - distance })
          }
          await touch('touchEnd')
          await expect(page, `${swipe ? 'swipe' : 'tap'} on ${region} at ${scale}%`).toHaveURL(/#\/watch\//)
          await expect(player).not.toHaveClass(/scrollMiniPlayer/)
          await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
          assert.equal(await originalVideo.evaluate(video => video === document.querySelector('.ftVideoPlayer video') && !video.paused), true)
          await page.waitForTimeout(400)
          await expect(page, 'Compatibility clicks must not activate the restored page').toHaveURL(/#\/watch\//)
        }
      }
    }
    await page.evaluate(() => { location.hash = '#/subscriptions' })
    const close = player.locator('.mobileMiniBarDismiss')
    await expect(close).toBeEnabled()
    const box = await close.boundingBox()
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    assert.equal(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.mobileMiniBarDismiss')), point), true)
    // A swipe beginning on close must never restore the Watch view.
    await touch('touchStart', point)
    for (const distance of [20, 40, 80, 100]) await touch('touchMove', { ...point, y: point.y - distance })
    await touch('touchCancel')
    await expect(page).toHaveURL(/#\/subscriptions/)
    await expect(close).toBeEnabled()
    await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      await store.dispatch('updateReducedMotion', 'off')
      await store.dispatch('updateAnimationSpeed', 25)
    })
    const trackDismissal = async () => {
      // Make the asynchronous teardown long enough to expose a one-frame
      // return to the dock after the swipe transform is cleared.
      await watch.evaluate(component => {
        const original = component.proxy.handleRouteChange
        component.proxy.handleRouteChange = async (...args) => {
          await new Promise(resolve => setTimeout(resolve, 200))
          return original(...args)
        }
      })
      await player.evaluate(element => {
        const initialTop = element.getBoundingClientRect().top
        let furthestTop = initialTop
        const result = window.__miniDismissFrames = { movedDown: false, reappeared: false }
        const sample = () => {
          if (!element.isConnected) return
          const top = element.getBoundingClientRect().top
          if (Number.parseFloat(getComputedStyle(element).opacity) > 0) {
            if (top > initialTop + 1) result.movedDown = true
            if (top < furthestTop - 1) result.reappeared = true
            furthestTop = Math.max(furthestTop, top)
          }
          requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      })
    }
    await trackDismissal()
    // Cover closing by a downward swipe after verifying the close control.
    const returnBox = await player.locator('.mobileMiniBarReturn').boundingBox()
    const down = { x: returnBox.x + returnBox.width / 2, y: returnBox.y + 20 }
    await player.evaluate(element => {
      window.__miniDismissRegression = {}
      const recordTransition = event => {
        if (event.propertyName !== 'transform') return
        element.removeEventListener('transitionrun', recordTransition)
        queueMicrotask(() => {
          const animation = element.getAnimations().find(animation => animation.transitionProperty === 'transform')
          if (animation) {
            animation.ready.then(() => {
              window.__miniDismissRegression.transition = {
                duration: animation.effect.getTiming().duration, rate: animation.playbackRate,
              }
            })
          }
        })
      }
      element.addEventListener('transitionrun', recordTransition)
      window.__miniDismissPointerUp = () => setTimeout(() => {
        const button = element.querySelector('.mobileMiniBarReturn')
        window.__miniDismissRegression.controlsDisabled = button?.disabled
        // Exercise input after the normal 350ms compatibility-click suppression.
        element.dispatchEvent(new PointerEvent('pointerdown', {
          pointerType: 'touch', pointerId: 2, isPrimary: false, button: 0, bubbles: true,
        }))
        button?.click()
      }, 400)
      window.addEventListener('pointerup', window.__miniDismissPointerUp, { capture: true, once: true })
    })
    await touch('touchStart', down)
    for (const distance of [20, 40, 64, 80]) await touch('touchMove', { ...down, y: down.y + distance })
    await touch('touchEnd')
    await expect(page.locator('.mobileMiniBarOverlay')).toHaveCount(0)
    assert.deepEqual(await page.evaluate(() => window.__miniDismissRegression), {
      transition: { duration: 140, rate: 0.25 }, controlsDisabled: true,
    })
    await expect(player).toHaveCount(0)
    await expect.poll(() => watch.evaluate(component => component.isUnmounted)).toBe(true)
    assert.deepEqual(await page.evaluate(() => window.__miniDismissFrames), { movedDown: true, reappeared: false })
    await expect(page).toHaveURL(/#\/subscriptions/)
    assert.equal(await originalVideo.evaluate(video => video.paused && !video.isConnected), true)
    await originalVideo.dispose()
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateAnimationSpeed', 100))
    await loadTestVideo()
    await page.evaluate(() => { location.hash = '#/subscriptions' })
    await expect(close).toBeEnabled()
    // A busy emulator can skip every frame of the 140ms close motion.
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateAnimationSpeed', 25))
    await trackDismissal()
    const closeBox = await close.boundingBox()
    await touch('touchStart', { x: closeBox.x + closeBox.width / 2, y: closeBox.y + closeBox.height / 2 })
    await touch('touchEnd')
    await expect(page.locator('.mobileMiniBarOverlay')).toHaveCount(0)
    await expect(player).toHaveCount(0)
    await expect.poll(() => watch.evaluate(component => component.isUnmounted)).toBe(true)
    assert.deepEqual(await page.evaluate(() => window.__miniDismissFrames), { movedDown: true, reappeared: false })
    await expect(page).toHaveURL(/#\/subscriptions/)
  } catch (error) {
    failure = error
    throw error
  } finally {
    // A stalled or crashed page fails the cleanup too. Report the test's own
    // failure instead, which shows where it stopped.
    const keepFailure = cleanupError => {
      if (!failure) throw cleanupError
    }
    // Restore the app's settings even when a device command fails.
    try {
      if (rotates) {
        for (const [key, value] of [['user_rotation', rotation], ['accelerometer_rotation', automaticRotation]]) {
          if (value === 'null') adb('settings', 'delete', 'system', key)
          else adb('settings', 'put', 'system', key, value)
        }
      }
    } finally {
      await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => {})
      await page.evaluate(async ({ settings, originalRoute, compactOnly, seekingOnly, savedHistory, savedQueue }) => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        // Wait for the saved settings, as the next script restarts the app.
        const saving = []
        document.querySelector('.ftVideoPlayer video')?.pause()
        store.commit('setKeepPlayingOnNavigation', false)
        location.hash = originalRoute
        for (const [key, value] of Object.entries(settings ?? {})) store.commit('set' + key, value)
        if (savedHistory) {
          store.commit('setHistoryCacheSorted', savedHistory)
          store.commit('setHistoryCacheById', Object.fromEntries(savedHistory.map(item => [item.videoId, item])))
        }
        if (savedQueue) store.commit('setWatchQueue', savedQueue)
        if ((compactOnly || seekingOnly) && settings) {
          store.dispatch('hideSettingsWindow')
          saving.push(store.dispatch('updatePhoneMiniPlayerControls', settings.PhoneMiniPlayerControls))
          saving.push(store.dispatch('updateIconPack', settings.IconPack))
        }
        if (settings) saving.push(store.dispatch('updateReducedMotion', settings.ReducedMotion))
        if (settings) saving.push(store.dispatch('updateAnimationSpeed', settings.AnimationSpeed))
        if (window.__miniPlayerFetch) window.fetch = window.__miniPlayerFetch
        delete window.__miniPlayerFetch
        if (window.__miniPlayerNativePromise) window.Capacitor.nativePromise = window.__miniPlayerNativePromise
        delete window.__miniPlayerNativePromise
        delete window.__miniPlayerPendingNative
        window.removeEventListener('pointerup', window.__miniDismissPointerUp, true)
        delete window.__miniDismissPointerUp
        delete window.__miniDismissRegression
        delete window.__miniDismissFrames
        document.querySelector('#mini-player-test-style')?.remove()
        document.querySelector('#mini-player-test-spacer')?.remove()
        await Promise.allSettled(saving)
      }, { settings, originalRoute, compactOnly, seekingOnly, savedHistory, savedQueue }).catch(keepFailure)
    }
    await watch?.dispose().catch(keepFailure)
    await session.detach().catch(keepFailure)
    await browser.close()
  }
}
