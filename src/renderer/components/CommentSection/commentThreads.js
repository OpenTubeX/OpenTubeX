import { WINDOWED_LIST_OVERSCAN_PX } from '../../helpers/windowedList'

/**
 * The comment section's state that every thread reads, provided instead of
 * passed to each thread. Sets that change often, such as the comments whose
 * replies load, are reactive sets changed in place, so a change only renders
 * the threads that check the comment it adds or removes.
 * @type {import('vue').InjectionKey<Record<string, any>>}
 */
export const commentThreadKey = Symbol('commentThread')

/**
 * Whether the thread is near the viewport, so the relative times in it only
 * follow the clock while they can be seen.
 * @type {import('vue').InjectionKey<import('vue').Ref<boolean>>}
 */
export const commentThreadNearKey = Symbol('commentThreadNear')

// As far ahead as windowed lists render, so the times are current before they
// scroll into view. The scroll margin extends it into the fullscreen dock and
// the phone sheet, which scroll the comments themselves.
const NEAR_VIEWPORT_MARGIN = `${WINDOWED_LIST_OVERSCAN_PX}px 0px`
/** @type {WeakMap<Element, (near: boolean) => void>} */
const nearCallbacks = new WeakMap()
/** @type {IntersectionObserver | null} */
let nearObserver = null
let nearObservedCount = 0

/**
 * Reports whether the element is near the viewport, now and whenever that
 * changes. Every thread shares one observer.
 * @param {Element} element
 * @param {(near: boolean) => void} callback
 * @returns {() => void} stops observing
 */
export function observeNearViewport(element, callback) {
  nearObserver ??= new IntersectionObserver(entries => {
    for (const entry of entries) nearCallbacks.get(entry.target)?.(entry.isIntersecting)
  }, { rootMargin: NEAR_VIEWPORT_MARGIN, scrollMargin: NEAR_VIEWPORT_MARGIN })
  nearCallbacks.set(element, callback)
  nearObserver.observe(element)
  nearObservedCount++

  return () => {
    if (!nearCallbacks.delete(element)) return
    nearObserver.unobserve(element)
    if (--nearObservedCount === 0) {
      nearObserver.disconnect()
      nearObserver = null
    }
  }
}

const THREAD_LINE_INSET = '--filtered-comment-thread-line-inset-block-end'

/** Threads whose filtered thread line follows their size. */
const observedThreadLines = new WeakSet()
/** @type {Set<HTMLElement>} */
const pendingThreadLines = new Set()
/** @type {ResizeObserver | null} */
let threadLineObserver = null
let observedThreadLineCount = 0
let threadLineFrame = null

/**
 * Ends the line of a filtered thread at its last shown reply, as filtering
 * leaves out replies the line would otherwise run past. Every measurement is
 * read before any line changes, so the threads cost one layout together.
 * @param {Iterable<HTMLElement>} elements
 */
function updateThreadLines(elements) {
  const insets = []
  for (const element of elements) {
    if (!observedThreadLines.has(element)) continue
    const connectors = element.querySelectorAll(
      ':scope > .commentReplies > .commentReplyBranchRoot > .commentReplyConnector'
    )
    const lastConnector = connectors.item(connectors.length - 1)
    insets.push({
      element,
      inset: lastConnector ? element.getBoundingClientRect().bottom - lastConnector.getBoundingClientRect().top : null
    })
  }
  for (const { element, inset } of insets) {
    if (inset === null) element.style.removeProperty(THREAD_LINE_INSET)
    else element.style.setProperty(THREAD_LINE_INSET, `${inset}px`)
  }
}

function flushPendingThreadLines() {
  threadLineFrame = null
  const elements = [...pendingThreadLines]
  pendingThreadLines.clear()
  updateThreadLines(elements)
}

/**
 * A thread's replies can move without changing its size.
 * @param {HTMLElement} element
 */
function scheduleThreadLine(element) {
  pendingThreadLines.add(element)
  threadLineFrame ??= requestAnimationFrame(flushPendingThreadLines)
}

/** @param {HTMLElement} element */
function observeThreadLine(element) {
  if (observedThreadLines.has(element)) return
  observedThreadLines.add(element)
  observedThreadLineCount++
  // One observer for every filtered thread. Observing reports each thread's
  // size once, which measures its line.
  threadLineObserver ??= new ResizeObserver(entries => updateThreadLines(entries.map(entry => entry.target)))
  threadLineObserver.observe(element)
}

/** @param {HTMLElement} element */
function unobserveThreadLine(element) {
  pendingThreadLines.delete(element)
  if (!observedThreadLines.delete(element)) return
  threadLineObserver.unobserve(element)
  if (--observedThreadLineCount === 0) {
    threadLineObserver.disconnect()
    threadLineObserver = null
  }
}

/**
 * Binds whether the thread's line follows the filtered replies.
 * @type {import('vue').ObjectDirective<HTMLElement, boolean>}
 */
export const vFilteredCommentThreadLine = {
  mounted(element, { value }) {
    if (value) observeThreadLine(element)
  },
  updated(element, { value }) {
    if (!value) {
      unobserveThreadLine(element)
      element.style.removeProperty(THREAD_LINE_INSET)
    } else if (observedThreadLines.has(element)) {
      scheduleThreadLine(element)
    } else {
      observeThreadLine(element)
    }
  },
  unmounted(element) {
    unobserveThreadLine(element)
  }
}
