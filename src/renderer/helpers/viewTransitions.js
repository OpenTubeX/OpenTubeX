import { nextTick } from 'vue'

import { applyAnimationSpeed } from './animationSpeed'
import { isReducedMotionEnabled } from './reducedMotion'
import { isRendered } from './rendered'

export const VIDEO_MORPH_NAME = 'video-morph'
// Long enough to load a route's code from disk while the app is busy, and
// short enough that a stalled request does not hold the navigation back.
const MORPH_DESTINATION_LOAD_TIMEOUT_MS = 500

/** @type {HTMLElement | null} */
let morphSourceElement = null
let navigationRequestedAt = 0
let shortMorphRequested = false
let morphRequestId = 0

/**
 * Request that the next router navigation runs inside a View Transition,
 * morphing the clicked thumbnail into the watch page's player area.
 * No-op when the browser doesn't support the View Transitions API.
 *
 * @param {EventTarget | null} linkElement the clicked watch page link
 * @param {object} [options]
 * @param {boolean} [options.isShort] whether the destination uses the Shorts layout
 * @param {boolean} [options.allowVisiblePlayer] whether the source can be beside the current player
 */
export function requestWatchPageViewTransition(linkElement, { isShort, allowVisiblePlayer = false } = {}) {
  if (typeof document.startViewTransition !== 'function' || isReducedMotionEnabled()) {
    return
  }

  // An earlier request that was never consumed (a cancelled or same-route
  // navigation) must not keep the shared name: a duplicate aborts the morph.
  clearMorphSourceName()
  morphRequestId++
  navigationRequestedAt = Date.now()
  const link = linkElement instanceof HTMLElement
    ? linkElement.closest('a')
    : null
  const href = link?.getAttribute('href') ?? ''
  shortMorphRequested = typeof isShort === 'boolean'
    ? isShort
    : href.includes('short=true') || href.includes('/shorts/')

  if (!(linkElement instanceof HTMLElement)) {
    return
  }

  const thumbnail = findThumbnail(linkElement)

  // Players in background tabs don't count because the contents they hide
  // aren't captured, nor do the transparent neighbor tabs kept laid out for
  // page swipes, which TabContent excludes from the shared name. Checking
  // visibility first keeps from laying out a background tab.
  // Recommendations explicitly allow a visible player: its name is assigned
  // only after the old thumbnail snapshot.
  const hasVisiblePlayer = !allowVisiblePlayer && Array.from(document.querySelectorAll('.videoPlayer'))
    .some((el) => isRendered(el) && el.offsetParent !== null && !el.closest('.pageSwipePrewarm'))

  if (thumbnail instanceof HTMLElement && !hasVisiblePlayer) {
    morphSourceElement = thumbnail
    thumbnail.style.viewTransitionName = VIDEO_MORPH_NAME
  }
}

/**
 * Opens a tab and morphs what the user opened it from into the new tab in the
 * tab bar: a video's thumbnail, an image in the clicked element such as a
 * channel avatar or a notification's thumbnail, or else the element's box.
 *
 * @template T
 * @param {EventTarget | null} element the clicked link, button or card
 * @param {() => Promise<T>} createTab creates the tab and resolves with it
 * @returns {Promise<T>} the tab creation
 */
export function morphIntoNewTab(element, createTab) {
  const source = isReducedMotionEnabled() ? null : captureNewTabMorphSource(element)
  // Capture only the source geometry. Document View Transitions delay creation
  // until the old snapshot and freeze rendering while the new tab mounts.
  const creation = createTab()
  if (source) {
    Promise.resolve(creation)
      .then(tab => tab?.id ? animateIntoNewTab(source, tab.id) : undefined, () => {})
      .catch(error => console.error('Failed to morph into the new tab:', error))
  }
  return creation
}

