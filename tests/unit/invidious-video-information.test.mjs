import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

async function getVideoInformation (response) {
  const { invidiousGetVideoInformation } = await loadModule('src/renderer/helpers/api/invidious.js', {
    store: { getters: {} },
    invidiousAPICall: async () => structuredClone(response),
  })
  return invidiousGetVideoInformation('jNQXAC9IVRw')
}

test('a missing YouTube microformat does not mark Invidious videos as age restricted', async () => {
  const video = await getVideoInformation({ isFamilyFriendly: false, genre: '', allowedRegions: [] })
  assert.equal(video.isFamilyFriendly, null)
})

test('Invidious family-friendly flags backed by a microformat are kept', async () => {
  for (const isFamilyFriendly of [true, false]) {
    const video = await getVideoInformation({ isFamilyFriendly, genre: 'Film & Animation', allowedRegions: ['US'] })
    assert.equal(video.isFamilyFriendly, isFamilyFriendly)
  }
})
