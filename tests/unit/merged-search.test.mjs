import assert from 'node:assert/strict'
import test from 'node:test'

import { createMergedSearch } from '../../src/platforms/mergedSearch.js'

const item = (platform, id) => ({ kind: 'item', item: { platform, id } })
const settle = async () => { for (let turn = 0; turn < 10; turn++) await Promise.resolve() }

/** Sources whose requests the test answers */
function setup(t, ids) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(console, 'error', () => {})
  const controller = new AbortController()
  const requests = []
  const states = []
  const search = createMergedSearch({
    sources: ids.map(id => ({
      id,
      search: continuation => new Promise((resolve, reject) => {
        requests.push({ id, continuation, answer: (numbers, next = null) => resolve({ results: numbers.map(number => item(id, number)), continuation: next }), reject })
      })
    })),
    signal: controller.signal,
    onChange: state => states.push(state)
  })
  return {
    controller,
    search,
    states,
    get state() { return states.at(-1) },
    shown: () => states.at(-1).results.map(({ item }) => `${item.platform}${item.id}`),
    request: id => requests.findLast(request => request.id === id),
    requests
  }
}

test('mixes the results of every source once all answered, and pages through the sources that go on', async t => {
  const merged = setup(t, ['a', 'b'])
  merged.search.loadMore()
  merged.request('b').answer([1], null)
  await settle()
  // Shown now, the results of the others would move them
  assert.deepEqual(merged.shown(), [])
  assert.equal(merged.state.loading, true)
  merged.request('a').answer([1, 2, 3], 'next')
  await settle()
  assert.deepEqual(merged.shown(), ['a1', 'b1', 'a2', 'a3'])
  assert.equal(merged.state.loading, false)

  merged.search.loadMore()
  assert.equal(merged.requests.length, 3)
  assert.equal(merged.request('a').continuation, 'next')
  merged.request('a').answer([3, 4])
  await settle()
  assert.deepEqual(merged.shown(), ['a1', 'b1', 'a2', 'a3', 'a4'])
  assert.equal(merged.state.hasMore, false)
})

test('shows results without a slow source, whose own come after them', async t => {
  const merged = setup(t, ['a', 'b', 'c'])
  merged.search.loadMore()
  // A slow connection alone doesn't end the wait for the others
  t.mock.timers.tick(5000)
  merged.request('b').answer([1], 'next')
  await settle()
  assert.deepEqual(merged.shown(), [])
  merged.request('c').answer([1])
  await settle()
  t.mock.timers.tick(5000)
  assert.deepEqual(merged.shown(), ['b1', 'c1'])
  assert.deepEqual([merged.state.loading, merged.state.pending, merged.state.hasMore], [false, ['a'], true])
  merged.request('a').answer([1, 2])
  await settle()
  assert.deepEqual(merged.shown(), ['b1', 'c1', 'a1', 'a2'])
  assert.deepEqual(merged.state.pending, [])
})

test('a source that fails leaves the others alone, and continues where it failed', async t => {
  const merged = setup(t, ['a', 'b'])
  merged.search.loadMore()
  merged.request('a').reject(new Error('down'))
  merged.request('b').answer([1], 'next')
  await settle()
  assert.deepEqual(merged.shown(), ['b1'])
  assert.equal(merged.state.errors.get('a').message, 'down')

  // Automatic loading doesn't repeat it
  merged.search.loadMore()
  assert.deepEqual(merged.requests.map(({ id }) => id), ['a', 'b', 'b'])
  merged.request('b').answer([2])
  await settle()
  merged.search.retry('a')
  assert.equal(merged.request('a').continuation, null)
  merged.request('a').answer([1])
  await settle()
  assert.deepEqual(merged.shown(), ['b1', 'b2', 'a1'])
  assert.equal(merged.state.errors.size, 0)
})

test('an aborted search changes nothing anymore', async t => {
  const merged = setup(t, ['a', 'b'])
  merged.search.loadMore()
  const count = merged.states.length
  merged.controller.abort()
  merged.request('a').answer([1])
  merged.request('b').reject(new Error('aborted'))
  await settle()
  t.mock.timers.tick(5000)
  assert.equal(merged.states.length, count)
})

test('a failure shows before the slower sources answer, whose results still mix', async t => {
  const merged = setup(t, ['a', 'b', 'c'])
  merged.search.loadMore()
  merged.request('a').reject(new Error('down'))
  await settle()
  assert.equal(merged.state.loading, true)
  t.mock.timers.tick(5000)
  assert.deepEqual([merged.state.loading, merged.state.pending, [...merged.state.errors.keys()]], [false, ['b', 'c'], ['a']])
  merged.request('c').answer([1, 2])
  await settle()
  t.mock.timers.tick(100)
  merged.request('b').answer([1, 2])
  await settle()
  assert.deepEqual(merged.shown(), ['b1', 'c1', 'b2', 'c2'])
})

test('loading more keeps the pages that wait to show, and moves on after one that repeats results', async t => {
  const merged = setup(t, ['a', 'b'])
  merged.search.loadMore()
  merged.request('a').answer([1], 'next')
  await settle()
  merged.search.loadMore()
  assert.equal(merged.requests.length, 2)
  merged.request('b').answer([1])
  await settle()
  assert.deepEqual(merged.shown(), ['a1', 'b1'])

  const { progress, results } = merged.state
  merged.search.loadMore()
  merged.request('a').answer([1], 'last')
  await settle()
  assert.equal(merged.state.results, results)
  assert.notEqual(merged.state.progress, progress)
})
