import { isInHiddenPage, isRendered } from './rendered.js'

// Share observers across cards. Only the cheap shells stay mounted outside the
// overscan region; measured fractional heights keep the scroll range stable.
export const WINDOWED_LIST_OVERSCAN_PX = 800

// Siblings in a background tab share a hidden parent container, so caching
// parent visibility within one observer or frame pass avoids repeating
// checkVisibility() across every row in the list.
function createRenderedChecker() {
  const parents = new Map()
  const hiddenParents = new Map()
  /**
   * @param {Element} element
   * @param {boolean} [hasBox] whether the element's IntersectionObserver
   * entry reported a layout box
   */
  return (element, hasBox = false) => {
    const parent = element.parentElement
    if (!parent) return hasBox || isRendered(element)
    let hidden = hiddenParents.get(parent)
    if (hidden === undefined) {
      hidden = isInHiddenPage(parent)
      hiddenParents.set(parent, hidden)
    }
    // Rows of a hidden page keep their state until it shows again. Asking for
    // their styles would update the hidden page's styles, which Chromium 156
    // (Electron 45.8.1 and later) can crash on.
    if (hidden) return false
    // A row with a box shows unless one of the containers above hides it.
    // checkVisibility() would lay out a page that changed since the last
    // layout, such as one mounting rows while it scrolls.
    if (hasBox) return true
    let parentVisible = parents.get(parent)
    if (parentVisible === undefined) {
      // A `display: contents` parent has no box of its own, but its rows do.
      parentVisible = isRendered(parent) || globalThis.getComputedStyle?.(parent).display === 'contents'
      parents.set(parent, parentVisible)
    }
    return parentVisible && isRendered(element)
  }
}

// Gestures and transitions that move or shrink the page without scrolling it,
// such as the phone tab organizer's morph or a tab swipe, take rows out of the
// viewport for a moment. Rows keep their state until the page is in place.
let holds = 0
const windows = new Set()
/** @type {Set<() => void>} */
const releaseListeners = new Set()

/**
 * Whether a popup inside the row is open, which keeps the row mounted. The app
 * menu opens outside the row, and closes when its row is released.
 * @param {Element} row
 */
export function hasOpenPopup(row) {
  return row.querySelector('[aria-expanded="true"]:not([data-app-menu-open]), [role="dialog"]') !== null
}

/**
 * Keeps every windowed row as it is, without mounting or evicting it, until
 * released. Rows whose position changed meanwhile are observed anew then.
 * @returns {() => void} release
 */
export function holdWindowedLists() {
  holds++
  let held = true
  return () => {
    if (!held) return
    held = false
    holds--
    if (holds > 0) return
    for (const list of windows) list.catchUp()
    for (const listener of releaseListeners) listener()
  }
}

/** Whether windowed lists are held, for lists that window their rows themselves. */
export function areWindowedListsHeld() {
  return holds > 0
}

/**
 * Runs a callback whenever the last hold on windowed lists is released.
 * @param {() => void} listener
 * @returns {() => void} stop
 */
export function onWindowedListsReleased(listener) {
  releaseListeners.add(listener)
  return () => { releaseListeners.delete(listener) }
}

/** @type {Element | null} */
let revealedPage = null

/**
 * Lets the rows of a page mount as they come near the viewport while lists are
 * held, for a page that a gesture reveals but does not move. Its rows would
 * otherwise show as empty shells once its content or scroll position changes.
 * @param {Element} page
 * @returns {() => void} stop
 */
export function revealWindowedRows(page) {
  revealedPage = page
  return () => {
    if (revealedPage === page) revealedPage = null
  }
}

