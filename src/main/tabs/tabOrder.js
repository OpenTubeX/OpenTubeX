/**
 * Validate and build a complete tab order.
 * @param {Map<string, {isPinned?: boolean}>} tabs
 * @param {string[]} tabIds
 * @returns {Map<string, {isPinned?: boolean}> | null}
 */
export function buildReorderedTabMap(tabs, tabIds) {
  const normalizedTabIds = Array.from(tabIds)
  if (
    normalizedTabIds.length !== tabs.size ||
    new Set(normalizedTabIds).size !== normalizedTabIds.length ||
    !normalizedTabIds.every(tabId => typeof tabId === 'string' && tabs.has(tabId))
  ) {
    return null
  }

  let foundUnpinnedTab = false
  for (const tabId of normalizedTabIds) {
    const tab = tabs.get(tabId)
    if (tab.isPinned) {
      if (foundUnpinnedTab) return null
    } else {
      foundUnpinnedTab = true
    }
  }

  if (Array.from(tabs.keys()).every((tabId, index) => tabId === normalizedTabIds[index])) {
    return tabs
  }

  return new Map(normalizedTabIds.map(tabId => [tabId, tabs.get(tabId)]))
}

/**
 * Start a new opened-order chain after the user manually rearranges tabs.
 * @param {Map<string, {placementOpenerTabId?: string | null}>} tabs
 */
export function resetTabPlacementOpeners(tabs) {
  for (const tab of tabs.values()) {
    tab.placementOpenerTabId = null
  }
}

/**
 * Find the end of the contiguous group created from an opener. Tabs moved out
 * of that group do not become its new insertion point.
 * @param {Map<string, {isPinned?: boolean, placementOpenerTabId?: string | null}>} tabs
 * @param {string} openerTabId
 * @param {boolean} isPinned
 * @returns {number | null}
 */
export function getGroupedTabInsertIndex(tabs, openerTabId, isPinned) {
  const entries = Array.from(tabs.entries())
  const openerIndex = entries.findIndex(([tabId]) => tabId === openerTabId)
  if (openerIndex === -1) return null

  const pinnedCount = entries.filter(([, tab]) => tab.isPinned).length
  const openerIsPinned = entries[openerIndex][1].isPinned
  const groupStartIndex = openerIsPinned && !isPinned
    ? pinnedCount
    : openerIndex + 1
  let insertIndex = groupStartIndex

  while (
    insertIndex < entries.length &&
    entries[insertIndex][1].placementOpenerTabId === openerTabId
  ) {
    insertIndex += 1
  }

  return insertIndex
}

/**
 * Restore opener relationships after every saved tab exists, including links
 * to openers that appeared later in the saved order.
 * @param {Map<string, {placementOpenerTabId?: string | null}>} tabs
 * @param {Array<{id?: string, placementOpenerTabId?: string | null}>} savedTabs
 */
export function restoreTabPlacementOpeners(tabs, savedTabs) {
  const savedTabsById = new Map(savedTabs.map(tab => [tab.id, tab]))

  for (const [tabId, tab] of tabs) {
    const openerTabId = savedTabsById.get(tabId)?.placementOpenerTabId
    tab.placementOpenerTabId = (
      typeof openerTabId === 'string' &&
      openerTabId !== tabId &&
      tabs.has(openerTabId)
    )
      ? openerTabId
      : null
  }
}

/**
 * Order tabs so each group's tabs follow one another from where the group's
 * first tab is. Tabs between them move after the group.
 * @param {Map<string, {groupId?: string | null}>} tabs
 * @returns {string[] | null} the new order, or null when it already holds
 */
export function getContiguousGroupOrder(tabs) {
  /** @type {Map<string, string[]>} */
  const tabIdsByGroup = new Map()
  for (const [tabId, tab] of tabs) {
    if (tab.groupId == null) continue
    const groupTabIds = tabIdsByGroup.get(tab.groupId)
    if (groupTabIds) groupTabIds.push(tabId)
    else tabIdsByGroup.set(tab.groupId, [tabId])
  }
  if (tabIdsByGroup.size === 0) return null

  const order = []
  for (const [tabId, tab] of tabs) {
    if (tab.groupId == null) {
      order.push(tabId)
    } else if (tabIdsByGroup.get(tab.groupId)[0] === tabId) {
      order.push(...tabIdsByGroup.get(tab.groupId))
    }
  }
  let index = 0
  for (const tabId of tabs.keys()) {
    if (order[index++] !== tabId) return order
  }
  return null
}
