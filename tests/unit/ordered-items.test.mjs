import assert from 'node:assert/strict'
import test from 'node:test'

import { mergeRememberedOrder, moveItemByVisibleOffset, moveItemToRenderedOrder } from '../../src/orderedItems.js'

test('moves visible items without dropping unavailable entries', () => {
  assert.deepEqual(
    moveItemByVisibleOffset(
      ['home', 'trending', 'subscriptions', 'history'],
      ['home', 'subscriptions', 'history'],
      'subscriptions',
      -1
    ),
    ['subscriptions', 'home', 'trending', 'history']
  )
})

test('moves a dropped item next to its rendered neighbors and keeps unrendered ones', () => {
  const pins = ['a', 'hidden', 'b', 'c'].map(id => ({ id }))
  assert.deepEqual(
    moveItemToRenderedOrder(pins, pin => pin.id, 'c', ['c', 'a', 'b']).map(pin => pin.id),
    ['c', 'a', 'hidden', 'b']
  )
})

test('rejects a drop whose neighbor another window removed', () => {
  // Rendered [a, b, c] became [c, a, b], but the saved list no longer has a.
  const saved = [{ id: 'b' }, { id: 'c' }]
  assert.equal(moveItemToRenderedOrder(saved, pin => pin.id, 'c', ['c', 'a', 'b']), saved)
})

test('puts removed items back in their places when removals are undone in any order', () => {
  const remembered = ['a', 'b', 'c', 'd']
  // b and then a were removed. Undoing b and then a restores the first order.
  const withB = mergeRememberedOrder(['c', 'd'], remembered, id => id === 'b')
  assert.deepEqual(withB, ['b', 'c', 'd'])
  assert.deepEqual(mergeRememberedOrder(withB, remembered, id => id === 'a'), ['a', 'b', 'c', 'd'])

  // b and then c were removed from [a, b, c]. Undoing b and then c keeps c after b.
  const withoutC = mergeRememberedOrder(['a'], ['a', 'b', 'c'], id => id === 'b')
  assert.deepEqual(mergeRememberedOrder(withoutC, ['a', 'b', 'c'], id => id === 'c'), ['a', 'b', 'c'])
})

test('remembers removed items against a list that changed since', () => {
  // d was removed from [a, b, c, d], then the list was reordered and e was added.
  assert.deepEqual(mergeRememberedOrder(['c', 'a', 'b', 'e'], ['a', 'b', 'c', 'd']), ['c', 'd', 'a', 'b', 'e'])
})
