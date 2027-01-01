import { Capacitor, SystemBarType, SystemBars, SystemBarsStyle } from '@capacitor/core'
import { registerPluginOnce } from './capacitorPlugins.js'
import { ScreenOrientation } from '@capawesome/capacitor-screen-orientation'
import { runAppExitTasks } from './appExit.js'

// Mostly Android, but observeIosReduceTransparency uses iOS's own plugin.
const AndroidUi = process.env.IS_ANDROID ? registerPluginOnce('AndroidUi') : null
const IOSUi = process.env.IS_IOS ? registerPluginOnce('IOSUi') : null
const ANDROID_PICTURE_IN_PICTURE_TARGET_ATTRIBUTE = 'data-android-picture-in-picture-target'
let pictureInPictureVideo = null
let stopPictureInPictureBounds = null
let updatePictureInPictureBounds = null
let stopPictureInPictureTransition = null
function createAndroidRotationObserver(subscribe, setEnabled) {
  const callbacks = new Set()
  let handle = null
  let task = Promise.resolve()

  function reconcile() {
    task = task.then(async () => {
      if (callbacks.size && !handle) {
        const subscription = await subscribe(landscape => {
          for (const callback of callbacks) callback(landscape)
        })
        try {
          await setEnabled?.(true)
          handle = subscription
        } catch (error) {
          await subscription.remove()
          throw error
        }
      } else if (!callbacks.size && handle) {
        await setEnabled?.(false)
        await handle.remove()
        handle = null
      }
    }).catch(error => console.warn('Could not observe Android rotation', error))
  }

  return callback => {
    if (!AndroidUi) return () => {}
    callbacks.add(callback)
    reconcile()
    return () => {
      callbacks.delete(callback)
      reconcile()
    }
  }
}

export const observeAndroidDisplayRotation = createAndroidRotationObserver(callback =>
  ScreenOrientation.addListener('screenOrientationChange', ({ type }) => callback(type.startsWith('landscape')))
)

let deviceLandscape = null

/** How the device was held at the last reading of observeAndroidDeviceRotation, null before the first one. */
export const isAndroidDeviceLandscape = () => deviceLandscape

export const observeAndroidDeviceRotation = createAndroidRotationObserver(
  callback => AndroidUi.addListener('deviceRotationChange', ({ landscape }) => {
    deviceLandscape = landscape
    callback(landscape)
  }),
  enabled => AndroidUi.setDeviceRotationEnabled({ enabled })
)

export function prepareAndroidFullscreenRotation() {
  return AndroidUi?.prepareFullscreenRotation() ?? Promise.resolve()
}

export function coverAndroidFullscreenEntry() {
  return AndroidUi?.coverFullscreenEntry() ?? Promise.resolve()
}

export function uncoverAndroidFullscreenEntry() {
  return AndroidUi?.uncoverFullscreenEntry() ?? Promise.resolve()
}

/**
 * The device's language. navigator.language reports the app's own language
 * once setNativeAppLocale has set one.
 * @returns {Promise<string>}
 */
export async function getAndroidSystemLocale() {
  const { locale } = await AndroidUi.getSystemLocale()
  return locale
}

/** Stops MainActivity's outdated WebView warning on later launches, see OutdatedWebView.java. */
export function reportOutdatedWebViewStarted() {
  return AndroidUi?.reportOutdatedWebViewStarted() ?? Promise.resolve()
}

export async function getAndroidDisplayOrientation() {
  const { type } = await ScreenOrientation.getCurrentOrientation()
  return type
}

function videoDimensions(video) {
  return {
    width: video?.videoWidth || 16,
    height: video?.videoHeight || 9,
  }
}

