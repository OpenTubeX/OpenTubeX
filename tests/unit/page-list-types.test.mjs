import assert from 'node:assert/strict'
import test from 'node:test'

import { resolvePageListType } from '../../src/pageListTypes.js'

const settings = {
  listType: 'grid',
  historyListType: 'list',
  searchListType: 'fullWidth',
  subscriptionsListType: 'list',
  homeListType: '',
  popularListType: 'unknown',
}

test('pages with their own view type show it, including every search and the start page', () => {
  assert.equal(resolvePageListType(settings, '/history'), 'list')
  assert.equal(resolvePageListType(settings, '/search/some%20query'), 'fullWidth')
  assert.equal(resolvePageListType(settings, '/'), 'list')
})

test('pages follow the global view type when theirs is empty or invalid, or they have none', () => {
  assert.equal(resolvePageListType(settings, '/home'), 'grid')
  assert.equal(resolvePageListType(settings, '/popular'), 'grid')
  assert.equal(resolvePageListType(settings, '/channel/UC-history/videos'), 'grid')
  assert.equal(resolvePageListType(settings, '/playlist/history'), 'grid')
  assert.equal(resolvePageListType(settings, undefined), 'grid')
})
