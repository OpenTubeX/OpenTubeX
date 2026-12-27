import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_WATCH_PAGE_LAYOUT,
  isDefaultWatchPageLayout,
  mergeWatchPageColumns,
  moveWatchPagePanel,
  normalizeWatchPageLayout,
  watchPageLayoutFromList,
  watchPageLayoutToList,
} from '../../src/renderer/helpers/watchPageLayout.js'

test('gives every panel exactly one place, whatever a saved or synced layout holds', () => {
  assert.deepEqual(normalizeWatchPageLayout(undefined), DEFAULT_WATCH_PAGE_LAYOUT)
  assert.deepEqual(normalizeWatchPageLayout({ start: 'comments', end: null }), DEFAULT_WATCH_PAGE_LAYOUT)
  assert.deepEqual(
    normalizeWatchPageLayout({
      start: ['comments', 'unknown', 'toString', null, ['queue'], { toString: null }],
      below: ['chapters', 'comments', 'chapters'],
      other: ['queue'],
    }),
    {
      start: ['comments'],
      below: ['chapters', 'description', 'summary'],
      end: ['sponsorBlock', 'transcript', 'liveChat', 'queue', 'playlist', 'recommendations'],
    }
  )
})

test('keeps the comments last below the video, where they load more at their end', () => {
  const { below } = normalizeWatchPageLayout({ below: ['comments', 'recommendations', 'description'] })
  assert.deepEqual(below, ['recommendations', 'description', 'summary', 'comments'])
})

test('puts the panels of both sides into one column where only one fits, with Up Next last', () => {
  const layout = normalizeWatchPageLayout({ start: ['recommendations', 'comments'] })
  assert.deepEqual(mergeWatchPageColumns(layout), {
    start: [],
    below: layout.below,
    end: ['comments', ...layout.end, 'recommendations'],
  })
  const oneSided = normalizeWatchPageLayout({ start: DEFAULT_WATCH_PAGE_LAYOUT.end })
  assert.equal(mergeWatchPageColumns(oneSided), oneSided)
})

test('moves a panel step by step through every place and back', () => {
  const layout = normalizeWatchPageLayout(null)
  assert.deepEqual(watchPageLayoutFromList(watchPageLayoutToList(layout)), layout)

  const places = []
  let moved = layout
  for (let next = moveWatchPagePanel(moved, 'comments', -1); next !== moved; next = moveWatchPagePanel(moved, 'comments', -1)) {
    moved = next
    places.push(['start', 'below', 'end'].find(place => moved[place].includes('comments')))
  }
  // Below the video they are always last, so the first step already leaves it.
  assert.deepEqual(places, ['start'])
  assert.equal(isDefaultWatchPageLayout(moved), false)
  assert.deepEqual(moveWatchPagePanel(moved, 'comments', 1), layout)

  const right = moveWatchPagePanel(layout, 'comments', 1)
  assert.equal(right.end[0], 'comments')
  let last = right
  for (let next = moveWatchPagePanel(last, 'comments', 1); next !== last; next = moveWatchPagePanel(last, 'comments', 1)) last = next
  assert.equal(last.end.at(-1), 'comments')
})