function pictureInPictureGeometry(video) {
  const bounds = video.getBoundingClientRect()
  const rect = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
  let { x, y, width, height } = rect
  if (getComputedStyle(video).objectFit === 'contain') {
    const dimensions = videoDimensions(video)
    const scale = Math.min(width / dimensions.width, height / dimensions.height)
    const videoWidth = dimensions.width * scale
    const videoHeight = dimensions.height * scale
    x += (width - videoWidth) / 2
    y += (height - videoHeight) / 2
    width = videoWidth
    height = videoHeight
  }
  if (x < 0 || y < 0 || x + width > window.innerWidth || y + height > window.innerHeight) {
    // Move partially scrolled videos too, so PiP shows the whole picture
    // instead of enlarging only the strip still visible in the viewport.
    const offsetX = Math.max(0, Math.min(x, window.innerWidth - width)) - x
    const offsetY = Math.max(0, Math.min(y, window.innerHeight - height)) - y
    x += offsetX
    y += offsetY
    rect.x += offsetX
    rect.y += offsetY
  }
  return { rect, content: { x, y, width, height } }
}

function pictureInPictureBounds(video) {
  if (!video || document.body.classList.contains('androidPictureInPicture')) return { sourceRect: null, layout: null }
  const { rect, content } = pictureInPictureGeometry(video)
  let { x, y, width, height } = content
  const right = Math.min(window.innerWidth, x + width)
  const bottom = Math.min(window.innerHeight, y + height)
  x = Math.max(0, x)
  y = Math.max(0, y)
  const sourceRect = right > x && bottom > y
    ? { x, y, width: right - x, height: bottom - y, viewportWidth: window.innerWidth }
    : null
  return { sourceRect, layout: sourceRect ? { rect, fit: getComputedStyle(video).objectFit } : null }
}

function observePictureInPictureBounds(video) {
  if (pictureInPictureVideo === video) return
  stopPictureInPictureBounds?.()
  pictureInPictureVideo = video
  stopPictureInPictureBounds = null
  updatePictureInPictureBounds = null
  if (!video || !AndroidUi) return
  let frame = null
  let lastSent
  const update = () => {
    if (frame !== null) return
    frame = requestAnimationFrame(() => {
      frame = null
      if (document.body.classList.contains('androidPictureInPicture')) return
      const bounds = pictureInPictureBounds(video)
      const key = JSON.stringify(bounds)
      if (key === lastSent) return
      lastSent = key
      AndroidUi.updatePictureInPictureSourceRect(bounds)
        .catch(error => {
          if (lastSent === key) lastSent = undefined
          console.warn('Could not update Android PiP bounds', error)
        })
    })
  }
  const focused = () => {
    // Native Android ignores bounds while unfocused. Resend on return even
    // when the renderer's geometry has stayed unchanged.
    lastSent = undefined
    update()
  }
  const observer = new ResizeObserver(update)
  updatePictureInPictureBounds = update
  observer.observe(video)
  window.addEventListener('scroll', update, true)
  window.addEventListener('resize', update)
  window.addEventListener('focus', focused)
  video.closest('.ftVideoPlayer')?.addEventListener('transitionend', update)
  stopPictureInPictureBounds = () => {
    observer.disconnect()
    window.removeEventListener('scroll', update, true)
    window.removeEventListener('resize', update)
    window.removeEventListener('focus', focused)
    video.closest('.ftVideoPlayer')?.removeEventListener('transitionend', update)
    if (frame !== null) cancelAnimationFrame(frame)
  }
}

function setAndroidPictureInPictureTarget(enabled, video) {
  const player = video?.closest?.('.ftVideoPlayer')
  if (enabled) {
    document.querySelectorAll(`[${ANDROID_PICTURE_IN_PICTURE_TARGET_ATTRIBUTE}]`)
      .forEach(element => element.removeAttribute(ANDROID_PICTURE_IN_PICTURE_TARGET_ATTRIBUTE))
    player?.setAttribute(ANDROID_PICTURE_IN_PICTURE_TARGET_ATTRIBUTE, '')
    observePictureInPictureBounds(video)
  } else {
    player?.removeAttribute(ANDROID_PICTURE_IN_PICTURE_TARGET_ATTRIBUTE)
    if (pictureInPictureVideo === video) observePictureInPictureBounds(null)
  }
}