/** @param {EventTarget | null} element */
function captureNewTabMorphSource(element) {
  if (!(element instanceof HTMLElement)) return null

  // A card's or channel row's title links to the same page as its thumbnail or
  // avatar, which morphs instead.
  const container = element instanceof HTMLAnchorElement
    ? Array.from(element.closest('.ft-list-item, .channel')?.querySelectorAll('a[href]') ?? [])
      .find(link => link.href === element.href && link.querySelector('.thumbnailImage, img')) ?? element
    : element
  // A video card's thumbnail morphs as a box while it still shows a loading shimmer.
  const box = (container.querySelector('.thumbnailImage') && findThumbnail(container)) ||
    Array.from(container.querySelectorAll('img')).find(isShownImage) ||
    container
  const rect = box.getBoundingClientRect()
  if (!rect.width || !rect.height) return null

  const style = getComputedStyle(box)
  return {
    rect,
    image: box instanceof HTMLImageElement && isShownImage(box) ? box.currentSrc || box.src : null,
    objectFit: style.objectFit,
    borderRadius: getVisibleBorderRadius(box, style),
    // Blurred thumbnails must stay blurred.
    filter: style.filter
  }
}

/**
 * The corners the box shows, which for an image are often those of a wrapper
 * of the same size that clips it.
 * @param {HTMLElement} box
 * @param {CSSStyleDeclaration} style its computed style
 */
function getVisibleBorderRadius(box, style) {
  const rect = box.getBoundingClientRect()
  for (let element = box; element; element = element.parentElement) {
    const elementStyle = element === box ? style : getComputedStyle(element)
    if (element !== box) {
      const wrapper = element.getBoundingClientRect()
      // A larger ancestor rounds corners the box does not reach.
      if (Math.abs(wrapper.width - rect.width) > 1 || Math.abs(wrapper.height - rect.height) > 1) break
      if (elementStyle.overflow === 'visible') continue
    }
    if (elementStyle.borderRadius !== '0px') return elementStyle.borderRadius
  }
  return '0px'
}

/** @param {HTMLImageElement} image */
function isShownImage(image) {
  // FtRetryImage keeps an image that is still loading as a hidden 1px box.
  return image.complete && image.naturalWidth > 0 && image.offsetWidth > 1 && image.offsetHeight > 1
}

/**
 * @param {NonNullable<ReturnType<typeof captureNewTabMorphSource>>} source
 * @param {string} tabId
 */
