/**
 * Like browsers, closing a tab that the user reached from the page that opened
 * it, or from another tab that page opened, goes on to the next tab that page
 * opened, and back to the page after the last one.
 * This lets users open several videos in the background, watch them in turn,
 * and end up where they started.
 *
 * Tabs that closed since are skipped in the activation history, so a tab
 * selected because another one closed continues from where that one came from.
 * @template {{ id: string, placementOpenerTabId?: string | null }} T
 * @param {T[]} tabs in tab order, including the closing tab
 * @param {string} tabId the closing tab
 * @param {string[]} activationHistory most recently active first
 * @param {{ isSelectable: (tab: T) => boolean, isClosing?: (tabId: string) => boolean }} options
 *   isSelectable tells which tabs can replace the closing one, and isClosing
 *   which tabs close along with it
 * @returns {string | null} null when the closing tab was not reached from its
 *   opener's tabs, or none of them is left
 */
export function findOpenerTabReplacementId(tabs, tabId, activationHistory, { isSelectable, isClosing = () => false }) {
  const tabIndex = tabs.findIndex(tab => tab.id === tabId)
  const openerTabId = tabs[tabIndex]?.placementOpenerTabId
  if (openerTabId == null) return null

  const tabsById = new Map(tabs.map(tab => [tab.id, tab]))
  const previousTab = activationHistory
    .map(id => id === tabId || isClosing(id) ? null : tabsById.get(id))
    .find(tab => tab != null)
  if (previousTab == null || (previousTab.id !== openerTabId && previousTab.placementOpenerTabId !== openerTabId)) {
    return null
  }

  const isSibling = tab => tab.id !== tabId && tab.placementOpenerTabId === openerTabId && isSelectable(tab)
  const sibling = tabs.slice(tabIndex + 1).find(isSibling) ?? tabs.slice(0, tabIndex).findLast(isSibling)
  if (sibling) return sibling.id

  const opener = tabsById.get(openerTabId)
  return opener != null && opener.id !== tabId && isSelectable(opener) ? opener.id : null
}