export function createListWindow({ IntersectionObserver: Intersection, ResizeObserver: Resize, requestAnimationFrame: frame, cancelAnimationFrame: cancel } = globalThis, { nested = false, viewport = globalThis } = {}) {
  const items = new Map()
  const releases = new Set()
  const widthRemeasures = new Set()
  // Rows whose intersection changed or that waited to evict while held
  const heldItems = new Set()
  let releaseFrame = null
  let remeasureFrame = null
  function scheduleRemeasure(item) {
    widthRemeasures.add(item)
    if (remeasureFrame !== null) return
    remeasureFrame = frame(remeasureWidths)
  }
  function remeasureWidths() {
    remeasureFrame = null
    // Remounting rows would rebuild them while the page moves. They wait in
    // the queue until the last hold is released.
    if (holds > 0) return
    // Rebuilding every distant card in one frame stalls large desktop feeds.
    const rendered = createRenderedChecker()
    let count = 0
    let rowTop
    for (const item of widthRemeasures) {
      // A hidden row measures nothing and would keep its stale height, so it
      // waits until the resize observer reports its box again, or until its
      // tab shows again. A suspended row waits until its list resumes.
      if (item.hidden || item.suspended || !rendered(item.element)) continue
      // A grid cell stretches to the stale shells beside it, so every cell of
      // a grid row is remounted in the same frame.
      const top = item.element.offsetTop
      if (count >= 2 && (top === undefined || top !== rowTop)) {
        remeasureFrame = frame(remeasureWidths)
        return
      }
      rowTop = top
      widthRemeasures.delete(item)
      if (items.has(item.element) && !item.near && !item.isMounted()) {
        // The old height is stale. If the list hides before the row is laid
        // out, the row stays mounted until it can be measured.
        item.height = 0
        item.refresh()
      }
      count++
    }
  }
  function scheduleRelease(item) {
    releases.add(item)
    if (releaseFrame !== null) return
    releaseFrame = frame(() => {
      releaseFrame = null
      const candidates = [...releases]
      releases.clear()
      if (holds > 0) {
        for (const candidate of candidates) {
          if (!candidate.suspended && !candidate.near && items.has(candidate.element)) {
            heldItems.add(candidate)
          }
        }
        return
      }
      // Measure the whole batch before Vue can patch any card's DOM. Separate
      // animation callbacks would otherwise alternate layout reads and writes.
      const rendered = createRenderedChecker()
      const measured = []
      for (const candidate of candidates) {
        let measuredBounds = null
        if (candidate.canEvict(rendered, bounds => { measuredBounds = bounds })) {
          measured.push({
            candidate,
            height: (measuredBounds ?? candidate.element.getBoundingClientRect()).height || candidate.height,
          })
        }
      }
      for (const { candidate, height } of measured) candidate.evict(height)
    })
  }
  // Height-only breakpoints, such as landscape phones, can restyle every row
  // without the width change that remeasures shells. The keyboard resizing the
  // viewport leaves rows unchanged, so only a mounted row's new height counts.
  let viewportWidth = viewport.innerWidth
  let viewportCheck = null
  function checkViewportResize() {
    if (viewport.innerWidth !== viewportWidth) {
      viewportWidth = viewport.innerWidth
      return
    }
    if (viewportCheck !== null) return
    viewportCheck = frame(() => {
      viewportCheck = null
      const restyled = [...items.values()].some(item => item.isMounted() && item.height > 0 &&
        isRendered(item.element) && Math.abs(item.element.getBoundingClientRect().height - item.height) > 0.5)
      if (!restyled) return
      for (const item of items.values()) {
        if (!item.near && !item.isMounted() && item.height > 0) scheduleRemeasure(item)
      }
    })
  }
  if (nested) viewport.addEventListener('resize', checkViewportResize)
  // scrollMargin extends the overscan into nested scrollers such as the
  // watch-page playlist. Browsers without it mount rows as they appear.
  const margin = `${WINDOWED_LIST_OVERSCAN_PX}px 0px`
  const intersection = new Intersection(entries => {
    const rendered = createRenderedChecker()
    // Check every row before mounting or releasing any, so that no check lays
    // out a page that an earlier row in this batch changed.
    const toMount = []
    const toRelease = []
    for (const entry of entries) {
      const item = items.get(entry.target)
      if (!item) continue
      // Hiding its tab leaves a row where it was. Showing the tab again
      // restores the scroll position that brings the same rows near.
      if (!entry.isIntersecting) {
        const rect = entry.boundingClientRect
        const hasBox = rect != null && (rect.width > 0 || rect.height > 0)
        if (!rendered(entry.target, hasBox)) continue
      }
      if (holds > 0 && !item.suspended) {
        heldItems.add(item)
        if (entry.isIntersecting && !item.isMounted() && revealedPage?.contains(entry.target)) {
          item.near = true
          toMount.push(item)
        }
        continue
      }
      item.near = entry.isIntersecting
      if (item.suspended) continue
      if (item.near) {
        toMount.push(item)
      } else {
        toRelease.push(item)
      }
    }
    for (const item of toMount) item.mount()
    for (const item of toRelease) {
      // A row that resumed or a list that was refreshed while suspended can
      // still wait for its remeasure.
      if (widthRemeasures.has(item)) scheduleRemeasure(item)
      item.release()
    }
  }, nested ? { rootMargin: margin, scrollMargin: margin } : { rootMargin: margin })
  const resize = new Resize(entries => {
    for (const entry of entries) {
      const item = items.get(entry.target)
      // A suspended row observes its box anew when it resumes.
      if (!item || item.suspended) continue
      const wasHidden = item.hidden
      item.hidden = entry.contentRect.width <= 0
      if (item.hidden) continue
      if (wasHidden && widthRemeasures.has(item)) scheduleRemeasure(item)
      const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
      const resized = item.width !== null && Math.abs(width - item.width) > 0.01
      item.width = width
      if (resized && !item.isMounted() && item.height > 0) scheduleRemeasure(item)
      else if (item.isMounted()) {
        item.height = height
        if (!item.near) item.release()
      }
    }
  })

  const listWindow = {
    observe(element, { mount, unmount, isMounted, isProtected, suspended = false, height: shellHeight = 0 }) {
      let retry = null
      let retryDelay = 1000
      const item = {
        element,
        near: true,
        hidden: false,
        width: null,
        // A new shell can already have the height its row had before
        height: shellHeight,
        // A suspended row keeps its content and size, such as in a page kept
        // hidden behind Watch, which owns the window's scroll position.
        suspended,
        isMounted,
        mount() {
          widthRemeasures.delete(item)
          releases.delete(item)
          clearTimeout(retry)
          retry = null
          retryDelay = 1000
          mount()
        },
        release() {
          if (!item.suspended && !item.near && isMounted()) scheduleRelease(item)
        },
        canEvict(rendered = isRendered, reportBounds = null) {
          if (item.suspended || item.near || !items.has(element)) return false
          if (holds > 0) {
            heldItems.add(item)
            return false
          }
          if (rendered(element, item.height > 0 && !item.hidden) && !isProtected(reportBounds)) return true
          clearTimeout(retry)
          retry = setTimeout(() => item.release(), retryDelay)
          retryDelay = Math.min(retryDelay * 2, 30_000)
          return false
        },
        evict(height) {
          if (height > 0) {
            item.height = height
            unmount(height)
          }
        },
        dispose() {
          widthRemeasures.delete(item)
          releases.delete(item)
          heldItems.delete(item)
          clearTimeout(retry)
          intersection.unobserve(element)
          resize.unobserve(element)
          items.delete(element)
        },
        refresh() {
          if (item.suspended) {
            if (!isMounted()) widthRemeasures.add(item)
            return
          }
          item.mount()
          item.release()
        },
        suspend() {
          item.suspended = true
        },
        resume() {
          if (!item.suspended) return
          item.suspended = false
          // Whether the row is near and how wide it is are stale. Observing it
          // anew reports them for the page's own layout and scroll position,
          // and the width compares with the one before the row was suspended.
          intersection.unobserve(element)
          intersection.observe(element)
          resize.unobserve(element)
          resize.observe(element)
        },
      }
      items.set(element, item)
      intersection.observe(element)
      resize.observe(element)
      return {
        refresh: () => item.refresh(),
        // Mounts a row held back meanwhile, unless it has scrolled away again.
        mountIfNear: () => {
          if (!item.suspended && item.near && !item.isMounted()) item.mount()
        },
        // Restyled content changes the height a shell keeps. Distant shells
        // are remounted through the bounded queue to measure it again.
        remeasure: () => {
          if (!item.near && !item.isMounted() && item.height > 0) scheduleRemeasure(item)
        },
        // Holds the row as it is, without mounting, evicting or remeasuring it,
        // until it resumes and catches up with its position and width.
        suspend: () => item.suspend(),
        resume: () => item.resume(),
        dispose: () => item.dispose(),
        // The last height the resize observer or an eviction measured, or 0.
        measuredHeight: () => item.height,
      }
    },
    // Observing the rows anew reports where the page has left them.
    catchUp() {
      if (widthRemeasures.size > 0 && remeasureFrame === null) remeasureFrame = frame(remeasureWidths)
      const held = [...heldItems]
      heldItems.clear()
      for (const item of held) {
        if (item.suspended) continue
        intersection.unobserve(item.element)
        intersection.observe(item.element)
      }
    },
    // A tab shown again reports no resize for rows that kept their size.
    resumeRemeasures() {
      if (widthRemeasures.size > 0 && remeasureFrame === null) remeasureFrame = frame(remeasureWidths)
    },
    remeasureAll() {
      for (const item of items.values()) {
        if (!item.near && !item.isMounted() && item.height > 0) scheduleRemeasure(item)
      }
    },
    disconnect() {
      cancel(releaseFrame)
      cancel(remeasureFrame)
      cancel(viewportCheck)
      releaseFrame = null
      remeasureFrame = null
      viewportCheck = null
      if (nested) viewport.removeEventListener('resize', checkViewportResize)
      for (const item of items.values()) item.dispose()
      releases.clear()
      widthRemeasures.clear()
      heldItems.clear()
      windows.delete(listWindow)
      intersection.disconnect()
      resize.disconnect()
    },
  }
  windows.add(listWindow)
  return listWindow
}