function waitForPictureInPicturePaint() {
  return new Promise(resolve => {
    let frame = null
    let timer = null
    let finished = false
    const finish = (painted, nativeChange = false) => {
      if (finished) return
      finished = true
      if (frame !== null) cancelAnimationFrame(frame)
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('blur', interrupted)
      window.removeEventListener('opentubex:android-pip', changed)
      resolve({ painted, nativeChange })
    }
    const interrupted = () => finish(false)
    const changed = () => finish(false, true)
    const hidden = () => { if (document.hidden) interrupted() }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('blur', interrupted)
    window.addEventListener('opentubex:android-pip', changed)
    timer = setTimeout(interrupted, 1000)
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => finish(true)) })
    if (document.hidden || !document.hasFocus()) interrupted()
  })
}

export async function enterAndroidPictureInPicture(video) {
  const options = { ...videoDimensions(video), ...pictureInPictureBounds(video) }
  setAndroidPictureInPictureTarget(true, video)
  window.dispatchEvent(Object.assign(new Event('opentubex:android-pip'), { active: true, transitioning: true, layout: options.layout }))
  // Paint the video-only page before Android starts its entry animation.
  // The viewport and source rectangle keep their original video geometry.
  const { painted, nativeChange } = await waitForPictureInPicturePaint()
  if (!painted || document.hidden || !document.hasFocus()) {
    // Home may already be entering automatic PiP. Leave its preparation intact
    // until Android's mode/resume callback reconciles the backgrounded page.
    if (!nativeChange && document.body.classList.contains('androidPictureInPictureEntering')) {
      const restore = () => {
        if (!document.hidden && document.hasFocus()) setAndroidPictureInPictureDocumentState(false)
      }
      // A notification shade can blur the WebView without pausing the Activity.
      // Native mode callbacks cancel this fallback if automatic PiP takes over.
      window.addEventListener('focus', restore)
      stopPictureInPictureTransition = () => window.removeEventListener('focus', restore)
      restore()
    }
    return
  }
  const request = AndroidUi?.enterPictureInPicture(options) ?? Promise.resolve()
  return request.catch(error => {
    setAndroidPictureInPictureTarget(false, video)
    setAndroidPictureInPictureDocumentState(false)
    throw error
  })
}

export function setAndroidAutoPictureInPicture(enabled, video) {
  // Pausing or disabling automatic entry must not tear down a manual PiP.
  const retainTarget = pictureInPictureVideo === video && document.body.classList.contains('androidPictureInPicture')
  if (enabled || !retainTarget) setAndroidPictureInPictureTarget(enabled, video)
  return AndroidUi?.setAutoPictureInPicture({
    enabled,
    ...videoDimensions(video),
    ...pictureInPictureBounds(enabled || retainTarget ? video : null),
  }) ?? Promise.resolve()
}

export async function isAndroidLauncherReturnInProgress() {
  try {
    const state = await (AndroidUi?.isLauncherReturnInProgress() ?? Promise.resolve({ inProgress: false }))
    return state.inProgress === true
  } catch (error) {
    console.warn('Could not check Android launcher return', error)
    return false
  }
}

/**
 * @param {{active: boolean, fullscreen: boolean, controlsShown: boolean, keepHidden?: boolean}} state
 * @returns {boolean}
 */
export function shouldShowAndroidStatusBar({ active, fullscreen, controlsShown, keepHidden = false }) {
  return !active || !fullscreen || (controlsShown && !keepHidden)
}

/**
 * Transient bars hide again on their own after an edge swipe reveals them.
 * @param {boolean} enabled
 */
export function setAndroidTransientSystemBars(enabled) {
  return AndroidUi?.setTransientSystemBars({ enabled }) ?? Promise.resolve()
}

