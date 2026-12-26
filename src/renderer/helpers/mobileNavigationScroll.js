import { ref } from 'vue'

// The owning Watch tab holds navigation visibility until its minimize handoff ends.
/** @type {import('vue').Ref<string | null>} */
export const mobileNavigationMinimizePreview = ref(null)

// Reading the scroll position lays out the page, which costs the most while a
// new page mounts. Resets during navigation reuse the position that the scroll
// handlers, which read it anyway, saw last.
let lastScrollY = typeof window === 'undefined' ? 0 : window.scrollY

/** Reads the page's scroll position and keeps it for {@link lastScrollPosition}. */
export function readScrollPosition() {
  lastScrollY = window.scrollY
  return lastScrollY
}

/** The scroll position that the last {@link readScrollPosition} read. */
export function lastScrollPosition() {
  return lastScrollY
}

/** Records a known scroll position without reading `window.scrollY`. */
export function setLastScrollPosition(position) {
  lastScrollY = Math.max(0, position)
  return lastScrollY
}

// Near the top, the UI always shows: the page can't scroll up any further to reveal it.
const TOP_THRESHOLD = 8

// Accumulate small scroll steps without reacting to subpixel jitter or overscroll.
export function createMobileNavigationScroll({ revealThreshold = 8 } = {}) {
  let anchor = 0
  let hidden = false

  return {
    /** Restarts tracking at `position` and returns whether the UI stays hidden. */
    reset(position, preserveHidden = false) {
      anchor = Math.max(0, position)
      hidden = preserveHidden && anchor > TOP_THRESHOLD
      return hidden
    },
    update(position, maximum) {
      const top = Math.max(0, Math.min(position, Math.max(0, maximum)))
      if (top <= TOP_THRESHOLD) {
        hidden = false
        anchor = 0
      } else if (hidden) {
        anchor = Math.max(anchor, top)
        if (anchor - top >= revealThreshold) {
          hidden = false
          anchor = top
        }
      } else {
        anchor = Math.min(anchor, top)
        if (top - anchor >= 8) {
          hidden = true
          anchor = top
        }
      }
      return hidden
    }
  }
}
