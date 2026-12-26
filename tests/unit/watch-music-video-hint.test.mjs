import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
import { loadWatch } from '../helpers/watch.mjs'

const { getSavedChannelPreference } = await loadModule('src/renderer/helpers/channel-preferences.js')
const { computed: { isMusicVideo }, methods: { getChannelPlaybackRate, initializePlaybackRate } } = await loadWatch({ getSavedChannelPreference })

test('treats videos as music from their genre or the list hint in the route', () => {
  assert.equal(isMusicVideo.call({ videoGenreIsMusic: true, tabRoute: { query: {} } }), true)
  assert.equal(isMusicVideo.call({ videoGenreIsMusic: false, tabRoute: { query: { musicVideo: 'true' } } }), true)
  assert.equal(isMusicVideo.call({ videoGenreIsMusic: false, tabRoute: { query: {} } }), false)
})

test('starts music videos at normal speed', () => {
  const watch = {
    musicMode: false,
    channelId: 'channel',
    isMusicVideo: true,
    playerHandoffState: null,
    getChannelPlaybackRate,
    $store: { getters: { getDefaultPlayback: 2, getChannelPlaybackSpeeds: '{"channel":2.5}', getEnableChannelSettings: true } },
  }
  initializePlaybackRate.call(watch)
  assert.equal(watch.currentPlaybackRate, 1)
  watch.isMusicVideo = false
  initializePlaybackRate.call(watch)
  assert.equal(watch.currentPlaybackRate, 2.5)
})