let sharedWindow
export function observeWindowedListItem(element, options) {
  sharedWindow ??= createListWindow()
  return sharedWindow.observe(element, options)
}

/** Remeasures the rows that waited while their tab was in the background. */
export function resumeWindowedListRemeasures() {
  sharedWindow?.resumeRemeasures()
  nestedWindow?.resumeRemeasures()
}

/** Queues distant unmounted shells across all windowed lists after typography changes. */
export function remeasureAllWindowedLists() {
  for (const list of windows) list.remeasureAll()
}

// Rows inside their own scroller, such as the watch-page playlist, need the
// overscan there too. Top-level lists and feeds use the shared window above.
let nestedWindow
export function observeNestedWindowedListItem(element, options) {
  nestedWindow ??= createListWindow(globalThis, { nested: true })
  return nestedWindow.observe(element, options)
}

// A page that mounts again, such as on Back, restores its scroll offset in its
// first frame. Its rows and grids keep the height and width they last had, so
// the offset lands on the same content. Least recently measured values go first.
const MAX_REMEMBERED_HEIGHTS = 5000
const MAX_REMEMBERED_GRID_WIDTHS = 200
const rememberedHeights = new Map()
const rememberedGridWidths = new Map()

/**
 * @param {Map<string, number>} values
 * @param {number} max
 * @param {string} key
 * @param {number} value
 */
function remember(values, max, key, value) {
  values.delete(key)
  values.set(key, value)
  if (values.size > max) {
    values.delete(values.keys().next().value)
  }
}

/**
 * Rows that a page has not rendered yet would start at their minimum height.
 * @param {string} key
 * @returns {number}
 */
export function getRememberedListItemHeight(key) {
  return rememberedHeights.get(key) ?? 0
}

/**
 * @param {string} key
 * @param {number} height
 */
export function rememberListItemHeight(key, height) {
  remember(rememberedHeights, MAX_REMEMBERED_HEIGHTS, key, height)
}

/**
 * A grid that has not been measured yet would lay out its cards in the default
 * columns, which fit a different number of cards per row.
 * @param {string} key
 * @returns {number}
 */
export function getRememberedGridWidth(key) {
  return rememberedGridWidths.get(key) ?? 0
}

/**
 * @param {string} key
 * @param {number} width
 */
export function rememberGridWidth(key, width) {
  remember(rememberedGridWidths, MAX_REMEMBERED_GRID_WIDTHS, key, width)
}
