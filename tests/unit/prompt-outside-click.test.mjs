import assert from 'node:assert/strict'
import test from 'node:test'

import { mountComponent } from '../helpers/mount-component.mjs'

const overlay = { name: 'overlay' }
const input = { name: 'input' }

async function mountPrompt(t) {
  const closed = []
  const documentClicks = []
  const { bindings, unmount } = await mountComponent('src/renderer/components/FtPrompt/FtPrompt.vue', {
    props: { onClick: value => closed.push(value) },
    stand: { useSettingsOverlay: () => ({ value: false }), store: { getters: {}, commit() {} } },
    provide: { handleDocumentClick: event => documentClicks.push(event.target) },
    load: { shallow: true },
  })
  t.after(unmount)
  return {
    closed,
    documentClicks,
    press: target => bindings.handlePointerDown({ target, currentTarget: overlay }),
    click: target => bindings.handleClick({ target, currentTarget: overlay }),
  }
}

test('a click beside the card closes the prompt', async t => {
  const { closed, press, click } = await mountPrompt(t)
  press(overlay)
  click(overlay)
  assert.deepEqual(closed, [null])
})

test('selecting text in the card and releasing beside it keeps the prompt open', async t => {
  const { closed, documentClicks, press, click } = await mountPrompt(t)
  // The browser sends this click to the closest element around both ends.
  press(input)
  click(overlay)
  assert.deepEqual(closed, [])
  assert.deepEqual(documentClicks, [])

  press(overlay)
  click(overlay)
  assert.deepEqual(closed, [null])
})

test('a click in the card reaches the document link handler', async t => {
  const { closed, documentClicks, press, click } = await mountPrompt(t)
  press(input)
  click(input)
  assert.deepEqual(closed, [])
  assert.deepEqual(documentClicks, [input])
})
