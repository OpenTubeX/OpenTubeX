import { getNarrowestGridCardWidth, getThumbnailGridColumnCount, getThumbnailListWidth, PHONE_THUMBNAIL_VIEWPORT_WIDTH, SHORTS_GRID_ITEM_MIN_SIZE } from '../constants/thumbnailSize'
import { getViewportHeight, getViewportWidth } from './viewport'

// The minimum block sizes of the row shells in FtListLazyWrapper.css.
const GRID_ITEM_MIN_HEIGHT = 264
const LIST_ITEM_MIN_HEIGHT = 131
const LIST_CHANNEL_IMAGE_SIZE = 130
// The block padding of list items in _ft-list-item.scss at the Default UI Density.
const LIST_ITEM_PADDING = 2 * 6
// The row gaps of FtAutoGrid.css at the Default UI Density.
const GRID_ROW_GAP = 8
const LIST_ROW_GAP = 4
// Used before the window has a size.
const FALLBACK_ITEM_COUNT = 16

// Lists only show in pages, which share a container beside the side bar and
// any vertical tab bar. Its resize observer reports its width after layout.
let contentObserver = null
let observedContent = null
let contentWidth = 0
// The window width when the container reported its width. A resize can move
// the side bar before the container reports its new width.
let contentViewportWidth = 0
/** The container's width, or null until it reports one for this window size. */
function getContentWidth() {
  const viewportWidth = getViewportWidth()
  if (!observedContent?.isConnected) {
    observedContent = document.querySelector('.app > .routerView')
    contentWidth = 0
    contentObserver ??= new ResizeObserver(([entry]) => {
      contentWidth = entry.contentRect.width
      contentViewportWidth = getViewportWidth()
    })
    contentObserver.disconnect()
    if (observedContent !== null) contentObserver.observe(observedContent)
  }
  return contentWidth > 0 && contentViewportWidth === viewportWidth
    ? Math.min(contentWidth, viewportWidth)
    : null
}

/**
 * @callback ThumbnailRows Describes grid cards that are shorter than the row
 * shells, sized by their 16:9 thumbnails.
 * @param {{ contentWidth: number, viewportWidth: number, densityScale: number }} layout
 * @returns {{ minGridWidth: number, thumbnailInset: number, textHeight: number, mixed?: boolean }}
 * the narrowest the grid can be in the pages' container, how much narrower
 * than its card a thumbnail is, the least height a card adds to it, and
 * whether the list can also hold cards as short as the row shells
 */

/**
 * The shortest shell of the video, playlist, channel and other rows a list can
 * mix, as FtListLazyWrapper.css sizes them.
 * @param {number} thumbnailSize
 * @param {number} viewportWidth
 * @param {number} densityScale
 */
function getListRowMinHeight(thumbnailSize, viewportWidth, densityScale) {
  const padding = LIST_ITEM_PADDING * densityScale
  const channelImageSize = Math.min(LIST_CHANNEL_IMAGE_SIZE, viewportWidth * (viewportWidth <= PHONE_THUMBNAIL_VIEWPORT_WIDTH ? 0.3 : 0.25))
  return Math.min(
    LIST_ITEM_MIN_HEIGHT,
    getThumbnailListWidth(thumbnailSize, viewportWidth) * 9 / 16 + padding,
    channelImageSize + padding
  )
}

/**
 * The most rows a list starting inside the viewport can show in it. Rows are
 * never shorter than their shells, which FtListLazyWrapper.css sizes by the list
 * thumbnails and channel images, or the cards that `thumbnailRows` describes at
 * their narrowest, and the list is at most as wide as the pages' container, so
 * mounting this many from the start of the list leaves no visible placeholders.
 * @param {object} layout
 * @param {boolean} layout.grid
 * @param {boolean} layout.youtubeStyleShorts
 * @param {number} layout.thumbnailSize
 * @param {number} layout.columns as for getThumbnailGridStyles
 * @param {number} layout.densityScale
 * @param {ThumbnailRows} layout.thumbnailRows
 * @param {number} [layout.itemSize] the card width at the default thumbnail size, as for getThumbnailGridStyles
 */
export function getFirstScreenItemCount({ grid, youtubeStyleShorts, thumbnailSize, columns, densityScale, thumbnailRows, itemSize = undefined }) {
  const width = getViewportWidth()
  const height = getViewportHeight()
  if (!(width > 0 && height > 0)) return FALLBACK_ITEM_COUNT
  const contentWidth = getContentWidth()
  let rowHeight = grid
    ? GRID_ITEM_MIN_HEIGHT + GRID_ROW_GAP * densityScale
    // A pixel less absorbs rounding at fractional UI Scales.
    : getListRowMinHeight(thumbnailSize, width, densityScale) + LIST_ROW_GAP * densityScale - 1
  // Without the container's width, the grid's narrowest width is unknown.
  if (grid && contentWidth !== null) {
    const { minGridWidth, thumbnailInset, textHeight, mixed = false } = thumbnailRows({ contentWidth, viewportWidth: width, densityScale })
    // Shorts have their own card size in wider windows.
    const [cardColumns, cardSize] = youtubeStyleShorts && width > PHONE_THUMBNAIL_VIEWPORT_WIDTH
      ? [0, SHORTS_GRID_ITEM_MIN_SIZE]
      : [columns, itemSize]
    const cardWidth = getNarrowestGridCardWidth(
      thumbnailSize, Math.max(1, Math.min(minGridWidth, contentWidth)), contentWidth, width, cardColumns, densityScale, cardSize
    )
    // A pixel less absorbs rounding at fractional UI Scales.
    const thumbnailRatio = youtubeStyleShorts ? 3 / 2 : 9 / 16
    const cardHeight = Math.max(0, cardWidth - thumbnailInset) * thumbnailRatio + textHeight - 1
    rowHeight = (mixed ? Math.min(cardHeight, GRID_ITEM_MIN_HEIGHT) : cardHeight) + GRID_ROW_GAP * densityScale
  }
  const rowLength = grid
    ? getThumbnailGridColumnCount(thumbnailSize, contentWidth ?? width, width, columns, densityScale, youtubeStyleShorts, itemSize)
    : 1
  return Math.ceil(height / rowHeight) * rowLength
}
