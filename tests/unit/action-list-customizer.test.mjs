import assert from 'node:assert/strict'
import test from 'node:test'

import { moveItemByVisibleOffset } from '../../src/orderedItems.js'
import { setUpComponent } from '../helpers/mount-component.mjs'

for (const saved of [true, false]) {
  test(`a dragged row keeps unavailable entries in place and is announced only if saved: ${saved}`, async () => {
    const writes = []
    let drag
    const { reorderStatus } = await setUpComponent('src/renderer/components/ActionListCustomizer/ActionListCustomizer.vue', {
      props: {
        definitions: ['a', 'b', 'c'].map(id => ({ id, labelKey: id })),
        getItems: () => ['a', 'unavailable', 'b', 'c'],
        defaultItems: [],
        itemIdAttribute: 'data-id',
        updateItems: async items => { writes.push(items); return saved },
      },
      stand: {
        useGridReorder: options => { drag = options; return {} },
        saveMoveStep: save => save(),
        moveItemByVisibleOffset,
      },
    })
    await drag.commit('c', ['c', 'a', 'b'], -2)
    assert.deepEqual(writes, [['c', 'a', 'unavailable', 'b']])
    assert.equal(reorderStatus.value, saved ? 'Home Page.Section moved' : '')
  })
}