const idleRefreshRatePlayers = new Set()
/** @type {boolean | null} */
let idleRefreshRateEnabled = null

/**
 * Lets the display slow down to 60 Hz while nobody uses the app, for as long as
 * any player allows it.
 * @param {object} player identifies the player, since a tab's player can start before the previous tab's stops
 * @param {boolean} allowed
 */
export function allowAndroidIdleRefreshRate(player, allowed) {
  if (allowed) idleRefreshRatePlayers.add(player)
  else idleRefreshRatePlayers.delete(player)
  const enabled = idleRefreshRatePlayers.size > 0
  if (!AndroidUi || enabled === idleRefreshRateEnabled) return
  idleRefreshRateEnabled = enabled
  AndroidUi.setIdleRefreshRateEnabled({ enabled }).catch(error => {
    console.error('Failed to update the idle refresh rate:', error)
  })
}

function setAndroidSystemBarVisible(bar, visible) {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('SystemBars')) {
    return Promise.resolve()
  }

  return visible
    ? SystemBars.show({ bar })
    : SystemBars.hide({ bar })
}

let hasDarkIcons = { onPage: false, onHeader: false }
let isVideoBehindStatusBar = false

function updateSystemBarIcons() {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('SystemBars')) return Promise.resolve()
  const setIcons = (bar, dark) => SystemBars.setStyle({ bar, style: dark ? SystemBarsStyle.Light : SystemBarsStyle.Dark })
  const { onPage, onHeader } = hasDarkIcons
  // Older WebViews get padding in the page's color below the status bar instead
  // of drawing behind it, see SystemBars.java of Capacitor.
  const drawsBehindStatusBar = process.env.IS_IOS || Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1]) >= 140
  const onStatusBar = drawsBehindStatusBar ? onHeader && !isVideoBehindStatusBar : onPage
  return Promise.all([
    setIcons(SystemBarType.StatusBar, onStatusBar),
    // iOS has no other bar, and would apply its style to the status bar.
    process.env.IS_IOS ? null : setIcons(SystemBarType.NavigationBar, onPage)
  ])
}

/**
 * Picks icons for the system bars that are readable on what the app draws behind them.
 * @param {{ onPage: boolean, onHeader: boolean }} dark whether icons on the page and on the header are dark
 */
export function setSystemBarIcons(dark) {
  hasDarkIcons = dark
  return updateSystemBarIcons()
}

/** A video that fills the screen has light icons above it in every theme. */
export function setVideoBehindStatusBar(isBehind) {
  isVideoBehindStatusBar = isBehind
  return updateSystemBarIcons()
}

export function setAndroidStatusBarVisible(visible) {
  return setAndroidSystemBarVisible(SystemBarType.StatusBar, visible)
}

export function setAndroidNavigationBarVisible(visible) {
  return setAndroidSystemBarVisible(SystemBarType.NavigationBar, visible)
}

export async function exitAndroidApp() {
  await runAppExitTasks()
  await AndroidUi?.exitApp()
}

export function restartAndroidApp() {
  return AndroidUi?.restartApp() ?? Promise.resolve()
}

/**
 * Whether Android exempts the app from battery optimization, and the last time
 * that the system suspended the app while it played.
 * @returns {Promise<{ batteryExempt: boolean, suspension?: { endedAt: number, seconds: number, asleepSeconds: number } }>}
 */
export function getAndroidBackgroundState() {
  return AndroidUi.getBackgroundState()
}

/** Opens the system's dialog or list, where the user decides. */
export function changeAndroidBatteryExemption(exempt) {
  return AndroidUi.changeBatteryExemption({ exempt })
}

/**
 * Whether the bridge app takes the place of the YouTube app for TVs, and whether it can, see YouTubeBridgeActivity.java.
 * @returns {Promise<{ installed: boolean, available: boolean }>}
 */
export function getAndroidYouTubeBridge() {
  return AndroidUi.getYouTubeBridge()
}

