import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildCurrentShiftedTabIds,
  buildDragUnits,
  buildShiftedTabIds,
  getDraggedTabIds,
  getDropGroupId,
  getDropSlots,
  getTabIndexShift
} from '../../src/renderer/components/TabBar/tabReorder.js'
import { reconcilePendingTabOrder } from '../../src/renderer/tabs/pendingTabOrder.js'

const tabs = [
  { id: 'a', isPinned: true },
  { id: 'b' },
  { id: 'c' },
  { id: 'd' },
  { id: 'e' }
]

test('shifts selected tabs together without collapsing the gaps between them', () => {
  const draggedTabIds = getDraggedTabIds(tabs, new Set(['b', 'd']), 'd')
  const reorderedTabIds = buildShiftedTabIds(
    tabs.map(tab => tab.id),
    draggedTabIds,
    1
  )

  assert.deepEqual(draggedTabIds, ['b', 'd'])
  assert.deepEqual(reorderedTabIds, ['a', 'c', 'b', 'e', 'd'])
})

test('moves a dragged group past a shorter item once the group reaches its slot', () => {
  // Rows of 30 with gaps of 2: a, b, then a group of eight rows, then c
  const rects = [
    { id: 'a', start: 0, size: 30 },
    { id: 'b', start: 32, size: 30 },
    { id: 'group', start: 64, size: 254 },
    { id: 'c', start: 320, size: 30 }
  ]
  const dragged = new Set(['group'])
  const shiftAt = offset => getTabIndexShift(rects, dragged, 2, 64 + 127 + offset, 0, 3)

  assert.equal(shiftAt(-31), 0)
  assert.equal(shiftAt(-32), -1)
  assert.equal(shiftAt(-63), -1)
  assert.equal(shiftAt(-64), -2)
  assert.equal(shiftAt(31), 0)
  assert.equal(shiftAt(32), 1)

  // A single item still passes the group once its center passes the group's
  const shiftOfC = offset => getTabIndexShift(rects, new Set(['c']), 3, 320 + 15 + offset, 0, 3)
  assert.equal(shiftOfC(-143), 0)
  assert.equal(shiftOfC(-144), -1)
})

test('reconciles a pending drag with tabs opened or closed while settling', () => {
  assert.deepEqual(
    buildCurrentShiftedTabIds(
      [...tabs, { id: 'f' }],
      ['b', 'd'],
      1,
      false
    ),
    ['a', 'c', 'b', 'e', 'd', 'f']
  )
  assert.deepEqual(
    buildCurrentShiftedTabIds(
      tabs.filter(tab => tab.id !== 'd'),
      ['b', 'd'],
      1,
      false
    ),
    ['a', 'c', 'b', 'e']
  )
  assert.deepEqual(
    buildCurrentShiftedTabIds(
      [{ id: 'p', isPinned: true }, ...tabs],
      ['b', 'd'],
      -10,
      false
    ),
    ['p', 'a', 'b', 'c', 'd', 'e']
  )
})

test('keeps the newest local order through stale reorder acknowledgments', () => {
  const firstOrder = [tabs[2], tabs[3], tabs[0], tabs[1], tabs[4]]
  const newestOrderIds = ['a', 'b', 'e', 'c', 'd']

  const staleAcknowledgment = reconcilePendingTabOrder(firstOrder, newestOrderIds)
  assert.deepEqual(staleAcknowledgment.tabs.map(tab => tab.id), newestOrderIds)
  assert.deepEqual(staleAcknowledgment.pendingTabOrder, newestOrderIds)

  const finalAcknowledgment = reconcilePendingTabOrder(
    newestOrderIds.map(id => tabs.find(tab => tab.id === id)),
    newestOrderIds,
    true
  )
  assert.deepEqual(finalAcknowledgment.tabs.map(tab => tab.id), newestOrderIds)
  assert.equal(finalAcknowledgment.pendingTabOrder, null)
})

test('keeps a pending order when a stale snapshot happens to match it', () => {
  const newestOrderIds = ['a', 'b', 'e', 'c', 'd']
  const result = reconcilePendingTabOrder(
    newestOrderIds.map(id => tabs.find(tab => tab.id === id)),
    newestOrderIds
  )

  assert.deepEqual(result.tabs.map(tab => tab.id), newestOrderIds)
  assert.deepEqual(result.pendingTabOrder, newestOrderIds)
})

