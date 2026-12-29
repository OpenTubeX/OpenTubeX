/**
 * The title of a community post's tab, also used while the tab stays unloaded.
 * @param {string} [author]
 */
export function getPostTabTitle(author) {
  return author ? `Community Post | ${author}` : 'Community Post'
}

/**
 * A route location whose tab shows the page's title while the page loads,
 * instead of its route.
 * @template {object} T
 * @param {T} location
 * @param {string | null | undefined} title
 * @returns {T}
 */
export function withTabTitle(location, title) {
  return typeof title === 'string' && title.trim() !== ''
    ? { ...location, state: { ...location.state, tabTitle: title } }
    : location
}
