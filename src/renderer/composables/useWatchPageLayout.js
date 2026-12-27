// @ts-check
import { computed, markRaw, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'

import { restoreOverlayScrollTop } from '../helpers/overlayScrollbars'
import { isRendered } from '../helpers/rendered'
import {
  DEFAULT_WATCH_PAGE_LAYOUT,
  isDefaultWatchPageLayout,
  mergeWatchPageColumns,
  WATCH_PAGE_PANELS,
} from '../helpers/watchPageLayout'
import store from '../store/index'
import { useTabContext } from '../tabs/TabContext'

// The width of the page from which panels fit beside the player, as in _watch-layout.scss
const COLUMN_MIN_WIDTH = 1051
// The width from which they fit on both sides of it
const BOTH_COLUMNS_MIN_WIDTH = 1280

/** @param {number} width */
function countFittingColumns(width) {
  if (width >= BOTH_COLUMNS_MIN_WIDTH) return 2
  return width >= COLUMN_MIN_WIDTH ? 1 : 0
}

/**
 * Where the panels of the watch and external media pages go.
 *
 * The page renders every panel once, in its default place. Each panel also has
 * a slot, an element that lasts as long as the page. While a customized layout
 * applies, the panels teleport into their slots, which `v-panel-slots` puts
 * into the regions of the page, so moving a panel to another region or back
 * keeps its state. Without a customized layout, and where the page has no room
 * for one, the slots are unused and the panels stay in their default places.
 *
 * @param {object} options
 * @param {import('vue').Ref<HTMLElement | null>} options.layoutElement the page's .videoLayout
 * @param {(panel: string) => boolean} options.isPanelShown
 * @param {() => boolean} options.isAllowed whether the page can use a customized layout, unlike with phone panels
 * @param {import('vue').WatchSource[]} [options.movesPanels] what else moves panels on the page
 */
export function useWatchPageLayout({ layoutElement, isPanelShown, isAllowed, movesPanels = [] }) {
  const slots = /** @type {Record<string, HTMLElement>} */ (Object.fromEntries(Object.keys(WATCH_PAGE_PANELS).map(panel => {
    const slot = document.createElement('div')
    slot.className = 'watchPanelSlot'
    slot.dataset.watchPanel = panel
    return [panel, slot]
  })))

  const fittingColumns = ref(0)
  const resizeObserver = new ResizeObserver(([{ contentRect }]) => {
    // Hidden pages have no size
    if (contentRect.width > 0) fittingColumns.value = countFittingColumns(contentRect.width)
  })
  watch(layoutElement, element => {
    resizeObserver.disconnect()
    if (element) resizeObserver.observe(element)
  }, { flush: 'post' })
  onBeforeUnmount(() => resizeObserver.disconnect())

  // A hidden page takes a changed layout once it shows. Its lists would lose
  // their scroll position otherwise, which can't be read while it is hidden.
  const isTabPresented = /** @type {import('vue').Ref<boolean> | null} */ (useTabContext().isTabPresented)
  const savedLayout = shallowRef(store.getters.getWatchPageLayout)
  watch([() => store.getters.getWatchPageLayout, () => isTabPresented?.value], ([saved, presented]) => {
    if (presented !== false) savedLayout.value = saved
  })

  const customized = computed(() => !process.env.IS_CAPACITOR && !isDefaultWatchPageLayout(savedLayout.value))
  const active = computed(() => customized.value && fittingColumns.value > 0 && !store.getters.getTvLayout && isAllowed())
  const layout = computed(() => {
    if (!active.value) return DEFAULT_WATCH_PAGE_LAYOUT
    return fittingColumns.value > 1 ? savedLayout.value : mergeWatchPageColumns(savedLayout.value)
  })
  const startColumnShown = computed(() => layout.value.start.some(isPanelShown))
  const endColumnShown = computed(() => layout.value.end.some(isPanelShown))

  /** @param {string[]} panels */
  const slotsOf = panels => panels.map(panel => slots[panel])
  const regions = computed(() => markRaw({
    start: slotsOf(layout.value.start),
    // The comments below the video keep their own area, which comes last.
    below: slotsOf(layout.value.below.filter(panel => panel !== 'comments')),
    end: slotsOf(layout.value.end),
  }))

  /**
   * The element that a panel teleports into, or null while it stays in its default place.
   * @param {string} panel
   */
  function slotOf(panel) {
    if (!active.value || (panel === 'comments' && layout.value.below.includes(panel))) return null
    return slots[panel]
  }

  // Lists lose their scroll position when they move. This runs before the
  // render that moves them.
  watch([layout, ...movesPanels], () => {
    const element = layoutElement.value
    if (!element || !isRendered(element)) return
    const positions = [...element.querySelectorAll('[data-overlayscrollbars-viewport]')]
      .map(viewport => ({ viewport: /** @type {HTMLElement} */ (viewport), scrollTop: viewport.scrollTop }))
      .filter(({ scrollTop }) => scrollTop > 0)
    nextTick(() => positions.forEach(({ viewport, scrollTop }) => {
      if (viewport.isConnected && viewport.scrollTop !== scrollTop) restoreOverlayScrollTop(viewport, scrollTop)
    }))
  })

  return reactive({
    active,
    regions,
    slotOf,
    startColumnShown,
    endColumnShown,
    /** Names the shown columns, for watchers that animate their changes */
    shownColumns: computed(() => `${startColumnShown.value ? 'start' : ''} ${endColumnShown.value ? 'end' : ''}`),
    /** The classes of the page's .videoLayout, see _watch-layout.scss */
    classes: computed(() => ({
      noSidebar: !startColumnShown.value && !endColumnShown.value,
      customLayout: active.value,
      startColumn: active.value && startColumnShown.value,
      endColumn: active.value && endColumnShown.value,
    })),
  })
}

/**
 * The action of the video toolbar that opens the editor of the layout.
 * @param {(key: string) => string} t
 */
export function getWatchPageLayoutAction(t) {
  return {
    // Like the editor's row in LayoutSettings
    visible: !process.env.IS_CAPACITOR && !store.getters.getTvLayout,
    menuOnly: true,
    label: t('Settings.Watch Page Layout.Customize'),
    icon: ['fas', 'table-columns'],
    opensOverlay: true,
    run() {
      store.commit('setSettingsWindowSection', { section: 'layout', subpage: 'customize-watch-page' })
      store.dispatch('showSettingsWindow')
    },
  }
}
