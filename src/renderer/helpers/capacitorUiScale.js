export const CAPACITOR_UI_SCALE_MIN = 75
export const CAPACITOR_UI_SCALE_MAX = 150

/**
 * Resize the layout viewport along with its visual scale, so responsive layouts
 * and native video bounds use the same CSS coordinates. CSS zoom alone leaves
 * media queries and window.innerWidth at the unscaled size. Disabling user
 * scaling pins the page to that scale, since some Android WebViews, such as
 * Vanadium, still pinch-zoom the page while native WebView zoom is disabled.
 */
export function createCapacitorUiScale(window, document) {
  const viewport = document.querySelector('meta[name="viewport"]')
  let scale = 100
  let lastContent = ''
  let androidPictureInPicture = false
  let androidReturnWidth = null
  let androidPipWindowWidth = null

  function apply() {
    if (!viewport || !window.visualViewport) return
    if (androidReturnWidth !== null && window.outerWidth !== androidPipWindowWidth) {
      androidReturnWidth = null
    }
    if (androidPictureInPicture || document.body?.classList.contains('androidPictureInPicture')) {
      // Android scales the live native view, keeping Chromium's viewport and
      // video surface unchanged throughout entry and subsequent PiP resizing.
      return
    }
    // WebKit can retain a stale visualViewport.scale after PiP returns while
    // reporting an unscaled width. The window width stays independent of zoom.
    const windowWidth = androidReturnWidth ?? window.outerWidth
    const visualWidth = window.visualViewport.width * window.visualViewport.scale
    // Android rounds outerWidth up, for example to 412 on a 411.43px wide screen.
    // A page laid out for that is a little larger than the screen, so it scrolls
    // by a pixel or two in both directions, which also blocks pull to refresh.
    // iOS window widths are whole CSS pixels already.
    const roundedWidth = !process.env.IS_IOS && Math.abs(windowWidth - visualWidth) <= 1
    const exactWidth = Number.isFinite(windowWidth) && windowWidth > 0 && !roundedWidth
      ? windowWidth
      : visualWidth
    // Android lays the page out in whole device pixels.
    const pixelRatio = (!process.env.IS_IOS && window.devicePixelRatio) || 1
    const basePixels = Math.round(exactWidth * pixelRatio)
    if (!(basePixels > 0)) return
    const pixels = Math.max(1, Math.round(basePixels * 100 / scale))
    // Android rounds the layout width down, so never write less than the whole pixels.
    const width = Math.ceil(pixels / pixelRatio * 1000) / 1000
    const zoom = basePixels / pixels
    const content = `width=${width}, initial-scale=${zoom}, user-scalable=no, viewport-fit=cover`
    if (content === lastContent) return
    lastContent = content
    document.documentElement.style.setProperty('--capacitor-ui-scale', String(zoom))
    viewport.setAttribute('content', content)
  }

  window.addEventListener('resize', apply)
  window.visualViewport?.addEventListener('resize', apply)
  const onAndroidPictureInPicture = event => {
    if (androidPictureInPicture && !event.active && Number.isFinite(event.windowWidth) && event.windowWidth > 0 &&
        Math.abs(window.outerWidth - event.windowWidth) > 1) {
      androidReturnWidth = event.windowWidth
      androidPipWindowWidth = window.outerWidth
    } else if (event.active || Math.abs(window.outerWidth - event.windowWidth) <= 1) {
      androidReturnWidth = null
    }
    androidPictureInPicture = event.active === true
    // App restores the body class in another listener for this same event.
    queueMicrotask(apply)
  }
  window.addEventListener('opentubex:android-pip', onAndroidPictureInPicture)

  return {
    setScale(value) {
      scale = Number.isFinite(value)
        ? Math.min(CAPACITOR_UI_SCALE_MAX, Math.max(CAPACITOR_UI_SCALE_MIN, value))
        : 100
      apply()
    },
    dispose() {
      window.removeEventListener('resize', apply)
      window.visualViewport?.removeEventListener('resize', apply)
      window.removeEventListener('opentubex:android-pip', onAndroidPictureInPicture)
    },
  }
}
