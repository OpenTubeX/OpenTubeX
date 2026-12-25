import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, shallowReactive } from 'vue'

import { mountComponent } from '../helpers/mount-component.mjs'

const YOUTUBE_CHANNEL = `UC${'a'.repeat(22)}`

test('excluded channels only ask YouTube for names, and only while their tags show', async () => {
  const lookups = new Map()
  const getters = shallowReactive({
    getUseSponsorBlock: true,
    getBackendPreference: 'local',
    getBackendFallback: false,
    getSubscribedChannelsById: new Map(),
    // An imported settings file can name channels of other platforms
    getSponsorBlockChannelWhitelist: ['odysee:placeholder#1', 'peertube:https://example.test/c/placeholder', YOUTUBE_CHANNEL],
  })
  const { bindings, unmount } = await mountComponent('src/renderer/components/Settings/AddOns/SponsorBlockSettings.vue', {
    stand: {
      store: { getters, dispatch() {} },
      fetchChannelInfo: async (id, _options, { isWanted }) => {
        lookups.set(id, isWanted)
        return null
      },
      // Another view can have loaded the channel of another platform
      getCachedChannelInfo: id => id.startsWith('odysee:') ? { name: 'Placeholder', thumbnail: 'https://example.test/avatar.png' } : null,
    },
  })

  assert.deepEqual([...lookups.keys()], [YOUTUBE_CHANNEL])
  assert.ok(bindings.sponsorBlockChannelTags.value.every(tag => tag.icon === undefined))
  const isWantedLocally = lookups.get(YOUTUBE_CHANNEL)
  assert.equal(isWantedLocally(), true)

  // A lookup that still waits must not ask a backend the user switched away from
  getters.getBackendPreference = 'invidious'
  await nextTick()
  assert.equal(isWantedLocally(), false)
  const isWanted = lookups.get(YOUTUBE_CHANNEL)
  assert.equal(isWanted(), true)

  bindings.showSponsorBlockChannels.value = false
  await nextTick()
  assert.equal(isWanted(), false)
  bindings.showSponsorBlockChannels.value = true
  assert.equal(isWanted(), true)
  unmount()
  assert.equal(isWanted(), false)
})