test('reconciles opened and closed tabs into a pending local order', () => {
  const result = reconcilePendingTabOrder(
    [...tabs.filter(tab => tab.id !== 'c'), { id: 'f' }],
    ['a', 'c', 'b', 'e', 'd']
  )

  assert.deepEqual(result.tabs.map(tab => tab.id), ['a', 'b', 'e', 'd', 'f'])
  assert.deepEqual(result.pendingTabOrder, ['a', 'b', 'e', 'd', 'f'])
})

test('accepts the authoritative order when a pending reorder is rejected', () => {
  const authoritativeTabs = [tabs[0], tabs[1], { id: 'f' }, tabs[2], tabs[3], tabs[4]]
  const result = reconcilePendingTabOrder(
    authoritativeTabs,
    ['a', 'c', 'b', 'e', 'd'],
    true
  )

  assert.equal(result.tabs, authoritativeTabs)
  assert.equal(result.pendingTabOrder, null)
})

const groupItems = [
  { id: 'loose', type: 'tab', tab: { groupId: null }, groupItemId: null },
  { id: 'group:research', type: 'group', group: { id: 'research', isCollapsed: false }, groupItemId: null },
  { id: 'first', type: 'tab', tab: { groupId: 'research' }, groupItemId: 'group:research' },
  { id: 'last', type: 'tab', tab: { groupId: 'research' }, groupItemId: 'group:research' },
  { id: 'group:music', type: 'group', group: { id: 'music', isCollapsed: true }, groupItemId: null },
  { id: 'after', type: 'tab', tab: { groupId: null }, groupItemId: null }
]

test('moves a dragged group header with its tabs past whole groups', () => {
  const units = buildDragUnits(groupItems, ['group:research'])
  assert.deepEqual(units.map(unit => unit.itemIds), [
    ['loose'], ['group:research', 'first', 'last'], ['group:music'], ['after']
  ])
  // A dragged tab passes the items of a group one at a time
  assert.equal(buildDragUnits(groupItems, ['after']).length, groupItems.length)
})

test('joins the group a tab is dropped into and settles its end by how far the tab is held', () => {
  const units = buildDragUnits(groupItems, ['loose'])
  const unitById = new Map(units.map(unit => [unit.id, unit]))
  const order = ids => ids.map(id => unitById.get(id))
  const dragged = new Set(['loose'])

  const betweenTabs = getDropSlots(order(['group:research', 'first', 'loose', 'last', 'group:music', 'after']), dragged).get('loose')
  assert.equal(getDropGroupId(betweenTabs, null, 50, 10), 'research')
  const beforeHeader = getDropSlots(order(['loose', 'group:research', 'first', 'last', 'group:music', 'after']), dragged).get('loose')
  assert.equal(getDropGroupId(beforeHeader, null, -50, 10), null)
  // Collapsed groups take no tabs
  const afterCollapsed = getDropSlots(order(['group:research', 'first', 'last', 'group:music', 'loose', 'after']), dragged).get('loose')
  assert.equal(getDropGroupId(afterCollapsed, null, -50, 10), null)

  const atGroupEnd = getDropSlots(order(['group:research', 'first', 'last', 'loose', 'group:music', 'after']), dragged).get('loose')
  assert.deepEqual(atGroupEnd, { groupId: 'research', atGroupEnd: true })
  // A tab from outside joins once held back before its resting position
  assert.equal(getDropGroupId(atGroupEnd, null, 0, 10), null)
  assert.equal(getDropGroupId(atGroupEnd, null, -11, 10), 'research')
  // A tab from inside leaves once pulled past it
  assert.equal(getDropGroupId(atGroupEnd, 'research', 10, 10), 'research')
  assert.equal(getDropGroupId(atGroupEnd, 'research', 11, 10), null)

  // Each run of selected tabs gets the slot it lands in
  const twoRuns = getDropSlots(order(['group:research', 'first', 'loose', 'last', 'group:music', 'after']), new Set(['first', 'loose', 'after']))
  assert.equal(twoRuns.get('first'), twoRuns.get('loose'))
  assert.deepEqual(twoRuns.get('loose'), { groupId: 'research', atGroupEnd: false })
  assert.deepEqual(twoRuns.get('after'), { groupId: null, atGroupEnd: false })
})
