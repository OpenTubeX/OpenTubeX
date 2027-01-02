import { expect } from './app.mjs'

/**
 * Selects a channel tab, through the More menu when it does not fit in the row.
 * @param {import('@playwright/test').Page} page
 * @param {string} id The tab id without the `Tab` suffix, such as `about`.
 */
export async function selectChannelTab(page, id) {
  const tab = page.locator(`.channelDetails:visible #${id}Tab`)
  if (!await tab.evaluate(element => element.classList.contains('overflowedTab'))) {
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    return
  }
  const label = await tab.locator('.tabLabel > span').textContent()
  const more = page.locator('.channelDetails:visible #moreTab')
  await more.click()
  // Phones list the tabs in a bottom sheet with checkbox items; elsewhere they are radio items.
  const item = page.locator('[role="menuitemradio"], [role="menuitemcheckbox"]')
    .filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) })
  // A click while the sheet slides in can press one row and release over
  // another, which selects nothing and leaves the menu open.
  await item.evaluate(element => Promise.all(element.closest('[role="menu"]').getAnimations({ subtree: true })
    .filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity)
    .map(animation => animation.finished.catch(() => {}))))
  await item.click()
  await expect(more).toHaveAttribute('aria-selected', 'true')
  await expect(more).toContainText(label)
}

/**
 * Waits for tab strip items to finish opening and closing. Their Web
 * Animations change tab sizes and positions; the endless CSS animations of
 * loading indicators do not. Closing tabs animate as copies in the ghost layer.
 * @param {import('@playwright/test').Page} page
 */
export async function expectTabStripSettled(page) {
  await expect.poll(() => page.locator('.tabBar').evaluate(bar => Array.from(bar.querySelectorAll('.tabsRow, .tabGhostLayer'))
    .flatMap(content => content.getAnimations({ subtree: true }))
    .filter(animation => !(animation instanceof CSSAnimation) && !(animation instanceof CSSTransition)).length)).toBe(0)
}
