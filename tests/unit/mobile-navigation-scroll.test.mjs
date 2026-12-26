import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, reactive, ref, watch } from 'vue'
import { createMobileNavigationScroll } from '../../src/renderer/helpers/mobileNavigationScroll.js'
import { setUpComponent } from '../helpers/mount-component.mjs'

test('hides downward and reveals upward after a small accumulated movement', () => {
  const nav = createMobileNavigationScroll()
  nav.reset(0)
  assert.equal(nav.update(4, 1000), false)
  assert.equal(nav.update(9, 1000), true)
  assert.equal(nav.update(200, 1000), true)
  assert.equal(nav.update(197.5, 1000), true)
  assert.equal(nav.update(191.5, 1000), false)
})

test('clamps overscroll, reveals at the top and resets after navigation', () => {
  const nav = createMobileNavigationScroll()
  nav.reset(0)
  assert.equal(nav.update(100, 100), true)
  assert.equal(nav.update(120, 100), true)
  assert.equal(nav.update(100, 100), true)
  assert.equal(nav.update(-10, 100), false)
  assert.equal(nav.update(0, 100), false)
  nav.update(80, 100)
  nav.reset(80)
  assert.equal(nav.update(80, 100), false)
  assert.equal(nav.update(90, 100), true)
  assert.equal(nav.update(0, 0), false)
})

for (const hidden of [false, true]) {
  test(`minimize holds ${hidden ? 'hidden' : 'visible'} navigation through history scroll restoration`, async () => {
    const route = reactive({ fullPath: '/watch/video' })
    const preview = ref(null)
    const viewport = { scrollY: 0 }
    let lastScrollY = 0
    const nav = { querySelector: () => null }
    const frames = new Map()
    const api = await setUpComponent('src/renderer/components/SideNav/SideNav.vue', {
      stand: {
        cancelAnimationFrame: id => frames.delete(id),
        createMobileNavigationScroll,
        document: { scrollingElement: { scrollHeight: 3000, clientHeight: 800 } },
        getComputedStyle: () => ({ getPropertyValue: () => '1' }),
        innerRef: ref({ closest: () => nav, querySelectorAll: () => [] }),
        lastScrollPosition: () => lastScrollY,
        mobileNavigationMinimizePreview: preview,
        readScrollPosition: () => (lastScrollY = viewport.scrollY),
        requestAnimationFrame: callback => { frames.set(1, callback); return 1 },
        store: { getters: { getActiveProfile: { subscriptions: [] }, getHideActiveSubscriptions: true } },
        useRoute: () => route,
        watch,
        window: { matchMedia: () => ({ matches: true }) },
      },
    })
    api.updateScrollLayout()
    if (hidden) { viewport.scrollY = 40; api.updateScrollVisibility() }
    preview.value = 'watch-tab'
    route.fullPath = '/subscriptions'
    await nextTick()
    api.updateScrollLayout()
    assert.equal(api.scrollHidden.value, hidden, 'resize during preview must preserve Watch visibility')
    viewport.scrollY = 1000
    api.updateScrollVisibility()
    assert.equal(api.scrollHidden.value, hidden, 'restored scroll must not change navigation')
    preview.value = null
    // Settling the bar can add its bottom padding and move the scroll anchor.
    viewport.scrollY = 1108
    await nextTick()
    viewport.scrollY = hidden ? 1000 : 1108
    api.updateScrollVisibility()
    api.updateScrollLayout()
    assert.equal(api.scrollHidden.value, hidden, 'resize during layout settling must preserve visibility')
    frames.get(1)()
    api.updateScrollVisibility()
    assert.equal(api.scrollHidden.value, hidden, 'queued scroll event after handoff must not change navigation')
    viewport.scrollY += hidden ? -20 : 20
    api.updateScrollVisibility()
    assert.equal(api.scrollHidden.value, !hidden, 'user scrolling works again after handoff')
    api.updateScrollLayout()
    assert.equal(api.scrollHidden.value, false, 'ordinary resize still reveals navigation')
  })
}
