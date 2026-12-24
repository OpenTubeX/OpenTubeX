import { computed, nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'

import { restoreOverlayScrollTop } from '../helpers/overlayScrollbars'

// Playlists up to this length render every row.
const MAX_FULLY_RENDERED_ROWS = 400
// Rows render well before they come into view, at least this far and twice the list's height.
const MIN_RENDER_DISTANCE = 1600
/** The block size of a row that has not been shown yet, with the gap to the next one (FtListVideoNumbered.css, WatchVideoPlaylist.css) */
export const PLACEHOLDER_ROW_SIZE = 42

/**
 * Renders only the rows around the visible ones of a long list. Even distant
 * rows that are empty shells cost a component, observers and layout each, which
 * adds up over thousands of videos. Blank space stands in for the other rows at
 * the size of an empty shell, so rendering more of them moves nothing.
 *
 * The scroller holds the rows as direct children and has the index of the first
 * one as `data-first-row`.
 * @param {object} options
 * @param {import('vue').Ref<object[]>} options.items
 * @param {import('vue').Ref<HTMLElement | null>} options.scroller
 * @param {string} options.rowSelector
 * @param {() => number} options.currentIndex the row a new list shows
 * @param {() => number} options.margin how many rows to render on each side
 * @param {() => boolean} options.isFrozen whether the rendered rows must stay as they are
 */
export function usePlaylistRowWindow({ items, scroller, rowSelector, currentIndex, margin, isFrozen }) {
  const range = shallowRef({ start: 0, end: 0 })
  const isPartlyRendered = computed(() => range.value.end - range.value.start < items.value.length)

  /**
   * @param {number} start
   * @param {number} end
   */
  function setRange(start, end) {
    const { length } = items.value
    start = Math.max(0, start)
    end = Math.min(length, end)
    if (start !== range.value.start || end !== range.value.end) range.value = { start, end }
  }

  /** @param {number} index */
  function renderAround(index) {
    setRange(index - margin(), index + margin() + 1)
  }

  // Before the list renders. Changes such as loaded pages, moves and removals
  // keep the rendered range, and callers render the row they scroll to.
  watch(items, ({ length }) => {
    const { start, end } = range.value
    if (length <= MAX_FULLY_RENDERED_ROWS) setRange(0, length)
    else if (Math.min(end, length) - start < margin()) renderAround(Math.max(0, currentIndex()))
    else setRange(start, end)
  }, { flush: 'sync', immediate: true })

  /**
   * Renders a row and the ones around it, before the next DOM update.
   * @param {number} index
   */
  function renderRow(index) {
    const { length } = items.value
    const { start, end } = range.value
    if (index < 0 || index >= length || end - start === length) return
    if (index < start || index >= end) {
      renderAround(index)
      return
    }
    const near = margin() / 2
    setRange(index - start < near ? start - margin() : start, end - index <= near ? end + margin() : end)
  }

  /** @returns {HTMLElement[]} the rendered rows */
  function rowElements() {
    return [...(scroller.value?.querySelectorAll(`:scope > ${rowSelector}`) ?? [])]
  }

  /**
   * @param {number} index
   * @returns {HTMLElement | null} null while the row is not rendered
   */
  function rowElement(index) {
    return rowElements()[index - firstRow()] ?? null
  }

  /** The first row in the DOM, which can still be behind `range` */
  function firstRow() {
    return Number(scroller.value?.dataset.firstRow ?? 0)
  }

  /** The element that scrolls the rows. Around a stacked fullscreen panel, that is the whole dock. */
  function scrollParent() {
    let element = scroller.value
    while (element && getComputedStyle(element).overflowY === 'visible') element = element.parentElement
    return element
  }

  /** Renders the rows around the ones in view, for a list that scrolled or changed its layout. */
  function renderVisibleRows() {
    if (!isPartlyRendered.value || isFrozen()) return
    const { start, end } = range.value
    const { length } = items.value
    const rows = rowElements()
    const parent = scrollParent()
    // Until the last change has rendered, the positions belong to other rows.
    if (rows.length === 0 || !parent || firstRow() !== start || rows.length !== end - start) return
    const view = parent.getBoundingClientRect()
    if (view.height === 0) return
    const renderedTop = rows[0].getBoundingClientRect().top
    const renderedBottom = rows.at(-1).getBoundingClientRect().bottom

    if (view.bottom < renderedTop || view.top > renderedBottom) {
      // Jumped past the rendered rows, such as by dragging the scrollbar
      const index = Math.max(0, Math.min(length - 1, view.bottom < renderedTop
        ? start - Math.ceil((renderedTop - view.top) / PLACEHOLDER_ROW_SIZE)
        : end + Math.floor((view.top - renderedBottom) / PLACEHOLDER_ROW_SIZE)))
      renderAround(index)
      // The rows left behind can have been taller than their blank space.
      nextTick(() => {
        const row = rowElement(index)
        if (!row) return
        const distance = row.getBoundingClientRect().top - parent.getBoundingClientRect().top
        if (Math.abs(distance) > PLACEHOLDER_ROW_SIZE) restoreOverlayScrollTop(parent, parent.scrollTop + distance)
      })
      return
    }

    const distance = Math.max(MIN_RENDER_DISTANCE, view.height * 2)
    setRange(
      view.top - renderedTop < distance ? start - margin() : start,
      renderedBottom - view.bottom < distance ? end + margin() : end
    )
  }

  /** @param {Event} event */
  function onScroll(event) {
    if (scroller.value && event.target instanceof Node && event.target.contains(scroller.value)) renderVisibleRows()
  }

  // Captured on the document, as either the list or the dock around it scrolls.
  const stopListening = () => document.removeEventListener('scroll', onScroll, true)
  watch(isPartlyRendered, partly => {
    if (partly) document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    else stopListening()
  }, { immediate: true })
  onBeforeUnmount(stopListening)

  return { range, renderRow, renderVisibleRows, rowElement, rowElements, firstRow }
}
