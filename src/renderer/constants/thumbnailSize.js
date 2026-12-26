export const DEFAULT_THUMBNAIL_SIZE = 100
export const MIN_THUMBNAIL_SIZE = 60
export const MAX_THUMBNAIL_SIZE = 180
export const THUMBNAIL_SIZE_STEP = 10
export const PHONE_THUMBNAIL_MAX_SIZE = DEFAULT_THUMBNAIL_SIZE
export const PHONE_THUMBNAIL_VIEWPORT_WIDTH = 680

const DEFAULT_GRID_ITEM_SIZE = 262
// The TV layout's screen is about 960 pixels wide, which fits three of these per row.
export const TV_GRID_ITEM_SIZE = 200
const DEFAULT_SHORTS_GRID_ITEM_MIN_SIZE = 190
// Full width cards fill the row on phones only. In wider windows one card the
// width of the window would not fit on screen, so cap it and let the thumbnail
// size scale the cap.
const DEFAULT_FULL_WIDTH_ITEM_MAX_SIZE = 720
/** The `columns` value of {@link getThumbnailGridStyles} for the full width view type. */
export const FULL_WIDTH_COLUMNS = -1
// Matches the FtAutoGrid gap at the Default UI Density.
const GRID_GAP = 8

function getDefaultGridColumnCount(gridWidth, viewportWidth, itemSize) {
  // Start with two columns on phones, then scale the resulting card width
  // directly so every thumbnail slider step visibly changes its size.
  return Math.max(
    viewportWidth <= PHONE_THUMBNAIL_VIEWPORT_WIDTH ? 2 : 1,
    Math.floor((gridWidth + GRID_GAP) / (itemSize + GRID_GAP))
  )
}

/**
 * Grid columns depend on the measured width of the grid, so these have to be
 * set on each grid element.
 *
 * `--thumbnail-grid-stretch` expresses the same card size relative to the
 * grid's rendered width. A window resize lays the grid out once before it can
 * be measured again; growing the cards with the grid in that layout keeps it
 * from becoming shorter and clamping the page's scroll position.
 * @param {number} thumbnailSize
 * @param {number} [gridWidth] the stable measured width
 * @param {number} [viewportWidth]
 * @param {number} [renderedWidth] the grid's current content width
 * @param {number} [columns] A fixed number of cards per row, 0 to derive it
 * from the grid width and thumbnail size, or {@link FULL_WIDTH_COLUMNS}. Shorts
 * keep their sized grid in wider windows, where a few portrait cards per row
 * would not fit.
 * @param {number} [densityScale] the UI Density factor that scales the grid gap
 * @param {number} [itemSize] the card width at the default thumbnail size
 */
export function getThumbnailGridStyles(thumbnailSize, gridWidth = 0, viewportWidth = gridWidth, renderedWidth = gridWidth, columns = 0, densityScale = 1, itemSize = DEFAULT_GRID_ITEM_SIZE) {
  const gap = GRID_GAP * densityScale
  // Larger cards cannot fit two per row on a phone, so a size saved in a wider
  // window shows at the phone slider's endpoint.
  const phone = gridWidth > 0 && viewportWidth <= PHONE_THUMBNAIL_VIEWPORT_WIDTH
  const scale = (phone ? Math.min(thumbnailSize, PHONE_THUMBNAIL_MAX_SIZE) : thumbnailSize) / DEFAULT_THUMBNAIL_SIZE
  const widthAdjustment = renderedWidth - gridWidth
  let size = itemSize * scale
  let stretch = '0px'

  if (columns === FULL_WIDTH_COLUMNS && gridWidth > 0) {
    const fill = `calc(100% - ${widthAdjustment}px)`
    if (phone) {
      size = gridWidth
      stretch = fill
    } else {
      const maxSize = DEFAULT_FULL_WIDTH_ITEM_MAX_SIZE * scale
      size = Math.min(gridWidth, maxSize)
      stretch = `min(${fill}, ${maxSize}px)`
    }
  } else if (columns > 0 && gridWidth > 0) {
    const gaps = (columns - 1) * gap
    size = (gridWidth - gaps) / columns
    stretch = `calc((100% - ${widthAdjustment + gaps}px) / ${columns})`
  } else if (gridWidth > 0) {
    // Every UI Density shows as many columns as Default, sized with its own gap.
    const columnCount = getDefaultGridColumnCount(gridWidth, viewportWidth, itemSize)
    const gaps = (columnCount - 1) * gap
    size = (gridWidth - gaps) / columnCount * scale
    stretch = `calc((100% - ${widthAdjustment + gaps}px) * ${scale / columnCount})`
  }

  return {
    '--thumbnail-grid-size': `${size}px`,
    '--thumbnail-grid-stretch': stretch,
    '--shorts-thumbnail-grid-min-size': `${DEFAULT_SHORTS_GRID_ITEM_MIN_SIZE * scale}px`
  }
}

