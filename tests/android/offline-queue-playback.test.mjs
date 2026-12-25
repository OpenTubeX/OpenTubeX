import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'

// Requires an owned emulator, current debug APK, app-local demo-audio.mp3
// and an app-local MP3 at least 20 seconds long for the initial track.
// Disconnect CDP while locked: debugger activity can keep WebView awake and
// hide failures between media files. Observe playback through Android instead.
const enabled = Boolean(process.env.ANDROID_CDP_URL && process.env.ANDROID_SERIAL?.startsWith('emulator-'))
const adb = (...args) => execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, ...args], { encoding: 'utf8' })
const launch = () => adb('shell', 'am', 'start', '-W', '-n', 'org.opentubex.app.dev/org.opentubex.app.MainActivity')

for (const [browse, autoplayVideos] of [[false, true], [true, false]]) {
  test(`offline audio queue advances across downloads while locked${browse ? ' in the mini player' : ''} with autoplay ${autoplayVideos ? 'enabled' : 'disabled'}`, { skip: !enabled }, async () => {
    assert.ok(process.env.ANDROID_OFFLINE_MEDIA_PATH, 'Set ANDROID_OFFLINE_MEDIA_PATH to app-local demo-audio.mp3')
    assert.ok(process.env.ANDROID_OFFLINE_FIRST_MEDIA_PATH, 'Set ANDROID_OFFLINE_FIRST_MEDIA_PATH to an app-local MP3 at least 20 seconds long')
    let browser, page, saved
    const ids = [Date.now(), Date.now() + 1, Date.now() + 2]
    const videoIds = ids.map((id, index) => 'qa' + id.toString(36) + index)
    try {
      adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
      adb('shell', 'wm', 'dismiss-keyguard')
      // Fresh setup avoids attaching to a retained WebView from an earlier case.
      // The app remains untouched during the locked-screen durability check.
      adb('shell', 'am', 'force-stop', 'org.opentubex.app.dev')
      launch()
      ;({ browser, page } = await connectAndroidApp())
      await page.locator('.profileTrigger').waitFor()
      await blockAppNetwork(page)
      saved = await page.evaluate(({ ids, videoIds, mediaPath, firstMediaPath, autoplayVideos }) => {
        const app = document.querySelector('#app').__vue_app__.config.globalProperties
        const store = app.$store
        const values = {
          AutoplayVideos: autoplayVideos,
          ContinuePlaybackWhenScreenIsLocked: true,
          VideoPlaybackEngine: 'built-in',
          UseSponsorBlock: false,
          UseReturnYouTubeDislikes: false,
          InternetConnectivityChecks: false,
          RememberHistory: false,
          WatchedProgressSavingMode: 'never',
          AndroidAutoPictureInPicture: false,
          MusicVisualizer: false,
          KeepPlayingOnNavigation: true
        }
        const queue = JSON.parse(JSON.stringify(store.getters.getWatchQueue))
        const route = store.getters.getActiveTab.route.fullPath
        for (const [key, value] of Object.entries(values)) store.commit('set' + key, value)
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
        window.dispatchEvent(new Event('offline'))
        window.__offlineQueuePlayed = []
        window.__offlineQueueEnds = 0
        document.addEventListener('ended', event => { if (event.target.tagName === 'VIDEO') window.__offlineQueueEnds++ }, true)
        // The mini player keeps its video's route behind the browsing page.
        window.__offlineQueueWatchRoute = () => {
          const tab = store.getters.getActiveTab
          return tab.route.path.startsWith('/watch/') ? tab.route : tab.history.findLast(entry => entry.route.path.startsWith('/watch/')).route
        }
        document.addEventListener('play', event => {
          if (event.target.tagName !== 'VIDEO') return
          const id = Number(window.__offlineQueueWatchRoute().query.downloadId)
          const key = id + ':' + window.__offlineQueueEnds
          if (ids.includes(id) && window.__offlineQueueLastPlay !== key) {
            window.__offlineQueuePlayed.push(id)
            window.__offlineQueueLastPlay = key
          }
        }, true)
        store.commit('clearWatchQueue')
        for (const [index, id] of ids.entries()) {
          const videoId = videoIds[index]
          const title = 'Offline queue track ' + (index + 1)
          store.commit('upsertYtDlpDownload', {
            id,
            videoId,
            title,
            status: 'completed',
            mode: 'audio',
            files: [{ videoId, path: index ? mediaPath : firstMediaPath, extension: 'mp3', duration: index ? 4 : 24 }]
          })
          if (index) {
            store.commit('addVideoToWatchQueue', {
              video: {
                videoId, title, route: { path: '/watch/' + videoId, query: { downloadId: String(id) } },
              }
            })
          }
        }
        app.$router.push({ path: '/watch/' + videoIds[0], query: { downloadId: String(ids[0]) } })
        return { queue, route }
      }, { ids, videoIds, autoplayVideos, mediaPath: process.env.ANDROID_OFFLINE_MEDIA_PATH, firstMediaPath: process.env.ANDROID_OFFLINE_FIRST_MEDIA_PATH })
      await expect.poll(() => page.locator('video').evaluate(video => video.readyState), { timeout: 20000 }).toBe(4)
      assert.ok(await page.locator('video').evaluate(video => video.duration >= 20), 'first track lasts beyond Android’s startup allowance')
      await page.locator('video').evaluate(video => { video.currentTime = 0; return video.play() })
      await expect.poll(() => adb('shell', 'dumpsys', 'media_session'), { timeout: 20000 }).toMatch(/Offline queue track 1/)
      await expect.poll(() => page.locator('video').evaluate(video => !video.paused && video.currentTime > 0.1)).toBe(true)
      if (browse) {
        await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/subscriptions'))
        await expect(page.locator('.ftVideoPlayer')).toHaveClass(/mobileMiniBar/)
        await expect(page.locator('.ftVideoPlayer')).not.toHaveAttribute('data-mobile-mini-morph')
      }
      assert.ok(await page.locator('video').evaluate(video => !video.paused && video.duration - video.currentTime > 10), 'first track still has time to play after locking')
      await browser.close()
      browser = null
      adb('shell', 'input', 'keyevent', 'KEYCODE_SLEEP')
      const lockedState = adb('shell', 'dumpsys', 'media_session')
      assert.match(lockedState, /Offline queue track 1/, 'first track is still active after locking')
      assert.match(lockedState, /PlaybackState \{state=(?:3|PLAYING\(3\)),/, 'first track is playing while locked')
      for (const number of [2, 3]) {
        await expect.poll(() => {
          // The app reports a position only on state changes, seeks and
          // stalls, and Android advances a playing one from its rate and
          // update time (on the boot clock /proc/uptime reads), like controllers do.
          const [uptime, state] = adb('shell', 'cat /proc/uptime; dumpsys media_session').split(/\n(.*)/s)
          const playing = state.match(/PlaybackState \{state=(?:3|PLAYING\(3\)), position=(\d+), buffered position=-?\d+, speed=([\d.]+), updated=(\d+)/)
          if (!state.includes(`Offline queue track ${number}`) || !playing) return false
          return Number(playing[1]) + (Number.parseFloat(uptime) * 1000 - Number(playing[3])) * Number(playing[2]) >= 1000
        }, { timeout: 35000, intervals: [200] }).toBe(true)
        assert.match(adb('shell', 'dumpsys', 'power'), /mWakefulness=Asleep/, 'screen stays locked')
      }
      await expect.poll(() => adb('shell', 'dumpsys', 'activity', 'services', 'org.opentubex.app.dev'), { timeout: 15000 }).not.toMatch(/AndroidMediaSessionService/)
      adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
      adb('shell', 'wm', 'dismiss-keyguard')
      launch()
      ;({ browser, page } = await connectAndroidApp())
      assert.deepEqual(await page.evaluate(() => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        return {
          path: store.getters.getActiveTab.route.path,
          watchPath: window.__offlineQueueWatchRoute().path,
          queue: store.getters.getWatchQueueLength,
          ended: document.querySelector('video').ended
        }
      }), { path: browse ? '/subscriptions' : '/watch/' + videoIds[2], watchPath: '/watch/' + videoIds[2], queue: 0, ended: true })
      assert.deepEqual(await page.evaluate(() => window.__offlineQueuePlayed), ids, 'every queued source actually played')
      assert.equal(await page.locator('video').evaluate(video => video.autoplay), autoplayVideos, 'consumed queue requests preserve the autoplay preference')
    } catch (error) {
    // Reconnect only after the locked-screen verdict to retain diagnostics
    // without letting debugger activity make a failing queue advance.
      if (saved && !browser) {
        ;({ browser, page } = await connectAndroidApp())
        console.error('Offline queue failure state:', await page.evaluate(() => {
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
          const video = document.querySelector('video')
          return {
            route: store.getters.getActiveTab.route.fullPath,
            queue: store.getters.getWatchQueueLength,
            played: window.__offlineQueuePlayed,
            ended: window.__offlineQueueEnds,
            position: video?.currentTime,
            paused: video?.paused,
            readyState: video?.readyState
          }
        }))
      }
      throw error
    } finally {
      adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
      adb('shell', 'wm', 'dismiss-keyguard')
      launch()
      if (!browser && page) {
        ;({ browser, page } = await connectAndroidApp())
      }
      if (saved) {
        await page.evaluate(({ saved, ids }) => {
          document.querySelector('video')?.pause()
          const app = document.querySelector('#app').__vue_app__.config.globalProperties
          app.$router.push(saved.route)
          app.$store.commit('clearWatchQueue')
          for (const video of saved.queue) app.$store.commit('addVideoToWatchQueue', { video })
          for (const id of ids) app.$store.commit('removeYtDlpDownload', id)
        }, { saved, ids })
      }
      await browser?.close()
    }
  })
}
