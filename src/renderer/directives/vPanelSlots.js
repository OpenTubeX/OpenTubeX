// @ts-check

/**
 * @param {HTMLElement} region
 * @param {{ value: HTMLElement[] }} binding
 */
function placeSlots(region, { value }) {
  value.forEach((slot, index) => {
    if (region.children[index] !== slot) region.insertBefore(slot, region.children[index] ?? null)
  })
}

/**
 * Puts panel slots (composables/useWatchPageLayout.js) into an element, which
 * holds nothing else. A slot that another region held moves over with its panel.
 * @type {import('vue').ObjectDirective<HTMLElement, HTMLElement[]>}
 */
export const vPanelSlots = {
  // Before the region enters the page, so its panels never mount outside of it
  created: placeSlots,
  updated: placeSlots,
}
