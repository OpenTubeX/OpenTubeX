import { expect as defaultExpect } from '@playwright/test'

// Android tests reach the store through the Vue app instead of the E2E global.
const setControls = (page, controls) => page.evaluate(controls => {
  const store = window.$store ?? document.querySelector('#app').__vue_app__.config.globalProperties.$store
  return store.dispatch('updatePhoneMiniPlayerControls', controls)
}, controls)

const DEFAULT_CONTROLS = ['title', 'previous', 'rewind', 'playPause', 'forward', 'next']
// Without a playlist or queue, the bar leaves out the previous and next buttons.
const LAYOUTS = {
  compact: { controls: ['title', 'playPause'], height: 64, buttons: 1, title: true },
  untitled: { controls: ['rewind', 'playPause', 'forward'], height: 64, buttons: 3, title: false },
  full: { controls: DEFAULT_CONTROLS, height: 108, buttons: 3, title: true },
}

/**
 * Checks the mobile mini player bar with customized controls, using rendered
 * geometry and real playback controls. Scripts outside the test runner pass an
 * `expect` with their own timeout.
 */
export async function checkCustomizedMiniPlayer(page, player, capture = async () => {}, prepareLayout = async () => {}, { expect = defaultExpect } = {}) {
  const video = player.locator('video').first()
  const controls = player.locator('.mobileMiniBarPlayback')
  const route = page.url()
  const showLayout = async (name) => {
    const layout = LAYOUTS[name]
    await setControls(page, layout.controls)
    if (layout.height === 64) {
      await expect(player).toHaveClass(/mobileMiniBarSingleRow/)
    } else {
      await expect(player).not.toHaveClass(/mobileMiniBarSingleRow/)
    }
    await prepareLayout(name)
    await expect.poll(() => player.evaluate(element => element.getBoundingClientRect().height)).toBeCloseTo(layout.height, 1)
    await expect(controls.getByRole('button')).toHaveCount(layout.buttons)
    await expect(player.locator('.mobileMiniBarTitle')).toHaveCount(layout.title ? 1 : 0)
    await expect.poll(() => player.evaluate((element, title) => {
      const bar = element.getBoundingClientRect()
      const titleBounds = element.querySelector('.mobileMiniBarTitle')?.getBoundingClientRect()
      const buttons = [...element.querySelectorAll('.mobileMiniBarPlayback > button, .mobileMiniBarDismiss')]
      const bounds = buttons.map(button => button.getBoundingClientRect())
      return (!title || (titleBounds.width > 0 && titleBounds.right <= bounds[0].left + 0.5)) && bounds.every((rect, index) =>
        rect.width >= 47.9 && rect.height >= 47.9 && rect.left >= bar.left - 0.5 && rect.right <= bar.right + 0.5 && rect.bottom <= bar.bottom + 0.5 &&
        bounds.slice(index + 1).every(other => rect.right <= other.left + 0.5 || other.right <= rect.left + 0.5 || rect.bottom <= other.top + 0.5 || other.bottom <= rect.top + 0.5))
    }, layout.title && layout.height === 64)).toBe(true)
    await expect.poll(() => page.locator('.app > .routerView').evaluate(element => Number.parseFloat(getComputedStyle(element).paddingBlockEnd))).toBe(layout.height)
    await expect(page).toHaveURL(route)
  }
  try {
    await showLayout('compact')
    await video.evaluate(element => element.pause())
    await controls.getByRole('button', { name: 'Play', exact: true }).click()
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)
    await controls.getByRole('button', { name: 'Pause', exact: true }).click()
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
    await capture('compact')

    await showLayout('untitled')
    await video.evaluate(element => { element.currentTime = 15 })
    await expect.poll(() => video.evaluate(element => element.seeking)).toBe(false)
    await controls.getByRole('button', { name: 'Rewind 10 seconds' }).click()
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(5, 1)
    await controls.getByRole('button', { name: 'Forward 10 seconds' }).click()
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(15, 1)
    await capture('untitled')

    await showLayout('full')
    await capture('full')
    // The single row shortens the page's scroll range below the bar.
    await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight))
    const fullScrollHeight = await page.evaluate(() => document.scrollingElement.scrollHeight)
    await showLayout('compact')
    await expect.poll(() => page.evaluate(() => {
      const scroller = document.scrollingElement
      const offset = Math.abs(window.scrollY - Math.max(0, scroller.scrollHeight - scroller.clientHeight))
      // Android scales the visual viewport for fractional UI Scale, where the
      // rounded scrollHeight and clientHeight can each be a pixel off.
      return offset <= (window.visualViewport.scale === 1 ? 1 : 2)
    })).toBe(true)
    await expect.poll(() => page.evaluate(() => document.scrollingElement.scrollHeight)).toBeLessThan(fullScrollHeight)
    await controls.getByRole('button', { name: 'Play', exact: true }).click()
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)
  } finally {
    await setControls(page, DEFAULT_CONTROLS)
  }
}

/**
 * Swipes the mobile mini player bar sideways with a touch and returns once it
 * is back at rest.
 * @param {(type: string, point?: { x: number, y: number }) => Promise<unknown>} touch
 * @param {number} distance negative to swipe left, toward the next video
 * @param {import('@playwright/test').Locator} [from] where the swipe starts, the bar's top by default
 */
export async function swipeMiniPlayerBar(player, touch, distance, from) {
  const bounds = await (from ?? player).boundingBox()
  const start = { x: bounds.x + bounds.width / 2, y: from ? bounds.y + bounds.height / 2 : bounds.y + 20 }
  await touch('touchStart', start)
  for (let step = 1; step <= 6; step++) {
    await touch('touchMove', { x: start.x + distance * step / 6, y: start.y })
  }
  await touch('touchEnd')
}