async function animateIntoNewTab(source, tabId) {
  await nextTick()
  const target = await waitForNewTabTarget(tabId)
  const destination = target?.getBoundingClientRect()
  if (!destination?.width || !destination.height) return

  const { rect } = source
  let morph
  if (source.image) {
    morph = document.createElement('img')
    morph.src = source.image
    morph.alt = ''
    morph.style.objectFit = source.objectFit
  } else {
    morph = document.createElement('div')
    morph.classList.add('newTabMorphBox')
  }
  morph.classList.add('newTabMorph')
  morph.setAttribute('aria-hidden', 'true')
  Object.assign(morph.style, {
    left: `${rect.x}px`,
    top: `${rect.y}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    filter: source.filter
  })
  if (source.borderRadius !== '0px') morph.style.borderRadius = source.borderRadius
  document.body.append(morph)
  const animation = applyAnimationSpeed(morph.animate([
    { transform: 'none', opacity: 1 },
    {
      transform: `translate(${destination.x - rect.x}px, ${destination.y - rect.y}px) scale(${destination.width / rect.width}, ${destination.height / rect.height})`,
      opacity: 0
    }
  ], { duration: 300, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' }))
  animation.finished.then(() => morph.remove(), () => morph.remove())
}

/** @param {string} tabId */
function waitForNewTabTarget(tabId) {
  const selector = `.tab[data-tab-id="${CSS.escape(tabId)}"]`
  const target = document.querySelector(selector)
  if (target) return Promise.resolve(target)

  // The creation reply can arrive before the renderer receives its tab state.
  return new Promise(resolve => {
    const finish = (target) => {
      clearTimeout(timer)
      observer.disconnect()
      resolve(target)
    }
    const observer = new MutationObserver(() => {
      const target = document.querySelector(selector)
      if (target) finish(target)
    })
    const timer = setTimeout(() => finish(null), 3000)
    observer.observe(document.body, { childList: true, subtree: true })
  })
}

/**
 * Waits for the code of a morph's destination before the morph starts. Its new
 * snapshot is the destination's first render, which for a route that is still
 * loading, such as on the first tap since launch, is its loading placeholder
 * instead of the player. A route that loads slowly or fails is left to show it.
 *
 * @param {() => Promise<unknown>} load
 */
export async function loadMorphDestination(load) {
  let timeout
  try {
    await Promise.race([
      load(),
      new Promise(resolve => { timeout = setTimeout(resolve, MORPH_DESTINATION_LOAD_TIMEOUT_MS) })
    ])
  } catch {
    // The navigation loads and reports the route itself.
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * Wrap navigations that were requested via {@linkcode requestWatchPageViewTransition}
 * in a View Transition. All other navigations are left untouched.
 *
 * @param {import('vue-router').Router} router
 * @param {{ preloadRoute?: (route: import('vue-router').RouteLocationNormalized) => Promise<unknown> }} [options]
 */
export function installViewTransitions(router, { preloadRoute = () => Promise.resolve() } = {}) {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function') {
    return
  }

  let navigations = 0
  router.beforeEach(() => { navigations++ })
  router.beforeResolve(async (to) => {
    // Ignore stale requests from clicks whose navigation was cancelled
    if (navigationRequestedAt === 0 || Date.now() - navigationRequestedAt > 1000) {
      cleanupMorphSource()
      return
    }

    navigationRequestedAt = 0
    const source = morphSourceElement
    morphSourceElement = null
    const shortMorph = shortMorphRequested
    shortMorphRequested = false

    const navigation = navigations
    await loadMorphDestination(() => preloadRoute(to))
    // A newer navigation replaces this one, which must not wrap that one in its morph
    if (navigation !== navigations) {
      if (source) source.style.viewTransitionName = ''
      return
    }
    return new Promise((resolve) => {
      const transition = document.startViewTransition(() => {
        // The old snapshot has been captured, so the thumbnail can give its
        // name to the destination player. This matters for watch-to-watch
        // navigation where both elements remain mounted during the update.
        if (source) {
          source.style.viewTransitionName = ''
        }
        document.documentElement.classList.add('viewTransitionMorphActive')
        document.documentElement.classList.toggle('viewTransitionShortMorphActive', shortMorph)

        return new Promise((_resolve) => {
          // Let the navigation proceed, then wait for the new view to render
          const stop = router.afterEach(() => {
            stop()
            nextTick(_resolve)
          })
          resolve()
        })
      })
      animateMorphOnCompositor(transition)

      transition.finished.finally(() => {
        document.documentElement.classList.remove(
          'viewTransitionMorphActive',
          'viewTransitionShortMorphActive'
        )
        if (source) {
          source.style.viewTransitionName = ''
        }
      })
    })
  })
}

/**
 * Run a logical-tab navigation inside the pending thumbnail view transition.
 * Electron renders tab content from store state before synchronising Vue Router,
 * so its transition has to wrap that state update rather than a router guard.
 *
 * @param {() => Promise<void> | void} update
 * @returns {Promise<void>}
 */
export async function runPendingViewTransition(update) {
  const runTransition = takePendingViewTransition()
  await runTransition(update)
}

export function hasPendingViewTransition(maxAge = 1000) {
  return typeof document !== 'undefined' &&
    typeof document.startViewTransition === 'function' &&
    !isReducedMotionEnabled() &&
    navigationRequestedAt !== 0 &&
    Date.now() - navigationRequestedAt <= maxAge
}

/**
 * Consume a pending thumbnail morph immediately and return a function that can
 * start it after slower navigation preparation has completed.
 *
 * @param {number} [maxAge=1000] maximum age of the pending request in milliseconds
 * @returns {((update: () => Promise<void> | void) => Promise<void>) & { cancel: () => void }}
 */
export function takePendingViewTransition(maxAge = 1000) {
  if (!hasPendingViewTransition(maxAge)) {
    cleanupMorphSource()
    const runWithoutTransition = async (update) => await update()
    runWithoutTransition.cancel = () => {}
    return runWithoutTransition
  }

  navigationRequestedAt = 0
  const source = morphSourceElement
  morphSourceElement = null
  const shortMorph = shortMorphRequested
  shortMorphRequested = false
  let started = false
  const runTransition = async (update) => {
    started = true

    const cleanup = () => {
      document.documentElement.classList.remove(
        'viewTransitionMorphActive',
        'viewTransitionShortMorphActive'
      )
      if (source) {
        source.style.viewTransitionName = ''
      }
    }

    let transition
    try {
      transition = document.startViewTransition(async () => {
        // The source must lose the shared name before the new snapshot. On a
        // watch page the recommendations stay mounted while the player updates.
        if (source) {
          source.style.viewTransitionName = ''
        }
        document.documentElement.classList.add('viewTransitionMorphActive')
        document.documentElement.classList.toggle('viewTransitionShortMorphActive', shortMorph)

        await update()
        await nextTick()
      })
    } catch (error) {
      cleanup()
      throw error
    }

    animateMorphOnCompositor(transition)
    transition.finished.then(cleanup, cleanup)
    await transition.updateCallbackDone
  }
  runTransition.cancel = () => {
    if (!started && source) {
      source.style.viewTransitionName = ''
    }
  }
  return runTransition
}

/**
 * Chromium animates a view transition group's size on the main thread, so a
 * renderer busy mounting the watch page and its player freezes the morph
 * partway and the snapshot jumps to the player afterwards. Scaling the
 * group's final box instead runs the whole morph on the compositor.
 *
 * @param {ViewTransition} transition
 */
function animateMorphOnCompositor(transition) {
  transition.ready.then(() => {
    const pseudoElement = `::view-transition-group(${VIDEO_MORPH_NAME})`
    const animations = document.getAnimations()
      .filter(animation => animation.effect?.pseudoElement?.startsWith('::view-transition'))
    // The global animationstart hook only covers element animations, so the
    // transition's pseudo-elements need the configured speed applied here.
    animations.forEach(applyAnimationSpeed)
    const effect = animations
      .find(animation => animation.effect.pseudoElement === pseudoElement)
      ?.effect
    const [from, to] = effect?.getKeyframes() ?? []
    const width = parseFloat(from?.width)
    const height = parseFloat(from?.height)
    const finalWidth = parseFloat(to?.width)
    const finalHeight = parseFloat(to?.height)
    if (!(width && height && finalWidth && finalHeight)) return

    const scaleX = width / finalWidth
    const scaleY = height / finalHeight
    // Scaling stretches the snapshots, which the size animation keeps at
    // their own aspect ratio, e.g. a landscape thumbnail morphing into a Short.
    if (Math.abs(Math.log(scaleX / scaleY)) > 0.05) return

    // The group transforms around its center, so map the final box onto the
    // starting box around the final center.
    const start = new DOMMatrix()
      .translate(width / 2, height / 2)
      .multiply(new DOMMatrix(from.transform))
      .translate(-width / 2, -height / 2)
    effect.setKeyframes([
      {
        transform: new DOMMatrix()
          .translate(-finalWidth / 2, -finalHeight / 2)
          .multiply(start)
          .scale(scaleX, scaleY)
          .translate(finalWidth / 2, finalHeight / 2)
          .toString(),
        easing: from.easing
      },
      { transform: to.transform }
    ])
  }, () => {})
}

function cleanupMorphSource() {
  navigationRequestedAt = 0
  shortMorphRequested = false
  clearMorphSourceName()
}

/** Identifies the latest thumbnail morph request, see {@linkcode cancelPendingViewTransition}. */
export function getViewTransitionRequestId() {
  return morphRequestId
}

/**
 * Forget a pending thumbnail morph whose navigation will not happen.
 * @param {number | null} requestId the request made for that navigation; a
 * newer click's request is left alone
 */
export function cancelPendingViewTransition(requestId) {
  if (requestId === morphRequestId) cleanupMorphSource()
}

function clearMorphSourceName() {
  if (morphSourceElement) {
    morphSourceElement.style.viewTransitionName = ''
    morphSourceElement = null
  }
}

function findThumbnail(linkElement) {
  const container = linkElement.querySelector('.thumbnailImage')
    ? linkElement
    : linkElement.closest('.ft-list-video')
  // FtRetryImage keeps its unloaded image as a hidden 1px box and shows a
  // placeholder with the same class, which is what the user actually sees.
  return container?.querySelector('.thumbnailImage.retryImagePlaceholder') ??
    container?.querySelector('.thumbnailImage')
}
