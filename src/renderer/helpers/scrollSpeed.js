export const DEFAULT_SCROLL_SPEED = 100
export const MIN_SCROLL_SPEED = 25
export const MAX_SCROLL_SPEED = 300
export const SCROLL_SPEED_STEP = 5

const CONTAINED_OVERSCROLL = new Set(['contain', 'none'])
const CLIPPED_OVERFLOW = new Set(['hidden', 'clip'])
/** Wheel events that reached the boundary an animated scroll is heading to. */
const pendingBoundaryEvents = new WeakSet()
/** Wheel events canceled at a contained boundary, where nothing scrolled. */
const containedBoundaryEvents = new WeakSet()
/** @type {Set<() => void>} stops of the handlers' animations */
const animationStops = new Set()
const MODIFIER_KEYS = new Set(['Alt', 'Control', 'Meta', 'Shift'])

/**
 * @param {unknown} value percentage of the browser's default wheel distance
 * @returns {number}
 */
export function normalizeScrollSpeed(value) {
  const speed = typeof value === 'number' ? value : Number.parseFloat(value)
  return Number.isFinite(speed) && speed > 0
    ? Math.min(Math.max(speed, MIN_SCROLL_SPEED), MAX_SCROLL_SPEED)
    : DEFAULT_SCROLL_SPEED
}

// A mouse wheel notch is 120 device pixels, at least this many CSS pixels at
// the largest UI scale of 300%. Smaller deltas come from touchpads and
// high-resolution wheels, which scroll a few pixels per event and need no
// animation.
const MIN_ANIMATED_WHEEL_DELTA = 40

// Firefox's wheel scrolling physics as Zen Browser tunes them: a critically
// damped spring pulls the scroll offset toward its destination, and each notch
// moves the destination without resetting the speed, so fast wheeling glides.
const SPRING_FREQUENCY = Math.sqrt(600)
// Below these, in pixels and pixels per second, the animation ends.
const SETTLE_DISTANCE = 0.5
const SETTLE_VELOCITY = 10

/**
 * Animates wheel or key scrolling of one element. It moves the element by
 * relative steps each frame, so scroll anchoring, which shifts the offset when content
 * above the viewport changes size, as in windowed feeds, shifts the remaining
 * scroll along with it. Chromium does not adjust its smooth scrolls for that.
 *
 * @param {HTMLElement} element
 */
export function createScrollAnimation(element) {
  const axes = {
    x: { remaining: 0, velocity: 0, carry: 0 },
    y: { remaining: 0, velocity: 0, carry: 0 }
  }
  let frame = null
  let lastTime = 0

  const offset = axis => axis === 'x' ? element.scrollLeft : element.scrollTop

  function stop() {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    for (const state of Object.values(axes)) {
      state.remaining = 0
      state.velocity = 0
      state.carry = 0
    }
  }

  function step() {
    frame = null
    if (!element.isConnected) {
      stop()
      return
    }

    const time = performance.now()
    const elapsed = Math.max(0, time - lastTime) / 1000
    lastTime = time
    for (const axis of /** @type {const} */ (['x', 'y'])) {
      const state = axes[axis]
      if (state.remaining === 0 && state.velocity === 0) continue

      // The spring's closed form, for the displacement from the destination
      const displacement = -state.remaining
      const slope = state.velocity + SPRING_FREQUENCY * displacement
      const decay = Math.exp(-SPRING_FREQUENCY * elapsed)
      let nextRemaining = -(displacement + slope * elapsed) * decay
      let velocity = (slope - SPRING_FREQUENCY * (displacement + slope * elapsed)) * decay
      if (Math.abs(nextRemaining) < SETTLE_DISTANCE && Math.abs(velocity) < SETTLE_VELOCITY) {
        nextRemaining = 0
        velocity = 0
      }

      // Scroll offsets snap to device pixels, so the rest carries over.
      const distance = state.remaining - nextRemaining + state.carry
      const before = offset(axis)
      element.scrollBy({ behavior: 'instant', [axis === 'x' ? 'left' : 'top']: distance })
      const moved = offset(axis) - before
      if (Math.abs(distance) >= 2 && moved === 0) {
        // A boundary, or something else holds the offset.
        state.remaining = 0
        state.velocity = 0
        state.carry = 0
        continue
      }
      state.remaining = nextRemaining
      state.velocity = velocity
      state.carry = nextRemaining === 0 && velocity === 0 ? 0 : distance - moved
    }

    if (Object.values(axes).some(state => state.remaining !== 0 || state.velocity !== 0)) {
      frame = requestAnimationFrame(step)
    }
  }

  return {
    stop,
    /** @param {'x' | 'y'} axis */
    remaining: axis => axes[axis].remaining,
    /** @param {'x' | 'y'} axis */
    isActive: axis => axes[axis].remaining !== 0 || axes[axis].velocity !== 0,
    /**
     * Moves the destination to `remaining` from the current offset.
     * @param {'x' | 'y'} axis
     * @param {number} remaining
     */
    setRemaining(axis, remaining) {
      const state = axes[axis]
      state.remaining = remaining
      // Like Firefox, keep the speed below what the spring could build up
      // from rest, which would overshoot the destination.
      const limit = SPRING_FREQUENCY * Math.abs(remaining)
      state.velocity = Math.min(Math.max(state.velocity, -limit), limit)
      if (frame === null) {
        lastTime = performance.now()
        frame = requestAnimationFrame(step)
      }
    }
  }
}

