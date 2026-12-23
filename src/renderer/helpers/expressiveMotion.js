// The Material 3 Expressive shapes and springs of themes.css, for animations
// that run through the Web Animations API.

// The 9-sided cookie's innermost points lie 42% of its size from its center;
// the margin covers the edges between them.
export const COOKIE_INNER_RADIUS = 0.4

/**
 * @param {string} polygon a polygon() with percentages
 * @returns {number[][]} its points around the center of a shape of size 1
 */
export function parseShape(polygon) {
  return [...polygon.matchAll(/(-?[\d.]+)%\s+(-?[\d.]+)%/g)]
    .map(([, x, y]) => [Number(x) / 100 - 0.5, Number(y) / 100 - 0.5])
}

/**
 * Reads one of the app's springs, a duration followed by a linear() easing.
 * @param {string} name e.g. `--motion-fast-spatial`
 * @param {number} fallbackDuration in milliseconds
 */
export function readMotion(name, fallbackDuration) {
  const motion = getComputedStyle(document.body).getPropertyValue(name).trim()
  // The production CSS minifier writes 350ms as .35s.
  const time = motion.split(' ', 1)[0]
  const easing = motion.slice(motion.indexOf(' ') + 1)
  return {
    duration: Number.parseFloat(time) * (time.endsWith('ms') ? 1 : 1000) || fallbackDuration,
    // WebViews before Chromium 113 lack linear().
    easing: CSS.supports('transition-timing-function', easing) ? easing : 'ease-out',
  }
}
