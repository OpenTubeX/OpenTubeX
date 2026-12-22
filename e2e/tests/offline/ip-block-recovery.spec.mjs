import { chmod, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { choosePickerPaths, goTo, test, expect } from '../../helpers/app.mjs'
import { mockUnplayableWatchPage, watchHistoryEntry, watchViewHandle } from '../../helpers/watch.mjs'

test.use({
  seed: {
    history: [{ ...watchHistoryEntry, title: 'IP block test video' }],
    settings: {
      ytDlpPath: 'opentubex-e2e-missing-yt-dlp'
    }
  }
})

/**
 * Replays streaming URL failures against the mounted Watch view, recording
 * whether each one reloaded the video, escalated to the IP block recovery
 * script, or showed the session-expired error.
 *
 * @param {import('@playwright/test').Page} page
 * @param {number} errorCount
 * @param {{ sessionExpired?: boolean, legacyVideoError?: boolean }} [options]
 */
async function replayStreamForbiddenErrors(page, errorCount, options = {}) {
  const watchView = await watchViewHandle(page)

  return await watchView.evaluate(async (view, { count, sessionExpired, legacyVideoError }) => {
    // The state a video that is playing is in for the chosen format.
    const enterPlayingState = () => {
      view.errorMessage = ''
      view.customErrorIcon = null
      view.isLoading = false
      view.isLive = false
      view.isPostLiveDvr = false
      view.activeFormat = legacyVideoError ? 'legacy' : 'dash'
      view.manifestMimeType = 'application/dash+xml'
      // Fresh URLs for the IP-change path; past expiry for the session path.
      view.streamingDataExpiryDate = sessionExpired
        ? new Date(Date.now() - 60_000)
        : new Date(Date.now() + 3_600_000)
    }

    enterPlayingState()

    const reloads = []
    const recoveries = []
    const messages = []
    // The real reload runs, so that a reset of the one-shot reload state during
    // a same-video reload would show up here as an extra reload.
    const reloadView = view.reloadView.bind(view)
    view.reloadView = async (reloadOptions) => {
      reloads.push(view.videoId)
      await reloadView(reloadOptions)
      enterPlayingState()
    }
    // Same no-op guard as the real method, so the loads that happen during a
    // reload don't count as recovery runs.
    view.runIpBlockRecoveryScriptAndReload = async () => {
      if (!view.ipBlockDetectedInCurrentChain) { return false }
      recoveries.push(view.videoId)
      return true
    }
    view.showTabToast = (toastOptions) => {
      messages.push(typeof toastOptions === 'string' ? toastOptions : toastOptions.message)
    }
    // Stream-failure recoveries explain themselves in the persistent notice.
    const stopWatchingNotice = view.$watch('streamRecoveryNotice', (notice) => {
      if (notice !== null) messages.push(notice)
    }, { flush: 'sync' })

    // 1001 = BAD_HTTP_STATUS (NETWORK); 3016 = VIDEO_ERROR (MEDIA).
    const playerError = () => legacyVideoError
      ? { severity: 2, category: 3, code: 3016, data: [] }
      : {
          severity: 2,
          category: 1,
          code: 1001,
          data: ['https://example.invalid/videoplayback', 403]
        }

    const steps = []
    for (let index = 0; index < count; index++) {
      await view.handlePlayerError(playerError())
      steps.push({
        reloads: reloads.length,
        recoveries: recoveries.length,
        errorMessage: view.errorMessage || '',
        messages: [...messages]
      })
    }

    stopWatchingNotice()
    return { steps, reloads, recoveries, messages }
  }, {
    count: errorCount,
    sessionExpired: !!options.sessionExpired,
    legacyVideoError: !!options.legacyVideoError
  })
}

async function openWatchPage(app, page) {
  await mockUnplayableWatchPage(app, page)
  await goTo(page, 'history')
  await page.getByText('IP block test video').click()
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
  await expect(page.locator('.errorMessage')).toBeVisible({ timeout: 30_000 })
}

test('a streaming URL 403 reloads the video before blaming the IP', async ({ app, page }) => {
  await openWatchPage(app, page)

  const result = await replayStreamForbiddenErrors(page, 1)

  // Our own IP changing invalidates the issued streaming URLs the same way an
  // IP block does, so the first 403 must only fetch fresh URLs.
  expect(result.steps).toEqual([{
    reloads: 1,
    recoveries: 0,
    errorMessage: '',
    messages: [
      'Reloading video after streaming URL error: [BAD_HTTP_STATUS: 403] Potential causes: IP block or streaming URL deciphering failed'
    ]
  }])
})

test('a streaming URL 403 that survives the reload runs the recovery script', async ({ app, page }) => {
  await openWatchPage(app, page)

  const result = await replayStreamForbiddenErrors(page, 2)

  expect(result.steps).toEqual([
    {
      reloads: 1,
      recoveries: 0,
      errorMessage: '',
      messages: [
        'Reloading video after streaming URL error: [BAD_HTTP_STATUS: 403] Potential causes: IP block or streaming URL deciphering failed'
      ]
    },
    {
      reloads: 1,
      recoveries: 1,
      errorMessage: '[BAD_HTTP_STATUS: 403] Potential causes: IP block or streaming URL deciphering failed',
      messages: [
        'Reloading video after streaming URL error: [BAD_HTTP_STATUS: 403] Potential causes: IP block or streaming URL deciphering failed',
        'yt-dlp could not provide the streams, using the built-in engine instead: yt-dlp could not be found'
      ]
    }
  ])
  expect(result.recoveries).toEqual(['jNQXAC9IVRw'])
})

test('an expired watch session 403 that survives the reload shows the error', async ({ app, page }) => {
  await openWatchPage(app, page)

  const result = await replayStreamForbiddenErrors(page, 2, { sessionExpired: true })

  expect(result.steps).toEqual([
    {
      reloads: 1,
      recoveries: 0,
      errorMessage: '',
      messages: [
        'Reloading video after streaming URL error: [BAD_HTTP_STATUS: 403] YouTube watch session expired. Please reopen this video.'
      ]
    },
    {
      reloads: 1,
      recoveries: 0,
      errorMessage: '[BAD_HTTP_STATUS: 403] YouTube watch session expired. Please reopen this video.',
      messages: [
        'Reloading video after streaming URL error: [BAD_HTTP_STATUS: 403] YouTube watch session expired. Please reopen this video.',
        'yt-dlp could not provide the streams, using the built-in engine instead: yt-dlp could not be found'
      ]
    }
  ])
  expect(result.recoveries).toEqual([])
})

test('an expired legacy VIDEO_ERROR that survives the reload shows the error', async ({ app, page }) => {
  await openWatchPage(app, page)

  const result = await replayStreamForbiddenErrors(page, 2, {
    sessionExpired: true,
    legacyVideoError: true
  })

  expect(result.steps).toEqual([
    {
      reloads: 1,
      recoveries: 0,
      errorMessage: '',
      messages: [
        'Reloading video after streaming URL error: [VIDEO_ERROR] YouTube watch session expired. Please reopen this video.'
      ]
    },
    {
      reloads: 1,
      recoveries: 0,
      errorMessage: '[VIDEO_ERROR] YouTube watch session expired. Please reopen this video.',
      messages: [
        'Reloading video after streaming URL error: [VIDEO_ERROR] YouTube watch session expired. Please reopen this video.',
        'yt-dlp could not provide the streams, using the built-in engine instead: yt-dlp could not be found'
      ]
    }
  ])
  expect(result.recoveries).toEqual([])
})

test('subscription refresh waits for an active IP block recovery', async ({ app, page }) => {
  const isWindows = process.platform === 'win32'
  const scriptPath = path.join(app.userDataDir, isWindows ? 'recover.cmd' : 'recover.sh')
  await writeFile(scriptPath, isWindows
    ? '@echo off\r\nping 127.0.0.1 -n 2 > nul\r\n'
    : '#!/bin/sh\nsleep 0.5\n')
  if (!isWindows) {
    await chmod(scriptPath, 0o700)
  }

  await choosePickerPaths(app, page, { videoIpBlockScriptPath: scriptPath })

  const result = await page.evaluate(async (recoveryScriptPath) => {
    const store = window.$store
    const tabId = store.getters.getActiveTabId
    // Windows forget the state of the previous IP address once it finished
    let finishedNotices = 0
    const finished = new Promise(resolve => {
      window.ftElectron.onIpBlockRecoveryScriptFinished(() => {
        finishedNotices++
        resolve()
      })
    })
    const started = await window.ftElectron.startIpBlockRecoveryScript(recoveryScriptPath)
    const startedAt = performance.now()
    const [acquired] = await Promise.all([
      window.ftElectron.subscriptionAutoRefresh.acquire(tabId, 'videos'),
      window.ftElectron.waitForIpBlockRecoveryScript()
    ])
    const elapsed = performance.now() - startedAt

    if (acquired) {
      await window.ftElectron.subscriptionAutoRefresh.release(tabId)
    }
    await finished

    return { acquired, elapsed, started, finishedNotices }
  }, scriptPath)

  expect(result.started).toBe(true)
  expect(result.acquired).toBe(true)
  expect(result.elapsed).toBeGreaterThanOrEqual(350)
  expect(result.finishedNotices).toBe(1)
})

test('the connection banner waits for an IP block recovery run to end', async ({ app, page }) => {
  const isWindows = process.platform === 'win32'
  const doneFile = path.join(app.userDataDir, 'recovery-done')
  const scriptPath = path.join(app.userDataDir, isWindows ? 'recover.cmd' : 'recover.sh')
  // The run lasts until the test ends it, like a VPN switch that drops the connection.
  await writeFile(scriptPath, isWindows
    ? `@echo off\r\n:wait\r\nif exist "${doneFile}" exit /b 0\r\nping 127.0.0.1 -n 2 > nul\r\ngoto wait\r\n`
    : `#!/bin/sh\nwhile [ ! -e '${doneFile}' ]; do sleep 0.05; done\n`)
  if (!isWindows) {
    await chmod(scriptPath, 0o700)
  }
  await choosePickerPaths(app, page, { videoIpBlockScriptPath: scriptPath })

  const setOnline = online => page.evaluate(online => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: online })
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  }, online)
  // Rendered within a frame after the connection state changes
  const bannerShown = () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return document.querySelector('.connectionStatus') !== null
  })
  const banner = page.locator('.connectionStatus')

  try {
    await page.evaluate(scriptPath => {
      window.ipBlockRecoveryRun = window.ftElectron.executeIpBlockRecoveryScript(scriptPath).then(() => true)
    }, scriptPath)
    await expect.poll(() => page.evaluate(() => window.ftElectron.isIpBlockRecoveryScriptRunning())).toBe(true)

    // An outage that ends during the run shows neither status
    await setOnline(false)
    expect(await bannerShown()).toBe(false)
    await setOnline(true)
    expect(await bannerShown()).toBe(false)

    // An outage that outlasts the run shows once it ends
    await setOnline(false)
    expect(await bannerShown()).toBe(false)
    await writeFile(doneFile, '')
    expect(await page.evaluate(() => window.ipBlockRecoveryRun)).toBe(true)
    await expect(banner).toHaveText('Offline')
    await setOnline(true)
    await expect(banner).toHaveText('Back online')
  } finally {
    // A failed test must not leave the script running
    await writeFile(doneFile, '')
  }
})