/**
 * Applies the configured speed to one scrolling element and animates its mouse
 * wheel notches. Register this on every scroll container with overlay
 * scrollbars so native event bubbling can hand input from a nested boundary to
 * its parent.
 *
 * @param {HTMLElement} element
 * @param {() => number} getScrollSpeed
 * @param {object} [options]
 * @param {() => boolean} [options.smoothScrolling] whether to animate notches
 * @returns {() => void} removes the listener
 */
export function addScrollSpeedHandler(element, getScrollSpeed, { smoothScrolling = () => true } = {}) {
  const animation = createScrollAnimation(element)
  // Scroll offsets snap to device pixels, so slow speeds carry the rest of
  // each instant scroll over to the next.
  const carry = { x: 0, y: 0 }

  const handleWheel = (event) => {
    // Chromium makes the rest of a wheel sequence uncancelable once it has
    // scrolled its start natively.
    if (event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey) {
      return
    }

    const speed = normalizeScrollSpeed(getScrollSpeed())
    if (speed === DEFAULT_SCROLL_SPEED) {
      return
    }

    const wheel = getPrimaryWheelMovement(event)
    if (wheel.delta === 0) {
      return
    }

    const pixels = wheelDeltaInPixels(event, element, wheel.axis, wheel.delta)
    const pending = animation.isActive(wheel.axis)
    const smooth = pending || Math.abs(pixels) >= MIN_ANIMATED_WHEEL_DELTA
    if (hasNativeScrollerBetween(event.target, element, wheel.axis, wheel.delta)) {
      animation.stop()
      return
    }

    const style = getComputedStyle(element)
    if (!isUserScrollable(element, style, wheel.axis)) {
      // Scrolling from here would move a page or container that is locked.
      return
    }

    const position = wheel.axis === 'x' ? element.scrollLeft : element.scrollTop
    const range = wheel.axis === 'x'
      ? element.scrollWidth - element.clientWidth
      : element.scrollHeight - element.clientHeight
    // Right-to-left elements start at 0 and scroll to negative offsets.
    const isRtl = wheel.axis === 'x' && style.direction === 'rtl'
    const minimum = isRtl ? -range : 0
    const maximum = isRtl ? 0 : range
    const target = Math.min(
      Math.max(position + animation.remaining(wheel.axis), minimum),
      maximum
    )

    if (!canMoveScrollTarget(target, minimum, maximum, wheel.delta)) {
      if (hasContainedOverscroll(style, wheel.axis)) {
        // The default scroll is canceled at a contained boundary. Parent
        // handlers see defaultPrevented and leave the page in place.
        event.preventDefault()
        containedBoundaryEvents.add(event)
      } else if (pending) {
        // Parents may take the input. If none does, a native scroll would
        // compete with the animation toward the boundary.
        pendingBoundaryEvents.add(event)
      }
      return
    }

    event.preventDefault()
    const destination = Math.min(
      Math.max(target + pixels * speed / DEFAULT_SCROLL_SPEED, minimum),
      maximum
    )
    if (smooth && smoothScrolling()) {
      carry[wheel.axis] = 0
      animation.setRemaining(wheel.axis, destination - position)
    } else {
      // Touchpads follow the fingers.
      animation.stop()
      const distance = destination - position + carry[wheel.axis]
      element.scrollBy({
        behavior: 'instant',
        [wheel.axis === 'x' ? 'left' : 'top']: distance
      })
      const rest = distance - ((wheel.axis === 'x' ? element.scrollLeft : element.scrollTop) - position)
      carry[wheel.axis] = Math.abs(rest) < 1 ? rest : 0
    }
  }

  const view = element.ownerDocument?.defaultView
  element.addEventListener('wheel', handleWheel, { passive: false })
  if (view && animationStops.size === 0) {
    view.addEventListener('wheel', cancelPendingBoundaryEvent, { passive: false })
    view.addEventListener('pointerdown', stopAnimations, { capture: true, passive: true })
    view.addEventListener('keydown', stopAnimationsForKey, { capture: true, passive: true })
  }
  animationStops.add(animation.stop)
  return () => {
    animation.stop()
    element.removeEventListener('wheel', handleWheel)
    animationStops.delete(animation.stop)
    if (view && animationStops.size === 0) {
      view.removeEventListener('wheel', cancelPendingBoundaryEvent)
      view.removeEventListener('pointerdown', stopAnimations, { capture: true })
      view.removeEventListener('keydown', stopAnimationsForKey, { capture: true })
    }
  }
}

