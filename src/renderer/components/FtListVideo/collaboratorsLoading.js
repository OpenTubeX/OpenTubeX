// Counted, because several cards can wait at once.
let loadingCount = 0

/**
 * Shows the wait cursor over the whole page while a collaborator lookup runs.
 * A class instead of `body:has()`, which every card that mounts while a feed
 * scrolls would re-evaluate for the whole page.
 * @param {boolean} loading
 */
export function setCollaboratorsLoading(loading) {
  loadingCount = Math.max(0, loadingCount + (loading ? 1 : -1))
  document.body.classList.toggle('collaboratorsLoading', loadingCount > 0)
}