/**
 * The cards per row of a grid this wide with the track size that
 * {@link getThumbnailGridStyles} sets. A narrower grid holds no more.
 * @param {number} thumbnailSize
 * @param {number} gridWidth
 * @param {number} viewportWidth
 * @param {number} columns as for {@link getThumbnailGridStyles}
 * @param {number} densityScale
 * @param {boolean} youtubeStyleShorts Shorts grids have their own track size in wider windows
 */
export function getThumbnailGridColumnCount(thumbnailSize, gridWidth, viewportWidth, columns, densityScale, youtubeStyleShorts, itemSize = DEFAULT_GRID_ITEM_SIZE) {
  const gap = GRID_GAP * densityScale
  const track = youtubeStyleShorts && viewportWidth > PHONE_THUMBNAIL_VIEWPORT_WIDTH
    ? DEFAULT_SHORTS_GRID_ITEM_MIN_SIZE * thumbnailSize / DEFAULT_THUMBNAIL_SIZE
    : Number.parseFloat(getThumbnailGridStyles(thumbnailSize, gridWidth, viewportWidth, gridWidth, columns, densityScale, itemSize)['--thumbnail-grid-size'])
  // A fixed column count divides the width exactly, so absorb rounding errors.
  return Math.max(1, Math.floor((gridWidth + gap) / (Math.min(track, gridWidth) + gap) + 1e-6))
}

/**
 * The narrowest card that a grid at least `minGridWidth` and at most
 * `maxGridWidth` wide lays out with the track size that
 * {@link getThumbnailGridStyles} sets. Cards widen with the grid until another
 * one fits per row, which happens at whole pixel widths, so checking those and
 * the smallest width finds it.
 * @param {number} thumbnailSize
 * @param {number} minGridWidth
 * @param {number} maxGridWidth
 * @param {number} viewportWidth
 * @param {number} columns as for {@link getThumbnailGridStyles}
 * @param {number} densityScale
 */
export function getNarrowestGridCardWidth(thumbnailSize, minGridWidth, maxGridWidth, viewportWidth, columns, densityScale, itemSize = DEFAULT_GRID_ITEM_SIZE) {
  const getCardWidth = gridWidth => Math.min(gridWidth, Number.parseFloat(
    getThumbnailGridStyles(thumbnailSize, gridWidth, viewportWidth, gridWidth, columns, densityScale, itemSize)['--thumbnail-grid-size']
  ))
  let narrowest = getCardWidth(minGridWidth)
  for (let gridWidth = Math.ceil(minGridWidth); gridWidth <= maxGridWidth; gridWidth++) {
    narrowest = Math.min(narrowest, getCardWidth(gridWidth))
  }
  return narrowest
}

/**
 * List thumbnails scale off fixed values only. Set these on the document body
 * for general lists or on a playlist page for its independent preference.
 * @param {number} thumbnailSize
 */
export function getThumbnailListStyles(thumbnailSize) {
  const scale = thumbnailSize / DEFAULT_THUMBNAIL_SIZE

  return {
    '--thumbnail-list-size': `${336 * scale}px`,
    '--thumbnail-list-max-size': `${25 * scale}vw`,
    '--thumbnail-list-mobile-max-size': `${30 * scale}vw`
  }
}

/**
 * The width of the list thumbnails that {@link getThumbnailListStyles} sizes
 * in a window this wide, as _ft-list-item.scss lays them out.
 * @param {number} thumbnailSize
 * @param {number} viewportWidth
 */
export function getThumbnailListWidth(thumbnailSize, viewportWidth) {
  const share = viewportWidth <= PHONE_THUMBNAIL_VIEWPORT_WIDTH ? 0.3 : 0.25
  return Math.min(336, viewportWidth * share) * thumbnailSize / DEFAULT_THUMBNAIL_SIZE
}

/**
 * The `<img sizes>` value for a grid card of the given width. Rounding up keeps
 * resizes from updating every card on each frame.
 * @param {number} size
 */
export function getThumbnailGridSizes(size) {
  return `${Math.ceil(size / 32) * 32}px`
}

/**
 * The `<img sizes>` value matching the list thumbnail width from
 * {@link getThumbnailListStyles}, `min(336px, 25vw)` or `30vw` on phones.
 * @param {number} thumbnailSize
 * @param {number} [widthFactor] the share of that width a view displays
 */
export function getThumbnailListSizes(thumbnailSize, widthFactor = 1) {
  const scale = thumbnailSize / DEFAULT_THUMBNAIL_SIZE
  const round = value => Math.round(value * 100) / 100
  const width = 336 * scale * widthFactor
  // 25vw reaches the fixed width at this viewport width.
  const fixedWidthViewport = width / (0.25 * scale)
  return `(max-width: ${PHONE_THUMBNAIL_VIEWPORT_WIDTH}px) ${round(30 * scale)}vw, (max-width: ${round(fixedWidthViewport)}px) ${round(25 * scale)}vw, ${round(width)}px`
}