/** Opens the system's dialogs, where the user decides. */
export function changeAndroidYouTubeBridge(enabled) {
  return AndroidUi.changeYouTubeBridge({ enabled })
}

/**
 * Whether Android runs on a TV or a TV box whose remote has been used, see Television.java.
 * @returns {Promise<boolean>}
 */
export async function getAndroidTelevision() {
  return (await AndroidUi?.getTelevision())?.television === true
}

/**
 * Whether Android renders the app with Amazon's WebView, which Fire TV and Fire tablets use.
 * @returns {Promise<boolean>}
 */
export async function getAndroidAmazonWebView() {
  return (await AndroidUi?.getAmazonWebView())?.amazon === true
}

export async function getAndroidHardwareKeyboardState() {
  const result = await ((IOSUi ?? AndroidUi)?.getHardwareKeyboardState() ?? Promise.resolve({ attached: false }))
  return result.attached === true
}

/**
 * Reports a system setting, now and whenever it changes.
 * @param {typeof IOSUi} plugin `null` on other platforms
 * @param {string} eventName
 * @param {string} methodName
 * @param {(state: any) => void} callback
 * @param {AbortSignal} [signal] stops reporting
 */
async function observeSystemSetting(plugin, eventName, methodName, callback, signal) {
  if (!plugin) return
  let changed = false
  const listener = await plugin.addListener(eventName, state => {
    changed = true
    callback(state)
  })
  if (signal?.aborted) return listener.remove()
  signal?.addEventListener('abort', () => listener.remove(), { once: true })
  const state = await plugin[methodName]()
  // A change that arrived in the meantime may be newer than this reading.
  if (!changed) callback(state)
}

/**
 * Reports iOS's Reduce Transparency setting, now and whenever it changes.
 * @param {(enabled: boolean) => void} callback
 */
export function observeIosReduceTransparency(callback) {
  return observeSystemSetting(IOSUi, 'reduceTransparencyChange', 'getReduceTransparency', ({ enabled }) => callback(enabled))
}

/**
 * Reports iOS's Bold Text setting, now and whenever it changes.
 * @param {(enabled: boolean) => void} callback
 */
export function observeIosBoldText(callback) {
  return observeSystemSetting(IOSUi, 'boldTextChange', 'getBoldText', ({ enabled }) => callback(enabled))
}

export function performAndroidHapticFeedback(ignoreSystemSetting) {
  return AndroidUi?.performHapticFeedback({ ignoreSystemSetting }) ?? Promise.resolve()
}

/** Asks the keyboard not to learn from text typed while an incognito tab is shown. */
export function setAndroidIncognitoKeyboard(enabled) {
  return AndroidUi?.setIncognitoKeyboard({ enabled }) ?? Promise.resolve()
}

export function setAndroidHapticFeedbackEnabled(enabled) {
  return AndroidUi?.setHapticFeedbackEnabled({ enabled }) ?? Promise.resolve()
}

export function getAndroidDeviceArchitecture() {
  return AndroidUi?.getDeviceArchitecture() ?? Promise.resolve({ architecture: '' })
}

/**
 * Reports whether the active network is metered and whether it is roaming, now and whenever that changes.
 * @param {(state: { metered: boolean, roaming: boolean }) => void} onChange
 */
export function observeAndroidNetworkState(onChange) {
  return observeSystemSetting(AndroidUi, 'networkStateChange', 'getNetworkState', onChange)
}

/**
 * Reports whether a game controller is connected, now and whenever that changes.
 * @param {(connected: boolean) => void} onChange
 * @param {AbortSignal} signal stops reporting
 */
export function observeAndroidGamepadConnected(onChange, signal) {
  return observeSystemSetting(AndroidUi, 'gamepadChange', 'getGamepadConnected', ({ connected }) => onChange(connected), signal)
}

