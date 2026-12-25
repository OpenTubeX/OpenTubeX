import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref } from 'vue'

import { mountPhoneTabSwitcher } from '../helpers/phone-tab-switcher.mjs'

for (const ending of ['short', 'reverse', 'pointercancel', 'resize', 'commit', 'select while settling', 'resize while settling', 'focus while settling']) {
  test(`organizer preserves the saved viewport after ${ending}`, async t => {
    const open = ref(false)
    const scroll = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 500 }) }
    const saved = { open: 123.5 }
    const listeners = new Map()
    let focused = null
    let finishAnimation
    const { bindings: { organizerSwipe: gesture, organizerGesture }, unmount } = await mountPhoneTabSwitcher({
      open,
      window: { setTimeout, clearTimeout, addEventListener(name, listener) { listeners.set(name, listener) }, removeEventListener(name) { listeners.delete(name) } },
      getViewportHeight: () => 800,
      holdPageGesture: () => () => {},
      // The floating bottom actions overlap the list's end padding.
      getComputedStyle: () => ({ paddingTop: '12px', paddingBottom: '88px' }),
      dialogRef: {
        value: {
          dataset: {},
          querySelector: () => ({ querySelector: () => ({}), closest() { return this }, getBoundingClientRect: () => ({ top: 800, bottom: 900 }), focus() { focused = 'tab' } }),
          closest: () => ({}),
        }
      },
      openTabsScrollRef: ref(scroll),
      restoreOverlayScrollTop: (element, top) => { element.scrollTop = top },
      createOrganizerSwipeAnimation: () => ({
        update() {},
        dispose() {},
        finish: () => ending.endsWith('while settling')
          ? new Promise(resolve => { finishAnimation = resolve })
          : Promise.resolve()
      }),
      shouldOpenSwipedOrganizer: distance => distance >= 100,
      viewScrollTop: saved,
    })
    t.after(unmount)
    assert.equal(gesture.begin(), true)
    await new Promise(setImmediate)
    assert.equal(scroll.scrollTop, 611.5, 'the pull temporarily brings the active card into view above the bottom actions')
    const committed = ending === 'commit' || ending.endsWith('while settling')
    if (ending === 'resize') listeners.get('resize')()
    else {
      if (ending === 'reverse') gesture.update(160)
      gesture.update(committed ? 160 : ending === 'reverse' ? 5 : 40)
      const finish = gesture.finish(1000, ending === 'pointercancel')
      if (committed) assert.equal(organizerGesture.value, false, 'a ready organizer must accept the next touch synchronously on release')
      if (ending.endsWith('while settling')) {
        await new Promise(setImmediate)
        if (ending === 'select while settling') gesture.cancel()
        if (ending === 'resize while settling') {
          listeners.get('resize')()
          assert.equal(open.value, true, 'resizing must not dismiss an accepted organizer')
        }
        if (ending === 'focus while settling') focused = 'menu'
        finishAnimation()
      }
      await finish
      if (ending === 'focus while settling') assert.equal(focused, 'menu', 'settlement must not steal focus from a newer interaction')
    }
    if (committed) open.value = false
    await nextTick()
    assert.equal(saved.open, committed ? 611.5 : 123.5, 'only committed pulls may persist the temporary viewport')
    scroll.scrollTop = 0
    open.value = true
    await new Promise(setImmediate)
    assert.equal(scroll.scrollTop, committed ? 611.5 : 123.5, 'normal opening restores the expected viewport')
  })
}
