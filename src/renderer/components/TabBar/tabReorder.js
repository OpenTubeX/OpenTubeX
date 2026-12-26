/**
 * Return the tabs that should move when a drag starts. A mixed pinned and
 * unpinned selection is split because those groups cannot cross each other.
 * @param {Array<{id: string, isPinned?: boolean}>} tabs
 * @param {Set<string>} selectedTabIds
 * @param {string} sourceTabId
 * @returns {string[]}
 */
export function getDraggedTabIds(tabs, selectedTabIds, sourceTabId) {
  if (!selectedTabIds.has(sourceTabId) || selectedTabIds.size < 2) {
    return [sourceTabId]
  }

  const sourceIsPinned = tabs.find(tab => tab.id === sourceTabId)?.isPinned === true
  return tabs
    .filter(tab => selectedTabIds.has(tab.id) && (tab.isPinned === true) === sourceIsPinned)
    .map(tab => tab.id)
}

/**
 * Build the tab order produced by shifting every dragged tab by the same
 * number of positions. Selected tabs keep the spacing between them.
 * @param {string[]} tabIds
 * @param {string[]} draggedTabIds
 * @param {number} indexShift
 * @returns {string[]}
 */
export function buildShiftedTabIds(tabIds, draggedTabIds, indexShift) {
  const draggedSet = new Set(draggedTabIds)
  const remainingTabIds = tabIds.filter(tabId => !draggedSet.has(tabId))
  const targetIndexes = new Set(
    tabIds
      .map((tabId, index) => draggedSet.has(tabId) ? index + indexShift : null)
      .filter(index => index != null)
  )
  let draggedIndex = 0
  let remainingIndex = 0

  return tabIds.map((_, index) => {
    if (targetIndexes.has(index)) {
      return draggedTabIds[draggedIndex++]
    }
    return remainingTabIds[remainingIndex++]
  })
}

/**
 * Rebuild a pending drag against the current tab set. Tabs opened or closed
 * during the settle animation remain present and the shift is clamped again
 * to the current pinned or unpinned group.
 * @param {Array<{id: string, isPinned?: boolean}>} tabs
 * @param {string[]} draggedTabIds
 * @param {number} indexShift
 * @param {boolean} isPinned
 * @returns {string[]}
 */
export function buildCurrentShiftedTabIds(tabs, draggedTabIds, indexShift, isPinned) {
  const tabIds = tabs.map(tab => tab.id)
  const draggedTabIdSet = new Set(draggedTabIds)
  const currentDraggedTabIds = tabs
    .filter(tab => {
      return draggedTabIdSet.has(tab.id) && (tab.isPinned === true) === isPinned
    })
    .map(tab => tab.id)
  if (currentDraggedTabIds.length === 0) {
    return tabIds
  }

  const draggedIndexes = currentDraggedTabIds.map(tabId => tabIds.indexOf(tabId))
  const pinnedCount = tabs.filter(tab => tab.isPinned === true).length
  const groupStartIndex = isPinned ? 0 : pinnedCount
  const groupEndIndex = isPinned ? pinnedCount - 1 : tabs.length - 1
  const minShift = groupStartIndex - Math.min(...draggedIndexes)
  const maxShift = groupEndIndex - Math.max(...draggedIndexes)
  const clampedShift = Math.max(minShift, Math.min(maxShift, indexShift))

  return buildShiftedTabIds(tabIds, currentDraggedTabIds, clampedShift)
}

/**
 * Convert the source tab's dragged center into a shared positional shift for
 * all dragged tabs, retaining their spacing and the pinned boundary.
 * The dragged tab passes another once its center passes the other's center,
 * or once it reaches its resting position past the other, whichever comes
 * first. A dragged group longer than the item it passes thereby stays in its
 * slot instead of sliding over the items before it.
 * Positions grow toward the end of the strip, also in right-to-left layouts.
 * @param {Array<{id: string, start: number, size: number}>} rects
 * @param {Set<string>} draggedTabIds
 * @param {number} sourceIndex
 * @param {number} draggedCenter
 * @param {number} groupStartIndex
 * @param {number} groupEndIndex
 * @returns {number}
 */
export function getTabIndexShift(
  rects,
  draggedTabIds,
  sourceIndex,
  draggedCenter,
  groupStartIndex,
  groupEndIndex
) {
  let targetIndex = sourceIndex
  const halfSize = rects[sourceIndex].size / 2
  for (let index = groupStartIndex; index <= groupEndIndex; index++) {
    if (index === sourceIndex) continue
    const { start, size } = rects[index]
    const center = start + size / 2
    if (index < sourceIndex && (draggedCenter <= center || draggedCenter - halfSize <= start)) {
      targetIndex = Math.min(targetIndex, index)
    } else if (index > sourceIndex && (draggedCenter >= center || draggedCenter + halfSize >= start + size)) {
      targetIndex = Math.max(targetIndex, index)
    }
  }

  const draggedIndexes = rects
    .map((rect, index) => draggedTabIds.has(rect.id) ? index : null)
    .filter(index => index != null)
  const minShift = groupStartIndex - Math.min(...draggedIndexes)
  const maxShift = groupEndIndex - Math.max(...draggedIndexes)
  return Math.max(minShift, Math.min(maxShift, targetIndex - sourceIndex))
}