export function setAndroidPictureInPictureDocumentState(active, { transitioning = false, layout = null } = {}) {
  const classes = document.body.classList
  stopPictureInPictureTransition?.()
  stopPictureInPictureTransition = null
  if (active && transitioning && classes.contains('androidPictureInPicture') &&
    !(layout && classes.contains('androidPictureInPictureEntering'))) return
  if (active && (!classes.contains('androidPictureInPicture') || (transitioning && layout))) {
    // Android may have accepted bounds before a scroll/mini-player animation
    // advanced. Freeze the layout paired with its crop, not a newer position.
    const rect = layout?.rect ?? (pictureInPictureVideo ? pictureInPictureGeometry(pictureInPictureVideo).rect : null)
    if (rect) {
      // Keep the video element unchanged while native Android crops and scales
      // the live viewport, including when its safe-area insets change.
      for (const [name, value] of Object.entries({ left: rect.x, top: rect.y, width: rect.width, height: rect.height })) {
        document.documentElement.style.setProperty(`--android-pip-source-${name}`, `${value}px`)
      }
      document.documentElement.style.setProperty('--android-pip-video-fit', layout?.fit ?? getComputedStyle(pictureInPictureVideo).objectFit)
    }
  }
  if (!active && classes.contains('androidPictureInPicture')) {
    classes.toggle('androidPictureInPictureRestoring', true)
  }
  classes.toggle('androidPictureInPicture', active)
  document.documentElement.classList.toggle('appPictureInPicture', active)
  classes.toggle('androidPictureInPictureEntering', active && transitioning)
  if (active) classes.toggle('androidPictureInPictureRestoring', false)
  else if (classes.contains('androidPictureInPictureRestoring')) {
    // Native Android emits exit after the normal window has returned. Commit
    // the restored layout before re-enabling the page's CSS transitions.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        window.dispatchEvent(new Event('opentubex:android-pip-restored'))
        // Commit reanchoring while CSS transitions are still suppressed.
        frame = requestAnimationFrame(() => {
          classes.toggle('androidPictureInPictureRestoring', false)
          stopPictureInPictureTransition = null
        })
      })
    })
    stopPictureInPictureTransition = () => cancelAnimationFrame(frame)
  }
  if (!active && pictureInPictureVideo) updatePictureInPictureBounds?.()
}

/** Applies the visibility preference to Android's native page scrollbar. */
export function setAndroidAlwaysShowScrollbars(enabled) {
  return AndroidUi?.setAlwaysShowScrollbars({ enabled }) ?? Promise.resolve()
}

/** Suppresses Android's native page scrollbars while a player fills the window. */
export function setAndroidPageScrollbarsHidden(hidden) {
  return AndroidUi?.setPageScrollbarsHidden({ hidden }) ?? Promise.resolve()
}

/**
 * Starts Android's page scrollbar below the header and a pinned player.
 * @param {number} inset CSS pixels from the top of the page
 */
export function setAndroidPageScrollbarInsetTop(inset) {
  // UI Scale zooms the viewport, which devicePixelRatio leaves out.
  const scale = window.devicePixelRatio * (window.visualViewport?.scale ?? 1)
  return AndroidUi?.setPageScrollbarInsetTop({ inset: Math.round(inset * scale) }) ?? Promise.resolve()
}

/** Colors native inset padding used by Android WebViews without edge-to-edge CSS. */
export function setAndroidSystemBarsBackground(color, followSystem) {
  if (Capacitor.getPlatform() !== 'android') return Promise.resolve()
  const hex = color.replace(/^#([\da-f])([\da-f])([\da-f])$/i, '#$1$1$2$2$3$3')
  return AndroidUi?.setSystemBarsBackground({ color: hex, followSystem }) ?? Promise.resolve()
}

/**
 * Keeps the theme's primary color for notifications, in both color schemes of the system.
 * @param {string} light a hex color
 * @param {string} dark a hex color
 */
export function setAndroidThemeAccent(light, dark) {
  return AndroidUi?.setThemeAccent({ light, dark }) ?? Promise.resolve()
}
