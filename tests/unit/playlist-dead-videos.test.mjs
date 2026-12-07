import assert from 'node:assert/strict'
import test from 'node:test'

import {
  findDeadPlaylistItems,
  isUnavailableInvidiousResponse,
  isUnavailablePlayerResponse,
} from '../../src/renderer/helpers/playlist-dead-videos.js'

test('only deleted, private, or terminated-account responses are treated as dead', () => {
  assert.equal(isUnavailablePlayerResponse({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Private video' } }, 'a'), true)
  assert.equal(isUnavailablePlayerResponse({ playabilityStatus: { status: 'ERROR', reason: 'This video has been deleted' } }, 'a'), true)
  assert.equal(isUnavailablePlayerResponse({ videoDetails: { videoId: 'a' }, playabilityStatus: { status: 'OK' } }, 'a'), false)
  assert.throws(() => isUnavailablePlayerResponse({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you are not a bot' } }, 'a'))
  // YouTube refuses to play videos to sessions without a PO token, but still describes them
  assert.equal(isUnavailablePlayerResponse({
    videoDetails: { videoId: 'a' },
    playabilityStatus: { status: 'UNPLAYABLE', reason: 'The page needs to be reloaded.' },
    microformat: { playerMicroformatRenderer: {} }
  }, 'a'), false)
  assert.throws(() => isUnavailablePlayerResponse({
    videoDetails: { videoId: 'a' },
    playabilityStatus: { status: 'UNPLAYABLE', reason: 'The uploader has not made this video available in your country' },
    microformat: { playerMicroformatRenderer: {} }
  }, 'a'))
  assert.equal(isUnavailableInvidiousResponse({ error: 'This video has been removed' }, 'a'), true)
  assert.throws(() => isUnavailableInvidiousResponse({ error: 'Rate limited' }, 'a'))
  assert.throws(() => isUnavailablePlayerResponse({ playabilityStatus: { status: 'ERROR', reason: 'This video is not available in your country' } }, 'a'))
  assert.throws(() => isUnavailableInvidiousResponse({ error: 'This video is not available in your country' }, 'a'))
  assert.throws(() => isUnavailablePlayerResponse({ playabilityStatus: { status: 'ERROR', reason: 'Video unavailable' } }, 'a'))
  // YouTube's current error screen has the explanation in its description
  const interstitial = description => ({ playerInterstitialRenderer: { content: { interstitialViewModel: { title: { content: 'Video unavailable' }, description: { content: description } } } } })
  assert.equal(isUnavailablePlayerResponse({
    playabilityStatus: { status: 'ERROR', reason: 'Video unavailable', errorScreen: interstitial('This video is no longer available because the YouTube account associated with this video has been terminated.') }
  }, 'a'), true)
  assert.throws(() => isUnavailablePlayerResponse({
    playabilityStatus: { status: 'UNPLAYABLE', reason: 'Video unavailable', errorScreen: interstitial('The uploader has not made this video available in your country') }
  }, 'a'))
  assert.throws(() => isUnavailableInvidiousResponse({ error: 'This video is unavailable' }, 'a'))
})

test('scan keeps uncertain videos and includes duplicate playlist entries', async () => {
  const videos = [
    { videoId: 'dead', playlistItemId: 'first' },
    { videoId: 'live', playlistItemId: 'second' },
    { videoId: 'dead', playlistItemId: 'third' },
    { videoId: 'unknown', playlistItemId: 'fourth' },
  ]
  const calls = []
  const result = await findDeadPlaylistItems(videos, async id => {
    calls.push(id)
    if (id === 'unknown') throw new Error('Network failed')
    return id === 'dead'
  }, new AbortController().signal)

  assert.deepEqual(new Set(calls), new Set(['dead', 'live', 'unknown']))
  assert.deepEqual(result.itemIds, new Set(['first', 'third']))
  assert.equal(result.uncertain, 1)
})

test('cancelled scans cannot return a partial deletion set', async () => {
  const controller = new AbortController()
  await assert.rejects(findDeadPlaylistItems(
    [{ videoId: 'dead', playlistItemId: 'first' }],
    async () => { controller.abort(); return true },
    controller.signal,
  ), { name: 'AbortError' })
})
