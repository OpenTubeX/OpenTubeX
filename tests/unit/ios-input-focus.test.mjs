import assert from 'node:assert/strict'
import test from 'node:test'
import { shallowRef } from 'vue'

import { mountComponent } from '../helpers/mount-component.mjs'

/** An input that has focus or not, and `press(pointerType)` for a press inside or outside its component. */
async function mountInput({ inside = false, focused = true } = {}) {
  const input = { closest: () => ({ contains: () => inside }), blurred: 0, blur() { this.blurred++; document.activeElement = null } }
  // Not an EventTarget, as Node's never removes capturing listeners that are added and removed with `true`
  const listeners = new Set()
  const document = {
    activeElement: focused ? input : null,
    addEventListener: (type, listener) => type === 'pointerdown' && listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  }
  const { bindings, unmount } = await mountComponent('src/renderer/components/FtInput/FtInput.vue', {
    stand: { document, inputRef: shallowRef(input), process: { env: { IS_IOS: true } } },
    load: { shallow: true },
  })
  bindings.searchState.showOptions = true
  const press = pointerType => listeners.forEach(listener => listener({ pointerType, target: {} }))
  return { bindings, document, input, press, unmount }
}

for (const [name, type, inside, focused, dismissed] of [
  ['player tap clears focus even with stale list hover', 'touch', false, true, true],
  ['suggestion tap retains focus until selection', 'touch', true, true, false],
  ['mouse retains normal focus behavior', 'mouse', false, true, false],
  ['unfocused fields do not steal focus', 'touch', false, false, false],
]) {
  test(name, async () => {
    const { bindings: { searchState }, input, press } = await mountInput({ inside, focused })
    searchState.isPointerInList = true
    press(type)
    assert.equal(input.blurred, dismissed ? 1 : 0)
    assert.equal(searchState.showOptions, !dismissed)
  })
}

test('outside touch survives scrollbar focus restoration without focus events', async () => {
  const { bindings, document, input, press, unmount } = await mountInput()
  bindings.handleFocus()
  // OverlayScrollbars can restore activeElement while suppressing focus events.
  bindings.handleInputBlur()
  document.activeElement = input
  press('touch')
  assert.equal(input.blurred, 1)
  unmount()
  document.activeElement = input
  press('touch')
  assert.equal(input.blurred, 1, 'unmounted inputs must remove their listener')
})
