import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'

import { areWindowedListsHeld, onWindowedListsReleased } from '../helpers/windowedList'

// Playlists up to this length render every row.
const MAX_FULLY_RENDERED_ROWS = 400
// How many rows join at a time while the others must stay, so that a drag doesn't stall
const JOINING_ROWS = 100
// Rows render well before they come into view, at least this far and twice the list's height.
const MIN_RENDER_DISTANCE = 1600
// How many more rows than the margin stay on each side while scrolling, and from how many on they are trimmed
const KEPT_ROWS = 100
const TRIMMED_ROWS = 200
// The gap below a row (WatchVideoPlaylist.css)
const ROW_GAP = 2
// A row that has not been shown yet (.placeholder in FtListVideoNumbered.css), with its gap
const PLACEHOLDER_ROW_SIZE = 40 + ROW_GAP

/**
 * Renders only the rows around the visible ones of a long list. Even distant
 * rows that are empty shells cost a component, observers and layout each, which
 * adds up over thousands of videos. Blank space stands in for the other rows, at
 * the size they last had or that of an empty shell, so rows that come and go
 * move nothing.
 *
 * The scroller holds the rows as direct children and has the index of the first
 * one as `data-first-row`.
 * @param {object} options
 * @param {import('vue').Ref<object[]>} options.items
 * @param {(item: object) => string} options.getKey
 * @param {import('vue').Ref<HTMLElement | null>} options.scroller
 * @param {string} options.rowSelector
 * @param {() => number} options.currentIndex the row a new list shows
 * @param {() => number} options.margin how many rows to render on each side
 * @param {() => boolean} options.keepsRows whether the rendered rows must stay, such as during a drag, so that rows only join them
 */
export function usePlaylistRowWindow({ items, getKey, scroller, rowSelector, currentIndex, margin, keepsRows }) {
  const range = shallowRef({ start: 0, end: 0 })
  const isPartlyRendered = computed(() => range.value.end - range.value.start < items.value.length)
  /** The sizes that rendered rows last had, with their gaps. Always read together with `range`, which changes after it. @type {Map<string, number>} */
  const rowSizes = new Map()
  /** The items whose rows are in the DOM, which can still be behind `items` and `range` @type {object[]} */
  let renderedItems = []
  watch([items, range], () => {
    renderedItems = items.value.slice(range.value.start, range.value.end)
  }, { flush: 'post' })

  /** @param {number} index */
  function rowSize(index) {
    return rowSizes.get(getKey(items.value[index])) ?? PLACEHOLDER_ROW_SIZE
  }

  /**
   * @param {number} start
   * @param {number} end
   */
  function sizeOfRows(start, end) {
    let size = 0
    for (let index = start; index < end; index++) size += rowSize(index)
    return size
  }

  const spaceBefore = computed(() => sizeOfRows(0, range.value.start))
  const spaceAfter = computed(() => sizeOfRows(range.value.end, items.value.length))

  /**
   * @param {number} index
   * @returns {number} the height the row had before it left the DOM, or 0
   */
  function rememberedRowHeight(index) {
    const size = rowSizes.get(getKey(items.value[index]))
    return size === undefined ? 0 : size - ROW_GAP
  }

  function rememberRowSizes() {
    const rows = rowElements()
    if (rows.length !== renderedItems.length) return
    rows.forEach((row, index) => {
      const { height } = row.getBoundingClientRect()
      if (height > 0) rowSizes.set(getKey(renderedItems[index]), height + ROW_GAP)
    })
  }

  /**
   * @param {number} start
   * @param {number} end
   */
  function setRange(start, end) {
    const { length } = items.value
    start = Math.max(0, start)
    end = Math.min(length, end)
    if (start === range.value.start && end === range.value.end) return
    // Without blank space on either side, no size is needed
    if (end - start < length) rememberRowSizes()
    range.value = { start, end }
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
   * Renders a row and the ones around it, before the next DOM update. Not
   * during a drag, which ends when its row leaves.
   * @param {number} index
   */
  function renderRow(index) {
    if (keepsRows()) return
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
    if (!isPartlyRendered.value || areWindowedListsHeld()) return
    const { start, end } = range.value
    const { length } = items.value
    const rows = rowElements()
    const parent = scrollParent()
    // Until the last change has rendered, the positions belong to other rows.
    if (rows.length === 0 || !parent || firstRow() !== start || rows.length !== end - start) return
    const view = parent.getBoundingClientRect()
    if (view.height === 0) return
    // A drag translates rows, which their offsets leave out.
    const listTop = scroller.value.getBoundingClientRect().top + scroller.value.clientTop - scroller.value.scrollTop
    const renderedTop = listTop + rows[0].offsetTop
    const renderedBottom = listTop + rows.at(-1).offsetTop + rows.at(-1).offsetHeight
    const distance = Math.max(MIN_RENDER_DISTANCE, view.height * 2)
    const nearStart = view.top - renderedTop < distance
    const nearEnd = renderedBottom - view.bottom < distance
    if (keepsRows()) {
      setRange(nearStart ? start - JOINING_ROWS : start, nearEnd ? end + JOINING_ROWS : end)
      return
    }

    // Jumped past the rendered rows, such as by dragging the scrollbar
    if (view.bottom < renderedTop) {
      let index = start
      for (let top = renderedTop; index > 0 && top > view.top; top -= rowSize(index)) index--
      renderAround(index)
      return
    }
    if (view.top > renderedBottom) {
      let index = end
      for (let bottom = renderedBottom; index < length - 1 && bottom + rowSize(index) < view.top; index++) bottom += rowSize(index)
      renderAround(Math.min(index, length - 1))
      return
    }

    // Trims also a focused row, as one that was clicked would keep every row
    // after it. It is far out of view, and Tab continues in the list.
    const rowsAbove = countRowsAbove(rows, view.top)
    const rowsBelow = rows.length - countRowsAbove(rows, view.bottom)
    const kept = margin() + KEPT_ROWS
    const trimmed = margin() + TRIMMED_ROWS
    let nextStart = start
    let nextEnd = end
    if (nearStart) nextStart -= margin()
    else if (rowsAbove > trimmed) nextStart += rowsAbove - kept
    if (nearEnd) nextEnd += margin()
    else if (rowsBelow > trimmed) nextEnd -= rowsBelow - kept
    setRange(nextStart, nextEnd)
  }

  /**
   * @param {HTMLElement[]} rows
   * @param {number} y
   * @returns {number} how many of the rows end above the position
   */
  function countRowsAbove(rows, y) {
    let low = 0
    let high = rows.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (rows[middle].getBoundingClientRect().bottom > y) high = middle
      else low = middle + 1
    }
    return low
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
  // Catches up with the scrolling and layout changes of the time lists were held
  onBeforeUnmount(onWindowedListsReleased(renderVisibleRows))

  return { range, spaceBefore, spaceAfter, rememberedRowHeight, renderRow, renderVisibleRows, scrollParent, rowElement, rowElements, firstRow }
}