/**
 * Whether the event was canceled only to keep a scroller's parents still at its
 * boundary, so a gesture that needs no scrolling can still use it.
 * @param {WheelEvent} event
 */
export function isContainedBoundaryEvent(event) {
  return containedBoundaryEvents.has(event)
}

/** @param {WheelEvent} event */
function cancelPendingBoundaryEvent(event) {
  if (!event.defaultPrevented && pendingBoundaryEvents.has(event)) {
    event.preventDefault()
  }
}

// Clicks and keys, such as grabbing a scrollbar, a Scroll to Bottom button, or
// a link to another page, take over from the wheel, like they stop native
// smooth scrolls. The animation would otherwise move the page they scrolled.
function stopAnimations() {
  for (const stop of animationStops) stop()
}

/** @param {KeyboardEvent} event */
function stopAnimationsForKey(event) {
  if (!MODIFIER_KEYS.has(event.key)) stopAnimations()
}

/**
 * Whether a scroller without this handler, such as a text area, sits between
 * the wheel's target and the element and can still scroll that way, or
 * contains its overscroll. The browser handles the input natively.
 *
 * @param {EventTarget | null} target
 * @param {HTMLElement} element
 * @param {'x' | 'y'} axis
 * @param {number} delta
 */
function hasNativeScrollerBetween(target, element, axis, delta) {
  // Element nodes are type 1.
  for (let node = /** @type {Element | null} */ (target); node?.nodeType === 1 && node !== element; node = node.parentElement) {
    // Overlay scrollbar viewports run this handler themselves and have
    // already passed the event on.
    if (node.hasAttribute('data-overlayscrollbars-viewport')) continue

    const size = axis === 'x' ? node.clientWidth : node.clientHeight
    const range = (axis === 'x' ? node.scrollWidth : node.scrollHeight) - size
    if (size === 0) continue

    const style = getComputedStyle(node)
    const overflow = axis === 'x' ? style.overflowX : style.overflowY
    // A clipped surface, such as the Settings window, holds the page still.
    if (overflow === 'hidden' && hasContainedOverscroll(style, axis)) return true
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    // Containment also applies to scroll containers with nothing to scroll.
    if (range < 1) {
      if (hasContainedOverscroll(style, axis)) return true
      continue
    }

    const position = Math.abs(axis === 'x' ? node.scrollLeft : node.scrollTop)
    // Right-to-left offsets are negative, so they grow away from the start.
    const forward = axis === 'x' && style.direction === 'rtl' ? delta < 0 : delta > 0
    // At a contained boundary, the browser keeps the input from its parents.
    if ((forward ? position < range - 1 : position > 1) || hasContainedOverscroll(style, axis)) return true
  }
  return false
}

/**
 * Uses the dominant wheel axis, matching how the app's other wheel-controlled
 * interfaces interpret diagonal touchpad gestures.
 *
 * @param {WheelEvent} event
 * @returns {{ axis: 'x' | 'y', delta: number }}
 */
function getPrimaryWheelMovement(event) {
  const deltaX = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX
  const deltaY = event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY
  return Math.abs(deltaX) > Math.abs(deltaY)
    ? { axis: 'x', delta: deltaX }
    : { axis: 'y', delta: deltaY }
}

/**
 * @param {CSSStyleDeclaration} style
 * @param {'x' | 'y'} axis
 * @returns {boolean}
 */
function hasContainedOverscroll(style, axis) {
  const overscrollBehavior = axis === 'x'
    ? style.overscrollBehaviorX
    : style.overscrollBehaviorY
  return CONTAINED_OVERSCROLL.has(overscrollBehavior)
}

/**
 * Whether users can scroll the element along the axis. While the root's
 * overflow is visible, the page uses the body's.
 *
 * @param {HTMLElement} element
 * @param {CSSStyleDeclaration} style
 * @param {'x' | 'y'} axis
 * @returns {boolean}
 */
function isUserScrollable(element, style, axis) {
  const property = axis === 'x' ? 'overflowX' : 'overflowY'
  let overflow = style[property]
  const document = element.ownerDocument
  if (overflow === 'visible' && element === document?.scrollingElement && document.body) {
    overflow = getComputedStyle(document.body)[property]
  }
  return !CLIPPED_OVERFLOW.has(overflow)
}

/**
 * @param {number} target
 * @param {number} minimum
 * @param {number} maximum
 * @param {number} delta
 */
function canMoveScrollTarget(target, minimum, maximum, delta) {
  return maximum > minimum && (delta < 0 ? target > minimum : target < maximum)
}

/**
 * @param {WheelEvent} event
 * @param {HTMLElement} element
 * @param {'x' | 'y'} axis
 * @param {number} delta
 */
function wheelDeltaInPixels(event, element, axis, delta) {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
    return delta * (Number.isFinite(lineHeight) ? lineHeight : 16)
  }

  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return delta * (axis === 'x' ? element.clientWidth : element.clientHeight)
  }

  return delta
}
