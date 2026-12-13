/**
 * Read a leaving batch before transition hooks write positioning styles.
 * Interleaving reads and writes forces a layout for every removed card.
 * @param {HTMLElement} grid
 * @param {Iterable<Element>} [elements]
 */
export function measureLeavingItemLayouts(grid, elements = grid.children) {
  const gridRect = grid.getBoundingClientRect()
  return new Map(Array.from(elements, element => {
    const rect = element.getBoundingClientRect()
    return [element, {
      width: rect.width,
      height: rect.height,
      left: rect.left - gridRect.left,
      top: rect.top - gridRect.top,
    }]
  }))
}
