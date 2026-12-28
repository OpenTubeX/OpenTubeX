import assert from 'node:assert/strict'
import test from 'node:test'

import { ref } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'

async function loadComposable() {
  const lists = []
  const window = {
    matchMedia(media) {
      const listeners = new Set()
      const list = {
        media,
        matches: false,
        listeners,
        addEventListener: (_type, listener) => listeners.add(listener),
        removeEventListener: (_type, listener) => listeners.delete(listener),
        change(matches) {
          list.matches = matches
          for (const listener of listeners) listener()
        },
      }
      lists.push(list)
      return list
    },
  }
  const unmounts = []
  const softwareKeyboardOpen = ref(false)
  const { usePhoneLayout, PHONE_LAYOUT_QUERY } = await loadModule('src/renderer/composables/usePhoneLayout.js', {
    window, onBeforeUnmount: callback => unmounts.push(callback), softwareKeyboardOpen,
  })
  return {
    PHONE_LAYOUT_QUERY,
    softwareKeyboardOpen,
    lists,
    mount(query) {
      const matches = usePhoneLayout(query)
      return { matches, unmount: unmounts.at(-1) }
    },
  }
}

test('200 cards with two buttons each share one MediaQueryList and listener per query', async () => {
  const { PHONE_LAYOUT_QUERY, lists, mount } = await loadComposable()
  const modalQuery = '(max-width: 900px), (max-height: 600px)'
  const consumers = Array.from({ length: 200 }, () => [
    mount(PHONE_LAYOUT_QUERY), mount(PHONE_LAYOUT_QUERY), mount(modalQuery),
  ]).flat()

  assert.deepEqual(lists.map(list => list.media), [PHONE_LAYOUT_QUERY, modalQuery])
  assert.deepEqual(lists.map(list => list.listeners.size), [1, 1])
  assert.ok(consumers.every(consumer => consumer.matches.value === false))

  lists[0].change(true)
  assert.equal(consumers.filter(consumer => consumer.matches.value).length, 400)

  for (const consumer of consumers) consumer.unmount()
  assert.deepEqual(lists.map(list => list.listeners.size), [0, 0])

  // Nothing listened while unmounted, so a new consumer must not see the stale value.
  lists[0].matches = false
  const late = mount(PHONE_LAYOUT_QUERY)
  assert.equal(lists.length, 2)
  assert.equal(late.matches.value, false)
  assert.equal(lists[0].listeners.size, 1)
  late.unmount()
  assert.equal(lists[0].listeners.size, 0)
})

test('a tablet keeps its layout while the software keyboard shortens the page', async () => {
  const { PHONE_LAYOUT_QUERY, softwareKeyboardOpen, lists, mount } = await loadComposable()
  const { matches } = mount(PHONE_LAYOUT_QUERY)

  // The page resizes before its media queries report the change.
  softwareKeyboardOpen.value = true
  lists[0].change(true)
  assert.equal(matches.value, false)
  lists[0].matches = false
  softwareKeyboardOpen.value = false
  assert.equal(matches.value, false)

  // A window that is still short without the keyboard takes the phone layout.
  softwareKeyboardOpen.value = true
  lists[0].change(true)
  softwareKeyboardOpen.value = false
  assert.equal(matches.value, true)
})
