import { computed, shallowRef } from 'vue'

/**
 * The rows of a list that the user checked, with Shift+click for ranges.
 * Rows stay selected while a search or filter hides them.
 * @template {string | number} Id
 * @param {() => Id[]} getShownIds the rows that can be selected now, in order
 */
export function useRowSelection(getShownIds) {
  /** @type {import('vue').ShallowRef<Set<Id>>} */
  const selectedIds = shallowRef(new Set())
  /**
   * The row that a Shift+click selects the rows from
   * @type {Id | null}
   */
  let anchor = null
  /** Whether the click that toggles a row's checkbox held Shift */
  let selectsRange = false

  /** @type {import('vue').ComputedRef<boolean | 'mixed'>} */
  const allShownSelected = computed(() => {
    const shown = getShownIds()
    const count = shown.filter(id => selectedIds.value.has(id)).length
    if (count === 0) return false
    return count === shown.length || 'mixed'
  })

  function clearSelection() {
    selectedIds.value = new Set()
    anchor = null
  }

  function toggleAllShown() {
    const shown = new Set(getShownIds())
    selectedIds.value = allShownSelected.value === true
      ? new Set([...selectedIds.value].filter(id => !shown.has(id)))
      : new Set([...selectedIds.value, ...shown])
  }

  /** Listens to the clicks of a row's checkbox before it changes. @param {MouseEvent} event */
  function rememberRangeClick(event) {
    selectsRange = event.shiftKey
  }

  /** Toggles a row, and with Shift also those since the last one clicked. @param {Id} id */
  function toggleRow(id) {
    const selected = !selectedIds.value.has(id)
    const next = new Set(selectedIds.value)
    const shown = getShownIds()
    const from = selectsRange && anchor !== null ? shown.indexOf(anchor) : -1
    const to = shown.indexOf(id)
    const changed = from === -1 || to === -1 ? [id] : shown.slice(Math.min(from, to), Math.max(from, to) + 1)
    for (const key of changed) {
      if (selected) next.add(key)
      else next.delete(key)
    }
    selectedIds.value = next
    anchor = id
  }

  return { selectedIds, allShownSelected, clearSelection, toggleAllShown, rememberRangeClick, toggleRow }
}
