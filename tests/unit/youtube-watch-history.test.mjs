import assert from 'node:assert/strict'
import test from 'node:test'

import { loadWatch } from '../helpers/watch.mjs'

test('incognito tabs do not add videos to the YouTube account watch history', async () => {
  for (const isIncognitoTab of [false, true]) {
    const requests = []
    const { methods } = await loadWatch({
      getYouTubeChannelKey: () => 'channel',
      isSignedInToYouTube: () => true,
      addToYouTubeWatchHistory: async videoId => { requests.push(videoId) },
    })
    methods.addToYouTubeWatchHistory.call({
      videoId: 'aaaaaaaaaaa',
      isIncognitoTab,
      youTubeHistoryKey: null,
      localFilePlayback: false,
      isOffline: false,
      $store: { getters: { getYouTubeAccount: {}, getYouTubeAccountWatchHistory: true } }
    })
    assert.deepEqual(requests, isIncognitoTab ? [] : ['aaaaaaaaaaa'])
  }
})
