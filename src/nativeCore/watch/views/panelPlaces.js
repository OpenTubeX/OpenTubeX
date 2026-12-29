// @ts-check
// Where the panels of a page go on tablets, see useWatchPageLayout.js. The app
// knows its window first, so it gets the places for every width.
import { WATCH_PAGE_PANELS } from '../../../renderer/helpers/watchPageLayout.js'

/**
 * @param {{ layoutFor: (columns: number) => import('../../../renderer/helpers/watchPageLayout.js').WatchPageLayout }} pageLayout
 * @param {(panel: string) => boolean} isPanelShown
 */
export const panelPlaces = ({ layoutFor }, isPanelShown) => ({
  oneColumn: layoutFor(1),
  twoColumns: layoutFor(2),
  shown: Object.keys(WATCH_PAGE_PANELS).filter(isPanelShown),
})
