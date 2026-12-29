const DEFAULT_ANIMATION_SPEED = 100
const MIN_ANIMATION_SPEED = 25
const MAX_ANIMATION_SPEED = 200

let animationPlaybackRate = 1

/**
 * Applies the configured playback rate to animations which are currently
 * attached to the document.
 */
function updateActiveAnimations() {
  document.getAnimations({ subtree: true })
    .filter(animation => !isAnimationSpeedManaged(animation.effect?.target))
    .forEach(animation => {
      applyAnimationSpeed(animation)
    })
}

/**
 * Some animations already incorporate the configured speed in their duration
 * or visualize a separate wall-clock timer, so their playback rate must stay
 * unchanged.
 *
 * @param {EventTarget | null | undefined} target
 * @returns {boolean}
 */
function isAnimationSpeedManaged(target) {
  return target instanceof Element && (
    // A leaving card can carry the move class too, but its fade has a fixed duration.
    target.matches('.feed-enter-active, .feed-move:not(.feed-leave-active)') ||
    target.closest('[data-animation-speed-managed], .timeout-indicator, .timeout-indicator-clip') !== null
  )
}

function updateTargetAnimations(event) {
  // CSS already runs at this rate. Avoid querying animations (and flushing
  // pending styles) for every hover transition at the default setting.
  if (animationPlaybackRate === 1) { return }

  queueMicrotask(() => {
    if (isAnimationSpeedManaged(event.target)) { return }
    if (!(event.target instanceof Element)) { return }

    // Pseudo-element animations require subtree inclusion; leave children alone.
    event.target.getAnimations({ subtree: Boolean(event.pseudoElement) })
      .filter(animation => !event.pseudoElement || animation.effect?.target === event.target)
      .forEach(animation => {
        applyAnimationSpeed(animation)
      })
  })
}

document.addEventListener('animationstart', updateTargetAnimations, true)
document.addEventListener('transitionrun', updateTargetAnimations, true)

/**
 * @param {number} value percentage of the default animation speed
 */
export function setAnimationSpeed(value) {
  animationPlaybackRate = getAnimationSpeedMultiplier(value)
  updateActiveAnimations()
}

/**
 * @param {number} value percentage of the default animation speed
 * @returns {number}
 */
export function getAnimationSpeedMultiplier(value) {
  const speed = Number.isFinite(value) && value > 0
    ? Math.min(Math.max(value, MIN_ANIMATION_SPEED), MAX_ANIMATION_SPEED)
    : DEFAULT_ANIMATION_SPEED

  return speed / DEFAULT_ANIMATION_SPEED
}

/**
 * Applies the configured speed to an animation created through the Web
 * Animations API and returns it for convenient assignment.
 *
 * @param {Animation} animation
 * @returns {Animation}
 */
export function applyAnimationSpeed(animation) {
  // Scroll-linked animations represent position, not elapsed time. Rescaling
  // them makes scrollbar thumbs drift away from the actual scroll offset.
  if (typeof ScrollTimeline !== 'undefined' && animation.timeline instanceof ScrollTimeline) {
    return animation
  }

  animation.updatePlaybackRate(animationPlaybackRate)
  return animation
}

/**
 * Completes a Vue transition hook once the element's CSS transitions finish.
 * Vue would derive their end from their declared durations, which the
 * animation-speed setting no longer matches.
 * @param {Element} element
 * @param {() => void} done
 */
export async function finishTransition(element, done) {
  // Vue starts the transitions two frames after calling the hook; queue these
  // frames after its own, which it requests once the hook returns.
  await Promise.resolve()
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
  done()
}