/**
 * @typedef {object} DragUnit
 * @property {string} id
 * @property {string[]} itemIds the strip items that move together
 * @property {boolean} isPinned
 * @property {'tab' | 'group'} type
 * @property {string | null} groupId the group a tab belongs to, or a header's group
 * @property {boolean} isExpandedGroup whether this is the header of a group whose tabs show
 */

/**
 * Split the strip into the units a drag moves past. A dragged group header
 * carries its tabs and passes other groups as a whole, while a dragged tab
 * passes one item at a time, so it can join a group.
 * @param {Array<{id: string, type: 'tab' | 'group', isPinned?: boolean, groupItemId?: string | null, tab?: {groupId?: string | null}, group?: {id: string, isCollapsed?: boolean}}>} items
 * @param {string[]} draggedItemIds
 * @returns {DragUnit[]}
 */
export function buildDragUnits(items, draggedItemIds) {
  const draggedItemIdSet = new Set(draggedItemIds)
  const movesGroups = items.some(item => item.type === 'group' && draggedItemIdSet.has(item.id))
  /** @type {DragUnit[]} */
  const units = []
  for (const item of items) {
    const previousUnit = units.at(-1)
    if (movesGroups && item.groupItemId != null && item.groupItemId === previousUnit?.id) {
      previousUnit.itemIds.push(item.id)
      continue
    }
    units.push({
      id: item.id,
      itemIds: [item.id],
      isPinned: item.isPinned === true,
      type: item.type,
      groupId: item.type === 'group'
        ? item.group.id
        : item.groupItemId == null ? null : item.tab.groupId ?? null,
      isExpandedGroup: item.type === 'group' && item.group.isCollapsed !== true
    })
  }
  return units
}

/**
 * The group around each run of dragged units in the proposed order. Between a
 * group's header and its last tab they join it. Right after its last tab, a
 * tab could belong to either side, which getDropGroupId settles. The units of
 * one run share one slot object.
 * @param {DragUnit[]} orderedUnits the units in the proposed order
 * @param {Set<string>} draggedUnitIds
 * @returns {Map<string, {groupId: string | null, atGroupEnd: boolean}>}
 */
export function getDropSlots(orderedUnits, draggedUnitIds) {
  const slots = new Map()
  let previous = null
  let run = []
  const closeRun = next => {
    if (run.length === 0) return
    let slot
    if (next?.type === 'tab' && next.groupId != null) {
      slot = { groupId: next.groupId, atGroupEnd: false }
    } else {
      const groupId = previous?.type === 'tab' || previous?.isExpandedGroup ? previous.groupId : null
      slot = { groupId, atGroupEnd: groupId != null }
    }
    for (const unitId of run) slots.set(unitId, slot)
    run = []
  }
  for (const unit of orderedUnits) {
    if (draggedUnitIds.has(unit.id)) {
      run.push(unit.id)
      continue
    }
    closeRun(unit)
    previous = unit
  }
  closeRun(null)
  return slots
}

/**
 * At the end of a group, tabs join it only while held back from their
 * resting position in the slot: a tab from inside the group leaves once
 * pulled past it, and one from outside joins once pushed back before it.
 * @param {{groupId: string | null, atGroupEnd: boolean}} slot
 * @param {string | null} sourceGroupId the group the dragged tab started in
 * @param {number} pastRestingPosition how far the dragged tab is past its
 * resting position, toward the end of the strip
 * @param {number} threshold
 * @returns {string | null}
 */
export function getDropGroupId(slot, sourceGroupId, pastRestingPosition, threshold) {
  if (!slot.atGroupEnd) return slot.groupId
  const staysInside = slot.groupId === sourceGroupId
    ? pastRestingPosition <= threshold
    : pastRestingPosition < -threshold
  return staysInside ? slot.groupId : null
}

/**
 * The tabs that end their group in the strip, where the group's line ends.
 * @template {{id: string, type: 'tab' | 'group'}} Item
 * @param {Item[]} orderedItems
 * @param {(item: Item) => string | null} getGroupId the group a tab shows it belongs to
 * @returns {Set<string>}
 */
export function getGroupEndTabIds(orderedItems, getGroupId) {
  const tabIds = new Set()
  for (let index = 0; index < orderedItems.length; index++) {
    const item = orderedItems[index]
    if (item.type !== 'tab') continue
    const groupId = getGroupId(item)
    if (groupId == null) continue
    const next = orderedItems[index + 1]
    if (next?.type !== 'tab' || getGroupId(next) !== groupId) tabIds.add(item.id)
  }
  return tabIds
}
