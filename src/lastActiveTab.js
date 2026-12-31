// @ts-check
/**
 * @param {(string | null | undefined)[]} recentTabIds the last active one first
 * @param {{ id: string }[]} tabs the ones to choose from
 * @returns {string | null} the last active one of these tabs, or else the first
 */
export function findLastActiveTabId(recentTabIds, tabs) {
  return recentTabIds.find(id => tabs.some(tab => tab.id === id)) ?? tabs[0]?.id ?? null
}
