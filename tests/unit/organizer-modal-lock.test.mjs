import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref } from 'vue'

import { mountPhoneTabSwitcher } from '../helpers/phone-tab-switcher.mjs'

for (const state of ['closed', 'dragging', 'settling', 'open', 'closed after commit']) {
  test(`organizer releases only its own modal lock on unmount: ${state}`, async () => {
    const open = ref(false)
    const organizerGesture = ref(false)
    let locks = 1 // Another prompt already owns a lock.
    const prompts = new Set(['other'])
    const { unmount } = await mountPhoneTabSwitcher({
      open,
      organizerGesture,
      lockBodyScroll: () => { locks++ },
      unlockBodyScroll: () => { locks-- },
      organizerSwipe: { cancel: () => { if (state === 'settling' || state === 'dragging') open.value = false } },
    }, { commit: (action, id) => action === 'addOpenPrompt' ? prompts.add(id) : prompts.delete(id) })
    if (state !== 'closed') {
      organizerGesture.value = true
      open.value = true
      await nextTick()
      assert.equal(locks, 1, 'a nonmodal pull cannot acquire a lock')
      if (state !== 'dragging') {
        organizerGesture.value = false
        await nextTick()
        assert.equal(locks, 2, 'committing acquires the organizer lock')
      }
      if (state === 'closed after commit') {
        open.value = false
        await nextTick()
        assert.equal(locks, 1)
      }
    }
    unmount()
    await nextTick()
    assert.equal(locks, 1, 'teardown must release its lock exactly once and preserve other owners')
    assert.deepEqual([...prompts], ['other'])
  })
}
