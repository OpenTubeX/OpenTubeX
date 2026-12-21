import { test, expect } from '../../helpers/app.mjs'

for (const dismissal of ['dismissed', 'expired']) {
  test(`${dismissal} notifications release document listeners and toast elements`, { tag: '@performance' }, async ({ page }, testInfo) => {
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    const session = await page.context().newCDPSession(page)
    const visibilityListeners = async () => {
      const { result } = await session.send('Runtime.evaluate', {
        expression: '(getEventListeners(document).visibilitychange || []).map(({ listener }) => String(listener).slice(0, 300))',
        includeCommandLineAPI: true,
        returnByValue: true,
      })
      return result.value
    }
    try {
      const baselineListeners = await visibilityListeners()
      // Records each notification as it renders: one that expires can leave
      // again before the test gets to look it up on a loaded machine.
      await page.evaluate(() => {
        window.__dismissedToasts = []
        window.__dismissedToastStates = []
        window.__toastsWithoutState = 0
        const findState = (vnode, element) => {
          if (vnode?.component?.subTree?.el === element && vnode.component.props.toast?.componentProps) {
            return vnode.component.props.toast.componentProps.toast
          }
          if (vnode?.component?.subTree) {
            const state = findState(vnode.component.subTree, element)
            if (state) return state
          }
          if (Array.isArray(vnode?.children)) {
            for (const child of vnode.children) {
              const state = findState(child, element)
              if (state) return state
            }
          }
        }
        new MutationObserver(records => {
          for (const node of records.flatMap(record => [...record.addedNodes])) {
            if (!(node instanceof Element)) continue
            for (const element of [node, ...node.querySelectorAll('[data-sonner-toast]')]) {
              if (!element.matches('[data-sonner-toast]')) continue
              window.__dismissedToasts.push(new WeakRef(element))
              const state = findState(document.querySelector('#app').__vue_app__._container._vnode, element)
              if (state) window.__dismissedToastStates.push(new WeakRef(state))
              else window.__toastsWithoutState++
            }
          }
        }).observe(document.body, { childList: true, subtree: true })
      })
      for (let index = 0; index < 20; index++) {
        await page.evaluate(({ index, dismissal }) => window.ftElectron.showToastOnAllTabs(`Resource audit ${index}`, dismissal === 'expired' ? 1500 : 30000), { index, dismissal })
        await expect.poll(() => page.evaluate(() => window.__dismissedToasts.length), 'Rendered notifications').toBe(index + 1)
        const toast = page.locator('[data-sonner-toast]')
        if (dismissal === 'dismissed') {
          await toast.focus()
          await page.keyboard.press('Escape')
        }
        await expect(toast).toHaveCount(0)
      }
      expect(await page.evaluate(() => window.__toastsWithoutState), 'Notifications without a found state').toBe(0)
      // Sonner's lazy toastsByPosition computed caches the last nonempty group
      // until another notification renders. Earlier notification state must collect.
      let listeners = baselineListeners
      try {
        await expect.poll(async () => {
          for (let index = 0; index < 3; index++) await session.send('HeapProfiler.collectGarbage')
          const retained = await page.evaluate(() => window.__dismissedToasts.filter(ref => ref.deref()).length)
          const retainedStates = await page.evaluate(() => window.__dismissedToastStates.filter(ref => ref.deref()).length)
          listeners = await visibilityListeners()
          return { retained, statesCollected: retainedStates <= 1, listeners: listeners.length }
        }).toEqual({ retained: 0, statesCollected: true, listeners: baselineListeners.length })
      } catch (error) {
        // Names the listeners added or removed since the baseline.
        const removed = [...baselineListeners]
        const added = listeners.filter(listener => {
          const index = removed.indexOf(listener)
          if (index === -1) return true
          removed.splice(index, 1)
          return false
        })
        await testInfo.attach('visibilitychange listeners', {
          body: JSON.stringify({ added, removed, baseline: baselineListeners }, null, 2),
          contentType: 'text/plain'
        })
        throw error
      }
    } finally {
      await session.detach()
    }
  })
}

test.describe('timeout indicator', () => {
  test.use({ seed: { settings: { reducedMotion: 'off' } } })

  test('drains without restyling the page on every frame', { tag: '@performance' }, async ({ page }) => {
    await page.evaluate(() => window.ftElectron.showToastOnAllTabs('Drain audit', 10000))
    const clip = page.locator('.timeout-indicator-clip')
    // Past the hold that waits out the enter transition
    await expect.poll(() => clip.evaluate(element => element.getAnimations()[0]?.currentTime ?? 0)).toBeGreaterThan(500)

    const session = await page.context().newCDPSession(page)
    try {
      await session.send('Performance.enable')
      const styleCount = async () => (await session.send('Performance.getMetrics')).metrics
        .find(({ name }) => name === 'RecalcStyleCount').value
      const before = await styleCount()
      // A measuring window, not a wait: nothing else runs on the main thread
      // meanwhile, so a drain the compositor cannot run would restyle the line
      // on each of the ~30 frames it spans
      await page.waitForTimeout(500)
      expect(await styleCount() - before).toBeLessThanOrEqual(3)
    } finally {
      await session.detach()
    }
  })
})
