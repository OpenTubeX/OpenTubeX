import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { androidAppId } from './android-webview.mjs'

/**
 * Adds the page's state to a failed WebView script's error, and saves a
 * screenshot and the app's logcat as `<name>-failure.png` and
 * `<name>-failure-logcat.txt` in ANDROID_ARTIFACT_DIR, which CI uploads with
 * the shard's `android-test-reports-<shard>` artifact.
 * @param {Error} error the test's failure, rethrown with the state appended
 * @param {import('@playwright/test').Page} page
 * @param {string} name file name prefix for the artifacts
 * @param {(arg?: any) => unknown} describePage runs in the page and returns its state
 * @param {unknown} [arg] passed to `describePage`
 * @returns {Promise<never>}
 */
export async function rethrowWithAndroidState(error, page, name, describePage, arg) {
  const report = {}
  try {
    report.page = await page.evaluate(describePage, arg)
  } catch (stateError) {
    report.pageError = String(stateError?.message ?? stateError)
  }
  const directory = process.env.ANDROID_ARTIFACT_DIR
  if (directory) {
    await mkdir(directory, { recursive: true })
    await page.screenshot({ path: `${directory}/${name}-failure.png`, timeout: 10000 }).catch(screenshotError => {
      report.screenshotError = String(screenshotError?.message ?? screenshotError)
    })
    if (process.env.ANDROID_SERIAL) {
      try {
        const adb = (...args) => execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
        const pid = adb('shell', 'pidof', androidAppId()).trim()
        await writeFile(`${directory}/${name}-failure-logcat.txt`, adb('logcat', '-d', '-v', 'threadtime', ...(pid ? [`--pid=${pid}`] : [])))
      } catch (logcatError) {
        report.logcatError = String(logcatError?.message ?? logcatError)
      }
    }
  }
  if (error instanceof Error) {
    const state = `\nAndroid state: ${JSON.stringify(report, null, 2)}`
    error.message += state
    // node:test prints the stack, which keeps the original message.
    if (error.stack) error.stack += state
  }
  throw error
}

/**
 * Logs the page's fullscreen requests, with the user activation and
 * visibility they ran with, and the fullscreenchange and fullscreenerror
 * events that followed, in `window.__fullscreenRequests` for a failure report.
 * The requests' promises pass through untouched, so a rejection stays as
 * unhandled as before.
 * @param {import('@playwright/test').Page} page
 */
export function recordFullscreenRequests(page) {
  return page.evaluate(() => {
    if (window.__fullscreenRequests) return
    const log = window.__fullscreenRequests = []
    const describe = element => element && `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}`
    const request = Element.prototype.requestFullscreen
    Element.prototype.requestFullscreen = function (...args) {
      log.push({
        type: 'request',
        at: Math.round(performance.now()),
        element: describe(this),
        connected: this.isConnected,
        userActivation: navigator.userActivation?.isActive ?? null,
        visibility: document.visibilityState,
        focus: document.hasFocus(),
        fullscreenElement: describe(document.fullscreenElement),
      })
      return request.apply(this, args)
    }
    for (const type of ['fullscreenchange', 'fullscreenerror']) {
      document.addEventListener(type, event => log.push({
        type,
        at: Math.round(performance.now()),
        target: describe(event.target),
        fullscreenElement: describe(document.fullscreenElement),
      }), true)
    }
  })
}
