import assert from 'node:assert/strict'
import test from 'node:test'

import { itemsInOrder, updateShuffledOrder } from '../../src/renderer/helpers/playlistSession.js'

test('a shuffled order the media page continues keeps its entries in place as the playlist changes', () => {
  const order = ['c', 'a', 'b']
  assert.equal(updateShuffledOrder(order, ['a', 'b', 'c']), order)
  // A removed entry leaves the order, and new ones join it after the rest.
  const updated = updateShuffledOrder(order, ['a', 'c', 'd', 'e'])
  assert.deepEqual(updated.slice(0, 2), ['c', 'a'])
  assert.deepEqual(updated.slice(2).sort(), ['d', 'e'])

  const items = [{ playlistItemId: 'a' }, { playlistItemId: 'b' }, { playlistItemId: 'c' }]
  assert.deepEqual(itemsInOrder(items, order)?.map(item => item.playlistItemId), order)
  // An order of other entries, as of another playlist, isn't used.
  assert.equal(itemsInOrder(items, ['a', 'b', 'x']), null)
  assert.equal(itemsInOrder(items, ['a', 'b']), null)
})
