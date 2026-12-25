import assert from 'node:assert/strict'
import test from 'node:test'
import { mountPhoneTabSwitcher } from '../helpers/phone-tab-switcher.mjs'

// A search can hide the active card, so focus falls back to the first result.
for (const [view, focusableTabId] of [['history', 'active'], ['closed', 'first-result']]) {
  test(`returning from the ${view} view restores focus to the ${focusableTabId} card without scrolling`, async () => {
    let focused = false
    const { bindings } = await mountPhoneTabSwitcher({
      activeView: { value: view },
      viewScrollTop: { open: 120, [view]: 0 },
      openTabsScrollRef: { value: { scrollTop: 0 } },
      nextTick: async () => {},
      restoreOverlayScrollTop(_element, offset) { assert.equal(offset, 120) },
      shouldShowOtherDeviceSessions: () => true,
      dialogRef: {
        value: {
          querySelector: selector => selector === `.capacitorPhoneTabTarget[data-tab-id="${focusableTabId}"]`
            ? { focus(options) { assert.equal(options.preventScroll, true); focused = true } }
            : { focus() { assert.fail('Focus must return to the card rather than the Open tabs header') } }
        }
      },
    }, { getters: { getTabs: [{ id: 'first-result' }, ...view === 'history' ? [{ id: 'active' }] : []], getActiveTabId: 'active' } })
    await bindings.selectView('open', true)
    assert.equal(focused, true)
  })
}
