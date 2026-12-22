import assert from 'node:assert/strict'
import test from 'node:test'

import { getLocalPremiereState } from '../../src/renderer/helpers/premiere.js'
import { areCommentsAvailable } from '../../src/renderer/views/Watch/watchComments.js'

test('only identifies a Local API livestream as a premiere from an explicit marker', () => {
  assert.equal(getLocalPremiereState({ isLive: true, isLiveContent: false }), true)
  assert.equal(getLocalPremiereState({ isLive: true, isLiveContent: true }), false)
  assert.equal(getLocalPremiereState({ isLive: true }), undefined)
  assert.equal(getLocalPremiereState({ isLive: false }), false)
})

test('shows comments for videos and active premieres but not live streams', () => {
  assert.equal(areCommentsAvailable({ isLive: false, isPremiere: false, hideComments: false }), true)
  assert.equal(areCommentsAvailable({ isLive: true, isPremiere: true, hideComments: false }), true)
  assert.equal(areCommentsAvailable({ isLive: true, isPremiere: false, hideComments: false }), false)
})

test('videos that YouTube refuses with an error, such as removed ones, load no comments', () => {
  assert.equal(areCommentsAvailable({ isLive: false, hideComments: false, playabilityStatus: 'ERROR' }), false)
  assert.equal(areCommentsAvailable({ isLive: false, hideComments: false, playabilityStatus: 'UNPLAYABLE' }), true)
})

test('downloaded playback without online metadata does not mount a comments request that waits forever offline', () => {
  assert.equal(areCommentsAvailable({ isLive: false, hideComments: false, localFilePlayback: true, channelId: '' }), false)
  assert.equal(areCommentsAvailable({ isLive: false, hideComments: false, localFilePlayback: true, channelId: 'UCchannel' }), true)
})

test('offline playback hides comments even when download metadata includes a channel', () => {
  assert.equal(areCommentsAvailable({ isLive: false, hideComments: false, localFilePlayback: true, channelId: 'UCchannel', isOffline: true, downloadedPlaybackWithoutMetadata: true }), false)
})

test('losing connectivity preserves comments for loaded streamed videos', () => {
  const state = { isLive: false, hideComments: false, localFilePlayback: false, channelId: 'UCchannel', downloadedPlaybackWithoutMetadata: false, commentsLoaded: true }
  assert.equal(areCommentsAvailable(state), true)
  assert.equal(areCommentsAvailable({ ...state, isOffline: true }), true)
  assert.equal(areCommentsAvailable({ ...state, isOffline: true, hideComments: true }), false)
})

test('offline comments stay unavailable until comments have loaded', () => {
  const state = { isLive: false, hideComments: false, isOffline: true }
  assert.equal(areCommentsAvailable(state), false)
  assert.equal(areCommentsAvailable({ ...state, commentsLoaded: true }), true)
})
