import assert from 'node:assert/strict'
import test from 'node:test'

import {
  changeSearchSettings,
  defaultSearchSettings,
  fitSearchSettings,
  getSearchRouteQuery,
  getSearchSettingsFromRouteQuery,
  hasSearchFilters
} from '../../src/searchSettings.js'
import { searchDurationMinutes, searchTimeStart } from '../../src/platforms/searchFilters.js'

const youtube = { ...defaultSearchSettings('youtube'), prioritize: 'popularity', time: 'week', type: 'video', duration: 'over_twenty_mins', features: ['hd'] }

test('switching the platform keeps only the filters the new one takes', () => {
  assert.deepEqual(fitSearchSettings(youtube, 'dailymotion'), { platform: 'dailymotion', prioritize: 'popularity', time: 'week', type: 'videos', duration: 'over_twenty_mins', features: [] })
  // SoundCloud finds tracks for videos, can't sort them, and has its own lengths
  assert.deepEqual(fitSearchSettings(youtube, 'soundcloud'), { platform: 'soundcloud', prioritize: 'relevance', time: 'week', type: 'tracks', duration: '', features: [] })
  assert.deepEqual(fitSearchSettings(youtube, 'twitch'), defaultSearchSettings('twitch'))
  // Kick only finds channels, which isn't a filter there or after leaving it
  assert.deepEqual(fitSearchSettings(youtube, 'kick'), defaultSearchSettings('kick'))
  assert.deepEqual(fitSearchSettings(defaultSearchSettings('kick'), 'youtube'), defaultSearchSettings('youtube'))
  assert.deepEqual(fitSearchSettings(defaultSearchSettings('twitch'), 'youtube'), defaultSearchSettings('youtube'))
  assert.equal(fitSearchSettings({ platform: 'twitch', type: 'channels' }, 'youtube').type, 'channel')
  assert.equal(hasSearchFilters(defaultSearchSettings('kick')), false)
})

test('changing a filter drops the ones that can not be combined with it', () => {
  const dailymotion = fitSearchSettings(youtube, 'dailymotion')
  assert.deepEqual(changeSearchSettings(dailymotion, { type: 'channels' }), { ...defaultSearchSettings('dailymotion'), type: 'channels' })

  assert.deepEqual(changeSearchSettings(youtube, { type: 'channel' }), { ...youtube, time: '', type: 'channel', duration: '', features: [] })
  assert.equal(changeSearchSettings({ ...defaultSearchSettings('youtube'), type: 'playlist' }, { time: 'today' }).type, 'all')
  assert.deepEqual(changeSearchSettings({ ...youtube, features: ['hd', 'live'] }, { type: 'movie' }).features, ['hd'])
  assert.equal(changeSearchSettings({ ...defaultSearchSettings('youtube'), type: 'movie' }, { features: ['live'] }).type, 'all')
})

test('an address keeps the search of its page, also one from before platforms had filters', () => {
  const settings = { ...defaultSearchSettings('bilibili'), prioritize: 'date', duration: '10-30' }
  assert.deepEqual(getSearchSettingsFromRouteQuery(getSearchRouteQuery(settings), 'twitch'), settings)
  assert.deepEqual(getSearchSettingsFromRouteQuery({ features: 'hd' }), { ...defaultSearchSettings('youtube'), features: ['hd'] })
  assert.deepEqual(getSearchSettingsFromRouteQuery({}, 'twitch'), defaultSearchSettings('twitch'))
  // These named the platform beside YouTube's filters
  assert.deepEqual(getSearchSettingsFromRouteQuery({ platform: 'twitch', type: 'all', duration: 'over_twenty_mins' }), defaultSearchSettings('twitch'))
  assert.equal(getSearchSettingsFromRouteQuery({ platform: 'twitch', type: 'channel' }).type, 'channels')
})

test('reads the lengths and periods that platforms filter by', () => {
  assert.deepEqual(['', '-2', '2-10', '30-', 'three_to_twenty_mins', '-', 'long'].map(searchDurationMinutes),
    [null, { max: 2 }, { min: 2, max: 10 }, { min: 30 }, { min: 3, max: 20 }, null, null])
  assert.equal(searchTimeStart('week', 8 * 86_400_000), 86_400_000)
  assert.equal(searchTimeStart(''), null)
})
