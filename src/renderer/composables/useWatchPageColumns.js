// @ts-check
import { onBeforeUnmount, ref, watch } from 'vue'

import { PHONE_LAYOUT_MAX_SIZE } from './usePhoneLayout'

// The width of the page from which panels fit beside the player, as in _watch-layout.scss
const COLUMN_MIN_WIDTH = 1051
// The width from which they fit on both sides of it
const BOTH_COLUMNS_MIN_WIDTH = 1280
// The page's margins in the window on tablets (App.css)
const TABLET_PAGE_MARGINS = 20

/** @param {number} width */
function countFittingColumns(width) {
  if (width >= BOTH_COLUMNS_MIN_WIDTH) return 2
  return width >= COLUMN_MIN_WIDTH ? 1 : 0
}

/**
 * How many columns of panels fit beside the player.
 * @param {import('vue').Ref<HTMLElement | null>} layoutElement the page's .videoLayout
 */
export function useFittingColumns(layoutElement) {
  const fittingColumns = ref(0)
  const resizeObserver = new ResizeObserver(([{ contentRect }]) => {
    // Hidden pages have no size
    if (contentRect.width > 0) fittingColumns.value = countFittingColumns(contentRect.width)
  })
  watch(layoutElement, element => {
    resizeObserver.disconnect()
    // The layout fills its parent. On Android, it is also the fullscreen element,
    // which can be wide enough for another column that the page then has no room for.
    if (element?.parentElement) resizeObserver.observe(element.parentElement)
  }, { flush: 'post' })
  onBeforeUnmount(() => resizeObserver.disconnect())
  return fittingColumns
}

function countScreenColumns() {
  const layoutScale = window.innerWidth / window.outerWidth
  const [height, width] = [screen.width, screen.height].map(side => side * layoutScale).sort((a, b) => a - b)
  return height > PHONE_LAYOUT_MAX_SIZE ? countFittingColumns(width - TABLET_PAGE_MARGINS) : 0
}

/**
 * How many columns fit beside the player while the mobile app fills the screen
 * in landscape, which the UI Scale also decides.
 */
export function useScreenColumns() {
  const screenColumns = ref(countScreenColumns())
  const update = () => { screenColumns.value = countScreenColumns() }
  window.addEventListener('resize', update)
  onBeforeUnmount(() => window.removeEventListener('resize', update))
  return screenColumns
}
