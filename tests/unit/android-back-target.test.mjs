import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'

for (const focusedInsideOverview of [false, true]) {
  test(`Android Back prioritizes the tab overview and preserves ${focusedInsideOverview ? 'nested action focus' : 'background search'}`, async () => {
    class Element {}
    const focused = new Element()
    const overview = new Element()
    overview.contains = element => focusedInsideOverview && element === focused
    const search = new Element()
    search.contains = element => !focusedInsideOverview && element === focused
    const { useAndroidBack } = await loadModule('src/renderer/composables/useAndroidBack.js', {
      HTMLElement: Element,
      document: {
        activeElement: focused,
        querySelectorAll: () => [],
        querySelector: selector => ({
          '.capacitorPhoneTabDialog': overview,
          '.topNav.phoneSearchOpen': search,
        })[selector] ?? null,
      },
    })
    const { getAndroidBackTarget } = useAndroidBack({ settingsWindowOpen: ref(false) })
    assert.equal(getAndroidBackTarget(), focusedInsideOverview ? focused : overview)
  })
}
