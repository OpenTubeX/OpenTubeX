import { inject, onBeforeUpdate } from 'vue'

import store from '../../store/index'
import { TV_GRID_ITEM_SIZE } from '../../constants/thumbnailSize'
import { getUiDensityScale } from '../../constants/uiDensity'
import { getGridColumns, thumbnailSizeSettingKey } from '../../composables/useThumbnailSizeSlider'
import { useViewType } from '../../composables/useListType'
import { getFirstScreenItemCount } from '../../helpers/listFirstScreen'

/**
 * Grid cards of feed items can be shorter than the row shells. Their height is
 * at least their thumbnail's and their padding, in a grid at least this narrow,
 * so counting with it mounts every card that can be on screen.
 * @type {import('../../helpers/listFirstScreen').ThumbnailRows}
 */
function getFeedGridRows({ contentWidth, viewportWidth, densityScale }) {
  const padding = 2 * 6 * densityScale
  return {
    minGridWidth: Math.min(contentWidth, viewportWidth) * 0.8 - 2 * 16 * densityScale,
    thumbnailInset: padding,
    textHeight: padding
  }
}

/**
 * How many rows of a list of FtLazyListFeedItem mount with it, as they can be
 * on screen right away. Only rows that mount read it, so it is computed for
 * each render of the list instead of re-rendering it on resizes.
 * @param {() => 'grid' | 'list'} getLayout
 * @returns {() => number}
 */
export function useFeedFirstScreenItemCount(getLayout) {
  const thumbnailSizeSetting = inject(thumbnailSizeSettingKey, 'thumbnailSize')
  const viewType = useViewType(thumbnailSizeSetting)
  let count = 0
  function update() {
    const grid = getLayout() !== 'list'
    count = getFirstScreenItemCount({
      grid,
      youtubeStyleShorts: false,
      thumbnailSize: store.state.settings[thumbnailSizeSetting],
      columns: getGridColumns(thumbnailSizeSetting, viewType.value),
      densityScale: getUiDensityScale(store.state.settings.uiDensity),
      thumbnailRows: getFeedGridRows,
      itemSize: store.state.settings.tvLayout ? TV_GRID_ITEM_SIZE : undefined,
    })
  }
  update()
  onBeforeUpdate(update)
  return () => count
}
