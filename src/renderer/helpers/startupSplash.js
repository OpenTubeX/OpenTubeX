// Matches --motion-fast-spatial, which the reveal uses when it is available.
export const STARTUP_REVEAL_DURATION_MS = 350

// The 9-sided cookie's innermost points lie 42% of its size from its center;
// the margin covers the edges between them.
const COOKIE_INNER_RADIUS = 0.4

// After first reaching its target, the spring swings back to just below it
// before it settles. The margin above keeps the window uncovered meanwhile, so
// a frame that comes late still finds the reveal done.
const UNCOVERED_PROGRESS = 0.99

// The settings load after the splash's first paint. Cache only its appearance
// so the next launch can paint it before loading the renderer.
export function cacheStartupAppearance(appearance) {
  try {
    localStorage.setItem('opentubex-startup-appearance', JSON.stringify(appearance))
  } catch {
    // Startup still works when WebView storage is unavailable.
  }
}

// Hide Startup Splash removes the splash before the renderer runs. Deferred
// work still waits until the app's data is ready, when it would have revealed.
let hiddenSplashRevealed = false
const waitsForHiddenSplash = () => !hiddenSplashRevealed &&
  document.documentElement.hasAttribute('data-hide-startup-splash')

export function isStartupRevealPending() {
  return !!document.getElementById('startup-splash') || waitsForHiddenSplash()
}

/**
 * Runs a callback once the startup splash has revealed the app, or right away
 * when it has already.
 * @param {() => void} callback
 */
export function whenStartupSplashHidden(callback) {
  if (isStartupRevealPending()) {
    document.addEventListener('startup-splash-hidden', () => {
      // Desktop reads its library before the splash leaves and runs the rest
      // right away.
      if (!process.env.IS_CAPACITOR) {
        callback()
        return
      }
      // Yield two frames so the first uncovered paints land before deferred
      // library hydration and background monitors contend for the main thread.
      // A hidden page paints no frames, so it runs the callback right away.
      let started = false
      const start = () => {
        if (started) return
        started = true
        document.removeEventListener('visibilitychange', startWhenHidden)
        setTimeout(callback, 0)
      }
      const startWhenHidden = () => {
        if (document.hidden) start()
      }
      if (document.hidden) {
        start()
        return
      }
      document.addEventListener('visibilitychange', startWhenHidden)
      requestAnimationFrame(() => requestAnimationFrame(start))
    }, { once: true })
  } else {
    callback()
  }
}

export function revealStartupSplash() {
  const splash = document.getElementById('startup-splash')
  if (!splash) {
    if (waitsForHiddenSplash()) {
      hiddenSplashRevealed = true
      document.dispatchEvent(new Event('startup-splash-hidden'))
    }
    return
  }
  if (splash.dataset.revealing) return
  splash.dataset.revealing = 'true'
  splash.setAttribute('aria-busy', 'false')

  let timeout
  let frame = 0
  const finish = () => {
    if (!splash.isConnected) return
    clearTimeout(timeout)
    cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    splash.remove()
    document.getElementById('app')?.removeAttribute('inert')
    document.dispatchEvent(new Event('startup-splash-hidden'))
  }
  const onVisibilityChange = () => {
    if (document.hidden) finish()
  }
  if (document.hidden || document.documentElement.dataset.reducedMotion === 'reduce') {
    finish()
    return
  }

  try {
    const shape = splash.querySelector('.startupShape')
    const bounds = splash.getBoundingClientRect()
    // The app's spring, as a duration followed by a linear() easing.
    const motion = getComputedStyle(document.body).getPropertyValue('--motion-fast-spatial').trim()
    // The production CSS minifier writes 350ms as .35s.
    const time = motion.split(' ', 1)[0]
    const duration = Number.parseFloat(time) * (time.endsWith('ms') ? 1 : 1000) || STARTUP_REVEAL_DURATION_MS
    const easing = motion.slice(motion.indexOf(' ') + 1) || 'ease-out'
    const progress = splash.querySelector('.startupProgress')
    progress.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' })

    let reveal
    const cookie = [...getComputedStyle(splash).getPropertyValue('--splash-cookie')
      .matchAll(/(-?[\d.]+)%\s+(-?[\d.]+)%/g)].map(([, x, y]) => [x / 100 - 0.5, y / 100 - 0.5])
    if (cookie.length > 2 && CSS.supports('clip-path', 'path(evenodd, "M0 0")')) {
      // The hole and the logo share the splash's center. Grow the hole until
      // even its innermost points pass the corners.
      const size = Math.hypot(bounds.width, bounds.height) / 2 / COOKIE_INNER_RADIUS
      const centerX = bounds.width / 2
      const centerY = bounds.height / 2
      // The outer edge leaves room for the window to grow during the reveal.
      const outer = `M${-size} ${-size}H${bounds.width + size}V${bounds.height + size}H${-size}Z`
      const clip = holeSize => `path(evenodd, "${outer}M${cookie.map(([x, y]) =>
        `${(centerX + x * holeSize).toFixed(1)} ${(centerY + y * holeSize).toFixed(1)}`).join('L')}Z")`
      // Chromium runs clip-path animations on the compositor, so the hole keeps
      // growing while the app's first render holds the main thread. A mask
      // animation stalled there while the logo faded, leaving an empty splash.
      reveal = splash.animate([{ clipPath: clip(0) }, { clipPath: clip(size) }], { duration, easing, fill: 'forwards' })
      // The tonal cookie leads the hole's edge and fades as the app shows.
      shape.animate([{ scale: 1 }, { scale: size / shape.offsetWidth }], { duration, easing, fill: 'forwards' })
      shape.animate([{ opacity: 1 }, { opacity: 0 }], { duration: duration * 0.4, easing: 'ease-out', fill: 'forwards' })
    } else {
      reveal = splash.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, easing: 'ease-out', fill: 'forwards' })
    }
    // The window is uncovered once the spring first reaches its target, less
    // than a third of the way through. Release the app then instead of waiting
    // out the overshoot, which only moves the hole's edge beyond the window.
    const uncovered = () => {
      if (reveal.effect.getComputedTiming().progress >= UNCOVERED_PROGRESS) finish()
      else frame = requestAnimationFrame(uncovered)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    timeout = setTimeout(finish, duration + 100)
    frame = requestAnimationFrame(uncovered)
    reveal.finished.then(finish, finish)
  } catch {
    // The ready app must never wait for a failed reveal.
    finish()
  }
}
