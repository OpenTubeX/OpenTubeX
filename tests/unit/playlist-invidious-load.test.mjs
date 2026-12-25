import assert from 'node:assert/strict'
import test from 'node:test'

import { SORT_BY_VALUES } from '../../src/renderer/helpers/playlists.js'
import { mountWatchPlaylist } from '../helpers/watch-playlist.mjs'

const video = index => ({ videoId: `video${index}`, index, title: `Video ${index}`, author: 'Channel', authorId: 'channel' })
const range = (from, to) => Array.from({ length: to - from }, (_, i) => video(from + i))

/** @param {string} videoId the playing video, which needs the pages up to 50 videos after it */
async function harness(pages, videoId = 'video249') {
  const requests = []
  const errors = []
  const { bindings } = await mountWatchPlaylist({ playlistId: 'long-playlist', videoId }, {
    invidiousGetPlaylistInfo: async (_id, page = 1) => {
      requests.push(page)
      const videos = pages[page - 1]
      if (!videos) throw new Error('instance unavailable')
      return { title: 'Long', author: 'Channel', authorId: 'channel', videoCount: 250, videos, pageVideoCount: videos.length }
    },
    showApiErrorToast: (_message, error) => errors.push(error),
    console: { error() {} },
  }, { getBackendPreference: 'invidious', getBackendFallback: false })
  return { context: bindings, requests, errors, ...bindings }
}

test('the watch page shows the first Invidious page and loads no later page until one is needed', async () => {
  const { context, requests, errors, getPlaylistInformationInvidious } = await harness([range(0, 200), range(100, 250)], 'video0')
  await getPlaylistInformationInvidious()
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [1])
  assert.equal(context.playlistItems.value.length, 200)
  assert.equal(context.hasUnloadedPlaylistVideos.value, true)
  assert.equal(context.isFetchingPlaylistContinuation.value, false)
})

test('the watch page loads the needed Invidious pages after showing the first one', async () => {
  // Invidious pages advance 100 positions but can return up to 200 overlapping entries.
  const { context, requests, errors, getPlaylistInformationInvidious } = await harness([range(0, 200), range(100, 250)])
  await getPlaylistInformationInvidious()
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [1, 2])
  assert.deepEqual(context.playlistItems.value.map(item => item.index), range(0, 250).map(item => item.index))
  assert.equal(context.hasUnloadedPlaylistVideos.value, false)
  assert.equal(context.isFetchingPlaylistContinuation.value, false)
})

test('a playlist handed over from the Playlist page continues with its next Invidious page', async () => {
  const { context, requests, loadCachedPlaylistInformation } = await harness([range(0, 200), range(100, 250)])
  await loadCachedPlaylistInformation({
    id: 'long-playlist',
    title: 'Long',
    totalVideoCount: 250,
    channelName: 'Channel',
    channelId: 'channel',
    items: range(0, 200),
    continuationData: null,
    nextInvidiousPage: 2,
  })
  assert.deepEqual(requests, [2])
  assert.deepEqual(context.playlistItems.value.map(item => item.index), range(0, 250).map(item => item.index))
  assert.equal(context.isFetchingPlaylistContinuation.value, false)
})

test('a failed later Invidious page keeps the videos already shown', async () => {
  const { context, errors, getPlaylistInformationInvidious } = await harness([range(0, 200)])
  await getPlaylistInformationInvidious()
  assert.equal(errors.length, 1)
  assert.equal(context.playlistItems.value.length, 200)
  assert.equal(context.hasUnloadedPlaylistVideos.value, true)
  assert.equal(context.isFetchingPlaylistContinuation.value, false)
})

test('a duration-sorted cached Invidious playlist merges later pages in sorted order', async () => {
  const firstPage = [
    { ...video(0), lengthSeconds: 100 },
    { ...video(1), lengthSeconds: 300 },
  ]
  const secondPage = [
    { ...video(1), lengthSeconds: 300 },
    { ...video(2), lengthSeconds: 50 },
    { ...video(3), lengthSeconds: 200 },
  ]
  const { context, requests, loadCachedPlaylistInformation } = await harness([firstPage, secondPage], 'video3')
  await loadCachedPlaylistInformation({
    id: 'long-playlist',
    title: 'Long',
    totalVideoCount: 4,
    channelName: 'Channel',
    channelId: 'channel',
    items: firstPage,
    sortOrder: SORT_BY_VALUES.VideoDurationAscending,
    continuationData: null,
    nextInvidiousPage: 2,
  })
  assert.deepEqual(requests, [2])
  assert.deepEqual(
    context.playlistItems.value.map(item => [item.videoId, item.lengthSeconds]),
    [['video2', 50], ['video0', 100], ['video3', 200], ['video1', 300]]
  )
})
