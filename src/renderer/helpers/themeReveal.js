import { applyAnimationSpeed } from './animationSpeed'
import { COOKIE_INNER_RADIUS, parseShape, readMotion } from './expressiveMotion'
import { isReducedMotionEnabled } from './reducedMotion'

const COLOR_PROPERTY = /color|background|shadow|fill|stroke/

/** @type {ViewTransition | null} */
let activeReveal = null

/**
 * Applies a theme and reveals it through the app's 9-sided cookie, which grows
 * from the control that chose it over a snapshot of the old theme.
 * @param {() => void} apply
 * @returns {Promise<void>} resolves once the theme is applied and the reveal's
 * first frame is on its way, so that work done then does not hold it back
 */
export async function revealTheme(apply) {
  if (typeof document.startViewTransition !== 'function' || document.hidden || isReducedMotionEnabled()) {
    apply()
    return
  }

  const origin = getRevealOrigin()
  const root = document.documentElement
  root.classList.add('themeRevealActive')
  const reveal = document.startViewTransition(() => {
    apply()
    finishColorTransitions()
  })
  activeReveal = reveal
  /** @type {Animation | null} */
  let animation = null
  const cleanup = () => {
    // It would otherwise go on in a newer reveal, on the same pseudo-element.
    animation?.cancel()
    if (activeReveal !== reveal) return
    activeReveal = null
    root.classList.remove('themeRevealActive')
  }
  reveal.finished.then(cleanup, cleanup)
  // A newer transition, or the page becoming hidden, skips the animation. So
  // does an engine that can't animate it, which shows the new theme at once.
  await reveal.ready.then(() => { animation = growReveal(origin) }).catch(() => {})
  await reveal.updateCallbackDone
  await Promise.race([
    reveal.finished,
    new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve))),
  ])
}

/** The center of the control that the user just used, or else of the window. */
function getRevealOrigin() {
  const control = navigator.userActivation?.isActive ? document.activeElement : null
  const bounds = control && control !== document.body ? control.getBoundingClientRect() : null
  if (!bounds?.width || !bounds.height) return { x: innerWidth / 2, y: innerHeight / 2 }
  return {
    x: Math.min(Math.max(bounds.x + bounds.width / 2, 0), innerWidth),
    y: Math.min(Math.max(bounds.y + bounds.height / 2, 0), innerHeight),
  }
}

/**
 * Many elements fade their own colors, at different speeds. Under the reveal
 * that only shows as a late color change, and it restyles and repaints them
 * every frame.
 */
function finishColorTransitions() {
  // An element whose inherited color jumps can start a transition of its own.
  for (let pass = 0; pass < 4; pass++) {
    const fades = document.getAnimations().filter(animation =>
      animation instanceof CSSTransition && COLOR_PROPERTY.test(animation.transitionProperty))
    if (fades.length === 0) return
    for (const fade of fades) fade.finish()
  }
}

/**
 * The part of a spring until it first reaches its target. The rest would only
 * move the reveal's edge beyond the window, which takes no clicks meanwhile.
 * @param {{ duration: number, easing: string }} motion
 */
function untilTarget({ duration, easing }) {
  const progress = easing.startsWith('linear(') ? easing.match(/[\d.]+/g)?.map(Number) ?? [] : []
  const end = progress.findIndex(value => value >= 1)
  if (end < 1) return { duration, easing }
  return { duration: duration * end / (progress.length - 1), easing: `linear(${progress.slice(0, end + 1).join(', ')})` }
}

/** @param {{ x: number, y: number }} origin */
function growReveal({ x, y }) {
  const points = parseShape(getComputedStyle(document.body).getPropertyValue('--shape-cookie-9'))
  // Grow until even the innermost points pass the farthest corner.
  const size = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) / COOKIE_INNER_RADIUS
  // Curves around the points, as straight edges between them show at this size.
  /** @param {number} scale */
  const clip = scale => {
    const corners = points.map(([pointX, pointY]) => [x + pointX * scale, y + pointY * scale])
    const curves = corners.map(([cornerX, cornerY], index) => {
      const [nextX, nextY] = corners[(index + 1) % corners.length]
      return `${cornerX.toFixed(1)} ${cornerY.toFixed(1)} ${((cornerX + nextX) / 2).toFixed(1)} ${((cornerY + nextY) / 2).toFixed(1)}`
    })
    const start = curves[curves.length - 1].split(' ').slice(2).join(' ')
    return `path("M${start}Q${curves.join('Q')}Z")`
  }
  // Chromium runs clip-path animations on the compositor, so the reveal keeps
  // growing while the page is busy.
  return applyAnimationSpeed(document.documentElement.animate({ clipPath: [clip(0), clip(size)] }, {
    ...untilTarget(readMotion('--motion-default-spatial', 450)),
    pseudoElement: '::view-transition-new(root)',
  }))
}
